
<script>
'use strict';
const $ = (id) => document.getElementById(id);

// 访问令牌（后端设置 DASH_TOKEN 时生效）：支持 http://host:port/?token=xxx 首次进入，
// 之后存 localStorage 并给所有 fetch 统一带上 x-dash-token 头
(function () {
  const m = location.search.match(/[?&]token=([^&]+)/);
  if (m) {
    try { localStorage.setItem('dash-token', decodeURIComponent(m[1])); } catch (_) {}
    history.replaceState(null, '', location.pathname + location.hash);
  }
  const token = localStorage.getItem('dash-token');
  if (!token) return;
  const origFetch = window.fetch.bind(window.fetch);
  window.fetch = (input, init) => {
    init = init || {};
    const h = new Headers(init.headers || {});
    if (!h.has('x-dash-token')) h.set('x-dash-token', token);
    init.headers = h;
    return origFetch(input, init);
  };
})();

/* ================= 图标（Lucide 线性图标，ISC License） ================= */
const ICONS = {
  server: '<rect width="20" height="8" x="2" y="2" rx="2" ry="2"/><rect width="20" height="8" x="2" y="14" rx="2" ry="2"/><line x1="6" y1="6" x2="6.01" y2="6"/><line x1="6" y1="18" x2="6.01" y2="18"/>',
  workflow: '<rect width="8" height="8" x="3" y="3" rx="2"/><path d="M7 11v4a2 2 0 0 0 2 2h4"/><rect width="8" height="8" x="13" y="13" rx="2"/>',
  clock: '<circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/>',
  bell: '<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  search: '<circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/>',
  plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  'chevron-down': '<path d="m6 9 6 6 6-6"/>',
  'chevron-right': '<path d="m9 18 6-6-6-6"/>',
  'arrow-left': '<path d="m12 19-7-7 7-7"/><path d="M19 12H5"/>',
  'arrow-up': '<path d="m5 12 7-7 7 7"/><path d="M12 19V5"/>',
  play: '<polygon points="6 3 20 12 6 21 6 3"/>',
  stop: '<rect x="6" y="6" width="12" height="12" rx="1"/>',
  refresh: '<path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/><path d="M8 16H3v5"/>',
  trash: '<path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
  copy: '<rect width="13" height="13" x="9" y="9" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
  pencil: '<path d="M17 3a2.85 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z"/>',
  'file-text': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  'file-plus': '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M9 15h6"/><path d="M12 12v6"/>',
  folder: '<path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  save: '<path d="M15.2 3a2 2 0 0 1 1.4.6l3.8 3.8a2 2 0 0 1 .6 1.4V19a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2z"/><path d="M17 21v-7a1 1 0 0 0-1-1H8a1 1 0 0 0-1 1v7"/><path d="M7 3v4a1 1 0 0 0 1 1h7"/>',
  download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>',
  upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/>',
  package: '<path d="M21 8a2 2 0 0 0-1-1.73l-7-4a2 2 0 0 0-2 0l-7 4A2 2 0 0 0 3 8v8a2 2 0 0 0 1 1.73l7 4a2 2 0 0 0 2 0l7-4A2 2 0 0 0 21 16Z"/><path d="m3.3 7 8.7 5 8.7-5"/><path d="M12 22V12"/>',
  terminal: '<polyline points="4 17 10 11 4 5"/><line x1="12" y1="19" x2="20" y2="19"/>',
  star: '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>',
  more: '<circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/><circle cx="5" cy="12" r="1"/>',
  zap: '<polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>',
  moon: '<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2"/><path d="M12 20v2"/><path d="m4.93 4.93 1.41 1.41"/><path d="m17.66 17.66 1.41 1.41"/><path d="M2 12h2"/><path d="M20 12h2"/><path d="m6.34 17.66-1.41 1.41"/><path d="m19.07 4.93-1.41 1.41"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
  history: '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l4 2"/>',
  compare: '<path d="M12 3v18"/><path d="M6 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h2"/><path d="M18 7h2a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2h-2"/><path d="m6 12-2 2 2 2"/><path d="m18 12 2 2-2 2"/>',
  alert: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  'check-circle': '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  'x-circle': '<circle cx="12" cy="12" r="10"/><path d="m15 9-6 6"/><path d="m9 9 6 6"/>',
  grip: '<circle cx="9" cy="12" r="1"/><circle cx="9" cy="5" r="1"/><circle cx="9" cy="19" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="15" cy="5" r="1"/><circle cx="15" cy="19" r="1"/>',
  calendar: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/>',
  tag: '<path d="M12.586 2.586A2 2 0 0 0 11.172 2H4a2 2 0 0 0-2 2v7.172a2 2 0 0 0 .586 1.414l8.704 8.704a2.426 2.426 0 0 0 3.42 0l6.58-6.58a2.426 2.426 0 0 0 0-3.42z"/><circle cx="7.5" cy="7.5" r=".5" fill="currentColor"/>',
  key: '<path d="m21 2-2 2m-7.61 7.61a5.5 5.5 0 1 1-7.778 7.778 5.5 5.5 0 0 1 7.777-7.777zm0 0L15.5 7.5m0 0 3 3L22 7l-3-3m-3.5 3.5L19 4"/>',
  inbox: '<polyline points="22 12 16 12 14 15 10 15 8 12 2 12"/><path d="M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z"/>',
  timer: '<line x1="10" y1="2" x2="14" y2="2"/><line x1="12" y1="14" x2="15" y2="11"/><circle cx="12" cy="14" r="8"/>',
  layers: '<polygon points="12 2 2 7 12 12 22 7 12 2"/><polyline points="2 17 12 22 22 17"/><polyline points="2 12 12 17 22 12"/>',
  wrench: '<path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/>',
  database: '<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5V19A9 3 0 0 0 21 19V5"/><path d="M3 12A9 3 0 0 0 21 12"/>',
  'list-checks': '<path d="m3 17 2 2 4-4"/><path d="m3 7 2 2 4-4"/><path d="M13 6h8"/><path d="M13 12h8"/><path d="M13 18h8"/>',
  filter: '<polygon points="22 3 2 3 10 12.46 10 19 14 21 14 12.46 22 3"/>',
  'chevrons-left': '<path d="m11 17-5-5 5-5"/><path d="m18 17-5-5 5-5"/>',
  'chevrons-right': '<path d="m6 17 5-5-5-5"/><path d="m13 17 5-5-5-5"/>',
  'arrow-right': '<path d="M5 12h14"/><path d="m12 5 7 7-7 7"/>',
};
function iconSvg(name, cls) {
  const path = ICONS[name] || ICONS.info;
  return `<svg class="ic${cls ? ' ' + cls : ''}" viewBox="0 0 24 24" aria-hidden="true">${path}</svg>`;
}
// 启动时把静态 HTML 里的 [data-ic] 占位替换为真实 SVG
function hydrateIcons(root) {
  (root || document).querySelectorAll('[data-ic]').forEach((el) => {
    el.outerHTML = iconSvg(el.dataset.ic, el.dataset.icCls || (el.classList.contains('ic-s') ? 'ic-s' : ''));
  });
}

