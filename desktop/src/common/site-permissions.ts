// "Allowed sites" of the in-app browser (design tab 5 "브라우저 안전장치"): before the AI acts on a site the person
// allows it for this turn ("once"), always (saved per team), or denies. Office-network (private) addresses have
// their own grants: allowing example.com as a public site doesn't allow it once its DNS points into the office.
// Site access "all" (the person's choice in the pane's settings or the team page's Settings > AI browser): every public
// site counts as allowed, so the AI opens public websites without asking. It never touches the office-network scope:
// those addresses still ask. The team can switch the choice off (Admin > Team settings, `browserAllowAll`): then "all"
// is refused and a saved "all" goes back to "ask" (teamAllowsAll, the last policy the team server sent, kept here).
// The person's own "Allow all websites" for the AI's web reads lives on the team server (Me.user.webAllowAll,
// docs/DECISIONS.md "Allow all websites covers the AI's web reads", "Always allow on every card"): followed both ways
// while the team allows "all" (on: this browser opens every public site too; off: back to "ask"); personAllowsAll is the
// last value the team server sent, kept here.
// Pure: persistence is the caller's (load / toJSON). Unit-tested in tests/unit/e-desktop-common.test.ts.

import { bareHost, siteOfHost } from '@mycel/shared/web-site'

export type PermissionDecision = 'once' | 'always' | 'deny'
export type SiteScope = 'site' | 'private'
/** ask: the person answers for each new site (default); all: every public website is allowed */
export type SiteAccess = 'ask' | 'all'

export interface SavedPermissions {
  /** hosts allowed always (host[:port], "www." dropped) */
  always: string[]
  /** office-network hosts allowed always */
  privateAlways: string[]
  /** absent in files written before the setting existed: 'ask' */
  siteAccess?: SiteAccess
  /** the team lets people choose "all" (the team server's policy as last seen); absent = yes (the team default) */
  teamAllowsAll?: boolean
  /** the person's "Allow all websites" on the team server was on when last seen (Me.user.webAllowAll); absent = no */
  personAllowsAll?: boolean
}

/** What the pane's ⚙ panel and the team page's Settings > AI browser show (the same value, read from the main process). */
export interface SiteSettings {
  always: string[]
  privateAlways: string[]
  siteAccess: SiteAccess
  teamAllowsAll: boolean
  /** the risk sentence's version the app's "Allow all websites" window shows (main process, pane.ts siteSettings) */
  riskVersion?: number
}

export const asSiteAccess = (v: unknown): SiteAccess => (v === 'all' ? 'all' : 'ask')

/** Keep "once" grants for this many recent turns. */
const MAX_TURNS = 32

/** host[:port] without a leading "www."; '' for non-http(s) URLs. */
export function siteKey(url: string): string {
  try {
    const u = new URL(url)
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return ''
    return u.host.toLowerCase().replace(/^www\./, '')
  } catch {
    return ''
  }
}

/**
 * The registrable domain of a hostname ("site" as browsers mean it): news.naver.com and naver.com -> naver.com,
 * media.cnn.com -> cnn.com, a.example.co.kr -> example.co.kr, alice.github.io and x.alice.github.io -> alice.github.io,
 * attacker.lovable.app -> attacker.lovable.app. The Public Suffix List with its private section (tldts), the same rule as
 * the team server's site allowance (shared/src/web-site.ts): a site the server allowed never covers more here. IP
 * literals, single-label names and public suffixes are their own site.
 */
export function registrableDomain(hostname: string): string {
  const h = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.$/, '')
  return siteOfHost(h) ?? h
}

/** The site of a host[:port] key: its registrable domain, same port. */
export function siteOf(key: string): string {
  const m = /^(\[[^\]]+\]|[^:]+)(:\d+)?$/.exec(key)
  if (!m) return key
  return `${registrableDomain(m[1])}${m[2] ?? ''}`
}

/** Two host[:port] keys belong to the same site (registrable domain and port). */
export function sameSite(a: string, b: string): boolean {
  return a === b || (Boolean(a) && Boolean(b) && siteOf(a) === siteOf(b))
}

