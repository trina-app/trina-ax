// WCAG 2.2 AA checks with axe-core on the main screens (tab 5 "접근성"), in light and dark themes.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { navRail, openRail, reset, signIn, adv, choose } from './helpers'
import { makePng, SVG } from '../../../tests/lib/images'
import { DICTS } from '../../src/i18n'

// a dialog, a menu and a toast open over 150-200 ms from transparent (86207a2035, docs/decisions/20261209-ui-polish-t3-chrome.md):
// audited during that fade, axe reads a mix nobody sees for long (a dialog's badge and button "low contrast"). Under
// reduced motion they open at once (index.css), so every audit here measures the colours people read
test.use({ reducedMotion: 'reduce' })

// Keyboard order needs real key presses: axe cannot detect autofocus skipping the skip link.
for (const address of ['/', '/?prompt=Draft%20from%20a%20link']) {
  test(`home keyboard entry starts at the skip link (${address})`, async ({ page }) => {
    await reset(page)
    await signIn(page, { username: 'bob', password: 'bob password 1' })
    await page.goto(address)
    const input = page.getByTestId('composer-input')
    await expect(page.getByTestId('team-prepared')).toBeVisible()
    await expect(input).not.toBeFocused()
    if (address.includes('prompt')) await expect(input).toHaveValue('Draft from a link')
    await page.keyboard.press('Tab')
    const skip = page.locator('a[href="#main"]')
    await expect(skip).toBeFocused()
    await expect(skip).toBeInViewport()
    await page.keyboard.press('Enter')
    await expect(page.getByRole('main')).toBeFocused()
    await page.keyboard.press('Tab')
    await expect(input).toBeFocused()
    await page.keyboard.type('Keyboard draft')
    await page.keyboard.press('Shift+Enter')
    await page.keyboard.type('Second line')
    await expect(input).toHaveValue(/Keyboard draft\nSecond line/)
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('user-message').last()).toContainText('Second line')
  })
}

test('new chat navigation focuses the composer but reloading does not', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/files')
  // the app is up (its keys are listened to once the page is drawn)
  await expect(page.getByTestId('file-table')).toBeVisible()
  const input = page.getByTestId('composer-input')
  // ⇧⌘O from another page: a new entry, the box takes the focus (the rail's 트리나 already opens Home itself, so its
  // 트리나에게 묻기 replaces Home in place and the focus stays on that button: as dev shows it, until the redesign)
  await page.keyboard.press('ControlOrMeta+Shift+o')
  await expect(input).toBeFocused()
  await input.fill('Keep this draft')
  await page.goto('/files')
  await expect(page.getByTestId('file-table')).toBeVisible()
  await page.keyboard.press('ControlOrMeta+Shift+o')
  await expect(input).toBeFocused()
  await expect(input).toHaveValue('Keep this draft')
  // A reload after an in-app navigation must not replay its focus request.
  await page.reload()
  await expect(input).toBeVisible()
  await expect(input).not.toBeFocused()
  await page.keyboard.press('Tab')
  await expect(page.locator('a[href="#main"]')).toBeFocused()
})

test('choosing the ready question focuses the filled composer', async ({ page }) => {
  await reset(page)
  await signIn(page, { username: 'bob', password: 'bob password 1' })
  await page.goto('/')
  const input = page.getByTestId('composer-input')
  const example = page.getByTestId('team-prepared-ready')
  const text = await example.innerText()
  await example.focus()
  await page.keyboard.press('Enter')
  await expect(input).toHaveValue(text)
  await expect(input).toBeFocused()
})

test('the selection\'s trash by keyboard goes at once (no dialog: docs/decisions/20261123-do-then-undo.md), its Undo reachable', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await page.goto('/files?path=marketing')
  await page.getByTestId('file-check').first().check()
  const opener = page.getByTestId('bulk-delete')
  await opener.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByRole('button', { name: new RegExp(`^(${DICTS.ko['common.undo']}|${DICTS.en['common.undo']})$`) })).toBeVisible()
})

