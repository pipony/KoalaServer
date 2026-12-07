
/* ================= 服务器管理弹窗 ================= */
/* 筛选：分组单选 + 标签多选（与服务器页筛选弹层同款交互），另带文字搜索 */
let mgrFilterGroup = '';
let mgrFilterTags = new Set();
let mgrSearchQ = '';
let _mgrPop = null;
let _mgrPopHandler = null;
function mgrFilterCount() {
  return (mgrFilterGroup ? 1 : 0) + mgrFilterTags.size;
}
function srvMatchesMgrFilter(s) {
  if (mgrFilterGroup && groupOf(s) !== mgrFilterGroup) return false;
  if (mgrFilterTags.size && !(s.tags || []).some((t) => mgrFilterTags.has(t))) return false;
  if (mgrSearchQ) {
    const hay = [s.name, s.host, s.username, groupOf(s), ...(s.tags || []), s.note || ''].join(' ').toLowerCase();
    if (!hay.includes(mgrSearchQ)) return false;
  }
  return true;
}
function closeMgrFilterPop() {
  if (_mgrPop) { _mgrPop.remove(); _mgrPop = null; }
  if (_mgrPopHandler) { document.removeEventListener('click', _mgrPopHandler); _mgrPopHandler = null; }
}
function applyMgrFilters() {
  const n = mgrFilterCount();
  $('mgr-filter-cnt').style.display = n ? '' : 'none';
  $('mgr-filter-cnt').textContent = n;
  const box = $('mgr-filter-active');
  box.innerHTML = '';
  if (n) {
    const mk = (label, tip, colored, onRemove) => {
      const c = document.createElement('span');
      c.className = 'chip' + (colored ? ' tcol active' : ' active');
      if (colored) applyTagColor(c, label);
      c.textContent = label;
      c.title = tip + '（点击移除）';
      c.style.cursor = 'pointer';
      c.addEventListener('click', onRemove);
      return c;
    };
    if (mgrFilterGroup) box.appendChild(mk(mgrFilterGroup, '分组筛选', false, () => { mgrFilterGroup = ''; applyMgrFilters(); openMgrFilterPop($('btn-mgr-filter')); }));
    mgrFilterTags.forEach((t) => box.appendChild(mk(t, '标签筛选', true, () => {
      mgrFilterTags.delete(t); applyMgrFilters(); openMgrFilterPop($('btn-mgr-filter'));
    })));
  }
  renderSrvRows();
}
function openMgrFilterPop(anchor) {
  closeMgrFilterPop();
  closeMenu();
  closeFilterPop();
  const pop = document.createElement('div');
  pop.className = 'filter-pop';
  const groups = allGroups();
  if (groups.length > 1) {
    const gt = document.createElement('div');
    gt.className = 'fp-title'; gt.textContent = '分组';
    const gbox = document.createElement('div');
    gbox.className = 'fp-groups';
    const mkG = (label, val, cnt) => {
      const g = document.createElement('div');
      g.className = 'fp-g' + (mgrFilterGroup === val ? ' active' : '');
      g.setAttribute('role', 'button'); g.tabIndex = 0;
      g.append(document.createTextNode(label));
      const c = document.createElement('span'); c.className = 'cnt'; c.textContent = cnt;
      g.appendChild(c);
      g.addEventListener('click', () => { mgrFilterGroup = val; applyMgrFilters(); openMgrFilterPop(anchor); });
      gbox.appendChild(g);
    };
    mkG('全部分组', '', servers.length);
    groups.forEach((g) => mkG(g, g, servers.filter((s) => groupOf(s) === g).length));
    pop.append(gt, gbox);
  }
  const tags = allTags();
  if (tags.length) {
    const tt = document.createElement('div');
    tt.className = 'fp-title'; tt.textContent = '标签（可多选）';
    const tc = document.createElement('div');
    tc.className = 'chips-row';
    tags.forEach((t) => {
      const c = document.createElement('span');
      c.className = 'chip tcol' + (mgrFilterTags.has(t) ? ' active' : '');
      applyTagColor(c, t);
      c.textContent = t;
      c.addEventListener('click', () => {
        mgrFilterTags.has(t) ? mgrFilterTags.delete(t) : mgrFilterTags.add(t);
        applyMgrFilters(); openMgrFilterPop(anchor);
      });
      tc.appendChild(c);
    });
    pop.append(tt, tc);
  }
  if (!pop.childNodes.length) {
    const empty = document.createElement('div');
    empty.className = 'fp-title';
    empty.textContent = '暂无分组 / 标签可筛';
    pop.appendChild(empty);
  }
  document.body.appendChild(pop);
  pop.style.zIndex = 'var(--z-submodal)'; // 弹层在管理弹窗（modal 层）之上
  const r = anchor.getBoundingClientRect();
  pop.style.top = (r.bottom + 6) + 'px';
  const pw = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(r.right - pw, window.innerWidth - pw - 8)) + 'px';
  _mgrPop = pop;
  _mgrPopHandler = (e) => {
    if (_mgrPop && !_mgrPop.contains(e.target) && !anchor.contains(e.target)) closeMgrFilterPop();
  };
  setTimeout(() => document.addEventListener('click', _mgrPopHandler), 0);
}
$('btn-mgr-filter').addEventListener('click', (e) => {
  e.stopPropagation();
  _mgrPop ? closeMgrFilterPop() : openMgrFilterPop(e.currentTarget);
});
$('mgr-search').addEventListener('input', (e) => {
  mgrSearchQ = e.target.value.trim().toLowerCase();
  renderSrvRows();
});

