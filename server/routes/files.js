'use strict';

const express = require('express');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const multer = require('multer');
const auth = require('../auth');
const { tmodPaths } = require('../config');
const { asyncWrap, badRequest } = require('./helpers');
const { safeJoin, humanBytes } = require('../util');

const router = express.Router();
router.use(auth.requireAuth);

const TEXT_EXT = new Set([
  '.txt', '.json', '.json5', '.cfg', '.conf', '.ini', '.yml', '.yaml', '.toml', '.xml', '.csv',
  '.log', '.md', '.js', '.ts', '.css', '.html', '.sh', '.bat', '.ps1', '.properties', '.env',
]);
const MAX_EDIT = 2 * 1024 * 1024;

const upload = multer({
  storage: multer.diskStorage({
    destination: (req, file, cb) => cb(null, tmodPaths().uploadsDir),
    filename: (req, file, cb) => {
      const safe = Buffer.from(file.originalname || 'upload.bin', 'latin1').toString('utf8');
      cb(null, `${Date.now()}-${safe.replace(/[^\w.\-\u4e00-\u9fa5]+/g, '_').slice(-120)}`);
    },
  }),
  limits: { fileSize: 2 * 1024 * 1024 * 1024, files: 20 },
});

function roots() {
  const p = tmodPaths();
  return {
    tmod: { label: 'tModLoader 根目录', path: p.tmodDir },
    mods: { label: 'Mods', path: p.modsDir },
    worlds: { label: 'Worlds', path: p.worldsDir },
    saves: { label: '存档目录', path: p.saveDir },
    backups: { label: '面板备份', path: p.backupsDir },
    uploads: { label: '面板上传临时目录', path: p.uploadsDir },
  };
}

function resolveRoot(key) {
  const map = roots();
  const entry = map[key];
  if (!entry || !entry.path) {
    const err = new Error(`unknown root: ${key}`);
    err.status = 400;
    throw err;
  }
  return entry.path;
}

function classify(name, size) {
  const ext = path.extname(name).toLowerCase();
  const isText = TEXT_EXT.has(ext) || ext === '';
  return { ext, isText, editable: isText && size <= MAX_EDIT };
}

router.get('/roots', (req, res) => {
  const map = roots();
  res.json({
    roots: Object.entries(map).map(([key, value]) => ({
      key,
      label: value.label,
      path: value.path,
      exists: Boolean(value.path) && fs.existsSync(value.path),
    })),
  });
});

router.get(
  '/',
  asyncWrap(async (req, res) => {
    const rootKey = String(req.query.root || 'mods');
    const rootPath = resolveRoot(rootKey);
    const rel = String(req.query.path || '.');
    const target = safeJoin(rootPath, rel);
    const stat = await fsp.stat(target);
    if (!stat.isDirectory()) return badRequest(res, '路径不是目录');
    const entries = await fsp.readdir(target, { withFileTypes: true });
    const items = [];
    for (const entry of entries) {
      const full = path.join(target, entry.name);
      let info;
      try {
        info = await fsp.stat(full);
      } catch {
        continue;
      }
      const meta = classify(entry.name, info.size);
      items.push({
        name: entry.name,
        path: path.relative(rootPath, full).split(path.sep).join('/'),
        isDir: entry.isDirectory(),
        size: entry.isDirectory() ? null : info.size,
        sizeText: entry.isDirectory() ? '' : humanBytes(info.size),
        modified: Math.floor(info.mtimeMs / 1000),
        ext: meta.ext,
        editable: !entry.isDirectory() && meta.editable,
      });
    }
    items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    res.json({
      root: rootKey,
      path: path.relative(rootPath, target).split(path.sep).join('/') || '.',
      parent:
        path.relative(rootPath, target) === ''
          ? null
          : path.relative(rootPath, path.dirname(target)).split(path.sep).join('/') || '.',
      items,
      writable: true,
    });
  }),
);

