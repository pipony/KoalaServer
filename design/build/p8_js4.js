
/* ================= 运行 ================= */
let psPending = null;
const psStoreKey = (pid) => 'pipeLastPresets:' + pid;
function loadLastPresets(pid) {
  try { return JSON.parse(localStorage.getItem(psStoreKey(pid)) || '{}') || {}; } catch (_) { return {}; }
}
/* 运行统一入口：开启了环境切换的流水线先选环境，再进入预设确认/运行 */
function launchPipeline(p, btn) {
  if (p.envSwitch && (p.envs || []).length) return openEnvPicker(p, btn);
  tryRunPipeline(p, btn, '');
}
function openEnvPicker(p, btn) {
  $('env-pipe-name').textContent = p.name + ' · 选择本次运行的目标环境';
  const box = $('env-list');
  box.innerHTML = '';
  const mk = (name, addr, envId, cntText) => {
    const row = document.createElement('div');
    row.className = 'fp-g';
    row.setAttribute('role', 'button');
    row.tabIndex = 0;
    const nm = document.createElement('span');
    nm.className = 'fp-name';
    nm.textContent = name;
    row.appendChild(nm);
    if (addr != null) {
      const a = document.createElement('span');
      a.className = 'fp-addr';
      a.textContent = `（${addr}）`;
      a.title = addr; // 悬浮看完整列表
      row.appendChild(a);
    }
    const c = document.createElement('span');
    c.className = 'cnt';
    c.textContent = cntText;
    row.appendChild(c);
    const go = () => {
      $('env-modal-mask').classList.remove('open');
      tryRunPipeline(p, btn, envId);
    };
    row.addEventListener('click', go);
    row.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); go(); } });
    box.appendChild(row);
  };
  (p.envs || []).forEach((e) => {
    const list = targetServers(e.target || {});
    mk(e.name, list.map((s) => `${s.username}@${s.host}`).join('、'), e.id, `${list.length} 台`);
  });
  $('env-modal-mask').classList.add('open');
}
$('env-close').addEventListener('click', () => $('env-modal-mask').classList.remove('open'));
$('env-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('env-modal-mask')) $('env-modal-mask').classList.remove('open');
});
function tryRunPipeline(p, btn, envId) {
  const marked = [];
  (p.stages || []).forEach((st, si) => (st.steps || []).forEach((step, i) => {
    if (step.editable) marked.push({ si, i, step });
  }));
  const inputParams = (p.params || []).filter((x) => x.type === 'input');
  if (!marked.length && !inputParams.length) return runPipeline(p, {}, btn, envId);
  $('ps-title').textContent = (inputParams.length ? '运行参数' + (marked.length ? '与预设' : '') : '执行前可修改预设') + ' — ' + p.name;
  const box = $('ps-items');
  box.innerHTML = '';
  const fields = new Map();
  const mems = new Map();
  const paramFields = new Map();
  const paramMems = new Map();
  const last = loadLastPresets(p.id);
  if (inputParams.length) {
    const head = document.createElement('h3');
    head.className = 'form-title';
    head.style.cssText = 'margin:2px 0 8px;padding:0;border:none;font-size:12.5px';
    head.textContent = '运行参数（命令里 {{参数名}} 引用，每次运行手动填写）';
    box.appendChild(head);
    inputParams.forEach((prm) => {
      const item = document.createElement('div');
      item.className = 'ps-item';
      const label = document.createElement('div');
      label.className = 'ps-label';
      label.innerHTML = iconSvg('pencil', 'ic-s');
      label.appendChild(document.createTextNode(`{{${prm.name}}}`));
      if (prm.note) {
        // 编辑器里为「运行时输入」参数填的备注，执行前在此展示，说明该填什么
        const sub = document.createElement('span');
        sub.className = 'ps-sub';
        sub.textContent = prm.note;
        label.appendChild(sub);
      }
      item.appendChild(label);
      const ta = document.createElement('input');
      ta.type = 'text';
      ta.className = 'input mono';
      ta.spellcheck = false;
      ta.autocomplete = 'off';
      ta.value = last['param:' + prm.name] != null ? last['param:' + prm.name] : '';
      ta.placeholder = '本次运行的取值';
      item.appendChild(ta);
      const mem = document.createElement('label');
      mem.className = 'check ps-remember';
      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = last['param:' + prm.name] != null;
      mem.append(cb, document.createTextNode('记住本次填写（下次运行预填）'));
      item.appendChild(mem);
      paramMems.set(prm.name, cb);
      box.appendChild(item);
      paramFields.set(prm.name, ta);
    });
  }
  if (marked.length) {
    if (inputParams.length) {
      const head2 = document.createElement('h3');
      head2.className = 'form-title';
      head2.style.cssText = 'margin:12px 0 8px;padding:0;border:none;font-size:12.5px';
      head2.textContent = '步骤预设';
      box.appendChild(head2);
    }
    marked.forEach(({ si, i, step }) => {
      const isFile = step.type === 'file';
      const item = document.createElement('div');
      item.className = 'ps-item' + (isFile ? ' with-file' : '');
      const label = document.createElement('div');
      label.className = 'ps-label';
      label.innerHTML = iconSvg(isFile ? 'file-text' : 'terminal', 'ic-s');
      label.appendChild(document.createTextNode(`模块${si + 1}·步骤${i + 1}「${step.name}」`));
      const sub = document.createElement('span');
      sub.className = 'ps-sub';
      sub.textContent = isFile ? `覆盖写入 ${step.filePath}` : '确认或修改命令';
      label.appendChild(sub);
      const ta = document.createElement('textarea');
      ta.className = 'textarea' + (isFile ? ' ps-file-ta' : '');
      ta.spellcheck = false;
      ta.rows = isFile ? 5 : 2;
      ta.value = isFile ? (step.content || '') : (last[step.id] != null ? last[step.id] : (step.command || ''));
      ta.placeholder = isFile ? '要覆盖写入该文件的内容' : '命令';
      item.append(label, ta);
      if (!isFile) {
        const mem = document.createElement('label');
        mem.className = 'check ps-remember';
        const cb = document.createElement('input');
        cb.type = 'checkbox';
        cb.checked = last[step.id] != null;
        mem.append(cb, document.createTextNode('记住本次填写（下次运行预填）'));
        item.appendChild(mem);
        mems.set(step.id, cb);
      }
      box.appendChild(item);
      fields.set(step.id, ta);
    });
  }
  psPending = { pipe: p, fields, mems, btn, envId, paramFields, paramMems };
  $('ps-modal-mask').classList.add('open');
  const first = box.querySelector('input.input, textarea');
  if (first) first.focus();
}
$('ps-cancel').addEventListener('click', () => {
  psPending = null;
  $('ps-modal-mask').classList.remove('open');
});
$('ps-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('ps-modal-mask')) {
    psPending = null;
    $('ps-modal-mask').classList.remove('open');
  }
});
$('ps-run').addEventListener('click', () => {
  if (!psPending) return;
  // 运行参数逐项校验非空，缺项聚焦不放行
  const paramValues = {};
  let missingName = null;
  let missingEl = null;
  psPending.paramFields.forEach((ta, name) => {
    const v = ta.value.trim();
    paramValues[name] = v;
    if (!v && !missingName) { missingName = name; missingEl = ta; }
  });
  if (missingName) {
    toast(`运行参数「${missingName}」未填写`, 'bad');
    if (missingEl) missingEl.focus();
    return;
  }
  const presets = {};
  psPending.fields.forEach((ta, sid) => { presets[sid] = ta.value; });
  const { pipe: p, fields, mems, btn, envId, paramMems } = psPending;
  const last = {};
  mems.forEach((cb, sid) => { if (cb.checked) last[sid] = fields.get(sid).value; });
  paramMems.forEach((cb, name) => { if (cb.checked) last['param:' + name] = paramValues[name]; });
  try {
    if (Object.keys(last).length) localStorage.setItem(psStoreKey(p.id), JSON.stringify(last));
    else localStorage.removeItem(psStoreKey(p.id));
  } catch (_) { /* 存储失败不影响运行 */ }
  psPending = null;
  $('ps-modal-mask').classList.remove('open');
  runPipeline(p, presets, btn, envId, paramValues);
});

