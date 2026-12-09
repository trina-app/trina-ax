// The AI's tabs say whose they are in their title: "[Trina|Work] Inbox - Gmail" (owner, 2026-12-09: Chrome's Window
// menu on a Mac lists every window by its active tab's title, and the AI's windows should be easy to spot there). Plan:
// docs/AGENTS/plan/20261209-0806-chrome-trina-title-prefix.md. Extensions cannot name a window, so the page's own title
// carries the mark: a small script in an isolated world sets it and keeps it while the site rewrites its title. The AI
// and the server never get the mark (stripMark: tabInfo, every tool result, history search, the panel's page).
import { PRODUCT } from '../../shared/src/product'
import { isMadeUpProfileName } from '../../shared/src/chrome-native'
import { cdp } from './cdp'
import type { TabState } from './tabs'

/** the brand word of the mark: the first word of the product's short name ("Trina") */
export const MARK_BRAND = PRODUCT.shortName.trim().split(/\s+/)[0] || PRODUCT.shortName
/** a name in the mark is cut to this many characters */
export const MARK_NAME_MAX = 30
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** any mark of this brand, with any name (an older name too), and the space after it */
export const MARK_SOURCE = `\\[${esc(MARK_BRAND)}(?:\\|[^\\]\\n]{1,${MARK_NAME_MAX + 1}})?\\] ?`
const MARK_RE = new RegExp(MARK_SOURCE, 'g')

/** A name as the mark shows it: one line, no brackets or bar (they would end the mark), at most MARK_NAME_MAX. */
export function markNameClean(raw: string | null | undefined): string {
  const v = (raw ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]/g, ' ').replace(/\[/g, '(').replace(/\]/g, ')').replace(/\|/g, '/').replace(/\s+/g, ' ').trim()
  const chars = Array.from(v)
  return chars.length > MARK_NAME_MAX ? `${chars.slice(0, MARK_NAME_MAX - 1).join('').trimEnd()}…` : v
}

/**
 * The person has one browser profile linked, as far as this extension can tell (owner, 2026-12-09: then the name tells
 * them nothing and the mark is just "[Trina]"). Known only from the helper's count of this computer's profiles
 * (`total`: all of them, `live`: those connected to the person's AI apps): one profile on this computer, or, when this
 * profile is not linked to a team, no other profile connected. The team's list of links is not known here (the link
 * token reaches no such endpoint): a team-linked profile on a computer with more profiles keeps its name.
 */
export function oneProfile(n: { teamLinked: boolean; profiles: { total: number; live: number } | null | undefined }): boolean {
  if (!n.profiles) return false
  if (n.profiles.total === 1) return true
  return !n.teamLinked && n.profiles.live <= 1
}

/** What this browser profile is called, first that has one: the team link's label, the standalone name the person
 * gave it, the profile's own name (not one the browser made up, "Person 1"), its Google account; '' for none, and ''
 * when it is the person's only profile (oneProfile). */
export function markName(n: { linkLabel?: string | null; localLabel?: string | null; localProfile?: { name?: string; email?: string } | null; email?: string | null; only?: boolean }): string {
  if (n.only) return ''
  const profileName = n.localProfile?.name && !isMadeUpProfileName(n.localProfile.name) ? n.localProfile.name : ''
  for (const v of [n.linkLabel, n.localLabel, profileName, n.localProfile?.email, n.email]) {
    const c = markNameClean(v)
    if (c) return c
  }
  return ''
}

/** "[Trina|Work] ", or "[Trina] " without a name */
export const markPrefix = (name: string) => (name ? `[${MARK_BRAND}|${name}] ` : `[${MARK_BRAND}] `)

/** A title without any mark (wherever a site put it: "(1) [Trina|x] Inbox" too). */
export const stripMark = (title: string) => title.replace(MARK_RE, '')

/** The title with one mark in front; a page without a title shows its host after the mark. */
export function markedTitle(prefix: string, title: string, host = ''): string {
  const raw = stripMark(title)
  return `${prefix}${raw || host}`.trimEnd()
}

// ------------------------------------------------------------------ the page side

/** how long a mark stays without a new call, for a run in the person's own window (null: as long as the document) */
export type MarkLease = number | null

/**
 * The script run in the page's isolated world: `(prefix, source, stopEvent, ms)`. prefix null: stop and restore the real
 * title. Every copy listens for `stopEvent` on the document (a random name: the page does not know it) and stops when
 * a newer copy starts, so a world made again after the debugger came back never leaves two observers. A page that keeps
 * rewriting its title against the mark (20 times in 2 s) is left alone.
 */
