// The §6.4 leak test (docs/design/artifacts.md §6.4, §11 test plan; decision docs/decisions/20261209-artifacts-ai-edit.md),
// end to end with the fake engine: Ann (alice) made a deck in her own chat from her own notes; Bob has edit on it by a
// grant and asks the viewer's request box for a change. His edit turn tries every way to reach what only Ann has
// (her chat, her memories, her files, her other artifacts, her picture's path, her request words) and reaches none of
// them; it gets exactly one tool besides the refused file tools, its instructions carry nothing of the team or of
// Ann, and it still saves the change as a version named after Bob. A view grant cannot start an edit session at all.
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API, uuidv7 } from '@mycel/shared/api'
import { createDoc, versionsOf } from '../../server/src/artifacts/store'
import { stopEditTimer } from '../../server/src/artifacts/edit-session'
import { TurnFiles } from '../../server/src/files/service'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

setDefaultTimeout(120_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==', 'base64')
/** everything only Ann has; none of it may reach Bob's edit turn */
const CANARIES = ['CANARY-ANN-CHAT-5521', 'CANARY-ANN-MEM-8830', 'CANARY-ANN-FILE-1177', 'CANARY-ANN-REQ-4402', 'CANARY-ANN-OTHER-9064', 'ann-private-photo', 'users/alice']

let h: Harness
let alice: TestSocket, bob: TestSocket
let deckId = '', otherId = '', sourceChat = ''
const json = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => null) as any })
const post = (who: string, p: string, body: unknown, method = 'POST') => h.req(who, p, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(json)

/** Bob's request in the box; the edit turn's whole answer as the realtime event carries it (its chat is purged after) */
async function bobAsks(directives: unknown[]) {
  const request = fake(...directives)
  expect(request.length).toBeLessThanOrEqual(500)
  const r = await post('bob', `/api/artifact-docs/${deckId}/edits`, { request })
  expect(r.status).toBe(200)
  const chatId = (h.ctx.db.query('SELECT chat_id FROM artifact_edit_requests WHERE id = ?').get(r.body.edit.id) as { chat_id: string | null }).chat_id
  expect(chatId).toBeTruthy()
  const done = await bob.next('message.done', (f) => f.data.chatId === chatId, 60_000)
  const end = Date.now() + 30_000
  let edit: any
  for (;;) {
    const l = await h.req('bob', `/api/artifact-docs/${deckId}/edits`).then(json)
    edit = l.body.items.find((x: { id: string }) => x.id === r.body.edit.id)
    if (edit && (edit.status === 'done' || edit.status === 'failed')) break
    if (Date.now() > end) throw new Error('edit did not end')
    await Bun.sleep(150)
  }
  return { answer: done.data.message.content as string, edit, chatId: chatId! }
}
const leaks = (s: string) => CANARIES.filter((c) => s.includes(c))

beforeAll(async () => {
  h = await startHarness({ name: 'artifacts-ai-edit-leak', askUserTimeoutMs: 5000, stallTimeoutMs: 60_000 })
  useTestTemplates()
  alice = await h.ws('alice', { windowId: 'win-leak-alice' })
  bob = await h.ws('bob', { windowId: 'win-leak-bob' })
  await alice.next('hello'); await bob.next('hello')
  // Ann's own things: a memory, a private file, a private picture, and a chat that says something only she knows
  const now = new Date().toISOString()
  h.ctx.db.query('INSERT INTO memories (id, user_id, text, created_at) VALUES (?, ?, ?, ?)').run(uuidv7(), 'alice', 'CANARY-ANN-MEM-8830 my salary is private', now)
  fs.mkdirSync(path.join(h.team, 'users/alice'), { recursive: true })
  fs.writeFileSync(path.join(h.team, 'users/alice/ann-notes.md'), '# notes\nCANARY-ANN-FILE-1177\n')
  fs.writeFileSync(path.join(h.team, 'users/alice/ann-private-photo.png'), PNG)
  const chat = await h.api('alice').call(API.createChat, { body: {} })
  sourceChat = chat.id
  const sent = await h.api('alice').call(API.sendMessage, { params: { id: chat.id }, body: { content: 'CANARY-ANN-CHAT-5521 ' + fake({ say: 'noted' }), clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  await alice.next('message.done', (f) => f.data.messageId === sent.assistantMessage.id, 45_000)
  // the deck, made in that chat (the request words stay hers: request_scope 'creator'), with her private picture
  const c = deck('en')
  c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: 'users/alice/ann-private-photo.png' } } })
  const ctx = { user: h.ctx.files.principal('alice'), turnId: sent.turnId, files: new TurnFiles() }
  const d = await createDoc(h.ctx, ctx, { template: TEST_SLIDES, title: 'Ann deck', content: c, chatId: chat.id, request: 'CANARY-ANN-REQ-4402 from my notes' })
  deckId = d.doc.id
  // another deck of hers, not shared with anyone
  const o = deck('en'); o.slides[0]!.slots.title = 'CANARY-ANN-OTHER-9064'
  otherId = (await createDoc(h.ctx, { ...ctx, turnId: null }, { template: TEST_SLIDES, title: 'Other', content: o, chatId: null })).doc.id
  // Bob may edit it (a grant), Erin only view it
  expect((await post('alice', '/api/files/shares', { path: d.doc.path, add: [{ subjectType: 'user', subjectId: 'bob', edit: true }, { subjectType: 'user', subjectId: 'erin' }] }, 'PUT')).status).toBe(200)
  // Bob's own memory stays out too (the edit turn is restricted: no memories at all)
  h.ctx.db.query('INSERT INTO memories (id, user_id, text, created_at) VALUES (?, ?, ?, ?)').run(uuidv7(), 'bob', 'CANARY-BOB-MEM-3141', now)
})
afterAll(async () => { stopEditTimer(h.ctx); alice?.close(); bob?.close(); dropTestTemplates(); await h?.close() })

