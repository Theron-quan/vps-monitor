const { execFile } = require('child_process');
const { resolveHostById, buildSshOptions } = require('./hostStore');

const SSH_BIN = '/usr/bin/ssh';

const METRICS_REMOTE_CMD = [
  'echo "===OS==="',
  'if [ -r /etc/os-release ]; then . /etc/os-release && echo "${PRETTY_NAME:-$NAME}"; else uname -s; fi',
  'echo "===KERNEL==="',
  'uname -r',
  'echo "===UPTIME==="',
  'cat /proc/uptime 2>/dev/null || echo "0 0"',
  'echo "===CORES==="',
  'nproc 2>/dev/null || grep -c ^processor /proc/cpuinfo 2>/dev/null || echo 1',
  'echo "===LOAD==="',
  'cat /proc/loadavg 2>/dev/null || echo "0 0 0"',
  'echo "===MEM==="',
  'cat /proc/meminfo 2>/dev/null',
  'echo "===DISK==="',
  'df -Pk / 2>/dev/null | tail -n 1',
  'echo "===CPU1==="',
  'head -n 1 /proc/stat 2>/dev/null',
  'echo "===NET1==="',
  'cat /proc/net/dev 2>/dev/null',
  'sleep 1',
  'echo "===CPU2==="',
  'head -n 1 /proc/stat 2>/dev/null',
  'echo "===NET2==="',
  'cat /proc/net/dev 2>/dev/null',
].join('; ');

function runSshCommand(hostId, remoteCmd, timeoutMs = 15000) {
  return new Promise((resolve, reject) => {
    const host = resolveHostById(hostId);
    if (!host) {
      reject(new Error('找不到该主机配置'));
      return;
    }

    const { args, target, env } = buildSshOptions(host, { interactive: false, connectTimeout: 5 });
    const start = Date.now();

    execFile(
      SSH_BIN,
      [...args, '--', target, remoteCmd],
      { timeout: timeoutMs, maxBuffer: 1024 * 1024, env },
      (err, stdout, stderr) => {
        const elapsedMs = Date.now() - start;
        if (err) {
          const reason = (stderr || err.message || 'SSH 连接失败').trim();
          reject(new Error(reason));
          return;
        }
        resolve({ stdout, elapsedMs });
      }
    );
  });
}

async function pingHost(hostId) {
  try {
    const { elapsedMs } = await runSshCommand(hostId, 'echo ok', 8000);
    return {
      hostId,
      online: true,
      latencyMs: elapsedMs,
    };
  } catch (err) {
    return {
      hostId,
      online: false,
      latencyMs: null,
      error: err.message,
    };
  }
}

function splitSections(output) {
  const sections = {};
  let currentKey = null;
  for (const line of output.split(/\r?\n/)) {
    const header = line.match(/^===([A-Z0-9_]+)===$/);
    if (header) {
      currentKey = header[1];
      sections[currentKey] = [];
    } else if (currentKey) {
      sections[currentKey].push(line);
    }
  }
  return sections;
}

function parseCpuLine(line) {
  if (!line) return null;
  const parts = line.trim().split(/\s+/).slice(1).map((n) => Number(n) || 0);
  if (parts.length < 4) return null;
  const idle = (parts[3] || 0) + (parts[4] || 0);
  const total = parts.reduce((acc, v) => acc + v, 0);
  return { idle, total };
}

function parseNetDev(lines) {
  let rxBytes = 0;
  let txBytes = 0;
  for (const line of lines || []) {
    if (!line.includes(':')) continue;
    const [ifacePart, statsPart] = line.split(':');
    const iface = ifacePart.trim();
    if (!iface || iface === 'lo') continue;
    const cols = statsPart.trim().split(/\s+/);
    if (cols.length < 9) continue;
    rxBytes += Number(cols[0]) || 0;
    txBytes += Number(cols[8]) || 0;
  }
  return { rxBytes, txBytes };
}

