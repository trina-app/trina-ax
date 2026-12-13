// A chat's files follow the chat's people (docs/decisions/20261213-chat-files-follow-membership.md; plan
// docs/AGENTS/plan/20261213-0319-chat-files-follow-membership.md). The owner, 2026-12-13: when a chat is shared,
// everyone it is shared with opens every file of "이 채팅의 파일", wherever the file is and however the chat wrote it.
//
// The rule (read only, checked at every read, nothing stored):
//   in a chat shared with people (chat-audience.ts isPeopleRow), someone who sees the chat now (seesChatFiles) may READ
//   a team file the chat lists as its own, when
//     - an answer of the chat that is not hidden from them (shared-answers.ts withheldFrom) saved it (Message.files.saved,
//       not put in the trash since);
//     - the bytes there NOW are bytes this chat wrote: the file's current sha256 is the sha256 of a create or update at
//       that path by a turn of this chat, by the person whose answer listed it, whose answer is not hidden from the
//       reader, after the last delete at the path. So an edit on the Files screen, a restore of an older version, a
//       sync write, an upload after a delete, another chat's or a group member's write: not the chat's bytes, no read
//       (security review of #1451: the bytes are bound, not only the history). A delete ends the chat's hold on the path;
//     - the person who wrote it there still sees the chat and can still read the file (policy/authorize.ts as them):
//       the read is theirs, so it reaches exactly that one file, never a folder or another file.
//   Nothing else: no listing of their folder, no search, no versions, no writes (users/<id>/ is written only by its
//   owner: docs/decisions/20261121-share-chat-files.md "Why"). Someone taken out of the chat loses it at the next read;
//   whatever other access they have (a file share, a group folder) is the folder rules' own and stays.
//   A file uploaded to the chat from a computer is not read here: a first share copies those into the chat as chat
//   files (chat/chat-files.ts earlierUploads), which open through the chat's own route.
//
// Every lookup fails closed: an error is "no".
import fs from 'node:fs'
import type { Database } from 'bun:sqlite'
import type { AppContext } from '../context'
import { authorize } from '../policy/authorize'
import { loadPrincipal, type Principal } from '../policy/access'
import { hashOpen, openChecked } from '../team-files/place'
import { isPeopleRow, peopleAudience } from './chat-audience'
import { seesChatFiles } from './chat-files-access'
import { withheldFrom } from './shared-answers'

/** A team path as a link, a query or a tool argument writes it, in the form the chat's records keep: trimmed, NFC, no
 * "/" or "./" in front, no "/" at the end. */
export const grantKey = (p: string): string => p.trim().normalize('NFC').replace(/^(?:\.?\/)+/, '').replace(/\/+$/, '')

/** A path the chat may hand out: team-relative, no empty, "." or ".." part, no dot folder or dot file. */
const plainPath = (rel: string): boolean => {
  const segs = rel.split('/')
  return segs.length >= 2 && segs.every((s) => !!s && !s.startsWith('.'))
}

type ChatRow = { id: string; user_id: string; people_shared_at: string | null; project_id: string | null; deleted_at: string | null; room_id: string | null }
const chatRow = (db: Database, chatId: string) => db.query('SELECT id, user_id, people_shared_at, project_id, deleted_at, room_id FROM chats WHERE id = ?').get(chatId) as ChatRow | null

/** The paths the chat's answers saved (not put in the trash since), with the person whose answer it was; the answers in
 * `hidden` left out. */
function listed(db: Database, chatId: string, hidden: ReadonlySet<string>): Map<string, string> {
  const out = new Map<string, string>()
  const rows = db.query(`SELECT m.id, m.files, t.user_id AS writer FROM messages m JOIN turns t ON t.message_id = m.id AND t.chat_id = m.chat_id
    WHERE m.chat_id = ? AND m.role = 'assistant' AND m.files IS NOT NULL ORDER BY m.created_at, m.id`).all(chatId) as { id: string; files: string; writer: string }[]
  for (const m of rows) {
    if (hidden.has(m.id)) continue
    try {
      const f = JSON.parse(m.files) as { saved?: { path?: unknown; trashId?: unknown }[] }
      for (const s of Array.isArray(f?.saved) ? f.saved : []) {
        if (typeof s?.path !== 'string' || s.trashId) continue
        const rel = grantKey(s.path)
        if (plainPath(rel)) out.set(rel, m.writer)
      }
    } catch { /* none */ }
  }
  return out
}

