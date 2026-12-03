// Sign-in rate limits (tab 4 "로그인 시도는 IP·계정별 횟수 제한", tab 7 "계정 탈취"). Failed attempts are rows in
// login_attempts, so limits survive a restart. The IP is always the real client IP (socket peer or relay OPEN
// metadata, RequestInfo.ip), never a client header; when it is unknown only the account limit applies.
import type { Database } from 'bun:sqlite'

export interface Limits {
  /** sliding window */
  windowMs: number
  /** failed password attempts per account (lower-cased username) */
  perAccount: number
  /** failed password attempts per client IP, across accounts */
  perIp: number
  /** the same, for sign-ins from the person's own network (`net` scope), which many people can share */
  perNetIp: number
  /** wrong re-entered / current passwords per signed-in person (owner-reauth, password change) */
  perReauth: number
  /** unknown invite / reset / setup tokens per client IP */
  perTokenIp: number
  /** join attempts through one team invite link (auth/team-links.ts), from anywhere, right or wrong */
  perLink: number
  /** one-time desktop sign-in codes a signed-in person makes ("Continue in the Mac app", auth/app-signin.ts) */
  perAppCode: number
  /** Google sign-ins started per client IP, right or wrong (auth/google-login.ts): each one is a row and a page at Google */
  perGoogleStart: number
  /** wrong sign-in codes (two-step sign-in, routes/auth.ts) per sign-in session, in `windowMs` */
  perMfa: number
  /** wrong codes of one person in `mfaDayMs`, across sign-ins and networks: never a refusal of its own (round 2 of the
   * re-audit 2026-12-03: an attacker could fill it and lock the real person out). At it the person is "under attack":
   * the owners are told and each network gets only `perMfaNetDayUnderAttack` wrong authenticator codes */
  perMfaDay: number
  /** wrong authenticator codes of one person from one network (codeNet) in `mfaDayMs` */
  perMfaNetDay: number
  /** the same while the person is under attack (perMfaDay reached): a network's first code is still checked */
  perMfaNetDayUnderAttack: number
  /** authenticator codes one person may get wrong a day from networks where they never passed the code step (all of
   * them together): the ceiling on guessing from unlimited networks. Known networks, trusted devices and recovery codes
   * never count on it, so filling it locks nobody out */
  perMfaUnknownDay: number
  /** wrong authenticator codes one person may enter a day on one network where they passed the code step before
   * (shared: an office, a carrier NAT); past it, that network takes recovery codes and trusted devices only */
  perMfaKnownNetDay: number
  /** wrong authenticator codes one person may enter a day from one address (limitIp: an IPv4 address, an IPv6 /64) */
  perMfaIpDay: number
  /** wrong recovery codes one person may enter a day from one network where they never passed the code step */
  perMfaRecoveryNetDay: number
  /** wrong recovery codes one person may enter a day from one address (limitIp) of a network they passed on */
  perMfaRecoveryIpDay: number
  /** wrong recovery codes one person may enter a day from all networks they never passed on together (never applied on a
   * known network) */
  perMfaRecoveryUnknownDay: number
  mfaDayMs: number
}

export const DEFAULT_LIMITS: Limits = { windowMs: 15 * 60_000, perAccount: 10, perIp: 30, perNetIp: 300, perReauth: 5, perTokenIp: 30, perLink: 30, perAppCode: 10, perGoogleStart: 30, perMfa: 5, perMfaDay: 20, perMfaNetDay: 10, perMfaNetDayUnderAttack: 1, perMfaUnknownDay: 100, perMfaKnownNetDay: 200, perMfaIpDay: 50, perMfaRecoveryNetDay: 20, perMfaRecoveryIpDay: 50, perMfaRecoveryUnknownDay: 100, mfaDayMs: 24 * 3600_000 }

export type LimitKind = 'account' | 'ip' | 'net-ip' | 'reauth' | 'token-ip' | 'link' | 'app-code' | 'google-start' | 'mfa' | 'mfa-day' | 'mfa-net' | 'mfa-unknown-day' | 'mfa-known-net' | 'mfa-ip' | 'mfa-recovery-net' | 'mfa-recovery-ip' | 'mfa-recovery-unknown-day'
/** `limit`: this key's limit instead of its kind's (the code step tightens a network's while the person is under attack) */
export interface LimitKey { kind: LimitKind; id: string; limit?: number }

