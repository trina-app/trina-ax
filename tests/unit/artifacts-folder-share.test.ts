// Artifacts inside a shared folder (decision docs/decisions/20261211-artifacts-followups.md; review of #1323 L5): an
// artifact file in a folder alice shared (/f/<id>) opens in the artifact viewer for the people on the share, read only
// (folder shares are view only; an edit grant on the artifact's own file still lets them change it), with the pictures
// they cannot open masked and never as its raw file. A confidential artifact (made in a confidential chat) never
// reaches a folder share's readers: not in the listing, not by its entry, download or viewer, while alice still sees it.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { createDoc } from '../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { HIDDEN_PICTURE } from '../../server/src/artifacts/validate'
import { makeCApp, jsonBody, type CApp, type Person } from '../lib/c-app'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

let A: CApp
let linkId = '', open = '', openName = '', secret = '', secretName = '', photo = ''
const get = (p: string, as: Person) => A.json(p, { as })
const meta = (id: string, as: Person) => get(`/api/artifact-docs/${id}`, as)
const share = (as: Person, p: string, body: Record<string, unknown>) => A.json('/api/files/shares', { as, ...jsonBody({ path: p, ...body }, 'PUT') })
const user = (id: string, edit?: boolean) => ({ subjectType: 'user' as const, subjectId: id, ...(edit !== undefined ? { edit } : {}) })
const list = (as: Person) => get(`/api/files/shared/${linkId}/list?sub=`, as)
const entry = (as: Person, sub: string) => get(`/api/files/shared/${linkId}/entry?sub=${encodeURIComponent(sub)}`, as)
const download = (as: Person, sub: string) => A.req(`/api/files/shared/${linkId}/download?sub=${encodeURIComponent(sub)}`, { as })

beforeAll(async () => {
  A = await makeCApp('artifacts-folder-share')
  useTestTemplates()
  fs.mkdirSync(path.join(A.team, 'users/alice/Box'), { recursive: true })
  fs.writeFileSync(path.join(A.team, 'users/alice/Box/readme.txt'), 'plain')
  // a picture in alice's own folders, outside the shared one: only she opens it
  fs.writeFileSync(path.join(A.team, 'users/alice/secret-plan-photo.png'), Buffer.from('89504e470d0a1a0a', 'hex'))
  const c = deck('en')
  c.slides[0]!.slots.title = 'Box deck title'
  c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: 'users/alice/secret-plan-photo.png' } } })
  photo = 'secret-plan-photo'
  const d = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Box deck', content: c, chatId: null, place: 'users/alice/Box' })
  open = d.doc.id
  openName = path.basename(d.doc.path)
  const sc = deck('en')
  sc.slides[0]!.slots.title = 'CONFIDENTIAL-CANARY-7731'
  const s = await createDoc(A.ctx, A.toolCtx('alice'), { template: TEST_SLIDES, title: 'Merger plan', content: sc, chatId: null, place: 'users/alice/Box', confidential: true })
  secret = s.doc.id
  secretName = path.basename(s.doc.path)
  const r = await share('alice', 'users/alice/Box', { add: [user('erin')] })
  expect(r.status).toBe(200)
  linkId = r.body.link.id as string
})
afterAll(async () => { dropTestTemplates(); await A.close() })