async function runPipeline(p, presets, btn, envId, paramValues) {
  const body = $('pr-body');
  body.innerHTML = '<div class="empty">连接中…</div>';
  $('pr-title').textContent = '运行：' + p.name;
  $('pipe-run-modal-mask').classList.add('open');
  if (prCtrl) prCtrl.abort();
  prCtrl = new AbortController();

  const highlights = (p.highlights || []).filter((h) => h.pattern);
  let aggMode = false;

  let stoppedByUser = false;
  const stopBtn = $('pr-stop');
  stopBtn.style.display = '';
  stopBtn.onclick = () => { stoppedByUser = true; prCtrl.abort(); };
  const finishUi = () => {
    stopBtn.style.display = 'none';
    stopBtn.onclick = null;
    // 断点终止的收尾定稿：流结束即把确认条换成终态文案（运行已真正终止并落档）
    const cbar = $('pr-confirm-bar');
    if (cbar) {
      cbar.innerHTML = '';
      const done = document.createElement('div');
      done.className = 'pc-head';
      done.innerHTML = iconSvg('stop', 'ic-s');
      done.appendChild(document.createTextNode('已在断点处终止 — 运行记录已保存为「中止」，以上为已执行完的输出'));
      cbar.appendChild(done);
    }
    if (btn) { btn.disabled = false; btn.innerHTML = iconSvg('play', 'ic-s') + '运行'; }
    refreshAlertBadge();
    renderPipeRuns().catch(() => {}); // 运行结束即刷新流水线行的「上次执行」
  };
  if (btn) { btn.disabled = true; btn.innerHTML = '<span class="spin"></span>运行中'; }

  // ---- 视图：一个模块一个框（.pr-stage），框内每台机器一个子块；可切换「集中展示」 ----
  const stageViews = new Map(); // si -> { el, name, stateEl, srvs: Map(sid -> { name, out, buf, stateEl, nodes: [] }) }
  let splitBox = null;
  let aggBox = null;
  let hlStatsEl = null;

  const stripAnsi = (s) => s.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '');
  const escHtml = (s) => s.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
  const hlFns = highlights.map((h) => {
    let re = null;
    try {
      re = h.regex ? new RegExp(h.pattern, 'g')
        : new RegExp(h.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    } catch (_) { re = null; }
    return { pattern: h.pattern, re };
  }).filter((x) => x.re);
  // 文本高亮渲染：命中区间合并后包 <mark>
  const hlRender = (text) => {
    const spans = [];
    hlFns.forEach(({ re }) => {
      re.lastIndex = 0;
      let m;
      const r = new RegExp(re.source, 'g');
      while ((m = r.exec(text))) {
        spans.push([m.index, m.index + m[0].length]);
        if (!m[0].length) r.lastIndex++;
      }
    });
    if (!spans.length) return escHtml(text);
    spans.sort((a, b) => a[0] - b[0]);
    const merged = [];
    for (const s of spans) {
      if (merged.length && s[0] <= merged[merged.length - 1][1]) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], s[1]);
      else merged.push([...s]);
    }
    let out = '';
    let pos = 0;
    for (const [a, b] of merged) {
      out += escHtml(text.slice(pos, a)) + '<mark>' + escHtml(text.slice(a, b)) + '</mark>';
      pos = b;
    }
    return out + escHtml(text.slice(pos));
  };
  const allText = () => {
    let t = '';
    [...stageViews.entries()].sort((a, b) => a[0] - b[0]).forEach(([, sv]) => {
      sv.srvs.forEach((srv) => { t += srv.buf + '\n'; });
    });
    return t;
  };
  const updateHlStats = () => {
    if (!hlStatsEl) return;
    hlStatsEl.innerHTML = '';
    if (!hlFns.length) return;
    const plain = stripAnsi(allText());
    hlFns.forEach(({ pattern, re }) => {
      const r = new RegExp(re.source, 'g');
      let n = 0;
      let m;
      while ((m = r.exec(plain))) { n++; if (!m[0].length) r.lastIndex++; }
      const c = document.createElement('span');
      c.className = 'hl-chip';
      c.textContent = `${pattern} ×${n}`;
      hlStatsEl.appendChild(c);
    });
  };
  const renderAgg = () => {
    if (!aggMode || !aggBox) return;
    aggBox.innerHTML = '';
    [...stageViews.entries()].sort((a, b) => a[0] - b[0]).forEach(([si, sv]) => {
      const blk = document.createElement('div');
      blk.className = 'pr-stage';
      const head = document.createElement('div');
      head.className = 'pr-stage-head';
      const nm = document.createElement('span');
      nm.className = 'st-name';
      nm.textContent = `模块${si + 1} · ${sv.name}`;
      const st = document.createElement('span');
      st.className = 'st-state';
      st.textContent = sv.stateEl.textContent;
      st.style.color = sv.stateEl.style.color;
      head.append(nm, st);
      blk.appendChild(head);
      const pre = document.createElement('pre');
      pre.className = 'pr-out';
      let txt = '';
      sv.srvs.forEach((srv) => {
        txt += `── ${srv.name} ──\n` + srv.buf + (srv.buf.endsWith('\n') || !srv.buf ? '' : '\n');
      });
      if (!txt) {
        pre.innerHTML = '<span style="color:var(--text-4)">（暂无输出）</span>';
      } else if (/\x1b\[/.test(txt)) {
        // 带色输出：先按 ANSI 渲染颜色，再叠加结果高亮（此前集中展示丢颜色的问题）
        const ar = createAnsiRenderer();
        const f1 = ar.push(txt);
        const f2 = ar.flush();
        pre.append(markHighlights(f1, hlFns), markHighlights(f2, hlFns));
      } else {
        pre.innerHTML = hlRender(txt);
      }
      blk.appendChild(pre);
      aggBox.appendChild(blk);
    });
    updateHlStats();
  };
  let aggPending = false;
  const scheduleAgg = () => {
    if (!aggMode || aggPending) return;
    aggPending = true;
    requestAnimationFrame(() => { aggPending = false; renderAgg(); });
  };

  const badgeOf = (sid, si, i) => {
    const sv = stageViews.get(si);
    const srv = sv && sv.srvs.get(sid);
    return srv ? srv.nodes[i] : null;
  };
  // 输出追加：stdout 走 ANSI 渲染；标记行（hdr/err/ok）前先补换行，避免 cat 等无尾换行输出粘连
  const append = (sid, si, text, cls) => {
    const sv = stageViews.get(si);
    const srv = sv && sv.srvs.get(sid);
    if (!srv) return;
    // 标记行写入 buf 前同样补换行（集中展示/历史档案直接渲染 buf，与分机 DOM 行为保持一致）
    if (cls && srv.buf && !srv.buf.endsWith('\n')) srv.buf += '\n';
    srv.buf = (srv.buf + text).slice(-32768);
    const out = srv.out;
    if (!cls) {
      if (hlFns.length && !/\x1b\[/.test(text)) {
        // 分机展示同样应用结果高亮（转义后包 <mark>；带 ANSI 颜色的输出仍走渲染器）
        const span = document.createElement('span');
        span.innerHTML = hlRender(text);
        out.appendChild(span);
      } else {
        out._ansiR = out._ansiR || createAnsiRenderer();
        // 带色输出：先渲染 ANSI 颜色，再在文本节点上叠加高亮 <mark>（颜色与高亮共存）
        out.appendChild(markHighlights(out._ansiR.push(text), hlFns));
      }
      out._needNl = !text.endsWith('\n');
    } else {
      if (out._needNl) {
        out.appendChild(document.createTextNode('\n'));
        out._needNl = false;
      }
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = text;
      out.appendChild(span);
    }
    out.scrollTop = out.scrollHeight;
    scheduleAgg();
  };
  const setSrvState = (sid, text, color, onlySi) => {
    stageViews.forEach((sv, si) => {
      if (onlySi != null && si !== onlySi) return;
      const srv = sv.srvs.get(sid);
      if (!srv) return;
      srv.stateEl.textContent = text;
      srv.stateEl.style.color = color || '';
    });
  };
  const setStageState = (si, text, color) => {
    const sv = stageViews.get(si);
    if (!sv) return;
    sv.stateEl.textContent = text;
    sv.stateEl.style.color = color || '';
  };

  try {
    const resp = await fetch('/api/pipelines/' + encodeURIComponent(p.id) + '/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ presets: presets || {}, envId: envId || '', paramValues: paramValues || {} }),
      signal: prCtrl.signal,
    });
    if (!resp.ok) {
      const d = await resp.json().catch(() => ({}));
      finishUi();
      $('pr-body').innerHTML = `<div class="empty">${d.error || '运行失败'}</div>`;
      return;
    }
    const reader = resp.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    const handle = (ev) => {
      const sid = ev.serverId;
      switch (ev.type) {
        case 'run-start': {
          body.innerHTML = '';
          // 工具行：分机/集中切换 + 高亮命中统计
          const tools = document.createElement('div');
          tools.className = 'pr-agg-tools';
          const seg = document.createElement('span');
          seg.className = 'seg';
          seg.innerHTML = '<button type="button" class="on">分机展示</button><button type="button">集中展示</button>';
          const segBtns = [...seg.querySelectorAll('button')];
          segBtns[0].addEventListener('click', () => {
            aggMode = false;
            segBtns[0].classList.add('on'); segBtns[1].classList.remove('on');
            splitBox.style.display = ''; aggBox.style.display = 'none';
          });
          segBtns[1].addEventListener('click', () => {
            aggMode = true;
            segBtns[1].classList.add('on'); segBtns[0].classList.remove('on');
            splitBox.style.display = 'none'; aggBox.style.display = '';
            renderAgg();
          });
          hlStatsEl = document.createElement('span');
          hlStatsEl.className = 'hl-stats';
          // 集中展示专用操作：复制 / 下载（去掉颜色码的纯文本）
          const aggActs = document.createElement('span');
          aggActs.className = 'pr-agg-acts';
          aggActs.style.display = 'none';
          const btnAggCopy = document.createElement('button');
          btnAggCopy.type = 'button'; btnAggCopy.className = 'btn sm ghost';
          btnAggCopy.innerHTML = iconSvg('copy', 'ic-s') + '复制';
          btnAggCopy.title = '复制集中展示的全部输出（纯文本，不含颜色码）';
          btnAggCopy.addEventListener('click', async () => {
            try {
              await navigator.clipboard.writeText(stripAnsi(allText()));
              toast('已复制集中展示输出', 'ok');
            } catch (e) { toast('复制失败: ' + e.message, 'bad'); }
          });
          const btnAggDl = document.createElement('button');
          btnAggDl.type = 'button'; btnAggDl.className = 'btn sm ghost';
          btnAggDl.innerHTML = iconSvg('download', 'ic-s') + '下载';
          btnAggDl.title = '下载为 .log 文本文件（纯文本，不含颜色码）';
          btnAggDl.addEventListener('click', () => {
            const p2 = (n) => String(n).padStart(2, '0');
            const ts = new Date();
            const name = `${p.name}-集中展示-${ts.getFullYear()}${p2(ts.getMonth() + 1)}${p2(ts.getDate())}-${p2(ts.getHours())}${p2(ts.getMinutes())}${p2(ts.getSeconds())}.log`;
            const blob = new Blob([stripAnsi(allText())], { type: 'text/plain;charset=utf-8' });
            const a = document.createElement('a');
            a.href = URL.createObjectURL(blob);
            a.download = name;
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 3000);
          });
          aggActs.append(btnAggCopy, btnAggDl);
          segBtns[0].addEventListener('click', () => { aggActs.style.display = 'none'; });
          segBtns[1].addEventListener('click', () => { aggActs.style.display = ''; });
          tools.append(seg, aggActs, hlStatsEl);
          if (hlFns.length) tools.appendChild(Object.assign(document.createElement('span'), { className: 'al-sub', textContent: '高亮规则取自该流水线「基本设置 → 结果高亮」' }));
          body.appendChild(tools);

          splitBox = document.createElement('div');
          splitBox.className = 'pr-split';
          aggBox = document.createElement('div');
          aggBox.className = 'pr-agg';
          aggBox.style.display = 'none';
          body.append(splitBox, aggBox);

          const nameOf = (id) => {
            const s = ev.servers.find((x) => x.id === id);
            return s ? s.name : id;
          };
          ev.stages.forEach((st, si) => {
            const blk = document.createElement('div');
            blk.className = 'pr-stage';
            const head = document.createElement('div');
            head.className = 'pr-stage-head';
            const nm = document.createElement('span');
            nm.className = 'st-name';
            nm.textContent = `模块${si + 1} · ${st.name}`;
            const stateEl = document.createElement('span');
            stateEl.className = 'st-state';
            stateEl.textContent = '等待…';
            head.append(nm, stateEl);
            blk.appendChild(head);
            const srvs = new Map();
            st.targets.forEach((tid) => {
              const srv = document.createElement('div');
              srv.className = 'pr-srv';
              const sh = document.createElement('div');
              sh.className = 'pr-head';
              const dot = document.createElement('span');
              dot.className = 'dot run';
              const snm = document.createElement('span');
              snm.className = 'srv-name'; snm.textContent = nameOf(tid);
              const nodesBox = document.createElement('span');
              nodesBox.className = 'pr-nodes';
              const nodes = st.steps.map((stp, i) => {
                const b = document.createElement('span');
                b.className = 'pr-node'; b.dataset.stage = si; b.dataset.step = i;
                b.textContent = `${si + 1}.${i + 1} ${stp.name}` + (stp.editable ? ' ✎' : '') + (stp.type === 'file' ? ' ▤' : '');
                b.title = stp.name + (stp.editable ? '（执行前可修改预设）' : '') + (stp.type === 'file' ? '（覆盖写文件）' : '');
                nodesBox.appendChild(b);
                return b;
              });
              const sState = document.createElement('span');
              sState.className = 'pr-state'; sState.textContent = '等待…';
              sh.append(dot, snm, nodesBox, sState);
              const out = document.createElement('pre');
              out.className = 'pr-out';
              srv.append(sh, out);
              blk.appendChild(srv);
              srvs.set(tid, { name: nameOf(tid), out, buf: '', stateEl: sState, nodes });
            });
            splitBox.appendChild(blk);
            stageViews.set(si, { el: blk, name: st.name, stateEl, srvs, stepNames: st.steps.map((x) => x.name), done: 0, total: st.targets.length * st.steps.length, fail: false });
          });
          break;
        }
        case 'node-start': {
          const b = badgeOf(sid, ev.stage, ev.step);
          if (b) b.className = 'pr-node running';
          const sv0 = stageViews.get(ev.stage);
          const stepName = (sv0 && sv0.stepNames[ev.step]) || '';
          append(sid, ev.stage, `── 模块${ev.stage + 1}·步骤${ev.step + 1}：${stepName}${ev.attempt > 1 ? `（第 ${ev.attempt} 次尝试）` : ''} ──\n`, 'hdr');
          if (ev.command != null) append(sid, ev.stage, `$ ${ev.command}\n`, 'hdr');
          if (ev.filePath != null) append(sid, ev.stage, `覆盖写入 ${ev.filePath}\n`, 'hdr');
          setSrvState(sid, `执行中：模块${ev.stage + 1}·步骤${ev.step + 1}`, 'var(--info)', ev.stage);
          setStageState(ev.stage, '执行中…', 'var(--info)');
          break;
        }
        case 'node-retry': {
          const b = badgeOf(sid, ev.stage, ev.step);
          if (b) b.className = 'pr-node running';
          append(sid, ev.stage, `第 ${ev.attempt} 次尝试失败（${ev.reason || '未知原因'}），重试中…\n`, 'hdr');
          break;
        }
        case 'stdout': append(sid, ev.stage, ev.data); break;
        case 'stderr': append(sid, ev.stage, ev.data, 'err'); break;
        case 'node-check': append(sid, ev.stage, `· 判断命令: ${ev.command}\n`, 'hdr'); break;
        case 'node-result': {
          const b = badgeOf(sid, ev.stage, ev.step);
          if (b) b.className = 'pr-node ' + (ev.ok ? 'ok' : 'fail');
          if (ev.ok) {
            append(sid, ev.stage, `✓ 步骤${ev.stage + 1}.${ev.step + 1} 成功${ev.code != null ? ` (exit ${ev.code})` : (ev.reason ? ` · ${ev.reason}` : '')}\n`, 'ok');
          } else {
            append(sid, ev.stage, `✗ 步骤${ev.stage + 1}.${ev.step + 1} 失败：${ev.reason || '未知原因'}\n`, 'err');
          }
          const sv = stageViews.get(ev.stage);
          if (sv) {
            sv.done++;
            if (!ev.ok) sv.fail = true;
            if (sv.done >= sv.total) setStageState(ev.stage, sv.fail ? '✗ 失败' : '✓ 完成', sv.fail ? 'var(--danger)' : 'var(--success)');
          }
          break;
        }
        case 'stage-fail': {
          const sv = stageViews.get(ev.stage);
          if (sv) {
            const srv = sv.srvs.get(sid);
            if (srv) srv.nodes.forEach((b, i) => {
              if (i > ev.step) b.className = 'pr-node skip';
            });
          }
          setSrvState(sid, `✗ 失败于模块${ev.stage + 1}·步骤${ev.step + 1}，后续已跳过`, 'var(--danger)', ev.stage);
          break;
        }
        case 'node-empty': {
          setStageState(ev.stage, `✗ 无法执行：${ev.message}`, 'var(--danger)');
          break;
        }
        case 'confirm-wait': {
          // 断点暂停：所有存活机器完成该步骤后等待人工确认继续/终止
          const old = $('pr-confirm-bar');
          if (old) old.remove();
          const bar = document.createElement('div');
          bar.id = 'pr-confirm-bar';
          bar.className = 'pr-confirm';
          const head = document.createElement('div');
          head.className = 'pc-head';
          head.innerHTML = iconSvg('alert', 'ic-s');
          head.appendChild(document.createTextNode(`断点暂停：模块${ev.stage + 1}·步骤${ev.step + 1}「${ev.stepName}」已执行完，等待确认是否继续`));
          const pre = document.createElement('pre');
          pre.className = 'pc-sum';
          pre.textContent = ev.summary || '';
          const acts = document.createElement('div');
          acts.className = 'pc-acts';
          const goBtn = document.createElement('button');
          goBtn.type = 'button'; goBtn.className = 'btn primary sm';
          goBtn.innerHTML = iconSvg('play', 'ic-s') + '继续执行';
          const stopB = document.createElement('button');
          stopB.type = 'button'; stopB.className = 'btn danger sm';
          stopB.innerHTML = iconSvg('stop', 'ic-s') + '终止运行';
          const post = async (action) => {
            goBtn.disabled = true;
            stopB.disabled = true;
            try {
              await fetch('/api/pipelines/' + encodeURIComponent(p.id) + '/runs/' + encodeURIComponent(ev.runId) + '/confirm', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action }),
              });
            } catch (_) { /* 网络异常时关闭流也会触发服务端中止 */ }
          };
          goBtn.addEventListener('click', () => post('resume'));
          stopB.addEventListener('click', () => { stoppedByUser = true; post('abort'); });
          acts.append(goBtn, stopB);
          bar.append(head, pre, acts);
          body.prepend(bar);
          break;
        }
        case 'confirm-resumed': {
          const bar = $('pr-confirm-bar');
          if (!bar) break;
          if (ev.action === 'abort') {
            bar.querySelectorAll('button').forEach((b) => { b.disabled = true; });
            bar.querySelector('.pc-head').appendChild(document.createTextNode(' — 已选择终止，正在收尾…'));
          } else {
            bar.remove();
          }
          break;
        }
        case 'chain-stop': {
          stageViews.forEach((sv, si) => {
            if (si <= ev.failedStage) return;
            const srv = sv.srvs.get(sid);
            if (srv) srv.nodes.forEach((b) => { b.className = 'pr-node skip'; });
          });
          break;
        }
        case 'chain-done':
          setSrvState(sid, '✓ 全部模块完成', 'var(--success)');
          break;
      }
    };
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      let i;
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i);
        buf = buf.slice(i + 1);
        if (!line) continue;
        try { handle(JSON.parse(line)); } catch (_) {}
      }
    }
    finishUi();
  } catch (e) {
    finishUi();
    if (e.name === 'AbortError') {
      if (stoppedByUser) {
        const d = document.createElement('div');
        d.className = 'empty'; d.textContent = '已停止：远端正在执行的命令已终止，后续步骤不再执行';
        body.prepend(d);
      }
    } else {
      const d = document.createElement('div');
      d.className = 'empty'; d.textContent = '连接中断: ' + e.message;
      body.prepend(d);
    }
  }
}

