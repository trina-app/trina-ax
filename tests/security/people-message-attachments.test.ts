// Photos and files on a shared chat's people messages (docs/decisions/20261210-people-message-attachments.md;
// server/src/chat/people-messages.ts, chat/chat-files.ts). They are kept where the chat's messages to Trina keep theirs
// and opened by the same rule: whoever sees the chat now, nobody else. Here: someone outside the chat gets the one 404
// for the file, its thumbnail, the list and a send; another member's unsent upload cannot be attached or opened; a person
// taken out of the chat loses the files at once; the upload's size and type limits hold on the server, and so does the
// number of files a message may carry. Guests (a-lib harness): a guest may attach only where the upload rule lets them.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, CSRF_HEADER, MESSAGE_ATTACHMENTS_MAX, SMALL_UPLOAD_MAX, uuidv7, type ApiError } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { roomsOf } from '../../server/src/rooms/service'
import { CHAT_FILE_MAX } from '../../server/src/chat/chat-files'
import { addMember, harness as aHarness, withOwner, type Harness as AHarness } from '../unit/a-lib'
import { addGuest } from '../unit/guest-lib'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const errOf = async (p: Promise<unknown>) => { try { await p } catch (e) { return e as ApiError } throw new Error('expected an error') }
/** a 1×1 PNG */
const PNG = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0))
const CANARY = 'SEC-PEOPLE-FILE-5521'

let h: Harness
const ws: Record<string, TestSocket> = {}
let chatId: string
const db = () => h.ctx.db

async function upload(user: string, name: string, bytes: Uint8Array, type: string, chat = chatId) {
  const f = new FormData()
  f.set('chatId', chat)
  f.set('file', new File([new Uint8Array(bytes)], name, { type }))
  return h.req(user, '/api/uploads', { method: 'POST', body: f })
}
async function uploaded(user: string, name: string, bytes: Uint8Array, type: string) {
  const r = await upload(user, name, bytes, type)
  expect(r.status).toBe(201)
  return (await r.json()) as { id: string; source?: string; kind: string }
}
const send = (user: string, ids: string[], content = '') => {
  (roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
  return h.api(user).call(API.sendPeopleMessage, { params: { id: chatId }, body: { content, clientId: cm(), attachmentIds: ids } })
}
const status = async (user: string, p: string) => (await h.req(user, p)).status
const share = async (ids: string[]) => {
  const subjects = ids.map((id) => ({ subjectType: 'user' as const, subjectId: id }))
  let r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects } })
  if (r.status === 'confirm') r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, confirmKey: r.confirmKey } })
  expect(r.status).toBe('saved')
}