router.get(
  '/read',
  asyncWrap(async (req, res) => {
    const rootPath = resolveRoot(String(req.query.root || 'mods'));
    const target = safeJoin(rootPath, String(req.query.path || ''));
    const stat = await fsp.stat(target);
    if (!stat.isFile()) return badRequest(res, '不是文件');
    if (stat.size > MAX_EDIT) return res.status(413).json({ error: `文件过大（${humanBytes(stat.size)}），请下载后编辑` });
    const buffer = await fsp.readFile(target);
    if (buffer.includes(0)) return res.status(415).json({ error: '二进制文件不支持在线编辑' });
    res.json({ content: buffer.toString('utf8'), size: stat.size, modified: Math.floor(stat.mtimeMs / 1000) });
  }),
);

router.put(
  '/write',
  asyncWrap(async (req, res) => {
    const rootPath = resolveRoot(String(req.body?.root || 'mods'));
    const target = safeJoin(rootPath, String(req.body?.path || ''));
    const content = String(req.body?.content ?? '');
    if (Buffer.byteLength(content) > MAX_EDIT) return res.status(413).json({ error: '内容过大' });
    await fsp.mkdir(path.dirname(target), { recursive: true });
    await fsp.writeFile(target, content, 'utf8');
    res.json({ ok: true, size: Buffer.byteLength(content) });
  }),
);

router.post(
  '/mkdir',
  asyncWrap(async (req, res) => {
    const rootPath = resolveRoot(String(req.body?.root || 'mods'));
    const target = safeJoin(rootPath, String(req.body?.path || ''));
    await fsp.mkdir(target, { recursive: true });
    res.json({ ok: true });
  }),
);

router.post(
  '/rename',
  asyncWrap(async (req, res) => {
    const rootPath = resolveRoot(String(req.body?.root || 'mods'));
    const from = safeJoin(rootPath, String(req.body?.path || ''));
    const to = safeJoin(rootPath, String(req.body?.newPath || ''));
    if (from === rootPath || to === rootPath) return badRequest(res, '不能重命名根目录');
    await fsp.rename(from, to);
    res.json({ ok: true });
  }),
);

router.post(
  '/delete',
  asyncWrap(async (req, res) => {
    const rootPath = resolveRoot(String(req.body?.root || 'mods'));
    const list = Array.isArray(req.body?.paths) ? req.body.paths : [req.body?.path];
    const removed = [];
    for (const rel of list.filter(Boolean)) {
      const target = safeJoin(rootPath, String(rel));
      if (target === rootPath) continue;
      await fsp.rm(target, { recursive: true, force: true });
      removed.push(rel);
    }
    res.json({ ok: true, removed });
  }),
);

router.get(
  '/download',
  asyncWrap(async (req, res) => {
    const rootPath = resolveRoot(String(req.query.root || 'mods'));
    const rel = String(req.query.path || '');
    const target = safeJoin(rootPath, rel);
    const stat = await fsp.stat(target);
    if (stat.isDirectory()) {
      return res.status(400).json({ error: '暂不支持下载整个目录，请逐个下载或先打包' });
    }
    res.download(target, path.basename(target));
  }),
);

router.post(
  '/upload',
  upload.array('files', 20),
  asyncWrap(async (req, res) => {
    const rootPath = resolveRoot(String(req.body?.root || 'mods'));
    const rel = String(req.body?.path || '.');
    const dir = safeJoin(rootPath, rel);
    await fsp.mkdir(dir, { recursive: true });
    const files = req.files || [];
    if (!files.length) return badRequest(res, '没有收到文件');
    const saved = [];
    for (const file of files) {
      let name = Buffer.from(file.originalname || 'upload.bin', 'latin1').toString('utf8');
      name = path.basename(name).replace(/[\\/:*?"<>|]/g, '_');
      if (!name) name = `upload-${Date.now()}.bin`;
      let target = path.join(dir, name);
      let counter = 1;
      while (fs.existsSync(target)) {
        const ext = path.extname(name);
        const base = name.slice(0, name.length - ext.length);
        target = path.join(dir, `${base} (${counter})${ext}`);
        counter += 1;
      }
      await fsp.rename(file.path, target);
      saved.push({ name: path.basename(target), size: file.size });
    }
    res.json({ ok: true, files: saved });
  }),
);

module.exports = router;
