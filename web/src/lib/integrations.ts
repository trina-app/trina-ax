// External-service connections (Settings > External services, Admin > External services): the add / edit form as plain
// data, its checks (the same limits as shared/src/api/integrations.ts, so most mistakes show before anything is sent),
// the request bodies it becomes, and the checks on what the server sends back (the sign-in address).
// Keys are write-only: the form only ever holds a key the person is typing now; a stored one is `hasSecret`.
import { ApiError, ERROR_MESSAGES, INTEGRATION_TOOLS_OLD_MAX, type Integration, type IntegrationAccess, type IntegrationAuth, type IntegrationDeviceState, type IntegrationInput, type RemoteIntegrationKind as IntegrationKind, type IntegrationPatch, type IntegrationRequestInput, type IntegrationRequestState, type IntegrationStatus, type IntegrationTemplate, type OAuthClientInput, type OAuthClientView, type WritePolicy } from '@mycel/shared/api'
import type { MessageKey } from '../i18n'
import { desktop } from './desktop'

/** how the connection proves who it is: sign in at the service (an API: with your own app), a key, or nothing */
export type SignInMethod = 'oauth' | 'key' | 'none'
/** where a key goes: "Authorization: Bearer <key>" or "<header name>: <key>" */
export type HeaderChoice = 'bearer' | 'custom'
/** editing a connection that has a stored key: keep it, type a new one, or remove it */
export type KeyAction = 'keep' | 'replace' | 'remove'

export interface IntegrationForm {
  kind: IntegrationKind
  name: string
  url: string
  method: SignInMethod
  header: HeaderChoice
  headerName: string
  /** a key typed now (never a stored one) */
  secret: string
  keyAction: KeyAction
  notes: string
  writePolicy: WritePolicy
  /** team connections only (null: a personal one) */
  access: IntegrationAccess | null
  /** sign in through your own app at the service (docs/INTEGRATIONS.md "Your own app"): an MCP server that does not
   * register apps itself (Google's); an API always signs in this way */
  ownApp: boolean
  clientId: string
  /** a client secret typed now (never a stored one) */
  clientSecret: string
  /** a stored client secret: keep it, or type a new one */
  clientSecretAction: 'keep' | 'replace'
  /** the app's sign-in and token addresses (an API; an MCP server finds them from its address) */
  authUrl: string
  tokenUrl: string
  /** the scopes to ask for, separated by spaces */
  scope: string
}

export type FormField = 'name' | 'url' | 'method' | 'headerName' | 'secret' | 'notes' | 'writePolicy' | 'access' | 'clientId' | 'clientSecret' | 'authUrl' | 'tokenUrl' | 'scope'
export type FormErrors = Partial<Record<FormField, MessageKey>>

export const NAME_MAX = 60
export const URL_MAX = 2000
export const SECRET_MAX = 8000
export const NOTES_MAX = 4000
export const CLIENT_ID_MAX = 1000
export const CLIENT_SECRET_MAX = 4000
export const SCOPE_MAX = 2000
const HEADER_RE = /^[A-Za-z0-9-]{1,64}$/

export const methodsFor = (kind: IntegrationKind): SignInMethod[] => (kind === 'mcp' ? ['oauth', 'key', 'none'] : ['key', 'oauth', 'none'])

/** the form's own-app fields filled from a stored app (none: empty) */
const appFields = (c: OAuthClientView | null | undefined, kind: IntegrationKind, auth: IntegrationAuth) => ({
  ownApp: !!c || (kind === 'http' && auth === 'oauth'),
  clientId: c?.clientId ?? '',
  clientSecret: '',
  clientSecretAction: 'keep' as const,
  authUrl: c?.authorizationUrl ?? '',
  tokenUrl: c?.tokenUrl ?? '',
  scope: c?.scope ?? '',
})

export const NOBODY: IntegrationAccess = { everyone: false, groups: [], users: [] }

export function emptyForm(kind: IntegrationKind = 'mcp', access: IntegrationAccess | null = null): IntegrationForm {
  return { kind, name: '', url: '', method: kind === 'mcp' ? 'oauth' : 'key', header: 'bearer', headerName: '', secret: '', keyAction: 'keep', notes: '', writePolicy: 'ask', access, ...appFields(null, kind, 'none') }
}

