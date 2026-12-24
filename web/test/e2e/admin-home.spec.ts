// Admin: Home first (what needs attention, then one card per area), a grouped menu that stays put while a page
// scrolls, and explanations kept to one line with "More" (pages/admin/AdminLayout.tsx, Home.tsx, common.tsx OneLine).
import { expect, test, type Page } from '@playwright/test'
import { PRODUCT } from '@mycel/shared'
import { CSRF_HEADER } from '@mycel/shared/api'
import { DICTS, type MessageKey } from '../../src/i18n'
import { turnWhen } from '../../src/lib/updateTurn'
import { realErrors, reset, signIn, watchConsole } from './helpers'
import { openAdmin } from './nav'

const t = DICTS.en

const MENU: [MessageKey, MessageKey[]][] = [
  ['admin.group.people', ['admin.members', 'admin.groups', 'admin.folders', 'admin.signIn']],
  // Slack is not a menu item (owner 2026-11-12): the owner finds it in Connected apps (Integrations.tsx)
  // Company agent since 0ab16ec7e2 (docs/decisions/20261221-mcp-agent-ask.md); Brand since bc3d9b3877
  ['admin.group.connections', ['admin.providers', 'admin.integrations', 'aiApps.title', 'admin.companyAgent', 'admin.plugins']],
  ['admin.group.activity', ['admin.usage', 'admin.audit']],
  ['admin.group.team', ['admin.settings', 'admin.brand', 'admin.system']],
]

async function start(page: Page) {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
}

/** the after-update to-do for the HWP plugin is on until the plugin is on or it is dismissed; tests about other items dismiss it */
const dismissHwp = async (page: Page) => expect((await page.request.post('/api/admin/after-update/hwp-plugin/dismiss', { headers: { [CSRF_HEADER]: '1' }, data: {} })).status()).toBe(204)

test('admin opens on Home: problems first, then one card per area, each opening its page', async ({ page }) => {
  const errors = watchConsole(page)
  await start(page)
  await dismissHwp(page)
  // a team service still waiting for its sign-in
  const made = await page.request.post('/api/admin/integrations', { headers: { [CSRF_HEADER]: '1' }, data: { kind: 'mcp', name: 'Notion', url: 'https://mcp.notion.com/mcp', auth: 'oauth', access: { everyone: true, groups: [], users: [] } } })
  expect(made.status()).toBe(201)
  await openAdmin(page)
  await expect(page).toHaveURL(/\/admin$/)
  // the menu's title is the team's ("Acme admin", with its logo)
  await expect(page.getByRole('heading', { level: 1, name: t['admin.teamTitle'].replace('{team}', 'Acme') })).toBeVisible()

  // the menu: Home first, then the groups (People · AI · Connections · Activity · Team)
  const menu = page.getByRole('navigation', { name: t['admin.title'] })
  await expect(menu.getByRole('link').first()).toHaveText(t['admin.home'])
  await expect(menu.getByRole('link', { name: t['admin.home'], exact: true })).toHaveAttribute('aria-current', 'page')
  for (const [group, items] of MENU) {
    const g = menu.getByRole('group', { name: t[group] })
    // a label may name the product ("{product} MCP"): as the menu shows it
    await expect(g.getByRole('link')).toHaveText(items.map((k) => t[k].replace('{product}', PRODUCT.displayName)))
    await expect(g.getByText(t[group], { exact: true })).toBeVisible()
  }

  // what needs attention, in a few words each: the service, the disk (82% in the mock). Codex is on but signed out; it
  // is not a problem while Claude Code, the default, answers (its own test below)
  const attention = page.getByTestId('admin-attention')
  await expect(attention.getByRole('link')).toHaveText([`Notion: ${t['integrations.status.needs_auth']}`, 'Storage 82% used'])
  await expect(attention.getByRole('link', { name: /^Notion/ })).toHaveAttribute('href', '/admin/connectors')

  // the areas: each card says its state in a line and opens its page
  await expect(page.getByTestId('admin-home-members')).toContainText(/\d+ members/)
  await expect(page.getByTestId('admin-home-providers')).toContainText('Default: Claude Code')
  await expect(page.getByTestId('admin-home-providers')).not.toContainText('to fix')
  await expect(page.getByTestId('admin-home-integrations')).toContainText('1 connection')
  await expect(page.getByTestId('admin-home-plugins')).toContainText(/\d+ plugins? installed/)
  await expect(page.getByTestId('admin-home-usage')).toContainText(t['adminHome.last30'])
  await expect(page.getByTestId('admin-home-audit')).not.toContainText(t['adminHome.unavailable'])
  await expect(page.getByTestId('admin-home-system')).toContainText('Storage 82% used')
  await expect(page.getByText(t['admin.privacy'])).toBeVisible()
  await page.getByTestId('admin-home-providers').click()
  await expect(page).toHaveURL(/\/admin\/providers$/)
  await expect(menu.getByRole('link', { name: t['admin.providers'], exact: true })).toHaveAttribute('aria-current', 'page')
  await expect(page.getByTestId('engine-card').first()).toBeVisible()
  expect(realErrors(errors)).toEqual([])
})