test.describe('home focus on touch devices', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('loading home, choosing a preset and starting a chat do not force input focus', async ({ page }) => {
    await reset(page)
    await signIn(page, { username: 'bob', password: 'bob password 1' })
    // the phone's new-chat box is Home (`/`, the 트리나 tab's root)
    await page.goto('/')
    expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches)).toBe(true)
    const input = page.getByTestId('composer-input')
    await expect(page.getByTestId('team-prepared')).toBeVisible()
    await expect(input).not.toBeFocused()
    const example = page.getByTestId('team-prepared-ready')
    const text = await example.innerText()
    await example.tap()
    await expect(input).toHaveValue(text)
    await expect(input).not.toBeFocused()
    // a phone starts a new chat from the 트리나 tab, Home itself again (#683: the tab as before the redesign), here from
    // another tab
    await page.getByTestId('tab-chats').tap()
    await expect(page).toHaveURL(/\/rooms$/)
    await page.getByTestId('tab-ai').tap()
    await expect(input).toBeVisible()
    await expect(input).not.toBeFocused()
  })
})

async function audit(page: Page, where: string) {
  // colours that are still changing (a main button that was just enabled fades from the disabled grey to the accent)
  // are measured at their end value: axe in the middle of a fade reads a mix that no one sees for long
  await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))))
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

for (const scheme of ['light', 'dark'] as const) {
  test(`no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await page.goto('/login')
    await expect(page.getByTestId('login-username')).toBeVisible()
    await audit(page, 'login')
    await signIn(page)
    await audit(page, 'home')
    await page.getByTestId('composer-input').fill('files and search please')
    await page.getByTestId('send').click()
    await expect(page.getByTestId('assistant-message').last()).toHaveAttribute('data-status', 'done')
    await audit(page, 'chat')
    await page.goto('/files?path=marketing')
    await expect(page.getByTestId('file-table')).toBeVisible()
    await audit(page, 'files')
    // checked rows and the selection bar
    await page.getByTestId('file-check').first().click()
    await expect(page.getByTestId('bulk-bar')).toBeVisible()
    await audit(page, 'files (selection)')
    await page.goto('/admin')
    await expect(page.getByTestId('admin-attention').or(page.getByTestId('admin-all-good'))).toBeVisible()
    await audit(page, 'admin home')
    await page.goto('/admin/providers?engine=api')
    await expect(page.getByTestId('engine-details')).toBeVisible()
    await audit(page, 'admin engines')
    await page.goto('/admin/settings#ai')
    await expect(page.getByTestId('engine-choice')).toBeVisible()
    await audit(page, 'team settings (AI)')
    await page.goto('/admin/members')
    await expect(page.getByTestId('members-table')).toBeVisible()
    await audit(page, 'admin')
    await page.goto('/admin/system')
    await page.getByTestId('health-details').click()
    await expect(page.getByTestId('diagnostics').locator('[data-status="ok"]').first()).toBeVisible()
    await audit(page, 'admin system')
    await page.goto('/settings/profile')
    await audit(page, 'settings')
    // 화면: the theme cards, the text size and the chat width (docs/decisions/20261211-settings-groups-appearance.md)
    await page.goto('/settings/appearance')
    await expect(page.getByTestId('theme-cards')).toBeVisible()
    await audit(page, 'settings appearance')
    await page.goto('/settings/notifications')
    await expect(page.getByTestId('notifications-device')).toBeVisible()
    await audit(page, 'settings notifications')
  })
}

// The new navigation (lib/navRail.ts): the rail and each of its four lists, with marks on the places, light and dark.
for (const scheme of ['light', 'dark'] as const) {
  test(`the rail and its four lists have no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await page.setViewportSize({ width: 1440, height: 900 })
    await reset(page)
    await navRail(page)
    await page.route('**/api/notifications?*', (route) => route.fulfill({ json: { items: [], nextCursor: null, unreadCount: 4, roomUnreadCount: 1 } }))
    await signIn(page)
    await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: '주간 보고 초안' } })
    await page.reload()
    for (const item of ['ai', 'chats', 'files', 'activity'] as const) {
      await openRail(page, item)
      await expect(page.locator('#rail-panel')).toBeVisible()
      await audit(page, `rail: ${item}`)
    }
  })
}