function renderSrvRows() {
  const box = $('srv-rows');
  box.innerHTML = '';
  if (!servers.length) {
    box.innerHTML = '<div class="empty" style="padding:14px 0"><span class="hint">还没有服务器，点上方「新增服务器」添加</span></div>';
    return;
  }
  const list = servers.filter(srvMatchesMgrFilter);
  if (mgrFilterCount() || mgrSearchQ) {
    const stat = document.createElement('div');
    stat.className = 'filter-state';
    stat.style.margin = '0 2px 8px';
    stat.textContent = `${list.length} / ${servers.length} 台`;
    box.appendChild(stat);
  }
  if (!list.length) {
    const empty = document.createElement('div');
    empty.className = 'empty';
    empty.style.padding = '14px 0';
    empty.innerHTML = '<span class="hint">没有匹配的服务器，调整搜索或筛选条件</span>';
    box.appendChild(empty);
    return;
  }
  list.forEach((s) => {
    const row = document.createElement('div');
    row.className = 'srv-row';
    const name = document.createElement('span');
    name.className = 'srv-name'; name.textContent = s.name;
    const g = document.createElement('span');
    g.className = 'tagc'; g.textContent = groupOf(s);
    const addr = document.createElement('span');
    addr.className = 'srv-addr'; addr.textContent = `${s.username}@${s.host}:${s.port}`;
    const btnEdit = document.createElement('button');
    btnEdit.className = 'btn sm'; btnEdit.textContent = '编辑';
    const btnCopySrv = document.createElement('button');
    btnCopySrv.className = 'btn sm'; btnCopySrv.textContent = '复制';
    btnCopySrv.title = '复制此服务器的信息到新增表单，修改后另存为新服务器';
    btnCopySrv.addEventListener('click', () => copyServerToForm(s));
    const btnTest = document.createElement('button');
    btnTest.className = 'btn sm'; btnTest.textContent = '测试';
    const btnDel = document.createElement('button');
    btnDel.className = 'btn sm danger'; btnDel.textContent = '删除';
    const result = document.createElement('span');
    result.className = 'test-result';
    btnEdit.addEventListener('click', () => startEdit(s));
    btnTest.addEventListener('click', async () => {
      result.className = 'test-result'; result.textContent = '测试中…';
      try {
        const r = await fetch('/api/servers/' + encodeURIComponent(s.id) + '/test', { method: 'POST' });
        const d = await r.json();
        result.className = 'test-result ' + (d.ok ? 'ok' : 'bad');
        result.textContent = d.ok ? '连接成功' : (d.error || '失败');
      } catch (e) { result.className = 'test-result bad'; result.textContent = e.message; }
    });
    btnDel.addEventListener('click', async () => {
      if (!confirm(`确定删除服务器「${s.name}」吗？`)) return;
      await fetch('/api/servers/' + encodeURIComponent(s.id), { method: 'DELETE' });
      await loadServers();
      renderSrvRows();
    });
    row.append(name, g, addr);
    (s.tags || []).forEach((t) => row.appendChild(coloredTagEl(t)));
    row.append(makeStarBtn(s));
    row.append(btnCopySrv, btnEdit, btnTest, btnDel, result);
    box.appendChild(row);
  });
}

