// AI connections (credentials): the team's pool of Claude subscription tokens, API keys and ChatGPT sign-ins the model
// proxy puts on the engines' requests (docs/DECISIONS.md "AI 연결"). Owner: A (server/src/routes/admin.ts,
// server/src/credentials/*). Never carries a secret: tokens and keys come in sealed in the browser (SealedSecret) and
// no response, log line or audit entry ever holds one.
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { IsoTime } from './common'
import { endpoint, empty } from './endpoint'
import { UserRef } from './entities'

export const CredentialKind = z.enum(['anthropic-oauth', 'anthropic-api-key', 'chatgpt', 'openai-api-key'])
export type CredentialKind = z.infer<typeof CredentialKind>
export const CREDENTIAL_KINDS = CredentialKind.options
/** Kinds whose caller sets the address that receives the team's conversations. None today: every kind goes to its
 * provider's fixed address (the Anthropic gateway is the operator's server.json, not the caller's). A kind that takes
 * a caller-supplied base URL must be listed here, and the routes then ask for the password for it
 * (docs/DECISIONS.md "No password for the team's official AI accounts"). */
export const CUSTOM_ADDRESS_KINDS: readonly CredentialKind[] = []
/** the days Credential.usedBy counts back */
export const CREDENTIAL_USED_DAYS = 30
/** subscription kinds: no price per request (cost 0), the owner confirms the plan notice when adding one */
export const SUBSCRIPTION_KINDS: readonly CredentialKind[] = ['anthropic-oauth', 'chatgpt']
/** which engine a kind serves */
export const KIND_ENGINE: Record<CredentialKind, 'claude-code' | 'codex'> = { 'anthropic-oauth': 'claude-code', 'anthropic-api-key': 'claude-code', chatgpt: 'codex', 'openai-api-key': 'codex' }

/** what the screen shows (stored status + what is computed now); `detail` is in the caller's language */
export const CredentialState = z.enum(['ok', 'unverified', 'expiring', 'expired', 'invalid', 'needs_reconnect', 'no_credit', 'limited', 'over_limit', 'disabled', 'kind_off', 'sharing_off'])
export type CredentialState = z.infer<typeof CredentialState>
export const CredentialAssignment = z.object({ subjectType: z.enum(['group', 'user']), subjectId: z.string().min(1).max(64) })
export type CredentialAssignment = z.infer<typeof CredentialAssignment>
/** A token / key sealed in the browser with the server's public key (ECDH P-256 + HKDF-SHA256 + AES-256-GCM). There is
 * no plaintext secret field anywhere in this contract. */
export const SealedSecret = z.object({
  kid: z.string().regex(/^[0-9a-f]{16}$/),
  /** the browser's one-time public key: uncompressed P-256 point (65 bytes), base64url */
  epk: z.string().regex(/^[A-Za-z0-9_-]{87}$/),
  /** 12 bytes, base64url */
  iv: z.string().regex(/^[A-Za-z0-9_-]{16}$/),
  ct: z.string().regex(/^[A-Za-z0-9_-]{24,16000}$/),
})
export type SealedSecret = z.infer<typeof SealedSecret>
export const SEAL_ALG = 'ECDH-ES+P256+HKDF-SHA256+A256GCM' as const
export const SealingKey = z.object({
  kid: z.string(), alg: z.literal(SEAL_ALG),
  publicJwk: z.object({ kty: z.literal('EC'), crv: z.literal('P-256'), x: z.string(), y: z.string() }),
})
export type SealingKey = z.infer<typeof SealingKey>
/** what the sealed plaintext says (JSON): the secret, a one-time nonce and what it is for */
export type SealPurpose = 'credential.create' | 'credential.replace' | 'credential.login-code' | 'speech.key' | 'integration.secret' | 'slack.token'
export const SpendLimit = z.object({ usd: z.number().nonnegative().nullable(), tokens: z.number().int().nonnegative().nullable(), action: z.enum(['warn', 'block']) })
export type SpendLimit = z.infer<typeof SpendLimit>
export const Credential = z.object({
  id: Uuid7, kind: CredentialKind, label: z.string(),
  scope: z.enum(['team', 'personal']), owner: UserRef.nullable(),
  assignments: z.array(CredentialAssignment.extend({ name: z.string() })),
  priority: z.number().int(), disabled: z.boolean(),
  state: CredentialState, detail: z.string().nullable(),
  /** API keys: the last 4 characters */
  hint: z.string().nullable(),
  /** ChatGPT: the plan (plus, pro, business, ...) */
  planType: z.string().nullable(),
  expiresAt: IsoTime.nullable(), limitedUntil: IsoTime.nullable(), checkedAt: IsoTime.nullable(), lastUsedAt: IsoTime.nullable(),
  spendLimit: SpendLimit,
  /** this month (team time zone), counted per request by the model proxy; cost only for API keys (estimate) */
  month: z.object({ usd: z.number(), tokens: z.number().int(), requests: z.number().int() }),
  /** how many people's answers used it in the last CREDENTIAL_USED_DAYS days (their turns, counted once each): the
   * admin's list says "used by N people" beside the last use (QA 12-02 #78). Absent from older servers. */
  usedBy: z.number().int().nonnegative().optional(),
  createdAt: IsoTime,
  /** a refused account: what the provider answered (HTTP status, error type and message, cleaned of tokens, e-mail
   * addresses and ids) and when; null otherwise */
  providerError: z.object({ status: z.number().int().nullable(), type: z.string(), message: z.string(), at: IsoTime }).nullable().optional(),
})
export type Credential = z.infer<typeof Credential>
/** A check's answer in plain words (CheckCredentialResponse.check.why), shown in the person's language: the provider
 * did not accept the sign-in or key, the account lacks permission, its organization does not allow OAuth now, the
 * plan ended or lacks Claude Code, a rate limit, a usage or credit limit, the provider is busy, nothing answered. */
