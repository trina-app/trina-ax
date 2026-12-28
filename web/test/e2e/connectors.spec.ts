import { expect, test } from '@playwright/test'
import { OWNER, reset, signIn } from './helpers'
const id = 'a'.repeat(43)
// what a member sees for an app that asked for read (the 401 header's scope) and refresh: write is theirs to tick
const consent = { id, clientName: 'Synthetic Claude', redirectOrigin: 'https://claude.ai', scopes: ['mcp:read', 'offline_access'], optional: ['mcp:write'], admin: false, resource: 'https://team.example/mcp', expiresAt: '2099-01-01T00:00:00.000Z' }

test('login preserves the pending connector request path and query', async ({ page }) => {
  await reset(page)
  await page.route('**/api/connectors/remote/requests/*', route => route.fulfill({ json: consent }))
  await page.goto('/connectors/authorize?id=' + id)
  await expect(page.getByTestId('login-submit')).toBeVisible()
  expect(new URL(page.url()).searchParams.get('next')).toBe('/connectors/authorize?id=' + id)
  await page.getByTestId('login-username').fill(OWNER.username)
  await page.getByTestId('login-password').fill(OWNER.password)
  await page.getByTestId('login-submit').click()
  await expect(page).toHaveURL(new RegExp('/connectors/authorize\\?id=' + id + '$'))
  await expect(page.getByTestId('connector-consent')).toContainText('Synthetic Claude')
})

test('connector consent requires a decision and sends only the chosen decision before the callback', async ({ page }) => {
  await reset(page)
  let decisions: unknown[] = []
  await page.route('**/api/connectors/remote/requests/*', route => {
    if (route.request().method() === 'POST') { decisions.push(route.request().postDataJSON()); return route.fulfill({ json: { redirectUrl: 'https://claude.ai/api/mcp/auth_callback?code=synthetic-code&state=synthetic-state' } }) }
    return route.fulfill({ json: consent })
  })
  await page.context().route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic callback only</p>' }))
  await signIn(page)
  await page.goto('/connectors/authorize?id=' + id)
  const pane = page.getByTestId('connector-consent')
  await expect(pane).toContainText('Synthetic Claude')
  await expect(pane).toContainText('https://claude.ai')
  expect(decisions).toEqual([])
  // reading (and renewing, asked) is always granted; writing is a box, unticked because the app did not ask for it
  await expect(pane.getByTestId('connector-granted').locator('li')).toHaveCount(2)
  await expect(pane.getByTestId('connector-write-check')).not.toBeChecked()
  await expect(pane.getByTestId('connector-admin')).toHaveCount(0)
  await pane.getByTestId('connector-allow').click()
  await expect(page).toHaveURL('https://claude.ai/api/mcp/auth_callback?code=synthetic-code&state=synthetic-state')
  expect(decisions).toEqual([{ allow: true, write: false }])
})

test('write is a box whatever the app asked; an owner or admin is told the connection also manages groups, with no box', async ({ page }) => {
  await reset(page)
  const decisions: unknown[] = []
  let shown: Record<string, unknown> = {}
  await page.route('**/api/connectors/remote/requests/*', route => {
    if (route.request().method() === 'POST') { decisions.push(route.request().postDataJSON()); return route.fulfill({ json: { redirectUrl: 'https://claude.ai/api/mcp/auth_callback?code=synthetic-code' } }) }
    return route.fulfill({ json: { ...consent, ...shown } })
  })
  await page.context().route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic callback only</p>' }))
  await signIn(page)
  // an owner, for an app that asked for read only: the write box, unticked, and one line about group management
  shown = { scopes: ['mcp:read'], admin: true }
  await page.goto('/connectors/authorize?id=' + id)
  const pane = page.getByTestId('connector-consent')
  await expect(pane.getByTestId('connector-write')).toContainText('파일 쓰기')
  await expect(pane.getByTestId('connector-admin')).toHaveText('팀장·관리자라서 이 연결로 부서도 관리할 수 있어요.')
  await expect(pane.locator('input[type=checkbox]')).toHaveCount(1)
  // reading and renewing: every connection gets a refresh token, asked for offline_access or not (b45a1528a0)
  await expect(pane.getByTestId('connector-granted').locator('li')).toHaveCount(2)
  await expect(pane.getByTestId('connector-write-check')).not.toBeChecked()
  await pane.getByTestId('connector-write-check').check()
  await pane.getByTestId('connector-allow').click()
  await expect(page).toHaveURL('https://claude.ai/api/mcp/auth_callback?code=synthetic-code')
  // an app that asked for write: the box starts ticked; the body never carries group management
  shown = { scopes: ['mcp:read', 'mcp:write'], admin: true }
  await page.goto('/connectors/authorize?id=' + id)
  await expect(pane.getByTestId('connector-write-check')).toBeChecked()
  await pane.getByTestId('connector-allow').click()
  await expect(page).toHaveURL('https://claude.ai/api/mcp/auth_callback?code=synthetic-code')
  expect(decisions).toEqual([{ allow: true, write: true }, { allow: true, write: true }])
})

