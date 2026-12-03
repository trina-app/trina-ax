// The live link of an owner's or admin's window when the server closes it with 4428 (a sign-in with its code left,
// docs/AGENTS/plan/20261202-2355-mfa-pending-bounce.md), through the real session lifecycle (App.tsx) and /api/me: the
// window shows the code step and its link opens again once the code is entered; a sign-in the server ended signs out.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { WsClose, type Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { mfaPending, useSessionLifecycle } from '../../src/App'
import { pageReload, resetPageServerForTests } from '../../src/lib/pageVersion'
import { resetLiveRestartForTests, stopLive } from '../../src/store/live'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const olga = (verified: boolean): Me => ({
  user: { id: 'olga', username: 'olga', name: 'Olga', email: null, role: 'owner', locale: 'en', localeChoice: 'en', mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en' },
  session: { id: '01900000-0000-7000-8000-0000000000a2', client: 'desktop', expiresAt: '2026-12-04T00:00:00.000Z', mfa: { enrolled: true, verified, recoveryLeft: 10 } },
  server: { version: '0', dev: true },
}) as unknown as Me

/** the sockets the app opened, in order */
class FakeSocket {
  static made: FakeSocket[] = []
  readyState = 0
  closed = false
  onopen: (() => void) | null = null
  onmessage: ((e: { data: string }) => void) | null = null
  onclose: ((e: { code: number; reason: string }) => void) | null = null
  onerror: (() => void) | null = null
  constructor(public url: string) { FakeSocket.made.push(this) }
  send() {}
  close() { this.closed = true; this.readyState = 3 }
  addEventListener() {}
  removeEventListener() {}
  /** the server closes it */
  drop(code: number) { this.readyState = 3; this.onclose?.({ code, reason: '' }) }
}

let routes: Record<string, () => Response> = {}
const realFetch = globalThis.fetch
const g = globalThis as Record<string, unknown>
const realSocket = g.WebSocket
const localeBefore = useLocaleStore.getState().locale
const realReload = pageReload.reload
/** page loads the app asked for: none here (one server version throughout) */
let reloads = 0
beforeAll(() => {
  installDom()
  const root = document.documentElement as unknown as Record<string, unknown>
  root.classList ??= { toggle() {}, add() {}, remove() {}, contains: () => false }
  useLocaleStore.setState({ locale: 'en' })
  g.WebSocket = FakeSocket
  g.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  g.location = { protocol: 'http:', host: 'acme.test', hostname: 'acme.test', origin: 'http://acme.test', pathname: '/', search: '', hash: '', href: 'http://acme.test/' }
  pageReload.reload = () => { reloads++ }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    return routes[key]?.() ?? json(404, { error: { code: 'not_found', message: `no route ${key}` } })
  }) as unknown as typeof fetch
})
afterAll(() => {
  stopLive()
  pageReload.reload = realReload
  globalThis.fetch = realFetch
  g.WebSocket = realSocket
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: { kind: 'loading' } })
})
beforeEach(() => {
  stopLive()
  resetLiveRestartForTests()
  // the page starts here (lib/pageVersion.ts): whatever version an earlier test signed in on is not this page's
  resetPageServerForTests()
  reloads = 0
  FakeSocket.made = []
  routes = {}
})
afterEach(() => { expect(reloads).toBe(0) })

function Session() { useSessionLifecycle(); return null }

describe('4428 on an open window', () => {
  test('/api/me says the code is left: the code step (no "expired"), and the link opens again after the code', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: olga(true) } })
    const m = await mount(<Session />)
    await m.until(() => FakeSocket.made.length === 1, 'the live connection', 2000)
    routes = { 'GET /api/me': () => json(200, olga(false)) }
    FakeSocket.made[0]!.drop(WsClose.signInStep)
    await m.until(() => { const s = useSession.getState().status; return s.kind === 'signed-in' && mfaPending(s.me) }, 'the code step', 2000)
    await m.settle(50)
    // no link while the code is left (the server refuses it anyway)
    expect(FakeSocket.made.length).toBe(1)
    // the code entered (MfaGate reads /api/me again): the link opens again
    useSession.setState({ status: { kind: 'signed-in', me: olga(true) } })
    await m.until(() => FakeSocket.made.length === 2, 'the live connection again', 2000)
    expect(FakeSocket.made[1]!.closed).toBe(false)
    expect(useSession.getState().status.kind).toBe('signed-in')
    await m.unmount()
  })

  test('4428, then /api/me says complete: still signed in, the link opens again', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: olga(true) } })
    const m = await mount(<Session />)
    await m.until(() => FakeSocket.made.length === 1, 'the live connection', 2000)
    routes = { 'GET /api/me': () => json(200, olga(true)) }
    FakeSocket.made[0]!.drop(WsClose.signInStep)
    await m.until(() => FakeSocket.made.length === 2, 'the live connection again', 2000)
    expect(useSession.getState().status.kind).toBe('signed-in')
    await m.unmount()
  })

  test('4401, then /api/me answers 401 (the sign-in was revoked): signed out', async () => {
    useSession.setState({ status: { kind: 'signed-in', me: olga(true) } })
    const m = await mount(<Session />)
    await m.until(() => FakeSocket.made.length === 1, 'the live connection', 2000)
    routes = {
      'GET /api/me': () => json(401, { error: { code: 'unauthorized', message: 'Sign in' } }),
      'GET /api/setup': () => json(200, { needed: false }),
    }
    FakeSocket.made[0]!.drop(WsClose.unauthorized)
    await m.until(() => useSession.getState().status.kind === 'signed-out', 'the sign-in page', 2000)
    expect(FakeSocket.made.length).toBe(1)
    await m.unmount()
  })
})
