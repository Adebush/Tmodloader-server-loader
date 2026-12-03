'use strict';

const { EventEmitter } = require('node:events');
const { db } = require('./db');
const { randomId, nowSec } = require('./util');

class JobManager extends EventEmitter {
  constructor() {
    super();
    this.active = new Map();
  }

  create(type, title, payload = {}) {
    const id = randomId('job_');
    const job = {
      id,
      type,
      title,
      state: 'running',
      progress: 0,
      message: '',
      payload,
      createdAt: nowSec(),
      updatedAt: nowSec(),
    };
    db.prepare(
      'INSERT INTO jobs (id, type, title, state, progress, message, payload, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run(id, type, title, job.state, 0, '', JSON.stringify(payload), job.createdAt, job.updatedAt);
    this.active.set(id, job);
    this.emit('job', job);
    return job;
  }

  set(id, patch) {
    const job = this.active.get(id);
    if (!job) return null;
    const clean = { ...patch };
    if ('progress' in clean) {
      clean.progress = clean.progress === undefined ? job.progress : Math.max(0, Math.min(100, Number(clean.progress) || 0));
    }
    if ('message' in clean) clean.message = String(clean.message ?? '').slice(0, 500);
    Object.assign(job, clean, { updatedAt: nowSec() });
    try {
      db.prepare('UPDATE jobs SET state = ?, progress = ?, message = ?, updated_at = ? WHERE id = ?').run(
        String(job.state),
        Number(job.progress) || 0,
        String(job.message || '').slice(0, 500),
        job.updatedAt,
        id,
      );
    } catch (err) {
      // A persistence hiccup must not swallow the in-memory job state.
      console.error('job persist failed:', err.message);
    }
    this.emit('job', job);
    return job;
  }

  log(id, message) {
    return this.set(id, { message: String(message || '').slice(0, 300) });
  }

  progress(id, value, message) {
    const patch = { progress: Math.max(0, Math.min(100, Number(value) || 0)) };
    if (message !== undefined) patch.message = String(message).slice(0, 300);
    return this.set(id, patch);
  }

  finish(id, state = 'done', message = '') {
    const patch = { state, message };
    if (state === 'done') patch.progress = 100;
    const job = this.set(id, patch);
    this.active.delete(id);
    return job;
  }

  get(id) {
    if (this.active.has(id)) return this.active.get(id);
    const row = db.prepare('SELECT * FROM jobs WHERE id = ?').get(id);
    return row ? this.mapRow(row) : null;
  }

  list(limit = 30) {
    return db
      .prepare('SELECT * FROM jobs ORDER BY created_at DESC LIMIT ?')
      .all(Math.max(1, Math.min(200, Number(limit) || 30)))
      .map((row) => this.mapRow(row));
  }

  mapRow(row) {
    return {
      id: row.id,
      type: row.type,
      title: row.title,
      state: row.state,
      progress: row.progress,
      message: row.message,
      payload: safeParse(row.payload),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }
}

function safeParse(value) {
  try {
    return JSON.parse(value || '{}');
  } catch {
    return {};
  }
}

module.exports = { JobManager, jobs: new JobManager() };
