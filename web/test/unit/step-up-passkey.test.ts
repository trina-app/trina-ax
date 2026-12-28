// Passkeys in the step-up (lib/stepUp.ts, lib/passkey.ts, components/stepup/Passkey.tsx;
// docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md sections 3 and 4): a passkey is the first way offered and
// where the screen opens, except where this browser can't use one; it counts as a method; an address can't have one;
// the desktop app offers one only where its system sheet answers (plan PR 5), the phone app only when it lists passkey-v1
// (PR 6); the OS sheet's answer goes to the server in its
// JSON form, base64url, and a closed sheet is "cancelled", not a wrong try.
import { afterEach, describe, expect, test } from 'bun:test'
import { firstStepUpView, hasStepUpMethod, passkeyOnlyWay, stepUpMethods, type StepUpState } from '../../src/lib/stepUp'
import { createPasskey, getPasskey, isAddressHost, PasskeyError, passkeyHereFor, passkeyLikelyHere, passkeyReach, passkeysHere, phonePasskeys, rememberPasskeyHere } from '../../src/lib/passkey'

const state = (o: Partial<StepUpState> = {}): StepUpState => ({
  verified: false, methods: { totp: false, google: false }, googleLinked: false, recoveryLeft: 0, ...o,
})

describe('the order of the ways', () => {
  test('a passkey counts as a method and comes first; recovery codes follow it', () => {
    const s = state({ methods: { totp: true, google: false, passkey: true }, googleLinked: true, sms: { last4: '1234', paused: false } })
    expect(hasStepUpMethod(state({ methods: { totp: false, google: false, passkey: true } }))).toBe(true)
    expect(stepUpMethods(s)).toEqual(['passkey', 'google', 'totp', 'sms', 'recovery'])
    expect(stepUpMethods(state({ methods: { totp: false, google: false, passkey: true } }))).toEqual(['passkey', 'recovery'])
  })

  test('the screen opens on the passkey, the one used last, or the next way where this browser can\'t use it', () => {
    const s = state({ methods: { totp: true, google: false, passkey: true } })
    expect(firstStepUpView(s, null)).toBe('passkey')
    expect(firstStepUpView(s, 'totp')).toBe('totp')
    expect(firstStepUpView(s, null, false)).toBe('totp')
    expect(firstStepUpView(s, 'passkey', false)).toBe('totp')
    // a passkey alone on a browser that can't use it: the recovery code
    expect(firstStepUpView(state({ methods: { totp: false, google: false, passkey: true } }), null, false)).toBe('recovery')
  })

  test('a passkey not known here: the next way; but a passkey that is the only way stays first (never a recovery code)', () => {
    const both = state({ methods: { totp: true, google: false, passkey: true }, recoveryLeft: 10 })
    expect(firstStepUpView(both, null, true, false)).toBe('totp')
    expect(firstStepUpView(both, 'passkey', true, false)).toBe('totp')
    expect(passkeyOnlyWay(both)).toBe(false)
    // review of #1516: the passkey alone, a browser that can use passkeys, none known here: the passkey ("anyway")
    const only = state({ methods: { totp: false, google: false, passkey: true }, recoveryLeft: 10 })
    expect(firstStepUpView(only, null, true, false)).toBe('passkey')
    expect(passkeyOnlyWay(only)).toBe(true)
    // the browser can't use passkeys at all: the recovery code
    expect(firstStepUpView(only, null, false, false)).toBe('recovery')
    // a paused text number is no way to open on: the passkey stays the only one
    const paused = state({ methods: { totp: false, google: false, passkey: true }, sms: { last4: '1234', paused: true }, recoveryLeft: 10 })
    expect(firstStepUpView(paused, null, true, false)).toBe('passkey')
    expect(passkeyOnlyWay(paused)).toBe(true)
  })
})

