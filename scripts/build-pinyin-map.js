'use strict';

/**
 * Generate server/workshop/pinyin-map.json from the `pinyin` package.
 * Runtime does not depend on `pinyin`: the map keeps the panel install small
 * (the package ships a 7 MB dictionary per module format).
 *
 *   npm i -D pinyin && node scripts/build-pinyin-map.js && npm uninstall pinyin
 */

const fs = require('node:fs');
const path = require('node:path');

(async () => {
  const mod = await import('pinyin');
  const pinyin = mod.pinyin || mod.default;
  const strip = (s) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '');

  const ranges = [
    [0x3400, 0x4dbf], // CJK Extension A
    [0x4e00, 0x9fff], // CJK Unified Ideographs
    [0xf900, 0xfaff], // Compatibility Ideographs
  ];

  const map = {};
  let total = 0;
  for (const [start, end] of ranges) {
    for (let code = start; code <= end; code += 1) {
      const ch = String.fromCodePoint(code);
      let reading = '';
      try {
        const result = pinyin(ch, { toneType: 'none' });
        reading = strip((result?.[0]?.[0] || '')).toLowerCase();
      } catch {
        reading = '';
      }
      if (reading && /^[a-z]+$/.test(reading)) {
        map[ch] = reading;
        total += 1;
      }
    }
  }

  const out = path.join(__dirname, '..', 'server', 'workshop', 'pinyin-map.json');
  fs.writeFileSync(out, JSON.stringify(map));
  const size = fs.statSync(out).size;
  console.log(`wrote ${out}: ${total} characters, ${(size / 1024).toFixed(0)} KB`);
})();
