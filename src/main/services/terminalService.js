const os = require('os');
const pty = require('node-pty');
const { resolveHostById, buildSshOptions } = require('./hostStore');

const SSH_BIN = '/usr/bin/ssh';

class TerminalService {
  constructor() {
    this.sessions = new Map();
  }

  createSession({ sessionId, hostId, cols = 80, rows = 24, onData, onExit }) {
    this.kill(sessionId);

    const host = resolveHostById(hostId);
    if (!host) {
      return { ok: false, error: '找不到该主机配置' };
    }

    const { args, target, env } = buildSshOptions(host, { interactive: true, connectTimeout: 8 });

    const ptyEnv = {
      ...env,
      TERM: 'xterm-256color',
      COLORTERM: 'truecolor',
      LANG: process.env.LANG || 'en_US.UTF-8',
    };

    const ptyProcess = pty.spawn(SSH_BIN, [...args, '--', target], {
      name: 'xterm-256color',
      cols: Math.max(20, cols),
      rows: Math.max(5, rows),
      cwd: os.homedir(),
      env: ptyEnv,
    });

    this.sessions.set(sessionId, ptyProcess);

    ptyProcess.onData((data) => {
      if (typeof onData === 'function') {
        onData(data);
      }
    });

    ptyProcess.onExit(({ exitCode, signal }) => {
      if (this.sessions.get(sessionId) === ptyProcess) {
        this.sessions.delete(sessionId);
      }
      if (typeof onExit === 'function') {
        onExit({ exitCode, signal });
      }
    });

    return { ok: true, pid: ptyProcess.pid };
  }

  write(sessionId, data) {
    const proc = this.sessions.get(sessionId);
    if (proc) {
      proc.write(data);
    }
  }

  resize(sessionId, cols, rows) {
    const proc = this.sessions.get(sessionId);
    if (proc && cols > 0 && rows > 0) {
      try {
        proc.resize(Math.floor(cols), Math.floor(rows));
      } catch (_) {}
    }
  }

  kill(sessionId) {
    const proc = this.sessions.get(sessionId);
    if (proc) {
      this.sessions.delete(sessionId);
      try {
        proc.kill();
      } catch (_) {}
    }
  }

  killAll() {
    for (const sessionId of Array.from(this.sessions.keys())) {
      this.kill(sessionId);
    }
  }
}

module.exports = new TerminalService();
