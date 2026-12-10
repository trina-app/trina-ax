// The work card's "지금 보고 있는 사람" (GET /api/chats/:id/viewers; server/src/chat/people-messages.ts chatWatchers,
// realtime/looking.ts onChat; plan docs/AGENTS/plan/20261209-2334-shared-chat-3c.md). Who has a shared chat open now,
// from the window report each app sends. alice shares a chat with bob; carol and erin never see it.
// Covered: a person with the chat open is listed to the others, never to themselves; someone who cannot see the chat
// is never listed (even with its id on their screen) and gets the 404 of a missing chat, never its presence; a chat of
// one person lists nobody; a window that moved on, closed or showed a confidential chat is gone; taking someone out of
// the chat takes them off the list at once; a window out of sight (another tab, minimized) is not "viewing"; a guest
// outside the chat is never listed; someone taken out of a project is off its shared chats' lists; with safe ops on
// (every chat confidential) nobody is listed; the list has a limit per person (429). Looking.onChat itself:
// tests/unit/b-looking.test.ts.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, type ApiError } from '@mycel/shared/api'
import { addTestPerson, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { WATCHERS_PER_MINUTE } from '../../server/src/routes/chats'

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
  // gina: a guest (a copy of erin's account row, guest = 1)
  const erin = h.ctx.db.query("SELECT * FROM users WHERE id = 'erin'").get() as Record<string, unknown>
  const gina: Record<string, unknown> = { ...erin, id: 'gina', username: 'gina', name: 'Gina Guest', guest: 1 }
  for (const k of Object.keys(gina)) if (/email/.test(k) && typeof gina[k] === 'string') gina[k] = 'gina@guest.test'
  const cols = Object.keys(gina)
  h.ctx.db.query(`INSERT INTO users (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...(cols.map((k) => gina[k]) as never[]))
  addTestPerson('gina', { id: 'gina', name: 'Gina Guest', role: 'member', locale: 'en' })
  for (const u of ['alice', 'bob', 'carol', 'erin', 'gina']) { socks[u] = await h.ws(u, { windowId: WIN(u) }); await socks[u]!.next('hello') }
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
    for (let i = 0; i < 200 && h.rt().looking.onChat(chatId).includes('bob'); i++) await Bun.sleep(20)
    expect(await viewers('alice')).toEqual([])
    socks.bob = await h.ws('bob', { windowId: WIN('bob') }); await socks.bob.next('hello')
  })

  test('a window out of sight (another tab in front, minimized) is not viewing', async () => {
    await look('bob', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    // the same place, out of sight now (the app's visibilitychange): the server keeps the place, not the "viewing"
    socks.bob!.send({ type: 'looking', screen: 'chat', chatId, hidden: true })
    for (let i = 0; i < 200 && h.rt().looking.onChat(chatId).includes('bob'); i++) await Bun.sleep(10)
    expect(await viewers('alice')).toEqual([])
    socks.bob!.send({ type: 'looking', screen: 'chat', chatId })
    for (let i = 0; i < 200 && !h.rt().looking.onChat(chatId).includes('bob'); i++) await Bun.sleep(10)
    expect(await viewers('alice')).toEqual(['bob'])
  })

  test('a guest outside the chat is never listed and never gets its presence', async () => {
    await look('bob', { screen: 'chat', chatId })
    await look('gina', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    const e = await errOf(h.api('gina').call(API.chatWatchers, { params: { id: chatId } }))
    expect(e.status).toBe(404)
    expect(JSON.stringify(e.body)).not.toContain('bob')
  })

  test('taken out of a project: off its shared chat\'s list at once, and the list is closed to them', async () => {
    const project = await h.api('alice').call(API.createProject, { body: { name: 'Viewers plan', participants: [{ subjectType: 'user', subjectId: 'bob' }], instructions: '' } })
    const projectChat = await h.api('alice').call(API.createChat, { body: { projectId: project.id } })
    expect(projectChat.shared).toBeTruthy()
    await look('alice', { screen: 'chat', chatId: projectChat.id })
    await look('bob', { screen: 'chat', chatId: projectChat.id })
    expect(await viewers('alice', projectChat.id)).toEqual(['bob'])
    expect(await viewers('bob', projectChat.id)).toEqual(['alice'])
    const access = await h.api('alice').call(API.getProjectAccess, { params: { id: project.id } })
    await h.api('alice').call(API.putProjectParticipants, { params: { id: project.id }, body: { participants: [], expectedHash: access.rulesHash } })
    // bob still has it on screen: never named again, and his own ask is the 404 of a missing chat
    expect(await viewers('alice', projectChat.id)).toEqual([])
    const e = await errOf(h.api('bob').call(API.chatWatchers, { params: { id: projectChat.id } }))
    expect(e.status).toBe(404)
    expect(JSON.stringify(e.body)).not.toContain('alice')
  })

  test('safe ops on (every chat confidential): a shared chat lists nobody', async () => {
    await look('alice', { screen: 'chat', chatId })
    await look('bob', { screen: 'chat', chatId })
    expect(await viewers('alice')).toEqual(['bob'])
    process.env.MYCEL_SAFE_OPS_1A = '1'
    try {
      // what the windows told before stays in memory: the server still says nothing
      expect(await viewers('alice')).toEqual([])
      expect(await viewers('bob')).toEqual([])
    } finally { delete process.env.MYCEL_SAFE_OPS_1A }
  })

  test('a limit per person: past it 429, also for chats one cannot see', async () => {
    // dana has not asked before in this file: her whole budget, half of it on alice's chat she is not in
    const mine = (await h.api('dana').call(API.createChat, { body: {} })).id
    for (let i = 0; i < WATCHERS_PER_MINUTE; i++) await h.api('dana').call(API.chatWatchers, { params: { id: i % 2 ? mine : chatId } }).catch((e: ApiError) => expect(e.status).toBe(404))
    expect((await errOf(h.api('dana').call(API.chatWatchers, { params: { id: mine } }))).status).toBe(429)
    expect((await errOf(h.api('dana').call(API.chatWatchers, { params: { id: chatId } }))).status).toBe(429)
    // another person's own budget
    expect(await viewers('alice')).toBeArray()
  })
})