/**
 * Where a sign-in attempt counts for its account's limit (security review round 4: before, one counter per account
 * meant ten wrong passwords from anywhere on the internet locked the owner and every desk out, even at the Mac):
 *   internet  through the office public address or the relay, from a network the person never signed in from:
 *             one counter per account (the key it always had), so a botnet still gets ten guesses per 15 minutes
 *   office    straight to this server (office LAN / dev), not a known network: its own counter, which internet
 *             failures never touch
 *   net       the Mac itself (loopback), or a network the person signed in from before (the office's public IP for
 *             the desks on the internet address): a counter of its own for that network
 */
export type AccountScope = { kind: 'internet' } | { kind: 'office' } | { kind: 'net'; net: string }

export const accountKey = (username: string, scope: AccountScope = { kind: 'internet' }): LimitKey => {
  const u = username.toLowerCase()
  return { kind: 'account', id: scope.kind === 'internet' ? u : scope.kind === 'office' ? `${u}|office` : `${u}|net:${scope.net}` }
}

/** a known sign-in network is remembered this long */
export const KNOWN_NET_MS = 90 * 86400_000
/** at most this many known networks per person (the newest) */
export const KNOWN_NETS_MAX = 20
/**
 * The id an IP's limit counts under: an IPv4 address as is, an IPv6 address by its /64 network. One machine on a LAN
 * can give itself any number of IPv6 addresses in its /64 (link-local fe80::/64 needs no router), so counting each
 * address apart would let it try without limit; a /64 is what one network segment gets.
 */
export function limitIp(ip: string): string {
  if (!ip.includes(':')) return ip
  const bare = ip.replace(/%.*$/, '').toLowerCase()
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(bare)
  if (mapped) return mapped[1]!
  const [head = '', tail = ''] = bare.split('::')
  const h = head ? head.split(':') : [], t = bare.includes('::') && tail ? tail.split(':') : []
  const groups = bare.includes('::') ? [...h, ...Array(Math.max(0, 8 - h.length - t.length)).fill('0'), ...t] : h
  if (groups.length < 4) return bare
  return groups.slice(0, 4).map((g) => g.replace(/^0+(?=.)/, '')).join(':') + '::/64'
}

export const ipKeys = (ip: string | null): LimitKey[] => (ip ? [{ kind: 'ip', id: limitIp(ip) }] : [])
export const netIpKeys = (ip: string | null): LimitKey[] => (ip ? [{ kind: 'net-ip', id: limitIp(ip) }] : [])
export const reauthKey = (userId: string): LimitKey => ({ kind: 'reauth', id: userId })
export const tokenIpKeys = (ip: string | null): LimitKey[] => (ip ? [{ kind: 'token-ip', id: limitIp(ip) }] : [])
export const linkKey = (linkId: string): LimitKey => ({ kind: 'link', id: linkId })
export const appCodeKey = (userId: string): LimitKey => ({ kind: 'app-code', id: userId })
/** wrong sign-in codes of one sign-in session (re-audit 2026-12-03 P2: no longer the person's re-check counter, so a
 * password holder guessing codes in their own sign-in neither locks the real person's code step nor their re-checks) */
export const mfaKey = (sessionId: string): LimitKey => ({ kind: 'mfa', id: sessionId })
/**
 * The network a code-step try counts under (round 2 of the re-audit 2026-12-03): an IPv4 /24, an IPv6 /48, one bucket
 * when the IP is unknown. Coarser than limitIp, so one attacker's neighbouring addresses (a cloud range, the /64s of
 * one /48) are one network; the real person is almost never in the attacker's /24 or /48.
 */
