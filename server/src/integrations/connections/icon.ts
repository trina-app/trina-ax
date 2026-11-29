// A custom connector's service icon (docs/decisions/20261129-connector-icons.md). The listed services, the apps on the
// computer and Google's apps have logos of their own in the web app (web/src/lib/connectors.ts); any other connection
// (an address a person or the AI typed: "AI PM", "Bright Data") showed only its first letter. Now:
//   - when one is saved (made, or given a new address), whoever saved it (a person's form or the AI's connect card), the
//     service's square icon is looked for in the background on the connection's own host, then on its registrable
//     domain's home page (https://mcp.brightdata.com/mcp → https://mcp.brightdata.com/, then https://brightdata.com/), by
//     the team logo's rules (onboarding/site-icon.ts: manifest, apple-touch-icon, link icons of 64 px or more; never SVG,
//     never og:image) and network rules (web_fetch's: public addresses only, this server's exit addresses refused, every
//     redirect hop checked, ports 80 and 443, no cookies). Only those addresses: never the connection's path or query
//     (a key can be there), never a header of the connection (its key or sign-in: fetchBytes sends none of its own).
//   - when the rules find nothing and the AI made the connection, a finder may look further (setConnectorIconFinder: the
//     hook for the team logo's AI help, PR #715; nothing is registered today). What it returns is checked here again.
//   - whoever manages the connection can upload or remove one on its page (Settings › Connectors › the connection).
//   - a connection saved before this (or whose look was cut short) is looked for once, lazily: the first list that
//     shows it (lookLater), in the background, one at a time.
// The icon is kept per connection in integration_icons (migration 368) as a fresh 256 px PNG (normaliseIcon; an upload
// without ffmpeg as the checked original), at most 1 MiB, and served only at GET /api/integrations/:id/icon to people
// who see the connection. Nothing is fetched when a page is viewed: the list says the version (Integration.iconVersion)
// and the web asks our own server for the bytes, cached by ?v=.
import crypto from 'node:crypto'
import net from 'node:net'
import type { Database } from 'bun:sqlite'
import { catalogAt, checkTeamIcon, type TeamIconProblem, type TeamIconType } from '@mycel/shared'
import { siteOfHost } from '@mycel/shared/web-site'
import type { Locale } from '@mycel/shared/api'
import type { AppContext } from '../../context'
import { isFreeRoam } from '../../app-config'
import { which } from '../../config'
import { demoFakesOf } from '../../demo/fakes'
import { egressOf, egressSettled, exitAddressCheckOff } from '../../tools/egress'
import { webScope } from '../../onboarding/draft'
import { fetchSiteIcon, normaliseIcon, SITE_ICON_TOTAL_MS, type PickOptions, type SiteIcon } from '../../onboarding/site-icon'
import type { NetOptions } from '../../onboarding/brand-assets'
import type { Row } from './store'

/** a look that found nothing is tried again after this (a site that was down, a bot check) */
export const ICON_LOOK_AGAIN_MS = 7 * 24 * 60 * 60 * 1000
/** one look, every site together */
export const ICON_LOOK_MS = 45_000
/** connections waiting for a look, at most (more wait for the next list) */
export const ICON_QUEUE_MAX = 100

export type IconSource = 'site' | 'ai' | 'upload' | 'none' | 'removed'
export interface StoredIcon { bytes: Uint8Array<ArrayBuffer>; type: TeamIconType; width: number; height: number; version: string }

const versionOf = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex').slice(0, 16)
const iso = (ms: number) => new Date(ms).toISOString()

/** A connection that gets its icon here: not a listed service (its logo is the web app's), not an app on the computer
 * or one of Google's apps (theirs too). */
export function wantsIcon(row: Pick<Row, 'url' | 'local_app' | 'google_app'>): boolean {
  if (row.local_app || row.google_app) return false
  return !catalogAt(row.url)
}

/**
 * Where a connection's icon is looked for, in order: its own host's home page, then its registrable domain's (the
 * Public Suffix List, private section included: x.vercel.app stays x.vercel.app). Only the scheme, host and port of
 * the address: never its user name, password, path or query. None for an IP address, a single-label name, or a shared
 * platform whose pages are its customers' (onboarding/draft.ts webScope: blog.naver.com, the icon would be the
 * platform's). Pure.
 */
