/**
 * Server 脚本仪表盘后端（多服务器版）
 *
 * 原理：
 *   浏览器 ──HTTP──> 本服务(Express) ──SSH(ssh2)──> 多台目标服务器
 *
 *   - 服务器列表保存在本地 servers.json：AES-256-GCM 加密存储（口令写死，可用
 *     环境变量 DASH_ENC_KEY 覆盖），读取时自动解密，文件权限 600，已 gitignore
 *   - 每台服务器维护一条独立 SSH 连接（懒加载 + 断线自动重连）
 *   - POST /api/run  {serverId, command}  在指定服务器上执行任意命令（如 cat、df、sh 脚本），
 *     输出以 NDJSON 流式写回：{type:"start"|"stdout"|"stderr"|"exit"|"error"|"timeout"}
 *   - GET  /api/servers            列出服务器（响应中不含密码）
 *   - POST /api/servers            添加服务器（密码或私钥二选一）
 *   - PUT  /api/servers/:id        编辑服务器（分组/标签/连接信息）
 *   - POST /api/servers/:id/test   测试连接
 *   - DELETE /api/servers/:id      删除服务器
 */
'use strict';

const express = require('express');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { Client } = require('ssh2');
const XLSX = require('xlsx');

// 所有需要保存/备份的数据统一放在 data/ 目录（代码与数据分离：升级时只替换代码，data/ 原样保留）
// DASH_DATA_DIR 可重定向数据目录（如需多实例并行或跑测试）
const DATA_DIR = process.env.DASH_DATA_DIR
  ? path.resolve(process.env.DASH_DATA_DIR)
  : path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');           // 全局设置（端口/超时等，明文）
const SERVERS_PATH = path.join(DATA_DIR, 'servers.json');         // 服务器列表（AES-256-GCM 加密，含密码/密钥路径）
const COMMANDS_PATH = path.join(DATA_DIR, 'quick-commands.json'); // 常用命令（明文）
const HISTORY_PATH = path.join(DATA_DIR, 'command-history.json'); // 每台机器最近 N 条命令历史（明文）
const PIPES_PATH = path.join(DATA_DIR, 'pipelines.json');        // 流水线定义（明文）
const RUNS_PATH = path.join(DATA_DIR, 'run-history.json');       // 流水线运行历史（明文，最近 50 次）
const ALERTS_PATH = path.join(DATA_DIR, 'alerts.json');          // 告警规则 + 告警事件（明文）
const OPS_PATH = path.join(DATA_DIR, 'ops-log.json');            // 操作记录（明文，最近 500 条）
fs.mkdirSync(DATA_DIR, { recursive: true });

// 数据文件读改写串行化：所有 load→改→save 的段落包进队列，避免并发请求互相覆盖
let dataLock = Promise.resolve();
function withDataLock(fn) {
  const run = dataLock.then(fn, fn);
  dataLock = run.then(() => {}, () => {});
  return run;
}

// 旧版散落在项目根目录的配置文件自动迁移进 data/
(function migrateLegacyFiles() {
  [
    [path.join(__dirname, 'config.json'), CONFIG_PATH],
    [path.join(__dirname, 'servers.json'), SERVERS_PATH],
  ].forEach(([from, to]) => {
    try { if (fs.existsSync(from) && !fs.existsSync(to)) fs.renameSync(from, to); } catch (_) {}
  });
})();

// ---------------------------------------------------------------- 全局配置

function loadConfig() {
  const defaults = {
    allowArbitraryCommand: true, // false 时仅允许执行 sh <脚本绝对路径>（受限模式）
    timeoutMs: 300000,
    listenHost: '127.0.0.1',
    listenPort: (process.env.DASH_PORT && parseInt(process.env.DASH_PORT, 10)) || 3000,
    historyLimit: 5,             // 每台服务器保留的命令历史条数
  };
  if (!fs.existsSync(CONFIG_PATH)) return defaults;
  try {
    const cfg = Object.assign(defaults, JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')));
    if (cfg.allowArbitraryCommand === undefined && cfg.allowArbitraryPath !== undefined) {
      cfg.allowArbitraryCommand = !!cfg.allowArbitraryPath; // 兼容旧键名
    }
    return cfg;
  } catch (e) {
    console.error('config.json 解析失败，使用默认值:', e.message);
    return defaults;
  }
}

// ---------------------------------------------------------------- 服务器存储（servers.json，AES-256-GCM 加密）

// 加密口令：默认写死 "1996"，可用环境变量 DASH_ENC_KEY 覆盖
const ENC_SECRET = process.env.DASH_ENC_KEY || '1996';
const ENC_PREFIX = 'enc:v1:';
const encKey = crypto.scryptSync(ENC_SECRET, 'serverStatus/servers.json/v1', 32);

function encryptStr(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', encKey, iv);
  const ct = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return ENC_PREFIX + [iv, tag, ct].map((b) => b.toString('base64')).join(':');
}

// 解密失败（口令不对/文件被篡改）返回 null；非加密格式原样返回（兼容旧明文）
function decryptStr(s) {
  if (typeof s !== 'string' || !s.startsWith(ENC_PREFIX)) return s;
  try {
    const [iv, tag, ct] = s.slice(ENC_PREFIX.length).split(':').map((x) => Buffer.from(x, 'base64'));
    const decipher = crypto.createDecipheriv('aes-256-gcm', encKey, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]).toString('utf8');
  } catch (_) {
    return null;
  }
}

function genId() {
  return 's' + crypto.randomBytes(4).toString('hex');
}

function saveServers(list) {
  // 每台服务器整体加密，只保留 id 明文（用于 URL 寻址）
  const data = {
    version: 2,
    _note: 'AES-256-GCM 加密存储，敏感字段见每条 enc 密文',
    servers: list.map((s) => ({ id: s.id, enc: encryptStr(JSON.stringify(s)) })),
  };
  fs.writeFileSync(SERVERS_PATH, JSON.stringify(data, null, 2));
  try { fs.chmodSync(SERVERS_PATH, 0o600); } catch (_) { /* Windows 等平台无 chmod */ }
}

function loadServers() {
  // 首次升级迁移：servers.json 不存在但旧 config.json 里有单服务器配置
  if (!fs.existsSync(SERVERS_PATH)) {
    const cfg = loadConfig();
    if (cfg.ssh && cfg.ssh.host) {
      const seed = [{
        id: genId(),
        name: `${cfg.ssh.username}@${cfg.ssh.host}`,
        host: cfg.ssh.host,
        port: cfg.ssh.port || 22,
        username: cfg.ssh.username,
        password: cfg.ssh.password || '',
        privateKeyPath: cfg.ssh.privateKeyPath || '',
        passphrase: cfg.ssh.passphrase || '',
        group: '',
        tags: [],
      }];
      saveServers(seed);
      console.log(`已将 config.json 中的服务器迁移到 servers.json（已加密）: ${seed[0].name}`);
      return seed;
    }
    return [];
  }
  let data;
  try {
    data = JSON.parse(fs.readFileSync(SERVERS_PATH, 'utf8'));
  } catch (e) {
    console.error('servers.json 解析失败:', e.message);
    return [];
  }
  const raw = Array.isArray(data.servers) ? data.servers : [];
  const out = [];
  let hadLegacy = false;
  for (const item of raw) {
    if (item && typeof item === 'object' && typeof item.enc === 'string') {
      const json = decryptStr(item.enc);
      if (json === null) {
        console.error(`服务器条目 ${item.id} 解密失败：加密口令不正确或文件损坏，已跳过`);
        continue;
      }
      try { out.push(JSON.parse(json)); } catch (_) { console.error(`服务器条目 ${item.id} 内容损坏，已跳过`); }
    } else if (item && typeof item === 'object') {
      out.push(item); // 旧版明文格式，兼容读取
      hadLegacy = true;
    }
  }
  if (hadLegacy && out.length) {
    saveServers(out); // 旧明文自动升级为加密存储
    console.log('检测到旧版明文 servers.json，已自动加密重写');
  }
  return out;
}

// 对外暴露的服务器信息（绝不包含密码/口令）
function publicServer(s) {
  return {
    id: s.id,
    name: s.name,
    host: s.host,
    port: s.port || 22,
    username: s.username,
    auth: s.password ? 'password' : (s.privateKeyPath ? 'privateKey' : 'none'),
    group: s.group || '',
    tags: Array.isArray(s.tags) ? s.tags : [],
    starred: !!s.starred, // 星标：常用机器做标记（与服务器配置一起加密存储）
    note: s.note || '',
    commands: sanitizeSrvCommands(s.commands),
  };
}

// 标签清洗：接受数组或逗号/分号/空格分隔的字符串，去重、限量
function sanitizeTags(v) {
  let arr = [];
  if (Array.isArray(v)) arr = v;
  else if (typeof v === 'string') arr = v.split(/[,，;；\s]+/);
  return [...new Set(arr.map((t) => String(t).trim()).filter(Boolean))].slice(0, 12);
}

// 本机常用命令清洗：[{name, cmd}]，去空、限量
function sanitizeSrvCommands(v) {
  if (!Array.isArray(v)) return [];
  return v
    .map((c) => ({
      name: String((c && c.name) || '').trim().slice(0, 40),
      cmd: String((c && c.cmd) || '').trim().slice(0, 500),
    }))
    .filter((c) => c.cmd)
    .slice(0, 20);
}

// ---------------------------------------------------------------- SSH 连接池（每台服务器一条连接）

const connections = new Map(); // id -> Promise<Client>

function sshOptionsFor(s) {
  const opts = {
    host: s.host,
    port: s.port || 22,
    username: s.username,
    readyTimeout: 15000,
    keepaliveInterval: 15000,
  };
  if (s.password) {
    opts.password = s.password;
  } else if (s.privateKeyPath) {
    const p = String(s.privateKeyPath).replace(/^~(?=[/\\]|$)/, os.homedir()); // 兼容 ~/ 和 ~\
    opts.privateKey = fs.readFileSync(p); // 私钥只留在后端内存里
    if (s.passphrase) opts.passphrase = s.passphrase;
  }
  return opts;
}

function getConnection(s) {
  connLastUsed.set(s.id, Date.now());
  if (connections.has(s.id)) return connections.get(s.id);
  const p = new Promise((resolve, reject) => {
    const c = new Client();
    let settled = false;
    c.on('ready', () => { settled = true; resolve(c); });
    c.on('error', (err) => {
      connections.delete(s.id);
      if (!settled) reject(new Error(`SSH 连接失败 (${s.name}): ${err.message}`));
    });
    c.on('close', () => connections.delete(s.id));
    try {
      c.connect(sshOptionsFor(s));
    } catch (e) {
      connections.delete(s.id);
      reject(new Error(`配置错误 (${s.name}): ${e.message}`));
    }
  });
  connections.set(s.id, p);
  p.catch(() => {}); // 防止未处理的 Promise 拒绝告警
  return p;
}

function dropConnection(id) {
  if (!connections.has(id)) return;
  connections.get(id).then((c) => { try { c.end(); } catch (_) {} }).catch(() => {});
  connections.delete(id);
}

// 按需连接：闲置超过 10 分钟的连接自动断开，下次使用时重新建立
const connLastUsed = new Map(); // id -> 最后使用时间
const CONN_IDLE_MS = 10 * 60 * 1000;
setInterval(() => {
  const now = Date.now();
  for (const id of [...connections.keys()]) {
    if (now - (connLastUsed.get(id) || now) > CONN_IDLE_MS) {
      dropConnection(id);
      connLastUsed.delete(id);
    }
  }
}, 60 * 1000).unref();

// ---------------------------------------------------------------- 命令校验

// 默认允许任意命令（cat/df/sh ...）；allowArbitraryCommand=false 时进入受限模式，
// 仅允许 `sh <脚本绝对路径>`（路径白名单：文字字符 + . _ - / @，杜绝注入）。
const SAFE_PATH = /^\/[\p{L}\p{N}_.\-\/@]+$/u;

function validateCommand(cfg, command) {
  if (typeof command !== 'string') return '命令必须是字符串';
  const cmd = command.trim();
  if (!cmd) return '命令不能为空';
  if (cmd.length > 4000) return '命令过长（上限 4000 字符）';
  if (cfg.allowArbitraryCommand === false) {
    const m = cmd.match(/^sh\s+(\/[\p{L}\p{N}_.\-\/@]+)$/u);
    if (!m) return '当前为受限模式，仅允许执行：sh <脚本绝对路径>';
    if (/(^|\/)\.\.(\/|$)/.test(m[1])) return '路径中不允许包含 ..';
  }
  return null; // 通过
}

// ---------------------------------------------------------------- Express

const app = express();
app.use(express.json({ limit: '8mb' })); // 文件编辑接口需要更大的请求体

// 访问令牌：设置环境变量 DASH_TOKEN 后，所有请求（API + 页面）需带 x-dash-token 头
// 或 ?token= 参数。页面首次可用 http://host:port/?token=xxx 打开，前端会存 localStorage。
const DASH_TOKEN = process.env.DASH_TOKEN || '';
if (DASH_TOKEN) {
  app.use((req, res, next) => {
    const t = req.get('x-dash-token') || (typeof req.query.token === 'string' ? req.query.token : '');
    if (t === DASH_TOKEN) return next();
    if (req.path.startsWith('/api/')) return res.status(401).json({ error: '缺少或错误的访问令牌' });
    // 页面请求 → 返回输入令牌的引导页
    res.type('html').send(`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="UTF-8">
<title>KoalaServer - 需要令牌</title><style>
body{background:#0f1117;color:#d4d7e0;font:14px/1.6 -apple-system,"PingFang SC",sans-serif;
display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0}
.box{background:#171a23;border:1px solid #2a2f42;border-radius:12px;padding:32px;width:340px}
h2{font-size:16px;margin:0 0 8px}p{color:#7a8099;font-size:12.5px;margin:0 0 16px}
input{width:100%;box-sizing:border-box;background:#1d2130;border:1px solid #2a2f42;border-radius:8px;
color:#d4d7e0;padding:9px 11px;font-size:13px;margin-bottom:10px}
button{width:100%;padding:9px;border-radius:8px;border:none;background:#4f8cff;color:#fff;
font-weight:600;font-size:13px;cursor:pointer}
</style></head><body><div class="box"><h2>🐨 KoalaServer</h2>
<p>本实例已启用访问令牌（DASH_TOKEN），请输入令牌：</p>
<input id="tk" type="password" autofocus><button onclick="
localStorage.setItem('dash-token',document.getElementById('tk').value);
location.href=location.pathname;">进入</button></div></body></html>`);
  });
}

