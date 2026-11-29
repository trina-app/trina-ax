// What an action's result says about the page (tools.ts pageAfter), with no more tokens than the AI needs
// (docs/decisions/20261129-browser-outline-delta.md). The page script's outline (desktop/src/main/pane/page-script.js
// tree) gives every element a ref that holds while its document does, so two outlines of one document are compared
// line by line through their refs:
// - the same document as the last outline this session got for the tab: only the lines that changed, under their
//   unchanged parent lines, and how many are gone; the whole outline again when more than half of it changed;
// - another document: the whole outline, where a banner, navigation or footer the session already got from an earlier
//   page (the same lines but for their refs) is one line with its ref (its search fields stay);
// - over the cap: dialogs, the focused element and the main landmark first, then the rest in page order, each part
//   that was left out marked where it was.
// Pure: no chrome.* here (tests/unit/chrome-ext-outline.test.ts).

/** what the page script's tree() returns */
export interface PageRead { text: string; doc?: string; more?: boolean }

interface Line { text: string; depth: number; ref: string; role: string }
/** a tab's last outline: each ref's line and its place in it (a list sorted again moves its lines) */
interface TabMemo { doc: string; lines: Map<string, string>; index: Map<string, number>; size: number; deltas: number }
interface Session { tabs: Map<number, TabMemo>; chrome: Set<string>; at: number }

/** sessions remembered at most (an MCP session, a chat turn), and for how long without a call */
const MAX_SESSIONS = 30
const SESSION_MS = 60 * 60_000
const MAX_TABS = 8
/** characters of outlines kept over all sessions at most (the oldest sessions' tabs go first) */
const MAX_KEPT_CHARS = 6_000_000
/** site chrome signatures one session keeps at most */
const MAX_CHROME = 400
/** change lists in a row on one tab at most, then the whole outline again (an app that dropped old results catches up) */
const MAX_DELTAS = 15
/** more than this share of the lines changed: the whole outline instead of a change list */
const DELTA_MAX_SHARE = 0.5
/** a banner, navigation or footer this long at least is folded when the session already got it */
const CHROME_MIN_LINES = 6
const CHROME_ROLES = new Set(['banner', 'navigation', 'contentinfo'])
/** a folded banner keeps its fields (the site's search box) */
const FIELD_ROLES = new Set(['textbox', 'searchbox', 'combobox', 'spinbutton'])
const FIRST_ROLES = new Set(['dialog', 'alertdialog'])

const sessions = new Map<string, Session>()
let kept = 0

export const FULL_HEAD = 'The page now (outline as read_page gives it; refs work for computer / form_input):'
export const DELTA_HEAD = 'The page now: the same page as in the last outline; below are only the parts that changed, under their unchanged parent lines (the other refs still hold; read_page shows the whole page):'
export const SAME_HEAD = 'The page now: no change in its outline since the last one (the same page; its refs still hold).'