export function iconSites(raw: string): string[] {
  let u: URL
  try { u = new URL(raw) } catch { return [] }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return []
  const host = u.hostname.toLowerCase().replace(/\.+$/, '')
  if (!host || !host.includes('.') || net.isIP(host.replace(/^\[|\]$/g, ''))) return []
  const own = `${u.protocol}//${u.host.toLowerCase()}/`
  // a shared platform's host (its pages are its customers', by path): neither it nor its registrable domain is the
  // service's (webScope says no scope for its bare home page)
  const scope = webScope(own)
  if (!scope || scope.prefix) return []
  const out = [own]
  const site = siteOfHost(host)
  if (site && site !== host) out.push(`https://${site}/`)
  return [...new Set(out)]
}

// ---------------- the table ----------------
interface IconRow { url: string; source: IconSource; version: string | null; updated_at: string }

/** what view() says about it: the version of the icon to show, or null (the letter tile) */
export function iconVersionOf(db: Database, id: string): string | null {
  return (db.query('SELECT version FROM integration_icons WHERE integration_id = ? AND bytes IS NOT NULL').get(id) as { version: string } | null)?.version ?? null
}

/** The stored icon of a connection, or null. */
export function readIcon(db: Database, id: string): StoredIcon | null {
  const r = db.query('SELECT bytes, type, width, height, version FROM integration_icons WHERE integration_id = ? AND bytes IS NOT NULL').get(id) as { bytes: Uint8Array; type: string; width: number; height: number; version: string } | null
  if (!r) return null
  const bytes = new Uint8Array(r.bytes)
  const check = checkTeamIcon(bytes, r.type)
  return check.ok ? { bytes, type: check.type, width: check.width, height: check.height, version: r.version } : null
}

function iconRow(db: Database, id: string): IconRow | null {
  return db.query('SELECT url, source, version, updated_at FROM integration_icons WHERE integration_id = ?').get(id) as IconRow | null
}

/** Does this connection need a look now: one that wants an icon and has none yet for its address (a person's upload or
 * Remove stays at any address), or found nothing more than ICON_LOOK_AGAIN_MS ago. */
export function needsLook(db: Database, row: Pick<Row, 'id' | 'url' | 'local_app' | 'google_app'>, now = Date.now()): boolean {
  if (!wantsIcon(row) || !iconSites(row.url).length) return false
  const r = iconRow(db, row.id)
  if (!r) return true
  if (r.source === 'upload' || r.source === 'removed') return false
  if (r.url !== row.url) return true
  return r.source === 'none' && now - Date.parse(r.updated_at) > ICON_LOOK_AGAIN_MS
}

/**
 * Store a look's result, unless a person chose meanwhile (an upload or Remove is never replaced by a look) or the
 * connection is gone or has another address now (that address gets its own look). True when it was written.
 */
export function saveLook(db: Database, id: string, url: string, found: { bytes: Uint8Array<ArrayBuffer>; type: string; source: 'site' | 'ai' } | null, now = Date.now()): boolean {
  let icon: StoredIcon | null = null
  if (found) {
    const c = checkTeamIcon(found.bytes, found.type)
    if (!c.ok) found = null
    else icon = { bytes: found.bytes, type: c.type, width: c.width, height: c.height, version: versionOf(found.bytes) }
  }
  const r = db.query(`INSERT INTO integration_icons (integration_id, url, source, bytes, type, width, height, version, updated_at)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM integrations WHERE id = ? AND url = ?)
    ON CONFLICT(integration_id) DO UPDATE SET url = excluded.url, source = excluded.source, bytes = excluded.bytes, type = excluded.type,
      width = excluded.width, height = excluded.height, version = excluded.version, updated_at = excluded.updated_at
    WHERE integration_icons.source NOT IN ('upload', 'removed')`)
    .run(id, url, found && icon ? found.source : 'none', icon?.bytes ?? null, icon?.type ?? null, icon?.width ?? null, icon?.height ?? null, icon?.version ?? null, iso(now), id, url)
  return r.changes > 0
}