$('pr-close').addEventListener('click', () => {
  if (prCtrl) prCtrl.abort();
  $('pipe-run-modal-mask').classList.remove('open');
});
$('pipe-run-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('pipe-run-modal-mask')) {
    if (prCtrl) prCtrl.abort();
    $('pipe-run-modal-mask').classList.remove('open');
  }
});

/* ================= 运行历史 ================= */
const RH_STATUS = {
  ok: ['成功', 'success'],
  fail: ['失败', 'danger'],
  aborted: ['已中止', 'warning'],
  skipped: ['调度跳过', 'warning'],
  running: ['进行中', 'info'],
};
function fmtDur(ms) {
  if (ms == null) return '';
  if (ms < 1000) return ms + 'ms';
  const s = ms / 1000;
  if (s < 60) return s.toFixed(1) + 's';
  return Math.floor(s / 60) + ' 分 ' + Math.round(s % 60) + ' 秒';
}

async function openRunHistory(p) {
  $('rh-title').textContent = '运行历史 — ' + p.name;
  const body = $('rh-body');
  body.innerHTML = '<div class="empty"><span class="spin" style="width:18px;height:18px"></span>加载中…</div>';
  $('rh-modal-mask').classList.add('open');
  let runs;
  try {
    const r = await fetch('/api/runs?pipelineId=' + encodeURIComponent(p.id));
    const d = await r.json();
    runs = d.runs || [];
  } catch (e) {
    body.innerHTML = '<div class="empty">加载失败: ' + e.message + '</div>';
    return;
  }
  renderRunList(p, runs);
}

function renderRunList(p, runs) {
  const body = $('rh-body');
  body.innerHTML = '';
  if (!runs.length) { body.innerHTML = `<div class="empty">${iconSvg('history', 'ic-l')}还没有运行记录</div>`; return; }
  const tools = document.createElement('div');
  tools.className = 'form-actions';
  const cnt = document.createElement('span');
  cnt.className = 'form-msg';
  cnt.textContent = `共 ${runs.length} 次运行（本地保留最近 200 次）`;
  const spacer = document.createElement('span');
  spacer.style.flex = '1';
  const btnClear = document.createElement('button');
  btnClear.type = 'button'; btnClear.className = 'btn sm danger';
  btnClear.innerHTML = iconSvg('trash', 'ic-s') + '清空全部';
  btnClear.addEventListener('click', async () => {
    if (!confirm('确定清空全部运行历史吗？（只影响所有流水线的历史记录，不动流水线本身）')) return;
    await fetch('/api/runs', { method: 'DELETE' });
    openRunHistory(p);
  });
  tools.append(cnt, spacer, btnClear);
  body.appendChild(tools);

  runs.forEach((run) => {
    const row = document.createElement('div');
    row.className = 'rh-row';
    const st = RH_STATUS[run.status] || ['未知', 'neutral'];
    const badge = document.createElement('span');
    badge.className = 'badge ' + st[1]; badge.textContent = st[0];
    const time = document.createElement('span');
    time.className = 'rh-time';
    time.textContent = fmtTimeFull(run.startedAt);
    const trig = document.createElement('span');
    trig.className = 'badge neutral';
    trig.textContent = run.trigger === 'schedule' ? '定时' : '手动';
    const meta = document.createElement('span');
    meta.className = 'rh-meta';
    meta.textContent = `${fmtDur(run.durationMs)} · ${run.okCount}✓ / ${run.failCount}✗ · ${(run.servers || []).length} 台机器`;
    row.append(badge, time, trig, meta);
    if ((run.status === 'fail' || run.status === 'aborted') && run.failStep) {
      const fail = document.createElement('span');
      fail.className = 'rh-fail';
      fail.textContent = '✗ 失败于 ' + run.failStep;
      fail.title = run.failStep;
      row.appendChild(fail);
    }
    row.title = '点击查看详情';
    row.addEventListener('click', () => showRunDetail(p, run.id));
    body.appendChild(row);
  });
}

async function showRunDetail(p, id) {
  const body = $('rh-body');
  body.innerHTML = '<div class="empty"><span class="spin" style="width:18px;height:18px"></span>加载中…</div>';
  let run;
  try {
    const r = await fetch('/api/runs/' + encodeURIComponent(id));
    const d = await r.json();
    if (!r.ok) throw new Error(d.error || '加载失败');
    run = d.run;
  } catch (e) {
    body.innerHTML = '<div class="empty">' + e.message + '</div>';
    return;
  }

  body.innerHTML = '';
  const tools = document.createElement('div');
  tools.className = 'form-actions';
  const btnBack = document.createElement('button');
  btnBack.type = 'button'; btnBack.className = 'btn sm';
  btnBack.innerHTML = iconSvg('arrow-left', 'ic-s') + '返回列表';
  btnBack.addEventListener('click', async () => {
    const r = await (await fetch('/api/runs?pipelineId=' + encodeURIComponent(p.id))).json();
    renderRunList(p, r.runs || []);
  });
  const spacer = document.createElement('span');
  spacer.style.flex = '1';
  const btnDel = document.createElement('button');
  btnDel.type = 'button'; btnDel.className = 'btn sm danger';
  btnDel.innerHTML = iconSvg('trash', 'ic-s') + '删除这条';
  btnDel.addEventListener('click', async () => {
    if (!confirm('确定删除这条运行记录吗？')) return;
    await fetch('/api/runs/' + encodeURIComponent(id), { method: 'DELETE' });
    const r = await (await fetch('/api/runs?pipelineId=' + encodeURIComponent(p.id))).json();
    renderRunList(p, r.runs || []);
  });
  const st = RH_STATUS[run.status] || ['未知', 'neutral'];
  const badge = document.createElement('span');
  badge.className = 'badge ' + st[1]; badge.textContent = st[0];
  tools.append(btnBack, spacer, badge, btnDel);
  body.appendChild(tools);

  const info = document.createElement('div');
  info.className = 'rh-meta';
  info.style.margin = '6px 0 2px';
  info.textContent = `开始 ${fmtTimeFull(run.startedAt)} · 耗时 ${fmtDur(run.durationMs)} · ${run.trigger === 'schedule' ? '定时触发' : '手动触发'}${run.env ? ` · 环境「${run.env}」` : ''} · 机器：${(run.servers || []).map((s) => s.name).join('、') || '（无）'}`;
  body.appendChild(info);
  if (run.note) {
    const note = document.createElement('div');
    note.className = 'rh-meta';
    note.style.margin = '2px 0 6px';
    note.textContent = '备注：' + run.note;
    body.appendChild(note);
  }

  if ((run.presets || []).length) {
    const box = document.createElement('div');
    box.className = 'rh-presets';
    const t = document.createElement('div');
    t.innerHTML = '<b>本次使用的执行前可修改预设</b>';
    box.appendChild(t);
    run.presets.forEach((ps) => {
      const line = document.createElement('div');
      const b = document.createElement('b');
      b.textContent = ps.step + '：';
      line.append(b, document.createTextNode(ps.value));
      box.appendChild(line);
    });
    body.appendChild(box);
  }

  // 按模块分框展示每台机器的步骤结果（与运行弹窗结构一致）
  const stageIdx = [...new Set((run.results || []).map((x) => x.stage))].sort((a, b) => a - b);
  stageIdx.forEach((si) => {
    const rows = (run.results || []).filter((x) => x.stage === si);
    const stName = (p && p.stages && p.stages[si] && p.stages[si].name) || `模块${si + 1}`;
    const blk = document.createElement('div');
    blk.className = 'pr-stage';
    const head = document.createElement('div');
    head.className = 'pr-stage-head';
    const nm = document.createElement('span');
    nm.className = 'st-name';
    nm.textContent = `模块${si + 1} · ${stName}`;
    const st = document.createElement('span');
    st.className = 'st-state';
    const hasFail = rows.some((x) => !x.ok);
    st.textContent = hasFail ? '✗ 失败' : '✓ 完成';
    st.style.color = hasFail ? 'var(--danger)' : 'var(--success)';
    head.append(nm, st);
    blk.appendChild(head);
    const tb = document.createElement('table');
    tb.className = 'rh-table';
    tb.innerHTML = '<tr><th>机器</th><th>步骤</th><th>执行内容</th><th>结果</th><th>说明</th><th>耗时</th><th>尝试</th></tr>';
    rows.forEach((x) => {
      const tr = document.createElement('tr');
      const td = (v, cls) => { const c = document.createElement('td'); if (cls) c.className = cls; c.textContent = v == null ? '' : String(v); return c; };
      const tdRes = document.createElement('td');
      tdRes.textContent = x.ok ? '✓' : '✗';
      tdRes.style.color = x.ok ? 'var(--success)' : 'var(--danger)';
      tr.append(
        td(x.serverName),
        td(`${x.stage + 1}.${x.step + 1} ${x.name}`),
        td(x.type === 'file' ? `写入 ${x.filePath}` : x.command, 'mono'),
        tdRes,
        td(x.reason),
        td(fmtDur(x.durationMs)),
        td(x.attempt > 1 ? `第 ${x.attempt} 次` : ''));
      tb.appendChild(tr);
    });
    blk.appendChild(tb);
    body.appendChild(blk);
  });

  // 输出尾部（每机）：应用流水线配置的高亮规则并统计命中次数
  const names = {};
  (run.servers || []).forEach((s) => { names[s.id] = s.name; });
  const hlFns = buildHlFns((p && p.highlights) || []);
  const entries = Object.entries(run.outputs || {});
  if (entries.length) {
    if (hlFns.length) {
      const stats = document.createElement('div');
      stats.className = 'pr-agg-tools';
      const label = document.createElement('span');
      label.className = 'al-sub';
      label.textContent = '高亮命中：';
      stats.appendChild(label);
      hlFns.forEach(({ pattern, re }) => {
        let n = 0;
        entries.forEach(([, tail]) => {
          const r = new RegExp(re.source, 'g');
          let m;
          const t = stripAnsiCodes(tail || '');
          while ((m = r.exec(t))) { n++; if (!m[0].length) r.lastIndex++; }
        });
        const c = document.createElement('span');
        c.className = 'hl-chip';
        c.textContent = `${pattern} ×${n}`;
        stats.appendChild(c);
      });
      body.appendChild(stats);
    }
    entries.forEach(([sid, tail]) => {
      const nm = document.createElement('div');
      nm.className = 'rh-srv-name'; nm.innerHTML = iconSvg('server', 'ic-s');
      nm.appendChild(document.createTextNode(names[sid] || sid));
      const pre = document.createElement('pre');
      pre.className = 'rh-out';
      // 颜色与结果高亮共存：先 ANSI 渲染，再在文本节点上叠加 <mark>
      //（此前配了高亮规则的流水线会直接去色，只剩 mark）
      const ar = createAnsiRenderer();
      const f1 = ar.push(tail || '（无输出）');
      const f2 = ar.flush();
      if (hlFns.length) pre.append(markHighlights(f1, hlFns), markHighlights(f2, hlFns));
      else pre.append(f1, f2);
      body.append(nm, pre);
    });
  }
}

/* 高亮工具（运行弹窗「集中展示」与历史详情共用） */
function stripAnsiCodes(s) { return String(s).replace(/\x1b\[[0-9;?]*[A-Za-z]/g, ''); }
function buildHlFns(highlights) {
  return (highlights || []).filter((h) => h && h.pattern).map((h) => {
    let re = null;
    try {
      re = h.regex ? new RegExp(h.pattern, 'g')
        : new RegExp(h.pattern.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'g');
    } catch (_) { re = null; }
    return re ? { pattern: h.pattern, re } : null;
  }).filter(Boolean);
}
$('rh-close').addEventListener('click', () => $('rh-modal-mask').classList.remove('open'));
$('rh-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('rh-modal-mask')) $('rh-modal-mask').classList.remove('open');
});

