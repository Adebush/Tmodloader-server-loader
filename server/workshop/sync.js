'use strict';

const { loadSettings, setRaw } = require('../db');
const { jobs } = require('../jobs');
const { logBus } = require('../logbus');
const { nowSec, sleep } = require('../util');
const steam = require('./steam');
const indexer = require('./indexer');

// The public browse endpoint ignores its sort parameters (every value returns the
// same order), so one ordered sweep of the catalogue is the whole job.
const SORTS = ['trend'];
let running = null;

async function syncWorkshop({ pages = 40, sorts = SORTS, jobId = null } = {}) {
  if (running) return { already: true, job: running };
  const job = jobId ? jobs.get(jobId) : jobs.create('workshop-sync', '同步工坊索引', { pages, sorts });
  running = job.id;
  const pageCount = Math.max(1, Math.min(600, Number(pages) || 40));
  const sortList = Array.isArray(sorts) && sorts.length ? sorts : SORTS;
  const totalSteps = pageCount * sortList.length;
  let step = 0;
  let stored = 0;
  let failures = 0;

  try {
    for (const sort of sortList) {
      for (let page = 1; page <= pageCount; page += 1) {
        try {
          // eslint-disable-next-line no-await-in-loop
          const res = await steam.queryWorkshop({ search: '', sort, page, days: 7 });
          // eslint-disable-next-line no-await-in-loop
          const result = indexer.upsertMods(res.results);
          stored += result.inserted;
          failures = 0;
          jobs.progress(
            job.id,
            Math.round((step / totalSteps) * 100),
            `${sort} p${page} · 本页 ${res.results.length} · 累计 ${stored}`,
          );
        } catch (err) {
          failures += 1;
          logBus.push(`sync ${sort} page ${page} failed: ${err.message}`, 'workshop', 'warn');
          if (failures >= 3) throw new Error(`连续 3 页失败，已中止：${err.message}`);
        }
        step += 1;
        if (step % 10 === 0) {
          // eslint-disable-next-line no-await-in-loop
          await sleep(400);
        }
      }
    }
    setRaw('lastSyncAt', String(nowSec()));
    jobs.finish(job.id, 'done', `已缓存 ${stored} 条（${indexer.stats().total} 条在库）`);
    logBus.push(`workshop sync done: ${stored} rows, total ${indexer.stats().total}`, 'workshop', 'ok');
    return { job: jobs.get(job.id), stored, total: indexer.stats().total };
  } catch (err) {
    jobs.finish(job.id, 'error', err.message);
    logBus.push(`workshop sync failed: ${err.message}`, 'workshop', 'error');
    return { job: jobs.get(job.id), error: err.message, stored };
  } finally {
    running = null;
  }
}

async function syncQuery(query) {
  const res = await steam.queryWorkshop({ search: query, sort: 'trend', page: 1 });
  const upserted = indexer.upsertMods(res.results);
  return { fetched: res.results.length, stored: upserted.inserted };
}

function startAutoSync() {
  const minutes = Number(loadSettings().autoSyncMinutes || 0);
  if (!minutes || minutes < 5) return null;
  const timer = setInterval(() => {
    if (running) return;
    const pages = Number(loadSettings().syncPages || 40);
    syncWorkshop({ pages }).catch(() => {});
  }, minutes * 60 * 1000);
  if (typeof timer.unref === 'function') timer.unref();
  return timer;
}

module.exports = { syncWorkshop, syncQuery, startAutoSync, SORTS };
