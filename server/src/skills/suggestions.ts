// "스킬로 제안" → [등록] / [거절] (docs/DECISIONS.md "팀 스킬 관리"). Anyone can turn an answer from their own chat or a
// file in their own folder into a suggested skill. It is stored here on the server, never in skills/, and only two
// kinds of people ever see it: the person who suggested it, and the people who manage its target folder (WRITE on
// it, computed from the folder rules when asked). A manager reviews it (preview, edit name / description / content)
// and registers it (the file is written under skills/ with the manager's own rights: audited, version history, the
// owner and admins are told) or turns it down. The suggester sees the status and hears the result.
// Members contribute (docs/DECISIONS.md "MC"): a member's suggestion may carry one skill folder from their own computer,
// read in the browser (lib/skillScan.ts: a skill with a key never leaves it) and sent with others as one batch
// (contributeSkills). The server checks each folder again with the checks of 내 스킬 가져오기 (share-check.ts: secrets,
// scripts, plugin, size, names, paths on the member's computer, a team skill of the same name) and keeps what passes
// outside the team files (skill_suggestion_files, migration 257). No AI judges it: an owner or admin does, and only
// they see and approve such a suggestion; approving writes skills/<name>/ with its files as them and never moves the
// invite's or the 7-day goal's skill (onboarding/welcome.ts recordShared is not called). One Inbox line per batch;
// at most CONTRIBUTE_LIMITS.batch folders in one send and CONTRIBUTE_LIMITS.open suggestions of a member waiting.
import type { Database } from 'bun:sqlite'
import { STEP_UP_REASON, STEP_UP_TOOL_TEXT, stepUpWouldAllow } from '../chat/step-up'
import {
  CONTRIBUTE_LIMITS, Locale, plainLabel, readSkillTitle, SKILL_CONTENT_MAX, skillTitle,
  type ContributedSkills, type ContributeRefusal, type ContributeSkillsBody, type ShareApp, type ShareCandidate, type SkillEditDraft, type SkillSuggestion, type SkillsOverview,
} from '@mycel/shared/api'
import type { AppContext } from '../context'
import { newId } from '../db'
import { fail } from '../http/errors'
import { audit } from '../admin/audit'
import { teamDefaultLocale } from '../admin/settings'
import { loadPrincipal, RuleSet, atLeast, type Principal } from '../policy/access'
import { authorize } from '../policy/authorize'
import { Denied, ToolError } from '../policy/errors'
import { badSegment } from '../policy/names'
import { notifySkillSuggestion, skillSuggestionHandled } from '../notifications/service'
import { groupOfSkillFolder, groupSkillFolders, isGroupSkillFolder, isSkillFolder, managedSkillFolders, managesSkillFolder, visibleSkillFolders } from './managers'
import { st } from './text'
import { tellSkillsChanged } from './review-live'
import { checkSkill, listSkills, isSkillName, listTeamSkills, writableGroupSkillRoots, type SkillProblem } from '../chat/skills'
import { checkShare, needsScripts, readHeader, writeSkillMd } from './share-check'
import fs from 'node:fs'
import path from 'node:path'
import { SKILLS_DIR } from './guard'
import { buildSkillList, descriptionOrder, usageScores } from '../chat/skill-list'
import { HttpError } from '../http/errors'
import { lineDiff } from './diff'
import { asOneVersion, skillOfFile, currentVersion, mayChangeSkill, skillHome, isText, readableInside, readableSkill, recordVersion, skillAtPath, skillNameOf, snapshot, versionOut, type SkillRef } from './versions'
import { severalAuthors } from '../chat/shared'
import { neutralizeTags, teamRuleFiles } from '../chat/prompt'
import { isManager } from '../policy/access'

interface Row {
  id: string; suggester_id: string; target_folder: string; name: string; description: string; content: string
  source_kind: 'message' | 'file'; source_ref: string | null; status: SkillSuggestion['status']; reviewer_id: string | null
  review_note: string | null; result_path: string | null; created_at: string; reviewed_at: string | null
  /** 'folder': a skill folder from the suggester's computer (source_kind stays 'file': its CHECK; migration 257); 'edit':
   * an edit to an existing skill (migration 472) */
  source_detail: string | null; batch_id: string | null; folder_info: string | null
  /** an edit: the skill it changes, and the version it was written on */
  edit_of?: string | null; base_version?: number | null
}
/** what an INSERT writes (the edit's own columns are set apart) */
const COLS = 'id, suggester_id, target_folder, name, description, content, source_kind, source_ref, status, reviewer_id, review_note, result_path, created_at, reviewed_at, source_detail, batch_id, folder_info'
/** what a read gets */
const ROW_COLS = `${COLS}, edit_of, base_version`
const segsOf = (p: string) => (p === '' ? [] : p.split('/'))

/** What the review shows of a skill folder (folder_info): never a file's content. */
type FolderInfo = NonNullable<SkillSuggestion['folder']>
const isFolder = (r: Pick<Row, 'source_detail'>) => r.source_detail === 'folder'
const isEdit = (r: Pick<Row, 'source_detail'>) => r.source_detail === 'edit'
function folderOf(r: Row): FolderInfo | null {
  if (!isFolder(r)) return null
  try { return JSON.parse(r.folder_info ?? 'null') as FolderInfo | null } catch { return null }
}
/** an owner or admin who may manage now (auth/manage-context.ts): reviewing the team's skill suggestions is management */
const staff = (p: Principal) => isManager(p)
/** May register or turn it down: a manager of its target folder; a skill folder from a member's computer only an owner
 * or admin (docs/DECISIONS.md "MC": what a member's own folder holds is untrusted until one of them read it). */
function reviews(ctx: AppContext, p: Principal, r: Row, rules: RuleSet): boolean {
  // an edit: who approves changes to that skill (versions.ts approvesSkill), never a group member by their folder write
  if (isEdit(r)) { const s = r.edit_of ? skillAtPath(ctx, r.edit_of) : null; return s ? mayChangeSkill(ctx, p, s) : staff(p) }
  return managesSkillFolder(ctx, p, r.target_folder, rules) && (!isFolder(r) || staff(p))
}
/** A skill folder's name: lowercase words in any language joined by hyphens, at most 64 (shared isSkillName, as
 * chat/skills.ts checkSkill wants it). */
const VALID_NAME = (n: string) => isSkillName(n)
/** The suggester's suggestions that still wait (every kind counts towards CONTRIBUTE_LIMITS.open). */
const openOf = (db: Database, userId: string) => (db.query("SELECT COUNT(*) AS n FROM skill_suggestions WHERE suggester_id = ? AND status = 'pending'").get(userId) as { n: number }).n
function openLimit(ctx: AppContext, userId: string, adding: number, locale: Locale): void {
  const open = openOf(ctx.db, userId)
  if (open + adding <= CONTRIBUTE_LIMITS.open) return
  fail('conflict', st('openLimit', locale, { n: String(CONTRIBUTE_LIMITS.open), left: String(Math.max(0, CONTRIBUTE_LIMITS.open - open)) }), { params: { reason: 'open_limit', open, limit: CONTRIBUTE_LIMITS.open } })
}

function person(ctx: AppContext, id: string): Principal {
  const p = loadPrincipal(ctx.db, id)
  if (!p) fail('forbidden')
  return p!
}
const nameOf = (db: Database, id: string | null) => (id ? { id, name: (db.query('SELECT name FROM users WHERE id = ?').get(id) as { name: string } | null)?.name ?? id } : null)

function toSuggestion(ctx: AppContext, r: Row, viewer: Principal, rules: RuleSet): SkillSuggestion {
  return {
    id: r.id, status: r.status, targetFolder: r.target_folder, name: r.name, description: r.description, content: r.content,
    source: isFolder(r) ? { kind: 'folder', path: null } : isEdit(r) ? { kind: 'edit', path: r.edit_of ?? null } : { kind: r.source_kind, path: r.source_kind === 'file' ? r.source_ref : null },
    suggester: nameOf(ctx.db, r.suggester_id)!, reviewer: nameOf(ctx.db, r.reviewer_id), reviewNote: r.review_note, resultPath: r.result_path,
    createdAt: r.created_at, reviewedAt: r.reviewed_at, canReview: reviews(ctx, viewer, r, rules),
    ...(isFolder(r) ? { folder: folderOf(r), batchId: r.batch_id } : {}),
    // a group's skills folder: the group by its name now
    ...((() => { const g = groupOfSkillFolder(ctx, r.target_folder); return g ? { targetGroup: g } : {} })()),
    ...(isEdit(r) ? (() => {
      const edit = editView(ctx, r, viewer)
      // a viewer who may no longer read the skill gets none of its text
      return { edit, ...(edit.currentVersion === null && !edit.gone && r.status === 'pending' ? { content: '' } : {}) }
    })() : {}),
  }
}

