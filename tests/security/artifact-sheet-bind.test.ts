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
//  8. Someone who cannot read the sheet edits the dashboard with the AI (a patch removing a tile's `bind`, or moving a
//     bound table's row into an unbound tile): after (a) a move to shared/ and (b) a later "Can edit" share, in an edit
//     session. The patch applies to the stand-ins (tool.ts patchBase), never the saved values: the canary is in no new
//     version's file, no version's pages and no AI read.
//  10. A sheet no longer live (trashed, its pin dead, its row purged) is never checked against where it was at the save:
//      a trashed one where it last was and where it was saved, the narrowest of both; dead or purged, stand-ins.
//  11. The AI read names a sheet where it is now, never the (private) folder of the last save.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { docRow, openDoc, versionsOf } from '../../server/src/artifacts/store'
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
let owner: Client, admin: Client, alice: Client, bob: Client, carl: Client, gina: Client
let ids: Record<'alice' | 'bob' | 'carl', string>
let board = '', sheet = ''
const tc = (id: string) => ({ user: h.ctx.files.principal(id), turnId: null, files: new TurnFiles() })
const csv = (note: string) => `Name,Amount,Note\nPro,5,${note}\nBasic,3,x\n`

beforeAll(async () => {
  h = await harness('sec-artifact-sheet-bind')
  registerBuiltInTemplates()
  owner = await withOwner(h)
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
  }, 60_000)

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
  }, 60_000)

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

  describe('8. an AI edit by someone who cannot read the sheet keeps none of its values', () => {
    const CANARY = 'BONUS-CANARY-4471'
    const bonus = () => `users/${ids.alice}/Bonus 4471.csv`
    /** alice's board in her own folder: tile 0 bound to her bonus sheet, tile 1 an unbound table */
    async function makeBoard(title: string): Promise<string> {
      fs.writeFileSync(path.join(h.ctx.files.fx.root, bonus()), `Name,Note,Amount\nPro,${CANARY},5\nBasic,x,3\n`)
      const content: DashboardContent = { tiles: [
        { layout: 'table', w: 2, slots: { title: 'Bonus' }, bind: { file: bonus(), range: 'A1:C3' } },
        { layout: 'table', w: 2, slots: { title: 'Other', table: { columns: ['A', 'B', 'C'], rows: [['a', 'b', 'c']] } } },
      ] }
      const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title, content } as never, tc(ids.alice))
      if (r.isError) throw new Error(r.text)
      const id = (r.structured as { id: string }).id
      // private to alice: the values are kept (only she reads either)
      expect(fs.readFileSync(path.join(h.ctx.files.fx.root, docRow(h.ctx.db, id)!.path), 'utf8')).toContain(CANARY)
      return id
    }
    const PATCHES = {
      'remove-bind': [{ op: 'remove', path: '/tiles/0/bind' }],
      // a bound table's cell into the unbound tile, then the bound tile away
      'move-slot': [
        { op: 'move', from: '/tiles/0/slots/table/rows/0/1', path: '/tiles/1/slots/table/rows/0/0' },
        { op: 'remove', path: '/tiles/1/slots/table/rows/0/3' },
        { op: 'remove', path: '/tiles/0' },
      ],
    } as const
    /** nothing of the canary in the raw file, any version carl's edit made, any version's pages or the AI's read */
    async function clean(id: string, from: number, turnId: string | null = null) {
      expect(fs.readFileSync(path.join(h.ctx.files.fx.root, docRow(h.ctx.db, id)!.path), 'utf8')).not.toContain(CANARY)
      const versions = versionsOf(h.ctx.db, id)
      expect(versions.length).toBeGreaterThan(from)
      for (const v of versions) {
        if (v.version > from) expect(JSON.stringify(openDoc(h.ctx, tc(ids.alice), id, v.version).file.content)).not.toContain(CANARY)
        const p = await carl.try('GET', `/api/artifact-docs/${id}/pages?version=${v.version}`)
        expect(p.status).toBe(200)
        expect(JSON.stringify(p.body)).not.toContain(CANARY)
      }
      const rd = await runArtifactDoc(h.ctx, { action: 'read', id } as never, { ...tc(ids.carl), turnId })
      expect(rd.text + JSON.stringify(rd.structured)).not.toContain(CANARY)
    }

    for (const [name, patch] of Object.entries(PATCHES)) {
      test(`(a) after a move to shared/: carl's ${name}`, async () => {
        resetSheetCache()
        const id = await makeBoard(`Bonus a ${name}`)
        await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: `shared/Bonus a ${name}.tboard`, confirm: true })
        const latest = versionsOf(h.ctx.db, id).at(-1)!.version
        const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: latest, patch } as never, tc(ids.carl))
        expect(e.isError ? e.text : '').toBe('')
        await clean(id, latest)
      }, 60_000)

      test(`(b) after a "Can edit" share, in an edit session: carl's ${name}`, async () => {
        resetSheetCache()
        const id = await makeBoard(`Bonus b ${name}`)
        const s = await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, id)!.path, add: [{ subjectType: 'user', subjectId: ids.carl, edit: true }], remove: [] })
        expect(s.status).toBe(200)
        const chat = crypto.randomUUID(), turn = crypto.randomUUID(), now = new Date().toISOString()
        h.ctx.db.query("INSERT INTO chats (id, user_id, title, title_source, engine, created_at, updated_at) VALUES (?,?,'Artifact edit','user','claude-code',?,?)").run(chat, ids.carl, now, now)
        h.ctx.db.query("INSERT INTO turns (id, chat_id, user_id, engine, status) VALUES (?,?,?,'claude-code','running')").run(turn, chat, ids.carl)
        h.ctx.db.query("INSERT INTO artifact_edit_requests (id, doc_id, user_id, request, status, chat_id, turn_id, created_at, started_at) VALUES (?,?,?,?,'running',?,?,?,?)").run(crypto.randomUUID(), id, ids.carl, 'typed words', chat, turn, now, now)
        try {
          const latest = versionsOf(h.ctx.db, id).at(-1)!.version
          const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: latest, patch } as never, { ...tc(ids.carl), turnId: turn })
          expect(e.isError ? e.text : '').toBe('')
          await clean(id, latest, turn)
        } finally { h.ctx.db.query("UPDATE artifact_edit_requests SET status = 'done' WHERE turn_id = ?").run(turn) }
      }, 60_000)
    }

    test('(c) a restore by carl brings back none of the values either', async () => {
      resetSheetCache()
      const id = await makeBoard('Bonus c')
      await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: 'shared/Bonus c.tboard', confirm: true })
      const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: 1, patch: [{ op: 'set', path: '/tiles/1/slots/title', value: 'Other 2' }] } as never, tc(ids.carl))
      expect(e.isError).toBeFalsy()
      const r = await runArtifactDoc(h.ctx, { action: 'restore', id, version: 1 } as never, tc(ids.carl))
      expect(r.isError).toBeFalsy()
      await clean(id, 1)
    }, 60_000)
  })
})

