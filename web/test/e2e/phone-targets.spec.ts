// Phones: every control takes taps from at least 44 × 44 px (Apple's minimum; Material's is 48 dp), and text fields
// show 16 px text, so iOS Safari does not zoom in when one gets the focus (docs/DECISIONS.md "Phones: 44 px targets
// and 16 px fields"). Measured at 390×844 twice: as a touch phone, and as a narrow window with a mouse (so it holds by
// width alone, and the controls a phone hides behind a long press are measured too): what a tap
// really reaches, from the control's middle outwards (document.elementFromPoint), so a hit box drawn around a small
// control (touch-hit) counts and a neighbour drawn over it does not. It measures a cross through the middle (across
// and down), not every point of the box. A field counts with its <label> frame, a switch with its label, and a message
// box's text area (one line in a taller box) only by its text size. A control covered at its middle fails, unless a
// scrolling row it sits in has scrolled it out of sight. On the screens people use most on a phone.
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { ROOM_ID, routeRoom } from './rooms-mock'

// the room's answers come from page.route, which a service worker would go around
// popups open with a 150ms fade and scale (index.css animate-pop-in): these checks measure and read colours right
// after a click, so the page runs with reduced motion (no animation; docs/decisions/20261209-ui-polish-t3-chrome.md)
test.use({ viewport: { width: 390, height: 844 }, locale: 'en-US', serviceWorkers: 'block', reducedMotion: 'reduce' })

type Control = { what: string; w: number; h: number; font: number | null; covered?: true }

/** The controls on screen (not under the phone's tab bar) whose tap area is under 44 px, and the fields under 16 px.
 * `only`: just the controls matching this selector, each scrolled to the middle of the screen first (one below the
 * fold, in a menu, in a long page); `measured` counts them, so a test cannot pass on none. */
async function tooSmall(page: Page, only?: string): Promise<{ small: Control[]; fields: Control[]; measured: number }> {
  // the page settles (fonts, a list that loads, a late notice)
  await page.waitForLoadState('networkidle')
  await page.evaluate(() => document.fonts.ready)
  await page.waitForTimeout(300)
  return page.evaluate((only) => {
    // the phone's tab bar, unless a menu sheet is drawn over it (the message box's ＋ since TC-251): then the screen's bottom
    const tr = document.querySelector('[data-testid="tab-ai"]')?.getBoundingClientRect()
    const over = tr && document.elementFromPoint(tr.left + tr.width / 2, tr.top + tr.height / 2)?.closest('[role="menu"]')
    const bottom = tr && !over ? tr.top : innerHeight
    const sel = 'button, a[href], [role=tab], [role=menuitem], input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]), select, textarea, label:has(input[type=checkbox])'
    const small: Control[] = []
    const fields: Control[] = []
    let measured = 0
    for (const el of Array.from(document.querySelectorAll<HTMLElement>(only ?? sel))) {
      if (only) el.scrollIntoView({ block: 'center', inline: 'nearest' })
      const r = el.getBoundingClientRect()
      if (r.width < 1 || r.height < 1 || r.top < 0 || r.bottom > bottom || r.left < 0 || r.right > innerWidth) continue
      if (el.closest('[inert], [aria-hidden="true"], .sr-only-focusable')) continue
      // drawn see-through (a row's ⋯ that shows on hover with a mouse), or not taking taps at all
      let seen = true
      for (let p: HTMLElement | null = el; p && seen; p = p.parentElement) if (getComputedStyle(p).opacity === '0') seen = false
      const own = getComputedStyle(el)
      if (!seen || own.pointerEvents === 'none' || own.visibility !== 'visible') continue
      measured++
      const cx = r.left + r.width / 2
      const cy = r.top + r.height / 2
      const field = /^(INPUT|SELECT|TEXTAREA)$/.test(el.tagName)
      // a tap on a field's <label> frame (a search box's icon and padding) goes to the field
      const target = (field && el.closest('label')) || el
      const on = (x: number, y: number) => {
        const e = document.elementFromPoint(x, y)
        return !!e && (e === target || target.contains(e))
      }
      const what = `${el.getAttribute('data-testid') ?? el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().slice(0, 30)}"`
      if (!on(cx, cy)) {
        // scrolled out of a scrolling row (a tab past the end of the tabs): out of sight, not covered
        let clipped = false
        for (let p = el.parentElement; p; p = p.parentElement) {
          const cs = getComputedStyle(p)
          const b = p.getBoundingClientRect()
          if ((cs.overflowX !== 'visible' || cs.overflowY !== 'visible') && (cx < b.left || cx > b.right || cy < b.top || cy > b.bottom)) clipped = true
        }
        if (!clipped) small.push({ what, w: 0, h: 0, font: null, covered: true })
        continue
      }
      const reach = (dx: number, dy: number) => {
        let n = 0
        while (n < 30 && on(cx + dx * (n + 1), cy + dy * (n + 1))) n++
        return n
      }
      const c: Control = {
        what,
        w: reach(-1, 0) + reach(1, 0) + 1,
        h: reach(0, -1) + reach(0, 1) + 1,
        font: field ? parseFloat(getComputedStyle(el).fontSize) : null,
      }
      // a pixel for rounding: the reach is counted in whole pixels from a middle that can sit between two
      if ((c.w < 43 || c.h < 43) && el.tagName !== 'TEXTAREA') small.push(c)
      if (field && c.font! < 16) fields.push(c)
    }
    return { small, fields, measured }
  }, only)
}