/** Who may see one suggestion: its suggester and the people who may review it (reviews). */
function visible(ctx: AppContext, r: Row, viewer: Principal, rules: RuleSet): boolean {
  return r.suggester_id === viewer.id || reviews(ctx, viewer, r, rules)
}

function getRow(db: Database, id: string): Row | null {
  return db.query(`SELECT ${ROW_COLS} FROM skill_suggestions WHERE id = ?`).get(id) as Row | null
}

/** The active owners and admins, with their language: who reviews a member's skill folders. */
function staffOf(ctx: AppContext): { id: string; locale: Locale }[] {
  const def = teamDefaultLocale(ctx.db)
  return (ctx.db.query("SELECT id, locale FROM users WHERE role IN ('owner', 'admin') AND status = 'active' AND deleted_at IS NULL ORDER BY created_at").all() as { id: string; locale: string }[])
    .map((u) => ({ id: u.id, locale: Locale.safeParse(u.locale).success ? (u.locale as Locale) : def }))
}

/** Active people who manage `folder` (owner and admins included for a team folder; a group's folder: its members who
 * may write it), with their language. */
function managersOf(ctx: AppContext, folder: string): { id: string; locale: Locale }[] {
  const rules = RuleSet.load(ctx.db)
  const def = teamDefaultLocale(ctx.db)
  const users = ctx.db.query("SELECT id, locale FROM users WHERE status = 'active' AND deleted_at IS NULL").all() as { id: string; locale: string }[]
  const out: { id: string; locale: Locale }[] = []
  for (const u of users) {
    const p = loadPrincipal(ctx.db, u.id)
    if (p && managesSkillFolder(ctx, p, folder, rules)) out.push({ id: u.id, locale: Locale.safeParse(u.locale).success ? (u.locale as Locale) : def })
  }
  return out
}
function localeOf(ctx: AppContext, id: string): Locale {
  const v = Locale.safeParse((ctx.db.query('SELECT locale FROM users WHERE id = ?').get(id) as { locale: string } | null)?.locale)
  return v.success ? v.data : teamDefaultLocale(ctx.db)
}
/** The live banner, and an inbox entry for later (R2-SKILL-12): a person who is offline now sees it on return. */
function notify(ctx: AppContext, userId: string, code: 'skill_suggested' | 'skill_suggestion_reviewed', message: string, link: string, suggestionId: string) {
  try { ctx.services.realtime.publish(userId, { type: 'notice', data: { level: 'info', code, message, link } }) } catch (err) { ctx.log.warn('skill notice failed', { err }) }
  notifySkillSuggestion(ctx, userId, code === 'skill_suggested' ? 'skill.suggested' : 'skill.reviewed', suggestionId)
}

/** A suggestion left the review list (registered or turned down by `by`): the people who could review it (reviews)
 * read their count and lists again (review-live.ts; quiet). `r` is the row as it waited: its folder then decides who
 * counted it. `by` too, for their other windows; not the suggester, whose result notice already does it. */
function tellReviewers(ctx: AppContext, r: Row, by: string): void {
  // its "suggested" notices are read now, for every reviewer (QA TC-9543)
  skillSuggestionHandled(ctx, r.id)
  // the review is done: telling the others never fails it
  try {
    const rules = RuleSet.load(ctx.db)
    const ids = (ctx.db.query("SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL").all() as { id: string }[]).map((u) => u.id)
    tellSkillsChanged(ctx, ids.filter((id) => {
      if (id === r.suggester_id && id !== by) return false
      const p = loadPrincipal(ctx.db, id)
      return !!p && reviews(ctx, p, r, rules)
    }))
  } catch (err) { ctx.log.warn('skills changed notice failed', { err: err instanceof Error ? err.message : String(err) }) }
}

/** A skills folder in words for a notice, never a path: "Team skills" (› its folders), or a group's skills by the
 * group's name ("Design skills"), as the row on Team skills says it (web pages/Skills.tsx skillPlaceWords). */
export function placeWords(ctx: AppContext, folder: string, locale: Locale): string {
  const segs = segsOf(folder)
  const group = groupOfSkillFolder(ctx, folder)
  const [head, rest] = isGroupSkillFolder(folder) ? [st('placeGroup', locale, { group: group?.name ?? segs[1]! }), segs.slice(3)] : [st('placeTeam', locale), segs.slice(1)]
  return [head, ...rest].join(' › ')
}

/** The actual on-disk spelling of a skills folder the person can see, or a validation error (same for hidden and
 * missing). A group's skills folder only for a member of that group; its root may not be on disk yet (the first skill
 * saved there makes it). */
function targetFolder(ctx: AppContext, p: Principal, typed: string, locale: Locale): string {
  try {
    const r = authorize(ctx.files.fx, ctx.files.rules(), p, typed, 'read', { mustExist: false })
    const mine = isGroupSkillFolder(r.rel) && groupSkillFolders(ctx, p).some((g) => r.rel === g.root || r.rel.startsWith(g.root + '/'))
    if (r.exists && r.st!.isDirectory() && (isSkillFolder(r.rel) || mine)) return r.rel
    if (!r.exists && mine && groupSkillFolders(ctx, p).some((g) => g.root === r.rel)) return r.rel
  } catch (e) { if (!(e instanceof Denied || e instanceof ToolError)) throw e }
  return fail('validation', st('folderNotSkills', locale), { fields: { 'body.targetFolder': 'not a skills folder you can see' } })
}

export function skillsOverview(ctx: AppContext, userId: string): SkillsOverview {
  const p = person(ctx, userId)
  const rules = RuleSet.load(ctx.db)
  const managed = managedSkillFolders(ctx, p, rules)
  const suggest = visibleSkillFolders(ctx, p, rules)
  const pending = ctx.db.query(`SELECT ${ROW_COLS} FROM skill_suggestions WHERE status = 'pending'`).all() as Row[]
  // what the AI's list holds of this person's skills (no chat: the order by usage now)
  const skills = listSkills(ctx.files, p)
  const list = buildSkillList(skills, { order: descriptionOrder(skills, usageScores(ctx.db, userId, skills.map((s) => s.path))), tag: neutralizeTags })
  const teamRules = teamRuleFiles(ctx.files, p)
  // open share proposals others made to a group whose skills folder this person may write (docs/DECISIONS.md "Group
  // skills"): what they may apply, beside the suggestions
  const writable = writableGroupSkillRoots(ctx.files, p).map((g) => g.id)
  let sharesToReview = 0
  if (writable.length) {
    try {
      sharesToReview = (ctx.db.query(`SELECT COUNT(*) AS n FROM skill_shares WHERE target_group_id IN (${writable.map(() => '?').join(',')}) AND created_by <> ? AND status IN ('checking','ready') AND expires_at > ?`)
        .get(...writable, userId, new Date().toISOString()) as { n: number }).n
    } catch { sharesToReview = 0 }
  }
  return {
    managedFolders: managed,
    suggestFolders: suggest,
    suggestGroups: Object.fromEntries(suggest.flatMap((f) => { const g = groupOfSkillFolder(ctx, f); return g ? [[f, g]] : [] })),
    pendingReview: pending.filter((r) => reviews(ctx, p, r, rules)).length,
    myPending: pending.filter((r) => r.suggester_id === userId).length,
    sharesToReview,
    aiList: { skills: list.total, described: list.described, nameOnly: list.nameOnly, unlisted: list.unlisted, cut: list.cut, rules: teamRules.total, rulesFollowed: teamRules.followed },
  }
}

