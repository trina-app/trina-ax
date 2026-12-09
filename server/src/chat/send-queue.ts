// Messages a person sent while an answer runs, kept by the server per person and chat and sent by it when the answer
// ends (docs/decisions/20261207-server-send-queue.md). It replaced the browser's own queue (web/src/store/sendQueue.ts
// kept them in localStorage), so they follow the person to every device and no race between browsers decides the
// order in a shared chat.
//
// - What waits is only ever shown to its author: the `chat.queue` event goes to them alone, the others in a shared chat
//   see how many people wait (Chat.shared.waiting) and nothing else.
// - When the chat is free (an answer ended, a slot was let go, every SWEEP_MS), the person who has waited longest and
//   is not paused or editing goes: their waiting messages as ONE message (`combine`), through the same send as
//   POST /api/chats/:id/messages (the sender routes/chats.ts installs), as them.
// - An answer of theirs that stopped or failed pauses their messages ("Send now"), unless they pressed Stop with
//   queued/stop-sends first (Claude Code's Esc: what waits goes at once). Someone else's answer never pauses them.
import type { Database } from 'bun:sqlite'
import { MESSAGE_ATTACHMENTS_MAX, MESSAGE_TEXT_MAX, QUEUE_ITEMS_MAX, ROOM_MENTIONS_MAX, QUEUE_UPLOAD_MAX, type Attachment, type Locale, type ChatQueue, type MessageStatus, type QueuedMessage, type QueuedProvenance, type QueuePause } from '@mycel/shared/api'
import { HttpError } from '../http/errors'
import { tr } from './i18n'

/** how often chats with messages that may go are looked at (an end not confirmed yet, a page of the old kind ahead) */
export const SWEEP_MS = 3_000
/** an edit in progress holds the person's messages this long after it was last said */
export const EDITING_HOLD_MS = 90_000

/** One send as the person, through the route's own code (routes/chats.ts installs it). Throws an HttpError when the
 * send is refused. */
export interface QueueSend {
  userId: string
  chatId: string
  sessionId: string | null
  clientKind: string | null
  windowId: string | null
  body: { content: string; attachmentIds: string[]; clientMessageId: string; after?: string; timeZone?: string; prefill?: string; replyTo?: { kind: 'message' | 'people'; id: string }; mentions?: string[] }
}
export type QueueSender = (s: QueueSend) => Promise<unknown>

/** What the queue needs from the chat runtime (ChatRuntime; tests give their own). */
export interface QueueHost {
  db: Database
  /** a turn runs or waits in the chat */
  activeTurn(chatId: string): string | null
  /** the chat's earlier answer has ended but its engine's end is not confirmed yet */
  endingUnconfirmed(chatId: string): boolean
  /** to every window and device of one person */
  publishTo(userId: string, event: { type: 'chat.queue'; data: { chatId: string; queue: ChatQueue } }): void
  /** the chat changed for everyone who sees it (Chat.shared.waiting) */
  chatChanged(chatId: string): void
  /** someone of the pages from before this queue waits there ahead of `userId` (chat/shared-waiting.ts) */
  legacyAhead(chatId: string, userId: string): boolean
  log: { warn(msg: string, o?: Record<string, unknown>): void; info(msg: string, o?: Record<string, unknown>): void }
}

interface ItemRow { id: string; user_id: string; content: string; attachments: string; lead: string | null; provenance: string | null; after_id: string | null; time_zone: string | null; seq: number; held: number; created_at: string; reply_kind?: string | null; reply_id?: string | null; mentions?: string | null }
interface StateRow { chat_id: string; user_id: string; since: string; paused: string | null; error: string | null; stop_turn: string | null; session_id: string | null; client_kind: string | null; window_id: string | null; editing_until: number | null; sending_id: string | null; sending_ids: string | null }

const parseJson = <T>(s: string | null, fallback: T): T => { if (!s) return fallback; try { return JSON.parse(s) as T } catch { return fallback } }
const pauseOf = (v: string | null): QueuePause | null => (v === 'stopped' || v === 'error' || v === 'away' ? v : null)

