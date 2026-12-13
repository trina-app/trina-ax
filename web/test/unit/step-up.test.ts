// The admin step-up in the web app (lib/stepUp.ts, components/stepup/StepUp.tsx, docs/AGENTS/plan/20261205-0035-admin-step-up-mfa.md):
// who may manage now, which method the step-up screen opens on, when the recovery codes are made, the lock, the store
// links of the setup, and the plain line a refused admin request shows instead of "forbidden".
import { describe, expect, test } from 'bun:test'
import { ApiError, ERROR_MESSAGES, type Me } from '@mycel/shared/api'
import { canManage, firstStepUpView, firstWays, needsRecoveryCodes, stepUpMethods, stepUpPending, type StepUpState } from '../../src/lib/stepUp'
import { lockedUntil, stepsOutOfAdmin } from '../../src/components/stepup/StepUp'
import { keyBlocks, storesFor } from '../../src/components/stepup/AuthenticatorSetup'
import { trustedDeviceName } from '../../src/components/settings/TwoStepSignIn'
import { translate } from '../../src/i18n'
import { errorText, waitMinutes } from '../../src/lib/api'
import { DICTS } from '../../src/i18n'

const state = (o: Partial<StepUpState> = {}): StepUpState => ({
  verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, ...o,
})
const me = (role: 'owner' | 'admin' | 'member' | 'guest', stepUp?: StepUpState): Me => ({
  user: { id: 'u1', username: 'olga', name: 'Olga', email: null, role, locale: 'en', localeChoice: 'en', mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'en' },
  session: { id: 's1', client: 'web', expiresAt: '2026-12-31T00:00:00.000Z', ...(stepUp ? { stepUp } : {}) },
  server: { version: '0', dev: true },
}) as unknown as Me

describe('canManage', () => {
  test('an owner or admin without step-up info (off, a demo, an older server) may manage', () => {
    expect(canManage(me('owner'))).toBe(true)
    expect(canManage(me('admin'))).toBe(true)
  })
  test('an owner or admin may manage only once the sign-in is stepped up', () => {
    expect(canManage(me('owner', state()))).toBe(false)
    expect(canManage(me('admin', state({ methods: { totp: true, google: false } })))).toBe(false)
    expect(canManage(me('admin', state({ verified: true })))).toBe(true)
  })
  test('members, guests and nobody never manage', () => {
    expect(canManage(me('member'))).toBe(false)
    expect(canManage(me('guest'))).toBe(false)
    expect(canManage(null)).toBe(false)
    expect(canManage(undefined)).toBe(false)
  })
  test('stepUpPending: only an owner or admin with an unverified step-up', () => {
    expect(stepUpPending(me('owner', state()))).toBe(true)
    expect(stepUpPending(me('owner', state({ verified: true })))).toBe(false)
    expect(stepUpPending(me('owner'))).toBe(false)
    expect(stepUpPending(me('member', state()))).toBe(false)
  })
})

describe('the method the step-up screen opens on', () => {
  test('no method yet: the first-time setup, Google linked or not', () => {
    expect(firstStepUpView(state(), null)).toBe('setup')
    expect(firstStepUpView(state({ googleLinked: true }), 'google')).toBe('setup')
  })
  test('Google when linked, else the authenticator', () => {
    expect(firstStepUpView(state({ googleLinked: true, methods: { totp: true, google: true } }), null)).toBe('google')
    expect(firstStepUpView(state({ methods: { totp: true, google: false }, recoveryLeft: 10 }), null)).toBe('totp')
  })
  test('the method used last on this device wins, never a recovery code', () => {
    const both = state({ googleLinked: true, methods: { totp: true, google: true }, recoveryLeft: 10 })
    expect(firstStepUpView(both, 'totp')).toBe('totp')
    expect(firstStepUpView(both, 'recovery')).toBe('google')
    // a method that is gone is not opened
    expect(firstStepUpView(state({ methods: { totp: true, google: false } }), 'google')).toBe('totp')
  })
  test('the ways offered: Google (linked), the app, recovery codes (with the app, or codes left)', () => {
    expect(stepUpMethods(state({ googleLinked: true, methods: { totp: true, google: true }, recoveryLeft: 3 }))).toEqual(['google', 'totp', 'recovery'])
    expect(stepUpMethods(state({ googleLinked: true, methods: { totp: false, google: true }, recoveryLeft: 0 }))).toEqual(['google'])
    expect(stepUpMethods(state({ googleLinked: true, methods: { totp: false, google: true }, recoveryLeft: 10 }))).toEqual(['google', 'recovery'])
  })
})

