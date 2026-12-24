// Settings on a phone at 390×844 (QA TC-261–263, docs/AGENTS/plan/20261111-1748-phone-settings-rows.md): sections are
// rows and switches, not a web page's buttons (Memory, Security & devices, Notifications, Profile, AI providers, sign
// out); in the phone app what only works on a computer is not offered (connecting a service, AI app setup, Mac and
// Windows downloads); and there are no duplicate entries or loops (Activity, the AI's sites in one page, the "just for
// you" line, the schedule-review row). A computer keeps every section as it was.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import type { MobileConfig, MobileMessage, MobileReply } from '../../../mobile/src/protocol'
import { CSRF_HEADER } from '@mycel/shared/api'
import { WEB_ALLOW_ALL_WARNING_VERSION } from '@mycel/shared'
import { DICTS } from '../../src/i18n'
import { reset, signIn } from './helpers'
import { openTab } from './nav'

const t = DICTS.en
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-US' } as const
const BOB = { username: 'bob', password: 'bob password 1' }
const box = async (l: Locator) => (await l.boundingBox())!
const tall = async (l: Locator, min = 44) => expect(Math.round((await box(l)).height)).toBeGreaterThanOrEqual(min)

/** Nothing scrolls sideways: the document and the open Settings section. */
async function fits(page: Page) {
  const over = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll<HTMLElement>('[data-testid="settings-content"]')].map((e) => e.scrollWidth - e.clientWidth))
  for (const d of over) expect(d).toBeLessThanOrEqual(0)
}

/** Serious or critical accessibility problems on the page (axe, WCAG 2.2 AA), as short lines. */
async function audit(page: Page) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)
}

/** The phone app's bridge (mobile.spec.ts): every message answered ok. */
async function phoneApp(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as { mycelMobile: MobileConfig; ReactNativeWebView: { postMessage(raw: string): void } }
    w.mycelMobile = { protocol: 1, appVersion: '0.4.0', platform: 'ios', generation: 1, nonce: 'a'.repeat(64), capabilities: ['file-share-v1', 'external-oauth-v1'] }
    w.ReactNativeWebView = { postMessage(raw) {
      const m = JSON.parse(raw) as MobileMessage
      const reply: MobileReply = { v: 1, type: 'mobile-result', id: m.id, nonce: m.nonce, generation: m.generation, for: m.type, ok: true, ...('seq' in m ? { seq: m.seq } : {}) }
      if (m.type === 'session-reset') { w.mycelMobile = { ...w.mycelMobile, generation: m.generation + 1 }; reply.nextGeneration = m.generation + 1 }
      queueMicrotask(() => window.dispatchEvent(new CustomEvent('mycel:mobile', { detail: reply })))
    } }
  })
}

/** Me (the 나 tab), then one of its rows */
async function me(page: Page, row?: string) {
  await page.goto('/')
  await openTab(page, 'me')
  await expect(page.getByTestId('settings-menu')).toBeVisible()
  if (!row) return
  // a row of the folded 고급 (Phase 1b of docs/decisions/20261209-simple-member-ui.md): open the group first
  if (!(await page.getByTestId(row).count())) await page.getByTestId('settings-advanced-toggle').click()
  await page.getByTestId(row).click()
}

