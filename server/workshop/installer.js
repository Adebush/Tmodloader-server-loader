'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { loadSettings, db } = require('../db');
const { tmodPaths } = require('../config');
const { jobs } = require('../jobs');
const { run, exists, nowSec, sleep, oneLine } = require('../util');
const steam = require('./steam');
const indexer = require('./indexer');
const { logBus } = require('../logbus');

// ---------------------------------------------------------------- mods folder

function modsDir() {
  return tmodPaths().modsDir;
}

async function ensureModsDir() {
  const dir = modsDir();
  await fsp.mkdir(dir, { recursive: true });
  return dir;
}

async function readEnabled() {
  const file = path.join(modsDir(), 'enabled.json');
  try {
    const raw = JSON.parse(await fsp.readFile(file, 'utf8'));
    return Array.isArray(raw) ? raw.map(String) : [];
  } catch {
    return null; // no enabled.json means "everything enabled"
  }
}

async function writeEnabled(names) {
  const file = path.join(modsDir(), 'enabled.json');
  await fsp.writeFile(file, JSON.stringify([...new Set(names)], null, 2));
}

async function listInstalled() {
  const dir = await ensureModsDir();
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const enabled = await readEnabled();
  const installRows = db.prepare('SELECT * FROM installs').all();
  const byFile = new Map();
  for (const row of installRows) {
    for (const f of String(row.tmod_file || '').split(',').filter(Boolean)) byFile.set(f, row);
  }
  const mods = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.tmod')) continue;
    const full = path.join(dir, entry.name);
    const stat = await fsp.stat(full);
    const name = entry.name.replace(/\.tmod$/i, '');
    const install = byFile.get(entry.name) || null;
    let updateAvailable = false;
    if (install && install.workshop_upd) {
      const cached = db.prepare('SELECT updated_at FROM mods WHERE id = ?').get(install.id);
      if (cached && cached.updated_at > install.workshop_upd + 60) updateAvailable = true;
    }
    mods.push({
      file: entry.name,
      name,
      size: stat.size,
      modified: Math.floor(stat.mtimeMs / 1000),
      enabled: enabled === null ? true : enabled.includes(name),
      workshopId: install ? install.id : null,
      title: install ? install.title : '',
      updateAvailable,
      installedAt: install ? install.installed_at : Math.floor(stat.mtimeMs / 1000),
    });
  }
  mods.sort((a, b) => b.modified - a.modified);
  return mods;
}

async function setEnabled(file, enabled) {
  const name = String(file).replace(/\.tmod$/i, '');
  const dir = await ensureModsDir();
  if (!(await exists(path.join(dir, `${name}.tmod`)))) {
    const err = new Error(`mod not found: ${name}`);
    err.code = 'ENOENT';
    throw err;
  }
  const current = (await readEnabled()) || (await listAllNames());
  const set = new Set(current);
  if (enabled) set.add(name);
  else set.delete(name);
  await writeEnabled([...set]);
  return true;
}

async function listAllNames() {
  const dir = await ensureModsDir();
  const entries = await fsp.readdir(dir);
  return entries.filter((f) => f.toLowerCase().endsWith('.tmod')).map((f) => f.replace(/\.tmod$/i, ''));
}

async function uninstall(fileName) {
  const dir = await ensureModsDir();
  const base = path.basename(String(fileName));
  if (!base.toLowerCase().endsWith('.tmod')) throw new Error('not a tmod file');
  const install = db
    .prepare('SELECT * FROM installs WHERE tmod_file LIKE ?')
    .all(`%${base}%`)
    .find((row) => String(row.tmod_file).split(',').includes(base));
  const target = path.join(dir, base);
  if (!(await exists(target))) throw new Error(`file missing: ${base}`);
  await fsp.unlink(target);
  if (install) {
    const remaining = String(install.tmod_file)
      .split(',')
      .filter((f) => f && f !== base);
    if (remaining.length === 0) db.prepare('DELETE FROM installs WHERE id = ?').run(install.id);
    else db.prepare('UPDATE installs SET tmod_file = ? WHERE id = ?').run(remaining.join(','), install.id);
  }
  const enabled = (await readEnabled()) || (await listAllNames());
  await writeEnabled(enabled.filter((n) => n !== base.replace(/\.tmod$/i, '')));
  logBus.push(`uninstalled ${base}`, 'mods', 'ok');
  return true;
}

// ------------------------------------------------------------- download paths

