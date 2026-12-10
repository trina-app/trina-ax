// The desktop app (component E, desktop/) exposes `window.mycelDesktop` through its preload script; in a normal
// browser or the PWA it is undefined. The contract is shared/src/desktop-bridge.ts (DesktopBridge): this page hands
// browser.call to it (lib/browserRelay.ts) and opens / closes the in-app Browser pane. The pane itself, its tabs,
// address bar, site prompts and the "AI is using it" frame are drawn by the desktop app next to this page, so a page
// served through the relay can drive browser tools but can never answer the person's site prompts.
import { useSyncExternalStore } from 'react'
import { mobileApp, type SharedFromApp } from './mobile'
import { getDesktopBridge, type DesktopAccessOutcome, type DesktopBridge, type DesktopBrowserSettings, type DesktopPaneState } from '@mycel/shared'

export type { DesktopAccessOutcome, DesktopBridge, DesktopBrowserSettings, DesktopPaneState }

export const desktop = (): DesktopBridge | null => getDesktopBridge()
export const isDesktop = () => !!desktop()

/** The in-app browser's site setting (Settings > AI browser): only inside a desktop app new enough to offer it. The value
 * lives in the desktop app, so a normal browser or the PWA has no such section. */
export type BrowserSettingsBridge = NonNullable<DesktopBridge['browserSettings']>
export const browserSettingsBridge = (bridge: DesktopBridge | null = desktop()): BrowserSettingsBridge | null => bridge?.browserSettings ?? null

/** Inside a Mac App Store or Microsoft Store build of the desktop app: the store updates it, so Settings > Apps and about offers
 * no installer, only the store's line (lib/downloads.ts offeredDownloads). A desktop app from before the flag leaves it
 * out: not a store build. */
export const storeApp = (bridge: DesktopBridge | null = desktop()): boolean => bridge?.store === true

/** A store app: the Mac App Store or Microsoft Store desktop build (storeApp) or the iPhone and Android app. It shows no
 * link, button or call to action toward buying, changing or managing the plan, and names no price (App Review 3.1.1 and
 * 3.1.3(b)(c), Google Play payments policy); a limit is stated as a fact and the owner manages the plan on the web
 * (docs/DECISIONS.md "Store apps show no purchase links"). The web and the dmg/exe desktop builds keep the links. */
export const noPurchaseLinks = (bridge: DesktopBridge | null = desktop()): boolean => storeApp(bridge) || !!mobileApp()

/** The Mac App Store build, the one build that answers the page's file inputs itself (its own window, opened at
 * .claude for a folder input); every other desktop build, the Microsoft Store one too, picks like a browser. */
export const answersFileInputs = (bridge: DesktopBridge | null = desktop()): boolean => storeApp(bridge) && bridge?.platform === 'darwin'

/** "could not keep the settings safely" (apps on this computer); on Linux, when the system had no keyring for the app,
 * with what it needs (GNOME Keyring or KWallet) */
export function settingsNotKeptKey(result: string | undefined, platform: string | undefined = desktop()?.platform) {
  return result === 'unavailable' && platform === 'linux' ? 'localApps.settingsNotKeptLinux' as const : 'localApps.settingsNotKept' as const
}

// ---- pane state, shared by every component that shows it (one subscription to the desktop app)
const CLOSED: DesktopPaneState = { open: false, tabs: [], driving: false }
let paneState: DesktopPaneState = CLOSED
let off: (() => void) | null = null
const listeners = new Set<() => void>()

function subscribe(l: () => void) {
  listeners.add(l)
  const app = desktop()
  if (app && !off) {
    const set = (s: DesktopPaneState | null) => {
      paneState = s ?? CLOSED
      for (const f of listeners) f()
    }
    off = app.pane.onState(set)
    void app.pane.getState().then(set, () => {})
  }
  return () => {
    listeners.delete(l)
    if (!listeners.size && off) {
      off()
      off = null
    }
  }
}

/** The desktop app's Browser pane (closed and empty outside the desktop app). */
export function usePaneState(): DesktopPaneState {
  return useSyncExternalStore(subscribe, () => paneState, () => CLOSED)
}

/** What this window signs in as. The server offers browser tools only to turns sent from a desktop-app session
 * (its window has the pane), so sign-in inside the desktop app must say so. */
export const clientKind = (): 'web' | 'desktop' | 'mobile' => (isDesktop() ? 'desktop' : mobileApp() ? 'mobile' : 'web')

/** This window signs in at a service that takes only an app on the computer (Canva, Intercom, Square; the server's
 * `oauth_desktop_only`): a desktop app with the one-time return address that openSignInReturn opens. Outside the desktop
 * app, and in one from before that address, the page says to open the desktop app instead (QA TC-4794). */
export const signsInOnComputer = (bridge: DesktopBridge | null = desktop()): boolean => typeof bridge?.signInReturn?.open === 'function'

/** The desktop app's one-time return address for a connector sign-in (DesktopBridge.signInReturn: a service that takes
 * only an app on the computer, such as Canva): its port, or null outside the desktop app, in an app from before it, or
 * when the app could not open one. */
export async function openSignInReturn(bridge: DesktopBridge | null = desktop()): Promise<number | null> {
  try {
    const port = await bridge?.signInReturn?.open()
    return typeof port === 'number' && Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : null
  } catch {
    return null
  }
}

/** Close that return address (the sign-in did not need it, ended or was cancelled); it closes by itself after use too. */
export function closeSignInReturn(port: number | null, bridge: DesktopBridge | null = desktop()) {
  if (port === null) return
  try {
    bridge?.signInReturn?.close(port)
  } catch {
    /* the app closes it by itself after 10 minutes */
  }
}

/** The Mac app's share menu (Share → <app> in Finder, Photos, Safari; docs/decisions/20261130-mac-share-extension.md):
 * the same share sheet as the phone's (store/shareIn.ts). Absent on Windows, Linux, the Mac App Store build and older
 * apps. */
export const desktopTakesShares = (bridge: DesktopBridge | null = desktop()): boolean => typeof bridge?.shareIn?.take === 'function'
/** What waits in the desktop app, as Files: null when nothing does, or when it is one `finished` names (the app is
 * told done again). Anything not of the contract's shape is no share. */
export async function takeShareFromDesktop(finished?: (shareId: string) => boolean, bridge: DesktopBridge | null = desktop()): Promise<SharedFromApp | null> {
  const s = bridge?.shareIn
  if (!s) return null
  const r = await s.take()
  if (!r || typeof r.shareId !== 'string' || !r.shareId || !Array.isArray(r.files) || !Array.isArray(r.leftOut)) return null
  if (finished?.(r.shareId)) {
    s.done(r.shareId)
    return null
  }
  const files = r.files
    .filter((f) => f && typeof f.name === 'string' && typeof f.type === 'string' && f.bytes instanceof Uint8Array)
    .map((f) => new File([f.bytes as BlobPart], f.name, { type: f.type }))
  const text = typeof r.text === 'string' && r.text.trim() ? r.text : null
  const leftOut = r.leftOut.filter((n): n is string => typeof n === 'string')
  if (!files.length && !text && !leftOut.length) return null
  return { shareId: r.shareId, files, text, leftOut }
}
