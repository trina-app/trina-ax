// The AI's browser in the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md), the web half against the
// mock server: Settings › AI browser › "Your Chrome" (how to connect; a linked Chrome with Disconnect), and the extension's
// Connect page /connect-chrome: a signed-out visitor signs in and comes back with the challenge, Connect moves the tab
// to /connect-chrome/done with the code only after #, a page opened without a challenge offers nothing. The extension
// itself is tests/e2e/chrome-extension.spec.ts.
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { CHROME_CONNECT_DONE_PATH, ChromeProfileTag } from '@mycel/shared/api'
import { OWNER, realErrors, reset, signIn, watchConsole } from './helpers'

const CHALLENGE = 'abcDEF0123456789_-abcDEF0123456789_-abcDEF0'
/** where a browser profile keeps its tag for the team (pages/ConnectChrome.tsx PROFILE_TAG_KEY) */
const PROFILE_TAG_KEY = 'mycel.chromeProfileTag'

test('Settings › AI browser on a computer: how to connect, then the linked Chrome; Disconnect takes it away at once', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await page.goto('/settings/browser')
  const section = page.getByTestId('chrome-link')
  await expect(section.getByTestId('chrome-link-how')).toContainText('127.0.0.1')
  // the extension linked this Chrome: the next read (every 10 s, or on focus) shows it
  expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: [{ label: 'Chrome on Mac', online: true }] } })).ok()).toBe(true)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(section.getByTestId('chrome-link-label')).toHaveText('Chrome on Mac')
  await expect(section.getByTestId('chrome-link-state')).toHaveText('연결됨')
  // a browser, not the desktop app: no line about the app's own browser
  await expect(section.getByTestId('chrome-uses-both')).toHaveCount(0)
  // Disconnect is on the profile's page (quiet words at the bottom), not in the list
  await expect(section.getByTestId('chrome-link-disconnect')).toHaveCount(0)
  await section.getByTestId('chrome-link-open').click()
  await section.getByTestId('chrome-link-disconnect').click()
  await expect(section.getByTestId('chrome-link-how')).toBeVisible()
  await expect(section.getByTestId('chrome-link-row')).toHaveCount(0)
  expect(realErrors(errors)).toEqual([])
})

test('Settings › AI browser: several profiles, each renamed on its page, with its own sites and one site choice', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: [{ label: 'Chrome on Mac', online: true }, { label: 'Edge on Mac', sites: ['naver.com'] }] } })).ok()).toBe(true)
  await signIn(page)
  await page.goto('/settings/browser')
  const rows = page.getByTestId('chrome-link-row')
  await expect(rows).toHaveCount(2)
  await expect(page.getByTestId('chrome-link-another')).toBeVisible()
  // a row opens its profile's page in place of the list
  await rows.first().getByTestId('chrome-link-open').click()
  const detail = page.getByTestId('chrome-link-detail')
  await expect(detail).toBeVisible()
  await expect(rows).toHaveCount(0)
  // rename: the button, a new name, Enter
  await detail.getByTestId('chrome-link-rename').click()
  await detail.getByTestId('chrome-link-name').fill('업무 메일')
  await detail.getByTestId('chrome-link-name').press('Enter')
  await expect(detail.getByTestId('chrome-link-label')).toHaveText('업무 메일')
  // its sites: add one (an address is kept as its site), then only these
  await detail.getByTestId('chrome-link-site-open').click()
  await detail.getByTestId('chrome-link-site-input').fill('https://mail.google.com/mail/u/0')
  await detail.getByTestId('chrome-link-site-add').click()
  await expect(detail.getByTestId('chrome-link-site')).toHaveText('mail.google.com')
  await detail.getByTestId('chrome-link-mode').selectOption('listed')
  await expect(detail.getByTestId('chrome-link-mode')).toHaveValue('listed')
  // back: the list, its row says the new setting; the other profile keeps its own list; a chip's × removes its site
  await detail.getByTestId('chrome-link-back').click()
  await expect(rows.first().getByTestId('chrome-link-summary')).toHaveText('정한 사이트만 · 1개')
  await rows.nth(1).getByTestId('chrome-link-open').click()
  await detail.getByTestId('chrome-link-site-remove').click()
  await expect(detail.getByTestId('chrome-link-site')).toHaveCount(0)
  const saved = await (await page.request.get('/api/chrome/links')).json() as { links: { label: string; sites: string[]; onlyListed: boolean }[] }
  expect(saved.links.map((l) => [l.label, l.sites, l.onlyListed])).toEqual([['업무 메일', ['mail.google.com'], true], ['Edge on Mac', [], false]])
  expect(realErrors(errors)).toEqual([])
})