test('reading conversations starts ticked, writing in them unticked and only with reading; ChatGPT\'s callback is followed', async ({ page }) => {
  await reset(page)
  const decisions: unknown[] = []
  await page.route('**/api/connectors/remote/requests/*', route => {
    if (route.request().method() === 'POST') { decisions.push(route.request().postDataJSON()); return route.fulfill({ json: { redirectUrl: 'https://chatgpt.com/connector_platform_oauth_redirect?code=synthetic-code' } }) }
    return route.fulfill({ json: { ...consent, redirectOrigin: 'https://chatgpt.com', optional: ['mcp:write', 'mcp:rooms', 'mcp:rooms.write'] } })
  })
  await page.context().route('https://chatgpt.com/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic callback only</p>' }))
  await signIn(page)
  await page.goto('/connectors/authorize?id=' + id)
  const pane = page.getByTestId('connector-consent')
  await expect(pane.getByTestId('connector-rooms')).toContainText('대화 읽기')
  await expect(pane.getByTestId('connector-rooms-write')).toContainText('대화 쓰기')
  await expect(pane.getByTestId('connector-rooms-check')).toBeChecked()
  await expect(pane.getByTestId('connector-rooms-write-check')).not.toBeChecked()
  // writing needs reading: unticking reading unticks and locks writing
  await pane.getByTestId('connector-rooms-write-check').check()
  await pane.getByTestId('connector-rooms-check').uncheck()
  await expect(pane.getByTestId('connector-rooms-write-check')).not.toBeChecked()
  await expect(pane.getByTestId('connector-rooms-write-check')).toBeDisabled()
  await pane.getByTestId('connector-rooms-check').check()
  await pane.getByTestId('connector-rooms-write-check').check()
  await pane.getByTestId('connector-allow').click()
  await expect(page).toHaveURL('https://chatgpt.com/connector_platform_oauth_redirect?code=synthetic-code')
  expect(decisions).toEqual([{ allow: true, write: false, rooms: true, roomsWrite: true }])
})

test('connector denial and malformed requests cannot silently authorize', async ({ page }) => {
  await reset(page)
  const decisions: unknown[] = []
  await page.route('**/api/connectors/remote/requests/*', route => {
    if (route.request().method() === 'POST') { decisions.push(route.request().postDataJSON()); return route.fulfill({ json: { redirectUrl: 'https://claude.ai/api/mcp/auth_callback?error=access_denied' } }) }
    return route.fulfill({ json: consent })
  })
  await page.context().route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Denied callback</p>' }))
  await signIn(page)
  await page.goto('/connectors/authorize?id=malformed')
  await expect(page.getByTestId('connector-allow')).toHaveCount(0)
  await page.goto('/connectors/authorize?id=' + id)
  await page.getByTestId('connector-deny').click()
  await expect(page).toHaveURL(/error=access_denied/)
  expect(decisions).toEqual([{ allow: false }])
})

test('an expired request, or one another login session opened, says so in one line and hides the old request (QA TC-2970)', async ({ page }) => {
  await reset(page)
  const EXPIRED = '요청이 만료됐거나 다른 로그인 세션에서 열렸어요. 앱에서 다시 연결해 주세요.'
  const gone = { status: 404, json: { error: { code: 'not_found', message: '찾을 수 없거나 접근 권한이 없어요.', params: { reason: 'request_expired' } } } }
  let mode: 'expired' | 'late' | 'plain' = 'expired'
  await page.route('**/api/connectors/remote/requests/*', route => {
    if (mode === 'plain') return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: '찾을 수 없거나 접근 권한이 없어요.' } } })
    if (mode === 'late' && route.request().method() === 'GET') return route.fulfill({ json: consent })
    return route.fulfill(gone)
  })
  await signIn(page)
  const pane = page.getByTestId('connector-consent')
  // opened by another login session (or expired) when the page loads
  await page.goto('/connectors/authorize?id=' + id)
  await expect(pane).toContainText(EXPIRED)
  await expect(pane).not.toContainText('찾을 수 없거나')
  await expect(pane.getByTestId('connector-allow')).toHaveCount(0)
  // expired while the page was open: after Allow the old request with Allow / Deny goes away
  mode = 'late'
  await page.goto('/connectors/authorize?id=' + 'b'.repeat(43))
  await expect(pane).toContainText('Synthetic Claude')
  await pane.getByTestId('connector-allow').click()
  await expect(pane).toContainText(EXPIRED)
  await expect(pane).not.toContainText('Synthetic Claude')
  await expect(pane.getByTestId('connector-allow')).toHaveCount(0)
  await expect(pane.getByTestId('connector-deny')).toHaveCount(0)
  // a 404 without that reason keeps the server's words
  mode = 'plain'
  await page.goto('/connectors/authorize?id=' + 'c'.repeat(43))
  await expect(pane).toContainText('찾을 수 없거나 접근 권한이 없어요.')
})

