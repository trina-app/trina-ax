// "대화방에 보내기" (shared/src/api/chats.ts shareAnswerToRoom): a finished answer of a person's own AI chat goes to a
// room they are in, as their own message: their one-line note, then the answer as the AI wrote it (Markdown), which the
// app shows as a quote headed "the AI's answer" (room_messages.answer_at, migration 261; RoomMessage.sharedAnswer).
// With `threadRootId` it is a reply in that message's thread (a room's side chat sends an answer about a message there:
// docs/DECISIONS.md "Trina side chat: send here"); the root is checked first, before the sending budget and anything
// else, by the room's own rule for a thread (Rooms.threadRootOf): a message of this room I see, one that can have a
// thread, not deleted; otherwise 409 `thread_root`, one answer for every case. Its followers are notified as for any
// reply. The checks below are the same for both: the audience is every member of the room (a reply is seen by everyone
// who sees its root, never more).
// It is posted through Rooms.send, so the sending budget (429), notices, events and "the same clientMessageId again is
// the first message" are a message's. The button's share mentions nobody and never calls the room's AI, whatever the
// answer's text says ("@트리나", "@Name" in it are the AI's words); the AI's post_to_room passes the people it may
// mention, picked by the server among the room's members (chat/post-mentions.ts). The author is the person; editing it
// is refused, deleting works.
//
// Before it goes, two questions, asked apart and only when one applies (otherwise it goes at once):
// A. Access: the files the answer, as the room gets it, links to or shows (answerFilePaths). For each, how many members
//    cannot open it now (the room's own check of a message's links, rooms/service.ts fileOpener). A file I cannot open
//    now myself is never named and its count is everyone else ("missing": gone and not mine read the same). One I can
//    open that some cannot may go with the message as a copy (attach 'yes', ≤ 50 MB, at most 10: RoomFiles.fromTeamFile,
//    which checks my read access again when it copies).
// B. Provenance: content from material some members cannot see, conservatively:
//    - the files every answer on its branch read (message_sources, each with the sha256 it had: an answer may repeat what
//      an earlier one read; skills/ and .system left out like the receipt's team files, a person's own folder kept);
//    - the session's read scope (chat/read-scope.ts) when it describes the answer: its rooms, connections, shared Drives,
//      the in-app browser and every file-type source the source lists do not record (attachments, instructions, a skill,
//      make_file's inputs); file reads the lists record are their files above. The scope is emptied when a new session
//      starts on a first message (chat/turn.ts newSession), so it describes only the answers below the newest first
//      answer on the chat's active branch. For an answer elsewhere what else it used is not known ("unknown": everyone
//      else counts, the app says so);
//    - for an AI-made file being attached, what the turn that made it used (its branch's files, its chat's scope).
//    Left out: material every member can read; a file whose identical content (the same sha256) a turn on this branch
//    saved to a place every member can open now, the copy still there with that hash (a file read without a sha256 is
//    never left out); a linked file being attached (its row says who more will see it).
//    Where it came from is named only where I may look myself (a folder I may read, my own folder, a team connection or
//    shared Drive by its name, a team room by its group's name, the everyone room). Never who: no name or id of a person,
//    and a 1:1 or group chat is never named (its name is people's names). A chat that read a room's messages
//    (chats.rooms_seen) whose scope does not show which counts every other member as unable.
// The members: everyone in the room but me, a disabled account too (it reads nothing now, and would see the message when
// enabled again). When something applies, nothing is sent: the answer is "confirm" with the rows, the provenance line and
// a confirmKey, a keyed hash (a secret of this server process) over the room, the answer, the members, the sources each
// misses, the rows and what each may attach: sent again with that key, it goes with the files asked for (only rows that
// may be attached); anything changed since (a member swapped for another, someone lost access, a file moved, the server
// restarted) gives "confirm" again with a new key. Older clients send `confirm` = the number they said yes to (nothing
// attached). Names the AI saw through list or glob in a person's own chat are not recorded (only a room's session keeps
// them): a name it repeats without a link is not checked. Every request takes from the sending budget before anything is
// checked (the check is no free probe of who may read what); the message then takes nothing more.
// In a team room or the everyone room, a member who would see what it read there but for an old answer hidden from them
// (docs/DECISIONS.md "지난 대화") is never sent it, confirmed or not (409 answer_share_hidden): the sender cannot see what
// is at stake for them. The refusal names the rooms behind it that the sender is in and how many people, never who, and
// what to do (hiddenRefusal; docs/decisions/20261208-share-hidden-message.md). What it used (and the files that go with it) is kept with the message (room_messages
// .source_scope) for those who join later, and so is each copy with the answer's links that name it: a member who cannot
// open the team file opens the copy from the link (RoomMessage.attachedLinks, rooms/store.ts).
// A confidential conversation (safe operations 1A) is never shared. Audited (room.answer_share) with the room as audit
// rows name it, the number of people, whether it was confirmed, cut, and the number of files attached; no content, no
// names.
import { floorFree, inOwnFolder, ownWorkChat } from './explicit-send'
import { isGuestUser } from '../credentials/guest-ai'
import { instructionFiles } from './prompt'
import type { Database } from 'bun:sqlite'
import type { SourceLog } from '../files/sources'
import { createHmac } from 'node:crypto'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import {
  ANSWER_SHARE_FILES_MAX, answerFilePaths, artifactFileName, PROMO_ARTIFACT_KEY, type ArtifactType, answerShareBody, PRODUCT_NAMED_AFTER_AI, ROOM_FILES_MAX, SMALL_UPLOAD_MAX,
  type AnswerShareFile, type AnswerSharePlace, type AnswerShareProvenance, type Locale, type ShareAnswerToRoomResult,
} from '@mycel/shared/api'
import type { AppContext } from '../context'
import { fail, HttpError } from '../http/errors'
import { answerEndsInFailure, type Step } from '@mycel/shared/api'
import { mp4Available, promoVideoFile, promoVideoInfo, renderPromoVideo } from '../promo-video/render'
import { dropWhoCanOpen } from './room-copy-words'
import { roomTitleFor } from './room-title'
export { dropWhoCanOpen }
import { atLeast, loadPrincipal } from '../policy/access'
import { authorize } from '../policy/authorize'
import { badSegment, hiddenEntry } from '../policy/names'
import { redactorFor } from '../integrations/connections/redact'
import { confidentialChat } from '../safe-ops/confidential'
import { fileOpener, roomsOf } from '../rooms/service'
import { roomFilesOf } from '../rooms/files'
import { messagesOut, MSG_COLS, roomRow, type MemberRow as RoomMemberRow, type MessageRow as RoomMessageRow, type RoomRow } from '../rooms/store'
import { HISTORY_ROOM_SQL, historyRoom, openHistories } from '../rooms/history'
import { hashFile } from '../team-files/place'
import { missingReaders, scopeWithListing, sourceKey, sourceOf, viewersByHistory, type ReadSource } from './read-scope'
import { confirmMac, confirmSecret } from './confirm-key'
import { TEXT, tr } from './i18n'
import { sharePlaceOf } from './share-places'
import type { ChatRow, MessageRow } from './store'
import { WROTE_IT_SQL } from './shared-actions'
import { ownPaste } from './own-paste'
import { quotesOnBranch, roomMessagesSeen } from './read-rooms'
import { alwaysOn } from './always-allow'
import { fileSharesOf } from '../files/shares'

/** Every this many linked files past the first take one more send from the budget (a row per file is a count per file). */
export const LINKS_PER_TOKEN = 10
/** How long deciding an answer's audience may spend working out waiting members' histories (rooms/history.ts); one
 * still waiting after it keeps the answer unsendable */
export const DECIDE_HISTORY_MS = 100

/** Paths of an answer's list that are not content of a place people read (the receipt's isTeamFilePath, but a person's
 * own folder stays: it is theirs alone). */
const notCounted = (p: string) => !p || /^(skills|\.system)(\/|$)/.test(p)

/**
 * A use with the skills/ files its answers read put back (filesRead leaves them out as material everyone reads). For an
 * audience with a guest in it (docs/DECISIONS.md "Guests: only what they were invited to"): a guest never reads
 * skills/, so what an answer took from a team skill counts as "can't see" for them; members still read it, so for
 * them it stays left out by the "every member can read it" rule of the check.
 */
export function withSkillReads(db: Database, use: BranchUse, audience: readonly string[], instructions: readonly string[] = []): BranchUse {
  if (!use.answers.length || !audience.length) return use
  if (!db.query(`SELECT 1 FROM users WHERE guest = 1 AND id IN (${audience.map(() => '?').join(',')}) LIMIT 1`).get(...audience)) return use
  const skills = (db.query(`SELECT path, sha256 FROM message_sources WHERE message_id IN (${use.answers.map(() => '?').join(',')}) ORDER BY message_id, ord`).all(...use.answers) as { path: string; sha256: string | null }[])
    .filter((r) => /^skills(\/|$)/.test(r.path))
  // the team rules (skills/*.md) and the company profile every turn's instructions carry (chat/prompt.ts
  // instructionFiles): never recorded as sources, so counted here as the sender has them now (security review)
  const seen = new Set(skills.map((r) => r.path))
  const carried = instructions.filter((p) => !seen.has(p)).map((path) => ({ path, sha256: null }))
  return skills.length || carried.length ? { ...use, files: [...use.files, ...skills, ...carried] } : use
}

