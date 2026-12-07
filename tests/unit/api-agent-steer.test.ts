// The API engine takes the asker's messages sent into its running answer between its own rounds (engine/api-agent.ts
// `steers`, chat/steer.ts ApiSteers; docs/decisions/20261207-steer-running-answer.md): after a round's tool results, as
// a user message before the next request; a round that answered without tools while one waits goes on with it (the same
// answer); none taken in the last round of the limit. Then a real chat turn on the API engine through the routes: the
// message sent during the first round reaches the second request and shows as a question before the answer.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type EngineId } from '@mycel/shared/api'
import type { EngineEvent } from '@mycel/shared'
import { runApiAgent, writeApiEngine, type ApiEngineConf } from '../../server/src/engine/api-agent'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { waitFor } from '../lib/wait'

setDefaultTimeout(90_000)

function sse(o: { text?: string; calls?: { id: string; name: string; args: string }[] }): string {
  const lines: unknown[] = []
  if (o.text) lines.push({ choices: [{ delta: { content: o.text } }] })
  for (const [i, c] of (o.calls ?? []).entries()) lines.push({ choices: [{ delta: { tool_calls: [{ index: i, id: c.id, function: { name: c.name, arguments: c.args } }] } }] })
  lines.push({ choices: [], usage: { prompt_tokens: 10, completion_tokens: 2 } })
  return lines.map((l) => `data: ${JSON.stringify(l)}\n\n`).join('') + 'data: [DONE]\n\n'
}
const conf: ApiEngineConf = { baseUrl: 'https://api.example/v1', model: 'm-1', label: 'M1', key: 'sk-test' }

async function run(replies: string[], steers: () => string[], maxSteps?: number) {
  const bodies: any[] = []
  const f = (async (_u: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return new Response(replies.shift() ?? sse({ text: '(no more)' })) }) as unknown as typeof fetch
  const rpc = async (m: any) => m.method === 'tools/list' ? { result: { tools: [{ name: 'list', description: 'list', inputSchema: { type: 'object' } }] } } : { result: { content: [{ type: 'text', text: 'a.md' }] } }
  const events: EngineEvent[] = []
  await runApiAgent({ conf, systemPrompt: 's', message: 'm', rpc, emit: (e) => events.push(e), signal: new AbortController().signal, fetchFn: f, steers, ...(maxSteps ? { maxSteps } : {}) })
  return { bodies, text: events.filter((e) => e.type === 'text').map((e) => (e as { delta: string }).delta).join(''), events }
}

describe('runApiAgent: messages sent into the answer', () => {
  test('after a round\'s tool results, before the next request', async () => {
    let n = 0
    const r = await run([sse({ calls: [{ id: 'c1', name: 'list', args: '{}' }] }), sse({ text: 'done with X' })], () => (n++ === 0 ? ['[note]\n\nalso X'] : []))
    expect(r.bodies).toHaveLength(2)
    const second = r.bodies[1].messages as { role: string; content: unknown }[]
    const tool = second.findIndex((m) => m.role === 'tool')
    expect(second[tool + 1]).toEqual({ role: 'user', content: '[note]\n\nalso X' })
    expect(r.text).toBe('done with X')
  })
  test('a round that answered without tools while one waits: the answer goes on with it', async () => {
    let n = 0
    const r = await run([sse({ text: 'First part.' }), sse({ text: 'Second part.' })], () => (n++ === 0 ? ['also Y'] : []))
    expect(r.bodies).toHaveLength(2)
    const second = r.bodies[1].messages as { role: string; content: unknown }[]
    expect(second.slice(-2)).toEqual([{ role: 'assistant', content: 'First part.' }, { role: 'user', content: 'also Y' }])
    expect(r.text).toBe('First part.\n\nSecond part.')
    expect(r.events.filter((e) => e.type === 'done')).toHaveLength(1)
  })
  test('none taken in the last round of the limit (they wait for the next answer)', async () => {
    let asked = 0
    const r = await run([sse({ calls: [{ id: 'c1', name: 'list', args: '{}' }] })], () => { asked++; return ['never'] }, 1)
    expect(asked).toBe(0)
    expect(r.events.some((e) => e.type === 'limit')).toBe(true)
  })
})

describe('a chat turn on the API engine', () => {
  let h: Harness
  let alice: TestSocket
  let mock: ReturnType<typeof Bun.serve>
  const bodies: any[] = []
  let first!: () => void
  const firstHeld = new Promise<void>((r) => { first = r })
  beforeAll(async () => {
    let n = 0
    mock = Bun.serve({ port: 0, hostname: '127.0.0.1', async fetch(req) {
      if (req.method === 'GET') return Response.json({ data: [{ id: 'm-1' }] })
      bodies.push(await req.json())
      // the first round waits until the test has sent its message into the answer
      if (n++ === 0) { await firstHeld; return new Response(sse({ calls: [{ id: 'c1', name: 'list', args: '{"path":"shared"}' }] })) }
      return new Response(sse({ text: 'Listed, and the budget too.' }))
    } })
    h = await startHarness({ name: 'api-agent-steer', concurrency: 2 })
    writeApiEngine(h.ctx.config.dataDir, { baseUrl: `http://127.0.0.1:${mock.port}/v1`, model: 'm-1', label: 'M1' })
    const confs = h.rt().engines.get()
    confs.api = { baseUrl: `http://127.0.0.1:${mock.port}/v1`, model: 'm-1', label: 'M1', key: null }
    delete confs.problems.api
    alice = await h.ws('alice'); await alice.next('hello')
  })
  afterAll(async () => { alice?.close(); await h.close(); mock.stop(true) })

  test('the message reaches the next round and is a question before the answer', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: { engine: 'api' as EngineId } })
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: 'list the shared folder', clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [], engine: 'api' as EngineId } })
    await waitFor(() => bodies.length === 1, { timeoutMs: 15_000 })
    const out = await h.api('alice').call(API.addQueued, { params: { id: chat.id }, body: { id: crypto.randomUUID(), content: 'also check the budget', attachmentIds: [] } })
    expect(out.steered?.message).toMatchObject({ role: 'user', content: 'also check the budget', steered: true })
    first()
    const done = (await alice.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 60_000)).data.message
    expect(done).toMatchObject({ status: 'done', content: 'Listed, and the budget too.', parentId: out.steered!.message.id })
    const second = bodies[1].messages as { role: string; content: unknown }[]
    const last = second.at(-1) as { role: string; content: string }
    expect(last.role).toBe('user')
    expect(last.content).toContain('also check the budget')
    expect(last.content.startsWith('[The user sent this message')).toBe(true)
    await waitFor(() => h.rt().activeTurn(chat.id) === null, { timeoutMs: 15_000 })
    expect((await h.api('alice').call(API.listQueued, { params: { id: chat.id } })).items).toEqual([])
  })
})
