/**
 * 流水线测试（node:test，无第三方测试框架）
 *
 * 覆盖「执行前可修改预设」机制的端到端链路（后端 HTTP API + NDJSON 运行流）：
 *   1. 命令步骤勾选预设后，点运行时随请求提交 presets（stepId → 修改后的命令），按该版本执行；
 *      未提交预设则回落默认命令；运行全程不暂停等待输入（不再有 input-request 事件）
 *   2. 「写文件」步骤：内容取运行前预设或配置的默认内容，经 SFTP 覆盖写入目标文件
 *
 * 环境准备：
 *   - 用 ssh2 的 Server 在本机随机端口模拟一台目标机器（exec 回显命令 + 最小 SFTP 服务，
 *     内存 Map 当文件系统），从而不依赖真实服务器即可跑完整流水线
 *   - 用 DASH_DATA_DIR/DASH_PORT 把 server.js 起在隔离的临时数据目录 + 随机端口上
 */
'use strict';

const { test } = require('node:test');
const assert = require('node:assert');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const crypto = require('node:crypto');
const { Server } = require('ssh2');

const ROOT = path.join(__dirname, '..');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = s.address().port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

// ---------------- 模拟 SSH 目标机（exec + 最小 SFTP） ----------------

// SFTP 协议常量（RFC draft-ietf-secsh-filexfer-02）
const FX = { OK: 0, EOF: 1, NO_SUCH_FILE: 2, PERMISSION_DENIED: 3, FAILURE: 4 };
const FXF = { WRITE: 0x2, CREAT: 0x8, TRUNC: 0x10 };

async function startFakeSsh() {
  const { privateKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  const keyPem = privateKey.export({ type: 'pkcs1', format: 'pem' });
  const state = {
    execLog: [],            // 收到的 exec 命令（断言实际执行了什么）
    files: new Map(),       // path -> { buf: Buffer, mode }（内存文件系统）
    userFiles: new Map(),   // `${username}\0${path}` -> { buf, mode }（按登录用户覆盖同路径内容，模拟多机差异）
    dirs: new Set(['/', '/tmp', '/root', '/etc', '/var']), // 目录集合（目录浏览测试用）
    signals: [],            // 收到的通道信号（验证「停止」真的向远端进程发了 SIGTERM）
    flakyCounts: new Map(), // flaky 命令已执行次数（前 N 次失败，之后成功）
  };
  const clients = new Set();
  const srv = new Server({ hostKeys: [keyPem] }, (client) => {
    clients.add(client);
    let username = ''; // 登录用户名（同路径按用户区分内容，模拟多机差异）
    client.on('authentication', (ctx) => { username = ctx.username; ctx.accept(); });
    client.on('error', () => {});
    client.on('end', () => clients.delete(client));
    client.on('session', (accept) => {
      const session = accept();
      session.on('signal', (acceptSig, _reject, info) => {
        state.signals.push((info && info.name) || '?');
        if (acceptSig) acceptSig();
      });
      session.on('exec', (accept, _reject, info) => {
        // 模拟登录 shell：服务端把流水线 / 巡检命令包成 ${SHELL:-/bin/bash} -lc '…'，
        // mock 在此剥壳还原原命令再分发（flakyCounts 等按原命令计数）
        const login = String(info.command).match(/^\$\{SHELL:-\/bin\/bash\} -lc '([\s\S]*)'$/);
        if (login) {
          state.loginWrappedCount = (state.loginWrappedCount || 0) + 1;
          info.command = login[1].replace(/'\\''/g, "'");
        }
        state.execLog.push(info.command);
        const stream = accept();
        if (info.command === 'colors') { // 输出 ANSI 颜色（前端渲染测试用）
          stream.write('\x1b[31m红色\x1b[0m \x1b[1;32m绿色加粗\x1b[0m \x1b[4;34m蓝色下划线\x1b[0m 普通文本\n');
          stream.exit(0);
          stream.end();
          return;
        }
        const slow = info.command.match(/^sleep (\d+(?:\.\d+)?)$/);
        if (slow) {
          // 慢命令：挂住指定秒数，除非收到信号或通道被关（模拟远端进程被 SIGTERM 杀掉）
          let ended = false;
          const finish = () => {
            if (ended) return;
            ended = true;
            clearTimeout(timer);
            try { stream.exit(0); stream.end(); } catch (_) {}
          };
          const timer = setTimeout(() => {
            if (!ended) { stream.write('slept\n'); finish(); }
          }, parseFloat(slow[1]) * 1000);
          session.on('signal', finish);  // 收到 SIGTERM 即结束
          stream.on('close', finish);    // 通道被客户端关闭也结束，避免挂住测试进程
          stream.resume();
          return;
        }
        const flaky = info.command.match(/^flaky (\d+) (.+)$/);
        if (flaky) {
          // flaky N cmd：前 N 次执行 exit 1，之后正常执行 cmd（验证重试）
          const n = state.flakyCounts.get(info.command) || 0;
          state.flakyCounts.set(info.command, n + 1);
          if (n < parseInt(flaky[1], 10)) {
            stream.stderr.write(`flaky fail #${n + 1}\n`);
            stream.exit(1);
          } else {
            stream.write('EXEC: ' + flaky[2] + '\n');
            stream.exit(0);
          }
          stream.end();
          return;
        }
        stream.write('EXEC: ' + info.command + '\n');
        stream.exit(0);
        stream.end();
      });
      session.on('sftp', (accept) => {
        const sftp = accept();
        const handles = new Map(); // handle(hex) -> 文件条目对象
        let hc = 0;
        const attrsOf = (f) => ({
          mode: 0o100000 | (f ? f.mode : 0o644),
          size: f ? f.buf.length : 0,
          uid: 0, gid: 0, atime: 0, mtime: 0,
        });
        // 同一路径按登录用户区分内容（多机文件对比测试：多台"服务器"共用本模拟机）
        const resolveFile = (p) => state.userFiles.get(username + '\0' + p) || state.files.get(p);
        const statReq = (id, p) => {
          const f = resolveFile(p);
          if (!f) return sftp.status(id, FX.NO_SUCH_FILE);
          sftp.attrs(id, attrsOf(f));
        };
        sftp.on('STAT', (id, p) => statReq(id, p.toString()));
        sftp.on('LSTAT', (id, p) => statReq(id, p.toString()));
        sftp.on('FSTAT', (id, h) => {
          const f = handles.get(h.toString('hex'));
          if (!f) return sftp.status(id, FX.FAILURE);
          sftp.attrs(id, attrsOf(f));
        });
        sftp.on('OPEN', (id, filename, pflags) => {
          const p = filename.toString();
          const f = resolveFile(p);
          const existed = !!f;
          if (!existed && !(pflags & FXF.CREAT)) return sftp.status(id, FX.NO_SUCH_FILE);
          let entry = f;
          if (existed && (pflags & FXF.TRUNC)) f.buf = Buffer.alloc(0);
          else if (!existed) { entry = { buf: Buffer.alloc(0), mode: 0o644 }; state.files.set(p, entry); }
          const h = Buffer.alloc(4);
          h.writeUInt32BE(++hc, 0);
          handles.set(h.toString('hex'), entry);
          sftp.handle(id, h);
        });
        sftp.on('READ', (id, h, offset, len) => {
          const f = handles.get(h.toString('hex'));
          if (!f) return sftp.status(id, FX.FAILURE);
          if (offset >= f.buf.length) return sftp.status(id, 1); // EOF
          sftp.data(id, f.buf.slice(offset, Math.min(offset + len, f.buf.length)));
        });
        sftp.on('WRITE', (id, h, offset, data) => {
          const f = handles.get(h.toString('hex'));
          if (!f) return sftp.status(id, FX.FAILURE);
          const end = offset + data.length;
          if (end > f.buf.length) {
            const nb = Buffer.alloc(end);
            f.buf.copy(nb, 0);
            f.buf = nb;
          }
          data.copy(f.buf, offset);
          sftp.status(id, FX.OK);
        });
        sftp.on('CLOSE', (id, h) => {
          handles.delete(h.toString('hex'));
          dirHandles.delete(h.toString('hex'));
          sftp.status(id, FX.OK);
        });
        // 目录浏览（/api/fs 用）：OPENDIR → READDIR（一轮 name，再一轮 EOF）→ CLOSE
        const dirHandles = new Map();
        sftp.on('OPENDIR', (id, p) => {
          const path = p.toString();
          if (!state.dirs.has(path)) return sftp.status(id, FX.NO_SUCH_FILE);
          const h = Buffer.alloc(4);
          h.writeUInt32BE(++hc, 0);
          dirHandles.set(h.toString('hex'), { path, done: false });
          sftp.handle(id, h);
        });
        sftp.on('READDIR', (id, h) => {
          const dh = dirHandles.get(h.toString('hex'));
          if (!dh) return sftp.status(id, FX.FAILURE);
          if (dh.done) return sftp.status(id, 1); // EOF
          dh.done = true;
          const parent = dh.path === '/' ? '' : dh.path;
          const entries = [];
          state.dirs.forEach((d) => {
            if (d !== '/' && (parent === '' ? d.lastIndexOf('/') === 0 : d.startsWith(parent + '/') && d.slice(parent.length + 1).indexOf('/') < 0)) {
              entries.push({ filename: d.slice(parent.length + 1), longname: d, attrs: { mode: 0o040755, size: 4096, uid: 0, gid: 0, atime: 0, mtime: 0 } });
            }
          });
          state.files.forEach((_f, fp) => {
            if (fp.startsWith(parent + '/') && fp.slice(parent.length + 1).indexOf('/') < 0) {
              entries.push({ filename: fp.slice(parent.length + 1), longname: fp, attrs: { mode: 0o100644, size: _f.buf.length, uid: 0, gid: 0, atime: 0, mtime: 0 } });
            }
          });
          if (!entries.length) return sftp.status(id, 1); // 空目录直接 EOF
          sftp.name(id, entries);
        });
        sftp.on('SETSTAT', (id, p, attrs) => {
          const f = state.files.get(p.toString());
          if (!f) return sftp.status(id, FX.NO_SUCH_FILE);
          if (attrs && attrs.mode != null) f.mode = attrs.mode & 0o7777;
          sftp.status(id, FX.OK);
        });
        sftp.on('FSETSTAT', (id, h, attrs) => {
          const p = handles.get(h.toString('hex'));
          const f = p && state.files.get(p);
          if (!f) return sftp.status(id, FX.FAILURE);
          if (attrs && attrs.mode != null) f.mode = attrs.mode & 0o7777;
          sftp.status(id, FX.OK);
        });
      });
    });
  });
  const port = await new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve(srv.address().port)));
  return { srv, port, state, clients };
}