test('an engine nobody set up is no problem while another answers; the default one, or none working, is', async ({ page }) => {
  await start(page)
  await dismissHwp(page)
  // the mock: Claude Code (the default) ok, Codex on but signed out, the API engine on but not set up, one broken
  let engines: (body: { engines: { id: string; status: string; enabled: boolean; installed: boolean }[]; defaultEngine: string }) => object = (b) => b
  await page.route('**/api/admin/engines', async (r) => {
    const res = await r.fetch()
    await r.fulfill({ response: res, json: engines(await res.json()) })
  })
  const attention = page.getByTestId('admin-attention')
  const signedOut = `Codex: ${t['engines.status.not_logged_in']}`
  const apiNotSet = `API: ${t['engines.status.not_installed']}`
  const claudeOut = `Claude Code: ${t['engines.status.not_logged_in']}`

  // Claude Code answers: neither Codex nor the API engine is listed, and the engines card has nothing to fix
  engines = (b) => ({ ...b, engines: b.engines.map((e) => (e.id === 'api' ? { ...e, enabled: true } : e)) })
  await page.goto('/admin')
  await expect(page.getByTestId('admin-home-providers')).toContainText('Default: Claude Code')
  await expect(page.getByTestId('admin-home-providers')).not.toContainText('to fix')
  await expect(attention.getByRole('link', { name: signedOut })).toHaveCount(0)
  await expect(attention.getByRole('link', { name: apiNotSet })).toHaveCount(0)

  // Codex is the team default: it is listed (the API engine still is not)
  engines = (b) => ({ ...b, defaultEngine: 'codex', engines: b.engines.map((e) => (e.id === 'api' ? { ...e, enabled: true } : e)) })
  await page.reload()
  await expect(attention.getByRole('link', { name: signedOut })).toHaveAttribute('href', '/admin/providers')
  await expect(attention.getByRole('link', { name: apiNotSet })).toHaveCount(0)
  await expect(page.getByTestId('admin-home-providers')).toContainText('1 to fix')

  // a broken engine is listed even when it is not the default
  engines = (b) => ({ ...b, engines: b.engines.map((e) => (e.id === 'codex' ? { ...e, status: 'error' } : e)) })
  await page.reload()
  await expect(attention.getByRole('link', { name: `Codex: ${t['engines.status.error']}` })).toBeVisible()

  // an untested version still answers: not on Home (no line, nothing to fix), and Claude alone on it is no "No AI";
  // Diagnostics (Admin › System) names it with its detail, and AI providers says Connected without the version text
  const pinned = 'This version has not been tested (pinned: 2.1.300; lockdown-tested: 2.1.300).'
  engines = (b) => ({ ...b, engines: b.engines.map((e) => (e.id === 'claude-code' ? { ...e, status: 'version_unsupported', detail: pinned } : e)) })
  await page.reload()
  await expect(page.getByTestId('admin-home-providers')).toContainText('Default: Claude Code')
  await expect(page.getByTestId('admin-home-providers')).not.toContainText('to fix')
  await expect(page.getByText(t['engines.status.version_unsupported'])).toHaveCount(0)
  await expect(page.getByTestId('attention-no-engine')).toHaveCount(0)
  await page.goto('/admin/system')
  const check = page.getByTestId('diagnostics').locator('li', { hasText: `Claude Code: ${t['engines.status.version_unsupported']}` })
  await expect(check).toContainText(pinned)
  await page.goto('/admin/providers')
  const claude = page.locator('[data-engine="claude-code"]')
  await expect(claude).toContainText(t['engines.status.ok'])
  await expect(claude).not.toContainText(t['engines.status.version_unsupported'])
  await expect(claude).not.toContainText('pinned')
  await page.goto('/admin')

  // a set-up API engine whose key is refused is broken, not unused: listed
  engines = (b) => ({ ...b, engines: b.engines.map((e) => (e.id === 'api' ? { ...e, enabled: true, installed: true, status: 'not_logged_in' } : e)) })
  await page.reload()
  await expect(attention.getByRole('link', { name: `API: ${t['engines.status.not_logged_in']}` })).toBeVisible()
  await expect(attention.getByRole('link', { name: signedOut })).toHaveCount(0)

  // no engine is set up at all: one line, not one per engine
  engines = (b) => ({ ...b, engines: b.engines.map((e) => (e.id === 'claude-code' ? { ...e, status: 'not_logged_in' } : e.id === 'api' ? { ...e, enabled: true } : e)) })
  await page.reload()
  await expect(attention.getByTestId('attention-no-engine')).toHaveText(t['adminHome.noEngine'])
  await expect(attention.getByTestId('attention-no-engine')).toHaveAttribute('href', '/admin/providers')
  await expect(attention.getByRole('link', { name: claudeOut })).toHaveCount(0)
  await expect(attention.getByRole('link', { name: signedOut })).toHaveCount(0)
  await expect(attention.getByRole('link', { name: apiNotSet })).toHaveCount(0)
  await expect(page.getByTestId('admin-home-providers')).toContainText('1 to fix')

  // nothing is set up and one engine is broken: the broken one keeps its line, the rest are one line
  engines = (b) => ({ ...b, engines: b.engines.map((e) => (e.id === 'claude-code' ? { ...e, status: 'not_logged_in' } : e.id === 'codex' ? { ...e, status: 'error' } : e.id === 'api' ? { ...e, enabled: true } : e)) })
  await page.reload()
  await expect(attention.getByRole('link', { name: `Codex: ${t['engines.status.error']}` })).toBeVisible()
  await expect(attention.getByTestId('attention-no-engine')).toBeVisible()
  await expect(page.getByTestId('admin-home-providers')).toContainText('2 to fix')
})