/* ================= 通用 UI：Toast / 下拉菜单 / 主题 ================= */
function toast(msg, type) {
  const wrap = $('toast-wrap');
  const t = document.createElement('div');
  t.className = 'toast ' + (type || '');
  t.innerHTML = iconSvg(type === 'ok' ? 'check-circle' : type === 'bad' ? 'x-circle' : 'info', 'ic-s');
  t.appendChild(document.createTextNode(msg));
  wrap.appendChild(t);
  setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .2s'; }, 2200);
  setTimeout(() => t.remove(), 2500);
}

let _menuEl = null;
function closeMenu() { if (_menuEl) { _menuEl.remove(); _menuEl = null; } }

// 通用键盘可达：tab/chip 等非按钮可点元素支持 Enter/Space（Web 界面准则）
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('.tab, .chip, .nav-item, .stat-item');
  if (el && el.getAttribute('role') !== 'button' && !el.tagName.match(/BUTTON|A|INPUT/)) {
    e.preventDefault();
    el.click();
  }
});
// items: [{ icon, label, danger, onClick }]  anchor: 触发元素（菜单出现在其下方）
function openMenu(anchor, items) {
  closeMenu();
  const m = document.createElement('div');
  m.className = 'menu';
  items.forEach((it) => {
    if (it === '-') { const s = document.createElement('div'); s.className = 'menu-sep'; m.appendChild(s); return; }
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item' + (it.danger ? ' danger' : '');
    b.innerHTML = iconSvg(it.icon || 'more', 'ic-s');
    b.appendChild(document.createTextNode(it.label));
    b.addEventListener('click', () => { closeMenu(); it.onClick && it.onClick(); });
    m.appendChild(b);
  });
  document.body.appendChild(m);
  const r = anchor.getBoundingClientRect();
  const mw = m.offsetWidth, mh = m.offsetHeight;
  let left = Math.min(r.left, window.scrollX + window.innerWidth - mw - 8);
  let top = r.bottom + 6;
  if (top + mh > window.innerHeight + window.scrollY) top = r.top + window.scrollY - mh - 6;
  m.style.left = Math.max(8, left) + 'px';
  m.style.top = top + 'px';
  _menuEl = m;
  setTimeout(() => {
    document.addEventListener('click', function h(e) {
      if (_menuEl && !_menuEl.contains(e.target)) { closeMenu(); document.removeEventListener('click', h); }
    });
  }, 0);
}

// 主题（默认深色；跟随本地记录）
function applyTheme(t) {
  document.documentElement.dataset.theme = t;
  try { localStorage.setItem('dash-theme', t); } catch (_) {}
  document.querySelectorAll('meta[name="theme-color"]').forEach((m) => {
    m.setAttribute('content', t === 'dark' ? '#0e0f13' : '#f6f7f8');
  });
  const ic = $('theme-ic'), lb = $('theme-lb');
  if (ic) ic.innerHTML = iconSvg(t === 'dark' ? 'sun' : 'moon');
  if (lb) lb.textContent = t === 'dark' ? '浅色模式' : '深色模式';
}

/* ================= 工具函数 ================= */
// cron 人性化：0 3 * * * → 每天 03:00；*/30 * * * * → 每 30 分钟
function cronHuman(expr) {
  const m = String(expr || '').trim().match(/^(\S+)\s+(\S+)\s+(\S+)\s+(\S+)\s+(\S+)$/);
  if (!m) return expr;
  const [_, mi, h, dom, mon, dow] = m;
  const p2 = (n) => String(n).padStart(2, '0');
  if (/^\*\/(\d+)$/.test(mi) && h === '*') { const n = mi.slice(2); return n === '1' ? '每分钟' : `每 ${n} 分钟`; }
  if (/^\d+$/.test(h)) {
    const time = `${p2(h)}:${p2(/^\d+$/.test(mi) ? mi : '0')}`;
    if (dow === '*' && dom === '*') return `每天 ${time}`;
    if (/^\d+$/.test(dow) && dom === '*') {
      const names = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
      return `每${names[+dow % 7] || ''} ${time}`;
    }
    if (/^\d+$/.test(dom) && dow === '*') return `每月 ${dom} 日 ${time}`;
  }
  if (h === '*' && /^\d+$/.test(mi)) return `每小时 :${p2(mi)}`;
  return expr;
}
// 相对时间：用于「下次运行」
function relTime(iso) {
  if (!iso) return '';
  const diff = new Date(iso).getTime() - Date.now();
  const abs = Math.abs(diff);
  const past = diff < 0;
  let s;
  if (abs < 60e3) s = Math.max(1, Math.round(abs / 1e3)) + ' 秒';
  else if (abs < 3600e3) s = Math.round(abs / 60e3) + ' 分钟';
  else if (abs < 86400e3) s = Math.round(abs / 3600e3) + ' 小时';
  else s = Math.round(abs / 86400e3) + ' 天';
  return past ? s + '前' : s + '后';
}
function fmtTimeShort(iso) {
  const d = new Date(iso);
  const p2 = (n) => String(n).padStart(2, '0');
  return `${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}`;
}

