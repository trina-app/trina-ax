// The Slack connector (docs/SLACK.md, docs/DECISIONS.md "Slack 커넥터"): one workspace per team server, its tokens
// sealed in their own key directory, one Socket Mode connection, and for each question asked in Slack a normal chat
// turn run as the Slack user's linked person.
//
//   unlinked asker   -> an ephemeral message (only they see it) with a one-time link: hashed, 10 minutes, used once,
//                       bound to the enterprise / workspace / user of Slack's own event. Opening it needs a sign-in here
//                       and an explicit confirm that shows both accounts (routes/slack.ts, web /slack/link).
//   linked asker     -> the chat of that Slack thread for that person (a new one for a new thread), a turn exactly as if
//                       they had typed it here (their permissions, engine, budget, usage). "Working…" to them only.
//   answer, DM       -> in the DM's thread (the "working" message is replaced).
//   answer, channel  -> ephemeral to the asker with one button, "Post to channel"; posting writes the answer alone to
//                       the thread, "asked by <name>", without steps, sources or the link to the chat. Ephemeral messages
//                       are not kept by Slack, so the answer stays in the chat here and the message links to it. An
//                       answer that used places not everyone on the team can see is not posted at the first press: the
//                       asker gets a notice naming them, with "Post anyway" and "Cancel" (post-check.ts).
// Envelopes are acknowledged by the socket before any of this runs; an event id or a message seen before is ignored.
//
// Two ways to have the Slack app (slack_config.mode): 'own', the team's own app from our manifest, its tokens pasted in
// Slack's admin page and its own Socket Mode connection; or 'official', the hosting service's one public app ("Add to
// Slack", broker.ts): only the workspace's bot token is here (sealed, delivered sealed), the envelopes come from the
// hosting service's long poll and go through the very same onEnvelope checks, "Sign in with Slack" goes through it,
// and Remove takes the app off the workspace there. Everything else (links, turns, answers) is the same.
//
// Reading Slack (read.ts, docs/SLACK.md "Marketplace-safe reading"): only with the bot token, never a person's user
// token: the thread @app was asked in, and for a linked person the threads and channels the bot was invited to and the
// person is in. It needs the bot scopes channels:history and groups:history (READ_BOT_SCOPES); an app installed before
// them answers as before, with reading off until an admin updates the permissions (slack_config.bot_scopes, what Slack
// last listed for the bot token). Nothing of Slack's messages is stored here: read in real time for one turn.
import crypto from 'node:crypto'
import path from 'node:path'
import { DEFAULT_LOCALE, Locale as LocaleSchema, type Locale, type MySlack, type SlackAdmin, type SlackErrorCode, type SlackLinkPreview, type SlackState } from '@mycel/shared/api'
import type { AppContext } from '../../context'
import { newId } from '../../db'
import { audit } from '../../admin/audit'
import { budgetBlock } from '../../admin/budgets'
import { newChatEngine, turnEngine } from '../../admin/engine-choice'
import { teamDefaultLocale } from '../../admin/settings'
import { getChatRuntime } from '../../chat/runtime'
import type { ChatRow } from '../../chat/store'
import { HttpError } from '../../http/errors'
import { resolveLayout } from '../../system/layout'
import { SecretBox } from '../connections/store'
import { CLAIM_MS, appReturnKey, appReturnPort, heldProofOk, newToken, tokenHash, tokenMatches } from '../google-drive/app-return'
import { redactorFor } from '../connections/redact'
import { SlackApi, SlackApiError, type SlackDeps } from './api'
import { AppHomeOpened, AppMention, BlockActions, EventCallback, ImMessage, type Envelope } from './envelope'
import { homeView } from './home'
import { BASE_BOT_SCOPES, READ_BOT_SCOPES, createAppUrl, slackManifest } from './manifest'
import { SlackSocket, errorCode } from './socket'
import { SlackBrokerClient, SlackBrokerError, SlackBrokerFeed, challengeOf, slackBrokerFor, type SlackBrokerOptions } from './broker'
import { parseSlackBrokerLifecycle, type SlackBrokerEvent, type SlackBrokerInstallInfo } from '@mycel/shared/cloud-protocol'
import { slackAnswer } from './rich-text'
import { placesText, postCheck } from './post-check'
import { confidentialChat } from '../../safe-ops/confidential'
import { clip, plain, questionText, say } from './text'
import { askedContext } from './read'
import { noticeOfThread, noticeReply, sendNoticeDms } from './notices'
import { releasePending } from './notice-delivery'
import type { ReadSource } from '../../chat/read-scope'

export const LINK_TTL_MS = 10 * 60_000
const LINK_PER_HOUR = 10
const EMAIL_TRUST_MS = 7 * 86_400_000
export const SLACK_CALLBACK_PATH = '/api/integrations/slack/oauth/callback'
const SLACK_AUTHORIZE = 'https://slack.com/openid/connect/authorize'
const LINK_AGAIN_MS = 60_000

/** Why no new connect link now, from this Slack account's links of the last hour: `n` made, the oldest's time, the
 * newest one still to be used. The hourly cap is said with the time a link can be had again (QA chatB: the 11th link
 * of an hour said "in a few minutes"); a link sent within the minute: "use it". null: a new link may be made. */
export function linkWaitOf(recent: { n: number; first: string | null; last: string | null }, now: number): { key: 'linkWait' } | { key: 'linkHourly'; again: number } | null {
  // the oldest link of the hour leaves the count an hour after it was made (the next whole minute, so "after 14:05" holds)
  if (recent.n >= LINK_PER_HOUR) return { key: 'linkHourly', again: Math.ceil(((recent.first ? Date.parse(recent.first) : now) + 3600_000) / 60_000) * 60_000 }
  if (recent.last && Date.parse(recent.last) > now - LINK_AGAIN_MS) return { key: 'linkWait' }
  return null
}

/** linkWaitOf's answer in words, in the asker's language; the time in Slack's date token, so Slack shows it in each
 * person's own time zone (the text after | is for an app that cannot: UTC) */
export function linkWaitText(w: NonNullable<ReturnType<typeof linkWaitOf>>, locale: Locale): string {
  if (w.key === 'linkWait') return say('linkWait', locale)
  const utc = new Date(w.again).toISOString().slice(11, 16)
  return say('linkHourly', locale, { n: String(LINK_PER_HOUR), at: `<!date^${Math.floor(w.again / 1000)}^{time}|${utc} UTC>` })
}
const ANSWER_WAIT_MS = 2 * 60 * 60_000
const KEEP_MS = 7 * 86_400_000
const AAD = 'slack:workspace'
const ACTION_POST = 'trina_post'
/** the notice's two buttons (post-check.ts): post it after all (its value carries the notice's key), or keep it */
const ACTION_POST_ANYWAY = 'trina_post_anyway'
const ACTION_POST_CANCEL = 'trina_post_cancel'
const ACTION_LINK = 'trina_link'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export class SlackError extends Error {
  constructor(readonly reason: string, readonly code: HttpError['code'] = 'validation', readonly params: Record<string, string> = {}) { super(`slack_${reason}`) }
}

interface ConfigRow {
  enabled: number; team_id: string | null; team_name: string | null; team_url: string | null; enterprise_id: string | null
  bot_user_id: string | null; bot_name: string | null; app_id: string | null; client_id: string | null; secret_enc: string | null; key_version: number | null
  link_origin: string | null; last_error: string | null; mode: 'own' | 'official'; install_id: string | null
  /** the bot token's scopes as Slack last listed them (X-OAuth-Scopes, comma separated); null: not known yet */
  bot_scopes: string | null
}
/** sealed together: the two tokens and, for Sign in with Slack, the app's client secret (own app); the bot token alone
 * (the official app: the app-level token and the client secret stay at the hosting service) */
interface Tokens { bot: string; app?: string; clientSecret?: string }
interface SigninFlowRow { id: string; user_id: string; session_id: string; nonce_hash: string; redirect_uri: string; client: string; state: string; expires_at: string; via: 'own' | 'broker'; verifier_enc: string | null; verifier_key_version: number | null; reason: string | null }
interface InstallFlowRow { id: string; user_id: string; session_id: string; verifier_enc: string; key_version: number; link_origin: string | null; client: string; state: string; expires_at: string; reason: string | null }
/** test deps: also the hosting service's broker (null: none; left out: from the environment, broker.ts) */
export interface SlackConnectorDeps extends SlackDeps {
  broker?: SlackBrokerOptions | null; pollWaitMs?: number
  /** the official app is listed in the Slack Marketplace (no limit of 1 history read a minute, 15 messages); default:
   * MYCEL_SLACK_OFFICIAL_LISTED=1, else false */
  listed?: boolean
}
/** how often the hosting service is asked whether it serves this server: while it does, and while it does not */
const BROKER_CHECK_MS = 10 * 60_000, BROKER_RETRY_MS = 60_000
/** Slack's answers for a bot token that no longer works (the official app: removed, the same as Slack's own event) */
const TOKEN_GONE = new Set(['invalid_auth', 'token_revoked', 'account_inactive', 'not_authed'])
const HANDOFF = /^[A-Za-z0-9_-]{43}$/
interface LinkRow { id: string; user_id: string; team_id: string; enterprise_id: string; slack_user_id: string; slack_name: string | null; created_at: string }
interface RequestRow {
  id: string; turn_id: string; user_id: string; chat_id: string; message_id: string; team_id: string; channel_id: string
  channel_kind: 'im' | 'channel'; thread_ts: string; in_thread: number; ext_shared: number; attempts: number; slack_user_id: string; enterprise_id: string; progress_ts: string | null
  asked_notice: number; state: 'waiting' | 'delivered' | 'failed' | 'posted'; created_at: string
}
export interface Question { team: string; enterprise: string; user: string; channel: string; kind: 'im' | 'channel'; ts: string; threadTs: string | null; text: string; userTeam: string | null; extShared: boolean }
const ID = /^[A-Z0-9]{2,40}$/
interface SlackPerson { id: string; ours: boolean; name: string | null; realName: string | null; handle: string | null; email: string | null }
/** An e-mail address as compared: Unicode NFC, no surrounding space, lower case. Never NFKC: that would make a
 * look-alike (full-width) address equal to a real one. */
export const normEmail = (e: unknown): string | null => {
  if (typeof e !== 'string') return null
  const n = e.normalize('NFC').trim().toLowerCase()
  return n.length >= 3 && n.length <= 320 && n.includes('@') ? n : null
}
const sha = (s: string) => crypto.createHash('sha256').update(s).digest('hex')
const cleanName = (s: unknown) => typeof s === 'string' ? s.replace(/[\u0000-\u001f\u007f-\u009f​-‏‪-‮⁦-⁩]/g, '').trim().slice(0, 80) || null : null
const iso = (ms: number) => new Date(ms).toISOString()
/** A Slack user object (users.info, users.list) as we use it; `ours`: a person of the connected workspace (not a bot,
 * not deactivated, not of another workspace in a shared channel). null: not a user object. */
function memberOf(raw: unknown, cfg: Pick<ConfigRow, 'team_id' | 'enterprise_id'>): SlackPerson | null {
  const u = raw as { id?: unknown; team_id?: unknown; is_bot?: unknown; deleted?: unknown; name?: unknown; real_name?: unknown; enterprise_user?: { enterprise_id?: unknown }; profile?: { display_name?: unknown; real_name?: unknown; email?: unknown } } | null
  if (!u || typeof u !== 'object' || typeof u.id !== 'string' || !ID.test(u.id)) return null
  // the connected workspace only (also in an Enterprise Grid organization): the same rule as a question's (user_team)
  const sameTeam = u.team_id === cfg.team_id
  return {
    id: u.id, ours: sameTeam && u.is_bot !== true && u.deleted !== true && u.id !== 'USLACKBOT',
    name: cleanName(u.profile?.display_name), realName: cleanName(u.profile?.real_name) ?? cleanName(u.real_name), handle: cleanName(u.name),
    email: normEmail(u.profile?.email),
  }
}
/** The claims of the id_token Slack's token method gave the server itself over TLS (OpenID Connect Core 3.1.3.7: then
 * TLS stands for the signature); issuer, audience, time and nonce are checked by the caller. */
function idTokenClaims(raw: unknown): Record<string, unknown> {
  if (typeof raw !== 'string' || raw.length > 16_384) throw new SlackApiError('invalid_response')
  const part = raw.split('.')[1]
  if (!part) throw new SlackApiError('invalid_response')
  try { const j = JSON.parse(Buffer.from(part, 'base64url').toString('utf8')); if (j && typeof j === 'object') return j as Record<string, unknown> } catch {}
  throw new SlackApiError('invalid_response')
}
const BOT_TOKEN = /^xoxb-[A-Za-z0-9-]{10,250}$/
const CLIENT_ID = /^\d{3,20}\.\d{3,20}$/
const CLIENT_SECRET = /^[A-Za-z0-9]{16,128}$/
const STATE = /^[A-Za-z0-9_-]{43}$/
/** The app an app-level token belongs to, from its prefix (xapp-1-A0CF4QNBQ1Y-…), or null when it does not read so */
export const appIdOfToken = (token: string): string | null => /^xapp-\d+-(A[A-Z0-9]{2,40})-/.exec(token)?.[1] ?? null
/** an authorization code as Slack sends it back (dot-separated parts) */
export const SIGNIN_CODE = /^[A-Za-z0-9._-]{8,512}$/
const CODE = SIGNIN_CODE
const APP_TOKEN = /^xapp-[A-Za-z0-9-]{10,250}$/

/** a flow's reason once it was cancelled in the app (cancelFlows) */
const CANCELLED_HERE = 'cancelled_here'
/** a desktop flow whose return came to a browser with no session: still `pending`, Slack's code or the hosting
 * service's handoff sealed in the flow with the hash of the app's one-time code (holdFor, claim) */
const HELD = 'held'
/** what a held flow keeps, sealed with its verifier (if any) under the flow's own name */
/** `key`: the app's key its session said (google-drive/app-return.ts appReturnKey): its claim must then bring the proof */
interface Held { code?: string; handoff?: string; claim: string; until: number; key?: string | null }
/** the answer to a browser coming back: a result word (the page's ?slack=…) and where the flow started; `held`: the
 * one-time code for the desktop app's link (routes/slack.ts shows the shared held page) */
export interface SlackReturn { result: string; client: string; held?: { code: string; who: { name: string; username: string }; name: string; returnPort?: number | null } }
/** a flow claimed by the desktop app, in the claim address's shape (routes/drive.ts) */
export interface SlackClaimed { flowId: string; state: 'completed' | 'failed'; expiresAt: string; reason: string | null }

export class SlackConnector {
  readonly api: SlackApi
  readonly box: SecretBox
  readonly now: () => number
  private socket: SlackSocket | null = null
  private poller: ReturnType<typeof setInterval> | null = null
  private delivering = false
  private swept = 0
  private emailAuditSeen: number | null = null
  private closed = false
  /** the hosting service's official app (broker.ts), or null: MYCEL_SLACK_BROKER_URL (or the Drive broker's) not set */
  readonly broker: SlackBrokerClient | null
  private feed: SlackBrokerFeed | null = null
  /** the hosting service answered `status`: it serves this server (its app id) */
  private brokerOk = false
  private brokerAppId: string | null = null
  private brokerCheckedAt = 0
  private brokerSeq = 0
  private brokerTimer: ReturnType<typeof setInterval> | null = null
  private recovering = false
  private recoveredAt = 0
  /** "Add to Slack" finished at the hosting service, but Slack could not be asked yet whether the token is that
   * install's (auth.test unreachable): kept there and checked again here (finishPending), never removed for it. In
   * memory only: after a restart the owner presses Add to Slack again (the same install comes back). */
  private pending: { installId: string; actor: string; origin: string | null; until: number; tries: number } | null = null
  private pendingTimer: ReturnType<typeof setTimeout> | null = null
  /** what the next turn of a chat gets about the Slack question it answers (read.ts askedContext), taken once; memory
   * only, 30 minutes: the thread's text is never stored */
  readonly asked = new Map<string, { text: string; context: string; until: number; seen: ReadSource[] }>()
  /** Slack people's names read for the AI (read.ts), 10 minutes, memory only */
  readonly names = new Map<string, { name: string; at: number }>()
  /** conversations a linked Slack user shares with the bot (read.ts), 2 minutes, memory only */
  readonly shared = new Map<string, { ids: Set<string>; at: number }>()
  /** the bot's scopes were asked of Slack (checkBotScopes): at most every 10 minutes from refresh */
  private scopesCheckedAt = 0
  /** the live connection's state and when it began (this server's clock): how long "connecting" has lasted
   * (adminView connectingFor). Memory only: a restart starts connecting again. */
  private liveSince: { state: SlackState; at: number } | null = null

