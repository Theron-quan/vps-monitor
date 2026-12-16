window.MonitorTab = (() => {
  const REFRESH_INTERVAL_SEC = 60;

  let containerEl = null;
  let currentHost = null;
  let isActiveTab = false;
  let isFetching = false;
  let countdown = REFRESH_INTERVAL_SEC;
  let ticker = null;
  let onHostStatusCallback = null;

  const metricsCache = new Map();

  function init(el, { onHostStatus }) {
    containerEl = el;
    onHostStatusCallback = onHostStatus;
  }

  function setHost(host) {
    const changed = !currentHost || !host || currentHost.id !== host.id;
    currentHost = host;
    if (!host) {
      stopTicker();
      if (containerEl) containerEl.innerHTML = '';
      return;
    }

    render();
    if (isActiveTab && changed) {
      refreshNow();
    }
  }

  function onActivate() {
    isActiveTab = true;
    if (currentHost) {
      render();
      const cached = metricsCache.get(currentHost.id);
      if (!cached || Date.now() - cached.fetchedAt > REFRESH_INTERVAL_SEC * 1000) {
        refreshNow();
      } else {
        startTicker();
      }
    }
  }

  function onDeactivate() {
    isActiveTab = false;
    stopTicker();
  }

  function startTicker() {
    stopTicker();
    countdown = REFRESH_INTERVAL_SEC;
    updateCountdownLabel();
    ticker = setInterval(() => {
      if (!isActiveTab || !currentHost) return;
      countdown -= 1;
      if (countdown <= 0) {
        refreshNow();
      } else {
        updateCountdownLabel();
      }
    }, 1000);
  }

  function stopTicker() {
    if (ticker) {
      clearInterval(ticker);
      ticker = null;
    }
  }

  function updateCountdownLabel() {
    const el = containerEl && containerEl.querySelector('#monitor-countdown');
    if (el) {
      el.textContent = isFetching ? '正在通过 /usr/bin/ssh 采集数据...' : `${countdown} 秒后自动刷新`;
    }
  }

  async function refreshNow() {
    if (!currentHost || isFetching) return;
    const targetId = currentHost.id;

    isFetching = true;
    stopTicker();
    render();

    const result = await window.vpsApi.fetchMetrics(targetId);
    metricsCache.set(targetId, result);
    isFetching = false;

    if (typeof onHostStatusCallback === 'function') {
      onHostStatusCallback(targetId, {
        online: !!result.ok,
        latencyMs: result.ok ? result.latencyMs : null,
      });
    }

    if (currentHost && currentHost.id === targetId) {
      render();
      if (isActiveTab) startTicker();
    }
  }

  function render() {
    if (!containerEl || !currentHost) return;

    const { escapeHtml, formatBytes, formatSpeed, formatUptime, getLevelClass, formatClock } =
      window.VpsUtils;
    const data = metricsCache.get(currentHost.id);
    const lastUpdated = data && data.fetchedAt ? `上次更新 ${formatClock(data.fetchedAt)}` : '尚未采集';

    let bodyHtml = '';
    if (!data && isFetching) {
      bodyHtml = `
        <div class="card">
          <div class="card-title">正在采集状态</div>
          <div class="metric-subrow">
            <span>正在连接 ${escapeHtml(currentHost.user)}@${escapeHtml(currentHost.hostName)}（需采样 1 秒网络与 CPU 速率）...</span>
          </div>
        </div>
      `;
    } else if (data && !data.ok) {
      bodyHtml = `
        <div class="alert-banner">连接失败：${escapeHtml(data.error || 'SSH 无法连接到目标主机')}</div>
        <div class="card">
          <div class="card-title">排查建议</div>
          <div class="metric-subrow">
            <span>请检查 IP、端口（${escapeHtml(currentHost.port)}）、用户名及密码/私钥是否正确，且服务器 SSH 服务已放行。</span>
          </div>
        </div>
      `;
    } else if (data && data.ok) {
      const cpuPct = data.cpu.percent;
      const memPct = data.memory.percent;
      const swapPct = data.memory.swapPercent;
      const diskPct = data.disk.percent;

      bodyHtml = `
        <div class="cards-grid">
          <div class="card card-full">
            <div class="card-header">
              <span class="card-title">系统信息</span>
              <span class="badge-muted">${data.cpu.cores} vCPU · ${data.latencyMs} ms</span>
            </div>
            <div class="info-grid">
              <div>
                <div class="info-item-label">操作系统</div>
                <div class="info-item-value">${escapeHtml(data.os)}</div>
              </div>
              <div>
                <div class="info-item-label">内核版本</div>
                <div class="info-item-value">${escapeHtml(data.kernel)}</div>
              </div>
              <div>
                <div class="info-item-label">运行时间 (Uptime)</div>
                <div class="info-item-value">${escapeHtml(formatUptime(data.uptimeSeconds))}</div>
              </div>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <span class="card-title">CPU 使用率</span>
              <span class="card-value-lg">${cpuPct.toFixed(1)}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${getLevelClass(cpuPct)}" style="width: ${Math.min(100, cpuPct).toFixed(1)}%"></div>
            </div>
            <div class="metric-subrow">
              <span>Load Average (1 / 5 / 15m)</span>
              <span>${data.cpu.load1.toFixed(2)} / ${data.cpu.load5.toFixed(2)} / ${data.cpu.load15.toFixed(2)}</span>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <span class="card-title">内存与 Swap</span>
              <span class="card-value-lg">${memPct.toFixed(1)}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${getLevelClass(memPct)}" style="width: ${Math.min(100, memPct).toFixed(1)}%"></div>
            </div>
            <div class="metric-subrow">
              <span>内存：${formatBytes(data.memory.usedBytes)} / ${formatBytes(data.memory.totalBytes)}</span>
              <span>Swap：${
                data.memory.swapTotalBytes > 0
                  ? `${formatBytes(data.memory.swapUsedBytes)} / ${formatBytes(data.memory.swapTotalBytes)} (${swapPct.toFixed(0)}%)`
                  : '未启用'
              }</span>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <span class="card-title">根分区硬盘 (/)</span>
              <span class="card-value-lg">${diskPct.toFixed(1)}%</span>
            </div>
            <div class="progress-track">
              <div class="progress-fill ${getLevelClass(diskPct)}" style="width: ${Math.min(100, diskPct).toFixed(1)}%"></div>
            </div>
            <div class="metric-subrow">
              <span>已用：${formatBytes(data.disk.usedBytes)} / ${formatBytes(data.disk.totalBytes)}</span>
              <span>可用：${formatBytes(data.disk.availBytes)}</span>
            </div>
          </div>

          <div class="card">
            <div class="card-header">
              <span class="card-title">网络流量</span>
              <span class="badge-muted">1s 实时采样</span>
            </div>
            <div class="net-grid">
              <div class="net-box">
                <div class="net-label">实时下载 (RX)</div>
                <div class="net-speed rx">↓ ${formatSpeed(data.network.rxBytesPerSec)}</div>
                <div class="net-total">累计：${formatBytes(data.network.totalRxBytes, 2)}</div>
              </div>
              <div class="net-box">
                <div class="net-label">实时上传 (TX)</div>
                <div class="net-speed tx">↑ ${formatSpeed(data.network.txBytesPerSec)}</div>
                <div class="net-total">累计：${formatBytes(data.network.totalTxBytes, 2)}</div>
              </div>
            </div>
          </div>
        </div>
      `;
    }

    containerEl.innerHTML = `
      <div class="monitor-wrap">
        <div class="monitor-toolbar">
          <div class="monitor-meta">
            <span>${escapeHtml(lastUpdated)}</span>
            <span> · </span>
            <span id="monitor-countdown">${isFetching ? '正在通过 /usr/bin/ssh 采集数据...' : `${countdown} 秒后自动刷新`}</span>
          </div>
          <button id="btn-monitor-refresh" class="btn-secondary" ${isFetching ? 'disabled' : ''}>
            ${isFetching ? '刷新中...' : '立即刷新'}
          </button>
        </div>
        ${bodyHtml}
      </div>
    `;

    const refreshBtn = containerEl.querySelector('#btn-monitor-refresh');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => refreshNow());
    }
  }

  return {
    id: 'monitor',
    label: '状态监控',
    init,
    setHost,
    onActivate,
    onDeactivate,
  };
})();
