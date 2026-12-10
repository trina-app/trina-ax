// Project folders go through the permission function like every other path (tab 2).
import type { Database } from 'bun:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import type { FileService } from '../files/service'
import { atLeast, inProjectZone, type Principal } from '../policy/access'
import { authorize } from '../policy/authorize'
import { Denied, ToolError } from '../policy/errors'
import { withDir } from '../policy/pinned'
import { badSegment, foldKey, volumeKey } from '../policy/names'
import { fail } from '../http/errors'
import { tr } from './i18n'
import type { Locale } from '@mycel/shared/api'
import { isManager } from '../policy/access'

export function folderAccess(files: FileService, user: Principal, folderPath: string) {
  return files.rules().access(user, folderPath === '' ? [] : folderPath.split('/'))
}
export const canRead = (files: FileService, user: Principal, p: string) => atLeast(folderAccess(files, user, p), 'read')
export const canWrite = (files: FileService, user: Principal, p: string) => atLeast(folderAccess(files, user, p), 'write')

/** The folder a path is in ('' for a top-level folder: the team root). */
export const parentFolder = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')

const isAdminRole = (p: Principal) => p.role === 'owner' || p.role === 'admin'

/** A personal project's folder (users/<id>/…): only its owner ever reaches it, so its chats are never shared. */
export const isPersonalFolder = (folder: string) => folder === 'users' || folder.startsWith('users/')

/**
 * Who may edit a project (name, instructions, sharing its chats) and delete it or a shared chat in it: the creator and
 * admins, and only while they can write the folder (design tabs 4 / 5 "지침 수정은 만든 사람과 admin 이상"). A personal
 * project under users/<me>/ is only ever reachable by its owner.
 */
export function mayEditProject(files: FileService, p: Principal, r: { folder_path: string; created_by: string | null }): boolean {
  return canWrite(files, p, r.folder_path) && (isManager(p) || r.created_by === p.id)
}

/** What canSeeProject reads of a projects row. */
export interface ProjectSight { folder_path: string; trashed_with: string | null }

/**
 * Who sees a project's contents (its instructions, chats in it, its instructions in their AI, its dev environment):
 * whoever can read its folder, while the folder is in place. For a team project in projects/<name> that means its
 * members only: the owner and admins too only when they are members (policy/access.ts, the members-only zone). While
 * the folder (or a folder above it) is in the trash, or was purged from there (`projects.trashed_with`, set by
 * TeamFiles.remove()), nobody: the folder's rules went to the trash with it, so its path falls back to the rules above,
 * and may be another folder's by now. Decided by the project's own state, never by looking up paths in the trash. The
 * owner and admins still manage such a project (mayManageProject) and restore its folder.
 */
export function canSeeProject(files: FileService, user: Principal, p: ProjectSight): boolean {
  // its contents (instructions, chats, files) while its folder is in the trash or purged: nobody, admins included
  // (docs/DECISIONS.md "Project contents only for members"); the project itself stays the owner's and admins' to
  // manage (mayManageProject)
  if (p.trashed_with !== null) return false
  return canRead(files, user, p.folder_path)
}

/** A team project (not a personal one under users/<id>/). */
export const isTeamProject = (p: Pick<ProjectSight, 'folder_path'>): boolean => !isPersonalFolder(p.folder_path)

/**
 * Who may manage a project without reading it (docs/DECISIONS.md "Project contents only for members"): see that it
 * exists (name, creator, member count), its members (read, change, add themselves), rename it, delete it, restore its
 * folder from the trash. The owner and admins for every team project, whatever its state; its creator while they may
 * edit it (mayEditProject). Never its contents: those are canSeeProject's.
 */
export function mayManageProject(files: FileService, user: Principal, p: ProjectSight & { created_by: string | null }): boolean {
  // the owner and admins manage every team project only from a stepped-up sign-in (auth/manage-context.ts)
  if (isTeamProject(p) && isManager(user)) return true
  return p.trashed_with === null && mayEditProject(files, user, p)
}

