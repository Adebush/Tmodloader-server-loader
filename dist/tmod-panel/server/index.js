'use strict';

require('./env');

const http = require('node:http');
const path = require('node:path');
const express = require('express');
const { WebSocketServer } = require('ws');

const { PORT, HOST, ROOT, ensureDirs } = require('./config');
const { loadSettings, saveSettings, getRaw } = require('./db');
const auth = require('./auth');
const { logBus } = require('./logbus');
const { jobs } = require('./jobs');
const { tmodServer } = require('./tmod');
const { parseBool } = require('./util');
const indexer = require('./workshop/indexer');
const { startAutoSync } = require('./workshop/sync');

// --------------------------------------------------- host-panel console bridge
// When start.sh launches this process on a game host, the provider's console is
// attached to our stdin. Forward those lines to the tModLoader child so the
// built-in console keeps working, and mirror our own logs to stdout so they
// appear there too.
const CONSOLE_BRIDGE = parseBool(process.env.PANEL_CONSOLE_BRIDGE);

if (parseBool(process.env.PANEL_TEE)) {
  logBus.subscribe((entry) => {
    try {
      process.stdout.write(`[${entry.source}] ${entry.text}\n`);
    } catch {
      /* stdout closed */
    }
  });
}

function setupConsoleBridge() {
  if (!CONSOLE_BRIDGE) return;
  let buffer = '';
  process.stdin.setEncoding('utf8');
  process.stdin.on('data', (chunk) => {
    buffer += chunk;
    let index = buffer.indexOf('\n');
    while (index !== -1) {
      const line = buffer.slice(0, index).replace(/\r$/, '');
      buffer = buffer.slice(index + 1);
      bridgeLine(line);
      index = buffer.indexOf('\n');
    }
  });
  process.stdin.on('error', () => {});
  process.stdin.resume();
  logBus.push('console bridge active: host console input is forwarded to the server', 'panel');
}

function bridgeLine(line) {
  const cmd = String(line || '').trim();
  if (!cmd) return;
  if (cmd === 'panel' || cmd === 'panel:help') {
    logBus.push('panel: web panel is running; game commands typed here are forwarded', 'panel', 'ok');
    return;
  }
  if (cmd.startsWith('panel:')) {
    logBus.push(`panel command ignored: ${cmd}`, 'panel', 'warn');
    return;
  }
  const result = tmodServer.command(cmd);
  if (!result.ok) logBus.push(`console: ${result.error}`, 'console', 'warn');
}

const authRoutes = require('./routes/auth');
const systemRoutes = require('./routes/system');
const workshopRoutes = require('./routes/workshop');
const worldsRoutes = require('./routes/worlds');
const filesRoutes = require('./routes/files');

const app = express();
app.disable('x-powered-by');
app.set('trust proxy', true);

app.use(express.json({ limit: '4mb' }));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));

app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'SAMEORIGIN');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader(
    'Content-Security-Policy',
    "default-src 'self'; img-src 'self' https: http: data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self' ws: wss:;",
  );
  next();
});

app.get('/api/health', (req, res) => {
  res.json({ ok: true, tmod: Boolean(tmodServer.pid), version: '1.0.0', port: PORT });
});

app.use('/api', authRoutes);
app.use('/api', systemRoutes);
app.use('/api/workshop', workshopRoutes.router);
app.use('/api/worlds', worldsRoutes);
app.use('/api/files', filesRoutes);

app.use(express.static(path.join(ROOT, 'public'), { extensions: ['html'], maxAge: '1h' }));

app.use('/api', (req, res) => res.status(404).json({ error: 'unknown endpoint' }));

app.get('*', (req, res) => {
  res.sendFile(path.join(ROOT, 'public', 'index.html'));
});

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const status =
    err.status ||
    (err.code === 'EPATH' ? 400 : err.code === 'ENOENT' ? 404 : err.code === 'LIMIT_FILE_SIZE' ? 413 : 500);
  if (status >= 500) logBus.push(`api error ${req.method} ${req.originalUrl}: ${err.message}`, 'panel', 'error');
  res.status(status).json({ error: err.message || 'internal error' });
});

const server = http.createServer(app);
const wss = new WebSocketServer({ noServer: true });

