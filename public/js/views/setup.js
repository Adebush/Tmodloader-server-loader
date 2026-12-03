import { api } from '../api.js';
import { esc, icon, modal, toast } from '../ui.js';

/**
 * First-run helper: scan the machine for tModLoader installations and apply one.
 * Hosting panels (Jianhuanhuan etc.) usually only expose /root to their file
 * manager, so asking a non-expert to type the server path is a dead end.
 */
export function openSetupWizard({ onDone = null, firstRun = false } = {}) {
  let chosen = '';
  let scanning = false;

  const body = `
    <div class="setup-hero">
      <div class="setup-ico">${icon('search')}</div>
      <div class="grow">
        <strong>自动扫描服务器目录</strong>
        <p class="muted small">面板会在本机寻找 <span class="mono">tModLoader.dll</span> / <span class="mono">tModLoaderServer</span>，通常几秒完成。</p>
      </div>
      <button class="btn btn-ghost btn-sm" id="setup-rescan">${icon('refresh')}重新扫描</button>
    </div>

    <div id="setup-scan-state" class="setup-state">
      <span class="spinner"></span> 正在扫描常见目录（/root、/home、/opt、/srv、/mnt…）
    </div>
    <div id="setup-scan-list" class="scan-list"></div>

    <label class="field">
      <span>或手动填写路径</span>
      <input id="setup-manual" placeholder="/root/tmodloader" autocomplete="off" spellcheck="false" />
      <span class="hint">路径需要包含 tModLoader.dll 或 tModLoaderServer。</span>
    </label>

    <p class="form-note">
      如果扫描不到：确认服务器已经解压过 tModLoader；也可以先用面板管理文件，稍后在「设置」里再配置。
    </p>`;

  const dialog = modal({
    title: firstRun ? '先找到你的 tModLoader 服务器' : '自动检测 tModLoader',
    subtitle: firstRun ? '不用知道目录在哪，面板自己找' : '重新扫描本机安装位置',
    body,
    wide: true,
    actions: [
      {
        label: firstRun ? '稍后设置' : '取消',
        className: 'btn-ghost',
        onClick: () => {
          sessionStorage.setItem('tml-setup-dismissed', '1');
        },
      },
      {
        label: '保存并使用',
        className: 'btn-primary',
        onClick: async ({ el }) => {
          const manual = el.querySelector('#setup-manual').value.trim();
          const target = manual || chosen;
          if (!target) {
            toast('请选择一个扫描结果，或手动填写路径', 'error');
            return false;
          }
          const btn = el.querySelector('.modal-actions .btn-primary');
          btn.disabled = true;
          btn.textContent = '验证中…';
          try {
            const data = await api.post('/api/setup/apply', { path: target });
            toast(`已启用 ${data.detected.path}`, 'ok');
            dialog.close();
            if (onDone) onDone(data);
          } catch (err) {
            toast(err.message, 'error');
            btn.disabled = false;
            btn.textContent = '保存并使用';
            return false;
          }
          return true;
        },
      },
    ],
  });

  const el = dialog.el;
  const state = el.querySelector('#setup-scan-state');
  const list = el.querySelector('#setup-scan-list');
  const manual = el.querySelector('#setup-manual');

  function select(path) {
    chosen = path;
    list.querySelectorAll('.scan-item').forEach((item) => {
      const input = item.querySelector('input');
      const active = input.value === path;
      input.checked = active;
      item.classList.toggle('selected', active);
    });
    if (path) manual.value = '';
  }

  function renderCandidates(candidates) {
    if (!candidates.length) {
      list.innerHTML = '';
      state.innerHTML = `
        <span class="tag warn">未找到</span>
        <span class="small">没有在本机找到 tModLoader。可以在下方手动填写路径，或稍后再配置。</span>`;
      return;
    }
    state.innerHTML = `<span class="tag ok">找到 ${candidates.length} 个候选</span>
      <span class="small muted">选择包含服务器程序的目录（推荐优先）</span>`;
    list.innerHTML = candidates
      .map(
        (c, index) => `
      <label class="scan-item ${index === 0 ? 'selected' : ''}" data-path="${esc(c.path)}">
        <input type="radio" name="setup-path" value="${esc(c.path)}" ${index === 0 ? 'checked' : ''} />
        <div class="grow">
          <div class="scan-path">${esc(c.path)}</div>
          <div class="muted small">
            ${esc(c.label)}
            ${c.hasMods ? ` · Mods ${c.modCount}` : ''}
            ${c.hasWorlds ? ` · Worlds ${c.worldCount}` : ''}
            ${c.writable ? '' : ' · 只读'}
          </div>
        </div>
        ${c.suggest === 'recommended' ? '<span class="tag ok">推荐</span>' : '<span class="tag">可用</span>'}
      </label>`,
      )
      .join('');
    chosen = candidates[0].path;
    list.querySelectorAll('.scan-item').forEach((item) => {
      item.addEventListener('click', () => select(item.dataset.path));
    });
  }

  async function runScan(force = false) {
    if (scanning) return;
    scanning = true;
    state.innerHTML = `<span class="spinner"></span> 正在扫描常见目录（/root、/home、/opt、/srv、/mnt…）`;
    list.innerHTML = '';
    try {
      const data = await api.get('/api/setup/scan', force ? { force: 1 } : {});
      renderCandidates(data.candidates || []);
    } catch (err) {
      state.innerHTML = `<span class="tag danger">扫描失败</span> <span class="small">${esc(err.message)}</span>`;
    } finally {
      scanning = false;
    }
  }

  el.querySelector('#setup-rescan').addEventListener('click', () => runScan(true));
  manual.addEventListener('input', () => {
    const value = manual.value.trim();
    if (!value) return;
    chosen = '';
    list.querySelectorAll('.scan-item').forEach((item) => {
      item.classList.remove('selected');
      item.querySelector('input').checked = false;
    });
  });

  runScan(true);
  return dialog;
}
