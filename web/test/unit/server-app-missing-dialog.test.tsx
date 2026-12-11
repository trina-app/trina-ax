// Issue #733: on a server without the app Microsoft 365 (or GitHub) signs in through, Admin › Connectors offered "Save
// and sign in" with no app, saved a connection that could not sign in, and the window never opened. The dialog now says
// the server has none and asks for the company's own app first; with the server's app it is as before.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import { act, useState } from 'react'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { IntegrationDialog } from '../../src/components/integrations/IntegrationDialog'
import { CONNECTORS, serverAppMissing, type ServerAppsReady } from '../../src/lib/connectors'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const realFetch = globalThis.fetch
const posted: Record<string, unknown>[] = []
const m365 = CONNECTORS.find((c) => c.id === 'microsoft365')!
const github = CONNECTORS.find((c) => c.id === 'github')!
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'olga', username: 'olga', name: 'Olga', role: 'owner', prefs: {} }, team: { name: 'Acme', defaultLocale: 'en' }, groups: [], session: { id: 's', client: 'web' }, server: { version: '0', dev: true } } as unknown as Me } })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://team.localhost')
    if (url.pathname === '/api/admin/integrations' && init?.method === 'POST') { posted.push(JSON.parse(String(init.body))); return new Response(JSON.stringify({ error: { code: 'internal', message: 'stop here' } }), { status: 500, headers: { 'content-type': 'application/json' } }) }
    if (url.pathname.endsWith('/groups') || url.pathname.endsWith('/users')) return new Response(JSON.stringify({ items: [] }), { headers: { 'content-type': 'application/json' } })
    return new Response(JSON.stringify({ error: { code: 'not_found', message: 'no' } }), { status: 404, headers: { 'content-type': 'application/json' } })
  }) as typeof fetch
})
beforeEach(() => { posted.length = 0 })
afterAll(() => { globalThis.fetch = realFetch; removeDom(); useLocaleStore.setState({ locale }); useSession.setState({ status }) })

test('serverAppMissing: only on a list that says the app is not ready', () => {
  expect(serverAppMissing(m365, { microsoft: { ready: false } })).toBe(true)
  expect(serverAppMissing(m365, { microsoft: { ready: true } })).toBe(false)
  expect(serverAppMissing(m365, null)).toBe(false)
  expect(serverAppMissing(github, { github: { ready: false } })).toBe(true)
  expect(serverAppMissing(CONNECTORS.find((c) => c.id === 'notion')!, { github: { ready: false }, microsoft: { ready: false } })).toBe(false)
})

for (const [c, apps] of [[m365, { microsoft: { ready: false } }], [github, { github: { ready: false } }]] as const) {
  test(`${c.name} without the server's app: the dialog asks for the company's own app before it saves`, async () => {
    const m = await mount(<MemoryRouter><IntegrationDialog scope="team" connector={c} serverApps={apps} onClose={() => {}} onSaved={() => {}} /></MemoryRouter>)
    try {
      expect(m.get('integration-server-app-missing').textContent).toContain(`${c.name} isn't set up on this server yet`)
      expect(m.get('integration-server-app-missing').textContent).not.toContain(`Make the app at ${c.name}`)
      // the app's fields, with no switch to turn them off
      expect(m.find('integration-app-use')).toBeNull()
      expect(m.find('integration-app-client-id')).not.toBeNull()
      await m.click('integration-save')
      await new Promise((r) => setTimeout(r, 50))
      expect(posted).toHaveLength(0)
      await m.type('integration-app-client-id', '11111111-2222-3333-4444-555555555555')
      await m.click('integration-save')
      await new Promise((r) => setTimeout(r, 50))
      // the secret is needed too: a confidential app without it fails at the token exchange
      expect(posted).toHaveLength(0)
      await m.type('integration-app-client-secret', 'shh-secret')
      await m.click('integration-save')
      await m.until(() => posted.length > 0, 'the save request')
      expect(posted[0]).toMatchObject({ url: c.url, auth: 'oauth', oauthClient: { clientId: '11111111-2222-3333-4444-555555555555', clientSecret: 'shh-secret' } })
    } finally { await m.unmount() }
  })
}

test('Microsoft 365 with the server\'s app: no note, the own app stays optional, Save goes straight on', async () => {
  const m = await mount(<MemoryRouter><IntegrationDialog scope="team" connector={m365} serverApps={{ microsoft: { ready: true } }} onClose={() => {}} onSaved={() => {}} /></MemoryRouter>)
  try {
    expect(m.find('integration-server-app-missing')).toBeNull()
    expect(m.find('integration-app-use')).not.toBeNull()
    await m.click('integration-save')
    await m.until(() => posted.length > 0, 'the save request')
    expect(posted[0]).toMatchObject({ url: m365.url, auth: 'oauth' })
    expect(posted[0].oauthClient).toBeUndefined()
  } finally { await m.unmount() }
})

// the service picked (or the dialog opened) before the server's answer came: the own app it then asks for is saved too
let setApps: (a: ServerAppsReady | null) => void = () => {}
function LateList() {
  const [apps, set] = useState<ServerAppsReady | null>(null)
  setApps = set
  return <IntegrationDialog scope="team" connector={m365} serverApps={apps} onClose={() => {}} onSaved={() => {}} />
}

test('Microsoft 365 when the server\'s answer comes after the dialog opened: the own app is required and saved', async () => {
  const m = await mount(<MemoryRouter><LateList /></MemoryRouter>)
  try {
    expect(m.find('integration-server-app-missing')).toBeNull()
    await act(async () => setApps({ microsoft: { ready: false } }))
    expect(m.find('integration-server-app-missing')).not.toBeNull()
    expect(m.get('integration-server-app-guide').getAttribute('href')).toContain('learn.microsoft.com')
    await m.click('integration-save')
    await m.settle(50)
    expect(posted).toHaveLength(0)
    await m.type('integration-app-client-id', '11111111-2222-3333-4444-555555555555')
    await m.type('integration-app-client-secret', 'shh-secret')
    await m.click('integration-save')
    await m.until(() => posted.length > 0, 'the save request')
    expect(posted[0]).toMatchObject({ url: m365.url, auth: 'oauth', oauthClient: { clientId: '11111111-2222-3333-4444-555555555555', clientSecret: 'shh-secret' } })
  } finally { await m.unmount() }
})
