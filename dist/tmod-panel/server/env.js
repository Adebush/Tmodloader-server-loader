'use strict';

/**
 * Minimal .env loader (no dependency). Existing process.env values win, so
 * `PORT=8080 node server/index.js` still overrides the file.
 */
const fs = require('node:fs');
const path = require('node:path');

const file = path.join(__dirname, '..', '.env');
let loaded = 0;

if (fs.existsSync(file)) {
  const text = fs.readFileSync(file, 'utf8');
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const idx = line.indexOf('=');
    if (idx === -1) continue;
    let key = line.slice(0, idx).trim();
    if (key.startsWith('export ')) key = key.slice(7).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = line.slice(idx + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) {
      process.env[key] = value;
      loaded += 1;
    }
  }
}

module.exports = { file, loaded };