test('Settings › AI browser: "모든 프로필에서 모든 사이트·방문 기록 허용" covers every profile; one profile still narrows to its list', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: [{ label: 'Chrome on Mac', online: true }, { label: 'Edge on Mac', online: true, sites: ['naver.com'] }] } })).ok()).toBe(true)
  await signIn(page)
  await page.goto('/settings/browser')
  const rows = page.getByTestId('chrome-link-row')
  const detail = page.getByTestId('chrome-link-detail')
  await expect(rows).toHaveCount(2)
  const every = page.getByTestId('chrome-all-profiles-switch')
  await expect(every).not.toBeChecked()
  await expect(rows.first().getByTestId('chrome-link-summary')).toHaveText('사이트마다 묻기')
  await expect(rows.nth(1).getByTestId('chrome-link-summary')).toHaveText('사이트마다 묻기 · 1개 허용')
  await page.getByTestId('chrome-all-profiles').locator('label').filter({ has: every }).click()
  await expect(every).toBeChecked()
  // every profile: all sites, said on each row, and "ask" is not a choice on its page now
  for (const i of [0, 1]) {
    await expect(rows.nth(i).getByTestId('chrome-link-summary')).toHaveText('모든 사이트 허용 (모든 프로필)')
    await rows.nth(i).getByTestId('chrome-link-open').click()
    await expect(detail.getByTestId('chrome-link-mode')).toHaveValue('all')
    await expect(detail.locator('option[value="all"]')).toHaveText('모든 사이트 허용 (모든 프로필)')
    await expect(detail.locator('option[value="ask"]')).toHaveCount(0)
    if (i === 0) await detail.getByTestId('chrome-link-back').click()
  }
  // one profile narrows to its own list (the second profile's page is open)
  await detail.getByTestId('chrome-link-mode').selectOption('listed')
  await expect(detail.getByTestId('chrome-link-mode')).toHaveValue('listed')
  await detail.getByTestId('chrome-link-back').click()
  await expect(rows.nth(1).getByTestId('chrome-link-summary')).toHaveText('정한 사이트만 · 1개')
  await expect(rows.first().getByTestId('chrome-link-summary')).toHaveText('모든 사이트 허용 (모든 프로필)')
  const saved = await (await page.request.get('/api/chrome/links')).json() as { links: { onlyListed: boolean; allSites?: boolean }[]; allProfiles: { on: boolean } }
  expect(saved.allProfiles.on).toBe(true)
  expect(saved.links.map((l) => [l.onlyListed, !!l.allSites])).toEqual([[false, false], [true, false]])
  expect(realErrors(errors)).toEqual([])
})