export function codeNet(ip: string | null): string {
  if (!ip) return 'unknown'
  const l = limitIp(ip)
  if (!l.includes(':')) {
    const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.\d{1,3}$/.exec(l)
    return m ? `${m[1]}.${m[2]}.${m[3]}.0/24` : l
  }
  const groups = l.replace(/::\/64$/, '').split(':')
  return groups.length >= 3 ? `${groups.slice(0, 3).join(':')}::/48` : l
}
/** wrong codes of one person, across sign-ins and networks, per day (Limits.perMfaDay): counted, never refusing */
export const mfaDayKey = (userId: string): LimitKey => ({ kind: 'mfa-day', id: userId })
/** wrong authenticator codes of one person from one network (codeNet), per day (Limits.perMfaNetDay) */
export const mfaNetKey = (userId: string, net: string, limit?: number): LimitKey => ({ kind: 'mfa-net', id: `${userId}|${net}`, ...(limit === undefined ? {} : { limit }) })
/** wrong authenticator codes of one person from networks they never passed the code step on, per day
 * (Limits.perMfaUnknownDay) */
export const mfaUnknownDayKey = (userId: string): LimitKey => ({ kind: 'mfa-unknown-day', id: userId })
/** wrong authenticator codes of one person on one network they passed the code step on, per day */
export const mfaKnownNetKey = (userId: string, net: string): LimitKey => ({ kind: 'mfa-known-net', id: `${userId}|${net}` })
/** wrong authenticator codes of one person from one address (limitIp), per day */
export const mfaIpKey = (userId: string, ip: string | null): LimitKey => ({ kind: 'mfa-ip', id: `${userId}|${ip ? limitIp(ip) : 'unknown'}` })
/** wrong recovery codes of one person from one network they never passed the code step on, per day */
export const mfaRecoveryNetKey = (userId: string, net: string): LimitKey => ({ kind: 'mfa-recovery-net', id: `${userId}|${net}` })
/** wrong recovery codes of one person from one address (limitIp) of a known network, per day */
export const mfaRecoveryIpKey = (userId: string, ip: string | null): LimitKey => ({ kind: 'mfa-recovery-ip', id: `${userId}|${ip ? limitIp(ip) : 'unknown'}` })
/** wrong recovery codes of one person from networks they never passed on, all together, per day */
export const mfaRecoveryUnknownDayKey = (userId: string): LimitKey => ({ kind: 'mfa-recovery-unknown-day', id: userId })
/** a network where the person passed the code step is remembered this long */
export const KNOWN_CODE_NET_MS = 90 * 86400_000
/** the kinds that count over `mfaDayMs` instead of `windowMs` */
const DAY_KINDS: readonly LimitKind[] = ['mfa-day', 'mfa-net', 'mfa-unknown-day', 'mfa-known-net', 'mfa-ip', 'mfa-recovery-net', 'mfa-recovery-ip', 'mfa-recovery-unknown-day']
export const googleStartKeys = (ip: string | null): LimitKey[] => (ip ? [{ kind: 'google-start', id: limitIp(ip) }] : [])

const keyStr = (k: LimitKey) => `${k.kind}:${k.id}`

export class RateLimiter {
  constructor(private db: Database, public limits: Limits = DEFAULT_LIMITS, public now: () => number = Date.now) {}

  private limitOf(k: LimitKey): number {
    if (k.limit !== undefined) return k.limit
    switch (k.kind) {
      case 'account': return this.limits.perAccount
      case 'ip': return this.limits.perIp
      case 'net-ip': return this.limits.perNetIp
      case 'reauth': return this.limits.perReauth
      case 'token-ip': return this.limits.perTokenIp
      case 'link': return this.limits.perLink
      case 'app-code': return this.limits.perAppCode
      case 'google-start': return this.limits.perGoogleStart
      case 'mfa': return this.limits.perMfa
      case 'mfa-day': return this.limits.perMfaDay
      case 'mfa-net': return this.limits.perMfaNetDay
      case 'mfa-unknown-day': return this.limits.perMfaUnknownDay
      case 'mfa-known-net': return this.limits.perMfaKnownNetDay
      case 'mfa-ip': return this.limits.perMfaIpDay
      case 'mfa-recovery-net': return this.limits.perMfaRecoveryNetDay
      case 'mfa-recovery-ip': return this.limits.perMfaRecoveryIpDay
      case 'mfa-recovery-unknown-day': return this.limits.perMfaRecoveryUnknownDay
    }
  }
  private windowOf(k: LimitKey): number {
    return DAY_KINDS.includes(k.kind) ? this.limits.mfaDayMs : this.limits.windowMs
  }