/* ================= ANSI 转义渲染（保持原逻辑） ================= */
const ANSI_PALETTE = [
  '#8a8a8a', '#cd3131', '#0dbc79', '#d9d94a', '#3b8eea', '#bc3fbc', '#11a8cd', '#e5e5e5',
  '#767676', '#f14c4c', '#23d18b', '#f5f543', '#4fc1ff', '#d670d6', '#29b8db', '#ffffff',
];
function ansi256Color(n) {
  if (n < 16) return ANSI_PALETTE[n];
  if (n < 232) {
    const v = [0, 95, 135, 175, 215, 255];
    const i = n - 16;
    return `rgb(${v[Math.floor(i / 36)]},${v[Math.floor(i / 6) % 6]},${v[i % 6]})`;
  }
  const g = 8 + 10 * (n - 232);
  return `rgb(${g},${g},${g})`;
}
function createAnsiRenderer() {
  let pending = '';
  const st = { fg: -1, bg: -1, fgColor: '', bgColor: '', bold: false, italic: false, underline: false };
  const applySgr = (str) => {
    const codes = String(str).split(';').map((x) => (x === '' ? 0 : parseInt(x, 10)));
    for (let i = 0; i < codes.length; i++) {
      const c = codes[i];
      if (c === 0) { st.fg = -1; st.bg = -1; st.fgColor = ''; st.bgColor = ''; st.bold = st.italic = st.underline = false; }
      else if (c === 1) st.bold = true;
      else if (c === 3) st.italic = true;
      else if (c === 4) st.underline = true;
      else if (c === 22) st.bold = false;
      else if (c === 23) st.italic = false;
      else if (c === 24) st.underline = false;
      else if (c >= 30 && c <= 37) { st.fg = c - 30; st.fgColor = ''; }
      else if (c === 39) { st.fg = -1; st.fgColor = ''; }
      else if (c >= 40 && c <= 47) { st.bg = c - 40; st.bgColor = ''; }
      else if (c === 49) { st.bg = -1; st.bgColor = ''; }
      else if (c >= 90 && c <= 97) { st.fg = c - 90 + 8; st.fgColor = ''; }
      else if (c >= 100 && c <= 107) { st.bg = c - 100 + 8; st.bgColor = ''; }
      else if (c === 38 || c === 48) {
        let color = '';
        const mode = codes[++i];
        if (mode === 5 && i + 1 < codes.length) color = ansi256Color(codes[++i]);
        else if (mode === 2 && i + 3 < codes.length) color = `rgb(${codes[i + 1]},${codes[i + 2]},${codes[i + 3]})`, i += 3;
        if (color) {
          if (c === 38) { st.fg = -1; st.fgColor = color; }
          else { st.bg = -1; st.bgColor = color; }
        }
      }
    }
  };
  const styled = (text) => {
    const span = document.createElement('span');
    if (st.bold) span.classList.add('a-b');
    if (st.italic) span.classList.add('a-i');
    if (st.underline) span.classList.add('a-u');
    if (st.fg >= 0) span.classList.add('afg' + st.fg);
    if (st.bg >= 0) span.classList.add('abg' + st.bg);
    if (st.fgColor) span.style.color = st.fgColor;
    if (st.bgColor) span.style.backgroundColor = st.bgColor;
    span.textContent = text.replace(/\x07/g, '');
    return span;
  };
  const flush = (final) => {
    const frag = document.createDocumentFragment();
    const re = /\x1b\[([0-9;]*)([A-Za-z])/g;
    let idx = 0;
    let m;
    while ((m = re.exec(pending)) !== null) {
      if (m.index > idx) frag.appendChild(styled(pending.slice(idx, m.index)));
      if (m[2] === 'm') applySgr(m[1]);
      idx = re.lastIndex;
    }
    let rest = pending.slice(idx);
    pending = '';
    if (!final) {
      const esc = rest.lastIndexOf('\x1b');
      if (esc >= 0 && rest.length - esc <= 16 && !/[A-Za-z]/.test(rest.slice(esc))) {
        pending = rest.slice(esc);
        rest = rest.slice(0, esc);
      }
    }
    rest = rest.replace(/\x1b(\[[0-9;]*)?/g, '');
    if (rest) frag.appendChild(styled(rest));
    return frag;
  };
  return {
    push(chunk) { pending += chunk; return flush(false); },
    flush() { return flush(true); },
  };
}

// 在已渲染的 DOM 片段（如 ANSI 颜色输出）的文本节点上叠加结果高亮 <mark>，
// 让颜色与高亮共存；hlFns 为空时原样返回
function markHighlights(root, hlFns) {
  if (!hlFns || !hlFns.length || !root) return root;
  const process = (node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent;
      const spans = [];
      hlFns.forEach(({ re }) => {
        const r = new RegExp(re.source, 'g');
        let m;
        while ((m = r.exec(text))) {
          spans.push([m.index, m.index + m[0].length]);
          if (!m[0].length) r.lastIndex++;
        }
      });
      if (!spans.length) return;
      spans.sort((a, b) => a[0] - b[0]);
      const merged = [];
      for (const s of spans) {
        if (merged.length && s[0] <= merged[merged.length - 1][1]) merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], s[1]);
        else merged.push([...s]);
      }
      const frag = document.createDocumentFragment();
      let pos = 0;
      for (const [a, b] of merged) {
        if (a > pos) frag.appendChild(document.createTextNode(text.slice(pos, a)));
        const mk = document.createElement('mark');
        mk.textContent = text.slice(a, b);
        frag.appendChild(mk);
        pos = b;
      }
      if (pos < text.length) frag.appendChild(document.createTextNode(text.slice(pos)));
      node.replaceWith(frag);
      return;
    }
    if (node.nodeType === Node.ELEMENT_NODE && node.tagName !== 'MARK') [...node.childNodes].forEach(process);
  };
  [...root.childNodes].forEach(process);
  return root;
}

/* ================= 标签颜色：低饱和、按名字哈希稳定取色 ================= */
function strHash(s) {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0;
  return Math.abs(h);
}
// 低饱和色板（深浅色主题共用 hsl；透明底自适应）
const TAG_PALETTE = [
  [4, 42, 64], [28, 46, 58], [45, 48, 56], [75, 42, 56], [140, 36, 54], [165, 40, 52],
  [190, 44, 54], [210, 48, 58], [232, 42, 64], [262, 38, 64], [288, 34, 60], [315, 42, 58],
  [335, 48, 60], [155, 28, 48],
];
function applyTagColor(el, name) {
  let idx = allTags().indexOf(name);
  if (idx < 0) idx = strHash(name) % TAG_PALETTE.length;
  const [hue, sat, light] = TAG_PALETTE[idx % TAG_PALETTE.length];
  el.style.setProperty('--tc', `hsl(${hue}, ${sat}%, ${light}%)`);
  el.style.setProperty('--tc-bg', `hsla(${hue}, ${sat}%, ${light}%, .1)`);
  el.style.setProperty('--tc-bd', `hsla(${hue}, ${sat}%, ${light}%, .28)`);
  el.dataset.hue = hue;
}
function coloredTagEl(name, removable, onRemove) {
  const el = document.createElement('span');
  el.className = 'tagc';
  applyTagColor(el, name);
  el.append(name);
  if (removable) {
    const x = document.createElement('span');
    x.className = 'x'; x.textContent = '×'; x.title = '移除';
    x.addEventListener('click', (e) => { e.stopPropagation(); onRemove && onRemove(name); });
    el.appendChild(x);
  }
  return el;
}

// 星标按钮（表格行与服务器管理列表共用）
function makeStarBtn(s) {
  const btn = document.createElement('button');
  btn.type = 'button';
  const sync = () => {
    btn.className = 'star-btn' + (s.starred ? ' on' : '');
    btn.innerHTML = iconSvg('star', 'ic-s');
    btn.title = s.starred ? '取消星标' : '标为星标（常用机器）';
  };
  sync();
  btn.addEventListener('click', async (e) => {
    e.stopPropagation();
    try {
      const r = await fetch('/api/servers/' + encodeURIComponent(s.id) + '/star', { method: 'POST' });
      const d = await r.json();
      if (!r.ok) return;
      s.starred = d.starred;
      sync();
      // 星标卡片整卡边缘变黄（服务器卡片页）
      const card = btn.closest('.srv-card');
      if (card) card.classList.toggle('starred', !!d.starred);
    } catch (_) { /* 网络异常时保持原状态 */ }
  });
  return btn;
}

