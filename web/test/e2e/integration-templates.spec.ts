// Connection templates against the mock server (components/integrations/TemplatesView.tsx, IntegrationDialog.tsx): an
// admin registers a service once as a template (no key) for some members; the member sees it in Connectors' "Your
// connectors" with a Team label and Connect, connects it with their own key, and it works like their own connection (only the key and write rule are theirs to
// change); the admin sees "Template · 1 connected", never the key. A new address drops the members' keys; deleting the
// template removes their connections. Phone width and accessibility in both themes.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn, adv, choose } from './helpers'
import { activityRows } from './nav'


const KEY = 'member-own-' + 'k'.repeat(24)
const BOB = { username: 'bob', password: 'bob password 1' }
const modal = (page: Page) => page.getByRole('dialog').filter({ hasNot: page.getByTestId('settings-menu') })
/** the member's connections made from a template: rows of Your connectors with the Team label (not the Connect rows) */
const joined = (page: Page) => page.getByTestId('connected-apps').locator('[data-testid="connected-app"]').filter({ has: page.getByTestId('connector-row-team') })

async function makeTemplate(page: Page, o: { name?: string; url?: string } = {}) {
  await page.goto('/admin/connectors')
  await page.getByTestId('integration-add').click()
  // Add lists the Discover apps first (QA TC-189); a custom app by its address is the last choice
  await page.getByTestId('integration-pick-custom').click()
  const d = modal(page)
  // a new connection is for the team with one key unless the admin picks a template
  await expect(await adv(page, 'integration-who-team')).toHaveJSProperty('selected', true)
  await choose(page, 'integration-who-template')
  // a template takes no key, and has no write rule (each member's own)
  await expect(page.getByTestId('integration-key')).toHaveCount(0)
  await expect((await adv(page, 'integration-write-ask'))).toHaveCount(0)
  await page.getByTestId('integration-name').fill(o.name ?? 'Tasks')
  await page.getByTestId('integration-url').fill(o.url ?? 'https://mcp.tasks.example/mcp')
  // "no sign-in" is not offered for a template
  await expect((await adv(page, 'integration-auth-none'))).toHaveCount(0)
  await choose(page, 'integration-auth-key')
  await expect(page.getByTestId('integration-template-key-note')).toBeVisible()
  await page.getByTestId('integration-notes').fill('Use the key from your Tasks profile.')
  await (await adv(page, 'integration-access-pick')).check()
  await (await adv(d, 'integration-access-user')).filter({ hasText: 'Bob' }).or(d.getByRole('checkbox', { name: /Bob/ })).first().check()
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/admin/integration-templates') && r.method() === 'POST')
  await page.getByTestId('integration-save').click()
  const body = (await sent).postDataJSON()
  expect(body).toMatchObject({ kind: 'mcp', name: o.name ?? 'Tasks', auth: 'bearer', notes: 'Use the key from your Tasks profile.', access: { everyone: false, users: expect.arrayContaining(['bob']) } })
  expect(body).not.toHaveProperty('secret')
  await expect(modal(page)).toHaveCount(0)
}

