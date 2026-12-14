// Passkeys in the phone app (passkey-v1, mobile/src/protocol.ts; docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md
// section 5, PR 6): which team the app offers it to, the Android module that turns WebAuthn on for the WebView, and the
// app listing the capability only where it can answer.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { IOS_WEBCREDENTIALS_LIVE, offersPasskey, PASSKEY_CAPABILITY, validConfig } from '../../mobile/src/protocol'

const ROOT = path.join(import.meta.dir, '../..')
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), 'utf8')
const ios = (origin: string, osVersion: string | number = '17.4', teamDomain: string | null = 'trina.app', iosLive = true) => offersPasskey({ platform: 'ios', osVersion, webAuthn: false, origin, teamDomain, iosLive })
const android = (origin: string, webAuthn = true) => offersPasskey({ platform: 'android', osVersion: 34, webAuthn, origin, teamDomain: 'trina.app' })

describe('offersPasskey', () => {
  test('iPhone: iOS 16 or later, a team on the hosted domain (the entitlement wildcard, one label deep)', () => {
    expect(ios('https://acme.trina.app')).toBe(true)
    expect(ios('https://ACME.trina.app')).toBe(true)
    expect(ios('https://acme.trina.app', '16.0')).toBe(true)
    expect(ios('https://acme.trina.app', '15.8')).toBe(false)
    expect(ios('https://acme.trina.app', 'x')).toBe(false)
    // a self-installed team's own domain cannot be in the entitlement
    expect(ios('https://team.example.com')).toBe(false)
    expect(ios('https://trina.app')).toBe(false)
    expect(ios('https://a.b.trina.app')).toBe(false)
    expect(ios('https://eviltrina.app')).toBe(false)
    expect(ios('https://acme.trina.app', '17', null)).toBe(false)
  })
  test('iPhone: not before the root apple-app-site-association lists the app under webcredentials (IOS_WEBCREDENTIALS_LIVE)', () => {
    expect(ios('https://acme.trina.app', '17.4', 'trina.app', false)).toBe(false)
    // as built: off until the Worker upload and the store build that turns it on (STORE-SUBMISSION.md)
    expect(offersPasskey({ platform: 'ios', osVersion: '17.4', webAuthn: false, origin: 'https://acme.trina.app', teamDomain: 'trina.app' })).toBe(IOS_WEBCREDENTIALS_LIVE)
    expect(IOS_WEBCREDENTIALS_LIVE).toBe(false)
    // Android has no such switch
    expect(offersPasskey({ platform: 'android', osVersion: 34, webAuthn: true, origin: 'https://acme.trina.app', teamDomain: 'trina.app', iosLive: false })).toBe(true)
  })
  test('Android: where the WebView can answer for the app, any https team host', () => {
    expect(android('https://acme.trina.app')).toBe(true)
    expect(android('https://team.example.com')).toBe(true)
    expect(android('https://acme.trina.app', false)).toBe(false)
  })
  test('never plain http, an address or a bare name', () => {
    for (const o of ['http://acme.trina.app', 'https://192.168.0.10', 'https://[::1]', 'https://localhost', 'not a url']) {
      expect(ios(o)).toBe(false)
      expect(android(o)).toBe(false)
    }
  })
  test('optional: a config with or without it is a mobile app', () => {
    const base = { protocol: 1, appVersion: '1.0.18', platform: 'android', nonce: '0'.repeat(64), generation: 1, capabilities: ['file-share-v1', 'external-oauth-v1'] }
    expect(validConfig(base)).toBe(true)
    expect(validConfig({ ...base, capabilities: [...base.capabilities, PASSKEY_CAPABILITY] })).toBe(true)
  })
})

describe('the app', () => {
  test('lists passkey-v1 only by offersPasskey, turns WebAuthn on at each Android load and loads the first page again once (the WebView reads it per document)', () => {
    const app = read('mobile/App.tsx')
    expect(app).toContain("requireOptionalNativeModule<WebPasskeyModule>('WebPasskey')")
    expect(app).toContain('...(passkeyFor(address.origin) ? [PASSKEY_CAPABILITY] : [])')
    expect(app).toMatch(/onLoadStart=\{event => \{[\s\S]{0,800}webPasskey\.enable\(\)\.then\(e => \{ if \(e\.turnedOn > 0\) web\.current\?\.reload\(\) \}/)
  })
  test('the Android module: androidx.webkit, the app mode (the answer carries the app origin the server accepts), feature-checked', () => {
    const kt = read('mobile/modules/web-passkey/android/src/main/java/app/trina/webpasskey/WebPasskeyModule.kt')
    expect(kt).toContain('WebViewFeature.isFeatureSupported(WebViewFeature.WEB_AUTHENTICATION)')
    expect(kt).toContain('WEB_AUTHENTICATION_SUPPORT_FOR_APP')
    // never the browser mode (that one is for apps Google lists as browsers)
    expect(kt).not.toContain('WEB_AUTHENTICATION_SUPPORT_FOR_BROWSER')
    expect(kt).toContain('mapOf("on" to on, "turnedOn" to turnedOn)')
    // the review: it says it turns on every WebView of the activity
    expect(kt).toContain('applies to EVERY WebView in the activity')
    expect(JSON.parse(read('mobile/modules/web-passkey/expo-module.config.json'))).toEqual({ platforms: ['android'], android: { modules: ['app.trina.webpasskey.WebPasskeyModule'] } })
    expect(read('mobile/modules/web-passkey/android/build.gradle')).toMatch(/androidx\.webkit:webkit:1\.(1[2-9]|[2-9]\d)/)
  })
  test('the web page offers a passkey in the phone app only when the app lists it', () => {
    const web = read('web/src/lib/passkey.ts')
    expect(web).toContain("if (w.kind === 'mobile' && w.mobilePasskeys === true) return 'platform'")
    expect(web).toContain('!!app?.capabilities.includes(PASSKEY_CAPABILITY)')
  })
})
