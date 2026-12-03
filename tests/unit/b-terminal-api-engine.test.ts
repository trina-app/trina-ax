// Engine parity for the desktop terminal tools (plan docs/AGENTS/plan/20261201-1543-terminal-always-shared.md (j)): the
// API engine gets the same terminal tools as the other engines when the turn comes from the person's desktop app, and
// none from the web. The fake model server keeps the tool names of each request it gets.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type EngineId } from '@mycel/shared/api'
import { TERMINAL_BRIDGE_VERSION_SHARED } from '@mycel/shared'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { writeApiEngine } from '../../server/src/engine/api-agent'
import { setMemberChoice } from '../../server/src/admin/engine-choice'

setDefaultTimeout(60_000)
const WINDOW = 'win-alice-api-term'
let h: Harness
let desk: TestSocket, web: TestSocket
let mock: ReturnType<typeof Bun.serve>
/** the tool names of each request to the model, in order */
const asked: string[][] = []
const done = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }) + '\n\ndata: ' + JSON.stringify({ choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } }) + '\n\ndata: [DONE]\n\n'

beforeAll(async () => {
  mock = Bun.serve({
    port: 0, hostname: '127.0.0.1',
    async fetch(req) {
      if (req.method === 'GET') return Response.json({ data: [{ id: 'm-1' }] })
      const body = (await req.json()) as { tools?: { function?: { name?: string }; name?: string }[] }
      asked.push((body.tools ?? []).map((t) => t.function?.name ?? t.name ?? ''))
      return new Response(done)
    },
  })
  h = await startHarness({ name: 'b-terminal-api-engine' })
  writeApiEngine(h.ctx.config.dataDir, { baseUrl: `http://127.0.0.1:${mock.port}/v1`, model: 'm-1', label: 'M1' })
  const confs = h.rt().engines.get()
  confs.api = { baseUrl: `http://127.0.0.1:${mock.port}/v1`, model: 'm-1', label: 'M1', key: null }
  delete confs.problems.api
  setMemberChoice(h.ctx, { mode: 'everyone', groupIds: [], userIds: [] })
  desk = await h.ws('alice', { windowId: WINDOW, client: 'desktop', pane: TERMINAL_BRIDGE_VERSION_SHARED }); await desk.next('hello')
  web = await h.ws('alice'); await web.next('hello')
})
afterAll(async () => {
  desk?.close(); web?.close(); await h?.close(); mock?.stop(true)
})

const send = async (chatId: string, from: 'desktop' | 'web') => {
  const before = asked.length
  const api = from === 'desktop' ? h.api('alice', { window: WINDOW, client: 'desktop' }) : h.api('alice')
  const r = await api.call(API.sendMessage, { params: { id: chatId }, body: { content: 'look', clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [], engine: 'api' as EngineId } })
  await waitFor(() => (h.ctx.db.query('SELECT status FROM messages WHERE id = ?').get(r.assistantMessage.id) as { status: string }).status !== 'streaming', { timeoutMs: 20_000 })
  // (the message's state in the failure text, if the model was never asked)
  const m = h.ctx.db.query('SELECT status, error FROM messages WHERE id = ?').get(r.assistantMessage.id)
  expect(asked.length, JSON.stringify(m)).toBeGreaterThan(before)
  return asked[before]!
}
const terminal = (names: string[]) => names.filter((n) => /terminal_(read|run|stop|files)$/.test(n)).map((n) => n.replace(/^.*(terminal_\w+)$/, '$1')).sort()

describe('the API engine', () => {
  test('a turn from the desktop app gets the four terminal tools; a turn from the web none', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'api' as EngineId } })
    expect(terminal(await send(chat.id, 'desktop'))).toEqual(['terminal_files', 'terminal_read', 'terminal_run', 'terminal_stop'])
    expect(terminal(await send(chat.id, 'web'))).toEqual([])
  })
})
