import { api } from '../api.js';
import {
  esc,
  fmtBytes,
  fmtDuration,
  icon,
  toast,
  timeAgo,
} from '../ui.js';
import { on, refreshStatus, sendCommand, state } from '../state.js';

export function render(root) {
  root.innerHTML = `
    <div class="stack">
      <section class="hero" id="hero">
        <div class="hero-main">
          <div class="hero-title">
            <h2 id="hero-state">读取服务器状态…</h2>
            <p id="hero-sub">tModLoader 专用服务器</p>
          </div>
          <div class="hero-actions">
            <button class="btn btn-primary" id="btn-start">${icon('play')}启动</button>
            <button class="btn btn-ghost" id="btn-restart">${icon('restart')}重启</button>
            <button class="btn btn-danger" id="btn-stop">${icon('stop')}停止</button>
          </div>
        </div>
        <div class="hero-stats">
          <div class="hero-stat"><span>世界</span><strong id="hero-world">—</strong><small id="hero-world-sub">当前存档</small></div>
          <div class="hero-stat"><span>端口</span><strong id="hero-port">—</strong><small>游戏连接端口</small></div>
          <div class="hero-stat"><span>运行时间</span><strong id="hero-uptime">—</strong><small id="hero-version">版本 —</small></div>
          <div class="hero-stat"><span>已加载 Mod</span><strong id="hero-mods">—</strong><small>Mods 目录</small></div>
        </div>
      </section>

      <section class="stat-grid" id="stats"></section>

      <div class="two-col">
        <section class="card">
          <div class="card-head">
            <h3>实时控制台</h3>
            <span class="tag" id="conn-tag">连接中</span>
            <span class="spacer"></span>
            <a class="btn btn-sm btn-ghost" href="#/console">打开完整控制台</a>
          </div>
          <div class="terminal" id="mini-term" style="height:300px"></div>
          <form class="console-input" id="mini-form" style="margin-top:10px">
            <span class="prefix">&gt;</span>
            <input id="mini-input" type="text" placeholder="输入服务器指令，如 say 大家好 / save" autocomplete="off" />
            <button class="btn btn-primary" type="submit">发送</button>
          </form>
        </section>

        <div class="stack">
          <section class="card">
            <div class="card-head">
              <h3>在线玩家</h3><span class="tag primary" id="player-count">0</span>
            </div>
            <div id="player-list"><p class="muted small">暂无玩家在线</p></div>
          </section>
          <section class="card">
            <div class="card-head"><h3>后台任务</h3><span class="spacer"></span><button class="btn btn-sm btn-ghost" id="refresh">${icon('refresh')}刷新</button></div>
            <div id="job-list"><p class="muted small">暂无任务</p></div>
          </section>
        </div>
      </div>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  const term = $('mini-term');
  const lines = [];
  let destroyed = false;

  function appendLine(line) {
    lines.push(line);
    if (lines.length > 300) lines.shift();
    const el = document.createElement('div');
    el.className = `term-line ${esc(line.level || '')}`;
    const t = new Date(line.ts || Date.now());
    el.innerHTML = `<span class="ts">${t.toTimeString().slice(0, 8)}</span><span class="grow">${esc(line.text)}</span>`;
    term.appendChild(el);
    while (term.childElementCount > 300) term.firstElementChild.remove();
    term.scrollTop = term.scrollHeight;
  }

  function renderStats(server, system, disk) {
    const cpu = server?.cpu;
    const mem = server?.memory;
    const memPct = mem && system?.memTotal ? Math.round((mem / system.memTotal) * 100) : null;
    const diskPct = disk?.total ? Math.round((disk.used / disk.total) * 100) : null;
    $('stats').innerHTML = `
      <div class="stat">
        <div class="stat-label">${icon('cpu')} CPU</div>
        <div class="stat-value">${cpu === null || cpu === undefined ? '—' : cpu.toFixed(1)}<small>%</small></div>
        <div class="progress"><i style="width:${Math.min(100, cpu || 0)}%"></i></div>
        <div class="stat-foot">${system?.cpus || '—'} 核 · 负载 ${(system?.load?.[0] || 0).toFixed(2)}</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('memory')} 内存</div>
        <div class="stat-value">${mem ? fmtBytes(mem) : '—'}</div>
        <div class="progress"><i style="width:${memPct || 0}%"></i></div>
        <div class="stat-foot">${memPct === null ? '进程未运行' : `占系统 ${memPct}% · 空闲 ${fmtBytes(system?.memFree)}`}</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('users')} 在线玩家</div>
        <div class="stat-value">${server?.playerCount || 0}<small>/ ${server?.config?.maxplayers || '—'}</small></div>
        <div class="stat-foot">${server?.running ? '服务器运行中' : '服务器未运行'}</div>
      </div>
      <div class="stat">
        <div class="stat-label">${icon('disk')} 磁盘</div>
        <div class="stat-value">${disk ? fmtBytes(disk.free) : '—'}<small>可用</small></div>
        <div class="progress"><i style="width:${diskPct || 0}%"></i></div>
        <div class="stat-foot">${disk ? `共 ${fmtBytes(disk.total)}` : '无法读取'}</div>
      </div>`;
  }

  function renderPlayers(server) {
    const list = server?.players || [];
    $('player-count').textContent = String(list.length);
    if (!list.length) {
      $('player-list').innerHTML = `<p class="muted small">暂无玩家在线</p>`;
      return;
    }
    $('player-list').innerHTML = list
      .map(
        (p) => `
      <div class="player-row">
        <div class="avatar">${esc(p.name.slice(0, 2))}</div>
        <div class="grow"><div class="truncate">${esc(p.name)}</div><div class="muted small">加入于 ${timeAgo(Math.floor(p.joinedAt / 1000))}</div></div>
      </div>`,
      )
      .join('');
  }

  function renderJobs(jobs) {
    if (!jobs?.length) {
      $('job-list').innerHTML = `<p class="muted small">暂无任务</p>`;
      return;
    }
    $('job-list').innerHTML = jobs
      .slice(0, 6)
      .map((job) => {
        const stateTag =
          job.state === 'done'
            ? '<span class="tag ok">完成</span>'
            : job.state === 'error'
              ? '<span class="tag danger">失败</span>'
              : '<span class="tag primary">进行中</span>';
        return `
        <div class="job-row">
          <div class="job-head"><span class="grow truncate">${esc(job.title)}</span>${stateTag}</div>
          <div class="progress"><i style="width:${job.state === 'done' ? 100 : job.progress || 0}%"></i></div>
          <div class="job-msg truncate">${esc(job.message || '')}</div>
        </div>`;
      })
      .join('');
  }

  function applyStatus(status) {
    if (destroyed || !status) return;
    const server = status.server || {};
    const system = status.system;
    const ready = Boolean(server.tmodDir);

    $('hero-state').textContent = server.running
      ? `服务器运行中`
      : server.status === 'starting'
        ? '服务器启动中…'
        : '服务器已停止';
    $('hero-sub').textContent = ready
      ? `${server.world || '未选择世界'} · ${server.status === 'running' ? '正在监听玩家连接' : '可随时启动'}`
      : '尚未配置 tModLoader 目录';
    $('hero-world').textContent = server.world || '—';
    $('hero-port').textContent = server.port || server.config?.port || '—';
    $('hero-uptime').textContent = server.running ? fmtDuration(server.uptimeSec) : '—';
    $('hero-version').textContent = `版本 ${server.version || '未知'}`;
    $('hero-mods').textContent = server.modCount ?? '—';

    if (!ready) {
      const actions = root.querySelector('.hero-actions');
      if (actions && !actions.querySelector('#btn-detect')) {
        const detect = document.createElement('button');
        detect.className = 'btn btn-ghost';
        detect.id = 'btn-detect';
        detect.innerHTML = `${icon('search')}自动检测服务器`;
        detect.addEventListener('click', async () => {
          const { openSetupWizard } = await import('./setup.js');
          openSetupWizard({ firstRun: true, onDone: () => location.reload() });
        });
        actions.prepend(detect);
      }
    }

    $('btn-start').disabled = server.running || server.status === 'starting' || server.status === 'stopping';
    $('btn-stop').disabled = !server.running && server.status !== 'starting';
    $('btn-restart').disabled = !server.running;

    $('conn-tag').textContent = state.connected ? 'WebSocket 已连接' : '轮询模式';
    $('conn-tag').className = `tag ${state.connected ? 'ok' : 'warn'}`;

    renderStats(server, system || {}, status.disk);
    renderPlayers(server);
    renderJobs(status.jobs || []);
  }

  async function loadLogs() {
    try {
      const data = await api.get('/api/console/logs', { limit: 120 });
      for (const line of data.lines || []) appendLine(line);
    } catch {
      /* ignore */
    }
  }

  $('btn-start').addEventListener('click', async () => {
    try {
      const res = await api.post('/api/server/start');
      if (res.ok === false) toast(res.error, 'error');
      else toast('服务器启动指令已发送', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('btn-stop').addEventListener('click', async () => {
    try {
      await api.post('/api/server/stop');
      toast('正在停止服务器', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('btn-restart').addEventListener('click', async () => {
    try {
      toast('正在重启服务器…', 'info');
      await api.post('/api/server/restart');
    } catch (err) {
      toast(err.message, 'error');
    }
  });
  $('refresh').addEventListener('click', () => refreshStatus({ silent: false }));

  $('mini-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const input = $('mini-input');
    if (!input.value.trim()) return;
    if (!sendCommand(input.value)) {
      toast('服务器未运行，无法发送指令', 'error');
      return;
    }
    input.value = '';
  });

  const offStatus = on('status', (status) => applyStatus(status));
  const offLog = on('log', (line) => appendLine(line));
  const offJob = on('job', () => refreshStatus());

  if (state.status) applyStatus(state.status);
  loadLogs();
  refreshStatus();

  return {
    destroy() {
      destroyed = true;
      offStatus();
      offLog();
      offJob();
    },
  };
}
