
/* ================= 流水线 ================= */
let pipelines = [];
let editingPipeId = null;
let prCtrl = null;

const COND_OPTS = [
  ['any', '执行完即继续'],
  ['exit0', '成功(exit 0)'],
  ['contains', '输出包含'],
  ['notcontains', '输出不包含'],
  ['equals', '输出等于'],
  ['command', '判断命令'],
];

async function loadPipes() {
  try {
    const d = await (await fetch('/api/pipelines')).json();
    pipelines = d.pipelines || [];
  } catch (_) { pipelines = []; }
  renderPipeList();
  // 异步补充「上次执行 / 下次运行」（不阻塞首屏）
  renderPipeRuns().catch(() => {});
}

// 每条流水线的最近一次运行结果 + 定时流水线的下次运行
async function renderPipeRuns() {
  let lastRuns = {};
  try {
    const d = await (await fetch('/api/runs')).json();
    (d.runs || []).forEach((r) => {
      if (!lastRuns[r.pipelineId]) lastRuns[r.pipelineId] = r; // 列表按时间倒序，首个即最近
    });
  } catch (_) { return; }
  const nextP = pipelines.filter((p) => p.schedule).map(async (p) => {
    try {
      const r = await fetch('/api/cron/preview?expr=' + encodeURIComponent(p.schedule) + '&count=1');
      const d = await r.json();
      return [p.id, (r.ok && d.next && d.next[0]) || null];
    } catch (_) { return [p.id, null]; }
  });
  const nexts = Object.fromEntries(await Promise.all(nextP));
  pipelines.forEach((p) => {
    const slot = document.querySelector(`.pipe-row[data-pid="${p.id}"] .pipe-run-slot`);
    if (!slot) return;
    slot.innerHTML = '';
    const last = lastRuns[p.id];
    if (last) {
      const st = RH_STATUS[last.status] || ['未知', 'neutral'];
      const b = document.createElement('span');
      b.className = 'badge ' + st[1];
      b.textContent = st[0];
      b.style.cursor = 'pointer';
      b.title = `${fmtTimeFull(last.startedAt)} · ${fmtDur(last.durationMs)} · ${last.okCount}✓/${last.failCount}✗ · ${last.trigger === 'schedule' ? '定时' : '手动'}\n点击查看运行历史`;
      b.addEventListener('click', () => openRunHistory(p));
      slot.appendChild(b);
      const rel = document.createElement('span');
      rel.className = 'pipe-meta';
      rel.style.marginLeft = '6px';
      rel.textContent = relTime(last.startedAt);
      slot.appendChild(rel);
    } else {
      slot.innerHTML = '<span class="badge neutral">未运行</span>';
    }
    if (p.schedule && nexts[p.id]) {
      const nx = document.createElement('span');
      nx.className = 'pipe-meta';
      nx.style.marginLeft = '10px';
      nx.innerHTML = iconSvg('timer', 'ic-s');
      nx.appendChild(document.createTextNode(' 下次 ' + fmtTimeShort(nexts[p.id])));
      slot.appendChild(nx);
    }
  });
}

function targetShort(t) {
  t = t || {};
  const parts = [];
  if ((t.groups || []).length) parts.push(t.groups.length + '分组');
  if ((t.tags || []).length) parts.push(t.tags.length + '标签');
  if ((t.serverIds || []).length) parts.push(t.serverIds.length + '台');
  return parts.join('+') || '空';
}
function targetServers(t) {
  t = t || {};
  const groups = t.groups || [];
  const tags = t.tags || [];
  const ids = t.serverIds || [];
  const ex = t.excludeIds || [];
  return servers.filter((s) =>
    (groups.includes(groupOf(s)) ||
      (s.tags || []).some((x) => tags.includes(x)) ||
      ids.includes(s.id)) && !ex.includes(s.id));
}

