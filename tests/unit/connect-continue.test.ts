// The same answer goes on after a connect (owner decision 2026-11-12, QA TC-128; docs/INTEGRATIONS.md "Connecting from
// a chat"): the person asks for something a service they have not connected would answer, the AI shows the connect
// card, the person finishes it, and the AI goes on in the SAME answer with the new connection's tools, without the
// question being sent again. Real turns with the fake engine (tests/lib/b-fake-engine.ts, {"afterContinue": [...]}
// is what the resumed run does). Also: "not now" and a card whose time runs out leave the answer as before (no
// continuation); only the turn's person can finish the card, and the tools the answer goes on with are that person's
// only (another person's connection never comes in); the per-answer round limit still holds; an answer without a
// connect runs once; the API engine lists the tools again from its next round.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import type { EngineEvent } from '@mycel/shared'
import { startHarness, type Harness } from '../lib/b-harness'
import { waitFor } from '../lib/wait'
import { API_KEY, FakeServices } from '../lib/fake-services'
import { sealSecret } from '../../web/src/lib/seal'
import { credentialsOf } from '../../server/src/credentials/store'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { CONNECTED_NEXT } from '../../server/src/chat/connect-service'
import { CONTINUE_NOTE_START } from '../../server/src/chat/turn'
import { runApiAgent, type ApiEngineConf } from '../../server/src/engine/api-agent'

setDefaultTimeout(60_000)

const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()

let h: Harness, svc: FakeServices
const published: { userId: string; ev: any }[] = []

beforeAll(async () => {
  h = await startHarness({ name: 'connect-continue', askUserTimeoutMs: 4000, stallTimeoutMs: 60_000 })
  h.ctx.db.query("INSERT INTO settings (key, value) VALUES ('personalIntegrations', 'true') ON CONFLICT(key) DO UPDATE SET value='true'").run()
  const hub = h.rt().hub
  const publish = hub.publish.bind(hub), publishTo = hub.publishTo.bind(hub)
  hub.publish = (userId, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); publish(userId, ev) }
  hub.publishTo = (userId, w, ev) => { published.push({ userId, ev: JSON.parse(JSON.stringify(ev)) }); return publishTo(userId, w, ev) }
  svc = new FakeServices()
  integrationsOf(h.ctx, { net: svc.net() })
})
afterAll(async () => { svc?.stop(); await h?.close() })

