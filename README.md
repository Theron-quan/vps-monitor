# 🗼 VPS Monitor

> 一个轻量、克制、**绝不乱连外网**的 macOS 本地 VPS 监控与 SSH 小助手。  
> 不想被花哨的云同步和订阅制绑架？想随时瞄一眼远在大洋彼岸的服务器还活着没？双击点开这盏小灯塔就够了。

---

## 🖼️ 界面预览

**状态监控面板（60 秒自动刷新 + 1 秒实时网速采样）**
![状态监控面板](./docs/screenshots/monitor.png)

**内置 SSH 终端（支持 `Cmd+C` / `Cmd+V` / `Cmd+K` 与 `vim`、`htop`）**
![内置 SSH 终端](./docs/screenshots/terminal.png)

**轻量文件传输（拖拽上传 + 远程目录浏览）**
![轻量文件传输](./docs/screenshots/transfer.png)

---

## ✨ 它能帮你干点啥？

- **🗂️ 左侧主机列表：一眼看清谁在线**
  - 界面里直接点 **`+ 添加`**，支持 **IP + 用户名 + 密码** 或 **导入私钥文件**（不小心误选 `.pub` 公钥时会自动拦住你，绝不让你对着报错怀疑人生）。
  - 同时原生兼容本地 `~/.ssh/config`（自动跳过 `*` 通配符），改完配置点一下刷新就能同步。
  - 实时绿/红状态灯 + 大致延迟，哪台小鸡偷懒掉线一眼抓包。

- **📊 标签 1 · 状态监控（像给服务器做 60 秒一次的轻体检）**
  - 系统发行版、内核版本、开机运行时间（Uptime）
  - CPU 使用率 + Load Average（1 / 5 / 15 分钟）
  - 内存与 Swap 占用进度条
  - 根分区（`/`）硬盘剩余空间
  - 实时上传 / 下载速率（单次刷新内 1 秒差值精准采样）与开机累计总流量
  - 默认 60 秒自动刷新，手痒也可以随时点「立即刷新」。

- **💻 标签 2 · 内置终端（不用再来回切窗口）**
  - 基于 `xterm.js` + `node-pty`，点开即连。
  - 完整支持 macOS 顺手快捷键：`Cmd+C` 复制、`Cmd+V` 粘贴、`Cmd+K` 清屏。
  - 窗口缩放自适应，`vim`、`htop` 等交互式命令丝滑运行。

- **📦 标签 3 · 轻量文件传输（告别盲打路径）**
  - 拖拽本地文件即可上传，或从远程一键下载到本地目录。
  - 内置 **远程文件浏览器**：像用本地访达一样双击进入远程文件夹、单选目标文件，再也不用靠记忆背 `/var/www/...` 路径。

---

## 🔒 安全与“洁癖”原则

这个小工具从第一行代码起就定下了几条死规矩：

1. **绝不引入第三方 SSH 协议库**：底层监控、终端和文件传输一律调用 macOS 系统自带的 `/usr/bin/ssh` 和 `/usr/bin/scp`。
2. **本地加密，不复制私钥**：手动输入的密码通过 Electron 内置的 **macOS 钥匙串（`safeStorage`）** 加密保存（绝不存明文）；私钥登录仅记录 `~/.ssh/` 原文件路径，绝不复制私钥副本到应用目录。
3. **纯本地、零埋点、零云同步**：除了连你自己的 VPS，它不会偷偷给任何外部服务器发一个字节。
4. **模块化 Tab 架构**：以后手痒想加 Docker 管理、常用命令片段，只需在 `src/renderer/js/tabs/` 里新增一个模块即可，不用推倒重来。

---

## 🛠️ 本地开发与打包（macOS）

### 环境准备
- macOS（默认打包目标为 Apple Silicon `arm64`）
- Node.js（推荐 v20+ / v22 LTS）
- Xcode Command Line Tools（编译 `node-pty` 原生模块所需，可执行 `xcode-select --install` 安装）

### 启动本地开发模式
```bash
git clone <你的仓库地址>
cd vps-monitor
npm install
npm run rebuild   # 按当前 Electron 版本编译 node-pty
npm start
```

### 打包成独立 `.app` 软件
```bash
npm run dist
```
几秒后就能在 `dist/mac-arm64/` 下拿到独立的 **`VPS Monitor.app`**，直接拖进「应用程序」文件夹即可双击运行。

> **小贴士**：因为是个人自用本地签名，把 `.app` 拷到另一台 Mac 上首次打开时，如果系统弹出“无法验证开发者”或“已损坏”，在终端跑一句清理隔离属性即可放行：
> ```bash
> xattr -cr "/Applications/VPS Monitor.app"
> ```

---

## 📁 目录结构

```text
vps-monitor/
├── build/                        # 应用图标资源（暖阳小灯塔）
├── src/
│   ├── main/
│   │   ├── index.js              # Electron 主进程、菜单栏与 IPC
│   │   ├── preload.js            # 安全桥接层（contextIsolation）
│   │   └── services/
│   │       ├── hostStore.js      # 主机管理、钥匙串加密与 SSH/SCP 参数构建
│   │       ├── sshConfig.js      # ~/.ssh/config 只读解析器
│   │       ├── monitorService.js # 单条轻量 Linux 指标采集
│   │       ├── terminalService.js# node-pty 会话管理
│   │       └── scpService.js     # /usr/bin/scp 传输与远程目录浏览
│   └── renderer/
│       ├── index.html            # 主界面结构与弹窗
│       ├── styles.css            # 极简暗色主题样式
│       └── js/
│           ├── app.js            # 左侧主机列表与模块化 Tab 路由
│           ├── utils.js          # 单位换算与通用工具
│           └── tabs/
│               ├── monitorTab.js # 状态监控面板
│               ├── terminalTab.js# xterm.js 内置终端
│               └── transferTab.js# 文件传输与远程浏览器
└── package.json
```

---

## 📄 许可协议

个人自用小工具，欢迎按自己的喜好魔改折腾。
