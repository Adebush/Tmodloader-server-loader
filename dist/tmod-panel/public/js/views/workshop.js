import { api } from '../api.js';
import {
  confirmDialog,
  copyText,
  debounce,
  esc,
  fmtBytes,
  fmtNum,
  icon,
  modal,
  pills,
  timeAgo,
  toast,
} from '../ui.js';
import { on, refreshStatus } from '../state.js';

const SORTS = [
  { value: 'relevance', label: '相关度' },
  { value: 'hot', label: '热度' },
  { value: 'updated', label: '最近更新' },
  { value: 'new', label: '最新发布' },
];

export function render(root) {
  root.innerHTML = `
    <div class="stack">
      <div class="segmented" id="tabs">
        <button data-tab="browse" class="active">浏览工坊</button>
        <button data-tab="installed">已安装</button>
        <button data-tab="packs">整合包</button>
      </div>

      <section id="tab-browse" class="stack">
        <div class="toolbar">
          <div class="search-box">
            <span class="ico">${icon('search')}</span>
            <input id="mod-search" type="search" placeholder="搜索模组：中文名 / 英文名 / 拼音 / 别名 / 作者 / 关键词" autocomplete="off" />
          </div>
          <select id="sort-select" aria-label="排序方式">
            ${SORTS.map((s) => `<option value="${s.value}">${s.label}</option>`).join('')}
          </select>
          <label class="switch" title="即使本地已有结果也向 Steam 追加召回">
            <input type="checkbox" id="deep-search" />
            <span class="track"></span><span>深度搜索</span>
          </label>
          <button class="btn btn-ghost" id="sync-btn">${icon('refresh')}同步索引</button>
        </div>

        <div class="search-meta">
          <span id="search-summary">准备就绪</span>
          <span class="spacer"></span>
          <span id="cache-stats" class="muted"></span>
        </div>

        <div id="mod-grid" class="mod-grid"></div>
        <div id="grid-empty" class="empty" hidden>
          <span class="ico">${icon('search')}</span>
          <strong>没有找到匹配的模组</strong>
          <p>试试英文名、拼音（如 zaie）或更短的关键词；也可以直接粘贴工坊链接安装。</p>
          <button class="btn btn-primary btn-sm" id="force-live">强制向 Steam 搜索</button>
        </div>
        <div class="pagination">
          <button class="btn btn-ghost" id="load-more" hidden>加载更多</button>
        </div>
      </section>

      <section id="tab-installed" class="stack" hidden>
        <div class="toolbar">
          <div class="field grow" style="max-width:340px">
            <input id="installed-filter" type="search" placeholder="筛选已安装模组…" />
          </div>
          <button class="btn btn-ghost" id="check-updates">${icon('refresh')}检查更新</button>
          <button class="btn btn-primary" id="update-all">${icon('download')}全部更新</button>
        </div>
        <div id="installed-list" class="installed-list"></div>
        <div id="installed-empty" class="empty" hidden>
          <span class="ico">${icon('box')}</span>
          <strong>还没有安装任何模组</strong>
          <p>从「浏览工坊」安装，或上传 .tmod / .zip 整合包。</p>
        </div>
      </section>

      <section id="tab-packs" class="stack" hidden>
        <div class="card">
          <div class="card-head"><h3>上传整合包</h3></div>
          <div class="dropzone" id="pack-drop">
            <span class="ico" style="font-size:24px">${icon('upload')}</span>
            <strong>点击选择或拖拽文件到此处</strong>
            <span class="small">支持 .zip（内含多个 .tmod）或单个 .tmod，最大 512 MB</span>
            <input type="file" id="pack-input" accept=".zip,.tmod" multiple hidden />
          </div>
          <p class="form-note" style="margin-top:12px">
            上传后会解包并复制到 <span class="mono">Mods/</span>，自动写入 <span class="mono">enabled.json</span> 启用。
            工坊整合包也可以先在「浏览工坊」搜索，再逐个安装。
          </p>
        </div>
        <div class="card">
          <div class="card-head"><h3>按工坊 ID 安装</h3></div>
          <form class="row wrap" id="id-form">
            <input id="id-input" class="grow" type="text" placeholder="粘贴工坊链接或 publishedfileid" style="min-width:240px" />
            <button class="btn btn-primary" type="submit">${icon('download')}安装</button>
          </form>
          <div id="id-preview" style="margin-top:12px"></div>
        </div>
      </section>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  const grid = $('mod-grid');
  const installedMap = new Map();
  let installed = [];
  let items = [];
  let page = 1;
  let total = 0;
  let query = '';
  let sort = 'relevance';
  let liveMode = 'auto';
  let loading = false;
  let searchToken = 0;
  let destroyed = false;
  let stats = null;

  // ------------------------------------------------------------------ helpers
  function cardHtml(mod) {
    const inst = installedMap.get(String(mod.id));
    const thumb = mod.thumb
      ? `<img src="${esc(mod.thumb)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()" />`
      : '';
    return `
      <article class="mod-card" data-id="${esc(mod.id)}">
        <div class="mod-thumb">
          ${thumb || `<span class="ph">${icon('box')}</span>`}
          ${inst ? '<span class="badge">已安装</span>' : ''}
        </div>
        <div class="mod-body">
          <div class="mod-title" title="${esc(mod.title)}">${esc(mod.title)}</div>
          <div class="mod-author truncate">${esc(mod.author || '未知作者')}</div>
          <div class="mod-desc">${esc(mod.description || '暂无简介')}</div>
          <div class="mod-tags">${pills(mod.tags, 3)}</div>
          <div class="mod-meta">
            <span>${icon('users')} ${fmtNum(mod.subs)}</span>
            <span>${icon('clock')} ${timeAgo(mod.updatedAt)}</span>
            ${mod.score ? `<span class="mod-score">相关度 ${Math.round(mod.score)}</span>` : ''}
          </div>
        </div>
        <div class="mod-actions">
          <button class="btn btn-sm btn-primary" data-install="${esc(mod.id)}" ${inst ? 'disabled' : ''}>
            ${inst ? '已安装' : `${icon('download')}安装`}
          </button>
          <button class="btn btn-sm btn-ghost ghost-hide" data-detail="${esc(mod.id)}">详情</button>
        </div>
      </article>`;
  }

  function renderGrid() {
    grid.innerHTML = items.map(cardHtml).join('');
    $('grid-empty').hidden = items.length > 0 || loading;
    $('load-more').hidden = items.length >= total || !items.length;
    $('load-more').textContent = `加载更多（${items.length}/${total}）`;
  }

  async function loadCacheStats() {
    try {
      const data = await api.get('/api/workshop/stats');
      stats = data.stats;
      $('cache-stats').textContent = `本地索引 ${fmtNum(stats.total)} 条 · 上次同步 ${stats.lastSync ? timeAgo(stats.lastSync) : '从未'}`;
    } catch {
      /* ignore */
    }
  }

  async function doSearch({ append = false } = {}) {
    if (loading && append) return;
    const token = ++searchToken;
    loading = true;
    if (!append) {
      page = 1;
      grid.innerHTML = `<div class="empty" style="grid-column:1/-1"><span class="ico">${icon('clock')}</span><strong>搜索中…</strong></div>`;
    }
    try {
      const data = await api.get('/api/workshop/search', {
        q: query,
        sort,
        page: append ? page + 1 : 1,
        pageSize: 24,
        live: liveMode,
      });
      if (token !== searchToken || destroyed) return;
      page = data.page;
      total = data.total;
      items = append ? items.concat(data.items) : data.items;
      const meta = data.meta || {};
      const liveText = meta.live
        ? ` · Steam 补全 ${meta.live.fetched} 条${meta.live.expansions?.length ? `（扩展：${meta.live.expansions.join(', ')}）` : ''}`
        : '';
      $('search-summary').textContent = query
        ? `“${query}” · ${data.total} 个结果 · ${meta.tookMs}ms${liveText}`
        : `按热度推荐 · ${data.total} 个结果`;
      renderGrid();
    } catch (err) {
      if (token !== searchToken) return;
      grid.innerHTML = '';
      $('grid-empty').hidden = false;
      $('grid-empty').querySelector('strong').textContent = '搜索失败';
      $('grid-empty').querySelector('p').textContent = err.message;
      toast(err.message, 'error');
    } finally {
      if (token === searchToken) loading = false;
    }
  }

  async function loadInstalled() {
    try {
      const data = await api.get('/api/workshop/installed');
      installed = data.mods || [];
      installedMap.clear();
      for (const mod of installed) if (mod.workshopId) installedMap.set(String(mod.workshopId), mod);
      renderInstalled();
      renderGrid();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function renderInstalled() {
    const filter = $('installed-filter').value.trim().toLowerCase();
    const list = installed.filter((m) => !filter || m.name.toLowerCase().includes(filter) || (m.title || '').toLowerCase().includes(filter));
    $('installed-empty').hidden = list.length > 0;
    $('installed-list').innerHTML = list
      .map(
        (mod) => `
      <div class="installed-row" data-file="${esc(mod.file)}">
        <div class="grow">
          <div class="name">
            ${esc(mod.title || mod.name)}
            ${mod.workshopId ? '<span class="tag primary">工坊</span>' : '<span class="tag">本地</span>'}
            ${mod.updateAvailable ? '<span class="tag warn">可更新</span>' : ''}
            ${mod.enabled ? '' : '<span class="tag danger">已禁用</span>'}
          </div>
          <div class="meta truncate">
            ${esc(mod.file)} · ${fmtBytes(mod.size)} · ${timeAgo(mod.modified)}${mod.workshopId ? ` · ID ${esc(mod.workshopId)}` : ''}
          </div>
        </div>
        <div class="actions">
          <label class="switch" title="启用/禁用">
            <input type="checkbox" data-toggle="${esc(mod.file)}" ${mod.enabled ? 'checked' : ''} />
            <span class="track"></span>
          </label>
          ${
            mod.workshopId
              ? `<button class="btn btn-sm btn-ghost" data-update="${esc(mod.workshopId)}">${icon('refresh')}${mod.updateAvailable ? '更新' : '重装'}</button>`
              : ''
          }
          <button class="btn btn-sm btn-danger" data-uninstall="${esc(mod.file)}">${icon('trash')}删除</button>
        </div>
      </div>`,
      )
      .join('');
  }

  // ------------------------------------------------------------------ actions
  async function installMod(id, button) {
    if (button) {
      button.disabled = true;
      button.innerHTML = `${icon('clock')}安装中`;
    }
    try {
      const data = await api.post('/api/workshop/install', { id });
      toast(`已开始安装（任务 ${data.job.id.slice(-6)}）`, 'ok');
      refreshStatus();
    } catch (err) {
      toast(err.message, 'error');
      if (button) {
        button.disabled = false;
        button.innerHTML = `${icon('download')}安装`;
      }
    }
  }

  function openDetail(id) {
    const mod = items.find((m) => String(m.id) === String(id)) || { id };
    const body = `
      <div class="detail-hero">
        ${
          mod.thumb
            ? `<img src="${esc(mod.thumb)}" alt="" referrerpolicy="no-referrer" onerror="this.remove()" />`
            : `<div style="width:168px;aspect-ratio:16/10;border-radius:12px;background:var(--surface-2);display:grid;place-items:center;color:var(--muted)">${icon('box')}</div>`
        }
        <div class="info">
          <h3 style="font-size:16px">${esc(mod.title || mod.id)}</h3>
          <div class="muted small">${esc(mod.author || '未知作者')}</div>
          <div class="row wrap" style="gap:6px;margin-top:4px">${pills(mod.tags, 8)}</div>
          <div class="mod-meta" style="margin-top:6px">
            <span>${icon('users')} ${fmtNum(mod.subs)} 订阅</span>
            <span>${icon('tag')} ${fmtNum(mod.favorites)} 收藏</span>
            <span>${icon('clock')} 更新于 ${timeAgo(mod.updatedAt)}</span>
          </div>
        </div>
      </div>
      <p class="detail-desc">${esc(mod.description || '暂无简介')}</p>
      <dl class="kv">
        <dt>工坊 ID</dt><dd class="mono">${esc(mod.id)}</dd>
        <dt>文件大小</dt><dd>${mod.fileSize ? fmtBytes(mod.fileSize) : '—'}</dd>
        <dt>首次发布</dt><dd>${mod.createdAt ? new Date(mod.createdAt * 1000).toLocaleDateString('zh-CN') : '—'}</dd>
      </dl>
      <div class="field">
        <span>搜索别名（补充中文名 / 常见叫法）</span>
        <div class="row wrap" id="alias-list">
          ${(mod.aliases || []).map((a) => `<span class="tag primary">${esc(a)}</span>`).join('') || '<span class="muted small">暂无别名</span>'}
        </div>
        <form class="row" id="alias-form" style="margin-top:6px">
          <input id="alias-input" class="grow" placeholder="例如：灾厄、瑟银、魔法存储" />
          <button class="btn btn-sm btn-ghost" type="submit">添加</button>
        </form>
      </div>`;

    const dialog = modal({
      title: '模组详情',
      subtitle: '搜索别名会写入本地索引，帮助中文名召回',
      body,
      wide: true,
      actions: [
        { label: '复制 ID', className: 'btn-ghost', onClick: () => copyText(String(mod.id)) },
        {
          label: installedMap.has(String(mod.id)) ? '已安装' : '安装到服务器',
          className: 'btn-primary',
          onClick: async () => {
            if (installedMap.has(String(mod.id))) return false;
            await installMod(mod.id);
          },
        },
      ],
    });

    dialog.el.querySelector('#alias-form').addEventListener('submit', async (event) => {
      event.preventDefault();
      const input = dialog.el.querySelector('#alias-input');
      const alias = input.value.trim();
      if (!alias) return;
      try {
        const data = await api.post('/api/workshop/alias', { id: mod.id, alias });
        toast(`已添加别名「${alias}」`, 'ok');
        input.value = '';
        const list = dialog.el.querySelector('#alias-list');
        list.innerHTML = (data.mod?.aliases || [])
          .map((a) => `<span class="tag primary">${esc(a)}</span>`)
          .join('');
        loadCacheStats();
      } catch (err) {
        toast(err.message, 'error');
      }
    });
  }

  async function checkUpdates() {
    toast('正在检查工坊更新…', 'info');
    try {
      const data = await api.get('/api/workshop/updates');
      const count = data.updates?.length || 0;
      toast(count ? `发现 ${count} 个可更新模组` : '所有模组都是最新的', count ? 'info' : 'ok');
      await loadInstalled();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function updateMod(id) {
    try {
      await api.post('/api/workshop/update', { id });
      toast('已开始更新', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function uninstall(file) {
    const ok = await confirmDialog({
      title: '删除模组',
      message: `确定删除 ${file} 吗？文件会从 Mods 目录移除。`,
      confirmText: '删除',
    });
    if (!ok) return;
    try {
      await api.del(`/api/workshop/installed/${encodeURIComponent(file)}`);
      toast('已删除', 'ok');
      loadInstalled();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  // ------------------------------------------------------------------- events
  let currentTab = 'browse';
  $('tabs').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-tab]');
    if (!btn) return;
    currentTab = btn.dataset.tab;
    root.querySelectorAll('#tabs button').forEach((b) => b.classList.toggle('active', b === btn));
    for (const tab of ['browse', 'installed', 'packs']) $(`tab-${tab}`).hidden = tab !== currentTab;
    if (currentTab === 'installed') loadInstalled();
    if (currentTab === 'packs') loadCacheStats();
  });

  const runSearch = debounce(() => doSearch(), 380);
  $('mod-search').addEventListener('input', (event) => {
    query = event.target.value.trim();
    runSearch();
  });
  $('mod-search').addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      doSearch();
    }
  });
  $('sort-select').addEventListener('change', (event) => {
    sort = event.target.value;
    doSearch();
  });
  $('deep-search').addEventListener('change', (event) => {
    liveMode = event.target.checked ? '1' : 'auto';
    if (query) doSearch();
  });
  $('load-more').addEventListener('click', () => doSearch({ append: true }));
  $('force-live').addEventListener('click', () => {
    liveMode = '1';
    doSearch();
  });
  $('sync-btn').addEventListener('click', () => {
    const dialog = modal({
      title: '同步工坊索引',
      subtitle: '把工坊元数据抓取到本地，搜索更快、召回更全',
      body: `
        <label class="field"><span>抓取页数（每页 30 条）</span>
          <input id="sync-pages" type="number" min="1" max="600" value="${stats?.total > 0 ? 40 : 120}" />
          <span class="hint">首次建议 120–565 页覆盖全量；约 1 秒/页，可后台运行。</span>
        </label>
        <p class="form-note">同步期间可以继续使用面板；搜索会自动合并 Steam 实时结果。</p>`,
      actions: [
        { label: '取消', className: 'btn-ghost' },
        {
          label: '开始同步',
          className: 'btn-primary',
          onClick: async ({ el }) => {
            const pages = Number(el.querySelector('#sync-pages').value) || 40;
            try {
              await api.post('/api/workshop/sync', { pages });
              toast('同步任务已启动，进度见仪表盘任务列表', 'ok');
              refreshStatus();
            } catch (err) {
              toast(err.message, 'error');
            }
          },
        },
      ],
    });
    void dialog;
  });

  grid.addEventListener('click', (event) => {
    const installBtn = event.target.closest('[data-install]');
    if (installBtn) {
      installMod(installBtn.dataset.install, installBtn);
      return;
    }
    const detailBtn = event.target.closest('[data-detail]');
    if (detailBtn) {
      openDetail(detailBtn.dataset.detail);
      return;
    }
  });

  $('installed-filter').addEventListener('input', debounce(() => renderInstalled(), 150));
  $('check-updates').addEventListener('click', checkUpdates);
  $('update-all').addEventListener('click', async () => {
    const pending = installed.filter((m) => m.updateAvailable && m.workshopId);
    if (!pending.length) {
      pending.push(...installed.filter((m) => m.workshopId));
    }
    if (!pending.length) {
      toast('没有可更新的工坊模组', 'info');
      return;
    }
    const ok = await confirmDialog({
      title: '批量更新',
      message: `将重新安装 ${pending.length} 个工坊模组，可能覆盖本地修改。继续？`,
      confirmText: '开始更新',
      danger: false,
    });
    if (!ok) return;
    for (const mod of pending) {
      // Sequential to avoid hammering steamcmd.
      // eslint-disable-next-line no-await-in-loop
      await api.post('/api/workshop/update', { id: mod.workshopId }).catch(() => {});
    }
    toast(`已提交 ${pending.length} 个更新任务`, 'ok');
    refreshStatus();
  });

  $('installed-list').addEventListener('click', (event) => {
    const update = event.target.closest('[data-update]');
    if (update) {
      updateMod(update.dataset.update);
      return;
    }
    const uninstallBtn = event.target.closest('[data-uninstall]');
    if (uninstallBtn) uninstall(uninstallBtn.dataset.uninstall);
  });
  $('installed-list').addEventListener('change', async (event) => {
    const input = event.target.closest('[data-toggle]');
    if (!input) return;
    try {
      await api.post('/api/workshop/installed/toggle', { file: input.dataset.toggle, enabled: input.checked });
      toast(input.checked ? '已启用' : '已禁用', 'ok');
      loadInstalled();
    } catch (err) {
      toast(err.message, 'error');
      input.checked = !input.checked;
    }
  });

  const packInput = $('pack-input');
  $('pack-drop').addEventListener('click', () => packInput.click());
  $('pack-drop').addEventListener('dragover', (e) => {
    e.preventDefault();
    $('pack-drop').classList.add('drag');
  });
  $('pack-drop').addEventListener('dragleave', () => $('pack-drop').classList.remove('drag'));
  $('pack-drop').addEventListener('drop', (e) => {
    e.preventDefault();
    $('pack-drop').classList.remove('drag');
    uploadPacks(e.dataTransfer.files);
  });
  packInput.addEventListener('change', () => uploadPacks(packInput.files));

  async function uploadPacks(fileList) {
    const files = [...(fileList || [])];
    if (!files.length) return;
    for (const file of files) {
      const form = new FormData();
      form.append('file', file);
      form.append('name', file.name);
      try {
        // eslint-disable-next-line no-await-in-loop
        await api.upload('/api/workshop/pack', form);
        toast(`已开始安装 ${file.name}`, 'ok');
      } catch (err) {
        toast(`${file.name}: ${err.message}`, 'error');
      }
    }
    refreshStatus();
    setTimeout(loadInstalled, 2500);
  }

  $('id-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    const input = $('id-input');
    const value = input.value.trim();
    if (!value) return;
    try {
      const data = await api.post('/api/workshop/resolve', { input: value });
      $('id-preview').innerHTML = `
        <div class="row" style="gap:12px;align-items:flex-start">
          ${data.mod.thumb ? `<img src="${esc(data.mod.thumb)}" style="width:96px;border-radius:10px" referrerpolicy="no-referrer" />` : ''}
          <div class="grow">
            <strong>${esc(data.mod.title)}</strong>
            <div class="muted small">${esc(data.mod.author || '未知作者')} · ${fmtNum(data.mod.subs)} 订阅</div>
            <p class="small muted" style="margin-top:4px">${esc((data.mod.description || '').slice(0, 160))}</p>
          </div>
          <button class="btn btn-primary btn-sm" id="id-install">安装</button>
        </div>`;
      $('id-install').addEventListener('click', () => installMod(data.mod.id));
    } catch (err) {
      $('id-preview').innerHTML = `<p class="form-error">${esc(err.message)}</p>`;
    }
  });

  // ------------------------------------------------------------------- boot
  const offJob = on('job', (job) => {
    if (job.state === 'done' && ['install', 'install-pack', 'update', 'workshop-sync'].includes(job.type)) {
      loadInstalled();
      loadCacheStats();
      if (job.type === 'workshop-sync') doSearch();
    }
    if (job.state === 'error' && ['install', 'install-pack', 'update'].includes(job.type)) {
      toast(job.message || '任务失败', 'error', job.title);
    }
  });

  loadInstalled().then(() => doSearch());
  loadCacheStats();
  const timer = setInterval(() => {
    if (currentTab === 'installed') loadInstalled();
  }, 15000);

  return {
    destroy() {
      destroyed = true;
      offJob();
      clearInterval(timer);
    },
  };
}
