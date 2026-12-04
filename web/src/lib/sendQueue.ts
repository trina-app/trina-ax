// Messages a person sends while an answer is still running ("waiting to send", like Claude Code's queued input).
// Pure helpers, no React and no network (unit-tested in test/unit/send-queue.test.ts): what a chat's waiting
// messages should do now, how several go out together as one message, and how they are kept in this browser.
//
// The queue lives in the browser (docs/DECISIONS.md "Messages typed during an answer"): the server still refuses a
// second turn in a chat (409), and nothing waiting reaches it before the running answer has ended. In a shared chat the
// browser also says how many wait, never what, so the server lets the person who queued first go first
// (docs/decisions/20261118-shared-chat-queued-sends.md). What to do is
// decided from the visible branch alone, so a reconnect, a reload or a missed event cannot lose the moment.
import { combinedProvenance, storedProvenance, type Provenance } from './provenance'
import { z } from 'zod'
import { Attachment, MESSAGE_ATTACHMENTS_MAX, MESSAGE_TEXT_MAX, type Attachment as AttachmentT } from '@mycel/shared/api'
import type { ViewMessage } from '../store/thread'

/** SendMessageBody.content's limit: waiting messages that would go over it wait for the next answer. */
export const QUEUE_CONTENT_MAX = MESSAGE_TEXT_MAX
/** At most this many waiting messages per chat (the composer says so and keeps the text). */
export const QUEUE_ITEMS_MAX = 10

export interface QueuedMessage {
  /** uuidv7; also the start of the clientMessageId the combined message is sent with */
  id: string
  content: string
  attachments: AttachmentT[]
  author: { id: string; name: string }
  createdAt: string
  /** what goes on top of the text when it is sent, kept as it was when it was queued (a room's side chat: the thread line
   * or the quoted message the box showed then); not part of what is edited */
  lead?: string
  /** what of `content` the app wrote (lib/provenance.ts); absent: typed */
  provenance?: Provenance
}
/** stopped: the person stopped the answer; error: the answer or a send failed; away: the answer ended while this
 * page was not open (or something else happened in the chat since). Each waits for "Send now". */
export type QueuePause = 'stopped' | 'error' | 'away'
export interface ChatQueue {
  items: QueuedMessage[]
  paused: QueuePause | null
  /** the answer the messages wait for (the running answer when they were queued): a reload finds out whether that
   * answer ended meanwhile with nothing else in between, and only then still sends by itself */
  after: string | null
}
export const emptyQueue = (): ChatQueue => ({ items: [], paused: null, after: null })

export type QueueStep = 'wait' | 'send' | { pause: 'stopped' | 'error' }

/**
 * What the waiting messages of a chat do now, from its visible branch:
 * - an answer is running, queued at the server, or a message of ours is still on its way: wait;
 * - the last answer finished (also when it paused at the per-answer limit: the AI is told so with the next message): send;
 * - the person stopped the answer: pause, keep them, offer "Send now" (a Stop pressed in this window sends them at
 *   once instead: store/sendQueue.ts stopSends);
 * - the answer failed, or a send failed ("not sent"): pause the same way (the cause may still be there).
 */
export function nextStep(messages: readonly ViewMessage[], o: { me?: string; creator?: string } = {}): QueueStep {
  if (messages.some((m) => m.local?.state === 'sending')) return 'wait'
  const last = messages.at(-1)
  if (!last) return 'send'
  if (last.local) return { pause: 'error' }
  if (last.role !== 'assistant' || last.status === 'streaming') return 'wait'
  // a shared chat (`me`): someone else's answer stopped or failed is theirs; mine still go. A question with no author
  // (from before authors were kept) is the chat's creator's
  if (o.me && (last.status === 'stopped' || last.status === 'error')) {
    const q = messages.find((m) => m.id === last.parentId)
    if ((q?.author?.id ?? o.creator) !== o.me) return 'send'
  }
  if (last.status === 'stopped') return { pause: 'stopped' }
  if (last.status === 'error') return { pause: 'error' }
  return 'send'
}

/** A shared chat: the browser holding waiting messages says how many every WAITING_REFRESH_MS (PUT /api/chats/:id/
 * waiting; the server forgets a place after 45 s without it), so the server sends them in the order people queued. */
export const WAITING_REFRESH_MS = 15_000
/** What this browser tells the server waits (a paused queue or one being edited does not go by itself: 0, so it never
 * holds the others back). */
export const declaredCount = (q: ChatQueue | undefined, editing: boolean): number => (!q || q.paused || editing ? 0 : q.items.length)

