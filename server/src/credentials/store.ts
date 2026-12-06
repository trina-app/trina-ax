// The AI connection pool (engine_credentials, migration 106): rows, their secrets through the vault, what the screen
// shows (state, this month's use), and the notices to the owner and admins. Owner: A. Every function here keeps
// secrets out of return values that leave the server, out of logs and out of audit details (security T5).
import crypto from 'node:crypto'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import type { Credential, CredentialKind, CredentialState, Locale, ServerEventInput } from '@mycel/shared/api'
import { CREDENTIAL_USED_DAYS } from '@mycel/shared/api'
import { sharedSubscriptionsAllowed } from './policy'
import { allowedCredentialKinds, isFreeRoam, modelUpstreams, type AllowedKinds, type AppConfig, type ModelUpstreams } from '../app-config'
import { audit } from '../admin/audit'
import { periodEnd } from '../admin/budgets'
import { teamTimeZone } from '../admin/settings'
import type { AppContext } from '../context'
import type { Logger } from '../log'
import { resolveLayout } from '../system/layout'
import { zonedDay } from '../system/time-zone'
import { ct, ctAll, fmtDate, fmtTime, type CT } from './i18n'
import { Sealer } from './seal'
import { Vault, VaultError } from './vault'

export interface CredRow {
  id: string; kind: CredentialKind; label: string; owner_user_id: string | null; priority: number; disabled: number
  status: 'ok' | 'invalid' | 'needs_reconnect'; status_code: string | null; secret_enc: string; key_version: number
  fingerprint: string; hint: string | null; meta: string; expires_at: string | null; limited_until: string | null
  spend_limit_usd: number | null; spend_limit_tokens: number | null; spend_limit_action: 'warn' | 'block'
  last_used_at: string | null; checked_at: string | null; created_by: string | null; created_at: string; updated_at: string
}
export const ROW_COLS = 'id, kind, label, owner_user_id, priority, disabled, status, status_code, secret_enc, key_version, fingerprint, hint, meta, expires_at, limited_until, spend_limit_usd, spend_limit_tokens, spend_limit_action, last_used_at, checked_at, created_by, created_at, updated_at'

export interface CredMeta {
  issuedAt?: string; planType?: string | null; accountRef?: string; emailMasked?: string | null; accessExpiresAt?: string | null; lastRefreshAt?: string | null; fedramp?: boolean; from?: string
  /** anthropic-api-key: the host of the Anthropic-compatible gateway (engine.anthropicGateway) the key was made for;
   * absent = an Anthropic key. A key is only ever sent where it was made for (unusable: kind_off elsewhere). */
  gateway?: string
  /** a team connection whose assignments were all removed with their deleted groups and people (credentials/assignees.ts):
   * switched off, and not switched on again until someone chooses who uses it (service.ts updateCredential) */
  assigneesGone?: boolean
  /** a refused account: what the provider said (cleaned, never a secret), when it was first marked with this code
   * (`at`) and when it was last checked (`checkedAt`: confirm.ts, the background re-check); cleared when it works again */
  refusal?: Refusal
}
export interface Refusal {
  status: number | null; type: string; message: string; code: string; at: string; checkedAt?: string
  /** marked although its free check passed (refused again right after): the background re-check would only pass it
   * again, so it is not asked (confirm.ts recheckDue) */
  checkPasses?: boolean
}

/** the secret JSON of each kind (never leaves the server) */
export interface Secrets {
  'anthropic-oauth': { token: string }
  'anthropic-api-key': { key: string }
  'openai-api-key': { key: string }
  chatgpt: { idToken: string; accessToken: string; refreshToken: string; accountId: string; lastRefresh: string | null }
}

export const SUBSCRIPTION = new Set<CredentialKind>(['anthropic-oauth', 'chatgpt'])
/** 429 codes (proxy/codex-path.ts, kept as the connection's status_code with its limited_until) that mean the account is
 * out of credit or over its own spend limit: waiting does not help, someone has to add credit or raise the limit */
const CREDIT_CODES = new Set(['insufficient_quota', 'credit_balance_exhausted', 'organization_usage_limit_exceeded'])
export const isCreditLimit = (code: string | null | undefined) => !!code && (CREDIT_CODES.has(code) || /_spend_limit_exceeded$/.test(code))
export const EXPIRING_MS = 14 * 24 * 3600_000
export const CLAUDE_TOKEN_LIFETIME_MS = 365 * 24 * 3600_000