app.use(express.static(path.join(__dirname, 'public')));

// ---- 服务器管理 ----

app.get('/api/servers', (_req, res) => {
  res.json({ servers: loadServers().map(publicServer) });
});

app.post('/api/servers', (req, res) => withDataLock(() => {
  const b = req.body || {};
  const host = String(b.host || '').trim();
  const username = String(b.username || '').trim();
  if (!host) return res.status(400).json({ error: '主机地址不能为空' });
  if (!username) return res.status(400).json({ error: '用户名不能为空' });
  const port = parseInt(b.port, 10) || 22;
  if (!(port >= 1 && port <= 65535)) return res.status(400).json({ error: '端口不合法' });
  const password = String(b.password || '');
  const privateKeyPath = String(b.privateKeyPath || '').trim();
  if (!password && !privateKeyPath) {
    return res.status(400).json({ error: '需要填写密码或私钥路径（二选一）' });
  }
  const list = loadServers();
  const srv = {
    id: genId(),
    name: String(b.name || '').trim() || `${username}@${host}`,
    host, port, username,
    password,
    privateKeyPath: password ? '' : privateKeyPath, // 密码优先时忽略私钥
    passphrase: String(b.passphrase || ''),
    group: String(b.group || '').trim(),
    tags: sanitizeTags(b.tags),
    note: String(b.note || '').trim().slice(0, 200),
    commands: sanitizeSrvCommands(b.commands),
  };
  list.push(srv);
  saveServers(list);
  console.log(`新增服务器: ${srv.name} (${srv.host}:${srv.port})`);
  recordOp({ type: 'server-add', target: srv.name, detail: `${srv.username}@${srv.host}:${srv.port}`, serverIds: [srv.id] });
  res.json({ ok: true, server: publicServer(srv) });
}));

// 编辑服务器（密码留空 = 保持不变）
app.put('/api/servers/:id', (req, res) => withDataLock(() => {
  const list = loadServers();
  const s = list.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: '服务器不存在' });
  const b = req.body || {};
  // 认证方式切换：key 模式清掉旧密码，password 模式清掉旧私钥路径
  if (b.authMode === 'key') s.password = '';
  else if (b.authMode === 'password') s.privateKeyPath = '';
  if (b.host !== undefined) {
    const h = String(b.host).trim();
    if (!h) return res.status(400).json({ error: '主机地址不能为空' });
    s.host = h;
  }
  if (b.username !== undefined) {
    const u = String(b.username).trim();
    if (!u) return res.status(400).json({ error: '用户名不能为空' });
    s.username = u;
  }
  if (b.port !== undefined) {
    const port = parseInt(b.port, 10) || 22;
    if (!(port >= 1 && port <= 65535)) return res.status(400).json({ error: '端口不合法' });
    s.port = port;
  }
  if (b.password !== undefined && b.password !== '') s.password = String(b.password);
  if (b.privateKeyPath !== undefined) s.privateKeyPath = String(b.privateKeyPath).trim();
  if (b.passphrase !== undefined) s.passphrase = String(b.passphrase);
  if (b.name !== undefined) s.name = String(b.name).trim() || `${s.username}@${s.host}`;
  if (b.group !== undefined) s.group = String(b.group).trim();
  if (b.tags !== undefined) s.tags = sanitizeTags(b.tags);
  if (b.note !== undefined) s.note = String(b.note).trim().slice(0, 200);
  if (b.commands !== undefined) s.commands = sanitizeSrvCommands(b.commands);
  if (!s.password && !s.privateKeyPath) {
    return res.status(400).json({ error: '需要密码或私钥路径（二选一）' });
  }
  saveServers(list);
  dropConnection(s.id); // 配置已变，旧连接作废
  recordOp({ type: 'server-edit', target: s.name, detail: `${s.username}@${s.host}:${s.port}`, serverIds: [s.id] });
  res.json({ ok: true, server: publicServer(s) });
}));

app.delete('/api/servers/:id', (req, res) => withDataLock(() => {
  const list = loadServers();
  const next = list.filter((s) => s.id !== req.params.id);
  if (next.length === list.length) return res.status(404).json({ error: '服务器不存在' });
  const removed = list.find((s) => s.id === req.params.id);
  saveServers(next);
  dropConnection(req.params.id);
  recordOp({ type: 'server-del', target: removed ? removed.name : req.params.id, detail: removed ? `${removed.username}@${removed.host}:${removed.port}` : '', serverIds: [req.params.id] });
  res.json({ ok: true });
}));

app.post('/api/servers/:id/test', async (req, res) => {
  const s = loadServers().find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: '服务器不存在' });
  dropConnection(s.id); // 强制新建连接，测的才是当前配置
  try {
    await getConnection(s);
    res.json({ ok: true });
  } catch (e) {
    res.json({ ok: false, error: e.message });
  }
});

// 星标切换：常用机器做标记（随 servers.json 加密存储）
app.post('/api/servers/:id/star', (req, res) => withDataLock(() => {
  const list = loadServers();
  const s = list.find((x) => x.id === req.params.id);
  if (!s) return res.status(404).json({ error: '服务器不存在' });
  s.starred = !s.starred;
  saveServers(list);
  res.json({ ok: true, starred: s.starred });
}));

// ---- Excel 导出 / 导入 ----