/** The line that ends an answer cut to fit one room message, in the sender's language: "…(이하 생략) 전체는 내 트리나
 * 기록에서" (the web app's name for the AI chats, with the AI's name there: tabs.ts aiName). */
export function answerCutLine(locale: Locale): string {
  const name = PRODUCT_NAMED_AFTER_AI ? tr('aiOwnName', locale) : PRODUCT.shortName
  return tr('answerShareCut', locale, { history: tr('aiHistory', locale, { name }) })
}

/** The answers on the branch from the first message down to this one (this one included), oldest first. */
function answersAbove(db: Database, messageId: string): { id: string; parent_id: string | null }[] {
  return (db.query(`WITH RECURSIVE up(id, parent_id, role, depth) AS (
      SELECT id, parent_id, role, 0 FROM messages WHERE id = ?
      UNION ALL SELECT m.id, m.parent_id, m.role, up.depth + 1 FROM messages m JOIN up ON m.id = up.parent_id WHERE up.depth < 100000)
    SELECT id, parent_id FROM up WHERE role = 'assistant' ORDER BY depth DESC`).all(messageId) as { id: string; parent_id: string | null }[])
}

/** Does the chat's read scope describe this answer: is it on the chat's active branch, below the newest first answer
 * (the scope was emptied when that one's session started, chat/turn.ts newSession)? */
function scopeDescribes(db: Database, chat: Pick<ChatRow, 'id' | 'active_leaf_id'>, messageId: string, answers: readonly { id: string }[]): boolean {
  const newestFirst = (db.query(`SELECT a.id FROM messages a JOIN messages q ON q.id = a.parent_id
    WHERE a.chat_id = ? AND a.role = 'assistant' AND q.parent_id IS NULL ORDER BY a.created_at DESC, a.rowid DESC LIMIT 1`).get(chat.id) as { id: string } | null)?.id
  if (!newestFirst || answers[0]?.id !== newestFirst) return false
  if (!chat.active_leaf_id) return false
  return !!db.query(`WITH RECURSIVE up(id, parent_id, depth) AS (SELECT id, parent_id, 0 FROM messages WHERE id = ?
      UNION ALL SELECT m.id, m.parent_id, up.depth + 1 FROM messages m JOIN up ON m.id = up.parent_id WHERE up.depth < 100000)
    SELECT 1 FROM up WHERE id = ?`).get(chat.active_leaf_id, messageId)
}

/** The turns that wrote these answers (turns.message_id, and the message's own turn_id). */
function turnsOf(db: Database, answerIds: readonly string[]): string[] {
  if (!answerIds.length) return []
  const marks = answerIds.map(() => '?').join(',')
  return (db.query(`SELECT id FROM turns WHERE message_id IN (${marks}) UNION SELECT turn_id AS id FROM messages WHERE id IN (${marks}) AND turn_id IS NOT NULL`)
    .all(...answerIds, ...answerIds) as { id: string }[]).map((r) => r.id)
}

/** What one answer's branch (or a whole chat: share-chat.ts chatUse) used: the files its answers read (with the sha256
 * they had), and the scope's other sources when the scope describes it (`known`). */
export interface BranchUse { answers: string[]; files: { path: string; sha256: string | null }[]; other: ReadSource[]; known: boolean; roomsUnseen: boolean }

/** The files these answers read (message_sources, with the sha256 each had), skills/ and .system left out. An answer
 * being written now reads from its turn's live list (liveSources): the very list the end of its turn saves. */
export function filesRead(db: Database, ids: readonly string[]): BranchUse['files'] {
  const live = LIVE.get(db)
  const saved = live ? ids.filter((id) => !live.has(id)) : [...ids]
  const rows = saved.length ? (db.query(`SELECT path, sha256 FROM message_sources WHERE message_id IN (${saved.map(() => '?').join(',')}) ORDER BY message_id, ord`).all(...saved) as { path: string; sha256: string | null }[]) : []
  for (const id of ids) for (const e of live?.get(id)?.entries() ?? []) rows.push({ path: e.path, sha256: e.sha256 })
  return rows.filter((r) => !notCounted(r.path))
}

/** The source lists (files/sources.ts SourceLog) of answers being written now, by the answer's message id, per database.
 * A post or share check of the running answer (post_to_room, share_with_person) counts its sources from this list, as a
 * check after the turn counts them from the saved list, so the live card and the card of a late press read the same
 * sources line (docs/decisions/20261123-fewer-asks-b5.md; before, a running answer counted as one that never ended:
 * every place of the chat's scope counted, with no file count). */
const LIVE = new WeakMap<Database, Map<string, SourceLog>>()
/** Set (the running turn, before a check) or clear (its end, once the list is saved) an answer's live list. */
export function liveSources(db: Database, messageId: string, log: SourceLog | null): void {
  let m = LIVE.get(db)
  if (!log) { m?.delete(messageId); return }
  if (!m) LIVE.set(db, (m = new Map()))
  m.set(messageId, log)
}

/** Did one of these answers run commands in the dev environment (devenv/tool.ts box_shell: a step of it or of its
 * sub-agents, or the dev_env.command audit line of its turn, written even when a crash lost the step)? A command reads
 * whatever the person may read there, and neither the answer's source list nor the read scope records it. */
function ranCommands(db: Database, ids: readonly string[]): boolean {
  if (!ids.length) return false
  if (db.query(`SELECT 1 FROM messages WHERE id IN (${ids.map(() => '?').join(',')}) AND (steps LIKE '%box_shell"%' OR steps LIKE '%"devEnvRun"%') LIMIT 1`).get(...ids)) return true
  const turns = turnsOf(db, ids)
  return turns.length > 0 && !!db.query(`SELECT 1 FROM audit_log WHERE action = 'dev_env.command' AND json_extract(detail, '$.turnId') IN (${turns.map(() => '?').join(',')}) LIMIT 1`).get(...turns)
}

/** The rest of a use once it is known whether the chat's scope describes these answers: the scope's sources the
 * answers' lists do not record (all of them after a turn that never ended), and whether it read rooms the scope does
 * not name. An answer that ran dev environment commands is not all known (ranCommands). */
export function useOf(db: Database, chatId: string, ids: readonly string[], describes: boolean): BranchUse {
  const chat = db.query('SELECT rooms_seen FROM chats WHERE id = ?').get(chatId) as { rooms_seen: number } | null
  const files = filesRead(db, ids)
  const known = describes && !confidentialChat(db, chatId) && !ranCommands(db, ids)
  const scope = known ? scopeWithListing(db, chatId) : null
  // a turn of the branch that never ended (the server stopped mid-answer) saved no source list: its reads are known only
  // as the scope's places, which then all count
  // (an answer whose live list is here is being written now: its list is known, liveSources)
  const live = LIVE.get(db)
  const listless = live ? ids.filter((id) => !live.has(id)) : ids
  const unended = listless.length > 0 && !!db.query(`SELECT 1 FROM turns WHERE message_id IN (${listless.map(() => '?').join(',')}) AND status IN ('queued','running','interrupted') LIMIT 1`).get(...listless)
  const other = (scope?.sources ?? []).filter((s) => unended || !scope!.listed(s))
  // the chat read a room's messages and the scope does not show which: nobody else is taken to have seen them
  const roomsUnseen = roomMessagesSeen(chat?.rooms_seen) && (!known || !(scope?.sources ?? []).some((s) => s.type === 'room'))
  return { answers: [...ids], files, other, known, roomsUnseen }
}

/** What one answer used: its branch's files and, when the scope describes it, the scope's other sources (also Slack's
 * "Post to channel", integrations/slack/post-check.ts). */
export function branchUse(db: Database, chatId: string, messageId: string): BranchUse {
  const chat = db.query('SELECT id, active_leaf_id FROM chats WHERE id = ?').get(chatId) as Pick<ChatRow, 'id' | 'active_leaf_id'> | null
  const answers = answersAbove(db, messageId)
  return useOf(db, chatId, answers.map((a) => a.id), !!chat && scopeDescribes(db, chat, messageId, answers))
}

/** One linked file as the check sees it. `unable`: member ids who cannot open it now (everyone else when hidden). */
interface Row { link: string; rel: string | null; name: string; size: number; unable: string[]; attach: AnswerShareFile['attach'] }

/** Provenance for one choice of attached files, with what the key binds (`keys`); `hidden`: a member would see a room
 * it read but for old answers hidden from them (never sent); `kept`: what it used, for the message (later members). */
export interface Prov { missing: Set<string>; places: AnswerSharePlace[]; otherPlaces: boolean; unknown: boolean; keys: string[]; hidden: boolean; hiddenWhy: HiddenWhy | null; kept: AnswerScopeKept
  /** the places that count, with who misses each and its files (chat/share-next-steps.ts: "Let them view" after a post) */
  counted?: CountedSource[] }

/** What a shared answer used, as kept with its message (room_messages.source_scope): the sources checked when it was
 * sent, the files that went with it and the paths it links to (as names), and `unknown` when not all of it is known
 * (the chat's scope did not describe the answer, or it read rooms the scope does not name). A later member of the room
 * sees it only when they may read every source and nothing is unknown (rooms/history.ts). `attached`: each file that
 * went with it as a copy (its room file id), the team path it was copied from and the answer's links that name it, so a
 * member who cannot open the team file opens the copy from the link (rooms/store.ts attachedLinksOf; only the links,
 * which the message's text has, ever leave the server). */
