// A chat's files follow the chat's people (docs/decisions/20261213-chat-files-follow-membership.md; plan
// docs/AGENTS/plan/20261213-0319-chat-files-follow-membership.md). The owner, 2026-12-13: when a chat is shared,
// everyone it is shared with opens every file of "이 채팅의 파일", wherever the file is and however it got there.
//
// The rule (read only, checked at every read, nothing stored):
//   in a chat shared with people (chat-audience.ts isPeopleRow), someone who sees the chat now (seesChatFiles) may READ
//   a team file the chat lists as its own, when
//     - an answer of the chat that is not hidden from them (shared-answers.ts withheldFrom) saved it (Message.files.saved,
//       not put in the trash since), or a message of the chat carries it as an upload (users/<sender>/.attachments/
//       <chat id>/…, the work card's "sent from the computer");
//     - the chat wrote the file as it is now: since the newest 'create' at the path (the file that is there now), a turn
//       of this chat created or changed it (file_events). A file deleted and made again elsewhere at the same path, or
//       one that was there before and the chat never wrote, is not the chat's;
//     - the person who wrote it there still sees the chat and can still read the file (policy/authorize.ts as them):
//       the read is theirs, so it reaches exactly what they reach, never a folder or another file.
//   Nothing else: no listing of their folder, no search, no versions, no writes (users/<id>/ is written only by its
//   owner: docs/decisions/20261121-share-chat-files.md "Why"). Someone taken out of the chat loses it at the next read;
//   whatever other access they have (a file share, a group folder) is the folder rules' own and stays.
//
// Every lookup fails closed: an error is "no".
import type { Database } from 'bun:sqlite'
import type { AppContext } from '../context'
import { authorize } from '../policy/authorize'
import { loadPrincipal, type Principal } from '../policy/access'
import { isPeopleRow } from './chat-audience'
import { seesChatFiles } from './chat-files-access'
import { withheldFrom } from './shared-answers'

/** A team path as a link, a query or a tool argument writes it, in the form the chat's records keep: trimmed, NFC, no
 * "/" or "./" in front, no "/" at the end. */
export const grantKey = (p: string): string => p.trim().normalize('NFC').replace(/^(?:\.?\/)+/, '').replace(/\/+$/, '')

/** A path the chat may hand out: team-relative, no empty, "." or ".." part; a dot folder only as an upload's own
 * `.attachments` place. */
const plainPath = (rel: string): boolean => {
  const segs = rel.split('/')
  if (segs.length < 2 || segs.some((s) => !s || s === '.' || s === '..')) return false
  return segs.every((s, i) => !s.startsWith('.') || (s === '.attachments' && i === 2 && segs[0] === 'users'))
}

type ChatRow = { id: string; user_id: string; people_shared_at: string | null; project_id: string | null; deleted_at: string | null; room_id: string | null }

/**
 * The team files the chat lists as its own, for `viewer` (who must see the chat): path → the person whose read it is
 * (who wrote it there). The answers hidden from the viewer are left out. Not checked against the disk or the file's
 * history yet (chatFileReader does both for the one path asked). Empty for a chat not shared with people.
 */
export function chatTeamFiles(db: Database, rules: ReturnType<AppContext['files']['rules']>, chatId: string, viewer: string): Map<string, string> {
  const out = new Map<string, string>()
  const chat = db.query('SELECT id, user_id, people_shared_at, project_id, deleted_at, room_id FROM chats WHERE id = ?').get(chatId) as ChatRow | null
  if (!chat || !isPeopleRow(chat) || !seesChatFiles(db, viewer, chatId)) return out
  const hidden = withheldFrom(db, rules, chatId, viewer)
  const rows = db.query(`SELECT m.id, m.role, m.attachments, m.files, t.user_id AS writer FROM messages m
    LEFT JOIN turns t ON t.message_id = m.id AND t.chat_id = m.chat_id WHERE m.chat_id = ? ORDER BY m.created_at, m.id`).all(chatId) as { id: string; role: string; attachments: string | null; files: string | null; writer: string | null }[]
  for (const m of rows) {
    if (hidden.has(m.id)) continue
    if (m.role === 'assistant' && m.files && m.writer) {
      try {
        const f = JSON.parse(m.files) as { saved?: { path?: unknown; trashId?: unknown }[] }
        for (const s of Array.isArray(f?.saved) ? f.saved : []) {
          if (typeof s?.path !== 'string' || s.trashId) continue
          const rel = grantKey(s.path)
          if (plainPath(rel)) out.set(rel, m.writer)
        }
      } catch { /* none */ }
    }
    try {
      const atts = JSON.parse(m.attachments ?? '[]') as { path?: unknown; source?: unknown; unavailable?: unknown }[]
      for (const a of Array.isArray(atts) ? atts : []) {
        // an upload kept in its sender's folder for this chat; a team file someone pointed at is not the chat's, and a
        // chat file (source 'chat') opens through the chat's own route
        if (typeof a?.path !== 'string' || a.unavailable || (a.source !== undefined && a.source !== 'upload')) continue
        const rel = grantKey(a.path)
        const segs = rel.split('/')
        if (plainPath(rel) && segs[0] === 'users' && segs[2] === '.attachments' && segs[3] === chatId && segs.length > 4) out.set(rel, segs[1]!)
      }
    } catch { /* none */ }
  }
  return out
}

