// Cross-component service interfaces. Each component implements its service in its own folder and installs it in
// its route module's init() (ctx.services.x = ...). Until then the app runs with the fallbacks below, which refuse
// politely instead of pretending to work.
import type { Attachment, ClientKind, ConfirmDetail, ConnectionStatus, JobKind, Locale, Role, ServerEventInput } from '@mycel/shared/api'

/** Who is calling (set by the session middleware for every request). */
export interface AuthInfo {
  user: { id: string; username: string; name: string; role: Role; locale: Locale; mustChangePassword: boolean }
  /** expiresAt (ISO): when the session ends; the realtime hub closes the session's sockets then (no expiry: never) */
  session: { id: string; client: ClientKind; expiresAt?: string; tempLogin?: boolean
    /** a linked browser profile's side panel (chrome/panel.ts): the link's id. Such a session reaches only the panel's
     * endpoints (auth/panel-endpoints.ts) */
    panel?: string
    /** an owner's or admin's sign-in that has not passed a step-up yet (auth/mfa.ts): the administrative interface does
     * not answer it (http/route.ts enforceAuth, auth/mfa.ts canManage); everything else does */
    stepUpNeeded?: boolean }
  /** cookie: CSRF header required on state-changing requests; bearer: not */
  via: 'cookie' | 'bearer'
}

/** Facts about the request transport that handlers may need (never trust client headers for these). */
export interface RequestInfo {
  /** real client IP: TLS socket peer (office), relay OPEN-frame metadata (remote), CF-Connecting-IP of a request
   * through the office Cloudflare Tunnel (http/tunnel.ts); null when unknown */
  ip: string | null
  via: 'direct' | 'relay' | 'local' | 'test'
  /** direct: the port of the listener the request came in on (the loopback app port or the office TLS port) */
  port?: number | null
  /** direct: came from the internet through the office public address (config.tunnel, http/tunnel.ts) */
  tunnel?: boolean
  /** direct: came in on the office Tailscale listener (config.tailnet, office/tailscale.ts): a tailnet device, from
   * anywhere */
  tailnet?: boolean
}

/** Component A (server/src/auth/*). */
export interface SessionService {
  /** Read the session cookie / bearer token; null when absent, expired or revoked. Updates last_seen_at. A browser
   * profile's side-panel session (chrome/panel.ts) only with `panel` (deny by default: the contract routes the panel may
   * call and the realtime socket pass it). */
  resolve(req: Request, info: RequestInfo, o?: { panel?: boolean }): Promise<AuthInfo | null>
  /** owner-reauth endpoints: check the re-entered password (rate-limited like login) */
  verifyPassword(userId: string, password: string, info: RequestInfo): Promise<boolean>
  /** every re-check (auth/reauth.ts): the password, or, for an account without one, the id of a Google check this
   * session finished; wrong tries of either kind count on the person's re-check limit */
  verifyReauth(userId: string, sessionId: string, proof: { password: string } | { reauthFlow: string }, info: RequestInfo): Promise<boolean>
}

/**
 * A WebSocket that did not come through Bun.serve's upgrade: a browser WebSocket proxied by the relay as a stream
 * (component F, server/src/relay-client). Tab 4 "중계로 들어온 요청": the relay client wraps it as a RealtimeConn
 * (relay-client/realtime-conn.ts) and the realtime hub attaches it with RealtimeHub.attach exactly like a direct
 * upgrade (same cookie / Origin / ticket checks on `req`, same seq / resume rules); only keep-alive differs (the
 * relay pings the browser). The handshake is already complete when the hub sees it (subprotocol in `protocol`).
 */
export interface VirtualWebSocket {
  readonly protocol: string
  /** bytes queued for the client and not yet delivered (slow-client check, close 4408 like a direct socket) */
  readonly bufferedAmount: number
  readonly readyState: 'open' | 'closing' | 'closed'
  send(data: string | Uint8Array): void
  close(code?: number, reason?: string): void
  onMessage: ((data: string | Uint8Array) => void) | null
  onClose: ((code: number, reason: string) => void) | null
}

