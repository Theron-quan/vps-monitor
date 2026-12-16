(() => {
  const { escapeHtml } = window.VpsUtils;

  const TABS = [
    { module: window.MonitorTab, paneId: 'pane-monitor' },
    { module: window.TerminalTab, paneId: 'pane-terminal' },
    { module: window.TransferTab, paneId: 'pane-transfer' },
  ];

  const state = {
    hosts: [],
    selectedId: null,
    activeTabId: 'monitor',
    hostStatuses: new Map(),
    modalAuthType: 'password',
    modalImportKeyPath: '',
  };

  const dom = {
    hostList: document.getElementById('host-list'),
    hostCount: document.getElementById('host-count'),
    btnAddHost: document.getElementById('btn-add-host'),
    btnEmptyAddHost: document.getElementById('btn-empty-add-host'),
    btnRefreshConfig: document.getElementById('btn-refresh-config'),
    activeHostDot: document.getElementById('active-host-dot'),
    activeHostName: document.getElementById('active-host-name'),
    activeHostMeta: document.getElementById('active-host-meta'),
    tabBar: document.getElementById('tab-bar'),
    emptyState: document.getElementById('empty-state'),

    // Modal
    modalBackdrop: document.getElementById('host-modal-backdrop'),
    modalTitle: document.getElementById('modal-title'),
    btnModalClose: document.getElementById('btn-modal-close'),
    btnModalCancel: document.getElementById('btn-modal-cancel'),
    hostForm: document.getElementById('host-form'),
    fieldHostId: document.getElementById('field-host-id'),
    fieldAlias: document.getElementById('field-alias'),
    fieldHostname: document.getElementById('field-hostname'),
    fieldPort: document.getElementById('field-port'),
    fieldUser: document.getElementById('field-user'),
    fieldPassword: document.getElementById('field-password'),
    btnTogglePass: document.getElementById('btn-toggle-pass'),
    fieldKeyDisplay: document.getElementById('field-key-display'),
    btnPickKey: document.getElementById('btn-pick-key'),
    authPasswordGroup: document.getElementById('auth-password-group'),
    authKeyGroup: document.getElementById('auth-key-group'),
    modalError: document.getElementById('modal-error'),
  };

  function getSelectedHost() {
    return state.hosts.find((h) => h.id === state.selectedId) || null;
  }

  function updateHostStatus(hostId, { online, latencyMs }) {
    state.hostStatuses.set(hostId, {
      status: online ? 'online' : 'offline',
      latencyMs: online ? latencyMs : null,
    });
    renderHostList();
    renderTopbar();
  }

  function initTabs() {
    dom.tabBar.innerHTML = '';

    for (const tab of TABS) {
      const paneEl = document.getElementById(tab.paneId);
      tab.paneEl = paneEl;
      tab.module.init(paneEl, {
        onHostStatus: updateHostStatus,
      });

      const btn = document.createElement('button');
      btn.className = 'tab-btn';
      btn.dataset.tabId = tab.module.id;
      btn.textContent = tab.module.label;
      btn.addEventListener('click', () => switchTab(tab.module.id));
      dom.tabBar.appendChild(btn);
    }

    updateTabVisibility();
  }

  function switchTab(tabId) {
    if (state.activeTabId === tabId) return;

    const prev = TABS.find((t) => t.module.id === state.activeTabId);
    if (prev) prev.module.onDeactivate();

    state.activeTabId = tabId;
    updateTabVisibility();

    const next = TABS.find((t) => t.module.id === state.activeTabId);
    if (next && getSelectedHost()) {
      next.module.onActivate();
    }
  }

  function updateTabVisibility() {
    const hasHost = Boolean(getSelectedHost());
    dom.emptyState.classList.toggle('hidden', hasHost);

    for (const btn of dom.tabBar.querySelectorAll('.tab-btn')) {
      btn.classList.toggle('active', btn.dataset.tabId === state.activeTabId);
    }

    for (const tab of TABS) {
      const visible = hasHost && tab.module.id === state.activeTabId;
      tab.paneEl.classList.toggle('hidden', !visible);
    }
  }

  function renderTopbar() {
    const host = getSelectedHost();
    if (!host) {
      dom.activeHostDot.className = 'status-dot';
      dom.activeHostName.textContent = '未选择主机';
      dom.activeHostMeta.textContent = '请从左侧选择或添加一台 VPS';
      return;
    }

    const st = state.hostStatuses.get(host.id);
    dom.activeHostDot.className = `status-dot ${(st && st.status) || ''}`;
    dom.activeHostName.textContent = host.alias;
    const portPart = host.port && host.port !== '22' ? `:${host.port}` : '';
    const latencyPart = st && st.status === 'online' && st.latencyMs ? ` · ${st.latencyMs} ms` : '';
    dom.activeHostMeta.textContent = `${host.user}@${host.hostName}${portPart}${latencyPart}`;
  }

  function getAuthTagLabel(host) {
    if (host.source === 'ssh_config') return 'config';
    return host.authType === 'key' ? '私钥' : '密码';
  }

  function renderHostList() {
    dom.hostCount.textContent = String(state.hosts.length);

    if (state.hosts.length === 0) {
      dom.hostList.innerHTML = `
        <div class="sidebar-empty">
          还没有主机。<br /><br />
          点击上方 <strong>+ 添加</strong> 按钮，输入 IP、用户名与密码（或导入私钥）即可连接。
        </div>
      `;
      return;
    }

    dom.hostList.innerHTML = state.hosts
      .map((host) => {
        const st = state.hostStatuses.get(host.id) || { status: 'checking', latencyMs: null };
        const isActive = host.id === state.selectedId;
        const isManual = host.source === 'manual';

        let latencyHtml = `<span class="host-latency ${isManual ? 'has-actions' : ''}">检测中</span>`;
        if (st.status === 'online') {
          latencyHtml = `<span class="host-latency ${isManual ? 'has-actions' : ''}">${st.latencyMs} ms</span>`;
        } else if (st.status === 'offline') {
          latencyHtml = `<span class="host-latency offline ${isManual ? 'has-actions' : ''}">离线</span>`;
        }

        const actionsHtml = isManual
          ? `
            <div class="host-row-actions">
              <button class="mini-btn" data-action="edit" data-id="${escapeHtml(host.id)}">编辑</button>
              <button class="mini-btn danger" data-action="delete" data-id="${escapeHtml(host.id)}">删除</button>
            </div>
          `
          : '';

        return `
          <div class="host-item ${isActive ? 'active' : ''}" data-id="${escapeHtml(host.id)}">
            <div class="host-item-left">
              <span class="status-dot ${st.status}"></span>
              <div class="host-text">
                <div class="host-alias-row">
                  <span class="host-alias">${escapeHtml(host.alias)}</span>
                  <span class="auth-tag">${escapeHtml(getAuthTagLabel(host))}</span>
                </div>
                <div class="host-sub">${escapeHtml(host.user)}@${escapeHtml(host.hostName)}</div>
              </div>
            </div>
            <div class="host-item-right">
              ${latencyHtml}
              ${actionsHtml}
            </div>
          </div>
        `;
      })
      .join('');

    for (const item of dom.hostList.querySelectorAll('.host-item')) {
      item.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('button[data-action]');
        if (actionBtn) {
          e.stopPropagation();
          const id = actionBtn.dataset.id;
          const action = actionBtn.dataset.action;
          const targetHost = state.hosts.find((h) => h.id === id);
          if (action === 'edit' && targetHost) {
            openHostModal(targetHost);
          } else if (action === 'delete' && targetHost) {
            handleDeleteHost(targetHost);
          }
          return;
        }
        selectHost(item.dataset.id);
      });
    }
  }

  function selectHost(hostId) {
    state.selectedId = hostId;
    const host = getSelectedHost();

    renderHostList();
    renderTopbar();
    updateTabVisibility();

    for (const tab of TABS) {
      tab.module.setHost(host);
    }

    const activeTab = TABS.find((t) => t.module.id === state.activeTabId);
    if (activeTab && host) {
      activeTab.module.onActivate();
    }
  }

  async function pingAllHosts(hosts) {
    const queue = [...hosts];
    const workers = Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (queue.length > 0) {
        const host = queue.shift();
        if (!host) break;
        const res = await window.vpsApi.pingHost(host.id);
        updateHostStatus(host.id, {
          online: !!res.online,
          latencyMs: res.latencyMs,
        });
      }
    });
    await Promise.all(workers);
  }

  async function loadConfig(preferredSelectId = null) {
    const res = await window.vpsApi.listHosts();
    state.hosts = res.hosts || [];

    state.hostStatuses.clear();
    for (const host of state.hosts) {
      state.hostStatuses.set(host.id, { status: 'checking', latencyMs: null });
    }

    if (preferredSelectId && state.hosts.some((h) => h.id === preferredSelectId)) {
      state.selectedId = preferredSelectId;
    } else if (!state.hosts.some((h) => h.id === state.selectedId)) {
      state.selectedId = state.hosts.length > 0 ? state.hosts[0].id : null;
    }

    renderHostList();
    renderTopbar();
    updateTabVisibility();

    const selected = getSelectedHost();
    for (const tab of TABS) {
      tab.module.setHost(selected);
    }
    if (selected) {
      const activeTab = TABS.find((t) => t.module.id === state.activeTabId);
      if (activeTab) activeTab.module.onActivate();
    }

    if (state.hosts.length > 0) {
      pingAllHosts(state.hosts);
    }
  }

  /* ==================== Add / Edit Host Modal ==================== */
  function setModalAuthType(authType) {
    state.modalAuthType = authType === 'key' ? 'key' : 'password';
    for (const btn of dom.hostForm.querySelectorAll('.seg-btn')) {
      btn.classList.toggle('active', btn.dataset.auth === state.modalAuthType);
    }
    dom.authPasswordGroup.classList.toggle('hidden', state.modalAuthType !== 'password');
    dom.authKeyGroup.classList.toggle('hidden', state.modalAuthType !== 'key');
  }

  function showModalError(msg) {
    if (!msg) {
      dom.modalError.classList.add('hidden');
      dom.modalError.textContent = '';
    } else {
      dom.modalError.classList.remove('hidden');
      dom.modalError.textContent = msg;
    }
  }

  function openHostModal(editHost = null) {
    showModalError('');
    state.modalImportKeyPath = '';
    dom.fieldPassword.type = 'password';
    dom.btnTogglePass.textContent = '显示';

    if (editHost) {
      dom.modalTitle.textContent = '编辑主机';
      dom.fieldHostId.value = editHost.id;
      dom.fieldAlias.value = editHost.alias || '';
      dom.fieldHostname.value = editHost.hostName || '';
      dom.fieldPort.value = editHost.port || '22';
      dom.fieldUser.value = editHost.user || 'root';
      dom.fieldPassword.value = '';
      dom.fieldPassword.placeholder = editHost.hasPassword
        ? '留空则保持原密码不变'
        : '输入 SSH 登录密码';
      dom.fieldKeyDisplay.value = editHost.keyName ? `已绑定：${editHost.keyName}` : '';
      setModalAuthType(editHost.authType || 'password');
    } else {
      dom.modalTitle.textContent = '添加主机';
      dom.fieldHostId.value = '';
      dom.fieldAlias.value = '';
      dom.fieldHostname.value = '';
      dom.fieldPort.value = '22';
      dom.fieldUser.value = 'root';
      dom.fieldPassword.value = '';
      dom.fieldPassword.placeholder = '输入 SSH 登录密码';
      dom.fieldKeyDisplay.value = '';
      setModalAuthType('password');
    }

    dom.modalBackdrop.classList.remove('hidden');
    dom.fieldAlias.focus();
  }

  function closeHostModal() {
    dom.modalBackdrop.classList.add('hidden');
  }

  async function handleDeleteHost(host) {
    const ok = window.confirm(`确定要删除主机「${host.alias}」(${host.hostName}) 吗？`);
    if (!ok) return;
    await window.vpsApi.deleteHost(host.id);
    await loadConfig();
  }

  for (const btn of dom.hostForm.querySelectorAll('.seg-btn')) {
    btn.addEventListener('click', () => setModalAuthType(btn.dataset.auth));
  }

  dom.btnTogglePass.addEventListener('click', () => {
    const hidden = dom.fieldPassword.type === 'password';
    dom.fieldPassword.type = hidden ? 'text' : 'password';
    dom.btnTogglePass.textContent = hidden ? '隐藏' : '显示';
  });

  dom.btnPickKey.addEventListener('click', async () => {
    const res = await window.vpsApi.pickKeyFile();
    if (res && !res.canceled && res.path) {
      state.modalImportKeyPath = res.path;
      dom.fieldKeyDisplay.value = res.path;
    }
  });

  dom.hostForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showModalError('');

    const payload = {
      id: dom.fieldHostId.value || undefined,
      alias: dom.fieldAlias.value.trim(),
      hostName: dom.fieldHostname.value.trim(),
      port: dom.fieldPort.value.trim() || '22',
      user: dom.fieldUser.value.trim() || 'root',
      authType: state.modalAuthType,
      password: dom.fieldPassword.value,
      importKeyPath: state.modalImportKeyPath,
    };

    const res = await window.vpsApi.saveHost(payload);
    if (!res || !res.ok) {
      showModalError((res && res.error) || '保存失败');
      return;
    }

    closeHostModal();
    await loadConfig(res.host && res.host.id);
  });

  dom.btnAddHost.addEventListener('click', () => openHostModal(null));
  dom.btnEmptyAddHost.addEventListener('click', () => openHostModal(null));
  dom.btnModalClose.addEventListener('click', closeHostModal);
  dom.btnModalCancel.addEventListener('click', closeHostModal);
  dom.modalBackdrop.addEventListener('click', (e) => {
    if (e.target === dom.modalBackdrop) closeHostModal();
  });

  dom.btnRefreshConfig.addEventListener('click', () => loadConfig());

  initTabs();
  loadConfig();
})();
