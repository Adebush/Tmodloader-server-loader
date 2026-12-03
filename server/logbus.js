'use strict';

const { loadSettings } = require('./db');

const LEVEL_RULES = [
  { re: /\b(error|exception|fatal|failed|failure|denied|refused)\b/i, level: 'error' },
  { re: /\b(warn|warning|deprecated)\b/i, level: 'warn' },
  { re: /\b(success|done|completed|installed|saved)\b/i, level: 'ok' },
];

function detectLevel(text) {
  for (const rule of LEVEL_RULES) if (rule.re.test(text)) return rule.level;
  return 'info';
}

class LogBus {
  constructor() {
    this.max = Number(loadSettings().logBufferLines) || 4000;
    this.lines = [];
    this.seq = 0;
    this.subscribers = new Set();
  }

  setMax(n) {
    this.max = Math.max(200, Number(n) || 4000);
    if (this.lines.length > this.max) this.lines.splice(0, this.lines.length - this.max);
  }

  push(text, source = 'system', level = null) {
    const chunk = String(text === null || text === undefined ? '' : text);
    for (const raw of chunk.split(/\r?\n/)) {
      const line = raw.replace(/\s+$/, '');
      if (!line) continue;
      const entry = {
        seq: ++this.seq,
        ts: Date.now(),
        source,
        level: level || detectLevel(line),
        text: line,
      };
      this.lines.push(entry);
      if (this.lines.length > this.max) this.lines.splice(0, this.lines.length - this.max);
      for (const fn of this.subscribers) {
        try {
          fn(entry);
        } catch {
          /* a broken subscriber must not break logging */
        }
      }
    }
  }

  tail(limit = 400, since = 0) {
    const list = since ? this.lines.filter((l) => l.seq > since) : this.lines.slice(-limit);
    return list;
  }

  subscribe(fn) {
    this.subscribers.add(fn);
    return () => this.subscribers.delete(fn);
  }

  clear() {
    this.lines = [];
  }
}

module.exports = { LogBus, logBus: new LogBus() };
