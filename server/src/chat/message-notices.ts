// A new message in a chat shared with people tells the others (docs/decisions/20261122-shared-chat-new-message-notices.md,
// scenario QA TC-7406): the chat is a conversation, so a teammate's message there is told as a group chat's message in a
// room is (rooms/service.ts notify, docs/decisions/20261120-push-every-message.md): every person who sees the chat now
// (Audiences.ofChat: its creator, the people and groups it names; someone added later too) but its sender gets a notice
// of their own per message (chat_message_notices, migration 436): the unread number on the chat's row (Chat.unreadCount,
// chat/shared.ts chatView), the one count n, a push (push-service.ts SOURCES, the away rule and quiet hours as every
// push) and, in the desktop app, a notification and the room sound (chat.updated `notice`). Trina's answer to someone
// else is a notice too, for the unread number only: never pushed or rung (the asker has the finished notice,
// notifications/chat-answers.ts). "Mute this chat" (chat_mutes): no notices for that person there. Reading the chat
// (POST /api/chats/:id/seen) or writing in it reads them. Ids only: never a message's text or the chat's title in a row.
//
// Since Phase 3a (docs/decisions/20261210-shared-chat-group-chat.md "Rule, notices", migration 484) every shared chat
// follows the 대화방 room rules: a per-person level 'all' / 'mentions' / 'off' (chat_notify_levels; none: my room default
// 'none' → off, 'all' → all, else the chat's kind: a chat shared with people 'all', a project's chat 'mentions'; a
// stored mute is 'off'). Every message of someone else (a people message, a message to Trina) and Trina's answer to
// someone else make a notice for everyone who sees the chat (the bold row; no read count); the level decides the
// number and the ring: at 'all' every person's message rings and counts, at 'mentions' only one that mentions me (then
// the row counts all unread, as a room does), at 'off' nothing (quiet: no number, no push). Trina's answers never ring
// anyone but the asker. People messages' notices are in chat_people_notices (their source is a people message), read
// with chat_message_notices through the view chat_notices_all by every reader.
import type { Database } from 'bun:sqlite'
import { inQuietHours, plainLabel, type ChatNotifyLevel, type InboxNotification, type Locale } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { newId } from '../db'
import { teamTimeZone } from '../admin/settings'
import { getPreferences, getPreferencesOf, type Preferences } from '../notifications/preferences'
import { chatOpenFor } from '../notifications/chat-answers'
import { isPeopleRow, isSharedRow } from './chat-audience'
import { Audiences, messageView } from './shared'
import { answerHiddenFrom } from './shared-answers'
import type { ChatRow } from './store'
import { PUSH_FILE_WORDS, ROOM_WORDS } from '../notifications/text'
import { chatFilesOf } from './chat-files'
import { activeName, chatPlace, previewFiles, previewOf, pushPreview, unsafeForPush } from '../notifications/push-preview'
import { safeOpsEnabled } from '../safe-ops/runner'
import { confidentialChat } from '../safe-ops/confidential'
import { plainMarkdown } from '../rooms/inbox'
import { getChatRuntime } from './runtime'
import { quoteFor, quotePreview, type ReplyCols } from './reply-quote'
import { tr } from './i18n'
import { redactorFor } from '../integrations/connections/redact'
import { queueNoticeDm, slackDeliveryFor } from '../integrations/slack/notice-delivery'

type Kind = 'message' | 'answer'
/** A shared chat (a chat shared with people, or a project's shared chat): its people's messages and Trina's answers
 * tell the others, by each person's level (the room rules). A chat of one person tells nobody. */
export const isConversationRow = (r: Pick<ChatRow, 'shared_at' | 'project_id' | 'people_shared_at'>): boolean => isSharedRow(r)
/** My unread notices in one chat: how many, and whether one of them mentions me. */
export type Unread = { n: number; mention: boolean }
/** a notice that may ring now, per person: the message (the chat.updated `notice`); `mention`: it mentions them */
export type Ring = { messageId: string; mention?: boolean }
type ChatIds = Pick<ChatRow, 'id' | 'user_id' | 'shared_at' | 'project_id' | 'people_shared_at' | 'deleted_at' | 'room_id'>
type Notice = { id: string; user_id: string; chat_id: string; source_id: string; by_user: string | null; kind: Kind; read_at: string | null; suppressed: number; quiet: number; mention: number; source_kind: 'answer' | 'people' }
const noticeOf = (db: Database, id: string) => db.query('SELECT id, user_id, chat_id, source_id, by_user, kind, read_at, suppressed, quiet, mention, source_kind FROM chat_notices_all WHERE id = ?').get(id) as Notice | null

