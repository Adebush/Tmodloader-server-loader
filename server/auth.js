'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { DATA_DIR, loadSettings, saveSettings, ensureSecret } = require('./db');
const { scryptHash, scryptVerify } = require('./util');

const COOKIE = 'tml_panel';
const SESSION_TTL = 1000 * 60 * 60 * 24 * 14; // 14 days

function sign(value, secret) {
  return crypto.createHmac('sha256', secret).update(value).digest('base64url');
}

function issueToken() {
  const secret = ensureSecret();
  const payload = Buffer.from(JSON.stringify({ u: 'admin', iat: Date.now() })).toString('base64url');
  return `${payload}.${sign(payload, secret)}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return false;
  const [payload, mac] = token.split('.');
  if (!payload || !mac) return false;
  const secret = ensureSecret();
  const expected = sign(payload, secret);
  const a = Buffer.from(mac);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return false;
  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8'));
    return Date.now() - Number(data.iat || 0) < SESSION_TTL;
  } catch {
    return false;
  }
}

function parseCookies(header) {
  const out = {};
  for (const part of String(header || '').split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (!key) continue;
    out[key] = decodeURIComponent(part.slice(idx + 1).trim());
  }
  return out;
}

function isAuthenticated(req) {
  return verifyToken(parseCookies(req.headers.cookie)[COOKIE]);
}

function cookieHeader(token, req) {
  const secure = req.headers['x-forwarded-proto'] === 'https' || req.protocol === 'https';
  const parts = [
    `${COOKIE}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${Math.floor(SESSION_TTL / 1000)}`,
  ];
  if (secure) parts.push('Secure');
  return parts.join('; ');
}

const attempts = new Map();
const WINDOW = 10 * 60 * 1000;
const LIMIT = 10;

function rateLimited(ip) {
  const now = Date.now();
  const rec = attempts.get(ip);
  if (!rec || now > rec.resetAt) {
    attempts.set(ip, { count: 1, resetAt: now + WINDOW });
    return false;
  }
  rec.count += 1;
  return rec.count > LIMIT;
}

function resetAttempts(ip) {
  attempts.delete(ip);
}

/** Generate a password on first boot so the panel is never open by default. */
function ensureAdminPassword() {
  const s = loadSettings();
  if (s.passwordHash || s.envPassword) return null;
  const password = crypto.randomBytes(9).toString('base64url');
  saveSettings({ passwordHash: scryptHash(password) });
  const file = path.join(DATA_DIR, 'initial-password.txt');
  fs.writeFileSync(
    file,
    `tModLoader panel initial password: ${password}\nChange it in Settings after first login.\n`,
    { mode: 0o600 },
  );
  return { password, file };
}

function checkPassword(password) {
  const s = loadSettings();
  if (s.envPassword) return String(password) === String(s.envPassword);
  if (!s.passwordHash) return false;
  return scryptVerify(password, s.passwordHash);
}

function setPassword(password) {
  if (!password || String(password).length < 6) {
    const err = new Error('password must be at least 6 characters');
    err.code = 'EWEAK';
    throw err;
  }
  saveSettings({ passwordHash: scryptHash(password) });
}

function requireAuth(req, res, next) {
  if (isAuthenticated(req)) return next();
  return res.status(401).json({ error: 'unauthorized', login: true });
}

module.exports = {
  COOKIE,
  issueToken,
  verifyToken,
  isAuthenticated,
  cookieHeader,
  parseCookies,
  rateLimited,
  resetAttempts,
  ensureAdminPassword,
  checkPassword,
  setPassword,
  requireAuth,
};
