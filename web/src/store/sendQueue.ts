// Messages a person sent while an answer was still running, per chat (lib/sendQueue.ts has the rules). Kept in
// this browser's storage (per person, cleared at sign-out with the drafts), so a reload, a phone app sent to the
// background or a second window of the same chat sees the same waiting messages.
//
// A runner looks at every chat with waiting messages whenever the chats store or this one changes: when the
// answer has ended, the waiting messages go out together through the normal send (same permission checks, same
// "not sent [send again]" on a failure); a stopped or failed answer pauses them until "Send now". Stop pressed in this
// window is the exception (docs/decisions/20261129-cancel-sends-queued.md): like Claude Code's Esc, what waits goes
// right away, as after a finished answer.
//
// A shared chat (docs/decisions/20261118-shared-chat-queued-sends.md) is the same, with three more rules: this browser
// tells the server how many wait (never what), so the person who queued first sends first (409 shared_chat_next: they
// wait again); the send goes under the chat's end as the server has it (someone else's turn may not be read here yet);
// someone else's answer that stopped or failed does not pause them, and someone else's running turn is waited for.
import type { Provenance } from '../lib/provenance'
import { create } from 'zustand'
import { uuidv7, type Attachment, type Chat } from '@mycel/shared/api'
import { api, API } from '../lib/api'
import { awaitedAnswer, combine, combinedClientId, declaredCount, emptyQueue, nextStep, parseQueue, QUEUE_ITEMS_MAX, QUEUE_KEY_PREFIX, queueKey, restoredQueue, serializeQueue, WAITING_REFRESH_MS, type ChatQueue, type QueuedMessage, type QueuePause } from '../lib/sendQueue'
import { useChats } from './chats'
import type { ViewMessage } from './thread'

/** the chat as this window knows it (my list, or someone else's shared chat on screen) */
const chatOf = (chatId: string): Chat | undefined => {
  const s = useChats.getState()
  return s.chats.find((c) => c.id === chatId) ?? s.others[chatId]
}
const sharedChat = (chatId: string) => !!chatOf(chatId)?.shared
/** nextStep's shared-chat rule: whose answers are mine (a question with no author is the chat's creator's) */
const sharedRule = (chatId: string, me: string | null): { me?: string; creator?: string } => {
  const shared = chatOf(chatId)?.shared
  return shared && me ? { me, creator: shared.by.id } : {}
}

export class QueueFull extends Error {
  constructor() {
    super('too many waiting messages')
    this.name = 'QueueFull'
  }
}

export interface NewQueued { content: string; attachments: Attachment[]; author: { id: string; name: string }; lead?: string; provenance: Provenance }

interface SendQueueState {
  userId: string | null
  queues: Record<string, ChatQueue>
  /** the waiting message being edited in this window (nothing is sent meanwhile) */
  editing: Record<string, string | null>
  enqueue: (userId: string, chatId: string, m: NewQueued) => void
  remove: (chatId: string, id: string) => void
  update: (chatId: string, id: string, content: string) => void
  setEditing: (chatId: string, id: string | null) => void
  /** the person pressed Stop here: when that answer has stopped, what waits goes at once (no "Send now") */
  stopSends: (chatId: string) => void
  /** send the waiting messages now (paused queue), with `extra` (a message just typed) after them */
  sendNow: (chatId: string, extra?: NewQueued) => void
  /** the chat was opened: its waiting messages from this browser's storage, if any */
  restore: (userId: string, chatId: string) => void
  reset: () => void
}

type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>
const storage = (): Store | null => {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage
  } catch {
    return null
  }
}
/** chats whose last write to storage failed (full): this window's copy is the truth for them until a write works */
const memoryOnly = new Set<string>()
/** what is stored for the chat (null: nothing; undefined: no storage in this browser, or only this window's copy) */
function readStored(userId: string, chatId: string): ChatQueue | null | undefined {
  const s = storage()
  if (!s || memoryOnly.has(queueKey(userId, chatId))) return undefined
  try {
    return parseQueue(s.getItem(queueKey(userId, chatId)))
  } catch {
    return undefined
  }
}
function writeStored(userId: string, chatId: string, q: ChatQueue) {
  const key = queueKey(userId, chatId)
  const s = storage()
  if (!s) return
  try {
    if (q.items.length) s.setItem(key, serializeQueue(q))
    else s.removeItem(key)
    memoryOnly.delete(key)
  } catch {
    // storage full or blocked: this window still has them. The older stored copy must not come back as the truth
    // (it lacks the newest message) in this window, another one or after a reload.
    memoryOnly.add(key)
    try { s.removeItem(key) } catch { /* blocked */ }
  }
}