// Chat continuity: an answer paused at the per-answer limit with the long-conversation note, a step the time limit
// paused, and a message waiting to send (paused after Stop, with its edit / don't-send / "Send now" controls).
for (const scheme of ['light', 'dark'] as const) {
  test(`paused answers, the memory note and waiting messages have no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    const input = page.getByTestId('composer-input')
    const last = page.getByTestId('assistant-message').last()
    await input.fill('meeting notes '.repeat(3000))
    await page.getByTestId('send').click()
    await expect(last).toHaveAttribute('data-status', 'done')
    await input.fill('cap-tools sort them by the rules we agreed')
    await page.getByTestId('send').click()
    await expect(page.getByTestId('assistant-message')).toHaveCount(2)
    await expect(last.getByTestId('answer-paused')).toBeVisible()
    await expect(last.getByTestId('memory-note')).toBeVisible()
    await audit(page, 'paused answer + memory note')
    await input.fill('cap-time go through the rest of the folder')
    await page.getByTestId('send').click()
    await expect(page.getByTestId('assistant-message')).toHaveCount(3)
    await expect(last.getByTestId('answer-paused')).toHaveAttribute('data-reason', 'time_limit')
    await last.getByTestId('steps').getByRole('button').first().click()
    await expect(last.getByTestId('step-paused')).toBeVisible()
    // focus in the answer shows its actions: audit them once they have faded in, not halfway
    await expect(last.getByTestId('answer-actions')).toHaveCSS('opacity', '1')
    await audit(page, 'time limit with a paused step')
    await input.fill('slow answer please, slow slow slow slow slow slow slow slow slow slow')
    await page.getByTestId('send').click()
    await expect(last).toHaveAttribute('data-status', 'streaming')
    await input.fill('and then the next step')
    await expect(page.getByTestId('send-later')).toBeVisible()
    await input.press('Enter')
    await expect(page.getByTestId('outbox-item')).toHaveCount(1)
    await audit(page, 'waiting message')
    // Stop sends it at once (like Claude Code's Esc)
    await page.getByTestId('stop').click()
    await expect(page.getByTestId('outbox')).toHaveCount(0)
  })
}

// Phone width (PWA): labels that collapse to icons must keep their accessible names, dimmed rows their contrast.
test('no serious accessibility problems at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await reset(page)
  await signIn(page)
  await audit(page, 'home (phone)')
  // 파일's places, then the team folder's own top (a phone's /files is the places)
  await page.goto('/files')
  await audit(page, 'files places (phone)')
  await page.goto('/files?team=1')
  await expect(page.getByTestId('file-table')).toBeVisible()
  await audit(page, 'files (phone)')
  await longPress(page, page.getByTestId('file-row').first())
  await expect(page.getByTestId('bulk-bar')).toBeVisible()
  await audit(page, 'files selection (phone)')
  await page.goto('/admin/members')
  // a phone shows a card per member, not the table
  await expect(page.getByTestId('members-list')).toBeVisible()
  await audit(page, 'admin (phone)')
})

// Every admin section, the other settings tabs, scheduled tasks, projects, trash, an ask card and the file preview
// panel, in both themes: the screens an owner configures the team on are as readable as the chat.
for (const scheme of ['light', 'dark'] as const) {
  test(`the remaining screens have no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    for (const s of ['groups', 'folders', 'providers', 'connectors', 'ai-apps', 'plugins', 'usage', 'audit', 'settings', 'system']) {
      await page.goto(`/admin/${s}`)
      await expect(page.getByRole('heading', { level: 2 }).first()).toBeVisible()
      await page.waitForTimeout(300)
      await audit(page, `admin/${s}`)
    }
    for (const s of ['security', 'usage', 'providers', 'memory', 'export', 'allowances', 'ai-apps', 'notifications', 'apps', 'about']) {
      await page.goto(`/settings/${s}`)
      await page.waitForTimeout(300)
      await audit(page, `settings/${s}`)
    }
    // the old address of Google Drive: its page under Connectors
    await page.goto('/settings/drive')
    await expect(page).not.toHaveURL(/\/settings\/drive$/)
    await page.waitForTimeout(300)
    await audit(page, 'settings/drive (Connectors › Google Drive)')
    await page.goto('/scheduled')
    await page.waitForTimeout(300)
    await audit(page, 'scheduled')
    await page.goto('/projects')
    await page.waitForTimeout(300)
    await audit(page, 'projects')
    await page.goto('/trash')
    await page.waitForTimeout(300)
    await audit(page, 'trash')
    await page.goto('/files?path=marketing')
    await page.getByTestId('file-row').filter({ hasText: 'plan.md' }).first().getByRole('button').first().click()
    await page.waitForTimeout(500)
    await audit(page, 'file preview')
    await page.goto('/')
    await page.getByTestId('composer-input').fill('please ask me something')
    await page.getByTestId('send').click()
    await expect(page.getByTestId('ask-card')).toBeVisible()
    await page.getByTestId('composer-input').fill('3분기요')
    await expect(page.getByTestId('send-answer')).toBeVisible()
    await audit(page, 'ask card + the message box answering it')
  })
}