// 导出：包含尽量多的还原信息；密码永不导出，仅以 ****** 占位便于导入时参考填写；
// 本机常用命令导出为多行文本，每行「名称|命令」
app.get('/api/servers/export', (_req, res) => {
  const rows = loadServers().map((s) => ({
    '名称': s.name,
    '主机': s.host,
    '端口': s.port || 22,
    '用户名': s.username,
    '认证方式': s.password ? '密码' : (s.privateKeyPath ? '密钥' : ''),
    '密码': s.password ? '******' : '',
    '私钥路径': s.privateKeyPath || '',
    '分组': s.group || '',
    '标签': (Array.isArray(s.tags) ? s.tags : []).join(', '),
    '备注': s.note || '',
    '本机常用命令': (Array.isArray(s.commands) ? s.commands : []).map((c) => `${c.name || ''}|${c.cmd || ''}`).join('\n'),
  }));
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{
    '名称': '', '主机': '', '端口': 22, '用户名': 'root', '认证方式': '密码',
    '密码': '', '私钥路径': '', '分组': '', '标签': '', '备注': '', '本机常用命令': '',
  }]);
  ws['!cols'] = [{ wch: 20 }, { wch: 18 }, { wch: 7 }, { wch: 10 }, { wch: 9 }, { wch: 12 }, { wch: 26 }, { wch: 12 }, { wch: 20 }, { wch: 30 }, { wch: 40 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '服务器');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="servers-${date}.xlsx"`);
  res.send(buf);
});

// 「本机常用命令」列文本 → 命令数组：每行一条，格式 名称|命令（无 | 视为只有命令）
function parseImportCommands(v) {
  return sanitizeSrvCommands(
    String(v || '').split(/\r?\n/).map((ln) => {
      const s = ln.trim();
      const i = s.indexOf('|');
      return i < 0 ? { name: '', cmd: s } : { name: s.slice(0, i), cmd: s.slice(i + 1) };
    })
  );
}

// 导入：还原服务器配置；密码为星号/空白则忽略（走私钥），填了真实密码则使用；
//       与现有服务器 主机+端口+用户名 完全相同的行仍会导入，名称加「重复」前缀
app.post('/api/servers/import', (req, res) => withDataLock(() => {
  const b64 = req.body && req.body.data;
  if (!b64 || typeof b64 !== 'string') return res.status(400).json({ error: '缺少文件内容' });
  let rows;
  try {
    const wb = XLSX.read(Buffer.from(b64, 'base64'), { type: 'buffer' });
    rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  } catch (e) {
    return res.status(400).json({ error: 'Excel 解析失败: ' + e.message });
  }
  if (!rows.length) return res.status(400).json({ error: '表格中没有数据行' });

  const list = loadServers();
  let added = 0, dup = 0, skipped = 0;
  const errors = [];
  for (const row of rows) {
    const host = String(row['主机'] || '').trim();
    const username = String(row['用户名'] || '').trim();
    if (!host || !username) { skipped++; errors.push(`${host || username || '某行'}: 主机/用户名为空`); continue; }
    const port = parseInt(row['端口'], 10) || 22;
    if (!(port >= 1 && port <= 65535)) { skipped++; errors.push(`${host}: 端口不合法`); continue; }
    let password = String(row['密码'] || '').trim();
    if (/^\*+$/.test(password)) password = ''; // 星号占位 = 未填写
    const privateKeyPath = String(row['私钥路径'] || '').trim();
    if (!password && !privateKeyPath) { skipped++; errors.push(`${host}: 密码与私钥路径均为空（密码列星号视为未填）`); continue; }
    let name = String(row['名称'] || '').trim() || `${username}@${host}`;
    const isDup = list.some((s) => s.host === host && (s.port || 22) === port && s.username === username);
    if (isDup) { name = '重复' + name.replace(/^重复/, ''); dup++; }
    list.push({
      id: genId(),
      name, host, port, username,
      password,
      privateKeyPath: password ? '' : privateKeyPath,
      passphrase: '',
      group: String(row['分组'] || '').trim(),
      tags: sanitizeTags(row['标签']),
      note: String(row['备注'] || '').trim().slice(0, 200),
      commands: parseImportCommands(row['本机常用命令']),
    });
    added++;
  }
  if (added) saveServers(list);
  recordOp({ type: 'import', target: 'Excel 导入服务器', detail: `新增 ${added} 台 / 重复 ${dup} 台 / 跳过 ${skipped} 行` });
  res.json({ ok: true, added, dup, skipped, errors });
}));

// ---- 流水线（存 data/pipelines.json）----

const PIPE_CONDS = ['any', 'exit0', 'contains', 'notcontains', 'equals', 'command'];
const STEP_TYPES = ['command', 'file']; // command=执行命令；file=覆盖写入指定文件（内容取运行前预设或配置的默认内容）

// ---------------------------------------------------------------- 变量模板 + cron

// 变量模板：巡检规则命令仍使用内置变量（{{server.ip}} / {{date}} 等，按目标机器逐台替换）。
// 流水线命令/写文件内容为严格模式：只认「基本设置-预设参数」+ {{pipeline.name}}。
// 未识别的占位符原样保留并打日志。
function renderTemplate(tpl, vars) {
  if (typeof tpl !== 'string' || tpl.indexOf('{{') < 0) return tpl;
  return tpl.replace(/\{\{\s*([\w.]+)\s*\}\}/g, (whole, key) => {
    if (Object.prototype.hasOwnProperty.call(vars, key)) return String(vars[key]);
    console.log(`[模板] 未识别的占位符 ${whole}，已原样保留`);
    return whole;
  });
}

function templateVars(s, pipe) {
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return {
    'server.ip': s.host,
    'server.name': s.name,
    'server.id': s.id,
    'server.group': s.group || '未分组',
    'date': `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`,
    'time': `${p2(now.getHours())}:${p2(now.getMinutes())}:${p2(now.getSeconds())}`,
    'pipeline.name': pipe.name,
  };
}

// 日期格式化（与前端预设一致）：YYYY/YY/MM/M/DD/D/HH/H/mm/m/ss/s
function formatDateFmt(fmt, d) {
  d = d || new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return String(fmt || '').replace(/YYYY|YY|MM|M|DD|D|HH|H|mm|m|ss|s/g, (tk) => {
    switch (tk) {
      case 'YYYY': return String(d.getFullYear());
      case 'YY': return String(d.getFullYear()).slice(-2);
      case 'MM': return p2(d.getMonth() + 1);
      case 'M': return String(d.getMonth() + 1);
      case 'DD': return p2(d.getDate());
      case 'D': return String(d.getDate());
      case 'HH': return p2(d.getHours());
      case 'H': return String(d.getHours());
      case 'mm': return p2(d.getMinutes());
      case 'm': return String(d.getMinutes());
      case 'ss': return p2(d.getSeconds());
      case 's': return String(d.getSeconds());
      default: return tk;
    }
  });
}

// 流水线预设参数 → 变量表（严格模式）：
// - date / text 在运行开始时冻结一次（frozenParamVars），保证整次运行取值一致
// - input（运行时输入）取运行请求提交的 paramValues
// - server-ip / server-name / server-group / server-id 按目标机器逐台求值
// - 另提供 {{pipeline.name}}
function frozenParamVars(pipe, inputValues) {
  const out = {};
  (pipe.params || []).forEach((p) => {
    if (p.type === 'text') out[p.name] = p.value || '';
    else if (p.type === 'input') out[p.name] = (inputValues && inputValues[p.name]) || '';
    else if (p.type === 'server-ip' || p.type === 'server-name' || p.type === 'server-group' || p.type === 'server-id') return;
    else out[p.name] = formatDateFmt(p.format || 'YYYY-MM-DD');
  });
  return out;
}
function pipelineParamVars(pipe, s, frozen) {
  const out = Object.assign({ 'pipeline.name': pipe.name }, frozen || {});
  (pipe.params || []).forEach((p) => {
    if (s && p.type === 'server-ip') out[p.name] = s.host;
    else if (s && p.type === 'server-name') out[p.name] = s.name;
    else if (s && p.type === 'server-group') out[p.name] = s.group || '未分组';
    else if (s && p.type === 'server-id') out[p.name] = s.id;
  });
  return out;
}

// 旧内置变量 → 预设参数类型 迁移表（严格模式下让旧流水线行为不变）
const BUILTIN_VAR_TYPES = {
  'server.ip': 'server-ip',
  'server.name': 'server-name',
  'server.id': 'server-id',
  'server.group': 'server-group',
};
// 扫描命令与写文件内容里的旧内置变量占位符，未定义为预设参数的自动补建（幂等）。
// 在 sanitizePipeline 入口与 loadPipelines 加载时都会执行，覆盖 API 保存与磁盘旧数据；
// extraTexts 用于运行时提交的预设模板原文（临时补建，不持久化）。
function migratePipeVars(p, extraTexts) {
  if (!p || !Array.isArray(p.stages)) return false;
  p.params = Array.isArray(p.params) ? p.params : [];
  const defined = new Set(p.params.map((x) => x && x.name).filter(Boolean));
  let changed = false;
  const scan = (txt) => {
    if (typeof txt !== 'string') return;
    const re = /\{\{\s*(server\.(?:ip|name|id|group)|date|time)\s*\}\}/g;
    let m;
    while ((m = re.exec(txt))) {
      const name = m[1];
      if (defined.has(name) || p.params.length >= 20) continue;
      if (BUILTIN_VAR_TYPES[name]) p.params.push({ name, type: BUILTIN_VAR_TYPES[name] });
      else if (name === 'date') p.params.push({ name, type: 'date', format: 'YYYY-MM-DD' });
      else if (name === 'time') p.params.push({ name, type: 'date', format: 'HH:mm:ss' });
      else continue;
      defined.add(name);
      changed = true;
    }
  };
  p.stages.forEach((st) => {
    (st.steps || []).forEach((step) => {
      scan(step.command);
      scan(step.content);
    });
  });
  (extraTexts || []).forEach(scan);
  return changed;
}

// cron 表达式（5 段：分 时 日 月 周）。支持 * 、*/n 、a 、a-b 、a-b/n 、逗号并列。
function parseCronField(spec, min, max) {
  const out = new Set();
  for (const part of String(spec).split(',')) {
    const m = part.match(/^(?:(\*|\d+-\d+|\d+))(?:\/(\d+))?$/);
    if (!m) return null;
    let lo;
    let hi;
    if (m[1] === '*') { lo = min; hi = max; }
    else if (m[1].includes('-')) {
      const [a, b] = m[1].split('-');
      lo = parseInt(a, 10);
      hi = parseInt(b, 10);
      if (lo < min || hi > max || lo > hi) return null;
    } else {
      lo = hi = parseInt(m[1], 10);
      if (lo < min || lo > max) return null;
    }
    const step = m[2] ? parseInt(m[2], 10) : 1;
    if (!(step >= 1)) return null;
    for (let v = lo; v <= hi; v += step) out.add(max === 7 && v === 7 ? 0 : v); // 周字段 7=周日
  }
  return out.size ? out : null;
}

// 返回 { matches(date) } 或 null（表达式不合法）
function compileCron(expr) {
  const parts = String(expr || '').trim().split(/\s+/);
  if (parts.length !== 5) return null;
  const minute = parseCronField(parts[0], 0, 59);
  const hour = parseCronField(parts[1], 0, 23);
  const dom = parseCronField(parts[2], 1, 31);
  const mon = parseCronField(parts[3], 1, 12);
  const dow = parseCronField(parts[4], 0, 7);
  if (!minute || !hour || !dom || !mon || !dow) return null;
  const domStar = parts[2] === '*';
  const dowStar = parts[4] === '*';
  return {
    matches(d) {
      if (!minute.has(d.getMinutes()) || !hour.has(d.getHours())) return false;
      if (!mon.has(d.getMonth() + 1)) return false;
      const dayOk = dom.has(d.getDate());
      const dowOk = dow.has(d.getDay());
      // vixie-cron 语义：日与周均受限时，任一匹配即触发
      if (!domStar && !dowStar) return dayOk || dowOk;
      return dayOk && dowOk;
    },
  };
}

// 从 from 起算接下来 count 次触发时间（分钟粒度，本地时区）；表达式不合法返回 null
function nextCronRuns(expr, from, count = 3) {
  const c = compileCron(expr);
  if (!c) return null;
  const out = [];
  const d = new Date(from);
  d.setSeconds(0, 0);
  d.setMinutes(d.getMinutes() + 1);
  const limit = d.getTime() + 366 * 24 * 60 * 60000;
  while (out.length < count && d.getTime() <= limit) {
    if (c.matches(d)) out.push(new Date(d));
    d.setMinutes(d.getMinutes() + 1);
  }
  return out;
}

function loadPipelines() {
  let list = [];
  try {
    const d = JSON.parse(fs.readFileSync(PIPES_PATH, 'utf8'));
    list = Array.isArray(d) ? d : [];
  } catch (_) { list = []; }
  // 格式迁移：v1/v2(nodes) → v3(stages+target{mode,value}) → v4(target{groups,tags,serverIds})
  let dirty = false;
  list.forEach((p) => {
    if (Array.isArray(p.nodes) && !Array.isArray(p.stages)) {
      const gids = p.serverIds;
      p.stages = p.nodes.map((n) => ({
        id: 'st' + crypto.randomBytes(3).toString('hex'),
        name: n.name || '模块',
        target: n.target || { mode: 'servers', value: gids || [] },
        steps: [{
          id: n.id || 'n' + crypto.randomBytes(3).toString('hex'),
          name: n.name || '步骤1',
          command: n.command || '',
          condition: n.condition || { type: 'any', value: '' },
        }],
      }));
      delete p.nodes;
      delete p.serverIds;
      dirty = true;
    }
    (p.stages || []).forEach((st) => {
      const t = st.target;
      if (t && t.mode) {
        st.target = {
          groups: t.mode === 'group' ? [t.value] : [],
          tags: t.mode === 'tag' ? [t.value] : [],
          serverIds: t.mode === 'servers' ? (Array.isArray(t.value) ? t.value : []) : [],
        };
        dirty = true;
      }
    });
    // v5：严格变量模式迁移——命令/写文件内容里的旧内置变量自动转为预设参数（幂等）
    if (migratePipeVars(p)) dirty = true;
  });
  if (dirty) savePipelines(list);
  return list;
}
function savePipelines(list) {
  fs.writeFileSync(PIPES_PATH, JSON.stringify(list, null, 2));
}

// 运行时解析模块目标：(分组 ∪ 标签 ∪ 指定机器) − 排除机器
function resolvePipeTarget(all, t) {
  t = t || {};
  const groups = Array.isArray(t.groups) ? t.groups.map(String) : [];
  const tags = Array.isArray(t.tags) ? t.tags.map(String) : [];
  const ids = Array.isArray(t.serverIds) ? t.serverIds.map(String) : [];
  const excludeIds = Array.isArray(t.excludeIds) ? t.excludeIds.map(String) : [];
  return all.filter((s) =>
    (groups.includes(s.group || '未分组') ||
      (s.tags || []).some((x) => tags.includes(x)) ||
      ids.includes(s.id)) &&
    !excludeIds.includes(s.id));
}

// 目标校验（流水线模块/统一目标与告警规则共用）：(分组/标签/机器并集 − 排除)，至少选一项
function cleanPipeTarget(tin, label) {
  const all = loadServers();
  const allTagsSrv = [...new Set(all.flatMap((s) => s.tags || []))];
  const allGroupsSrv = [...new Set(all.map((s) => s.group || '未分组'))];
  const clean = (arr, pool) => [...new Set((Array.isArray(arr) ? arr : []).map(String))]
    .filter((x) => pool.includes(x));
  const groups = clean(tin && tin.groups, allGroupsSrv);
  const tags = clean(tin && tin.tags, allTagsSrv);
  const serverIds = clean(tin && tin.serverIds, all.map((s) => s.id));
  if (!groups.length && !tags.length && !serverIds.length) {
    return { error: `${label}：请至少选择一个分组 / 标签 / 机器` };
  }
  const excludeIds = clean(tin && tin.excludeIds, all.map((s) => s.id));
  return { groups, tags, serverIds, excludeIds };
}

function sanitizePipeline(b, existingId) {
  const name = String((b && b.name) || '').trim();
  if (!name) return { error: '流水线名称不能为空' };
  migratePipeVars(b); // 旧内置变量自动转为预设参数（幂等），保证旧数据在新语义下行为不变
  const rawStages = Array.isArray(b && b.stages) ? b.stages : [];
  if (!rawStages.length) return { error: '至少需要一个模块' };
  const validTarget = cleanPipeTarget;

  // 目标模式：unified=整条流水线统一目标；per-stage=各模块分别指定
  const scope = b && b.scope === 'unified' ? 'unified' : 'per-stage';

  // 环境切换（仅统一目标）：开启后手动运行前可先选一套环境目标再执行；定时运行始终用默认目标。
  // 先解析环境：开启且有至少一套有效环境时，允许不设统一默认目标（改为按环境各指定机器）。
  let envSwitch = false;
  let envs = [];
  if (scope === 'unified' && b && b.envSwitch) {
    envSwitch = true;
    const rawEnvs = Array.isArray(b.envs) ? b.envs : [];
    for (const e0 of rawEnvs) {
      const ename = String((e0 && e0.name) || '').trim();
      if (!ename) return { error: '环境名称不能为空' };
      if (ename.length > 30) return { error: `环境「${ename}」名称过长（上限 30 字符）` };
      const et = validTarget(e0 && e0.target, `环境「${ename}」目标`);
      if (et.error) return et;
      envs.push({ id: String((e0 && e0.id) || '') || 'env' + crypto.randomBytes(3).toString('hex'), name: ename, target: et });
      if (envs.length >= 10) break;
    }
  }

  let pipelineTarget = null;
  if (scope === 'unified') {
    const pt = validTarget(b.target, '流水线统一目标');
    if (pt.error) {
      if (envSwitch && envs.length) {
        // 无统一默认目标：运行时必选一套环境
        pipelineTarget = { groups: [], tags: [], serverIds: [], excludeIds: [] };
      } else {
        return pt;
      }
    } else {
      pipelineTarget = pt;
    }
  }

  const stages = [];
  for (let si = 0; si < rawStages.length; si++) {
    const st = rawStages[si] || {};
    const label = `模块 ${si + 1}`;
    const t = scope === 'per-stage'
      ? validTarget(st.target, label)
      : (st.target || { groups: [], tags: [], serverIds: [] }); // 统一模式下模块目标不启用、不校验
    if (t.error) return t;
    const rawSteps = Array.isArray(st.steps) ? st.steps : [];
    if (!rawSteps.length) return { error: `${label}：至少需要一个步骤` };
    const steps = [];
    for (let i = 0; i < rawSteps.length; i++) {
      const n = rawSteps[i] || {};
      const type = STEP_TYPES.includes(n.type) ? n.type : 'command';
      let filePath = '';
      let content = '';
      if (type === 'file') {
        filePath = String(n.filePath || '').trim();
        if (!validFilePath(filePath)) {
          return { error: `${label} 步骤 ${i + 1}：目标文件路径不合法（需以 / 开头的绝对路径）` };
        }
        content = typeof n.content === 'string' ? n.content : '';
        if (Buffer.byteLength(content, 'utf8') > FILE_MAX_WRITE) {
          return { error: `${label} 步骤 ${i + 1}：默认内容过大（写入上限 5MB）` };
        }
      }
      const command = String(n.command || '').trim();
      if (type === 'command' && !command) return { error: `${label} 步骤 ${i + 1}：命令不能为空` };
      // 执行前可修改预设：点「运行」时先统一收集（命令=确认/修改默认命令；写文件=填写覆盖内容），
      // 运行过程中不再暂停等待。未勾选的写文件步骤按这里保存的默认内容直接写入。
      const editable = !!n.editable;
      if (type === 'file' && !editable && !content) {
        return { error: `${label} 步骤 ${i + 1}：写文件步骤未勾选「执行前可修改预设」时，需填写默认写入内容` };
      }
      // 写文件步骤成功即写入，不参与成功条件判断
      const condType = type === 'file' ? 'any'
        : (PIPE_CONDS.includes(n.condition && n.condition.type) ? n.condition.type : 'any');
      let value = String((n.condition && n.condition.value) || '').trim();
      if ((condType === 'contains' || condType === 'notcontains' || condType === 'equals' || condType === 'command') && !value) {
        return { error: `${label} 步骤 ${i + 1}：该成功条件需要填写判断内容` };
      }
      if (condType === 'any' || condType === 'exit0') value = '';
      // 步骤级超时/重试：默认 0 = 不启用（沿用全局超时、失败即止）
      const timeoutMs = (n.timeoutMs === undefined || n.timeoutMs === null || n.timeoutMs === '')
        ? 0 : parseInt(n.timeoutMs, 10);
      if (isNaN(timeoutMs) || timeoutMs < 0 || timeoutMs > 86400000) {
        return { error: `${label} 步骤 ${i + 1}：步骤超时不合法（1 秒 ~ 24 小时）` };
      }
      const retries = (n.retries === undefined || n.retries === null || n.retries === '')
        ? 0 : parseInt(n.retries, 10);
      if (isNaN(retries) || retries < 0 || retries > 10) {
        return { error: `${label} 步骤 ${i + 1}：重试次数不合法（0 ~ 10）` };
      }
      steps.push({
        id: String(n.id || '') || 'n' + crypto.randomBytes(3).toString('hex'),
        name: String(n.name || '').trim() || '步骤' + (i + 1),
        type,
        command: type === 'command' ? command : '',
        filePath: type === 'file' ? filePath : '',
        content: type === 'file' ? content : '',
        editable,
        timeoutMs: type === 'command' && timeoutMs > 0 ? timeoutMs : 0,
        retries: retries > 0 ? retries : 0,
        breakpoint: !!n.breakpoint, // 断点：手动运行时该步全部机器完成后暂停，等待人工确认
        condition: { type: condType, value },
      });
    }
    stages.push({
      id: String(st.id || '') || 'st' + crypto.randomBytes(3).toString('hex'),
      name: String(st.name || '').trim() || '模块' + (si + 1),
      target: t,
      steps,
    });
  }
  // 定时（cron，可留空）：留空 = 不定时；填了必须能被解析
  const schedule = String((b && b.schedule) || '').trim();
  if (schedule && !compileCron(schedule)) {
    return { error: '定时表达式不合法（需 5 段 cron：分 时 日 月 周，如 0 3 * * *）' };
  }
  // 断点步骤与定时调度互斥：断点需要运行时人工确认，定时触发无人在场
  if (schedule && stages.some((st) => st.steps.some((x) => x.breakpoint))) {
    return { error: '包含断点步骤的流水线不支持定时调度（断点需运行时人工确认）' };
  }
  // 预设参数：命令/写文件内容里 {{参数名}} 引用；date 按格式取运行时值，text 固定值，
  // server-ip/name/group/id 运行时按目标机器求值
  const params = [];
  const seenNames = new Set();
  for (const p0 of (Array.isArray(b && b.params) ? b.params : [])) {
    const name = String((p0 && p0.name) || '').trim();
    if (!name) continue;
    if (!/^[\w.]{1,40}$/.test(name)) {
      return { error: `参数名「${name}」不合法（仅限字母 / 数字 / 下划线 / 点）` };
    }
    if (seenNames.has(name)) return { error: `参数名「${name}」重复` };
    seenNames.add(name);
    if (p0 && p0.type === 'text') {
      params.push({ name, type: 'text', value: String(p0.value || '').slice(0, 200) });
    } else if (p0 && ['server-ip', 'server-name', 'server-group', 'server-id'].includes(p0.type)) {
      params.push({ name, type: p0.type });
    } else if (p0 && p0.type === 'input') {
      // 运行时手动填写（点「运行」时收集）；note=填写提示，运行弹窗展示给执行人
      params.push({ name, type: 'input', note: String(p0.note || '').slice(0, 100) });
    } else {
      const format = String((p0 && p0.format) || 'YYYY-MM-DD').slice(0, 60);
      if (!/YYYY|MM|DD|HH|mm|ss/.test(format)) {
        return { error: `参数「${name}」的日期格式需包含 YYYY / MM / DD / HH / mm / ss 等占位符` };
      }
      params.push({ name, type: 'date', format });
    }
    if (params.length >= 20) break;
  }
  // 「运行时输入」参数同样需要人工填写，与定时调度互斥（否则定时触发只能以空值替换）
  if (schedule && params.some((x) => x.type === 'input')) {
    return { error: '包含「运行时输入」参数的流水线不支持定时调度（参数需运行时人工填写）' };
  }
  // 结果高亮：关键词或正则（集中展示与历史详情中高亮 + 计数）
  const highlights = [];
  for (const h0 of (Array.isArray(b && b.highlights) ? b.highlights : [])) {
    const pattern = String((h0 && h0.pattern) || '').trim();
    if (!pattern) continue;
    if (pattern.length > 80) return { error: '高亮规则过长（上限 80 字符）' };
    if (h0 && h0.regex) {
      try { new RegExp(pattern); } catch (e) {
        return { error: `高亮正则不合法：${pattern}` };
      }
    }
    highlights.push({ pattern, regex: !!(h0 && h0.regex) });
    if (highlights.length >= 20) break;
  }
  return { pipeline: { id: existingId || genId(), name, scope, target: pipelineTarget, envSwitch, envs: envSwitch ? envs : [], schedule, alertOnFail: !!(b && b.alertOnFail), params, highlights, stages, updatedAt: new Date().toISOString() } };
}

app.get('/api/pipelines', (_req, res) => {
  res.json({ pipelines: loadPipelines() });
});

app.post('/api/pipelines', (req, res) => withDataLock(() => {
  const r = sanitizePipeline(req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  const list = loadPipelines();
  list.push(r.pipeline);
  savePipelines(list);
  recordOp({ type: 'pipeline-save', target: r.pipeline.name, detail: '新建流水线' });
  res.json({ ok: true, pipeline: r.pipeline });
}));

app.put('/api/pipelines/:id', (req, res) => withDataLock(() => {
  const list = loadPipelines();
  const idx = list.findIndex((p) => p.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: '流水线不存在' });
  const r = sanitizePipeline(req.body, list[idx].id);
  if (r.error) return res.status(400).json({ error: r.error });
  list[idx] = r.pipeline;
  savePipelines(list);
  recordOp({ type: 'pipeline-save', target: r.pipeline.name, detail: '编辑流水线' });
  res.json({ ok: true, pipeline: r.pipeline });
}));

app.delete('/api/pipelines/:id', (req, res) => withDataLock(() => {
  const list = loadPipelines();
  const next = list.filter((p) => p.id !== req.params.id);
  if (next.length === list.length) return res.status(404).json({ error: '流水线不存在' });
  const removed = list.find((p) => p.id === req.params.id);
  savePipelines(next);
  recordOp({ type: 'pipeline-del', target: removed ? removed.name : req.params.id, detail: '删除流水线' });
  res.json({ ok: true });
}));

// 告警中心「流水线失败告警」开关：只翻转 alertOnFail 一个字段。
// 不走整对象 PUT，避免把页面加载时的旧流水线对象覆盖回去（会丢掉别处新保存的
// 高亮规则/参数/模块等——历史上高亮规则"保存后丢失"的根因）。
app.put('/api/pipelines/:id/alert-onfail', (req, res) => withDataLock(() => {
  const list = loadPipelines();
  const p = list.find((x) => x.id === req.params.id);
  if (!p) return res.status(404).json({ error: '流水线不存在' });
  p.alertOnFail = !!(req.body && req.body.on);
  p.updatedAt = new Date().toISOString();
  savePipelines(list);
  res.json({ ok: true, alertOnFail: p.alertOnFail });
}));

// cron 表达式预览（编辑器「下次运行时间」/ 定时任务页用）
app.get('/api/cron/preview', (req, res) => {
  const expr = String(req.query.expr || '');
  const count = Math.min(Math.max(parseInt(req.query.count, 10) || 3, 1), 10);
  const next = nextCronRuns(expr, new Date(), count);
  if (!next) return res.status(400).json({ error: '表达式不合法（需 5 段 cron：分 时 日 月 周）' });
  res.json({ ok: true, next: next.map((d) => d.toISOString()) });
});

// 单条命令执行（供流水线节点使用）；input 非空则写入远端命令 stdin；
// onStream 拿到底层 stream 引用（调用方可登记，用于中止时关闭远端命令）
function pipeExec(conn, command, input, timeoutMs, onChunk, onStream) {
  return new Promise((resolve) => {
    conn.exec(command, (err, stream) => {
      if (err) return resolve({ error: err.message });
      if (onStream) onStream(stream);
      let out = '';
      let code = null;
      let timedOut = false;
      stream.setEncoding('utf8');
      stream.stderr.setEncoding('utf8');
      const timer = setTimeout(() => { timedOut = true; stream.close(); }, timeoutMs || 300000);
      stream.on('data', (d) => {
        out += d;
        if (out.length > 200000) out = out.slice(-200000);
        if (onChunk) onChunk('stdout', d);
      });
      stream.stderr.on('data', (d) => {
        out += d;
        if (onChunk) onChunk('stderr', d);
      });
      if (input) { stream.write(input); stream.end(); }
      stream.on('exit', (c) => { code = c; });
      stream.on('close', () => {
        clearTimeout(timer);
        resolve({ code, out, timedOut });
      });
    });
  });
}

// 登录 shell 包装：ssh exec 到远端是「非登录 + 非交互」shell（$SHELL -c 命令），
// /etc/profile、~/.bash_profile、~/.zprofile 等不会加载，自装命令（如 mysql）常因 PATH
// 不含其目录而 command not found。包一层「${SHELL:-/bin/bash} -lc '命令'」让远端先按
// 登录 shell 跑 profile 再执行原命令；单引号按 '\'' 规则转义，保证内层收到的原文不变。
function wrapLoginShell(cmd) {
  return '${SHELL:-/bin/bash} -lc ' + "'" + String(cmd).replace(/'/g, "'\\''") + "'";
}

// SFTP 覆盖写入远端文件（不存在则新建，存在则保持原权限）——流水线「写文件」步骤使用
function sftpWriteFile(server, conn, p, content) {
  return new Promise((resolve) => {
    conn.sftp((err, sftp) => {
      if (err) {
        // 通道配额耗尽（MaxSessions 泄漏）时强制重连自愈
        if (/channel open failure/i.test(String(err.message))) dropConnection(server.id);
        return resolve({ error: 'SFTP 打开失败: ' + err.message });
      }
      const done = (fn) => { try { sftp.end(); } catch (_) {} fn(); };
      sftp.stat(p, (err2, st) => {
        if (err2) {
          // 文件不存在 → 新建
          return sftp.writeFile(p, content, (errW) => {
            if (errW) return done(() => resolve({ error: '写入失败: ' + errW.message }));
            done(() => resolve({ size: Buffer.byteLength(content, 'utf8'), created: true }));
          });
        }
        if (st.isDirectory()) return done(() => resolve({ error: '这是一个目录，不能写入' }));
        sftp.writeFile(p, content, (errW) => {
          if (errW) return done(() => resolve({ error: '写入失败: ' + errW.message }));
          sftp.chmod(p, st.mode & 0o7777, () => {
            done(() => resolve({ size: Buffer.byteLength(content, 'utf8'), created: false }));
          });
        });
      });
    });
  });
}

// 同一流水线同时只允许一个运行实例（防误双击把目标机命令跑两遍）；value=本次运行 id
const runningPipes = new Map();
// 断点等待中的人工确认路由：runId -> { resolve, pipeId }
const runConfirms = new Map();

// 执行一次流水线（HTTP 手动运行与定时调度共用；CI/CD 语义：模块间串行 →
// 模块内在目标机器上并行 → 每台机器内步骤串行）。
// - res 非 null：NDJSON 流式写回，客户端断开即中止（SIGTERM 远端命令后关通道）
// - res 为 null：定时调度（无人值守），跳过预设收集、按默认值执行，不可中途停止
// - presetMap：stepId -> 值（手动运行前收集的预设；调度传空 Map）
// 命令与写文件内容先套用预设，再按目标机器做变量模板替换。每次运行（含中止/失败/跳过）落档。
// 返回 'ok' | 'fail' | 'aborted'。
async function executePipelineRun(pipe, presetMap, opts) {
  const res = opts && opts.res;
  const trigger = (opts && opts.trigger) || 'manual';
  const cfg = loadConfig();
  const all = loadServers();
  // 环境切换：手动运行可传入某套环境的 target 覆盖默认统一目标（定时运行不传，用默认）
  const effTarget = (opts && opts.target) || (pipe.scope === 'unified' ? pipe.target : null);
  const unified = pipe.scope === 'unified' && effTarget;
  const stagesInfo = pipe.stages.map((st) => ({
    name: st.name,
    steps: st.steps.map((x) => ({ name: x.name, type: x.type || 'command', editable: !!x.editable })),
    targets: (unified ? resolvePipeTarget(all, effTarget) : resolvePipeTarget(all, st.target)).map((s) => s.id),
  }));
  const unionServers = [];
  stagesInfo.forEach((si) => si.targets.forEach((id) => {
    if (!unionServers.some((s) => s.id === id)) {
      const s = all.find((x) => x.id === id);
      if (s) unionServers.push(s);
    }
  }));

  const runT0 = Date.now();
  // 运行时提交的预设模板原文若用了旧内置变量，也临时补建参数（克隆后迁移，不落盘），
  // 保证「预设值参与替换」的旧语义在严格模式下不变
  const runPipe = Object.assign({}, pipe, { params: [...(pipe.params || [])] });
  migratePipeVars(runPipe, [...presetMap.values()]);
  const runParamVars = frozenParamVars(runPipe, opts && opts.inputValues); // 预设参数冻结值（date/text/input 按运行时刻取一次）
  const stepById = new Map();
  pipe.stages.forEach((st) => st.steps.forEach((x) => stepById.set(x.id, x)));
  // 预设快照（模板原文；文件内容只记字节数）
  const presetsSnap = [];
  presetMap.forEach((v, k) => {
    const st = stepById.get(k);
    presetsSnap.push({
      step: st ? st.name : k,
      value: (st && st.type === 'file') ? `<<${Buffer.byteLength(v, 'utf8')} 字节>>` : v,
    });
  });
  // 运行时输入参数的本次取值（留档可追溯）
  Object.entries((opts && opts.inputValues) || {}).forEach(([k, v]) => {
    presetsSnap.push({ step: `参数 ${k}`, value: String(v) });
  });
  const runId = (opts && opts.runId) || 'r' + crypto.randomBytes(5).toString('hex');
  const runRec = {
    id: runId,
    pipelineId: pipe.id,
    pipelineName: pipe.name,
    startedAt: new Date().toISOString(),
    finishedAt: '',
    durationMs: 0,
    status: 'running',
    trigger, // manual=手动 | schedule=定时
    env: (opts && opts.envName) || '', // 环境切换：本次运行选用的环境名（空=默认目标）
    servers: unionServers.map((s) => ({ id: s.id, name: s.name })),
    presets: presetsSnap,
    results: [],   // { serverId, serverName, stage, step, name, type, command?, filePath?, ok, reason, code, durationMs, attempt }
    outputs: {},   // serverId -> 输出尾部（每台最多 4KB）
  };

  if (!unionServers.length) {
    if (res && !res.headersSent) {
      return res.status(400).json({ error: '没有可执行的目标机器（标签/分组可能无匹配）' });
    }
    // 调度路径：无目标也落一条失败档案
    runRec.status = 'fail';
    runRec.finishedAt = new Date().toISOString();
    runRec.note = '目标机器为空（标签/分组没有匹配）';
    try { saveRunRecord(runRec); } catch (_) {}
    return 'fail';
  }

  runningPipes.set(pipe.id, runRec.id);
  const stepT0 = new Map(); // 'sid:si:i' -> 本次尝试开始时间
  let finalStatus = null;  // 'ok' | 'fail'；中止时保持 null
  let recSaved = false;
  const saveRec = () => {
    if (recSaved) return;
    recSaved = true;
    runRec.status = finalStatus || 'aborted';
    runRec.finishedAt = new Date().toISOString();
    runRec.durationMs = Date.now() - runT0;
    try { saveRunRecord(runRec); } catch (e) { console.error('运行历史写入失败:', e.message); }
    recordOp({
      type: 'pipeline-run',
      source: runRec.trigger,
      target: runRec.pipelineName,
      detail: `运行${runRec.status === 'ok' ? '成功' : runRec.status === 'fail' ? '失败' : runRec.status === 'skipped' ? '跳过' : '中止'}`
        + `${runRec.env ? ` · 环境「${runRec.env}」` : ''}${runRec.note ? ` · ${runRec.note}` : ''}`,
      serverIds: (runRec.servers || []).map((x) => x.id),
    });
    // 站内告警事件：失败产生/聚合，成功则标记恢复（仅勾了 alertOnFail 的流水线）
    if (pipe.alertOnFail) {
      if (finalStatus === 'fail') {
        const firstFail = (runRec.results || []).find((x) => !x.ok);
        const detail = firstFail
          ? `${firstFail.serverName} 模块${firstFail.stage + 1}·步骤${firstFail.step + 1}「${firstFail.name}」: ${firstFail.reason}`
          : '运行失败';
        bumpAlertEvent('pipeline', pipe.id, `流水线「${pipe.name}」运行失败`,
          `${detail}${runRec.trigger === 'schedule' ? '（定时触发）' : ''}`, { runId: runRec.id });
      } else if (finalStatus === 'ok') {
        recoverAlertEvent('pipeline', pipe.id);
      }
    }
  };

  if (res) {
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
  }

  let aborted = false;
  let pendingConfirm = null; // 断点等待中的人工确认句柄（客户端断开时以 abort 唤醒，防挂死）
  // 在途远端命令流：客户端断开（停止/关页）时逐个关闭，避免孤儿进程
  const activeStreams = new Set();
  const trackStream = (st) => {
    activeStreams.add(st);
    st.on('close', () => activeStreams.delete(st));
  };
  if (res) {
    res.on('close', () => {
      aborted = true;
      runningPipes.delete(pipe.id);
      if (pendingConfirm) { try { pendingConfirm.resolve('abort'); } catch (_) {} }
      // 先给远端进程发 SIGTERM（真实服务器上 sshd 会转发信号），再关闭通道
      activeStreams.forEach((st) => {
        try { st.signal('TERM'); } catch (_) {}
        try { st.close(); } catch (_) {}
      });
      activeStreams.clear();
      saveRec();
    });
  }
  const send = res
    ? (obj) => { if (!aborted) { try { res.write(JSON.stringify(obj) + '\n'); } catch (_) {} } }
    : () => {};
  // 输出尾部采集（历史档案用，每台机器最多 8KB）
  const captureOut = (sid, d) => {
    const cur = runRec.outputs[sid] || '';
    runRec.outputs[sid] = (cur + d).slice(-8192);
  };

  send({ type: 'run-start', pipeline: pipe.name, servers: unionServers.map(publicServer), stages: stagesInfo });

  // 步骤计时 + 结果落档（attempt = 最终成功/失败发生在第几次尝试）
  const noteStart = (sid, si, i) => stepT0.set(sid + ':' + si + ':' + i, Date.now());
  const noteResult = (s, si, i, step, extra, ok, reason, code, attempt) => {
    const key = s.id + ':' + si + ':' + i;
    runRec.results.push({
      serverId: s.id,
      serverName: s.name,
      stage: si,
      step: i,
      name: step.name,
      type: step.type || 'command',
      command: step.type === 'file' ? undefined : extra,
      filePath: step.type === 'file' ? step.filePath : undefined,
      ok, reason: String(reason || '').slice(0, 300), code: code == null ? null : code,
      durationMs: Date.now() - (stepT0.get(key) || Date.now()),
      attempt: attempt || 1,
    });
  };

  // 单台机器执行单个步骤（含预设/变量替换/重试/超时/成功条件判断）；返回 true=该机继续后续步骤。
  // 由步骤下标外层循环调用：同一模块内所有存活机器并行执行同一步骤后进入下一步；
  // 失败的机器跳过本模块剩余步骤、其余机器继续（与旧版「每机独立串行」的可观测结果一致）。
  const runStepOnServer = async (a, stage, si, i) => {
    if (aborted) return false;
    const s = a.s;
    const conn = a.conn;
    const vars = a.vars;
    const step = stage.steps[i];

    // 勾选了「执行前可修改预设」的步骤优先采用运行前提交的版本，再做变量替换
    const preset = step.editable && presetMap.has(step.id) ? presetMap.get(step.id) : null;
    // 步骤级超时/重试：默认 0 = 不启用（沿用全局超时、失败即止）
    const attempts = step.retries > 0 ? step.retries + 1 : 1;
    const timeoutMs = step.timeoutMs > 0 ? step.timeoutMs : (cfg.timeoutMs || 300000);

    if (step.type === 'file') {
      // 覆盖写入目标文件（SFTP，不经 shell）；内容取预设，未勾选则取配置的默认内容
      const content = renderTemplate(preset != null ? preset : (step.content || ''), vars);
      let ok = false;
      let reason = '';
      for (let attempt = 1; attempt <= attempts; attempt++) {
        if (aborted) return false;
        noteStart(s.id, si, i);
        send({ type: 'node-start', serverId: s.id, stage: si, step: i, filePath: step.filePath, attempt: attempt > 1 ? attempt : undefined });
        const w = await sftpWriteFile(s, conn, step.filePath, content);
        ok = !w.error;
        reason = w.error || `已覆盖写入 ${w.size} 字节`;
        if (ok || attempt >= attempts) {
          send({ type: 'node-result', serverId: s.id, stage: si, step: i, ok, reason, code: null });
          noteResult(s, si, i, step, null, ok, reason, null, attempt);
          break;
        }
        send({ type: 'node-retry', serverId: s.id, stage: si, step: i, attempt, reason });
      }
      if (!ok) {
        send({ type: 'stage-fail', serverId: s.id, stage: si, step: i });
        return false;
      }
      return true;
    }

    const runCommand = renderTemplate(preset != null ? preset : step.command, vars);
    let ok = false;
    let reason = '';
    let rcode = null;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      if (aborted) return false;
      noteStart(s.id, si, i);
      send({ type: 'node-start', serverId: s.id, stage: si, step: i, command: step.editable ? runCommand : undefined, attempt: attempt > 1 ? attempt : undefined });
      const r = await pipeExec(conn, wrapLoginShell(runCommand), null, timeoutMs,
        (k, d) => { send({ type: k, serverId: s.id, stage: si, step: i, data: d }); captureOut(s.id, d); },
        trackStream);
      const c = step.condition || { type: 'any' };
      ok = true;
      reason = '';
      rcode = r.code == null ? null : r.code;
      if (r.error) { ok = false; reason = r.error; }
      else if (r.timedOut) { ok = false; reason = `超过 ${timeoutMs}ms 超时`; }
      else if (c.type === 'exit0') { ok = r.code === 0; reason = `exit ${r.code}`; }
      else if (c.type === 'contains') { ok = r.out.includes(c.value); if (!ok) reason = `输出未包含「${c.value}」`; }
      else if (c.type === 'notcontains') { ok = !r.out.includes(c.value); if (!ok) reason = `输出包含了「${c.value}」`; }
      else if (c.type === 'equals') { ok = r.out.trim() === c.value.trim(); if (!ok) reason = '输出不等于指定内容'; }
      else if (c.type === 'command') {
        send({ type: 'node-check', serverId: s.id, stage: si, step: i, command: c.value });
        const chk = await pipeExec(conn, wrapLoginShell(c.value), r.out, 60000, null, trackStream);
        ok = !chk.error && !chk.timedOut && chk.code === 0;
        reason = chk.error || (chk.timedOut ? '判断命令超时' : `判断命令 exit ${chk.code}`);
      }
      if (ok || attempt >= attempts) {
        send({ type: 'node-result', serverId: s.id, stage: si, step: i, ok, reason, code: rcode });
        noteResult(s, si, i, step, runCommand, ok, reason, rcode, attempt);
        break;
      }
      send({ type: 'node-retry', serverId: s.id, stage: si, step: i, attempt, reason });
    }
    if (!ok) {
      send({ type: 'stage-fail', serverId: s.id, stage: si, step: i });
      return false;
    }
    return true;
  };

  const participated = new Set();
  try {
    for (let si = 0; si < pipe.stages.length; si++) {
      if (aborted) {
        if (res) res.end();
        saveRec();
        return finalStatus || 'aborted';
      }
      const stage = pipe.stages[si];
      const targets = unified ? resolvePipeTarget(all, effTarget) : resolvePipeTarget(all, stage.target);
      if (!targets.length) {
        finalStatus = 'fail';
        send({ type: 'node-empty', stage: si, name: stage.name, message: '目标机器为空（标签/分组没有匹配的服务器）' });
        participated.forEach((sid) => send({ type: 'chain-stop', serverId: sid, failedStage: si }));
        send({ type: 'run-done' });
        if (res) res.end();
        saveRec();
        return finalStatus;
      }
      targets.forEach((s) => participated.add(s.id));

      // 每台机器开一条连接 + 各自的变量表；连接失败的机器本模块所有步骤直接落失败结果
      let stageOk = true;
      const alive = [];
      await Promise.all(targets.map(async (s) => {
        let conn;
        try {
          conn = await getConnection(s);
        } catch (e) {
          stage.steps.forEach((st, i2) => {
            send({ type: 'node-result', serverId: s.id, stage: si, step: i2, ok: false, reason: e.message, code: null });
            noteResult(s, si, i2, st, st.command, false, e.message, null, 1);
          });
          if (!aborted) stageOk = false;
          return;
        }
        alive.push({ s, conn, vars: pipelineParamVars(runPipe, s, runParamVars) });
      }));
      for (let i = 0; i < stage.steps.length && alive.length; i++) {
        const step = stage.steps[i];
        const oks = await Promise.all(alive.map((a) => runStepOnServer(a, stage, si, i)));
        for (let k = alive.length - 1; k >= 0; k--) {
          if (!oks[k]) {
            if (!aborted) stageOk = false;
            alive.splice(k, 1); // 失败/中止的机器不再执行本模块剩余步骤
          }
        }
        // 断点：所有存活机器完成该步骤后暂停，等待人工确认继续/终止（仅手动运行；调度路径不暂停）
        if (step.breakpoint && res && !aborted && alive.length) {
          const summary = runRec.results
            .filter((x) => x.stage === si && x.step === i)
            .map((x) => `${x.serverName}: ${x.ok ? '成功' : '失败 ' + (x.reason || '')}`)
            .join('\n')
            .slice(0, 2000);
          send({ type: 'confirm-wait', runId: runRec.id, stage: si, step: i, stepName: step.name, summary });
          let confirmResolve = null;
          const paused = new Promise((r2) => { confirmResolve = r2; });
          pendingConfirm = { resolve: confirmResolve };
          runConfirms.set(runRec.id, { resolve: confirmResolve, pipeId: pipe.id });
          const action = await paused; // 'resume' | 'abort'（客户端断开也会以 abort 唤醒，防挂死）
          pendingConfirm = null;
          runConfirms.delete(runRec.id);
          send({ type: 'confirm-resumed', runId: runRec.id, action });
          if (action === 'abort') {
            // 人工终止：客户端仍在线，先把收尾事件发完再置 aborted（send 会抑制中止后的事件）
            runRec.note = `在断点「${step.name}」处手动终止`;
            participated.forEach((sid) => send({ type: 'chain-stop', serverId: sid, failedStage: si }));
            send({ type: 'run-done' });
            aborted = true;
            if (res) res.end();
            saveRec();
            return 'aborted';
          }
        }
      }
      if (!stageOk || aborted) {
        finalStatus = aborted ? null : 'fail'; // 中止不算失败
        participated.forEach((sid) => send({ type: 'chain-stop', serverId: sid, failedStage: si }));
        send({ type: 'run-done' });
        if (res) res.end();
        saveRec();
        return finalStatus || 'aborted';
      }
    }
  } finally {
    runningPipes.delete(pipe.id); // 正常结束/失败/中止统一清理运行锁（定时路径没有 res.close 可依赖）
  }
  finalStatus = 'ok';
  participated.forEach((sid) => send({ type: 'chain-done', serverId: sid }));
  send({ type: 'run-done' });
  if (res) res.end();
  saveRec();
  return finalStatus;
}

// 手动运行：请求体 { presets: { [步骤id]: string } }——点「运行」前统一收集的「执行前可修改预设」，
// 只对勾选了 editable 的步骤生效，未提供的回落到配置的默认值
app.post('/api/pipelines/:id/run', async (req, res) => {
  const pipe = loadPipelines().find((p) => p.id === req.params.id);
  if (!pipe) return res.status(404).json({ error: '流水线不存在' });
  if (runningPipes.has(pipe.id)) {
    return res.status(409).json({ error: '该流水线正在运行中，请等待完成或先停止' });
  }
  // 校验并整理预设（stepId -> 值）；未知步骤或未勾选「执行前可修改预设」的条目直接忽略
  const rawPresets = (req.body && req.body.presets && typeof req.body.presets === 'object' && !Array.isArray(req.body.presets))
    ? req.body.presets : {};
  const stepById = new Map();
  pipe.stages.forEach((st) => st.steps.forEach((x) => stepById.set(x.id, x)));
  const presetMap = new Map();
  for (const [sid, val] of Object.entries(rawPresets)) {
    const step = stepById.get(String(sid));
    if (!step || !step.editable) continue;
    const value = typeof val === 'string' ? val : '';
    if (step.type === 'file') {
      if (Buffer.byteLength(value, 'utf8') > FILE_MAX_WRITE) {
        return res.status(400).json({ error: `步骤「${step.name}」预设内容过大（写入上限 5MB）` });
      }
    } else {
      const cmd = value.trim();
      if (!cmd) return res.status(400).json({ error: `步骤「${step.name}」预设命令不能为空` });
      if (cmd.length > 4000) return res.status(400).json({ error: `步骤「${step.name}」预设命令过长（上限 4000 字符）` });
    }
    presetMap.set(step.id, value);
  }
  // 运行时输入参数：请求体 paramValues { 参数名: 值 }，input 类型逐项校验非空
  const rawVals = (req.body && req.body.paramValues && typeof req.body.paramValues === 'object' && !Array.isArray(req.body.paramValues))
    ? req.body.paramValues : {};
  const inputValues = {};
  for (const prm of (pipe.params || [])) {
    if (prm.type !== 'input') continue;
    const v = String(rawVals[prm.name] != null ? rawVals[prm.name] : '').trim();
    if (!v) return res.status(400).json({ error: `运行参数「${prm.name}」未填写` });
    if (v.length > 1000) return res.status(400).json({ error: `运行参数「${prm.name}」过长（上限 1000 字符）` });
    inputValues[prm.name] = v;
  }
  // 环境切换：手动运行可选择一套环境目标（envId 为空 = 流水线默认目标；定时运行不经过这里）
  let env = null;
  const envId = req.body && typeof req.body.envId === 'string' ? req.body.envId : '';
  if (pipe.envSwitch && Array.isArray(pipe.envs) && pipe.envs.length && envId) {
    env = pipe.envs.find((x) => x.id === envId) || null;
    if (!env) return res.status(400).json({ error: '环境不存在' });
  }
  // 未设统一默认目标（开启环境切换省略）时，运行必须选择一套环境
  if (pipe.scope === 'unified' && pipe.envSwitch && !env) {
    const t = pipe.target || {};
    const hasDefault = (t.groups || []).length || (t.tags || []).length || (t.serverIds || []).length;
    if (!hasDefault) return res.status(400).json({ error: '该流水线未设置默认目标，请先选择一套环境' });
  }
  // runId 提前生成：断点暂停时前端需要用它调 confirm 端点
  const runId = 'r' + crypto.randomBytes(5).toString('hex');
  await executePipelineRun(pipe, presetMap, {
    res, trigger: 'manual', runId,
    target: env ? env.target : null,
    envName: env ? env.name : '',
    inputValues,
  });
});

// 断点确认：运行暂停在断点处时，前端调此端点继续/终止（仅手动运行会产生断点等待）
app.post('/api/pipelines/:id/runs/:runId/confirm', (req, res) => {
  const entry = runConfirms.get(req.params.runId);
  if (!entry || entry.pipeId !== req.params.id) {
    return res.status(404).json({ error: '运行不存在或未在等待确认' });
  }
  const action = req.body && req.body.action;
  if (action !== 'resume' && action !== 'abort') {
    return res.status(400).json({ error: 'action 需为 resume 或 abort' });
  }
  entry.resolve(action);
  res.json({ ok: true });
});

// ---- 告警（站内）：规则（盯事的）+ 事件（统一告警中心可见）----
// 事件来源两类：告警规则检查异常、流水线失败（流水线勾了 alertOnFail）。
// 只做站内事件，不对外发通知；同源未确认事件聚合计数，不刷行。

const ALERT_CONDS = ['any', 'exit0', 'contains', 'equals']; // 规则的「正常条件」；不满足即告警
const ALERT_EVENTS_KEEP = 200;

function loadAlerts() {
  let d;
  try {
    d = JSON.parse(fs.readFileSync(ALERTS_PATH, 'utf8'));
  } catch (_) { return { rules: [], events: [] }; }
  const rules = Array.isArray(d.rules) ? d.rules : [];
  // 旧版「每 N 分钟轮询」迁移为等价 cron（*/N 分钟），行为不变
  rules.forEach((r) => {
    if (!r.schedule && r.intervalMin) {
      const n = Math.max(1, Math.min(1440, parseInt(r.intervalMin, 10) || 5));
      r.schedule = `*/${n} * * * *`;
    }
  });
  return { rules, events: Array.isArray(d.events) ? d.events : [] };
}

function saveAlerts(d) {
  fs.writeFileSync(ALERTS_PATH, JSON.stringify(d, null, 2));
}

function sanitizeAlertRule(b, existing) {
  const name = String((b && b.name) || '').trim();
  if (!name) return { error: '规则名称不能为空' };
  const t = cleanPipeTarget(b && b.target, '规则目标');
  if (t.error) return t;
  const command = String((b && b.command) || '').trim();
  if (!command) return { error: '检查命令不能为空' };
  const condType = ALERT_CONDS.includes(b && b.condition && b.condition.type) ? b.condition.type : 'exit0';
  let value = String((b && b.condition && b.condition.value) || '').trim();
  if ((condType === 'contains' || condType === 'equals') && !value) {
    return { error: '该判定条件需要填写判断内容' };
  }
  if (condType === 'any' || condType === 'exit0') value = '';
  // 定时触发（cron，可留空 = 仅手动）：到点才检查，不再按固定间隔轮询
  const schedule = String((b && b.schedule) || '').trim();
  if (schedule && !compileCron(schedule)) {
    return { error: '定时表达式不合法（需 5 段 cron：分 时 日 月 周，如 0 23 * * *）' };
  }
  const silenceMin = (b && b.silenceMin === undefined || b && b.silenceMin === null || b && b.silenceMin === '')
    ? 30 : parseInt(b.silenceMin, 10);
  if (isNaN(silenceMin) || silenceMin < 0 || silenceMin > 1440) {
    return { error: '静默期不合法（0 ~ 1440 分钟）' };
  }
  return {
    rule: {
      id: (existing && existing.id) || 'ar' + crypto.randomBytes(4).toString('hex'),
      name,
      enabled: b && b.enabled === false ? false : true,
      target: t,
      command,
      condition: { type: condType, value },
      schedule,
      silenceMin, // 预留：启用外部通知时的静默期（站内事件不受其限制）
      lastRunAt: (existing && existing.lastRunAt) || '',
      createdAt: (existing && existing.createdAt) || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
  };
}

// 产生/聚合一条未确认事件：同源（source+refId）未确认事件只累计 count、刷新 lastAt 与详情
function bumpAlertEvent(source, refId, title, detail, meta) {
  withDataLock(() => {
    const d = loadAlerts();
    const now = new Date().toISOString();
    const ev = d.events.find((e) => e.source === source && e.refId === refId && e.status === 'open');
    if (ev) {
      ev.count += 1;
      ev.lastAt = now;
      ev.detail = String(detail || ev.detail || '').slice(0, 1000);
      if (meta && Object.keys(meta).length) ev.meta = Object.assign({}, ev.meta, meta);
    } else {
      d.events.unshift({
        id: 'ae' + crypto.randomBytes(5).toString('hex'),
        source, // 'rule' | 'pipeline'
        refId,
        title,
        detail: String(detail || '').slice(0, 1000),
        meta: meta || {},
        status: 'open', // open=未确认；acked=已确认（点开详情即确认）
        count: 1,
        firstAt: now,
        lastAt: now,
        ackedAt: '',
        recoveredAt: '', // 非空 = 异常已自行恢复（等待用户确认收尾）
      });
      if (d.events.length > ALERT_EVENTS_KEEP) d.events.length = ALERT_EVENTS_KEEP;
    }
    saveAlerts(d);
  });
}

// 异常恢复：同源未确认事件标记 recoveredAt（事件保持 open，直到用户点开确认）
function recoverAlertEvent(source, refId) {
  withDataLock(() => {
    const d = loadAlerts();
    const ev = d.events.find((e) => e.source === source && e.refId === refId && e.status === 'open');
    if (ev && !ev.recoveredAt) {
      ev.recoveredAt = new Date().toISOString();
      saveAlerts(d);
    }
  });
}

// 规则检查的正常条件判定（不满足即告警）；r 为 pipeExec 结果
function evalRuleCondition(c, r) {
  c = c || { type: 'exit0' };
  if (r.error) return { ok: false, reason: r.error };
  if (r.timedOut) return { ok: false, reason: '执行超时' };
  if (c.type === 'exit0') return r.code === 0 ? { ok: true } : { ok: false, reason: `exit ${r.code}` };
  if (c.type === 'contains') return r.out.includes(c.value) ? { ok: true } : { ok: false, reason: `输出未包含「${c.value}」` };
  if (c.type === 'equals') return r.out.trim() === c.value.trim() ? { ok: true } : { ok: false, reason: '输出不等于指定内容' };
  return { ok: true }; // any：执行完即正常
}

// 执行一次规则检查：目标机器上并行跑检查命令，任一异常即产生/聚合事件；全部正常则标记恢复
// 返回 { targets, failures } 供手动触发接口回显摘要（定时调度忽略返回值）
async function runAlertRule(rule) {
  const cfg = loadConfig();
  const all = loadServers();
  const targets = resolvePipeTarget(all, rule.target);
  if (!targets.length) {
    bumpAlertEvent('rule', rule.id, `告警规则「${rule.name}」无法执行`, '目标机器为空（分组/标签没有匹配的服务器）', {});
    return { targets: 0, failures: ['目标机器为空（分组/标签没有匹配的服务器）'] };
  }
  const failures = [];
  await Promise.all(targets.map(async (s) => {
    let conn;
    try {
      conn = await getConnection(s);
    } catch (e) {
      failures.push(`${s.name}: ${e.message}`);
      return;
    }
    const cmd = renderTemplate(rule.command, templateVars(s, { name: rule.name }));
    const r = await pipeExec(conn, wrapLoginShell(cmd), null, cfg.timeoutMs, null, null);
    const v = evalRuleCondition(rule.condition, r);
    if (!v.ok) failures.push(`${s.name}: ${v.reason}`);
  }));
  if (failures.length) {
    bumpAlertEvent('rule', rule.id, `告警规则「${rule.name}」检查异常`, failures.join('\n').slice(0, 800), {});
  } else {
    recoverAlertEvent('rule', rule.id);
  }
  return { targets: targets.length, failures };
}

// ---- 告警 API ----

app.get('/api/alerts/rules', (_req, res) => {
  res.json({ rules: loadAlerts().rules });
});

app.post('/api/alerts/rules', (req, res) => withDataLock(() => {
  const r = sanitizeAlertRule(req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  const d = loadAlerts();
  d.rules.push(r.rule);
  saveAlerts(d);
  res.json({ ok: true, rule: r.rule });
}));

app.put('/api/alerts/rules/:id', (req, res) => withDataLock(() => {
  const d = loadAlerts();
  const i = d.rules.findIndex((x) => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: '规则不存在' });
  const r = sanitizeAlertRule(req.body, d.rules[i]);
  if (r.error) return res.status(400).json({ error: r.error });
  d.rules[i] = r.rule;
  saveAlerts(d);
  res.json({ ok: true, rule: r.rule });
}));

app.delete('/api/alerts/rules/:id', (req, res) => withDataLock(() => {
  const d = loadAlerts();
  const next = d.rules.filter((x) => x.id !== req.params.id);
  if (next.length === d.rules.length) return res.status(404).json({ error: '规则不存在' });
  d.rules = next;
  saveAlerts(d);
  res.json({ ok: true });
}));

// 手动触发一次规则检查（不依赖 cron；未设定时任务的规则靠这个入口检查）
app.post('/api/alerts/rules/:id/run', async (req, res) => {
  const rule = loadAlerts().rules.find((x) => x.id === req.params.id);
  if (!rule) return res.status(404).json({ error: '规则不存在' });
  withDataLock(() => {
    const d = loadAlerts();
    const cur = d.rules.find((x) => x.id === rule.id);
    if (cur) { cur.lastRunAt = new Date().toISOString(); saveAlerts(d); }
  });
  try {
    const r = await runAlertRule(rule);
    recordOp({ type: 'rule-run', source: 'manual', target: rule.name, detail: `手动巡检 ${r.targets} 台${r.failures.length ? ` · ${r.failures.length} 台异常` : ' · 全部正常'}` });
    res.json({ ok: true, targets: r.targets, failures: r.failures });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 事件列表：未确认在前（按最近时间倒序），已确认在后
app.get('/api/alerts/events', (_req, res) => {
  const events = loadAlerts().events.slice().sort((a, b) => {
    if ((a.status === 'open') !== (b.status === 'open')) return a.status === 'open' ? -1 : 1;
    return (b.lastAt || '').localeCompare(a.lastAt || '');
  });
  res.json({ events });
});

// 未确认事件数（侧边栏红点）
app.get('/api/alerts/unacked-count', (_req, res) => {
  res.json({ count: loadAlerts().events.filter((e) => e.status === 'open').length });
});

// 点开详情即确认（已读与确认合并为一层）
app.post('/api/alerts/events/:id/ack', (req, res) => withDataLock(() => {
  const d = loadAlerts();
  const ev = d.events.find((x) => x.id === req.params.id);
  if (!ev) return res.status(404).json({ error: '事件不存在' });
  if (ev.status === 'open') {
    ev.status = 'acked';
    ev.ackedAt = new Date().toISOString();
    saveAlerts(d);
  }
  res.json({ ok: true, event: ev });
}));

app.delete('/api/alerts/events/:id', (req, res) => withDataLock(() => {
  const d = loadAlerts();
  const next = d.events.filter((x) => x.id !== req.params.id);
  if (next.length === d.events.length) return res.status(404).json({ error: '事件不存在' });
  d.events = next;
  saveAlerts(d);
  res.json({ ok: true });
}));

// 清空全部事件
app.delete('/api/alerts/events', (req, res) => withDataLock(() => {
  const d = loadAlerts();
  d.events = [];
  saveAlerts(d);
  res.json({ ok: true });
}));

// ---- 定时调度：每分钟对表（无人值守，按默认值执行，跳过预设收集）----

const lastScheduledMinute = new Map(); // pipelineId -> 'YYYY-MM-DDTHH:mm'，防止同一分钟重复触发

function scheduleRecord(pipe, status, note) {
  saveRunRecord({
    id: 'r' + crypto.randomBytes(5).toString('hex'),
    pipelineId: pipe.id,
    pipelineName: pipe.name,
    startedAt: new Date().toISOString(),
    finishedAt: new Date().toISOString(),
    durationMs: 0,
    status,
    trigger: 'schedule',
    servers: [],
    presets: [],
    results: [],
    outputs: {},
    note,
  });
}

async function tickSchedules() {
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const minuteKey = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}T${p2(now.getHours())}:${p2(now.getMinutes())}`;
  for (const pipe of loadPipelines()) {
    if (!pipe.schedule) continue;
    const cron = compileCron(pipe.schedule);
    if (!cron || !cron.matches(now)) continue;
    if (lastScheduledMinute.get(pipe.id) === minuteKey) continue;
    lastScheduledMinute.set(pipe.id, minuteKey);
    if (runningPipes.has(pipe.id)) {
      console.log(`[调度] 流水线「${pipe.name}」正在运行，本次调度跳过`);
      scheduleRecord(pipe, 'skipped', '流水线正在运行中，本次定时调度跳过');
      continue;
    }
    console.log(`[调度] 触发流水线「${pipe.name}」（cron: ${pipe.schedule}）`);
    executePipelineRun(pipe, new Map(), { res: null, trigger: 'schedule' })
      .catch((e) => console.error(`[调度] 流水线「${pipe.name}」执行失败:`, e.message));
  }

  // 告警规则：cron 到点触发（不再固定间隔轮询）；同一规则两次触发至少间隔 ALERT_UNIT_MS
  const alertsData = loadAlerts();
  for (const rule of alertsData.rules) {
    if (rule.enabled === false || !rule.schedule) continue;
    const cron = compileCron(rule.schedule);
    if (!cron || !cron.matches(now)) continue;
    const last = rule.lastRunAt ? new Date(rule.lastRunAt).getTime() : 0;
    if (now.getTime() - last < ALERT_UNIT_MS) continue;
    withDataLock(() => {
      const d = loadAlerts();
      const cur = d.rules.find((x) => x.id === rule.id);
      if (cur) { cur.lastRunAt = now.toISOString(); saveAlerts(d); }
    });
    runAlertRule(rule).catch((e) => console.error(`[告警] 规则「${rule.name}」检查失败:`, e.message));
  }
}