test.describe('TC-261: phone Settings sections use rows and switches, not web buttons (owner, 390)', () => {
  test.use(PHONE)
  test.beforeEach(async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
  })

  test('1. Me › Memory: add, edit, delete one, forget everything — + in the bar, tap a row to edit, delete asks, Forget all a red row', async ({ page }) => {
    for (const text of ['Reports as a table', 'Meetings on Monday']) expect((await page.request.post('/__test/memory', { data: { text } })).ok()).toBe(true)
    await me(page, 'settings-row-memory')
    await expect(page).toHaveURL(/\/settings\/memory$/)
    const rows = page.getByTestId('memory-item')
    await expect(rows).toHaveCount(2)
    await fits(page)
    expect(await audit(page)).toEqual([])
    // add: the + in the bar
    const add = page.getByTestId('settings-bar-action').getByTestId('memory-add')
    await tall(add)
    await add.click()
    await page.getByTestId('memory-input').fill('Short answers')
    await page.getByTestId('memory-save').click()
    await expect(rows).toHaveCount(3)
    // edit: a tap on the row (no pencil or trash on a row)
    await expect(page.getByTestId('memory-edit')).toHaveCount(0)
    await tall(rows.first(), 48)
    await rows.filter({ hasText: 'Meetings on Monday' }).click()
    await expect(page.getByTestId('memory-sheet')).toBeVisible()
    await page.getByTestId('memory-input').fill('Meetings on Tuesday')
    await page.getByTestId('memory-save').click()
    await expect(rows.filter({ hasText: 'Meetings on Tuesday' })).toHaveCount(1)
    // delete one: it asks first; No keeps it
    await rows.filter({ hasText: 'Reports as a table' }).click()
    await page.getByTestId('memory-forget').click()
    await expect(page.getByTestId('dialog-confirm')).toBeVisible()
    await page.getByRole('button', { name: t['common.cancel'] }).last().click()
    await expect(rows).toHaveCount(3)
    await page.getByTestId('memory-forget').click()
    await page.getByTestId('dialog-confirm').click()
    await expect(rows).toHaveCount(2)
    await expect(rows.filter({ hasText: 'Reports as a table' })).toHaveCount(0)
    // forget everything: a red row of its own, which asks
    const clear = page.getByTestId('memory-clear')
    await tall(clear, 48)
    expect(await clear.locator('span.text-danger').count()).toBeGreaterThan(0)
    await clear.click()
    await page.getByTestId('dialog-confirm').click()
    await expect(rows).toHaveCount(0)
    await expect(page.getByText(t['memory.empty'])).toBeVisible()
  })

  test('2. Security & devices — devices and password are rows that open pages; no "Show 60 more" text button', async ({ page }) => {
    const ua = {
      mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36',
      iphone: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
    }
    const at = new Date().toISOString()
    const items = Array.from({ length: 64 }, (_, i) => ({ id: `0192f0a0-0000-7000-8000-${String(i).padStart(12, '0')}`, client: 'web', userAgent: i === 1 ? ua.iphone : ua.mac, createdAt: at, lastSeenAt: at, expiresAt: at, current: i === 0 }))
    await page.route('**/api/me/sessions', (r) => r.fulfill({ json: { items } }))
    await me(page, 'settings-row-security')
    await expect(page.getByTestId('password-open')).toBeVisible()
    await tall(page.getByTestId('password-open'), 48)
    // no inline form and no "60 more" text button
    await expect(page.locator('input[type="password"]')).toHaveCount(0)
    await expect(page.getByText(t['settings.devicesMore'].replace('{n}', '60'))).toHaveCount(0)
    await expect(page.getByTestId('device-row')).toHaveCount(1)
    await expect(page.getByTestId('device-row')).toContainText(t['settings.thisDevice'])
    await expect(page.getByTestId('devices-more')).toContainText('63')
    await fits(page)
    expect(await audit(page)).toEqual([])
    // the password page: its name in the bar, ‹ back to the section
    await page.getByTestId('password-open').click()
    await expect(page).toHaveURL(/\/settings\/security\/password$/)
    await expect(page.getByTestId('settings-section-title')).toHaveText(t['auth.changePassword'])
    await expect(page.locator('input[type="password"]').first()).toBeVisible()
    await page.getByTestId('settings-back').click()
    await expect(page).toHaveURL(/\/settings\/security$/)
    // every device on its own page; Safari on an iPhone has the phone icon
    await page.getByTestId('devices-more').click()
    await expect(page).toHaveURL(/\/settings\/security\/devices$/)
    await expect(page.getByTestId('settings-section-title')).toHaveText(t['settings.devices'])
    // sign-ins with the same name are one row with a count (bbbfeb7197, docs/decisions/20261203-qa-files-sharing-1203.md):
    // this Mac, the iPhone, and the 62 other Macs
    await expect(page.getByTestId('device-row')).toHaveCount(3)
    await expect(page.getByTestId('device-row').nth(0)).toContainText(t['settings.thisDevice'])
    await expect(page.getByTestId('device-row').nth(2)).toContainText('62')
    const iphone = page.getByTestId('device-row').nth(1)
    await expect(iphone).toContainText('iPhone')
    await expect(iphone.locator('svg.lucide-smartphone')).toHaveCount(1)
    await expect(page.getByTestId('device-row').nth(2).locator('svg.lucide-monitor')).toHaveCount(1)
    // a tap on another device asks before it is signed out
    let revoked = 0
    await page.route('**/api/me/sessions/*', (r) => { revoked++; return r.fulfill({ status: 204 }) })
    await iphone.click()
    await expect(page.getByTestId('dialog-confirm')).toBeVisible()
    await page.getByRole('button', { name: t['common.cancel'] }).last().click()
    expect(revoked).toBe(0)
    expect(await audit(page)).toEqual([])
    // Back from either page goes to Security & devices: the phone's own Back, and ‹ when the page was opened directly
    await page.goBack()
    await expect(page).toHaveURL(/\/settings\/security$/)
    for (const sub of ['password', 'devices']) {
      await page.goto(`/settings/security/${sub}`)
      await expect(page.getByTestId('settings-back-label')).toHaveText(t['settings.security'])
      await page.getByTestId('settings-back').click()
      await expect(page).toHaveURL(/\/settings\/security$/)
    }
  })

  test('3. Notifications › This device; message choice — push for this device a switch, all devices a red row that asks, checkmark rows', async ({ page }) => {
    const pushKey = 'B' + 'A'.repeat(86)
    let patched: unknown = null
    await page.route('**/api/push', (r) => {
      if (r.request().method() === 'PATCH') { patched = r.request().postDataJSON(); return r.fulfill({ json: { configured: true, enabled: false, publicKey: pushKey, subscriptionId: null } }) }
      return r.fulfill({ json: { configured: true, enabled: true, publicKey: pushKey, subscriptionId: null } })
    })
    await me(page, 'settings-row-notifications')
    await expect(page.getByTestId('notifications-rooms')).toBeVisible()
    await fits(page)
    expect(await audit(page)).toEqual([])
    // this device: a switch; every device: a red row that asks first
    await expect(page.getByTestId('push-here-switch')).toBeAttached()
    await expect(page.getByTestId('push-notifications')).not.toContainText(t['push.enable'])
    const everywhere = page.getByTestId('push-off-everywhere')
    await tall(everywhere, 48)
    expect(await everywhere.evaluate((el) => el.className)).toContain('text-danger')
    await everywhere.click()
    await expect(page.getByTestId('dialog-confirm')).toBeVisible()
    await page.getByRole('button', { name: t['common.cancel'] }).last().click()
    expect(patched).toBeNull()
    await everywhere.click()
    await page.getByTestId('dialog-confirm').click()
    await expect.poll(() => patched).toEqual({ enabled: false })
    // the message choice: rows with a checkmark, no radio circles
    const level = page.getByTestId('notification-room-level')
    await expect(level.locator('input[type="radio"]')).toHaveCount(0)
    const all = page.getByTestId('notification-room-level-all')
    await tall(all, 48)
    await all.click()
    await expect(all).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('notification-room-level-direct')).toHaveAttribute('aria-checked', 'false')
  })

  test('3b. Notifications on an iPhone\'s Safari tab (no switch there): turning push off on all devices asks first too', async ({ page }) => {
    let patched = 0
    await page.route('**/api/push', (r) => {
      if (r.request().method() === 'PATCH') patched++
      return r.fulfill({ json: { configured: true, enabled: true, publicKey: 'B' + 'A'.repeat(86), subscriptionId: null } })
    })
    await page.addInitScript(() => { Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1' }) })
    await page.goto('/settings/notifications')
    const off = page.getByTestId('push-disable')
    await expect(off).toBeVisible()
    await expect(page.getByTestId('push-here-switch')).toHaveCount(0)
    await off.click()
    await expect(page.getByTestId('dialog-confirm')).toBeVisible()
    await page.getByRole('button', { name: t['common.cancel'] }).last().click()
    expect(patched).toBe(0)
  })

  test('4. AI providers — an Add account row', async ({ page }) => {
    await me(page, 'settings-row-providers')
    const addRow = page.getByTestId('my-credential-add-claude')
    await expect(addRow).toBeVisible()
    await tall(addRow, 48)
    // under the accounts, not a button beside the provider's name
    expect((await box(addRow)).y).toBeGreaterThan((await box(page.locator('#my-cred-claude'))).y + 20)
    expect(Math.round((await box(addRow)).width)).toBeGreaterThan(300)
    await addRow.click()
    await expect(page.getByRole('dialog')).toBeVisible()
  })

  test('5. Profile — the language is one row with a sheet; 화면 — the theme three cards in one radio group', async ({ page }) => {
    await me(page, 'settings-me')
    await expect(page).toHaveURL(/\/settings\/profile$/)
    // one row "Language   Team default (…) ›" (owner 2026-11-16: no list of every language on the page)
    const row = page.getByTestId('profile-locale')
    await tall(row, 48)
    await expect(page.getByTestId('profile-locale-value')).toHaveText(t['settings.languageTeam'].replace('{language}', 'English'))
    await row.click()
    const english = page.getByTestId('profile-locale-option-en')
    await expect(english).toBeVisible()
    await expect(page.getByTestId('profile-locale-option-team')).toHaveAttribute('aria-checked', 'true')
    await english.click()
    await expect(page.locator('html')).toHaveAttribute('lang', 'en')
    await expect(page.getByTestId('profile-locale-value')).toHaveText('English')
    // the theme is 화면's (docs/decisions/20261211-settings-groups-appearance.md): its own row in the list
    await page.goto('/settings/appearance')
    const dark = page.getByTestId('theme-dark')
    await tall(dark, 48)
    await dark.click()
    await expect(dark).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('theme-system')).toHaveAttribute('aria-checked', 'false')
    await fits(page)
    await dark.focus()
    await page.keyboard.press('ArrowUp')
    await expect(page.getByTestId('theme-light')).toBeFocused()
    await expect(page.getByTestId('theme-light')).toHaveAttribute('aria-checked', 'true')
    await expect(page.getByTestId('theme-light')).toHaveAttribute('tabindex', '0')
    await page.keyboard.press('End')
    await expect(dark).toBeFocused()
    await expect(dark).toHaveAttribute('aria-checked', 'true')
    // once the colours have changed over (axe reads a colour mid-transition as low contrast)
    await page.evaluate(() => Promise.allSettled(document.getAnimations().map((a) => a.finished)))
    expect(await audit(page)).toEqual([])
  })

  test('6. Sign out — at once, as on a computer (docs/decisions/20261123-do-then-undo.md)', async ({ page }) => {
    await me(page)
    await page.getByTestId('settings-logout').click()
    await expect(page).toHaveURL(/\/login/)
    await expect(page.getByTestId('dialog-confirm')).toHaveCount(0)
  })
})