export interface Notice { level: 'info' | 'warn' | 'error'; code: string; message: Record<Locale, string>; link?: string }

/** What the credential code needs from the server (a narrow piece of AppContext, so tests can build one). */
export interface CredCtx {
  db: Database
  vault: Vault
  sealer: Sealer
  config: Pick<AppConfig, 'engine' | 'mode' | 'dataDir'> & Partial<Pick<AppConfig, 'demo'>>
  /** the kinds this server allows, and its Anthropic-compatible gateway (app-config allowedCredentialKinds) */
  allowedKinds: Set<CredentialKind> & { gateway: string | null }
  upstreams: ModelUpstreams
  log: Pick<Logger, 'info' | 'warn' | 'error'>
  /** send a notice to these people (default: the active owner and admins) */
  notify(n: Notice, to?: string[]): void
  /** one realtime event to one person (ChatGPT sign-in progress) */
  publish(userId: string, ev: ServerEventInput): void
  /** one realtime event to everyone signed in (connectionsChanged) */
  publishAll(ev: ServerEventInput): void
  /** what reads the team's AI connections and keeps a copy: told by connectionsChanged (admin/engines.ts drops the
   * engines' last check) */
  changeListeners: Set<() => void>
  fetch: typeof fetch
  now(): number
  /** decrypted secrets, re-read when the row's updated_at changes (never logged) */
  cache: Map<string, { updatedAt: string; value: unknown }>
  /** notices sent: `${credentialId}|${code}` -> time (at most one an hour per connection and code) */
  noticed: Map<string, number>
  /** helpers the proxy, the turn and the login share (filled by their modules) */
  extra: Record<string, unknown>
  /** the server's secrets folder (resolveLayout secretsDir): the older token file lives there (deleteCredential) */
  secretsDir?: string
}

export function makeCredCtx(o: {
  db: Database; secretsDir: string; config: CredCtx['config']; log: CredCtx['log']
  notify?: CredCtx['notify']; publish?: CredCtx['publish']; publishAll?: CredCtx['publishAll']; fetch?: typeof fetch; now?: () => number
}): CredCtx {
  return {
    db: o.db, vault: new Vault(o.secretsDir), sealer: new Sealer(o.secretsDir, o.now), config: o.config,
    allowedKinds: allowedCredentialKinds(o.config), upstreams: modelUpstreams(o.config), log: o.log,
    notify: o.notify ?? (() => {}), publish: o.publish ?? (() => {}), publishAll: o.publishAll ?? (() => {}), changeListeners: new Set(),
    fetch: o.fetch ?? fetch, now: o.now ?? Date.now, cache: new Map(), noticed: new Map(), extra: {}, secretsDir: o.secretsDir,
  }
}

const ctxs = new WeakMap<AppContext, CredCtx>()
/** The credential context if this server already made one (nothing is created: no keys, no folders). */
export const existingCredentialsOf = (ctx: AppContext): CredCtx | undefined => ctxs.get(ctx)
/** The credential context of a running server (one per AppContext). */
export function credentialsOf(ctx: AppContext): CredCtx {
  let c = ctxs.get(ctx)
  if (!c) {
    c = makeCredCtx({
      db: ctx.db, secretsDir: resolveLayout(ctx.config).secretsDir, config: ctx.config, log: ctx.log.child({ c: 'credentials' }),
      publish: (userId, ev) => { try { ctx.services.realtime.publish(userId, ev) } catch {} },
      publishAll: (ev) => { try { ctx.services.realtime.publishEach(() => ev) } catch {} },
    })
    c.notify = (n, to) => {
      try {
        const people = to ?? admins(ctx.db)
        const loc = new Map((ctx.db.query(`SELECT id, locale FROM users WHERE id IN (${people.map(() => '?').join(',') || "''"})`).all(...people) as { id: string; locale: Locale | null }[]).map((u) => [u.id, u.locale]))
        for (const id of people) ctx.services.realtime.publish(id, { type: 'notice', data: { level: n.level, code: n.code, message: n.message[loc.get(id) ?? 'en'] ?? n.message.en, ...(n.link ? { link: n.link } : {}) } })
      } catch (e) { ctx.log.warn('could not notify about an AI connection', { err: e }) }
    }
    ctxs.set(ctx, c)
  }
  return c
}

/** open composers and Admin › AI providers ask GET /api/engines (and the "no AI" banner its state) again */
const ENGINES_CHANGED = { type: 'notice', data: { level: 'info', code: 'engine_choice_changed', message: '' } } as const

