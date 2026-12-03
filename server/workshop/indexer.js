'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { db } = require('../db');
const { normText, hasHan, nowSec, oneLine } = require('../util');

let pinyinFn = null;
let pinyinReady = null;

function initPinyin() {
  if (!pinyinReady) {
    pinyinReady = import('pinyin')
      .then((mod) => {
        pinyinFn = mod.pinyin || mod.default;
        buildPinyinAliasIndex();
        return pinyinFn;
      })
      .catch(() => {
        pinyinFn = null;
        return null;
      });
  }
  return pinyinReady;
}

// Pinyin alias -> English keyword, so "zaie" also searches Steam for "calamity".
const reversePinyin = new Map();

function buildPinyinAliasIndex() {
  if (!pinyinFn) return;
  reversePinyin.clear();
  for (const entry of seedEntries) {
    const keywords = entry.match
      .slice()
      .sort((a, b) => (a.endsWith('mod') ? 1 : 0) - (b.endsWith('mod') ? 1 : 0) || a.length - b.length);
    for (const alias of entry.aliases) {
      const { pinyin } = transliterate(alias);
      if (!pinyin || pinyin === normText(alias)) continue;
      const list = reversePinyin.get(pinyin) || [];
      for (const keyword of keywords) if (keyword && !list.includes(keyword)) list.push(keyword);
      reversePinyin.set(pinyin, list);
    }
  }
}

function stripTones(s) {
  return String(s || '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '');
}

/** Produce a latin transliteration plus initials for Chinese text. */
function transliterate(text) {
  if (!hasHan(text)) return { pinyin: normText(text), initials: '' };
  if (!pinyinFn) return { pinyin: '', initials: '' };
  try {
    const groups = pinyinFn(String(text), { toneType: 'none' });
    const syllables = [];
    for (const group of groups) {
      if (Array.isArray(group)) syllables.push(...group.map(stripTones));
      else syllables.push(stripTones(group));
    }
    const full = normText(syllables.join(''));
    const initials = normText(syllables.map((s) => s[0] || '').join(''));
    return { pinyin: full, initials };
  } catch {
    return { pinyin: '', initials: '' };
  }
}

// ---------------------------------------------------------------- seed aliases
let seedEntries = [];
try {
  const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'seed-aliases.json'), 'utf8'));
  seedEntries = (raw.entries || []).map((e) => ({
    match: (e.match || []).map(normText).filter(Boolean),
    aliases: (e.aliases || []).filter(Boolean),
  }));
} catch {
  seedEntries = [];
}

// Reverse map: normalized Chinese alias -> English search keywords.
const reverseAliases = new Map();
for (const entry of seedEntries) {
  for (const alias of entry.aliases) {
    const key = normText(alias);
    if (!key) continue;
    const list = reverseAliases.get(key) || [];
    for (const m of entry.match) if (m && !list.includes(m)) list.push(m);
    reverseAliases.set(key, list);
  }
}

/** English keywords implied by a Chinese alias in the query (e.g. 瑟银 -> thorium). */
function expandQuery(query) {
  const compact = normText(query);
  if (!compact) return [];
  const out = [];
  const push = (keywords) => {
    for (const kw of keywords || []) if (!out.includes(kw)) out.push(kw);
  };
  for (const [alias, keywords] of reverseAliases) {
    if (alias.length >= 2 && compact.includes(alias)) push(keywords);
  }
  // Latin query that is exactly a pinyin alias ("zaie" -> calamity).
  if (/^[a-z]{3,}$/.test(compact)) {
    if (reversePinyin.has(compact)) push(reversePinyin.get(compact));
    else {
      for (const [pinyin, keywords] of reversePinyin) {
        if (pinyin.length > compact.length && pinyin.startsWith(compact) && pinyin.length - compact.length <= 2) {
          push(keywords);
          break;
        }
      }
    }
  }
  return out.slice(0, 3);
}

