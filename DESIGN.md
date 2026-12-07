# KoalaServer 设计规范（DESIGN.md）

> v0.2 · 2026-12-05 · "Calm Ops Console"
> **任何 Agent / 开发者在修改本项目前端之前必须先读完本文档。**

## 1. 设计理念

面向运维工程师的**每天 8 小时使用的本地控制台**。设计目标按优先级：

1. **一屏掌握全局**——打开仪表盘 3 秒内回答：整体如何？哪里异常？下一步做什么？
2. **高频操作零绕路**——执行命令、复制地址、确认告警、启停任务都是 1 次点击。
3. **克制与安静**——正常状态低调，异常状态突出；色彩只表达语义，不做装饰。
4. **密度优先于留白**——参考 Beszel 的表格密度，而非营销站的大卡片。

产品辨识度来自三件本项目独有的东西：**行内展开终端**（点服务器行原地展开黑底流式终端）、**步骤流可视化列表**（流水线行内直接看到模块结构）、**⌘K 命令面板**（Raycast 式全局入口）。

## 2. 参考产品（为何这样设计）

| 产品 | 借鉴点 | 落地位置 |
|---|---|---|
| Linear | 侧栏导航、下划线 Tab、中性标签、13px 排版、120ms 动效 | 应用壳、全部列表页 |
| Vercel Geist | 10 级灰阶语义分工（背景 1-4 / 边框 1-2 / 文字 1-3） | Design Tokens |
| Beszel | 高密度服务器表格、"数字+状态点"、Ctrl+K | 仪表盘表格 |
| Raycast | 命令面板（分组、键盘导航、⌘K） | Command Palette |
| Railway | 节点状态可视化语言（运行/成功/失败/跳过四态） | 流水线运行弹窗、步骤徽章 |
| Sentry | 事件聚合计数、点开即确认、已确认降透明度 | 告警中心 |

研究详情见 `design/research.md`。

## 3. Design Tokens

单一来源：`public/index.html` 内 `:root` / `[data-theme="light"]`（与 `design/design-tokens.json` 同步维护）。

### 3.1 色彩（深色默认）

| Token | 深色值 | 用途 |
|---|---|---|
| `--bg-1` | `#0e0f13` | 页面底色 |
| `--bg-2` | `#13151a` | 侧栏 / 面板 / 弹窗 |
| `--bg-3` | `#191c23` | 输入框 / hover / 表格悬浮 |
| `--bg-4` | `#22252e` | 高对比背景（active / segmented 选中） |
| `--border-1` | `#24272f` | 默认边框 / 分割线 |
| `--border-2` | `#32363f` | hover 边框 |
| `--text-1` | `#e8eaed` | 主文字（≥12:1） |
| `--text-2` | `#9aa0ac` | 次要文字 |
| `--text-3` | `#7f8693` | 辅助文字（≥4.5:1，WCAG AA 达标） |
| `--text-4` | `#565b66` | 占位符 / 最弱提示 |
| `--accent` | `#5e6ad2` | **全站唯一强调色**（按钮/链接/选中/焦点） |
| `--success` | `#4cb782` | 成功 / 正常（仅状态） |
| `--warning` | `#e5a644` | 警告 / 超时 / 星标（仅状态） |
| `--danger` | `#e5484d` | 失败 / 异常 / 未确认告警（仅状态） |
| `--info` | `#64a3f5` | 运行中（仅状态） |

**铁律：**
- 标签（tagc/chip）一律中性灰，**不按标签名发颜色**。
- 彩色只出现在：状态徽章、状态点、语义文字。一个页面同时可见的彩色元素应 ≤ 3 种语义。
- 浅色主题逐一重调（见 tokens JSON），不使用简单反转。

### 3.2 排版

- 字体：`--font-sans`（系统栈 + PingFang SC），`--font-mono`（SF Mono/ui-monospace + PingFang SC）
- 层级：页面标题 16/600 → 区块标题 13.5/600 → 正文 13/400 → 次要 12 → 辅助 11（仅徽章/时间戳）
- **所有 IP、命令、路径、时间、数字 = 等宽 + `font-variant-numeric: tabular-nums`**（`.mono` / `.num`）

### 3.3 形状 / 间距 / 动效

- 圆角：控件 6px（`--radius-m`），卡片/弹窗 8px，小片 4px。**不使用 >10px 圆角**（品牌 logo 除外）。
- 间距 4px 基数；页面 wrap 最大 1280px，padding 24px。
- 动效 120ms ease（`--dur`）；仅 opacity/transform/background/border-color；`prefers-reduced-motion` 全局降级。
- 阴影仅弹窗/下拉/命令面板一层半透明；卡片靠边框分区。
- Z-index 层级：dropdown 200 → drawer 300 → modal 400 → submodal 500 → palette 600 → toast 700。

