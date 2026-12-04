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
const DATA_DIR = path.join(__dirname, 'data');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');           // 全局设置（端口/超时等，明文）
const SERVERS_PATH = path.join(DATA_DIR, 'servers.json');         // 服务器列表（AES-256-GCM 加密，含密码/密钥路径）
const COMMANDS_PATH = path.join(DATA_DIR, 'quick-commands.json'); // 常用命令（明文）
const HISTORY_PATH = path.join(DATA_DIR, 'command-history.json'); // 每台机器最近 5 条命令历史（明文）
const PIPES_PATH = path.join(DATA_DIR, 'pipelines.json');        // 流水线定义（明文）
fs.mkdirSync(DATA_DIR, { recursive: true });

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
    listenPort: 3000,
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
        scriptsDir: cfg.scriptsDir || '/root/scripts',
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
    scriptsDir: s.scriptsDir || '',
    group: s.group || '',
    tags: Array.isArray(s.tags) ? s.tags : [],
  };
}

// 标签清洗：接受数组或逗号/分号/空格分隔的字符串，去重、限量
function sanitizeTags(v) {
  let arr = [];
  if (Array.isArray(v)) arr = v;
  else if (typeof v === 'string') arr = v.split(/[,，;；\s]+/);
  return [...new Set(arr.map((t) => String(t).trim()).filter(Boolean))].slice(0, 12);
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
app.use(express.static(path.join(__dirname, 'public')));

// ---- 服务器管理 ----

app.get('/api/servers', (_req, res) => {
  res.json({ servers: loadServers().map(publicServer) });
});

app.post('/api/servers', (req, res) => {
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
    scriptsDir: String(b.scriptsDir || '').trim(),
    group: String(b.group || '').trim(),
    tags: sanitizeTags(b.tags),
  };
  list.push(srv);
  saveServers(list);
  console.log(`新增服务器: ${srv.name} (${srv.host}:${srv.port})`);
  res.json({ ok: true, server: publicServer(srv) });
});

// 编辑服务器（密码留空 = 保持不变）
app.put('/api/servers/:id', (req, res) => {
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
  if (b.scriptsDir !== undefined) s.scriptsDir = String(b.scriptsDir).trim();
  if (b.name !== undefined) s.name = String(b.name).trim() || `${s.username}@${s.host}`;
  if (b.group !== undefined) s.group = String(b.group).trim();
  if (b.tags !== undefined) s.tags = sanitizeTags(b.tags);
  if (!s.password && !s.privateKeyPath) {
    return res.status(400).json({ error: '需要密码或私钥路径（二选一）' });
  }
  saveServers(list);
  dropConnection(s.id); // 配置已变，旧连接作废
  res.json({ ok: true, server: publicServer(s) });
});

app.delete('/api/servers/:id', (req, res) => {
  const list = loadServers();
  const next = list.filter((s) => s.id !== req.params.id);
  if (next.length === list.length) return res.status(404).json({ error: '服务器不存在' });
  saveServers(next);
  dropConnection(req.params.id);
  res.json({ ok: true });
});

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

// ---- Excel 导出 / 导入 ----

