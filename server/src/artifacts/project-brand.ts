// A brand kit per project (artifacts phase 2, Q6; docs/design/artifacts.md §5; decision
// docs/decisions/20261214-artifacts-project-brand.md). A project may have its own kit (an agency's client colours, font,
// footer and logo), one row in project_brand_kits (migration 379) with the team kit's fields (admin/brand.ts). The brand
// an artifact is drawn with is decided when it is drawn, never copied into its content (§4, §5):
//   resolveBrand(path)  the project whose folder holds the artifact's file now (the longest match; a project whose
//                       folder is in the trash holds nothing), its kit when it has one, else the team's saved kit, else
//                       none (the templates' own neutral colours: nothing is guessed from the company profile here).
// So moving an artifact into another project's folder draws it with that project's kit, and a changed kit changes every
// artifact in the project, its downloads and thumbnails too: their cache keys carry `key` (the kit and its version).
// Who reads and saves a project's kit is the routes' (routes/artifact-docs.ts): its members read it, whoever may edit
// the project saves it; anyone else gets the 404 of a missing project.
import fs from 'node:fs'
import path from 'node:path'
import { brandTokens, type BrandKitFields } from '@mycel/shared'
import type { AdminBrandResponse, BrandKitInput } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { volumeKey } from '../policy/names'
import { applyLogoChoice, brandState, readKitRow, readLogoAt, rowFields, saveKitRow, type KitTarget, type LogoFiles } from '../admin/brand'
import type { BrandTokens } from './engine/template'
import { engineTokens } from './templates/theme'

/** A project's id as the projects table makes them (a folder name on disk: nothing else is ever joined to a path). */
const PROJECT_ID = /^[A-Za-z0-9_-]{1,64}$/

export const projectKitTarget = (projectId: string): KitTarget => ({ table: 'project_brand_kits', key: 'project_id', id: projectId })

/** <data>/project-brand/<project id>/: the project's logo (outside the team folder, like the team's brand logo). */
export function projectLogoFiles(dataDir: string, projectId: string): LogoFiles {
  if (!PROJECT_ID.test(projectId)) throw new Error('bad project id')
  const dir = path.join(dataDir, 'project-brand', projectId)
  return { live: path.join(dir, 'logo'), pending: path.join(dir, 'logo.pending') }
}

export interface ProjectKit { fields: BrandKitFields; version: number; updatedAt: string; updatedBy: string | null }

/** The project's own kit, or null (it uses the team's). */
export function readProjectKit(ctx: Pick<AppContext, 'db'>, projectId: string): ProjectKit | null {
  const r = readKitRow(ctx.db, projectKitTarget(projectId))
  return r ? { fields: rowFields(r), version: r.version, updatedAt: r.updated_at, updatedBy: r.updated_by } : null
}

/** Save the project's own kit (the version check as for the team's: saveKitRow), then its logo choice. */
export function saveProjectKit(ctx: AppContext, projectId: string, input: BrandKitInput, expected: number, userId: string): { changed: Record<string, unknown>; version: number; logo: { set?: string; removed?: true } } | 'stale' {
  const r = saveKitRow(ctx.db, projectKitTarget(projectId), input, expected, userId)
  if (r === 'stale') return r
  const logo = applyLogoChoice(ctx.config.dataDir, input.logo, projectLogoFiles(ctx.config.dataDir, projectId))
  return { ...r, logo }
}

/** Back to the team kit: the row goes when it is still `expected`, with the project's logo files. */
export function dropProjectKit(ctx: AppContext, projectId: string, expected: number): boolean | 'stale' {
  const now = readKitRow(ctx.db, projectKitTarget(projectId))
  if (!now) return false
  if (now.version !== expected) return 'stale'
  if (!ctx.db.run('DELETE FROM project_brand_kits WHERE project_id = ? AND version = ?', [projectId, expected]).changes) return 'stale'
  try { fs.rmSync(path.dirname(projectLogoFiles(ctx.config.dataDir, projectId).live), { recursive: true, force: true }) } catch { /* the prune */ }
  return true
}

/** The project's saved and pending logos. */
export const readProjectLogo = (dataDir: string, projectId: string, which: 'live' | 'pending') => readLogoAt(projectLogoFiles(dataDir, projectId)[which])

/** A project deleted for good: its logo folder goes with it (its kit row went by ON DELETE CASCADE). */
export function dropProjectLogoFolder(dataDir: string, projectId: string): void {
  if (!PROJECT_ID.test(projectId)) return
  try { fs.rmSync(path.join(dataDir, 'project-brand', projectId), { recursive: true, force: true }) } catch { /* the prune at the next start */ }
}

/** Logo folders of projects that are gone (the row goes with its project: ON DELETE CASCADE; its files here). */
export function pruneProjectLogos(ctx: AppContext): number {
  const root = path.join(ctx.config.dataDir, 'project-brand')
  let ids: string[]
  try { ids = fs.readdirSync(root) } catch { return 0 }
  let n = 0
  for (const id of ids) {
    if (PROJECT_ID.test(id) && ctx.db.query('SELECT 1 FROM projects WHERE id = ?').get(id)) continue
    try { fs.rmSync(path.join(root, id), { recursive: true, force: true }); n++ } catch { /* the next pass */ }
  }
  return n
}

