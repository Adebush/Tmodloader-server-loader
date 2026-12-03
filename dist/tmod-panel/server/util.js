'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');

/** Strip diacritics, lowercase, drop everything that is not a letter/digit/CJK. */
function normText(input) {
  if (input === null || input === undefined) return '';
  return String(input)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^\p{Script=Han}a-z0-9]+/gu, '');
}

/** Compact whitespace for display purposes. */
function oneLine(input, max = 240) {
  const s = String(input || '')
    .replace(/\s+/g, ' ')
    .trim();
  return s.length > max ? `${s.slice(0, max - 1)}…` : s;
}

function hasHan(input) {
  return /\p{Script=Han}/u.test(String(input || ''));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomId(prefix = '') {
  return `${prefix}${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
}

function nowSec() {
  return Math.floor(Date.now() / 1000);
}

function clamp(n, lo, hi) {
  return Math.min(hi, Math.max(lo, n));
}

function humanBytes(n) {
  const v = Number(n) || 0;
  if (v < 1024) return `${v} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let x = v / 1024;
  let i = 0;
  while (x >= 1024 && i < units.length - 1) {
    x /= 1024;
    i += 1;
  }
  return `${x.toFixed(x >= 10 ? 0 : 1)} ${units[i]}`;
}

function scryptHash(password, salt = crypto.randomBytes(16).toString('hex')) {
  const hash = crypto.scryptSync(String(password), salt, 64).toString('hex');
  return `scrypt$${salt}$${hash}`;
}

function scryptVerify(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  try {
    const candidate = crypto.scryptSync(String(password), parts[1], 64);
    const expected = Buffer.from(parts[2], 'hex');
    return candidate.length === expected.length && crypto.timingSafeEqual(candidate, expected);
  } catch {
    return false;
  }
}

/** Run a command to completion with a hard timeout. Never rejects on non-zero exit. */
function run(cmd, args, opts = {}) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, {
      cwd: opts.cwd,
      env: { ...process.env, ...(opts.env || {}) },
      shell: false,
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const cap = opts.maxBuffer || 4 * 1024 * 1024;

    const finish = (result) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };

    const timer = setTimeout(() => {
      try {
        child.kill('SIGKILL');
      } catch {
        /* already gone */
      }
      finish({ code: -1, stdout, stderr: `${stderr}\n[timeout after ${opts.timeout || 0}ms]`, timedOut: true });
    }, opts.timeout || 0);
    if (typeof timer.unref === 'function') timer.unref();

    child.stdout.on('data', (d) => {
      if (stdout.length < cap) stdout += d.toString();
    });
    child.stderr.on('data', (d) => {
      if (stderr.length < cap) stderr += d.toString();
    });
    child.on('error', (err) => finish({ code: -1, stdout, stderr: `${stderr}${err.message}` }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
    if (opts.onSpawn) opts.onSpawn(child);
  });
}

async function exists(p) {
  try {
    await fsp.access(p);
    return true;
  } catch {
    return false;
  }
}

function existsSync(p) {
  try {
    fs.accessSync(p);
    return true;
  } catch {
    return false;
  }
}

async function ensureDir(p) {
  await fsp.mkdir(p, { recursive: true });
  return p;
}

/** Copy a directory recursively without following symlinks. */
async function copyDir(src, dest) {
  await ensureDir(dest);
  const entries = await fsp.readdir(src, { withFileTypes: true });
  for (const entry of entries) {
    const from = path.join(src, entry.name);
    const to = path.join(dest, entry.name);
    if (entry.isDirectory()) await copyDir(from, to);
    else if (entry.isFile()) await fsp.copyFile(from, to);
  }
}

function safeJoin(root, requested) {
  const absoluteRoot = path.resolve(root);
  const target = path.resolve(absoluteRoot, String(requested || '.').replace(/^([/\\])+/, ''));
  const rel = path.relative(absoluteRoot, target);
  if (rel.startsWith('..') || path.isAbsolute(rel)) {
    const err = new Error('path escapes the managed root');
    err.code = 'EPATH';
    throw err;
  }
  return target;
}

function parseBool(value, fallback = false) {
  if (value === undefined || value === null || value === '') return fallback;
  return /^(1|true|yes|on)$/i.test(String(value));
}

module.exports = {
  normText,
  oneLine,
  hasHan,
  sleep,
  randomId,
  nowSec,
  clamp,
  humanBytes,
  scryptHash,
  scryptVerify,
  run,
  exists,
  existsSync,
  ensureDir,
  copyDir,
  safeJoin,
  parseBool,
};