function renderPipeList() {
  const box = $('pipe-list');
  box.innerHTML = '';
  if (!pipelines.length) {
    box.innerHTML = `<div class="empty">${iconSvg('workflow', 'ic-l')}还没有流水线<span class="hint">点击右上角「新建流水线」创建第一条</span></div>`;
    return;
  }
  pipelines.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'pipe-row';
    row.dataset.pid = p.id;

    // 主信息：名称 + 元数据（定宽对齐，步骤流起点一致）
    const main = document.createElement('div');
    main.className = 'pipe-main';
    main.style.flex = '0 0 260px';
    const name = document.createElement('div');
    name.className = 'pipe-name';
    name.append(p.name);
    const zap = document.createElement('span');
    zap.innerHTML = iconSvg('zap', 'ic-s');
    zap.style.cssText = 'display:inline-flex;width:16px;color:' + (p.alertOnFail ? 'var(--warning)' : 'transparent');
    zap.title = p.alertOnFail ? '失败时产生告警事件' : '';
    if (p.alertOnFail) zap.title = '失败时产生告警事件';
    name.appendChild(zap);
    const meta = document.createElement('div');
    meta.className = 'pipe-meta';
    const parts = [];
    if (p.schedule) parts.push(cronHuman(p.schedule));
    if (p.scope !== 'unified') parts.push('各模块独立目标');
    if (p.envSwitch && (p.envs || []).length) parts.push(`可切 ${p.envs.length} 环境`);
    meta.textContent = parts.join(' · ');
    meta.title = p.schedule ? `cron: ${p.schedule}` : '';
    main.append(name);
    if (parts.length) main.appendChild(meta);

    // 步骤流预览
    const flow = document.createElement('div');
    flow.className = 'pipe-flow';
    (p.stages || []).forEach((st, i) => {
      if (i) {
        const a = document.createElement('span');
        a.className = 'pf-arrow'; a.innerHTML = iconSvg('chevron-right');
        flow.appendChild(a);
      }
      const nd = document.createElement('span');
      nd.className = 'pf-node';
      nd.textContent = st.name;
      nd.title = '步骤：\n' + (st.steps || []).map((x, j) => {
        const body = x.type === 'file' ? `写入文件 ${x.filePath}` : x.command;
        return `  ${j + 1}. ${x.name}: ${body}${x.editable ? '（执行前可修改预设）' : ''}`;
      }).join('\n') + `\n目标: ${targetShort(st.target)}`;
      flow.appendChild(nd);
    });

    // 上次执行 / 下次运行（异步填充）
    const runSlot = document.createElement('span');
    runSlot.className = 'pipe-run-slot';
    runSlot.style.cssText = 'display:inline-flex;align-items:center;white-space:nowrap';
    runSlot.innerHTML = '<span class="pipe-meta" style="opacity:.4">…</span>';

    // 操作
    const actions = document.createElement('div');
    actions.className = 'pipe-actions';
    const btnRun = document.createElement('button');
    btnRun.className = 'btn sm primary'; btnRun.innerHTML = iconSvg('play', 'ic-s') + '运行';
    btnRun.addEventListener('click', (ev) => launchPipeline(p, ev.currentTarget));
    const btnHist = document.createElement('button');
    btnHist.className = 'btn sm'; btnHist.innerHTML = iconSvg('history', 'ic-s') + '历史';
    btnHist.addEventListener('click', () => openRunHistory(p));
    const btnEdit = document.createElement('button');
    btnEdit.className = 'btn sm'; btnEdit.innerHTML = iconSvg('pencil', 'ic-s') + '编辑';
    btnEdit.addEventListener('click', () => openPipeEditor(p));
    const btnMore = document.createElement('button');
    btnMore.className = 'btn icon sm'; btnMore.innerHTML = iconSvg('more', 'ic-s');
    btnMore.title = '更多操作';
    btnMore.addEventListener('click', (e) => {
      e.stopPropagation();
      openMenu(e.currentTarget, [
        { icon: 'copy', label: '复制流水线', onClick: async () => {
          const body = JSON.parse(JSON.stringify(p));
          delete body.id;
          delete body.updatedAt;
          body.name = p.name + ' 副本';
          (body.stages || []).forEach((st) => {
            delete st.id;
            (st.steps || []).forEach((x) => delete x.id);
          });
          try {
            const r = await fetch('/api/pipelines', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(body),
            });
            const d = await r.json();
            if (!r.ok) { alert(d.error || '复制失败'); return; }
            toast('已复制为「' + body.name + '」', 'ok');
            await loadPipes();
          } catch (err) {
            alert('复制失败: ' + err.message);
          }
        } },
        '-',
        { icon: 'trash', label: '删除流水线', danger: true, onClick: async () => {
          if (!confirm(`确定删除流水线「${p.name}」吗？`)) return;
          await fetch('/api/pipelines/' + encodeURIComponent(p.id), { method: 'DELETE' });
          loadPipes();
        } },
      ]);
    });
    actions.append(btnRun, btnHist, btnEdit, btnMore);

    row.append(main, flow, runSlot, actions);
    box.appendChild(row);
  });
}

/* ---- 编辑器（CI/CD 式：模块列 + 步骤卡）---- */
function renumberStages() {
  [...$('p-stages').querySelectorAll('.stage-col')].forEach((col, i) => {
    const no = col.querySelector('.stage-no');
    if (no) no.textContent = String(i + 1).padStart(2, '0');
    [...col.querySelectorAll('.step-no')].forEach((sn, j) => { sn.textContent = String(j + 1).padStart(2, '0'); });
  });
}

function targetSummary(t) {
  t = t || {};
  const parts = [];
  if ((t.groups || []).length) parts.push(t.groups.length + ' 个分组');
  if ((t.tags || []).length) parts.push(t.tags.length + ' 个标签');
  if ((t.serverIds || []).length) parts.push(t.serverIds.length + ' 台指定');
  if ((t.excludeIds || []).length) parts.push('排除 ' + t.excludeIds.length + ' 台');
  const total = targetServers(t).length;
  return (parts.join(' + ') || '未选择') + ` → 共 ${total} 台`;
}