function seedAliasesFor(title) {
  const n = normText(title);
  if (!n) return [];
  const out = [];
  for (const entry of seedEntries) {
    if (entry.match.some((key) => key && n.includes(key))) out.push(...entry.aliases);
  }
  return out;
}

// ------------------------------------------------------------------ data shape
const INSERT = `
INSERT INTO mods (
  id, title, norm, aliases, alias_norm, author, author_norm, tags, tags_norm,
  description, desc_norm, pinyin, initials, thumb, filename, file_size,
  subs, views, favorites, created_at, updated_at, tags_json, source, fetched_at
) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
ON CONFLICT(id) DO UPDATE SET
  title = excluded.title,
  norm = excluded.norm,
  author = CASE WHEN excluded.author <> '' THEN excluded.author ELSE mods.author END,
  author_norm = CASE WHEN excluded.author_norm <> '' THEN excluded.author_norm ELSE mods.author_norm END,
  tags = CASE WHEN excluded.tags <> '' THEN excluded.tags ELSE mods.tags END,
  tags_norm = CASE WHEN excluded.tags_norm <> '' THEN excluded.tags_norm ELSE mods.tags_norm END,
  tags_json = CASE WHEN excluded.tags_json <> '[]' THEN excluded.tags_json ELSE mods.tags_json END,
  description = CASE WHEN excluded.description <> '' THEN excluded.description ELSE mods.description END,
  desc_norm = CASE WHEN excluded.desc_norm <> '' THEN excluded.desc_norm ELSE mods.desc_norm END,
  thumb = CASE WHEN excluded.thumb <> '' THEN excluded.thumb ELSE mods.thumb END,
  filename = CASE WHEN excluded.filename <> '' THEN excluded.filename ELSE mods.filename END,
  file_size = CASE WHEN excluded.file_size > 0 THEN excluded.file_size ELSE mods.file_size END,
  subs = CASE WHEN excluded.subs > 0 THEN excluded.subs ELSE mods.subs END,
  views = CASE WHEN excluded.views > 0 THEN excluded.views ELSE mods.views END,
  favorites = CASE WHEN excluded.favorites > 0 THEN excluded.favorites ELSE mods.favorites END,
  created_at = CASE WHEN excluded.created_at > 0 THEN excluded.created_at ELSE mods.created_at END,
  updated_at = CASE WHEN excluded.updated_at > 0 THEN excluded.updated_at ELSE mods.updated_at END,
  source = excluded.source,
  fetched_at = excluded.fetched_at,
  pinyin = CASE WHEN excluded.pinyin <> '' THEN excluded.pinyin ELSE mods.pinyin END,
  initials = CASE WHEN excluded.initials <> '' THEN excluded.initials ELSE mods.initials END
`;

const seedStmt = () => db.prepare('INSERT OR IGNORE INTO mod_aliases (id, alias, norm) VALUES (?,?,?)');

function syncAliases(id, title) {
  const existing = db.prepare('SELECT alias FROM mod_aliases WHERE id = ?').all(id).map((r) => r.alias);
  const seeds = seedAliasesFor(title).filter(
    (alias) => !existing.some((e) => normText(e) === normText(alias)),
  );
  if (seeds.length) {
    const stmt = seedStmt();
    for (const alias of seeds) stmt.run(id, alias, normText(alias));
  }
  const all = db.prepare('SELECT alias FROM mod_aliases WHERE id = ?').all(id).map((r) => r.alias);
  const blob = [...new Set(all)].join('\n');
  const norm = normText([title, blob].join(' '));
  // Pinyin covers aliases too, so "zaie" finds the English-titled Calamity mod.
  const { pinyin, initials } = transliterate([title, blob].join('\n'));
  if (pinyin || initials) {
    db.prepare('UPDATE mods SET aliases = ?, alias_norm = ?, pinyin = ?, initials = ? WHERE id = ?').run(
      blob,
      norm,
      pinyin,
      initials,
      id,
    );
  } else {
    db.prepare('UPDATE mods SET aliases = ?, alias_norm = ? WHERE id = ?').run(blob, norm, id);
  }
}