function fillForm(s) {
  $('f-name').value = s ? s.name : '';
  $('f-group').value = s ? s.group : '';
  $('f-host').value = s ? s.host : '';
  $('f-port').value = s ? s.port : 22;
  $('f-username').value = s ? s.username : 'root';
  $('f-note').value = s ? (s.note || '') : '';
  renderCmdRows(s ? s.commands : []);
  tagInput.setTags(s ? s.tags : []);
  $('f-auth').value = s && s.auth === 'privateKey' ? 'key' : 'password';
  $('f-password').value = '';
  $('f-key').value = '~/.ssh/id_ed25519';
  $('f-auth').dispatchEvent(new Event('change'));
}

/* 本机常用命令行编辑器（名称 + 命令，可增删） */
function renderCmdRows(cmds) {
  const box = $('f-commands');
  box.innerHTML = '';
  (cmds || []).forEach((c) => box.appendChild(makeCmdRow(c.name, c.cmd)));
}
function makeCmdRow(name, cmd) {
  const row = document.createElement('div');
  row.className = 'p-row';
  const inName = document.createElement('input');
  inName.type = 'text'; inName.className = 'input';
  inName.placeholder = '名称，如：重启 nginx';
  inName.style.width = '170px';
  inName.value = name || '';
  const inCmd = document.createElement('input');
  inCmd.type = 'text'; inCmd.className = 'input mono';
  inCmd.placeholder = '命令，如：systemctl restart nginx';
  inCmd.style.flex = '1';
  inCmd.spellcheck = false;
  inCmd.value = cmd || '';
  const btnDel = document.createElement('button');
  btnDel.type = 'button'; btnDel.className = 'btn icon sm';
  btnDel.innerHTML = iconSvg('trash', 'ic-s');
  btnDel.title = '删除这条';
  btnDel.addEventListener('click', () => row.remove());
  row.append(inName, inCmd, btnDel);
  return row;
}
function collectCmdRows() {
  return [...$('f-commands').querySelectorAll('.p-row')].map((row) => {
    const name = row.querySelector('input:not(.mono)').value.trim();
    const cmd = row.querySelector('input.mono').value.trim();
    return { name: name || cmd.slice(0, 20), cmd };
  }).filter((c) => c.cmd);
}
$('f-cmd-add').addEventListener('click', () => {
  const row = makeCmdRow('', '');
  $('f-commands').appendChild(row);
  row.querySelector('input').focus();
});

function openFormPane() {
  $('form-pane').style.display = '';
  $('srv-modal').classList.add('wide');
}
function closeFormPane() {
  $('form-pane').style.display = 'none';
  $('srv-modal').classList.remove('wide');
  resetForm();
}

function resetForm() {
  editingId = null;
  fillForm(null);
  setAddMode('single');
  $('form-title-text').textContent = '添加服务器';
  $('btn-submit').textContent = '添加';
  $('btn-cancel-edit').style.display = 'none';
  const msg = $('form-msg');
  msg.className = 'form-msg'; msg.textContent = '';
}

function startEdit(s) {
  editingId = s.id;
  fillForm(s);
  setAddMode('single', true);
  $('form-title-text').textContent = '编辑服务器：' + s.name;
  $('btn-submit').textContent = '保存修改';
  $('btn-cancel-edit').style.display = '';
  openFormPane();
  $('f-host').focus();
}

function copyServerToForm(s) {
  resetForm();
  fillForm(s);
  editingId = null;
  $('form-title-text').textContent = '新增（复制自 ' + s.name + '）';
  $('btn-submit').textContent = '添加';
  openFormPane();
  $('f-host').focus();
  $('f-host').select();
}

