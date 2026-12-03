'use strict';

const os = require('node:os');
const path = require('node:path');
const fs = require('node:fs');
const { ROOT, DATA_DIR, loadSettings } = require('./db');
const { existsSync } = require('./util');

// PANEL_PORT wins so the host's own PORT (often the game port) stays intact
// for the child tModLoader process.
const PORT = Number(process.env.PANEL_PORT || process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';

/** Platform default save folder used by tModLoader when no -savedirectory is passed. */
function platformSaveDir() {
  const home = os.homedir();
  if (process.platform === 'win32') {
    return path.join(process.env.USERPROFILE || home, 'Documents', 'My Games', 'Terraria', 'tModLoader');
  }
  if (process.platform === 'darwin') {
    return path.join(home, 'Library', 'Application Support', 'Terraria', 'tModLoader');
  }
  const xdg = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  return path.join(xdg, 'Terraria', 'tModLoader');
}

function detectTmodDir() {
  const s = loadSettings();
  if (s.tmodDir) return path.resolve(s.tmodDir);
  const candidates = [
    process.env.TMOD_DIR,
    path.join(ROOT, 'tmodloader'),
    path.join(ROOT, 'server'),
    path.join(os.homedir(), 'tmodloader'),
    '/opt/tmodloader',
    '/srv/tmodloader',
    'C:\\tmodloader',
  ].filter(Boolean);
  for (const dir of candidates) {
    if (
      existsSync(path.join(dir, 'tModLoader.dll')) ||
      existsSync(path.join(dir, 'tModLoaderServer')) ||
      existsSync(path.join(dir, 'tModLoaderServer.exe')) ||
      existsSync(path.join(dir, 'start-tModLoaderServer.sh'))
    ) {
      return path.resolve(dir);
    }
  }
  return s.tmodDir ? path.resolve(s.tmodDir) : '';
}

function tmodPaths() {
  const s = loadSettings();
  const dir = detectTmodDir();
  const modsDir = dir ? path.join(dir, 'Mods') : path.join(ROOT, 'tmodloader', 'Mods');
  const serverConfigFile = s.serverConfigFile
    ? path.resolve(s.serverConfigFile)
    : dir
      ? path.join(dir, 'serverconfig.txt')
      : path.join(ROOT, 'tmodloader', 'serverconfig.txt');

  let worldsDir = s.worldsDir ? path.resolve(s.worldsDir) : '';
  if (!worldsDir && dir && existsSync(path.join(dir, 'Worlds'))) worldsDir = path.join(dir, 'Worlds');
  if (!worldsDir) worldsDir = path.join(platformSaveDir(), 'Worlds');

  return {
    tmodDir: dir,
    modsDir,
    worldsDir,
    serverConfigFile,
    saveDir: path.dirname(worldsDir),
    steamWorkshopDir: dir ? path.join(dir, 'steamapps', 'workshop', 'content', s.steamAppId || '1281930') : '',
    backupsDir: path.join(DATA_DIR, 'backups'),
    uploadsDir: path.join(DATA_DIR, 'uploads'),
    tmpDir: path.join(DATA_DIR, 'tmp'),
    workshopCacheDir: path.join(DATA_DIR, 'workshop'),
  };
}

function tmodBinary() {
  const { tmodDir } = tmodPaths();
  if (!tmodDir) return null;
  const linuxLauncher = path.join(tmodDir, 'tModLoaderServer');
  const winLauncher = path.join(tmodDir, 'tModLoaderServer.exe');
  const shLauncher = path.join(tmodDir, 'start-tModLoaderServer.sh');
  const dll = path.join(tmodDir, 'tModLoader.dll');
  if (process.platform === 'win32' && existsSync(winLauncher)) {
    return { command: winLauncher, baseArgs: [], kind: 'launcher' };
  }
  if (existsSync(linuxLauncher)) {
    return { command: linuxLauncher, baseArgs: [], kind: 'launcher' };
  }
  if (existsSync(shLauncher)) {
    return { command: 'bash', baseArgs: [shLauncher], kind: 'launcher' };
  }
  if (existsSync(dll)) {
    return { command: 'dotnet', baseArgs: [dll, '-server'], kind: 'dotnet' };
  }
  return null;
}

/**
 * A user-configured launch command wins over binary auto-detection. Host
 * panels (Simpfun etc.) need `mise exec`/`dotnet` wrappers that only make
 * sense as a shell command.
 */
function tmodLaunchCommand() {
  const s = loadSettings();
  const command = String(s.serverLaunchCmd || process.env.TMOD_LAUNCH_CMD || '').trim();
  if (!command) return null;
  const shell = existsSync('/bin/bash') ? '/bin/bash' : '/bin/sh';
  return {
    command: shell,
    baseArgs: ['-lc', command],
    kind: 'custom',
    display: command,
    cwd: tmodPaths().tmodDir || undefined,
  };
}

function ensureDirs() {
  const p = tmodPaths();
  for (const dir of [p.backupsDir, p.uploadsDir, p.tmpDir, p.workshopCacheDir]) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return p;
}

/** The public URL the panel is reachable at (used in docs/QR links). */
function publicUrl() {
  const s = loadSettings();
  if (s.publicUrl) return s.publicUrl.replace(/\/$/, '');
  return `http://localhost:${PORT}`;
}

module.exports = {
  ROOT,
  DATA_DIR,
  PORT,
  HOST,
  platformSaveDir,
  detectTmodDir,
  tmodPaths,
  tmodBinary,
  tmodLaunchCommand,
  ensureDirs,
  publicUrl,
};
