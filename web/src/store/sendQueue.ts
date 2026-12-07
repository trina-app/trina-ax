// Messages a person sent while an answer was still running, per chat. They wait on the server, which sends them as one
// message when the answer ends (docs/decisions/20261207-server-send-queue.md): every device of the person sees the same
// waiting messages (the chat.queue event, GET /api/chats/:id/queued), and they go even when no page is open. This
// store is a thin client of that queue: it shows what the server has, adds this window's new messages at once (before
// the server answered), and passes edits, take-backs, "Send now", the edit hold and Stop's "send them now" on.
//
// A message the server could not take (offline, the server restarting) is never lost: it is tried again a few times,
// then stays here paused with "Send now", which posts it again. A queue an older page kept in this browser's storage is
// uploaded once (uploadStoredQueues) and then removed; the server keeps it paused, so it never drops into a
// conversation that went on by itself.
import type { Provenance } from '../lib/provenance'
import { create } from 'zustand'
import { IsoTime, QUEUE_ITEMS_MAX, uuidv7, type AddQueuedBody, type Attachment, type ChatQueue, type QueuedMessage } from '@mycel/shared/api'
import { api, API, ApiError, isApiError } from '../lib/api'
import { parseQueue, QUEUE_KEY_PREFIX, queueKey, type StoredQueued } from '../lib/sendQueue'
import { t } from '../i18n'
import { turnTimeZone, useChats } from './chats'
import { toast } from './ui'

export class QueueFull extends Error {
  constructor() {
    super('too many waiting messages')
    this.name = 'QueueFull'
  }
}

export interface NewQueued { content: string; attachments: Attachment[]; author: { id: string; name: string }; lead?: string; provenance: Provenance }

interface SendQueueState {
  userId: string | null
  /** each chat's waiting messages as shown: the server's, then this window's not taken by it yet */
  queues: Record<string, ChatQueue>
  /** the waiting message being edited in this window (the server sends none of mine meanwhile) */
  editing: Record<string, string | null>
  /** throws QueueFull (synchronously) when QUEUE_ITEMS_MAX already wait */
  enqueue: (userId: string, chatId: string, m: NewQueued) => void
  remove: (chatId: string, id: string) => void
  update: (chatId: string, id: string, content: string) => void
  setEditing: (chatId: string, id: string | null) => void
  /** before a Stop: when the answer stopped has ended, what waits goes at once (no "Send now") */
  stopSends: (chatId: string) => Promise<void>
  /** a paused queue goes now, with `extra` (a message just typed) after it */
  sendNow: (chatId: string, extra?: NewQueued) => void
  /** the chat was opened: its waiting messages as the server has them */
  restore: (userId: string, chatId: string) => void
  /** chat.queue: the server's queue for the chat changed */
  apply: (chatId: string, queue: ChatQueue) => void
  /** after a reconnect (events may have been missed): read again every chat that has waiting messages */
  refreshAll: () => void
  reset: () => void
}

/** a message of this window the server has not taken yet: on its way (posting), or given up on for now (failed) */
interface LocalItem { item: QueuedMessage; body: AddQueuedBody; state: 'posting' | 'failed'; edited?: boolean }

/** the waits between tries of a POST that failed for a reason that may pass (tests make them short) */
export const queueRetry = { delays: [1_000, 3_000, 8_000] }
/** an open edit is said again this often (the server forgets it after 90 s; tests make it short) */
export const queueTimings = { editingRefreshMs: 30_000 }

/** the server's queue of each chat, as last heard */
const server = new Map<string, ChatQueue>()
const local = new Map<string, LocalItem[]>()
/** messages taken back while their POST was on its way: removed once the server has them */
const cancelled = new Set<string>()
/** chat.queue events heard per chat: an answer to a call made before the latest event is older than it, never applied */
const heard = new Map<string, number>()
const editTimers = new Map<string, ReturnType<typeof setInterval>>()
/** a reset (sign-out, another person) makes every answer still on its way meaningless */
let generation = 0

const emptyOf = (chatId: string): ChatQueue => ({ chatId, items: [], paused: null, error: null })
const localOf = (chatId: string) => local.get(chatId) ?? []