/* ================= 状态 ================= */
let servers = [];
let historyMap = {};
let filterGroup = localStorage.getItem('filterGroup') || '';
let activeTags = new Set(JSON.parse(localStorage.getItem('activeTags') || '[]'));
let filterStar = localStorage.getItem('filterStar') === '1';
let dashSearchQ = ''; // 服务器页搜索词（不持久化）
let dashCollapsed = new Set(JSON.parse(localStorage.getItem('dash-collapsed-groups') || '[]')); // 已折叠的分组名
let editingId = null;

const groupOf = (s) => s.group || '未分组';

// 组内排序：先用户名（一致的放一起），再按 IP 数值正序；
// 非 IPv4（域名 / IPv6）回退字符串比较，排在 IPv4 之后
function ipKey(host) {
  const m = String(host || '').match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (!m) return null;
  const n = m.slice(1).map(Number);
  if (n.some((x) => x > 255)) return null;
  return (((n[0] << 24) | (n[1] << 16) | (n[2] << 8) | n[3]) >>> 0);
}
function cmpByUserIp(a, b) {
  const u = String(a.username || '').localeCompare(String(b.username || ''), 'zh');
  if (u) return u;
  const ia = ipKey(a.host);
  const ib = ipKey(b.host);
  if (ia != null && ib != null) return ia - ib;
  if (ia != null) return -1;
  if (ib != null) return 1;
  return String(a.host).localeCompare(String(b.host), 'zh');
}

async function loadHistoryMap() {
  try {
    const d = await (await fetch('/api/history')).json();
    historyMap = d.history || {};
  } catch (_) { historyMap = {}; }
  if (Object.keys(historyMap).length) return;
  let found = false;
  const mig = {};
  servers.forEach((s) => {
    try {
      const l = JSON.parse(localStorage.getItem('cmdhist-' + s.id) || '[]');
      if (Array.isArray(l) && l.length) { mig[s.id] = l.slice(0, 5); found = true; }
    } catch (_) {}
  });
  if (!found) return;
  historyMap = mig;
  Object.entries(mig).forEach(([sid, cmds]) => {
    cmds.slice().reverse().forEach((c) => {
      fetch('/api/history', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ serverId: sid, command: c }),
      }).catch(() => {});
    });
  });
}

async function loadServers() {
  try {
    const r = await fetch('/api/servers');
    const d = await r.json();
    servers = d.servers || [];
  } catch (_) { servers = []; }
  await loadHistoryMap();
  if (!servers.some((s) => groupOf(s) === filterGroup)) filterGroup = '';
  activeTags = new Set([...activeTags].filter((t) => allTags().includes(t)));
  renderDashFilters();
  renderDashboard();
}

function allGroups() {
  const groups = [];
  servers.forEach((s) => { const g = groupOf(s); if (!groups.includes(g)) groups.push(g); });
  groups.sort((a, b) => (a === '未分组') - (b === '未分组'));
  return groups;
}
function allTags() {
  return [...new Set(servers.flatMap((s) => s.tags || []))].sort();
}
function shownServers() {
  const q = dashSearchQ;
  return servers.filter((s) =>
    (!filterStar || s.starred) &&
    (!filterGroup || groupOf(s) === filterGroup) &&
    (activeTags.size === 0 || (s.tags || []).some((t) => activeTags.has(t))) &&
    (!q || [s.name, s.host, s.username, s.note || '', groupOf(s), ...(s.tags || [])].join('\n').toLowerCase().includes(q)));
}

/* ================= 服务器页搜索 + 筛选弹层 ================= */
let _filterPop = null;
let _filterPopHandler = null;
function closeFilterPop() {
  if (_filterPop) { _filterPop.remove(); _filterPop = null; }
  if (_filterPopHandler) { document.removeEventListener('click', _filterPopHandler); _filterPopHandler = null; }
}
function activeFilterCount() {
  return (filterStar ? 1 : 0) + (filterGroup ? 1 : 0) + activeTags.size;
}
function persistFilters() {
  localStorage.setItem('filterGroup', filterGroup);
  localStorage.setItem('activeTags', JSON.stringify([...activeTags]));
  localStorage.setItem('filterStar', filterStar ? '1' : '0');
}
function applyFilters() {
  persistFilters();
  renderDashFilters();
  renderDashboard();
}
// 工具条：筛选按钮角标 + 已生效筛选 chips（点击移除）
function renderDashFilters() {
  const n = activeFilterCount();
  const cnt = $('dash-filter-cnt');
  cnt.style.display = n ? '' : 'none';
  cnt.textContent = n;
  const box = $('dash-filter-active');
  box.innerHTML = '';
  $('btn-clear-filter').style.display = n ? '' : 'none';
  if (!n) return;
  const mkChip = (label, tip, colored, onRemove) => {
    const c = document.createElement('span');
    c.className = 'chip' + (colored ? ' tcol active' : ' active');
    if (colored) applyTagColor(c, label);
    c.textContent = label;
    c.title = tip + '（点击移除）';
    c.style.cursor = 'pointer';
    c.addEventListener('click', onRemove);
    return c;
  };
  if (filterStar) box.appendChild(mkChip('星标', '星标筛选', false, () => { filterStar = false; applyFilters(); }));
  if (filterGroup) box.appendChild(mkChip(filterGroup, '分组筛选', false, () => { filterGroup = ''; applyFilters(); }));
  activeTags.forEach((t) => box.appendChild(mkChip(t, '标签筛选', true, () => {
    activeTags.delete(t); applyFilters();
  })));
}
// 筛选弹层：星标开关 + 分组单选 + 标签多选
function openFilterPop(anchor) {
  closeFilterPop();
  closeMenu();
  const pop = document.createElement('div');
  pop.className = 'filter-pop';
  const starTitle = document.createElement('div');
  starTitle.className = 'fp-title'; starTitle.textContent = '筛选';
  const starRow = document.createElement('label');
  starRow.className = 'check';
  const starCb = document.createElement('input');
  starCb.type = 'checkbox'; starCb.checked = filterStar;
  starCb.addEventListener('change', () => { filterStar = starCb.checked; applyFilters(); });
  starRow.append(starCb, document.createTextNode('只看星标'));
  pop.append(starTitle, starRow);
  const groups = allGroups();
  if (groups.length > 1) {
    const gt = document.createElement('div');
    gt.className = 'fp-title'; gt.textContent = '分组';
    const gbox = document.createElement('div');
    gbox.className = 'fp-groups';
    const mkG = (label, val, cnt) => {
      const g = document.createElement('div');
      g.className = 'fp-g' + (filterGroup === val ? ' active' : '');
      g.setAttribute('role', 'button'); g.tabIndex = 0;
      g.append(document.createTextNode(label));
      const c = document.createElement('span'); c.className = 'cnt'; c.textContent = cnt;
      g.appendChild(c);
      g.addEventListener('click', () => { filterGroup = val; applyFilters(); refreshFilterPop(anchor); });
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
      c.className = 'chip tcol' + (activeTags.has(t) ? ' active' : '');
      applyTagColor(c, t);
      c.textContent = t;
      c.addEventListener('click', () => {
        activeTags.has(t) ? activeTags.delete(t) : activeTags.add(t);
        applyFilters(); refreshFilterPop(anchor);
      });
      tc.appendChild(c);
    });
    pop.append(tt, tc);
  }
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.top = (r.bottom + 6) + 'px';
  const pw = pop.offsetWidth;
  pop.style.left = Math.max(8, Math.min(r.right - pw, window.innerWidth - pw - 8)) + 'px';
  _filterPop = pop;
  _filterPopHandler = (e) => {
    if (_filterPop && !_filterPop.contains(e.target) && !anchor.contains(e.target)) closeFilterPop();
  };
  setTimeout(() => document.addEventListener('click', _filterPopHandler), 0);
}
function refreshFilterPop(anchor) {
  if (_filterPop) openFilterPop(anchor || $('btn-dash-filter'));
}
$('btn-dash-filter').addEventListener('click', (e) => {
  e.stopPropagation();
  _filterPop ? closeFilterPop() : openFilterPop(e.currentTarget);
});
$('dash-search').addEventListener('input', (e) => {
  dashSearchQ = e.target.value.trim().toLowerCase();
  renderDashboard();
});
$('btn-clear-filter').addEventListener('click', () => {
  filterGroup = ''; activeTags = new Set(); filterStar = false;
  applyFilters();
});

