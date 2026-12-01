// Settings › Profile: a changed e-mail (a sign-in name) asks for the password again before anything is saved
// (server/src/routes/auth.ts updateMe). A wrong password stays in the dialog with its words; the right one saves the
// e-mail with the password in the request; a name change alone saves without asking.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import SettingsPane from '../../src/pages/Settings'
import { DialogHost } from '../../src/components/ui'
import { FakeElement, installDom, mount, removeDom } from './dom-host'

const PW = 'river stone lamp 7'
const me = (email: string | null, name = 'Mina'): Me =>
  ({
    user: { id: 'mina', username: 'mina', name, email, role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, hasPassword: true, prefs: {} },
    groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
    server: { version: '0', dev: false, deployment: 'hosted' },
  }) as unknown as Me
const json = (body: unknown, code = 200) => new Response(JSON.stringify(body), { status: code, headers: { 'content-type': 'application/json' } })

let current = me('mina@acme.example')
const sent: { method: string; path: string; body: Record<string, unknown> | null }[] = []
const realFetch = globalThis.fetch
const localeBefore = useLocaleStore.getState().locale
const statusBefore = useSession.getState().status
beforeAll(() => {
  installDom()
  // the dialog selects the refused password for another try
  ;(FakeElement.prototype as unknown as { select?: () => void }).select ??= () => {}
  useLocaleStore.setState({ locale: 'en' })
  ;(globalThis as Record<string, unknown>).matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const path = String(input).split('?')[0]!.replace(/^https?:\/\/[^/]+/, '')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) as Record<string, unknown> : null
    sent.push({ method, path, body })
    if (method === 'PATCH' && path === '/api/me') {
      if (body?.email !== undefined && body.email !== current.user.email) {
        if (body.password === undefined) return json({ error: { code: 'validation', message: 'Invalid request', fields: { 'body.password': 'required' } } }, 400)
        if (body.password !== PW) return json({ error: { code: 'forbidden', message: 'Wrong password.', fields: { 'body.password': 'wrong password' } } }, 403)
      }
      current = me((body?.email as string | null | undefined) ?? current.user.email, current.user.name)
      return json(current)
    }
    if (method === 'PATCH' && path === '/api/me/profile') { current = me(current.user.email, String(body?.name)); return json({ ok: true }) }
    if (path === '/api/me') return json(current)
    if (path === '/api/me/deletion-request') return json({ state: 'none' })
    return json({ error: { code: 'not_found', message: `no route ${method} ${path}` } }, 404)
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: statusBefore })
})
beforeEach(() => {
  sent.length = 0
  current = me('mina@acme.example')
  useSession.setState({ status: { kind: 'signed-in', me: current } } as never)
})

const page = () => mount(<MemoryRouter><SettingsPane tab="profile" /><DialogHost /></MemoryRouter>)
const patches = () => sent.filter((s) => s.method === 'PATCH' && s.path === '/api/me')

test('a new e-mail asks for the password first; a wrong one stays in the dialog; the right one saves it', async () => {
  const m = await page()
  try {
    await m.until(() => m.find('profile-email'), 'the profile')
    await m.type('profile-email', 'mina.new@acme.example')
    await m.click('profile-save')
    await m.until(() => m.find('reauth-password'), 'the password dialog')
    // nothing sent before the password
    expect(patches()).toEqual([])
    await m.type('reauth-password', 'wrong one 1')
    await m.click('reauth-confirm')
    await m.until(() => m.html().includes('Wrong password.'), 'the refusal in the dialog')
    expect(m.find('reauth-password')).not.toBeNull()
    expect(current.user.email).toBe('mina@acme.example')
    await m.type('reauth-password', PW)
    await m.click('reauth-confirm')
    await m.until(() => !m.find('reauth-password'), 'the dialog closed')
    expect(current.user.email).toBe('mina.new@acme.example')
    expect(patches().at(-1)!.body).toEqual({ email: 'mina.new@acme.example', password: PW })
  } finally {
    await m.unmount()
  }
})

test('a name change alone saves without asking for the password', async () => {
  const m = await page()
  try {
    await m.until(() => m.find('profile-name'), 'the profile')
    await m.type('profile-name', 'Mina K')
    await m.click('profile-save')
    await m.until(() => current.user.name === 'Mina K', 'the name saved')
    expect(m.find('reauth-password')).toBeNull()
    expect(patches()).toEqual([])
  } finally {
    await m.unmount()
  }
})
