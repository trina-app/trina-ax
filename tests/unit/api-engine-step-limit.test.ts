// The API engine's tool rounds per answer (limits audit 1 #31): the team's answerStepLimit, as Claude Code's
// --max-turns, not a fixed 30. A fake OpenAI-compatible server stands in for the model; the turn is a real chat turn.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type EngineId } from '@mycel/shared/api'
import { setSetting } from '../../server/src/admin/settings'
import { waitFor } from '../lib/wait'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { writeApiEngine } from '../../server/src/engine/api-agent'

setDefaultTimeout(90_000)

/** SSE body of one Chat Completions answer: text and tool calls */
function sse(o: { text?: string; calls?: { id: string; name: string; args: string }[] }): string {
  const lines: unknown[] = []
  if (o.text) lines.push({ choices: [{ delta: { content: o.text } }] })
  for (const [i, c] of (o.calls ?? []).entries()) lines.push({ choices: [{ delta: { tool_calls: [{ index: i, id: c.id, function: { name: c.name, arguments: c.args } }] } }] })
  lines.push({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })
  return lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join('') + 'data: [DONE]\n\n'
}

let h: Harness
let alice: TestSocket, erin: TestSocket
let mock: ReturnType<typeof Bun.serve>
const script: string[] = []
const rounds = (n: number, last: string) => {
  for (let i = 0; i < n; i++) script.push(sse({ calls: [{ id: `c${i}`, name: 'list', args: '{"path":"shared"}' }] }))
  script.push(sse({ text: last }))
}
const setLimit = (n: number) => h.api('carol').call(API.updateSettings, { body: { answerStepLimit: n } })
const clear = () => h.ctx.db.query("DELETE FROM settings WHERE key = 'answerStepLimit'").run()

beforeAll(async () => {
  mock = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) { if (req.method === 'GET') return Response.json({ data: [{ id: 'm-1' }] }); await req.json(); return new Response(script.shift() ?? sse({ text: '(no script)' })) } })
  h = await startHarness({ name: 'api-engine-step-limit', concurrency: 2 })
  writeApiEngine(h.ctx.config.dataDir, { baseUrl: `http://127.0.0.1:${mock.port}/v1`, model: 'm-1', label: 'M1' })
  const confs = h.rt().engines.get()
  confs.api = { baseUrl: `http://127.0.0.1:${mock.port}/v1`, model: 'm-1', label: 'M1', key: null }
  delete confs.problems.api
  alice = await h.ws('alice'); await alice.next('hello')
  // erin is a guest whose AI runs on the team's connection (as b-guests-turn marks one)
  const db = h.ctx.db
  db.query('UPDATE users SET guest = 1 WHERE id = ?').run('erin')
  const team = db.query("SELECT id FROM engine_credentials WHERE owner_user_id IS NULL LIMIT 1").get() as { id: string } | null
  db.query("INSERT INTO guests (user_id, place_kind, place_id, ai, team_credential_id, created_at) VALUES ('erin', 'room', 'r-1', 'team', ?, ?)").run(team?.id ?? null, new Date().toISOString())
  // her monthly limit: with it her AI is on (guestAiChoice), so the send is taken and the turn is what refuses the API
  // engine (with her AI off the send itself is refused first: guest_ai_off, b-chat-people-messages)
  db.query("INSERT INTO budgets (id, subject_type, subject_id, period, limit_usd, action) VALUES ('b-erin', 'user', 'erin', 'month', 5, 'block')").run()
  erin = await h.ws('erin', { windowId: 'win-erin-api' }); await erin.next('hello')
})
afterAll(async () => { clear(); await h.close(); mock.stop(true) })

async function answer(content: string, user = 'alice', ws?: TestSocket) {
  const chat = await h.api(user).call(API.createChat, { body: { engine: 'api' as EngineId } })
  const r = await h.api(user).call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [], engine: 'api' as EngineId } })
  const done = (await (ws ?? alice).next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 120_000)).data.message
  const lists = (h.ctx.db.query("SELECT COUNT(*) AS n FROM tool_events WHERE turn_id = ? AND tool = 'list'").get(r.turnId) as { n: number }).n
  return { done, lists }
}

describe('API engine: tool rounds per answer', () => {
  test('35 rounds with the team limit at 40: the answer finishes (before: it paused at 30)', async () => {
    try {
      await setLimit(40)
      rounds(35, 'all 35 done')
      const { done, lists } = await answer('go through them')
      expect(done).toMatchObject({ status: 'done', content: 'all 35 done' })
      expect(done.stopReason).toBeUndefined()
      expect(lists).toBe(35)
    } finally { clear(); script.length = 0 }
  })

  test('at the team limit the answer pauses with "continue", as with Claude Code', async () => {
    try {
      await setLimit(10)
      rounds(12, 'never said')
      const { done, lists } = await answer('go through them')
      expect(done).toMatchObject({ status: 'done', stopReason: 'tool_limit' })
      expect(done.content).not.toContain('never said')
      expect(lists).toBe(10)
    } finally { clear(); script.length = 0 }
  })

  test('a guest never runs on the API engine (credentials/guest-ai.ts), so no round of theirs goes past the guest cap', async () => {
    // the turn ends before any model request
    try {
      await setLimit(500)
      rounds(155, 'never said')
      const left = script.length
      const { done, lists } = await answer('go through them', 'erin', erin)
      expect(done.error).toMatchObject({ params: { reason: 'guest_no_ai' } })
      expect(lists).toBe(0)
      expect(script.length).toBe(left)
    } finally { clear(); script.length = 0 }
  })

  test('a scheduled run on the API engine takes the team limit, as a watched chat does (parity audit D2: no 150 cap)', async () => {
    try {
      await setLimit(60)
      setSetting(h.ctx.db, 'defaultEngine', 'api')
      rounds(65, 'never said')
      const s = h.rt().schedules.create('alice', { title: 'API rounds', prompt: 'go through them', repeat: 'daily', time: '09:00' }, undefined,
        { allowedUrls: [], writeConnections: [], save: null, sources: [], personalSends: [] })
      const { chatId } = h.rt().schedules.runNow('alice', s.id)
      let turn: { id: string; status: string; stop_reason: string | null; engine: string } | null = null
      await waitFor(() => {
        turn = h.ctx.db.query('SELECT t.id, t.status, t.stop_reason, c.engine FROM turns t JOIN chats c ON c.id = t.chat_id WHERE t.chat_id = ?').get(chatId) as typeof turn
        return !!turn && ['done', 'error', 'stopped', 'interrupted'].includes(turn.status)
      }, { timeoutMs: 120_000 })
      expect(turn!).toMatchObject({ engine: 'api', status: 'done', stop_reason: 'tool_limit' })
      expect((h.ctx.db.query("SELECT COUNT(*) AS n FROM tool_events WHERE turn_id = ? AND tool = 'list'").get(turn!.id) as { n: number }).n).toBe(60)
      // the same team limit in a chat someone watches
      script.length = 0
      rounds(50, 'all 50 done')
      const watched = await answer('go through them')
      expect(watched.done).toMatchObject({ status: 'done', content: 'all 50 done' })
      expect(watched.lists).toBe(50)
    } finally { clear(); setSetting(h.ctx.db, 'defaultEngine', 'claude-code'); script.length = 0 }
  })
})
