// What the app keeps of an answer to the AI's question card (docs/AGENTS/plan/20261202-0337-ask-answer-secrets.md). QA
// on 0.32.1: a password the person typed on the card (ask_user) stayed in the clear in the step's detail and in the
// step record of the call's result. The rule is structural (chat/ask-record.ts): the step, its events and its record
// never keep text the person typed on the card; a picked option keeps its label. The AI still gets the real answer as
// the call's result, so it can type a password it was given. No guess about which text is a secret, so a letters-only
// password, an authenticator code and a plain search word are all treated alike. Plus the wording: the connect rule
// about service keys only, the browser rule asks then types, and an old desktop app is told to update.
import { afterEach, describe, expect, spyOn, test } from 'bun:test'
import { harness, withOwner, type Harness } from './a-lib'
import { getChatRuntime, type ChatRuntime } from '../../server/src/chat/runtime'
import { TurnExec } from '../../server/src/chat/turn'
import { newId } from '../../server/src/db'
import { waitFor } from '../lib/wait'
import { askRecordOutput, askShownAnswer } from '../../server/src/chat/ask-record'
import { CONNECT_RULE } from '../../server/src/chat/prompt'
import { LIKE_CLAUDE_WEB_RULE } from '../../server/src/chat/web-action-rule'
import { deviceSection } from '../../server/src/chat/device-line'
import type { DeviceFacts } from '../../shared/src/device'
import { en } from '../../web/src/i18n/en'

const MARK = "(Answered the AI's question)"

describe('askShownAnswer / askRecordOutput: never the typed text', () => {
  const options = [{ label: 'Use my saved account', value: 'saved' }, { label: 'Skip sign-in', value: 'skip' }]
  test('typed text shows as the marker; a picked option keeps its label', () => {
    expect(askShownAnswer('bluesky', options, 'en')).toBe(MARK)
    expect(askShownAnswer('saved', options, 'en')).toBe('Use my saved account')
    expect(askShownAnswer(['saved', 'Kx8-mint-22', 'another'], options, 'en')).toBe(`Use my saved account, ${MARK}`)
    expect(askShownAnswer(null, options, 'en')).toBe('')
  })
  test('the record keeps the shown answer, and other results as they are', () => {
    expect(askRecordOutput(JSON.stringify({ answer: 'bluesky' }), MARK, 'en')).toBe(JSON.stringify({ answer: MARK }))
    expect(askRecordOutput(JSON.stringify({ answer: '482913' }), undefined, 'en')).toBe(JSON.stringify({ answer: MARK }))
    expect(askRecordOutput(JSON.stringify({ skipped: true }), undefined, 'en')).toBe(JSON.stringify({ skipped: true }))
    // a result cut short never passes through; a refused call's reason stays
    expect(askRecordOutput('{"answer":"bluesky-and-much-mo', undefined, 'en')).toBe(JSON.stringify({ answer: MARK }))
    expect(askRecordOutput('question: Required', undefined, 'en')).toBe('question: Required')
  })
  test('long questions and answers: no slow path (no wording heuristics)', () => {
    const long = 'Which password should I use for the sign-in page that was sent by text? '.repeat(30).slice(0, 2000)
    const t0 = performance.now()
    for (let i = 0; i < 2000; i++) askShownAnswer(long, [{ label: long, value: long.slice(0, 50) }], 'en')
    expect(performance.now() - t0).toBeLessThan(500)
  })
})

// ---------------- the real ask_user tool in a turn ----------------
let h: Harness, rt: ChatRuntime
const spies: { mockRestore(): void }[] = []
const engines = new Map<string, (exec: TurnExec) => Promise<void>>()
const execs: TurnExec[] = []
async function setup(name: string) {
  spies.push(spyOn(TurnExec.prototype as any, 'execute').mockImplementation(async function (this: TurnExec) {
    execs.push(this)
    await engines.get(this.spec.chatId)?.(this)
  }))
  h = await harness(`ask-secrets-${name}`); await withOwner(h)
  rt = getChatRuntime(h.ctx)
}
afterEach(async () => {
  for (const s of spies.splice(0)) s.mockRestore()
  engines.clear(); execs.length = 0
  if (h) await h.close()
})

/** The AI asks on a card through the real ask_user tool (its step, the wait, the detail) and the person types `reply`:
 * what the AI got back, the step, its record, the audit lines and every event the person's apps were sent. */
