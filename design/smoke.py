"""Smoke test: load each page, capture console errors + screenshots."""
import sys
from playwright.sync_api import sync_playwright

BASE = 'http://127.0.0.1:3210'
OUT = 'design/screenshots/after'

pages = ['dashboard', 'pipeline', 'schedules', 'alerts', 'design']
with sync_playwright() as p:
    browser = p.chromium.launch(headless=True)
    page = browser.new_page(viewport={'width': 1440, 'height': 900})
    errors = []
    page.on('console', lambda m: errors.append(m.text) if m.type == 'error' else None)
    page.on('pageerror', lambda e: errors.append('PAGEERROR: ' + str(e)))

    for pg in pages:
        page.goto(f'{BASE}#/{pg}')
        page.wait_for_timeout(1000)
        page.screenshot(path=f'{OUT}/smoke-{pg}.png')
        print(f'{pg}: rendered={len(page.content())}b')

    # expand a server row
    page.goto(f'{BASE}#/dashboard')
    page.wait_for_timeout(900)
    page.locator('tr.row').first.click()
    page.wait_for_timeout(400)
    page.screenshot(path=f'{OUT}/smoke-dash-expanded.png')
    print('expanded row ok')

    # command palette
    page.keyboard.press('Meta+k') if sys.platform == 'darwin' else page.keyboard.press('Control+k')
    page.wait_for_timeout(400)
    page.screenshot(path=f'{OUT}/smoke-palette.png')
    print('palette ok')

    print('CONSOLE ERRORS:', errors[:10] if errors else 'none')
    browser.close()