/** chats whose waiting messages are being handed to send() right now */
const flushing = new Set<string>()
/** a shared chat's waiting messages on their way to the server (still counted as waiting there until it answers, so
 * this browser never gives up its place in line just before its own send) */
const inFlight = new Map<string, number>()
/** a chat whose send met a running answer (409): left alone for a moment while its state is reloaded */
const holdUntil = new Map<string, number>()
const HOLD_MS = 2000

/** Stop pressed in this window (Chat page, room side chat): the answer it stops (`answer`; null while the question is
 * still on its way, then the first answer after `before`, the newest answer at the press). Kept in memory only (a
 * reload or another window pauses as before), through 'wait' and every 409, until the send goes through or anything
 * else comes after that answer; after STOP_SENDS_MS (an end not confirmed yet, Chat.ending, can last many minutes) the queue falls back
 * to "Send now". */
interface StopMark {
  answer: string | null
  before: string | null
  at: number
  /** 409 earlier_answer_ending: tries so far, and when to try again unless the end is seen to clear first */
  tries: number
  retryAt: number
  /** Chat.ending was seen set since the last try */
  sawEnding: boolean
}
/** the next try after an end not confirmed yet: 5 s, 10 s, then every 20 s (a window that never hears chat.updated
 * must not send every HOLD_MS) */
const ENDING_RETRY_MS = [5_000, 10_000, 20_000]
const stopMarks = new Map<string, StopMark>()
export const STOP_SENDS_MS = 60_000
const newestAnswer = (messages: readonly ViewMessage[]) => {
  for (let i = messages.length - 1; i >= 0; i--) if (messages[i]!.role === 'assistant' && !messages[i]!.local) return messages[i]!
  return undefined
}
/** the chat's Stop mark, if still good: bound to the stopped answer once it shows; dropped once anything came after
 * that answer (the send went through, someone else's question, another answer) */
function stopMark(chatId: string, messages: readonly ViewMessage[]): StopMark | null {
  const m = stopMarks.get(chatId)
  if (!m) return null
  if (Date.now() - m.at > STOP_SENDS_MS) { stopMarks.delete(chatId); return null }
  const a = newestAnswer(messages)
  if (!m.answer && a && a.id !== m.before) m.answer = a.id
  const last = messages.filter((x) => !x.local).at(-1)
  if (m.answer && last && last.id !== m.answer) { stopMarks.delete(chatId); return null }
  // Stop pressed while the question was on its way, and it was not sent: nothing was stopped
  if (!m.answer && messages.at(-1)?.local?.state === 'failed') { stopMarks.delete(chatId); return null }
  return m
}
/** the newest message is the answer this window's Stop ended */
const stoppedByMe = (m: StopMark | null, messages: readonly ViewMessage[]) => {
  const last = messages.at(-1)
  return !!m?.answer && !!last && !last.local && last.id === m.answer && last.status === 'stopped'
}

