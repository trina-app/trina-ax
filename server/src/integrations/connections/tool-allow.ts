// "항상 허용" on a connector tool's read card, for good (docs/decisions/20261122-connector-always-allow.md, migration 441).
// The owner, 2026-11-22: "이 세션에서만 항상 허용이니깐 이걸 매 세션마다 봐야하는거잖아". One row per person, connection and
// tool: that tool's read card (read-mark.ts 'unsure', tools.ts unsureGate) is not raised for them again, in any chat, until
// they delete it in Settings › Allowed for Trina (GET /api/ai-allowances). Like Claude Code's "don't ask again", it is
// per tool. It counts only while the connection points at the address it had when chosen, while the team's "Always
// allow" switch is on (teamAllowsAlways; rows are then ignored, not deleted) and while the person's account is active.
// The same table keeps two more of the person's Always choices for a connection, each until they remove it: the write
// card's Always for one tool in a shared chat (a tool acting on the person's own things, tools.ts gate), and the shared
// connection card's Always (no tool, SHARED_TOOL: what the connection returns may show to the people in a shared chat),
// and "<connector> 전체 항상 허용" (ALL_TOOLS, docs/decisions/20261123-one-always-allow.md): every tool of that connection
// for this person, in every chat and their scheduled runs (each of the above at once), bound and ended the same way.
import crypto from 'node:crypto'
import type { Database } from 'bun:sqlite'
import type { ConnectorSendAllowance, ConnectorToolAllowance } from '@mycel/shared/api'
import { audit } from '../../admin/audit'
import { teamAllowsAlways } from '../../chat/always-allow'
import { toolTitle } from './card-lines'
import { accountKey, savedTools, UNKNOWN_ACCOUNT, type Row } from './store'

/** The tool name of "<connector> 전체 항상 허용": every tool of the connection (a NUL is never in an MCP tool's name) */
export const ALL_TOOLS = '\u0000all'

/** One of these rows of the person for this connection counts as things are now (the team's switch on, the account
 * active, the same address and account: `bind`); a row bound to another address or account is removed, so it never
 * comes back on its own */
function boundRow(db: Database, integrationId: string, userId: string, tools: readonly string[], bind: string): boolean {
  if (!teamAllowsAlways(db)) return false
  // the account is not known yet: ask, and keep every choice until it is (store.ts UNKNOWN_ACCOUNT)
  if (unknownBind(bind)) return false
  const rows = db.query(`SELECT a.tool, a.url FROM connector_tool_allow a JOIN users u ON u.id = a.user_id WHERE a.user_id = ? AND a.integration_id = ? AND a.tool IN (${tools.map(() => '?').join(', ')}) AND u.status = 'active' AND u.deleted_at IS NULL`)
    .all(userId, integrationId, ...tools) as { tool: string; url: string }[]
  let ok = false
  for (const r of rows) {
    if (r.url === bind) ok = true
    // a row kept before the binding held the sealed key's hash: it is for the key the connection has now (a key swap
    // was never saved before), so it takes the new binding and counts (review of #855: no wipe on upgrade)
    else if (r.url === legacyBind(bind)) { upgradeBind(db, integrationId, userId, r.tool, bind); ok = true }
    else db.query('DELETE FROM connector_tool_allow WHERE user_id = ? AND integration_id = ? AND tool = ?').run(userId, integrationId, r.tool)
  }
  return ok
}

/** Is this tool of this connection allowed for good by this person, as things are now: the tool's own Always, or the
 * whole connection's ("<connector> 전체 항상 허용")? */
export function toolAllowed(db: Database, row: Pick<Row, 'id' | 'url' | 'account'>, userId: string, tool: string): boolean {
  return boundRow(db, row.id, userId, tool === ALL_TOOLS ? [ALL_TOOLS] : [tool, ALL_TOOLS], sharedBind(row))
}