/** Component B (server/src/realtime/*). */
export interface RealtimeHub {
  /** Send to every open window of one person (adds seq/at, keeps it in the replay buffer). */
  publish(userId: string, ev: ServerEventInput): void
  /** For events whose visibility depends on the person (files.changed): build per connected-or-buffered user, null = skip. */
  publishEach(build: (userId: string) => ServerEventInput | null): void
  /** Send session.ended to every socket of a person, then close them (4401). */
  disconnectUser(userId: string, reason: 'logout' | 'password_changed' | 'disabled' | 'expired' | 'revoked'): void
  /** session.ended + close for the sockets of one session only (logout on one device, "sign out this device", the other sessions after
   * a password change). Optional: without it the session's sockets stay open until they reconnect. Added by A. */
  disconnectSession?(sessionId: string, reason: 'logout' | 'password_changed' | 'disabled' | 'expired' | 'revoked'): void
  /**
   * Drop the person's replay buffer, keeping their seq: a later resume from before this point gets `resync` and the
   * window reloads over REST. Called whenever the person's access changes (rules, groups, role, disabled, deleted),
   * so events filtered under the old access are never replayed under the new one.
   */
  forgetReplay(userId: string): void
  /**
   * Attach a WebSocket-like connection that did not come through Bun's upgrade (the relay client's virtual
   * sockets, tab 4 "중계로 들어온 요청"). `req` carries the original path (/api/ws?windowId=..), headers (cookie,
   * Origin, Sec-WebSocket-Protocol); the hub authenticates it exactly like a direct upgrade. On failure the
   * connection is closed with a WsClose code.
   */
  attach(conn: RealtimeConn, req: Request, info: RequestInfo): Promise<void>
  /** open connections of every person (F2 sleep: an open web, desktop or mobile app keeps the team awake). Optional. */
  openSockets?(): number
}

/** A server->client message channel (Bun ServerWebSocket, or a relay stream). */
export interface RealtimeConn {
  send(data: string): void
  close(code: number, reason?: string): void
  /** bytes queued but not yet sent (slow-client guard); 0 when unknown */
  bufferedAmount(): number
  /** WebSocket protocol ping; absent where the transport keeps itself alive (relay) */
  ping?(): void
  onMessage(fn: (data: string) => void): void
  /** called once when the connection closes; registering after it already closed calls `fn` right away */
  onClose(fn: () => void): void
}

/** Component C: chat attachments uploaded via POST /api/uploads or an upload session (users/<id>/.attachments/<chatId>/).
 * B turns them into turn inputs. */
export interface AttachmentStore {
  /** The caller's own attachments of this chat, in the order of `ids`; unknown / other people's ids are left out, and
   * so are team-file references the caller cannot read now (deleted, moved out of reach, access taken away). */
  get(userId: string, chatId: string, ids: string[]): Attachment[]
  /** Like get(), and which ids are the caller's own team-file references of this chat that are no longer available
   * to them (so the sender can be told to send without them). Optional for test doubles. */
  lookup?(userId: string, chatId: string, ids: string[]): { found: Attachment[]; unavailable: string[] }
  /** A message's attachments as `userId` may see them now: team-file references follow their file and are blanked
   * (unavailable: true, no name / path / size) when it is gone or no longer readable for them. Uploads unchanged.
   * Read-only. Optional for test doubles; without it, callers blank every team reference (fail closed). */
  view?(userId: string, atts: Attachment[]): Attachment[]
  /** A shared project chat's message as `viewer` may see it (chat/shared.ts): team-file references followed and checked
   * against the viewer's access whoever attached them; any other attachment only for its sender (`author`), else blanked.
   * Optional for test doubles; without it, every attachment of someone else is blanked. */
  viewAs?(viewer: string, author: string | null, atts: Attachment[]): Attachment[]
  /** For a turn: like view(), but `changed` means a different content (compared by hash when size or time differ,
   * computed once per version); `moved`: another path than when attached. */
  check?(userId: string, atts: Attachment[]): Promise<Attachment[]>
  /** A computer upload of the caller in this chat (users/<id>/.attachments/<chatId>/…, attached before the chat was
   * shared) as a reference to that file (source 'team'), so a shared chat takes it as a team file of the sender's own
   * folder: as the own-folder rule of a project chat says (no card in the asker's own project, else the read card), a copy kept with a chat shared with people (docs/decisions/
   * 20261126-shared-chat-everything.md). Anything else comes back as it is. Optional for test doubles. */
  asReference?(userId: string, chatId: string, a: Attachment): Promise<Attachment>
}