/** a new chat whose one message runs these directives */
async function send(user: string, ...ds: unknown[]) {
  const chat = await h.api(user).call(API.createChat, { body: {} })
  const r = await h.api(user).call(API.sendMessage, { params: { id: chat.id }, body: { content: fake(...ds), clientMessageId: cm(), attachmentIds: [] } })
  return { chatId: chat.id, turnId: r.turnId, messageId: r.assistantMessage.id }
}
/** "summarize my Notion page": the tool the answer needs (not there yet), the card, then what the continuation does */
const connect = (name: string, url: string, after: unknown[] = [], extra: unknown[] = []) => [
  { tool: 'connect_service', args: { name, kind: 'mcp', url, auth: 'none', why: 'to read your page' }, sayResult: true },
  ...extra,
  { afterContinue: after },
]
const cardOf = (turnId: string) => waitFor(() => published.find((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === turnId)?.ev.data.request, { timeoutMs: 20_000, what: 'connect card' })
async function doneOf(messageId: string): Promise<{ content: string; steps: any[] }> {
  const d = await waitFor(() => published.find((p) => p.ev.type === 'message.done' && p.ev.data.messageId === messageId), { timeoutMs: 40_000, what: 'message.done' })
  return d!.ev.data.message
}
async function post(user: string, turnId: string, body: unknown) {
  const r = await h.req(user, `/api/turns/${turnId}/connect`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const text = await r.text()
  return { status: r.status, body: text ? JSON.parse(text) : null }
}
const events = (turnId: string) => h.ctx.db.query("SELECT tool, summary, ok FROM tool_events WHERE turn_id = ? AND tool <> '(connect)' ORDER BY id").all(turnId) as { tool: string; summary: string; ok: number }[]
const userMessages = (chatId: string) => (h.ctx.db.query("SELECT COUNT(*) AS n FROM messages WHERE chat_id = ? AND role = 'user'").get(chatId) as { n: number }).n
const resultOf = (content: string) => JSON.parse(content.slice(content.indexOf('{'), content.indexOf('}', content.indexOf('"next"')) + 1))

describe('the same answer goes on after a connect', () => {
  test('connected on the card: the answer resumes with the new tool and uses it; one message, one turn', async () => {
    const url = `${svc.base}/mcp-open?c=1`
    // before the card the tool is not the answer's (the old rule); after it, the same answer calls it
    const t = await send('alice', { tool: 'my_nota__search_tasks', args: { q: 'launch' } }, ...connect('Nota', url, [
      { say: 'CONTINUED ' }, { echo: 'message' }, { say: ' | ' },
      { tool: 'my_nota__search_tasks', args: { q: 'launch' }, sayLength: true },
    ]))
    const card = await cardOf(t.turnId)
    expect(card).toMatchObject({ kind: 'connect_service', name: 'Nota' })
    const r = await post('alice', t.turnId, { action: 'connect', requestId: card.requestId })
    expect(r.body).toMatchObject({ state: 'connected', status: 'connected' })
    const m = await doneOf(t.messageId)
    // what the AI wrote after the card (here the connect result, said) is not in the answer: the continuation wrote it
    expect(m.content).not.toContain('"connected":true')
    // then the same answer went on: the server's note (not the person's question again), and the new tool worked
    const after = m.content.slice(m.content.indexOf('CONTINUED '))
    expect(after).toContain(CONTINUE_NOTE_START)
    expect(after).toContain('"Nota" is connected now')
    expect(after).toContain('my_nota__search_tasks')
    expect(after).toMatch(/length=\d+/)
    const ev = events(t.turnId)
    expect(ev.map((e) => [e.tool, e.ok])).toEqual([['my_nota__search_tasks', 0], ['connect_service', 1], ['my_nota__search_tasks', 1]])
    // one question, one answer: nothing was sent again
    expect(userMessages(t.chatId)).toBe(1)
    expect(h.ctx.db.query('SELECT COUNT(*) AS n FROM turns WHERE chat_id = ?').get(t.chatId)).toEqual({ n: 1 })
    expect(h.ctx.db.query('SELECT status FROM turns WHERE id = ?').get(t.turnId)).toEqual({ status: 'done' })
    // the steps of both parts are on the one answer
    expect(m.steps.filter((s) => s.tool === 'my_nota__search_tasks').map((s) => s.status)).toEqual(['error', 'ok'])
  })

  test('words written after the card, before the new tools: out of the answer when the continuation answers (QA 2026-11-29)', async () => {
    const url = `${svc.base}/mcp-open?c=stale`
    // the AI ignores "end your reply here" and guesses the list could not be loaded; the continuation then reads it
    const t = await send('alice', { say: 'Let me connect it. ' }, ...connect('Stale', url, [
      { say: 'LISTED ' }, { echo: 'message' }, { tool: 'my_stale__search_tasks', args: { q: 'x' }, sayLength: true },
    ], [{ say: 'STALE: I could not load the list in this answer, ask again next message.' }]))
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId })).body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    expect(m.content).not.toContain('STALE')
    expect(m.content).not.toContain('"connected":true')
    // the words before the card stay, the continuation's answer follows them
    expect(m.content.startsWith('Let me connect it. ')).toBe(true)
    expect(m.content).toContain('LISTED ')
    expect(m.content).toMatch(/length=\d+/)
    // the continuation is told those words were not shown, and to write again what the person still needs
    expect(m.content).toContain('was not shown to the person: anything in it they still need')
    expect(m.content).not.toContain('Do not repeat what you already wrote')
    // saved as streamed: the stored answer is the same
    expect((h.ctx.db.query('SELECT content FROM messages WHERE id = ?').get(t.messageId) as { content: string }).content).toBe(m.content)
  })

  test('a two-part request: what the person still needs from the words after the card is written again by the continuation', async () => {
    const url = `${svc.base}/mcp-open?c=twopart`
    // "connect it and summarise this file": the summary came after the card, before the step ended
    const t = await send('alice', ...connect('Twopart', url, [
      { echo: 'message' }, { say: ' | SUMMARY: the file lists three launches.' },
    ], [{ say: 'SUMMARY: the file lists three launches.' }]))
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId })).body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    expect(m.content).toContain('write again in this answer, without mentioning an earlier try')
    expect(m.content).not.toContain('Do not repeat what you already wrote')
    // the summary is in the answer once: the continuation's, not the one set aside
    expect(m.content.split('SUMMARY: the file lists three launches.').length - 1).toBe(1)
    expect(m.content).toContain(' | SUMMARY')
  })

  test('Korean (narration on): a continuation that ends on its call answers with its own piece, never the stale words', async () => {
    const url = `${svc.base}/mcp-open?c=kostale`
    const chat = await h.api('bob').call(API.createChat, { body: {} })
    // (no English why line on the card: an English sentence in the message would turn the narration rule off)
    const ds = [{ say: '연결할게요. ' }, { tool: 'connect_service', args: { name: 'Kostale', kind: 'mcp', url, auth: 'none' }, sayResult: true },
      { say: '프로젝트 목록을 불러오지 못했어요. 다음 메시지에서 다시 물어봐 주세요.' },
      { afterContinue: [{ say: '프로젝트 목록을 바로 가져와서 보여 드릴게요' }, { tool: 'my_kostale__search_tasks', args: { q: 'x' } }] }]
    const r = await h.api('bob').call(API.sendMessage, { params: { id: chat.id }, body: { content: `내 프로젝트 목록 보여줘\n${fake(...ds)}`, clientMessageId: cm(), attachmentIds: [] } })
    const card = await cardOf(r.turnId)
    expect((await post('bob', r.turnId, { action: 'connect', requestId: card.requestId })).body.state).toBe('connected')
    const m = await doneOf(r.assistantMessage.id)
    expect(m.content).not.toContain('불러오지 못했어요')
    expect(JSON.stringify(m.steps.filter((x) => x.interim))).not.toContain('불러오지 못했어요')
    expect(events(r.turnId).map((e) => [e.tool, e.ok])).toEqual([['connect_service', 1], ['my_kostale__search_tasks', 1]])
  })

  test('a continuation that fails or is stopped before it writes: the words after the card come back', async () => {
    // an engine error in the continuation
    const failed = await send('alice', ...connect('Failcont', `${svc.base}/mcp-open?c=failcont`, [{ fail: 'the engine broke' }], [{ say: 'KEPT-AFTER-CARD' }]))
    const c1 = await cardOf(failed.turnId)
    expect((await post('alice', failed.turnId, { action: 'connect', requestId: c1.requestId })).body.state).toBe('connected')
    expect((await doneOf(failed.messageId)).content).toContain('KEPT-AFTER-CARD')
    // Stop while the continuation runs and before it wrote anything
    const stopped = await send('alice', ...connect('Stopcont', `${svc.base}/mcp-open?c=stopcont`, [{ sleep: 8000 }, { say: 'LATE' }], [{ say: 'KEPT-ON-STOP' }]))
    const c2 = await cardOf(stopped.turnId)
    expect((await post('alice', stopped.turnId, { action: 'connect', requestId: c2.requestId })).body.state).toBe('connected')
    // the words were set aside (the live message was reset) when the continuation started
    // (after those words: the server's line for the card was taken back by a reset of its own when they came)
    const ofStopped = () => published.filter((p) => p.ev.type === 'message.delta' && p.ev.data.messageId === stopped.messageId)
    await waitFor(() => { const ds = ofStopped(); const k = ds.findIndex((p) => p.ev.data.text.includes('KEPT-ON')); return k >= 0 && ds.slice(k).some((p) => p.ev.data.reset) }, { timeoutMs: 20_000, what: 'the set-aside reset' })
    await h.api('alice').call(API.stop, { params: { id: stopped.chatId } })
    const m = await doneOf(stopped.messageId)
    expect(m.content).toContain('KEPT-ON-STOP')
    expect(m.content).not.toContain('LATE')
  })

  test('a continuation that writes nothing: the words after the card come back, so the answer is never blank', async () => {
    const url = `${svc.base}/mcp-open?c=quiet`
    const t = await send('alice', ...connect('Quiet', url, []))
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId })).body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    // the connect result tells the AI the answer goes on (Claude: end this step)
    expect(resultOf(m.content)).toMatchObject({ connected: true, name: 'Quiet', next: CONNECTED_NEXT.step })
    expect(resultOf(m.content).tools).toContain('search_tasks')
  })

  test('"not now" on the card: no continuation, the answer ends as before', async () => {
    const url = `${svc.base}/mcp-open?c=skip`
    const t = await send('alice', ...connect('Skipped', url, [{ say: 'CONTINUED' }]))
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'skip', requestId: card.requestId })).body).toEqual({ state: 'skipped' })
    const m = await doneOf(t.messageId)
    expect(m.content).toContain('{"card":{"kind":"nothing_to_give","reconnect":false},"skipped":true,"happened":"Nothing was connected: the person pressed Not now on the card."}')
    expect(m.content).not.toContain('CONTINUED')
    expect(m.content).not.toContain(CONTINUE_NOTE_START)
    expect(events(t.turnId).map((e) => e.tool)).toEqual(['connect_service'])
    expect(h.ctx.db.query('SELECT status FROM turns WHERE id = ?').get(t.turnId)).toEqual({ status: 'done' })
  })

  test('the card\'s time runs out: no continuation, nothing connected, the turn ends clean', async () => {
    const url = `${svc.base}/mcp-open?c=timeout`
    const t = await send('alice', ...connect('Late', url, [{ say: 'CONTINUED' }]))
    await cardOf(t.turnId)
    const m = await doneOf(t.messageId)
    expect(m.content).toContain('{"card":{"kind":"nothing_to_give","reconnect":false},"skipped":true,"happened":"Nothing was connected: the card closed with no answer (its time ran out, or the answer was stopped)."}')
    expect(m.content).not.toContain('CONTINUED')
    expect(h.ctx.db.query('SELECT id FROM integrations WHERE url = ?').all(url)).toEqual([])
    expect(h.ctx.db.query('SELECT status FROM turns WHERE id = ?').get(t.turnId)).toEqual({ status: 'done' })
    expect(await h.api('alice').call(API.listTurnRequests, { params: { id: t.chatId } }).then((r) => r.items)).toEqual([])
  })

  test('only the asker finishes the card, and the answer goes on with the asker\'s connections only', async () => {
    // bob has a connection of his own; it never comes into alice's answer
    await h.api('bob').call(API.createIntegration, { body: { kind: 'mcp', name: 'Bob board', url: `${svc.base}/mcp-open?bob=1`, auth: 'none', writePolicy: 'ask' } })
    const url = `${svc.base}/mcp-open?c=other`
    const t = await send('alice', ...connect('Alice board', url, [{ say: 'CONTINUED ' }, { echo: 'tools' }]))
    const card = await cardOf(t.turnId)
    // another person: the turn is not theirs (404), nothing is made
    expect((await post('bob', t.turnId, { action: 'connect', requestId: card.requestId })).status).toBe(404)
    expect((await post('carol', t.turnId, { action: 'connect', requestId: card.requestId })).status).toBe(404)
    expect(h.ctx.db.query('SELECT id FROM integrations WHERE url = ?').all(url)).toEqual([])
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId })).body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    const tools = m.content.slice(m.content.indexOf('CONTINUED ') + 10).split('\n')[0]!.split(',')
    expect(tools).toContain('my_aliceboard__search_tasks')
    expect(tools.some((n) => n.includes('bob'))).toBe(false)
  })

  test('the round limit holds: an answer with no rounds left does not go on', async () => {
    const rt = h.rt()
    const before = rt.maxEngineTurns
    rt.maxEngineTurns = 2
    try {
      const url = `${svc.base}/mcp-open?c=limit`
      const t = await send('alice', ...connect('Limited', url, [{ say: 'CONTINUED' }]))
      const card = await cardOf(t.turnId)
      expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId })).body.state).toBe('connected')
      const m = await doneOf(t.messageId)
      expect(resultOf(m.content)).toMatchObject({ connected: true })
      expect(m.content).not.toContain('CONTINUED')
      // not a silent end: the answer pauses at the limit, and the person's "continue" goes on from there
      expect(h.ctx.db.query('SELECT stop_reason FROM messages WHERE id = ?').get(t.messageId)).toEqual({ stop_reason: 'tool_limit' })
    } finally { rt.maxEngineTurns = before }
  })

  test('cards in one answer: it goes on after each, at most twice; the third is told "next message"', async () => {
    const t = await send('alice',
      { tool: 'connect_service', args: { name: 'First', kind: 'mcp', url: `${svc.base}/mcp-open?c=two1`, auth: 'none' } },
      { afterContinue: [{ say: 'ONE ' }, { tool: 'connect_service', args: { name: 'Second', kind: 'mcp', url: `${svc.base}/mcp-open?c=two2`, auth: 'none' } }] },
      { afterContinue: [{ say: 'TWO ' }, { tool: 'my_second__search_tasks', args: { q: 'x' }, sayLength: true },
        { tool: 'connect_service', args: { name: 'Third', kind: 'mcp', url: `${svc.base}/mcp-open?c=two3`, auth: 'none' }, sayResult: true }] },
      { afterContinue: [{ say: 'THREE' }] })
    const first = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: first.requestId })).body.state).toBe('connected')
    const second = await waitFor(() => published.filter((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === t.turnId)[1]?.ev.data.request, { timeoutMs: 20_000, what: 'second card' })
    expect(second.name).toBe('Second')
    expect((await post('alice', t.turnId, { action: 'connect', requestId: second.requestId })).body.state).toBe('connected')
    const third = await waitFor(() => published.filter((p) => p.ev.type === 'turn.request' && p.ev.data.turnId === t.turnId)[2]?.ev.data.request, { timeoutMs: 20_000, what: 'third card' })
    expect((await post('alice', t.turnId, { action: 'connect', requestId: third.requestId })).body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    expect(m.content).toContain('ONE ')
    expect(m.content).toContain('TWO ')
    expect(m.content).toMatch(/TWO \s*length=\d+/)
    // the third card: the AI is told the tools come with the next message, and the answer does not go on again
    expect(m.content).toContain(JSON.stringify(CONNECTED_NEXT.next))
    expect(m.content).not.toContain('THREE')
    expect(events(t.turnId).map((e) => [e.tool, e.ok])).toEqual([['connect_service', 1], ['connect_service', 1], ['my_second__search_tasks', 1], ['connect_service', 1]])
  })

  test('no new tool name (a second HTTP API, reached through api_request): the answer still goes on', async () => {
    await h.api('alice').call(API.createIntegration, { body: { kind: 'http', name: 'Old API', url: `${svc.base}/api/v1?old=1`, auth: 'bearer', secret: API_KEY, writePolicy: 'ask' } })
    const t = await send('alice', { tool: 'connect_service', args: { name: 'New API', kind: 'http', url: `${svc.base}/api/v1?new=1`, auth: 'bearer' }, sayResult: true },
      { afterContinue: [{ say: 'CONTINUED ' }, { echo: 'message' }] })
    const card = await cardOf(t.turnId)
    const sealed = await sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), API_KEY, 'integration.secret')
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, sealed })).body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    expect(m.content).not.toContain('"connected":true')
    const after = m.content.slice(m.content.indexOf('CONTINUED '))
    expect(after).toContain('"New API" is connected now')
    expect(after).toContain('api_request')
    // the turn context of a resumed turn goes first, with the connections as they are now
    expect(after).toContain('<turn_context>')
    expect(after).toContain('New API')
  })

  test('a key (HTTP API) connected, quiet continuation: the result tells the AI the answer goes on', async () => {
    const t = await send('alice', { tool: 'connect_service', args: { name: 'Quiet API', kind: 'http', url: `${svc.base}/api/v1?quiet=1`, auth: 'bearer' }, sayResult: true }, { afterContinue: [] })
    const card = await cardOf(t.turnId)
    const sealed = await sealSecret(await credentialsOf(h.ctx).sealer.publicKey(), API_KEY, 'integration.secret')
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId, sealed })).body.state).toBe('connected')
    const m = await doneOf(t.messageId)
    expect(resultOf(m.content)).toMatchObject({ connected: true, next: CONNECTED_NEXT.step })
  })

  test('Stop during the continuation: the answer ends stopped, nothing goes on after it', async () => {
    const t = await send('alice', ...connect('Stopped', `${svc.base}/mcp-open?c=stop`, [{ say: 'CONTINUED ' }, { sleep: 8000 }, { say: 'LATE' }]))
    const card = await cardOf(t.turnId)
    expect((await post('alice', t.turnId, { action: 'connect', requestId: card.requestId })).body.state).toBe('connected')
    await waitFor(() => published.some((p) => p.ev.type === 'message.delta' && p.ev.data.messageId === t.messageId && String(p.ev.data.text).includes('CONTI')), { timeoutMs: 20_000, what: 'the continuation started' })
    await h.api('alice').call(API.stop, { params: { id: t.chatId } })
    const m = await doneOf(t.messageId)
    expect(m.content).not.toContain('LATE')
    expect(h.ctx.db.query('SELECT status FROM messages WHERE id = ?').get(t.messageId)).toEqual({ status: 'stopped' })
  })

  test('an answer without a connect runs once (no note, no second run)', async () => {
    const t = await send('alice', { say: 'plain ' }, { afterContinue: [{ say: 'CONTINUED' }] }, { echo: 'resume' })
    const m = await doneOf(t.messageId)
    expect(m.content).toBe('plain resumed=false')
  })
})