/**
 * The team's AI connections changed (one added, signed in again, replaced, checked, removed, switched or handed over):
 * whatever keeps a copy of their state drops it (an engine said "sign-in needed" for up to 10 minutes after a browser
 * sign-in), then every open screen asks again. Never throws.
 */
export function connectionsChanged(cc: CredCtx) {
  for (const f of cc.changeListeners) {
    try { f() } catch (e) { cc.log.warn('could not drop a copy of the AI connections\' state', { err: e }) }
  }
  cc.publishAll(ENGINES_CHANGED)
}

export function admins(db: Database): string[] {
  return (db.query("SELECT id FROM users WHERE role IN ('owner','admin') AND status = 'active' AND deleted_at IS NULL").all() as { id: string }[]).map((r) => r.id)
}

/** What changed, for the notice (the inbox row's `action`, and the text that goes with it) */
export type ChangeAction = 'added' | 'replaced' | 'removed' | 'disabled' | 'reassigned' | 'zero_limit' | 'shared_on' | 'engine' | 'personal_disabled' | 'personal_removed' | 'personal_login_stopped'
const CHANGE_TEXT: Record<ChangeAction, keyof typeof CT> = {
  added: 'nAdminAdded', replaced: 'nAdminReplaced', removed: 'nAdminRemoved', disabled: 'nAdminDisabled', reassigned: 'nAdminReassigned',
  zero_limit: 'nAdminZeroLimit', shared_on: 'nAdminSharedOn', engine: 'nAdminEngine', personal_disabled: 'nPersonalDisabled', personal_removed: 'nPersonalRemoved', personal_login_stopped: 'nPersonalLoginStopped',
}
/** One change, told to `to`: a live notice now (cc.notify, the channel the connection notices use) and a row in their
 * inbox for when they are away (credential_change_notices). Who and what only; `subject` is a connection's name or the
 * engine's address and model, never a token or key. Never throws. */
function tellChange(cc: CredCtx, to: string[], who: string, action: ChangeAction, subject: string, vars: Record<string, string>, link: string | null) {
  try {
    const at = new Date(cc.now()).toISOString()
    for (const id of to) {
      cc.db.query("INSERT INTO credential_change_notices(id,user_id,event_type,source_id,actor_name,action,subject,created_at,suppressed) VALUES(?,?,?,?,?,?,?,?,0)")
        .run(crypto.randomUUID(), id, 'credential.change', crypto.randomUUID(), who, action, subject.slice(0, 200), at)
      cc.publish(id, { type: 'notice', data: { level: 'info', code: 'notifications.changed', message: '' } })
    }
    cc.notify({ level: 'info', code: 'credential_admin_change', message: ctAll(CHANGE_TEXT[action], { who, label: subject, ...vars }), ...(link ? { link } : {}) }, to)
  } catch (e) { cc.log.warn('could not tell about a change to the AI connections', { err: e }) }
}
/**
 * Someone who is not the owner changed the team's AI (a connection added, replaced, removed, switched off, given to
 * other people or a zero limit; shared subscriptions turned on; the API engine settings): every active owner is told,
 * live and in their inbox. The owner's own changes send nothing. A person who was an admin a moment ago (demoted while
 * a sign-in ran) is not the owner either, so they are told too.
 */
export function noticeOwners(cc: CredCtx, actor: string | null, action: ChangeAction, subject: string, vars: Record<string, string> = {}) {
  try {
    if (!actor) return
    const who = cc.db.query(`SELECT name, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE id = ?`).get(actor) as { name: string; role: string } | null
    if (!who || who.role === 'owner') return
    const owners = (cc.db.query("SELECT id FROM users WHERE role = 'owner' AND status = 'active' AND deleted_at IS NULL").all() as { id: string }[]).map((r) => r.id)
    if (owners.length) tellChange(cc, owners, who.name, action, subject, vars, '/admin/credentials')
  } catch (e) { cc.log.warn('could not tell the owner about a change to the AI connections', { err: e }) }
}
/** The owner or an admin switched off or removed a member's own connection: that member is told (live and in the inbox). */
export function noticeMember(cc: CredCtx, member: string, actor: string, action: 'personal_disabled' | 'personal_removed' | 'personal_login_stopped', label: string) {
  try {
    if (member === actor) return
    const who = (cc.db.query('SELECT name FROM users WHERE id = ?').get(actor) as { name: string } | null)?.name
    if (who) tellChange(cc, [member], who, action, label, {}, '/settings/credentials')
  } catch (e) { cc.log.warn('could not tell a member about a change to their AI connection', { err: e }) }
}