/** What a turn tool gets for one call (B builds it per turn). */
export interface TurnToolContext {
  turnId: string
  chatId: string
  userId: string
  /** the answer being written */
  messageId: string
  locale: Locale
  /** aborted when the turn is stopped / ends */
  signal: AbortSignal
  /** the turn's file-tool context (read hashes, write limits) for policy-checked file work */
  files: import('./files/service').ToolCtx
}
export type TurnToolContent = { type: 'text'; text: string } | { type: 'image'; data: string; mimeType: string }
export interface TurnToolResult {
  content: TurnToolContent[]
  isError?: boolean
  /** audit line for tool_events.summary (default: "<name> -> ok|error") */
  summary?: string
  /** pictures the call saved, shown under its step by the chat (tools/registry.ts ToolResult.stepImages) */
  stepImages?: { path: string; alt?: string; label?: string }[]
  /** a scheduled task the call made, shown on its step with Pause and Delete (tools/registry.ts ToolResult.stepScheduled) */
  stepScheduled?: { id: string; title: string; nextRunAt: string | null; quiet?: true }
  /** what the call came back with, beside its step's line (Step.outcome), and a service's error in its own words (the
   * step's detail, its secrets hidden): the person whose turn it is sees them, nobody else (ChatStore.viewSteps) */
  stepOutcome?: import('@mycel/shared/api').StepOutcome & { detail?: string }
  /** a connection this failed call used needs a new sign-in or key now (integrations/connections/tools.ts signInLost):
   * the chat raises its connect card (chat/reconnect-card.ts) */
  signInLost?: string
}
/**
 * A tool the engine can call besides the six file tools (as mcp__team__<name>). C registers make_file,
 * share_file, artifact, web_fetch; B registers remember, forget, ask_user and the browser tools.
 * Register in init(): (ctx.services.turnTools ??= []).push(tool)
 */
/** A tool's own words on the room card (TurnTool.card). */
export interface ToolCard { what: string; details: ConfirmDetail[] }

export interface TurnTool {
  name: string
  description: string
  /** JSON schema of the input (draft-7 object schema) */
  inputSchema: Record<string, unknown>
  /** offered to this turn? (default: always) */
  available?(t: { userId: string; chatId: string; browser: boolean }): boolean
  call(args: unknown, t: TurnToolContext): Promise<TurnToolResult>
  /** the step label under the answer ("AI PM · create_task"); default: shared/src/step-labels.ts by the tool name.
   * `bare`: the tool's words without the call's key input (a card's question, which lists every value itself) */
  label?(args: unknown, locale: Locale, o?: { bare?: boolean }): string
  /** the room card's words for a call (chat/turn.ts confirmRoomChange, after a room read), where the shared ones would
   * show its raw arguments (QA TC-233): what it does, for the card's question, and its details in words with the exact
   * call one click away (ConfirmDetail.exact). null: the shared words. Words only: it decides nothing */
  card?(args: unknown, locale: Locale): ToolCard | null
  /** a connection's tool (integrations/connections/tools.ts): does this call only read (true), or change something at
   * the service, where the tool asks on its own card (false)? Only the integrations provider's tools are taken at their
   * word (chat/tools.ts ChatToolSet.readsOnly) */
  readOnly?: boolean | ((args: unknown) => boolean)
  /** the connection a call changes something at (a write), else null (a read, or not a connection's tool): a scheduled
   * run that read a room skips the room card for it only when its task's card allowed it (chat/schedule-cover.ts) */
  sendsTo?(args: unknown): string | null
}

/**
 * Tools made for one person at the start of each turn (external-service connections: integrations/connections/
 * tools.ts), from saved data only (no network). `prompt`: a short section for the AI's instructions about them;
 * `context`: what a resumed session gets of it with every message instead (default: `prompt`), when the full section is
 * too long to repeat each turn (a resumed session keeps its first instructions).
 * Register in init(): (ctx.services.turnToolProviders ??= []).push(provider)
 */
export interface TurnToolProvider {
  name: string
  /** `seen`: outside content the prompt itself carries (a Slack thread asked from): put in the chat's read scope and
   * marked as outside content by the turn once its session starts (chat/turn.ts) */
  build(t: { userId: string; chatId: string; turnId: string; browser: boolean; desktop?: boolean; scheduled: boolean; shared?: SharedConnections; /** auto mode approves a card of this kind for this call now and
   * records it (chat/always-allow.ts autoAllow). Absent: never */ auto?: (kind: import('@mycel/shared/api').AutoKind, call?: { floorFree: boolean }) => boolean }): { tools: TurnTool[]; prompt?: string | null; context?: string | null; seen?: import('./chat/read-scope').ReadSource[] }
}