/* ================= 远程目录浏览器 ================= */
let fbState = null;
function openFileBrowser(serverId, serverName, onPick) {
  fbState = { serverId, onPick };
  $('fb-title').textContent = '选择远程文件 — ' + (serverName || serverId);
  $('fb-modal-mask').classList.add('open');
  fbLoad('/');
}
async function fbLoad(p) {
  if (!fbState) return;
  const list = $('fb-list');
  $('fb-msg').className = 'form-msg';
  $('fb-msg').textContent = '读取中…';
  $('fb-path').value = p;
  list.innerHTML = '';
  try {
    const r = await fetch('/api/fs?serverId=' + encodeURIComponent(fbState.serverId) + '&path=' + encodeURIComponent(p));
    const d = await r.json();
    if (!r.ok) {
      $('fb-msg').className = 'form-msg bad';
      $('fb-msg').textContent = d.error || '读取失败';
      return;
    }
    $('fb-msg').className = 'form-msg';
    $('fb-msg').textContent = '点击目录进入，点击文件名选用';
    fbState.dir = d.path;
    d.dirs.forEach((name) => {
      const item = document.createElement('div');
      item.className = 'fb-item';
      const ico = document.createElement('span');
      ico.innerHTML = iconSvg('folder', 'ic-s');
      ico.style.display = 'inline-flex';
      const nm = document.createElement('span');
      nm.textContent = name;
      item.append(ico, nm);
      item.addEventListener('click', () => fbLoad(d.path === '/' ? '/' + name : d.path + '/' + name));
      list.appendChild(item);
    });
    d.files.forEach((name) => {
      const item = document.createElement('div');
      item.className = 'fb-item';
      const ico = document.createElement('span');
      ico.innerHTML = iconSvg('file-text', 'ic-s');
      ico.style.display = 'inline-flex';
      const nm = document.createElement('span');
      nm.textContent = name;
      const sel = document.createElement('span');
      sel.className = 'fb-sel'; sel.textContent = '选用 →';
      item.append(ico, nm, sel);
      item.addEventListener('click', () => {
        const full = d.path === '/' ? '/' + name : d.path + '/' + name;
        if (fbState && fbState.onPick) fbState.onPick(full);
        fbState = null;
        $('fb-modal-mask').classList.remove('open');
      });
      list.appendChild(item);
    });
    if (!d.dirs.length && !d.files.length) {
      list.innerHTML = '<div class="empty" style="padding:24px 0"><span class="hint">（空目录）</span></div>';
    }
  } catch (e) {
    $('fb-msg').className = 'form-msg bad';
    $('fb-msg').textContent = e.message;
  }
}
$('fb-cancel').addEventListener('click', () => {
  fbState = null;
  $('fb-modal-mask').classList.remove('open');
});
$('fb-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('fb-modal-mask')) {
    fbState = null;
    $('fb-modal-mask').classList.remove('open');
  }
});
$('fb-up').addEventListener('click', () => {
  const p = $('fb-path').value.replace(/\/+$/, '');
  fbLoad(p.replace(/[^/]*$/, '') || '/');
});
$('fb-go').addEventListener('click', () => fbLoad($('fb-path').value.trim() || '/'));
$('fb-path').addEventListener('keydown', (e) => { if (e.key === 'Enter') fbLoad($('fb-path').value.trim() || '/'); });
// 新建文件：列表顶部出现内联输入行，输入文件名回车 → 以「当前目录/文件名」选用该路径
// （浏览器只负责选路径；文件在编辑器保存时经 SFTP 新建）
$('fb-new').addEventListener('click', () => {
  if (!fbState) return;
  document.querySelectorAll('.fb-newrow').forEach((el) => el.remove());
  const row = document.createElement('div');
  row.className = 'fb-item fb-newrow';
  const ico = document.createElement('span');
  ico.innerHTML = iconSvg('file-plus', 'ic-s');
  ico.style.display = 'inline-flex';
  const inp = document.createElement('input');
  inp.type = 'text';
  inp.className = 'input mono';
  inp.style.cssText = 'flex:1;height:26px;padding:2px 8px';
  inp.placeholder = '文件名（回车选用该路径，Esc 取消）';
  inp.spellcheck = false;
  row.append(ico, inp);
  const done = () => row.remove();
  const commit = () => {
    const name = inp.value.trim().replace(/^\/+/, '');
    if (!name || name.includes('/')) { inp.focus(); return; }
    const dir = (fbState.dir || $('fb-path').value.trim() || '/').replace(/\/+$/, '');
    const full = (dir || '') + '/' + name;
    const pick = fbState.onPick;
    fbState = null;
    $('fb-modal-mask').classList.remove('open');
    if (pick) pick(full);
  };
  inp.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    else if (e.key === 'Escape') { e.preventDefault(); done(); }
  });
  // 失焦稍候再移除（让同屏的 click 先触发完）
  inp.addEventListener('blur', () => setTimeout(() => { if (document.activeElement !== inp && row.isConnected) done(); }, 150));
  $('fb-list').prepend(row);
  inp.focus();
});

$('file-browse').addEventListener('click', () => {
  if (!fileEditServer) return;
  openFileBrowser(fileEditServer.id, fileEditServer.name, (picked) => {
    $('file-path').value = picked;
    $('file-content').focus(); // 新建文件时直接进入内容编写；已有文件也在此编辑
  });
});

/* ================= 多机文件对比 ================= */
function lineDiff(aText, bText) {
  const a = String(aText).split('\n');
  const b = String(bText).split('\n');
  if (a.length * b.length > 4e6) {
    return a.map((s) => ({ t: '-', s })).concat(b.map((s) => ({ t: '+', s })));
  }
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    }
  }
  const ops = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { ops.push({ t: '=', s: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) { ops.push({ t: '-', s: a[i] }); i++; }
    else { ops.push({ t: '+', s: b[j] }); j++; }
  }
  while (i < n) ops.push({ t: '-', s: a[i++] });
  while (j < m) ops.push({ t: '+', s: b[j++] });
  return ops;
}

/* 多机文件对比：机器选择走目标选择弹窗（与流水线一致），结果区渲染不变 */
let fcTarget = { groups: [], tags: [], serverIds: [], excludeIds: [] };
function openFileCompare() {
  if (!servers.length) { toast('还没有服务器，请先在「服务器管理」添加', 'bad'); return; }
  $('fc-result').innerHTML = '';
  updateFcPickBtn();
  $('fc-modal-mask').classList.add('open');
}
function updateFcPickBtn() {
  const btn = $('fc-pick');
  const list = targetServers(fcTarget);
  btn.innerHTML = iconSvg('server', 'ic-s') + '<span>' + (list.length
    ? `已选 ${list.length} 台：${list.map((s) => s.name).join('、')}`
    : '选择参与对比的机器…') + '</span>';
  btn.title = list.length ? '' : '点击打开目标选择弹窗';
}
$('fc-pick').addEventListener('click', () => {
  openTargetPicker(fcTarget, '多机文件对比', updateFcPickBtn);
});
$('btn-compare').addEventListener('click', openFileCompare);
$('fc-close').addEventListener('click', () => $('fc-modal-mask').classList.remove('open'));
$('fc-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('fc-modal-mask')) $('fc-modal-mask').classList.remove('open');
});
$('fc-browse').addEventListener('click', () => {
  const first = targetServers(fcTarget)[0];
  if (!first) { alert('请先选择机器，才能浏览其文件系统'); return; }
  openFileBrowser(first.id, first.name, (picked) => { $('fc-path').value = picked; });
});
$('fc-run').addEventListener('click', async () => {
  const ids = targetServers(fcTarget).map((s) => s.id);
  const path = $('fc-path').value.trim();
  const box = $('fc-result');
  if (ids.length < 2) { box.innerHTML = '<div class="form-msg bad" style="padding:2px 0">至少选择两台机器才有对比意义</div>'; return; }
  if (!path) { box.innerHTML = '<div class="form-msg bad" style="padding:2px 0">请填写文件绝对路径</div>'; return; }
  box.innerHTML = '<div class="empty" style="padding:14px 0">读取中…</div>';
  let d;
  try {
    const r = await fetch('/api/file/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverIds: ids, path }),
    });
    d = await r.json();
    if (!r.ok) { box.innerHTML = `<div class="form-msg bad" style="padding:2px 0">${d.error || '读取失败'}</div>`; return; }
  } catch (e) {
    box.innerHTML = `<div class="form-msg bad" style="padding:2px 0">${e.message}</div>`;
    return;
  }
  renderCompareResult(d, ids);
});

/* ================= 其他工具页入口 ================= */
(function bindToolCards() {
  const bind = (id, fn) => {
    const el = $(id);
    if (!el) return;
    el.addEventListener('click', fn);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  };
  bind('tool-file-compare', () => openFileCompare());
  bind('tool-sql-compare', () => openSqlCompare());
})();

/* ================= SQL 结果对比 ================= */
/* 机器选择走目标选择弹窗（单机模式，与流水线一致但只选一台） */
let sqlTargetA = { groups: [], tags: [], serverIds: [], excludeIds: [] };
let sqlTargetB = { groups: [], tags: [], serverIds: [], excludeIds: [] };
function sqlSideName(t) {
  const s = targetServers(t)[0];
  return s ? s.name : '';
}
function updateSqlPickBtns() {
  const upd = (btnId, t, label) => {
    const btn = $(btnId);
    const name = sqlSideName(t);
    btn.innerHTML = iconSvg('server', 'ic-s') + '<span>' + (name || `选择${label}侧机器…`) + '</span>';
  };
  upd('sql-pick-a', sqlTargetA, 'A');
  upd('sql-pick-b', sqlTargetB, 'B');
}
function openSqlCompare() {
  if (!servers.length) { toast('还没有服务器，请先在「服务器管理」添加', 'bad'); return; }
  $('sql-result').innerHTML = '';
  $('sql-msg').textContent = '';
  updateSqlPickBtns();
  $('sql-modal-mask').classList.add('open');
}
$('sql-pick-a').addEventListener('click', () => openTargetPicker(sqlTargetA, 'SQL 对比 · A 侧', updateSqlPickBtns, { single: true }));
$('sql-pick-b').addEventListener('click', () => openTargetPicker(sqlTargetB, 'SQL 对比 · B 侧', updateSqlPickBtns, { single: true }));
$('sql-close').addEventListener('click', () => $('sql-modal-mask').classList.remove('open'));
$('sql-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('sql-modal-mask')) $('sql-modal-mask').classList.remove('open');
});
$('sql-copy-cmd').addEventListener('click', () => { $('sql-cmd-b').value = $('sql-cmd-a').value; });
$('sql-run').addEventListener('click', async () => {
  const a = targetServers(sqlTargetA)[0];
  const b = targetServers(sqlTargetB)[0];
  const ca = $('sql-cmd-a').value.trim();
  const cb = $('sql-cmd-b').value.trim();
  const box = $('sql-result');
  if (!a || !b) { box.innerHTML = '<div class="form-msg bad" style="padding:2px 0">请为两侧各选择一台机器</div>'; return; }
  if (a.id === b.id) { box.innerHTML = '<div class="form-msg bad" style="padding:2px 0">请选择两台不同的机器进行对比</div>'; return; }
  if (!ca || !cb) { box.innerHTML = '<div class="form-msg bad" style="padding:2px 0">两侧命令均不能为空</div>'; return; }
  box.innerHTML = '<div class="empty" style="padding:14px 0">执行中…（每侧最长等待 60 秒）</div>';
  let d;
  try {
    const r = await fetch('/api/sql/compare', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pairs: [{ serverId: a.id, command: ca }, { serverId: b.id, command: cb }] }),
    });
    d = await r.json();
    if (!r.ok) { box.innerHTML = `<div class="form-msg bad" style="padding:2px 0">${d.error || '执行失败'}</div>`; return; }
  } catch (e) {
    box.innerHTML = `<div class="form-msg bad" style="padding:2px 0">${e.message}</div>`;
    return;
  }
  renderSqlResult(d);
});
// mysql -e 默认输出为制表符分隔：识别为表格则按表格行对比，否则回退纯文本 diff
function sqlParseRows(x) {
  const lines = String(x.out || '').replace(/\n+$/, '').split('\n').filter((l) => l !== '');
  return lines.map((l) => l.split('\t'));
}
function sqlIsTabular(rows) {
  if (!rows.length) return false;
  const n = rows[0].length;
  return n > 1 && rows.every((r) => r.length === n);
}
function renderSqlResult(d) {
  const box = $('sql-result');
  box.innerHTML = '';
  const sides = [d.a, d.b];
  const same = !sides[0].error && !sides[1].error && String(sides[0].out || '') === String(sides[1].out || '');
  const aRows = sqlParseRows(sides[0]);
  const bRows = sqlParseRows(sides[1]);
  const tabular = !sides[0].error && !sides[1].error && sqlIsTabular(aRows) && sqlIsTabular(bRows);
  const sum = document.createElement('div');
  sum.className = 'fc-sum';
  sum.innerHTML = same
    ? '<b style="color:var(--success)">✓ 两侧输出完全一致</b>'
    : `<b style="color:var(--danger)">✗ 两侧输出存在差异</b>（红 = A 独有，绿 = B 独有${tabular ? '，按表格行对比' : ''}）`;
  box.appendChild(sum);
  if (tabular) {
    renderSqlTables(box, sides, aRows, bRows);
  } else {
    renderSqlTextDiff(box, sides);
  }
  sides.forEach((x) => {
    if (x.error) {
      const row = document.createElement('div');
      row.className = 'al-sub';
      row.style.cssText = 'margin-top:8px;color:var(--danger)';
      row.textContent = `✗ ${x.serverName}：${x.error}`;
      box.appendChild(row);
    }
  });
}
const sqlSideHead = (x, label) => {
  const head = document.createElement('div');
  head.className = 'sql-side-head';
  const b = document.createElement('span');
  b.className = 'badge neutral'; b.textContent = label;
  const nm = document.createElement('span');
  nm.style.fontWeight = '600';
  nm.textContent = x.serverName;
  const meta = document.createElement('span');
  meta.className = 'al-sub';
  meta.textContent = `${x.error ? '执行失败' : 'exit ' + (x.exit == null ? '—' : x.exit)} · ${fmtDur(x.durationMs)}`;
  head.append(b, nm, meta);
  return head;
};
// 表格对比：以整行为单位做 LCS，A 独有行标红、B 独有行标绿，首行作为表头
function renderSqlTables(box, sides, aRows, bRows) {
  const grid = document.createElement('div');
  grid.className = 'sql-diff';
  const ops = lineDiff(aRows.map((r) => r.join('\x01')).join('\n'), bRows.map((r) => r.join('\x01')).join('\n'));
  const mkTable = (rows, mark, label) => {
    const wrap = document.createElement('div');
    wrap.style.minWidth = '0';
    wrap.appendChild(sqlSideHead(sides[mark === '-' ? 0 : 1], label));
    const tbl = document.createElement('table');
    tbl.className = 'sql-tbl';
    const keep = ops.filter((op) => op.t === '=' || op.t === mark).map((op) => ({ txt: op.s, diff: op.t !== '=' }));
    keep.forEach((row, ri) => {
      const tr = document.createElement('tr');
      if (row.diff) tr.className = mark === '-' ? 'row-del' : 'row-add';
      row.txt.split('\x01').forEach((cell, ci) => {
        const cel = document.createElement(ri === 0 ? 'th' : 'td');
        cel.textContent = cell;
        tr.appendChild(cel);
      });
      tbl.appendChild(tr);
    });
    const scroll = document.createElement('div');
    scroll.style.overflow = 'auto';
    scroll.style.maxHeight = '46vh';
    scroll.appendChild(tbl);
    wrap.appendChild(scroll);
    return wrap;
  };
  grid.append(mkTable(aRows, '-', 'A'), mkTable(bRows, '+', 'B'));
  box.appendChild(grid);
}
// 纯文本对比（非表格输出时）
function renderSqlTextDiff(box, sides) {
  const grid = document.createElement('div');
  grid.className = 'sql-diff';
  const ops = lineDiff(String(sides[0].error || sides[0].out || ''), String(sides[1].error || sides[1].out || ''));
  const mkSide = (x, mark, label) => {
    const wrap = document.createElement('div');
    wrap.appendChild(sqlSideHead(x, label));
    const pre = document.createElement('pre');
    let runSame = [];
    const emitSame = () => {
      if (!runSame.length) return;
      if (runSame.length > 6) {
        const s = document.createElement('span');
        s.className = 'df-same';
        s.textContent = `⋯ ${runSame.length} 行一致`;
        pre.appendChild(s);
      } else {
        runSame.forEach((txt) => {
          const s = document.createElement('span');
          s.textContent = '  ' + txt + '\n';
          pre.appendChild(s);
        });
      }
      runSame = [];
    };
    ops.forEach((op) => {
      if (op.t === '=') { runSame.push(op.s); return; }
      if (op.t !== mark) return;
      emitSame();
      const s = document.createElement('span');
      s.className = 'df-line ' + (mark === '-' ? 'dl-del' : 'dl-add');
      s.textContent = (mark === '-' ? '- ' : '+ ') + op.s + '\n';
      pre.appendChild(s);
    });
    emitSame();
    wrap.appendChild(pre);
    return wrap;
  };
  grid.append(mkSide(sides[0], '-', 'A'), mkSide(sides[1], '+', 'B'));
  box.appendChild(grid);
}

