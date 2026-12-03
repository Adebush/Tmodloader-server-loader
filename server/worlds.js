'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const AdmZip = require('adm-zip');
const { tmodPaths } = require('./config');
const { tmodServer } = require('./tmod');
const { logBus } = require('./logbus');
const { jobs } = require('./jobs');
const { run, exists, oneLine, nowSec, safeJoin } = require('./util');

const WORLD_SIZES = {
  1: { label: '小世界', width: 4200, height: 1200 },
  2: { label: '中世界', width: 6400, height: 1800 },
  3: { label: '大世界', width: 8400, height: 2400 },
};
const DIFFICULTIES = { 0: '经典', 1: '专家', 2: '大师', 3: '旅行' };

/** Read a 7-bit encoded string at offset. Terraria uses this everywhere. */
function readString(buf, offset, max = 128) {
  let pos = offset;
  let length = 0;
  let shift = 0;
  for (;;) {
    if (pos >= buf.length) return null;
    const byte = buf[pos];
    pos += 1;
    length |= (byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) break;
    shift += 7;
    if (shift > 21) return null;
  }
  if (length <= 0 || length > max || pos + length > buf.length) return null;
  return { value: buf.slice(pos, pos + length).toString('utf8'), next: pos + length };
}

function looksPrintable(s) {
  return typeof s === 'string' && s.length > 0 && !/[\u0000-\u001f\u007f]/.test(s);
}

/**
 * Parse the first kilobyte of a .wld file. The format has shifted across
 * versions, so name/seed are probed at the two known offsets and validated.
 */
function parseWorldHeader(buffer) {
  const fallback = { name: '', seed: '', size: '', difficulty: '', version: 0, sizeBytes: buffer.length };
  try {
    if (buffer.length < 64) return fallback;
    const version = buffer.readInt32LE(0);
    fallback.version = version;
    const magic = buffer.slice(5, 12).toString('ascii');
    if (magic !== 'relogic') return fallback;

    let name = null;
    let cursor = 0;
    for (const start of [22, 14]) {
      const parsed = readString(buffer, start, 64);
      if (parsed && looksPrintable(parsed.value)) {
        name = parsed.value;
        cursor = parsed.next;
        break;
      }
    }
    if (!name) return fallback;
    fallback.name = name;

    const seed = readString(buffer, cursor, 128);
    if (seed && looksPrintable(seed.value)) {
      fallback.seed = seed.value;
      cursor = seed.next;
    }

    // guid(16) + worldId(8) + bounds(4*4) + height/width(2*4)
    cursor += 16 + 8 + 16;
    if (cursor + 8 <= buffer.length) {
      const height = buffer.readInt32LE(cursor);
      const width = buffer.readInt32LE(cursor + 4);
      cursor += 8;
      for (const [, entry] of Object.entries(WORLD_SIZES)) {
        if (Math.abs(width - entry.width) <= 200 || Math.abs(height - entry.height) <= 200) {
          fallback.size = entry.label;
          break;
        }
      }
      if (!fallback.size && width > 0) fallback.size = `${width}×${height}`;
      if (cursor + 4 <= buffer.length) {
        const mode = buffer.readInt32LE(cursor);
        if (mode >= 0 && mode <= 3 && version >= 209) fallback.difficulty = DIFFICULTIES[mode] || '';
      }
    }
    return fallback;
  } catch {
    return fallback;
  }
}

async function readWorldMeta(file) {
  const stat = await fsp.stat(file);
  const handle = await fsp.open(file, 'r');
  const buffer = Buffer.alloc(Math.min(1024, stat.size));
  try {
    await handle.read(buffer, 0, buffer.length, 0);
  } finally {
    await handle.close();
  }
  return { ...parseWorldHeader(buffer), fileSize: stat.size, modified: Math.floor(stat.mtimeMs / 1000) };
}

function worldsDir() {
  return tmodPaths().worldsDir;
}

