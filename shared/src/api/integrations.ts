// External services the AI can use with a person's or the team's own credentials (docs/INTEGRATIONS.md): MCP servers
// (Notion, Linear, GitHub ... the service lists its tools) and plain HTTP APIs with a key (one `api_request` tool).
// Personal connections: made by a member in Settings, used only in that member's chats. Team connections: made by an
// admin, used by the people the admin chose (everyone / groups / people, like folder rules). Keys and OAuth tokens are
// write-only here: no response ever carries them (only `hasSecret`).
// Not the "connectors" of remote-mcp.ts: those are the other direction (claude.ai using this server's files).
import { z } from 'zod'
import { RecommendedTools } from './team-tools'
import { IsoTime } from './common'
import { binary, endpoint, empty, stream } from './endpoint'
import { TEAM_ICON_MAX_BYTES, TEAM_ICON_VERSION_RE } from '../team-icon'
import { LocalAppSpec, LocalIntegrationInput, LocalIntegrationPatch, LocalMcpSpec } from './local-apps'
import { SealedSecret } from './credentials'

/** mcp: an MCP server over https; http: a plain HTTP API with a key; local: an app on the person's own computer that the
 * desktop app runs (local-apps.ts; always the person's own connection, never a team one, a template or a request) */
export const IntegrationKind = z.enum(['mcp', 'http', 'local'])
export type IntegrationKind = z.infer<typeof IntegrationKind>
/** what a team connection, a template, a request and the address form take: a service on the internet only */
export const RemoteIntegrationKind = z.enum(['mcp', 'http'])
export type RemoteIntegrationKind = z.infer<typeof RemoteIntegrationKind>
export const IntegrationScope = z.enum(['personal', 'team'])
export type IntegrationScope = z.infer<typeof IntegrationScope>
/** none; bearer = "Authorization: Bearer <key>"; header = "<authHeader>: <key>"; oauth = sign in at the service (an MCP
 * server; an HTTP API with its own app, oauthClient) */
export const IntegrationAuth = z.enum(['none', 'bearer', 'header', 'oauth'])
export type IntegrationAuth = z.infer<typeof IntegrationAuth>
/** what the AI may do that changes something at the service: ask the person each time (default), allow, or refuse */
export const WritePolicy = z.enum(['ask', 'allow', 'deny'])
export type WritePolicy = z.infer<typeof WritePolicy>
export const IntegrationStatus = z.enum(['connected', 'needs_auth', 'error'])
export type IntegrationStatus = z.infer<typeof IntegrationStatus>

/** who may use a team connection in their chats (admins are not implied: they manage it, using it needs a rule) */
export const IntegrationAccess = z.object({
  everyone: z.boolean(),
  groups: z.array(z.string()).max(100),
  users: z.array(z.string()).max(500),
})
export type IntegrationAccess = z.infer<typeof IntegrationAccess>

/** the most tools the team server keeps of one MCP connection (every tool its service lists, up to this; a turn offers
 * the ones that do not fit an answer through find_tools / call_tool) */
export const INTEGRATION_TOOLS_MAX = 1000
/** what a server before the deferred tools kept of one MCP connection at most (100 tools, and 256,000 characters of
 * schemas: Higgsfield's list stopped at 46). A list of more can only have been cut by today's ceiling (1,000 tools or
 * 4,000,000 characters: at 33,000 characters a tool at most, that is past 120 tools), so only a list of at most this
 * many is "saved before; check again". */
export const INTEGRATION_TOOLS_OLD_MAX = 100

/** one tool an MCP server offers (from tools/list, saved when the connection is checked) */
export const IntegrationTool = z.object({
  name: z.string(),
  title: z.string().nullable(),
  description: z.string(),
  /** the server marked it read-only (MCP readOnlyHint): the AI may run it without asking */
  readOnly: z.boolean(),
  /** offered to the AI; whoever manages the connection turns single tools off (setIntegrationTool). A tool the service
   * adds later is on. Older servers omit it (every tool on). */
  enabled: z.boolean().optional(),
})
export type IntegrationTool = z.infer<typeof IntegrationTool>

const Slug = z.string().regex(/^[a-z0-9]{1,12}$/, 'lower-case letters and digits, at most 12')
const HeaderName = z.string().regex(/^[A-Za-z0-9-]{1,64}$/, 'a header name such as X-API-Key')
/** https only, no user name or password, no fragment; the server also refuses private, local and office addresses */
const ServiceUrl = z.string().url().max(2000)
  .refine((u) => { try { const x = new URL(u); return x.protocol === 'https:' && !x.username && !x.password && !x.hash } catch { return false } }, 'an https address without a user name, password or #')

/** Your own app at the service, for signing in where the service does not let apps register themselves (Google's MCP
 * servers, NAVER WORKS ...): the client ID and secret made in its console. An MCP server's sign-in and token addresses
 * are found from its address unless given here; an HTTP API needs both. scope: the scopes to ask for, separated by
 * spaces (an MCP server: left out = what the server lists, or none when both addresses are given). The secret is
 * write-only: a change without it keeps the stored one only with the same client ID, the same sign-in and token
 * addresses and the same service address. docs/INTEGRATIONS.md "Your own app". */