/** The brand an artifact is drawn with (see the header). `key`: what a cached drawing of it depends on. */
export interface ResolvedBrand {
  source: 'project' | 'team' | 'none'
  /** the project whose folder holds the path (whether or not it has a kit of its own) */
  projectId: string | null
  fields: BrandKitFields | null
  key: string
}

/** The live project whose folder holds `rel` (the deepest one), or null. */
export function projectOfPath(ctx: Pick<AppContext, 'db' | 'files'>, rel: string): { id: string; folderPath: string } | null {
  const ci = ctx.files.fx.caseInsensitive
  const k = volumeKey(rel.replace(/^\/+|\/+$/g, ''), ci)
  let best: { id: string; folderPath: string } | null = null
  for (const r of ctx.db.query('SELECT id, folder_path FROM projects WHERE trashed_with IS NULL').all() as { id: string; folder_path: string }[]) {
    const f = volumeKey(r.folder_path.replace(/^\/+|\/+$/g, ''), ci)
    if (!f || !(k === f || k.startsWith(f + '/'))) continue
    if (!best || f.length > best.folderPath.length) best = { id: r.id, folderPath: f }
  }
  return best
}

/** The team's saved kit, or null (none saved: nothing is guessed). */
function teamKit(ctx: Pick<AppContext, 'db'>): { fields: BrandKitFields; version: number } | null {
  try {
    const st = brandState(ctx.db, () => ({ profileColors: [], companyName: '', teamName: '', teamIcon: false }))
    return st.saved ? { fields: st.fields, version: st.version } : null
  } catch { return null }
}

/** The kit of a project (its own, else the team's), or the team's for no project. */
export function resolveProjectBrand(ctx: Pick<AppContext, 'db'>, projectId: string | null): ResolvedBrand {
  const own = projectId ? readProjectKit(ctx, projectId) : null
  if (own && projectId) return { source: 'project', projectId, fields: own.fields, key: `project:${projectId}@${own.version}` }
  const team = teamKit(ctx)
  if (team) return { source: 'team', projectId, fields: team.fields, key: `team@${team.version}` }
  return { source: 'none', projectId, fields: null, key: 'none' }
}

/** The brand of the artifact whose file is at `rel` now. */
export function resolveBrand(ctx: Pick<AppContext, 'db' | 'files'>, rel: string): ResolvedBrand {
  let p: { id: string } | null = null
  try { p = projectOfPath(ctx, rel) } catch { p = null }
  return resolveProjectBrand(ctx, p?.id ?? null)
}

/** The engine's tokens for a resolved brand (templates/theme.ts engineTokens), or undefined: the templates' own look. The
 * logo is not drawn inside an artifact yet (the engine reads pictures from team paths; a kit's logo is kept outside). */
export function tokensOf(b: ResolvedBrand): BrandTokens | undefined {
  if (!b.fields) return undefined
  return engineTokens(brandTokens(b.fields), null, b.fields.primary, b.fields.secondary)
}

/** For the project's brand page: what the response's logo choices are for this project. */
export function projectLogos(dataDir: string, projectId: string, teamIcon: string | null, editor: boolean): AdminBrandResponse['logos'] {
  return {
    teamIcon,
    upload: readProjectLogo(dataDir, projectId, 'live')?.version ?? null,
    // an upload not saved yet: only whoever may save the kit sees it (as Admin › Brand's)
    pending: editor ? readProjectLogo(dataDir, projectId, 'pending')?.version ?? null : null,
  }
}

/** The template picker's brand line (AskUserRequest.templateBrand): the kit an artifact made in this chat is drawn with
 * (the chat's project's own, else the team's), or null when none is saved. */
export function pickerBrand(ctx: Pick<AppContext, 'db'>, chatId: string | null): { source: 'project' | 'team'; brand: string; brand2: string; paper: string; ink: string; font: string } | null {
  try {
    const row = chatId ? ctx.db.query('SELECT p.id FROM chats c JOIN projects p ON p.id = c.project_id WHERE c.id = ? AND p.trashed_with IS NULL').get(chatId) as { id: string } | null : null
    const b = resolveProjectBrand(ctx, row?.id ?? null)
    if (!b.fields || b.source === 'none') return null
    const tk = brandTokens(b.fields)
    return { source: b.source, brand: tk.colors.brand, brand2: tk.colors.brand2, paper: tk.colors.paper, ink: tk.colors.ink, font: tk.font.css.slice(0, 200) }
  } catch { return null }
}
/** `{ templateBrand }` for the picker's card, or nothing. */
export function withPickerBrand(ctx: Pick<AppContext, 'db'>, chatId: string | null): { templateBrand?: NonNullable<ReturnType<typeof pickerBrand>> } {
  const b = pickerBrand(ctx, chatId)
  return b ? { templateBrand: b } : {}
}
