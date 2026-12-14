// Passkeys in the real app (desktop/src/common/passkeys.ts; docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 5): the team page's bridge says whether the system's passkey sheet answers it (Mac and Windows yes, Linux
// no), and what Chromium answers about a platform authenticator, which decides whether the step-up card offers "Use a
// passkey" (web/src/lib/passkey.ts passkeySupported). This build is unsigned, so on a Mac Touch ID has no keychain
// group and the card opens on its next way; the ceremony itself runs in rtc-native.spec.ts (a stand-in authenticator
// under the team rules), and a real Touch ID / Windows Hello sheet by hand (the plan's Result).
import { expect, test } from '@playwright/test'
import { ACME, addTeam, close, launch, newUserData, stopLeftoverApps } from './helpers'

stopLeftoverApps()

test('the team page learns whether this app hands passkeys to the system, and Chromium says whether one is there', async () => {
  const app = await launch(newUserData())
  try {
    const page = await addTeam(app, new URL(ACME).host, ACME)
    const seen = await page.evaluate(async () => ({
      passkeys: (window as any).mycelDesktop?.passkeys ?? null,
      platform: (window as any).mycelDesktop?.platform,
      secure: window.isSecureContext,
      uvpaa: await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
    }))
    console.log('passkeys in the app:', JSON.stringify(seen))
    expect(seen.platform).toBe(process.platform)
    expect(seen.secure).toBe(true)
    if (process.platform === 'linux') expect(seen.passkeys).toBeNull()
    else expect(seen.passkeys).toBe(1)
    // unsigned Mac build: no keychain group, no Touch ID; Linux: none; Windows: Electron 44 reports no Windows Hello
    // (the QA PC, 2026-12-14, common/passkeys.ts). Every one opens the card on its next way today.
    expect(seen.uvpaa).toBe(false)
  } finally { await close(app) }
})