// 调度对表间隔：默认每分钟；可用 DASH_CRON_INTERVAL_MS 覆盖（测试加速用）
const CRON_TICK_MS = (process.env.DASH_CRON_INTERVAL_MS && parseInt(process.env.DASH_CRON_INTERVAL_MS, 10)) || 60000;
// 告警规则同一规则两次触发的最小间隔：默认一分钟（cron 本身按分钟对表）；可用 DASH_ALERT_UNIT_MS 覆盖（测试加速用）
const ALERT_UNIT_MS = (process.env.DASH_ALERT_UNIT_MS && parseInt(process.env.DASH_ALERT_UNIT_MS, 10)) || 60000;
if (CRON_TICK_MS >= 100) {
  setTimeout(tickSchedules, Math.min(CRON_TICK_MS, 1000)).unref();
  setInterval(tickSchedules, CRON_TICK_MS).unref();
}

// ---- 运行历史（存 data/run-history.json，最近 200 次，含中止/失败）----

const RUNS_KEEP = 200;

function loadRuns() {
  try {
    const d = JSON.parse(fs.readFileSync(RUNS_PATH, 'utf8'));
    return Array.isArray(d) ? d : [];
  } catch (_) { return []; }
}

function saveRunRecord(rec) {
  withDataLock(() => {
    const list = loadRuns();
    list.unshift(rec);
    if (list.length > RUNS_KEEP) list.length = RUNS_KEEP;
    fs.writeFileSync(RUNS_PATH, JSON.stringify(list, null, 2));
  });
}