export const OAuthClientInput = z.object({
  clientId: z.string().trim().min(1).max(1000).regex(/^[^\s]+$/, 'no spaces'),
  clientSecret: z.string().min(1).max(4000).regex(/^[^\r\n\0]+$/, 'one line').optional(),
  authorizationUrl: ServiceUrl.optional(),
  tokenUrl: ServiceUrl.optional(),
  scope: z.string().trim().max(2000).regex(/^[^\r\n\0]*$/, 'one line').optional(),
}).strict().refine((v) => !v.authorizationUrl === !v.tokenUrl, { message: 'give both the sign-in and the token address, or neither', path: ['tokenUrl'] })
export type OAuthClientInput = z.infer<typeof OAuthClientInput>
/** what whoever manages the connection or template sees of its app: never the secret */
export const OAuthClientView = z.object({
  clientId: z.string(),
  authorizationUrl: z.string().nullable(),
  tokenUrl: z.string().nullable(),
  scope: z.string().nullable(),
  hasSecret: z.boolean(),
})
export type OAuthClientView = z.infer<typeof OAuthClientView>
/** sign-in at an HTTP API needs your own app with its addresses (there is nothing to find them from) */
const oauthFits = (v: { kind: RemoteIntegrationKind; auth: IntegrationAuth; oauthClient?: OAuthClientInput | null }) =>
  v.auth !== 'oauth' || v.kind === 'mcp' || !!v.oauthClient?.tokenUrl
const clientFits = (v: { auth?: IntegrationAuth; oauthClient?: OAuthClientInput | null }) => !v.oauthClient || v.auth === undefined || v.auth === 'oauth'
const OAUTH_HTTP = { message: 'sign-in at an API needs your own app with its sign-in and token addresses', path: ['oauthClient'] }
const CLIENT_OAUTH = { message: 'an app is for sign-in (oauth)', path: ['oauthClient'] }

/** An app on the computer as one of its owner's computers last found it (docs/decisions/20261201-device-facts-phase0.md):
 * key "c:<computer id>" or "os:<system>", the computer's plain name, its state and the reason's code. */
export const IntegrationDeviceState = z.object({
  key: z.string(),
  name: z.string(),
  os: z.enum(['mac', 'windows', 'linux', 'ios', 'android', 'chromeos']).nullable(),
  status: IntegrationStatus,
  reason: z.string().nullable(),
  /** the reason in words, as lastError says it */
  error: z.string().nullable(),
  checkedAt: z.string(),
})
export type IntegrationDeviceState = z.infer<typeof IntegrationDeviceState>

