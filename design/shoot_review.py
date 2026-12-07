"""Visual review round: all pages, both themes, multiple viewports."""
import sys
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:3210'
OUT = 'design/screenshots/after'
ROUND = sys.argv[1] if len(sys.argv) > 1 else 'r1'

def shot(page, name):
    page.screenshot(path=f'{OUT}/{ROUND}-{name}.png')
    print('saved', name)

with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)

    # 1440 dark theme
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    page.goto(BASE + '#/dashboard'); page.wait_for_timeout(1200)
    shot(page, 'dashboard-dark')
    page.locator('tr.row').nth(3).click(); page.wait_for_timeout(400)
    shot(page, 'dashboard-expanded')

    page.goto(BASE + '#/pipeline'); page.wait_for_timeout(800)
    shot(page, 'pipeline')
    page.locator('.pipe-row button:has-text("编辑")').first.click(); page.wait_for_timeout(700)
    shot(page, 'pipe-editor')

    page.goto(BASE + '#/schedules'); page.wait_for_timeout(1500)
    shot(page, 'schedules')

    page.goto(BASE + '#/alerts'); page.wait_for_timeout(1200)
    shot(page, 'alerts-events')
    page.locator('#al-tabs .tab').nth(1).click(); page.wait_for_timeout(400)
    shot(page, 'alerts-rules')

    page.goto(BASE + '#/dashboard'); page.wait_for_timeout(700)
    page.click('#btn-manage'); page.wait_for_timeout(500)
    shot(page, 'server-manage')
    page.click('#btn-new-server'); page.wait_for_timeout(300)
    shot(page, 'server-form')
    page.click('#modal-close'); page.wait_for_timeout(200)

    page.keyboard.press('Control+k'); page.wait_for_timeout(400)
    page.fill('#palette-input', 'web'); page.wait_for_timeout(300)
    shot(page, 'palette-search')
    page.keyboard.press('Escape'); page.wait_for_timeout(200)

    # light theme
    page.evaluate("localStorage.setItem('dash-theme','light')")
    page.reload(); page.wait_for_timeout(1000)
    shot(page, 'dashboard-light')
    page.evaluate("localStorage.setItem('dash-theme','dark')")
    page.close()

    # 1280
    page2 = browser.new_page(viewport={'width': 1280, 'height': 800})
    page2.goto(BASE + '#/dashboard'); page2.wait_for_timeout(1000)
    shot(page2, 'dashboard-1280')
    page2.close()

    # 1920
    page3 = browser.new_page(viewport={'width': 1920, 'height': 1080})
    page3.goto(BASE + '#/dashboard'); page3.wait_for_timeout(1000)
    shot(page3, 'dashboard-1920')
    page3.close()

    # mobile 390
    page4 = browser.new_page(viewport={'width': 390, 'height': 844})
    page4.goto(BASE + '#/dashboard'); page4.wait_for_timeout(1000)
    shot(page4, 'dashboard-mobile')
    page4.goto(BASE + '#/alerts'); page4.wait_for_timeout(1000)
    shot(page4, 'alerts-mobile')
    page4.close()

    browser.close()
print('DONE')
