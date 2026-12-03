'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tml-core-'));
process.env.DATA_DIR = tmpDir;
process.env.DB_PATH = path.join(tmpDir, 'test.db');

const { safeJoin } = require('../server/util');
const { parseWorldHeader } = require('../server/worlds');

function write7(value) {
  const body = Buffer.from(value, 'utf8');
  return Buffer.concat([Buffer.from([body.length]), body]);
}

function makeWorld({ name, seed, width = 8400, height = 2400, mode = 2 }) {
  const version = Buffer.alloc(4);
  version.writeInt32LE(279, 0);
  const magic = Buffer.concat([Buffer.from([7]), Buffer.from('relogic', 'ascii')]);
  const flags = Buffer.alloc(8);
  const bounds = Buffer.alloc(16);
  bounds.writeInt32LE(0, 0);
  bounds.writeInt32LE(width, 4);
  bounds.writeInt32LE(0, 8);
  bounds.writeInt32LE(height, 12);
  const dims = Buffer.alloc(8);
  dims.writeInt32LE(height, 0);
  dims.writeInt32LE(width, 4);
  const gameMode = Buffer.alloc(4);
  gameMode.writeInt32LE(mode, 0);
  return Buffer.concat([
    version,
    magic,
    Buffer.from([2, 0]),
    flags,
    write7(name),
    write7(seed),
    Buffer.alloc(16),
    Buffer.alloc(8),
    bounds,
    dims,
    gameMode,
    Buffer.alloc(256),
  ]);
}

test('safeJoin blocks traversal and absolute escapes', () => {
  const root = path.join(tmpDir, 'root');
  fs.mkdirSync(root, { recursive: true });
  assert.equal(safeJoin(root, 'a/b.txt'), path.join(root, 'a', 'b.txt'));
  assert.equal(safeJoin(root, '/a.txt'), path.join(root, 'a.txt'));
  assert.throws(() => safeJoin(root, '../outside.txt'), /escapes/);
  assert.throws(() => safeJoin(root, 'a/../../outside.txt'), /escapes/);
});

test('world header parser reads name, seed, size and difficulty', () => {
  const buf = makeWorld({ name: '灾厄冒险', seed: '05162020', mode: 2 });
  const parsed = parseWorldHeader(buf);
  assert.equal(parsed.name, '灾厄冒险');
  assert.equal(parsed.seed, '05162020');
  assert.equal(parsed.size, '大世界');
  assert.equal(parsed.difficulty, '大师');
  assert.equal(parsed.version, 279);
});

test('world header parser degrades gracefully on junk input', () => {
  const parsed = parseWorldHeader(Buffer.from('not a world file at all, just text padding here'));
  assert.equal(parsed.name, '');
  assert.equal(parsed.seed, '');
});

test('custom launch command is detected as shell mode', () => {
  const { saveSettings } = require('../server/db');
  saveSettings({ serverLaunchCmd: 'mise exec -- dotnet tModLoader.dll -server' });
  const { tmodLaunchCommand } = require('../server/config');
  const launch = tmodLaunchCommand();
  assert.ok(launch);
  assert.equal(launch.kind, 'custom');
  assert.equal(launch.baseArgs[0], '-lc');
  assert.match(launch.baseArgs[1], /dotnet tModLoader\.dll/);
  saveSettings({ serverLaunchCmd: '' });
  assert.equal(tmodLaunchCommand(), null);
});

test('bootstrap start-panel.sh has valid bash syntax', () => {
  if (process.platform === 'win32') return;
  const { execFileSync } = require('node:child_process');
  execFileSync('bash', ['-n', path.join(__dirname, '..', 'start-panel.sh')], { stdio: 'pipe' });
});

test('job manager persists and clamps progress', () => {
  const { jobs } = require('../server/jobs');
  const job = jobs.create('test', 'unit test job');
  jobs.progress(job.id, 250, 'over');
  assert.equal(jobs.get(job.id).progress, 100);
  jobs.finish(job.id, 'error', 'boom');
  const stored = jobs.get(job.id);
  assert.equal(stored.state, 'error');
  assert.equal(stored.message, 'boom');
  assert.ok(jobs.list(5).some((j) => j.id === job.id));
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