export const Integration = z.object({
  id: z.string(),
  scope: IntegrationScope,
  kind: IntegrationKind,
  name: z.string(),
  /** the part of the AI's tool names that names this connection (my_<slug>__… / team_<slug>__…, api_request's connection) */
  slug: z.string(),
  url: z.string(),
  auth: IntegrationAuth,
  /** the header that carries the key when auth is 'header' */
  authHeader: z.string().nullable(),
  /** a key or a signed-in account is stored (never shown) */
  hasSecret: z.boolean(),
  /** OAuth: the account the service said it is (when it says), for the person to recognise */
  account: z.string().nullable(),
  /** how to use this API, for the AI (http connections) */
  notes: z.string().nullable(),
  writePolicy: WritePolicy,
  status: IntegrationStatus,
  /** why the last check failed, in words a person can act on (never a secret or a raw server body) */
  lastError: z.string().nullable(),
  /** the code of why the last check failed ('timeout', 'refused', 'unreachable', …; server/src/integrations/connections/
   * text.ts Reason), so a page can say it in one line with the one next step for its reader. Older servers omit it. */
  lastErrorReason: z.string().nullable().optional(),
  /** status 'error' whose last check or call got no clear answer (an unexpected HTTP status, a timeout): "not checked
   * yet", never "not connected"; lastError says how it gets checked (an HTTP API by the AI's first real call). Absent
   * otherwise and on older servers (docs/decisions/20261129-connector-honest-status.md). */
  unconfirmed: z.literal(true).optional(),
  tools: z.array(IntegrationTool),
  /** how many tools the service offers when that is more than `tools` holds: over INTEGRATION_TOOLS_MAX, or a list
   * an older server saved (it kept 100 at most; checking the connection again saves them all); absent when `tools` is
   * all of them */
  toolsTotal: z.number().int().nonnegative().optional(),
  /** true: the service offers more than `toolsTotal` (the server stopped reading its list with pages left: the list it
   * keeps was full, or it read 20 pages or 16 MiB), how many more is not known: "1,000 of more than 1,000 tools" */
  toolsTotalMore: z.literal(true).optional(),
  /** how many tools the service listed that the last check left out because their input schema was too large to keep
   * even with its descriptions shortened; absent when none. An empty `tools` with this set is not "listed no tools" */
  toolsTooLarge: z.number().int().positive().optional(),
  toolsUpdatedAt: IsoTime.nullable(),
  /** team connections only (null for personal ones, and for people who may use but not manage it) */
  access: IntegrationAccess.nullable(),
  createdBy: z.object({ id: z.string(), name: z.string() }).nullable(),
  createdAt: IsoTime,
  updatedAt: IsoTime,
  lastUsedAt: IsoTime.nullable(),
  /** the caller may change or delete it (the owner of a personal one, an admin for a team one) */
  canManage: z.boolean(),
  /** a member's own connection made from an admin's template (its address, sign-in method and header are the
   * template's; the member changes only their key or sign-in and the write rule). Older servers omit it. */
  templateId: z.string().nullable().optional(),
  /** sign-in through your own app at the service (oauthClient), as whoever manages it sees it: never the secret. null
   * when the service registers the app itself, for people who only use it, and on a member's connection made from a
   * template (the template's app). Older servers omit it. */
  oauthClient: OAuthClientView.nullable().optional(),
  /** a team connection whose changes the caller chose to send without asking (Always allow on a write card, QA
   * TC-130): their own choice, not the team's rule; it still asks after the chat read something from outside. Older
   * servers omit it. */
  alwaysAllowedByMe: z.boolean().optional(),
  /** the caller's own connection, kept but not used in chats and not signed in again, while the team has "Members can
   * add their own connections" off (not one from a template, not a Google app). Absent otherwise and on older servers. */
  personalOff: z.literal(true).optional(),
  /** kind 'local': what runs on the computer, for its owner (never a setting's value: only their names). Older servers
   * omit it. */
  local: LocalAppSpec.optional(),
  /** kind 'local', for its owner: each computer's own state, newest check first (absent: none kept yet, older servers).
   * The desktop app shows its own computer's; `status` stays connected while any computer is */
  devices: z.array(IntegrationDeviceState).optional(),
  /** the service's icon of a connection that is not a listed service (docs/decisions/20261129-connector-icons.md): its
   * version, for GET /api/integrations/:id/icon?v=<version>; null: none (the letter tile). Older servers omit it. */
  iconVersion: z.string().regex(TEAM_ICON_VERSION_RE).nullable().optional(),
})
export type Integration = z.infer<typeof Integration>

/** PUT /api/integrations/:id/icon: the picture's type (PNG, JPEG or WebP; checked against its bytes) */
export const IntegrationIconQuery = z.object({ type: z.string().min(1).max(100) })
/** GET /api/integrations/:id/icon: the version the page asks for (cached for good when it is the current one) */
export const IntegrationIconGetQuery = z.object({ v: z.string().max(32).optional() })

const Name = z.string().trim().min(1).max(60)
const Notes = z.string().max(4000)
/** A new connection. slug: derived from the name when missing. secret: the key (auth bearer / header); write-only. */
export const IntegrationInput = z.object({
  kind: RemoteIntegrationKind,
  name: Name,
  slug: Slug.optional(),
  url: ServiceUrl,
  auth: IntegrationAuth,
  authHeader: HeaderName.nullable().optional(),
  secret: z.string().min(1).max(8000).optional(),
  notes: Notes.nullable().optional(),
  writePolicy: WritePolicy.default('ask'),
  /** team connections (admin endpoint) only */
  access: IntegrationAccess.optional(),
  /** sign-in through your own app at the service (auth oauth only; an HTTP API needs it) */
  oauthClient: OAuthClientInput.optional(),
}).refine(oauthFits, OAUTH_HTTP)
  .refine(clientFits, CLIENT_OAUTH)
  .refine((v) => v.auth !== 'header' || !!v.authHeader, { message: 'give the header name', path: ['authHeader'] })
export type IntegrationInput = z.infer<typeof IntegrationInput>

/** Changes. A new url (another origin or path) or auth drops the stored key / sign-in unless a new secret comes with it. */
export const IntegrationPatch = z.object({
  name: Name.optional(),
  url: ServiceUrl.optional(),
  auth: IntegrationAuth.optional(),
  authHeader: HeaderName.nullable().optional(),
  secret: z.string().min(1).max(8000).optional(),
  clearSecret: z.literal(true).optional(),
  notes: Notes.nullable().optional(),
  writePolicy: WritePolicy.optional(),
  access: IntegrationAccess.optional(),
  /** your own app at the service; null: back to the service's own registration (an MCP server). A new app drops the
   * sign-in. */
  oauthClient: OAuthClientInput.nullable().optional(),
})
export type IntegrationPatch = z.infer<typeof IntegrationPatch>