describe('an artifact in a shared folder opens in its viewer', () => {
  test('the listing and the entry give the viewer id; the raw file is refused with it', async () => {
    const l = await list('erin')
    expect(l.status).toBe(200)
    const row = l.body.items.find((x: { name: string }) => x.name === openName)
    expect(row).toMatchObject({ dir: false, artifact: open })
    expect(l.body.items.find((x: { name: string }) => x.name === 'readme.txt').artifact).toBeUndefined()
    const e = await entry('erin', openName)
    expect(e.status).toBe(200)
    expect(e.body).toMatchObject({ name: openName, artifact: open })
    const dl = await download('erin', openName)
    expect(dl.status).toBe(409)
    const body = JSON.parse(await dl.text())
    expect(body.error.params).toMatchObject({ reason: 'artifact_use_viewer', artifact: open })
    expect(JSON.stringify(body)).not.toContain('Box deck title')
    // a plain file beside it still downloads
    expect((await download('erin', 'readme.txt')).status).toBe(200)
  })

  test('a folder-share reader views it: pages and history, never the path, never restore or an AI edit', async () => {
    const m = await meta(open, 'erin')
    expect(m.status).toBe(200)
    expect(m.body).toMatchObject({ via: 'grant', path: null, canEdit: false, canShare: false, sourceChatId: null })
    const p = await get(`/api/artifact-docs/${open}/pages`, 'erin')
    expect(p.status).toBe(200)
    expect(JSON.stringify(p.body)).toContain('Box deck title')
    expect((await get(`/api/artifact-docs/${open}/versions`, 'erin')).status).toBe(200)
    resetArtifactDocRestores()
    const r = await A.json(`/api/artifact-docs/${open}/restore`, { as: 'erin', ...jsonBody({ version: 1 }) })
    // (one version only: read_only comes before already_newest)
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('read_only')
    const ed = await A.json(`/api/artifact-docs/${open}/edits`, { as: 'erin', ...jsonBody({ request: 'change the title' }) })
    expect(ed.status).toBe(403)
    expect(ed.body.error.params.reason).toBe('read_only')
  })

  test('pictures the reader cannot open are masked in the pages', async () => {
    const seen: string[] = []
    const engine = TEST_SLIDES.engine!
    const layout = engine.layout
    engine.layout = (x) => { seen.push(JSON.stringify(x)); return layout(x) }
    try {
      expect((await get(`/api/artifact-docs/${open}/pages`, 'alice')).status).toBe(200)
      expect(seen.pop()).toContain(photo)
      const r = await get(`/api/artifact-docs/${open}/pages`, 'erin')
      expect(r.status).toBe(200)
      const got = seen.pop()!
      expect(got).not.toContain(photo)
      expect(got).not.toContain('users/alice')
      expect(got).toContain(HIDDEN_PICTURE)
      expect(JSON.stringify(r.body)).not.toContain(photo)
    } finally { engine.layout = layout }
  })

  test('edit: a folder share never takes it; an edit grant on the artifact\'s own file does', async () => {
    const f = await share('alice', 'users/alice/Box', { add: [user('erin', true)] })
    expect(f.status).toBe(400)
    expect(f.body.error.params.reason).toBe('edit_artifact_only')
    expect((await meta(open, 'erin')).body.canEdit).toBe(false)
    const docPath = `users/alice/Box/${openName}`
    expect((await share('alice', docPath, { add: [user('erin', true)] })).status).toBe(200)
    try {
      expect((await meta(open, 'erin')).body).toMatchObject({ via: 'grant', canEdit: true, path: null })
    } finally { expect((await share('alice', docPath, { remove: [user('erin')] })).status).toBe(200) }
    expect((await meta(open, 'erin')).body).toMatchObject({ via: 'grant', canEdit: false })
  })

  test('nobody else: someone not on the share, a guest, and everyone once the share stops', async () => {
    const missing = await meta('AAAAAAAAAAAAAAAAAAAAAA', 'bob')
    const r = await meta(open, 'bob')
    expect(r.status).toBe(404)
    expect(r.body.error.code).toBe(missing.body.error.code)
    A.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try { expect((await meta(open, 'erin')).status).toBe(404) } finally { A.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
    expect((await share('alice', 'users/alice/Box', { remove: [user('erin')] })).status).toBe(200)
    try { expect((await meta(open, 'erin')).status).toBe(404) } finally { expect((await share('alice', 'users/alice/Box', { add: [user('erin')] })).status).toBe(200) }
    expect((await meta(open, 'erin')).status).toBe(200)
  })
})

describe('L5: a confidential artifact never reaches a folder share', () => {
  test('hidden from the reader\'s listing; alice still sees it in her own folder share', async () => {
    const l = await list('erin')
    expect(l.status).toBe(200)
    expect(l.body.items.map((x: { name: string }) => x.name)).not.toContain(secretName)
    expect(JSON.stringify(l.body)).not.toContain(secret)
    const own = await list('alice')
    expect(own.body.items.find((x: { name: string }) => x.name === secretName)).toMatchObject({ artifact: secret })
  })

  test('its entry, download and viewer answer as missing', async () => {
    const e = await entry('erin', secretName)
    expect(e.status).toBe(404)
    const dl = await download('erin', secretName)
    expect(dl.status).toBe(404)
    const missing = await meta('AAAAAAAAAAAAAAAAAAAAAA', 'erin')
    for (const p of [`/api/artifact-docs/${secret}`, `/api/artifact-docs/${secret}/pages`, `/api/artifact-docs/${secret}/versions`]) {
      const r = await get(p, 'erin')
      expect(r.status).toBe(404)
      expect(r.body.error.code).toBe(missing.body.error.code)
      expect(JSON.stringify(r.body)).not.toContain('CONFIDENTIAL-CANARY-7731')
    }
    expect((await A.req(`/api/artifact-docs/${secret}/export/pdf`, { as: 'erin' })).status).toBe(404)
    // alice opens her own
    expect((await meta(secret, 'alice')).status).toBe(200)
  })

  test('the AI inside the shared folder: never its raw file, the confidential one as missing', async () => {
    const { sharedFolderChild } = await import('../../server/src/files/shared-folder-reads')
    const erin = A.ctx.files.principal('erin')
    expect(() => sharedFolderChild(A.ctx, erin, `/f/${linkId}/${openName}`, 'en')).toThrow(/artifact/)
    let msg = ''
    try { sharedFolderChild(A.ctx, erin, `/f/${linkId}/${secretName}`, 'en') } catch (e) { msg = (e as Error).message }
    expect(msg).toMatch(/not found|not shared/)
    expect(msg).not.toContain('artifact')
  })
})
