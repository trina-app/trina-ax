// Adding, installing, checking, changing and removing a team CLI tool (docs/AGENTS/plan/20261211-0010-team-cli-run.md
// scope 1, docs/AGENTS/plan/20261211-0342-team-cli-admin.md): the install row (store.ts), the token's team connection
// row (Integrations.createCliToolRow) and the install itself (install.ts). Only an owner or admin, the role read from the
// database (store.ts isToolManager). The admin page (routes/team-cli.ts) adds a tool with startAddTeamTool, whose rows
// are made at once while installTeamTool runs in the background (installing, then ready or failed with its error).
import fs from 'node:fs'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import type { IntegrationAccess, Locale, TeamCliRefusal } from '@mycel/shared/api'
import { audit } from '../../admin/audit'
import { CATALOG, catalogEntry, pinOf, type CatalogId } from './catalog'
import { installTool, teamToolPaths, uninstallTool, type InstallContext } from './install'
import { runTool, type ToolRunContext, type ToolRunResult } from './run'
import { addTool, deleteTool, getTool, isToolManager, setFailed, setInstalled, setInstalling, type TeamCliTool } from './store'

export interface TokenRows {
  createCliToolRow(byUserId: string, o: { toolId: string; name: string; tokenEnv: string; token: string; access?: IntegrationAccess; locale?: Locale }): string
  removeCliToolRow(byUserId: string, id: string): void
}
export interface TokenEdits {
  replaceCliToken(byUserId: string, id: string, o: { tokenEnv: string; token: string }): void
  setCliToolAccess(byUserId: string, id: string, access: IntegrationAccess, locale: Locale): IntegrationAccess
}

/** A refusal the admin page says in the person's language (shared TEAM_CLI_REFUSALS); the message is for logs and tests. */
export class TeamCliError extends Error {
  constructor(readonly reason: TeamCliRefusal | 'forbidden', message: string) { super(message) }
}

/** the catalog tools that are not hidden for being unshipped (a tool waits there until its spike passes) */
export const shippedCatalog = () => CATALOG.filter((e) => e.shipped && pinOf(e.id))

const manager = (db: Database, userId: string, what: string) => {
  if (!isToolManager(db, userId)) throw new TeamCliError('forbidden', `Only an owner or admin ${what}.`)
}
const oneLine = (token: string) => {
  if (!token || /[\0\r\n]/.test(token)) throw new TeamCliError('token_line', 'The token must be one line.')
}

/** installs in progress in this process, by tool: one at a time per tool */
const installing = new Set<string>()

/** what an install that a restart cut short says on the tool's page */
export const INSTALL_INTERRUPTED = 'The server restarted during the install. Try again.'

/** At start-up no install of this process runs yet: a row still `installing` was cut short by a restart. It becomes
 * failed with plain words, so the page offers Try again (and stops waiting for it). Returns how many. */
export function resetInterruptedInstalls(db: Database): number {
  try {
    return db.query("UPDATE team_cli_tools SET state = 'failed', error = ?, updated_at = ? WHERE state = 'installing'").run(INSTALL_INTERRUPTED, new Date().toISOString()).changes
  } catch { return 0 }
}

/** Adds a catalog tool for the team: the install row and its token row at once (state installing). Throws in words; the
 * caller then runs installTeamTool. */
export function startAddTeamTool(db: Database, rows: TokenRows, o: { byUserId: string; catalogId: string; token: string; plainEnv?: Record<string, string>; access?: IntegrationAccess; locale?: Locale }): TeamCliTool {
  manager(db, o.byUserId, 'adds a CLI tool for the team')
  const e = catalogEntry(o.catalogId)
  if (!e || !pinOf(e.id)) throw new TeamCliError('not_found', 'not a catalog tool')
  if (!e.shipped) throw new TeamCliError('not_shipped', `${e.name} is not available yet`)
  if (getTool(db, e.id)) throw new TeamCliError('exists', `${e.name} is already added`)
  oneLine(o.token)
  try { addTool(db, { catalogId: e.id, plainEnv: o.plainEnv, by: o.byUserId }) } catch (err) {
    // two adds at once: the second meets the first's row (catalog_id is unique)
    if (/UNIQUE|already added/i.test((err as Error).message)) throw new TeamCliError('exists', `${e.name} is already added`)
    throw new TeamCliError('plain', (err as Error).message)
  }
  try {
    const integrationId = rows.createCliToolRow(o.byUserId, { toolId: e.id, name: e.name, tokenEnv: e.tokenEnv, token: o.token, access: o.access, locale: o.locale })
    db.query('UPDATE team_cli_tools SET integration_id = ? WHERE catalog_id = ?').run(integrationId, e.id)
  } catch (err) {
    // nothing half-made: the access rule or the token was refused
    deleteTool(db, e.id)
    throw err
  }
  audit(db, { actor: o.byUserId, action: 'team_cli.add', target: e.id, detail: { version: pinOf(e.id)!.version, plain: Object.keys(o.plainEnv ?? {}) } })
  return getTool(db, e.id)!
}

/** Installs the catalog's pinned version of a team tool (a new tool, Update, or Try again): installing, then ready with
 * the new version (older versions' folders removed) or failed with the install's words. Never throws. */
