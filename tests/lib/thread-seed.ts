// Threads under AI answers are read-only since a shared chat became a group chat
// (docs/decisions/20261210-shared-chat-group-chat.md "Rule, replies"): POST …/thread answers 409 threads_closed. The
// replies a team already has stay readable and deletable, so the tests of reading, deleting, notices and the AI's
// answer_comments tool seed them straight into the database, as an older build (chat/threads.ts sendReply before
// 20261210) wrote them.
import type { Database } from 'bun:sqlite'
import { uuidv7 } from '@mycel/shared/api'
import type { AppContext } from '../../server/src/context'
import { threadVisibleTo } from '../../server/src/chat/threads'
import { notificationsOf } from '../../server/src/notifications/service'

export type SeededReply = { id: string; chat_id: string; root_id: string; author_id: string | null; content: string; client_id: string | null; created_at: string; mentions: string }
export type SeedReplyInput = { chatId: string; rootId: string; authorId: string | null; content: string; mentions?: string[]; clientId?: string | null; at?: string }

/** One reply row, nothing else (no follow, no notice). */
export function seedReply(db: Database, o: SeedReplyInput): SeededReply {
  const r: SeededReply = {
    id: uuidv7(), chat_id: o.chatId, root_id: o.rootId, author_id: o.authorId, content: o.content,
    client_id: o.clientId === undefined ? 'seed-' + crypto.randomUUID() : o.clientId, created_at: o.at ?? new Date().toISOString(), mentions: JSON.stringify(o.mentions ?? []),
  }
  db.query('INSERT INTO chat_thread_replies (id, chat_id, root_id, author_id, content, client_id, created_at, mentions) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .run(r.id, r.chat_id, r.root_id, r.author_id, r.content, r.client_id, r.created_at, r.mentions)
  return r
}

/** A follow of a thread; `read`: the newest reply they have read (never moved back). */
export function seedFollow(db: Database, o: { rootId: string; chatId: string; userId: string; read?: string | null; at?: string }) {
  db.query(`INSERT INTO chat_thread_follows (root_id, user_id, chat_id, last_read_id, created_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(root_id, user_id) DO UPDATE SET last_read_id = CASE WHEN excluded.last_read_id IS NOT NULL AND (chat_thread_follows.last_read_id IS NULL OR chat_thread_follows.last_read_id < excluded.last_read_id) THEN excluded.last_read_id ELSE chat_thread_follows.last_read_id END`)
    .run(o.rootId, o.userId, o.chatId, o.read ?? null, o.at ?? new Date().toISOString())
}

/**
 * A reply with what an older build kept with it: the answer's asker follows (nothing read), the author follows (their
 * own reply read), a mentioned person follows from the reply before; each other follower who still sees the thread
 * gets their notice (notifications/service.ts chatThreadReply, one open row per thread, updated in place). No live
 * event and no desktop notice: those were of a send, which no longer happens.
 */
export function seedThreadReply(ctx: AppContext, o: SeedReplyInput & { asker?: string | null }): SeededReply {
  const db = ctx.db
  const prev = (db.query('SELECT id FROM chat_thread_replies WHERE root_id = ? ORDER BY id DESC LIMIT 1').get(o.rootId) as { id: string } | null)?.id ?? null
  const r = seedReply(db, o)
  if (o.asker && o.asker !== o.authorId) seedFollow(db, { rootId: r.root_id, chatId: r.chat_id, userId: o.asker, at: r.created_at })
  if (o.authorId) seedFollow(db, { rootId: r.root_id, chatId: r.chat_id, userId: o.authorId, read: r.id, at: r.created_at })
  for (const id of o.mentions ?? []) {
    db.query('INSERT INTO chat_thread_follows (root_id, user_id, chat_id, last_read_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(root_id, user_id) DO NOTHING').run(r.root_id, id, r.chat_id, prev, r.created_at)
  }
  const followers = db.query('SELECT user_id FROM chat_thread_follows WHERE root_id = ? AND user_id IS NOT ?').all(r.root_id, o.authorId) as { user_id: string }[]
  for (const f of followers) {
    if (!threadVisibleTo(ctx, f.user_id, r.chat_id, r.root_id)) continue
    notificationsOf(ctx).chatThreadReply(f.user_id, { chatId: r.chat_id, rootId: r.root_id, replyId: r.id, by: o.authorId ?? '', mention: (o.mentions ?? []).includes(f.user_id) }, r.created_at)
  }
  return r
}
