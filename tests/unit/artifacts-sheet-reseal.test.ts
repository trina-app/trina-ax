// A sheet dashboard's file and history sealed again when its audience may widen (server/src/artifacts/sheet-reseal.ts;
// decision docs/decisions/20261215-sheet-dashboard-reseal.md). alice's dashboard is bound to a sheet in her own folder
// (only she opens it), so its versions keep the sheet's values. Each trigger below widens who reads the dashboard (or
// narrows who opens the sheet); afterwards the raw .tboard and every kept file version must hold no value of the sheet,
// every version must still open, and the change must make no audit row, notice, file event or share change.
// Triggers: a move into a wider folder, a move into a folder alice shared, a file share made, a file share widened, a
// folder share resumed, a folder share up the tree, a trash restore, and the sheet moved somewhere narrower.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { docRow, openDoc, versionsOf } from '../../server/src/artifacts/store'
import { resetSheetCache } from '../../server/src/artifacts/sheet-bind'
import { flushReseal, resealDashboards, resealPending, resetResealMemo } from '../../server/src/artifacts/sheet-reseal'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { fileSharesOf, newLinkId } from '../../server/src/files/shares'
import { TurnFiles } from '../../server/src/files/service'
import type { DashboardContent } from '../../server/src/artifacts/model'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'

setDefaultTimeout(60_000)

const CANARY = 'RESEAL-CANARY-4471'
let h: Harness
let owner: Client, alice: Client, bob: Client
let ids: Record<'alice' | 'bob' | 'carl', string>
let sheet = ''
const tc = (id: string) => ({ user: h.ctx.files.principal(id), turnId: null, files: new TurnFiles() })
const csv = (note: string) => `Name,Amount,Note\nPro,5,${note}\nBasic,3,x\n`
const abs = (rel: string) => path.join(h.ctx.files.fx.root, ...rel.split('/'))
const count = (sql: string) => (h.ctx.db.query(sql).get() as { n: number }).n

/** A dashboard of alice's in `folder` (her own Artifacts folder by default), bound to `file`, with two versions: v1 is a
 * kept file version, v2 the file. Both hold the sheet's values (only alice reads either). */
async function board(title: string, o: { folder?: string; file?: string } = {}): Promise<string> {
  const content: DashboardContent = { tiles: [
    { layout: 'kpi', w: 1, slots: { stat: { label: 'Pro units' } }, bind: { file: o.file ?? sheet, range: 'B2' } },
    { layout: 'table', w: 2, slots: { title: 'People' }, bind: { file: o.file ?? sheet, range: 'A1:C3' } },
  ] }
  const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title, content, ...(o.folder ? { place: o.folder } : {}) } as never, tc(ids.alice))
  if (r.isError) throw new Error(r.text)
  const id = (r.structured as { id: string }).id
  const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: 1, patch: [{ op: 'set', path: '/tiles/1/slots/title', value: 'People now' }] } as never, tc(ids.alice))
  if (e.isError) throw new Error(e.text)
  await flushReseal(h.ctx)
  return id
}
/** the bytes a reader of the raw file can get: the file and every kept file version of it */
function rawBytes(id: string): string[] {
  const p = docRow(h.ctx.db, id)!.path
  const fvs = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL').all(p) as { storage_path: string }[]
  return [fs.readFileSync(abs(p), 'utf8'), ...fvs.map((v) => fs.readFileSync(abs(v.storage_path), 'utf8'))]
}
function holdsValues(id: string) {
  const all = rawBytes(id)
  expect(all.length).toBeGreaterThanOrEqual(2)
  for (const b of all) expect(b).toContain(CANARY)
}
/** no hidden value in the file or any kept version; every version still opens (as alice) with its rows */
function sealed(id: string, versions = 2) {
  const all = rawBytes(id)
  expect(all.length).toBeGreaterThanOrEqual(2)
  for (const b of all) expect(b).not.toContain(CANARY)
  expect(versionsOf(h.ctx.db, id)).toHaveLength(versions)
  for (let v = 1; v <= versions; v++) {
    const o = openDoc(h.ctx, tc(ids.alice), id, v)
    expect(o.outside).toBe(false)
    expect(JSON.stringify(o.file.content)).not.toContain(CANARY)
    expect(JSON.stringify(o.file.content)).toContain('—')
  }
}
/** what the change must not touch: audit rows, notices, file events, share rows and grants */
const marks = () => [
  count('SELECT COUNT(*) AS n FROM audit_log'),
  count('SELECT COUNT(*) AS n FROM file_share_notices'),
  count('SELECT COUNT(*) AS n FROM file_events'),
  count("SELECT COUNT(*) AS n FROM file_shares WHERE state = 'live'"),
  count('SELECT COUNT(*) AS n FROM file_share_grants'),
  count('SELECT COUNT(*) AS n FROM file_shares WHERE paused_at IS NOT NULL'),
]
/** the waiting run, checked to have no side effect */
async function runQuietly() {
  expect(resealPending(h.ctx)).toBe(true)
  const before = marks()
  await flushReseal(h.ctx)
  expect(marks()).toEqual(before)
}

