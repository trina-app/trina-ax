// Skill versions (docs/decisions/20261130-team-skill-edit-suggestions.md): every saved change to a skill in a shared
// skill root (skills/, a group's, a project's) is v1, v2, … of that skill, with one "what changed" line. Hooked on
// files/store.ts fileEvent like skills/changes.ts, so the Files screen, the AI (after its card), an upload, a move, an
// applied edit suggestion and a restore all count: one version per save (the files one AI turn wrote, or one person's
// saves within VERSION_JOIN_MS, are one version). The first change of a skill that has no version yet keeps the text
// before it as v1 (its line: "Earlier version"), so the change is v2 and v1 can be restored. A version keeps the
// skill's files as path + sha256 + size, and their bytes by sha256 in skill_version_blobs (skills are small text; a file
// over VERSION_FILE_MAX is listed but not kept, and a restore leaves it as it is). A skill is its SKILL.md folder or a
// single .md file with a skill header; team rules (no header) have no versions. Personal skills are not tracked.
// The line: an applied suggestion's reason, "Restored v3", a person's own line, or else the changed files, which the
// team's AI then rewrites from the diff (version-note.ts) unless a person wrote the line meanwhile.
import fs from 'node:fs'
import path from 'node:path'
import type { Database } from 'bun:sqlite'
import { skillTitle, type Locale, type SkillVersion, type SkillVersionDiff, type SkillVersions } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { newId } from '../db'
import { fail } from '../http/errors'
import { audit } from '../admin/audit'
import { onFileEvent, readRegular, sha256, type FileEventInput } from '../files/store'
import { verifyChain } from '../policy/resolve'
import { authorize } from '../policy/authorize'
import { loadPrincipal, type Principal } from '../policy/access'
import { Denied, ToolError } from '../policy/errors'
import { checkSkill, skillFileKind } from '../chat/skills'
import { inSkills, skillRootOf, SKILLS_DIR as SKILLS_ROOT } from './guard'
import { managesSkillFolder } from './managers'
import { lineDiff } from './diff'
import { st } from './text'
import { readdirPinned } from '../policy/pinned'
import { isManager } from '../policy/access'

/** A person's saves this close together (no AI turn) are one version: an upload of a folder, a quick fix after a save. */
export const VERSION_JOIN_MS = 30_000
/** At most this many files of one skill are kept per version, each at most VERSION_FILE_MAX bytes. */
export const VERSION_FILES_MAX = 60
export const VERSION_FILE_MAX = 512 * 1024
/** The longest "what changed" line. */
export const VERSION_NOTE_MAX = 200

export interface VersionFile { path: string; sha256: string; size: number }
interface Row {
  id: string; skill_path: string; number: number; created_at: string; actor_id: string | null; turn_id: string | null
  note: string; note_source: SkillVersion['noteSource']; note_by: string | null; suggestion_id: string | null; restored_from: number | null; files: string
}
const COLS = 'id, skill_path, number, created_at, actor_id, turn_id, note, note_source, note_by, suggestion_id, restored_from, files'

/** A skill as versions know it: `path` its SKILL.md or its one .md file, `dir` the SKILL.md's folder (null: one file). */
export interface SkillRef { path: string; dir: string | null }

const hasTable = new WeakMap<Database, boolean>()
/** A test database of another component may not have the tables: then nothing is recorded. */
function tracked(db: Database): boolean {
  let v = hasTable.get(db)
  if (v === undefined) {
    v = !!db.query("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'skill_versions'").get()
    hasTable.set(db, v)
  }
  return v
}

const abs = (ctx: AppContext, rel: string) => path.join(ctx.files.fx.root, ...rel.split('/'))
function isFile(ctx: AppContext, rel: string): boolean {
  try { verifyChain(ctx.files.fx.root, rel.split('/')); const s = fs.lstatSync(abs(ctx, rel)); return s.isFile() } catch { return false }
}
function readText(ctx: AppContext, rel: string): string | null {
  try { verifyChain(ctx.files.fx.root, rel.split('/')); return readRegular(abs(ctx, rel), VERSION_FILE_MAX).bytes.toString('utf8') } catch { return null }
}

