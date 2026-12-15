// Passkeys in the web app (server/src/auth/passkeys.ts, docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section
// 4): the browser's own navigator.credentials, no client library. The server's options come in their JSON form
// (base64url byte strings); the answer goes back the same way (PublicKeyCredential.toJSON()'s shape, written out here
// so browsers without toJSON work too).
//
// Where a passkey is offered (passkeySupported): the web app in a secure context on a host name (an address can't be a
// relying party), with a platform authenticator (Touch ID, Windows Hello, a phone's lock) or a phone nearby by QR code
// (the browser says it can). The desktop app (plan PR 5) offers one where it says the system's sheet answers (its
// bridge's `passkeys`: Touch ID in the signed Mac app, Windows) and Chromium reports a platform authenticator; never by a
// phone's QR code or a security key, which the app has no screen for (desktop/src/common/passkeys.ts). The phone app
// (plan PR 6) only when it lists passkey-v1 (mobile/src/protocol.ts: Android turned WebAuthn on for its WebView, the
// iPhone's entitlement names this host), and only the phone's own lock (a platform authenticator); an older app never
// offers one and opens on the next way.
import { clientKind, desktop } from './desktop'
import { mobileApp } from './mobile'
import { PASSKEY_CAPABILITY } from '../../../mobile/src/protocol'

type Where = { kind: 'web' | 'desktop' | 'mobile'; desktopPasskeys?: number; mobilePasskeys?: boolean }
/** Which answers count here, before asking the browser: none (no passkey offered at all), 'platform' (only a platform
 * authenticator: the desktop app, and the phone app that lists passkey-v1), 'any' (a platform authenticator or a phone
 * by QR code: a browser). */
export function passkeyReach(w: Where): 'none' | 'platform' | 'any' {
  if (w.kind === 'web') return 'any'
  if (w.kind === 'desktop' && (w.desktopPasskeys ?? 0) >= 1) return 'platform'
  if (w.kind === 'mobile' && w.mobilePasskeys === true) return 'platform'
  return 'none'
}
// Which device holds a passkey (docs/AGENTS/plan/20261215-1303-desktop-passkey-stepup.md). A passkey kept by a password
// manager (synced) is on every device of the person, a security key or a phone (roaming) comes to any computer; any
// other one is bound to the one authenticator that made it: Touch ID in the desktop app (its own keychain group, per team
// partition: desktop/src/common/passkeys.ts) or in one browser profile, Windows Hello. Chrome on the Mac where the app
// made one holds none, and asking it brought up its own "No passkeys" sheet over the step-up (owner QA 2026-12-15). So
// this browser or app keeps the ids of the passkeys it made or used (localStorage: per browser profile, and in the
// desktop app per team partition, the scope of its Touch ID store), and the step-up asks the system's sheet only where
// one of the person's passkeys can be.

const hereKey = (userId: string) => `mycel.passkeys.here.${userId}`
const HERE_MAX = 20

/** The credential ids of this person's passkeys made or used in this browser or app. */
export function passkeysHere(userId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(hereKey(userId)) ?? '[]')
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch { return [] }
}

/** A passkey was made or used here: the step-up asks for it here from now on. */
export function rememberPasskeyHere(userId: string, credentialId: string): void {
  if (!credentialId) return
  try {
    const ids = [credentialId, ...passkeysHere(userId).filter((x) => x !== credentialId)].slice(0, HERE_MAX)
    localStorage.setItem(hereKey(userId), JSON.stringify(ids))
  } catch { /* private window: the screen opens on the next way next time, "Use a passkey anyway" still works */ }
}

/**
 * One of the person's passkeys can answer here: one made or used in this browser or app (`madeHere`), or, in a browser,
 * a synced or roaming one (a phone by QR code, a security key, a password manager), or, in the phone app, a synced one
 * (its Credential Manager or iCloud Keychain). The desktop app answers only from its own Touch ID store, so there only
 * one it made.
 */
export function passkeyLikelyHere(o: { kind: 'web' | 'desktop' | 'mobile'; synced?: boolean; roaming?: boolean; madeHere: boolean }): boolean {
  if (o.madeHere) return true
  if (o.kind === 'web') return !!o.synced || !!o.roaming
  if (o.kind === 'mobile') return !!o.synced
  return false
}

/** passkeyLikelyHere for this page and person: `allowIds` (the server's allowCredentials, at the press) narrows "made
 * here" to the passkeys the person still has; `lastWasPasskey` (their last step-up here was a passkey) stands in for
 * passkeys made before this list was kept. */
export function passkeyHereFor(o: { userId: string; synced?: boolean; roaming?: boolean; allowIds?: string[]; lastWasPasskey?: boolean }): boolean {
  const known = passkeysHere(o.userId)
  const madeHere = known.length ? (o.allowIds ? o.allowIds.some((id) => known.includes(id)) : true) : !!o.lastWasPasskey
  return passkeyLikelyHere({ kind: clientKind(), synced: o.synced, roaming: o.roaming, madeHere })
}

/** The phone app on this page lists passkey-v1 (an app without it never offers a passkey). */
export const phonePasskeys = (app = mobileApp()): boolean => !!app?.capabilities.includes(PASSKEY_CAPABILITY)