async function expectPhoneSized(page: Page) {
  const { small, fields } = await tooSmall(page)
  expect(small, 'controls with a tap area under 44 px').toEqual([])
  expect(fields, 'fields with text under 16 px').toEqual([])
}

/** Every control matching `only` (at least `atLeast` of them, on screen) takes taps from 44 × 44 px; a field shows
 * 16 px text. */
async function expectTargets(page: Page, only: string, atLeast = 1) {
  const { small, fields, measured } = await tooSmall(page, only)
  expect(measured, `controls measured for ${only}`).toBeGreaterThanOrEqual(atLeast)
  expect(small, `${only}: a tap area under 44 px`).toEqual([])
  expect(fields, `${only}: text under 16 px`).toEqual([])
}

// QA TC-4741: the Android app measured the message box's 📎, mic and send at 35–37 dp, which is their drawn size (what
// the phone's view tree reports); each takes taps from a 44 px box around it (index.css touch-hit), and these say so on
// a touch phone, for a room's box and the AI chat's, in light and dark.
test.describe('a touch phone: the message box\'s buttons take taps from 44 px', () => {
  test.use({ hasTouch: true, isMobile: true })
  test.beforeEach(async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
  })
  for (const scheme of ['light', 'dark'] as const) {
    test(`a room: 📎, the mic and send (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await routeRoom(page, { members: [{ id: 'bob', name: 'Bob' }], messages: [{ id: '019a5f00-0000-7000-8000-000000000101', author: { id: 'bob', name: 'Bob' }, body: 'Can you check the deck?' }] })
      await signIn(page)
      await page.goto(`/rooms/${ROOM_ID}`)
      await expect(page.getByText('Can you check the deck?')).toBeVisible()
      await expectTargets(page, '[data-testid="room-attach"], [data-testid="voice-button"], [data-testid="room-send"]', 3)
      // with text in the box, send is live (its filled look) and still 44 px
      await page.getByTestId('room-input').fill('Looks good')
      await expectTargets(page, '[data-testid="room-send"]')
      await page.screenshot({ path: `../../shots/composer-room-390-${scheme}.png` })
    })
    test(`the AI chat: ＋, the mic and send (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme })
      await signIn(page)
      await page.goto('/new')
      await expect(page.getByTestId('composer-input')).toBeVisible()
      await page.getByTestId('composer-input').fill('Sum up the week')
      await expectTargets(page, '[data-testid="attach-button"], [data-testid="voice-button"], [data-testid="send"]', 3)
      await page.screenshot({ path: `../../shots/composer-ai-390-${scheme}.png` })
    })
  }
})

