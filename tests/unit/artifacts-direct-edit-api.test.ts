// Direct text editing of a document artifact (artifacts phase 2; decision docs/decisions/20261214-artifacts-direct-edit.md),
// on the whole app with the fake engine: the text fields and what may change (text only, never structure), who may edit
// (the owner, a folder writer, an edit grant; a viewer 403, a non-reader 404), a stale base, the problems per field
// (overflow on the page, too long, control and direction characters), the pin kept, the lock against an AI edit both
// ways (a hold makes the request box's edit wait; a running AI edit refuses the Save), the limits, and the escaping of
// typed text in every renderer of a document (HTML, PDF via typst, Word).
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDoc, versionsOf } from '../../server/src/artifacts/store'
import { applyTextEdits, DIRECT_EDIT, directSaveLimit, resetDirectTries, textFields } from '../../server/src/artifacts/direct-edit'
import { _holds, DIRECT_HOLD, editBusy, heldNow, holdDoc, pump, releaseHold, stopEditTimer } from '../../server/src/artifacts/edit-session'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { artifactTemplate } from '../../server/src/artifacts/catalogue'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import type { DocumentContent } from '../../server/src/artifacts/model'
import { readZip } from '../../server/src/files/zip-write'
import { TurnFiles, type ToolCtx } from '../../server/src/files/service'
import { startHarness, type Harness } from '../lib/b-harness'
import { d1Doc } from '../lib/artifact-d1b1-fixtures'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')

let h: Harness
let own = '', ownPath = '', team = ''
const tc = (who: string): ToolCtx => ({ user: h.ctx.files.principal(who), turnId: null, files: new TurnFiles() })
const json = async (r: Response) => ({ status: r.status, body: (r.status === 204 ? null : await r.json().catch(() => null)) as any })
const send = (who: string, method: string, p: string, body?: unknown) => h.req(who, p, { method, ...(body !== undefined ? { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) } : {}) }).then(json)
const get = (who: string, p: string) => h.req(who, p).then(json)
const text = (who: string, id: string) => get(who, `/api/artifact-docs/${id}/text`)
const save = (who: string, id: string, base: number, fields: { path: string; value: string }[]) => send(who, 'PUT', `/api/artifact-docs/${id}/text`, { base, fields })
const hold = (who: string, id: string) => send(who, 'POST', `/api/artifact-docs/${id}/text/hold`, {})
const release = (who: string, id: string) => send(who, 'DELETE', `/api/artifact-docs/${id}/text/hold`)
const latest = (id: string) => versionsOf(h.ctx.db, id).at(-1)!
const fileOf = (id: string) => {
  const d = h.ctx.db.query('SELECT path FROM artifact_docs WHERE id = ?').get(id) as { path: string }
  return JSON.parse(fs.readFileSync(path.join(h.team, d.path), 'utf8')).content as DocumentContent
}
const grant = (id: string, edit?: boolean) => ({ subjectType: 'user', subjectId: id, ...(edit !== undefined ? { edit } : {}) })
async function settled(who: string, id: string, editId: string, ms = 45_000) {
  const end = Date.now() + ms
  for (;;) {
    const r = await get(who, `/api/artifact-docs/${id}/edits`)
    const e = r.body?.items?.find((x: { id: string }) => x.id === editId)
    if (e && (e.status === 'done' || e.status === 'failed')) return e
    if (Date.now() > end) throw new Error(`edit ${editId} still ${e?.status}`)
    await Bun.sleep(150)
  }
}
/** the request box's AI edit: read, then set the first heading on the version read */
const aiHeading = (id: string, value: string, sleep = 0) => fake(
  ...(sleep ? [{ sleep }] : []),
  { tool: 'artifact_doc', args: { action: 'read', id } },
  { tool: 'artifact_doc', args: { action: 'edit', id, patch: [{ op: 'set', path: '/blocks/0/text', value }] }, fromLastInt: { base: 'Showing version (\\d+)' } },
  { say: 'Changed the heading.' },
)

