// Making a project (docs/DECISIONS.md "Projects live only in projects/"): the one path for the app's New project
// (POST /api/projects, routes/chats.ts) and the AI's create_project (chat/create-project-tool.ts), so both run the same
// checks, write the same rules and the same audit row. Moved out of the route on 2026-12-13
// (docs/decisions/20261213-ai-create-project.md).
import path from 'node:path'
import type { CreateProjectBody } from '@mycel/shared/api'
import type { z } from 'zod'
import type { AppContext } from '../context'
import { newId } from '../db'
import { fail } from '../http/errors'
import { audit } from '../admin/audit'
import { afterAccessChange, captureState, ensureFolderRow, validateRules, writeFolderAccess } from '../admin/folders'
import type { Principal } from '../policy/access'
import { badSegment } from '../policy/names'
import { teamFs } from '../policy/pinned'
import { tr } from './i18n'
import { assertFolderFree, canRead, ensureProjectFolderEx, projectFolderName, projectPaths } from './projects'
import { assertMayCreateTeamProject, checkParticipants, makeProjectFolder, newProjectRules, unmakeProjectFolder } from './project-access'
import { markTeamShares } from './team-shares'
import type { Locale } from '@mycel/shared/api'

/** a folder made for a request goes again when a later step of it fails: nothing half-made stays behind */
// through held folders (policy/pinned.ts): a folder on the way swapped for a link is refused, never followed
const removeMade = (root: string, top: string | null) => { if (top) try { teamFs.rmTree(root, top) } catch {} }

/**
 * Make a project as `p` (an active member's principal) and return its id. `via`: 'ai' when the AI made it (create_project),
 * in its audit row; `authored: false` when its instructions are not the person's own words. Throws the route's HttpErrors (validation,
 * forbidden: projects_admins_only, conflict of a taken folder) for the caller to answer or turn into words.
 * - scope 'personal': users/<me>/projects/<name>, the caller's alone.
 * - scope 'team': a new folder projects/<name> made by the server, each participant and the creator write, everyone
 *   else none; its chats shared by default (markTeamShares); afterAccessChange tells whoever starts seeing it.
 */
export function createProjectAs(ctx: AppContext, p: Principal, body: z.output<typeof CreateProjectBody>, locale: Locale, o: { via?: 'ai'; authored?: boolean } = {}): string {
  const db = ctx.db
  const id = newId()
  const root = ctx.files.fx.root
  // one project per folder, checked in the transaction that writes the row (docs/DECISIONS.md "Projects: a folder
  // with instructions"). The creator wrote this first version of the instructions: the turns of anyone else count
  // them as outside content (chat/runtime.ts projectTaints).
  const seen = (f: string) => canRead(ctx.files, p, f)
  // `authored: false` (the AI wrote instructions the person did not type themselves: create_project): nobody's own words,
  // so every turn counts them as outside content until the person saves them in the app (migration 221; runtime.ts
  // projectTaints)
  const mine = o.authored !== false
  // folder_made: the server made this team project's folder (its creator's to change who sees it; migration 280)
  const insert = (folder: string, made = false) => {
    assertFolderFree(db, ctx.files.fx.caseInsensitive, folder, locale, { mayName: seen })
    db.query('INSERT INTO projects (id, name, folder_path, instructions, created_by, created_at, instructions_author, instructions_authored, folder_made) VALUES (?,?,?,?,?,?,?,?,?)')
      .run(id, body.name, folder, body.instructions, p.id, new Date().toISOString(), mine ? p.id : null, mine ? body.instructions : null, made ? 1 : 0)
  }
  let slug = body.slug?.normalize('NFC')
  if (slug !== undefined && (slug.includes('/') || badSegment(slug))) fail('validation', undefined, { fields: { 'body.slug': 'not a valid folder name' } })
  // where a project may live (docs/DECISIONS.md "Projects live only in projects/"): a folderPath names the new
  // folder's place and name, nothing else; an existing team folder, shared/, groups/ or the root never becomes one
  const typed = body.folderPath === undefined ? null : body.folderPath.normalize('NFC').split('/')
  const place = (ok: boolean) => { if (!ok) fail('validation', tr('projectLocation', locale), { fields: { 'body.folderPath': 'project_location' }, params: { reason: 'project_location' } }) }

  // personal: users/<me>/projects/<name>/, the caller's alone (no folders row under users/: rules are not read
  // there, and admins would see the folder's name in the folder list)
  if (body.scope === 'personal') {
    if (body.participants.length) fail('validation', tr('projectLocation', locale), { fields: { 'body.participants': 'a personal project has no participants' }, params: { reason: 'project_location' } })
    if (typed) place(typed.length === 4 && typed[0] === 'users' && typed[1] === p.id && typed[2]!.toLowerCase() === 'projects' && !badSegment(typed[3]!))
    const parent = ensureProjectFolderEx(ctx.files, p, `users/${p.id}/projects`, locale)
    const want = typed ? `${parent.path}/${typed[3]}` : `${parent.path}/${projectFolderName(path.join(root, ...parent.path.split('/')), parent.path, projectPaths(db), slug ?? body.name, id)}`
    const f = ensureProjectFolderEx(ctx.files, p, want, locale)
    const segs = f.path.split('/')
    if (segs.length !== 4 || segs[0] !== 'users' || segs[1] !== p.id || segs[2] !== 'projects') { removeMade(ctx.files.fx.root, parent.createdTop ?? f.createdTop); place(false) }
    try { db.transaction(() => { insert(f.path); audit(db, { actor: p.id, action: 'project.create', target: id, detail: o.via ? { via: o.via } : null }) })() } catch (e) { removeMade(ctx.files.fx.root, parent.createdTop ?? f.createdTop); throw e }
    return id
  }

  // team: always a new folder projects/<name>, made by the server (members have no write on projects/), with its
  // rules: each participant and the creator write, everyone else none
  assertMayCreateTeamProject(db, p, locale)
  if (typed) { place(typed.length === 2 && typed[0] === 'projects' && !badSegment(typed[1]!)); slug ??= typed[1] }
  const participants = checkParticipants(db, p, body.participants, locale)
  const rules = newProjectRules(participants, p.id)
  validateRules(db, rules, locale, 'body.participants')
  const before = captureState(db)
  const made = makeProjectFolder(ctx, { id, name: slug ?? body.name, locale })
  try {
    db.transaction(() => {
      // the project row first: a guest among its people takes it as their project in the rules' write
      // (auth/guests.ts claimGuestProject finds the project by its folder)
      insert(made.path, true)
      const row = ensureFolderRow(db, made.path)
      writeFolderAccess(db, row.id, { rules, limited: true }, p.id)
      audit(db, { actor: p.id, action: 'project.create', target: id, detail: { name: body.name, folderPath: made.path, rules, ...(o.via ? { via: o.via } : {}) } })
    })()
  } catch (e) { unmakeProjectFolder(ctx, made); throw e }
  // a team project shares its new chats from the start (docs/DECISIONS.md "Team project chats shared by default"):
  // the column for a rollback build, audited
  markTeamShares(db, p.id, 'created', [id])
  afterAccessChange(ctx, before, { actor: p.id, target: made.path, created: [made.path] })
  return id
}