export class SitePermissions {
  private always: Record<SiteScope, Set<string>>
  /** turnId -> scope -> hosts allowed for that turn */
  private once = new Map<string, Record<SiteScope, Set<string>>>()
  /** turnId -> scope -> what the team server said the person allowed for that turn (allowForTurn): names without a port,
   * covering every port, as the server's own site allowance does */
  private serverOnce = new Map<string, Record<SiteScope, Set<string>>>()
  private access: SiteAccess
  private policyAll: boolean
  /** the person's server value as last seen (only its change from on to off does anything) */
  private personAll: boolean

  constructor(saved?: Partial<SavedPermissions>) {
    const clean = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length < 300) : [])
    this.always = { site: new Set(clean(saved?.always)), private: new Set(clean(saved?.privateAlways)) }
    this.policyAll = saved?.teamAllowsAll !== false
    this.personAll = saved?.personAllowsAll === true
    // a file that says "all" while the team said no (edited by hand, or written before the policy arrived): ask
    this.access = this.policyAll ? asSiteAccess(saved?.siteAccess) : 'ask'
  }

  get siteAccess(): SiteAccess {
    return this.access
  }

  /** The team lets people choose "all" (Admin > Team settings). */
  get teamAllowsAll(): boolean {
    return this.policyAll
  }

  /** The person's site-access choice. Returns true when it changed (caller persists). "all" is refused while the team does not allow it. */
  setSiteAccess(v: SiteAccess): boolean {
    const next = asSiteAccess(v)
    if (next === this.access) return false
    if (next === 'all' && !this.policyAll) return false
    this.access = next
    return true
  }

  /**
   * The team's policy as the team server just said it. Off: "all" goes back to "ask" right away. Returns true when
   * anything changed (caller persists and tells both screens).
   */
  setTeamPolicy(allowAll: boolean): boolean {
    const before = `${this.policyAll}:${this.access}`
    this.policyAll = allowAll
    if (!allowAll) this.access = 'ask'
    return before !== `${this.policyAll}:${this.access}`
  }

  /**
   * The person's "Allow all websites" on the team server as it just said it (Me.user.webAllowAll). From on to off: this
   * browser goes back to "ask" too (stricter). From off to on, while the team allows it: this browser opens every site
   * too (docs/DECISIONS.md "Always allow on every card"; the owner, 2026-11-13: one "Allow all websites" is enough).
   * Returns true when anything changed (caller persists and tells both screens).
   */
  setPersonPolicy(on: boolean): boolean {
    const before = `${this.personAll}:${this.access}`
    if (this.personAll && !on) this.access = 'ask'
    if (!this.personAll && on && this.policyAll) this.access = 'all'
    this.personAll = on
    return before !== `${this.personAll}:${this.access}`
  }

  /**
   * Allowed: the host itself, or (public sites only) its whole site when the person allowed the site's own domain:
   * naver.com covers news.naver.com, news.naver.com covers only itself. Office-network grants are exact.
   */
  isAllowed(scope: SiteScope, host: string, turnId?: string): boolean {
    if (!host) return false
    if (scope === 'site' && this.access === 'all') return true
    const keys = scope === 'site' && siteOf(host) !== host ? [host, siteOf(host)] : [host]
    const once = turnId ? this.once.get(turnId)?.[scope] : undefined
    if (keys.some((k) => this.always[scope].has(k) || Boolean(once?.has(k)))) return true
    const server = turnId ? this.serverOnce.get(turnId)?.[scope] : undefined
    if (!server?.size) return false
    // the server's names carry no port (its site allowance holds on every port): the host and its site, without port
    const name = bareHost(host.replace(/^www\./, ''))
    const site = scope === 'site' ? siteOfHost(name) : null
    return server.has(name) || (!!site && server.has(site))
  }

  /** Record the person's answer. Returns true when the decision changed what is saved (caller persists). */
  grant(scope: SiteScope, host: string, decision: PermissionDecision, turnId?: string): boolean {
    if (!host || decision === 'deny') return false
    if (decision === 'always') {
      if (this.always[scope].has(host)) return false
      this.always[scope].add(host)
      return true
    }
    const key = turnId ?? '_'
    let t = this.once.get(key)
    if (!t) {
      t = { site: new Set(), private: new Set() }
      this.once.set(key, t)
      while (this.once.size > MAX_TURNS) this.once.delete(this.once.keys().next().value as string)
    }
    t[scope].add(host)
    return false
  }

  /**
   * What the person already allowed on the team server for a call (BrowserCall.sites / office: their sites for good, an
   * address its card or their own message approved, office addresses they allowed): allowed for that turn here, like a
   * "once" answer, so one site never asks twice (docs/decisions/20261125-one-site-always-desktop-browser.md). A site key
   * (naver.com) covers its subdomains as an "always" of the site does (isAllowed); an office address counts for both
   * scopes, as the pane's own office answer does. Nothing is saved: the server says it again with every call.
   */
  allowForTurn(turnId: string | undefined, sites: readonly string[], office: readonly string[] = []): void {
    if (!turnId) return
    const ok = (h: unknown): h is string => typeof h === 'string' && h.length > 0 && h.length < 300
    let t = this.serverOnce.get(turnId)
    if (!t) {
      t = { site: new Set(), private: new Set() }
      this.serverOnce.set(turnId, t)
      while (this.serverOnce.size > MAX_TURNS) this.serverOnce.delete(this.serverOnce.keys().next().value as string)
    }
    for (const h of sites) if (ok(h)) t.site.add(bareHost(h).replace(/^www\./, ''))
    for (const h of office) if (ok(h)) { const k = bareHost(h).replace(/^www\./, ''); t.site.add(k); t.private.add(k) }
  }


  /** Remove a saved site (the "allowed sites" list in the pane or in Settings > AI browser). */
  revoke(host: string): boolean {
    const a = this.always.site.delete(host)
    const b = this.always.private.delete(host)
    return a || b
  }

  /** Remove every saved site (the list's "clear all"). Returns true when something was removed. */
  revokeAll(): boolean {
    const had = this.always.site.size + this.always.private.size > 0
    this.always.site.clear()
    this.always.private.clear()
    return had
  }

  /**
   * Another person signed in (common/browser-owner.ts): forget every saved and per-turn site and go back to "ask".
   * The team's policy stays. Returns true when the saved part changed (caller persists).
   */
  resetForNewPerson(): boolean {
    const before = JSON.stringify(this.toJSON())
    this.always.site.clear()
    this.always.private.clear()
    this.once.clear()
    this.serverOnce.clear()
    this.access = 'ask'
    this.personAll = false
    return before !== JSON.stringify(this.toJSON())
  }

  forgetTurn(turnId: string): void {
    this.once.delete(turnId)
    this.serverOnce.delete(turnId)
  }

  list(): SavedPermissions {
    return { always: [...this.always.site].sort(), privateAlways: [...this.always.private].sort() }
  }

  /** The pane's ⚙ panel and Settings > AI browser. */
  settings(): SiteSettings {
    return { ...this.list(), siteAccess: this.access, teamAllowsAll: this.policyAll }
  }

  toJSON(): SavedPermissions {
    return { ...this.list(), siteAccess: this.access, teamAllowsAll: this.policyAll, ...(this.personAll ? { personAllowsAll: true } : {}) }
  }
}