beforeAll(async () => {
  h = await harness('artifacts-sheet-reseal')
  registerBuiltInTemplates()
  owner = await withOwner(h)
  const al = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const c = await addMember(h, owner, { username: 'carl' })
  alice = al.client; bob = b.client
  ids = { alice: al.id, bob: b.id, carl: c.id }
  sheet = `users/${ids.alice}/Pay.csv`
  fs.mkdirSync(abs(`users/${ids.alice}`), { recursive: true })
  fs.writeFileSync(abs(sheet), csv(CANARY))
}, 120_000)
afterAll(() => h.close())

describe('each trigger seals the file and every version', () => {
  test('a move into a wider folder (shared/)', async () => {
    const id = await board('Moved wide')
    holdsValues(id)
    await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: 'shared/Moved wide.tboard', confirm: true })
    await runQuietly()
    sealed(id)
  })

  test('a rename into a folder of hers that she shared', async () => {
    const dir = `users/${ids.alice}/With bob`
    fs.mkdirSync(abs(dir), { recursive: true })
    const s = await alice.try('PUT', '/api/files/shares', { path: dir, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })
    expect(s.status).toBe(200)
    await flushReseal(h.ctx)
    const id = await board('Renamed in')
    holdsValues(id)
    await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: `${dir}/Renamed in.tboard`, confirm: true })
    await runQuietly()
    sealed(id)
  })

  test('a file share made on the dashboard; its share still opens for bob after the rewrite', async () => {
    const id = await board('Shared file')
    holdsValues(id)
    const s = await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, id)!.path, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })
    expect(s.status).toBe(200)
    await runQuietly()
    sealed(id)
    const p = await bob.try('GET', `/api/artifact-docs/${id}/pages`)
    expect(p.status).toBe(200)
    expect(JSON.stringify(p.body)).not.toContain(CANARY)
  })

  test('a file share widened (bob opens the sheet too; then carl is added)', async () => {
    const id = await board('Widened')
    expect((await alice.try('PUT', '/api/files/shares', { path: sheet, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })).status).toBe(200)
    expect((await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, id)!.path, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })).status).toBe(200)
    await flushReseal(h.ctx)
    // everyone who reads the dashboard opens the sheet: the values stay
    holdsValues(id)
    expect((await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, id)!.path, add: [{ subjectType: 'user', subjectId: ids.carl }], remove: [] })).status).toBe(200)
    await runQuietly()
    sealed(id)
    expect((await alice.try('PUT', '/api/files/shares', { path: sheet, add: [], remove: [{ subjectType: 'user', subjectId: ids.bob }] })).status).toBe(200)
    await flushReseal(h.ctx)
  })

  test('a folder share resumed', async () => {
    const dir = `users/${ids.alice}/Paused`
    const id = await board('Paused one', { folder: dir })
    // a paused folder share made without the app's change hook (as an old server left it)
    const sid = newLinkId()
    const at = new Date().toISOString()
    const st = fs.statSync(abs(dir))
    h.ctx.db.query("INSERT INTO file_shares (id, path, ino, dev, owner_id, state, created_by, created_at, kind, paused_at) VALUES (?,?,?,?,?,'live',?,?,'folder',?)").run(sid, dir, st.ino, st.dev, ids.alice, ids.alice, at, at)
    h.ctx.db.query("INSERT INTO file_share_grants (share_id, subject_type, subject_id, role, granted_by, granted_at, via) VALUES (?,'user',?,'view',?,?,'dialog')").run(sid, ids.bob, ids.alice, at)
    expect(resealPending(h.ctx)).toBe(false)
    holdsValues(id)
    const r = await alice.try('PUT', '/api/files/shares', { path: dir, add: [], remove: [], resume: true })
    expect(r.status).toBe(200)
    expect(h.ctx.db.query('SELECT paused_at FROM file_shares WHERE id = ?').get(sid)).toEqual({ paused_at: null })
    await flushReseal(h.ctx)
    sealed(id)
  })

  test('a folder share up the tree', async () => {
    const top = `users/${ids.alice}/Reports`
    const id = await board('Deep', { folder: `${top}/Q4/Sales` })
    holdsValues(id)
    expect((await alice.try('PUT', '/api/files/shares', { path: top, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })).status).toBe(200)
    await runQuietly()
    sealed(id)
  })

  test('a trash restore (its folder was shared while it was in the trash)', async () => {
    const dir = `users/${ids.alice}/Binned`
    const id = await board('Binned', { folder: dir })
    holdsValues(id)
    const from = docRow(h.ctx.db, id)!.path
    const del = await alice.call('DELETE', `/api/files?path=${encodeURIComponent(from)}`)
    expect(del.trashId).toBeTruthy()
    expect((await alice.try('PUT', '/api/files/shares', { path: dir, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })).status).toBe(200)
    // a trashed dashboard is not touched (nobody reads it there)
    await flushReseal(h.ctx)
    const back = await alice.try('POST', `/api/files/trash/${del.trashId}/restore?confirm=1`, {})
    expect(back.status).toBe(200)
    expect(docRow(h.ctx.db, id)!.state).toBe('live')
    await runQuietly()
    sealed(id)
  })

  test('the sheet moved somewhere narrower', async () => {
    const wide = "shared/Wide.csv"
    fs.writeFileSync(abs(wide), csv(CANARY))
    const id = await board('Wide sheet', { file: wide })
    await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: 'shared/Wide sheet.tboard', confirm: true })
    await flushReseal(h.ctx)
    // everyone reads both: the values stay
    holdsValues(id)
    await alice.call('POST', '/api/files/move', { from: wide, to: `users/${ids.alice}/Narrow.csv`, confirm: true })
    await runQuietly()
    sealed(id)
  })
})