test.describe('TC-262: the phone app does not offer what only works on a computer (member)', () => {
  test.use(PHONE)
  test.beforeEach(async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await phoneApp(page)
    // no share sheet here: the link is copied
    await page.addInitScript(() => { Object.defineProperty(navigator, 'share', { value: undefined, configurable: true }) })
    await signIn(page, BOB)
  })

  // Connectors is a row of Me (Settings › Connectors) since 2026-11-12, not in the ☰ drawer; phone-connectors.cases.ts
  // has the rest of the step
  test('1. Me › Connectors, tap + — one line "connect on a computer", no form, Save or Advanced', async ({ page }) => {
    await me(page, 'settings-row-connectors')
    await expect(page).toHaveURL(/\/settings\/connectors$/)
    // the listed services are behind "More services" (Phase 1b)
    await page.getByTestId('connector-show-all').click()
    const card = page.locator('[data-testid="connector-card"][data-id="notion"]')
    // a phone: the tile opens Notion's page (no + on the tile), whose main button is Connect
    await card.getByTestId('connector-open').click()
    await page.getByTestId('connector-connect').click()
    await expect(page.getByTestId('integration-on-computer')).toBeVisible()
    await expect(page.getByTestId('integration-on-computer')).toContainText(t['integrations.onComputer'].replace('{name}', 'Notion'))
    await expect(page.getByTestId('integration-save')).toHaveCount(0)
    await expect(page.getByTestId('integration-advanced')).toHaveCount(0)
    await page.getByTestId('integration-on-computer-done').click()
    await expect(page.getByTestId('integration-on-computer')).toHaveCount(0)
  })

  test('2. Me › Trina AX MCP — connected apps only, plus "set up on a computer"', async ({ page }) => {
    await me(page, 'settings-row-ai-apps')
    await expect(page.getByTestId('ai-apps-on-computer')).toHaveText(t['aiApps.onComputer'])
    await expect(page.getByTestId('ai-app-list')).toHaveCount(0)
    await expect(page.getByTestId('connector-address')).toHaveCount(0)
    await expect(page.getByTestId('ai-app-dialog')).toHaveCount(0)
    await fits(page)
  })

  test('3. Me › Apps — a link to send to a computer instead of Mac/Windows downloads; no server terminal hint', async ({ page }) => {
    await me(page, 'settings-row-about')
    const send = page.getByTestId('apps-send-to-computer')
    await expect(send).toBeVisible()
    await tall(send, 48)
    await expect(page.getByTestId('apps-computer')).toHaveCount(0)
    await expect(page.getByTestId('apps-owner-hint')).toHaveCount(0)
    await expect(page.getByText(/teamax|TeamAX/)).toHaveCount(0)
    await send.click()
    await expect(page.getByText(t['apps.linkCopied'])).toBeVisible()
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/settings\/about$/)
  })

  test('3b. Me › Apps in a phone app with share-text-v1 (Android: no navigator.share): the app\'s own share sheet, no copy (QA TC-089)', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { mycelMobile: MobileConfig; ReactNativeWebView: { postMessage(raw: string): void }; mobileMessages: MobileMessage[] }
      w.mycelMobile = { ...w.mycelMobile, platform: 'android', capabilities: [...w.mycelMobile.capabilities, 'share-text-v1'] }
      w.mobileMessages = []
      const post = w.ReactNativeWebView.postMessage
      w.ReactNativeWebView = { postMessage(raw) { w.mobileMessages.push(JSON.parse(raw) as MobileMessage); post(raw) } }
    })
    await page.reload()
    await me(page, 'settings-row-about')
    await page.evaluate(() => navigator.clipboard.writeText('before'))
    await page.getByTestId('apps-send-to-computer').click()
    const sent = () => page.evaluate(() => (window as unknown as { mobileMessages: MobileMessage[] }).mobileMessages.filter((m) => m.type === 'share-text'))
    await expect.poll(async () => (await sent()).length).toBe(1)
    const [m] = (await sent()) as Extract<MobileMessage, { type: 'share-text' }>[]
    expect(m!.text).toMatch(/^https?:\/\/[^/]+\/settings\/about$/)
    // the app's sheet answered: nothing copied, no toast
    await expect(page.getByText(t['apps.linkCopied'])).toHaveCount(0)
    expect(await page.evaluate(() => navigator.clipboard.readText())).toBe('before')
  })
})

