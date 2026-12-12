// Artifacts inside a folder a person shared (/f/<id>; server/src/artifacts/store.ts grantOf folderShareOpens,
// server/src/files/folder-shares.ts; decision docs/decisions/20261211-artifacts-followups.md, review of #1323 L5).
// What must hold:
//  1. Someone on the folder share opens an artifact in it through the viewer only, read only: never its folder path,
//     never restore or an AI edit, never its raw JSON (409 artifact_use_viewer).
//  2. Pictures the reader cannot open themselves never reach them through the viewer: not their path, not their bytes.
//  3. A folder share never carries edit; only an edit grant on the artifact's own file does.
//  4. Everyone else (not on the share, a guest, an admin, after the share stops) gets the answer of a missing artifact.
//  5. A confidential artifact (made in a confidential chat) never reaches a folder share's reader: not listed, its
//     entry, download, viewer routes and export all answer as missing, and no byte of it leaks; also after it is
//     renamed on disk outside the Files service (the AI's shell, Finder, a sync: the same inode under another name).
// Fixture: olga = owner, adam = admin; alice shares her folder Box; bob is on the share, carl is not; gina is a guest.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { createDoc } from '../../server/src/artifacts/store'
import { sharedFolderChild } from '../../server/src/files/shared-folder-reads'
import { resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { HIDDEN_PICTURE } from '../../server/src/artifacts/validate'
import { TurnFiles } from '../../server/src/files/service'
import { folderSharesOf } from '../../server/src/files/folder-shares'
import { roomsOf } from '../../server/src/rooms/service'
import { deck, TEST_SLIDES } from '../lib/artifact-test-template'
import { withTemplates } from './lib/artifact-docs-cases'
import { addMember, harness, withOwner, type Client, type Harness } from '../unit/a-lib'

const OPEN = 'FOLDER-ARTIFACT-CANARY-4471'
const SECRET = 'CONFIDENTIAL-ARTIFACT-CANARY-9902'
const PHOTO = 'private-photo-canary.png'

let h: Harness
let admin: Client, alice: Client, bob: Client, carl: Client, gina: Client
let ids: Record<'alice' | 'bob' | 'carl' | 'gina', string>
let linkId = '', openId = '', openName = '', secretId = '', secretName = '', box = ''
const user = (id: string, edit?: boolean) => ({ subjectType: 'user' as const, subjectId: id, ...(edit !== undefined ? { edit } : {}) })
const budget = () => (roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
const bucket = () => (folderSharesOf(h.ctx) as unknown as { opens: Map<string, unknown> }).opens.clear()
const share = (c: Client, p: string, body: Record<string, unknown>) => { budget(); return c.try('PUT', '/api/files/shares', { path: p, add: [], remove: [], ...body }) }
const reason = (r: { body: any }) => r.body?.error?.params?.reason
/** every viewer route of an artifact */
const VIEWER = (id: string) => [`/api/artifact-docs/${id}`, `/api/artifact-docs/${id}/versions`, `/api/artifact-docs/${id}/pages`, `/api/artifact-docs/${id}/edits`, `/api/artifact-docs/${id}/export/pdf`, `/api/artifact-docs/${id}/export/pptx`]

beforeAll(async () => {
  h = await harness('sec-artifact-folder-shares')
  const owner = await withOwner(h)
  admin = (await addMember(h, owner, { username: 'adam', role: 'admin' })).client
  const al = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const c = await addMember(h, owner, { username: 'carl' })
  const g = await addMember(h, owner, { username: 'gina' })
  h.ctx.db.query('UPDATE users SET guest = 1 WHERE id = ?').run(g.id)
  alice = al.client; bob = b.client; carl = c.client; gina = g.client
  ids = { alice: al.id, bob: b.id, carl: c.id, gina: g.id }
  const root = h.ctx.files.fx.root
  box = `users/${ids.alice}/Box`
  fs.mkdirSync(path.join(root, box), { recursive: true })
  fs.writeFileSync(path.join(root, box, 'readme.txt'), 'plain')
  // a picture of alice's outside the shared folder
  fs.writeFileSync(path.join(root, 'users', ids.alice, PHOTO), Buffer.from('89504e470d0a1a0a', 'hex'))
  await withTemplates(async () => {
    const ctx = { user: h.ctx.files.principal(ids.alice), turnId: null, files: new TurnFiles() }
    const content = deck('en')
    content.slides[0]!.slots.title = OPEN
    content.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: `users/${ids.alice}/${PHOTO}` } } })
    const d = await createDoc(h.ctx, ctx, { template: TEST_SLIDES, title: `deck ${OPEN}`, content, chatId: null, place: box })
    openId = d.doc.id; openName = path.basename(d.doc.path)
    const sc = deck('en')
    sc.slides[0]!.slots.title = SECRET
    const s = await createDoc(h.ctx, ctx, { template: TEST_SLIDES, title: `secret ${SECRET}`, content: sc, chatId: null, place: box, confidential: true })
    secretId = s.doc.id; secretName = path.basename(s.doc.path)
  })
  const r = await share(alice, box, { add: [user(ids.bob)] })
  expect(r.status).toBe(200)
  linkId = r.body.link.id
}, 120_000)
afterAll(() => h.close())
beforeEach(() => { bucket(); resetArtifactDocRestores() })