/** The skill a file in a shared skill root belongs to (its nearest folder with a SKILL.md below the root, or the file
 * itself when it is a one-file skill), or null: a team rule, a folder, a personal skill, a file outside the roots. */
export function skillOfFile(ctx: AppContext, rel: string): SkillRef | null {
  if (!inSkills(rel)) return null
  const root = skillRootOf(rel)!
  const rootLen = root.kind === 'team' ? 1 : 3
  const segs = rel.split('/')
  if (segs.length <= rootLen) return null
  if (segs[segs.length - 1] === 'SKILL.md') return { path: rel, dir: segs.slice(0, -1).join('/') }
  // a folder with a SKILL.md, from the file's own folder up to (not including) the root
  for (let n = segs.length - 1; n > rootLen; n--) {
    const dir = segs.slice(0, n).join('/')
    if (isFile(ctx, `${dir}/SKILL.md`)) return { path: `${dir}/SKILL.md`, dir }
  }
  if (!/\.md$/i.test(rel)) return null
  const text = readText(ctx, rel)
  if (text === null) return null
  return skillFileKind(ctx.files.fx.root, rel, text) === 'skill' ? { path: rel, dir: null } : null
}

/** The skill at `rel` as the versions screen names it: its SKILL.md / one file, or null when it is not one. */
export function skillAtPath(ctx: AppContext, rel: string): SkillRef | null {
  const s = skillOfFile(ctx, rel)
  return s && s.path === rel ? s : null
}

/** The skill's files now (path inside the skill, hash, size; bytes when kept), no links, no dot files. */
export function snapshot(ctx: AppContext, s: SkillRef): (VersionFile & { bytes: Buffer | null })[] {
  const out: (VersionFile & { bytes: Buffer | null })[] = []
  const add = (rel: string, inside: string) => {
    try {
      verifyChain(ctx.files.fx.root, rel.split('/'))
      const st = fs.lstatSync(abs(ctx, rel))
      if (!st.isFile() || st.nlink > 1) return
      if (st.size > VERSION_FILE_MAX) { out.push({ path: inside, sha256: `size:${st.size}:${st.mtimeMs}`, size: st.size, bytes: null }); return }
      // a sheet dashboard's bytes are never kept in a skill's history (they may hold a sheet's values: artifacts/sheet-reseal.ts)
      if (inside.toLowerCase().endsWith('.tboard')) { out.push({ path: inside, sha256: `size:${st.size}:${st.mtimeMs}`, size: st.size, bytes: null }); return }
      const bytes = readRegular(abs(ctx, rel), VERSION_FILE_MAX, st).bytes
      out.push({ path: inside, sha256: sha256(bytes), size: bytes.length, bytes })
    } catch { /* gone meanwhile, or not a plain file */ }
  }
  if (!s.dir) { add(s.path, path.posix.basename(s.path)); return out }
  const walk = (dirRel: string, inside: string) => {
    let names: string[] = []
    try { verifyChain(ctx.files.fx.root, dirRel.split('/')); names = readdirPinned(abs(ctx, dirRel)).sort() } catch { return }
    for (const n of names) {
      if (out.length >= VERSION_FILES_MAX) return
      if (n.startsWith('.')) continue
      const rel = `${dirRel}/${n}`
      let st: fs.Stats
      try { st = fs.lstatSync(abs(ctx, rel)) } catch { continue }
      if (st.isSymbolicLink()) continue
      if (st.isDirectory()) walk(rel, inside ? `${inside}/${n}` : n)
      else add(rel, inside ? `${inside}/${n}` : n)
    }
  }
  walk(s.dir, '')
  return out.sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}

const parseFiles = (r: Pick<Row, 'files'>): VersionFile[] => { try { return JSON.parse(r.files) as VersionFile[] } catch { return [] } }
const sameFiles = (a: readonly VersionFile[], b: readonly VersionFile[]) => a.length === b.length && a.every((f, i) => f.path === b[i]!.path && f.sha256 === b[i]!.sha256)
const lastOf = (db: Database, skill: string) => db.query(`SELECT ${COLS} FROM skill_versions WHERE skill_path = ? ORDER BY number DESC LIMIT 1`).get(skill) as Row | null
const rowOf = (db: Database, skill: string, n: number) => db.query(`SELECT ${COLS} FROM skill_versions WHERE skill_path = ? AND number = ?`).get(skill, n) as Row | null