/** May a person's push for a message in a shared chat go now: outside quiet hours. Whether it is for them at all is
 * their level (levelFrom: the room default "nothing" is 'off' for a chat without a level of its own, as for a room). */
const mayRing = (p: Preferences, tz: string, now: number) => !inQuietHours(p.quietHours, tz, now)

/** The kind's level: a chat shared with people is a group chat ('all'); a project's chat is the project's room
 * ('mentions'). */
const kindLevel = (r: Pick<ChatRow, 'shared_at' | 'project_id' | 'people_shared_at'>): ChatNotifyLevel => (isPeopleRow(r) ? 'all' : 'mentions')
/** My level in a chat from what is stored: mine for the chat, else my room default ('none' → off, 'all' → all), else
 * the chat's kind (shared/src/api/room-alerts.ts roomLevel's rule). */
export function levelFrom(own: ChatNotifyLevel | null | undefined, prefs: Pick<Preferences, 'roomLevel'> | null | undefined, r: Pick<ChatRow, 'shared_at' | 'project_id' | 'people_shared_at'>): ChatNotifyLevel {
  if (own) return own
  if (prefs?.roomLevel === 'none') return 'off'
  if (prefs?.roomLevel === 'all') return 'all'
  return kindLevel(r)
}
/**
 * My own level, with an older build's mute: this build keeps chat_mutes in step with 'off' (setLevel), so where they
 * differ an older build (a rollback) muted or unmuted since. A mute row there with no 'off' here is 'off'; 'off' here
 * with no mute row (unmuted there) is back to the default. (security review of #1321: a mute set after a rollback.)
 */
export function withLegacyMute(level: ChatNotifyLevel | null, muted: boolean): ChatNotifyLevel | null {
  if (muted) return 'off'
  return level === 'off' ? null : level
}
const ownLevel = (db: Database, userId: string, chatId: string): ChatNotifyLevel | null => {
  const r = db.query('SELECT (SELECT level FROM chat_notify_levels WHERE chat_id = ?1 AND user_id = ?2) AS level, EXISTS (SELECT 1 FROM chat_mutes WHERE chat_id = ?1 AND user_id = ?2) AS muted').get(chatId, userId) as { level: ChatNotifyLevel | null; muted: number }
  return withLegacyMute(r.level, !!r.muted)
}
/** Where a level came from (Chat.notifyLevelSource), by the same rule as levelFrom. */
export type ChatNotifyLevelSource = 'own' | 'room_default' | 'kind_default'
export function levelSourceFrom(own: ChatNotifyLevel | null | undefined, prefs: Pick<Preferences, 'roomLevel'> | null | undefined): ChatNotifyLevelSource {
  if (own) return 'own'
  return prefs?.roomLevel === 'none' || prefs?.roomLevel === 'all' ? 'room_default' : 'kind_default'
}
/** My level in this chat now and where it comes from (Chat.notifyLevel, Chat.notifyLevelSource). */
export function levelWithSource(db: Database, userId: string, r: Pick<ChatRow, 'id' | 'shared_at' | 'project_id' | 'people_shared_at'>): { level: ChatNotifyLevel; source: ChatNotifyLevelSource } {
  const own = ownLevel(db, userId, r.id), prefs = getPreferences(db, userId)
  return { level: levelFrom(own, prefs, r), source: levelSourceFrom(own, prefs) }
}
/** My level in this chat now (own → room default → kind). */
export function levelOf(db: Database, userId: string, r: Pick<ChatRow, 'id' | 'shared_at' | 'project_id' | 'people_shared_at'>): ChatNotifyLevel {
  return levelFrom(ownLevel(db, userId, r.id), getPreferences(db, userId), r)
}
/** What my unread notices in a chat show at my level (shared/src/api/attention.ts roomCounts, the same rule): `bold` any
 * unread; `number` at 'all' every unread, at 'mentions' all of them once one mentions me, else none; 'off' is quiet
 * (no number, no bold, in no total). */
