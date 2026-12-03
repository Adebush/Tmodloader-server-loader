import { api } from '../api.js';
import { copyText, esc, icon, toast } from '../ui.js';
import { state } from '../state.js';

export function render(root) {
  root.innerHTML = `
    <div class="stack">
      <section class="card">
        <div class="card-head"><h3>服务器路径</h3><span class="spacer"></span><span class="tag" id="detect-tag">检测中</span></div>
        <form id="path-form" class="grid" style="grid-template-columns:1fr 1fr;gap:12px">
          <label class="field" style="grid-column:1/-1">
            <span>tModLoader 安装目录</span>
            <input id="tmodDir" placeholder="/home/container/tmodloader" />
            <span class="hint">包含 tModLoader.dll 或 tModLoaderServer 的目录，例如简幻欢容器里的服务器根目录。</span>
          </label>
          <label class="field">
            <span>世界存档目录</span>
            <input id="worldsDir" placeholder="留空自动检测" />
            <span class="hint">留空时使用安装目录/Worlds 或系统默认存档目录。</span>
          </label>
          <label class="field">
            <span>serverconfig.txt</span>
            <input id="serverConfigFile" placeholder="留空使用安装目录/serverconfig.txt" />
          </label>
          <label class="field" style="grid-column:1/-1">
            <span>自定义启动命令（可选）</span>
            <input id="serverLaunchCmd" placeholder="mise exec -- dotnet tModLoader.dll -server -config serverconfig.txt" spellcheck="false" />
            <span class="hint">留空则自动检测 tModLoaderServer / dotnet。填写后面板用 bash 执行此命令，适合简幻欢这类需要 mise/dotnet 包装的服务器。</span>
          </label>
          <div style="grid-column:1/-1" class="row wrap">
            <button class="btn btn-primary" type="submit">${icon('save')}保存路径</button>
            <button class="btn btn-ghost" type="button" id="redetect">${icon('refresh')}重新检测</button>
            <button class="btn btn-ghost" type="button" id="auto-detect">${icon('search')}自动扫描安装位置</button>
          </div>
        </form>
        <dl class="kv" style="margin-top:14px" id="detect-info"></dl>
      </section>

      <section class="card">
        <div class="card-head"><h3>工坊下载通道</h3></div>
        <p class="form-note" style="margin-bottom:12px">
          面板按顺序尝试：本地 Steam 工坊缓存 → 自定义下载命令 → SteamCMD。
          没有任何通道时仍可用「上传 .tmod / 整合包」安装。
        </p>
        <form id="steam-form" class="grid" style="grid-template-columns:1fr 1fr;gap:12px">
          <label class="field">
            <span>SteamCMD 路径</span>
            <input id="steamcmdPath" placeholder="steamcmd" />
          </label>
          <label class="field">
            <span>Steam 账号（需拥有泰拉瑞亚）</span>
            <input id="steamUser" placeholder="可选，留空则匿名尝试" autocomplete="off" />
          </label>
          <label class="field">
            <span>Steam 密码</span>
            <input id="steamPass" type="password" placeholder="留空不变" autocomplete="new-password" />
          </label>
          <label class="field">
            <span>自定义下载命令模板</span>
            <input id="workshopDownloadCmd" placeholder="例如: mydl {id} {dest}" />
            <span class="hint">支持占位符 {id} {appid} {dest} {modsDir}，在 {dest} 下产出 .tmod 即可。</span>
          </label>
          <label class="field">
            <span>Steam Web API Key（可选）</span>
            <input id="steamApiKey" placeholder="有 Key 时优先走官方 QueryFiles 接口" autocomplete="off" />
          </label>
          <div class="field">
            <span>工坊 AppID</span>
            <input id="steamAppId" placeholder="1281930" />
          </div>
          <div style="grid-column:1/-1" class="row wrap">
            <button class="btn btn-primary" type="submit">${icon('save')}保存下载设置</button>
          </div>
        </form>
      </section>

      <section class="card">
        <div class="card-head"><h3>索引与自动化</h3></div>
        <form id="sync-form" class="grid" style="grid-template-columns:1fr 1fr;gap:12px">
          <label class="field">
            <span>自动同步间隔（分钟，0 关闭）</span>
            <input id="autoSyncMinutes" type="number" min="0" max="1440" />
            <span class="hint">建议 360；后台按页抓取，不阻塞面板。</span>
          </label>
          <label class="field">
            <span>每次同步页数</span>
            <input id="syncPages" type="number" min="1" max="600" />
            <span class="hint">全量约 565 页（约 1 分钟/30 页）。</span>
          </label>
          <div style="grid-column:1/-1" class="row wrap">
            <button class="btn btn-primary" type="submit">${icon('save')}保存</button>
            <button class="btn btn-ghost" type="button" id="sync-now">${icon('refresh')}立即同步</button>
          </div>
        </form>
      </section>

      <section class="card">
        <div class="card-head"><h3>面板密码</h3></div>
        <form id="pw-form" class="grid" style="grid-template-columns:1fr 1fr 1fr;gap:12px">
          <label class="field"><span>当前密码</span><input id="pw-current" type="password" autocomplete="current-password" /></label>
          <label class="field"><span>新密码</span><input id="pw-new" type="password" autocomplete="new-password" /></label>
          <label class="field"><span>确认新密码</span><input id="pw-confirm" type="password" autocomplete="new-password" /></label>
          <div style="grid-column:1/-1"><button class="btn btn-primary" type="submit">${icon('shield')}修改密码</button></div>
        </form>
        <p class="form-note" id="pw-env-note" hidden>密码由 PANEL_PASSWORD 环境变量控制，请在部署环境中修改。</p>
      </section>

      <section class="card">
        <div class="card-head"><h3>部署信息</h3></div>
        <dl class="kv" id="deploy-info"></dl>
        <div class="row wrap" style="margin-top:12px">
          <button class="btn btn-ghost btn-sm" id="copy-url">${icon('copy')}复制访问地址</button>
        </div>
        <p class="form-note" style="margin-top:12px">
          简幻欢（所有实例通用）：在控制台用积分开通一个端口后，把本面板进程绑定到该端口
          （<span class="mono">PORT=你的端口 node server/index.js</span>），并保持进程常驻。
          面板只需一个端口、一个进程，数据全部保存在本地 <span class="mono">data/</span> 目录。
        </p>
      </section>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  let settings = {};
  let detect = {};

  function fill() {
    for (const key of [
      'tmodDir',
      'worldsDir',
      'serverConfigFile',
      'serverLaunchCmd',
      'steamcmdPath',
      'steamUser',
      'workshopDownloadCmd',
      'steamApiKey',
      'steamAppId',
      'autoSyncMinutes',
      'syncPages',
    ]) {
      const el = $(key);
      if (el) el.value = settings[key] ?? '';
    }
    const tag = $('detect-tag');
    const ok = Boolean(settings.detected?.tmodDir);
    tag.textContent = ok ? '已检测到 tModLoader' : '未检测到 tModLoader';
    tag.className = `tag ${ok ? 'ok' : 'warn'}`;
    $('detect-info').innerHTML = `
      <dt>安装目录</dt><dd class="mono">${esc(settings.paths?.tmodDir || '未设置')}</dd>
      <dt>Mods 目录</dt><dd class="mono">${esc(settings.paths?.modsDir || '—')}</dd>
      <dt>Worlds 目录</dt><dd class="mono">${esc(settings.paths?.worldsDir || '—')}</dd>
      <dt>serverconfig</dt><dd class="mono">${esc(settings.paths?.serverConfigFile || '—')}</dd>
      <dt>自动检测启动</dt><dd class="mono">${settings.binary ? `${esc(settings.binary.command)} ${esc((settings.binary.baseArgs || []).join(' '))}` : '未找到可执行文件'}</dd>
      <dt>当前生效</dt><dd class="mono">${state.status?.server?.launchMode === 'custom' ? '自定义启动命令' : '自动检测'}</dd>`;
    $('pw-env-note').hidden = !settings.settings?.envPassword;

    $('deploy-info').innerHTML = `
      <dt>面板端口</dt><dd class="mono">${esc(settings.settings?.panelPort || state.status?.system?.port || '—')}</dd>
      <dt>访问地址</dt><dd class="mono">${esc(location.origin)}</dd>
      <dt>Node</dt><dd class="mono">${esc(state.status?.system?.node || '—')}</dd>
      <dt>平台</dt><dd class="mono">${esc(state.status?.system?.platform || '—')} / ${esc(state.status?.system?.arch || '—')}</dd>
      <dt>面板版本</dt><dd class="mono">${esc(state.status?.system?.panelVersion || '1.0.0')}</dd>
      <dt>数据目录</dt><dd class="mono">data/</dd>`;
  }

  async function loadSettings() {
    try {
      settings = await api.get('/api/settings');
      fill();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  async function save(patch, form) {
    const btn = form.querySelector('button[type="submit"]');
    if (btn) btn.disabled = true;
    try {
      const data = await api.put('/api/settings', patch);
      settings = { ...settings, ...data, settings: data.settings };
      await loadSettings();
      toast('已保存', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  $('path-form').addEventListener('submit', (event) => {
    event.preventDefault();
    save(
      {
        tmodDir: $('tmodDir').value.trim(),
        worldsDir: $('worldsDir').value.trim(),
        serverConfigFile: $('serverConfigFile').value.trim(),
        serverLaunchCmd: $('serverLaunchCmd').value.trim(),
      },
      event.target,
    );
  });

  $('redetect').addEventListener('click', async () => {
    await loadSettings();
    toast('已重新检测', 'ok');
  });

  $('auto-detect').addEventListener('click', async () => {
    const { openSetupWizard } = await import('./setup.js');
    openSetupWizard({ onDone: () => loadSettings() });
  });

  $('steam-form').addEventListener('submit', (event) => {
    event.preventDefault();
    const patch = {
      steamcmdPath: $('steamcmdPath').value.trim(),
      steamUser: $('steamUser').value.trim(),
      workshopDownloadCmd: $('workshopDownloadCmd').value.trim(),
      steamApiKey: $('steamApiKey').value.trim(),
      steamAppId: $('steamAppId').value.trim(),
    };
    const pass = $('steamPass').value;
    if (pass) patch.steamPass = pass;
    save(patch, event.target);
  });

  $('sync-form').addEventListener('submit', (event) => {
    event.preventDefault();
    save(
      {
        autoSyncMinutes: $('autoSyncMinutes').value.trim(),
        syncPages: $('syncPages').value.trim(),
      },
      event.target,
    );
  });

  $('sync-now').addEventListener('click', async () => {
    try {
      await api.post('/api/workshop/sync', { pages: Number($('syncPages').value) || 40 });
      toast('同步任务已启动，进度见仪表盘', 'ok');
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('pw-form').addEventListener('submit', async (event) => {
    event.preventDefault();
    if ($('pw-new').value !== $('pw-confirm').value) {
      toast('两次输入的新密码不一致', 'error');
      return;
    }
    try {
      await api.post('/api/password', { current: $('pw-current').value, next: $('pw-new').value });
      toast('密码已更新', 'ok');
      event.target.reset();
    } catch (err) {
      toast(err.message, 'error');
    }
  });

  $('copy-url').addEventListener('click', () => copyText(location.origin));

  loadSettings();

  return { destroy() {} };
}
