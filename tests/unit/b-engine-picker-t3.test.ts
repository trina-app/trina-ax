// The AI picker like T3 Code's (docs/decisions/20261208-engine-picker-t3-style.md), the server and app side: Local Claude
// Code's models and levels per model, the level and model passed to `claude`, an older desktop app's nearest level, the
// server engines' Extra high / Max as high, and the CLI's AskUserQuestion as a question card whose answers go back in
// the shape Claude Code 2.1.x reads (checked with CLI 2.1.339 against a fake API: see the decision).
import { afterAll, describe, expect, test } from 'bun:test'
import { claudeModelEfforts, LOCAL_CLAUDE_MODELS, TERMINAL_BRIDGE_VERSION_DEV_AGENT, TERMINAL_BRIDGE_VERSION_DEV_ASK } from '@mycel/shared'
import { ChatEngines, DevAgentAnswer, DevAgentAskResult, devAgentEffortForApp, DevAgentRunArgs, Effort, nearestEffort, type Step } from '@mycel/shared/api'
import { makeEnv } from '../lib/env'
import { DevAgentRun, type DevAgentHost } from '../../server/src/chat/dev-agent'
import { cleanAnswers, localClaudeEffort, questionResult, questionsOf } from '../../server/src/chat/dev-agent-questions'
import { engineEfforts, localClaudeModels } from '../../server/src/admin/engine-choice'
import { CLAUDE_EFFORT } from '../../server/src/engine/claude'
import { CODEX_REASONING } from '../../server/src/engine/codex'
import { effortOf } from '../../server/src/chat/runtime'
import { approvalText, devAgentArgs } from '../../desktop/src/common/dev-agent'

const env = makeEnv('b-engine-picker-t3')
afterAll(() => env.db.close())
const db = env.db
db.query("INSERT INTO chats (id, user_id) VALUES ('c-q', 'alice')").run()

const QUESTIONS = [
  { question: 'Which database?', header: 'DB', multiSelect: false, options: [{ label: 'Postgres', description: 'relational' }, { label: 'SQLite', description: 'a file' }] },
  { question: 'Which extras?', header: 'Extras', multiSelect: true, options: [{ label: 'Auth', description: 'sign in' }, { label: 'Cache' }] },
]

describe('levels', () => {
  test('five stored levels; the three old words keep their meaning; anything else read as not chosen', () => {
    expect(Effort.options).toEqual(['quick', 'normal', 'thorough', 'xhigh', 'max'])
    expect(effortOf('xhigh')).toBe('xhigh')
    expect(effortOf('max')).toBe('max')
    expect(effortOf('ultra')).toBeNull()
  })
  test('the nearest level a list has (the lower one on a tie)', () => {
    expect(nearestEffort('xhigh', ['quick', 'normal', 'thorough', 'max'])).toBe('thorough')
    expect(nearestEffort('max', ['quick', 'normal', 'thorough'])).toBe('thorough')
    expect(nearestEffort('normal', ['quick', 'normal', 'thorough'])).toBe('normal')
    expect(nearestEffort('normal', [])).toBeNull()
  })
  test('the server Claude Code engine and Codex: Extra high and Max run as high (never offered there)', () => {
    expect(CLAUDE_EFFORT.xhigh).toBe('high')
    expect(CLAUDE_EFFORT.max).toBe('high')
    expect(CODEX_REASONING.xhigh).toBe('high')
    expect(engineEfforts('claude-code')).toEqual(['quick', 'normal', 'thorough'])
    expect(engineEfforts('codex')).toEqual(['quick', 'normal', 'thorough'])
    expect(engineEfforts('api')).toEqual([])
    expect(engineEfforts('local-claude')).toEqual(['quick', 'normal', 'thorough', 'xhigh', 'max'])
  })
  test('what each Claude model takes', () => {
    expect(claudeModelEfforts('claude-opus-5-5')).toHaveLength(5)
    expect(claudeModelEfforts('claude-fable-5-2')).toHaveLength(5)
    expect(claudeModelEfforts('claude-opus-4-6')).toEqual(['quick', 'normal', 'thorough', 'max'])
    expect(claudeModelEfforts('claude-sonnet-4-6')).toEqual(['quick', 'normal', 'thorough', 'max'])
    expect(claudeModelEfforts('claude-opus-4-5')).toEqual(['quick', 'normal', 'thorough'])
    expect(claudeModelEfforts('claude-haiku-4-5')).toEqual([])
    expect(claudeModelEfforts('claude-sonnet-4-5')).toEqual([])
    // an id this does not know (a gateway's, an alias): all five, the CLI ignores a level a model does not take
    expect(claudeModelEfforts('opus')).toHaveLength(5)
  })
})