export const fingerprintOf = (s: string) => crypto.createHash('sha256').update(s).digest('hex').slice(0, 16)
/** the value the fingerprint is taken of (the one that identifies the connection) */
export function mainSecret(kind: CredentialKind, v: Secrets[CredentialKind]): string {
  if (kind === 'anthropic-oauth') return (v as Secrets['anthropic-oauth']).token
  if (kind === 'chatgpt') return 'chatgpt-account:' + (v as Secrets['chatgpt']).accountId
  return (v as Secrets['anthropic-api-key']).key
}

export function getRow(db: Database, id: string): CredRow | null {
  return db.query(`SELECT ${ROW_COLS} FROM engine_credentials WHERE id = ?`).get(id) as CredRow | null
}
export function listRows(db: Database): CredRow[] {
  return db.query(`SELECT ${ROW_COLS} FROM engine_credentials ORDER BY owner_user_id IS NOT NULL, priority, created_at, id`).all() as CredRow[]
}
/** SQL: the row's meta with `assigneesGone` set (CredMeta), for an UPDATE of engine_credentials */
export const ASSIGNEES_GONE = `json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.assigneesGone', json('true'))`
export function metaOf(r: Pick<CredRow, 'meta'>): CredMeta {
  try { const m = JSON.parse(r.meta); return m && typeof m === 'object' ? m : {} } catch { return {} }
}

/** The decrypted secret of a row; null (and the row marked needs_reconnect, audited, admins told) when it does not
 * decrypt: another key, a missing key file, a changed row. */
export function secretOf<K extends CredentialKind>(cc: CredCtx, row: CredRow & { kind: K }): Secrets[K] | null {
  const c = cc.cache.get(row.id)
  if (c && c.updatedAt === row.updated_at) return c.value as Secrets[K]
  try {
    const v = cc.vault.decrypt(row.id, row.kind, row.secret_enc, row.key_version) as Secrets[K]
    cc.cache.set(row.id, { updatedAt: row.updated_at, value: v })
    return v
  } catch (e) {
    if (!(e instanceof VaultError)) throw e
    cc.cache.delete(row.id)
    if (row.status !== 'needs_reconnect' || row.status_code !== 'decrypt_failed') {
      cc.db.query("UPDATE engine_credentials SET status = 'needs_reconnect', status_code = 'decrypt_failed', updated_at = ? WHERE id = ?").run(new Date(cc.now()).toISOString(), row.id)
      audit(cc.db, { actor: null, action: 'credential.decrypt_failed', target: row.id, detail: { keyVersion: row.key_version } })
      cc.log.warn('an AI connection could not be decrypted', { credential: row.id, keyVersion: row.key_version })
      notifyAboutConnection(cc, row, { level: 'error', code: 'credential_needs_reconnect', message: ctAll('nNeedsReconnect', { label: row.label }), link: '/admin/credentials' }, ctAll('nOwnNeedsReconnect', { label: row.label }))
    }
    return null
  }
}

/** Encrypt and store a new secret on a row (same transaction as the caller's other changes). */
export function writeSecret(cc: CredCtx, id: string, kind: CredentialKind, value: Secrets[CredentialKind], extra: Partial<Pick<CredRow, 'meta' | 'fingerprint' | 'hint' | 'status' | 'status_code' | 'expires_at' | 'limited_until' | 'checked_at'>> = {}) {
  const { enc, keyVersion } = cc.vault.encrypt(id, kind, value)
  const now = new Date(cc.now()).toISOString()
  const sets = ['secret_enc = ?', 'key_version = ?', 'updated_at = ?']
  const args: (string | number | null)[] = [enc, keyVersion, now]
  for (const [k, v] of Object.entries(extra)) { sets.push(`${k} = ?`); args.push(v as string | null) }
  cc.db.query(`UPDATE engine_credentials SET ${sets.join(', ')} WHERE id = ?`).run(...args, id)
  cc.cache.set(id, { updatedAt: now, value })
}