export function chatCounts(level: ChatNotifyLevel, u: Unread | null | undefined): { number: number; bold: boolean; mention: boolean; quiet: boolean } {
  const quiet = level === 'off'
  if (!u || u.n <= 0 || quiet) return { number: 0, bold: false, mention: false, quiet }
  return { number: level === 'mentions' && !u.mention ? 0 : u.n, bold: true, mention: u.mention, quiet }
}

/** "Mute this chat" ('off') and the level menu: mine only, null back to the default. 'off' reads what was unread there
 * (nothing more is told) and is kept in chat_mutes too, for an older build. */
export function setLevel(ctx: AppContext, userId: string, chatId: string, level: ChatNotifyLevel | null) {
  const db = ctx.db, at = new Date().toISOString()
  db.transaction(() => {
    if (level) db.query('INSERT INTO chat_notify_levels (chat_id, user_id, level, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(chat_id, user_id) DO UPDATE SET level = excluded.level, updated_at = excluded.updated_at').run(chatId, userId, level, at)
    else db.query('DELETE FROM chat_notify_levels WHERE chat_id = ? AND user_id = ?').run(chatId, userId)
    if (level === 'off') db.query('INSERT INTO chat_mutes (chat_id, user_id, created_at) VALUES (?, ?, ?) ON CONFLICT DO NOTHING').run(chatId, userId, at)
    else db.query('DELETE FROM chat_mutes WHERE chat_id = ? AND user_id = ?').run(chatId, userId)
  })()
  if (level === 'off') readChatNotices(ctx, userId, chatId)
}
/** "Mute this chat" / "Unmute" (older apps): 'off', or back to the default. */
export function setMuted(ctx: AppContext, userId: string, chatId: string, muted: boolean) {
  setLevel(ctx, userId, chatId, muted ? 'off' : null)
}

/** Someone no longer sees the chat (people-share.ts putChatAudience): their notices there, mute and level go. */
export function forgetChatNotices(db: Database, userId: string, chatId: string) {
  db.query('DELETE FROM chat_message_notices WHERE user_id = ? AND chat_id = ?').run(userId, chatId)
  db.query('DELETE FROM chat_people_notices WHERE user_id = ? AND chat_id = ?').run(userId, chatId)
  db.query('DELETE FROM chat_mutes WHERE user_id = ? AND chat_id = ?').run(userId, chatId)
  db.query('DELETE FROM chat_notify_levels WHERE user_id = ? AND chat_id = ?').run(userId, chatId)
}

/** My unread notices in this chat (chat/shared.ts chatView runs it for each shared chat of a list), in one read. */
export function unreadOf(db: Database, userId: string, chatId: string): Unread {
  const r = db.query(`SELECT COUNT(*) n, COALESCE(MAX(mention), 0) m FROM chat_notices_all WHERE user_id = ?1 AND chat_id = ?2 AND read_at IS NULL AND suppressed = 0`).get(userId, chatId) as { n: number; m: number }
  return { n: r.n, mention: r.m === 1 }
}

/** Everyone's unread notices in one chat, in two grouped reads through the unread partial indexes (runtime.ts
 * publishChat tells every viewer of a busy chat at once: no read per person). Someone without a row: nothing unread. */
export function unreadByUser(db: Database, chatId: string): Map<string, Unread> {
  const out = new Map<string, Unread>()
  const add = (rows: { user_id: string; n: number; m: number }[]) => {
    for (const r of rows) { const was = out.get(r.user_id); out.set(r.user_id, { n: (was?.n ?? 0) + r.n, mention: !!was?.mention || r.m === 1 }) }
  }
  add(db.query('SELECT user_id, COUNT(*) n, MAX(mention) m FROM chat_message_notices INDEXED BY chat_message_notices_unread_by_chat WHERE chat_id = ? AND read_at IS NULL AND suppressed = 0 GROUP BY user_id').all(chatId) as { user_id: string; n: number; m: number }[])
  add(db.query('SELECT user_id, COUNT(*) n, MAX(mention) m FROM chat_people_notices INDEXED BY chat_people_notices_unread_by_chat WHERE chat_id = ? AND read_at IS NULL AND suppressed = 0 GROUP BY user_id').all(chatId) as { user_id: string; n: number; m: number }[])
  return out
}

