'use strict';

const express = require('express');
const os = require('node:os');
const fs = require('node:fs');
const path = require('node:path');
const auth = require('../auth');
const { tmodServer } = require('../tmod');
const { tmodPaths, tmodBinary, PORT, ROOT } = require('../config');
const { loadSettings } = require('../db');
const { jobs } = require('../jobs');
const { logBus } = require('../logbus');
const { asyncWrap, badRequest } = require('./helpers');
const { scan, validate } = require('../discover');
const { settingsForClient, saveSettings } = require('../db');

const router = express.Router();
router.use(auth.requireAuth);

const PANEL_STARTED = Date.now();

function diskInfo() {
  const target = tmodPaths().tmodDir || ROOT;
  try {
    const stat = fs.statfsSync(target);
    const total = Number(stat.blocks) * Number(stat.bsize);
    const free = Number(stat.bavail) * Number(stat.bsize);
    return { path: target, total, free, used: total - free };
  } catch {
    return null;
  }
}

let pkgVersion = '';
try {
  pkgVersion = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
} catch {
  pkgVersion = '1.0.0';
}

router.get(
  '/status',
  asyncWrap(async (req, res) => {
    res.json({
      server: tmodServer.snapshot(),
      system: {
        platform: process.platform,
        arch: process.arch,
        hostname: os.hostname(),
        cpus: os.cpus().length,
        load: os.loadavg(),
        memTotal: os.totalmem(),
        memFree: os.freemem(),
        osUptime: os.uptime(),
        node: process.version,
        panelUptime: Math.floor((Date.now() - PANEL_STARTED) / 1000),
        panelVersion: pkgVersion,
        port: PORT,
      },
      disk: diskInfo(),
      paths: tmodPaths(),
      binary: tmodBinary(),
      config: tmodServer.readConfig(),
      jobs: jobs.list(8),
    });
  }),
);

// ---------------------------------------------------------------- first run
let scanCache = { at: 0, data: null };

router.get(
  '/setup/scan',
  asyncWrap(async (req, res) => {
    const force = req.query.force === '1';
    const fresh = Date.now() - scanCache.at < 45 * 1000;
    if (!force && fresh && scanCache.data) {
      return res.json({ ...scanCache.data, cached: true });
    }
    const data = await scan({ force });
    const configured = tmodServer.snapshot();
    data.configured = {
      tmodDir: configured.tmodDir,
      worldsDir: configured.worldsDir,
      detected: Boolean(configured.tmodDir),
      running: Boolean(configured.running),
    };
    scanCache = { at: Date.now(), data };
    res.json(data);
  }),
);

router.post(
  '/setup/apply',
  asyncWrap(async (req, res) => {
    const target = String(req.body?.path || req.body?.tmodDir || '').trim();
    const info = await validate(target);
    if (!info.valid) return badRequest(res, info.error);
    saveSettings({ tmodDir: info.path });
    scanCache = { at: 0, data: null };
    logBus.push(`tModLoader directory set to ${info.path}`, 'panel', 'ok');
    res.json({
      ok: true,
      detected: info,
      settings: settingsForClient(),
      paths: tmodPaths(),
      binary: tmodBinary(),
    });
  }),
);

router.get('/setup/status', (req, res) => {
  const snapshot = tmodServer.snapshot();
  res.json({
    configured: Boolean(snapshot.tmodDir),
    running: Boolean(snapshot.running),
    tmodDir: snapshot.tmodDir,
    worldsDir: snapshot.worldsDir,
    configFile: snapshot.configFile,
    binary: tmodBinary(),
  });
});

router.get('/server/config', (req, res) => res.json({ config: tmodServer.readConfig() }));

router.put(
  '/server/config',
  asyncWrap(async (req, res) => {
    const body = req.body || {};
    if (typeof body !== 'object') return badRequest(res, 'config must be an object');
    const patch = {};
    const editable = new Set([
      'world',
      'worldname',
      'worldpath',
      'difficulty',
      'maxplayers',
      'port',
      'password',
      'motd',
      'language',
      'autocreate',
      'worldevil',
      'seed',
      'secure',
      'upnp',
      'banlist',
      'npcstream',
      'serverlaunchcmd',
    ]);
    for (const [key, value] of Object.entries(body)) {
      if (!editable.has(String(key).toLowerCase())) continue;
      patch[key] = String(value ?? '').slice(0, 300);
    }
    const config = tmodServer.updateConfig(patch);
    res.json({ ok: true, config });
  }),
);

router.post(
  '/server/start',
  asyncWrap(async (req, res) => {
    const result = tmodServer.start(req.body?.args || []);
    if (!result.ok) return res.status(409).json(result);
    res.json(result);
  }),
);

router.post(
  '/server/stop',
  asyncWrap(async (req, res) => {
    const result = await tmodServer.stop();
    res.json(result);
  }),
);

router.post(
  '/server/restart',
  asyncWrap(async (req, res) => {
    const result = await tmodServer.restart();
    res.json(result);
  }),
);

router.get('/console/logs', (req, res) => {
  const limit = Math.min(2000, Number(req.query.limit) || 400);
  const since = Number(req.query.since) || 0;
  res.json({ lines: logBus.tail(limit, since), seq: logBus.seq });
});

router.post(
  '/console/command',
  asyncWrap(async (req, res) => {
    const command = String(req.body?.command || '');
    if (!command.trim()) return badRequest(res, 'command is required');
    const result = tmodServer.command(command);
    if (!result.ok) return res.status(409).json(result);
    res.json(result);
  }),
);

router.delete('/console/logs', (req, res) => {
  logBus.clear();
  res.json({ ok: true });
});

router.get('/jobs', (req, res) => res.json({ jobs: jobs.list(Number(req.query.limit) || 30) }));
router.get('/jobs/:id', (req, res) => {
  const job = jobs.get(req.params.id);
  if (!job) return res.status(404).json({ error: 'job not found' });
  res.json({ job });
});

router.get('/system/health', (req, res) =>
  res.json({
    ok: true,
    version: pkgVersion,
    tmodDetected: Boolean(tmodBinary()),
    uptime: Math.floor((Date.now() - PANEL_STARTED) / 1000),
    port: PORT,
    settings: loadSettings().firstRun === '1' ? 'first-run' : 'ready',
  }),
);

module.exports = router;