/* ================= 批量操作（服务器卡片多选 → 统一执行命令 / 编辑文件） ================= */
let batchMode = false;
let batchSelected = new Set();
function toggleBatchSel(sid, on) {
  on ? batchSelected.add(sid) : batchSelected.delete(sid);
  const card = document.querySelector(`.srv-card[data-sid="${sid}"]`);
  if (card) {
    card.classList.toggle('selected', on);
    const cb = card.querySelector('.srv-card-check');
    if (cb) cb.checked = on;
  }
  renderBatchBar();
}
function setBatchMode(on) {
  batchMode = on;
  batchSelected = new Set();
  $('btn-batch').setAttribute('aria-pressed', on ? 'true' : 'false');
  renderDashboard();
}
function renderBatchBar() {
  let bar = $('batch-bar');
  if (!batchMode) { if (bar) bar.remove(); return; }
  const dash = $('dashboard');
  if (!bar) {
    bar = document.createElement('div');
    bar.id = 'batch-bar';
    bar.className = 'batch-bar';
    dash.insertBefore(bar, dash.firstChild);
  }
  bar.innerHTML = '';
  const cnt = document.createElement('span');
  cnt.className = 'bb-cnt';
  cnt.innerHTML = `已选 <b>${batchSelected.size}</b> 台`;
  bar.appendChild(cnt);
  const acts = document.createElement('span');
  acts.className = 'bb-acts';
  const mkBtn = (icon, label, cls, onClick, disabled) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn sm ' + (cls || '');
    b.innerHTML = iconSvg(icon, 'ic-s') + label;
    b.disabled = !!disabled;
    b.addEventListener('click', onClick);
    return b;
  };
  const sel = () => [...batchSelected].map((id) => servers.find((x) => x.id === id)).filter(Boolean);
  acts.append(
    mkBtn('terminal', '执行命令', 'primary', () => openBatchCommand(sel()), !batchSelected.size),
    mkBtn('file-text', '编辑文件', '', () => openBatchFile(sel()), !batchSelected.size),
    mkBtn('check', '全选本页', 'ghost', () => {
      shownServers().forEach((s) => { batchSelected.add(s.id); toggleBatchSel(s.id, true); });
    }),
    mkBtn('x', '退出批量', 'ghost', () => setBatchMode(false)),
  );
  bar.appendChild(acts);
}
$('btn-batch').addEventListener('click', () => setBatchMode(!batchMode));

/* ================= 仪表盘：概览条（纯数字，不承担跳转） ================= */
function renderStats() {
  const box = $('dash-stats');
  if (!servers.length) { box.innerHTML = ''; box.style.display = 'none'; return; }
  box.style.display = '';
  const shown = shownServers();
  const starCnt = servers.filter((s) => s.starred).length;
  box.innerHTML = '';
  const mk = (v, k, tip) => {
    const d = document.createElement('div');
    d.className = 'stat-item';
    if (tip) d.title = tip;
    d.innerHTML = `<span class="v">${v}</span><span class="k">${k}</span>`;
    box.appendChild(d);
  };
  mk(shown.length === servers.length ? servers.length : `${shown.length}/${servers.length}`, '服务器', '当前展示 / 总数');
  if (starCnt) mk(starCnt, '星标');
}