/* 目标机器选择子弹窗 */
let tpState = null;
// opts.single: 单机模式（SQL 对比等场景）——隐藏分组/标签区，机器列表单选，确定时校验恰好一台
function openTargetPicker(target, stageName, onChange, opts) {
  const single = !!(opts && opts.single);
  const norm = {
    groups: [...(target.groups || [])],
    tags: [...(target.tags || [])],
    serverIds: [...(target.serverIds || [])],
    excludeIds: [...(target.excludeIds || [])],
  };
  if (single) { norm.groups = []; norm.tags = []; norm.excludeIds = []; norm.serverIds = norm.serverIds.slice(0, 1); }
  tpState = { target, onChange, single };
  $('tp-title').textContent = '选择目标机器 — ' + (stageName || '模块');
  const tpSecs = $('tp-modal-mask').querySelectorAll('.tp-sec');
  if (tpSecs.length >= 3) {
    tpSecs[0].style.display = single ? 'none' : '';
    tpSecs[1].style.display = single ? 'none' : '';
    const lb = tpSecs[2].querySelector('.tp-label');
    if (lb) lb.textContent = single ? '选择一台机器（单选）' : '指定机器（在分组基础上补选；带入的机器取消勾选即排除）';
  }

  const buildChips = (boxId, items, selected, toggle, chipMaker) => {
    const box = $(boxId);
    box.innerHTML = '';
    if (!items.length) { box.innerHTML = '<span style="color:var(--text-4);font-size:12px">（无）</span>'; return; }
    items.forEach((it) => {
      const lb = document.createElement('label');
      const cb = document.createElement('input');
      cb.type = 'checkbox'; cb.checked = selected.includes(it);
      if (cb.checked) lb.classList.add('on');
      cb.addEventListener('change', () => {
        toggle(it, cb.checked);
        lb.classList.toggle('on', cb.checked);
        refreshTpSummary();
      });
      if (chipMaker) lb.appendChild(chipMaker(it));
      else {
        const sp = document.createElement('span');
        sp.textContent = it;
        lb.appendChild(sp);
      }
      lb.insertBefore(cb, lb.firstChild);
      box.appendChild(lb);
    });
  };
  const refreshAll = () => { renderMachines(); refreshTpSummary(); };
  buildChips('tp-groups', allGroups(), norm.groups, (g, on) => {
    norm.groups = on ? [...norm.groups, g] : norm.groups.filter((x) => x !== g);
    refreshAll();
  });
  buildChips('tp-tags', allTags(), norm.tags, (t, on) => {
    norm.tags = on ? [...norm.tags, t] : norm.tags.filter((x) => x !== t);
    refreshAll();
  }, (t) => coloredTagEl(t));

  const sbox = $('tp-servers');
  const renderMachines = () => {
    sbox.innerHTML = '';
    if (!servers.length) { sbox.innerHTML = '<span style="color:var(--text-4);font-size:12px">暂无服务器</span>'; return; }
    const derivedIds = new Set(
      servers
        .filter((s) => norm.groups.includes(groupOf(s)) || (s.tags || []).some((t) => norm.tags.includes(t)))
        .map((s) => s.id)
    );
    allGroups().forEach((g) => {
      const list = servers.filter((s) => groupOf(s) === g);
      if (!list.length) return;
      const sec = document.createElement('div');
      sec.className = 'tp-srv-group pipe-servers';
      const gtag = document.createElement('span');
      gtag.className = 'tagc'; gtag.textContent = g;
      sec.appendChild(gtag);
      list.forEach((s) => {
        const lb = document.createElement('label');
        const derived = derivedIds.has(s.id);
        const excluded = norm.excludeIds.includes(s.id);
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = (derived || norm.serverIds.includes(s.id)) && !excluded;
        if (cb.checked) lb.classList.add('on');
        if (derived) {
          lb.classList.add('tp-derived');
          if (excluded) lb.classList.add('tp-excluded');
          lb.title = '由分组/标签带入，取消勾选即从目标中排除';
        }
        cb.addEventListener('change', () => {
          if (cb.checked) {
            norm.excludeIds = norm.excludeIds.filter((x) => x !== s.id);
            if (!derived && !norm.serverIds.includes(s.id)) norm.serverIds = [...norm.serverIds, s.id];
            if (tpState && tpState.single) {
              // 单选：选中一台即清掉其余（含带入），并刷新列表勾选态
              norm.serverIds = [s.id];
              renderMachines();
            }
          } else {
            if (derived) {
              norm.excludeIds = [...norm.excludeIds, s.id];
              norm.serverIds = norm.serverIds.filter((x) => x !== s.id);
            } else {
              norm.serverIds = norm.serverIds.filter((x) => x !== s.id);
            }
          }
          lb.classList.toggle('on', cb.checked);
          lb.classList.toggle('tp-excluded', derived && !cb.checked);
          refreshTpSummary();
        });
        const sp = document.createElement('span');
        sp.textContent = s.name;
        lb.append(cb, sp);
        sec.appendChild(lb);
      });
      sbox.appendChild(sec);
    });
  };
  renderMachines();

  const refreshTpSummary = () => {
    const matched = targetServers(norm).map((s) => s.name);
    $('tp-summary').innerHTML = `命中 <b>${matched.length} 台</b>：${matched.join('、') || '无'}`;
  };
  refreshTpSummary();

  $('tp-modal-mask')._norm = norm;
  $('tp-modal-mask').classList.add('open');
}
$('tp-cancel').addEventListener('click', () => $('tp-modal-mask').classList.remove('open'));
$('tp-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('tp-modal-mask')) $('tp-modal-mask').classList.remove('open');
});
$('tp-clear').addEventListener('click', () => {
  const norm = $('tp-modal-mask')._norm;
  if (norm) { norm.groups = []; norm.tags = []; norm.serverIds = []; norm.excludeIds = []; }
  $('tp-modal-mask').querySelectorAll('#tp-groups input, #tp-tags input, #tp-servers input').forEach((cb) => {
    cb.checked = false;
    if (cb.parentElement) { cb.parentElement.classList.remove('on'); cb.parentElement.classList.remove('tp-excluded'); }
  });
  $('tp-summary').innerHTML = '命中 <b>0 台</b>：无';
});
$('tp-ok').addEventListener('click', () => {
  const norm = $('tp-modal-mask')._norm;
  if (tpState && norm) {
    if (tpState.single && targetServers(norm).length !== 1) {
      toast('请选择一台机器', 'bad');
      return;
    }
    tpState.target.groups = [...norm.groups];
    tpState.target.tags = [...norm.tags];
    tpState.target.serverIds = [...norm.serverIds];
    tpState.target.excludeIds = [...norm.excludeIds];
    delete tpState.target.mode;
    delete tpState.target.value;
    if (tpState.onChange) tpState.onChange();
  }
  $('tp-modal-mask').classList.remove('open');
});

// 模块列上的目标按钮
function buildTargetBox(target, stageNameInput, refresh) {
  const box = document.createElement('div');
  box.className = 'stage-tbox';
  const btn = document.createElement('button');
  btn.type = 'button'; btn.className = 'stage-tbtn';
  const update = () => {
    btn.innerHTML = iconSvg('server', 'ic-s') + '<span>' + targetSummary(target) + '</span>';
  };
  update();
  box._update = update;
  btn.addEventListener('click', () => openTargetPicker(target, stageNameInput ? stageNameInput.value : '', update));
  box.appendChild(btn);
  return box;
}

