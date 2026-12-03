#!/usr/bin/env node
'use strict';

require('../server/env');

const indexer = require('../server/workshop/indexer');
const sync = require('../server/workshop/sync');

function arg(name, fallback) {
  const idx = process.argv.indexOf(`--${name}`);
  if (idx !== -1 && process.argv[idx + 1]) return process.argv[idx + 1];
  return fallback;
}

(async () => {
  const pages = Number(arg('pages', 40));
  console.log(`[sync] caching ${pages} pages (${pages * 30} items max) ...`);
  await indexer.initPinyin();
  const result = await sync.syncWorkshop({ pages });
  if (result.error) {
    console.error('[sync] failed:', result.error);
    process.exit(1);
  }
  console.log(`[sync] done. stored=${result.stored} total=${result.total}`);
  process.exit(0);
})();
