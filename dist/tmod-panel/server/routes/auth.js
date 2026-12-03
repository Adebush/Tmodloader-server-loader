'use strict';

const express = require('express');
const auth = require('../auth');
const { loadSettings, settingsForClient, saveSettings } = require('../db');
const { tmodPaths, tmodBinary, PORT } = require('../config');
const { asyncWrap, badRequest } = require('./helpers');

const router = express.Router();

function clientIp(req) {
  return (req.headers['x-forwarded-for'] || '').split(',')[0].trim() || req.socket.remoteAddress || 'unknown';
}

router.get('/session', (req, res) => {
  const s = loadSettings();
  res.json({
    authenticated: auth.isAuthenticated(req),
    hasPassword: Boolean(s.passwordHash || s.envPassword),
    envPassword: Boolean(s.envPassword),
    panelPort: PORT,
  });
});

router.post(
  '/login',
  asyncWrap(async (req, res) => {
    const ip = clientIp(req);
    if (auth.rateLimited(ip)) return res.status(429).json({ error: '登录尝试过于频繁，请 10 分钟后再试' });
    const password = req.body?.password;
    if (!password) return badRequest(res, '请输入密码');
    if (!auth.checkPassword(password)) {
      return res.status(401).json({ error: '密码错误' });
    }
    auth.resetAttempts(ip);
    res.setHeader('Set-Cookie', auth.cookieHeader(auth.issueToken(), req));
    res.json({ ok: true });
  }),
);

router.post('/logout', (req, res) => {
  res.setHeader('Set-Cookie', `${auth.COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  res.json({ ok: true });
});

router.post(
  '/password',
  auth.requireAuth,
  asyncWrap(async (req, res) => {
    const { current, next } = req.body || {};
    if (loadSettings().envPassword) {
      return badRequest(res, '密码由 PANEL_PASSWORD 环境变量控制，请在部署环境中修改');
    }
    if (!auth.checkPassword(current)) return res.status(401).json({ error: '当前密码错误' });
    try {
      auth.setPassword(next);
    } catch (err) {
      return badRequest(res, err.message);
    }
    res.setHeader('Set-Cookie', auth.cookieHeader(auth.issueToken(), req));
    res.json({ ok: true });
  }),
);

router.get(
  '/settings',
  auth.requireAuth,
  asyncWrap(async (req, res) => {
    const paths = tmodPaths();
    res.json({
      settings: settingsForClient(),
      paths,
      binary: tmodBinary(),
      detected: {
        tmodDir: paths.tmodDir,
        modsDir: paths.modsDir,
        worldsDir: paths.worldsDir,
        serverConfigFile: paths.serverConfigFile,
      },
    });
  }),
);

router.put(
  '/settings',
  auth.requireAuth,
  asyncWrap(async (req, res) => {
    const body = req.body || {};
    const patch = {};
    const keys = [
      'tmodDir',
      'worldsDir',
      'serverConfigFile',
      'steamcmdPath',
      'steamUser',
      'steamPass',
      'workshopDownloadCmd',
      'steamAppId',
      'terrariaAppId',
      'steamApiKey',
      'serverLaunchCmd',
      'autoSyncMinutes',
      'syncPages',
      'logBufferLines',
      'publicUrl',
    ];
    for (const key of keys) {
      if (!(key in body)) continue;
      const value = body[key];
      if (typeof value === 'string' && value.includes('••')) continue; // masked secret
      patch[key] = String(value ?? '').slice(0, 500);
    }
    saveSettings(patch);
    res.json({ ok: true, settings: settingsForClient(), paths: tmodPaths(), binary: tmodBinary() });
  }),
);

module.exports = router;
