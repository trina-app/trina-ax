import { isDesktop } from './desktop'
import { mobileApp } from './mobile'

/** Google's own sign-in page, or an error: the only address a Drive sign-in may open directly (and the only one the
 * phone app's browser hand-off accepts). */
export function googleAuthorization(value: string): string {
  const u = new URL(value)
  if (u.origin !== 'https://accounts.google.com' || u.pathname !== '/o/oauth2/v2/auth' || u.username || u.password) throw new Error('invalid authorization URL')
  return u.href
}

/** Where a Drive sign-in starts in this browser: Google's own page (the company's own Google app signs in; there is no
 * hosting service start page any more). Throws when Google's address is not valid. */
export function driveSignInUrl(answer: { authorizationUrl: string }, _phoneApp: boolean): string {
  return googleAuthorization(answer.authorizationUrl)
}

/** The desktop app's first address for a Drive sign-in (`openPath` of the answer, only for a desktop session): a page
 * of this team server that names the Trina person the Drive will belong to, then links on to the sign-in page
 * (server/src/integrations/google-drive/app-return.ts). Exactly that shape on this origin, or null (an older server,
 * another shape: the sign-in page itself, as before). */
const OPEN_PATH = /^\/api\/integrations\/google-drive\/go\?flow=[A-Za-z0-9_-]{1,64}&k=[A-Za-z0-9_-]{43}$/
export function desktopOpenUrl(answer: { openPath?: string }, origin: string | undefined): string | null {
  return origin && answer.openPath && OPEN_PATH.test(answer.openPath) ? origin + answer.openPath : null
}

/** Where a sign-in (Google's, or another service's: IntegrationRow.tsx useSignIn) opens: the phone app hands the address to its browser (lib/mobile.ts openExternal), the
 * desktop app to the system browser, a browser opens a window of its own. */
export type SignInPlace = 'phone' | 'desktop' | 'browser'

/** What a Google sign-in's start says about who starts it: the desktop app says so, so that Google's return in the system
 * browser (which has no session) is handed back to the app with its one-time code even when the server recorded this
 * session as another kind (server google-drive/app-return.ts; QA 2026-11-27: "not signed in" and an endless wait). */
export const googleStartBody = (desktopApp: boolean = isDesktop()): { client?: 'desktop' } => (desktopApp ? { client: 'desktop' } : {})
export const signInPlace = (): SignInPlace => (mobileApp() ? 'phone' : isDesktop() ? 'desktop' : 'browser')
type Open = (url: string, target: string) => Window | null
const browserOpen: Open = (url, target) => window.open(url, target)

/** During the click: a browser reserves a blank window (one opened after the server answers is blocked as a popup).
 * The phone app opens nothing here. Neither does the desktop app: its window handler (desktop/src/main/security.ts)
 * sends only http(s) addresses to the system browser and refuses a blank window, so the reserved window was always
 * null and the person saw only "Continue with Google". */
export function reserveSignInWindow(place: SignInPlace, open: Open = browserOpen): Window | null {
  if (place !== 'browser') return null
  const w = open('about:blank', '_blank')
  if (w) w.opener = null
  return w
}

/** Once the checked address is known (driveSignInUrl for Google, authorizationUrl for another service), outside the
 * phone app: the browser sends the reserved window there (unless the person closed it); the desktop app opens it now,
 * in the system browser (its handler answers every window.open with none). */
export function openSignInWindow(place: SignInPlace, reserved: Window | null, url: string, open: Open = browserOpen) {
  if (place === 'desktop') open(url, '_blank')
  else if (place === 'browser' && reserved && !reserved.closed) reserved.location.replace(url)
}

/** Google's own page of the apps that can use the person's Google account: where the hosting service's app is removed for every
 * server at once. A disconnect here never does that (docs/decisions/20261128-google-broker-grant-kept.md). */
export const GOOGLE_CONNECTIONS_URL = 'https://myaccount.google.com/connections'
export const openGoogleConnections = () => { window.open(GOOGLE_CONNECTIONS_URL, '_blank', 'noopener,noreferrer') }