test('Claude only waits for a limit to end, Codex and the API engine were never set up: only the limit line', async ({ page }) => {
  await start(page)
  await dismissHwp(page)
  let limitedUntil: string | null = '2030-11-07T13:59:00.000Z'
  await page.route('**/api/admin/engines', async (r) => {
    const res = await r.fetch()
    const body = await res.json()
    await r.fulfill({ response: res, json: { ...body, engines: body.engines.map((e: { id: string }) => (
      e.id === 'claude-code' ? { ...e, status: 'limited', limitedUntil, detail: null } : e.id === 'api' ? { ...e, enabled: true } : e)) } })
  })
  const attention = page.getByTestId('admin-attention')
  await page.goto('/admin')
  // no people line here: the engine says it itself, once
  await expect(attention.getByTestId('attention-engine-claude-code')).toContainText('Claude Code')
  await expect(attention.getByTestId('attention-engine-claude-code')).not.toContainText(t['engines.status.not_logged_in'])
  await expect(attention.getByRole('link', { name: new RegExp(`${t['engines.status.not_logged_in']}|${t['engines.status.not_installed']}`) })).toHaveCount(0)
  await expect(attention.getByTestId('attention-engine-codex')).toHaveCount(0)
  await expect(attention.getByTestId('attention-engine-api')).toHaveCount(0)
  await expect(attention.getByTestId('attention-no-engine')).toHaveCount(0)
  await expect(page.getByTestId('admin-home-providers')).toContainText('1 to fix')
  // without an end time the line still says it
  limitedUntil = null
  await page.reload()
  await expect(attention.getByTestId('attention-engine-claude-code')).toBeVisible()
  // the people line already says it: no engine line, and the card counts that one line
  await page.route('**/api/admin/users?noAi=1', async (r) => {
    const res = await r.fetch()
    const body = await res.json()
    await r.fulfill({ response: res, json: { ...body, noAi: body.items.filter((u: { username: string }) => u.username === 'bob').map((u: { id: string }) => u.id) } })
  })
  await page.reload()
  await expect(attention.getByTestId('attention-no-ai')).toBeVisible()
  await expect(attention.getByTestId('attention-engine-claude-code')).toHaveCount(0)
  await expect(page.getByTestId('admin-home-providers')).toContainText('1 to fix')
})

test('nothing to fix: Home says so in one line; an unknown admin page says so, with a way to Home', async ({ page }) => {
  await start(page)
  await dismissHwp(page)
  await page.route('**/api/admin/engines', async (r) => {
    const res = await r.fetch()
    const body = await res.json()
    await r.fulfill({ response: res, json: { ...body, engines: body.engines.map((e: { status: string }) => ({ ...e, status: 'ok', detail: null })) } })
  })
  await page.route('**/api/admin/storage', async (r) => {
    const res = await r.fetch()
    await r.fulfill({ response: res, json: { ...(await res.json()), percent: 40, level: 'ok' } })
  })
  await page.route('**/api/admin/diagnostics', async (r) => {
    const res = await r.fetch()
    const body = await res.json()
    await r.fulfill({ response: res, json: { ...body, checks: body.checks.map((c: object) => ({ ...c, status: 'ok' })) } })
  })
  // an unknown admin page: "page not found" inside Admin (audit 2026-12-02 #50), its link goes to Home
  await page.goto('/admin/nothing-here')
  await expect(page.getByTestId('admin-not-found')).toBeVisible()
  await page.getByTestId('admin-not-found-home').click()
  await expect(page).toHaveURL(/\/admin$/)
  await expect(page.getByTestId('admin-all-good')).toHaveText(t['adminHome.allGood'])
  await expect(page.getByTestId('admin-attention')).toHaveCount(0)
  await expect(page.getByTestId('admin-home-system')).toContainText(t['adminHome.checksOk'])
})

