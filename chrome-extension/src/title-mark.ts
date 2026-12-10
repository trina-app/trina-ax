// The AI's tabs say so in their title: "[Trina] Inbox - Gmail" (owner, 2026-12-09: Chrome's Window menu on a Mac lists
// every window by its active tab's title, and the AI's windows should be easy to spot there; 2026-12-10: just the brand,
// never a profile name: docs/decisions/20261210-chrome-title-mark-plain.md). Plan:
// docs/AGENTS/plan/20261209-0806-chrome-trina-title-prefix.md. Extensions cannot name a window, so the page's own title
// carries the mark: a small script in an isolated world sets it and keeps it while the site rewrites its title. The AI
// and the server never get the mark (stripMark: tabInfo, every tool result, history search, the panel's page).
import { PRODUCT } from '../../shared/src/product'
import { cdp } from './cdp'
import type { TabState } from './tabs'

/** the brand word of the mark: the first word of the product's short name ("Trina") */
export const MARK_BRAND = PRODUCT.shortName.trim().split(/\s+/)[0] || PRODUCT.shortName
/** the mark: "[Trina] " */
export const TITLE_MARK = `[${MARK_BRAND}] `
const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** the mark and the space after it; also the form 0.15.0–0.16.9 put on, "[Trina|<profile name>] " (a name of at most 31
 * characters), still in open tabs and Chrome's history */
export const MARK_SOURCE = `\\[${esc(MARK_BRAND)}(?:\\|[^\\]\\n]{1,31})?\\] ?`
const MARK_RE = new RegExp(MARK_SOURCE, 'g')

/** A title without any mark (wherever a site put it: "(1) [Trina|x] Inbox" too). */
export const stripMark = (title: string) => title.replace(MARK_RE, '')

/** The title with one mark in front; a page without a title shows its host after the mark. */
export function markedTitle(title: string, host = ''): string {
  const raw = stripMark(title)
  return `${TITLE_MARK}${raw || host}`.trimEnd()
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

/** Mark the tab of a run as the AI's tab now (a panel run's mark ends by itself: PERSONAL_MARK_MS). */
export async function markRunTab(st: TabState, personal: boolean): Promise<void> {
  await markTab(st, TITLE_MARK, personal ? PERSONAL_MARK_MS : null)
}