// External services (Settings and Admin): the lists with an error, a sign-in to do, tools opened, the add dialog for
// both kinds with the "run without asking" warning, an edit with a saved key, and the admin's dialog with who may use it.
async function seedIntegrations(page: Page) {
  const post = (path: string, data: object) => page.request.post(path, { headers: { [CSRF_HEADER]: '1' }, data })
  expect((await post('/api/integrations', { kind: 'http', name: 'AI PM', url: 'https://pm.example.com/api', auth: 'bearer', secret: 'pm-key-1234567890', notes: 'GET /projects' })).status()).toBe(201)
  expect((await post('/api/integrations', { kind: 'mcp', name: 'Linear', url: 'https://mcp.linear.example/mcp', auth: 'none', writePolicy: 'deny' })).status()).toBe(201)
  expect((await post('/api/integrations', { kind: 'mcp', name: 'Notion', url: 'https://mcp.notion.example/mcp', auth: 'oauth' })).status()).toBe(201)
  expect((await post('/api/integrations', { kind: 'http', name: 'Old API', url: 'https://down.example.com/api', auth: 'none' })).status()).toBe(201)
  expect((await post('/api/admin/integrations', { kind: 'http', name: 'Company PM', url: 'https://pm.example.com/api', auth: 'none', writePolicy: 'deny', access: { everyone: true, groups: [], users: [] } })).status()).toBe(201)
  expect((await post('/api/admin/integrations', { kind: 'mcp', name: 'Sales MCP', url: 'https://mcp.sales.example/mcp', auth: 'none', access: { everyone: false, groups: [], users: [] } })).status()).toBe(201)
}