function setAddMode(mode, editing) {
  $('srv-form').style.display = mode === 'single' ? '' : 'none';
  $('batch-panel').style.display = mode === 'batch' ? '' : 'none';
  $('mode-single').classList.toggle('on', mode === 'single');
  $('mode-batch').classList.toggle('on', mode === 'batch');
  $('mode-toggle').style.display = editing ? 'none' : '';
  if (mode === 'batch' && !editing) $('form-title-text').textContent = '批量添加服务器';
}
$('mode-single').addEventListener('click', () => setAddMode('single'));
$('mode-batch').addEventListener('click', () => setAddMode('batch'));

/* ================= 批量添加服务器 ================= */
let batchRows = [];

function updateBatchCount() {
  $('b-submit').textContent = batchRows.length ? `全部添加 (${batchRows.length})` : '全部添加';
}

function addBatchRow(name = '', host = '') {
  const row = document.createElement('div');
  row.className = 'batch-row';
  const inName = document.createElement('input');
  inName.type = 'text'; inName.placeholder = '名称（可选）'; inName.value = name;
  const inHost = document.createElement('input');
  inHost.type = 'text'; inHost.placeholder = 'IP 或域名 *'; inHost.value = host;
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'btn icon sm danger'; del.innerHTML = iconSvg('x', 'ic-s'); del.title = '删除此行';
  del.addEventListener('click', () => {
    row.remove();
    batchRows = batchRows.filter((r) => r.row !== row);
    updateBatchCount();
  });
  row.append(inName, inHost, del);
  $('batch-rows').appendChild(row);
  batchRows.push({ row, inName, inHost });
  updateBatchCount();
}

function incTail(s, n) {
  const m = String(s).match(/^(.*?)(\d+)$/);
  return m ? m[1] + (parseInt(m[2], 10) + n) : s;
}

$('b-add-row').addEventListener('click', () => addBatchRow());
$('b-copy').addEventListener('click', () => {
  const last = batchRows[batchRows.length - 1];
  if (!last) { addBatchRow(); return; }
  const n = Math.min(Math.max(parseInt($('b-count').value, 10) || 1, 1), 50);
  for (let i = 1; i <= n; i++) {
    addBatchRow(incTail(last.inName.value, i), incTail(last.inHost.value, i));
  }
});
$('b-auth').addEventListener('change', () => {
  const mode = $('b-auth').value;
  $('b-row-password').style.display = mode === 'password' ? '' : 'none';
  $('b-row-key').style.display = mode === 'key' ? '' : 'none';
});

$('b-submit').addEventListener('click', async () => {
  const msg = $('b-msg');
  msg.className = 'form-msg';
  const authMode = $('b-auth').value;
  const base = {
    username: $('b-username').value.trim(),
    port: $('b-port').value || 22,
    group: $('b-group').value,
    tags: $('b-tags').value,
    authMode,
  };
  if (!base.username) { msg.className = 'form-msg bad'; msg.textContent = '用户名不能为空'; return; }
  if (authMode === 'password' && !$('b-password').value) {
    msg.className = 'form-msg bad'; msg.textContent = '共用密码不能为空'; return;
  }
  msg.textContent = '添加中…';
  let ok = 0, fail = 0, skip = 0;
  const errors = [];
  for (const r of batchRows) {
    const host = r.inHost.value.trim();
    if (!host) { skip++; continue; }
    const body = Object.assign({}, base, { host, name: r.inName.value.trim() });
    if (authMode === 'password') body.password = $('b-password').value;
    else body.privateKeyPath = $('b-key').value;
    try {
      const res = await fetch('/api/servers', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) { ok++; }
      else {
        fail++;
        try { const d = await res.json(); errors.push(`${host}: ${d.error || res.status}`); } catch (_) { errors.push(host + ': HTTP ' + res.status); }
      }
    } catch (e) { fail++; errors.push(host + ': ' + e.message); }
  }
  msg.className = 'form-msg ' + (fail ? 'bad' : 'ok');
  msg.textContent = `完成：成功 ${ok}、失败 ${fail}` + (skip ? `、跳过(未填IP) ${skip}` : '');
  msg.title = errors.join('\n');
  if (fail) console.warn('批量添加失败明细:', errors);
  if (ok) {
    await loadServers();
    renderSrvRows();
    $('batch-rows').innerHTML = '';
    batchRows = [];
    addBatchRow();
  }
});
addBatchRow();

