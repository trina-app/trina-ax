// The team's CLI tools in the database (server/migrations/710_g_team_cli_tools.sql; docs/AGENTS/plan/
// 20261210-1714-team-cli-tools.md). Install state and version only: the token and the access rule belong to the
// tool's team connection (integration_id), which the run path links (PR 2).
import type { Database } from 'bun:sqlite'
import crypto from 'node:crypto'
import { activeUser } from '../../integrations/connections/store'
import { canManage } from '../../auth/mfa'
import { isGuestUser } from '../../credentials/guest-ai'
import { catalogEntry, pinOf, type CatalogId } from './catalog'

/** an active owner or admin, read from the database (the connections' own check: activeUser), never a guest. By role
 * only: the admin endpoints that reach it already asked for the step-up (http/route.ts enforceAuth). */
export const isToolManager = (db: Database, userId: string): boolean => {
  const v = activeUser(db, userId)
  return !!v && canManage({ user: { role: v.role }, session: {} }) && !isGuestUser(db, userId)
}

export type ToolState = 'installing' | 'ready' | 'failed' | 'removing'

export interface TeamCliTool {
  id: string
  catalogId: CatalogId
  version: string
  integrationId: string | null
  plainEnv: Record<string, string>
  state: ToolState
  sizeBytes: number | null
  error: string | null
  addedBy: string | null
  addedAt: string
  updatedAt: string
}

interface Row {
  id: string; catalog_id: CatalogId; version: string; integration_id: string | null; plain_env: string; state: ToolState
  size_bytes: number | null; error: string | null; added_by: string | null; added_at: string; updated_at: string
}

const now = () => new Date().toISOString()
const parseEnv = (s: string): Record<string, string> => { try { const v = JSON.parse(s) as unknown; return v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v as Record<string, unknown>).filter(([, x]) => typeof x === 'string')) as Record<string, string> : {} } catch { return {} } }
const view = (r: Row): TeamCliTool => ({ id: r.id, catalogId: r.catalog_id, version: r.version, integrationId: r.integration_id, plainEnv: parseEnv(r.plain_env), state: r.state, sizeBytes: r.size_bytes, error: r.error, addedBy: r.added_by, addedAt: r.added_at, updatedAt: r.updated_at })

/** Plain (non-secret) values a catalog tool may carry, by tool: anything else is refused. */
export const PLAIN_ENV: Readonly<Record<CatalogId, readonly string[]>> = { gh: [], vercel: [], wrangler: ['CLOUDFLARE_ACCOUNT_ID'], supabase: [] }
const PLAIN_VALUE_RE = /^[A-Za-z0-9._-]{1,128}$/

export function listTools(db: Database): TeamCliTool[] {
  return (db.query('SELECT * FROM team_cli_tools ORDER BY catalog_id').all() as Row[]).map(view)
}
export function getTool(db: Database, catalogId: string): TeamCliTool | null {
  const r = db.query('SELECT * FROM team_cli_tools WHERE catalog_id = ?').get(catalogId) as Row | null
  return r ? view(r) : null
}

/** Adds a catalog tool at its pinned version, state installing. Throws on an unknown tool, one the catalog does not
 * ship yet, one the team has, or a plain value that is not allowed. */
export function addTool(db: Database, o: { catalogId: string; plainEnv?: Record<string, string>; by: string; allowUnshipped?: boolean }): TeamCliTool {
  const e = catalogEntry(o.catalogId)
  if (!e) throw new Error(`not a catalog tool: ${o.catalogId.slice(0, 40)}`)
  if (!e.shipped && !o.allowUnshipped) throw new Error(`${e.name} is not available yet`)
  const pin = pinOf(e.id)
  if (!pin) throw new Error(`${e.name} has no pinned version`)
  const plain = o.plainEnv ?? {}
  for (const [k, v] of Object.entries(plain)) {
    if (!PLAIN_ENV[e.id].includes(k)) throw new Error(`${e.name} takes no value named ${k.slice(0, 40)}`)
    if (!PLAIN_VALUE_RE.test(v)) throw new Error(`${k}: letters, digits, '.', '_' and '-' only`)
  }
  if (getTool(db, e.id)) throw new Error(`${e.name} is already added`)
  const id = crypto.randomUUID(), at = now()
  db.query('INSERT INTO team_cli_tools (id, catalog_id, version, plain_env, state, added_by, added_at, updated_at) VALUES (?,?,?,?,?,?,?,?)')
    .run(id, e.id, pin.version, JSON.stringify(plain), 'installing', o.by, at, at)
  return getTool(db, e.id)!
}

export function setInstalled(db: Database, catalogId: string, o: { version: string; sizeBytes: number }) {
  db.query("UPDATE team_cli_tools SET state = 'ready', version = ?, size_bytes = ?, error = NULL, updated_at = ? WHERE catalog_id = ?").run(o.version, o.sizeBytes, now(), catalogId)
}
/** Installing again (Update, Try again): the installed version stays until the new one is in place. */
export function setInstalling(db: Database, catalogId: string) {
  db.query("UPDATE team_cli_tools SET state = 'installing', error = NULL, updated_at = ? WHERE catalog_id = ?").run(now(), catalogId)
}
export function setFailed(db: Database, catalogId: string, error: string) {
  db.query("UPDATE team_cli_tools SET state = 'failed', error = ?, updated_at = ? WHERE catalog_id = ?").run(error.slice(0, 1000), now(), catalogId)
}
export function setRemoving(db: Database, catalogId: string) {
  db.query("UPDATE team_cli_tools SET state = 'removing', updated_at = ? WHERE catalog_id = ?").run(now(), catalogId)
}
export function deleteTool(db: Database, catalogId: string) {
  db.query('DELETE FROM team_cli_tools WHERE catalog_id = ?').run(catalogId)
}