async function auditIntegrations(page: Page, where: string) {
  // Settings › Connectors (its old address leads there)
  await page.goto('/connectors')
  await expect(page.getByTestId('connected-apps')).toBeVisible()
  await audit(page, `connectors${where}`)
  // a connection's own page, then its tools with their switches
  await page.locator('[data-testid="connected-app"]').filter({ hasText: 'Linear' }).click()
  await expect(page.getByTestId('connector-detail')).toBeVisible()
  await audit(page, `connectors, a connection${where}`)
  await page.getByTestId('connector-detail').getByTestId('integration-tools-toggle').click()
  await expect(page.getByTestId('integration-tools')).toBeVisible()
  await audit(page, `connectors, a connection's tools${where}`)
  await page.getByTestId('integration-tools-done').click()
  // the page's way back on a computer, the phone bar's ‹ on a phone
  await page.locator('[data-testid="app-breadcrumb-connectors"]:visible, [data-testid="settings-back"]:visible').first().click()
  // Popular is on the same page, under the connected apps
  await expect(page.getByTestId('connector-list')).toBeVisible()
  await audit(page, `settings/integrations discover${where}`)
  // a listed service's + is one click (QA TC-6928): the new connection's page, its sign-in in a new window. Discover
  // shows Google's and the team's picks first, the rest behind "More services" (bbc15647eb,
  // docs/decisions/20261209-simple-member-ui.md)
  await page.getByTestId('connector-show-all').click()
  const signIn = page.context().waitForEvent('page')
  if (where.includes('phone')) {
    // a phone's two columns have no + on a tile: the tile opens the service, whose main button connects (62dd48e535)
    await page.locator('[data-testid="connector-card"][data-id="notion"]').getByTestId('connector-open').click()
    await page.getByTestId('connector-connect').click()
  } else await page.getByRole('button', { name: 'Notion 추가' }).click()
  await (await signIn).close()
  await expect(page).toHaveURL(/\/connectors\/mcp\//)
  await audit(page, `added from discover${where}`)
  await page.goto('/connectors')
  await expect(page.getByTestId('connected-apps')).toBeVisible()
  await page.getByTestId('integration-add').click()
  await choose(page, 'integration-write-deny')
  await page.getByTestId('integration-save').click() // shows the field errors
  await audit(page, `integration add (MCP)${where}`)
  await choose(page, 'integration-kind-http')
  await choose(page, 'integration-header-custom')
  await audit(page, `integration add (API)${where}`)
  await page.keyboard.press('Escape')
  await page.locator('[data-testid="connected-app"]').filter({ hasText: 'AI PM' }).click()
  await page.getByTestId('connector-detail').getByTestId('connection-menu').click()
  await page.getByTestId('connector-detail').getByTestId('integration-edit').click()
  await expect(page.getByTestId('integration-key-saved')).toBeVisible()
  await audit(page, `integration edit${where}`)
  await page.keyboard.press('Escape')
  await page.goto('/admin/connectors')
  await expect(page.getByTestId('team-connection').first()).toBeVisible()
  // one line each (a warning on the one nobody may use) and Discover under the list
  await expect(page.getByTestId('integration-access-warning').first()).toBeVisible()
  await expect(page.getByTestId('connector-discover')).toBeVisible()
  await audit(page, `admin/integrations${where}`)
  // a team connection's page, with who may use it
  await page.getByTestId('team-connection').filter({ hasText: 'Company PM' }).getByTestId('connector-row-open').click()
  await expect(page.getByTestId('team-who')).toBeVisible()
  await audit(page, `admin/integrations, a team connection${where}`)
  await page.goto('/admin/connectors')
  // a phone has no Add: adding a service by its address is a computer's job (Discover's line says so)
  if (where.includes('phone')) {
    await expect(page.getByTestId('connector-custom-note')).toBeVisible()
    await expect(page.getByTestId('integration-add')).toHaveCount(0)
    return
  }
  await page.getByTestId('integration-add').click()
  // Add lists the Discover apps first (QA TC-189); a custom app by its address is the last choice
  await page.getByTestId('integration-pick-custom').click()
  await (await adv(page, 'integration-access')).getByTestId('integration-access-pick').check()
  await (await adv(page, 'integration-access')).getByRole('checkbox', { name: 'Bob' }).check()
  await expect((await adv(page, 'integration-access-not-me'))).toBeVisible()
  await audit(page, `admin integration add${where}`)
  await page.keyboard.press('Escape')
}

for (const scheme of ['light', 'dark'] as const) {
  test(`external services have no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    await seedIntegrations(page)
    await auditIntegrations(page, ` (${scheme})`)
  })
}

test('external services have no serious accessibility problems at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await reset(page)
  await signIn(page)
  await seedIntegrations(page)
  await auditIntegrations(page, ' (phone)')
})

// The team logo (Admin › Team settings): a refused file's message, then a logo with the remove button and its preview
// (the sidebar header in the light and the dark look) open, in both themes and at phone width.
async function auditTeamIcon(page: Page, where: string, path = '/admin/settings') {
  await page.goto(path)
  await expect(page.getByTestId('team-icon')).toBeVisible()
  await audit(page, `team logo (default)${where}`)
  await page.getByTestId('team-icon-input').setInputFiles({ name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) })
  await expect(page.getByTestId('team-icon-error')).toBeVisible()
  await audit(page, `team logo (refused)${where}`)
  await page.getByTestId('team-icon-input').setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: Buffer.from(makePng(256, 256)) })
  await expect(page.getByTestId('team-icon-remove')).toBeVisible()
  // the sidebar previews are a computer's (a phone has no button for them, TC-269)
  if (where.includes('phone')) await expect(page.getByTestId('team-icon-previews')).toHaveCount(0)
  else {
    await page.getByTestId('team-icon-previews').click()
    await expect(page.getByTestId('team-icon-preview-dark')).toBeVisible()
  }
  await audit(page, `team logo (set)${where}`)
}

for (const scheme of ['light', 'dark'] as const) {
  test(`the team logo section has no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    await auditTeamIcon(page, ` (${scheme})`)
  })
}

