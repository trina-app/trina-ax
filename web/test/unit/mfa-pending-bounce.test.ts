// An owner's or admin's sign-in that still has to enter its code never looks like an expired sign-in
// (docs/AGENTS/plan/20261202-2355-mfa-pending-bounce.md): the live link's refusal asks the server first, a page from an
// older server version loads again, and a request refused with mfa_required reads /api/me so the app shows the step.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { WsClose, type Me } from '@mycel/shared/api'
import { api, API } from '../../src/lib/api'
import { notePageServer, pageReload, reloadForServer, resetPageServerForTests } from '../../src/lib/pageVersion'
import { afterLinkSignedOut, liveRestart, resetLiveRestartForTests } from '../../src/store/live'
import { useSession } from '../../src/store/session'

const me = (o: { version?: string; mfa?: { enrolled: boolean; verified: boolean }; mustChange?: boolean } = {}): Me => ({
  user: { id: 'olga', username: 'olga', name: 'Olga', email: null, role: 'owner', locale: 'ko', localeChoice: null, mustChangePassword: !!o.mustChange, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko' },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'desktop', expiresAt: '2026-12-04T00:00:00.000Z', ...(o.mfa ? { mfa: { ...o.mfa, recoveryLeft: 0 } } : {}) },
  server: { version: o.version ?? '0.34.0', dev: false, deployment: 'self' },
} as unknown as Me)

const realLoad = useSession.getState().load
const realRefresh = useSession.getState().refreshMe
const realReload = pageReload.reload
const realRestart = liveRestart.run
let restarts = 0
const realFetch = globalThis.fetch
let reloads = 0
const kept = new Map<string, string>()
const store = { getItem: (k: string) => kept.get(k) ?? null, setItem: (k: string, v: string) => { kept.set(k, v) } }

/** the server's answer to /api/me when the page asks after the live link refused it */
const serverSays = (next: Me) => useSession.setState({ load: async () => { useSession.setState({ status: { kind: 'signed-in', me: next } }) } })

beforeEach(() => {
  reloads = 0
  restarts = 0
  pageReload.reload = () => { reloads++ }
  liveRestart.run = () => { restarts++ }
  resetLiveRestartForTests()
  resetPageServerForTests()
  kept.clear()
  Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, writable: true, value: store })
})
afterEach(() => {
  useSession.setState({ load: realLoad, refreshMe: realRefresh })
  pageReload.reload = realReload
  liveRestart.run = realRestart
  resetPageServerForTests()
  resetLiveRestartForTests()
  globalThis.fetch = realFetch
})

describe('the live link refused the sign-in', () => {
  test('a sign-in that still needs its code stays signed in (the app shows the code step), never "expired"', async () => {
    notePageServer('0.34.0')
    useSession.setState({ status: { kind: 'signed-in', me: me() } })
    serverSays(me({ mfa: { enrolled: false, verified: false } }))
    await afterLinkSignedOut()
    const st = useSession.getState().status
    expect(st.kind).toBe('signed-in')
    expect(reloads).toBe(0)
  })

  test('a forced password change is a step too, never "expired"', async () => {
    notePageServer('0.34.0')
    useSession.setState({ status: { kind: 'signed-in', me: me() } })
    serverSays(me({ mustChange: true }))
    await afterLinkSignedOut()
    expect(useSession.getState().status.kind).toBe('signed-in')
  })

  test('a page started on an older server loads again (it may not know the new step); a second refusal on that version does not reload again and signs out at 4401', async () => {
    notePageServer('0.33.1')
    useSession.setState({ status: { kind: 'signed-in', me: me({ version: '0.33.1' }) } })
    serverSays(me({ version: '0.34.0' }))
    await afterLinkSignedOut()
    expect(reloads).toBe(1)
    expect(useSession.getState().status.kind).toBe('signed-in')
    await afterLinkSignedOut()
    expect(reloads).toBe(1)
    expect(useSession.getState().status).toEqual({ kind: 'signed-out', reason: 'expired' })
  })

  test('a complete sign-in on the same version is still signed out as "expired" (the link said so)', async () => {
    notePageServer('0.34.0')
    useSession.setState({ status: { kind: 'signed-in', me: me() } })
    serverSays(me({ mfa: { enrolled: true, verified: true } }))
    await afterLinkSignedOut()
    expect(useSession.getState().status).toEqual({ kind: 'signed-out', reason: 'expired' })
  })

  test('4428, then /api/me says complete (the code was entered meanwhile): still signed in, the link opens again, never "expired"', async () => {
    notePageServer('0.34.0')
    useSession.setState({ status: { kind: 'signed-in', me: me({ mfa: { enrolled: true, verified: true } }) } })
    serverSays(me({ mfa: { enrolled: true, verified: true } }))
    await afterLinkSignedOut(WsClose.signInStep)
    expect(useSession.getState().status.kind).toBe('signed-in')
    expect(restarts).toBe(1)
    // a server that keeps refusing: no loop (at most once a minute)
    await afterLinkSignedOut(WsClose.signInStep)
    expect(restarts).toBe(1)
    expect(useSession.getState().status.kind).toBe('signed-in')
  })

  test('/api/me answers 401 after the link closed (a revoked sign-in): signed out, not left signed in', async () => {
    notePageServer('0.34.0')
    useSession.setState({ status: { kind: 'signed-in', me: me() } })
    useSession.setState({ load: async () => { useSession.setState({ status: { kind: 'signed-out' } }) } })
    await afterLinkSignedOut(WsClose.unauthorized)
    expect(useSession.getState().status.kind).toBe('signed-out')
    expect(restarts).toBe(0)
    expect(reloads).toBe(0)
  })

  test('sessionStorage that throws (a locked-down browser): no reload, so never a reload loop', () => {
    Object.defineProperty(globalThis, 'sessionStorage', { configurable: true, get() { throw new Error('SecurityError') } })
    expect(reloadForServer('0.35.0')).toBe(false)
    expect(reloads).toBe(0)
  })

  test('the unsent text is kept before the reload', () => {
    const order: string[] = []
    pageReload.reload = () => { order.push('reload') }
    expect(reloadForServer('0.37.0', () => { order.push('drafts') })).toBe(true)
    expect(order).toEqual(['drafts', 'reload'])
  })

  test('reloadForServer reloads once per version for this tab', () => {
    expect(reloadForServer('0.35.0')).toBe(true)
    expect(reloadForServer('0.35.0')).toBe(false)
    expect(reloadForServer('0.36.0')).toBe(true)
    expect(reloads).toBe(2)
  })
})

describe('a request refused with mfa_required', () => {
  test('reads /api/me again (the app then shows the code step), not only an error', async () => {
    let reads = 0
    useSession.setState({ status: { kind: 'signed-in', me: me() }, refreshMe: async () => { reads++ } })
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'forbidden', message: 'no', params: { reason: 'mfa_required' } } }), { status: 403, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    await api.call(API.listChats, { query: {} }).catch(() => {})
    await new Promise((r) => setTimeout(r, 10))
    expect(reads).toBe(1)
  })

  test('another 403 reads nothing', async () => {
    let reads = 0
    useSession.setState({ status: { kind: 'signed-in', me: me() }, refreshMe: async () => { reads++ } })
    globalThis.fetch = (async () => new Response(JSON.stringify({ error: { code: 'forbidden', message: 'no' } }), { status: 403, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
    await api.call(API.listChats, { query: {} }).catch(() => {})
    await new Promise((r) => setTimeout(r, 10))
    expect(reads).toBe(0)
  })
})