function parse(text: string): Line[] {
  const out: Line[] = []
  for (const raw of text.split('\n')) {
    const m = /^( *)- ([^\s"[]+)/.exec(raw)
    const ref = /\[(ref_\d+)\]/.exec(raw)?.[1]
    if (!m || !ref) continue
    out.push({ text: raw, depth: m[1]!.length >> 1, ref, role: m[2]! })
  }
  return out
}

function dropSession(key: string) {
  const s = sessions.get(key)
  if (!s) return
  for (const m of s.tabs.values()) kept -= m.size
  sessions.delete(key)
}

function dropTab(s: Session, tabId: number) {
  const m = s.tabs.get(tabId)
  if (m) { kept -= m.size; s.tabs.delete(tabId) }
}

function session(key: string, now: number): Session {
  for (const [k, x] of sessions) if (x.at < now - SESSION_MS) dropSession(k)
  let s = sessions.get(key)
  if (s) sessions.delete(key)
  else s = { tabs: new Map(), chrome: new Set(), at: now }
  s.at = now
  sessions.set(key, s)
  while (sessions.size > MAX_SESSIONS) dropSession(sessions.keys().next().value!)
  return s
}

function remember(s: Session, tabId: number, doc: string, lines: Line[], deltas: number) {
  dropTab(s, tabId)
  const size = lines.reduce((n, l) => n + l.text.length + 16, 0)
  s.tabs.set(tabId, { doc, lines: new Map(lines.map((l) => [l.ref, l.text])), index: new Map(lines.map((l, i) => [l.ref, i])), size, deltas })
  kept += size
  while (s.tabs.size > MAX_TABS) dropTab(s, s.tabs.keys().next().value!)
  // over the budget: the tabs of the sessions used longest ago go (never the one just kept)
  for (const x of sessions.values()) {
    if (kept <= MAX_KEPT_CHARS) break
    for (const id of [...x.tabs.keys()]) if (kept > MAX_KEPT_CHARS && !(x === s && id === tabId)) dropTab(x, id)
  }
}

/** The run ended (its MCP session, its chat answer): nothing of its sessions is kept. */
export function forgetRun(runId: string) {
  for (const k of [...sessions.keys()]) if (k.startsWith(`${runId}|`)) dropSession(k)
}

/** A tab's page is gone for the AI (closed): the next outline of it is whole. */
export function forgetTab(key: string, tabId: number) {
  const s = sessions.get(key)
  if (s) dropTab(s, tabId)
}

/** The AI read the whole page itself (read_page, not cut): the next change list is against that. */
export function rememberRead(key: string, tabId: number, read: PageRead, now = Date.now()) {
  if (!read.doc || read.more) return
  remember(session(key, now), tabId, read.doc, parse(read.text), 0)
}

/** the end of a line's subtree: the first line after `i` that is not deeper */
function subtreeEnd(lines: Line[], i: number): number {
  let j = i + 1
  while (j < lines.length && lines[j]!.depth > lines[i]!.depth) j++
  return j
}

/** Of old places (-1: a new line), the ones in the longest rising run: the lines that kept their order. */
function inOrder(places: number[]): boolean[] {
  const tails: number[] = [], prevOf = new Array<number>(places.length).fill(-1)
  for (let i = 0; i < places.length; i++) {
    const v = places[i]!
    if (v < 0) continue
    let lo = 0, hi = tails.length
    while (lo < hi) { const mid = (lo + hi) >> 1; if (places[tails[mid]!]! < v) lo = mid + 1; else hi = mid }
    if (lo) prevOf[i] = tails[lo - 1]!
    tails[lo] = i
  }
  const out = new Array<boolean>(places.length).fill(false)
  for (let i = tails.length ? tails[tails.length - 1]! : -1; i >= 0; i = prevOf[i]!) out[i] = true
  return out
}

/** the line's own states (after its ref, quoted values left out) say it has the focus */
const isFocused = (l: Line) => / focused( |$)/.test(l.text.slice(l.text.indexOf(`[${l.ref}]`)).replace(/"[^"]*"/g, '""'))
const depthOf = (t: string) => /^( *)/.exec(t)![1]!.length >> 1
const unref = (t: string) => t.replace(/ \[ref_\d+\]/g, '')
const short = (t: string, n: number) => (t.length > n ? `${t.slice(0, n)}…` : t)
/** a short hash of a site chrome block (cyrb53): a session keeps these, not the blocks */
function hash(t: string): string {
  let h1 = 0xdeadbeef, h2 = 0x41c6ce57
  for (let i = 0; i < t.length; i++) {
    const c = t.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 2654435761)
    h2 = Math.imul(h2 ^ c, 1597334677)
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909)
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909)
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36)
}
function addChrome(s: Session, sig: string) {
  s.chrome.delete(sig)
  s.chrome.add(sig)
  while (s.chrome.size > MAX_CHROME) s.chrome.delete(s.chrome.values().next().value!)
}

/**
 * The text an action's result ends with for this read of the page, and what the session keeps of it. `key`: the
 * session (run and turn), `tabId`: the tab read, `maxChars`: the cap of that text (the header not counted).
 */
