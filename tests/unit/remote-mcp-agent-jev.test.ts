// Layer 2 of the company agent's gate: the Jev (TypeSafe) client (server/src/connectors/remote-mcp/agent/jev.ts) and its
// key (jev-key.ts). The request is one Choice question over allow / deny / escalate (and route:<skill> when skills are
// given); the answer maps to the chosen option and its probability; garbage, an error status, a timeout and no key are
// "no decision" (null); the key is stored encrypted and never logged or audited. No network: fetch is faked.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { JEV_URL, QUESTION_ID, jevAnswer, jevDecide, jevRequest, type JevAsk } from '../../server/src/connectors/remote-mcp/agent/jev'
import { JEV_KEY_SETTING, deleteJevKey, jevKeySet, readJevKey, setJevKey } from '../../server/src/connectors/remote-mcp/agent/jev-key'
import type { Logger } from '../../server/src/log'
import { harness, type Harness } from './a-lib'

const ASK: JevAsk = { question: 'What is the refund SOP?', role: 'member', groups: ['Finance'], policy: 'No salaries.', model: 'jev-1.13.0' }
const KEY = 'ts-test-' + 'k'.repeat(32)
const lines: unknown[] = []
const log: Logger = { debug: (m, f) => { lines.push([m, f]) }, info: (m, f) => { lines.push([m, f]) }, warn: (m, f) => { lines.push([m, f]) }, error: (m, f) => { lines.push([m, f]) }, child: () => log }
let h: Harness
beforeAll(async () => { h = await harness('remote-mcp-agent-jev', {}, { log }) })
afterAll(async () => { await h?.close() })

const answer = (choice: string, probabilities: Record<string, number>, confidence = 0.5) =>
  ({ model: 'jev-1.13.0', answers: { [QUESTION_ID]: { type: 'choice', choice, probabilities, confidence } }, usage: { input_tokens: 1, output_tokens: 1 } })
const fakeFetch = (body: unknown, status = 200, seen: { url?: string; init?: RequestInit }[] = []) =>
  (async (url: string, init?: RequestInit) => { seen.push({ url, init }); return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }) }) as unknown as typeof fetch

test('the request: one Choice question with allow, deny, escalate; route options only for skills given', () => {
  const r = jevRequest(ASK)
  expect(r.model).toBe('jev-1.13.0')
  expect(r.state).toEqual({ question: ASK.question, asker_role: 'member', asker_groups: ['Finance'], team_policy: 'No salaries.' })
  const q = r.questions[QUESTION_ID]!
  expect(q.type).toBe('choice')
  expect(q.instructions).toBe('What should happen to this question from an employee\'s AI app?')
  expect(Object.keys(q.criteria)).toEqual(['allow', 'deny', 'escalate'])
  const routed = jevRequest({ ...ASK, policy: '', skills: ['refunds', ' refunds ', '', 'invoices'] })
  expect(Object.keys(routed.questions[QUESTION_ID]!.criteria)).toEqual(['allow', 'deny', 'escalate', 'route:refunds', 'route:invoices'])
  expect(routed.state.team_policy).toBe('(no written policy)')
})

test('the answer: the chosen option and its probability; route; low confidence kept for the gate; garbage is null', () => {
  const opts = ['allow', 'deny', 'escalate', 'route:refunds']
  expect(jevAnswer(answer('allow', { allow: 0.9, deny: 0.05, escalate: 0.05 }, 0.8), opts)).toEqual({ decision: 'allow', confidence: 0.9 })
  expect(jevAnswer(answer('deny', { allow: 0.3, deny: 0.4, escalate: 0.3 }, 0.1), opts)).toEqual({ decision: 'deny', confidence: 0.4 })
  expect(jevAnswer(answer('route:refunds', { 'route:refunds': 0.97 }), opts)).toEqual({ decision: 'route', confidence: 0.97, route: 'refunds' })
  // no probability for the choice: the answer's confidence
  expect(jevAnswer(answer('escalate', {}, 0.6), opts)).toEqual({ decision: 'escalate', confidence: 0.6 })
  for (const bad of [null, 'x', {}, { answers: {} }, { answers: { other: answer('allow', { allow: 1 }).answers[QUESTION_ID] } },
    answer('maybe', { maybe: 1 }), answer('route:payroll', { 'route:payroll': 1 }), answer('allow', { allow: 7 }, 9), answer('allow', {}, Number.NaN)])
    expect(jevAnswer(bad, opts)).toBeNull()
})