function renderDashboard() {
  const dash = $('dashboard');
  dash.innerHTML = '';
  $('empty').style.display = servers.length ? 'none' : '';
  renderStats();
  if (batchMode) renderBatchBar();

  const shown = shownServers();
  if (!shown.length) {
    if (servers.length) {
      const e = document.createElement('div');
      e.className = 'empty';
      e.innerHTML = iconSvg('inbox', 'ic-l') + '<span>当前筛选 / 搜索条件下没有机器</span><span class="hint">试试清除筛选或清空搜索词</span>';
      dash.appendChild(e);
    }
    return;
  }

  // 排序：分组按首次出现顺序聚簇；组内优先用户名（一致的放一起），再按 IP 数值正序
  const groupOrder = new Map(allGroups().map((g, i) => [g, i]));
  const sorted = shown.slice().sort((a, b) =>
    (groupOrder.get(groupOf(a)) ?? 99) - (groupOrder.get(groupOf(b)) ?? 99) ||
    cmpByUserIp(a, b) ||
    (b.starred ? 1 : 0) - (a.starred ? 1 : 0) ||
    a.name.localeCompare(b.name, 'zh'));

  if (allGroups().length <= 1) {
    // 只有一个分组时不显示分区标题，保持整页一网格
    const grid = document.createElement('div');
    grid.className = 'srv-cards';
    sorted.forEach((s) => grid.appendChild(createServerCard(s)));
    dash.appendChild(grid);
    return;
  }
  // 按分组分区展示：小标题（分组名）可折叠/展开，状态记忆在本地
  allGroups().forEach((g) => {
    const list = sorted.filter((s) => groupOf(s) === g);
    if (!list.length) return;
    const sec = document.createElement('div');
    sec.className = 'dash-group' + (dashCollapsed.has(g) ? ' collapsed' : '');
    const head = document.createElement('div');
    head.className = 'dash-group-head';
    head.setAttribute('role', 'button');
    head.tabIndex = 0;
    head.setAttribute('aria-expanded', dashCollapsed.has(g) ? 'false' : 'true');
    head.innerHTML = iconSvg('chevron-down', 'ic-s dgh-chevron');
    const nm = document.createElement('span');
    nm.textContent = g;
    const cnt = document.createElement('span');
    cnt.className = 'cnt';
    cnt.textContent = list.length + ' 台';
    head.append(nm, cnt);
    const toggle = () => {
      const now = !sec.classList.contains('collapsed');
      sec.classList.toggle('collapsed', now);
      head.setAttribute('aria-expanded', now ? 'false' : 'true');
      if (now) dashCollapsed.add(g); else dashCollapsed.delete(g);
      try { localStorage.setItem('dash-collapsed-groups', JSON.stringify([...dashCollapsed])); } catch (_) {}
    };
    head.addEventListener('click', toggle);
    head.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggle(); } });
    const grid = document.createElement('div');
    grid.className = 'srv-cards';
    list.forEach((s) => grid.appendChild(createServerCard(s)));
    sec.append(head, grid);
    dash.appendChild(sec);
  });
}

// 服务器卡片（固定尺寸）：点击打开终端抽屉；hover 出现编辑文件快捷操作
function createServerCard(s) {
  const card = document.createElement('div');
  card.className = 'srv-card' + (s.starred ? ' starred' : '');
  card.dataset.sid = s.id;
  card.tabIndex = 0;
  card.setAttribute('role', 'button');
  card.setAttribute('aria-label', batchMode ? `选择 ${s.name}` : `打开 ${s.name} 终端`);

  // 批量模式：卡片叠加勾选框，点击改为选中/取消
  if (batchMode) {
    card.classList.add('batchable');
    if (batchSelected.has(s.id)) card.classList.add('selected');
    const cb = document.createElement('input');
    cb.type = 'checkbox'; cb.className = 'srv-card-check';
    cb.checked = batchSelected.has(s.id);
    cb.setAttribute('aria-label', '选择 ' + s.name);
    cb.addEventListener('click', (e) => e.stopPropagation());
    cb.addEventListener('change', () => toggleBatchSel(s.id, cb.checked));
    card.appendChild(cb);
  }

  // 名称行：星标 + 名称 + hover 操作（编辑文件）
  const top = document.createElement('div');
  top.className = 'srv-card-top';
  top.appendChild(makeStarBtn(s));
  const nm = document.createElement('span');
  nm.className = 'name'; nm.textContent = s.name;
  nm.title = s.name;
  top.appendChild(nm);
  const acts = document.createElement('span');
  acts.className = 'srv-card-acts';
  const btnFile = document.createElement('button');
  btnFile.type = 'button'; btnFile.className = 'btn icon sm';
  btnFile.innerHTML = iconSvg('file-text', 'ic-s');
  btnFile.title = '编辑此服务器上的文件';
  btnFile.addEventListener('click', (e) => { e.stopPropagation(); openFileEditor(s); });
  acts.append(btnFile);
  top.appendChild(acts);
  card.appendChild(top);

  // 地址行（整卡可点开终端）
  const addr = document.createElement('div');
  addr.className = 'srv-card-addr';
  const authTip = s.auth === 'privateKey' ? 'SSH 私钥认证' : '用户名密码认证';
  addr.textContent = `${s.username}@${s.host}:${s.port}`;
  addr.title = `${authTip} · 点击打开终端`;
  card.appendChild(addr);

  // 分组 · 备注行
  const noteLine = document.createElement('div');
  noteLine.className = 'srv-card-note';
  noteLine.textContent = groupOf(s) + (s.note ? ' · ' + s.note : '');
  noteLine.title = noteLine.textContent;
  card.appendChild(noteLine);

  // 底部：标签（最多 3 个）+ 本机命令数 + 终端提示
  const bottom = document.createElement('div');
  bottom.className = 'srv-card-tags';
  const tagList = s.tags || [];
  tagList.slice(0, 3).forEach((t) => bottom.appendChild(coloredTagEl(t)));
  if (tagList.length > 3) {
    const more = document.createElement('span');
    more.className = 'tagc';
    more.textContent = '+' + (tagList.length - 3);
    more.title = tagList.slice(3).join('、');
    bottom.appendChild(more);
  }
  const openHint = document.createElement('span');
  openHint.className = 'srv-card-open';
  openHint.innerHTML = iconSvg('terminal', 'ic-s');
  if ((s.commands || []).length) {
    openHint.appendChild(document.createTextNode(`${s.commands.length} 指令`));
  }
  openHint.style.marginLeft = 'auto';
  bottom.appendChild(openHint);
  card.appendChild(bottom);

  card.addEventListener('click', (e) => {
    if (e.target.closest('button, input, .star-btn')) return;
    if (batchMode) { toggleBatchSel(s.id, !batchSelected.has(s.id)); return; }
    openServerConsole(s);
  });
  card.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      if (batchMode) toggleBatchSel(s.id, !batchSelected.has(s.id));
      else openServerConsole(s);
    }
  });
  return card;
}

/* ================= 服务器终端抽屉（卡片点击打开） ================= */
// 占位符替换：{{date}} / {{date-N}}（T-N 天）/ {{datetime}} / {{time}}
function fillPlaceholders(cmd) {
  if (!cmd || cmd.indexOf('{{') < 0) return cmd;
  const p2 = (n) => String(n).padStart(2, '0');
  return cmd.replace(/\{\{\s*(date|datetime|time)(?:\s*-\s*(\d+))?\s*\}\}/g, (whole, kind, off) => {
    const d = new Date();
    if (off) d.setDate(d.getDate() - parseInt(off, 10));
    const date = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
    const time = `${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`;
    if (kind === 'date') return date;
    if (kind === 'datetime') return date + ' ' + time;
    return time;
  });
}

