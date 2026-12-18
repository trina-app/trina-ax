// The worker's side of the side panel (docs/decisions/20261129-chrome-side-panel.md): the panel's sign-in from the link
// (the link token never leaves the worker), the page in front ("this page": title, address, selected text), a
// screenshot, and how the toolbar icon opens (the panel while linked, the popup to connect).
import { CHROME, ChromePanelSession } from '../../shared/src/api/chrome'
import { cdp } from './cdp'
import { hardBlock } from './sites'
import { live, loadLink, rememberedLocale } from './state'
import { tabState } from './tabs'
import { endPanelKey, notePanelKey, notePanelSend } from './panel-targets'
import { stripMark } from './title-mark'

export interface PanelStatus {
  linked: boolean
  online: boolean
  origin?: string
  team?: string
  user?: string
  /** the profile's name in the team */
  label?: string
  locale?: string
}

export interface PanelSignIn { origin: string; token: string; expiresAt: string }

/** the panel session per link, while it lasts (memory of this browser session only) */
const SESSION_KEY = 'panelSession'

export async function panelStatus(): Promise<PanelStatus> {
  const l = live.link ?? (await loadLink())
  // not linked (never, or after Disconnect): the language the last team told, as the Connect screen below it speaks
  if (!l) { const locale = await rememberedLocale(); return { linked: false, online: false, ...(locale ? { locale } : {}) } }
  // the person's language (the team told it at hello, and again when it changed: a `locale` frame), else the last one kept
  const locale = l.locale ?? (await rememberedLocale())
  return { linked: true, online: live.online, origin: l.origin, team: l.team?.name, user: l.user?.name, label: l.label, ...(locale ? { locale } : {}) }
}

/** The panel's session, one for every panel of this profile (made with the link token). `refused`: the session token the
 * server just refused: a new one is made only when the kept one is still that one (panels in several windows never take
 * turns ending each other's). Errors: 'not_linked', 'old_server' (the team server has no panel yet), 'unauthorized' (the
 * link ended), 'offline'. */
export async function panelSignIn(refused: string | null): Promise<PanelSignIn | { error: string }> {
  const l = live.link ?? (await loadLink())
  if (!l) return { error: 'not_linked' }
  const got = (await chrome.storage.session.get(SESSION_KEY).catch(() => ({} as Record<string, unknown>)))[SESSION_KEY] as (PanelSignIn & { linkToken: string }) | undefined
  if (got && got.origin === l.origin && got.linkToken === tokenTag(l.token) && got.token !== refused && Date.parse(got.expiresAt) - Date.now() > 10 * 60_000) return { origin: got.origin, token: got.token, expiresAt: got.expiresAt }
  // one mint at a time for every panel of this worker
  minting ??= mint(l).finally(() => { minting = null })
  return minting
}
let minting: Promise<PanelSignIn | { error: string }> | null = null

async function mint(l: NonNullable<typeof live.link>): Promise<PanelSignIn | { error: string }> {
  let r: Response
  try {
    r = await fetch(`${l.origin}${CHROME.chromePanelSession.path}`, { method: 'POST', headers: { authorization: `Bearer ${l.token}` }, credentials: 'omit', cache: 'no-store' })
  } catch {
    return { error: 'offline' }
  }
  if (r.status === 404 || r.status === 405) return { error: 'old_server' }
  if (r.status === 401) return { error: 'unauthorized' }
  if (!r.ok) return { error: 'offline' }
  const parsed = ChromePanelSession.safeParse(await r.json().catch(() => null))
  if (!parsed.success) return { error: 'old_server' }
  const out = { origin: l.origin, token: parsed.data.token, expiresAt: parsed.data.expiresAt }
  await chrome.storage.session.set({ [SESSION_KEY]: { ...out, linkToken: tokenTag(l.token) } }).catch(() => {})
  return out
}

/** which link a kept session was made with, without keeping the link token twice */
const tokenTag = (token: string) => token.slice(0, 8)

export async function forgetPanelSession(): Promise<void> {
  await chrome.storage.session.remove(SESSION_KEY).catch(() => {})
}

export interface PageContext {
  title: string
  /** the address without its query and fragment (they can carry reset links, codes, session ids) */
  url: string
  /** the text the person selected (at most SELECTION_MAX characters), when the page may be read */
  selection?: string
  /** a page the AI never uses (the team's, account security, browser pages): only its title and address are sent */
  blocked?: true
}

export const SELECTION_MAX = 4000