/** "<connector> 전체 항상 허용" is on for this person and connection, as things are now */
export const connectorAllowed = (db: Database, row: Pick<Row, 'id' | 'url' | 'account'>, userId: string): boolean => toolAllowed(db, row, userId, ALL_TOOLS)

/** Keep "<connector> 전체 항상 허용" (the person's own answer on a connector card), bound to the address and account. Audited. */
export function keepConnectorAllow(db: Database, integrationId: string, userId: string, bind: string, turnId: string | null): void {
  db.query('INSERT INTO connector_tool_allow (user_id, integration_id, tool, url, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, integration_id, tool) DO UPDATE SET url = excluded.url, created_at = excluded.created_at')
    .run(userId, integrationId, ALL_TOOLS, bind, new Date().toISOString())
  audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'connector_all', integration: integrationId, on: true, via: 'card', turnId } })
}

/** Keep the person's "Always allow" for this tool (their own answer on the card). Audited. */
export function keepToolAllow(db: Database, row: Pick<Row, 'id' | 'url' | 'account'>, userId: string, tool: string, turnId: string | null): void {
  db.query('INSERT INTO connector_tool_allow (user_id, integration_id, tool, url, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, integration_id, tool) DO UPDATE SET url = excluded.url, created_at = excluded.created_at')
    .run(userId, row.id, tool, sharedBind(row), new Date().toISOString())
  audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'connector_tool', integration: row.id, tool, on: true, via: 'card', turnId } })
}

/** A Microsoft 365 connection signed in before its account was named, named now for the tokens it already had
 * (service.ts nameMicrosoftAccount, the check path only, never a new sign-in): every person's choices bound to it while
 * its account was unknown follow it, so none is dropped (Always allow is final,
 * docs/decisions/20261122-connector-always-allow.md). A sign-in to another account never moves them (they ask again). */
export function rebindAccount(db: Database, integrationId: string, from: string, to: string): void {
  if (from !== to && !unknownBind(to)) db.query('UPDATE connector_tool_allow SET url = ? WHERE integration_id = ? AND url = ?').run(to, integrationId, from)
}

/** The tool name a row has for the shared connection card's Always (no tool: the whole connection's answers) */
export const SHARED_TOOL = ''

/** What the shared connection card's Always (and the shared notice) is bound to: the connection's address, the account
 * it is signed in to (a reconnect to another account asks again) and, for an address whose key is sealed apart from it
 * (#809: the stored address keeps only a mark), a short hash of the sealed key (never the key), so a key swapped for
 * another account's asks again too; never its version (a changed setting does not end a person's choice) */
export const sharedBind = (row: Pick<Row, 'url' | 'account'> & { url_secret_enc?: string | null }) =>
  `${row.url}#${accountKey(row.account)}${row.url_secret_enc ? `#k${crypto.createHash('sha256').update(row.url_secret_enc).digest('hex').slice(0, 16)}` : ''}`
/** The binding a row of this connection had before the sealed key's hash was in it (`<address>#<account>`), or null
 * when this binding holds none */
export function legacyBind(bind: string): string | null {
  const m = /#k[0-9a-f]{16}$/.exec(bind)
  return m ? bind.slice(0, m.index) : null
}
/** A row kept under the old binding takes the new one */
function upgradeBind(db: Database, integrationId: string, userId: string, tool: string, bind: string) {
  db.query('UPDATE connector_tool_allow SET url = ? WHERE user_id = ? AND integration_id = ? AND tool = ?').run(bind, userId, integrationId, tool)
}
const unknownBind = (bind: string) => bind.endsWith(`#${UNKNOWN_ACCOUNT}`) || bind.includes(`#${UNKNOWN_ACCOUNT}#k`)

/** The shared connection card's Always (chat/turn.ts confirmSharedConnection), or the whole connection's: this person
 * lets what this connection returns show to the people in any shared chat they ask in, without the card, as things are
 * now. */
export function sharedAllowed(db: Database, integrationId: string, userId: string, bind: string): boolean {
  return boundRow(db, integrationId, userId, [SHARED_TOOL, ALL_TOOLS], bind)
}

