// The list-style Admin and Settings pages on a phone (docs/DECISIONS.md "Admin and Settings on phones", PR 2 of
// docs/AGENTS/plan/20261110-1336-phone-admin-list.md), at 390×844 in a real browser: no page is wider than the screen
// (also in Spanish), each page's main button is on the first screen, and its filters open from one Filters button.
// Then each page's own fix: Groups' compact rows, Folder permissions' switch under Filters beside By folder / By
// person, AI providers' accounts on tap, Connectors' rows with a 44 px +, AI apps' 44 px targets (Plugins' page is #388's
// cards now), Slack's 44 px targets, Usage's range with Filters and Group by in the breakdown, Activity log's kinds under
// Filters, Settings › AI providers named in the bar, Settings › Usage's period under its line. A computer keeps every page
// as it was.
import { expect, test, type Locator, type Page } from '@playwright/test'
import { DICTS } from '../../src/i18n'
import { phoneTabs, reset, signIn } from './helpers'

test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, locale: 'en-US' })

const t = DICTS.en
const box = async (l: Locator) => (await l.boundingBox())!
const middle = (b: { y: number; height: number }) => b.y + b.height / 2
/** two things on one row: their middles within 4 px */
const sameRow = async (a: Locator, b: Locator) => expect(Math.abs(middle(await box(a)) - middle(await box(b)))).toBeLessThanOrEqual(4)
const tall = async (l: Locator) => expect(Math.round((await box(l)).height)).toBeGreaterThanOrEqual(44)

/** Nothing scrolls sideways: the document, Admin's scrolling area and the Settings section. */
async function fits(page: Page) {
  const over = await page.evaluate(() =>
    [document.documentElement, ...document.querySelectorAll<HTMLElement>('[data-testid="admin-content"], [data-testid="settings-content"]')].map((e) => e.scrollWidth - e.clientWidth),
  )
  for (const d of over) expect(d).toBeLessThanOrEqual(0)
}

/** each page: what shows once it has loaded, its main button, and its Filters button (`filters`: its test id prefix) */
const PAGES: { path: string; ready: string; primary?: string; filters?: string }[] = [
  { path: '/admin/groups', ready: 'group-list', primary: 'group-new' },
  // Folder permissions: two tabs and a search, no main button or Filters (docs/DECISIONS.md "드라이브처럼 공유 P1.5")
  { path: '/admin/folders', ready: 'folders-list' },
  { path: '/admin/providers', ready: 'engine-list' },
  // no Add on a phone: adding a service by its address is a computer's job (TC-270, phone-admin-pages.spec.ts)
  { path: '/admin/connectors', ready: 'connector-list' },
  { path: '/admin/ai-apps', ready: 'admin-ai-app-list' },
  { path: '/admin/plugins', ready: 'plugins-catalog' },
  { path: '/admin/connectors/slack', ready: 'slack-status', primary: 'slack-toggle' },
  { path: '/admin/usage', ready: 'usage-stats', primary: 'usage-limits-link', filters: 'usage-filters' },
  { path: '/admin/audit', ready: 'audit-list', filters: 'activity-more' },
  { path: '/settings/providers', ready: 'my-providers' },
  // Settings › Connectors (QA TC-400) keeps the Connectors page's own design, not a Settings list: not checked here
  { path: '/settings/ai-apps', ready: 'ai-app-list' },
  { path: '/settings/usage', ready: 'my-usage-totals' },
]

for (const locale of ['en', 'es'] as const) {
  test(`every list page fits the screen, its main button is on the first screen and its filters open (${locale})`, async ({ page }) => {
    test.setTimeout(120_000)
    await reset(page, { teamLocale: locale, usersFollowTeam: true })
    await signIn(page)
    for (const p of PAGES) {
      await page.goto(p.path)
      await expect(page.getByTestId(p.ready)).toBeVisible()
      await fits(page)
      if (p.primary) await expect(page.getByTestId(p.primary)).toBeInViewport()
      if (p.filters) {
        const toggle = page.getByTestId(`${p.filters}-toggle`)
        await expect(toggle).toBeInViewport()
        await expect(page.getByTestId(p.filters)).toBeHidden()
        await toggle.click()
        await expect(page.getByTestId(p.filters)).toBeVisible()
        // open (in a bottom sheet since TC-269), the filters still fit (Activity log's kinds took about 550 px in Spanish)
        await fits(page)
        const sheet = await page.getByTestId(p.filters).boundingBox()
        expect(sheet!.x + sheet!.width).toBeLessThanOrEqual(390)
      }
    }
  })
}

