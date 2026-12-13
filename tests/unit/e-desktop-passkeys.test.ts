// Passkeys in the desktop app (desktop/src/common/passkeys.ts; docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 5, PR 5): which computers say the system's sheet answers, which Touch ID passkey answers when there are
// several, Touch ID set up first thing in whenReady with the keychain group the signed build's entitlement names, that
// entitlement only with the provisioning profile, and the team partition (where the trusted device and the app's own
// passkeys live) unchanged across updates and sign-outs.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { macWebAuthnGroup, PASSKEYS_BRIDGE_VERSION, passkeysVersion, webAuthnAccount } from '../../desktop/src/common/passkeys'
import { DESKTOP_APP_ID } from '../../desktop/src/common/app-id'
import { MAC_TEAM_ID } from '../../desktop/src/common/share-in'
import { partitionFor } from '../../desktop/src/common/teams'

const root = join(import.meta.dir, '../..')
const read = (p: string) => readFileSync(join(root, p), 'utf8')

describe('where the app offers passkeys', () => {
  test('Mac and Windows (the Microsoft Store build too) yes; Linux and the Mac App Store build no', () => {
    expect(passkeysVersion({ platform: 'darwin' })).toBe(PASSKEYS_BRIDGE_VERSION)
    expect(passkeysVersion({ platform: 'win32' })).toBe(PASSKEYS_BRIDGE_VERSION)
    expect(passkeysVersion({ platform: 'win32', mas: false })).toBe(1)
    expect(passkeysVersion({ platform: 'linux' })).toBe(0)
    expect(passkeysVersion({ platform: 'darwin', mas: true })).toBe(0)
  })

  test('the bridge carries it to the page only when it is on', () => {
    const main = read('desktop/src/main/main.ts')
    expect(main).toContain('passkeys: passkeysVersion({ platform: process.platform, mas: process.mas })')
    const preload = read('desktop/src/preload/app.ts')
    expect(preload).toContain("...(typeof info?.passkeys === 'number' && info.passkeys > 0 ? { passkeys: info.passkeys } : {})")
  })
})

describe('Touch ID with several passkeys for the page (select-webauthn-account)', () => {
  const team = ['https://acme.trina.app']
  const accounts = [{ credentialId: 'AAA' }, { credentialId: 'BBB' }]
  const ask = (o: Partial<Parameters<typeof webAuthnAccount>[0]> = {}) => ({ relyingPartyId: 'acme.trina.app', accounts, frameUrl: 'https://acme.trina.app/admin', topFrame: true, ...o })

  test('the team page\'s top frame, for its own host: one of the person\'s passkeys (the server checks which)', () => {
    expect(webAuthnAccount(ask(), team)).toBe('AAA')
    expect(webAuthnAccount(ask({ relyingPartyId: 'ACME.trina.app' }), team)).toBe('AAA')
  })

  test('anything else is cancelled', () => {
    expect(webAuthnAccount(ask({ topFrame: false }), team)).toBeUndefined()
    expect(webAuthnAccount(ask({ frameUrl: null }), team)).toBeUndefined()
    expect(webAuthnAccount(ask({ frameUrl: 'https://account.trina.app/phone-check' }), team)).toBeUndefined()
    expect(webAuthnAccount(ask({ frameUrl: 'not a url' }), team)).toBeUndefined()
    // another relying party (the parent domain, another team)
    expect(webAuthnAccount(ask({ relyingPartyId: 'trina.app' }), team)).toBeUndefined()
    expect(webAuthnAccount(ask({ relyingPartyId: 'other.trina.app' }), team)).toBeUndefined()
    expect(webAuthnAccount(ask({ accounts: [] }), team)).toBeUndefined()
    expect(webAuthnAccount(ask(), [])).toBeUndefined()
  })

  test('the team session answers every ask (Electron cancels an unanswered one), through webAuthnAccount', () => {
    const security = read('desktop/src/main/security.ts')
    const harden = security.slice(security.indexOf('export function hardenAppSession('), security.indexOf('/** Install the guards.'))
    expect(harden).toContain("ses.on('select-webauthn-account', (_e, d, callback) => {")
    expect(harden).toContain('webAuthnAccount({ relyingPartyId: d.relyingPartyId, accounts: d.accounts, frameUrl: frame?.url ?? null, topFrame: !!frame && frame.parent === null }, allowedOrigins())')
    expect(harden).toContain('callback(id)')
  })
})

