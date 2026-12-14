// A dashboard bound to a sheet in Drive (server/src/artifacts/sheet-bind.ts; decision
// docs/decisions/20261214-artifacts-sheet-dashboards.md). alice's sheet lives in her own folder (only she reads it); her
// dashboard is bound to it and shared with bob (view). After the save, alice writes a canary into the sheet: the fresh
// values. What must hold:
//  1. alice (she reads the sheet) sees the fresh canary and her file's name.
//  2. bob (the dashboard's share, not the sheet's) sees the values saved with the version: never the fresh canary,
//     never the sheet's name or path, also with refresh=1 and through Make a copy.
//  3. Everyone else (carl, the admin, a guest) gets the answer of a missing artifact and nothing of either.
//  4. A link written into the content by hand never reaches a file the saver cannot read.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { docRow, openDoc } from '../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { resetSheetCache } from '../../server/src/artifacts/sheet-bind'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { fileSharesOf } from '../../server/src/files/shares'
import { TurnFiles } from '../../server/src/files/service'
import type { DashboardContent } from '../../server/src/artifacts/model'
import { addMember, harness, withOwner, type Client, type Harness } from '../unit/a-lib'

const SAVED = 'SAVED-VALUE-3301'
const FRESH = 'ALICE-SHEET-CANARY-8812'
const NAME = 'Payroll 8812.csv'

let h: Harness
let admin: Client, alice: Client, bob: Client, carl: Client, gina: Client
let ids: Record<'alice' | 'bob' | 'carl', string>
let board = '', sheet = ''
const tc = (id: string) => ({ user: h.ctx.files.principal(id), turnId: null, files: new TurnFiles() })
const csv = (note: string) => `Name,Amount,Note\nPro,5,${note}\nBasic,3,x\n`

beforeAll(async () => {
  h = await harness('sec-artifact-sheet-bind')
  registerBuiltInTemplates()
  const owner = await withOwner(h)
  admin = (await addMember(h, owner, { username: 'adam', role: 'admin' })).client
  const al = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const c = await addMember(h, owner, { username: 'carl' })
  const g = await addMember(h, owner, { username: 'gina' })
  h.ctx.db.query('UPDATE users SET guest = 1 WHERE id = ?').run(g.id)
  alice = al.client; bob = b.client; carl = c.client; gina = g.client
  ids = { alice: al.id, bob: b.id, carl: c.id }
  sheet = `users/${ids.alice}/${NAME}`
  fs.mkdirSync(path.join(h.ctx.files.fx.root, 'users', ids.alice), { recursive: true })
  fs.writeFileSync(path.join(h.ctx.files.fx.root, sheet), csv(SAVED))
  const content: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'People' }, bind: { file: sheet, range: 'A1:C3' } }] }
  const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Board', content } as never, tc(ids.alice))
  if (r.isError) throw new Error(r.text)
  board = (r.structured as { id: string }).id
  // the fresh values: alice changes her sheet in the app (the binding's pin follows it)
  const abs = path.join(h.ctx.files.fx.root, sheet)
  const seen = new Map([[sheet, crypto.createHash('sha256').update(fs.readFileSync(abs)).digest('hex')]])
  const w = h.ctx.files.writeBytes(tc(ids.alice), sheet, Buffer.from(csv(FRESH)), seen, 'human')
  if (w.isError) throw new Error(w.text)
  const s = await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, board)!.path, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })
  expect(s.status).toBe(200)
}, 120_000)
afterAll(() => h.close())