/** What can go wrong at the OS sheet, in the words the screen needs: 'cancelled' (closed, timed out, not allowed: no
 * wrong try), 'exists' (this authenticator already holds a passkey of this person here), 'unsupported', 'failed'. */
export type PasskeyProblem = 'cancelled' | 'exists' | 'unsupported' | 'failed'
export class PasskeyError extends Error {
  constructor(readonly problem: PasskeyProblem) { super(problem) }
}

const fromB64u = (s: string): ArrayBuffer => {
  const b = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  const out = new Uint8Array(b.length)
  for (let i = 0; i < b.length; i++) out[i] = b.charCodeAt(i)
  return out.buffer
}
const toB64u = (buf: ArrayBuffer | ArrayBufferView): string => {
  const bytes = buf instanceof ArrayBuffer ? new Uint8Array(buf) : new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength)
  let s = ''
  for (const x of bytes) s += String.fromCharCode(x)
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

/** an address (IPv4, IPv6) as the page's host: no relying party there */
export const isAddressHost = (host: string): boolean => /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || host.includes(':') || host.startsWith('[')

let supported: Promise<boolean> | null = null
/** This browser can make and use a passkey for this page (cached for the page's life). */
export function passkeySupported(): Promise<boolean> {
  if (supported) return supported
  supported = (async () => {
    if (typeof window === 'undefined') return false
    const reach = passkeyReach({ kind: clientKind(), desktopPasskeys: desktop()?.passkeys, mobilePasskeys: phonePasskeys() })
    if (reach === 'none') return false
    if (!window.isSecureContext || typeof PublicKeyCredential === 'undefined' || !navigator.credentials?.create) return false
    if (isAddressHost(location.hostname)) return false
    try { if (await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) return true } catch { /* next */ }
    if (reach === 'platform') return false
    try {
      const caps = await (PublicKeyCredential as unknown as { getClientCapabilities?: () => Promise<Record<string, boolean>> }).getClientCapabilities?.()
      if (caps?.hybridTransport) return true
    } catch { /* none */ }
    return false
  })()
  return supported
}
/** tests: forget the cached answer */
export function resetPasskeySupport(): void { supported = null }

type Json = Record<string, unknown>
const problemOf = (e: unknown, creating: boolean): PasskeyProblem => {
  const name = (e as { name?: string } | null)?.name
  if (name === 'NotAllowedError' || name === 'AbortError') return 'cancelled'
  if (creating && name === 'InvalidStateError') return 'exists'
  if (name === 'NotSupportedError' || name === 'SecurityError') return 'unsupported'
  return 'failed'
}

/** navigator.credentials.create with the server's options; the new passkey in its JSON form. */
export async function createPasskey(options: Json): Promise<Json> {
  const o = options as { challenge: string; user: { id: string; name: string; displayName: string }; excludeCredentials?: { id: string; type: string; transports?: string[] }[] } & Json
  const publicKey = {
    ...o,
    challenge: fromB64u(o.challenge),
    user: { ...o.user, id: fromB64u(o.user.id) },
    excludeCredentials: (o.excludeCredentials ?? []).map((c) => ({ ...c, id: fromB64u(c.id) })),
  } as unknown as PublicKeyCredentialCreationOptions
  let cred: PublicKeyCredential | null
  try { cred = await navigator.credentials.create({ publicKey }) as PublicKeyCredential | null } catch (e) { throw new PasskeyError(problemOf(e, true)) }
  if (!cred) throw new PasskeyError('cancelled')
  const r = cred.response as AuthenticatorAttestationResponse
  const transports = typeof r.getTransports === 'function' ? r.getTransports() : []
  return {
    id: cred.id, rawId: toB64u(cred.rawId), type: 'public-key', clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment } : {}),
    response: { clientDataJSON: toB64u(r.clientDataJSON), attestationObject: toB64u(r.attestationObject), ...(transports.length ? { transports } : {}) },
  }
}

/** navigator.credentials.get with the server's options; the answer in its JSON form. */
export async function getPasskey(options: Json): Promise<Json> {
  const o = options as { challenge: string; allowCredentials?: { id: string; type: string; transports?: string[] }[] } & Json
  const publicKey = {
    ...o,
    challenge: fromB64u(o.challenge),
    allowCredentials: (o.allowCredentials ?? []).map((c) => ({ ...c, id: fromB64u(c.id) })),
  } as unknown as PublicKeyCredentialRequestOptions
  let cred: PublicKeyCredential | null
  try { cred = await navigator.credentials.get({ publicKey }) as PublicKeyCredential | null } catch (e) { throw new PasskeyError(problemOf(e, false)) }
  if (!cred) throw new PasskeyError('cancelled')
  const r = cred.response as AuthenticatorAssertionResponse
  return {
    id: cred.id, rawId: toB64u(cred.rawId), type: 'public-key', clientExtensionResults: cred.getClientExtensionResults?.() ?? {},
    ...(cred.authenticatorAttachment ? { authenticatorAttachment: cred.authenticatorAttachment } : {}),
    response: {
      clientDataJSON: toB64u(r.clientDataJSON), authenticatorData: toB64u(r.authenticatorData), signature: toB64u(r.signature),
      ...(r.userHandle && r.userHandle.byteLength ? { userHandle: toB64u(r.userHandle) } : {}),
    },
  }
}
