// Which AI chats a person may find by their words, and where in them (docs/decisions/20261130-past-chat-search.md).
// One rule for the Trina list's search (GET /api/chats?q=, routes/chats.ts) and the AI's search_chats
// (chat/past-chats.ts): the parts below were moved out of the route unchanged.
//   chatWordPass   the chats (among those `where` allows) that hold every word, each word in the title or in one finished
//                  message (status <> 'streaming'), any of its forms (searchForms: a Korean particle, a verb's other
//                  form, an English ending). A pass per word, the longest first, after the first over the chats that held
//                  the words before: a rare word reads the messages of these chats once, never the whole team's (the
//                  review of #349 measured a pass over messages_fts at seconds for a common word; the trigram index also
//                  misses words of two syllables). That only narrows the query; whether a chat counts is found():
//   chatFinder     every word through the title, a person's message, or an answer not hidden from me (AnswerSight).
// search_chats adds what it gives (searchPastChats): the chats the person can open now (their history widened by every
// shared chat of a project they see, as that project's page lists them), never a confidential chat, a side chat of a
// room they left, the chat it runs in; and the messages that match, each hidden answer and hidden copy left out.
import type { Database } from 'bun:sqlite'
import { parseSearch, searchForms, searchWords } from '@mycel/shared'
import { formsWhere } from '../search-forms'
import { matchScore } from '../rooms/search'
import { isRoomMember } from '../rooms/store'
import { historyWhere } from './history-list'
import { notInternalChat } from './internal-chats'
import { isPeopleRow, isSharedRow } from './chat-audience'
import { CHAT_COLS, type ChatRow } from './store'
import { Audiences, severalAuthors } from './shared'
import { AnswerSight, type ChatHit } from './shared-answers'
import type { FileService } from '../files/service'

/** The SQL `where` (on `chats`, alias-free) narrowed to the chats that hold every word (`words`: each word's forms).
 * Returns the ids, or null when there is no word. */
export function chatWordPass(db: Database, where: readonly string[], args: readonly (string | number)[], words: readonly string[][]): string[] | null {
  if (!words.length) return null
  let ids: string[] | null = null
  const shortest = (fs: readonly string[]) => Math.min(...fs.map((l) => l.length))
  for (const fs of [...words].sort((a, b) => shortest(b) - shortest(a))) {
    const title = formsWhere('title', fs), content = formsWhere('m.content', fs), people = formsWhere('p.content', fs)
    // (a people message of the chat counts as a person's message: chat/people-messages.ts; a deleted one never)
    ids = (db.query(`SELECT id FROM chats WHERE ${where.join(' AND ')}${ids ? ' AND id IN (SELECT value FROM json_each(?))' : ''}
      AND (${title.sql} OR EXISTS (SELECT 1 FROM messages m WHERE m.chat_id = chats.id AND m.status <> 'streaming' AND ${content.sql})
        OR EXISTS (SELECT 1 FROM chat_people_messages p WHERE p.chat_id = chats.id AND p.deleted_at IS NULL AND ${people.sql}))`)
      .values(...args, ...(ids ? [JSON.stringify(ids)] : []), ...title.args, ...content.args, ...people.args) as [string][]).map((r) => r[0])
    if (!ids.length) break
  }
  return ids ?? []
}

/** found(): does a chat hold every word through its title, a person's message, or an answer not hidden from `me`?
 * `load` reads the hits of several chats at once (a page round's shared chats). */
