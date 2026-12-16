const fs = require('fs');
const os = require('os');
const path = require('path');

/**
 * Parse ~/.ssh/config and return concrete host entries (excluding wildcards).
 */
function parseSshConfig() {
  const configPath = path.join(os.homedir(), '.ssh', 'config');

  if (!fs.existsSync(configPath)) {
    return {
      configPath,
      missing: true,
      hosts: [],
    };
  }

  const raw = fs.readFileSync(configPath, 'utf8');
  const lines = raw.split(/\r?\n/);

  const hostMap = new Map();
  let currentEntries = [];
  let inGlobalWildcard = false;
  const globalDefaults = {
    user: '',
    port: '',
  };

  for (const rawLine of lines) {
    // Strip inline comments (# ...)
    const commentIdx = rawLine.indexOf('#');
    const cleanLine = (commentIdx >= 0 ? rawLine.slice(0, commentIdx) : rawLine).trim();
    if (!cleanLine) continue;

    // Split "Key Value" or "Key=Value"
    const match = cleanLine.match(/^([A-Za-z0-9_-]+)(?:\s*=\s*|\s+)(.+)$/);
    if (!match) continue;

    const key = match[1].toLowerCase();
    let value = match[2].trim();

    // Strip surrounding quotes if present
    if (
      (value.startsWith('"') && value.endsWith('"')) ||
      (value.startsWith("'") && value.endsWith("'"))
    ) {
      value = value.slice(1, -1);
    }

    if (key === 'host') {
      const patterns = value.split(/\s+/).filter(Boolean);
      const concreteAliases = patterns.filter(
        (p) => !p.includes('*') && !p.includes('?') && !p.startsWith('!')
      );

      inGlobalWildcard = patterns.includes('*') && concreteAliases.length === 0;
      currentEntries = [];

      for (const alias of concreteAliases) {
        if (!hostMap.has(alias)) {
          hostMap.set(alias, {
            alias,
            hostName: '',
            user: '',
            port: '',
          });
        }
        currentEntries.push(hostMap.get(alias));
      }
      continue;
    }

    if (key === 'match') {
      // Stop applying subsequent directives to the previous Host block
      currentEntries = [];
      inGlobalWildcard = false;
      continue;
    }

    if (inGlobalWildcard) {
      if (key === 'user' && !globalDefaults.user) globalDefaults.user = value;
      if (key === 'port' && !globalDefaults.port) globalDefaults.port = value;
      continue;
    }

    if (currentEntries.length === 0) continue;

    for (const entry of currentEntries) {
      if (key === 'hostname' && !entry.hostName) {
        entry.hostName = value;
      } else if (key === 'user' && !entry.user) {
        entry.user = value;
      } else if (key === 'port' && !entry.port) {
        entry.port = value;
      }
    }
  }

  const hosts = Array.from(hostMap.values()).map((h) => ({
    alias: h.alias,
    hostName: h.hostName || h.alias,
    user: h.user || globalDefaults.user || os.userInfo().username,
    port: h.port || globalDefaults.port || '22',
  }));

  return {
    configPath,
    missing: false,
    hosts,
  };
}

module.exports = {
  parseSshConfig,
};
