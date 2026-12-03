'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tml-search-'));
process.env.DATA_DIR = tmpDir;
process.env.DB_PATH = path.join(tmpDir, 'test.db');

const indexer = require('../server/workshop/indexer');
const search = require('../server/workshop/search');
const { db } = require('../server/db');

const now = Math.floor(Date.now() / 1000);

function mod(id, title, { author = 'Tester', subs = 1000, tags = [], description = '', updated = now, views = 0 } = {}) {
  return {
    id: String(id),
    title,
    author,
    subs,
    tags,
    description,
    views,
    favorites: Math.floor(subs / 10),
    thumb: '',
    fileSize: 1024,
    createdAt: now - 86400 * 30,
    updatedAt: updated,
    source: 'test',
  };
}

const SEED = [
  mod('1000000001', 'Calamity Mod', {
    author: 'Fabsol',
    subs: 9_000_000,
    tags: ['new content', 'Bosses'],
    description:
      'The largest content mod for Terraria. Adds dozens of bosses, a new difficulty, and an enormous soundtrack.',
  }),
  mod('1000000002', 'Thorium Mod', {
    author: 'DivermanSam',
    subs: 2_300_000,
    tags: ['new content'],
    description: 'A classic expansion mod with new classes, bosses and biomes.',
  }),
  mod('1000000003', 'Magic Storage', {
    author: 'blushiemagic',
    subs: 7_000_000,
    tags: ['utility'],
    description: 'Centralised storage for all your items, searchable and craftable.',
  }),
  mod('1000000004', 'Boss Checklist', {
    author: 'jopojelly',
    subs: 1_500_000,
    tags: ['utility'],
    description: 'Tracks boss progression and shows what to do next.',
  }),
  mod('1000000005', '灾厄武器重置', {
    author: 'Meguru',
    subs: 400,
    tags: ['new content'],
    description: '为灾厄模组新增武器与重置部分武器手感。',
  }),
  mod('1000000006', 'Calamity Mod Music', {
    author: 'Fabsol',
    subs: 9_500_000,
    tags: ['music'],
    description: 'The complete Calamity soundtrack as an addon mod.',
  }),
  mod('1000000007', 'Skyblock Starter', {
    author: 'IslandDev',
    subs: 120,
    tags: ['gameplay'],
    description: 'Start on a floating island with nothing.',
  }),
  mod('1000000008', 'Popular Everything Mod', {
    author: 'BigStudio',
    subs: 900_000,
    tags: ['gameplay'],
    description: 'A huge pack that also includes a skyblock style mode and lots more.',
  }),
  mod('1000000009', '灾厄汉化补丁', {
    author: 'Translator',
    subs: 20_000,
    tags: ['translation'],
    description: '灾厄模组的中文汉化。',
  }),
];

test.before(async () => {
  await indexer.initPinyin();
  indexer.upsertMods(SEED);
});

test.after(() => {
  try {
    db.close();
  } catch {
    /* ignore */
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function top(q, n = 3, sort = 'relevance') {
  const res = await search.search({ q, sort, live: false, pageSize: n });
  return res.items;
}

test('中文名精确命中并排第一（别名）', async () => {
  const items = await top('灾厄');
  assert.equal(items[0].id, '1000000001', `期望 Calamity Mod 第一，实际 ${items[0].title}`);
  assert.ok(items[0].aliases.includes('灾厄'));
});

test('英文名精确命中', async () => {
  const items = await top('Calamity');
  assert.equal(items[0].id, '1000000001');
});

test('英文部分关键词命中（前缀）', async () => {
  const items = await top('calam');
  assert.equal(items[0].id, '1000000001');
});

test('大小写与空格不敏感', async () => {
  const items = await top('  CALAMITY   mod  ');
  assert.ok(items.some((m) => m.id === '1000000001'));
});

test('拼音命中中文别名', async () => {
  const items = await top('zaie');
  assert.equal(items[0].id, '1000000001');
});

test('中文别名 => 瑟银 / Thorium', async () => {
  const items = await top('瑟银');
  assert.equal(items[0].id, '1000000002');
});

test('中文别名 => 魔法存储 / Magic Storage', async () => {
  const items = await top('魔法存储');
  assert.equal(items[0].id, '1000000003');
});

test('多词查询同时命中标题', async () => {
  const items = await top('calamity music');
  assert.equal(items[0].id, '1000000006');
});

test('中文部分关键词命中（中段）', async () => {
  const items = await top('武器');
  assert.equal(items[0].id, '1000000005');
});

test('精确标题优先于高订阅简介匹配', async () => {
  const items = await top('skyblock');
  assert.equal(items[0].id, '1000000007', `实际第一：${items[0].title} (subs=${items[0].subs})`);
  assert.ok(items[0].subs < 1000);
});

test('作者名可搜索', async () => {
  const items = await top('jopojelly');
  assert.equal(items[0].id, '1000000004');
});

test('自定义别名立即生效', async () => {
  indexer.addAlias('1000000004', 'BOSS清单');
  const items = await top('BOSS清单');
  assert.equal(items[0].id, '1000000004');
});

test('空查询按订阅量降序', async () => {
  const res = await search.search({ q: '', live: false, pageSize: 5 });
  const subs = res.items.map((m) => m.subs);
  assert.deepEqual(subs, [...subs].sort((a, b) => b - a));
});

test('无结果时返回空列表而不是报错', async () => {
  const res = await search.search({ q: 'zzqqxxjj', live: false });
  assert.equal(res.total, 0);
  assert.deepEqual(res.items, []);
});

test('拼音查询扩展到英文关键词', () => {
  assert.ok(indexer.expandQuery('zaie').includes('calamity'));
  assert.ok(indexer.expandQuery('瑟银').includes('thorium'));
  assert.ok(indexer.expandQuery('zai e').includes('calamity'));
});

test('分析器不丢中文与拼音 token', () => {
  const a = search.analyze('灾厄 Calamity');
  assert.ok(a.strong.includes('灾厄'));
  assert.ok(a.strong.includes('calamity'));
  const b = search.analyze('灾厄武器');
  assert.ok(b.weak.includes('武器'));
});