/** The app's part of several messages sent as one: each one's base, or all of an app one (web lib/provenance.ts
 * combinedProvenance), as the send body says it (prefill / notTyped; nothing: all typed). */
export function combinedTyped(parts: readonly { content: string; provenance?: QueuedProvenance }[]): { prefill?: string } {
  const bases = parts.map((p) => (p.provenance?.kind === 'app' ? p.content : p.provenance?.kind === 'prefilled' ? p.provenance.base : '')).filter((b) => b.trim())
  return bases.length ? { prefill: bases.join('\n\n') } : {}
}

/**
 * The waiting messages that go out now, oldest first, as ONE message (texts joined by a blank line, attachments
 * together), as the browser did before (web lib/sendQueue.ts combine): messages that would take it past the attachment
 * or length limit stay for the next answer, the first always goes; messages under another `lead` (a side chat's other
 * thread or quote) go in the next one.
 */
export function combine(items: readonly QueuedMessage[]): { take: QueuedMessage[]; content: string; attachments: Attachment[] } {
  const take: QueuedMessage[] = []
  const attachments: Attachment[] = []
  const lead = items[0]?.lead
  // one quote per message: a message that quotes another goes in a send of its own kind (as a lead does)
  const reply = replyKey(items[0])
  let length = lead ? lead.length : 0
  for (const it of items) {
    if (it.lead !== lead || replyKey(it) !== reply) break
    const have = new Set(attachments.map((a) => a.id))
    const add = it.attachments.filter((a) => !have.has(a.id))
    const extra = it.content.trim() ? it.content.length + (length ? 2 : 0) : 0
    if (take.length && (attachments.length + add.length > MESSAGE_ATTACHMENTS_MAX || length + extra > MESSAGE_TEXT_MAX)) break
    take.push(it)
    attachments.push(...add)
    length += extra
  }
  const text = take.map((i) => i.content).filter((c) => c.trim()).join('\n\n')
  return { take, content: lead ? `${lead}\n\n${text}` : text, attachments }
}

const replyKey = (it: QueuedMessage | undefined) => (it?.replyTo ? `${it.replyTo.kind}:${it.replyTo.id}` : '')
/** What a combined send quotes and mentions: the first message's quote (they share it: combine), everyone mentioned. */
export function combinedReply(take: readonly QueuedMessage[]): { replyTo?: { kind: 'message' | 'people'; id: string }; mentions?: string[] } {
  // (at most a send's own limit: several messages' mentions together may pass it, and the send would be refused)
  const mentions = [...new Set(take.flatMap((i) => i.mentions ?? []))].slice(0, ROOM_MENTIONS_MAX)
  return { ...(take[0]?.replyTo ? { replyTo: take[0].replyTo } : {}), ...(mentions.length ? { mentions } : {}) }
}

/** The clientMessageId of a combined send: the same messages give the same id, so a send tried twice (a restart in
 * between) makes one message (the server answers a repeated id with the first result). */
export const combinedClientId = (take: readonly { id: string }[]) => `${take[0]!.id}.${take.length}`

/** A conflict that passes by itself (an answer still running or ending, someone else first): the same send is tried
 * again. Any other conflict (the chat turned confidential, a file a shared chat cannot take …) pauses with its reason. */
const PASSING_CONFLICTS = new Set([undefined, 'earlier_answer_ending', 'shared_chat_busy', 'shared_chat_next', 'chat_busy'])

export interface AddInput {
  id: string
  content: string
  attachments?: Attachment[]
  lead?: string
  provenance?: QueuedProvenance
  after?: string
  timeZone?: string
  upload?: boolean
  createdAt?: string
  replyTo?: { kind: 'message' | 'people'; id: string }
  mentions?: string[]
}
export interface From { sessionId: string | null; clientKind: string | null; windowId: string | null }