describe('Local Claude Code models (GET /api/engines)', () => {
  test('every Claude model the account serves, the current four first; per-model levels where fewer than five', () => {
    const list = localClaudeModels(undefined)
    expect(list.map((m) => m.id)).toEqual(LOCAL_CLAUDE_MODELS.map((m) => m.id))
    expect(list.slice(0, 4).map((m) => m.label)).toEqual(['Claude Opus 5.5', 'Claude Sonnet 5.5', 'Claude Fable 5.2', 'Claude Haiku 5.5'])
    expect(list.find((m) => m.id === 'claude-opus-5-5')!.efforts).toBeUndefined()
    expect(list.find((m) => m.id === 'claude-opus-4-6')!.efforts).toEqual(['quick', 'normal', 'thorough', 'max'])
    expect(list.find((m) => m.id === 'claude-haiku-4-5')!.efforts).toEqual([])
    // every id passes the dev proxy's Claude model check and the app's --model pattern
    for (const m of list) expect(m.id).toMatch(/^claude-[a-z0-9][a-z0-9.-]{0,79}$/)
  })
  test('a gateway: its own ids (the proxy forwards no other)', () => {
    expect(localClaudeModels([{ id: 'gw-claude', label: 'gw-claude' }])).toEqual([{ id: 'gw-claude', label: 'gw-claude' }])
  })
  test('the wire takes `efforts` per engine and per model; an older server without them still parses', () => {
    expect(ChatEngines.parse({ canChoose: true, defaultEngine: 'claude-code', defaultModel: null, engines: [{ id: 'local-claude', label: 'Local Claude Code', models: [{ id: 'claude-haiku-4-5', label: 'Claude Haiku 4.5', efforts: [] }], effort: true, efforts: ['quick', 'normal', 'thorough', 'xhigh', 'max'], local: true }] }).engines[0]!.efforts).toHaveLength(5)
    expect(ChatEngines.parse({ canChoose: true, defaultEngine: 'claude-code', defaultModel: null, engines: [{ id: 'claude-code', label: 'Claude Code', models: [{ id: 'opus', label: 'Claude Opus' }], effort: true }] }).engines[0]!.efforts).toBeUndefined()
  })
})