beforeAll(async () => {
  h = await startHarness({ name: 'sec-people-files', stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol', 'erin']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  chatId = (await h.api('alice').call(API.createChat, { body: {} })).id
  const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content: `start\n${fake({ say: 'started' })}`, clientMessageId: cm(), attachmentIds: [] } })
  await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
  await share(['bob', 'carol'])
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

describe('who opens a people message\'s files', () => {
  let photoId: string, memoId: string
  test('a photo alone and a file with words: kept with the chat, everyone in it opens them', async () => {
    const photo = await uploaded('bob', 'site.png', PNG, 'image/png')
    expect(photo.source).toBe('chat')
    // not sent yet: its sender's alone (alice, in the chat, gets the 404 of a missing file)
    expect(await status('alice', `/api/chats/${chatId}/files/${photo.id}`)).toBe(404)
    const m = await send('bob', [photo.id])
    expect(m.content).toBe('')
    expect(m.attachments?.map((a) => a.id)).toEqual([photo.id])
    photoId = photo.id
    const memo = await uploaded('bob', 'quote memo.txt', new TextEncoder().encode(`memo ${CANARY}`), 'text/plain')
    memoId = memo.id
    await send('bob', [memo.id], 'the memo')
    for (const u of ['alice', 'bob', 'carol']) {
      expect(await status(u, `/api/chats/${chatId}/files/${photoId}`)).toBe(200)
      expect(await status(u, `/api/chats/${chatId}/files/${memoId}`)).toBe(200)
      expect(await status(u, `/api/uploads/${photoId}/thumbnail`)).toBe(200)
    }
    const list = await h.api('carol').call(API.listPeopleMessages, { params: { id: chatId }, query: {} })
    expect(list.items.flatMap((x) => x.attachments ?? []).map((a) => a.name).sort()).toEqual(['quote memo.txt', 'site.png'])
  })

  test('someone outside the chat: the one 404 for the file, its thumbnail, the list and a send; no event names it', async () => {
    for (const p of [`/api/chats/${chatId}/files/${photoId}`, `/api/chats/${chatId}/files/${memoId}?download=1`, `/api/uploads/${photoId}/thumbnail`, `/api/uploads/${memoId}/thumbnail`, `/api/chats/${chatId}/people-messages`])
      expect(await status('erin', p)).toBe(404)
    expect((await errOf(send('erin', [photoId]))).status).toBe(404)
    // an upload of erin's into a chat she does not see: refused before anything is kept
    expect((await upload('erin', 'x.png', PNG, 'image/png')).status).toBe(404)
    expect(JSON.stringify(ws.erin!.frames)).not.toContain('quote memo.txt')
    expect(JSON.stringify(ws.erin!.frames)).not.toContain(photoId)
  })

  test('a member cannot attach someone else\'s file, sent or not (only the sender\'s own uploads of this chat)', async () => {
    const unsent = await uploaded('bob', 'draft.png', PNG, 'image/png')
    for (const id of [unsent.id, photoId]) {
      const e = await errOf(send('alice', [id]))
      expect(e.status).toBe(400)
    }
    expect(await status('alice', `/api/chats/${chatId}/files/${unsent.id}`)).toBe(404)
    // nothing was saved for those tries
    expect((db().query("SELECT COUNT(*) n FROM chat_people_messages WHERE chat_id = ? AND author_id = 'alice'").get(chatId) as { n: number }).n).toBe(0)
  })

  test('a person taken out of the chat loses its files at once', async () => {
    expect(await status('carol', `/api/chats/${chatId}/files/${memoId}`)).toBe(200)
    await share(['bob'])
    for (const p of [`/api/chats/${chatId}/files/${photoId}`, `/api/chats/${chatId}/files/${memoId}`, `/api/uploads/${photoId}/thumbnail`, `/api/chats/${chatId}/people-messages`])
      expect(await status('carol', p)).toBe(404)
    // the people still in it keep them
    expect(await status('alice', `/api/chats/${chatId}/files/${memoId}`)).toBe(200)
    expect(await status('bob', `/api/chats/${chatId}/files/${photoId}`)).toBe(200)
    await share(['bob', 'carol'])
  })

  test('a deleted message takes its files from everyone but their sender', async () => {
    const pic = await uploaded('bob', 'gone.png', PNG, 'image/png')
    const m = await send('bob', [pic.id])
    expect(await status('alice', `/api/chats/${chatId}/files/${pic.id}`)).toBe(200)
    await h.api('bob').call(API.deletePeopleMessage, { params: { id: chatId, messageId: m.id } })
    expect(await status('alice', `/api/chats/${chatId}/files/${pic.id}`)).toBe(404)
  })
})

describe('limits on the server', () => {
  test('size: a chunked upload over the chat file limit is refused before a byte is sent; a multipart over 50 MB too', async () => {
    const s = await h.req('bob', '/api/upload-sessions', { method: 'POST', headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' }, body: JSON.stringify({ target: { kind: 'attachment', chatId, name: 'big.mov' }, size: CHAT_FILE_MAX + 1, sha256: 'a'.repeat(64) }) })
    expect(s.status).toBe(413)
    expect(await s.text()).toContain('chat_file_too_large')
    const big = await upload('bob', 'big.bin', new Uint8Array(SMALL_UPLOAD_MAX + 1), 'application/octet-stream')
    expect(big.status).toBe(413)
  })

  test('type: a program, or markup named as a picture, is refused; nothing is kept', async () => {
    const before = (db().query('SELECT COUNT(*) n FROM chat_files WHERE chat_id = ?').get(chatId) as { n: number }).n
    expect((await upload('bob', 'setup.exe', new Uint8Array([0x4d, 0x5a, 0, 0]), 'application/octet-stream')).status).toBe(400)
    expect((await upload('bob', 'photo.png', new TextEncoder().encode('<html><script>alert(1)</script></html>'), 'image/png')).status).toBe(400)
    expect((db().query('SELECT COUNT(*) n FROM chat_files WHERE chat_id = ?').get(chatId) as { n: number }).n).toBe(before)
  })

  test('count: more files than a message may carry is a 400; an empty message (no words, no files) too', async () => {
    const ids = Array.from({ length: MESSAGE_ATTACHMENTS_MAX + 1 }, () => uuidv7())
    expect((await errOf(send('bob', ids))).status).toBe(400)
    expect((await errOf(send('bob', [], '   '))).status).toBe(400)
  })
})

describe('guests', () => {
  let a: AHarness
  afterAll(async () => { await a?.close() })
  test('a guest may attach only where the upload rule lets them (writing the project\'s folder), never another\'s file', async () => {
    a = await aHarness('sec-people-files-guest')
    const owner = await withOwner(a)
    const mia = await addMember(a, owner, { username: 'mia' })
    const project = await mia.client.call('POST', '/api/projects', { name: 'Quote', participants: [] })
    const g = await addGuest(a, mia.client, { username: 'gus', place: { kind: 'project', id: project.id } })
    const chat = await g.client.call('POST', '/api/chats', { projectId: project.id })
    expect(chat.shared).toBeTruthy()
    const multipart = (c: typeof g.client, ip: string, name: string) => {
      const f = new FormData()
      f.set('chatId', chat.id)
      f.set('file', new File([PNG], name, { type: 'image/png' }))
      return a.fetch('/api/uploads', { method: 'POST', body: f, ip, headers: { 'x-mycel-csrf': '1', ...(c.cookie ? { cookie: c.cookie } : {}), ...(c.token ? { authorization: `Bearer ${c.token}` } : {}) } })
    }
    const guestUpload = (name: string) => multipart(g.client, '10.0.0.9', name)
    // where they may upload (the project's folder is theirs to write): a photo on a people message, as a member's
    expect(chat.shared.canUpload).toBe(true)
    const ok = await guestUpload('site.png')
    expect(ok.status).toBe(201)
    const mine = (await ok.json()) as { id: string; source?: string }
    expect(mine.source).toBe('team')
    const sent = await g.client.try('POST', `/api/chats/${chat.id}/people-messages`, { content: '', clientId: 'cid-guest-f000', attachmentIds: [mine.id] })
    expect(sent.status).toBe(201)
    expect(sent.body.attachments.map((x: { id: string }) => x.id)).toEqual([mine.id])
    // the project's folder narrowed to read for them: the box offers no computer upload (Chat.shared.canUpload), the
    // server refuses one (403 shared_upload_read_only), by a chunked upload too
    a.ctx.db.transaction(() => writeFolderAccess(a.ctx.db, ensureFolderRow(a.ctx.db, project.folderPath).id, { rules: [{ subjectType: 'user', subjectId: mia.id, access: 'write' }, { subjectType: 'user', subjectId: g.id, access: 'read' }], limited: true }, mia.id))()
    expect((await g.client.call('GET', `/api/chats/${chat.id}`)).shared.canUpload).toBe(false)
    const refused = await guestUpload('later.png')
    expect(refused.status).toBe(403)
    expect(((await refused.json()) as { error: { params?: { reason?: string } } }).error.params?.reason).toBe('shared_upload_read_only')
    const s = await g.client.try('POST', '/api/upload-sessions', { target: { kind: 'attachment', chatId: chat.id, name: 'site.png' }, size: PNG.length, sha256: 'a'.repeat(64) })
    expect(s.status).toBe(403)
    // mia's upload in that chat (she may write the project's folder) is hers: the guest cannot put it on a message
    const up = await multipart(mia.client, '10.0.0.7', 'mia.png')
    expect(up.status).toBe(201)
    const miaFile = (await up.json()) as { id: string }
    const p = await g.client.try('POST', `/api/chats/${chat.id}/people-messages`, { content: '', clientId: 'cid-guest-f001', attachmentIds: [miaFile.id] })
    expect(p.status).toBe(400)
    expect(a.ctx.db.query('SELECT COUNT(*) n FROM chat_people_messages WHERE chat_id = ?').get(chat.id)).toEqual({ n: 1 })
    // their words still go
    expect((await g.client.try('POST', `/api/chats/${chat.id}/people-messages`, { content: 'which seal?', clientId: 'cid-guest-f002' })).status).toBe(201)
  })
})
