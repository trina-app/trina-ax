// A question never asks about something the person cannot see (docs/decisions/20261216-ask-shows-content.md). The owner
// asked for a mail reply: the AI read the mail, thought, and asked "send the reply with this draft?" with no draft in
// the chat. `content` of ask_user says what the question is about; the server writes it into the answer above the card.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Message, type TurnRequest } from '@mycel/shared/api'
import { ASK_CONTENT_MAX, AskUserInput } from '@mycel/shared'
import { ask as askTurn, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { FakeServices, MCP_KEY } from '../lib/fake-services'
import { CONFIRMED } from '../lib/schedule-card'
import { waitFor } from '../lib/wait'
import { makeHandler } from '../../server/src/mcp/protocol'
import type { TurnExec } from '../../server/src/chat/turn'
import { runApiAgent } from '../../server/src/engine/api-agent'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { cardLead } from '../../server/src/chat/card-lead'
import { alreadyShown, askContentText } from '../../server/src/chat/ask-content'
import { onlyNotes } from '../../server/src/chat/narration'
import { guestToolDescription } from '../../server/src/chat/guest-tools'
import { POST_TO_ROOM_DESCRIPTION } from '../../server/src/chat/post-to-room'
import { CHECK_FIRST_RULE } from '../../server/src/chat/prompt'
import { SHARE_WITH_PERSON_DESCRIPTION } from '../../server/src/chat/share-with-person'
import { B_TOOL_DESCRIPTIONS, buildToolSet } from '../../server/src/chat/tools'

setDefaultTimeout(60_000)

const cm = () => crypto.randomUUID()
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const DRAFT = '**받는 사람** mina@acme.example\n**제목** Re: 일정 문의\n\n이사님, 안녕하세요.\n\n화요일 오후 3시에 뵙겠습니다.'
const SHOWN = askContentText(DRAFT)
const ENGLISH = 'Hi Mina,\n\nTuesday at 3 works for us. I will bring the two samples\n\nBest regards,\nCarol'
const OPTIONS = [{ label: '이대로 보내기', value: 'send' }, { label: '고칠 부분 있음', value: 'change' }]
const ask = (content?: string | null, more: Record<string, unknown> = {}) => ({ tool: 'ask_user', args: { question: '이대로 답장을 보낼까요?', options: OPTIONS, ...(content === undefined ? {} : { content }) }, ...more })
const letters = (s: string) => s.replace(/[^\p{L}\p{N}]+/gu, '')

describe('the argument', () => {
  test('required: a call that leaves it out says why; "" is a question that stands alone; bounded', () => {
    const r = AskUserInput.safeParse({ question: 'Send it?' })
    expect(r.success).toBe(false)
    expect(r.error!.issues[0]!.message).toContain('give the whole text the question is about')
    expect(AskUserInput.safeParse({ question: 'Friday or Monday?', content: '' }).success).toBe(true)
    expect(AskUserInput.safeParse({ question: 'Send it?', content: 'x'.repeat(ASK_CONTENT_MAX + 1) }).success).toBe(false)
  })
  test('told "ask me first", the AI asks here with the whole text: never left to a card that may not come', () => {
    expect(B_TOOL_DESCRIPTIONS.ask_user).toContain('Told to check first ("ask me first"): ask here, all of it in content, before the call that sends, posts, shares or adds it; that call may show no card.')
    expect(CHECK_FIRST_RULE).toContain('even if a card may follow: that call can go out with no card')
    expect(CHECK_FIRST_RULE).toContain('also to the same person')
    for (const d of [POST_TO_ROOM_DESCRIPTION, SHARE_WITH_PERSON_DESCRIPTION]) expect(d).toContain('do not need to ask first unless they said to')
    expect(B_TOOL_DESCRIPTIONS.ask_user + AskUserInput.shape.content.description).not.toMatch(/gmail|outlook|초안/i)
  })
  test('the description names content early, "" first; says when a question comes back skipped; fits the API engine', () => {
    const d = B_TOOL_DESCRIPTIONS.ask_user
    expect(d.indexOf('Always pass content: ""')).toBeGreaterThan(0)
    expect(d.indexOf('Always pass content: ""')).toBeLessThan(200)
    expect(d).toContain('skipped, or nobody answered in a scheduled run or from Slack')
    // (the API engine cuts a description at 1,024; a guest's turn gets its own version)
    for (const v of [d, guestToolDescription(d)]) {
      expect(v.length).toBeLessThanOrEqual(1024)
      expect(v).toContain('Always pass content: ""')
      expect(v).toContain('ask here, all of it in content, before the call that sends')
    }
  })
  test('a working note is told from a text of its own by its shape', () => {
    expect(onlyNotes('Two files match. I need to ask which one.')).toBe(true)
    expect(onlyNotes('The 견적서.pdf is missing.\n\nAsking the user.')).toBe(true)
    expect(onlyNotes(ENGLISH)).toBe(false)
  })
})

describe('the text above the card', () => {
  test('each line of a draft stays a line; a code block keeps its lines, and one left open is closed', () => {
    expect(askContentText('To: a@acme.example\nCc: b@acme.example\n\nHi\n\nBest,\nCarol\n')).toBe('To: a@acme.example  \nCc: b@acme.example\n\nHi\n\nBest,  \nCarol')
    expect(askContentText('Run:\n```sh\na\nb\n```\nthen\nc')).toBe('Run:\n```sh\na\nb\n```\nthen  \nc')
    expect(askContentText('```\na')).toBe('```\na\n```')
    expect(askContentText('~~~~\na\n```')).toBe('~~~~\na\n```\n~~~~')
  })
  test('shown already: the last thing in view, apart from spacing and Markdown marks; never another version', () => {
    expect(alreadyShown(`써 봤어요.\n\n> ${DRAFT.replace(/\n/g, '\n> ')}`, DRAFT)).toBe(true)
    expect(alreadyShown(askContentText(DRAFT), DRAFT)).toBe(true)
    expect(alreadyShown('안녕하세요.\n\n화요일에 뵙겠습니다.\n\n감사합니다.', '안녕하세요.\n\n화요일에 뵙겠습니다.')).toBe(false)
    expect(alreadyShown('$15.00, 10:15일', '$1,500, 10-15일')).toBe(false)
    expect(alreadyShown('2*3', '23')).toBe(false)
    expect(alreadyShown('', '초안')).toBe(false)
    // an earlier question's draft is in view: only the same text counts, not its last lines
    const whole = 'To: a@acme.example\nCc: b@acme.example\n\nHi\n\nCarol', cut = 'Hi\n\nCarol'
    expect(alreadyShown(whole, cut, whole)).toBe(false)
    expect(alreadyShown(whole, whole, whole)).toBe(true)
  })
})

for (const engine of ['claude-code', 'codex'] as const) describe(`in a chat (${engine})`, () => {
  let h: Harness
  let carol: TestSocket
  beforeAll(async () => {
    h = await startHarness({ name: `ask-shows-${engine}`, askUserTimeoutMs: 5000, stallTimeoutMs: 60_000 })
    h.ctx.db.query("UPDATE users SET locale = 'ko' WHERE id = 'carol'").run()
    carol = await h.ws('carol', { windowId: `win-ask-shows-${engine}` })
    await carol.next('hello')
  })
  afterAll(async () => { carol?.close(); await h?.close() })

  /** one turn answered with the first option: what was in view when the card opened, the card, the finished answer */
  async function turn(...ds: unknown[]) {
    const chat = await h.api('carol').call(API.createChat, { body: { engine } as never })
    const from = carol.frames.length
    const r = await h.api('carol').call(API.sendMessage, { params: { id: chat.id }, body: { content: `답장 부탁해요\n${fake(...ds)}`, clientMessageId: cm(), attachmentIds: [] } })
    const card = (await carol.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
    const cardAt = carol.frames.findIndex((f) => f.type === 'turn.request' && f.data.request.requestId === card.requestId)
    const text = (to: number) => {
      let s = ''
      for (const f of carol.frames.slice(from, to)) if (f.type === 'message.delta' && f.data.messageId === r.assistantMessage.id) s = f.data.reset ? s.slice(0, f.data.offset) : s + f.data.text
      return s
    }
    const steps = new Map<string, string>()
    for (const f of carol.frames.slice(from, cardAt)) if (f.type === 'message.step' && f.data.step.interim) steps.set(f.data.step.id, f.data.step.detail ?? '')
    const seen = [text(cardAt), ...steps.values()].join('\n')
    await h.api('carol').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: card.requestId, answer: 'send' } })
    const done = (await carol.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)).data.message as Message
    expect(text(carol.frames.length)).toBe(done.content)
    const cards = new Set(carol.frames.flatMap((f) => (f.type === 'turn.request' && f.data.turnId === r.turnId ? [f.data.request.requestId] : []))).size
    return { card, cards, seen, done, engine: (h.ctx.db.query('SELECT engine FROM turns WHERE id = ?').get(r.turnId) as { engine: string }).engine }
  }
  const READS = [{ tool: 'list', args: { path: '' } }, { tool: 'list', args: { path: '' } }, { think: 'The reply should confirm Tuesday.' }]

  test('the screenshot: reads, thinking, then the question with no words: the draft is in view before the card, and stays', async () => {
    const t = await turn(...READS, ask(DRAFT), { say: '보냈어요.' })
    expect(t.engine).toBe(engine)
    expect(t.seen).toContain(SHOWN)
    expect(t.seen).not.toContain(cardLead(t.card, 'ko'))
    expect(t.done.content).toBe(`${SHOWN}\n\n보냈어요.`)
    // nothing new on the wire: the card is the one every client knows
    expect(Object.keys(t.card).sort()).toEqual(['kind', 'options', 'question', 'requestId'])
  })

  test('the argument left out: no card opens, the call goes back to the AI, and its next call shows the draft', async () => {
    const t = await turn(...READS, ask(null), ask(DRAFT))
    expect(t.seen).toContain(SHOWN)
    expect(t.cards).toBe(1)
    expect(t.done.steps.filter((s) => s.tool === 'ask_user').map((s) => s.status)).toEqual(['error', 'ok'])
  })

  test('a question that stands on its own opens at once, with the server\'s line as before', async () => {
    const t = await turn({ tool: 'ask_user', args: { question: '금요일이 좋으세요, 월요일이 좋으세요?', options: [{ label: '금요일', value: 'send' }, { label: '월요일', value: 'mon' }], content: '' }, sayResult: true })
    expect(t.seen).toBe(cardLead(t.card, 'ko'))
    expect(t.done.content).toContain('{"answer":"send"}')
    expect(t.done.steps.filter((s) => s.tool === 'ask_user')).toHaveLength(1)
  })

  test('a draft the AI wrote itself is not shown twice', async () => {
    for (const said of [`이렇게 써 봤어요.\n\n> ${DRAFT.replace(/\n/g, '\n> ')}`, ENGLISH]) {
      const t = await turn({ say: said }, ask(said === ENGLISH ? ENGLISH : DRAFT), { say: '보냈어요.' })
      const key = letters(said === ENGLISH ? ENGLISH : DRAFT)
      expect(letters(t.seen).split(key)).toHaveLength(2)
    }
  })

  test('a text in another language than the chat never folds away before the question; a short note still does', async () => {
    // (Korean words enough that the server takes the chat as Korean: the directives are in Latin letters, and three plain
    // Latin words in quotes would count as asking for English: narrationScript)
    const korean = '화요일 만남을 정리해 주세요. '.repeat(30)
    const question = { tool: 'ask_user', args: { question: '이대로 할까요?', options: [{ label: '네', value: 'send' }] } }
    const t = await turn({ korean }, { say: ENGLISH }, question, { say: '끝났어요.' })
    expect(t.done.steps.some((s) => s.interim)).toBe(true)
    expect(letters(t.seen)).toContain(letters(ENGLISH))
    const note = await turn({ korean }, { say: '2 dates fit, so the choice is theirs.' }, question, { say: '끝났어요.' })
    // (in the finished answer: the card may open just before the stream names its call)
    expect(note.done.content).not.toContain('2 dates')
    expect(note.done.steps.some((s) => s.interim)).toBe(false)
  })

  // (driven by hand: which of the two comes first differs from run to run)
  for (const callFirst of [true, false]) test(`a note folds the same when ${callFirst ? 'the call reaches the server before the engine reports it' : 'the engine reports the call first'}`, async () => {
    const chat = await h.api('carol').call(API.createChat, { body: { engine } as never })
    const r = await h.api('carol').call(API.sendMessage, { params: { id: chat.id }, body: { content: `${'화요일 만남을 정리해 주세요. '.repeat(30)}\n${fake({ sleep: 1500 })}`, clientMessageId: cm(), attachmentIds: [] } })
    await waitFor(() => !!h.rt().execFor(r.turnId), { timeoutMs: 10_000 })
    const exec = h.rt().execFor(r.turnId) as unknown as { onEvent(e: unknown, c: unknown[]): void; content: string; steps: { interim?: boolean; detail?: string }[]; narration: { active: boolean } }
    await waitFor(() => exec.narration.active, { timeoutMs: 10_000 })
    const args = { question: '이대로 할까요?', options: OPTIONS, content: DRAFT }
    const started = () => exec.onEvent({ type: 'tool_start', id: 'call-ask', name: 'mcp__team__ask_user', input: args }, [])
    const of = (exec as unknown as TurnExec)
    const handler = makeHandler(h.ctx.files, h.ctx.db, { user: h.ctx.files.principal('carol'), turnId: r.turnId, files: of.files }, buildToolSet(of))
    exec.onEvent({ type: 'text', delta: 'Checked the dates: 2 of them fit, so the choice is theirs. The reply is ready to show.' }, [])
    if (!callFirst) started()
    const result = handler({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'ask_user', arguments: args } })
    const card = (await carol.next('turn.request', (f) => f.data.turnId === r.turnId, 10_000)).data.request
    expect(exec.content).toBe(SHOWN)
    if (callFirst) started()
    expect(exec.content).toBe(SHOWN)
    expect(exec.steps.some((s) => s.interim)).toBe(false)
    expect(exec.steps.filter((s) => s.detail?.includes('2 of them fit'))).toHaveLength(1)
    await h.api('carol').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: card.requestId, answer: 'send' } })
    await result
    await carol.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
  })

  test('left out twice: refused once in an answer, then the card opens anyway', async () => {
    const t = await turn(ask(null), ask(null), { say: '끝났어요.' })
    expect(t.cards).toBe(1)
    expect(t.done.steps.filter((s) => s.tool === 'ask_user').map((s) => s.status)).toEqual(['error', 'ok'])
  })

  /** the answer's text when each card of one answer opened, every card answered */
  async function cards(n: number, ...ds: unknown[]) {
    const chat = await h.api('carol').call(API.createChat, { body: { engine } as never })
    const from = carol.frames.length
    const r = await h.api('carol').call(API.sendMessage, { params: { id: chat.id }, body: { content: `답장 부탁해요\n${fake(...ds)}`, clientMessageId: cm(), attachmentIds: [] } })
    const views: string[] = [], seen = new Set<string>()
    for (let i = 0; i < n; i++) {
      const f = await carol.next('turn.request', (x) => x.data.turnId === r.turnId && !seen.has(x.data.request.requestId), 20_000)
      seen.add(f.data.request.requestId)
      let s = ''
      for (const d of carol.frames.slice(from, carol.frames.indexOf(f))) if (d.type === 'message.delta' && d.data.messageId === r.assistantMessage.id) s = d.data.reset ? s.slice(0, d.data.offset) : s + d.data.text
      views.push(s)
      await h.api('carol').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: f.data.request.requestId, answer: 'change' } })
    }
    await carol.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
    return views
  }
  test('a revised draft shows, shorter or with another figure; the same one asked again does not repeat', async () => {
    const one = '안녕하세요.\n\n금액은 $15.00, 10:15일입니다.\n\n감사합니다.', short = '안녕하세요.', figure = '안녕하세요.\n\n금액은 $1,500, 10-15일입니다.\n\n감사합니다.'
    const v = await cards(4, ask(one), ask(short), ask(figure), ask(figure))
    expect(v[0]).toBe(one)
    expect(v[1]!.endsWith(`감사합니다.\n\n${short}`)).toBe(true)
    expect(v[2]!.endsWith(figure)).toBe(true)
    expect(v[3]!.split('$1,500')).toHaveLength(2)
  })

  test('a draft cut from the top shows again, whether the server or the AI wrote the first one', async () => {
    const cut = DRAFT.split('\n\n').slice(1).join('\n\n'), shownCut = askContentText(cut)
    const server = await cards(3, ask(DRAFT), ask(cut), ask(cut))
    expect(server[0]).toBe(SHOWN)
    expect(server[1]).toBe(`${SHOWN}\n\n${shownCut}`)
    // (the same one again: not repeated, the server's line for a card without words stands under it)
    expect(server[2]!.startsWith(server[1]!)).toBe(true)
    expect(server[2]!.split(shownCut)).toHaveLength(3)
    const own = await cards(2, { say: DRAFT }, ask(DRAFT), ask(cut))
    expect(own[1]!.slice(own[0]!.length)).toContain(shownCut)
  })

  test('the next call does not cut it', async () => {
    const t = await turn(ask(DRAFT), { tool: 'list', args: { path: '' } }, { say: '끝났어요.' })
    expect(t.done.content).toBe(`${SHOWN}\n\n끝났어요.`)
  })
})

