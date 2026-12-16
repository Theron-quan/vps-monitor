window.VpsUtils = (() => {
  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function formatBytes(bytes, decimals = 1) {
    const val = Number(bytes) || 0;
    if (val <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];
    const idx = Math.min(units.length - 1, Math.floor(Math.log(val) / Math.log(1024)));
    const num = val / Math.pow(1024, idx);
    return `${num.toFixed(idx === 0 ? 0 : decimals)} ${units[idx]}`;
  }

  function formatSpeed(bytesPerSec) {
    return `${formatBytes(bytesPerSec, 1)}/s`;
  }

  function formatUptime(totalSeconds) {
    const sec = Math.max(0, Math.floor(Number(totalSeconds) || 0));
    const days = Math.floor(sec / 86400);
    const hours = Math.floor((sec % 86400) / 3600);
    const mins = Math.floor((sec % 3600) / 60);

    const parts = [];
    if (days > 0) parts.push(`${days} 天`);
    if (hours > 0 || days > 0) parts.push(`${hours} 小时`);
    parts.push(`${mins} 分钟`);
    return parts.join(' ');
  }

  function getLevelClass(percent) {
    const p = Number(percent) || 0;
    if (p >= 85) return 'danger';
    if (p >= 65) return 'warn';
    return '';
  }

  function formatClock(timestamp) {
    if (!timestamp) return '-';
    const d = new Date(timestamp);
    return d.toLocaleTimeString('zh-CN', { hour12: false });
  }

  return {
    escapeHtml,
    formatBytes,
    formatSpeed,
    formatUptime,
    getLevelClass,
    formatClock,
  };
})();
