import { api } from './api.js';
import { esc, icon, paintIcons, toast } from './ui.js';
import {
  applyTheme,
  connectWS,
  currentTheme,
  initTheme,
  loadSession,
  login,
  logout,
  on,
  refreshStatus,
  startStatusPolling,
  state,
  toggleTheme,
} from './state.js';

const ROUTES = {
  dashboard: { title: '仪表盘', subtitle: '服务器概览与快捷操作', load: () => import('./views/dashboard.js') },
  workshop: { title: '创意工坊', subtitle: '浏览、搜索并一键安装 tModLoader 模组', load: () => import('./views/workshop.js') },
  console: { title: '控制台', subtitle: '实时日志与服务器指令', load: () => import('./views/console.js') },
  worlds: { title: '世界管理', subtitle: '创建、备份、切换世界存档', load: () => import('./views/worlds.js') },
  files: { title: '文件管理', subtitle: '浏览与编辑服务器目录', load: () => import('./views/files.js') },
  settings: { title: '设置', subtitle: '路径、Steam 下载通道与面板密码', load: () => import('./views/settings.js') },
};

let currentView = null;
let currentRoute = null;

function routeName() {
  const raw = (location.hash || '').replace(/^#\/?/, '').split('?')[0];
  return ROUTES[raw] ? raw : 'dashboard';
}

function setActiveNav(name) {
  document.querySelectorAll('[data-nav]').forEach((el) => {
    el.classList.toggle('active', el.dataset.nav === name);
  });
}

function closeDrawer() {
  document.getElementById('sidebar').classList.remove('open');
  document.getElementById('drawer-backdrop').hidden = true;
}

async function navigate() {
  if (!state.session?.authenticated) return;
  const name = routeName();
  if (name === currentRoute) {
    // Allow re-entry (e.g. hash params) but do not rebuild the same page.
    return;
  }
  currentRoute = name;
  // A modal opened on the previous page must not survive navigation.
  const modalRoot = document.getElementById('modal-root');
  if (modalRoot) modalRoot.innerHTML = '';
  closeDrawer();
  const meta = ROUTES[name];
  document.getElementById('page-title').textContent = meta.title;
  document.getElementById('page-subtitle').textContent = meta.subtitle;
  document.title = `${meta.title} · tModLoader Server Loader`;
  setActiveNav(name);
  closeDrawer();

  if (currentView?.destroy) {
    try {
      currentView.destroy();
    } catch {
      /* ignore */
    }
  }
  currentView = null;

  const host = document.getElementById('view');
  host.innerHTML = `<div class="empty"><span class="ico">${icon('clock')}</span><strong>加载中…</strong></div>`;
  try {
    const module = await meta.load();
    host.innerHTML = '';
    currentView = module.render(host) || {};
  } catch (err) {
    host.innerHTML = `<div class="empty"><span class="ico">${icon('alert')}</span><strong>页面加载失败</strong><p>${esc(err.message)}</p></div>`;
  }
}

function statusLabel(server) {
  if (!server || !server.running) {
    if (server?.status === 'starting') return { cls: 'starting', text: '启动中' };
    if (server?.status === 'stopping') return { cls: 'starting', text: '停止中' };
    return { cls: 'offline', text: '已停止' };
  }
  return { cls: 'online', text: `运行中 · ${server.port || '—'}` };
}

function updateStatusUi(status) {
  const server = status?.server;
  const label = statusLabel(server);
  const pill = document.getElementById('status-pill');
  pill.className = `status-pill ${label.cls}`;
  pill.innerHTML = `<i></i><span>${esc(label.text)}</span>`;

  const chip = document.getElementById('server-chip');
  chip.className = `server-chip ${label.cls === 'offline' ? '' : label.cls}`;
  document.getElementById('chip-text').textContent = server?.running
    ? `运行中 · ${server.playerCount} 人在线`
    : label.text;

  const quick = document.getElementById('quick-start');
  if (server?.running) {
    quick.textContent = '停止服务器';
    quick.classList.remove('btn-primary');
    quick.classList.add('btn-ghost');
  } else {
    quick.textContent = '启动服务器';
    quick.classList.add('btn-primary');
    quick.classList.remove('btn-ghost');
  }
  quick.disabled = server?.status === 'starting' || server?.status === 'stopping';
}

async function toggleServer() {
  const running = state.status?.server?.running;
  try {
    if (running) {
      await api.post('/api/server/stop');
      toast('已发送停止指令', 'ok');
    } else {
      const res = await api.post('/api/server/start');
      if (res.ok === false) toast(res.error, 'error');
      else toast('服务器正在启动', 'ok');
    }
    refreshStatus();
  } catch (err) {
    toast(err.message, 'error');
  }
}

function showLogin(show) {
  document.getElementById('login').hidden = !show;
  document.getElementById('app').hidden = show;
  if (show) {
    setTimeout(() => document.getElementById('login-password')?.focus(), 50);
  }
}

async function enterApp() {
  showLogin(false);
  paintIcons();
  applyTheme(currentTheme());
  updateStatusUi(state.status);
  connectWS();
  startStatusPolling();
  await navigate();
  refreshStatus();
  maybeOnboard();
}

async function maybeOnboard() {
  if (sessionStorage.getItem('tml-setup-dismissed') === '1') return;
  try {
    const status = await api.get('/api/setup/status');
    if (status.configured && status.binary) return;
    const { openSetupWizard } = await import('./views/setup.js');
    openSetupWizard({ firstRun: true, onDone: () => location.reload() });
  } catch {
    /* onboarding is optional; the settings page still works */
  }
}

async function boot() {
  initTheme();
  paintIcons();

  document.getElementById('menu-btn').addEventListener('click', () => {
    document.getElementById('sidebar').classList.add('open');
    document.getElementById('drawer-backdrop').hidden = false;
  });
  document.getElementById('drawer-backdrop').addEventListener('click', closeDrawer);
  document.getElementById('theme-toggle').addEventListener('click', toggleTheme);
  document.getElementById('logout-btn').addEventListener('click', async () => {
    await logout();
    currentRoute = null;
    showLogin(true);
  });
  document.getElementById('quick-start').addEventListener('click', toggleServer);

  document.getElementById('login-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = document.getElementById('login-password');
    const submit = document.getElementById('login-submit');
    const error = document.getElementById('login-error');
    error.hidden = true;
    submit.disabled = true;
    submit.textContent = '登录中…';
    try {
      await login(input.value);
      input.value = '';
      await enterApp();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    } finally {
      submit.disabled = false;
      submit.textContent = '登录';
    }
  });

  window.addEventListener('hashchange', () => navigate());
  window.addEventListener('panel:unauthorized', () => {
    if (state.session?.authenticated) {
      state.session = { authenticated: false };
      currentRoute = null;
      showLogin(true);
    }
  });

  on('status', (status) => updateStatusUi(status));

  try {
    const session = await loadSession();
    if (session.authenticated) {
      await enterApp();
    } else {
      document.getElementById('boot').hidden = true;
      showLogin(true);
    }
  } catch (err) {
    document.getElementById('boot').hidden = true;
    const text = document.getElementById('boot-text');
    if (text) text.textContent = `无法连接面板：${err.message}`;
    showLogin(true);
  } finally {
    document.getElementById('boot').hidden = true;
  }

  // Global keyboard shortcut: "/" focuses search on the workshop page.
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && currentRoute === 'workshop' && document.activeElement?.tagName !== 'INPUT') {
      e.preventDefault();
      document.getElementById('mod-search')?.focus();
    }
  });
}

boot();
