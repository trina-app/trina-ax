// "Continue in the Mac app" (docs/decisions/20261116-desktop-first-onboarding.md): right after making the team on /setup,
// a Mac, Windows or Linux browser goes to /open-app (pages/OpenApp.tsx), whose one button opens the desktop app on this
// team already signed in, with a one-time code (server/src/auth/app-signin.ts). Finding work files on the computer works
// only in the Mac and Windows app; people who stay in the browser see one quiet line in the files step and in My files
// (components/OpenAppLine.tsx). Pure rules here, unit-tested in web/test/unit/open-app.test.ts.
import { OWNER_CLAIM_SETUP_PATH, readOwnerClaimFragment } from '@mycel/shared/cloud-protocol/owner-claim'
import { downloadHrefForTeam } from '@mycel/shared/installer-team'
import { isLoopbackHost } from '@mycel/shared/team-link'
import { appLinkOffered, openInAppHref } from './team-link'
import { desktopPlatform, type DesktopPlatform, type Platform } from './pwa'

export const OPEN_APP_PATH = '/open-app'
export const APP_SIGNIN_PATH = '/app-signin'

export type AppComputer = DesktopPlatform

/**
 * The computer whose desktop app this page can hand the person to: a web browser (not our desktop or phone app) on macOS,
 * Windows or Linux (the systems with the desktop app; an iPad that says "Mac" is a phone here, an Android tablet or a
 * Chromebook is not Linux, lib/pwa.ts), on a team the app can open from a link (lib/team-link.ts appLinkOffered: https,
 * never this computer's own address, which the app refuses: desktop/src/common/address.ts readDesktopLink). null
 * everywhere else (phones, inside the apps, a page at 127.0.0.1 or localhost).
 */
export function appComputer(o: { platform: Platform; client: 'web' | 'desktop' | 'mobile'; origin: string }): AppComputer | null {
  if (o.client !== 'web' || !desktopPlatform(o.platform)) return null
  return appLinkOffered(o.origin) ? o.platform : null
}

/** This page's origin ('' where there is none: tests without a page address) */
export const pageOrigin = (): string => (typeof window !== 'undefined' && window.location ? window.location.origin : '')

/** Where /setup goes once the team is made: /open-app on a Mac, Windows or Linux browser, else the welcome steps. */
export const afterSetupPath = (o: Parameters<typeof appComputer>[0]): string => (appComputer(o) ? OPEN_APP_PATH : '/welcome')

/** The files step's and My files' line ("… works in the desktop app. Open the app"): a Mac, Windows or Linux browser
 * (the Linux app finds work files too since 2026-12-03), never a guest (they have no My files and no files step). */
export const openAppLineShown = (o: Parameters<typeof appComputer>[0] & { guest: boolean }): boolean => {
  const c = appComputer(o)
  return !o.guest && (c === 'mac' || c === 'windows' || c === 'linux')
}

/** The files line on a page at this computer's own address (the server and the browser on one Mac or PC, e.g.
 * http://127.0.0.1:47820 on Windows WSL), where no "Open the app" is offered (appComputer): it says instead that the app
 * connects when this address is pasted on its first screen (docs/INSTALL-WINDOWS.md). Mac and Windows browsers, never
 * a guest, as openAppLineShown (Linux too). */
export const openAppLinePaste = (o: Parameters<typeof appComputer>[0] & { guest: boolean }): boolean => {
  if (o.guest || o.client !== 'web' || (o.platform !== 'mac' && o.platform !== 'windows' && o.platform !== 'linux') || appComputer(o)) return false
  try { return isLoopbackHost(new URL(o.origin).hostname) } catch { return false }
}

/** Where Download the app leads on this computer: the edition's store listing for this system, else its download page
 * (shared/src/app-downloads.ts; the page has the signed Mac dmg, the Windows installer and the Linux packages). An https
 * address, or null (a build without one: no Download button). The download page is told this team's host name, so the
 * downloaded app knows which team to sign in to (shared/src/installer-team.ts); nothing else of this page is in it. */
export function desktopDownloadHref(platform: Platform, links: { page: string; mac: string; windows: string }, origin = pageOrigin()): string | null {
  const store = platform === 'mac' ? links.mac : platform === 'windows' ? links.windows : ''
  const href = store || downloadHrefForTeam(links.page, origin)
  return /^https:\/\//.test(href) ? href : null
}