export const CheckWhy = z.enum(['authentication', 'permission', 'org_oauth_blocked', 'plan_ended', 'rate_limited', 'usage_limit', 'overloaded', 'unreachable'])
export type CheckWhy = z.infer<typeof CheckWhy>
/** POST /api/admin/credentials/:id/check: the connection, and what this check found. `ok`: the provider took it;
 * `refused`: this check was refused (or passed but the account stays refused for a reason a check cannot clear),
 * `reason` says why (the provider's message, or the state's line); `unclear`: this check got no clear answer (busy,
 * unreachable, timed out, a 403 that is not about the account), whatever the account's state was: nothing changed,
 * try again later; `reason` is the provider's message or the HTTP status when there was one. `why`: the plain reason,
 * when it is a known one (the web shows it, never the provider's own words). */
export const CheckCredentialResponse = Credential.extend({
  check: z.object({ outcome: z.enum(['ok', 'refused', 'unclear']), reason: z.string().nullable(), why: CheckWhy.nullable().optional() }).optional(),
})
export type CheckCredentialResponse = z.infer<typeof CheckCredentialResponse>
export const CredentialsResponse = z.object({
  items: z.array(Credential), memberOwn: z.boolean(), sharedSubscriptions: z.boolean(), allowedKinds: z.array(CredentialKind),
  /** price table date (costs are estimates at list prices) */
  pricesAsOf: z.string(),
  /** server.json engine.anthropicGateway: Claude API keys are that gateway's keys (any format of the safe shape);
   * absent or null = Anthropic's */
  anthropicGateway: z.object({ label: z.string() }).nullable().optional(),
  /** present when a guest's AI (Team AI or their own sign-in) cannot answer on this server, and why: 'host_sign_in' =
   * the AI engines run on this server's own Claude / ChatGPT sign-in (engine.authMode other than managed), which a
   * guest never uses (docs/DECISIONS.md "Guests: only what they were invited to"). The guest invite and "change AI"
   * dialogs say so; absent = guests' AI works here. */
  guestAiUnavailable: z.enum(['host_sign_in']).optional(),
})
export type CredentialsResponse = z.infer<typeof CredentialsResponse>
const Label = z.string().trim().min(1).max(60)
export const CreateCredentialBody = z.object({
  kind: CredentialKind.exclude(['chatgpt']), label: Label, sealed: SealedSecret,
  assignments: z.array(CredentialAssignment).max(200).default([]), priority: z.number().int().min(0).max(1000).default(100),
  /** true required for a subscription kind (anthropic-oauth): the owner read the plan notice; the server checks */
  acknowledgedPlanNotice: z.boolean().optional(),
  /** "Move it to the team": the id of a member's personal connection that holds this same token / key (the 409's
   * `params.credentialId` with `movable`). That personal connection is removed and this team connection made in one
   * step, and its owner is told. The sealed secret proves the owner holds the token; anything else is still a 409. */
  moveFrom: Uuid7.optional(),
})
export const UpdateCredentialBody = z.object({
  label: Label.optional(), priority: z.number().int().min(0).max(1000).optional(), disabled: z.boolean().optional(),
  assignments: z.array(CredentialAssignment).max(200).optional(), spendLimit: SpendLimit.optional(),
})
export const ReplaceSecretBody = z.object({ sealed: SealedSecret })
export const LoginId = z.string().regex(/^[A-Za-z0-9_-]{16,64}$/)
/** what a sign-in in the browser connects: a ChatGPT plan (device code, `codex login --device-auth`) or a Claude
 * subscription (`claude setup-token`: an address to approve, then the code Claude shows is pasted back) */