// 9. A KPI with no label of its own takes its label from the sheet's first cell (sheet-bind.ts cellsToSlot). That cell is
// the sheet's too: the binding is marked (labelFromSheet, the server's), and every stand-in shows a dash for it. A label
// the AI wrote itself stays. alice's board is moved to shared/ (carl reads it, not the sheet).
describe('9. a KPI label taken from the sheet is the sheet\'s: a stand-in never shows it', () => {
  const LABEL = 'LABEL-CANARY-9921'
  const OWN = 'Own words 9921'
  const kpiSheet = () => `users/${ids.alice}/Kpi 9921.csv`
  let id = ''
  const clean = (s: string) => { expect(s).not.toContain(LABEL); expect(s).not.toContain('4242') }

  beforeAll(async () => {
    resetSheetCache()
    fs.writeFileSync(path.join(h.ctx.files.fx.root, kpiSheet()), `${LABEL},4242\n`)
    const content: DashboardContent = { tiles: [
      { layout: 'kpi', w: 1, slots: { stat: {} }, bind: { file: kpiSheet(), range: 'A1:B1' } },
      { layout: 'kpi', w: 1, slots: { stat: { label: OWN } }, bind: { file: kpiSheet(), range: 'B1' } },
    ] }
    const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Kpi board', content } as never, tc(ids.alice))
    if (r.isError) throw new Error(r.text)
    id = (r.structured as { id: string }).id
    // private to alice: the label is kept, and marked as the sheet's
    const saved = openDoc(h.ctx, tc(ids.alice), id).file.content as DashboardContent
    expect(saved.tiles[0]!.slots.stat).toMatchObject({ label: LABEL, value: 4242 })
    expect(saved.tiles[0]!.bind!.labelFromSheet).toBe(true)
    expect(saved.tiles[1]!.bind!.labelFromSheet).toBeUndefined()
    // a comment on the KPI while only alice reads it: its label outlives today's readers
    const p = await alice.try('POST', `/api/artifact-docs/${id}/comments`, { version: 1, page: 0, slot: 'tiles/0', body: 'Check' })
    expect(p.status).toBe(200)
    await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: 'shared/Kpi board.tboard', confirm: true })
  }, 60_000)

  test('alice (she reads the sheet) still sees the label', async () => {
    resetSheetCache()
    for (const q of ['', '?refresh=1']) {
      const r = await alice.try('GET', `/api/artifact-docs/${id}/pages${q}`)
      expect(r.status).toBe(200)
      expect(JSON.stringify(r.body)).toContain(LABEL)
    }
  })

  test('carl: not in pages, comment blocks or labels, the AI read; the own label stays', async () => {
    for (const q of ['', '?refresh=1', '?version=1']) {
      const r = await carl.try('GET', `/api/artifact-docs/${id}/pages${q}`)
      expect(r.status).toBe(200)
      const s = JSON.stringify(r.body)
      clean(s)
      expect(s).toContain(OWN)
    }
    for (const p of [`/api/artifact-docs/${id}`, `/api/artifact-docs/${id}/versions`, `/api/artifact-docs/${id}/comments`]) clean(JSON.stringify((await carl.try('GET', p)).body))
    const labels = h.ctx.db.query('SELECT slot_label FROM artifact_comments WHERE doc_id = ?').all(id) as { slot_label: string | null }[]
    expect(labels.length).toBe(1)
    for (const l of labels) clean(l.slot_label ?? '')
    const rd = await runArtifactDoc(h.ctx, { action: 'read', id } as never, tc(ids.carl))
    clean(rd.text + JSON.stringify(rd.structured))
    expect(rd.text).toContain(OWN)
  })

  test.skipIf(!renderAvailable())('carl\'s export: no label from the sheet', async () => {
    const seen: string[] = []
    const print = B1.print as unknown as { typst: (c: unknown, o: unknown) => unknown }
    const orig = print.typst
    print.typst = (c, o) => { seen.push(JSON.stringify(c)); return orig(c, o) }
    try {
      resetArtifactExportCounts()
      expect((await carl.raw('GET', `/api/artifact-docs/${id}/export/pdf`)).status).toBe(200)
      expect(seen.length).toBe(1)
      clean(seen[0]!)
      expect(seen[0]).toContain(OWN)
    } finally { print.typst = orig }
  }, 60_000)

  test('carl\'s copy and edit, a team template sample: no label from the sheet', async () => {
    resetArtifactDocRestores()
    const cp = await carl.try('POST', `/api/artifact-docs/${id}/copy`, {})
    expect(cp.status).toBe(200)
    clean(JSON.stringify(openDoc(h.ctx, tc(ids.carl), cp.body.id).file.content))
    // carl edits the board (the stand-ins are what he patches): the file keeps no label, and alice still sees hers
    const latest = versionsOf(h.ctx.db, id).at(-1)!.version
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: latest, patch: [{ op: 'set', path: '/tiles/1/slots/stat/unit', value: 'pts' }] } as never, tc(ids.carl))
    expect(e.isError ? e.text : '').toBe('')
    clean(fs.readFileSync(path.join(h.ctx.files.fx.root, docRow(h.ctx.db, id)!.path), 'utf8'))
    expect((openDoc(h.ctx, tc(ids.alice), id).file.content as DashboardContent).tiles[0]!.bind!.labelFromSheet).toBe(true)
    resetSheetCache()
    expect(JSON.stringify((await alice.try('GET', `/api/artifact-docs/${id}/pages`)).body)).toContain(LABEL)
    // the version alice saved (with the label in it) as a team template's sample
    const { sample } = sampleOf(h.ctx, B1, openDoc(h.ctx, tc(ids.alice), id, 1).file.content)
    clean(JSON.stringify(sample))
    expect(JSON.stringify(sample)).toContain(OWN)
  }, 60_000)
})

