// A chat's files follow the chat's people (docs/decisions/20261213-chat-files-follow-membership.md; server/src/chat/
// chat-file-grant.ts). The owner's report 2026-12-13: a private chat wrote 전사본 and 회의록 in the owner's own folder,
// the chat was shared with a group, and only 회의록 opened for them (전사본 was replaced later by a hand-over from the
// work folder, so the old copy step did not count it as "made here"). Now every file "이 채팅의 파일" lists opens, read
// only, through the chat, for everyone it is shared with, and for nobody else; it stops when they are taken out.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, type PutChatAudienceResult } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { chatFileReader, chatTeamFiles } from '../../server/src/chat/chat-file-grant'
import { roomsOf } from '../../server/src/rooms/service'

setDefaultTimeout(60_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const write = (file_path: string, content: string) => ({ tool: 'write', args: { file_path, content } })

let h: Harness
const ws: Record<string, TestSocket> = {}
beforeAll(async () => {
  h = await startHarness({ name: 'chat-file-grant', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000 })
  for (const u of ['alice', 'bob', 'carol']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  let clock = Date.now()
  roomsOf(h.ctx).clock = () => (clock += 10_000)
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

type Sub = { subjectType: 'user' | 'group'; subjectId: string }
const bob: Sub = { subjectType: 'user', subjectId: 'bob' }
const share = async (chatId: string, subjects: Sub[]): Promise<PutChatAudienceResult> => {
  const p = await h.api('alice').call(API.previewChatAudience, { params: { id: chatId }, body: { subjects } })
  return h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, confirmKey: p.previewKey } })
}
async function ask(user: string, chatId: string, content: string) {
  const started = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm() } })
  const done = await ws[user]!.next('message.done', (f) => f.data.messageId === started.assistantMessage.id, 30_000)
  return { started, done: done.data.message }
}
const q = (o: Record<string, string>) => new URLSearchParams(o).toString()
const download = (user: string, p: string, chat?: string) => h.req(user, `/api/files/download?${q({ path: p, disposition: 'attachment', preview: 'true', ...(chat ? { chat } : {}) })}`)
const content = (user: string, p: string, chat?: string) => h.req(user, `/api/files/content?${q({ path: p, ...(chat ? { chat } : {}) })}`)

let n = 0
/** alice's private chat: an older file of hers (written in another chat) that this chat edits, and a new one it writes */
async function minutesChat() {
  const dir = `users/alice/calls-${++n}-${crypto.randomUUID().slice(0, 6)}`
  const before = await h.api('alice').call(API.createChat, { body: {} })
  await ask('alice', before.id, `old\n${fake(write(`${dir}/transcript.md`, 'old transcript'), { say: 'ok' })}`)
  const c = await h.api('alice').call(API.createChat, { body: {} })
  await ask('alice', c.id, `minutes\n${fake({ tool: 'read', args: { file_path: `${dir}/transcript.md` } }, write(`${dir}/transcript.md`, '전사본: new transcript'), write(`${dir}/minutes.md`, '회의록: decisions'), { say: 'saved 2 files' })}`)
  // a file of alice's in the same folder that this chat never touched
  fs.writeFileSync(path.join(h.team, ...dir.split('/'), 'private.md'), 'alice only')
  return { id: c.id, dir, other: before.id }
}

