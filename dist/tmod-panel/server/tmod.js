'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { tmodPaths, tmodBinary, tmodLaunchCommand } = require('./config');
const { loadSettings } = require('./db');
const { logBus } = require('./logbus');
const { existsSync } = require('./util');

const DEFAULT_CONFIG = `# tModLoader server configuration (managed by the panel)
worldname=World
worldpath=./Worlds
difficulty=0
maxplayers=8
port=7777
password=
motd=Powered by tModLoader Server Loader
language=zh-Hans
autocreate=0
worldevil=random
seed=
`;

class TmodServer {
  constructor() {
    this.proc = null;
    this.status = 'stopped';
    this.pid = null;
    this.startedAt = 0;
    this.version = '';
    this.world = '';
    this.port = null;
    this.players = new Map();
    this.lastError = '';
    this.manualStop = false;
    this.cpuSample = null;
    this.exitReason = '';
  }

  ensureConfigFile() {
    const p = tmodPaths();
    if (!p.serverConfigFile) return null;
    if (!existsSync(p.serverConfigFile)) {
      fs.mkdirSync(path.dirname(p.serverConfigFile), { recursive: true });
      fs.writeFileSync(p.serverConfigFile, DEFAULT_CONFIG, 'utf8');
      logBus.push(`created default serverconfig.txt at ${p.serverConfigFile}`, 'tmod');
    }
    return p.serverConfigFile;
  }

  readConfig() {
    const p = tmodPaths();
    const out = {};
    try {
      const text = fs.readFileSync(p.serverConfigFile, 'utf8');
      for (const line of text.split(/\r?\n/)) {
        const clean = line.trim();
        if (!clean || clean.startsWith('#')) continue;
        const idx = clean.indexOf('=');
        if (idx === -1) continue;
        out[clean.slice(0, idx).trim().toLowerCase()] = clean.slice(idx + 1).trim();
      }
    } catch {
      /* missing config */
    }
    return out;
  }

  updateConfig(patch) {
    const file = this.ensureConfigFile();
    if (!file) throw new Error('serverconfig.txt path is not configured');
    const text = fs.readFileSync(file, 'utf8');
    const lines = text.split(/\r?\n/);
    const lower = new Map();
    for (let i = 0; i < lines.length; i += 1) {
      const clean = lines[i].trim();
      if (!clean || clean.startsWith('#')) continue;
      const idx = clean.indexOf('=');
      if (idx === -1) continue;
      lower.set(clean.slice(0, idx).trim().toLowerCase(), i);
    }
    for (const [key, value] of Object.entries(patch)) {
      const k = String(key).toLowerCase();
      if (!/^[a-z0-9_]+$/.test(k)) continue;
      const line = `${k}=${String(value ?? '')}`;
      if (lower.has(k)) lines[lower.get(k)] = line;
      else lines.push(line);
    }
    fs.writeFileSync(file, `${lines.join('\n').replace(/\n+$/, '')}\n`, 'utf8');
    return this.readConfig();
  }