/** the form for editing `i` (no key in it: a stored key stays on the server) */
export function formFrom(i: Integration): IntegrationForm {
  // an app on the computer is never edited here (it has no address, key or sign-in): its own page changes it
  const kind = i.kind === 'local' ? 'mcp' : i.kind
  return {
    kind,
    name: i.name,
    url: i.url,
    method: i.auth === 'oauth' ? 'oauth' : i.auth === 'none' ? 'none' : 'key',
    header: i.auth === 'header' ? 'custom' : 'bearer',
    headerName: i.authHeader ?? '',
    secret: '',
    keyAction: 'keep',
    notes: i.notes ?? '',
    writePolicy: i.writePolicy,
    access: i.scope === 'team' ? i.access ?? NOBODY : null,
    ...appFields(i.oauthClient, kind, i.auth),
  }
}

/** the form for editing an admin's template (never a key: each member adds their own) */
export function formFromTemplate(t: IntegrationTemplate): IntegrationForm {
  return {
    kind: t.kind,
    name: t.name,
    url: t.url,
    method: t.auth === 'oauth' ? 'oauth' : 'key',
    header: t.auth === 'header' ? 'custom' : 'bearer',
    headerName: t.authHeader ?? '',
    secret: '',
    keyAction: 'keep',
    notes: t.notes ?? '',
    writePolicy: 'ask',
    access: t.access,
    ...appFields(t.oauthClient, t.kind, t.auth),
  }
}

/** another kind: an API starts with a key (most take one); sign-in there is a choice, always with your own app */
export function withKind(f: IntegrationForm, kind: IntegrationKind): IntegrationForm {
  const method = kind === 'http' && f.method === 'oauth' ? 'key' : methodsFor(kind).includes(f.method) ? f.method : 'key'
  // back to an MCP server: its own app is chosen only when one was filled in
  return { ...f, kind, method, ownApp: kind === 'http' ? true : f.kind === 'mcp' ? f.ownApp : !!f.clientId.trim() }
}

/** sign-in goes through your own app: an API always, an MCP server when chosen */
export const usesApp = (f: Pick<IntegrationForm, 'method' | 'kind' | 'ownApp'>) => f.method === 'oauth' && (f.kind === 'http' || f.ownApp)

/** The stored client secret stays with this form (the server's rule, service.ts appAfter): the same client ID, the
 * same sign-in and token addresses and the same service address (`storedUrl`), also when the app's addresses are given.
 * Else it goes, and a secret has to be typed again. */
export function storedSecretStays(f: IntegrationForm, stored: OAuthClientView | null | undefined, storedUrl?: string): boolean {
  return !!stored?.hasSecret && stored.clientId === f.clientId.trim() && (stored.authorizationUrl ?? '') === f.authUrl.trim()
    && (stored.tokenUrl ?? '') === f.tokenUrl.trim() && (storedUrl === undefined || f.url.trim() === storedUrl)
}
const typedClientSecret = (f: IntegrationForm, stored?: OAuthClientView | null, storedUrl?: string) =>
  usesApp(f) && f.clientSecret.trim() && (!storedSecretStays(f, stored, storedUrl) || f.clientSecretAction === 'replace') ? f.clientSecret.trim() : undefined

/** the own app as the API takes it (the secret only when one was typed now) */
export function appInput(f: IntegrationForm, stored?: OAuthClientView | null, storedUrl?: string): OAuthClientInput {
  const secret = typedClientSecret(f, stored, storedUrl)
  return {
    clientId: f.clientId.trim(),
    ...(secret ? { clientSecret: secret } : {}),
    ...(f.authUrl.trim() && f.tokenUrl.trim() ? { authorizationUrl: f.authUrl.trim(), tokenUrl: f.tokenUrl.trim() } : {}),
    ...(f.scope.trim() ? { scope: f.scope.trim() } : {}),
  }
}

/** The own-app part of a change: undefined when it stays, null when it goes (back to the service's own registration),
 * else the app. Another ID, secret, address or scope drops the sign-in (the server does it). */
