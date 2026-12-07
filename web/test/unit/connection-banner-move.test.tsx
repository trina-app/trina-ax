// The connection banner says why the connection dropped when we know (components/ConnectionBanner.tsx):
// - the hosting service is moving the server to a bigger one (lib/serverMove.ts, known from GET /api/managed/notices
//   before the move stops the server): "서버를 더 큰 곳으로 옮기는 중이에요. 잠시 뒤 자동으로 다시 연결돼요.", also in a
//   place that could not be read (components/LoadError.tsx);
// - the server or the relay answered "updating": the updating line;
// - not known: "check your internet connection"; "tell the team owner" only to someone who is not the owner;
// - a move that failed or is long past its time is no longer a reason.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { ReactNode } from 'react'
import type { Me } from '@mycel/shared/api'
import { translate, useLocaleStore, type MessageKey } from '../../src/i18n'
import { ConnectionBanner } from '../../src/components/ConnectionBanner'
import { LoadError } from '../../src/components/LoadError'
import { noteServerMove } from '../../src/lib/serverMove'
import { useServerUpdating } from '../../src/lib/serverUpdating'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom } from './dom-host'

const ko = (k: MessageKey) => translate('ko', k)
const meAs = (role: 'owner' | 'admin' | 'member') => ({
  user: { id: 'mia', username: 'mia', name: 'Mia', email: null, role, locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', projectCreators: 'members' }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
}) as unknown as Me
const iso = (min: number) => new Date(Date.now() + min * 60_000).toISOString()
const before = { locale: useLocaleStore.getState().locale, status: useSession.getState().status }
const realFetch = globalThis.fetch
/** rendered in the fake DOM (the stores' live state; the banner's /api/health read answers nothing here) */
async function render(ui: ReactNode): Promise<string> {
  const m = await mount(ui)
  try { return m.container.innerHTML } finally { await m.unmount() }
}
const html = () => render(<ConnectionBanner />)
const as = (role: 'owner' | 'admin' | 'member') => useSession.setState({ status: { kind: 'signed-in', me: meAs(role) } } as never)

beforeAll(() => {
  installDom()
  globalThis.fetch = (async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
  useLocaleStore.setState({ locale: 'ko' })
})
afterAll(() => {
  removeDom()
  globalThis.fetch = realFetch
  useLocaleStore.setState({ locale: before.locale })
  useSession.setState({ status: before.status })
  useUi.getState().setConn('idle' as never)
  noteServerMove(null)
  useServerUpdating.setState({ updating: false })
})
beforeEach(() => {
  noteServerMove(null)
  useServerUpdating.setState({ updating: false })
  as('member')
})

test('while the server moves (waiting or moving): the move, both while reconnecting and offline, for every role', async () => {
  for (const state of ['waiting', 'moving'] as const) {
    noteServerMove({ state, since: iso(-3), expectedBy: iso(10) })
    for (const conn of ['reconnecting', 'offline'] as const) {
      useUi.getState().setConn(conn)
      for (const role of ['owner', 'admin', 'member'] as const) {
        as(role)
        const out = (await html())
        expect(out).toContain(ko('conn.moving'))
        expect(out).toContain('data-reason="moving"')
        expect(out).not.toContain('인터넷')
      }
    }
  }
  expect(ko('conn.moving')).toBe('서버를 더 큰 곳으로 옮기는 중이에요. 잠시 뒤 자동으로 다시 연결돼요.')
})

test('a move that failed, or is long past its time, is no reason any more', async () => {
  useUi.getState().setConn('offline')
  noteServerMove({ state: 'failed', since: iso(-30), expectedBy: iso(-10) })
  expect((await html())).toContain(ko('conn.offline'))
  noteServerMove({ state: 'moving', since: iso(-400), expectedBy: iso(-300) })
  expect((await html())).toContain(ko('conn.offline'))
})

test('the server or the relay said "updating": the updating line', async () => {
  useUi.getState().setConn('offline')
  useServerUpdating.setState({ updating: true })
  expect((await html())).toContain(ko('conn.updatingLine'))
  expect((await html())).toContain('data-reason="updating"')
})

test('not known: the connection; "tell the team owner" never to the owner', async () => {
  useUi.getState().setConn('offline')
  as('member')
  expect((await html())).toContain(ko('conn.offline'))
  as('owner')
  expect((await html())).toContain(ko('conn.offlineOwner'))
  expect((await html())).not.toContain('팀장')
  for (const l of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
    expect(translate(l, 'conn.offlineOwner')).not.toBe(translate(l, 'conn.offline'))
    expect(translate(l, 'conn.moving')).toBeTruthy()
    expect(translate(l, 'conn.updatingLine')).toBeTruthy()
  }
  expect(translate('en', 'conn.offlineOwner')).not.toMatch(/owner/)
  useUi.getState().setConn('reconnecting')
  expect((await html())).toContain(ko('conn.reconnecting'))
  useUi.getState().setConn('open' as never)
  expect((await html())).toBe('')
})

test('a place that could not be read during the move says the move too', async () => {
  useUi.getState().setConn('open' as never)
  noteServerMove({ state: 'moving', since: iso(-3), expectedBy: iso(10) })
  const out = await render(<LoadError error={new TypeError('Failed to fetch')} onRetry={() => {}} what="x" />)
  expect(out).toContain(ko('conn.moving'))
})