// 列表（不带输出正文）；?pipelineId= 只看某条流水线
app.get('/api/runs', (req, res) => {
  const pid = String(req.query.pipelineId || '');
  res.json({
    runs: loadRuns()
      .filter((r) => !pid || r.pipelineId === pid)
      .map((r) => ({
        id: r.id,
        pipelineId: r.pipelineId,
        pipelineName: r.pipelineName,
        startedAt: r.startedAt,
        finishedAt: r.finishedAt,
        durationMs: r.durationMs,
        status: r.status,
        trigger: r.trigger || 'manual',
        note: r.note || '',
        servers: r.servers,
        okCount: (r.results || []).filter((x) => x.ok).length,
        failCount: (r.results || []).filter((x) => !x.ok).length,
        // 失败/中止时的首个失败步骤（列表直接标注，不用点进详情找）
        failStep: (() => {
          const f = (r.results || []).find((x) => !x.ok);
          return f ? `${f.serverName} · 模块${f.stage + 1}·步骤${f.step + 1}「${f.name}」` : '';
        })(),
      })),
  });
});

// 单次运行详情（含每步结果、预设快照与输出尾部）
app.get('/api/runs/:id', (req, res) => {
  const rec = loadRuns().find((r) => r.id === req.params.id);
  if (!rec) return res.status(404).json({ error: '运行记录不存在' });
  res.json({ run: rec });
});