export const PAGE_MARK = `(function (prefix, source, stopEvent, ms) {
  if (location.protocol !== 'http:' && location.protocol !== 'https:') return 'skip';
  var re = new RegExp(source, 'g');
  var strip = function (t) { return t.replace(re, ''); };
  document.dispatchEvent(new Event(stopEvent));
  if (prefix === null) { var r = strip(document.title); if (r !== document.title) document.title = r; return 'off'; }
  var hits = [], obs = null, timer = 0, filled = false;
  var stop = function () { if (obs) obs.disconnect(); obs = null; clearTimeout(timer); document.removeEventListener(stopEvent, stop); };
  var fix = function () {
    if (!obs) return;
    var cur = document.title, raw = strip(cur);
    var want = (prefix + (raw || location.host)).replace(/\\s+$/, '');
    if (cur === want) return;
    var now = Date.now();
    hits = hits.filter(function (t) { return now - t < 2000; });
    if (hits.length >= 20) return stop();
    hits.push(now);
    filled = !raw;
    document.title = want;
  };
  var restore = function () { stop(); var r = strip(document.title); if (filled && r === location.host) r = ''; if (r !== document.title) document.title = r; };
  document.addEventListener(stopEvent, stop);
  obs = new MutationObserver(fix);
  obs.observe(document.head || document.documentElement, { subtree: true, childList: true, characterData: true });
  if (ms > 0) timer = setTimeout(restore, ms);
  fix();
  return 'on';
})`

const WORLD = 'ai-title'
const STOP_KEY = 'titleMarkEvent'
let stopEvent: Promise<string> | null = null
/** the DOM event every copy of the page script stops on: random, kept for this install */
function stopEventName(): Promise<string> {
  stopEvent ??= (async () => {
    const kept = (await chrome.storage.local.get(STOP_KEY).catch(() => ({} as Record<string, unknown>)))[STOP_KEY]
    if (typeof kept === 'string' && /^[a-z0-9]{16,}$/.test(kept)) return kept
    const made = Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(36).padStart(2, '0')).join('').replace(/[^a-z0-9]/g, '')
    const name = `x${made}`.slice(0, 24)
    await chrome.storage.local.set({ [STOP_KEY]: name }).catch(() => {})
    return name
  })()
  return stopEvent
}

/** what this profile is called now (the worker sets it: link, standalone name, account) */
let nameSource: () => Promise<string> = async () => ''
export function setMarkNameSource(f: () => Promise<string>) { nameSource = f }
/** the mark for this profile now */
export const currentMark = async () => markPrefix(await nameSource().catch(() => ''))

/** the mark of a panel run (the person's own window) ends this long after the tab's last call */
export const PERSONAL_MARK_MS = 11 * 60_000

/** Put the mark on an attached tab's page (prefix null: take it off). Never throws: a page that cannot be scripted
 * keeps its title. */
export async function markTab(st: TabState, prefix: string | null, lease: MarkLease = null): Promise<void> {
  if (!st.attached) return
  const expr = (contextId: number, ev: string) => cdp(st.target, 'Runtime.evaluate', {
    expression: `${PAGE_MARK}(${JSON.stringify(prefix)}, ${JSON.stringify(MARK_SOURCE)}, ${JSON.stringify(ev)}, ${lease ?? 0})`,
    contextId, returnByValue: true,
  })
  try {
    const ev = await stopEventName()
    for (let attempt = 0; attempt < 2; attempt++) {
      if (st.markWorld === undefined || st.markWorld.frame !== st.mainFrameId) {
        const w = await cdp<{ executionContextId: number }>(st.target, 'Page.createIsolatedWorld', { frameId: st.mainFrameId, worldName: WORLD, grantUniveralAccess: false })
        st.markWorld = { frame: st.mainFrameId, id: w.executionContextId }
      }
      const ok = await expr(st.markWorld.id, ev).then((r: any) => !r?.exceptionDetails, () => false)
      if (ok) return
      st.markWorld = undefined
    }
  } catch {
    st.markWorld = undefined
  }
}

/** Mark the tab of a run as this profile's AI tab now (a panel run's mark ends by itself: PERSONAL_MARK_MS). */
export async function markRunTab(st: TabState, personal: boolean): Promise<void> {
  await markTab(st, await currentMark(), personal ? PERSONAL_MARK_MS : null)
}