function candidateCacheDirs() {
  const s = loadSettings();
  const paths = tmodPaths();
  const dirs = [];
  if (paths.steamWorkshopDir) dirs.push(paths.steamWorkshopDir);
  if (process.env.STEAM_WORKSHOP_DIRS) {
    dirs.push(...process.env.STEAM_WORKSHOP_DIRS.split(/[;,]/).filter(Boolean));
  }
  dirs.push(
    path.join(os.homedir(), '.steam', 'steam', 'steamapps', 'workshop', 'content', s.steamAppId || '1281930'),
    path.join(os.homedir(), 'Steam', 'steamapps', 'workshop', 'content', s.steamAppId || '1281930'),
    path.join('/', 'steam', 'steamapps', 'workshop', 'content', s.steamAppId || '1281930'),
    path.join('/', 'home', 'steam', '.local', 'share', 'Steam', 'steamapps', 'workshop', 'content', s.steamAppId || '1281930'),
  );
  return [...new Set(dirs)];
}

async function findTmods(dir, depth = 0) {
  if (depth > 4) return [];
  const out = [];
  let entries;
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...(await findTmods(full, depth + 1)));
    else if (entry.isFile() && entry.name.toLowerCase().endsWith('.tmod')) out.push(full);
  }
  return out;
}

async function copyTmodsIntoMods(files, jobId = null) {
  const dir = await ensureModsDir();
  const copied = [];
  for (const file of files) {
    const target = path.join(dir, path.basename(file));
    await fsp.copyFile(file, target);
    copied.push(path.basename(file));
    if (jobId) jobs.log(jobId, `copied ${path.basename(file)}`);
  }
  return copied;
}

async function runSteamCmd(workshopId, jobId) {
  const s = loadSettings();
  const cmd = s.steamcmdPath || 'steamcmd';
  const installRoot = path.join(tmodPaths().workshopCacheDir, 'steamcmd');
  await fsp.mkdir(installRoot, { recursive: true });

  const args = ['+force_install_dir', installRoot];
  if (s.steamUser) {
    args.push('+login', s.steamUser, s.steamPass || '');
  } else {
    args.push('+login', 'anonymous');
  }
  args.push('+workshop_download_item', s.steamAppId || '1281930', String(workshopId), 'validate', '+quit');

  if (jobId) jobs.log(jobId, `steamcmd ${s.steamAppId || '1281930'}/${workshopId}`);
  const result = await run(cmd, args, { timeout: 12 * 60 * 1000 });
  const output = `${result.stdout}\n${result.stderr}`;
  logBus.push(output, 'steamcmd', result.code === 0 ? 'info' : 'error');
  if (/ERROR!|Failed to install|Invalid Password/i.test(output) && !/Success\. Downloaded item/.test(output)) {
    throw new Error(
      s.steamUser
        ? 'steamcmd reported an error; check the account owns Terraria and the credentials are valid'
        : 'steamcmd cannot download workshop items anonymously; configure a Steam account in Settings',
    );
  }
  const downloaded = path.join(
    installRoot,
    'steamapps',
    'workshop',
    'content',
    s.steamAppId || '1281930',
    String(workshopId),
  );
  // SteamCMD may honour the default steamapps location instead of force_install_dir.
  const fallback = path.join(path.dirname(cmd), 'steamapps', 'workshop', 'content', s.steamAppId || '1281930', String(workshopId));
  for (const dir of [downloaded, fallback]) {
    if (await exists(dir)) {
      const tmods = await findTmods(dir);
      if (tmods.length) return tmods;
    }
  }
  throw new Error('steamcmd finished but no .tmod file was produced for this item');
}

async function runCustomCommand(workshopId, destDir, jobId) {
  const s = loadSettings();
  if (!s.workshopDownloadCmd) return null;
  const command = s.workshopDownloadCmd
    .replaceAll('{id}', String(workshopId))
    .replaceAll('{appid}', s.steamAppId || '1281930')
    .replaceAll('{dest}', destDir)
    .replaceAll('{modsDir}', modsDir());
  if (jobId) jobs.log(jobId, `custom downloader: ${oneLine(command, 120)}`);
  const result = await run('/bin/sh', ['-c', command], { timeout: 10 * 60 * 1000 });
  logBus.push(`${result.stdout}\n${result.stderr}`, 'downloader', result.code === 0 ? 'info' : 'error');
  return findTmods(destDir);
}