export function appPatch(f: IntegrationForm, stored: OAuthClientView | null | undefined, storedUrl?: string): OAuthClientInput | null | undefined {
  if (!usesApp(f)) return stored && f.method === 'oauth' ? null : undefined
  const next = appInput(f, stored, storedUrl)
  const same = !!stored && stored.clientId === next.clientId && (stored.authorizationUrl ?? undefined) === next.authorizationUrl
    && (stored.tokenUrl ?? undefined) === next.tokenUrl && (stored.scope ?? undefined) === next.scope && !next.clientSecret
  return same ? undefined : next
}

export function authOf(f: Pick<IntegrationForm, 'method' | 'header'>): IntegrationAuth {
  return f.method === 'oauth' ? 'oauth' : f.method === 'none' ? 'none' : f.header === 'custom' ? 'header' : 'bearer'
}

/** what is wrong with a service address, like the contract: https, no user name or password, no #, not too long */
export function urlProblem(value: string): MessageKey | null {
  const v = value.trim()
  if (!v) return 'integrations.error.url'
  if (v.length > URL_MAX) return 'integrations.error.urlLong'
  let u: URL
  try {
    u = new URL(v)
  } catch {
    return 'integrations.error.url'
  }
  if (u.protocol !== 'https:' || !u.hostname) return 'integrations.error.url'
  if (u.username || u.password || u.hash || v.includes('#')) return 'integrations.error.urlParts'
  return null
}

/** the change drops the stored key or sign-in (the server does it: a key must never follow a connection elsewhere) */
export function dropsSecret(f: IntegrationForm, original?: Integration): boolean {
  return !!original && original.hasSecret && (f.url.trim() !== original.url || authOf(f) !== original.auth
    // another own app: the sign-in was made with the old one (a member's connection made from a template has none)
    || (original.auth === 'oauth' && !original.templateId && appPatch(f, original.oauthClient, original.url) !== undefined))
}

/** a key has to be typed before saving */
export function needsKey(f: IntegrationForm, original?: Integration): boolean {
  if (f.method !== 'key' || (original && f.keyAction === 'remove')) return false
  return !original || !original.hasSecret || dropsSecret(f, original) || f.keyAction === 'replace'
}

/** `storedApp`: a template's app and address being edited (a connection's come with `original`) */
export function validate(f: IntegrationForm, original?: Integration, storedApp?: { app: OAuthClientView | null | undefined; url: string }): FormErrors {
  const e: FormErrors = {}
  const name = f.name.trim()
  if (!name) e.name = 'integrations.error.name'
  else if (name.length > NAME_MAX) e.name = 'integrations.error.nameLong'
  const url = urlProblem(f.url)
  if (url) e.url = url
  if (!methodsFor(f.kind).includes(f.method)) e.method = 'integrations.error.field'
  if (f.method === 'key' && f.header === 'custom' && !HEADER_RE.test(f.headerName.trim())) e.headerName = 'integrations.error.header'
  const secret = f.secret.trim()
  if (needsKey(f, original) && !secret) e.secret = 'integrations.error.key'
  else if (secret.length > SECRET_MAX) e.secret = 'integrations.error.keyLong'
  if (f.kind === 'http' && f.notes.length > NOTES_MAX) e.notes = 'integrations.error.notes'
  if (usesApp(f) && !original?.templateId) {
    const id = f.clientId.trim()
    if (!id || /\s/.test(id) || id.length > CLIENT_ID_MAX) e.clientId = 'integrations.error.clientId'
    if (f.clientSecret.length > CLIENT_SECRET_MAX) e.clientSecret = 'integrations.error.keyLong'
    else if (/[\r\n]/.test(f.clientSecret)) e.clientSecret = 'integrations.error.field'
    // the same app at another address: its stored secret does not follow (storedSecretStays), so it is asked for again
    const stored = original ? original.oauthClient : storedApp?.app
    if (stored?.hasSecret && stored.clientId === id && !f.clientSecret.trim() && !storedSecretStays(f, stored, original?.url ?? storedApp?.url)) e.clientSecret = 'integrations.error.clientSecretAgain'
    if (f.scope.length > SCOPE_MAX || /[\r\n]/.test(f.scope)) e.scope = 'integrations.error.scope'
    // an API has nothing to find its sign-in from; an MCP server's addresses are both given or both found
    if (f.kind === 'http' || f.authUrl.trim() || f.tokenUrl.trim()) {
      const a = urlProblem(f.authUrl), t = urlProblem(f.tokenUrl)
      if (a) e.authUrl = a
      if (t) e.tokenUrl = t
    }
  }
  return e
}

