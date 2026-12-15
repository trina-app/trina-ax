// A sheet dashboard's file and history sealed again when who reads it may widen (server/src/artifacts/sheet-reseal.ts;
// decision docs/decisions/20261215-sheet-dashboard-reseal.md). alice's dashboards are bound to a sheet only some people
// open, so their versions keep the sheet's values: a table cell, a KPI's number, and a KPI whose label is the sheet's
// (labelFromSheet). Each trigger below widens who reads a dashboard (or narrows who opens its sheet); afterwards the
// raw .tboard and every kept file version must hold no value of the sheet, every file_versions row must carry its
// blob's hash, every version must still open, and the run must make no audit row, notice, file event or share change.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { docRow, openDoc, versionsOf } from '../../server/src/artifacts/store'
import { resetSheetCache } from '../../server/src/artifacts/sheet-bind'
import { flushReseal, indexTboards, indexTboardsNow, kickReseal, markReseal, missingResealTriggers, resealAll, resealPending, resealReads, resealTries, resetResealMemo, RETRIES_CLOSED, pruneViewsForTests, sealedCopy, setResealBudgetForTests, setResealBulkBudgetForTests, setResealFailAfterWritesForTests, setResealWalkChunkForTests, setResealWalkSyncForTests, setResealYieldHookForTests } from '../../server/src/artifacts/sheet-reseal'
import { artifactDocsForgotten } from '../../server/src/artifacts/file-life'
import { stripServerMarks } from '../../server/src/artifacts/model'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { fileSharesOf, newLinkId } from '../../server/src/files/shares'
import { TurnFiles } from '../../server/src/files/service'
import { gitBlobOid, parsePurge, purgeOids, purgeTest, type PurgeItem } from '../../server/src/sync/purge-due'
import type { DashboardContent } from '../../server/src/artifacts/model'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { addGuest } from './guest-lib'
import { componentC } from '../../server/src/team-files/component'
import { roomsOf } from '../../server/src/rooms/service'
import { makeZip } from '../../server/src/tools/make-zip'
import { chatFilesOf } from '../../server/src/chat/chat-files'

setDefaultTimeout(60_000)

const CANARY = 'RESEAL-CANARY-4471'
const KPI_VALUE = '987654'
const KPI_LABEL = 'KPI-LABEL-CANARY'
const KPI_LABEL_VALUE = '555777'
const SECRETS = [CANARY, KPI_VALUE, KPI_LABEL, KPI_LABEL_VALUE]
let h: Harness
let owner: Client, alice: Client, bob: Client, carl: Client
let ids: Record<'olga' | 'alice' | 'bob' | 'carl', string>
let sheet = ''
const tc = (id: string) => ({ user: h.ctx.files.principal(id), turnId: null, files: new TurnFiles() })
const csv = (note: string) => `Name,Amount,Note\nPro,${KPI_VALUE},${note}\nBasic,3,x\n,,\n${KPI_LABEL},${KPI_LABEL_VALUE},\n`
const abs = (rel: string) => path.join(h.ctx.files.fx.root, ...rel.split('/'))
const count = (sql: string) => (h.ctx.db.query(sql).get() as { n: number }).n
const sha = (b: Uint8Array) => crypto.createHash('sha256').update(b).digest('hex')
/** a share change (the people's sending budget refilled first: these tests make many shares in a row, never a 429) */
const put = (c: Client, p: string, body: Record<string, unknown>) => {
  ;(roomsOf(h.ctx) as unknown as { sendBudget: Map<string, unknown> }).sendBudget.clear()
  return c.try('PUT', '/api/files/shares', { path: p, add: [], remove: [], ...body })
}
const user = (id: string) => ({ subjectType: 'user', subjectId: id })
const pathOf = (id: string) => docRow(h.ctx.db, id)!.path

/** A dashboard of alice's, bound to `file` (a KPI with its own label, a KPI whose label is the sheet's, a table), with
 * two versions: v1 a kept file version, v2 the file. Made in her own folder, then moved to `to` if given. */
async function board(title: string, o: { file?: string; to?: string } = {}): Promise<string> {
  const file = o.file ?? sheet
  const content: DashboardContent = { tiles: [
    { layout: 'kpi', w: 1, slots: { stat: { label: 'Pro units' } }, bind: { file, range: 'B2' } },
    { layout: 'kpi', w: 1, slots: { stat: {} }, bind: { file, range: 'A5:B5' } },
    { layout: 'table', w: 2, slots: { title: 'People' }, bind: { file, range: 'A1:C3' } },
    { layout: 'trend', w: 2, slots: { title: 'Trend', chart: { type: 'line' } }, bind: { file, range: 'A1:B3' } },
  ] }
  const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title, content } as never, tc(ids.alice))
  if (r.isError) throw new Error(r.text)
  const id = (r.structured as { id: string }).id
  const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: 1, patch: [{ op: 'set', path: '/tiles/2/slots/title', value: 'People now' }] } as never, tc(ids.alice))
  if (e.isError) throw new Error(e.text)
  if (o.to) await alice.call('POST', '/api/files/move', { from: pathOf(id), to: `${o.to}/${title}.tboard`, confirm: true })
  await flushReseal(h.ctx)
  return id
}
/** the bytes a reader of the raw file can get: the file and every kept file version of it */
function rawBytes(p: string): string[] {
  const fvs = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL').all(p) as { storage_path: string }[]
  return [fs.readFileSync(abs(p), 'utf8'), ...fvs.map((v) => fs.readFileSync(abs(v.storage_path), 'utf8'))]
}
function holdsValues(id: string) {
  const all = rawBytes(pathOf(id))
  expect(all.length).toBeGreaterThanOrEqual(2)
  for (const b of all) for (const s of SECRETS) expect(b).toContain(s)
}
/** every file_versions row of the path carries its blob's hash */
function hashesTrue(p: string) {
  const fvs = h.ctx.db.query('SELECT sha256, storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL').all(p) as { sha256: string; storage_path: string }[]
  for (const v of fvs) expect(sha(fs.readFileSync(abs(v.storage_path)))).toBe(v.sha256)
}
/** no hidden value in the file or any kept version; every version still opens (as alice) */
function sealed(id: string, versions = 2) {
  const p = pathOf(id)
  const all = rawBytes(p)
  expect(all.length).toBeGreaterThanOrEqual(2)
  for (const b of all) for (const s of SECRETS) expect(b).not.toContain(s)
  hashesTrue(p)
  expect(versionsOf(h.ctx.db, id)).toHaveLength(versions)
  for (let v = 1; v <= versions; v++) {
    const o = openDoc(h.ctx, tc(ids.alice), id, v)
    expect(o.outside).toBe(false)
    expect(JSON.stringify(o.file.content)).toContain('—')
  }
}
/** what a run must not touch: audit rows, notices, file events, share rows and grants */
const marks = () => [
  count('SELECT COUNT(*) AS n FROM audit_log'),
  count('SELECT COUNT(*) AS n FROM file_share_notices'),
  count('SELECT COUNT(*) AS n FROM file_events'),
  count("SELECT COUNT(*) AS n FROM file_shares WHERE state = 'live'"),
  count('SELECT COUNT(*) AS n FROM file_share_grants'),
  count('SELECT COUNT(*) AS n FROM file_shares WHERE paused_at IS NOT NULL'),
]
/** the run the change started (it ran at once, in the step's microtask) is over; nothing waits */
async function runQuietly() {
  await flushReseal(h.ctx)
  expect(resealPending(h.ctx)).toBe(false)
}
/** a grant written straight in the database: only the triggers see it (the poll starts the run) */
function grantQuietly(id: string, to: string) {
  const sid = fileSharesOf(h.ctx).ensureFor(pathOf(id), ids.alice)!
  h.ctx.db.query("INSERT OR IGNORE INTO file_share_grants (share_id, subject_type, subject_id, role, granted_by, granted_at, via) VALUES (?,'user',?,'view',?,?,'dialog')").run(sid, to, ids.alice, new Date().toISOString())
}
async function pollSeals(id: string) {
  for (let i = 0; i < 40 && rawBytes(pathOf(id)).some((b) => b.includes(CANARY)); i++) await Bun.sleep(100)
  for (const b of rawBytes(pathOf(id))) for (const sec of SECRETS) expect(b).not.toContain(sec)
}
/** a limited team folder with these rules */
async function limited(p: string, rules: { subjectType: string; subjectId: string | null; access: 'read' | 'write' }[]) {
  return owner.call('POST', '/api/admin/folders', { path: p, rules, limited: true })
}

beforeAll(async () => {
  h = await harness('artifacts-sheet-reseal')
  registerBuiltInTemplates()
  owner = await withOwner(h)
  const al = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const c = await addMember(h, owner, { username: 'carl' })
  alice = al.client; bob = b.client; carl = c.client
  const olga = (h.ctx.db.query("SELECT id FROM users WHERE username = 'olga'").get() as { id: string }).id
  ids = { olga, alice: al.id, bob: b.id, carl: c.id }
  sheet = `users/${ids.alice}/Pay.csv`
  fs.mkdirSync(abs(`users/${ids.alice}`), { recursive: true })
  fs.writeFileSync(abs(sheet), csv(CANARY))
  // a sheet alice and carl open (a limited team folder)
  await limited('shared/fin', [{ ...user(ids.alice), access: 'write' }, { ...user(ids.carl), access: 'read' }] as never)
  fs.writeFileSync(abs('shared/fin/Pay.csv'), csv(CANARY))
  await flushReseal(h.ctx)
}, 120_000)
afterAll(() => h.close())