export class SendQueue {
  private sender: QueueSender | null = null
  /** chats whose send is on its way (one at a time per chat) */
  private sending = new Set<string>()
  private timer: ReturnType<typeof setInterval> | null = null
  private closed = false
  now: () => number = Date.now

  constructor(private host: QueueHost) {}

  /** routes/chats.ts: the send of POST /api/chats/:id/messages, as a person */
  setSender(s: QueueSender) { this.sender = s }

  start() {
    if (this.timer || this.closed) return
    this.timer = setInterval(() => this.sweep(), SWEEP_MS)
    ;(this.timer as { unref?: () => void }).unref?.()
  }
  stop() {
    this.closed = true
    if (this.timer) clearInterval(this.timer)
    this.timer = null
  }

  private get db() { return this.host.db }

  // ---------------- reading ----------------

  /** `userId`'s waiting messages in the chat, oldest first, as the API gives them (only ever to them) */
  view(chatId: string, userId: string): ChatQueue {
    const rows = this.db.query('SELECT * FROM chat_queued_messages WHERE chat_id = ? AND user_id = ? ORDER BY seq, created_at, id').all(chatId, userId) as ItemRow[]
    const st = this.state(chatId, userId)
    // only uploads of an old stored queue left: they wait for "Send now" ('away')
    const paused = !rows.length ? null : pauseOf(st?.paused ?? null) ?? (rows.every((r) => r.held) ? 'away' : null)
    return { chatId, items: rows.map(toItem), paused, ...(rows.length && st?.error ? { error: st.error } : {}) }
  }
  /** the messages a send is taking now (they cannot be edited or taken back meanwhile) */
  private inFlight(chatId: string, userId: string): Set<string> {
    const st = this.state(chatId, userId)
    return new Set(st?.sending_id ? parseJson<string[]>(st.sending_ids, []) : [])
  }
  private refuseInFlight(chatId: string, userId: string, itemId: string, locale: Locale) {
    if (this.inFlight(chatId, userId).has(itemId)) throw new HttpError('conflict', tr('queueSending', locale), { params: { reason: 'queue_sending' } })
  }
  private state(chatId: string, userId: string): StateRow | null {
    return this.db.query('SELECT * FROM chat_queued_state WHERE chat_id = ? AND user_id = ?').get(chatId, userId) as StateRow | null
  }
  private count(chatId: string, userId: string, o: { unheld?: boolean } = {}): number {
    return (this.db.query(`SELECT COUNT(*) n FROM chat_queued_messages WHERE chat_id = ? AND user_id = ?${o.unheld ? ' AND held = 0' : ''}`).get(chatId, userId) as { n: number }).n
  }

  /** People whose messages wait in the chat and will go by themselves (not paused), oldest place first. */
  waiting(chatId: string): string[] {
    const rows = this.db.query(`SELECT s.user_id FROM chat_queued_state s WHERE s.chat_id = ? AND s.paused IS NULL
      AND EXISTS (SELECT 1 FROM chat_queued_messages m WHERE m.chat_id = s.chat_id AND m.user_id = s.user_id AND m.held = 0) ORDER BY s.since, s.user_id`).all(chatId) as { user_id: string }[]
    return rows.map((r) => r.user_id)
  }
  /** Someone else's messages wait in the chat and go by themselves (a direct send of `userId` goes after them). */
  othersAhead(chatId: string, userId: string): boolean {
    return this.waiting(chatId).some((u) => u !== userId)
  }

  // ---------------- changes by the person ----------------