export const useSendQueue = create<SendQueueState>((set, get) => {
  /** The chat's queue as it is now: the stored one is the truth (another window may have changed it), else ours. */
  const current = (chatId: string): ChatQueue => {
    const { userId, queues } = get()
    const stored = userId ? readStored(userId, chatId) : undefined
    // no storage in this browser (private mode, blocked): this window's copy is all there is
    if (stored === undefined) return queues[chatId] ?? emptyQueue()
    return stored ?? emptyQueue()
  }
  const put = (chatId: string, q: ChatQueue) => {
    const userId = get().userId
    if (userId) writeStored(userId, chatId, q)
    set((s) => {
      const queues = { ...s.queues }
      if (q.items.length) queues[chatId] = q
      else delete queues[chatId]
      const editing = q.items.some((i) => i.id === s.editing[chatId]) ? s.editing : { ...s.editing, [chatId]: null }
      return { queues, editing }
    })
  }
  /** Hand the waiting messages that fit into one message to the normal send. */
  function flush(chatId: string) {
    const q = current(chatId)
    if (!q.items.length || flushing.has(chatId)) return
    const { take, content, attachments, provenance } = combine(q.items)
    const shared = sharedChat(chatId)
    flushing.add(chatId)
    try {
      if (shared) inFlight.set(chatId, take.length)
      put(chatId, { items: q.items.slice(take.length), paused: null, after: null })
      // send() puts the message on screen as "sending" before it returns: from then on the chat is busy and the runner
      // waits (a failure shows "not sent [send again]" on that message, so nothing disappears)
      void useChats.getState().send({ chatId, content, provenance, attachments, author: take[0]!.author, clientMessageId: combinedClientId(take), atEnd: shared, onConflict: (e) => takeBack(chatId, take, e.body.params?.reason === 'earlier_answer_ending', e.body.params?.reason === 'shared_chat_next') })
        .then((r) => r.sent)
        .catch(() => {})
        .finally(() => { if (inFlight.delete(chatId)) schedule() })
    } finally {
      flushing.delete(chatId)
    }
  }

  /** The server still runs an answer in the chat: the messages wait again, in front of anything queued since. The
   * earlier answer is still being ended (Chat.ending, minutes at most): they wait for "Send now", not tried again and
   * again (the chat says why). */
  function takeBack(chatId: string, take: QueuedMessage[], ending = false, behind = false) {
    inFlight.delete(chatId)
    const q = current(chatId)
    const ids = new Set(q.items.map((i) => i.id))
    // after a Stop here an end not confirmed yet is waited for (the runner sends when Chat.ending clears)
    const mark = stopMarks.get(chatId)
    const marked = !!mark && Date.now() - mark.at <= STOP_SENDS_MS
    if (marked && ending) {
      const wait = ENDING_RETRY_MS[Math.min(mark.tries, ENDING_RETRY_MS.length - 1)]!
      mark.tries++
      mark.retryAt = Date.now() + wait
      mark.sawEnding = false
      setTimeout(schedule, wait + 50)
    }
    put(chatId, { ...q, items: [...take.filter((i) => !ids.has(i.id)), ...q.items], paused: ending && !marked ? 'error' : null })
    holdUntil.set(chatId, Date.now() + HOLD_MS)
    setTimeout(schedule, HOLD_MS + 50)
    // someone else's messages go first (shared_chat_next): nothing changed in the chat, so nothing to read again (their
    // turn starting is heard from chat.updated)
    if (!behind) void useChats.getState().loadThread(chatId).catch(() => {})
  }

  return {
    userId: null,
    queues: {},
    editing: {},

    enqueue(userId, chatId, m) {
      if (get().userId !== userId) set({ userId, queues: {}, editing: {} })
      const q = current(chatId)
      if (q.items.length >= QUEUE_ITEMS_MAX) throw new QueueFull()
      const thread = useChats.getState().threads[chatId]
      const item: QueuedMessage = { id: uuidv7(), content: m.content, attachments: m.attachments, author: m.author, createdAt: new Date().toISOString(), ...(m.lead ? { lead: m.lead } : {}), ...(m.provenance.kind !== 'typed' ? { provenance: m.provenance } : {}) }
      // a message added while an answer runs means "send when it is done" for everything waiting (a pause ends)
      put(chatId, { items: [...q.items, item], paused: null, after: (thread ? awaitedAnswer(thread.messages) : null) ?? q.after })
    },

    remove(chatId, id) {
      const q = current(chatId)
      put(chatId, { ...q, items: q.items.filter((i) => i.id !== id) })
    },

    update(chatId, id, content) {
      const q = current(chatId)
      put(chatId, { ...q, items: q.items.map((i) => (i.id === id ? { ...i, content } : i)) })
    },

    setEditing(chatId, id) {
      set((s) => ({ editing: { ...s.editing, [chatId]: id } }))
    },

    stopSends(chatId) {
      const messages = useChats.getState().threads[chatId]?.messages ?? []
      const a = newestAnswer(messages)
      const running = a && a.status === 'streaming' ? a.id : null
      stopMarks.set(chatId, { answer: running, before: running ? null : a?.id ?? null, at: Date.now(), tries: 0, retryAt: 0, sawEnding: false })
      // the mark ends by itself: look again then, so a queue still held falls back to "Send now"
      setTimeout(schedule, STOP_SENDS_MS + 50)
      schedule()
    },

    sendNow(chatId, extra) {
      const q = current(chatId)
      const items = extra ? [...q.items, { id: uuidv7(), ...extra, createdAt: new Date().toISOString() }] : q.items
      if (!items.length) return
      put(chatId, { ...q, items, paused: null })
      holdUntil.delete(chatId)
      flush(chatId)
    },

    restore(userId, chatId) {
      if (get().userId !== userId) set({ userId, queues: {}, editing: {} })
      if (get().queues[chatId]?.items.length) return // this window already has them (and knows their state)
      const stored = readStored(userId, chatId)
      if (!stored) return
      const thread = useChats.getState().threads[chatId]
      if (!thread) return
      put(chatId, restoredQueue(stored, thread.messages, sharedRule(chatId, userId)))
    },

    reset() {
      flushing.clear()
      inFlight.clear()
      declared.clear()
      answeringSeen.clear()
      holdUntil.clear()
      memoryOnly.clear()
      stopMarks.clear()
      set({ userId: null, queues: {}, editing: {} })
    },
  }
})

