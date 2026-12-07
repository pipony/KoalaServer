# Design Research — KoalaServer UI/UX 重构

> Phase 2 产出。基于对 Linear、Vercel Geist、Beszel、Railway、Raycast、Sentry、shadcn/ui、Tremor 的实际调研
> （Beszel 官方截图已存 `design/references/`，Geist 官方文档与 Linear 官网已实际抓取）。
> 调研日期：2026-12-05

## 1. 参考产品逐项研究

### 1.1 Linear（主基调：整体视觉语言）

实际抓取 linear.app：theme-color `#08090a`（近黑但非纯黑），Inter Variable 字体，极克制的色彩。

值得借鉴的设计细节：

| 细节 | 具体做法 | 应用到本项目 |
|---|---|---|
| 侧边栏 | 紧凑（~220px）、图标+文字、低对比度未选中态、选中态仅用浅色背景+稍亮文字，不用彩色底 | 侧边栏导航项 13px、图标 16px 线性、active 用 `--bg-3` 底色而非蓝色 |
| 列表 | 行高紧凑（~36-40px）、hover 才显示操作按钮、次要信息用 muted 色 12px | 服务器列表、流水线列表、告警列表全部采用"行式布局 + hover 操作" |
| 标题层级 | 页面标题 14-16px 中等字重，不用大标题；靠留白与分割线分区 | 各页 header 统一：标题 15px/600 + 说明文字 12px muted |
| 状态色 | 只用于状态（绿=正常、橙=警告、红=异常），大面积保持中性灰 | 全站唯一强调色 + 三态语义色 |
| 键盘 | Cmd+K 命令面板是核心交互 | 引入 Command Palette（搜服务器/页面/流水线/操作） |
| 动效 | 120-150ms ease，只做淡入淡出和轻微位移，无夸张入场 | 全局 transition 120ms，prefers-reduced-motion 支持 |

### 1.2 Vercel / Geist（基础设施状态展示 + 设计系统方法论）

实际抓取 vercel.com/geist/colors。核心收获是 **10 级色阶的语义分工**：

- Scale 1-3：组件背景（默认/hover/active）
- Scale 4-6：边框（默认/hover/active）
- Scale 7-8：高对比背景（如主按钮）
- Scale 9-10：文字（次要/主要）
- 背景：Background 1（页面）/ Background 2（次级面板），"Background 2 只在需要微妙区分时使用"
- 阴影保持半透明（translucent），不产生灰晕
- "Draw each border once"——分割线不与边框重叠叠加

应用到本项目：建立 `--bg-1 → --bg-4` 四级背景 + `--border-1/2` 两级边框 + `--text-1/2/3` 三级文字，全部来自同一灰度轴。

Vercel 部署列表的展示方式（状态点 + 环境 badge + 相对时间 + 提交信息单行）直接适用于流水线运行历史。

### 1.3 Beszel（紧凑型服务器监控 —— 最直接的对标）

实际分析官方 dashboard.png 与 system-full.png（已存 references/）：

**仪表盘（All Systems 页）——教科书级"密集而平静的运维表格"：**
- 顶部窄导航：logo + Ctrl K 全局搜索 + 右侧图标按钮
- 页头：大标题 + muted 辅助说明（"Updated in real time..."）+ Filter 输入框 + Columns 列定制
- **单一密集表格**：System | CPU | Memory | Disk | Net | Agent，无卡片、无阴影
- 每行：状态点 → 主机名（等宽感）→ **"百分比数字 + 细进度条"配对** → Net 单值 → 版本号 + 绿点
- 进度条按阈值变色（正常绿、>阈值橙），异常行一眼跳出
- 约束：无 sparkline，用密度换图表，点击行进入详情
- 色彩极度克制：近黑背景 + 语义色（绿/橙），无装饰性品牌色

