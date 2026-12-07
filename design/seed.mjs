// 种子数据：仅用于本地 UI 开发与截图（127.0.0.1:3210，DASH_DATA_DIR=/tmp/koala-dev-data）
const BASE = 'http://127.0.0.1:3210';
const j = (m, u, b) => fetch(BASE + u, { method: m, headers: { 'Content-Type': 'application/json' }, body: b ? JSON.stringify(b) : undefined }).then(async r => ({ ok: r.ok, d: await r.json() }));

const servers = [
  ['生产-web1', '10.0.1.11', '生产环境', ['web', 'nginx']],
  ['生产-web2', '10.0.1.12', '生产环境', ['web', 'nginx']],
  ['生产-web3', '10.0.1.13', '生产环境', ['web']],
  ['生产-db-master', '10.0.2.21', '生产环境', ['mysql', '数据库', '核心']],
  ['生产-db-slave1', '10.0.2.22', '生产环境', ['mysql', '数据库']],
  ['预发-app1', '10.1.1.31', '预发环境', ['java', '预发']],
  ['预发-app2', '10.1.1.32', '预发环境', ['java', '预发']],
  ['测试-压测机', '10.2.0.51', '测试环境', ['压测']],
  ['测试-agent', '10.2.0.52', '测试环境', ['监控']],
  ['办公-jump', '192.168.10.9', '', ['跳板机']],
];
const ids = [];
for (const [name, host, group, tags] of servers) {
  const r = await j('POST', '/api/servers', { name, host, port: 22, username: 'root', auth: 'password', password: 'demo', group, tags });
  if (r.d.server) ids.push(r.d.server.id);
}
await j('POST', `/api/servers/${ids[0]}/star`, {});
await j('POST', `/api/servers/${ids[3]}/star`, {});

await j('PUT', '/api/commands', { cmds: [
  { id: 'c1', name: '查看磁盘', cmd: 'df -h' },
  { id: 'c2', name: '内存占用 Top10', cmd: 'ps aux --sort=-%mem | head -11' },
  { id: 'c3', name: 'CPU 占用 Top10', cmd: 'ps aux --sort=-%cpu | head -11' },
  { id: 'c4', name: 'Nginx 状态', cmd: 'systemctl status nginx --no-pager' },
  { id: 'c5', name: '重启后端服务', cmd: 'sh /root/scripts/restart-backend.sh' },
  { id: 'c6', name: '查看日志尾部', cmd: 'tail -n 200 /var/log/app/application.log' },
] });

// 流水线（字段与 sanitizePipeline 对齐：type=command|file, command/filePath, condition{type,value}）
const mkStep = (id, name, command, condition = 'exit0', extra = {}) => ({ id, name, type: 'command', command, editable: false, condition: { type: condition, value: '' }, ...extra });
const mkFile = (id, name, filePath, content) => ({ id, name, type: 'file', filePath, content, editable: true });

const r1 = await j('POST', '/api/pipelines', { name: '发布-后端服务', schedule: '0 3 * * *', alertOnFail: true,
  scope: 'unified', target: { groups: ['生产环境'], tags: ['web'], serverIds: [] },
  stages: [
    { name: '前置检查', steps: [
      mkStep('s1', '磁盘空间', "df / | awk 'NR==2{print $5}'", 'any'),
      mkStep('s2', '服务健康', 'curl -sf http://127.0.0.1:8080/health'),
    ] },
    { name: '发布', steps: [
      { ...mkStep('s3', '拉取构建产物', 'sh /root/scripts/pull-artifact.sh {{date}}'), editable: true },
      mkFile('s4', '替换配置', '/etc/app/application.yml', 'server:\n  port: 8080\nlogging:\n  level: INFO\n'),
      mkStep('s5', '重启并验证', 'sh /root/scripts/restart-backend.sh', 'exit0', { timeoutMs: 120000, retries: 2 }),
    ] },
    { name: '收尾', steps: [ mkStep('s6', '清理旧包', 'sh /root/scripts/cleanup.sh', 'any') ] },
  ] });
console.log('pipe1:', JSON.stringify(r1.d).slice(0, 120));

const r2 = await j('POST', '/api/pipelines', { name: '数据库巡检', schedule: '20 4 * * *', alertOnFail: true,
  scope: 'unified', target: { groups: [], tags: ['mysql'], serverIds: [] },
  stages: [ { name: '检查', steps: [
    mkStep('s1', '主从延迟', 'mysql -e "show slave status\\G" | grep Seconds_Behind_Master'),
    mkStep('s2', '连接数', 'mysql -e "show processlist" | wc -l', 'any'),
  ] } ] });
console.log('pipe2:', JSON.stringify(r2.d).slice(0, 120));

const r3 = await j('POST', '/api/pipelines', { name: '清理测试机日志', schedule: '', alertOnFail: false,
  scope: 'unified', target: { groups: [], tags: [], serverIds: [ids[7]] },
  stages: [ { name: '清理', steps: [ mkStep('s1', '删除 7 天前压缩日志', 'find /var/log -name "*.gz" -mtime +7 -delete', 'any') ] } ] });
console.log('pipe3:', JSON.stringify(r3.d).slice(0, 120));

// 告警规则（cron 到点触发）
for (const r of [
  { name: '磁盘使用率 > 85%', target: { groups: ['生产环境'], tags: [], serverIds: [] }, command: "df / | awk 'NR==2{gsub(\"%\",\"\"); exit ($5<85)?0:1}'", condition: { type: 'exit0', value: '' }, schedule: '*/5 * * * *', enabled: true },
  { name: 'Nginx 进程存活', target: { groups: [], tags: ['nginx'], serverIds: [] }, command: 'pgrep nginx', condition: { type: 'exit0', value: '' }, schedule: '*/2 * * * *', enabled: true },
  { name: '内存可用 < 500MB', target: { groups: ['生产环境'], tags: [], serverIds: [] }, command: "free -m | awk 'NR==2{exit ($7>500)?0:1}'", condition: { type: 'exit0', value: '' }, schedule: '0 23 * * *', enabled: false },
]) {
  const rr = await j('POST', '/api/alerts/rules', r);
  console.log('rule:', rr.ok ? rr.d.rule.name : JSON.stringify(rr.d));
}