// ---------------- time: the team's time zone (admin/settings.ts teamTimeZone), like budgets and usage ----------------
// Never the process's: a hosted server runs in UTC, where a Korean team's month would start at 09:00 on the 1st.
/** "YYYY-MM-DD" of `d` in the team's zone: the day a request is counted under (credential_usage_daily.day). */
export const teamDay = (db: Database, d: Date) => zonedDay(d, teamTimeZone(db))
/** "YYYY-MM-01" of this month in the team's zone: the first day counted this month, and the month's key in credential_notices. */
export const teamMonthKey = (db: Database, now: Date) => `${teamDay(db, now).slice(0, 8)}01`
/** 00:00 on the 1st of next month in the team's zone: when a used-up monthly limit lets the connection back. */
export const nextMonthStart = (db: Database, now: Date) => periodEnd('month', now, teamTimeZone(db))

/** this month's use of one connection (team time zone), from the per-request counts */
/** How many people's answers used this connection in the last CREDENTIAL_USED_DAYS days (Credential.usedBy): their
 * turns, each person once, read through the turns_credential_started index. */
export function usedBy(db: Database, id: string, now: Date): number {
  const since = new Date(now.getTime() - CREDENTIAL_USED_DAYS * 86_400_000).toISOString()
  return (db.query('SELECT COUNT(DISTINCT user_id) AS n FROM turns WHERE credential_id = ? AND started_at >= ?').get(id, since) as { n: number }).n
}

export function monthUsage(db: Database, id: string, now: Date): { usd: number; tokens: number; requests: number } {
  const r = db.query('SELECT COALESCE(SUM(cost_usd), 0) AS usd, COALESCE(SUM(input_tokens + output_tokens), 0) AS tokens, COALESCE(SUM(requests), 0) AS requests FROM credential_usage_daily WHERE credential_id = ? AND day >= ?')
    .get(id, teamMonthKey(db, now)) as { usd: number; tokens: number; requests: number }
  return { usd: r.usd, tokens: r.tokens, requests: r.requests }
}

/** the block monthly limit is used up */
export function overMonthLimit(db: Database, r: CredRow, now: Date): boolean {
  if (r.spend_limit_action !== 'block' || (r.spend_limit_usd === null && r.spend_limit_tokens === null)) return false
  const m = monthUsage(db, r.id, now)
  return (r.spend_limit_usd !== null && m.usd >= r.spend_limit_usd) || (r.spend_limit_tokens !== null && m.tokens >= r.spend_limit_tokens)
}

/** Why a connection cannot be used now, or null. (Order: the reason the owner can do something about first.) */
export type Unusable = 'disabled' | 'invalid' | 'needs_reconnect' | 'expired' | 'no_credit' | 'limited' | 'over_limit' | 'kind_off' | 'sharing_off'
/** status_code of an API key Anthropic answered "out of credit" (proxy/anthropic-refusal.ts): held out until
 * limited_until like a limit, but shown and handled as "out of credit" (no limit time, no Codex limit fallback) */
export const NO_CREDIT = 'out_of_credit'
/** how long such a key is held out before the next request tries it again (someone may have added credit) */
export const NO_CREDIT_HOLD_MS = 3600_000
export function unusable(db: Database, r: CredRow, now: Date, allowed: AllowedKinds): { why: Unusable; retryAt: string | null } | null {
  if (!allowed.has(r.kind) || otherGateway(r, allowed)) return { why: 'kind_off', retryAt: null }
  if (r.disabled) return { why: 'disabled', retryAt: null }
  if (r.owner_user_id === null && SUBSCRIPTION.has(r.kind) && !sharedSubscriptionsAllowed(db)) return { why: 'sharing_off', retryAt: null }
  if (r.status === 'needs_reconnect') return { why: 'needs_reconnect', retryAt: null }
  if (r.status === 'invalid') return { why: 'invalid', retryAt: null }
  if (r.expires_at && Date.parse(r.expires_at) <= now.getTime()) return { why: 'expired', retryAt: null }
  if (r.limited_until && Date.parse(r.limited_until) > now.getTime()) {
    // out of credit: waiting is not what brings it back, so no time to retry at (never a rate limit for the turn)
    if (r.status_code === NO_CREDIT) return { why: 'no_credit', retryAt: null }
    return { why: 'limited', retryAt: new Date(r.limited_until).toISOString() }
  }
  if (overMonthLimit(db, r, now)) return { why: 'over_limit', retryAt: nextMonthStart(db, now).toISOString() }
  return null
}

/** An Anthropic API key connection made for another address than the one Claude requests go to now (an Anthropic key
 * while engine.anthropicGateway is on, a gateway's key without it or for another gateway): never sent there. */