describe('model and level to `claude`', () => {
  const base = { mode: 'ask' as const, resume: null, mcpConfig: '/x/mcp.json', effortFlag: true }
  const flag = (a: string[], f: string) => (a.includes(f) ? a[a.indexOf(f) + 1] : null)
  test('the chosen model id and each of the five levels pass through', () => {
    const a = devAgentArgs({ ...base, model: 'claude-fable-5-2', effort: 'xhigh' })
    expect(flag(a, '--model')).toBe('claude-fable-5-2')
    expect(flag(a, '--effort')).toBe('xhigh')
    for (const e of ['low', 'medium', 'high', 'xhigh', 'max'] as const) expect(flag(devAgentArgs({ ...base, model: null, effort: e }), '--effort')).toBe(e)
    // a CLI without --effort: no flag
    expect(flag(devAgentArgs({ ...base, model: null, effort: 'max', effortFlag: false }), '--effort')).toBeNull()
  })
  test('the turn: the chosen level, the nearest the model takes, in the words this app knows', () => {
    const v8 = TERMINAL_BRIDGE_VERSION_DEV_ASK, v7 = TERMINAL_BRIDGE_VERSION_DEV_AGENT
    expect(localClaudeEffort('max', 'claude-opus-5-5', v8)).toBe('max')
    expect(localClaudeEffort('xhigh', 'claude-fable-5-2', v8)).toBe('xhigh')
    expect(localClaudeEffort('normal', 'claude-sonnet-5-5', v8)).toBe('medium')
    expect(localClaudeEffort('quick', null, v8)).toBe('low')
    expect(localClaudeEffort('xhigh', 'claude-opus-4-6', v8)).toBe('high')
    expect(localClaudeEffort('max', 'claude-haiku-4-5', v8)).toBeNull()
    expect(localClaudeEffort(null, 'claude-opus-5-5', v8)).toBeNull()
    // an older desktop app (pane 7): low / high / none only
    expect(localClaudeEffort('max', 'claude-opus-5-5', v7)).toBe('high')
    expect(localClaudeEffort('normal', 'claude-opus-5-5', v7)).toBeNull()
    expect(localClaudeEffort('quick', 'claude-opus-5-5', v7)).toBe('low')
  })
  test('older apps: the nearest of low / high; the run args parse a later word as the nearest, never fail', () => {
    expect(devAgentEffortForApp('medium', 7)).toBeNull()
    expect(devAgentEffortForApp('xhigh', 7)).toBe('high')
    expect(devAgentEffortForApp('max', 8)).toBe('max')
    const args = (effort: unknown) => DevAgentRunArgs.parse({ turnId: '019a0000-0000-7000-8000-000000000001', chatId: '019a0000-0000-7000-8000-000000000002', token: 'x'.repeat(30), mode: 'ask', message: 'hi', resume: null, model: 'claude-opus-5-5', effort, proxyPath: '/api/dev-proxy', eventsPath: 'e', askPath: 'a', minCliVersion: '2.1.0' }).effort
    expect(args('medium')).toBe('medium')
    expect(args('xxhigh')).toBe('max')
    expect(args('sideways')).toBeNull()
    expect(args(null)).toBeNull()
  })
})

