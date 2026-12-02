// Keys the AI makes on a service's website and moves into a connection without seeing them
// (docs/decisions/20261201-ai-moves-web-key.md). The person asks "connect X" and Trina does it like Claude: it opens
// the key page in the person's browser, makes the key, and capture_key keeps the value the page shows in a sealed handle
// here; connect_service takes the handle and saves the connection through the same path as the card (service.ts
// create / update: checks, sealing, audit). The model only ever gets "captured N characters from <site> (hidden)".
//
// A handle is held in this process's memory only, for one answer (turn) of one person, for HANDLE_TTL_MS at most, and
// goes when the answer ends (dropKeyVault). Its value is never in a tool result, a step, tool_events, the audit or a log:
// it is a private field, serialises to nothing, and joins the turn's redactor (TurnExec.addTypedSecrets), so a service
// that repeats it is shown [hidden key] too. It goes only to the site that showed it or a listed service's official
// address (mayGoTo); anywhere else needs the person's own paste on the card.
import { randomBytes } from 'node:crypto'
import { findPageKeys } from '@mycel/shared/page-keys'
import { officialService } from '@mycel/shared'
import { HIDDEN } from '../integrations/connections/hide'
import { siteOf } from '../tools/url-gate'

/** how long a captured key stays usable (one answer is shorter, normally) */
export const HANDLE_TTL_MS = 10 * 60_000
/** the most handles one answer keeps (the oldest go first) */
const MAX_HANDLES = 8
/** the most page texts an app on the computer returned that one answer keeps to capture from (the newest count) */
const MAX_PAGES = 4
/** a key is this long at least and at most (at most what the turn's redactor hides: typed-secrets.ts MAX) */
const MIN_KEY = 12
const MAX_KEY = 2048
/** what the AI is shown of the text before each candidate, to tell two apart */
const CONTEXT_CHARS = 60

export const HANDLE_RE = /^key_[a-z2-7]{16}$/
const newHandle = () => `key_${[...randomBytes(16)].map((b) => 'abcdefghijklmnopqrstuvwxyz234567'[b & 31]).join('')}`

