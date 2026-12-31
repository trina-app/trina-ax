// "Sign in" on the first screen (docs/decisions/20261231-app-sign-in.md) in the built app: the team its installer was
// downloaded for is under the row, the system browser opens (the test plays it), the browser's answer comes back on
// 127.0.0.1, and an address the hosted service does not run is asked about before any sign-in page opens. The way in
// itself on the team's side is tests/unit/a-app-signin.test.ts and web/test/e2e/connect-app.spec.ts.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { get } from 'node:http'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication } from '@playwright/test'
import { close, launch, newUserData, stopLeftoverApps, view, welcome } from './helpers'
import { startFakeConsole, type FakeConsole } from './fake-console'

stopLeftoverApps()

let fake: FakeConsole
/** two teams on this computer, over https as real ones are (a throw-away certificate the app is told to accept) */
const HOSTED = 'acme.trina.app', OUTSIDE = 'ax.example.com'
const CODE = 'Q29kZUNvZGVDb2RlQ29kZUNvZGVDb2RlQ29kZUNvZGU'
let team: Server, rules = ''
test.beforeAll(async () => {
  fake = await startFakeConsole()
  const dir = mkdtempSync(join(tmpdir(), 'team-signin-')), key = join(dir, 'k.pem'), crt = join(dir, 'c.pem')
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=team.test', '-keyout', key, '-out', crt], { stdio: 'ignore' })
  team = createServer({ key: readFileSync(key), cert: readFileSync(crt) }, (q, r) => {
    if (q.url === '/api/health') { r.setHeader('content-type', 'application/json'); return r.end(JSON.stringify({ ok: true, version: '0.0.0-test', schema: { applied: 2, readerLevel: 1 }, uptimeSec: 1, time: new Date().toISOString(), appConnect: true })) }
    r.setHeader('content-type', 'text/html')
    r.end('<!doctype html><p>team page</p>')
  })
  await new Promise<void>((r) => team.listen(0, '127.0.0.1', r))
  const { port } = team.address() as AddressInfo
  rules = [HOSTED, OUTSIDE].map((h) => `MAP ${h}:443 127.0.0.1:${port}`).join(', ')
})
test.afterAll(async () => { team?.closeAllConnections(); team?.close(); await fake?.close() })
test.beforeEach(() => fake.reset())

async function start(userData = newUserData('en')) {
  const app = await launch(userData, { MYCEL_CONSOLE_ORIGIN: fake.origin, MYCEL_DESKTOP_TEST_PUBLIC_HOSTS: '', MYCEL_DESKTOP_TEST_PRIVATE_HOSTS: '', MYCEL_DESKTOP_TEST_DNS_HOSTS: '' }, ['--use-mock-keychain', '--ignore-certificate-errors', `--host-resolver-rules=${rules}`])
  await app.evaluate(({ shell }) => {
    ;(globalThis as any).__opened = []
    shell.openExternal = async (u: string) => void (globalThis as any).__opened.push(u)
  })
  return { app, w: await welcome(app) }
}
const opened = (app: ElectronApplication): Promise<string[]> => app.evaluate(() => (globalThis as any).__opened as string[])

/** the browser's way back: to the port in the address the app opened, with its state unless the test gives another (not
 * fetch, which says it is a script: the app answers page loads only) */
const back = (u: URL, q: Record<string, string>) => new Promise<{ status: number; body: string; location?: string }>((resolve, reject) => {
  get(`http://127.0.0.1:${u.searchParams.get('port')}/app-callback?${new URLSearchParams({ state: u.searchParams.get('state')!, ...q })}`, { agent: false }, (r) => {
    let body = ''
    r.on('data', (d) => (body += d))
    r.on('end', () => resolve({ status: r.statusCode!, body, location: r.headers.location }))
  }).on('error', reject)
})
/** the app's own window is on the team with the code and the secret behind the challenge the browser saw */
async function inTeam(app: ElectronApplication, host: string, connect: URL) {
  const page = await view(app, (x) => x.startsWith(`https://${host}/app-signin#`))
  const m = /#c=([\w-]{43})&v=([\w-]{43})$/.exec(page.url())!
  expect(m[1]).toBe(CODE)
  expect(createHash('sha256').update(m[2]!).digest('base64url')).toBe(connect.searchParams.get('challenge'))
}