function parseMemInfo(lines) {
  const map = {};
  for (const line of lines || []) {
    const m = line.match(/^([A-Za-z0-9_()]+):\s+(\d+)/);
    if (m) {
      map[m[1]] = Number(m[2]) * 1024;
    }
  }

  const totalBytes = map.MemTotal || 0;
  let availBytes = map.MemAvailable;
  if (availBytes === undefined) {
    availBytes = (map.MemFree || 0) + (map.Buffers || 0) + (map.Cached || 0);
  }
  const usedBytes = Math.max(0, totalBytes - availBytes);
  const percent = totalBytes > 0 ? (usedBytes / totalBytes) * 100 : 0;

  const swapTotalBytes = map.SwapTotal || 0;
  const swapFreeBytes = map.SwapFree || 0;
  const swapUsedBytes = Math.max(0, swapTotalBytes - swapFreeBytes);
  const swapPercent = swapTotalBytes > 0 ? (swapUsedBytes / swapTotalBytes) * 100 : 0;

  return {
    usedBytes,
    totalBytes,
    percent,
    swapUsedBytes,
    swapTotalBytes,
    swapPercent,
  };
}

function parseDiskLine(line) {
  if (!line) {
    return { usedBytes: 0, totalBytes: 0, availBytes: 0, percent: 0, mount: '/' };
  }
  const cols = line.trim().split(/\s+/);
  if (cols.length < 6) {
    return { usedBytes: 0, totalBytes: 0, availBytes: 0, percent: 0, mount: '/' };
  }
  const totalBytes = (Number(cols[1]) || 0) * 1024;
  const usedBytes = (Number(cols[2]) || 0) * 1024;
  const availBytes = (Number(cols[3]) || 0) * 1024;
  const pctStr = cols[4].replace('%', '');
  const percent =
    !Number.isNaN(Number(pctStr))
      ? Number(pctStr)
      : totalBytes > 0
      ? (usedBytes / totalBytes) * 100
      : 0;

  return {
    usedBytes,
    totalBytes,
    availBytes,
    percent,
    mount: cols[5] || '/',
  };
}

async function fetchMetrics(hostId) {
  try {
    const { stdout, elapsedMs } = await runSshCommand(hostId, METRICS_REMOTE_CMD, 15000);
    const s = splitSections(stdout);

    const osName = s.OS && s.OS[0] ? s.OS[0].trim() : 'Linux';
    const kernel = s.KERNEL && s.KERNEL[0] ? s.KERNEL[0].trim() : '-';
    const uptimeSeconds = Number(((s.UPTIME && s.UPTIME[0]) || '0').trim().split(/\s+/)[0]) || 0;
    const cores = Number(((s.CORES && s.CORES[0]) || '1').trim()) || 1;

    const loadParts = ((s.LOAD && s.LOAD[0]) || '0 0 0').trim().split(/\s+/);
    const load1 = Number(loadParts[0]) || 0;
    const load5 = Number(loadParts[1]) || 0;
    const load15 = Number(loadParts[2]) || 0;

    const cpu1 = parseCpuLine(s.CPU1 && s.CPU1[0]);
    const cpu2 = parseCpuLine(s.CPU2 && s.CPU2[0]);
    let cpuPercent = 0;
    if (cpu1 && cpu2) {
      const totalDiff = cpu2.total - cpu1.total;
      const idleDiff = cpu2.idle - cpu1.idle;
      if (totalDiff > 0) {
        cpuPercent = Math.min(100, Math.max(0, ((totalDiff - idleDiff) / totalDiff) * 100));
      }
    }

    const memory = parseMemInfo(s.MEM);
    const disk = parseDiskLine(s.DISK && s.DISK[0]);

    const net1 = parseNetDev(s.NET1);
    const net2 = parseNetDev(s.NET2);
    const rxBytesPerSec = Math.max(0, net2.rxBytes - net1.rxBytes);
    const txBytesPerSec = Math.max(0, net2.txBytes - net1.txBytes);
    const approxLatencyMs = Math.max(1, elapsedMs - 1000);

    return {
      ok: true,
      hostId,
      fetchedAt: Date.now(),
      latencyMs: approxLatencyMs,
      os: osName,
      kernel,
      uptimeSeconds,
      cpu: {
        percent: cpuPercent,
        cores,
        load1,
        load5,
        load15,
      },
      memory,
      disk,
      network: {
        rxBytesPerSec,
        txBytesPerSec,
        totalRxBytes: net2.rxBytes,
        totalTxBytes: net2.txBytes,
      },
    };
  } catch (err) {
    return {
      ok: false,
      hostId,
      fetchedAt: Date.now(),
      error: err.message || '无法连接主机',
    };
  }
}

module.exports = {
  pingHost,
  fetchMetrics,
};
