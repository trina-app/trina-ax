// Another person's waiting card in a shared chat (the owner, 0.25.0, a shared project chat): 강현's research stopped on a
// web page card (web_fetch's address card, "웹 페이지 가져오기 · 답을 기다리는 중"); dion wrote "테스트" and the AI told dion to
// allow it on the card, which only 강현 can press; dion said "긱뉴스 빼고 진행해" and the work ran again in dion's turn while
// 강현's card stayed open (a late press would run the old line of work beside the new one).
// Now (docs/decisions/20261130-shared-chat-waiting-card.md): another person's own typed message closes the asker's
// waiting READ cards (web_fetch: opening a web page, nothing changed or sent) when every waiting card of that answer is
// one, as an AI question closes; their step says the chat moved on, and the turn is told whose request stopped there.
// Send and write cards keep the asker-only rule (20261128-stale-approval-cards.md): the turn is told whose card still
// waits and that only they can answer it. A late press after others wrote is told the chat went on since.
// With the fake engine through the real launcher and gate.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type Message, type TurnRequest } from '@mycel/shared/api'
import fs from 'node:fs'
import path from 'node:path'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { oldProject } from '../lib/legacy-project'
import { waitFor } from '../lib/wait'
import { othersCardNote, othersSince } from '../../server/src/chat/open-questions'
import { labelName } from '../../server/src/chat/shared'

setDefaultTimeout(90_000)

const cm = () => 'cm-' + crypto.randomUUID()
// the fake engine's directives with their strings as JSON escapes: the person's own words are only what the test writes
const opaque = (j: string) => j.replace(/"(?:[^"\\]|\\.)*"/g, (q) => q.replace(/\\.|[\p{L}\p{N}]/gu, (c) => (c.length > 1 ? c : `\\u${c.charCodeAt(0).toString(16).padStart(4, '0')}`)))
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + opaque(JSON.stringify(d))).join('\n')

let h: Harness
const ws: Record<string, TestSocket> = {}
let projectId = ''
const db = () => h.ctx.db
const put = (rel: string, body = 'x\n') => { const abs = path.join(h.ctx.files.fx.root, ...rel.split('/')); fs.mkdirSync(path.dirname(abs), { recursive: true }); fs.writeFileSync(abs, body) }

beforeAll(async () => {
  h = await startHarness({ name: 'b-shared-others-cards', askUserTimeoutMs: 1500, stallTimeoutMs: 60_000, safetyCardsWait: true })
  for (const u of ['alice', 'bob']) { ws[u] = await h.ws(u, { windowId: `win-oc-${u}` }); await ws[u]!.next('hello') }
  projectId = (await oldProject(h, 'alice', { name: 'Falcon', folderPath: 'projects/falcon', instructions: '' })).id
  await h.api('alice').call(API.updateProject, { params: { id: projectId }, body: { shareChats: true } })
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h?.close() })

const sharedChat = async () => (await h.api('alice').call(API.createChat, { body: { projectId } })).id as string
const send = (user: string, chatId: string, content: string) => h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
const doneOf = async (user: string, messageId: string) => (await ws[user]!.next('message.done', (f) => f.data.messageId === messageId, 40_000)).data.message as Message
const idle = (chatId: string) => waitFor(() => h.rt().runState(chatId) === 'idle', { timeoutMs: 10_000 })
const openCards = (chatId: string) => db().query('SELECT request_id, user_id, call_tool FROM open_questions WHERE chat_id = ? AND answer IS NULL').all(chatId) as { request_id: string; user_id: string; call_tool: string | null }[]
const press = (user: string, turnId: string, requestId: string, answer: unknown) =>
  h.req(user, `/api/turns/${turnId}/answer`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ kind: 'ask_user', requestId, answer }) })
const closedFor = (user: string, requestId: string) => ws[user]!.frames.some((f) => f.type === 'turn.request.closed' && (f as { data: { requestId?: string } }).data.requestId === requestId)
const stepOf = (messageId: string, tool: string) => ((JSON.parse((db().query('SELECT steps FROM messages WHERE id = ?').get(messageId) as { steps: string }).steps) as { tool?: string; waiting?: true; status?: string; outcome?: { end?: string } }[]).filter((x) => x.tool === tool).at(-1))

