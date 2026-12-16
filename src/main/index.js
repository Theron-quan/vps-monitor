const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, BrowserWindow, ipcMain, dialog, Menu } = require('electron');
const { listAllHosts, saveManualHost, deleteManualHost } = require('./services/hostStore');
const { pingHost, fetchMetrics } = require('./services/monitorService');
const terminalService = require('./services/terminalService');
const { uploadFile, downloadFile, listRemoteDir } = require('./services/scpService');

let mainWindow = null;

function createAppMenu() {
  const isMac = process.platform === 'darwin';
  const template = [
    ...(isMac
      ? [
          {
            label: app.name,
            submenu: [
              { role: 'about' },
              { type: 'separator' },
              { role: 'hide' },
              { role: 'hideOthers' },
              { role: 'unhide' },
              { type: 'separator' },
              { role: 'quit' },
            ],
          },
        ]
      : []),
    {
      label: '编辑',
      submenu: [
        { role: 'undo', label: '撤销' },
        { role: 'redo', label: '重做' },
        { type: 'separator' },
        { role: 'cut', label: '剪切' },
        { role: 'copy', label: '复制' },
        { role: 'paste', label: '粘贴' },
        { role: 'selectAll', label: '全选' },
      ],
    },
    {
      label: '视图',
      submenu: [
        { role: 'reload', label: '重新加载' },
        { role: 'toggleDevTools', label: '开发者工具' },
        { type: 'separator' },
        { role: 'resetZoom', label: '实际大小' },
        { role: 'zoomIn', label: '放大' },
        { role: 'zoomOut', label: '缩小' },
        { type: 'separator' },
        { role: 'togglefullscreen', label: '全屏' },
      ],
    },
    {
      label: '窗口',
      submenu: [
        { role: 'minimize', label: '最小化' },
        { role: 'zoom', label: '缩放' },
        { role: 'close', label: '关闭窗口' },
      ],
    },
  ];

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1180,
    height: 760,
    minWidth: 920,
    minHeight: 600,
    backgroundColor: '#0e1117',
    titleBarStyle: 'hiddenInset',
    trafficLightPosition: { x: 14, y: 14 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // Defense-in-depth: block any unexpected navigation or popup windows
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => {
    event.preventDefault();
  });

  mainWindow.loadFile(path.join(__dirname, '..', 'renderer', 'index.html'));

  mainWindow.on('closed', () => {
    terminalService.killAll();
    mainWindow = null;
  });
}

function registerIpcHandlers() {
  ipcMain.handle('ssh:list-hosts', async () => listAllHosts());
  ipcMain.handle('ssh:save-host', async (_event, payload) => saveManualHost(payload));
  ipcMain.handle('ssh:delete-host', async (_event, hostId) => {
    terminalService.kill(hostId);
    return deleteManualHost(hostId);
  });

  ipcMain.handle('ssh:ping-host', async (_event, hostId) => pingHost(hostId));
  ipcMain.handle('ssh:fetch-metrics', async (_event, hostId) => fetchMetrics(hostId));

  ipcMain.handle('term:create', async (event, { sessionId, hostId, cols, rows }) => {
    try {
      return terminalService.createSession({
        sessionId,
        hostId,
        cols,
        rows,
        onData: (data) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('term:data', { sessionId, data });
          }
        },
        onExit: ({ exitCode, signal }) => {
          if (!event.sender.isDestroyed()) {
            event.sender.send('term:exit', { sessionId, exitCode, signal });
          }
        },
      });
    } catch (err) {
      return { ok: false, error: err.message || '无法启动终端会话' };
    }
  });

  ipcMain.on('term:write', (_event, { sessionId, data }) => {
    terminalService.write(sessionId, data);
  });

  ipcMain.on('term:resize', (_event, { sessionId, cols, rows }) => {
    terminalService.resize(sessionId, cols, rows);
  });

  ipcMain.handle('term:kill', async (_event, sessionId) => {
    terminalService.kill(sessionId);
    return { ok: true };
  });

  ipcMain.handle('dialog:pick-key-file', async () => {
    const sshDir = path.join(os.homedir(), '.ssh');
    const defaultPath = fs.existsSync(sshDir) ? sshDir : os.homedir();
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择 SSH 私钥文件（如 id_ed25519、id_rsa、.pem）',
      defaultPath,
      properties: ['openFile', 'showHiddenFiles'],
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true, path: '' };
    }
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle('dialog:pick-file', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择要上传的本地文件或文件夹',
      properties: ['openFile', 'openDirectory'],
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true, path: '' };
    }
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle('dialog:pick-folder', async () => {
    const result = await dialog.showOpenDialog(mainWindow, {
      title: '选择本地保存目录',
      properties: ['openDirectory', 'createDirectory'],
    });
    if (result.canceled || !result.filePaths.length) {
      return { canceled: true, path: '' };
    }
    return { canceled: false, path: result.filePaths[0] };
  });

  ipcMain.handle('scp:list-remote', async (_event, payload) => listRemoteDir(payload));
  ipcMain.handle('scp:upload', async (_event, payload) => uploadFile(payload));
  ipcMain.handle('scp:download', async (_event, payload) => downloadFile(payload));
}

app.whenReady().then(() => {
  createAppMenu();
  registerIpcHandlers();
  createWindow();

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createWindow();
    }
  });
});

app.on('before-quit', () => {
  terminalService.killAll();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});