for (const touch of [true, false])
  test.describe(touch ? 'a touch phone' : 'a narrow window with a mouse', () => {
    test.use({ hasTouch: touch, isMobile: touch })

  test.beforeEach(async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
  })

  test('Home: the message box and its buttons', async ({ page }) => {
    await signIn(page)
    // a phone's new-chat box is its own page (`/` is 트리나's list, nav rail #673)
    await page.goto('/new')
    await expect(page.getByTestId('composer-input')).toBeVisible()
    await expectPhoneSized(page)
  })

  test('Team skills: the tabs, the search, Change, and each skill\'s ⋯', async ({ page }) => {
    await signIn(page)
    for (const [p, text] of [
      ['skills/weekly.md', '---\nname: weekly\ndescription: Weekly team report\n---\nSum up\n'],
      ['skills/offer.md', '---\nname: offer\ndescription: Write a price offer\n---\nRead it\n'],
    ]) expect((await page.request.post('/__test/file', { data: { path: p, text } })).ok()).toBeTruthy()
    await page.goto('/skills')
    await expect(page.getByTestId('skill-row').first()).toBeVisible()
    await expect(page.getByTestId('skill-editors-change')).toBeVisible()
    await expectPhoneSized(page)
  })

  test('a room: its header buttons and the message box', async ({ page }) => {
    await routeRoom(page, { members: [{ id: 'bob', name: 'Bob' }], messages: [{ id: '019a5f00-0000-7000-8000-000000000101', author: { id: 'bob', name: 'Bob' }, body: 'Can you check the deck?' }] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    await expect(page.getByText('Can you check the deck?')).toBeVisible()
    await expectPhoneSized(page)
  })

  test('Files: the tabs, New folder and Upload, the path, who sees the folder, each file\'s ⋯', async ({ page }) => {
    await signIn(page)
    await page.goto('/files?path=marketing')
    await expect(page.getByTestId('file-menu').first()).toBeVisible()
    await expect(page.getByTestId('folder-access-chip')).toBeVisible()
    await expectPhoneSized(page)
  })

  test('sign-in and join: the fields, the buttons and the links under them', async ({ page, browser }) => {
    await page.goto('/login')
    await expect(page.getByTestId('login-username')).toBeVisible()
    await expectPhoneSized(page)

    await signIn(page)
    const r = await page.request.post('/api/admin/team-link', { headers: { [CSRF_HEADER]: '1' }, data: {} })
    expect(r.status()).toBe(201)
    const link = new URL((await r.json()).link.url)
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', hasTouch: touch, isMobile: touch })
    const p = await ctx.newPage()
    await p.goto(link.pathname + link.hash)
    await expect(p.getByTestId('join-signin')).toBeVisible()
    await expectPhoneSized(p)
    await ctx.close()
  })

  test('Settings: the list, Profile\'s form and Notifications\' switches', async ({ page }) => {
    await signIn(page)
    await page.goto('/settings')
    await expect(page.getByTestId('settings-row-notifications')).toBeVisible()
    await expectPhoneSized(page)
    await page.goto('/settings/profile')
    await expect(page.getByRole('textbox').first()).toBeVisible()
    await expectPhoneSized(page)
    await page.goto('/settings/notifications')
    await expect(page.getByRole('checkbox').first()).toBeAttached()
    await expectPhoneSized(page)
  })

  // the second round (QA TC-189, on a Galaxy in Chrome at 411 px): the controls below the fold, in menus and on the
  // screens the first round did not measure
  test('a room\'s side chat: the starter chips', async ({ page }) => {
    await routeRoom(page, { members: [{ id: 'bob', name: 'Bob' }], messages: [{ id: '019a5f00-0000-7000-8000-000000000101', author: { id: 'bob', name: 'Bob' }, body: 'Can you check the deck?' }] })
    await signIn(page)
    await page.goto(`/rooms/${ROOM_ID}`)
    await page.getByTestId('room-side-chat-button').click()
    await expect(page.getByTestId('side-chat-starters')).toBeVisible()
    await expectTargets(page, '[data-testid^="side-chat-starter-"]', 2)
  })

  test('Files: a row\'s checkbox and ⋯ menu, the search box\'s ✕ clear of New folder, and the search results', async ({ page }) => {
    await signIn(page)
    expect((await page.request.post('/__test/file', { headers: { [CSRF_HEADER]: '1' }, data: { path: 'refund-guide.md', text: '# Refund rules\nA refund is paid within 14 days.\n' } })).ok()).toBeTruthy()
    await page.goto('/files?path=marketing')
    await expect(page.getByTestId('file-menu').first()).toBeVisible()
    // a phone shows the boxes while something is selected (a long press starts it)
    await page.getByTestId('file-check').first().dispatchEvent('click')
    await expect(page.getByTestId('file-check').first()).toBeChecked()
    await expectTargets(page, 'label:has(> [data-testid="file-check"])', 2)
    await page.getByTestId('file-check').first().dispatchEvent('click')
    await page.getByTestId('file-menu').first().click()
    await expectTargets(page, '[role="menu"] [role="menuitem"]', 2)
    await page.keyboard.press('Escape')
    // a phone's /files is 파일's places; the team folder's top is ?team=1 (nav rail #673, lib/newChat.ts)
    await page.goto('/files?team=1')
    await page.getByTestId('content-search-input').fill('refund')
    await expect(page.getByTestId('content-hit').first()).toBeVisible()
    await expectTargets(page, '[data-testid="content-hit-file"], [data-testid="content-hit"], [data-testid="name-hit"]', 3)
    // the ✕ takes taps from 44 px. It once overlapped New folder beside it by 2.3 px; since #475 a phone's Files has ⊕
    // in its top bar instead, so the ✕ has no neighbour (should New folder come back beside it, check the overlap again)
    await expectTargets(page, 'button[aria-label="Clear search"]')
    await expect(page.getByTestId('new-folder-button')).toHaveCount(0)
  })

  test('Settings: 화면\'s theme and text size, Profile\'s language, Usage\'s period and the team\'s usage link', async ({ page }) => {
    await signIn(page)
    // the theme and the text size are 화면's (docs/decisions/20261211-settings-groups-appearance.md)
    await page.goto('/settings/appearance')
    await expect(page.getByTestId('text-size')).toBeAttached()
    // the theme's three cards
    await expectTargets(page, '[role="radiogroup"] [role="radio"]', 3)
    await expectTargets(page, '[data-testid="text-size"]')
    // the language is one row with a sheet since ab0b0abd2 / 59971c01e (owner 2026-11-16), no longer a row of radios
    await page.goto('/settings/profile')
    await expectTargets(page, 'button[data-testid="profile-locale"]')
    await page.goto('/settings/usage')
    await expect(page.getByTestId('my-usage-team-link')).toBeAttached()
    await expectTargets(page, '[data-testid="my-usage-period"], [data-testid="my-usage-team-link"]', 2)
  })

  test('the invite page on a phone\'s browser: "Copy invite & get the app" and "Continue in the browser"', async ({ page, browser }) => {
    await signIn(page)
    const r = await page.request.post('/api/admin/invites', { headers: { [CSRF_HEADER]: '1' }, data: { role: 'member', groupIds: [] } })
    expect(r.status()).toBe(201)
    const { token } = await r.json()
    const android = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36'
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, locale: 'en-US', userAgent: android, hasTouch: touch, isMobile: touch })
    const p = await ctx.newPage()
    await p.goto(`/invite/${token}`)
    await expect(p.getByTestId('get-app')).toBeVisible()
    await expectTargets(p, '[data-testid="get-app-store"], [data-testid="get-app-web"]', 2)
    await ctx.close()
  })

  test('Admin: System\'s "Learn more", Team settings\' "Learn more", Members\' ⌄ beside Invite', async ({ page }) => {
    await signIn(page)
    // (the connected folders' line, a page of its own on a phone: pages/admin/systemGroups.ts)
    await page.goto('/admin/system/connected')
    await expect(page.getByRole('button', { name: 'Learn more' }).first()).toBeVisible()
    await expectTargets(page, 'button[aria-expanded].font-medium.whitespace-nowrap')
    // a setting row's "Learn more" (admin/common.tsx), and the switch beside it still takes its own taps
    await page.goto('/admin/settings')
    await page.getByText('AI engine', { exact: true }).click()
    await expect(page.getByTestId('shared-subscriptions-row-more')).toBeAttached()
    await expectTargets(page, '[data-testid="shared-subscriptions-row-more"], [data-testid="shared-subscriptions-row"] label:has(input[type=checkbox])', 2)
    await page.goto('/admin/members')
    await expect(page.getByTestId('invite-new-more')).toBeVisible()
    await expectTargets(page, '[data-testid="invite-new"], [data-testid="invite-new-more"]', 2)
  })

  // (Scheduled's search with its ✕ is a computer's: a phone has a field of its own in the page, without one)
  test('the ✕ in the file picker\'s search: 44 px, where it was', async ({ page }) => {
    await signIn(page)
    // a phone's new-chat box is its own page (`/` is 트리나's list, nav rail #673)
    await page.goto('/new')
    await page.getByTestId('attach-button').click()
    await page.getByTestId('attach-team').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByTestId('picker-search').fill('data')
    const clear = dialog.getByRole('button', { name: 'Clear search' })
    await expect(clear).toBeVisible()
    await expectTargets(page, '[role="dialog"] button[aria-label="Clear search"]')
    const [c, s] = [(await clear.boundingBox())!, (await dialog.getByTestId('picker-search').boundingBox())!]
    expect(Math.round(s.x + s.width - (c.x + c.width))).toBe(8)
  })

  // the third round (a real phone): the message box's ＋ menu, the team file picker's path and folders, the 404 page,
  // and a Files row's ⋯ menu on the last row (a sheet since #475: checked in full sight)
  test('the message box\'s ＋ menu and the team file picker\'s "Team folder" and folders', async ({ page }) => {
    await signIn(page)
    // a phone's new-chat box is its own page (`/` is 트리나's list, nav rail #673)
    await page.goto('/new')
    await page.getByTestId('attach-button').click()
    await expect(page.getByTestId('attach-team')).toBeVisible()
    await expectTargets(page, '[role="menu"] [data-testid^="attach-"][role="menuitem"]', 3)
    await page.getByTestId('attach-team').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('picker-folder').first()).toBeVisible()
    await expectTargets(page, '[role="dialog"] [data-testid="picker-crumb-root"], [role="dialog"] [data-testid="picker-folder"]', 2)
    // inside a folder: the path's folder button too
    await dialog.getByTestId('picker-folder').first().click()
    await expect(dialog.locator('nav button')).toHaveCount(2)
    await expectTargets(page, '[role="dialog"] nav button', 2)
  })

  test('the 404 page\'s "Go to Home"', async ({ page }) => {
    await signIn(page)
    await page.goto('/no-such-page')
    await expect(page.getByTestId('not-found')).toBeVisible()
    await expectTargets(page, '[data-testid="not-found"] a')
  })

  test('Files: the last row\'s ⋯ menu is a sheet in full sight, its items tappable above the tab bar', async ({ page }) => {
    await signIn(page)
    for (let i = 0; i < 16; i++)
      expect((await page.request.post('/__test/file', { headers: { [CSRF_HEADER]: '1' }, data: { path: `many/note-${String(i).padStart(2, '0')}.md`, text: `# Note ${i}\n` } })).ok()).toBeTruthy()
    await page.goto('/files?path=many')
    const menus = page.getByTestId('file-menu')
    await expect(menus).toHaveCount(16)
    await menus.last().scrollIntoViewIfNeeded()
    await menus.last().click()
    const menu = page.getByRole('menu')
    await expect(menu).toBeVisible()
    const m = (await menu.boundingBox())!
    expect(m.y).toBeGreaterThanOrEqual(0)
    expect(m.y + m.height).toBeLessThanOrEqual(844)
    // every item takes a tap at its middle (nothing, the tab bar included, drawn over it), from 44 px
    const items = menu.getByRole('menuitem')
    expect(await items.count()).toBeGreaterThanOrEqual(3)
    for (const it of await items.all()) {
      const r = (await it.boundingBox())!
      expect(r.y + r.height).toBeLessThanOrEqual(844)
      expect(await it.evaluate((el, [x, y]) => { const hit = document.elementFromPoint(x!, y!); return !!hit && (hit === el || el.contains(hit)) }, [r.x + r.width / 2, r.y + r.height / 2])).toBe(true)
      expect(r.height).toBeGreaterThanOrEqual(44)
    }
  })
  })