/**
 * Who changes a project's members, for a person who may not, as the project's page says it (`view`: project-access.ts
 * membersView; `membersEditable`: the person may, then null): its creator by name only where the page names them too
 * (`creatorChangesMembers`: account active, still writes the folder, the folder theirs to change; web
 * projects.membersByCreator), else "an admin". For a shared project chat's instructions (prompt.ts sharedSection).
 * Scenario PRJ-03.project: a member was sent to a private chat that refuses them as well.
 */
export function projectMembersBy(db: Database, p: { created_by: string | null }, view: { membersEditable?: boolean; creatorChangesMembers?: boolean }): string | null {
  if (view.membersEditable) return null
  const u = view.creatorChangesMembers && p.created_by ? db.query("SELECT name FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(p.created_by) as { name: string } | null : null
  const name = u?.name.replace(/\s+/g, ' ').replace(/[<>"]/g, ' ').trim().slice(0, 80)
  return name ? `${name} (who made it) or an admin` : 'an admin'
}

/**
 * A project that is still there, in projects/<name>, which this person (the owner or an admin) may add themselves to and
 * does not read now: "only its members can use it now" (docs/DECISIONS.md "Projects from before the update: one card,
 * Add me to these"). The Inbox notice and the Scheduled page say so of a task paused for it. Never its name or folder.
 */
export function membersOnlyNow(db: Database, files: FileService, userId: string, projectId: string): boolean {
  try {
    const r = db.query('SELECT folder_path, created_by, trashed_with FROM projects WHERE id = ?').get(projectId) as { folder_path: string; created_by: string | null; trashed_with: string | null } | null
    if (!r || r.trashed_with !== null) return false
    const segs = r.folder_path.split('/')
    if (segs.length !== 2 || !inProjectZone(segs)) return false
    const p = files.principal(userId)
    return (p.role === 'owner' || p.role === 'admin') && mayManageProject(files, p, r) && !canSeeProject(files, p, r)
  } catch { return false }
}

/**
 * One project per folder (docs/DECISIONS.md "Projects: a folder with instructions"): the project, other than
 * `except`, that already uses `folder`, compared the way the volume compares names. Rows from before the rule may
 * share a folder; they are left as they are, and only a new or repointed project is refused.
 */
export function projectOnFolder(db: Database, caseInsensitive: boolean, folder: string, except?: string): { id: string; name: string; folderPath: string } | null {
  const k = volumeKey(folder, caseInsensitive)
  // a project whose folder is in the trash does not hold the path: it follows its folder when that comes back
  for (const r of db.query('SELECT id, name, folder_path FROM projects WHERE trashed_with IS NULL ORDER BY created_at, id').all() as { id: string; name: string; folder_path: string }[])
    if (r.id !== except && volumeKey(r.folder_path, caseInsensitive) === k) return { id: r.id, name: r.name, folderPath: r.folder_path }
  return null
}

/**
 * 409 when another project uses `folder`. Call inside the transaction that writes the projects row. It names that
 * project only when `mayName` says the caller can see it (that project's folder is in place, so: can they read it).
 */
export function assertFolderFree(db: Database, caseInsensitive: boolean, folder: string, locale: Locale, o: { except?: string; mayName: (folderPath: string) => boolean }): void {
  const other = projectOnFolder(db, caseInsensitive, folder, o.except)
  if (!other) return
  if (o.mayName(other.folderPath)) fail('conflict', tr('projectFolderHasProject', locale, { name: other.name }), { fields: { 'body.folderPath': 'project_folder_taken' }, params: { reason: 'project_folder_taken', projectId: other.id } })
  fail('conflict', tr('projectFolderHasOtherProject', locale), { fields: { 'body.folderPath': 'project_folder_taken' }, params: { reason: 'project_folder_taken' } })
}

/** Every folder a project uses: a new project folder's automatic name steps around them, as around folders rows. */
export const projectPaths = (db: Database) => (db.query('SELECT folder_path FROM projects').all() as { folder_path: string }[]).map((r) => r.folder_path)

/**
 * The paths a new team project's folder in projects/ never takes: a folders row, another project's folder, and a folder
 * in projects/ that saved file versions still name. A project deleted for good (or a folder gone some other way) leaves
 * its files' versions under its old path; a new project there would let its members read them (docs/DECISIONS.md
 * "Project contents only for members"), so the new one gets the next free name instead ("Name-2").
 */
export function takenProjectPaths(db: Database): string[] {
  const kept = (db.query(`SELECT DISTINCT substr(p, 10, CASE WHEN instr(substr(p, 10), '/') > 0 THEN instr(substr(p, 10), '/') - 1 ELSE length(p) END) AS top
    FROM (SELECT path AS p FROM file_versions UNION SELECT path_at_save AS p FROM file_versions WHERE path_at_save IS NOT NULL)
    WHERE p LIKE 'projects/%'`).all() as { top: string }[]).filter((r) => r.top).map((r) => `projects/${r.top}`)
  return [...(db.query('SELECT path FROM folders').all() as { path: string }[]).map((r) => r.path), ...projectPaths(db), ...kept]
}

/** Make sure the project folder exists (creating missing folders) and the person may write it. Returns the actual path. */
export function ensureProjectFolder(files: FileService, user: Principal, folderPath: string, locale: Locale): string {
  return ensureProjectFolderEx(files, user, folderPath, locale).path
}

/** The actual path of a folder as typed (case / Unicode form on disk), and whether it exists; nothing is created. */
export function lookupFolder(files: FileService, user: Principal, folderPath: string, locale: Locale): { path: string; exists: boolean } {
  try {
    const r = authorize(files.fx, files.rules(), user, folderPath, 'write', { mustExist: false, createDirs: true })
    if (r.exists && r.st && !r.st.isDirectory()) fail('validation', tr('projectFolderFile', locale), { fields: { 'body.folderPath': 'not a folder' } })
    return { path: r.rel, exists: r.exists }
  } catch (e) {
    if (e instanceof Denied) fail('forbidden', tr('projectFolderNoWrite', locale))
    if (e instanceof ToolError) fail('validation', e.message, { fields: { 'body.folderPath': e.message } })
    throw e
  }
}

/**
 * ensureProjectFolder, also telling which folder (the top-most one) it had to create, so a caller whose next step
 * fails can take it away again. null: the folder was already there.
 */
export function ensureProjectFolderEx(files: FileService, user: Principal, folderPath: string, locale: Locale): { path: string; createdTop: string | null } {
  let r
  try {
    r = authorize(files.fx, files.rules(), user, folderPath, 'write', { createDirs: true })
  } catch (e) {
    if (e instanceof Denied) fail('forbidden', tr('projectFolderNoWrite', locale))
    if (e instanceof ToolError) fail('validation', e.message, { fields: { 'body.folderPath': e.message } })
    throw e
  }
  if (r.exists) {
    if (r.st && !r.st.isDirectory()) fail('validation', tr('projectFolderFile', locale), { fields: { 'body.folderPath': 'not a folder' } })
    return { path: r.rel, createdTop: null }
  }
  let createdTop: string | null = null
  // made one name at a time through held folders (policy/pinned.ts): a link swapped in on the way is refused
  withDir(files.fx.root, r.segs, () => {}, { create: true, made: (segs) => { if (segs.length > r.existing) createdTop ??= path.join(files.fx.root, ...segs) } })
  return { path: r.rel, createdTop }
}

/**
 * Folder name for a new project folder in `parentAbs` (design tab 5: same rule as group folders, tab 1): the name
 * itself when it is a valid name, else "project-<short id>"; never a name already there or kept in `folders`
 * (compared like the file tools compare names), so a new project never inherits an old folder's files or rules.
 */
export function projectFolderName(parentAbs: string, parentRel: string, taken: readonly string[], name: string, id: string): string {
  const n = name.normalize('NFC').trim()
  const base = n && !badSegment(n) && !n.includes('/') ? n : `project-${id.slice(-8)}`
  const used = new Set<string>()
  try { for (const e of fs.readdirSync(parentAbs)) used.add(foldKey(e)) } catch {}
  for (const p of taken) if (p.startsWith(parentRel + '/')) used.add(foldKey(p.slice(parentRel.length + 1).split('/')[0] ?? ''))
  let out = base
  for (let i = 2; used.has(foldKey(out)); i++) out = `${base}-${i}`
  return out
}