/**
 * The team files the chat lists as its own, for `viewer` (who must see the chat): path → the person whose answer saved
 * it. The answers hidden from the viewer are left out. Not checked against the disk or the bytes yet (chatFileReader).
 * Empty for a chat not shared with people.
 */
export function chatTeamFiles(db: Database, rules: ReturnType<AppContext['files']['rules']>, chatId: string, viewer: string): Map<string, string> {
  const chat = chatRow(db, chatId)
  if (!chat || !isPeopleRow(chat) || !seesChatFiles(db, viewer, chatId)) return new Map()
  return listed(db, chatId, withheldFrom(db, rules, chatId, viewer))
}

/** The stats a check saw of a file, compared again when the file is read (the read must be the file that was hashed) */
export type SeenFile = { ino: number; size: number; mtimeMs: number; ctimeMs: number }
const seenOf = (st: fs.Stats): SeenFile => ({ ino: st.ino, size: st.size, mtimeMs: st.mtimeMs, ctimeMs: st.ctimeMs })
/** Is `st` still the file a check saw (inode, size, both times)? */
export const sameSeen = (a: SeenFile, st: Pick<fs.Stats, 'ino' | 'size' | 'mtimeMs' | 'ctimeMs'>): boolean =>
  a.ino === st.ino && a.size === st.size && a.mtimeMs === st.mtimeMs && a.ctimeMs === st.ctimeMs

/** sha256 of the file at `abs` as `st` saw it: one checked descriptor hashed off the event loop (place.ts hashOpen),
 * kept per (path, inode, size, times) */
const hashes = new Map<string, string>()
async function currentSha(abs: string, st: fs.Stats): Promise<string | null> {
  const k = `${abs}\0${st.ino}\0${st.size}\0${st.mtimeMs}\0${st.ctimeMs}`
  const hit = hashes.get(k)
  if (hit) return hit
  const { fd, st: now } = openChecked(abs, st)
  try {
    if (!sameSeen(seenOf(st), now)) return null
    const sha = await hashOpen(fd)
    // the file must not have changed while it was hashed
    if (!sameSeen(seenOf(st), fs.fstatSync(fd))) return null
    hashes.set(k, sha)
    if (hashes.size > 2000) hashes.delete(hashes.keys().next().value!)
    return sha
  } finally { fs.closeSync(fd) }
}

/** This chat's own writes at `rel` (see the head of this file) that `writer` made in an answer not in `hidden`, since
 * the last delete at the path: their sha256 and size. */
function chatWrites(db: Database, chatId: string, rel: string, writer: string, hidden: ReadonlySet<string>): { sha: string; size: number | null }[] {
  const rows = db.query(`SELECT e.sha256 AS sha, e.size AS size, t.message_id AS answer FROM file_events e JOIN turns t ON t.id = e.turn_id
    WHERE e.path = ? AND e.action IN ('create', 'update') AND e.sha256 IS NOT NULL AND e.user_id = ? AND t.chat_id = ? AND t.user_id = ?
      AND e.id > (SELECT COALESCE(MAX(d.id), 0) FROM file_events d WHERE d.path = ? AND d.action = 'delete')`).all(rel, writer, chatId, writer, rel) as { sha: string; size: number | null; answer: string | null }[]
  return rows.filter((r) => !!r.answer && !hidden.has(r.answer)).map((r) => ({ sha: r.sha, size: r.size }))
}

/** What a check found: the writer, the path, the bytes' sha256 and the stats they were hashed at */
export type ChatFileVia = { reader: Principal; rel: string; sha: string; seen: SeenFile }

/** The writer's file at `rel`, readable by them now, a regular file at exactly that path; with its stats. */
function writersFile(ctx: Pick<AppContext, 'db' | 'files'>, chatId: string, rel: string, writer: string): { p: Principal; abs: string; st: fs.Stats } | null {
  // the writer still sees the chat (taken out, or their account ended: their files leave with them)
  if (!seesChatFiles(ctx.db, writer, chatId)) return null
  const p = loadPrincipal(ctx.db, writer)
  if (!p) return null
  // they can read it now, and it is a file at exactly that path (a folder, a link elsewhere, another spelling: no)
  const r = authorize(ctx.files.fx, ctx.files.rules(), p, rel, 'read')
  if (!r.st?.isFile() || r.rel.normalize('NFC') !== rel) return null
  return { p, abs: r.abs, st: r.st }
}