/* ================= 操作记录 ================= */
const OPS_TYPE_BADGE = {
  'command': ['命令', 'info'],
  'pipeline-run': ['流水线', 'accent'],
  'pipeline-save': ['流水线', 'neutral'],
  'pipeline-del': ['流水线', 'danger'],
  'file-edit': ['文件', 'info'],
  'file-compare': ['对比', 'neutral'],
  'sql-compare': ['对比', 'neutral'],
  'server-add': ['配置', 'success'],
  'server-edit': ['配置', 'neutral'],
  'server-del': ['配置', 'danger'],
  'import': ['配置', 'warning'],
  'rule-run': ['巡检', 'info'],
};
const OPS_TYPE_GROUP = {
  'command': 'command',
  'pipeline-run': 'pipeline', 'pipeline-save': 'pipeline', 'pipeline-del': 'pipeline',
  'file-edit': 'file',
  'file-compare': 'compare', 'sql-compare': 'compare',
  'server-add': 'config', 'server-edit': 'config', 'server-del': 'config', 'import': 'config',
  'rule-run': 'command',
};
let opsFilterType = '';
let opsSearchQ = '';
let opsAll = [];
async function openOpsLog() {
  let loadErr = '';
  try {
    const r = await fetch('/api/opslog');
    if (!r.ok) loadErr = '操作记录接口不可用（HTTP ' + r.status + '）——请确认后端已升级并重启';
    else opsAll = (await r.json()).ops || [];
  } catch (e) {
    opsAll = [];
    loadErr = '操作记录加载失败：' + e.message;
  }
  opsFilterType = '';
  opsSearchQ = '';
  $('ops-search').value = '';
  $('ops-type-seg').querySelectorAll('button').forEach((b) => b.classList.toggle('on', !b.dataset.t));
  renderOpsList();
  if (loadErr) {
    const row = document.createElement('div');
    row.className = 'form-msg bad';
    row.style.padding = '4px 2px';
    row.textContent = loadErr;
    $('ops-list').prepend(row);
  }
  $('ops-modal-mask').classList.add('open');
}
function renderOpsList() {
  const box = $('ops-list');
  box.innerHTML = '';
  const q = opsSearchQ.toLowerCase();
  const list = opsAll.filter((o) =>
    (!opsFilterType || OPS_TYPE_GROUP[o.type] === opsFilterType) &&
    (!q || (o.target + ' ' + o.detail).toLowerCase().includes(q)));
  if (!list.length) {
    box.innerHTML = '<div class="empty" style="padding:18px 0">没有匹配的操作记录</div>';
    return;
  }
  list.slice(0, 200).forEach((o) => {
    const row = document.createElement('div');
    row.className = 'ops-row';
    const time = document.createElement('span');
    time.className = 'ops-time';
    time.textContent = fmtTimeFull(o.at);
    time.title = relTime(o.at);
    const badge = OPS_TYPE_BADGE[o.type] || ['其他', 'neutral'];
    const b = document.createElement('span');
    b.className = 'badge ' + badge[1];
    b.textContent = badge[0];
    const tgt = document.createElement('span');
    tgt.className = 'ops-target';
    tgt.textContent = o.target || '—';
    tgt.title = o.target || '';
    const det = document.createElement('span');
    det.className = 'ops-detail' + (o.type === 'command' || o.type === 'file-edit' ? ' mono' : '');
    det.textContent = o.detail || '';
    det.title = o.detail || '';
    row.append(time, b, tgt, det);
    if (o.source && o.source !== 'manual') {
      const s = document.createElement('span');
      s.className = 'ops-src';
      s.textContent = o.source === 'batch' ? '批量' : o.source === 'schedule' ? '定时' : o.source;
      row.appendChild(s);
    }
    box.appendChild(row);
  });
  if (list.length > 200) {
    const more = document.createElement('div');
    more.className = 'al-sub';
    more.style.padding = '8px 4px';
    more.textContent = `仅展示最近 200 条（共 ${list.length} 条）`;
    box.appendChild(more);
  }
}
$('ops-close').addEventListener('click', () => $('ops-modal-mask').classList.remove('open'));
$('ops-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('ops-modal-mask')) $('ops-modal-mask').classList.remove('open');
});
$('ops-type-seg').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  opsFilterType = b.dataset.t || '';
  $('ops-type-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
  renderOpsList();
});
$('ops-search').addEventListener('input', (e) => {
  opsSearchQ = e.target.value.trim();
  renderOpsList();
});
$('ops-clear').addEventListener('click', async () => {
  if (!confirm('确定清空全部操作记录吗？此操作不可恢复。')) return;
  try {
    await fetch('/api/opslog', { method: 'DELETE' });
    opsAll = [];
    renderOpsList();
    toast('操作记录已清空', 'ok');
  } catch (e) { toast('清空失败: ' + e.message, 'bad'); }
});

/* ================= 批量操作（命令 / 文件） ================= */
let bcAbort = null; // 批量命令的全局停止
function openBatchCommand(sel) {
  if (!sel || !sel.length) return;
  $('bc-targets').textContent = `目标：${sel.map((s) => s.name).join('、')}（共 ${sel.length} 台，并发上限 5）`;
  $('bc-cmd').value = '';
  $('bc-result').innerHTML = '';
  $('bc-msg').textContent = '';
  $('bc-stop').style.display = 'none';
  $('bc-run').disabled = false;
  $('bc-modal-mask').classList.add('open');
  $('bc-cmd').focus();
  $('bc-run').onclick = () => runBatchCommand(sel);
}
$('bc-close').addEventListener('click', () => {
  if (bcAbort) bcAbort.abort();
  $('bc-modal-mask').classList.remove('open');
});
$('bc-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('bc-modal-mask')) {
    if (bcAbort) bcAbort.abort();
    $('bc-modal-mask').classList.remove('open');
  }
});
async function runBatchCommand(sel) {
  const cmd = $('bc-cmd').value.trim();
  const box = $('bc-result');
  if (!cmd) { $('bc-msg').className = 'form-msg bad'; $('bc-msg').textContent = '命令不能为空'; return; }
  $('bc-msg').textContent = '';
  $('bc-run').disabled = true;
  $('bc-stop').style.display = '';
  box.innerHTML = '';
  bcAbort = new AbortController();
  const signal = bcAbort.signal;
  const blocks = new Map();
  sel.forEach((s) => {
    const blk = document.createElement('div');
    blk.className = 'pr-stage';
    const head = document.createElement('div');
    head.className = 'pr-stage-head';
    const nm = document.createElement('span');
    nm.className = 'st-name';
    nm.textContent = s.name;
    const st = document.createElement('span');
    st.className = 'st-state';
    st.textContent = '排队中…';
    st.style.color = 'var(--text-3)';
    head.append(nm, st);
    const pre = document.createElement('pre');
    pre.className = 'pr-out';
    pre.textContent = '';
    blk.append(head, pre);
    box.appendChild(blk);
    blocks.set(s.id, { st, pre });
  });
  // 并发上限 5 的执行队列
  let done = 0;
  const runOne = async (s) => {
    const b = blocks.get(s.id);
    b.st.textContent = '执行中…';
    b.st.style.color = 'var(--info)';
    try {
      const resp = await fetch('/api/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: s.id, command: cmd, source: 'batch' }),
        signal,
      });
      if (!resp.ok) {
        const d = await resp.json().catch(() => ({}));
        b.st.textContent = '✗ 失败';
        b.st.style.color = 'var(--danger)';
        b.pre.textContent += (d.error || '执行失败') + '\n';
        return;
      }
      const reader = resp.body.getReader();
      const dec = new TextDecoder();
      let exitShown = false;
      while (true) {
        const { done: rd, value } = await reader.read();
        if (rd) break;
        dec.decode(value, { stream: true }).split('\n').forEach((line) => {
          if (!line) return;
          let ev;
          try { ev = JSON.parse(line); } catch (_) { return; }
          if (ev.type === 'stdout' || ev.type === 'stderr') b.pre.textContent += ev.data;
          else if (ev.type === 'exit') {
            exitShown = true;
            const okExit = ev.code === 0;
            b.st.textContent = okExit ? '✓ 完成' : `✗ exit ${ev.code}`;
            b.st.style.color = okExit ? 'var(--success)' : 'var(--danger)';
          } else if (ev.type === 'error') {
            b.st.textContent = '✗ 失败';
            b.st.style.color = 'var(--danger)';
            b.pre.textContent += ev.message + '\n';
          } else if (ev.type === 'timeout') {
            b.st.textContent = '✗ 超时';
            b.st.style.color = 'var(--danger)';
          }
        });
        b.pre.scrollTop = b.pre.scrollHeight;
      }
      if (!exitShown && !signal.aborted) {
        b.st.textContent = '已结束';
        b.st.style.color = 'var(--text-3)';
      }
    } catch (e) {
      if (signal.aborted) {
        b.st.textContent = '已停止';
        b.st.style.color = 'var(--warning)';
      } else {
        b.st.textContent = '✗ 失败';
        b.st.style.color = 'var(--danger)';
        b.pre.textContent += e.message + '\n';
      }
    } finally {
      done++;
      if (done >= sel.length) {
        $('bc-run').disabled = false;
        $('bc-stop').style.display = 'none';
        bcAbort = null;
        renderOpsMaybe();
      }
    }
  };
  const queue = sel.slice();
  const workers = Array.from({ length: Math.min(5, queue.length) }, async () => {
    while (queue.length && !signal.aborted) await runOne(queue.shift());
  });
  await Promise.all(workers);
}
$('bc-stop').addEventListener('click', () => { if (bcAbort) bcAbort.abort(); });
function renderOpsMaybe() { /* 批量结束后如操作记录弹窗开着则刷新 */ if ($('ops-modal-mask').classList.contains('open')) openOpsLog(); }

function openBatchFile(sel) {
  if (!sel || !sel.length) return;
  $('bf-targets').textContent = `目标：${sel.map((s) => s.name).join('、')}（共 ${sel.length} 台）`;
  $('bf-path').value = '';
  $('bf-content').value = '';
  $('bf-result').innerHTML = '';
  $('bf-msg').textContent = '';
  $('bf-run').disabled = false;
  $('bf-modal-mask').classList.add('open');
  $('bf-path').focus();
  $('bf-run').onclick = async () => {
    const p = $('bf-path').value.trim();
    const content = $('bf-content').value;
    const box = $('bf-result');
    if (!p.startsWith('/')) { $('bf-msg').className = 'form-msg bad'; $('bf-msg').textContent = '路径需以 / 开头'; return; }
    if (!content) { $('bf-msg').className = 'form-msg bad'; $('bf-msg').textContent = '内容不能为空'; return; }
    $('bf-msg').textContent = '';
    $('bf-run').disabled = true;
    box.innerHTML = '';
    let okN = 0;
    for (const s of sel) {
      const row = document.createElement('div');
      row.className = 'ops-row';
      row.append(document.createTextNode(s.name + ' — '));
      box.appendChild(row);
      try {
        const r = await fetch('/api/file', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ serverId: s.id, path: p, content, source: 'batch' }),
        });
        const d = await r.json().catch(() => ({}));
        if (r.ok) {
          okN++;
          row.append(Object.assign(document.createTextNode(`✓ 已写入（${d.size} 字节${d.created ? '，新建' : ''}）`)));
          row.style.color = 'var(--success)';
        } else {
          row.append(document.createTextNode('✗ ' + (d.error || '写入失败')));
          row.style.color = 'var(--danger)';
        }
      } catch (e) {
        row.append(document.createTextNode('✗ ' + e.message));
        row.style.color = 'var(--danger)';
      }
    }
    $('bf-run').disabled = false;
    $('bf-msg').className = 'form-msg ' + (okN === sel.length ? 'ok' : 'bad');
    $('bf-msg').textContent = `完成：${okN}/${sel.length} 台写入成功`;
  };
}
$('bf-close').addEventListener('click', () => $('bf-modal-mask').classList.remove('open'));
$('bf-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('bf-modal-mask')) $('bf-modal-mask').classList.remove('open');
});

function renderCompareResult(d, ids) {
  const box = $('fc-result');
  box.innerHTML = '';
  const ordered = ids.map((id) => (d.files || []).find((f) => f.serverId === id)).filter(Boolean);
  const okFiles = ordered.filter((f) => f.content != null);
  const errFiles = ordered.filter((f) => f.error);

  if (!okFiles.length) {
    box.innerHTML = '<div class="empty">没有一台机器能读取该文件（见下方错误）</div>';
  } else {
    const groups = new Map();
    okFiles.forEach((f) => {
      if (!groups.has(f.content)) groups.set(f.content, []);
      groups.get(f.content).push(f);
    });
    let baseline = null;
    let baseGroup = [];
    groups.forEach((list) => {
      if (!baseline || list.length > baseGroup.length) { baseline = list[0].content; baseGroup = list; }
    });

    const sum = document.createElement('div');
    sum.className = 'fc-sum';
    if (baseGroup.length === okFiles.length) {
      sum.innerHTML = `<b>✓ 全部一致</b>（${okFiles.length} 台：${okFiles.map((f) => f.serverName).join('、')}）`;
    } else {
      sum.innerHTML = `基准 = 内容相同的多数派（<b>${baseGroup.length}</b>/${okFiles.length} 台：${baseGroup.map((f) => f.serverName).join('、')}），与基准不一致的 <b style="color:var(--danger)">${okFiles.length - baseGroup.length}</b> 台：`;
    }
    box.appendChild(sum);

    okFiles.forEach((f) => {
      if (f.content === baseline) return;
      const det = document.createElement('details');
      det.open = true;
      det.style.marginTop = '8px';
      const head = document.createElement('summary');
      head.style.cssText = 'cursor:pointer;font-weight:600;font-size:12.5px;padding:4px 0';
      head.textContent = `✗ ${f.serverName}（与基准不一致）`;
      det.appendChild(head);
      const df = document.createElement('div');
      df.className = 'df-box';
      const ops = lineDiff(baseline, f.content);
      let runLines = [];
      const emitSame = () => {
        if (!runLines.length) return;
        if (runLines.length > 4) {
          const s = document.createElement('span');
          s.className = 'df-same';
          s.textContent = `⋯ ${runLines.length} 行一致`;
          df.appendChild(s);
        } else {
          runLines.forEach((txt) => {
            const s = document.createElement('span');
            s.className = 'df-line';
            s.style.color = 'var(--text-3)';
            s.textContent = '  ' + txt;
            df.appendChild(s);
          });
        }
        runLines = [];
      };
      ops.forEach((op) => {
        if (op.t === '=') { runLines.push(op.s); return; }
        emitSame();
        const s = document.createElement('span');
        s.className = 'df-line ' + (op.t === '-' ? 'df-del' : 'df-add');
        s.textContent = (op.t === '-' ? '- ' : '+ ') + op.s;
        df.appendChild(s);
      });
      emitSame();
      det.appendChild(df);
      box.appendChild(det);
    });
  }

  errFiles.forEach((f) => {
    const row = document.createElement('div');
    row.className = 'al-sub';
    row.style.cssText = 'margin-top:8px;color:var(--danger)';
    row.textContent = `✗ ${f.serverName}：${f.error}`;
    box.appendChild(row);
  });
}