test('recovery codes are made after any step-up that left none (the first one through Google)', () => {
  expect(needsRecoveryCodes(state({ verified: true, recoveryLeft: 0 }))).toBe(true)
  expect(needsRecoveryCodes(state({ verified: true, recoveryLeft: 10 }))).toBe(false)
  expect(needsRecoveryCodes(state({ verified: false, recoveryLeft: 0 }))).toBe(false)
  expect(needsRecoveryCodes(undefined)).toBe(false)
})

test('the lock shows only while it lasts', () => {
  const now = Date.parse('2026-12-05T10:00:00.000Z')
  expect(lockedUntil(state({ lockedUntil: '2026-12-05T10:10:00.000Z' }), now)).toBe('2026-12-05T10:10:00.000Z')
  expect(lockedUntil(state({ lockedUntil: '2026-12-05T09:50:00.000Z' }), now)).toBeNull()
  expect(lockedUntil(state(), now)).toBeNull()
})

test('store links: a phone\'s own store, both on a computer', () => {
  expect(storesFor('ios')).toEqual(['appStore'])
  expect(storesFor('android')).toEqual(['googlePlay'])
  expect(storesFor('mac')).toEqual(['appStore', 'googlePlay'])
  expect(storesFor('windows')).toEqual(['appStore', 'googlePlay'])
})

describe('a refused admin request says it in plain words', () => {
  const refused = (reason: string, code: 'forbidden' | 'rate_limited' = 'forbidden') =>
    new ApiError(code === 'forbidden' ? 403 : 429, { code, message: ERROR_MESSAGES[code].en, params: { reason } })
  test('step_up_required has its own line in every language, outside Admin without "in Admin"', () => {
    for (const locale of ['en', 'ko', 'ja', 'es', 'id', 'zh'] as const) {
      const d = DICTS[locale]
      if (!d) continue
      expect(errorText(refused('step_up_required'), locale, '')).toBe(d['stepUp.requiredHere'])
    }
    expect(DICTS.en!['stepUp.requiredHere']).not.toMatch(/Admin/)
  })
  test('too many wrong codes: the real wait in minutes, never "shortly" (QA 2026-12-05)', () => {
    const wait = (reason: string, params: Record<string, number>, retryAfter?: number) =>
      new ApiError(429, { code: 'rate_limited', message: ERROR_MESSAGES.rate_limited.en, params: { reason, ...params }, ...(retryAfter ? { retryAfter } : {}) })
    expect(errorText(wait('step_up_wait', { minutes: 15 }), 'en', '')).toBe('Too many wrong codes. Try again in 15 minutes.')
    expect(errorText(wait('step_up_locked', { minutes: 1 }), 'en', '')).toBe('Too many wrong codes. Try again in 1 minute.')
    expect(errorText(wait('step_up_wait', { minutes: 7 }), 'ko', '')).toContain('7분 뒤에')
    // an older server without `minutes`: from Retry-After
    expect(waitMinutes(wait('step_up_wait', {}, 610))).toBe(11)
    for (const locale of ['en', 'ko', 'ja', 'es', 'id', 'zh'] as const) {
      const text = errorText(wait('step_up_wait', { minutes: 15 }), locale, '')
      expect(text).toContain('15')
      expect(text).not.toBe(ERROR_MESSAGES.rate_limited[locale])
    }
  })
  test('no screen word says TOTP, MFA or 2FA', () => {
    for (const d of Object.values(DICTS)) {
      if (!d) continue
      for (const [k, v] of Object.entries(d)) if (k.startsWith('stepUp.') || k.startsWith('settings.twoStep.')) expect(v).not.toMatch(/\b(TOTP|MFA|2FA)\b/)
    }
  })
})