test('admin makes a template; the member connects their own key; the admin sees a count, never the key', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  // page errors only: Bob's Home asks for a folder he may not open (a 404 the browser logs, not this page's)
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(String(e)))
  await signIn(page)
  await makeTemplate(page)
  const row = page.getByTestId('template-admin-row').filter({ hasText: 'Tasks' })
  await expect(row.getByTestId('template-badge')).toHaveText('Template · 0 connected')
  // who it is for in one chip after the name (every name in its tip); the line says each connects their own
  await expect(row.getByTestId('integration-audience')).toHaveAttribute('title', /Bob/)
  await expect(row.getByTestId('template-admin-line')).toHaveText('Each member connects their own key')

  // Bob: the template in Your connectors, one line with the Team label and Connect
  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/connectors')
  const group = page.getByTestId('connected-apps')
  await expect(page.getByRole('heading', { name: 'Your connectors' })).toBeVisible()
  const tpl = group.getByTestId('template-row').filter({ hasText: 'Tasks' })
  await expect(tpl.getByTestId('connector-row-team')).toHaveText('Team')
  await expect(tpl.getByTestId('template-connect')).toHaveText('Connect')
  await tpl.getByTestId('template-connect').click()
  const d = modal(page)
  await expect(d.getByRole('heading', { name: 'Connect Tasks' })).toBeVisible()
  // the admin who made it is never named to a member (docs/DECISIONS.md "Admins are never named")
  await expect(d).toContainText('A service your team set up for you.')
  await expect(d).not.toContainText('Olga')
  // where the key goes is said plainly before the key field
  await expect(page.getByTestId('integration-answer-host-warning')).toContainText('mcp.tasks.example')
  await expect(page.getByTestId('integration-answer-decline')).toHaveCount(0)
  await page.getByTestId('integration-answer-key').fill(KEY)
  const sent = page.waitForRequest((r) => /\/api\/integration-templates\/[^/]+\/connect$/.test(r.url()))
  await page.getByTestId('integration-answer-connect').click()
  // the template's version as Bob saw it goes along: changed since, the server refuses (409)
  expect((await sent).postDataJSON()).toEqual({ secret: KEY, writePolicy: 'ask', version: 1 })
  // it is Bob's own connection now, still with the Team label, Connected; its page has ⋯ with what he may do
  await expect(joined(page).filter({ hasText: 'Tasks' }).getByTestId('connector-row-status')).toHaveText('Connected')
  await expect(group.getByTestId('template-row')).toHaveCount(0)
  await joined(page).filter({ hasText: 'Tasks' }).click()
  await expect(page).toHaveURL(/\/connectors\/mcp\//)
  const conn = page.getByTestId('connector-detail').filter({ has: page.getByRole('heading', { name: 'Tasks' }) })
  // editing it: only the key and the write rule are his
  await conn.getByTestId('connection-menu').click()
  await conn.getByTestId('integration-edit').click()
  await expect(page.getByTestId('integration-from-team')).toBeVisible()
  await expect(page.getByTestId('integration-name')).toHaveCount(0)
  await expect(page.getByTestId('integration-url')).toHaveCount(0)
  await expect(await adv(page, 'integration-write-ask')).toHaveCount(1)
  await modal(page).getByRole('button', { name: 'Cancel' }).click()

  // the owner: one connected, and the key is nowhere
  await page.context().clearCookies()
  await signIn(page)
  const admin = page.waitForResponse((r) => r.url().endsWith('/api/admin/integration-templates') && r.request().method() === 'GET')
  await page.goto('/admin/connectors')
  expect(await (await admin).text()).not.toContain(KEY)
  await expect(page.getByTestId('template-admin-row').filter({ hasText: 'Tasks' }).getByTestId('template-badge')).toHaveText('Template · 1 connected')
  expect(errors).toEqual([])
})