/** Keep the shared connection card's Always for good. Audited. */
export function keepSharedAllow(db: Database, integrationId: string, userId: string, bind: string, turnId: string | null): void {
  db.query('INSERT INTO connector_tool_allow (user_id, integration_id, tool, url, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, integration_id, tool) DO UPDATE SET url = excluded.url, created_at = excluded.created_at')
    .run(userId, integrationId, SHARED_TOOL, bind, new Date().toISOString())
  audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'connector_shared', integration: integrationId, on: true, via: 'card', turnId } })
}

/** The one notice before the person's first use of a connection in a shared chat or project
 * (docs/decisions/20261123-shared-connector-warning-once.md; once per person and connection since
 * docs/decisions/20261130-shared-notice-once-team-change-always.md, the owner 2026-11-30: "이거 진짜 매번 뜨네?"): a row per
 * person and connection whose tool is this prefix and `*` (WARNED_ALL). Rows kept per place before (`p:<project id>`,
 * `c:<chat id>`) count the same: any of them for the person and connection means seen. Kept in the same table so
 * Settings › Allowed for Trina lists it (once per connection) and the person can reset it (the notice then shows again,
 * in the next shared chat they use it in). Bound like the Always rows (address and account): a reconnect to another
 * account or a moved address shows it again. Not an Always: the team's "Always allow" switch does not end it (it lets
 * nothing more through than the notice said). */
export const WARNED_PREFIX = '\u0000seen:'
/** the tool of the one row kept since 2026-11-30: every shared chat and project */
export const WARNED_ALL = WARNED_PREFIX + '*'
export const warnPlace = (shared: { kind: 'project'; projectId: string } | { kind: 'people'; chatId: string }) => shared.kind === 'project' ? `p:${shared.projectId}` : `c:${shared.chatId}`

/** The person saw (and went on from) the notice for this connection, in any shared chat or project, as the connection
 * is now (a row bound to another address or account does not count) */
export function warnSeen(db: Database, integrationId: string, userId: string, bind: string): boolean {
  if (unknownBind(bind)) return false
  // (the prefix holds a NUL, which SQLite's text functions do not read past: the rows are matched here)
  const old = legacyBind(bind)
  const rows = db.query("SELECT a.tool, a.url FROM connector_tool_allow a JOIN users u ON u.id = a.user_id WHERE a.user_id = ? AND a.integration_id = ? AND a.url IN (?, ?) AND u.status = 'active' AND u.deleted_at IS NULL")
    .all(userId, integrationId, bind, old ?? bind) as { tool: string; url: string }[]
  const seen = rows.filter((r) => r.tool.startsWith(WARNED_PREFIX))
  // (kept before the key's hash was in the binding: the same key, so it takes the new binding)
  for (const r of seen) if (r.url !== bind) upgradeBind(db, integrationId, userId, r.tool, bind)
  return seen.length > 0
}

/** Keep that the person went on from the notice (their own press), for every shared chat and project; `place`: where
 * it was pressed (the audit row). Audited. */
export function keepWarnSeen(db: Database, integrationId: string, userId: string, place: string, bind: string, turnId: string | null): void {
  db.query('INSERT INTO connector_tool_allow (user_id, integration_id, tool, url, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(user_id, integration_id, tool) DO UPDATE SET url = excluded.url, created_at = excluded.created_at')
    .run(userId, integrationId, WARNED_ALL, bind, new Date().toISOString())
  audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: 'connector_warned', integration: integrationId, place, on: true, via: 'card', turnId } })
}

/** The person's kept notice rows for a connection (their tools), whatever their binding */
function warnedTools(db: Database, userId: string, integrationId: string): string[] {
  return (db.query('SELECT tool FROM connector_tool_allow WHERE user_id = ? AND integration_id = ?').all(userId, integrationId) as { tool: string }[])
    .map((r) => r.tool).filter((t) => t.startsWith(WARNED_PREFIX))
}

