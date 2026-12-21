// Admin › Company agent (pages/admin/CompanyAgent.tsx): the switch shows off by default, the decision model's key is
// never shown back ("Saved" only), and a question waiting for an admin is allowed with POST { allow: true }.
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { CompanyAgentAskT, CompanyAgentInfoT, Me } from '@mycel/shared/api'
import CompanyAgent from '../../src/pages/admin/CompanyAgent'
import { translate, useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

setDefaultTimeout(30_000)
const en = (k: Parameters<typeof translate>[1]) => translate('en', k, {})
const me = {
  user: { id: 'ann', username: 'ann', name: 'Ann', email: null, role: 'admin', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'self' },
} as unknown as Me
const defaults = (o: Partial<CompanyAgentInfoT> = {}): CompanyAgentInfoT => ({
  enabled: false, quotaPerHour: 30, blockedWords: [], policy: '', jev: { mode: 'off', threshold: 0.7, model: 'jev-1.13.0' }, jevKeySet: false, waiting: 0, ...o,
})
const waitingAsk: CompanyAgentAskT = {
  id: 'ask1', userId: 'bob', userName: 'Bob', question: 'What is our refund policy?', state: 'escalated', decision: 'escalate', decidedBy: 'jev', reason: 'low_confidence', confidence: 0.4, createdAt: '2026-12-21T06:00:00.000Z',
}

let info = defaults(), items: CompanyAgentAskT[] = []
const calls: { method: string; url: string; body: Record<string, unknown> | null }[] = []
const realFetch = globalThis.fetch, status = useSession.getState().status
const realRO = (globalThis as Record<string, unknown>).ResizeObserver
beforeAll(() => {
  installDom()
  ;(globalThis as Record<string, unknown>).ResizeObserver = class { observe() {} unobserve() {} disconnect() {} }
  globalThis.fetch = (async (input: string, init?: RequestInit) => {
    const url = String(input), method = init?.method ?? 'GET'
    calls.push({ method, url, body: init?.body ? JSON.parse(String(init.body)) : null })
    const json = (v: unknown) => new Response(JSON.stringify(v), { status: 200, headers: { 'content-type': 'application/json' } })
    if (url === '/api/admin/company-agent/asks') return json({ items })
    if (url.startsWith('/api/admin/company-agent/asks/')) { items = items.map((x) => ({ ...x, state: 'starting' })); return json({ ...waitingAsk, state: 'starting' }) }
    if (url === '/api/admin/company-agent') return json(info)
    return json({})
  }) as unknown as typeof fetch
})
beforeEach(() => { calls.length = 0; info = defaults(); items = []; useLocaleStore.setState({ locale: 'en' }); useSession.setState({ status: { kind: 'signed-in', me } } as never) })
afterEach(() => useSession.setState({ status }))
afterAll(() => { globalThis.fetch = realFetch; (globalThis as Record<string, unknown>).ResizeObserver = realRO; removeDom() })

const page = () => <MemoryRouter><CompanyAgent /></MemoryRouter>

test('the switch is off by default, with the outside-service sentence and no saved key', async () => {
  const m = await mount(page())
  try {
    const sw = await m.until(() => m.find('company-agent-switch'), 'the switch')
    expect((sw as unknown as { checked: boolean }).checked).toBe(false)
    expect(m.get('company-agent').getAttribute('data-enabled')).toBe('false')
    expect(m.get('company-agent-model-note').textContent).toBe(en('companyAgent.modelDesc'))
    expect(en('companyAgent.modelDesc')).toContain('TypeSafe')
    expect(m.find('company-agent-key-none')).not.toBeNull()
    expect(m.find('company-agent-key-remove')).toBeNull()
    expect(m.find('company-agent-waiting-none')).not.toBeNull()
  } finally { await m.unmount() }
})

test('a saved key shows "Saved" only, never its value', async () => {
  info = defaults({ jevKeySet: true })
  const m = await mount(page())
  try {
    await m.until(() => m.find('company-agent-key-saved'), 'the saved mark')
    expect((m.get('company-agent-key') as unknown as { value: string }).value).toBe('')
    expect(m.find('company-agent-key-remove')).not.toBeNull()
  } finally { await m.unmount() }
})

test('a waiting question: who, the question, and Allow sends allow: true', async () => {
  items = [waitingAsk]
  const m = await mount(page())
  try {
    const row = await m.until(() => m.find('company-agent-ask-ask1'), 'the question')
    expect(row.textContent).toContain('Bob')
    expect(row.textContent).toContain('What is our refund policy?')
    await m.click('company-agent-allow-ask1')
    await m.until(() => calls.some((c) => c.method === 'POST'), 'the decision')
    expect(calls.find((c) => c.method === 'POST')).toMatchObject({ url: '/api/admin/company-agent/asks/ask1', body: { allow: true } })
  } finally { await m.unmount() }
})