/** alice asks; the turn ends with its card open (the call did nothing) */
async function aliceWaits(chatId: string, content: string) {
  // a delete to the trash asks on its card only where other people's words are in the chat (docs/decisions/
  // 20261201-undo-not-cards.md): these cases need that card, so the chat is marked as having read rooms
  if (content.includes(opaque('"delete_files"'))) h.ctx.db.query('UPDATE chats SET rooms_seen = 1 WHERE id = ?').run(chatId)
  const r = await send('alice', chatId, content)
  const card = (await ws.alice!.next('turn.request', (f) => f.data.turnId === r.turnId, 20_000)).data.request as Extract<TurnRequest, { kind: 'ask_user' }>
  const done = await doneOf('alice', r.assistantMessage.id)
  expect(JSON.parse(done.content)).toMatchObject({ waiting_for_user: true })
  await idle(chatId)
  return { turnId: r.turnId as string, answerId: r.assistantMessage.id as string, card }
}
const PAGE = 'https://news.example/geeknews'
const fetchCall = () => fake({ tool: 'web_fetch', args: { url: PAGE }, sayResult: true })

describe('another person\'s web page card (the owner\'s GeekNews case)', () => {
  test('only the asker can press it; the waiting step is honest (not a failure)', async () => {
    const chatId = await sharedChat()
    const w = await aliceWaits(chatId, 'research dev tools\n' + fetchCall())
    expect(openCards(chatId)).toEqual([{ request_id: w.card.requestId, user_id: 'alice', call_tool: 'web_fetch' }])
    // a teammate's press is refused: the card is the asker's alone
    expect((await press('bob', w.turnId, w.card.requestId, 'allow')).status).toBeGreaterThanOrEqual(400)
    expect(openCards(chatId)).toHaveLength(1)
    // the step waits; it did not fail (the call raised its card and stopped, nothing was fetched)
    expect(stepOf(w.answerId, 'web_fetch')).toMatchObject({ waiting: true, status: 'ok' })
    // the others hear whom the AI waits for
    expect((await h.api('bob').call(API.getChat, { params: { id: chatId } })).waitsFor).toBe('Alice Kim')
  })

  test('a teammate\'s message closes it as moved on; the turn is told whose request stopped there, never to press it', async () => {
    const chatId = await sharedChat()
    const w = await aliceWaits(chatId, 'research dev tools\n' + fetchCall())
    const r = await send('bob', chatId, 'skip that site and go on\n' + fake({ echo: 'message' }))
    const bob = await doneOf('bob', r.assistantMessage.id)
    await idle(chatId)
    // the card is gone for the asker, her step settled with the quiet "moved on" words, a press after it runs nothing
    expect(openCards(chatId)).toEqual([])
    expect(closedFor('alice', w.card.requestId)).toBe(true)
    // Bob, who sees her answer, sees its waiting row go too (the settled step as he sees it: the generic line, no card
    // words; LiveAnswer.step)
    const lastStep = () => (ws.bob!.frames.filter((f) => f.type === 'message.step' && (f as { data: { messageId?: string } }).data.messageId === w.answerId).at(-1) as { data: { step: { tool?: string; waiting?: true } } } | undefined)?.data.step
    expect(await waitFor(() => !!lastStep() && !lastStep()!.waiting, { timeoutMs: 5_000 })).toBe(true)
    expect(lastStep()!.tool).toBe('web_fetch')
    const st = stepOf(w.answerId, 'web_fetch')!
    expect(st.waiting).toBeUndefined()
    expect(st.outcome?.end).toBe('moved_on')
    expect((await press('alice', w.turnId, w.card.requestId, 'allow')).status).toBe(409)
    // Bob's AI: whose request stopped at that card (who, never what), and that nothing was opened
    expect(bob.content).toContain('<closed_card>')
    expect(bob.content).toContain('"person":"Alice Kim"')
    expect(bob.content).not.toContain(PAGE)
    expect(bob.content).not.toContain('<cards_closed>')
    expect((await h.api('bob').call(API.getChat, { params: { id: chatId } })).waitsFor).toBeUndefined()
  })

  test('a send or write card of the same answer keeps the whole answer\'s cards for the asker alone', async () => {
    put('users/alice/QA-oc/keep.txt')
    const chatId = await sharedChat()
    const w = await aliceWaits(chatId, 'research and clean up\n' + fake({ tool: 'web_fetch', args: { url: PAGE } }, { tool: 'delete_files', args: { paths: ['users/alice/QA-oc/keep.txt'] }, sayResult: true }))
    expect(openCards(chatId).map((c) => c.call_tool).sort()).toEqual(['delete_files', 'web_fetch'])
    const r = await send('bob', chatId, 'what is next?\n' + fake({ echo: 'message' }))
    const bob = await doneOf('bob', r.assistantMessage.id)
    await idle(chatId)
    expect(openCards(chatId).map((c) => c.call_tool).sort()).toEqual(['delete_files', 'web_fetch'])
    expect(closedFor('alice', w.card.requestId)).toBe(false)
    // Bob's AI knows whose cards still wait, that only she can answer them, and is told not to send Bob to them
    expect(bob.content).toContain('<others_card>')
    expect(bob.content).toContain('"person":"Alice Kim"')
    expect(bob.content).toContain('only they can answer')
    expect(bob.content).not.toContain('<closed_card>')
    // only cards of the branch the turn goes on from: from her asking message's parent (before the card) there is none
    const nameOf = (id: string) => id
    expect(othersCardNote(db(), chatId, 'bob', r.userMessage!.id, nameOf)).toContain('alice')
    const asking = (db().query('SELECT parent_id FROM messages WHERE id = ?').get(w.answerId) as { parent_id: string }).parent_id
    expect(othersCardNote(db(), chatId, 'bob', asking, nameOf)).toBe('')
  })
})