/** The place's name for Settings: the project's name, or the chat's title */
export function placeName(db: Database, place: string): string {
  const id = place.slice(2)
  const r = place.startsWith('p:') ? db.query('SELECT name FROM projects WHERE id = ?').get(id) as { name: string } | null
    : db.query('SELECT title AS name FROM chats WHERE id = ?').get(id) as { name: string } | null
  return (r?.name ?? '').trim().slice(0, 500)
}

/** The allowance's id: `tool:` and the connection and tool, so a tool name with any character round-trips. */
const idOf = (integrationId: string, tool: string) => `tool:${Buffer.from(JSON.stringify([integrationId, tool])).toString('base64url')}`
function parseId(id: string): [string, string] | null {
  if (!id.startsWith('tool:')) return null
  try {
    const v = JSON.parse(Buffer.from(id.slice(5), 'base64url').toString('utf8')) as unknown
    return Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'string' ? [v[0], v[1]] : null
  } catch { return null }
}

/** The person's own tool allowances that still count (the same address), newest first, named as the card named them. */
export function listToolAllows(db: Database, userId: string): ConnectorToolAllowance[] {
  const rows = db.query(`SELECT a.integration_id, a.tool, a.url AS bound, a.created_at, i.name, i.tools_rev, i.url, i.account, i.url_secret_enc FROM connector_tool_allow a JOIN integrations i ON i.id = a.integration_id
    WHERE a.user_id = ? ORDER BY a.created_at DESC`).all(userId) as { integration_id: string; tool: string; bound: string; created_at: string; name: string; tools_rev: number; url: string; account: string | null; url_secret_enc: string | null }[]
  // a row whose connection moved or signed in to another account no longer counts: removed here, so it never comes back
  // on its own if the address returns (code review)
  // (a connection whose account is not known yet keeps them, unlisted until it is: store.ts UNKNOWN_ACCOUNT)
  // (a row kept before the sealed key's hash was in the binding takes the new one: legacyBind)
  for (const r of rows) {
    const now = sharedBind(r)
    if (r.bound !== now && r.bound === legacyBind(now)) { upgradeBind(db, r.integration_id, userId, r.tool, now); r.bound = now }
  }
  const stale = rows.filter((r) => r.bound !== sharedBind(r) && !unknownBind(sharedBind(r)))
  for (const r of stale) db.query('DELETE FROM connector_tool_allow WHERE user_id = ? AND integration_id = ? AND tool = ?').run(userId, r.integration_id, r.tool)
  const warnedOnce = new Set<string>()
  return rows.filter((r) => r.bound === sharedBind(r) && (!r.tool.startsWith(WARNED_PREFIX) || (!warnedOnce.has(r.integration_id) && !!warnedOnce.add(r.integration_id)))).map((r) => {
    if (r.tool === ALL_TOOLS) return { kind: 'connector_tool' as const, id: idOf(r.integration_id, r.tool), connection: r.name, tool: 'All tools', all: true, createdAt: r.created_at }
    // once per connection (any place it was kept in): removing it removes them all (dropToolAllow)
    if (r.tool.startsWith(WARNED_PREFIX)) return { kind: 'connector_tool' as const, id: idOf(r.integration_id, WARNED_ALL), connection: r.name, tool: '', shared: true, warned: '', createdAt: r.created_at }
    if (r.tool === SHARED_TOOL) return { kind: 'connector_tool' as const, id: idOf(r.integration_id, r.tool), connection: r.name, tool: '', shared: true, createdAt: r.created_at }
    const saved = savedTools(db, { id: r.integration_id, tools_rev: r.tools_rev }).find((t) => t.name === r.tool)
    return { kind: 'connector_tool' as const, id: idOf(r.integration_id, r.tool), connection: r.name, tool: toolTitle(saved ?? { name: r.tool }), createdAt: r.created_at }
  })
}