// 10. A sheet that is no longer live (review of #1501): its pin row trashed (the path it last had is checked, and the
// path of the last save, the narrowest of both), dead or purged (nobody is known to read it: stand-ins). alice saves a
// dashboard (in her own folder) bound to shared/Wide 1501.csv: everyone reads it, so the values are kept in the file.
// She moves the sheet into her own folder (viewers get stand-ins), shares the dashboard with dave, then trashes the
// sheet. dave must never see the saved canary: pages, the AI read, a copy.
describe('10. a trashed, dead or purged sheet: never checked against where it was at the save', () => {
  const WIDE = 'WIDE-CANARY-1501'
  let dave: Client, daveId = '', id = '', id2 = '', link = ''
  const wideAt = 'shared/Wide 1501.csv'
  const mine = () => `users/${ids.alice}/Wide 1501.csv`
  const clean = (s: string) => { expect(s).not.toContain(WIDE); expect(s).not.toContain('Wide 1501') }
  async function daveSeesNothing() {
    resetSheetCache()
    for (const q of ['', '?refresh=1', '?version=1']) {
      const r = await dave.try('GET', `/api/artifact-docs/${id}/pages${q}`)
      expect(r.status).toBe(200)
      clean(JSON.stringify(r.body))
    }
    // a second dashboard in shared/ bound to the same sheet: carl (he reads shared/) through pages and the AI read
    for (const q of ['', '?refresh=1', '?version=1']) {
      const r = await carl.try('GET', `/api/artifact-docs/${id2}/pages${q}`)
      expect(r.status).toBe(200)
      clean(JSON.stringify(r.body))
    }
    const rd = await runArtifactDoc(h.ctx, { action: 'read', id: id2 } as never, tc(ids.carl))
    expect(rd.isError ? rd.text : '').toBe('')
    clean(rd.text + JSON.stringify(rd.structured))
    resetArtifactDocRestores()
    const cp = await dave.try('POST', `/api/artifact-docs/${id}/copy`, {})
    expect(cp.status).toBe(200)
    clean(JSON.stringify(openDoc(h.ctx, tc(daveId), cp.body.id).file.content))
  }

  beforeAll(async () => {
    const d = await addMember(h, owner, { username: 'dave' })
    dave = d.client; daveId = d.id
    resetSheetCache()
    fs.writeFileSync(path.join(h.ctx.files.fx.root, wideAt), csv(WIDE))
    const content: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'Wide' }, bind: { file: wideAt, range: 'A1:C3' } }] }
    const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Wide 10', content } as never, tc(ids.alice))
    if (r.isError) throw new Error(r.text)
    id = (r.structured as { id: string }).id
    const saved = openDoc(h.ctx, tc(ids.alice), id).file.content as DashboardContent
    link = saved.tiles[0]!.bind!.link!
    const r2 = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Wide 10 shared', content } as never, tc(ids.alice))
    if (r2.isError) throw new Error(r2.text)
    id2 = (r2.structured as { id: string }).id
    await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id2)!.path, to: 'shared/Wide 10 shared.tboard', confirm: true })
    expect(docRow(h.ctx.db, id2)!.path.startsWith('shared/')).toBe(true)
    expect((openDoc(h.ctx, tc(ids.alice), id2).file.content as DashboardContent).tiles[0]!.bind!.link).toBe(link)
    expect(fs.readFileSync(path.join(h.ctx.files.fx.root, docRow(h.ctx.db, id2)!.path), 'utf8')).toContain(WIDE)
    // every reader of the dashboard reads the sheet: its values are in the file
    expect(fs.readFileSync(path.join(h.ctx.files.fx.root, docRow(h.ctx.db, id)!.path), 'utf8')).toContain(WIDE)
    await alice.call('POST', '/api/files/move', { from: wideAt, to: mine(), confirm: true })
    expect(fileSharesOf(h.ctx).row(link)).toMatchObject({ state: 'live', path: mine() })
    const s = await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, id)!.path, add: [{ subjectType: 'user', subjectId: daveId }], remove: [] })
    expect(s.status).toBe(200)
  }, 60_000)

  test('live, in alice\'s own folder: stand-ins for dave', async () => {
    await daveSeesNothing()
  }, 60_000)

  test('trashed: checked where it last was (and where it was saved), never only at the old path', async () => {
    const del = await alice.call('DELETE', `/api/files?path=${encodeURIComponent(mine())}`)
    expect(del.trashId).toBeTruthy()
    expect(fileSharesOf(h.ctx).row(link)).toMatchObject({ state: 'trashed', path: mine() })
    await daveSeesNothing()
  }, 60_000)

  test('a dead pin: stand-ins', async () => {
    h.ctx.db.query("UPDATE file_shares SET state = 'dead', trash_id = NULL WHERE id = ?").run(link)
    await daveSeesNothing()
  }, 60_000)

  test('a purged row (the trash emptied): stand-ins', async () => {
    h.ctx.db.query('DELETE FROM file_shares WHERE id = ?').run(link)
    expect(fileSharesOf(h.ctx).row(link)).toBeNull()
    await daveSeesNothing()
  }, 60_000)
})