export function otherGateway(r: Pick<CredRow, 'kind' | 'meta'>, allowed: AllowedKinds): boolean {
  return r.kind === 'anthropic-api-key' && (metaOf(r).gateway ?? null) !== (allowed.gateway ?? null)
}

export function stateOf(db: Database, r: CredRow, now: Date, allowed: AllowedKinds): CredentialState {
  const u = unusable(db, r, now, allowed)
  if (u) return u.why
  if (r.kind === 'anthropic-oauth' && r.expires_at && Date.parse(r.expires_at) - now.getTime() <= EXPIRING_MS) return 'expiring'
  if (!r.checked_at) return 'unverified'
  return 'ok'
}

function detailOf(r: CredRow, state: CredentialState, locale: Locale, allowed: AllowedKinds): string | null {
  const key: Partial<Record<CredentialState, keyof typeof CT>> = {
    unverified: 'unverified', expired: 'expired', invalid: r.status_code === 'usage_not_included' ? 'invalidPlan' : r.status_code === 'plan_ended' ? 'planEnded' : r.status_code === ORG_OAUTH_BLOCKED ? 'orgOauthBlocked' : 'invalid',
    needs_reconnect: r.status_code === 'decrypt_failed' ? 'decryptFailed' : 'needsReconnect', over_limit: 'overLimit', no_credit: 'noCredit', disabled: 'disabled', kind_off: 'kindOff', sharing_off: 'sharedSubscriptionsOff',
  }
  if (state === 'kind_off' && allowed.has(r.kind) && otherGateway(r, allowed)) return ct('otherGateway', locale)
  if (state === 'disabled' && metaOf(r).assigneesGone) return ct('assigneesGone', locale)
  if (state === 'expiring' && r.expires_at) return ct('expiring', locale, { date: fmtDate(r.expires_at, locale) })
  if (state === 'limited' && r.limited_until) return ct('limited', locale, { time: fmtTime(r.limited_until, locale) })
  const k = key[state]
  return k ? ct(k, locale) : null
}

/** A row as the API shows it (never a secret). */
export function toCredential(cc: CredCtx, r: CredRow, locale: Locale): Credential {
  const now = new Date(cc.now())
  const state = stateOf(cc.db, r, now, cc.allowedKinds)
  const meta = metaOf(r)
  const owner = r.owner_user_id ? (cc.db.query('SELECT id, name FROM users WHERE id = ?').get(r.owner_user_id) as { id: string; name: string } | null) ?? { id: r.owner_user_id, name: r.owner_user_id } : null
  const asg = cc.db.query(`SELECT a.subject_type AS subjectType, a.subject_id AS subjectId, COALESCE(g.name, u.name, a.subject_id) AS name
    FROM engine_credential_assignments a LEFT JOIN groups g ON a.subject_type = 'group' AND g.id = a.subject_id LEFT JOIN users u ON a.subject_type = 'user' AND u.id = a.subject_id
    WHERE a.credential_id = ? ORDER BY a.subject_type, name`).all(r.id) as { subjectType: 'group' | 'user'; subjectId: string; name: string }[]
  const m = monthUsage(cc.db, r.id, now)
  // the provider's answer, while the account is refused
  const ref = (state === 'invalid' || state === 'needs_reconnect') && meta.refusal && (meta.refusal.type || meta.refusal.message) ? meta.refusal : null
  return {
    id: r.id, kind: r.kind, label: r.label, scope: r.owner_user_id ? 'personal' : 'team', owner, assignments: asg,
    priority: r.priority, disabled: !!r.disabled, state, detail: detailOf(r, state, locale, cc.allowedKinds), hint: r.hint, planType: meta.planType ?? null,
    expiresAt: r.expires_at, limitedUntil: r.limited_until && Date.parse(r.limited_until) > now.getTime() ? r.limited_until : null,
    checkedAt: r.checked_at, lastUsedAt: r.last_used_at,
    spendLimit: { usd: r.spend_limit_usd, tokens: r.spend_limit_tokens, action: r.spend_limit_action },
    month: { usd: Math.round(m.usd * 1e6) / 1e6, tokens: m.tokens, requests: m.requests }, usedBy: usedBy(cc.db, r.id, now), createdAt: r.created_at,
    providerError: ref ? { status: ref.status, type: ref.type, message: ref.message, at: ref.checkedAt ?? ref.at } : null,
  }
}