test('a new address drops the members\' keys; deleting the template removes their connections', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await makeTemplate(page)
  // Bob connects
  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/connectors')
  await page.getByTestId('template-row').filter({ hasText: 'Tasks' }).getByTestId('template-connect').click()
  await page.getByTestId('integration-answer-key').fill(KEY)
  await page.getByTestId('integration-answer-connect').click()
  await expect(joined(page)).toHaveCount(1)

  // the owner moves it: the dialog warns that keys go
  await page.context().clearCookies()
  await signIn(page)
  await page.goto('/admin/connectors')
  await page.getByTestId('template-admin-row').filter({ hasText: 'Tasks' }).getByTestId('template-edit').click()
  await expect(modal(page).getByRole('heading', { name: 'Edit template' })).toBeVisible()
  await page.getByTestId('integration-url').fill('https://mcp.tasks2.example/mcp')
  await expect(page.getByTestId('integration-template-drop-warning')).toContainText('1 member has connected')
  await page.getByTestId('integration-save').click()
  await expect(page.getByTestId('template-admin-row').filter({ hasText: 'Tasks' }).getByTestId('template-badge')).toHaveText('Template · 0 connected')

  // Bob connects again, then the owner deletes the template
  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/connectors')
  const tpl = page.getByTestId('template-row').filter({ hasText: 'Tasks' })
  await expect(tpl).toBeVisible()
  await tpl.getByTestId('template-connect').click()
  await expect(page.getByTestId('integration-answer-host-warning')).toContainText('mcp.tasks2.example')
  await page.getByTestId('integration-answer-key').fill(KEY)
  await page.getByTestId('integration-answer-connect').click()
  await expect(joined(page)).toHaveCount(1)

  await page.context().clearCookies()
  await signIn(page)
  await page.goto('/admin/connectors')
  await page.getByTestId('template-admin-row').filter({ hasText: 'Tasks' }).getByTestId('template-delete').click()
  await expect(page.getByRole('alertdialog').or(page.getByRole('dialog'))).toContainText('1 member\'s connection and key are deleted too.')
  await page.getByRole('button', { name: 'Delete' }).last().click()
  await expect(page.getByTestId('template-admin-row')).toHaveCount(0)

  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/connectors')
  await expect(page.getByTestId('connector-discover')).toBeVisible()
  await expect(joined(page)).toHaveCount(0)
  await expect(page.getByTestId('template-row')).toHaveCount(0)
})

test('a member can disconnect; at phone width the group and Connect still work', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await makeTemplate(page)
  await page.context().clearCookies()
  await page.setViewportSize({ width: 390, height: 844 })
  await signIn(page, BOB)
  await page.goto('/connectors')
  const tpl = page.getByTestId('template-row').filter({ hasText: 'Tasks' })
  await expect(tpl.getByTestId('template-connect')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await tpl.getByTestId('template-connect').click()
  await page.getByTestId('integration-answer-key').fill(KEY)
  await page.getByTestId('integration-answer-connect').click()
  await expect(joined(page)).toHaveCount(1)
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await joined(page).click()
  const conn = page.getByTestId('connector-detail')
  await expect(conn).toHaveCount(1)
  await conn.getByTestId('connection-menu').click()
  await conn.getByTestId('integration-delete').click()
  await page.getByRole('button', { name: 'Delete' }).last().click()
  // back on the list, to Connect
  await expect(page).toHaveURL(/\/connectors$/)
  await expect(page.getByTestId('template-row').filter({ hasText: 'Tasks' })).toBeVisible()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`templates have no serious accessibility problems (${scheme})`, async ({ page }) => {
    // reduced motion: axe reads colours right after a popup opens, before its fade would end (index.css animate-pop-in)
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await reset(page, { teamLocale: 'en', usersFollowTeam: true })
    await signIn(page)
    await makeTemplate(page)
    const axe = async () => {
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
      return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)
    }
    expect(await axe()).toEqual([])
    // the admin's dialog with the template choice open
    await page.getByTestId('integration-add').click()
    // Add lists the Discover apps first (QA TC-189); a custom app by its address is the last choice
    await page.getByTestId('integration-pick-custom').click()
    await choose(page, 'integration-who-template')
    expect(await axe()).toEqual([])
    await modal(page).getByRole('button', { name: 'Cancel' }).click()
    await page.context().clearCookies()
    await signIn(page, BOB)
    await page.goto('/connectors')
    await expect(page.getByTestId('template-row')).toHaveCount(1)
    expect(await axe()).toEqual([])
    await page.getByTestId('template-connect').click()
    expect(await axe()).toEqual([])
  })
}

