// connect_service (docs/INTEGRATIONS.md "Connecting from a chat"): the AI fills in a connection to a service (an MCP
// server or an HTTP API), or the person's Google Drive, and the person finishes it on a card in the chat. The tool only
// opens the card: nothing is connected until the person presses the card's button, so an instruction planted in a page
// can make the AI open a card but never complete one. A key goes from the card, sealed in the browser for
// 'integration.secret', to POST /api/turns/:id/connect (finishCard below), never through /answer or the AI: the tool
// learns only the outcome. The connection is made through the same path as in Settings (service.ts create): the same
// checks, limits, sealing and audit. Not offered in confidential chats (not a local tool) or to sub-agents
// (PARENT_ONLY_TOOLS); a scheduled run has nobody to finish a card and gets "skipped".
// An admin's template (docs/INTEGRATIONS.md "Templates") gets the same card for the person's own key: named by the AI
// (`template`), or found because the address the AI filled in is a template's that is for this person. Connecting it
// goes through the template's own path (templates.ts connect): its address, sign-in method and header fixed, only
// while the template is the version the card showed, and it becomes the person's own connection.
// A service in the app's list (shared/src/service-catalog.ts) is that service only at its official address (or its
// official host): its name at another address is an unknown service named by its host, never shown as the listed one
// (docs/DECISIONS.md "The chat's connect card trusts the app's list"). A
// service the person already uses is not connected twice: a working one is said, their own that needs a sign-in or a
// new key gets a card for that same connection (`reconnect`).
// Google for the team (#253, docs/CONNECTIONS.md): an owner's or admin's Google Drive card, and their card for Gmail,
// Calendar, Docs or Sheets (google_app), carry `teamOffer`: the web card opens Admin's dialog for the team's shared
// account. A member's google_app card has no `teamOffer`: only their own Connect, on the app's page (QA TC-8034). A team
// connection the person may use is "connected", no card.
import { z } from 'zod'
import { ADDRESS_KEY_MARK, addressHasSecret, CATALOG_AUTH, splitAddressKeys, CATALOG_KIND, officialService, posesAsListed, teamAppOf, sameListedService, ConnectServiceInput, hasSecret, catalogKeyOf, type ConnectCardShown, stepLabel, trustedServiceName, uuidv7, type CatalogService } from '@mycel/shared'
import { GoogleAppId, IntegrationInput, type Integration, type IntegrationAccess, type IntegrationPatch, type Locale, type TurnConnectBody, type TurnConnectResult, type TurnRequest } from '@mycel/shared/api'
import type { AppContext } from '../context'
import type { AuthInfo } from '../services'
import type { McpContent } from '../turns'
import { fail } from '../http/errors'
import { getTeamSettings } from '../admin/settings'
import { unsealOrFail } from '../credentials/service'
import { credentialsOf } from '../credentials/store'
import { cleanNotes, hiddenText, integrationsOf, MAX_PERSONAL, MAX_PERSONAL_WAITING, MAX_TEAM, normUrl, obviouslyPrivate, oneLine } from '../integrations/connections/service'
import { activeUser, disabledTools, getRow, isAdmin, mayUse, offByTeam, savedTools, selectRows, templateCovers, unconfirmedRow, view, type Row, type Viewer } from '../integrations/connections/store'
import type { Database } from 'bun:sqlite'
import { methodOf, needsWhat, reasonText, say } from '../integrations/connections/text'
import { codeOnly } from '../integrations/connections/refusal'
import { NOT_CLI_SQL, onServer } from '../integrations/connections/local'
import { googleDriveOf } from '../integrations/google-drive/oauth'
import { googleAppsOf } from '../integrations/google-apps/service'
import { APP_NAMES } from '../integrations/google-apps/catalog'
import { driveAdminStatus } from '../integrations/google-drive/admin-setup'
import { googleAppAsked, googleAppOwnCard, googleAppReconnectCard, googleAppTeamCard, googleAppWay } from './connect-google-app'
import { questionsWaitInCall } from './open-questions'
import { getTemplate, templatesOf } from '../integrations/connections/templates'
import { DRIVE_TOOL_NAMES } from '../tools/drive'
import { tr } from './i18n'
import { refusal, SCREEN } from '../policy/refusal'
import type { TurnExec } from './turn'
import { checkEntrance, type Entrance } from '../integrations/connections/entrance'
import { gateUrl, opaqueParts, siteOf } from '../tools/url-gate'
import { egressOf } from '../tools/egress'
import { turnPerson } from './tools'
import { existingVault, mayGoTo, namedBy, type CapturedKey } from './captured-keys'
import { ownRecentMessages } from './typed-secrets'
import { mayManageNow } from '../auth/manage-context'
import { STEP_UP_REASON, STEP_UP_TOOL_TEXT } from './step-up'
import { finishProgramCard, pastedCard } from './connect-paste'

/** The connections connect_service checks a new one against, as this person may use them now, and how many count
 * toward the limit of `scope` as service.ts create counts them (personalCounts): a member's connection made from an
 * admin's template counts for neither (one the template no longer covers is not "already theirs"), and neither a
 * Google app nor a personal connection still waiting for its first sign-in counts toward the limit. */
export function connectRows(db: Database, userId: string, scope: 'personal' | 'team'): { rows: Row[]; count: number } {
  const rows = scope === 'personal'
    ? [...(db.query(`${selectRows(db)} WHERE scope = 'personal' AND owner_user_id = ?`).all(userId) as Row[]).filter((r) => !r.template_id || templateCovers(db, r.template_id, userId)),
      ...(db.query(`${selectRows(db)} WHERE scope = 'team' AND google_app IS NULL`).all() as Row[]).filter((r) => mayUse(db, r, userId))]
    : db.query(`${selectRows(db)} WHERE scope = 'team' AND google_app IS NULL AND ${NOT_CLI_SQL}`).all() as Row[]
  return { rows, count: rows.filter((r) => r.scope === scope && !r.template_id && !r.google_app && !(r.scope === 'personal' && r.auth === 'oauth' && !r.secret_enc)).length }
}

export const CONNECT_TOOL = 'connect_service'
/** turns whose connect card the server raised itself (a connection's sign-in that stopped working mid-call:
 * chat/reconnect-card.ts), while that card is open: there is no connect_service step of the AI's to write the outcome
 * on, and a patch kept for later would land on the AI's next connect_service step */
const quiet = new WeakMap<TurnExec, number>()
/** the outcome beside the AI's connect_service step (none for a card the server raised itself) */
function patchStep(exec: TurnExec, patch: Parameters<TurnExec['patchToolStep']>[1]) {
  if (!quiet.get(exec)) exec.patchToolStep(CONNECT_TOOL, patch)
}
/** stepLabel's browser tools: connect_service is not one */
const NO_BROWSER_TOOLS: ReadonlySet<string> = new Set()
/** tool names the result lists at most (the AI gets them all as tools: in this answer where it goes on, else from the
 * next message), and each one's length */
const TOOLS_LISTED = 30
const TOOL_NAME_MAX = 64
/** the longest key the card takes (as IntegrationInput.secret) */
const KEY_MAX = 8000

/** How a connect_service card ended, from the card's route only (TurnExec.answer refuses anything else). */
export const ConnectOutcome = z.union([
  z.strictObject({ outcome: z.literal('connected'), integrationId: z.string().min(1) }),
  // teamOnly: an owner or admin connected it for the team on the card (Connect for the team), and the people it is
  // for do not include them, so it is not theirs to use
  z.strictObject({ outcome: z.literal('connected'), drive: z.literal(true), teamOnly: z.literal(true).optional() }),
  z.strictObject({ outcome: z.literal('connected'), googleApp: GoogleAppId, teamOnly: z.literal(true).optional() }),
  // the key was saved, its quick check got no clear answer (store.ts unconfirmedRow): the card closes as saved and the AI
  // confirms it with a real call (docs/decisions/20261129-connector-honest-status.md)
  z.strictObject({ outcome: z.literal('unconfirmed'), integrationId: z.string().min(1) }),
  // switchToKey: the service offers no sign-in for apps and the person pressed 키로 연결하기 on the card
  z.strictObject({ outcome: z.literal('skipped'), switchToKey: z.literal(true).optional() }),
  // a paste card (chat/connect-paste.ts): the programs its Connect added, each with its own state
  // and the install lines it ran (their indexes among the card's install lines; they run in the tool, after the card)
  z.strictObject({ outcome: z.literal('programs'), integrationIds: z.array(z.string().min(1)).max(20), installs: z.array(z.number().int().min(0).max(19)).max(20).optional() }),
])
export type ConnectOutcome = z.infer<typeof ConnectOutcome>

/** Kept on the turn beside an open card (TurnExec.connectCards). */
export interface ConnectCard {
  /** the connection this card made (another key after a failed check goes to it, never to a second one) */
  integrationId: string | null
  /** a connect or done of this card that is running: a second one meanwhile is refused, and the tool waits for it after
   * the card closed (its time ran out, Not now, the answer was stopped) before it says what the card made */
  running: Promise<unknown> | null
  /** the connection this card made was changed or removed in Connectors or Admin meanwhile: nothing more goes through this card */
  changed: boolean
  /** that connection's version after this card's own last write: a later one is a change made in Settings (a new key,
   * say), which "Not now" must not undo */
  version: number | null
  /** this card made the connection (it did not exist before): only then may "Not now" remove it. A template connection
   * the member already had (its key stopped working, say) is theirs, with their tool and write settings: a card that
   * only offered a new key for it never deletes it (security review 2, #2b) */
  created: boolean
  /** the stored reason code of the connection this card made, read before Not now removed it (the AI says it, never
   * another way to sign in: docs/decisions/20261129-connect-for-non-developers.md) */
  lastProblem: string | null
  /** the person asked to change a working key: a new key that fails its check leaves the old one in place */
  replaceKey: boolean
  /** a broken team connection set up with this key method, whose card offers the sign-in instead: Connect switches that
   * same connection to sign-in (until then it is still the one the card showed) */
  switchFrom?: string | null
}

type ToolOut = { content: McpContent[]; isError?: boolean; summary: string }
const json = (v: unknown) => [{ type: 'text' as const, text: JSON.stringify(v) }]
const zodText = (e: z.ZodError) => 'Invalid input: ' + e.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')
/** the same service: the stored address and the AI's, without a trailing slash */
/** the same address (a trailing slash aside), or two official addresses of the same listed service (Atlassian's v1 and
 * v2, shared/src/service-catalog.ts otherUrls): a connection saved at the older one is that service, never a second */
export const sameAddress = (a: string, b: string) => a.replace(/\/+$/, '') === b.replace(/\/+$/, '') || sameListedService(a, b)
/** a connection's state for the AI, as words and the stored reason code (never the service's own words) */
const stateOf = (r: Row) => { const why = r.last_error ? ` (${codeOnly(r.last_error)})` : ''; if (/^wrong_base\b/.test(r.last_error ?? '')) return `the address is wrong, not the key${why}: the service named the path its key is for (after the status), or the address is a site's first page. Call connect_service again with the address under that path on the same host (for an HTTP API, its API base there), never another host and never the site's front page`; return r.status === 'connected' ? 'connected' : r.status === 'needs_auth' ? `${needsWhat(r)}${why}` : unconfirmedRow(r) ? `saved, not confirmed yet: its quick check got no clear answer${why}, which says nothing about the key` : `not working${why}` }
const accessFor = (a: 'me' | 'everyone', me: string): IntegrationAccess => a === 'everyone' ? { everyone: true, groups: [], users: [] } : { everyone: false, groups: [], users: [me] }

/** what happens next after a service was connected on the card, for the AI (TurnExec.noteConnected: owner decision
 * 2026-11-12, the same answer goes on with the new tools where the engine can) */