export const IntegrationFlow = z.object({
  flowId: z.string(),
  state: z.enum(['pending', 'exchanging', 'completed', 'failed', 'expired']),
  expiresAt: IsoTime,
  reason: z.string().nullable(),
})
export type IntegrationFlow = z.infer<typeof IntegrationFlow>

/** What a GitHub connection signed in through the server's GitHub App can reach (docs/INTEGRATIONS.md "GitHub"): the
 * accounts and organizations where the app is installed AND the signed-in person can see, as GitHub answers its
 * `GET /user/installations`. `repos`: the number of repositories chosen there, or null for "All repositories" (and for
 * an installation whose count GitHub did not give). `more`: GitHub listed more installations than are shown. Logins and
 * counts only, never repository names or tokens. `installUrl`: the app's installation page (null when the server does
 * not know its address). */
export const GitHubReach = z.object({
  installations: z.array(z.object({
    account: z.string().max(100),
    kind: z.enum(['user', 'organization']),
    all: z.boolean(),
    repos: z.number().int().nonnegative().nullable(),
  })).max(100),
  more: z.boolean(),
  installUrl: z.string().url().nullable(),
})
export type GitHubReach = z.infer<typeof GitHubReach>

export const IntegrationList = z.object({
  items: z.array(Integration),
  /** the team lets members add their own connections (TeamSettings.personalIntegrations) */
  personalAllowed: z.boolean(),
  /** the team lets members add apps on their own computer (TeamSettings.localApps, and personalAllowed). Older servers
   * omit it. */
  localAllowed: z.boolean().optional(),
  /** the tools the team recommends, first in Settings › Connectors (TeamSettings.recommendedTools, shared/src/api/
   * team-tools.ts); nothing is gated by it. Older servers omit it (none). */
  recommendedTools: RecommendedTools.optional(),
  /** GitHub (docs/INTEGRATIONS.md "GitHub"): whether this server holds a GitHub App, so Connect signs in at GitHub with
   * nothing to set up, and the app's installation page, where people choose the repositories it may see (null: the app
   * has no known address). Older servers omit it. */
  github: z.object({ ready: z.boolean(), installUrl: z.string().url().nullable() }).optional(),
  /** Microsoft 365 (docs/decisions/20261125-m365-connector.md): whether this server holds a Microsoft app, so Connect
   * signs in at Microsoft with nothing to set up. Older servers omit it. */
  microsoft: z.object({ ready: z.boolean() }).optional(),
})
export type IntegrationList = z.infer<typeof IntegrationList>

// ---------------- an admin asks a member to connect a service as their own ----------------
// The admin fills in the service (as for a team connection, without a key or who may use it); the member adds their own
// key or signs in, and it becomes the member's personal connection. The admin never sees the key: a request holds none,
// and the member's connection is theirs alone (docs/INTEGRATIONS.md "Asking a member to connect").

/** how long a request waits for its member */
export const INTEGRATION_REQUEST_DAYS = 7
/** waiting: the member has not answered yet; connected: the member saved their key or finished signing in (what they do
 * with their connection afterwards is theirs alone); declined by the member; withdrawn by an admin; expired unanswered */
export const IntegrationRequestState = z.enum(['waiting', 'connected', 'declined', 'withdrawn', 'expired'])
export type IntegrationRequestState = z.infer<typeof IntegrationRequestState>

const Person = z.object({ id: z.string(), name: z.string() })
export const IntegrationRequest = z.object({
  id: z.string(),
  kind: RemoteIntegrationKind,
  name: z.string(),
  url: z.string(),
  /** never 'none': the point of a request is the member's own key or sign-in */
  auth: IntegrationAuth,
  authHeader: z.string().nullable(),
  /** how to use this API, for the AI (http connections); the member's connection gets it */
  notes: z.string().nullable(),
  /** the member asked to connect it */
  user: Person,
  /** the admin who asked, in an admin's list only (null: that account is gone, or the member's own view, which never
   * names an admin: docs/DECISIONS.md "Admins are never named") */
  requestedBy: Person.nullable(),
  state: IntegrationRequestState,
  createdAt: IsoTime,
  expiresAt: IsoTime,
  /** when it was connected, declined or withdrawn */
  endedAt: IsoTime.nullable(),
  /** the address that opens it in the app (Settings › External services) for its member; the admin may copy and send it.
   * It is not a key: anyone else who opens it, admins included, finds nothing. */
  link: z.string(),
})
export type IntegrationRequest = z.infer<typeof IntegrationRequest>

/** What an admin asks a member to connect: the same service fields as a team connection, with no key, no write rule
 * (the member's own, as for any personal connection) and no access rule (a personal connection is its owner's only). */
export const IntegrationRequestInput = z.object({
  userId: z.string().min(1).max(200),
  kind: RemoteIntegrationKind,
  name: Name,
  url: ServiceUrl,
  auth: z.enum(['bearer', 'header', 'oauth']),
  authHeader: HeaderName.nullable().optional(),
  notes: Notes.nullable().optional(),
  // strict: a key (or anything else) sent with a request is refused, not quietly dropped
}).strict().refine((v) => v.auth !== 'oauth' || v.kind === 'mcp', { message: 'sign-in (oauth) is for MCP servers', path: ['auth'] })
  .refine((v) => v.auth !== 'header' || !!v.authHeader, { message: 'give the header name', path: ['authHeader'] })