const notesOf = (f: IntegrationForm) => (f.kind === 'http' ? f.notes.trim() || null : null)
const headerOf = (f: IntegrationForm) => (authOf(f) === 'header' ? f.headerName.trim() : null)
const typedKey = (f: IntegrationForm) => (f.method === 'key' && f.keyAction !== 'remove' && f.secret.trim() ? f.secret.trim() : undefined)

/** the body of a new connection */
export function toInput(f: IntegrationForm): IntegrationInput {
  const secret = typedKey(f)
  return {
    kind: f.kind,
    name: f.name.trim(),
    url: f.url.trim(),
    auth: authOf(f),
    authHeader: headerOf(f),
    ...(secret ? { secret } : {}),
    notes: notesOf(f),
    writePolicy: f.writePolicy,
    ...(f.access ? { access: normalAccess(f.access) } : {}),
    ...(usesApp(f) ? { oauthClient: appInput(f) } : {}),
  }
}

/** only what changed; an empty object when nothing did */
export function toPatch(f: IntegrationForm, original: Integration): IntegrationPatch {
  const p: IntegrationPatch = {}
  const name = f.name.trim()
  if (name !== original.name) p.name = name
  const url = f.url.trim()
  if (url !== original.url) p.url = url
  const auth = authOf(f)
  if (auth !== original.auth) p.auth = auth
  const header = headerOf(f)
  if (header !== (original.authHeader ?? null)) p.authHeader = header
  const secret = typedKey(f)
  if (secret && (needsKey(f, original) || f.keyAction === 'replace')) p.secret = secret
  if (f.method === 'key' && f.keyAction === 'remove' && original.hasSecret && !dropsSecret(f, original)) p.clearSecret = true
  const notes = notesOf(f)
  if (original.kind === 'http' && notes !== (original.notes ?? null)) p.notes = notes
  if (f.writePolicy !== original.writePolicy) p.writePolicy = f.writePolicy
  if (original.scope === 'team' && f.access && !sameAccess(f.access, original.access ?? NOBODY)) p.access = normalAccess(f.access)
  // a member's connection made from a template signs in through the template's app
  if (!original.templateId) {
    const app = appPatch(f, original.oauthClient, original.url)
    if (app !== undefined && (app !== null || original.oauthClient)) p.oauthClient = app
  }
  return p
}

/** "everyone" needs no list; lists without repeats */
export function normalAccess(a: IntegrationAccess): IntegrationAccess {
  return a.everyone ? { everyone: true, groups: [], users: [] } : { everyone: false, groups: [...new Set(a.groups)], users: [...new Set(a.users)] }
}

export function sameAccess(a: IntegrationAccess, b: IntegrationAccess): boolean {
  const x = normalAccess(a), y = normalAccess(b)
  const same = (p: string[], q: string[]) => p.length === q.length && [...p].sort().every((v, i) => v === [...q].sort()[i])
  return x.everyone === y.everyone && same(x.groups, y.groups) && same(x.users, y.users)
}

/** the rule lets this person use the connection in their own chats (admins are not implied) */
export function covers(a: IntegrationAccess | null, person: { id: string; groupIds: string[] }): boolean {
  if (!a) return false
  return a.everyone || a.users.includes(person.id) || a.groups.some((g) => person.groupIds.includes(g))
}

export const isEmptyAccess = (a: IntegrationAccess) => !a.everyone && !a.groups.length && !a.users.length

/** Who may use a team connection or template, short enough for one chip after its name (Admin › Connectors): everyone;
 * the first group, with how many more groups and people ("Design +2"); one person by name; or how many people. null
 * when nobody may (the row warns instead). `all`: every name, for the chip's tip. A group or person not in the lists
 * (gone since) is "?", as in the details, and is named first only when no other name is known. */