export function createSuggestion(ctx: AppContext, userId: string, b: { source: { kind: 'message'; chatId: string; messageId: string } | { kind: 'file'; path: string }; targetFolder: string; name: string; description: string; content: string }, locale: Locale): SkillSuggestion {
  const p = person(ctx, userId)
  openLimit(ctx, userId, 1, locale)
  let ref: string
  if (b.source.kind === 'message') {
    // an answer in one of the caller's own chats (not deleted): nobody suggests from someone else's conversation, nor
    // from a shared project chat (several people wrote it; docs/DECISIONS.md "Shared project chats"), also once it stopped
    // being shared (a deleted project's, the rollback guard: chat/shared.ts severalAuthors)
    const m = ctx.db.query('SELECT m.id FROM messages m JOIN chats c ON c.id = m.chat_id WHERE m.id = ? AND c.id = ? AND c.user_id = ? AND c.deleted_at IS NULL AND c.shared_at IS NULL AND c.people_shared_at IS NULL')
      .get(b.source.messageId, b.source.chatId, userId) as { id: string } | null
    if (m && severalAuthors(ctx.db, b.source.chatId)) fail('not_found', st('sourceNotYours', locale, { me: userId }))
    if (!m) fail('not_found', st('sourceNotYours', locale, { me: userId }))
    ref = b.source.messageId
  } else {
    // a file in the caller's own folder that they can read (same answer for missing and hidden)
    let rel: string | null = null
    try {
      const r = authorize(ctx.files.fx, ctx.files.rules(), p, b.source.path, 'read')
      if (!r.st!.isDirectory() && r.segs[0] === 'users' && r.segs[1] === userId) rel = r.rel
    } catch (e) { if (!(e instanceof Denied || e instanceof ToolError)) throw e }
    if (!rel) fail('not_found', st('sourceNotYours', locale, { me: userId }))
    ref = rel!
  }
  const target = targetFolder(ctx, p, b.targetFolder, locale)
  const row: Row = {
    id: newId(), suggester_id: userId, target_folder: target, name: b.name.trim(), description: b.description.replace(/\s+/g, ' ').trim(), content: b.content,
    source_kind: b.source.kind, source_ref: ref, status: 'pending', reviewer_id: null, review_note: null, result_path: null, created_at: new Date().toISOString(), reviewed_at: null,
    source_detail: null, batch_id: null, folder_info: null,
  }
  ctx.db.query(`INSERT INTO skill_suggestions (${COLS}) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,NULL,NULL,NULL)`).run(row.id, row.suggester_id, row.target_folder, row.name, row.description, row.content,
    row.source_kind, row.source_ref, row.status, null, null, null, row.created_at, null)
  audit(ctx.db, { actor: userId, action: 'skills.suggest', target: target, detail: { suggestionId: row.id, name: row.name, source: row.source_kind } })
  for (const m of managersOf(ctx, target)) {
    // a suggester who reviews this folder counts their own: their other windows follow, quietly
    if (m.id === userId) { tellSkillsChanged(ctx, [userId]); continue }
    notify(ctx, m.id, 'skill_suggested', st('suggested', m.locale, { who: p.name, name: row.name, folder: placeWords(ctx, target, m.locale) }), `/skills?review=${row.id}`, row.id)
  }
  return toSuggestion(ctx, row, p, RuleSet.load(ctx.db))
}

export function listSuggestions(ctx: AppContext, userId: string, q: { scope: 'mine' | 'review'; status?: SkillSuggestion['status']; cursor?: string; limit?: number }) {
  const p = person(ctx, userId)
  const rules = RuleSet.load(ctx.db)
  const limit = Math.min(Math.max(q.limit ?? 50, 1), 200)
  const where: string[] = []
  const args: string[] = []
  if (q.scope === 'mine') { where.push('suggester_id = ?'); args.push(userId) }
  if (q.status) { where.push('status = ?'); args.push(q.status) }
  if (q.cursor) {
    const [at, id] = q.cursor.split('|')
    if (!at || !id) fail('validation', undefined, { fields: { 'query.cursor': 'invalid cursor' } })
    where.push('(created_at < ? OR (created_at = ? AND id < ?))'); args.push(at!, at!, id!)
  }
  // review: only what the caller manages (filtered here, so nothing of anyone else's folder leaves the server)
  const rows = (ctx.db.query(`SELECT ${ROW_COLS} FROM skill_suggestions ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY (status = 'pending') DESC, created_at DESC, id DESC`).all(...args) as Row[])
    .filter((r) => (q.scope === 'mine' ? r.suggester_id === userId : reviews(ctx, p, r, rules)))
  const page = rows.slice(0, limit)
  const last = page[page.length - 1]
  return { items: page.map((r) => toSuggestion(ctx, r, p, rules)), nextCursor: rows.length > limit && last ? `${last.created_at}|${last.id}` : null }
}

export function getSuggestion(ctx: AppContext, userId: string, id: string): SkillSuggestion {
  const p = person(ctx, userId)
  const rules = RuleSet.load(ctx.db)
  const r = getRow(ctx.db, id)
  if (!r || !visible(ctx, r, p, rules)) return fail('not_found')
  const out = toSuggestion(ctx, r, p, rules)
  // a skill folder's reviewer reads every file that would go with it, not only SKILL.md (what the team's AI will read)
  if (out.folder && out.canReview && r.status === 'pending') {
    const kept = new Map((ctx.db.query('SELECT path, data FROM skill_suggestion_files WHERE suggestion_id = ?').all(r.id) as { path: string; data: Uint8Array }[]).map((f) => [f.path, f.data]))
    out.folder = { ...out.folder, files: out.folder.files.map((f) => {
      const d = f.path === 'SKILL.md' ? null : kept.get(f.path)
      return d && !IMAGE_FILE.test(f.path) ? { ...f, text: Buffer.from(d).toString('utf8') } : f
    }) }
  }
  return out
}
const IMAGE_FILE = /\.(?:png|jpe?g|gif|webp)$/i
/** A file of a member's folder that would make the team's AI (or a browser opening it) run something: a command or a
 * code fence of a shell or a language (share-check.ts needsScripts, now on every text file, not only SKILL.md), or
 * active content in a page or an image (a script tag, an event handler, a javascript: address). The owner's import
 * checks SKILL.md only; a member's folder is read by someone else first, so every file is checked. */
function runsSomething(rel: string, text: string): boolean {
  if (needsScripts(text, [])) return true
  return /\.(?:html?|svg|xml)$/i.test(rel) && /<script\b|\bjavascript:|\son[a-z]+\s*=|<iframe\b|<object\b|<embed\b/i.test(text)
}

/** The row a reviewer acts on: 404 when the caller cannot see it at all, 403 for the suggester who does not manage it. */
function forReview(ctx: AppContext, p: Principal, id: string, locale: Locale): Row {
  const rules = RuleSet.load(ctx.db)
  const r = getRow(ctx.db, id)
  if (!r || !visible(ctx, r, p, rules)) return fail('not_found')
  if (!reviews(ctx, p, r, rules)) fail('forbidden', st('notManager', locale))
  if (r.status !== 'pending') fail('conflict', st('alreadyReviewed', locale))
  return r
}