test('the setup key in blocks of 4: a line breaks only between blocks (QA 2026-12-05: a lone "E" at 390 px)', () => {
  expect(keyBlocks('FJZDTW7OCY5IIXNDIK36SI3PP3SSYASE')).toEqual(['FJZD', 'TW7O', 'CY5I', 'IXND', 'IK36', 'SI3P', 'P3SS', 'YASE'])
  expect(keyBlocks('ABCD EFGH IJ')).toEqual(['ABCD', 'EFGH', 'IJ'])
})

test('trusted devices are told apart: browser, system and when last used, this device marked', () => {
  const t = ((k: string, p?: Record<string, string>) => translate('en', k as never, p)) as never
  const now = Date.parse('2026-12-05T12:00:00.000Z')
  const chrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
  const a = trustedDeviceName({ id: 'a', client: 'web', userAgent: chrome, createdAt: '2026-12-01T12:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z', lastUsedAt: '2026-12-05T10:00:00.000Z', current: true }, t, 'en', now)
  const b = trustedDeviceName({ id: 'b', client: 'web', userAgent: null, createdAt: '2026-12-03T12:00:00.000Z', expiresAt: '2027-01-01T00:00:00.000Z', lastUsedAt: null, current: false }, t, 'en', now)
  expect(a).toBe('Chrome on macOS · used 2 hours ago (this device)')
  expect(b).toBe('Web browser · used 2 days ago')
  expect(a).not.toBe(b)
})

test('"Back to the app" leaves Admin: a phone skips every Admin entry of its stack (QA 2026-12-06: one step back showed the page again)', () => {
  const trail = (...p: string[]) => ({ idx: p.length - 1, scr: { trail: p.map((x, i) => ({ k: String(i), p: x })) } })
  expect(stepsOutOfAdmin(trail('/settings', '/admin', '/admin/members'))).toBe(2)
  expect(stepsOutOfAdmin(trail('/', '/admin'))).toBe(1)
  // nothing outside Admin behind it: the link's own "/"
  expect(stepsOutOfAdmin(trail('/admin', '/admin/members'))).toBe(0)
  // a computer: the entry before, else the link
  expect(stepsOutOfAdmin({ idx: 3 })).toBe(1)
  expect(stepsOutOfAdmin({ idx: 0 })).toBe(0)
  expect(stepsOutOfAdmin(null)).toBe(0)
})

describe('the first-time card (firstWays)', () => {
  test('a passkey first, then texts; at most two buttons; the rest under Other ways', () => {
    expect(firstWays({ passkey: true, sms: true })).toEqual({ buttons: ['passkey', 'sms'], other: ['app'] })
    expect(firstWays({ passkey: true, sms: false })).toEqual({ buttons: ['passkey'], other: ['app', 'sms'] })
  })
  test('no passkey on this device: texts are the first button; neither: the authenticator app', () => {
    expect(firstWays({ passkey: false, sms: true })).toEqual({ buttons: ['sms'], other: ['app'] })
    expect(firstWays({ passkey: false, sms: false })).toEqual({ buttons: ['app'], other: ['sms'] })
  })
  test('a number that cannot be texted (+86, refused): the authenticator app first, then the passkey; texts under Other ways to try another number', () => {
    expect(firstWays({ passkey: true, sms: true, smsRefused: true })).toEqual({ buttons: ['app', 'passkey'], other: ['sms'] })
    expect(firstWays({ passkey: false, sms: true, smsRefused: true })).toEqual({ buttons: ['app'], other: ['sms'] })
  })
})