/* 步骤卡片 */
function addStepCard(stepsBox, step) {
  step = step || {};
  const card = document.createElement('div');
  card.className = 'step-card';

  const head = document.createElement('div');
  head.className = 'step-head';
  const grip = document.createElement('span');
  grip.className = 'grip'; grip.innerHTML = iconSvg('grip', 'ic-s'); grip.title = '拖拽调整步骤顺序';
  grip.addEventListener('mousedown', () => { card.draggable = true; });
  card.addEventListener('dragend', () => { card.draggable = false; renumberStages(); });
  const no = document.createElement('span'); no.className = 'step-no';
  const inName = document.createElement('input');
  inName.type = 'text'; inName.placeholder = '步骤名'; inName.value = step.name || '';
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'btn icon sm danger'; del.innerHTML = iconSvg('x', 'ic-s');
  del.title = '删除此步骤';
  del.addEventListener('click', () => { card.remove(); renumberStages(); });
  head.append(grip, no, inName, del);

  const seg = document.createElement('div');
  seg.className = 'seg';
  const syncType = () => {
    const isFile = card.dataset.type === 'file';
    seg.querySelectorAll('button').forEach((b) => b.classList.toggle('on', b.dataset.v === card.dataset.type));
    cmd.style.display = isFile ? 'none' : '';
    cond.style.display = isFile ? 'none' : '';
    fpRow.style.display = isFile ? '' : 'none';
    content.style.display = isFile ? '' : 'none';
    optTimeout.lb.style.display = isFile ? 'none' : '';
  };
  [['command', '命令'], ['file', '写文件']].forEach(([v, t]) => {
    const b = document.createElement('button');
    b.type = 'button'; b.dataset.v = v;
    b.innerHTML = (v === 'command' ? iconSvg('terminal', 'ic-s') : iconSvg('file-text', 'ic-s')) + t;
    b.addEventListener('click', () => { card.dataset.type = v; syncType(); });
    seg.appendChild(b);
  });

  const cmd = document.createElement('textarea');
  cmd.className = 'textarea sc-cmd';
  cmd.placeholder = '命令（可多行）'; cmd.spellcheck = false;
  cmd.value = step.command || '';

  const fpRow = document.createElement('div');
  fpRow.className = 'fp-row';
  const filePath = document.createElement('input');
  filePath.type = 'text'; filePath.className = 'input sc-filepath'; filePath.spellcheck = false;
  filePath.placeholder = '目标文件绝对路径，如 /root/conf/app.ini';
  filePath.value = step.filePath || '';
  const fpBtn = document.createElement('button');
  fpBtn.type = 'button'; fpBtn.className = 'btn icon'; fpBtn.innerHTML = iconSvg('folder', 'ic-s');
  fpBtn.title = '浏览远程目录选择文件';
  fpBtn.addEventListener('click', () => {
    const col = card.closest('.stage-col');
    const t = ($('p-scope').value === 'unified') ? pipelineTarget : (col && col._target);
    const target = targetServers(t || {})[0];
    if (!target) { alert('请先为该模块选择目标机器，才能浏览其文件系统'); return; }
    openFileBrowser(target.id, target.name, (picked) => { filePath.value = picked; });
  });
  fpRow.append(filePath, fpBtn);

  const content = document.createElement('textarea');
  content.className = 'textarea sc-content'; content.spellcheck = false;
  content.placeholder = '默认写入内容（未勾选「执行前可修改预设」时按此内容直接覆盖写入）';
  content.value = step.content || '';

  const opts = document.createElement('div');
  opts.className = 'step-opts';
  const mkOpt = (cbClass, numClass, label1, label2, numAttrs, checked, numVal) => {
    const lb = document.createElement('label');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.className = cbClass; cb.checked = !!checked;
    const num = document.createElement('input');
    num.type = 'number'; num.className = numClass; Object.assign(num, numAttrs); num.value = numVal;
    num.disabled = !cb.checked;
    cb.addEventListener('change', () => { num.disabled = !cb.checked; });
    lb.append(cb, document.createTextNode(label1), num, document.createTextNode(label2));
    return { lb, cb, num };
  };
  const optTimeout = mkOpt('opt-timeout', 'opt-timeout-sec', '超时 ', ' 秒', { min: 1, max: 86400 }, step.timeoutMs > 0, step.timeoutMs > 0 ? Math.round(step.timeoutMs / 1000) : 30);
  const optRetry = mkOpt('opt-retry', 'opt-retry-n', '失败重试 ', ' 次', { min: 1, max: 10 }, step.retries > 0, step.retries > 0 ? step.retries : 2);
  opts.append(optTimeout.lb, optRetry.lb);

  const editRow = document.createElement('label');
  editRow.className = 'check step-editable';
  editRow.title = '勾选后点「运行」时先统一确认/填写这一步，运行中不再暂停等待';
  const editCb = document.createElement('input');
  editCb.type = 'checkbox'; editCb.checked = !!step.editable;
  editRow.append(editCb, document.createTextNode('执行前可修改预设（运行前统一填写确认）'));

  const bpRow = document.createElement('label');
  bpRow.className = 'check step-breakpoint';
  bpRow.title = '手动运行时，该步骤在所有机器上执行完后暂停，等你确认结果再继续/终止；含断点的流水线不能配置定时';
  const bpCb = document.createElement('input');
  bpCb.type = 'checkbox'; bpCb.checked = !!step.breakpoint;
  bpRow.append(bpCb, document.createTextNode('断点：执行后暂停确认'));

  const cond = document.createElement('div');
  cond.className = 'step-cond';
  const sel = document.createElement('select');
  sel.className = 'select';
  COND_OPTS.forEach(([v, t]) => {
    const o = document.createElement('option'); o.value = v; o.textContent = t;
    sel.appendChild(o);
  });
  sel.value = (step.condition && step.condition.type) || 'any';
  const inVal = document.createElement('input');
  inVal.type = 'text'; inVal.spellcheck = false;
  inVal.value = (step.condition && step.condition.value) || '';
  const syncVal = () => {
    const needVal = ['contains', 'notcontains', 'equals', 'command'].includes(sel.value);
    inVal.disabled = !needVal;
    inVal.placeholder = sel.value === 'command' ? '判断命令（stdin=输出），如：grep -q ERROR' : '判断内容';
    inVal.title = sel.value === 'command'
      ? '判断命令在目标机上执行，步骤输出作为它的 stdin，退出码 0 = 成功。示例：\n'
        + '· 输出包含 ERROR 才算成功：grep -q ERROR\n'
        + '· 输出不包含 ERROR 才算成功：! grep -q ERROR\n'
        + '· 逐行检查第 2 列都 < 80：awk \'$2>=80{bad=1} END{exit bad?1:0}\'\n'
        + '· 关键字至少出现 3 次：[ "$(grep -c up)" -ge 3 ]'
      : '';
  };
  sel.addEventListener('change', syncVal);
  syncVal();
  cond.append(sel, inVal);

  card.dataset.type = step.type === 'file' ? 'file' : 'command';
  syncType();
  card.append(head, seg, cmd, fpRow, content, cond, opts, editRow, bpRow);
  stepsBox.appendChild(card);
}