beforeAll(async () => {
  h = await startHarness({ name: 'artifacts-direct-edit-api', askUserTimeoutMs: 5000, stallTimeoutMs: 60_000 })
  registerBuiltInTemplates()
  fs.mkdirSync(path.join(h.team, 'users/alice'), { recursive: true })
  const D1 = artifactTemplate('D1')!
  const d = await createDoc(h.ctx, tc('alice'), { template: D1, title: 'Alice report', content: d1Doc('en'), chatId: null })
  own = d.doc.id; ownPath = d.doc.path
  const t = await createDoc(h.ctx, { ...tc('alice'), confirmWidening: async () => null }, { template: D1, title: 'Team report', content: d1Doc('ko'), chatId: null, place: 'shared/Artifacts' })
  team = t.doc.id
  // bob may edit alice's report by a grant; erin only view it; carol has nothing
  expect((await send('alice', 'PUT', '/api/files/shares', { path: ownPath, add: [grant('bob', true), grant('erin')] })).status).toBe(200)
})
afterAll(async () => { stopEditTimer(h.ctx); _holds.clear(); await h?.close() })

describe('the fields', () => {
  test('text fields only, in document order; charts, signatures and page breaks are listed without fields', () => {
    const b = textFields(d1Doc('en'))
    expect(b[0]).toMatchObject({ t: 'heading', level: 1, fields: [{ path: 'blocks[0].text', role: 'heading', max: 120, multiline: false }] })
    expect(b[1]!.fields[0]).toMatchObject({ role: 'para', multiline: true })
    expect(b[4]!.fields.map((f) => f.path)).toEqual(['blocks[4].items[0]', 'blocks[4].items[1]', 'blocks[4].items[2]', 'blocks[4].items[3]'])
    const table = b[10]!
    expect(table.columns).toBe(4)
    expect(table.fields[0]).toMatchObject({ path: 'blocks[10].columns[0]', role: 'column' })
    expect(table.fields.find((f) => f.path === 'blocks[10].rows[0][1]')).toMatchObject({ role: 'cell', value: '42.5' })
    expect(table.fields.at(-1)).toMatchObject({ path: 'blocks[10].caption', role: 'caption' })
    for (const i of [8, 13, 15, 16, 20]) expect(b[i]!.fields).toEqual([])
  })
  test('only listed paths change; structure, levels, charts and new blocks are refused', () => {
    const c = d1Doc('en')
    const out = applyTextEdits(c, [{ path: 'blocks[0].text', value: 'Overview' }, { path: 'blocks[10].rows[0][1]', value: '43' }, { path: 'blocks[10].rows[0][2]', value: '120%' }, { path: 'blocks[10].rows[1][1]', value: 'about 18' }])
    expect(out.blocks[0]).toEqual({ t: 'heading', level: 1, text: 'Overview' })
    const rows = (out.blocks[10] as { rows: (string | number)[][] }).rows
    // a number cell keeps a number when the text is one, else it takes the text
    expect(rows[0]![1]).toBe(43)
    expect(rows[0]![2]).toBe('120%')
    expect(rows[1]![1]).toBe('about 18')
    // the input is not changed
    expect(c.blocks[0]).toMatchObject({ text: 'Summary' })
    for (const bad of ['blocks[0].level', 'blocks[0].t', 'blocks[8].title', 'blocks[8].labels[0]', 'blocks[19].names[0]', 'blocks[99].text', 'blocks[4].items[9]', 'meta.title', '__proto__', 'blocks[0].__proto__']) {
      expect(() => applyTextEdits(c, [{ path: bad, value: 'x' }])).toThrow(/not a text field/)
    }
  })
})