describe('lib/passkey', () => {
  test('the phone app: only a platform authenticator (the phone\'s own lock), and only when it lists passkey-v1', () => {
    const app = (capabilities: string[]) => ({ protocol: 1, appVersion: '1.0.18', platform: 'android', nonce: '0'.repeat(64), generation: 1, capabilities: ['file-share-v1', 'external-oauth-v1', ...capabilities] }) as never
    expect(phonePasskeys(null)).toBe(false)
    expect(phonePasskeys(app([]))).toBe(false)
    expect(phonePasskeys(app(['passkey-v1']))).toBe(true)
    expect(passkeyReach({ kind: 'mobile', mobilePasskeys: true })).toBe('platform')
    expect(passkeyReach({ kind: 'mobile', mobilePasskeys: false })).toBe('none')
    // the flag of one kind never opens another
    expect(passkeyReach({ kind: 'desktop', mobilePasskeys: true })).toBe('none')
    expect(passkeyReach({ kind: 'mobile', desktopPasskeys: 1 })).toBe('none')
  })

  const real = (globalThis as { navigator?: unknown }).navigator
  afterEach(() => { Object.defineProperty(globalThis, 'navigator', { value: real, configurable: true }) })
  const withCredentials = (c: { create?: (o: unknown) => Promise<unknown>; get?: (o: unknown) => Promise<unknown> }) =>
    Object.defineProperty(globalThis, 'navigator', { value: { credentials: c, userAgent: 'test' }, configurable: true })
  const buf = (...b: number[]) => new Uint8Array(b).buffer

  test('where a passkey can come from: a browser any way, the desktop app only its system sheet and only when it says so, the phone app none without passkey-v1', () => {
    expect(passkeyReach({ kind: 'web' })).toBe('any')
    expect(passkeyReach({ kind: 'desktop', desktopPasskeys: 1 })).toBe('platform')
    // Linux, the Mac App Store build, a desktop app from before PR 5
    expect(passkeyReach({ kind: 'desktop', desktopPasskeys: 0 })).toBe('none')
    expect(passkeyReach({ kind: 'desktop' })).toBe('none')
    expect(passkeyReach({ kind: 'mobile' })).toBe('none')
  })

  test('an address is no relying party', () => {
    expect(isAddressHost('127.0.0.1')).toBe(true)
    expect(isAddressHost('::1')).toBe(true)
    expect(isAddressHost('[::1]')).toBe(true)
    expect(isAddressHost('acme.trina.app')).toBe(false)
    expect(isAddressHost('localhost')).toBe(false)
  })

  test('create: the options\' byte strings go in as bytes; the answer comes back base64url with its transports', async () => {
    let seen: any = null
    withCredentials({ create: async (o) => {
      seen = o
      return { id: 'AQI', rawId: buf(1, 2), type: 'public-key', authenticatorAttachment: 'platform', getClientExtensionResults: () => ({}),
        response: { clientDataJSON: buf(123, 125), attestationObject: buf(250, 251), getTransports: () => ['internal', 'hybrid'] } }
    } })
    const out = await createPasskey({ challenge: 'AAEC', rp: { id: 'acme.trina.app', name: 'Acme' }, user: { id: '_-8', name: 'olga', displayName: 'Olga' }, excludeCredentials: [{ id: 'AQI', type: 'public-key' }] })
    expect(new Uint8Array(seen.publicKey.challenge)).toEqual(new Uint8Array([0, 1, 2]))
    expect(new Uint8Array(seen.publicKey.user.id)).toEqual(new Uint8Array([255, 239]))
    expect(new Uint8Array(seen.publicKey.excludeCredentials[0].id)).toEqual(new Uint8Array([1, 2]))
    expect(seen.publicKey.rp).toEqual({ id: 'acme.trina.app', name: 'Acme' })
    expect(out).toEqual({ id: 'AQI', rawId: 'AQI', type: 'public-key', clientExtensionResults: {}, authenticatorAttachment: 'platform', response: { clientDataJSON: 'e30', attestationObject: '-vs', transports: ['internal', 'hybrid'] } })
  })

  test('get: the answer with its user handle (none when empty)', async () => {
    withCredentials({ get: async () => ({ id: 'AQI', rawId: buf(1, 2), type: 'public-key', getClientExtensionResults: () => ({}),
      response: { clientDataJSON: buf(123, 125), authenticatorData: buf(1), signature: buf(2), userHandle: buf() } }) })
    const out = await getPasskey({ challenge: 'AAEC', rpId: 'acme.trina.app', allowCredentials: [{ id: 'AQI', type: 'public-key' }] })
    expect(out).toEqual({ id: 'AQI', rawId: 'AQI', type: 'public-key', clientExtensionResults: {}, response: { clientDataJSON: 'e30', authenticatorData: 'AQ', signature: 'Ag' } })
  })

  test('a closed sheet is cancelled (no wrong try); a passkey already on this device is "exists"', async () => {
    const fail = (name: string) => async () => { throw Object.assign(new Error(name), { name }) }
    withCredentials({ create: fail('NotAllowedError'), get: fail('NotAllowedError') })
    await expect(getPasskey({ challenge: 'AA' })).rejects.toEqual(new PasskeyError('cancelled'))
    withCredentials({ create: fail('InvalidStateError') })
    await expect(createPasskey({ challenge: 'AA', user: { id: 'AA', name: 'o', displayName: 'o' } })).rejects.toMatchObject({ problem: 'exists' })
    withCredentials({ create: fail('NotSupportedError') })
    await expect(createPasskey({ challenge: 'AA', user: { id: 'AA', name: 'o', displayName: 'o' } })).rejects.toMatchObject({ problem: 'unsupported' })
    withCredentials({ get: async () => null })
    await expect(getPasskey({ challenge: 'AA' })).rejects.toMatchObject({ problem: 'cancelled' })
  })
})

