'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { DatabaseSync } = require('node:sqlite');

const ROOT = path.resolve(__dirname, '..');
const DATA_DIR = process.env.DATA_DIR ? path.resolve(process.env.DATA_DIR) : path.join(ROOT, 'data');
fs.mkdirSync(DATA_DIR, { recursive: true });

const DB_PATH = process.env.DB_PATH || path.join(DATA_DIR, 'panel.db');
const db = new DatabaseSync(DB_PATH);

db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA synchronous = NORMAL');
db.exec('PRAGMA foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS mods (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL DEFAULT '',
  norm          TEXT NOT NULL DEFAULT '',
  aliases       TEXT NOT NULL DEFAULT '',
  alias_norm    TEXT NOT NULL DEFAULT '',
  author        TEXT NOT NULL DEFAULT '',
  author_norm   TEXT NOT NULL DEFAULT '',
  tags          TEXT NOT NULL DEFAULT '',
  tags_norm     TEXT NOT NULL DEFAULT '',
  description   TEXT NOT NULL DEFAULT '',
  desc_norm     TEXT NOT NULL DEFAULT '',
  pinyin        TEXT NOT NULL DEFAULT '',
  initials      TEXT NOT NULL DEFAULT '',
  thumb         TEXT NOT NULL DEFAULT '',
  filename      TEXT NOT NULL DEFAULT '',
  file_size     INTEGER NOT NULL DEFAULT 0,
  subs          INTEGER NOT NULL DEFAULT 0,
  views         INTEGER NOT NULL DEFAULT 0,
  favorites     INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL DEFAULT 0,
  tags_json     TEXT NOT NULL DEFAULT '[]',
  source        TEXT NOT NULL DEFAULT 'browse',
  fetched_at    INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_mods_norm ON mods(norm);
CREATE INDEX IF NOT EXISTS idx_mods_subs ON mods(subs DESC);
CREATE INDEX IF NOT EXISTS idx_mods_updated ON mods(updated_at DESC);

CREATE TABLE IF NOT EXISTS mod_aliases (
  id    TEXT NOT NULL,
  alias TEXT NOT NULL,
  norm  TEXT NOT NULL,
  PRIMARY KEY (id, norm)
);
CREATE INDEX IF NOT EXISTS idx_alias_norm ON mod_aliases(norm);

CREATE TABLE IF NOT EXISTS installs (
  id            TEXT PRIMARY KEY,
  title         TEXT NOT NULL DEFAULT '',
  tmod_file     TEXT NOT NULL DEFAULT '',
  mod_name      TEXT NOT NULL DEFAULT '',
  size          INTEGER NOT NULL DEFAULT 0,
  workshop_upd  INTEGER NOT NULL DEFAULT 0,
  installed_at  INTEGER NOT NULL DEFAULT 0,
  updated_at    INTEGER NOT NULL DEFAULT 0,
  state         TEXT NOT NULL DEFAULT 'installed',
  error         TEXT NOT NULL DEFAULT ''
);

CREATE TABLE IF NOT EXISTS jobs (
  id         TEXT PRIMARY KEY,
  type       TEXT NOT NULL,
  title      TEXT NOT NULL DEFAULT '',
  state      TEXT NOT NULL DEFAULT 'queued',
  progress   REAL NOT NULL DEFAULT 0,
  message    TEXT NOT NULL DEFAULT '',
  payload    TEXT NOT NULL DEFAULT '{}',
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_jobs_created ON jobs(created_at DESC);
`);

const DEFAULT_SETTINGS = {
  // tModLoader install directory (contains tModLoader.dll or tModLoaderServer)
  tmodDir: process.env.TMOD_DIR || '',
  worldsDir: '',
  serverConfigFile: '',
  // workshop download channel
  steamcmdPath: process.env.STEAMCMD_PATH || 'steamcmd',
  steamUser: process.env.STEAM_USER || '',
  steamPass: process.env.STEAM_PASS || '',
  workshopDownloadCmd: process.env.WORKSHOP_DOWNLOAD_CMD || '',
  steamAppId: '1281930',
  terrariaAppId: '105600',
  steamApiKey: process.env.STEAM_API_KEY || '',
  // Optional full command used to start the game server (shell syntax allowed).
  // Used by host panels whose start.sh must launch the panel instead.
  serverLaunchCmd: process.env.TMOD_LAUNCH_CMD || '',
  // behaviour
  autoSyncMinutes: '0',
  syncPages: '40',
  lastSyncAt: '0',
  logBufferLines: '4000',
  publicUrl: '',
  sessionSecret: '',
  passwordHash: '',
  firstRun: '1',
  seedAliasesVersion: '0',
};

function getRaw(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : undefined;
}

function setRaw(key, value) {
  db.prepare(
    'INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value',
  ).run(key, String(value));
}

function loadSettings() {
  const out = { ...DEFAULT_SETTINGS };
  for (const row of db.prepare('SELECT key, value FROM settings').all()) {
    out[row.key] = row.value;
  }
  if (process.env.PANEL_PASSWORD) out.envPassword = process.env.PANEL_PASSWORD;
  return out;
}

function saveSettings(patch) {
  const allowed = new Set(Object.keys(DEFAULT_SETTINGS));
  for (const [key, value] of Object.entries(patch || {})) {
    if (!allowed.has(key)) continue;
    setRaw(key, value === null || value === undefined ? '' : value);
  }
}

function settingsForClient() {
  const s = loadSettings();
  const masked = { ...s };
  masked.steamPass = s.steamPass ? '••••••••' : '';
  masked.steamApiKey = s.steamApiKey ? `${s.steamApiKey.slice(0, 4)}••••••••` : '';
  masked.passwordHash = undefined;
  masked.sessionSecret = undefined;
  masked.envPassword = s.envPassword ? 'set' : '';
  masked.hasPassword = Boolean(s.passwordHash || s.envPassword);
  masked.panelPort = process.env.PANEL_PORT || process.env.PORT || 3000;
  return masked;
}

function ensureSecret() {
  let secret = getRaw('sessionSecret');
  if (!secret) {
    secret = require('node:crypto').randomBytes(32).toString('hex');
    setRaw('sessionSecret', secret);
  }
  return secret;
}

module.exports = {
  db,
  DB_PATH,
  DATA_DIR,
  ROOT,
  DEFAULT_SETTINGS,
  getRaw,
  setRaw,
  loadSettings,
  saveSettings,
  settingsForClient,
  ensureSecret,
};