  /** How many attempts of this key are in its window (the code step: is the person under attack?). */
  count(k: LimitKey): number {
    return (this.db.query('SELECT COUNT(*) AS n FROM login_attempts WHERE key = ? AND at > ?').get(keyStr(k), this.now() - this.windowOf(k)) as { n: number }).n
  }

  /** Seconds to wait when any key is over its limit, else 0. */
  retryAfter(keys: LimitKey[]): number {
    const now = this.now()
    let wait = 0
    for (const k of keys) {
      const limit = this.limitOf(k), windowMs = this.windowOf(k)
      const rows = this.db.query('SELECT at FROM login_attempts WHERE key = ? AND at > ? ORDER BY at DESC LIMIT ?')
        .all(keyStr(k), now - windowMs, limit) as { at: number }[]
      if (rows.length >= limit) {
        // the limit-th newest attempt must leave the window before another try is allowed
        const oldest = rows[rows.length - 1]!.at
        wait = Math.max(wait, Math.ceil((oldest + windowMs - now) / 1000))
      }
    }
    return Math.max(wait, 0)
  }

  /**
   * Check the limits and, when under them, count this attempt right away (before the slow password check), so
   * concurrent requests cannot all pass the check before any failure is recorded. Throws nothing: returns the wait
   * in seconds (> 0 = refused, nothing recorded) or a hold whose `release()` un-counts the attempt when it succeeded.
   * `countOnly` keys are counted with the attempt but do not refuse it (accounts.ts login: the IP counter of a sign-in
   * from the person's own network).
   */
  hold(keys: LimitKey[], countOnly: LimitKey[] = []): { wait: number; release(): void } {
    const wait = this.retryAfter(keys)
    if (wait > 0) return { wait, release() {} }
    const at = this.now()
    const ids: number[] = []
    const q = this.db.query('INSERT INTO login_attempts (key, at) VALUES (?, ?)')
    this.db.transaction(() => { for (const k of [...keys, ...countOnly]) ids.push(Number(q.run(keyStr(k), at).lastInsertRowid)) })()
    return {
      wait: 0,
      release: () => {
        const del = this.db.query('DELETE FROM login_attempts WHERE id = ?')
        this.db.transaction(() => { for (const id of ids) del.run(id) })()
      },
    }
  }

  fail(keys: LimitKey[]): void {
    const at = this.now()
    const q = this.db.query('INSERT INTO login_attempts (key, at) VALUES (?, ?)')
    this.db.transaction(() => { for (const k of keys) q.run(keyStr(k), at) })()
  }

  clear(k: LimitKey): void {
    this.db.query('DELETE FROM login_attempts WHERE key = ?').run(keyStr(k))
  }

  /** Take back the newest counted attempt of this key: what hold().release() does inside one request, for an attempt
   * whose end comes in a later one (a Google join counted at its start, its account made at Google's return:
   * auth/google-signup.ts). */
  forgive(k: LimitKey): void {
    this.db.query('DELETE FROM login_attempts WHERE id = (SELECT id FROM login_attempts WHERE key = ? ORDER BY at DESC, id DESC LIMIT 1)').run(keyStr(k))
  }

  /** Clear every counter of an account, in every scope (password reset by an admin or a reset link). */
  clearAccount(username: string): void {
    const k = keyStr(accountKey(username))
    this.db.query('DELETE FROM login_attempts WHERE key = ? OR substr(key, 1, ?) = ?').run(k, k.length + 1, `${k}|`)
    // and the person's daily code counters: a new password ends whoever filled them (re-audit 2026-12-03)
    const u = this.db.query('SELECT id FROM users WHERE lower(username) = ?').get(username.toLowerCase()) as { id: string } | null
    if (u) this.clearMfaDay(u.id)
  }

  /** Clear a person's daily code counters, every network (a new password, an authenticator reset: auth/mfa.ts resetMfa). */
  clearMfaDay(userId: string): void {
    clearMfaCounters(this.db, userId)
  }

