// Folder sync: a first send the desktop splits into parts (by meta size, #1118) is one point in Version history, "sent
// the folder for the first time" with the total count (post-merge QA: 2001 files showed as 6 rows, none called the
// first send). desktop/src/main/sync/engine.ts sends one id on every part; server/src/sync/service.ts keeps it on a
// person's first send only; server/src/sync/history.ts shows those parts as one point. Fixture: alice made the team
// project "Parts" with one file in it; erin writes it and links her computer later.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { componentC } from '../../server/src/team-files/component'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncOf } from '../../server/src/sync/service'
import { SyncStore } from '../../desktop/src/main/sync/state'
import { FolderSync, type SyncHttp } from '../../desktop/src/main/sync/engine'

setDefaultTimeout(60_000)
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e-folder-sync-parts-')))
afterAll(() => { if (base.startsWith(fs.realpathSync(os.tmpdir()))) fs.rmSync(base, { recursive: true, force: true }) })

let h: Harness
let erin: Client
let projectId: string, folder: string, erinChat: string
let n = 0

function httpOf(c: Client, fields: Record<string, string>[]): SyncHttp {
  const body = async (res: Response) => { try { return await res.json() } catch { return null } }
  return {
    json: async (method, p, b) => { const res = await c.raw(method, p, b); return { status: res.status, body: await body(res) } },
    download: async (p, file, max) => {
      const res = await h.fetch(p, { headers: { cookie: c.cookie! } })
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > max) throw new Error('too large')
      fs.writeFileSync(file, buf, { mode: 0o600, flag: 'wx' })
      return res.status
    },
    form: async (p, f, file) => {
      fields.push(f)
      const form = new FormData()
      for (const [k, v] of Object.entries(f)) form.set(k, v)
      form.set('file', new File([new Uint8Array(file)], 'send.zip'))
      const res = await h.fetch(p, { method: 'POST', body: form, headers: { cookie: c.cookie!, 'x-mycel-csrf': '1' } })
      return { status: res.status, body: await body(res) }
    },
    put: async (p, bytes) => {
      const res = await h.fetch(p, { method: 'PUT', body: new Uint8Array(bytes), headers: { cookie: c.cookie!, 'x-mycel-csrf': '1', 'content-type': 'application/octet-stream' } })
      return { status: res.status, body: await body(res) }
    },
  }
}
function computer(c: Client, fields: Record<string, string>[]) {
  const root = path.join(base, `c${++n}`)
  fs.mkdirSync(root, { recursive: true })
  const sync = new FolderSync({
    key: `team/erin/${projectId}`, root, store: new SyncStore(path.join(base, `ud${n}`, 'folder-sync')), http: httpOf(c, fields),
    words: { teamCopy: 'Team version', yourCopy: 'Your version', beforeLinking: (x: string) => `${x} (before linking)` }, stableMs: 0,
    trash: async (abs) => { fs.rmSync(abs); return true }, running: async () => false, tmpDir: path.join(base, `tmp${n}`), sleep: async () => {},
  })
  return { root, run: () => sync.sync({ chatId: erinChat, ask: async () => 'yes' as const, retryMs: 0 }) }
}
const put = (root: string, rel: string, s: string) => { fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true }); fs.writeFileSync(path.join(root, rel), s) }
const syncId = () => (h.ctx.db.query("SELECT id FROM sync_roots WHERE project_id = ? AND kind = 'project'").get(projectId) as { id: string }).id

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('e-folder-sync-parts')
  const owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  const e = await addMember(h, owner, { username: 'erin' })
  erin = e.client
  const p = await a.client.call('POST', '/api/projects', { name: 'Parts', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: e.id }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  // the team folder holds a file before anyone links: its own point comes first, so the first send has a parent
  put(path.join(componentC(h.ctx).files.root, folder), 'brief.md', '# Brief\n')
  erinChat = (await erin.call('POST', '/api/chats', { projectId })).id
}, 60_000)
afterAll(() => h?.close())
afterEach(() => { (syncOf(h.ctx) as unknown as { recent: Map<string, number[]> }).recent.clear() })

describe('a first send in parts', () => {
  test('is one point: the first send, the total count, every part\'s files; a later send in parts is not', async () => {
    const fields: Record<string, string>[] = []
    const c = computer(erin, fields)
    for (let i = 0; i < 2001; i++) put(c.root, `many/d${i % 20}/f${i}.txt`, `file ${i}\n`)
    const r = await c.run()
    expect(r.outcome).toBe('synced')
    expect(r.sent).toBe(2001)
    // the desktop sent it in parts, one id on every part
    const parts = fields.filter((f) => f.meta)
    // (the first try, onto a folder that holds a file already, comes back to receive it first: nothing lands from it)
    const landed = parts.filter((f) => JSON.parse(f.meta!).base !== null)
    expect(landed.length).toBeGreaterThan(1)
    expect(new Set(landed.map((f) => f.sendId)).size).toBe(1)
    expect(landed[0]!.sendId).toMatch(/^[0-9a-f-]{36}$/)

    const list = await erin.call('GET', `/api/sync/${syncId()}/history`)
    const computerPoints = list.points.filter((p: { kind: string }) => p.kind === 'computer')
    expect(computerPoints).toHaveLength(1)
    expect(computerPoints[0]).toMatchObject({ kind: 'computer', first: true, files: 2001 })
    // the team folder's own point is still there, below it
    expect(list.points.at(-1)).toMatchObject({ kind: 'team' })
    expect(list.points.at(-1).first).toBeUndefined()
    // its file list holds every part's files
    const files = await erin.call('GET', `/api/sync/${syncId()}/history/${computerPoints[0].commit}`)
    expect(files.files).toHaveLength(2001)
    // paging counts points: the first page of one is the first send, and more follows
    const one = await erin.call('GET', `/api/sync/${syncId()}/history?limit=1`)
    expect(one.points.map((p: { commit: string }) => p.commit)).toEqual([computerPoints[0].commit])
    expect(one.more).toBe(true)
    const two = await erin.call('GET', `/api/sync/${syncId()}/history?offset=1&limit=1`)
    expect(two.points).toEqual([list.points.at(-1)])
    expect(two.more).toBe(false)

    // a second send in parts by the same person: ordinary points, none called the first send
    for (let i = 0; i < 2001; i++) put(c.root, `more/d${i % 20}/g${i}.txt`, `more ${i}\n`)
    const before = fields.length
    expect((await c.run()).outcome).toBe('synced')
    expect(fields.length - before).toBeGreaterThan(1)
    const after = await erin.call('GET', `/api/sync/${syncId()}/history`)
    const sends = after.points.filter((p: { kind: string }) => p.kind === 'computer')
    expect(sends.length).toBe(1 + fields.length - before)
    expect(sends.filter((p: { first?: true }) => p.first)).toHaveLength(1)
    expect(sends.at(-1)).toMatchObject({ first: true, files: 2001 })
  })
})