test.describe('TC-263: phone Settings has no duplicate entries or loops (owner, dev environment on)', () => {
  test.use(PHONE)
  test.beforeEach(async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    expect((await page.request.post('/__test/dev-env', { data: { sites: ['example.com'] } })).ok()).toBe(true)
    await signIn(page)
  })
  test.afterEach(async ({ page }) => {
    await page.request.put('/api/me/web-access', { headers: { [CSRF_HEADER]: '1' }, data: { on: false } }).catch(() => {})
  })

  test('1. Me › Notifications — no "Open Activity" box', async ({ page }) => {
    await me(page, 'settings-row-notifications')
    await expect(page.getByTestId('notifications-rooms')).toBeVisible()
    await expect(page.getByTestId('notifications-activity')).toBeHidden()
    // and no "Just for you" line on the section (all of Me is just for you)
    await expect(page.getByTestId('page-scope')).toBeHidden()
  })

  test('2. Activity › ⚙ — no Notifications ↔ Activity loop; the unread count is not repeated there', async ({ page }) => {
    await openTab(page, 'activity')
    await expect(page).toHaveURL(/\/activity$/)
    const length = await page.evaluate(() => history.length)
    await page.getByTestId('activity-settings-phone').click()
    await expect(page).toHaveURL(/\/settings\/notifications$/)
    await expect(page.getByTestId('notifications-rooms')).toBeVisible()
    // no way back to Activity inside the settings (it led round in a loop), and so no second count
    await expect(page.getByRole('link', { name: t['inbox.open'] })).toBeHidden()
    await page.getByTestId('settings-back').click()
    await expect(page).toHaveURL(/\/activity$/)
    expect(await page.evaluate(() => history.length)).toBeLessThanOrEqual(length + 1)
  })

  test('4. Me list — Browser, Allowed for Trina and Dev environment sites are one page with three sections', async ({ page }) => {
    // Browser shows on a phone while the person's "Allow all websites" is on (#432); the mock's reset keeps that value,
    // so it is turned off again at the end (afterEach) for the specs that run after this one
    expect((await page.request.put('/api/me/web-access', { headers: { [CSRF_HEADER]: '1' }, data: { on: true, acceptWarning: WEB_ALLOW_ALL_WARNING_VERSION } })).ok()).toBe(true)
    await me(page)
    await expect(page.getByTestId('settings-row-dev-env-sites')).toHaveCount(0)
    await expect(page.getByTestId('settings-row-browser')).toHaveCount(0)
    await page.getByTestId('settings-advanced-toggle').click()
    await page.getByTestId('settings-row-allowances').click()
    await expect(page.getByTestId('settings-section-title')).toHaveText(t['settings.allowances'])
    await expect(page.getByTestId('ai-allowances')).toBeVisible()
    await expect(page.getByTestId('allowances-part')).toBeVisible()
    await expect(page.locator('[data-testid="browser-settings"][data-part]')).toBeVisible()
    await expect(page.getByTestId('browser-all-switch')).toBeChecked()
    await expect(page.locator('[data-testid="dev-env-sites"][data-part]')).toBeVisible()
    await expect(page.getByTestId('dev-env-site')).toContainText('example.com')
    await tall(page.getByTestId('dev-env-site-remove'))
    expect(await page.getByTestId('dev-env-full').evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
    await fits(page)
    expect(await audit(page)).toEqual([])
    // the old addresses open the same page, at their part
    for (const [old, part] of [['/settings/dev-env-sites', 'dev-env-sites'], ['/settings/browser', 'browser-settings']] as const) {
      await page.goto(old)
      await expect(page).toHaveURL(/\/settings\/allowances$/)
      // its heading in sight (the page scrolled to it once the list above had come)
      await expect(page.locator(`[data-testid="${part}"][data-part]`).locator('h3, [data-testid="browser-all-switch"]').first()).toBeInViewport()
    }
  })

  test('4b. /settings/browser without the Browser part (QA TC-9547): Allowed for Trina, not the Me list; plain words', async ({ page }) => {
    // "Allow all websites" off: a phone has no Browser part, and the address still lands on the page with the sites
    await page.goto('/settings/browser')
    await expect(page).toHaveURL(/\/settings\/allowances$/)
    await expect(page.getByTestId('ai-allowances')).toBeVisible()
    await expect(page.getByTestId('allowances-part')).toHaveText(t['allowances.part'])
    const sites = page.locator('[data-testid="dev-env-sites"][data-part]')
    await expect(sites).toContainText(t['devEnvSites.full'])
    // no developer words on the page a non-developer reads ("AI command internet" is the section's chosen name since
    // 23346fd2ba, docs/decisions/20261207-devenv-net-one-card.md "Names", so "command" is no longer one of them)
    for (const word of ['Full internet', 'IP address', 'Dev environment', 'dev server']) await expect(page.getByTestId('settings-content')).not.toContainText(word)
  })

  test('the schedule-review banner on a Trina-tab page is one row', async ({ page }) => {
    expect((await page.request.post('/__test/schedule-review')).ok()).toBe(true)
    await page.goto('/activity')
    const row = page.getByTestId('schedule-review-row')
    await expect(row).toBeVisible()
    await tall(row)
    await expect(page.getByTestId('schedule-review-banner')).toBeHidden()
    await row.click()
    await expect(page).toHaveURL(/\/scheduled/)
  })
})