export function pageOutline(key: string, tabId: number, read: PageRead, maxChars: number, now = Date.now()): string {
  const s = session(key, now)
  const lines = parse(read.text)
  const prev = s.tabs.get(tabId)
  const doc = read.doc ?? ''
  if (!lines.length) {
    dropTab(s, tabId)
    return `\n\n${FULL_HEAD}\n${read.text}`
  }
  if (prev && doc && prev.doc === doc && prev.deltas < MAX_DELTAS) {
    const delta = changeList(prev, lines, maxChars, read.more === true)
    if (delta !== null) {
      remember(s, tabId, doc, lines, prev.deltas + 1)
      return delta
    }
  }
  remember(s, tabId, doc, lines, 0)
  return `\n\n${FULL_HEAD}\n${whole(s, lines, maxChars, read.more === true)}`
}

/** the change list, or null when the whole outline says it better (more than half changed, or longer than the cap) */
function changeList(memo: TabMemo, lines: Line[], maxChars: number, more: boolean): string | null {
  const prev = memo.lines
  // a line that is new, says something else, or moved (a list sorted again): the lines that kept their order are the
  // longest run of them in the old order; a line added or gone moves none of the others
  const stay = inOrder(lines.map((l) => memo.index.get(l.ref) ?? -1))
  const changed = lines.map((l, i) => prev.get(l.ref) !== l.text || !stay[i])
  // a line that moved brings what is inside it (its children did not move against it, but the AI needs them there)
  for (let i = 0; i < lines.length; i++) {
    if (stay[i] || !prev.has(lines[i]!.ref)) continue
    const end = subtreeEnd(lines, i)
    for (let j = i + 1; j < end; j++) changed[j] = true
    i = end - 1
  }
  const n = changed.filter(Boolean).length
  const now = new Set(lines.map((l) => l.ref))
  // a read cut at its limit: what is past the cut is not gone
  const gone = more ? [] : [...prev].filter(([ref]) => !now.has(ref))
  const focus = lines.find(isFocused)
  if (!n && !gone.length) return `\n\n${SAME_HEAD}${focus ? `\nFocused: ${focus.text.trim()}` : ''}`
  if (n > lines.length * DELTA_MAX_SHARE) return null
  // the changed lines and, for context, the unchanged lines they sit under (plain wrappers left out)
  const keep = new Array<boolean>(lines.length).fill(false)
  const stack: number[] = []
  for (let i = 0; i < lines.length; i++) {
    while (stack.length && lines[stack[stack.length - 1]!]!.depth >= lines[i]!.depth) stack.pop()
    if (changed[i]) {
      keep[i] = true
      for (const a of stack) if (!/^ *- generic \[ref_\d+\]$/.test(lines[a]!.text)) keep[a] = true
    }
    stack.push(i)
  }
  const out: string[] = []
  let size = 0
  for (let i = 0; i < lines.length; i++) {
    if (!keep[i]) continue
    out.push(lines[i]!.text)
    size += lines[i]!.text.length + 1
    if (size > maxChars) return null
  }
  if (gone.length) {
    // the top lines of what went (a closed dialog, the old results): gone lines whose parent line is still there
    const tops: string[] = []
    const stack: { depth: number; gone: boolean }[] = []
    for (const [ref, t] of prev) {
      const d = depthOf(t)
      while (stack.length && stack[stack.length - 1]!.depth >= d) stack.pop()
      const isGone = !now.has(ref)
      if (isGone && !(stack.length && stack[stack.length - 1]!.gone)) tops.push(short(t.trim(), 120))
      stack.push({ depth: d, gone: isGone || (stack.length > 0 && stack[stack.length - 1]!.gone) })
    }
    out.push(`Gone since the last outline: ${gone.length} element${gone.length === 1 ? '' : 's'}${tops.length ? `, among them ${tops.slice(0, 5).join(' · ')}${tops.length > 5 ? ` and ${tops.length - 5} more` : ''}` : ''}.`)
  }
  if (focus && !keep[lines.indexOf(focus)]) out.push(`Focused: ${focus.text.trim()}`)
  return `\n\n${DELTA_HEAD}\n${out.join('\n')}`
}