describe('the run itself', () => {
  test('idempotent: a second run writes nothing', async () => {
    const id = await board('Twice')
    await alice.call('POST', '/api/files/move', { from: docRow(h.ctx.db, id)!.path, to: 'shared/Twice.tboard', confirm: true })
    await flushReseal(h.ctx)
    sealed(id)
    const before = rawBytes(id)
    const shas = versionsOf(h.ctx.db, id).map((v) => v.sha256)
    resetResealMemo()
    const r = resealDashboards(h.ctx)
    expect(r).toEqual({ docs: 0, files: 0, versions: 0 })
    expect(rawBytes(id)).toEqual(before)
    expect(versionsOf(h.ctx.db, id).map((v) => v.sha256)).toEqual(shas)
  })

  test('an error deciding the readers fails closed: every bound slot a stand-in', async () => {
    const id = await board('Failing')
    holdsValues(id)
    const shares = fileSharesOf(h.ctx)
    const orig = shares.pinCheck
    shares.pinCheck = () => { throw new Error('boom') }
    try { resealDashboards(h.ctx, { under: docRow(h.ctx.db, id)!.path }) } finally { shares.pinCheck = orig }
    sealed(id)
  })

  test('the values come back: on open for whoever opens the sheet, and in the file at their next save', async () => {
    const id = await board('Comes back')
    const s = await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, id)!.path, add: [{ subjectType: 'user', subjectId: ids.bob }], remove: [] })
    expect(s.status).toBe(200)
    await flushReseal(h.ctx)
    sealed(id)
    resetSheetCache()
    const p = await alice.try('GET', `/api/artifact-docs/${id}/pages`)
    expect(p.status).toBe(200)
    expect(JSON.stringify(p.body)).toContain(CANARY)
    // bob's share taken back: alice's next save keeps the values again
    expect((await alice.try('PUT', '/api/files/shares', { path: docRow(h.ctx.db, id)!.path, add: [], remove: [{ subjectType: 'user', subjectId: ids.bob }] })).status).toBe(200)
    await flushReseal(h.ctx)
    const o = openDoc(h.ctx, tc(ids.alice), id)
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: o.latest, patch: [{ op: 'set', path: '/tiles/1/slots/title', value: 'Back' }] } as never, tc(ids.alice))
    expect(e.isError).toBeFalsy()
    expect(fs.readFileSync(abs(docRow(h.ctx.db, id)!.path), 'utf8')).toContain(CANARY)
  })

  test('a dashboard with no binding is never rewritten', async () => {
    const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Plain', content: { tiles: [{ layout: 'kpi', w: 1, slots: { stat: { label: 'Units', value: 5 } } }] } } as never, tc(ids.alice))
    expect(r.isError).toBeFalsy()
    const id = (r.structured as { id: string }).id
    const p = docRow(h.ctx.db, id)!.path
    const before = crypto.createHash('sha256').update(fs.readFileSync(abs(p))).digest('hex')
    await alice.call('POST', '/api/files/move', { from: p, to: 'shared/Plain.tboard', confirm: true })
    await flushReseal(h.ctx)
    expect(crypto.createHash('sha256').update(fs.readFileSync(abs(docRow(h.ctx.db, id)!.path))).digest('hex')).toBe(before)
  })
})
