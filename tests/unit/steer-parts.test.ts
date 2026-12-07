// The pieces of steering a running answer (server/src/chat/steer.ts, docs/decisions/20261207-steer-running-answer.md):
// the Claude launch with input (stream-json in, replayed, stdin kept open; Codex and a launch without input never),
// the parser's replays, results and the process totals of a second result (2.1.333 evidence), when the launch's input
// closes (ClaudeInput), a refused or timed-out line, the API engine's waiting messages, the framing, and which queued
// messages may go in at all.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { buildClaudeLaunch, firstInputLine, type ClaudeConf } from '../../server/src/engine/claude'
import { buildCodexLaunch } from '../../server/src/engine/codex'
import { ClaudeStreamParser } from '../../server/src/engine/claude-parse'
import { ApiSteers, ClaudeInput, endInput, STEER_NOTE, steerable, steerText } from '../../server/src/chat/steer'
import { inputLineProblem } from '../../server/src/engine/input-line'

const conf: ClaudeConf = { bin: '/fake/claude-steer-parts', authMode: 'local-login', agentHome: '/a' }
const base = { turnId: 't', chatDir: '/tmp/c-steer-parts', token: 'k', systemPrompt: 's', message: 'hello\nworld', sessionId: '11111111-1111-4111-8111-111111111111', resume: false, stash: null, maxTurns: 3, timeoutMs: 1 }
const EVIDENCE = path.join(import.meta.dir, '../../docs/AGENTS/evidence/20261207-steer-spike')

describe('the Claude launch', () => {
  test('with input: stream-json in, replayed, stdin open; the message is one stream-json user line', () => {
    const r = buildClaudeLaunch({ ...base, input: true }, conf)
    expect(r.args.slice(0, 5)).toEqual(['-p', '--input-format', 'stream-json', '--replay-user-messages', '--output-format'])
    expect(r.stdinOpen).toBe(true)
    expect(r.stdin).toBe(firstInputLine('hello\nworld') + '\n')
    expect(r.stdin!.trimEnd().split('\n')).toHaveLength(1)
    expect(JSON.parse(r.stdin!)).toEqual({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'hello\nworld' }] } })
    // the lock stays as it is
    for (const f of ['--disable-slash-commands', '--restricted', '--strict-mcp-config']) expect(r.args).toContain(f)
  })
  test('without input: plain text, stdin closed after it, as before', () => {
    const r = buildClaudeLaunch(base, conf)
    expect(r.args).not.toContain('--input-format')
    expect(r.args).not.toContain('--replay-user-messages')
    expect(r.stdinOpen).toBeUndefined()
    expect(r.stdin).toBe('hello\nworld')
  })
  test('Codex never keeps stdin open', () => {
    const src = fs.readFileSync(path.join(import.meta.dir, '../../server/src/engine/codex.ts'), 'utf8')
    expect(src).not.toContain('stdinOpen')
    expect(typeof buildCodexLaunch).toBe('function')
  })
})

