# Windows 迁移检查清单

目标：确认 Windows 电脑能否运行本应用，缺什么装什么。

## ⭐ 离线电脑专用方案（Windows 不联网时用这个）

**Windows 上完全不执行 `npm install`**——依赖已在 Mac 上装好并打进离线包：

```
offline-bundle/
├── serverStatus-offline.zip        ← 拷这个到 Windows（U盘）
│   ├── serverStatus/               完整项目 + node_modules（71 个包，纯 JS，无平台二进制）
│   └── node-v26.14.0-x64.msi       Node.js LTS 安装包（离线安装用）
└── node-v26.14.0-x64.msi           （zip 外也留了一份）
```

步骤：解压 zip 到如 `C:\tools\` → 双击 MSI 装 Node（默认下一步）→ **重开终端** → 进入
`C:\tools\serverStatus` → `npm start`。服务器配置（servers.json，加密）已包含在包里，开箱即用。

注意事项：
- MSI 校验（可选）：`Get-FileHash node-v26.14.0-x64.msi` 对比
  `15733229F9D24A1F152926EC7FE0ECDE91060DF53F260EEF24DDCB24767237C5`
- 应用运行时仍需能连到目标服务器的 22 端口（局域网/专线即可，不需要互联网）
- 若 Windows 是 ARM 架构（非普通 x64），MSI 要换成 arm64 版

## 一、依赖总览（结论先说）

| 层级 | 依赖 | 是否必需 | 说明 |
|---|---|---|---|
| 运行时 | **Node.js ≥ 16**（建议 18/20/22 LTS） | ✅ 必需 | **唯一的底层依赖**，本应用不依赖任何其他系统组件 |
| 包管理 | **npm** | ✅ 必需 | 随 Node.js 安装包自动带上，无需单独装 |
| npm 包 | express、ssh2 及其依赖树 | ✅ 必需 | `npm install` 自动下载（需要网络） |
| 原生编译工具 | Visual Studio Build Tools / node-gyp / Python | ❌ 不需要 | `cpu-features` 是 ssh2 的可选加速模块，编译失败只会出 warning，自动回退纯 JS 实现 |
| 数据库 | 无 | — | 数据全部存本地 JSON 文件（servers.json / config.json） |
| SSH 客户端 | 无 | ❌ 不需要 | ssh2 是纯 Node 实现 SSH 协议，不调用系统的 ssh 命令 |
| 浏览器 | Edge / Chrome（近几年的版本） | ✅ 必需 | 需要 fetch 流式读取（Chrome/Edge 85+ 都支持，Win10 自带的 Edge 没问题） |
| 私钥文件 | 若服务器用密钥认证 | 视情况 | 如 `C:\Users\你的用户名\.ssh\id_ed25519`；纯密码认证则不需要 |
| 网络 | 安装时能访问 npmjs.com；运行时能连服务器 22 端口 | ✅ 必需 | |

## 二、迁移前自检命令（在 PowerShell 或 cmd 里执行）

### 1. 检查 Node.js（最关键）

```powershell
node -v
```

- 输出 `v18.x.x` / `v20.x.x` / `v22.x.x` → ✅ 满足（v16 也行但已停止维护）
- 报错 `'node' 不是内部或外部命令` 或无法识别 → ❌ 需要安装：
  去 https://nodejs.org 下载 **LTS 版 MSI 安装包**，一路默认下一步，
  装完**关掉终端重新打开**再执行 `node -v` 确认。

### 2. 检查 npm

```powershell
npm -v
```

- 有版本号输出（如 `10.x.x`）→ ✅（装了 Node.js 就会有）

### 3. 检查到目标服务器的 SSH 连通性（Windows 10+ 自带 ssh 命令）

```powershell
Test-NetConnection 你的服务器IP -Port 22
```

- `TcpTestSucceeded : True` → ✅ 能连上服务器
- `False` → 检查 Windows 防火墙/公司网络是否封了 22 端口

（也可以用 `ssh -o ConnectTimeout=5 root@你的服务器IP` 直连测试，能出密码提示就是通的）

### 4.（仅密钥认证需要）确认私钥文件在

```powershell
dir $env:USERPROFILE\.ssh\
```

- 有 `id_ed25519` 之类的文件 → ✅（没有的话从 Mac 拷一份过来，或改用密码认证）

## 三、迁移步骤

```powershell
# 0. 假设项目复制到了 C:\tools\serverStatus（不带 node_modules 目录）
cd C:\tools\serverStatus

# 1. 安装依赖（需要联网）
npm install
# ⚠ 出现 cpu-features / node-gyp 相关 warning 是正常的（可选加速模块编译失败，自动回退），不是错误

# 2. 从 Mac 拷贝这两个配置文件到同一目录（可选，带了就不用重新配置）：
#    config.json   —— 全局设置
#    servers.json  —— 加密的服务器列表（加密口令在代码里，跨平台通用，直接能用）

# 3. 语法自检
node --check server.js

# 4. 启动
npm start
# 看到「仪表盘已启动: http://127.0.0.1:3000」即成功

# 5. 浏览器打开 http://127.0.0.1:3000
```

## 四、常见问题

| 现象 | 原因 / 处理 |
|---|---|
| `'node' 不是内部或外部命令` | Node.js 未安装或装完没重开终端；重开终端让 PATH 生效 |
| `npm install` 时一堆 `gyp ERR!` 红字 | cpu-features 可选模块编译失败，**忽略**，只要最后没有 `npm err! code ELIFECYCLE` 级别的失败就能跑 |
| `SSH 连接失败: connect ETIMEDOUT` | Windows 防火墙或网络封了 22 端口，用上面 `Test-NetConnection` 验证 |
| 读取私钥报 `ENOENT` | 私钥路径不对。表单里写 `~\.ssh\id_ed25519` 或完整路径 `C:\Users\xxx\.ssh\id_ed25519` 都可以 |
| 双击 server.js 闪退 | 正常，要用终端 `npm start` 运行 |
| 想让局域网访问 | config.json 里 `listenHost` 改 `0.0.0.0`，并在 Windows 防火墙放行 listenPort（首次启动系统一般会弹窗询问） |

## 五、给这个应用的"体积"一个概念

- 运行时内存：约 60–80 MB
- 磁盘：项目本身几十 KB + node_modules 约 10 MB
- 不写注册表、不装服务、不碰系统目录；卸载 = 删文件夹