// docs/decisions/20261209-browsers-list-rows.md: one compact row per profile (the owner has about ten), the explanations
// once above them; a row opens its profile's page in place of the list (list → detail)
test('Settings › AI browser: one compact row per profile in every state; a row opens its page; no serious axe finding', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  const ago = new Date(Date.now() - 3 * 3600_000).toISOString()
  expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: [
    { label: 'Personal (mina@example.com)', email: 'mina@example.com', browser: 'Chrome on Mac', online: true, history: true, sites: ['naver.com'] },
    { label: 'Lab (lab@example.com)', email: 'lab@example.com', browser: 'Chrome on Mac', online: true, allSites: true, history: true },
    { label: 'team trina', browser: 'Edge on Mac', available: false, notConnected: 'no_app', lastSeenAt: ago, history: false },
    { label: 'Only work', browser: 'Chrome on Mac', online: true, onlyListed: true, history: true },
  ] } })).ok()).toBe(true)
  await signIn(page)
  await page.goto('/settings/browser')
  const rows = page.getByTestId('chrome-link-row')
  const detail = page.getByTestId('chrome-link-detail')
  await expect(rows).toHaveCount(4)
  // the explanations once, above the rows
  await expect(page.getByTestId('chrome-links-desc')).toHaveCount(1)
  // the name without the account in it; the account apart
  await expect(rows.first().getByTestId('chrome-link-label')).toHaveText('Personal')
  await expect(rows.first().getByTestId('chrome-link-account')).toHaveText('mina@example.com · Chrome on Mac')
  // each row says its setting in words (no control in the list)
  await expect(page.locator('[data-testid="chrome-link-row"] select, [data-testid="chrome-link-row"] input')).toHaveCount(0)
  await expect(rows.first().getByTestId('chrome-link-summary')).toHaveText('사이트마다 묻기 · 1개 허용')
  await expect(rows.nth(1).getByTestId('chrome-link-summary')).toHaveText('모든 사이트 허용')
  await expect(rows.nth(2).getByTestId('chrome-link-summary')).toHaveText('연결 안 됨')
  await expect(rows.nth(2).getByTestId('chrome-link-account')).toHaveText('마지막 사용 3시간 전 · Edge on Mac')
  await expect(rows.nth(3).getByTestId('chrome-link-summary')).toHaveText('정한 사이트 없음 · 모두 막혀요')
  await expect(detail).toHaveCount(0)
  // by keyboard: Enter on a row opens its page, the focus on its name
  const open = rows.first().getByTestId('chrome-link-open')
  await open.focus()
  await page.keyboard.press('Enter')
  await expect(detail.getByTestId('chrome-link-label')).toBeFocused()
  await expect(detail.getByTestId('chrome-link-mode')).toHaveValue('ask')
  await expect(detail.getByTestId('chrome-link-site')).toHaveText('naver.com')
  await expect(detail.getByTestId('chrome-link-disconnect')).toBeVisible()
  // back: the list again, the focus on the row it came from; Escape is the dialog's, not a way back
  await detail.getByTestId('chrome-link-back').click()
  await expect(open).toBeFocused()
  // Space opens a row too; a profile that is not connected says what to do on its page, and its history switch saves
  await rows.nth(2).getByTestId('chrome-link-open').focus()
  await page.keyboard.press('Space')
  await expect(detail.getByTestId('chrome-link-state')).toHaveText('연결 안 됨 · 마지막 사용 3시간 전')
  await expect(detail.getByTestId('chrome-link-unreachable-hint')).toBeVisible()
  await detail.getByTestId('chrome-link-history-place').getByText('방문 기록에서 페이지 찾기', { exact: true }).click()
  await expect(detail.getByTestId('chrome-link-history')).toBeChecked()
  await expect.poll(async () => ((await (await page.request.get('/api/chrome/links')).json()) as { links: { history?: boolean }[] }).links[2]!.history).toBe(true)
  for (const where of ['detail', 'list'] as const) {
    if (where === 'list') await detail.getByTestId('chrome-link-back').click()
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      // colours measured at their end value, not in the middle of a theme fade (as a11y.spec.ts does)
      await page.mouse.move(0, 0)
      await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))))
      const r = await new AxeBuilder({ page }).include('[data-testid="chrome-link"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${where} ${scheme}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
    }
  }
  // Disconnect on a profile's page: the list again, without it
  await rows.nth(1).getByTestId('chrome-link-open').click()
  await detail.getByTestId('chrome-link-disconnect').click()
  await expect(rows).toHaveCount(3)
  await expect(page.getByTestId('chrome-links-title')).toBeFocused()
  expect(realErrors(errors)).toEqual([])
})

test('/connect-chrome: signed out it signs in first and comes back; Connect goes to the done page with the code after #', async ({ page }) => {
  await reset(page)
  await page.goto(`/connect-chrome?challenge=${CHALLENGE}`)
  await expect(page).toHaveURL(/\/login\?next=/)
  await page.getByTestId('login-username').fill(OWNER.username)
  await page.getByTestId('login-password').fill(OWNER.password)
  await page.getByTestId('login-submit').click()
  await expect(page).toHaveURL(new RegExp(`/connect-chrome\\?challenge=${CHALLENGE}$`))
  await expect(page.getByTestId('connect-chrome-host')).toHaveText(new URL(page.url()).host)
  await expect(page.getByTestId('connect-chrome-account')).toContainText(`@${OWNER.username}`)
  const pair = page.waitForRequest((r) => r.url().endsWith('/api/chrome/pair') && r.method() === 'POST')
  await page.getByTestId('connect-chrome-connect').click()
  // the challenge and this browser profile's own tag, the one it keeps for the team (one link per profile on a relink,
  // docs/decisions/20261130-browser-relink-and-phone.md)
  const sent = (await pair).postDataJSON() as { challenge: string; profileTag: string }
  expect(Object.keys(sent).sort()).toEqual(['challenge', 'profileTag'])
  expect(sent.challenge).toBe(CHALLENGE)
  expect(ChromeProfileTag.safeParse(sent.profileTag).success).toBe(true)
  expect(await page.evaluate((k) => localStorage.getItem(k), PROFILE_TAG_KEY)).toBe(sent.profileTag)
  await expect(page).toHaveURL(new RegExp(`${CHROME_CONNECT_DONE_PATH}#code=[A-Za-z0-9_-]{43}$`))
  await expect(page.getByTestId('connect-chrome-done')).toBeVisible()
})