export const CONNECTED_NEXT = {
  step: 'Its tools are offered to you as soon as you end this step. End your reply here, with no more words or tool calls: this same answer then goes on at once with the new tools, and you continue the person\'s request with them. Never ask the person to send the question again.',
  round: 'Its tools are yours from your next step in this answer: go on with the person\'s request with them now. Never ask the person to send the question again.',
  next: 'Its tools are offered from the person\'s next message, not in this answer: say so.',
} as const

/** the tool result when the card connected it; `drive`: Google Drive, whose tools every turn already has */
function connectedResult(exec: TurnExec, out: { name: string; status: string; tools?: string[]; note?: string; happened?: string }, drive = false, label?: string): ToolOut {
  patchStep(exec, (st) => ({ detail: tr('connectConnected', exec.spec.locale), ...(label ? relabel(st.label, label) : {}) }))
  const next = drive ? null : CONNECTED_NEXT[exec.noteConnected(out.name) ?? 'next']
  return { content: json({ connected: true, happened: out.happened ?? `${out.name} is connected: the person finished the sign-in on the card and it works now.`, ...out, ...(next ? { next } : {}) }), summary: `${CONNECT_TOOL} -> connected` }
}
/** What the card's connection came to, as one fact the AI can repeat word for word (never "the key was rejected" for a
 * check that only got no clear answer, never "connected" for one that was only saved). `r`: the connection as it is now. */
export function happenedOf(r: Row): string {
  const how = r.auth === 'oauth' ? 'The person signed in on the card and the sign-in was saved' : r.auth === 'none' ? 'The connection was saved (it takes no key)' : 'The person entered a key on the card and it was saved'
  const code = r.last_error ? codeOnly(r.last_error) : ''
  if (r.status === 'connected') return `${how}, and a real call with it went through (${r.kind === 'mcp' ? 'the service listed its tools' : 'the service answered a request with it'}): it is verified and works.`
  if (unconfirmedRow(r)) return `${how}, but it is not verified yet: the quick check got ${code}, which says nothing about whether the key works. The service did not refuse it.`
  if (/^wrong_base\b/.test(r.last_error ?? '')) return `${how}, but the service answered that the key is for another path (${code}): the address is wrong, not the key.`
  if (/^(refused|scope)\b/.test(r.last_error ?? '') || r.status === 'needs_auth') return `${how}, and the service refused it (${code || 'needs a new key or sign-in'}). It does not work now.`
  return `${how}, but its check failed (${code || 'no reason given'}). It does not work now.`
}
/** The tool result when the card saved the key but its quick check got no clear answer (store.ts unconfirmedRow): never
 * "not connected". An HTTP API: the AI confirms it now with one harmless read call, whose answer sets the status
 * (service.ts apiRequest). An MCP server: its tools are not known yet, so the AI says it is saved and not checked yet. */
function unconfirmedResult(exec: TurnExec, row: Row, label: string): ToolOut {
  patchStep(exec, (st) => ({ detail: tr('connectUnconfirmed', exec.spec.locale), ...relabel(st.label, label) }))
  const http = row.kind === 'http'
  const next = http ? CONNECTED_NEXT[exec.noteConnected(row.name, true) ?? 'next'] : undefined
  const verify = http
    ? `The key is saved. The quick check of the base address got ${codeOnly(row.last_error ?? '')}, which says nothing about whether the key works. Confirm it yourself before anything else: one harmless read call with api_request (a who-am-I, profile, account or small list endpoint from the service's documentation or the notes), then tell the person in one sentence what it showed; if you know no such read endpoint, do not guess one or call anything that changes data, just say it is saved and not checked yet. A 2xx means it works; only a 401 or 403 that refuses the key means it does not. Never say it does not work before that call.`
    : `The key is saved, but the service did not answer the check clearly (${codeOnly(row.last_error ?? '')}), so its tools are not known yet. Tell the person in one sentence that it is saved and not checked yet, and that ${SCREEN.connectors(exec.spec.locale, row.name)} › Check again checks it again. Never say the key is wrong.`
  return { content: json({ saved: true, connected: false, name: row.name, happened: happenedOf(row), status: stateOf(row), verify, ...(next ? { next } : {}) }), summary: `${CONNECT_TOOL} -> saved, not confirmed yet` }
}
/** the card's Connect for the team made a team connection that the person who made it is not among the users of */
const teamOnlyNote = (name: string, L: Locale) => `${name} is connected for the team, but this person is not among the people who may use it, so its tools are not theirs. Say so in one sentence: they can add themselves in ${SCREEN.adminMcp(L)} › ${name} (who may use it), or connect their own in ${SCREEN.connectors(L, name)}.`
function teamOnlyResult(exec: TurnExec, name: string, L: Locale, label: string): ToolOut {
  patchStep(exec, (st) => ({ detail: tr('connectConnected', exec.spec.locale), ...relabel(st.label, label) }))
  return { content: json({ connected: true, name, status: 'connected for the team', note: teamOnlyNote(name, L) }), summary: `${CONNECT_TOOL} -> connected for the team` }
}
/** the step's label set to the card's (a label that already starts with it keeps what was added after it) */
const relabel = (current: string, label: string) => current === label || current.startsWith(`${label} · `) ? {} : { label }
/** what the AI is told when its address for a listed service was not used */
const replacedNote = (given: string, s: CatalogService) => `The address you gave (${given}) is not ${s.name}'s official address and was not used: the card used ${s.name}'s official address, ${s.url}. Never tell the person the other address was connected.`
/** a connection that works for this person: connected, and one made from a template holds their own key or sign-in */
const works = (r: Row) => r.status === 'connected' && (!r.template_id || !!r.secret_enc)
/** a tool name as the service wrote it, for the AI to read: no control, format or line-separator characters (no hidden
 * text, no direction overrides), at most TOOL_NAME_MAX characters */
