const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { app, safeStorage } = require('electron');
const { parseSshConfig } = require('./sshConfig');

function getUserDataDir() {
  return app.getPath('userData');
}

function getHostsFilePath() {
  return path.join(getUserDataDir(), 'hosts.json');
}

function getKeysDir() {
  const dir = path.join(getUserDataDir(), 'keys');
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  return dir;
}

/**
 * Ensure the tiny POSIX askpass helper script exists with 0700 permissions.
 * It reads the password strictly from an environment variable passed to the child process.
 */
function ensureAskpassScript() {
  const scriptPath = path.join(getUserDataDir(), 'askpass.sh');
  const scriptContent = '#!/bin/sh\nprintf \'%s\\n\' "$VPS_MONITOR_SSH_PASS"\n';
  if (!fs.existsSync(scriptPath) || fs.readFileSync(scriptPath, 'utf8') !== scriptContent) {
    fs.writeFileSync(scriptPath, scriptContent, { mode: 0o700 });
  }
  try {
    fs.chmodSync(scriptPath, 0o700);
  } catch (_) {}
  return scriptPath;
}

function encryptSecret(plainText) {
  if (!plainText) return '';
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('系统钥匙串加密当前不可用，为保证安全已拒绝明文保存密码，请检查系统钥匙串或改用私钥登录');
  }
  return 'enc:' + safeStorage.encryptString(plainText).toString('base64');
}

function decryptSecret(stored) {
  if (!stored) return '';
  if (stored.startsWith('enc:') && safeStorage.isEncryptionAvailable()) {
    try {
      return safeStorage.decryptString(Buffer.from(stored.slice(4), 'base64'));
    } catch (_) {
      return '';
    }
  }
  return '';
}

function readManualHostsRaw() {
  const filePath = getHostsFilePath();
  if (!fs.existsSync(filePath)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    return Array.isArray(data) ? data : [];
  } catch (_) {
    return [];
  }
}

function writeManualHostsRaw(hosts) {
  const filePath = getHostsFilePath();
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(hosts, null, 2), { mode: 0o600 });
}

function sanitizeHostForRenderer(raw) {
  return {
    id: raw.id,
    source: 'manual',
    alias: raw.alias,
    hostName: raw.hostName,
    port: String(raw.port || '22'),
    user: raw.user || 'root',
    authType: raw.authType || 'password', // 'password' | 'key'
    hasPassword: Boolean(raw.passwordEnc),
    keyName: raw.keyName || (raw.keyPath ? path.basename(raw.keyPath) : ''),
  };
}

/**
 * List combined hosts: manually added hosts first, then ~/.ssh/config hosts.
 */
function listAllHosts() {
  const manualRaw = readManualHostsRaw();
  const manualHosts = manualRaw.map(sanitizeHostForRenderer);

  const sshCfg = parseSshConfig();
  const configHosts = (sshCfg.hosts || []).map((h) => ({
    id: `cfg:${h.alias}`,
    source: 'ssh_config',
    alias: h.alias,
    hostName: h.hostName,
    port: String(h.port || '22'),
    user: h.user,
    authType: 'config',
    hasPassword: false,
    keyName: '',
  }));

  return {
    configPath: sshCfg.configPath,
    configMissing: sshCfg.missing,
    hosts: [...manualHosts, ...configHosts],
  };
}

/**
 * Lookup full host record (including decrypted password / keyPath) for internal main-process use only.
 */
function resolveHostById(hostId) {
  if (!hostId) return null;

  if (hostId.startsWith('cfg:')) {
    const alias = hostId.slice(4);
    const sshCfg = parseSshConfig();
    const found = (sshCfg.hosts || []).find((h) => h.alias === alias);
    if (!found) return null;
    return {
      id: hostId,
      source: 'ssh_config',
      alias: found.alias,
      hostName: found.hostName,
      port: String(found.port || '22'),
      user: found.user,
      authType: 'config',
    };
  }

  const manualRaw = readManualHostsRaw();
  const found = manualRaw.find((h) => h.id === hostId);
  if (!found) return null;
  return {
    ...found,
    source: 'manual',
    password: decryptSecret(found.passwordEnc),
  };
}