async function locateCachedCopy(workshopId) {
  for (const base of candidateCacheDirs()) {
    const dir = path.join(base, String(workshopId));
    if (await exists(dir)) {
      const tmods = await findTmods(dir);
      if (tmods.length) return tmods;
    }
  }
  return null;
}

async function downloadWorkshopItem(workshopId, jobId) {
  const dest = path.join(tmodPaths().tmpDir, `ws-${workshopId}-${Date.now()}`);
  await fsp.mkdir(dest, { recursive: true });

  const cached = await locateCachedCopy(workshopId);
  if (cached) {
    if (jobId) jobs.log(jobId, 'found the item in the local Steam workshop cache');
    return cached;
  }

  const custom = await runCustomCommand(workshopId, dest, jobId);
  if (custom && custom.length) return custom;

  const viaSteamCmd = await runSteamCmd(workshopId, jobId);
  if (viaSteamCmd && viaSteamCmd.length) return viaSteamCmd;

  throw new Error(
    'no download channel available: set a Steam account (STEAM_USER/STEAM_PASS), point WORKSHOP_DOWNLOAD_CMD at your downloader, or upload the .tmod manually',
  );
}

// ------------------------------------------------------------------- installs

function recordInstall(meta, files) {
  const now = nowSec();
  const existing = db.prepare('SELECT * FROM installs WHERE id = ?').get(String(meta.id));
  const tmodFile = files.join(',');
  if (existing) {
    db.prepare(
      'UPDATE installs SET title = ?, tmod_file = ?, mod_name = ?, size = ?, workshop_upd = ?, updated_at = ?, state = ?, error = ? WHERE id = ?',
    ).run(
      meta.title || existing.title,
      tmodFile,
      files[0]?.replace(/\.tmod$/i, '') || existing.mod_name,
      meta.fileSize || existing.size,
      meta.updatedAt || existing.workshop_upd,
      now,
      'installed',
      '',
      String(meta.id),
    );
  } else {
    db.prepare(
      'INSERT INTO installs (id, title, tmod_file, mod_name, size, workshop_upd, installed_at, updated_at, state) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(
      String(meta.id),
      meta.title || '',
      tmodFile,
      files[0]?.replace(/\.tmod$/i, '') || '',
      meta.fileSize || 0,
      meta.updatedAt || 0,
      now,
      now,
      'installed',
    );
  }
}

async function installWorkshop(id, { force = false, jobId = null } = {}) {
  const workshopId = String(id || '').trim();
  if (!/^\d{6,20}$/.test(workshopId)) throw new Error('invalid workshop id');

  const job = jobId
    ? jobs.get(jobId) || jobs.create('install', `安装工坊模组 ${workshopId}`, { workshopId })
    : jobs.create('install', `安装工坊模组 ${workshopId}`, { workshopId });
  try {
    jobs.progress(job.id, 5, '解析模组信息');
    let meta = indexer.getMod(workshopId);
    if (!meta) {
      const details = await steam.getDetails([workshopId]);
      if (!details.length) throw new Error('workshop item not found');
      indexer.upsertMods(details);
      meta = indexer.getMod(workshopId);
    }

    jobs.progress(job.id, 15, `下载 ${meta ? meta.title : workshopId}`);
    const files = await downloadWorkshopItem(workshopId, job.id);

    jobs.progress(job.id, 70, `写入 ${files.length} 个 .tmod`);
    const copied = await copyTmodsIntoMods(files, job.id);
    if (!copied.length) throw new Error('下载完成但没有找到 .tmod 文件');

    recordInstall(meta || { id: workshopId }, copied);
    const enabled = (await readEnabled()) || (await listAllNames());
    const names = [...new Set([...enabled, ...copied.map((f) => f.replace(/\.tmod$/i, ''))])];
    await writeEnabled(names);

    jobs.finish(job.id, 'done', `已安装 ${copied.join(', ')}`);
    logBus.push(`installed workshop item ${workshopId} -> ${copied.join(', ')}`, 'mods', 'ok');
    return { job: jobs.get(job.id), files: copied, meta };
  } catch (err) {
    jobs.finish(job.id, 'error', err.message);
    logBus.push(`install ${workshopId} failed: ${err.message}`, 'mods', 'error');
    throw err;
  }
}