describe('who may edit', () => {
  test('the owner saves: a new version marked direct, no request words, scope asker, audited; history says so', async () => {
    const r = await text('alice', own)
    expect(r.status).toBe(200)
    expect(r.body).toMatchObject({ version: 1, aiRunning: false })
    const s = await save('alice', own, 1, [{ path: 'blocks[1].text', value: 'Q4 revenue reached 9.1 billion won.' }, { path: 'blocks[4].items[0]', value: 'Revenue: 9.1 billion won' }])
    expect(s).toMatchObject({ status: 200, body: { saved: true, version: 2 } })
    expect(fileOf(own).blocks[1]).toEqual({ t: 'para', text: 'Q4 revenue reached 9.1 billion won.' })
    expect(latest(own)).toMatchObject({ version: 2, asked_by: 'alice', request: null, turn_id: null, restored_from: null, request_scope: 'asker', direct: 1 })
    const v = await get('alice', `/api/artifact-docs/${own}/versions`)
    expect(v.body.items[0]).toMatchObject({ version: 2, direct: true, request: null, askedBy: { id: 'alice' } })
    expect(v.body.items[1]).toMatchObject({ version: 1, direct: false })
    const a = h.ctx.db.query("SELECT actor_id, target, detail FROM audit_log WHERE action = 'artifact.direct_edit' ORDER BY id DESC LIMIT 1").get() as { actor_id: string; target: string; detail: string }
    expect(a).toMatchObject({ actor_id: 'alice', target: `artifact:${own}` })
    expect(JSON.parse(a.detail)).toMatchObject({ version: 2, fields: 2 })
  })
  test('a folder writer (bob in shared/) and an edit grant (bob on alice\'s own) save; the file stays where it is', async () => {
    expect((await save('bob', team, 1, [{ path: 'blocks[0].text', value: '요약 (수정)' }])).body).toMatchObject({ saved: true, version: 2 })
    expect(latest(team)).toMatchObject({ asked_by: 'bob', direct: 1 })
    const base = latest(own).version
    expect((await save('bob', own, base, [{ path: 'blocks[3].text', value: 'Key figures' }])).body).toMatchObject({ saved: true, version: base + 1 })
    expect(fs.existsSync(path.join(h.team, ownPath))).toBe(true)
    expect(latest(own)).toMatchObject({ asked_by: 'bob', direct: 1 })
  })
  test('a viewer (view grant) gets 403 read_only on every route; nothing is saved or held', async () => {
    const before = latest(own).version
    for (const r of [await text('erin', own), await save('erin', own, before, [{ path: 'blocks[0].text', value: 'x' }]), await hold('erin', own)]) {
      expect(r.status).toBe(403)
      expect(r.body.error.params.reason).toBe('read_only')
    }
    expect(latest(own).version).toBe(before)
    expect(heldNow(own)).toBe(false)
  })
  test('someone who cannot open it gets the 404 of a missing one on every route, never a hint', async () => {
    const before = latest(own).version
    for (const r of [await text('carol', own), await save('carol', own, before, [{ path: 'blocks[0].text', value: 'x' }]), await hold('carol', own), await release('carol', own), await text('carol', 'nope')]) {
      expect(r.status).toBe(404)
      expect(JSON.stringify(r.body)).not.toContain('Alice')
    }
    expect(latest(own).version).toBe(before)
  })
  test('slides are not edited here (409 not_document)', async () => {
    const S1 = artifactTemplate('S1')!
    const { s1Deck } = await import('../lib/artifact-s1s3-fixtures')
    const d = await createDoc(h.ctx, tc('alice'), { template: S1, title: 'Deck', content: s1Deck('en'), chatId: null })
    const r = await text('alice', d.doc.id)
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('not_document')
  })
})

