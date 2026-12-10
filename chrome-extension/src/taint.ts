// The secrets the AI was shown, per run (a chat or an MCP session), each with the sites it was shown on, and the pairs
// the person allowed (docs/AGENTS/plan/20261206-0832-chrome-secret-taint-guard.md). tools.ts records what results carry
// and refuses a tool input that would take a secret to another site; guard.ts fails a request that would. Nothing asks:
// a block is told to the AI in its result and shown in the popup afterwards, where "Allow these two sites" lets that
// secret go from its site to that one site. Kept in memory, mirrored to chrome.storage.session (memory only: it outlives
// a worker restart, not the browser). Values never go to a log or a notice: only maskSecret's first characters.
import { sameSite, siteOf } from '../../desktop/src/common/site-permissions'
import { carries, findSecrets, maskSecret, needles, payloadViews } from './secrets'
import { hostKey } from './sites'

export interface Taint {
  /** a short hash of the value (pairs and notices name it, never the value) */
  id: string
  value: string
  kind: string
  /** the sites (registrable domain, port kept) it was shown on */
  origins: string[]
  at: number
}

export interface SecretNotice {
  id: string
  runId: string
  secretId: string
  kind: string
  masked: string
  from: string
  to: string
  /** what carried it: navigate, script, typing, a form, a request of the page */
  how: string
  at: number
  allowed?: boolean
}

const STORE_KEY = 'secretTaint'
/** a secret is kept this long after it was last shown */
const KEEP_MS = 24 * 60 * 60_000
const PER_RUN = 200
const MAX_RUNS = 100
const MAX_NOTICES = 20
const MAX_PAIRS = 500

const runs = new Map<string, Taint[]>()
/** `${secretId}|${from}|${to}` */
const pairs = new Set<string>()
let notices: SecretNotice[] = []
const needleCache = new Map<string, ReturnType<typeof needles>>()
let loaded: Promise<void> | null = null

/** FNV-1a, 52 bits: an id for a value that says nothing about it */
export function secretId(value: string): string {
  let h1 = 0x811c9dc5
  let h2 = 0x01000193
  for (let i = 0; i < value.length; i++) {
    const c = value.charCodeAt(i)
    h1 = Math.imul(h1 ^ c, 0x01000193) >>> 0
    h2 = Math.imul(h2 ^ c, 0x5bd1e995) >>> 0
  }
  return `${h1.toString(16).padStart(8, '0')}${(h2 & 0xfffff).toString(16).padStart(5, '0')}`
}

/** The site of a page or request address ('' for none: about:blank, data:, a bad address). */
export function siteOfUrl(raw: string): string {
  try {
    const u = new URL(raw)
    if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ws:' && u.protocol !== 'wss:') return ''
    return siteOf(hostKey(u))
  } catch {
    return ''
  }
}

// ------------------------------------------------------------------ storage

/** Read what an earlier worker of this browser session kept (once). */
export function loadTaint(): Promise<void> {
  if (!loaded) {
    loaded = (async () => {
      try {
        const v = (await chrome.storage.session.get(STORE_KEY))[STORE_KEY] as { runs?: Record<string, Taint[]>; pairs?: string[]; notices?: SecretNotice[] } | undefined
        if (!v) return
        for (const [id, list] of Object.entries(v.runs ?? {})) if (Array.isArray(list)) runs.set(id, [...list, ...(runs.get(id) ?? [])].slice(0, PER_RUN))
        for (const p of v.pairs ?? []) if (typeof p === 'string') pairs.add(p)
        if (Array.isArray(v.notices)) notices = [...notices, ...v.notices].slice(-MAX_NOTICES)
      } catch {
        // no storage here (tests) or it failed: memory only
      }
    })()
  }
  return loaded
}

/** written at once (a worker stopped right after a result must not lose what the AI was shown) */
function save() {
  try {
    void chrome.storage.session.set({ [STORE_KEY]: { runs: Object.fromEntries(runs), pairs: [...pairs], notices } }).catch(() => {})
  } catch {
    // no storage (tests)
  }
}

function prune(now = Date.now()) {
  for (const [id, list] of runs) {
    const keep = list.filter((t) => now - t.at < KEEP_MS)
    if (keep.length) runs.set(id, keep)
    else runs.delete(id)
  }
  while (runs.size > MAX_RUNS) runs.delete(runs.keys().next().value!)
}

// ------------------------------------------------------------------ record