/** the whole outline: site chrome the session already got folded, then cut at maxChars with the main content first */
function whole(s: Session, lines: Line[], maxChars: number, more: boolean): string {
  // 1. fold a banner / navigation / footer the session already got (same lines but for refs)
  const shown: string[] = []
  const meta: { depth: number; first: boolean; main: boolean }[] = []
  /** the site chrome of this outline: its signature, the shown lines it spans (`to` set once its last line is past) */
  const seen: { sig: string; at: number; endLine: number; to: number }[] = []
  let mainDepth = -1, firstDepth = -1
  for (let i = 0; i < lines.length; i++) {
    for (const x of seen) if (x.to < 0 && x.endLine <= i) x.to = shown.length
    const l = lines[i]!
    if (mainDepth >= 0 && l.depth <= mainDepth) mainDepth = -1
    if (firstDepth >= 0 && l.depth <= firstDepth) firstDepth = -1
    if (l.role === 'main' && mainDepth < 0) mainDepth = l.depth
    if (FIRST_ROLES.has(l.role) && firstDepth < 0) firstDepth = l.depth
    const at = { depth: l.depth, main: mainDepth >= 0, first: firstDepth >= 0 || isFocused(l) }
    if (CHROME_ROLES.has(l.role)) {
      const end = subtreeEnd(lines, i)
      if (end - i >= CHROME_MIN_LINES) {
        const sig = hash(lines.slice(i, end).map((x) => `${x.depth - l.depth}${unref(x.text.trim())}`).join('\n'))
        seen.push({ sig, at: shown.length, endLine: end, to: -1 })
        if (s.chrome.has(sig)) {
          shown.push(`${l.text} (the same as on an earlier page: ${end - i - 1} lines left out; read_page with ref_id ${l.ref} lists them)`)
          meta.push(at)
          for (let j = i + 1; j < end; j++) if (FIELD_ROLES.has(lines[j]!.role)) { shown.push(`${'  '.repeat(l.depth + 1)}${lines[j]!.text.trimStart()}`); meta.push({ ...at, depth: l.depth + 1 }) }
          i = end - 1
          continue
        }
      }
    }
    shown.push(l.text)
    meta.push(at)
  }
  for (const x of seen) if (x.to < 0) x.to = shown.length
  const total = shown.reduce((n, t) => n + t.length + 1, 0)
  if (total <= maxChars) {
    for (const x of seen) addChrome(s, x.sig)
    return shown.join('\n') + (more ? '\n… the page has more than this outline; read_page with ref_id or max_chars shows it.' : '')
  }
  // 2. over the cap: dialogs and the focused element, then the main landmark, then the rest in page order; a line's
  // parents come with it
  const keep = new Array<boolean>(shown.length).fill(false)
  const parents: number[][] = []
  const stack: number[] = []
  for (let i = 0; i < shown.length; i++) {
    while (stack.length && meta[stack[stack.length - 1]!]!.depth >= meta[i]!.depth) stack.pop()
    parents.push([...stack])
    stack.push(i)
  }
  let size = 0
  const take = (i: number) => {
    let add = keep[i] ? 0 : shown[i]!.length + 1
    for (const p of parents[i]!) if (!keep[p]) add += shown[p]!.length + 1
    if (size + add > maxChars) return false
    for (const p of parents[i]!) keep[p] = true
    keep[i] = true
    size += add
    return true
  }
  for (const pass of [(i: number) => meta[i]!.first, (i: number) => meta[i]!.main && !meta[i]!.first, (i: number) => !meta[i]!.main && !meta[i]!.first]) {
    let full = false
    for (let i = 0; i < shown.length && !full; i++) if (pass(i) && !keep[i] && !take(i)) full = size > maxChars - 200
  }
  const out: string[] = []
  let gap = 0, gapDepth = 0
  const flush = () => { if (gap) out.push(`${'  '.repeat(gapDepth)}… ${gap} line${gap === 1 ? '' : 's'} left out here`); gap = 0 }
  for (let i = 0; i < shown.length; i++) {
    if (keep[i]) { flush(); out.push(shown[i]!); continue }
    if (!gap) gapDepth = meta[i]!.depth
    gap++
  }
  flush()
  // a block counts as got only when all of it was shown
  for (const x of seen) if (keep.slice(x.at, x.to).every(Boolean)) addChrome(s, x.sig)
  return `${out.join('\n')}\n… the outline was cut at ${maxChars} characters, dialogs and the main content first; read_page with ref_id or max_chars shows what was left out.`
}