test('own connector settings show the address and revoke the selected connection', async ({ page }) => {
  await reset(page)
  let revoked = false
  await page.route('**/api/connectors/remote', route => route.fulfill({ json: { configured: true, resource: consent.resource, items: revoked ? [] : [{ id: 'synthetic-grant', clientName: 'Synthetic Claude', scopes: consent.scopes, createdAt: '2026-01-01T00:00:00.000Z', expiresAt: consent.expiresAt }] } }))
  await page.route('**/api/connectors/remote/synthetic-grant', route => { expect(route.request().method()).toBe('DELETE'); revoked = true; return route.fulfill({ status: 204 }) })
  await signIn(page)
  // the team uses Slack (the mock's /api/slack/me): its line is in Connectors, with the connections (pages/Integrations.tsx)
  await page.goto('/connectors')
  await expect(page.getByTestId('integrations').getByTestId('slack-account')).toContainText('Slack')
  await page.goto('/settings/ai-apps')
  const pane = page.getByTestId('ai-apps')
  await expect(pane).toContainText('https://team.example/mcp')
  await expect(pane.getByTestId('connector-item')).toHaveCount(1)
  await pane.getByRole('button', { name: '연결 해제', exact: true }).click()
  await expect(pane.getByTestId('connector-item')).toHaveCount(0)
  expect(revoked).toBe(true)
})

// QA TC-168: the app shell does not scroll, and with the conversation choices the page is longer than a laptop window
// or a phone; Allow / Deny stay in view and the rest of the page scrolls
for (const size of [{ width: 1280, height: 720 }, { width: 390, height: 844 }]) {
  test(`connector consent at ${size.width}x${size.height}: Allow is in view and the page scrolls to its end`, async ({ page }) => {
    await page.setViewportSize(size)
    const decisions: unknown[] = []
    await page.route('**/api/connectors/remote/requests/*', route => {
      if (route.request().method() === 'POST') { decisions.push(route.request().postDataJSON()); return route.fulfill({ json: { redirectUrl: 'https://claude.ai/api/mcp/auth_callback?code=synthetic-code' } }) }
      return route.fulfill({ json: { ...consent, admin: true, optional: ['mcp:write', 'mcp:rooms', 'mcp:rooms.write'] } })
    })
    await page.context().route('https://claude.ai/**', route => route.fulfill({ contentType: 'text/html', body: '<p>Synthetic callback only</p>' }))
    await signIn(page)
    await page.goto('/connectors/authorize?id=' + id)
    const pane = page.getByTestId('connector-consent'), scroller = page.getByTestId('connector-consent-scroll')
    await expect(pane.getByTestId('connector-rooms-write')).toBeVisible()
    // the page is taller than the window (else this test proves nothing) and its own area scrolls
    const box = await scroller.evaluate(el => ({ scroll: el.scrollHeight, client: el.clientHeight }))
    expect(box.scroll).toBeGreaterThan(box.client)
    // Allow and Deny are inside the window before any scrolling
    await expect(pane.getByTestId('connector-allow')).toBeInViewport({ ratio: 1 })
    await expect(pane.getByTestId('connector-deny')).toBeInViewport({ ratio: 1 })
    await page.screenshot({ path: `test-results/connector-consent-${size.width}x${size.height}.png` })
    // a mouse wheel / finger scroll reaches the last line, and Allow stays in view
    await scroller.hover()
    await page.mouse.wheel(0, 3000)
    await expect.poll(() => scroller.evaluate(el => Math.ceil(el.scrollTop + el.clientHeight) >= el.scrollHeight)).toBe(true)
    await expect(pane.getByTestId('connector-admin')).toBeInViewport()
    await expect(pane.getByTestId('connector-allow')).toBeInViewport({ ratio: 1 })
    // a ticked choice near the bottom is not covered by the button row
    await pane.getByTestId('connector-rooms-write-check').check()
    await pane.getByTestId('connector-allow').click()
    await expect(page).toHaveURL('https://claude.ai/api/mcp/auth_callback?code=synthetic-code')
    expect(decisions).toEqual([{ allow: true, write: false, rooms: true, roomsWrite: true }])
  })
}