let scConsole = null; // 当前抽屉里的 { input, consoleBox }
function openServerConsole(s) {
  $('sc-title-text').textContent = s.name;
  const body = $('sc-body');
  body.innerHTML = '';
  scConsole = null;
  const cw = document.createElement('div');
  cw.className = 'console-wrap';

  // 上下文头：连接状态点 + 地址（点击复制）
  const ctx = document.createElement('div');
  ctx.className = 'console-ctx';
  const dot = document.createElement('span');
  dot.className = 'dot'; dot.dataset.status = s.id; dot.title = '未检测——执行命令时才建立连接';
  ctx.appendChild(dot);
  const addr = document.createElement('span');
  addr.className = 'mono';
  addr.textContent = `${s.username}@${s.host}:${s.port}`;
  addr.style.cursor = 'copy';
  addr.title = '点击复制连接地址';
  addr.addEventListener('click', async () => {
    const ok = await copyText(`${s.username}@${s.host}:${s.port}`);
    toast(ok ? '已复制连接地址' : '复制失败', ok ? 'ok' : 'bad');
  });
  ctx.appendChild(addr);
  if (s.note) {
    const note = document.createElement('span');
    note.className = 'ctx-note';
    note.innerHTML = iconSvg('info', 'ic-s');
    note.dataset.tip = s.note;
    ctx.appendChild(note);
  }
  ctx.insertAdjacentHTML('beforeend', '<span style="flex:1"></span>');
  cw.appendChild(ctx);

  // 常用命令片：本机命令在前、全局在后；点击填充（占位符自动替换）
  const qbox = document.createElement('div');
  qbox.className = 'sc-qcmds';
  const addChip = (name, cmd) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'qcmd-chip';
    chip.textContent = name;
    chip.title = cmd;
    chip.addEventListener('click', () => {
      if (!scConsole) return;
      scConsole.input.value = fillPlaceholders(cmd);
      scConsole.input.focus();
    });
    qbox.appendChild(chip);
  };
  (s.commands || []).forEach((c) => addChip(c.name, c.cmd));
  fetch('/api/commands').then((r) => r.json()).then((d) => {
    (d.cmds || []).forEach((c) => addChip(c.name, c.cmd));
  }).catch(() => {});
  cw.appendChild(qbox);

  const cmdRow = document.createElement('div');
  cmdRow.className = 'console-cmd-row';
  const input = document.createElement('input');
  input.type = 'text'; input.className = 'input';
  input.placeholder = '命令，↑↓ 切换最近 5 条；如 df -h、uptime';
  input.autocomplete = 'off'; input.spellcheck = false;
  const btnRun = document.createElement('button');
  btnRun.type = 'button'; btnRun.className = 'btn primary icon';
  btnRun.innerHTML = iconSvg('play', 'ic-s');
  btnRun.title = '执行（Enter）';
  cmdRow.append(input, btnRun);
  cw.appendChild(cmdRow);

  const hint = document.createElement('div');
  hint.className = 'console-hint';
  hint.textContent = 'Enter 执行 · ↑↓ 切换最近 5 条命令 · 输出实时流式显示在下方';

  const consoleBox = document.createElement('div');
  consoleBox.className = 'console-block';
  consoleBox.style.display = 'none';

  cw.append(hint, consoleBox);
  body.appendChild(cw);
  scConsole = { input, consoleBox };
  $('sc-modal-mask').classList.add('open');

  // ---- 命令历史（最近 5 条，↑↓ 切换）----
  const hist = { list: (historyMap[s.id] || []).slice(), idx: -1, draft: '' };
  const remember = (cmd) => {
    const i = hist.list.indexOf(cmd);
    if (i >= 0) hist.list.splice(i, 1);
    hist.list.unshift(cmd);
    if (hist.list.length > 5) hist.list.length = 5;
    hist.idx = -1; hist.draft = '';
    historyMap[s.id] = hist.list.slice();
    fetch('/api/history', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverId: s.id, command: cmd }),
    }).catch(() => {});
  };
  const run = () => {
    const cmd = input.value.trim();
    if (!cmd) { input.focus(); return; }
    remember(cmd);
    input.value = '';
    runOnServer(s, cmd, consoleBox, input);
  };
  btnRun.addEventListener('click', run);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      run();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      if (!hist.list.length) return;
      if (hist.idx === -1) { hist.draft = input.value; hist.idx = 0; }
      else if (hist.idx < hist.list.length - 1) hist.idx++;
      input.value = hist.list[hist.idx];
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (hist.idx === -1) return;
      if (hist.idx > 0) { hist.idx--; input.value = hist.list[hist.idx]; }
      else { hist.idx = -1; input.value = hist.draft; }
    }
  });
  setTimeout(() => input.focus(), 60);
}
$('sc-close').addEventListener('click', () => {
  scConsole = null;
  $('sc-modal-mask').classList.remove('open');
});
$('sc-modal-mask').addEventListener('click', (e) => {
  if (e.target === $('sc-modal-mask')) {
    scConsole = null;
    $('sc-modal-mask').classList.remove('open');
  }
});

/* ================= 连接状态（按需检测） ================= */
function setDot(id, ok, text) {
  const dots = document.querySelectorAll(`[data-status="${id}"]`);
  if (!dots.length) return;
  const t = new Date().toLocaleTimeString();
  const tip = (ok ? `可用（${t}）` : `不可用（${t}）`) + (text ? '：' + text : '');
  dots.forEach((dot) => {
    dot.className = 'dot ' + (ok ? 'ok' : 'bad');
    dot.title = tip;
  });
  const txt = dots[0]._text;
  if (txt) { txt.textContent = ok ? '正常' : '异常'; txt.className = 'st-text ' + (ok ? 'ok' : 'bad'); }
}
async function testConnection(s, dot) {
  const dots = document.querySelectorAll(`[data-status="${s.id}"]`);
  dots.forEach((d) => { d.className = 'dot'; d.title = '检测中…'; });
  if (dots.length && dots[0]._text) { dots[0]._text.textContent = '检测中'; dots[0]._text.className = 'st-text testing'; }
  try {
    const r = await fetch('/api/status?serverId=' + encodeURIComponent(s.id));
    const d = await r.json();
    const t = new Date().toLocaleTimeString();
    const tip = d.ok ? `可用（${t}）` : `${d.error || '连接失败'}（${t}）`;
    dots.forEach((x) => { x.className = 'dot ' + (d.ok ? 'ok' : 'bad'); x.title = tip; });
    if (dots.length && dots[0]._text) { dots[0]._text.textContent = d.ok ? '正常' : '异常'; dots[0]._text.className = 'st-text ' + (d.ok ? 'ok' : 'bad'); }
  } catch (e) {
    dots.forEach((x) => { x.className = 'dot bad'; x.title = '后端不可达'; });
    if (dots.length && dots[0]._text) { dots[0]._text.textContent = '异常'; dots[0]._text.className = 'st-text bad'; }
  }
}

/* ================= 执行命令 + 流式输出 ================= */
function fmtMs(ms) {
  return ms >= 1000 ? (ms / 1000).toFixed(1) + 's' : ms + 'ms';
}

