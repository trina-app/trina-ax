// /connect-app (pages/ConnectApp.tsx; docs/decisions/20261231-app-sign-in.md): the page the desktop app's "Sign in" opens in
// the person's own browser. Signed out: the sign-in first, then this page; one press sends a code, bound to the app, to
// 127.0.0.1 (this test listens there as the app); the app's own page spends it and goes straight in. Screenshots at 1440
// and 390 when CONNECT_APP_SHOTS names a folder.
import { createHash, randomBytes } from 'node:crypto'
import { createServer, type Server } from 'node:http'
import type { AddressInfo } from 'node:net'
import { expect, test, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'

const dir = process.env.CONNECT_APP_SHOTS
const b64 = () => randomBytes(32).toString('base64url')
let server: Server, port = 0
const got: URL[] = []
test.beforeAll(async () => {
  server = createServer((q, r) => { got.push(new URL(q.url!, 'http://127.0.0.1')); r.setHeader('content-type', 'text/html'); r.end('back in the app') })
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r))
  port = (server.address() as AddressInfo).port
})
test.afterAll(() => { server.closeAllConnections(); server.close() })
test.beforeEach(() => { got.length = 0 })
const ask = () => {
  const verifier = b64(), state = b64()
  return { verifier, state, path: `/connect-app?${new URLSearchParams({ state, port: String(port), challenge: createHash('sha256').update(verifier).digest('base64url') })}` }
}
const shot = async (page: Page, name: string) => { if (dir) await page.screenshot({ path: `${dir}/${name}.png`, fullPage: true }) }

for (const width of [1440, 390]) test(`signed in: who and which team, one press, the code goes to the app only · ${width}`, async ({ page, browser }) => {
  await page.setViewportSize({ width, height: 844 })
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const a = ask()
  await page.goto(a.path)
  await expect(page.getByTestId('connect-app-who')).toContainText('@olga')
  await expect(page.getByTestId('connect-app-who')).toContainText(new URL(page.url()).host)
  await shot(page, `${width}-connect-app`)
  expect(got.length).toBe(0)
  const host = new URL(page.url()).host
  await page.getByTestId('connect-app-continue').click()
  await expect(page.locator('body')).toContainText('back in the app')
  const back = got.find((u) => u.pathname === '/app-callback')!
  expect([...back.searchParams.keys()].sort()).toEqual(['code', 'state', 'team'])
  expect(back.searchParams.get('team')).toBe(host)
  expect(back.searchParams.get('state')).toBe(a.state)
  const code = back.searchParams.get('code')!
  // another program that saw the code cannot use it, and the code is then dead for everyone
  const origin = new URL(page.url()).protocol === 'http:' ? test.info().project.use.baseURL! : ''
  const thief = await (await browser.newContext()).request.post(`${origin}/api/auth/app-signin/redeem`, { headers: { 'x-mycel-csrf': '1' }, data: { code, client: 'desktop', tokenMode: 'cookie' } })
  expect(thief.status()).toBe(410)
})

test('signed out: the sign-in page first, then back here', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  const a = ask()
  await page.goto(a.path)
  await expect(page).toHaveURL(/\/login\?next=/)
  await page.getByTestId('login-username').waitFor()
  expect(new URL(page.url()).searchParams.get('next')).toBe(a.path)
})

test('a broken address asks nothing and opens Home', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const { path } = ask()
  for (const bad of [path.replace(/port=\d+/, 'port=80'), `${path}&host=evil.example`, '/connect-app']) {
    await page.goto(bad)
    await expect(page.getByTestId('connect-app-who')).toHaveCount(0)
    await expect(page).not.toHaveURL(/connect-app/)
  }
})

test('in the app: its own code and secret go straight in, without another question', async ({ page, browser }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const a = ask()
  await page.goto(a.path)
  const origin = new URL(page.url()).origin
  await page.getByTestId('connect-app-continue').click()
  await expect.poll(() => got.length).toBeGreaterThan(0)
  const code = got.find((u) => u.pathname === '/app-callback')!.searchParams.get('code')!
  const app = await (await browser.newContext({ locale: 'en-US' })).newPage()
  await app.addInitScript(() => {
    const noop = () => {}
    ;(window as unknown as { mycelDesktop: unknown }).mycelDesktop = {
      bridgeVersion: 1, appVersion: '0.5.10', platform: 'darwin', locale: 'en',
      browser: { run: async (c: { callId: string }) => ({ callId: c.callId, ok: false, content: [], error: 'no pane' }), cancel: noop },
      pane: { open: noop, close: noop, toggle: noop, getState: async () => ({ open: false, tabs: [], driving: false }), onState: () => noop },
      connection: { get: async () => ({ route: 'remote', origin: location.origin, teamAddress: 'https://acme.trina.app', fingerprintMismatch: false }), onChange: () => noop },
      notify: noop, openTeams: noop, hostLine: noop,
    }
  })
  await app.goto(`${origin}/app-signin#c=${code}&v=${a.verifier}`)
  await expect(app).not.toHaveURL(/app-signin/)
  await expect(app.getByTestId('app-signin-continue')).toHaveCount(0)
  expect(await app.evaluate(() => fetch('/api/me').then((r) => r.json()).then((m) => m.user.username))).toBe('olga')
})