app.delete('/api/runs/:id', (req, res) => withDataLock(() => {
  const list = loadRuns();
  const next = list.filter((r) => r.id !== req.params.id);
  if (next.length === list.length) return res.status(404).json({ error: '运行记录不存在' });
  fs.writeFileSync(RUNS_PATH, JSON.stringify(next, null, 2));
  res.json({ ok: true });
}));

// 清空全部运行历史
app.delete('/api/runs', (req, res) => withDataLock(() => {
  fs.writeFileSync(RUNS_PATH, '[]');
  res.json({ ok: true });
}));

// ---- 操作记录（data/ops-log.json，最近 500 条）----
// 记录「谁在什么时候对哪台机器做了什么」：命令执行、流水线运行、批量操作、
// 文件编辑/对比、SQL 对比、服务器与流水线增删改、导入备份。单令牌应用无用户身份，
// source 标记来源（manual=手动 / schedule=定时 / batch=批量）。
const OPS_KEEP = 500;
function loadOps() {
  try {
    const d = JSON.parse(fs.readFileSync(OPS_PATH, 'utf8'));
    return Array.isArray(d) ? d : [];
  } catch (_) { return []; }
}
function saveOps(list) {
  fs.writeFileSync(OPS_PATH, JSON.stringify(list, null, 2));
}
// recordOp 只做旁路记录：任何失败仅打日志，绝不打断业务请求
function recordOp(entry) {
  try {
    withDataLock(() => {
      const list = loadOps();
      list.unshift(Object.assign({
        id: 'o' + crypto.randomBytes(4).toString('hex'),
        at: new Date().toISOString(),
        type: '', source: 'manual', target: '', detail: '', serverIds: [],
      }, entry));
      saveOps(list.slice(0, OPS_KEEP));
    }).catch((e) => console.error('操作记录写入失败:', e.message));
  } catch (_) { /* 记录失败不影响业务 */ }
}
app.get('/api/opslog', (_req, res) => {
  res.json({ ops: loadOps() });
});
app.delete('/api/opslog', (_req, res) => withDataLock(() => {
  saveOps([]);
  res.json({ ok: true });
}));

