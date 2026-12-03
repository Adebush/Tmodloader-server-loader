'use strict';

/**
 * Local workshop search.
 *
 * Steam's public browse ignores its own sort parameters and ranks text search by
 * trend, so every result is re-scored here over cached metadata:
 * title > alias > pinyin > author > tags > description, with popularity as a
 * capped tiebreaker that can never outrank a real title/alias hit.
 */

const { db } = require('../db');
const indexer = require('./indexer');
const steam = require('./steam');

const STRONG_FIELDS = [
  { key: 'norm', weight: 100 },
  { key: 'alias_norm', weight: 88, alias: true },
  { key: 'pinyin', weight: 52 },
  { key: 'initials', weight: 40 },
  { key: 'author_norm', weight: 38 },
  { key: 'tags_norm', weight: 30 },
  { key: 'desc_norm', weight: 14 },
];

const ALL_COLUMNS = ['norm', 'alias_norm', 'pinyin', 'initials', 'author_norm', 'tags_norm', 'desc_norm'];

function analyze(query) {
  const raw = String(query || '').trim();
  const compact = indexer.normText(raw);
  if (!compact) return { raw, compact: '', tokens: [], strong: [], weak: [] };

  const pieces = raw
    .split(/[\s,;|/\\()[\]{}"'“”‘’·、，。！？!?:：+=*&^%$#@~`<>_-]+/)
    .map((p) => indexer.normText(p))
    .filter(Boolean);

  const strong = [];
  const weak = [];
  const seen = new Set();
  const push = (list, value) => {
    if (!value || seen.has(value)) return;
    seen.add(value);
    list.push(value);
  };

  if (pieces.length > 1) {
    for (const piece of pieces) {
      if (piece.length < 2 && pieces.some((p) => p.length >= 2)) continue;
      push(strong, piece);
    }
  } else if (pieces.length === 1) {
    push(strong, pieces[0]);
  } else {
    push(strong, compact);
  }

  // Long Chinese runs also match on their bigrams. These are weak signals: they
  // help recall for paraphrased queries without polluting the ranking.
  for (const piece of pieces) {
    if (!/\p{Script=Han}/u.test(piece) || piece.length < 4) continue;
    for (let i = 0; i + 2 <= piece.length; i += 1) {
      const bigram = piece.slice(i, i + 2);
      if (!strong.includes(bigram)) push(weak, bigram);
    }
  }

  const tokens = [
    ...strong.map((value) => ({ value, weak: false })),
    ...weak.slice(0, 24).map((value) => ({ value, weak: true })),
  ];
  return { raw, compact, tokens, strong, weak };
}

function matchQuality(field, token) {
  if (!field) return 0;
  if (field === token) return 1;
  if (field.startsWith(token)) return 0.9;
  const at = field.indexOf(token);
  if (at === -1) return 0;
  return 0.72;
}

function aliasNorms(row) {
  if (row.__aliasCache) return row.__aliasCache;
  const list = String(row.aliases || '')
    .split('\n')
    .map((a) => indexer.normText(a))
    .filter(Boolean);
  try {
    Object.defineProperty(row, '__aliasCache', { value: list, enumerable: false });
  } catch {
    /* frozen row */
  }
  return list;
}

function fieldScore(row, field, token) {
  if (field.alias) {
    let best = matchQuality(row.alias_norm || '', token) * 0.9;
    for (const alias of aliasNorms(row)) best = Math.max(best, matchQuality(alias, token));
    return best * field.weight;
  }
  return matchQuality(row[field.key] || '', token) * field.weight;
}

function scoreMod(row, analysis) {
  const tokens = analysis.tokens;
  if (!tokens.length) {
    return Math.log10((row.subs || 0) + 1) * 40 + (row.updated_at || 0) / 1e12;
  }

  const strongValues = new Set(analysis.strong);
  let weighted = 0;
  let matchedStrong = 0;
  let weakBonus = 0;
  let matchedWeak = 0;

  for (const token of tokens) {
    let best = 0;
    for (const field of STRONG_FIELDS) {
      const value = fieldScore(row, field, token.value);
      if (value > best) best = value;
    }
    if (best <= 0) continue;
    if (token.weak && !strongValues.has(token.value)) {
      matchedWeak += 1;
      weakBonus += best * 0.3;
    } else {
      matchedStrong += 1;
      weighted += best;
    }
  }

  if (matchedStrong === 0 && matchedWeak === 0) return -1;

  const titleNorm = row.norm || '';
  const aliasList = aliasNorms(row);
  const exactTitle = Boolean(analysis.compact && analysis.strong.length === 1 && titleNorm === analysis.compact);
  const exactAlias = Boolean(
    analysis.compact && analysis.strong.length === 1 && aliasList.includes(analysis.compact),
  );

  const coverage = analysis.strong.length ? matchedStrong / analysis.strong.length : 0;
  // Bigram bonuses exist to pull in paraphrased queries; once a canonical
  // title/alias hit exists they only add noise, so they are dropped.
  const effectiveWeak = exactTitle || exactAlias ? 0 : weakBonus;
  let base = weighted * (0.55 + 0.45 * coverage) + effectiveWeak;

  if (exactTitle) base += 120;
  else if (exactAlias) base += 130;
  else if (analysis.compact && titleNorm.startsWith(analysis.compact)) base += 45;

  const pop = Math.min(60, Math.log10((row.subs || 0) + 1) * 9);
  const ageDays = row.updated_at ? (Date.now() / 1000 - row.updated_at) / 86400 : 365;
  const fresh = ageDays < 30 ? 6 : ageDays < 90 ? 3 : 0;

  return base + pop + fresh;
}

function buildWhere(analysis) {
  const clauses = [];
  const params = [];
  for (const token of analysis.tokens) {
    const like = `%${token.value}%`;
    clauses.push(`(${ALL_COLUMNS.map((f) => `${f} LIKE ?`).join(' OR ')})`);
    for (let i = 0; i < ALL_COLUMNS.length; i += 1) params.push(like);
  }
  return { sql: clauses.join(' OR '), params };
}

function localQuery(analysis, { sort = 'relevance', limit = 6000 } = {}) {
  if (!analysis.tokens.length) {
    const order =
      sort === 'new'
        ? 'created_at DESC'
        : sort === 'updated'
          ? 'updated_at DESC'
          : 'subs DESC, updated_at DESC';
    return db.prepare(`SELECT * FROM mods ORDER BY ${order} LIMIT ?`).all(limit);
  }
  const { sql, params } = buildWhere(analysis);
  return db
    .prepare(`SELECT * FROM mods WHERE ${sql} ORDER BY subs DESC LIMIT ?`)
    .all(...params, limit);
}

function rank(rows, analysis, sort) {
  const scored = [];
  for (const row of rows) {
    const score = scoreMod(row, analysis);
    if (score < 0) continue;
    scored.push({ row, score });
  }
  const byRelevance = !analysis.tokens.length || sort === 'relevance';
  scored.sort((a, b) => {
    if (byRelevance) {
      if (b.score !== a.score) return b.score - a.score;
      // Same relevance: the shorter title is the more direct answer
      // ("Calamity Mod" before "Calamity Mod Music").
      const la = (a.row.norm || '').length;
      const lb = (b.row.norm || '').length;
      if (la !== lb) return la - lb;
      if ((b.row.subs || 0) !== (a.row.subs || 0)) return (b.row.subs || 0) - (a.row.subs || 0);
      return (b.row.updated_at || 0) - (a.row.updated_at || 0);
    }
    if (sort === 'new') return (b.row.created_at || 0) - (a.row.created_at || 0);
    if (sort === 'updated') return (b.row.updated_at || 0) - (a.row.updated_at || 0);
    const bySubs = (b.row.subs || 0) - (a.row.subs || 0);
    return bySubs !== 0 ? bySubs : b.score - a.score;
  });
  return scored;
}

const liveCache = new Map();
const liveInflight = new Map();
const LIVE_TTL = 10 * 60 * 1000;

function cacheGet(key) {
  const hit = liveCache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > LIVE_TTL) {
    liveCache.delete(key);
    return null;
  }
  return hit.value;
}

async function liveFetch(query, sort) {
  const cacheKey = `${sort}|${query}`;
  const cached = cacheGet(cacheKey);
  if (cached) return { ...cached, cached: true };
  if (liveInflight.has(cacheKey)) return liveInflight.get(cacheKey);

  const promise = (async () => {
    // Chinese alias in the query -> also search its English name on Steam.
    const expansions = indexer.expandQuery(query).filter((term) => indexer.normText(term) !== indexer.normText(query));
    const ascii = /^[a-z0-9]+$/.test(indexer.normText(query));
    // A latin pinyin query is usually a miss for Steam; go straight to its
    // English aliases instead of burning a request on an empty page.
    const queries = (ascii && expansions.length ? expansions : [...expansions, query]).slice(0, 3);
    const ids = [];
    const errors = [];
    let fetched = 0;
    let total = 0;
    let source = 'community';
    for (const term of queries) {
      try {
        // eslint-disable-next-line no-await-in-loop
        const res = await steam.queryWorkshop({ search: term, sort: 'hot', page: 1 });
        indexer.upsertMods(res.results);
        fetched += res.results.length;
        total = res.total;
        source = res.source;
        for (const item of res.results) if (!ids.includes(item.id)) ids.push(item.id);
      } catch (err) {
        // One query failing (e.g. Steam renders an empty page for no hits) must
        // not stop the alias expansion from running.
        errors.push(`${term}: ${err.message}`);
      }
    }
    const value = { fetched, total, source, expansions, ids, errors: errors.length ? errors : undefined };
    liveCache.set(cacheKey, { at: Date.now(), value });
    return value;
  })()
    .catch((err) => ({ error: err.message, fetched: 0, ids: [] }))
    .finally(() => liveInflight.delete(cacheKey));

  liveInflight.set(cacheKey, promise);
  return promise;
}

/**
 * search({ q, sort, page, pageSize, live })
 * live: "auto" (default) merges Steam results only when local recall looks thin,
 *       true forces it, false disables it.
 */
async function search({ q = '', sort = '', page = 1, pageSize = 24, live = 'auto' } = {}) {
  const started = Date.now();
  const analysis = analyze(q);
  const effectiveSort = sort || (analysis.tokens.length ? 'relevance' : 'hot');

  let rows = localQuery(analysis, { sort: effectiveSort });
  let ranked = rank(rows, analysis, effectiveSort);
  let liveInfo = null;

  const forceLive = live === true || live === '1' || live === 'true';
  const allowLive = live !== false && live !== '0' && live !== 'false';
  const thin = ranked.length < 5 || !ranked[0] || ranked[0].score < 120;
  const shouldLive = analysis.tokens.length > 0 && allowLive && (forceLive || thin);

  if (shouldLive) {
    liveInfo = await liveFetch(analysis.raw, effectiveSort);
    rows = localQuery(analysis, { sort: effectiveSort });
    ranked = rank(rows, analysis, effectiveSort);
  }

  // Steam knows about items our local scoring cannot match (e.g. the query only
  // appears in metadata we do not cache). Keep them as ranked fallbacks so a
  // known item is never "missing" from the panel.
  if (liveInfo && Array.isArray(liveInfo.ids) && liveInfo.ids.length && effectiveSort === 'relevance') {
    const have = new Set(ranked.map(({ row }) => row.id));
    const extras = [];
    for (const id of liveInfo.ids) {
      if (have.has(id)) continue;
      const row = db.prepare('SELECT * FROM mods WHERE id = ?').get(String(id));
      if (row) extras.push({ row, score: 0.5 });
    }
    ranked = ranked.concat(extras);
  }

  const total = ranked.length;
  const size = Math.max(1, Math.min(100, Number(pageSize) || 24));
  const pageNo = Math.max(1, Number(page) || 1);
  const slice = ranked.slice((pageNo - 1) * size, pageNo * size);

  return {
    items: slice.map(({ row, score }) => ({
      ...indexer.hydrate(row),
      score: Math.round(score * 10) / 10,
    })),
    total,
    page: pageNo,
    pageSize: size,
    pages: Math.max(1, Math.ceil(total / size)),
    meta: {
      tookMs: Date.now() - started,
      tokens: analysis.tokens.map((t) => t.value),
      local: rows.length,
      live: liveInfo ? { ...liveInfo, ids: undefined } : null,
      sort: effectiveSort,
    },
  };
}

/** Fast lookup for a single workshop id, refreshing from Steam when missing. */
async function lookup(id) {
  const clean = String(id || '').trim();
  if (!/^\d{6,20}$/.test(clean)) return null;
  let mod = indexer.getMod(clean);
  if (mod) return mod;
  const details = await steam.getDetails([clean]);
  if (!details.length) return null;
  indexer.upsertMods(details);
  mod = indexer.getMod(clean);
  return mod;
}

module.exports = { analyze, scoreMod, search, lookup, localQuery, rank };