test('a template that changed while the dialog was open is refused, then shown as it is now', async ({ page, browser }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await makeTemplate(page)
  const tid = (await (await page.request.get('/api/admin/integration-templates')).json()).items.find((x: { name: string }) => x.name === 'Tasks').id
  // the admin keeps a window open to change the template while Bob connects
  const admin = await browser.newContext()
  const ap = await admin.newPage()
  await signIn(ap)
  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/connectors')
  await page.getByTestId('template-row').filter({ hasText: 'Tasks' }).getByTestId('template-connect').click()
  await expect(page.getByTestId('integration-answer-host-warning')).toContainText('mcp.tasks.example')
  const moved = await ap.request.patch(`/api/admin/integration-templates/${tid}`, { data: { url: 'https://mcp.other.example/mcp' }, headers: { 'x-mycel-csrf': '1' } })
  expect(moved.ok()).toBe(true)
  await page.getByTestId('integration-answer-key').fill(KEY)
  await page.getByTestId('integration-answer-connect').click()
  // refused, and the dialog now says where the key would go
  await expect(modal(page)).toContainText('바뀌었어요')
  await expect(page.getByTestId('integration-answer-host-warning')).toContainText('mcp.other.example')
  await expect(joined(page)).toHaveCount(0)
  // connecting again, to the address Bob has now seen, works
  await page.getByTestId('integration-answer-key').fill(KEY)
  await page.getByTestId('integration-answer-connect').click()
  await expect(joined(page).filter({ hasText: 'Tasks' })).toHaveCount(1)
  await admin.close()
})

test('a new template is for the whole team unless the admin picks people; the member sees it without any edit', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await page.goto('/admin/connectors')
  await page.getByTestId('integration-add').click()
  // Add lists the Discover apps first (QA TC-189); a custom app by its address is the last choice
  await page.getByTestId('integration-pick-custom').click()
  // one team key and a template both start with the whole team (QA TC-134 retest); switching between them keeps it
  await expect((await adv(page, 'integration-access-everyone'))).toBeChecked()
  await choose(page, 'integration-who-template')
  await expect((await adv(page, 'integration-access-everyone'))).toBeChecked()
  await choose(page, 'integration-who-team')
  await expect((await adv(page, 'integration-access-everyone'))).toBeChecked()
  await choose(page, 'integration-who-template')
  await page.getByTestId('integration-name').fill('Wiki')
  await page.getByTestId('integration-url').fill('https://mcp.wiki.example/mcp')
  await choose(page, 'integration-auth-key')
  const sent = page.waitForRequest((r) => r.url().endsWith('/api/admin/integration-templates') && r.method() === 'POST')
  await page.getByTestId('integration-save').click()
  expect((await sent).postDataJSON()).toMatchObject({ name: 'Wiki', access: { everyone: true } })
  await expect(modal(page)).toHaveCount(0)

  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/connectors')
  await expect(page.getByTestId('template-row').filter({ hasText: 'Wiki' })).toBeVisible()
})

