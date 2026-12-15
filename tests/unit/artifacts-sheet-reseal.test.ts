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
import { flushReseal, resealAll, resealPending, resealTries, resetResealMemo, RETRIES_CLOSED, setResealFailAfterWritesForTests } from '../../server/src/artifacts/sheet-reseal'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { fileSharesOf, newLinkId } from '../../server/src/files/shares'
import { TurnFiles } from '../../server/src/files/service'
import { gitBlobOid, parsePurge, purgeOids, purgeTest, type PurgeItem } from '../../server/src/sync/purge-due'
import type { DashboardContent } from '../../server/src/artifacts/model'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { addGuest } from './guest-lib'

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
const put = (c: Client, p: string, body: Record<string, unknown>) => c.try('PUT', '/api/files/shares', { path: p, add: [], remove: [], ...body })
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
    expect(resealPending(h.ctx)).toBe(true)
    // the poll starts it by itself
    for (let i = 0; i < 50 && resealPending(h.ctx); i++) await Bun.sleep(100)
    await flushReseal(h.ctx)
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

  test('a file replaced outside the app is never adopted: not rewritten, its pins not moved', async () => {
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

  test('the folder sync drops a sealed file\'s old blobs only, never its path', () => {
    const items: PurgeItem[] = [{ path: 'a/board.tboard', why: 'sealed', at: '', oids: ['a'.repeat(40)] }]
    expect(purgeTest(items)('a/board.tboard')).toBe(false)
    expect([...purgeOids(items)]).toEqual(['a'.repeat(40)])
  })
})