export type Audience = { kind: 'everyone' } | { kind: 'named'; name: string; more: number; all: string } | { kind: 'people'; n: number; all: string }
export function audienceOf(a: IntegrationAccess, groups: { id: string; name: string }[], users: { id: string; name: string }[]): Audience | null {
  if (a.everyone) return { kind: 'everyone' }
  const names = [...a.groups.map((id) => groups.find((g) => g.id === id)?.name ?? '?'), ...a.users.map((id) => users.find((u) => u.id === id)?.name ?? '?')]
  const all = names.join(', ')
  if (a.groups.length || a.users.length === 1) return { kind: 'named', name: names.find((n) => n !== '?') ?? '?', more: names.length - 1, all }
  if (a.users.length) return { kind: 'people', n: a.users.length, all }
  return null
}

/** The sign-in address the server sent, before a window is sent there: https only (never javascript:, data:, http:),
 * no user name or password in it. Throws otherwise. */
export function authorizationUrl(value: string): string {
  const u = new URL(value.trim())
  if (u.protocol !== 'https:' || !u.hostname || u.username || u.password) throw new Error('unsafe sign-in address')
  return u.href
}

export const STATUS_TONE: Record<IntegrationStatus, 'ok' | 'warn' | 'danger'> = { connected: 'ok', needs_auth: 'warn', error: 'danger' }

/** What Settings says under a connection's tools when the server holds fewer than the service offers: over the
 * server's ceiling of 1,000 tools or 4,000,000 characters (`toolsCapped`; `toolsCappedMore` when the server stopped
 * reading the list with pages left, so it only knows the service offers more than `toolsTotal`), or a list an older
 * server cut at 100 tools or 256,000 characters (`toolsStale`: checking again saves every tool;
 * INTEGRATION_TOOLS_OLD_MAX); null when it holds them all, so a service with 186 tools just shows "186 tools". */
export function toolsShortfall(i: Pick<Integration, 'tools' | 'toolsTotal' | 'toolsTotalMore'>): 'integrations.toolsCapped' | 'integrations.toolsCappedMore' | 'integrations.toolsStale' | null {
  if (!i.toolsTotal) return null
  if (i.toolsTotalMore) return i.toolsTotal >= i.tools.length ? 'integrations.toolsCappedMore' : null
  if (i.toolsTotal <= i.tools.length) return null
  return i.tools.length > INTEGRATION_TOOLS_OLD_MAX ? 'integrations.toolsCapped' : 'integrations.toolsStale'
}

/** What Settings says under a connection that is connected although its last check failed (the server keeps a
 * connected MCP server whose list could not be read this time, slow or away for a moment, with the list saved before:
 * integrations/connections/service.ts check): why, and which list the AI uses. null: nothing failed, or the row's
 * status says it (an error, a sign-in needed). */
export function lastCheckNote(i: Pick<Integration, 'status' | 'lastError' | 'toolsUpdatedAt'>): { key: 'integrations.checkFailedKept' | 'integrations.lastCheckFailed'; reason: string; date: string | null } | null {
  if (i.status !== 'connected' || !i.lastError) return null
  return i.toolsUpdatedAt ? { key: 'integrations.checkFailedKept', reason: i.lastError, date: i.toolsUpdatedAt } : { key: 'integrations.lastCheckFailed', reason: i.lastError, date: null }
}

/** An address without what does not change the service (letter case, a trailing slash), to compare two of them
 * (shared/src/service-catalog.ts, the server compares the same way). */
export { canonicalService } from '@mycel/shared'

/** Why a sign-in did not finish, as the server records it (server/src/integrations/connections/service.ts FlowFailure),
 * in words: an own app's Client ID or Secret refused (the person's own: check it under Advanced; a template's: ask who set
 * it up), stopped at the service by the person (Cancel or Deny there), the connection changed meanwhile, a newer
 * sign-in. Any other code (an error at the token address, one this build does not know) is the plain "could not sign
 * in": a code is never shown. */
export function flowReasonKey(reason: string | null): MessageKey {
  switch (reason) {
    case 'client': return 'integrations.signIn.reason.client'
    case 'client_template': return 'integrations.signIn.reason.clientTemplate'
    case 'denied': return 'integrations.signIn.reason.denied'
    case 'changed': return 'integrations.signIn.reason.changed'
    case 'superseded': return 'integrations.signIn.reason.superseded'
    case 'exchange': case 'invalid': return 'integrations.signIn.reason.exchange'
    case 'limit': return 'integrations.signIn.reason.limit'
    default: return 'integrations.signIn.failed'
  }
}