function keepBlobs(db: Database, files: readonly (VersionFile & { bytes: Buffer | null })[]): void {
  for (const f of files) if (f.bytes) db.query('INSERT OR IGNORE INTO skill_version_blobs (sha256, data) VALUES (?, ?)').run(f.sha256, f.bytes)
}
export function blobOf(db: Database, sha: string): Buffer | null {
  const r = db.query('SELECT data FROM skill_version_blobs WHERE sha256 = ?').get(sha) as { data: Uint8Array } | null
  return r ? Buffer.from(r.data) : null
}

/** "SKILL.md, examples.md" changed between two file lists (added and removed ones too), for the plain line. */
export function changedPaths(before: readonly VersionFile[], after: readonly VersionFile[]): string[] {
  const b = new Map(before.map((f) => [f.path, f.sha256]))
  const a = new Map(after.map((f) => [f.path, f.sha256]))
  return [...new Set([...a.keys(), ...b.keys()])].filter((p) => a.get(p) !== b.get(p)).sort()
}

// ---------------------------------------------------------------- recording

/** While an applied suggestion or a restore writes its files, the hook records nothing: the caller records one version. */
const batching = new WeakMap<Database, number>()
export function asOneVersion<T>(db: Database, fn: () => T): T {
  batching.set(db, (batching.get(db) ?? 0) + 1)
  try { return fn() } finally { batching.set(db, (batching.get(db) ?? 1) - 1) }
}

export interface RecordOptions {
  note?: string
  noteSource?: SkillVersion['noteSource']
  suggestionId?: string | null
  restoredFrom?: number | null
  /** never joined with the version before (an applied suggestion, a restore, a save from the edit dialog) */
  own?: boolean
  /** the text before the change, for the first version of a skill that had none (files/store.ts kept it); read only
   * when the skill has no version yet */
  before?: (() => { path: string; bytes: Buffer | null } | null) | null
  now?: Date
}

/** Called after a version's line came from the files: the team's AI may rewrite it (version-note.ts sets this). */
let noteDrafter: ((ctx: AppContext, versionId: string) => void) | null = null
export function setNoteDrafter(fn: typeof noteDrafter): void { noteDrafter = fn }

/**
 * Record the skill's files now as its next version, by `by`. Nothing when they are the same as the last version's. Joined
 * into the last version when it is the same AI turn, or the same person's save within VERSION_JOIN_MS (no turn), and that
 * version's line came from the files or the AI. Returns the version's id, or null when nothing changed.
 */