## 4. 页面布局规范

### 全局 App Shell
- 侧栏 224px：品牌 → ⌘K 搜索触发器 → 导航（Lucide 图标 16px + 13px 文字，active = bg-4 + 左侧 2px accent 条）→ 常规（主题/关于）。告警徽标红色小胶囊。
- 页面头：`h1` 16px + page-desc 12px + 右侧 actions（主操作 primary，次操作 ghost，工具收 ⋯ 菜单）。
- 每页结构：`page-head → 统计条/Tab → 列表主体`，`wrap` 居中。

### 各页面
| 页面 | 布局 | 要点 |
|---|---|---|
| 服务器 | 统计条（文字型，告警红字可点）→ 工具行（分组 Tab + 标签 chips）→ **表格**（状态/名称/地址/分组/标签/操作） | 行点击展开**行内终端**（黑底 #090a0d、chrome=状态点+名称+地址+收起、左 2px accent 锚点）；未检测=空心点无文字；按分组聚簇排序 |
| 流水线 | 行式列表：名称(260px 定宽)+步骤流+上次执行徽章(可点进历史)+下次运行+操作 | 失败徽章红色可点直达历史；低频操作收 ⋯ |
| 流水线编辑 | 顶部表单 2 列 + 模块列横向滚动（400px/列，连接线箭头） | 步骤卡：seg 类型切换/命令/路径/条件/超时重试/预设 |
| 定时任务 | 表格：类型徽章/名称/计划(人性化+原文)/下次(绝对+相对)/说明/操作(编辑+启停) | 目标显示真名（分组/标签名），不暴露 "@1标签" 计数语法 |
| 告警中心 | 3 Tab（事件/规则/流水线开关）→ 事件行（红左条+级别点+来源+×N+时间+**行内确认按钮**） | 详情用右侧 Drawer（点开即确认）；清空入菜单+确认 |

## 5. 组件规范（Design System Gallery：`#/design` 路由）

| 组件 | 类名 | 规范 |
|---|---|---|
| 按钮 | `.btn` (+primary/ghost/danger/sm/icon) | 30px 高，12.5px；icon 按钮必须有 title/aria-label |
| 输入 | `.input/.select/.textarea` | 30px 高；focus = accent 边框 + 2px 光环 |
| 徽章 | `.badge` (success/danger/warning/info/accent/neutral) | 11px 胶囊；**状态四态全局唯一**：成功/失败/运行中/未运行 |
| 状态点 | `.dot` (ok/bad/warn/run + pulse) | 8px；告警未确认用 bad+pulse |
| 标签 | `.tagc` / `.chip` | 中性灰；chip active = 反色 |
| Tab | `.tabs > .tab` | 下划线式，active = 文字-1 + 底边框 |
| 表格 | `.tbl` | th 11.5 灰小写；行 hover bg-2；操作列 hover 才显示（cell-actions） |
| 弹窗 | `.mask > .modal` | 620-960px；head 图标+标题+关闭；ESC 可关 |
| 抽屉 | `.drawer-mask > .drawer` | 右侧 520px；用于详情类（告警事件） |
| 菜单 | `.menu > .menu-item` | min-width 180；危险项红 |
| 命令面板 | `.palette` | 560px；分组+键盘导航+底部快捷键提示 |
| 空态 | `.empty` | 图标 + 主文案 + hint；**每个列表必须有** |
| 骨架/加载 | `.skeleton` / `.spin` | 加载中文案以 `…` 结尾 |
| Toast | `.toast` | 右下角，2.2s 自动消失，aria-live |
| Switch | `.switch` | 30×18；用于流水线告警开关 |
| Segmented | `.seg` | 用于二选一切换（命令/写文件、单个/批量） |
| 搜索框 | `.dash-search` | 服务器页工具条：图标+无边框输入，focus-within 提边 |
| 分组分区 | `.dash-group` / `.dash-group-head` | 服务器卡片按分组分区：小标题（名称+台数+chevron）点击折叠/展开，状态存 localStorage；仅一个分组时不显示标题 |
| 筛选弹层 | `.filter-pop` | 星标开关 + 分组单选（`.fp-g`）+ 标签多选；已生效条件以 `.chip active` 回显在工具条下方，点击移除 |
| 批量操作条 | `.batch-bar` | sticky；已选计数 + 执行命令/编辑文件/退出；卡片批量态 `.srv-card.batchable`（勾选框 + selected 用 accent） |
| 工具卡 | `.tool-card` | 其他工具页入口：图标+名称+描述+右向箭头，hover 提边 |
| 断点确认条 | `.pr-confirm` | 运行弹窗内 warning 边框暂停条：标题 + 摘要（mono）+ 继续/终止 |
| 操作记录行 | `.ops-row` | 时间(等宽) + 类型徽章 + 目标 + 摘要 + 来源小标签（`.ops-src`） |
| 对比差异标记 | `.dl-del/.dl-add` | 行级 diff：A 独有=删除线红、B 独有=绿；一致行折叠为「⋯ N 行一致」 |
| SQL 对比表格 | `.sql-tbl` | mysql `-e` 的 TSV 输出自动识别为表格：双表并排、按整行 diff 着色（`.row-del/.row-add`）、首行吸顶表头 |
| 结果高亮 mark | `mark` | 命中文字**黄色背景**（深色 rgba(250,204,21,.5) / 浅色 #fde047），全局唯一高亮形式 |