/** One file of the chat checked as the rule says, for someone who does not see the answers in `hidden`. A size no write
 * of the chat had is refused before anything is read (no hash of a file the chat cannot have written). */
async function check(ctx: Pick<AppContext, 'db' | 'files'>, chatId: string, rel: string, writer: string, hidden: ReadonlySet<string>): Promise<ChatFileVia | null> {
  const f = writersFile(ctx, chatId, rel, writer)
  if (!f) return null
  const writes = chatWrites(ctx.db, chatId, rel, writer, hidden).filter((w) => w.size === f.st.size)
  if (!writes.length) return null
  const sha = await currentSha(f.abs, f.st)
  if (!sha || !writes.some((w) => w.sha === sha)) return null
  return { reader: f.p, rel, sha, seen: seenOf(f.st) }
}

/**
 * Whose read `viewer` borrows for the team file `path` through the chat `chatId`, the path as checked, the sha256 of the
 * bytes and the stats they were hashed at; null: not a file of that chat for them now (see the head of this file). The
 * caller reads exactly `rel` as `reader`, read only, and only if what it reads is still that file (sameSeen, or the
 * same sha256). The viewer's own access is the caller's first try; this is only for what that refuses.
 */
export async function chatFileReader(ctx: Pick<AppContext, 'db' | 'files'>, viewer: string, chatId: string, path: string): Promise<ChatFileVia | null> {
  try {
    if (typeof chatId !== 'string' || !chatId || typeof path !== 'string') return null
    const rel = grantKey(path)
    if (!plainPath(rel)) return null
    const db = ctx.db
    const chat = chatRow(db, chatId)
    if (!chat || !isPeopleRow(chat) || !seesChatFiles(db, viewer, chatId)) return null
    const hidden = withheldFrom(db, ctx.files.rules(), chatId, viewer)
    // the last answer the viewer sees that lists the path names whose file it is
    const writer = listed(db, chatId, hidden).get(rel)
    if (!writer || writer === viewer) return null
    return await check(ctx, chatId, rel, writer, hidden)
  } catch { return null }
}

/**
 * The Share dialog's one line, for the chat's creator: how many files of "이 채팅의 파일" the people it is (or is about
 * to be) shared with open. Team files: only those every one of its people now sees the answer of and the rule lets
 * them read now (the answers hidden from anyone in it left out; a file gone, or whose size no write of the chat had,
 * left out; nothing is hashed for the count). Chat files
 * (shared copies, files kept with the chat) and the computer uploads a first share copies into the chat count as they
 * are. Fails closed to 0.
 */
export function chatTeamFileCount(ctx: Pick<AppContext, 'db' | 'files'>, chatId: string, creator: string): number {
  try {
    const db = ctx.db
    const chat = chatRow(db, chatId)
    if (!chat || chat.user_id !== creator || chat.project_id || chat.room_id) return 0
    const rules = ctx.files.rules()
    // hidden from anyone among the chat's people now (a chat not shared yet: its records hide nothing from people it adds)
    const hidden = new Set<string>()
    if (isPeopleRow(chat)) for (const p of peopleAudience(db, chat)) for (const id of withheldFrom(db, rules, chatId, p)) hidden.add(id)
    // a file counts when it is there for its writer and its size is that of one of the chat's own writes (no file is
    // read for the count: the bytes themselves are checked when someone opens it)
    let n = 0
    for (const [rel, writer] of listed(db, chatId, hidden)) {
      try {
        const f = writersFile(ctx, chatId, rel, writer)
        if (f && chatWrites(db, chatId, rel, writer, hidden).some((w) => w.size === f.st.size)) n++
      } catch { /* not counted */ }
    }
    const seen = new Set<string>()
    const rows = db.query('SELECT id, attachments FROM messages WHERE chat_id = ?').all(chatId) as { id: string; attachments: string | null }[]
    for (const m of rows) {
      if (hidden.has(m.id)) continue
      try {
        for (const a of JSON.parse(m.attachments ?? '[]') as { id?: unknown; path?: unknown; source?: unknown; unavailable?: unknown }[]) {
          if (a?.unavailable || a?.source === 'team' || typeof a?.id !== 'string') continue
          if (a.source === 'chat' || (typeof a.path === 'string' && a.path)) seen.add(a.id)
        }
      } catch { /* none */ }
    }
    return n + seen.size
  } catch { return 0 }
}