/** A free-roam demo's one connection is a stand-in demo-gate swaps for the real credential
 * (docs/decisions/20261119-demo-free-roam-a.md): no answer, check or refresh says anything about it, so it is never
 * marked refused, out of credit or to reconnect. */
function standIn(cc: CredCtx, r: CredRow): boolean {
  if (!isFreeRoam(cc.config)) return false
  cc.log.warn('free-roam demo: a mark on the stand-in AI connection was ignored', { credential: r.id, kind: r.kind })
  return true
}

/** status_code of a Claude subscription whose organization does not allow OAuth right now (proxy/anthropic-refusal.ts):
 * refused, but re-checked by itself (confirm.ts recheckRefused) */
export const ORG_OAUTH_BLOCKED = 'org_oauth_blocked'

/** SQL: the row's meta with `refusal` set to the JSON parameter (CredMeta.refusal) */
const SET_REFUSAL = `json_set(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.refusal', json(?))`
/** SQL: the row's meta without `refusal` */
export const CLEAR_REFUSAL = `json_remove(CASE WHEN json_valid(meta) THEN meta ELSE '{}' END, '$.refusal')`
/** the saved answer of a refusal with this code: `at` stays when the code did not change */
function refusalOf(cc: CredCtx, r: CredRow, code: string, upstreamStatus: number | null, error: ProviderAnswer | null | undefined, checkPasses = false): Refusal {
  const now = new Date(cc.now()).toISOString()
  const old = metaOf(r).refusal
  const same = r.status === 'invalid' && r.status_code === code
  return { status: error?.status ?? upstreamStatus, type: error?.type ?? '', message: error?.message ?? '', code, at: same && old?.at ? old.at : now, checkedAt: now, ...(checkPasses ? { checkPasses } : {}) }
}
/** what a provider said, already cleaned (proxy/anthropic-refusal.ts providerError) */
export interface ProviderAnswer { status: number; type: string; message: string }

/** mark a connection refused by its provider and tell the admins (once an hour). `error`: the provider's answer
 * (cleaned), kept on the row and shown in its details; `quiet`: no notice (an admin's own "Check again"). */
export function markInvalid(cc: CredCtx, id: string, code: string, upstreamStatus: number | null, o: { error?: ProviderAnswer | null; quiet?: boolean; checkPasses?: boolean } = {}) {
  const r = getRow(cc.db, id)
  if (!r) return
  if (standIn(cc, r)) return
  cc.db.query(`UPDATE engine_credentials SET status = 'invalid', status_code = ?, meta = ${SET_REFUSAL}, updated_at = ? WHERE id = ?`)
    .run(code, JSON.stringify(refusalOf(cc, r, code, upstreamStatus, o.error, o.checkPasses)), new Date(cc.now()).toISOString(), id)
  if (r.status !== 'invalid' || r.status_code !== code) audit(cc.db, { actor: null, action: 'credential.rejected', target: id, detail: { kind: r.kind, upstreamStatus, newStatus: 'invalid', code } })
  cc.log.warn('an AI connection was refused by its provider', { credential: id, kind: r.kind, upstreamStatus, code })
  if (!o.quiet) notifyAboutConnection(cc, r, { level: 'error', code: 'credential_rejected', message: ctAll('nRejected', { label: r.label }), link: '/admin/credentials' }, ctAll('nOwnRejected', { label: r.label }))
}

/** A refused account answered a re-check (confirm.ts): a new code or answer, and when it was checked, without a new
 * notice; only while the row is as it was read (`updatedAt`), so a newer token, switch-off or mark is never undone. */
export function noteRecheck(cc: CredCtx, r: CredRow, o: { code?: string; upstreamStatus?: number | null; error?: ProviderAnswer | null }): boolean {
  const now = new Date(cc.now()).toISOString()
  const old = metaOf(r).refusal
  // unclear: only when it was checked (an old row without a saved answer stays one, so it is still checked once)
  const ref: Refusal = o.code ? refusalOf(cc, r, o.code, o.upstreamStatus ?? null, o.error) : { ...(old ?? { status: null, type: '', message: '', code: r.status_code ?? '', at: r.updated_at }), checkedAt: now }
  const res = cc.db.query(`UPDATE engine_credentials SET status_code = ?, meta = ${SET_REFUSAL} WHERE id = ? AND status = 'invalid' AND updated_at = ?`)
    .run(o.code ?? r.status_code, JSON.stringify(ref), r.id, r.updated_at)
  if (res.changes && o.code && o.code !== r.status_code) audit(cc.db, { actor: null, action: 'credential.rejected', target: r.id, detail: { kind: r.kind, upstreamStatus: o.upstreamStatus ?? null, newStatus: 'invalid', code: o.code, by: 'recheck' } })
  return res.changes > 0
}