export async function installTeamTool(db: Database, install: InstallContext, catalogId: string, byUserId: string | null): Promise<TeamCliTool | null> {
  const e = catalogEntry(catalogId)
  const t = getTool(db, catalogId)
  if (!e || !t || installing.has(e.id)) return t
  installing.add(e.id)
  const before = t.version
  try {
    setInstalling(db, e.id)
    const r = await installTool(install, e)
    // removed meanwhile: what it installed goes too
    if (!getTool(db, e.id)) { uninstallTool(install.base, e.id); return null }
    setInstalled(db, e.id, { version: r.version, sizeBytes: r.bytes })
    // older versions: the new one is current now
    try {
      for (const v of fs.readdirSync(teamToolPaths(install.base).tool(e.id))) if (v !== r.version && /^\d+\.\d+\.\d+$/.test(v)) fs.rmSync(path.join(teamToolPaths(install.base).tool(e.id), v), { recursive: true, force: true })
    } catch { /* the next install tries again */ }
    if (before !== r.version) audit(db, { actor: byUserId, action: 'team_cli.update', target: e.id, detail: { from: before, to: r.version } })
  } catch (err) {
    if (getTool(db, e.id)) setFailed(db, e.id, (err as Error).message)
    audit(db, { actor: byUserId, action: 'team_cli.install_failed', target: e.id, detail: { version: pinOf(e.id)?.version ?? null, error: (err as Error).message.slice(0, 300) } })
  } finally {
    installing.delete(e.id)
  }
  return getTool(db, e.id)
}

/** Install the catalog's version again (Update, Try again): refused while it installs or is removed. */
export function checkReinstall(db: Database, o: { byUserId: string; catalogId: string }): TeamCliTool {
  manager(db, o.byUserId, 'updates a CLI tool')
  const t = getTool(db, o.catalogId)
  if (!t) throw new TeamCliError('not_found', 'no such team tool')
  // `installing` with no install of this process behind it (cut short): may start again
  if (t.state === 'removing' || installing.has(t.catalogId)) throw new TeamCliError('busy', 'it is being installed or removed')
  return t
}

/** Adds a catalog tool for the team with its token, installs it and links its token row. Throws in words (also when
 * the install fails). */
export async function addTeamTool(db: Database, rows: TokenRows, install: InstallContext, o: { byUserId: string; catalogId: string; token: string; plainEnv?: Record<string, string>; access?: IntegrationAccess }): Promise<TeamCliTool> {
  const t = startAddTeamTool(db, rows, o)
  const r = await installTeamTool(db, install, t.catalogId, o.byUserId)
  if (!r || r.state !== 'ready') throw new Error(r?.error ?? 'the install failed')
  return r
}

/** The tool's check command (`gh auth status`, …) through runTool's every gate, as an owner or admin: with the team's
 * token (Test), or with a new one before it is saved (Replace token). */
export async function checkTeamTool(db: Database, ctx: Omit<ToolRunContext, 'db' | 'token'> & { token: ToolRunContext['token'] }, o: { byUserId: string; catalogId: CatalogId; chatId?: null }): Promise<ToolRunResult> {
  manager(db, o.byUserId, 'tests a CLI tool')
  const e = catalogEntry(o.catalogId)
  if (!e || !getTool(db, o.catalogId)) throw new TeamCliError('not_found', 'no such team tool')
  return runTool({ ...ctx, db }, { userId: o.byUserId, tool: e.id, args: [...e.check], check: true })
}

/** Replace the token: saved only when the check command works with the new one (the old one stays otherwise). */
export async function replaceTeamToken(db: Database, rows: TokenEdits, ctx: Omit<ToolRunContext, 'db' | 'token'>, o: { byUserId: string; catalogId: CatalogId; token: string }): Promise<ToolRunResult> {
  manager(db, o.byUserId, 'replaces a CLI tool\'s token')
  oneLine(o.token)
  const e = catalogEntry(o.catalogId)
  const t = getTool(db, o.catalogId)
  if (!e || !t || !t.integrationId) throw new TeamCliError('not_found', 'no such team tool')
  const r = await checkTeamTool(db, { ...ctx, token: () => o.token }, { byUserId: o.byUserId, catalogId: e.id })
  if (r.ok) rows.replaceCliToken(o.byUserId, t.integrationId, { tokenEnv: e.tokenEnv, token: o.token })
  return r
}

/** Who may use the tool (checked as a connection's access rule). */
export function setTeamToolAccess(db: Database, rows: TokenEdits, o: { byUserId: string; catalogId: string; access: IntegrationAccess; locale: Locale }): IntegrationAccess {
  manager(db, o.byUserId, 'changes who may use a CLI tool')
  const t = getTool(db, o.catalogId)
  if (!t || !t.integrationId) throw new TeamCliError('not_found', 'no such team tool')
  return rows.setCliToolAccess(o.byUserId, t.integrationId, o.access, o.locale)
}

/** Removes a team tool: its token row, its install, its row, and every person's Always for its subcommands and kept
 * shared-chat notice (card_always_allow `cli:<tool> …`, `seen:cli:<tool>:…`; plan section 11), with one audit row. */
export function removeTeamTool(db: Database, rows: TokenRows, base: string, o: { byUserId: string; catalogId: string }): void {
  manager(db, o.byUserId, 'removes a CLI tool')
  const t = getTool(db, o.catalogId)
  if (!t) return
  if (t.integrationId) rows.removeCliToolRow(o.byUserId, t.integrationId)
  uninstallTool(base, t.catalogId)
  deleteTool(db, t.catalogId)
  const always = `cli:${t.catalogId} `, seen = `seen:cli:${t.catalogId}:`
  const n = db.query('DELETE FROM card_always_allow WHERE substr(kind, 1, ?) = ? OR substr(kind, 1, ?) = ?').run(always.length, always, seen.length, seen).changes
  audit(db, { actor: o.byUserId, action: 'team_cli.remove', target: t.catalogId, detail: { alwaysRemoved: n } })
}