/** The page's address as the panel sends it: scheme, host and path only. */
export function plainAddress(raw: string): string {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return `${u.protocol}`
    return `${u.origin}${u.pathname}`
  } catch {
    return ''
  }
}

/** The tab in front of the panel's window: its title and address (the debugger's target list: no "tabs" permission),
 * and the selected text when the page is one the AI may read (read in an isolated world). Null: no web page there. */
export async function pageContext(windowId: number, withSelection: boolean): Promise<(PageContext & { tabId: number }) | null> {
  const [tab] = await chrome.tabs.query({ active: true, windowId }).catch(() => [] as chrome.tabs.Tab[])
  if (tab?.id === undefined) return null
  const target = (await chrome.debugger.getTargets().catch(() => [] as chrome.debugger.TargetInfo[])).find((x) => x.tabId === tab.id && x.type === 'page')
  const raw = target?.url ?? tab.url ?? ''
  let u: URL | null = null
  try { u = new URL(raw) } catch { u = null }
  if (!u || (u.protocol !== 'http:' && u.protocol !== 'https:')) return null
  const out: PageContext & { tabId: number } = { tabId: tab.id, title: stripMark(target?.title ?? tab.title ?? '').slice(0, 300), url: plainAddress(raw) }
  if (hardBlock(u, live.link?.teamHosts ?? [])) return { ...out, blocked: true }
  if (withSelection) {
    const sel = await withDebugger(tab.id, async () => {
      const world = await cdp<{ executionContextId: number }>({ tabId: tab.id! }, 'Page.createIsolatedWorld', { frameId: (await cdp<{ frameTree: { frame: { id: string } } }>({ tabId: tab.id! }, 'Page.getFrameTree')).frameTree.frame.id, worldName: 'panel-selection' })
      const r = await cdp<{ result?: { value?: unknown } }>({ tabId: tab.id! }, 'Runtime.evaluate', { expression: 'String(getSelection() || "")', contextId: world.executionContextId, returnByValue: true })
      return typeof r.result?.value === 'string' ? r.result.value : ''
    }).catch(() => '')
    const text = (sel ?? '').replace(/\s+\n/g, '\n').trim()
    if (text) out.selection = Array.from(text).slice(0, SELECTION_MAX).join('')
  }
  return out
}

/** A picture of the tab in front (PNG, data URL): Chrome's own capture, else the debugger's. Null on a page the AI never
 * uses or no web page. */
export async function captureTab(windowId: number): Promise<string | null> {
  const ctx = await pageContext(windowId, false)
  if (!ctx || ctx.blocked) return null
  const viaChrome = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' }).catch(() => null)
  if (viaChrome) return viaChrome
  const shot = await withDebugger(ctx.tabId, () => cdp<{ data: string }>({ tabId: ctx.tabId }, 'Page.captureScreenshot', { format: 'png' })).catch(() => null)
  return shot?.data ? `data:image/png;base64,${shot.data}` : null
}

/** Run `f` with the debugger on the tab: the AI's own session when a task holds the tab, else a short one let go at once. */
async function withDebugger<T>(tabId: number, f: () => Promise<T>): Promise<T> {
  if (tabState(tabId)?.attached) return f()
  await chrome.debugger.attach({ tabId }, '1.3')
  try { return await f() } finally { await chrome.debugger.detach({ tabId }).catch(() => {}) }
}

export { PANEL_COMMAND } from './platform'

/** Messages from the panel page (worker.ts routes them here). */
export async function panelMessage(msg: { type?: string; [k: string]: unknown }): Promise<unknown> {
  switch (msg.type) {
    case 'panel.status': return panelStatus()
    case 'panel.signIn': return panelSignIn(typeof msg.refused === 'string' ? msg.refused : null)
    case 'panel.page': return Number.isInteger(msg.windowId) ? pageContext(msg.windowId as number, msg.selection === true) : null
    case 'panel.capture': return Number.isInteger(msg.windowId) ? captureTab(msg.windowId as number) : null
    case 'panel.send': return typeof msg.chatId === 'string' && Number.isInteger(msg.windowId) ? notePanelSend(msg.chatId, msg.windowId as number) : null
    // a local engine's send (panel-local.ts): its one-time key for the tab just noted, and its end
    case 'panel.key': return typeof msg.chatId === 'string' && Number.isInteger(msg.windowId) ? notePanelKey(msg.chatId, msg.windowId as number, live.link?.panelKeys === true) : null
    case 'panel.keyEnd': if (typeof msg.key === 'string') endPanelKey(msg.key); return null
    default: return undefined
  }
}