test('a failed server check an admin can act on is on Home; the server\'s internals (socket paths) are in Diagnostics only', async ({ page }) => {
  await start(page)
  await dismissHwp(page)
  await page.route('**/api/admin/diagnostics', async (r) => {
    const res = await r.fetch()
    const body = await res.json()
    await r.fulfill({ response: res, json: { ...body, checks: [...body.checks.map((c: object) => ({ ...c, status: 'ok' })),
      { id: 'sockets', group: 'engines', label: 'AI engine socket paths', status: 'fail', detail: '/tmp/x.sock (120)' },
      { id: 'backups', group: 'backups', label: 'Backups', status: 'fail', detail: 'The last backup failed.' }] } })
  })
  await page.goto('/admin')
  const attention = page.getByTestId('admin-attention')
  await expect(attention.getByTestId('attention-check-backups')).toHaveText('Backups')
  await expect(attention.getByTestId('attention-check-sockets')).toHaveCount(0)
  await expect(page.getByText('AI engine socket paths')).toHaveCount(0)
  await expect(page.getByTestId('admin-home-system')).toContainText('Backups')
  await page.goto('/admin/system')
  await expect(page.getByTestId('diagnostics')).toContainText('AI engine socket paths')
})

test('people who cannot use AI are named first, and the AI connections card counts them', async ({ page }) => {
  await start(page)
  await page.route('**/api/admin/users?noAi=1', async (r) => {
    const res = await r.fetch()
    const body = await res.json()
    await r.fulfill({ response: res, json: { ...body, noAi: body.items.filter((u: { username: string }) => u.username === 'bob').map((u: { id: string }) => u.id) } })
  })
  await page.goto('/admin')
  const row = page.getByTestId('admin-attention').getByRole('link', { name: "1 person can't use AI: Bob" })
  await expect(row).toHaveAttribute('href', '/admin/providers')
  await expect(page.getByTestId('admin-home-providers')).toContainText(/\d to fix/)
  // no separate AI connections card or menu item any more
  await expect(page.getByTestId('admin-home-credentials')).toHaveCount(0)
})

test('an area that cannot be read says so on its card; the others still show', async ({ page }) => {
  await start(page)
  await page.route('**/api/admin/usage**', (r) => r.fulfill({ status: 500, json: { error: { code: 'internal', message: 'boom' } } }))
  await page.goto('/admin')
  await expect(page.getByTestId('admin-home-usage')).toContainText(t['adminHome.unavailable'])
  await expect(page.getByTestId('admin-home-providers')).toContainText('Default: Claude Code')
})

test('the admin menu stays where it is while the page scrolls on a wide screen; on a phone the page\'s bar does', async ({ page }) => {
  await start(page)
  for (const size of [{ width: 1360, height: 640 }, { width: 390, height: 700 }]) {
    await page.setViewportSize(size)
    const phone = size.width < 768
    // Team settings, with the team's AI settings at its end: the longest admin page (a phone: its AI engine group, one
    // page of its own there, pages/admin/teamSettingsGroups.ts)
    await page.goto(phone ? '/admin/settings/ai' : '/admin/settings')
    await expect(page.getByTestId('engine-choice')).toBeVisible()
    const menu = page.getByTestId(phone ? 'phone-page-bar' : 'admin-menu')
    const before = (await menu.boundingBox())!
    const content = page.getByTestId('admin-content')
    expect(await content.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
    await content.evaluate((el) => el.scrollTo(0, el.scrollHeight))
    await expect.poll(() => content.evaluate((el) => el.scrollTop)).toBeGreaterThan(100)
    expect((await menu.boundingBox())!.y).toBe(before.y)
    if (phone) {
      await expect(page.getByTestId('admin-bar-title')).toHaveText(t['teamSettings.group.engine'])
      await expect(page.getByTestId('admin-back')).toBeInViewport()
      continue
    }
    await expect(menu.getByRole('link', { name: t['admin.settings'], exact: true })).toBeInViewport()
    await expect(menu.getByRole('link', { name: t['admin.home'], exact: true })).toBeAttached()
  }
})

test('a short window: the menu brings the current page\'s row into view', async ({ page }) => {
  await start(page)
  // short enough that the menu scrolls whatever the fonts; Team settings is in its last group
  await page.setViewportSize({ width: 1360, height: 440 })
  await page.goto('/admin/settings')
  const menu = page.getByTestId('admin-menu')
  expect(await menu.evaluate((el) => el.scrollHeight > el.clientHeight)).toBe(true)
  await expect(menu.getByRole('link', { name: t['admin.settings'], exact: true })).toBeInViewport()
  // another page from the menu: its row too
  await menu.getByRole('link', { name: t['admin.home'], exact: true }).click()
  await expect(menu.getByRole('link', { name: t['admin.home'], exact: true })).toBeInViewport()
})

test('a long explanation stays on one line until "More" opens it', async ({ page }) => {
  await start(page)
  await page.setViewportSize({ width: 1100, height: 800 })
  await page.goto('/admin/settings#ai')
  const card = page.locator('section').filter({ has: page.getByRole('heading', { name: t['engines.choice'], exact: true }) })
  const desc = card.getByText(t['engines.choiceDesc'], { exact: true })
  await expect(desc).toBeVisible()
  const oneLine = await desc.evaluate((el) => el.getBoundingClientRect().height)
  const more = card.getByRole('button', { name: t['common.more'], exact: true }).first()
  await expect(more).toHaveAttribute('aria-expanded', 'false')
  await more.click()
  await expect(card.getByRole('button', { name: t['common.less'], exact: true }).first()).toHaveAttribute('aria-expanded', 'true')
  expect(await desc.evaluate((el) => el.getBoundingClientRect().height)).toBeGreaterThan(oneLine * 1.5)
})

const NEW_STATUS = { current: '0.2.0', channel: 'stable', available: { version: '0.3.0', notes: '', publishedAt: new Date().toISOString(), needsBackupRestoreToRollBack: false }, lastCheckedAt: new Date().toISOString(), previous: null, feed: true, needsRoot: false, auto: false, managed: false }
const answerUpdate = (page: Page, make: () => { status?: number; json: unknown }) => page.route('**/api/admin/update', (r) => (r.request().method() === 'GET' ? r.fulfill(make()) : r.fallback()))

test('a new version is an attention item for the owner; a failed update status is no item and Home still shows', async ({ page }) => {
  await start(page)
  await answerUpdate(page, () => ({ json: NEW_STATUS }))
  await page.goto('/admin')
  const row = page.getByTestId('attention-update')
  await expect(row.getByRole('link', { name: t['adminHome.update.off'].replace('{version}', '0.3.0') })).toHaveAttribute('href', '/admin/system/updates')

  // managed (hosted) installs are updated by the provider: no item
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...NEW_STATUS, managed: true } }))
  await page.goto('/admin')
  await expect(page.getByTestId('admin-home-members')).toBeVisible()
  await expect(page.getByTestId('attention-update')).toHaveCount(0)

  // office mode (the office status is not null) has its own banner: no item here
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: NEW_STATUS }))
  const officeStatus = { version: '0.2.0', channel: 'stable', paused: false, time: '03:00', nextWindowAt: null, lastCheckAt: null, last: null, available: null, lastUpdate: null, running: null, requested: false, agentInstalled: true, desktop: null }
  await page.route('**/api/admin/office-update', (r) => (r.request().method() === 'GET' ? r.fulfill({ json: officeStatus }) : r.fallback()))
  await page.goto('/admin')
  await expect(page.getByTestId('admin-home-members')).toBeVisible()
  await expect(page.getByTestId('attention-update')).toHaveCount(0)
  await page.unroute('**/api/admin/office-update')

  // a failing status: no item, nothing else breaks
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ status: 500, json: { error: { code: 'internal', message: 'boom' } } }))
  await page.goto('/admin')
  await expect(page.getByTestId('admin-home-providers')).toContainText('Default: Claude Code')
  await expect(page.getByTestId('attention-update')).toHaveCount(0)
})