## 6. 数据可视化规范

- 当前无 agent 常驻采集，**不虚构 CPU/内存/网络数据**；资源指标列待后端支持后按 Beszel 模式（数字+细进度条+阈值变色）加入。
- 运行状态可视化：节点徽章四态（running=info 边框 / ok=success / fail=danger+底色 / skip=删除线+40% 透明）。
- ANSI 输出：xterm 16 色板 + 256/RGB 内联；终端底 `#090a0d`（浅色主题同样深底）。

## 7. 交互规范

- **键盘**：⌘K/Ctrl+K 面板（↑↓/Enter/Esc）；终端 ↑↓ 历史；ESC 关闭最上层弹窗；全局 :focus-visible 2px accent 环。
- **破坏性操作**（删除/清空）一律 confirm + danger 色。
- **高频路径**：地址点击即复制（toast 反馈）；失败徽章直达运行历史；事件行内确认；定时项行内启停。
- Tooltip：`data-tip` 属性，悬停 350ms 延迟出现。
- 触屏：`touch-action: manipulation`；弹窗/抽屉 `overscroll-behavior: contain`。
- 刷新稳定性：表格数值 tabular-nums；异步数据（上次执行/下次运行）先占位后填充，不重排。

## 8. 禁止事项（改代码前自查）

1. ❌ 引入 emoji 作为 UI 图标（全部用 Lucide `iconSvg()`）
2. ❌ 标签/分类使用彩色（色彩=状态语义专用）
3. ❌ 大圆角(>10px)、大阴影、玻璃拟态、渐变横幅、紫色系渐变
4. ❌ 卡片套卡片；为统计数字添加彩色大图标容器
5. ❌ 在业务页面硬编码色值/字号/圆角（一律 var(--token)）
6. ❌ 无空态/无加载态的列表；不写 `transition: all`
7. ❌ 低于 4.5:1 的正文/次要文字对比度（改 token 前跑对比度检查）
8. ❌ 删除既有业务功能来"简化"界面
9. ❌ 页面各自为政的组件形态（新组件先进 Gallery 再用）

## 9. Skills 使用要求（开发流程）

1. **改任何前端前**：读完本 DESIGN.md + 打开 `#/design` 对照组件。
2. **新组件/新页面**：遵循 frontend-design skill 的"refined minimalism"路线——克制、精密、中英协调；禁止营销风格。
3. **审查**：用 `web-design-guidelines` skill（`.agents/skills/`，规则在 references/command.md）对改动文件跑一遍 a11y/交互清单。
4. **视觉验证**：本地起 dev 实例（`DASH_PORT=3210 DASH_DATA_DIR=/tmp/koala-dev-data node server.js` + `node design/seed.mjs`），用 Playwright 截图（`design/shoot_review.py`）对照 1280/1440/1920/390 四档。
5. **回归**：跑 `python3 design/regression.py`（31 项 UI 驱动的功能回归）+ `npm test`（29 项后端测试）。
6. 截图存 `design/screenshots/after/`，评审记录存 `design/reviews/`。

## 10. UI 验收流程

每个页面改动走四步：

1. **构建检查**：`node -e` 提取 `<script>` 语法校验（见 design/build 拼装流程）
2. **功能回归**：`python3 design/regression.py` 全绿
3. **视觉审查**：截图 → 对照第 8 节禁止清单 + "这像成熟商业产品还是模板？"自问
4. **对比度**：新颜色跑 WCAG 检查（≥4.5:1）

## 11. 构建说明（重要）

`public/index.html` 由 `design/build/` 8 个分片拼装（p1 tokens/CSS 基础 → p2 页面 CSS → p3 壳 → p4 弹窗 → p5-p8 JS）。**修改样式请改 build 分片再拼装**，不要直接改 index.html：

```bash
cat design/build/p1_head.html design/build/p2_css2.css design/build/p3_shell.html \
    design/build/p4_modals.html design/build/p5_js1.js design/build/p6_js2.js \
    design/build/p7_js3.js design/build/p8_js4.js > public/index.html
```