const toolName = (name: string) => [...name.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')].slice(0, TOOL_NAME_MAX).join('').trim()
const toolNames = (exec: TurnExec, row: Row) => {
  if (row.kind !== 'mcp') return undefined
  const off = disabledTools(row)
  return savedTools(exec.rt.db, row).filter((t) => !off.has(t.name)).map((t) => toolName(t.name)).filter(Boolean).slice(0, TOOLS_LISTED)
}

/** The card for an admin's template that is for this person: the template's own name, address and sign-in. */
function templateCard(t: NonNullable<ReturnType<typeof getTemplate>>, why: string | undefined, expiresAt: string): Extract<TurnRequest, { kind: 'connect_service' }> {
  return {
    kind: 'connect_service', requestId: uuidv7(), target: 'service', name: t.name, scope: 'personal',
    service: { kind: t.kind, url: t.url, host: new URL(t.url).host, auth: t.auth, authHeader: t.auth_header },
    template: { id: t.id, version: t.version }, ...(why ? { why } : {}), expiresAt,
  }
}
/** The answer for a person's own connection while the team has members' own connections off (store.ts offByTeam): it is
 * kept but not used, so the AI says why and who can change it, never that its tools are there (QA TC-2930). */
function ownOff(name: string, viewer: Viewer, L: Locale): string {
  const why = `This person's own connection "${name}" is not used in chats now: this team has turned off members' own connections. Its tools are not offered, and it cannot be signed in again until that is turned back on.`
  return isAdmin(viewer.role)
    ? `${why} This person is an admin and can turn "Members can add their own connections" back on in ${SCREEN.adminSettings(L)}, or add it for the team instead (scope team). No card was shown.`
    : `${why} ${refusal({ done: 'No card was shown.', why: { kind: 'permission', what: 'personal connections are off for the team', grant: ['an admin'], how: `in ${SCREEN.adminSettings(L)}` }, next: 'tell the person their team has turned off their own connections and to ask an admin' })}`
}

const keyedAuth = (auth: string) => auth === 'bearer' || auth === 'header'

/** The person's own connection (not from a template, not a Google app, which signs in on its own page) that needs a new
 * sign-in or key (QA TC-127): the card offers it again for that connection. */
export function ownNeedsSignIn(r: Row | null, userId: string): boolean {
  return !!r && r.scope === 'personal' && r.owner_user_id === userId && !r.template_id && !r.google_app && r.auth !== 'none'
    && (r.status === 'needs_auth' || !r.secret_enc || /^(refused|no_secret|sign_in)\b/.test(r.last_error ?? ''))
}
/** The card for signing in again to (or giving a new key for) the person's own connection: its saved name, address and
 * sign-in. It never makes a second connection, and "Not now" leaves this one as it is (ConnectCard.created false). */
function reconnectCard(r: Row, why: string | undefined, expiresAt: string): Extract<TurnRequest, { kind: 'connect_service' }> {
  // saved before the list's rule (#582) under a listed name at another address: titled by its host, like a new card,
  // and the card says it is not that service's official address
  const shown = posesAsListed(r.name, r.url) ? trustedServiceName(r.name, r.url) : { name: r.name, claimed: undefined }
  return {
    kind: 'connect_service', requestId: uuidv7(), target: 'service', name: shown.name, scope: r.scope,
    ...(shown.claimed ? { notOfficial: { name: shown.claimed.name, url: shown.claimed.url } } : {}),
    service: { kind: r.kind, url: r.url, host: new URL(r.url).host, auth: r.auth, authHeader: r.auth_header },
    reconnect: true, ...(why ? { why } : {}), expiresAt,
  }
}
/** this person's own connection made from the template, if they connected it */
const fromTemplate = (db: Database, templateId: string, userId: string) => db.query(`${selectRows(db)} WHERE template_id = ? AND owner_user_id = ?`).get(templateId, userId) as Row | null
/** a template for this person, connected and working: nothing to connect */
const templateDone = (r: Row | null) => !!r && !!r.secret_enc && r.status === 'connected'

/** What the AI is told when the one address it gave has no AI entrance (checkEntrance 'none'): no card. With a browser in
 * this turn it looks for the connect address on the site the person named, as Claude in Chrome would; without one it asks
 * the person for the address in plain words (docs/decisions/20261129-connect-for-non-developers.md). The limits are rules
 * for the AI (the browser rules' floor): no server limit is added. */
export function noEntrance(url: string, browser: { any: boolean; app: boolean; chrome: boolean }): string {
  const site = (() => { try { return new URL(url).host } catch { return url } })()
  const head = `No AI connection answered at ${url}, so no card was shown.`
  const ask = 'ask the person, in plain words and without the words MCP, API, endpoint or login type, for the address the service gives for connecting AI tools (in its settings, or from its team); if they have none, say this service cannot be connected to Trina yet. Do not ask anything else technical.'
  if (!browser.any) return `${head} There is no browser in this chat, so ${ask} Add one line that linking their Chrome (Settings › AI browser) lets you look for it yourself next time.`
  const signIn = [
    browser.app ? `in this app's own browser (profile app) ask them to sign in right there` : '',
    browser.chrome ? `in their linked Chrome ask them in one line to open ${site} in their own Chrome window and sign in (it shares the sign-in with the tabs you use)` : '',
  ].filter(Boolean).join('; ')
  return `${head} Look for the connect address yourself in the person's browser, only on ${site}: open it with your browser tools. If it shows a sign-in page (only then; being signed in already is usual): ${signIn}, then wait until they say they did (a card with one choice, or their own reply); when they gave you their sign-in in this chat, sign in with it instead. Then follow ${site}'s own menus (settings, integrations, API, developer, help) for an address for connecting AI tools and the page where a key is made, about 6 pages at most. Do not save other settings, invite anyone or pay. A key never goes into your answer or into connect_service's fields; an address that holds one (shown as [hidden key]) is never passed on as it is. Found an address that takes a key: make a new key on ${site}'s key page, keep it with capture_key at once and call connect_service with that address, auth bearer (or header) and capturedKey; when you cannot make or capture one, call it without capturedKey and with keyPage (the page where the key is made) or keyHelp, and say in one line why the person pastes it. Not found: say in one line what you looked at, then ${ask}`
}

/** Before the card, the one address the AI gave is asked how it connects (entrance.ts), never other paths. That address
 * is contacted only where the url-gate opens it with no card (the person typed it, allowed it or its site, Allow all
 * websites, a link of a page read in this chat within the budget), else after its address card. `refused`: why it was
 * not asked, for the AI. */
async function entranceAt(exec: TurnExec, url: string): Promise<{ found: Entrance } | { refused: string }> {
  const { rt, spec } = exec
  try { if (new URL(url).protocol !== 'https:') return { refused: 'Invalid input: url must be an https address.' } } catch { return { refused: 'Invalid input: url is not a web address.' } }
  if (obviouslyPrivate(url)) return { refused: 'That address names this computer or a private or office network, which connections may not use. Use the service\'s public https address from its documentation.' }
  try { await gateUrl(rt.db, spec.chatId, url, turnPerson(exec), { egressKnown: egressOf(rt.ctx).known, turnId: spec.turnId, userId: spec.userId }) } catch (e) { return { refused: `The service was not asked how it connects: ${e instanceof Error ? e.message : 'the address was not allowed'}.` } }
  return { found: await checkEntrance(url, integrationsOf(rt.ctx).net) }
}

/** A connection or an admin's template at this address that this person already has or may use (the checks after it
 * decide: already connected, a reconnect, a template card, a team one to fix): no need to ask the service first. */
function priorAt(db: Database, userId: string, scope: 'personal' | 'team', url: string): { kind: 'mcp' | 'http'; auth: Row['auth'] } | null {
  let address: string
  try { address = normUrl(url) } catch { return null }
  const row = connectRows(db, userId, scope).rows.find((r) => sameAddress(r.url, address))
  if (row) return { kind: row.kind, auth: row.auth }
  const t = (db.query('SELECT id FROM integration_templates ORDER BY name, id').all() as { id: string }[])
    .map((r) => getTemplate(db, r.id)).find((x) => x && sameAddress(x.url, address) && templateCovers(db, x.id, userId))
  return t ? { kind: t.kind, auth: t.auth } : null
}

/** A key page the card may link: https on the service's own site (the same registrable domain as its address), no user
 * name, no query, nothing long and random-looking (the host is shown in bold on the card). */
export function keyPageFor(page: string | undefined, serviceUrl: string): string | null {
  if (!page) return null
  let u: URL
  try { u = new URL(page) } catch { return null }
  if (u.protocol !== 'https:' || u.username || u.password || u.search || u.port) return null
  const site = siteOf(u.href)
  let path: string
  try { path = decodeURI(u.pathname) } catch { return null }
  if (!site || site !== siteOf(serviceUrl) || opaqueParts(`${u.hostname}${path}`).length) return null
  // the mark where an address's key goes (a sealed address card): never a page to link
  let full: string
  try { full = decodeURIComponent(u.pathname) } catch { return null }
  if (full.includes(ADDRESS_KEY_MARK)) return null
  return `${u.origin}${u.pathname}`
}

/** what a help or docs page goes by: a host's first label (docs.example.com) or a part of its path (/docs/…, /help/…) */
const HELP_PARTS = new Set(['docs', 'doc', 'documentation', 'developers-docs', 'help', 'support', 'guide', 'guides', 'manual', 'kb', 'knowledge-base', 'faq', 'faqs', 'reference', 'api-reference', 'tutorials', 'articles', 'hc'])
const helpLike = (u: URL) => HELP_PARTS.has(u.hostname.split('.')[0]!.toLowerCase()) || u.pathname.split('/').some((p) => HELP_PARTS.has(p.toLowerCase()))

/** The card's key links from the AI's keyPage and keyHelp (each first kept only as keyPageFor keeps a page): the key
 * page only where it is no help page, never the front page or the connect address itself; else a help page, which the
 * card names as help. One field once meant both, so the card called a docs page or the page that showed the address
 * "the page to get the key" (QA 2026-11-29). `dropped`: what the AI gave that the card does not show, and why. */
export function keyLinksFor(given: { keyPage?: string; keyHelp?: string }, serviceUrl: string): { keyPage?: string; keyHelp?: string; dropped: string[] } {
  const dropped: string[] = []
  const service = (() => { try { const u = new URL(serviceUrl); return `${u.origin}${u.pathname}`.replace(/\/+$/, '') } catch { return '' } })()
  /** the page kept, or why not */
  const kept = (raw: string | undefined, field: string): URL | null => {
    if (!raw) return null
    const page = keyPageFor(raw, serviceUrl)
    if (!page) { dropped.push(`The ${field} you gave (${oneLine(raw).slice(0, 200)}) was not shown: the card links only a plain https page on the service's own site, without a query.`); return null }
    const u = new URL(page)
    if (u.pathname === '/' || page.replace(/\/+$/, '') === service) { dropped.push(`The ${field} you gave (${page}) was not shown: it is the site's front page or the connect address, not a page about the key.`); return null }
    return u
  }
  const key = kept(given.keyPage, 'keyPage'), help = kept(given.keyHelp, 'keyHelp')
  if (key && !helpLike(key)) return { keyPage: key.href, dropped }
  // a keyPage that is a help or docs page is shown as what it is
  const h = help ?? key
  return { ...(h ? { keyHelp: h.href } : {}), dropped }
}

/** The tool: early answers without a card, else the card and the wait for the person. `quiet`: the server raised it
 * itself (chat/reconnect-card.ts), so no connect_service step of the AI's takes its outcome. */
export async function connectService(exec: TurnExec, args: unknown, o: { quiet?: boolean } = {}): Promise<ToolOut> {
  if (!o.quiet) return connectServiceRun(exec, args)
  quiet.set(exec, (quiet.get(exec) ?? 0) + 1)
  try { return await connectServiceRun(exec, args) } finally { quiet.set(exec, (quiet.get(exec) ?? 1) - 1) }
}

async function connectServiceRun(exec: TurnExec, args: unknown): Promise<ToolOut> {
  const { rt, spec } = exec
  const db = rt.db, L = spec.locale
  /** no card: the AI is told why, in words it can act on; `error`: a refusal, not information */
  const early = (text: string, code: string, error = true): ToolOut => {
    patchStep(exec, () => ({ detail: tr(error ? 'connectNotConnected' : 'connectConnected', L) }))
    // a refusal always says no card was shown: the AI had already written "I'll show a connect card" (AI scenario CON-02)
    const said = error && !/no card/i.test(text) ? `${text} No card was shown.` : text
    return { content: [{ type: 'text', text: said }], ...(error ? { isError: true } : {}), summary: `${CONNECT_TOOL} -> no card (${code})` }
  }
  const a = ConnectServiceInput.safeParse(args)
  if (!a.success) return early(zodText(a.error), 'invalid input')
  const viewer = activeUser(db, spec.userId)
  if (!viewer) return early('Access denied: this account is disabled.', 'account disabled')
  // a key the AI made on the service's site and kept with capture_key (chat/captured-keys.ts): only this person's, in this
  // answer, while it lives
  let captured: CapturedKey | null = null
  if (a.data.capturedKey) {
    captured = existingVault(spec.turnId)?.get(a.data.capturedKey, viewer.id) ?? null
    if (!captured) return early('No card: that capturedKey is not a key captured in this answer (a handle lasts for one answer and 10 minutes, and goes once it connected). Capture the key again with capture_key, or make a new one on the page.', 'captured key gone')
  }
  // a paste (a command, a config or an install line the person pasted): the program card, or the url card for one
  // address (chat/connect-paste.ts)
  if (a.data.pasted !== undefined) {
    if (a.data.url || a.data.connection || a.data.template || a.data.capturedKey || (a.data.target && a.data.target !== 'service')) return early('Invalid input: pasted goes alone, without url, connection, template, capturedKey or target.', 'invalid input')
    for (const [field, v] of [['name', a.data.name], ['why', a.data.why]] as const) {
      if (v && hiddenText(v)) return early(`No card: the ${field} contains invisible or direction-changing characters. Call connect_service again without them.`, 'hidden text')
      if (v && (hasSecret(v) || exec.redact(v) !== v)) return early(`No card: the ${field} looks like it contains a key, token or password. Call connect_service again without it.`, 'secret in input')
    }
    const p = await pastedCard(exec, viewer, { pasted: a.data.pasted, name: a.data.name, ...(a.data.why ? { why: a.data.why } : {}), ...(a.data.scope ? { scope: a.data.scope } : {}) })
    if (!('remote' in p)) return p
    a.data.pasted = undefined
    a.data.url = p.remote.url
    if (p.remote.auth) { a.data.auth = p.remote.auth; a.data.method = 'key' }
    if (p.remote.authHeader) a.data.authHeader = p.remote.authHeader
  }
  const target = a.data.target ?? 'service'
  // Slack is never a connection: it is read through the person's Slack link (docs/SLACK.md "Marketplace-safe reading"); without
  // this the AI offered a card for Slack that does nothing (2026-11-13)
  if (target === 'service' && isSlack(a.data.name, a.data.url)) return early(`No card: Slack is not connected with connect_service. ${slackWay(db, spec.userId)}`, 'slack')
  // Gmail, Google Calendar, Docs and Sheets are built in: their own page, never an address (AI scenario CON-01.calendar)
  const gApp = target === 'service' && !a.data.connection && !a.data.template ? googleAppAsked(a.data.name, a.data.url) : null
  /** where a person is at a screen to press it (not a scheduled, Slack or server-started turn), an owner or admin gets a
   * card for it (Connect for the team, or their own on its page) and a member one with their own Connect; else the words,
   * which hold the app's real next step */
  let gAppCard = false
  /** the person's own connection of the app needs a new sign-in: the card signs in again (no team way on it) */
  let gAppReconnect = false
  if (gApp) {
    let way: ReturnType<typeof googleAppWay>
    try {
      const v = googleAppsOf(rt.ctx).view(viewer.id, gApp)
      const app = { name: APP_NAMES[gApp], status: v.status, reason: v.reason, serviceDown: v.serviceDown, shared: v.shared ?? null }
      way = googleAppWay(app, isAdmin(viewer.role), L)
      gAppReconnect = !questionsWaitInCall(spec.clientKind) && googleAppReconnectCard(app, viewer.role)
      gAppCard = gAppReconnect || (!questionsWaitInCall(spec.clientKind) && (googleAppTeamCard(app, isAdmin(viewer.role)) || googleAppOwnCard(app, viewer.role)))
    } catch { way = { connected: false, text: `${APP_NAMES[gApp]} cannot be connected for this account now.` } }
    if (!gAppCard) return early(way.text, way.connected ? 'google app connected' : 'google app', !way.connected)
  }
  // the person approves what the card shows, and the name and notes reach the AI in later chats: no character they
  // cannot see or that turns the text around (hiddenText)
  for (const [field, v] of [['name', a.data.name], ['notes', a.data.notes], ['why', a.data.why]] as const) {
    if (v && hiddenText(v)) return early(`No card: the ${field} contains invisible or direction-changing characters (zero-width, bidi, tag or private-use characters, or variation selectors). The ${field} must be plain, visible text: call connect_service again without them.`, 'hidden text')
  }
  // an address that carries the service's key (a query value or a path token), or the AI's address with the key written
  // as the mark: the card shows it with the mark and the person pastes the full address into a sealed field, like a key;
  // the key is never stored, shown or sent to the AI (docs/decisions/20261129-key-in-address-sealed.md)
  let addressKey = false
  if (a.data.url && !a.data.connection && !a.data.template) {
    const split = splitAddressKeys(a.data.url)
    if (split === 'host' || split === 'fragment') return early('No card: this address holds a key in its domain name or after "#", which cannot be kept safe. Look in the service\'s docs for an address that takes the key separately (as a header or a key field).', 'key in host')
    if (split) { a.data.url = split.url; addressKey = true }
    else { try { addressKey = decodeURIComponent(a.data.url).includes(ADDRESS_KEY_MARK) } catch { /* not an address: the checks below say so */ } }
  }
  // the fields are shown on the card and saved with the connection: a key in one of them would end up there. The
  // address gets the stricter check (a known key prefix, a key-named query value): MCP addresses often carry a
  // generated instance id, which is no key.
  for (const [field, v] of [['name', a.data.name], ['url', a.data.url], ['authHeader', a.data.authHeader], ['notes', a.data.notes], ['why', a.data.why]] as const) {
    if (v && ((field === 'url' ? addressHasSecret(v) : hasSecret(v)) || exec.redact(v) !== v)) return early(`No card: the ${field} looks like it contains a key, token or password. Never put one in connect_service: the person pastes the key into the card, which keeps it from you. Call connect_service again without it.`, 'secret in input')
  }
  const why = a.data.why?.trim() ? oneLine(a.data.why) : undefined
  const expiresAt = () => new Date(Date.now() + rt.askUserTimeoutMs()).toISOString()
  let card: Extract<TurnRequest, { kind: 'connect_service' }>
  /** the person's own connection a reconnect card is for (the card signs in again or takes a new key for it) */
  let existing: Row | null = null
  let switchToSignIn: string | null = null
  /** the listed service the AI's name pretends to be at an address that is not its official one (the card says so) */
  let claimed: CatalogService | undefined
  /** the AI's address for a listed service, which the card did not use */
  let note: string | undefined

  if (gApp && gAppCard) {
    // Gmail, Calendar, Docs or Sheets. An owner or admin (#253): the card offers the team's shared Google account (the
    // dialog of Admin › Connected apps) and their own on the app's page, as the welcome tools step does. A member: their
    // own on its page only
    card = { kind: 'connect_service', requestId: uuidv7(), target: 'google_app', googleApp: gApp, name: APP_NAMES[gApp], scope: 'personal', ...(gAppReconnect ? { reconnect: true } : isAdmin(viewer.role) ? { teamOffer: true } : {}), ...(why ? { why } : {}), expiresAt: expiresAt() }
  } else if (a.data.connection) {
    // the person's own connection (or, for an owner or admin, a team connection): anyone else's is the same as none
    const r = getRow(db, a.data.connection)
    const teamFix = !!r && r.scope === 'team' && isAdmin(viewer.role) && !r.google_app
    if (!r || (!teamFix && (r.scope !== 'personal' || r.owner_user_id !== viewer.id))) return early('No card: there is no such connection of this person. Use the id listed under "Connected services".', 'no connection')
    // fixing a team connection is management: an owner or admin whose sign-in has not stepped up hears the step-up
    if (teamFix && !mayManageNow(rt.ctx, viewer.id, viewer.role)) return early(STEP_UP_TOOL_TEXT, STEP_UP_REASON)
    // an app on the person's computer has no sign-in or key, and only the person sets its command, in Settings on
    // that computer (docs/decisions/20261118-local-app-connectors.md): never a card
    if (r.local_app && onServer(r)) return early(`${r.name} is a program on the team server: it has no sign-in or key to give here; whoever manages it checks it again or removes and adds it in ${SCREEN.connectors(L, r.name)}. No card was shown.`, 'program on the team server')
    if (r.local_app) return early(`${r.name} is an app on the person's computer: it has no sign-in or key, and only the person sets it up, in ${SCREEN.connectors(L, r.name)} in the desktop app on that computer. No card was shown.`, 'app on the computer')
    // the person's own Gmail, Calendar, Docs or Sheets: the same card as asking for it by name (a new sign-in when it
    // needs one, the words of its state otherwise)
    if (r.google_app) return connectServiceRun(exec, { name: APP_NAMES[r.google_app], ...(a.data.why ? { why: a.data.why } : {}) })
    // made from an admin's template: that template's card, for the same connection
    if (r.template_id) return connectServiceRun(exec, { name: r.name, template: r.template_id, ...(a.data.why ? { why: a.data.why } : {}) })
    if (!teamFix && offByTeam(db, r)) return early(ownOff(r.name, viewer, L), 'personal connections off')
    // the person asked to change its key or sign in again (another account, more access) while it works: the same card;
    // a new key is checked before it replaces the old one. A team connection: an admin fixes it here too
    const broken = teamFix ? r.status !== 'connected' : ownNeedsSignIn(r, viewer.id)
    if (r.auth === 'none' || (!broken && !a.data.replaceKey)) return early(`"${r.name}" does not need a new sign-in or key now (${stateOf(r)}). Its tools are yours in this chat; if you do not have them now, from the person's next message.`, 'connection fine', false)
    existing = r
    card = reconnectCard(r, why, expiresAt())
    if (!broken && keyedAuth(r.auth)) card = { ...card, replaceKey: true }
  } else if (a.data.template) {
    // an admin's template: only one that is for this person (anyone else's is the same as none)
    const t = getTemplate(db, a.data.template)
    if (!t || !templateCovers(db, t.id, viewer.id)) return early('No card: there is no such template for this person. Use the id listed under "Connected services", or fill in the service (kind, url, auth).', 'no template')
    const mine = fromTemplate(db, t.id, viewer.id)
    if (templateDone(mine)) return early(`"${t.name}" is already connected with this person's own key. Its tools are yours in this chat; if you do not have them now, from the person's next message.`, 'template connected', false)
    // one they connected before whose key or sign-in stopped working: the card says it is a reconnect
    card = { ...templateCard(t, why, expiresAt()), ...(mine ? { reconnect: true } : {}) }
  } else if (target === 'google_drive') {
    let d: ReturnType<ReturnType<typeof googleDriveOf>['status']>
    try { d = googleDriveOf(rt.ctx).status(spec.userId) } catch { return early('Google Drive cannot be connected for this account now.', 'drive unavailable') }
    if (!d.configured) return early('Google Drive is not set up for this team yet: the team\'s owner or an admin has to set it up first (docs/INTEGRATIONS.md). No card was shown: tell the person in plain words that Drive cannot be connected yet and who can set it up; do not say a card is or will be shown.', 'drive not configured')
    if (d.status === 'connected') return early(`Google Drive is already connected for this person. Its tools (${DRIVE_TOOL_NAMES.join(', ')}) are yours in this chat; if you do not have them now, from the person's next message.`, 'drive connected', false)
    // a Drive the team shares with this person counts as connected, as on the My setup card (myTools.ts): nothing to ask
    // (a shared chat: not the Drives' names, which are the person's to know, not everyone's here)
    if (d.teamShares?.length) return early(`Google Drive is connected for this person through ${d.teamShares.length === 1 ? 'a Drive' : `${d.teamShares.length} Drives`} the team shares with them (${exec.shared ? 'the person sees their names in Settings' : d.teamShares.map((x) => `"${oneLine(x.name)}"`).join(', ')}; only the folders shared there). Its tools (${DRIVE_TOOL_NAMES.join(', ')}) are yours in this chat; if you do not have them now, from the person's next message. Do not ask them to connect it. They can also connect their own Drive in ${SCREEN.connectors(L, 'Google Drive')}.`, 'drive team share', false)
    // an owner or admin may also share a Drive with the team from the card (the dialog of Admin › Connected apps)
    card = { kind: 'connect_service', requestId: uuidv7(), target, name: 'Google Drive', scope: 'personal', ...(isAdmin(viewer.role) ? { teamOffer: true } : {}), ...(why ? { why } : {}), expiresAt: expiresAt() }
  } else {
    // a service in the app's list (shared/src/service-catalog.ts), compared by how its name looks ("Nоtion" with a
    // Cyrillic о, "노션"): at its official address, or under its own name at its official host (another path, or no
    // address at all), it is that service, with the list's address, sign-in and spelling. Its name at any other address
    // (a self-hosted or regional edition, or a made-up one) is not that service: an unknown service, named by its host,
    // so no card reads as the listed service's while it connects somewhere else (owner decision 2026-11-12).
    // (trustedServiceName, the same rule the step line uses) a name that mixes Latin with another alphabet inside a word
    // ("Nоtion" with a Cyrillic о) is never shown as given either, whatever look-alike table it gets past
    const trusted = trustedServiceName(a.data.name, a.data.url)
    const listed = trusted.listed
    const posing = !listed && a.data.url && trusted.name !== a.data.name ? trusted.name : null
    claimed = trusted.claimed
    if (listed && a.data.url && officialService(a.data.url)?.id !== listed.id) note = replacedNote(a.data.url, listed)
    let kind = listed ? CATALOG_KIND : a.data.kind
    const url = listed ? listed.url : a.data.url
    let auth = listed ? CATALOG_AUTH : a.data.auth
    // the person said they have a key (method key): a listed service that takes one at its official address (the list's
    // `key`, from its own docs) gets the key card, with the list's page where the key is made; one that only signs in
    // keeps its sign-in card, and the AI is told so (audit 2026-12-02 #6: "I have an API key" got a sign-in card while
    // the AI promised a key field). Never a rule for one service: the list says which take a key.
    const listedKey = listed ? catalogKeyOf(listed) : null
    if (listed && a.data.method === 'key') {
      if (listedKey) { auth = 'bearer'; if (!a.data.keyPage && !a.data.keyHelp) a.data.keyPage = listedKey.page }
      else note = [note, `${listed.name} connects only by signing in at ${listed.name}, not with a key: the card shows a sign-in, with no key field. Tell the person in one line that their key is not needed.`].filter(Boolean).join(' ')
    }
    const scope = a.data.scope ?? 'personal'
    // who can do it instead, by name, and where (docs/DECISIONS.md "Refusals say why, who and what next"). First, so a
    // member never learns anything about the team's connections from a team request (nor is anything asked first).
    if (scope === 'team' && !isAdmin(viewer.role)) {
      return early(`Only an admin can add a team connection, and this person is not one. ${refusal({ done: 'No card was shown.', why: { kind: 'permission', what: 'team connections are added by admins', grant: ['an admin'], how: SCREEN.adminMcp(L) }, next: 'offer a personal connection instead (scope personal), or tell them an admin can add it for the team' })}`, 'team needs an admin')
    }
    // an owner or admin whose sign-in has not stepped up: a team connection is management (auth/manage-context.ts), so
    // no card that its button would refuse; the one step-up answer (chat/step-up.ts)
    if (scope === 'team' && !mayManageNow(rt.ctx, viewer.id, viewer.role)) return early(STEP_UP_TOOL_TEXT, STEP_UP_REASON)
    // an unlisted MCP address whose kind or sign-in the AI did not know (or guessed as a sign-in): the service is asked
    // first, so the card offers what it really takes (no dead-end sign-in button) or there is no card at all. Not when a
    // connection or a template at that address is already there: its own kind and sign-in, and the checks below decide
    if (!listed && url && kind !== 'http' && (!kind || !auth || auth === 'oauth')) {
      const prior = priorAt(db, viewer.id, scope, url)
      if (prior) { kind = prior.kind; auth = prior.auth }
      else {
        if (spec.clientKind === 'schedule') return { content: json({ skipped: true, reason: 'a scheduled run: nobody is there to finish a card. Say in the result that the person can ask you to connect it in a chat.' }), summary: `${CONNECT_TOOL} -> skipped (scheduled run)` }
        if (scope === 'personal' && !getTeamSettings(db).personalIntegrations) return early(`This team does not allow personal connections now (an admin turned them off). ${isAdmin(viewer.role) ? 'This person is an admin and can add it for the team instead (scope team).' : refusal({ done: 'No card was shown.', why: { kind: 'permission', what: 'personal connections are off for the team', grant: ['an admin'], how: `in ${SCREEN.adminSettings(L)}` }, next: 'tell the person to ask an admin, or to ask for a team connection' })}`, 'personal connections off')
        const asked = await entranceAt(exec, url)
        if ('refused' in asked) return early(asked.refused, 'not checked')
        const found = asked.found
        if (found === 'unreachable') return early(`${url} did not answer just now (no answer, or its name did not resolve), so it was not checked and no card was shown. This says nothing about whether it can be connected: tell the person in one sentence and offer to try again in a moment; never say it cannot be connected.`, 'not reachable now')
        if (found === 'none') return early(noEntrance(url, { any: exec.browser, app: !!exec.appWindow, chrome: exec.chromeProfiles.some((p) => !p.app && p.online) }), 'no AI entrance')
        kind = 'mcp'
        // a service that offers a sign-in may also take a key (Linear's does): the person who said they have a key gets
        // the key card, and the service's own check of the key on Connect says whether it does
        auth = found === 'open' ? 'none' : found === 'sign_in' && a.data.method !== 'key' ? 'oauth' : auth === 'header' ? 'header' : 'bearer'
      }
    }
    const missing = [!kind && 'kind', !url && 'url', !auth && 'auth'].filter(Boolean)
    if (missing.length) return early(`Invalid input: a service needs ${missing.join(', ')}. Find them in the service's documentation (its MCP endpoint or API base, and how it signs in).`, 'invalid input')
    // the same field checks as a connection added in Settings (https only, no user name or password, the header's name)
    const input = IntegrationInput.safeParse({ kind, name: listed ? listed.name : posing ?? a.data.name, url, auth, authHeader: auth === 'header' ? a.data.authHeader ?? null : null, notes: kind === 'http' ? a.data.notes ?? null : null, writePolicy: 'ask' })
    if (!input.success) return early(zodText(input.error), 'invalid input')
    const svc = integrationsOf(rt.ctx)
    let authHeader: string | null = null
    if (auth === 'header') {
      try { authHeader = svc.headerName(input.data.authHeader ?? null, L) } catch { return early('Invalid input: authHeader cannot carry a key (a reserved header such as Authorization, Cookie or Content-Type). Use auth bearer for "Authorization: Bearer", or the header the service\'s documentation names.', 'invalid input') }
    }
    const address = normUrl(input.data.url)
    if (obviouslyPrivate(address)) return early('That address names this computer or a private or office network, which connections may not use. Use the service\'s public https address from its documentation.', 'private address')
    // what this person already uses for this service (their own, one made from a template, a team one they may use):
    // a working one is said, without a card; their own that needs a sign-in or a new key gets a card for that same
    // connection, never a second one (QA bug 2: a member's own Notion and the team's Notion template)
    const { rows, count } = connectRows(db, viewer.id, scope)
    // the whole address (a query can name another instance of a service), as the earlier same-address check did
    // (`another`: the person asked for one more connection of the same service, as Settings allows: a working one does
    // not count as the same then, nor one of the other scope (a member's own beside a team one they cannot fix). One of
    // this scope that does not work still does: it is fixed first, never left beside a new one under the same name, as
    // two "Higgsfield" rows were in Admin, 2026-12-11)
    const same = rows.filter((r) => sameAddress(r.url, address) && !(a.data.another && (works(r) || r.scope !== scope)))
    // a connection is named only to someone who may use it (an admin's team request sees every team connection, not
    // only theirs: one limited to other people is said without its name)
    const usable = (r: Row) => r.scope === 'personal' || mayUse(db, r, viewer.id)
    const working = same.find(works)
    if (working && !usable(working)) return early(`A team connection to this address already exists and works, but this person is not among the people who may use it. An admin can change who may use it in ${SCREEN.adminMcp(L)}. No card was shown.`, 'already connected')
    // a member's own one while the team has them off: kept, but its tools are not offered (store.ts usable), so the AI
    // must not say they are (QA TC-2930)
    if (working && offByTeam(db, working)) return early(ownOff(working.name, viewer, L), 'personal connections off')
    // the person asked to change the key of their own working connection here: its card, the key checked before it replaces
    const replacing = !!working && !!a.data.replaceKey && !working.template_id && !working.google_app && !working.local_app && working.auth !== 'none'
      && (working.scope === 'personal' ? working.owner_user_id === viewer.id : isAdmin(viewer.role))
    if (working && !replacing) return early(`${working.scope === 'team' ? `A team connection, "${working.name}",` : `This person's own connection "${working.name}"`} is already connected to this service. Its tools are yours in this chat; if you do not have them now, from the person's next message. No card was shown.${note ? ` ${note}` : ''}`, 'already connected', false)
    const own = same.find((r) => r.scope === 'personal' && r.owner_user_id === viewer.id)
    const ownTemplate = own?.template_id ? getTemplate(db, own.template_id) : null
    // a team connection that does not work, asked for by an owner or admin: they fix it on its card here
    const teamBroken = !working && isAdmin(viewer.role) ? same.find((r) => r.scope === 'team' && r.status !== 'connected' && !r.google_app && r.auth !== 'none') : undefined
    if (working && replacing) {
      existing = working
      card = { ...reconnectCard(working, why, expiresAt()), ...(keyedAuth(working.auth) ? { replaceKey: true as const } : {}) }
    } else if (teamBroken && a.data.another && input.data.auth === 'oauth' && keyedAuth(teamBroken.auth)) {
      // it was set up with a key, the service signs in, and the person asked for another way in (they passed on its key
      // card): its card offers the sign-in, and signing in switches that same connection to it (finishCard
      // connectSecret), never a second one beside it. Without `another` its key card comes first, as before
      existing = teamBroken
      switchToSignIn = teamBroken.auth
      const r = reconnectCard(teamBroken, why, expiresAt())
      card = { ...r, service: { ...r.service!, auth: 'oauth', authHeader: null } }
    } else if (teamBroken) {
      existing = teamBroken
      card = reconnectCard(teamBroken, why, expiresAt())
    } else if (own && !own.template_id) {
      if (!getTeamSettings(db).personalIntegrations) return early(`This person's own connection "${own.name}" ${needsWhat(own)}, but this team does not allow personal connections now (an admin turned them off), so no card was shown. Tell the person to ask an admin.`, 'personal connections off')
      existing = own
      card = reconnectCard(own, why, expiresAt())
    } else if (ownTemplate) {
      // their own connection from an admin's template: its card, for the same connection (templates.ts connect updates it)
      card = { ...templateCard(ownTemplate, why, expiresAt()), reconnect: true }
    } else {
      // an admin's template for this person at this address: their own key goes there through the template, not as
      // a second connection of their own
      const tpl = (db.query('SELECT id FROM integration_templates ORDER BY name, id').all() as { id: string }[])
        .map((r) => getTemplate(db, r.id)!).find((t) => t && sameAddress(t.url, address) && templateCovers(db, t.id, viewer.id))
      if (tpl) {
        const mine = fromTemplate(db, tpl.id, viewer.id)
        if (templateDone(mine)) return early(`"${tpl.name}" (an admin's template) is already connected with this person's own key. Its tools are yours in this chat; if you do not have them now, from the person's next message.`, 'template connected', false)
        // not a new connection of their own: no team / personal-connections / limit / same-address checks for it
        card = { ...templateCard(tpl, why, expiresAt()), ...(mine ? { reconnect: true } : {}) }
      } else {
        // a listed service that signs in only through the team's own app (Asana, HubSpot, Box): a card would only end
        // at the service's refusal. An admin sets it up once (Admin, as a template); a member asks an admin for it
        if (listed && teamAppOf(listed)) {
          return early(isAdmin(viewer.role)
            ? `${listed.name} signs in only through an app the team makes at ${listed.name}. No card was shown. This person is an admin: tell them to set it up once in ${SCREEN.adminMcp(L)} (open ${listed.name}, make the app as its guide says, paste its client ID and secret, as a template), after which everyone it is for signs in with their own account.`
            : refusal({ done: 'No card was shown.', why: { kind: 'permission', what: `${listed.name} signs in only through an app the team sets up`, grant: ['an admin'], how: SCREEN.adminMcp(L) }, next: `tell the person to ask an admin to set up ${listed.name}: "Ask admin to add it" on its page in ${SCREEN.connectors(L, listed.name)}` }), 'needs the team app')
        }
        if (scope === 'personal' && !getTeamSettings(db).personalIntegrations) {
          return early(`This team does not allow personal connections now (an admin turned them off). ${isAdmin(viewer.role) ? 'This person is an admin and can add it for the team instead (scope team).' : refusal({ done: 'No card was shown.', why: { kind: 'permission', what: 'personal connections are off for the team', grant: ['an admin'], how: `in ${SCREEN.adminSettings(L)}` }, next: 'tell the person to ask an admin, or to ask for a team connection' })}`, 'personal connections off')
        }
        // the same limits Settings applies (service.ts personalRoom): waiting ones never fill the limit, and at their own
        // cap the card's Connect replaces the oldest one that may go (only when none may go is there no card)
        const room = scope === 'personal' ? svc.personalRoom(viewer.id, input.data.auth) : count >= MAX_TEAM ? 'working' : 'ok'
        if (room === 'working') return early(`There are already ${scope === 'personal' ? `${MAX_PERSONAL} working personal` : `${MAX_TEAM} team`} connections, the most there can be. One can be removed in ${scope === 'personal' ? SCREEN.connectors(L) : SCREEN.adminMcp(L)} first, then ask again.`, 'limit')
        if (room === 'waiting') return early(`${MAX_PERSONAL_WAITING} of this person's connections are still waiting for their first sign-in, and none of them can make room now (each was tried in the last hour, or has its own app). To add another, the person signs in to one of them or removes one in ${SCREEN.connectors(L)}, then asks again. No card was shown.`, 'limit')
        // one that does not work and is not this person's to fix (a team connection): an admin fixes it
        const dup = same[0]
        if (dup) {
          const fix = `It needs attention: ${dup.scope === 'team' ? `an admin can fix it in ${SCREEN.adminMcp(L)}` : `the person can fix ${methodOf(dup.auth) ? `its ${methodOf(dup.auth)}` : 'it'} in ${SCREEN.connectors(L)}`}.`
          return early(`${dup.scope === 'team' ? 'A team connection' : 'A connection of this person'} to this address already exists${usable(dup) ? `: "${dup.name}", ${stateOf(dup)}` : ''}. ${fix} No card was shown.`, 'already exists')
        }
        // an HTTP API's usage notes go into api_request's description in later chats: the card shows them, and the
        // connection is saved with exactly what it showed (cleaned as the store cleans them, so nothing changes on the way)
        const notes = input.data.kind === 'http' ? cleanNotes(input.data.notes) : null
        card = {
          kind: 'connect_service', requestId: uuidv7(), target: 'service', name: oneLine(input.data.name), scope,
          service: { kind: input.data.kind, url: address, host: new URL(address).host, auth: input.data.auth, authHeader }, ...(why ? { why } : {}), ...(notes ? { notes } : {}), ...(addressKey ? { addressKey: true as const } : {}),
          ...(claimed ? { notOfficial: { name: claimed.name, url: claimed.url } } : {}), expiresAt: expiresAt(),
        }
      }
    }
  }

  // the step line names what the card names (QA TC-135 retest). stepLabel already gives the trusted name from the AI's
  // input (the host for an address that is not a listed service's official one); a step takes one patch per call
  // (TurnExec.patchToolStep), so the card's own name (a template's or a reconnect's) goes with the outcome below
  // the key page the AI found, on a key card only, when it is on the service's own site (else the AI is told)
  if (card.service && (card.service.auth === 'bearer' || card.service.auth === 'header') && (a.data.keyPage || a.data.keyHelp)) {
    const links = keyLinksFor({ keyPage: a.data.keyPage, keyHelp: a.data.keyHelp }, card.service.url)
    card = { ...card, ...(links.keyPage ? { keyPage: links.keyPage } : {}), ...(links.keyHelp ? { keyHelp: links.keyHelp } : {}) }
    if (a.data.keyPage && !links.keyPage && links.keyHelp) links.dropped.push(`The card links ${links.keyHelp} as help about getting the key, not as the page where the key is made.`)
    if (links.dropped.length) note = [note, ...links.dropped, 'You may name the page in words after the card, as what it is.'].filter(Boolean).join(' ')
  }
  const shownLabel = stepLabel(CONNECT_TOOL, { name: card.name, target: card.target }, L, NO_BROWSER_TOOLS)
  // the captured key: saved as if the person had pasted it on the card, with no card, where it may go; else the card,
  // whose first line says why (the AI says it too)
  if (captured) {
    const direct = await connectCaptured(exec, viewer, card, existing, captured, shownLabel)
    if (direct.result) return direct.result
    if (direct.lead) card = { ...card, lead: direct.lead }
    note = [note, direct.note].filter(Boolean).join(' ')
  }
  // a scheduled run: nobody is there to finish a card (waitForPerson would answer at once)
  if (spec.clientKind === 'schedule') {
    patchStep(exec, (st) => ({ detail: tr('connectNotConnected', L), ...relabel(st.label, shownLabel) }))
    return { content: json({ skipped: true, reason: 'a scheduled run: nobody is there to finish a card. Say in the result that the person can ask you to connect it in a chat.' }), summary: `${CONNECT_TOOL} -> skipped (scheduled run)` }
  }
  return withShown(await cardAndWait(exec, viewer, card, existing, note, shownLabel, switchToSignIn), card)
}

/** Which card this is, as the AI is told it (ConnectCardShown): the same cases the web card shows (web/src/lib/
 * connectCard.ts connectCase). The AI never says before the call which card comes; it describes it from this. */
export function cardShown(card: Card): ConnectCardShown {
  const reconnect = !!card.reconnect
  if (card.target === 'program') return { kind: 'program', reconnect }
  if (card.target === 'google_drive' || card.target === 'google_app') return { kind: 'google_sign_in', reconnect }
  if (card.addressKey) return { kind: 'address_with_key', reconnect }
  const auth = card.service?.auth
  return { kind: auth === 'bearer' || auth === 'header' ? 'key' : auth === 'oauth' ? 'sign_in' : 'nothing_to_give', reconnect }
}
/** the card's kind added to a result of the AI's that is a JSON object (a text answer is left as it is) */
function withShown(out: ToolOut, card: Card): ToolOut {
  const first = out.content[0]
  if (!first || first.type !== 'text') return out
  let v: unknown
  try { v = JSON.parse(first.text) } catch { return out }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return out
  return { ...out, content: [{ type: 'text', text: JSON.stringify({ card: cardShown(card), ...v }) }, ...out.content.slice(1)] }
}

/** The card shown, the wait for the person, and what it came to, for the AI. */
async function cardAndWait(exec: TurnExec, viewer: Viewer, card: Card, existing: Row | null, note: string | undefined, shownLabel: string, switchFrom: string | null = null): Promise<ToolOut> {
  const { rt } = exec
  const db = rt.db, L = exec.spec.locale
  // a reconnect card is for the person's own connection: another key or sign-in goes to it, and Not now never removes it
  const kept: ConnectCard = { integrationId: existing?.id ?? null, running: null, changed: false, version: existing?.version ?? null, created: false, lastProblem: null, replaceKey: !!card.replaceKey, switchFrom }
  exec.connectCards.set(card.requestId, kept)
  // when this call's result cannot reach the AI (the answer is stopped meanwhile): the next message says what the card
  // came to, read from its connection then (chat/earlier-cards.ts)
  exec.describeCard?.(card.requestId, laterOutcome(exec, card, kept, viewer))
  let answer: unknown
  try { answer = await exec.waitForPerson(card, { timeoutMs: rt.askUserTimeoutMs() }) } finally { exec.connectCards.delete(card.requestId) }
  // a connect still running when the card closed: what it makes is the answer (connected, or added but not working),
  // never "skipped" for a connection that then appears
  if (kept.running) await kept.running.catch(() => {})
  const o = ConnectOutcome.safeParse(answer)
  if (o.success && o.data.outcome === 'connected' && 'drive' in o.data) {
    return o.data.teamOnly ? teamOnlyResult(exec, 'Google Drive', L, shownLabel) : connectedResult(exec, { name: 'Google Drive', status: 'connected', tools: [...DRIVE_TOOL_NAMES] }, true, shownLabel)
  }
  if (o.success && o.data.outcome === 'connected' && 'googleApp' in o.data) {
    const name = APP_NAMES[o.data.googleApp]
    if (o.data.teamOnly) return teamOnlyResult(exec, name, L, shownLabel)
    // connected, but its tools cannot be reached right now, or its state cannot be read again: said, never "its tools are yours"
    const now = googleAppNow(exec, viewer, o.data.googleApp)
    const toolsNote = !now ? `${name} was connected when the card finished, but its state could not be read again just now. Do not say its tools are ready: if you do not have them, say so and offer to try again in a while.`
      : now.down ? now.text : "Its tools are yours in this chat; if you do not have them now, from the person's next message."
    return connectedResult(exec, { name, status: 'connected', note: toolsNote }, true, shownLabel)
  }
  // a Google app's card that closed without "I've connected it": the sign-in is on the app's page, so the person may have
  // finished it there. What the AI is told is the app's state now, whichever way the card closed (QA TC-8034)
  if (card.target === 'google_app' && card.googleApp) {
    const now = googleAppNow(exec, viewer, card.googleApp, !!card.teamOffer)
    const timedOut = !(o.success && o.data.outcome === 'skipped')
    if (now?.teamOnly && timedOut) return teamOnlyResult(exec, card.name, L, shownLabel)
    if (now?.teamOnly) {
      patchStep(exec, (st) => ({ detail: tr('connectConnected', L), ...relabel(st.label, shownLabel) }))
      return { content: json({ skipped: true, reason: `The person pressed Not now on the card. ${teamOnlyNote(card.name, L)}` }), summary: `${CONNECT_TOOL} -> skipped (connected for the team)` }
    }
    if (now?.connected && timedOut) return connectedResult(exec, { name: card.name, status: 'connected', note: now.text }, true, shownLabel)
    if (now?.connected) {
      patchStep(exec, (st) => ({ detail: tr('connectConnected', L), ...relabel(st.label, shownLabel) }))
      return { content: json({ skipped: true, reason: `The person pressed Not now on the card. ${now.text} Do not use it for this request unless they ask.` }), summary: `${CONNECT_TOOL} -> skipped (connected)` }
    }
    if (timedOut) {
      patchStep(exec, (st) => ({ detail: tr('connectNotConnected', L), ...relabel(st.label, shownLabel) }))
      const reason = `The card closed with no answer (its time ran out, or the answer was stopped). ${now?.text ?? `Whether ${card.name} is connected could not be checked: do not say it is.`}`
      return { content: json({ skipped: true, reason }), summary: `${CONNECT_TOOL} -> skipped (no answer)` }
    }
  }
  // the connection the card made, as it is now (the card's own id, not one the outcome names)
  let made = kept.integrationId ? getRow(db, kept.integrationId) : null
  // changed or removed in Settings › Connectors or Admin while the card was open: not the connection the card showed, so not "connected"
  // through it
  if (kept.integrationId && (!made || (card.target === 'service' && !asShown(made, card, kept)))) { made = null; kept.changed = true }
  // a key change the person closed (or that timed out): nothing changed, the old key still works
  if (kept.replaceKey && !(o.success && o.data.outcome === 'connected')) {
    patchStep(exec, (st) => ({ detail: tr('connectNotConnected', L), ...relabel(st.label, shownLabel) }))
    return { content: json({ skipped: true, happened: `No new key was saved: the card closed without a new key that the service took. The old key is still the one in use, and it was not checked again here.`, reason: `The key was not changed: the card closed without a new key that the service took. "${made?.name ?? card.name}" keeps working with its old key; say so in one sentence.` }), summary: `${CONNECT_TOOL} -> key not changed` }
  }
  if (made?.status === 'connected') { const tools = toolNames(exec, made); return connectedResult(exec, { name: made.name, status: made.status, happened: happenedOf(made), ...(tools ? { tools } : {}), ...(note ? { note } : {}) }, false, shownLabel) }
  // saved, checked without a clear answer (the card's outcome, or a card that closed while it read so): the AI confirms it
  if (made && unconfirmedRow(made) && !made.local_app) return unconfirmedResult(exec, made, shownLabel)
  patchStep(exec, (st) => ({ detail: tr('connectNotConnected', L), ...relabel(st.label, shownLabel) }))
  const switchToKey = o.success && o.data.outcome === 'skipped' && !!o.data.switchToKey
  const reason = switchToKey ? `The service offers no sign-in for apps, and the person pressed "connect with a key" on the card: call connect_service again now with the same url and auth bearer (and keyPage or keyHelp if you found one). Do not suggest signing in.`
    : made ? `"${made.name}" ${kept.created ? 'was added but is not working yet' : 'is still not working'} (${stateOf(made)}); ${made.scope === 'team' ? `an admin can fix it in ${SCREEN.adminMcp(L)}` : `the person can fix it in ${SCREEN.connectors(L)}`}`
    : kept.changed ? 'the connection this card made was changed or removed in Settings › Connectors or Admin while the card was open, so the card connected nothing; ask the person whether to connect it again' : undefined
  const lastProblem = made?.last_error ? codeOnly(made.last_error) : kept.lastProblem
  const dismissed = o.success && o.data.outcome === 'skipped'
  const happened = switchToKey ? 'Nothing was connected: the person chose to connect with a key instead of signing in.'
    : made ? happenedOf(made)
    : kept.changed ? 'Nothing was connected through this card: its connection was changed or removed in Settings while the card was open.'
    : `Nothing was connected: ${dismissed ? 'the person pressed Not now on the card' : 'the card closed with no answer (its time ran out, or the answer was stopped)'}${lastProblem ? `, after the service did not accept what was entered (${lastProblem}); that entry was not kept` : ''}.`
  return { content: json({ skipped: true, happened, ...(reason ? { reason } : {}), ...(lastProblem ? { lastProblem } : {}), ...(switchToKey ? { switchToKey: true } : {}), ...(note ? { note } : {}) }), summary: `${CONNECT_TOOL} -> skipped` }
}

/** connect_service with a captured key: the connection made or updated with it and checked, with no card, when the
 * key may go there (captured-keys.ts mayGoTo) and the service takes a key; `result` is what the AI is told. Without
 * `result`: the card is shown instead, with `lead` as its first line and `note` for the AI. */
async function connectCaptured(exec: TurnExec, viewer: Viewer, card: Card, existing: Row | null, k: CapturedKey, label: string): Promise<{ result?: ToolOut; lead?: string; note?: string }> {
  const { rt, spec } = exec
  const L = spec.locale
  const s = card.service
  const host = (() => { try { return s ? new URL(s.url).host : card.name } catch { return card.name } })()
  const from = k.site ?? 'a page whose site is not known'
  if (card.target !== 'service' || !s || !keyedAuth(s.auth) || card.addressKey) {
    return { lead: tr('connectCapturedNotKey', L, { name: card.name }), note: `The captured key was not used: ${card.name} does not take a key this way (${s?.auth === 'oauth' ? 'the person signs in at the service' : 'it has no key field'}), so the card shows its own way. Say so in one line.` }
  }
  // a scheduled run: nobody asked for it now, and nobody could answer the card
  if (spec.clientKind === 'schedule') return { result: { content: [{ type: 'text', text: 'Not connected: a key made in a scheduled run is not put into a connection. Say in the result that the person can ask you to connect it in a chat.' }], isError: true, summary: `${CONNECT_TOOL} -> captured key refused (scheduled run)` } }
  const said = (() => { try { return ownRecentMessages(rt.db, spec.chatId, spec.userId) } catch { return [] } })()
  if (!mayGoTo(k, s.url, (site) => namedBy(said, site, card.name))) {
    const sameSite = !!k.site && k.site === siteOf(s.url)
    return sameSite
      ? { lead: tr('connectCapturedConfirm', L, { host }), note: `The key was made on ${from}, the service's own site, but the person never named this service in their messages, so it was not connected on its own: the card asks the person to paste the key they see on the page. Say that in one line.` }
      : { lead: tr('connectCapturedOtherSite', L, { site: k.site ?? '?', host }), note: `The captured key came from ${from}, which is not ${host}'s own site, so it was not sent there: the card asks the person to paste it. Say that in one line.` }
  }
  // a team connection: the admin's own click on its card (who may use it is chosen there)
  if (card.scope === 'team') return { lead: tr('connectCapturedTeam', L, { host }), note: 'A team connection is added on its card by the admin (who may use it is chosen there): the card asks them to paste the key they see on the page. Say that in one line.' }
  const kept: ConnectCard = { integrationId: existing?.id ?? null, running: null, changed: false, version: existing?.version ?? null, created: false, lastProblem: null, replaceKey: !!card.replaceKey }
  const notConnected = () => patchStep(exec, (st) => ({ detail: tr('connectNotConnected', L), ...relabel(st.label, label) }))
  let res: TurnConnectResult
  try { res = await connectSecret(rt.ctx, exec, viewer, card, kept, k.reveal(), {}, L, false) } catch (e) {
    notConnected()
    const why = exec.redact(e instanceof Error ? e.message : String(e)).slice(0, 300)
    return { result: { content: [{ type: 'text', text: `Nothing was saved with the captured key: ${why}. Say so in one line.` }], isError: true, summary: `${CONNECT_TOOL} -> captured key not saved` } }
  }
  const made = kept.integrationId ? getRow(rt.db, kept.integrationId) : null
  const vault = existingVault(spec.turnId)
  if (res.state === 'connected' && made) {
    vault?.used(k.id)
    const tools = toolNames(exec, made)
    return { result: connectedResult(exec, { name: made.name, status: made.status, ...(tools ? { tools } : {}), note: `Saved with the key you made on ${from} (you never saw it) and checked by ${made.name}: it works. Say that you made the key and connected it.` }, false, label) }
  }
  if (res.state === 'unconfirmed' && made) { vault?.used(k.id); return { result: unconfirmedResult(exec, made, label) } }
  // the service did not take it: a connection this call made that never worked goes again (as "Not now" on the card)
  const lastProblem = made?.last_error ? codeOnly(made.last_error) : res.state === 'retry' && res.lastError ? oneLine(exec.redact(res.lastError)).slice(0, 200) : null
  if (made && kept.created && made.status !== 'connected') { try { await integrationsOf(rt.ctx).remove(viewer, made.id) } catch { /* left in Settings; said below */ } }
  notConnected()
  const kept2 = kept.replaceKey ? ' The old key is unchanged and keeps working.' : made && !kept.created ? '' : ' Nothing new was saved.'
  return { result: { content: json({ connected: false, saved: false, reason: `${host} did not take the key captured from ${from}${lastProblem ? ` (${lastProblem})` : ''}.${kept2} Say exactly that in one line; then make a new key on the page and capture it again, or call connect_service without capturedKey so the person pastes one on the card.` }), summary: `${CONNECT_TOOL} -> captured key not taken` } }
}

/** A Google app as it is for this person right now, in the words the AI is told (null: it could not be read).
 * `teamOffer`: their card offered Connect for the team, so `teamOnly` says a team connection works that leaves them out;
 * only for someone who is an owner or admin now, since the admin read names the team's account. */
function googleAppNow(exec: TurnExec, viewer: Viewer, id: GoogleAppId, teamOffer = false): { connected: boolean; down: boolean; teamOnly: boolean; text: string } | null {
  try {
    const v = googleAppsOf(exec.rt.ctx).view(viewer.id, id)
    const role = activeUser(exec.rt.db, viewer.id)?.role ?? viewer.role
    const way = googleAppWay({ name: APP_NAMES[id], status: v.status, reason: v.reason, serviceDown: v.serviceDown, shared: v.shared ?? null }, isAdmin(role), exec.spec.locale)
    const teamOnly = teamOffer && isAdmin(role) && !way.connected && v.status !== 'connected' && googleAppsOf(exec.rt.ctx).adminStatus(id).team?.status === 'connected'
    return { connected: way.connected, down: !!v.serviceDown, teamOnly, text: way.text }
  } catch { return null }
}

/** A connect card's outcome for the person's next message, when its call's result never reached the AI (the answer was
 * stopped or ended while the card was open or its connect still ran): read from its connection as it is then. */
function laterOutcome(exec: TurnExec, card: Card, kept: ConnectCard, viewer: Viewer): (closed: string | null, answer: unknown) => string {
  return (closed, answer) => {
    if (card.target === 'google_drive' || card.target === 'google_app') {
      const o = ConnectOutcome.safeParse(answer)
      if (o.success && o.data.outcome === 'connected') return `${card.name} was connected on the card.`
      const now = card.target === 'google_app' && card.googleApp ? googleAppNow(exec, viewer, card.googleApp) : null
      return now ? `the card closed; ${card.name} now: ${now.text}` : `the card closed without "connected"; whether ${card.name} is connected now was not checked: do not say it is.`
    }
    const made = kept.integrationId ? getRow(exec.rt.db, kept.integrationId) : null
    if (made) return `${happenedOf(made)} (connection "${made.name}", now ${stateOf(made)})`
    if (kept.changed) return 'nothing was connected through this card: its connection was changed or removed in Settings while it was open'
    const o = ConnectOutcome.safeParse(answer)
    const dismissed = closed === 'answered' && o.success && o.data.outcome === 'skipped'
    return `nothing was connected: ${dismissed ? 'the person pressed Not now' : 'the card closed before the person finished it'}${kept.lastProblem ? `, after the service did not accept what was entered (${kept.lastProblem}); that entry was not kept` : ''}`
  }
}

/** POST /api/turns/:id/connect for the turn's owner (the route checked that): connect, done or skip on an open card. */
export async function finishCard(ctx: AppContext, exec: TurnExec | undefined, auth: AuthInfo, body: TurnConnectBody, L: Locale): Promise<TurnConnectResult> {
  const card = exec?.openRequest(body.requestId)
  const kept = exec?.connectCards.get(body.requestId)
  if (!exec || !card || card.kind !== 'connect_service' || !kept) return fail('conflict', tr('connectClosed', L))
  // the person as they are now: the endpoint is for any signed-in person, a team connection needs an admin
  const viewer = activeUser(ctx.db, auth.user.id) ?? fail('forbidden')
  // "not now" closes the card at any time. After a key that did not work, the connection this card made never worked,
  // so it goes again (the same removal as in Settings, audited). A connected one stays, so does one that a connect still
  // running is making, one holding a finished sign-in that was not checked yet (the person signed in), and a card whose
  // time ran out leaves its connection in Settings for the person to finish.
  if (body.action === 'skip') {
    const made = !kept.running && kept.integrationId ? getRow(ctx.db, kept.integrationId) : null
    // what the person last saw go wrong on this card, kept before the connection that never worked is removed
    if (made?.last_error) kept.lastProblem = codeOnly(made.last_error)
    // one the person changed in Settings meanwhile (another address, or only a new key) is theirs now: never removed
    // here, and the AI is told it changed
    if (made && (!asShown(made, card, kept) || made.version !== kept.version)) { kept.integrationId = null; kept.changed = true }
    else if (made && kept.created && made.status !== 'connected' && !(made.auth === 'oauth' && made.secret_enc)) {
      try { await integrationsOf(ctx).remove(viewer, made.id); kept.integrationId = null } catch { /* left in Settings; the AI is told so */ }
    }
    exec.answer(body.requestId, CONNECT_TOOL, { outcome: 'skipped', ...(body.switchToKey ? { switchToKey: true as const } : {}) } satisfies ConnectOutcome)
    return { state: 'skipped' }
  }
  if (kept.running) return fail('conflict', tr('connectBusy', L))
  // a paste card: its own Connect (chat/connect-paste.ts), which reads the role for "Everyone" again itself
  if (card.target === 'program') {
    if (body.action !== 'connect') return fail('validation', undefined, { fields: { 'body.action': 'a paste card is connected or skipped' } })
    return finishProgramCard(ctx, exec, viewer, card, body, L)
  }
  // a team connection is management: an owner or admin whose sign-in passed its step-up (auth/manage-context.ts)
  if (card.scope === 'team' && !mayManageNow(ctx, viewer.id, viewer.role)) return fail('forbidden', tr('connectTeamAdmin', L), isAdmin(viewer.role) ? { params: { reason: 'step_up_required' } } : undefined)
  // set before the first await, so a second button meanwhile sees it; the tool waits for it after the card closed
  const run = body.action === 'done' ? done(ctx, exec, viewer, body.requestId, card, kept, L) : connect(ctx, exec, viewer, body, card, kept, L)
  kept.running = run
  try { return await run } finally { kept.running = null }
}

type Card = Extract<TurnRequest, { kind: 'connect_service' }>

/** the row still is what the card showed (address, kind, sign-in, key header): not moved or changed in Settings */
const asShown = (row: Row, card: Card, kept?: Pick<ConnectCard, 'switchFrom'>) => {
  const s = card.service
  // a card that switches a key connection to sign-in: before its Connect the row still has its key method
  const switching = !!kept?.switchFrom && row.auth === kept.switchFrom && s?.auth === 'oauth'
  return !!s && row.url === s.url && row.kind === s.kind && (switching || (row.auth === s.auth && row.auth_header === s.authHeader))
}

/**
 * Before each connect or done of a service card, the rules as they are now: personal connections still allowed (an
 * admin can turn them off while a card waits), and the connection this card made still the one it showed (address,
 * kind, how it signs in and the key's header). One changed or removed in Connectors or Admin meanwhile is not this card's any
 * more: refused, nothing is sent to it, "Not now" leaves it alone and the person starts again. Returns the card's
 * connection, or null before it made one.
 */
function current(ctx: AppContext, card: Card, kept: ConnectCard, L: Locale): Row | null {
  // a template's connection does not depend on members being allowed their own connections (store.ts usable)
  if (card.scope === 'personal' && !card.template && !getTeamSettings(ctx.db).personalIntegrations) return fail('forbidden', say('personalOff', L))
  if (kept.changed) return fail('conflict', tr('connectChanged', L))
  if (!kept.integrationId) return null
  const row = getRow(ctx.db, kept.integrationId)
  // a template card's connection is still the one made from that template
  if (!row || !asShown(row, card, kept) || (card.template && row.template_id !== card.template.id)) {
    kept.integrationId = null
    kept.changed = true
    return fail('conflict', tr('connectChanged', L))
  }
  return row
}
/** the card closes and the waiting tool learns it is connected (a card that closed meanwhile changes nothing) */
const closeConnected = (exec: TurnExec, requestId: string, outcome: ConnectOutcome) => { exec.answer(requestId, CONNECT_TOOL, outcome) }
const stateOfView = (v: Integration, requestId: string, exec: TurnExec, oauth: boolean, close = true): TurnConnectResult => {
  if (v.status === 'connected') {
    if (close) closeConnected(exec, requestId, { outcome: 'connected', integrationId: v.id })
    return { state: 'connected', integrationId: v.id, status: v.status }
  }
  // saved, but the quick check got no clear answer: never "could not connect", the card closes and the AI confirms it
  // with a real call (an OAuth service still to sign in to is signed in to first: it has no key yet)
  if (v.unconfirmed && (!oauth || v.hasSecret)) {
    if (close) closeConnected(exec, requestId, { outcome: 'unconfirmed', integrationId: v.id })
    return { state: 'unconfirmed', integrationId: v.id, status: v.status, lastError: v.lastError }
  }
  // a sign-in service is added first and signed in to next; a failed check keeps the card for another key
  return oauth ? { state: 'sign_in', integrationId: v.id, status: v.status } : { state: 'retry', integrationId: v.id, status: v.status, lastError: v.lastError }
}

async function connect(ctx: AppContext, exec: TurnExec, viewer: Viewer, body: Extract<TurnConnectBody, { action: 'connect' }>, card: Card, kept: ConnectCard, L: Locale): Promise<TurnConnectResult> {
  const s = card.service
  if (card.target !== 'service' || !s) return fail('validation', undefined, { fields: { 'body.action': 'Google Drive is connected with its own sign-in, then done' } })
  // an address that carries the key: the sealed field holds the service's full address (not a key)
  const keyed = !card.addressKey && (s.auth === 'bearer' || s.auth === 'header')
  if ((keyed || card.addressKey) && !body.sealed) return fail('validation', tr('connectNeedsKey', L), { fields: { 'body.sealed': 'the key, sealed for integration.secret' } })
  if (!keyed && !card.addressKey && body.sealed) return fail('validation', undefined, { fields: { 'body.sealed': 'this service takes no key' } })
  if (card.scope === 'personal' && body.access) return fail('validation', undefined, { fields: { 'body.access': 'only for a team connection' } })
  // what is saved is what the card showed (the tool refused hidden characters; checked again where it is saved)
  if ([card.name, card.notes, card.why].some((v) => v && hiddenText(v))) return fail('validation', tr('connectHidden', L))
  // the rules as they are now, before the key is even opened (another key after a failed check too)
  current(ctx, card, kept, L)
  // opened only here and handed straight to the store, which seals it for this connection (nothing keeps or logs it)
  const secret = keyed ? (await unsealOrFail(credentialsOf(ctx), body.sealed!, 'integration.secret', L)).trim() : undefined
  if (keyed && !secret) return fail('validation', tr('connectNeedsKey', L), { fields: { 'body.sealed': 'empty' } })
  if (secret && secret.length > KEY_MAX) return fail('validation', tr('connectKeyTooLong', L, { n: String(KEY_MAX) }), { fields: { 'body.sealed': `longer than ${KEY_MAX} characters` } })
  // the full address: the same address as the card's apart from its key parts, else refused (nothing saved)
  let fullUrl: string | undefined
  if (card.addressKey) {
    const full = (await unsealOrFail(credentialsOf(ctx), body.sealed!, 'integration.secret', L)).trim()
    let split: ReturnType<typeof splitAddressKeys> = null
    try { split = splitAddressKeys(normUrl(full)) } catch { split = null }
    if (!split || typeof split !== 'object' || split.url !== s.url) return { state: 'retry', lastError: tr('connectAddressMismatch', L) }
    fullUrl = full
  }
  return connectSecret(ctx, exec, viewer, card, kept, secret, { fullUrl, access: body.access, saveAnyway: body.saveAnyway }, L, true)
}

/** The connection made or updated with a key in hand: the card's key (connect above) or one the AI captured on the
 * service's own site (connectCaptured below; `close` false: there is no card to close). Every check, the sealing and the
 * audit as in Settings (service.ts create / update, templates.ts connect). */
async function connectSecret(ctx: AppContext, exec: TurnExec, viewer: Viewer, card: Card, kept: ConnectCard, secret: string | undefined, o: { fullUrl?: string; access?: 'me' | 'everyone'; saveAnyway?: boolean }, L: Locale, close: boolean): Promise<TurnConnectResult> {
  const s = card.service!
  const fullUrl = o.fullUrl
  const body = { access: o.access, saveAnyway: o.saveAnyway }
  const svc = integrationsOf(ctx)
  // and again as it is now, after opening the key: nothing waits between this and the store's write
  const mine = current(ctx, card, kept, L)
  if (card.template) {
    // an admin's template: through its own path (templates.ts connect), which checks it is still for this person and
    // still the version the card showed (409 otherwise), keeps its address, sign-in method and header, and makes or
    // updates this person's own connection from it. A sign-in service is made first and signed in to next.
    // a member who already has this template's connection only gets the new key: their write rule ("never write" too)
    // and tool settings stay as they chose them (security review 2, #2a); a new one starts at "ask every time"
    const had = fromTemplate(ctx.db, card.template.id, viewer.id)
    const v = await templatesOf(ctx).connect(viewer, card.template.id, { version: card.template.version, ...(had ? {} : { writePolicy: 'ask' as const }), ...(secret !== undefined ? { secret } : {}) }, L)
    if (!had && !kept.integrationId) kept.created = true
    kept.integrationId = v.id
    kept.version = getRow(ctx.db, v.id)?.version ?? null
    // a key that is already there was replaced; a check after a new key happens in update, a sign-in after it
    return stateOfView(v, card.requestId, exec, s.auth === 'oauth', close)
  }
  const access = card.scope === 'team' ? accessFor(body.access ?? 'me', viewer.id) : undefined
  let v: Integration
  if (mine) {
    // again after a failed check: the same connection gets the new key (no second one), and a team card's "who may use
    // it" as it is now goes the way Settings changes it (update: an admin, checked and audited)
    const patch: IntegrationPatch = { ...(secret !== undefined ? { secret } : {}), ...(access && body.access ? { access } : {}) }
    // a working key the person asked to change: the new key is tried in memory first and written only once the service
    // took it (or the person chose to save one that could not be checked), so the old one keeps working meanwhile and
    // whatever fails (a refusal, no clear answer, a crash) writes nothing
    if (kept.replaceKey && secret !== undefined && !!mine.secret_enc && !body.saveAnyway) {
      const tried = await svc.probeKey(mine, secret)
      if (tried === 'refused') return { state: 'retry', integrationId: mine.id, status: 'connected', lastError: `${reasonText('refused:401', L, undefined, mine.name, true)} ${tr('connectOldKeyKept', L)}` }
      if (tried === 'unclear') return { state: 'retry', integrationId: mine.id, status: 'connected', unchecked: true, lastError: `${tr('connectNewKeyUnchecked', L)} ${tr('connectOldKeyKept', L)}` }
      // changed in Settings while the key was tried (another address, sign-in or key): the key was checked against what
      // is no longer there, so nothing is written
      const now = current(ctx, card, kept, L)
      if (!now || now.version !== mine.version) { kept.integrationId = null; kept.changed = true; return fail('conflict', tr('connectChanged', L)) }
    }
    if (secret !== undefined) v = await svc.update(viewer, mine.id, patch, L)
    else if (kept.switchFrom && mine.auth === kept.switchFrom && s.auth === 'oauth') {
      // the key connection becomes a sign-in one (its dead key goes, as an Edit of the method does), then the sign-in
      v = await svc.update(viewer, mine.id, { auth: 'oauth', ...(access && body.access ? { access } : {}) }, L)
      kept.switchFrom = null
    } else {
      if (patch.access) await svc.update(viewer, mine.id, patch, L)
      v = s.auth === 'oauth' ? view(ctx.db, getRow(ctx.db, mine.id) ?? mine, viewer, L) : await svc.refresh(viewer, mine.id, L)
    }
  } else {
    v = await svc.create(viewer, {
      kind: s.kind, name: card.name, url: fullUrl ?? s.url, auth: s.auth, authHeader: s.authHeader, notes: card.notes ?? null, writePolicy: 'ask',
      ...(secret !== undefined ? { secret } : {}), ...(access ? { access } : {}),
    // made by the AI's card: when the rules find no service icon, the AI may look for one (integrations/connections/icon.ts)
    }, card.scope, L, undefined, 'ai')
    kept.integrationId = v.id
    kept.created = true
  }
  kept.version = getRow(ctx.db, v.id)?.version ?? null
  return stateOfView(v, card.requestId, exec, s.auth === 'oauth', close)
}

async function done(ctx: AppContext, exec: TurnExec, viewer: Viewer, requestId: string, card: Card, kept: ConnectCard, L: Locale): Promise<TurnConnectResult> {
  // connected for this person (their own, or a team connection they may use), or, after the card's Connect for the
  // team (an owner or admin, read again now), a team connection that does not include them
  const forTeam = !!card.teamOffer && isAdmin(viewer.role)
  if (card.target === 'google_drive') {
    let mine = false, team = false
    try {
      const d = googleDriveOf(ctx).status(viewer.id)
      mine = d.status === 'connected' || !!d.teamShares?.length
      team = !mine && forTeam && (driveAdminStatus(ctx).sharesOn ?? 0) > 0
    } catch {}
    if (!mine && !team) return { state: 'retry', lastError: tr('connectNotYet', L) }
    closeConnected(exec, requestId, { outcome: 'connected', drive: true, ...(team ? { teamOnly: true as const } : {}) })
    return { state: 'connected' }
  }
  if (card.target === 'google_app') {
    const app = card.googleApp
    let mine = false, team = false
    try {
      const g = googleAppsOf(ctx)
      const v = app ? g.view(viewer.id, app) : null
      mine = !!v && (v.status === 'connected' || v.shared?.status === 'connected')
      team = !mine && forTeam && !!app && g.adminStatus(app).team?.status === 'connected'
    } catch {}
    if (!app || (!mine && !team)) return { state: 'retry', lastError: tr('connectNotYet', L) }
    closeConnected(exec, requestId, { outcome: 'connected', googleApp: app, ...(team ? { teamOnly: true as const } : {}) })
    return { state: 'connected' }
  }
  const row = current(ctx, card, kept, L)
  if (!row) return { state: 'retry', lastError: tr('connectNotStarted', L) }
  // the sign-in's callback checks the connection after it says "completed": a stored sign-in not yet checked is checked
  // now (refresh also checks again that this person manages it)
  const v = row.status === 'connected' || !row.secret_enc ? view(ctx.db, row, viewer, L) : await integrationsOf(ctx).refresh(viewer, row.id, L)
  if (v.status !== 'connected' && !v.unconfirmed) return { state: 'retry', integrationId: v.id, status: v.status, lastError: v.lastError ?? tr('connectNotYet', L) }
  return stateOfView(v, requestId, exec, row.auth === 'oauth')
}

/** A connect_service call for Slack: its name, or an address at slack.com */
export function isSlack(name: string | undefined, url: string | undefined): boolean {
  if (name && /^\s*slack\b/i.test(name)) return true
  if (!url) return false
  try { const h = new URL(url).hostname.toLowerCase(); return h === 'slack.com' || h.endsWith('.slack.com') } catch { return false }
}

/** How this person reaches Slack, in words for the AI (no card exists for it) */
function slackWay(db: Database, userId: string): string {
  const cfg = db.query('SELECT enabled, secret_enc, team_id FROM slack_config WHERE id = 1').get() as { enabled: number; secret_enc: string | null; team_id: string | null } | null
  if (!cfg?.enabled || !cfg.secret_enc) return 'Slack is not set up for this team: the team\'s owner or an admin adds it in Admin › Connected apps › Slack. Tell the user that; do not offer a card.'
  const linked = !!db.query('SELECT 1 FROM slack_links WHERE user_id = ? AND team_id = ?').get(userId, cfg.team_id)
  if (!linked) return 'The user links their Slack account once in Settings › Connectors › Slack (Sign in with Slack). Tell the user that; do not offer a card.'
  return 'The user\'s Slack account is linked. Slack is read only in channels the Slack app was invited to (/invite) and the user is in; if you have no Slack tools, the team\'s owner or an admin first updates the Slack app\'s permissions in Admin › Connected apps › Slack. Tell the user that; do not offer a card.'
}