/** the newest message of the conversation this window shows (not one still on its way): what the message follows */
function seenEnd(chatId: string): string | undefined {
  const messages = useChats.getState().threads[chatId]?.messages ?? []
  for (let i = messages.length - 1; i >= 0; i--) if (!messages[i]!.local) return messages[i]!.id
  return undefined
}

/** A send that failed for a reason that may pass by itself: no answer, the server busy or restarting. */
const mayPass = (e: unknown) => !(e instanceof ApiError) || e.status >= 500 || e.status === 429

export const useSendQueue = create<SendQueueState>((set, get) => {
  /** what the chat shows now, from the server's queue and this window's own messages */
  function render(chatId: string) {
    const s = server.get(chatId) ?? emptyOf(chatId)
    const known = new Set(s.items.map((i) => i.id))
    const mine = localOf(chatId).filter((l) => !known.has(l.item.id))
    const items = [...s.items, ...mine.map((l) => l.item)]
    const paused = s.paused ?? (mine.some((l) => l.state === 'failed') ? 'error' : null)
    set((st) => {
      const queues = { ...st.queues }
      if (items.length) queues[chatId] = { chatId, items, paused, error: s.paused ? s.error ?? null : null }
      else delete queues[chatId]
      const editing = items.some((i) => i.id === st.editing[chatId]) ? st.editing : { ...st.editing, [chatId]: null }
      return { queues, editing }
    })
    writeHint(get().userId, get().queues)
  }
  function applyServer(chatId: string, q: ChatQueue) {
    server.set(chatId, q)
    render(chatId)
  }
  /** an answer of the server to a call started when `since` events had been heard: applied unless an event came since */
  function answered(chatId: string, since: number, q: ChatQueue) {
    if ((heard.get(chatId) ?? 0) === since) applyServer(chatId, q)
  }
  function refresh(chatId: string) {
    const gen = generation
    const since = heard.get(chatId) ?? 0
    void api.call(API.listQueued, { params: { id: chatId } }).then((q) => { if (gen === generation) answered(chatId, since, q) }, () => {})
  }
  function dropLocal(chatId: string, id: string) {
    const rest = localOf(chatId).filter((l) => l.item.id !== id)
    if (rest.length) local.set(chatId, rest)
    else local.delete(chatId)
  }
  function switchUser(userId: string) {
    const before = get().userId
    if (before === userId) return
    // another person's queues never show for this one (nobody yet: what the events brought is already this person's)
    if (before !== null) {
      clearAll()
      set({ queues: {}, editing: {} })
    }
    set({ userId })
  }
  function clearAll() {
    generation++
    server.clear()
    local.clear()
    cancelled.clear()
    heard.clear()
    for (const timer of editTimers.values()) clearInterval(timer)
    editTimers.clear()
  }

  /** Give one of this window's messages to the server; tried again while the reason may pass, else kept paused here. */
  async function post(chatId: string, entry: LocalItem, tries = 0): Promise<boolean> {
    const gen = generation
    const id = entry.item.id
    const since = heard.get(chatId) ?? 0
    entry.state = 'posting'
    try {
      const r = await api.call(API.addQueued, { params: { id: chatId }, body: entry.body })
      if (gen !== generation) return false
      dropLocal(chatId, id)
      const { steered, ...q } = r
      answered(chatId, since, q)
      // it went into my running answer instead of waiting (docs/decisions/20261207-steer-running-answer.md): the message
      // it became shows in the thread ("Sent into the answer"); nothing of it waits
      if (steered) {
        useChats.getState().messageArrived(chatId, steered.message)
        cancelled.delete(id)
        render(chatId)
        return true
      }
      // taken back meanwhile, or edited after the POST went: the server's copy follows
      if (cancelled.delete(id)) get().remove(chatId, id)
      else if (entry.edited) get().update(chatId, id, entry.body.content)
      render(chatId)
      return true
    } catch (e) {
      if (gen !== generation) return false
      if (cancelled.delete(id)) { dropLocal(chatId, id); render(chatId); return false }
      if (isApiError(e, 'conflict') && e.body.params?.reason === 'queue_full') {
        // the server already has QUEUE_ITEMS_MAX of mine (another device added some): this one is not kept
        dropLocal(chatId, id)
        render(chatId)
        toast({ level: 'warn', text: t('outbox.full') })
        return false
      }
      const wait = queueRetry.delays[tries]
      if (mayPass(e) && wait !== undefined) {
        await new Promise((r) => setTimeout(r, wait))
        if (gen !== generation || !localOf(chatId).includes(entry)) return false
        return post(chatId, entry, tries + 1)
      }
      entry.state = 'failed'
      render(chatId)
      return false
    }
  }

  function newItem(m: NewQueued, chatId: string): LocalItem {
    const id = uuidv7()
    const item: QueuedMessage = { id, content: m.content, attachments: m.attachments, createdAt: new Date().toISOString(), ...(m.lead ? { lead: m.lead } : {}), ...(m.provenance.kind !== 'typed' ? { provenance: m.provenance } : {}) }
    const after = seenEnd(chatId)
    const body: AddQueuedBody = {
      id,
      content: m.content,
      attachmentIds: m.attachments.filter((a) => !a.unavailable).map((a) => a.id),
      ...(m.lead ? { lead: m.lead } : {}),
      ...(m.provenance.kind !== 'typed' ? { provenance: m.provenance } : {}),
      ...(after ? { after } : {}),
      timeZone: turnTimeZone(),
    }
    return { item, body, state: 'posting' }
  }

  function putEditing(chatId: string, itemId: string | null) {
    void api.call(API.queueEditing, { params: { id: chatId }, body: { itemId } }).catch(() => {})
  }

  return {
    userId: null,
    queues: {},
    editing: {},

    enqueue(userId, chatId, m) {
      switchUser(userId)
      if ((get().queues[chatId]?.items.length ?? 0) >= QUEUE_ITEMS_MAX) throw new QueueFull()
      const entry = newItem(m, chatId)
      local.set(chatId, [...localOf(chatId), entry])
      render(chatId)
      void post(chatId, entry)
    },

    remove(chatId, id) {
      const mine = localOf(chatId).find((l) => l.item.id === id)
      if (mine) {
        if (mine.state === 'posting') cancelled.add(id)
        dropLocal(chatId, id)
        render(chatId)
        return
      }
      const s = server.get(chatId)
      if (s) applyServer(chatId, { ...s, items: s.items.filter((i) => i.id !== id) })
      const gen = generation
      const since = heard.get(chatId) ?? 0
      void api.call(API.removeQueued, { params: { id: chatId, itemId: id } }).then((q) => { if (gen === generation) answered(chatId, since, q) }, (e: unknown) => { if (gen === generation) { sendingNow(e); refresh(chatId) } })
    },

    update(chatId, id, content) {
      const mine = localOf(chatId).find((l) => l.item.id === id)
      if (mine) {
        mine.item = { ...mine.item, content }
        mine.body = { ...mine.body, content }
        if (mine.state === 'posting') mine.edited = true
        render(chatId)
        return
      }
      const s = server.get(chatId)
      if (s) applyServer(chatId, { ...s, items: s.items.map((i) => (i.id === id ? { ...i, content } : i)) })
      const gen = generation
      const since = heard.get(chatId) ?? 0
      void api.call(API.editQueued, { params: { id: chatId, itemId: id }, body: { content } }).then((q) => { if (gen === generation) answered(chatId, since, q) }, (e: unknown) => { if (gen === generation) { sendingNow(e); refresh(chatId) } })
    },

    setEditing(chatId, id) {
      const before = get().editing[chatId] ?? null
      if (before === id) return
      set((s) => ({ editing: { ...s.editing, [chatId]: id } }))
      const timer = editTimers.get(chatId)
      if (timer) clearInterval(timer)
      editTimers.delete(chatId)
      if (id) {
        // said again while the edit is open: the server forgets an edit it has not heard of for 90 s (a closed tab)
        putEditing(chatId, id)
        editTimers.set(chatId, setInterval(() => putEditing(chatId, id), queueTimings.editingRefreshMs))
      } else putEditing(chatId, null)
    },

    async stopSends(chatId) {
      await api.call(API.queueStopSends, { params: { id: chatId } })
    },

    sendNow(chatId, extra) {
      const gen = generation
      const failed = localOf(chatId).filter((l) => l.state === 'failed')
      const added = extra ? newItem(extra, chatId) : null
      for (const l of failed) l.state = 'posting'
      if (added) local.set(chatId, [...localOf(chatId), added])
      render(chatId)
      void (async () => {
        // messages the server never took go to it first, in order (the server may send them at once)
        for (const l of failed) {
          if (await post(chatId, l)) continue
          if (gen !== generation) return
          // one did not go in: it and the rest stay paused here, in order
          for (const r of [...failed, ...(added ? [added] : [])]) if (r.state === 'posting' && localOf(chatId).includes(r)) r.state = 'failed'
          render(chatId)
          return
        }
        if (gen !== generation) return
        const s = server.get(chatId)
        if (!added && !(s?.items.length && s.paused)) return
        const since = heard.get(chatId) ?? 0
        try {
          const q = await api.call(API.sendQueuedNow, { params: { id: chatId }, body: added ? { extra: added.body } : {} })
          if (gen !== generation) return
          if (added) dropLocal(chatId, added.item.id)
          answered(chatId, since, q)
          render(chatId)
        } catch {
          if (gen !== generation) return
          // the typed message stays, paused here ("Send now" posts it again); the server's queue is read again
          if (added) added.state = 'failed'
          render(chatId)
          refresh(chatId)
        }
      })()
    },

    restore(userId, chatId) {
      switchUser(userId)
      refresh(chatId)
    },

    apply(chatId, queue) {
      heard.set(chatId, (heard.get(chatId) ?? 0) + 1)
      applyServer(chatId, queue)
    },

    refreshAll() {
      for (const chatId of new Set([...server.keys(), ...Object.keys(get().queues)])) if (server.get(chatId)?.items.length || get().queues[chatId]?.items.length) refresh(chatId)
    },

    reset() {
      clearAll()
      uploaded.clear()
      set({ userId: null, queues: {}, editing: {} })
    },
  }
})