  constructor(readonly ctx: AppContext, readonly deps: SlackConnectorDeps = {}) {
    this.api = new SlackApi(deps)
    // every call made with the saved bot token (posts, ephemerals, users.info, conversations.*, the scopes check at start
    // and every 10 minutes): Slack refusing that token (account_inactive, token_revoked, invalid_auth, not_authed) is
    // said in Admin as such ("Replace tokens"; the official app: removed), not left "Connected" (QA TC-2140: the scopes
    // check logged account_inactive and nothing changed, even after a restart). A network error or a rate limit changes
    // nothing (tokenRefused only takes TOKEN_GONE); a token that is not the saved bot token (one being checked before
    // a save, the app-level token) says nothing about it.
    const call = this.api.call.bind(this.api)
    this.api.call = async (method, token, body, o) => {
      try { return await call(method, token, body, o) } catch (e) {
        if (e instanceof SlackApiError && TOKEN_GONE.has(e.code) && token && token === this.botToken()) this.tokenRefused(e, token)
        throw e
      }
    }
    this.now = deps.now ?? Date.now
    this.box = new SecretBox(path.join(resolveLayout(ctx.config).secretsDir, 'integrations', 'slack'))
    // a fake Slack (offline tests) never reaches a real hosting service, whatever the environment says
    const b = deps.broker !== undefined ? deps.broker : deps.base !== undefined ? null : slackBrokerFor(ctx)
    this.broker = b ? new SlackBrokerClient({ now: this.now, ...b }) : null
    if (this.broker) {
      this.brokerTimer = setInterval(() => { if (this.now() - this.brokerCheckedAt >= (this.brokerOk ? BROKER_CHECK_MS : BROKER_RETRY_MS)) void this.checkBroker() }, 30_000)
      ;(this.brokerTimer as { unref?: () => void }).unref?.()
    }
    ctx.onClose(() => this.close())
  }

  get log() { return this.ctx.log.child({ c: 'slack' }) }
  private get db() { return this.ctx.db }

  close() {
    this.closed = true
    this.socket?.stop(); this.socket = null
    this.feed?.stop(); this.feed = null
    if (this.brokerTimer) clearInterval(this.brokerTimer)
    this.brokerTimer = null
    if (this.pendingTimer) clearTimeout(this.pendingTimer)
    this.pendingTimer = null; this.pending = null
    if (this.poller) clearInterval(this.poller)
    this.poller = null
  }

  // ---------------------------------------------------------------- configuration (the owner)
  config(): ConfigRow | null { return this.db.query('SELECT * FROM slack_config WHERE id = 1').get() as ConfigRow | null }

  /** the workspace's bot token (read.ts), or null */
  botToken(): string | null { return this.tokens()?.bot ?? null }

  /** The official app is listed in the Slack Marketplace (operator's MYCEL_SLACK_OFFICIAL_LISTED=1): Slack's limit for
   * non-Marketplace apps (conversations.history / .replies: 1 a minute, 15 messages) does not apply. Default false. */
  get listed(): boolean { return this.deps.listed ?? process.env.MYCEL_SLACK_OFFICIAL_LISTED === '1' }
  /** reads go under Slack's limit for commercially distributed apps outside the Marketplace: the official app, unlisted */
  readLimited(cfg = this.config()): boolean { return cfg?.mode === 'official' && !this.listed }

  /** The bot token has the reading scopes (channels:history, groups:history), as Slack last listed them. */
  botReads(cfg = this.config()): boolean {
    const have = (cfg?.bot_scopes ?? '').split(',')
    return !!cfg?.bot_scopes && READ_BOT_SCOPES.every((sc) => have.includes(sc))
  }

  /** Ask Slack which scopes the bot token has now (auth.test's X-OAuth-Scopes) and keep the list (metadata only).
   * Never throws; a Slack that lists none leaves what was known. */
  async checkBotScopes(): Promise<void> {
    const bot = this.botToken()
    if (!bot) return
    this.scopesCheckedAt = this.now()
    try {
      const who = await this.api.call('auth.test', bot)
      // tokens replaced while Slack was asked (a save, an install): that answer is the old token's, not kept
      if (who.scopes && this.botToken() === bot) this.noteBotScopes(who.scopes)
    } catch (e) { this.log.info('slack bot scopes check failed', { reason: e instanceof SlackApiError ? e.code : 'unknown' }) }
  }

  private noteBotScopes(scopes: string[]) {
    const v = scopes.map((x) => x.trim()).filter((x) => /^[a-z_.:]{2,60}$/.test(x)).slice(0, 100).join(',')
    this.db.query('UPDATE slack_config SET bot_scopes = ? WHERE id = 1').run(v)
  }

  private tokens(cfg = this.config()): Tokens | null {
    if (!cfg?.secret_enc || cfg.key_version === null) return null
    try { return this.box.open<Tokens>(AAD, cfg.secret_enc, cfg.key_version) } catch { return null }
  }

  /** Start or stop the connection as the configuration says (turned on, tokens saved): the own app's Socket Mode
   * connection, or the official app's long poll at the hosting service. */
  refresh() {
    if (this.closed) return
    // the user tokens the earlier "read Slack as the person" kept (migration 348): revoked at Slack and deleted, once
    void this.retireUserTokens()
    const cfg = this.config()
    const on = !!cfg?.enabled && !!cfg.secret_enc
    // what the bot may read: asked of Slack when not known, or now and then (an app updated in Slack meanwhile)
    if (on && (!cfg!.bot_scopes || this.now() - this.scopesCheckedAt > 10 * 60_000)) void this.checkBotScopes()
    const official = cfg?.mode === 'official'
    if (!on || official) { this.socket?.stop(); this.socket = null }
    if (!on || !official) { this.feed?.stop(); this.feed = null }
    if (!on) { this.stopPoller(); return }
    if (official) {
      // the variable was taken away: nothing comes in (the status line says not served)
      if (!this.broker) { this.noteState('error', 'not_served'); this.stopPoller(); return }
      if (!this.feed) {
        this.liveSince = { state: 'connecting', at: this.now() }
        this.feed = new SlackBrokerFeed({
          client: this.broker, log: this.log, retryMs: this.deps.retryMs, ...(this.deps.pollWaitMs !== undefined ? { waitMs: this.deps.pollWaitMs } : {}),
          onEvent: (e) => this.onBrokerEvent(e),
          onInstall: (install) => this.noteInstall(install),
          onState: (s, err) => this.noteState(s, err),
        })
        this.feed.start()
      }
      this.startPoller()
      return
    }
    if (!this.socket) {
      this.liveSince = { state: 'connecting', at: this.now() }
      this.socket = new SlackSocket({
        api: this.api, log: this.log, retryMs: this.deps.retryMs, expectedAppId: cfg!.app_id,
        appToken: () => this.tokens()?.app ?? null,
        onEnvelope: (e) => { void this.onEnvelope(e).catch((err) => this.log.error('slack event failed', { err: String(err) })) },
        onState: (s, err) => this.noteState(s, err),
      })
      this.socket.start()
    }
    this.startPoller()
  }

  private noteState(s: SlackState, err: SlackErrorCode | null) {
    if (this.liveSince?.state !== s) this.liveSince = { state: s, at: this.now() }
    // the official app removed from the workspace: that stays the reason until it is added again
    const now = this.config()
    if (now?.last_error === 'removed' && !now.secret_enc) return
    // the own app's bot token Slack refused: that stays the reason until new tokens are saved (the app-level token
    // still connects, so the connection coming back says nothing about the bot token)
    if (now?.mode === 'own' && now.last_error === 'bot_refused') return
    try { this.db.query('UPDATE slack_config SET last_error = ? WHERE id = 1 AND last_error IS NOT ?').run(err, err) } catch {}
    // each new connection reads the bot's name again: it may have been renamed in Slack's app settings
    if (s === 'connected') void this.readBotName()
  }

  /** The bot's name as people find it in Slack (`@`, `/invite`): users.info of the bot user, its display name or else
   * its full name. null: Slack did not say (Slack's admin page then shows the manifest's). Not auth.test's `user`: that
   * is the user name (`trinaax`), which Slack's `@` does not find. */
  private async botNameOf(bot: string, botUserId: string): Promise<string | null> {
    try {
      const info = await this.api.call('users.info', bot, { user: botUserId })
      const u = info.user as { real_name?: unknown; profile?: { display_name?: unknown; real_name?: unknown } } | undefined
      return cleanName(u?.profile?.display_name) ?? cleanName(u?.real_name) ?? cleanName(u?.profile?.real_name)
    } catch { return null }
  }

  private async readBotName() {
    const cfg = this.config(), tk = this.tokens(cfg)
    if (!cfg?.bot_user_id || !tk) return
    const name = await this.botNameOf(tk.bot, cfg.bot_user_id)
    // the same bot still (tokens of another app may have been saved meanwhile)
    if (name) this.db.query('UPDATE slack_config SET bot_name = ? WHERE id = 1 AND bot_user_id = ? AND bot_name IS NOT ?').run(name, cfg.bot_user_id, name)
  }

  private startPoller() {
    if (this.poller) return
    this.poller = setInterval(() => { void this.tick() }, this.deps.pollMs ?? 1000)
    ;(this.poller as { unref?: () => void }).unref?.()
  }
  private stopPoller() { if (this.poller) clearInterval(this.poller); this.poller = null }

  /** `origin`: the address the owner uses now (the manifest's redirect URL before any is saved) */
  adminView(origin: string | null = null): SlackAdmin {
    const cfg = this.config()
    const redirect = this.redirectUri(cfg?.link_origin ?? origin)
    const manifest = slackManifest(undefined, redirect)
    const linked = (this.db.query('SELECT count(*) n FROM slack_links').get() as { n: number }).n
    const official = cfg?.mode === 'official'
    const live = official ? this.feed : this.socket
    const botRefused = !official && !!cfg?.secret_enc && cfg.last_error === 'bot_refused'
    const state: SlackState = !cfg?.enabled || !cfg.secret_enc ? 'off' : botRefused ? 'error' : live?.state ?? (official && !this.broker ? 'error' : 'connecting')
    // the official app removed from the workspace: said whether it is on or off, until it is added again
    const removed = official && !cfg?.secret_enc && cfg?.last_error === 'removed'
    const lastError = (removed ? 'removed' : botRefused && cfg?.enabled ? 'bot_refused' : cfg?.enabled ? (live?.lastError ?? cfg.last_error) : null) as SlackErrorCode | null
    return {
      mode: official ? 'official' : 'own', official: !!this.broker && this.brokerOk,
      enabled: !!cfg?.enabled, tokens: !!cfg?.secret_enc,
      workspace: cfg?.team_id ? { teamId: cfg.team_id, name: cfg.team_name ?? cfg.team_id, url: cfg.team_url } : null,
      botName: cfg?.secret_enc ? (cfg.bot_name ?? manifest.features.bot_user.display_name) : null, appId: cfg?.app_id ?? null, state,
      // how long it has been connecting: the screens turn a long wait into a problem with a next step
      connectingFor: state === 'connecting' ? Math.max(0, Math.floor((this.now() - (this.liveSince?.state === 'connecting' ? this.liveSince.at : this.now())) / 1000)) : null,
      lastError: state === 'connected' ? null : lastError,
      linkOrigin: cfg?.link_origin ?? null, linked, manifest: JSON.stringify(manifest, null, 2), createUrl: createAppUrl(manifest),
      signIn: official ? !!cfg?.secret_enc && !!this.broker : !!cfg?.client_id && !!this.tokens(cfg)?.clientSecret, redirectUrl: redirect,
      // reading needs the bot's two history scopes: missing (an app from before them: "Update Slack permissions"), ok,
      // or null (no tokens, or Slack has not said yet)
      readScopes: !cfg?.secret_enc || !cfg.bot_scopes ? null : this.botReads(cfg) ? 'ok' : 'missing',
      missingScopes: cfg?.secret_enc && cfg.bot_scopes ? READ_BOT_SCOPES.filter((sc) => !cfg.bot_scopes!.split(',').includes(sc)) : [],
    }
  }

  /** Slack's admin page: the hosting service asked again when its last answer is old (or never came), so the page says
   * whether "Add to Slack" can be used now. */
  async freshAdminView(origin: string | null = null): Promise<SlackAdmin> {
    if (this.broker && this.now() - this.brokerCheckedAt >= (this.brokerOk ? BROKER_CHECK_MS : BROKER_RETRY_MS)) await this.checkBroker()
    return this.adminView(origin)
  }

  /** Check both tokens with Slack, then keep them sealed. Another workspace than before drops every link. */
  async saveTokens(actor: string, bot: string, app: string, client: { id: string; secret: string }, origin: string): Promise<SlackAdmin> {
    bot = bot.trim(); app = app.trim()
    const clientId = client.id.trim(), clientSecret = client.secret.trim()
    if (!BOT_TOKEN.test(bot)) throw new SlackError('not_bot_token', 'validation', { field: 'botToken' })
    if (!APP_TOKEN.test(app)) throw new SlackError('not_app_token', 'validation', { field: 'appToken' })
    if (!CLIENT_ID.test(clientId)) throw new SlackError('not_client_id', 'validation', { field: 'clientId' })
    if (!CLIENT_SECRET.test(clientSecret)) throw new SlackError('not_client_secret', 'validation', { field: 'clientSecret' })
    // the official app is added here: Remove it first (its install is the hosting service's to take off the workspace)
    { const c = this.config(); if (c?.mode === 'official' && c.secret_enc) throw new SlackError('official_saved', 'conflict') }
    let who: Record<string, unknown> & { scopes: string[] | null }
    try { who = await this.api.call('auth.test', bot) } catch (e) { throw new SlackError(errorCode(e), 'validation', { field: 'botToken' }) }
    if (who.is_enterprise_install === true) throw new SlackError('enterprise_install', 'validation', { field: 'botToken' })
    const team = typeof who.team_id === 'string' && ID.test(who.team_id) ? who.team_id : null
    const botUser = typeof who.user_id === 'string' && ID.test(who.user_id) ? who.user_id : null
    if (!team || !botUser) throw new SlackError('not_bot_token', 'validation', { field: 'botToken' })
    // the reading scopes are not required: without them the app answers, with reading off ("Update Slack permissions")
    if (who.scopes) {
      const missing = BASE_BOT_SCOPES.filter((s) => !who.scopes!.includes(s))
      if (missing.length) throw new SlackError('missing_scope', 'validation', { field: 'botToken', scopes: missing.join(', ') })
    }
    try { await this.api.call('apps.connections.open', app) } catch (e) {
      const code = errorCode(e)
      throw new SlackError(code === 'invalid_auth' || code === 'unknown' ? 'not_app_token' : code, 'validation', { field: 'appToken' })
    }
    // both tokens of one app: the bot's app (bots.info) and the app the app-level token names in its prefix
    // (xapp-<n>-<A…>-…). Not the socket address's app_id: real Slack puts a hash there, not the app id.
    let appId: string | null = null
    try {
      const b = await this.api.call('bots.info', bot, { bot: who.bot_id })
      const id = (b.bot as { app_id?: unknown } | undefined)?.app_id
      if (typeof id === 'string' && ID.test(id)) appId = id
    } catch {}
    const tokenApp = appIdOfToken(app)
    // either one unknown: no check here (the connection's hello names the app, and envelopes must carry it)
    if (appId && tokenApp && tokenApp !== appId) throw new SlackError('app_mismatch', 'validation', { field: 'appToken' })
    appId = appId ?? tokenApp
    const botName = await this.botNameOf(bot, botUser)
    let sealed: { enc: string; keyVersion: number }
    try { sealed = this.box.seal(AAD, { bot, app, clientSecret } satisfies Tokens) } catch { throw new SlackError('key_unsafe', 'unavailable') }
    const before = this.config()
    const changed = !!before?.team_id && before.team_id !== team
    const now = iso(this.now())
    const url = typeof who.url === 'string' && /^https:\/\/[a-z0-9.-]+\/?$/i.test(who.url) ? who.url : null
    const enterprise = typeof who.enterprise_id === 'string' && ID.test(who.enterprise_id) ? who.enterprise_id : null
    this.db.transaction(() => {
      if (changed) this.forgetWorkspace()
      this.db.query(`INSERT INTO slack_config (id, enabled, team_id, team_name, team_url, enterprise_id, bot_user_id, bot_name, app_id, client_id, secret_enc, key_version, link_origin, last_error, updated_by, updated_at, mode, install_id)
        VALUES (1, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, 'own', NULL)
        ON CONFLICT(id) DO UPDATE SET team_id = excluded.team_id, team_name = excluded.team_name, team_url = excluded.team_url, enterprise_id = excluded.enterprise_id,
          bot_user_id = excluded.bot_user_id, bot_name = excluded.bot_name, app_id = excluded.app_id, client_id = excluded.client_id, secret_enc = excluded.secret_enc, key_version = excluded.key_version,
          link_origin = excluded.link_origin, last_error = NULL, updated_by = excluded.updated_by, updated_at = excluded.updated_at, mode = 'own', install_id = NULL, bot_scopes = NULL`)
        .run(team, cleanName(who.team) ?? team, url, enterprise, botUser, botName, appId, clientId, sealed.enc, sealed.keyVersion, origin, actor, now)
      if (who.scopes) this.noteBotScopes(who.scopes)
    })()
    audit(this.db, { actor, action: 'slack.tokens', target: team, detail: { workspaceChanged: changed } })
    // the new tokens: a fresh connection
    this.socket?.stop(); this.socket = null
    this.refresh()
    return this.adminView()
  }