test('automatic updates on: the item says when it installs, with no button; a release that needs root says the timer does it', async ({ page }) => {
  await start(page)
  const at = new Date(Date.now() + 3600_000).toISOString()
  const auto = { ...NEW_STATUS, auto: true, window: '03:00-05:00', timeZone: 'Asia/Seoul', nextWindow: { at, day: 'tomorrow' } }
  await answerUpdate(page, () => ({ json: auto }))
  await page.goto('/admin')
  const row = page.getByTestId('attention-update')
  await expect(row).toContainText(t['adminHome.update.auto'].replace('{version}', '0.3.0').replace('{when}', t['adminHome.when.tomorrow.dawn'].replace('{window}', '03:00–05:00')))
  await expect(row.getByRole('button')).toHaveCount(0)

  // inside the window now; an evening window; a window that never opens
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, nextWindow: { at, day: 'now' } } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.when.now'])
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, window: '22:00-01:00', nextWindow: { at, day: 'today' } } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.when.today.night'].replace('{window}', '22:00–01:00'))
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, nextWindow: null } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.off'].replace('{version}', '0.3.0'))
  await expect(page.getByTestId('attention-update').getByRole('button', { name: t['adminHome.update.install'] })).toBeVisible()

  // not this server's turn / on hold: says so and still offers the manual install; a window that never opens counts as off
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, hold: 'rollout' } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.rollout'].replace('{version}', '0.3.0'))
  await expect(page.getByTestId('attention-update').getByRole('button', { name: t['adminHome.update.install'] })).toBeVisible()
  // the server says when this server's turn comes (turnAt): the window that turn falls in, in the same day words, or its
  // date when it is further away; Install now still takes it at once
  for (const days of [1, 3]) {
    const turnAt = new Date(Date.now() + days * 86_400_000).toISOString()
    await page.unroute('**/api/admin/update')
    await answerUpdate(page, () => ({ json: { ...auto, hold: 'rollout', turnAt } }))
    await page.goto('/admin')
    const w = turnWhen(turnAt, '03:00-05:00', 'Asia/Seoul')!
    const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(w.date)
    const when = t[`adminHome.when.${w.day}.dawn` as MessageKey].replace('{window}', '03:00–05:00').replace('{date}', date)
    if (days === 3) expect(w.day).toBe('date')
    await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.rolloutAt'].replace('{version}', '0.3.0').replace('{when}', when))
    await expect(page.getByTestId('attention-update').getByRole('button', { name: t['adminHome.update.install'] })).toBeVisible()
  }
  // a release this server's roll-out never reaches by itself (turnAt null): says so, and Install now does it
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, hold: 'rollout', turnAt: null } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.rolloutNever'].replace('{version}', '0.3.0'))
  await expect(page.getByTestId('attention-update').getByRole('button', { name: t['adminHome.update.install'] })).toBeVisible()
  // a release the publisher paused (hold 'paused', server/src/system/rollout.ts): says so, and offers no install (the
  // server refuses it), automatic updates on or off
  for (const json of [{ ...auto, hold: 'paused', turnAt: null }, { ...NEW_STATUS, auto: false, hold: 'paused' }, { ...auto, needsRoot: true, hold: 'paused', turnAt: null }]) {
    await page.unroute('**/api/admin/update')
    await answerUpdate(page, () => ({ json }))
    await page.goto('/admin')
    await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.paused'].replace('{version}', '0.3.0').replace('{product}', PRODUCT.displayName))
    await expect(page.getByTestId('attention-update').getByRole('button', { name: t['adminHome.update.install'] })).toHaveCount(0)
    // Admin › System says the same and offers no install either (QA TC-361: it showed "New version" and Install update)
    await page.goto('/admin/system/updates')
    await expect(page.getByTestId('update-paused')).toHaveText(t['adminHome.update.paused'].replace('{version}', '0.3.0').replace('{product}', PRODUCT.displayName))
    await expect(page.getByRole('button', { name: t['system.installUpdate'] })).toHaveCount(0)
    await expect(page.getByTestId('update-needs-root')).toHaveCount(0)
  }
  // a release that needs root waits for this server's turn too: the update timer installs it then; never by itself: the command
  {
    const turnAt = new Date(Date.now() + 3 * 86_400_000).toISOString()
    await page.unroute('**/api/admin/update')
    await answerUpdate(page, () => ({ json: { ...auto, needsRoot: true, turnAt } }))
    await page.goto('/admin')
    const w = turnWhen(turnAt, '03:00-05:00', 'Asia/Seoul')!
    const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(w.date)
    const when = t[`adminHome.when.${w.day}.dawn` as MessageKey].replace('{window}', '03:00–05:00').replace('{date}', date)
    await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.rootAt'].replace('{version}', '0.3.0').replace('{when}', when))
    await expect(page.getByTestId('attention-update').getByRole('button')).toHaveCount(0)
    await page.unroute('**/api/admin/update')
    await answerUpdate(page, () => ({ json: { ...auto, needsRoot: true, turnAt: null } }))
    await page.goto('/admin')
    await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.rootManual'].replace('{version}', '0.3.0'))
  }
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, hold: 'failed' } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.failed'].replace('{version}', '0.3.0'))
  // a version on hold: the same retry as Admin › System's ("Try this version again"), not "Install now"
  await expect(page.getByTestId('attention-update').getByRole('button')).toHaveText([t['system.retryShort']])

  // needs root: the update timer installs it; no button
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, needsRoot: true } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.root'].replace('{version}', '0.3.0'))
  await expect(page.getByTestId('attention-update').getByRole('button')).toHaveCount(0)
  // root's update failed: say so, no timer promise; automatic updates off: run the command
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...auto, needsRoot: true, hold: 'root_failed' } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.rootFailed'].replace('{version}', '0.3.0'))
  await expect(page.getByTestId('attention-update')).toHaveAttribute('href', '/admin/system/updates')
  await page.unroute('**/api/admin/update')
  await answerUpdate(page, () => ({ json: { ...NEW_STATUS, needsRoot: true } }))
  await page.goto('/admin')
  await expect(page.getByTestId('attention-update')).toContainText(t['adminHome.update.rootManual'].replace('{version}', '0.3.0'))
})