export interface AnswerScopeKept { sources: ReadSource[]; unknown: boolean; attached?: AttachedCopy[] }
/** One file that went with a shared answer as a copy: the room file, its team path when it was copied, the links. */
export interface AttachedCopy { file: string; path: string; links: string[] }

/** The confirm keys (chat/confirm-key.ts): this file's room confirm (confirmKeyOf) has a `roomId` and no `kind`. */
export { confirmMac }

/** The provenance core, without what is particular to a room (the linked files, kept sources): who of the audience
 * misses some of what `uses` read, the places as `userId` may be told them, and what a key binds. */
/** Why `hidden`: 'read', rooms it read where a member has old answers hidden from them; 'unseen', the chat read rooms
 * without saying which, and these are the rooms where a member has old answers hidden from them (or a history not worked
 * out yet). `rooms`: room id → those members' ids (ids only: the refusal tells the sender rooms they are in, and a count). */
export interface HiddenWhy { kind: 'read' | 'unseen'; rooms: Map<string, Set<string>> }
export interface Provenance { missing: Set<string>; places: AnswerSharePlace[]; otherPlaces: boolean; unknown: boolean; roomsUnseen: boolean; keys: string[]; hidden: boolean; hiddenWhy: HiddenWhy | null; candidates: ReadSource[]; counted: CountedSource[] }

/** One place that counts (some of the audience can't open it, and it is not covered by the hash rule): who misses it,
 * whether the scope has it (not only the answers' own lists), and the files of it the answers read that count (all of
 * them when the scope has it). The Share dialog's per-answer counts (chat/audience-check.ts) read these. */
export interface CountedSource { source: ReadSource; key: string; missing: string[]; fromScope: boolean; files: Set<string> }

/**
 * The provenance check of "대화방에 보내기" (B above), for any audience: the room's members but me, or the people of a
 * project but its chat's creator (chat/share-chat.ts). One copy for both. `savedBy`: the answers whose turns' saves the
 * hash rule looks at (the branch, or the whole chat). Everything about other people is ids inside the server; places
 * are named only where `userId` may look now.
 */
export function provenanceChecker(ctx: AppContext, userId: string, audience: readonly string[], savedBy: readonly string[]) {
  const db = ctx.db, rules = ctx.files.rules()
  const me = loadPrincipal(db, userId)
  const mine = fileOpener(ctx, userId)
  const fx = ctx.files.fx
  // a file I may open is the same file on disk for everyone (the walk, links, quarantine and hidden names are the
  // disk's): a member may open it too when the rules let them read its path (rooms/service.ts fileOpener, without a
  // walk per member). An account that is not active reads nothing
  const people = new Map(audience.map((id) => [id, loadPrincipal(db, id)]))
  const reads = (id: string, segs: readonly string[]) => { const p = people.get(id); return !!p && atLeast(rules.access(p, [...segs]), 'read') }
  /** the team file I may open now at `link`: its actual path and size */
  const myFile = (link: string): { rel: string; segs: string[]; size: number } | null => {
    if (!me || !mine(link)) return null
    try { const a = authorize(fx, rules, me, link, 'read'); return a.st?.isFile() ? { rel: a.rel, segs: a.segs, size: a.st.size } : null } catch { return null }
  }
  const everyoneOpens = (rel: string) => { const f = myFile(rel); return !!f && audience.every((id) => reads(id, f.segs)) }

  // what turns of these answers saved, by its hash (the hash rule: a copy every member can open now)
  const saved = new Map<string, Set<string>>()
  const turns = turnsOf(db, savedBy)
  if (turns.length) {
    for (const e of db.query(`SELECT path, sha256 FROM file_events WHERE turn_id IN (${turns.map(() => '?').join(',')}) AND sha256 IS NOT NULL
      AND action IN ('create','update','restore','upload')`).all(...turns) as { path: string; sha256: string }[]) {
      const set = saved.get(e.sha256) ?? saved.set(e.sha256, new Set()).get(e.sha256)!
      set.add(e.path)
    }
  }
  // a file moved by those turns keeps its content (a move records no hash): it is looked at by its hash now
  const moved = turns.length ? (db.query(`SELECT DISTINCT path FROM file_events WHERE turn_id IN (${turns.map(() => '?').join(',')}) AND action = 'create'
    AND sha256 IS NULL AND json_extract(detail, '$.movedFrom') IS NOT NULL AND COALESCE(json_extract(detail, '$.folder'), 0) = 0`).all(...turns) as { path: string }[]).map((r) => r.path) : []
  const hashes = new Map<string, Promise<string | null>>()
  const hashNow = (rel: string) => {
    let p = hashes.get(rel)
    if (!p) {
      p = hashFile(path.join(ctx.files.fx.root, ...rel.split('/'))).catch(() => null)
      hashes.set(rel, p)
    }
    return p
  }
  const coveredCache = new Map<string, Promise<boolean>>()
  /** the hash rule: a turn of these answers saved this content where every member can open it now, and it is still there */
  const covered = (sha: string | null): Promise<boolean> => {
    if (!sha || !audience.length) return Promise.resolve(false)
    let p = coveredCache.get(sha)
    if (!p) {
      p = (async () => {
        for (const rel of [...(saved.get(sha) ?? []), ...moved]) {
          // (a copy I may not open myself is not looked at: nothing about it is told)
          if (!everyoneOpens(rel)) continue
          if ((await hashNow(rel)) === sha) return true
        }
        return false
      })()
      coveredCache.set(sha, p)
    }
    return p
  }

  const placeOf = (s: ReadSource): AnswerSharePlace | null => sharePlaceOf(db, rules, userId, me, s)

  /** The provenance of what `uses` read, with `leftOut` (paths or links whose own row tells who sees them) not counted. */
  const of = async (uses: readonly BranchUse[], leftOut: ReadonlySet<string>): Promise<Provenance> => {
    // sources and, for the file ones, whether some file of them is not covered
    const candidates: ReadSource[] = []
    const fileRows = new Map<string, { source: ReadSource; files: { path: string; sha256: string | null }[] }>()
    for (const u of uses) {
      candidates.push(...u.other)
      for (const f of u.files) {
        if (leftOut.has(f.path)) continue
        const source = sourceOf(db, rules, f.path)
        const k = sourceKey(source)
        const entry = fileRows.get(k) ?? fileRows.set(k, { source, files: [] }).get(k)!
        entry.files.push(f)
      }
    }
    const missed = missingReaders(db, rules, [...candidates, ...[...fileRows.values()].map((e) => e.source)], audience, userId)
    // a member who misses a room it read only because of old answers hidden from them (or whose history is not worked
    // out): never shown it, whatever is confirmed
    const audienceSet = new Set(audience)
    const hiddenRead = new Map<string, Set<string>>()
    for (const s of candidates) {
      if (s.type !== 'room') continue
      const ids = [...viewersByHistory(db, s.id, undefined, s.fromSeq, userId).hiddenFrom].filter((id) => audienceSet.has(id))
      if (!ids.length) continue
      const at = hiddenRead.get(s.id) ?? hiddenRead.set(s.id, new Set()).get(s.id)!
      for (const id of ids) at.add(id)
    }
    let hiddenWhy: HiddenWhy | null = hiddenRead.size ? { kind: 'read', rooms: hiddenRead } : null
    const missing = new Set<string>()
    const places = new Map<string, { place: AnswerSharePlace; files: number; all: boolean }>()
    const keys: string[] = []
    let otherPlaces = false
    const counted: CountedSource[] = []
    for (const m of missed) {
      const k = sourceKey(m.source)
      const files = fileRows.get(k)
      const fromScope = candidates.some((c) => sourceKey(c) === k)
      // a file-type source from the answers' own lists: left out when every file of it read is covered by the hash rule
      // (only when it came from those lists alone: the scope's unlisted part of the same place still counts)
      const uncovered = new Set<string>()
      if (files && !fromScope) {
        for (const f of files.files) if (!uncovered.has(f.path) && !(await covered(f.sha256))) uncovered.add(f.path)
        if (!uncovered.size) continue
      } else if (files) for (const f of files.files) uncovered.add(f.path)
      counted.push({ source: m.source, key: k, missing: [...m.missing], fromScope, files: uncovered })
      for (const id of m.missing) missing.add(id)
      keys.push(`${k}=${m.missing.join(',')}`)
      const p = placeOf(m.source)
      if (p) {
        // how many files read there count, in plain words on the card ("내 폴더의 파일 2개"): only when the answers' own
        // lists hold all of it (a place the scope has too, a search hit without a passage: no number)
        const k2 = JSON.stringify(p)
        const at = places.get(k2) ?? places.set(k2, { place: p, files: 0, all: true }).get(k2)!
        if (fromScope || !files) at.all = false
        else at.files += uncovered.size
      } else otherPlaces = true
    }
    let unknown = false, roomsUnseen = false
    for (const u of uses) {
      if (!u.known) unknown = true
      if (u.roomsUnseen) { roomsUnseen = true; for (const id of audience) missing.add(id); places.set('{"kind":"conversation"}', { place: { kind: 'conversation' }, files: 0, all: false }); keys.push('rooms_seen') }
    }
    if (unknown) { for (const id of audience) missing.add(id); otherPlaces = true; keys.push('unknown') }
    // a chat that read rooms without saying which (this answer's, or the one that made an attached file): any room may be
    // in it, so a member with old answers hidden from them anywhere, or whose history is not worked out yet, is never
    // shown it either (a confirm would carry it past them)
    // (docs/decisions/20261208-share-hidden-message.md: still a hard stop, never a confirm)
    if (!hiddenWhy && roomsUnseen) { const rooms = hiddenRoomsOf(db, audience); if (rooms.size) hiddenWhy = { kind: 'unseen', rooms } }
    return { missing, places: [...places.values()].map((x) => (x.all && x.files > 0 && (x.place.kind === 'folder' || x.place.kind === 'mine') ? { ...x.place, files: x.files } : x.place)), otherPlaces, unknown, roomsUnseen, keys: keys.sort(), hidden: !!hiddenWhy, hiddenWhy, candidates, counted }
  }

  return { me, rules, people, reads, myFile, hashNow, placeOf, of }
}