  setEnabled(actor: string, enabled: boolean): SlackAdmin {
    const cfg = this.config()
    if (enabled && !cfg?.secret_enc) throw new SlackError('no_tokens', 'conflict')
    if (cfg) this.db.query('UPDATE slack_config SET enabled = ?, updated_by = ?, updated_at = ? WHERE id = 1').run(enabled ? 1 : 0, actor, iso(this.now()))
    if (cfg && !!cfg.enabled !== enabled) audit(this.db, { actor, action: enabled ? 'slack.enabled' : 'slack.disabled', target: cfg.team_id })
    this.refresh()
    return this.adminView()
  }

  /** Forget the tokens and every link. The official app: the hosting service takes it off the workspace first (best
   * effort: unreachable, it is removed here anyway and its operator can remove the install there). The team's own app
   * (its tokens saved here): the owner's alone; an admin removes the official app, or a row with no tokens left. */
  async remove(actor: string, by: { owner: boolean }): Promise<SlackAdmin> {
    const cfg = this.config()
    if (!by.owner && cfg?.mode !== 'official' && cfg?.secret_enc) throw new SlackError('owner_only', 'forbidden')
    let slack: 'removed' | 'unavailable' | null = null
    // an install still waiting for Slack's check is not taken up after this
    this.pending = null
    if (cfg?.mode === 'official') {
      this.feed?.stop(); this.feed = null
      slack = this.broker ? await this.broker.uninstall() : 'unavailable'
    }
    this.db.transaction(() => {
      // the team's own app saved while the hosting service was asked: that one is not what was removed
      const now = this.config()
      if (cfg?.mode === 'official' && now?.mode !== 'official' && now?.secret_enc) throw new SlackError('own_app_saved', 'conflict')
      this.forgetWorkspace(); this.db.query('DELETE FROM slack_config').run()
    })()
    this.forgetCaches()
    if (cfg) audit(this.db, { actor, action: 'slack.removed', target: cfg.team_id, ...(slack ? { detail: { via: 'official', slack } } : {}) })
    this.refresh()
    return this.adminView()
  }

  private forgetWorkspace() {
    // (the earlier design's user tokens: retireUserTokens revokes each at Slack and deletes it at the next refresh)
    this.dropSlackData(['slack_install_flows'])
  }

  /** THE list of tables that hold Slack data of the connected workspace, deleted when it is removed (in Slack, or with
   * Remove; docs/decisions/20261127-slack-marketplace-gaps.md). A feature that keeps more Slack-derived rows adds its
   * tables HERE, so both removals delete them: e.g. the channel relay's `slack_relay_links`, `slack_relay_outbox` and
   * its `slack_relay_messages` id map (the copied messages in a conversation are that conversation's, not listed). */
  static readonly SLACK_DATA_TABLES = ['slack_links', 'slack_link_tokens', 'slack_signin_flows', 'slack_threads', 'slack_requests', 'slack_events', 'slack_notice_dms'] as const

  /** Delete the workspace's Slack data: SLACK_DATA_TABLES plus `extra`, and the Slack ids in the audit log's Slack rows.
   * Run inside the caller's transaction where it has one. */
  private dropSlackData(extra: readonly string[] = []) {
    // notices still waiting for their Slack DM ring in Trina instead (notice-delivery.ts: never none)
    releasePending(this.db)
    for (const t of [...SlackConnector.SLACK_DATA_TABLES, ...extra]) this.db.query(`DELETE FROM ${t}`).run()
    this.scrubAudit()
  }

  /** The Slack user ids and channel ids in the audit log's Slack rows (`detail.slackUser`: linked, unlinked, refused;
   * `detail.channel`: posted) are removed once
   * the workspace's links are gone; the rows keep what happened, who did it and when (the team's security record). */
  private scrubAudit() {
    this.db.query("UPDATE audit_log SET detail = json_remove(detail, '$.slackUser', '$.channel') WHERE action LIKE 'slack.%' AND json_valid(detail) AND (json_type(detail, '$.slackUser') IS NOT NULL OR json_type(detail, '$.channel') IS NOT NULL)").run()
  }

  /** What memory holds of Slack (the thread given with a question, people's names, shared conversations) */
  private forgetCaches() {
    this.asked.clear(); this.names.clear(); this.shared.clear()
  }

  // ---------------------------------------------------------------- people (Settings, the link page)
  private available(cfg = this.config()) { return !!cfg?.enabled && !!cfg.secret_enc && !!cfg.team_id }

  mine(userId: string): MySlack {
    const cfg = this.config()
    const l = this.db.query('SELECT * FROM slack_links WHERE user_id = ?').get(userId) as LinkRow | null
    return {
      available: this.available(cfg), workspace: cfg?.team_name ?? null,
      link: l ? { slackUserId: l.slack_user_id, slackName: l.slack_name, linkedAt: l.created_at } : null,
      signIn: this.signInReady(cfg),
      emailSetByOther: this.emailSetByOther(userId),
      read: !!l && this.readsSlack(userId),
    }
  }

  /** The person's Slack link, of the workspace connected now */
  linkOf(userId: string, cfg = this.config()): LinkRow | null {
    const l = this.db.query('SELECT * FROM slack_links WHERE user_id = ?').get(userId) as LinkRow | null
    // a guest: no link counts (the AI never reads Slack for them)
    return l && cfg?.team_id && l.team_id === cfg.team_id && !this.guest(userId) ? l : null
  }

  /** May the AI read Slack for this person now: Slack on, linked to the workspace connected now, and the bot has the
   * reading scopes. What it reads is still only conversations the bot is in and the person too (read.ts). */
  readsSlack(userId: string): boolean {
    const cfg = this.config()
    return this.available(cfg) && !!this.linkOf(userId, cfg) && this.botReads(cfg)
  }

  /** Admin › Slack "I updated them": Slack is asked again now which scopes the bot token has (the team's own app after
   * the two scopes were added and the app reinstalled; the official app after Add to Slack again). */
  async recheckReadScopes(actor: string): Promise<SlackAdmin> {
    const cfg = this.config()
    if (cfg?.secret_enc) {
      await this.checkBotScopes()
      const now = this.config()
      audit(this.db, { actor, action: 'slack.read_scopes_recheck', target: cfg.team_id, detail: { mode: cfg.mode, reads: this.botReads(now) } })
    }
    return this.adminView()
  }

  private retiring: Promise<void> | null = null
  /** The user tokens "read Slack as the person" kept (migration 348, superseded 2026-11-13 by bot-only reading): each
   * revoked at Slack (auth.revoke with the token itself: no client secret needed; best effort) and deleted. Runs once a
   * start; a row whose revoke Slack could not be asked about (unreachable), or whose token does not open now, stays for
   * the next start; any other answer (revoked, already invalid) deletes it. Nothing reads these tokens any more. */
  retireUserTokens(): Promise<void> {
    this.retiring ??= (async () => {
      let rows: { user_id: string; token_enc: string; key_version: number }[]
      try { rows = this.db.query('SELECT user_id, token_enc, key_version FROM slack_user_tokens LIMIT 1000').all() as typeof rows } catch { return }
      for (const r of rows) {
        if (this.closed) return
        let token: string
        // a token that does not open now (its key missing or unreadable at this start) is kept, still sealed, and tried
        // again at the next start: deleting it would leave it working at Slack with no way to revoke it
        try { token = this.box.open<{ token: string }>(`slack:user-token:${r.user_id}`, r.token_enc, r.key_version).token } catch {
          this.log.warn('slack user token does not open; kept sealed and tried again at the next start')
          continue
        }
        try { await this.api.call('auth.revoke', token) } catch (e) {
          const code = e instanceof SlackApiError ? e.code : 'unknown'
          if (['unreachable', 'ratelimited', 'unknown', 'internal_error', 'fatal_error', 'service_unavailable', 'request_timeout'].includes(code) || (e instanceof SlackApiError && e.status >= 500)) {
            this.log.info('slack user token not revoked yet; tried again at the next start', { reason: code })
            continue
          }
        }
        this.db.query('DELETE FROM slack_user_tokens WHERE user_id = ? AND token_enc = ?').run(r.user_id, r.token_enc)
        audit(this.db, { actor: null, action: 'slack.read_ended', target: r.user_id, detail: { reason: 'bot_only_reading' } })
      }
    })().catch((e) => this.log.warn('slack user tokens retire failed', { err: String(e) }))
    return this.retiring
  }

  /** "Sign in with Slack" can be offered: turned on, the app's client id and secret saved, an https address; the
   * official app: turned on (the hosting service's redirect URL is its own) */
  private signInReady(cfg = this.config()): boolean {
    if (cfg?.mode === 'official') return this.available(cfg) && !!this.broker
    return this.available(cfg) && !!cfg!.client_id && !!this.tokens(cfg)?.clientSecret && !!this.redirectUri(cfg!.link_origin)
  }

  unlink(userId: string): MySlack {
    const l = this.db.query('SELECT * FROM slack_links WHERE user_id = ?').get(userId) as LinkRow | null
    if (l) {
      this.db.transaction(() => {
        this.db.query('DELETE FROM slack_links WHERE user_id = ?').run(userId)
        this.db.query('DELETE FROM slack_threads WHERE user_id = ?').run(userId)
      })()
      audit(this.db, { actor: userId, action: 'slack.unlinked', target: userId, detail: { reason: 'self', slackUser: l.slack_user_id } })
    }
    return this.mine(userId)
  }

  private sweep() {
    const now = this.now()
    this.expireHeld()
    this.db.query('DELETE FROM slack_link_tokens WHERE expires_at < ?').run(iso(now - 86_400_000))
    this.db.query('DELETE FROM slack_events WHERE seen_at < ?').run(iso(now - 86_400_000))
    this.db.query("DELETE FROM slack_requests WHERE state != 'waiting' AND created_at < ?").run(iso(now - KEEP_MS))
    // notice DMs done with (sent, skipped, failed, or merged into the one DM of their unread run), as long as the
    // requests: a reply in an older DM's thread is no longer taken (noticeOfThread finds nothing)
    this.db.query("DELETE FROM slack_notice_dms WHERE state IN ('sent', 'skipped', 'failed', 'merged') AND created_at < ?").run(iso(now - KEEP_MS))
    this.db.query('DELETE FROM slack_signin_flows WHERE expires_at < ?').run(iso(now - 86_400_000))
    this.db.query('DELETE FROM slack_install_flows WHERE expires_at < ?').run(iso(now - 86_400_000))
  }

  private tokenRow(token: string) {
    const r = this.db.query('SELECT * FROM slack_link_tokens WHERE token_hash = ?').get(sha(token)) as
      { token_hash: string; team_id: string; enterprise_id: string; slack_user_id: string; slack_name: string | null; slack_real_name: string | null; slack_handle: string | null; channel_id: string | null; thread_ts: string | null; expires_at: string; used_at: string | null } | null
    const cfg = this.config()
    // unknown, used, past its time, or of another workspace than the one connected now: the same "not found"
    if (!r || r.used_at || r.expires_at <= iso(this.now()) || !this.available(cfg) || r.team_id !== cfg!.team_id) throw new SlackError('link_expired', 'not_found')
    return { r, cfg: cfg! }
  }