// ---------------- 起被测服务（隔离数据目录 + 随机端口） ----------------

async function startDashboard(port) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'koala-test-'));
  const child = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: Object.assign({}, process.env, {
      DASH_DATA_DIR: dataDir,
      DASH_PORT: String(port),
      DASH_CRON_INTERVAL_MS: '300',   // 加速调度对表（定时流水线/告警规则测试用）
      DASH_ALERT_UNIT_MS: '1000',     // 告警规则「检查频率」单位缩为 1 秒（测试加速）
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child.stderr.on('data', (d) => process.stderr.write('[server] ' + d));
  const t0 = Date.now();
  for (;;) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/servers`);
      if (r.ok) break;
    } catch (_) { /* 尚未监听 */ }
    if (Date.now() - t0 > 20000) throw new Error('被测服务启动超时');
    await sleep(150);
  }
  return { child, dataDir };
}

// ---------------- NDJSON 运行流读取 ----------------

function collectEvents(resp) {
  const events = [];
  const waiters = [];
  let done = false;
  (async () => {
    const reader = resp.body.getReader();
    const dec = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done: d, value } = await reader.read();
      if (d) break;
      buf += dec.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line) continue;
        try { events.push(JSON.parse(line)); } catch (_) {}
        waiters.slice().forEach((fn) => fn()); // 遍历副本：未满足的等待继续留在队列里等后续事件
      }
    }
  })().catch(() => {}).finally(() => {
    done = true;
    waiters.slice().forEach((fn) => fn());
  });
  return {
    events,
    waitFor: (pred, label, timeoutMs = 10000) => new Promise((resolve, reject) => {
      const hit = events.find(pred);
      if (hit) return resolve(hit);
      if (done) return reject(new Error(`运行流已结束，未等到: ${label}（已收事件: ${events.map((e) => e.type).join(',')}）`));
      let timer = null;
      const poll = () => {
        const found = events.find(pred);
        if (found) {
          clearTimeout(timer);
          const i = waiters.indexOf(poll);
          if (i >= 0) waiters.splice(i, 1);
          resolve(found);
        } else if (done) {
          clearTimeout(timer);
          reject(new Error(`运行流已结束，未等到: ${label}（已收事件: ${events.map((e) => e.type).join(',')}）`));
        }
      };
      timer = setTimeout(() => {
        const i = waiters.indexOf(poll);
        if (i >= 0) waiters.splice(i, 1);
        reject(new Error(`等待超时: ${label}（已收事件: ${events.map((e) => e.type).join(',')}）`));
      }, timeoutMs);
      waiters.push(poll);
    }),
  };
}

// ---------------- 公共夹具 ----------------

let base;
let child;
let dataDir;
let ssh;
let serverId;

test.before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  ssh = await startFakeSsh();
  ({ child, dataDir } = await startDashboard(port));
  const r = await fetch(base + '/api/servers', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'fake-ssh', host: '127.0.0.1', port: ssh.port, username: 'u', password: 'p' }),
  });
  const d = await r.json();
  assert.equal(r.status, 200, '添加模拟服务器失败: ' + JSON.stringify(d));
  serverId = d.server.id;
});

test.after(async () => {
  if (child) {
    child.kill('SIGKILL');
    await new Promise((r) => child.on('exit', r));
  }
  if (ssh) {
    for (const c of ssh.clients) { try { c.end(); } catch (_) {} }
    await Promise.race([new Promise((r) => ssh.srv.close(r)), sleep(2000)]);
  }
  if (dataDir) fs.rmSync(dataDir, { recursive: true, force: true });
});

const postJson = (url, body) => fetch(base + url, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json' },
  body: JSON.stringify(body),
});

const makePipe = (steps, schedule) => Object.assign({
  name: 'T',
  scope: 'per-stage',
  stages: [{
    name: '模块1',
    target: { groups: [], tags: [], serverIds: [serverId] },
    steps,
  }],
}, schedule ? { schedule } : {});

async function createPipeline(steps, schedule) {
  const r = await postJson('/api/pipelines', makePipe(steps, schedule));
  const d = await r.json();
  assert.equal(r.status, 200, '创建流水线失败: ' + JSON.stringify(d));
  return d.pipeline;
}

// 发起运行；presets: { [步骤id]: 命令或文件内容 }（执行前可修改预设）；envId: 环境切换；paramValues: 运行时输入参数
async function startRun(id, presets, envId, paramValues) {
  const resp = await fetch(`${base}/api/pipelines/${id}/run`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ presets: presets || {}, envId: envId || '', paramValues: paramValues || {} }),
  });
  assert.equal(resp.status, 200);
  return collectEvents(resp);
}

// ---------------- 配置侧：字段保存与校验 ----------------

test('并发添加服务器不丢数据（数据文件写入串行化）', async () => {
  const rs = await Promise.all(Array.from({ length: 8 }, (_, i) =>
    postJson('/api/servers', { name: 'cc-' + i, host: '127.0.0.1', port: 22, username: 'u' + i, password: 'p' })));
  rs.forEach((r) => assert.equal(r.status, 200));
  const list = await (await fetch(base + '/api/servers')).json();
  assert.equal(list.servers.filter((s) => s.name.startsWith('cc-')).length, 8, '并发写入不应互相覆盖');
});

test('配置：旧格式步骤（无 type/editable）默认为普通命令步骤', async () => {
  const p = await createPipeline([
    { name: '旧步骤', command: 'ls -l', condition: { type: 'exit0', value: '' } },
  ]);
  const st = p.stages[0].steps[0];
  assert.equal(st.type, 'command');
  assert.equal(st.editable, false);
  assert.equal(st.command, 'ls -l');
});

test('配置：editable 与写文件步骤字段可保存', async () => {
  const p = await createPipeline([
    { name: '常规', command: 'ls -l', condition: { type: 'any', value: '' } },
    { name: '可修改', command: 'ls -l', editable: true, condition: { type: 'any', value: '' } },
    { name: '写文件·预设', type: 'file', filePath: '/tmp/koala-preset.txt', content: '', editable: true, command: '' },
    { name: '写文件·默认内容', type: 'file', filePath: '/tmp/koala-default.txt', content: 'DEFAULT', editable: false, command: '' },
  ]);
  const steps = p.stages[0].steps;
  assert.equal(steps[0].editable, false);
  assert.equal(steps[1].editable, true);
  assert.equal(steps[2].type, 'file');
  assert.equal(steps[2].filePath, '/tmp/koala-preset.txt');
  assert.equal(steps[2].command, '');           // 写文件步骤不要求命令
  assert.equal(steps[2].editable, true);        // 写文件步骤也可勾选预设（勾选后默认内容可留空）
  assert.equal(steps[2].content, '');
  assert.equal(steps[3].editable, false);
  assert.equal(steps[3].content, 'DEFAULT');    // 未勾选预设的写文件步骤保存默认内容
  assert.equal(steps[2].condition.type, 'any'); // 写文件步骤不走成功条件

  // 持久化后读回一致
  const list = await (await fetch(base + '/api/pipelines')).json();
  const saved = list.pipelines.find((x) => x.id === p.id);
  assert.ok(saved);
  assert.equal(saved.stages[0].steps[1].editable, true);
  assert.equal(saved.stages[0].steps[2].type, 'file');
  assert.equal(saved.stages[0].steps[2].editable, true);
  assert.equal(saved.stages[0].steps[3].content, 'DEFAULT');
});

test('配置：写文件步骤路径非法/为空返回 400', async () => {
  for (const filePath of ['relative/path', '']) {
    const r = await postJson('/api/pipelines', makePipe([
      { name: '写文件', type: 'file', filePath, command: '' },
    ]));
    assert.equal(r.status, 400, `路径 "${filePath}" 应被拒绝`);
    assert.match((await r.json()).error, /路径不合法/);
  }
});

test('配置：命令步骤命令为空仍返回 400', async () => {
  const r = await postJson('/api/pipelines', makePipe([
    { name: '空命令', command: '   ', condition: { type: 'any', value: '' } },
  ]));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /命令不能为空/);
});

test('配置：未勾选预设的写文件步骤必须填默认内容', async () => {
  const r = await postJson('/api/pipelines', makePipe([
    { name: '写文件', type: 'file', filePath: '/tmp/x.txt', content: '', editable: false, command: '' },
  ]));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /默认写入内容/);
});

// ---------------- 运行侧：执行前可修改预设（命令） ----------------

test('运行：预设校验——空命令 400，未知步骤的预设被忽略', async () => {
  const p = await createPipeline([
    { name: '可修改', command: 'echo default', editable: true, condition: { type: 'any', value: '' } },
  ]);
  const stepId = p.stages[0].steps[0].id;

  // 空命令预设 → 400（运行不开始）
  let r = await postJson(`/api/pipelines/${p.id}/run`, { presets: { [stepId]: '   ' } });
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /预设命令不能为空/);

  // 未知步骤 id / 未勾选预设的步骤提交的预设 → 忽略，按默认命令正常跑
  ssh.state.execLog.length = 0;
  const run = await startRun(p.id, { 'nobody-else': 'echo injected' });
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.ok(ssh.state.execLog.includes('echo default'), '未知预设应被忽略，回落默认命令');
  assert.ok(!ssh.state.execLog.includes('echo injected'));
});

test('运行：预设——提交修改后的命令则按修改值执行，全程不暂停', async () => {
  ssh.state.execLog.length = 0;
  ssh.state.loginWrappedCount = 0;
  const p = await createPipeline([
    { name: '可修改', command: 'echo default', editable: true, condition: { type: 'any', value: '' } },
    { name: '后续', command: 'echo after', condition: { type: 'any', value: '' } },
  ]);
  const stepId = p.stages[0].steps[0].id;
  const run = await startRun(p.id, { [stepId]: 'echo changed' });

  const ns = await run.waitFor((e) => e.type === 'node-start', 'node-start');
  assert.equal(ns.command, 'echo changed', 'node-start 应携带实际执行的命令');
  const res = await run.waitFor((e) => e.type === 'node-result' && e.step === 0, 'step0结果');
  assert.equal(res.ok, true);
  await run.waitFor((e) => e.type === 'node-result' && e.step === 1 && e.ok === true, 'step1结果');
  await run.waitFor((e) => e.type === 'run-done', 'run-done');

  assert.ok(ssh.state.execLog.includes('echo changed'), '远端应执行修改后的命令');
  assert.ok(!ssh.state.execLog.includes('echo default'), '不应执行默认命令');
  assert.ok(ssh.state.execLog.includes('echo after'), '后续步骤正常执行');
  assert.ok(ssh.state.loginWrappedCount >= 2, '步骤命令应以登录 shell（${SHELL:-/bin/bash} -lc）包装执行');
  // 运行过程中不再暂停等待输入
  assert.ok(!run.events.some((e) => e.type === 'input-request'), '不应出现 input-request 事件');
});

test('运行：未提交预设时按默认命令直接执行（不等待输入）', async () => {
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '可修改', command: 'echo default', editable: true, condition: { type: 'any', value: '' } },
  ]);
  const run = await startRun(p.id, {});
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.ok(ssh.state.execLog.includes('echo default'));
  assert.ok(!run.events.some((e) => e.type === 'input-request'), '不应出现 input-request 事件');
});

// ---------------- 运行侧：写文件步骤 ----------------

test('运行：写文件预设——运行前提交的内容覆盖写入（已存在则保持权限）', async () => {
  const fp = '/tmp/koala-pipe-' + crypto.randomBytes(4).toString('hex') + '.txt';
  ssh.state.files.set(fp, { buf: Buffer.from('OLD CONTENT', 'utf8'), mode: 0o600 }); // 预置旧内容

  const p = await createPipeline([
    { name: '写配置', type: 'file', filePath: fp, editable: true, content: '', command: '' },
  ]);
  const stepId = p.stages[0].steps[0].id;
  const content = 'hello koala\nline2=配置内容';
  const run = await startRun(p.id, { [stepId]: content });

  const ns = await run.waitFor((e) => e.type === 'node-start', 'node-start');
  assert.equal(ns.filePath, fp, 'node-start 应携带写入的文件路径');
  const res = await run.waitFor((e) => e.type === 'node-result', 'node-result');
  assert.equal(res.ok, true, '写入应成功: ' + res.reason);
  assert.match(res.reason, /已覆盖写入/);
  await run.waitFor((e) => e.type === 'run-done', 'run-done');

  const f = ssh.state.files.get(fp);
  assert.equal(f.buf.toString('utf8'), content, '文件内容应被预设内容整篇覆盖');
  assert.equal(f.mode, 0o600, '覆盖写入应保持原文件权限');
  assert.ok(!run.events.some((e) => e.type === 'input-request'));
});

test('运行：未勾选预设的写文件步骤按配置的默认内容直接写入', async () => {
  const fp = '/tmp/koala-new-' + crypto.randomBytes(4).toString('hex') + '.txt';
  const p = await createPipeline([
    { name: '静态写入', type: 'file', filePath: fp, editable: false, content: 'DEFAULT CONTENT', command: '' },
  ]);
  const run = await startRun(p.id, {});
  const res = await run.waitFor((e) => e.type === 'node-result', 'node-result');
  assert.equal(res.ok, true);
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.equal(ssh.state.files.get(fp).buf.toString('utf8'), 'DEFAULT CONTENT');
  assert.ok(!run.events.some((e) => e.type === 'input-request'));
});

// ---------------- 运行侧：停止 / 并发锁 / 运行历史 ----------------

test('运行：停止时终止远端正在执行的命令，后续步骤不再执行', async () => {
  ssh.state.signals.length = 0;
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '慢命令', command: 'sleep 8', condition: { type: 'any', value: '' } },
    { name: '不应执行', command: 'echo nope', condition: { type: 'any', value: '' } },
  ]);
  const ctrl = new AbortController();
  const resp = await fetch(`${base}/api/pipelines/${p.id}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: ctrl.signal,
  });
  assert.equal(resp.status, 200);
  const run = collectEvents(resp);
  await run.waitFor((e) => e.type === 'node-start', 'node-start');
  await sleep(300); // 确保慢命令已在执行
  ctrl.abort();

  // 停止应向远端进程发 SIGTERM（真实服务器上 sshd 会转发信号终止进程）
  const t0 = Date.now();
  while (!ssh.state.signals.length && Date.now() - t0 < 5000) await sleep(100);
  assert.equal(ssh.state.signals.length, 1, '应向远端命令发送 SIGTERM');
  assert.equal(ssh.state.signals[0], 'TERM');
  assert.ok(!ssh.state.execLog.includes('echo nope'), '停止后不应执行后续步骤');
});

