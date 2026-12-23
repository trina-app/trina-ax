// What the worker knows about its link and what the popup shows. The link (token included) lives only in
// chrome.storage.local (never sync); the rest is memory of this worker's life.
import { PRODUCT } from '../../shared/src/product'

export interface LinkInfo {
  /** the team's origin (https://team.example.com) */
  origin: string
  token: string
  linkId: string
  user: { name: string; username: string }
  team: { name: string }
  /** what the person called this browser profile ("Work mail"): the redeem label */
  label?: string
  /** every host name of the team: never opened or sent to from a driven tab */
  teamHosts: string[]
  /** the person's language as the team told it (hello): the popup speaks it */
  locale?: string
  /** the team handles run.stopped for every run, a chat's too (hello) */
  runStops?: boolean
  /** the server takes run.panelKey (its hello said so: docs/decisions/20261218-panel-local-tab.md) */
  panelKeys?: boolean
  /** the server takes a frame over HTTPS too (hello's postFrames): a large one goes that way (link.ts send) */
  postFrames?: boolean
}

const KEY = 'link'
/** a fresh install asks the desktop app to link it until this time (app-hello.ts); any link or Disconnect ends it */
export const AUTO_PAIR_KEY = 'appAutoPair'
/** the person's language as the last team told it: kept after Disconnect, so a Connect screen of this profile speaks it */
const LOCALE_KEY = 'uiLocale'

export async function rememberLocale(locale: string | undefined): Promise<void> {
  if (locale) await chrome.storage.local.set({ [LOCALE_KEY]: locale }).catch(() => {})
}

export async function rememberedLocale(): Promise<string | undefined> {
  const v = (await chrome.storage.local.get(LOCALE_KEY).catch(() => ({} as Record<string, unknown>)))[LOCALE_KEY]
  return typeof v === 'string' && v ? v : undefined
}

export async function loadLink(): Promise<LinkInfo | null> {
  const v = (await chrome.storage.local.get(KEY))[KEY]
  if (!v || typeof v !== 'object' || typeof v.origin !== 'string' || typeof v.token !== 'string') return null
  return v as LinkInfo
}

export async function saveLink(l: LinkInfo): Promise<void> {
  await chrome.storage.local.set({ [KEY]: l })
  // linked by any path: an install's own ask to the app is over (a later Disconnect stays disconnected)
  await chrome.storage.local.remove(AUTO_PAIR_KEY).catch(() => {})
}

export async function forgetLink(): Promise<void> {
  await chrome.storage.local.remove([KEY, AUTO_PAIR_KEY])
}

export const live = {
  link: null as LinkInfo | null,
  /** the socket is open and the server said hello */
  online: false,
  /** browser calls running now */
  running: 0,
  /** server clock minus this computer's (a call's deadline is server time) */
  clockOffset: 0,
  /** the person pressed Stop (popup line until the next call) */
  stoppedAt: 0,
}

/** The icon's badge: "AI" while it works, "!" when linked but offline, nothing otherwise. */
export function refreshBadge(): void {
  const text = live.running > 0 ? 'AI' : live.link && !live.online ? '!' : ''
  void chrome.action.setBadgeText({ text }).catch(() => {})
  if (text) void chrome.action.setBadgeBackgroundColor({ color: live.running > 0 ? '#D93025' : '#80868B' }).catch(() => {})
  void chrome.action.setTitle({ title: PRODUCT.displayName }).catch(() => {})
  // the toolbar icon opens the side panel while this profile is linked, the popup (Connect) while it is not
  // (docs/decisions/20261129-chrome-side-panel.md)
  const linked = Boolean(live.link)
  if (linked !== actionLinked) {
    actionLinked = linked
    try {
      void chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: linked }).catch(() => {})
      void chrome.action.setPopup({ popup: linked ? '' : 'popup.html' }).catch(() => {})
    } catch {
      // a browser without the side panel keeps the popup
    }
  }
}
let actionLinked: boolean | null = null