  /** an account that is there (active, not deleted), whatever its password state */
  private account(userId: string) {
    return this.db.query("SELECT id FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(userId) as { id: string } | null
  }

  /** an account that may use the app now (no password change pending) and may use Slack: never a guest (an outside
   * person of one group chat and one project never uses the team's Slack connection; docs/DECISIONS.md "Guests never
   * use Slack"), so every link page, Sign in with Slack, a turn and a delivery refuse a guest through this one check */
  person(userId: string) {
    return this.db.query("SELECT id, name, username, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL AND must_change_password = 0 AND guest = 0").get(userId) as { id: string; name: string; username: string; role: string } | null
  }

  /** a guest account (any state): never linked, never answered from Slack */
  private guest(userId: string): boolean {
    return !!this.db.query('SELECT 1 FROM users WHERE id = ? AND guest = 1').get(userId)
  }

  /** The Slack account as Slack says it now (users.info): of this workspace, a person (no bot, not deactivated), and its
   * e-mail (scope users:read.email; null when Slack has none or hides it). null: Slack did not answer. */
  private async slackMember(bot: string, slackUserId: string, cfg: ConfigRow): Promise<SlackPerson | null> {
    try {
      const info = await this.api.call('users.info', bot, { user: slackUserId })
      return memberOf(info.user, cfg)
    } catch (e) { this.log.info('slack user unavailable', { reason: e instanceof SlackApiError ? e.code : 'unknown' }); return null }
  }

  /** Whether the Slack account may be linked to this person: of this workspace, and its e-mail is the person's own (the
   * proof that the one who confirms owns the Slack account; docs/DECISIONS.md "Slack 커넥터"). */
  private emailProof(slack: SlackPerson | null, userId: string): 'match' | 'mismatch' | 'missing' | 'shared' | 'outsider' | 'recent' | 'unavailable' {
    if (!slack) return 'unavailable'
    if (!slack.ours) return 'outsider'
    const mine = normEmail((this.db.query('SELECT email FROM users WHERE id = ?').get(userId) as { email: string | null } | null)?.email)
    if (!slack.email || !mine) return 'missing'
    if (slack.email !== mine) return 'mismatch'
    if (this.emailSetByOther(userId)) return 'recent'
    // an address another active account also gives: it proves nobody in particular. A guest's is left out (the owner,
    // 2026-11-16, docs/DECISIONS.md "A guest can't take an e-mail used in the team"): a guest is never linked, and an
    // address a guest gave first must not block the member it belongs to
    const others = this.db.query("SELECT email FROM users WHERE id != ? AND status = 'active' AND deleted_at IS NULL AND email IS NOT NULL AND guest = 0").all(userId) as { email: string }[]
    return others.some((o) => normEmail(o.email) === mine) ? 'shared' : 'match'
  }

  /** The account's e-mail was last set by someone else (an admin's create or change, audited) less than 7 days ago: an
   * admin could have given a member a colleague's Slack e-mail, so it proves nothing yet. The person's own change
   * (Settings › Profile) has no audit entry; a change of theirs after the admin's makes it theirs again. */
  private emailSetByOther(userId: string): boolean {
    const last = (this.db.query('SELECT changed_at FROM slack_email_changes WHERE user_id = ?').get(userId) as { changed_at: string } | null)?.changed_at
    if (!last || Date.parse(last) < this.now() - EMAIL_TRUST_MS) return false
    // the admin's audit entry is written in the same transaction as the change (within this margin of its time)
    const from = iso(Math.max(Date.parse(last) - 1000, this.now() - EMAIL_TRUST_MS))
    return !!this.db.query(`SELECT 1 FROM audit_log WHERE target = ? AND at >= ? AND actor_id IS NOT NULL AND actor_id != ?
      AND (action = 'user.create' OR (action = 'user.update' AND json_type(detail, '$.email') IS NOT NULL)) LIMIT 1`).get(userId, from, userId)
  }

  async preview(userId: string, token: string): Promise<SlackLinkPreview> {
    const { r, cfg } = this.tokenRow(token)
    const me = this.person(userId)
    if (!me) throw new SlackError('link_expired', 'not_found')
    const mine = this.db.query('SELECT * FROM slack_links WHERE user_id = ?').get(userId) as LinkRow | null
    const tk = this.tokens(cfg)
    const proof = tk ? this.emailProof(await this.slackMember(tk.bot, r.slack_user_id, cfg), userId) : 'unavailable'
    return {
      workspace: cfg.team_name ?? cfg.team_id!, slack: { userId: r.slack_user_id, name: r.slack_name, realName: r.slack_real_name, handle: r.slack_handle }, me: { name: me.name, username: me.username },
      expiresAt: r.expires_at, linkedElsewhere: !!mine && !(mine.team_id === r.team_id && mine.slack_user_id === r.slack_user_id),
      emailCheck: proof === 'match' ? 'match' : proof === 'unavailable' ? 'unavailable' : proof === 'recent' ? 'recent' : proof === 'mismatch' || proof === 'shared' || proof === 'outsider' ? 'mismatch' : 'missing',
      email: (this.db.query('SELECT email FROM users WHERE id = ?').get(userId) as { email: string | null } | null)?.email ?? null,
      signIn: this.signInReady(cfg),
    }
  }

  async confirm(userId: string, token: string): Promise<MySlack> {
    const { r, cfg } = this.tokenRow(token)
    const me = this.person(userId)
    if (!me) throw new SlackError('link_expired', 'not_found')
    const tk = this.tokens(cfg)
    if (!tk) throw new SlackError('unreachable', 'unavailable')
    // already linked to another Slack account: said first (checked again below, where it counts)
    const before = this.db.query('SELECT * FROM slack_links WHERE user_id = ?').get(userId) as LinkRow | null
    if (before && !(before.team_id === r.team_id && before.slack_user_id === r.slack_user_id)) throw new SlackError('linked_elsewhere', 'conflict')
    // the proof: Slack's own e-mail of the Slack account this link was sent to is the confirming person's e-mail
    const proof = this.emailProof(await this.slackMember(tk.bot, r.slack_user_id, cfg), userId)
    if (proof === 'unavailable') throw new SlackError('unreachable', 'unavailable')
    if (proof !== 'match') {
      audit(this.db, { actor: userId, action: 'slack.link_refused', target: userId, detail: { slackUser: r.slack_user_id, reason: `email_${proof}` } })
      throw new SlackError(proof === 'missing' ? 'email_missing' : proof === 'recent' ? 'email_recent' : 'email_mismatch', 'conflict')
    }
    const now = iso(this.now())
    let made = false
    this.db.transaction(() => {
      const same = this.bindable(userId, r.team_id, r.slack_user_id)
      // used once: a second confirm of the same link (another tab, another person) finds it gone
      if (!this.db.query('UPDATE slack_link_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL AND expires_at > ?').run(now, r.token_hash, now).changes) throw new SlackError('link_expired', 'not_found')
      if (!same) { this.bind(userId, r.team_id, r.slack_user_id, r.slack_name, now); made = true }
    })()
    if (made) {
      audit(this.db, { actor: userId, action: 'slack.linked', target: userId, detail: { slackUser: r.slack_user_id, team: r.team_id } })
      // tell the Slack account, where it asked (only it sees this), which account it now asks as
      if (r.channel_id) {
        const locale = this.localeOf(userId)
        void this.api.call('chat.postEphemeral', tk.bot, { channel: r.channel_id, user: r.slack_user_id, ...(r.thread_ts ? { thread_ts: r.thread_ts } : {}), text: say('linked', locale, { name: plain(`${me.name} (@${me.username})`) }) }).catch(() => {})
      }
    }
    return this.mine(userId)
  }

  /** One message in the app's DM with a Slack person (conversations.open, scope im:write). Best effort. */
  private async dm(bot: string, slackUserId: string, text: string) {
    try {
      const im = await this.api.call('conversations.open', bot, { users: slackUserId })
      const channel = (im.channel as { id?: unknown } | undefined)?.id
      if (typeof channel === 'string' && ID.test(channel)) await this.api.call('chat.postMessage', bot, { channel, text })
    } catch (e) { this.log.warn('slack message could not be sent', { reason: e instanceof SlackApiError ? e.code : 'unknown' }) }
  }

  // ---------------------------------------------------------------- Sign in with Slack (the person proves the Slack account)
  /** The address Slack sends the browser back to (registered in the app as its redirect URL): https only (Slack's rule). */
  redirectUri(origin: string | null): string | null {
    if (!origin) return null
    try { const u = new URL(origin); return u.protocol === 'https:' && !u.username && !u.password ? `${u.origin}${SLACK_CALLBACK_PATH}` : null } catch { return null }
  }

  /** One check for every way a link is made (the one-time link, Sign in with Slack): this person is not linked to another
   * Slack account, and this Slack user of the workspace not to another person. true: already this very link. Inside the
   * caller's transaction. */
  private bindable(userId: string, team: string, slackUser: string): boolean {
    // a guest is never linked (the same "not found" as a gone link: nothing says a guest account is there)
    if (this.guest(userId)) throw new SlackError('link_expired', 'not_found')
    const mine = this.db.query('SELECT * FROM slack_links WHERE user_id = ?').get(userId) as LinkRow | null
    const same = !!mine && mine.team_id === team && mine.slack_user_id === slackUser
    if (mine && !same) throw new SlackError('linked_elsewhere', 'conflict')
    const owner = this.ownerOf(team, slackUser)
    if (owner && owner.user_id !== userId) throw new SlackError('slack_taken', 'conflict')
    return same
  }

  /** The link itself: the workspace's enterprise id as auth.test gave it (events carry the same), the person's open
   * one-time links used up. Inside the caller's transaction. */
  private bind(userId: string, team: string, slackUser: string, name: string | null, now: string) {
    this.db.query('UPDATE slack_link_tokens SET used_at = ? WHERE team_id = ? AND slack_user_id = ? AND used_at IS NULL').run(now, team, slackUser)
    this.db.query('INSERT INTO slack_links (id, user_id, team_id, enterprise_id, slack_user_id, slack_name, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(newId(), userId, team, this.config()?.enterprise_id ?? '', slackUser, name, now)
  }

  /** Start "Sign in with Slack" for the signed-in person (docs.slack.dev "Sign in with Slack"): state and nonce random,
   * stored hashed, bound to this person, 10 minutes. The person's browser goes to Slack: in the desktop app the system
   * browser, in the phone app an in-app browser, so it may come back without the app's session (then the person signs
   * in there and it goes on). `client`: where it started, for the page at the end. */
  async startSignIn(userId: string, sessionId: string, client: string = 'web'): Promise<{ authorizationUrl: string }> {
    const cfg = this.config(), creds = this.tokens(cfg)
    if (cfg?.mode === 'official') return this.startBrokerSignIn(userId, sessionId, client, cfg)
    if (!cfg || !this.available(cfg) || !cfg.client_id || !creds?.clientSecret) throw new SlackError('signin_off', 'conflict')
    const redirect = this.redirectUri(cfg.link_origin)
    if (!redirect) throw new SlackError('https_needed', 'conflict')
    if (!this.person(userId)) throw new SlackError('signin_off', 'conflict')
    const now = this.now()
    const recent = (this.db.query('SELECT count(*) n FROM slack_signin_flows WHERE user_id = ? AND created_at > ?').get(userId, iso(now - 3600_000)) as { n: number }).n
    if (recent >= 20) throw new SlackError('ratelimited', 'rate_limited')
    const state = crypto.randomBytes(32).toString('base64url'), nonce = crypto.randomBytes(32).toString('base64url')
    const replaced = this.heldRows('signin', 'user_id = ?', [userId])
    // the app's key its session said at this start, sealed now (google-drive/app-return.ts appReturnKey; holdFor)
    const flowId = newId(), appKey = appReturnKey(sessionId)
    let keyed: { enc: string; keyVersion: number } | null = null
    if (appKey) { try { keyed = this.box.seal(`slack:signin-flow:${flowId}`, { appKey }) } catch { throw new SlackError('key_unsafe', 'unavailable') } }
    this.db.transaction(() => {
      // only the newest flow of this person works
      this.db.query("UPDATE slack_signin_flows SET state = 'failed', reason = 'superseded' WHERE user_id = ? AND state = 'pending'").run(userId)
      this.db.query("INSERT INTO slack_signin_flows (id, user_id, session_id, state_hash, nonce_hash, redirect_uri, client, state, created_at, expires_at, verifier_enc, verifier_key_version) VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?, ?)")
        .run(flowId, userId, sessionId, sha(state), sha(nonce), redirect, client === 'desktop' || client === 'mobile' ? client : 'web', iso(now), iso(now + LINK_TTL_MS), keyed?.enc ?? null, keyed?.keyVersion ?? null)
    })()
    this.unhold('signin', replaced)
    const u = new URL(SLACK_AUTHORIZE)
    // `team`: this workspace (an app that is not distributed signs in to its own workspace only)
    for (const [k, v] of Object.entries({ response_type: 'code', scope: 'openid profile', client_id: cfg.client_id, state, nonce, redirect_uri: redirect, team: cfg.team_id! })) u.searchParams.set(k, v)
    return { authorizationUrl: u.href }
  }

  /** Slack sent the browser back. A browser signed in as the person who started it finishes it (any of their
   * sessions); another person's session refuses and ends it. A browser with no session: a flow of a live desktop
   * session is held for the app on that computer (holdFor, claim; docs/decisions/20261122-slack-desktop-handoff.md);
   * any other is sent to sign in first, and the flow waits (`signin_needed`). `client`: where the flow started. */
  async finishSignIn(input: { state?: string; code?: string; handoff?: string; error?: string }, browser: { userId: string } | null): Promise<SlackReturn> {
    if (!input.state || !STATE.test(input.state)) return { result: 'signin_expired', client: 'web' }
    this.expireHeld()
    const f = this.db.query('SELECT * FROM slack_signin_flows WHERE state_hash = ?').get(sha(input.state)) as SigninFlowRow | null
    // cancelled in the app (cancelFlows): nothing is linked, and the window says so
    if (f?.state === 'failed' && f.reason === CANCELLED_HERE) return { result: 'signin_cancelled_here', client: f.client }
    // already finished (the page opened again after the app claimed it): how it ended, while the link is still there
    if (f?.state === 'done' && this.linkOf(f.user_id)) return { result: 'linked', client: f.client }
    // the same return opened again while its code waits for the app: never a second code, nothing finished here,
    // whoever brings the state (the starter has it too: it is in the address the app was given)
    if (f?.state === 'pending' && f.reason !== null && f.expires_at > iso(this.now())) return { result: 'handed', client: f.client }
    if (!f || f.state !== 'pending' || f.reason !== null || f.expires_at <= iso(this.now())) return { result: 'signin_expired', client: f?.client ?? 'web' }
    const out = (result: string) => ({ result, client: f.client })
    const end = (reason: string) => { this.db.query("UPDATE slack_signin_flows SET state = 'failed', reason = ? WHERE id = ? AND state = 'pending' AND reason IS NULL").run(reason, f.id); return out(reason) }
    if (input.error) return end('signin_cancelled')
    // through the hosting service: its one-time handoff instead of Slack's code
    const back = f.via === 'broker' ? input.handoff : input.code
    if (!back || !(f.via === 'broker' ? HANDOFF : CODE).test(back)) return end('signin_failed')
    const value = f.via === 'broker' ? { handoff: back } : { code: back }
    // no session in this browser: a flow of a live desktop session is held for the app on this computer (holdFor);
    // any other (the phone app's in-app browser, the web on another address) signs in here first, then this same
    // address again; the flow waits
    if (!browser) return this.holdFor('signin', f, value) ?? out('signin_needed')
    // signed in as somebody else: never that person's link
    if (browser.userId !== f.user_id) return end('signin_other_user')
    if (!this.db.query("UPDATE slack_signin_flows SET state = 'failed', reason = 'used' WHERE id = ? AND state = 'pending' AND reason IS NULL").run(f.id).changes) return out('signin_expired')
    return this.signedIn(f, value)
  }

  /** The rest of a sign-in once its flow was taken (used once): by the person's browser, or by the desktop app's claim.
   * The own app: the code is exchanged by the server (openid.connect.token, with the client secret) and the id_token's
   * claims checked (issuer, audience, time, nonce); the Slack user it names is the one who signed in to Slack, so it is
   * linked. The official app: finishBrokerSignIn. */
  private async signedIn(f: SigninFlowRow, value: { code?: string; handoff?: string }): Promise<SlackReturn> {
    const out = (result: string) => ({ result, client: f.client })
    if (f.via === 'broker') return this.finishBrokerSignIn(f, value.handoff!, out)
    const fail = (reason: string) => { this.db.query('UPDATE slack_signin_flows SET reason = ? WHERE id = ?').run(reason, f.id); return out(reason) }
    const cfg = this.config(), creds = this.tokens(cfg)
    const me = this.person(f.user_id)
    if (!cfg || !this.available(cfg) || !cfg.client_id || !creds?.clientSecret || !me) return fail('signin_off')
    let r: Record<string, unknown>
    try { r = await this.api.call('openid.connect.token', '', { client_id: cfg.client_id, client_secret: creds.clientSecret, code: value.code!, grant_type: 'authorization_code', redirect_uri: f.redirect_uri }, { noAuth: true }) }
    catch (e) { this.log.warn('slack sign-in exchange failed', { reason: e instanceof SlackApiError ? e.code : 'unknown' }); return fail('signin_failed') }
    // the person's Slack user token is never kept: revoked whatever the id_token turns out to be
    const userToken = typeof r.access_token === 'string' ? r.access_token : null
    let claims: Record<string, unknown>
    try { claims = idTokenClaims(r.id_token) } catch { return fail('signin_failed') }
    finally { if (userToken) void this.api.call('auth.revoke', userToken).catch(() => {}) }
    const nowS = this.now() / 1000
    if (claims.iss !== 'https://slack.com' || claims.aud !== cfg.client_id || typeof claims.exp !== 'number' || claims.exp < nowS - 60 || typeof claims.nonce !== 'string' || sha(claims.nonce) !== f.nonce_hash) return fail('signin_failed')
    const slackUser = claims['https://slack.com/user_id']
    if (typeof slackUser !== 'string' || !ID.test(slackUser) || claims['https://slack.com/team_id'] !== cfg.team_id) return fail('outsider')
    return this.linkSignedIn(f, cfg, creds.bot, me, slackUser, fail, out)
  }

  /** The end of every "Sign in with Slack": the Slack user who signed in is linked to the person who started it. */
  private async linkSignedIn(f: SigninFlowRow, cfg: ConfigRow, bot: string, me: { name: string; username: string }, slackUser: string, fail: (r: string) => { result: string; client: string }, out: (r: string) => { result: string; client: string }) {
    const team = cfg.team_id!
    // Slack says now who this is: a person of this workspace (no bot, not deactivated), as for every link
    const m = await this.slackMember(bot, slackUser, cfg)
    if (!m) return fail('signin_failed')
    if (!m.ours) return fail('outsider')
    const now = iso(this.now())
    let made = false
    try {
      this.db.transaction(() => {
        if (!this.bindable(f.user_id, team, slackUser)) { this.bind(f.user_id, team, slackUser, m.name ?? m.realName ?? m.handle, now); made = true }
        this.db.query("UPDATE slack_signin_flows SET state = 'done', reason = NULL WHERE id = ?").run(f.id)
      })()
    } catch (e) { if (e instanceof SlackError) return fail(e.reason); throw e }
    // already this very link (signed in again): nothing new to record or say
    if (made) {
      audit(this.db, { actor: f.user_id, action: 'slack.linked', target: f.user_id, detail: { slackUser, team, via: 'slack_signin' } })
      // the Slack account is told which account it now asks as, and how to undo it
      await this.dm(bot, slackUser, say('mapped', this.localeOf(f.user_id), { name: plain(`${me.name} (@${me.username})`) }))
    }
    return out('linked')
  }

  /** "Sign in with Slack" with the official app: the hosting service's redirect URL is the one Slack knows, so it
   * exchanges the code (and checks Slack's id_token, and revokes the person's token) and sends the browser back here
   * with a one-time handoff that only this flow's verifier redeems. The same binding to the person as the own app's. */
  private async startBrokerSignIn(userId: string, sessionId: string, client: string, cfg: ConfigRow): Promise<{ authorizationUrl: string }> {
    if (!this.available(cfg) || !this.broker || !this.person(userId)) throw new SlackError('signin_off', 'conflict')
    const now = this.now()
    const recent = (this.db.query('SELECT count(*) n FROM slack_signin_flows WHERE user_id = ? AND created_at > ?').get(userId, iso(now - 3600_000)) as { n: number }).n
    if (recent >= 20) throw new SlackError('ratelimited', 'rate_limited')
    const id = newId(), state = crypto.randomBytes(32).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url')
    let sealed: { enc: string; keyVersion: number }
    const appKey = appReturnKey(sessionId)
    try { sealed = this.box.seal(`slack:signin-flow:${id}`, { verifier, ...(appKey ? { appKey } : {}) }) } catch { throw new SlackError('key_unsafe', 'unavailable') }
    const replaced = this.heldRows('signin', 'user_id = ?', [userId])
    this.db.transaction(() => {
      this.db.query("UPDATE slack_signin_flows SET state = 'failed', reason = 'superseded' WHERE user_id = ? AND state = 'pending'").run(userId)
      this.db.query(`INSERT INTO slack_signin_flows (id, user_id, session_id, state_hash, nonce_hash, redirect_uri, client, state, created_at, expires_at, via, verifier_enc, verifier_key_version)
        VALUES (?, ?, ?, ?, '', ?, ?, 'pending', ?, ?, 'broker', ?, ?)`)
        .run(id, userId, sessionId, sha(state), `${cfg.link_origin ?? ''}${SLACK_CALLBACK_PATH}`, client === 'desktop' || client === 'mobile' ? client : 'web', iso(now), iso(now + LINK_TTL_MS), sealed.enc, sealed.keyVersion)
    })()
    this.unhold('signin', replaced)
    try { return { authorizationUrl: await this.broker.startSignIn(state, challengeOf(verifier)) } } catch (e) {
      this.db.query("UPDATE slack_signin_flows SET state = 'failed', reason = 'broker' WHERE id = ?").run(id)
      throw brokerRefusal(e)
    }
  }

  private async finishBrokerSignIn(f: SigninFlowRow, handoff: string, out: (r: string) => { result: string; client: string }) {
    const fail = (reason: string) => { this.db.query('UPDATE slack_signin_flows SET reason = ? WHERE id = ?').run(reason, f.id); return out(reason) }
    const cfg = this.config(), creds = this.tokens(cfg), me = this.person(f.user_id)
    if (!cfg || cfg.mode !== 'official' || !this.available(cfg) || !creds || !this.broker || !me) return fail('signin_off')
    let verifier: string
    try { verifier = this.box.open<{ verifier: string }>(`slack:signin-flow:${f.id}`, f.verifier_enc, f.verifier_key_version ?? 0).verifier } catch { return fail('signin_failed') }
    let who: { slackUserId: string; slackTeamId: string }
    try { who = await this.broker.redeemSignIn(handoff, verifier) } catch (e) {
      const code = e instanceof SlackBrokerError ? e.code : 'unreachable'
      this.log.warn('slack sign-in through the hosting service failed', { reason: code })
      return fail(code === 'outsider' ? 'outsider' : code === 'invalid_handoff' ? 'signin_expired' : 'signin_failed')
    }
    // the hosting service checked Slack's answer; the workspace is checked here again
    if (who.slackTeamId !== cfg.team_id) return fail('outsider')
    return this.linkSignedIn(f, cfg, creds.bot, me, who.slackUserId, fail, out)
  }

  // ------------------------------------------------- the desktop hand-off (google-drive/app-return.ts's pattern, #279)
  /** A return in a browser with no session, for a flow a live DESKTOP session started: held for the app on this
   * computer. Slack's code (or the hosting service's handoff) is sealed in the flow with its verifier, NOT exchanged
   * yet (both live 10 minutes, longer than the claim's 5), with the sha256 of a one-time code (32 random bytes) that
   * the page hands only to the desktop app, in its link's fragment. Once only (reason NULL -> HELD, atomic). null: not a
   * desktop flow, or its session or person is gone (the caller sends the browser to sign in, as before). */
  private holdFor(kind: 'signin' | 'install', f: SigninFlowRow | InstallFlowRow, value: { code?: string; handoff?: string }): SlackReturn | null {
    if (f.client !== 'desktop' || !this.liveSession(f.user_id, f.session_id)) return null
    const table = kind === 'signin' ? 'slack_signin_flows' : 'slack_install_flows'
    const keyCol = kind === 'signin' ? 'verifier_key_version' : 'key_version'
    const aad = `slack:${kind}-flow:${f.id}`
    let kept: Record<string, unknown> = {}
    if (f.verifier_enc) { try { kept = this.box.open<Record<string, unknown>>(aad, f.verifier_enc, (kind === 'signin' ? (f as SigninFlowRow).verifier_key_version : (f as InstallFlowRow).key_version) ?? 0) } catch { return null } }
    const code = newToken(), until = Math.min(this.now() + CLAIM_MS, Date.parse(f.expires_at))
    let sealed: { enc: string; keyVersion: number }
    try { sealed = this.box.seal(aad, { ...kept, held: { ...value, claim: tokenHash(code), until, key: typeof kept.appKey === 'string' ? kept.appKey : null } satisfies Held }) } catch { return null }
    if (!this.db.query(`UPDATE ${table} SET verifier_enc = ?, ${keyCol} = ?, reason = ?, expires_at = ? WHERE id = ? AND state = 'pending' AND reason IS NULL`).run(sealed.enc, sealed.keyVersion, HELD, iso(until), f.id).changes) return { result: 'handed', client: f.client }
    const who = this.db.query('SELECT name, username FROM users WHERE id = ?').get(f.user_id) as { name: string; username: string } | null
    return { result: 'held', client: f.client, held: { code, who: who ?? { name: '', username: '' }, name: 'Slack', returnPort: appReturnPort(f.session_id) } }
  }

  /** the session that started a flow is still there, of an active person */
  private liveSession(userId: string, sessionId: string): boolean {
    return !!this.db.query("SELECT 1 FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.id = ? AND s.user_id = ? AND s.expires_at > ? AND u.status = 'active' AND u.deleted_at IS NULL").get(sessionId, userId, iso(this.now()))
  }

  /** The desktop app brings the one-time code of a Slack sign-in or "Add to Slack" held for it (routes/drive.ts: the one
   * claim address tries Drive, the Google apps, connections, then this). Only a held flow of THIS person and session;
   * the code is used up at once (atomic), then the same finish as a return in their browser (the role of "Add to
   * Slack" checked again). A code this does not know: null. A late one ends its flow. */
  async claim(userId: string, sessionId: string, code: string, proof?: string | null): Promise<SlackClaimed | null> {
    this.expireHeld()
    for (const kind of ['signin', 'install'] as const) {
      const table = kind === 'signin' ? 'slack_signin_flows' : 'slack_install_flows'
      const rows = this.db.query(`SELECT * FROM ${table} WHERE user_id = ? AND session_id = ? AND state = 'pending' AND reason = ? AND verifier_enc IS NOT NULL`).all(userId, sessionId, HELD) as (SigninFlowRow & InstallFlowRow)[]
      for (const f of rows) {
        let sealed: { held?: Held }
        try { sealed = this.box.open<{ held?: Held }>(`slack:${kind}-flow:${f.id}`, f.verifier_enc, (kind === 'signin' ? f.verifier_key_version : f.key_version) ?? 0) } catch { continue }
        const held = sealed.held
        // held with the app's key: the app's own proof too (google-drive/app-return.ts heldProofOk)
        if (!held || !tokenMatches(code, held.claim) || !heldProofOk(held.key, proof)) continue
        // single use: only the first claim takes it, whatever happens next
        if (!this.db.query(`UPDATE ${table} SET state = 'failed', reason = 'used' WHERE id = ? AND state = 'pending' AND reason = ?`).run(f.id, HELD).changes) return null
        const fail = (reason: string) => { this.db.query(`UPDATE ${table} SET reason = ? WHERE id = ?`).run(reason, f.id) }
        if (this.now() > held.until) fail(kind === 'signin' ? 'signin_expired' : 'install_expired')
        else if (!this.liveSession(userId, sessionId)) fail(kind === 'signin' ? 'signin_failed' : 'install_failed')
        else {
          try { if (kind === 'signin') await this.signedIn(f, held); else await this.installed(f, held.handoff ?? '') }
          catch (e) { this.log.warn('slack claim failed', { err: e instanceof Error ? e.name : 'unknown' }); fail(kind === 'signin' ? 'signin_failed' : 'install_failed') }
        }
        // claimed (done or not): Slack's code or the handoff is no longer kept
        this.unhold(kind, [f])
        const now = this.db.query(`SELECT state, reason, expires_at FROM ${table} WHERE id = ?`).get(f.id) as { state: string; reason: string | null; expires_at: string }
        return { flowId: f.id, state: now.state === 'done' ? 'completed' : 'failed', expiresAt: now.expires_at, reason: now.state === 'done' ? null : now.reason }
      }
    }
    return null
  }

  /** The rows of a table held for the app that match `where` (to scrub after they stop waiting) */
  private heldRows(kind: 'signin' | 'install', where: string, args: (string | number)[]): (SigninFlowRow & InstallFlowRow)[] {
    const table = kind === 'signin' ? 'slack_signin_flows' : 'slack_install_flows'
    return this.db.query(`SELECT * FROM ${table} WHERE state = 'pending' AND reason = '${HELD}' AND verifier_enc IS NOT NULL AND ${where}`).all(...args) as (SigninFlowRow & InstallFlowRow)[]
  }

  /** Flows that no longer wait for the app (claimed, cancelled, replaced, run out): the sealed value keeps only the
   * verifier (the hosting service's flows; "Add to Slack" always has one, its column is NOT NULL); an own-app sign-in
   * had none and keeps nothing. Slack's code or the handoff and the claim's hash are gone, as connections drop
   * secret_enc. */
  private unhold(kind: 'signin' | 'install', rows: (SigninFlowRow | InstallFlowRow)[]) {
    const table = kind === 'signin' ? 'slack_signin_flows' : 'slack_install_flows'
    const keyCol = kind === 'signin' ? 'verifier_key_version' : 'key_version'
    for (const f of rows) {
      if (!f.verifier_enc) continue
      const aad = `slack:${kind}-flow:${f.id}`
      let blob: { held?: Held; verifier?: string }
      try { blob = this.box.open<{ held?: Held; verifier?: string }>(aad, f.verifier_enc, (kind === 'signin' ? (f as SigninFlowRow).verifier_key_version : (f as InstallFlowRow).key_version) ?? 0) } catch { continue }
      if (!blob.held) continue
      if (!blob.verifier) {
        if (kind === 'signin') this.db.query('UPDATE slack_signin_flows SET verifier_enc = NULL, verifier_key_version = NULL WHERE id = ?').run(f.id)
        continue
      }
      let sealed: { enc: string; keyVersion: number }
      try { sealed = this.box.seal(aad, { verifier: blob.verifier }) } catch { continue }
      this.db.query(`UPDATE ${table} SET verifier_enc = ?, ${keyCol} = ? WHERE id = ?`).run(sealed.enc, sealed.keyVersion, f.id)
    }
  }

  /** Held flows whose 5 minutes ran out: ended, and their sealed code or handoff dropped (unhold) */
  private expireHeld() {
    const now = iso(this.now())
    for (const kind of ['signin', 'install'] as const) {
      const rows = this.heldRows(kind, 'expires_at <= ?', [now])
      if (!rows.length) continue
      const table = kind === 'signin' ? 'slack_signin_flows' : 'slack_install_flows'
      for (const f of rows) this.db.query(`UPDATE ${table} SET state = 'failed', reason = ? WHERE id = ? AND state = 'pending' AND reason = ?`).run(kind === 'signin' ? 'signin_expired' : 'install_expired', f.id, HELD)
      this.unhold(kind, rows)
    }
  }

  cancel(userId: string, token: string) {
    const { r } = this.tokenRow(token)
    if (!this.person(userId)) throw new SlackError('link_expired', 'not_found')
    this.db.query('UPDATE slack_link_tokens SET used_at = ? WHERE token_hash = ? AND used_at IS NULL').run(iso(this.now()), r.token_hash)
  }

  // ---------------------------------------------------------------- the official app (the hosting service, broker.ts)
  /** Ask the hosting service whether it serves this server (signed `status`). Until it says yes, "Add to Slack" is not
   * offered; its answer also names this server's install, so an install it forgot (or a token lost here) shows. */
  async checkBroker(): Promise<boolean> {
    if (!this.broker) return false
    this.brokerCheckedAt = this.now()
    const seq = ++this.brokerSeq
    // an answer from before an install finished here says nothing about it
    const installedBefore = this.config()?.install_id ?? null
    let answer: { appId: string; install: SlackBrokerInstallInfo | null } | null = null, reason = ''
    try { answer = await this.broker.status() } catch (e) { reason = e instanceof SlackBrokerError ? e.code : 'unreachable' }
    if (seq !== this.brokerSeq || this.closed) return !!answer
    if (!!answer !== this.brokerOk) this.log.info(answer ? 'Slack through the hosting service is available' : 'Slack through the hosting service is not available', { reason })
    this.brokerOk = !!answer
    this.brokerAppId = answer?.appId ?? null
    if (answer && (this.config()?.install_id ?? null) === installedBefore) this.noteInstall(answer.install)
    return !!answer
  }

  /** May add the official app now: the team's owner or an admin, active, not waiting to change their password */
  private mayInstall(userId: string): boolean {
    return !!this.db.query("SELECT 1 FROM users WHERE id = ? AND role IN ('owner', 'admin') AND status = 'active' AND deleted_at IS NULL AND must_change_password = 0").get(userId)
  }

  /** The owner or an admin pressed "Add to Slack" (Slack's admin page): a flow bound to them (state hashed, its PKCE verifier
   * sealed, 10 minutes, used once, the newest only), and Slack's own install page from the hosting service. `origin`:
   * the team's address the page is open at (where links in Slack will open). */
  async startInstall(userId: string, sessionId: string, client: string, origin: string): Promise<{ authorizationUrl: string }> {
    if (!this.broker) throw new SlackError('official_off', 'conflict')
    const cfg = this.config()
    if (cfg?.mode !== 'official' && cfg?.secret_enc) throw new SlackError('own_app_saved', 'conflict')
    if (!this.brokerOk) await this.checkBroker()
    if (!this.brokerOk) throw new SlackError('official_off', 'conflict')
    const now = this.now()
    const recent = (this.db.query('SELECT count(*) n FROM slack_install_flows WHERE user_id = ? AND created_at > ?').get(userId, iso(now - 3600_000)) as { n: number }).n
    if (recent >= 20) throw new SlackError('ratelimited', 'rate_limited')
    const id = newId(), state = crypto.randomBytes(32).toString('base64url'), verifier = crypto.randomBytes(48).toString('base64url')
    let sealed: { enc: string; keyVersion: number }
    const appKey = appReturnKey(sessionId)
    try { sealed = this.box.seal(`slack:install-flow:${id}`, { verifier, ...(appKey ? { appKey } : {}) }) } catch { throw new SlackError('key_unsafe', 'unavailable') }
    const replaced = this.heldRows('install', '1 = 1', [])
    this.db.transaction(() => {
      this.db.query("UPDATE slack_install_flows SET state = 'failed', reason = 'superseded' WHERE state = 'pending'").run()
      this.db.query("INSERT INTO slack_install_flows (id, user_id, session_id, state_hash, verifier_enc, key_version, link_origin, client, state, created_at, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)")
        .run(id, userId, sessionId, sha(state), sealed.enc, sealed.keyVersion, origin, client === 'desktop' || client === 'mobile' ? client : 'web', iso(now), iso(now + LINK_TTL_MS))
    })()
    this.unhold('install', replaced)
    try { return { authorizationUrl: await this.broker.startInstall(state, challengeOf(verifier)) } } catch (e) {
      this.db.query("UPDATE slack_install_flows SET state = 'failed', reason = 'broker' WHERE id = ?").run(id)
      throw brokerRefusal(e)
    }
  }

  /** Cancel (or the screen stopped waiting, QA TC-1417): this person's sign-in or install of this session that still
   * waits is ended, so a browser window left open cannot finish it afterwards (an install of another workspace would drop
   * everyone's links). One already being finished is not stopped. */
  cancelFlows(kind: 'signin' | 'install', userId: string, session: string) {
    const table = kind === 'signin' ? 'slack_signin_flows' : 'slack_install_flows'
    const held = this.heldRows(kind, 'user_id = ? AND session_id = ?', [userId, session])
    this.db.query(`UPDATE ${table} SET state = 'failed', reason = ? WHERE user_id = ? AND session_id = ? AND state = 'pending'`).run(CANCELLED_HERE, userId, session)
    this.unhold(kind, held)
  }

  /** The hosting service sent the browser back after Slack's "Add to Slack": only a browser signed in as the owner
   * or admin who started it finishes it (no session: sign in first, the flow waits; another person: refused and ended).
   * The handoff is redeemed with this flow's verifier for the install and its bot token (sealed to a key made for
   * that request), which Slack itself must confirm (auth.test) before it is kept. */
  async finishInstall(input: { state?: string; handoff?: string; error?: string }, browser: { userId: string } | null): Promise<SlackReturn> {
    if (!input.state || !STATE.test(input.state)) return { result: 'install_expired', client: 'web' }
    this.expireHeld()
    const f = this.db.query('SELECT * FROM slack_install_flows WHERE state_hash = ?').get(sha(input.state)) as InstallFlowRow | null
    // cancelled in the app (cancelFlows): nothing is added (no other workspace replaces this one), and the window says so
    if (f?.state === 'failed' && f.reason === CANCELLED_HERE) return { result: 'install_cancelled_here', client: f.client }
    // already finished (opened again after the app claimed it): how it ended, while that install is still the team's
    if (f?.state === 'done' && this.config()?.mode === 'official' && this.config()?.secret_enc) return { result: 'installed', client: f.client }
    // opened again while its code waits for the app: never a second code (finishSignIn)
    if (f?.state === 'pending' && f.reason !== null && f.expires_at > iso(this.now())) return { result: 'handed', client: f.client }
    if (!f || f.state !== 'pending' || f.reason !== null || f.expires_at <= iso(this.now())) return { result: 'install_expired', client: f?.client ?? 'web' }
    const out = (result: string) => ({ result, client: f.client })
    const end = (reason: string) => { this.db.query("UPDATE slack_install_flows SET state = 'failed', reason = ? WHERE id = ? AND state = 'pending' AND reason IS NULL").run(reason, f.id); return out(reason) }
    if (input.error) return end(input.error === 'consent_denied' ? 'install_cancelled' : 'install_failed')
    if (!input.handoff || !HANDOFF.test(input.handoff)) return end('install_failed')
    // no session: a live desktop session's flow is held for its app (holdFor); else sign in here first
    if (!browser) return this.holdFor('install', f, { handoff: input.handoff }) ?? out('signin_needed')
    if (browser.userId !== f.user_id) return end('signin_other_user')
    if (!this.db.query("UPDATE slack_install_flows SET state = 'failed', reason = 'used' WHERE id = ? AND state = 'pending' AND reason IS NULL").run(f.id).changes) return out('install_expired')
    return this.installed(f, input.handoff)
  }

  /** The rest of "Add to Slack" once its flow was taken: by the browser of the owner or admin who pressed it, or by
   * their desktop app's claim. The role is checked here, so again at a claim. */
  private async installed(f: InstallFlowRow, handoff: string): Promise<SlackReturn> {
    const out = (result: string) => ({ result, client: f.client })
    const fail = (reason: string) => { this.db.query('UPDATE slack_install_flows SET reason = ? WHERE id = ?').run(reason, f.id); return out(reason) }
    // still the team's owner or an admin (a role can change in 10 minutes)
    if (!this.mayInstall(f.user_id) || !this.broker) return fail('install_failed')
    let verifier: string
    try { verifier = this.box.open<{ verifier: string }>(`slack:install-flow:${f.id}`, f.verifier_enc, f.key_version).verifier } catch { return fail('install_failed') }
    let got: { install: SlackBrokerInstallInfo; botToken: string }
    try { got = await this.broker.redeem(handoff, verifier) } catch (e) {
      const code = e instanceof SlackBrokerError ? e.code : 'unreachable'
      this.log.warn('slack install through the hosting service failed', { reason: code })
      return fail(code === 'workspace_taken' || code === 'enterprise_install' || code === 'missing_scope' || code === 'not_workspace_admin' ? code : code === 'invalid_handoff' ? 'install_expired' : code === 'unreachable' ? 'broker_unreachable' : 'install_failed')
    }
    try { await this.saveInstall(f.user_id, got.install, got.botToken, f.link_origin) } catch (e) {
      if (!(e instanceof SlackError)) throw e
      // Slack could not be asked (a brief outage): kept there, checked again here shortly; never removed for that
      if (e.reason === 'unreachable') {
        this.pending = { installId: got.install.installId, actor: f.user_id, origin: f.link_origin, until: this.now() + 30 * 60_000, tries: 0 }
        this.armPending()
        return fail('install_pending')
      }
      // a definite no (another workspace's bot, a missing scope, …): not kept here, not left added there either
      this.dropInstall(got.install.installId)
      return fail(e.reason)
    }
    this.db.query("UPDATE slack_install_flows SET state = 'done', reason = NULL WHERE id = ?").run(f.id)
    return out('installed')
  }

  /** An install of the hosting service that is not kept here: removed there too, unless it is this server's working
   * install (the same one added again). */
  private dropInstall(installId: string) {
    const c = this.config()
    if (!(c?.mode === 'official' && c.install_id === installId && c.secret_enc) && this.broker) void this.broker.uninstall()
  }

  private armPending() {
    if (this.pendingTimer || !this.pending || this.closed) return
    // 5, 10, 20, 40 s, then every minute (tests: from the short retry step)
    const wait = Math.min(60_000, (this.deps.retryMs ?? 1000) * 5 * 2 ** Math.min(this.pending.tries, 4))
    this.pendingTimer = setTimeout(() => { this.pendingTimer = null; void this.finishPending() }, wait)
    ;(this.pendingTimer as { unref?: () => void }).unref?.()
  }

  /** The install whose check Slack could not answer: its token again from the hosting service, then the same checks
   * as at "Add to Slack". Unreachable again: later (30 minutes at most). Another install meanwhile, or none: dropped. */
  private async finishPending() {
    const p = this.pending
    if (!p || !this.broker || this.closed) return
    if (this.now() > p.until) { this.pending = null; this.log.warn('slack install was not checked in time; add it to Slack again'); return }
    const c = this.config()
    if (c?.mode === 'official' && c.install_id === p.installId && c.secret_enc) { this.pending = null; return }
    if (this.recovering) { this.armPending(); return }
    p.tries++
    this.recovering = true
    try {
      let got: { install: SlackBrokerInstallInfo; botToken: string }
      try { got = await this.broker.token() } catch (e) {
        if (e instanceof SlackBrokerError && (e.code === 'not_installed' || e.code === 'not_hosted')) { if (this.pending === p) this.pending = null; return }
        this.armPending(); return
      }
      if (this.pending !== p) return
      if (got.install.installId !== p.installId) { this.pending = null; return }
      // still the owner or an admin who pressed it (a role can change in 30 minutes)
      if (!this.mayInstall(p.actor)) { this.pending = null; this.dropInstall(p.installId); return }
      try {
        await this.saveInstall(p.actor, got.install, got.botToken, p.origin)
        this.pending = null
        this.log.info('slack install checked with Slack and kept', { installId: p.installId })
      } catch (e) {
        if (e instanceof SlackError && e.reason === 'unreachable') { this.armPending(); return }
        this.pending = null
        this.log.warn('slack install refused after its check', { installId: p.installId, reason: e instanceof SlackError ? e.reason : 'unknown' })
        this.dropInstall(p.installId)
      }
    } finally { this.recovering = false }
  }

  /** Keep an install of the official app and its bot token (after "Add to Slack", or fetched again): Slack itself says
   * the token is of that workspace and bot (auth.test), with every scope; the app is the one the hosting service
   * serves. Another workspace than before drops every link; the same one keeps them. Turned on at once. */
  private async saveInstall(actor: string | null, install: SlackBrokerInstallInfo, bot: string, origin: string | null) {
    const before = this.config()
    if (before?.mode !== 'official' && before?.secret_enc) throw new SlackError('own_app_saved', 'conflict')
    if (this.brokerAppId && install.appId !== this.brokerAppId) throw new SlackError('install_failed')
    let who: Record<string, unknown> & { scopes: string[] | null }
    // Slack not reachable or asking to wait: no answer yet (checked again), not a refusal
    try { who = await this.api.call('auth.test', bot) } catch (e) { const c = errorCode(e); throw new SlackError(c === 'unreachable' || c === 'ratelimited' ? 'unreachable' : 'install_failed', 'unavailable') }
    if (who.is_enterprise_install === true) throw new SlackError('enterprise_install')
    if (who.team_id !== install.teamId || who.user_id !== install.botUserId) {
      this.log.warn('slack install does not match its bot token', { installId: install.installId })
      throw new SlackError('install_failed')
    }
    // the reading scopes are not required (an install from before them answers, with reading off until Add to Slack again)
    if (who.scopes && BASE_BOT_SCOPES.some((sc) => !who.scopes!.includes(sc))) throw new SlackError('missing_scope')
    const botName = await this.botNameOf(bot, install.botUserId)
    let sealed: { enc: string; keyVersion: number }
    try { sealed = this.box.seal(AAD, { bot } satisfies Tokens) } catch { throw new SlackError('key_unsafe', 'unavailable') }
    const changed = !!before?.team_id && before.team_id !== install.teamId
    const now = iso(this.now())
    const url = typeof who.url === 'string' && /^https:\/\/[a-z0-9.-]+\/?$/i.test(who.url) ? who.url : null
    this.db.transaction(() => {
      // the team's own app saved while Slack was asked (the owner's): never replaced by an install
      { const now = this.config(); if (now?.mode !== 'official' && now?.secret_enc) throw new SlackError('own_app_saved', 'conflict') }
      if (changed) this.forgetWorkspace()
      this.db.query(`INSERT INTO slack_config (id, enabled, team_id, team_name, team_url, enterprise_id, bot_user_id, bot_name, app_id, client_id, secret_enc, key_version, link_origin, last_error, updated_by, updated_at, mode, install_id)
        VALUES (1, 1, ?, ?, ?, ?, ?, ?, ?, NULL, ?, ?, ?, NULL, ?, ?, 'official', ?)
        ON CONFLICT(id) DO UPDATE SET enabled = 1, team_id = excluded.team_id, team_name = excluded.team_name, team_url = excluded.team_url, enterprise_id = excluded.enterprise_id,
          bot_user_id = excluded.bot_user_id, bot_name = excluded.bot_name, app_id = excluded.app_id, client_id = NULL, secret_enc = excluded.secret_enc, key_version = excluded.key_version,
          link_origin = excluded.link_origin, last_error = NULL, updated_by = COALESCE(excluded.updated_by, slack_config.updated_by), updated_at = excluded.updated_at, mode = 'official', install_id = excluded.install_id, bot_scopes = NULL`)
        .run(install.teamId, cleanName(install.teamName) ?? install.teamId, url, install.enterpriseId, install.botUserId, botName, install.appId, sealed.enc, sealed.keyVersion, origin ?? before?.link_origin ?? null, actor, now, install.installId)
      if (who.scopes) this.noteBotScopes(who.scopes)
    })()
    audit(this.db, { actor, action: 'slack.installed', target: install.teamId, detail: { via: 'official', installId: install.installId, workspaceChanged: changed, ...(actor ? {} : { restored: true }) } })
    // a fresh feed with the new token
    this.feed?.stop(); this.feed = null
    this.refresh()
  }

  /** The install as the hosting service says it (each poll, each status): gone there (an operator removed it, or its
   * lifecycle event was missed) = removed here too; another install, or a token that does not open here (a restore on
   * a new machine): the token is fetched again. */
  private noteInstall(install: SlackBrokerInstallInfo | null) {
    const cfg = this.config()
    if (!cfg || cfg.mode !== 'official' || !cfg.install_id || !cfg.secret_enc) return
    if (!install) { this.removedInSlack('removed'); return }
    if (install.installId !== cfg.install_id || install.teamId !== cfg.team_id || !this.tokens(cfg)) void this.recoverToken()
  }

  private async recoverToken() {
    if (!this.broker || this.recovering || this.now() - this.recoveredAt < 5 * 60_000) return
    this.recovering = true; this.recoveredAt = this.now()
    try {
      const got = await this.broker.token()
      await this.saveInstall(null, got.install, got.botToken, null)
      this.log.info('slack bot token fetched again from the hosting service', { installId: got.install.installId })
    } catch (e) { this.log.warn('slack bot token could not be fetched again', { reason: e instanceof SlackBrokerError ? e.code : e instanceof SlackError ? e.reason : 'unknown' }) }
    finally { this.recovering = false }
  }

  /** One envelope from the hosting service's long poll: Slack's own envelope, checked exactly as one from a socket of
   * our own (onEnvelope: the workspace and the app id installed here); `lifecycle`: removed from the workspace. */
  private async onBrokerEvent(e: SlackBrokerEvent) {
    // each of the hosting service's events once (it hands one out again until it is acknowledged)
    if (!this.seen(`b:${e.id}`)) return
    if (e.kind === 'lifecycle') {
      // only about the install held here: a notice of an earlier install (queued while this server did not take it,
      // and handed out after the app was added again) says nothing about the new one
      const l = parseSlackBrokerLifecycle(e.payload), cfg = this.config()
      if (l && cfg?.mode === 'official' && cfg.install_id === l.installId) this.removedInSlack(l.event)
      return
    }
    await this.onEnvelope({ envelope_id: e.id, type: e.kind, payload: e.payload })
  }

  /** The official app was removed from the workspace (in Slack, by Slack revoking its token, or by the hosting
   * service's operator): its token and everything that came from Slack for that workspace are deleted at once
   * (Slack's Developer Policy: within 14 business days; docs/decisions/20261127-slack-marketplace-gaps.md): every
   * person's link (Slack user id and name), the one-time links, the Slack threads' and questions' records, the
   * handled event ids, the sign-ins in progress, the workspace's name, address and bot; the Slack user ids in the
   * audit log's Slack rows. The row stays (mode, workspace id, "removed") so Admin says "add it again"; an "Add to
   * Slack" in progress goes on. People link again after it is added again. Chats stay their people's. */
  private removedInSlack(reason: string) {
    const cfg = this.config()
    if (!cfg || cfg.mode !== 'official' || !cfg.secret_enc) return
    this.db.transaction(() => {
      this.db.query(`UPDATE slack_config SET secret_enc = NULL, key_version = NULL, install_id = NULL, last_error = 'removed', team_name = NULL, team_url = NULL,
        enterprise_id = NULL, bot_user_id = NULL, bot_name = NULL, bot_scopes = NULL, updated_at = ? WHERE id = 1 AND mode = 'official'`).run(iso(this.now()))
      // the app is gone at Slack, so the earlier design's user tokens are dead too; an Add to Slack in progress goes on
      this.dropSlackData(['slack_user_tokens'])
    })()
    this.forgetCaches()
    audit(this.db, { actor: null, action: 'slack.removed_in_slack', target: cfg.team_id, detail: { reason, dataDeleted: true } })
    this.log.info('slack app removed from the workspace', { reason })
    this.refresh()
  }

  /** A post (or a read, read.ts) Slack refused because the bot token no longer works: with the official app that is the
   * same as Slack's own "removed" event (the hosting service may not have heard yet). Any other error: nothing. */
  tokenRefused(e: unknown, bot?: string) {
    if (!(e instanceof SlackApiError) || !TOKEN_GONE.has(e.code)) return
    const cfg = this.config()
    // only the token saved now: a post made with an older one (the workspace removed and added the official app again
    // meanwhile, or new own tokens were saved) must not remove or mark the new install (security review of #893)
    if (bot !== undefined && this.tokens(cfg)?.bot !== bot) return
    if (cfg?.mode === 'official') this.removedInSlack('tokens_revoked')
    // the team's own app: its bot token is revoked; Admin says so (and offers new tokens) instead of "Connected"
    // (only the token that is saved now: a call made with tokens replaced meanwhile says nothing about the new ones)
    else if (cfg?.mode === 'own' && cfg.secret_enc && cfg.last_error !== 'bot_refused' && (bot === undefined || this.tokens(cfg)?.bot === bot)) {
      this.db.query("UPDATE slack_config SET last_error = 'bot_refused', updated_at = ? WHERE id = 1 AND mode = 'own'").run(iso(this.now()))
      audit(this.db, { actor: null, action: 'slack.bot_token_refused', target: cfg.team_id, detail: { reason: e.code } })
      this.log.warn('slack refused the own app\'s bot token', { reason: e.code })
    }
  }

  /** The language of what the app says in Slack for a person (working…, "Answering as", Open in, links, notices): their
   * Trina language, which users.locale keeps (the team's default for someone who follows it); else the team's default,
   * then English. Not the language they asked the AI to answer in (prefs.answerLocale): that is for the answer itself,
   * and with it a Korean person who has answers in English got English status lines in a Korean Slack (QA TC-1418). */
  localeOf(userId: string | null): Locale {
    if (userId) {
      const r = this.db.query('SELECT locale FROM users WHERE id = ? AND deleted_at IS NULL').get(userId) as { locale: string | null } | null
      const l = LocaleSchema.safeParse(r?.locale)
      if (l.success) return l.data
    }
    try { return teamDefaultLocale(this.db) } catch { return DEFAULT_LOCALE }
  }

  // ---------------------------------------------------------------- events
  /** One envelope (already acknowledged). Exported for tests through the instance. */
  async onEnvelope(env: Envelope) {
    const cfg = this.config()
    if (!this.available(cfg)) return
    // the app the tokens were saved for (else the one Slack's hello named); unknown: nothing is handled
    const appId = cfg!.app_id ?? this.socket?.appId ?? null
    if (!appId) return
    if (env.type === 'events_api') {
      const cb = EventCallback.safeParse(env.payload)
      if (!cb.success || cb.data.team_id !== cfg!.team_id || cb.data.api_app_id !== appId) return
      if (!this.seen(`e:${cb.data.event_id}`)) return
      const enterprise = cb.data.enterprise_id ?? ''
      const ev = cb.data.event
      if (ev.type === 'app_mention') {
        const m = AppMention.safeParse(ev)
        if (!m.success || m.data.subtype || m.data.bot_id || m.data.user === cfg!.bot_user_id) return
        // a DM is message.im; a channel id starting with D here is not ours to answer as a channel
        if (m.data.channel.startsWith('D')) return
        await this.question(cfg!, { team: cb.data.team_id, enterprise, user: m.data.user, channel: m.data.channel, kind: 'channel', ts: m.data.ts, threadTs: m.data.thread_ts ?? null, text: m.data.text, userTeam: m.data.user_team ?? null, extShared: cb.data.is_ext_shared_channel === true })
      } else if (ev.type === 'message') {
        const m = ImMessage.safeParse(ev)
        if (!m.success || m.data.subtype || m.data.bot_id || m.data.user === cfg!.bot_user_id || !m.data.channel.startsWith('D')) return
        const q: Question = { team: cb.data.team_id, enterprise, user: m.data.user, channel: m.data.channel, kind: 'im', ts: m.data.ts, threadTs: m.data.thread_ts ?? null, text: m.data.text, userTeam: m.data.user_team ?? null, extShared: cb.data.is_ext_shared_channel === true }
        // a reply in the thread of a notice the app sent there (notices.ts): posted as the notice's person, never a question
        const notice = noticeOfThread(this, q.team, q.channel, q.threadTs)
        if (notice) { await noticeReply(this, q, notice); return }
        await this.question(cfg!, q)
      } else if (ev.type === 'app_home_opened') {
        const h = AppHomeOpened.safeParse(ev)
        if (h.success && h.data.tab === 'home') await this.home(cfg!, h.data.user)
      }
      return
    }
    if (env.type === 'interactive') {
      const p = BlockActions.safeParse(env.payload)
      if (!p.success || p.data.api_app_id !== appId) return
      const team = p.data.team?.id ?? p.data.user.team_id
      if (team !== cfg!.team_id) return
      await this.action(cfg!, p.data, p.data.enterprise?.id ?? '')
    }
    // slash commands and anything else: acknowledged, nothing to do
  }

  /** The Home tab for this Slack user (home.ts), published at each opening so the link state is current. A linked
   * person reads it in their language and sees which account it is linked to; anyone else the team's language. */
  private async home(cfg: ConfigRow, slackUser: string) {
    const tk = this.tokens(cfg)
    if (!tk) return
    const link = this.ownerOf(cfg.team_id!, slackUser)
    const who = link ? this.db.query("SELECT id, name FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL AND guest = 0").get(link.user_id) as { id: string; name: string } | null : null
    const view = homeView({ locale: this.localeOf(who?.id ?? null), bot: cfg.bot_name ?? slackManifest().features.bot_user.display_name, linkedAs: who?.name ?? null, origin: cfg.link_origin, official: cfg.mode === 'official' })
    try { await this.api.call('views.publish', tk.bot, { user_id: slackUser, view }) }
    catch (e) { this.log.info('slack home tab not published', { reason: e instanceof SlackApiError ? e.code : 'unknown' }) }
  }

  /** the bot token saved now is still this one (not removed, not replaced while Slack was asked) */
  private sameToken(bot: string): boolean { return this.tokens()?.bot === bot }

  /** true the first time a key is seen (event id or message), across restarts and processes */
  seen(key: string): boolean {
    return this.db.query('INSERT OR IGNORE INTO slack_events (key, seen_at) VALUES (?, ?)').run(key, iso(this.now())).changes === 1
  }

  /** The person this Slack user of the workspace is linked to (the enterprise id is not part of the match) */
  ownerOf(team: string, slackUser: string): LinkRow | null {
    return this.db.query('SELECT * FROM slack_links WHERE team_id = ? AND slack_user_id = ?').get(team, slackUser) as LinkRow | null
  }

  private async ephemeral(bot: string, q: Pick<Question, 'channel' | 'user' | 'threadTs'>, text: string, blocks?: unknown[]) {
    try { await this.api.call('chat.postEphemeral', bot, { channel: q.channel, user: q.user, ...(q.threadTs ? { thread_ts: q.threadTs } : {}), text, ...(blocks ? { blocks } : {}) }) }
    catch (e) { this.log.warn('slack ephemeral message failed', { reason: e instanceof SlackApiError ? e.code : 'unknown' }); this.tokenRefused(e, bot) }
  }

  private async question(cfg: ConfigRow, q: Question) {
    // the same message twice (as a mention and as a DM, or sent again): once
    if (!this.seen(`m:${q.channel}:${q.ts}`)) return
    const tk = this.tokens(cfg)
    if (!tk) return
    // a person of another workspace (Slack Connect): never linked, never answered
    if (q.userTeam && q.userTeam !== q.team) { await this.ephemeral(tk.bot, q, say('outsider', this.localeOf(null))); return }
    const link = this.ownerOf(q.team, q.user)
    const account = link ? this.account(link.user_id) : null
    // a guest (linked before, or by hand): no turn, the link dropped, one plain line that says nothing about the account
    if (link && this.guest(link.user_id)) {
      this.db.query('DELETE FROM slack_links WHERE id = ?').run(link.id)
      audit(this.db, { actor: null, action: 'slack.unlinked', target: link.user_id, detail: { reason: 'guest', slackUser: link.slack_user_id } })
      await this.ephemeral(tk.bot, q, say('notHere', this.localeOf(null)))
      return
    }
    if (!link || !account) { await this.offerLink(cfg, tk.bot, q, link); return }
    const locale = this.localeOf(account.id)
    // a password to change first (a temporary one): no turn until they did, the link stays
    const who = this.person(account.id)
    if (!who) { await this.ephemeral(tk.bot, q, say('signInFirst', locale)); return }
    const text = questionText(q.text, cfg.bot_user_id)
    if (!text) { await this.ephemeral(tk.bot, q, say('empty', locale)); return }
    const rt = getChatRuntime(this.ctx)
    const block = budgetBlock(this.db, who.id, locale)
    if (block) { await this.ephemeral(tk.bot, q, say('cannotStart', locale, { reason: block.message })); return }
    const root = q.threadTs ?? q.ts
    const existing = this.db.query('SELECT c.* FROM slack_threads s JOIN chats c ON c.id = s.chat_id WHERE s.team_id = ? AND s.channel_id = ? AND s.thread_ts = ? AND s.user_id = ? AND c.user_id = s.user_id AND c.deleted_at IS NULL')
      .get(q.team, q.channel, root, who.id) as ChatRow | null
    const person = { id: who.id, role: who.role }
    const chatId = existing?.id ?? newId()
    // where it was asked and the thread so far, for this turn's instructions only (read.ts; the bot token, read now,
    // never stored)
    try { await askedContext(this, tk.bot, who.id, q, chatId) } catch (e) { this.log.warn('slack thread context failed', { err: String(e) }) }
    // removed (in Slack or with Remove) while Slack was asked: nothing of it is written again after its data was deleted
    if (!this.sameToken(tk.bot)) { this.asked.delete(chatId); return }
    let started
    try {
      const fresh = existing ? null : newChatEngine(this.ctx, person, {}, locale)
      const te = turnEngine(this.ctx, person, existing ?? { engine: fresh!.engine, model: fresh!.model }, {}, locale, (e) => rt.defaultModelFor(e))
      const chat = existing ?? (() => {
        const ts = iso(this.now())
        this.db.query("INSERT INTO chats (id, user_id, project_id, title, title_source, engine, model, created_at, updated_at) VALUES (?, ?, NULL, '', 'auto', ?, ?, ?, ?)")
          .run(chatId, who.id, fresh!.engine, fresh!.model ?? null, ts, ts)
        this.db.query('INSERT OR REPLACE INTO slack_threads (team_id, channel_id, thread_ts, user_id, chat_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(q.team, q.channel, root, who.id, chatId, ts)
        return rt.store.chatRow(chatId)!
      })
      started = rt.createTurn({
        chat, userId: who.id, locale, windowId: null, clientKind: 'slack', engine: te.engine, model: te.model, ...(te.substitutedFrom ? { substitutedFrom: te.substitutedFrom } : {}),
        user: { parentId: existing?.active_leaf_id ?? null, content: text, attachments: [], clientMessageId: `slack-${sha(`${q.team}:${q.channel}:${q.ts}`).slice(0, 40)}` },
        // the person's own Slack message (chat/typed-text.ts)
        typed: true,
      })
      if (!existing) rt.publishChat(who.id, chatId, 'created')
    } catch (e) {
      const why = e instanceof HttpError
        ? e.code === 'conflict' ? say('busy', locale) : e.code === 'unavailable' || e.code === 'rate_limited' ? say('queueFull', locale) : say('cannotStart', locale, { reason: e.userMessage ?? e.code })
        : say('cannotStart', locale, { reason: 'internal' })
      if (!(e instanceof HttpError)) this.log.error('slack question could not start a turn', { err: String(e) })
      this.asked.delete(chatId)
      await this.ephemeral(tk.bot, q, why)
      return
    }
    const id = newId()
    this.db.query(`INSERT INTO slack_requests (id, turn_id, user_id, chat_id, message_id, team_id, enterprise_id, channel_id, channel_kind, thread_ts, in_thread, ext_shared, slack_user_id, state, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting', ?)`)
      .run(id, started.turnId, who.id, started.assistantMessage.chatId, started.assistantMessage.id, q.team, q.enterprise, q.channel, q.kind, root, q.threadTs ? 1 : 0, q.extShared ? 1 : 0, q.user, iso(this.now()))
    // "working…": to the asker only (in a DM a message of its own, deleted when the answer comes), naming the account
    // it answers as, so a Slack account linked to the wrong person shows at once
    const blocks = [{ type: 'context', elements: [{ type: 'mrkdwn', text: [say('working', locale), say('as', locale, { name: plain(`${who.name} (@${who.username})`) }), this.chatLink(cfg, started.assistantMessage.chatId, locale)].filter(Boolean).join('  ') }] }]
    if (q.kind === 'im') {
      try {
        const r = await this.api.call('chat.postMessage', tk.bot, { channel: q.channel, thread_ts: root, text: say('working', locale), blocks })
        if (typeof r.ts === 'string' && /^\d{1,12}\.\d{1,9}$/.test(r.ts)) this.db.query('UPDATE slack_requests SET progress_ts = ? WHERE id = ?').run(r.ts, id)
      } catch (e) { this.log.warn('slack working message failed', { reason: e instanceof SlackApiError ? e.code : 'unknown' }) }
    } else await this.ephemeral(tk.bot, q, say('working', locale), blocks)
  }

  private chatLink(cfg: ConfigRow, chatId: string, locale: Locale): string {
    return cfg.link_origin ? `<${cfg.link_origin}/c/${chatId}|${say('open', locale)}>` : ''
  }

  /** The one-time link, to the asker only. A link still fresh is not made again; a person may get 10 an hour. */
  private async offerLink(cfg: ConfigRow, bot: string, q: Question, stale: LinkRow | null) {
    const locale = this.localeOf(null)
    if (stale) this.db.query('DELETE FROM slack_links WHERE id = ?').run(stale.id)
    if (!cfg.link_origin) return
    const tooSoon = () => {
      const now = this.now()
      // the wait is for a link still to be used: one that was cancelled or used does not hold a new one back
      const recent = this.db.query('SELECT count(*) n, min(created_at) first, max(CASE WHEN used_at IS NULL THEN created_at END) last FROM slack_link_tokens WHERE team_id = ? AND slack_user_id = ? AND created_at > ?').get(q.team, q.user, iso(now - 3600_000)) as { n: number; first: string | null; last: string | null }
      return linkWaitOf(recent, now)
    }
    const wait = tooSoon()
    if (wait) { await this.ephemeral(bot, q, linkWaitText(wait, locale)); return }
    // who this Slack account is, as Slack says: shown on the link page next to the person who confirms. No answer from
    // Slack: no link (we could not check the account is of this workspace). An unlinked Slack account is never matched
    // to an account here by its e-mail: a guest's gets the same prompt as anyone's, and its link page refuses a guest
    // (person(), bindable()); a guest sets their own e-mail, so it can neither block nor reveal anything
    const m = await this.slackMember(bot, q.user, cfg)
    if (!m) { await this.ephemeral(bot, q, say('queueFull', locale)); return }
    if (!m.ours) { await this.ephemeral(bot, q, say('outsider', locale)); return }
    const names = { display: m.name, real: m.realName, handle: m.handle }
    const token = crypto.randomBytes(32).toString('base64url')
    let made = false, late: ReturnType<typeof linkWaitOf> = null
    // removed (in Slack or with Remove) while Slack was asked: no link is kept after its data was deleted
    if (!this.sameToken(bot)) return
    this.db.transaction(() => {
      // two questions at once: the second sees the first's link (the check above ran before the wait for Slack)
      if ((late = tooSoon())) return
      const now = this.now()
      // only the newest link of this Slack account works
      this.db.query('UPDATE slack_link_tokens SET used_at = ? WHERE team_id = ? AND slack_user_id = ? AND used_at IS NULL').run(iso(now), q.team, q.user)
      this.db.query('INSERT INTO slack_link_tokens (token_hash, team_id, enterprise_id, slack_user_id, slack_name, slack_real_name, slack_handle, channel_id, thread_ts, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(sha(token), q.team, q.enterprise, q.user, names.display ?? names.real ?? names.handle, names.real, names.handle, q.channel, q.threadTs, iso(now + LINK_TTL_MS), iso(now))
      made = true
    })()
    if (!made) { await this.ephemeral(bot, q, linkWaitText(late ?? { key: 'linkWait' }, locale)); return }
    const url = `${cfg.link_origin}/slack/link?t=${token}`
    await this.ephemeral(bot, q, say('linkPrompt', locale), [
      { type: 'section', text: { type: 'mrkdwn', text: say('linkPrompt', locale) } },
      { type: 'actions', elements: [{ type: 'button', action_id: ACTION_LINK, style: 'primary', text: { type: 'plain_text', text: say('linkButton', locale).slice(0, 75) }, url }] },
    ])
  }

  // ---------------------------------------------------------------- answers
  private async tick() {
    if (this.delivering || this.closed) return
    this.delivering = true
    try {
      if (this.now() - this.swept > 60_000) {
        this.swept = this.now(); this.sweep()
        // the bot's scopes now and then: an app updated in Slack (the two reading scopes added) turns reading on by itself
        if (this.now() - this.scopesCheckedAt > 10 * 60_000) void this.checkBotScopes()
      }
      this.emailNotices()
      // finished turns first, whatever waits before them
      const done = this.db.query("SELECT r.* FROM slack_requests r JOIN turns t ON t.id = r.turn_id WHERE r.state = 'waiting' AND t.status NOT IN ('queued', 'running') AND (r.not_before IS NULL OR r.not_before <= ?) ORDER BY r.created_at LIMIT 20").all(iso(this.now())) as RequestRow[]
      for (const r of done) await this.deliver(r)
      const open = this.db.query("SELECT r.* FROM slack_requests r LEFT JOIN turns t ON t.id = r.turn_id WHERE r.state = 'waiting' AND (t.status IS NULL OR t.status IN ('queued', 'running')) ORDER BY r.created_at LIMIT 100").all() as RequestRow[]
      for (const r of open) {
        if (Date.parse(r.created_at) < this.now() - ANSWER_WAIT_MS) { await this.giveUp(r); continue }
        if (!r.asked_notice) await this.noticeQuestion(r)
      }
    } catch (e) { this.log.error('slack delivery failed', { err: String(e) }) }
    // notices that go to people's Slack DMs (notices.ts): after the answers people asked for in Slack, and on their own,
    // so a notice that fails (or many of them) never holds an answer back or ends the tick
    try { if (!this.closed) await sendNoticeDms(this) } catch (e) { this.log.error('slack notice delivery failed', { err: String(e) }) }
    finally { this.delivering = false }
  }

  /** An admin changed someone's e-mail (Admin › Members): that person is told in the app, since for 7 days it is no
   * proof for a Slack link. Only changes from after this server started are looked at. */
  private emailNotices() {
    if (this.emailAuditSeen === null) { this.emailAuditSeen = (this.db.query('SELECT COALESCE(max(id), 0) id FROM audit_log').get() as { id: number }).id; return }
    const rows = this.db.query(`SELECT id, target FROM audit_log WHERE id > ? AND action = 'user.update' AND json_type(detail, '$.email') IS NOT NULL
      AND actor_id IS NOT NULL AND actor_id != target ORDER BY id LIMIT 100`).all(this.emailAuditSeen) as { id: number; target: string }[]
    const last = (this.db.query('SELECT COALESCE(max(id), 0) id FROM audit_log').get() as { id: number }).id
    for (const r of rows) {
      try { this.ctx.services.realtime.publish(r.target, { type: 'notice', data: { level: 'info', code: 'slack_email_changed', message: say('emailChangedNotice', this.localeOf(r.target)), link: '/settings/connectors' } }) } catch {}
    }
    this.emailAuditSeen = rows.length === 100 ? rows.at(-1)!.id : last
  }

  private where(r: RequestRow) { return { channel: r.channel_id, user: r.slack_user_id, threadTs: r.channel_kind === 'im' || r.in_thread ? r.thread_ts : null } }

  /** Two hours without an answer: the asker is told, the chat keeps whatever comes later. */
  private async giveUp(r: RequestRow) {
    if (!this.db.query("UPDATE slack_requests SET state = 'failed' WHERE id = ? AND state = 'waiting'").run(r.id).changes) return
    const cfg = this.config(), tk = this.tokens(cfg)
    if (!cfg || !tk || !this.stillLinked(r)) return
    const locale = this.localeOf(r.user_id)
    await this.ephemeral(tk.bot, this.where(r), say('tooLong', locale), [{ type: 'section', text: { type: 'mrkdwn', text: `${say('tooLong', locale)} ${this.chatLink(cfg, r.chat_id, locale)}` } }])
  }

  /** The answer waits for a card in the app (a question of the AI, a confirmation): say so, once. */
  private async noticeQuestion(r: RequestRow) {
    let open = 0
    try { open = getChatRuntime(this.ctx).execFor(r.turn_id)?.openRequests().length ?? 0 } catch {}
    if (!open) return
    this.db.query('UPDATE slack_requests SET asked_notice = 1 WHERE id = ?').run(r.id)
    const cfg = this.config(), tk = this.tokens(cfg)
    if (!cfg || !tk || !this.stillLinked(r)) return
    const locale = this.localeOf(r.user_id)
    const text = `${say('needsAnswer', locale)} ${this.chatLink(cfg, r.chat_id, locale)}`
    await this.ephemeral(tk.bot, this.where(r), say('needsAnswer', locale), [{ type: 'section', text: { type: 'mrkdwn', text } }])
  }

  /** The Slack account that asked is still linked to the person the turn ran as, who may still use the app. */
  private stillLinked(r: Pick<RequestRow, 'team_id' | 'enterprise_id' | 'slack_user_id' | 'user_id'>): boolean {
    const link = this.ownerOf(r.team_id, r.slack_user_id)
    return !!link && link.user_id === r.user_id && !!this.person(r.user_id)
  }

  private answerOf(r: Pick<RequestRow, 'message_id' | 'user_id'>, locale: Locale): { ok: boolean; text: string } {
    const m = this.db.query('SELECT content, status, error FROM messages WHERE id = ?').get(r.message_id) as { content: string; status: string; error: string | null } | null
    if (!m) return { ok: false, text: say('failed', locale, { reason: 'gone' }) }
    if (m.status === 'stopped') return { ok: false, text: say('stopped', locale) }
    if (m.status !== 'done' || !m.content.trim()) {
      let reason = m.status
      try { const e = m.error ? JSON.parse(m.error) as { message?: unknown } : null; if (typeof e?.message === 'string') reason = e.message } catch {}
      return { ok: false, text: say('failed', locale, { reason: clip(reason, 300).text }) }
    }
    return { ok: true, text: redactorFor(this.ctx, r.user_id).hide(m.content) }
  }

  private async deliver(r: RequestRow) {
    const cfg = this.config(), tk = this.tokens(cfg)
    if (!cfg || !tk || !cfg.enabled) return
    // claimed first: another tick or process never sends it twice
    if (!this.db.query("UPDATE slack_requests SET state = 'delivered', delivered_at = ? WHERE id = ? AND state = 'waiting'").run(iso(this.now()), r.id).changes) return
    try {
      // unlinked or disabled meanwhile: nothing goes to that Slack account any more (the chat keeps the answer)
      if (!this.stillLinked(r)) { this.db.query("UPDATE slack_requests SET state = 'failed' WHERE id = ?").run(r.id); return }
      const locale = this.localeOf(r.user_id)
      const a = this.answerOf(r, locale)
      // rich text (rich-text.ts): bold next to Hangul stays bold; a failure is our own sentence, shown as it is
      const body = slackAnswer(a.text, cfg.link_origin, a.ok ? 4 : 1, a.ok)
      const notes = [a.ok && body.cut ? say('more', locale) : '', this.chatLink(cfg, r.chat_id, locale)].filter(Boolean).join('  ')
      const fallback = body.text
      if (r.channel_kind === 'im') {
        // a new message (Slack notifies for it, not for an edit); the "working…" one goes. A try that timed out may
        // have reached Slack: the thread is read first, so the answer is never there twice
        const blocks = (answer: unknown[]) => [...answer, ...(notes ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: notes }] }] : [])]
        const there = r.attempts > 0 ? await this.alreadyInThread(tk.bot, cfg, r, fallback) : false
        // Slack did not say whether it is there: tried again later rather than risk a second copy (after 3 tries it is sent)
        if (there === null && r.attempts < 4) throw new SlackApiError('unreachable')
        if (!there) await refusedBlocksAgain(body, (answer) => this.api.call('chat.postMessage', tk.bot, { channel: r.channel_id, thread_ts: r.thread_ts, text: fallback, blocks: blocks(answer), unfurl_links: false, unfurl_media: false }))
        if (r.progress_ts) await this.api.call('chat.delete', tk.bot, { channel: r.channel_id, ts: r.progress_ts }).catch(() => {})
      } else {
        // a confidential conversation (safe operations) is never posted: no button; it says why
        const blocks = this.channelBlocks(r, a.ok, notes, locale, confidentialChat(this.db, r.chat_id) ? 'postConfidential' : null)
        await refusedBlocksAgain(body, (answer) => this.api.call('chat.postEphemeral', tk.bot, { channel: r.channel_id, user: r.slack_user_id, ...(r.in_thread ? { thread_ts: r.thread_ts } : {}), text: fallback, blocks: blocks(answer) }))
      }
      if (!a.ok) this.db.query("UPDATE slack_requests SET state = 'failed' WHERE id = ?").run(r.id)
    } catch (e) {
      const code = e instanceof SlackApiError ? e.code : 'unknown'
      // Slack's limit (after the wait it asked for) or a network problem (after 15 s): tried again; anything else: the
      // answer stays in the chat
      if (code === 'ratelimited' || code === 'unreachable') {
        const wait = code === 'ratelimited' ? Math.max(1, Math.min(3600, (e as SlackApiError).retryAfter ?? 30)) * 1000 : 15_000
        this.db.query("UPDATE slack_requests SET state = 'waiting', delivered_at = NULL, attempts = attempts + 1, not_before = ? WHERE id = ?").run(iso(this.now() + wait), r.id)
      }
      else this.db.query("UPDATE slack_requests SET state = 'failed' WHERE id = ?").run(r.id)
      this.log.warn('slack answer could not be delivered', { reason: code })
      this.tokenRefused(e, tk.bot)
    }
  }