test('运行：同一流水线并发运行返回 409，中止后可再次运行', async () => {
  const p = await createPipeline([
    { name: '慢命令', command: 'sleep 6', condition: { type: 'any', value: '' } },
  ]);
  const ctrl = new AbortController();
  const resp = await fetch(`${base}/api/pipelines/${p.id}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: ctrl.signal,
  });
  const run = collectEvents(resp);
  await run.waitFor((e) => e.type === 'node-start', 'node-start');

  const r2 = await fetch(`${base}/api/pipelines/${p.id}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
  });
  assert.equal(r2.status, 409, '运行中再次发起应被拒绝');
  await r2.text(); // 释放连接

  ctrl.abort();
  await sleep(600); // 等服务端释放锁（res close）
  const ctrl3 = new AbortController();
  const r3 = await fetch(`${base}/api/pipelines/${p.id}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: ctrl3.signal,
  });
  assert.equal(r3.status, 200, '中止后应允许再次运行');
  ctrl3.abort();
});

test('运行历史：成功与中止的运行均落档，可查详情、可删除', async () => {
  // 成功的运行（带预设）
  const p = await createPipeline([
    { name: '带预设', command: 'echo default', editable: true, condition: { type: 'any', value: '' } },
  ]);
  const sid = p.stages[0].steps[0].id;
  const run = await startRun(p.id, { [sid]: 'echo hist-preset' });
  await run.waitFor((e) => e.type === 'run-done', 'run-done');

  const list = await (await fetch(`${base}/api/runs?pipelineId=${p.id}`)).json();
  assert.equal((list.runs || []).length, 1);
  const rec0 = list.runs[0];
  assert.equal(rec0.status, 'ok');
  assert.equal(rec0.okCount, 1);
  assert.equal(rec0.failCount, 0);

  const det = await (await fetch(`${base}/api/runs/${rec0.id}`)).json();
  assert.equal(det.run.results[0].command, 'echo hist-preset', '详情应记录实际执行的命令');
  assert.equal(det.run.results[0].ok, true);
  assert.ok(det.run.presets.length === 1 && /hist-preset/.test(det.run.presets[0].value), '应记录预设快照');
  assert.match(det.run.outputs[serverId] || '', /EXEC: echo hist-preset/, '应记录输出尾部');

  // 中止的运行 → status=aborted
  const p2 = await createPipeline([
    { name: '慢命令', command: 'sleep 6', condition: { type: 'any', value: '' } },
  ]);
  const ctrl = new AbortController();
  const resp = await fetch(`${base}/api/pipelines/${p2.id}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: ctrl.signal,
  });
  const run2 = collectEvents(resp);
  await run2.waitFor((e) => e.type === 'node-start', 'node-start');
  ctrl.abort();

  const t0 = Date.now();
  let rec2 = null;
  while (Date.now() - t0 < 5000) {
    const l2 = await (await fetch(`${base}/api/runs?pipelineId=${p2.id}`)).json();
    rec2 = (l2.runs || [])[0];
    if (rec2 && rec2.status === 'aborted') break;
    await sleep(100);
  }
  assert.ok(rec2 && rec2.status === 'aborted', '中止的运行应落档为 aborted');

  // 删除
  const del = await fetch(`${base}/api/runs/${rec0.id}`, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal((await fetch(`${base}/api/runs/${rec0.id}`)).status, 404);
});

// ---------------- 变量模板 ----------------