/* ================= 备份 / 恢复 ================= */
$('btn-backup').addEventListener('click', () => {
  const msg = $('bk-msg');
  msg.className = 'form-msg'; msg.textContent = '';
  $('bk-modal-mask').classList.add('open');
});
$('bk-close').addEventListener('click', () => $('bk-modal-mask').classList.remove('open'));
$('bk-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('bk-modal-mask')) $('bk-modal-mask').classList.remove('open');
});
$('bk-export').addEventListener('click', async () => {
  const include = $('bk-include-servers').checked ? '1' : '0';
  try {
    const r = await fetch('/api/backup/export?includeServers=' + include);
    if (!r.ok) {
      const d = await r.json().catch(() => ({}));
      const msg = $('bk-msg');
      msg.className = 'form-msg bad'; msg.textContent = d.error || '导出失败';
      return;
    }
    const blob = await r.blob();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'koala-backup-' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.json';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    const msg = $('bk-msg');
    msg.className = 'form-msg ok'; msg.textContent = '已导出';
  } catch (e) {
    const msg = $('bk-msg');
    msg.className = 'form-msg bad'; msg.textContent = e.message;
  }
});
$('bk-import').addEventListener('click', async () => {
  const msg = $('bk-msg');
  const f = $('bk-file').files[0];
  if (!f) { msg.className = 'form-msg bad'; msg.textContent = '请先选择备份 JSON 文件'; return; }
  let data;
  try { data = JSON.parse(await f.text()); } catch (e) {
    msg.className = 'form-msg bad'; msg.textContent = '文件不是合法 JSON: ' + e.message;
    return;
  }
  msg.className = 'form-msg'; msg.textContent = '导入中…';
  try {
    const r = await fetch('/api/backup/import', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ data }),
    });
    const d = await r.json();
    if (!r.ok) { msg.className = 'form-msg bad'; msg.textContent = d.error || '导入失败'; return; }
    msg.className = 'form-msg ok';
    msg.textContent = `${d.message}：流水线 +${d.pipelines.added} 改 ${d.pipelines.updated} 跳 ${d.pipelines.skipped}` +
      `；命令 +${d.commands.added} 改 ${d.commands.updated}` +
      (d.configApplied ? '；配置已套用（端口等监听设置重启后生效）' : '') +
      (d.servers.added || d.servers.failed ? `；服务器 +${d.servers.added} 失败 ${d.servers.failed}` : '');
    await loadPipes();
  } catch (e) {
    msg.className = 'form-msg bad'; msg.textContent = e.message;
  }
});

/* ================= 告警中心 ================= */
const RULE_COND_TEXT = {
  any: '执行完成即正常',
  exit0: 'exit 0 即正常',
  contains: '输出包含即正常',
  equals: '输出等于即正常',
};
// 本地时区格式化（后端存 UTC ISO，直接截取会差几个小时）
const fmtTime = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return String(iso).replace('T', ' ').slice(5, 19);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
};
function fmtTimeFull(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  if (isNaN(d)) return String(iso).replace('T', ' ').slice(0, 19);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
}
let alEvFilter = 'open';
let alAlerts = { rules: [], events: [], pipes: [] };

async function refreshAlertBadge() {
  try {
    const d = await (await fetch('/api/alerts/unacked-count')).json();
    const b = $('nav-alert-badge');
    if (!b) return;
    b.textContent = d.count > 99 ? '99+' : String(d.count);
    b.style.display = d.count > 0 ? '' : 'none';
  } catch (_) { /* 轮询失败忽略 */ }
}

// 事件过滤 chips
$('al-ev-seg').querySelectorAll('button').forEach((b) => {
  b.addEventListener('click', () => {
    alEvFilter = b.dataset.f;
    $('al-ev-seg').querySelectorAll('button').forEach((x) => x.classList.toggle('on', x === b));
    renderAlertEvents();
  });
});
$('btn-clear-events').addEventListener('click', async () => {
  if (!confirm('确定清空全部告警事件吗？此操作不可恢复')) return;
  await fetch('/api/alerts/events', { method: 'DELETE' });
  renderAlertCenter();
});

// 告警中心 tabs
$('al-tabs').querySelectorAll('.tab').forEach((t) => {
  t.addEventListener('click', () => {
    $('al-tabs').querySelectorAll('.tab').forEach((x) => x.classList.toggle('active', x === t));
    const id = t.dataset.tab;
    ['events', 'rules', 'pipes'].forEach((k) => {
      $('al-pane-' + k).style.display = k === id ? '' : 'none';
    });
  });
});

async function renderAlertCenter() {
  refreshAlertBadge();
  let rules = [], events = [], pipes = [];
  try {
    [rules, events, pipes] = await Promise.all([
      fetch('/api/alerts/rules').then((r) => r.json()).then((d) => d.rules || []),
      fetch('/api/alerts/events').then((r) => r.json()).then((d) => d.events || []),
      fetch('/api/pipelines').then((r) => r.json()).then((d) => d.pipelines || []),
    ]);
  } catch (e) {
    $('alert-rules').innerHTML = `<div class="empty">加载失败: ${e.message}</div>`;
    return;
  }
  alAlerts = { rules, events, pipes };
  $('al-cnt-events').textContent = events.filter((e) => e.status === 'open').length;
  $('al-cnt-events').classList.toggle('hot', events.some((e) => e.status === 'open'));
  $('al-cnt-rules').textContent = rules.length;
  $('al-cnt-pipes').textContent = pipes.length;
  renderAlertRules(rules);
  renderAlertPipes(pipes);
  renderAlertEvents(events);
}

function renderAlertRules(rules) {
  const rbox = $('alert-rules');
  rbox.innerHTML = '';
  if (!rules.length) {
    rbox.innerHTML = `<div class="empty">${iconSvg('zap', 'ic-l')}还没有巡检规则<span class="hint">点右上「新建规则」，定义目标机器 × 检查命令 × 正常条件</span></div>`;
    return;
  }
  rules.forEach((r) => {
    const row = document.createElement('div');
    row.className = 'al-rule';
    const name = document.createElement('span');
    name.className = 'name'; name.textContent = r.name;
    if (r.enabled === false) {
      const off = document.createElement('span');
      off.className = 'badge neutral'; off.style.marginLeft = '8px'; off.textContent = '已停用';
      name.append(off);
    }
    const cmd = document.createElement('span');
    cmd.className = 'al-cmd'; cmd.textContent = r.command; cmd.title = r.command;
    const sub = document.createElement('span');
    sub.className = 'al-sub';
    sub.textContent = `@${targetShort(r.target)} · ${RULE_COND_TEXT[(r.condition || {}).type] || ''}${(r.condition || {}).value ? `「${r.condition.value}」` : ''} · ${r.schedule ? cronHuman(r.schedule) : '未定时'} · 上次 ${r.lastRunAt ? fmtTime(r.lastRunAt) : '未检查'}`;
    const btnRun = document.createElement('button');
    btnRun.className = 'btn sm';
    btnRun.innerHTML = iconSvg('play', 'ic-s') + '运行';
    btnRun.title = '立即检查一次（无需等定时）';
    btnRun.addEventListener('click', async () => {
      btnRun.disabled = true;
      btnRun.innerHTML = '<span class="spin" style="width:12px;height:12px"></span>检查中';
      try {
        const resp = await fetch('/api/alerts/rules/' + encodeURIComponent(r.id) + '/run', { method: 'POST' });
        // 老进程没有该接口时返回 HTML 404，json() 会炸——给出可操作的提示
        const d = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          toast(d.error || `执行失败（HTTP ${resp.status}${resp.status === 404 ? '；接口不存在，请重启后端服务使新版本生效' : ''}）`, 'bad');
          renderAlertRules(alAlerts.rules);
          return;
        }
        toast(d.failures && d.failures.length
          ? `检查完成：${d.failures.length} 台异常，已产生告警事件`
          : `检查完成：${d.targets} 台全部正常`, d.failures && d.failures.length ? 'bad' : 'ok');
        renderAlertCenter();
      } catch (e) {
        toast('执行失败: ' + e.message, 'bad');
        renderAlertRules(alAlerts.rules);
      }
    });
    const btnToggle = document.createElement('button');
    btnToggle.className = 'btn sm';
    btnToggle.textContent = r.enabled === false ? '启用' : '停用';
    btnToggle.addEventListener('click', async () => {
      await fetch('/api/alerts/rules/' + encodeURIComponent(r.id), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(Object.assign({}, r, { enabled: r.enabled === false })),
      });
      renderAlertCenter();
    });
    const btnEdit = document.createElement('button');
    btnEdit.className = 'btn sm'; btnEdit.textContent = '编辑';
    btnEdit.addEventListener('click', () => openAlertRuleModal(r));
    const btnDel = document.createElement('button');
    btnDel.className = 'btn sm danger'; btnDel.textContent = '删除';
    btnDel.addEventListener('click', async () => {
      if (!confirm(`确定删除告警规则「${r.name}」吗？（不影响已产生的事件）`)) return;
      await fetch('/api/alerts/rules/' + encodeURIComponent(r.id), { method: 'DELETE' });
      renderAlertCenter();
    });
    row.append(name, cmd, sub, btnRun, btnToggle, btnEdit, btnDel);
    rbox.appendChild(row);
  });
}

function renderAlertPipes(pipes) {
  const pbox = $('alert-pipes');
  pbox.innerHTML = '';
  if (!pipes.length) {
    pbox.innerHTML = '<div class="empty" style="padding:24px 0"><span class="hint">还没有流水线</span></div>';
    return;
  }
  pipes.forEach((p) => {
    const row = document.createElement('div');
    row.className = 'al-pipe-row';
    const name = document.createElement('span');
    name.className = 'nm';
    name.innerHTML = iconSvg('workflow', 'ic-s');
    name.appendChild(document.createTextNode(p.name));
    const cron = document.createElement('span');
    cron.className = 'al-sub mono';
    cron.textContent = p.schedule ? cronHuman(p.schedule) : '手动';
    const sub = document.createElement('span');
    sub.className = 'al-sub';
    sub.textContent = '与编辑器「失败时产生告警事件」为同一设置';
    const sw = document.createElement('label');
    sw.className = 'switch';
    sw.title = p.alertOnFail ? '已开启：失败即产生告警事件' : '已关闭';
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.checked = !!p.alertOnFail;
    const tr = document.createElement('span');
    tr.className = 'tr';
    sw.append(cb, tr);
    cb.addEventListener('change', async () => {
      // 专用小端点只翻转这一个字段，避免把页面加载时的旧整对象覆盖回去
      try {
        const r = await fetch('/api/pipelines/' + encodeURIComponent(p.id) + '/alert-onfail', {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ on: cb.checked }),
        });
        if (r.ok) { await loadPipes(); renderAlertCenter(); }
        else cb.checked = !cb.checked;
      } catch (_) { cb.checked = !cb.checked; }
    });
    const spacer = document.createElement('span');
    spacer.style.flex = '1';
    row.append(name, cron, sub, spacer, sw);
    pbox.appendChild(row);
  });
}

function renderAlertEvents(events) {
  events = events || alAlerts.events;
  const ebox = $('alert-events');
  ebox.innerHTML = '';
  const list = events.filter((ev) => alEvFilter === 'all' || ev.status === alEvFilter);
  $('btn-clear-events').style.display = events.length ? '' : 'none';
  if (!events.length) {
    ebox.innerHTML = `<div class="empty">${iconSvg('check-circle', 'ic-l')}没有告警事件——一切平静<span class="hint">巡检规则发现异常或流水线运行失败时会出现在这里</span></div>`;
    return;
  }
  if (!list.length) {
    ebox.innerHTML = `<div class="empty" style="padding:28px 0"><span class="hint">没有「${alEvFilter === 'open' ? '未确认' : '已确认'}」的事件</span></div>`;
    return;
  }
  list.forEach((ev) => {
    const row = document.createElement('div');
    row.className = 'ev-row ' + (ev.status === 'open' ? 'open' : 'acked');
    const dot = document.createElement('span');
    dot.className = 'dot ' + (ev.status === 'open' ? 'bad pulse' : '');
    const title = document.createElement('span');
    title.className = 'title'; title.textContent = ev.title;
    const src = document.createElement('span');
    src.className = 'badge neutral';
    src.textContent = ev.source === 'pipeline' ? '流水线' : '规则';
    if (ev.meta && ev.meta.server) {
      const srv = document.createElement('span');
      srv.className = 'al-sub'; srv.textContent = '@ ' + ev.meta.server;
      title.appendChild(srv);
    }
    const cnt = document.createElement('span');
    cnt.className = 'ev-count'; cnt.textContent = '×' + ev.count;
    cnt.title = '聚合计数：该来源持续异常的次数';
    const sub = document.createElement('span');
    sub.className = 'meta';
    sub.textContent = `${ev.status === 'open' ? '未确认' : '已确认'} · ${fmtTime(ev.lastAt)}（${relTime(ev.lastAt)}）` +
      (ev.recoveredAt ? ` · 已恢复 ${fmtTime(ev.recoveredAt)}` : '');
    row.append(dot, src, title, cnt, sub);
    row.title = '点击查看详情';
    // 未确认事件：行内一键确认（与查看详情分离，避免误触）
    if (ev.status === 'open') {
      const btnAck = document.createElement('button');
      btnAck.type = 'button'; btnAck.className = 'btn sm';
      btnAck.innerHTML = iconSvg('check', 'ic-s') + '确认';
      btnAck.title = '标记为已确认（不打开详情）';
      btnAck.addEventListener('click', async (e) => {
        e.stopPropagation();
        try {
          await fetch('/api/alerts/events/' + encodeURIComponent(ev.id) + '/ack', { method: 'POST' });
          ev.status = 'acked';
          ev.ackedAt = new Date().toISOString();
          toast('已确认', 'ok');
          renderAlertCenter();
        } catch (_) {}
      });
      row.appendChild(btnAck);
    }
    row.addEventListener('click', () => openAlertEventDetail(ev));
    ebox.appendChild(row);
  });
}