describe('checks', () => {
  test('a stale base is refused with the newest version; nothing saved', async () => {
    const now = latest(own).version
    const r = await save('alice', own, now - 1, [{ path: 'blocks[0].text', value: 'Stale' }])
    expect(r.status).toBe(409)
    expect(r.body.error.params).toMatchObject({ reason: 'stale', latest: now })
    expect(latest(own).version).toBe(now)
    expect(fileOf(own).blocks[0]).toMatchObject({ text: 'Summary' })
  })
  test('overflow, too long, empty and control characters come back per field; nothing saved', async () => {
    resetDirectTries()
    const now = latest(own).version
    // wide characters: within the 120 a heading takes, far past the two lines a level 1 heading has on the page
    const long = '가나다라마바사아자차'.repeat(11)
    expect([...long].length).toBeLessThanOrEqual(120)
    const r = await save('alice', own, now, [
      { path: 'blocks[0].text', value: long },
      { path: 'blocks[3].text', value: 'x'.repeat(121) },
      { path: 'blocks[4].items[1]', value: '   ' },
      { path: 'blocks[4].items[2]', value: 'Renewal ‮rate' },
      { path: 'blocks[10].rows[0][0]', value: 'Seoul\u0007' },
    ])
    expect(r.status).toBe(200)
    expect(r.body.saved).toBe(false)
    const by = Object.fromEntries((r.body.problems as { path: string; code: string; max?: number }[]).map((p) => [p.path, p]))
    // the schema step first: too long, empty and control characters
    expect(by['blocks[3].text']).toMatchObject({ code: 'too_long', max: 120 })
    expect(by['blocks[4].items[1]']).toMatchObject({ code: 'empty' })
    expect(by['blocks[4].items[2]']).toMatchObject({ code: 'control' })
    expect(by['blocks[10].rows[0][0]']).toMatchObject({ code: 'control' })
    expect(latest(own).version).toBe(now)
    // then the fit on the page, once the schema passes
    const f = await save('alice', own, now, [{ path: 'blocks[0].text', value: long }])
    expect(f.body.saved).toBe(false)
    expect(f.body.problems).toContainEqual(expect.objectContaining({ path: 'blocks[0].text', code: 'fit' }))
    expect(latest(own).version).toBe(now)
  })
  test('a line break in a one-line field is refused; a paragraph keeps its own', async () => {
    resetDirectTries()
    const now = latest(own).version
    const r = await save('alice', own, now, [{ path: 'blocks[3].text', value: 'Key\nnumbers' }])
    expect(r.body.problems).toContainEqual(expect.objectContaining({ path: 'blocks[3].text', code: 'control' }))
    expect((await save('alice', own, now, [{ path: 'blocks[1].text', value: 'Line one.\nLine two.' }])).body).toMatchObject({ saved: true, version: now + 1 })
  })
  test('a path that is not a text field is 400 bad_field; duplicates are refused', async () => {
    const now = latest(own).version
    const r = await save('alice', own, now, [{ path: 'blocks[8].title', value: 'x' }])
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('bad_field')
    expect((await save('alice', own, now, [{ path: 'blocks[0].text', value: 'a' }, { path: 'blocks[0].text', value: 'b' }])).status).toBe(400)
    expect(latest(own).version).toBe(now)
  })
  test('the pin is kept: the row follows the written file, the viewer never says "changed outside", and the AI can edit next', async () => {
    resetDirectTries()
    const now = latest(own).version
    expect((await save('alice', own, now, [{ path: 'blocks[3].text', value: 'Key numbers' }])).body.saved).toBe(true)
    const row = h.ctx.db.query('SELECT ino, dev, path FROM artifact_docs WHERE id = ?').get(own) as { ino: number; dev: number; path: string }
    const st = fs.statSync(path.join(h.team, row.path))
    expect(Number(row.ino)).toBe(Number(st.ino))
    expect((await get('alice', `/api/artifact-docs/${own}`)).body).toMatchObject({ outside: false, latest: now + 1 })
    // the chat tool's edit on the newest version works (not refused as changed outside)
    const r = await runArtifactDoc(h.ctx, { action: 'edit', id: own, base: now + 1, patch: [{ op: 'set', path: '/blocks/3/text', value: 'Key numbers (AI)' }] }, tc('alice'))
    expect(r.isError).toBeFalsy()
    expect(latest(own)).toMatchObject({ version: now + 2, direct: 0 })
  })
  test('the limits: 10 saves per person per artifact in 10 minutes, then 429; tries 30 a minute', async () => {
    const now = Date.now()
    const ins = h.ctx.db.query('INSERT INTO artifact_doc_versions (doc_id, version, sha256, size, asked_by, created_at, request_scope, direct) VALUES (?,?,?,?,?,?,?,1)')
    expect(directSaveLimit(h.ctx.db, 'dana', team)).toBeNull()
    for (let k = 0; k < DIRECT_EDIT.perPersonDoc.n; k++) ins.run(team, 1000 + k, 'x', 1, 'dana', new Date(now - 60_000).toISOString(), 'asker')
    expect(directSaveLimit(h.ctx.db, 'dana', team, now)).toMatchObject({ limit: 'person_doc' })
    // ten minutes later the window is past
    expect(directSaveLimit(h.ctx.db, 'dana', team, now + DIRECT_EDIT.perPersonDoc.ms)).toBeNull()
    h.ctx.db.query('DELETE FROM artifact_doc_versions WHERE doc_id = ? AND version >= 1000').run(team)
    // the route: 429 after the access checks
    resetDirectTries()
    for (let k = 0; k < DIRECT_EDIT.triesPerMinute; k++) await save('bob', team, 999, [{ path: 'blocks[0].text', value: 'x' }])
    const r = await save('bob', team, 999, [{ path: 'blocks[0].text', value: 'x' }])
    expect(r.status).toBe(429)
    // a viewer still gets 403 first, never a 429
    expect((await save('erin', own, 1, [{ path: 'blocks[0].text', value: 'x' }])).status).toBe(403)
    resetDirectTries()
  })
})

