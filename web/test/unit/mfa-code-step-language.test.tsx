// The language picked on the sign-in code step (re-QA 12-03 NEW-C-4): the server answers nothing but the code step
// there, so saving it to the account was refused and the screen went back to the old language. It shows at once and is
// saved once the code is in (store/session.ts pickLocale), as on the forced password change.
import { afterAll, beforeAll, beforeEach, expect, test } from 'bun:test'
import type { Me } from '@mycel/shared/api'
import { useLocaleStore } from '../../src/i18n'
import { useSession } from '../../src/store/session'
import { installDom, removeDom } from './dom-host'

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const olga = (verified: boolean, locale: 'en' | 'ko' = 'en'): Me => ({
  user: { id: 'olga', username: 'olga', name: 'Olga', email: null, role: 'owner', locale, localeChoice: locale, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en' },
  session: { id: '01900000-0000-7000-8000-0000000000a2', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z', mfa: { enrolled: true, verified, recoveryLeft: 10 } },
  server: { version: '0', dev: true },
}) as unknown as Me

const saved: unknown[] = []
let verified = false
const realFetch = globalThis.fetch
const localeBefore = useLocaleStore.getState().locale
beforeAll(() => {
  installDom()
  const root = document.documentElement as unknown as Record<string, unknown>
  root.classList ??= { toggle() {}, add() {}, remove() {}, contains: () => false }
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    if (key === 'PATCH /api/me') {
      // the server: nothing but the code step before the code (http/route.ts enforceAuth)
      if (!verified) return json(403, { error: { code: 'forbidden', message: 'Forbidden', params: { reason: 'mfa_required' } } })
      const body = JSON.parse(String(init?.body ?? '{}'))
      saved.push(body)
      return json(200, olga(true, body.locale))
    }
    if (key === 'GET /api/me') return json(200, olga(verified))
    return json(404, { error: { code: 'not_found', message: key } })
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: { kind: 'loading' } })
})
beforeEach(() => { saved.length = 0; verified = false })

const until = async (ok: () => boolean, what: string) => {
  for (let i = 0; i < 200; i++) { if (ok()) return; await new Promise((r) => setTimeout(r, 10)) }
  throw new Error(`timed out: ${what}`)
}

test('picked at the code step: shown at once, not sent; saved after the code', async () => {
  useLocaleStore.setState({ locale: 'en' })
  useSession.getState().signedIn(olga(false))
  useSession.getState().pickLocale('ko')
  await until(() => useLocaleStore.getState().locale === 'ko', 'the screen in Korean')
  await new Promise((r) => setTimeout(r, 50))
  // still Korean: nothing was refused and put back
  expect(useLocaleStore.getState().locale).toBe('ko')
  expect(saved).toEqual([])
  // a read of the account meanwhile (the code step) keeps the pick on screen
  useSession.getState().signedIn(olga(false))
  expect(useLocaleStore.getState().locale).toBe('ko')
  // the code is in: the account gets it
  verified = true
  useSession.getState().signedIn(olga(true))
  await until(() => saved.length === 1, 'the language saved')
  expect(saved[0]).toEqual({ locale: 'ko' })
  expect(useLocaleStore.getState().locale).toBe('ko')
})

test('audit #81: the sign-in page\'s language stays at the code step; the account\'s comes after the code', async () => {
  useLocaleStore.setState({ locale: 'en' })
  const ko = { ...olga(false, 'ko') } as Me
  useSession.getState().signedIn(ko)
  expect(useLocaleStore.getState().locale).toBe('en')
  verified = true
  useSession.getState().signedIn(olga(true, 'ko'))
  await until(() => useLocaleStore.getState().locale === 'ko', 'the account language after the code')
  expect(saved).toEqual([])
})