/* ================= 常用命令 ================= */
let quickCmds = [];
let editingCmdId = null;

async function fetchQuickCmds() {
  try {
    const d = await (await fetch('/api/commands')).json();
    quickCmds = d.commands || [];
  } catch (_) { quickCmds = []; }
  if (quickCmds.length) return;
  try {
    const old = (JSON.parse(localStorage.getItem('quickCommands') || '[]') || [])
      .map((c) => ({ id: c.id, cmd: String(c.cmd || c.name || '').trim() }))
      .filter((c) => c.cmd);
    if (old.length) {
      quickCmds = old;
      persistQuickCmds();
    }
  } catch (_) {}
}

async function persistQuickCmds() {
  try {
    const d = await (await fetch('/api/commands', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ commands: quickCmds }),
    })).json();
    if (d.commands) quickCmds = d.commands;
  } catch (_) { /* 保存失败先忽略，下次操作重试 */ }
}

async function copyText(t) {
  try {
    await navigator.clipboard.writeText(t);
    return true;
  } catch (_) {
    const ta = document.createElement('textarea');
    ta.value = t;
    ta.style.position = 'fixed'; ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand('copy'); } catch (_) {}
    ta.remove();
    return ok;
  }
}

function renderCmdList() {
  const box = $('cmd-list');
  box.innerHTML = '';
  if (!quickCmds.length) {
    box.innerHTML = '<div class="empty" style="padding:14px 0"><span class="hint">还没有常用命令，在下方输入框添加</span></div>';
    return;
  }
  quickCmds.forEach((c) => {
    const row = document.createElement('div');
    row.className = 'cmd-row';
    row.title = '单击复制 · 双击编辑';
    const text = document.createElement('span');
    text.className = 'cmd-text'; text.textContent = c.cmd;
    const fb = document.createElement('span');
    fb.className = 'cmd-fb';
    row.append(text, fb);

    let clickTimer = null;
    row.addEventListener('click', () => {
      clearTimeout(clickTimer);
      clickTimer = setTimeout(async () => {
        const ok = await copyText(c.cmd);
        fb.textContent = ok ? '已复制' : '复制失败';
        row.classList.add('copied');
        setTimeout(() => { fb.textContent = ''; row.classList.remove('copied'); }, 1200);
      }, 220);
    });
    row.addEventListener('dblclick', () => {
      clearTimeout(clickTimer);
      editingCmdId = c.id;
      $('c-cmd').value = c.cmd;
      $('c-submit').textContent = '保存修改';
      $('c-delete').style.display = '';
      $('c-cancel-edit').style.display = '';
      $('c-cmd').focus();
    });
    box.appendChild(row);
  });
}

function resetCmdForm() {
  editingCmdId = null;
  $('c-cmd').value = '';
  $('c-submit').textContent = '添加';
  $('c-delete').style.display = 'none';
  $('c-cancel-edit').style.display = 'none';
  const msg = $('c-msg');
  msg.className = 'form-msg'; msg.textContent = '';
}

$('btn-commands').addEventListener('click', async () => {
  await fetchQuickCmds();
  renderCmdList();
  $('cmd-modal-mask').classList.add('open');
});
$('cmd-modal-close').addEventListener('click', () => { $('cmd-modal-mask').classList.remove('open'); resetCmdForm(); });
$('cmd-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('cmd-modal-mask')) { $('cmd-modal-mask').classList.remove('open'); resetCmdForm(); }
});
$('c-cancel-edit').addEventListener('click', resetCmdForm);
$('c-delete').addEventListener('click', () => {
  if (!editingCmdId) return;
  quickCmds = quickCmds.filter((x) => x.id !== editingCmdId);
  persistQuickCmds();
  resetCmdForm();
  renderCmdList();
});