/* 步骤纵向拖拽 */
function attachStepDrag(stepsBox) {
  let dragEl = null;
  stepsBox.addEventListener('dragstart', (e) => {
    const card = e.target.closest('.step-card');
    if (!card) return;
    dragEl = card;
    card.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'move';
    try { e.dataTransfer.setData('text/plain', ''); } catch (_) {}
  });
  stepsBox.addEventListener('dragend', () => {
    if (dragEl) dragEl.classList.remove('dragging');
    dragEl = null;
    renumberStages();
  });
  stepsBox.addEventListener('dragover', (e) => {
    if (!dragEl || !dragEl.isConnected) { dragEl = null; return; }
    e.preventDefault();
    const cards = [...stepsBox.querySelectorAll('.step-card')].filter((c) => c !== dragEl);
    const next = cards.find((c) => e.clientY < c.getBoundingClientRect().top + c.offsetHeight / 2);
    if (next) stepsBox.insertBefore(dragEl, next);
    else stepsBox.appendChild(dragEl);
  });
}

/* 模块列 */
function addStageColumn(stage) {
  stage = stage || {};
  const col = document.createElement('div');
  col.className = 'stage-col';
  const t = stage.target || {};
  const target = { groups: [...(t.groups || [])], tags: [...(t.tags || [])], serverIds: [...(t.serverIds || [])], excludeIds: [...(t.excludeIds || [])] };
  col._target = target;

  const head = document.createElement('div');
  head.className = 'stage-head';
  const grip = document.createElement('span');
  grip.className = 'grip'; grip.innerHTML = iconSvg('grip', 'ic-s'); grip.title = '拖拽调整模块顺序';
  grip.addEventListener('mousedown', () => { col.draggable = true; });
  const no = document.createElement('span'); no.className = 'stage-no';
  const inName = document.createElement('input');
  inName.type = 'text'; inName.placeholder = '模块名'; inName.value = stage.name || '';
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'btn icon sm danger'; del.innerHTML = iconSvg('x', 'ic-s');
  del.title = '删除此模块';
  del.addEventListener('click', () => { col.remove(); renumberStages(); });
  head.append(grip, no, inName, del);

  const tbox = buildTargetBox(target, inName);

  const stepsBox = document.createElement('div');
  stepsBox.className = 'stage-steps';
  attachStepDrag(stepsBox);
  (stage.steps && stage.steps.length ? stage.steps : [null]).forEach((st) => addStepCard(stepsBox, st));

  const addBtn = document.createElement('button');
  addBtn.type = 'button'; addBtn.className = 'stage-addstep';
  addBtn.innerHTML = iconSvg('plus', 'ic-s') + '添加步骤';
  addBtn.addEventListener('click', () => { addStepCard(stepsBox, null); renumberStages(); });

  col.append(head, tbox, stepsBox, addBtn);
  const flow = $('p-stages');
  flow.insertBefore(col, flow.querySelector('.stage-addcol'));
  renumberStages();
}

/* 模块列横向拖拽排序 */
let stDragEl = null;
$('p-stages').addEventListener('dragstart', (e) => {
  if (e.target.closest('.step-card')) return;
  const col = e.target.closest('.stage-col');
  if (!col) return;
  stDragEl = col;
  col.classList.add('dragging');
  e.dataTransfer.effectAllowed = 'move';
  try { e.dataTransfer.setData('text/plain', ''); } catch (_) {}
});
$('p-stages').addEventListener('dragend', () => {
  if (stDragEl) { stDragEl.classList.remove('dragging'); stDragEl.draggable = false; }
  stDragEl = null;
  renumberStages();
});
$('p-stages').addEventListener('dragover', (e) => {
  if (!stDragEl || !stDragEl.isConnected) { stDragEl = null; return; }
  e.preventDefault();
  const cols = [...$('p-stages').querySelectorAll('.stage-col')].filter((c) => c !== stDragEl);
  const next = cols.find((c) => e.clientX < c.getBoundingClientRect().left + c.offsetWidth / 2);
  const flow = $('p-stages');
  if (next) flow.insertBefore(stDragEl, next);
  else flow.insertBefore(stDragEl, flow.querySelector('.stage-addcol'));
});

function lastStageTargetCopy() {
  const cols = [...$('p-stages').querySelectorAll('.stage-col')];
  const last = cols[cols.length - 1];
  if (!last || !last._target) return null;
  const t = last._target;
  return { groups: [...(t.groups || [])], tags: [...(t.tags || [])], serverIds: [...(t.serverIds || [])] };
}

let pipelineTarget = { groups: [], tags: [], serverIds: [] };

function applyScope() {
  const unified = $('p-scope').value === 'unified';
  $('pe-unified').style.display = unified ? '' : 'none';
  $('pe-envs').style.display = unified ? '' : 'none';
  $('p-stages').classList.toggle('unified', unified);
}
$('p-scope').addEventListener('change', applyScope);