describe('a dashboard bound to alice\'s sheet', () => {
  test('1. alice sees the sheet as it is now', async () => {
    resetSheetCache()
    const r = await alice.try('GET', `/api/artifact-docs/${board}/pages`)
    expect(r.status).toBe(200)
    expect(JSON.stringify(r.body)).toContain(FRESH)
    expect(r.body.data).toMatchObject({ fresh: 1, files: [NAME] })
  })

  test('2. bob (the dashboard\'s share only): the saved values, nothing of the sheet', async () => {
    for (const q of ['', '?refresh=1']) {
      const r = await bob.try('GET', `/api/artifact-docs/${board}/pages${q}`)
      expect(r.status).toBe(200)
      const s = JSON.stringify(r.body)
      expect(s).toContain(SAVED)
      expect(s).not.toContain(FRESH)
      expect(s).not.toContain('Payroll')
      expect(s).not.toContain(`users/${ids.alice}`)
      expect(r.body.data).toMatchObject({ fresh: 0, saved: 1, files: [], failed: [] })
    }
    for (const p of [`/api/artifact-docs/${board}`, `/api/artifact-docs/${board}/versions`]) {
      const s = JSON.stringify((await bob.try('GET', p)).body)
      expect(s).not.toContain(FRESH)
      expect(s).not.toContain('Payroll')
    }
    // a copy keeps the saved values and leaves the binding out
    resetArtifactDocRestores()
    const cp = await bob.try('POST', `/api/artifact-docs/${board}/copy`, {})
    expect(cp.status).toBe(200)
    const copy = openDoc(h.ctx, tc(ids.bob), cp.body.id).file.content as DashboardContent
    const s = JSON.stringify(copy)
    expect(s).not.toContain(FRESH)
    expect(s).not.toContain('Payroll')
    expect(copy.tiles[0]!.bind).toBeUndefined()
    const pg = await bob.try('GET', `/api/artifact-docs/${cp.body.id}/pages`)
    expect(JSON.stringify(pg.body)).not.toContain(FRESH)
  })

  test('3. everyone else: the answer of a missing artifact, nothing of either', async () => {
    for (const c of [carl, admin, gina]) {
      for (const q of ['', '?refresh=1']) {
        const r = await c.try('GET', `/api/artifact-docs/${board}/pages${q}`)
        const missing = await c.try('GET', `/api/artifact-docs/AAAAAAAAAAAAAAAAAAAAAA/pages${q}`)
        // the answer of a missing artifact (404; a guest is refused before the lookup: 403 for both)
        expect(r.status).toBe(c === gina ? 403 : 404)
        expect(r.status).toBe(missing.status)
        expect(r.body?.error?.code).toBe(missing.body?.error?.code)
        const s = JSON.stringify(r.body)
        expect(s).not.toContain(FRESH)
        expect(s).not.toContain(SAVED)
        expect(s).not.toContain('Payroll')
      }
    }
  })

  test('4. a link written by hand never reaches a file the saver cannot read', async () => {
    // carl's own dashboard, with alice's sheet's link written into it: the server drops it and reads carl's file
    const link = fileSharesOf(h.ctx).liveAt(sheet)!.id
    fs.mkdirSync(path.join(h.ctx.files.fx.root, 'users', ids.carl), { recursive: true })
    fs.writeFileSync(path.join(h.ctx.files.fx.root, `users/${ids.carl}/mine.csv`), csv('carl'))
    const content: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'Mine' }, bind: { file: `users/${ids.carl}/mine.csv`, range: 'A1:C3', link } }] }
    const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Carl', content } as never, tc(ids.carl))
    expect(r.isError).toBeFalsy()
    const id = (r.structured as { id: string }).id
    const saved = openDoc(h.ctx, tc(ids.carl), id).file.content as DashboardContent
    expect(saved.tiles[0]!.bind!.link).not.toBe(link)
    const p = await carl.try('GET', `/api/artifact-docs/${id}/pages?refresh=1`)
    expect(JSON.stringify(p.body)).not.toContain(FRESH)
    // and naming alice's file itself is refused: nothing saved
    const bad: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'Hers' }, bind: { file: sheet, range: 'A1:C3', link } }] }
    const r2 = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Hers', content: bad } as never, tc(ids.carl))
    expect(r2.isError).toBe(true)
    expect(r2.text).not.toContain(FRESH)
  })
})