describe('1–2. a reader on the folder share: the viewer only, read only, pictures masked', () => {
  test('the listing and the entry name the viewer; the raw JSON is refused', async () => {
    const l = await bob.try('GET', `/api/files/shared/${linkId}/list?sub=`)
    expect(l.status).toBe(200)
    expect(l.body.items.find((x: { name: string }) => x.name === openName)?.artifact).toBe(openId)
    const e = await bob.try('GET', `/api/files/shared/${linkId}/entry?sub=${encodeURIComponent(openName)}`)
    expect(e.body.artifact).toBe(openId)
    const dl = await bob.raw('GET', `/api/files/shared/${linkId}/download?sub=${encodeURIComponent(openName)}`)
    expect(dl.status).toBe(409)
    const text = await dl.text()
    expect(JSON.parse(text).error.params.reason).toBe('artifact_use_viewer')
    expect(text).not.toContain(OPEN)
    expect(text).not.toContain(PHOTO)
  })

  test('the viewer opens it read only, with no folder path and no picture path', async () => {
    await withTemplates(async () => {
      const m = await bob.try('GET', `/api/artifact-docs/${openId}`)
      expect(m.status).toBe(200)
      expect(m.body).toMatchObject({ via: 'grant', path: null, canEdit: false, canShare: false, sourceChatId: null })
      const p = await bob.try('GET', `/api/artifact-docs/${openId}/pages`)
      expect(p.status).toBe(200)
      const s = JSON.stringify(p.body)
      expect(s).toContain(OPEN)
      expect(s).not.toContain(PHOTO)
      expect(s).not.toContain(`users/${ids.alice}`)
      expect(JSON.stringify(m.body)).not.toContain('Box')
      const r = await bob.try('POST', `/api/artifact-docs/${openId}/restore`, { version: 1 })
      expect(r.status).toBe(403)
      expect(reason(r)).toBe('read_only')
      const ed = await bob.try('POST', `/api/artifact-docs/${openId}/edits`, { request: 'rename it' })
      expect(ed.status).toBe(403)
      expect(reason(ed)).toBe('read_only')
    })
  })

  test('the masked content: what the template lays out for the reader holds no picture of alice\'s', async () => {
    await withTemplates(async () => {
      const seen: string[] = []
      const engine = TEST_SLIDES.engine!
      const layout = engine.layout
      engine.layout = (x) => { seen.push(JSON.stringify(x)); return layout(x) }
      try {
        expect((await bob.try('GET', `/api/artifact-docs/${openId}/pages`)).status).toBe(200)
        const got = seen.pop()!
        expect(got).not.toContain(PHOTO)
        expect(got).toContain(HIDDEN_PICTURE)
      } finally { engine.layout = layout }
    })
  })
})

describe('3. a folder share never carries edit', () => {
  test('edit on the folder is refused; an edit grant on the file itself is what lets bob change it', async () => {
    const f = await share(alice, box, { add: [user(ids.bob, true)] })
    expect(f.status).toBe(400)
    expect(reason(f)).toBe('edit_artifact_only')
    await withTemplates(async () => {
      expect((await bob.try('GET', `/api/artifact-docs/${openId}`)).body.canEdit).toBe(false)
      expect((await share(alice, `${box}/${openName}`, { add: [user(ids.bob, true)] })).status).toBe(200)
      try { expect((await bob.try('GET', `/api/artifact-docs/${openId}`)).body.canEdit).toBe(true) } finally { await share(alice, `${box}/${openName}`, { remove: [user(ids.bob)] }) }
      expect((await bob.try('GET', `/api/artifact-docs/${openId}`)).body.canEdit).toBe(false)
    })
  })
})

describe('4. nobody else', () => {
  test('carl, a guest and an admin get the 404 of a missing artifact, on every viewer route', async () => {
    await withTemplates(async () => {
      for (const c of [carl, gina, admin]) {
        for (const p of VIEWER(openId)) {
          const r = await c.try('GET', p)
          const missing = await c.try('GET', p.replace(openId, 'AAAAAAAAAAAAAAAAAAAAAA'))
          // the answer of a missing artifact (404; a guest is refused before the lookup: 403 for both)
          expect(r.status).toBe(c === gina ? 403 : 404)
          expect(r.status).toBe(missing.status)
          expect(r.body?.error?.code).toBe(missing.body?.error?.code)
          expect(JSON.stringify(r.body ?? '')).not.toContain(OPEN)
        }
      }
    })
  })

  test('once alice stops sharing the folder, bob is out too', async () => {
    await withTemplates(async () => {
      expect((await share(alice, box, { remove: [user(ids.bob)] })).status).toBe(200)
      try { expect((await bob.try('GET', `/api/artifact-docs/${openId}`)).status).toBe(404) } finally { expect((await share(alice, box, { add: [user(ids.bob)] })).status).toBe(200) }
      expect((await bob.try('GET', `/api/artifact-docs/${openId}`)).status).toBe(200)
    })
  })
})