test('变量模板：命令与写文件内容按目标机器替换，未知占位符保留', async () => {
  ssh.state.execLog.length = 0;
  const fp = '/tmp/koala-tpl-' + crypto.randomBytes(4).toString('hex') + '.txt';
  const p = await createPipeline([
    { name: '模板命令', command: 'echo {{server.ip}} {{server.name}} {{server.group}} {{pipeline.name}} {{unknown.x}}', condition: { type: 'any', value: '' } },
    { name: '模板文件', type: 'file', filePath: fp, content: 'ip={{server.ip}}\ndate={{date}}\ntime-var={{time}}', command: '' },
  ]);
  const run = await startRun(p.id, {});
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const today = `${now.getFullYear()}-${p2(now.getMonth() + 1)}-${p2(now.getDate())}`;
  assert.ok(ssh.state.execLog.includes(`echo 127.0.0.1 fake-ssh 未分组 T {{unknown.x}}`),
    '命令应完成替换且未知占位符原样保留，实际: ' + JSON.stringify(ssh.state.execLog));
  const f = ssh.state.files.get(fp);
  assert.ok(f, '文件应写入');
  assert.equal(f.buf.toString('utf8').split('\n')[0], 'ip=127.0.0.1');
  assert.equal(f.buf.toString('utf8').split('\n')[1], 'date=' + today);
  assert.match(f.buf.toString('utf8').split('\n')[2], /^time-var=\d{2}:\d{2}:\d{2}$/);
});

test('变量模板：预设值也参与替换（提交模板原文，执行时替换）', async () => {
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '预设模板', command: 'echo default', editable: true, condition: { type: 'any', value: '' } },
  ]);
  const sid = p.stages[0].steps[0].id;
  const run = await startRun(p.id, { [sid]: 'echo preset-{{server.name}}' });
  const ns = await run.waitFor((e) => e.type === 'node-start', 'node-start');
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.equal(ns.command, 'echo preset-fake-ssh', 'node-start 回显的是替换后的实际命令');
  assert.ok(ssh.state.execLog.includes('echo preset-fake-ssh'), '执行前应替换预设中的变量');
});

// ---------------- 预设参数与结果高亮 ----------------

test('预设参数：date/text 注入命令替换；非法参数名 400；高亮规则随流水线保存', async () => {
  // 非法参数名 → 400
  let r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ]), { params: [{ name: '非法 名', type: 'text', value: 'x' }] }));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /参数名/);

  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '参数命令', command: 'echo v={{ver}} d={{bizdate}}', condition: { type: 'any', value: '' } },
  ]);
  const body = JSON.parse(JSON.stringify(p));
  body.params = [
    { name: 'ver', type: 'text', value: '1.2.3' },
    { name: 'bizdate', type: 'date', format: 'YYYY/MM/DD' },
  ];
  body.highlights = [{ pattern: 'ERROR', regex: false }, { pattern: 'FAIL\\d+', regex: true }];
  r = await fetch(base + '/api/pipelines/' + p.id, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.pipeline.params.length, 2);
  assert.equal(d.pipeline.highlights.length, 2);
  assert.equal(d.pipeline.highlights[1].regex, true);

  const run = await startRun(p.id, {});
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  const now = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  const want = `echo v=1.2.3 d=${now.getFullYear()}/${p2(now.getMonth() + 1)}/${p2(now.getDate())}`;
  assert.ok(ssh.state.execLog.includes(want), '参数应按定义替换，实际: ' + JSON.stringify(ssh.state.execLog));
});

// ---------------- 定时流水线 ----------------

test('定时：cron 校验与下次运行预览', async () => {
  const bad = await postJson('/api/pipelines', makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ], 'bad cron'));
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /定时表达式不合法/);

  const okPrev = await fetch(base + '/api/cron/preview?expr=' + encodeURIComponent('0 3 * * *'));
  const d = await okPrev.json();
  assert.equal(okPrev.status, 200);
  assert.equal(d.next.length, 3);
  d.next.forEach((iso) => {
    assert.equal(new Date(iso).getHours(), 3, '每天本地 3 点（匹配按本地时区）');
    assert.equal(new Date(iso).getMinutes(), 0);
  });
  const badPrev = await fetch(base + '/api/cron/preview?expr=' + encodeURIComponent('x'));
  assert.equal(badPrev.status, 400);
});

test('定时：到点按默认值自动执行（跳过预设）；运行中则记 skipped', async () => {
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '定时命令', command: 'echo scheduled-{{server.name}}', condition: { type: 'any', value: '' } },
  ], '* * * * *');
  const p2p = await createPipeline([
    { name: '定时预设步骤', command: 'echo default-only', editable: true, condition: { type: 'any', value: '' } },
  ], '* * * * *');

  const t0 = Date.now();
  let rec1 = null;
  let rec2 = null;
  while (Date.now() - t0 < 10000 && !(rec1 && rec2)) {
    const l = await (await fetch(`${base}/api/runs`)).json();
    rec1 = (l.runs || []).find((r) => r.pipelineId === p.id && r.trigger === 'schedule' && r.status === 'ok');
    rec2 = (l.runs || []).find((r) => r.pipelineId === p2p.id && r.trigger === 'schedule' && r.status === 'ok');
    await sleep(200);
  }
  assert.ok(rec1, '应出现定时触发的运行记录');
  assert.ok(rec2, '含预设步骤的流水线也应定时按默认值执行');
  assert.ok(ssh.state.execLog.includes('echo scheduled-fake-ssh'), '定时运行应执行（含模板替换）');
  assert.ok(ssh.state.execLog.includes('echo default-only'), '调度不收集预设，直接用默认命令');

  // 运行中触发调度 → 记 skipped
  const p3 = await createPipeline([
    { name: '占用', command: 'sleep 4', condition: { type: 'any', value: '' } },
  ], '* * * * *');
  const ctrl = new AbortController();
  const resp = await fetch(`${base}/api/pipelines/${p3.id}/run`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', signal: ctrl.signal,
  });
  const run = collectEvents(resp);
  await run.waitFor((e) => e.type === 'node-start', 'node-start');
  const t1 = Date.now();
  let skipRec = null;
  while (Date.now() - t1 < 6000 && !skipRec) {
    const l = await (await fetch(`${base}/api/runs?pipelineId=${p3.id}`)).json();
    skipRec = (l.runs || []).find((r) => r.status === 'skipped' && r.trigger === 'schedule');
    await sleep(150);
  }
  ctrl.abort();
  assert.ok(skipRec, '运行中的流水线被调度触发时应记 skipped');
  assert.match(skipRec.note || '', /跳过/);

  // 清理定时流水线，避免影响后续用例
  for (const x of [p, p2p, p3]) {
    await fetch(`${base}/api/pipelines/${x.id}`, { method: 'DELETE' });
  }
});

// ---------------- 步骤级超时与重试 ----------------

test('步骤重试：失败自动重试指定次数，历史标注「第 n 次尝试」', async () => {
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '会失败两次', command: 'flaky 2 echo recovered', condition: { type: 'exit0', value: '' }, retries: 2 },
  ]);
  const run = await startRun(p.id, {});
  const retryEv = await run.waitFor((e) => e.type === 'node-retry', 'node-retry');
  assert.equal(retryEv.attempt, 1, '第一次失败后应发 node-retry');
  assert.match(retryEv.reason, /exit 1/);
  const res = await run.waitFor((e) => e.type === 'node-result', 'node-result');
  assert.equal(res.ok, true, '重试后应成功');
  await run.waitFor((e) => e.type === 'run-done', 'run-done');

  const n = ssh.state.execLog.filter((c) => c === 'flaky 2 echo recovered').length;
  assert.equal(n, 3, '应执行 1+2 次');
  const list = await (await fetch(`${base}/api/runs?pipelineId=${p.id}`)).json();
  const det = await (await fetch(`${base}/api/runs/${list.runs[0].id}`)).json();
  assert.equal(det.run.results[0].attempt, 3, '历史应标注第 3 次尝试');
});

test('步骤重试：未启用时不重试（保持默认行为）', async () => {
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '一直失败', command: 'flaky 9 echo no', condition: { type: 'exit0', value: '' } },
  ]);
  const run = await startRun(p.id, {});
  const res = await run.waitFor((e) => e.type === 'node-result', 'node-result');
  assert.equal(res.ok, false);
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.equal(ssh.state.execLog.filter((c) => c === 'flaky 9 echo no').length, 1, '未启用重试只应执行一次');
});

test('步骤超时：勾选后按步骤值超时（不等全局 5 分钟）', async () => {
  const p = await createPipeline([
    { name: '慢命令', command: 'sleep 5', condition: { type: 'any', value: '' }, timeoutMs: 700 },
  ]);
  const t0 = Date.now();
  const run = await startRun(p.id, {});
  const res = await run.waitFor((e) => e.type === 'node-result', 'node-result');
  assert.equal(res.ok, false, '步骤超时应判失败');
  assert.match(res.reason, /700ms 超时/);
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.ok(Date.now() - t0 < 4500, `应在步骤超时后很快结束（实际 ${Date.now() - t0}ms）`);
});

// ---------------- 远程目录浏览 ----------------

test('目录浏览：/api/fs 列出目录与文件', async () => {
  const fname = 'koala-fs-' + crypto.randomBytes(3).toString('hex') + '.txt';
  ssh.state.files.set('/tmp/' + fname, { buf: Buffer.from('x'), mode: 0o644 });

  const root = await (await fetch(`${base}/api/fs?serverId=${serverId}&path=/`)).json();
  assert.ok(root.ok);
  assert.ok(root.dirs.includes('tmp'), '根目录应含 tmp：' + JSON.stringify(root.dirs));
  assert.ok(root.dirs.includes('etc'));

  const tmp = await (await fetch(`${base}/api/fs?serverId=${serverId}&path=/tmp`)).json();
  assert.ok(tmp.ok);
  assert.ok(tmp.files.includes(fname), '/tmp 应列出文件：' + JSON.stringify(tmp.files));
  assert.ok(tmp.dirs.includes('root') === false || true); // /root 不在 /tmp 下
  assert.ok(!tmp.dirs.includes('root'), '/tmp 下不应有 root 目录');

  const bad = await fetch(`${base}/api/fs?serverId=${serverId}&path=/nope`);
  assert.equal(bad.status, 404);
  const noServer = await fetch(`${base}/api/fs?serverId=zzz&path=/`);
  assert.equal(noServer.status, 400);
});

// ---------------- 备份 / 恢复 ----------------