describe('every file of a shared chat opens for its people, read only', () => {
  test('the owner\'s case: the edited older file and the new one both open for bob through the chat; carol and bob outside it: no', async () => {
    const c = await minutesChat()
    for (const p of [`${c.dir}/transcript.md`, `${c.dir}/minutes.md`]) expect((await download('bob', p, c.id)).status).toBe(404)
    expect((await share(c.id, [bob])).status).toBe('saved')
    expect((await (await download('bob', `${c.dir}/transcript.md`, c.id)).text())).toBe('전사본: new transcript')
    expect((await (await download('bob', `${c.dir}/minutes.md`, c.id)).text())).toBe('회의록: decisions')
    // nothing copied: one file each in the chat's list
    expect([...chatTeamFiles(h.ctx.db, h.ctx.files.rules(), c.id, 'bob').keys()].sort()).toEqual([`${c.dir}/minutes.md`, `${c.dir}/transcript.md`])
    // without the chat, or someone not in it, or a file the chat never wrote: the same 404 as a missing file
    expect((await download('bob', `${c.dir}/minutes.md`)).status).toBe(404)
    expect((await download('carol', `${c.dir}/minutes.md`, c.id)).status).toBe(404)
    expect((await download('bob', `${c.dir}/private.md`, c.id)).status).toBe(404)
    expect((await download('bob', `${c.dir}/minutes.md`, c.other)).status).toBe(404)
    expect((await download('bob', `${c.dir}/missing.md`, c.id)).status).toBe(404)
    expect((await download('bob', c.dir, c.id)).status).toBe(404)
    // the content route: the text, read only for bob (alice's own access is not his)
    const r = await content('bob', `${c.dir}/minutes.md`, c.id)
    expect(r.status).toBe(200)
    const body = await r.json()
    expect(body).toMatchObject({ content: '회의록: decisions', access: 'read' })
    expect((await content('carol', `${c.dir}/minutes.md`, c.id)).status).toBe(404)
  })

  test('no write, no listing, no versions through the chat', async () => {
    const c = await minutesChat()
    await share(c.id, [bob])
    const save = await h.req('bob', '/api/files/content', { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ path: `${c.dir}/minutes.md`, content: 'bob was here', baseSha256: null }) })
    expect(save.status).toBeGreaterThanOrEqual(400)
    expect(fs.readFileSync(path.join(h.team, ...c.dir.split('/'), 'minutes.md'), 'utf8')).toBe('회의록: decisions')
    expect((await h.req('bob', `/api/files/tree?${q({ path: c.dir, chat: c.id })}`)).status).toBeGreaterThanOrEqual(400)
    expect((await h.req('bob', `/api/files/history?${q({ path: `${c.dir}/minutes.md`, chat: c.id })}`)).status).toBeGreaterThanOrEqual(400)
  })

  test('taken out of the chat: the access through it ends at once', async () => {
    const c = await minutesChat()
    await share(c.id, [bob])
    expect((await download('bob', `${c.dir}/minutes.md`, c.id)).status).toBe(200)
    await h.api('alice').call(API.putChatAudience, { params: { id: c.id }, body: { subjects: [] } })
    expect((await download('bob', `${c.dir}/minutes.md`, c.id)).status).toBe(404)
    expect(await chatFileReader(h.ctx, 'bob', c.id, `${c.dir}/minutes.md`)).toBeNull()
  })

  test('a file deleted and made again at the same path by another chat is not this chat\'s', async () => {
    const c = await minutesChat()
    await share(c.id, [bob])
    const p = `${c.dir}/minutes.md`
    await ask('alice', c.other, `${fake({ tool: 'delete_files', args: { paths: [p] } }, write(p, 'a new secret'), { say: 'ok' })}`)
    expect(fs.readFileSync(path.join(h.team, ...p.split('/')), 'utf8')).toBe('a new secret')
    expect((await download('bob', p, c.id)).status).toBe(404)
  })

  test('bob\'s AI in the chat reads the chat\'s file, and not another file of alice\'s', async () => {
    const c = await minutesChat()
    await share(c.id, [bob])
    const ok = await ask('bob', c.id, `${fake({ tool: 'read', args: { file_path: `${c.dir}/transcript.md` }, sayResult: true })}`)
    expect(ok.done.content).toContain('new transcript')
    const no = await ask('bob', c.id, `${fake({ tool: 'read', args: { file_path: `${c.dir}/private.md` }, sayResult: true })}`)
    expect(no.done.content).not.toContain('alice only')
  })

  test('the Share dialog\'s line: how many files the people open through the chat, for its creator only', async () => {
    const c = await minutesChat()
    const a = await h.api('alice').call(API.getChatAudience, { params: { id: c.id } })
    expect(a.chatFiles).toBe(2)
    await share(c.id, [bob])
    expect((await h.api('bob').call(API.getChatAudience, { params: { id: c.id } })).chatFiles).toBeUndefined()
  })
})
