// A connection whose check got no clear answer (server store.ts unconfirmedRow, docs/decisions/
// 20261129-connector-honest-status.md): its page says "Not checked yet" in quiet words with Check again, never
// "Error" or a warning line; its row in Your connectors says the same, never "Needs attention". The connect card asks
// for a key by the service's own word (PAT) and says where to get it, else "API key (token)".
import { afterAll, afterEach, beforeAll, beforeEach, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import type { Integration } from '@mycel/shared/api'
import { MemoryRouter } from 'react-router-dom'
import { translate, useLocaleStore } from '../../src/i18n'
import { connectionRowStatus } from '../../src/lib/integrations'
import { useIntegrationActions } from '../../src/components/integrations/IntegrationRow'
import { ConnectionPage } from '../../src/components/integrations/ConnectionPage'
import ConnectCard from '../../src/components/chat/ConnectCard'
import type { ConnectServiceRequest } from '../../src/lib/connectCard'
import { installDom, mount, removeDom } from './dom-host'

const realFetch = globalThis.fetch
const now = new Date().toISOString()
const WORDS = 'Not checked yet. The quick check got HTTP 404 from the service. This does not mean the key is wrong. The AI checks it with a real request the first time it uses it, and this shows that result.'
const aipm: Integration = {
  id: '01900000-0000-7000-8000-0000000000d1', scope: 'personal', kind: 'http', name: 'AI PM', slug: 'aipm', url: 'https://aipm.example.com',
  auth: 'bearer', authHeader: null, hasSecret: true, account: null, notes: null, writePolicy: 'ask', status: 'error', lastError: WORDS,
  lastErrorReason: 'http_status', unconfirmed: true, tools: [], toolsUpdatedAt: null, access: null, createdBy: null, createdAt: now, updatedAt: now,
  lastUsedAt: null, canManage: true,
}

beforeAll(() => { installDom() })
afterAll(() => { removeDom() })
beforeEach(() => {
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (_input: RequestInfo | URL) => new Response('{}', { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch
})
afterEach(() => { globalThis.fetch = realFetch })

async function page(i: Integration) {
  function Page() {
    const actions = useIntegrationActions({ add: () => {}, replace: () => {}, reload: () => {} })
    return <MemoryRouter><ConnectionPage i={i} actions={actions} onEdit={() => {}} about="" /></MemoryRouter>
  }
  return mount(<Page />)
}

test('its row: "Not checked yet", never Needs attention; a real failure still needs attention', () => {
  expect(connectionRowStatus(aipm)).toBe('unconfirmed')
  expect(connectionRowStatus({ ...aipm, unconfirmed: undefined })).toBe('attention')
  expect(connectionRowStatus({ ...aipm, unconfirmed: undefined, status: 'connected' })).toBe('connected')
})

test('its page: quiet "Not checked yet", the server\'s words, Check again; no Error and no warning line', async () => {
  const p = await page(aipm)
  try {
    expect(p.get('connection-status').getAttribute('data-state')).toBe('unconfirmed')
    expect(p.get('connection-status').textContent).toBe(translate('en', 'integrations.status.unconfirmed'))
    expect(p.get('integration-unconfirmed').textContent).toBe(WORDS)
    expect(p.find('integration-error')).toBeNull()
    expect(p.find('integration-error-refresh')).not.toBeNull()
  } finally { await p.unmount() }
  // the same connection after a real 401: the failure line as before
  const bad = await page({ ...aipm, unconfirmed: undefined, status: 'needs_auth', lastErrorReason: 'refused', lastError: 'refused' })
  try {
    expect(bad.find('integration-unconfirmed')).toBeNull()
    expect(bad.find('integration-error')).not.toBeNull()
  } finally { await bad.unmount() }
})

test('the connect card: the service\'s word for the key and where to get it; else "API key (token)" (Korean "API 키(토큰)")', () => {
  const card = (o: Partial<ConnectServiceRequest> = {}): ConnectServiceRequest => ({
    kind: 'connect_service', requestId: 'c1', target: 'service', name: 'AI PM', scope: 'personal',
    service: { kind: 'http', url: 'https://aipm.example.com', host: 'aipm.example.com', auth: 'bearer', authHeader: null }, ...o,
  })
  const named = renderToStaticMarkup(<ConnectCard request={card({ keyName: 'PAT', keyHelp: 'AI PM › Settings › CLI access' })} />)
  expect(named).toContain('AI PM PAT')
  expect(named).toContain(translate('en', 'connect.keyHelp', { help: 'AI PM › Settings › CLI access' }))
  expect(named).not.toContain('API key')
  const plain = renderToStaticMarkup(<ConnectCard request={card()} />)
  expect(plain).toContain('AI PM API key (token)')
  expect(plain).not.toContain('data-testid="connect-key-help"')
  expect(translate('ko', 'connect.key', { name: 'AI PM' })).toBe('AI PM API 키(토큰)')
})