test('a call: POST with the bearer key and the body; error status, garbage and no key are null', async () => {
  const seen: { url?: string; init?: RequestInit }[] = []
  expect(await jevDecide(h.ctx, ASK, undefined, { key: KEY, fetch: fakeFetch(answer('allow', { allow: 0.95 }), 200, seen) })).toEqual({ decision: 'allow', confidence: 0.95 })
  expect(seen[0]!.url).toBe(JEV_URL)
  expect(seen[0]!.init!.method).toBe('POST')
  expect((seen[0]!.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`)
  expect(JSON.parse(seen[0]!.init!.body as string)).toEqual(jevRequest(ASK))
  expect(await jevDecide(h.ctx, ASK, undefined, { key: KEY, fetch: fakeFetch({ error: 'nope' }, 401) })).toBeNull()
  expect(await jevDecide(h.ctx, ASK, undefined, { key: KEY, fetch: fakeFetch({ answers: 'garbage' }) })).toBeNull()
  let called = false
  expect(await jevDecide(h.ctx, ASK, undefined, { key: null, fetch: (async () => { called = true; return new Response('{}') }) as unknown as typeof fetch })).toBeNull()
  // no key saved on this server: no call at all
  expect(await jevDecide(h.ctx, ASK, undefined, { fetch: (async () => { called = true; return new Response('{}') }) as unknown as typeof fetch })).toBeNull()
  expect(called).toBe(false)
})

test('a timeout or the caller\'s abort is null', async () => {
  const hang = ((_u: string, init?: RequestInit) => new Promise((_res, rej) => { init?.signal?.addEventListener('abort', () => rej(init.signal!.reason)) })) as unknown as typeof fetch
  const t0 = Date.now()
  expect(await jevDecide(h.ctx, ASK, undefined, { key: KEY, fetch: hang, timeoutMs: 50 })).toBeNull()
  expect(Date.now() - t0).toBeLessThan(1500)
  const ac = new AbortController()
  const p = jevDecide(h.ctx, ASK, ac.signal, { key: KEY, fetch: hang, timeoutMs: 10_000 })
  ac.abort()
  expect(await p).toBeNull()
})

test('the key: stored encrypted, read back, removed; audited and logged without it', async () => {
  expect(jevKeySet(h.ctx)).toBe(false)
  setJevKey(h.ctx, KEY, 'olga')
  expect(jevKeySet(h.ctx)).toBe(true)
  const raw = (h.ctx.db.query('SELECT value FROM settings WHERE key = ?').get(JEV_KEY_SETTING) as { value: string }).value
  expect(raw).not.toContain(KEY)
  expect(readJevKey(h.ctx)).toBe(KEY)
  // the saved key is used when none is passed
  const seen: { url?: string; init?: RequestInit }[] = []
  await jevDecide(h.ctx, ASK, undefined, { fetch: fakeFetch({}, 500, seen) })
  expect((seen[0]!.init!.headers as Record<string, string>).authorization).toBe(`Bearer ${KEY}`)
  deleteJevKey(h.ctx, 'olga')
  expect(jevKeySet(h.ctx)).toBe(false)
  expect(readJevKey(h.ctx)).toBeNull()
  const audits = (h.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'company_agent.jev_key' ORDER BY id").all() as { detail: string }[]).map(r => JSON.parse(r.detail))
  expect(audits).toEqual([{ key: 'set' }, { key: 'removed' }])
  const all = JSON.stringify(lines, (_k, v) => v instanceof Error ? v.message : v)
  expect(all).not.toContain(KEY)
  expect(all).not.toContain('refund SOP')
})