/** A person's choice: their upload, or Remove (the letter tile, and no look again). */
export function saveChoice(db: Database, id: string, url: string, icon: StoredIcon | null, now = Date.now()): void {
  db.query(`INSERT INTO integration_icons (integration_id, url, source, bytes, type, width, height, version, updated_at) VALUES (?,?,?,?,?,?,?,?,?)
    ON CONFLICT(integration_id) DO UPDATE SET url = excluded.url, source = excluded.source, bytes = excluded.bytes, type = excluded.type,
      width = excluded.width, height = excluded.height, version = excluded.version, updated_at = excluded.updated_at`)
    .run(id, url, icon ? 'upload' : 'removed', icon?.bytes ?? null, icon?.type ?? null, icon?.width ?? null, icon?.height ?? null, icon?.version ?? null, iso(now))
}

/**
 * An uploaded picture as the connection's icon: checked as the team logo's upload is (PNG, JPEG or WebP by its bytes,
 * at most 1 MiB, 32–4096 px a side), then made a square 256 px PNG with a see-through mark on a tile (normaliseIcon,
 * the isolated ffmpeg). Without ffmpeg, or when it fails, the checked original (it shows in a square tile, contained).
 */
export async function iconFromUpload(bytes: Uint8Array<ArrayBuffer>, declared: string, ffmpeg: string | null = which('ffmpeg')): Promise<{ ok: true; icon: StoredIcon } | { ok: false; problem: TeamIconProblem }> {
  const r = checkTeamIcon(bytes, declared)
  if (!r.ok) return r
  const n = await normaliseIcon(bytes, r, ffmpeg).catch(() => null)
  const out = n ?? { bytes, type: r.type }
  const c = checkTeamIcon(out.bytes, out.type)
  if (!c.ok) return { ok: false, problem: c.problem }
  return { ok: true, icon: { bytes: out.bytes, type: c.type, width: c.width, height: c.height, version: versionOf(out.bytes) } }
}

// ---------------- looking for it ----------------
export interface LookOptions {
  net: NetOptions
  pick?: PickOptions
  /** epoch ms: nothing is fetched after this (default ICON_LOOK_MS from now) */
  deadline?: number
  /** tests: the local web server that answers for a site address */
  site?: (site: string) => string
}

/** The service's square icon from its own sites (iconSites, in order), or null. Each site by fetchSiteIcon: only its
 * home page and the icon addresses its own markup or manifest names, plus /apple-touch-icon.png and /favicon.ico. */
export async function lookForIcon(url: string, o: LookOptions): Promise<SiteIcon | null> {
  const deadline = o.deadline ?? Date.now() + ICON_LOOK_MS
  for (const site of iconSites(url)) {
    if (Date.now() >= deadline) break
    const got = await fetchSiteIcon(o.site ? o.site(site) : site, o.net, { ...o.pick, deadline: Math.min(deadline, Date.now() + SITE_ICON_TOTAL_MS) }).catch(() => null)
    if (got) return got
  }
  return null
}

/** What a finder is given: the connection (its name and address), the sites the rules looked at, the person who made
 * it, and the network rules every fetch must use. */
export interface ConnectorIconAsk { ctx: AppContext; userId: string; locale: Locale; name: string; url: string; sites: string[]; net: NetOptions; deadline: number }
/** A finder's answer: the picture (it is checked again here: checkTeamIcon, and a fresh PNG by normaliseIcon) and the
 * address it came from (for the log), or null. */
export type ConnectorIconFinder = (a: ConnectorIconAsk) => Promise<{ bytes: Uint8Array<ArrayBuffer>; type: string; url?: string } | null>

/**
 * The hook for the AI's own look (the owner: "AI 에이전트로 연결할때"), called only when the rules found nothing and the
 * connection was made by the AI (connect_service). Nothing is registered here: the team logo's AI help (PR #715,
 * onboarding/site-icon-ai.ts runTeamIconAi) plugs in with one call at start-up, e.g. in its module:
 *   setConnectorIconFinder(async (a) => { const o = await runTeamIconAi(a.ctx, getChatRuntime(a.ctx)!, { userId: a.userId },
 *     { website: a.sites.at(-1)!, company: a.name, rule: null, net: a.net }, a.locale); return o.kind === 'set' ? o.icon : null })
 * Null takes it out again (tests).
 */
let finder: ConnectorIconFinder | null = null
export function setConnectorIconFinder(f: ConnectorIconFinder | null): void { finder = f }

/** Tests only: the local web server's network options and how a site address maps onto it. */
const testNets = new WeakMap<object, { net: NetOptions; site?: (site: string) => string; pick?: PickOptions }>()
export function setConnectorIconNetForTests(ctx: object, o: { net: NetOptions; site?: (site: string) => string; pick?: PickOptions } | null): void {
  if (o) testNets.set(ctx, o)
  else testNets.delete(ctx)
}