  /** One more waiting message (idempotent by id). Returns the queue as it is now. An upload of a browser's old stored
   * queue is held: it never goes by itself, only with "Send now", whatever else waits (up to QUEUE_UPLOAD_MAX in all);
   * the messages the person sends now count against QUEUE_ITEMS_MAX among themselves. */
  add(chatId: string, userId: string, m: AddInput, from: From): ChatQueue {
    const t = new Date(this.now()).toISOString()
    let changed = false
    this.db.transaction(() => {
      if (this.db.query('SELECT 1 FROM chat_queued_messages WHERE chat_id = ? AND user_id = ? AND id = ?').get(chatId, userId, m.id)) return
      const full = m.upload ? this.count(chatId, userId) >= QUEUE_UPLOAD_MAX : this.count(chatId, userId, { unheld: true }) >= QUEUE_ITEMS_MAX
      if (full) throw new HttpError('conflict', undefined, { params: { reason: 'queue_full' } })
      const n = this.count(chatId, userId, { unheld: true })
      const seq = ((this.db.query('SELECT MAX(seq) s FROM chat_queued_messages WHERE chat_id = ? AND user_id = ?').get(chatId, userId) as { s: number | null }).s ?? 0) + 1
      this.db.query(`INSERT INTO chat_queued_messages (chat_id, user_id, id, content, attachments, lead, provenance, after_id, time_zone, seq, held, created_at, updated_at, reply_kind, reply_id, mentions)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(chatId, userId, m.id, m.content, JSON.stringify(m.attachments ?? []), m.lead ?? null,
        m.provenance && m.provenance.kind !== 'typed' ? JSON.stringify(m.provenance) : null, m.after ?? null, m.timeZone ?? null, seq, m.upload ? 1 : 0, m.upload && m.createdAt ? m.createdAt : t, t,
        m.replyTo?.kind ?? null, m.replyTo?.id ?? null, m.mentions?.length ? JSON.stringify(m.mentions) : null)
      const st = this.state(chatId, userId)
      if (!st) {
        this.db.query('INSERT INTO chat_queued_state (chat_id, user_id, since, session_id, client_kind, window_id) VALUES (?,?,?,?,?,?)')
          .run(chatId, userId, t, from.sessionId, from.clientKind, from.windowId)
      } else if (!m.upload) {
        // a message added while an answer runs means "send when it is done" for everything not held: a pause ends
        this.db.query('UPDATE chat_queued_state SET paused = NULL, error = NULL, session_id = ?, client_kind = ?, window_id = ?, since = CASE WHEN ? = 0 THEN ? ELSE since END WHERE chat_id = ? AND user_id = ?')
          .run(from.sessionId, from.clientKind, from.windowId, n, t, chatId, userId)
      }
      changed = true
    })()
    if (changed) this.changed(chatId, userId)
    this.pump(chatId)
    return this.view(chatId, userId)
  }

  edit(chatId: string, userId: string, itemId: string, content: string, locale: Locale = 'en'): ChatQueue {
    this.refuseInFlight(chatId, userId, itemId, locale)
    // a message with nothing left in it could never be sent (SendMessageBody): take it back instead
    const row = this.db.query('SELECT attachments FROM chat_queued_messages WHERE chat_id = ? AND user_id = ? AND id = ?').get(chatId, userId, itemId) as { attachments: string } | null
    if (!row) throw new HttpError('not_found')
    if (!content.trim() && !parseJson<Attachment[]>(row.attachments, []).length) throw new HttpError('validation', undefined, { fields: { 'body.content': 'empty message' } })
    const r = this.db.query('UPDATE chat_queued_messages SET content = ?, updated_at = ? WHERE chat_id = ? AND user_id = ? AND id = ?').run(content, new Date(this.now()).toISOString(), chatId, userId, itemId)
    if (!r.changes) throw new HttpError('not_found')
    this.changed(chatId, userId)
    return this.view(chatId, userId)
  }

  remove(chatId: string, userId: string, itemId: string, locale: Locale = 'en'): ChatQueue {
    this.refuseInFlight(chatId, userId, itemId, locale)
    this.db.query('DELETE FROM chat_queued_messages WHERE chat_id = ? AND user_id = ? AND id = ?').run(chatId, userId, itemId)
    this.tidy(chatId, userId)
    this.changed(chatId, userId)
    this.pump(chatId)
    return this.view(chatId, userId)
  }

  /** "Send now": a pause ends (with `extra` added after them); they go at once when the chat is free. */
  sendNow(chatId: string, userId: string, extra: AddInput | null, from: From): ChatQueue {
    if (extra) this.add(chatId, userId, { ...extra, upload: false }, from)
    this.db.query('UPDATE chat_queued_state SET paused = NULL, error = NULL, editing_until = NULL WHERE chat_id = ? AND user_id = ?').run(chatId, userId)
    // the uploads held for this press go with them
    this.db.query('UPDATE chat_queued_messages SET held = 0 WHERE chat_id = ? AND user_id = ?').run(chatId, userId)
    this.changed(chatId, userId)
    this.pump(chatId)
    return this.view(chatId, userId)
  }

  /** an edit in progress holds the person's messages (null: it ended) */
  editing(chatId: string, userId: string, itemId: string | null) {
    const until = itemId ? this.now() + EDITING_HOLD_MS : null
    this.db.query('UPDATE chat_queued_state SET editing_until = ? WHERE chat_id = ? AND user_id = ?').run(until, chatId, userId)
    if (!itemId) this.pump(chatId)
  }

  /** The person is about to stop the running answer: when it has stopped, what waits goes at once (no pause). */
  stopSends(chatId: string, userId: string) {
    const turn = this.host.activeTurn(chatId)
    if (!turn) return
    this.db.query('UPDATE chat_queued_state SET stop_turn = ? WHERE chat_id = ? AND user_id = ?').run(turn, chatId, userId)
  }

  // ---------------- what happens in the chat ----------------

  /** An answer ended (TurnExec.finish): the asker's own stopped or failed answer pauses their messages, unless they
   * pressed Stop to send them; then whoever is next goes when the chat is free. */
  answerEnded(chatId: string, turnId: string, askerId: string, status: MessageStatus) {
    const st = this.state(chatId, askerId)
    if (st) {
      const sendAnyway = st.stop_turn === turnId
      if ((status === 'stopped' || status === 'error') && !sendAnyway && !st.paused && this.count(chatId, askerId)) {
        this.db.query('UPDATE chat_queued_state SET paused = ?, stop_turn = NULL WHERE chat_id = ? AND user_id = ?').run(status, chatId, askerId)
        this.changed(chatId, askerId)
      } else if (st.stop_turn) this.db.query('UPDATE chat_queued_state SET stop_turn = NULL WHERE chat_id = ? AND user_id = ?').run(chatId, askerId)
    }
    queueMicrotask(() => this.pump(chatId))
  }

  /** A new turn of `starterId` started in the chat. Their own pause for a stopped or failed answer ends: an Edit or a
   * Regenerate stops the answer to start their own (docs/decisions/20261129-cancel-sends-queued.md: "their own turn goes
   * first; the waiting messages then wait for that answer"). Anyone else's such pause now sits under a conversation
   * that went on, so it says so ('away'), as the browser did (QA TC-4930). */
  chatWentOn(chatId: string, starterId: string) {
    const rows = this.db.query("SELECT user_id FROM chat_queued_state WHERE chat_id = ? AND paused IN ('stopped','error')").all(chatId) as { user_id: string }[]
    if (!rows.length) return
    this.db.query("UPDATE chat_queued_state SET paused = CASE WHEN user_id = ? THEN NULL ELSE 'away' END, error = NULL WHERE chat_id = ? AND paused IN ('stopped','error')").run(starterId, chatId)
    for (const r of rows) this.changed(chatId, r.user_id)
  }

  /** The chat is gone (trash, purge): nobody's messages wait there any more. `keep`: the one whose stay (a chat no
   * longer shared keeps its creator's). */
  dropChat(chatId: string, keep?: string) {
    const users = (this.db.query('SELECT DISTINCT user_id FROM chat_queued_messages WHERE chat_id = ?').all(chatId) as { user_id: string }[]).map((r) => r.user_id).filter((u) => u !== keep)
    if (!users.length) return
    for (const u of users) {
      this.db.query('DELETE FROM chat_queued_messages WHERE chat_id = ? AND user_id = ?').run(chatId, u)
      this.db.query('DELETE FROM chat_queued_state WHERE chat_id = ? AND user_id = ?').run(chatId, u)
      this.publish(chatId, u)
    }
  }

  /** The person was disabled or removed (chatIds null), or no longer sees these chats: their messages there go. */
  dropUser(userId: string, chatIds: readonly string[] | null) {
    const chats = chatIds ?? (this.db.query('SELECT DISTINCT chat_id FROM chat_queued_messages WHERE user_id = ?').all(userId) as { chat_id: string }[]).map((r) => r.chat_id)
    for (const c of chats) {
      const had = this.db.query('DELETE FROM chat_queued_messages WHERE chat_id = ? AND user_id = ?').run(c, userId).changes
      this.db.query('DELETE FROM chat_queued_state WHERE chat_id = ? AND user_id = ?').run(c, userId)
      if (had) { this.publish(c, userId); this.host.chatChanged(c) }
    }
  }

  /** every SWEEP_MS: chats with messages that may go and nothing running */
  sweep() {
    if (this.closed) return
    const chats = this.db.query('SELECT DISTINCT chat_id FROM chat_queued_state WHERE paused IS NULL').all() as { chat_id: string }[]
    for (const c of chats) this.pump(c.chat_id)
  }

  /** The chat is free: the next person's waiting messages go. The messages a send takes and its clientMessageId are
   * written down before it goes (sending_id, sending_ids), so a send tried again (a restart between the turn and the
   * rows' removal, a busy chat) is the same message, and those messages cannot be edited or taken back meanwhile. */
  pump(chatId: string) {
    if (this.closed || !this.sender || this.sending.has(chatId)) return
    if (this.host.activeTurn(chatId) || this.host.endingUnconfirmed(chatId)) return
    const now = this.now()
    const states = this.db.query(`SELECT * FROM chat_queued_state s WHERE s.chat_id = ? AND s.paused IS NULL
      AND EXISTS (SELECT 1 FROM chat_queued_messages m WHERE m.chat_id = s.chat_id AND m.user_id = s.user_id AND m.held = 0) ORDER BY s.since, s.user_id`).all(chatId) as StateRow[]
    // the first in line goes; one editing holds only their own (the next one goes meanwhile), never a send on its way
    const next = states.find((s) => s.sending_id || !s.editing_until || s.editing_until <= now)
    if (!next) return
    // a page from before this queue says it waits ahead (chat/shared-waiting.ts gives it its grace period): tried again
    if (this.host.legacyAhead(chatId, next.user_id)) return
    const rows = this.db.query('SELECT * FROM chat_queued_messages WHERE chat_id = ? AND user_id = ? AND held = 0 ORDER BY seq, created_at, id').all(chatId, next.user_id) as ItemRow[]
    const byId = new Map(rows.map((r) => [r.id, r]))
    // a send already on its way: the same messages under the same id
    let take: QueuedMessage[] = []
    let clientMessageId = ''
    if (next.sending_id) {
      take = parseJson<string[]>(next.sending_ids, []).map((id) => byId.get(id)).filter((r): r is ItemRow => !!r).map(toItem)
      clientMessageId = next.sending_id
    }
    if (!take.length) {
      take = combine(rows.map(toItem)).take
      if (!take.length) return
      clientMessageId = combinedClientId(take)
      this.db.query('UPDATE chat_queued_state SET sending_id = ?, sending_ids = ? WHERE chat_id = ? AND user_id = ?').run(clientMessageId, JSON.stringify(take.map((i) => i.id)), chatId, next.user_id)
    }
    const { content, attachments } = combine(take)
    const first = byId.get(take[0]!.id)
    const last = byId.get(take.at(-1)!.id)
    const send: QueueSend = {
      userId: next.user_id, chatId, sessionId: next.session_id, clientKind: next.client_kind, windowId: next.window_id,
      body: { content, attachmentIds: attachments.map((a) => a.id), clientMessageId, ...(first?.after_id ? { after: first.after_id } : {}), ...(last?.time_zone ? { timeZone: last.time_zone } : {}), ...combinedTyped(take), ...combinedReply(take) },
    }
    this.sending.add(chatId)
    let p: Promise<unknown>
    try { p = Promise.resolve(this.sender(send)) } catch (e) { p = Promise.reject(e) }
    void p.then(() => {
      // sent: those messages are gone; more of theirs wait at the back of the line
      const ids = take.map((i) => i.id)
      this.db.transaction(() => {
        for (const id of ids) this.db.query('DELETE FROM chat_queued_messages WHERE chat_id = ? AND user_id = ? AND id = ?').run(chatId, next.user_id, id)
        this.db.query('UPDATE chat_queued_state SET since = ?, stop_turn = NULL, error = NULL, sending_id = NULL, sending_ids = NULL WHERE chat_id = ? AND user_id = ?').run(new Date(this.now()).toISOString(), chatId, next.user_id)
        this.tidy(chatId, next.user_id)
      })()
      this.changed(chatId, next.user_id)
    }, (e: unknown) => this.refused(chatId, next.user_id, e)).finally(() => {
      this.sending.delete(chatId)
    })
  }

  /** The send was refused: wait and try again (the chat is busy), the queue goes (the chat is lost to them), or it
   * pauses with the reason (anything else: budget, a file no longer there …). */
  private refused(chatId: string, userId: string, e: unknown) {
    const err = e instanceof HttpError ? e : null
    // passes by itself: the same send (same id, same messages) is tried again
    if (err && ((err.code === 'conflict' && PASSING_CONFLICTS.has(err.extra.params?.reason as string | undefined)) || err.code === 'rate_limited' || err.code === 'unavailable')) return
    if (err && (err.code === 'not_found' || err.code === 'forbidden' || err.code === 'unauthorized')) {
      this.host.log.info('waiting messages dropped: the chat is no longer theirs', { chat: chatId, code: err.code })
      this.dropUser(userId, [chatId])
      return
    }
    if (!err) this.host.log.warn('sending waiting messages failed', { err: e, chat: chatId })
    // nothing was sent: the messages are free again, and they wait for "Send now" (also once the cause is gone, such as a
    // chat no longer confidential: the person decides they still go)
    const why = err?.userMessage ?? null
    this.db.query("UPDATE chat_queued_state SET paused = 'error', error = ?, sending_id = NULL, sending_ids = NULL WHERE chat_id = ? AND user_id = ?").run(why, chatId, userId)
    this.changed(chatId, userId)
  }

  /** no messages left: the person's place goes */
  private tidy(chatId: string, userId: string) {
    if (!this.count(chatId, userId)) this.db.query('DELETE FROM chat_queued_state WHERE chat_id = ? AND user_id = ?').run(chatId, userId)
  }

  /** the author's windows hear their queue; everyone in the chat its count of people waiting */
  private changed(chatId: string, userId: string) {
    this.publish(chatId, userId)
    try { this.host.chatChanged(chatId) } catch (e) { this.host.log.warn('chat update after a queue change failed', { err: e, chat: chatId }) }
  }
  private publish(chatId: string, userId: string) {
    try { this.host.publishTo(userId, { type: 'chat.queue', data: { chatId, queue: this.view(chatId, userId) } }) } catch (e) { this.host.log.warn('queue event failed', { err: e, chat: chatId }) }
  }
}

function toItem(r: ItemRow): QueuedMessage {
  const provenance = parseJson<QueuedProvenance | null>(r.provenance, null)
  const mentions = parseJson<string[]>(r.mentions ?? null, [])
  return { id: r.id, content: r.content, attachments: parseJson<Attachment[]>(r.attachments, []), createdAt: r.created_at, ...(r.lead ? { lead: r.lead } : {}), ...(provenance ? { provenance } : {}),
    ...(r.reply_id && (r.reply_kind === 'message' || r.reply_kind === 'people') ? { replyTo: { kind: r.reply_kind, id: r.reply_id } } : {}), ...(mentions.length ? { mentions } : {}) }
}
