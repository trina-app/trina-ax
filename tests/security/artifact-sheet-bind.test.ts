// A dashboard bound to a sheet in Drive (server/src/artifacts/sheet-bind.ts; decision
// docs/decisions/20261214-artifacts-sheet-dashboards.md). alice's sheet lives in her own folder (only she reads it); her
// dashboard is bound to it and shared with bob (view). After the save, alice writes a canary into the sheet: the fresh
// values. What must hold:
//  1. alice (she reads the sheet) sees the fresh canary and her file's name.
//  2. bob (the dashboard's share, not the sheet's) sees neither the saved values nor the fresh ones: stand-ins, never
//     the sheet's name or path, also with refresh=1, in the export, the history, the comments' blocks and through Make
//     a copy. A save made while bob is on the share keeps no values in the file at all.
//  3. Everyone else (carl, the admin, a guest) gets the answer of a missing artifact and nothing of either.
//  4. A link written into the content by hand never reaches a file the saver cannot read; no reader (the AI included)
//     ever sees a binding's link.
//  5. A dashboard moved to a wider folder shows its saved values to nobody who cannot read the sheet; its thumbnail
//     and export neither.
//  6. Limits come before any read: 21 bindings, or a huge tiles array, never reach a file.
//  7. A team template made from the dashboard carries none of the sheet's values.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { docRow, openDoc } from '../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { resetSheetCache, setSheetReaderForTests } from '../../server/src/artifacts/sheet-bind'
import { resetArtifactExportCounts } from '../../server/src/artifacts/export'
import { renderAvailable } from '../../server/src/artifacts/engine/raster'
import { B1 } from '../../server/src/artifacts/templates/b1'
import { sampleOf } from '../../server/src/artifacts/team-templates'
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

  test('2. bob (the dashboard\'s share only): neither the saved values nor the fresh ones, nothing of the sheet', async () => {
    const clean = (s: string) => {
      expect(s).not.toContain(SAVED)
      expect(s).not.toContain(FRESH)
      expect(s).not.toContain('Payroll')
      expect(s).not.toContain(`users/${ids.alice}`)
    }
    for (const q of ['', '?refresh=1', '?version=1']) {
      const r = await bob.try('GET', `/api/artifact-docs/${board}/pages${q}`)
      expect(r.status).toBe(200)
      clean(JSON.stringify(r.body))
      if (q !== '?version=1') expect(r.body.data).toMatchObject({ fresh: 0, saved: 1, hidden: 1, files: [], failed: [] })
    }
    for (const p of [`/api/artifact-docs/${board}`, `/api/artifact-docs/${board}/versions`, `/api/artifact-docs/${board}/comments`]) clean(JSON.stringify((await bob.try('GET', p)).body))
    // a copy keeps the stand-ins and leaves the binding out
    resetArtifactDocRestores()
    const cp = await bob.try('POST', `/api/artifact-docs/${board}/copy`, {})
    expect(cp.status).toBe(200)
    const copy = openDoc(h.ctx, tc(ids.bob), cp.body.id).file.content as DashboardContent
    clean(JSON.stringify(copy))
    expect(copy.tiles[0]!.bind).toBeUndefined()
    clean(JSON.stringify((await bob.try('GET', `/api/artifact-docs/${cp.body.id}/pages`)).body))
  })

  test.skipIf(!renderAvailable())('2b. bob\'s export: the stand-ins, never the saved values', async () => {
    const seen: string[] = []
    const print = B1.print as unknown as { typst: (c: unknown, o: unknown) => unknown }
    const orig = print.typst
    print.typst = (c, o) => { seen.push(JSON.stringify(c)); return orig(c, o) }
    try {
      resetArtifactExportCounts()
      const r = await bob.raw('GET', `/api/artifact-docs/${board}/export/pdf`)
      expect(r.status).toBe(200)
      expect(seen.length).toBe(1)
      expect(seen[0]).not.toContain(SAVED)
      expect(seen[0]).toContain('—')
    } finally { print.typst = orig }
  })

  test('2c. a save while bob is on the share keeps no sheet values in the file', async () => {
    resetSheetCache()
    const o = openDoc(h.ctx, tc(ids.alice), board)
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id: board, base: o.latest, patch: [{ op: 'set', path: '/tiles/0/slots/title', value: 'People now' }] } as never, tc(ids.alice))
    expect(e.isError).toBeFalsy()
    const raw = fs.readFileSync(path.join(h.ctx.files.fx.root, docRow(h.ctx.db, board)!.path), 'utf8')
    expect(raw).not.toContain(FRESH)
    expect(raw).not.toContain(SAVED)
    // alice still sees her sheet fresh
    const a = await alice.try('GET', `/api/artifact-docs/${board}/pages`)
    expect(JSON.stringify(a.body)).toContain(FRESH)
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

  test('4b. no reader sees a binding\'s link: not alice\'s AI, not the raw content it is shown', async () => {
    const link = fileSharesOf(h.ctx).liveAt(sheet)!.id
    const r = await runArtifactDoc(h.ctx, { action: 'read', id: board } as never, tc(ids.alice))
    expect(r.isError).toBeFalsy()
    expect(r.text).not.toContain(link)
    expect(JSON.stringify(r.structured)).not.toContain(link)
    // alice reads the sheet: her AI sees its path; carl, made a reader of the folder below, would see a placeholder
    expect(r.text).toContain(NAME)
  })

  test('5. moved to a wider folder: nobody who cannot read the sheet sees the saved values; no thumbnail, no export', async () => {
    resetSheetCache()
    const content: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'People' }, bind: { file: sheet, range: 'A1:C3' } }] }
    const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Wide board', content } as never, tc(ids.alice))
    expect(r.isError).toBeFalsy()
    const id = (r.structured as { id: string }).id
    const from = docRow(h.ctx.db, id)!.path
    // alone in alice's folder: the values are kept (only she reads either)
    expect(fs.readFileSync(path.join(h.ctx.files.fx.root, from), 'utf8')).toContain(FRESH)
    await alice.call('POST', '/api/files/move', { from, to: 'shared/Wide board.tboard', confirm: true })
    const to = docRow(h.ctx.db, id)!.path
    expect(to).toBe('shared/Wide board.tboard')
    for (const q of ['', '?refresh=1', '?version=1']) {
      const p = await carl.try('GET', `/api/artifact-docs/${id}/pages${q}`)
      expect(p.status).toBe(200)
      const s = JSON.stringify(p.body)
      expect(s).not.toContain(FRESH)
      expect(s).not.toContain('Payroll')
    }
    resetArtifactDocRestores()
    const cp = await carl.try('POST', `/api/artifact-docs/${id}/copy`, {})
    expect(cp.status).toBe(200)
    expect(JSON.stringify(openDoc(h.ctx, tc(ids.carl), cp.body.id).file.content)).not.toContain(FRESH)
    const thumb = await carl.raw('GET', `/api/files/thumb?path=${encodeURIComponent(to)}`)
    expect(thumb.status).not.toBe(200)
    if (renderAvailable()) {
      const seen: string[] = []
      const print = B1.print as unknown as { typst: (c: unknown, o: unknown) => unknown }
      const orig = print.typst
      print.typst = (c, o) => { seen.push(JSON.stringify(c)); return orig(c, o) }
      try {
        resetArtifactExportCounts()
        expect((await carl.raw('GET', `/api/artifact-docs/${id}/export/pdf`)).status).toBe(200)
        expect(seen.join('')).not.toContain(FRESH)
      } finally { print.typst = orig }
    }
    // the AI reading it as carl: a placeholder, no values, no path
    const rd = await runArtifactDoc(h.ctx, { action: 'read', id } as never, tc(ids.carl))
    expect(rd.text).not.toContain(FRESH)
    expect(rd.text).not.toContain('Payroll')
    expect(rd.text).toContain('.artifact-hidden/sheet-1.xlsx')
  })

  test('6. limits before any read: 21 bindings, or a huge tiles array, never reach a file', async () => {
    let reads = 0
    setSheetReaderForTests(async (_e, _b, asks) => { reads++; return asks.map(() => ({ ok: true as const, sheet: 'S', cells: [[1]] })) })
    try {
      resetSheetCache()
      const own = `users/${ids.alice}/k.csv`
      fs.writeFileSync(path.join(h.ctx.files.fx.root, own), 'a\n1\n')
      const before = (h.ctx.db.query('SELECT COUNT(*) n FROM file_shares').get() as { n: number }).n
      const many: DashboardContent = { tiles: Array.from({ length: 21 }, () => ({ layout: 'kpi', w: 1, slots: { stat: { label: 'K' } }, bind: { file: own, range: 'A2' } })) }
      const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Many', content: many } as never, tc(ids.alice))
      expect(r.isError).toBe(true)
      const huge = { tiles: Array.from({ length: 100_000 }, () => ({ layout: 'kpi', w: 1, slots: { stat: { label: 'K' } }, bind: { file: own, range: 'A2' } })) }
      const r2 = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Huge', content: huge } as never, tc(ids.alice))
      expect(r2.isError).toBe(true)
      expect(reads).toBe(0)
      // and no pin was made for them
      expect((h.ctx.db.query('SELECT COUNT(*) n FROM file_shares').get() as { n: number }).n).toBe(before)
    } finally { setSheetReaderForTests(null) }
  })

  test('7. a team template from the dashboard: stand-ins, none of the sheet\'s values', () => {
    const c = openDoc(h.ctx, tc(ids.alice), board).file.content as DashboardContent
    const withValues: DashboardContent = { tiles: [{ ...c.tiles[0]!, slots: { title: 'People', table: { columns: ['Name', 'Amount', 'Note'], rows: [['Pro', 5, FRESH]] } } }] }
    const { sample } = sampleOf(h.ctx, B1, withValues)
    const s = JSON.stringify(sample)
    expect(s).not.toContain(FRESH)
    expect(s).not.toContain('Payroll')
    expect(s).not.toContain('"bind"')
  })
})