/** The desktop app's link for a fresh code: `<scheme>://open?url=<origin>/app-signin#c=<code>` (the code only in the
 * fragment, which no server or proxy log sees). null on another system. */
export function appSignInHref(o: { scheme: string; origin: string; code: string; computer: AppComputer }): string | null {
  return openInAppHref({ scheme: o.scheme, origin: o.origin, path: `${APP_SIGNIN_PATH}#c=${o.code}`, platform: o.computer, androidPackage: '' })
}

/** The code in /app-signin's address (`#c=<43 characters>`), with the app's own secret when the app asked for the code
 * itself (`&v=<43 characters>`, /connect-app; the app opens that address, a link from outside never has it), or null. */
export function readAppSignInCode(hash: string): { code: string; verifier?: string } | null {
  const m = /^#c=([A-Za-z0-9_-]{43})(?:&v=([A-Za-z0-9_-]{43}))?$/.exec(hash)
  return m ? { code: m[1]!, ...(m[2] ? { verifier: m[2] } : {}) } : null
}

export const CONNECT_APP_PATH = '/connect-app'
export interface ConnectAppAsk { state: string; port: number; challenge: string }
/** /connect-app's address read strictly (the desktop app made it, desktop/src/main/team-signin.ts), or null. */
export function readConnectApp(search: string): ConnectAppAsk | null {
  const q = new URLSearchParams(search)
  const state = q.get('state') ?? '', challenge = q.get('challenge') ?? '', port = q.get('port') ?? ''
  const b64 = /^[A-Za-z0-9_-]{43}$/
  if ([...q.keys()].length !== 3 || !b64.test(state) || !b64.test(challenge) || !/^[1-9]\d{3,4}$/.test(port) || Number(port) > 65535) return null
  return { state, port: Number(port), challenge }
}
/** Where the browser takes the code: that app's own address on this computer, never another host. `team`: this page's
 * host, so the app never takes one team's code for another's (desktop/src/common/team-return.ts). */
export const connectAppReturn = (a: ConnectAppAsk, code: string, team: string): string => `http://127.0.0.1:${a.port}/app-callback?${new URLSearchParams({ state: a.state, code, team })}`

/** A hosted team made from the desktop app (docs/decisions/20261126-desktop-create-team.md): the app opens
 * `/app-setup#c=<claim>` from the hosting console; the page makes the owner (pages/OpenApp.tsx AppSetup). */
export const APP_SETUP_PATH = OWNER_CLAIM_SETUP_PATH
/** The console's claim in /app-setup's address (`#c=<43 characters>`, nothing else), or null. */
export const readAppSetupClaim = (hash: string): string | null => readOwnerClaimFragment(hash)

/** Where /app-setup keeps its claim for a reload of this tab (sessionStorage: this tab only, never the address, the
 * history or another tab). Removed once the claim is used or refused. */
export const APP_SETUP_CLAIM_KEY = 'mycel.appSetupClaim'
export interface AppSetupClaimStore { get(): string | null; set(claim: string): void; remove(): void }
/** This tab's sessionStorage (blocked storage: nothing kept, a reload then shows "expired" as before). */
export const sessionClaimStore = (): AppSetupClaimStore => ({
  get: () => { try { return sessionStorage.getItem(APP_SETUP_CLAIM_KEY) } catch { return null } },
  set: (claim) => { try { sessionStorage.setItem(APP_SETUP_CLAIM_KEY, claim) } catch { /* blocked: this load only */ } },
  remove: () => { try { sessionStorage.removeItem(APP_SETUP_CLAIM_KEY) } catch { /* blocked */ } },
})
/** /app-setup's claim: the one in the address (a new one replaces the kept one: the app asked the console again, which
 * revoked the older), else the one this tab kept (a reload; the page took it out of the address). */
export function takeAppSetupClaim(hash: string, kept: AppSetupClaimStore): string | null {
  const fresh = readAppSetupClaim(hash)
  if (fresh) {
    kept.set(fresh)
    return fresh
  }
  const old = kept.get()
  return old && readAppSetupClaim(`#c=${old}`) ? old : null
}
