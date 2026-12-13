// Passkeys in the desktop app (the admin step-up, docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 5,
// plan PR 5). The team page runs WebAuthn itself (navigator.credentials, web/src/lib/passkey.ts) at the team's real
// https origin; the app only lets the system's own sheet answer it:
//   - Windows: Chromium hands the request to Windows' own security window (webauthn.dll). Measured on the Windows QA PC
//     (Windows 11, Electron 44.11.6, 2026-12-14): Electron answers isUserVerifyingPlatformAuthenticatorAvailable() false
//     although Edge on the same PC says true, and its window offers only a phone or a security key, not Windows Hello.
//     So today the page offers no passkey there and opens on the next way; the day Electron reports Windows Hello, the
//     same page offers it with no change here.
//   - Mac: Touch ID answers only after app.configureWebAuthn (main.ts), and only in an app signed with the keychain
//     group below in its `keychain-access-groups` entitlement (a restricted entitlement: the Developer ID build carries
//     it with its provisioning profile, electron-builder.devid.config.ts). Elsewhere (an unsigned dmg, a dev run, a Mac
//     without Touch ID) Chromium says no platform authenticator, so the page offers the next way. Passkeys made here
//     stay on this Mac (Secure Enclave), separate from Safari's or Chrome's, and per team partition.
//   - Linux: no system authenticator, and Electron has no screen for a security key's PIN or a phone's QR code, so the
//     app offers none (the card opens on "Text me a code").
// The page learns whether to look at all from the bridge's `passkeys` (shared/src/desktop-bridge.ts); it then trusts
// only isUserVerifyingPlatformAuthenticatorAvailable(), never Chromium's "hybrid" answer (no QR screen in this app).

/** the bridge's `passkeys`: 1 = this app hands the page's passkey requests to the system's own sheet */
export const PASSKEYS_BRIDGE_VERSION = 1

/** what the bridge says on this computer: Mac and Windows yes (the page still asks Chromium whether a platform
 * authenticator is there: the signed Mac app with Touch ID, Windows once Electron reports Windows Hello), Linux and the
 * Mac App Store build (sandboxed, another keychain, no updates since 0.4.0) no */
export function passkeysVersion(p: { platform: string; mas?: boolean }): number {
  if (p.platform === 'win32') return PASSKEYS_BRIDGE_VERSION
  if (p.platform === 'darwin' && !p.mas) return PASSKEYS_BRIDGE_VERSION
  return 0
}

/** the keychain access group Touch ID passkeys are kept under; the same string is in the Developer ID build's
 * `keychain-access-groups` entitlement (build-resources/entitlements.mac.passkeys.plist; a unit test compares them) */
export function macWebAuthnGroup(teamId: string, appId: string): string {
  return `${teamId}.${appId}.webauthn`
}

export type WebAuthnAccountAsk = {
  relyingPartyId: string
  accounts: { credentialId: string }[]
  /** the asking frame's address, and whether it is the page's top frame (null: the frame went away) */
  frameUrl: string | null
  topFrame: boolean
}

/**
 * Electron's `select-webauthn-account` (Touch ID found more than one passkey for the site): which one answers, or
 * undefined to cancel (the page then gets NotAllowedError, "cancelled", no wrong try). Only the team page's top frame
 * on a team origin, for its own host as relying party: the step-up names the person's own passkeys
 * (allowCredentials), so any one of them is theirs and the server checks which it got. Anything else is cancelled.
 */
export function webAuthnAccount(ask: WebAuthnAccountAsk, allowedOrigins: readonly string[]): string | undefined {
  if (!ask.topFrame || !ask.frameUrl || !ask.accounts.length) return undefined
  let url: URL
  try {
    url = new URL(ask.frameUrl)
  } catch {
    return undefined
  }
  if (!allowedOrigins.includes(url.origin)) return undefined
  if (ask.relyingPartyId.toLowerCase() !== url.hostname.toLowerCase()) return undefined
  // The step-up always sends allowCredentials (the person's own passkeys, server/src/auth/passkeys.ts), so every account
  // listed is theirs and the server verifies the one that answers. A discoverable request (no allowCredentials, which
  // the team page never makes) would list every passkey this partition holds for the host, someone else's included if
  // two people used this app: the first is still only a choice of key, never a sign-in, since the step-up is for the
  // person already signed in and the server refuses a passkey that is not theirs.
  return ask.accounts[0].credentialId
}