export const CredentialLoginKind = z.enum(['chatgpt', 'anthropic-oauth'])
export type CredentialLoginKind = z.infer<typeof CredentialLoginKind>
export const StartCredentialLoginBody = z.object({
  /** absent = chatgpt (the first sign-in kind) */
  kind: CredentialLoginKind.default('chatgpt'),
  label: Label, assignments: z.array(CredentialAssignment).max(200).default([]), priority: z.number().int().min(0).max(1000).default(100),
  reconnectId: Uuid7.optional(),
  /** both are subscription kinds: true required */
  acknowledgedPlanNotice: z.literal(true),
})
/** starting → code (ChatGPT: url + code to enter there; Claude: url to approve, then a code to paste back) → checking
 * (Claude: the pasted code is being exchanged and the token checked) → done | failed | expired | cancelled */
export const CredentialLoginState = z.enum(['starting', 'code', 'checking', 'done', 'failed', 'expired', 'cancelled'])
export const CredentialLogin = z.object({
  loginId: LoginId, kind: CredentialLoginKind, state: CredentialLoginState,
  url: z.string().url().nullable(), code: z.string().max(20).nullable(), expiresAt: IsoTime,
  credential: Credential.nullable(), reason: z.string().nullable(),
  /** the person's own AI sign-in (not the team's): ordinary use, not the administrative interface (the server sends it
   * to every window of the person, server/src/realtime/hub.ts isAdminEvent). Absent: a team sign-in, or an older server */
  personal: z.literal(true).optional(),
})
export type CredentialLogin = z.infer<typeof CredentialLogin>
/** the code the Claude page shows after approval, sealed in the browser like a token (purpose credential.login-code) */
export const SubmitLoginCodeBody = z.object({ sealed: SealedSecret })
/** The 409 `params` when the token / key is already connected on this team. The owner and admins hold the secret they
 * pasted, so they hear where the copy is: a team connection (`team`, its label) or someone's personal connection
 * (`personal`, the person's id and name and its label). A member hears where only when it is their own connection (`own`);
 * otherwise only that it is connected on this team (`elsewhere`), never whose. Never any part of the secret. */
export const DuplicateCredentialParams = z.object({
  reason: z.literal('duplicate_credential'),
  where: z.enum(['team', 'personal', 'own', 'elsewhere']),
  credentialId: Uuid7.optional(), label: z.string().optional(), ownerId: z.string().optional(), ownerName: z.string().optional(),
  /** adding a team connection: the copy is a personal connection the owner can move to the team (send again with
   * `moveFrom: credentialId`; the sealed secret is the proof, no password) */
  movable: z.boolean().optional(),
})
export type DuplicateCredentialParams = z.infer<typeof DuplicateCredentialParams>
/** The 409/busy `params` of a sign-in start: a sign-in is already running (one at a time on a server). Everyone hears
 * `expiresAt`, when it ends at the latest (sooner when its browser goes away). The starter themselves (`mine`) also
 * get its `loginId` and `personal` (which door stops it), since their tab may be gone. The owner and admins (the admin
 * door) also hear whose it is (`starter`) and whether it is the team's or a member's own, so it can be stopped from
 * the dialog (DELETE /api/admin/credential-logins/:id works for any of them). A member never hears whose it is. */
export const LoginBusyParams = z.object({ reason: z.literal('login_busy'), expiresAt: IsoTime.optional(), mine: z.boolean().optional(), loginId: z.string().optional(), personal: z.boolean().optional(), starter: z.string().optional() })
export type LoginBusyParams = z.infer<typeof LoginBusyParams>
/** GET /api/me/credential-login-slot: whether the server's one sign-in slot is taken now, read every few seconds by a
 * dialog that was told it is busy, so its start button turns on by itself once it frees up. `expiresAt`: when the
 * running one ends at the latest. Nothing about whose it is. */
export const CredentialLoginSlot = z.object({ busy: z.boolean(), expiresAt: IsoTime.optional() })
export type CredentialLoginSlot = z.infer<typeof CredentialLoginSlot>
export const CredentialSettings = z.object({ memberOwn: z.boolean(), sharedSubscriptions: z.boolean() })
export const UpdateCredentialSettingsBody = CredentialSettings.partial().extend({
  /** Required when enabling shared subscriptions; not a grant of hosting/resale rights. */
  acknowledgedSharedSubscriptionRisk: z.boolean().optional(),
})
export const MyCredentialsResponse = z.object({ allowed: z.boolean(), allowedKinds: z.array(CredentialKind), items: z.array(Credential), anthropicGateway: z.object({ label: z.string() }).nullable().optional() })
export const CreateMyCredentialBody = CreateCredentialBody.omit({ assignments: true, priority: true, moveFrom: true })
export const StartMyLoginBody = StartCredentialLoginBody.omit({ assignments: true, priority: true })