describe('Touch ID set-up and the signed Mac build', () => {
  const group = macWebAuthnGroup(MAC_TEAM_ID, DESKTOP_APP_ID)

  test('the keychain group is the team- and app-prefixed one', () => {
    expect(group).toBe('YWW96288YY.com.treesoop.mycel.webauthn')
  })

  test('configureWebAuthn runs first in whenReady (before any session is made), not in the Mac App Store build', () => {
    const main = read('desktop/src/main/main.ts')
    const ready = main.slice(main.indexOf('  app.whenReady().then(async () => {'))
    const at = ready.indexOf('app.configureWebAuthn({ touchID: { keychainAccessGroup: macWebAuthnGroup(MAC_TEAM_ID, DESKTOP_APP_ID) } })')
    expect(at).toBeGreaterThan(0)
    expect(at).toBeLessThan(ready.indexOf("session.fromPartition('mycel-ui')"))
    expect(ready.slice(0, at)).toContain("if (process.platform === 'darwin' && !process.mas) {")
  })

  test('the passkeys entitlements: the group, the app id, and everything the plain build has', () => {
    const plain = read('desktop/build-resources/entitlements.mac.plist')
    const pk = read('desktop/build-resources/entitlements.mac.passkeys.plist')
    expect(pk).toContain(`<key>keychain-access-groups</key>\n\t<array>\n\t\t<string>${group}</string>\n\t</array>`)
    expect(pk).toContain(`<key>com.apple.application-identifier</key>\n\t<string>${MAC_TEAM_ID}.${DESKTOP_APP_ID}</string>`)
    for (const key of plain.match(/<key>[^<]+<\/key>/g) ?? []) expect(pk).toContain(key)
    expect(pk).toContain(`<string>${MAC_TEAM_ID}.${DESKTOP_APP_ID}</string>`)
    // never in the plain build: macOS would refuse to start an app claiming it without a profile
    expect(plain).not.toContain('keychain-access-groups')
    expect(pk).not.toContain('app-sandbox')
  })

  test('the Developer ID build signs with it only together with the provisioning profile', () => {
    const cfg = read('desktop/electron-builder.devid.config.ts')
    expect(cfg).toContain("entitlements: PROFILE ? 'build-resources/entitlements.mac.passkeys.plist' : 'build-resources/entitlements.mac.plist',")
    expect(cfg).toContain('...(PROFILE ? { provisioningProfile: PROFILE } : {}),')
    // the release check refuses the group without the profile, and the profile without the group
    const check = read('scripts/release/mac-app.ts')
    expect(check).toContain('checkPasskeys(app, ent)')
    expect(check).toContain('const group = macWebAuthnGroup(TEAM_ID, DESKTOP_APP_ID)')
  })
})

describe('the team partition keeps the app\'s passkeys and the trusted device', () => {
  test('one fixed name per team (a new name would lose both: Touch ID keys are per partition)', () => {
    expect(partitionFor('t1', 'app')).toBe('persist:team-t1')
  })

  test('only removing the team clears it; a sign-out clears the in-app browser only', () => {
    const win = read('desktop/src/main/app-window.ts')
    const clears = win.match(/clearSessionData\(session\.fromPartition\(partitionFor\([^)]*\)\)/g) ?? []
    expect(clears).toEqual(["clearSessionData(session.fromPartition(partitionFor(id, kind))", "clearSessionData(session.fromPartition(partitionFor(teamId, 'browser'))"])
    expect(win).toContain("(['app', 'browser'] as const).map((kind) => clearSessionData(session.fromPartition(partitionFor(id, kind)), `team ${id} ${kind}`))")
  })
})