test('the team logo section has no serious accessibility problems at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await reset(page)
  await signIn(page)
  // a phone: the logo is in Team settings' General (pages/admin/teamSettingsGroups.ts)
  await auditTeamIcon(page, ' (phone)', '/admin/settings/general')
})

// The design-gap fixes (docs/DESIGN-SYSTEM.md "Contrast"): the browser bar colour, the in-app browser's site card with its
// neutral Deny (a plain "no", like Claude Code's: not red) and a visible focus ring on it, the operator's info notice
// (accent TEXT on the tint) and the switches (white knob on the accent in light, warm black in dark), in both themes.
for (const scheme of ['light', 'dark'] as const) {
  test(`site card, info notice and switches have no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    // the browser bar takes this edition's page colour in the look in use (both metas: one per system scheme)
    for (const content of await page.locator('meta[name="theme-color"]').evaluateAll((m) => m.map((x) => x.getAttribute('content'))))
      expect(content).toBe(scheme === 'dark' ? '#0e0c0b' : '#fcfbf8')
    await page.getByTestId('composer-input').fill('browsersite ask')
    await page.getByTestId('send').click()
    const site = page.getByTestId('site-card')
    await expect(site).toBeVisible()
    const deny = site.getByRole('button', { name: '허용 안 함' })
    const colour = (sel: string) => page.evaluate((v) => { const e = document.createElement('span'); e.style.color = `var(${v})`; document.body.append(e); const c = getComputedStyle(e).color; e.remove(); return c }, sel)
    expect(await deny.evaluate((e) => getComputedStyle(e).color)).toBe(await colour('--c-muted'))
    expect(await deny.evaluate((e) => getComputedStyle(e).color)).not.toBe(await colour('--c-danger'))
    // in the page the main button comes first and the quiet "no" last (a phone stacks them so; a computer shows the row
    // reversed, [허용 안 함] [항상 허용] [이번만 허용]): the keyboard goes 이번만 허용 → 항상 허용 → 허용 안 함
    await expect(site.getByTestId('ask-choices').getByRole('button')).toHaveText(['이번만 허용', '항상 허용', '허용 안 함'])
    await site.getByRole('button', { name: '항상 허용' }).focus()
    await page.keyboard.press('Tab')
    await expect(deny).toBeFocused()
    expect(await deny.evaluate((e) => getComputedStyle(e).outlineStyle)).toBe('solid')
    await audit(page, `site card (${scheme})`)
    await deny.click()
    await expect(site).toHaveCount(0)

    expect((await page.request.post('/__test/cloud', { data: { on: true } })).ok()).toBeTruthy()
    await page.goto('/admin/settings')
    const info = page.getByTestId('managed-notices').locator('[data-notice="maint-1"]')
    await expect(info).toBeVisible()
    expect(await info.evaluate((e) => getComputedStyle(e).color)).toBe(await colour('--c-accent-text'))
    await expect(page.getByTestId('team-ai-vision')).toBeVisible()
    await audit(page, `info notice and switches on (${scheme})`)
    const knob = () => page.getByTestId('team-ai-vision').locator('input[type="checkbox"] + span').first().evaluate((e) => getComputedStyle(e, '::after').backgroundColor)
    const bg = (sel: string) => page.evaluate((v) => { const e = document.createElement('span'); e.style.backgroundColor = v; document.body.append(e); const c = getComputedStyle(e).backgroundColor; e.remove(); return c }, sel)
    await expect(page.getByTestId('team-ai-vision')).toHaveAttribute('data-on', 'true')
    expect(await knob()).toBe(await bg(scheme === 'dark' ? 'var(--c-accent-ink)' : 'white'))
    for (const id of ['team-ai-vision', 'team-ai-subagents']) await page.getByTestId(id).locator('label').first().click()
    await audit(page, `switches off (${scheme})`)
  })
}

// The Team skills page with skills in it: the one-line rows, the count, an open "…" menu.
for (const scheme of ['light', 'dark'] as const) {
  test(`team skills have no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await page.route(/\/api\/skills(\?.*)?$/, (r) => r.fulfill({ json: { items: [
      { path: 'skills/proposal/SKILL.md', name: 'proposal', description: 'Writes a client proposal deck' },
      { path: 'skills/weekly.md', name: 'weekly', description: '' },
      { path: 'users/olga/skills/tone.md', name: 'tone', description: 'My mail tone', personal: true },
    ] } }))
    await page.route('**/api/skills/popular', (r) => r.fulfill({ json: { days: 30, items: [
      { path: 'skills/proposal/SKILL.md', name: 'proposal', description: 'Writes a client proposal deck', uses: 14, users: 3 },
    ] } }))
    await signIn(page)
    await page.goto('/skills')
    await expect(page.getByTestId('skill-row')).toHaveCount(3)
    await audit(page, 'team skills')
    await page.getByTestId('skill-more').first().click()
    await expect(page.getByRole('menu')).toBeVisible()
    await audit(page, 'team skills menu')
    await page.keyboard.press('Escape')
    await page.getByRole('tab', { name: '내 제안' }).click()
    await page.waitForTimeout(300)
    await audit(page, 'my skill suggestions')
  })
}

