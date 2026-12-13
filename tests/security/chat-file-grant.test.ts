// Every file route with `chat=` (docs/decisions/20261213-chat-files-follow-membership.md; server/src/chat/
// chat-file-grant.ts). Alice's chat P wrote a file in her own folder and is shared with bob and the group "leads"
// (erin, and alice herself). Carol sees alice's other chat Q only; gina is a guest; dana (the team's owner) is in neither. Bob and erin read
// P's file through P (download, content, HEIC preview) and nothing else: not another file of alice's, not a folder, not
// its versions, no write, no thumbnail, not through Q. Everyone else gets the 404 of a missing file. Erin loses it the
// moment the group is taken out of P.
// The bytes are bound (security review of #1451): only bytes this chat wrote, in an answer the reader sees, since the
// last delete, open. An edit on the Files screen, a delete then an upload at the same path, a restore of an older
// version, a restore from the trash, a write in an answer hidden from the reader: 404. A writer taken out of the chat
// takes their files with them.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, CSRF_HEADER } from '@mycel/shared/api'
import { addTestPerson, startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { setAnswerReads } from '../../server/src/chat/shared-answers'
import * as place from '../../server/src/team-files/place'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const CANARY = 'SEC-CHAT-FILE-GRANT-CANARY-8812'
const OTHER = 'SEC-CHAT-FILE-GRANT-OTHER-3310'
type Sub = { subjectType: 'user' | 'group'; subjectId: string }
const user = (id: string): Sub => ({ subjectType: 'user', subjectId: id })
const leads: Sub = { subjectType: 'group', subjectId: 'sec-leads' }

let h: Harness
const ws: Record<string, TestSocket> = {}
let P: string, Q: string, dir: string, file: string, other: string
const share = async (chatId: string, subjects: Sub[]) => {
  const p = await h.api('alice').call(API.previewChatAudience, { params: { id: chatId }, body: { subjects } })
  const r = await h.api('alice').call(API.putChatAudience, { params: { id: chatId }, body: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })
  expect(r.status).toBe('saved')
}
beforeAll(async () => {
  h = await startHarness({ name: 'sec-chat-file-grant', askUserTimeoutMs: 2500, stallTimeoutMs: 60_000 })
  const erin = h.ctx.db.query("SELECT * FROM users WHERE id = 'erin'").get() as Record<string, unknown>
  const gina: Record<string, unknown> = { ...erin, id: 'gina', username: 'gina', name: 'Gina Guest', guest: 1 }
  for (const k of Object.keys(gina)) if (/email/.test(k) && typeof gina[k] === 'string') gina[k] = 'gina@guest.test'
  const cols = Object.keys(gina)
  h.ctx.db.query(`INSERT INTO users (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...(cols.map((k) => gina[k]) as never[]))
  addTestPerson('gina', { id: 'gina', name: 'Gina Guest', role: 'member', locale: 'en' })
  h.ctx.db.exec("INSERT INTO groups (id, name) VALUES ('sec-leads', 'leads'); INSERT INTO group_members (group_id, user_id) VALUES ('sec-leads', 'erin'), ('sec-leads', 'alice')")
  ws.alice = await h.ws('alice'); await ws.alice.next('hello')
  const ask = async (chatId: string, content: string) => {
    const r = await h.api('alice').call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm() } })
    await ws.alice!.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 30_000)
  }
  P = (await h.api('alice').call(API.createChat, { body: {} })).id
  dir = `users/alice/sec-grant-${crypto.randomUUID().slice(0, 6)}`
  file = `${dir}/minutes.md`
  other = `${dir}/other.md`
  await ask(P, `make it\n${fake({ tool: 'write', args: { file_path: file, content: CANARY } }, { say: 'made' })}`)
  fs.writeFileSync(path.join(h.team, ...other.split('/')), OTHER)
  await share(P, [user('bob'), leads])
  Q = (await h.api('alice').call(API.createChat, { body: {} })).id
  await ask(Q, `hello\n${fake({ say: 'hi' })}`)
  await share(Q, [user('carol')])
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

const qs = (o: Record<string, string>) => new URLSearchParams(o).toString()
async function hit(who: string, p: string, init?: RequestInit) {
  const r = await h.req(who, p, init as Parameters<Harness['req']>[2])
  return { status: r.status, text: await r.text() }
}
const reads = (p: string, chat: string) => [
  `/api/files/download?${qs({ path: p, disposition: 'attachment', chat })}`,
  `/api/files/download?${qs({ path: p, disposition: 'inline', preview: 'true', chat })}`,
  `/api/files/content?${qs({ path: p, chat })}`,
]
const OUTSIDE = ['carol', 'gina', 'dana'] as const

describe('reading a chat\'s file through the chat', () => {
  test('bob (by name) and erin (through the group) read it; the content route says read only', async () => {
    for (const who of ['bob', 'erin']) {
      for (const url of reads(file, P)) {
        const r = await hit(who, url)
        expect(`${who} ${url} ${r.status}`).toBe(`${who} ${url} 200`)
        expect(r.text).toContain(CANARY)
      }
      expect(JSON.parse((await hit(who, `/api/files/content?${qs({ path: file, chat: P })}`)).text).access).toBe('read')
    }
  })

  test('nobody outside the chat: the guest, a member of another chat, the team\'s owner; nor through Q, nor without chat', async () => {
    for (const who of OUTSIDE) for (const url of reads(file, P)) {
      const r = await hit(who, url)
      expect(`${who} ${r.status}`).toBe(`${who} 404`)
      expect(r.text).not.toContain(CANARY)
    }
    for (const url of reads(file, Q)) expect((await hit('carol', url)).status).toBe(404)
    expect((await hit('bob', `/api/files/download?${qs({ path: file })}`)).status).toBe(404)
    // a chat id that is not one: the request is refused before any lookup
    expect((await hit('bob', `/api/files/download?${qs({ path: file, chat: 'not-a-chat' })}`)).status).toBe(400)
  })

  test('nothing beside the file: another file in the same folder, the folder, other spellings, versions, thumbnails, the HEIC and HWP previews of other paths, a write', async () => {
    for (const url of reads(other, P)) {
      const r = await hit('bob', url)
      expect(r.status).toBe(404)
      expect(r.text).not.toContain(OTHER)
    }
    for (const p of [dir, `${dir}/../sec-grant/minutes.md`, `${dir}//minutes.md`, `users/alice`, `${dir}/minutes.md/`]) {
      const r = await hit('bob', `/api/files/download?${qs({ path: p, chat: P })}`)
      expect(r.text).not.toContain(OTHER)
      if (p !== `${dir}/minutes.md/` && p !== `${dir}//minutes.md`) expect(`${p} ${r.status}`).not.toBe(`${p} 200`)
    }
    expect((await hit('bob', `/api/files/history?${qs({ path: file, chat: P })}`)).status).toBeGreaterThanOrEqual(400)
    expect((await hit('bob', `/api/files/tree?${qs({ path: dir, chat: P })}`)).status).toBeGreaterThanOrEqual(400)
    expect((await hit('bob', `/api/files/thumb?${qs({ path: file, chat: P })}`)).status).toBeGreaterThanOrEqual(400)
    expect((await hit('bob', `/api/files/preview?${qs({ path: other, chat: P })}`)).status).toBe(404)
    const save = await hit('bob', '/api/files/content', { method: 'PUT', headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' }, body: JSON.stringify({ path: file, content: 'bob', baseSha256: null }) })
    expect(save.status).toBeGreaterThanOrEqual(400)
    expect(fs.readFileSync(path.join(h.team, ...file.split('/')), 'utf8')).toBe(CANARY)
  })

  test('the group taken out: erin loses it at once, bob keeps it', async () => {
    await share(P, [user('bob')])
    for (const url of reads(file, P)) expect((await hit('erin', url)).status).toBe(404)
    expect((await hit('bob', reads(file, P)[0]!)).status).toBe(200)
  })
})

describe('the bytes are the chat\'s own (security review of #1451)', () => {
  let R: string, rdir: string
  const f = (n: string) => `${rdir}/${n}`
  const askAs = async (who: string, chatId: string, content: string) => {
    const r = await h.api(who).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm() } })
    const done = await ws[who]!.next('message.done', (x) => x.data.messageId === r.assistantMessage.id, 30_000)
    return { id: r.assistantMessage.id as string, done: done.data.message }
  }
  const W = (file_path: string, content: string) => ({ tool: 'write', args: { file_path, content } })
  const read = (who: string, p: string) => hit(who, `/api/files/download?${qs({ path: p, disposition: 'attachment', chat: R })}`)
  let hidden: string
  beforeAll(async () => {
    ws.bob = await h.ws('bob'); await ws.bob.next('hello')
    rdir = `users/alice/sec-bytes-${crypto.randomUUID().slice(0, 6)}`
    // an older file of alice's, written in another chat, that R then edits (the version restore case)
    const other = (await h.api('alice').call(API.createChat, { body: {} })).id
    await askAs('alice', other, `old\n${fake(W(f('restore.md'), 'PRE-CHAT PRIVATE'), { say: 'ok' })}`)
    R = (await h.api('alice').call(API.createChat, { body: {} })).id
    await askAs('alice', R, `files\n${fake({ tool: 'read', args: { file_path: f('restore.md') } }, W(f('restore.md'), 'chat version'), W(f('edited.md'), 'chat edited'), W(f('reupload.md'), 'chat reupload'), W(f('trash.md'), 'chat trash'), W(f('hidden.md'), 'k visible'), W(f('size.md'), 'chat size'), W(f('swap.md'), 'chat swap!'), { say: 'ok' })}`)
    // a later answer writes over hidden.md; it is hidden from erin below
    hidden = (await askAs('alice', R, `again\n${fake({ tool: 'read', args: { file_path: f('hidden.md') } }, W(f('hidden.md'), 'H SECRET'), { say: 'ok' })}`)).id
    await share(R, [user('bob'), leads])
    setAnswerReads(h.ctx.db, R, hidden, [{ c: ['alice', 'bob'], s: [], x: 1 }])
  })

  test('as written: bob and erin read', async () => {
    for (const who of ['bob', 'erin']) expect((await read(who, f('edited.md'))).text).toBe('chat edited')
  })

  test('PoC A: alice edits it on the Files screen; her private edit never reaches them', async () => {
    const cur = await (await h.req('alice', `/api/files/content?${qs({ path: f('edited.md') })}`)).json()
    const put = await hit('alice', '/api/files/content', { method: 'PUT', headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' }, body: JSON.stringify({ path: f('edited.md'), content: 'ALICE PRIVATE EDIT', baseSha256: cur.sha256 }) })
    expect(put.status).toBe(200)
    for (const who of ['bob', 'erin']) {
      const r = await read(who, f('edited.md'))
      expect(r.status).toBe(404)
      expect(r.text).not.toContain('ALICE PRIVATE EDIT')
    }
  })

  test('PoC B: alice deletes it and uploads an unrelated file at the same path: 404', async () => {
    expect((await hit('alice', `/api/files?${qs({ path: f('reupload.md') })}`, { method: 'DELETE', headers: { [CSRF_HEADER]: '1' } })).status).toBe(200)
    const form = new FormData()
    form.set('folder', rdir)
    form.set('name', 'reupload.md')
    form.set('file', new File(['UNRELATED UPLOAD'], 'reupload.md', { type: 'text/markdown' }))
    const up = await h.req('alice', '/api/files/upload', { method: 'POST', headers: { [CSRF_HEADER]: '1' }, body: form })
    expect(up.status).toBe(201)
    expect(fs.readFileSync(path.join(h.team, ...f('reupload.md').split('/')), 'utf8')).toBe('UNRELATED UPLOAD')
    const r = await read('bob', f('reupload.md'))
    expect(r.status).toBe(404)
    expect(r.text).not.toContain('UNRELATED')
  })

  const editAs = async (p: string, content: string) => {
    const cur = await (await h.req('alice', `/api/files/content?${qs({ path: p })}`)).json()
    expect((await hit('alice', '/api/files/content', { method: 'PUT', headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' }, body: JSON.stringify({ path: p, content, baseSha256: cur.sha256 }) })).status).toBe(200)
  }

  test('a size no write of the chat had: refused before anything is hashed (re-review of #1451)', async () => {
    await editAs(f('size.md'), 'a much longer private text than the chat wrote')
    const spy = spyOn(place, 'hashOpen')
    try {
      for (const url of [`/api/files/download?${qs({ path: f('size.md'), chat: R })}`, `/api/files/content?${qs({ path: f('size.md'), chat: R })}`]) expect((await hit('bob', url)).status).toBe(404)
      expect(spy).toHaveBeenCalledTimes(0)
    } finally { spy.mockRestore() }
  })

  test('/content: bytes read that are not the bytes the grant hashed (a swap after the check): 404', async () => {
    const chatSha = new Bun.CryptoHasher('sha256').update('chat swap!').digest('hex')
    expect((await read('bob', f('swap.md'))).text).toBe('chat swap!')
    // the same size, other bytes: the grant's hash is made to see the chat's bytes once (the swap lands after it)
    await editAs(f('swap.md'), 'SWAPPED!!!')
    const spy = spyOn(place, 'hashOpen').mockImplementationOnce(async () => chatSha)
    try {
      const r = await hit('bob', `/api/files/content?${qs({ path: f('swap.md'), chat: R })}`)
      expect(r.status).toBe(404)
      expect(r.text).not.toContain('SWAPPED')
      expect(spy).toHaveBeenCalled()
    } finally { spy.mockRestore() }
  })

  test('a restore of the version from before the chat: 404', async () => {
    expect((await read('bob', f('restore.md'))).text).toBe('chat version')
    const hist = await (await h.req('alice', `/api/files/history?${qs({ path: f('restore.md') })}`)).json() as { items: { id: string; sha256: string }[] }
    const pre = hist.items.find((v) => v.sha256 === new Bun.CryptoHasher('sha256').update('PRE-CHAT PRIVATE').digest('hex'))!
    expect(pre).toBeTruthy()
    const r = await hit('alice', '/api/files/restore', { method: 'POST', headers: { 'content-type': 'application/json', [CSRF_HEADER]: '1' }, body: JSON.stringify({ path: f('restore.md'), versionId: pre.id, confirm: true }) })
    expect(r.status).toBe(200)
    const b = await read('bob', f('restore.md'))
    expect(b.status).toBe(404)
    expect(b.text).not.toContain('PRE-CHAT')
  })

  test('a restore from the trash: a delete ended the chat\'s hold on the path', async () => {
    const del = await (await h.req('alice', `/api/files?${qs({ path: f('trash.md') })}`, { method: 'DELETE', headers: { [CSRF_HEADER]: '1' } })).json() as { trashId: string }
    expect((await hit('alice', `/api/files/trash/${del.trashId}/restore?confirm=1`, { method: 'POST', headers: { [CSRF_HEADER]: '1' } })).status).toBe(200)
    expect(fs.existsSync(path.join(h.team, ...f('trash.md').split('/')))).toBe(true)
    expect((await read('bob', f('trash.md'))).status).toBe(404)
  })

  test('bytes written by an answer hidden from erin: not hers to read (bob, who sees it, does)', async () => {
    expect((await read('bob', f('hidden.md'))).text).toBe('H SECRET')
    const r = await read('erin', f('hidden.md'))
    expect(r.status).toBe(404)
    expect(r.text).not.toContain('H SECRET')
  })

  test('a writer taken out of the chat takes their file with them', async () => {
    const mine = `users/bob/sec-bob-${crypto.randomUUID().slice(0, 6)}.md`
    // a save into his own folder in a shared chat asks him first (the save card): he says yes
    const started = await h.api('bob').call(API.sendMessage, { params: { id: R }, body: { content: `note\n${fake(W(mine, 'BOB NOTE'), { say: 'ok' })}`, clientMessageId: cm() } })
    const card = (await ws.bob!.next('turn.request', (x) => x.data.turnId === started.turnId, 15_000)).data.request as unknown as { requestId: string; options: { value: string }[] }
    await h.api('bob').call(API.answerTurn, { params: { id: started.turnId }, body: { kind: 'ask_user', requestId: card.requestId, answer: card.options[0]!.value } })
    await ws.bob!.next('message.done', (x) => x.data.messageId === started.assistantMessage.id, 30_000)
    expect(fs.readFileSync(path.join(h.team, ...mine.split('/')), 'utf8')).toBe('BOB NOTE')
    expect((await read('erin', mine)).text).toBe('BOB NOTE')
    await share(R, [leads])
    expect((await read('erin', mine)).status).toBe(404)
  })
})