async function cardReply(name: string, question: string, reply: string) {
  await setup(name)
  const chat = newId()
  h.ctx.db.query('INSERT INTO chats(id,user_id) VALUES(?,?)').run(chat, 'olga')
  const events: unknown[] = []
  let result = ''
  let resolve!: () => void
  const ended = new Promise<void>((r) => (resolve = r))
  engines.set(chat, async (exec) => {
    const { buildToolSet } = await import('../../server/src/chat/tools')
    const { makeHandler } = await import('../../server/src/mcp/protocol')
    const handler = makeHandler(h.ctx.files, h.ctx.db, { user: h.ctx.files.principal('olga'), turnId: exec.id, files: exec.files }, buildToolSet(exec))
    const x = exec as any
    x.onEvent({ type: 'tool_start', id: 'call-ask', name: 'mcp__team__ask_user', input: { question, allowText: true } }, [])
    const res: any = await handler({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_user', arguments: { question, content: '', allowText: true, options: [{ label: 'Skip it', value: 'skip' }] } } })
    result = res.result.content.map((c: any) => c.text).join('\n')
    x.onEvent({ type: 'tool_end', id: 'call-ask', ok: true, output: result }, [])
    resolve()
  })
  spies.push(spyOn(rt.hub, 'publish').mockImplementation(((_u: string, ev: unknown) => { events.push(ev) }) as any))
  rt.createTurn({ chat: rt.store.chatRow(chat)!, userId: 'olga', locale: 'en', windowId: null, clientKind: 'web', engine: 'api', model: null,
    user: { content: 'sign in to the shop site for me', parentId: null, attachments: [], clientMessageId: crypto.randomUUID() } })
  expect(await waitFor(() => !!execs.find((e) => e.spec.chatId === chat)?.waitingForPerson)).toBe(true)
  const exec = execs.find((e) => e.spec.chatId === chat)!
  expect(exec.answer(exec.openRequests()[0]!.request.requestId, 'ask_user', reply)).toBe('ok')
  await ended
  const step = exec.steps.find((s) => s.tool === 'ask_user')!
  const audit = JSON.stringify(h.ctx.db.query('SELECT summary FROM tool_events WHERE turn_id = ?').all(exec.id))
  return { result, step, notes: JSON.stringify((exec as any).stepNotes), audit, events: JSON.stringify(events) }
}

describe('a typed card answer never reaches the step, its record, the audit or the events', () => {
  for (const [name, question, reply] of [
    ['a letters-only password', 'What is the password for the shop site?', 'bluesky'],
    ['an authenticator code', 'What does your authenticator app show now?', '482913'],
    ['a plain search word', 'What should I search for?', 'headphones'],
  ] as const) {
    test(name, async () => {
      const r = await cardReply(name.replace(/\W+/g, '-'), question, reply)
      // the AI gets the real answer in the live answer
      expect(r.result).toContain(reply)
      expect(r.step.detail).toBe(MARK)
      for (const [where, text] of [['step', JSON.stringify(r.step)], ['record', r.notes], ['audit', r.audit], ['events', r.events]] as const)
        expect({ where, has: text.includes(reply) }).toEqual({ where, has: false })
      expect(r.notes).toContain(MARK)
    })
  }
  test('a picked option keeps its label', async () => {
    const r = await cardReply('picked', 'Should I sign in?', 'skip')
    expect(r.step.detail).toBe('Skip it')
  })
})

describe('the wording', () => {
  test('no "don\'t give the AI passwords" line in the app', () => {
    expect(Object.keys(en).filter((k) => /noSecrets/.test(k))).toEqual([])
  })
  test('the connect rule covers keys for connecting a service, not a browser sign-in', () => {
    expect(CONNECT_RULE).toContain('This is only about keys and tokens for connecting a service: it does not cover signing in to a website in the browser')
    expect(CONNECT_RULE).not.toContain('Never ask for a key, token or password in the chat')
  })
  test('the browser rule: ask for a missing password, then type it; no "change it afterwards"', () => {
    expect(LIKE_CLAUDE_WEB_RULE).toContain('ask them for it, then type it yourself')
    expect(LIKE_CLAUDE_WEB_RULE).toContain('never tell them to change it afterwards')
  })
  test('an old desktop app: the AI tells the person to update it, in everyday words', () => {
    const old: DeviceFacts = { kind: 'desktop', os: 'windows', appVersion: '0.20.1' } as DeviceFacts
    const s = deviceSection({ current: old, others: [], changedFrom: null, appBrowser: true })
    expect(s).toContain('this desktop app needs an update before you can type passwords for them')
    expect(s).toContain('without version numbers or technical terms')
  })
})