  /** Did this person pass the code step on this network (codeNet) within KNOWN_CODE_NET_MS? Never set by a password
   * alone (login_nets is: an attacker with the password has those). */
  knownCodeNet(userId: string, net: string): boolean {
    // never the bucket of unknown addresses; never a row from before the person's current authenticator (a row an
    // older build left after a reset)
    if (net === 'unknown') return false
    return !!this.db.query(`SELECT 1 FROM mfa_code_nets n JOIN user_mfa m ON m.user_id = n.user_id
      WHERE n.user_id = ? AND n.net = ? AND n.last_at > ? AND m.enabled_at IS NOT NULL AND n.last_at >= m.enabled_at`).get(userId, net, new Date(this.now() - KNOWN_CODE_NET_MS).toISOString())
  }

  /** The person passed the code step on this network (a right code at sign-in or enrolment). */
  rememberCodeNet(userId: string, net: string): void {
    if (net === 'unknown') return
    const at = new Date(this.now()).toISOString()
    this.db.transaction(() => {
      this.db.query('INSERT INTO mfa_code_nets (user_id, net, last_at) VALUES (?, ?, ?) ON CONFLICT (user_id, net) DO UPDATE SET last_at = excluded.last_at').run(userId, net, at)
      this.db.query('DELETE FROM mfa_code_nets WHERE user_id = ? AND (last_at <= ? OR net NOT IN (SELECT net FROM mfa_code_nets WHERE user_id = ? ORDER BY last_at DESC LIMIT ?))')
        .run(userId, new Date(this.now() - KNOWN_CODE_NET_MS).toISOString(), userId, KNOWN_NETS_MAX)
    })()
  }

  /** Did this person sign in from this network (limitIp) within KNOWN_NET_MS? */
  knownNet(userId: string, net: string): boolean {
    return !!this.db.query('SELECT 1 FROM login_nets WHERE user_id = ? AND net = ? AND last_at > ?').get(userId, net, this.now() - KNOWN_NET_MS)
  }

  /** Remember a network this person just signed in from (after a correct password, invite or reset link). */
  rememberNet(userId: string, net: string): void {
    const now = this.now()
    this.db.transaction(() => {
      this.db.query('INSERT INTO login_nets (user_id, net, last_at) VALUES (?, ?, ?) ON CONFLICT (user_id, net) DO UPDATE SET last_at = excluded.last_at').run(userId, net, now)
      this.db.query('DELETE FROM login_nets WHERE user_id = ? AND (last_at <= ? OR net NOT IN (SELECT net FROM login_nets WHERE user_id = ? ORDER BY last_at DESC LIMIT ?))')
        .run(userId, now - KNOWN_NET_MS, userId, KNOWN_NETS_MAX)
    })()
  }

  sweep(): number {
    // the daily code counters keep their rows for their own day
    return this.db.query("DELETE FROM login_attempts WHERE at <= ? AND ((key NOT LIKE 'mfa-day:%' AND key NOT LIKE 'mfa-net:%' AND key NOT LIKE 'mfa-unknown-day:%' AND key NOT LIKE 'mfa-known-net:%' AND key NOT LIKE 'mfa-ip:%' AND key NOT LIKE 'mfa-recovery-net:%' AND key NOT LIKE 'mfa-recovery-ip:%' AND key NOT LIKE 'mfa-recovery-unknown-day:%') OR at <= ?)")
      .run(this.now() - this.limits.windowMs, this.now() - Math.max(this.limits.mfaDayMs, this.limits.windowMs)).changes
  }
}

/** Delete every daily code counter of a person (all networks; also the per-person rows an older build kept as
 * `mfa-recovery-day`, and this build's earlier `mfa-recovery-net`). `id` of the per-network kinds starts with the user
 * id and a `|`. */
export function clearMfaCounters(db: Database, userId: string): void {
  const del = db.query('DELETE FROM login_attempts WHERE substr(key, 1, ?) = ?')
  for (const kind of ['mfa-net', 'mfa-recovery-net', 'mfa-known-net', 'mfa-ip', 'mfa-recovery-ip']) { const p = `${kind}:${userId}|`; del.run(p.length, p) }
  db.query('DELETE FROM login_attempts WHERE key IN (?, ?, ?, ?)').run(`mfa-day:${userId}`, `mfa-recovery-day:${userId}`, `mfa-unknown-day:${userId}`, `mfa-recovery-unknown-day:${userId}`)
}
