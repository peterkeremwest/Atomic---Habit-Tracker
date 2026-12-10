# v0.2.9 cleaning schedule, two phones against test/mock-cloud.mjs (fake Cognito + the real clerks).
# Run from repo root with `python3 -m http.server 8765` in public/ and a FRESH `node test/mock-cloud.mjs` running.
import asyncio, os, re
from playwright.async_api import async_playwright
URL = 'http://localhost:8765/'
MOCK = 'http://localhost:8766'
OUT = os.environ.get('SHOTS', '/tmp/shots/')
os.makedirs(OUT, exist_ok=True)
CONFIG = f"""export const CLOUD = {{ region: 'us-east-1', userPoolId: 'us-east-1_test', clientId: 'testclient', apiUrl: '{MOCK}', cognitoEndpoint: '{MOCK}/' }};
export const cloudReady = () => true;"""

async def phone(b, errs, name):
    ctx = await b.new_context(viewport={'width': 390, 'height': 844}, device_scale_factor=2, has_touch=True, is_mobile=True, service_workers='block')
    await ctx.route('**/js/config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body=CONFIG))
    pg = await ctx.new_page()
    pg.on('console', lambda m: errs.append(f'{name}: {m.text}') if m.type == 'error' else None)
    pg.on('pageerror', lambda e: errs.append(f'{name}: {e}'))
    pg.on('dialog', lambda d: asyncio.ensure_future(d.accept()))
    await pg.goto(URL); await pg.wait_for_selector('.progress')
    return pg

async def settings(pg):
    await pg.click('nav a[data-route=sys]'); await pg.wait_for_selector('.sys')
async def today(pg):
    await pg.click('nav a[data-route=today]'); await pg.wait_for_selector('.progress')
async def sync(pg):
    await pg.evaluate("import('./js/sync.js').then(m => m.syncNow())"); await pg.wait_for_timeout(600)
async def signup(pg, email, name):
    await settings(pg); await pg.click('[data-action=signup]'); await pg.wait_for_selector('#accForm')
    await pg.fill('#acc-email', email); await pg.fill('#acc-password', 'correct horse 1'); await pg.click('#accForm [type=submit]')
    await pg.wait_for_selector('#acc-code'); await pg.fill('#acc-code', '123456'); await pg.click('#accForm [type=submit]'); await pg.wait_for_timeout(1500)
    await settings(pg); await pg.fill('#sharedName', name); await pg.press('#sharedName', 'Tab'); await pg.wait_for_timeout(300)
def row(pg, text):
    return pg.locator('.cg-row', has=pg.locator('.cg-name', has_text=text))

async def main():
    async with async_playwright() as p:
        b = await p.chromium.launch(); errs = []
        k = await phone(b, errs, 'Kerem'); z = await phone(b, errs, 'Kenzie')
        await signup(k, 'kerem@example.com', 'Kerem'); await signup(z, 'kenzie@example.com', 'Kenzie')
        await sync(k)
        today_key = await k.evaluate("import('./js/model.js').then(M => M.todayKey())")
        monday = await k.evaluate("import('./js/model.js').then(M => M.weekStart(M.todayKey()))")

        # Settings has a way in; the screen explains and offers set up
        await settings(k); await k.click('[data-action=gocleaning]'); await k.wait_for_selector('.chead')
        await k.screenshot(path=OUT + 'c1-intro.png')
        await k.click('[data-action=csetup]'); await k.wait_for_selector('#cset')
        assert await k.input_value('#c-me') == 'Kerem'
        await k.fill('#c-ot', 'Kenzie'); await k.wait_for_timeout(100)
        assert await k.input_value('#c-otm') == 'Z', 'suggests Z for Kenzie'
        await k.select_option('#c-start', monday)  # start this week, so swaps and deep clean show now
        await k.screenshot(path=OUT + 'c2-setup.png')
        await k.click('#cset [type=submit]'); await k.wait_for_selector('.cgrid'); await k.wait_for_timeout(300)
        head = await k.locator('.chead').inner_text(); print('head:', head.replace('\n', ' ')); assert 'WEEK 1 OF 4' in head
        assert await k.locator('.cg-sec', has_text='DEEP CLEAN · WEEK 1').count() == 1
        mop = await row(k, 'Mop all hard floors').locator('.cg-week').inner_text(); print('mop week 1:', mop)
        assert 'Z' in mop, 'Kenzie mops in week 1'
        # check off a daily chore for today, and a weekly one
        cell = row(k, 'Unload clean dishes').locator(f'[data-date="{today_key}"]')
        await cell.click(); await k.wait_for_timeout(200)
        assert await cell.inner_text() == '✓'
        await row(k, 'Clean the fridge').locator('.cg-week').click(); await k.wait_for_timeout(200)
        wk = await row(k, 'Clean the fridge').locator('.cg-week').inner_text(); print('fridge:', wk); assert 'done' in wk and 'by you' in wk
        # future days can't be checked
        later = await row(k, 'Unload clean dishes').locator('.cg-cell[disabled]').count(); print('future cells disabled:', later)
        await k.screenshot(path=OUT + 'c3-grid-kerem.png', full_page=True)
        # next week: the swap
        await k.click('[data-action=cweeknext]'); await k.wait_for_timeout(200)
        mop2 = await row(k, 'Mop all hard floors').locator('.cg-week').inner_text(); print('mop week 2:', mop2); assert 'K' in mop2 and 'Z' not in mop2
        assert await k.locator('.cg-sec', has_text='DEEP CLEAN · WEEK 2').count() == 1
        await k.click('[data-action=cweekthis]')
        # it isn't listed among plain shared lists
        await today(k)
        assert await k.locator('section[data-sec="today:shared"]').count() == 0
        sec = k.locator('section[data-sec="today:cleaning"]'); txt = await sec.inner_text(); print('Kerem today:', ' | '.join(txt.split('\n')[:8]))
        assert 'Unload clean dishes' in txt and 'Wash pots' not in txt
        await k.screenshot(path=OUT + 'c4-today-kerem.png', full_page=True)

        # invite Kenzie from the ⋯ menu
        await k.click('[data-action=gocleaning]'); await k.wait_for_selector('.cgrid')
        await k.click('[data-action=cmenu]'); await k.wait_for_selector('.menu')
        menu = await k.locator('.menu').inner_text(); print('menu:', menu.replace('\n', ' | ')); assert 'Add a link' not in menu
        await k.click('.menu [data-x=invite]'); await k.wait_for_selector('.joincode')
        code = re.sub(r'\s', '', await k.locator('.joincode').inner_text()); await k.click('[data-x=done]')
        await settings(z); await z.click('[data-action=joinshared]'); await z.wait_for_selector('#joinForm')
        await z.fill('#j-code', code); await z.click('#joinForm [type=submit]'); await z.wait_for_timeout(1500)
        await today(z)
        sec = z.locator('section[data-sec="today:cleaning"]'); txt = await sec.inner_text(); print('Kenzie today:', ' | '.join(txt.split('\n')[:10]))
        assert 'Wash pots and pans' in txt and 'Unload clean dishes' not in txt and 'Kerem:' in txt
        await z.screenshot(path=OUT + 'c5-today-kenzie.png', full_page=True)
        await sec.locator('li', has_text='Wash pots and pans').locator('.chk').click(); await z.wait_for_timeout(300)
        await z.click('[data-action=gocleaning]'); await z.wait_for_selector('.cgrid'); await z.wait_for_timeout(400)
        chips = await z.locator('.chips').inner_text(); print('Kenzie chips:', chips.replace('\n', ' ')); assert 'Kenzie (you)' in chips
        await sync(z); await sync(k)
        board = await z.evaluate("import('./js/chores.js').then(C => C.current().board.people.map(p => p.name + ':' + (p.sub ? 'claimed' : 'open')))"); print('board:', board)
        assert board == ['Kerem:claimed', 'Kenzie:claimed']
        await k.click('[data-action=cweekthis]') if await k.locator('[data-action=cweekthis]').count() else None
        await k.goto(URL + '#/cleaning'); await k.wait_for_selector('.cgrid'); await sync(k)
        c2 = await row(k, 'Wash pots and pans').locator(f'[data-date="{today_key}"]').inner_text(); print('Kerem sees pots:', c2); assert c2 == '✓'
        # filter to Kenzie's chores only, and edit one
        await k.click('.chip[data-who="1"]'); await k.wait_for_timeout(200)
        assert await row(k, 'Unload clean dishes').count() == 0
        await k.screenshot(path=OUT + 'c6-kenzie-only.png', full_page=True)
        await k.click('.chip[data-who="all"]')
        await row(k, 'Run the robot vacuum').locator('.cg-name').click(); await k.wait_for_selector('#cch')
        await k.screenshot(path=OUT + 'c7-edit.png')
        await k.fill('#cc-t', 'Run the robot vacuum (empty the bin)'); await k.click('#cch [type=submit]'); await k.wait_for_timeout(300)
        assert await row(k, 'empty the bin').count() == 1
        await sync(k); await sync(z); await z.goto(URL + '#/cleaning'); await z.wait_for_selector('.cgrid')
        assert await row(z, 'empty the bin').count() == 1, 'the edit reaches Kenzie'

        # Phones: the Calendar tab is just your own month again (no household view)
        await k.click('nav a[data-route=calendar]'); await k.wait_for_selector('.calgrid.days')
        assert await k.locator('.calmode, .house').count() == 0

        # The fridge board: a landscape tablet signed in as Kerem
        WEATHER = '{"current":{"time":"%sT12:00","temperature_2m":64.2,"weather_code":1},"hourly":{"time":[%s],"temperature_2m":[%s],"weather_code":[%s]},"daily":{"temperature_2m_max":[67.1,66],"temperature_2m_min":[52.4,51]}}'
        hours = ','.join(f'"{today_key}T{h:02d}:00"' for h in range(24)); temps = ','.join(str(60 + h % 7) for h in range(24)); codes = ','.join('1' for _ in range(24))
        body = WEATHER % (today_key, hours, temps, codes)
        tctx = await b.new_context(viewport={'width': 1280, 'height': 800}, device_scale_factor=1, has_touch=True, service_workers='block')
        await tctx.route('**/js/config.js', lambda r: r.fulfill(status=200, content_type='text/javascript', body=CONFIG))
        await tctx.route('https://api.open-meteo.com/**', lambda r: r.fulfill(status=200, content_type='application/json', body=body))
        t = await tctx.new_page()
        t.on('console', lambda m: errs.append(f'tablet: {m.text}') if m.type == 'error' else None)
        t.on('pageerror', lambda e: errs.append(f'tablet: {e}'))
        await t.goto(URL); await t.wait_for_selector('.progress')
        await settings(t); await t.click('[data-action=signin]'); await t.wait_for_selector('#accForm')
        await t.fill('#acc-email', 'kerem@example.com'); await t.fill('#acc-password', 'correct horse 1'); await t.click('#accForm [type=submit]'); await t.wait_for_timeout(2000)
        await sync(t); await settings(t)
        await t.click('[data-action=boardon]'); await t.wait_for_selector('.board .bgrid'); await t.wait_for_timeout(500)
        assert await t.evaluate("document.body.classList.contains('board-on')")
        assert not await t.locator('nav.tabs').is_visible(), 'phone tabs are hidden on the board'
        w = await t.locator('.bwidget').inner_text(); print('widget:', w.replace('\n', ' | '))
        assert '64°' in w and 'San Diego' in w and 'London' in w
        tabs = await t.locator('.btabs').inner_text(); assert 'Kerem' in tabs and 'Kenzie' in tabs and 'Home' in tabs
        panel = await t.locator('.btoday').inner_text(); assert 'Today' in panel
        await t.screenshot(path=OUT + 'b1-board.png')
        # Kenzie taps one of her chores on the tablet: it's credited to her, not to Kerem's account
        zgroup = t.locator('.bgroup.p1')
        name = await zgroup.locator('li:not(.done) .btxt').first.inner_text(); name = name.split('\n')[0]
        await zgroup.locator('li:not(.done) .bchk').first.click(); await t.wait_for_timeout(400)
        await t.screenshot(path=OUT + 'b4-undo.png')
        assert 'Kenzie' in await zgroup.locator('li.done', has_text=name).inner_text()
        await sync(t); await sync(z); await z.goto(URL + '#/cleaning'); await z.wait_for_selector('.cgrid')
        await today(z); assert name[:20] in await z.locator('.cleancard').inner_text()
        # the Kenzie tab shows only her chores (and the shared ones)
        await t.click('[data-action=boardtab][data-tab=z]'); await t.wait_for_timeout(200)
        assert await t.locator('.bgroup.p0').count() == 0 and await t.locator('.bgroup.p1').count() == 1
        await t.screenshot(path=OUT + 'b2-kenzie-tab.png')
        await t.click('[data-action=boardtab][data-tab=home]')
        # tap a future day: read-only, with a way back to today
        tomorrow = await t.evaluate("import('./js/model.js').then(M => M.addDays(M.todayKey(), 1))")
        await t.click(f'.bday[data-date="{tomorrow}"]'); await t.wait_for_timeout(200)
        assert await t.locator('.bchk[disabled]').count() > 0 and await t.locator('[data-action=boardtoday]').count() == 1
        await t.click('[data-action=boardtoday]')
        # v0.3.0: events, to-dos, habits and checklists on the board.
        # Kenzie lets the board show her items (her phone's settings) and plans her day; the tablet's own account (Kerem) too.
        await settings(z); await z.check('[data-action=boardshare]'); await z.wait_for_timeout(800)
        assert await z.evaluate("import('./js/state.js').then(A => A.S.settings.boardShare)") is True
        await z.evaluate(f"""import('./js/state.js').then(async A => {{
          await A.addAtom({{ kind: 'block', title: 'Yoga class', date: '{today_key}', start: '18:00', end: '19:00' }});
          await A.addAtom({{ kind: 'task', title: 'Call the landlord', dueDate: '{today_key}' }});
          await A.addAtom({{ kind: 'list', title: 'Packing', items: ['socks', 'charger'] }}); }})""")
        await sync(z)
        await t.evaluate(f"""import('./js/state.js').then(async A => {{
          await A.addAtom({{ kind: 'block', title: 'Dentist', date: '{today_key}', start: '15:00', end: '16:00' }});
          await A.addAtom({{ kind: 'task', title: 'Pay rent', dueDate: '{today_key}' }});
          await A.addAtom({{ kind: 'habit', title: 'Stretch' }}); }})""")
        await k.evaluate("import('./js/shared.js').then(S => S.createList('Groceries', ['milk', 'eggs']))"); await sync(k)
        await sync(t); await t.evaluate("import('./js/sync.js').then(m => m.fetchHousehold())")
        await t.click('[data-action=boardtab][data-tab=home]'); await t.wait_for_timeout(300)
        cell = await t.locator(f'.bday[data-date="{today_key}"]').inner_text(); print('today cell:', cell.replace('\n', ' | '))
        assert '3p Dentist' in cell and '6p Yoga class' in cell
        await t.screenshot(path=OUT + 'b5-board-events.png')
        # the Tasks / Plans filters: Plans hides events, Tasks hides chores and to-dos (and the counts); they hold on every tab
        await t.click('[data-action=boardfilter][data-key=showPlans]'); await t.wait_for_timeout(200)
        cell = await t.locator(f'.bday[data-date="{today_key}"]').inner_text(); assert 'Dentist' not in cell and 'K ' in cell
        await t.click('[data-action=boardtab][data-tab=k]'); await t.wait_for_timeout(200)
        assert 'Dentist' not in await t.locator(f'.bday[data-date="{today_key}"]').inner_text()
        await t.click('[data-action=boardtab][data-tab=home]'); await t.wait_for_timeout(200)
        await t.click('[data-action=boardfilter][data-key=showTasks]'); await t.wait_for_timeout(200)
        assert await t.locator('.bgrid .bchip').count() == 0 and await t.locator('.bgrid .bprog').count() == 0, 'both off: only the dates'
        await t.screenshot(path=OUT + 'b8-filters-off.png')
        await t.click('[data-action=boardfilter][data-key=showPlans]'); await t.wait_for_timeout(200)
        grid = await t.locator('.bgrid').inner_text()
        assert '3p Dentist' in grid and 'Vacuum' not in grid and 'Pay rent' not in grid, 'plans only'
        await t.click('[data-action=boardfilter][data-key=showTasks]'); await t.wait_for_timeout(200)
        assert 'Vacuum' in await t.locator('.bgrid').inner_text()
        await t.screenshot(path=OUT + 'b9-filters-on.png')
        # page 2: the day's plan, both people
        await t.click('.bdots [data-key=plan]'); await t.wait_for_timeout(700)
        plan = await t.locator('.bpage[data-key=plan]').inner_text(); print('plan:', plan.replace('\n', ' | '))
        for want in ['Dentist', 'Yoga class', 'Pay rent', 'Call the landlord', 'Stretch', 'view only']: assert want in plan, want
        assert await t.locator('.bplabel').inner_text() == 'Plan'
        await t.screenshot(path=OUT + 'b6-plan.png')
        # your own to-do checks off here; Kenzie's are view only
        await t.locator('.bpage[data-key=plan] li', has_text='Pay rent').locator('.bchk').click(); await t.wait_for_timeout(400)
        assert await t.locator('.bpage[data-key=plan] li.done', has_text='Pay rent').count() == 1
        assert await t.locator('.bpage[data-key=plan] li', has_text='Call the landlord').locator('.bchk[disabled]').count() == 1
        assert await t.locator('.bplabel').inner_text() == 'Plan', 'the card stays on the plan page after a redraw'
        # swipe on to the shared grocery list and check something off
        gkey = await t.locator('.bdots button').nth(2).get_attribute('data-key'); assert gkey.startswith('l:')
        await t.locator('[data-bcar]').evaluate('el => el.scrollTo({ left: el.clientWidth * 2 })'); await t.wait_for_timeout(500)
        assert await t.locator('.bplabel').inner_text() == 'Groceries'
        await t.locator(f'.bpage[data-key="{gkey}"] li', has_text='milk').locator('.bchk').click(); await t.wait_for_timeout(400)
        assert await t.locator(f'.bpage[data-key="{gkey}"] li.done', has_text='milk').count() == 1
        await t.screenshot(path=OUT + 'b7-groceries.png')
        # Kenzie's own checklist shows too, view only
        packing = t.locator('.bpage', has=t.locator('h2', has_text='Packing'))
        assert await packing.count() == 1 and await packing.locator('.bchk[disabled]').count() == 2
        # the Kerem tab: only Kerem's plan
        await t.click('[data-action=boardtab][data-tab=k]'); await t.wait_for_timeout(300)
        await t.click('.bdots [data-key=plan]'); await t.wait_for_timeout(600)
        plan = await t.locator('.bpage[data-key=plan]').inner_text()
        assert 'Dentist' in plan and 'Yoga class' not in plan
        assert await t.locator('.bpage', has=t.locator('h2', has_text='Packing')).count() == 0
        await t.click('[data-action=boardtab][data-tab=home]')

        # the second clock can be changed; a reload opens straight back to the board
        await t.click('[data-action=boardmenu]'); await t.wait_for_selector('#bset'); await t.wait_for_timeout(300); await t.screenshot(path=OUT + 'b3-settings.png')
        await t.select_option('#b-second', 'Istanbul'); await t.click('#bset [type=submit]'); await t.wait_for_timeout(300)
        assert 'Istanbul' in await t.locator('.bsecond').inner_text()
        await t.goto(URL); await t.wait_for_selector('.board .bgrid')
        assert t.url.endswith('#/board')
        await t.click('[data-action=boardmenu]'); await t.click('[data-action=boardoff]'); await t.wait_for_selector('.progress')
        assert not await t.evaluate("document.body.classList.contains('board-on')")
        await tctx.close()

        print('errors:', errs)
        assert not errs
        print('cleaning e2e passed')
        await b.close()

if __name__ == "__main__": asyncio.run(main())