**系统详情页：**
- 页头 chips：状态点 + host/型号/uptime/kernel/CPU，用细分隔线隔开
- 2 列图表网格：面积图 + 半透明填充 + 仅水平网格线 + 自适应单位
- 每图标题 + 一句 muted 描述（"Average system-wide CPU utilization"）
- Tooltip 列出全部序列按值排序
- 时间范围选择器是页级控件，不按图重复

### 1.4 Railway（节点画布/拓扑）

实际分析 railway.com 官方 hero：深色点阵网格画布、圆角矩形节点、虚线连接线 + 发光端点、节点内含服务图标+状态+部署来源。

应用到流水线：编辑器保持"列式 CI/CD 布局"（本项目模块=列的模型与 GitHub Actions 更接近，且信息密度更高），但借鉴其**节点状态可视化**（运行中=呼吸边框、成功=绿点、失败=红点）和克制的画布背景（点阵网格可选项）。

### 1.5 Raycast（命令面板交互）

- Cmd+K 唤起、居中浮层、大输入框、分组结果（导航/服务器/流水线/操作）、键盘上下选择 + Enter 执行、ESC 关闭、⌘+数字快捷
- 搜索框内嵌 kbd 提示（`⌘K`）

### 1.6 Sentry + Linear Issues（告警管理）

- 告警列表按"未处理优先"排序，每行：级别图标 + 标题 + 影响对象 + 首次/最近时间 + 计数
- 同源聚合显示 "×6" 计数徽章
- 已确认项降透明度而非删除
- 详情用侧滑面板（Drawer）而非跳页，减少上下文丢失

### 1.7 shadcn/ui + Tremor（组件规范）

- shadcn：中性色起底、语义色变量（destructive/warning）、组件状态完整（hover/focus/disabled）、Tabs 用下划线式或分段式、Dialog/Sheet 统一
- Tremor：图表色板 6-8 色、area/line 图网格线极淡、legend 用色点+文字、数值 tabular-nums

## 2. 现有 UI 的核心问题（Phase 1 审计结论）

基于 Playwright 真实截图（`design/screenshots/before/`）+ 代码审查：

1. **Emoji 图标泛滥**（🖥️🧵⏰🔔🐨⚙⚡📄📦📤📥📝🕘▶⏹✕⟳📋…）——专业感最大破坏点，跨平台渲染不一致，无法统一尺寸/颜色/线宽
2. **色彩语义混乱**：标签系统 6 色随机分配 + 蓝色主色 + 3 态色同时出现，一屏 6+ 种彩色标签，状态与装饰不分
3. **卡片网格信息密度低**：每服务器一张 430px+ 大卡片，大部分空间是空的命令输入框；10 台机器需要滚动 2-3 屏，无法一屏掌握全局
4. **无全局概览**：仪表盘不能回答"整体如何/哪里异常/下一步做什么"，只是命令执行器的堆叠
5. **按钮无层级**：每张卡片/每个区块 5+ 个等权重按钮（编辑/复制/历史/运行/删除），删除无危险色无确认
6. **排版层级弱**：19px 标题 + 13-14px 正文 + 大量 12.5px 混用，字重层级不清；数字非等宽，刷新时抖动
7. **侧边栏太宽且空**（212px 只放 4 项）；无全局搜索；工具栏按钮 7 个全铺开
8. **流水线列表**：每卡只有 2 行有效信息却占大面积；`@空` 占位符直接暴露；cron 原文显示无人性化翻译
9. **告警中心**：三区块标题平铺、说明文案堆在标题括号里像注释；事件无筛选
10. **弹窗嵌套深**（目标选择子弹窗 z-index 120 盖住宿主）、表单无 focus ring 规范、无 skeleton/空态设计
11. **无浅色模式**；深色层次仅 3 级灰度不够细腻
12. **中英混排**：字体栈无 system-ui 前导，中文 PingFang 与西文混排基线跳动

## 3. 设计方向决策（Phase 3 产出，先记录结论）

**最终方向：Linear Minimal 为骨架 × Beszel 数据密度为血肉（"Calm Ops Console"）**