// docs/AGENTS/plan/20261215-1303-desktop-passkey-stepup.md: owner QA 2026-12-15, a Touch ID passkey made in the desktop
// app (device-bound, the app's own keychain group) was asked for in Chrome on the same Mac, which showed its own "No
// passkeys" sheet over the step-up. The system sheet is asked only where one of the person's passkeys can be.
describe('where a passkey can be', () => {
  const realStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  const memory = () => {
    const m = new Map<string, string>()
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: {
      getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, String(v)) }, removeItem: (k: string) => { m.delete(k) },
    } })
  }
  afterEach(() => {
    if (realStorage) Object.defineProperty(globalThis, 'localStorage', realStorage)
    else Reflect.deleteProperty(globalThis, 'localStorage')
  })

  test('a passkey made elsewhere and bound to that device is not here; a synced or roaming one is, in a browser', () => {
    // the owner's case: Chrome, one Touch ID passkey the app made
    expect(passkeyLikelyHere({ kind: 'web', madeHere: false })).toBe(false)
    expect(passkeyLikelyHere({ kind: 'web', synced: true, madeHere: false })).toBe(true)
    expect(passkeyLikelyHere({ kind: 'web', roaming: true, madeHere: false })).toBe(true)
    expect(passkeyLikelyHere({ kind: 'web', madeHere: true })).toBe(true)
    // the desktop app answers only from its own Touch ID store: a synced or roaming one does not count there
    expect(passkeyLikelyHere({ kind: 'desktop', synced: true, roaming: true, madeHere: false })).toBe(false)
    expect(passkeyLikelyHere({ kind: 'desktop', madeHere: true })).toBe(true)
    // the phone app: its own lock and the password manager it syncs with
    expect(passkeyLikelyHere({ kind: 'mobile', synced: true, madeHere: false })).toBe(true)
    expect(passkeyLikelyHere({ kind: 'mobile', roaming: true, madeHere: false })).toBe(false)
  })

  test('the ids made or used here, per person, newest first, at most 20; at the press only the ones the server still lists', () => {
    memory()
    expect(passkeysHere('u1')).toEqual([])
    expect(passkeyHereFor({ userId: 'u1' })).toBe(false)
    // made before this list was kept: the last step-up here was a passkey
    expect(passkeyHereFor({ userId: 'u1', lastWasPasskey: true })).toBe(true)
    rememberPasskeyHere('u1', 'AAA')
    rememberPasskeyHere('u1', 'BBB')
    rememberPasskeyHere('u1', 'AAA')
    expect(passkeysHere('u1')).toEqual(['AAA', 'BBB'])
    expect(passkeysHere('u2')).toEqual([])
    expect(passkeyHereFor({ userId: 'u1' })).toBe(true)
    expect(passkeyHereFor({ userId: 'u1', allowIds: ['BBB', 'CCC'] })).toBe(true)
    // the one made here was removed since: not here, even if a step-up here once used it
    expect(passkeyHereFor({ userId: 'u1', allowIds: ['CCC'], lastWasPasskey: true })).toBe(false)
    expect(passkeyHereFor({ userId: 'u1', allowIds: ['CCC'], synced: true })).toBe(true)
    for (let i = 0; i < 25; i++) rememberPasskeyHere('u1', `id${i}`)
    expect(passkeysHere('u1')).toHaveLength(20)
    expect(passkeysHere('u1')[0]).toBe('id24')
  })

  test('storage that throws (a private window) is no list, never an error', () => {
    Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: { getItem: () => { throw new Error('no') }, setItem: () => { throw new Error('no') } } })
    expect(passkeysHere('u1')).toEqual([])
    expect(() => rememberPasskeyHere('u1', 'AAA')).not.toThrow()
  })
})