async function listWorlds() {
  const dir = worldsDir();
  await fsp.mkdir(dir, { recursive: true });
  const config = tmodServer.readConfig();
  const activeKey = (config.world || '').replace(/\\/g, '/');
  const activeName = config.worldname || '';
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const worlds = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.toLowerCase().endsWith('.wld')) continue;
    const full = path.join(dir, entry.name);
    let meta;
    try {
      meta = await readWorldMeta(full);
    } catch {
      meta = { name: entry.name.replace(/\.wld$/i, ''), seed: '', size: '?', difficulty: '', version: 0 };
    }
    const base = entry.name.replace(/\.wld$/i, '');
    const hasBak = await exists(`${full}.bak`);
    const hasTwld = await exists(path.join(dir, `${base}.twld`));
    worlds.push({
      file: entry.name,
      base,
      name: meta.name || base,
      seed: meta.seed,
      size: meta.size,
      difficulty: meta.difficulty,
      version: meta.version,
      fileSize: meta.fileSize,
      modified: meta.modified,
      hasBackup: hasBak,
      hasTwld,
      active: activeName ? base === activeName : activeKey.endsWith(`${base}.wld`),
    });
  }
  worlds.sort((a, b) => b.modified - a.modified);
  return worlds;
}

async function createWorld({ name, size = 2, difficulty = 0, seed = '', worldEvil = 'random', jobId = null }) {
  const cleanName = oneLine(name, 48).replace(/[\\/:*?"<>|]/g, '_');
  if (!cleanName) throw new Error('world name is required');
  const sizeNum = Number(size);
  if (!WORLD_SIZES[sizeNum]) throw new Error('size must be 1, 2 or 3');
  const diffNum = Number(difficulty);
  if (!(diffNum in DIFFICULTIES)) throw new Error('difficulty must be 0-3');
  const evil = ['random', 'corrupt', 'crimson'].includes(String(worldEvil)) ? String(worldEvil) : 'random';

  const paths = tmodPaths();
  const worldFile = path.join(paths.worldsDir, `${cleanName}.wld`);
  if (await exists(worldFile)) throw new Error(`world "${cleanName}" already exists`);

  const job =
    (jobId && jobs.get(jobId)) ||
    jobs.create('world-create', `创建世界 ${cleanName}`, {
      name: cleanName,
      size: sizeNum,
      difficulty: diffNum,
      seed,
      evil,
    });

  if (!paths.tmodDir) {
    jobs.finish(job.id, 'error', '未配置 tModLoader 目录');
    throw new Error('tModLoader directory is not configured');
  }
  await fsp.mkdir(paths.worldsDir, { recursive: true });

  const bin = require('./config').tmodBinary();
  if (!bin) {
    jobs.finish(job.id, 'error', '找不到 tModLoader 可执行文件');
    throw new Error('tModLoader executable not found');
  }

  const args = [...bin.baseArgs, '-autocreate', String(sizeNum), '-worldname', cleanName, '-difficulty', String(diffNum)];
  args.push('-worldevil', evil);
  args.push('-worldpath', paths.worldsDir);
  if (seed) args.push('-seed', String(seed));
  // Autocreate should exit on its own; a config file would make the server wait for players.
  const jobArgs = args;

  logBus.push(`creating world: ${bin.command} ${jobArgs.join(' ')}`, 'worlds');
  jobs.progress(job.id, 8, '启动世界生成器');

  const result = await run(bin.command, jobArgs, {
    cwd: paths.tmodDir,
    timeout: 15 * 60 * 1000,
    onSpawn: (child) => {
      child.stdout.on('data', (d) => {
        const text = d.toString();
        logBus.push(text, 'worlds');
        const progress = text.match(/Generating world(?: structures)?[^%]*?(\d+)%/i) || text.match(/(\d+)%/);
        if (progress) jobs.progress(job.id, 10 + Number(progress[1]) * 0.7);
        child.__out = (child.__out || '') + text;
      });
      child.stderr.on('data', (d) => logBus.push(d.toString(), 'worlds', 'error'));
    },
  });

  const output = result.stdout || '';
  if (await exists(worldFile)) {
    jobs.progress(job.id, 95, '写入 serverconfig');
    const base = cleanName;
    // Point the server at the new world without disturbing other settings.
    try {
      tmodServer.updateConfig({ worldname: base, autocreate: 0 });
    } catch {
      /* config may be read-only; the world still exists */
    }
    const meta = await readWorldMeta(worldFile);
    jobs.finish(job.id, 'done', `世界 ${meta.name || cleanName} 已创建`);
    logBus.push(`world created: ${worldFile}`, 'worlds', 'ok');
    return { job: jobs.get(job.id), world: { ...meta, file: `${cleanName}.wld`, base, active: true } };
  }

  const tail = oneLine(output.split(/\r?\n/).slice(-6).join(' '), 400);
  jobs.finish(job.id, 'error', `生成失败：${tail || `exit ${result.code}`}`);
  throw new Error(`world generation failed: ${tail || `exit ${result.code}`}`);
}

async function backupWorld(file) {
  const dir = worldsDir();
  const base = path.basename(String(file)).replace(/\.wld$/i, '');
  const source = safeJoin(dir, `${base}.wld`);
  if (!(await exists(source))) throw new Error('world file not found');
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const outDir = tmodPaths().backupsDir;
  await fsp.mkdir(outDir, { recursive: true });
  const outFile = path.join(outDir, `${base}-${stamp}.zip`);
  const zip = new AdmZip();
  zip.addLocalFile(source);
  for (const extra of [`${base}.wld.bak`, `${base}.twld`, `${base}.twld.bak`]) {
    const p = path.join(dir, extra);
    if (await exists(p)) zip.addLocalFile(p);
  }
  zip.writeZip(outFile);
  logBus.push(`backup written: ${outFile}`, 'worlds', 'ok');
  return { file: path.basename(outFile), path: outFile, size: (await fsp.stat(outFile)).size };
}

async function listBackups() {
  const dir = tmodPaths().backupsDir;
  await fsp.mkdir(dir, { recursive: true });
  const entries = await fsp.readdir(dir, { withFileTypes: true });
  const out = [];
  for (const entry of entries) {
    if (!entry.isFile() || !entry.name.endsWith('.zip')) continue;
    const stat = await fsp.stat(path.join(dir, entry.name));
    out.push({ file: entry.name, size: stat.size, created: Math.floor(stat.mtimeMs / 1000) });
  }
  return out.sort((a, b) => b.created - a.created);
}

async function deleteWorld(file, { removeBackups = false } = {}) {
  const dir = worldsDir();
  const base = path.basename(String(file)).replace(/\.wld$/i, '');
  const target = safeJoin(dir, `${base}.wld`);
  if (!(await exists(target))) throw new Error('world file not found');
  const active = (tmodServer.readConfig().worldname || '') === base;
  if (active) throw new Error('cannot delete the active world; switch worlds first');
  for (const extra of ['', '.bak', '.twld', '.twld.bak']) {
    const p = path.join(dir, `${base}.wld${extra === '' ? '' : extra}`);
    if (await exists(p)) await fsp.unlink(p);
  }
  if (removeBackups) {
    const backups = await listBackups();
    for (const b of backups) {
      if (b.file.startsWith(`${base}-`)) await fsp.unlink(path.join(tmodPaths().backupsDir, b.file));
    }
  }
  logBus.push(`world deleted: ${base}`, 'worlds', 'warn');
  return true;
}

async function activateWorld(file, { restart = false } = {}) {
  const base = path.basename(String(file)).replace(/\.wld$/i, '');
  if (!(await exists(path.join(worldsDir(), `${base}.wld`)))) throw new Error('world file not found');
  tmodServer.updateConfig({ worldname: base, autocreate: 0 });
  logBus.push(`active world set to ${base}`, 'worlds');
  if (restart && tmodServer.proc) await tmodServer.restart();
  return { active: base, restarted: Boolean(restart && tmodServer.proc) };
}

async function renameWorld(file, newName) {
  const base = path.basename(String(file)).replace(/\.wld$/i, '');
  const clean = oneLine(newName, 48).replace(/[\\/:*?"<>|]/g, '_');
  if (!clean) throw new Error('new name is required');
  const dir = worldsDir();
  if (await exists(path.join(dir, `${clean}.wld`))) throw new Error('target world name already exists');
  const pairs = [
    [`${base}.wld`, `${clean}.wld`],
    [`${base}.wld.bak`, `${clean}.wld.bak`],
    [`${base}.twld`, `${clean}.twld`],
    [`${base}.twld.bak`, `${clean}.twld.bak`],
  ];
  for (const [from, to] of pairs) {
    const src = path.join(dir, from);
    if (await exists(src)) await fsp.rename(src, path.join(dir, to));
  }
  if ((tmodServer.readConfig().worldname || '') === base) tmodServer.updateConfig({ worldname: clean });
  return true;
}

module.exports = {
  WORLD_SIZES,
  DIFFICULTIES,
  parseWorldHeader,
  listWorlds,
  createWorld,
  backupWorld,
  listBackups,
  deleteWorld,
  activateWorld,
  renameWorld,
  worldsDir,
};