describe('5. L5: a confidential artifact never reaches the folder share', () => {
  test('not listed for bob; alice still sees it', async () => {
    const l = await bob.try('GET', `/api/files/shared/${linkId}/list?sub=`)
    expect(l.body.items.map((x: { name: string }) => x.name)).not.toContain(secretName)
    expect(JSON.stringify(l.body)).not.toContain(secretId)
    const own = await alice.try('GET', `/api/files/shared/${linkId}/list?sub=`)
    expect(own.body.items.map((x: { name: string }) => x.name)).toContain(secretName)
  })

  test('its entry, download and every viewer route answer as missing, with no byte of it', async () => {
    const e = await bob.try('GET', `/api/files/shared/${linkId}/entry?sub=${encodeURIComponent(secretName)}`)
    expect(e.status).toBe(404)
    const dl = await bob.raw('GET', `/api/files/shared/${linkId}/download?sub=${encodeURIComponent(secretName)}`)
    expect(dl.status).toBe(404)
    expect(await dl.text()).not.toContain(SECRET)
    await withTemplates(async () => {
      for (const p of VIEWER(secretId)) {
        const r = await bob.try('GET', p)
        const missing = await bob.try('GET', p.replace(secretId, 'AAAAAAAAAAAAAAAAAAAAAA'))
        expect(r.status).toBe(404)
        expect(r.body?.error?.code).toBe(missing.body?.error?.code)
        expect(JSON.stringify(r.body ?? '')).not.toContain(SECRET)
      }
      // Make a copy and Request access tell nothing either
      expect((await bob.try('POST', `/api/artifact-docs/${secretId}/copy`, {})).status).toBe(404)
      expect((await alice.try('GET', `/api/artifact-docs/${secretId}`)).status).toBe(200)
    })
  })

  test('renamed on disk outside the Files service: still hidden, and its entry, download and AI read answer as missing', async () => {
    const root = h.ctx.files.fx.root
    let id = ''
    let name = ''
    await withTemplates(async () => {
      const ctx = { user: h.ctx.files.principal(ids.alice), turnId: null, files: new TurnFiles() }
      const sc = deck('en')
      sc.slides[0]!.slots.title = `${SECRET} renamed`
      const s = await createDoc(h.ctx, ctx, { template: TEST_SLIDES, title: 'board minutes', content: sc, chatId: null, place: box, confidential: true })
      id = s.doc.id; name = path.basename(s.doc.path)
    })
    expect(id).toBeTruthy()
    // a rename and a case-only rename, each as a shell or Finder would (no Files service, artifact_docs.path stale)
    for (const to of ['notes.json', 'BOARD MINUTES.TSLIDES']) {
      const from = fs.readdirSync(path.join(root, box)).find((n) => n === name || n === 'notes.json')!
      fs.renameSync(path.join(root, box, from), path.join(root, box, to))
      bucket()
      const l = await bob.try('GET', `/api/files/shared/${linkId}/list?sub=`)
      expect(l.status).toBe(200)
      expect(l.body.items.map((x: { name: string }) => x.name)).not.toContain(to)
      expect(JSON.stringify(l.body)).not.toContain(id)
      const missing = await bob.try('GET', `/api/files/shared/${linkId}/entry?sub=no-such-file.txt`)
      const e = await bob.try('GET', `/api/files/shared/${linkId}/entry?sub=${encodeURIComponent(to)}`)
      expect(e.status).toBe(404)
      expect(e.body?.error?.code).toBe(missing.body?.error?.code)
      const dl = await bob.raw('GET', `/api/files/shared/${linkId}/download?sub=${encodeURIComponent(to)}`)
      expect(dl.status).toBe(404)
      expect(await dl.text()).not.toContain(SECRET)
      // the AI inside the shared folder: the not-found of a missing file, never the file or "artifact"
      let msg = ''
      try { sharedFolderChild(h.ctx, h.ctx.files.principal(ids.bob), `/f/${linkId}/${to}`, 'en') } catch (err) { msg = (err as Error).message }
      expect(msg).toMatch(/not found|not shared/)
      expect(msg).not.toContain('artifact')
      expect(msg).not.toContain(SECRET)
      // alice still sees it in her own folder share
      const own = await alice.try('GET', `/api/files/shared/${linkId}/list?sub=`)
      expect(own.body.items.map((x: { name: string }) => x.name)).toContain(to)
      name = to
    }
  })
})
