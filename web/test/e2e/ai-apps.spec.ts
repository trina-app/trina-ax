// AI apps in Settings › AI apps (pages/AiApps.tsx) and Admin › AI apps (pages/admin/AiApps.tsx), a section of their own
// since App connectors became the apps the AI here connects to (components/integrations/AiAppConnect.tsx): one row per
// app (Claude, Claude Code, Codex, other MCP apps), Connect opens numbered steps with the real connector address and Copy, the
// dialog notices when the app has connected, and a server with the connector off tells members one line and gives owners
// and admins the setup. Drive: drive.spec.ts; Admin › App connectors: admin-app-connectors.spec.ts.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

const RESOURCE = 'https://team.example/mcp'
const app = { id: 'synthetic-grant', clientName: 'Synthetic Claude', scopes: ['mcp:read', 'mcp:write', 'offline_access'], createdAt: '2026-11-05T01:00:00.000Z', expiresAt: '2099-01-01T00:00:00.000Z' }
const BOB = { username: 'bob', password: 'bob password 1' }

/** GET /api/connectors/remote like a server with the connector on (or off); `state.items` is what it lists. */
async function connector(page: Page, on = true) {
  const state = { items: [] as object[], calls: 0 }
  await page.route('**/api/connectors/remote', (r) => { state.calls++; return r.fulfill({ json: { configured: on, resource: on ? RESOURCE : null, items: state.items } }) })
  return state
}

const apps = (page: Page) => page.getByTestId('ai-app-list')