async function installPack(input, originalName, { jobTitle, jobId = null } = {}) {
  const buffer = Buffer.isBuffer(input) ? input : null;
  const sourcePath = typeof input === 'string' ? input : null;
  const job = jobId
    ? jobs.get(jobId) || jobs.create('install-pack', jobTitle || `安装模组包 ${originalName}`, { name: originalName })
    : jobs.create('install-pack', jobTitle || `安装模组包 ${originalName}`, { name: originalName });
  const ext = path.extname(String(originalName || '')).toLowerCase();
  const work = path.join(tmodPaths().tmpDir, `pack-${Date.now()}`);
  await fsp.mkdir(work, { recursive: true });
  try {
    jobs.progress(job.id, 10, '解包');
    if (ext === '.tmod') {
      const file = path.join(work, path.basename(originalName));
      if (sourcePath) await fsp.copyFile(sourcePath, file);
      else await fsp.writeFile(file, buffer);
      jobs.progress(job.id, 60, '写入 Mods');
      const copied = await copyTmodsIntoMods([file], job.id);
      const enabled = (await readEnabled()) || (await listAllNames());
      await writeEnabled([...new Set([...enabled, ...copied.map((f) => f.replace(/\.tmod$/i, ''))])]);
      jobs.finish(job.id, 'done', `已安装 ${copied.length} 个模组`);
      return { job: jobs.get(job.id), files: copied };
    }

    if (ext !== '.zip') throw new Error('仅支持 .zip 或 .tmod');
    const zip = new AdmZip(sourcePath || buffer);
    const entries = zip.getEntries();
    for (const entry of entries) {
      const name = entry.entryName;
      if (name.includes('..') || path.isAbsolute(name)) continue;
      if (entry.isDirectory) continue;
      if (!name.toLowerCase().endsWith('.tmod')) continue;
      const target = path.join(work, path.basename(name));
      await fsp.writeFile(target, entry.getData());
    }
    const found = await findTmods(work);
    if (!found.length) throw new Error('压缩包内没有 .tmod 文件');
    if (found.length > 200) throw new Error('压缩包内模组数量异常（>200）');
    jobs.progress(job.id, 70, `写入 ${found.length} 个 .tmod`);
    const copied = await copyTmodsIntoMods(found, job.id);
    const enabled = (await readEnabled()) || (await listAllNames());
    await writeEnabled([...new Set([...enabled, ...copied.map((f) => f.replace(/\.tmod$/i, ''))])]);
    jobs.finish(job.id, 'done', `已安装 ${copied.length} 个模组`);
    logBus.push(`installed pack ${originalName}: ${copied.length} mods`, 'mods', 'ok');
    return { job: jobs.get(job.id), files: copied };
  } catch (err) {
    jobs.finish(job.id, 'error', err.message);
    throw err;
  } finally {
    fsp.rm(work, { recursive: true, force: true }).catch(() => {});
  }
}

async function updateMod(workshopId, { jobId = null } = {}) {
  const rows = db.prepare('SELECT * FROM installs WHERE id = ?').get(String(workshopId));
  if (!rows) throw new Error('this mod was not installed from the workshop');
  await steam.getDetails([workshopId]).then((d) => d.length && indexer.upsertMods(d));
  return installWorkshop(workshopId, { force: true, jobId });
}

async function checkUpdates() {
  const rows = db.prepare('SELECT * FROM installs').all();
  if (!rows.length) return { checked: 0, updates: [] };
  const ids = rows.map((r) => r.id);
  const details = [];
  for (let i = 0; i < ids.length; i += 100) {
    const chunk = ids.slice(i, i + 100);
    // eslint-disable-next-line no-await-in-loop
    const part = await steam.getDetails(chunk);
    details.push(...part);
    // eslint-disable-next-line no-await-in-loop
    if (i + 100 < ids.length) await sleep(1200);
  }
  if (details.length) indexer.upsertMods(details);
  const updates = [];
  for (const row of rows) {
    const meta = indexer.getMod(row.id);
    if (meta && meta.updatedAt > (row.workshop_upd || 0) + 60) {
      updates.push({ id: row.id, title: row.title, local: row.workshop_upd, remote: meta.updatedAt });
    }
  }
  return { checked: rows.length, updates };
}

module.exports = {
  modsDir,
  listInstalled,
  setEnabled,
  uninstall,
  installWorkshop,
  installPack,
  updateMod,
  checkUpdates,
  downloadWorkshopItem,
  findTmods,
  copyTmodsIntoMods,
  readEnabled,
  writeEnabled,
};