function saveManualHost(input) {
  const alias = (input.alias || '').trim();
  const hostName = (input.hostName || '').trim();
  const user = (input.user || 'root').trim() || 'root';
  const port = String(input.port || '22').trim() || '22';
  const authType = input.authType === 'key' ? 'key' : 'password';

  if (!alias) return { ok: false, error: '请填写主机名称' };
  if (!hostName) return { ok: false, error: '请填写 IP 地址或域名' };
  if (/[\s\r\n\0]/.test(hostName) || hostName.startsWith('-')) {
    return { ok: false, error: 'IP 地址或域名格式不合法（不能包含空格或以 - 开头）' };
  }
  if (/[\s\r\n\0]/.test(user) || user.startsWith('-')) {
    return { ok: false, error: '用户名格式不合法（不能包含空格或以 - 开头）' };
  }
  if (!/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    return { ok: false, error: '端口号必须为 1-65535 之间的数字' };
  }

  const list = readManualHostsRaw();
  const existingIdx = input.id ? list.findIndex((h) => h.id === input.id) : -1;
  const existing = existingIdx >= 0 ? list[existingIdx] : null;
  const id = existing ? existing.id : `manual:${crypto.randomUUID()}`;

  let passwordEnc = existing ? existing.passwordEnc || '' : '';
  let keyPath = existing ? existing.keyPath || '' : '';
  let keyName = existing ? existing.keyName || '' : '';

  if (authType === 'password') {
    if (input.password) {
      try {
        passwordEnc = encryptSecret(input.password);
      } catch (err) {
        return { ok: false, error: err.message };
      }
    } else if (!existing || !existing.passwordEnc) {
      return { ok: false, error: '请输入登录密码' };
    }
  } else if (authType === 'key') {
    if (input.importKeyPath) {
      if (!fs.existsSync(input.importKeyPath)) {
        return { ok: false, error: `选择的私钥文件不存在：${input.importKeyPath}` };
      }
      const lowerName = path.basename(input.importKeyPath).toLowerCase();
      const headText = fs.readFileSync(input.importKeyPath, 'utf8').slice(0, 512).trim();
      const looksLikePublicKey =
        lowerName.endsWith('.pub') ||
        /^(ssh-(rsa|ed25519|dss)|ecdsa-sha2-|sk-ssh-)/i.test(headText);
      if (looksLikePublicKey) {
        return {
          ok: false,
          error: '你选中的是公钥文件（.pub），请选择对应的私钥文件（例如 id_ed25519，不带 .pub 后缀）',
        };
      }
      if (!headText.includes('PRIVATE KEY')) {
        return {
          ok: false,
          error: '该文件不是有效的 SSH 私钥格式（缺少 PRIVATE KEY 标识），请重新选择',
        };
      }
      const destPath = path.join(getKeysDir(), `${id.replace(/[^a-zA-Z0-9_-]/g, '_')}.key`);
      fs.copyFileSync(input.importKeyPath, destPath);
      fs.chmodSync(destPath, 0o600);
      keyPath = destPath;
      keyName = path.basename(input.importKeyPath);
    } else if (!keyPath) {
      return { ok: false, error: '请导入私钥文件' };
    }
  }

  const record = {
    id,
    alias,
    hostName,
    port,
    user,
    authType,
    passwordEnc,
    keyPath,
    keyName,
    updatedAt: Date.now(),
  };

  if (existingIdx >= 0) {
    list[existingIdx] = record;
  } else {
    list.unshift(record);
  }

  writeManualHostsRaw(list);
  return { ok: true, host: sanitizeHostForRenderer(record) };
}