test('four AI apps, each with a logo and Connect; Claude opens three steps with the real address and Copy', async ({ page }) => {
  await reset(page)
  await connector(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  const errors = watchConsole(page)
  await signIn(page)
  await page.goto('/settings/ai-apps')
  await expect(apps(page).locator(':scope > li')).toHaveCount(4)
  await expect(page.getByTestId('ai-app-claude').getByTestId('connector-logo')).toHaveAttribute('src', '/icons/connectors/claude.svg')
  await expect(page.getByTestId('ai-app-claude-code').getByTestId('connector-logo')).toHaveAttribute('src', '/icons/connectors/claude.svg')
  await expect(page.getByTestId('ai-app-codex').getByTestId('connector-logo')).toHaveAttribute('src', '/icons/connectors/codex.svg')
  await expect(page.getByTestId('ai-app-other').getByTestId('connector-logo')).toHaveCount(0)
  await page.getByTestId('ai-app-connect-claude').click()
  const dialog = page.getByRole('dialog', { name: 'Claude 연결' })
  await expect(dialog.getByTestId('ai-app-steps').locator(':scope > li')).toHaveCount(3)
  await expect(dialog.getByTestId('ai-app-address')).toContainText(RESOURCE)
  await dialog.getByTestId('ai-app-address-copy').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(RESOURCE)
  await expect(dialog.getByTestId('ai-app-status')).toHaveAttribute('data-state', 'waiting')
  await page.keyboard.press('Escape')
  await expect(dialog).toHaveCount(0)
  await expect(page.getByTestId('ai-app-connect-claude')).toBeFocused()
  expect(realErrors(errors)).toEqual([])
})

test('Claude Code: the exact command to copy, then /mcp; Codex: add, then login; other apps: the address and what is not confirmed yet', async ({ page }) => {
  await reset(page)
  await connector(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await signIn(page)
  await page.goto('/settings/ai-apps')
  await page.getByTestId('ai-app-connect-claude-code').click()
  const code = page.getByRole('dialog', { name: 'Claude Code 연결' })
  const command = `claude mcp add --transport http --scope user trina-ax ${RESOURCE}`
  await expect(code.getByTestId('ai-app-command')).toContainText(command)
  await code.getByTestId('ai-app-command-copy').click()
  expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(command)
  await expect(code.getByTestId('ai-app-mcp')).toContainText('/mcp')
  await code.getByTestId('ai-app-done').click()
  await page.getByTestId('ai-app-connect-codex').click()
  const codex = page.getByRole('dialog', { name: 'Codex 연결' })
  await expect(codex.getByTestId('ai-app-command')).toHaveText(`codex mcp add trina-ax --url ${RESOURCE}`)
  await expect(codex.getByTestId('ai-app-login')).toHaveText('codex mcp login trina-ax')
  await codex.getByTestId('ai-app-done').click()
  await page.getByTestId('ai-app-connect-other').click()
  const other = page.getByRole('dialog', { name: '다른 앱 연결' })
  await expect(other.getByTestId('ai-app-address')).toContainText(RESOURCE)
  await expect(other.getByTestId('ai-app-limit')).toContainText('ChatGPT')
})

test('Copy prompt: Claude Code, Codex and other apps copy a ready prompt with the real command or address; Claude ends with a first ask', async ({ page }) => {
  await reset(page)
  await connector(page)
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write'])
  await signIn(page)
  await page.goto('/settings/ai-apps')
  const copied = () => page.evaluate(() => navigator.clipboard.readText())
  for (const [id, title, holds] of [
    ['claude-code', 'Claude Code 연결', [`claude mcp add --transport http --scope user trina-ax ${RESOURCE}`, '/mcp']],
    ['codex', 'Codex 연결', [`codex mcp add trina-ax --url ${RESOURCE}`, 'codex mcp login trina-ax']],
    ['other', '다른 앱 연결', [RESOURCE, 'Streamable HTTP']],
  ] as const) {
    await page.getByTestId(`ai-app-connect-${id}`).click()
    const dialog = page.getByRole('dialog', { name: title })
    await dialog.getByTestId('ai-app-prompt-copy').click()
    await expect(dialog.getByTestId('ai-app-prompt-copy')).toHaveText('복사했어요')
    const text = await copied()
    for (const h of holds) expect(text).toContain(h)
    await dialog.getByTestId('ai-app-done').click()
  }
  await page.getByTestId('ai-app-connect-claude').click()
  const claude = page.getByRole('dialog', { name: 'Claude 연결' })
  await expect(claude.getByTestId('ai-app-prompt')).toHaveCount(0)
  await claude.getByTestId('ai-app-try-copy').click()
  expect(await copied()).toContain('팀 폴더 목록')
})

test('the dialog says Connected when the app appears, and the list then shows it with Disconnect', async ({ page }) => {
  await reset(page)
  const state = await connector(page)
  await signIn(page)
  await page.goto('/settings/ai-apps')
  await page.getByTestId('ai-app-connect-claude').click()
  const status = page.getByRole('dialog').getByTestId('ai-app-status')
  await expect(status).toHaveAttribute('data-state', 'waiting')
  // the dialog's own app (by its client name, appIdFor)
  state.items = [{ ...app, clientName: 'Claude' }]
  await expect(status).toHaveAttribute('data-state', 'connected', { timeout: 15_000 })
  await expect(status).toContainText('Claude')
  await page.getByTestId('ai-app-done').click()
  const connected = page.getByTestId('connected-apps')
  await expect(connected.getByTestId('connector-item')).toHaveCount(1)
  await expect(connected.getByTestId('connector-item')).toContainText('Claude')
  await expect(connected.getByRole('button', { name: '연결 해제', exact: true })).toBeVisible()
  // closed: no more asking
  const after = state.calls
  await page.waitForTimeout(5000)
  expect(state.calls).toBe(after)
})

test('an owner\'s connection without group management says to connect again once; one with it, or a member\'s, does not', async ({ page }) => {
  await reset(page)
  const state = await connector(page)
  state.items = [{ ...app, scopes: [...app.scopes, 'mcp:rooms'] }, { ...app, id: 'synthetic-grant-2', clientName: 'Synthetic Claude Code', scopes: ['mcp:read', 'mcp:rooms', 'mcp:admin', 'offline_access'] }, { ...app, id: 'synthetic-grant-3', clientName: 'Synthetic Codex' }]
  await signIn(page)
  await page.goto('/settings/ai-apps')
  const rows = page.getByTestId('connected-apps').getByTestId('connector-item')
  await expect(rows).toHaveCount(3)
  await expect(rows.nth(0).getByTestId('connector-reconnect-groups')).toHaveText('부서 관리를 쓰려면 한 번 다시 연결해 주세요.')
  await expect(rows.nth(1).getByTestId('connector-reconnect-groups')).toHaveCount(0)
  // without conversations either: one line for both
  await expect(rows.nth(2).getByTestId('connector-reconnect-groups')).toHaveCount(0)
  await expect(rows.nth(2).getByTestId('connector-reconnect-rooms')).toHaveText('대화와 부서 관리를 쓰려면 다시 연결하세요.')
  await expect(rows.nth(1)).toContainText('부서 관리')
  // a member: never
  await page.context().clearCookies()
  await signIn(page, BOB)
  await page.goto('/settings/ai-apps')
  await expect(page.getByTestId('connected-apps').getByTestId('connector-item')).toHaveCount(3)
  await expect(page.getByTestId('connector-reconnect-groups')).toHaveCount(0)
  await expect(page.getByTestId('connector-reconnect-rooms')).toHaveText('대화를 쓰려면 다시 연결하세요.')
})

test('a connection without conversations says to connect again; one with them does not', async ({ page }) => {
  await reset(page)
  const state = await connector(page)
  state.items = [app, { ...app, id: 'synthetic-grant-2', clientName: 'Synthetic Claude Code', scopes: ['mcp:read', 'mcp:rooms', 'mcp:rooms.write', 'mcp:admin', 'offline_access'] }]
  await signIn(page, BOB)
  await page.goto('/settings/ai-apps')
  const rows = page.getByTestId('connected-apps').getByTestId('connector-item')
  await expect(rows).toHaveCount(2)
  await expect(rows.nth(0).getByTestId('connector-reconnect-rooms')).toHaveText('대화를 쓰려면 다시 연결하세요.')
  await expect(rows.nth(1).getByTestId('connector-reconnect-rooms')).toHaveCount(0)
  await expect(rows.nth(1)).toContainText('대화 읽기 · 대화 쓰기')
})

test('connector off: a member sees one line and no Connect; an owner gets the setup with Copy and the guide', async ({ page }) => {
  await reset(page)
  await connector(page, false)
  await signIn(page, BOB)
  await page.goto('/settings/ai-apps')
  await expect(page.getByTestId('ai-apps-off')).toHaveText('관리자가 아직 켜지 않았어요.')
  await expect(page.getByTestId('ai-apps-setup')).toHaveCount(0)
  await expect(page.getByTestId('ai-app-connect-claude')).toHaveCount(0)
  await expect(page.getByTestId('connector-address')).toHaveCount(0)

  await page.context().clearCookies()
  await signIn(page)
  await page.goto('/settings/ai-apps')
  const setup = page.getByTestId('ai-apps-setup')
  await expect(setup.getByTestId('ai-apps-setup-installer')).toContainText('--public-host HOST --app-connectors')
  await expect(setup.getByTestId('ai-apps-setup-json')).toContainText('"appConnectors": true')
  await expect(setup.getByTestId('ai-apps-setup-env')).toContainText('MYCEL_REMOTE_MCP_ORIGIN=')
  await expect(setup.getByTestId('ai-apps-guide')).toHaveAttribute('href', /mcp-connector\.md$/)
  await expect(page.getByTestId('ai-app-connect-claude')).toHaveCount(0)
})

test('connector off: an old connection keeps Disconnect but no "connect again" line, which cannot work while off (QA TC-2971)', async ({ page }) => {
  await reset(page)
  const state = await connector(page, false)
  state.items = [app]
  await signIn(page, BOB)
  await page.goto('/settings/ai-apps')
  await expect(page.getByTestId('ai-apps-off')).toHaveText('관리자가 아직 켜지 않았어요.')
  const rows = page.getByTestId('connected-apps').getByTestId('connector-item')
  await expect(rows).toHaveCount(1)
  await expect(rows.getByTestId('connector-disconnect')).toBeVisible()
  await expect(page.getByTestId('connector-reconnect-rooms')).toHaveCount(0)
  await expect(page.getByTestId('connector-reconnect-groups')).toHaveCount(0)
  // an owner: no group line either
  await page.context().clearCookies()
  await signIn(page)
  await page.goto('/settings/ai-apps')
  await expect(page.getByTestId('connected-apps').getByTestId('connector-item')).toHaveCount(1)
  await expect(page.getByTestId('connector-reconnect-rooms')).toHaveCount(0)
  await expect(page.getByTestId('connector-reconnect-groups')).toHaveCount(0)
})

test('Claude Code\'s dialog waits for Claude Code: Claude connecting meanwhile gets its own line (QA TC-3032)', async ({ page }) => {
  await reset(page)
  const state = await connector(page)
  await signIn(page)
  await page.goto('/settings/ai-apps')
  await page.getByTestId('ai-app-connect-claude-code').click()
  const dialog = page.getByRole('dialog'), status = dialog.getByTestId('ai-app-status')
  await expect(status).toHaveAttribute('data-state', 'waiting')
  state.items = [{ ...app, id: 'g-claude', clientName: 'Claude' }]
  await expect(dialog.getByTestId('ai-app-other-connected')).toHaveText('Claude 앱이 연결됐어요. Claude Code 연결은 아직 기다리는 중이에요.', { timeout: 15_000 })
  await expect(status).toHaveAttribute('data-state', 'waiting')
  await expect(status).not.toContainText('연결됨')
  state.items = [...state.items, { ...app, id: 'g-code', clientName: 'Claude Code (trina-ax)' }]
  await expect(status).toHaveAttribute('data-state', 'connected', { timeout: 15_000 })
  await expect(status).toContainText('Claude Code (trina-ax)')
  await expect(dialog.getByTestId('ai-app-other-connected')).toHaveCount(0)
})

test('Admin › AI apps: in the Admin menu, the same four apps with Connect when on, the setup when off', async ({ page }) => {
  await reset(page)
  await page.route('**/api/integrations/google-drive', (r) => r.fulfill({ json: { configured: false, status: 'disabled', account: null, scopes: [], expiresAt: null } }))
  let on = true
  await page.route('**/api/connectors/remote', (r) => r.fulfill({ json: { configured: on, resource: on ? RESOURCE : null, items: [] } }))
  await signIn(page)
  await page.goto('/admin')
  await page.getByTestId('admin-menu').getByRole('link', { name: 'Trina AX MCP' }).click()
  await expect(page).toHaveURL(/\/admin\/ai-apps$/)
  await expect(page.getByTestId('admin-ai-apps-header')).toContainText('Trina AX MCP')
  const list = page.getByTestId('admin-ai-app-list')
  await expect(list.locator(':scope > li')).toHaveCount(4)
  await list.getByTestId('ai-app-connect-claude-code').click()
  await expect(page.getByRole('dialog', { name: 'Claude Code 연결' }).getByTestId('ai-app-command')).toContainText(RESOURCE)
  await page.keyboard.press('Escape')
  on = false
  await page.reload()
  await expect(page.getByTestId('admin-ai-apps').getByTestId('ai-apps-setup')).toBeVisible()
  await expect(list.getByTestId('ai-app-connect-claude')).toHaveCount(0)
})

test('phone width: the rows and a dialog fit without sideways scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await reset(page)
  await connector(page)
  await signIn(page)
  await page.goto('/settings/ai-apps')
  await expect(page.getByTestId('ai-app-claude')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  await page.getByTestId('ai-app-connect-claude-code').click()
  await expect(page.getByRole('dialog').getByTestId('ai-app-command')).toBeVisible()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
})

for (const scheme of ['light', 'dark'] as const) {
  test(`AI apps and their dialog have no serious accessibility problems (${scheme})`, async ({ page }) => {
    // reduced motion: axe reads colours right after the dialog opens, before its fade would end (index.css
    // animate-pop-in: 150 ms from opacity 0), which under load read the dialog's text as low contrast
    await page.emulateMedia({ colorScheme: scheme, reducedMotion: 'reduce' })
    await reset(page)
    const state = await connector(page)
    state.items = [app]
    await signIn(page)
    await page.goto('/settings/ai-apps')
    await expect(page.getByTestId('connected-apps')).toBeVisible()
    const audit = async () => {
      const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
      return r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => `${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)
    }
    expect(await audit()).toEqual([])
    await page.getByTestId('ai-app-connect-claude').click()
    await expect(page.getByRole('dialog').getByTestId('ai-app-steps')).toBeVisible()
    expect(await audit()).toEqual([])
  })
}

test('each connection marks its own row: "Claude Code (<server>)" is Claude Code, Codex is Codex, the rest is other', async ({ page }) => {
  await reset(page)
  const state = await connector(page)
  state.items = [{ ...app, clientName: 'Claude Code (trina-ax)' }, { ...app, id: 'synthetic-grant-2', clientName: 'Codex' }, { ...app, id: 'synthetic-grant-3', clientName: 'Cursor' }]
  await signIn(page)
  await page.goto('/settings/ai-apps')
  await expect(page.getByTestId('ai-app-connected-claude-code')).toBeVisible()
  await expect(page.getByTestId('ai-app-connected-codex')).toBeVisible()
  await expect(page.getByTestId('ai-app-connected-claude')).toHaveCount(0)
  await expect(page.getByTestId('ai-app-connected-other')).toContainText('Cursor')
  await expect(page.getByTestId('ai-app-connected-other')).not.toContainText('Codex')
})