export function chatFinder(db: Database, sight: AnswerSight, me: string, words: readonly string[][]) {
  const hitsOf = new Map<string, ChatHit[]>()
  const load = (chatIds: string[]) => {
    const want = chatIds.filter((id) => !hitsOf.has(id))
    if (!words.length || !want.length) return
    for (const id of want) hitsOf.set(id, words.map(() => ({ question: false, answers: [] })))
    // a word: any of its forms (search-forms.ts formsWhere)
    const conds = words.map((fs) => formsWhere('content', fs))
    // (people messages too, as a person's message; a comment under an answer (answer_id) only as that answer: hidden
    // from whoever the answer is hidden from)
    const rows = db.query(`SELECT chat_id, id, role, gate, ${words.map((_, i) => `w${i}`).join(', ')} FROM (SELECT chat_id, id, role, NULL AS gate, ${conds.map((c, i) => `${c.sql} AS w${i}`).join(', ')}
      FROM messages WHERE chat_id IN (SELECT value FROM json_each(?)) AND status <> 'streaming' AND (${conds.map((c) => c.sql).join(' OR ')})
      UNION ALL SELECT chat_id, id, 'people' AS role, answer_id AS gate, ${conds.map((c, i) => `${c.sql} AS w${i}`).join(', ')}
      FROM chat_people_messages WHERE chat_id IN (SELECT value FROM json_each(?)) AND deleted_at IS NULL AND (${conds.map((c) => c.sql).join(' OR ')}))`)
      .values(...conds.flatMap((c) => c.args), JSON.stringify(want), ...conds.flatMap((c) => c.args), ...conds.flatMap((c) => c.args), JSON.stringify(want), ...conds.flatMap((c) => c.args)) as unknown[][]
    for (const row of rows) {
      const hs = hitsOf.get(row[0] as string)!
      for (let i = 0; i < words.length; i++) {
        if (!row[i + 4]) continue
        if (row[2] === 'assistant') hs[i]!.answers.push(row[1] as string)
        else if (row[2] === 'people' && typeof row[3] === 'string') hs[i]!.answers.push(row[3])
        else hs[i]!.question = true
      }
    }
  }
  const chatHits = (chatId: string): ChatHit[] => {
    load([chatId])
    return hitsOf.get(chatId)!
  }
  const found = (r: Pick<ChatRow, 'id'>) => words.every((fs, i) => {
    const title = formsWhere('title', fs)
    if (db.query(`SELECT 1 FROM chats WHERE id = ? AND ${title.sql}`).get(r.id, ...title.args)) return true
    const hit = chatHits(r.id)[i]!
    if (hit.question) return true
    if (!hit.answers.length) return false
    const hidden = sight.withheld(r.id, me)
    return hit.answers.some((id) => !hidden.has(id))
  })
  return { load, found }
}

/** search_chats: how many of the newest matching chats are ranked (bounded: a large history is never sorted whole) */
export const PAST_CHATS_POOL = 300
/** matching messages of one chat read for its snippets, newest first */
const MESSAGES_PER_CHAT = 40

/** `role` 'people': a people message of a shared chat (to the people there, not to the AI) */
export interface PastChatMessage { id: string; role: 'user' | 'assistant' | 'people'; authorId: string | null; content: string; createdAt: string; score: number }
export interface PastChatHit { chat: ChatRow; messages: PastChatMessage[]; score: number; here: boolean }

export interface PastChatsInput {
  me: string
  /** the chat the search runs in: left out, and its project's chats rank first */
  chatId: string
  query?: string
  /** ISO times: messages from `from` on and before `to` */
  from?: string | null
  to?: string | null
  /** one project (already checked: the person sees it) */
  projectId?: string | null
  limit: number
}

/** The chats `me` can open now that hold the words (or, with none, the newest), best first, each with up to two of its
 * messages that match. Never a chat they cannot open (another person's private chat, admins too), one in the trash, a
 * server draft, a room's AI session, a confidential chat, a side chat of a room they are no longer in, the chat it runs
 * in; never an answer hidden from them, nor a hidden answer's copy. */