/**
 * A shared chat's turn (chat/turn.ts shared): its connection tools are built for the person whose turn it is, and every
 * call asks `confirm` before anything is fetched (docs/decisions/20261118-shared-chat-connections.md). Only the
 * integrations provider is built there; a provider that does not know this field is not.
 */
export interface SharedConnections {
  /** the asker's language (the screen names in the AI's instructions) */
  locale: Locale
  /** the people who see the chat now (the person of the turn included), read again at every call */
  audience(): string[]
  /** someone who sees the chat now is a guest: no team connection is offered or run (guests have connectors off) */
  guestHere(): boolean
  /** only the asker wrote in this chat and no guest is in it (chat/solo-chat.ts; docs/decisions/
   * 20261210-solo-project-chat-private-rules.md): changes at a service follow the private-chat rules (the connection's
   * own rule, Always, the explicit-ask skip, an earlier yes), and no notice comes before a call. Absent: never */
  solo?(): boolean
  /** Before a call: the people who see the chat but could not see what `sources` hold get the asker's card first (Allow
   * once / Always allow / "<connector> 전체 항상 허용" / Cancel; only the asker sees it), and what the call brings in joins
   * the answer's read record. `key`: the connection as it is now (version and account): "Allow" holds for that only. `bind`:
   * what the person's Always for good is bound to (tool-allow.ts sharedBind; docs/decisions/20261122-connector-always-allow.md). Never
   * covers a change at the service (its own card, gate). null: go on; else the refusal for the AI (nothing was fetched). */
  confirm(c: { id: string; key: string; name: string; sources: import('./chat/read-scope').ReadSource[]; bind?: string }): Promise<string | null>
  /** Team files the asker's call attaches (team-attach.ts), read by the chat's read check before they leave
   * (docs/decisions/20261126-shared-chat-own-tools.md): someone here who cannot open one of them gets the asker's file
   * read card first, and the files join the answer's read record. null: go on; else the refusal for the AI (nothing was
   * sent). `step`: the call's own step, which a no turns into the plain line that says why. */
  /** `step`: the tool whose step says why on a no; null for a sub-agent's call (TurnExec.runningStep finds only the
   * main AI's steps) */
  attach(paths: readonly string[], step: string | null): Promise<string | null>
}

export interface JobHandle {
  id: string
  signal: AbortSignal
  progress(p: number | null, message?: string | null): void
}
/** Component C (server/src/jobs/*). G uses it for backup / restore / update / export. */
export interface JobService {
  /** Create a job row (queued), run it in the background, publish job.progress / job.done. Returns the job id.
   * `discard` runs instead of `run` when the job never starts (canceled while queued, server shutting down): it
   * removes what was set aside for the job (a transcription's audio file). */
  start(o: { kind: JobKind; userId: string | null; run: (h: JobHandle) => Promise<unknown>; discard?: () => void }): string
  cancel(id: string): boolean
}

/** Component F (server/src/relay-client/*). G's /api/admin/connection reads it. */
export interface RelayStatusProvider {
  status(): ConnectionStatus
  /**
   * Move the team address to this server's key with the recovery code printed at registration (a restore on another
   * Mac, or a lost key file: state not_registered, detail 'recovery_needed'; `teamId` from the printed recovery sheet when this
   * server has no registration at all). Rejects with a message when the relay
   * refuses the code. Component G puts it behind an owner screen.
   */
  recover?(recoveryCode: string, teamId?: string): Promise<ConnectionStatus>
}

export interface Services {
  sessions: SessionService
  realtime: RealtimeHub
  jobs: JobService | null
  relay: RelayStatusProvider | null
  /** C (optional until C lands): attachment lookup for turn inputs */
  attachments?: AttachmentStore | null
  /** tools offered to engine turns besides the file tools (B, C) */
  turnTools?: TurnTool[]
  /** per-person tools built at the start of each turn (C: external-service connections) */
  turnToolProviders?: TurnToolProvider[]
  /** subscription mode: the model proxy once the engine core runs (diagnostics show its state) */
  modelProxy?: { readonly state: 'starting' | 'listening' | 'port_in_use' | 'stopped' } | null
}

/** Fallbacks before A and B land: nobody is signed in; events go nowhere. */
export const noSessions: SessionService = {
  async resolve() { return null },
  async verifyPassword() { return false },
  async verifyReauth() { return false },
}
export const nullRealtime: RealtimeHub = {
  publish() {}, publishEach() {}, disconnectUser() {}, disconnectSession() {}, forgetReplay() {},
  async attach(conn) { conn.close(1012, 'realtime not available') },
}