// SQL 结果对比：两台机器各跑一条命令（典型为 mysql 客户端直连查询，如
// `mysql -h127.0.0.1 -uroot -p*** db -e "SELECT ..."`），返回两侧原始输出，
// 行级 diff 由前端完成（复用多机文件对比的比对逻辑）。不加 mysql 驱动。
app.post('/api/sql/compare', async (req, res) => {
  const pairs = req.body && Array.isArray(req.body.pairs) ? req.body.pairs.slice(0, 2) : [];
  if (pairs.length !== 2) return res.status(400).json({ error: '需要提供两侧（A/B）的目标机器与命令' });
  const all = loadServers();
  const sides = [];
  for (const pr of pairs) {
    const s = all.find((x) => x.id === (pr && pr.serverId));
    const command = String((pr && pr.command) || '').trim();
    if (!s) return res.status(400).json({ error: '存在未找到的目标机器，请先在「管理服务器」中添加' });
    if (!command) return res.status(400).json({ error: '两侧命令均不能为空' });
    if (command.length > 4000) return res.status(400).json({ error: '命令过长（上限 4000 字符）' });
    sides.push({ s, command });
  }
  if (sides[0].s.id === sides[1].s.id) return res.status(400).json({ error: '请选择两台不同的机器进行对比' });
  const out = await Promise.all(sides.map(async ({ s, command }) => {
    const t0 = Date.now();
    try {
      const conn = await getConnection(s);
      const r = await pipeExec(conn, command, null, 60000);
      return {
        serverId: s.id, serverName: s.name, command,
        exit: r.code == null ? null : r.code, timedOut: !!r.timedOut, error: r.error || '',
        out: String(r.out || '').slice(0, 200000), durationMs: Date.now() - t0,
      };
    } catch (e) {
      return { serverId: s.id, serverName: s.name, command, exit: null, timedOut: false, error: e.message, out: '', durationMs: Date.now() - t0 };
    }
  }));
  recordOp({
    type: 'sql-compare', source: 'manual',
    target: `${out[0].serverName} ↔ ${out[1].serverName}`,
    detail: sides[0].command + '  |  ' + sides[1].command,
    serverIds: out.map((x) => x.serverId),
  });
  res.json({ ok: true, a: out[0], b: out[1] });
});

// ---- 远程目录浏览（写文件步骤 / 远程文件编辑点选路径用）----
// 每层读取后立即关闭 sftp 会话，防止远端 MaxSessions 耗尽；不做目录树缓存

