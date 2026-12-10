// Messages a person sends while an answer is still running ("waiting to send", like Claude Code's queued input).
// Since 2026-12-07 they wait on the server, which sends them when the answer ends (store/sendQueue.ts,
// docs/decisions/20261207-server-send-queue.md). What is left here is the queue an older page kept in this browser's
// storage: read once, uploaded to the server (store/sendQueue.ts uploadStoredQueues), then removed.
import { storedProvenance, type Provenance } from './provenance'
import { z } from 'zod'
import { Attachment, MESSAGE_ATTACHMENTS_MAX, QUEUE_ITEMS_MAX as SERVER_QUEUE_ITEMS_MAX, type Attachment as AttachmentT } from '@mycel/shared/api'

/** At most this many waiting messages per chat (the composer says so and keeps the text). */
export const QUEUE_ITEMS_MAX = SERVER_QUEUE_ITEMS_MAX

/** A waiting message as an older page stored it. */
export interface StoredQueued {
  /** uuidv7; the server keeps it as the item's id, so two devices uploading the same queue make one copy */
  id: string
  content: string
  attachments: AttachmentT[]
  author: { id: string; name: string }
  createdAt: string
  /** what goes on top of the text when it is sent (a room's side chat: the thread line or the quoted message) */
  lead?: string
  /** what of `content` the app wrote (lib/provenance.ts); absent: typed */
  provenance?: Provenance
}
/** A chat's queue as an older page stored it. */
export interface StoredQueue {
  items: StoredQueued[]
  paused: 'stopped' | 'error' | 'away' | null
  after: string | null
}

// ---------------- kept in this browser by older pages ----------------
const PREFIX = 'mycel.queue:'
export const QUEUE_KEY_PREFIX = PREFIX
export const queueKey = (userId: string, chatId: string) => `${PREFIX}${userId}:${chatId}`

/**
 * What a stored queue may hold. Never stricter than what the older page wrote: a queue that fails to parse would never
 * be uploaded, and its messages would be lost. A message taken back after a 409 went in front of those typed
 * meanwhile, so a queue could briefly hold more than QUEUE_ITEMS_MAX (the server takes up to 50 in an upload).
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
export function parseQueue(raw: string | null): StoredQueue | null {
  if (!raw) return null
  try {
    const r = Stored.safeParse(JSON.parse(raw))
    return r.success && r.data.items.length ? { items: r.data.items, paused: r.data.paused, after: r.data.after } : null
  } catch {
    return null
  }
}
/** The stored shape older pages wrote (tests seed it; nothing in the app writes it any more). */
export const serializeQueue = (q: StoredQueue) => JSON.stringify({ v: 1, items: q.items, paused: q.paused, after: q.after })