describe('AskUserQuestion', () => {
  test('the questions are read from the CLI\'s input; another tool or a malformed input is an ordinary ask', () => {
    expect(questionsOf('AskUserQuestion', { questions: QUESTIONS })).toHaveLength(2)
    expect(questionsOf('Bash', { questions: QUESTIONS })).toBeNull()
    expect(questionsOf('AskUserQuestion', { questions: [] })).toBeNull()
    expect(questionsOf('AskUserQuestion', { foo: 1 })).toBeNull()
  })
  test('answers are kept to the questions asked', () => {
    expect(cleanAnswers(QUESTIONS, { 'Which database?': ' SQLite ', 'Other?': 'x', 'Which extras?': '' })).toEqual({ 'Which database?': 'SQLite' })
    expect(cleanAnswers(QUESTIONS, {})).toBeNull()
  })
  test('an app of TERMINAL_BRIDGE_VERSION_DEV_ASK gets the answers; an older one a no whose words carry them', () => {
    expect(questionResult({ 'Which database?': 'SQLite' }, TERMINAL_BRIDGE_VERSION_DEV_ASK)).toEqual({ behavior: 'allow', answers: { 'Which database?': 'SQLite' } })
    const old = questionResult({ 'Which database?': 'SQLite' }, TERMINAL_BRIDGE_VERSION_DEV_AGENT)
    expect(old.behavior).toBe('deny')
    expect(old.message).toContain('"Which database?"="SQLite"')
  })
  test('the app\'s answer to the CLI: the questions and the answers in updatedInput, as Claude Code 2.1.x reads them', () => {
    const input = { questions: QUESTIONS }
    const r = DevAgentAskResult.parse({ behavior: 'allow', answers: { 'Which database?': 'SQLite', 'Which extras?': 'Auth, Cache' } })
    expect(JSON.parse(approvalText(r, input))).toEqual({ behavior: 'allow', updatedInput: { questions: QUESTIONS, answers: { 'Which database?': 'SQLite', 'Which extras?': 'Auth, Cache' } } })
    // any other allow: the input unchanged
    expect(JSON.parse(approvalText({ behavior: 'allow' }, { command: 'ls' }))).toEqual({ behavior: 'allow', updatedInput: { command: 'ls' } })
    expect(DevAgentAnswer.parse({ allow: true, answers: { a: 'b' } }).answers).toEqual({ a: 'b' })
  })

  function host(o: Partial<DevAgentHost> = {}) {
    const cards: { stepId: string; approval: NonNullable<Step['approval']> }[] = []
    const h: DevAgentHost = {
      db, chatId: 'c-q', userId: 'alice', turnId: 't-q',
      onLines: () => {}, showAsk: ({ toolUseId, approval }) => { const id = toolUseId ?? 's-new'; cards.push({ stepId: id, approval }); return id },
      updateAsk: (stepId, approval) => { cards.push({ stepId, approval }) }, waiting: () => {}, redact: (s) => s, askPollMs: 30,
      appVersion: TERMINAL_BRIDGE_VERSION_DEV_ASK,
      ...o,
    }
    return { h, cards }
  }
  test('a question card even in Full access; the person\'s answers go back; the card then shows them', async () => {
    const { h, cards } = host()
    const run = new DevAgentRun(h, 'full')
    const first = await run.ask({ askId: 'q1', tool: 'AskUserQuestion', input: { questions: QUESTIONS }, toolUseId: 'tu-q' }, { mode: 'full', always: ['AskUserQuestion'] })
    expect(first).toEqual({ behavior: 'pending' })
    expect(cards[0]!.approval.questions).toHaveLength(2)
    expect(cards[0]!.approval.noAlways).toBe(true)
    expect(cards[0]!.approval.state).toBe('pending')
    expect(run.answer('q1', true, true, { 'Which database?': 'SQLite', 'Which extras?': 'Auth, Cache', 'Not asked': 'x' })).toBe(true)
    const done = await run.ask({ askId: 'q1', tool: 'AskUserQuestion', input: { questions: QUESTIONS }, toolUseId: 'tu-q' }, { mode: 'full', always: [] })
    expect(done).toEqual({ behavior: 'allow', answers: { 'Which database?': 'SQLite', 'Which extras?': 'Auth, Cache' } })
    const last = cards.at(-1)!.approval
    expect(last.state).toBe('allowed')
    expect(last.answers).toEqual({ 'Which database?': 'SQLite', 'Which extras?': 'Auth, Cache' })
    // never an "Always allow" rule from a question
    expect(db.query("SELECT COUNT(*) AS n FROM card_always_allow WHERE kind LIKE 'devagent:%'").get()).toEqual({ n: 0 })
  })
  test('closed without answering (Skip): a no with words; an older app gets the answers as a no too', async () => {
    const { h } = host()
    const run = new DevAgentRun(h, 'ask')
    void run.ask({ askId: 'q2', tool: 'AskUserQuestion', input: { questions: QUESTIONS } }, { mode: 'ask', always: [] })
    await Bun.sleep(5)
    expect(run.answer('q2', false, false)).toBe(true)
    const r = await run.ask({ askId: 'q2', tool: 'AskUserQuestion', input: { questions: QUESTIONS } }, { mode: 'ask', always: [] })
    expect(r.behavior).toBe('deny')
    expect(r.message).toContain('without answering')

    const old = host({ appVersion: TERMINAL_BRIDGE_VERSION_DEV_AGENT })
    const run2 = new DevAgentRun(old.h, 'ask')
    void run2.ask({ askId: 'q3', tool: 'AskUserQuestion', input: { questions: QUESTIONS } }, { mode: 'ask', always: [] })
    await Bun.sleep(5)
    run2.answer('q3', true, false, { 'Which database?': 'Postgres' })
    const r2 = await run2.ask({ askId: 'q3', tool: 'AskUserQuestion', input: { questions: QUESTIONS } }, { mode: 'ask', always: [] })
    expect(r2.behavior).toBe('deny')
    expect(r2.message).toContain('"Which database?"="Postgres"')
  })
  test('an answer with nothing for any question asked is a no (the card cannot send it)', async () => {
    const { h } = host()
    const run = new DevAgentRun(h, 'ask')
    void run.ask({ askId: 'q4', tool: 'AskUserQuestion', input: { questions: QUESTIONS } }, { mode: 'ask', always: [] })
    await Bun.sleep(5)
    run.answer('q4', true, false, { 'Something else': 'x' })
    expect((await run.ask({ askId: 'q4', tool: 'AskUserQuestion', input: { questions: QUESTIONS } }, { mode: 'ask', always: [] })).behavior).toBe('deny')
  })
})
