// The consent page's "Ask the team's AI" box (pages/ConnectorConsent.tsx, scope mcp:agent): offered only while the
// team's switch is on (the server lists it in `optional`), unticked at first, `agent` sent as ticked. Not offered: no
// box and no `agent` field.
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me, RemoteConsentInfo } from '@mycel/shared/api'
import ConnectorConsent from '../../src/pages/ConnectorConsent'
import { translate, useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

setDefaultTimeout(30_000)
const en = (k: Parameters<typeof translate>[1]) => translate('en', k, {})
const ID = 'b'.repeat(43)
const me = {
  user: { id: 'mia', username: 'mia', name: 'Mia', email: null, role: 'member', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'self' },
} as unknown as Me
const consent = (o: Partial<RemoteConsentInfo> = {}): RemoteConsentInfo => ({
  id: ID, clientName: 'Claude', redirectOrigin: 'http://127.0.0.1:5555', scopes: ['mcp:read'], optional: ['mcp:write', 'mcp:agent'],
  admin: false, resource: 'https://acme.example.com/mcp', expiresAt: '2099-01-01T00:00:00.000Z', ...o,
})

let answer = consent()
const calls: { method: string; body: Record<string, unknown> | null }[] = []
const assigned: string[] = []
const realFetch = globalThis.fetch, status = useSession.getState().status
let hadLocation = false
beforeAll(() => {
  installDom()
  hadLocation = 'location' in globalThis
  if (!hadLocation) Object.assign(globalThis, { location: { origin: 'https://acme.example.com', assign: (u: string) => { assigned.push(u) } } })
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET'
    calls.push({ method, body: init?.body ? JSON.parse(String(init.body)) : null })
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url.startsWith('/api/connectors/remote/requests/')) return json(method === 'GET' ? answer : { redirectUrl: 'http://127.0.0.1:5555/callback?code=x' })
    return json({})
  }) as unknown as typeof fetch
})
beforeEach(() => { calls.length = 0; assigned.length = 0; answer = consent(); useLocaleStore.setState({ locale: 'en' }); useSession.setState({ status: { kind: 'signed-in', me } } as never) })
afterEach(() => useSession.setState({ status }))
afterAll(() => {
  globalThis.fetch = realFetch
  if (!hadLocation) delete (globalThis as Record<string, unknown>).location
  removeDom()
})

const page = () => <MemoryRouter initialEntries={[`/connectors/authorize?id=${ID}`]}><ConnectorConsent /></MemoryRouter>
const decided = () => calls.find((c) => c.method === 'POST')?.body

test('offered: the box is unticked with its line; Allow without ticking sends agent: false', async () => {
  const m = await mount(page())
  try {
    await m.until(() => m.find('connector-agent'), 'the box')
    expect((m.get('connector-agent-check') as unknown as { checked: boolean }).checked).toBe(false)
    expect(m.get('connector-agent').textContent).toContain(en('connectors.agentOptIn'))
    await m.click('connector-allow')
    await m.until(() => assigned.length > 0, 'the redirect')
    expect(decided()).toMatchObject({ allow: true, agent: false })
  } finally { await m.unmount() }
})

test('ticked: Allow sends agent: true', async () => {
  const m = await mount(page())
  try {
    const box = await m.until(() => m.find('connector-agent-check'), 'the box')
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'checked')!.set!.call(box, true)
    await m.click(box)
    await m.click('connector-allow')
    await m.until(() => assigned.length > 0, 'the redirect')
    expect(decided()).toMatchObject({ allow: true, agent: true })
  } finally { await m.unmount() }
})

test('the team switch is off (not offered): no box and no agent field', async () => {
  answer = consent({ optional: ['mcp:write'] })
  const m = await mount(page())
  try {
    await m.until(() => m.find('connector-allow'), 'the page')
    expect(m.find('connector-agent')).toBeNull()
    await m.click('connector-allow')
    await m.until(() => assigned.length > 0, 'the redirect')
    expect(decided()).not.toHaveProperty('agent')
  } finally { await m.unmount() }
})