/** who asked for the look: the AI's connect card, a person's form, or a list that showed one without an icon */
export type LookVia = 'ai' | 'person' | 'list'
interface Job { id: string; via: LookVia; userId: string | null; locale: Locale }

/** The looks of one server: one at a time, in the background, never twice for the same connection at once. */
export class ConnectorIcons {
  private queue: Job[] = []
  private waiting = new Set<string>()
  private running: Promise<void> | null = null
  /** the INTEGRATIONS_CHANGED notice (service.ts); given by the caller to keep this module free of the service */
  notice: ((row: Row) => void) | null = null
  constructor(readonly ctx: AppContext) {}

  /** Look for this connection's icon soon, when it needs one (needsLook). */
  ask(row: Pick<Row, 'id' | 'url' | 'local_app' | 'google_app'>, via: LookVia, userId: string | null, locale: Locale): void {
    if (this.off() || this.waiting.has(row.id) || this.queue.length >= ICON_QUEUE_MAX) return
    try { if (!needsLook(this.ctx.db, row)) return } catch { return }
    this.waiting.add(row.id)
    this.queue.push({ id: row.id, via, userId, locale })
    this.running ??= this.drain().finally(() => { this.running = null })
  }

  /** the looks asked for so far are done (tests) */
  async idle(): Promise<void> { while (this.running) await this.running }

  /** a demo server answers no outside address (demo/fakes, a free-roam demo) */
  private off(): boolean { return !!demoFakesOf(this.ctx) || isFreeRoam(this.ctx.config) }

  private async drain(): Promise<void> {
    while (this.queue.length) {
      const job = this.queue.shift()!
      try { await this.run(job) } catch (err) { this.ctx.log.warn('a connector icon look failed', { err }) } finally { this.waiting.delete(job.id) }
    }
  }

  private async run(job: Job): Promise<void> {
    const db = this.ctx.db
    const row = db.query('SELECT id, scope, owner_user_id, name, url, local_app, google_app FROM integrations WHERE id = ?').get(job.id) as Row | null
    if (!row || !needsLook(db, row)) return
    // web_fetch's rule: while this server does not know its own public exit address, nothing is fetched (the next list
    // asks again), unless the install turned that check off
    await egressSettled(this.ctx)
    if (!egressOf(this.ctx).known && !exitAddressCheckOff()) return
    const test = testNets.get(this.ctx)
    const netOpts: NetOptions = { ...test?.net, blockedIps: () => [...(test?.net.blockedIps?.() ?? []), ...egressOf(this.ctx).ips] }
    const deadline = Date.now() + ICON_LOOK_MS
    const url = row.url
    let found: { bytes: Uint8Array<ArrayBuffer>; type: string; source: 'site' | 'ai' } | null = null
    const got = await lookForIcon(url, { net: netOpts, pick: test?.pick, deadline, site: test?.site })
    if (got) found = { bytes: got.bytes, type: got.type, source: 'site' }
    else if (job.via === 'ai' && finder && job.userId) {
      try {
        const ai = await finder({ ctx: this.ctx, userId: job.userId, locale: job.locale, name: row.name, url, sites: iconSites(url), net: netOpts, deadline: Date.now() + ICON_LOOK_MS })
        const checked = ai ? checkTeamIcon(ai.bytes, ai.type) : null
        if (ai && checked?.ok) {
          const n = await normaliseIcon(ai.bytes, checked).catch(() => null)
          if (n) found = { bytes: n.bytes, type: n.type, source: 'ai' }
        }
      } catch (err) { this.ctx.log.warn('the AI icon finder failed', { err }) }
    }
    const wrote = saveLook(db, row.id, url, found)
    this.ctx.log.info('connector icon look', { integration: row.id, found: found?.source ?? null, from: got ? got.source : null, wrote })
    if (wrote && found) this.notice?.(row)
  }
}

const instances = new WeakMap<AppContext, ConnectorIcons>()
export function connectorIconsOf(ctx: AppContext): ConnectorIcons {
  let s = instances.get(ctx)
  if (!s) { s = new ConnectorIcons(ctx); instances.set(ctx, s) }
  return s
}
