import { api } from '../api.js';
import { esc, icon, toast } from '../ui.js';
import { on, sendCommand, state } from '../state.js';

const QUICK = ['save', 'say 服务器即将重启', 'time', 'dawn', 'noon', 'dusk', 'midnight', 'playing', 'version', 'help'];

export function render(root) {
  root.innerHTML = `
    <div class="console-wrap">
      <div class="console-bar">
        <div class="segmented" id="level-filter">
          <button data-level="all" class="active">全部</button>
          <button data-level="info">信息</button>
          <button data-level="warn">警告</button>
          <button data-level="error">错误</button>
          <button data-level="command">指令</button>
        </div>
        <label class="switch"><input type="checkbox" id="autoscroll" checked /><span class="track"></span><span>自动滚动</span></label>
        <span class="tag" id="ws-state">连接中</span>
        <span class="spacer"></span>
        <span class="muted small" id="line-count">0 行</span>
        <button class="btn btn-sm btn-ghost" id="clear-btn">${icon('broom')}清空</button>
      </div>

      <div class="terminal" id="term"></div>

      <div class="stack" style="gap:8px">
        <div class="row wrap" id="quick-cmds"></div>
        <form class="console-input" id="cmd-form">
          <span class="prefix">&gt;</span>
          <input id="cmd-input" type="text" placeholder="输入服务器指令（↑/↓ 浏览历史），如 say 你好 / save / kick 玩家名" autocomplete="off" spellcheck="false" />
          <button class="btn btn-primary" type="submit">发送</button>
        </form>
      </div>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  const term = $('term');
  const input = $('cmd-input');
  let level = 'all';
  let autoscroll = true;
  let total = 0;
  let destroyed = false;
  const history = [];
  let historyIndex = -1;
  const MAX_LINES = 1800;

  for (const cmd of QUICK) {
    const btn = document.createElement('button');
    btn.className = 'btn btn-sm btn-ghost';
    btn.textContent = cmd;
    btn.addEventListener('click', () => {
      input.value = cmd;
      input.focus();
    });
    $('quick-cmds').appendChild(btn);
  }

  function lineVisible(line) {
    if (level === 'all') return true;
    if (level === 'command') return line.source === 'command' || line.level === 'command';
    return line.level === level;
  }

  function lineEl(line) {
    const el = document.createElement('div');
    el.className = `term-line ${esc(line.level || 'info')}`;
    const t = new Date(line.ts || Date.now());
    el.innerHTML = `<span class="ts">${t.toTimeString().slice(0, 8)}</span><span class="grow">${esc(line.text)}</span>`;
    return el;
  }

  function append(line, { scroll = true } = {}) {
    total += 1;
    if (!lineVisible(line)) {
      $('line-count').textContent = `${total} 行`;
      return;
    }
    term.appendChild(lineEl(line));
    while (term.childElementCount > MAX_LINES) term.firstElementChild.remove();
    $('line-count').textContent = `${total} 行`;
    if (autoscroll && scroll) term.scrollTop = term.scrollHeight;
  }

  function rebuild() {
    term.innerHTML = '';
    for (const line of lines) if (lineVisible(line)) term.appendChild(lineEl(line));
    term.scrollTop = term.scrollHeight;
  }

  let lines = [];

  async function load() {
    try {
      const data = await api.get('/api/console/logs', { limit: 800 });
      lines = data.lines || [];
      total = lines.length;
      rebuild();
      updateWsTag();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function updateWsTag() {
    const tag = $('ws-state');
    tag.textContent = state.connected ? '实时连接' : '轮询模式';
    tag.className = `tag ${state.connected ? 'ok' : 'warn'}`;
  }

  $('level-filter').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-level]');
    if (!btn) return;
    level = btn.dataset.level;
    root.querySelectorAll('#level-filter button').forEach((b) => b.classList.toggle('active', b === btn));
    rebuild();
  });
  $('autoscroll').addEventListener('change', (event) => {
    autoscroll = event.target.checked;
  });
  $('clear-btn').addEventListener('click', async () => {
    try {
      await api.del('/api/console/logs');
      lines = [];
      total = 0;
      term.innerHTML = '';
      $('line-count').textContent = '0 行';
      toast('日志视图已清空（不影响服务器日志）', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('cmd-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const value = input.value.trim();
    if (!value) return;
    if (!sendCommand(value)) {
      toast('服务器未运行或实时连接已断开', 'error');
      return;
    }
    history.push(value);
    if (history.length > 100) history.shift();
    historyIndex = history.length;
    input.value = '';
  });

  input.addEventListener('keydown', (event) => {
    if (event.key === 'ArrowUp') {
      if (!history.length) return;
      event.preventDefault();
      historyIndex = Math.max(0, (historyIndex === -1 ? history.length : historyIndex) - 1);
      input.value = history[historyIndex] || '';
    } else if (event.key === 'ArrowDown') {
      if (!history.length) return;
      event.preventDefault();
      historyIndex = Math.min(history.length, historyIndex + 1);
      input.value = history[historyIndex] || '';
    }
  });

  const offLog = on('log', (line) => {
    lines.push(line);
    if (lines.length > 5000) lines.shift();
    append(line);
  });
  const offWs = on('ws', updateWsTag);

  load().then(() => input.focus());

  return {
    destroy() {
      destroyed = true;
      offLog();
      offWs();
    },
  };
}
