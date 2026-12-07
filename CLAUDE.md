# CLAUDE.md — KoalaServer

本地运行的 SSH 多服务器运维控制台：Express + ssh2 后端（`server.js`），**单文件 vanilla JS 前端**（`public/index.html`，无构建、无框架、离线可用——不要引入前端框架或构建步骤）。

## 常用命令

```bash
npm start          # 启动（默认 127.0.0.1:3000）
npm test           # 后端测试（46 项，自带模拟 SSH 目标机）

# UI 开发环境（独立数据目录 + 演示种子 + 回归）
DASH_DATA_DIR=/tmp/koala-dev-data DASH_PORT=3210 node server.js
node design/seed.mjs                     # 注入演示数据（端口 3210）
python3 design/regression.py             # 122 项 UI 功能回归（Playwright）
python3 design/shoot_review.py rN        # 截图到 design/screenshots/after/
```

## ⚠️ 前端改动必读（按顺序）

1. **先读 `DESIGN.md`**——设计理念、tokens、组件规范、禁止事项全在里面。
2. **样式/结构改动改 `design/build/` 分片再拼装**，不要直接改 `public/index.html`：
   ```bash
   cat design/build/p1_head.html design/build/p2_css2.css design/build/p3_shell.html design/build/p4_modals.html design/build/p5_js1.js design/build/p6_js2.js design/build/p7_js3.js design/build/p8_js4.js > public/index.html
   ```
3. **遵循 frontend-design skill**（refined minimalism 路线：克制、精密、开发者工具风格；禁止营销站视觉）。
4. **优先复用已有组件**（见 `DESIGN.md` 第 5 节 + 打开 `#/design` 路由的 Design System Gallery）；新组件先进 Gallery 再进业务页。
5. **改动后用 web-design-guidelines skill**（`.agents/skills/web-design-guidelines/`）审查 a11y/交互清单。
6. **条件允许时用 Playwright 打开真实页面**截图核对（1280/1440/1920/390 四档），不要只看代码。
7. **保持全站视觉一致性**——新页面不得自创色彩/字号/圆角/组件形态。
8. 改完必须跑：`python3 design/regression.py`（UI 回归）+ `npm test`（后端），全绿才算完成。

## 硬约束

- 不删除/绕过任何既有业务功能、API、权限校验（DASH_TOKEN）与数据逻辑。
- UI 图标一律 Lucide（`iconSvg()`），**禁止 emoji 做图标**；标签一律中性灰，色彩只表达状态语义。
- 不虚构监控数据（当前无 agent 常驻采集，服务器状态是按需检测的）。
- 中英混排注意基线协调；数字/时间/IP/命令用等宽 + tabular-nums。
- `data/` 目录是用户数据（加密凭证），永不提交、永不删除。