function toRow(mod) {
  const title = oneLine(mod.title, 300);
  const n = normText(title);
  const { pinyin, initials } = transliterate(title);
  const tags = Array.isArray(mod.tags) ? mod.tags : [];
  const tagsText = tags.join(', ');
  const description = oneLine(mod.description, 1200);
  return [
    String(mod.id),
    title,
    n,
    '',
    '',
    oneLine(mod.author, 120),
    normText(mod.author),
    tagsText,
    normText(tagsText),
    description,
    normText(description),
    pinyin,
    initials,
    mod.thumb || '',
    mod.filename || '',
    Number(mod.fileSize || 0),
    Number(mod.subs || 0),
    Number(mod.views || 0),
    Number(mod.favorites || 0),
    Number(mod.createdAt || 0),
    Number(mod.updatedAt || 0),
    JSON.stringify(tags),
    mod.source || 'browse',
    nowSec(),
  ];
}

function upsertMods(mods) {
  const valid = (mods || []).filter((m) => m && /^\d{6,20}$/.test(String(m.id)) && m.title);
  if (!valid.length) return { inserted: 0, ids: [] };
  const stmt = db.prepare(INSERT);
  const ids = [];
  db.exec('BEGIN');
  try {
    for (const mod of valid) {
      stmt.run(...toRow(mod));
      syncAliases(String(mod.id), mod.title);
      ids.push(String(mod.id));
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return { inserted: valid.length, ids };
}

function addAlias(id, alias) {
  const clean = oneLine(alias, 80);
  if (!clean) return false;
  db.prepare('INSERT OR IGNORE INTO mod_aliases (id, alias, norm) VALUES (?,?,?)').run(
    String(id),
    clean,
    normText(clean),
  );
  const row = db.prepare('SELECT title FROM mods WHERE id = ?').get(String(id));
  syncAliases(String(id), row ? row.title : '');
  return true;
}

function removeAlias(id, alias) {
  db.prepare('DELETE FROM mod_aliases WHERE id = ? AND norm = ?').run(String(id), normText(alias));
  const row = db.prepare('SELECT title FROM mods WHERE id = ?').get(String(id));
  syncAliases(String(id), row ? row.title : '');
}

function hydrate(row) {
  if (!row) return null;
  let tags = [];
  try {
    tags = JSON.parse(row.tags_json || '[]');
  } catch {
    tags = row.tags ? row.tags.split(/,\s*/) : [];
  }
  return {
    id: row.id,
    title: row.title,
    author: row.author,
    tags,
    description: row.description,
    thumb: row.thumb,
    filename: row.filename,
    fileSize: row.file_size,
    subs: row.subs,
    views: row.views,
    favorites: row.favorites,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    aliases: row.aliases ? row.aliases.split('\n').filter(Boolean) : [],
    source: row.source,
    fetchedAt: row.fetched_at,
  };
}

function getMod(id) {
  return hydrate(db.prepare('SELECT * FROM mods WHERE id = ?').get(String(id)));
}

function stats() {
  const row = db
    .prepare('SELECT COUNT(*) AS total, MAX(fetched_at) AS lastSync, MAX(updated_at) AS latest FROM mods')
    .get();
  const installed = db.prepare('SELECT COUNT(*) AS n FROM installs').get();
  return {
    total: Number(row.total || 0),
    lastSync: Number(row.lastSync || 0),
    latestUpdated: Number(row.latest || 0),
    installed: Number(installed.n || 0),
  };
}

/** Re-run seed alias matching for every cached mod (used after a dictionary update). */
function reapplySeedAliases() {
  const rows = db.prepare('SELECT id, title FROM mods').all();
  db.exec('BEGIN');
  try {
    for (const row of rows) syncAliases(row.id, row.title);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
  return rows.length;
}

module.exports = {
  initPinyin,
  transliterate,
  normText,
  toRow,
  upsertMods,
  addAlias,
  removeAlias,
  getMod,
  hydrate,
  stats,
  reapplySeedAliases,
  seedAliasesFor,
  expandQuery,
};