describe('a send card of another person stays theirs (20261128-stale-approval-cards.md)', () => {
  test('a teammate\'s message leaves it; the asker\'s late press is told the chat went on since, and by whom', async () => {
    put('users/alice/QA-oc/late.txt')
    const chatId = await sharedChat()
    const w = await aliceWaits(chatId, fake({ tool: 'delete_files', args: { paths: ['users/alice/QA-oc/late.txt'] }, sayResult: true }))
    const r = await send('bob', chatId, 'do the rest another way\n' + fake({ echo: 'message' }))
    const bob = await doneOf('bob', r.assistantMessage.id)
    await idle(chatId)
    expect(openCards(chatId)).toHaveLength(1)
    expect(bob.content).toContain('<others_card>')
    // her late press goes on after Bob's answer (pressParent): its turn hears that Bob wrote after the card
    // (<since_card>, turn.ts), so the AI checks before it goes on with the earlier request
    expect(othersSince(db(), w.answerId, r.assistantMessage.id, 'alice', (id) => labelName(h.rt().store, id))).toEqual(['Bob Lee'])
    // nobody wrote since: nothing to say; her own messages do not count
    expect(othersSince(db(), w.answerId, w.answerId, 'alice', (id) => id)).toEqual([])
    expect(othersSince(db(), w.answerId, r.assistantMessage.id, 'bob', (id) => id)).toEqual([])
    // the press still decides the card, once
    expect((await press('alice', w.turnId, w.card.requestId, w.card.options!.at(-1)!.value)).status).toBe(204)
    await waitFor(() => openCards(chatId).length === 0, { timeoutMs: 10_000 })
    const u = await ws.alice!.next('message.created', (f) => f.data.chatId === chatId && f.data.message.role === 'user' && f.data.message.parentId === r.assistantMessage.id, 20_000)
    const a = await ws.alice!.next('message.created', (f) => f.data.chatId === chatId && f.data.message.parentId === u.data.message.id, 20_000)
    await doneOf('alice', a.data.message.id)
    await idle(chatId)
    expect(fs.existsSync(path.join(h.ctx.files.fx.root, 'users/alice/QA-oc/late.txt'))).toBe(true)
    // the press turn's engine message, as the fake engine kept it in its session: <since_card> names Bob
    const dir = path.join(h.ctx.config.dataDir, 'sessions', chatId)
    const kept = (fs.readdirSync(dir, { recursive: true }) as string[]).filter((f) => f.endsWith('.jsonl')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8'))
    const said = kept.find((t) => t.includes('<since_card>'))
    expect(said).toBeDefined()
    expect(said!).toMatch(/<since_card>[^]*Bob Lee/)
  })
})