describe('the API engine', () => {
  test('a tool set built again during the answer is listed again from the next round', async () => {
    const conf: ApiEngineConf = { baseUrl: 'https://api.example/v1', model: 'm-1', label: 'M1', key: 'sk-test' }
    const sse = (calls: { id: string; name: string }[]) => [
      ...calls.map((c, i) => ({ choices: [{ delta: { tool_calls: [{ index: i, id: c.id, function: { name: c.name, arguments: '{}' } }] } }] })),
      { choices: [], usage: { prompt_tokens: 1, completion_tokens: 1 } },
    ].map((l) => `data: ${JSON.stringify(l)}\n\n`).join('') + 'data: [DONE]\n\n'
    const replies = [sse([{ id: 'c1', name: 'connect_service' }]), sse([{ id: 'c2', name: 'my_notion__search' }]), sse([])]
    const bodies: any[] = []
    const f = (async (_u: string, init: RequestInit) => { bodies.push(JSON.parse(String(init.body))); return new Response(replies.shift()!) }) as unknown as typeof fetch
    let tools = ['connect_service']
    let changed = false
    const rpc = async (m: any) => {
      if (m.method === 'tools/list') return { result: { tools: tools.map((name) => ({ name, description: name, inputSchema: { type: 'object' } })) } }
      if (m.params.name === 'connect_service') { tools = [...tools, 'my_notion__search']; changed = true }
      return { result: { content: [{ type: 'text', text: 'ok' }] } }
    }
    const out: EngineEvent[] = []
    await runApiAgent({ conf, systemPrompt: 's', message: 'summarize my Notion page', rpc, emit: (e) => out.push(e), signal: new AbortController().signal, fetchFn: f,
      toolsChanged: () => { const c = changed; changed = false; return c } })
    expect(bodies.map((b) => b.tools.map((t: any) => t.function.name))).toEqual([['connect_service'], ['connect_service', 'my_notion__search'], ['connect_service', 'my_notion__search']])
    expect(out.filter((e) => e.type === 'tool_end').map((e) => (e as { ok: boolean }).ok)).toEqual([true, true])
  })
})
