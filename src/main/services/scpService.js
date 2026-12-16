const fs = require('fs');
const { execFile } = require('child_process');
const { resolveHostById, buildSshOptions, buildScpOptions } = require('./hostStore');

const SSH_BIN = '/usr/bin/ssh';
const SCP_BIN = '/usr/bin/scp';

function shellQuote(str) {
  return `'${String(str).replace(/'/g, `'\\''`)}'`;
}

function runScp(args, env) {
  return new Promise((resolve) => {
    const start = Date.now();
    execFile(SCP_BIN, args, { timeout: 300000, maxBuffer: 2 * 1024 * 1024, env }, (err, stdout, stderr) => {
      const durationMs = Date.now() - start;
      if (err) {
        resolve({
          ok: false,
          durationMs,
          error: (stderr || err.message || 'SCP 传输失败').trim(),
        });
        return;
      }
      resolve({
        ok: true,
        durationMs,
        output: (stdout || '').trim(),
      });
    });
  });
}

/**
 * List files and subdirectories inside a remote directory over /usr/bin/ssh.
 */
function listRemoteDir({ hostId, remotePath = '~' }) {
  return new Promise((resolve) => {
    const host = resolveHostById(hostId);
    if (!host) {
      resolve({ ok: false, error: '找不到该主机配置' });
      return;
    }

    const rawPath = (remotePath || '~').trim() || '~';
    let cdExpr = '';
    if (rawPath === '~') {
      cdExpr = '"$HOME"';
    } else if (rawPath.startsWith('~/')) {
      cdExpr = `"$HOME"/${shellQuote(rawPath.slice(2))}`;
    } else {
      cdExpr = shellQuote(rawPath);
    }

    const remoteCmd = [
      `cd ${cdExpr} 2>/dev/null || { echo "===ERR===无法进入目录"; exit 1; }`,
      'pwd',
      'echo "===ENTRIES==="',
      'for f in .[!.]* ..?* *; do',
      '  [ -e "$f" ] || [ -L "$f" ] || continue',
      '  if [ -d "$f" ]; then t="d"; else t="f"; fi',
      '  s=$(stat -c "%s" "$f" 2>/dev/null || echo 0)',
      '  printf "%s\\t%s\\t%s\\n" "$t" "$s" "$f"',
      'done',
    ].join('\n');

    const { args, target, env } = buildSshOptions(host, { interactive: false, connectTimeout: 6 });

    execFile(
      SSH_BIN,
      [...args, '--', target, remoteCmd],
      { timeout: 15000, maxBuffer: 4 * 1024 * 1024, env },
      (err, stdout, stderr) => {
        if (err) {
          resolve({
            ok: false,
            error: (stderr || stdout || err.message || '读取远程目录失败').replace('===ERR===', '').trim(),
          });
          return;
        }

        const markerIdx = stdout.indexOf('===ENTRIES===');
        if (markerIdx < 0) {
          resolve({ ok: false, error: '无法解析远程目录列表' });
          return;
        }

        const currentPath = stdout.slice(0, markerIdx).trim() || '/';
        const entryLines = stdout
          .slice(markerIdx + '===ENTRIES==='.length)
          .split(/\r?\n/)
          .filter(Boolean);

        const entries = [];
        for (const line of entryLines) {
          const firstTab = line.indexOf('\t');
          const secondTab = line.indexOf('\t', firstTab + 1);
          if (firstTab < 0 || secondTab < 0) continue;
          const type = line.slice(0, firstTab);
          const size = Number(line.slice(firstTab + 1, secondTab)) || 0;
          const name = line.slice(secondTab + 1);
          if (!name || name === '.' || name === '..') continue;
          const fullPath = currentPath === '/' ? `/${name}` : `${currentPath}/${name}`;
          entries.push({
            name,
            fullPath,
            isDir: type === 'd',
            size,
          });
        }

        // Folders first, then alphabetical
        entries.sort((a, b) => {
          if (a.isDir !== b.isDir) return a.isDir ? -1 : 1;
          return a.name.localeCompare(b.name, 'zh-CN');
        });

        resolve({
          ok: true,
          currentPath,
          entries,
        });
      }
    );
  });
}

async function uploadFile({ hostId, localPath, remotePath }) {
  if (!hostId || !localPath || !remotePath) {
    return { ok: false, error: '请填写完整的本地文件与远程路径' };
  }
  if (!fs.existsSync(localPath)) {
    return { ok: false, error: `本地路径不存在：${localPath}` };
  }

  const host = resolveHostById(hostId);
  if (!host) {
    return { ok: false, error: '找不到该主机配置' };
  }

  const { args, remotePrefix, env } = buildScpOptions(host, { connectTimeout: 10 });
  const isDir = fs.statSync(localPath).isDirectory();
  if (isDir) args.push('-r');
  args.push('--', localPath, `${remotePrefix}:${remotePath}`);

  return runScp(args, env);
}

async function downloadFile({ hostId, remotePath, localDir }) {
  if (!hostId || !remotePath || !localDir) {
    return { ok: false, error: '请填写完整的远程路径与本地保存目录' };
  }
  if (!fs.existsSync(localDir)) {
    return { ok: false, error: `本地目录不存在：${localDir}` };
  }

  const host = resolveHostById(hostId);
  if (!host) {
    return { ok: false, error: '找不到该主机配置' };
  }

  const { args, remotePrefix, env } = buildScpOptions(host, { connectTimeout: 10 });
  args.push('-r', '--', `${remotePrefix}:${remotePath}`, localDir);

  return runScp(args, env);
}

module.exports = {
  listRemoteDir,
  uploadFile,
  downloadFile,
};