test('the team this app was downloaded for is under Sign in', async () => {
  const userData = newUserData('en')
  writeFileSync(join(userData, 'installer-team.json'), JSON.stringify({ team: 'acme.trina.app' }))
  const { app, w } = await start(userData)
  try {
    await expect(w.getByTestId('sign-in')).toContainText('Your team: acme.trina.app')
    await expect(w.getByTestId('sign-in')).toBeFocused()
  } finally {
    await close(app)
  }
})

test('no team known: the browser says which; another address is asked about first; after yes the app is in with its own secret', async () => {
  const { app, w } = await start()
  try {
    await expect(w.getByTestId('sign-in')).toContainText('Opens your browser')
    await w.getByTestId('sign-in').click()
    await expect(w.getByTestId('sign-in')).toContainText('Continue in your browser')
    await expect.poll(async () => (await opened(app)).length).toBe(1)
    const u = new URL((await opened(app))[0]!)
    expect(u.pathname).toBe('/connect')
    expect([...u.searchParams.keys()].sort()).toEqual(['lang', 'port', 'state'])
    // another page's guess uses nothing up
    expect((await back(u, { state: 'x'.repeat(43), team: OUTSIDE })).status).toBe(404)
    const tab = back(u, { team: OUTSIDE })
    await expect(w.getByTestId('outside-connect')).toBeVisible()
    await expect(w.locator('body')).toContainText(OUTSIDE)
    // the tab that waited is told to go back to the app, not sent to that address
    expect((await tab).body).toContain('Go back to the app')
    expect((await opened(app)).length).toBe(1)
    await w.getByTestId('outside-connect').click()
    await expect.poll(async () => (await opened(app)).length).toBe(2)
    const c = new URL((await opened(app))[1]!)
    expect(c.origin + c.pathname).toBe(`https://${OUTSIDE}/connect-app`)
    expect((await back(c, { code: CODE, team: c.host })).status).toBe(200)
    await inTeam(app, OUTSIDE, c)
  } finally {
    await close(app)
  }
})

test('no team known, one the hosted service runs: the same tab goes on to it, no question', async () => {
  const { app, w } = await start()
  try {
    await w.getByTestId('sign-in').click()
    await expect.poll(async () => (await opened(app)).length).toBe(1)
    const u = new URL((await opened(app))[0]!)
    const r = await back(u, { team: HOSTED })
    expect(r.status).toBe(302)
    const c = new URL(r.location!)
    expect(c.origin + c.pathname).toBe(`https://${HOSTED}/connect-app`)
    expect((await back(c, { code: CODE, team: c.host })).status).toBe(200)
    await inTeam(app, HOSTED, c)
    expect((await opened(app)).length).toBe(1)
  } finally {
    await close(app)
  }
})

test('pressed again it starts over: a new state, the first one is refused', async () => {
  const { app, w } = await start()
  try {
    await w.getByTestId('sign-in').click()
    await expect.poll(async () => (await opened(app)).length).toBe(1)
    await w.getByTestId('sign-in').click()
    await expect.poll(async () => (await opened(app)).length).toBe(2)
    const [a, b] = (await opened(app)).map((x) => new URL(x).searchParams)
    expect(a!.get('state')).not.toBe(b!.get('state'))
    expect((await back(new URL((await opened(app))[1]!), { state: a!.get('state')!, team: OUTSIDE })).status).toBe(404)
    await expect(w.getByTestId('sign-in')).toContainText('Continue in your browser')
  } finally {
    await close(app)
  }
})
