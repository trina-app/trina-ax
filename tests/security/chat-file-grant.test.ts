// Every file route with `chat=` (docs/decisions/20261213-chat-files-follow-membership.md; server/src/chat/
// chat-file-grant.ts). Alice's chat P wrote a file in her own folder and is shared with bob and the group "leads"
// (erin, and alice herself). Carol sees alice's other chat Q only; gina is a guest; dana (the team's owner) is in neither. Bob and erin read
// P's file through P (download, content, HEIC preview) and nothing else: not another file of alice's, not a folder, not
// its versions, no write, no thumbnail, not through Q. Everyone else gets the 404 of a missing file. Erin loses it the
// moment the group is taken out of P.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, CSRF_HEADER } from '@mycel/shared/api'
import { addTestPerson, startHarness, type Harness, type TestSocket } from '../lib/b-harness'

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
