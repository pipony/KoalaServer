"""Before-audit screenshots: capture every page + key modals of the current UI."""
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:3210'
OUT = 'design/screenshots/before'
W, H = 1440, 900

def shot(page, name, full=False):
    page.wait_for_timeout(600)
    page.screenshot(path=f'{OUT}/{name}.png', full_page=full)
    print('saved', name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': W, 'height': H})

    # 1. dashboard
    page.goto(BASE + '#/dashboard')
    page.wait_for_load_state('load'); page.wait_for_timeout(1200)
    shot(page, '01-dashboard')
    shot(page, '01b-dashboard-full', full=True)

    # 2. pipeline list
    page.goto(BASE + '#/pipeline')
    page.wait_for_timeout(700)
    shot(page, '02-pipeline-list')

    # 3. pipeline editor — click first 编辑 button
    page.locator('button:has-text("编辑")').first.click()
    page.wait_for_timeout(600)
    shot(page, '03-pipeline-edit')

    # 4. schedules
    page.goto(BASE + '#/schedules')
    page.wait_for_timeout(700)
    shot(page, '04-schedules')

    # 5. alerts
    page.goto(BASE + '#/alerts')
    page.wait_for_timeout(700)
    shot(page, '05-alerts')

    # 6. server management modal
    page.goto(BASE + '#/dashboard')
    page.wait_for_timeout(600)
    page.click('#btn-manage')
    page.wait_for_timeout(500)
    shot(page, '06-server-manage')
    page.click('#btn-new-server')
    page.wait_for_timeout(300)
    shot(page, '07-server-form')
    page.click('#modal-close')
    page.wait_for_timeout(300)

    # 7. common commands modal
    page.click('#btn-commands')
    page.wait_for_timeout(500)
    shot(page, '08-commands')
    page.locator('#cmd-modal-mask .modal-head button').click()
    page.wait_for_timeout(300)

    browser.close()
print('DONE')
