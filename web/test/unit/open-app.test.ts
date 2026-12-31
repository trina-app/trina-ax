// "Continue in the Mac app" (lib/open-app.ts; docs/decisions/20261116-desktop-first-onboarding.md): who gets /open-app
// after setup and the files line, the link the button opens, and the code read from /app-signin's address.
import { describe, expect, test } from 'bun:test'
import { appLinkOpens } from '@mycel/shared/team-link'
import { afterSetupPath, APP_SETUP_PATH, appComputer, appSignInHref, connectAppReturn, desktopDownloadHref, openAppLinePaste, openAppLineShown, readAppSetupClaim, readAppSignInCode, readConnectApp, takeAppSetupClaim, type AppSetupClaimStore } from '../../src/lib/open-app'
import { openInAppHref, pageOpenInAppHref } from '../../src/lib/team-link'

const HTTPS = 'https://acme.trina.app'
const CODE = 'Zm9vYmFyYmF6cXV4MDEyMzQ1Njc4OWFiY2RlZmdoaWo'

describe('who is offered the desktop app', () => {
  test('a web browser on a Mac, Windows or Linux PC, on an https team', () => {
    expect(appComputer({ platform: 'mac', client: 'web', origin: HTTPS })).toBe('mac')
    expect(appComputer({ platform: 'windows', client: 'web', origin: HTTPS })).toBe('windows')
    // QA TC-5352 / TC-5072: a Linux browser was sent from /open-app to Home and could not hand back to the app
    expect(appComputer({ platform: 'linux', client: 'web', origin: HTTPS })).toBe('linux')
    expect(appComputer({ platform: 'windows', client: 'web', origin: 'https://192.168.0.10:8443' })).toBe('windows')
  })
  // Windows WSL QA 2026-11-28: "Windows 앱에서 계속" at http://127.0.0.1:47820 could never work, the app refuses a link
  // to this computer's own address (desktop readDesktopLink, the same shared appLinkOpens)
  test('never at this computer\'s own address (127.0.0.1, localhost, ::1), http or https', () => {
    for (const origin of ['http://127.0.0.1:47820', 'http://127.0.0.1:19143', 'http://localhost:5173', 'http://[::1]:47820', 'https://localhost', 'https://127.0.0.1:8443', 'https://[::1]', 'http://acme.localhost:19100', 'https://[::ffff:127.0.0.1]'])
      for (const platform of ['mac', 'windows', 'linux'] as const) {
        expect({ origin, platform, c: appComputer({ platform, client: 'web', origin }) }).toEqual({ origin, platform, c: null })
        expect(afterSetupPath({ platform, client: 'web', origin })).toBe('/welcome')
        expect(openAppLineShown({ platform, client: 'web', origin, guest: false })).toBe(false)
      }
  })
  test('the web offers the app exactly where the desktop app opens the link (one shared rule)', () => {
    for (const origin of [HTTPS, 'https://192.168.0.10:8443', 'http://acme.example.com', 'http://127.0.0.1:47820', 'https://localhost', 'https://[::1]:8443', 'null', ''])
      expect({ origin, offered: appComputer({ platform: 'mac', client: 'web', origin }) !== null }).toEqual({ origin, offered: appLinkOpens(origin) })
  })
  test('the files line at this computer\'s own address says to paste the address in the app instead (Mac, Windows, Linux)', () => {
    const LOCAL = 'http://127.0.0.1:47820'
    expect(openAppLinePaste({ platform: 'windows', client: 'web', origin: LOCAL, guest: false })).toBe(true)
    expect(openAppLinePaste({ platform: 'mac', client: 'web', origin: 'http://localhost:5173', guest: false })).toBe(true)
    expect(openAppLinePaste({ platform: 'linux', client: 'web', origin: LOCAL, guest: false })).toBe(true)
    // not where the link works, never a guest, never inside our apps, not plain http elsewhere
    expect(openAppLinePaste({ platform: 'windows', client: 'web', origin: HTTPS, guest: false })).toBe(false)
    expect(openAppLinePaste({ platform: 'windows', client: 'web', origin: LOCAL, guest: true })).toBe(false)
    expect(openAppLinePaste({ platform: 'windows', client: 'desktop', origin: LOCAL, guest: false })).toBe(false)
    expect(openAppLinePaste({ platform: 'ios', client: 'web', origin: LOCAL, guest: false })).toBe(false)
    expect(openAppLinePaste({ platform: 'mac', client: 'web', origin: 'http://team.example.lan', guest: false })).toBe(false)
  })
  test('no link to this computer\'s own address on a computer (the join pages\' "Open the app", the title menus)', () => {
    for (const platform of ['mac', 'windows', 'linux'] as const) {
      expect(openInAppHref({ scheme: 'trina-ax', origin: 'http://127.0.0.1:47820', path: '/invite/abc', platform, androidPackage: '' })).toBeNull()
      expect(pageOpenInAppHref({ scheme: 'trina-ax', origin: 'https://127.0.0.1', path: '/c/abc', platform, client: 'web', phone: false })).toBeNull()
      expect(openInAppHref({ scheme: 'trina-ax', origin: HTTPS, path: '/invite/abc', platform, androidPackage: '' })).toBe(`trina-ax://open?url=${encodeURIComponent(`${HTTPS}/invite/abc`)}`)
    }
    expect(appSignInHref({ scheme: 'trina-ax', origin: 'http://127.0.0.1:47820', code: CODE, computer: 'windows' })).toBeNull()
    // a plain-http LAN address: the app always refused it as insecure, so "앱에서 열기" under the join form is gone there too
    for (const origin of ['http://192.168.0.10:47820', 'http://team.example.lan'])
      for (const platform of ['mac', 'windows', 'linux'] as const)
        expect({ origin, platform, href: openInAppHref({ scheme: 'trina-ax', origin, path: '/invite/abc', platform, androidPackage: '' }) }).toEqual({ origin, platform, href: null })
  })
  test('never inside our apps, on a phone, on another system, or on a plain-http team the app cannot open', () => {
    expect(appComputer({ platform: 'mac', client: 'desktop', origin: HTTPS })).toBeNull()
    expect(appComputer({ platform: 'linux', client: 'desktop', origin: HTTPS })).toBeNull()
    expect(appComputer({ platform: 'linux', client: 'web', origin: 'http://team.example.lan' })).toBeNull()
    expect(appComputer({ platform: 'windows', client: 'desktop', origin: HTTPS })).toBeNull()
    expect(appComputer({ platform: 'ios', client: 'mobile', origin: HTTPS })).toBeNull()
    expect(appComputer({ platform: 'ios', client: 'web', origin: HTTPS })).toBeNull()
    expect(appComputer({ platform: 'android', client: 'web', origin: HTTPS })).toBeNull()
    expect(appComputer({ platform: 'other', client: 'web', origin: HTTPS })).toBeNull()
    expect(appComputer({ platform: 'mac', client: 'web', origin: 'http://team.example.lan' })).toBeNull()
    expect(appComputer({ platform: 'mac', client: 'web', origin: 'null' })).toBeNull()
  })
  test('after setup: /open-app on such a computer, else the welcome steps', () => {
    expect(afterSetupPath({ platform: 'mac', client: 'web', origin: HTTPS })).toBe('/open-app')
    expect(afterSetupPath({ platform: 'windows', client: 'web', origin: HTTPS })).toBe('/open-app')
    expect(afterSetupPath({ platform: 'linux', client: 'web', origin: HTTPS })).toBe('/open-app')
    expect(afterSetupPath({ platform: 'mac', client: 'desktop', origin: HTTPS })).toBe('/welcome')
    expect(afterSetupPath({ platform: 'android', client: 'web', origin: HTTPS })).toBe('/welcome')
    expect(afterSetupPath({ platform: 'other', client: 'web', origin: HTTPS })).toBe('/welcome')
  })
  test('the files line: Mac, Windows and Linux browsers, never for a guest', () => {
    expect(openAppLineShown({ platform: 'mac', client: 'web', origin: HTTPS, guest: false })).toBe(true)
    expect(openAppLineShown({ platform: 'windows', client: 'web', origin: HTTPS, guest: false })).toBe(true)
    // Linux too: the Linux app finds work files since 2026-12-03
    expect(openAppLineShown({ platform: 'linux', client: 'web', origin: HTTPS, guest: false })).toBe(true)
    expect(openAppLineShown({ platform: 'mac', client: 'web', origin: HTTPS, guest: true })).toBe(false)
    expect(openAppLineShown({ platform: 'ios', client: 'web', origin: HTTPS, guest: false })).toBe(false)
    expect(openAppLineShown({ platform: 'windows', client: 'desktop', origin: HTTPS, guest: false })).toBe(false)
  })
})