/** What every chat with waiting messages does now (nextStep); runs after each change of either store. */
function pump() {
  const s = useSendQueue.getState()
  watchTurns()
  declareAll()
  // (a mark outlives an empty queue: the send it made may come back with a 409; it ends with its time)
  for (const [chatId, m] of [...stopMarks]) if (Date.now() - m.at > STOP_SENDS_MS) stopMarks.delete(chatId)
  for (const [chatId, q] of Object.entries(s.queues)) {
    const busy = !!s.editing[chatId] || flushing.has(chatId) || inFlight.has(chatId) || (holdUntil.get(chatId) ?? 0) > Date.now()
    const shown = useChats.getState().threads[chatId]
    const mark = shown ? stopMark(chatId, shown.messages) : null
    // Stop pressed here and that answer has stopped: they go now (also when another window wrote the pause first);
    // an end not confirmed yet (Chat.ending) is waited for
    if (q.items.length && shown && (!q.paused || q.paused === 'stopped') && stoppedByMe(mark, shown.messages)) {
      const ending = !!chatOf(chatId)?.ending
      if (ending) mark!.sawEnding = true
      // after a 409 for an end not confirmed yet: again once the end is seen to clear, or when the wait is over
      else if (!busy && (Date.now() >= mark!.retryAt || mark!.sawEnding)) { mark!.sawEnding = false; useSendQueue.getState().sendNow(chatId) }
      continue
    }
    // paused because the answer was stopped or failed, and that answer is no longer the newest (the person tried again
    // and that answer runs or finished, QA TC-4930): "The answer didn't finish" would sit under a finished answer. They
    // wait for "Send now" as after a reload (the chat moved on; nothing drops in by itself)
    if (q.items.length && (q.paused === 'stopped' || q.paused === 'error')) {
      const thread = useChats.getState().threads[chatId]
      const step = thread ? nextStep(thread.messages, sharedRule(chatId, s.userId)) : null
      if (thread && !(typeof step === 'object' && step?.pause === q.paused)) pause(chatId, 'away')
      continue
    }
    if (!q.items.length || q.paused || busy) continue
    const thread = useChats.getState().threads[chatId]
    if (!thread) continue
    // someone else's question is being answered (its text is not streamed here): theirs first
    if (chatOf(chatId)?.shared?.answering) continue
    const step = nextStep(thread.messages, sharedRule(chatId, s.userId))
    if (step === 'wait') {
      // remember which answer they wait for, so a reload can tell whether it ended meanwhile (restoredQueue)
      const awaited = awaitedAnswer(thread.messages)
      if (awaited && awaited !== q.after) {
        const next = { ...q, after: awaited }
        if (s.userId) writeStored(s.userId, chatId, next)
        useSendQueue.setState((st) => ({ queues: { ...st.queues, [chatId]: next } }))
      }
      continue
    }
    if (step === 'send') useSendQueue.getState().sendNow(chatId)
    else pause(chatId, step.pause)
  }
}

function pause(chatId: string, why: QueuePause) {
  const s = useSendQueue.getState()
  // the stored copy is the truth (another window may have sent, edited or removed some); none there: nothing to pause
  const stored = s.userId ? readStored(s.userId, chatId) : undefined
  const q = stored === undefined ? s.queues[chatId] : stored
  if (!q?.items.length || q.paused === why) return
  const next = { ...q, paused: why }
  if (s.userId) writeStored(s.userId, chatId, next)
  useSendQueue.setState((st) => ({ queues: { ...st.queues, [chatId]: next } }))
}

/** each shared chat with waiting messages: whose question was being answered when last looked (null: nobody else's) */
const answeringSeen = new Map<string, string | null>()
/** A shared chat with waiting messages, also while another chat is on screen: someone else's turn started or ended, so
 * its messages are read again here (the chat page does it only while it is open). Without that this window would never
 * see the answer end, never send, and its place in line would hold the others back. */