test('备份：导出默认不含凭据；导入可还原流水线与可选加密服务器块', async () => {
  const p = await createPipeline([
    { name: '备份目标', command: 'echo bk', condition: { type: 'any', value: '' } },
  ]);
  const ex = await (await fetch(base + '/api/backup/export')).json();
  assert.equal(ex.app, 'KoalaServer');
  assert.ok(ex.pipelines.some((x) => x.id === p.id));
  assert.ok(!('serversFile' in ex), '默认导出不应包含服务器块');

  const ex2 = await (await fetch(base + '/api/backup/export?includeServers=1')).json();
  assert.ok(typeof ex2.serversFile === 'string', '勾选后应包含加密块');

  // 导入：同 id 流水线覆盖；加密服务器块按新条目并入（同默认 DASH_ENC_KEY 可解密）
  const imp = await postJson('/api/backup/import', { data: ex2 });
  assert.equal(imp.status, 200);
  const di = await imp.json();
  assert.ok(di.pipelines.updated >= 1, '同 id 流水线应被覆盖: ' + JSON.stringify(di.pipelines));
  assert.ok(di.servers.added >= 1, '服务器应被并入: ' + JSON.stringify(di.servers));
  const servers = (await (await fetch(base + '/api/servers')).json()).servers;
  assert.ok(servers.length > di.servers.added, '原有服务器仍在');

  // 导入非法内容 → 400
  const bad = await postJson('/api/backup/import', { data: { app: 'x' } });
  assert.equal(bad.status, 400);
});

// ---------------- 服务器星标 ----------------

test('服务器星标：切换、列表可见、编辑不丢、未知 id 404', async () => {
  // 开星标
  let r = await fetch(`${base}/api/servers/${serverId}/star`, { method: 'POST' });
  assert.equal(r.status, 200);
  assert.equal((await r.json()).starred, true);
  let list = await (await fetch(base + '/api/servers')).json();
  assert.equal(list.servers.find((x) => x.id === serverId).starred, true, '列表应带出星标状态');

  // 编辑服务器（改名）不应清掉星标
  r = await fetch(`${base}/api/servers/${serverId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'fake-starred' }),
  });
  assert.equal(r.status, 200);
  list = await (await fetch(base + '/api/servers')).json();
  const sAfter = list.servers.find((x) => x.id === serverId);
  assert.equal(sAfter.starred, true, '编辑后星标应保留');
  assert.equal(sAfter.name, 'fake-starred');

  // 关星标 + 改回名字，避免影响其他用例
  r = await fetch(`${base}/api/servers/${serverId}/star`, { method: 'POST' });
  assert.equal((await r.json()).starred, false);
  await fetch(`${base}/api/servers/${serverId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'fake-ssh' }),
  });
  list = await (await fetch(base + '/api/servers')).json();
  assert.equal(list.servers.find((x) => x.id === serverId).starred, false, '再次切换应关闭');

  // 未知服务器 → 404
  r = await fetch(`${base}/api/servers/zzz/star`, { method: 'POST' });
  assert.equal(r.status, 404);
});