test('automatic updates off: the item has an install button that asks what Admin > System asks', async ({ page }) => {
  await start(page)
  await answerUpdate(page, () => ({ json: NEW_STATUS }))
  await page.goto('/admin')
  const row = page.getByTestId('attention-update')
  await expect(row).toContainText(t['adminHome.update.off'].replace('{version}', '0.3.0'))
  await row.getByRole('button', { name: t['adminHome.update.install'] }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('heading', { name: t['system.installUpdate'] })).toBeVisible()
  await expect(dialog).toContainText(t['system.updateNote'])
  await dialog.getByRole('button', { name: t['common.cancel'] }).click()

  // Admin > System opens the very same dialog
  await page.goto('/admin/system')
  await page.getByRole('button', { name: t['system.installUpdate'] }).click()
  await expect(page.getByRole('dialog').getByRole('heading', { name: t['system.installUpdate'] })).toBeVisible()
  await expect(page.getByRole('dialog')).toContainText(t['system.updateNote'])
})

test('the HWP plugin to-do shows with a button to the plugin, and "not needed" keeps it away after a reload', async ({ page }) => {
  await start(page)
  await page.goto('/admin')
  const row = page.getByTestId('attention-after-hwp-plugin')
  await expect(row).toContainText(t['adminHome.after.hwp-plugin'])
  await row.getByRole('button', { name: t['adminHome.after.hwp-plugin.go'] }).click()
  // the plugin's page has its own address (TC-267); the to-do's ?focus= leads there
  await expect(page).toHaveURL(/\/admin\/plugins\/app\.trina\.hwp-preview$/)
  // the link opens the plugin's own page
  await expect(page.getByTestId('plugin-detail')).toHaveAttribute('data-plugin', 'app.trina.hwp-preview')
  await expect(page.getByTestId('plugin-back')).toBeFocused()

  await page.goto('/admin')
  await page.getByTestId('attention-after-hwp-plugin').getByRole('button', { name: t['adminHome.after.dismiss.label'].replace('{todo}', t['adminHome.after.hwp-plugin']) }).click()
  await expect(page.getByTestId('attention-after-hwp-plugin')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('admin-home-members')).toBeVisible()
  await expect(page.getByTestId('attention-after-hwp-plugin')).toHaveCount(0)
})