// The brief's R2, R4 and R7 in the app: "N connected" opens who it is for (names and states, never a key); an inbox
// notice and a scheduled task that needed the key both open that template's Connect.
test('R4: "N connected" opens who it is for, who connected and when, never a key; phone and accessibility', async ({ page }) => {
  // reduced motion: axe reads colours right after a popup opens, before its fade would end (index.css animate-pop-in)
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await makeTemplate(page)
  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/connectors')
  await page.getByTestId('template-row').filter({ hasText: 'Tasks' }).getByTestId('template-connect').click()
  await page.getByTestId('integration-answer-key').fill(KEY)
  await page.getByTestId('integration-answer-connect').click()
  await expect(joined(page)).toHaveCount(1)

  await page.context().clearCookies()
  await signIn(page)
  await page.goto('/admin/connectors')
  const answer = page.waitForResponse((r) => /\/api\/admin\/integration-templates\/[^/]+\/members$/.test(r.url()))
  await page.getByTestId('template-admin-row').filter({ hasText: 'Tasks' }).getByTestId('template-badge').click()
  const body = await (await answer).text()
  expect(body).not.toContain(KEY)
  expect(body).not.toContain('mcp.tasks.example')
  const d = modal(page)
  await expect(d.getByRole('heading', { name: 'Who connected Tasks' })).toBeVisible()
  const bob = d.getByTestId('template-member').filter({ hasText: 'Bob' })
  await expect(bob).toHaveAttribute('data-state', 'connected')
  await expect(bob).toContainText('Connected')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    // the app takes the new look on the system's change event (lib/theme.ts), and its colours move there by
    // transitions: axe in the middle of one reads a mix no one sees for long (a11y.spec.ts audit)
    await expect.poll(() => page.evaluate(() => document.documentElement.classList.contains('dark'))).toBe(scheme === 'dark')
    await page.evaluate(() => Promise.all(document.getAnimations().filter((a) => a instanceof CSSTransition).map((a) => a.finished.catch(() => {}))))
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).include('[role="dialog"]').analyze()
    expect(r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([])
  }
  await page.keyboard.press('Escape')
  await expect(modal(page)).toHaveCount(0)
  // phone width: the badge still opens it, nothing runs off the side
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId('template-admin-row').filter({ hasText: 'Tasks' }).getByTestId('template-badge').click()
  await expect(modal(page).getByTestId('template-member').filter({ hasText: 'Bob' })).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

test('R2 and R7: an inbox notice and a scheduled task that needed the key open that template\'s Connect', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  await makeTemplate(page)
  const tid = (await (await page.request.get('/api/admin/integration-templates')).json()).items.find((x: { name: string }) => x.name === 'Tasks').id
  await page.context().clearCookies()
  await signIn(page, BOB)
  const at = new Date().toISOString()
  await page.route('**/api/notifications?*', (r) => r.fulfill({ json: { unreadCount: 4, nextCursor: null, items: [
    { id: 'n1', eventType: 'integration.template', code: 'integration.template', sourceId: tid, createdAt: at, readAt: null, chatId: null, link: 'integrations', outcome: null, template: { id: tid, name: 'Tasks' } },
    { id: 'n2', eventType: 'schedule.failure', code: 'schedule.failure', sourceId: 's1', createdAt: at, readAt: null, chatId: null, link: 'integrations', outcome: 'failed', needsKey: { templateId: tid, name: 'Tasks' } },
    // QA TC-2980: a sign-in template changed, and one no longer for me (no link)
    { id: 'n3', eventType: 'integration.template_reconnect', code: 'integration.template_reconnect', sourceId: 'tpl-wiki.v2', createdAt: at, readAt: null, chatId: null, link: 'integrations', outcome: null, template: { id: 'tpl-wiki', name: 'Wiki', signIn: true } },
    { id: 'n4', eventType: 'integration.template_reconnect', code: 'integration.template_reconnect', sourceId: 'tpl-board.left.c1', createdAt: at, readAt: null, chatId: null, link: null, outcome: null, template: { id: 'tpl-board', name: 'Board' }, templateLeft: true },
  ] } }))
  // a computer: the 활동 panel's rows, each opening where its notice leads
  await page.goto('/activity')
  const items = await activityRows(page)
  await expect(items.filter({ hasText: 'Tasks is ready: connect it with your own key.' })).toBeVisible()
  await expect(items.filter({ hasText: 'A scheduled task did not run: it needs your own key for Tasks.' })).toBeVisible()
  await expect(items.filter({ hasText: 'Wiki changed its address or sign-in: sign in again with your own account.' })).toBeVisible()
  await expect(items.filter({ hasText: 'You no longer have access to Board.' })).toBeVisible()
  await items.filter({ hasText: 'Tasks is ready' }).click()
  await expect(page).toHaveURL(/\/connectors/)
  await expect(modal(page).getByRole('heading', { name: 'Connect Tasks' })).toBeVisible()
  await expect(page).not.toHaveURL(/template=/)
  await page.keyboard.press('Escape')

  // the scheduled task's result names the template and links to its Connect
  await page.unroute('**/api/notifications?*')
  const task = { id: 'task-needs-key', title: 'Weekly tasks', prompt: 'Summarise my Tasks board', repeat: 'daily', time: '09:00', weekday: null, day: null, date: null, projectId: null, enabled: true, nextRunAt: at, lastRunAt: at, lastChatId: null, templateId: null, templateVersion: null, sourcePath: null, outputPath: null, pendingDueAt: null, retryAt: null, deferredCount: 0, lastOutcome: 'needs_key', lastNeed: { templateId: tid, name: 'Tasks' } }
  await page.route('**/api/schedules', (r) => r.request().method() === 'GET' ? r.fulfill({ json: { items: [task], timeZone: 'Asia/Seoul' } }) : r.fallback())
  await page.goto(`/scheduled/${task.id}`)
  await expect(page.getByTestId('schedule-outcome-reason')).toContainText('Needs your own key for Tasks')
  await page.getByTestId('schedule-connect-template').click()
  await expect(modal(page).getByRole('heading', { name: 'Connect Tasks' })).toBeVisible()
})