for (const width of [768, 1440])
  test(`a computer or tablet keeps its sizes at ${width} px: 36 px buttons and 15 px fields`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/login')
    expect((await page.getByTestId('login-submit').boundingBox())!.height).toBe(36)
    expect(await page.getByTestId('login-username').evaluate((el) => getComputedStyle(el).fontSize)).toBe('15px')
  })

// computers keep the desktop layout: these were 20 / 36 / 28 / 36 before computers read at 15px (22px lines, docs/DECISIONS.md
// "Computers read at the phone's sizes"); each grew by the 2px of the line, nothing else changed
const KEPT = { notFound: 22, attachItem: 38, crumb: 30, folderRow: 38 }

for (const width of [768, 1440])
  test(`a computer or tablet at ${width} px keeps the ＋ menu, the picker and the 404 link at their computer sizes`, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 })
    await reset(page, { teamLocale: 'en', usersFollowTeam: true, withAdmin: true })
    await signIn(page)
    await page.goto('/no-such-page')
    expect((await page.locator('[data-testid="not-found"] a').boundingBox())!.height).toBe(KEPT.notFound)
    await page.goto('/')
    await page.getByTestId('attach-button').click()
    expect((await page.getByTestId('attach-team').boundingBox())!.height).toBe(KEPT.attachItem)
    await page.getByTestId('attach-team').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByTestId('picker-folder').first()).toBeVisible()
    expect((await dialog.getByTestId('picker-crumb-root').boundingBox())!.height).toBe(KEPT.crumb)
    expect((await dialog.getByTestId('picker-folder').first().boundingBox())!.height).toBe(KEPT.folderRow)
    await page.keyboard.press('Escape')
  })