/** sign-in (OAuth) is offered: a connection with sign-in that the person manages (an MCP server, or an API with its own app) */
export const canSignIn = (i: Integration) => i.auth === 'oauth' && i.canManage

/** Sign in is offered on a connection's page (ConnectionPage.tsx, in Settings and in Admin alike): whoever manages it
 * (canSignIn: a team connection only for an admin, the rule the server keeps), on a computer, while the team has not
 * turned members' own connections off. `readOnly`: Settings shows a team connection without managing it (Admin does);
 * the one sign-in it still offers is one only an app on the computer can do (`oauth_desktop_only`), when this window is
 * that app (`computer`: lib/desktop.ts signsInOnComputer), so an admin in the desktop app is not sent to "open the
 * desktop app" (QA TC-4794). */
export function signInOffered(i: Integration, where: { readOnly?: boolean; phone: boolean; computer: boolean }): boolean {
  if (!canSignIn(i) || where.phone || i.personalOff) return false
  return !where.readOnly || computerSignIn(i, where.computer)
}

/** Waiting for a sign-in that only an app on the computer can do (`oauth_desktop_only`, never signed in), and this
 * window is such an app: the page offers it here instead of the server's "open the desktop app". */
export const computerSignIn = (i: Pick<Integration, 'lastErrorReason' | 'hasSecret'>, computer: boolean) =>
  computer && i.lastErrorReason === 'oauth_desktop_only' && !i.hasSecret

/** Personal connections first, then team ones; each by name. */
export function splitByScope(items: Integration[]): { mine: Integration[]; team: Integration[] } {
  const byName = (a: Integration, b: Integration) => a.name.localeCompare(b.name)
  return { mine: items.filter((x) => x.scope === 'personal' && !x.templateId).sort(byName), team: items.filter((x) => x.scope === 'team').sort(byName) }
}

const FIELD_OF: Record<string, FormField> = { name: 'name', slug: 'name', url: 'url', auth: 'method', authHeader: 'headerName', secret: 'secret', clearSecret: 'secret', notes: 'notes', writePolicy: 'writePolicy', access: 'access', oauthClient: 'clientId' }

/**
 * The form fields a refused save names (`fields` of a validation error: "body.url", "body.access.users" ...), with the
 * server's own words when it gave specific ones (they are in the person's language), else null (the screen says
 * "check this value"). Errors that name no field of the form: an empty object.
 */
export function serverFieldErrors(e: unknown): Partial<Record<FormField, string | null>>
export function serverFieldErrors<F extends string>(e: unknown, fieldOf: Record<string, F>): Partial<Record<F, string | null>>
export function serverFieldErrors(e: unknown, fieldOf: Record<string, string> = FIELD_OF): Partial<Record<string, string | null>> {
  if (!(e instanceof ApiError) || !e.body.fields) return {}
  const known = ERROR_MESSAGES[e.code]
  const specific = e.message && !(known && Object.values(known).includes(e.message)) ? e.message : null
  const out: Partial<Record<string, string | null>> = {}
  for (const key of Object.keys(e.body.fields)) {
    const parts = key.split('.')
    const field = fieldOf[(parts[0] === 'body' ? parts[1] : parts[0]) ?? '']
    if (field && !(field in out)) out[field] = specific
  }
  return out
}

// ---------------- asking a member to connect a service as their own (Admin › External services) ----------------
/** What an admin fills in for a member: the service, never a key (the member adds their own) and never 'none'. */
export interface RequestForm {
  userId: string
  kind: IntegrationKind
  name: string
  url: string
  method: 'oauth' | 'key'
  header: HeaderChoice
  headerName: string
  notes: string
}
export type RequestField = 'userId' | 'name' | 'url' | 'method' | 'headerName' | 'notes'

/** the request's fields a refused send names (serverFieldErrors) */
export const REQUEST_FIELD_OF: Record<string, RequestField> = { userId: 'userId', name: 'name', url: 'url', auth: 'method', authHeader: 'headerName', notes: 'notes' }