test.describe('a computer keeps every section as it was', () => {
  test.use({ viewport: { width: 1440, height: 900 }, locale: 'en-US' })
  test('Memory, Security, Notifications and Profile', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    expect((await page.request.post('/__test/memory', { data: { text: 'Reports as a table' } })).ok()).toBe(true)
    await page.goto('/settings/memory')
    await expect(page.getByTestId('memory-add')).toContainText(t['memory.add'])
    await expect(page.getByTestId('memory-edit')).toBeVisible()
    await expect(page.getByTestId('memory-forget')).toBeVisible()
    await expect(page.getByTestId('page-scope')).toBeVisible()
    await page.goto('/settings/security')
    await expect(page.locator('input[type="password"]').first()).toBeVisible()
    await expect(page.getByTestId('password-open')).toHaveCount(0)
    await page.goto('/settings/notifications')
    await expect(page.getByTestId('notifications-activity')).toBeVisible()
    await expect(page.getByTestId('notification-room-level').locator('input[type="radio"]')).toHaveCount(3)
    await page.goto('/settings/profile')
    // a computer: the language is one select (owner 2026-11-16), not the phone's checkmark list
    await expect(page.getByTestId('profile-locale')).toHaveJSProperty('tagName', 'SELECT')
    await expect(page.getByTestId('locale-en')).toHaveCount(0)
    await expect(page.getByTestId('theme-dark')).toHaveCount(0)
  })
})