  /** The asker's ephemeral answer in a channel, around the answer's own blocks: "only you" (or why it cannot be posted)
   * and the links, then the one button. A channel shared with another organization (Slack Connect), or `never` (why it
   * is never posted, post-check.ts): no button; it says why. */
  private channelBlocks(r: RequestRow, ok: boolean, notes: string, locale: Locale, never: 'postConfidential' | 'postHidden' | null = null) {
    const postable = ok && !r.ext_shared && !never
    return (answer: unknown[]) => [
      ...answer,
      { type: 'context', elements: [{ type: 'mrkdwn', text: [r.ext_shared ? say('sharedChannel', locale) : never ? say(never, locale) : say('onlyYou', locale), notes].filter(Boolean).join('  ') }] },
      ...(postable ? [{ type: 'actions', elements: [{ type: 'button', action_id: ACTION_POST, style: 'primary', value: r.id, text: { type: 'plain_text', text: say('post', locale).slice(0, 75) } }] }] : []),
    ]
  }

  /** Our answer to this request is in its DM thread already (conversations.replies, scope im:history): a message of
   * the app with this text, written after the request was made (an earlier answer with the same words does not count).
   * null: Slack did not answer (the caller waits and asks again). */
  private async alreadyInThread(bot: string, cfg: ConfigRow, req: RequestRow, text: string): Promise<boolean | null> {
    const since = Date.parse(req.created_at) / 1000
    try {
      const r = await this.api.call('conversations.replies', bot, { channel: req.channel_id, ts: req.thread_ts, limit: 200 })
      const msgs = Array.isArray(r.messages) ? r.messages as { user?: unknown; bot_id?: unknown; text?: unknown; ts?: unknown }[] : []
      return msgs.some((m) => (m.user === cfg.bot_user_id || typeof m.bot_id === 'string') && m.text === text && typeof m.ts === 'string' && Number(m.ts) > since)
    } catch { return null }
  }

