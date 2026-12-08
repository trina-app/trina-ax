// The Local Claude Code row on Admin › AI providers (pages/admin/Engines.tsx; 0.47.0 walk): a server that can't run it
// says so in plain words with its own line, never the Claude Code row's sign-in texts, and its switch is off and disabled
// there; with no Claude account the line points at Claude Code's Add account; the opened row says what the switch
// means now (off, or on and what it still waits for).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import type { EngineStatus, EnginesResponse, Me } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import Engines from '../../src/pages/admin/Engines'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

setDefaultTimeout(30_000)
const now = '2026-11-13T00:00:00.000Z'
const me = {
  user: { id: 'acme-owner', username: 'acme', name: 'Acme', email: null, role: 'owner', locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {}, groupIds: [], createdAt: now, lastSeenAt: null, canChooseEngine: true },
  groups: [], team: { name: 'Acme', defaultLocale: 'en', chatTrashRetentionDays: 14 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted', timeZone: 'Asia/Seoul' },
} as unknown as Me
const tr = (k: string) => translate('en', k as never)
let row: Partial<EngineStatus> = {}
const response = (): EnginesResponse => ({
  engines: [{ id: 'local-claude', label: 'Local Claude Code', enabled: false, authMode: 'managed', installed: true, version: null, status: 'ok', detail: null, models: [], checkedAt: null, ...row }],
  defaultEngine: 'claude-code', defaultModel: null, concurrency: 2, accounts: [], memberChoice: { mode: 'off', groupIds: [], userIds: [] }, limitFallback: false, limitFallbackAvailable: true,
} as unknown as EnginesResponse)

const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
const session = useSession.getState().status
beforeAll(() => {
  installDom()
  const root = document.documentElement as unknown as Record<string, unknown>
  root.classList ??= { toggle() {}, add() {}, remove() {}, contains: () => false }
  ;(globalThis as Record<string, unknown>).ResizeObserver ??= class { observe() {} unobserve() {} disconnect() {} }
  useLocaleStore.setState({ locale: 'en' })
  useSession.setState({ status: { kind: 'signed-in', me } })
  globalThis.fetch = ((input: RequestInfo | URL) => {
    const body = String(input).split('?')[0] === '/api/admin/engines' ? response() : { error: { code: 'not_found', message: 'none' } }
    return Promise.resolve(new Response(JSON.stringify(body), { status: 'engines' in body ? 200 : 404, headers: { 'content-type': 'application/json' } }))
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  useSession.setState({ status: session })
  useLocaleStore.setState({ locale })
  removeDom()
})

/** the row, opened, as an admin sees it */
async function open(r: Partial<EngineStatus>) {
  row = r
  const m = await mount(<MemoryRouter initialEntries={['/admin/providers?engine=local-claude']}><Engines /></MemoryRouter>)
  await m.until(() => m.find('engine-local-claude'), 'the opened row')
  const text = (id: string) => m.find(id)?.textContent ?? ''
  const sw = m.get('engine-switch-local-claude') as unknown as { checked: boolean; disabled: boolean }
  return { m, card: text('engine-card'), detail: text('engine-detail'), hint: text('engine-local-claude'), sw }
}

test('a server without the team\'s AI accounts: "Not available here", its own line, no borrowed sign-in text, switch disabled', async () => {
  const { m, card, detail, hint, sw } = await open({ authMode: 'local-login', installed: false, status: 'not_installed', detail: "Can't run on this server." })
  try {
    expect(card).toContain(tr('engines.localClaude.unavailable'))
    expect(card).not.toContain(tr('engines.status.not_installed'))
    expect(detail).toBe("Can't run on this server.")
    expect(card).not.toContain(tr('engines.localHelp'))
    expect(card).not.toContain(tr('engines.mode.local-login'))
    expect(hint).toBe(tr('engines.localClaudeHint'))
    expect(sw.checked).toBe(false)
    expect(sw.disabled).toBe(true)
  } finally { await m.unmount() }
})

test('the same server with the switch left on: it can still be switched off, and the hint says it is not running', async () => {
  const { m, hint, sw } = await open({ enabled: true, authMode: 'local-login', installed: false, status: 'not_installed', detail: "Can't run on this server." })
  try {
    expect(sw.disabled).toBe(false)
    expect(hint).toBe(`${tr('engines.localClaudeHint')} ${tr('engines.localClaude.onUnavailable')}`)
  } finally { await m.unmount() }
})

test('no Claude account: off says how the switch works; on says it waits for a Claude Code account', async () => {
  const off = await open({ status: 'not_logged_in', detail: 'x' })
  try {
    expect(off.hint).toBe(`${tr('engines.localClaudeHint')} ${tr('engines.localClaude.off')}`)
    expect(off.sw.disabled).toBe(false)
  } finally { await off.m.unmount() }
  const on = await open({ enabled: true, status: 'not_logged_in', detail: 'x' })
  try {
    expect(on.hint).toBe(`${tr('engines.localClaudeHint')} ${tr('engines.localClaude.onNoAccount')}`)
    expect(on.hint).not.toContain(tr('engines.localClaude.off'))
  } finally { await on.m.unmount() }
})

test('on and at its limit: it runs again when the limit ends; another problem: until it is fixed', async () => {
  const limited = await open({ enabled: true, status: 'limited', detail: 'x' })
  try { expect(limited.hint).toBe(`${tr('engines.localClaudeHint')} ${tr('engines.localClaude.onLimited')}`) } finally { await limited.m.unmount() }
  const error = await open({ enabled: true, status: 'error', detail: 'x' })
  try { expect(error.hint).toBe(`${tr('engines.localClaudeHint')} ${tr('engines.localClaude.onNotReady')}`) } finally { await error.m.unmount() }
})

test('a phone: the list row of one left on says "Not available here" too', async () => {
  // (switched off, a phone's list row says Off, as for every engine)
  row = { enabled: true, authMode: 'local-login', installed: false, status: 'not_installed', detail: "Can't run on this server." }
  const mm = (globalThis as { matchMedia?: unknown }).matchMedia
  ;(globalThis as Record<string, unknown>).matchMedia = (q: string) => ({ matches: /max-width/.test(q), media: q, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
  const m = await mount(<MemoryRouter initialEntries={['/admin/providers']}><Engines /></MemoryRouter>)
  try {
    await m.until(() => m.find('engine-row'), 'the phone row')
    expect(m.get('engine-row').textContent).toContain(tr('engines.localClaude.unavailable'))
  } finally { await m.unmount(); (globalThis as Record<string, unknown>).matchMedia = mm }
})

test('on and working: only what it is', async () => {
  const { m, hint } = await open({ enabled: true, status: 'ok' })
  try { expect(hint).toBe(tr('engines.localClaudeHint')) } finally { await m.unmount() }
})