$('cmd-form').addEventListener('submit', (e) => {
  e.preventDefault();
  const cmd = $('c-cmd').value.trim();
  const msg = $('c-msg');
  if (!cmd) return;
  if (editingCmdId) {
    const c = quickCmds.find((x) => x.id === editingCmdId);
    if (c) c.cmd = cmd;
    persistQuickCmds();
    resetCmdForm();
    renderCmdList();
    msg.className = 'form-msg ok'; msg.textContent = '已保存';
  } else {
    quickCmds.push({ id: 'c' + Date.now().toString(36), cmd });
    persistQuickCmds();
    $('c-cmd').value = '';
    renderCmdList();
    msg.className = 'form-msg ok'; msg.textContent = '已添加';
  }
  setTimeout(() => { msg.className = 'form-msg'; msg.textContent = ''; }, 1500);
});

$('btn-manage').addEventListener('click', () => {
  renderSrvRows();
  const gl = $('group-list');
  gl.innerHTML = '';
  allGroups().filter((g) => g !== '未分组').forEach((g) => {
    const o = document.createElement('option'); o.value = g; gl.appendChild(o);
  });
  closeFormPane();
  $('modal-mask').classList.add('open');
});
$('modal-close').addEventListener('click', () => { $('modal-mask').classList.remove('open'); closeFormPane(); });
$('modal-mask').addEventListener('click', (e) => {
  if (e.target === $('modal-mask')) { $('modal-mask').classList.remove('open'); closeFormPane(); }
});
$('btn-new-server').addEventListener('click', () => {
  resetForm();
  openFormPane();
  $('btn-cancel-edit').style.display = ''; // 新增模式同样可收起表单（不必关闭弹窗）
  $('f-host').focus();
});
$('btn-cancel-edit').addEventListener('click', closeFormPane);

$('f-auth').addEventListener('change', () => {
  const mode = $('f-auth').value;
  $('row-password').style.display = mode === 'password' ? '' : 'none';
  $('row-key').style.display = mode === 'key' ? '' : 'none';
});

$('srv-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const msg = $('form-msg');
  msg.className = 'form-msg';
  const body = {
    name: $('f-name').value,
    group: $('f-group').value,
    host: $('f-host').value,
    port: $('f-port').value,
    username: $('f-username').value,
    tags: tagInput.getTags(),
    note: $('f-note').value,
    commands: collectCmdRows(),
    authMode: $('f-auth').value,
  };
  if ($('f-auth').value === 'password') {
    body.password = $('f-password').value;
    body.privateKeyPath = '';
  } else {
    body.privateKeyPath = $('f-key').value;
  }
  msg.textContent = editingId ? '保存中…' : '添加中…';
  try {
    const url = editingId ? '/api/servers/' + encodeURIComponent(editingId) : '/api/servers';
    const r = await fetch(url, {
      method: editingId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) { msg.className = 'form-msg bad'; msg.textContent = d.error || '操作失败'; return; }
    await loadServers();
    renderSrvRows();
    closeFormPane();
  } catch (err) {
    msg.className = 'form-msg bad'; msg.textContent = err.message;
  }
});

/* ================= 功能页导航 ================= */
const PAGES = [
  { id: 'dashboard', icon: 'server', label: '服务器' },
  { id: 'pipeline', icon: 'workflow', label: '流水线' },
  { id: 'pipe-edit', icon: 'workflow', label: '编辑流水线', hidden: true },
  { id: 'schedules', icon: 'clock', label: '定时任务' },
  { id: 'alerts', icon: 'bell', label: '告警中心' },
  { id: 'tools', icon: 'wrench', label: '其他工具' },
  { id: 'design', icon: 'layers', label: '设计系统', hidden: true },
];

function buildSidebar() {
  const nav = $('side-nav');
  nav.innerHTML = '';
  PAGES.filter((p) => !p.hidden).forEach((p) => {
    const item = document.createElement('div');
    item.className = 'nav-item';
    item.dataset.page = p.id;
    item.setAttribute('role', 'button');
    item.setAttribute('tabindex', '0');
    const ic = document.createElement('span');
    ic.className = 'nav-ic'; ic.innerHTML = iconSvg(p.icon);
    const lb = document.createElement('span');
    lb.className = 'lbl'; lb.textContent = p.label;
    item.append(ic, lb);
    if (p.id === 'alerts') {
      const badge = document.createElement('span');
      badge.className = 'nav-badge'; badge.id = 'nav-alert-badge';
      badge.style.display = 'none'; badge.title = '未确认告警事件数';
      item.appendChild(badge);
    }
    const go = () => { location.hash = '#/' + p.id; };
    item.addEventListener('click', go);
    item.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    nav.appendChild(item);
  });
}

