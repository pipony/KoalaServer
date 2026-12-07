"""Functional regression: drive all core business flows through the new UI."""
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:3210'
PASS, FAIL = [], []

def check(name, cond):
    (PASS if cond else FAIL).append(name)
    print(('✓ ' if cond else '✗ ') + name)

with sync_playwright() as p:
    b = p.chromium.launch(headless=True)
    page = b.new_page(viewport={'width': 1440, 'height': 900})
    errs = []
    page.on('pageerror', lambda e: errs.append(str(e)))
    page.goto(BASE + '#/dashboard'); page.wait_for_timeout(1000)

    # 1. 服务器管理：打开弹窗、新增表单、提交
    page.click('#btn-manage'); page.wait_for_timeout(400)
    check('服务器管理弹窗打开', page.locator('#modal-mask.open').count() == 1)
    page.click('#btn-new-server'); page.wait_for_timeout(200)
    page.fill('#f-name', '回归-测试机')
    page.fill('#f-host', '10.9.9.9')
    page.fill('#f-username', 'root')
    page.fill('#f-password', 'x')
    page.click('#btn-submit'); page.wait_for_timeout(800)
    check('新增服务器成功', '回归-测试机' in page.locator('#srv-rows').inner_text())

    # 2. 编辑服务器
    row = page.locator('.srv-row', has_text='回归-测试机').first
    row.locator('button[aria-label="编辑"]').click(); page.wait_for_timeout(300)
    check('编辑表单预填', page.input_value('#f-host') == '10.9.9.9')
    page.fill('#f-name', '回归-测试机2')
    page.click('#btn-submit'); page.wait_for_timeout(800)
    check('编辑保存成功', '回归-测试机2' in page.locator('#srv-rows').inner_text())

    # 3. 删除服务器
    page.on('dialog', lambda d: d.accept())
    row = page.locator('.srv-row', has_text='回归-测试机2').first
    row.locator('button[aria-label="删除"]').click(); page.wait_for_timeout(800)
    check('删除成功', '回归-测试机2' not in page.locator('#srv-rows').inner_text())
    page.click('#modal-close'); page.wait_for_timeout(300)

    # 4. 服务器卡片 + 终端抽屉 + 命令执行（连不上的演示机，应显示错误徽章=执行流程通）
    page.locator('.srv-card', has_text='生产-web1').first.click(); page.wait_for_timeout(500)
    inp = page.locator('#sc-modal-mask.open input.input')
    check('卡片打开终端抽屉', inp.is_visible())
    inp.fill('echo hello')
    inp.press('Enter'); page.wait_for_timeout(2500)
    badge_text = page.locator('#sc-body .console-head .badge').first.inner_text() if page.locator('#sc-body .console-head .badge').count() else ''
    check(f'命令执行流程有结果反馈（{badge_text}）', badge_text != '')
    page.click('#sc-close'); page.wait_for_timeout(300)

    # 4b. 星标：切换后整卡边缘变黄（.starred 类）；卡片不再有复制按钮
    card = page.locator('.srv-card', has_text='生产-web1').first
    before = 'starred' in (card.get_attribute('class') or '')
    card.locator('.star-btn').click(); page.wait_for_timeout(500)
    after = 'starred' in (card.get_attribute('class') or '')
    check('星标切换整卡边缘变黄', before != after)
    card.locator('.star-btn').click(); page.wait_for_timeout(500)  # 还原
    check('卡片无复制按钮', card.locator('button[title="复制连接地址"]').count() == 0)

    # 5. 搜索框（名称 / IP / 标签模糊搜索）
    page.fill('#dash-search', 'mysql'); page.wait_for_timeout(400)
    rows = page.locator('.srv-card').count()
    check(f'搜索 mysql 生效（{rows} 张卡片）', rows == 2)
    page.fill('#dash-search', '10.0.1'); page.wait_for_timeout(400)
    check('按 IP 搜索生效', page.locator('.srv-card').count() >= 1)
    page.fill('#dash-search', ''); page.wait_for_timeout(300)
    check('清空搜索恢复全部', page.locator('.srv-card').count() >= 10)

    # 5b. 按分组分区展示 + 小标题折叠/展开（状态记忆）
    check('按分组分区展示', page.locator('.dash-group').count() == 4)
    check('分区标题含分组名与数量', '生产环境' in page.locator('.dash-group-head').first.inner_text())
    page.locator('.dash-group-head', has_text='预发环境').click(); page.wait_for_timeout(300)
    check('点击标题折叠该分组', page.evaluate(
      "(() => { const h = [...document.querySelectorAll('.dash-group-head')].find((x) => x.textContent.includes('预发环境'));"
      + " return !!(h && h.parentElement.classList.contains('collapsed')); })()"))
    check('折叠后该组卡片隐藏（剩 8 张）', page.locator('.srv-card:visible').count() == 8)
    page.reload(); page.wait_for_timeout(900)
    check('折叠状态刷新后保持', page.locator('.srv-card:visible').count() == 8)
    page.locator('.dash-group-head', has_text='预发环境').click(); page.wait_for_timeout(300)
    check('再次点击展开（回到 10 张）', page.locator('.srv-card:visible').count() == 10)

    # 6. 筛选弹层：星标开关 + 分组单选 + 标签多选 + 已生效 chips 回显
    page.click('#btn-dash-filter'); page.wait_for_timeout(300)
    check('筛选弹层打开', page.locator('.filter-pop').count() == 1)
    check('弹层含星标开关', page.locator('.filter-pop .check input[type="checkbox"]').count() == 1)
    page.locator('.filter-pop .fp-g', has_text='生产环境').click(); page.wait_for_timeout(400)
    check(f'分组筛选生效（{page.locator(".srv-card").count()} 张卡片）', page.locator('.srv-card').count() == 5)
    # 弹层保持打开：直接继续选标签（多选）
    page.locator('.filter-pop .chips-row .chip', has_text='mysql').click(); page.wait_for_timeout(400)
    active = page.locator('#dash-filter-active').inner_text()
    check('已生效筛选 chips 回显', 'mysql' in active and '生产环境' in active)
    page.click('#btn-clear-filter'); page.wait_for_timeout(300)
    check('清除筛选', page.locator('#dash-filter-active .chip').count() == 0)

    # 6b. 批量操作模式
    page.click('#btn-batch'); page.wait_for_timeout(400)
    check('批量模式出现操作条', page.locator('#batch-bar').count() == 1)
    page.locator('.srv-card', has_text='生产-web1').first.click(); page.wait_for_timeout(300)
    check('批量模式点卡片=勾选', '已选 1 台' in page.locator('#batch-bar').inner_text())
    page.locator('#batch-bar button:has-text("退出批量")').click(); page.wait_for_timeout(300)
    check('退出批量模式', page.locator('#batch-bar').count() == 0)

    # 7. 流水线：编辑器（两页）打开、基本设置新文案与新控件、保存（改名）
    page.goto(BASE + '#/pipeline'); page.wait_for_timeout(700)
    page.locator('.pipe-row button:has-text("编辑")').first.click(); page.wait_for_timeout(900)
    # 重跑自愈：把种子流水线规范回初始状态（脏数据二跑也能确定）
    page.fill('#p-name', '发布-后端服务')
    page.fill('#p-schedule', '')
    page.locator('#pe-tabs .tab', has_text='模块').click(); page.wait_for_timeout(300)
    for cb in page.locator('.step-card .step-breakpoint input').all():
        if cb.is_checked(): cb.uncheck()
    page.locator('#pe-tabs .tab', has_text='基本设置').click(); page.wait_for_timeout(200)
    for _ in range(20):
        if not page.locator('#p-highlights .p-row').count(): break
        page.locator('#p-highlights .p-row').first.locator('button').click(); page.wait_for_timeout(80)
    for _ in range(20):
        if not page.locator('#p-params .p-row').count(): break
        page.locator('#p-params .p-row').first.locator('button').click(); page.wait_for_timeout(80)
    if not page.locator('#p-params .p-row').count():
        page.click('#p-param-add'); page.wait_for_timeout(200)  # 留一个空行供类型检查（空名保存时被过滤）
    check('流水线编辑器打开', page.locator('#page-pipe-edit.active').count() == 1)
    check('编辑器默认在基本设置页', page.locator('#pe-page-basic').is_visible())
    pe_text = page.locator('#pe-page-basic').inner_text()
    check('基本设置用「目标机器」不再用「目标模式」', '目标机器' in pe_text and '目标模式' not in pe_text)
    check('统一目标下显示环境切换区', page.locator('#pe-envs').is_visible())
    env_cb = page.locator('#pe-envs input[type="checkbox"]').first
    if env_cb.is_checked():  # 重跑自愈：清掉上次残留的环境配置
        env_cb.uncheck(); page.wait_for_timeout(200)
    env_cb.check(); page.wait_for_timeout(300)
    check('勾选后出现环境编辑区', page.locator('#pe-env-body').is_visible())
    check('开启环境切换后隐藏统一默认目标', page.locator('#pe-uni-default').is_hidden())
    # 添加一套环境（名称 + 目标机器）
    page.locator('#pe-env-body button:has-text("添加环境")').click(); page.wait_for_timeout(300)
    page.locator('#pe-env-body .p-row input').last.fill('灰度环境')
    page.locator('#pe-env-body .p-row button[title="选择这套环境的目标机器"]').first.click(); page.wait_for_timeout(400)
    page.locator('#tp-groups label').first.click(); page.wait_for_timeout(300)
    page.click('#tp-ok'); page.wait_for_timeout(300)
    check('环境行显示目标摘要', '台' in page.locator('#pe-env-body .p-row button').first.inner_text())
    check('预设参数编辑器渲染', page.locator('#p-params .p-row').count() >= 1)
    check('参数类型含服务器IP/名称/分组', '服务器IP' in page.locator('#p-params select').first.inner_text())
    check('参数类型含运行时输入', '运行时输入' in page.locator('#p-params select').first.inner_text())
    new_name = '发布-后端服务-R'
    page.fill('#p-name', new_name)
    page.fill('#p-schedule', '')  # 该流水线种子带 cron；断点与定时互斥，测试期间先清空
    page.locator('#pe-tabs .tab', has_text='模块').click(); page.wait_for_timeout(300)
    check('模块列渲染', page.locator('.stage-col').count() == 3)
    check('步骤卡渲染', page.locator('.step-card').count() >= 6)
    check('步骤卡有断点选项', page.locator('.step-card .step-breakpoint').count() >= 1)
    check('条件含「输出不包含」', '输出不包含' in page.locator('.step-card .step-cond select').first.inner_text())
    check('命令占位符不再宣传内置变量', 'server.ip' not in (page.locator('.sc-cmd').first.get_attribute('placeholder') or ''))
    page.locator('.step-card .step-breakpoint input').first.check(); page.wait_for_timeout(200)
    # 高亮规则：添加 → 保存 → 重开仍在（第 14 项回归）
    page.locator('#pe-tabs .tab', has_text='基本设置').click(); page.wait_for_timeout(200)
    page.click('#p-hl-add'); page.wait_for_timeout(200)
    page.locator('#p-highlights .p-row input.mono').last.fill('REGTEST-HL')
    page.click('#p-save'); page.wait_for_timeout(900)
    check('流水线保存成功', new_name in page.locator('#pipe-list').inner_text())
    page.locator('.pipe-row button:has-text("编辑")').first.click(); page.wait_for_timeout(900)
    check('高亮规则保存后重开仍在', page.locator('#p-highlights .p-row input.mono').last.input_value() == 'REGTEST-HL')
    check('环境保存后重开仍在', page.locator('#pe-env-body .p-row input').first.input_value() == '灰度环境')
    check('断点勾选保存后重开仍勾选', page.locator('.step-card .step-breakpoint input').first.is_checked())
    # 运行入口：开启了环境切换的流水线先弹「选择执行环境」
    page.goto(BASE + '#/pipeline'); page.wait_for_timeout(700)
    page.locator('.pipe-row', has_text=new_name).locator('button:has-text("运行")').first.click(); page.wait_for_timeout(600)
    check('运行前弹出环境选择', page.locator('#env-modal-mask.open').count() == 1)
    env_txt = page.locator('#env-list').inner_text()
    check('环境列表只含自定义环境（无默认项）', '默认目标' not in env_txt and page.locator('#env-list .fp-g').count() == 1)
    check('环境行名称正常显示', '灰度环境' in env_txt)
    check('环境行展示机器地址（root@IP）', '@' in page.locator('#env-list .fp-addr').first.inner_text())
    check('环境选项为按钮样式（有边框可点）', page.evaluate(
      "(() => { const el = document.querySelector('#env-list .fp-g');"
      + " if (!el) return false; const cs = getComputedStyle(el);"
      + " return parseFloat(cs.borderTopWidth) > 0 && cs.cursor === 'pointer'; })()"))
    page.click('#env-close'); page.wait_for_timeout(300)  # 取消，不真正运行
    # 还原：取消断点、删测试高亮、关环境切换、改回原名
    page.locator('.pipe-row button:has-text("编辑")').first.click(); page.wait_for_timeout(800)
    page.locator('#pe-tabs .tab', has_text='模块').click(); page.wait_for_timeout(300)
    page.locator('.step-card .step-breakpoint input').first.uncheck(); page.wait_for_timeout(200)
    page.locator('#pe-tabs .tab', has_text='基本设置').click(); page.wait_for_timeout(200)
    page.locator('#p-highlights .p-row').last.locator('button').click(); page.wait_for_timeout(200)
    page.locator('#pe-envs input[type="checkbox"]').first.uncheck(); page.wait_for_timeout(200)
    page.fill('#p-name', '发布-后端服务')
    page.fill('#p-schedule', '0 3 * * *')  # 还原种子自带的定时
    page.click('#p-save'); page.wait_for_timeout(900)
    check('还原保存成功（回到列表）', page.evaluate('location.hash') == '#/pipeline')

    # 7b. 运行时输入参数：设置 → 保存 → 运行时弹「运行参数」确认并填写
    page.locator('.pipe-row button:has-text("编辑")').first.click(); page.wait_for_timeout(800)
    page.fill('#p-schedule', '')  # 运行时输入参数与定时互斥，测试期间先清空
    page.select_option('#p-params .p-row select', 'input'); page.wait_for_timeout(200)
    check('参数类型切换后清掉旧日期值', page.locator('#p-params .p-row input').nth(1).input_value() == '')
    page.fill('#p-params .p-row input.mono', 'ver')  # 参数名仅限字母/数字/下划线/点
    page.locator('#p-params .p-row input').nth(1).fill('要发布的版本号')  # 运行时输入的备注
    page.click('#p-save'); page.wait_for_timeout(900)
    page.locator('.pipe-row button:has-text("运行")').first.click(); page.wait_for_timeout(600)
    check('运行参数确认弹窗打开', page.locator('#ps-modal-mask.open').count() == 1)
    check('运行参数输入框渲染', page.locator('#ps-items .ps-item input.input').count() >= 1)
    check('运行参数备注展示', '要发布的版本号' in page.locator('#ps-items .ps-sub').first.inner_text())
    page.click('#ps-run'); page.wait_for_timeout(400)
    check('未填写时阻止运行（弹窗保留）', page.locator('#ps-modal-mask.open').count() == 1)
    page.locator('#ps-items .ps-item input.input').first.fill('v9.9')
    page.click('#ps-run'); page.wait_for_timeout(1200)
    check('填写后进入运行', page.locator('#pipe-run-modal-mask.open').count() == 1)
    page.click('#pr-close'); page.wait_for_timeout(400)
    # 还原：删掉 ver 参数行（date 行由严格变量迁移自动补回），恢复定时
    page.locator('.pipe-row button:has-text("编辑")').first.click(); page.wait_for_timeout(900)
    rows = page.locator('#p-params .p-row')
    for i in range(rows.count()):
        if rows.nth(i).locator('input.mono').first.input_value().strip() == 'ver':
            rows.nth(i).locator('button').click(); page.wait_for_timeout(200)
            break
    page.fill('#p-schedule', '0 3 * * *')
    page.click('#p-save'); page.wait_for_timeout(900)
    check('运行参数还原成功（回到列表）', page.evaluate('location.hash') == '#/pipeline')

    # 7.5 生成运行历史 + 告警事件素材：开失败告警开关（走新小端点）→ 跑一次必失败的流水线
    page.goto(BASE + '#/alerts'); page.wait_for_timeout(900)
    page.locator('#al-tabs .tab').nth(2).click(); page.wait_for_timeout(600)
    al_row = page.locator('.al-pipe-row', has_text='清理测试机日志').first
    if al_row.locator('input[type="checkbox"]').first.is_checked() is False:
        al_row.locator('label.switch').first.click(); page.wait_for_timeout(800)
    page.goto(BASE + '#/pipeline'); page.wait_for_timeout(700)
    page.locator('.pipe-row', has_text='清理测试机日志').locator('button:has-text("运行")').first.click()
    page.wait_for_timeout(1500)
    check('运行弹窗打开', page.locator('#pipe-run-modal-mask.open').count() == 1)
    for _ in range(35):  # 等运行收尾（演示机连不上，最多约 15s 超时）
        page.wait_for_timeout(1000)
        if page.locator('#pr-stop').is_visible() is False:
            break
    check('流水线运行结束（失败档案已生成）', page.locator('#pr-stop').is_visible() is False)
    page.click('#pr-close'); page.wait_for_timeout(400)

    # 8. 运行历史（看刚才跑过的那条流水线）
    page.locator('.pipe-row', has_text='清理测试机日志').locator('button:has-text("历史")').first.click(); page.wait_for_timeout(900)
    check('运行历史渲染', page.locator('.rh-row').count() >= 1)
    check('失败历史行标注失败步骤', page.locator('.rh-row .rh-fail').count() >= 1)
    page.click('#rh-close'); page.wait_for_timeout(300)

    # 9. 告警中心：tabs + 事件 drawer + 确认
    page.goto(BASE + '#/alerts'); page.wait_for_timeout(1000)
    page.locator('#al-tabs .tab').nth(0).click(); page.wait_for_timeout(600)
    check('事件列表渲染', page.locator('.ev-row').count() >= 1)
    page.locator('.ev-row').first.click(); page.wait_for_timeout(800)
    check('事件 Drawer 打开', page.locator('#ae-modal-mask.open').count() == 1)
    check('详情内容显示', len(page.locator('#ae-detail').inner_text()) > 5)
    page.click('#ae-close'); page.wait_for_timeout(300)
    page.locator('#al-tabs .tab').nth(1).click(); page.wait_for_timeout(400)
    check('规则 tab 渲染', page.locator('#alert-rules .al-rule').count() == 3)
    check('规则行有手动运行按钮', page.locator('#alert-rules .al-rule button:has-text("运行")').count() == 3)
    check('告警中心标题下无备注行', page.locator('#page-alerts .page-desc').count() == 0)
    page.locator('#al-tabs .tab').nth(2).click(); page.wait_for_timeout(400)
    check('流水线开关 tab 渲染', page.locator('#alert-pipes .al-pipe-row').count() >= 3)

    # 10. 新建告警规则（选目标 → 保存 → 删除）
    page.locator('#al-tabs .tab').nth(1).click(); page.wait_for_timeout(200)
    page.click('#btn-new-rule'); page.wait_for_timeout(400)
    check('规则弹窗无启用勾选行', page.locator('#ar-enabled').count() == 0)
    page.fill('#ar-name', '回归-规则')
    page.fill('#ar-command', 'true')
    # 打开目标选择子弹窗，勾选第一个分组
    page.locator('#ar-target .stage-tbtn').click(); page.wait_for_timeout(400)
    page.locator('#tp-groups label').first.click(); page.wait_for_timeout(300)
    page.click('#tp-ok'); page.wait_for_timeout(300)
    page.click('#ar-save'); page.wait_for_timeout(800)
    check('规则创建成功', '回归-规则' in page.locator('#alert-rules').inner_text())
    row = page.locator('.al-rule', has_text='回归-规则').first
    row.locator('button:has-text("删除")').click(); page.wait_for_timeout(800)
    check('规则删除成功', '回归-规则' not in page.locator('#alert-rules').inner_text())

    # 11. 定时任务页（右上角不再有新建按钮）
    page.goto(BASE + '#/schedules'); page.wait_for_timeout(1800)
    check('定时任务表格渲染', page.locator('#schedule-list tr.row').count() == 5)
    check('定时任务页无新建流水线按钮', page.locator('#btn-sched-new-pipe').count() == 0)
    check('定时任务页无新建巡检规则按钮', page.locator('#btn-sched-new-rule').count() == 0)

    # 11b. 其他工具页：多机文件对比 + SQL 结果对比（机器选择均为弹窗，与流水线一致）
    page.goto(BASE + '#/tools'); page.wait_for_timeout(600)
    check('其他工具页渲染', page.locator('#page-tools.active').count() == 1)
    check('工具卡两张', page.locator('.tool-card').count() == 2)
    page.locator('#tool-file-compare').click(); page.wait_for_timeout(400)
    check('文件对比弹窗打开', page.locator('#fc-modal-mask.open').count() == 1)
    check('文件对比机器选择为弹窗按钮', page.locator('#fc-pick').count() == 1)
    page.click('#fc-pick'); page.wait_for_timeout(400)
    check('文件对比机器选择弹窗打开', page.locator('#tp-modal-mask.open').count() == 1)
    page.click('#tp-cancel'); page.wait_for_timeout(200)
    page.click('#fc-close'); page.wait_for_timeout(200)
    page.locator('#tool-sql-compare').click(); page.wait_for_timeout(400)
    check('SQL 对比弹窗打开', page.locator('#sql-modal-mask.open').count() == 1)
    check('SQL 两侧为弹窗选择按钮', page.locator('#sql-pick-a').count() == 1 and page.locator('#sql-pick-b').count() == 1)
    # A 侧：单机选择弹窗（隐藏分组/标签区）
    page.locator('#sql-pick-a').click(); page.wait_for_timeout(400)
    check('SQL 单机选择弹窗隐藏分组区', page.locator('#tp-groups').is_hidden())
    page.locator('#tp-servers label').first.click(); page.wait_for_timeout(200)
    page.click('#tp-ok'); page.wait_for_timeout(300)
    check('A 侧已选机器', '选择' not in page.locator('#sql-pick-a').inner_text())
    # B 侧：选另一台
    page.locator('#sql-pick-b').click(); page.wait_for_timeout(400)
    page.locator('#tp-servers label').nth(1).click(); page.wait_for_timeout(200)
    page.click('#tp-ok'); page.wait_for_timeout(300)
    check('B 侧与 A 侧为不同机器', page.locator('#sql-pick-a').inner_text() != page.locator('#sql-pick-b').inner_text())
    page.click('#sql-close'); page.wait_for_timeout(200)

    # 12. 常用命令：添加 + 列表
    page.goto(BASE + '#/dashboard'); page.wait_for_timeout(600)
    page.click('#btn-commands'); page.wait_for_timeout(400)
    page.fill('#c-cmd', 'uptime -a')
    page.click('#c-submit'); page.wait_for_timeout(600)
    check('常用命令添加', 'uptime -a' in page.locator('#cmd-list').inner_text())
    page.click('#cmd-modal-close'); page.wait_for_timeout(300)

    # 13. 命令面板：搜索服务器 + 跳转打开终端抽屉
    page.click('#btn-palette'); page.wait_for_timeout(300)
    page.fill('#palette-input', '生产-web2'); page.wait_for_timeout(300)
    check('面板搜索有结果', page.locator('.palette-item').count() >= 1)
    page.keyboard.press('Enter'); page.wait_for_timeout(600)
    check('面板跳转打开终端抽屉', page.locator('#sc-modal-mask.open').count() == 1)
    page.click('#sc-close'); page.wait_for_timeout(200)

    # 14. 主题切换
    dark = page.evaluate("document.documentElement.dataset.theme")
    page.click('#btn-theme'); page.wait_for_timeout(200)
    light = page.evaluate("document.documentElement.dataset.theme")
    check(f'主题切换（{dark}→{light}）', dark != light)
    page.click('#btn-theme'); page.wait_for_timeout(200)

    # 14b. 侧栏收起 / 展开
    page.click('#btn-side-collapse'); page.wait_for_timeout(300)
    collapsed = page.evaluate("document.body.classList.contains('side-collapsed')")
    check('侧栏收起', collapsed)
    check('收起后仍可见导航图标', page.locator('#side-nav .nav-item').first.is_visible())
    page.click('#btn-side-collapse'); page.wait_for_timeout(300)
    check('侧栏展开', page.evaluate("document.body.classList.contains('side-collapsed')") is False)

    # 15. 更多菜单（含操作记录入口，不再含多机文件对比）
    page.click('#btn-more-dash'); page.wait_for_timeout(300)
    check('更多菜单打开', page.locator('.menu').count() == 1)
    check('更多菜单含操作记录', page.locator('.menu-item', has_text='操作记录').count() == 1)
    check('更多菜单不再含多机文件对比', page.locator('.menu-item', has_text='多机文件对比').count() == 0)
    page.locator('.menu-item', has_text='操作记录').click(); page.wait_for_timeout(700)
    check('操作记录弹窗打开并有内容', page.locator('#ops-modal-mask.open').count() == 1 and page.locator('.ops-row').count() >= 1)
    check('操作记录可按类型筛选', page.locator('#ops-type-seg button').count() == 6)
    page.click('#ops-close'); page.wait_for_timeout(200)

    # 17. 备份弹窗
    page.click('#btn-more-dash'); page.wait_for_timeout(200)
    page.locator('.menu-item', has_text='备份与恢复').click(); page.wait_for_timeout(400)
    check('备份弹窗打开', page.locator('#bk-modal-mask.open').count() == 1)
    page.click('#bk-close'); page.wait_for_timeout(200)

    # 18. ESC 关闭弹窗
    page.click('#btn-commands'); page.wait_for_timeout(300)
    page.keyboard.press('Escape'); page.wait_for_timeout(300)
    check('ESC 关闭弹窗', page.locator('#cmd-modal-mask.open').count() == 0)

    # 18b. 页面细节：备注行去除 / 快捷键提示 / 注释去统计 / 应用名导航
    page.goto(BASE + '#/pipeline'); page.wait_for_timeout(600)
    check('流水线标题下无备注行', page.locator('#page-pipeline .page-desc').count() == 0)
    metas = page.locator('.pipe-meta')
    check('流水线注释无统计信息', metas.count() == 0 or all('覆盖' not in metas.nth(i).inner_text() for i in range(metas.count())))
    check('快捷键提示为 Ctrl K', 'Ctrl K' in page.locator('#btn-palette').inner_text())
    page.goto(BASE + '#/tools'); page.wait_for_timeout(400)
    check('其他工具标题下无备注行', page.locator('#page-tools .page-desc').count() == 0)
    check('目录浏览器有新建文件按钮', page.locator('#fb-new').count() == 1)
    page.click('#side-brand'); page.wait_for_timeout(400)
    check('点应用名回服务器页', page.locator('#page-dashboard.active').count() == 1)

    # 18a-b. 服务器页组内排序：用户名一致放一起，再按 IP 数值正序
    dash_txt = page.locator('#dashboard').inner_text()
    check('分组内按 IP 正序',
          dash_txt.index('生产-web1') < dash_txt.index('生产-web2') < dash_txt.index('生产-web3')
          < dash_txt.index('生产-db-master') < dash_txt.index('生产-db-slave'))

    # 18c2. 批量模式：勾选 → 批量加标签 → 批量移除标签 → 批量删除临时机
    page.click('#btn-manage'); page.wait_for_timeout(400)
    page.click('#btn-mgr-batch'); page.wait_for_timeout(300)
    check('批量模式行勾选框', page.locator('#srv-rows .srv-check').count() >= 10)
    for nm in ['预发-app1', '预发-app2']:
        page.locator('.srv-row', has_text=nm).locator('.srv-check').check()
    page.wait_for_timeout(200)
    check('批量条已选计数', page.locator('#mgr-batch-cnt').inner_text() == '2')
    page.click('#btn-mgr-bedit'); page.wait_for_timeout(300)
    page.check('#bm-addtags-on'); page.fill('#bm-addtags', '回归批')
    page.click('#bm-apply'); page.wait_for_timeout(1000)
    check('批量添加标签生效', page.locator('#srv-rows .tagc', has_text='回归批').count() == 2)
    # 批量移除标签（还原）——应用后会自动退出批量模式，需重进
    page.click('#btn-mgr-batch'); page.wait_for_timeout(300)
    for nm in ['预发-app1', '预发-app2']:
        page.locator('.srv-row', has_text=nm).locator('.srv-check').check()
    page.click('#btn-mgr-bedit'); page.wait_for_timeout(300)
    page.check('#bm-deltags-on'); page.fill('#bm-deltags', '回归批')
    page.click('#bm-apply'); page.wait_for_timeout(1000)
    check('批量移除标签生效', page.locator('#srv-rows .tagc', has_text='回归批').count() == 0)
    # 批量删除：先建一台临时机（应用后已退出批量模式，直接新增）
    page.click('#btn-new-server'); page.wait_for_timeout(200)
    page.fill('#f-name', '回归-批量机')
    page.fill('#f-host', '10.9.9.8')
    page.fill('#f-username', 'root')
    page.fill('#f-password', 'x')
    page.click('#btn-submit'); page.wait_for_timeout(800)
    page.click('#btn-mgr-batch'); page.wait_for_timeout(300)  # 重进批量勾选临时机
    page.locator('.srv-row', has_text='回归-批量机').locator('.srv-check').check()
    page.wait_for_timeout(200)
    page.click('#btn-mgr-bdel'); page.wait_for_timeout(1200)
    check('批量删除生效', '回归-批量机' not in page.locator('#srv-rows').inner_text())
    page.click('#modal-close'); page.wait_for_timeout(300)

    # 18c. 管理弹窗：筛选弹层（分组/标签）+ 搜索 + 展开表单加宽
    page.click('#btn-manage'); page.wait_for_timeout(400)
    check('新增服务器为小按钮', '新增服务器' in page.locator('#btn-new-server').inner_text())
    check('行操作按钮为图标式', page.locator('#srv-rows .btn.icon').count() >= 40)
    page.click('#btn-mgr-filter'); page.wait_for_timeout(300)
    check('管理弹窗筛选弹层打开', page.locator('.filter-pop').count() == 1)
    page.locator('.filter-pop .fp-g', has_text='预发环境').click(); page.wait_for_timeout(300)
    check('分组筛选生效并回显 chip', page.locator('#srv-rows .srv-row').count() == 2 and '预发环境' in page.locator('#mgr-filter-active').inner_text())
    page.locator('.filter-pop .chip', has_text='监控').click(); page.wait_for_timeout(300)
    check('分组+标签叠加无匹配提示', page.locator('#srv-rows .srv-row').count() == 0 and '没有匹配' in page.locator('#srv-rows').inner_text())
    page.locator('.filter-pop .fp-g', has_text='全部分组').click(); page.wait_for_timeout(300)
    check('标签筛选独立生效', page.locator('#srv-rows .srv-row').count() == 1)
    page.click('#mgr-search'); page.wait_for_timeout(200)  # 点搜索框顺带收起弹层
    page.locator('#mgr-filter-active .chip').first.click(); page.wait_for_timeout(200)
    page.fill('#mgr-search', 'web1'); page.wait_for_timeout(300)
    check('管理弹窗搜索过滤', page.locator('#srv-rows .srv-row').count() == 1)
    page.fill('#mgr-search', ''); page.wait_for_timeout(200)
    narrow_w = page.locator('#srv-modal').evaluate('el => el.offsetWidth')
    left_narrow = page.locator('#srv-modal .mc-left').evaluate('el => el.offsetWidth')
    page.click('#btn-new-server'); page.wait_for_timeout(300)
    wide_w = page.locator('#srv-modal').evaluate('el => el.offsetWidth')
    check('展开表单弹窗整体加宽', wide_w >= 1000 and wide_w > narrow_w + 300)
    check('展开后左侧列表宽度基本不变', page.locator('#srv-modal .mc-left').evaluate('el => el.offsetWidth') >= left_narrow - 40)
    page.click('#btn-cancel-edit'); page.wait_for_timeout(300)
    check('收起表单弹窗还原宽度', page.locator('#srv-modal').evaluate('el => el.offsetWidth') <= narrow_w + 20)
    page.click('#modal-close'); page.wait_for_timeout(300)

    # 19. 左上角无应用图标（仅文字 KoalaServer）；侧栏无「工作台」标题
    brand = page.locator('.side-brand').inner_text()
    check('左上角无应用图标只有文字', brand.strip() == 'KoalaServer' and page.locator('.side-brand .logo').count() == 0)
    check('侧栏无「工作台」标题', page.locator('#side-nav .side-title').count() == 0)

    check('无页面 JS 错误', len(errs) == 0)
    if errs: print('  errors:', errs[:3])
    b.close()

print(f'\n===== 回归结果: {len(PASS)} 通过 / {len(FAIL)} 失败 =====')
if FAIL:
    print('失败项:', FAIL)
    raise SystemExit(1)
