// Editing an artifact through the AI (artifacts PR 8; docs/design/artifacts.md §6.4, §7; decision
// docs/decisions/20261209-artifacts-ai-edit.md), on the whole app with the fake engine: who may ask (the owner, a
// folder-rules writer, an edit grant; never a view grant or a guest), the lock and the queue (one running, at most 3
// waiting, a restore refused as busy meanwhile), the limits, a stale base, and what the edit session's artifact_doc shows
// a grant editor (masked pictures, no paths, only its one artifact, read and edit only).
import fs from 'node:fs'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { createDoc, versionsOf } from '../../server/src/artifacts/store'
import { resetArtifactDocRestores } from '../../server/src/artifacts/http'
import { ARTIFACT_EDIT, editLimitHit, queueEdit, resumeEdits, stopEditTimer, withRestoreLock } from '../../server/src/artifacts/edit-session'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { HIDDEN_PICTURE } from '../../server/src/artifacts/validate'
import { TurnFiles, type ToolCtx } from '../../server/src/files/service'
import { startHarness, type Harness } from '../lib/b-harness'
import { deck, dropTestTemplates, TEST_SLIDES, useTestTemplates } from '../lib/artifact-test-template'

setDefaultTimeout(90_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAAAAAA6fptVAAAACklEQVR4nGNoAAAAggCBd81ytgAAAABJRU5ErkJggg==', 'base64')

let h: Harness
let own = '', ownPath = '', team = '', teamPath = ''
const tc = (who: string, turnId: string | null = null): ToolCtx => ({ user: h.ctx.files.principal(who), turnId, files: new TurnFiles() })
const json = async (r: Response) => ({ status: r.status, body: await r.json().catch(() => null) as any })
const post = (who: string, p: string, body: unknown) => h.req(who, p, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(json)
const put = (who: string, p: string, body: unknown) => h.req(who, p, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then(json)
const get = (who: string, p: string) => h.req(who, p).then(json)
const ask = (who: string, id: string, request: string) => post(who, `/api/artifact-docs/${id}/edits`, { request })
/** read, then edit the cover title on the version read */
const editText = (id: string, title: string, o: { sleep?: number } = {}) => fake(
  ...(o.sleep ? [{ sleep: o.sleep }] : []),
  { tool: 'artifact_doc', args: { action: 'read', id } },
  { tool: 'artifact_doc', args: { action: 'edit', id, patch: [{ op: 'set', path: '/slides/0/slots/title', value: title }] }, fromLastInt: { base: 'Showing version (\\d+)' } },
  { say: 'Changed the title.' },
)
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
const titleOf = (id: string) => {
  const d = h.ctx.db.query('SELECT path FROM artifact_docs WHERE id = ?').get(id) as { path: string }
  return JSON.parse(fs.readFileSync(path.join(h.team, d.path), 'utf8')).content.slides[0].slots.title as string
}
const grant = (id: string, edit?: boolean) => ({ subjectType: 'user', subjectId: id, ...(edit !== undefined ? { edit } : {}) })

beforeAll(async () => {
  h = await startHarness({ name: 'artifacts-ai-edit-api', askUserTimeoutMs: 5000, stallTimeoutMs: 60_000 })
  useTestTemplates()
  fs.mkdirSync(path.join(h.team, 'users/alice'), { recursive: true })
  fs.writeFileSync(path.join(h.team, 'users/alice/secret-photo.png'), PNG)
  // alice's own deck with a picture only she can open, in users/alice/Artifacts
  const c = deck('en')
  c.slides.splice(1, 0, { layout: 'picture', slots: { title: 'Office', photo: { path: 'users/alice/secret-photo.png' } } })
  const d = await createDoc(h.ctx, tc('alice'), { template: TEST_SLIDES, title: 'Alice deck', content: c, chatId: null, request: 'from my private notes' })
  own = d.doc.id; ownPath = d.doc.path
  // a team deck in shared/ (everyone writes there)
  const tctx = { ...tc('alice'), confirmWidening: async () => null }
  const t = await createDoc(h.ctx, tctx, { template: TEST_SLIDES, title: 'Team deck', content: deck('en'), chatId: null, place: 'shared/Artifacts' })
  team = t.doc.id; teamPath = t.doc.path
  // bob may edit alice's deck by a grant; erin only view it
  expect((await put('alice', '/api/files/shares', { path: ownPath, add: [grant('bob', true), grant('erin')] })).status).toBe(200)
})
afterAll(async () => { stopEditTimer(h.ctx); dropTestTemplates(); await h?.close() })

describe('who may ask', () => {
  test('the owner: the AI saves a new version named after her, with her words', async () => {
    const r = await ask('alice', own, editText(own, 'Owner title'))
    expect(r.status).toBe(200)
    expect(r.body.edit).toMatchObject({ mine: true, askedBy: { id: 'alice' } })
    const e = await settled('alice', own, r.body.edit.id)
    expect(e).toMatchObject({ status: 'done', version: 2, error: null })
    expect(e.reply).toContain('Changed the title')
    expect(titleOf(own)).toBe('Owner title')
    const v = versionsOf(h.ctx.db, own).at(-1)!
    expect(v).toMatchObject({ version: 2, asked_by: 'alice', request_scope: 'all' })
    expect(v.request).toContain('Owner title')
    // §6.5: audited as artifact.edit with the version
    const a = h.ctx.db.query("SELECT actor_id, detail FROM audit_log WHERE action = 'artifact.edit' ORDER BY id DESC LIMIT 1").get() as { actor_id: string; detail: string }
    expect(a.actor_id).toBe('alice')
    expect(JSON.parse(a.detail)).toMatchObject({ version: 2 })
    // the edit chat is gone once the request ended, and was never in the chat list
    const row = h.ctx.db.query('SELECT chat_id, turn_id FROM artifact_edit_requests WHERE id = ?').get(e.id) as { chat_id: string | null; turn_id: string }
    expect(row.chat_id).toBeNull()
    const list = await get('alice', '/api/chats')
    expect(JSON.stringify(list.body)).not.toContain('Artifact edit')
  })

  test('a folder-rules writer: bob changes the team deck in shared/', async () => {
    const r = await ask('bob', team, editText(team, 'Bob team title'))
    expect(r.status).toBe(200)
    const e = await settled('bob', team, r.body.edit.id)
    expect(e.status).toBe('done')
    expect(titleOf(team)).toBe('Bob team title')
    expect(versionsOf(h.ctx.db, team).at(-1)).toMatchObject({ asked_by: 'bob' })
  })

  test('an edit grant: bob changes alice\'s own deck; the file stays hers, the version names him', async () => {
    const r = await ask('bob', own, editText(own, 'Grant title'))
    expect(r.status).toBe(200)
    const e = await settled('bob', own, r.body.edit.id)
    expect(e.status).toBe('done')
    expect(titleOf(own)).toBe('Grant title')
    expect(fs.existsSync(path.join(h.team, ownPath))).toBe(true)
    expect(versionsOf(h.ctx.db, own).at(-1)).toMatchObject({ asked_by: 'bob' })
    // alice sees that bob asked and the state, never his words in the list (they come with the version)
    const list = await get('alice', `/api/artifact-docs/${own}/edits`)
    expect(list.body.items.find((x: { id: string }) => x.id === e.id)).toBeUndefined()
  })

  test('a view grant is refused (403 read_only), and nothing is queued', async () => {
    const before = (h.ctx.db.query('SELECT COUNT(*) n FROM artifact_edit_requests').get() as { n: number }).n
    const r = await ask('erin', own, 'make it blue')
    expect(r.status).toBe(403)
    expect(r.body.error.params.reason).toBe('read_only')
    expect((h.ctx.db.query('SELECT COUNT(*) n FROM artifact_edit_requests').get() as { n: number }).n).toBe(before)
  })

  test('a guest is refused, and someone it is not shared with gets the 404 of a missing one', async () => {
    h.ctx.db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()
    try {
      const r = await ask('erin', own, 'make it blue')
      expect([403, 404]).toContain(r.status)
    } finally { h.ctx.db.query("UPDATE users SET guest = 0 WHERE id = 'erin'").run() }
    const missing = await ask('carol', 'AAAAAAAAAAAAAAAAAAAAAA', 'x')
    const r = await ask('carol', own, 'x')
    expect(r.status).toBe(404)
    expect(r.body.error.code).toBe(missing.body.error.code)
  })
})

describe('the lock, the queue and restore', () => {
  test('one runs, three wait in order, a fifth is refused; a restore meanwhile is busy; all end on the newest', async () => {
    const first = await ask('alice', team, editText(team, 'Q1', { sleep: 2500 }))
    expect(first.status).toBe(200)
    expect(first.body.edit.status).toBe('running')
    const waiting = []
    for (const [i, who] of (['bob', 'alice', 'bob'] as const).entries()) {
      const r = await ask(who, team, editText(team, `Q${i + 2}`))
      expect(r.status).toBe(200)
      expect(r.body.edit).toMatchObject({ status: 'queued', position: i + 1 })
      waiting.push(r.body.edit.id as string)
    }
    const list = await get('dana', `/api/artifact-docs/${team}/edits`)
    expect(list.body.items.slice(0, 4).map((x: { status: string }) => x.status)).toEqual(['running', 'queued', 'queued', 'queued'])
    // another person's words never show in the list
    expect(list.body.items.every((x: { request: string | null }) => x.request === null)).toBe(true)
    const full = await ask('alice', team, editText(team, 'Q5'))
    expect(full.status).toBe(409)
    expect(full.body.error.params.reason).toBe('queue_full')
    // a person's restore takes the same lock (§7.2)
    resetArtifactDocRestores()
    const busy = await post('alice', `/api/artifact-docs/${team}/restore`, { version: 1 })
    expect(busy.status).toBe(409)
    expect(busy.body.error.params.reason).toBe('busy')
    const ends = [await settled('alice', team, first.body.edit.id)]
    for (const [i, id] of waiting.entries()) ends.push(await settled(i === 1 ? 'alice' : 'bob', team, id))
    expect(ends.map((e) => e.status)).toEqual(['done', 'done', 'done', 'done'])
    // each on the newest version: four new versions in order, none lost
    const vs = ends.map((e) => e.version as number)
    expect(vs).toEqual([...vs].sort((a, b) => a - b))
    expect(new Set(vs).size).toBe(4)
    expect(titleOf(team)).toBe('Q4')
    // free again: the restore goes through
    const ok = await post('alice', `/api/artifact-docs/${team}/restore`, { version: 1 })
    expect(ok.status).toBe(200)
  })

  test('a restore being saved holds the lock: an edit asked meanwhile waits, then runs', async () => {
    const { withRestoreLock } = await import('../../server/src/artifacts/edit-session')
    let release!: () => void
    const held = withRestoreLock(h.ctx, team, () => new Error('busy'), () => new Promise<void>((res) => { release = res }))
    const r = await ask('bob', team, editText(team, 'After restore'))
    expect(r.status).toBe(200)
    expect(r.body.edit.status).toBe('queued')
    release()
    await held
    const e = await settled('bob', team, r.body.edit.id)
    expect(e.status).toBe('done')
  })

  test('an edit that runs past its time is stopped and fails as timeout', async () => {
    const max = ARTIFACT_EDIT.maxMs
    ;(ARTIFACT_EDIT as { maxMs: number }).maxMs = 1500
    try {
      const r = await ask('alice', team, fake({ sleep: 20_000 }, { say: 'late' }))
      const e = await settled('alice', team, r.body.edit.id)
      expect(e).toMatchObject({ status: 'failed', error: 'timeout', version: null })
    } finally { (ARTIFACT_EDIT as { maxMs: number }).maxMs = max }
  })

  test('an answer that saved nothing fails as no_change', async () => {
    const r = await ask('alice', team, fake({ say: 'I cannot do that.' }))
    const e = await settled('alice', team, r.body.edit.id)
    expect(e).toMatchObject({ status: 'failed', error: 'no_change' })
    expect(e.reply).toContain('cannot')
  })
})

describe('limits', () => {
  const fill = (n: number, o: { user: string; doc: string; ago?: number }) => {
    const at = new Date(Date.now() - (o.ago ?? 1000)).toISOString()
    for (let i = 0; i < n; i++) h.ctx.db.query("INSERT INTO artifact_edit_requests (id, doc_id, user_id, request, status, error, created_at) VALUES (?,?,?,?,'failed','test',?)").run(crypto.randomUUID(), o.doc, o.user, 'x', at)
  }
  test('10 per person per artifact per 10 minutes, 120 per person a day, 30 per artifact', async () => {
    h.ctx.db.query('DELETE FROM artifact_edit_requests').run()
    fill(10, { user: 'bob', doc: own })
    let r = await ask('bob', own, 'again')
    expect(r.status).toBe(429)
    expect(r.body.error.params.limit).toBe('person_doc')
    expect(Number(r.body.error.retryAfter ?? 1)).toBeGreaterThan(0)
    // a viewer still gets 403 first, never a 429
    fill(10, { user: 'erin', doc: own })
    expect((await ask('erin', own, 'x')).status).toBe(403)
    h.ctx.db.query('DELETE FROM artifact_edit_requests').run()
    fill(120, { user: 'bob', doc: team, ago: 3600_000 })
    r = await ask('bob', own, 'again')
    expect(r.status).toBe(429)
    expect(r.body.error.params.limit).toBe('person_day')
    h.ctx.db.query('DELETE FROM artifact_edit_requests').run()
    fill(15, { user: 'carol', doc: team }); fill(15, { user: 'dana', doc: team })
    r = await ask('alice', team, 'again')
    expect(r.status).toBe(429)
    expect(r.body.error.params.limit).toBe('doc')
    h.ctx.db.query('DELETE FROM artifact_edit_requests').run()
  })
})

/** a running request of `who` on `doc` with its chat and turn, as edit-session.ts makes them (no engine) */
function session(who: string, doc: string, o: { turnStatus?: string; ago?: number } = {}): string {
  const chat = crypto.randomUUID(), turn = crypto.randomUUID(), now = new Date(Date.now() - (o.ago ?? 0)).toISOString()
  h.ctx.db.query("INSERT INTO chats (id, user_id, title, title_source, engine, created_at, updated_at) VALUES (?,?,'Artifact edit','user','claude-code',?,?)").run(chat, who, now, now)
  h.ctx.db.query("INSERT INTO turns (id, chat_id, user_id, engine, status) VALUES (?,?,?,'claude-code',?)").run(turn, chat, who, o.turnStatus ?? 'running')
  h.ctx.db.query("INSERT INTO artifact_edit_requests (id, doc_id, user_id, request, status, chat_id, turn_id, created_at, started_at) VALUES (?,?,?,?,'running',?,?,?,?)").run(crypto.randomUUID(), doc, who, 'typed words', chat, turn, now, now)
  return turn
}
const end = (turn: string) => h.ctx.db.query("UPDATE artifact_edit_requests SET status = 'done' WHERE turn_id = ?").run(turn)

describe('the edit session\'s artifact_doc (§6.4)', () => {

  test('a grant editor reads masked content: no picture path, no file path, no source chat, no creator words', async () => {
    const turn = session('bob', own)
    try {
      const r = await runArtifactDoc(h.ctx, { action: 'read', id: own }, tc('bob', turn))
      const all = r.text + JSON.stringify(r.structured)
      expect(all).toContain(HIDDEN_PICTURE)
      expect(all).not.toContain('secret-photo')
      expect(all).not.toContain('users/alice')
      expect(all).not.toContain('from my private notes')
      expect(all).not.toContain('sourceChatId')
    } finally { end(turn) }
  })

  test('only read and edit of its one artifact', async () => {
    const turn = session('bob', own)
    try {
      for (const a of [{ action: 'read' as const, id: team }, { action: 'templates' as const }, { action: 'create' as const, template: 'T0', title: 'x', content: deck('en') }, { action: 'restore' as const, id: own, version: 1 }]) {
        const r = await runArtifactDoc(h.ctx, a, tc('bob', turn))
        expect(r.isError).toBe(true)
        expect(r.text).toContain('one artifact only')
      }
    } finally { end(turn) }
    // after the request ended nothing more is saved from its chat
    const r = await runArtifactDoc(h.ctx, { action: 'read', id: own }, tc('bob', turn))
    expect(r.isError).toBe(true)
  })

  test('a stale base is refused; a problem never names a hidden picture', async () => {
    const turn = session('bob', own)
    try {
      const latest = versionsOf(h.ctx.db, own).at(-1)!.version
      let err: { code?: string } | null = null
      try { await runArtifactDoc(h.ctx, { action: 'edit', id: own, base: latest - 1, patch: [{ op: 'set', path: '/slides/0/slots/title', value: 'x' }] }, tc('bob', turn)) } catch (e) { err = e as { code?: string } }
      expect(err?.code).toBe('stale')
      // a title too long and a picture moved: the problems say nothing of the hidden one's path
      const r = await runArtifactDoc(h.ctx, { action: 'edit', id: own, base: latest, patch: [{ op: 'set', path: '/slides/0/slots/title', value: 'x'.repeat(200) }, { op: 'set', path: '/slides/1/slots/photo', value: { path: 'groups/finance/nothing.png' } }] }, tc('bob', turn))
      expect(r.isError).toBe(true)
      expect(r.text + JSON.stringify(r.structured ?? {})).not.toContain('secret-photo')
    } finally { end(turn) }
  })

  test('a view grant in a session still never writes', async () => {
    const turn = session('erin', own)
    try {
      let err: Error | null = null
      try { await runArtifactDoc(h.ctx, { action: 'edit', id: own, base: versionsOf(h.ctx.db, own).at(-1)!.version, patch: [{ op: 'set', path: '/slides/0/slots/title', value: 'x' }] }, tc('erin', turn)) } catch (e) { err = e as Error }
      expect(err?.message).toContain('read-only')
    } finally { end(turn) }
  })

  test('outside a session the tool stays on the folder rules (a grant does not open it)', async () => {
    let text = ''
    try { const out = await runArtifactDoc(h.ctx, { action: 'read', id: own }, tc('bob')); text = out.isError ? out.text : 'opened' } catch (e) { text = (e as Error).message }
    expect(text).toContain('no artifact')
  })
})

describe('review of #1328', () => {
  test('at start, requests the last process left running or waiting are settled and their chats purged', async () => {
    h.ctx.db.query('DELETE FROM artifact_edit_requests').run()
    // a turn the restart interrupted, and a request that waited past its time
    const turn = session('bob', team, { turnStatus: 'interrupted', ago: 60_000 })
    const row = h.ctx.db.query('SELECT id, chat_id FROM artifact_edit_requests WHERE turn_id = ?').get(turn) as { id: string; chat_id: string }
    const old = crypto.randomUUID()
    h.ctx.db.query("INSERT INTO artifact_edit_requests (id, doc_id, user_id, request, status, created_at) VALUES (?,?,?,?,'queued',?)").run(old, team, 'alice', 'x', new Date(Date.now() - 30 * 60_000).toISOString())
    resumeEdits(h.ctx)
    const after = h.ctx.db.query('SELECT status, error, chat_id FROM artifact_edit_requests WHERE id = ?').get(row.id) as { status: string; error: string; chat_id: string | null }
    expect(after).toEqual({ status: 'failed', error: 'failed', chat_id: null })
    expect(h.ctx.db.query('SELECT 1 FROM chats WHERE id = ?').get(row.chat_id)).toBeNull()
    expect(h.ctx.db.query('SELECT status, error FROM artifact_edit_requests WHERE id = ?').get(old)).toEqual({ status: 'failed', error: 'timeout' })
    // the routes module runs it when the server starts
    expect(fs.readFileSync(path.join(import.meta.dir, '../../server/src/routes/artifact-docs.ts'), 'utf8')).toContain('resumeEdits(ctx)')
  })

  test('a request that ends while its patch is checked saves nothing', async () => {
    const turn = session('bob', team)
    const before = versionsOf(h.ctx.db, team).length
    const engine = TEST_SLIDES.engine!
    const layout = engine.layout
    // the timer stops it while the patch is being checked
    engine.layout = (x) => { h.ctx.db.query("UPDATE artifact_edit_requests SET status = 'failed', error = 'timeout' WHERE turn_id = ?").run(turn); return layout(x) }
    try {
      const r = await runArtifactDoc(h.ctx, { action: 'edit', id: team, base: before, patch: [{ op: 'set', path: '/slides/0/slots/title', value: 'Too late' }] }, tc('bob', turn))
      expect(r.isError).toBe(true)
      expect(r.text).toContain('over')
    } finally { engine.layout = layout }
    expect(versionsOf(h.ctx.db, team).length).toBe(before)
    expect(titleOf(team)).not.toBe('Too late')
  })

  test('while a restore is being saved, it counts as running for the queue\'s room', async () => {
    h.ctx.db.query('DELETE FROM artifact_edit_requests').run()
    let release!: () => void
    const held = withRestoreLock(h.ctx, team, () => new Error('busy'), () => new Promise<void>((res) => { release = res }))
    const ids: string[] = []
    for (const who of ['alice', 'bob', 'alice']) {
      const r = await ask(who, team, fake({ say: 'nothing to do' }))
      expect(r.body.edit?.status).toBe('queued')
      ids.push(r.body.edit.id)
    }
    const full = await ask('bob', team, fake({ say: 'x' }))
    expect(full.status).toBe(409)
    expect(full.body.error.params.reason).toBe('queue_full')
    release()
    await held
    for (const [i, id] of ids.entries()) expect((await settled(i === 1 ? 'bob' : 'alice', team, id)).status).toBe('failed')
  })

  test('artifact_doc edit and restore from an ordinary chat take the same lock (busy); a stranger learns nothing', async () => {
    const turn = session('bob', team)
    try {
      const latest = versionsOf(h.ctx.db, team).at(-1)!.version
      for (const a of [{ action: 'edit' as const, id: team, base: latest, patch: [{ op: 'set' as const, path: '/slides/0/slots/title', value: 'x' }] }, { action: 'restore' as const, id: team, version: 1 }]) {
        let err: { code?: string } | null = null
        try { await runArtifactDoc(h.ctx, a, tc('alice')) } catch (e) { err = e as { code?: string } }
        expect(err?.code).toBe('busy')
      }
      expect(versionsOf(h.ctx.db, team).at(-1)!.version).toBe(latest)
    } finally { end(turn) }
    // alice's own deck while bob's session runs on it: carol cannot open it, and hears only "no artifact"
    const t2 = session('bob', own)
    try {
      let msg = ''
      try { await runArtifactDoc(h.ctx, { action: 'restore', id: own, version: 1 }, tc('carol')) } catch (e) { msg = (e as Error).message }
      expect(msg).toContain('no artifact')
      expect(msg).not.toContain('busy')
    } finally { end(t2) }
  })

  test('the edit session refuses a confidential artifact by itself', async () => {
    const d = await createDoc(h.ctx, tc('alice'), { template: TEST_SLIDES, title: 'Secret deck', content: deck('en'), chatId: null, confidential: true })
    const turn = session('alice', d.doc.id)
    try {
      for (const a of [{ action: 'read' as const, id: d.doc.id }, { action: 'edit' as const, id: d.doc.id, base: 1, patch: [{ op: 'set' as const, path: '/slides/0/slots/title', value: 'x' }] }]) {
        const r = await runArtifactDoc(h.ctx, a, tc('alice', turn))
        expect(r.isError).toBe(true)
        expect(r.text).toContain('confidential')
      }
      expect(versionsOf(h.ctx.db, d.doc.id).length).toBe(1)
    } finally { end(turn) }
  })

  test('a request that never got a turn is refunded from the limits', async () => {
    h.ctx.db.query('DELETE FROM artifact_edit_requests').run()
    h.ctx.db.query("UPDATE users SET status = 'disabled' WHERE id = 'erin'").run()
    try {
      for (let i = 0; i < ARTIFACT_EDIT.perPersonDoc.n; i++) {
        const r = queueEdit(h.ctx, team, 'erin', 'x')
        expect(h.ctx.db.query('SELECT status, error, counted FROM artifact_edit_requests WHERE id = ?').get(r.id)).toEqual({ status: 'failed', error: 'gone', counted: 0 })
      }
      expect(editLimitHit(h.ctx.db, 'erin', team)).toBeNull()
    } finally { h.ctx.db.query("UPDATE users SET status = 'active' WHERE id = 'erin'").run() }
  })
})