function deleteManualHost(hostId) {
  const list = readManualHostsRaw();
  const idx = list.findIndex((h) => h.id === hostId);
  if (idx < 0) return { ok: false, error: '主机不存在' };

  const removed = list.splice(idx, 1)[0];
  writeManualHostsRaw(list);

  // Clean up copied private key if any
  if (removed && removed.keyPath && removed.keyPath.startsWith(getKeysDir())) {
    try {
      if (fs.existsSync(removed.keyPath)) fs.unlinkSync(removed.keyPath);
    } catch (_) {}
  }

  return { ok: true };
}

/**
 * Build /usr/bin/ssh arguments and process env for any host type (manual password, manual key, or ~/.ssh/config).
 */
function buildSshOptions(host, { interactive = false, connectTimeout = 5 } = {}) {
  const env = { ...process.env };
  const args = ['-o', `ConnectTimeout=${connectTimeout}`];

  if (!interactive) {
    args.push('-o', 'LogLevel=ERROR');
  }

  if (host.source === 'ssh_config') {
    if (!interactive) {
      args.push('-o', 'BatchMode=yes');
    }
    return {
      args,
      target: host.alias,
      env,
    };
  }

  // Manual host (IP + user + port + password or private key)
  args.push('-o', 'StrictHostKeyChecking=accept-new');
  args.push('-p', String(host.port || '22'));

  if (host.authType === 'key') {
    if (!interactive) {
      args.push('-o', 'BatchMode=yes');
    }
    args.push('-o', 'IdentitiesOnly=yes');
    if (host.keyPath) {
      args.push('-i', host.keyPath);
    }
  } else {
    // Password authentication via native OpenSSH SSH_ASKPASS_REQUIRE=force
    const askpassPath = ensureAskpassScript();
    args.push('-o', 'PubkeyAuthentication=no');
    args.push('-o', 'PreferredAuthentications=password,keyboard-interactive');
    args.push('-o', 'NumberOfPasswordPrompts=1');
    env.DISPLAY = env.DISPLAY || ':0';
    env.SSH_ASKPASS = askpassPath;
    env.SSH_ASKPASS_REQUIRE = 'force';
    env.VPS_MONITOR_SSH_PASS = host.password || '';
  }

  return {
    args,
    target: `${host.user}@${host.hostName}`,
    env,
  };
}

/**
 * Build /usr/bin/scp arguments and process env for any host type.
 */
function buildScpOptions(host, { connectTimeout = 10 } = {}) {
  const env = { ...process.env };
  const args = ['-o', `ConnectTimeout=${connectTimeout}`];

  if (host.source === 'ssh_config') {
    args.push('-o', 'BatchMode=yes');
    return {
      args,
      remotePrefix: host.alias,
      env,
    };
  }

  args.push('-o', 'StrictHostKeyChecking=accept-new');
  args.push('-P', String(host.port || '22'));

  if (host.authType === 'key') {
    args.push('-o', 'BatchMode=yes');
    args.push('-o', 'IdentitiesOnly=yes');
    if (host.keyPath) {
      args.push('-i', host.keyPath);
    }
  } else {
    const askpassPath = ensureAskpassScript();
    args.push('-o', 'PubkeyAuthentication=no');
    args.push('-o', 'PreferredAuthentications=password,keyboard-interactive');
    args.push('-o', 'NumberOfPasswordPrompts=1');
    env.DISPLAY = env.DISPLAY || ':0';
    env.SSH_ASKPASS = askpassPath;
    env.SSH_ASKPASS_REQUIRE = 'force';
    env.VPS_MONITOR_SSH_PASS = host.password || '';
  }

  return {
    args,
    remotePrefix: `${host.user}@${host.hostName}`,
    env,
  };
}

module.exports = {
  listAllHosts,
  resolveHostById,
  saveManualHost,
  deleteManualHost,
  buildSshOptions,
  buildScpOptions,
};