async function runOnServer(s, command, consoleBox, inputEl) {
  if (!command) { inputEl && inputEl.focus(); return; }

  consoleBox.style.display = '';

  const runHead = document.createElement('div');
  runHead.className = 'console-head';
  const cmdSpan = document.createElement('span');
  cmdSpan.className = 'console-cmd'; cmdSpan.textContent = '$ ' + command;
  const badge = document.createElement('span');
  badge.className = 'badge info'; badge.innerHTML = '<span class="spin"></span>运行中';
  const meta = document.createElement('span');
  meta.className = 'run-meta'; meta.textContent = new Date().toLocaleTimeString();
  runHead.append(cmdSpan, badge, meta);

  const out = document.createElement('pre');
  out.className = 'out';
  consoleBox.innerHTML = '';
  const outEmpty = document.createElement('span');
  outEmpty.className = 'out-empty';
  outEmpty.textContent = '等待输出…';
  out.appendChild(outEmpty);
  consoleBox.append(runHead, out);

  const stick = () => {
    const nearBottom = out.scrollHeight - out.scrollTop - out.clientHeight < 60;
    if (nearBottom) out.scrollTop = out.scrollHeight;
  };
  const ansiOut = createAnsiRenderer();
  const append = (text, cls) => {
    if (outEmpty.parentNode) outEmpty.remove();
    if (!cls) {
      out.appendChild(ansiOut.push(text));
    } else {
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = text;
      out.appendChild(span);
    }
    stick();
  };
  const setBadge = (cls, label) => { badge.className = 'badge ' + cls; badge.textContent = label; };
  const setMeta = (t) => { meta.textContent = t; };

  let resp;
  try {
    resp = await fetch('/api/run', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ serverId: s.id, command }),
    });
  } catch (e) {
    setBadge('danger', '请求失败');
    append('无法连接后端: ' + e.message + '\n', 'err');
    return;
  }

  if (!resp.ok) {
    let msg = 'HTTP ' + resp.status;
    try { const j = await resp.json(); msg = j.error || msg; } catch (_) {}
    setBadge('danger', '拒绝执行');
    append(msg + '\n', 'err');
    return;
  }

  const reader = resp.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const t0 = performance.now();

  const handle = (ev) => {
    switch (ev.type) {
      case 'stdout': append(ev.data); break;
      case 'stderr': append(ev.data, 'err'); break;
      case 'exit':
        if (ev.code === 0) setBadge('success', 'exit 0');
        else if (ev.code === null) setBadge('danger', '异常退出' + (ev.signal ? '(' + ev.signal + ')' : ''));
        else setBadge('danger', 'exit ' + ev.code);
        setMeta(fmtMs(ev.durationMs));
        setDot(s.id, true);
        break;
      case 'timeout':
        setBadge('warning', '超时终止');
        append('\n[仪表盘] 命令超时，已被终止\n', 'sys');
        setMeta(fmtMs(ev.durationMs));
        setDot(s.id, true);
        break;
      case 'error':
        setBadge('danger', '执行失败');
        append(ev.message + '\n', 'err');
        setMeta(fmtMs(performance.now() - t0));
        setDot(s.id, false, ev.message);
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
      try { handle(JSON.parse(line)); } catch (_) { /* 跳过坏行 */ }
    }
  }
}

/* ================= 可视化标签输入器（联想 + 小色片） ================= */
function makeTagInput(box, input) {
  const selected = [];
  const suggest = document.createElement('div');
  suggest.className = 'tag-suggest';
  box.appendChild(suggest);

  function renderChips() {
    box.querySelectorAll('.tagc').forEach((n) => n.remove());
    selected.forEach((t) => {
      box.insertBefore(coloredTagEl(t, true, (name) => {
        const i = selected.indexOf(name);
        if (i >= 0) selected.splice(i, 1);
        renderChips();
      }), input);
    });
  }

  function hideSuggest() { suggest.className = 'tag-suggest'; suggest.innerHTML = ''; }
  let hlIndex = -1;

  function renderSuggest() {
    const q = input.value.trim().toLowerCase();
    if (!q) { hideSuggest(); return; }
    const pool = allTags().filter((t) => !selected.includes(t) && t.toLowerCase().includes(q)).slice(0, 8);
    suggest.innerHTML = '';
    hlIndex = pool.length ? 0 : -1;
    if (pool.length) {
      pool.forEach((t, idx) => {
        const item = document.createElement('div');
        item.className = 'sg-item' + (idx === 0 ? ' hl' : '');
        item.dataset.tag = t;
        item.appendChild(coloredTagEl(t));
        const hint = document.createElement('span');
        hint.className = 'sg-new'; hint.textContent = '已有标签';
        item.appendChild(hint);
        item.addEventListener('mousedown', (e) => { e.preventDefault(); addTag(t); });
        suggest.appendChild(item);
      });
    }
    if (!selected.includes(q) && q.length <= 30) {
      const item = document.createElement('div');
      item.className = 'sg-item'; item.dataset.tag = q; item.dataset.isNew = '1';
      item.textContent = '＋ 新建标签 "' + q + '"';
      item.addEventListener('mousedown', (e) => { e.preventDefault(); addTag(q); });
      suggest.appendChild(item);
    }
    suggest.className = 'tag-suggest open';
  }

  function moveHl(delta) {
    const items = [...suggest.querySelectorAll('.sg-item')];
    if (!items.length) return;
    hlIndex = (hlIndex + delta + items.length) % items.length;
    items.forEach((it, i) => it.classList.toggle('hl', i === hlIndex));
    items[hlIndex].scrollIntoView({ block: 'nearest' });
  }

  function addTag(t) {
    t = String(t).trim().replace(/^#/, '');
    if (!t || selected.includes(t) || selected.length >= 12) return;
    selected.push(t);
    input.value = '';
    hideSuggest();
    renderChips();
    input.focus();
  }

  input.addEventListener('focus', renderSuggest);
  input.addEventListener('input', renderSuggest);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const hl = suggest.querySelector('.sg-item.hl');
      if (hl) addTag(hl.dataset.tag);
      else if (input.value.trim()) addTag(input.value);
    } else if (e.key === 'ArrowDown') { e.preventDefault(); moveHl(1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); moveHl(-1); }
    else if (e.key === 'Backspace' && !input.value && selected.length) {
      selected.pop(); renderChips();
    } else if (e.key === 'Escape') { hideSuggest(); }
  });
  document.addEventListener('click', (e) => { if (!box.contains(e.target)) hideSuggest(); });
  box.addEventListener('click', () => input.focus());

  return {
    getTags: () => [...selected],
    setTags: (arr) => { selected.length = 0; (arr || []).forEach((t) => selected.push(t)); renderChips(); },
  };
}
const tagInput = makeTagInput($('tag-box'), $('f-tags-input'));