/** Site questions in a row before the question card suggests "Allow all websites" / "Always allow" (once). */
export const REPEAT_HINT_AFTER = 3
/** ...counted within one turn, or across turns within this long. */
export const REPEAT_HINT_WINDOW_MS = 10 * 60_000

/**
 * The clinic pilot: logging in and moving between domains asked "AI wants to use …" for every new site, and nobody
 * found the setting. When the third site question in a row comes within one turn or a short window, its card carries
 * a hint (where the setting is, and "Always allow" per site). Shown once per pane (the team being open); questions
 * about office-network addresses do not count ("all" never covers them). Pure: unit-tested in
 * tests/unit/e-desktop-common.test.ts.
 */
export class RepeatPromptHint {
  private seen: { turnId?: string; at: number }[] = []
  private shown = false

  /** A site question is about to be shown. True when this one should carry the hint. */
  record(turnId: string | undefined, now = Date.now()): boolean {
    if (this.shown) return false
    this.seen.push({ turnId, at: now })
    if (this.seen.length > 64) this.seen.shift()
    const inARow = this.seen.filter((x) => (turnId !== undefined && x.turnId === turnId) || now - x.at <= REPEAT_HINT_WINDOW_MS).length
    if (inARow < REPEAT_HINT_AFTER) return false
    this.shown = true
    this.seen = []
    return true
  }
}