// 导出：包含尽量多的还原信息；密码永不导出，仅以 ****** 占位便于导入时参考填写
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
    '脚本目录': s.scriptsDir || '',
  }));
  const ws = XLSX.utils.json_to_sheet(rows.length ? rows : [{
    '名称': '', '主机': '', '端口': 22, '用户名': 'root', '认证方式': '密码',
    '密码': '', '私钥路径': '', '分组': '', '标签': '', '脚本目录': '',
  }]);
  ws['!cols'] = [{ wch: 20 }, { wch: 18 }, { wch: 7 }, { wch: 10 }, { wch: 9 }, { wch: 12 }, { wch: 26 }, { wch: 12 }, { wch: 20 }, { wch: 18 }];
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, '服务器');
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
  const date = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="servers-${date}.xlsx"`);
  res.send(buf);
});

// 导入：还原服务器配置；密码为星号/空白则忽略（走私钥），填了真实密码则使用；
//       与现有服务器 主机+端口+用户名 完全相同的行仍会导入，名称加「重复」前缀
app.post('/api/servers/import', (req, res) => {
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
      scriptsDir: String(row['脚本目录'] || '').trim(),
      group: String(row['分组'] || '').trim(),
      tags: sanitizeTags(row['标签']),
    });
    added++;
  }
  if (added) saveServers(list);
  res.json({ ok: true, added, dup, skipped, errors });
});

// ---- 流水线（存 data/pipelines.json）----

const PIPE_CONDS = ['any', 'exit0', 'contains', 'equals', 'command'];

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

function sanitizePipeline(b, existingId) {
  const name = String((b && b.name) || '').trim();
  if (!name) return { error: '流水线名称不能为空' };
  const all = loadServers();
  const allTagsSrv = [...new Set(all.flatMap((s) => s.tags || []))];
  const allGroupsSrv = [...new Set(all.map((s) => s.group || '未分组'))];
  const rawStages = Array.isArray(b && b.stages) ? b.stages : [];
  if (!rawStages.length) return { error: '至少需要一个模块' };

  // 目标校验：(分组/标签/机器并集 − 排除)，至少选一项
  const validTarget = (tin, label) => {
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
  };

  // 目标模式：unified=整条流水线统一目标；per-stage=各模块分别指定
  const scope = b && b.scope === 'unified' ? 'unified' : 'per-stage';
  let pipelineTarget = null;
  if (scope === 'unified') {
    const pt = validTarget(b.target, '流水线统一目标');
    if (pt.error) return pt;
    pipelineTarget = pt;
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
      const command = String(n.command || '').trim();
      if (!command) return { error: `${label} 步骤 ${i + 1}：命令不能为空` };
      const type = PIPE_CONDS.includes(n.condition && n.condition.type) ? n.condition.type : 'any';
      let value = String((n.condition && n.condition.value) || '').trim();
      if ((type === 'contains' || type === 'equals' || type === 'command') && !value) {
        return { error: `${label} 步骤 ${i + 1}：该成功条件需要填写判断内容` };
      }
      if (type === 'any' || type === 'exit0') value = '';
      steps.push({
        id: String(n.id || '') || 'n' + crypto.randomBytes(3).toString('hex'),
        name: String(n.name || '').trim() || '步骤' + (i + 1),
        command,
        condition: { type, value },
      });
    }
    stages.push({
      id: String(st.id || '') || 'st' + crypto.randomBytes(3).toString('hex'),
      name: String(st.name || '').trim() || '模块' + (si + 1),
      target: t,
      steps,
    });
  }
  return { pipeline: { id: existingId || genId(), name, scope, target: pipelineTarget, stages, updatedAt: new Date().toISOString() } };
}

app.get('/api/pipelines', (_req, res) => {
  res.json({ pipelines: loadPipelines() });
});

app.post('/api/pipelines', (req, res) => {
  const r = sanitizePipeline(req.body);
  if (r.error) return res.status(400).json({ error: r.error });
  const list = loadPipelines();
  list.push(r.pipeline);
  savePipelines(list);
  res.json({ ok: true, pipeline: r.pipeline });
});

app.put('/api/pipelines/:id', (req, res) => {
  const list = loadPipelines();
  const idx = list.findIndex((p) => p.id === req.params.id);
  if (idx < 0) return res.status(404).json({ error: '流水线不存在' });
  const r = sanitizePipeline(req.body, list[idx].id);
  if (r.error) return res.status(400).json({ error: r.error });
  list[idx] = r.pipeline;
  savePipelines(list);
  res.json({ ok: true, pipeline: r.pipeline });
});

app.delete('/api/pipelines/:id', (req, res) => {
  const list = loadPipelines();
  const next = list.filter((p) => p.id !== req.params.id);
  if (next.length === list.length) return res.status(404).json({ error: '流水线不存在' });
  savePipelines(next);
  res.json({ ok: true });
});

// 单条命令执行（供流水线节点使用）；input 非空则写入远端命令 stdin
function pipeExec(conn, command, input, timeoutMs, onChunk) {
  return new Promise((resolve) => {
    conn.exec(command, (err, stream) => {
      if (err) return resolve({ error: err.message });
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

// 运行流水线（CI/CD 语义）：模块间串行 → 模块内在目标机器上并行 → 每台机器内步骤串行
app.post('/api/pipelines/:id/run', async (req, res) => {
  const pipe = loadPipelines().find((p) => p.id === req.params.id);
  if (!pipe) return res.status(404).json({ error: '流水线不存在' });
  const cfg = loadConfig();
  const all = loadServers();
  const unified = pipe.scope === 'unified' && pipe.target;
  const stagesInfo = pipe.stages.map((st) => ({
    name: st.name,
    steps: st.steps.map((x) => x.name),
    targets: (unified ? resolvePipeTarget(all, pipe.target) : resolvePipeTarget(all, st.target)).map((s) => s.id),
  }));
  const unionServers = [];
  stagesInfo.forEach((si) => si.targets.forEach((id) => {
    if (!unionServers.some((s) => s.id === id)) {
      const s = all.find((x) => x.id === id);
      if (s) unionServers.push(s);
    }
  }));
  if (!unionServers.length) return res.status(400).json({ error: '没有可执行的目标机器（标签/分组可能无匹配）' });

  res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();

  let aborted = false;
  res.on('close', () => { aborted = true; });
  const send = (obj) => { if (!aborted) { try { res.write(JSON.stringify(obj) + '\n'); } catch (_) {} } };

  send({ type: 'run-start', pipeline: pipe.name, servers: unionServers.map(publicServer), stages: stagesInfo });

  // 单台机器上执行一个模块的全部步骤（步骤间串行）
  const runStageOnServer = async (s, stage, si) => {
    let conn;
    try {
      conn = await getConnection(s);
    } catch (e) {
      stage.steps.forEach((_, i) => send({ type: 'node-result', serverId: s.id, stage: si, step: i, ok: false, reason: e.message, code: null }));
      return false;
    }
    for (let i = 0; i < stage.steps.length; i++) {
      if (aborted) return false;
      const step = stage.steps[i];
      send({ type: 'node-start', serverId: s.id, stage: si, step: i });
      const r = await pipeExec(conn, step.command, null, cfg.timeoutMs, (k, d) => send({ type: k, serverId: s.id, stage: si, step: i, data: d }));
      const c = step.condition || { type: 'any' };
      let ok = true;
      let reason = '';
      if (r.error) { ok = false; reason = r.error; }
      else if (r.timedOut) { ok = false; reason = `超过 ${cfg.timeoutMs || 300000}ms 超时`; }
      else if (c.type === 'exit0') { ok = r.code === 0; reason = `exit ${r.code}`; }
      else if (c.type === 'contains') { ok = r.out.includes(c.value); if (!ok) reason = `输出未包含「${c.value}」`; }
      else if (c.type === 'equals') { ok = r.out.trim() === c.value.trim(); if (!ok) reason = '输出不等于指定内容'; }
      else if (c.type === 'command') {
        send({ type: 'node-check', serverId: s.id, stage: si, step: i, command: c.value });
        const chk = await pipeExec(conn, c.value, r.out, 60000, null);
        ok = !chk.error && !chk.timedOut && chk.code === 0;
        reason = chk.error || (chk.timedOut ? '判断命令超时' : `判断命令 exit ${chk.code}`);
      }
      send({ type: 'node-result', serverId: s.id, stage: si, step: i, ok, reason, code: r.code == null ? null : r.code });
      if (!ok) {
        send({ type: 'stage-fail', serverId: s.id, stage: si, step: i });
        return false;
      }
    }
    return true;
  };

  const participated = new Set();
  for (let si = 0; si < pipe.stages.length; si++) {
    if (aborted) return res.end();
    const stage = pipe.stages[si];
    const targets = unified ? resolvePipeTarget(all, pipe.target) : resolvePipeTarget(all, stage.target);
    if (!targets.length) {
      send({ type: 'node-empty', stage: si, name: stage.name, message: '目标机器为空（标签/分组没有匹配的服务器）' });
      participated.forEach((sid) => send({ type: 'chain-stop', serverId: sid, failedStage: si }));
      send({ type: 'run-done' });
      return res.end();
    }
    targets.forEach((s) => participated.add(s.id));
    const oks = await Promise.all(targets.map((s) => runStageOnServer(s, stage, si)));
    if (oks.some((ok) => !ok)) {
      participated.forEach((sid) => send({ type: 'chain-stop', serverId: sid, failedStage: si }));
      send({ type: 'run-done' });
      return res.end();
    }
  }
  participated.forEach((sid) => send({ type: 'chain-done', serverId: sid }));
  send({ type: 'run-done' });
  res.end();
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
            done(() => res.json({ ok: true, size, backup: '', created: true }));
          });
        }
        if (st.isDirectory()) return done(() => res.status(400).json({ error: '这是一个目录，不能写入' }));
        // 直接覆盖写入，保持原文件权限
        sftp.writeFile(p, content, (errW) => {
          if (errW) return done(() => res.status(500).json({ error: '写入失败: ' + errW.message }));
          sftp.chmod(p, st.mode & 0o7777, () => {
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

app.put('/api/commands', (req, res) => {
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
});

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

app.post('/api/history', (req, res) => {
  const b = req.body || {};
  const sid = String(b.serverId || '');
  const cmd = String(b.command || '').trim();
  if (!sid || !cmd || cmd.length > 4000) return res.status(400).json({ error: '参数错误' });
  const map = loadHistoryMap();
  const arr = Array.isArray(map[sid]) ? map[sid] : [];
  const i = arr.indexOf(cmd);
  if (i >= 0) arr.splice(i, 1);
  arr.unshift(cmd);
  if (arr.length > 5) arr.length = 5;
  map[sid] = arr;
  fs.writeFileSync(HISTORY_PATH, JSON.stringify(map, null, 2));
  res.json({ ok: true, history: arr });
});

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

app.get('/api/scripts', async (req, res) => {
  const s = loadServers().find((x) => x.id === req.query.serverId);
  if (!s) return res.json({ scripts: [], error: '未找到服务器' });
  if (!s.scriptsDir) return res.json({ scripts: [], error: '' });
  try {
    const conn = await getConnection(s);
    conn.sftp((err, sftp) => {
      if (err) {
        // 通道配额耗尽（MaxSessions 泄漏）时强制重连自愈
        if (/channel open failure/i.test(String(err.message))) dropConnection(s.id);
        return res.status(500).json({ scripts: [], error: 'SFTP 打开失败: ' + err.message });
      }
      sftp.readdir(s.scriptsDir, (err2, list) => {
        try { sftp.end(); } catch (_) { /* 已关闭 */ } // 关键：用完立即关闭，避免耗尽服务端 MaxSessions
        if (err2) return res.json({ scripts: [], error: `读取 ${s.scriptsDir} 失败: ${err2.message}` });
        const base = s.scriptsDir.replace(/\/+$/, '');
        const scripts = list
          .map((f) => f.filename)
          .filter((n) => n.endsWith('.sh'))
          .sort()
          .map((n) => base + '/' + n);
        res.json({ scripts, error: '' });
      });
    });
  } catch (e) {
    res.json({ scripts: [], error: e.message });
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
      stream.close(); // 终止远端脚本
    }, cfg.timeoutMs || 300000);

    // 客户端断开页面 -> 终止远端脚本，避免孤儿进程
    res.on('close', () => { if (!closed) { clearTimeout(timer); stream.close(); } });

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
  const n = loadServers().length;
  console.log(n ? `已加载 ${n} 台服务器（servers.json）` : '尚无服务器：请打开页面，在「服务器管理」中添加');
});
