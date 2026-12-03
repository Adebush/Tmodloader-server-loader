'use strict';

/**
 * Locate tModLoader installations without asking the user to browse the
 * filesystem. Free hosting panels (Jianhuanhuan and friends) usually only
 * expose /root to their file manager, while the game server may live anywhere
 * in the container - so the scan runs from the panel process and reports
 * candidates with enough detail to pick one.
 */

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { ROOT, tmodPaths } = require('./config');
const { loadSettings } = require('./db');
const { existsSync } = require('./util');

const SKIP_DIRS = new Set([
  'proc',
  'sys',
  'dev',
  'run',
  'snap',
  'boot',
  'lost+found',
  'node_modules',
  '.git',
  '.cache',
  '.npm',
  '.local',
  '__pycache__',
  'steamapps_workshop_skip',
  'workshop',
  'downloads',
]);

const MAX_DIRS = 12000;
const MAX_DEPTH = 5;
const TIME_BUDGET_MS = 9000;

function defaultRoots() {
  const out = [];
  const add = (p) => {
    if (p && !out.includes(p)) out.push(p);
  };

  if (process.platform === 'win32') {
    add(process.env.SystemDrive ? `${process.env.SystemDrive}\\` : 'C:\\');
    add(process.env.USERPROFILE ? path.join(process.env.USERPROFILE, 'Documents', 'My Games', 'Terraria', 'tModLoader') : '');
    add(process.env.ProgramFiles ? path.join(process.env.ProgramFiles, 'Steam', 'steamapps', 'common', 'tModLoader') : '');
    add(process.env['ProgramFiles(x86)'] ? path.join(process.env['ProgramFiles(x86)'], 'Steam', 'steamapps', 'common', 'tModLoader') : '');
    add(process.cwd());
    add(ROOT);
    return out.filter(Boolean);
  }

  const home = os.homedir();
  add(home);
  add('/root');
  add('/home');
  add('/opt');
  add('/srv');
  add('/mnt');
  add('/media');
  add('/data');
  add('/workspace');
  add('/app');
  add('/var/lib');
  add('/usr/local');
  add('/tmp');
  add(process.cwd());
  add(ROOT);
  add('/');
  return [...new Set(out)];
}

async function fileCount(dir, ext) {
  try {
    const entries = await fsp.readdir(dir, { withFileTypes: true });
    let count = 0;
    for (const entry of entries) {
      if (entry.isFile() && entry.name.toLowerCase().endsWith(ext)) count += 1;
    }
    return count;
  } catch {
    return 0;
  }
}

async function inspect(dir) {
  const isDir = await fsp
    .stat(dir)
    .then((s) => s.isDirectory())
    .catch(() => false);
  if (!isDir) return null;

  const checks = {
    dll: existsSync(path.join(dir, 'tModLoader.dll')),
    launcher: existsSync(path.join(dir, 'tModLoaderServer')),
    exe: existsSync(path.join(dir, 'tModLoaderServer.exe')),
    shell: existsSync(path.join(dir, 'start-tModLoaderServer.sh')),
    mods: existsSync(path.join(dir, 'Mods')),
    worlds: existsSync(path.join(dir, 'Worlds')),
    config: existsSync(path.join(dir, 'serverconfig.txt')),
  };

  let kind = '';
  if (checks.dll) kind = 'dotnet';
  else if (checks.launcher) kind = 'launcher';
  else if (checks.exe) kind = 'windows';
  else if (checks.shell) kind = 'shell';
  if (!kind) return null;

  let writable = false;
  try {
    await fsp.access(dir, fs.constants.W_OK);
    writable = true;
  } catch {
    writable = false;
  }

  const [modCount, worldCount] = await Promise.all([
    checks.mods ? fileCount(path.join(dir, 'Mods'), '.tmod') : 0,
    checks.worlds ? fileCount(path.join(dir, 'Worlds'), '.wld') : 0,
  ]);

  let version = '';
  try {
    const v = path.join(dir, 'version.txt');
    if (existsSync(v)) version = fs.readFileSync(v, 'utf8').trim().split(/\s+/)[0];
  } catch {
    /* optional */
  }

  let score = 0;
  if (checks.dll) score += 60;
  if (checks.launcher) score += 50;
  if (checks.exe) score += 50;
  if (checks.shell) score += 40;
  score += Math.min(20, modCount);
  if (checks.worlds) score += 8;
  if (checks.config) score += 5;
  if (writable) score += 6;
  if (/^\/(root|home|opt|srv|mnt|data|workspace)\b/.test(dir)) score += 8;
  score += Math.min(10, worldCount);

  return {
    path: dir,
    kind,
    hasMods: checks.mods,
    hasWorlds: checks.worlds,
    hasConfig: checks.config,
    modCount,
    worldCount,
    version,
    writable,
    score,
    label:
      kind === 'dotnet'
        ? 'tModLoader.dll（dotnet 启动）'
        : kind === 'launcher'
          ? 'tModLoaderServer（Linux 启动脚本）'
          : kind === 'windows'
            ? 'tModLoaderServer.exe'
            : 'start-tModLoaderServer.sh',
    suggest: kind === 'dotnet' || kind === 'launcher' ? 'recommended' : 'possible',
  };
}