// Y — Home shows one thing at a time: the owner's setup checklist moved here from the chat Home, finished steps hidden
test('the owner\'s setup steps still to do are on Admin Home (not on Home); hidden once dismissed; admins never see them', async ({ page }) => {
  await start(page)
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await expect(page.getByTestId('owner-checklist')).toHaveCount(0)
  await page.goto('/admin')
  const list = page.getByTestId('owner-checklist')
  await expect(list.getByRole('heading', { name: t['owner.check.title'] })).toBeVisible()
  // the mock's Claude Code works and the team has members: those steps are done, so they are not listed
  await expect(list.getByRole('link')).not.toHaveCount(0)
  await expect(list.getByText(t['owner.check.engine'])).toHaveCount(0)
  await expect(list.getByText(t['owner.check.members'])).toHaveCount(0)
  for (const link of await list.getByRole('link').all()) await expect(link).toHaveAccessibleName(new RegExp(`^${t['common.todo']} `))
  await list.getByTestId('owner-checklist-hide').click()
  await expect(list).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('admin-home-members')).toBeVisible()
  await expect(page.getByTestId('owner-checklist')).toHaveCount(0)
  // an admin who is not the owner
  expect((await page.request.patch('/api/admin/users/bob', { headers: { [CSRF_HEADER]: '1' }, data: { role: 'admin' } })).ok()).toBe(true)
  await page.evaluate(() => localStorage.clear())
  await page.context().clearCookies()
  await signIn(page, { username: 'bob', password: 'bob password 1' })
  await page.goto('/admin')
  await expect(page.getByTestId('admin-home-members')).toBeVisible()
  await expect(page.getByTestId('owner-checklist')).toHaveCount(0)
})

test('an admin who is not the owner does not ask for the update status', async ({ page }) => {
  await start(page)
  expect((await page.request.patch('/api/admin/users/bob', { headers: { [CSRF_HEADER]: '1' }, data: { role: 'admin' } })).ok()).toBe(true)
  await page.context().clearCookies()
  await signIn(page, { username: 'bob', password: 'bob password 1' })
  const asked: string[] = []
  page.on('request', (r) => { if (new URL(r.url()).pathname === '/api/admin/update') asked.push(r.method()) })
  await page.goto('/admin')
  await expect(page.getByTestId('admin-home-members')).toBeVisible()
  await expect(page.getByTestId('admin-home-system')).toBeVisible()
  expect(asked).toEqual([])
})

// QA TC-360 (docs/DECISIONS.md "Projects from before the update: one card, Add me to these"): the owner who lost team
// projects at the update to members-only projects gets one card naming them, Add me to these (asks first, then she is
// in all of them) and a dismiss; on a phone the same card is in the Admin list. Members get none.
for (const vp of [{ name: '1440', size: { width: 1440, height: 900 } }, { name: '390', size: { width: 390, height: 844 } }]) {
  test(`projects from before the update: one card, Add me to these, dismiss (${vp.name})`, async ({ page }) => {
    const errors = watchConsole(page)
    await page.setViewportSize(vp.size)
    await start(page)
    await dismissHwp(page)
    const ids: Record<string, string> = {}
    for (const [name, beforeUpdate] of [['Falcon', true], ['Harbor', true], ['Comet', false]] as const) {
      const made = await page.request.post('/__test/project', { data: { name, by: 'bob', beforeUpdate, files: { 'plan.md': 'plan' } } })
      ids[name] = ((await made.json()) as { id: string }).id
    }
    await page.goto('/admin')
    const card = page.getByTestId('admin-old-projects')
    await expect(card).toBeVisible()
    await expect(card.getByRole('heading')).toHaveText('2 projects from before the update are for their members only now')
    await expect(page.getByTestId('admin-old-projects-names')).toHaveText('Falcon, Harbor')
    await expect(card).toContainText(t['adminHome.oldProjects.body'])
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    // the dismiss is a 44px target on a phone
    if (vp.size.width < 768) expect((await page.getByTestId('admin-old-projects-dismiss').boundingBox())!.height).toBeGreaterThanOrEqual(44)
    await page.getByTestId('admin-old-projects-add').click()
    const dialog = page.getByRole('dialog')
    await expect(dialog.getByRole('heading')).toHaveText('Add yourself to 2 projects?')
    await expect(dialog).toContainText(t['projects.addMeBody'])
    await dialog.getByTestId('dialog-confirm').click()
    await expect(card).toHaveCount(0)
    // she is in the two, and only those
    const mine = ((await (await page.request.get('/api/projects')).json()) as { items: { name: string }[] }).items.map((p) => p.name).sort()
    expect(mine).toEqual(['Falcon', 'Harbor'])
    await page.goto(`/projects/${ids.Falcon}`)
    await expect(page.getByTestId('composer-input')).toBeVisible()
    await page.goto(`/projects/${ids.Comet}`)
    await expect(page.getByTestId('project-members-only')).toBeVisible()
    expect(realErrors(errors)).toEqual([])
  })
}