test('Excel 导出 / 导入：备注与本机常用命令随表格往返', async () => {
  const XLSX = require('xlsx');
  // 准备一台带备注和常用命令的服务器
  await fetch(`${base}/api/servers/${serverId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      note: 'Redis 主库，登录先看日志',
      commands: [
        { name: '看日志', cmd: 'tail -f /var/log/redis/redis.log' },
        { name: '', cmd: 'redis-cli info memory' },
      ],
    }),
  });

  // 导出 → 「备注」「本机常用命令」列存在且内容正确（命令每行一条：名称|命令）
  const buf = Buffer.from(await (await fetch(base + '/api/servers/export')).arrayBuffer());
  const wb = XLSX.read(buf, { type: 'buffer' });
  const rows = XLSX.utils.sheet_to_json(wb.Sheets[wb.SheetNames[0]], { defval: '' });
  const mine = rows.find((x) => x['名称'] === 'fake-ssh');
  assert.ok(mine, '导出应包含该服务器');
  assert.equal(mine['备注'], 'Redis 主库，登录先看日志');
  assert.equal(mine['本机常用命令'], '看日志|tail -f /var/log/redis/redis.log\n|redis-cli info memory');

  // 导入一台新机器（带备注 + 常用命令列）→ 字段还原
  const wb2 = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb2, XLSX.utils.json_to_sheet([{
    '名称': 'excel-in', '主机': '10.9.9.9', '端口': 22, '用户名': 'root',
    '密码': 'pw', '私钥路径': '', '分组': '导入组', '标签': 'a, b',
    '备注': '从表格导入的机器', '本机常用命令': '看磁盘|df -h\nuptime',
  }]), '服务器');
  const b64 = XLSX.write(wb2, { type: 'base64', bookType: 'xlsx' });
  const imp = await postJson('/api/servers/import', { data: b64 });
  assert.equal(imp.status, 200);
  assert.equal((await imp.json()).added, 1);
  const list = await (await fetch(base + '/api/servers')).json();
  const got = list.servers.find((x) => x.name === 'excel-in');
  assert.ok(got, '导入机器应存在');
  assert.equal(got.group, '导入组');
  assert.equal(got.note, '从表格导入的机器', '备注应随导入还原');
  assert.deepEqual(got.commands, [
    { name: '看磁盘', cmd: 'df -h' },
    { name: '', cmd: 'uptime' },
  ], '本机常用命令应随导入还原');

  // 清理：删导入机，还原 fake-ssh 的备注 / 命令
  await fetch(`${base}/api/servers/${got.id}`, { method: 'DELETE' });
  await fetch(`${base}/api/servers/${serverId}`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ note: '', commands: [] }),
  });
});

// ---------------- 告警：流水线失败事件 ----------------

test('告警：流水线失败产生事件、成功标记恢复、点开详情即确认', async () => {
  const mkBody = (alertOnFail) => ({
    name: alertOnFail ? '告警流水线' : '不告警流水线',
    scope: 'per-stage',
    alertOnFail,
    stages: [{
      name: '模块1',
      target: { groups: [], tags: [], serverIds: [serverId] },
      steps: [{ name: '必败', command: 'flaky 99 echo no', condition: { type: 'exit0', value: '' } }],
    }],
  });

  // 未勾 alertOnFail 的失败运行 → 不产生事件
  let p = (await (await postJson('/api/pipelines', mkBody(false))).json()).pipeline;
  await startRun(p.id, {});
  let events = (await (await fetch(base + '/api/alerts/events')).json()).events;
  assert.equal(events.filter((e) => e.source === 'pipeline').length, 0, '未勾开关不应产生事件');

  // 勾了 alertOnFail 的失败运行 → 产生未确认事件
  p = (await (await postJson('/api/pipelines', mkBody(true))).json()).pipeline;
  const run = await startRun(p.id, {});
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  const t0 = Date.now();
  let ev = null;
  while (Date.now() - t0 < 5000 && !ev) {
    events = (await (await fetch(base + '/api/alerts/events')).json()).events;
    ev = events.find((e) => e.source === 'pipeline' && e.refId === p.id && e.status === 'open');
    await sleep(100);
  }
  assert.ok(ev, '失败运行应产生未确认告警事件');
  assert.match(ev.title, /告警流水线/);
  assert.match(ev.detail, /必败/);
  let cnt = (await (await fetch(base + '/api/alerts/unacked-count')).json()).count;
  assert.ok(cnt >= 1, '未确认计数应 ≥1');

  // 再失败一次 → 同源聚合 count+1，不新增行
  await startRun(p.id, {});
  const t1 = Date.now();
  while (Date.now() - t1 < 5000) {
    events = (await (await fetch(base + '/api/alerts/events')).json()).events;
    const mine = events.filter((e) => e.source === 'pipeline' && e.refId === p.id);
    if (mine.length === 1 && mine[0].count >= 2) break;
    await sleep(100);
  }
  events = (await (await fetch(base + '/api/alerts/events')).json()).events;
  const mine = events.filter((e) => e.source === 'pipeline' && e.refId === p.id);
  assert.equal(mine.length, 1, '同源事件应聚合为一行');
  assert.ok(mine[0].count >= 2, '聚合计数应累加');

  // 修好流水线再跑成功 → 事件标记已恢复但仍未确认
  await fetch(base + '/api/pipelines/' + p.id, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({}, mkBody(true), {
      stages: [{
        name: '模块1',
        target: { groups: [], tags: [], serverIds: [serverId] },
        steps: [{ name: '成功', command: 'echo ok', condition: { type: 'any', value: '' } }],
      }],
    })),
  });
  const run2 = await startRun(p.id, {});
  await run2.waitFor((e) => e.type === 'run-done', 'run-done');
  const t2 = Date.now();
  while (Date.now() - t2 < 5000) {
    events = (await (await fetch(base + '/api/alerts/events')).json()).events;
    if ((events.find((e) => e.refId === p.id) || {}).recoveredAt) break;
    await sleep(100);
  }
  ev = (await (await fetch(base + '/api/alerts/events')).json()).events.find((e) => e.refId === p.id);
  assert.ok(ev.recoveredAt, '成功运行后事件应标记已恢复');
  assert.equal(ev.status, 'open', '恢复后仍保持未确认，等用户点开');

  // 点开详情（ack）→ 已确认，未确认数归零（本例仅此一条）
  const ack = await fetch(base + '/api/alerts/events/' + encodeURIComponent(ev.id) + '/ack', { method: 'POST' });
  assert.equal(ack.status, 200);
  const acked = (await ack.json()).event;
  assert.equal(acked.status, 'acked');
  assert.ok(acked.ackedAt);
  cnt = (await (await fetch(base + '/api/alerts/unacked-count')).json()).count;
  assert.equal(cnt, 0, '确认后未确认数应为 0');

  // 清理：删事件与流水线
  await fetch(base + '/api/alerts/events/' + encodeURIComponent(ev.id), { method: 'DELETE' });
  for (const x of [p]) await fetch(base + '/api/pipelines/' + x.id, { method: 'DELETE' });
});

// ---------------- 告警：规则实体与定时检查 ----------------

test('告警规则：校验与 CRUD', async () => {
  const base_body = {
    name: '规则',
    target: { groups: [], tags: [], serverIds: [serverId] },
    command: 'echo ok',
    condition: { type: 'exit0', value: '' },
    schedule: '0 23 * * *',
  };
  for (const [patch, msg] of [
    [{ name: ' ' }, '空名称'],
    [{ command: '' }, '空命令'],
    [{ schedule: 'bad cron' }, '非法定时'],
    [{ condition: { type: 'contains', value: '' } }, 'contains 无内容'],
    [{ target: { groups: [], tags: [], serverIds: [] } }, '空目标'],
  ]) {
    const r = await postJson('/api/alerts/rules', Object.assign({}, base_body, patch));
    assert.equal(r.status, 400, msg + ' 应被拒绝');
  }

  let r = await postJson('/api/alerts/rules', Object.assign(base_body, { name: '巡检A', schedule: '*/2 * * * *', silenceMin: 10 }));
  assert.equal(r.status, 200);
  const rule = (await r.json()).rule;
  assert.equal(rule.schedule, '*/2 * * * *');
  assert.equal(rule.silenceMin, 10);
  assert.equal(rule.enabled, true);

  r = await fetch(base + '/api/alerts/rules/' + rule.id, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({}, rule, { name: '巡检A改', enabled: false })),
  });
  assert.equal(r.status, 200);
  const list = await (await fetch(base + '/api/alerts/rules')).json();
  const got = list.rules.find((x) => x.id === rule.id);
  assert.equal(got.name, '巡检A改');
  assert.equal(got.enabled, false, '停用后不再检查（lastRunAt 保留）');

  r = await fetch(base + '/api/alerts/rules/' + rule.id, { method: 'DELETE' });
  assert.equal(r.status, 200);
  assert.equal((await fetch(base + '/api/alerts/rules/zzz', { method: 'DELETE' })).status, 404);
});

test('告警规则：到点检查异常聚合计数、恢复正常、目标为空产生事件', async () => {
  // cron 每分钟匹配 + DASH_ALERT_UNIT_MS=1000 → 约每秒检查一次；命令前 99 次都失败
  let r = await postJson('/api/alerts/rules', {
    name: '失败巡检',
    target: { groups: [], tags: [], serverIds: [serverId] },
    command: 'flaky 99 echo bad',
    condition: { type: 'exit0', value: '' },
    schedule: '* * * * *',
  });
  assert.equal(r.status, 200);
  const rule = (await r.json()).rule;

  const t0 = Date.now();
  let ev = null;
  while (Date.now() - t0 < 8000 && !ev) {
    const events = (await (await fetch(base + '/api/alerts/events')).json()).events;
    ev = events.find((e) => e.source === 'rule' && e.refId === rule.id && e.status === 'open');
    await sleep(200);
  }
  assert.ok(ev, '规则检查异常应产生事件');
  assert.match(ev.detail, /exit 1/);

  // 多轮检查 → 聚合计数增长，不刷行
  const t1 = Date.now();
  while (Date.now() - t1 < 6000) {
    const events = (await (await fetch(base + '/api/alerts/events')).json()).events;
    const mine = events.filter((e) => e.refId === rule.id);
    if (mine.length === 1 && mine[0].count >= 2) break;
    await sleep(200);
  }
  const events2 = (await (await fetch(base + '/api/alerts/events')).json()).events;
  const mine2 = events2.filter((e) => e.refId === rule.id);
  assert.equal(mine2.length, 1, '同源异常应聚合一行');
  assert.ok(mine2[0].count >= 2, '计数应随多轮检查累加');

  // 改成正常命令 → 自动标记恢复
  await fetch(base + '/api/alerts/rules/' + rule.id, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(Object.assign({}, rule, { command: 'echo fine' })),
  });
  const t2 = Date.now();
  while (Date.now() - t2 < 8000) {
    const events = (await (await fetch(base + '/api/alerts/events')).json()).events;
    if ((events.find((e) => e.refId === rule.id) || {}).recoveredAt) break;
    await sleep(200);
  }
  const evRec = (await (await fetch(base + '/api/alerts/events')).json()).events.find((e) => e.refId === rule.id);
  assert.ok(evRec.recoveredAt, '检查恢复正常后事件应标记恢复');

  // 目标机器被删除 → 下一轮检查产生「无法执行」事件
  const extra = await postJson('/api/servers', { name: 'tmp-target', host: '127.0.0.1', port: ssh.port, username: 'u2', password: 'p' });
  const extraId = (await extra.json()).server.id;
  r = await postJson('/api/alerts/rules', {
    name: '孤儿巡检',
    target: { groups: [], tags: [], serverIds: [extraId] },
    command: 'echo x',
    condition: { type: 'exit0', value: '' },
    schedule: '* * * * *',
  });
  const orphan = (await r.json()).rule;
  await fetch(base + '/api/servers/' + extraId, { method: 'DELETE' });
  const t3 = Date.now();
  let orphanEv = null;
  while (Date.now() - t3 < 8000 && !orphanEv) {
    const events = (await (await fetch(base + '/api/alerts/events')).json()).events;
    orphanEv = events.find((e) => e.refId === orphan.id);
    await sleep(200);
  }
  assert.ok(orphanEv, '目标为空的规则应产生无法执行事件');
  assert.match(orphanEv.detail, /目标机器为空/);

  // 清理
  await fetch(base + '/api/alerts/events', { method: 'DELETE' });
  await fetch(base + '/api/alerts/rules/' + rule.id, { method: 'DELETE' });
  await fetch(base + '/api/alerts/rules/' + orphan.id, { method: 'DELETE' });
});

test('告警规则：手动运行立即检查、失败产生事件、未知 id 404', async () => {
  // 正常命令（不设定时）→ 手动运行返回全部通过并更新 lastRunAt
  let r = await postJson('/api/alerts/rules', {
    name: '手动巡检',
    target: { groups: [], tags: [], serverIds: [serverId] },
    command: 'echo ok',
    condition: { type: 'exit0', value: '' },
  });
  assert.equal(r.status, 200);
  const okRule = (await r.json()).rule;
  ssh.state.loginWrappedCount = 0;
  r = await fetch(base + '/api/alerts/rules/' + okRule.id + '/run', { method: 'POST' });
  assert.equal(r.status, 200);
  let d = await r.json();
  assert.equal(d.targets, 1);
  assert.equal(d.failures.length, 0, '正常命令不应有失败');
  assert.ok(ssh.state.loginWrappedCount >= 1, '巡检命令应以登录 shell 包装执行');
  const rules1 = (await (await fetch(base + '/api/alerts/rules')).json()).rules;
  assert.ok((rules1.find((x) => x.id === okRule.id) || {}).lastRunAt, '手动运行应更新 lastRunAt');

  // 失败命令 → 返回失败摘要，并产生/聚合告警事件
  r = await postJson('/api/alerts/rules', {
    name: '手动巡检失败',
    target: { groups: [], tags: [], serverIds: [serverId] },
    command: 'flaky 99 echo bad',
    condition: { type: 'exit0', value: '' },
  });
  const badRule = (await r.json()).rule;
  r = await fetch(base + '/api/alerts/rules/' + badRule.id + '/run', { method: 'POST' });
  assert.equal(r.status, 200);
  d = await r.json();
  assert.equal(d.failures.length, 1);
  assert.match(d.failures[0], /exit 1/);
  const ev = (await (await fetch(base + '/api/alerts/events')).json()).events.find((e) => e.refId === badRule.id);
  assert.ok(ev, '手动运行异常应产生告警事件');

  assert.equal((await fetch(base + '/api/alerts/rules/zzz/run', { method: 'POST' })).status, 404);

  // 清理
  await fetch(base + '/api/alerts/events/' + encodeURIComponent(ev.id), { method: 'DELETE' });
  await fetch(base + '/api/alerts/rules/' + okRule.id, { method: 'DELETE' });
  await fetch(base + '/api/alerts/rules/' + badRule.id, { method: 'DELETE' });
});

// ---------------- 多机文件对比 ----------------

test('文件对比：同路径多机不同内容、逐台错误与参数校验', async () => {
  const fp = '/tmp/koala-cmp-' + crypto.randomBytes(4).toString('hex') + '.conf';
  ssh.state.files.set(fp, { buf: Buffer.from('name=base\nport=3306\n'), mode: 0o644 }); // 主服务器（用户 u）读到

  // 第二台机器（用户 u2）同路径不同内容，模拟配置漂移
  const s2 = await postJson('/api/servers', { name: 'cmp-b', host: '127.0.0.1', port: ssh.port, username: 'u2', password: 'p' });
  const s2id = (await s2.json()).server.id;
  ssh.state.userFiles.set('u2\0' + fp, { buf: Buffer.from('name=drift\nport=3307\n'), mode: 0o644 });

  const r = await postJson('/api/file/compare', { serverIds: [serverId, s2id], path: fp });
  assert.equal(r.status, 200);
  const d = await r.json();
  assert.equal(d.files.length, 2);
  assert.equal(d.files.find((f) => f.serverId === serverId).content, 'name=base\nport=3306\n');
  assert.equal(d.files.find((f) => f.serverId === s2id).content, 'name=drift\nport=3307\n');

  // 文件不存在的机器逐台返回错误，不影响其他机器
  const r2 = await postJson('/api/file/compare', { serverIds: [serverId, s2id], path: '/tmp/koala-missing-' + crypto.randomBytes(3).toString('hex') });
  const d2 = await r2.json();
  assert.equal(r2.status, 200);
  d2.files.forEach((f) => assert.match(f.error, /不存在/));

  // 参数校验
  assert.equal((await postJson('/api/file/compare', { serverIds: [], path: '/x' })).status, 400);
  assert.equal((await postJson('/api/file/compare', { serverIds: [serverId], path: 'relative' })).status, 400);

  await fetch(base + '/api/servers/' + s2id, { method: 'DELETE' });
  ssh.state.userFiles.delete('u2\0' + fp);
  ssh.state.files.delete(fp);
});

// ---------------- 访问令牌（独立实例） ----------------

test('访问令牌：DASH_TOKEN 启用后页面与 API 都要求令牌', async () => {
  const port = await freePort();
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'koala-tok-'));
  const c2 = spawn(process.execPath, [path.join(ROOT, 'server.js')], {
    env: Object.assign({}, process.env, { DASH_DATA_DIR: dir, DASH_PORT: String(port), DASH_TOKEN: 't0ken' }),
    stdio: ['ignore', 'ignore', 'ignore'],
  });
  try {
    const b = `http://127.0.0.1:${port}`;
    const t0 = Date.now();
    for (;;) { // 401 即视为启动就绪
      try { const r = await fetch(b + '/api/servers'); if (r.status === 401) break; } catch (_) {}
      if (Date.now() - t0 > 20000) throw new Error('令牌实例启动超时');
      await sleep(150);
    }
    assert.equal((await fetch(b + '/api/servers')).status, 401, '无令牌 API 应 401');
    assert.equal((await fetch(b + '/api/servers', { headers: { 'x-dash-token': 'wrong' } })).status, 401, '错令牌应 401');
    assert.equal((await fetch(b + '/api/servers', { headers: { 'x-dash-token': 't0ken' } })).status, 200, '对令牌应放行');
    const page = await fetch(b + '/');
    assert.match(await page.text(), /需要令牌/, '无令牌页面应显示引导页');
    const pageOk = await fetch(b + '/?token=t0ken');
    assert.match(await pageOk.text(), /KoalaServer/, '?token= 应能打开正常页面');
  } finally {
    c2.kill('SIGKILL');
    await new Promise((r) => c2.on('exit', r));
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------- 断点（暂停等人工确认） ----------------

test('断点：含断点步骤的流水线禁止配置定时', async () => {
  let r = await postJson('/api/pipelines', makePipe([
    { name: '停一秒', command: 'sleep 1', breakpoint: true, condition: { type: 'any', value: '' } },
  ], '0 3 * * *'));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /断点/);
  // 去掉定时则可保存，且 breakpoint 字段保留
  r = await postJson('/api/pipelines', makePipe([
    { name: '停一秒', command: 'sleep 1', breakpoint: true, condition: { type: 'any', value: '' } },
  ]));
  const d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.pipeline.stages[0].steps[0].breakpoint, true);
});

test('断点：手动运行暂停 → 确认继续 → 后续步骤执行，整体 ok', async () => {
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '第一步', command: 'echo one', breakpoint: true, condition: { type: 'any', value: '' } },
    { name: '第二步', command: 'echo two', condition: { type: 'any', value: '' } },
  ]);
  const run = await startRun(p.id, {});
  const cw = await run.waitFor((e) => e.type === 'confirm-wait', 'confirm-wait');
  assert.equal(cw.stepName, '第一步');
  assert.match(cw.summary, /fake-ssh: 成功/);
  // 暂停时第二步还没执行
  assert.ok(!ssh.state.execLog.includes('echo two'), '断点暂停时不应执行第二步');
  const cr = await postJson(`/api/pipelines/${p.id}/runs/${cw.runId}/confirm`, { action: 'resume' });
  assert.equal(cr.status, 200);
  await run.waitFor((e) => e.type === 'confirm-resumed' && e.action === 'resume', 'confirm-resumed');
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.ok(ssh.state.execLog.includes('echo two'), '确认后第二步应执行');
  const runs = await (await fetch(base + '/api/runs?pipelineId=' + p.id)).json();
  assert.equal(runs.runs[0].status, 'ok');
});

