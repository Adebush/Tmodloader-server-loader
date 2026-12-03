'use strict';

const { loadSettings } = require('../db');
const { sleep } = require('../util');

const UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36';
const BASE = 'https://steamcommunity.com/workshop/browse/';
const DETAILS_URL = 'https://api.steampowered.com/ISteamRemoteStorage/GetPublishedFileDetails/v1/';
const QUERYFILES_URL = 'https://api.steampowered.com/IPublishedFileService/QueryFiles/v1/';
const IDENTITY_URL = 'https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/';

const SORT_MAP = {
  hot: 'trend',
  trend: 'trend',
  subs: 'mostsubscribed',
  popular: 'mostsubscribed',
  top: 'toprated',
  rated: 'toprated',
  new: 'mostrecent',
  recent: 'mostrecent',
  updated: 'mostrecent',
  lastupdated: 'mostrecent',
};

// Serialise outbound requests: one at a time, ~1.1s apart, which keeps Steam
// happy without a key and makes the panel predictable under a shared IP.
let chain = Promise.resolve();
let lastAt = 0;
const MIN_GAP = Number(process.env.STEAM_MIN_GAP_MS || 1100);

function schedule(task) {
  const run = chain.then(async () => {
    const wait = MIN_GAP - (Date.now() - lastAt);
    if (wait > 0) await sleep(wait);
    lastAt = Date.now();
    return task();
  });
  chain = run.catch(() => {});
  return run;
}