/** Record the secrets in a text the AI is given, as shown on these pages' sites. True when something new was recorded. */
export function recordSecrets(runId: string, pageUrls: readonly string[], text: string): boolean {
  if (!text) return false
  const origins = [...new Set(pageUrls.map(siteOfUrl).filter(Boolean))]
  if (!origins.length) return false
  if (text.length > 2_000_000) text = text.slice(0, 2_000_000)
  const found = findSecrets(text)
  if (!found.length) return false
  const now = Date.now()
  const list = runs.get(runId) ?? []
  let changed = false
  for (const f of found) {
    const known = list.find((t) => t.value === f.value)
    if (known) {
      // the sites it was first shown on stay its sites: a page it was carried to (an allowed pair, or one that echoes
      // what the AI typed) never becomes one, so the person's pair is the only way to another site
      known.at = now
      continue
    }
    list.push({ id: secretId(f.value), value: f.value, kind: f.kind, origins: [...origins], at: now })
    changed = true
  }
  while (list.length > PER_RUN) list.shift()
  runs.delete(runId)
  runs.set(runId, list)
  prune(now)
  save()
  return changed
}

/** The run has secrets on record (its tabs' requests are then all checked). No run: any run. */
export function hasSecrets(runId?: string): boolean {
  if (runId === undefined) { for (const l of runs.values()) if (l.length) return true; return false }
  return (runs.get(runId)?.length ?? 0) > 0
}

// ------------------------------------------------------------------ check

export interface Leak { taint: Taint; from: string; to: string }

/** A recorded secret these payloads would take to `destUrl`'s site, which is none of its sites and no pair the person
 * allowed; null when nothing would leak. No run: every run's secrets. */
export function findLeak(runId: string | undefined, destUrl: string, payloads: readonly string[], skip?: (t: Taint) => boolean): Leak | null {
  const to = siteOfUrl(destUrl)
  if (!to) return null
  const lists = runId === undefined ? [...runs.values()] : [runs.get(runId) ?? []]
  let views: string[] | null = null
  for (const list of lists) {
    for (const t of list) {
      if (t.origins.some((o) => sameSite(o, to))) continue
      if (t.origins.some((o) => pairs.has(`${t.id}|${o}|${to}`))) continue
      if (skip?.(t)) continue
      views ??= payloads.filter(Boolean).flatMap(payloadViews)
      let n = needleCache.get(t.id)
      if (!n) { n = needles(t.value); needleCache.set(t.id, n); if (needleCache.size > 2000) needleCache.delete(needleCache.keys().next().value!) }
      if (carries(views, t.value, n)) return { taint: t, from: t.origins[0], to }
    }
  }
  return null
}

/** A secret shown on `fromSite` that may not go to `destUrl`'s site (what a paste there could carry), or null. */
export function siteLeak(fromSite: string, destUrl: string): Leak | null {
  const to = siteOfUrl(destUrl)
  if (!to || !fromSite || sameSite(fromSite, to)) return null
  for (const list of runs.values()) {
    for (const t of list) {
      if (!t.origins.some((o) => sameSite(o, fromSite))) continue
      if (t.origins.some((o) => sameSite(o, to) || pairs.has(`${t.id}|${o}|${to}`))) continue
      return { taint: t, from: t.origins[0], to }
    }
  }
  return null
}

/** Note a block for the popup and give the sentence the AI hears. */
export function noteBlock(runId: string, leak: Leak, how: string): string {
  const masked = maskSecret(leak.taint.value)
  const last = notices[notices.length - 1]
  // one notice per secret and pair at a time (a page retrying the same request)
  if (!(last && last.secretId === leak.taint.id && last.from === leak.from && last.to === leak.to && !last.allowed)) {
    notices.push({ id: `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`, runId, secretId: leak.taint.id, kind: leak.taint.kind, masked, from: leak.from, to: leak.to, how, at: Date.now() })
    if (notices.length > MAX_NOTICES) notices = notices.slice(-MAX_NOTICES)
    save()
  }
  return blockSentence(leak.taint.kind, masked, leak.from, leak.to, how)
}

export function blockSentence(kind: string, masked: string, from: string, to: string, how: string): string {
  return `Blocked, nothing was sent: this ${how} would have taken a secret (${kind} starting "${masked}") that was shown on ${from} to ${to}, a different site. A secret the user's pages show stays on its own site. Do not try another way. If the user wants this secret used on ${to}, tell them to press "Allow these two sites" on the notice in the browser extension, then try again.`
}

// ------------------------------------------------------------------ the popup

/** The recent blocks, newest first (the popup's notice). */
export function secretNotices(): SecretNotice[] {
  return [...notices].reverse()
}

/** "Allow these two sites": that secret may go from its site to that site from now on (this browser session). */
export function allowPair(noticeId: string): boolean {
  const n = notices.find((x) => x.id === noticeId)
  if (!n) return false
  pairs.add(`${n.secretId}|${n.from}|${n.to}`)
  while (pairs.size > MAX_PAIRS) pairs.delete(pairs.values().next().value!)
  for (const x of notices) if (x.secretId === n.secretId && x.from === n.from && x.to === n.to) x.allowed = true
  save()
  return true
}

export function dismissNotice(noticeId: string): void {
  notices = notices.filter((x) => x.id !== noticeId)
  save()
}

/** tests: forget everything */
export function resetTaint(): void {
  runs.clear()
  pairs.clear()
  notices = []
  needleCache.clear()
  loaded = Promise.resolve()
}