// 11. The AI read shows a binding's sheet where it is now (review of #1501 L1): a sheet saved in a private folder and
// moved to shared/ is shown to carl (who reads shared/) by its shared path, never the private folder's name.
describe('11. the AI read names the sheet where it is now, never the folder of the last save', () => {
  test('carl\'s read: shared/…, not the private folder', async () => {
    resetSheetCache()
    const dir = `users/${ids.alice}/Secret plans 1501`
    fs.mkdirSync(path.join(h.ctx.files.fx.root, dir), { recursive: true })
    fs.writeFileSync(path.join(h.ctx.files.fx.root, `${dir}/L1.csv`), csv('l1'))
    const content: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'L1' }, bind: { file: `${dir}/L1.csv`, range: 'A1:C3' } }] }
    const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'L1 board', content } as never, tc(ids.alice))
    if (r.isError) throw new Error(r.text)
    const id = (r.structured as { id: string }).id
    await alice.call('POST', '/api/files/move', { from: `${dir}/L1.csv`, to: 'shared/L1 1501.csv', confirm: true })
    await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: 'shared/L1 board.tboard', confirm: true })
    const rd = await runArtifactDoc(h.ctx, { action: 'read', id } as never, tc(ids.carl))
    expect(rd.isError ? rd.text : '').toBe('')
    const s = rd.text + JSON.stringify(rd.structured)
    expect(s).toContain('shared/L1 1501.csv')
    expect(s).not.toContain('Secret plans')
  }, 60_000)
})