理由：
- 本产品是**每天长时间盯着的运维控制台**，首要诉求是"一屏掌握全局、异常一眼跳出"，Beszel 的表格化密度已被验证最适合服务器列表
- 用户审美预期由 Linear 定义（克制、精致、低干扰），侧边栏/排版/交互细节全面向其看齐
- 不采用 Railway 全画布方案：本产品流水线模型是"模块串行+模块内并行"（线性 CI/CD），列式编辑器信息效率更高；画布只借鉴其状态可视化语言
- 不采用 Observability Pro（大量统计卡片）方案：当前数据模型（无 agent 常驻采集，指标按需探测）支撑不起实时监控大屏，卡片化反而降低密度

三方向原型对比（Phase 5 在仪表盘上执行局部对比后确认）见 `design/reviews/`。

## 4. 具体可执行的设计规则（从研究导出）

### 色彩（深色为主，同时建浅色）

- 中性轴 10 级（Geist 方法论），本项目用 6 级落地：bg-1(页面) bg-2(面板) bg-3(hover) bg-4(高对比)；border-1/2；text-1/2/3
- 唯一强调色：`#5e6ad2`（Linear 系靛蓝）→ 按钮/链接/选中态/焦点环
- 语义色：success `#4cb782`、warning `#f5a623`、danger `#e5484d`（均为中等饱和、深浅模式各调）
- 标签色降为"低饱和前景色 + 透明底"小片，不再使用 6 色随机胶囊

### 排版

- 字体栈：`-apple-system, "SF Pro Text", Inter, "PingFang SC", "Microsoft YaHei", sans-serif`；等宽 `"SF Mono", ui-monospace, "JetBrains Mono", Menlo, monospace`
- 层级：页面标题 15px/600；区块标题 13px/600；正文 13px/400；次要 12px；辅助 11px（仅徽章/时间戳）
- 所有数值/时间/IP/命令 = 等宽 + `font-variant-numeric: tabular-nums`

### 形状与间距

- 4px 基数；圆角 6px（控件）/ 8px（卡片/弹窗）；边框 1px border-1
- 阴影仅弹窗与下拉（一层半透明），卡片靠边框分区不加阴影

### 图标

- Lucide 线性图标，16px（导航/行内）/ 14px（按钮内），1.5px 线宽，currentColor
- 全站替换 emoji；品牌名可保留文字 logo "Koala" + 考拉剪影小标

### 组件清单（Design System 必须覆盖）

Button(primary/secondary/ghost/danger + sizes) · Input/Select/Textarea · Tag/Chip · Badge(状态) · StatusDot · Tabs(下划线式) · Table(行 hover/密度) · Modal · Drawer(右侧滑) · Dropdown/OverflowMenu · Tooltip · CommandPalette · EmptyState · Skeleton · Kbd · Sparkline · ProgressBar · SegmentedControl · Switch · Toast

## 5. 各页面重构要点（结论先行）

| 页面 | 布局决策 |
|---|---|
| 仪表盘 | 顶部概览条(4 项紧凑统计: 总数/异常/运行中/最近告警，文字型非卡片) + **表格化服务器列表**（名称/分组/标签/CPU/内存/磁盘/网络/状态/操作 hover），分组作分段；行点击展开命令控制台（原地展开，非跳页） |
| 流水线列表 | 行式列表：名称+步骤流摘要+cron 人性化+告警标记 | 溢出菜单收纳低频操作 |
| 流水线编辑 | 保持列式，规范间距/字阶/组件，模块连接用箭头线 |
| 定时任务 | 紧凑表格：类型/名称/表达式+翻译/下次执行/状态/开关 |
| 告警中心 | Tabs(未确认/已确认/规则) + 事件行(级别点+标题+对象+计数+时间) + Drawer 详情 |
| 弹窗体系 | 统一 Modal/Drawer 底座；目标选择器从子弹窗改为 Drawer |