/** Take one back by its id; false when it is not this person's or not there. Audited. */
export function dropToolAllow(db: Database, userId: string, id: string): boolean {
  const p = parseId(id)
  if (!p) return false
  // the notice: every row of it for this connection (the one row, and rows kept per place before 2026-11-30)
  const n = p[1] === WARNED_ALL
    ? warnedTools(db, userId, p[0]).reduce((n, tool) => n + db.query('DELETE FROM connector_tool_allow WHERE user_id = ? AND integration_id = ? AND tool = ?').run(userId, p[0], tool).changes, 0)
    : db.query('DELETE FROM connector_tool_allow WHERE user_id = ? AND integration_id = ? AND tool = ?').run(userId, p[0], p[1]).changes
  if (n) audit(db, { actor: userId, action: 'ai.always_allow', target: userId, detail: { kind: p[1] === ALL_TOOLS ? 'connector_all' : p[1].startsWith(WARNED_PREFIX) ? 'connector_warned' : 'connector_tool', integration: p[0], tool: p[1], on: false, via: 'settings' } })
  return n > 0
}

/** The person's "Always allow" on connection send cards (tools.ts keepAlwaysAllow), as Settings › Allowed for Trina lists
 * them (decision 6 of docs/decisions/20261123-ask-registry-findings.md): their own connections set to send without
 * asking, and their own rows on team connections that still count (the same address). Never the team's rule (an
 * admin's). Id `send:<connection id>`. */
export function listSendAllows(db: Database, userId: string): ConnectorSendAllowance[] {
  const own = db.query("SELECT id, name, updated_at FROM integrations WHERE scope = 'personal' AND owner_user_id = ? AND write_policy = 'allow'").all(userId) as { id: string; name: string; updated_at: string }[]
  const team = db.query("SELECT i.id, i.name, a.created_at FROM integration_user_allow a JOIN integrations i ON i.id = a.integration_id WHERE a.user_id = ? AND i.scope = 'team' AND a.url = i.url").all(userId) as { id: string; name: string; created_at: string }[]
  return [
    ...own.map((r) => ({ kind: 'connector_send' as const, id: `send:${r.id}`, connection: r.name, scope: 'personal' as const, createdAt: r.updated_at })),
    ...team.map((r) => ({ kind: 'connector_send' as const, id: `send:${r.id}`, connection: r.name, scope: 'team' as const, createdAt: r.created_at })),
  ]
}

/** Take a send Always back: the person's own connection asks again (its write rule back to "ask"), or their row on a
 * team connection goes (the team's rule stays). False when it is not this person's or not there. Audited. */
export function dropSendAllow(db: Database, userId: string, id: string): boolean {
  if (!id.startsWith('send:')) return false
  const integrationId = id.slice(5)
  const row = db.query('SELECT id, scope, owner_user_id, google_app, kind, write_policy FROM integrations WHERE id = ?').get(integrationId) as { id: string; scope: string; owner_user_id: string | null; google_app: string | null; kind: string; write_policy: string } | null
  if (!row) return false
  if (row.scope === 'personal') {
    if (row.owner_user_id !== userId || row.write_policy !== 'allow') return false
    db.query("UPDATE integrations SET write_policy = 'ask', version = version + 1, updated_at = ? WHERE id = ? AND write_policy = 'allow'").run(new Date().toISOString(), row.id)
    if (row.google_app) audit(db, { actor: userId, action: 'google_app.write_policy', target: row.id, detail: { app: row.google_app, writePolicy: 'ask', via: 'settings' } })
    else audit(db, { actor: userId, action: 'integration.update', target: row.id, detail: { scope: row.scope, kind: row.kind, changed: ['writePolicy'], writePolicy: 'ask', via: 'allowances' } })
    return true
  }
  const n = db.query('DELETE FROM integration_user_allow WHERE integration_id = ? AND user_id = ?').run(row.id, userId).changes
  if (n) audit(db, { actor: userId, action: 'integration.always_allow', target: row.id, detail: { allow: false, via: 'allowances' } })
  return n > 0
}