async function request(url, opts = {}, attempt = 0) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), opts.timeout || 20000);
  try {
    const res = await fetch(url, {
      method: opts.method || 'GET',
      headers: {
        'user-agent': UA,
        'accept-language': 'zh-CN,zh;q=0.9,en;q=0.8',
        accept: opts.accept || 'text/html,application/json;q=0.9,*/*;q=0.8',
        ...(opts.headers || {}),
      },
      body: opts.body,
      signal: controller.signal,
    });
    if (res.status === 429 || res.status >= 500) {
      if (attempt < 2) {
        await sleep(1200 * (attempt + 1) + Math.random() * 600);
        return request(url, opts, attempt + 1);
      }
    }
    return res;
  } catch (err) {
    if (attempt < 2) {
      await sleep(900 * (attempt + 1));
      return request(url, opts, attempt + 1);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function walkForResults(node, depth = 0) {
  if (!node || typeof node !== 'object' || depth > 8) return null;
  if (Array.isArray(node.results) && node.results.length && node.results[0] && node.results[0].publishedfileid) {
    return node;
  }
  for (const key of Object.keys(node)) {
    const found = walkForResults(node[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function parseWorkshopPage(html) {
  const block = html.match(
    /<script type="application\/json" id="valve-ssr-data"[^>]*>([\s\S]*?)<\/script>/,
  );
  if (!block) return null;
  let outer;
  try {
    outer = JSON.parse(block[1]);
  } catch {
    return null;
  }
  let data = null;
  let queryData = null;
  const raw = outer?.renderContext?.queryData;
  if (typeof raw === 'string') {
    try {
      queryData = JSON.parse(raw);
      data = walkForResults(queryData);
    } catch {
      data = null;
    }
  }
  if (!data && Array.isArray(outer.loaderData)) {
    for (const entry of outer.loaderData) {
      if (typeof entry !== 'string') continue;
      try {
        data = walkForResults(JSON.parse(entry));
        if (data) break;
      } catch {
        /* not json, skip */
      }
    }
  }
  if (!data) return null;
  data.__authors = { ...collectAuthors(outer), ...collectAuthors(queryData) };
  return data;
}

/** creator_player_link_details carries persona names; flatten to steamid -> name. */
function collectAuthors(outer) {
  const map = {};
  if (typeof outer === 'string') {
    try {
      outer = JSON.parse(outer);
    } catch {
      return map;
    }
  }
  const visit = (node, depth = 0) => {
    if (!node || typeof node !== 'object' || depth > 8) return;
    if (Array.isArray(node)) {
      for (const item of node) visit(item, depth + 1);
      return;
    }
    if (Array.isArray(node.creator_player_link_details)) {
      for (const entry of node.creator_player_link_details) {
        const pub = entry?.public_data;
        if (pub?.steamid) map[pub.steamid] = pub.persona_name || '';
      }
    }
    for (const key of Object.keys(node)) visit(node[key], depth + 1);
  };
  try {
    visit(outer);
  } catch {
    /* ignore */
  }
  return map;
}

function mapItem(item, authors = {}, source = 'browse') {
  const tags = Array.isArray(item.tags) ? item.tags.map((t) => (typeof t === 'string' ? t : t.display_name || t.tag)) : [];
  return {
    id: String(item.publishedfileid),
    title: String(item.title || '').trim(),
    author: String(authors[item.creator] || item.creator_name || '').trim(),
    authorId: String(item.creator || ''),
    tags,
    description: String(item.short_description || item.description || ''),
    thumb: normalizeThumb(item.preview_url || ''),
    filename: String(item.filename || ''),
    fileSize: Number(item.file_size || 0),
    subs: Number(item.subscriptions || item.lifetime_subscriptions || 0),
    views: Number(item.views || 0),
    favorites: Number(item.favorited || item.lifetime_favorited || 0),
    createdAt: Number(item.time_created || 0),
    updatedAt: Number(item.time_updated || 0),
    accepted: Boolean(item.workshop_accepted),
    source,
  };
}

function normalizeThumb(url) {
  if (!url) return '';
  return String(url).replace(/&amp;/g, '&');
}

function buildBrowseUrl({ search = '', sort = 'trend', page = 1, days = 7, appid = '1281930', section = 'readytouseitems' }) {
  const params = new URLSearchParams({
    appid: String(appid),
    browse_sort: SORT_MAP[sort] || 'trend',
    section,
    page: String(page),
    num_per_page: '30',
    days: String(days),
    searchtext: search,
    actualsort: SORT_MAP[sort] || 'trend',
    p: String(page),
  });
  return `${BASE}?${params.toString()}`;
}

/**
 * Query the public workshop browse page.
 * Returns { results, total, page, pages, source }.
 */
async function queryWorkshop({ search = '', sort = 'hot', page = 1, days = 7 } = {}) {
  const s = loadSettings();
  if (s.steamApiKey) {
    try {
      const api = await queryWorkshopApi({ search, sort, page, days, key: s.steamApiKey, appid: s.steamAppId });
      if (api) return api;
    } catch {
      /* fall through to the public page */
    }
  }

  return schedule(async () => {
    const url = buildBrowseUrl({ search, sort, page, days, appid: s.steamAppId || '1281930' });
    const res = await request(url, { accept: 'text/html' });
    if (!res.ok) throw new Error(`workshop browse responded ${res.status}`);
    const html = await res.text();
    const data = parseWorkshopPage(html);
    if (!data) throw new Error('workshop page layout not recognised');
    return {
      results: data.results.map((item) => mapItem(item, data.__authors || {}, 'browse')),
      total: Number(data.total_count || 0),
      page: Number(data.current_page || page),
      pages: Number(data.total_pages || 1),
      source: 'community',
    };
  });
}

/** Official API path, used when a key is configured. */
async function queryWorkshopApi({ search = '', sort = 'hot', page = 1, days = 7, key, appid = '1281930' }) {
  const sortParam = { trend: 3, mostsubscribed: 9, toprated: 0, mostrecent: 1 }[SORT_MAP[sort]] ?? 3;
  const params = new URLSearchParams({
    key,
    appid: String(appid),
    page: String(page),
    numperpage: '50',
    return_short_description: 'true',
    return_tags: 'true',
    return_vote_data: 'true',
    return_metadata: 'true',
    query_type: String(sortParam),
    days: String(days),
  });
  if (search) params.set('search_text', search);
  const res = await request(`${QUERYFILES_URL}?${params.toString()}`, {
    accept: 'application/json',
    timeout: 15000,
  });
  if (!res.ok) return null;
  const json = await res.json();
  const body = json?.response;
  if (!body || !Array.isArray(body.publishedfiledetails)) return null;
  return {
    results: body.publishedfiledetails.map((item) => mapItem(item, {}, 'api')),
    total: Number(body.total || 0),
    page,
    pages: Math.ceil(Number(body.total || 0) / 50),
    source: 'api',
  };
}

/** Batch detail lookup by published file id. No key required. */
async function getDetails(ids) {
  const list = [...new Set(ids.map(String).filter((id) => /^\d+$/.test(id)))].slice(0, 100);
  if (!list.length) return [];
  return schedule(async () => {
    const body = new URLSearchParams();
    body.set('itemcount', String(list.length));
    list.forEach((id, i) => body.set(`publishedfileids[${i}]`, id));
    const res = await request(DETAILS_URL, {
      method: 'POST',
      body,
      accept: 'application/json',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
    });
    if (!res.ok) throw new Error(`details responded ${res.status}`);
    const json = await res.json();
    const details = json?.response?.publishedfiledetails || [];
    return details
      .filter((d) => Number(d.result) === 1)
      .map((d) =>
        mapItem(
          {
            publishedfileid: d.publishedfileid,
            title: d.title,
            short_description: d.short_description || d.description || '',
            preview_url: d.preview_url,
            filename: d.filename,
            file_size: d.file_size,
            time_created: d.time_created,
            time_updated: d.time_updated,
            tags: d.tags,
            subscriptions: d.subscriptions,
            views: d.views,
            favorited: d.favorited,
            creator: d.creator,
          },
          {},
          'detail',
        ),
      );
  });
}

/** Resolve a workshop URL / raw id typed by the user. */
function extractWorkshopId(input) {
  const s = String(input || '').trim();
  if (/^\d{6,20}$/.test(s)) return s;
  const m = s.match(/[?&]id=(\d{6,20})/);
  return m ? m[1] : null;
}

async function fetchAuthors(steamIds) {
  const ids = [...new Set(steamIds.map(String).filter((id) => /^\d{17}$/.test(id)))].slice(0, 100);
  if (!ids.length) return {};
  const params = new URLSearchParams();
  params.set('key', loadSettings().steamApiKey || '');
  if (!loadSettings().steamApiKey) return {};
  params.set('steamids', ids.join(','));
  try {
    const res = await request(`${IDENTITY_URL}?${params.toString()}`, { accept: 'application/json' });
    if (!res.ok) return {};
    const json = await res.json();
    const out = {};
    for (const p of json?.response?.players || []) out[p.steamid] = p.personaname;
    return out;
  } catch {
    return {};
  }
}

module.exports = {
  queryWorkshop,
  queryWorkshopApi,
  getDetails,
  extractWorkshopId,
  parseWorkshopPage,
  mapItem,
  buildBrowseUrl,
  fetchAuthors,
};