test('断点：确认终止 → 后续步骤不执行，档案为 aborted 且带备注', async () => {
  ssh.state.execLog.length = 0;
  const p = await createPipeline([
    { name: '查一下', command: 'echo check', breakpoint: true, condition: { type: 'any', value: '' } },
    { name: '危险的后续', command: 'echo dangerous', condition: { type: 'any', value: '' } },
  ]);
  const run = await startRun(p.id, {});
  const cw = await run.waitFor((e) => e.type === 'confirm-wait', 'confirm-wait');
  const cr = await postJson(`/api/pipelines/${p.id}/runs/${cw.runId}/confirm`, { action: 'abort' });
  assert.equal(cr.status, 200);
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.ok(!ssh.state.execLog.includes('echo dangerous'), '终止后不应执行后续步骤');
  const runs = await (await fetch(base + '/api/runs?pipelineId=' + p.id)).json();
  assert.equal(runs.runs[0].status, 'aborted');
  assert.match(runs.runs[0].note || '', /断点/);
});

test('断点：confirm 端点对未知/已结束运行 404、非法 action 400', async () => {
  const r1 = await postJson(`/api/pipelines/nope/runs/r00000/confirm`, { action: 'resume' });
  assert.equal(r1.status, 404);
  const p = await createPipeline([
    { name: '停', command: 'echo x', breakpoint: true, condition: { type: 'any', value: '' } },
  ]);
  const run = await startRun(p.id, {});
  const cw = await run.waitFor((e) => e.type === 'confirm-wait', 'confirm-wait');
  const bad = await postJson(`/api/pipelines/${p.id}/runs/${cw.runId}/confirm`, { action: 'wat' });
  assert.equal(bad.status, 400);
  await postJson(`/api/pipelines/${p.id}/runs/${cw.runId}/confirm`, { action: 'resume' });
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  const gone = await postJson(`/api/pipelines/${p.id}/runs/${cw.runId}/confirm`, { action: 'resume' });
  assert.equal(gone.status, 404, '运行已结束后 confirm 应 404');
});

// ---------------- 成功条件：输出不包含 ----------------

test('notcontains：输出包含设定串判失败、不包含判成功、缺值 400', async () => {
  let r = await postJson('/api/pipelines', makePipe([
    { name: 's', command: 'echo x', condition: { type: 'notcontains', value: '' } },
  ]));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /判断内容/);

  const bad = await createPipeline([
    { name: '包含', command: 'echo has ERROR inside', condition: { type: 'notcontains', value: 'ERROR' } },
  ]);
  const run1 = await startRun(bad.id, {});
  const ev1 = await run1.waitFor((e) => e.type === 'node-result', 'node-result');
  await run1.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.equal(ev1.ok, false, '输出包含 ERROR 应判失败');
  assert.match(ev1.reason, /输出包含了/);

  const good = await createPipeline([
    { name: '干净', command: 'echo all fine', condition: { type: 'notcontains', value: 'ERROR' } },
  ]);
  const run2 = await startRun(good.id, {});
  const ev2 = await run2.waitFor((e) => e.type === 'node-result', 'node-result');
  await run2.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.equal(ev2.ok, true, '输出不含 ERROR 应判成功');
});

// ---------------- 严格变量 + 预设参数新类型 ----------------

test('严格变量：磁盘旧流水线（命令用内置变量、无参数）加载时自动迁移为预设参数并照常替换', async () => {
  const legacyId = 'legacy-' + crypto.randomBytes(3).toString('hex');
  const legacy = [{
    id: legacyId,
    name: '旧流水线',
    scope: 'per-stage',
    schedule: '',
    alertOnFail: false,
    params: [],
    highlights: [],
    stages: [{
      name: '模块1',
      target: { groups: [], tags: [], serverIds: [serverId] },
      steps: [{ id: 'old1', name: '旧步骤', type: 'command', command: 'echo {{server.ip}} {{server.name}} {{date}}', condition: { type: 'any', value: '' } }],
    }],
    updatedAt: new Date().toISOString(),
  }];
  fs.writeFileSync(path.join(dataDir, 'pipelines.json'), JSON.stringify(legacy));
  const d = await (await fetch(base + '/api/pipelines')).json();
  const p = (d.pipelines || []).find((x) => x.id === legacyId);
  assert.ok(p, '旧流水线应出现在列表中');
  const names = (p.params || []).map((x) => x.name + ':' + x.type);
  assert.ok(names.includes('server.ip:server-ip'), '应迁移出 server.ip 参数: ' + names.join(','));
  assert.ok(names.includes('server.name:server-name'), '应迁移出 server.name 参数');
  assert.ok(names.includes('date:date'), '应迁移出 date 参数');
  // 迁移后运行行为不变（内置变量照常替换）
  ssh.state.execLog.length = 0;
  const run = await startRun(p.id, {});
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  const line = ssh.state.execLog.find((c) => c.startsWith('echo '));
  assert.ok(/echo 127\.0\.0\.1 fake-ssh \d{4}-\d{2}-\d{2}$/.test(line), '替换后的命令应符合旧语义: ' + line);
});

test('预设参数：server-ip / server-name / server-group 按目标机器求值', async () => {
  ssh.state.execLog.length = 0;
  let r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo {{myip}}|{{myname}}|{{mygroup}}', condition: { type: 'any', value: '' } },
  ]), { params: [
    { name: 'myip', type: 'server-ip' },
    { name: 'myname', type: 'server-name' },
    { name: 'mygroup', type: 'server-group' },
  ] }));
  const d = await r.json();
  assert.equal(r.status, 200, JSON.stringify(d));
  const run = await startRun(d.pipeline.id, {});
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.ok(ssh.state.execLog.includes('echo 127.0.0.1|fake-ssh|未分组'), 'server-* 参数应按目标机器替换: ' + ssh.state.execLog);
});