/** Stream A (onboarding): can I use AI now, and what can I do if not. `requested`: I already asked the owner. */
export const AiAccessResponse = z.object({
  usable: z.boolean(), action: z.enum(['connect_team', 'connect_own', 'ask_owner']), requested: z.boolean(),
  /** "Trina isn't ready yet": this member told the owner(s) and admins within AI_NOT_READY_WINDOW_MS (POST
   * /api/me/ai-not-ready/tell), so [Tell an admin] reads "Told" after a reload too. The server's own limit record; only
   * the asker's own; never for the owner or an admin; older servers omit it */
  notReadyTold: z.boolean().optional(),
  /** not usable, but only because the AI accounts this person uses are at a usage limit that ends by itself: the
   * earliest time one works again (ISO). The screens then say nothing about connecting an AI (one is connected); a
   * failed answer says until when (chat error usage_used_up). Absent otherwise and from older servers */
  limitedUntil: z.string().optional(),
  /** the owner and admins only: the ways the team may connect an AI (the kinds this server allows, the gateway's name,
   * whether a shared subscription is allowed), for the connect dialog without reading Admin's list. Older servers omit it */
  teamWays: z.object({ allowedKinds: z.array(CredentialKind), anthropicGateway: z.object({ label: z.string() }).nullable(), sharedSubscriptions: z.boolean() }).optional(),
})
export type AiAccessResponse = z.infer<typeof AiAccessResponse>
export const AiAccessRequestResponse = z.object({ requested: z.literal(true), already: z.boolean() })
/** "Trina isn't ready yet" (the AI cannot start, chat error engine_missing): a member told the owner(s) and admins.
 * `already`: they were told within the last hour (AI_NOT_READY_WINDOW_MS), so nothing was sent now. */
