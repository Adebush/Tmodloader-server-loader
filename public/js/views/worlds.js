import { api } from '../api.js';
import {
  confirmDialog,
  esc,
  fmtBytes,
  icon,
  modal,
  timeAgo,
  toast,
} from '../ui.js';
import { on, state } from '../state.js';

const SPECIAL_SEEDS = [
  { label: '随机（留空）', value: '' },
  { label: '醉酒世界 — 05162020', value: '05162020' },
  { label: '蜜蜂世界 — notthebees', value: 'notthebees' },
  { label: '无陷阱 — notraps', value: 'notraps' },
  { label: '被诅咒的世界 — fortheworthy', value: 'fortheworthy' },
  { label: '永恒领域 — theconstant', value: 'theconstant' },
  { label: '天顶世界 — getfixedboi', value: 'getfixedboi' },
];

export function render(root) {
  root.innerHTML = `
    <div class="stack">
      <div class="toolbar">
        <div class="grow">
          <strong>世界存档</strong>
          <div class="muted small" id="worlds-dir">—</div>
        </div>
        <button class="btn btn-ghost" id="refresh-worlds">${icon('refresh')}刷新</button>
        <button class="btn btn-primary" id="create-world">${icon('plus')}创建世界</button>
      </div>
      <div class="world-grid" id="world-grid"></div>
      <div id="worlds-empty" class="empty" hidden>
        <span class="ico">${icon('worlds')}</span>
        <strong>还没有世界存档</strong>
        <p>创建一个新世界，或把 .wld 文件放进 World 存档目录。</p>
      </div>

      <section class="card">
        <div class="card-head"><h3>备份</h3><span class="muted small">存放在面板 data/backups</span></div>
        <div id="backup-list" class="installed-list"></div>
        <p class="muted small" id="no-backups">暂无备份</p>
      </section>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  let data = { worlds: [], backups: [], sizes: {}, difficulties: {} };
  let destroyed = false;

  function worldCard(world) {
    return `
      <article class="world-card ${world.active ? 'active' : ''}">
        <h3>
          ${esc(world.name)}
          ${world.active ? '<span class="tag primary">当前世界</span>' : ''}
        </h3>
        <div class="world-meta">
          <span class="tag">${esc(world.size || '未知大小')}</span>
          ${world.difficulty ? `<span class="tag">${esc(world.difficulty)}</span>` : ''}
          <span class="tag">${esc(world.file)}</span>
        </div>
        <div class="muted small">
          种子：<span class="mono">${esc(world.seed || '随机')}</span><br />
          ${fmtBytes(world.fileSize)} · 修改于 ${timeAgo(world.modified)}${world.hasTwld ? ' · 含 .twld' : ''}
        </div>
        <div class="world-actions">
          ${world.active ? '' : `<button class="btn btn-sm btn-primary" data-activate="${esc(world.file)}">${icon('play')}启用</button>`}
          <button class="btn btn-sm btn-ghost" data-backup="${esc(world.file)}">${icon('download')}备份</button>
          <button class="btn btn-sm btn-ghost" data-rename="${esc(world.file)}">${icon('edit')}重命名</button>
          <button class="btn btn-sm btn-danger" data-delete="${esc(world.file)}" ${world.active ? 'disabled' : ''}>${icon('trash')}删除</button>
        </div>
      </article>`;
  }

  function renderAll() {
    $('worlds-dir').textContent = data.worldsDir || '';
    $('world-grid').innerHTML = data.worlds.map(worldCard).join('');
    $('worlds-empty').hidden = data.worlds.length > 0;
    $('backup-list').innerHTML = data.backups
      .map(
        (b) => `
      <div class="installed-row">
        <div class="grow">
          <div class="name">${esc(b.file)}</div>
          <div class="meta">${fmtBytes(b.size)} · ${timeAgo(b.created)}</div>
        </div>
        <div class="actions">
          <a class="btn btn-sm btn-ghost" href="/api/worlds/backups/${encodeURIComponent(b.file)}/download">${icon('download')}下载</a>
          <button class="btn btn-sm btn-danger" data-del-backup="${esc(b.file)}">${icon('trash')}</button>
        </div>
      </div>`,
      )
      .join('');
    $('no-backups').hidden = data.backups.length > 0;
  }

  async function load() {
    try {
      data = await api.get('/api/worlds');
      renderAll();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function trackJob(job, title) {
    const dialog = modal({
      title,
      subtitle: '世界生成可能需要几分钟，请保持面板开启',
      body: `
        <div class="job-row">
          <div class="job-head"><span class="grow" id="job-title">${esc(job.title)}</span><span class="tag primary" id="job-state">进行中</span></div>
          <div class="progress"><i id="job-bar" style="width:${job.progress || 0}%"></i></div>
          <div class="job-msg" id="job-msg">${esc(job.message || '')}</div>
        </div>`,
      actions: [{ label: '后台运行', className: 'btn-ghost' }],
    });
    const update = (next) => {
      if (!next || next.id !== job.id) return;
      dialog.el.querySelector('#job-bar').style.width = `${next.state === 'done' ? 100 : next.progress || 0}%`;
      dialog.el.querySelector('#job-msg').textContent = next.message || '';
      if (next.state === 'done') {
        dialog.el.querySelector('#job-state').className = 'tag ok';
        dialog.el.querySelector('#job-state').textContent = '完成';
        toast(next.message || '完成', 'ok');
        load();
        setTimeout(() => dialog.close(), 900);
      }
      if (next.state === 'error') {
        dialog.el.querySelector('#job-state').className = 'tag danger';
        dialog.el.querySelector('#job-state').textContent = '失败';
        toast(next.message || '失败', 'error');
      }
    };
    const off = on('job', update);
    dialog.el.addEventListener('DOMNodeRemoved', () => off(), { once: true });
    return dialog;
  }

  function openCreate() {
    const dialog = modal({
      title: '创建新世界',
      subtitle: '参数会传给 tModLoader 的 -autocreate',
      body: `
        <div class="grid" style="grid-template-columns:1fr 1fr;gap:12px">
          <label class="field" style="grid-column:1/-1"><span>世界名称</span><input id="w-name" placeholder="例如：灾厄冒险" /></label>
          <label class="field"><span>世界大小</span>
            <select id="w-size">
              <option value="1">小世界（4200×1200）</option>
              <option value="2" selected>中世界（6400×1800）</option>
              <option value="3">大世界（8400×2400）</option>
            </select>
          </label>
          <label class="field"><span>难度</span>
            <select id="w-diff">
              <option value="0" selected>经典</option>
              <option value="1">专家</option>
              <option value="2">大师</option>
              <option value="3">旅行</option>
            </select>
          </label>
          <label class="field"><span>世界邪恶</span>
            <select id="w-evil">
              <option value="random" selected>随机</option>
              <option value="corrupt">腐化</option>
              <option value="crimson">猩红</option>
            </select>
          </label>
          <label class="field"><span>特殊种子</span>
            <select id="w-special">${SPECIAL_SEEDS.map((s) => `<option value="${s.value}">${s.label}</option>`).join('')}</select>
          </label>
          <label class="field" style="grid-column:1/-1"><span>种子（Seed）</span>
            <input id="w-seed" placeholder="留空随机；也可填写任意数字或文字种子" />
            <span class="hint">选择上方特殊种子会自动填入，可再修改。</span>
          </label>
        </div>
        <p class="form-note">创建过程中 tModLoader 会独占运行，生成完成后会自动设为当前世界。</p>`,
      actions: [
        { label: '取消', className: 'btn-ghost' },
        {
          label: '创建',
          className: 'btn-primary',
          onClick: async ({ el }) => {
            const name = el.querySelector('#w-name').value.trim();
            if (!name) {
              toast('请填写世界名称', 'error');
              return false;
            }
            try {
              const res = await api.post('/api/worlds', {
                name,
                size: Number(el.querySelector('#w-size').value),
                difficulty: Number(el.querySelector('#w-diff').value),
                seed: el.querySelector('#w-seed').value.trim(),
                worldEvil: el.querySelector('#w-evil').value,
              });
              trackJob(res.job, '正在创建世界');
            } catch (err) {
              toast(err.message, 'error');
              return false;
            }
          },
        },
      ],
    });
    const seedInput = dialog.el.querySelector('#w-seed');
    dialog.el.querySelector('#w-special').addEventListener('change', (event) => {
      seedInput.value = event.target.value;
    });
  }

  $('refresh-worlds').addEventListener('click', load);
  $('create-world').addEventListener('click', openCreate);

  $('world-grid').addEventListener('click', async (event) => {
    const activate = event.target.closest('[data-activate]');
    if (activate) {
      const file = activate.dataset.activate;
      const running = Boolean(state.status?.server?.running);
      if (running) {
        const ok = await confirmDialog({
          title: '切换世界',
          message: '服务器正在运行。切换世界需要重启服务器，是否立即重启？',
          confirmText: '切换并重启',
          danger: false,
        });
        if (!ok) return;
      }
      try {
        await api.post('/api/worlds/activate', { file, restart: running });
        toast('已切换当前世界', 'ok');
        load();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }

    const backup = event.target.closest('[data-backup]');
    if (backup) {
      try {
        const res = await api.post('/api/worlds/backup', { file: backup.dataset.backup });
        toast(`已备份为 ${res.file}`, 'ok');
        load();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }

    const rename = event.target.closest('[data-rename]');
    if (rename) {
      const dialog = modal({
        title: '重命名世界',
        body: `<label class="field"><span>新名称</span><input id="r-name" value="${esc(rename.dataset.rename.replace(/\.wld$/i, ''))}" /></label>`,
        actions: [
          { label: '取消', className: 'btn-ghost' },
          {
            label: '保存',
            className: 'btn-primary',
            onClick: async ({ el }) => {
              const newName = el.querySelector('#r-name').value.trim();
              if (!newName) return false;
              try {
                await api.post('/api/worlds/rename', { file: rename.dataset.rename, newName });
                toast('已重命名', 'ok');
                load();
              } catch (err) {
                toast(err.message, 'error');
                return false;
              }
            },
          },
        ],
      });
      void dialog;
      return;
    }

    const del = event.target.closest('[data-delete]');
    if (del) {
      const ok = await confirmDialog({
        title: '删除世界',
        message: `确定删除 ${del.dataset.delete} 及其 .bak/.twld 文件？此操作不可撤销。`,
        confirmText: '删除',
      });
      if (!ok) return;
      try {
        await api.del(`/api/worlds/${encodeURIComponent(del.dataset.delete)}`);
        toast('世界已删除', 'ok');
        load();
      } catch (err) {
        toast(err.message, 'error');
      }
    }
  });

  $('backup-list').addEventListener('click', async (event) => {
    const btn = event.target.closest('[data-del-backup]');
    if (!btn) return;
    const ok = await confirmDialog({ title: '删除备份', message: btn.dataset.delBackup, confirmText: '删除' });
    if (!ok) return;
    try {
      await api.del(`/api/worlds/backups/${encodeURIComponent(btn.dataset.delBackup)}`);
      toast('备份已删除', 'ok');
      load();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  load();
  const timer = setInterval(() => {
    if (!destroyed) load();
  }, 20000);

  return {
    destroy() {
      destroyed = true;
      clearInterval(timer);
    },
  };
}