/** "주간 보고서" -> "주간-보고서" (a file name the team folder accepts). */
export function skillFileName(name: string): string {
  const s = name.normalize('NFC').replace(/[<>:"|?*\\/\u0000-\u001f]/g, ' ').replace(/\s+/g, '-').replace(/^[-.]+|[-.]+$/g, '').slice(0, 80)
  return s || 'skill'
}

/** The skill file: the header the server reads (skills.ts checkSkill), then the steps. Each header value is written
 * as a YAML double-quoted string (JSON string syntax), so a quote, bracket, colon or "#" in a value never breaks the
 * header. Both the legacy reader and the YAML reader decode it to the typed text. */
export function skillFileText(name: string, description: string, content: string): string {
  // Each character that splits a line for the header reader (CR, LF, VT, FF, U+0085, U+2028, U+2029) becomes a
  // space. JSON.stringify writes U+2028 and U+2029 raw, and the reader regex does not match a line that has them.
  const one = (s: string) => JSON.stringify(s.replace(/[\r\n\v\f\u0085\u2028\u2029]+/g, ' ').trim())
  return `---\nname: ${one(name)}\ndescription: ${one(description)}\n---\n${content.replace(/^\s*\n/, '')}${content.endsWith('\n') ? '' : '\n'}`
}

/** The text to save at `rel` for a registered suggestion, or the reason it would not load there. The server never
 * saves a skill file that its own reader rejects (for example a SKILL.md whose name is not its folder name). */
export function registeredSkillText(rel: string, name: string, description: string, content: string):
  { ok: true; text: string } | { ok: false; problem: SkillProblem; field: string } {
  const text = skillFileText(name, description, content)
  const r = checkSkill(text, rel)
  if (r.ok) return { ok: true, text }
  const field = r.problem === 'name' || r.problem === 'name_folder' ? 'body.name'
    : r.problem === 'description' ? 'body.description'
    : r.problem === 'location' ? 'body.fileName' : 'body.content'
  return { ok: false, problem: r.problem, field }
}

export function approveSuggestion(ctx: AppContext, userId: string, id: string, b: { targetFolder: string; name: string; description: string; content: string; fileName?: string }, locale: Locale): SkillSuggestion {
  const p = person(ctx, userId)
  const r = forReview(ctx, p, id, locale)
  if (isFolder(r)) return approveFolder(ctx, p, r, b, locale)
  if (isEdit(r)) return approveEdit(ctx, p, r, locale)
  // a suggestion without a folder keeps its limits (the body's are a skill folder's)
  if (b.name.trim().length > 60) fail('validation', undefined, { fields: { 'body.name': 'at most 60 characters' } })
  if (b.description.length > 300) fail('validation', undefined, { fields: { 'body.description': 'at most 300 characters' } })
  if (b.content.length > SKILL_CONTENT_MAX) fail('validation', undefined, { fields: { 'body.content': `at most ${SKILL_CONTENT_MAX} characters` } })
  const target = targetFolder(ctx, p, b.targetFolder, locale)
  if (!managesSkillFolder(ctx, p, target)) fail('forbidden', st('notManager', locale))
  const file = `${skillFileName(b.fileName?.replace(/\.md$/i, '') ?? b.name)}.md`
  if (badSegment(file)) fail('validation', undefined, { fields: { 'body.fileName': badSegment(file)! } })
  const rel = `${target}/${file}`
  let exists = false
  try { exists = authorize(ctx.files.fx, ctx.files.rules(), p, rel, 'write', { createDirs: true }).exists } catch (e) {
    if (e instanceof Denied || e instanceof ToolError) fail('forbidden', st('notManager', locale))
    throw e
  }
  if (exists) fail('conflict', st('fileExists', locale, { path: rel }))
  const written = registeredSkillText(rel, b.name, b.description, b.content)
  if (!written.ok) return fail('validation', st('notLoadable', locale, { problem: written.problem }), { fields: { [written.field]: written.problem } })
  // the manager's own save (folder rules decide; version history, audit and the owner / admin notice follow from it)
  let saved: string
  try {
    ctx.files.humanSave(userId, rel, Buffer.from(written.text, 'utf8'), null)
    saved = authorize(ctx.files.fx, ctx.files.rules(), p, rel, 'read').rel
  } catch (e) {
    if (e instanceof Denied) fail('forbidden', st('notManager', locale))
    if (e instanceof ToolError) fail('conflict', e.message)
    throw e
  }
  const now = new Date().toISOString()
  const done = ctx.db.query(`UPDATE skill_suggestions SET status = 'approved', reviewer_id = ?, reviewed_at = ?, result_path = ?, target_folder = ?, name = ?, description = ?, content = ?
    WHERE id = ? AND status = 'pending'`).run(userId, now, saved!, target, b.name.trim(), b.description.replace(/\s+/g, ' ').trim(), b.content, r.id)
  if (!done.changes) fail('conflict', st('alreadyReviewed', locale))
  audit(ctx.db, { actor: userId, action: 'skills.suggestion_approved', target: saved!, detail: { suggestionId: r.id, suggester: r.suggester_id } })
  if (r.suggester_id !== userId) notify(ctx, r.suggester_id, 'skill_suggestion_reviewed', st('approved', localeOf(ctx, r.suggester_id), { name: b.name.trim(), path: saved! }), `/skills?mine=${r.id}`, r.id)
  tellReviewers(ctx, r, userId)
  return toSuggestion(ctx, getRow(ctx.db, r.id)!, p, RuleSet.load(ctx.db))
}

export function rejectSuggestion(ctx: AppContext, userId: string, id: string, note: string | undefined, locale: Locale): SkillSuggestion {
  const p = person(ctx, userId)
  const r = forReview(ctx, p, id, locale)
  const now = new Date().toISOString()
  const done = ctx.db.query("UPDATE skill_suggestions SET status = 'rejected', reviewer_id = ?, reviewed_at = ?, review_note = ? WHERE id = ? AND status = 'pending'").run(userId, now, note?.trim() || null, r.id)
  if (!done.changes) fail('conflict', st('alreadyReviewed', locale))
  // a skill folder's files go: turned down, it never reaches the team
  ctx.db.query('DELETE FROM skill_suggestion_files WHERE suggestion_id = ?').run(r.id)
  audit(ctx.db, { actor: userId, action: 'skills.suggestion_rejected', target: r.target_folder, detail: { suggestionId: r.id, suggester: r.suggester_id, ...(isFolder(r) ? { kind: 'folder' } : isEdit(r) ? { kind: 'edit', skill: r.edit_of } : {}) } })
  if (r.suggester_id !== userId) {
    const L = localeOf(ctx, r.suggester_id)
    notify(ctx, r.suggester_id, 'skill_suggestion_reviewed', st(isEdit(r) ? 'editRejected' : 'rejected', L, { name: r.name, note: note?.trim() ? ` (${note.trim()})` : '' }), `/skills?mine=${r.id}`, r.id)
  }
  tellReviewers(ctx, r, userId)
  return toSuggestion(ctx, getRow(ctx.db, r.id)!, p, RuleSet.load(ctx.db))
}

// ---------------------------------------------------------------- members contribute (docs/DECISIONS.md "MC")

/** The body limit of POST /api/skills/suggestions/batch: CONTRIBUTE_LIMITS.batch skill folders of up to a skill's
 * size each, images as base64. */
export const CONTRIBUTE_BODY_MAX = 16 * 1024 * 1024
/** The body limit of an edit (POST /api/skills/edit/save and …/suggest): SKILL_EDIT_LIMITS.files text files. */
export const SKILL_EDIT_BODY_MAX = 10 * 1024 * 1024

/**
 * A member's skill folders, as one batch: each checked again (share-check.ts checkShare, the checks of 내 스킬
 * 가져오기), each that passes one suggestion with its files kept outside the team files; refused with its reason:
 * a key or a key file, scripts the skill needs, a plugin's skill, too big, not a skill, or a folder of that name of
 * theirs still waiting. Members only (owners and admins bring theirs with 내 스킬 가져오기). At most
 * CONTRIBUTE_LIMITS.batch folders (the body) and CONTRIBUTE_LIMITS.open of their suggestions waiting (409, nothing
 * stored). The owners and admins get one Inbox line and one live notice for the batch.
 */
export function contributeSkills(ctx: AppContext, userId: string, body: ContributeSkillsBody, locale: Locale): ContributedSkills {
  const p = person(ctx, userId)
  if (p.role !== 'member') fail('forbidden', st('contributeMembers', locale))
  const team = listTeamSkills(ctx.files, p).map((s) => ({ name: s.name, path: s.path, title: skillTitle(s) }))
  const checked = checkShare({ source: 'browser', skills: body.skills }, team)
  const app: ShareApp = body.app ?? 'claude'
  const waiting = new Set((ctx.db.query("SELECT name FROM skill_suggestions WHERE suggester_id = ? AND status = 'pending' AND source_detail = 'folder'").all(userId) as { name: string }[]).map((x) => x.name))
  const refused: ContributeRefusal[] = []
  const kept: ShareCandidate[] = []
  for (const c of checked.candidates) {
    if (c.group === 'excluded') refused.push({ name: c.name, reason: c.reason as ContributeRefusal['reason'], detail: c.detail })
    else if (waiting.has(c.name)) refused.push({ name: c.name, reason: 'pending', detail: null })
    else if ((checked.files.get(c.name) ?? []).some((f) => f.path !== 'SKILL.md' && !IMAGE_FILE.test(f.path) && runsSomething(f.path, f.data.toString('utf8')))) {
      // nothing of it is stored
      checked.files.delete(c.name)
      refused.push({ name: c.name, reason: 'scripts', detail: null })
    } else kept.push(c)
  }
  if (!kept.length) {
    audit(ctx.db, { actor: userId, action: 'skills.contribute', target: SKILLS_DIR, detail: { batchId: null, app, kept: 0, refused: refused.length } })
    return { batchId: null, items: [], refused }
  }
  openLimit(ctx, userId, kept.length, locale)
  const batchId = newId()
  const now = new Date().toISOString()
  const rows: Row[] = []
  ctx.db.transaction(() => {
    for (const c of kept) {
      const files = checked.files.get(c.name) ?? []
      const header = files[0] ? readHeader(files[0].data.toString('utf8')) : null
      const info: FolderInfo = {
        app, title: readSkillTitle(header?.metadata.find(([k]) => k === 'title')?.[1]), files: c.files, scriptsDropped: c.scriptsDropped,
        personalPath: c.personalPath, sameName: c.sameName,
      }
      const row: Row = {
        id: newId(), suggester_id: userId, target_folder: SKILLS_DIR, name: c.name, description: c.description, content: header?.body ?? '',
        source_kind: 'file', source_ref: null, status: 'pending', reviewer_id: null, review_note: null, result_path: null, created_at: now, reviewed_at: null,
        source_detail: 'folder', batch_id: batchId, folder_info: JSON.stringify(info),
      }
      ctx.db.query(`INSERT INTO skill_suggestions (${COLS}) VALUES (?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?,NULL,?,?,?)`).run(row.id, row.suggester_id, row.target_folder, row.name,
        row.description, row.content, row.source_kind, null, row.status, row.created_at, row.source_detail, row.batch_id, row.folder_info)
      for (const f of files) ctx.db.query('INSERT INTO skill_suggestion_files (suggestion_id, path, data) VALUES (?, ?, ?)').run(row.id, f.path, f.data)
      rows.push(row)
    }
  })()
  audit(ctx.db, { actor: userId, action: 'skills.contribute', target: SKILLS_DIR, detail: { batchId, app, kept: rows.length, refused: refused.length, names: rows.map((x) => x.name) } })
  for (const m of staffOf(ctx)) {
    if (m.id === userId) { tellSkillsChanged(ctx, [userId]); continue }
    notify(ctx, m.id, 'skill_suggested', st('contributed', m.locale, { who: p.name, n: String(rows.length) }), `/skills?batch=${batchId}`, batchId)
  }
  const rules = RuleSet.load(ctx.db)
  return { batchId, items: rows.map((r) => toSuggestion(ctx, r, p, rules)), refused }
}

/** For the Inbox line of a batch (notifications/service.ts): who sent it, while their account is there, and how many
 * skills it held; null when `id` is not a batch (a suggestion sent alone). */
export function contributionOf(db: Database, id: string): { name: string | null; n: number } | null {
  const r = db.query(`SELECT s.suggester_id AS id, COUNT(*) AS n, MAX(CASE WHEN u.deleted_at IS NULL THEN u.name END) AS name
    FROM skill_suggestions s LEFT JOIN users u ON u.id = s.suggester_id WHERE s.batch_id = ? GROUP BY s.suggester_id`).get(id) as { id: string; n: number; name: string | null } | null
  return r && r.n > 0 ? { name: r.name?.trim() || null, n: r.n } : null
}

/** Register a skill folder: skills/<name>/ (or under the folder picked) with its files, SKILL.md last, as the owner or
 * admin who approves (their own save: folder rules, versions, the skills/ change log); anything written is moved back
 * to the trash when a later file fails. The reviewer may change the name (a valid folder name), the description and
 * the SKILL.md body; the rest of its header stays as the server kept it. */
function approveFolder(ctx: AppContext, p: Principal, r: Row, b: { targetFolder: string; name: string; description: string; content: string }, locale: Locale): SkillSuggestion {
  if (!staff(p)) fail('forbidden', st('notManager', locale))
  const target = targetFolder(ctx, p, b.targetFolder, locale)
  if (!managesSkillFolder(ctx, p, target)) fail('forbidden', st('notManager', locale))
  const name = b.name.trim().normalize('NFC')
  if (!VALID_NAME(name)) fail('validation', st('folderName', locale), { fields: { 'body.name': 'lowercase letters (any language), digits and hyphens, at most 64' } })
  // a skill goes into a folder of skills, never inside another skill's folder
  const segs = target.split('/')
  for (let i = 2; i <= segs.length; i++) {
    let inSkill = false
    try { inSkill = authorize(ctx.files.fx, ctx.files.rules(), p, `${segs.slice(0, i).join('/')}/SKILL.md`, 'read', { mustExist: false }).exists } catch { inSkill = false }
    if (inSkill) fail('validation', st('folderNotSkills', locale), { fields: { 'body.targetFolder': 'inside a skill folder' } })
  }
  const files = ctx.db.query('SELECT path, data FROM skill_suggestion_files WHERE suggestion_id = ? ORDER BY path').all(r.id) as { path: string; data: Uint8Array }[]
  const manifest = files.find((f) => f.path === 'SKILL.md')
  const header = manifest ? readHeader(Buffer.from(manifest.data).toString('utf8')) : null
  if (!header) return fail('conflict', st('folderGone', locale))
  const folder = `${target}/${name}`
  const rel = `${folder}/SKILL.md`
  const text = writeSkillMd({ ...header, body: b.content }, { name, description: b.description.replace(/\s+/g, ' ').trim() })
  const check = checkSkill(text, rel)
  if (!check.ok) {
    const field = check.problem === 'name' || check.problem === 'name_folder' ? 'body.name' : check.problem === 'description' ? 'body.description' : 'body.content'
    return fail('validation', st('notLoadable', locale, { problem: check.problem }), { fields: { [field]: check.problem } })
  }
  let there: { exists: boolean; segs: string[] } | null = null
  try { const a = authorize(ctx.files.fx, ctx.files.rules(), p, folder, 'read', { mustExist: false }); there = { exists: a.exists, segs: a.segs } } catch (e) {
    if (e instanceof Denied) fail('forbidden', st('notManager', locale))
    // a name the team folder does not take (CON, NUL …): the name is the problem, not a folder that is there
    if (e instanceof ToolError) fail('validation', st('folderName', locale), { fields: { 'body.name': e.message } })
    throw e
  }
  if (there!.exists) fail('conflict', st('fileExists', locale, { path: `${folder}/` }))
  const written: string[] = []
  let at = folder
  try {
    for (const f of [...files.filter((x) => x !== manifest), { path: 'SKILL.md', data: Buffer.from(text, 'utf8') }]) {
      at = `${folder}/${f.path}`
      // no "last seen" hash: a file that appeared meanwhile is refused, never replaced
      ctx.files.humanSave(p.id, at, Buffer.from(f.data), null)
      written.push(at)
    }
  } catch (e) {
    // back as before: the files written go to the trash, and the folders this approval made (empty now) go, so a
    // retry does not find a half folder that is "already there"
    for (const w of written.reverse()) { try { ctx.files.deleteFile(p.id, w) } catch { /* best effort */ } }
    removeEmptyDirs(path.join(ctx.files.fx.root, ...there!.segs))
    if (e instanceof Denied) fail('forbidden', st('notManager', locale))
    if (e instanceof ToolError) fail('conflict', st('folderNotSaved', locale, { path: at }))
    throw e
  }
  let saved = rel
  try { saved = authorize(ctx.files.fx, ctx.files.rules(), p, rel, 'read').rel } catch { /* written above */ }
  const now = new Date().toISOString()
  const done = ctx.db.query(`UPDATE skill_suggestions SET status = 'approved', reviewer_id = ?, reviewed_at = ?, result_path = ?, target_folder = ?, name = ?, description = ?, content = ?
    WHERE id = ? AND status = 'pending'`).run(p.id, now, saved, target, name, b.description.replace(/\s+/g, ' ').trim(), b.content, r.id)
  if (!done.changes) fail('conflict', st('alreadyReviewed', locale))
  // its files are team files now: the copy kept for the review goes
  ctx.db.query('DELETE FROM skill_suggestion_files WHERE suggestion_id = ?').run(r.id)
  audit(ctx.db, { actor: p.id, action: 'skills.suggestion_approved', target: saved, detail: { suggestionId: r.id, suggester: r.suggester_id, kind: 'folder', files: written.length } })
  if (r.suggester_id !== p.id) {
    const title = folderOf(r)?.title
    notify(ctx, r.suggester_id, 'skill_suggestion_reviewed', st('approved', localeOf(ctx, r.suggester_id), { name: title || name, path: saved }), `/skills?mine=${r.id}`, r.id)
  }
  tellReviewers(ctx, r, p.id)
  return toSuggestion(ctx, getRow(ctx.db, r.id)!, p, RuleSet.load(ctx.db))
}

/** Remove `dir` and the folders under it while they hold nothing (deepest first); anything with a file stays. */
function removeEmptyDirs(dir: string): void {
  let entries: fs.Dirent[]
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return }
  for (const e of entries) if (e.isDirectory() && !e.isSymbolicLink()) removeEmptyDirs(path.join(dir, e.name))
  try { fs.rmdirSync(dir) } catch { /* not empty, or gone */ }
}

// ---------------------------------------------------------------- edit suggestions (docs/decisions/20261130-team-skill-edit-suggestions.md)

/** The folder that holds a skill (its SKILL.md folder's parent, or the one file's folder): its managers review edits. */
export { skillHome }
/** Someone reviews edits to it: a team or group skills folder (a project's skills change only by who writes them). */
const suggestable = (s: SkillRef) => { const home = skillHome(s); return isSkillFolder(home) || isGroupSkillFolder(home) }
const fileOf = (s: SkillRef, inside: string) => (s.dir ? `${s.dir}/${inside}` : s.path)
const mainOf = (s: SkillRef) => (s.dir ? 'SKILL.md' : path.posix.basename(s.path))

/** The skill's files now with their text (null: not text, or too big to keep). */
function textsNow(ctx: AppContext, s: SkillRef, viewer?: Principal): { path: string; bytes: number; sha256: string; text: string | null }[] {
  // a viewer reads only the files of the skill they may read (a folder rule can hide a subfolder inside it)
  const reads = viewer ? readableInside(ctx, viewer, s) : () => true
  return snapshot(ctx, s).filter((f) => reads(f.path)).map((f) => ({ path: f.path, bytes: f.size, sha256: f.sha256, text: f.bytes && isText(f.bytes) ? f.bytes.toString('utf8') : null }))
}

/** GET /api/skills/edit */
export function editDraft(ctx: AppContext, userId: string, rel: string): SkillEditDraft {
  const p = person(ctx, userId)
  const s = readableSkill(ctx, p, rel)
  const { name, title } = skillNameOf(ctx, s)
  const canChange = mayChangeSkill(ctx, p, s)
  const canSuggest = p.role !== 'guest' && suggestable(s)
  return { path: s.path, name, title, version: currentVersion(ctx, s), files: textsNow(ctx, s, p), canChange, canSuggest, ...(!canChange && canSuggest ? { reviewers: reviewersOf(ctx, skillHome(s), userId) } : {}) }
}

/** REVIEWER_NAMES of the people who would review a suggestion to the skills in `folder` (managersOf, the caller left
 * out; by name), and how many more: the Suggest edit dialog names them (QA 12-03 #32). */
const REVIEWER_NAMES = 2
function reviewersOf(ctx: AppContext, folder: string, caller: string): { names: string[]; more: number } {
  const ids = managersOf(ctx, folder).map((m) => m.id).filter((id) => id !== caller)
  if (!ids.length) return { names: [], more: 0 }
  // (by name: who they are is all the dialog says; managersOf already left out anyone who may not review)
  const named = (ctx.db.query(`SELECT name FROM users WHERE id IN (${ids.map(() => '?').join(',')})`).all(...ids) as { name: string }[]).map((r) => r.name).sort((a, b) => a.localeCompare(b))
  return { names: named.slice(0, REVIEWER_NAMES), more: Math.max(0, named.length - REVIEWER_NAMES) }
}

/** The files an edit changes: only text files the skill has (`add`: new ones too, a converted suggestion's), each
 * once; the skill's own file must still load. 422 when nothing changes. */
function editedFiles(ctx: AppContext, s: SkillRef, who: Principal, files: readonly { path: string; text: string; baseSha256?: string | null }[], locale: Locale, o: { add?: boolean } = {}): { path: string; text: string }[] {
  // only files the person may read (others read as not there)
  const now = new Map(textsNow(ctx, s, who).map((f) => [f.path, f]))
  const seen = new Set<string>()
  const out: { path: string; text: string }[] = []
  for (const f of files) {
    const p = f.path.normalize('NFC')
    if (seen.has(p)) fail('validation', undefined, { fields: { 'body.files': `twice: ${p}` } })
    seen.add(p)
    const cur = now.get(p)
    if (!cur && !(o.add && s.dir && !p.split('/').some((x) => !x || x.startsWith('.') || badSegment(x)))) fail('validation', st('editNotText', locale, { path: p }), { fields: { 'body.files': p } })
    if (cur && cur.text === null) fail('validation', st('editNotText', locale, { path: p }), { fields: { 'body.files': p } })
    // the file changed since the editor read it (another save, even within the same version)
    if (cur && f.baseSha256 && f.baseSha256 !== cur.sha256) fail('conflict', st('editChanged', locale), { params: { reason: 'skill_changed' } })
    if (cur?.text === f.text) continue
    out.push({ path: p, text: f.text })
  }
  if (!out.length) fail('validation', st('editNoChange', locale), { fields: { 'body.files': 'no change' } })
  const main = out.find((f) => f.path === mainOf(s))
  if (main) {
    const c = checkSkill(main.text, s.path)
    if (!c.ok) fail('validation', st('notLoadable', locale, { problem: c.problem }), { fields: { 'body.files': c.problem } })
  }
  return out
}

/** What a reviewer (and the suggester) reads of an edit: each proposed file against the skill's text now. Nothing of the
 * skill's text for a viewer who may no longer read it, and none once decided (its version has the diff). */
function editView(ctx: AppContext, r: Row, viewer: Principal): NonNullable<SkillSuggestion['edit']> {
  const s = r.edit_of ? skillAtPath(ctx, r.edit_of) : null
  const { name, title } = s ? skillNameOf(ctx, s) : { name: r.name, title: r.name }
  const base = { skill: { path: r.edit_of ?? r.target_folder, name, title }, baseVersion: r.base_version ?? null }
  let reads = false
  if (s) { try { authorize(ctx.files.fx, ctx.files.rules(), viewer, s.path, 'read'); reads = true } catch (e) { if (!(e instanceof Denied || e instanceof ToolError)) throw e } }
  if (!s || !reads) return { ...base, currentVersion: null, stale: false, gone: !s, files: [] }
  const current = currentVersion(ctx, s)
  const stale = current !== null && r.base_version !== null && r.base_version !== undefined && current !== r.base_version
  if (r.status !== 'pending') return { ...base, currentVersion: current, stale: false, gone: false, files: [] }
  const now = new Map(textsNow(ctx, s, viewer).map((f) => [f.path, f.text]))
  const readsFile = readableInside(ctx, viewer, s)
  const proposed = ctx.db.query('SELECT path, data FROM skill_suggestion_files WHERE suggestion_id = ? ORDER BY path').all(r.id) as { path: string; data: Uint8Array }[]
  const files = proposed.filter((f) => readsFile(f.path)).flatMap((f) => {
    const text = Buffer.from(f.data).toString('utf8')
    const cur = now.get(f.path)
    if (cur === text) return []
    const d = lineDiff(cur ?? '', text, 12_000)
    return [{ path: f.path, change: now.has(f.path) ? 'changed' as const : 'added' as const, diff: d.text, added: d.added, removed: d.removed, truncated: d.truncated }]
  })
  return { ...base, currentVersion: current, stale, gone: false, files }
}

/** POST /api/skills/edit/suggest: an edit to a team or group skill, waiting for a manager of its folder. */
export function suggestEdit(ctx: AppContext, userId: string, b: { path: string; baseVersion: number | null; files: { path: string; text: string }[]; note: string }, locale: Locale): SkillSuggestion {
  const p = person(ctx, userId)
  if (p.role === 'guest') fail('forbidden', st('editGuests', locale))
  const s = readableSkill(ctx, p, b.path)
  if (!suggestable(s)) fail('forbidden', st('editNotSuggestable', locale))
  openLimit(ctx, userId, 1, locale)
  const files = editedFiles(ctx, s, p, b.files, locale)
  const current = currentVersion(ctx, s)
  const { name } = skillNameOf(ctx, s)
  const home = skillHome(s)
  const main = files.find((f) => f.path === mainOf(s))?.text ?? textsNow(ctx, s).find((f) => f.path === mainOf(s))?.text ?? ''
  const row: Row = {
    id: newId(), suggester_id: userId, target_folder: home, name, description: b.note.replace(/\s+/g, ' ').trim(), content: main,
    source_kind: 'file', source_ref: s.path, status: 'pending', reviewer_id: null, review_note: null, result_path: null, created_at: new Date().toISOString(), reviewed_at: null,
    source_detail: 'edit', batch_id: null, folder_info: null, edit_of: s.path, base_version: b.baseVersion ?? current,
  }
  ctx.db.transaction(() => {
    ctx.db.query(`INSERT INTO skill_suggestions (${COLS}, edit_of, base_version) VALUES (?,?,?,?,?,?,?,?,?,NULL,NULL,NULL,?,NULL,?,NULL,NULL,?,?)`).run(row.id, row.suggester_id, row.target_folder, row.name,
      row.description, row.content, row.source_kind, row.source_ref, row.status, row.created_at, row.source_detail, row.edit_of!, row.base_version ?? null)
    for (const f of files) ctx.db.query('INSERT INTO skill_suggestion_files (suggestion_id, path, data) VALUES (?, ?, ?)').run(row.id, f.path, Buffer.from(f.text, 'utf8'))
  })()
  audit(ctx.db, { actor: userId, action: 'skills.suggest_edit', target: s.path, detail: { suggestionId: row.id, files: files.map((f) => f.path), baseVersion: row.base_version ?? null } })
  tellEditReviewers(ctx, row, p, skillNameOf(ctx, s).title)
  return toSuggestion(ctx, row, p, RuleSet.load(ctx.db))
}

function tellEditReviewers(ctx: AppContext, row: Row, from: Principal, title: string): void {
  const rules = RuleSet.load(ctx.db)
  const def = teamDefaultLocale(ctx.db)
  const people = (ctx.db.query("SELECT id, locale FROM users WHERE status = 'active' AND deleted_at IS NULL").all() as { id: string; locale: string }[]).filter((u) => {
    const q = loadPrincipal(ctx.db, u.id)
    return !!q && reviews(ctx, q, row, rules)
  }).map((u) => ({ id: u.id, locale: Locale.safeParse(u.locale).success ? (u.locale as Locale) : def }))
  for (const m of people) {
    if (m.id === from.id) { tellSkillsChanged(ctx, [from.id]); continue }
    notify(ctx, m.id, 'skill_suggested', st('editSuggested', m.locale, { who: from.name, name: title }), `/skills?review=${row.id}`, row.id)
  }
}

/** POST /api/skills/edit/save: the edit saved at once as a new version, by someone who may change the skill. */
export function saveEdit(ctx: AppContext, userId: string, b: { path: string; baseVersion: number | null; files: { path: string; text: string }[]; note: string }, locale: Locale) {
  const p = person(ctx, userId)
  const s = readableSkill(ctx, p, b.path)
  if (!mayChangeSkill(ctx, p, s)) fail('forbidden', st('versionNoWrite', locale))
  const current = currentVersion(ctx, s)
  // someone saved it meanwhile: their change is not overwritten without a look
  if (b.baseVersion !== null && current !== null && b.baseVersion !== current) fail('conflict', st('editChanged', locale), { params: { reason: 'skill_changed', current } })
  const files = editedFiles(ctx, s, p, b.files, locale)
  const id = writeEdit(ctx, p, s, files, locale, () => recordVersion(ctx, s, { userId, turnId: null }, { own: true, ...(b.note.trim() ? { note: b.note } : {}) }))
  audit(ctx.db, { actor: userId, action: 'skills.edit', target: s.path, detail: { files: files.map((f) => f.path) } })
  return versionOut(ctx, s, id)
}

/** The edit's files written as `p` (their own save: folder rules, file history, the change notice); none recorded as a
 * version here (the caller records one). */
function writeEdit(ctx: AppContext, p: Principal, s: SkillRef, files: readonly { path: string; text: string }[], locale: Locale, record: () => string | null): string | null {
  // each file over the text it has now (its hash: a file that changes between this read and the save is refused)
  const now = new Map(snapshot(ctx, s).map((f) => [f.path, f.sha256]))
  let id: string | null = null
  try {
    // every file checked first: a rule on one of them refuses the whole edit before anything is written
    for (const f of files) authorize(ctx.files.fx, ctx.files.rules(), p, fileOf(s, f.path), 'write', { createDirs: true })
    try {
      asOneVersion(ctx.db, () => {
        // the skill's own file last: the other files are there when it is read again
        for (const f of [...files].sort((a, z) => (a.path === mainOf(s) ? 1 : z.path === mainOf(s) ? -1 : 0))) ctx.files.humanSave(p.id, fileOf(s, f.path), Buffer.from(f.text, 'utf8'), now.get(f.path) ?? null)
      })
    } finally {
      // what was written is one version, also when a later file failed
      id = record()
    }
  } catch (e) {
    if (e instanceof Denied) fail('forbidden', st('versionNoWrite', locale))
    if (e instanceof ToolError) fail('conflict', e.message)
    throw e
  }
  return id
}

/** Apply an edit suggestion: its files against the skill's text now (a stale one too: the reviewer saw that diff), one
 * new version with the suggester's reason and credit. */
function approveEdit(ctx: AppContext, p: Principal, r: Row, locale: Locale): SkillSuggestion {
  const s = r.edit_of ? skillAtPath(ctx, r.edit_of) : null
  if (!s) return fail('conflict', st('editGone', locale))
  if (!mayChangeSkill(ctx, p, s)) fail('forbidden', st('notManager', locale))
  const proposed = (ctx.db.query('SELECT path, data FROM skill_suggestion_files WHERE suggestion_id = ? ORDER BY path').all(r.id) as { path: string; data: Uint8Array }[])
    .map((f) => ({ path: f.path, text: Buffer.from(f.data).toString('utf8') }))
  const now = new Map(textsNow(ctx, s).map((f) => [f.path, f.text]))
  const files = proposed.filter((f) => now.get(f.path) !== f.text)
  const main = files.find((f) => f.path === mainOf(s))
  if (main) {
    const c = checkSkill(main.text, s.path)
    if (!c.ok) fail('validation', st('notLoadable', locale, { problem: c.problem }), { fields: { 'body.content': c.problem } })
  }
  const auditFrom = (ctx.db.query('SELECT COALESCE(MAX(id), 0) AS n FROM audit_log').get() as { n: number }).n
  if (files.length) writeEdit(ctx, p, s, files, locale, () => recordVersion(ctx, s, { userId: p.id, turnId: null }, { own: true, noteSource: 'suggestion', note: r.description || st('editNoReason', teamDefaultLocale(ctx.db)), suggestionId: r.id }))
  // Recent changes credits the suggester beside the reviewer who saved it (QA TC-9545)
  try {
    const by = nameOf(ctx.db, r.suggester_id)
    if (by) ctx.db.query("UPDATE audit_log SET detail = json_set(COALESCE(detail, '{}'), '$.suggestedBy', json(?)) WHERE id > ? AND action = 'skills.change' AND actor_id = ? AND (target = ? OR substr(target, 1, ?) = ?)").run(JSON.stringify(by), auditFrom, p.id, s.path, (s.dir ?? s.path).length + 1, `${s.dir ?? s.path}/`)
  } catch (err) { ctx.log.warn('skill change credit not kept', { err: err instanceof Error ? err.message : String(err) }) }
  const done = ctx.db.query("UPDATE skill_suggestions SET status = 'approved', reviewer_id = ?, reviewed_at = ?, result_path = ? WHERE id = ? AND status = 'pending'").run(p.id, new Date().toISOString(), s.path, r.id)
  if (!done.changes) fail('conflict', st('alreadyReviewed', locale))
  ctx.db.query('DELETE FROM skill_suggestion_files WHERE suggestion_id = ?').run(r.id)
  audit(ctx.db, { actor: p.id, action: 'skills.suggestion_approved', target: s.path, detail: { suggestionId: r.id, suggester: r.suggester_id, kind: 'edit', files: files.map((f) => f.path) } })
  if (r.suggester_id !== p.id) notify(ctx, r.suggester_id, 'skill_suggestion_reviewed', st('editApproved', localeOf(ctx, r.suggester_id), { name: skillNameOf(ctx, s).title }), `/skills?mine=${r.id}`, r.id)
  tellReviewers(ctx, r, p.id)
  return toSuggestion(ctx, getRow(ctx.db, r.id)!, p, RuleSet.load(ctx.db))
}

/** `text` with its skill header kept and the instructions after it replaced by `body`. */
export function withBody(text: string, body: string): string {
  const m = /^﻿?---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  const head = m ? m[0] : ''
  const tail = body.replace(/^\s*\n/, '')
  return `${head}${head && !head.endsWith('\n') ? '\n' : ''}${tail}${tail.endsWith('\n') ? '' : '\n'}`
}

/**
 * POST /api/skills/suggestions/:id/as-edit: a waiting new-skill suggestion whose name a skill already has becomes an
 * edit to that skill (its reviewer asks; the suggester and the reviewer must both read the skill). Its text replaces the
 * skill's instructions (the header stays); a skill folder's other text files go with it (pictures stay behind).
 */
export function suggestionAsEdit(ctx: AppContext, userId: string, id: string, b: { path: string }, locale: Locale): SkillSuggestion {
  const p = person(ctx, userId)
  const r = forReview(ctx, p, id, locale)
  if (isEdit(r)) fail('conflict', st('alreadyReviewed', locale))
  const s = readableSkill(ctx, p, b.path)
  if (!suggestable(s)) fail('forbidden', st('editNotSuggestable', locale))
  // the reviewer manages that skill's folder too: the suggestion stays theirs to review
  if (!mayChangeSkill(ctx, p, s)) fail('forbidden', st('notManager', locale))
  const suggester = loadPrincipal(ctx.db, r.suggester_id)
  if (!suggester) return fail('not_found')
  try { readableSkill(ctx, suggester, s.path) } catch { fail('forbidden', st('editSuggesterCannotRead', locale)) }
  const { name } = skillNameOf(ctx, s)
  const now = new Map(textsNow(ctx, s).map((f) => [f.path, f.text]))
  const mainText = withBody(now.get(mainOf(s)) ?? '', r.content)
  const extra = isFolder(r) && s.dir
    ? (ctx.db.query("SELECT path, data FROM skill_suggestion_files WHERE suggestion_id = ? AND path <> 'SKILL.md' ORDER BY path").all(r.id) as { path: string; data: Uint8Array }[])
      .flatMap((f) => { const buf = Buffer.from(f.data); return !IMAGE_FILE.test(f.path) && isText(buf) && now.get(f.path) !== null ? [{ path: f.path, text: buf.toString('utf8') }] : [] })
    : []
  const files = editedFiles(ctx, s, suggester, [{ path: mainOf(s), text: mainText }, ...extra], locale, { add: true })
  const current = currentVersion(ctx, s)
  ctx.db.transaction(() => {
    ctx.db.query("UPDATE skill_suggestions SET source_detail = 'edit', edit_of = ?, base_version = ?, target_folder = ?, name = ?, content = ?, folder_info = NULL WHERE id = ? AND status = 'pending'")
      .run(s.path, current, skillHome(s), name, files.find((f) => f.path === mainOf(s))?.text ?? mainText, r.id)
    ctx.db.query('DELETE FROM skill_suggestion_files WHERE suggestion_id = ?').run(r.id)
    for (const f of files) ctx.db.query('INSERT INTO skill_suggestion_files (suggestion_id, path, data) VALUES (?, ?, ?)').run(r.id, f.path, Buffer.from(f.text, 'utf8'))
  })()
  audit(ctx.db, { actor: userId, action: 'skills.suggestion_as_edit', target: s.path, detail: { suggestionId: r.id, suggester: r.suggester_id } })
  const row = getRow(ctx.db, r.id)!
  // the other managers of that folder hear of it as an edit (the reviewer's own windows follow, quietly)
  tellEditReviewers(ctx, row, p, skillNameOf(ctx, s).title)
  return toSuggestion(ctx, row, p, RuleSet.load(ctx.db))
}

/** Who suggested `id`, while their account is there (the Inbox line names them). */
export function suggesterName(db: Database, id: string): string | null {
  try { return ((db.query('SELECT u.name FROM skill_suggestions s JOIN users u ON u.id = s.suggester_id WHERE s.id = ? AND u.deleted_at IS NULL').get(id) as { name: string } | null)?.name ?? '').trim() || null } catch { return null }
}

/** My own suggestion `id`, answered: its skill's name and how (Activity's "Your edit to <skill> was approved"). Null:
 * not mine, still open, or gone. Only the suggester reads it: the name is their own words. */
export function reviewOf(db: Database, id: string, userId: string): { name: string; outcome: 'approved' | 'declined' } | null {
  try {
    const r = db.query('SELECT name, status FROM skill_suggestions WHERE id = ? AND suggester_id = ?').get(id, userId) as { name: string; status: string } | null
    const name = r ? plainLabel(r.name, 120) : ''
    if (!r || !name || (r.status !== 'approved' && r.status !== 'rejected')) return null
    return { name, outcome: r.status === 'approved' ? 'approved' : 'declined' }
  } catch { return null }
}

/** Is suggestion `id` an edit to a skill? (the Inbox line says "an edit") */
export function isEditSuggestion(db: Database, id: string): boolean {
  try { return (db.query('SELECT source_detail FROM skill_suggestions WHERE id = ?').get(id) as { source_detail: string | null } | null)?.source_detail === 'edit' } catch { return false }
}

/**
 * The AI asked to change a file of an existing team or group skill for someone who does not approve changes to it
 * (versions.ts mayChangeSkill; a group member who may write the folder included): nothing is saved, the change goes as
 * the person's suggested edit (the same as Suggest edit), and the AI reads that it was sent. `change` makes the new text
 * from the text now (null: the tool's own error explains). null: not such a change (the usual skill card follows).
 */
export function proposeFromChat(ctx: AppContext, p: Principal, rel: string, change: (now: string) => string | null | undefined, locale: Locale): { refusal: string; summary: string } | null {
  if (p.role === 'guest') return null
  const s = skillOfFile(ctx, rel)
  if (!s || !suggestable(s) || mayChangeSkill(ctx, p, s)) return null
  // an owner or admin whose sign-in has not stepped up: the step-up, not a suggested edit sent in their name to themselves
  // (chat/step-up.ts)
  if (stepUpWouldAllow(p, (q) => mayChangeSkill(ctx, q, s))) return { refusal: STEP_UP_TOOL_TEXT, summary: `skill change -> refused: ${STEP_UP_REASON}` }
  const now = textsNow(ctx, s, p)
  // a new skill (its SKILL.md not there yet): made as before, with its own card
  if (!now.some((f) => f.path === mainOf(s))) return null
  const inside = s.dir ? rel.slice(s.dir.length + 1) : mainOf(s)
  const cur = now.find((f) => f.path === inside)
  // a new file in the skill, a picture, a made file: not something a suggested edit carries; nothing is saved either
  const no = { refusal: `Nothing was saved to '${rel}': it belongs to a team skill, and only the owner, admins and the team's skill managers change team skills. This change cannot go as a suggested edit (a suggested edit changes the skill's text files only). Tell the user in plain words: they can suggest a change to the skill's text in Team skills (the skill's "…" menu, Suggest edit), or ask a skill manager.`, summary: 'skill change -> not saved (not an approver)' }
  if (!cur || cur.text === null) return no
  const after = change(cur.text)
  if (after === undefined) return no
  if (after === null || after === cur.text) return null
  // the same change already waits (the AI tried again): not sent twice
  const waiting = ctx.db.query("SELECT f.data FROM skill_suggestions s JOIN skill_suggestion_files f ON f.suggestion_id = s.id WHERE s.suggester_id = ? AND s.status = 'pending' AND s.source_detail = 'edit' AND s.edit_of = ? AND f.path = ?").all(p.id, s.path, inside) as { data: Uint8Array }[]
  const sent = `Nothing was saved to '${rel}': it is a team skill, and this user does not approve changes to team skills (only the owner, admins and the team's skill managers do). The change was sent as their suggested edit, with its before and after, to the people who approve it; they apply or decline it and the user hears back. Tell the user so in plain words (they can see it in Team skills › My suggestions). Do not write it again.`
  if (waiting.some((w) => Buffer.from(w.data).toString('utf8') === after)) return { refusal: sent, summary: 'skill change -> already suggested (not saved)' }
  try {
    suggestEdit(ctx, p.id, { path: s.path, baseVersion: null, files: [{ path: inside, text: after }], note: st('editFromChat', localeOf(ctx, p.id)) }, locale)
  } catch (e) {
    if (e instanceof HttpError) return { refusal: `Nothing was saved to '${rel}', and the change could not be sent as a suggested edit: ${e.message}`, summary: 'skill change -> not saved, not suggested' }
    throw e
  }
  return { refusal: sent, summary: 'skill change -> sent as a suggested edit (not saved)' }
}
