// Adding and removing a team CLI tool with its token (docs/AGENTS/plan/20261211-0010-team-cli-run.md scope 1): the
// install row (store.ts), the token's team connection row (Integrations.createCliToolRow) and the install itself
// (install.ts). Only an owner or admin, the role read from the database. The admin page that calls this is PR 3.
import type { Database } from 'bun:sqlite'
import type { IntegrationAccess, Locale } from '@mycel/shared/api'
import { activeUser } from '../../integrations/connections/store'
import { canManage } from '../../auth/mfa'
import { isGuestUser } from '../../credentials/guest-ai'
import { audit } from '../../admin/audit'
import { catalogEntry, pinOf } from './catalog'
import { installTool, uninstallTool, type InstallContext } from './install'
import { addTool, deleteTool, getTool, setFailed, setInstalled, type TeamCliTool } from './store'

export interface TokenRows {
  createCliToolRow(byUserId: string, o: { toolId: string; name: string; tokenEnv: string; token: string; access?: IntegrationAccess; locale?: Locale }): string
  removeCliToolRow(byUserId: string, id: string): void
}

/** an active owner or admin, read from the database (the connections' own check: store.ts activeUser), never a guest */
const isManager = (db: Database, userId: string) => {
  const v = activeUser(db, userId)
  return !!v && canManage({ user: { role: v.role } }) && !isGuestUser(db, userId)
}

/** Adds a catalog tool for the team with its token, installs it and links its token row. Throws in words. */
export async function addTeamTool(db: Database, rows: TokenRows, install: InstallContext, o: { byUserId: string; catalogId: string; token: string; plainEnv?: Record<string, string>; access?: IntegrationAccess }): Promise<TeamCliTool> {
  if (!isManager(db, o.byUserId)) throw new Error('Only an owner or admin adds a CLI tool for the team.')
  const e = catalogEntry(o.catalogId)
  if (!e || !pinOf(e.id)) throw new Error('not a catalog tool')
  if (!o.token || /[\0\r\n]/.test(o.token)) throw new Error('The token must be one line.')
  addTool(db, { catalogId: e.id, plainEnv: o.plainEnv, by: o.byUserId })
  let integrationId: string | null = null
  try {
    integrationId = rows.createCliToolRow(o.byUserId, { toolId: e.id, name: e.name, tokenEnv: e.tokenEnv, token: o.token, access: o.access })
    db.query('UPDATE team_cli_tools SET integration_id = ? WHERE catalog_id = ?').run(integrationId, e.id)
    const r = await installTool(install, e)
    setInstalled(db, e.id, { version: r.version, sizeBytes: r.bytes })
  } catch (err) {
    setFailed(db, e.id, (err as Error).message)
    throw err
  }
  return getTool(db, e.id)!
}

/** Removes a team tool: its token row, its install, its row, and every person's Always for its subcommands and kept
 * shared-chat notice (card_always_allow `cli:<tool> …`, `seen:cli:<tool>:…`; plan section 11), with one audit row. */
export function removeTeamTool(db: Database, rows: TokenRows, base: string, o: { byUserId: string; catalogId: string }): void {
  if (!isManager(db, o.byUserId)) throw new Error('Only an owner or admin removes a CLI tool.')
  const t = getTool(db, o.catalogId)
  if (!t) return
  if (t.integrationId) rows.removeCliToolRow(o.byUserId, t.integrationId)
  uninstallTool(base, t.catalogId)
  deleteTool(db, t.catalogId)
  const always = `cli:${t.catalogId} `, seen = `seen:cli:${t.catalogId}:`
  const n = db.query('DELETE FROM card_always_allow WHERE substr(kind, 1, ?) = ? OR substr(kind, 1, ?) = ?').run(always.length, always, seen.length, seen).changes
  audit(db, { actor: o.byUserId, action: 'team_cli.remove', target: t.catalogId, detail: { alwaysRemoved: n } })
}