  /** "Post to channel": the asker's answer alone, in the thread, once. An answer that used places not everyone on the
   * team can see (post-check.ts) is not posted at the first press: the ephemeral answer becomes a notice naming them, to
   * the asker only, with "Post anyway" (its value carries the notice's key: every check below runs again, and a key that
   * is not the one of what the notice says now shows the notice again) and "Cancel" (the answer back, to the asker
   * only). */
  private async action(cfg: ConfigRow, p: BlockActions, enterprise: string) {
    const act = p.actions[0]!
    // the link button opens a page; nothing to do here
    if (act.action_id !== ACTION_POST && act.action_id !== ACTION_POST_ANYWAY && act.action_id !== ACTION_POST_CANCEL) return
    const tk = this.tokens(cfg)
    if (!tk) return
    const respond = (body: { text: string; blocks?: unknown[] }) => p.response_url ? this.api.respond(p.response_url, { replace_original: true, ...body }) : Promise.resolve(false)
    const reply = (text: string) => respond({ text })
    // the request id; "Post anyway" adds the notice's key after a dot (only it: a key on another button is no value of ours)
    const value = act.value ?? '', dot = value.indexOf('.')
    const id = dot < 0 ? value : value.slice(0, dot), key = dot < 0 ? null : value.slice(dot + 1)
    const r = UUID.test(id) && (act.action_id === ACTION_POST_ANYWAY ? !!key : key === null) ? this.db.query('SELECT * FROM slack_requests WHERE id = ?').get(id) as RequestRow | null : null
    const locale = this.localeOf(r?.user_id ?? null)
    // only the asker's own answer (an ephemeral message is only theirs; the check holds even if a value is replayed)
    if (!r || r.slack_user_id !== p.user.id || r.team_id !== cfg.team_id || r.enterprise_id !== enterprise || r.channel_kind !== 'channel') { await reply(say('postGone', locale)); return }
    if (act.action_id === ACTION_POST_CANCEL) { await this.keepAnswer(cfg, r, locale, respond); return }
    if (r.ext_shared) { await reply(say('sharedChannel', locale)); return }
    // asked again now (a channel can be shared after the question): Slack must say it is not shared outside
    let shared: boolean | null = null
    try {
      const info = await this.api.call('conversations.info', tk.bot, { channel: r.channel_id })
      const ch = info.channel as { is_ext_shared?: unknown; is_pending_ext_shared?: unknown } | undefined
      if (typeof ch?.is_ext_shared === 'boolean') shared = ch.is_ext_shared || ch.is_pending_ext_shared === true
    } catch {}
    if (shared !== false) { await reply(say(shared ? 'sharedChannel' : 'postCheckFailed', locale)); return }
    // what the answer used, against the whole team (the last wait: from here to the claim nothing waits, and the state
    // is read again after it)
    const check = r.state === 'delivered' ? await postCheck(this.ctx, r) : null
    const state = this.requestState(r.id)
    if (state === 'posted') { await reply(say('postedAlready', locale)); return }
    if (state !== 'delivered' || !check) { await reply(say('postGone', locale)); return }
    if (!this.stillLinked(r)) { await reply(say('notLinked', locale)); return }
    // a chat deleted in the app takes its answer with it
    if (!this.db.query('SELECT 1 FROM chats WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(r.chat_id, r.user_id)) { await reply(say('postGone', locale)); return }
    const a = this.answerOf(r, locale)
    if (!a.ok) { await reply(say('postGone', locale)); return }
    // a confidential conversation, or a room read with old answers hidden from someone: never, whatever is pressed (the
    // answer stays, to the asker only, with the reason and no button)
    if (check.refused) { await this.showAnswer(cfg, r, a.text, locale, respond, check.refused === 'confidential' ? 'postConfidential' : 'postHidden'); return }
    // not all of it team-wide, and no yes to this very notice: the notice (again)
    const confirmed = !check.teamWide && act.action_id === ACTION_POST_ANYWAY && !!key && key.length === check.key.length && crypto.timingSafeEqual(Buffer.from(key), Buffer.from(check.key))
    if (!check.teamWide && !confirmed) {
      const text = say('postCheck', locale, { places: placesText(check, locale) })
      const button = (action: string, value: string, label: string, style?: 'danger') => ({ type: 'button', action_id: action, value, ...(style ? { style } : {}), text: { type: 'plain_text', text: label.slice(0, 75) } })
      await respond({
        text: plain(text),
        blocks: [
          // plain text: a folder's or a connection's name is never Slack markup, a mention or a link
          { type: 'section', text: { type: 'plain_text', text: clip(text, 2900).text, emoji: false } },
          ...(cfg.link_origin ? [{ type: 'context', elements: [{ type: 'mrkdwn', text: this.chatLink(cfg, r.chat_id, locale) }] }] : []),
          { type: 'actions', elements: [button(ACTION_POST_ANYWAY, `${r.id}.${check.key}`, say('postAnyway', locale), 'danger'), button(ACTION_POST_CANCEL, r.id, say('postCancel', locale))] },
        ],
      })
      return
    }
    const link = this.ownerOf(r.team_id, r.slack_user_id)!
    const body = slackAnswer(a.text, cfg.link_origin, 10)
    // a name as text, never a mention (no ping)
    const asker = link.slack_name ? plain(link.slack_name) : say('teammate', locale)
    const blocks = (answer: unknown[]) => [{ type: 'context', elements: [{ type: 'mrkdwn', text: say('askedBy', locale, { name: asker }) }] }, ...answer]
    if (!this.db.query("UPDATE slack_requests SET state = 'posted', posted_at = ? WHERE id = ? AND state = 'delivered'").run(iso(this.now()), r.id).changes) { await reply(say('postedAlready', locale)); return }
    try {
      await refusedBlocksAgain(body, (answer) => this.api.call('chat.postMessage', tk.bot, { channel: r.channel_id, thread_ts: r.thread_ts, text: body.text, blocks: blocks(answer), unfurl_links: false, unfurl_media: false }))
    } catch (e) {
      this.db.query("UPDATE slack_requests SET state = 'delivered', posted_at = NULL WHERE id = ?").run(r.id)
      this.log.warn('slack answer could not be posted', { reason: e instanceof SlackApiError ? e.code : 'unknown' })
      await reply(say('postFailed', locale))
      return
    }
    // `confirmed`: posted after the notice (places not everyone on the team can see); no names, no content
    audit(this.db, { actor: r.user_id, action: 'slack.posted', target: r.chat_id, detail: { channel: r.channel_id, ...(confirmed ? { confirmed: true } : {}) } })
    await reply(say('posted', locale))
  }

  private requestState(id: string): RequestRow['state'] | null {
    return (this.db.query('SELECT state FROM slack_requests WHERE id = ?').get(id) as { state: RequestRow['state'] } | null)?.state ?? null
  }

  /** "Cancel" on the notice: the answer back as it came, to the asker only (with its button: pressing it asks again).
   * Nothing goes to the channel; it goes to the asker only while every check of an answer to them holds. */
  private async keepAnswer(cfg: ConfigRow, r: RequestRow, locale: Locale, respond: (body: { text: string; blocks?: unknown[] }) => Promise<boolean>) {
    const state = this.requestState(r.id)
    if (state === 'posted') { await respond({ text: say('postedAlready', locale) }); return }
    if (state !== 'delivered' || !this.db.query('SELECT 1 FROM chats WHERE id = ? AND user_id = ? AND deleted_at IS NULL').get(r.chat_id, r.user_id)) { await respond({ text: say('postGone', locale) }); return }
    if (!this.stillLinked(r)) { await respond({ text: say('notLinked', locale) }); return }
    const a = this.answerOf(r, locale)
    if (!a.ok) { await respond({ text: say('postGone', locale) }); return }
    await this.showAnswer(cfg, r, a.text, locale, respond, confidentialChat(this.db, r.chat_id) ? 'postConfidential' : null)
  }

  /** The asker's answer again in place of the message the button was on, to them only (as it was delivered). */
  private async showAnswer(cfg: ConfigRow, r: RequestRow, text: string, locale: Locale, respond: (body: { text: string; blocks?: unknown[] }) => Promise<boolean>, never: 'postConfidential' | 'postHidden' | null) {
    const body = slackAnswer(text, cfg.link_origin, 4, true)
    const notes = [body.cut ? say('more', locale) : '', this.chatLink(cfg, r.chat_id, locale)].filter(Boolean).join('  ')
    const blocks = this.channelBlocks(r, true, notes, locale, never)
    // blocks Slack refuses: once more as plain text in one block
    if (!(await respond({ text: body.text, blocks: blocks(body.blocks) }))) await respond({ text: body.text, blocks: blocks(body.plainBlocks) })
  }
}

/** Slack refused the answer's blocks (their size or shape): the same answer once more as plain text in one block,
 * rather than no answer. Nothing was posted by the refused call. */
const REFUSED_BLOCKS = new Set(['invalid_blocks', 'invalid_blocks_format', 'msg_blocks_too_long', 'msg_too_long'])
async function refusedBlocksAgain(body: { blocks: unknown[]; plainBlocks: unknown[] }, send: (answer: unknown[]) => Promise<unknown>) {
  try { await send(body.blocks) } catch (e) {
    if (!(e instanceof SlackApiError) || !REFUSED_BLOCKS.has(e.code)) throw e
    await send(body.plainBlocks)
  }
}

/** A refusal of the hosting service (broker.ts) as the owner's or person's reason: not served here, its limit, or
 * not reachable now. Never its message. */
function brokerRefusal(e: unknown): SlackError {
  const code = e instanceof SlackBrokerError ? e.code : 'unreachable'
  if (code === 'not_hosted' || code === 'not_configured') return new SlackError('official_off', 'conflict')
  if (code === 'not_installed') return new SlackError('signin_off', 'conflict')
  if (code === 'rate_limited') return new SlackError('ratelimited', 'rate_limited')
  return new SlackError('broker_unreachable', 'unavailable')
}

const instances = new WeakMap<AppContext, SlackConnector>()
/** The connector of this server. `deps` only from offline tests (a fake Slack, a fake hosting service): it replaces
 * the one made at start, never from HTTP, a file or the environment. */
export function slackOf(ctx: AppContext, deps?: SlackConnectorDeps): SlackConnector {
  let s = instances.get(ctx)
  if (!s || deps) { s?.close(); s = new SlackConnector(ctx, deps ?? {}); instances.set(ctx, s) }
  return s
}