/** I had the chat on screen, or wrote in it: its notices are read and their pushes that still wait go. True when
 * something was unread (the caller tells my windows). Nobody else is told: no read count (as rooms). */
export function readChatNotices(ctx: AppContext, userId: string, chatId: string): boolean {
  const db = ctx.db
  const at = new Date().toISOString()
  const a = db.query('UPDATE chat_message_notices SET read_at = ? WHERE user_id = ? AND chat_id = ? AND read_at IS NULL RETURNING id').all(at, userId, chatId) as { id: string }[]
  const p = db.query('UPDATE chat_people_notices SET read_at = ? WHERE user_id = ? AND chat_id = ? AND read_at IS NULL RETURNING source_id').all(at, userId, chatId) as { source_id: string }[]
  if (!a.length && !p.length) return false
  if (a.length) db.query(`UPDATE chat_message_push_deliveries SET state = 'cancelled', lease_until = NULL WHERE state IN ('pending','sending')
    AND notification_id IN (SELECT id FROM chat_message_notices WHERE user_id = ? AND chat_id = ?)`).run(userId, chatId)
  if (p.length) {
    db.query(`UPDATE chat_people_push_deliveries SET state = 'cancelled', lease_until = NULL WHERE state IN ('pending','sending')
      AND notification_id IN (SELECT id FROM chat_people_notices WHERE user_id = ? AND chat_id = ?)`).run(userId, chatId)
  }
  return true
}

/**
 * The notices of one new message (a person's, to Trina or to the people) or answer, for everyone who sees the chat now
 * but `by` (and, for an answer, anyone it is hidden from), at every level (the bold row): quiet unless it
 * may ring at their level. Returns the people whose notice may ring now (the desktop app tells those: the chat.updated
 * `notice`). `mentions`: who the message mentions (kept by the send: people who see the chat now). Never throws: the
 * message is saved whether or not it is told.
 */
