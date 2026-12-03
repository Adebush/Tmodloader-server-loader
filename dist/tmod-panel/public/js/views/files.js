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

export function render(root) {
  root.innerHTML = `
    <div class="files-layout">
      <div class="toolbar">
        <select id="root-select" style="max-width:240px"></select>
        <div class="crumbs grow" id="crumbs"></div>
        <button class="btn btn-sm btn-ghost" id="up-btn">${icon('arrowLeft')}上一级</button>
        <button class="btn btn-sm btn-ghost" id="mkdir-btn">${icon('plus')}新建文件夹</button>
        <button class="btn btn-sm btn-ghost" id="newfile-btn">${icon('file')}新建文件</button>
        <button class="btn btn-sm btn-primary" id="upload-btn">${icon('upload')}上传</button>
        <input type="file" id="upload-input" multiple hidden />
      </div>

      <div class="card" style="padding:0;overflow:hidden">
        <table class="file-table">
          <thead><tr><th>名称</th><th class="col-size" style="width:110px">大小</th><th class="col-time" style="width:150px">修改时间</th><th style="width:190px"></th></tr></thead>
          <tbody id="file-body"></tbody>
        </table>
      </div>
      <div id="files-empty" class="empty" hidden>
        <span class="ico">${icon('folder')}</span>
        <strong>这个目录是空的</strong>
        <p>上传文件或新建文件夹开始。</p>
      </div>
      <p class="form-note" id="files-note"></p>
    </div>`;

  const $ = (id) => root.querySelector(`#${id}`);
  let roots = [];
  let current = { root: 'mods', path: '.' };
  let items = [];
  let destroyed = false;

  function rootMeta(key) {
    return roots.find((r) => r.key === key);
  }

  async function loadRoots() {
    const data = await api.get('/api/files/roots');
    roots = data.roots || [];
    $('root-select').innerHTML = roots
      .map((r) => `<option value="${r.key}" ${r.exists ? '' : 'disabled'}>${esc(r.label)}${r.exists ? '' : '（不存在）'}</option>`)
      .join('');
    const preferred = roots.find((r) => r.key === current.root && r.exists) || roots.find((r) => r.exists) || roots[0];
    if (preferred) current.root = preferred.key;
    $('root-select').value = current.root;
  }

  function crumbs() {
    const parts = current.path === '.' || !current.path ? [] : current.path.split('/');
    const list = [`<button data-path=".">${esc(rootMeta(current.root)?.label || current.root)}</button>`];
    let acc = '';
    for (const part of parts) {
      acc = acc ? `${acc}/${part}` : part;
      list.push(`<span>${icon('chevronRight')}</span><button data-path="${esc(acc)}">${esc(part)}</button>`);
    }
    $('crumbs').innerHTML = list.join(' ');
  }

  function fileRow(item) {
    return `
      <tr data-path="${esc(item.path)}" data-dir="${item.isDir}">
        <td>
          <div class="file-name ${item.isDir ? 'is-dir' : ''}" data-open="${esc(item.path)}" data-dir="${item.isDir}">
            <span class="fi ${item.isDir ? 'dir' : ''}">${icon(item.isDir ? 'folder' : 'file')}</span>
            <span class="truncate">${esc(item.name)}</span>
          </div>
        </td>
        <td class="col-size muted">${item.isDir ? '—' : esc(item.sizeText)}</td>
        <td class="col-time muted">${timeAgo(item.modified)}</td>
        <td>
          <div class="file-actions">
            ${item.isDir ? '' : `<a class="btn btn-sm btn-ghost" href="${api.downloadUrl('/api/files/download', { root: current.root, path: item.path })}" title="下载">${icon('download')}</a>`}
            ${item.editable ? `<button class="btn btn-sm btn-ghost" data-edit="${esc(item.path)}" title="编辑">${icon('edit')}</button>` : ''}
            <button class="btn btn-sm btn-ghost" data-rename="${esc(item.path)}" title="重命名">${icon('tag')}</button>
            <button class="btn btn-sm btn-danger" data-del="${esc(item.path)}" title="删除">${icon('trash')}</button>
          </div>
        </td>
      </tr>`;
  }

  function renderList() {
    items = items.sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name) : a.isDir ? -1 : 1));
    $('file-body').innerHTML = items.map(fileRow).join('');
    $('files-empty').hidden = items.length > 0;
    const meta = rootMeta(current.root);
    $('files-note').textContent = meta ? `当前根目录：${meta.path}` : '';
  }

  async function load(path = current.path) {
    try {
      const data = await api.get('/api/files', { root: current.root, path });
      current.path = data.path;
      items = data.items || [];
      crumbs();
      renderList();
    } catch (err) {
      toast(err.message, 'error');
    }
  }

  function openEditor(path) {
    api
      .get('/api/files/read', { root: current.root, path })
      .then((data) => {
        const dialog = modal({
          title: `编辑 ${path}`,
          subtitle: `${fmtBytes(data.size)} · 保存后立即写入磁盘`,
          wide: true,
          body: `<textarea id="editor" class="editor-area" spellcheck="false">${esc(data.content)}</textarea>`,
          actions: [
            { label: '取消', className: 'btn-ghost' },
            {
              label: '保存',
              className: 'btn-primary',
              onClick: async ({ el }) => {
                try {
                  await api.put('/api/files/write', {
                    root: current.root,
                    path,
                    content: el.querySelector('#editor').value,
                  });
                  toast('已保存', 'ok');
                  load();
                } catch (err) {
                  toast(err.message, 'error');
                  return false;
                }
              },
            },
          ],
        });
        dialog.el.querySelector('#editor').addEventListener('keydown', (event) => {
          if ((event.ctrlKey || event.metaKey) && event.key === 's') {
            event.preventDefault();
            dialog.el.querySelector('.modal-actions .btn-primary')?.click();
          }
        });
      })
      .catch((err) => toast(err.message, 'error'));
  }

  $('root-select').addEventListener('change', (event) => {
    current = { root: event.target.value, path: '.' };
    crumbs();
    load('.');
  });

  $('crumbs').addEventListener('click', (event) => {
    const btn = event.target.closest('[data-path]');
    if (btn) load(btn.dataset.path);
  });

  $('up-btn').addEventListener('click', () => {
    if (current.path === '.' || !current.path) return;
    const parts = current.path.split('/').slice(0, -1);
    load(parts.length ? parts.join('/') : '.');
  });

  $('file-body').addEventListener('click', async (event) => {
    const rename = event.target.closest('[data-rename]');
    if (rename) {
      const oldPath = rename.dataset.rename;
      const base = oldPath.split('/').pop();
      const dialog = modal({
        title: '重命名',
        body: `<label class="field"><span>新名称或新路径</span><input id="rn" value="${esc(base)}" /></label>`,
        actions: [
          { label: '取消', className: 'btn-ghost' },
          {
            label: '保存',
            className: 'btn-primary',
            onClick: async ({ el }) => {
              const next = el.querySelector('#rn').value.trim();
              if (!next) return false;
              const dir = oldPath.includes('/') ? oldPath.slice(0, oldPath.lastIndexOf('/') + 1) : '';
              try {
                await api.post('/api/files/rename', { root: current.root, path: oldPath, newPath: dir + next });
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

    const del = event.target.closest('[data-del]');
    if (del) {
      const ok = await confirmDialog({
        title: '删除',
        message: `确定删除 ${del.dataset.del}？目录会连同内容一起删除。`,
        confirmText: '删除',
      });
      if (!ok) return;
      try {
        await api.post('/api/files/delete', { root: current.root, paths: [del.dataset.del] });
        toast('已删除', 'ok');
        load();
      } catch (err) {
        toast(err.message, 'error');
      }
      return;
    }

    const edit = event.target.closest('[data-edit]');
    if (edit) {
      openEditor(edit.dataset.edit);
      return;
    }

    const open = event.target.closest('[data-open]');
    if (open && open.dataset.dir === 'true') {
      load(open.dataset.open);
    }
  });

  $('mkdir-btn').addEventListener('click', () => {
    const dialog = modal({
      title: '新建文件夹',
      body: `<label class="field"><span>文件夹名称</span><input id="mk" placeholder="plugins" /></label>`,
      actions: [
        { label: '取消', className: 'btn-ghost' },
        {
          label: '创建',
          className: 'btn-primary',
          onClick: async ({ el }) => {
            const name = el.querySelector('#mk').value.trim();
            if (!name) return false;
            const prefix = current.path === '.' ? '' : `${current.path}/`;
            try {
              await api.post('/api/files/mkdir', { root: current.root, path: prefix + name });
              toast('已创建', 'ok');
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
  });

  $('newfile-btn').addEventListener('click', () => {
    const dialog = modal({
      title: '新建文件',
      body: `<label class="field"><span>文件名</span><input id="nf" placeholder="notes.txt" /></label>`,
      actions: [
        { label: '取消', className: 'btn-ghost' },
        {
          label: '创建',
          className: 'btn-primary',
          onClick: async ({ el }) => {
            const name = el.querySelector('#nf').value.trim();
            if (!name) return false;
            const prefix = current.path === '.' ? '' : `${current.path}/`;
            try {
              await api.put('/api/files/write', { root: current.root, path: prefix + name, content: '' });
              toast('已创建', 'ok');
              load();
              openEditor(prefix + name);
            } catch (err) {
              toast(err.message, 'error');
              return false;
            }
          },
        },
      ],
    });
    void dialog;
  });

  $('upload-btn').addEventListener('click', () => $('upload-input').click());
  $('upload-input').addEventListener('change', async (event) => {
    const files = event.target.files;
    if (!files?.length) return;
    const form = new FormData();
    for (const file of files) form.append('files', file);
    form.append('root', current.root);
    form.append('path', current.path);
    $('upload-btn').disabled = true;
    $('upload-btn').innerHTML = `${icon('clock')}上传中`;
    try {
      const data = await api.upload('/api/files/upload', form);
      toast(`已上传 ${data.files.length} 个文件`, 'ok');
      load();
    } catch (err) {
      toast(err.message, 'error');
    } finally {
      $('upload-btn').disabled = false;
      $('upload-btn').innerHTML = `${icon('upload')}上传`;
      event.target.value = '';
    }
  });

  loadRoots()
    .then(() => load('.'))
    .catch((err) => toast(err.message, 'error'));

  return {
    destroy() {
      destroyed = true;
    },
  };
}