test('/connect-chrome without a challenge: one plain line, no Connect; Cancel with one goes to the done page marked cancelled, nothing paired', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/connect-chrome')
  await expect(page.getByTestId('connect-chrome-missing')).toBeVisible()
  await expect(page.getByTestId('connect-chrome-connect')).toHaveCount(0)
  await page.goto('/connect-chrome?challenge=short')
  await expect(page.getByTestId('connect-chrome-missing')).toBeVisible()
  await page.goto(`/connect-chrome?challenge=${CHALLENGE}`)
  const pairs: string[] = []
  page.on('request', (r) => { if (r.url().endsWith('/api/chrome/pair')) pairs.push(r.method()) })
  await page.getByTestId('connect-chrome-cancel').click()
  // the extension closes this tab and its popup is back on Connect (pages/ConnectChrome.tsx)
  await expect(page).toHaveURL(new RegExp(`${CHROME_CONNECT_DONE_PATH}#cancelled$`))
  await expect(page.getByTestId('connect-chrome-cancelled')).toBeVisible()
  await expect(page.getByTestId('connect-chrome-done')).toHaveCount(0)
  expect(pairs).toEqual([])
})

// docs/decisions/20261128-chrome-app-led-linking.md: inside the desktop app, Settings › AI browser lists this computer's
// profiles; the app asks this page for a pair code and tells it when a profile linked (notice with Undo)
test('desktop app: the profiles of this computer, Connect / Connect all, the pair code for the app, the notice with Undo', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await page.addInitScript(() => {
    const noop = () => {}
    const w = window as unknown as Record<string, unknown>
    const calls: unknown[] = []
    let pair: ((r: { challenge: string }) => Promise<{ code: string } | null>) | null = null
    let linked: ((l: { linkId: string; label: string; browser: string }) => void) | null = null
    w.__chromeCalls = calls
    w.__askPair = (challenge: string) => pair!({ challenge })
    w.__linked = (l: { linkId: string; label: string; browser: string }) => linked!(l)
    w.mycelDesktop = {
      bridgeVersion: 1, appVersion: '0.21.0', platform: 'darwin',
      browser: { run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [], error: 'no pane' }), cancel: noop },
      pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
      connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: location.origin, fingerprintMismatch: false }), onChange: () => noop },
      notify: noop,
      chromeProfiles: {
        list: async () => [
          { browser: 'chrome', dir: 'Default', name: 'Work', email: 'owner@work.example', installed: true },
          { browser: 'chrome', dir: 'Profile 1', name: 'Home', email: 'owner@home.example', installed: true },
          { browser: 'edge', dir: 'Default', name: 'Person 1', installed: false },
        ],
        connect: async (p: unknown) => { calls.push(p); return 'pair' },
        onPairRequest: (cb: typeof pair) => { pair = cb; return () => { pair = null } },
        onLinked: (cb: typeof linked) => { linked = cb; return () => { linked = null } },
      },
    }
  })
  await signIn(page)
  await page.goto('/settings/browser')
  const list = page.getByTestId('chrome-profiles')
  await expect(list.getByTestId('chrome-profile-row')).toHaveCount(3)
  await expect(list.getByTestId('chrome-profile-connect').last()).toHaveAttribute('aria-label', /Edge/)
  await list.getByTestId('chrome-profile-connect').first().click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __chromeCalls: unknown[] }).__chromeCalls.length)).toBe(1)
  expect(await page.evaluate(() => (window as unknown as { __chromeCalls: unknown[] }).__chromeCalls[0])).toEqual({ browser: 'chrome', dir: 'Default' })
  // the app asks this signed-in page for a pair code bound to the extension's challenge
  const got = await page.evaluate((c) => (window as unknown as { __askPair(c: string): Promise<{ code: string } | null> }).__askPair(c), CHALLENGE)
  expect(got?.code).toMatch(/^[A-Za-z0-9_-]{43}$/)
  // the extension linked: it shows in the list as connected, with the notice and Undo
  expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: [{ label: 'Work', email: 'owner@work.example', browser: 'Chrome on Mac', online: true }] } })).ok()).toBe(true)
  const linkId = (await (await page.request.get('/api/chrome/links')).json()).links[0].id as string
  await page.evaluate((id) => (window as unknown as { __linked(l: unknown): void }).__linked({ linkId: id, label: 'Work', browser: 'Chrome' }), linkId)
  const toast = page.getByTestId('toast').filter({ hasText: 'Work' })
  await expect(toast).toBeVisible()
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(list.getByTestId('chrome-profile-row')).toHaveCount(2)
  // Undo disconnects that link
  await toast.getByTestId('toast-link').click()
  await expect.poll(async () => (await (await page.request.get('/api/chrome/links')).json()).links.length).toBe(0)
  await page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(list.getByTestId('chrome-profile-row')).toHaveCount(3)
  // Connect all: every profile still to connect, one after the other, the Edge one without the extension too (its store
  // page; walk of 2026-12-04)
  await list.getByTestId('chrome-profiles-all').click()
  await expect.poll(() => page.evaluate(() => (window as unknown as { __chromeCalls: unknown[] }).__chromeCalls.length), { timeout: 15_000 }).toBe(4)
  expect(realErrors(errors)).toEqual([])
})