export function recordVersion(ctx: AppContext, s: SkillRef, by: { userId: string | null; turnId: string | null }, o: RecordOptions = {}): string | null {
  if (!tracked(ctx.db)) return null
  const files = snapshot(ctx, s)
  if (!files.length) return null
  const now = (o.now ?? new Date()).toISOString()
  const list: VersionFile[] = files.map(({ path: p, sha256: h, size }) => ({ path: p, sha256: h, size }))
  let last = lastOf(ctx.db, s.path)
  if (!last && o.before) { const b = o.before(); if (b) last = recordEarlier(ctx, s, files, b, now) }
  if (last && sameFiles(parseFiles(last), list)) return null
  keepBlobs(ctx.db, files)
  const plain = filesNote(changedPaths(last ? parseFiles(last) : [], list), !last)
  const joins = !!last && !o.own && last.actor_id === by.userId && !last.suggestion_id && last.restored_from === null && (last.note_source === 'files' || last.note_source === 'ai')
    && ((by.turnId !== null && last.turn_id === by.turnId) || (by.turnId === null && last.turn_id === null && Date.parse(now) - Date.parse(last.created_at) <= VERSION_JOIN_MS))
  let id: string
  if (joins) {
    // the line from the files again, against the version before this one
    const prev = last!.number > 1 ? rowOf(ctx.db, s.path, last!.number - 1) : null
    const note = filesNote(changedPaths(prev ? parseFiles(prev) : [], list), !prev)
    ctx.db.query("UPDATE skill_versions SET files = ?, created_at = ?, note = ?, note_source = 'files' WHERE id = ?").run(JSON.stringify(list), now, note, last!.id)
    id = last!.id
  } else {
    id = newId()
    const source = o.noteSource ?? (o.note ? 'person' : 'files')
    ctx.db.query(`INSERT INTO skill_versions (${COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, s.path, (last?.number ?? 0) + 1, now, by.userId, by.turnId,
      (o.note ?? '').trim().slice(0, VERSION_NOTE_MAX) || (source === 'restore' ? '' : plain), source, o.note && source === 'person' ? by.userId : null,
      o.suggestionId ?? null, o.restoredFrom ?? null, JSON.stringify(list))
  }
  const v = ctx.db.query('SELECT note_source, number FROM skill_versions WHERE id = ?').get(id) as { note_source: string; number: number }
  // a new skill's first version needs no line; a change's line from the files goes to the AI
  if (v.note_source === 'files' && v.number > 1 && by.userId) { try { noteDrafter?.(ctx, id) } catch (err) { ctx.log.warn('skill version note not drafted', { err: err instanceof Error ? err.message : String(err) }) } }
  return id
}

/** v1 of a skill changed for the first time since versions are kept: its files as they were before this change. */
function recordEarlier(ctx: AppContext, s: SkillRef, now: readonly (VersionFile & { bytes: Buffer | null })[], before: { path: string; bytes: Buffer | null }, at: string): Row | null {
  const inside = s.dir ? before.path.slice(s.dir.length + 1) : path.posix.basename(s.path)
  const files = now.filter((f) => f.path !== inside)
  // the changed file's text before (none: it was new)
  if (before.bytes) files.push({ path: inside, sha256: sha256(before.bytes), size: before.bytes.length, bytes: before.bytes })
  if (!files.some((f) => f.path === 'SKILL.md' || !s.dir)) return null
  files.sort((a, b) => (a.path === 'SKILL.md' ? -1 : b.path === 'SKILL.md' ? 1 : a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
  keepBlobs(ctx.db, files)
  const id = newId()
  ctx.db.query(`INSERT INTO skill_versions (${COLS}) VALUES (?,?,1,?,NULL,NULL,'','earlier',NULL,NULL,NULL,?)`)
    .run(id, s.path, new Date(Date.parse(at) - 1).toISOString(), JSON.stringify(files.map(({ path: p, sha256: h, size }) => ({ path: p, sha256: h, size }))))
  return rowOf(ctx.db, s.path, 1)
}

/** A skill seen for the first time with no version: its files now as v1 ("Earlier version"), so it can be restored. */
export function ensureVersion(ctx: AppContext, s: SkillRef): void {
  if (!tracked(ctx.db) || lastOf(ctx.db, s.path)) return
  const files = snapshot(ctx, s)
  if (!files.length) return
  keepBlobs(ctx.db, files)
  ctx.db.query(`INSERT OR IGNORE INTO skill_versions (${COLS}) VALUES (?,?,1,?,NULL,NULL,'','earlier',NULL,NULL,NULL,?)`)
    .run(newId(), s.path, new Date().toISOString(), JSON.stringify(files.map(({ path: p, sha256: h, size }) => ({ path: p, sha256: h, size }))))
}

/** The plain line: the files that changed (the screens put it in words: "Changed: SKILL.md, examples.md"). */
export function filesNote(paths: readonly string[], first: boolean): string {
  if (first) return ''
  const shown = paths.slice(0, 5).join(', ')
  return paths.length > 5 ? `${shown} +${paths.length - 5}` : shown
}

/** The text a file of `before` had (the newest kept version of it, saved just before this change by files/store.ts). */
function textBefore(ctx: AppContext, rel: string): Buffer | null {
  const r = ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ? ORDER BY version DESC LIMIT 1').get(rel) as { storage_path: string | null } | null
  if (!r?.storage_path) return null
  try { return readRegular(abs(ctx, r.storage_path), VERSION_FILE_MAX).bytes } catch { return null }
}

function onEvent(ctx: AppContext, e: FileEventInput): void {
  if (!tracked(ctx.db) || (batching.get(ctx.db) ?? 0) > 0) return
  const d = e.detail && typeof e.detail === 'object' ? e.detail as Record<string, unknown> : {}
  if (typeof d.movedTo === 'string') return
  if (typeof d.movedFrom === 'string') {
    // a move keeps a skill's versions where it went (a folder or the SKILL.md / file itself)
    const from = d.movedFrom
    // versions left at the destination (a skill deleted there before) are put aside, so the moved skill keeps its own
    setAside(ctx.db, e.path)
    ctx.db.query('UPDATE skill_versions SET skill_path = ? || substr(skill_path, ?) WHERE skill_path = ? OR substr(skill_path, 1, ?) = ?')
      .run(e.path, from.length + 1, from, from.length + 1, `${from}/`)
    if (d.folder === true) return
  }
  if (d.folder === true || !inSkills(e.path)) return
  if (!['create', 'upload', 'update', 'delete', 'restore'].includes(e.action)) return
  // the skill's own file deleted: the skill is gone (its versions stay for a restore from the trash)
  // the skill's own file deleted: the skill is gone; its versions are put aside (a new skill at that path starts at v1,
  // and never sees them), and come back when the file is restored from the trash
  if (e.action === 'delete' && (path.posix.basename(e.path) === 'SKILL.md' || lastOf(ctx.db, e.path))) { setAside(ctx.db, e.path); return }
  if (e.action === 'restore' && !lastOf(ctx.db, e.path)) bringBack(ctx.db, e.path)
  const s = skillOfFile(ctx, e.path)
  if (!s) return
  const before = e.action === 'update' ? () => ({ path: e.path, bytes: textBefore(ctx, e.path) })
    : (e.action === 'create' || e.action === 'upload') && e.path !== s.path ? () => ({ path: e.path, bytes: null }) : null
  recordVersion(ctx, s, { userId: e.userId, turnId: e.turnId }, { before })
}

/** The versions of the skill at `rel` (its SKILL.md or one file, or a folder holding skills) moved out of the way:
 * `<path>#gone-<time>`, which no skill path can be. */
function setAside(db: Database, rel: string): void {
  const tag = `#gone-${Date.now()}`
  db.query('UPDATE skill_versions SET skill_path = skill_path || ? WHERE (skill_path = ? OR substr(skill_path, 1, ?) = ?) AND instr(skill_path, \'#gone-\') = 0')
    .run(tag, rel, rel.length + 1, `${rel}/`)
}
/** The newest versions put aside for `rel`, back at it (a restore from the trash). */
function bringBack(db: Database, rel: string): void {
  const r = db.query("SELECT skill_path FROM skill_versions WHERE substr(skill_path, 1, ?) = ? ORDER BY skill_path DESC LIMIT 1").get(rel.length + 6, `${rel}#gone-`) as { skill_path: string } | null
  if (r) db.query('UPDATE skill_versions SET skill_path = ? WHERE skill_path = ?').run(rel, r.skill_path)
}

/** Start recording skill versions for this server instance (called once from createContext). */
export function trackSkillVersions(ctx: AppContext): void {
  onFileEvent(ctx.db, (e) => {
    try { onEvent(ctx, e) } catch (err) { ctx.log.error('recording a skill version failed', { err, path: e.path }) }
  })
}

// ---------------------------------------------------------------- reading, restoring

const nameOf = (db: Database, id: string | null) => (id ? { id, name: (db.query('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | null)?.name ?? id } : null)
function person(ctx: AppContext, id: string): Principal {
  const p = loadPrincipal(ctx.db, id)
  if (!p) fail('forbidden')
  return p!
}

/** The skill at `rel` that `p` may read (404 for anything else: hidden and missing alike). */
export function readableSkill(ctx: AppContext, p: Principal, rel: string): SkillRef {
  let real: string | null = null
  try { real = authorize(ctx.files.fx, ctx.files.rules(), p, rel, 'read').rel } catch (e) { if (!(e instanceof Denied || e instanceof ToolError)) throw e }
  const s = real ? skillAtPath(ctx, real) : null
  if (!s) return fail('not_found')
  return s
}

/** The files of a skill `p` may read now (a folder rule can hide a subfolder inside a skill). */
export function readableInside(ctx: AppContext, p: Principal, s: SkillRef): (inside: string) => boolean {
  const memo = new Map<string, boolean>()
  return (inside) => {
    const rel = s.dir ? `${s.dir}/${inside}` : s.path
    let ok = memo.get(rel)
    if (ok === undefined) {
      try { authorize(ctx.files.fx, ctx.files.rules(), p, rel, 'read', { mustExist: false }); ok = true } catch (e) { if (!(e instanceof Denied || e instanceof ToolError)) throw e; ok = false }
      memo.set(rel, ok)
    }
    return ok
  }
}

/** The folder that holds a skill (its SKILL.md folder's parent, or the one file's folder). */
export const skillHome = (s: SkillRef): string => { const at = s.dir ?? s.path; return at.slice(0, at.lastIndexOf('/')) }

/**
 * Who approves changes to a team or group skill (the owner, 2026-12-01: members propose, only the owner, admins and the
 * team's skill managers ("팀 스킬 담당") approve): the owner and admins; for a skill under skills/ the people who manage
 * that skills folder (its write rule, Admin › 팀 스킬 관리); for a group's skill the team's skill managers (write on
 * skills/). A group member's write on their group's folder does not make them one: their change is a proposal. A
 * project's skill keeps its own rule (whoever writes the project's folder changes it).
 */
export function approvesSkill(ctx: AppContext, p: Principal, s: SkillRef): boolean {
  if (p.role === 'guest') return false
  // approving team and group skills is management: a stepped-up owner or admin (auth/manage-context.ts)
  if (isManager(p)) return true
  const root = skillRootOf(s.path)
  if (root?.kind === 'project') return true
  const home = skillHome(s)
  return root?.kind === 'team' ? managesSkillFolder(ctx, p, home) : managesSkillFolder(ctx, p, SKILLS_ROOT)
}

/** May `p` save a change to the skill at once (an approver who may also write it), here and in an AI chat? */
export function mayChangeSkill(ctx: AppContext, p: Principal, s: SkillRef): boolean {
  return approvesSkill(ctx, p, s) && canChange(ctx, p, s)
}

/** May `p` write the skill's file and folder (the folder rules alone)? */
export function canChange(ctx: AppContext, p: Principal, s: SkillRef): boolean {
  if (p.role === 'guest') return false
  try { authorize(ctx.files.fx, ctx.files.rules(), p, s.dir ? `${s.dir}/SKILL.md` : s.path, 'write'); return true } catch (e) { if (e instanceof Denied || e instanceof ToolError) return false; throw e }
}

export function skillNameOf(ctx: AppContext, s: SkillRef): { name: string; title: string } {
  const text = readText(ctx, s.path) ?? ''
  const c = checkSkill(text, s.path)
  const name = c.ok ? c.name : s.dir ? path.posix.basename(s.dir) : path.posix.basename(s.path, '.md')
  return { name, title: skillTitle({ name, title: c.ok ? c.title : undefined }) }
}

function toVersion(ctx: AppContext, r: Row, latest: number): SkillVersion {
  const sug = r.suggestion_id ? ctx.db.query('SELECT suggester_id FROM skill_suggestions WHERE id = ?').get(r.suggestion_id) as { suggester_id: string } | null : null
  return {
    id: r.id, number: r.number, at: r.created_at, actor: nameOf(ctx.db, r.actor_id), byAi: r.turn_id !== null,
    note: r.note, noteSource: r.note_source, noteBy: nameOf(ctx.db, r.note_by),
    suggestion: r.suggestion_id && sug ? { id: r.suggestion_id, suggester: nameOf(ctx.db, sug.suggester_id)! } : null,
    restoredFrom: r.restored_from, files: parseFiles(r).map((f) => ({ path: f.path, bytes: f.size })), current: r.number === latest,
  }
}

/** GET /api/skills/versions: a skill's versions, newest first, for anyone who may read it. */
export function listVersions(ctx: AppContext, userId: string, rel: string): SkillVersions {
  const p = person(ctx, userId)
  const s = readableSkill(ctx, p, rel)
  ensureVersion(ctx, s)
  const rows = ctx.db.query(`SELECT ${COLS} FROM skill_versions WHERE skill_path = ? ORDER BY number DESC LIMIT 200`).all(s.path) as Row[]
  const latest = rows[0]?.number ?? 0
  const { name, title } = skillNameOf(ctx, s)
  return { path: s.path, name, title, items: rows.map((r) => toVersion(ctx, r, latest)), canChange: mayChangeSkill(ctx, p, s) }
}

/** Version `id` as the screens read it (null: the newest, when a save changed nothing). */
export function versionOut(ctx: AppContext, s: SkillRef, id: string | null): SkillVersion {
  const last = lastOf(ctx.db, s.path)
  if (!last) return fail('not_found')
  const r = id ? ctx.db.query(`SELECT ${COLS} FROM skill_versions WHERE id = ?`).get(id) as Row | null : last
  return toVersion(ctx, r ?? last, last.number)
}

/** The newest version's number of a skill (a version recorded first when it has none), or null when not tracked. */
export function currentVersion(ctx: AppContext, s: SkillRef): number | null {
  if (!tracked(ctx.db)) return null
  ensureVersion(ctx, s)
  return lastOf(ctx.db, s.path)?.number ?? null
}

/** The newest version's number of each skill path given (no version recorded: absent). For the MCP skills list. */
export function versionNumbers(db: Database, paths: readonly string[]): Map<string, number> {
  const out = new Map<string, number>()
  if (!tracked(db) || !paths.length) return out
  for (let i = 0; i < paths.length; i += 400) {
    const part = paths.slice(i, i + 400)
    const rows = db.query(`SELECT skill_path, MAX(number) AS n FROM skill_versions WHERE skill_path IN (${part.map(() => '?').join(',')}) GROUP BY skill_path`).all(...part) as { skill_path: string; n: number }[]
    for (const r of rows) out.set(r.skill_path, r.n)
  }
  return out
}

/** A version's files with their text (null: not kept, or not text). */
export function versionTexts(db: Database, r: Pick<Row, 'files'>): Map<string, string | null> {
  return new Map(parseFiles(r).map((f) => {
    const b = blobOf(db, f.sha256)
    return [f.path, b && isText(b) ? b.toString('utf8') : null]
  }))
}
export const isText = (b: Buffer) => !b.includes(0) && Buffer.from(b.toString('utf8'), 'utf8').equals(b)

/** GET /api/skills/versions/diff: what a version changed against the one before it. */
export function versionDiff(ctx: AppContext, userId: string, rel: string, n: number): SkillVersionDiff {
  const p = person(ctx, userId)
  const s = readableSkill(ctx, p, rel)
  const r = rowOf(ctx.db, s.path, n)
  if (!r) return fail('not_found')
  const prev = n > 1 ? rowOf(ctx.db, s.path, n - 1) : null
  // only the files the caller may read at their place now
  const reads = readableInside(ctx, p, s)
  return { number: n, against: prev?.number ?? null, files: fileDiffs(prev ? versionTexts(ctx.db, prev) : new Map(), versionTexts(ctx.db, r), prev ? parseFiles(prev) : [], parseFiles(r)).filter((f) => reads(f.path)) }
}

/** Per changed file: added, removed or changed, with a line diff when both sides are text. */
export function fileDiffs(beforeText: Map<string, string | null>, afterText: Map<string, string | null>, before: readonly VersionFile[], after: readonly VersionFile[]): SkillVersionDiff['files'] {
  return changedPaths(before, after).map((p) => {
    const a = beforeText.get(p), b = afterText.get(p)
    const change = !before.some((f) => f.path === p) ? 'added' as const : !after.some((f) => f.path === p) ? 'removed' as const : 'changed' as const
    if ((change !== 'added' && typeof a !== 'string') || (change !== 'removed' && typeof b !== 'string')) return { path: p, change, diff: null, added: 0, removed: 0, truncated: false }
    const d = lineDiff(a ?? '', b ?? '', 12_000)
    return { path: p, change, diff: d.text, added: d.added, removed: d.removed, truncated: d.truncated }
  })
}

/** PATCH the line of a version (people who may change the skill). */
export function setVersionNote(ctx: AppContext, userId: string, rel: string, n: number, note: string, locale: Locale): SkillVersion {
  const p = person(ctx, userId)
  const s = readableSkill(ctx, p, rel)
  ensureVersion(ctx, s)
  if (!mayChangeSkill(ctx, p, s)) fail('forbidden', st('versionNoWrite', locale))
  const r = rowOf(ctx.db, s.path, n)
  if (!r) return fail('not_found')
  const text = note.replace(/\s+/g, ' ').trim().slice(0, VERSION_NOTE_MAX)
  ctx.db.query("UPDATE skill_versions SET note = ?, note_source = 'person', note_by = ? WHERE id = ?").run(text, userId, r.id)
  audit(ctx.db, { actor: userId, action: 'skills.version_note', target: s.path, detail: { number: n } })
  return toVersion(ctx, rowOf(ctx.db, s.path, n)!, lastOf(ctx.db, s.path)!.number)
}

/** The text of each file at `n` written back as the person (their own save: folder rules, file history, the change
 * notice), files added since moved to the trash, then one new version "Restored vN". */
export function restoreVersion(ctx: AppContext, userId: string, rel: string, n: number, locale: Locale): SkillVersion {
  const p = person(ctx, userId)
  const s = readableSkill(ctx, p, rel)
  ensureVersion(ctx, s)
  if (!mayChangeSkill(ctx, p, s)) fail('forbidden', st('versionNoWrite', locale))
  const r = rowOf(ctx.db, s.path, n)
  if (!r) return fail('not_found')
  const want = parseFiles(r)
  const now = snapshot(ctx, s)
  const at = (inside: string) => (s.dir ? `${s.dir}/${inside}` : s.path)
  // a file that the version had but whose text was not kept stays as it is; the skill's own file must be there
  const main = want.find((f) => f.path === 'SKILL.md' || !s.dir)
  if (!main || (!blobOf(ctx.db, main.sha256) && !now.some((x) => x.path === main.path && x.sha256 === main.sha256))) fail('conflict', st('versionGone', locale))
  // every place it writes or empties checked first: nothing half-done for a rule on one file
  try {
    for (const f of want) if (!now.some((x) => x.path === f.path && x.sha256 === f.sha256) && blobOf(ctx.db, f.sha256)) authorize(ctx.files.fx, ctx.files.rules(), p, at(f.path), 'write', { createDirs: true })
    if (s.dir) for (const f of now) if (!want.some((x) => x.path === f.path) && f.path !== 'SKILL.md') authorize(ctx.files.fx, ctx.files.rules(), p, at(f.path), 'write')
  } catch (e) {
    if (e instanceof Denied) fail('forbidden', st('versionNoWrite', locale))
    if (e instanceof ToolError) fail('conflict', e.message)
    throw e
  }
  let id: string | null = null
  try {
    asOneVersion(ctx.db, () => {
      for (const f of want) {
        if (now.some((x) => x.path === f.path && x.sha256 === f.sha256)) continue
        const b = blobOf(ctx.db, f.sha256)
        if (!b) continue
        ctx.files.humanSave(userId, at(f.path), b, now.find((x) => x.path === f.path)?.sha256 ?? null)
      }
      // files added after that version (never the skill's own file)
      if (s.dir) for (const f of now) if (!want.some((x) => x.path === f.path) && f.path !== 'SKILL.md') ctx.files.deleteFile(userId, at(f.path))
    })
  } catch (e) {
    if (e instanceof Denied) fail('forbidden', st('versionNoWrite', locale))
    if (e instanceof ToolError) fail('conflict', e.message)
    throw e
  } finally {
    // what was written is one version, also when a later file failed
    id = recordVersion(ctx, s, { userId, turnId: null }, { own: true, noteSource: 'restore', restoredFrom: n })
  }
  audit(ctx.db, { actor: userId, action: 'skills.version_restore', target: s.path, detail: { number: n } })
  return versionOut(ctx, s, id)
}