function note(ctx: AppContext, chat: ChatIds, source: { table: 'chat_message_notices' | 'chat_people_notices'; id: string }, by: string, how: Kind | 'scheduled', mentions: readonly string[] = [], under: string | null = null): Map<string, Ring> {
  // a scheduled run's answer (AB4): told as a main message is (its row kind 'message': the number, a push, the ring), with
  // the hidden-answer check of an answer, and no person as its writer (it is Trina's; the push says "a new message")
  const kind: Kind = how === 'answer' ? 'answer' : 'message'
  const answer = how !== 'message'
  const rings = new Map<string, Ring>()
  if (!isConversationRow(chat) || chat.deleted_at || chat.room_id) return rings
  try {
    const db = ctx.db
    const ids = new Audiences(db, ctx.files).ofChat(chat).filter((id) => id !== by)
    if (!ids.length) return rings
    // one read each for everyone (a project may have hundreds of people): who is active, their levels, their settings
    const list = JSON.stringify(ids)
    const active = new Set((db.query("SELECT id FROM users WHERE id IN (SELECT value FROM json_each(?)) AND status = 'active' AND deleted_at IS NULL").all(list) as { id: string }[]).map((r) => r.id))
    const levels = new Map((db.query('SELECT user_id, level FROM chat_notify_levels WHERE chat_id = ?').all(chat.id) as { user_id: string; level: ChatNotifyLevel }[]).map((r) => [r.user_id, r.level]))
    const muted = new Set((db.query('SELECT user_id FROM chat_mutes WHERE chat_id = ?').all(chat.id) as { user_id: string }[]).map((r) => r.user_id))
    const own = new Map(ids.map((uid) => [uid, withLegacyMute(levels.get(uid) ?? null, muted.has(uid))] as const).filter((x): x is readonly [string, ChatNotifyLevel] => !!x[1]))
    const prefs = getPreferencesOf(db, ids.filter((id) => active.has(id)))
    // people whose notices go to their Slack DM (integrations/slack/notice-delivery.ts): one that would ring is kept here
    // as a quiet record and goes to Slack instead (one place only)
    const slack = slackDeliveryFor(db, ids.filter((id) => active.has(id)))
    // an answer: who this one answer is hidden from, worked out before the write transaction from its own branch only
    // (shared-answers.ts answerHiddenFrom), never held inside the write
    // a comment under an answer (docs/decisions/20261211-comments-under-answers.md): nobody that answer is hidden from
    // hears of it (the comment is about what they cannot see)
    const hiddenFrom = answer || under ? answerHiddenFrom(db, ctx.files, chat.id, answer ? source.id : under!, ids.filter((uid) => active.has(uid))) : new Set<string>()
    const tz = teamTimeZone(db), now = Date.now(), at = new Date(now).toISOString()
    const mentioned = new Set(mentions)
    const insert = db.query(`INSERT INTO ${source.table} (id, user_id, event_type, source_id, chat_id, by_user, kind, created_at, suppressed, quiet, mention)
      VALUES (?, ?, 'chat.message', ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`)
    const told: string[] = []
    // the people a mention row was made for (listed in their Inbox, CHAT_MENTIONS): their windows read it again
    const listed: string[] = []
    db.transaction(() => {
      for (const uid of ids) {
        if (!active.has(uid)) continue
        if (hiddenFrom.has(uid)) continue
        const p = prefs.get(uid)
        const level = levelFrom(own.get(uid), p, chat)
        const mention = kind === 'message' && mentioned.has(uid)
        // the room rule: at 'all' every person's message rings, at 'mentions' one that mentions me, at 'off' nothing;
        // never an answer of Trina's to someone else; outside my quiet hours and with my room default not "nothing"
        const wouldRing = kind === 'message' && level !== 'off' && (level === 'all' || mention) && !!p && mayRing(p, tz, now)
        const toSlack = wouldRing && slack.has(uid)
        const ring = wouldRing && !toSlack
        const id = newId()
        // (Slack's: a ringing notice held back here, suppressed: no number, no push; given back to Trina, it rings)
        const r = insert.run(id, uid, source.id, chat.id, how === 'message' ? by : null, kind, at, toSlack ? 1 : 0, ring || toSlack ? 0 : 1, mention ? 1 : 0)
        if (r.changes && toSlack) queueNoticeDm(db, uid, 'chat', id, chat.id, at)
        if (r.changes && how === 'message' && level !== 'off') told.push(uid)
        if (r.changes && ring) rings.set(uid, { messageId: source.id, ...(mention ? { mention: true } : {}) })
        if (r.changes && mention && !toSlack) listed.push(uid)
      }
      // a person's message brings a chat I hid from my list back (as a room's message brings a hidden room back), so
      // its number is never out of sight; an answer of Trina's does not (one statement for everyone told)
      if (told.length) db.query('DELETE FROM chat_list_hidden WHERE chat_id = ? AND user_id IN (SELECT value FROM json_each(?))').run(chat.id, JSON.stringify(told))
    })()
    // no content in the signal (notifications/service.ts signal)
    for (const uid of listed) {
      try { ctx.services.realtime.publish(uid, { type: 'notice', data: { level: 'info', code: 'notifications.changed', message: '' } }) } catch { /* the next read has it */ }
    }
    return rings
  } catch (e) {
    ctx.log.warn('chat message notices deferred', { err: e })
    return rings
  }
}

