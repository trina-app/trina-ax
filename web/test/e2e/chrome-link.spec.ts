// The AI's browser in the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md), the web half against the
// mock server: Settings › AI browser › "Your Chrome" (how to connect; a linked Chrome with Disconnect), and the extension's
// Connect page /connect-chrome: a signed-out visitor signs in and comes back with the challenge, Connect moves the tab
// to /connect-chrome/done with the code only after #, a page opened without a challenge offers nothing. The extension
// itself is tests/e2e/chrome-extension.spec.ts.
import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { CHROME_CONNECT_DONE_PATH } from '@mycel/shared/api'
import { OWNER, realErrors, reset, signIn, watchConsole } from './helpers'

const CHALLENGE = 'abcDEF0123456789_-abcDEF0123456789_-abcDEF0'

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
  // Disconnect is a quiet action under the row's More, not a big button on the row
  await expect(section.getByTestId('chrome-link-disconnect')).toHaveCount(0)
  await section.getByTestId('chrome-link-more').click()
  await section.getByTestId('chrome-link-disconnect').click()
  await expect(section.getByTestId('chrome-link-how')).toBeVisible()
  await expect(section.getByTestId('chrome-link-row')).toHaveCount(0)
  expect(realErrors(errors)).toEqual([])
})

test('Settings › AI browser: several profiles, each renamed in place, with its own sites and one site choice', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: [{ label: 'Chrome on Mac', online: true }, { label: 'Edge on Mac', sites: ['naver.com'] }] } })).ok()).toBe(true)
  await signIn(page)
  await page.goto('/settings/browser')
  const rows = page.getByTestId('chrome-link-row')
  await expect(rows).toHaveCount(2)
  await expect(page.getByTestId('chrome-link-another')).toBeVisible()
  // rename: the pencil, a new name, Enter
  const first = rows.first()
  await first.getByTestId('chrome-link-more').click()
  await expect(first.getByTestId('chrome-link-more')).toHaveAttribute('aria-expanded', 'true')
  await first.getByTestId('chrome-link-rename').click()
  await first.getByTestId('chrome-link-name').fill('업무 메일')
  await first.getByTestId('chrome-link-name').press('Enter')
  await expect(first.getByTestId('chrome-link-label')).toHaveText('업무 메일')
  // its sites: add one (an address is kept as its site), then only these
  await first.getByTestId('chrome-link-site-open').click()
  await first.getByTestId('chrome-link-site-input').fill('https://mail.google.com/mail/u/0')
  await first.getByTestId('chrome-link-site-add').click()
  await expect(first.getByTestId('chrome-link-site')).toHaveText('mail.google.com')
  await first.getByTestId('chrome-link-mode').selectOption('listed')
  await expect(first.getByTestId('chrome-link-mode')).toHaveValue('listed')
  // the other profile keeps its own list; a chip's × removes its site
  const second = rows.nth(1)
  await second.getByTestId('chrome-link-more').click()
  await second.getByTestId('chrome-link-site-remove').click()
  await expect(second.getByTestId('chrome-link-site')).toHaveCount(0)
  const saved = await (await page.request.get('/api/chrome/links')).json() as { links: { label: string; sites: string[]; onlyListed: boolean }[] }
  expect(saved.links.map((l) => [l.label, l.sites, l.onlyListed])).toEqual([['업무 메일', ['mail.google.com'], true], ['Edge on Mac', [], false]])
  expect(realErrors(errors)).toEqual([])
})

test('Settings › AI browser: "모든 프로필에서 사이트 묻지 않기" covers every profile; one profile still narrows to its list', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  expect((await page.request.post('/__test/chrome', { data: { username: OWNER.username, links: [{ label: 'Chrome on Mac', online: true }, { label: 'Edge on Mac', sites: ['naver.com'] }] } })).ok()).toBe(true)
  await signIn(page)
  await page.goto('/settings/browser')
  const rows = page.getByTestId('chrome-link-row')
  await expect(rows).toHaveCount(2)
  const every = page.getByTestId('chrome-all-profiles-switch')
  await expect(every).not.toBeChecked()
  await expect(rows.first().getByTestId('chrome-link-mode')).toHaveValue('ask')
  await page.getByTestId('chrome-all-profiles').locator('label').filter({ has: every }).click()
  await expect(every).toBeChecked()
  // every profile: all sites, and "ask" is not a choice there now
  for (const i of [0, 1]) {
    await expect(rows.nth(i).getByTestId('chrome-link-mode')).toHaveValue('all')
    await expect(rows.nth(i).locator('option[value="all"]')).toHaveText('모든 사이트 허용 (전체 설정)')
    await expect(rows.nth(i).locator('option[value="ask"]')).toHaveCount(0)
  }
  // one profile narrows to its own list
  await rows.nth(1).getByTestId('chrome-link-mode').selectOption('listed')
  await expect(rows.nth(1).getByTestId('chrome-link-mode')).toHaveValue('listed')
  await expect(rows.first().getByTestId('chrome-link-mode')).toHaveValue('all')
  const saved = await (await page.request.get('/api/chrome/links')).json() as { links: { onlyListed: boolean; allSites?: boolean }[]; allProfiles: { on: boolean } }
  expect(saved.allProfiles.on).toBe(true)
  expect(saved.links.map((l) => [l.onlyListed, !!l.allSites])).toEqual([[false, false], [true, false]])
  expect(realErrors(errors)).toEqual([])
})