export const AiNotReadyTellResponse = z.object({ told: z.literal(true), already: z.boolean() })
/** one "tried to use Trina but it isn't set up yet" notice per member in this time (the server's limit) */
export const AI_NOT_READY_WINDOW_MS = 3600_000
export const CREDENTIALS = {
  getAiAccess: endpoint({ method: 'GET', path: '/api/me/ai-access', auth: 'user', owner: 'A', response: AiAccessResponse, summary: 'Can I use AI now, which button fits me (connect for the team / connect my own / ask the owner), did I already ask, and did I already tell an admin that Trina is not ready (within the hour).' }),
  requestAiAccess: endpoint({ method: 'POST', path: '/api/me/ai-access/request', auth: 'user', owner: 'A', response: AiAccessRequestResponse, summary: 'Tell the owner(s) and admins I have no AI connection: one inbox notice per owner or admin, a second ask changes nothing. Not for the owner or an admin, nor for someone who can use AI.' }),
  tellAiNotReady: endpoint({ method: 'POST', path: '/api/me/ai-not-ready/tell', auth: 'user', owner: 'A', response: AiNotReadyTellResponse, summary: 'Trina is not ready yet (the AI cannot start): tell the owner(s) and admins with one inbox notice each, at most once an hour per member. Not for the owner or an admin.' }),
  listCredentials: endpoint({ method: 'GET', path: '/api/admin/credentials', auth: 'admin', owner: 'A', response: CredentialsResponse, summary: 'AI connections of the team (and that members have their own), with state and this month\'s use. Never a secret.' }),
  createCredential: endpoint({ method: 'POST', path: '/api/admin/credentials', auth: 'admin', owner: 'A', stepUp: 'exempt-ai', status: 201, body: CreateCredentialBody, response: Credential, summary: 'Add a Claude subscription token or an API key (sealed in the browser); checked without spending tokens. Already connected: 409 saying where (DuplicateCredentialParams); with moveFrom, a member\'s personal copy moves to the team.' }),
  updateCredential: endpoint({ method: 'PATCH', path: '/api/admin/credentials/:id', auth: 'admin', owner: 'A', body: UpdateCredentialBody, response: Credential, summary: 'Rename, order, switch off, assign to groups / people, monthly limit.' }),
  replaceCredentialSecret: endpoint({ method: 'POST', path: '/api/admin/credentials/:id/secret', auth: 'admin', owner: 'A', body: ReplaceSecretBody, response: Credential, summary: 'Put a new token / key on an existing connection (same kind).' }),
  deleteCredential: endpoint({ method: 'DELETE', path: '/api/admin/credentials/:id', auth: 'admin', owner: 'A', response: empty, status: 204, summary: 'Remove a connection (usage history stays).' }),
  checkCredential: endpoint({ method: 'POST', path: '/api/admin/credentials/:id/check', auth: 'admin', owner: 'A', stepUp: 'exempt-ai', response: CheckCredentialResponse, summary: 'Check a connection again now, without spending tokens; says what it found (check.outcome: ok, refused, unclear, with a reason).' }),
  startCredentialLogin: endpoint({ method: 'POST', path: '/api/admin/credential-logins', auth: 'admin', owner: 'A', stepUp: 'exempt-ai', status: 202, body: StartCredentialLoginBody, response: CredentialLogin, summary: 'Start a ChatGPT (device code) or Claude (setup-token) sign-in for the team; progress on WebSocket credential.login.' }),
  getCredentialLogin: endpoint({ method: 'GET', path: '/api/admin/credential-logins/:id', auth: 'admin', owner: 'A', stepUp: 'exempt-ai', response: CredentialLogin, summary: 'State of a sign-in this person started (the owner or an admin; no one else can read it).' }),
  cancelCredentialLogin: endpoint({ method: 'DELETE', path: '/api/admin/credential-logins/:id', auth: 'admin', owner: 'A', stepUp: 'exempt-ai', response: empty, status: 204, summary: 'Stop a sign-in: the person who started it, or the owner or an admin for any (also a member\'s own, who is told). Only one runs at a time; a start while one runs answers 409 with LoginBusyParams.' }),
  submitCredentialLoginCode: endpoint({ method: 'POST', path: '/api/admin/credential-logins/:id/code', auth: 'admin', owner: 'A', stepUp: 'exempt-ai', body: SubmitLoginCodeBody, response: CredentialLogin, summary: 'The code Claude showed after approval (sealed), for a Claude sign-in this person started.' }),
  updateCredentialSettings: endpoint({ method: 'PATCH', path: '/api/admin/credential-settings', auth: 'admin', stepUp: 'exempt-ai', owner: 'A', body: UpdateCredentialSettingsBody, response: CredentialSettings, summary: 'Personal connections and explicit shared-subscription consent.' }),
  sealingKey: endpoint({ method: 'GET', path: '/api/credentials/sealing-key', auth: 'user', owner: 'A', response: SealingKey, summary: 'Public key the browser seals a token / key with before sending it.' }),
  myCredentials: endpoint({ method: 'GET', path: '/api/me/credentials', auth: 'user', owner: 'A', response: MyCredentialsResponse, summary: 'My own AI connections (when the team allows them).' }),
  createMyCredential: endpoint({ method: 'POST', path: '/api/me/credentials', auth: 'user', owner: 'A', status: 201, body: CreateMyCredentialBody, response: Credential, summary: 'Add my own Claude token or API key; used for my turns first.' }),
  deleteMyCredential: endpoint({ method: 'DELETE', path: '/api/me/credentials/:id', auth: 'user', owner: 'A', response: empty, status: 204, summary: 'Remove one of my own connections.' }),
  startMyCredentialLogin: endpoint({ method: 'POST', path: '/api/me/credential-logins', auth: 'user', owner: 'A', status: 202, body: StartMyLoginBody, response: CredentialLogin, summary: 'Start my own ChatGPT or Claude sign-in.' }),
  getMyCredentialLogin: endpoint({ method: 'GET', path: '/api/me/credential-logins/:id', auth: 'user', owner: 'A', response: CredentialLogin, summary: 'State of my sign-in.' }),
  myCredentialLoginSlot: endpoint({ method: 'GET', path: '/api/me/credential-login-slot', auth: 'user', owner: 'A', response: CredentialLoginSlot, summary: 'Whether the one AI sign-in slot of this server is taken now (and until when at the latest), never whose. A start blocked by it reads this again until it is free.' }),
  cancelMyCredentialLogin: endpoint({ method: 'DELETE', path: '/api/me/credential-logins/:id', auth: 'user', owner: 'A', response: empty, status: 204, summary: 'Stop my sign-in.' }),
  submitMyCredentialLoginCode: endpoint({ method: 'POST', path: '/api/me/credential-logins/:id/code', auth: 'user', owner: 'A', body: SubmitLoginCodeBody, response: CredentialLogin, summary: 'The code Claude showed after approval (sealed), for my Claude sign-in.' }),
} as const