describe('the parser (stream-json in)', () => {
  test('replayed user lines are counted, never answer text or steps', () => {
    const p = new ClaudeStreamParser()
    const ev = p.push(JSON.stringify({ type: 'user', message: { role: 'user', content: [{ type: 'text', text: 'Also: X' }] }, parent_tool_use_id: null, isReplay: true }))
    expect(ev).toEqual([])
    expect(p.replays).toBe(1)
    // a tool result is no replay
    p.push(JSON.stringify({ type: 'user', message: { content: [{ type: 'tool_result', tool_use_id: 'a', content: 'x' }] }, isReplay: true }))
    expect(p.replays).toBe(1)
    // a sub-agent's line is not ours
    p.push(JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'child' }] }, parent_tool_use_id: 'toolu_1', isReplay: true }))
    expect(p.replays).toBe(1)
  })
  test('the 2.1.333 run with a second result: two results, the second turn counted once (totals are the process\'s)', () => {
    const lines = fs.readFileSync(path.join(EVIDENCE, 'second-result/events.jsonl'), 'utf8').split('\n').filter(Boolean)
    const p = new ClaudeStreamParser()
    const usage: { inputTokens: number; outputTokens: number; costUsd?: number }[] = []
    for (const l of lines) for (const e of p.push(l)) if (e.type === 'usage' && !e.running) usage.push(e)
    expect(p.results).toBe(2)
    expect(p.replays).toBe(2)
    expect(p.turnsUsed).toBe(2)
    const results = lines.map((l) => JSON.parse(l)).filter((e) => e.type === 'result')
    const last = Object.values(results[1].modelUsage as Record<string, { inputTokens: number; outputTokens: number; cacheReadInputTokens: number; cacheCreationInputTokens: number }>)[0]!
    // the two usage events add up to the process's totals, not more
    expect(usage.reduce((a, u) => a + u.outputTokens, 0)).toBe(last.outputTokens)
    expect(usage.reduce((a, u) => a + u.inputTokens, 0)).toBe(last.inputTokens + last.cacheReadInputTokens + last.cacheCreationInputTokens)
    expect(usage.reduce((a, u) => a + (u.costUsd ?? 0), 0)).toBeCloseTo(results[1].total_cost_usd, 9)
    // the second turn's text joins the answer
    expect(p.text).toContain('KIWI')
  })
  test('the 2.1.333 runs with lines delivered at tool boundaries: one result, every line replayed', () => {
    for (const run of ['tool-boundary-read', 'tool-boundary-bash']) {
      const lines = fs.readFileSync(path.join(EVIDENCE, run, 'events.jsonl'), 'utf8').split('\n').filter(Boolean)
      const p = new ClaudeStreamParser()
      for (const l of lines) p.push(l)
      expect(p.results).toBe(1)
      expect(p.replays).toBe(3)
    }
  })
})

type H = { input(line: string): Promise<{ ok: boolean; error?: string }>; closeInput(): void; kill(): void }
function handle(answer: (line: string) => { ok: boolean; error?: string } | Promise<{ ok: boolean; error?: string }> = () => ({ ok: true })) {
  const h = { lines: [] as string[], closed: 0, killed: 0, input: async (l: string) => { h.lines.push(l); return answer(l) }, closeInput: () => { h.closed++ }, kill: () => { h.killed++ } }
  return h as H & { lines: string[]; closed: number; killed: number }
}