describe('the lock', () => {
  test('a hold: the request box\'s AI edit waits in the queue, a chat edit and another\'s restore are busy; release runs it', async () => {
    resetDirectTries()
    const base = latest(team).version
    const hl = await hold('alice', team)
    expect(hl).toMatchObject({ status: 200, body: { held: true, latest: base, aiRunning: false } })
    expect(editBusy(h.ctx.db, team)).toBe(true)
    const q = await send('bob', 'POST', `/api/artifact-docs/${team}/edits`, { request: aiHeading(team, '요약 (AI)') })
    expect(q.status).toBe(200)
    expect(q.body.edit.status).toBe('queued')
    await Bun.sleep(1500)
    expect((await get('bob', `/api/artifact-docs/${team}/edits`)).body.items[0]).toMatchObject({ status: 'queued' })
    // an ordinary chat's artifact_doc edit and bob's restore are refused while alice holds it
    await expect(runArtifactDoc(h.ctx, { action: 'edit', id: team, base, patch: [{ op: 'set', path: '/blocks/0/text', value: 'x' }] }, tc('bob'))).rejects.toThrow(/busy/)
    const rs = await send('bob', 'POST', `/api/artifact-docs/${team}/restore`, { version: 1 })
    expect(rs.status).toBe(409)
    expect(rs.body.error.params.reason).toBe('busy')
    // alice's own save goes through, under the waiting request
    expect((await save('alice', team, base, [{ path: 'blocks[3].text', value: '핵심 숫자들' }])).body).toMatchObject({ saved: true, version: base + 1 })
    // her save ended her hold: the waiting request runs now, on her version
    const e = await settled('bob', team, q.body.edit.id)
    expect(e).toMatchObject({ status: 'done', version: base + 2 })
    expect(fileOf(team).blocks[0]).toMatchObject({ text: '요약 (AI)' })
    expect(fileOf(team).blocks[3]).toMatchObject({ text: '핵심 숫자들' })
  })
  test('Cancel (release) lets a waiting AI edit start', async () => {
    const base = latest(team).version
    await hold('alice', team)
    const q = await send('bob', 'POST', `/api/artifact-docs/${team}/edits`, { request: aiHeading(team, '요약 2') })
    expect(q.body.edit.status).toBe('queued')
    expect((await release('alice', team)).status).toBe(204)
    expect(heldNow(team)).toBe(false)
    expect(await settled('bob', team, q.body.edit.id)).toMatchObject({ status: 'done', version: base + 1 })
  })
  test('an AI edit running: the editor sees it, and Save is refused as busy until it ends (then stale)', async () => {
    resetDirectTries()
    const base = latest(team).version
    const q = await send('bob', 'POST', `/api/artifact-docs/${team}/edits`, { request: aiHeading(team, '요약 3', 2500) })
    expect(q.body.edit.status).toBe('running')
    expect((await text('alice', team)).body).toMatchObject({ version: base, aiRunning: true })
    expect((await hold('alice', team)).body).toMatchObject({ held: true, aiRunning: true })
    const r = await save('alice', team, base, [{ path: 'blocks[3].text', value: '바꿈' }])
    expect(r.status).toBe(409)
    expect(r.body.error.params.reason).toBe('busy')
    await settled('bob', team, q.body.edit.id)
    expect((await hold('alice', team)).body).toMatchObject({ latest: base + 1, aiRunning: false })
    const s = await save('alice', team, base, [{ path: 'blocks[3].text', value: '바꿈' }])
    expect(s.status).toBe(409)
    expect(s.body.error.params).toMatchObject({ reason: 'stale', latest: base + 1 })
    await release('alice', team)
  })
  test('a hold ends 60 s after the last renew; holds of one artifact block 15 minutes in all, a release does not restart it', () => {
    const t0 = Date.now()
    expect(holdDoc(h.ctx, 'hx', 'alice', t0)).toEqual({ until: t0 + DIRECT_HOLD.ttlMs })
    expect(heldNow('hx', undefined, t0 + 1000)).toBe(true)
    // her own hold never refuses her own change
    expect(heldNow('hx', 'alice', t0 + 1000)).toBe(false)
    expect(heldNow('hx', undefined, t0 + DIRECT_HOLD.ttlMs + 1)).toBe(false)
    // release, then hold again at once: the same window, not a new 15 minutes
    releaseHold(h.ctx, 'hx', 'alice')
    expect(holdDoc(h.ctx, 'hx', 'alice', t0 + 60_000)).toEqual({ until: t0 + 120_000 })
    // renewed as the page does, then released and taken again near the end: still the first window's end
    for (let at = t0 + 90_000; at < t0 + DIRECT_HOLD.maxMs - 60_000; at += 30_000) holdDoc(h.ctx, 'hx', 'alice', at)
    releaseHold(h.ctx, 'hx', 'alice')
    expect(holdDoc(h.ctx, 'hx', 'alice', t0 + DIRECT_HOLD.maxMs - 10_000)).toEqual({ until: t0 + DIRECT_HOLD.maxMs })
    expect(holdDoc(h.ctx, 'hx', 'alice', t0 + DIRECT_HOLD.maxMs)).toBeNull()
    releaseHold(h.ctx, 'hx', 'alice')
    expect(holdDoc(h.ctx, 'hx', 'alice', t0 + DIRECT_HOLD.maxMs + 1000)).toBeNull()
    expect(heldNow('hx', undefined, t0 + DIRECT_HOLD.maxMs + 1000)).toBe(false)
    // only once nothing blocked for the cool-down does a new window start
    expect(holdDoc(h.ctx, 'hx', 'alice', t0 + DIRECT_HOLD.maxMs + DIRECT_HOLD.coolMs + 1000)).not.toBeNull()
    releaseHold(h.ctx, 'hx', 'alice')
    _holds.clear()
  })
  test('two editors chaining their holds share one window: no 15 more minutes for the second', () => {
    const t0 = Date.now()
    // alice edits for 10 minutes, renewing as the page does
    for (let at = t0; at < t0 + 10 * 60_000; at += 30_000) expect(holdDoc(h.ctx, 'hy', 'alice', at)).not.toBeNull()
    // bob takes over at 10 minutes, alice leaves
    expect(holdDoc(h.ctx, 'hy', 'bob', t0 + 10 * 60_000)).toEqual({ until: t0 + 11 * 60_000 })
    releaseHold(h.ctx, 'hy', 'alice')
    for (let at = t0 + 10.5 * 60_000; at < t0 + 14.5 * 60_000; at += 30_000) holdDoc(h.ctx, 'hy', 'bob', at)
    expect(holdDoc(h.ctx, 'hy', 'bob', t0 + 14.5 * 60_000)).toEqual({ until: t0 + DIRECT_HOLD.maxMs })
    // past the window: neither may hold, and nothing is held any more
    expect(holdDoc(h.ctx, 'hy', 'bob', t0 + DIRECT_HOLD.maxMs + 1)).toBeNull()
    expect(holdDoc(h.ctx, 'hy', 'alice', t0 + DIRECT_HOLD.maxMs + 60_000)).toBeNull()
    expect(heldNow('hy', undefined, t0 + DIRECT_HOLD.maxMs + 60_000)).toBe(false)
    _holds.clear()
  })
  test('a waiting request gets its turn after DIRECT_HOLD.queueWaitMs even while someone holds; the holder\'s Save is then stale', async () => {
    resetDirectTries()
    const base = latest(team).version
    expect((await hold('alice', team)).body.held).toBe(true)
    const q = await send('bob', 'POST', `/api/artifact-docs/${team}/edits`, { request: aiHeading(team, '요약 (기다림 끝)') })
    expect(q.status, JSON.stringify(q.body)).toBe(200)
    expect(q.body.edit.status).toBe('queued')
    // asked longer ago than the bound
    h.ctx.db.query('UPDATE artifact_edit_requests SET created_at = ? WHERE id = ?').run(new Date(Date.now() - DIRECT_HOLD.queueWaitMs - 1000).toISOString(), q.body.edit.id)
    expect((await hold('alice', team)).body.held).toBe(true)
    // (backdated, it is older than bob's last three in the list: read from its row)
    const row = () => h.ctx.db.query('SELECT status, result_version FROM artifact_edit_requests WHERE id = ?').get(q.body.edit.id) as { status: string; result_version: number | null }
    for (let end = Date.now() + 45_000; !['done', 'failed'].includes(row().status) && Date.now() < end;) await Bun.sleep(150)
    expect(row()).toEqual({ status: 'done', result_version: base + 1 })
    const s = await save('alice', team, base, [{ path: 'blocks[3].text', value: '늦음' }])
    expect(s.body.error.params).toMatchObject({ reason: 'stale', latest: base + 1 })
    await release('alice', team)
  })
  test('a request that waited past its time never got a turn: it fails as timeout and is refunded', async () => {
    const id = crypto.randomUUID()
    h.ctx.db.query("INSERT INTO artifact_edit_requests (id, doc_id, user_id, request, status, created_at) VALUES (?,?,?,?,'queued',?)").run(id, team, 'bob', 'x', new Date(Date.now() - 30 * 60_000).toISOString())
    pump(h.ctx, team)
    expect(h.ctx.db.query('SELECT status, error, counted FROM artifact_edit_requests WHERE id = ?').get(id)).toEqual({ status: 'failed', error: 'timeout', counted: 0 })
  })
  test('a holder\'s own chat edit is not refused by their own hold; another person\'s is', async () => {
    const base = latest(team).version
    await hold('alice', team)
    await expect(runArtifactDoc(h.ctx, { action: 'edit', id: team, base, patch: [{ op: 'set', path: '/blocks/3/text', value: 'bob' }] }, tc('bob'))).rejects.toThrow(/busy/)
    const r = await runArtifactDoc(h.ctx, { action: 'edit', id: team, base, patch: [{ op: 'set', path: '/blocks/3/text', value: '앨리스 채팅' }] }, tc('alice'))
    expect(r.isError).toBeFalsy()
    await release('alice', team)
  })
})

