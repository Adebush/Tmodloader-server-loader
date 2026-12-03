'use strict';

const express = require('express');
const fsp = require('node:fs/promises');
const path = require('node:path');
const auth = require('../auth');
const worlds = require('../worlds');
const { tmodPaths } = require('../config');
const { jobs } = require('../jobs');
const { asyncWrap, badRequest } = require('./helpers');
const { safeJoin } = require('../util');

const router = express.Router();
router.use(auth.requireAuth);

router.get(
  '/',
  asyncWrap(async (req, res) => {
    res.json({
      worlds: await worlds.listWorlds(),
      backups: await worlds.listBackups(),
      sizes: worlds.WORLD_SIZES,
      difficulties: worlds.DIFFICULTIES,
      worldsDir: worlds.worldsDir(),
    });
  }),
);

router.post(
  '/',
  asyncWrap(async (req, res) => {
    const { name, size, difficulty, seed, worldEvil } = req.body || {};
    if (!name) return badRequest(res, '世界名称必填');
    const job = jobs.create('world-create', `创建世界 ${name}`, { name, size, difficulty, seed, worldEvil });
    res.json({ job });
    worlds
      .createWorld({ name, size, difficulty, seed, worldEvil, jobId: job.id })
      .then(() => {})
      .catch(() => {});
  }),
);

router.post(
  '/activate',
  asyncWrap(async (req, res) => {
    const file = String(req.body?.file || '');
    if (!file) return badRequest(res, 'file is required');
    const result = await worlds.activateWorld(file, { restart: Boolean(req.body?.restart) });
    res.json(result);
  }),
);

router.post(
  '/backup',
  asyncWrap(async (req, res) => {
    const file = String(req.body?.file || '');
    if (!file) return badRequest(res, 'file is required');
    res.json(await worlds.backupWorld(file));
  }),
);

router.post(
  '/rename',
  asyncWrap(async (req, res) => {
    const file = String(req.body?.file || '');
    const newName = String(req.body?.newName || '');
    if (!file || !newName) return badRequest(res, 'file and newName are required');
    await worlds.renameWorld(file, newName);
    res.json({ ok: true });
  }),
);

router.delete(
  '/:file',
  asyncWrap(async (req, res) => {
    await worlds.deleteWorld(decodeURIComponent(req.params.file), { removeBackups: Boolean(req.query.backups) });
    res.json({ ok: true });
  }),
);

router.get('/backups/list', (req, res) => worlds.listBackups().then((backups) => res.json({ backups })));

router.get(
  '/backups/:file/download',
  asyncWrap(async (req, res) => {
    const dir = tmodPaths().backupsDir;
    const target = safeJoin(dir, path.basename(decodeURIComponent(req.params.file)));
    await fsp.access(target);
    res.download(target);
  }),
);

router.delete(
  '/backups/:file',
  asyncWrap(async (req, res) => {
    const dir = tmodPaths().backupsDir;
    const target = safeJoin(dir, path.basename(decodeURIComponent(req.params.file)));
    await fsp.unlink(target);
    res.json({ ok: true });
  }),
);

module.exports = router;