test('a sign-in template connected but never signed in says "Sign-in needed" on its line, not "Reconnect" (QA TC-205)', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const made = await page.request.post('/api/admin/integration-templates', { headers: { [CSRF_HEADER]: '1' }, data: { kind: 'mcp', name: 'Docs', url: 'https://mcp.docs.example/mcp', auth: 'oauth' } })
  expect(made.status()).toBe(201)
  const tpl = await made.json()
  // Admin: the line under a sign-in template says each member signs in, not "connects their own key" (tracking TC-2980)
  await page.goto('/admin/connectors')
  const row = page.getByTestId('template-admin-row').filter({ hasText: 'Docs' })
  await expect(row.getByTestId('template-admin-line')).toHaveText('Each member signs in with their own account')
  // and its dialog's "Who it is for" note says the same
  await row.getByTestId('template-edit').click()
  await modal(page).getByTestId('integration-for-change').click()
  await expect(modal(page)).toContainText('They see it in Settings › Connectors and sign in with their own account.')
  await expect(modal(page)).not.toContainText('connect it with their own key')
  await page.keyboard.press('Escape')
  await expect(modal(page)).toHaveCount(0)
  await page.context().clearCookies()
  await signIn(page, BOB)
  // connecting a sign-in template makes the connection for signing in next; Bob never finishes the sign-in
  // the template's version as Bob sees it (what the Connect dialog sends)
  const version = (await (await page.request.get('/api/integration-templates')).json()).items.find((x: { id: string }) => x.id === tpl.id).version
  const joinedNow = await page.request.post(`/api/integration-templates/${tpl.id}/connect`, { headers: { [CSRF_HEADER]: '1' }, data: { writePolicy: 'ask', version } })
  expect(joinedNow.ok()).toBe(true)
  expect(await joinedNow.json()).toMatchObject({ auth: 'oauth', hasSecret: false, status: 'needs_auth' })
  await page.goto('/connectors')
  const line = joined(page).filter({ hasText: 'Docs' })
  await expect(line).toHaveAttribute('data-state', 'signin')
  await expect(line.getByTestId('connector-row-status')).toHaveText('Sign-in needed')
  await expect(joined(page).filter({ hasText: 'Reconnect' })).toHaveCount(0)
  // its page says the same
  await line.getByTestId('connector-row-status').click()
  await expect(page).toHaveURL(/\/connectors\/mcp\//)
  await expect(page.getByTestId('connector-detail').filter({ has: page.getByRole('heading', { name: 'Docs' }) })).toHaveAttribute('data-state', 'needs_auth')
})