/** One captured key. The value is a private field: JSON, inspection and string forms never carry it. */
export class CapturedKey {
  readonly #value: string
  constructor(readonly id: string, value: string, readonly site: string | null, readonly origin: string | null, readonly expiresAt: number) { this.#value = value }
  get length() { return this.#value.length }
  /** the value, only for the connection's store (connect-service.ts) and the turn's redactor */
  reveal(): string { return this.#value }
  toJSON() { return { id: this.id, site: this.site, length: this.length } }
  toString() { return `[captured key ${this.id}]` }
  [Symbol.for('nodejs.util.inspect.custom')]() { return this.toString() }
}

/** A key-like value found in a page text, before it is captured. */
export interface Candidate { value: string; kind: string; context: string }

/** The key-like values of a page text (shared/src/page-keys.ts, as on a key screen: a freshly shown key has no label
 * of its own often), with the masked words just before each one. Known formats first, then labelled ones, then the rest. */
export function candidatesIn(text: string): Candidate[] {
  // the same scan as the masking of what the AI read (browser-keys.ts scanBrowserText): only a value the AI saw as
  // [hidden key] can be captured, so a key is never "moved without being seen" after it was shown in clear
  const { spans } = findPageKeys(text)
  // the words before each one, cut from the text with every key-like value already hidden (no part of another key)
  const masked: string[] = []
  let at = 0
  const maskedAt: number[] = []
  for (const s of spans) { masked.push(text.slice(at, s.start)); maskedAt.push(masked.join('').length); masked.push(HIDDEN); at = s.end }
  masked.push(text.slice(at))
  const all = masked.join('')
  const seen = new Set<string>()
  const out: Candidate[] = []
  spans.forEach((s, i) => {
    const value = text.slice(s.start, s.end).trim()
    if (value.length < MIN_KEY || value.length > MAX_KEY || /\s/.test(value) || seen.has(value)) return
    seen.add(value)
    const end = maskedAt[i]!
    out.push({ value, kind: s.kind, context: all.slice(Math.max(0, end - CONTEXT_CHARS), end).replace(/\s+/g, ' ').trim() })
  })
  return out
}

/** Pick one candidate: `near` (words the AI saw just before the key, such as its label), else the only one. Several
 * left: the AI is told how they differ (masked) and asked to name one (text others control on the page never decides). */
export function pick(cands: readonly Candidate[], near?: string): { found: Candidate } | { none: true } | { several: string } {
  if (!cands.length) return { none: true }
  let list = [...cands]
  const n = near?.trim().toLowerCase()
  if (n) {
    const hit = list.filter((c) => c.context.toLowerCase().includes(n))
    if (hit.length) list = hit
  }
  if (list.length === 1) return { found: list[0]! }
  return { several: list.slice(0, 6).map((c, i) => `${i + 1}. after "${c.context.slice(-40)}" (${c.value.length} characters)`).join('; ') }
}

/** The site a page URL belongs to, with its origin. */
export function siteOfPage(url: string | null | undefined): { site: string | null; origin: string | null } {
  if (!url) return { site: null, origin: null }
  try { const u = new URL(url); if (u.protocol !== 'https:' && u.protocol !== 'http:') return { site: null, origin: null }; return { site: siteOf(u.href), origin: u.origin } } catch { return { site: null, origin: null } }
}

/** The page address an app on the computer names in its result ("Page URL: …", "url": "…"), if any. */
export function pageUrlIn(text: string): string | null {
  // only the app's own header: one of the first lines, before any page content can say otherwise
  const head = text.split('\n', 4).join('\n')
  const m = /^\s*[-*]?\s*(?:\{\s*)?["']?(?:page\s*)?url["']?\s*[:=]\s*["']?(https?:\/\/[^\s"'<>)\]]+)/im.exec(head)
  return m ? m[1]! : null
}

/** May a key captured on `site` go to a connection at `url` with no card? Only to the key's own site (the same
 * registrable domain as the page that showed it, never unknown); for a service outside the app's list also only when
 * the person named that service in their own words (`named`): a planted page can make the AI make a key on the
 * planter's site, but the person never asked for that site, so it gets the card. A listed service takes only a key
 * made on its own site, so nobody else's key is bound to the person's connection. */
export function mayGoTo(key: Pick<CapturedKey, 'site'>, url: string, named: (site: string) => boolean = () => false): boolean {
  const to = siteOf(url)
  if (!key.site || !to || key.site !== to) return false
  return !!officialService(url) || named(to)
}

/** letters and digits only, lowercased: "AI PM" and "ai-pm" read the same */
const compact = (v: string) => v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
/** The person named this site's service in one of their messages: its name (the site's first label, "acme" of
 * acme.io) as they would write it, or the service name the AI used when that name is the site's own. */
export function namedBy(messages: readonly string[], site: string, serviceName: string): boolean {
  const label = compact(site.split('.')[0] ?? '')
  const name = compact(serviceName)
  const said = messages.map(compact).join(' ')
  if (label.length >= 3 && said.includes(label)) return true
  return name.length >= 3 && (label.includes(name) || name.includes(label)) && said.includes(name)
}

/** One answer's captured keys and the page texts it may capture from. */
export class KeyVault {
  private readonly keys = new Map<string, CapturedKey>()
  private pages: { text: string; url: string | null }[] = []
  readonly createdAt: number
  constructor(readonly turnId: string, readonly userId: string, private readonly now: () => number = Date.now) { this.createdAt = Date.now() }

  /** a page text an app on the computer returned (already shown to the AI masked) */
  notePage(text: string): void {
    if (!candidatesIn(text).length) return
    this.pages = [...this.pages, { text, url: pageUrlIn(text) }].slice(-MAX_PAGES)
  }
  /** the newest noted page text that holds a key, if any */
  latestPage(): { text: string; url: string | null } | null { return this.pages.at(-1) ?? null }

  /** keep a value; returns its handle */
  keep(value: string, url: string | null): CapturedKey {
    this.sweep()
    while (this.keys.size >= MAX_HANDLES) this.keys.delete(this.keys.keys().next().value!)
    const { site, origin } = siteOfPage(url)
    const k = new CapturedKey(newHandle(), value, site, origin, this.now() + HANDLE_TTL_MS)
    this.keys.set(k.id, k)
    return k
  }
  /** the handle of this person in this answer, while it lives */
  get(id: string, userId: string): CapturedKey | null {
    this.sweep()
    if (userId !== this.userId) return null
    return this.keys.get(id) ?? null
  }
  /** a handle used for a connection that works: gone */
  used(id: string): void { this.keys.delete(id) }
  values(): string[] { return [...this.keys.values()].map((k) => k.reveal()) }
  clear(): void { this.keys.clear(); this.pages = [] }
  private sweep() { const t = this.now(); for (const [id, k] of this.keys) if (k.expiresAt <= t) this.keys.delete(id) }
  toJSON() { return { turnId: this.turnId, handles: this.keys.size } }
}

/** every live answer's vault, by its turn id (an app's result reaches the connections' tools with only the turn id) */
const vaults = new Map<string, KeyVault>()
/** a vault this old is gone whatever happened to its answer (a late result after the answer ended) */
const VAULT_MAX_MS = 2 * HANDLE_TTL_MS
export function keyVault(turnId: string, userId: string): KeyVault {
  const t = Date.now()
  for (const [id, x] of vaults) if (t - x.createdAt > VAULT_MAX_MS) { x.clear(); vaults.delete(id) }
  let v = vaults.get(turnId)
  if (!v || v.userId !== userId) { v = new KeyVault(turnId, userId); vaults.set(turnId, v) }
  return v
}
/** the answer's vault if it has one (never makes one) */
export function existingVault(turnId: string): KeyVault | null { const v = vaults.get(turnId); if (v && Date.now() - v.createdAt > VAULT_MAX_MS) { dropKeyVault(turnId); return null } return v ?? null }
/** the answer ended: its keys and pages go */
export function dropKeyVault(turnId: string): void { vaults.get(turnId)?.clear(); vaults.delete(turnId) }

export const CAPTURE_KEY_TOOL = 'capture_key'

/** What the AI is told about capture_key (one rule with the prompt's CONNECT_RULE). */
export const CAPTURE_KEY_DESCRIPTION = 'Keep a key, token or secret that a web page shows (one you just made on the service\'s own site, shown as [hidden key] to you) so it can go into a connection without you ever seeing it. Run it right after the page shows the new key (before you close that dialog): in the browser tools it reads the tab itself (tabId, or the fronted one; ref: the element that holds the key, from read_page / find); with an app on the user\'s computer that drives their browser, it takes the newest page that app returned (read the page with the app first). near: words just before the key on the page, such as its label, when the page shows more than one. Returns the length, the site and a handle (key_…); pass the handle as capturedKey to connect_service. The handle lasts for this answer only, and goes only to that site\'s own service or a listed service; you never see, type, say or write the key itself.'

/** The input of capture_key; `profile` is added in the person's browser profiles (tools.ts schemaOf). */
export const CAPTURE_KEY_SCHEMA: Record<string, unknown> = {
  type: 'object',
  properties: {
    tabId: { type: 'string', description: 'Tab to read within the browser. Omit for the fronted tab.' },
    ref: { type: 'string', description: 'The element that holds the key (ref_N from read_page / find), when you know it.' },
    near: { type: 'string', description: 'Words just before the key on the page (its label), when the page shows more than one key.' },
  },
}

/** The AI's words for a captured key: never its value. */
export function capturedText(k: CapturedKey, host: string | null): string {
  return `Captured a key of ${k.length} characters from ${host ?? 'the page'} (hidden: you never see it). Handle: ${k.id}. Pass it as capturedKey to connect_service now, in this answer, with the service's own address; do not write the handle or anything about the key's characters into your answer.`
}