/** Did a turn of this chat write the file now at `rel` (see the head of this file)? An upload counts by its place. */
function chatWroteIt(db: Database, chatId: string, rel: string, writer: string): boolean {
  const segs = rel.split('/')
  if (segs[0] === 'users' && segs[1] === writer && segs[2] === '.attachments' && segs[3] === chatId) return true
  const born = db.query("SELECT MAX(id) AS id FROM file_events WHERE path = ? AND action = 'create'").get(rel) as { id: number | null } | null
  return !!db.query(`SELECT 1 FROM file_events WHERE path = ? AND id >= ? AND action IN ('create', 'update') AND user_id = ?
    AND turn_id IN (SELECT id FROM turns WHERE chat_id = ? AND user_id = ?) LIMIT 1`).get(rel, born?.id ?? 0, writer, chatId, writer)
}

/**
 * The person whose read `viewer` borrows for the team file `path` through the chat `chatId`, or null: not a file of
 * that chat for them now (see the head of this file). The caller reads the file as the returned principal and only
 * that file, read only. The viewer's own access is the caller's first try; this is only for what that refuses.
 */
export function chatFileReader(ctx: Pick<AppContext, 'db' | 'files'>, viewer: string, chatId: string, path: string): Principal | null {
  try {
    if (typeof chatId !== 'string' || !chatId || typeof path !== 'string') return null
    const rel = grantKey(path)
    if (!plainPath(rel)) return null
    const rules = ctx.files.rules()
    const writer = chatTeamFiles(ctx.db, rules, chatId, viewer).get(rel)
    if (!writer || writer === viewer) return null
    // the writer still sees the chat (taken out, or their account ended: their files leave with them)
    if (!seesChatFiles(ctx.db, writer, chatId)) return null
    if (!chatWroteIt(ctx.db, chatId, rel, writer)) return null
    const p = loadPrincipal(ctx.db, writer)
    if (!p) return null
    // they can read it now, and it is a file at exactly that path (a folder, a link elsewhere, another spelling: no)
    const r = authorize(ctx.files.fx, rules, p, rel, 'read')
    if (!r.st?.isFile() || r.rel.normalize('NFC') !== rel) return null
    return p
  } catch { return null }
}

/** How many files "이 채팅의 파일" lists that people the chat is shared with open through it (the Share dialog's one
 * line): the chat's team files for its creator, counted as listed (the dialog's line, not a check of each). */
export function chatTeamFileCount(ctx: Pick<AppContext, 'db' | 'files'>, chatId: string, creator: string): number {
  try {
    const db = ctx.db
    const chat = db.query('SELECT id, user_id, people_shared_at, project_id, deleted_at, room_id FROM chats WHERE id = ?').get(chatId) as ChatRow | null
    if (!chat || chat.user_id !== creator || chat.project_id || chat.room_id) return 0
    // counted as if shared now (a chat not shared yet lists the same files once it is)
    let n = 0
    const rows = db.query(`SELECT m.role, m.attachments, m.files FROM messages m WHERE m.chat_id = ?`).all(chatId) as { role: string; attachments: string | null; files: string | null }[]
    const seen = new Set<string>()
    for (const m of rows) {
      if (m.role === 'assistant' && m.files) {
        try { for (const s of (JSON.parse(m.files) as { saved?: { path?: unknown; trashId?: unknown }[] }).saved ?? []) if (typeof s?.path === 'string' && !s.trashId && plainPath(grantKey(s.path))) seen.add(`p:${grantKey(s.path)}`) } catch { /* none */ }
      }
      try {
        for (const a of JSON.parse(m.attachments ?? '[]') as { id?: unknown; path?: unknown; source?: unknown; unavailable?: unknown }[]) {
          if (a?.unavailable || a?.source === 'team') continue
          if (a?.source === 'chat' && typeof a.id === 'string') seen.add(`c:${a.id}`)
          else if (typeof a?.path === 'string' && a.path) seen.add(`p:${grantKey(a.path)}`)
        }
      } catch { /* none */ }
    }
    n = seen.size
    return n
  } catch { return 0 }
}