// docs/decisions/20261209-browsers-list-rows.md: one compact row per profile (the owner has about ten), the explanations
// once above them, the rest of a row behind its More
test('Settings › AI browser: one compact row per profile in every state; More opens the rest; no serious axe finding', async ({ page }) => {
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
  await expect(rows).toHaveCount(4)
  // the explanations once, above the rows
  await expect(page.getByTestId('chrome-links-desc')).toHaveCount(1)
  // the name without the account in it; the account apart
  await expect(rows.first().getByTestId('chrome-link-label')).toHaveText('Personal')
  await expect(rows.first().getByTestId('chrome-link-account')).toHaveText('mina@example.com · Chrome on Mac')
  // not connected: its words and what to do; connected: the dot (its word for screen readers)
  await expect(rows.nth(2).getByTestId('chrome-link-state')).toHaveText('연결 안 됨 · 마지막 사용 3시간 전')
  await expect(rows.nth(2).getByTestId('chrome-link-unreachable-hint')).toBeVisible()
  // every row closed at first; only listed sites with none says so on its closed row
  await expect(page.getByTestId('chrome-link-panel')).toHaveCount(0)
  await expect(rows.nth(3).getByTestId('chrome-link-only-count')).toHaveText('아직 정한 사이트 없음 · 모두 막혀요')
  // More by keyboard: the row's choice line, its sites, Rename and Disconnect
  const more = rows.first().getByTestId('chrome-link-more')
  await more.focus()
  await page.keyboard.press('Enter')
  await expect(more).toHaveAttribute('aria-expanded', 'true')
  await expect(rows.first().getByTestId('chrome-link-site')).toHaveText('naver.com')
  await expect(rows.first().getByTestId('chrome-link-disconnect')).toBeVisible()
  // one row open at a time: opening another closes this one
  await rows.nth(3).getByTestId('chrome-link-more').click()
  await expect(rows.nth(3).getByTestId('chrome-link-site-input')).toBeVisible()
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await expect(page.getByTestId('chrome-link-panel')).toHaveCount(1)
  // history search is not on the closed row: under More, a labeled switch that saves the profile's choice
  await expect(rows.nth(2).getByTestId('chrome-link-history')).toHaveCount(0)
  await rows.nth(2).getByTestId('chrome-link-more').click()
  await rows.nth(2).getByTestId('chrome-link-history-place').getByText('방문 기록에서 페이지 찾기', { exact: true }).click()
  await expect(rows.nth(2).getByTestId('chrome-link-history')).toBeChecked()
  await expect.poll(async () => ((await (await page.request.get('/api/chrome/links')).json()) as { links: { history?: boolean }[] }).links[2]!.history).toBe(true)
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    // colours measured at their end value, not in the middle of a theme fade (as a11y.spec.ts does)
    await page.mouse.move(0, 0)
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))))
    const r =await new AxeBuilder({ page }).include('[data-testid="chrome-link"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${scheme}: ${v.id} ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
  }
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
  expect((await pair).postDataJSON()).toEqual({ challenge: CHALLENGE })
  await expect(page).toHaveURL(new RegExp(`${CHROME_CONNECT_DONE_PATH}#code=[A-Za-z0-9_-]{43}$`))
  await expect(page.getByTestId('connect-chrome-done')).toBeVisible()
})

test('/connect-chrome without a challenge: one plain line, no Connect; Cancel with one goes Home', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/connect-chrome')
  await expect(page.getByTestId('connect-chrome-missing')).toBeVisible()
  await expect(page.getByTestId('connect-chrome-connect')).toHaveCount(0)
  await page.goto('/connect-chrome?challenge=short')
  await expect(page.getByTestId('connect-chrome-missing')).toBeVisible()
  await page.goto(`/connect-chrome?challenge=${CHALLENGE}`)
  await page.getByTestId('connect-chrome-cancel').click()
  await expect(page.getByTestId('composer-input')).toBeVisible()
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