/* 点左上角应用名回到「服务器」页 */
(function () {
  const brand = $('side-brand');
  const go = () => { location.hash = '#/dashboard'; };
  brand.addEventListener('click', go);
  brand.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
})();

let alertPageTimer = null;
function navigate() {
  let id = location.hash.replace(/^#\//, '');
  if (!PAGES.some((p) => p.id === id)) id = 'dashboard';
  document.querySelectorAll('.page').forEach((el) => el.classList.toggle('active', el.id === 'page-' + id));
  const navId = id === 'pipe-edit' ? 'pipeline' : id;
  document.querySelectorAll('.nav-item').forEach((el) => el.classList.toggle('active', el.dataset.page === navId));
  if (alertPageTimer) { clearInterval(alertPageTimer); alertPageTimer = null; }
  if (id === 'alerts') {
    renderAlertCenter();
    alertPageTimer = setInterval(renderAlertCenter, 5000);
  }
  if (id === 'schedules') renderSchedulesPage();
  if (id === 'design') renderDesignGallery();
}
window.addEventListener('hashchange', navigate);

/* 侧栏收起 / 展开（桌面）：状态存 localStorage，收起时只留图标列 */
(function () {
  const apply = (collapsed) => {
    document.body.classList.toggle('side-collapsed', collapsed);
    const ic = document.querySelector('#btn-side-collapse .nav-ic');
    const lb = document.querySelector('#btn-side-collapse .lbl');
    if (ic) ic.innerHTML = iconSvg(collapsed ? 'chevrons-right' : 'chevrons-left');
    if (lb) lb.textContent = collapsed ? '展开侧栏' : '收起侧栏';
    const btn = $('btn-side-collapse');
    if (btn) btn.setAttribute('aria-expanded', collapsed ? 'true' : 'false');
  };
  apply(localStorage.getItem('side-collapsed') === '1');
  const toggle = () => {
    const next = !document.body.classList.contains('side-collapsed');
    localStorage.setItem('side-collapsed', next ? '1' : '0');
    apply(next);
  };
  $('btn-side-collapse').addEventListener('click', toggle);
  $('btn-side-collapse').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); }
  });
})();

/* ================= 远程文件编辑 ================= */
let fileEditServer = null;
let fileDirty = false;

function openFileEditor(s) {
  fileEditServer = s;
  fileDirty = false;
  $('file-title').textContent = '编辑文件 — ' + s.name;
  $('file-path').value = '';
  $('file-content').value = '';
  const msg = $('file-msg');
  msg.className = 'form-msg'; msg.textContent = '';
  $('file-modal-mask').classList.add('open');
  $('file-path').focus();
}

function closeFileEditor() {
  if (fileDirty && !confirm('内容已修改尚未保存，确定关闭？')) return;
  $('file-modal-mask').classList.remove('open');
}
$('file-close').addEventListener('click', closeFileEditor);
$('file-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('file-modal-mask')) closeFileEditor();
});

$('file-content').addEventListener('input', () => { fileDirty = true; });
$('file-path').addEventListener('keydown', (e) => { if (e.key === 'Enter') $('file-load').click(); });

$('file-load').addEventListener('click', async () => {
  if (!fileEditServer) return;
  const p = $('file-path').value.trim();
  if (!p) { $('file-path').focus(); return; }
  if (fileDirty && !confirm('当前内容已修改，重新读取会丢弃修改，继续？')) return;
  const msg = $('file-msg');
  msg.className = 'form-msg'; msg.textContent = '读取中…';
  try {
    const r = await fetch('/api/file?serverId=' + encodeURIComponent(fileEditServer.id) + '&path=' + encodeURIComponent(p));
    const d = await r.json();
    if (!r.ok) { msg.className = 'form-msg bad'; msg.textContent = d.error || '读取失败'; setDot(fileEditServer.id, false, d.error); return; }
    $('file-content').value = d.content;
    fileDirty = false;
    msg.className = 'form-msg ok';
    msg.textContent = `已读取 ${d.size} 字节`;
    setDot(fileEditServer.id, true);
  } catch (e) {
    msg.className = 'form-msg bad'; msg.textContent = e.message;
  }
});

