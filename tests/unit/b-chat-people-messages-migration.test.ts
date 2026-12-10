// Migration 484 (docs/decisions/20261210-shared-chat-group-chat.md "Data") is additive, reader 1: an older build's
// queries over `messages` (the tree, a page, the writers, the search's pass) return the same rows before and after it,
// with people messages written; a mute becomes the level 'off'; the view reads both notice tables; a deleted people
// message takes its notices with it.
import { afterAll, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { MIGRATIONS_DIR, openDb } from '../../server/src/db'
import { seed } from '../lib/fixtures'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mig484-'))
afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))

/** the queries an older build (0.47.x, before 484) runs over messages, as they were written then */
const OLD_COLS = 'id, chat_id, parent_id, role, author_id, content, attachments, steps, status, error, turn_id, engine, model, files, client_message_id, created_at, updated_at, stop_reason, history_trimmed, history_small_model, stopped_for, fork_copy, withheld_copy'
const OLDER: [string, (string | number)[]][] = [
  [`SELECT ${OLD_COLS} FROM messages WHERE chat_id = ? AND parent_id IS NULL ORDER BY created_at, id`, ['c1']],
  [`SELECT ${OLD_COLS} FROM messages WHERE chat_id = ? AND parent_id = ? ORDER BY created_at, id`, ['c1', 'q1']],
  [`SELECT ${OLD_COLS} FROM messages WHERE id = ?`, ['a1']],
  ["SELECT 1 FROM messages WHERE chat_id = ? AND role = 'user' AND author_id IS NOT NULL AND author_id <> ? LIMIT 1", ['c1', 'alice']],
  ["SELECT id, parent_id, role, content, created_at, status, engine, model, attachments FROM messages WHERE chat_id = ?", ['c1']],
  ["SELECT m.chat_id AS chat, u.id AS id, MAX(m.rowid) AS last FROM users u CROSS JOIN messages m ON m.author_id = u.id WHERE m.role = 'user' AND m.chat_id = ? GROUP BY m.chat_id, u.id", ['c1']],
  ["SELECT COUNT(*) n FROM chat_message_notices WHERE user_id = ? AND chat_id = ? AND read_at IS NULL AND suppressed = 0", ['bob', 'c1']],
  ["SELECT * FROM messages ORDER BY id", []],
]

test('484: an older build reads messages as before; mutes become levels; the view joins both notice tables', () => {
  // the database as 483 left it
  const before = path.join(dir, 'before')
  fs.mkdirSync(before)
  // (484 and the B migrations after it, which build on its tables: 485 adds chat_people_messages.via)
  for (const f of fs.readdirSync(MIGRATIONS_DIR)) if (!(/^4\d\d_/.test(f) && Number(f.slice(0, 3)) >= 484)) fs.copyFileSync(path.join(MIGRATIONS_DIR, f), path.join(before, f))
  const db = openDb(path.join(dir, 'app.db'), { migrationsDir: before })
  seed(db)
  const at = (s: number) => new Date(Date.UTC(2026, 11, 10, 12, 0, s)).toISOString()
  db.query("INSERT INTO chats (id, user_id, engine, people_shared_at) VALUES ('c1', 'alice', 'claude-code', ?)").run(at(0))
  db.query("INSERT INTO messages (id, chat_id, role, author_id, content, status, created_at) VALUES ('q1', 'c1', 'user', 'alice', 'hello', 'done', ?)").run(at(1))
  db.query("INSERT INTO messages (id, chat_id, parent_id, role, content, status, created_at) VALUES ('a1', 'c1', 'q1', 'assistant', 'hi', 'done', ?)").run(at(2))
  db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, created_at) VALUES ('q2', 'c1', 'a1', 'user', 'bob', 'more', 'done', ?)").run(at(3))
  db.query("INSERT INTO chat_message_notices (id, user_id, event_type, source_id, chat_id, by_user, kind, created_at) VALUES ('n1', 'alice', 'chat.message', 'q2', 'c1', 'bob', 'message', ?)").run(at(3))
  db.query("INSERT INTO chat_mutes (chat_id, user_id, created_at) VALUES ('c1', 'carol', ?)").run(at(4))
  const old = () => OLDER.map(([sql, args]) => db.query(sql).all(...args))
  const was = old()

  db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, '484_b_chat_people_messages.sql'), 'utf8'))
  // the new build writes people messages and their notices, and a message to Trina with a quote and a mention
  db.query("INSERT INTO chat_people_messages (id, chat_id, author_id, content, created_at) VALUES ('p1', 'c1', 'bob', 'between us', ?)").run(at(5))
  db.query("INSERT INTO chat_people_notices (id, user_id, event_type, source_id, chat_id, by_user, kind, created_at) VALUES ('pn1', 'alice', 'chat.message', 'p1', 'c1', 'bob', 'message', ?)").run(at(5))
  // (an older build's own columns only: the new ones take their defaults, so its rows read the same)
  const now = old()
  expect(now.slice(0, 7)).toEqual(was.slice(0, 7))
  // every message row an older build reads is the same, column for column (the new columns are not in its queries)
  const NEW = new Set(['reply_kind', 'reply_id', 'reply_quote', 'mentions'])
  expect((now[7] as Record<string, unknown>[]).map((r) => Object.fromEntries(Object.entries(r).filter(([k]) => !NEW.has(k))))).toEqual(was[7] as Record<string, unknown>[])
  // a new message to Trina with a quote is still a plain row for the older queries
  db.query("INSERT INTO messages (id, chat_id, parent_id, role, author_id, content, status, created_at, reply_kind, reply_id, mentions) VALUES ('q3', 'c1', 'a1', 'user', 'bob', 'about that', 'done', ?, 'people', 'p1', '[\"alice\"]')").run(at(6))
  expect(db.query(`SELECT ${OLD_COLS} FROM messages WHERE id = 'q3'`).get()).toMatchObject({ id: 'q3', role: 'user', parent_id: 'a1' })
  expect(db.query("SELECT mentions FROM messages WHERE id = 'q1'").get()).toEqual({ mentions: '[]' })

  // a mute is the level 'off'
  expect(db.query('SELECT chat_id, user_id, level FROM chat_notify_levels').all()).toEqual([{ chat_id: 'c1', user_id: 'carol', level: 'off' }])
  // the view: both tables, with where each came from
  expect(db.query('SELECT id, source_kind FROM chat_notices_all ORDER BY id').all()).toEqual([{ id: 'n1', source_kind: 'answer' }, { id: 'pn1', source_kind: 'people' }])
  // a people message deleted for good takes its notices; the chat takes its people messages
  db.query("DELETE FROM chat_people_messages WHERE id = 'p1'").run()
  expect(db.query("SELECT COUNT(*) n FROM chat_people_notices").get()).toEqual({ n: 0 })
  db.query("INSERT INTO chat_people_messages (id, chat_id, author_id, content, created_at) VALUES ('p2', 'c1', 'bob', 'x', ?)").run(at(7))
  db.query("DELETE FROM chats WHERE id = 'c1'").run()
  expect(db.query("SELECT COUNT(*) n FROM chat_people_messages").get()).toEqual({ n: 0 })
  expect(db.query("SELECT COUNT(*) n FROM chat_notify_levels").get()).toEqual({ n: 0 })
  db.close()
})