/* cron「下次运行」预览 */
let nextRunTimer = null;
function refreshNextRun() {
  if (nextRunTimer) clearTimeout(nextRunTimer);
  nextRunTimer = setTimeout(async () => {
    const el = $('p-next-run');
    const expr = $('p-schedule').value.trim();
    if (!expr) { el.className = 'form-msg'; el.textContent = '未设置定时（仅手动运行）'; return; }
    try {
      const r = await fetch('/api/cron/preview?expr=' + encodeURIComponent(expr));
      const d = await r.json();
      if (!r.ok) { el.className = 'form-msg bad'; el.textContent = d.error || '表达式不合法'; return; }
      el.className = 'form-msg ok';
      el.textContent = '下次：' + (d.next || []).map((iso) => fmtTimeShort(iso)).join(' · ');
    } catch (e) {
      el.className = 'form-msg bad'; el.textContent = e.message;
    }
  }, 400);
}
$('p-schedule').addEventListener('input', refreshNextRun);

async function openPipeEditor(p) {
  // 总是按 id 取最新数据填充：列表/定时页可能持有旧对象，直接用会覆盖别处的新保存
  if (p && p.id) {
    try {
      const d = await (await fetch('/api/pipelines')).json();
      const fresh = (d.pipelines || []).find((x) => x.id === p.id);
      if (fresh) p = fresh;
    } catch (_) { /* 取不到就退回传入的对象 */ }
  }
  editingPipeId = p ? p.id : null;
  $('pipe-title').textContent = p ? '编辑流水线：' + p.name : '新建流水线';
  $('p-name').value = p ? p.name : '';
  $('p-schedule').value = (p && p.schedule) || '';
  refreshNextRun();
  $('p-scope').value = (p && p.scope) === 'unified' ? 'unified' : 'per-stage';
  $('p-alert-onfail').checked = !!(p && p.alertOnFail);
  renderParamRows(p && p.params);
  renderHlRows(p && p.highlights);
  switchPeTab('basic');
  pipelineTarget = {
    groups: [...(((p && p.target) || {}).groups || [])],
    tags: [...(((p && p.target) || {}).tags || [])],
    serverIds: [...(((p && p.target) || {}).serverIds || [])],
    excludeIds: [...(((p && p.target) || {}).excludeIds || [])],
  };
  const uni = $('pe-unified');
  uni.innerHTML = '';
  const defWrap = document.createElement('div');
  defWrap.id = 'pe-uni-default';
  const lbl = document.createElement('div');
  lbl.style.cssText = 'font-size:12px;color:var(--text-3);margin-bottom:6px';
  lbl.textContent = '整条流水线的目标机器（所有模块都在这套机器上执行；开启下方环境切换后可不设，改为按环境指定）';
  const uniBox = buildTargetBox(pipelineTarget, $('p-name'));
  defWrap.append(lbl, uniBox);
  uni.appendChild(defWrap);
  renderEnvSection(p);

  const flow = $('p-stages');
  flow.innerHTML = '';
  const addCol = document.createElement('div');
  addCol.className = 'stage-addcol'; addCol.textContent = '＋ 添加模块';
  addCol.addEventListener('click', () => addStageColumn({ target: lastStageTargetCopy() }));
  flow.appendChild(addCol);
  (p ? p.stages : [null]).forEach((st) => addStageColumn(st));
  const msg = $('p-msg');
  msg.className = 'form-msg'; msg.textContent = '';
  applyScope();
  location.hash = '#/pipe-edit';
}
$('pe-back').addEventListener('click', () => { location.hash = '#/pipeline'; });

/* ---- 环境切换（仅统一目标）：开启后手动运行前先选一套环境目标 ---- */
let pipeEnvs = []; // [{ id, name, target }]
function renderEnvSection(p) {
  pipeEnvs = ((p && p.envSwitch && p.envs) ? p.envs : []).map((e) => ({
    id: e.id || 'env' + crypto_random(),
    name: e.name || '',
    target: {
      groups: [...((e.target || {}).groups || [])],
      tags: [...((e.target || {}).tags || [])],
      serverIds: [...((e.target || {}).serverIds || [])],
      excludeIds: [...((e.target || {}).excludeIds || [])],
    },
  }));
  renderEnvRows(!!(p && p.envSwitch));
}
function crypto_random() { return Date.now().toString(16) + Math.random().toString(16).slice(2, 8); }
function renderEnvRows(on) {
  const box = $('pe-envs');
  box.innerHTML = '';
  const cbRow = document.createElement('label');
  cbRow.className = 'check';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = on;
  cbRow.append(cb, document.createTextNode(' 支持执行前切换机器环境（运行时先选一套环境的目标机器）'));
  cb.addEventListener('change', () => renderEnvBody(cb.checked));
  box.appendChild(cbRow);
  const body = document.createElement('div');
  body.id = 'pe-env-body';
  body.style.cssText = 'margin:8px 0 0;padding-left:18px';
  box.appendChild(body);
  renderEnvBody(on);
}
function renderEnvBody(on) {
  const body = $('pe-env-body');
  if (!body) return;
  body.style.display = on ? '' : 'none';
  // 开启环境切换后无需统一默认目标（按环境各指定机器）；关闭时恢复默认目标选择
  const def = $('pe-uni-default');
  if (def) def.style.display = on ? 'none' : '';
  if (!on) return;
  body.innerHTML = '';
  const hint = document.createElement('div');
  hint.className = 'tp-label';
  hint.style.margin = '0 0 6px';
  hint.textContent = '每套环境一套目标机器（名称与内容自定义，上限 10 套）；定时运行用统一默认目标（未设则定时触发会因无目标失败）';
  body.appendChild(hint);
  pipeEnvs.forEach((e) => {
    const row = document.createElement('div');
    row.className = 'p-row';
    const inName = document.createElement('input');
    inName.type = 'text';
    inName.className = 'input';
    inName.style.width = '170px';
    inName.placeholder = '环境名，如 生产环境';
    inName.value = e.name;
    inName.addEventListener('input', () => { e.name = inName.value; });
    const btnT = document.createElement('button');
    btnT.type = 'button';
    btnT.className = 'btn sm';
    const upd = () => {
      btnT.innerHTML = iconSvg('server', 'ic-s') + '<span>' + targetShort(e.target) + ' · ' + targetServers(e.target).length + ' 台</span>';
    };
    upd();
    btnT.title = '选择这套环境的目标机器';
    btnT.addEventListener('click', () => openTargetPicker(e.target, e.name || '环境', upd));
    const del = document.createElement('button');
    del.type = 'button';
    del.className = 'btn icon sm danger';
    del.innerHTML = iconSvg('x', 'ic-s');
    del.title = '删除这套环境';
    del.addEventListener('click', () => { pipeEnvs = pipeEnvs.filter((x) => x !== e); renderEnvBody(true); });
    row.append(inName, btnT, del);
    body.appendChild(row);
  });
  const add = document.createElement('button');
  add.type = 'button';
  add.className = 'btn sm';
  add.innerHTML = iconSvg('plus', 'ic-s') + '添加环境';
  add.addEventListener('click', () => {
    if (pipeEnvs.length >= 10) { toast('环境上限 10 套', 'bad'); return; }
    pipeEnvs.push({ id: 'env' + crypto_random(), name: '', target: { groups: [], tags: [], serverIds: [], excludeIds: [] } });
    renderEnvBody(true);
    const rows = body.querySelectorAll('.p-row');
    if (rows.length) rows[rows.length - 1].querySelector('input').focus();
  });
  body.appendChild(add);
}
function collectEnv() {
  const cb = $('pe-envs').querySelector('input[type="checkbox"]');
  const on = !!(cb && cb.checked);
  const envs = on
    ? pipeEnvs.filter((e) => e.name.trim()).map((e) => ({ id: e.id, name: e.name.trim(), target: e.target }))
    : [];
  return { envSwitch: on, envs };
}