/* ================= 定时任务（聚合视图） ================= */
// 目标的可读名称（分组/标签真名，最多 2 个 + 计数）
function targetNames(t, max = 2) {
  t = t || {};
  const parts = [...(t.groups || []), ...(t.tags || [])];
  if ((t.serverIds || []).length && !parts.length) return (t.serverIds.length) + ' 台指定机器';
  if (!parts.length) return '未选择';
  return parts.slice(0, max).join('、') + (parts.length > max ? ` 等 ${parts.length} 项` : '');
}
async function renderSchedulesPage() {
  const box = $('schedule-list');
  box.innerHTML = '<div class="empty"><span class="spin" style="width:18px;height:18px"></span>加载中…</div>';
  let pipes = [];
  let rules = [];
  try {
    [pipes, rules] = await Promise.all([
      fetch('/api/pipelines').then((r) => r.json()).then((d) => d.pipelines || []),
      fetch('/api/alerts/rules').then((r) => r.json()).then((d) => d.rules || []),
    ]);
  } catch (e) {
    box.innerHTML = '<div class="empty">加载失败: ' + e.message + '</div>';
    return;
  }

  const items = [];
  const cronPipes = pipes.filter((p) => p.schedule);
  await Promise.all(cronPipes.map(async (p) => {
    let next = null;
    try {
      const r = await fetch('/api/cron/preview?expr=' + encodeURIComponent(p.schedule) + '&count=1');
      const d = await r.json();
      if (r.ok && d.next && d.next.length) next = new Date(d.next[0]).getTime();
    } catch (_) {}
    const covered = new Set();
    if (p.scope === 'unified') targetServers(p.target).forEach((s) => covered.add(s.name));
    else (p.stages || []).forEach((st) => targetServers(st.target).forEach((s) => covered.add(s.name)));
    items.push({
      kind: 'pipeline',
      name: p.name,
      cron: p.schedule,
      next,
      enabled: true,
      onEdit: () => openPipeEditor(p),
      sub: `${(p.stages || []).reduce((a, st) => a + ((st.steps || []).length), 0)} 个步骤 · 覆盖 ${covered.size} 台机器`,
      obj: p,
    });
  }));
  await Promise.all(rules.map(async (r) => {
    const enabled = r.enabled !== false;
    let next = null;
    if (enabled && r.schedule) {
      try {
        const rr = await fetch('/api/cron/preview?expr=' + encodeURIComponent(r.schedule) + '&count=1');
        const dd = await rr.json();
        if (rr.ok && dd.next && dd.next.length) next = new Date(dd.next[0]).getTime();
      } catch (_) {}
    }
    items.push({
      kind: 'rule',
      name: r.name,
      cron: r.schedule || '',
      next,
      enabled,
      onEdit: () => { location.hash = '#/alerts'; openAlertRuleModal(r); },
      onToggle: async () => {
        await fetch('/api/alerts/rules/' + encodeURIComponent(r.id), {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.assign({}, r, { enabled: r.enabled === false })),
        });
        renderSchedulesPage();
      },
      sub: `巡检 ${targetNames(r.target)}`,
      obj: r,
    });
  }));

  if (!items.length) {
    box.innerHTML = `<div class="empty">${iconSvg('clock', 'ic-l')}还没有配置任何定时项<span class="hint">流水线编辑器「基本设置」里填 cron 定时，或在「告警中心」新建规则（规则到点触发检查）</span></div>`;
    return;
  }
  items.sort((a, b) => {
    if (a.next == null && b.next == null) return 0;
    if (a.next == null) return 1;
    if (b.next == null) return -1;
    return a.next - b.next;
  });
  box.innerHTML = '';
  const panel = document.createElement('div');
  panel.className = 'srv-panel';
  const tbl = document.createElement('table');
  tbl.className = 'tbl';
  tbl.innerHTML = `<thead><tr><th style="width:90px">类型</th><th>名称</th><th>计划</th><th>下次运行</th><th>说明</th><th style="width:64px"></th></tr></thead>`;
  const tb = document.createElement('tbody');
  items.forEach((it) => {
    const tr = document.createElement('tr');
    tr.className = 'row';
    const tdKind = document.createElement('td');
    const kb = document.createElement('span');
    kb.className = 'badge ' + (it.kind === 'pipeline' ? 'accent' : 'neutral');
    kb.innerHTML = iconSvg(it.kind === 'pipeline' ? 'workflow' : 'zap', 'ic-s') + (it.kind === 'pipeline' ? '流水线' : '告警规则');
    tdKind.appendChild(kb);
    const tdName = document.createElement('td');
    tdName.innerHTML = `<span style="font-weight:500">${it.name}</span>` +
      (it.enabled ? '' : ' <span class="badge neutral">已停用</span>');
    const tdCron = document.createElement('td');
    tdCron.innerHTML = `<span style="font-size:12px">${it.cron ? cronHuman(it.cron) || it.cron : '未定时'}</span>` +
      (it.cron ? `<div class="mono" style="font-size:11px;color:var(--text-4)">${it.cron}</div>` : '');
    const tdNext = document.createElement('td');
    tdNext.innerHTML = it.next == null
      ? '<span class="al-sub">—</span>'
      : `<div class="next-cell"><span class="t">${fmtTimeShort(new Date(it.next).toISOString())}</span><span class="rel">${relTime(new Date(it.next).toISOString())}</span></div>`;
    const tdSub = document.createElement('td');
    tdSub.className = 'al-sub';
    tdSub.textContent = it.sub;
    const tdAct = document.createElement('td');
    const btn = document.createElement('button');
    btn.className = 'btn sm'; btn.textContent = '编辑';
    btn.addEventListener('click', () => it.onEdit());
    const act = document.createElement('span');
    act.className = 'cell-actions always';
    act.appendChild(btn);
    if (it.onToggle) {
      const btnTg = document.createElement('button');
      btnTg.className = 'btn sm' + (it.enabled ? '' : ' primary');
      btnTg.textContent = it.enabled ? '停用' : '启用';
      btnTg.title = it.enabled ? '停用后不再定时检查' : '恢复定时检查';
      btnTg.addEventListener('click', () => it.onToggle());
      act.appendChild(btnTg);
    }
    tdAct.appendChild(act);
    tr.append(tdKind, tdName, tdCron, tdNext, tdSub, tdAct);
    tb.appendChild(tr);
  });
  tbl.appendChild(tb);
  panel.appendChild(tbl);
  box.appendChild(panel);
}