// Admin › Folder permissions (docs/DECISIONS.md "Admin › Folder permissions as two lists, like Drive"): the Folders tab
// (a Limited folder, team projects' line), a folder's Share dialog, a team project's folder, what one person can open
// (open, can't open, other groups' folders as one line), the owner's one line, and the invite preview.
async function accessTeam(page: Page) {
  const ok = async (r: Promise<{ ok: () => boolean }>) => expect((await r).ok()).toBeTruthy()
  const post = (path: string, data: object) => ok(page.request.post(path, { headers: { [CSRF_HEADER]: '1' }, data }))
  await post('/__test/file', { path: 'partners/apollo/plan.md', text: 'plan' })
  await post('/api/admin/folders', { path: 'shared', create: true, rules: [{ subjectType: 'everyone', subjectId: null, access: 'write' }] })
  await post('/api/admin/folders', { path: 'skills', create: true, rules: [{ subjectType: 'everyone', subjectId: null, access: 'read' }, { subjectType: 'user', subjectId: 'bob', access: 'write' }] })
  await post('/api/admin/folders', { path: 'partners/apollo', create: true, rules: [{ subjectType: 'user', subjectId: 'bob', access: 'write' }], limited: true })
  await post('/api/admin/users', { username: 'dan', name: 'Dan', role: 'member', groupIds: [], temporaryPassword: 'tiger4271x' })
  await ok(page.request.patch('/api/admin/users/dan', { headers: { [CSRF_HEADER]: '1' }, data: { status: 'disabled' } }))
  const project = await page.request.post('/api/projects', { headers: { [CSRF_HEADER]: '1' }, data: { name: 'Kite', participants: [{ subjectType: 'user', subjectId: 'bob' }] } })
  expect(project.ok()).toBeTruthy()
  return { projectFolder: ((await project.json()) as { folderPath: string }).folderPath }
}