function watchTurns() {
  const s = useSendQueue.getState()
  for (const chatId of [...answeringSeen.keys()]) if (!s.queues[chatId]?.items.length) answeringSeen.delete(chatId)
  for (const [chatId, q] of Object.entries(s.queues)) {
    const shared = chatOf(chatId)?.shared
    if (!q.items.length || !shared || !useChats.getState().threads[chatId]) continue
    const now = shared.answering?.name ?? null
    if (!answeringSeen.has(chatId)) { answeringSeen.set(chatId, now); continue }
    if (answeringSeen.get(chatId) === now) continue
    answeringSeen.set(chatId, now)
    void useChats.getState().loadThread(chatId).catch(() => {})
  }
}

/** what this browser last told the server waits in each shared chat, and when */
const declared = new Map<string, { count: number; at: number }>()
/** a say that was not taken is tried again after this long (the server takes none within 3 s of my own send) */
const WAITING_RETRY_MS = 3_500
let refreshTimer: ReturnType<typeof setTimeout> | null = null
/** A shared chat: tell the server how many of mine wait there when that changed, and again before it would forget. */
function declareAll() {
  const s = useSendQueue.getState()
  if (!s.userId) return
  const now = Date.now()
  for (const chatId of new Set([...Object.keys(s.queues), ...declared.keys()])) {
    if (!declared.has(chatId) && !sharedChat(chatId)) continue
    // only a chat whose messages this window has, read since they last changed: one it cannot follow says 0 (its
    // messages still wait here, and go once the chat is open again)
    const thread = useChats.getState().threads[chatId]
    const current = !!thread && !thread.stale
    const count = current ? declaredCount(s.queues[chatId], !!s.editing[chatId]) + (inFlight.get(chatId) ?? 0) : 0
    const last = declared.get(chatId)
    if (!last && !count) continue
    if (last && last.count === count && now - last.at < WAITING_REFRESH_MS) continue
    if (count) declared.set(chatId, { count, at: now })
    else declared.delete(chatId)
    void api.call(API.putChatWaiting, { params: { id: chatId }, body: { count: Math.min(count, 50) } }).catch(() => {
      // not taken (just after my own send: 409 waiting_after_send; offline; too many): said again a few seconds later
      const d = declared.get(chatId)
      if (d?.at === now) { declared.set(chatId, { ...d, at: Date.now() - WAITING_REFRESH_MS + WAITING_RETRY_MS }); planRefresh() }
    })
  }
  planRefresh()
}
/** the next refresh: when the soonest place this window holds is due again */
function planRefresh() {
  if (refreshTimer) clearTimeout(refreshTimer)
  if (!declared.size) { refreshTimer = null; return }
  const due = Math.min(...[...declared.values()].map((d) => d.at + WAITING_REFRESH_MS)) - Date.now()
  refreshTimer = setTimeout(() => { refreshTimer = null; schedule() }, Math.max(50, due))
}

let scheduled = false
function schedule() {
  if (scheduled) return
  scheduled = true
  queueMicrotask(() => {
    scheduled = false
    pump()
  })
}
useChats.subscribe(schedule)
useSendQueue.subscribe(schedule)

// another window of this browser changed a chat's waiting messages (sent them, removed or edited one)
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    const { userId, queues } = useSendQueue.getState()
    if (!userId || !e.key?.startsWith(`${QUEUE_KEY_PREFIX}${userId}:`)) return
    const chatId = e.key.slice(`${QUEUE_KEY_PREFIX}${userId}:`.length)
    if (!queues[chatId] && !useChats.getState().threads[chatId]) return
    const q = parseQueue(e.newValue)
    useSendQueue.setState((st) => {
      const next = { ...st.queues }
      if (q) next[chatId] = q
      else delete next[chatId]
      return { queues: next }
    })
  })
}

/** Stop pressed in this window (the chat page's Stop, the room side chat's): mark the chat so what waits goes once the
 * answer has stopped, then stop it. A stop that failed leaves nothing stopped: the mark goes again. */
export async function stopAndSendQueued(chatId: string): Promise<void> {
  useSendQueue.getState().stopSends(chatId)
  try {
    await useChats.getState().stop(chatId)
  } catch (e) {
    stopMarks.delete(chatId)
    throw e
  }
}
/** tests: whether a Stop here marked the chat */
export const stopMarkedForTest = (chatId: string) => stopMarks.has(chatId)

/** The person's waiting messages in a chat (empty list when none). */
export const useQueued = (chatId: string) => useSendQueue((s) => s.queues[chatId])
