import crypto from 'node:crypto'
import path from 'node:path'
import type { AppContext } from '../../context'
import { newId } from '../../db'
import { audit } from '../../admin/audit'
import { resolveLayout } from '../../system/layout'
import { DRIVE_SCOPE, OWN_APP_SETTING, configKey, hash, readDriveConfig, type DriveConfig } from './config'
import { GoogleTransport, GOOGLE_AUTH, GOOGLE_TOKEN, GOOGLE_REVOKE, DRIVE_API, checkAbort, responseError, waitFor, backoff, type DriveFetch } from './client'
import { DriveStore, DriveError, type Account, type Tokens, type FlowSecret, type FlowRow, type ConnectionRow } from './store'
import { googleAccountInUse, googleEmailOf, signsTeamGoogleApp } from '../connections/store'
import type { DriveConnection, DriveFlow, Revocation } from '@mycel/shared/api'
import { notifyConnectionReconnect, notifyDriveShareReconnect } from '../../notifications/service'
import { onShareOwnerCheck, ownerOk, SHARE_CONTEXT, shareByName, shareRow, shareRows, shareWorks, teamSharesFor, type ShareRow } from './shares'
import { getSetting, setSetting } from '../../admin/settings'
import { brokerKey, driveBrokerFor, DriveBroker, isBrokerToken, type BrokerOptions } from './broker'
import type { CallbackOutcome } from './callback-page'
import { CLAIM_MS, GO_PATH, appReturnKey, appReturnPort, heldProofOk, newToken, tokenHash, tokenMatches } from './app-return'
import type { ClientKind } from '@mycel/shared/api'
import { googleLoginHint, isExpectedGoogleEmail } from '../../auth/login-identities'
import { personLocale } from '../../files/media-text'

/** `broker`: sign in through the hosting service (broker.ts); left out, driveBrokerFor decides (no own client; broker URL set, or a hosted server). */
export interface DriveDeps { config?: DriveConfig | null; fetch?: DriveFetch; now?: () => number; broker?: BrokerOptions | null }
/** One Drive connection's way to call Google: a person's own, or a team share's (read.ts). */
export interface DriveConn {
  api(resource: string, query: Record<string, string>, maxBytes: number, signal?: AbortSignal): Promise<{ bytes: Uint8Array; assertCurrent: () => void }>
}
/** Whose tokens a request uses, and how they are kept: a person's connection row or a team share row. `fence` throws
 * once the row is not the one the request started with (disconnected, signed in again, folders changed, its admin
 * gone), so nothing from an old connection is delivered. */
interface Holder { id: string; op: string; fence(): void; load(): Tokens; save(t: Tokens): void; invalidate(): void }
const TTL = 10 * 60_000
/** how long a return waits for another return of the same sign-in that is still talking to Google before it says how
 * that one ended (google-apps/service.ts has the same) */
const SETTLE_MS = 15_000
/** how often a server signing in through the broker asks the hosting service whether its Google sign-in serves this team (broker.ts) */
const BROKER_CHECK_MS = 10 * 60_000, BROKER_RETRY_MS = 60_000
/** at most how long a self-installed server the hosting service does not serve waits between asking to be registered
 * (broker.ts `register`) and between status checks while it says no (an admin page asks again on load: brokerFresh) */
