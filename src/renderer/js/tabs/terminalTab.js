window.TerminalTab = (() => {
  let containerEl = null;
  let stageEl = null;
  let statusDotEl = null;
  let statusTextEl = null;
  let currentHost = null;
  let isActiveTab = false;

  const sessions = new Map();
  let resizeObserver = null;

  function init(el) {
    containerEl = el;
    containerEl.innerHTML = `
      <div class="terminal-wrap">
        <div class="terminal-toolbar">
          <div class="terminal-status">
            <span id="term-status-dot" class="status-dot"></span>
            <span id="term-status-text">未连接</span>
          </div>
          <div class="terminal-actions">
            <button id="btn-term-clear" class="btn-secondary">清屏 (⌘K)</button>
            <button id="btn-term-reconnect" class="btn-primary">重新连接</button>
            <button id="btn-term-disconnect" class="btn-secondary">断开</button>
          </div>
        </div>
        <div id="term-stage" class="terminal-stage"></div>
      </div>
    `;

    stageEl = containerEl.querySelector('#term-stage');
    statusDotEl = containerEl.querySelector('#term-status-dot');
    statusTextEl = containerEl.querySelector('#term-status-text');

    containerEl.querySelector('#btn-term-clear').addEventListener('click', () => {
      const s = currentHost && sessions.get(currentHost.id);
      if (s && s.term) {
        s.term.clear();
        s.term.focus();
      }
    });

    containerEl.querySelector('#btn-term-reconnect').addEventListener('click', () => {
      if (currentHost) {
        connectHost(currentHost, { forceNew: true });
      }
    });

    containerEl.querySelector('#btn-term-disconnect').addEventListener('click', () => {
      if (currentHost) {
        disconnectHost(currentHost.id);
      }
    });

    window.vpsApi.onTerminalData(({ sessionId, data }) => {
      const s = sessions.get(sessionId);
      if (s && s.term) {
        s.term.write(data);
      }
    });

    window.vpsApi.onTerminalExit(({ sessionId, exitCode }) => {
      const s = sessions.get(sessionId);
      if (s) {
        s.connected = false;
        if (s.term) {
          s.term.writeln(`\r\n\x1b[90m[SSH 会话已结束，退出码: ${exitCode ?? 0}]\x1b[0m`);
        }
        if (currentHost && currentHost.id === sessionId) {
          updateStatusUi(s);
        }
      }
    });

    resizeObserver = new ResizeObserver(() => {
      fitActiveTerminal();
    });
    resizeObserver.observe(stageEl);
  }

  function updateStatusUi(session) {
    if (!statusDotEl || !statusTextEl) return;
    if (!currentHost) {
      statusDotEl.className = 'status-dot';
      statusTextEl.textContent = '未选择主机';
      return;
    }
    if (session && session.connected) {
      statusDotEl.className = 'status-dot online';
      statusTextEl.textContent = `已连接：${currentHost.user}@${currentHost.hostName}:${currentHost.port}`;
    } else {
      statusDotEl.className = 'status-dot offline';
      statusTextEl.textContent = `已断开：${currentHost.alias}`;
    }
  }

  function createXtermInstance(hostId) {
    const holder = document.createElement('div');
    holder.style.width = '100%';
    holder.style.height = '100%';
    holder.style.display = 'none';
    stageEl.appendChild(holder);

    const term = new window.Terminal({
      cursorBlink: true,
      cursorStyle: 'bar',
      fontFamily: '"SF Mono", Menlo, Monaco, Consolas, monospace',
      fontSize: 13,
      lineHeight: 1.28,
      scrollback: 5000,
      macOptionIsMeta: true,
      theme: {
        background: '#0a0d12',
        foreground: '#e5ebf5',
        cursor: '#3b82f6',
        selectionBackground: 'rgba(59, 130, 246, 0.35)',
        black: '#1e2430',
        red: '#f87171',
        green: '#4ade80',
        yellow: '#facc15',
        blue: '#60a5fa',
        magenta: '#c084fc',
        cyan: '#22d3ee',
        white: '#e5ebf5',
      },
    });

    const fitAddon = new window.FitAddon.FitAddon();
    term.loadAddon(fitAddon);
    term.open(holder);

    term.attachCustomKeyEventHandler((e) => {
      if (e.type !== 'keydown') return true;
      const key = e.key.toLowerCase();

      if (e.metaKey && !e.ctrlKey && !e.altKey) {
        if (key === 'c' && term.hasSelection()) {
          navigator.clipboard.writeText(term.getSelection()).catch(() => {});
          term.clearSelection();
          return false;
        }
        if (key === 'v') {
          navigator.clipboard
            .readText()
            .then((text) => {
              if (text) window.vpsApi.writeTerminal(hostId, text);
            })
            .catch(() => {});
          return false;
        }
        if (key === 'k') {
          term.clear();
          return false;
        }
      }
      return true;
    });

    term.onData((data) => {
      window.vpsApi.writeTerminal(hostId, data);
    });

    term.onResize(({ cols, rows }) => {
      window.vpsApi.resizeTerminal(hostId, cols, rows);
    });

    return { holder, term, fitAddon, connected: false };
  }

  function showHostHolder(hostId) {
    for (const [key, s] of sessions.entries()) {
      s.holder.style.display = key === hostId ? 'block' : 'none';
    }
  }

  function fitActiveTerminal() {
    if (!isActiveTab || !currentHost) return;
    const s = sessions.get(currentHost.id);
    if (!s || !s.fitAddon) return;
    requestAnimationFrame(() => {
      try {
        s.fitAddon.fit();
        window.vpsApi.resizeTerminal(currentHost.id, s.term.cols, s.term.rows);
      } catch (_) {}
    });
  }

  async function connectHost(host, { forceNew = false } = {}) {
    const hostId = host.id;
    let s = sessions.get(hostId);
    if (!s) {
      s = createXtermInstance(hostId);
      sessions.set(hostId, s);
    }

    showHostHolder(hostId);

    if (s.connected && !forceNew) {
      updateStatusUi(s);
      fitActiveTerminal();
      s.term.focus();
      return;
    }

    if (forceNew) {
      await window.vpsApi.killTerminal(hostId);
      s.term.reset();
    }

    try {
      s.fitAddon.fit();
    } catch (_) {}

    const cols = s.term.cols || 80;
    const rows = s.term.rows || 24;

    s.term.writeln(`\x1b[90m正在连接 ${host.user}@${host.hostName}:${host.port} ...\x1b[0m`);
    const res = await window.vpsApi.createTerminal({
      sessionId: hostId,
      hostId,
      cols,
      rows,
    });

    if (res && res.ok) {
      s.connected = true;
    } else {
      s.connected = false;
      s.term.writeln(`\x1b[31m启动失败: ${(res && res.error) || '未知错误'}\x1b[0m`);
    }

    if (currentHost && currentHost.id === hostId) {
      updateStatusUi(s);
      fitActiveTerminal();
      s.term.focus();
    }
  }

  async function disconnectHost(hostId) {
    const s = sessions.get(hostId);
    await window.vpsApi.killTerminal(hostId);
    if (s) {
      s.connected = false;
      if (currentHost && currentHost.id === hostId) {
        updateStatusUi(s);
      }
    }
  }

  function setHost(host) {
    currentHost = host;
    if (!host) {
      showHostHolder(null);
      updateStatusUi(null);
      return;
    }

    const existing = sessions.get(host.id);
    showHostHolder(host.id);
    updateStatusUi(existing);

    if (isActiveTab) {
      connectHost(host);
    }
  }

  function onActivate() {
    isActiveTab = true;
    if (currentHost) {
      connectHost(currentHost);
    }
  }

  function onDeactivate() {
    isActiveTab = false;
  }

  return {
    id: 'terminal',
    label: '内置终端',
    init,
    setHost,
    onActivate,
    onDeactivate,
  };
})();