export type IntegrationRequestInput = z.infer<typeof IntegrationRequestInput>

/** The member's answer: their key (auth bearer / header; write-only), or nothing for a sign-in (the app signs in next),
 * and what the AI may change there (ask or refuse: "allow" stays the team's choice). */
export const IntegrationRequestAnswer = z.object({
  secret: z.string().min(1).max(8000).optional(),
  writePolicy: WritePolicy.optional(),
}).strict()
export type IntegrationRequestAnswer = z.infer<typeof IntegrationRequestAnswer>

const RequestList = z.object({ items: z.array(IntegrationRequest) })

// ---------------- templates: an admin registers a service once, each member connects it as their own ----------------
// The admin fills in the service (as for a team connection, with who it is for, but without a key); each member it is
// for connects it with their own key or sign-in, and it becomes that member's own connection, used only in their
// chats with their key. The admin never sees a key; they see who it is for has connected it and when, and whose key
// stopped working (docs/INTEGRATIONS.md "Templates"). A new address, sign-in method or header on the template drops
// every member's key.

/** the most templates a team keeps */
export const INTEGRATION_TEMPLATES_MAX = 50

export const IntegrationTemplate = z.object({
  id: z.string(),
  kind: RemoteIntegrationKind,
  name: z.string(),
  url: z.string(),
  /** never 'none': the point of a template is each member's own key or sign-in */
  auth: z.enum(['bearer', 'header', 'oauth']),
  authHeader: z.string().nullable(),
  /** a note for the members, and how to use an API (the AI reads it in their chats) */
  notes: z.string().nullable(),
  /** who it is for (admins are not implied) */
  access: IntegrationAccess,
  /** the team's own app at the service that each member signs in through (never its secret); null: none. Older servers
   * omit it. */
  oauthClient: OAuthClientView.nullable().optional(),
  /** members who connected it with a key or sign-in now */
  connected: z.number().int().nonnegative(),
  createdBy: Person.nullable(),
  createdAt: IsoTime,
  updatedAt: IsoTime,
})
export type IntegrationTemplate = z.infer<typeof IntegrationTemplate>

export const IntegrationTemplateInput = z.object({
  kind: RemoteIntegrationKind,
  name: Name,
  url: ServiceUrl,
  auth: z.enum(['bearer', 'header', 'oauth']),
  authHeader: HeaderName.nullable().optional(),
  notes: Notes.nullable().optional(),
  // who sees it to connect with their own key; left out = the whole team (a template carries no key)
  access: IntegrationAccess.optional(),
  /** the team's own app at the service: each member signs in through it with their own account (auth oauth only; an
   * HTTP API needs it). Its secret stays on the server: members never see it, and the API shows them nothing of the app
   * (its client ID and scopes are in the sign-in address, as with any app). */
  oauthClient: OAuthClientInput.optional(),
  // strict: a key sent with a template is refused, not quietly dropped
}).strict().refine(oauthFits, OAUTH_HTTP)
  .refine(clientFits, CLIENT_OAUTH)
  .refine((v) => v.auth !== 'header' || !!v.authHeader, { message: 'give the header name', path: ['authHeader'] })
export type IntegrationTemplateInput = z.infer<typeof IntegrationTemplateInput>

/** A new address, sign-in method, header or app drops every member's connection made from it (they connect again). */
export const IntegrationTemplatePatch = z.object({
  name: Name.optional(),
  url: ServiceUrl.optional(),
  auth: z.enum(['bearer', 'header', 'oauth']).optional(),
  authHeader: HeaderName.nullable().optional(),
  notes: Notes.nullable().optional(),
  access: IntegrationAccess.optional(),
  /** the team's own app; null: none (an MCP server that registers apps itself) */
  oauthClient: OAuthClientInput.nullable().optional(),
}).strict()
export type IntegrationTemplatePatch = z.infer<typeof IntegrationTemplatePatch>

/** A template shared with me, and my connection made from it (null: not connected yet). */
export const MyIntegrationTemplate = z.object({
  id: z.string(),
  /** sent back when connecting: a template that changed since (its address above all) is refused with 409 */
  version: z.number().int().positive(),
  kind: RemoteIntegrationKind,
  name: z.string(),
  /** the address without its query (where my key or sign-in will go) */
  url: z.string(),
  auth: z.enum(['bearer', 'header', 'oauth']),
  authHeader: z.string().nullable(),
  notes: z.string().nullable(),
  /** always null: a member is never told which admin made it (docs/DECISIONS.md "Admins are never named"); kept so
   * older clients still read the list */
  createdBy: Person.nullable(),
  connection: Integration.nullable(),
})
export type MyIntegrationTemplate = z.infer<typeof MyIntegrationTemplate>