test.describe('each page', () => {
  test.beforeEach(async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
  })

  test('Groups: one line per group, its member count on the right, the description under it', async ({ page }) => {
    await page.goto('/admin/groups')
    const row = page.getByTestId('group-row').first()
    await expect(row).toBeVisible()
    // the count on the right of the name, inside the row (centred on its two lines)
    const name = await box(row.getByText('재무팀', { exact: true }))
    const count = await box(row.getByTestId('group-member-count'))
    expect(count.x).toBeGreaterThan(name.x + name.width)
    expect(count.y).toBeLessThan(name.y + name.height)
    await expect(row.getByTestId('group-member-count')).toHaveText('1 member')
    await expect(row).toContainText('재무 자료')
    expect((await box(row)).height).toBeLessThanOrEqual(64)
    // the faces and the names are the group dialog's now
    await expect(row.getByText('Olga')).toHaveCount(0)
  })

  test('Folder permissions: Folders / What a person can open on their own row, the search under them', async ({ page }) => {
    await page.goto('/admin/folders')
    // the row, or the picker where this font has no room for the words (helpers.ts phoneTabs)
    const views = await phoneTabs(page, t['admin.folders'])
    // the two views take the row
    expect(Math.round((await box(views.control)).width)).toBeGreaterThanOrEqual(390 - 34)
    await expect(page.getByTestId('folders-search')).toBeInViewport()
    await expect(page.locator('[data-testid="folders-row"][data-path="finance"]')).toBeVisible()
    await tall(page.locator('[data-testid="folders-row"][data-path="finance"]').getByTestId('folders-share'))
    await fits(page)
    // the views still switch, with no history added (PR 1a)
    await views.choose(t['folders.tabPerson'])
    await expect(page.getByTestId('access-person-search')).toBeVisible()
  })

  test('AI providers: one row per engine; its accounts and Add account are on its own page', async ({ page }) => {
    await page.goto('/admin/providers')
    // a row that opens the engine's page (TC-267: no accordion on a phone)
    const claude = page.locator('[data-testid="engine-row"][data-engine="claude-code"]')
    await expect(claude).toBeVisible()
    await expect(page.getByTestId('provider-accounts-claude')).toHaveCount(0)
    await tall(claude)
    await claude.click()
    await expect(page).toHaveURL(/\/admin\/providers\/claude-code$/)
    await expect(page.getByTestId('provider-accounts-claude')).toBeVisible()
    await expect(page.getByTestId('provider-add-claude')).toBeVisible()
  })

  test('AI providers: an account that needs a look stays in sight under a closed row', async ({ page }) => {
    // the team's one Claude account needs signing in again (the mock has none, so the list is answered here)
    await page.route('**/api/admin/credentials', async (route) => {
      const res = await route.fetch()
      const body = await res.json()
      const at = new Date().toISOString()
      body.items = [{
        id: '01900000-0000-7000-8000-00000000c1a1', kind: 'anthropic-oauth', label: 'Acme Claude', scope: 'team', owner: null, assignments: [], priority: 10,
        disabled: false, state: 'needs_reconnect', detail: null, hint: null, planType: null, expiresAt: null, limitedUntil: null, checkedAt: at,
        lastUsedAt: null, spendLimit: { usd: null, tokens: null, action: 'block' }, month: { usd: 0, tokens: 0, requests: 0 }, createdAt: at,
      }]
      await route.fulfill({ response: res, json: body })
    })
    await page.goto('/admin/providers')
    // the row says something needs a look; the engine's page shows which account
    await expect(page.locator('[data-testid="engine-row"][data-engine="claude-code"]')).toHaveAttribute('data-look', 'true')
    await page.locator('[data-testid="engine-row"][data-engine="claude-code"]').click()
    await expect(page.getByTestId('provider-accounts-claude').getByTestId('credential-row')).toBeVisible()
    await expect(page.getByTestId('provider-accounts-codex')).toHaveCount(0)
  })

  test('Connectors: Discover is short tiles, two a row; the whole tile is the + (no control row); no second line under a tile', async ({ page }) => {
    // Admin's (Settings › Connectors leads to the Connectors page since #366); the tiles are the shared catalog grid
    // (docs/decisions/20261212-catalog-picker-grid.md): "Add to a conversation" is on the service's page now
    for (const path of ['/admin/connectors']) {
      await page.goto(path)
      const card = page.locator('[data-testid="connector-card"][data-id="notion"]')
      await expect(card).toBeVisible()
      const tile = card.getByTestId('connector-open')
      // short: the mark, the name and one line, nothing above or beside them
      expect((await box(tile)).height).toBeLessThanOrEqual(72)
      await tall(tile)
      // half the list's width or less: two a row
      expect((await box(tile)).width).toBeLessThanOrEqual((await box(page.getByTestId('connector-list-grid'))).width / 2)
      // the name whole: since 4b99917e29 it may take two lines (line-clamp-2) and the .truncate is the line under it
      expect(await tile.locator('[data-tile-text] > span').first().evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
      await expect(card.getByTestId('connector-add')).toHaveCount(0)
      await expect(card.getByTestId('connector-room-app')).toHaveCount(0)
    }
  })

  test('AI apps: Copy and Connect are 44 px tall, in Admin and in Settings', async ({ page }) => {
    for (const path of ['/admin/ai-apps', '/settings/ai-apps']) {
      await page.goto(path)
      await tall(page.getByTestId('connector-address-copy'))
      await tall(page.getByTestId('ai-app-connect-claude'))
    }
  })

  // Plugins: #388 made Admin › Plugins cards and a page per plugin, like Connectors; its own tests are plugins.spec.ts

  test('Slack: Turn off and Replace tokens are 44 px tall, without a frame', async ({ page }) => {
    await page.goto('/admin/connectors/slack')
    await tall(page.getByTestId('slack-toggle'))
    await tall(page.getByTestId('slack-replace'))
    const card = page.getByTestId('slack-status').locator('xpath=ancestor::section[1]')
    expect(await card.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
  })

  test('Usage: the range and Filters on one row, Usage limits + and Download CSV under ⋯ in the bar, Group by in the breakdown, no frames', async ({ page }) => {
    await page.goto('/admin/usage')
    await expect(page.getByTestId('usage-stats')).toBeVisible()
    await sameRow(page.getByTestId('usage-range-pill'), page.getByTestId('usage-filters-toggle'))
    await expect(page.getByTestId('usage-filter-user-pill')).toBeHidden()
    await page.getByTestId('usage-filters-toggle').click()
    await page.getByTestId('usage-filter-user').selectOption({ label: 'Bob' })
    await expect(page.getByTestId('usage-filters-count')).toContainText('1')
    await expect(page.getByTestId('usage-filters-clear')).toBeVisible()
    // the filters are a bottom sheet (TC-269): Done closes it
    await page.getByTestId('usage-filters-done').click()
    // Group by is a view choice: beside the breakdown's heading, not among the filters
    const breakdown = page.getByRole('region', { name: t['usage.breakdownTitle'] })
    await expect(breakdown.getByTestId('usage-groupby')).toBeVisible()
    await expect(page.getByTestId('usage-filters').getByTestId('usage-groupby')).toHaveCount(0)
    // the numbers stand without frames
    expect(await page.getByTestId('usage-stat-in').evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
    // the bar's + and ⋯ (QA TC-377), 44 px; Download CSV under the ⋯
    await tall(page.getByTestId('usage-limits-link'))
    await tall(page.getByTestId('usage-limits-link-more'))
    await expect(page.getByTestId('usage-csv')).toHaveCount(0)
    await page.getByTestId('usage-limits-link-more').click()
    await expect(page.getByRole('menu', { name: t['common.moreActions'] }).getByRole('menuitem')).toHaveText([t['usage.exportCsv']])
    await page.keyboard.press('Escape')
    await page.getByTestId('usage-limits-link').click()
    // on a phone the limits are a group of Team settings of their own (teamSettingsGroups.ts, #342)
    await expect(page).toHaveURL(/\/admin\/settings\/limits#ai-limits$/)
  })

  test('Activity log: the search and Filters on one row, the only part that stays; the kinds open under Filters', async ({ page }) => {
    await page.goto('/admin/audit')
    await expect(page.getByTestId('audit-list')).toBeVisible()
    await sameRow(page.getByTestId('activity-search'), page.getByTestId('activity-more-toggle'))
    // the header is the search row, plus (when this device's zone is not the team's) one quiet line naming the zone and
    // the header's 8px gap above it (75cb7bf158, "the phone's activity log names the zone too")
    const zone = page.getByTestId('audit-zone')
    const zoneLine = (await zone.count()) > 0 ? (await box(zone)).height : 0
    expect(zoneLine).toBeLessThanOrEqual(20)
    expect((await box(page.getByTestId('activity-header'))).height - (zoneLine ? zoneLine + 8 : 0)).toBeLessThanOrEqual(60)
    await expect(page.getByTestId('activity-kinds')).toBeHidden()
    await page.getByTestId('activity-more-toggle').click()
    await page.getByTestId('activity-kinds').getByRole('button', { name: t['activity.chip.auth'], exact: true }).click()
    await expect(page).toHaveURL(/[?&]kind=auth\b/)
    await expect(page.getByTestId('activity-more-count')).toContainText('1')
    await page.getByTestId('activity-clear').click()
    await expect(page).toHaveURL(/\/admin\/audit$/)
  })

  test('Settings › AI providers: the bar names it, and the card has no frame', async ({ page }) => {
    await page.goto('/settings/providers')
    await expect(page.getByTestId('settings-section-title')).toHaveText(t['settings.providers'])
    const card = page.getByTestId('my-providers').locator('xpath=ancestor::section[1]')
    expect(await card.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
  })

  test('Settings › Usage: the period under the line, Refresh 44 px, the numbers on one row', async ({ page }) => {
    await page.goto('/settings/usage')
    const desc = await box(page.getByTestId('my-usage-desc'))
    expect((await box(page.getByTestId('my-usage-period-pill'))).y).toBeGreaterThanOrEqual(desc.y + desc.height)
    await tall(page.getByTestId('my-usage-refresh'))
    const totals = page.getByTestId('my-usage-totals').locator('dd')
    // answers and the estimate (#347 took the tokens off a member's screen)
    await expect(totals).toHaveCount(2)
    await sameRow(totals.nth(0), totals.nth(1))
    // a nine-digit total still fits its part of the row on one line
    const one = (await box(totals.nth(0))).height
    await totals.nth(1).evaluate((el) => { el.textContent = '123,456,789' })
    expect((await box(totals.nth(1))).height).toBeLessThanOrEqual(one + 1)
  })
})

test.describe('a computer', () => {
  test.use({ viewport: { width: 1440, height: 900 }, hasTouch: false, isMobile: false })
  test('the pages keep their rows, filters and frames', async ({ page }) => {
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await page.goto('/admin/usage')
    for (const id of ['usage-groupby', 'usage-filter-user', 'usage-csv', 'usage-limits-link']) await expect(page.getByTestId(id)).toBeVisible()
    await expect(page.getByTestId('usage-filters-toggle')).toHaveCount(0)
    expect(await page.getByTestId('usage-stat-in').evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px')
    await page.goto('/admin/audit')
    await expect(page.getByTestId('activity-kinds')).toBeVisible()
    await expect(page.getByTestId('activity-more-toggle')).toHaveCount(0)
    await page.goto('/admin/folders')
    await expect(page.getByTestId('folders-search')).toBeVisible()
    await page.goto('/admin/providers')
    await expect(page.getByTestId('provider-accounts-claude')).toBeVisible()
    await page.goto('/admin/groups')
    await expect(page.getByTestId('group-row')).toHaveCount(0)
    await expect(page.getByTestId('group-list')).toContainText('Olga')
    await page.goto('/admin/connectors/slack')
    expect(await page.getByTestId('slack-status').locator('xpath=ancestor::section[1]').evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('1px')
    // Admin › Connectors: the Connectors page's rows on a computer too (no tiles since the two pages share a layout)
    await page.goto('/admin/connectors')
    await expect(page.locator('[data-testid="connector-card"][data-id="notion"]')).toBeVisible()
    await page.goto('/settings/usage')
    await expect(page.getByRole('heading', { name: t['myUsage.title'] })).toBeVisible()
    await page.goto('/settings/providers')
    await expect(page.getByRole('heading', { name: t['settings.providers'], exact: true })).toBeVisible()
  })
})