describe('escaping in every renderer', () => {
  test('typed markup and typst code reach the HTML, the typst source and the Word file only as text', async () => {
    resetDirectTries()
    const base = latest(own).version
    const evil = '<script>alert(1)</script> & "q" #panic("x") ]'
    const cell = '</td><img src=x onerror=alert(1)>'
    const r = await save('alice', own, base, [{ path: 'blocks[1].text', value: evil }, { path: 'blocks[10].rows[0][0]', value: cell }, { path: 'blocks[2].text', value: '"]) #panic("y")' }])
    expect(r.body).toMatchObject({ saved: true })
    const pages = await get('alice', `/api/artifact-docs/${own}/pages`)
    const html = pages.body.pages[0].html as string
    expect(html).not.toContain('<script>alert(1)')
    expect(html).not.toContain('<img src=x')
    expect(html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    const D1 = artifactTemplate('D1')!
    const content = fileOf(own)
    const src = D1.print!.typst!(content, { lang: 'en', title: 'Alice report' }).source
    // outside string literals no typst call from the typed text
    const outside = src.replace(/"(?:[^"\\]|\\.)*"/g, '""')
    expect(outside).not.toContain('panic')
    const docx = await D1.word!.docx(content, { lang: 'en', title: 'Alice report', read: () => null })
    const xml = new TextDecoder().decode(readZip(Buffer.from(docx)).find((e) => e.name === 'word/document.xml')!.data)
    expect(xml).not.toContain('<script>')
    expect(xml).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(xml).not.toContain('<img src=x')
  })
})
