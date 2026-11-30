// Where a Google Drive sign-in starts (lib/driveSignIn.ts): Google's own page, always (there is no hosting service start
// page any more: docs/decisions/20261130-google-broker-removed.md). And the
// window it opens in: a browser reserves one during the click, the desktop app opens the address once it is known.
import { expect, test } from 'bun:test'
import { desktopOpenUrl, driveSignInUrl, googleAuthorization, googleStartBody, openSignInWindow, reserveSignInWindow, type SignInPlace } from '../../src/lib/driveSignIn'

const google = 'https://accounts.google.com/o/oauth2/v2/auth?client_id=x&state=abc'
const page = google
test('Google only: a sign-in address that is not Google\'s page is refused', () => {
  expect(googleAuthorization(google)).toBe(google)
  for (const bad of ['https://accounts.google.com.evil.test/o/oauth2/v2/auth', 'https://accounts.google.com/other', 'http://accounts.google.com/o/oauth2/v2/auth', 'https://u:p@accounts.google.com/o/oauth2/v2/auth'])
    expect(() => googleAuthorization(bad)).toThrow()
  expect(() => driveSignInUrl({ authorizationUrl: 'https://evil.test/o/oauth2/v2/auth' }, false)).toThrow()
  expect(driveSignInUrl({ authorizationUrl: google }, false)).toBe(google)
  expect(driveSignInUrl({ authorizationUrl: google }, true)).toBe(google)
})

/** window.open as each place answers it: a browser gives a window; the desktop app's handler opens http(s) addresses in
 * the system browser and answers every call with no window (desktop/src/main/security.ts). */
function fakeOpen(place: SignInPlace) {
  const calls: string[] = [], external: string[] = [], replaced: string[] = []
  const open = (url: string) => {
    calls.push(url)
    if (place === 'desktop') { if (/^https?:\/\//.test(url)) external.push(url); return null }
    return { opener: {}, location: { replace: (u: string) => void replaced.push(u) } } as unknown as Window
  }
  return { open, calls, external, replaced }
}

test('the desktop app reserves no blank window and opens Google\'s address in the system browser once it is known', () => {
  const f = fakeOpen('desktop')
  const reserved = reserveSignInWindow('desktop', f.open)
  expect(reserved).toBeNull()
  expect(f.calls).toEqual([])
  openSignInWindow('desktop', reserved, google, f.open)
  expect(f.calls).toEqual([google])
  expect(f.external).toEqual([google])
})

test('a browser reserves a blank window in the click and sends it to the address; the phone app opens none here', () => {
  const f = fakeOpen('browser')
  const reserved = reserveSignInWindow('browser', f.open)
  expect(f.calls).toEqual(['about:blank'])
  expect(reserved!.opener).toBeNull()
  openSignInWindow('browser', reserved, page, f.open)
  expect(f.replaced).toEqual([page])
  expect(f.calls).toEqual(['about:blank'])
  // a blocked window, or one the person closed: nothing more is opened (the page shows the link)
  openSignInWindow('browser', null, page, f.open)
  openSignInWindow('browser', { closed: true, location: { replace: () => { throw new Error('closed') } } } as unknown as Window, page, f.open)
  expect(f.calls).toEqual(['about:blank'])
  const p = fakeOpen('phone')
  expect(reserveSignInWindow('phone', p.open)).toBeNull()
  openSignInWindow('phone', null, google, p.open)
  expect(p.calls).toEqual([])
})

test('the desktop app opens the server\'s one-time address first, only in its exact shape on this origin', () => {
  const t = 'T'.repeat(43), path = `/api/integrations/google-drive/go?flow=0190abcd-1234&k=${t}`
  expect(desktopOpenUrl({ openPath: path }, 'https://acme.trina.app')).toBe(`https://acme.trina.app${path}`)
  // an older server sends none: the sign-in page as before
  expect(desktopOpenUrl({}, 'https://acme.trina.app')).toBeNull()
  for (const bad of ['https://evil.test/x', '//evil.test/api/integrations/google-drive/go?flow=a&k=' + t, `/api/integrations/google-drive/go?flow=a&k=${t}&next=x`, '/api/integrations/google-drive/go?flow=a&k=short'])
    expect(desktopOpenUrl({ openPath: bad }, 'https://acme.trina.app')).toBeNull()
})

test('the start says "desktop" only in the desktop app (its session may be recorded as a browser\'s: QA 2026-11-27)', () => {
  expect(googleStartBody(true)).toEqual({ client: 'desktop' })
  expect(googleStartBody(false)).toEqual({})
})