describe('a scheduled run, a connection, the API engine', () => {
  let h: Harness, svc: FakeServices, ws: TestSocket
  beforeAll(async () => {
    h = await startHarness({ name: 'ask-shows-more', timeZone: 'Asia/Seoul', askUserTimeoutMs: 5000 })
    ws = await h.ws('alice', { windowId: 'win-ask-shows-more' })
    await ws.next('hello')
    svc = new FakeServices()
    svc.tools = [...svc.tools, { name: 'send_message', description: 'Send a message', inputSchema: { type: 'object', properties: { to: { type: 'string' }, text: { type: 'string' } } } }]
    integrationsOf(h.ctx, { net: svc.net() })
    await h.api('alice').call(API.createIntegration, { body: { kind: 'mcp', name: 'Desk', url: `${svc.base}/mcp-key`, auth: 'bearer', secret: MCP_KEY, writePolicy: 'ask' } as never })
  })
  afterAll(async () => { ws?.close(); svc?.stop(); await h?.close() })

  test('a scheduled run has no card: the question comes back skipped, and the result holds the draft', async () => {
    const rt = h.rt(), now = new Date()
    const made = rt.schedules.create('alice', { title: 'Draft', prompt: fake({ ...ask(DRAFT), sayResult: true }), repeat: 'daily', time: '09:00' }, new Date(now.getTime() - 2 * 86_400_000), CONFIRMED)
    rt.schedules.runDue(now)
    const chat = rt.schedules.get('alice', made.id)!.last_chat_id!
    const answer = () => (h.ctx.db.query("SELECT content FROM messages WHERE chat_id = ? AND role = 'assistant' AND status = 'done'").get(chat) as { content: string } | null)?.content
    expect(await waitFor(() => !!answer(), { timeoutMs: 20_000 })).toBe(true)
    expect(answer()).toContain(SHOWN)
    expect(answer()).toContain('{"skipped":true}')
  })

  test('"ask me first" is in every chat\'s instructions, and no connection\'s line promises when a card comes', async () => {
    const system = async () => (await askTurn(h, ws, 'alice', (await h.api('alice').call(API.createChat, { body: {} })).id, fake({ echo: 'system' }))).done.content
    expect(await system()).toContain(CHECK_FIRST_RULE)
    h.ctx.db.query("UPDATE integrations SET write_policy = 'allow' WHERE name = 'Desk'").run()
    expect((await system()).split('\n').find((l) => l.startsWith('- Desk'))!).not.toMatch(/no card/)
    h.ctx.db.query("UPDATE integrations SET write_policy = 'ask' WHERE name = 'Desk'").run()
  })
  test('a yes to the AI\'s question is no yes to the send: the send still asks on its own card', async () => {
    const chat = await h.api('alice').call(API.createChat, { body: {} })
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: fake(ask(DRAFT), { tool: 'my_desk__send_message', args: { to: 'mina@acme.example', text: 'Reply' } }), clientMessageId: cm(), attachmentIds: [] } })
    const first = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request
    await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: first.requestId, answer: 'send' } })
    const second = (await ws.next('turn.request', (f) => f.data.turnId === r.turnId && f.data.request.requestId !== first.requestId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
    expect(second.origin).toBe('server')
    await h.api('alice').call(API.answerTurn, { params: { id: r.turnId }, body: { kind: 'ask_user', requestId: second.requestId, answer: second.options!.at(-1)!.value } })
    await ws.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
    expect(svc.seen.filter((x) => x.body.includes('"send_message"') && x.body.includes('tools/call'))).toHaveLength(0)
  })

  test('the API engine: text beside a question is in view before its card; a file link nobody gave is no link in content', async () => {
    const chunk = (delta: unknown) => `data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`
    const question = (id: string, content: string) => chunk({ tool_calls: [{ index: 0, id, function: { name: 'ask_user', arguments: JSON.stringify({ question: 'Send it?', content }) } }] })
    const replies = [chunk({ content: 'Here is the draft: Hello Mina.' }) + question('a', ''), question('b', 'See [the plan](/files/view?path=made-up.docx).'), chunk({ content: 'Done.' })]
    let text = ''
    const at: { text: string; content: unknown }[] = []
    await runApiAgent({
      conf: { baseUrl: 'https://api.example/v1', model: 'm-1', label: 'M1', key: 'sk-test' }, systemPrompt: 's', message: 'm', signal: new AbortController().signal,
      emit: (e) => { if (e.type === 'text') text += e.delta },
      fetchFn: (async () => new Response(`${replies.shift()}data: [DONE]\n\n`)) as unknown as typeof fetch,
      rpc: async (m: any) => {
        if (m.method === 'tools/list') return { result: { tools: [{ name: 'ask_user', description: 'ask', inputSchema: { type: 'object' } }] } }
        at.push({ text, content: m.params.arguments.content })
        return { result: { content: [{ type: 'text', text: '{"answer":"yes"}' }] } }
      },
    })
    expect(at.map((x) => x.text)).toEqual(['Here is the draft: Hello Mina.', 'Here is the draft: Hello Mina.'])
    expect(at[1]!.content).toContain('the plan')
    expect(at[1]!.content).not.toContain('made-up.docx')
    expect(text).toBe('Here is the draft: Hello Mina.\n\nDone.')
  })
})