// ---------------- 环境切换 ----------------

test('环境切换：envs 校验、per-stage 丢弃、envId 选目标、非法 envId 400', async () => {
  const env = { envSwitch: true, envs: [{ name: '标准环境', target: { groups: [], tags: [], serverIds: [serverId] } }] };
  const uniBase = () => Object.assign(makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ]), { scope: 'unified', target: { groups: [], tags: [], serverIds: [serverId] } });
  // 名称过长 → 400（环境校验仅在统一目标下生效）
  let r = await postJson('/api/pipelines', Object.assign(uniBase(), { envSwitch: true, envs: [{ name: 'X'.repeat(31), target: { serverIds: [serverId] } }] }));
  assert.equal(r.status, 400);
  // 环境目标为空 → 400
  r = await postJson('/api/pipelines', Object.assign(uniBase(), { envSwitch: true, envs: [{ name: '空', target: {} }] }));
  assert.equal(r.status, 400);
  // per-stage：envSwitch/envs 被丢弃
  r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ]), env));
  let d = await r.json();
  assert.equal(r.status, 200);
  assert.equal(d.pipeline.scope, 'per-stage');
  assert.equal(d.pipeline.envSwitch, false);
  assert.equal(d.pipeline.envs.length, 0);
  // unified：envs 保存且带 id
  const uni = Object.assign(makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ]), { scope: 'unified', target: { groups: [], tags: [], serverIds: [serverId] } }, env);
  r = await postJson('/api/pipelines', uni);
  d = await r.json();
  assert.equal(r.status, 200, JSON.stringify(d));
  assert.equal(d.pipeline.envSwitch, true);
  assert.equal(d.pipeline.envs.length, 1);
  assert.ok(d.pipeline.envs[0].id, '环境应有 id');
  // 非法 envId → 400
  const bad = await postJson(`/api/pipelines/${d.pipeline.id}/run`, { envId: 'no-such-env' });
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /环境/);
  // 合法 envId → 按环境目标执行（run-start 的机器列表来自环境）
  const run = await startRun(d.pipeline.id, {}, d.pipeline.envs[0].id);
  const rs = await run.waitFor((e) => e.type === 'run-start', 'run-start');
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.equal(rs.servers.length, 1);
  assert.equal(rs.servers[0].name, 'fake-ssh');
});

// ---------------- alert-onfail 专用端点（修「高亮规则保存后丢失」根因） ----------------

test('alert-onfail 端点：只翻转字段、不动高亮/参数，404 未知 id', async () => {
  let r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ]), { alertOnFail: true, params: [{ name: 'ver', type: 'text', value: 'v1' }], highlights: [{ pattern: 'ERROR', regex: false }] }));
  const d = await r.json();
  const pid = d.pipeline.id;
  const put = (on) => fetch(`${base}/api/pipelines/${pid}/alert-onfail`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on }),
  });
  assert.equal((await put(false)).status, 200);
  let cur = (await (await fetch(base + '/api/pipelines')).json()).pipelines.find((x) => x.id === pid);
  assert.equal(cur.alertOnFail, false);
  assert.equal(cur.highlights.length, 1, '高亮规则不应被覆盖丢失');
  assert.equal(cur.params.length, 1, '预设参数不应被覆盖丢失');
  assert.equal((await put(true)).status, 200);
  cur = (await (await fetch(base + '/api/pipelines')).json()).pipelines.find((x) => x.id === pid);
  assert.equal(cur.alertOnFail, true);
  assert.equal(cur.highlights[0].pattern, 'ERROR');
  const nf = await fetch(base + '/api/pipelines/nope/alert-onfail', {
    method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ on: true }),
  });
  assert.equal(nf.status, 404);
});

// ---------------- 操作记录 ----------------

test('操作记录：命令执行/流水线运行/配置变更入档，可筛选清空', async () => {
  await fetch(base + '/api/opslog', { method: 'DELETE' });
  const r1 = await postJson('/api/run', { serverId, command: 'echo ops-test', source: 'batch' });
  await r1.text(); // NDJSON 流读完
  const p = await createPipeline([{ name: 's', command: 'echo p1', condition: { type: 'any', value: '' } }]);
  const run = await startRun(p.id, {});
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  let ops = (await (await fetch(base + '/api/opslog')).json()).ops;
  const cmd = ops.find((o) => o.type === 'command');
  assert.ok(cmd, '应有命令执行记录');
  assert.equal(cmd.source, 'batch');
  assert.equal(cmd.target, 'fake-ssh');
  assert.match(cmd.detail, /ops-test/);
  const pr = ops.find((o) => o.type === 'pipeline-run');
  assert.ok(pr, '应有流水线运行记录');
  assert.match(pr.detail, /成功/);
  const cfg = ops.find((o) => o.type === 'pipeline-save');
  assert.ok(cfg, '应有流水线保存记录');
  await fetch(base + '/api/opslog', { method: 'DELETE' });
  ops = (await (await fetch(base + '/api/opslog')).json()).ops;
  assert.equal(ops.length, 0, '清空后应为空');
});

test('操作记录：上限 500 条（超出滚动丢弃最旧）', async () => {
  await fetch(base + '/api/opslog', { method: 'DELETE' });
  for (let i = 0; i < 505; i++) {
    const r = await postJson('/api/run', { serverId, command: 'echo cap-' + i });
    await r.text();
  }
  await sleep(800); // recordOp 异步落盘
  const ops = (await (await fetch(base + '/api/opslog')).json()).ops;
  assert.ok(ops.length > 0, '应有记录');
  assert.ok(ops.length <= 500, '不应超过 500 条: ' + ops.length);
});

// ---------------- SQL 结果对比 ----------------

test('SQL 对比：同机 400、参数缺失 400、双机返回两侧输出', async () => {
  let r = await postJson('/api/sql/compare', { pairs: [{ serverId, command: 'echo a' }] });
  assert.equal(r.status, 400, '只有一侧应 400');
  r = await postJson('/api/sql/compare', { pairs: [{ serverId, command: 'echo a' }, { serverId, command: 'echo b' }] });
  assert.equal(r.status, 400, '同机对比应 400');
  const other = (await (await fetch(base + '/api/servers')).json()).servers.find((s) => s.id !== serverId);
  assert.ok(other, '应存在第二台（并发测试添加的 cc-*）');
  r = await postJson('/api/sql/compare', { pairs: [
    { serverId, command: 'echo SELECT-1' },
    { serverId: other.id, command: 'echo SELECT-2' },
  ] });
  const d = await r.json();
  assert.equal(r.status, 200, JSON.stringify(d));
  assert.match(d.a.out, /SELECT-1/);
  assert.equal(d.a.exit, 0);
  assert.equal(d.b.serverName, other.name);
  assert.ok(d.b.error, '不可达机器应返回错误信息而不是崩溃');
});

test('环境切换：开启且配好环境时可省略统一默认目标；不选环境运行 400', async () => {
  let r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ]), {
    scope: 'unified',
    target: { groups: [], tags: [], serverIds: [] }, // 未设统一默认目标
    envSwitch: true,
    envs: [{ name: '仅有的环境', target: { groups: [], tags: [], serverIds: [serverId] } }],
  }));
  const d = await r.json();
  assert.equal(r.status, 200, JSON.stringify(d));
  assert.equal(d.pipeline.envSwitch, true);
  // 无默认目标且不选环境 → 400 明确报错
  const bad = await postJson(`/api/pipelines/${d.pipeline.id}/run`, {});
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /选择一套环境/);
  // 选环境 → 正常按环境目标执行
  const run = await startRun(d.pipeline.id, {}, d.pipeline.envs[0].id);
  const rs = await run.waitFor((e) => e.type === 'run-start', 'run-start');
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.equal(rs.servers.length, 1);
  assert.equal(rs.servers[0].name, 'fake-ssh');
  // 未开环境切换时空目标仍报错
  r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo x', condition: { type: 'any', value: '' } },
  ]), { scope: 'unified', target: { groups: [], tags: [], serverIds: [] } }));
  assert.equal(r.status, 400, '未开启环境切换时空默认目标应报错');
});

test('运行时输入参数：与定时互斥 400、缺值 400、提交后替换并入档', async () => {
  // input 参数 + 定时 → 400
  let r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo v={{ver}}', condition: { type: 'any', value: '' } },
  ]), { schedule: '0 3 * * *', params: [{ name: 'ver', type: 'input' }] }));
  assert.equal(r.status, 400);
  assert.match((await r.json()).error, /运行时输入/);
  // 无定时可保存
  r = await postJson('/api/pipelines', Object.assign(makePipe([
    { name: 's', command: 'echo v={{ver}}', condition: { type: 'any', value: '' } },
  ]), { params: [{ name: 'ver', type: 'input' }] }));
  const d = await r.json();
  assert.equal(r.status, 200, JSON.stringify(d));
  assert.equal(d.pipeline.params[0].type, 'input');
  // 不带 paramValues → 400
  const bad = await postJson(`/api/pipelines/${d.pipeline.id}/run`, {});
  assert.equal(bad.status, 400);
  assert.match((await bad.json()).error, /ver/);
  // 提交值运行 → 替换 + 留档
  ssh.state.execLog.length = 0;
  const run = await startRun(d.pipeline.id, {}, '', { ver: 'X9' });
  await run.waitFor((e) => e.type === 'run-done', 'run-done');
  assert.ok(ssh.state.execLog.includes('echo v=X9'), '运行参数应替换: ' + ssh.state.execLog);
  const runs = await (await fetch(base + '/api/runs?pipelineId=' + d.pipeline.id)).json();
  const detail = await (await fetch(base + '/api/runs/' + runs.runs[0].id)).json();
  assert.ok((detail.run.presets || []).some((x) => /参数 ver/.test(x.step) && x.value === 'X9'), '运行档案应记录参数取值');
});