describe('the link and the code', () => {
  test('the button opens <scheme>://open?url=<team>/app-signin#c=<code>, the code only in the fragment', () => {
    const href = appSignInHref({ scheme: 'trina-ax', origin: HTTPS, code: CODE, computer: 'mac' })!
    expect(href).toBe(`trina-ax://open?url=${encodeURIComponent(`${HTTPS}/app-signin#c=${CODE}`)}`)
    const inner = new URL(new URL(href).searchParams.get('url')!)
    expect(inner.pathname).toBe('/app-signin')
    expect(inner.search).toBe('')
    expect(inner.hash).toBe(`#c=${CODE}`)
    expect(appSignInHref({ scheme: 'trina-ax', origin: HTTPS, code: CODE, computer: 'windows' })).toBe(href)
    // the sign-in hand-back on Linux (QA TC-5072): the same link, answered by the .deb's link handler
    expect(appSignInHref({ scheme: 'trina-ax', origin: HTTPS, code: CODE, computer: 'linux' })).toBe(href)
  })
  test('/app-signin reads exactly #c=<43 characters>, with &v=<43 characters> when the app asked itself', () => {
    expect(readAppSignInCode(`#c=${CODE}`)).toEqual({ code: CODE })
    expect(readAppSignInCode(`#c=${CODE}&v=${CODE}`)).toEqual({ code: CODE, verifier: CODE })
    for (const h of [`#c=${CODE}&v=`, `#c=${CODE}&v=${CODE}x`, `#v=${CODE}&c=${CODE}`, `#c=${CODE}&v=${CODE}&x=1`, '', '#', `#c=${CODE}x`, `#c=${CODE.slice(1)}`, `#c=${CODE}&x=1`, `#x=1&c=${CODE}`, `#c=${CODE.slice(0, 42)}!`]) expect(readAppSignInCode(h)).toBeNull()
  })
  test('/connect-app reads exactly the app\'s state, port and challenge; the code goes only to this computer', () => {
    const q = (o: Record<string, string>) => `?${new URLSearchParams({ state: CODE, port: '50123', challenge: CODE, ...o })}`
    const ask = readConnectApp(q({}))!
    expect(ask).toEqual({ state: CODE, port: 50123, challenge: CODE })
    for (const bad of [q({ port: '80' }), q({ port: '70000' }), q({ port: '5012x' }), q({ port: '050123' }), q({ state: 'x' }), q({ challenge: '' }), q({ x: '1' }), `${q({})}&port=50124`, `?state=${CODE}&port=50123`, '']) expect(readConnectApp(bad)).toBeNull()
    const u = new URL(connectAppReturn(ask, CODE, 'acme.trina.app'))
    expect([u.origin, u.pathname, Object.fromEntries(u.searchParams)]).toEqual(['http://127.0.0.1:50123', '/app-callback', { state: CODE, code: CODE, team: 'acme.trina.app' }])
  })
  test('the download page is told the team, a store listing is not', () => {
    const links = { page: 'https://ax.trina.app/download', mac: '', windows: '' }
    expect(desktopDownloadHref('mac', links, HTTPS)).toBe('https://ax.trina.app/download?team=acme.trina.app')
    expect(desktopDownloadHref('mac', { ...links, mac: 'https://apps.apple.com/x' }, HTTPS)).toBe('https://apps.apple.com/x')
    expect(desktopDownloadHref('mac', links, 'http://192.168.0.10')).toBe(links.page)
    expect(desktopDownloadHref('mac', { ...links, page: '' }, HTTPS)).toBeNull()
  })
  test('/app-setup (a team made from the desktop app) reads exactly #c=<43 characters>', () => {
    expect(APP_SETUP_PATH).toBe('/app-setup')
    expect(readAppSetupClaim(`#c=${CODE}`)).toBe(CODE)
    for (const h of ['', '#', `#c=${CODE}x`, `#c=${CODE.slice(1)}`, `#c=${CODE}&x=1`, `#x=1&c=${CODE}`, `#c=${CODE.slice(0, 42)}!`]) expect(readAppSetupClaim(h)).toBeNull()
  })
  // QA 0202: a reload showed "This link has expired" (the claim was out of the address), and a claim the app sent again
  // into the page on screen was never read (the page kept its first one, which the new claim had revoked)
  test('/app-setup keeps its claim for a reload of the tab; a newer claim in the address replaces it', () => {
    const box: { kept: string | null } = { kept: null }
    const store: AppSetupClaimStore = { get: () => box.kept, set: (c) => { box.kept = c }, remove: () => { box.kept = null } }
    const NEWER = CODE.slice(1) + 'A'
    expect(takeAppSetupClaim(`#c=${CODE}`, store)).toBe(CODE)
    expect(box.kept).toBe(CODE)
    // the reload: no fragment, the kept claim
    expect(takeAppSetupClaim('', store)).toBe(CODE)
    // the app opened the team again: the new claim wins and is the one kept
    expect(takeAppSetupClaim(`#c=${NEWER}`, store)).toBe(NEWER)
    expect(takeAppSetupClaim('', store)).toBe(NEWER)
    // used or refused: nothing to go on with
    store.remove()
    expect(takeAppSetupClaim('', store)).toBeNull()
    // a kept value that is not a claim is never sent
    box.kept = 'not a claim'
    expect(takeAppSetupClaim('', store)).toBeNull()
    expect(takeAppSetupClaim('#c=short', store)).toBeNull()
  })
})

describe('Download the app', () => {
  const links = { page: 'https://ax.trina.app/download', mac: '', windows: '' }
  test('the edition\'s store listing for this system, else its download page', () => {
    for (const platform of ['mac', 'windows', 'linux'] as const) expect(desktopDownloadHref(platform, links)).toBe(links.page)
    expect(desktopDownloadHref('windows', { ...links, windows: 'https://apps.microsoft.com/detail/x' })).toBe('https://apps.microsoft.com/detail/x')
    expect(desktopDownloadHref('linux', { ...links, mac: 'https://apps.apple.com/app/x' })).toBe(links.page)
  })
  test('no https address: none', () => {
    expect(desktopDownloadHref('mac', { page: '', mac: '', windows: '' })).toBeNull()
    expect(desktopDownloadHref('mac', { page: 'http://plain.example.com', mac: '', windows: '' })).toBeNull()
  })
})