// ---------------- which chats have my waiting messages, for the next page load ----------------
/** The chats where messages of mine waited when this browser last heard (a hint, the server is the truth): after a
 * reload a room's side chat with waiting messages opens by itself on a computer (components/rooms/SideChatPanel.tsx
 * queuedIn) without asking the server for every room. Under the queue prefix, so a sign-out clears it (lib/localData.ts). */
export const queuedHintKey = (userId: string) => `${QUEUE_KEY_PREFIX}hint:${userId}`
function writeHint(userId: string | null, queues: Record<string, ChatQueue>) {
  if (!userId) return
  try {
    const ids = Object.keys(queues).filter((id) => queues[id]?.items.length)
    if (ids.length) localStorage.setItem(queuedHintKey(userId), JSON.stringify(ids))
    else localStorage.removeItem(queuedHintKey(userId))
  } catch { /* no storage here: the hint is only a shortcut */ }
}
/** the chats the hint names (empty: none, or no storage) */
export function queuedHint(userId: string): string[] {
  try {
    const v = JSON.parse(localStorage.getItem(queuedHintKey(userId)) ?? '[]') as unknown
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Stop pressed in this window (the chat page's Stop, the room side chat's): like Claude Code's Esc, what waits goes as
 * soon as the answer has stopped instead of pausing (docs/decisions/20261129-cancel-sends-queued.md). The server is
 * told first; if that fails the Stop still goes (they then pause, "Send now"). A stop that failed is thrown. */
export async function stopAndSendQueued(chatId: string): Promise<void> {
  const s = useSendQueue.getState()
  if (s.queues[chatId]?.items.length) await s.stopSends(chatId).catch(() => {})
  await useChats.getState().stop(chatId)
}

/** The person's waiting messages in a chat (undefined when none). */
export const useQueued = (chatId: string) => useSendQueue((s) => s.queues[chatId])

// ---------------- the queue an older page kept in this browser ----------------
/** people whose stored queues this page load has uploaded already (or is uploading) */
const uploaded = new Set<string>()

/** what the server is sent for one stored message (null: nothing to send, an empty message) */
function uploadBody(it: StoredQueued): AddQueuedBody | null {
  const attachmentIds = it.attachments.filter((a) => !a.unavailable).map((a) => a.id)
  if (!it.content.trim() && !attachmentIds.length) return null
  return {
    id: it.id,
    content: it.content,
    attachmentIds,
    ...(it.lead ? { lead: it.lead } : {}),
    ...(it.provenance && it.provenance.kind !== 'typed' ? { provenance: it.provenance } : {}),
    timeZone: turnTimeZone(),
    upload: true,
    ...(IsoTime.safeParse(it.createdAt).success ? { createdAt: it.createdAt } : {}),
  }
}

/** The server is sending that message right now (409 queue_sending): the change did not happen; say why, in its words
 * (the queue is read again, so the message shows as it is). */
function sendingNow(e: unknown) {
  if (e instanceof ApiError && e.status === 409 && e.body.params?.reason === 'queue_sending') toast({ level: 'info', text: e.body.message })
}

/** A refusal of an uploaded message that will never pass (QA review of #1205): a file that is no longer there or that a
 * shared chat cannot take, a message the server will not keep, a full queue. */
const attachmentRefused = (e: ApiError) => e.status === 400 && (e.body.params?.reason === 'team_files_unavailable' || !!e.body.fields?.['body.attachmentIds'])
const willNotPass = (e: ApiError) => e.status === 400 || (e.status === 409 && (e.body.params?.reason === 'shared_chat_upload' || e.body.params?.reason === 'queue_full'))

/**
 * The queues an older page kept in this browser for `userId` (mycel.queue:<user>:<chat>), each message posted in order
 * with `upload`: the server keeps them paused ("Send now"), and a second upload of the same queue (another tab, a
 * second try) changes nothing, as the ids are the same. A message whose files are refused goes again without them; one
 * the server will never take (any other 400, a computer file in a shared chat, a full queue) is dropped, and the person
 * is told once that some could not be restored, so a stored queue never loops on every load. A queue goes from storage
 * once all of it went in or was dropped, or when the chat is gone or no longer mine (404, 403); on any other failure
 * (offline, a 5xx) it stays and is tried again on the next load.
 */
export async function uploadStoredQueues(userId: string): Promise<void> {
  if (uploaded.has(userId)) return
  uploaded.add(userId)
  let store: Storage
  try {
    if (typeof localStorage === 'undefined') return
    store = localStorage
  } catch {
    return
  }
  const prefix = queueKey(userId, '')
  const keys: string[] = []
  try {
    for (let i = 0; i < store.length; i++) {
      const k = store.key(i)
      if (k?.startsWith(prefix)) keys.push(k)
    }
  } catch {
    return
  }
  let lost = 0
  for (const key of keys) {
    const chatId = key.slice(prefix.length)
    let raw: string | null = null
    try { raw = store.getItem(key) } catch { continue }
    const stored = parseQueue(raw)
    let done = true
    let last: ChatQueue | null = null
    for (const it of stored?.items ?? []) {
      const body = uploadBody(it)
      if (!body) continue
      try {
        last = await api.call(API.addQueued, { params: { id: chatId }, body })
      } catch (e) {
        // the chat is gone or no longer mine: nothing to keep them for
        if (e instanceof ApiError && (e.status === 404 || e.status === 403)) break
        if (!(e instanceof ApiError) || !willNotPass(e)) { done = false; break }
        // its files cannot come along: the text goes on its own, when there is any
        if (attachmentRefused(e) && body.attachmentIds.length && body.content.trim()) {
          try {
            last = await api.call(API.addQueued, { params: { id: chatId }, body: { ...body, attachmentIds: [] } })
            lost++
            continue
          } catch (e2) {
            if (!(e2 instanceof ApiError) || !willNotPass(e2)) { done = false; break }
          }
        }
        lost++
      }
    }
    if (done) try { store.removeItem(key) } catch { /* blocked: tried again next time, the server dedupes */ }
    // the chat is open here: it shows them now
    const s = useSendQueue.getState()
    if (last && s.userId === userId) s.apply(chatId, last)
  }
  if (lost) toast({ level: 'warn', text: t('outbox.notRestored', { n: lost }) })
}
/** tests: forget which people were uploaded in this page load */
export const forgetUploadsForTest = () => uploaded.clear()