/* ---- 编辑器两页切换：基本设置 / 模块 ---- */
function switchPeTab(tab) {
  [...$('pe-tabs').querySelectorAll('.tab')].forEach((t) => t.classList.toggle('active', t.dataset.tab === tab));
  $('pe-page-basic').style.display = tab === 'basic' ? '' : 'none';
  $('pe-page-stages').style.display = tab === 'stages' ? '' : 'none';
}
$('pe-tabs').addEventListener('click', (e) => {
  const t = e.target.closest('.tab');
  if (t) switchPeTab(t.dataset.tab);
});

/* ---- 预设参数（日期格式/固定文本，命令里 {{参数名}} 引用） ---- */
const DATE_PRESETS = ['YYYY-MM-DD', 'YYYY/MM/DD', 'YYYYMMDD', 'YYYY-MM-DD HH:mm:ss', 'DD/MM/YYYY', 'HH:mm'];
function fmtDateFormat(fmt, d) {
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
function makeParamRow(param) {
  param = param || {};
  const row = document.createElement('div');
  row.className = 'p-row';
  const sel = document.createElement('select');
  sel.className = 'select';
  sel.style.width = '104px';
  sel.innerHTML = '<option value="date">日期</option><option value="text">固定文本</option><option value="input">运行时输入</option><option value="server-ip">服务器IP</option><option value="server-name">服务器名称</option><option value="server-group">服务器分组</option>';
  sel.value = ['text', 'input', 'server-ip', 'server-name', 'server-group'].includes(param.type) ? param.type : 'date';
  const inName = document.createElement('input');
  inName.type = 'text'; inName.className = 'input mono';
  inName.placeholder = '参数名，如 ver'; inName.style.width = '150px';
  inName.spellcheck = false;
  inName.value = param.name || '';
  const inVal = document.createElement('input');
  inVal.type = 'text'; inVal.className = 'input mono';
  inVal.style.flex = '1'; inVal.spellcheck = false;
  inVal.setAttribute('list', 'p-date-presets');
  const sample = document.createElement('span');
  sample.className = 'sample';
  const syncRow = () => {
    if (sel.value === 'date') {
      inVal.style.display = '';
      inVal.setAttribute('list', 'p-date-presets');
      inVal.placeholder = '日期格式，如 YYYY-MM-DD';
      sample.textContent = inVal.value ? '示例：' + fmtDateFormat(inVal.value) : '';
    } else if (sel.value === 'text') {
      inVal.style.display = '';
      inVal.removeAttribute('list');
      inVal.placeholder = '固定值';
      sample.textContent = '';
    } else if (sel.value === 'input') {
      // 「运行时输入」：值域不在编辑器填，这里填的是备注——运行弹窗里展示给执行人看
      inVal.style.display = '';
      inVal.removeAttribute('list');
      inVal.placeholder = '备注（可选），如：要发布的版本号';
      sample.textContent = '点「运行」时手动填写';
    } else {
      inVal.style.display = 'none';
      inVal.removeAttribute('list');
      inVal.value = '';
      sample.textContent = '运行时按目标机器取值';
    }
  };
  // 用户切换类型时清掉旧值（如日期格式文本），避免字段看起来还停留在原类型
  sel.addEventListener('change', () => { inVal.value = ''; syncRow(); });
  inVal.addEventListener('input', () => { if (sel.value === 'date') sample.textContent = inVal.value ? '示例：' + fmtDateFormat(inVal.value) : ''; });
  inVal.value = sel.value === 'date' ? (param.format || '') : sel.value === 'text' ? (param.value || '') : sel.value === 'input' ? (param.note || '') : '';
  syncRow();
  const btnDel = document.createElement('button');
  btnDel.type = 'button'; btnDel.className = 'btn icon sm';
  btnDel.innerHTML = iconSvg('trash', 'ic-s');
  btnDel.title = '删除这个参数';
  btnDel.addEventListener('click', () => row.remove());
  row.append(sel, inName, inVal, sample, btnDel);
  return row;
}
function renderParamRows(params) {
  const box = $('p-params');
  box.innerHTML = '';
  const dl = document.createElement('datalist');
  dl.id = 'p-date-presets';
  DATE_PRESETS.forEach((f) => {
    const o = document.createElement('option');
    o.value = f;
    dl.appendChild(o);
  });
  box.appendChild(dl);
  (params || []).forEach((p) => box.appendChild(makeParamRow(p)));
  if (!(params || []).length) box.appendChild(makeParamRow({ type: 'date', format: 'YYYY-MM-DD' }));
}
function collectParams() {
  return [...$('p-params').querySelectorAll('.p-row')].map((row) => {
    const type = row.querySelector('select').value;
    const name = row.querySelector('input.mono').value.trim();
    const val = row.querySelectorAll('input')[1].value.trim();
    if (type === 'text') return { name, type, value: val };
    if (type === 'date') return { name, type, format: val };
    if (type === 'input') return { name, type, note: val }; // note=填写提示，运行弹窗展示
    return { name, type }; // server-*：按目标机器取值
  }).filter((p) => p.name);
}
$('p-param-add').addEventListener('click', () => {
  const row = makeParamRow({ type: 'date', format: 'YYYY-MM-DD' });
  $('p-params').appendChild(row);
  row.querySelector('input.mono').focus();
});

/* ---- 结果高亮规则（关键词 / 正则） ---- */
function makeHlRow(hl) {
  hl = hl || {};
  const row = document.createElement('div');
  row.className = 'p-row';
  const inPat = document.createElement('input');
  inPat.type = 'text'; inPat.className = 'input mono';
  inPat.placeholder = hl.regex ? '正则，如 ERROR \\d+' : '关键词，如 ERROR';
  inPat.style.flex = '1'; inPat.spellcheck = false;
  inPat.value = hl.pattern || '';
  const cbWrap = document.createElement('label');
  cbWrap.className = 'check';
  cbWrap.style.flexDirection = 'row';
  const cb = document.createElement('input');
  cb.type = 'checkbox';
  cb.checked = !!hl.regex;
  cb.addEventListener('change', () => { inPat.placeholder = cb.checked ? '正则，如 ERROR \\d+' : '关键词，如 ERROR'; });
  cbWrap.append(cb, document.createTextNode('正则'));
  const btnDel = document.createElement('button');
  btnDel.type = 'button'; btnDel.className = 'btn icon sm';
  btnDel.innerHTML = iconSvg('trash', 'ic-s');
  btnDel.title = '删除这条';
  btnDel.addEventListener('click', () => row.remove());
  row.append(inPat, cbWrap, btnDel);
  return row;
}
function renderHlRows(hls) {
  const box = $('p-highlights');
  box.innerHTML = '';
  (hls || []).forEach((h) => box.appendChild(makeHlRow(h)));
}
function collectHighlights() {
  return [...$('p-highlights').querySelectorAll('.p-row')].map((row) => {
    const pattern = row.querySelector('input.mono').value.trim();
    const regex = row.querySelector('input[type="checkbox"]').checked;
    return pattern ? { pattern, regex } : null;
  }).filter(Boolean);
}
$('p-hl-add').addEventListener('click', () => {
  const row = makeHlRow({});
  $('p-highlights').appendChild(row);
  row.querySelector('input.mono').focus();
});

$('btn-new-pipe').addEventListener('click', () => openPipeEditor(null));
$('btn-refresh-pipes').addEventListener('click', loadPipes);

$('p-save').addEventListener('click', async () => {
  const msg = $('p-msg');
  msg.className = 'form-msg';
  const stages = [...$('p-stages').querySelectorAll('.stage-col')].map((col) => ({
    name: col.querySelector('.stage-head input').value,
    target: col._target || { groups: [], tags: [], serverIds: [] },
    steps: [...col.querySelectorAll('.step-card')].map((card) => {
      const type = card.dataset.type === 'file' ? 'file' : 'command';
      const toCb = card.querySelector('.opt-timeout');
      const toSec = parseInt(card.querySelector('.opt-timeout-sec').value, 10);
      const rtCb = card.querySelector('.opt-retry');
      const rtN = parseInt(card.querySelector('.opt-retry-n').value, 10);
      return {
        name: card.querySelector('.step-head input').value,
        type,
        command: type === 'file' ? '' : card.querySelector('.sc-cmd').value,
        filePath: type === 'file' ? card.querySelector('.sc-filepath').value : '',
        content: type === 'file' ? card.querySelector('.sc-content').value : '',
        editable: !!(card.querySelector('.step-editable input') && card.querySelector('.step-editable input').checked),
        breakpoint: !!(card.querySelector('.step-breakpoint input') && card.querySelector('.step-breakpoint input').checked),
        timeoutMs: (type === 'command' && toCb.checked && toSec > 0) ? Math.round(toSec * 1000) : 0,
        retries: rtCb.checked && rtN > 0 ? rtN : 0,
        condition: type === 'file'
          ? { type: 'any', value: '' }
          : { type: card.querySelector('.step-cond select').value, value: card.querySelector('.step-cond input').value },
      };
    }),
  }));
  const env = collectEnv();
  const body = { name: $('p-name').value, scope: $('p-scope').value, schedule: $('p-schedule').value, alertOnFail: $('p-alert-onfail').checked, params: collectParams(), highlights: collectHighlights(), target: pipelineTarget, envSwitch: env.envSwitch, envs: env.envs, stages };
  msg.textContent = '保存中…';
  try {
    const url = editingPipeId ? '/api/pipelines/' + encodeURIComponent(editingPipeId) : '/api/pipelines';
    const r = await fetch(url, {
      method: editingPipeId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) { msg.className = 'form-msg bad'; msg.textContent = d.error || '保存失败'; return; }
    await loadPipes();
    toast('流水线已保存', 'ok');
    location.hash = '#/pipeline';
  } catch (e) {
    msg.className = 'form-msg bad'; msg.textContent = e.message;
  }
});