/* ================= 告警规则编辑弹窗 ================= */
let arEditingId = null;
let arEditingEnabled = true; // 弹窗已无「启用」勾选：编辑时沿用规则当前启停状态，新建默认启用（启停在列表行切换）
let arTarget = { groups: [], tags: [], serverIds: [] };
function openAlertRuleModal(rule, prefill) {
  prefill = prefill || {};
  rule = rule || {};
  arEditingId = rule.id || null;
  $('ar-title').textContent = rule.id ? '编辑告警规则' : '新建告警规则';
  $('ar-name').value = rule.name || prefill.name || '';
  const t = rule.target || {};
  arTarget = {
    groups: [...(t.groups || [])],
    tags: [...(t.tags || [])],
    serverIds: [...(t.serverIds || [])],
    excludeIds: [...(t.excludeIds || [])],
  };
  const tbox = $('ar-target');
  tbox.innerHTML = '';
  tbox.appendChild(buildTargetBox(arTarget, $('ar-name'), renderAlertCenter));
  $('ar-command').value = rule.command || prefill.command || '';
  $('ar-cond-sel').value = (rule.condition && rule.condition.type) || prefill.condType || 'exit0';
  $('ar-cond-val').value = (rule.condition && rule.condition.value) || prefill.condValue || '';
  syncArCond();
  $('ar-schedule').value = rule.schedule || '';
  refreshArNext();
  $('ar-silence').value = rule.silenceMin != null ? rule.silenceMin : 30;
  arEditingEnabled = rule.enabled !== false;
  const msg = $('ar-msg');
  msg.className = 'form-msg'; msg.textContent = '';
  $('ar-modal-mask').classList.add('open');
}
function syncArCond() {
  const need = ['contains', 'equals'].includes($('ar-cond-sel').value);
  $('ar-cond-val').disabled = !need;
  $('ar-cond-val').placeholder = need ? '判断内容（不含即告警）' : '（该条件无需内容）';
}
$('ar-cond-sel').addEventListener('change', syncArCond);
// 定时预览 + 常用快捷填充
let arNextTimer = null;
function refreshArNext() {
  if (arNextTimer) clearTimeout(arNextTimer);
  arNextTimer = setTimeout(async () => {
    const el = $('ar-next');
    const expr = $('ar-schedule').value.trim();
    if (!expr) { el.textContent = ''; return; }
    try {
      const r = await fetch('/api/cron/preview?expr=' + encodeURIComponent(expr) + '&count=1');
      const d = await r.json();
      el.textContent = r.ok && d.next && d.next.length ? '下次：' + fmtTimeShort(d.next[0]) : (d.error || '表达式不合法');
      el.className = 'form-msg' + (r.ok ? ' ok' : ' bad');
    } catch (e) { el.textContent = e.message; el.className = 'form-msg bad'; }
  }, 300);
}
$('ar-schedule').addEventListener('input', refreshArNext);
document.querySelectorAll('.ar-quick').forEach((b) => {
  b.addEventListener('click', () => {
    $('ar-schedule').value = b.dataset.cron;
    refreshArNext();
  });
});
$('ar-cancel').addEventListener('click', () => $('ar-modal-mask').classList.remove('open'));
$('ar-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('ar-modal-mask')) $('ar-modal-mask').classList.remove('open');
});
$('btn-new-rule').addEventListener('click', () => openAlertRuleModal(null));
$('ar-save').addEventListener('click', async () => {
  const msg = $('ar-msg');
  const body = {
    name: $('ar-name').value,
    target: arTarget,
    command: $('ar-command').value,
    condition: { type: $('ar-cond-sel').value, value: $('ar-cond-val').value },
    schedule: $('ar-schedule').value.trim(),
    silenceMin: $('ar-silence').value,
    enabled: arEditingEnabled,
  };
  msg.className = 'form-msg'; msg.textContent = '保存中…';
  try {
    const r = await fetch(arEditingId ? '/api/alerts/rules/' + encodeURIComponent(arEditingId) : '/api/alerts/rules', {
      method: arEditingId ? 'PUT' : 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    const d = await r.json();
    if (!r.ok) { msg.className = 'form-msg bad'; msg.textContent = d.error || '保存失败'; return; }
    $('ar-modal-mask').classList.remove('open');
    toast('规则已保存', 'ok');
    renderAlertCenter();
  } catch (e) {
    msg.className = 'form-msg bad'; msg.textContent = e.message;
  }
});

/* ================= 告警事件详情 Drawer ================= */
let aeCurrent = null;
async function openAlertEventDetail(ev) {
  aeCurrent = ev;
  $('ae-title-text').textContent = ev.title;
  $('ae-meta').innerHTML =
    `<b>来源</b>：${ev.source === 'pipeline' ? '流水线' : '告警规则'}${ev.meta && ev.meta.server ? ' · ' + ev.meta.server : ''}\n` +
    `<b>状态</b>：${ev.status === 'open' ? '未确认' : '已确认' + (ev.ackedAt ? `（${fmtTime(ev.ackedAt)}）` : '')}${ev.recoveredAt ? ` · 异常已自行恢复（${fmtTime(ev.recoveredAt)}）` : ''}\n` +
    `<b>首次</b>：${fmtTime(ev.firstAt)} · <b>最近</b>：${fmtTime(ev.lastAt)} · <b>聚合计数</b> ×${ev.count}` +
    (ev.meta && ev.meta.runId ? `\n关联运行：${ev.meta.runId}` : '');
  $('ae-detail').textContent = ev.detail || '（无详情）';
  const msg = $('ae-msg');
  msg.className = 'form-msg'; msg.textContent = '';
  $('ae-modal-mask').classList.add('open');
  if (ev.status === 'open') {
    try {
      await fetch('/api/alerts/events/' + encodeURIComponent(ev.id) + '/ack', { method: 'POST' });
      ev.status = 'acked';
      ev.ackedAt = new Date().toISOString();
      renderAlertCenter();
    } catch (_) {}
  }
}
$('ae-close').addEventListener('click', () => $('ae-modal-mask').classList.remove('open'));
$('ae-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('ae-modal-mask')) $('ae-modal-mask').classList.remove('open');
});
$('ae-del').addEventListener('click', async () => {
  if (!aeCurrent) return;
  if (!confirm('确定删除这条告警事件吗？')) return;
  await fetch('/api/alerts/events/' + encodeURIComponent(aeCurrent.id), { method: 'DELETE' });
  $('ae-modal-mask').classList.remove('open');
  renderAlertCenter();
});

/* ================= 命令面板（⌘K） ================= */
let paletteIdx = 0;
let paletteItems = [];
function paletteSources() {
  const src = [];
  PAGES.filter((p) => !p.hidden || p.id === 'design').forEach((p) => {
    src.push({ group: '页面', icon: p.icon, label: p.label, run: () => { location.hash = '#/' + p.id; } });
  });
  servers.forEach((s) => {
    src.push({
      group: '服务器', icon: 'server', label: s.name,
      sub: `${s.username}@${s.host}`,
      keywords: s.host + ' ' + (s.tags || []).join(' ') + ' ' + groupOf(s),
      run: () => {
        location.hash = '#/dashboard';
        setTimeout(() => {
          const card = document.querySelector(`.srv-card[data-sid="${s.id}"]`);
          if (card) card.scrollIntoView({ behavior: 'smooth', block: 'center' });
          openServerConsole(s);
        }, 80);
      },
    });
  });
  pipelines.forEach((p) => {
    src.push({ group: '流水线', icon: 'workflow', label: '运行 ' + p.name, run: () => launchPipeline(p, null) });
    src.push({ group: '流水线', icon: 'pencil', label: '编辑 ' + p.name, run: () => openPipeEditor(p) });
    src.push({ group: '流水线', icon: 'history', label: p.name + ' 运行历史', run: () => openRunHistory(p) });
  });
  quickCmds.forEach((c) => {
    src.push({ group: '常用命令', icon: 'terminal', label: c.cmd, sub: '复制', run: async () => {
      const ok = await copyText(c.cmd);
      toast(ok ? '已复制到剪贴板' : '复制失败', ok ? 'ok' : 'bad');
    } });
  });
  [
    { icon: 'plus', label: '新增服务器', run: () => $('btn-manage').click() },
    { icon: 'plus', label: '新建流水线', run: () => { location.hash = '#/pipeline'; setTimeout(() => openPipeEditor(null), 60); } },
    { icon: 'plus', label: '新建告警规则', run: () => { location.hash = '#/alerts'; openAlertRuleModal(null); } },
    { icon: 'terminal', label: '常用命令', run: () => $('btn-commands').click() },
    { icon: 'compare', label: '多机文件对比', run: () => { location.hash = '#/tools'; openFileCompare(); } },
    { icon: 'database', label: 'SQL 结果对比', run: () => { location.hash = '#/tools'; openSqlCompare(); } },
    { icon: 'history', label: '操作记录', run: () => openOpsLog() },
    { icon: 'package', label: '备份与恢复', run: () => $('btn-backup').click() },
    { icon: 'download', label: '导出服务器信息 (Excel)', run: () => $('btn-export').click() },
    { icon: 'moon', label: '切换深色 / 浅色主题', run: () => applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark') },
    { icon: 'layers', label: '设计系统画廊', run: () => { location.hash = '#/design'; } },
    { icon: 'info', label: '关于 KoalaServer', run: () => $('about-modal-mask').classList.add('open') },
  ].forEach((a) => src.push(Object.assign({ group: '操作' }, a)));
  return src;
}
function renderPalette(q) {
  const list = $('palette-list');
  q = (q || '').trim().toLowerCase();
  const all = paletteSources();
  paletteItems = q
    ? all.filter((it) => (it.label + ' ' + (it.sub || '') + ' ' + (it.keywords || '') + ' ' + it.group).toLowerCase().includes(q)).slice(0, 14)
    : all.filter((it) => it.group === '页面' || it.group === '操作').slice(0, 12);
  paletteIdx = 0;
  list.innerHTML = '';
  if (!paletteItems.length) {
    list.innerHTML = '<div class="palette-empty">没有匹配的结果</div>';
    return;
  }
  let lastGroup = null;
  paletteItems.forEach((it, i) => {
    if (it.group !== lastGroup) {
      const g = document.createElement('div');
      g.className = 'palette-group'; g.textContent = it.group;
      list.appendChild(g);
      lastGroup = it.group;
    }
    const item = document.createElement('div');
    item.className = 'palette-item' + (i === 0 ? ' hl' : '');
    item.innerHTML = iconSvg(it.icon, 'ic-s');
    const lb = document.createElement('span');
    lb.textContent = it.label;
    lb.style.overflow = 'hidden';
    lb.style.textOverflow = 'ellipsis';
    lb.style.whiteSpace = 'nowrap';
    item.appendChild(lb);
    if (it.sub) {
      const s = document.createElement('span');
      s.className = 'sub'; s.textContent = it.sub;
      item.appendChild(s);
    }
    item.addEventListener('click', () => { closePalette(); it.run(); });
    item.addEventListener('mousemove', () => { setPaletteHl(i); });
    list.appendChild(item);
  });
}
function setPaletteHl(i) {
  paletteIdx = i;
  document.querySelectorAll('.palette-item').forEach((el, idx) => el.classList.toggle('hl', idx === i));
}
function openPalette() {
  $('palette-mask').classList.add('open');
  const inp = $('palette-input');
  inp.value = '';
  renderPalette('');
  setTimeout(() => inp.focus(), 0);
}
function closePalette() { $('palette-mask').classList.remove('open'); }
$('btn-palette').addEventListener('click', openPalette);
$('palette-input').addEventListener('input', (e) => renderPalette(e.target.value));
$('palette-mask').addEventListener('click', (e) => { if (e.target === $('palette-mask')) closePalette(); });
document.addEventListener('keydown', (e) => {
  const isMac = navigator.platform.includes('Mac');
  if ((isMac ? e.metaKey : e.ctrlKey) && e.key.toLowerCase() === 'k') {
    e.preventDefault();
    $('palette-mask').classList.contains('open') ? closePalette() : openPalette();
    return;
  }
  if (!$('palette-mask').classList.contains('open')) {
    // ESC 关闭最上层弹窗 / 抽屉
    if (e.key === 'Escape') {
      const top = ['palette-mask', 'ae-modal-mask', 'ar-modal-mask', 'bm-modal-mask', 'fb-modal-mask', 'ps-modal-mask', 'pipe-run-modal-mask', 'rh-modal-mask', 'bk-modal-mask', 'fc-modal-mask', 'tp-modal-mask', 'file-modal-mask', 'import-modal-mask', 'about-modal-mask', 'cmd-modal-mask', 'modal-mask']
        .map($)
        .filter((m) => m && m.classList.contains('open'))
        .pop();
      if (top) {
        top.classList.remove('open');
        if (top.id === 'pipe-run-modal-mask' && prCtrl) prCtrl.abort();
        if (top.id === 'modal-mask') closeFormPane();
        if (top.id === 'cmd-modal-mask') resetCmdForm();
        if (top.id === 'ps-modal-mask') psPending = null;
        if (top.id === 'fb-modal-mask') fbState = null;
        if (top.id === 'file-modal-mask') { /* 有未保存修改时不强行关 */ }
      } else if (closeMenu) closeMenu();
    }
    return;
  }
  // 面板内键盘导航
  if (e.key === 'Escape') { closePalette(); }
  else if (e.key === 'ArrowDown') { e.preventDefault(); setPaletteHl(Math.min(paletteIdx + 1, paletteItems.length - 1)); const el = document.querySelectorAll('.palette-item')[paletteIdx]; el && el.scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); setPaletteHl(Math.max(paletteIdx - 1, 0)); const el = document.querySelectorAll('.palette-item')[paletteIdx]; el && el.scrollIntoView({ block: 'nearest' }); }
  else if (e.key === 'Enter') {
    e.preventDefault();
    const it = paletteItems[paletteIdx];
    if (it) { closePalette(); it.run(); }
  }
});

/* ================= 设计系统画廊 ================= */
function renderDesignGallery() {
  const g = $('design-gallery');
  if (g.dataset.done) return;
  g.dataset.done = '1';
  const sec = (title, inner) => `<div class="gal-sec"><h3>${title}</h3>${inner}</div>`;
  const sw = (name, varName) => `<div class="gal-box"><div class="gal-swatch" style="background:var(${varName})"></div><div class="gal-label">${name}</div></div>`;
  g.innerHTML =
    sec('色彩令牌', `<div class="gal-row">${sw('bg-1', '--bg-1')}${sw('bg-2', '--bg-2')}${sw('bg-3', '--bg-3')}${sw('bg-4', '--bg-4')}${sw('border-1', '--border-1')}${sw('border-2', '--border-2')}${sw('accent', '--accent')}${sw('success', '--success')}${sw('warning', '--warning')}${sw('danger', '--danger')}</div>`) +
    sec('按钮', `<div class="gal-row">
      <button class="btn primary">主要按钮</button>
      <button class="btn">次级按钮</button>
      <button class="btn ghost">幽灵按钮</button>
      <button class="btn danger">危险按钮</button>
      <button class="btn sm">小按钮</button>
      <button class="btn primary" disabled>禁用</button>
      <button class="btn primary"><span class="spin"></span>加载中</button>
    </div>`) +
    sec('徽章 / 状态', `<div class="gal-row">
      <span class="badge neutral">默认</span>
      <span class="badge success">成功</span>
      <span class="badge danger">异常</span>
      <span class="badge warning">警告</span>
      <span class="badge info">运行中</span>
      <span class="badge accent">强调</span>
      <span class="dot ok pulse"></span><span class="dot bad pulse"></span><span class="dot"></span>
      <span class="tagc">标签</span>
      <span class="kbd">⌘K</span>
    </div>`) +
    sec('输入 / 分段 / 开关', `<div class="gal-row">
      <input class="input" placeholder="文本输入…" style="width:200px">
      <select class="select"><option>下拉选择</option></select>
      <span class="seg"><button class="on">命令</button><button>写文件</button></span>
      <label class="switch"><input type="checkbox" checked><span class="tr"></span></label>
      <label class="check"><input type="checkbox" checked>复选</label>
    </div>`) +
    sec('进度 / 空态 / 骨架', `<div class="gal-row">
      <span class="meter"><span class="track"><span class="fill ok" style="width:42%"></span></span><span class="num" style="font-size:12px">42%</span></span>
      <span class="meter"><span class="track"><span class="fill warn" style="width:78%"></span></span><span class="num" style="font-size:12px">78%</span></span>
      <span class="meter"><span class="track"><span class="fill bad" style="width:93%"></span></span><span class="num" style="font-size:12px">93%</span></span>
      <span class="skeleton" style="width:160px;height:14px"></span>
    </div>
    <div class="gal-box" style="align-items:center">${iconSvg('inbox', 'ic-l')}<span style="font-size:12.5px;color:var(--text-3)">空状态：图标 + 说明 + 引导操作</span></div>`) +
    sec('排版', `<div class="gal-row" style="flex-direction:column;align-items:flex-start;gap:6px">
      <span style="font-size:16px;font-weight:600">页面标题 16px / 600</span>
      <span style="font-size:13.5px;font-weight:600">卡片标题 13.5px / 600</span>
      <span style="font-size:13px">正文 13px / 400 — The quick brown fox 0123456789</span>
      <span style="font-size:12px;color:var(--text-2)">次要 12px — 辅助说明文字</span>
      <span style="font-size:11px;color:var(--text-3)">辅助 11px — 徽章 / 时间戳</span>
      <span class="mono" style="font-size:12px">等宽 12px — 10.0.1.11 · df -h · 03:00</span>
    </div>`) +
    sec('筛选 / 批量 / 工具卡（服务器页与其他工具页）', `<div class="gal-row" style="flex-direction:column;align-items:flex-start;gap:10px">
      <div class="gal-row">
        <span class="chip active">星标</span>
        <span class="chip active">生产环境</span>
        <span class="chip tcol active" style="--tc:#5e6ad2;--tc-bg:rgba(94,106,210,.1);--tc-bd:rgba(94,106,210,.28)">mysql</span>
        <span class="al-sub">↑ 已生效筛选 chips（点击移除）</span>
      </div>
      <div class="batch-bar" style="position:static;width:100%">
        <span class="bb-cnt">已选 <b>3</b> 台</span>
        <span class="bb-acts">
          <button type="button" class="btn sm primary">${iconSvg('terminal', 'ic-s')}执行命令</button>
          <button type="button" class="btn sm">${iconSvg('file-text', 'ic-s')}编辑文件</button>
          <button type="button" class="btn sm ghost">${iconSvg('x', 'ic-s')}退出批量</button>
        </span>
      </div>
      <div class="tool-card" style="width:360px;pointer-events:none">
        <span class="tool-ic ic-holder">${iconSvg('database')}</span>
        <div class="tool-body"><div class="tool-name">SQL 结果对比</div><div class="tool-desc">两台机器各执行一条查询命令，对比两侧输出</div></div>
        <span class="ic-wrap ic-s tool-go">${iconSvg('arrow-right')}</span>
      </div>
    </div>`) +
    sec('断点确认条 / 操作记录行 / 对比差异标记', `<div class="gal-row" style="flex-direction:column;align-items:flex-start;gap:10px;width:100%">
      <div class="pr-confirm" style="width:480px">
        <div class="pc-head">${iconSvg('alert', 'ic-s')}断点暂停：模块1·步骤1「检查发布包」已执行完，等待确认是否继续</div>
        <pre class="pc-sum">生产-web1: 成功
生产-web2: 成功</pre>
        <div class="pc-acts">
          <button type="button" class="btn primary sm">${iconSvg('play', 'ic-s')}继续执行</button>
          <button type="button" class="btn danger sm">${iconSvg('stop', 'ic-s')}终止运行</button>
        </div>
      </div>
      <div style="width:100%">
        <div class="ops-row"><span class="ops-time">12-06 14:03:22</span><span class="badge info">命令</span><span class="ops-target">生产-web1</span><span class="ops-detail mono">df -h</span><span class="ops-src">批量</span></div>
        <div class="ops-row"><span class="ops-time">12-06 14:01:07</span><span class="badge accent">流水线</span><span class="ops-target">发布-后端服务</span><span class="ops-detail">运行成功</span></div>
      </div>
      <div class="sql-diff" style="width:480px;grid-template-columns:1fr">
        <pre><span class="df-line dl-del">- v1.2.0</span>
<span class="df-line dl-add">- v1.3.0</span>
<span>  相同行保持默认色</span></pre>
      </div>
    </div>`);
}

/* ================= 初始化 ================= */
(function init() {
  hydrateIcons();
  const saved = (() => { try { return localStorage.getItem('dash-theme'); } catch (_) { return null; } })();
  applyTheme(saved === 'light' ? 'light' : 'dark');
  $('btn-theme').addEventListener('click', () => {
    applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');
  });
  $('btn-theme').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.currentTarget.click(); });
  $('btn-about').setAttribute('role', 'button');

  buildSidebar();
  navigate();
  loadServers();
  loadPipes();
  fetchQuickCmds();
  refreshAlertBadge();
  setInterval(refreshAlertBadge, 30000);
})();
</script>
</body>
</html>
