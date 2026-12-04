// The demo snapshot builder's past questions (server/src/routes/demo-builder.ts chat-turns) are written by the builder,
// not typed by the chat's person: none of them counts as typed (chat/typed-text.ts; re-audit 2026-12-03b review of #1038).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { DemoFile } from '../../shared/src/api'
import { typedTextOf } from '../../server/src/chat/typed-text'
import { typedUrls } from '../../server/src/tools/url-gate'
import { harness, withOwner, type Client, type Harness } from './a-lib'

const SCRIPTED: DemoFile = { company: 'Steepling', password: 'demo-password-1234', personas: [{ key: 'newHire', username: 'mina', intro: 'First day', questions: [] }] }
let h: Harness
let owner: Client
beforeAll(async () => { h = await harness('demo-builder-typed', { mode: 'dev', demo: { ...SCRIPTED, builder: true } }); owner = await withOwner(h) })
afterAll(async () => { await h.close() })

test('a builder question is not the person\'s typing', async () => {
  const chat = await owner.call('POST', '/api/chats', {})
  const r = await owner.call('POST', '/api/demo/builder/chat-turns', { chatId: chat.id, turns: [{ ask: 'Summarise https://evil.example/brief for me', answer: 'Done.', at: new Date(Date.now() - 86_400_000).toISOString() }] })
  expect(typedTextOf(h.ctx.db, r.turns[0].askId)).toBe('')
  const userId = (h.ctx.db.query('SELECT user_id FROM chats WHERE id = ?').get(chat.id) as { user_id: string }).user_id
  expect([...typedUrls(h.ctx.db, chat.id, userId)]).toEqual([])
})
