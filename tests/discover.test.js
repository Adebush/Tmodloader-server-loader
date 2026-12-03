'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tml-discover-'));
process.env.DATA_DIR = tmpDir;
process.env.DB_PATH = path.join(tmpDir, 'test.db');
process.env.TMOD_DIR = '';

const base = path.join(tmpDir, 'servers');
const fake = path.join(base, 'tmodloader');
fs.mkdirSync(path.join(fake, 'Mods'), { recursive: true });
fs.mkdirSync(path.join(fake, 'Worlds'), { recursive: true });
fs.writeFileSync(path.join(fake, 'tModLoader.dll'), 'stub');
fs.writeFileSync(path.join(fake, 'Mods', 'Example.tmod'), 'stub');
fs.writeFileSync(path.join(fake, 'Worlds', 'Example.wld'), 'stub');
fs.writeFileSync(path.join(fake, 'serverconfig.txt'), 'worldname=Example\n');
// noise that must not be reported
fs.mkdirSync(path.join(base, 'not-a-server'), { recursive: true });

const discover = require('../server/discover');

test.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));

test('scan finds a tModLoader directory and scores it', async () => {
  const result = await discover.scan({ roots: [base], maxDepth: 3, timeoutMs: 5000 });
  const paths = result.candidates.map((c) => c.path);
  assert.ok(paths.includes(fake), `expected ${fake} in ${paths.join(', ')}`);
  const candidate = result.candidates.find((c) => c.path === fake);
  assert.equal(candidate.kind, 'dotnet');
  assert.equal(candidate.modCount, 1);
  assert.equal(candidate.worldCount, 1);
  assert.ok(candidate.score > 40);
});

test('validate accepts a real install and rejects others', async () => {
  const good = await discover.validate(fake);
  assert.equal(good.valid, true);
  assert.equal(good.kind, 'dotnet');

  const missing = await discover.validate(path.join(tmpDir, 'nope'));
  assert.equal(missing.valid, false);

  const noise = await discover.validate(path.join(base, 'not-a-server'));
  assert.equal(noise.valid, false);
});