/** One person a template is for, as an admin sees them (Admin › MCP, a template's "N connected"): their name, and
 * whether they connected it with their own key or sign-in. Never a key, an address, a tool or anything the service
 * returned. stopped: their last check or call was refused for its key or sign-in (the connection's status
 * needs_auth); error: the service could not be reached or answered with an error. */
export const IntegrationTemplateMember = z.object({
  user: Person,
  state: z.enum(['connected', 'not_connected', 'stopped', 'error']),
  /** when they connected it (connected, stopped, error); null when not connected */
  since: IsoTime.nullable(),
})
export type IntegrationTemplateMember = z.infer<typeof IntegrationTemplateMember>

/** Connecting a template: my key (auth bearer / header; write-only), or nothing for a sign-in (the app signs in next),
 * what the AI may change there (ask or refuse), and the template's version as I saw it: 409 when it changed since, so
 * a key goes only where I agreed to send it. */
export const IntegrationTemplateAnswer = IntegrationRequestAnswer.extend({ version: z.number().int().positive() }).strict()
export type IntegrationTemplateAnswer = z.infer<typeof IntegrationTemplateAnswer>

// ---------------- programs on the team server (docs/decisions/20261206-paste-connect.md) ----------------
/** Settings › Connectors' "Paste a command or config" (web PasteProgram.tsx): one program the browser read with the
 * shared parser (shared/src/connect/program.ts), its command with each secret argument by name, and each value sealed in
 * the browser for 'integration.secret' on its own. 'team': an owner or admin from a stepped-up sign-in, for everyone. */
export const ProgramIntegrationInput = z.object({
  name: z.string().trim().min(1).max(60),
  spec: LocalMcpSpec,
  scope: z.enum(['personal', 'team']),
  values: z.array(z.object({ name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), sealed: SealedSecret })).max(40),
}).strict()
export type ProgramIntegrationInput = z.infer<typeof ProgramIntegrationInput>
/** What a program on the team server does now, for whoever manages it: running or stopped, and when it needs a look
 * (it stopped three times in 10 minutes) the end of what it wrote as errors, with every secret hidden. `log` is null
 * when there is none (it is kept in memory only: a server restart forgets it). */
export const ProgramState = z.object({ running: z.boolean(), log: z.string().nullable() })
export type ProgramState = z.infer<typeof ProgramState>