  parseLine(line) {
    let m = line.match(/Listening on port (\d+)/i);
    if (m) {
      this.port = Number(m[1]);
      if (this.status !== 'running') this.status = 'running';
    }
    m = line.match(/tModLoader(?:\s+Server)?(?:\s+version)?\s+v?(\d+\.\d+[\w.-]*)/i);
    if (m) this.version = m[1];
    m = line.match(/(?:Loading|Loaded) world\s+['"]?([^'"]+)['"]?$/i);
    if (m) this.world = m[1].trim().replace(/\.wld$/i, '');

    m = line.match(/^(?:\[[^\]]+\]\s*)?\[?Server\]?\s*(.+?) has joined\.?$/i);
    if (m) {
      const name = m[1].trim();
      if (name && !/^server$/i.test(name)) {
        if (!this.players.has(name)) this.players.set(name, { name, joinedAt: Date.now() });
        logBus.push(`${name} joined the server`, 'players', 'ok');
      }
    }
    m = line.match(/^(?:\[[^\]]+\]\s*)?\[?Server\]?\s*(.+?) has left\.?$/i);
    if (m) {
      const name = m[1].trim();
      if (this.players.delete(name)) logBus.push(`${name} left the server`, 'players');
    }
    m = line.match(/Port:\s*(\d+)/i);
    if (m && !this.port) this.port = Number(m[1]);
  }

  start(extraArgs = []) {
    if (this.proc) return { ok: false, error: 'server is already running' };
    const custom = tmodLaunchCommand();
    const bin = custom || tmodBinary();
    if (!bin) {
      return {
        ok: false,
        error: 'tModLoader not found: set the install directory in Settings (folder with tModLoader.dll or tModLoaderServer)',
      };
    }
    const paths = tmodPaths();
    const config = this.ensureConfigFile();
    this.manualStop = false;
    this.exitReason = '';
    this.status = 'starting';
    this.startedAt = Date.now();
    this.players.clear();
    this.cpuSample = null;

    const args = [...bin.baseArgs];
    if (!custom && config) args.push('-config', config);
    if (!custom) args.push(...extraArgs);

    if (custom) {
      logBus.push(`starting (custom launch): ${custom.display}`, 'tmod');
    } else {
      logBus.push(`starting: ${bin.command} ${args.join(' ')}`, 'tmod');
    }
    try {
      this.proc = spawn(bin.command, args, {
        cwd: custom ? custom.cwd : paths.tmodDir || undefined,
        env: { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: '1' },
        shell: false,
        windowsHide: true,
      });
    } catch (err) {
      this.status = 'stopped';
      this.lastError = err.message;
      logBus.push(`spawn failed: ${err.message}`, 'tmod', 'error');
      return { ok: false, error: err.message };
    }

    this.pid = this.proc.pid;
    this.proc.stdout.on('data', (d) => {
      const text = d.toString();
      for (const line of text.split(/\r?\n/)) if (line.trim()) this.parseLine(line.trim());
      logBus.push(text, 'tmod');
    });
    this.proc.stderr.on('data', (d) => logBus.push(d.toString(), 'tmod', 'error'));
    this.proc.on('error', (err) => {
      this.lastError = err.message;
      logBus.push(`process error: ${err.message}`, 'tmod', 'error');
    });
    this.proc.on('exit', (code, signal) => {
      this.status = 'stopped';
      this.proc = null;
      this.pid = null;
      this.port = null;
      this.players.clear();
      this.exitReason = signal ? `signal ${signal}` : `exit code ${code}`;
      logBus.push(`server stopped (${this.exitReason})`, 'tmod', this.manualStop ? 'info' : 'warn');
    });
    return { ok: true, pid: this.pid };
  }

  command(line) {
    const cmd = String(line || '').replace(/[\r\n]+/g, ' ').trim();
    if (!cmd) return { ok: false, error: 'empty command' };
    if (!this.proc || !this.proc.stdin.writable) return { ok: false, error: 'server is not running' };
    this.proc.stdin.write(`${cmd}\n`);
    logBus.push(`> ${cmd}`, 'command');
    return { ok: true };
  }

  async stop({ timeout = 15000 } = {}) {
    if (!this.proc) {
      this.status = 'stopped';
      return { ok: true, already: true };
    }
    this.manualStop = true;
    this.status = 'stopping';
    const proc = this.proc;
    try {
      proc.stdin.write('exit\n');
      logBus.push('> exit', 'command');
    } catch {
      /* stdin already closed */
    }
    const exited = await new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), timeout);
      proc.once('exit', () => {
        clearTimeout(timer);
        resolve(true);
      });
    });
    if (!exited) {
      try {
        proc.kill('SIGTERM');
      } catch {
        /* ignore */
      }
      await new Promise((resolve) => setTimeout(resolve, 3000));
      if (this.proc) {
        try {
          this.proc.kill('SIGKILL');
        } catch {
          /* ignore */
        }
      }
    }
    this.status = 'stopped';
    return { ok: true };
  }

  async restart() {
    await this.stop();
    await new Promise((resolve) => setTimeout(resolve, 800));
    return this.start();
  }

  sampleCpu() {
    if (!this.pid || process.platform !== 'linux') return null;
    try {
      const stat = fs.readFileSync(`/proc/${this.pid}/stat`, 'utf8');
      const close = stat.lastIndexOf(')');
      const fields = stat.slice(close + 2).split(' ');
      const utime = Number(fields[11]) || 0;
      const stime = Number(fields[12]) || 0;
      const ticks = utime + stime;
      const now = Date.now();
      const hz = 100;
      const prior = this.cpuSample;
      this.cpuSample = { ticks, now };
      if (!prior) return null;
      const elapsed = (now - prior.now) / 1000;
      if (elapsed <= 0) return null;
      return Math.max(0, Math.min(999, ((ticks - prior.ticks) / hz / elapsed) * 100));
    } catch {
      return null;
    }
  }

  memory() {
    if (!this.pid) return null;
    try {
      if (process.platform === 'linux') {
        const status = fs.readFileSync(`/proc/${this.pid}/status`, 'utf8');
        const m = status.match(/VmRSS:\s+(\d+)\s+kB/);
        if (m) return Number(m[1]) * 1024;
      }
      return null;
    } catch {
      return null;
    }
  }

  snapshot() {
    const paths = tmodPaths();
    const config = this.readConfig();
    let modCount = 0;
    try {
      modCount = fs.readdirSync(paths.modsDir).filter((f) => f.toLowerCase().endsWith('.tmod')).length;
    } catch {
      modCount = 0;
    }
    let versionFile = '';
    try {
      const f = path.join(paths.tmodDir || '', 'version.txt');
      if (existsSync(f)) versionFile = fs.readFileSync(f, 'utf8').trim();
    } catch {
      /* ignore */
    }
    return {
      status: this.status,
      running: Boolean(this.proc),
      pid: this.pid,
      uptimeSec: this.proc ? Math.floor((Date.now() - this.startedAt) / 1000) : 0,
      cpu: this.sampleCpu(),
      memory: this.memory(),
      version: this.version || versionFile,
      world: this.world || config.worldname || '',
      port: this.port || Number(config.port) || null,
      players: [...this.players.values()],
      playerCount: this.players.size,
      modCount,
      tmodDir: paths.tmodDir,
      worldsDir: paths.worldsDir,
      configFile: paths.serverConfigFile,
      lastError: this.lastError,
      exitReason: this.exitReason,
      launchMode: tmodLaunchCommand() ? 'custom' : 'auto',
    };
  }
}

const server = new TmodServer();
module.exports = { tmodServer: server, DEFAULT_CONFIG };
