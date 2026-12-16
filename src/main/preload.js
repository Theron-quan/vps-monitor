const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('vpsApi', {
  // Hosts CRUD + SSH config
  listHosts: () => ipcRenderer.invoke('ssh:list-hosts'),
  saveHost: (payload) => ipcRenderer.invoke('ssh:save-host', payload),
  deleteHost: (hostId) => ipcRenderer.invoke('ssh:delete-host', hostId),
  pickKeyFile: () => ipcRenderer.invoke('dialog:pick-key-file'),

  // Monitoring
  pingHost: (hostId) => ipcRenderer.invoke('ssh:ping-host', hostId),
  fetchMetrics: (hostId) => ipcRenderer.invoke('ssh:fetch-metrics', hostId),

  // Interactive PTY terminal
  createTerminal: (payload) => ipcRenderer.invoke('term:create', payload),
  writeTerminal: (sessionId, data) => ipcRenderer.send('term:write', { sessionId, data }),
  resizeTerminal: (sessionId, cols, rows) => ipcRenderer.send('term:resize', { sessionId, cols, rows }),
  killTerminal: (sessionId) => ipcRenderer.invoke('term:kill', sessionId),
  onTerminalData: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('term:data', listener);
    return () => ipcRenderer.removeListener('term:data', listener);
  },
  onTerminalExit: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('term:exit', listener);
    return () => ipcRenderer.removeListener('term:exit', listener);
  },

  // SCP file transfer & native dialogs
  pickUploadFile: () => ipcRenderer.invoke('dialog:pick-file'),
  pickDownloadFolder: () => ipcRenderer.invoke('dialog:pick-folder'),
  listRemoteDir: (payload) => ipcRenderer.invoke('scp:list-remote', payload),
  uploadFile: (payload) => ipcRenderer.invoke('scp:upload', payload),
  downloadFile: (payload) => ipcRenderer.invoke('scp:download', payload),

  // Drag-and-drop file path helper (Electron 32+ safe)
  getPathForFile: (file) => {
    try {
      if (webUtils && typeof webUtils.getPathForFile === 'function') {
        return webUtils.getPathForFile(file);
      }
    } catch (_) {}
    return file && file.path ? file.path : '';
  },
});