server.on('upgrade', (req, socket, head) => {
  if (!String(req.url || '').startsWith('/ws')) {
    socket.destroy();
    return;
  }
  const cookies = auth.parseCookies(req.headers.cookie);
  if (!auth.verifyToken(cookies[auth.COOKIE])) {
    socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
    socket.destroy();
    return;
  }
  wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
});

wss.on('connection', (ws) => {
  ws.send(
    JSON.stringify({
      type: 'hello',
      seq: logBus.seq,
      server: tmodServer.snapshot(),
      lines: logBus.tail(200),
    }),
  );

  const unsubscribe = logBus.subscribe((entry) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'log', line: entry }));
  });
  const onJob = (job) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify({ type: 'job', job }));
  };
  jobs.on('job', onJob);

  ws.on('message', (raw) => {
    let msg;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (msg.type === 'command') {
      const result = tmodServer.command(msg.command);
      if (!result.ok && ws.readyState === ws.OPEN) {
        ws.send(JSON.stringify({ type: 'notice', level: 'error', message: result.error }));
      }
    }
    if (msg.type === 'status') {
      ws.send(JSON.stringify({ type: 'status', server: tmodServer.snapshot() }));
    }
    if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong', at: Date.now() }));
  });

  ws.on('close', () => {
    unsubscribe();
    jobs.off('job', onJob);
  });
});

const statusTimer = setInterval(() => {
  if (!wss.clients.size) return;
  const payload = JSON.stringify({ type: 'status', server: tmodServer.snapshot() });
  for (const client of wss.clients) if (client.readyState === client.OPEN) client.send(payload);
}, 5000);
statusTimer.unref();

async function bootstrap() {
  ensureDirs();
  setupConsoleBridge();
  // Jobs cannot survive a panel restart; mark them instead of leaving the UI
  // showing a task that will never move again.
  require('./db').db
    .prepare("UPDATE jobs SET state = 'error', message = '面板重启，任务已中断', updated_at = ? WHERE state IN ('running','queued')")
    .run(Math.floor(Date.now() / 1000));
  await indexer.initPinyin();

  if (getRaw('seedAliasesVersion') !== '2') {
    try {
      indexer.reapplySeedAliases();
      saveSettings({ seedAliasesVersion: '2' });
    } catch (err) {
      logBus.push(`alias seed failed: ${err.message}`, 'panel', 'warn');
    }
  }

  const generated = auth.ensureAdminPassword();
  if (generated) {
    logBus.push(`initial admin password generated: ${generated.password}`, 'panel', 'warn');
    console.log(`\n  Panel first-run password: ${generated.password}`);
    console.log(`  Saved to: ${generated.file}\n`);
  }

  const settings = loadSettings();
  if (settings.tmodDir && tmodServer.ensureConfigFile()) {
    logBus.push(`tModLoader directory: ${settings.tmodDir}`, 'panel');
  }

  startAutoSync();

  server.listen(PORT, HOST, () => {
    const url = `http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`;
    logBus.push(`panel listening on ${HOST}:${PORT}`, 'panel', 'ok');
    console.log(`tModLoader Server Loader listening on ${url}`);
    if (!loadSettings().tmodDir) {
      console.log('tModLoader directory not configured yet - open Settings in the panel.');
    }
    if (parseBool(process.env.AUTO_START)) {
      setTimeout(() => {
        const result = tmodServer.start();
        if (!result.ok) logBus.push(`auto start failed: ${result.error}`, 'tmod', 'error');
      }, 800);
    }
  });
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  logBus.push(`received ${signal}, shutting down`, 'panel', 'warn');
  clearInterval(statusTimer);
  try {
    for (const client of wss.clients) client.close();
    server.close();
    if (tmodServer.proc) await tmodServer.stop({ timeout: 6000 });
  } catch {
    /* best effort */
  }
  setTimeout(() => process.exit(0), 500);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('unhandledRejection', (err) => {
  logBus.push(`unhandled rejection: ${err && err.message ? err.message : err}`, 'panel', 'error');
});

bootstrap().catch((err) => {
  console.error('bootstrap failed:', err);
  process.exit(1);
});

module.exports = { app, server };
