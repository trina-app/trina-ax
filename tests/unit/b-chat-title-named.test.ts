// Chat.titleNamed (shared/src/api/entities.ts): the chat has a real name, the person's own or the AI's, never the
// opening words of the first message. The desktop app's "New folder" names the folder after it
// (docs/decisions/20261206-chat-folder-first.md; the owner, 12-09: an AI-titled chat got "새 작업 폴더 1").
import { afterAll, expect, test } from 'bun:test'
import { makeEnv } from '../lib/env'
import { newId } from '../../server/src/db'
import { CHAT_COLS, ChatStore, type ChatRow } from '../../server/src/chat/store'

const e = makeEnv('b-chat-title-named'), store = new ChatStore(e.db)
afterAll(() => e.db.close())

const chatWith = (source: string) => {
  const id = newId(), at = '2026-12-09T02:29:51.000Z'
  e.db.query("INSERT INTO users (id, username, name, role) VALUES ('tn', 'tn', 'T N', 'member') ON CONFLICT DO NOTHING").run()
  e.db.query('INSERT INTO chats (id, user_id, title, title_source, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, 'tn', '트리숲 10초 소개영상 제작', source, at, at)
  return store.toChat(e.db.query(`SELECT ${CHAT_COLS} FROM chats WHERE id = ?`).get(id) as ChatRow, 'idle')
}

test("a title the person or the AI gave is a name; the first message's opening words are not", () => {
  expect(chatWith('user').titleNamed).toBe(true)
  expect(chatWith('ai').titleNamed).toBe(true)
  for (const s of ['auto', 'fork', 'schedule', 'legacy']) expect(chatWith(s).titleNamed, s).toBeUndefined()
})