/**
 * The check of one answer for one room, as `userId` sees it now. `answerPart`: the answer's part of the room message
 * (what the room gets: a cut answer's links past the cut are not in it). Everything about other people is ids inside the server; the result for the person is counts and the
 * places they may look themselves.
 */
export async function answerCheck(ctx: AppContext, userId: string, to: string | { people: readonly string[] }, chatId: string, messageId: string, answerPart: string, o: { own?: boolean; artifacts?: readonly string[] | null } = {}) {
  const db = ctx.db
  const roomId = typeof to === 'string' ? to : null
  // a team room or the everyone room: the members whose history is not worked out yet get it first (rooms/history.ts),
  // for at most DECIDE_HISTORY_MS; one still waiting makes it unsendable (`hidden` below)
  const target = roomId ? roomRow(db, roomId) : null
  if (roomId && target && historyRoom(db, target)) try { openHistories(ctx, { roomId, budgetMs: DECIDE_HISTORY_MS, within: true }) } catch (e) { ctx.log.warn('room history not opened', { err: e }) }
  // a disabled or deleted account still in the room reads nothing now: it misses every source and every file. A 1:1
  // chat not made yet (post_to_room to a teammate): the other person is the audience
  const audience = typeof to === 'string'
    ? (db.query('SELECT user_id FROM room_members WHERE room_id = ? AND user_id <> ? ORDER BY user_id').all(to, userId) as { user_id: string }[]).map((r) => r.user_id)
    : [...new Set(to.people)].filter((id) => id !== userId).sort()
  // a guest in the audience: what the answers read from skills/ counts too (withSkillReads)
  const sender = loadPrincipal(db, userId)
  // `own`: the text is the person's own paste (checkShare): the branch's reads are not in it, its links still are (A)
  const use = o.own ? { answers: [], files: [], other: [], known: true, roomsUnseen: false } : withSkillReads(db, branchUse(db, chatId, messageId), audience, sender ? instructionFiles(ctx.files, sender) : [])
  const onBranch = new Set(use.answers)
  // what the answer made beside the chat (its artifacts) goes with it as files: content of an answer on this branch, whose
  // reads `use` counts already (never for the person's own words: nothing the chat made is in them)
  // (`artifacts` null: post_to_room's own words, which carry nothing the chat made)
  const artifacts = o.own || o.artifacts === null ? [] : answerArtifacts(db, userId, chatId, messageId, o.artifacts ?? [], use.answers).map((a) => withVideoFile(ctx, userId, a))
  // the hash rule looks at what turns on this branch saved
  const pc = provenanceChecker(ctx, userId, audience, use.answers)
  const { me, rules, people, reads, myFile, hashNow } = pc
  const fx = ctx.files.fx
  /** the team folder I may list now at `link` (the app opens such a link on the files screen) */
  const myFolder = (link: string): { rel: string; segs: string[] } | null => {
    if (!me) return null
    try {
      const a = authorize(fx, rules, me, link, 'list')
      return a.st?.isDirectory() && a.segs.length && !a.segs.some((x, i) => badSegment(x) !== null || hiddenEntry(x, i)) ? { rel: a.rel, segs: a.segs } : null
    } catch { return null }
  }

  // ---- A. the linked files ----
  const rows: Row[] = []
  const seenRel = new Set<string>()
  /** every link of the answer (as answerFilePaths names it) that is a file I may open now, and its actual path: the
   * links an attached copy stands for (two links may name one file) */
  const linkRel = new Map<string, string>()
  const links = answerFilePaths(answerPart, ANSWER_SHARE_FILES_MAX + 1)
  // more links than rows: the rest is one row nothing is told about (everyone else counted), so nothing goes unasked
  const more = links.length > ANSWER_SHARE_FILES_MAX
  for (const link of more ? links.slice(0, ANSWER_SHARE_FILES_MAX - 1) : links) {
    const f = myFile(link)
    const dir = f ? null : myFolder(link)
    const at = f ?? dir
    if (!at) { rows.push({ link, rel: null, name: '', size: 0, unable: audience, attach: 'hidden' }); continue }
    if (f) linkRel.set(link, f.rel)
    if (seenRel.has(at.rel)) continue
    seenRel.add(at.rel)
    // a folder: who may list it; it is never attached
    const unable = audience.filter((id) => (f ? !reads(id, at.segs) : !(people.get(id) && rules.canList(people.get(id)!, at.segs))))
    const size = f?.size ?? 0
    rows.push({ link, rel: at.rel, name: at.segs[at.segs.length - 1]!, size, unable, attach: !unable.length || !f ? 'no' : size > SMALL_UPLOAD_MAX ? 'too_big' : 'yes' })
  }
  if (more) rows.push({ link: '', rel: null, name: '', size: 0, unable: audience, attach: 'hidden' })
  /** what the switches start as: the files that may go, the first ROOM_FILES_MAX */
  const offered = rows.filter((r) => r.attach === 'yes').slice(0, ROOM_FILES_MAX).map((r) => r.rel!)

  // ---- B. where the content came from ----
  // an AI-made file that may be attached: what the turn that made it used (only when that turn is not on this branch,
  // whose own use is counted already); looked up once per file, for the files that go. Only a turn of my own chats:
  // another person's chat is never read here (what it used would tell me who they talk to); their file's row already
  // counts who would see it. My own confidential chat counts as not known
  const makers = new Map<string, Promise<BranchUse | null>>()
  const makerOf = (rel: string) => {
    let p = makers.get(rel)
    if (!p) {
      p = (async () => {
        const sha = await hashNow(rel)
        if (!sha) return null
        const ev = db.query(`SELECT e.turn_id, t.message_id, m.chat_id, c.user_id FROM file_events e JOIN turns t ON t.id = e.turn_id JOIN messages m ON m.id = t.message_id
          JOIN chats c ON c.id = m.chat_id WHERE e.path = ? AND e.sha256 = ? AND e.action IN ('create','update') ORDER BY e.id DESC LIMIT 1`).get(rel, sha) as { turn_id: string; message_id: string; chat_id: string; user_id: string } | null
        return !ev || ev.user_id !== userId || onBranch.has(ev.message_id) ? null : branchUse(db, ev.chat_id, ev.message_id)
      })()
      makers.set(rel, p)
    }
    return p
  }

  /** The provenance when `attached` (team paths) go with the message (once per choice). */
  const provs = new Map<string, Promise<Prov>>()
  const provenance = (attached: ReadonlySet<string>): Promise<Prov> => {
    const k = [...attached].sort().join('\n')
    return provs.get(k) ?? provs.set(k, provenanceOf(attached)).get(k)!
  }
  const provenanceOf = async (attached: ReadonlySet<string>): Promise<Prov> => {
    const made = await Promise.all([...attached].map(makerOf))
    const uses: BranchUse[] = [use, ...made.filter((u): u is BranchUse => !!u)]
    const leftOut = new Set([...attached, ...rows.filter((r) => r.rel && attached.has(r.rel)).map((r) => r.link)])
    const p = await pc.of(uses, leftOut)
    // for the message: every source its uses had (covered files too: a later member is judged on what they may read),
    // the files that go with it as their places, the paths it links to as names
    const kept: AnswerScopeKept = {
      sources: [...p.candidates, ...uses.flatMap((u) => u.files.map((f) => sourceOf(db, rules, f.path))), ...[...attached].map((rel) => sourceOf(db, rules, rel)),
        ...rows.filter((r) => r.rel).map((r): ReadSource => ({ type: 'name', path: r.rel! }))],
      unknown: p.unknown || p.roomsUnseen || rows.some((r) => r.rel === null),
    }
    return { missing: p.missing, places: p.places, otherPlaces: p.otherPlaces, unknown: p.unknown, keys: p.keys, hidden: p.hidden, hiddenWhy: p.hiddenWhy, kept, counted: p.counted }
  }

  /** what an older client is told and sends back (`confirm`): nobody attached, so every row's people count */
  const peopleWithout = async (): Promise<number> => unablePeople({ audience, rows }, new Set(), await provenance(new Set()))

  return { audience, rows, offered, provenance, peopleWithout, linkRel, artifacts, userId, db: ctx.db, chatId }
}

/** An artifact that goes with a shared answer as a file: the version the answer made (or the newest on its branch), the
 * name its file gets. */
export interface ShareArtifact { id: string; key: string; type: ArtifactType; name: string
  /** a promo video's rendered MP4 (the server's own file): it goes instead of the page, under its own name */
  video?: string
  /** a promo video whose MP4 this server can render and has not yet: it is rendered when the message goes (QA TC-v2f-A4:
   * the room got "한빛 홍보 영상.html 50 KB", not a video); its page goes only if that render fails. `page`: the page's name */
  render?: { page: string } }
