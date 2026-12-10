// Photos and files on a shared chat's people messages, the server half (docs/decisions/20261210-people-message-attachments.md;
// server/src/chat/people-messages.ts). With the fake engine through the real launcher: alice shares her chat with bob
// and carol. Covered: a photo alone and files with words, kept with the chat (source 'chat') and shown to each person
// in the list and the live event; the same clientId posts once (no second row, no copy left); the unsent-upload sweep
// keeps a file a people message carries; Trina reads the names and places in the people-words block, never the
// contents; a files-only message's push line ("Sent a photo") and its quote (files); the fork copies the files by
// reference and opens them through the chat that keeps them; a delete drops them.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { chatMessageLabel } from '../../server/src/chat/message-notices'
import { chatFilesOf, UNSENT_CHAT_FILE_MS } from '../../server/src/chat/chat-files'
import { roomsOf } from '../../server/src/rooms/service'
import { chatMarkdown, ownChats } from '../../server/src/system/export'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
/** a 1×1 PNG */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const SECRET = 'MEMO-BODY-NEVER-IN-PROMPT-8812'

let h: Harness
const ws: Record<string, TestSocket> = {}
let chatId: string
const db = () => h.ctx.db
const budget = () => (roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
async function ask(user: string, content: string, chat = chatId) {
  const started = await h.api(user).call(API.sendMessage, { params: { id: chat }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const done = await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  return done.data.message.content
}
async function upload(user: string, name: string, bytes: Uint8Array, type: string) {
  const f = new FormData()
  f.set('chatId', chatId)
  f.set('file', new File([new Uint8Array(bytes)], name, { type }))
  const r = await h.req(user, '/api/uploads', { method: 'POST', body: f })
  expect(r.status).toBe(201)
  return (await r.json()) as { id: string; source?: string }
}
const send = (user: string, ids: string[], content = '', clientId = cm()) => { budget(); return h.api(user).call(API.sendPeopleMessage, { params: { id: chatId }, body: { content, clientId, attachmentIds: ids } }) }

beforeAll(async () => {
  h = await startHarness({ name: 'b-people-message-attachments', stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  await ask('alice', 'kickoff\n' + fake({ say: 'kicked off' }))
  const subjects = [{ subjectType: 'user' as const, subjectId: 'bob' }, { subjectType: 'user' as const, subjectId: 'carol' }]
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, confirmKey: r.confirmKey } })
  expect(r.status).toBe('saved')
  // alice's own session of the shared chat (her next turn goes on from it, given what people wrote since)
  await ask('alice', 'again\n' + fake({ say: 'again' }))
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

describe('sending', () => {
  test('a photo alone: no words, its file kept with the chat, shown to everyone in the list and the live event', async () => {
    const photo = await upload('bob', 'site.png', PNG, 'image/png')
    expect(photo.source).toBe('chat')
    const m = await send('bob', [photo.id])
    expect(m).toMatchObject({ content: '', attachments: [{ id: photo.id, name: 'site.png', kind: 'image', source: 'chat' }] })
    const ev = await ws.carol!.next('chat.people', (f) => f.data.message.id === m.id)
    expect(ev.data.message.attachments?.map((a) => a.id)).toEqual([photo.id])
    const listed = (await h.api('alice').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })).items.find((x) => x.id === m.id)!
    expect(listed.attachments?.map((a) => a.name)).toEqual(['site.png'])
    // no Trina turn, and the chat file is sent now (everyone in the chat opens it)
    expect(chatFilesOf(h.ctx).sent({ id: photo.id, chat_id: chatId })).toBe(true)
  })

  test('the same clientId again posts once and keeps no second copy', async () => {
    const memo = await upload('bob', 'twice.txt', new TextEncoder().encode('twice'), 'text/plain')
    const clientId = cm()
    const a = await send('bob', [memo.id], 'twice', clientId)
    const b = await send('bob', [memo.id], 'twice', clientId)
    expect(b.id).toBe(a.id)
    expect((db().query("SELECT COUNT(*) n FROM chat_people_messages WHERE chat_id = ? AND content = 'twice'").get(chatId) as { n: number }).n).toBe(1)
  })

  test('the unsent-upload sweep keeps a file a people message carries, and takes one never sent', async () => {
    const kept = await upload('bob', 'kept.txt', new TextEncoder().encode('kept'), 'text/plain')
    await send('bob', [kept.id], 'kept file')
    const loose = await upload('bob', 'loose.txt', new TextEncoder().encode('loose'), 'text/plain')
    chatFilesOf(h.ctx).sweep(Date.now() + UNSENT_CHAT_FILE_MS + 60_000)
    expect(chatFilesOf(h.ctx).has(kept.id)).toBe(true)
    expect(chatFilesOf(h.ctx).has(loose.id)).toBe(false)
  })
})

describe('what Trina reads', () => {
  test('the names and places of people\'s files in the people-words block, never their contents', async () => {
    const memo = await upload('carol', 'quote memo.txt', new TextEncoder().encode(SECRET), 'text/plain')
    await send('carol', [memo.id], 'here is the memo')
    const text = await ask('alice', 'what did they share?\n' + fake({ echo: 'message' }))
    const block = text.match(/<since_your_last_answer>([\s\S]*?)<\/since_your_last_answer>/)
    expect(block).not.toBeNull()
    expect(block![1]).toContain('here is the memo')
    expect(block![1]).toContain('a file sent in this chat: "quote memo.txt"')
    expect(block![1]).toContain(`file_id=${memo.id}`)
    expect(block![1]).toContain('site.png')
    expect(text).not.toContain(SECRET)
  })
})

describe('notices and quotes', () => {
  test('a photo alone says "Sent a photo" on the push line and in a quote of it', async () => {
    const photo = await upload('bob', 'alone.png', PNG, 'image/png')
    const m = await send('bob', [photo.id])
    const n = db().query('SELECT id FROM chat_people_notices WHERE user_id = ? AND source_id = ?').get('alice', m.id) as { id: string }
    expect(chatMessageLabel(h.ctx, n.id, 'en', true)?.body).toBe('Sent a photo')
    expect(chatMessageLabel(h.ctx, n.id, 'ko', true)?.body).toBe('사진을 보냈어요')
    // the preview off: no words at all
    expect(chatMessageLabel(h.ctx, n.id, 'en', false)?.body).toBeNull()
    budget()
    const reply = await h.api('carol').call(API.sendPeopleMessage, { params: { id: chatId }, body: { content: 'nice', clientId: cm(), replyTo: { kind: 'people', id: m.id } } })
    expect(reply.replyTo).toMatchObject({ kind: 'people', id: m.id, text: '', files: { n: 1, photos: true } })
    // two files, one not a picture: "Sent 2 files"
    const f1 = await upload('bob', 'a.txt', new TextEncoder().encode('a'), 'text/plain')
    const f2 = await upload('bob', 'b.png', PNG, 'image/png')
    const two = await send('bob', [f1.id, f2.id])
    const n2 = db().query('SELECT id FROM chat_people_notices WHERE user_id = ? AND source_id = ?').get('alice', two.id) as { id: string }
    expect(chatMessageLabel(h.ctx, n2.id, 'en', true)?.body).toBe('Sent 2 files')
  })
})

describe('fork and delete', () => {
  test('새 채팅으로 copies the files by reference: the fork shows and opens them through the chat that keeps them', async () => {
    const memo = await upload('bob', 'fork memo.txt', new TextEncoder().encode('fork memo body'), 'text/plain')
    await send('bob', [memo.id], 'fork files')
    await ask('alice', 'fork point\n' + fake({ say: 'fork answer' }))
    const fork = await h.api('alice').call(API.forkChat, { params: { id: chatId }, body: {} })
    const item = (await h.api('alice').call(API.listPeopleMessages, { params: { id: fork.id }, query: {} })).items.find((x) => x.content === 'fork files')!
    expect(item.attachments?.[0]).toMatchObject({ id: memo.id, name: 'fork memo.txt', source: 'chat', fromChat: chatId })
    const r = await h.req('alice', `/api/chats/${fork.id}/files/${memo.id}`)
    expect(r.status).toBe(200)
    expect(await r.text()).toBe('fork memo body')
  })

  test('a deleted message drops its files (the stub carries none)', async () => {
    const photo = await upload('bob', 'drop.png', PNG, 'image/png')
    const m = await send('bob', [photo.id], 'with a photo')
    const del = await h.api('bob').call(API.deletePeopleMessage, { params: { id: chatId, messageId: m.id } })
    expect(del.attachments).toBeUndefined()
    expect((db().query('SELECT attachments FROM chat_people_messages WHERE id = ?').get(m.id) as { attachments: string }).attachments).toBe('[]')
    expect(chatFilesOf(h.ctx).sent({ id: photo.id, chat_id: chatId })).toBe(false)
  })
})

describe('export', () => {
  test('the person\'s own export lists a people message\'s files kept with the chat by name', async () => {
    const memo = await upload('bob', 'export memo.txt', new TextEncoder().encode('x'), 'text/plain')
    await send('bob', [memo.id])
    const mine = [...ownChats(db(), { ownerId: 'alice', locale: 'en', sharedVisible: () => true })].find((c) => c.chat.id === chatId)!
    const md = chatMarkdown(mine.chat, mine.msgs, 'en', mine.withheld)
    expect(md).toContain('Attached: export memo.txt')
  })
})
