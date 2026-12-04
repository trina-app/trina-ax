// Settings › AI providers (pages/admin/Credentials.tsx MyCredentials; QA 12-02 #77): the heading and its line above, as
// the other tabs have them (no card around them); with no account of my own, one line once (not once per provider),
// saying the team's account answers me meanwhile only when one does; a guest never hears about the team's.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { translate, useLocaleStore } from '../../src/i18n'
import { MyCredentials, usageLine } from '../../src/pages/admin/Credentials'
import { useAiAccess } from '../../src/store/aiAccess'
import { useSession } from '../../src/store/session'
import { installDom, mount, removeDom } from './dom-host'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const en = (k: Parameters<typeof translate>[1]) => translate('en', k)
const meOf = (role: string) => ({
  user: { id: 'mina', username: 'mina', name: 'Mina Park', email: null, role, locale: 'en', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en' },
  session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' }, server: { version: '0', dev: true },
})
let access: Record<string, unknown> = { usable: true, action: 'ask_owner', requested: false }
let allowed = true
const realFetch = globalThis.fetch
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    if (key === 'GET /api/me/credentials') return json(200, { allowed, allowedKinds: ['anthropic-oauth', 'chatgpt'], items: [], anthropicGateway: null })
    if (key === 'GET /api/me/ai-access') return json(200, access)
    return json(404, { error: { code: 'not_found', message: key } })
  }) as unknown as typeof fetch
})
afterEach(() => { useAiAccess.getState().reset() })
afterAll(() => { globalThis.fetch = realFetch; removeDom() })

const draw = async (role: string) => {
  useSession.setState({ status: { kind: 'signed-in', me: meOf(role) } } as never)
  const m = await mount(<MemoryRouter><MyCredentials /></MemoryRouter>)
  await m.until(() => m.find('my-providers-none'), 'the providers')
  return m
}

describe('Settings › AI providers', () => {
  test('heading above, no account said once, and that the team\'s account is used when it is', async () => {
    const m = await draw('member')
    try {
      // the heading and its line sit before the list, not inside a card
      const h2 = m.container.querySelector('h2')!
      expect(h2.textContent).toBe(en('settings.providers'))
      expect(m.container.querySelector('header')).toBeNull()
      for (let n = h2.parentNode as { className?: string; parentNode: unknown } | null; n; n = n.parentNode as typeof n) expect(n.className ?? '').not.toContain('border')
      await m.until(() => m.get('my-providers-none').textContent === en('providers.noOwnTeamUsed'), 'the team line')
      // once, not under each provider
      expect(m.container.textContent?.split(en('providers.noAccounts')).length).toBe(1)
      expect(m.find('my-provider-claude')).not.toBeNull()
      expect(m.find('my-provider-codex')).not.toBeNull()
    } finally { await m.unmount() }
  })

  test('the team lets nobody add their own: the team line has no "yet"', async () => {
    allowed = false
    const m = await draw('member')
    try {
      await m.until(() => m.get('my-providers-none').textContent === en('providers.teamUsed'), 'the team line')
    } finally { await m.unmount(); allowed = true }
  })

  test('no team account answers me: only "No account yet."; a guest never hears of the team\'s', async () => {
    access = { usable: false, action: 'connect_own', requested: false }
    let m = await draw('member')
    try {
      await Bun.sleep(50)
      expect(m.get('my-providers-none').textContent).toBe(en('providers.noAccounts'))
    } finally { await m.unmount() }
    useAiAccess.getState().reset()
    access = { usable: true, action: 'ask_owner', requested: false }
    m = await draw('guest')
    try {
      await Bun.sleep(50)
      expect(m.get('my-providers-none').textContent).toBe(en('providers.noAccounts'))
    } finally { await m.unmount() }
  })
})

describe('Admin › AI providers: who uses an account (QA 12-02 #78)', () => {
  const t = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('en', k, p)
  const ko = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('ko', k, p)
  test('people in the last 30 days and the last use; none lately; never', () => {
    expect(usageLine({ usedBy: 3, lastUsedAt: '2026-12-01T10:00:00.000Z' }, t, 'en')).toMatch(/^3 people used it in the last 30 days · Last used /)
    expect(usageLine({ usedBy: 1, lastUsedAt: '2026-12-01T10:00:00.000Z' }, t, 'en')).toMatch(/^1 person used it in the last 30 days · /)
    expect(usageLine({ usedBy: 0, lastUsedAt: '2026-10-02T10:00:00.000Z' }, t, 'en')).toMatch(/^Not used in the last 30 days · Last used /)
    expect(usageLine({ usedBy: 0, lastUsedAt: null }, t, 'en')).toBe('Not used yet')
    expect(usageLine({ usedBy: 2, lastUsedAt: '2026-12-01T10:00:00.000Z' }, ko, 'ko')).toMatch(/^최근 30일 2명 사용 · 마지막 사용 /)
  })
})