test('projects from before the update: the dismiss keeps it closed; a member never gets the card', async ({ page }) => {
  await start(page)
  await dismissHwp(page)
  await page.request.post('/__test/project', { data: { name: 'Falcon', by: 'bob', beforeUpdate: true } })
  await page.goto('/admin')
  await expect(page.getByTestId('admin-old-projects')).toBeVisible()
  await page.getByTestId('admin-old-projects-dismiss').click()
  await expect(page.getByTestId('admin-old-projects')).toHaveCount(0)
  await page.reload()
  await expect(page.getByTestId('admin-home-members')).toBeVisible()
  await expect(page.getByTestId('admin-old-projects')).toHaveCount(0)
  // still not a member: the dismiss changes nothing else
  expect(((await (await page.request.get('/api/projects')).json()) as { items: unknown[] }).items).toHaveLength(0)
  // a member asks: nothing
  await page.context().clearCookies()
  await signIn(page, { username: 'bob', password: 'bob password 1' })
  expect(((await (await page.request.get('/api/projects/update-notice')).json()) as { items: unknown[] }).items).toEqual([])
})

// QA TC-1509: with tasks running, Install update asks: wait for them (the default) or update now anyway (force); an
// update that already waits says so on Admin › System and can go on now.
test('updating with tasks running: wait or update now anyway; an update that waits says so', async ({ page }) => {
  await start(page)
  let status: Record<string, unknown> = { ...NEW_STATUS, running: 2, waiting: null }
  await answerUpdate(page, () => ({ json: status }))
  const sent: Record<string, unknown>[] = []
  await page.route('**/api/admin/update', (r) => {
    if (r.request().method() !== 'POST') return r.fallback()
    sent.push(r.request().postDataJSON())
    return r.fulfill({ status: 202, json: { jobId: 'job-upd' } })
  })
  await page.route('**/api/jobs/job-upd', (r) => r.fulfill({ json: { id: 'job-upd', kind: 'update', status: 'running', progress: null, message: 'An update is waiting for 2 running tasks to finish', result: null, error: null, createdAt: new Date().toISOString(), finishedAt: null } }))
  await page.goto('/admin/system/updates')
  await page.getByRole('button', { name: t['system.installUpdate'] }).click()
  const dialog = page.getByRole('dialog', { name: t['system.installUpdate'] })
  await expect(dialog.getByTestId('update-running')).toContainText('2 tasks are running now')
  await expect(dialog.getByTestId('reauth-confirm')).toHaveText(t['system.updateWait'])
  await dialog.getByTestId('reauth-password').fill('pw')
  await dialog.getByTestId('update-anyway').click()
  await expect.poll(() => sent.length).toBe(1)
  expect(sent[0]).toMatchObject({ version: '0.3.0', force: true })

  // an update that waits (this server's own): the line, and "Update now anyway" sends force
  status = { ...NEW_STATUS, running: 1, waiting: { since: new Date().toISOString(), until: new Date(Date.now() + 1_800_000).toISOString(), skippable: true } }
  await page.goto('/admin/system/updates')
  await expect(page.getByTestId('update-waiting')).toHaveText('An update is waiting for 1 running task to finish.')
  await page.getByTestId('update-waiting-anyway').click()
  const anyway = page.getByRole('dialog', { name: t['system.updateAnyway'] })
  await anyway.getByTestId('reauth-password').fill('pw')
  await anyway.getByTestId('reauth-confirm').click()
  await expect.poll(() => sent.length).toBe(2)
  expect(sent[1]).toMatchObject({ force: true })

  // root's update waits (not this server's): the line, no button; no task running: no line
  status = { ...NEW_STATUS, running: 1, waiting: { since: new Date().toISOString(), until: new Date(Date.now() + 1_800_000).toISOString(), skippable: false } }
  await page.goto('/admin/system/updates')
  await expect(page.getByTestId('update-waiting')).toBeVisible()
  await expect(page.getByTestId('update-waiting-anyway')).toHaveCount(0)
  status = { ...NEW_STATUS, running: 0, waiting: { since: new Date().toISOString(), until: new Date().toISOString(), skippable: false } }
  await page.goto('/admin/system/updates')
  await expect(page.getByTestId('system-update')).toBeVisible()
  await expect(page.getByTestId('update-waiting')).toHaveCount(0)
})