/** A refused account works again (its check was accepted): ok, its code and saved answer cleared, checked now. With
 * `updatedAt`, only when the row did not change since it was read (the background re-check waited on the network). */
export function markRecovered(cc: CredCtx, id: string, updatedAt?: string): boolean {
  const now = new Date(cc.now()).toISOString()
  const res = updatedAt === undefined
    ? cc.db.query(`UPDATE engine_credentials SET status = 'ok', status_code = NULL, meta = ${CLEAR_REFUSAL}, checked_at = ?, updated_at = ? WHERE id = ? AND status = 'invalid'`).run(now, now, id)
    : cc.db.query(`UPDATE engine_credentials SET status = 'ok', status_code = NULL, meta = ${CLEAR_REFUSAL}, checked_at = ?, updated_at = ? WHERE id = ? AND status = 'invalid' AND updated_at = ?`).run(now, now, id, updatedAt)
  return res.changes > 0
}
/** an API key Anthropic answered "credit balance too low": held out for NO_CREDIT_HOLD_MS, the owner and admins told */
export function markNoCredit(cc: CredCtx, id: string) {
  const r = getRow(cc.db, id)
  if (!r) return
  if (standIn(cc, r)) return
  const now = cc.now()
  cc.db.query('UPDATE engine_credentials SET limited_until = ?, status_code = ?, updated_at = ? WHERE id = ?').run(new Date(now + NO_CREDIT_HOLD_MS).toISOString(), NO_CREDIT, new Date(now).toISOString(), id)
  if (r.status_code !== NO_CREDIT) audit(cc.db, { actor: null, action: 'credential.no_credit', target: id, detail: { kind: r.kind } })
  cc.log.warn('an AI connection is out of credit', { credential: id, kind: r.kind })
  notifyAboutConnection(cc, r, { level: 'error', code: 'credential_no_credit', message: ctAll('nNoCredit', { label: r.label }), link: '/admin/credentials' }, ctAll('nNoCredit', { label: r.label }))
}
export function markNeedsReconnect(cc: CredCtx, id: string, code: string) {
  const r = getRow(cc.db, id)
  if (!r) return
  if (standIn(cc, r)) return
  cc.db.query("UPDATE engine_credentials SET status = 'needs_reconnect', status_code = ?, updated_at = ? WHERE id = ?").run(code, new Date(cc.now()).toISOString(), id)
  notifyAboutConnection(cc, r, { level: 'error', code: 'credential_needs_reconnect', message: ctAll('nNeedsReconnect', { label: r.label }), link: '/admin/credentials' }, ctAll('nOwnNeedsReconnect', { label: r.label }))
}
/** Where a person manages their own AI connections (Settings › AI providers; a member cannot open Admin). */
export const OWN_CONNECTIONS_LINK = '/settings/providers'
/**
 * A notice about one connection, at most once per `everyMs` for that connection and code. The owner and admins get `n`
 * (Admin › AI providers). The person whose own connection it is gets `own` with a link to their Settings › AI providers
 * instead: a member was told to fix their own key in Admin › AI providers, a page they cannot open (QA 2026-11-13).
 */
export function notifyAboutConnection(cc: CredCtx, r: Pick<CredRow, 'id' | 'owner_user_id'>, n: Notice, own: Notice['message'] = n.message, everyMs = 3600_000) {
  const k = `${r.id}|${n.code}`
  const last = cc.noticed.get(k) ?? 0
  if (cc.now() - last < everyMs) return
  cc.noticed.set(k, cc.now())
  const holder = r.owner_user_id
  const others = admins(cc.db).filter((a) => a !== holder)
  if (others.length) cc.notify(n, others)
  if (holder) cc.notify({ ...n, message: own, link: OWN_CONNECTIONS_LINK }, [holder])
}

export const secretsDirOf = (cc: CredCtx) => path.dirname(cc.vault.keyPath())

/** The team has an AI connection (not a member's own): the owner's Welcome window may add only the first one. */
export const teamConnectionExists = (db: CredCtx['db']): boolean => !!db.query('SELECT 1 FROM engine_credentials WHERE owner_user_id IS NULL LIMIT 1').get()