async function scan({ roots, timeoutMs = TIME_BUDGET_MS, maxDepth = MAX_DEPTH, force = false } = {}) {
  const started = Date.now();
  const candidates = [];
  const seen = new Set();
  const visited = new Set();
  const queue = [];

  const push = (dir, depth) => {
    if (!dir) return;
    let resolved;
    try {
      resolved = path.resolve(dir);
    } catch {
      return;
    }
    if (visited.has(resolved)) return;
    visited.add(resolved);
    queue.push({ dir: resolved, depth });
  };

  // Already configured path always comes first.
  const configured = loadSettings().tmodDir || process.env.TMOD_DIR;
  if (configured) push(configured, 0);
  for (const root of roots || defaultRoots()) push(root, 0);
  push(tmodPaths().tmodDir, 0);

  let scanned = 0;
  while (queue.length && scanned < MAX_DIRS && Date.now() - started < timeoutMs) {
    const { dir, depth } = queue.shift();
    scanned += 1;

    let entries;
    try {
      // eslint-disable-next-line no-await-in-loop
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }

    const names = new Set(entries.map((e) => e.name));
    const looksLikeInstall =
      names.has('tModLoader.dll') ||
      names.has('tModLoaderServer') ||
      names.has('tModLoaderServer.exe') ||
      names.has('start-tModLoaderServer.sh');

    if (looksLikeInstall && !seen.has(dir)) {
      seen.add(dir);
      // eslint-disable-next-line no-await-in-loop
      const info = await inspect(dir);
      if (info) candidates.push(info);
    }

    if (depth >= maxDepth) continue;
    const isRootScan = dir === '/' || /^[A-Za-z]:\\?$/.test(dir);
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (SKIP_DIRS.has(entry.name)) continue;
      if (entry.name.startsWith('.') && entry.name !== '.steam') continue;
      // Skimming all of / at depth 1 is noisy and slow; go two levels deep.
      if (isRootScan && depth >= 1) continue;
      push(path.join(dir, entry.name), depth + 1);
      if (queue.length > MAX_DIRS * 2) break;
    }
  }

  candidates.sort((a, b) => b.score - a.score || a.path.length - b.path.length);
  return {
    candidates,
    scanned,
    tookMs: Date.now() - started,
    roots: (roots || defaultRoots()).slice(0, 20),
  };
}

async function validate(input) {
  const target = String(input || '').trim();
  if (!target) return { valid: false, error: '路径不能为空' };
  const resolved = path.resolve(target);
  if (!existsSync(resolved)) return { valid: false, error: `目录不存在：${resolved}` };
  const info = await inspect(resolved);
  if (!info) {
    return {
      valid: false,
      error: '该目录里没有 tModLoader.dll / tModLoaderServer，请选择包含服务器程序的目录',
    };
  }
  info.valid = true;
  return info;
}

module.exports = { scan, validate, defaultRoots, inspect };
