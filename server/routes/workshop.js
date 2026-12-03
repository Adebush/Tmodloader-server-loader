'use strict';

const express = require('express');
const fsp = require('node:fs/promises');
const path = require('node:path');
const multer = require('multer');
const auth = require('../auth');
const { jobs } = require('../jobs');
const { logBus } = require('../logbus');
const { tmodPaths } = require('../config');
const { asyncWrap, badRequest } = require('./helpers');
const search = require('../workshop/search');
const steam = require('../workshop/steam');
const indexer = require('../workshop/indexer');
const installer = require('../workshop/installer');
const sync = require('../workshop/sync');

const router = express.Router();
router.use(auth.requireAuth);

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, tmodPaths().uploadsDir),
    filename: (req, file, cb) => {
      const safe = String(file.originalname || 'pack.zip').replace(/[^\w.\-]+/g, '_').slice(-120);
      cb(null, `${Date.now()}-${safe}`);
    },
  }),
  limits: { fileSize: 512 * 1024 * 1024, files: 1 },
});

router.get(
  '/search',
  asyncWrap(async (req, res) => {
    const { q = '', sort = '', page = '1', pageSize = '24', live = 'auto' } = req.query;
    const mode = live === '0' || live === 'false' ? false : live === '1' || live === 'true' ? true : 'auto';
    const result = await search.search({ q, sort, page: Number(page), pageSize: Number(pageSize), live: mode });
    res.json(result);
  }),
);

router.get('/stats', (req, res) => res.json({ stats: indexer.stats() }));

router.get(
  '/mod/:id',
  asyncWrap(async (req, res) => {
    const id = steam.extractWorkshopId(req.params.id) || req.params.id;
    if (req.query.refresh === '1') {
      const details = await steam.getDetails([String(id)]);
      if (!details.length) return res.status(404).json({ error: '工坊项目不存在或已被删除' });
      indexer.upsertMods(details);
    }
    const mod = await search.lookup(id);
    if (!mod) return res.status(404).json({ error: '未找到该工坊项目' });
    res.json({ mod });
  }),
);

router.post(
  '/resolve',
  asyncWrap(async (req, res) => {
    const input = String(req.body?.input || '');
    const id = steam.extractWorkshopId(input);
    if (!id) return badRequest(res, '无法识别工坊 ID 或链接');
    const mod = await search.lookup(id);
    if (!mod) return res.status(404).json({ error: '未找到该工坊项目' });
    res.json({ mod });
  }),
);

router.post(
  '/install',
  asyncWrap(async (req, res) => {
    const id = steam.extractWorkshopId(req.body?.id);
    if (!id) return badRequest(res, '无效的工坊 ID');
    const job = jobs.create('install', `安装工坊模组 ${id}`, { workshopId: id });
    res.json({ job });
    installer
      .installWorkshop(id, { jobId: job.id })
      .then(() => {})
      .catch(() => {});
  }),
);

router.post(
  '/update',
  asyncWrap(async (req, res) => {
    const id = steam.extractWorkshopId(req.body?.id);
    if (!id) return badRequest(res, '无效的工坊 ID');
    const job = jobs.create('update', `更新工坊模组 ${id}`, { workshopId: id });
    res.json({ job });
    installer
      .updateMod(id, { jobId: job.id })
      .then(() => jobs.finish(job.id, 'done', '更新完成'))
      .catch((err) => jobs.finish(job.id, 'error', err.message));
  }),
);

router.post(
  '/pack',
  upload.single('file'),
  asyncWrap(async (req, res) => {
    if (!req.file) return badRequest(res, '缺少文件');
    const original = String(req.body?.name || req.file.originalname || 'pack.zip');
    try {
      const job = jobs.create('install-pack', `安装模组包 ${original}`, { name: original });
      res.json({ job });
      installer
        .installPack(req.file.path, original, { jobId: job.id })
        .catch(() => {});
    } finally {
      setTimeout(() => fsp.unlink(req.file.path).catch(() => {}), 30 * 60 * 1000);
    }
  }),
);

router.get(
  '/installed',
  asyncWrap(async (req, res) => {
    res.json({ mods: await installer.listInstalled() });
  }),
);

router.post(
  '/installed/toggle',
  asyncWrap(async (req, res) => {
    const file = String(req.body?.file || '');
    if (!file) return badRequest(res, 'file is required');
    await installer.setEnabled(file, Boolean(req.body?.enabled));
    res.json({ ok: true });
  }),
);

router.delete(
  '/installed/:file',
  asyncWrap(async (req, res) => {
    await installer.uninstall(decodeURIComponent(req.params.file));
    res.json({ ok: true });
  }),
);

router.get(
  '/updates',
  asyncWrap(async (req, res) => {
    const checked = await installer.checkUpdates();
    const installed = await installer.listInstalled();
    res.json({ ...checked, installing: installed.filter((m) => m.updateAvailable) });
  }),
);

router.post(
  '/check-updates',
  asyncWrap(async (req, res) => {
    const job = jobs.create('update-check', '检查工坊模组更新');
    res.json({ job });
    installer
      .checkUpdates()
      .then((r) => jobs.finish(job.id, 'done', `检查 ${r.checked} 个，${r.updates.length} 个可更新`))
      .catch((err) => jobs.finish(job.id, 'error', err.message));
  }),
);

router.post(
  '/sync',
  asyncWrap(async (req, res) => {
    const pages = Number(req.body?.pages) || 40;
    const sorts = Array.isArray(req.body?.sorts) ? req.body.sorts : undefined;
    const job = jobs.create('workshop-sync', '同步工坊索引', { pages });
    res.json({ job });
    sync.syncWorkshop({ pages, sorts, jobId: job.id }).catch((err) => {
      jobs.finish(job.id, 'error', err.message);
    });
  }),
);

router.post(
  '/alias',
  asyncWrap(async (req, res) => {
    const id = steam.extractWorkshopId(req.body?.id);
    const alias = String(req.body?.alias || '').trim();
    if (!id || !alias) return badRequest(res, '需要工坊 ID 与别名');
    indexer.addAlias(id, alias);
    logBus.push(`alias added: ${id} -> ${alias}`, 'workshop');
    res.json({ ok: true, mod: indexer.getMod(id) });
  }),
);

router.delete(
  '/alias',
  asyncWrap(async (req, res) => {
    const id = steam.extractWorkshopId(req.body?.id);
    const alias = String(req.body?.alias || '').trim();
    if (!id || !alias) return badRequest(res, '需要工坊 ID 与别名');
    indexer.removeAlias(id, alias);
    res.json({ ok: true, mod: indexer.getMod(id) });
  }),
);

module.exports = { router, upload };