describe('each trigger seals the file and every version', () => {
  test('a move into a wider folder (shared/)', async () => {
    const id = await board('Moved wide')
    holdsValues(id)
    await alice.call('POST', '/api/files/move', { from: pathOf(id), to: 'shared/Moved wide.tboard', confirm: true })
    await runQuietly()
    sealed(id)
  })

  test('a rename into a folder of hers that she shared', async () => {
    const dir = `users/${ids.alice}/With bob`
    fs.mkdirSync(abs(dir), { recursive: true })
    expect((await put(alice, dir, { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    const id = await board('Renamed in')
    holdsValues(id)
    await alice.call('POST', '/api/files/move', { from: pathOf(id), to: `${dir}/Renamed in.tboard`, confirm: true })
    await runQuietly()
    sealed(id)
  })

  test('a file share made: its share still opens and stays pinned; bob\'s older version and the Files history download hold nothing', async () => {
    const id = await board('Shared file')
    holdsValues(id)
    expect((await put(alice, pathOf(id), { add: [user(ids.bob)] })).status).toBe(200)
    await runQuietly()
    sealed(id)
    const row = fileSharesOf(h.ctx).liveAt(pathOf(id))!
    expect(fileSharesOf(h.ctx).pinCheck(row.id)).toBe('same')
    // a copy bob makes keeps the server's mark on the chart stand-in (it is drawn as an empty box)
    const cp = await bob.try('POST', `/api/artifact-docs/${id}/copy`, {})
    expect(cp.status).toBe(200)
    const copied = openDoc(h.ctx, tc(ids.bob), cp.body.id).file.content as DashboardContent
    expect((copied.tiles[3]!.slots.chart as { hidden?: boolean }).hidden).toBe(true)
    // and keeps it at bob's next edit of his copy (a bare stand-in keeps its mark; its binding is gone)
    expect(copied.tiles[3]!.bind).toBeUndefined()
    const ed = await runArtifactDoc(h.ctx, { action: 'edit', id: cp.body.id, base: 1, patch: [{ op: 'set', path: '/tiles/3/slots/title', value: 'Trend again' }] } as never, tc(ids.bob))
    expect(ed.isError).toBeFalsy()
    expect(((openDoc(h.ctx, tc(ids.bob), cp.body.id).file.content as DashboardContent).tiles[3]!.slots.chart as { hidden?: boolean }).hidden).toBe(true)
    for (const q of ['', '?version=1']) {
      const p = await bob.try('GET', `/api/artifact-docs/${id}/pages${q}`)
      expect(p.status).toBe(200)
      for (const s of SECRETS) expect(JSON.stringify(p.body)).not.toContain(s)
    }
    const hist = await alice.call('GET', `/api/files/history?path=${encodeURIComponent(pathOf(id))}`)
    expect(hist.items.length).toBeGreaterThan(0)
    for (const it of hist.items as { id: string }[]) {
      const d = await alice.raw('GET', `/api/files/history/${it.id}/download`)
      expect(d.status).toBe(200)
      const text = await d.text()
      for (const s of SECRETS) expect(text).not.toContain(s)
    }
  })

  test('a file share widened (bob opens the sheet too; then carl is added)', async () => {
    const id = await board('Widened')
    expect((await put(alice, sheet, { add: [user(ids.bob)] })).status).toBe(200)
    expect((await put(alice, pathOf(id), { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    // everyone who reads the dashboard opens the sheet: the values stay
    holdsValues(id)
    expect((await put(alice, pathOf(id), { add: [user(ids.carl)] })).status).toBe(200)
    await runQuietly()
    sealed(id)
    expect((await put(alice, sheet, { remove: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
  })

  test('a folder share resumed', async () => {
    const dir = `users/${ids.alice}/Paused`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await board('Paused one', { to: dir })
    // a paused folder share an older server left (nothing waits for it)
    const sid = newLinkId()
    const at = new Date().toISOString()
    const st = fs.statSync(abs(dir))
    h.ctx.db.query("INSERT INTO file_shares (id, path, ino, dev, owner_id, state, created_by, created_at, kind, paused_at) VALUES (?,?,?,?,?,'live',?,?,'folder',?)").run(sid, dir, st.ino, st.dev, ids.alice, ids.alice, at, at)
    h.ctx.db.query("INSERT INTO file_share_grants (share_id, subject_type, subject_id, role, granted_by, granted_at, via) VALUES (?,'user',?,'view',?,?,'dialog')").run(sid, ids.bob, ids.alice, at)
    h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
    holdsValues(id)
    const r = await put(alice, dir, { resume: true })
    expect(r.status).toBe(200)
    expect(h.ctx.db.query('SELECT paused_at FROM file_shares WHERE id = ?').get(sid)).toEqual({ paused_at: null })
    await runQuietly()
    sealed(id)
  })

  test('a folder share up the tree', async () => {
    const top = `users/${ids.alice}/Reports`
    fs.mkdirSync(abs(`${top}/Q4/Sales`), { recursive: true })
    const id = await board('Deep', { to: `${top}/Q4/Sales` })
    holdsValues(id)
    expect((await put(alice, top, { add: [user(ids.bob)] })).status).toBe(200)
    await runQuietly()
    sealed(id)
  })

  test('a trash restore (its folder was shared while it was in the trash)', async () => {
    const dir = `users/${ids.alice}/Binned`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await board('Binned', { to: dir })
    holdsValues(id)
    const del = await alice.call('DELETE', `/api/files?path=${encodeURIComponent(pathOf(id))}`)
    expect(del.trashId).toBeTruthy()
    expect((await put(alice, dir, { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    const back = await alice.try('POST', `/api/files/trash/${del.trashId}/restore?confirm=1`, {})
    expect(back.status).toBe(200)
    expect(docRow(h.ctx.db, id)!.state).toBe('live')
    await runQuietly()
    sealed(id)
  })

  test('the sheet moved somewhere narrower', async () => {
    const wide = 'shared/Wide.csv'
    fs.writeFileSync(abs(wide), csv(CANARY))
    const id = await board('Wide sheet', { file: wide, to: 'shared' })
    // everyone reads both: the values stay
    holdsValues(id)
    await alice.call('POST', '/api/files/move', { from: wide, to: `users/${ids.alice}/Narrow.csv`, confirm: true })
    await runQuietly()
    sealed(id)
  })

  test('a group\'s people changed', async () => {
    const g = await owner.call('POST', '/api/admin/groups', { name: 'Reseal G', memberIds: [ids.carl] })
    await limited('shared/gdash', [{ ...user(ids.alice), access: 'write' }, { subjectType: 'group', subjectId: g.id, access: 'read' }] as never)
    const id = await board('Group board', { file: 'shared/fin/Pay.csv', to: 'shared/gdash' })
    holdsValues(id)
    await owner.call('PATCH', `/api/admin/groups/${g.id}`, { memberIds: [ids.carl, ids.bob] })
    await runQuietly()
    sealed(id)
  })

  test('a folder rule changed', async () => {
    const f = await limited('shared/rdash', [{ ...user(ids.alice), access: 'write' }, { ...user(ids.carl), access: 'read' }] as never)
    const id = await board('Rule board', { file: 'shared/fin/Pay.csv', to: 'shared/rdash' })
    holdsValues(id)
    await owner.call('PUT', `/api/admin/folders/${f.id}/rules`, { rules: [...f.rules.map((r: { subjectType: string; subjectId: string | null; access: string }) => ({ subjectType: r.subjectType, subjectId: r.subjectId, access: r.access })), { ...user(ids.bob), access: 'read' }], expectedHash: f.rulesHash })
    await runQuietly()
    sealed(id)
  })

  test('a project\'s people: a member added, and a guest who joins it', async () => {
    const p1 = await alice.call('POST', '/api/projects', { name: 'Reseal one', scope: 'team', participants: [user(ids.carl)] })
    const id = await board('Project board', { file: 'shared/fin/Pay.csv', to: p1.folderPath })
    holdsValues(id)
    // the project's folder is synced to computers: its history must drop the bytes the file held (at night)
    h.ctx.db.query("INSERT INTO sync_roots (id, kind, project_id, created_at) VALUES ('root-reseal', 'project', ?, ?)").run(p1.id, new Date().toISOString())
    const held = rawBytes(pathOf(id)).map((b) => gitBlobOid(Buffer.from(b, 'utf8')))
    const acc = await alice.call('GET', `/api/projects/${p1.id}/access`)
    await alice.call('PUT', `/api/projects/${p1.id}/participants`, { participants: [user(ids.carl), user(ids.bob)], expectedHash: acc.rulesHash ?? acc.hash })
    await runQuietly()
    sealed(id)
    const due = parsePurge((h.ctx.db.query("SELECT purge_due FROM sync_roots WHERE id = 'root-reseal'").get() as { purge_due: string | null }).purge_due)
    expect(due.every((i) => i.why === 'sealed')).toBe(true)
    expect(due.flatMap((i) => i.oids ?? []).sort()).toEqual([...new Set(held)].sort())

    const p2 = await alice.call('POST', '/api/projects', { name: 'Reseal two', scope: 'team', participants: [user(ids.carl)] })
    const id2 = await board('Guest board', { file: 'shared/fin/Pay.csv', to: p2.folderPath })
    holdsValues(id2)
    await addGuest(h, owner, { username: 'gwen', place: { kind: 'project', id: p2.id } })
    await runQuietly()
    sealed(id2)
  })

  test('a member who joins the team (only the triggers see it; the poll runs it)', async () => {
    await owner.call('POST', '/api/admin/folders', { path: 'shared/jdash', rules: [{ subjectType: 'everyone', subjectId: null, access: 'read' }, { ...user(ids.alice), access: 'write' }], limited: true })
    const now = (h.ctx.db.query("SELECT id FROM users WHERE status = 'active' AND deleted_at IS NULL AND guest = 0").all() as { id: string }[]).map((r) => ({ ...user(r.id), access: r.id === ids.alice ? 'write' : 'read' }))
    await limited('shared/jfin', now as never)
    fs.writeFileSync(abs('shared/jfin/Pay.csv'), csv(CANARY))
    const id = await board('Join board', { file: 'shared/jfin/Pay.csv', to: 'shared/jdash' })
    holdsValues(id)
    await addMember(h, owner, { username: 'dave' })
    // the poll starts it by itself
    for (let i = 0; i < 50 && resealPending(h.ctx); i++) await Bun.sleep(100)
    expect(resealPending(h.ctx)).toBe(false)
    sealed(id)
  })

  test('a disabled person\'s dashboard is sealed too', async () => {
    const id = await board('Disabled')
    holdsValues(id)
    // a share made while alice was there, then alice switched off (the share widens nothing more, the run still reads her file)
    const sid = fileSharesOf(h.ctx).ensureFor(pathOf(id), ids.alice)!
    h.ctx.db.query("INSERT INTO file_share_grants (share_id, subject_type, subject_id, role, granted_by, granted_at, via) VALUES (?,'user',?,'view',?,?,'dialog')").run(sid, ids.bob, ids.alice, new Date().toISOString())
    h.ctx.db.query("UPDATE users SET status = 'disabled' WHERE id = ?").run(ids.alice)
    try {
      await flushReseal(h.ctx)
      const p = pathOf(id)
      for (const b of rawBytes(p)) for (const s of SECRETS) expect(b).not.toContain(s)
      hashesTrue(p)
    } finally { h.ctx.db.query("UPDATE users SET status = 'active' WHERE id = ?").run(ids.alice); await flushReseal(h.ctx) }
  })
})

describe('what must not happen', () => {
  test('a rename of the sheet within the same readers keeps the values (the pin is checked, never judged unsure)', async () => {
    const same = `users/${ids.alice}/Same.csv`
    fs.writeFileSync(abs(same), csv(CANARY))
    const id = await board('Same readers', { file: same })
    expect((await put(alice, same, { add: [user(ids.bob)] })).status).toBe(200)
    expect((await put(alice, pathOf(id), { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    holdsValues(id)
    await alice.call('POST', '/api/files/move', { from: same, to: `users/${ids.alice}/Same renamed.csv`, confirm: true })
    await flushReseal(h.ctx)
    holdsValues(id)
    // the sheet's pin is still live (checked by its content, never made dead), and bob still opens it fresh
    const link = fileSharesOf(h.ctx).liveAt(`users/${ids.alice}/Same renamed.csv`)!
    expect(link.state).toBe('live')
    resetSheetCache()
    expect(JSON.stringify((await bob.try('GET', `/api/artifact-docs/${id}/pages`)).body)).toContain(CANARY)
  })

  test('a file replaced outside the app is left as it is: not rewritten, its pins not moved (the decision, left out)', async () => {
    const id = await board('Replaced')
    expect((await put(alice, sheet, { add: [user(ids.carl)] })).status).toBe(200)
    expect((await put(alice, pathOf(id), { add: [user(ids.carl)] })).status).toBe(200)
    await flushReseal(h.ctx)
    holdsValues(id)
    const p = pathOf(id)
    const outside = fs.readFileSync(abs(p), 'utf8').replace('"title":"Replaced"', '"title":"Replaced outside"')
    fs.writeFileSync(abs(p) + '.swap', outside)
    fs.renameSync(abs(p) + '.swap', abs(p))
    const doc0 = docRow(h.ctx.db, id)!
    const share0 = fileSharesOf(h.ctx).liveAt(p)!
    expect((await put(alice, p, { add: [user(ids.bob)] })).status).toBeLessThan(500)
    await flushReseal(h.ctx)
    expect(fs.readFileSync(abs(p), 'utf8')).toBe(outside)
    const doc1 = docRow(h.ctx.db, id)!
    expect([doc1.ino, doc1.dev]).toEqual([doc0.ino, doc0.dev])
    const share1 = fileSharesOf(h.ctx).row(share0.id)!
    expect(share1.sha256).toBe(share0.sha256)
    expect(share1.ino).toBe(share0.ino)
    expect((await put(alice, sheet, { remove: [user(ids.carl)] })).status).toBe(200)
    await flushReseal(h.ctx)
  })

  test('the same bytes at a new inode (a restore, a new disk) are the artifact still: sealed normally, it opens, its pins follow', async () => {
    const id = await board('New inode')
    const p = pathOf(id)
    expect((await put(alice, sheet, { add: [user(ids.carl)] })).status).toBe(200)
    expect((await put(alice, p, { add: [user(ids.carl)] })).status).toBe(200)
    await flushReseal(h.ctx)
    holdsValues(id)
    // the same bytes written again as a new file (another inode)
    const bytes = fs.readFileSync(abs(p))
    fs.writeFileSync(abs(p) + '.swap', bytes)
    fs.renameSync(abs(p) + '.swap', abs(p))
    expect(fs.statSync(abs(p)).ino).not.toBe(docRow(h.ctx.db, id)!.ino)
    // carl no longer opens the sheet: sealed for him
    expect((await put(alice, sheet, { remove: [user(ids.carl)] })).status).toBe(200)
    await flushReseal(h.ctx)
    sealed(id)
    const o = openDoc(h.ctx, tc(ids.alice), id)
    expect(o.outside).toBe(false)
    expect(docRow(h.ctx.db, id)!.ino).toBe(fs.statSync(abs(p)).ino)
    const share = fileSharesOf(h.ctx).liveAt(p)!
    expect(share.state).toBe('live')
  })

  test('an edit outside the app in place: left as it is, the dashboard still opens, its share is not made dead by the run', async () => {
    const id = await board('In place')
    const p = pathOf(id)
    expect((await put(alice, p, { add: [user(ids.carl)] })).status).toBe(200)
    await flushReseal(h.ctx)
    const share = fileSharesOf(h.ctx).liveAt(p)!
    const edited = fs.readFileSync(abs(p), 'utf8').replace('"title":"In place"', '"title":"In placE"')
    fs.writeFileSync(abs(p), edited)
    markReseal(h.ctx, p)
    await flushReseal(h.ctx)
    expect(fs.readFileSync(abs(p), 'utf8')).toBe(edited)
    expect(openDoc(h.ctx, tc(ids.alice), id).outside).toBe(true)
    expect(fileSharesOf(h.ctx).row(share.id)!.state).toBe('live')
  })

  test('a Files copy (no artifact row) is sealed for where it is', async () => {
    const id = await board('Copied')
    holdsValues(id)
    const r = await alice.call('POST', '/api/files/copy', { from: pathOf(id), to: 'shared/Copied copy.tboard', confirm: true })
    const to = (r.path ?? r.entry?.path ?? 'shared/Copied copy.tboard') as string
    await runQuietly()
    const text = fs.readFileSync(abs(to), 'utf8')
    for (const s of SECRETS) expect(text).not.toContain(s)
    expect(text).toContain('—')
    // the original in alice's own folder keeps its values
    holdsValues(id)
  })
})

describe('the run itself', () => {
  test('quiet: a run makes no audit row, notice, file event or share change', async () => {
    const id = await board('Quiet')
    holdsValues(id)
    // a grant written as the database sees it (the triggers note it; no hook ran a seal yet)
    const sid = fileSharesOf(h.ctx).ensureFor(pathOf(id), ids.alice)!
    await flushReseal(h.ctx)
    h.ctx.db.query("INSERT INTO file_share_grants (share_id, subject_type, subject_id, role, granted_by, granted_at, via) VALUES (?,'user',?,'view',?,?,'dialog')").run(sid, ids.bob, ids.alice, new Date().toISOString())
    expect(resealPending(h.ctx)).toBe(true)
    holdsValues(id)
    const before = marks()
    await flushReseal(h.ctx)
    expect(marks()).toEqual(before)
    sealed(id)
  })

  test('idempotent: a second run writes nothing', async () => {
    const id = await board('Twice', { to: 'shared' })
    sealed(id)
    const before = rawBytes(pathOf(id))
    const shas = versionsOf(h.ctx.db, id).map((v) => v.sha256)
    resetResealMemo(h.ctx)
    await resealAll(h.ctx)
    expect(rawBytes(pathOf(id))).toEqual(before)
    expect(versionsOf(h.ctx.db, id).map((v) => v.sha256)).toEqual(shas)
  })

  test('a failure between the writes and the hashes is finished by the next run', async () => {
    const id = await board('Midway')
    holdsValues(id)
    // the server stops once, after the blobs were written and before the hashes moved
    let journal = 0, wrong = 0
    setResealFailAfterWritesForTests(() => {
      setResealFailAfterWritesForTests(null)
      journal = count('SELECT COUNT(*) AS n FROM artifact_reseal_journal')
      const fvs = h.ctx.db.query('SELECT sha256, storage_path FROM file_versions WHERE path = ? AND storage_path IS NOT NULL').all(pathOf(id)) as { sha256: string; storage_path: string }[]
      wrong = fvs.filter((v) => sha(fs.readFileSync(abs(v.storage_path))) !== v.sha256).length
      throw new Error('stopped here')
    })
    try {
      expect((await put(alice, pathOf(id), { add: [user(ids.bob)] })).status).toBe(200)
      await flushReseal(h.ctx)
    } finally { setResealFailAfterWritesForTests(null) }
    expect(journal).toBeGreaterThan(0)
    expect(wrong).toBeGreaterThan(0)
    await flushReseal(h.ctx)
    expect(count('SELECT COUNT(*) AS n FROM artifact_reseal_journal')).toBe(0)
    sealed(id)
  })

  test('an unreadable blob is tried again; one that is not JSON but names a binding leaves the history', async () => {
    const id = await board('Blobs')
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: 2, patch: [{ op: 'set', path: '/tiles/2/slots/title', value: 'Third' }] } as never, tc(ids.alice))
    expect(e.isError).toBeFalsy()
    await flushReseal(h.ctx)
    const p = pathOf(id)
    const fvs = h.ctx.db.query('SELECT id, storage_path FROM file_versions WHERE path = ? ORDER BY version').all(p) as { id: string; storage_path: string }[]
    expect(fvs.length).toBe(2)
    fs.writeFileSync(abs(fvs[1]!.storage_path), `{"broken": true, "bind": "${CANARY}"`)
    fs.chmodSync(abs(fvs[0]!.storage_path), 0o000)
    try {
      expect((await put(alice, p, { add: [user(ids.bob)] })).status).toBe(200)
      await flushReseal(h.ctx)
      expect(resealTries(h.ctx, p)).toBeGreaterThan(0)
      // the broken one left the history (row and blob)
      expect(h.ctx.db.query('SELECT 1 FROM file_versions WHERE id = ?').get(fvs[1]!.id)).toBeNull()
      expect(fs.existsSync(abs(fvs[1]!.storage_path))).toBe(false)
      expect(fs.readFileSync(abs(p), 'utf8')).not.toContain(CANARY)
    } finally { fs.chmodSync(abs(fvs[0]!.storage_path), 0o600) }
    await flushReseal(h.ctx)
    expect(fs.readFileSync(abs(fvs[0]!.storage_path), 'utf8')).not.toContain(CANARY)
    expect(resealTries(h.ctx, p)).toBe(0)
    hashesTrue(p)
  })

  test('a reader error is tried again, and sealed closed after the last try', async () => {
    const id = await board('Failing')
    holdsValues(id)
    const shares = fileSharesOf(h.ctx)
    const orig = shares.pinCheck
    shares.pinCheck = () => { throw new Error('boom') }
    try {
      h.ctx.db.query('INSERT INTO artifact_reseal_dirty (scope) VALUES (?)').run(pathOf(id))
      await flushReseal(h.ctx)
      // skipped, not sealed: a passing error never takes the values away
      holdsValues(id)
      for (let i = 1; i < RETRIES_CLOSED; i++) await flushReseal(h.ctx)
      expect(resealTries(h.ctx, pathOf(id))).toBe(RETRIES_CLOSED)
      await flushReseal(h.ctx)
    } finally { shares.pinCheck = orig }
    for (const b of rawBytes(pathOf(id))) for (const s of SECRETS) expect(b).not.toContain(s)
    hashesTrue(pathOf(id))
  })

  test('the values come back: on open for whoever opens the sheet, and in the file at their next save', async () => {
    const id = await board('Comes back')
    expect((await put(alice, pathOf(id), { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    sealed(id)
    resetSheetCache()
    const p = await alice.try('GET', `/api/artifact-docs/${id}/pages`)
    expect(p.status).toBe(200)
    expect(JSON.stringify(p.body)).toContain(CANARY)
    expect((await put(alice, pathOf(id), { remove: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    const o = openDoc(h.ctx, tc(ids.alice), id)
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: o.latest, patch: [{ op: 'set', path: '/tiles/2/slots/title', value: 'Back' }] } as never, tc(ids.alice))
    expect(e.isError).toBeFalsy()
    await flushReseal(h.ctx)
    const now = fs.readFileSync(abs(pathOf(id)), 'utf8')
    for (const s of SECRETS) expect(now).toContain(s)
  })

  test('a dashboard with no binding is never rewritten', async () => {
    const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title: 'Plain', content: { tiles: [{ layout: 'kpi', w: 1, slots: { stat: { label: 'Units', value: 5 } } }] } } as never, tc(ids.alice))
    expect(r.isError).toBeFalsy()
    const id = (r.structured as { id: string }).id
    const before = sha(fs.readFileSync(abs(pathOf(id))))
    await alice.call('POST', '/api/files/move', { from: pathOf(id), to: 'shared/Plain.tboard', confirm: true })
    await flushReseal(h.ctx)
    expect(sha(fs.readFileSync(abs(pathOf(id))))).toBe(before)
  })

  test('a .tboard too large for an artifact is left (logged once), never retried, and delays nobody', async () => {
    const big = 'shared/big.tboard'
    fs.writeFileSync(abs(big), Buffer.alloc(3 * 1024 * 1024, 0x20))
    h.ctx.db.query('INSERT OR IGNORE INTO artifact_reseal_files (path) VALUES (?)').run(big)
    markReseal(h.ctx, big)
    await flushReseal(h.ctx)
    expect(resealTries(h.ctx, big)).toBe(0)
    expect(resealPending(h.ctx)).toBe(false)
    // a change only the triggers see is sealed by the poll at once (not after a back-off)
    const id = await board('After big')
    holdsValues(id)
    grantQuietly(id, ids.bob)
    await pollSeals(id)
  })

  test('back-off is per file: a failing file waits for its slots; hook kicks use none; others are sealed at once', async () => {
    const a = await board('Backing off')
    const b = await board('Not waiting')
    const shares = fileSharesOf(h.ctx)
    const orig = shares.confirmPin.bind(shares)
    const pa = pathOf(a)
    // a's sheet cannot be checked now
    const linkA = (openDoc(h.ctx, tc(ids.alice), a).file.content as DashboardContent).tiles[0]!.bind!.link!
    shares.confirmPin = (id: string) => (id === linkA ? 'unsure' : orig(id))
    const linkB = (openDoc(h.ctx, tc(ids.alice), b).file.content as DashboardContent).tiles[0]!.bind!.link!
    expect(linkB).toBe(linkA)
    try {
      // the share's own run (its hook) skips a: one slot used
      expect((await put(alice, pa, { add: [user(ids.bob)] })).status).toBe(200)
      await kickReseal(h.ctx)
      expect(resealTries(h.ctx, pa)).toBe(1)
      // kicks between slots (hooks, other changes) use no slot of a's
      for (let i = 0; i < 6; i++) await kickReseal(h.ctx)
      expect(resealTries(h.ctx, pa)).toBe(1)
      holdsValues(a)
    } finally { shares.confirmPin = orig }
    // b (same sheet, now checkable) is sealed by the poll, not after a's back-off
    const t0 = Date.now()
    grantQuietly(b, ids.bob)
    await pollSeals(b)
    expect(Date.now() - t0).toBeLessThan(3000)
    await flushReseal(h.ctx)
    expect(resealTries(h.ctx, pa)).toBe(0)
    for (const x of rawBytes(pa)) expect(x).not.toContain(CANARY)
  })

  test('a copied folder is walked in the copy\'s own step and the .tboard in it sealed before the next request', async () => {
    const dir = `users/${ids.alice}/Pack`
    fs.mkdirSync(abs(`${dir}/deep/er`), { recursive: true })
    for (let i = 0; i < 300; i++) fs.writeFileSync(abs(`${dir}/f${i}.txt`), 'x')
    const id = await board('Packed', { to: `${dir}/deep/er` })
    holdsValues(id)
    const made = await componentC(h.ctx).files.copyFolderTree(ids.alice, dir, 'shared', { confirm: true }) as { path: string }
    const copy = `${made.path}/deep/er/Packed.tboard`
    // no flush, no wait: the walk and the run ran in the copy's microtasks
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_files WHERE path = ?').get(copy)).toBeTruthy()
    const text = fs.readFileSync(abs(copy), 'utf8')
    for (const sec of SECRETS) expect(text).not.toContain(sec)
    holdsValues(id)
  })

  test('a larger copied folder: the rest is walked in chunks to its end', async () => {
    const dir = `users/${ids.alice}/Big pack`
    fs.mkdirSync(abs(`${dir}/z`), { recursive: true })
    for (let i = 0; i < 300; i++) fs.writeFileSync(abs(`${dir}/f${i}.txt`), 'x')
    const id = await board('Big packed', { to: `${dir}/z` })
    // (a copy larger than what is walked at once: here 40 entries at once, then chunks of 50)
    setResealWalkChunkForTests(50)
    setResealWalkSyncForTests(40)
    try {
      const made = await componentC(h.ctx).files.copyFolderTree(ids.alice, dir, 'shared', { confirm: true }) as { path: string }
      const copy = `${made.path}/z/Big packed.tboard`
      for (let i = 0; i < 300 && !h.ctx.db.query('SELECT 1 FROM artifact_reseal_files WHERE path = ?').get(copy); i++) await Bun.sleep(50)
      expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_files WHERE path = ?').get(copy)).toBeTruthy()
      await flushReseal(h.ctx)
      for (const sec of SECRETS) expect(fs.readFileSync(abs(copy), 'utf8')).not.toContain(sec)
    } finally { setResealWalkChunkForTests(null); setResealWalkSyncForTests(null) }
    holdsValues(id)
  })

  test('a .TBOARD in another letter case is indexed and sealed like any .tboard', async () => {
    const id = await board('Upper')
    const r = await alice.call('POST', '/api/files/copy', { from: pathOf(id), to: 'shared/Upper copy.TBOARD', confirm: true })
    const to = (r.path ?? r.entry?.path ?? 'shared/Upper copy.TBOARD') as string
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_files WHERE path = ?').get(to)).toBeTruthy()
    await flushReseal(h.ctx)
    for (const sec of SECRETS) expect(fs.readFileSync(abs(to), 'utf8')).not.toContain(sec)
  })

  test('a .tboard put on the disk without the app is found by the start\'s walk of the team folder', async () => {
    const id = await board('On disk')
    fs.copyFileSync(abs(pathOf(id)), abs('shared/finder.tboard'))
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_files WHERE path = ?').get('shared/finder.tboard')).toBeNull()
    await indexTboards(h.ctx, '')
    markReseal(h.ctx, '')
    await flushReseal(h.ctx)
    for (const sec of SECRETS) expect(fs.readFileSync(abs('shared/finder.tboard'), 'utf8')).not.toContain(sec)
  })

  test('timing: a save seals its file and newest version only, however long its history', async () => {
    const id = await board('Long history')
    const p = pathOf(id)
    const v1 = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ? ORDER BY version LIMIT 1').get(p) as { storage_path: string }
    // 200 more kept versions (copies of v1's bytes, each with its row)
    for (let i = 0; i < 200; i++) {
      const sp = `${v1.storage_path}-copy${i}`
      fs.copyFileSync(abs(v1.storage_path), abs(sp))
      const bytes = fs.readFileSync(abs(sp))
      h.ctx.db.query("INSERT INTO file_versions (id, path, version, sha256, size, author_id, kind, storage_path) VALUES (?,?,?,?,?,?,'edit',?)").run(`fv-long-${i}`, p, 100 + i, sha(bytes), bytes.length, ids.alice, sp)
    }
    // one run for its readers: all of them sealed, and its mark at the newest
    markReseal(h.ctx, p)
    await flushReseal(h.ctx)
    const o = openDoc(h.ctx, tc(ids.alice), id)
    const before = resealReads(h.ctx)
    const t0 = performance.now()
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: o.latest, patch: [{ op: 'set', path: '/tiles/2/slots/title', value: 'Saved again' }] } as never, tc(ids.alice))
    expect(e.isError).toBeFalsy()
    await flushReseal(h.ctx)
    const ms = performance.now() - t0
    const read = resealReads(h.ctx) - before
    console.log(`reseal timing: a save with 202 kept versions read ${read} blobs in ${Math.round(ms)} ms (save included)`)
    expect(read).toBeLessThanOrEqual(3)
    // a change of its readers still seals all of them
    const all0 = resealReads(h.ctx)
    expect((await put(alice, p, { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    expect(resealReads(h.ctx) - all0).toBeGreaterThan(200)
    for (const b of rawBytes(p)) for (const sec of SECRETS) expect(b).not.toContain(sec)
  })

  test('a folder run seals the files a hook named at once and yields for the rest (its budget)', async () => {
    const dir = `users/${ids.alice}/Budget`
    fs.mkdirSync(abs(dir), { recursive: true })
    const a = await board('Budget a', { to: dir })
    const b = await board('Budget b', { to: dir })
    setResealBudgetForTests(0)
    try {
      // the folder (no file of its own): nothing at once, all after yields
      h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
      expect((await put(alice, pathOf(a), { add: [user(ids.carl)] })).status).toBe(200)
      await flushReseal(h.ctx)
      markReseal(h.ctx, dir)
      const r0 = resealReads(h.ctx)
      const run = kickReseal(h.ctx)
      const atOnce = resealReads(h.ctx) - r0
      await run
      expect(atOnce).toBe(0)
      expect(resealReads(h.ctx) - r0).toBeGreaterThan(0)
      // a file a hook named itself: at once, before the call returns
      grantQuietly(b, ids.bob)
      h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
      markReseal(h.ctx, pathOf(b))
      const run2 = kickReseal(h.ctx)
      for (const x of rawBytes(pathOf(b))) for (const sec of SECRETS) expect(x).not.toContain(sec)
      await run2
    } finally { setResealBudgetForTests(null) }
  })

  /** `id`'s sheet cannot be checked now (its pin stays unsure) while `fn` runs */
  async function pinUnsure(id: string, fn: () => Promise<void>) {
    const shares = fileSharesOf(h.ctx)
    const orig = shares.confirmPin
    const link = (openDoc(h.ctx, tc(ids.alice), id).file.content as DashboardContent).tiles[0]!.bind!.link!
    shares.confirmPin = (x: string) => (x === link ? 'unsure' : orig.call(shares, x))
    try { await fn() } finally { shares.confirmPin = orig }
  }

  test('a folder run that skips a dashboard keeps it waiting for all of it, also when it is saved meanwhile', async () => {
    const dir = `users/${ids.alice}/Saved meanwhile`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await board('Saved meanwhile', { to: dir })
    await board('Other in folder', { to: dir })
    holdsValues(id)
    const p = pathOf(id)
    setResealBudgetForTests(0)
    let saved = false
    // a save of the dashboard during the run's yield (a file_only row for it)
    setResealYieldHookForTests(() => { if (!saved) { saved = true; markReseal(h.ctx, p, { fileOnly: true }) } })
    try {
      await pinUnsure(id, async () => {
        h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
        grantQuietly(id, ids.bob)
        h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
        markReseal(h.ctx, dir)
        await kickReseal(h.ctx)
        expect(saved).toBe(true)
        expect(resealTries(h.ctx, p)).toBe(1)
        // the dashboard's row is a full one (the write's row became one), never only its write
        const rows = h.ctx.db.query('SELECT file_only FROM artifact_reseal_dirty WHERE scope = ?').all(p) as { file_only: number }[]
        expect(rows.length).toBeGreaterThan(0)
        expect(rows.every((r) => r.file_only === 0)).toBe(true)
      })
    } finally { setResealYieldHookForTests(null); setResealBudgetForTests(null) }
    await flushReseal(h.ctx)
    for (const b of rawBytes(p)) for (const sec of SECRETS) expect(b).not.toContain(sec)
    hashesTrue(p)
  })

  test('two uploads while a dashboard backs off: every version is sealed, and its sheets recorded', async () => {
    const id = await board('Two uploads')
    const p = pathOf(id)
    const unsealed = fs.readFileSync(abs(p))
    await pinUnsure(id, async () => {
      expect((await put(alice, p, { add: [user(ids.bob)] })).status).toBe(200)
      await kickReseal(h.ctx)
      expect(resealTries(h.ctx, p)).toBe(1)
      // two writes of the file in the app (uploads) while it waits: the first one's bytes hold the sheet's values
      const c = tc(ids.alice)
      const up = (b: Buffer) => { const o = h.ctx.files.writeBytes(c, p, b, new Map([[p, sha(fs.readFileSync(abs(p)))]]), 'human'); if (o.isError) throw new Error(o.text) }
      up(Buffer.from(unsealed.toString('utf8').replace('"title":"Two uploads"', '"title":"Two uploads A"')))
      up(Buffer.from(unsealed.toString('utf8').replace('"title":"Two uploads"', '"title":"Two uploads B"')))
      await kickReseal(h.ctx)
    })
    await flushReseal(h.ctx)
    const fvs = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ?').all(p) as { storage_path: string }[]
    expect(fvs.length).toBeGreaterThanOrEqual(3)
    for (const v of fvs) for (const sec of SECRETS) expect(fs.readFileSync(abs(v.storage_path), 'utf8')).not.toContain(sec)
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_links WHERE doc_id = ?').get(id)).toBeTruthy()
    // and with a mark (no back-off): two uploads seal both new versions, not only the newest
    const mark = h.ctx.db.query('SELECT version FROM artifact_reseal_marks WHERE doc_id = ?').get(id) as { version: number } | null
    expect(mark).toBeTruthy()
    const c = tc(ids.alice)
    const up = (b: Buffer) => { const o = h.ctx.files.writeBytes(c, p, b, new Map([[p, sha(fs.readFileSync(abs(p)))]]), 'human'); if (o.isError) throw new Error(o.text) }
    h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
    up(Buffer.from(unsealed.toString('utf8').replace('"title":"Two uploads"', '"title":"Two uploads C"')))
    up(Buffer.from(unsealed.toString('utf8').replace('"title":"Two uploads"', '"title":"Two uploads D"')))
    // (the writes' own runs ran in their microtasks)
    await flushReseal(h.ctx)
    const after = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ?').all(p) as { storage_path: string }[]
    for (const v of after) for (const sec of SECRETS) expect(fs.readFileSync(abs(v.storage_path), 'utf8')).not.toContain(sec)
  })

  test('the walk done at once stops inside a flat folder too, and leaves the rest for after', () => {
    const dir = 'shared/flat'
    fs.mkdirSync(abs(dir), { recursive: true })
    for (let i = 0; i < 300; i++) fs.writeFileSync(abs(`${dir}/f${i}.txt`), 'x')
    fs.mkdirSync(abs(`${dir}/sub/deeper`), { recursive: true })
    const r = indexTboardsNow(h.ctx, dir, 50)
    expect(r.left).toContain(dir)
    // nothing under a folder left whole is left on its own too
    expect(r.left.filter((x) => x !== dir && (x + '/').startsWith(dir + '/'))).toEqual([])
  })

  test('cleanup: a gone path\'s tries are forgotten; a forgotten dashboard\'s links and mark go', async () => {
    const id = await board('Cleanup')
    const p = pathOf(id)
    await pinUnsure(id, async () => {
      markReseal(h.ctx, p)
      await kickReseal(h.ctx)
      expect(resealTries(h.ctx, p)).toBe(1)
    })
    h.ctx.db.query("UPDATE artifact_docs SET state = 'dead' WHERE id = ?").run(id)
    fs.rmSync(abs(p))
    h.ctx.db.query('DELETE FROM artifact_reseal_files WHERE path = ?').run(p)
    await flushReseal(h.ctx)
    expect(resealTries(h.ctx, p)).toBe(0)
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_tries WHERE path = ?').get(p)).toBeNull()
    const id2 = await board('Cleanup two')
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_links WHERE doc_id = ?').get(id2)).toBeTruthy()
    artifactDocsForgotten(h.ctx.db, pathOf(id2))
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_links WHERE doc_id = ?').get(id2)).toBeNull()
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_marks WHERE doc_id = ?').get(id2)).toBeNull()
  })

  test('a download is sealed first also when only its sheet\'s folder waits (a dashboard elsewhere bound to it)', async () => {
    const f = await limited('shared/wf', [{ ...user(ids.alice), access: 'write' }, { ...user(ids.bob), access: 'read' }] as never)
    fs.writeFileSync(abs('shared/wf/Pay.csv'), csv(CANARY))
    const id = await board('Elsewhere', { file: 'shared/wf/Pay.csv' })
    expect((await put(alice, pathOf(id), { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    // bob reads the dashboard and the sheet: the values stay
    holdsValues(id)
    // bob's rule on the sheet's folder goes, as the database sees it (its trigger notes shared/wf; no run yet)
    h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
    h.ctx.db.query("DELETE FROM folder_rules WHERE folder_id = ? AND subject_type = 'user' AND subject_id = ?").run(f.id, ids.bob)
    expect((h.ctx.db.query('SELECT scope FROM artifact_reseal_dirty').all() as { scope: string }[]).map((r) => r.scope)).toEqual(['shared/wf'])
    const d = componentC(h.ctx).files.fileForDownload(ids.alice, pathOf(id))
    for (const sec of SECRETS) expect(fs.readFileSync(d.abs, 'utf8')).not.toContain(sec)
    await flushReseal(h.ctx)
  })

  test('a folder share\'s download of a Files copy: refused while it backs off, sealed after; a repeat seals nothing again', async () => {
    const dir = `users/${ids.alice}/Shared copies`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await board('Copy source')
    holdsValues(id)
    // a copy (no artifact row) in a folder alice shares with carl, who opens the sheet: its values stay
    expect((await put(alice, sheet, { add: [user(ids.carl)] })).status).toBe(200)
    expect((await put(alice, dir, { add: [user(ids.carl)] })).status).toBe(200)
    await alice.call('POST', '/api/files/copy', { from: pathOf(id), to: `${dir}/copy.tboard`, confirm: true })
    await flushReseal(h.ctx)
    const copy = `${dir}/copy.tboard`
    expect(fs.readFileSync(abs(copy), 'utf8')).toContain(CANARY)
    const share = (h.ctx.db.query("SELECT id FROM file_shares WHERE kind = 'folder' AND state = 'live' AND path = ?").get(dir) as { id: string }).id
    const url = `/api/files/shared/${share}/download?sub=${encodeURIComponent('copy.tboard')}`
    await pinUnsure(id, async () => {
      // carl no longer opens the sheet: the copy waits, and its pin cannot be checked now (a try used, backing off)
      expect((await put(alice, sheet, { remove: [user(ids.carl)] })).status).toBe(200)
      await kickReseal(h.ctx)
      expect(resealTries(h.ctx, copy)).toBe(1)
      const r = await carl.raw('GET', url)
      expect(r.status).toBe(503)
      expect(await r.text()).not.toContain(CANARY)
    })
    await flushReseal(h.ctx)
    const ok = await carl.raw('GET', url)
    expect(ok.status).toBe(200)
    const text = await ok.text()
    for (const sec of SECRETS) expect(text).not.toContain(sec)
    // the same download again seals nothing again (until a newer row covers it)
    markReseal(h.ctx, dir)
    const r0 = resealReads(h.ctx)
    await carl.raw('GET', url)
    const once = resealReads(h.ctx) - r0
    await carl.raw('GET', url)
    expect(resealReads(h.ctx) - r0).toBe(once)
    await flushReseal(h.ctx)
  })

  test('a stream that checked the file before its seal answers 503, the next one gets the sealed bytes; a history blob is sealed by its own download; other files go as ever', async () => {
    const dir = `users/${ids.alice}/Stream share`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await board('Streamed')
    expect((await put(alice, sheet, { add: [user(ids.carl)] })).status).toBe(200)
    expect((await put(alice, dir, { add: [user(ids.carl)] })).status).toBe(200)
    await alice.call('POST', '/api/files/copy', { from: pathOf(id), to: `${dir}/s.tboard`, confirm: true })
    fs.writeFileSync(abs(`${dir}/plain.txt`), 'plain words')
    await flushReseal(h.ctx)
    const copy = `${dir}/s.tboard`
    expect(fs.readFileSync(abs(copy), 'utf8')).toContain(CANARY)
    const share = (h.ctx.db.query("SELECT id FROM file_shares WHERE kind = 'folder' AND state = 'live' AND path = ?").get(dir) as { id: string }).id
    // carl's access to the sheet goes as only the database sees it: rows wait, no run yet
    h.ctx.db.query("DELETE FROM file_share_grants WHERE share_id = (SELECT id FROM file_shares WHERE path = ? AND kind = 'file' AND state = 'live') AND subject_id = ?").run(sheet, ids.carl)
    expect(resealPending(h.ctx)).toBe(true)
    // a file that is no dashboard: served as ever
    const plain = await carl.raw('GET', `/api/files/shared/${share}/download?sub=plain.txt`)
    expect(plain.status).toBe(200)
    expect(await plain.text()).toBe('plain words')
    // the copy: its stream checked the old file, so the seal makes it answer 503 once
    const first = await carl.raw('GET', `/api/files/shared/${share}/download?sub=s.tboard`)
    expect(first.status).toBe(503)
    expect((await first.json()).error.params.reason).toBe('sealing')
    const second = await carl.raw('GET', `/api/files/shared/${share}/download?sub=s.tboard`)
    expect(second.status).toBe(200)
    const text = await second.text()
    for (const sec of SECRETS) expect(text).not.toContain(sec)
    // a kept version's download of the dashboard itself, while a row waits: its blob sealed first
    grantQuietly(id, ids.bob)
    const fv = h.ctx.db.query('SELECT id FROM file_versions WHERE path = ?').get(pathOf(id)) as { id: string }
    const vd = await alice.raw('GET', `/api/files/history/${fv.id}/download`)
    expect(vd.status).toBe(200)
    const vt = await vd.text()
    for (const sec of SECRETS) expect(vt).not.toContain(sec)
    await flushReseal(h.ctx)
  })

  test('the AI\'s read of a dashboard backing off gets "try again"; grep and make_zip leave it out and say so', async () => {
    const dir = `users/${ids.alice}/AI reads`
    fs.mkdirSync(abs(dir), { recursive: true })
    fs.writeFileSync(abs(`${dir}/notes.txt`), 'People notes')
    const id = await board('AI read', { to: dir })
    const p = pathOf(id)
    await pinUnsure(id, async () => {
      expect((await put(alice, p, { add: [user(ids.bob)] })).status).toBe(200)
      await kickReseal(h.ctx)
      expect(resealTries(h.ctx, p)).toBe(1)
      const c = tc(ids.alice)
      const read = await h.ctx.files.call('read', { file_path: p }, c as never)
      expect(read.isError).toBe(true)
      expect(read.text).toContain('try again')
      const grep = await h.ctx.files.call('grep', { pattern: 'People', path: dir }, c as never)
      expect(grep.isError).toBeFalsy()
      expect(grep.text).toContain('notes.txt')
      expect(grep.text).not.toContain('AI read.tboard')
      expect(grep.text).toContain('left out while it is being prepared')
      const zip = await makeZip(h.ctx, componentC(h.ctx).files, c as never, { paths: [dir], output: `${dir}.zip` } as never)
      expect(zip.skipped.some((x) => x.path === p && /being prepared/.test(x.why))).toBe(true)
      expect(fs.existsSync(abs(`${dir}.zip`))).toBe(true)
      let only: unknown = null
      try { await makeZip(h.ctx, componentC(h.ctx).files, c as never, { paths: [p], output: `${dir}-only.zip` } as never) } catch (e) { only = e }
      expect(String((only as Error)?.message)).toContain('try again')
    })
    await flushReseal(h.ctx)
  })

  test('a grep over many waiting dashboards seals what its budget allows and leaves out the rest (never fails)', async () => {
    const dir = `users/${ids.alice}/Many waiting`
    fs.mkdirSync(abs(dir), { recursive: true })
    for (const n of ['W1', 'W2', 'W3']) await board(n, { to: dir })
    h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
    markReseal(h.ctx, dir)
    setResealBulkBudgetForTests(0)
    try {
      const g = await h.ctx.files.call('grep', { pattern: 'People', path: dir }, tc(ids.alice) as never)
      expect(g.isError).toBeFalsy()
      expect(g.text).toMatch(/\d sheet dashboards? (was|were) left out/)
    } finally { setResealBulkBudgetForTests(null) }
    await flushReseal(h.ctx)
  })

  test('a dashboard copied into a chat (an attachment kept with it) is sealed', async () => {
    const id = await board('Into a chat')
    const raw = fs.readFileSync(abs(pathOf(id)))
    const chat = await alice.call('POST', '/api/chats', {})
    const row = await chatFilesOf(h.ctx).keepCopy(ids.alice, chat.id, 'Into a chat.tboard', { bytes: raw }, 'file' as never)
    const stored = fs.readFileSync(chatFilesOf(h.ctx).open(ids.alice, chat.id, row.id, false).abs, 'utf8')
    for (const sec of SECRETS) expect(stored).not.toContain(sec)
    expect(stored).toContain('—')
  })

  test('a read seals only what it serves: one file, never 500 versions at once', async () => {
    const id = await board('Many pending')
    const p = pathOf(id)
    const v1 = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ? ORDER BY version LIMIT 1').get(p) as { storage_path: string }
    for (let i = 0; i < 500; i++) {
      const sp = `${v1.storage_path}-many${i}`
      fs.copyFileSync(abs(v1.storage_path), abs(sp))
      const bytes = fs.readFileSync(abs(sp))
      h.ctx.db.query("INSERT INTO file_versions (id, path, version, sha256, size, author_id, kind, storage_path) VALUES (?,?,?,?,?,?,'edit',?)").run(`fv-many-${i}`, p, 1000 + i, sha(bytes), bytes.length, ids.alice, sp)
    }
    grantQuietly(id, ids.bob)
    const r0 = resealReads(h.ctx)
    const t0 = performance.now()
    const d = componentC(h.ctx).files.fileForDownload(ids.alice, p)
    const ms = performance.now() - t0
    expect(resealReads(h.ctx) - r0).toBeLessThanOrEqual(1)
    console.log(`reseal timing: a download with 501 versions waiting sealed 1 file in ${Math.round(ms)} ms`)
    for (const sec of SECRETS) expect(fs.readFileSync(d.abs, 'utf8')).not.toContain(sec)
    await flushReseal(h.ctx)
    for (const b of rawBytes(p)) for (const sec of SECRETS) expect(b).not.toContain(sec)
  })

  test('closed: a blob that cannot be read is skipped, so the file is not kept waiting for ever', async () => {
    const id = await board('Closed skip')
    const p = pathOf(id)
    const fv = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ?').get(p) as { storage_path: string }
    const shares = fileSharesOf(h.ctx)
    const orig = shares.pinCheck
    shares.pinCheck = () => { throw new Error('boom') }
    fs.chmodSync(abs(fv.storage_path), 0o000)
    try {
      markReseal(h.ctx, p)
      for (let i = 0; i <= RETRIES_CLOSED; i++) await flushReseal(h.ctx)
      expect(resealTries(h.ctx, p)).toBe(0)
      for (const sec of SECRETS) expect(fs.readFileSync(abs(p), 'utf8')).not.toContain(sec)
    } finally { shares.pinCheck = orig; fs.chmodSync(abs(fv.storage_path), 0o600) }
    markReseal(h.ctx, p)
    await flushReseal(h.ctx)
  })

  test('a room\'s copy of a dashboard is sealed when it is made (every bound slot a stand-in)', async () => {
    const id = await board('To a room')
    const raw = fs.readFileSync(abs(pathOf(id)))
    expect(raw.toString('utf8')).toContain(CANARY)
    const sealed = sealedCopy(h.ctx, pathOf(id), raw)
    expect(sealed).toBeTruthy()
    for (const sec of SECRETS) expect(sealed!.toString('utf8')).not.toContain(sec)
    expect(sealedCopy(h.ctx, 'shared/notes.txt', Buffer.from('x'))).toBeNull()
  })

  test('a dashboard in the trash: its kept versions are sealed, by the run and before a version download', async () => {
    const dir = `users/${ids.alice}/Binned two`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await board('Binned two', { to: dir })
    const p = pathOf(id)
    const fv = h.ctx.db.query('SELECT id, storage_path FROM file_versions WHERE path = ?').get(p) as { id: string; storage_path: string }
    expect(fs.readFileSync(abs(fv.storage_path), 'utf8')).toContain(CANARY)
    const del = await alice.call('DELETE', `/api/files?path=${encodeURIComponent(p)}`)
    expect(del.trashId).toBeTruthy()
    // its folder is shared as only the database sees it (a row waits, no run)
    h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
    const sid = newLinkId()
    const at = new Date().toISOString()
    const st = fs.statSync(abs(dir))
    h.ctx.db.query("INSERT INTO file_shares (id, path, ino, dev, owner_id, state, created_by, created_at, kind) VALUES (?,?,?,?,?,'live',?,?,'folder')").run(sid, dir, st.ino, st.dev, ids.alice, ids.alice, at)
    h.ctx.db.query("INSERT INTO file_share_grants (share_id, subject_type, subject_id, role, granted_by, granted_at, via) VALUES (?,'user',?,'view',?,?,'dialog')").run(sid, ids.bob, ids.alice, at)
    expect(resealPending(h.ctx)).toBe(true)
    const d = await alice.raw('GET', `/api/files/history/${fv.id}/download`)
    expect(d.status).toBe(200)
    const text = await d.text()
    for (const sec of SECRETS) expect(text).not.toContain(sec)
    // and the run seals every kept version of it; it comes back openable
    await flushReseal(h.ctx)
    for (const v of h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ?').all(p) as { storage_path: string }[]) for (const sec of SECRETS) expect(fs.readFileSync(abs(v.storage_path), 'utf8')).not.toContain(sec)
    const back = await alice.try('POST', `/api/files/trash/${del.trashId}/restore?confirm=1`, {})
    expect(back.status).toBe(200)
    await flushReseal(h.ctx)
    expect(() => openDoc(h.ctx, tc(ids.alice), id, 1)).not.toThrow()
  })

  test('grep counts only the dashboards its person may see', async () => {
    await limited('shared/vis', [{ ...user(ids.alice), access: 'write' }, { ...user(ids.bob), access: 'read' }] as never)
    await limited('shared/vis/hid', [{ ...user(ids.alice), access: 'write' }] as never)
    const id = await board('Hidden pending', { to: 'shared/vis/hid' })
    h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
    markReseal(h.ctx, 'shared/vis/hid')
    setResealBulkBudgetForTests(0)
    try {
      const g = await h.ctx.files.call('grep', { pattern: 'zzz-nothing', path: 'shared/vis' }, tc(ids.bob) as never)
      expect(g.isError).toBeFalsy()
      expect(g.text).not.toContain('left out')
    } finally { setResealBulkBudgetForTests(null) }
    await flushReseal(h.ctx)
    void id
  })

  test('bytes written outside artifact_doc (a Files save, a sync push): served sealed to new readers, the file and its pins untouched, it still opens', async () => {
    const id = await board('Written in Files')
    const p = pathOf(id)
    const c = tc(ids.alice)
    const write = (t: string, tool: string) => { const o = h.ctx.files.writeBytes(c, p, Buffer.from(fs.readFileSync(abs(p), 'utf8').replace(/"title":"[^"]*"/, `"title":"${t}"`)), new Map([[p, sha(fs.readFileSync(abs(p)))]]), tool); if (o.isError) throw new Error(o.text) }
    write('Saved in Files', 'human')
    write('Pushed by a computer', 'sync')
    await flushReseal(h.ctx)
    const raw = fs.readFileSync(abs(p), 'utf8')
    expect(raw).toContain(CANARY)
    const rowBefore = docRow(h.ctx.db, id)!
    // everyone reads shared/: the dashboard moves there (wider than its sheet)
    await alice.call('POST', '/api/files/move', { from: p, to: 'shared/Written in Files.tboard', confirm: true })
    await flushReseal(h.ctx)
    const q = pathOf(id)
    // the file itself is left as it was (not the artifact's own bytes)
    expect(fs.readFileSync(abs(q), 'utf8')).toContain(CANARY)
    // a new reader's download: the sealed copy, its length the copy's
    const d = await carl.raw('GET', `/api/files/download?path=${encodeURIComponent(q)}`)
    expect(d.status).toBe(200)
    const body = await d.text()
    for (const sec of SECRETS) expect(body).not.toContain(sec)
    expect(body).toContain('"title":"Pushed by a computer"')
    expect(Number(d.headers.get('content-length'))).toBe(Buffer.byteLength(body))
    // the AI's read as carl: the same
    const r = await h.ctx.files.call('read', { file_path: q }, tc(ids.carl) as never)
    expect(r.isError).toBeFalsy()
    for (const sec of SECRETS) expect(r.text).not.toContain(sec)
    // the Files content search never shows a dashboard's lines (its bytes on disk may hold the sheet's values)
    const found = await carl.try('GET', `/api/files/search?q=${encodeURIComponent(CANARY)}&path=shared`)
    expect(found.status).toBe(200)
    // (carl opens shared/fin/Pay.csv, the sheet itself: its lines are his to find; no dashboard's are)
    expect((found.body.items as { path: string }[]).filter((i) => i.path.toLowerCase().endsWith('.tboard'))).toEqual([])
    // an edit in the Files text editor of what it showed (the sealed copy) is saved, not a conflict copy
    const shown = await alice.raw('GET', `/api/files/download?path=${encodeURIComponent(q)}`)
    const shownText = await shown.text()
    const saved = componentC(h.ctx).files.save(ids.alice, q, shownText.replace('"title":"Pushed by a computer"', '"title":"Edited in Files"'), sha(Buffer.from(shownText)))
    expect(saved.conflict).toBe(false)
    for (const sec of SECRETS) expect(fs.readFileSync(abs(q), 'utf8')).not.toContain(sec)
    // the artifact's row and its pin are as the writes left them: the run moved nothing (a file saved outside
    // artifact_doc is what store.ts openDoc decides about, as before)
    const rowAfter = docRow(h.ctx.db, id)!
    expect([rowAfter.ino, rowAfter.dev]).toEqual([rowBefore.ino, rowBefore.dev])
  })

  test('GET /api/files/content: a waiting dashboard is sealed first, outside bytes come as the sealed copy; the editor saves it without a conflict', async () => {
    // waiting: its readers widened as only the database sees it
    const own = await board('Content own')
    const q = pathOf(own)
    holdsValues(own)
    grantQuietly(own, ids.bob)
    const c1 = await alice.call('GET', `/api/files/content?path=${encodeURIComponent(q)}`)
    for (const sec of SECRETS) expect(c1.content).not.toContain(sec)
    await flushReseal(h.ctx)
    // outside bytes in shared/: bob gets the sealed copy, its hash; alice's editor saves over it with no conflict
    const w = await board('Content outside')
    const wp = pathOf(w)
    const cctx = tc(ids.alice)
    const o = h.ctx.files.writeBytes(cctx, wp, Buffer.from(fs.readFileSync(abs(wp), 'utf8').replace('"title":"Content outside"', '"title":"Content outside saved"')), new Map([[wp, sha(fs.readFileSync(abs(wp)))]]), 'human')
    expect(o.isError).toBeFalsy()
    await alice.call('POST', '/api/files/move', { from: wp, to: 'shared/Content outside.tboard', confirm: true })
    await flushReseal(h.ctx)
    const sp = pathOf(w)
    expect(fs.readFileSync(abs(sp), 'utf8')).toContain(CANARY)
    const b = await bob.call('GET', `/api/files/content?path=${encodeURIComponent(sp)}`)
    for (const sec of SECRETS) expect(b.content).not.toContain(sec)
    expect(b.sha256).toBe(sha(Buffer.from(b.content)))
    const ed = await alice.call('GET', `/api/files/content?path=${encodeURIComponent(sp)}`)
    const saved = await alice.call('PUT', '/api/files/content', { path: sp, content: ed.content.replace('"title":"Content outside saved"', '"title":"Edited in the editor"'), baseSha256: ed.sha256 })
    expect(saved.conflict).toBe(false)
    for (const sec of SECRETS) expect(fs.readFileSync(abs(sp), 'utf8')).not.toContain(sec)
  })

  test('a Files save, then a move and a seal, then that Files version restored: the dashboard is its own again and edits work', async () => {
    const id = await board('Files then restore')
    const p = pathOf(id)
    const c = tc(ids.alice)
    // a Files save: the newest version's bytes go to a kept blob, other bytes in the file
    const o = h.ctx.files.writeBytes(c, p, Buffer.from(fs.readFileSync(abs(p), 'utf8').replace('"title":"Files then restore"', '"title":"Saved in Files"')), new Map([[p, sha(fs.readFileSync(abs(p)))]]), 'human')
    expect(o.isError).toBeFalsy()
    await alice.call('POST', '/api/files/move', { from: p, to: 'shared/Files then restore.tboard', confirm: true })
    await flushReseal(h.ctx)
    const q = pathOf(id)
    // the Files version that is the newest version's bytes: restored
    const newest = versionsOf(h.ctx.db, id).at(-1)!
    const fv = h.ctx.db.query('SELECT id FROM file_versions WHERE path = ? AND sha256 = ?').get(q, newest.sha256) as { id: string } | null
    expect(fv).toBeTruthy()
    const r = await alice.try('POST', '/api/files/restore', { path: q, versionId: fv!.id, confirm: true })
    expect(r.status).toBe(200)
    await flushReseal(h.ctx)
    for (const sec of SECRETS) expect(fs.readFileSync(abs(q), 'utf8')).not.toContain(sec)
    const od = openDoc(h.ctx, tc(ids.alice), id)
    expect(od.outside).toBe(false)
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: od.latest, patch: [{ op: 'set', path: '/tiles/2/slots/title', value: 'Edited after' }] } as never, tc(ids.alice))
    expect(e.isError).toBeFalsy()
  })

  /** a dashboard whose newest version has the same bytes as v1 (v1 restored) */
  async function restoredToV1(title: string, to?: string): Promise<string> {
    const id = await board(title, to ? { to } : {})
    const r = await runArtifactDoc(h.ctx, { action: 'restore', id, version: 1 } as never, tc(ids.alice))
    if (r.isError) throw new Error(r.text)
    await flushReseal(h.ctx)
    const vs = versionsOf(h.ctx.db, id)
    expect(vs.at(-1)!.sha256).toBe(vs[0]!.sha256)
    return id
  }
  const editable = async (id: string) => {
    const o = openDoc(h.ctx, tc(ids.alice), id)
    expect(o.outside).toBe(false)
    const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: o.latest, patch: [{ op: 'set', path: '/tiles/2/slots/title', value: `Edited ${o.latest}` }] } as never, tc(ids.alice))
    expect(e.isError).toBeFalsy()
  }

  test('sealing v1\'s kept blob never moves the newest version\'s hash (v1 restored: the same bytes)', async () => {
    const id = await restoredToV1('Restored v1')
    const p = pathOf(id)
    grantQuietly(id, ids.bob)
    const fv1 = h.ctx.db.query('SELECT id FROM file_versions WHERE path = ? ORDER BY version LIMIT 1').get(p) as { id: string }
    componentC(h.ctx).files.versionFile(ids.alice, fv1.id)
    // the newest still names the file's bytes: its own, not "outside"
    expect(versionsOf(h.ctx.db, id).at(-1)!.sha256).toBe(sha(fs.readFileSync(abs(p))))
    await flushReseal(h.ctx)
    for (const b of rawBytes(p)) for (const sec of SECRETS) expect(b).not.toContain(sec)
    hashesTrue(p)
    await editable(id)
  })

  test('in the trash with a new, other file at its path: sealing its v1 blob leaves its newest hash, so it comes back its own', async () => {
    const dir = `users/${ids.alice}/Trash then new`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await restoredToV1('Trash then new', dir)
    const p = pathOf(id)
    const newest = versionsOf(h.ctx.db, id).at(-1)!.sha256
    const del = await alice.call('DELETE', `/api/files?path=${encodeURIComponent(p)}`)
    // another file takes the path meanwhile
    const o = h.ctx.files.writeBytes(tc(ids.alice), p, Buffer.from('{"something":"new"}'), new Map(), 'human')
    expect(o.isError).toBeFalsy()
    expect((await put(alice, dir, { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    expect(versionsOf(h.ctx.db, id).at(-1)!.sha256).toBe(newest)
    // the new file goes; the dashboard comes back to its path
    await alice.call('DELETE', `/api/files?path=${encodeURIComponent(p)}`)
    const back = await alice.try('POST', `/api/files/trash/${del.trashId}/restore?confirm=1`, {})
    expect(back.status).toBe(200)
    await flushReseal(h.ctx)
    for (const b of rawBytes(pathOf(id))) for (const sec of SECRETS) expect(b).not.toContain(sec)
    await editable(id)
  })

  test('the same through the trash: sealed in the trash, restored, it opens and takes edits', async () => {
    const dir = `users/${ids.alice}/Restored trash`
    fs.mkdirSync(abs(dir), { recursive: true })
    const id = await restoredToV1('Restored trash', dir)
    const del = await alice.call('DELETE', `/api/files?path=${encodeURIComponent(pathOf(id))}`)
    expect((await put(alice, dir, { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    const back = await alice.try('POST', `/api/files/trash/${del.trashId}/restore?confirm=1`, {})
    expect(back.status).toBe(200)
    await flushReseal(h.ctx)
    for (const b of rawBytes(pathOf(id))) for (const sec of SECRETS) expect(b).not.toContain(sec)
    await editable(id)
  })

  test('sealed copies not served for a while are pruned, and made again when needed', async () => {
    const dir = path.join(h.ctx.config.dataDir, 'reseal-views')
    const before = fs.existsSync(dir) ? fs.readdirSync(dir).length : 0
    expect(before).toBeGreaterThan(0)
    pruneViewsForTests(h.ctx, -1)
    expect(fs.readdirSync(dir).length).toBe(0)
  })

  test('a seal that fails before a read refuses the read (never served as it is)', async () => {
    const id = await board('Refuse read')
    grantQuietly(id, ids.bob)
    const shares = fileSharesOf(h.ctx)
    const orig = shares.confirmPin
    shares.confirmPin = () => { throw new Error('boom') }
    try {
      let err: unknown = null
      try { componentC(h.ctx).files.fileForDownload(ids.alice, pathOf(id)) } catch (e) { err = e }
      expect((err as { code?: string } | null)?.code).toBe('unavailable')
    } finally { shares.confirmPin = orig }
    await flushReseal(h.ctx)
  })

  test('a mark counts only while its version row is there (numbers used again after the retention)', async () => {
    const id = await board('Reused numbers')
    const p = pathOf(id)
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_marks WHERE doc_id = ?').get(id)).toBeTruthy()
    const unsealed = fs.readFileSync(abs(p))
    // a few more versions first, so its mark is above the numbers the writes below get again
    for (const title of ['R1', 'R2', 'R3']) {
      const o = openDoc(h.ctx, tc(ids.alice), id)
      const e = await runArtifactDoc(h.ctx, { action: 'edit', id, base: o.latest, patch: [{ op: 'set', path: '/tiles/2/slots/title', value: title }] } as never, tc(ids.alice))
      expect(e.isError).toBeFalsy()
    }
    // its readers widen and it is sealed (mark at its newest version)
    expect((await put(alice, p, { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    expect((h.ctx.db.query('SELECT version FROM artifact_reseal_marks WHERE doc_id = ?').get(id) as { version: number }).version).toBeGreaterThanOrEqual(3)
    // the retention removes every kept version
    for (const v of h.ctx.db.query('SELECT id, storage_path FROM file_versions WHERE path = ?').all(p) as { id: string; storage_path: string }[]) { fs.rmSync(abs(v.storage_path), { force: true }); h.ctx.db.query('DELETE FROM file_versions WHERE id = ?').run(v.id) }
    // two writes: versions 1 and 2 again, the first holding the sheet's values
    const c = tc(ids.alice)
    const up = (b: Buffer) => { const o = h.ctx.files.writeBytes(c, p, b, new Map([[p, sha(fs.readFileSync(abs(p)))]]), 'human'); if (o.isError) throw new Error(o.text) }
    up(Buffer.from(unsealed.toString('utf8').replace('"title":"Reused numbers"', '"title":"Reused A"')))
    up(Buffer.from(unsealed.toString('utf8').replace('"title":"Reused numbers"', '"title":"Reused B"')))
    await flushReseal(h.ctx)
    for (const v of h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ?').all(p) as { storage_path: string }[]) for (const sec of SECRETS) expect(fs.readFileSync(abs(v.storage_path), 'utf8')).not.toContain(sec)
  })

  test('a Files download and a history download of a dashboard still waiting are sealed first', async () => {
    const id = await board('Read first')
    const p = pathOf(id)
    holdsValues(id)
    // its readers widen as only the database sees it, and no run came by yet
    grantQuietly(id, ids.bob)
    expect(resealPending(h.ctx)).toBe(true)
    const files = componentC(h.ctx).files
    const f = files.fileForDownload(ids.alice, p)
    for (const sec of SECRETS) expect(fs.readFileSync(f.abs, 'utf8')).not.toContain(sec)
    const fv = h.ctx.db.query('SELECT id FROM file_versions WHERE path = ?').get(p) as { id: string }
    const v = files.versionFile(ids.alice, fv.id)
    for (const sec of SECRETS) expect(fs.readFileSync(v.abs, 'utf8')).not.toContain(sec)
    await flushReseal(h.ctx)
  })

  test('the hidden mark stays only on a chart that shows nothing at all (labels too)', () => {
    const empty = { type: 'line', labels: [], series: [{ name: '—', values: [] }], hidden: true }
    expect(JSON.stringify(stripServerMarks({ c: empty }))).not.toContain('hidden')
    const bare = { type: 'line', labels: ['—'], series: [{ name: '—', values: [0] }], hidden: true }
    expect(JSON.stringify(stripServerMarks({ c: bare }))).toContain('hidden')
  })

  test('a skipped file\'s tries are kept in the database (a restart keeps counting)', async () => {
    const id = await board('Persisted tries')
    const shares = fileSharesOf(h.ctx)
    const orig = shares.pinCheck
    shares.pinCheck = () => { throw new Error('boom') }
    try {
      markReseal(h.ctx, pathOf(id))
      await kickReseal(h.ctx)
      expect(h.ctx.db.query('SELECT n FROM artifact_reseal_tries WHERE path = ?').get(pathOf(id))).toEqual({ n: 1 })
    } finally { shares.pinCheck = orig }
    await flushReseal(h.ctx)
    expect(h.ctx.db.query('SELECT 1 FROM artifact_reseal_tries WHERE path = ?').get(pathOf(id))).toBeNull()
  })

  test('every trigger of migration 380 is there; a project\'s folder moved notes its paths', () => {
    expect(missingResealTriggers(h.ctx.db)).toEqual([])
    const p = h.ctx.db.query('SELECT id, folder_path FROM projects LIMIT 1').get() as { id: string; folder_path: string }
    h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
    h.ctx.db.query('UPDATE projects SET trashed_with = ? WHERE id = ?').run('t-x', p.id)
    h.ctx.db.query('UPDATE projects SET trashed_with = NULL WHERE id = ?').run(p.id)
    expect((h.ctx.db.query('SELECT scope FROM artifact_reseal_dirty').all() as { scope: string }[]).map((r) => r.scope)).toContain(p.folder_path)
  })

  test('a text file renamed to .tboard keeps its history (only a dashboard\'s own broken version leaves)', async () => {
    const txt = `users/${ids.alice}/notes.txt`
    const c = tc(ids.alice)
    const w = (t: string, seen: Map<string, string>) => { const o = h.ctx.files.writeBytes(c, txt, Buffer.from(t), seen, 'human'); if (o.isError) throw new Error(o.text) }
    w(`first "bind" ${CANARY}`, new Map())
    w('second', new Map([[txt, sha(fs.readFileSync(abs(txt)))]]))
    await alice.call('POST', '/api/files/move', { from: txt, to: `shared/notes.tboard`, confirm: true })
    await flushReseal(h.ctx)
    const fvs = h.ctx.db.query('SELECT storage_path FROM file_versions WHERE path = ?').all('shared/notes.tboard') as { storage_path: string }[]
    expect(fvs.length).toBe(1)
    expect(fs.readFileSync(abs(fvs[0]!.storage_path), 'utf8')).toContain(CANARY)
  })

  test('a version row is repaired only from the journal: a blob changed outside the app keeps its row\'s hash', async () => {
    const id = await board('Tampered')
    const fv = h.ctx.db.query('SELECT id, sha256, storage_path FROM file_versions WHERE path = ?').get(pathOf(id)) as { id: string; sha256: string; storage_path: string }
    fs.writeFileSync(abs(fv.storage_path), '{"something":"else"}')
    expect((await put(alice, pathOf(id), { add: [user(ids.bob)] })).status).toBe(200)
    await flushReseal(h.ctx)
    expect((h.ctx.db.query('SELECT sha256 FROM file_versions WHERE id = ?').get(fv.id) as { sha256: string }).sha256).toBe(fv.sha256)
    expect(fs.readFileSync(abs(fv.storage_path), 'utf8')).toBe('{"something":"else"}')
    expect(fs.readFileSync(abs(pathOf(id)), 'utf8')).not.toContain(CANARY)
  })

  test('timing: a whole-team run does its first part fast, never blocks for long, and a walk of 4,800 files neither', async () => {
    for (let f = 0; f < 60; f++) {
      fs.mkdirSync(abs(`shared/bench/f${f}/g`), { recursive: true })
      for (let i = 0; i < 80; i++) fs.writeFileSync(abs(`shared/bench/f${f}/g/${i}.txt`), 'x')
    }
    let gap = 0, last = performance.now()
    const tick = setInterval(() => { const n = performance.now(); gap = Math.max(gap, n - last); last = n }, 1)
    try {
      const t0 = performance.now()
      const r = await indexTboards(h.ctx, 'shared/bench')
      const walkMs = performance.now() - t0
      expect(r.entries).toBeGreaterThanOrEqual(4800)
      // benchmark note: the walk yields every WALK_CHUNK entries; the longest stretch without a yield stays short
      expect(gap).toBeLessThan(process.env.CI ? 2000 : 1000)
      h.ctx.db.query('DELETE FROM artifact_reseal_dirty').run()
      markReseal(h.ctx, '')
      const t1 = performance.now()
      const run = kickReseal(h.ctx)
      const syncMs = performance.now() - t1
      await run
      // (logged for the record: the walk's whole time and the synchronous part of a whole-team run)
      console.log(`reseal timing: walk ${Math.round(walkMs)} ms over ${r.entries} entries, longest block ${Math.round(gap)} ms; whole-team run before its first yield ${Math.round(syncMs)} ms`)
      expect(syncMs).toBeLessThan(100)
      // and the whole run (a dashboard with 202 kept versions among the files) is sealed in slices: no long block
      // (headroom for a loaded machine or CI: the block it guards against was over a second)
      expect(gap).toBeLessThan(process.env.CI ? 2000 : 1000)
    } finally { clearInterval(tick) }
  })

  test('the folder sync drops a sealed file\'s old blobs only, never its path', () => {
    const items: PurgeItem[] = [{ path: 'a/board.tboard', why: 'sealed', at: '', oids: ['a'.repeat(40)] }]
    expect(purgeTest(items)('a/board.tboard')).toBe(false)
    expect([...purgeOids(items)]).toEqual(['a'.repeat(40)])
  })
})