for (const scheme of ['light', 'dark'] as const) {
  test(`folder permissions have no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    const { projectFolder } = await accessTeam(page)
    // the Folders tab: a Limited folder, team projects as one line
    await page.goto('/admin/folders')
    await expect(page.locator('[data-testid="folders-row"][data-path="partners/apollo"]').getByTestId('folder-kind')).toBeVisible()
    await expect(page.getByTestId('folders-projects')).toBeVisible()
    await audit(page, 'folders')
    // a folder's Share dialog from [Share]: General access changed, the search list open, what will happen
    await page.locator('[data-testid="folders-row"][data-path="partners/apollo"]').getByTestId('folders-share').click()
    const panel = page.getByTestId('folder-access-panel')
    await panel.getByTestId('sharing-general-select').selectOption('team')
    await expect(page.getByTestId('sharing-outcome')).toBeVisible()
    await panel.getByTestId('edit-add').fill('a')
    await audit(page, 'folders (the Share dialog)')
    await page.keyboard.press('Escape')
    await page.getByTestId('sharing-cancel').click()
    await page.getByTestId('dialog-confirm').click()
    await page.getByTestId('sharing-done').click()
    await expect(panel).toHaveCount(0)
    // a team project's folder: its members decide, shown and not changed (Admin lists team projects as one line, so
    // its dialog is the Files page's)
    await page.goto(`/files?path=${encodeURIComponent(projectFolder)}`)
    await page.getByTestId('folder-access-chip').click()
    await expect(page.getByTestId('folder-access-project')).toBeVisible()
    await expect(page.getByTestId('folder-access-headline')).toBeVisible()
    await audit(page, 'folders (a team project\'s folder)')
    // what a person can open: open, can't open (the limited folder)
    await page.goto('/admin/folders?view=people&person=dan')
    await expect(page.getByTestId('access-person-title')).toBeVisible()
    await expect(page.getByTestId('access-closed').locator('[data-path="partners/apollo"]')).toBeVisible()
    await audit(page, 'what a person can open')
    // the owner: one line
    await page.getByTestId('access-person-option').and(page.locator('[data-person="olga"]')).click()
    await expect(page.getByTestId('access-staff-line')).toBeVisible()
    await audit(page, 'what the owner can open')
    // Members dims a disabled person's row to 60 %, below 4.5:1 for its small text (older than this screen, a known
    // gap): Dan is enabled again so the audit is of the invite dialog
    expect((await page.request.patch('/api/admin/users/dan', { headers: { [CSRF_HEADER]: '1' }, data: { status: 'active' } })).ok()).toBeTruthy()
    await page.goto('/admin/members')
    await page.getByTestId('invite-new').click()
    await page.getByTestId('new-person-preview-toggle').click()
    await expect(page.getByRole('dialog').getByTestId('new-person-preview').getByTestId('access-row').first()).toBeVisible()
    await audit(page, 'invite preview')
  })
}

test('folder permissions have no serious accessibility problems at phone width', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 })
  await reset(page)
  await signIn(page)
  await accessTeam(page)
  await page.goto('/admin/folders')
  await expect(page.locator('[data-testid="folders-row"][data-path="partners/apollo"]')).toBeVisible()
  await audit(page, 'folders (phone)')
  // the Share dialog, the app's bottom sheet
  await page.locator('[data-testid="folders-row"][data-path="partners/apollo"]').getByTestId('folders-share').click()
  const panel = page.getByTestId('folder-access-panel')
  await panel.getByTestId('sharing-general-select').selectOption('team')
  await expect(page.getByTestId('sharing-outcome')).toBeVisible()
  await audit(page, 'folders, the Share dialog (phone)')
  // a person: a page of their own under the bar
  await page.goto('/admin/folders?view=people&person=dan')
  await expect(page.getByTestId('access-person-title')).toBeVisible()
  await expect(page.getByTestId('access-closed').locator('[data-path="partners/apollo"]')).toBeVisible()
  await audit(page, 'what a person can open (phone)')
})

/** A long press with a finger on a file row (Files.tsx, phones): it selects the row. */
async function longPress(page: Page, target: Locator) {
  const name = target.locator('button').first()
  await name.dispatchEvent('pointerdown', { button: 0, pointerType: 'touch', isPrimary: true, clientX: 10, clientY: 10 })
  await page.waitForTimeout(800)
  await name.dispatchEvent('pointerup', { button: 0, pointerType: 'touch', isPrimary: true, clientX: 10, clientY: 10 })
}