export const INTEGRATIONS = {
  listIntegrations: endpoint({ method: 'GET', path: '/api/integrations', auth: 'user', owner: 'C', response: IntegrationList, summary: 'My personal connections and the team connections I may use. Never a key or token.' }),
  createIntegration: endpoint({ method: 'POST', path: '/api/integrations', auth: 'user', owner: 'C', status: 201, body: IntegrationInput, response: Integration, summary: 'A personal connection (403 when the team turned personal connections off). Checked right away; status says how it went.' }),
  updateIntegration: endpoint({ method: 'PATCH', path: '/api/integrations/:id', auth: 'user', owner: 'C', body: IntegrationPatch, response: Integration, summary: 'Change a connection: the owner of a personal one, an admin for a team one. A new address drops the stored key.' }),
  deleteIntegration: endpoint({ method: 'DELETE', path: '/api/integrations/:id', auth: 'user', owner: 'C', response: empty, status: 204, summary: 'Delete a connection (OAuth: revocation is tried, the local tokens go first).' }),
  createLocalIntegration: endpoint({ method: 'POST', path: '/api/integrations/local', auth: 'user', owner: 'C', status: 201, body: LocalIntegrationInput, response: Integration, summary: 'An app on my own computer (docs/decisions/20261118-local-app-connectors.md): the command\'s shape only, never a setting\'s value. Always a personal connection; 403 when the team turned these or personal connections off. Checked right away through this desktop window (x-mycel-window), whose app asks once on the computer before it runs anything.' }),
  updateLocalIntegration: endpoint({ method: 'PATCH', path: '/api/integrations/:id/local', auth: 'user', owner: 'C', body: LocalIntegrationPatch, response: Integration, summary: 'Change what an app on my computer runs (its owner only). A new command asks again on the computer before it runs.' }),
  programsReady: endpoint({ method: 'GET', path: '/api/integrations/programs/ready', auth: 'user', owner: 'C', response: z.object({ ready: z.boolean() }), summary: 'Whether this team server can run programs as connectors now (its dev environment is installed and the team switch "Programs as connectors" is on). Never says why not.' }),
  createProgramIntegration: endpoint({ method: 'POST', path: '/api/integrations/programs', auth: 'user', owner: 'C', status: 201, body: ProgramIntegrationInput, response: Integration, summary: 'A program on the team server (an MCP server over stdio in its own sandbox), from Settings\' paste box: its command and each value sealed for integration.secret. personal: mine; team: an owner or admin from a stepped-up sign-in, for everyone. Checked right away (its tools). 403 when the team switch or members\' own connections are off; 503 when this server cannot run programs.' }),
  integrationProgram: endpoint({ method: 'GET', path: '/api/integrations/:id/program', auth: 'user', owner: 'C', response: ProgramState, summary: 'A program on the team server, for whoever manages it: running or stopped, and its error log (secrets hidden) while it needs a look. 404 for any other connection.' }),
  controlIntegrationProgram: endpoint({ method: 'POST', path: '/api/integrations/:id/program', auth: 'user', owner: 'C', body: z.object({ action: z.enum(['stop', 'restart']) }).strict(), response: Integration, summary: 'Stop a program on the team server now (it starts again at its next call), or restart it: stopped, "needs a look" cleared, started and checked again. Whoever manages it; audited.' }),
  refreshIntegration: endpoint({ method: 'POST', path: '/api/integrations/:id/refresh', auth: 'user', owner: 'C', body: z.object({}), response: Integration, summary: 'Check the connection now; MCP: save its current tool list.' }),
  // loopbackPort: the desktop app's one-time return address on 127.0.0.1 (DesktopBridge.signInReturn), used only from a
  // desktop session and only for a service that refuses the team's https address (Canva, Intercom, Square); loopback:
  // the sign-in goes through it (the app keeps it open, else closes it)
  authorizeIntegration: endpoint({ method: 'POST', path: '/api/integrations/:id/authorize', auth: 'user', owner: 'C', body: z.object({ loopbackPort: z.number().int().min(1024).max(65535).optional() }), response: z.union([z.object({ flowId: z.string(), authorizationUrl: z.string().url(), expiresAt: IsoTime, loopback: z.boolean().optional() }), z.object({ connected: z.literal(true) })]), summary: 'Start signing in at the service (OAuth with PKCE) in a browser window: an MCP server, or an API with your own app. From the desktop app, loopbackPort names its return address on this computer for services that take only that. `connected`: an MCP server that offers no sign-in and works without one; it is now a connection with no sign-in, and there is nothing to open.' }),
  githubReach: endpoint({ method: 'GET', path: '/api/integrations/:id/github-reach', auth: 'user', owner: 'C', query: z.object({ fresh: z.literal('1').optional() }).strict(), response: GitHubReach, summary: 'A GitHub connection signed in through the server\'s GitHub App: the accounts and organizations where the app is installed and the signed-in GitHub account can see (GitHub\'s own answer, read with the connection\'s token at api.github.com), and the app\'s installation page. Kept a minute; `fresh=1` asks GitHub again (after installing there). Someone who may use the connection; 404 for any other connection; 409 when it needs a sign-in; 503 when GitHub did not answer.' }),
  stopAlwaysAllow: endpoint({ method: 'DELETE', path: '/api/integrations/:id/always-allow', auth: 'user', owner: 'C', response: Integration, summary: 'Ask again before the AI changes something at a team connection: ends my own Always allow there (never the team\'s rule).' }),
  // the service icon of a connection that is not a listed service (server/src/integrations/connections/icon.ts)
  integrationIcon: endpoint({ method: 'GET', path: '/api/integrations/:id/icon', auth: 'user', owner: 'C', query: IntegrationIconGetQuery, response: stream(false), summary: 'The connection\'s service icon (a PNG found on the service\'s own website when it was saved, or uploaded), for people who see the connection; 404 when it has none (show the letter tile). Never fetched from outside on this request.' }),
  putIntegrationIcon: endpoint({ method: 'PUT', path: '/api/integrations/:id/icon', auth: 'user', owner: 'C', query: IntegrationIconQuery, body: binary(TEAM_ICON_MAX_BYTES), response: Integration, summary: 'Upload the connection\'s icon (whoever manages it): PNG, JPEG or WebP up to 1 MiB, 32–4096 px a side, stored as a square 256 px PNG; replaces a found one; audited.' }),
  deleteIntegrationIcon: endpoint({ method: 'DELETE', path: '/api/integrations/:id/icon', auth: 'user', owner: 'C', response: Integration, summary: 'Remove the connection\'s icon (whoever manages it): the letter tile shows, and the icon is not looked for again; audited.' }),
  setIntegrationTool: endpoint({ method: 'POST', path: '/api/integrations/:id/tools', auth: 'user', owner: 'C', body: z.object({ name: z.string().min(1).max(200), enabled: z.boolean() }).strict(), response: Integration, summary: 'Turn one tool of an MCP connection on or off for the AI (whoever manages the connection). New tools are on.' }),
  integrationFlow: endpoint({ method: 'GET', path: '/api/integrations/flows/:id', auth: 'user', owner: 'C', response: IntegrationFlow, summary: 'Poll a sign-in started by this same session.' }),
  cancelIntegrationFlow: endpoint({ method: 'DELETE', path: '/api/integrations/flows/:id', auth: 'user', owner: 'C', response: empty, status: 204, summary: 'Cancel a sign-in started by this same session that is still waiting: the service\'s answer to it is refused afterwards.' }),
  listTeamIntegrations: endpoint({ method: 'GET', path: '/api/admin/integrations', auth: 'admin', owner: 'C', stepUp: 'setup', response: z.object({ items: z.array(Integration), github: IntegrationList.shape.github, microsoft: IntegrationList.shape.microsoft }), summary: 'Every team connection, with who may use it.' }),
  createTeamIntegration: endpoint({ method: 'POST', path: '/api/admin/integrations', auth: 'admin', owner: 'C', stepUp: 'setup', status: 201, body: IntegrationInput, response: Integration, summary: 'A team connection; access says who may use it (default: nobody until set).' }),
  listIntegrationRequests: endpoint({ method: 'GET', path: '/api/integration-requests', auth: 'user', owner: 'C', response: RequestList, summary: 'Requests from admins to connect a service as my own connection, still waiting for me.' }),
  getIntegrationRequest: endpoint({ method: 'GET', path: '/api/integration-requests/:id', auth: 'user', owner: 'C', response: IntegrationRequest, summary: 'One request to me, in any state (404 for anyone else, admins included).' }),
  completeIntegrationRequest: endpoint({ method: 'POST', path: '/api/integration-requests/:id/complete', auth: 'user', owner: 'C', body: IntegrationRequestAnswer, response: Integration, summary: 'Connect it as my own connection, with my key, or made for signing in next (MCP OAuth: the request is connected when the sign-in finishes). Only the member it asks.' }),
  declineIntegrationRequest: endpoint({ method: 'POST', path: '/api/integration-requests/:id/decline', auth: 'user', owner: 'C', body: z.object({}), response: IntegrationRequest, summary: 'Decline a waiting request to me.' }),
  listTeamIntegrationRequests: endpoint({ method: 'GET', path: '/api/admin/integration-requests', auth: 'admin', owner: 'C', response: RequestList, summary: 'Requests admins sent to members, with their state. Never a key.' }),
  createIntegrationRequest: endpoint({ method: 'POST', path: '/api/admin/integration-requests', auth: 'admin', owner: 'C', status: 201, body: IntegrationRequestInput, response: IntegrationRequest, summary: 'Ask a member to connect a service as their own connection (a notice and a link for them; waits 7 days).' }),
  listIntegrationTemplates: endpoint({ method: 'GET', path: '/api/integration-templates', auth: 'user', owner: 'C', response: z.object({ items: z.array(MyIntegrationTemplate) }), summary: 'Templates an admin shared with me, each with my connection made from it (or null). Never a key.' }),
  connectIntegrationTemplate: endpoint({ method: 'POST', path: '/api/integration-templates/:id/connect', auth: 'user', owner: 'C', body: IntegrationTemplateAnswer, response: Integration, summary: 'Connect a template shared with me as my own connection, with my key, or made for signing in next (MCP OAuth). Again with a key: replaces my key. 404 when it is not shared with me; 409 when it changed since the version I send.' }),
  listTeamIntegrationTemplates: endpoint({ method: 'GET', path: '/api/admin/integration-templates', auth: 'admin', owner: 'C', response: z.object({ items: z.array(IntegrationTemplate) }), summary: 'Every template, with who it is for and how many members connected it. Never a key.' }),
  createIntegrationTemplate: endpoint({ method: 'POST', path: '/api/admin/integration-templates', auth: 'admin', owner: 'C', status: 201, body: IntegrationTemplateInput, response: IntegrationTemplate, summary: 'Register a service once for the team; each member it is for connects it with their own key or sign-in.' }),
  updateIntegrationTemplate: endpoint({ method: 'PATCH', path: '/api/admin/integration-templates/:id', auth: 'admin', owner: 'C', body: IntegrationTemplatePatch, response: IntegrationTemplate, summary: 'Change a template. A new address, sign-in method, header or app deletes every member\'s connection made from it (and its key); they connect again. The address may not have a query (a key there would reach every member).' }),
  listIntegrationTemplateMembers: endpoint({ method: 'GET', path: '/api/admin/integration-templates/:id/members', auth: 'admin', owner: 'C', response: z.object({ items: z.array(IntegrationTemplateMember) }), summary: 'Who a template is for, each with whether they connected it and when, or whether their key stopped working. Names and states only: never a key, an address or service data.' }),
  deleteIntegrationTemplate: endpoint({ method: 'DELETE', path: '/api/admin/integration-templates/:id', auth: 'admin', owner: 'C', response: empty, status: 204, summary: 'Delete a template and every member\'s connection made from it (OAuth: revocation is tried, the local tokens go first).' }),
  withdrawIntegrationRequest: endpoint({ method: 'POST', path: '/api/admin/integration-requests/:id/withdraw', auth: 'admin', owner: 'C', body: z.object({}), response: IntegrationRequest, summary: 'Withdraw a waiting request.' }),
} as const