export function searchPastChats(db: Database, files: FileService, projectRow: (id: string) => { id: string; folder_path: string; trashed_with: string | null } | null, o: PastChatsInput): PastChatHit[] {
  const me = o.me
  const q = o.query?.trim() ?? ''
  const words = q ? searchWords(q).map((w) => searchForms(w)) : []
  const aud = new Audiences(db, files)
  const sight = new AnswerSight(db, files)
  // my history (hidden from my list too), and every shared chat of a team project: those of projects I do not see now
  // are left out below
  const h = historyWhere(db, me, { hidden: true })
  const where: string[] = [`(${h.sql} OR (room_id IS NULL AND ${notInternalChat(db)} AND deleted_at IS NULL AND shared_at IS NOT NULL AND project_id IS NOT NULL))`, 'id <> ?',
    // a chat a safe (1A) workflow worked in stays where it is
    'id NOT IN (SELECT chat_id FROM safe_ops_chats WHERE material != 0)',
    // a chat started from ⌘K "Ask Trina" whose only question is that find-a-chat ask (QA 2026-12-01): never its own hit
    "NOT (from_search = 1 AND (SELECT COUNT(*) FROM messages fs WHERE fs.chat_id = chats.id AND fs.role = 'user') <= 1)"]
  const args: (string | number)[] = [...h.args, o.chatId]
  if (o.projectId) { where.push('project_id = ?'); args.push(o.projectId) }
  if (o.from) { where.push('EXISTS (SELECT 1 FROM messages fm WHERE fm.chat_id = chats.id AND fm.created_at >= ?)'); args.push(o.from) }
  if (o.to) { where.push('EXISTS (SELECT 1 FROM messages tm WHERE tm.chat_id = chats.id AND tm.created_at < ?)'); args.push(o.to) }
  // shared chats of projects I do not see now: never (the pass leaves them out from the start); a guest: other people's
  // shared chats are never theirs (Audiences.seesChat)
  const projects = (db.query(`SELECT DISTINCT project_id FROM chats WHERE ${where.join(' AND ')} AND shared_at IS NOT NULL AND project_id IS NOT NULL`).values(...args) as [string][]).map((r) => r[0])
  const seen = projects.filter((id) => { const p = projectRow(id); return !!p && aud.sees(me, p as never) })
  where.push('(shared_at IS NULL OR project_id IN (SELECT value FROM json_each(?)))'); args.push(JSON.stringify(seen))
  if (aud.isGuest(me)) { where.push('(shared_at IS NULL OR user_id = ?)'); args.push(me) }
  const ids = chatWordPass(db, where, args, words)
  if (ids) { where.push('id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(ids)) }

  const { load, found } = chatFinder(db, sight, me, words)
  const sideOk = new Map<string, boolean>()
  const inSideRoom = (roomId: string) => {
    let v = sideOk.get(roomId)
    if (v === undefined) sideOk.set(roomId, (v = isRoomMember(db, roomId, me)))
    return v
  }
  const visible = (r: ChatRow) => {
    // a side chat holds its room's words: only while I am still in that room
    if (r.side_room_id && !inSideRoom(r.side_room_id)) return false
    if (!isSharedRow(r)) return !words.length || !severalAuthors(db, r.id) || found(r)
    if (isPeopleRow(r)) return aud.seesChat(me, r) && (!words.length || found(r))
    const p = projectRow(r.project_id!)
    return !!p && aud.seesChat(me, r) && (!words.length || found(r))
  }
  const pool: ChatRow[] = []
  let after: { u: string; id: string } | null = null
  const page = 100
  for (let round = 0; round < 50 && pool.length < PAST_CHATS_POOL; round++) {
    const w = [...where], a = [...args]
    if (after) { w.push('(updated_at < ? OR (updated_at = ? AND id < ?))'); a.push(after.u, after.u, after.id) }
    const rows = db.query(`SELECT ${CHAT_COLS} FROM chats WHERE ${w.join(' AND ')} ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...a, page) as ChatRow[]
    if (words.length) load(rows.filter(isSharedRow).map((r) => r.id))
    for (const r of rows) if (visible(r)) pool.push(r)
    const last = rows[rows.length - 1]
    if (!last || rows.length < page) break
    after = { u: last.updated_at, id: last.id }
  }
  const chosen = words.length ? pool : pool.slice(0, o.limit)

  const here = (db.query('SELECT project_id FROM chats WHERE id = ?').get(o.chatId) as { project_id: string | null } | null)?.project_id ?? null
  const parts = q ? parseSearch(q) : null
  const conds = words.map((fs) => formsWhere('content', fs))
  const range: string[] = [], rangeArgs: string[] = []
  if (o.from) { range.push('created_at >= ?'); rangeArgs.push(o.from) }
  if (o.to) { range.push('created_at < ?'); rangeArgs.push(o.to) }
  const now = Date.now()
  const hits: PastChatHit[] = []
  for (const r of chosen) {
    // what of this chat is hidden from me: only a chat others answered in can hide anything (found() reads the same)
    const hidden = isSharedRow(r) || severalAuthors(db, r.id) ? sight.withheld(r.id, me) : new Set<string>()
    const base = `chat_id = ? AND status <> 'streaming' AND withheld_copy = 0 AND content IS NOT NULL AND content <> ''${range.map((x) => ` AND ${x}`).join('')}`
    const rows = (conds.length
      ? db.query(`SELECT id, role, author_id, content, created_at, NULL AS answer_id FROM messages WHERE ${base} AND (${conds.map((c) => c.sql).join(' OR ')}) ORDER BY created_at DESC LIMIT ?`)
        .all(r.id, ...rangeArgs, ...conds.flatMap((c) => c.args), MESSAGES_PER_CHAT)
      : db.query(`SELECT id, role, author_id, content, created_at, NULL AS answer_id FROM messages WHERE ${base} AND role = 'user' ORDER BY created_at ASC LIMIT 1`).all(r.id, ...rangeArgs)) as { id: string; role: string; author_id: string | null; content: string; created_at: string; answer_id: string | null }[]
    // its people messages that match (never a deleted one), as a person's words; a comment under an answer hidden from me:
    // not mine to find (its answer_id, below)
    const prange = range.map((x) => ` AND ${x}`).join('')
    const people = conds.length
      ? db.query(`SELECT id, 'people' AS role, author_id, content, created_at, answer_id FROM chat_people_messages WHERE chat_id = ? AND deleted_at IS NULL AND content <> ''${prange} AND (${conds.map((c) => c.sql).join(' OR ')}) ORDER BY created_at DESC LIMIT ?`)
        .all(r.id, ...rangeArgs, ...conds.flatMap((c) => c.args), MESSAGES_PER_CHAT) as typeof rows
      : []
    const msgs = [...rows, ...people].filter((m) => (m.role === 'user' || m.role === 'assistant' || m.role === 'people') && !hidden.has(m.id) && !(m.answer_id && hidden.has(m.answer_id)))
      .map((m): PastChatMessage => ({ id: m.id, role: m.role as PastChatMessage['role'], authorId: m.author_id, content: m.content, createdAt: m.created_at, score: parts ? matchScore(m.content, parts, m.created_at, now) : 0 }))
      .sort((a, b) => b.score - a.score || b.createdAt.localeCompare(a.createdAt))
    // the title alone may hold the words: then the chat's first question stands for it
    if (!msgs.length && words.length) {
      const first = db.query(`SELECT id, role, author_id, content, created_at FROM messages WHERE ${base} AND role = 'user' ORDER BY created_at ASC LIMIT 1`).get(r.id, ...rangeArgs) as { id: string; role: string; author_id: string | null; content: string; created_at: string } | null
      if (first) msgs.push({ id: first.id, role: 'user', authorId: first.author_id, content: first.content, createdAt: first.created_at, score: 0 })
    }
    const titleScore = parts ? matchScore(r.title ?? '', parts, r.updated_at, now) / 2 : 0
    hits.push({ chat: r, messages: msgs.slice(0, 2), score: Math.max(msgs[0]?.score ?? 0, titleScore), here: !!here && r.project_id === here })
  }
  // this chat's project first, then the best match, then the newest
  hits.sort((a, b) => Number(b.here) - Number(a.here) || b.score - a.score || b.chat.updated_at.localeCompare(a.chat.updated_at))
  // the same words in a fork and the chat it came from (chat/fork.ts copies them): once, where they were used last
  const byUse = [...hits].sort((a, b) => b.chat.updated_at.localeCompare(a.chat.updated_at))
  const kept = new Set<string>()
  const drop = new Set<PastChatHit>()
  for (const hit of byUse) {
    if (!hit.chat.fork_of && !hits.some((x) => x.chat.fork_of === hit.chat.id)) continue
    const fresh = hit.messages.filter((m) => !kept.has(m.content.trim()))
    for (const m of hit.messages) kept.add(m.content.trim())
    if (hit.messages.length && !fresh.length) drop.add(hit)
    else hit.messages = fresh
  }
  return hits.filter((x) => !drop.has(x)).slice(0, o.limit)
}
