// Admin › Trina AX MCP (pages/admin/AiApps.tsx) with the connector off. A self-hosted server keeps the three setup lines
// to copy (installer flag, server.json, environment variable). A hosted team has no server to set up: one plain line,
// no setup lines, and the header drops "turned on in the server setup" (launch QA w27).
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { Me } from '@mycel/shared/api'
import AdminAiApps from '../../src/pages/admin/AiApps'
import { translate, useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

setDefaultTimeout(30_000)
const en = (k: Parameters<typeof translate>[1]) => translate('en', k, {})
const me = (deployment: 'self' | 'hosted') => ({
  user: { id: 'ann', username: 'ann', name: 'Ann', email: null, role: 'admin', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment },
}) as unknown as Me

const realFetch = globalThis.fetch, status = useSession.getState().status
const realRO = (globalThis as Record<string, unknown>).ResizeObserver
beforeAll(() => {
  installDom()
  ;(globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  globalThis.fetch = (async (input: string) => {
    if (String(input).startsWith('/api/connectors/remote')) return new Response(JSON.stringify({ configured: false, resource: null, items: [] }), { status: 200, headers: { 'content-type': 'application/json' } })
    return new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })
  }) as unknown as typeof fetch
})
beforeEach(() => useLocaleStore.setState({ locale: 'en' }))
afterEach(() => useSession.setState({ status }))
afterAll(() => { globalThis.fetch = realFetch; (globalThis as Record<string, unknown>).ResizeObserver = realRO; removeDom() })

const page = () => <MemoryRouter><AdminAiApps /></MemoryRouter>

test('hosted team: one plain line, no setup lines, no "server setup" in the header', async () => {
  useSession.setState({ status: { kind: 'signed-in', me: me('hosted') } } as never)
  const m = await mount(page())
  try {
    const line = await m.until(() => m.find('ai-apps-off-hosted'), 'the hosted line')
    expect(line.textContent).toBe(en('aiApps.offHosted'))
    expect(m.find('ai-apps-setup')).toBeNull()
    const text = document.body.textContent ?? ''
    for (const dev of ['--app-connectors', 'server.json', 'REMOTE_MCP_ORIGIN']) expect(text).not.toContain(dev)
    expect(text).toContain(en('aiApps.adminDescHosted'))
    expect(text).not.toContain(en('aiApps.adminDesc'))
  } finally { await m.unmount() }
})

test('self-hosted server: the setup lines stay', async () => {
  useSession.setState({ status: { kind: 'signed-in', me: me('self') } } as never)
  const m = await mount(page())
  try {
    await m.until(() => m.find('ai-apps-setup'), 'the setup lines')
    expect(m.find('ai-apps-setup-installer')).not.toBeNull()
    expect(m.find('ai-apps-off-hosted')).toBeNull()
    expect(document.body.textContent).toContain(en('aiApps.adminDesc'))
  } finally { await m.unmount() }
})