app.get('/api/fs', async (req, res) => {
  const s = loadServers().find((x) => x.id === req.query.serverId);
  const p = String(req.query.path || '/');
  if (!s) return res.status(400).json({ error: '未找到服务器' });
  if (!validFilePath(p)) return res.status(400).json({ error: '路径不合法：需以 / 开头的绝对路径' });
  try {
    const conn = await getConnection(s);
    conn.sftp((err, sftp) => {
      if (err) {
        if (/channel open failure/i.test(String(err.message))) dropConnection(s.id);
        return res.status(500).json({ error: 'SFTP 打开失败: ' + err.message });
      }
      sftp.readdir(p, (err2, list) => {
        try { sftp.end(); } catch (_) { /* 已关闭 */ } // 关键：用完立即关闭
        if (err2) return res.status(404).json({ error: `读取目录失败: ${err2.message}（可能是文件或无权限）` });
        const dirs = [];
        const files = [];
        (list || []).forEach((f) => {
          if (f.filename === '.' || f.filename === '..') return;
          const isDir = f.attrs
            && (typeof f.attrs.isDirectory === 'function' ? f.attrs.isDirectory()
              : ((f.attrs.mode & 0o170000) === 0o040000));
          (isDir ? dirs : files).push(f.filename);
        });
        dirs.sort((a, b) => a.localeCompare(b, 'zh-CN'));
        files.sort((a, b) => a.localeCompare(b, 'zh-CN'));
        res.json({ ok: true, path: p.replace(/\/+$/, '') || '/', dirs, files });
      });
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---- 远程文件编辑（SFTP 协议级读写，不经 shell）----

const FILE_MAX_READ = 2 * 1024 * 1024;   // 读取上限 2MB
const FILE_MAX_WRITE = 5 * 1024 * 1024;  // 写入上限 5MB

function validFilePath(p) {
  return typeof p === 'string' && p.startsWith('/') && !p.includes('\0') && p.length <= 512;
}

app.get('/api/file', async (req, res) => {
  const s = loadServers().find((x) => x.id === req.query.serverId);
  const p = String(req.query.path || '');
  if (!s) return res.status(400).json({ error: '未找到服务器' });
  if (!validFilePath(p)) return res.status(400).json({ error: '路径不合法：需以 / 开头的绝对路径' });
  try {
    const conn = await getConnection(s);
    conn.sftp((err, sftp) => {
      if (err) {
        if (/channel open failure/i.test(String(err.message))) dropConnection(s.id);
        return res.status(500).json({ error: 'SFTP 打开失败: ' + err.message });
      }
      const done = (fn) => { try { sftp.end(); } catch (_) {} fn(); };
      sftp.stat(p, (err2, st) => {
        if (err2) return done(() => res.status(404).json({ error: '文件不存在或无权限: ' + err2.message }));
        if (st.isDirectory()) return done(() => res.status(400).json({ error: '这是一个目录，不是文件' }));
        if (st.size > FILE_MAX_READ) return done(() => res.status(400).json({ error: `文件过大（${(st.size / 1048576).toFixed(1)}MB），仅支持编辑 ≤ 2MB 的文件` }));
        sftp.readFile(p, 'utf8', (err3, content) => {
          if (err3) return done(() => res.status(500).json({ error: '读取失败: ' + err3.message }));
          done(() => res.json({ ok: true, path: p, size: st.size, content }));
        });
      });
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// 多机读取同一个文件（配置漂移对比用）：并行 SFTP 读取，逐台返回内容或错误
app.post('/api/file/compare', async (req, res) => {
  const b = req.body || {};
  const ids = [...new Set((Array.isArray(b.serverIds) ? b.serverIds : []).map(String))].slice(0, 20);
  const p = String(b.path || '');
  if (!ids.length) return res.status(400).json({ error: '请选择至少一台服务器' });
  if (!validFilePath(p)) return res.status(400).json({ error: '路径不合法：需以 / 开头的绝对路径' });
  recordOp({ type: 'file-compare', target: `${ids.length} 台机器`, detail: p, serverIds: ids });
  const all = loadServers();
  const results = await Promise.all(ids.map(async (id) => {
    const s = all.find((x) => x.id === id);
    if (!s) return { serverId: id, serverName: '（已删除）', error: '服务器不存在' };
    try {
      const conn = await getConnection(s);
      return await new Promise((resolve) => {
        conn.sftp((err, sftp) => {
          if (err) {
            if (/channel open failure/i.test(String(err.message))) dropConnection(s.id);
            return resolve({ serverId: id, serverName: s.name, error: 'SFTP 打开失败: ' + err.message });
          }
          const done = (fn) => { try { sftp.end(); } catch (_) {} fn(); };
          sftp.stat(p, (err2, st) => {
            if (err2) return done(() => resolve({ serverId: id, serverName: s.name, error: '文件不存在或无权限' }));
            if (st.isDirectory()) return done(() => resolve({ serverId: id, serverName: s.name, error: '这是一个目录' }));
            if (st.size > FILE_MAX_READ) return done(() => resolve({ serverId: id, serverName: s.name, error: `文件过大（>${FILE_MAX_READ / 1048576}MB）` }));
            sftp.readFile(p, 'utf8', (err3, content) => {
              if (err3) return done(() => resolve({ serverId: id, serverName: s.name, error: '读取失败: ' + err3.message }));
              done(() => resolve({ serverId: id, serverName: s.name, content }));
            });
          });
        });
      });
    } catch (e) {
      return { serverId: id, serverName: s.name, error: e.message };
    }
  }));
  res.json({ ok: true, path: p, files: results });
});

app.put('/api/file', async (req, res) => {
  const b = req.body || {};
  const s = loadServers().find((x) => x.id === b.serverId);
  const p = String(b.path || '');
  const content = b.content;
  if (!s) return res.status(400).json({ error: '未找到服务器' });
  if (!validFilePath(p)) return res.status(400).json({ error: '路径不合法：需以 / 开头的绝对路径' });
  if (typeof content !== 'string') return res.status(400).json({ error: '缺少文件内容' });
  const size = Buffer.byteLength(content, 'utf8');
  if (size > FILE_MAX_WRITE) return res.status(400).json({ error: `内容过大（${(size / 1048576).toFixed(1)}MB），写入上限 5MB` });
  try {
    const conn = await getConnection(s);
    conn.sftp((err, sftp) => {
      if (err) {
        if (/channel open failure/i.test(String(err.message))) dropConnection(s.id);
        return res.status(500).json({ error: 'SFTP 打开失败: ' + err.message });
      }
      const done = (fn) => { try { sftp.end(); } catch (_) {} fn(); };
      sftp.stat(p, (err2, st) => {
        if (err2) {
          // 文件不存在 → 新建
          return sftp.writeFile(p, content, (errW) => {
            if (errW) return done(() => res.status(500).json({ error: '写入失败: ' + errW.message }));
            recordOp({ type: 'file-edit', source: b.source === 'batch' ? 'batch' : 'manual', target: s.name, detail: `新建 ${p}（${size} 字节）`, serverIds: [s.id] });
            done(() => res.json({ ok: true, size, backup: '', created: true }));
          });
        }
        if (st.isDirectory()) return done(() => res.status(400).json({ error: '这是一个目录，不能写入' }));
        // 直接覆盖写入，保持原文件权限
        sftp.writeFile(p, content, (errW) => {
          if (errW) return done(() => res.status(500).json({ error: '写入失败: ' + errW.message }));
          sftp.chmod(p, st.mode & 0o7777, () => {
            recordOp({ type: 'file-edit', source: b.source === 'batch' ? 'batch' : 'manual', target: s.name, detail: `覆盖 ${p}（${size} 字节）`, serverIds: [s.id] });
            done(() => res.json({ ok: true, size, created: false }));
          });
        });
      });
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  }
});

// ---- 常用命令（存 data/quick-commands.json）----

function loadQuickCommands() {
  try {
    const d = JSON.parse(fs.readFileSync(COMMANDS_PATH, 'utf8'));
    return Array.isArray(d) ? d : [];
  } catch (_) { return []; }
}

app.get('/api/commands', (_req, res) => {
  res.json({ commands: loadQuickCommands() });
});

app.put('/api/commands', (req, res) => withDataLock(() => {
  const raw = req.body && Array.isArray(req.body.commands) ? req.body.commands : null;
  if (!raw) return res.status(400).json({ error: '参数错误：需要 commands 数组' });
  const list = raw
    .map((c) => ({
      id: String((c && c.id) || '').slice(0, 40) || 'c' + crypto.randomBytes(4).toString('hex'),
      cmd: String((c && c.cmd) || '').trim(),
    }))
    .filter((c) => c.cmd)
    .slice(0, 200);
  fs.writeFileSync(COMMANDS_PATH, JSON.stringify(list, null, 2));
  res.json({ ok: true, commands: list });
}));

// ---- 配置备份（流水线 + 常用命令 + 全局配置；凭据默认不含）----

// 导出 JSON；?includeServers=1 时附带 servers.json 原文（AES 加密块）
app.get('/api/backup/export', (req, res) => {
  let config = null;
  try { config = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')); } catch (_) { config = null; }
  const data = {
    app: 'KoalaServer',
    version: 1,
    exportedAt: new Date().toISOString(),
    pipelines: loadPipelines(),
    commands: loadQuickCommands(),
    config,
  };
  if (req.query.includeServers === '1' && fs.existsSync(SERVERS_PATH)) {
    data.serversFile = fs.readFileSync(SERVERS_PATH, 'utf8'); // 原样带加密块，密码不出现在明文里
    data.serversNote = 'AES-256-GCM 加密块；仅当导入实例的 DASH_ENC_KEY 与导出实例一致时可还原，否则这些条目会被跳过';
  }
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  res.setHeader('Content-Disposition', `attachment; filename="koala-backup-${date}.json"`);
  res.json(data);
});

// 导入：流水线/常用命令按 id 合并（同 id 覆盖），全局配置只套用已知键；
// 可选携带加密服务器块——解密失败（密钥不一致）的条目跳过并计数
app.post('/api/backup/import', (req, res) => withDataLock(() => {
  const d = req.body && req.body.data;
  if (!d || typeof d !== 'object' || d.app !== 'KoalaServer' || !Array.isArray(d.pipelines)) {
    return res.status(400).json({ error: '备份文件格式不正确（应为「导出配置」生成的 JSON）' });
  }
  const pipes = loadPipelines();
  let pAdd = 0;
  let pUpd = 0;
  let pSkip = 0;
  d.pipelines.forEach((raw) => {
    const r = sanitizePipeline(raw, raw && raw.id); // 走原有校验，坏条目跳过
    if (r.error) { pSkip++; return; }
    const i = pipes.findIndex((x) => x.id === r.pipeline.id);
    if (i >= 0) { pipes[i] = r.pipeline; pUpd++; } else { pipes.push(r.pipeline); pAdd++; }
  });
  savePipelines(pipes);

  let cAdd = 0;
  let cUpd = 0;
  if (Array.isArray(d.commands)) {
    const list = loadQuickCommands();
    d.commands.forEach((c) => {
      const cmd = String((c && c.cmd) || '').trim();
      if (!cmd) return;
      const i = list.findIndex((x) => c.id && x.id === c.id);
      if (i >= 0) { list[i] = { id: c.id, cmd }; cUpd++; } else { list.push({ id: 'c' + crypto.randomBytes(4).toString('hex'), cmd }); cAdd++; }
    });
    fs.writeFileSync(COMMANDS_PATH, JSON.stringify(list, null, 2));
  }

  let cfgApplied = false;
  if (d.config && typeof d.config === 'object') {
    const cur = loadConfig();
    ['allowArbitraryCommand', 'timeoutMs', 'listenHost', 'listenPort', 'historyLimit'].forEach((k) => {
      if (d.config[k] !== undefined) cur[k] = d.config[k];
    });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(cur, null, 2));
    cfgApplied = true;
  }

  let sAdd = 0;
  let sBad = 0;
  let srvMsg = '';
  if (typeof d.serversFile === 'string' && d.serversFile.trim()) {
    let parsed = null;
    try { parsed = JSON.parse(d.serversFile); } catch (_) { parsed = null; }
    const rawList = parsed && Array.isArray(parsed.servers) ? parsed.servers : [];
    if (rawList.length) {
      const list = loadServers();
      rawList.forEach((item) => {
        if (!item || typeof item.enc !== 'string') return;
        const json = decryptStr(item.enc);
        if (json === null) { sBad++; return; }
        try {
          const srv = JSON.parse(json);
          srv.id = srv.id || genId();
          if (list.some((x) => x.id === srv.id)) srv.id = genId(); // id 冲突换新，不覆盖已有
          list.push(srv);
          sAdd++;
        } catch (_) { sBad++; }
      });
      if (sAdd) saveServers(list);
      if (sBad) srvMsg = `；${sBad} 条服务器解密失败被跳过（DASH_ENC_KEY 与导出实例不一致则无法还原）`;
    }
  }
  recordOp({ type: 'import', target: '恢复备份', detail: `流水线 +${pAdd}/改${pUpd} · 常用命令 +${cAdd}/改${cUpd}${sAdd ? ` · 服务器 +${sAdd}` : ''}` });
  res.json({ ok: true, pipelines: { added: pAdd, updated: pUpd, skipped: pSkip }, commands: { added: cAdd, updated: cUpd }, configApplied: cfgApplied, servers: { added: sAdd, failed: sBad }, message: '导入完成' + srvMsg });
}));

// ---- 命令历史（每台服务器最近 5 条，存 data/command-history.json）----

function loadHistoryMap() {
  try {
    const d = JSON.parse(fs.readFileSync(HISTORY_PATH, 'utf8'));
    return (d && typeof d === 'object' && !Array.isArray(d)) ? d : {};
  } catch (_) { return {}; }
}

app.get('/api/history', (_req, res) => {
  res.json({ history: loadHistoryMap() });
});

app.post('/api/history', (req, res) => withDataLock(() => {
  const b = req.body || {};
  const sid = String(b.serverId || '');
  const cmd = String(b.command || '').trim();
  if (!sid || !cmd || cmd.length > 4000) return res.status(400).json({ error: '参数错误' });
  const map = loadHistoryMap();
  const arr = Array.isArray(map[sid]) ? map[sid] : [];
  const i = arr.indexOf(cmd);
  if (i >= 0) arr.splice(i, 1);
  arr.unshift(cmd);
  if (arr.length > (loadConfig().historyLimit || 5)) arr.length = loadConfig().historyLimit || 5;
  map[sid] = arr;
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(map, null, 2));
  res.json({ ok: true, history: arr });
}));

// ---- 状态 / 脚本列表 / 执行 ----

app.get('/api/status', async (req, res) => {
  const s = loadServers().find((x) => x.id === req.query.serverId);
  if (!s) return res.json({ ok: false, error: '未找到该服务器（可能尚未添加任何服务器）' });
  try {
    await getConnection(s);
    res.json(Object.assign({ ok: true }, publicServer(s)));
  } catch (e) {
    res.json({ ok: false, error: e.message, host: s.host });
  }
});

// 执行命令：NDJSON 流式响应（命令经 SSH exec 在远端默认 shell 中运行）
app.post('/api/run', async (req, res) => {
  const cfg = loadConfig();
  const body = req.body || {};
  const s = loadServers().find((x) => x.id === body.serverId);
  if (!s) return res.status(400).json({ error: '未找到服务器，请先在「服务器管理」中添加' });

  const command = typeof body.command === 'string' ? body.command.trim() : '';
  const invalid = validateCommand(cfg, command);
  if (invalid) return res.status(400).json({ error: invalid });
  recordOp({
    type: 'command',
    source: body.source === 'batch' ? 'batch' : 'manual',
    target: s.name,
    detail: command,
    serverIds: [s.id],
  });

  // 切换为流式响应（在此之前返回的是普通 JSON 错误）
  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no'); // 反向代理下也禁用缓冲
  res.flushHeaders();

  const send = (obj) => { try { res.write(JSON.stringify(obj) + '\n'); } catch (_) { /* 客户端已断开 */ } };
  send({ type: 'start', command, server: s.name, startedAt: new Date().toISOString() });

  let conn;
  try {
    conn = await getConnection(s);
  } catch (e) {
    send({ type: 'error', message: e.message });
    return res.end();
  }

  conn.exec(command, (err, stream) => {
    if (err) {
      // 通道打开失败（如 MaxSessions 配额耗尽）：断开该连接，下次请求自动新建干净连接
      if (/channel open failure/i.test(String(err.message))) dropConnection(s.id);
      send({ type: 'error', message: '执行失败: ' + err.message });
      return res.end();
    }

    const t0 = Date.now();
    let exitCode = null;
    let exitSignal = null;
    let timedOut = false;
    let closed = false;

    const timer = setTimeout(() => {
      timedOut = true;
      // 先发 SIGTERM（sshd 会转发给远端进程），再关闭通道，避免孤儿进程
      try { stream.signal('TERM'); } catch (_) {}
      stream.close();
    }, cfg.timeoutMs || 300000);

    // 客户端断开页面 -> 终止远端脚本，避免孤儿进程
    res.on('close', () => {
      if (!closed) {
        clearTimeout(timer);
        try { stream.signal('TERM'); } catch (_) {}
        stream.close();
      }
    });

    stream.setEncoding('utf8');   // 正确处理跨 chunk 的多字节中文字符
    stream.stderr.setEncoding('utf8');
    stream.on('data', (chunk) => send({ type: 'stdout', data: chunk }));
    stream.stderr.on('data', (chunk) => send({ type: 'stderr', data: chunk }));

    stream.on('exit', (code, signal) => { exitCode = code; exitSignal = signal || null; });

    stream.on('close', () => {
      if (closed) return;
      closed = true;
      clearTimeout(timer);
      if (timedOut) {
        send({ type: 'timeout', durationMs: Date.now() - t0, message: `超过 ${cfg.timeoutMs || 300000}ms 已终止` });
      } else {
        send({ type: 'exit', code: exitCode, signal: exitSignal, durationMs: Date.now() - t0 });
      }
      res.end();
    });
  });
});

// ---------------------------------------------------------------- 启动

const cfg0 = loadConfig();
app.listen(cfg0.listenPort, cfg0.listenHost, () => {
  console.log(`仪表盘已启动: http://${cfg0.listenHost}:${cfg0.listenPort}`);
  // 非回环监听 = 局域网可访问：这等于把「所有目标服务器的 root 命令执行权」开放出去，提醒到位
  if (!['127.0.0.1', '::1', 'localhost'].includes(cfg0.listenHost)) {
    console.warn('⚠️  listenHost 不是本机回环地址：局域网内任何人都可访问本仪表盘并在你的服务器上执行命令。');
    console.warn(DASH_TOKEN ? '   已启用 DASH_TOKEN 访问令牌；仍建议加反向代理 + HTTPS。'
      : '   强烈建议设置环境变量 DASH_TOKEN 启用访问令牌，并加反向代理 + HTTPS。');
  }
  const n = loadServers().length;
  console.log(n ? `已加载 ${n} 台服务器（servers.json）` : '尚无服务器：请打开页面，在「服务器管理」中添加');
});