/** At most this many artifacts go with one message (each is one of the message's files). */
export const SHARE_ARTIFACTS_MAX = 3

/**
 * The artifacts that go with an answer sent to a room (QA TC-r2b-03: a promo video the answer made went nowhere, the room
 * got only the text): for each key, the newest version the answer itself made; and for `keys` (post_to_room's
 * `artifacts`, "post the video you made earlier") the newest version of that key made by an answer on its branch
 * (`branch`). Only versions made by the person's own turns (a shared chat's other members' artifacts never ride along);
 * at most SHARE_ARTIFACTS_MAX.
 */
export function answerArtifacts(db: Database, userId: string, chatId: string, messageId: string, keys: readonly string[], branch: readonly string[]): ShareArtifact[] {
  const ids = [...new Set([messageId, ...branch])]
  type R = { id: string; key: string; type: ArtifactType; title: string | null; language: string | null; message_id: string | null; version: number }
  // (and the person's own restores of a page in its panel, which no answer made: tools/artifact.ts restoreByPerson)
  const rows = db.query(`SELECT a.id, a.key, a.type, a.title, a.language, a.message_id, a.version FROM artifacts a LEFT JOIN messages m ON m.id = a.message_id
    LEFT JOIN turns t ON t.id = m.turn_id WHERE a.chat_id = ? AND ((a.message_id IN (${ids.map(() => '?').join(',')})
    AND (t.user_id = ? OR (t.id IS NULL AND EXISTS (SELECT 1 FROM chats c WHERE c.id = a.chat_id AND c.user_id = ?))))
    OR (a.message_id IS NULL AND a.asked_by = ?))
    ORDER BY a.key, a.version DESC`).all(chatId, ...ids, userId, userId, userId) as R[]
  const want = new Set(keys)
  const out: ShareArtifact[] = []
  const seen = new Set<string>()
  // the answer's own first (its newest version of each key), then the keys asked for (newest on the branch)
  for (const own of [true, false]) {
    for (const r of rows) {
      if (seen.has(r.key) || (own ? r.message_id !== messageId : !want.has(r.key))) continue
      seen.add(r.key)
      out.push({ id: r.id, key: r.key, type: r.type, name: artifactFileName(r) })
    }
  }
  return out.slice(0, SHARE_ARTIFACTS_MAX)
}

/** A promo video with its MP4 rendered goes as that file (it plays in the room as a video), named as the MP4 is; else
 * as its page. */
function withVideoFile(ctx: AppContext, userId: string, a: ShareArtifact): ShareArtifact {
  if (a.key !== PROMO_ARTIFACT_KEY) return a
  try { const f = promoVideoFile(ctx, userId, a.id); return { ...a, name: f.name, video: f.abs } } catch { /* not rendered */ }
  if (!mp4Available(ctx)) return a
  try {
    // started now, when the person first sees the confirm, so the MP4 is usually there by their yes (the queue renders
    // one at a time on the server: review of #363)
    // (a render that failed is not started again by every look: the page goes, as the confirm then says)
    if (promoVideoInfo(ctx, userId, a.id).mp4.state === 'failed') return a
    const i = renderPromoVideo(ctx, userId, a.id)
    if (i.mp4.state === 'done') { const f = promoVideoFile(ctx, userId, a.id); return { ...a, name: f.name, video: f.abs } }
    const title = i.title.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'promo'
    return { ...a, name: `${title}.mp4`, render: { page: a.name } }
  } catch { return a }
}

/** how long the yes waits for an MP4 still rendering, before its check runs again (under the HTTP server's 120 s idle
 * limit; past it the page goes, and the result says so) */
const RENDER_WAIT_MS = 100_000
let renderPollMs = 1000
/** Tests poll faster (null: back to one second). */
export function setShareRenderPollForTests(ms: number | null) { renderPollMs = ms ?? 1000 }

/**
 * Before the yes is checked (shareAnswerToRoom with a key): wait, up to RENDER_WAIT_MS, for the MP4s of this answer's
 * promo videos that are rendering, so the check that follows sees them done. The check runs after the wait, so who is in
 * the room and what they may open are as they are when the message goes (review of #363).
 */
export async function waitForAnswerRenders(ctx: AppContext, userId: string, messageId: string): Promise<void> {
  if (!mp4Available(ctx)) return
  await waitForRenders(ctx, userId, (ctx.db.query('SELECT id FROM artifacts WHERE message_id = ? AND key = ? ORDER BY version DESC LIMIT 1').all(messageId, PROMO_ARTIFACT_KEY) as { id: string }[]).map((r) => r.id))
}

/** The same wait for these promo videos (post_to_room: the artifacts its check listed, before the yes is checked again). */
export async function waitForRenders(ctx: AppContext, userId: string, ids: readonly string[]): Promise<void> {
  if (!ids.length || !mp4Available(ctx)) return
  const until = Date.now() + RENDER_WAIT_MS
  for (const id of ids) {
    try {
      // (not started yet, a press that posts at once: started here; one that failed is not started again)
      if (promoVideoInfo(ctx, userId, id).mp4.state === 'none') renderPromoVideo(ctx, userId, id)
      while (promoVideoInfo(ctx, userId, id).mp4.state === 'rendering' && Date.now() < until) await Bun.sleep(renderPollMs)
    } catch { /* not this person's video: nothing to wait for */ }
  }
}

/** The artifact as it goes now: the MP4 when the render is done, else its page (`asPage`: a video that goes as its page,
 * which the result says). Never waits. */
export function renderedNow(ctx: AppContext, userId: string, a: ShareArtifact): ShareArtifact & { asPage?: true } {
  if (!a.render) return a
  try {
    if (promoVideoInfo(ctx, userId, a.id).mp4.state === 'done') { const f = promoVideoFile(ctx, userId, a.id); return { ...a, name: f.name, video: f.abs, render: undefined } }
  } catch (e) { ctx.log.warn('answer share: the promo video was not rendered', { err: e }) }
  return { ...a, name: a.render.page, render: undefined, asPage: true }
}

/** What goes into the room for an artifact: the MP4 found by the check (withVideoFile), else the artifact's page or text
 * as its file. */
function artifactSource(ctx: AppContext, userId: string, a: ShareArtifact): { name: string; src: { bytes: Uint8Array } | { abs: string } } {
  if (a.video) return { name: a.name, src: { abs: a.video } }
  const row = ctx.db.query('SELECT content FROM artifacts WHERE id = ?').get(a.id) as { content: string } | null
  if (!row) throw new HttpError('not_found')
  // (through the sender's redactor, as the answer's text is: a stored connection secret never reaches the room)
  return { name: a.name, src: { bytes: new TextEncoder().encode(redactorFor(ctx, userId).hide(row.content)) } }
}


export type Check = Awaited<ReturnType<typeof answerCheck>>

/** The rooms where these people have old answers hidden from them, or a team room's or the everyone room's history
 * not worked out yet (rooms/history.ts): room id → which of them. */
