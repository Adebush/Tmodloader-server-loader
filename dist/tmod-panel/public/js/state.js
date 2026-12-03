import { api } from './api.js';
import { paintIcons, toast } from './ui.js';

export const bus = new EventTarget();
export const state = {
  session: null,
  status: null,
  ws: null,
  connected: false,
  jobs: [],
  lastLines: [],
};

export function emit(type, detail) {
  bus.dispatchEvent(new CustomEvent(type, { detail }));
}

export function on(type, handler) {
  const wrapped = (event) => handler(event.detail);
  bus.addEventListener(type, wrapped);
  return () => bus.removeEventListener(type, wrapped);
}

export async function loadSession() {
  state.session = await api.get('/api/session');
  return state.session;
}

export async function login(password) {
  await api.post('/api/login', { password });
  state.session = await api.get('/api/session');
  return state.session;
}

export async function logout() {
  try {
    await api.post('/api/logout');
  } catch {
    /* ignore */
  }
  state.session = null;
  state.connected = false;
  if (state.ws) {
    try {
      state.ws.close();
    } catch {
      /* ignore */
    }
    state.ws = null;
  }
}

// ------------------------------------------------------------------- theme
const THEME_KEY = 'tml-theme';

export function currentTheme() {
  return document.documentElement.dataset.theme || 'light';
}

export function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  localStorage.setItem(THEME_KEY, theme);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute('content', theme === 'dark' ? '#05080f' : '#2563eb');
  const btn = document.getElementById('theme-toggle');
  if (btn) {
    btn.innerHTML = theme === 'dark' ? '<span data-icon="sun"></span>' : '<span data-icon="moon"></span>';
    paintIcons(btn);
  }
  emit('theme', theme);
}

export function initTheme() {
  const saved = localStorage.getItem(THEME_KEY);
  const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
  applyTheme(saved || (prefersDark ? 'dark' : 'light'));
}

export function toggleTheme() {
  applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
}

// ------------------------------------------------------------------- status
let statusTimer = null;

export async function refreshStatus({ silent = true } = {}) {
  try {
    const data = await api.get('/api/status');
    state.status = data;
    state.jobs = data.jobs || [];
    emit('status', data);
    return data;
  } catch (err) {
    if (!silent) toast(err.message, 'error');
    return null;
  }
}

export function startStatusPolling() {
  stopStatusPolling();
  statusTimer = setInterval(() => {
    if (!state.connected) refreshStatus().catch(() => {});
  }, 10000);
}

export function stopStatusPolling() {
  if (statusTimer) clearInterval(statusTimer);
  statusTimer = null;
}

// ----------------------------------------------------------------------- ws
let retry = 0;
let reconnectTimer = null;

export function connectWS() {
  if (state.ws && (state.ws.readyState === WebSocket.OPEN || state.ws.readyState === WebSocket.CONNECTING)) return;
  const proto = location.protocol === 'https:' ? 'wss:' : 'ws:';
  let ws;
  try {
    ws = new WebSocket(`${proto}//${location.host}/ws`);
  } catch {
    scheduleReconnect();
    return;
  }
  state.ws = ws;

  ws.addEventListener('open', () => {
    state.connected = true;
    retry = 0;
    emit('ws', { connected: true });
  });

  ws.addEventListener('message', (event) => {
    let msg;
    try {
      msg = JSON.parse(event.data);
    } catch {
      return;
    }
    if (msg.type === 'hello') {
      state.status = state.status || {};
      if (msg.server) {
        state.status = { ...(state.status || {}), server: msg.server };
        emit('status', state.status);
      }
      for (const line of msg.lines || []) emit('log', line);
    } else if (msg.type === 'status') {
      state.status = { ...(state.status || {}), server: msg.server };
      emit('status', state.status);
    } else if (msg.type === 'log') {
      emit('log', msg.line);
    } else if (msg.type === 'job') {
      emit('job', msg.job);
    } else if (msg.type === 'notice') {
      toast(msg.message, msg.level === 'error' ? 'error' : 'info');
    }
  });

  ws.addEventListener('close', () => {
    state.connected = false;
    state.ws = null;
    emit('ws', { connected: false });
    scheduleReconnect();
  });

  ws.addEventListener('error', () => {
    try {
      ws.close();
    } catch {
      /* ignore */
    }
  });
}

function scheduleReconnect() {
  if (reconnectTimer) return;
  retry = Math.min(retry + 1, 6);
  const delay = Math.min(10000, 800 * 2 ** (retry - 1));
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (state.session && state.session.authenticated) connectWS();
  }, delay);
}

export function sendCommand(command) {
  if (!state.ws || state.ws.readyState !== WebSocket.OPEN) return false;
  state.ws.send(JSON.stringify({ type: 'command', command }));
  return true;
}

export function isServerRunning() {
  return Boolean(state.status?.server?.running);
}
