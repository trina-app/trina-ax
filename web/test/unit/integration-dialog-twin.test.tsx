// Admin's Add for a service the team already has, broken, at the same address: the server refuses with 409 and that
// connection's id (server service.ts noDeadTwin); the dialog says why and offers to open that connection.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { IntegrationDialog } from '../../src/components/integrations/IntegrationDialog'
import { CONNECTORS } from '../../src/lib/connectors'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
const status = useSession.getState().status
const realFetch = globalThis.fetch
const json = (v: unknown, s = 200) => new Response(JSON.stringify(v), { status: s, headers: { 'content-type': 'application/json' } })
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'olga', username: 'olga', name: 'Olga', role: 'owner', prefs: {} }, team: { name: 'Acme', defaultLocale: 'en' }, groups: [], session: { id: 's', client: 'web' }, server: { version: '0', dev: true } } as unknown as Me } })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://team.localhost')
    if (url.pathname === '/api/admin/integrations' && init?.method === 'POST') return json({ error: { code: 'conflict', message: 'The team already has "Higgsfield" for this service, and it is not working.', params: { integrationId: 'dead-1' } } }, 409)
    if (url.pathname.endsWith('/groups') || url.pathname.endsWith('/users')) return json({ items: [] })
    return json({ error: { code: 'not_found', message: 'no' } }, 404)
  }) as typeof fetch
})
afterAll(() => { globalThis.fetch = realFetch; removeDom(); useLocaleStore.setState({ locale }); useSession.setState({ status }) })

test('a 409 naming the broken connection: its words, and "Open that connection" opens it', async () => {
  const higgs = CONNECTORS.find((c) => c.id === 'higgsfield')!
  const opened: string[] = []
  const m = await mount(<MemoryRouter><IntegrationDialog scope="team" connector={higgs} onClose={() => {}} onSaved={() => {}} onOpenExisting={(id) => opened.push(id)} /></MemoryRouter>)
  try {
    await m.click('integration-save')
    await m.until(() => !!m.find('integration-open-existing'), 'the open button')
    expect(m.get('integration-dialog-error').textContent).toContain('"Higgsfield"')
    await m.click('integration-open-existing')
    expect(opened).toEqual(['dead-1'])
  } finally { await m.unmount() }
})