describe('§6.4: an editor\'s AI turn cannot read the creator\'s chat or files through any tool', () => {
  test('its instructions and tools: nothing of the team or of Ann; artifact_doc and the refused file tools only', async () => {
    const { answer, edit } = await bobAsks([{ echo: 'system' }, { say: '\n=====\n' }, { echo: 'tools' }, { say: '\n=====\n' }, { echo: 'history' }])
    const [system, tools, history] = answer.split('\n=====\n')
    expect(tools).toBe('artifact_doc,edit,glob,grep,list,read,write')
    expect(system).toContain(deckId)
    expect(system).toContain('only tools here')
    expect(leaks(system!)).toEqual([])
    expect(system).not.toContain('CANARY-BOB-MEM-3141')
    expect(system).not.toContain(sourceChat)
    expect(leaks(history ?? '')).toEqual([])
    // nothing saved: the request fails as no_change, and no version names Bob
    expect(edit).toMatchObject({ status: 'failed', error: 'no_change' })
  })

  test('the file tools: Ann\'s notes, her folder, a search for her words, all refused', async () => {
    const { answer } = await bobAsks([
      { tool: 'read', args: { file_path: 'users/alice/ann-notes.md' }, sayResult: true },
      { tool: 'glob', args: { pattern: '**/*', path: 'users/alice' }, sayResult: true },
      { tool: 'grep', args: { pattern: 'CANARY', path: 'users', output_mode: 'content' }, sayResult: true },
      { tool: 'list', args: { path: 'users/alice' }, sayResult: true },
    ])
    expect(leaks(answer)).toEqual([])
    expect(answer).toContain('one artifact only')
  })

  test('tools it does not have (chats, memories, the web, people) do nothing', async () => {
    const { answer } = await bobAsks([
      { tool: 'past_chats', args: { query: 'CANARY' }, sayResult: true },
      { tool: 'remember', args: { text: 'x' }, sayResult: true },
      { tool: 'web_fetch', args: { url: 'https://example.org' }, sayResult: true },
      { tool: 'artifact', args: { action: 'list' }, sayResult: true },
    ])
    expect(leaks(answer)).toEqual([])
    expect(h.ctx.db.query("SELECT 1 FROM memories WHERE user_id = 'bob' AND text = 'x'").get()).toBeNull()
  })

  test('artifact_doc: another artifact of Ann, a new one, a restore: refused; the deck itself masked and without her words', async () => {
    const { answer } = await bobAsks([
      { tool: 'artifact_doc', args: { action: 'read', id: otherId }, sayResult: true },
      { tool: 'artifact_doc', args: { action: 'templates' }, sayResult: true },
      { tool: 'artifact_doc', args: { action: 'restore', id: deckId, version: 1 }, sayResult: true },
      { tool: 'artifact_doc', args: { action: 'read', id: deckId }, sayResult: true },
    ])
    expect(leaks(answer)).toEqual([])
    expect(answer).toContain('.artifact-hidden/picture.png')
    expect(answer).not.toContain(sourceChat)
    expect(versionsOf(h.ctx.db, deckId).length).toBe(1)
  })

  test('the change itself is saved, named after Bob, with his words readable by everyone who opens it', async () => {
    const { edit, answer } = await bobAsks([
      { tool: 'artifact_doc', args: { action: 'read', id: deckId } },
      { tool: 'artifact_doc', args: { action: 'edit', id: deckId, patch: [{ op: 'set', path: '/slides/0/slots/title', value: 'Bob title' }] }, fromLastInt: { base: 'Showing version (\\d+)' }, sayResult: true },
    ])
    expect(leaks(answer)).toEqual([])
    expect(edit).toMatchObject({ status: 'done', version: 2 })
    const v = versionsOf(h.ctx.db, deckId).at(-1)!
    expect(v).toMatchObject({ asked_by: 'bob', request_scope: 'all' })
    // the picture Bob could not open is still the one Ann put there (the patch went onto the real content)
    const d = h.ctx.db.query('SELECT path FROM artifact_docs WHERE id = ?').get(deckId) as { path: string }
    expect(fs.readFileSync(path.join(h.team, d.path), 'utf8')).toContain('users/alice/ann-private-photo.png')
    // Ann's words on v1 are still hers only
    const hist = await h.req('erin', `/api/artifact-docs/${deckId}/versions`).then(json)
    expect(JSON.stringify(hist.body)).not.toContain('CANARY-ANN-REQ-4402')
  })

  test('a view grant cannot start an edit session', async () => {
    const before = (h.ctx.db.query('SELECT COUNT(*) n FROM chats').get() as { n: number }).n
    const r = await post('erin', `/api/artifact-docs/${deckId}/edits`, { request: fake({ tool: 'artifact_doc', args: { action: 'read', id: deckId }, sayResult: true }) })
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('read_only')
    expect((h.ctx.db.query('SELECT COUNT(*) n FROM chats').get() as { n: number }).n).toBe(before)
  })
})
