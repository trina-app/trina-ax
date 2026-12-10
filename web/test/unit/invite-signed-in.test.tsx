// An invite link opened while someone is signed in (pages/Auth.tsx InviteWhileSignedIn, QA TC-134 and TC-174): the page
// says who is signed in and offers to sign out to accept the invite, or to keep the account. Before, App.tsx sent the
// link to Home without a word, in a browser and in the phone app (which opens the link's path in its team page).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { InviteWhileSignedIn } from '../../src/pages/Auth'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

const me = {
  user: { id: 'qa-b', username: 'qa-b', name: 'QA B', email: null, role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
} as unknown as Me
const realFetch = globalThis.fetch
const before = useLocaleStore.getState().locale
const status = useSession.getState().status
const calls: string[] = []
let inviteRole: 'member' | 'guest' = 'member'
/** the invite's answer: a good link, a used one, or no such link (404 with the server's own answer) */
let inviteState: 'ok' | 'used' | 'missing' = 'ok'
let at = ''
let locationBefore: PropertyDescriptor | undefined
function Where() { at = useLocation().pathname; return null }
beforeAll(() => {
  installDom()
  locationBefore = Object.getOwnPropertyDescriptor(globalThis, 'location')
  Object.defineProperty(globalThis, 'location', { configurable: true, writable: true, value: { origin: 'http://team.localhost', href: 'http://team.localhost/invite/tok123', pathname: '/invite/tok123', search: '', hash: '' } })
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(`${init?.method ?? 'GET'} ${String(input).split('?')[0]}`)
    if (String(input).includes('/api/invites/')) {
      if (inviteState === 'missing') return Response.json({ error: { code: 'not_found', message: 'Not found' } }, { status: 404 })
      return Response.json({ teamName: 'Acme', role: inviteRole, expiresAt: '2026-12-04T00:00:00.000Z', valid: inviteState === 'ok', ...(inviteState === 'used' ? { reason: 'used' } : {}) })
    }
    return new Response(null, { status: 204 })
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  if (locationBefore) Object.defineProperty(globalThis, 'location', locationBefore)
  else delete (globalThis as { location?: unknown }).location
  removeDom()
  useLocaleStore.setState({ locale: before })
  useSession.setState({ status })
})
const page = () => (
  <MemoryRouter initialEntries={['/invite/tok123']}>
    <Where />
    <Routes>
      <Route path="/invite/:token" element={<InviteWhileSignedIn />} />
      <Route path="/" element={<p data-testid="home">home</p>} />
    </Routes>
  </MemoryRouter>
)

test('says who is signed in; "Sign out and accept" ends the session and stays on the invite address', async () => {
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
  const m = await mount(page())
  try {
    await m.until(() => m.find('invite-signed-in'), 'the page')
    await m.until(() => document.body.textContent?.includes('You are signed in as QA B') || null, 'who is signed in')
    expect(document.body.textContent).toContain('This invite is for someone who joins the team')
    expect(m.find('home')).toBeNull()
    await m.click('invite-sign-out')
    await m.until(() => useSession.getState().status.kind === 'signed-out' || null, 'signed out')
    expect(calls).toContain('POST /api/auth/logout')
    expect(at).toBe('/invite/tok123')
  } finally { await m.unmount() }
})

test('"Keep using this account" goes Home and signs nobody out', async () => {
  calls.length = 0
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
  const m = await mount(page())
  try {
    await m.until(() => m.find('invite-keep'), 'the page')
    await m.click('invite-keep')
    await m.until(() => m.find('home'), 'home')
    expect(calls).not.toContain('POST /api/auth/logout')
    expect(useSession.getState().status.kind).toBe('signed-in')
  } finally { await m.unmount() }
})

test('a guest link says it is for a guest from outside the team, not for someone who joins the team (QA TC-2224)', async () => {
  inviteRole = 'guest'
  // the first test's sign-out puts the language back to the default (Korean on CI): this test reads English words
  useLocaleStore.setState({ locale: 'en' })
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
  // the first test's sign-out picks the stored language, which another test file may have left (CI showed Korean), and
  // switches once that file loads: setLocale makes English the latest choice, so that late switch does not happen
  useLocaleStore.getState().setLocale('en')
  const m = await mount(page())
  try {
    await m.until(() => document.body.textContent?.includes('a guest from outside the team') || null, 'the guest sentence')
    expect(document.body.textContent).not.toContain('someone who joins the team')
    expect(m.find('invite-sign-out')).not.toBeNull()
  } finally { inviteRole = 'member'; await m.unmount() }
})

// audit 2026-12-02 #48: a link that no longer works said "sign out to accept it", and only after signing out "expired"
for (const state of ['used', 'missing'] as const) {
  test(`a ${state === 'used' ? 'used' : 'made-up'} link says why at once, with Home and no sign-out offer`, async () => {
    inviteState = state
    calls.length = 0
    useLocaleStore.getState().setLocale('en')
    useSession.setState({ status: { kind: 'signed-in', me } } as never)
    const m = await mount(page())
    try {
      await m.until(() => m.find('invite-invalid'), 'the reason')
      expect(document.body.textContent).toContain(state === 'used' ? 'This invite link was already used' : 'This invite link has expired or was already used')
      expect(m.find('invite-sign-out')).toBeNull()
      expect(document.body.textContent).not.toContain('sign out first')
      await m.click('invite-home')
      await m.until(() => m.find('home'), 'home')
      expect(calls).not.toContain('POST /api/auth/logout')
      expect(useSession.getState().status.kind).toBe('signed-in')
    } finally { inviteState = 'ok'; await m.unmount() }
  })
}