/** The mentions a message to Trina keeps (messages.mentions, migration 484). */
const messageMentions = (db: Database, id: string): string[] => {
  const r = db.query('SELECT mentions FROM messages WHERE id = ?').get(id) as { mentions: string | null } | null
  try { const v = JSON.parse(r?.mentions ?? '[]') as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}

/** A person's message to Trina in a shared chat (runtime.ts createTurn, before its chat.updated). The sender has read
 * the chat now. */
export function noteSharedMessage(ctx: AppContext, chat: ChatIds, messageId: string, by: string): Map<string, Ring> {
  if (!isConversationRow(chat)) return new Map()
  try { readChatNotices(ctx, by, chat.id) } catch { /* the number goes with the next read */ }
  return note(ctx, chat, { table: 'chat_message_notices', id: messageId }, by, 'message', messageMentions(ctx.db, messageId))
}

/** A people message (chat/people-messages.ts sendPeople, after the sender read the chat). */
export function notePeopleMessage(ctx: AppContext, chat: ChatIds, peopleId: string, by: string, mentions: readonly string[], answerId: string | null = null): Map<string, Ring> {
  return note(ctx, chat, { table: 'chat_people_notices', id: peopleId }, by, 'message', mentions, answerId)
}

/** Trina's finished answer to `asker` (turn.ts announceEnd, before its chat.updated): the unread mark for the others.
 * A scheduled run's answer (`scheduled`; nobody asked it live: AB4, docs/decisions/20261123-ab4-asks-left.md) tells them
 * as a main message does (the number, a push and the desktop ring by their level), never anyone it is hidden from. */
export function noteSharedAnswer(ctx: AppContext, chat: ChatIds, answerId: string, asker: string, o: { scheduled?: boolean } = {}): Map<string, Ring> {
  return note(ctx, chat, { table: 'chat_message_notices', id: answerId }, asker, o.scheduled ? 'scheduled' : 'answer')
}

/** The notice's message is still there (a people message not deleted). */
function sourceThere(db: Database, n: Notice): boolean {
  if (n.source_kind === 'people') return !!db.query('SELECT 1 FROM chat_people_messages WHERE id = ? AND chat_id = ? AND deleted_at IS NULL').get(n.source_id, n.chat_id)
  return !!db.query('SELECT 1 FROM messages WHERE id = ? AND chat_id = ?').get(n.source_id, n.chat_id)
}

/** Asked before and after each send (push-service.ts SOURCES wanted, both tables): a person's message, unread, made
 * outside quiet hours and still outside them, the room default not "nothing", the person's level now still rings for it
 * ('all'; 'mentions' only a mention, so a project chat's mention rings; never 'off'), the message still there, the chat
 * still shared and still the person's to see. */
export function chatMessageWanted(ctx: AppContext, notificationId: string, now = Date.now(), o: { slack?: boolean } = {}): boolean {
  const n = noticeOf(ctx.db, notificationId)
  // `slack`: a notice kept quiet here because it goes to the person's Slack DM (integrations/slack/notices.ts): the
  // same rules but its suppressed mark, which is that very choice
  if (!n || n.kind !== 'message' || n.read_at || (n.suppressed && !o.slack) || n.quiet) return false
  const prefs = getPreferences(ctx.db, n.user_id)
  if (!mayRing(prefs, teamTimeZone(ctx.db), now)) return false
  const chat = ctx.db.query('SELECT id, shared_at, project_id, people_shared_at FROM chats WHERE id = ?').get(n.chat_id) as Pick<ChatRow, 'id' | 'shared_at' | 'project_id' | 'people_shared_at'> | null
  if (!chat || !isConversationRow(chat)) return false
  const level = levelFrom(ownLevel(ctx.db, n.user_id, n.chat_id), prefs, chat)
  if (level === 'off' || (level === 'mentions' && !n.mention)) return false
  if (!sourceThere(ctx.db, n)) return false
  return chatOpenFor(ctx, n.user_id, n.chat_id)
}

/** A tap opens the chat at that message while the person still sees it, ids only: /c/<chat>/m/<message> for a message
 * of the conversation, /c/<chat>/p/<people message> for a people message (its own id space: the app finds it among the
 * people messages, never as a branch of the conversation). */
export function chatMessagePath(ctx: AppContext, notificationId: string): string | null {
  const n = noticeOf(ctx.db, notificationId)
  return n && chatOpenFor(ctx, n.user_id, n.chat_id) ? `/c/${n.chat_id}/${n.source_kind === 'people' ? 'p' : 'm'}/${n.source_id}` : null
}

/** What a push opens (the service worker's signed-in fetch of the notice): the chat and the message while the person
 * still sees the chat; else nothing. */
export function chatMessageLink(ctx: AppContext, notificationId: string): { chatId: string; messageId: string } | null {
  const n = noticeOf(ctx.db, notificationId)
  return n && chatOpenFor(ctx, n.user_id, n.chat_id) ? { chatId: n.chat_id, messageId: n.source_id } : null
}

/** The Inbox row of a shared chat's notice, read now (listed: a mention of the reader, CHAT_MENTIONS in
 * notifications/service.ts; a push's signed-in fetch: any). While the reader still sees the chat: the chat and the
 * message (`people` for a people message, whose link is /c/<chat>/p/<id>), and for a mention who wrote it (while their
 * account is there), the chat's title (a stored connection secret of its creator hidden) and the message's first line
 * (null once it is deleted). The reader no longer sees the chat: no chat, no name, no title, no words. */
export function chatMessageNoticeOut(ctx: AppContext, row: { id: string; event_type: 'chat.message'; source_id: string; created_at: string; read_at: string | null }): InboxNotification {
  const base = { id: row.id, eventType: row.event_type, sourceId: row.source_id, code: row.event_type, createdAt: row.created_at, readAt: row.read_at, outcome: null }
  const n = noticeOf(ctx.db, row.id)
  if (!n || !chatOpenFor(ctx, n.user_id, n.chat_id)) return { ...base, chatId: null, link: null }
  const people = n.source_kind === 'people'
  const mention = !!n.mention && n.kind === 'message'
  const out: NonNullable<InboxNotification['chatMessage']> = { messageId: n.source_id, ...(people ? { people: true as const } : {}) }
  if (mention) {
    const c = ctx.db.query('SELECT user_id, title FROM chats WHERE id = ?').get(n.chat_id) as { user_id: string; title: string } | null
    const name = n.by_user ? activeName(ctx.db, n.by_user) : null
    const text = people
      ? (ctx.db.query('SELECT content FROM chat_people_messages WHERE id = ? AND chat_id = ? AND deleted_at IS NULL').get(n.source_id, n.chat_id) as { content: string } | null)?.content
      : (ctx.db.query("SELECT content FROM messages WHERE id = ? AND chat_id = ? AND role = 'user'").get(n.source_id, n.chat_id) as { content: string } | null)?.content
    // a confidential chat, or this server in safe operations: no words and no title, as a push's line has none
    // (push-preview.ts pushPreview); else the first line unless it holds a secret, a given password or code, or a stored
    // connection key of the writer's or the reader's (unsafeForPush)
    const closed = confidentialChat(ctx.db, n.chat_id)
    const hide = closed || safeOpsEnabled()
    const title = c && !closed ? plainLabel(redactorFor(ctx, c.user_id).hide(c.title || '')) : ''
    const line = text && !hide ? previewOf(text, 200) : ''
    const preview = line && !unsafeForPush(ctx, line, n.by_user, n.user_id) ? line : null
    Object.assign(out, { mention: true as const, name: name ? plainLabel(name, 80) : null, ...(name && n.by_user ? { byId: n.by_user } : {}), title: title || null, preview })
  }
  return { ...base, chatId: n.chat_id, link: 'chat', chatMessage: out }
}

/** A message's text with its quote as `reader` sees it now (reply-quote.ts: an answer hidden from them, a deleted one,
 * in their words), for a notice's or push's preview. */
function withQuote(ctx: AppContext, chatId: string, r: ReplyCols, text: string, reader: string, locale: Locale): string {
  if (!r.reply_kind && !r.reply_quote) return text
  try {
    const rt = getChatRuntime(ctx)
    const row = rt.store.chatRow(chatId)
    if (!row) return text
    let view: ReturnType<typeof messageView> | null = null
    const hidden = (id: string) => { if (view === null) view = messageView(rt, row, reader, locale); return view?.withheld?.(id) ?? false }
    const q = quoteFor(ctx.db, rt.store, chatId, r, reader, hidden)
    if (!q) return text
    const files = (f: { n: number; photos: boolean }) => (f.photos ? (f.n > 1 ? PUSH_FILE_WORDS.photos[locale].replace('{n}', String(f.n)) : PUSH_FILE_WORDS.photo[locale]) : f.n > 1 ? PUSH_FILE_WORDS.files[locale].replace('{n}', String(f.n)) : PUSH_FILE_WORDS.file[locale])
    return `↩ ${quotePreview(q, { withheld: tr('replyQuoteWithheld', locale), deleted: tr('replyQuoteDeleted', locale), files })}${text ? ` · ${text}` : ''}`
  } catch { return text }
}

/** The words a phone shows for this push (push-service.ts label; docs/decisions/20261124-push-preview-slack-rule.md):
 * who wrote (Trina for a scheduled run's answer) and where (the chat's title, a stored connection secret of its creator
 * hidden; else its project's name) as the title, and the message with its quote as the reader sees it
 * (notifications/push-preview.ts) as the line while the reader's preview is on. Only while the push would still go
 * (chatMessageWanted). null: the generic words stay. */
export function chatMessageLabel(ctx: AppContext, notificationId: string, locale: Locale, preview: boolean): { title: string; body: string | null; roomId: string } | null {
  const p = chatNoticeParts(ctx, notificationId, locale, preview)
  if (!p) return null
  const title = plainLabel(p.who && p.place ? `${p.who} · ${p.place}` : p.who || p.place, 120)
  return title ? { title, body: p.body, roomId: p.chatId } : null
}

/** The parts of a chat notice's words for its person (the push's title and line, and a Slack DM's,
 * integrations/slack/notices.ts): who wrote, where, the line (push-preview.ts: the reader's preview switch, never a
 * secret, never while safe operations are on or for a confidential chat, a quote as the reader sees it now), whether it
 * mentions them, and the message it is about. Only while the notice still holds (chatMessageWanted; `o.slack`: one held
 * back for Slack). null: not to be told. */
export function chatNoticeParts(ctx: AppContext, notificationId: string, locale: Locale, preview: boolean, o: { slack?: boolean } = {}): { who: string | null; place: string; body: string | null; mention: boolean; chatId: string; sourceId: string; sourceKind: 'answer' | 'people'; userId: string } | null {
  const n = noticeOf(ctx.db, notificationId)
  if (!n || !chatMessageWanted(ctx, notificationId, Date.now(), o)) return null
  const m = n.source_kind === 'people'
    ? ctx.db.query("SELECT 'people' AS role, content, attachments, reply_kind, reply_id, reply_quote FROM chat_people_messages WHERE id = ? AND chat_id = ? AND deleted_at IS NULL").get(n.source_id, n.chat_id) as { role: 'people'; content: string; attachments: string } & ReplyCols | null
    : ctx.db.query('SELECT role, content, attachments, reply_kind, reply_id, reply_quote FROM messages WHERE id = ? AND chat_id = ?').get(n.source_id, n.chat_id) as { role: 'user' | 'assistant'; content: string; attachments: string } & ReplyCols | null
  if (!m) return null
  // an answer of Trina's (a scheduled run's) may have become hidden from the reader since its notice was made (a place
  // it read that they no longer may): asked again now, as the chat does when it shows it
  if (m.role === 'assistant' && answerHiddenFrom(ctx.db, ctx.files, n.chat_id, n.source_id, [n.user_id]).has(n.user_id)) return null
  const who = n.by_user ? activeName(ctx.db, n.by_user) : m.role === 'assistant' ? ROOM_WORDS[locale].ai : null
  const place = chatPlace(ctx, n.chat_id, n.user_id, { preview, locale })
  if (!who && !place) return null
  // (a photo or a file sent alone, a reply or not: "Sent a photo", from its files below)
  const text = m.role === 'assistant' ? plainMarkdown(m.content) : m.content.trim() ? withQuote(ctx, n.chat_id, m, m.content, n.user_id, locale) : ''
  const body = pushPreview(ctx, { preview, text, files: previewFiles(m.attachments, (id) => { const f = chatFilesOf(ctx); return f.has(id) && f.kCarried({ id, chat_id: n.chat_id }) }), writer: n.by_user, reader: n.user_id, locale, chatId: n.chat_id })
  return { who, place, body, mention: n.mention === 1, chatId: n.chat_id, sourceId: n.source_id, sourceKind: n.source_kind, userId: n.user_id }
}