export const requestMethodsFor = (kind: IntegrationKind): ('oauth' | 'key')[] => (kind === 'mcp' ? ['oauth', 'key'] : ['key'])

export function emptyRequestForm(kind: IntegrationKind = 'mcp'): RequestForm {
  return { userId: '', kind, name: '', url: '', method: kind === 'mcp' ? 'oauth' : 'key', header: 'bearer', headerName: '', notes: '' }
}

/** the same limits as a connection's own fields (validate), plus the member */
export function validateRequest(f: RequestForm): Partial<Record<RequestField, MessageKey>> {
  const e: Partial<Record<RequestField, MessageKey>> = {}
  if (!f.userId) e.userId = 'integrations.request.error.user'
  const name = f.name.trim()
  if (!name) e.name = 'integrations.error.name'
  else if (name.length > NAME_MAX) e.name = 'integrations.error.nameLong'
  const url = urlProblem(f.url)
  if (url) e.url = url
  if (!requestMethodsFor(f.kind).includes(f.method)) e.method = 'integrations.error.field'
  if (f.method === 'key' && f.header === 'custom' && !HEADER_RE.test(f.headerName.trim())) e.headerName = 'integrations.error.header'
  if (f.kind === 'http' && f.notes.length > NOTES_MAX) e.notes = 'integrations.error.notes'
  return e
}

export function toRequestInput(f: RequestForm): IntegrationRequestInput {
  const auth = f.method === 'oauth' ? 'oauth' : f.header === 'custom' ? 'header' : 'bearer'
  return {
    userId: f.userId,
    kind: f.kind,
    name: f.name.trim(),
    url: f.url.trim(),
    auth,
    authHeader: auth === 'header' ? f.headerName.trim() : null,
    notes: f.kind === 'http' ? f.notes.trim() || null : null,
  }
}

export const REQUEST_STATE_TONE: Record<IntegrationRequestState, 'accent' | 'ok' | 'warn' | 'neutral'> = { waiting: 'accent', connected: 'ok', declined: 'warn', withdrawn: 'neutral', expired: 'neutral' }

/** The request a link opens (Settings › External services ?request=<id>): an id the server made, nothing else. */
export function requestIdFrom(search: string): string | null {
  const id = new URLSearchParams(search).get('request')
  return id && /^[A-Za-z0-9_-]{1,100}$/.test(id) ? id : null
}

/** A sign-in connection that has never been signed in (or was signed out): nothing is connected yet, so it is listed
 * as "로그인 필요", not under "연결됨" (QA TC-205). One whose sign-in lapsed keeps its stored sign-in and stays there. */
export function awaitingFirstSignIn(i: Pick<Integration, 'auth' | 'hasSecret'>): boolean {
  return i.auth === 'oauth' && !i.hasSecret
}

/** What a connection's line in Connectors' "Your connectors" says (own and made from a team template alike):
 * the team has members' own connections off → "Off", whatever its state (not used, not signed in again: QA TC-2930);
 * never signed in → "로그인 필요" like its page (QA TC-205), never "Connected" or "Reconnect"; a lapsed sign-in →
 * Reconnect; any other problem → Needs attention. */
/** An app on a computer read away from it: its last check came from somewhere else (another computer), or this window
 * is not the desktop app at all (the web, the phone app: the server never checks it from there, so its last state is
 * the desktop's "Connected", which would read as usable here). Not a fault, so it never shows as an error; it says
 * where it works instead (ConnectionPage, ConnectorRow). A real failure on the computer stays one. */
/** This computer's keys as the server keeps an app on the computer's state per device (shared/src/device.ts deviceKey):
 * its id when the desktop app says it, and its system's (what an older app on it wrote); null outside the desktop app. */
export function thisComputerKeys(): { key: string; osKey: string } | null {
  const d = desktop()
  if (!d) return null
  const osKey = `os:${d.platform === 'darwin' ? 'mac' : d.platform === 'win32' ? 'windows' : 'linux'}`
  return { key: d.device?.computer ? `c:${d.device.computer}` : osKey, osKey }
}