describe('ClaudeInput: when stdin closes', () => {
  test('a line read at a tool boundary: closes at the result after it', async () => {
    const h = handle()
    const got: string[] = []
    const c = new ClaudeInput(() => h, { onDelivered: (id) => got.push(id) })
    c.update(1, 0, false) // the message itself
    expect(await c.write('a', steerText('also X'))).toBe(true)
    expect(inputLineProblem(h.lines[0]!)).toBeNull()
    expect(JSON.parse(h.lines[0]!).priority).toBe('next')
    c.update(2, 0, false)
    expect(got).toEqual(['a'])
    expect(h.closed).toBe(0)
    c.update(2, 1, false)
    expect(h.closed).toBe(1)
    expect(c.end()).toEqual([])
  })
  test('a result before the line was read: stays open for the second turn, closes after its result', async () => {
    const h = handle()
    const c = new ClaudeInput(() => h, { settleMs: 50 })
    c.update(1, 0, false)
    await c.write('a', steerText('also X'))
    c.update(1, 1, false)
    expect(h.closed).toBe(0)
    c.update(2, 1, false)
    c.update(2, 2, false)
    expect(h.closed).toBe(1)
    expect(c.delivered).toEqual(['a'])
  })
  test('an error result with a line read before it: stays open (2.1.333 runs the line next)', async () => {
    const h = handle()
    const c = new ClaudeInput(() => h, { settleMs: 50 })
    c.update(1, 0, false)
    await c.write('a', steerText('x'))
    c.update(1, 1, true)
    expect(h.closed).toBe(0)
    c.update(2, 2, false)
    expect(h.closed).toBe(1)
  })
  test('nothing starts on the line after a result: closed after the settle time, the line goes back', async () => {
    const h = handle()
    const c = new ClaudeInput(() => h, { settleMs: 30 })
    c.update(1, 0, false)
    await c.write('a', steerText('x'))
    c.update(1, 1, false)
    await Bun.sleep(80)
    expect(h.closed).toBe(1)
    expect(c.end()).toEqual(['a'])
  })
  test('a refused or timed-out line is not taken (the queue holds it); no handle or a closed input takes none', async () => {
    const refused = handle(() => ({ ok: false, error: 'refused: keys' }))
    const c1 = new ClaudeInput(() => refused)
    expect(await c1.write('a', 'x')).toBe(false)
    const late = handle(() => ({ ok: false, error: 'no answer from the launcher' }))
    expect(await new ClaudeInput(() => late).write('a', 'x')).toBe(false)
    expect(await new ClaudeInput(() => null).write('a', 'x')).toBe(false)
    const h = handle()
    const c = new ClaudeInput(() => h)
    c.update(1, 1, false) // a result with nothing written: closed
    expect(h.closed).toBe(1)
    expect(await c.write('b', 'x')).toBe(false)
    expect(h.lines).toEqual([])
  })
  test('a line answered after the answer ended is not taken', async () => {
    let release!: () => void
    const h = handle(() => new Promise((r) => { release = () => r({ ok: true }) }))
    const c = new ClaudeInput(() => h)
    c.update(1, 0, false)
    const w = c.write('a', 'x')
    await Bun.sleep(5)
    expect(c.end()).toEqual([])
    release()
    expect(await w).toBe(false)
  })
})

describe('endInput', () => {
  test('closes stdin; a handle that cannot ends the engine instead (its answer is complete at its result)', () => {
    const h = handle()
    endInput(h)
    expect([h.closed, h.killed]).toEqual([1, 0])
    let killed = 0
    endInput({ kill: () => { killed++ } })
    expect(killed).toBe(1)
    endInput(null)
  })
})

describe('the API engine\'s waiting messages', () => {
  test('taken at a round, in order; after the end none is taken and the rest go back', async () => {
    const got: string[] = []
    const s = new ApiSteers({ onDelivered: (id) => got.push(id) })
    await s.write('a', 'A')
    await s.write('b', 'B')
    expect(s.take()).toEqual(['A', 'B'])
    expect(s.take()).toEqual([])
    expect(got).toEqual(['a', 'b'])
    await s.write('c', 'C')
    expect(s.end()).toEqual(['c'])
    expect(await s.write('d', 'D')).toBe(false)
  })
})

describe('what goes in', () => {
  test('the framing: the server\'s line first, so the line never starts with the person\'s text', () => {
    expect(steerText('/compact')).toBe(`${STEER_NOTE}\n\n/compact`)
    expect(steerText('/compact').startsWith('/')).toBe(false)
  })
  test('only plain typed text: no files, no quote, no app text, no old stored queue, not empty', () => {
    expect(steerable({ content: 'also X' })).toBe(true)
    expect(steerable({ content: 'also X', provenance: { kind: 'typed' } })).toBe(true)
    expect(steerable({ content: '  ' })).toBe(false)
    expect(steerable({ content: 'x', attachmentIds: ['f'] })).toBe(false)
    expect(steerable({ content: 'x', lead: '> quote' })).toBe(false)
    expect(steerable({ content: 'x', provenance: { kind: 'app' } })).toBe(false)
    expect(steerable({ content: 'x', provenance: { kind: 'prefilled' } })).toBe(false)
    expect(steerable({ content: 'x', upload: true })).toBe(false)
  })
})