function hiddenRoomsOf(db: Database, people: readonly string[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  const add = (roomId: string, userId: string) => (out.get(roomId) ?? out.set(roomId, new Set()).get(roomId)!).add(userId)
  for (const id of people) {
    for (const r of db.query('SELECT DISTINCT room_id FROM room_hidden_answers WHERE user_id = ?').all(id) as { room_id: string }[]) add(r.room_id, id)
    for (const r of db.query(`SELECT m.room_id FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ? AND ${HISTORY_ROOM_SQL('r')} AND r.archived_at IS NULL
      AND m.history_from_seq IS NULL AND m.visible_from_seq > 0`).all(id) as { room_id: string }[]) add(r.room_id, id)
  }
  return out
}

/** How many rooms the refusal names before "and N more" */
const HIDDEN_ROOMS_NAMED = 3

/**
 * The refusal of a share that would reach someone past old answers hidden from them (409 answer_share_hidden), in plain
 * words: which rooms (only rooms the sender is in now, by the title in their own sidebar; others are counted, never
 * named), how many of the people it goes to cannot see part of them (a count: who would tell their access, docs
 * "지난 대화"), and what to do. params: `why` ('read' | 'unseen'), `rooms` (the names, one a line), `moreRooms`, `people`.
 */
export function hiddenRefusal(db: Database, userId: string, why: HiddenWhy | null, locale: Locale): never {
  const names: string[] = []
  let more = 0
  const people = new Set<string>()
  for (const [roomId, ids] of why?.rooms ?? []) {
    for (const id of ids) people.add(id)
    const room = roomRow(db, roomId)
    if (room && names.length < HIDDEN_ROOMS_NAMED && db.query('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?').get(roomId, userId)) names.push(roomTitleFor(db, room, { user_id: userId }, locale))
    else more++
  }
  const sep = locale === 'ja' || locale === 'zh' ? '、' : ', '
  const listed = names.map((name) => tr('answerShareHiddenRoom', locale, { name })).join(sep)
  const rooms = !names.length ? tr('answerShareHiddenSomeRoom', locale) : more ? `${listed} ${tr('answerShareHiddenMore', locale, { n: String(more) })}` : listed
  const key = why?.kind === 'unseen' ? 'answerShareHiddenUnseen' : 'answerShareHidden'
  return fail('conflict', tr(key, locale, { rooms, n: String(Math.max(1, people.size)) }), { params: { reason: 'answer_share_hidden', why: why?.kind ?? 'read', rooms: names.join('\n'), moreRooms: more, people: people.size } })
}

/** The members who cannot open a linked file that does not go with the message, or see some of that material. */
const unablePeople = (c: { audience: readonly string[]; rows: readonly Row[] }, attached: ReadonlySet<string>, prov: Prov): number => {
  const ids = new Set(prov.unknown ? c.audience : prov.missing)
  for (const r of c.rows) if (!(r.rel && attached.has(r.rel))) for (const id of r.unable) ids.add(id)
  return ids.size
}

/** What a key names as the room: a 1:1 chat by its two people (rooms.dm_key), so the key of a card shown before the chat
 * was made (post_to_room to a teammate: keyRoomOfPair) is the key of the same state once it is made; any other room by
 * its id. */
export const keyRoomOf = (room: Pick<RoomRow, 'id' | 'kind' | 'dm_key'>): string => (room.kind === 'dm' && room.dm_key ? `dm:${room.dm_key}` : room.id)
/** keyRoomOf of the 1:1 chat of two people, made or not (Rooms.openDm's dm_key) */
export const keyRoomOfPair = (a: string, b: string): string => `dm:${[a, b].sort().join('|')}`

/** The key a "confirm" carries: what the person saw (never any id inside it can be read back). `roomId`: keyRoomOf. */
function confirmKeyOf(ctx: AppContext, userId: string, roomId: string, messageId: string, c: Check, prov: Prov): string {
  const state = JSON.stringify({
    v: 1, userId, roomId, messageId, members: c.audience,
    files: c.rows.map((r) => [r.rel ?? '', r.attach, r.unable]),
    sources: prov.keys,
    ...(c.artifacts.length ? { artifacts: c.artifacts.map((a) => a.id) } : {}),
  })
  return createHmac('sha256', confirmSecret(ctx)).update(state).digest('base64url')
}

/** The answer that goes: its message, its text (through the sender's redactor), and post_to_room's `artifacts` keys. */
export interface ShareAnswerText { messageId: string; content: string; artifacts?: readonly string[] }

export interface ShareAnswerInput { roomId: string; note?: string; confirm?: number; confirmKey?: string; attach?: string[]; threadRootId?: string; clientMessageId: string; plain?: boolean
  /** the app's first press: always "confirm", nothing posted yet (ShareAnswerToRoomBody.preview) */
  preview?: boolean
  /** post_to_room only (never from a request): the person's own paste in the text (chat/own-paste.ts) and the "@Name"s
   * of the people mentioned that the server put before it */
  pasted?: { head: string; text: string } }

/** The server's own line at the end of an API-engine answer about a step that failed (engine/api-honest.ts
 * failedStepsNote, chat/i18n.ts apiStepFailed / apiStepsFailed, in any language): a note to the person who asked, not
 * content for the room (QA TC-7238: it was posted to the room with the chart). */
const STEP_NOTE = new RegExp(`(?:^|\\n+)(?:${(['apiStepFailed', 'apiStepsFailed'] as const).flatMap((k) => Object.values(TEXT[k])).map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace('\\{names\\}', '[^\\n]{1,300}')).join('|')})\\s*$`)
export const withoutStepNote = (content: string): string => content.replace(STEP_NOTE, '')

/** POST /api/chats/:id/messages/:messageId/share-to-room. `chat` is the caller's own (routes/chats.ts ownChat: not a
 * room's AI session, not deleted) and `message` one of its messages. */
/** an answer's steps as stored (messages.steps), [] when unreadable */
const parseSteps = (raw: string | null | undefined): Step[] => { try { const v = JSON.parse(raw ?? '[]'); return Array.isArray(v) ? v as Step[] : [] } catch { return [] } }
/** did this answer's turn save a file, or make an artifact (what it made goes with it, so it is not only a failure note) */
const madeFiles = (db: Database, messageId: string): boolean => {
  const turns = turnsOf(db, [messageId])
  return !!db.query('SELECT 1 FROM artifacts WHERE message_id = ? LIMIT 1').get(messageId)
    || (turns.length > 0 && !!db.query(`SELECT 1 FROM file_events WHERE turn_id IN (${turns.map(() => '?').join(',')}) AND action IN ('create','update','upload') LIMIT 1`).get(...turns))
}

export async function shareAnswerToRoom(ctx: AppContext, userId: string, chat: ChatRow, message: MessageRow, b: ShareAnswerInput, locale: Locale): Promise<ShareAnswerToRoomResult> {
  if (message.role !== 'assistant') fail('validation', tr('answerShareNotReady', locale), { fields: { 'params.messageId': 'not an answer' } })
  const content = withoutStepNote(redactorFor(ctx, userId).hide(message.content ?? ''))
  if (message.status !== 'done' || !content.trim()) fail('conflict', tr('answerShareNotReady', locale), { params: { reason: 'answer_not_finished' } })
  // an answer that only reports that something failed (its last step failed, and it made no file) is a note to the person
  // who asked, never a post (QA TC-v2f-A3: "아직 아무것도 공유되지 않았습니다 … " went to a room of 4 under their name)
  if (answerEndsInFailure(parseSteps(message.steps)) && !madeFiles(ctx.db, message.id)) fail('conflict', tr('answerShareFailed', locale), { params: { reason: 'answer_failed' } })
  // (the share button never carries a paste: that is post_to_room's alone)
  // (the person's own "Always allow" for room posts is final, Rule A: it goes at once as before, below)
  const alwaysPost = alwaysOn(ctx.db, userId, 'post_files') || alwaysOn(ctx.db, userId, 'post_to_room')
  // anything but the confirm's first look may post: an MP4 still rendering is waited for first, and everything is
  // checked after the wait (the confirm's first look starts the render: withVideoFile)
  if (!(b.preview && !alwaysPost && b.confirmKey === undefined && b.confirm === undefined)) await waitForAnswerRenders(ctx, userId, message.id)
  const p = await prepareShare(ctx, userId, chat.id, { messageId: message.id, content }, { ...b, pasted: undefined }, locale)
  if (p.status === 'sent') return p
  // the app's first press shows one confirm with what goes and who sees it, whatever is at stake (QA TC-v2f-A3, TC-f2-c04:
  // one click posted to a whole room, and a chart asked while an Excel file went without a word)
  if (b.preview && !alwaysPost && b.confirmKey === undefined && b.confirm === undefined) return { ...(await confirmOf(p.check, p.shown, p.key)), text: p.body.slice(p.at) } as ShareAnswerToRoomResult
  // the button's first press (no key yet): when what holds it back is only linked files the answer itself made, and
  // with them attached nobody misses anything, they go as copies with no dialog (docs/decisions/
  // 20261116-room-link-save-one-prompt.md, QA TC-3832: notes saved from the room's own link looked like "my files")
  if (p.applies && b.confirmKey === undefined && b.confirm === undefined && !b.attach?.length) {
    const auto = await madeHereOnly(ctx, chat.id, p)
    if (auto) {
      const choice = await shareChoice(ctx, userId, p, auto)
      if (choice.people === 0) return await sendShare(ctx, userId, p, { ...b, confirmKey: choice.key, attach: [...auto] }, locale)
    }
    // the person's own "Always allow" for room posts (Rule A, docs/decisions/20261116-always-allow-final-rule-a.md;
    // docs/decisions/20261120-send-to-room-who-can-see.md): their press is their own ask, so it goes at once, as the AI's
    // post_to_room does under the same choice. Links stay links; with "Always allow" for posts with their files
    // (post_files) the linked files the person may share go as copies (post_to_room's rule: a teammate's file never
    // does). The hard stops above stay (a confidential chat, an answer hidden from some member)
    const always = alwaysOn(ctx.db, userId, 'post_files') ? 'post_files' : alwaysOn(ctx.db, userId, 'post_to_room') ? 'post_to_room' : null
    if (always) {
      const shares = fileSharesOf(ctx)
      const mayShare = (rel: string) => { try { return shares.view(userId, rel, locale).canShare } catch { return false } }
      const copies = new Set(always === 'post_files' ? [...p.offered].filter(mayShare) : [])
      const choice = await shareChoice(ctx, userId, p, copies)
      return await sendShare(ctx, userId, p, { ...b, confirmKey: choice.key, attach: [...copies] }, locale, { always: true })
    }
  }
  return await sendShare(ctx, userId, p, b, locale)
}

/** The linked files some member cannot open, when every one of them may go as a copy and was written, as it is now, by
 * a turn of this answer's branch (the AI made it from what the branch read, which the provenance counts); else null. */
async function madeHereOnly(ctx: AppContext, chatId: string, p: PreparedShare): Promise<Set<string> | null> {
  const rows = p.check.rows.filter((r) => r.unable.length > 0)
  if (!rows.length || rows.some((r) => r.attach !== 'yes' || !r.rel)) return null
  const branch = branchUse(ctx.db, chatId, p.messageId)
  const turns = turnsOf(ctx.db, branch.answers)
  // paths the branch read (the provenance leaves an attached file's own path out, by path alone)
  const readHere = new Set(branch.files.map((f) => f.path))
  if (!turns.length) return null
  const out = new Set<string>()
  for (const r of rows) {
    const sha = await hashFile(path.join(ctx.files.fx.root, ...r.rel!.split('/'))).catch(() => null)
    if (!sha) return null
    // written new by this branch (a file there before, an edit of one, a copy, a move, a conflict copy, a file built from
    // other files or fetched: never, since their content did not come from what the branch read; review of #PR)
    const made = ctx.db.query(`SELECT e.id FROM file_events e WHERE e.path = ? AND e.sha256 = ? AND e.turn_id IN (${turns.map(() => '?').join(',')})
      AND ${WROTE_IT_SQL} ORDER BY e.id LIMIT 1`).get(r.rel!, sha, ...turns) as { id: number } | null
    if (!made) return null
    // nothing was at that path then: no event before it, or the last one removed the file (a delete; one there before
    // and since removed is another file)
    const prev = ctx.db.query("SELECT action FROM file_events WHERE path = ? AND id < ? AND action <> 'rejected' ORDER BY id DESC LIMIT 1").get(r.rel!, made.id) as { action: string } | null
    if (prev && prev.action !== 'delete') return null
    // a file deleted and written again at a path the branch read (review): its content may be the old file's
    if (prev && readHere.has(r.rel!)) return null
    // changed after it was written (an update by anyone since): not what the branch made
    if (ctx.db.query("SELECT 1 FROM file_events WHERE path = ? AND id > ? AND (sha256 IS NULL OR sha256 <> ?) LIMIT 1").get(r.rel!, made.id, sha)) return null
    out.add(r.rel!)
  }
  return out
}

/** One share, checked up to the question whether it may go: the room and me, the message it becomes (`body`, where the
 * answer starts and whether it was cut), the check of what it links to and used, and the key of what a "confirm" shows
 * with the files offered (`key`). `applies`: something is at stake for some member (a "confirm" first). */
export interface PreparedShare {
  status: 'prepared'
  room: RoomRow; me: RoomMemberRow; messageId: string
  body: string; at: number; cut: boolean
  check: Check
  /** the files the switches start as (the ones that may go) and the provenance with them attached */
  offered: ReadonlySet<string>; shown: Prov
  applies: boolean; key: string
  /** post_to_room's own_words: the text is the person's own message, with no AI-answer quote (no answer_at) */
  plain?: boolean
}

/** A share checked for a 1:1 chat that is not made yet (preparePendingDm): what shareChoice needs; `room.id` is the
 * key's name for the pair (keyRoomOfPair). */
export type PendingShare = Omit<PreparedShare, 'room' | 'me'> & { room: { id: string }; otherId: string }

/**
 * The checks of "대화방에 보내기" up to the question whether it may go, for an answer of the person's own chat: the button
 * (a finished answer, shareAnswerToRoom) and the AI's post_to_room (the running answer and the text it wrote,
 * chat/post-to-room.ts) go through the same. `answer.content` is what goes, already through the sender's redactor. In
 * order: a confidential conversation; a room I am in (404 like one that does not exist); the same clientMessageId again
 * (the first message: 'sent', nothing checked or counted again); the thread's first message; the sending budget (and one
 * more for every LINKS_PER_TOKEN links); the check; an answer that used old answers hidden from some member (never sent).
 * `o.budget`: false only for post_to_room's 1:1 chat just made on the yes, whose check before it took the budget.
 */
export async function prepareShare(ctx: AppContext, userId: string, chatId: string, answer: ShareAnswerText, b: Pick<ShareAnswerInput, 'roomId' | 'note' | 'threadRootId' | 'clientMessageId' | 'plain' | 'pasted'>, locale: Locale, o: { budget?: boolean } = {}): Promise<PreparedShare | Extract<ShareAnswerToRoomResult, { status: 'sent' }>> {
  const db = ctx.db, rooms = roomsOf(ctx)
  // safe operations' 1A material stays in its conversation (like a team skill made from one, or the room's AI)
  if (confidentialChat(db, chatId)) fail('conflict', tr('answerShareConfidential', locale), { params: { reason: 'confidential' } })
  // a room I am in (not archived): anything else is 404, the same as a room that does not exist
  const { room, me } = rooms.mine(userId, b.roomId)
  // the same request again (a retry after it went): the first message, nothing checked or counted again
  const again = db.query(`SELECT ${MSG_COLS} FROM room_messages WHERE room_id = ? AND author_id = ? AND client_id = ?`).get(room.id, userId, b.clientMessageId) as RoomMessageRow | null
  if (again) {
    const m = messagesOut(db, [again], me)[0]!
    return { status: 'sent', message: m, cut: !!m.sharedAnswer?.cut }
  }
  // a reply in a thread: its first message before anything else (it may be gone since the question was asked)
  if (b.threadRootId !== undefined && !rooms.threadRootOf(room.id, b.threadRootId, me)) fail('conflict', tr('answerShareThreadRoot', locale), { params: { reason: 'thread_root' } })
  const r = await checkShare(ctx, userId, chatId, answer, b, room.id, keyRoomOf(room), locale, o.budget !== false)
  return { status: 'prepared', room, me, ...r }
}

/** The budget and the check of prepareShare, for a room (its id) or a 1:1 chat not made yet (its people): the message's
 * body, the check, and the key under `keyRoom` (keyRoomOf). */
async function checkShare(ctx: AppContext, userId: string, chatId: string, answer: ShareAnswerText, b: Pick<ShareAnswerInput, 'note' | 'plain' | 'pasted'>, to: string | { people: readonly string[] }, keyRoom: string, locale: Locale, budget = true) {
  const rooms = roomsOf(ctx)
  // from the sending budget first (429): asking who could not read what is no free probe; the message takes no more
  if (budget) rooms.takeSendToken(userId)
  // the person's own words (post_to_room's own_words): the text alone, no note, no quote; never cut (the tool refuses a
  // text too long for one message before any card)
  // (the AI's words about who may open something, true only in the chat: left out of the room's copy, dropWhoCanOpen)
  const { body, at, cut } = b.plain ? { body: answer.content.trim(), at: 0, cut: false } : answerShareBody(b.note, dropWhoCanOpen(answer.content), answerCutLine(locale))
  // and one more for every LINKS_PER_TOKEN links past the first: a row per file is a count per file, so an answer made to
  // link many paths costs as many sends
  const linkCount = answerFilePaths(body.slice(at), ANSWER_SHARE_FILES_MAX + 1).length
  if (budget) for (let n = LINKS_PER_TOKEN; n < linkCount; n += LINKS_PER_TOKEN) rooms.takeSendToken(userId)
  // the person's own words (own_words) that are a stretch of their own message here, as they wrote it (chat/own-paste.ts,
  // docs/decisions/20261118-dm-own-paste.md): nothing the chat read is in them, so what it read is not counted
  const own = !!b.plain && !!b.pasted && ownPaste(ctx.db, userId, answer.messageId, b.pasted.text) === b.pasted.text
    && body === (b.pasted.head ? `${b.pasted.head} ${b.pasted.text}` : b.pasted.text)
  // (own words carry nothing the chat made: no artifacts with them)
  const c = await answerCheck(ctx, userId, to, chatId, answer.messageId, body.slice(at), { own, ...(b.plain ? { artifacts: null } : answer.artifacts ? { artifacts: answer.artifacts } : {}) })
  const offered = new Set(c.offered)
  const shown = await c.provenance(offered)
  if (shown.hidden) hiddenRefusal(ctx.db, userId, shown.hiddenWhy, locale)
  // (a room with nobody else in it: nobody to miss anything)
  const applies = c.audience.length > 0 && (c.rows.some((r) => r.unable.length > 0) || shown.missing.size > 0 || shown.unknown)
  const key = confirmKeyOf(ctx, userId, keyRoom, answer.messageId, c, shown)
  return { messageId: answer.messageId, body, at, cut, check: c, offered, shown, applies, key, ...(b.plain ? { plain: true } : {}) }
}

/**
 * prepareShare for a 1:1 chat with `otherId` that does not exist yet (post_to_room to a teammate with no 1:1 chat): the
 * same checks with the other person as the audience, and nothing made. The chat is made only after the person's yes
 * (Rooms.openDm); prepareShare then runs on it, and its key is this one's when nothing changed (keyRoomOf).
 */
export async function preparePendingDm(ctx: AppContext, userId: string, chatId: string, answer: ShareAnswerText, b: { otherId: string; note?: string; plain?: boolean; pasted?: ShareAnswerInput['pasted'] }, locale: Locale): Promise<PendingShare> {
  if (confidentialChat(ctx.db, chatId)) fail('conflict', tr('answerShareConfidential', locale), { params: { reason: 'confidential' } })
  const keyRoom = keyRoomOfPair(userId, b.otherId)
  const r = await checkShare(ctx, userId, chatId, answer, b, { people: [b.otherId] }, keyRoom, locale)
  return { status: 'prepared', room: { id: keyRoom }, otherId: b.otherId, ...r }
}

/** What a "confirm" would show for one choice of attached files, and its key: the AI's card (chat/post-to-room.ts) asks
 * once with both choices, each bound to the key of the line it shows. */
export async function shareChoice(ctx: AppContext, userId: string, p: PreparedShare | PendingShare, attached: ReadonlySet<string>): Promise<{ key: string; confirm: Extract<ShareAnswerToRoomResult, { status: 'confirm' }>; people: number; unableFiles: number; unableFilePeople: number }> {
  const prov = await p.check.provenance(attached)
  const key = confirmKeyOf(ctx, userId, 'kind' in p.room ? keyRoomOf(p.room) : p.room.id, p.messageId, p.check, prov)
  const confirm = await confirmOf(p.check, prov, key) as Extract<ShareAnswerToRoomResult, { status: 'confirm' }>
  // the linked files that do not go and some member cannot open, and how many members that is
  const left = p.check.rows.filter((r) => !(r.rel && attached.has(r.rel)) && r.unable.length > 0)
  return { key, confirm, people: unablePeople(p.check, attached, prov), unableFiles: left.length, unableFilePeople: new Set(left.flatMap((r) => r.unable)).size }
}

/**
 * The rest of "대화방에 보내기" once prepared: when something applies, the key the person said yes to (and the files they
 * chose) or an older client's number; nothing applies now: it goes at once (also after a "confirm"). Anything changed
 * since the key was made answers "confirm" again. `via`: 'ai' when the AI's post_to_room sent it (the audit row says so);
 * `confirmed`: the person said yes on a card that showed it (post_to_room's), confirmed even when nothing applied.
 * `mentions` / `mentionsAll`: only with `via: 'ai'` (the people the card named; Rooms.send keeps only room members).
 */
export async function sendShare(ctx: AppContext, userId: string, p: PreparedShare, b: Pick<ShareAnswerInput, 'confirm' | 'confirmKey' | 'attach' | 'threadRootId' | 'clientMessageId'>, locale: Locale, o: { via?: 'ai'; confirmed?: boolean; openedDm?: boolean; mentions?: readonly string[]; mentionsAll?: boolean; always?: boolean } = {}): Promise<ShareAnswerToRoomResult> {
  const rooms = roomsOf(ctx)
  const { room, check: c, shown, key, body, at, cut } = p
  let attach: string[] = []
  let people = 0
  let confirmed = false
  if (p.applies) {
    if (b.confirmKey !== undefined) {
      // only files of this answer that may go: nothing else of the team folder rides along
      const may = new Set(c.rows.filter((r) => r.attach === 'yes').map((r) => r.rel!))
      attach = [...new Set(b.attach ?? [])]
      if (attach.some((x) => !may.has(x))) {
        if (b.confirmKey === key) fail('validation', undefined, { fields: { 'body.attach': 'not a file of this answer that can be attached' } })
        // a file that could go before and cannot now (I lost access, it grew, it is gone): asked again
        return await confirmOf(c, shown, key, 'changed')
      }
      const chosen = new Set(attach)
      const mine = await c.provenance(chosen)
      if (mine.hidden) hiddenRefusal(ctx.db, userId, mine.hiddenWhy, locale)
      const mineKey = confirmKeyOf(ctx, userId, keyRoomOf(room), p.messageId, c, mine)
      // the key is for the line as it reads with the files I chose (turning a switch off can bring a file's place into
      // it, an attached AI-made file what made it): the same state with another line is asked again for that choice
      if (b.confirmKey !== mineKey) return b.confirmKey === key ? await confirmOf(c, mine, mineKey, 'choice') : await confirmOf(c, shown, key, 'changed')
      people = unablePeople(c, chosen, mine)
    } else if (b.confirm !== undefined) {
      // an older client: nothing attached; it goes when no more people are unable than it said yes to
      if (b.attach?.length) fail('validation', undefined, { fields: { 'body.attach': 'only with confirmKey' } })
      people = await c.peopleWithout()
      if (people > b.confirm) return await confirmOf(c, shown, key)
    } else return await confirmOf(c, shown, key)
    confirmed = true
  }
  // (nothing applies now, also after a "confirm": every member can open every link, so nothing needs to be attached)
  // the copies first (my read access checked again, the limits of an upload), then the message with them
  const files = roomFilesOf(ctx)
  const fileIds: string[] = []
  const copies: AttachedCopy[] = []
  try {
    for (const rel of attach) {
      const id = (await files.fromTeamFile(userId, room.id, rel)).id
      fileIds.push(id)
      copies.push({ file: id, path: rel, links: [...c.linkRel].filter(([, r]) => r === rel).map(([link]) => link) })
    }
    // what the answer made beside the chat (a video, a page): its files go with the message, or nothing goes (QA
    // TC-r2b-03: "sent" with the text alone, the video nowhere). A failure says which file could not be attached
    if (fileIds.length + c.artifacts.length > ROOM_FILES_MAX) fail('conflict', tr('answerShareArtifactFailed', locale, { name: c.artifacts[0]!.name }), { params: { reason: 'artifact_attach' } })
    let videoAsPage = false
    for (const listed of c.artifacts) {
      const a = renderedNow(ctx, userId, listed)
      if (a.asPage) videoAsPage = true
      try {
        const made = artifactSource(ctx, userId, a)
        fileIds.push((await files.fromMade(userId, room.id, made.name, made.src)).id)
      } catch (e) {
        ctx.log.warn('answer share: an artifact could not be attached', { err: e })
        // (why, in the words of the room's own refusals: the storage is full, the file is over the person's limit)
        const why = e instanceof HttpError && e.code === 'storage_full' ? 'storage_full' : e instanceof HttpError && e.code === 'payload_too_large' ? 'too_large' : 'other'
        fail('conflict', tr('answerShareArtifactFailed', locale, { name: a.name }), { params: { reason: 'artifact_attach', why } })
      }
    }
    // audited with the message (Rooms.send: room.answer_share); the copies and the links they stand for are kept with it
    const kept: AnswerScopeKept = { ...(await c.provenance(new Set(attach))).kept, ...(copies.length ? { attached: copies } : {}) }
    const m = rooms.send(userId, room.id, { body, mentions: o.via === 'ai' ? [...(o.mentions ?? [])] : [], ...(o.via === 'ai' && o.mentionsAll ? { mentionsAll: true } : {}), fileIds, clientMessageId: b.clientMessageId, threadRootId: b.threadRootId ?? null }, { locale }, { at, cut, people, confirmed: confirmed || o.confirmed === true, scope: JSON.stringify(kept), ...(o.via ? { via: o.via } : {}), ...(p.plain ? { plain: true } : {}), ...(o.openedDm ? { openedDm: true } : {}), ...(o.always ? { always: true } : {}) })
    return { status: 'sent', message: m, cut, ...(videoAsPage ? { videoAsPage: true as const } : {}) }
  } finally {
    // copies that did not go (a failure, or the same request sent twice at once): not left behind
    files.discardUnsent(userId, room.id, fileIds)
  }
}

/** The "confirm" answer: rows, the provenance line for the files that go (the ones offered, or the ones I chose), the
 * key; `reason` when it is asked again (something changed meanwhile, or my choice of files changed the line). For older
 * clients the count and the places with nothing attached. */
async function confirmOf(c: Check, prov: Prov, confirmKey: string, reason?: 'changed' | 'choice'): Promise<ShareAnswerToRoomResult> {
  const files: AnswerShareFile[] = c.rows.map((r) => (r.rel === null
    ? { name: '', missing: true, attach: 'hidden', unable: c.audience.length }
    : { name: r.name, path: r.rel, missing: false, attach: r.attach, unable: r.unable.length }))
  const people = prov.unknown ? c.audience.length : prov.missing.size
  const provenance: AnswerShareProvenance | null = people > 0 ? { people, places: prov.places, otherPlaces: prov.otherPlaces, ...(prov.unknown ? { unknown: true as const } : {}) } : null
  const hidden = c.rows.some((r) => r.rel === null)
  const none = await c.provenance(new Set())
  // the person picked the room and the answer themselves: the app sends at once (with the files offered) when nothing in
  // it is the floor (chat/explicit-send.ts), and shows Undo instead of this step (docs/decisions/20261123-do-then-undo.md).
  // Only on a first ask: one asked again (changed, or another choice of files) is always shown. Every file that would go
  // as a copy is the person's own (their folder), so nothing of a team folder rides along unseen
  // (never with a guest among the people who would see it: someone from outside the team, as post_to_room keeps)
  // (a chat of the person's own that never read anything another person wrote and nobody else wrote in: its answers are
  // their own work, whatever the scope can list; post-to-room.ts ownWorkOnly)
  const ownWork = ownWorkChat(c.db, c.chatId, c.userId, null, quotesOnBranch) && (c.db.query('SELECT user_id FROM chats WHERE id = ?').get(c.chatId) as { user_id: string } | null)?.user_id === c.userId
  // (only where the scope cannot say what it read: a known source some member cannot see still takes the floor)
  const notKnown = prov.unknown || prov.otherPlaces || prov.keys.length !== (prov.counted?.length ?? 0)
  const direct = !reason && !hidden && ((ownWork && notKnown) || floorFree(prov, c.userId, () => false, new Set(), (id) => (c.db.query('SELECT user_id FROM chats WHERE id = ?').get(id) as { user_id: string } | null)?.user_id === c.userId)) && c.rows.every((r) => r.attach !== 'yes' || (!!r.rel && inOwnFolder(r.rel, c.userId)))
    && !c.audience.some((id) => isGuestUser(c.db, id))
  return {
    status: 'confirm', ...(direct ? { direct: true as const } : {}), people: Math.max(1, await c.peopleWithout()), places: none.places, otherPlaces: none.otherPlaces || hidden,
    files, provenance, confirmKey, ...(reason ? { reason } : {}), ...(c.artifacts.length ? { artifacts: c.artifacts.map((a) => ({ name: a.name })) } : {}),
  }
}
