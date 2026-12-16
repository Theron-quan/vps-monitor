window.TransferTab = (() => {
  let containerEl = null;
  let currentHost = null;
  let selectedUploadPath = '';
  let selectedDownloadDir = '';
  let uploadRemotePath = '/tmp/';
  let downloadRemotePath = '';
  let isBusy = false;
  const history = [];

  // Remote File Browser modal state
  const browser = {
    open: false,
    mode: 'download', // 'download' (file or folder) | 'upload' (folder)
    currentPath: '~',
    entries: [],
    selectedEntry: null,
    loading: false,
    error: '',
  };

  function init(el) {
    containerEl = el;
    render();
  }

  function setHost(host) {
    currentHost = host;
    browser.open = false;
    render();
  }

  function onActivate() {
    render();
  }

  function onDeactivate() {}

  function pushLog(entry) {
    history.unshift(entry);
    if (history.length > 20) history.pop();
    renderLog();
  }

  function renderLog() {
    const logEl = containerEl && containerEl.querySelector('#transfer-log');
    if (!logEl) return;

    const { escapeHtml } = window.VpsUtils;
    if (history.length === 0) {
      logEl.innerHTML = `<div style="color: var(--text-muted); font-size: 12px;">暂无传输记录</div>`;
      return;
    }

    logEl.innerHTML = history
      .map((item) => {
        const statusText =
          item.status === 'running'
            ? '传输中...'
            : item.status === 'success'
            ? `成功 (${(item.durationMs / 1000).toFixed(1)}s)`
            : '失败';
        return `
          <div class="log-item ${item.status}">
            <div class="log-main">
              <div class="log-path">[${escapeHtml(item.direction)}] ${escapeHtml(item.summary)}</div>
              <div class="log-detail">${escapeHtml(item.detail)}</div>
            </div>
            <span class="log-status ${item.status}">${escapeHtml(statusText)}</span>
          </div>
        `;
      })
      .join('');
  }

  async function handleUpload() {
    if (!currentHost || isBusy) return;
    const remoteInput = containerEl.querySelector('#upload-remote-path');
    uploadRemotePath = (remoteInput && remoteInput.value.trim()) || '~';

    if (!selectedUploadPath) {
      pushLog({
        direction: '上传',
        summary: '未选择本地文件',
        detail: '请先点击选择或拖拽一个本地文件/文件夹。',
        status: 'error',
        durationMs: 0,
      });
      return;
    }

    const record = {
      direction: '上传',
      summary: `${selectedUploadPath} → ${currentHost.alias}:${uploadRemotePath}`,
      detail: '正在调用 /usr/bin/scp 传输...',
      status: 'running',
      durationMs: 0,
    };
    isBusy = true;
    pushLog(record);
    updateButtons();

    const res = await window.vpsApi.uploadFile({
      hostId: currentHost.id,
      localPath: selectedUploadPath,
      remotePath: uploadRemotePath,
    });

    isBusy = false;
    record.durationMs = res.durationMs || 0;
    if (res.ok) {
      record.status = 'success';
      record.detail = '文件已成功上传到远程服务器。';
    } else {
      record.status = 'error';
      record.detail = res.error || 'SCP 上传失败';
    }
    updateButtons();
    renderLog();
  }

  async function handleDownload() {
    if (!currentHost || isBusy) return;
    const remoteInput = containerEl.querySelector('#download-remote-path');
    downloadRemotePath = remoteInput ? remoteInput.value.trim() : '';

    if (!downloadRemotePath) {
      pushLog({
        direction: '下载',
        summary: '未填写远程路径',
        detail: '请点击「浏览远程」或输入远程服务器上的文件/目录路径。',
        status: 'error',
        durationMs: 0,
      });
      return;
    }
    if (!selectedDownloadDir) {
      pushLog({
        direction: '下载',
        summary: '未选择本地目录',
        detail: '请先选择本地保存目录。',
        status: 'error',
        durationMs: 0,
      });
      return;
    }

    const record = {
      direction: '下载',
      summary: `${currentHost.alias}:${downloadRemotePath} → ${selectedDownloadDir}`,
      detail: '正在调用 /usr/bin/scp 传输...',
      status: 'running',
      durationMs: 0,
    };
    isBusy = true;
    pushLog(record);
    updateButtons();

    const res = await window.vpsApi.downloadFile({
      hostId: currentHost.id,
      remotePath: downloadRemotePath,
      localDir: selectedDownloadDir,
    });

    isBusy = false;
    record.durationMs = res.durationMs || 0;
    if (res.ok) {
      record.status = 'success';
      record.detail = `已保存到本地目录：${selectedDownloadDir}`;
    } else {
      record.status = 'error';
      record.detail = res.error || 'SCP 下载失败';
    }
    updateButtons();
    renderLog();
  }

  function updateButtons() {
    const upBtn = containerEl && containerEl.querySelector('#btn-start-upload');
    const downBtn = containerEl && containerEl.querySelector('#btn-start-download');
    if (upBtn) upBtn.disabled = isBusy;
    if (downBtn) downBtn.disabled = isBusy;
  }

  /* ==================== Remote File Browser ==================== */
  function getParentPath(p) {
    if (!p || p === '/') return '/';
    const trimmed = p.replace(/\/+$/, '');
    const idx = trimmed.lastIndexOf('/');
    if (idx <= 0) return '/';
    return trimmed.slice(0, idx);
  }

  async function loadRemoteBrowserDir(targetPath) {
    if (!currentHost) return;
    browser.loading = true;
    browser.error = '';
    browser.selectedEntry = null;
    renderRemoteBrowser();

    const res = await window.vpsApi.listRemoteDir({
      hostId: currentHost.id,
      remotePath: targetPath || '~',
    });

    browser.loading = false;
    if (res && res.ok) {
      browser.currentPath = res.currentPath || targetPath;
      browser.entries = res.entries || [];
    } else {
      browser.error = (res && res.error) || '读取远程目录失败';
      browser.entries = [];
    }
    renderRemoteBrowser();
  }

  function openRemoteBrowser(mode) {
    if (!currentHost) return;
    browser.open = true;
    browser.mode = mode;

    const seedPath =
      mode === 'upload'
        ? (containerEl.querySelector('#upload-remote-path')?.value || '/tmp').trim()
        : (containerEl.querySelector('#download-remote-path')?.value || '~').trim();

    loadRemoteBrowserDir(seedPath || '~');
  }

  function closeRemoteBrowser() {
    browser.open = false;
    renderRemoteBrowser();
  }

  function applyRemoteBrowserSelection(useCurrentDir = false) {
    let chosen = browser.currentPath;
    if (!useCurrentDir && browser.selectedEntry) {
      chosen = browser.selectedEntry.fullPath;
    }

    if (browser.mode === 'upload') {
      // Ensure upload target is a directory path ending with /
      if (!useCurrentDir && browser.selectedEntry && !browser.selectedEntry.isDir) {
        chosen = browser.currentPath;
      }
      uploadRemotePath = chosen.endsWith('/') ? chosen : `${chosen}/`;
      const input = containerEl.querySelector('#upload-remote-path');
      if (input) input.value = uploadRemotePath;
    } else {
      downloadRemotePath = chosen;
      const input = containerEl.querySelector('#download-remote-path');
      if (input) input.value = downloadRemotePath;
    }

    closeRemoteBrowser();
  }

  function renderRemoteBrowser() {
    const backdrop = containerEl && containerEl.querySelector('#remote-browser-backdrop');
    if (!backdrop) return;

    backdrop.classList.toggle('hidden', !browser.open);
    if (!browser.open) return;

    const { escapeHtml, formatBytes } = window.VpsUtils;
    const titleEl = backdrop.querySelector('#remote-browser-title');
    const pathInput = backdrop.querySelector('#remote-browser-path');
    const listBox = backdrop.querySelector('#remote-browser-list');
    const previewEl = backdrop.querySelector('#remote-selected-preview');
    const confirmBtn = backdrop.querySelector('#btn-remote-confirm');

    titleEl.textContent =
      browser.mode === 'upload'
        ? `浏览远程目录（选择上传目标）— ${currentHost.alias}`
        : `浏览远程文件或目录（选择下载目标）— ${currentHost.alias}`;

    pathInput.value = browser.currentPath;

    if (browser.loading) {
      listBox.innerHTML = `<div class="remote-list-placeholder">正在通过 /usr/bin/ssh 读取远程目录...</div>`;
    } else if (browser.error) {
      listBox.innerHTML = `<div class="remote-list-placeholder" style="color: #fca5a5;">${escapeHtml(browser.error)}</div>`;
    } else if (browser.entries.length === 0) {
      listBox.innerHTML = `<div class="remote-list-placeholder">该目录为空</div>`;
    } else {
      listBox.innerHTML = browser.entries
        .map((entry, idx) => {
          const isSelected = browser.selectedEntry && browser.selectedEntry.fullPath === entry.fullPath;
          const icon = entry.isDir ? '📁' : '📄';
          const sizeLabel = entry.isDir ? '目录' : formatBytes(entry.size);
          return `
            <div class="remote-row ${isSelected ? 'selected' : ''}" data-idx="${idx}">
              <div class="remote-row-left">
                <span>${icon}</span>
                <span class="remote-row-name">${escapeHtml(entry.name)}</span>
              </div>
              <span class="remote-row-size">${escapeHtml(sizeLabel)}</span>
            </div>
          `;
        })
        .join('');

      for (const row of listBox.querySelectorAll('.remote-row')) {
        const entry = browser.entries[Number(row.dataset.idx)];
        row.addEventListener('click', () => {
          browser.selectedEntry = entry;
          renderRemoteBrowser();
        });
        row.addEventListener('dblclick', () => {
          if (entry.isDir) {
            loadRemoteBrowserDir(entry.fullPath);
          } else if (browser.mode === 'download') {
            browser.selectedEntry = entry;
            applyRemoteBrowserSelection(false);
          }
        });
      }
    }

    if (browser.selectedEntry) {
      previewEl.textContent = `已选：${browser.selectedEntry.fullPath}`;
      confirmBtn.textContent = browser.mode === 'upload' && !browser.selectedEntry.isDir
        ? '选择当前目录'
        : '确认选择';
    } else {
      previewEl.textContent = `当前目录：${browser.currentPath}`;
      confirmBtn.textContent = '选择当前目录';
    }
  }

  function render() {
    if (!containerEl) return;
    const { escapeHtml } = window.VpsUtils;
    const hostLabel = currentHost ? currentHost.alias : '-';

    const existingUp = containerEl.querySelector('#upload-remote-path');
    const existingDown = containerEl.querySelector('#download-remote-path');
    if (existingUp) uploadRemotePath = existingUp.value;
    if (existingDown) downloadRemotePath = existingDown.value;

    containerEl.innerHTML = `
      <div class="transfer-wrap">
        <div class="transfer-grid">
          <!-- Upload Card -->
          <div class="card">
            <div class="card-header">
              <span class="card-title">上传到 ${escapeHtml(hostLabel)}</span>
              <span class="badge-muted">/usr/bin/scp</span>
            </div>

            <div id="upload-drop-zone" class="drop-zone">
              <div>点击选择本地文件 / 文件夹，或直接拖拽到此处</div>
              <div id="upload-local-path" class="drop-zone-path">${
                selectedUploadPath ? escapeHtml(selectedUploadPath) : '尚未选择本地文件'
              }</div>
            </div>

            <div class="form-group">
              <label class="form-label" for="upload-remote-path">远程目标目录</label>
              <div class="input-row">
                <input
                  id="upload-remote-path"
                  class="text-input"
                  type="text"
                  value="${escapeHtml(uploadRemotePath)}"
                  placeholder="例如 /tmp/ 或 ~/app/"
                />
                <button id="btn-browse-upload-remote" class="btn-secondary">浏览远程</button>
              </div>
            </div>

            <button id="btn-start-upload" class="btn-primary" ${isBusy ? 'disabled' : ''}>
              开始上传
            </button>
          </div>

          <!-- Download Card -->
          <div class="card">
            <div class="card-header">
              <span class="card-title">从 ${escapeHtml(hostLabel)} 下载</span>
              <span class="badge-muted">/usr/bin/scp</span>
            </div>

            <div class="form-group">
              <label class="form-label" for="download-remote-path">远程文件或目录路径</label>
              <div class="input-row">
                <input
                  id="download-remote-path"
                  class="text-input"
                  type="text"
                  value="${escapeHtml(downloadRemotePath)}"
                  placeholder="点击右侧浏览远程，或手动输入路径"
                />
                <button id="btn-browse-download-remote" class="btn-secondary">浏览远程</button>
              </div>
            </div>

            <div class="form-group">
              <label class="form-label">本地保存目录</label>
              <div class="input-row">
                <input
                  id="download-local-dir"
                  class="text-input"
                  type="text"
                  readonly
                  value="${escapeHtml(selectedDownloadDir)}"
                  placeholder="点击右侧选择保存目录"
                />
                <button id="btn-pick-download-dir" class="btn-secondary">选择目录</button>
              </div>
            </div>

            <button id="btn-start-download" class="btn-primary" ${isBusy ? 'disabled' : ''}>
              开始下载
            </button>
          </div>
        </div>

        <div class="card">
          <div class="card-header">
            <span class="card-title">传输记录</span>
          </div>
          <div id="transfer-log" class="transfer-log"></div>
        </div>
      </div>

      <!-- Remote File Browser Modal -->
      <div id="remote-browser-backdrop" class="modal-backdrop hidden" role="dialog" aria-modal="true">
        <div class="modal-card modal-card-wide">
          <div class="modal-header">
            <h3 id="remote-browser-title">浏览远程文件</h3>
            <button id="btn-remote-close" class="btn-icon" aria-label="关闭">✕</button>
          </div>

          <div class="modal-body">
            <div class="remote-shortcuts">
              <button type="button" class="shortcut-pill" data-jump="~">~ 主目录</button>
              <button type="button" class="shortcut-pill" data-jump="/">/ 根目录</button>
              <button type="button" class="shortcut-pill" data-jump="/tmp">/tmp</button>
              <button type="button" class="shortcut-pill" data-jump="/var/log">/var/log</button>
              <button type="button" class="shortcut-pill" data-jump="/etc">/etc</button>
            </div>

            <div class="remote-nav-bar">
              <button type="button" id="btn-remote-up" class="btn-secondary">↑ 上一级</button>
              <input id="remote-browser-path" class="text-input" type="text" placeholder="/tmp" />
              <button type="button" id="btn-remote-go" class="btn-secondary">进入</button>
            </div>

            <div id="remote-browser-list" class="remote-list-box"></div>

            <div class="remote-browser-footer">
              <span id="remote-selected-preview" class="remote-selected-preview"></span>
              <div style="display: flex; gap: 8px; flex-shrink: 0;">
                <button type="button" id="btn-remote-cancel" class="btn-secondary">取消</button>
                <button type="button" id="btn-remote-confirm" class="btn-primary">确认选择</button>
              </div>
            </div>
          </div>
        </div>
      </div>
    `;

    // Upload drop zone
    const dropZone = containerEl.querySelector('#upload-drop-zone');
    dropZone.addEventListener('click', async () => {
      const res = await window.vpsApi.pickUploadFile();
      if (res && !res.canceled && res.path) {
        selectedUploadPath = res.path;
        containerEl.querySelector('#upload-local-path').textContent = selectedUploadPath;
      }
    });
    dropZone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropZone.classList.add('dragover');
    });
    dropZone.addEventListener('dragleave', () => {
      dropZone.classList.remove('dragover');
    });
    dropZone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropZone.classList.remove('dragover');
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (file) {
        const filePath = window.vpsApi.getPathForFile(file);
        if (filePath) {
          selectedUploadPath = filePath;
          containerEl.querySelector('#upload-local-path').textContent = selectedUploadPath;
        }
      }
    });

    // Local download folder picker
    containerEl.querySelector('#btn-pick-download-dir').addEventListener('click', async () => {
      const res = await window.vpsApi.pickDownloadFolder();
      if (res && !res.canceled && res.path) {
        selectedDownloadDir = res.path;
        containerEl.querySelector('#download-local-dir').value = selectedDownloadDir;
      }
    });

    // Remote browser triggers
    containerEl
      .querySelector('#btn-browse-upload-remote')
      .addEventListener('click', () => openRemoteBrowser('upload'));
    containerEl
      .querySelector('#btn-browse-download-remote')
      .addEventListener('click', () => openRemoteBrowser('download'));

    // Remote browser modal events
    const backdrop = containerEl.querySelector('#remote-browser-backdrop');
    backdrop.addEventListener('click', (e) => {
      if (e.target === backdrop) closeRemoteBrowser();
    });
    backdrop.querySelector('#btn-remote-close').addEventListener('click', closeRemoteBrowser);
    backdrop.querySelector('#btn-remote-cancel').addEventListener('click', closeRemoteBrowser);
    backdrop.querySelector('#btn-remote-up').addEventListener('click', () => {
      loadRemoteBrowserDir(getParentPath(browser.currentPath));
    });
    backdrop.querySelector('#btn-remote-go').addEventListener('click', () => {
      const val = backdrop.querySelector('#remote-browser-path').value.trim();
      loadRemoteBrowserDir(val || '~');
    });
    backdrop.querySelector('#remote-browser-path').addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        loadRemoteBrowserDir(e.target.value.trim() || '~');
      }
    });
    for (const pill of backdrop.querySelectorAll('.shortcut-pill')) {
      pill.addEventListener('click', () => loadRemoteBrowserDir(pill.dataset.jump));
    }
    backdrop.querySelector('#btn-remote-confirm').addEventListener('click', () => {
      applyRemoteBrowserSelection(!browser.selectedEntry);
    });

    containerEl.querySelector('#btn-start-upload').addEventListener('click', handleUpload);
    containerEl.querySelector('#btn-start-download').addEventListener('click', handleDownload);

    renderLog();
    renderRemoteBrowser();
  }

  return {
    id: 'transfer',
    label: '文件传输',
    init,
    setHost,
    onActivate,
    onDeactivate,
  };
})();