$('file-save').addEventListener('click', async () => {
  if (!fileEditServer) return;
  const p = $('file-path').value.trim();
  if (!p) { $('file-path').focus(); return; }
  const msg = $('file-msg');
  msg.className = 'form-msg'; msg.textContent = '保存中…';
  try {
    const r = await fetch('/api/file', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverId: fileEditServer.id, path: p, content: $('file-content').value }),
    });
    const d = await r.json();
    if (!r.ok) { msg.className = 'form-msg bad'; msg.textContent = d.error || '保存失败'; setDot(fileEditServer.id, false, d.error); return; }
    fileDirty = false;
    msg.className = 'form-msg ok';
    msg.textContent = `已写入 ${d.size} 字节` + (d.created ? '（新建文件）' : '');
    setDot(fileEditServer.id, true);
  } catch (e) {
    msg.className = 'form-msg bad'; msg.textContent = e.message;
  }
});

/* ================= 导出 / 导入 / 更多菜单 ================= */
$('btn-export').addEventListener('click', () => {
  const a = document.createElement('a');
  a.href = '/api/servers/export';
  a.download = '';
  document.body.appendChild(a);
  a.click();
  a.remove();
});

$('btn-import').addEventListener('click', () => {
  $('import-file').value = '';
  const msg = $('import-msg');
  msg.className = 'form-msg'; msg.textContent = '';
  $('import-modal-mask').classList.add('open');
});
$('import-close').addEventListener('click', () => $('import-modal-mask').classList.remove('open'));
$('import-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('import-modal-mask')) $('import-modal-mask').classList.remove('open');
});

$('import-file').addEventListener('change', () => {
  const f = $('import-file').files[0];
  if (!f) return;
  const msg = $('import-msg');
  msg.className = 'form-msg'; msg.textContent = '导入中…';
  const reader = new FileReader();
  reader.onload = async () => {
    const b64 = String(reader.result).split(',')[1] || '';
    try {
      const resp = await fetch('/api/servers/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ data: b64 }),
      });
      const d = await resp.json();
      if (!resp.ok) { msg.className = 'form-msg bad'; msg.textContent = d.error || '导入失败'; return; }
      msg.className = 'form-msg ok';
      msg.textContent = `完成：新增 ${d.added} 台` +
        (d.dup ? `（重复标记 ${d.dup} 台）` : '') +
        (d.skipped ? `，跳过 ${d.skipped} 行（悬停看原因）` : '');
      if (d.errors && d.errors.length) msg.title = d.errors.join('\n');
      await loadServers();
    } catch (e) {
      msg.className = 'form-msg bad';
      msg.textContent = e.message;
    }
  };
  reader.onerror = () => { msg.className = 'form-msg bad'; msg.textContent = '文件读取失败'; };
  reader.readAsDataURL(f);
});

// 仪表盘「更多」下拉菜单（代理按钮触发原处理器）
$('btn-more-dash').addEventListener('click', (e) => {
  e.stopPropagation();
  openMenu(e.currentTarget, [
    { icon: 'history', label: '操作记录', onClick: () => openOpsLog() },
    '-',
    { icon: 'upload', label: '导出服务器信息 (Excel)', onClick: () => $('btn-export').click() },
    { icon: 'download', label: '导入配置 (Excel)', onClick: () => $('btn-import').click() },
    { icon: 'package', label: '备份与恢复', onClick: () => $('btn-backup').click() },
  ]);
});

/* ================= About ================= */
$('btn-about').addEventListener('click', () => $('about-modal-mask').classList.add('open'));
$('about-close').addEventListener('click', () => $('about-modal-mask').classList.remove('open'));
$('about-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('about-modal-mask')) $('about-modal-mask').classList.remove('open');
});