const BROKER_REGISTER_MS = 30 * 60_000
/** enough tries for registerWait to reach BROKER_REGISTER_MS (2^5 minutes > 30); the count stops there */
const REGISTER_TRIES_MAX = 6
const challengeOf = (verifier: string) => crypto.createHash('sha256').update(verifier).digest('base64url')
const clean = (s: unknown, max: number) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f]/g, '').slice(0, max) : null
export class GoogleDrive {
  private cfg: DriveConfig | null
  private cfgKey: string
  /** the Google client in use (null: none of its own; Drive is off unless the hosting service signs in, `broker`); an
   * admin's in-app setup replaces it (admin-setup.ts reload()) */
  get config() { return this.cfg }
  /** sign-in through the hosting service (a hosted or registered self-installed server without a client
   * of its own: a hosted one by default, a self-installed one with MYCEL_GOOGLE_DRIVE_BROKER_URL), else null */
  readonly broker: DriveBroker | null
  private brokerOk = false
  private brokerCheckedAt = 0
  private brokerSeq = 0
  /** Drive can be used: a Google client of its own, or the hosting service's sign-in answered that it serves this team */
  get enabled() { return !!this.cfg || (!!this.broker && this.brokerOk) }
  /** 'direct': this server's own Google client; 'broker': the hosting service's; 'off' */
  get mode(): 'direct' | 'broker' | 'off' { return this.cfg ? 'direct' : this.broker && this.brokerOk ? 'broker' : 'off' }
  private get viaBroker() { return !this.cfg && !!this.broker }
  /** which client a connection or flow was made with: a new client makes old ones reconnect */
  get key() { return this.cfgKey }
  /** where the client is read from: MYCEL_GOOGLE_DRIVE_CLIENT_FILE, or <secrets>/integrations/google-drive/client.json */
  readonly clientFile: string
  /** the operator points to a client file of their own: the app never writes it (admin-setup.ts) */
  readonly clientFromEnv: boolean
  readonly store: DriveStore
  readonly transport: GoogleTransport
  readonly now: () => number
  private refreshes = new Map<string, Promise<Tokens>>()
  private operations = new Map<string, Set<AbortController>>()
  /** flows a return is waiting on now (answered(): one waiter each) */
  private waiting = new Set<string>()
  private revoking = new Set<string>()
  constructor(readonly ctx: AppContext, deps: DriveDeps = {}) {
    this.now = deps.now ?? Date.now
    const dir = path.join(resolveLayout(ctx.config).secretsDir, 'integrations', 'google-drive')
    this.clientFromEnv = !!process.env.MYCEL_GOOGLE_DRIVE_CLIENT_FILE
    this.clientFile = process.env.MYCEL_GOOGLE_DRIVE_CLIENT_FILE || path.join(dir, 'client.json')
    this.cfg = deps.config !== undefined ? deps.config : readDriveConfig(this.clientFile, ctx.config.teamRoot)
    // a client.json the company's own Google app wrote (own-app.ts) still keeps the hosting service's sign-in ready
    // behind it: removing that app goes back to the hosting service at once, without a restart
    const byOwnApp = !!this.cfg && getSetting<{ key?: unknown }>(ctx.db, OWN_APP_SETTING)?.key === configKey(this.cfg)
    const brokerOpts = deps.broker !== undefined ? deps.broker : driveBrokerFor(ctx, !!this.cfg && !byOwnApp, this.clientFromEnv)
    this.broker = brokerOpts ? new DriveBroker(brokerOpts, deps.fetch ?? fetch, this.now) : null
    this.cfgKey = this.cfg ? configKey(this.cfg) : this.broker ? brokerKey(this.broker.o.origin) : ''
    this.store = new DriveStore(ctx.db, dir, this.now)
    this.store.onDrop = (rows) => this.dropTokens(rows)
    this.transport = new GoogleTransport(deps.fetch)
    const sweep = () => {
      try { this.store.sweep() } catch { ctx.log.warn('Drive flow cleanup deferred') }
      try { this.checkShareOwners() } catch { ctx.log.warn('Drive share check deferred') }
      if (this.brokerDue()) void this.checkBroker()
    }
    onShareOwnerCheck(ctx, () => this.checkShareOwners())
    sweep()
    const timer = setInterval(sweep, 60_000); timer.unref?.()
    ctx.onClose(() => { clearInterval(timer); for (const set of this.operations.values()) for (const c of set) c.abort() })
  }
  /** the hosting service's sign-in is there and its last answer said it serves this team */
  get brokerServes() { return !!this.broker && this.brokerOk }
  /** The company's own Google app (own-app.ts) is the client in use: its settings row names this client. The cards then
   * keep no setup of their own (driveAdminStatus, google-apps adminStatus: blocked 'hosted'). */
  get ownAppActive() {
    return !!this.cfg && !this.clientFromEnv && getSetting<{ key?: unknown }>(this.ctx.db, OWN_APP_SETTING)?.key === this.cfgKey
  }
  /** For the admin page: the hosting service's answer, asked again when the last one is older than `maxAge`, waiting at
   * most `wait` ms (a slow hosting service keeps the earlier answer; the page stays fast). */
  async brokerFresh(maxAge = 60_000, wait = 2_500): Promise<boolean> {
    if (!this.broker) return false
    // the admin page reads its Google statuses at once (Drive, the four apps, the company's app): they wait for the one
    // check under way, never answer with the value from before it, so the list and a page never disagree (WSL QA
    // 2026-11-28: the list said On, the page Not set up)
    const running = this.brokerRunning ?? (this.brokerCheckedAt && this.now() - this.brokerCheckedAt < maxAge ? null : this.checkBroker().catch(() => false))
    if (!running) return this.brokerOk
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([running, new Promise((r) => { timer = setTimeout(r, wait) })])
    clearTimeout(timer)
    return this.brokerOk
  }
  /** the check under way (checkBroker), if any */
  private brokerRunning: Promise<boolean> | null = null
  /** Read the client file again (after an admin's in-app setup). Connections and flows made with another client then
   * fail their config_key checks and ask the person to reconnect, as after an operator's change and restart. */
  reload() {
    this.cfg = readDriveConfig(this.clientFile, this.ctx.config.teamRoot)
    this.cfgKey = this.cfg ? configKey(this.cfg) : this.broker ? brokerKey(this.broker.o.origin) : ''
    return this.cfg
  }
  /** Ask the hosting service whether its Google sign-in serves this team (signed with the team key). Until it says
   * yes, Drive stays off here: no Connect button and no tools that would fail. */
  checkBroker(): Promise<boolean> {
    const p = this.askBroker().finally(() => { if (this.brokerRunning === p) this.brokerRunning = null })
    this.brokerRunning = p
    return p
  }
  private async askBroker(): Promise<boolean> {
    if (!this.broker) return false
    this.brokerCheckedAt = this.now()
    const seq = ++this.brokerSeq
    const ok = await this.selfRegistered(await this.broker.serving())
    if (seq !== this.brokerSeq) return ok // a newer check's answer counts
    if (ok !== this.brokerOk) this.ctx.log.info(ok ? 'Google Drive sign-in through the hosting service is available' : 'Google Drive sign-in through the hosting service is not available')
    this.brokerOk = ok
    return ok
  }
  /** the background check is due: the last answer is older than BROKER_CHECK_MS while served, else registerWait() */
  private brokerDue() {
    return !!this.broker && !this.cfg && this.now() - this.brokerCheckedAt >= (this.brokerOk ? BROKER_CHECK_MS : this.registerWait())
  }
  /** A self-installed server the hosting service does not serve yet registers itself (broker.ts `register`), then asks
   * again. Every "no" of a self-installed server backs off the next check 1, 2, 4, 8, 16 minutes, then every
   * BROKER_REGISTER_MS: not served (the first register may come before this server answers on its address, which the
   * hosting service fetches), and also not reachable, not configured or rate limited, so thousands of self-installed
   * servers never ask a console that says no once a minute. A "yes" starts over. */
  private async selfRegistered(answer: 'yes' | 'not_served' | 'no'): Promise<boolean> {
    if (answer === 'yes') { this.registerTries = 0; return true }
    if (!this.broker?.o.selfOrigin) return false
    if (answer !== 'not_served') { this.registerTries = Math.min(this.registerTries + 1, REGISTER_TRIES_MAX); return false }
    if (this.registeredAt !== null && this.now() - this.registeredAt < this.registerWait()) return false
    this.registeredAt = this.now()
    this.registerTries = Math.min(this.registerTries + 1, REGISTER_TRIES_MAX)
    if (!(await this.broker.register())) return false
    this.registerTries = 0
    this.ctx.log.info('Registered this server for Google sign-in through the hosting service')
    return this.broker.ready()
  }
  private registeredAt: number | null = null
  private registerTries = 0
  /** a self-installed server's wait after any "no" (selfRegistered): 1, 2, 4, 8, 16, then 30 minutes; else BROKER_RETRY_MS */
  private registerWait() {
    return this.broker?.o.selfOrigin && this.registerTries ? Math.min(BROKER_REGISTER_MS, 60_000 * 2 ** (this.registerTries - 1)) : BROKER_RETRY_MS
  }
  status(user: string): DriveConnection {
    const status = this.store.publicConnection(this.enabled, user, this.key)
    if (status.status === 'needs_reconnect') {
      const row = this.store.connection(user)
      if (row) this.invalidate(row)
    }
    // hostedApp: the hosting service's shared Google app signs in (not a company's own): Google may call it unverified
    return { ...status, personalAllowed: true, teamShares: this.enabled ? teamSharesFor(this.ctx.db, user, this.key) : [], hostedApp: this.enabled && this.viaBroker }
  }
  /** Keep cancellation registered throughout a tool's download and conversion. */
  run<T>(user: string, signal: AbortSignal | undefined, fn: (signal: AbortSignal) => Promise<T>) { return this.operation(user, signal, fn) }
  private configured() { if (!this.enabled) throw new DriveError('not_configured', 503) }
  private busy(user: string) { if (this.revoking.has(user)) throw new DriveError('disconnecting', 409) }
  private async operation<T>(user: string, outer: AbortSignal | undefined, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const c = new AbortController(), set = this.operations.get(user) ?? new Set<AbortController>()
    set.add(c); this.operations.set(user, set)
    const signal = AbortSignal.any([c.signal, ...(outer ? [outer] : [])])
    try { checkAbort(signal); return await fn(signal) }
    finally { set.delete(c); if (!set.size) this.operations.delete(user) }
  }
  /** Start a Google sign-in: the person's own Drive (while the team allows it; an owner or admin may also while it does
   * not, and their confirm can turn the members' switch on: complete), or, for an admin, a Drive to share with the team
   * (`share`; with a share id, a new sign-in for that share). */
  authorize(user: string, session: string, share?: { shareId?: string }, client: ClientKind = 'web') {
    if (this.viaBroker) throw new DriveError('use_begin', 500) // the hosting service's sign-in is asynchronous: begin()
    const p = this.prepare(user, session, share, client), cfg = this.config!
    const url = new URL(GOOGLE_AUTH)
    for (const [k, v] of Object.entries({ client_id: cfg.clientId, redirect_uri: cfg.redirectUri, response_type: 'code', scope: DRIVE_SCOPE, access_type: 'offline', prompt: 'consent', state: p.state, code_challenge: challengeOf(p.verifier), code_challenge_method: 'S256' })) url.searchParams.set(k, v)
    // the person's own Drive with the Google account they sign in with (Sign in with Google): Google skips its account
    // picker. Not a Drive shared with the team, which is often another account
    const hint = share ? null : googleLoginHint(this.ctx.db, user)
    if (hint) url.searchParams.set('login_hint', hint)
    return { flowId: p.id, authorizationUrl: url.href, expiresAt: p.expiresAt }
  }
  /** Start a Google sign-in either way: this server's own client (authorize), or the hosting service's (broker.ts),
   * which makes the Google address for this flow. The routes use this. */
  async begin(user: string, session: string, share?: { shareId?: string }, client: ClientKind = 'web'): Promise<{ flowId: string; authorizationUrl: string; connectUrl?: string; expiresAt: string; openPath?: string }> {
    if (!this.viaBroker) return this.fromApp(this.authorize(user, session, share, client), client)
    const p = this.prepare(user, session, share, client)
    try {
      const urls = await this.broker!.start(share ? 'share' : 'personal', p.state, challengeOf(p.verifier), undefined, personLocale(this.ctx.db, user))
      return this.fromApp({ flowId: p.id, ...urls, expiresAt: p.expiresAt }, client)
    } catch (e) {
      const reason = e instanceof DriveError ? e.reason : 'broker_unavailable'
      this.ctx.db.query("UPDATE drive_oauth_flows SET state='failed',reason=?,secret_enc=NULL WHERE id=? AND state='pending'").run(reason, p.id)
      throw e instanceof DriveError ? e : new DriveError('broker_unavailable', 503)
    }
  }
  /** A sign-in started in the desktop app (app-return.ts): `openPath`, the page of this server it opens first in the
   * system browser. It names the Trina person the Drive will belong to, then links on to the sign-in page. Its key
   * (random, hash sealed with the flow) only shows that page; it does not let a browser finish anything. */
  private fromApp<T extends { flowId: string; authorizationUrl: string; connectUrl?: string }>(a: T, client: ClientKind): T & { openPath?: string } {
    if (client !== 'desktop') return a
    const r = this.store.flow(a.flowId)
    if (!r) return a
    const key = newToken(), s = this.store.open<FlowSecret>(r)
    const sealed = this.store.seal(r.user_id, r.id, { ...s, go: { hash: tokenHash(key), url: a.connectUrl ?? a.authorizationUrl } })
    this.ctx.db.query("UPDATE drive_oauth_flows SET secret_enc=?,key_version=? WHERE id=? AND state='pending'").run(sealed.enc, sealed.keyVersion, r.id)
    return { ...a, openPath: `${GO_PATH}?${new URLSearchParams({ flow: a.flowId, k: key })}` }
  }
  /** Best effort: revoke at Google the tokens a flow holds that will never be used (a result never confirmed, never
   * claimed, cancelled, replaced or late). Before the row loses its secret; a failure changes nothing here. */
  private dropTokens(rows: FlowRow[]) {
    for (const r of rows) {
      let s: FlowSecret
      try { s = this.store.open<FlowSecret>(r) } catch { continue }
      const token = s.tokens?.refreshToken
      if (!token) continue
      // Google revokes a whole grant: not while the person keeps another Google sign-in here, or anyone keeps one with
      // the same Google account (the rule of disconnect, below), else a dropped result would end a live connection
      const db = this.ctx.db, u = r.user_id
      // a hosting service token is only forgotten there (one token, never the grant): always
      if (!isBrokerToken(token) && (this.store.connection(u) || db.query('SELECT 1 FROM integrations WHERE owner_user_id=? AND google_app IS NOT NULL AND secret_enc IS NOT NULL LIMIT 1').get(u)
        || ownsLiveDriveShare(db, u) || signsTeamGoogleApp(db, u) || googleAccountInUse(db, s.account?.email?.toLowerCase() ?? null))) continue
      void this.revoke(token).catch(() => 'unavailable')
    }
  }
  /** The flow row both ways share: who, which session, the state's hash and the sealed PKCE verifier. */
  private prepare(user: string, session: string, share?: { shareId?: string }, client: ClientKind = 'web') {
    this.configured(); this.busy(user); this.store.session(user, session); this.store.sweep()
    const purpose = share ? 'share' : 'personal'
    if (share) {
      this.store.admin(user)
      if (share.shareId && !shareRow(this.ctx.db, share.shareId)) throw new DriveError('not_found', 404)
    }
    const now = this.now(), id = newId(), state = crypto.randomBytes(32).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url')
    // Bound creation rate without retaining a plaintext verifier or authorization URL.
    const n = (this.ctx.db.query('SELECT count(*) n FROM drive_oauth_flows WHERE user_id=? AND created_at>?').get(user, new Date(now - 3600_000).toISOString()) as { n: number }).n
    // its own reason (not the hosting service's or Google's 'rate_limited'): the app says to wait about an hour (QA TC-3034)
    if (n >= 20) throw new DriveError('signin_limit', 429)
    // the app's key its session said at this start (app-return.ts appReturnKey): sealed now, so nothing said later (a
    // page's script, another call) changes whose proof a held result needs
    const appKey = appReturnKey(session)
    const sealed = this.store.seal(user, id, { verifier, ...(client === 'desktop' ? { desktop: true } as const : {}), ...(appKey ? { appKey } : {}) })
    const expiresAt = new Date(now + TTL).toISOString()
    // a waiting result of the flow this one replaces is never used: its tokens are revoked
    this.dropTokens(this.ctx.db.query("SELECT * FROM drive_oauth_flows WHERE user_id=? AND purpose=? AND state IN ('exchanging','ready') AND secret_enc IS NOT NULL").all(user, purpose) as FlowRow[])
    this.ctx.db.transaction(() => {
      this.ctx.db.query("UPDATE drive_oauth_flows SET state='failed',reason='superseded',secret_enc=NULL,account=NULL WHERE user_id=? AND purpose=? AND state IN ('pending','exchanging','ready')").run(user, purpose)
      this.ctx.db.query(`INSERT INTO drive_oauth_flows(id,user_id,session_id,state_hash,config_key,state,secret_enc,key_version,expires_at,created_at,purpose,share_id) VALUES(?,?,?,?,?,'pending',?,?,?,?,?,?)`)
        .run(id, user, session, hash(state), this.key, sealed.enc, sealed.keyVersion, expiresAt, new Date(now).toISOString(), purpose, share?.shareId ?? null)
    })()
    return { id, state, verifier, expiresAt }
  }
  flow(user: string, session: string, id: string): DriveFlow {
    const r = this.store.ownFlow(user, session, id)
    const a = r.account ? JSON.parse(r.account) as Account : null
    return { flowId: r.id, state: this.held(r) ? 'pending' : r.state, account: a ? { name: a.name, email: a.email } : null, expiresAt: r.expires_at, reason: r.reason }
  }
  /** a result waiting for the desktop app's code (app-return.ts): to its owner it is plain "pending" until then */
  private held(r: FlowRow): boolean {
    if (r.state !== 'exchanging' || !r.secret_enc) return false
    try { return !!this.store.open<FlowSecret>(r).claim } catch { return false }
  }
  cancel(user: string, session: string, id: string) {
    const r = this.store.ownFlow(user, session, id)
    if ((r.state === 'ready' || r.state === 'exchanging') && r.secret_enc) this.dropTokens([r])
    this.ctx.db.query("UPDATE drive_oauth_flows SET state='failed',reason='cancelled',secret_enc=NULL,account=NULL WHERE id=? AND state!='completed'").run(id)
  }
  /** GO_PATH (app-return.ts): for a flow still waiting for Google, with its key: the Trina person it is for and the
   * sign-in page to go on to. null otherwise. */
  goPage(flowId: string | undefined, key: string | undefined): { url: string; name: string; username: string } | null {
    if (!flowId || !/^[A-Za-z0-9_-]{1,64}$/.test(flowId)) return null
    this.store.sweep()
    const r = this.store.flow(flowId)
    if (!r || r.state !== 'pending' || r.config_key !== this.key) return null
    let s: FlowSecret
    try { s = this.store.open<FlowSecret>(r) } catch { return null }
    if (!s.go || !tokenMatches(key, s.go.hash)) return null
    const u = this.ctx.db.query('SELECT name, username FROM users WHERE id=?').get(r.user_id) as { name: string; username: string } | null
    return u ? { url: s.go.url, name: u.name, username: u.username } : null
  }
  /** Why GO_PATH has no page for a flow: the person cancelled it ('cancelled'), else 'expired' (late, used, unknown or a
   * wrong key). Reads only the flow's own recorded reason; the key cannot be checked (a cancel erases the secret). */
  goGone(flowId: string | undefined): 'cancelled' | 'expired' {
    if (!flowId || !/^[A-Za-z0-9_-]{1,64}$/.test(flowId)) return 'expired'
    try { return this.store.flow(flowId)?.reason === 'cancelled' ? 'cancelled' : 'expired' } catch { return 'expired' }
  }
  /** The kind of app that started a flow ('web', 'desktop', 'mobile'), or null: 'desktop' when the desktop app's page
   * said so at the start (FlowSecret.desktop), else its session's kind. A session can be a desktop app's and still be
   * recorded as 'web' (QA 2026-11-27: the return page said "not signed in" and the app waited forever). */
  private clientOf(r: Pick<FlowRow, 'session_id' | 'secret_enc' | 'key_version' | 'id' | 'user_id'>): string | null {
    const c = (this.ctx.db.query('SELECT client FROM sessions WHERE id=?').get(r.session_id) as { client: string } | null)?.client ?? null
    if (c === 'desktop' || c === 'mobile' || !r.secret_enc) return c
    // the page's word counts only with the app's key known for that session (APP_RETURN_KEY_HEADER): a browser's session
    // that says 'desktop' gets no held result its own page could redeem (docs/decisions/20261128-held-sign-in-app-key.md)
    try { const s = this.store.open<FlowSecret>(r as FlowRow); return s.desktop && s.appKey ? 'desktop' : c } catch { return c }
  }
  /** The return page's answer (routes/drive.ts, callback-page.ts): ok, or why not (the reason the flow recorded, or the
   * refusal before it started: an expired or used link, a browser not signed in as the same person). `app`: the app
   * whose session started the flow; `code`: the one-time completion code for that app (app-return.ts). `finish` (the
   * return page, routes/drive.ts): a personal sign-in whose browser holds the very session that started it is connected
   * at once (finish()), done 'connected'. */
  async callbackOutcome(input: { state?: string; code?: string; error?: string; handoff?: string }, browser?: { userId: string; sessionId: string }, o: { finish?: boolean } = {}): Promise<CallbackOutcome> {
    const valid = !!input.state && /^[A-Za-z0-9_-]{43}$/.test(input.state)
    const row = valid ? this.ctx.db.query('SELECT * FROM drive_oauth_flows WHERE state_hash=?').get(hash(input.state!)) as FlowRow | null : null
    const client = row ? this.clientOf(row) : null
    const app = client === 'desktop' || client === 'mobile' ? { app: client } as const : {}
    // a sign-in an earlier return (a reload, a second request, another window) already answered: how it went, never
    // "expired or already used" for one that worked (owner 2026-11-21)
    const before = valid ? await this.answered(input.state!, app, browser) : null
    if (before) return before
    try {
      const done = await this.callback(input, browser)
      if (done === true && o.finish && !app.app && row && this.finish(row, browser)) return { ok: true, done: 'connected', ...app }
      if (done) return { ok: true, ...app, ...(typeof done === 'object' ? done : {}) }
    } catch (e) {
      // lost the race to a return of the same sign-in that began a moment ago: say how that one ends
      const later = valid && e instanceof DriveError && e.reason === 'invalid_flow' ? await this.answered(input.state!, app, browser) : null
      return later ?? { ok: false, reason: e instanceof DriveError ? e.reason : 'provider_unavailable', ...app }
    }
    const r = this.ctx.db.query('SELECT reason FROM drive_oauth_flows WHERE state_hash=?').get(hash(input.state!)) as { reason: string | null } | null
    return { ok: false, reason: r?.reason ?? 'provider_unavailable', ...app }
  }
  /** A return to a sign-in that is no longer waiting for Google (null while it is, or for an unknown state): another
   * return still talking to Google is waited for (SETTLE_MS); answered and waiting for the person's confirm: ok
   * ('ready'); confirmed: Connected ('completed'); held for the desktop app: 'held' (go back to the app; no code,
   * nothing finished); replaced by a later sign-in of the same person (and the same share) that is connected now:
   * Connected. Anything else: "expired or already used". Only the outcome of the starter's own flow is told (the
   * starter can poll it anyway). */
  private async answered(state: string, app: { app?: 'desktop' | 'mobile' }, browser?: { userId: string; sessionId: string }): Promise<CallbackOutcome | null> {
    const read = () => this.ctx.db.query('SELECT * FROM drive_oauth_flows WHERE state_hash=?').get(hash(state)) as FlowRow | null
    this.store.sweep()
    let r = read()
    if (!r || r.state === 'pending') return null
    // one waiter per flow: any other return gets the state as it is now, at once (a flood of reloads holds no requests)
    const id = r.id, deadline = this.waiting.has(id) ? 0 : Date.now() + SETTLE_MS
    if (deadline) this.waiting.add(id)
    try { while (r && r.state === 'exchanging' && !this.held(r) && Date.now() < deadline) { await Bun.sleep(100); r = read() } }
    finally { if (deadline) this.waiting.delete(id) }
    const no = (reason: string): CallbackOutcome => ({ ok: false, reason, ...app })
    if (!r) return no('invalid_flow')
    if (r.state === 'ready') return { ok: true, done: 'ready', ...app }
    if (r.state === 'completed') return { ok: true, done: 'completed', ...app }
    if (r.state === 'exchanging') {
      // still talking to Google: another return waits on it (this one is not the waiter), or SETTLE_MS ran out
      if (!this.held(r)) return no(deadline ? 'provider_unavailable' : 'in_progress')
      // Held for the desktop app: never a new code, never finished here. The starter has the state too (it is in the
      // Google address the app was given): a code or a finish for whoever brings the state again would hand a phished
      // victim's consent to the starter. The first page's code is the only one.
      return no(this.now() > this.store.open<FlowSecret>(r).claim!.until ? 'expired' : 'held')
    }
    if (r.state === 'failed' && r.reason === 'superseded' && this.ctx.db.query("SELECT 1 FROM drive_oauth_flows WHERE user_id=? AND purpose=? AND share_id IS ? AND state='completed' AND created_at>=? AND id!=?").get(r.user_id, r.purpose, r.share_id, r.created_at ?? '', r.id) && (r.purpose === 'share' || this.store.connection(r.user_id)?.status === 'connected')) return { ok: true, done: 'completed', ...app }
    // ended otherwise (cancelled in the app, timed out, replaced, refused): "expired or already used", as before
    return no('invalid_flow')
  }
  /** Google's (direct) or the hosting service's (broker: `handoff` instead of `code`) return to this server. */
  async callback(input: { state?: string; code?: string; error?: string; handoff?: string }, browser?: { userId: string; sessionId: string }): Promise<boolean | { code: string; who: { name: string; username: string }; google: string; returnPort: number | null }> {
    this.configured(); this.store.sweep()
    if (!input.state || !/^[A-Za-z0-9_-]{43}$/.test(input.state)) throw new DriveError('invalid_flow')
    const r = this.ctx.db.query('SELECT * FROM drive_oauth_flows WHERE state_hash=?').get(hash(input.state)) as ReturnType<DriveStore['flow']>
    if (!r || r.state !== 'pending' || r.config_key !== this.key) throw new DriveError('invalid_flow')
    // A leaked authorization URL must not let its creator claim somebody else's Google consent.
    // A browser signed in as someone else is refused. A browser without a session finishes a flow of the desktop app
    // only as far as a one-time code that goes to the app on THIS computer, which redeems it with its own session
    // (claim; app-return.ts). Anything else needs the same person signed in here; polling alone proves nothing.
    const held = !browser && this.clientOf(r) === 'desktop'
    if (!held && (!browser || browser.userId !== r.user_id)) throw new DriveError('browser_session_required', 401)
    if (browser) this.store.session(browser.userId, browser.sessionId)
    this.store.session(r.user_id, r.session_id); this.busy(r.user_id)
    if (!this.ctx.db.query("UPDATE drive_oauth_flows SET state='exchanging' WHERE id=? AND state='pending'").run(r.id).changes) throw new DriveError('invalid_flow')
    try {
      // through the hosting service a refusal may be Google's (only some accounts for now), not the person's Cancel
      if (input.error) throw new DriveError(input.error === 'provider_error' ? 'provider_unavailable' : this.viaBroker ? 'consent_denied_service' : 'consent_denied')
      const viaBroker = this.viaBroker
      if (viaBroker ? !input.handoff || !/^[A-Za-z0-9_-]{43}$/.test(input.handoff) : !input.code || input.code.length > 4096) throw new DriveError('invalid_flow')
      const s = this.store.open<FlowSecret>(r), cfg = this.config
      const result = await this.operation(r.user_id, undefined, async signal => {
        // broker: the hosting service exchanges Google's code only now, for this team and this flow's verifier
        const json = viaBroker
          ? await this.broker!.redeem(input.handoff!, s.verifier, signal)
          : await this.exchange({ grant_type: 'authorization_code', code: input.code!, redirect_uri: cfg!.redirectUri, code_verifier: s.verifier }, signal)
        const scopes = typeof json.scope === 'string' ? json.scope.split(/\s+/) : []
        if (!scopes.includes(DRIVE_SCOPE)) throw new DriveError('scope_denied')
        const tokens = this.tokens(json)
        const about = await this.transport.json(DRIVE_API + 'about?fields=user(permissionId,displayName,emailAddress)', { headers: { Authorization: `Bearer ${tokens.accessToken}` }, signal })
        const a = about.user
        if (!a || typeof a.permissionId !== 'string' || !a.permissionId || a.permissionId.length > 256) throw new DriveError('invalid_provider_response', 502)
        const account: Account = { subject: a.permissionId, name: clean(a.displayName, 200), email: clean(a.emailAddress, 320) }
        checkAbort(signal)
        return { verifier: '', tokens, account, scopes, ...(s.desktop ? { desktop: true } as const : {}), ...(s.appKey ? { appKey: s.appKey } : {}) }
      })
      this.store.session(r.user_id, r.session_id)
      const current = this.store.flow(r.id)
      if (!current || current.state !== 'exchanging' || current.expires_at <= new Date(this.now()).toISOString()) throw new DriveError('invalid_flow')
      if (held) {
        // kept sealed, still "waiting" to everyone (no account shown), until the app on this computer brings the code
        const code = newToken(), until = Math.min(this.now() + CLAIM_MS, Date.parse(current.expires_at))
        // with the app's key when its session said one: only that app's proof redeems the code then (claim)
        const sealed = this.store.seal(r.user_id, r.id, { ...result, claim: { hash: tokenHash(code), until, key: s.appKey ?? null } })
        this.ctx.db.query("UPDATE drive_oauth_flows SET secret_enc=?,key_version=? WHERE id=? AND state='exchanging'").run(sealed.enc, sealed.keyVersion, r.id)
        const who = this.ctx.db.query('SELECT name, username FROM users WHERE id=?').get(r.user_id) as { name: string; username: string } | null
        return { code, who: who ?? { name: '', username: '' }, google: result.account.email ?? result.account.name ?? '', returnPort: appReturnPort(r.session_id) }
      }
      const sealed = this.store.seal(r.user_id, r.id, result)
      this.ctx.db.query("UPDATE drive_oauth_flows SET state='ready',secret_enc=?,key_version=?,account=? WHERE id=? AND state='exchanging'").run(sealed.enc, sealed.keyVersion, JSON.stringify(result.account), r.id)
      return true
    } catch (e) {
      const reason = e instanceof DriveError ? e.reason : 'provider_unavailable'
      this.ctx.db.query("UPDATE drive_oauth_flows SET state='failed',reason=?,secret_enc=NULL,account=NULL WHERE id=? AND state='exchanging'").run(reason, r.id)
      return false
    }
  }
  /** The desktop app brings the one-time code of a sign-in Google answered in a browser without a session (app-return.ts).
   * It counts only for a flow of THIS session: the flow turns "ready" (the person then confirms the account as
   * always) and the code is used up. A code of another session's flow, a used, unknown or late code: refused, nothing
   * changes (a late one ends its flow). */
  claim(user: string, session: string, code: string, proof?: string | null): DriveFlow {
    // no configured() first: an unknown code is the same refusal everywhere (a held flow's config_key is checked below)
    this.store.session(user, session); this.store.sweep()
    const rows = this.ctx.db.query("SELECT * FROM drive_oauth_flows WHERE user_id=? AND session_id=? AND state='exchanging' AND secret_enc IS NOT NULL").all(user, session) as FlowRow[]
    for (const r of rows) {
      let s: FlowSecret
      try { s = this.store.open<FlowSecret>(r) } catch { continue }
      // held with the app's key: the app's own proof too (never the page's script, never whoever got the code)
      if (!s.claim || !tokenMatches(code, s.claim.hash) || !heldProofOk(s.claim.key, proof)) continue
      if (this.now() > s.claim.until || r.config_key !== this.key) {
        this.dropTokens([r])
        this.ctx.db.query("UPDATE drive_oauth_flows SET state='failed',reason='expired',secret_enc=NULL,account=NULL WHERE id=? AND state='exchanging'").run(r.id)
        throw new DriveError('expired', 400)
      }
      const { claim: _used, ...rest } = s
      const sealed = this.store.seal(r.user_id, r.id, rest)
      if (!this.ctx.db.query("UPDATE drive_oauth_flows SET state='ready',secret_enc=?,key_version=?,account=? WHERE id=? AND state='exchanging'").run(sealed.enc, sealed.keyVersion, JSON.stringify(s.account), r.id).changes) break
      return this.flow(user, session, r.id)
    }
    throw new DriveError('invalid_code', 400)
  }
  /** A browser sign-in finishes in the tab Google came back to (docs/decisions/20261128-google-broker-grant-kept.md):
   * the person's own Drive, when that browser holds the very session that started the flow (state, PKCE and that
   * session bind the result) and Google came back with the person's own address (their Google sign-in's, else their
   * account email): a different one, or none known, keeps the confirm card, which shows the Google account.
   * The first tab cannot close the sign-in window (Google's pages cut its link), so the confirm there was a second trip.
   * Only a browser's own sign-in (callbackOutcome): one the desktop or phone app started is confirmed in the app, as
   * before. A Drive share keeps its confirm (the admin names it). Any refusal leaves the flow ready, confirmed as before. */
  private finish(r: FlowRow, browser?: { userId: string; sessionId: string }): boolean {
    if (r.purpose !== 'personal' || !browser || browser.userId !== r.user_id || browser.sessionId !== r.session_id) return false
    // only the person's own Google address: a leaked sign-in address consented with someone else's Google (login CSRF)
    // goes to the confirm card, which shows the account
    const now = this.store.flow(r.id)
    let email: string | null = null
    try { email = now?.account ? (JSON.parse(now.account) as { email?: string | null }).email ?? null : null } catch {}
    if (!isExpectedGoogleEmail(this.ctx.db, r.user_id, email)) return false
    try { this.complete(r.user_id, r.session_id, r.id); return true } catch { return false }
  }
  /** An active owner or admin (docs/DECISIONS.md "W6", re-check N1): may start their own sign-in while members may not
   * connect theirs, and turn that switch on at the confirm. */
  private manages(user: string): boolean {
    return !!this.ctx.db.query("SELECT 1 FROM users WHERE id=? AND role IN ('owner','admin') AND status='active' AND deleted_at IS NULL").get(user)
  }
  /** Confirm the account of the person's own sign-in. Members can always connect their own once Google Drive is set up
   * (docs/DECISIONS.md "No members' switch for connectors"); an older app's `membersOn` is ignored. */
  complete(user: string, session: string, id: string) {
    this.configured(); this.busy(user)
    const r = this.store.ownFlow(user, session, id)
    if (r.purpose !== 'personal') throw new DriveError('not_found', 404)
    if (r.config_key !== this.key || r.state !== 'ready') throw new DriveError('flow_not_ready', 409)
    const s = this.store.open<FlowSecret>(r)
    if (!s.tokens || !s.account || !s.scopes?.includes(DRIVE_SCOPE)) throw new DriveError('invalid_flow')
    const connId = newId(), sealed = this.store.seal(user, connId, s.tokens), now = new Date(this.now()).toISOString()
    this.ctx.db.transaction(() => {
      this.ctx.db.query('DELETE FROM drive_connections WHERE user_id=?').run(user)
      this.ctx.db.query(`INSERT INTO drive_connections(id,user_id,config_key,account,scopes,secret_enc,key_version,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,'connected',?,?,?)`)
        .run(connId, user, this.key, JSON.stringify(s.account), JSON.stringify(s.scopes), sealed.enc, sealed.keyVersion, new Date(s.tokens!.expiresAt).toISOString(), now, now)
      this.ctx.db.query("UPDATE drive_oauth_flows SET state='completed',secret_enc=NULL WHERE id=?").run(id)
    })()
    // In-flight requests from the old connection cannot publish into the new one.
    for (const c of this.operations.get(user) ?? []) c.abort()
    audit(this.ctx.db, { actor: user, action: 'drive.connected', target: connId })
    return this.status(user)
  }
  /** An admin confirms the Google account of a share sign-in: a new share (no folders, nobody in its rule yet: the
   * admin chooses them next), or the new sign-in of one (its folders and rule stay; the admin is its owner now). */
  completeShare(user: string, session: string, id: string, name?: string): ShareRow {
    this.configured(); this.busy(user)
    const r = this.store.ownFlow(user, session, id)
    if (r.purpose !== 'share') throw new DriveError('not_found', 404)
    this.store.admin(user)
    if (r.config_key !== this.key || r.state !== 'ready') throw new DriveError('flow_not_ready', 409)
    const s = this.store.open<FlowSecret>(r)
    if (!s.tokens || !s.account || !s.scopes?.includes(DRIVE_SCOPE)) throw new DriveError('invalid_flow')
    const db = this.ctx.db, now = new Date(this.now()).toISOString(), expires = new Date(s.tokens.expiresAt).toISOString()
    const existing = r.share_id ? shareRow(db, r.share_id) : null
    if (r.share_id && !existing) throw new DriveError('not_found', 404)
    const shareId = existing?.id ?? newId()
    const wanted = (name ?? '').trim().slice(0, 60) || 'Company Drive'
    if (!existing && shareByName(db, wanted)) throw new DriveError('name_taken', 409)
    const sealed = this.store.seal(SHARE_CONTEXT, shareId, s.tokens)
    db.transaction(() => {
      if (existing) {
        db.query(`UPDATE drive_team_shares SET owner_user_id=?,config_key=?,account=?,scopes=?,secret_enc=?,key_version=?,status='connected',reason=NULL,version=version+1,expires_at=?,updated_at=? WHERE id=?`)
          .run(user, this.key, JSON.stringify(s.account), JSON.stringify(s.scopes), sealed.enc, sealed.keyVersion, expires, now, shareId)
      } else {
        db.query(`INSERT INTO drive_team_shares(id,name,owner_user_id,config_key,account,scopes,secret_enc,key_version,folders,whole_drive,status,expires_at,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,'[]',0,'connected',?,?,?)`)
          .run(shareId, wanted, user, this.key, JSON.stringify(s.account), JSON.stringify(s.scopes), sealed.enc, sealed.keyVersion, expires, now, now)
      }
      db.query("UPDATE drive_oauth_flows SET state='completed',secret_enc=NULL WHERE id=?").run(id)
      // when this share was signed in, and by whom (팀장 넘기기 never ends a sign-in made after the handover)
      db.query("INSERT INTO team_sign_ins (kind, target_id, user_id, at) VALUES ('drive_share', ?, ?, ?) ON CONFLICT(kind, target_id) DO UPDATE SET user_id = excluded.user_id, at = excluded.at").run(shareId, user, now)
    })()
    this.abort(`share:${shareId}`)
    // the account's email is not in the log: who did it and which share
    audit(db, { actor: user, action: existing ? 'drive.share_reconnected' : 'drive.share_created', target: shareId, detail: existing ? null : { name: wanted } })
    return shareRow(db, shareId)!
  }
  /** The way a member's tool call reaches Google through a team share. The caller checks the rule and the folders. */
  shareConn(row: ShareRow): DriveConn {
    this.configured()
    if (!shareWorks(this.ctx.db, row, this.key)) throw new DriveError('needs_reconnect', 409)
    return { api: (resource, query, maxBytes, signal) => this.request(this.shareHolder(row), resource, query, maxBytes, signal) }
  }
  /** A person's own connection as a DriveConn (tools, read.ts). */
  userConn(user: string): DriveConn {
    return { api: (resource, query, maxBytes, signal) => this.api(user, resource, query, maxBytes, signal) }
  }
  /** Abort the requests under way for one person or share ("share:<id>"). */
  abort(key: string) { for (const c of this.operations.get(key) ?? []) c.abort() }
  /** Revoke a refresh token at Google (best effort). A token the hosting service sealed (broker.ts) is never revoked:
   * Google ends the person's whole grant of that one shared Google app, which their other Trina servers and teams use
   * too ('kept'; docs/decisions/20261128-google-broker-grant-kept.md). The hosting service is told to forget that one
   * token (it never refreshes it again), and the person's grant stays. */
  async revoke(token: string | null): Promise<Revocation> {
    if (!token) return 'not_needed'
    if (isBrokerToken(token)) { if (this.broker) await this.broker.forget(token); return 'kept' }
    try {
      const r = await this.transport.request(GOOGLE_REVOKE, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token }) }, 16_384)
      return r.status === 200 ? 'revoked' : 'unavailable'
    } catch { return 'unavailable' }
  }
  /** A share's refresh token, if its tokens can still be opened. */
  shareToken(row: ShareRow): string | null {
    if (!row.secret_enc) return null
    try { return this.store.open<Tokens>({ id: row.id, user_id: SHARE_CONTEXT, secret_enc: row.secret_enc, key_version: row.key_version }).refreshToken } catch { return null }
  }
  /** Shares whose admin left, was disabled or is no longer an admin stop: tokens deleted (and revoked at Google), and
   * every admin is told to sign in again. Runs with the sweep, after any change of people (admin/folders.ts
   * afterAccessChange) and whenever a share is used. */
  checkShareOwners(): number {
    const db = this.ctx.db
    const gone = shareRows(db).filter((r) => r.secret_enc && !ownerOk(db, r))
    for (const r of gone) {
      const token = this.shareToken(r)
      const changed = db.query("UPDATE drive_team_shares SET secret_enc=NULL,status='needs_reconnect',reason='owner_gone',version=version+1,updated_at=? WHERE id=? AND version=?")
        .run(new Date(this.now()).toISOString(), r.id, r.version).changes
      if (!changed) continue
      db.query("DELETE FROM team_sign_ins WHERE kind = 'drive_share' AND target_id = ?").run(r.id)
      this.abort(`share:${r.id}`)
      audit(db, { actor: null, action: 'drive.share_owner_gone', target: r.id })
      notifyDriveShareReconnect(this.ctx, r.id, `${r.id}.v${r.version + 1}`)
      // Google revokes the whole grant: not while anyone's sign-in here uses the same Google account
      if ((token && isBrokerToken(token)) || !googleAccountInUse(db, googleEmailOf(r.account), { share: r.id })) void this.revoke(token).catch(() => 'unavailable')
    }
    return gone.length
  }
  private shareHolder(row: ShareRow): Holder {
    const db = this.ctx.db
    const current = () => {
      const c = shareRow(db, row.id)
      if (!c || c.version !== row.version || !shareWorks(db, c, this.key)) {
        if (c && c.secret_enc && !ownerOk(db, c)) this.checkShareOwners()
        throw new DriveError('needs_reconnect', 409)
      }
      return c
    }
    return {
      id: `share:${row.id}`, op: `share:${row.id}`,
      fence: () => { current() },
      load: () => { const c = current(); return this.store.open<Tokens>({ id: c.id, user_id: SHARE_CONTEXT, secret_enc: c.secret_enc, key_version: c.key_version }) },
      save: (tokens) => {
        const sealed = this.store.seal(SHARE_CONTEXT, row.id, tokens)
        db.query('UPDATE drive_team_shares SET secret_enc=?,key_version=?,expires_at=?,updated_at=? WHERE id=? AND version=?').run(sealed.enc, sealed.keyVersion, new Date(tokens.expiresAt).toISOString(), new Date(this.now()).toISOString(), row.id, row.version)
      },
      invalidate: () => {
        const at = new Date(this.now()).toISOString()
        if (db.query("UPDATE drive_team_shares SET status='needs_reconnect',reason='signed_out',updated_at=? WHERE id=? AND version=? AND status='connected'").run(at, row.id, row.version).changes)
          notifyDriveShareReconnect(this.ctx, row.id, `${row.id}.v${row.version}`)
      },
    }
  }
  private userHolder(row: ConnectionRow): Holder {
    return {
      id: row.id, op: row.user_id,
      fence: () => this.store.assertCurrent(row),
      // The request's row is a fence, not a token snapshot: a prior refresh may have rotated the secret.
      load: () => this.store.open<Tokens>(this.store.connection(row.user_id)!),
      save: (tokens) => {
        const sealed = this.store.seal(row.user_id, row.id, tokens)
        this.ctx.db.query('UPDATE drive_connections SET secret_enc=?,key_version=?,expires_at=?,updated_at=? WHERE id=? AND version=?').run(sealed.enc, sealed.keyVersion, new Date(tokens.expiresAt).toISOString(), new Date(this.now()).toISOString(), row.id, row.version)
      },
      invalidate: () => this.invalidate(row),
    }
  }
  private exchange(fields: Record<string, string>, signal?: AbortSignal) {
    const c = this.config
    if (!c) throw new DriveError('not_configured', 503)
    return this.transport.json(GOOGLE_TOKEN, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ ...fields, client_id: c.clientId, client_secret: c.clientSecret }), signal }, 32_768)
  }
  private tokens(j: Record<string, any>, previous?: Tokens): Tokens {
    const access = j.access_token, refresh = j.refresh_token ?? previous?.refreshToken, expiry = j.expires_in
    if (typeof access !== 'string' || !access || access.length > 16_384 || typeof refresh !== 'string' || !refresh || refresh.length > 16_384 || typeof expiry !== 'number' || !Number.isFinite(expiry) || expiry <= 0 || expiry > 31_536_000) throw new DriveError('needs_reconnect', 409)
    return { accessToken: access, refreshToken: refresh, expiresAt: this.now() + expiry * 1000 }
  }
  private row(user: string) {
    this.configured(); this.busy(user); this.store.active(user)
    const r = this.store.connection(user)
    if (!r || r.config_key !== this.key || r.status !== 'connected') { if (r) this.invalidate(r); throw new DriveError('needs_reconnect', 409) }
    return r
  }
  private async access(h: Holder, rejectedAccess?: string): Promise<Tokens> {
    h.fence()
    let prev: Tokens
    try { prev = h.load() } catch { h.invalidate(); throw new DriveError('needs_reconnect', 409) }
    if (prev.expiresAt > this.now() + 60_000 && (!rejectedAccess || prev.accessToken !== rejectedAccess)) return prev
    const pending = this.refreshes.get(h.id)
    if (pending) return pending
    const task = this.operation(h.op, undefined, async signal => {
      try {
        h.fence()
        const j = this.viaBroker
          ? await this.broker!.refresh(prev.refreshToken, signal)
          : await this.exchange({ grant_type: 'refresh_token', refresh_token: prev.refreshToken }, signal)
        if (typeof j.scope === 'string' && !j.scope.split(/\s+/).includes(DRIVE_SCOPE)) throw new DriveError('needs_reconnect', 409)
        const tokens = this.tokens(j, prev)
        checkAbort(signal); h.fence()
        h.save(tokens)
        return tokens
      } catch (e) { if (e instanceof DriveError && (e.reason === 'needs_reconnect' || e.reason === 'unauthorized_provider')) h.invalidate(); throw e }
    })
    this.refreshes.set(h.id, task)
    try { return await task } finally { if (this.refreshes.get(h.id) === task) this.refreshes.delete(h.id) }
  }
  private invalidate(row: ConnectionRow) {
    this.ctx.db.query("UPDATE drive_connections SET status='needs_reconnect',updated_at=? WHERE id=? AND version=? AND status='connected'").run(new Date(this.now()).toISOString(), row.id, row.version)
    const current = this.store.connection(row.user_id)
    if (current?.id === row.id && current.status === 'needs_reconnect') notifyConnectionReconnect(this.ctx, row.user_id, row.id, current.updated_at)
  }
  async api(user: string, resource: string, query: Record<string, string>, maxBytes: number, signal?: AbortSignal) {
    return this.request(this.userHolder(this.row(user)), resource, query, maxBytes, signal)
  }
  private async request(h: Holder, resource: string, query: Record<string, string>, maxBytes: number, signal?: AbortSignal) {
    if (!/^(about|drives(?:\/[A-Za-z0-9_-]{1,256})?|files(?:\/[A-Za-z0-9_-]{1,256}(?:\/export)?)?)$/.test(resource)) throw new DriveError('invalid_endpoint')
    h.fence()
    return this.operation(h.op, signal, async inner => {
      let token = await waitFor(this.access(h), inner), refreshed = false, retries = 0
      for (;;) {
        checkAbort(inner); h.fence()
        const u = new URL(resource, DRIVE_API); u.search = new URLSearchParams(query).toString()
        const r = await this.transport.request(u.href, { headers: { Authorization: `Bearer ${token.accessToken}` }, signal: inner }, maxBytes)
        checkAbort(inner); h.fence()
        if (r.status === 401 && !refreshed) { refreshed = true; token = await waitFor(this.access(h, token.accessToken), inner); continue }
        if ((r.status === 429 || r.status >= 500) && retries < 2) { await backoff(++retries * 150, inner); continue }
        if (r.status < 200 || r.status >= 300) { if (r.status === 401) h.invalidate(); throw responseError(r.status) }
        return { bytes: r.bytes, assertCurrent: () => { checkAbort(inner); h.fence() } }
      }
    })
  }
  async disconnect(user: string) {
    this.store.active(user)
    return this.end(user)
  }
  /** A deleted account (integrations/account-cleanup.ts): the same as Disconnect, without the active-account check.
   * Nothing to do when they never connected. */
  async forgetAccount(user: string) {
    if (!this.store.connection(user) && !this.ctx.db.query('SELECT 1 FROM drive_oauth_flows WHERE user_id=?').get(user)) return
    if (this.revoking.has(user)) return
    await this.end(user)
  }
  private async end(user: string) {
    this.busy(user); this.revoking.add(user)
    let revoke: () => Promise<Revocation>
    try { revoke = this.take(user) } catch (e) { this.revoking.delete(user); throw e }
    try { return { disconnected: true as const, revocation: await revoke() } } finally { this.revoking.delete(user) }
  }
  /** An owner or admin reset the person's password, made them a reset link, or that link is used
   * (integrations/account-cleanup.ts takePersonalGoogle): the Drive sign-in and every open Drive sign-in flow of theirs
   * go now, synchronously, inside the caller's write; the returned step asks Google to revoke (after the commit). */
  dropForReset(user: string): () => Promise<Revocation> {
    return this.take(user, false)
  }
  /** The synchronous part of a disconnect: rows gone, operations stopped, audited (a reset's drop: only when a
   * connection went); returns the revocation step. */
  private take(user: string, alwaysAudit = true): () => Promise<Revocation> {
    let token: string | null = null
    const row = this.store.connection(user)
    try { if (row) token = this.store.open<Tokens>(row).refreshToken } catch {}
    this.ctx.db.transaction(() => {
      this.ctx.db.query('DELETE FROM drive_connections WHERE user_id=?').run(user)
      this.ctx.db.query('DELETE FROM drive_oauth_flows WHERE user_id=?').run(user)
    })()
    for (const c of this.operations.get(user) ?? []) c.abort()
    if (row || alwaysAudit) audit(this.ctx.db, { actor: user, action: 'drive.disconnected', target: row?.id })
    // Google revokes a whole grant: while the person keeps a Gmail, Calendar, Docs or Sheets sign-in here (often the
    // same Google app), Google is not asked (docs/GOOGLE-APPS.md "Disconnecting", owner decision 9)
    // a team Drive share the person signed in for is often the same grant too: it would stop for the whole team
    const others = !!this.ctx.db.query('SELECT 1 FROM integrations WHERE owner_user_id=? AND google_app IS NOT NULL AND secret_enc IS NOT NULL LIMIT 1').get(user)
      || ownsLiveDriveShare(this.ctx.db, user)
      // an app's account they connected for the team (google-apps/service.ts "Shared with the team")
      || signsTeamGoogleApp(this.ctx.db, user)
      // anyone's sign-in here with the same Google account (their own app, a shared one, a Drive share)
      || googleAccountInUse(this.ctx.db, googleEmailOf(row?.account), { driveUser: user })
    // the hosting service's shared app: kept at Google whatever this server holds (revoke says so first)
    // (each sign-in has its own sealed token: forgetting this one never touches another's)
    return async () => token && isBrokerToken(token) ? await this.revoke(token) : others ? 'not_needed' : await this.revoke(token)
  }
}
/** The person's Google sign-in backs a team Drive share that is still live (its tokens kept): revoking their grant at
 * Google could end it for everyone it is shared with. */
export const ownsLiveDriveShare = (db: AppContext['db'], user: string) =>
  !!db.query('SELECT 1 FROM drive_team_shares WHERE owner_user_id=? AND secret_enc IS NOT NULL LIMIT 1').get(user)
const instances = new WeakMap<AppContext, GoogleDrive>()
/** Dependencies are supplied only by offline tests, never by HTTP or model inputs. */
export function googleDriveOf(ctx: AppContext, deps?: DriveDeps): GoogleDrive {
  let svc = instances.get(ctx)
  if (!svc || deps) { svc = new GoogleDrive(ctx, deps); instances.set(ctx, svc) }
  return svc
}