/** The running answer the messages wait for, when one is visible. */
export const awaitedAnswer = (messages: readonly ViewMessage[]): string | null => {
  const last = messages.at(-1)
  return last && !last.local && last.role === 'assistant' && last.status === 'streaming' ? last.id : null
}

/**
 * The waiting messages that go out now, oldest first, as ONE message (texts joined by a blank line, attachments
 * together): like Claude Code, what was typed during an answer reaches the AI together when it is free. Messages
 * that would take it past the attachment or length limit stay for the next answer; the first always goes.
 */
export function combine(items: readonly QueuedMessage[]): { take: QueuedMessage[]; content: string; attachments: AttachmentT[]; provenance: Provenance } {
  const take: QueuedMessage[] = []
  const attachments: AttachmentT[] = []
  // messages about something else (another thread or quote: `lead`) go in the next message, each under its own lead
  const lead = items[0]?.lead
  let length = lead ? lead.length : 0
  for (const it of items) {
    if (it.lead !== lead) break
    const have = new Set(attachments.map((a) => a.id))
    const add = it.attachments.filter((a) => !have.has(a.id))
    const extra = it.content.trim() ? it.content.length + (length ? 2 : 0) : 0
    if (take.length && (attachments.length + add.length > MESSAGE_ATTACHMENTS_MAX || length + extra > QUEUE_CONTENT_MAX)) break
    take.push(it)
    attachments.push(...add)
    length += extra
  }
  const text = take.map((i) => i.content).filter((c) => c.trim()).join('\n\n')
  return { take, content: lead ? `${lead}\n\n${text}` : text, attachments, provenance: combinedProvenance(take) }
}

/** The clientMessageId of a combined send: the same messages give the same id, so two windows sending the same
 * queue at once make one message (the server answers a repeated id with the first result). */
export const combinedClientId = (take: readonly QueuedMessage[]) => `${take[0]!.id}.${take.length}`

/**
 * A queue read back after the page was opened again: it still sends by itself only while its answer runs, or when
 * the answer it waited for is the newest message (it ended meanwhile, nothing else happened). Otherwise it waits
 * for "Send now", so a message typed long ago never drops into a conversation that has moved on.
 */
export function restoredQueue(stored: ChatQueue, messages: readonly ViewMessage[], o: { me?: string; creator?: string } = {}): ChatQueue {
  if (!stored.items.length || stored.paused) return stored
  if (nextStep(messages, o) === 'wait') return stored
  if (stored.after && messages.at(-1)?.id === stored.after) return stored
  return { ...stored, paused: 'away' }
}

// ---------------- kept in this browser ----------------
const PREFIX = 'mycel.queue:'
export const QUEUE_KEY_PREFIX = PREFIX
export const queueKey = (userId: string, chatId: string) => `${PREFIX}${userId}:${chatId}`

/**
 * What a stored queue may hold. Never stricter than what the runner writes: a queue that fails to parse reads as
 * empty, so its messages would sit unsent on screen and be gone after a reload. A message taken back after a 409 goes
 * in front of those typed meanwhile, so a queue can briefly hold more than QUEUE_ITEMS_MAX; text longer than the
 * send limit is kept and fails like any message when it is sent ("not sent").
 */
export const QUEUE_STORED_MAX = 50
const Stored = z.object({
  v: z.literal(1),
  items: z.array(z.object({
    id: z.string().min(8).max(40),
    content: z.string(),
    attachments: z.array(Attachment).max(MESSAGE_ATTACHMENTS_MAX),
    author: z.object({ id: z.string().max(200), name: z.string().max(500) }),
    createdAt: z.string().max(40),
    lead: z.string().optional(),
    provenance: z.unknown().optional().transform((v) => (v === undefined ? undefined : storedProvenance(v))),
  })).max(QUEUE_STORED_MAX),
  paused: z.enum(['stopped', 'error', 'away']).nullable(),
  after: z.string().max(64).nullable(),
})

/** A stored queue, or null when there is none (or it is not ours: wrong shape, too big). */
export function parseQueue(raw: string | null): ChatQueue | null {
  if (!raw) return null
  try {
    const r = Stored.safeParse(JSON.parse(raw))
    return r.success && r.data.items.length ? { items: r.data.items, paused: r.data.paused, after: r.data.after } : null
  } catch {
    return null
  }
}
export const serializeQueue = (q: ChatQueue) => JSON.stringify({ v: 1, items: q.items, paused: q.paused, after: q.after })