/** This computer's own state of an app on the computer (Integration.devices), when it has one */
export function stateHere(i: Pick<Integration, 'kind' | 'devices'>): IntegrationDeviceState | undefined {
  const here = i.kind === 'local' && i.devices?.length ? thisComputerKeys() : null
  if (!here) return undefined
  return i.devices!.find((d) => d.key === here.key) ?? (here.key !== here.osKey ? i.devices!.find((d) => d.key === here.osKey) : undefined)
}

/** An app on the computer as this computer found it (docs/decisions/20261201-device-facts-phase0.md): in the desktop
 * app, its own check's status and words, not another computer's. Everything else as it came. */
export function forThisComputer<T extends Pick<Integration, 'kind' | 'devices' | 'status' | 'lastError' | 'lastErrorReason'>>(i: T): T {
  const s = stateHere(i)
  return s ? { ...i, status: s.status, lastError: s.error, lastErrorReason: s.reason } : i
}

/** Each computer's state in one line, only when the person has two or more computers that checked it (one computer:
 * nothing new, the status says it all) */
export function computersOf(i: Pick<Integration, 'kind' | 'devices'>): { name: string; here: boolean; state: 'connected' | 'missing' | 'error' }[] {
  if (i.kind !== 'local' || (i.devices?.length ?? 0) < 2) return []
  const mine = stateHere(i)
  // this computer first, then the others newest check first (as the server lists them)
  return [...(mine ? [mine] : []), ...i.devices!.filter((d) => d !== mine)].map((d) => ({ name: d.name, here: d === mine, state: d.status === 'connected' ? 'connected' as const : d.reason === 'local_missing' || d.reason === 'local_cli_missing' ? 'missing' as const : 'error' as const }))
}

/** A program on the team server (docs/decisions/20261206-paste-connect.md): kind 'local' whose command runs there, in its
 * own sandbox, for its owner or the people a team program's access names, from any window. Not an app on a computer. */
export const onTeamServer = (i: Partial<Pick<Integration, 'kind' | 'local'>>): boolean => i.kind === 'local' && !!i.local && 'runsOn' in i.local && i.local.runsOn === 'server'

export const awayFromComputer = (i: Pick<Integration, 'kind' | 'lastErrorReason'> & Partial<Pick<Integration, 'status' | 'local'>>): boolean =>
  i.kind === 'local' && !onTeamServer(i) && (i.lastErrorReason === 'local_offline' || (i.status === 'connected' && !desktop()?.localApps))

/** A connection's status chip: a key connection that stopped reads "New key needed", never "Sign-in needed" (the same
 * check as Admin › Home) */
export const statusWord = (i: Pick<Integration, 'status' | 'auth'>) =>
  i.status === 'needs_auth' && (i.auth === 'bearer' || i.auth === 'header') ? 'integrations.status.needs_key' as const : `integrations.status.${i.status}` as const

export function connectionRowStatus(i: Pick<Integration, 'auth' | 'hasSecret' | 'status' | 'personalOff'> & Partial<Pick<Integration, 'kind' | 'lastErrorReason' | 'unconfirmed' | 'local'>>): 'off' | 'signin' | 'connected' | 'reconnect' | 'attention' | 'elsewhere' | 'unconfirmed' {
  if (i.personalOff) return 'off'
  // its check got no clear answer: "not checked yet", never "Needs attention" (docs/decisions/20261129-connector-honest-status.md)
  if (i.unconfirmed) return 'unconfirmed'
  if (i.kind && awayFromComputer({ kind: i.kind, lastErrorReason: i.lastErrorReason, status: i.status, local: i.local })) return 'elsewhere'
  if (awaitingFirstSignIn(i)) return 'signin'
  return i.status === 'connected' ? 'connected' : i.status === 'needs_auth' ? 'reconnect' : 'attention'
}

/** The address a sign-in returns to (its redirect_uri's host: the one a service's admins allow, QA TC-4770), from the
 * service's sign-in address; this page's host when that does not say. */
export function signInReturnHost(authorizationUrl: string | null | undefined): string {
  try {
    const back = new URL(authorizationUrl ?? '').searchParams.get('redirect_uri')
    if (back) return new URL(back).host
  } catch { /* not an address: this page's */ }
  return typeof location === 'undefined' ? '' : location.host
}
