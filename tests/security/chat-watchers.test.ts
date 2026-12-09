// The work card's "지금 보고 있는 사람" (GET /api/chats/:id/viewers; server/src/chat/people-messages.ts chatWatchers,
// realtime/looking.ts onChat; plan docs/AGENTS/plan/20261209-2334-shared-chat-3c.md). Who has a shared chat open now,
// from the window report each app sends. alice shares a chat with bob; carol and erin never see it.
// Covered: a person with the chat open is listed to the others, never to themselves; someone who cannot see the chat
// is never listed (even with its id on their screen) and gets the 404 of a missing chat, never its presence; a chat of
// one person lists nobody; a window that moved on, closed or showed a confidential chat is gone; taking someone out of
// the chat takes them off the list at once. Looking.onChat itself: tests/unit/b-looking.test.ts.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }

let h: Harness
let chatId: string
let ownChat: string
const socks: Record<string, TestSocket> = {}
const WIN = (u: string) => `win-viewers-${u}`
type Sub = { subjectType: 'user' | 'group'; subjectId: string }
async function shareWith(id: string, subjects: Sub[]) {
  const put = (confirmKey?: string) => h.api('alice').call(API.putChatAudience, { params: { id }, body: { subjects, ...(confirmKey ? { confirmKey } : {}) } })
  let r = await put()
  if (r.status === 'confirm') r = await put(r.confirmKey)
  expect(r.status).toBe('saved')
}
/** the window tells what it shows; resolves once the server has it */
async function look(user: string, f: Record<string, unknown> | null) {
  socks[user]!.send({ type: 'looking', ...(f ?? { screen: null }) })
  for (let i = 0; i < 200; i++) {
    const top = h.rt().looking.window(user, WIN(user))?.items[0] as Record<string, unknown> | undefined
    if (f === null ? !top : !!top && Object.entries(f).every(([k, v]) => top[k] === v)) return
    await Bun.sleep(10)
  }
  throw new Error('the looking frame did not arrive')
}
const viewers = async (user: string, id = chatId) => (await h.api(user).call(API.chatWatchers, { params: { id } })).people.map((p) => p.id).sort()

beforeAll(async () => {
  h = await startHarness({ name: 'b-chat-viewers', askUserTimeoutMs: 30_000, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol', 'erin']) { socks[u] = await h.ws(u, { windowId: WIN(u) }); await socks[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  const started = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: 'kickoff\n' + fake({ say: 'kicked off' }), clientMessageId: cm(), attachmentIds: [] } })
  await socks.alice!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  await shareWith(chatId, [{ subjectType: 'user', subjectId: 'bob' }])
  ownChat = (await h.api('alice').call(API.createChat, { body: {} })).id
})
afterAll(async () => { for (const s of Object.values(socks)) s.close(); await h.close() })

describe('who has a shared chat open now', () => {
  test('the people with it on screen, each to the others, never to themselves', async () => {
    await look('alice', { screen: 'chat', chatId })
    await look('bob', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    expect(await viewers('bob')).toEqual(['alice'])
    // bob moves on: gone from alice's list
    await look('bob', { screen: 'files' })
    expect(await viewers('alice')).toEqual([])
    // back again, then a confidential chat on screen (the window tells nothing): gone
    await look('bob', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    await look('bob', null)
    expect(await viewers('alice')).toEqual([])
  })

  test('someone who cannot see the chat never gets its presence and is never listed', async () => {
    await look('alice', { screen: 'chat', chatId })
    await look('bob', { screen: 'chat', chatId })
    // carol and erin put its id on their own screens (a claim about their own window): never named to anyone
    await look('carol', { screen: 'chat', chatId })
    await look('erin', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    expect(await viewers('bob')).toEqual(['alice'])
    // and they get the 404 of a missing chat, never the list
    for (const u of ['carol', 'erin']) {
      const e = await errOf(h.api(u).call(API.chatWatchers, { params: { id: chatId } }))
      expect(e.status).toBe(404)
      expect(JSON.stringify(e.body)).not.toContain('alice')
      expect(JSON.stringify(e.body)).not.toContain('bob')
    }
  })

  test('a chat of one person lists nobody, also with someone else claiming it', async () => {
    await look('alice', { screen: 'chat', chatId: ownChat })
    await look('bob', { screen: 'chat', chatId: ownChat })
    expect(await viewers('alice', ownChat)).toEqual([])
    expect((await errOf(h.api('bob').call(API.chatWatchers, { params: { id: ownChat } }))).status).toBe(404)
  })

  test('taken out of the chat: off the list at once, and the list is closed to them', async () => {
    await look('alice', { screen: 'chat', chatId })
    await look('bob', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    await shareWith(chatId, [])
    // a chat of one person again: nobody listed, and bob (still on its address) gets the 404
    expect(await viewers('alice')).toEqual([])
    expect((await errOf(h.api('bob').call(API.chatWatchers, { params: { id: chatId } }))).status).toBe(404)
    await shareWith(chatId, [{ subjectType: 'user', subjectId: 'bob' }])
    expect(await viewers('alice')).toEqual(['bob'])
  })

  test('a closed window is gone', async () => {
    await look('bob', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    socks.bob!.close()
    for (let i = 0; i < 200 && (await viewers('alice')).length; i++) await Bun.sleep(20)
    expect(await viewers('alice')).toEqual([])
  })
})
