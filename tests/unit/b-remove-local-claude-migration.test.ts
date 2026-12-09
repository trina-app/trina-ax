// Local Claude Code removed (docs/decisions/20261209-remove-local-claude-code.md): migration 483 cleans what 0.47.x
// wrote. Its chats become Claude Code chats (a full Claude id model back to the default, its CLI session dropped), its
// answers and turns read as Claude's, Extra high / Max become High, its Always-allow rules, chat modes and dev tokens
// go, and the Admin switch's key leaves engines.enabled. Rows of other engines and other kinds are untouched.
import { afterAll, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { makeEnv } from '../lib/env'
import { MIGRATIONS_DIR } from '../../server/src/db'
import { enginesEnabled } from '../../server/src/admin/settings'
import { effortOf } from '../../server/src/chat/runtime'
import { UserPrefs } from '@mycel/shared/api'

const env = makeEnv('b-remove-local-claude-migration')
afterAll(() => env.db.close())
const db = env.db
const SQL = fs.readFileSync(path.join(MIGRATIONS_DIR, '483_b_remove_local_claude.sql'), 'utf8')
const now = new Date().toISOString()

test('483: Local Claude Code data becomes plain Claude Code data, or goes', () => {
  // as 0.47.x wrote it
  db.query("INSERT INTO chats (id, user_id, engine, model, effort, engine_session_id, engine_session_leaf_id) VALUES ('c-local', 'alice', 'local-claude', 'claude-opus-5-5', 'max', 'cli-sess', 'm-1')").run()
  db.query("INSERT INTO chats (id, user_id, engine, model, effort) VALUES ('c-local-alias', 'alice', 'local-claude', 'sonnet', 'xhigh')").run()
  db.query("INSERT INTO chats (id, user_id, engine, model, effort, engine_session_id) VALUES ('c-server', 'alice', 'claude-code', 'opus', 'quick', 'srv-sess')").run()
  db.query("INSERT INTO chats (id, user_id, engine, model) VALUES ('c-codex', 'alice', 'codex', 'gpt-5.5')").run()
  db.query("INSERT INTO messages (id, chat_id, role, content, engine, created_at) VALUES ('m-1', 'c-local', 'assistant', 'done', 'local-claude', ?)").run(now)
  db.query("INSERT INTO messages (id, chat_id, role, content, engine, created_at) VALUES ('m-2', 'c-codex', 'assistant', 'done', 'codex', ?)").run(now)
  db.query("INSERT INTO turns (id, chat_id, user_id, engine, effort) VALUES ('t-1', 'c-local', 'alice', 'local-claude', 'max')").run()
  db.query("UPDATE users SET prefs = ? WHERE id = 'alice'").run(JSON.stringify({ theme: 'dark', effort: 'max' }))
  db.query("UPDATE users SET prefs = ? WHERE id = 'bob'").run(JSON.stringify({ theme: 'light', engine: 'local-claude', model: 'claude-opus-5-5' }))
  db.query("INSERT INTO card_always_allow (user_id, kind, created_at) VALUES ('alice', 'devagent:Bash(bun test:*)', ?), ('alice', 'share', ?)").run(now, now)
  db.query("INSERT INTO chat_card_approvals (chat_id, user_id, kind, target, detail, created_at) VALUES ('c-local', 'alice', 'devagent_mode', '', '{\"mode\":\"full\"}', ?)").run(now)
  db.query("INSERT INTO proxy_tokens (token_hash, turn_id, user_id, expires_at, family) VALUES ('h-dev', 't-1', 'alice', ?, 'dev'), ('h-claude', 't-1', 'alice', ?, 'anthropic')").run(now, now)
  db.query("INSERT INTO settings (key, value) VALUES ('engines.enabled', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify({ 'claude-code': true, codex: false, 'local-claude': true }))
  // the parser already ignores the old key
  expect(enginesEnabled(db)).toEqual({ 'claude-code': true, codex: false, api: true })

  db.exec(SQL)

  const chat = (id: string) => db.query('SELECT engine, model, effort, engine_session_id AS s, engine_session_leaf_id AS l FROM chats WHERE id = ?').get(id)
  expect(chat('c-local')).toEqual({ engine: 'claude-code', model: null, effort: 'thorough', s: null, l: null })
  expect(chat('c-local-alias')).toEqual({ engine: 'claude-code', model: 'sonnet', effort: 'thorough', s: null, l: null })
  expect(chat('c-server')).toEqual({ engine: 'claude-code', model: 'opus', effort: 'quick', s: 'srv-sess', l: null })
  expect(chat('c-codex')).toMatchObject({ engine: 'codex', model: 'gpt-5.5' })
  expect(db.query("SELECT id, engine FROM messages WHERE id IN ('m-1', 'm-2') ORDER BY id").all()).toEqual([{ id: 'm-1', engine: 'claude-code' }, { id: 'm-2', engine: 'codex' }])
  expect(db.query("SELECT engine, effort FROM turns WHERE id = 't-1'").get()).toEqual({ engine: 'claude-code', effort: 'thorough' })
  expect(effortOf('thorough')).toBe('thorough')
  // prefs still parse whole (the theme is kept)
  const prefs = (id: string) => JSON.parse((db.query('SELECT prefs FROM users WHERE id = ?').get(id) as { prefs: string }).prefs)
  expect(prefs('alice')).toEqual({ theme: 'dark', effort: 'thorough' })
  expect(prefs('bob')).toEqual({ theme: 'light' })
  expect(UserPrefs.safeParse(prefs('alice')).success).toBe(true)
  expect(UserPrefs.safeParse(prefs('bob')).success).toBe(true)
  expect(db.query("SELECT kind FROM card_always_allow WHERE user_id = 'alice'").all()).toEqual([{ kind: 'share' }])
  expect(db.query("SELECT COUNT(*) AS n FROM chat_card_approvals WHERE kind = 'devagent_mode'").get()).toEqual({ n: 0 })
  expect(db.query("SELECT family FROM proxy_tokens WHERE turn_id = 't-1'").all()).toEqual([{ family: 'anthropic' }])
  expect(JSON.parse((db.query("SELECT value FROM settings WHERE key = 'engines.enabled'").get() as { value: string }).value)).toEqual({ 'claude-code': true, codex: false })

  // a second run changes nothing (a rollback to 0.47.x and back finds clean rows)
  db.exec(SQL)
  expect(chat('c-local')).toEqual({ engine: 'claude-code', model: null, effort: 'thorough', s: null, l: null })
})
