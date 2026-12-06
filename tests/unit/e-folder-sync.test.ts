// Folder sync, PR 2: the desktop app's side (docs/decisions/20261202-folder-sync.md, "Desktop app";
// desktop/src/main/sync/). The engine runs against the real server (the PR 1a routes on a test harness), so the zip,
// the multipart send, the refusals and the changes list are the real ones. Fixture: olga = owner; alice and dave edit
// the team project "Promo", bob reads only.
//
// Covered: the zips both ways; the walk (links, hard links, the exclusion table both ways); the safe read (a swapped
// file); the safe writes (a symlink parent, a parent swapped before the rename, the trash and its fallback); refused
// folders; the process table (fail closed); first link (Send / Not now; Combine / Use the team's files); send and
// receive; needsCombine; a local edit is never written over; the received-code flag (C1: a teammate, your own other
// computer, an SVG, first link, kept after a restart, cleared only by an answered run, not by an echo of your own
// send); hold while running (C2: code held, media written, the flag set again on release); large deletes; read only;
// media listed, not downloaded, then fetched; a case-only name clash.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'
import { componentC } from '../../server/src/team-files/component'
import { ensureFolderRow, writeFolderAccess } from '../../server/src/admin/folders'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncHooks, syncOf } from '../../server/src/sync/service'
import { readSendZip } from '../../server/src/sync/zip'
import { zipOut } from '../../server/src/system/zip-out'
import { storedZip, readZipFile } from '../../desktop/src/main/sync/zip'
import { readOneLink, scanFolder, SYNC_TEMP_PREFIX } from '../../desktop/src/main/sync/read'
import { dropOldFallback, safeTrash, safeWrite, UnsafePath, writeHooks } from '../../desktop/src/main/sync/write'
import { busyShells, parsePs, runningShells } from '../../desktop/src/main/sync/running'
import { SyncStore } from '../../desktop/src/main/sync/state'
import { FlagStore } from '../../desktop/src/main/sync/flags'
import { judgePath } from '../../shared/src/manifest/exclude'
import { BrowserCall } from '../../shared/src/api/browser'
import { AppBrowserCall, AppBrowserResult } from '../../shared/src/api/browser-app'
import { FolderSync, type SyncAsk, type SyncHttp } from '../../desktop/src/main/sync/engine'
import { syncRefusedFolder } from '../../desktop/src/main/terminal'
import { STRINGS } from '../../desktop/src/common/i18n'

// each new computer receives the whole team folder, which grows over the file: more than the 5 s default on a busy runner
setDefaultTimeout(30_000)
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e-folder-sync-')))
afterAll(() => { if (base.startsWith(fs.realpathSync(os.tmpdir()))) fs.rmSync(base, { recursive: true, force: true }) })
let n = 0
const fresh = (name = 'Promo') => { const d = path.join(base, `c${++n}`, name); fs.mkdirSync(d, { recursive: true }); return d }
const put = (root: string, rel: string, data: string | Buffer) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data) }
const read = (root: string, rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const PNG = (size: number) => { const b = Buffer.alloc(size, 7); Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(b); return b }

describe('the zips', () => {
  test('a send zip passes the server\'s reader: names, bytes, exec bits', () => {
    const zip = storedZip([{ name: 'index.html', data: Buffer.from('<h1>x</h1>'), exec: false }, { name: 'bin/run.sh', data: Buffer.from('echo hi\n'), exec: true }, { name: 'é.txt', data: Buffer.from('nfc'), exec: false }])
    const got = readSendZip(zip)
    expect(got.map((f) => [f.path, f.bytes.toString(), f.exec])).toEqual([['index.html', '<h1>x</h1>', false], ['bin/run.sh', 'echo hi\n', true], ['é.txt', 'nfc', false]])
  })
  test('the server\'s streamed zip (deflate, data descriptors) reads back; an entry over its cap is refused', async () => {
    const parts: Uint8Array[] = []
    const now = new Date()
    for await (const c of zipOut([{ name: 'changes.json', mtime: now, size: 2, data: async function* () { yield Buffer.from('{}') } }, { name: 'files/a.js', mtime: now, size: 6000, data: async function* () { yield Buffer.alloc(6000, 97) } }])) parts.push(c)
    const file = path.join(base, 'out.zip')
    fs.writeFileSync(file, Buffer.concat(parts))
    const got = [...readZipFile(file, { max: () => 1e6, maxEntries: 10 })]
    expect(got.map((e) => [e.name, e.data.length])).toEqual([['changes.json', 2], ['files/a.js', 6000]])
    expect(() => [...readZipFile(file, { max: () => 100, maxEntries: 10 })]).toThrow()
  })
})

describe('the walk and the safe read', () => {
  test('links, hard links, excluded and refused names are never read; the table both ways', () => {
    const root = fresh()
    const outside = fresh('outside')
    put(outside, 'secret', 'secret')
    put(root, 'index.html', 'x')
    put(root, 'node_modules/a/index.js', 'x')
    put(root, '.git/config', 'x')
    put(root, '.GIT. /x', 'x')
    put(root, 'dist/app.js', 'x')
    put(root, '.env.local', 'x')
    put(root, 'a:b.txt', 'x')
    put(root, `${SYNC_TEMP_PREFIX}abc.tmp`, 'x')
    fs.symlinkSync(path.join(outside, 'secret'), path.join(root, 'link.txt'))
    fs.symlinkSync(outside, path.join(root, 'assets'))
    fs.linkSync(path.join(outside, 'secret'), path.join(root, 'hard.txt'))
    const s = scanFolder(root)
    expect([...s.files.keys()]).toEqual(['index.html'])
    expect(s.links.sort()).toEqual(['assets', 'hard.txt', 'link.txt'])
    expect(s.refused).toEqual(['a:b.txt'])
  })
  test('a file swapped after the walk is refused (device and inode)', () => {
    const root = fresh()
    put(root, 'a.js', 'one')
    const st = scanFolder(root).files.get('a.js')!
    expect(readOneLink(path.join(root, 'a.js'), 100, st).toString()).toBe('one')
    // a new file put in its place (both exist at once, so the inode differs on every file system)
    put(root, 'a2.js', 'two')
    fs.renameSync(path.join(root, 'a2.js'), path.join(root, 'a.js'))
    expect(() => readOneLink(path.join(root, 'a.js'), 100, st)).toThrow()
  })
})

describe('safe writes (H3)', () => {
  test('a parent that is a symlink gets no write and no trash move', async () => {
    const root = fresh()
    const ssh = fresh('ssh')
    put(ssh, 'id_rsa', 'key')
    fs.symlinkSync(ssh, path.join(root, 'assets'))
    expect(() => safeWrite(root, 'assets/logo.svg', Buffer.from('x'))).toThrow(UnsafePath)
    expect(fs.existsSync(path.join(ssh, 'logo.svg'))).toBe(false)
    let trashed = 0
    await expect(safeTrash(root, 'assets/id_rsa', async () => { trashed++; return true }, path.join(base, 'fb'))).rejects.toThrow(UnsafePath)
    expect(trashed).toBe(0)
    expect(fs.existsSync(path.join(ssh, 'id_rsa'))).toBe(true)
  })
  test('a parent swapped for a link between the check and the rename: nothing is written there', () => {
    const root = fresh()
    const outside = fresh('outside')
    fs.mkdirSync(path.join(root, 'src'))
    writeHooks.beforeRename = () => { fs.rmSync(path.join(root, 'src'), { recursive: true }); fs.symlinkSync(outside, path.join(root, 'src')) }
    try { expect(() => safeWrite(root, 'src/a.js', Buffer.from('x'))).toThrow(UnsafePath) } finally { delete writeHooks.beforeRename }
    expect(fs.readdirSync(outside)).toEqual([])
  })
  test('a write makes its folders, sets the exec bit, never replaces a link', () => {
    const root = fresh()
    safeWrite(root, 'bin/run.sh', Buffer.from('echo\n'), { exec: true })
    if (process.platform !== 'win32') expect(fs.statSync(path.join(root, 'bin/run.sh')).mode & 0o111).not.toBe(0)
    fs.symlinkSync('/etc/hosts', path.join(root, 'x.txt'))
    expect(() => safeWrite(root, 'x.txt', Buffer.from('y'))).toThrow(UnsafePath)
    expect(() => safeWrite(root, 'bin/run.sh', Buffer.from('z'), { fresh: true })).toThrow()
  })
  test('the trash: the system trash, else the app\'s own folder; old days removed', async () => {
    const root = fresh()
    const fb = path.join(base, `fb${++n}`)
    put(root, 'a.js', 'a')
    put(root, 'b.js', 'b')
    const seen: string[] = []
    expect(await safeTrash(root, 'a.js', async (abs) => { seen.push(abs); fs.rmSync(abs); return true }, fb)).toBe('trash')
    expect(seen).toEqual([path.join(root, 'a.js')])
    expect(await safeTrash(root, 'b.js', async () => false, fb)).toBe('fallback')
    expect(fs.existsSync(path.join(root, 'b.js'))).toBe(false)
    const day = fs.readdirSync(fb)[0]!
    expect(fs.readdirSync(path.join(fb, day)).length).toBe(1)
    fs.mkdirSync(path.join(fb, '2020-01-01'))
    dropOldFallback(fb)
    expect(fs.readdirSync(fb)).toEqual([day])
  })
})

describe('what can be linked', () => {
  test('never the home folder, a drive root, app data, the app\'s data, or a folder holding one', () => {
    const home = fresh('home')
    const userData = path.join(home, 'Library', 'Application Support', 'App')
    fs.mkdirSync(userData, { recursive: true })
    fs.mkdirSync(path.join(home, 'work', 'Promo'), { recursive: true })
    const roots = [path.join(home, 'Library')]
    const o = { home, userData, roots }
    expect(syncRefusedFolder('/', o)).toBe(true)
    expect(syncRefusedFolder(home, o)).toBe(true)
    expect(syncRefusedFolder(path.dirname(home), o)).toBe(true)
    expect(syncRefusedFolder(path.join(home, 'Library'), o)).toBe(true)
    expect(syncRefusedFolder(userData, o)).toBe(true)
    expect(syncRefusedFolder(path.join(home, 'work', 'Promo'), o)).toBe(false)
  })
})

describe('the process table (C2)', () => {
  test('a shell with a child runs something; a prompt helper does not count; fail closed', async () => {
    const rows = parsePs('  10     1 zsh\n  11    10 gitstatusd-darwin-arm64\n  20     1 bash\n  21    20 node\n')
    expect([...busyShells(rows, [10, 20])]).toEqual([20])
    expect([...(await runningShells([10, 20], async () => null))].sort()).toEqual([10, 20])
    expect([...(await runningShells([], async () => null))]).toEqual([])
  })

  test('the Windows table: CRLF line ends, extra spaces and tabs, .exe names (Windows QA W2)', () => {
    expect(parsePs('10 4 a.exe\r\n')).toEqual([{ pid: 10, ppid: 4, name: 'a.exe' }])
    expect(parsePs('10 4 a.exe\r')).toEqual([{ pid: 10, ppid: 4, name: 'a.exe' }])
    expect(parsePs('  10\t 4   my app.exe  \r\n\r\n20 10 C:\\Tools\\node.exe\r\n')).toEqual([{ pid: 10, ppid: 4, name: 'my app.exe' }, { pid: 20, ppid: 10, name: 'node.exe' }])
    // what processTable's PowerShell line prints for a terminal tab: pwsh at its prompt (conhost under it) and a shell
    // running node
    const out = '0 0 System Idle Process\r\n4 0 System\r\n500 400 pwsh.exe\r\n501 500 conhost.exe\r\n600 400 powershell.exe\r\n601 600 node.exe\r\n602 601 cmd.exe\r\n'
    expect([...busyShells(parsePs(out), [500, 600])]).toEqual([600])
  })
})

describe('strings', () => {
  test('no git words on the pane, in any language', () => {
    for (const [lang, table] of Object.entries(STRINGS)) {
      for (const [k, v] of Object.entries(table as Record<string, string>)) {
        if (!k.startsWith('sync.') && k !== 'term.whyPulled') continue
        expect(`${lang} ${k} ${v}`).not.toMatch(/\b(git|commit|merge|push|pull)\b/i)
      }
    }
  })
})

// ---------------------------------------------------------------- the engine against the real server

let h: Harness
let alice: Client, bob: Client, dave: Client
let ids: Record<'alice' | 'bob' | 'dave', string>
let projectId: string, folder: string
let aliceChat: string, bobChat: string, daveChat: string
const files = () => componentC(h.ctx).files
const teamFile = (rel: string) => path.join(files().root, folder, rel)

function httpOf(c: Client): SyncHttp {
  const headers = (extra: Record<string, string> = {}) => ({ cookie: c.cookie!, ...extra })
  const body = async (res: Response) => { try { return await res.json() } catch { return null } }
  return {
    json: async (method, p, b) => { const res = await c.raw(method, p, b); return { status: res.status, body: await body(res) } },
    download: async (p, file, max) => {
      const res = await h.fetch(p, { headers: headers() })
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > max) throw new Error('too large')
      fs.writeFileSync(file, buf, { mode: 0o600, flag: 'wx' })
      return res.status
    },
    form: async (p, fields, file) => {
      const form = new FormData()
      for (const [k, v] of Object.entries(fields)) form.set(k, v)
      form.set('file', new File([new Uint8Array(file)], 'send.zip'))
      const res = await h.fetch(p, { method: 'POST', body: form, headers: headers({ 'x-mycel-csrf': '1' }) })
      return { status: res.status, body: await body(res) }
    },
    put: async (p, bytes) => {
      const res = await h.fetch(p, { method: 'PUT', body: new Uint8Array(bytes), headers: headers({ 'x-mycel-csrf': '1', 'content-type': 'application/octet-stream' }) })
      return { status: res.status, body: await body(res) }
    },
  }
}

const words = { teamCopy: 'Team version', yourCopy: 'Your version', beforeLinking: (n: string) => `${n} (before linking)` }
interface Computer { sync: FolderSync; root: string; store: SyncStore; trashed: string[]; busy: { on: boolean }; asks: SyncAsk[]; answer: 'yes' | 'team' | 'no' | 'none' }
function computer(c: Client, person: string, o: { root?: string; store?: SyncStore } = {}): Computer {
  const root = o.root ?? fresh()
  const store = o.store ?? new SyncStore(path.join(base, `ud${++n}`, 'folder-sync'))
  const me: Computer = { root, store, trashed: [], busy: { on: false }, asks: [], answer: 'yes', sync: null as never }
  me.sync = new FolderSync({
    key: `team/${person}/${projectId}`, root, store, http: httpOf(c), words, stableMs: 0,
    trash: async (abs) => { me.trashed.push(abs); fs.rmSync(abs); return true },
    running: async () => me.busy.on,
    tmpDir: path.join(base, `tmp${n}`),
    sleep: async () => {},
  })
  return me
}
const ask = (me: Computer) => async (a: SyncAsk) => { me.asks.push(a); return me.answer }
const run = (me: Computer, chatId: string) => me.sync.sync({ chatId, ask: ask(me), retryMs: 0 })

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await harness('e-folder-sync')
  const owner = await withOwner(h)
  const a = await addMember(h, owner, { username: 'alice' })
  const b = await addMember(h, owner, { username: 'bob' })
  const d = await addMember(h, owner, { username: 'dave' })
  alice = a.client; bob = b.client; dave = d.client
  ids = { alice: a.id, bob: b.id, dave: d.id }
  const p = await alice.call('POST', '/api/projects', { name: 'Promo', scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: ids.bob }, { subjectType: 'user', subjectId: ids.dave }] })
  projectId = p.id
  folder = (h.ctx.db.query('SELECT folder_path FROM projects WHERE id = ?').get(projectId) as { folder_path: string }).folder_path
  const row = ensureFolderRow(h.ctx.db, folder)
  const rules = (h.ctx.db.query('SELECT subject_type, subject_id, access FROM folder_rules WHERE folder_id = ?').all(row.id) as { subject_type: 'user' | 'group' | 'everyone'; subject_id: string | null; access: 'read' | 'write' | 'none' }[])
    .filter((r) => r.access !== 'none').map((r) => ({ subjectType: r.subject_type, subjectId: r.subject_id, access: r.subject_id === ids.bob ? 'read' as const : r.subject_id === ids.dave ? 'write' as const : r.access as 'read' | 'write' }))
  if (!rules.some((r) => r.subjectId === ids.dave)) rules.push({ subjectType: 'user', subjectId: ids.dave, access: 'write' })
  writeFolderAccess(h.ctx.db, row.id, { rules: rules as never }, null)
  aliceChat = (await alice.call('POST', '/api/chats', { projectId })).id
  bobChat = (await bob.call('POST', '/api/chats', { projectId })).id
  daveChat = (await dave.call('POST', '/api/chats', { projectId })).id
}, 60_000)
afterAll(() => h?.close())
// the server's per-minute limits count every call of this file as one person's
afterEach(() => { (syncOf(h.ctx) as unknown as { recent: Map<string, number[]> }).recent.clear() })

describe('first link, send and receive', () => {
  test('an empty team folder: Not now sends nothing; Send sends the folder once', async () => {
    const a = computer(alice, 'alice')
    put(a.root, 'index.html', '<h1>Promo</h1>\n')
    put(a.root, 'src/scene1.js', 'export const a = 1\n')
    put(a.root, 'node_modules/x/index.js', 'never\n')
    a.answer = 'no'
    const r1 = await run(a, aliceChat)
    expect(r1).toMatchObject({ outcome: 'off', off: 'not_now' })
    expect(a.asks[0]).toMatchObject({ kind: 'sync-first', count: 2 })
    expect(fs.existsSync(teamFile('index.html'))).toBe(false)
    a.answer = 'yes'
    const r2 = await run(a, aliceChat)
    expect(r2).toMatchObject({ outcome: 'synced', sent: 2 })
    expect(fs.readFileSync(teamFile('src/scene1.js'), 'utf8')).toBe('export const a = 1\n')
    expect(fs.existsSync(teamFile('node_modules/x/index.js'))).toBe(false)
    // nothing changed: no send, no question, no flag (nothing came from elsewhere)
    const r3 = await run(a, aliceChat)
    expect(r3).toMatchObject({ outcome: 'synced', sent: 0, received: 0 })
    expect(a.sync.flag()).toBeNull()
  })

  test('a teammate\'s change sets the flag; an echo of your own send does not; kept after a restart; cleared by an answered run', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    expect((await run(a, aliceChat)).outcome).toBe('synced')
    const rd = await run(d, daveChat)
    expect(rd.outcome).toBe('synced')
    // first link with an empty folder: the team's code came, so the flag is set
    expect(d.sync.flag()?.files).toContain('src/scene1.js')
    d.sync.answered()
    expect(d.sync.flag()).toBeNull()
    // dave changes code; alice receives it
    put(d.root, 'src/scene2.js', 'export const b = 2\n')
    expect((await run(d, daveChat)).sent).toBe(1)
    expect(d.sync.flag()).toBeNull()
    a.sync.answered()
    const ra = await run(a, aliceChat)
    expect(ra.received).toBe(1)
    expect(read(a.root, 'src/scene2.js')).toBe('export const b = 2\n')
    expect(a.sync.flag()?.files).toEqual(['src/scene2.js'])
    // kept on disk: a new app start reads it
    const again = computer(alice, 'alice', { root: a.root, store: a.store })
    expect(again.sync.flag()?.files).toEqual(['src/scene2.js'])
    again.sync.answered()
    expect(computer(alice, 'alice', { root: a.root, store: a.store }).sync.flag()).toBeNull()
  })

  test('your own other computer counts too (author = you); an SVG is code; a real PNG is not', async () => {
    const a1 = computer(alice, 'alice')
    const a2 = computer(alice, 'alice')
    await run(a1, aliceChat); a1.sync.answered()
    await run(a2, aliceChat); a2.sync.answered()
    put(a2.root, 'logo.svg', '<svg><image href="text:/Users/x/.ssh/id_rsa"/></svg>')
    put(a2.root, 'pic.png', PNG(2000))
    await run(a2, aliceChat)
    const r = await run(a1, aliceChat)
    expect(r.received).toBe(2)
    expect(a1.sync.flag()?.files).toEqual(['logo.svg'])
  })

  test('a local edit is never written over: the team\'s version goes beside it', async () => {
    const b = computer(bob, 'bob')
    const d = computer(dave, 'dave')
    await run(b, bobChat)
    await run(d, daveChat)
    expect(b.sync.canSend).toBe(false)
    // bob (read only) edits locally; dave changes the same file on the team
    put(b.root, 'index.html', 'bob local\n')
    put(d.root, 'index.html', 'dave team\n')
    await run(d, daveChat)
    const r = await run(b, bobChat)
    expect(read(b.root, 'index.html')).toBe('bob local\n')
    const copy = fs.readdirSync(b.root).find((f) => f.startsWith('index (Team version '))
    expect(copy && read(b.root, copy)).toBe('dave team\n')
    expect(r.unsent).toBeGreaterThan(0)
    expect(fs.readFileSync(teamFile('index.html'), 'utf8')).toBe('dave team\n')
  })

  test('a stale base: the server answers needsCombine; the app receives, then sends again', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    put(d.root, 'src/d.js', 'dave\n')
    await run(d, daveChat)
    // alice sends without having received dave's change
    put(a.root, 'src/a.js', 'alice\n')
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(fs.readFileSync(teamFile('src/a.js'), 'utf8')).toBe('alice\n')
    expect(read(a.root, 'src/d.js')).toBe('dave\n')
  })
})

describe('hold while running (C2)', () => {
  test('code is held while a process runs; media are written; on release the flag is set again', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat); a.sync.answered()
    await run(d, daveChat)
    put(d.root, 'src/hot.js', 'export const hot = 1\n')
    put(d.root, 'img/frame.png', PNG(500))
    await run(d, daveChat)
    a.busy.on = true
    const r = await run(a, aliceChat)
    expect(r.held).toBe(1)
    expect(fs.existsSync(path.join(a.root, 'src/hot.js'))).toBe(false)
    expect(fs.existsSync(path.join(a.root, 'img/frame.png'))).toBe(true)
    // the person answers a run while code is held: the flag stays
    a.sync.answered()
    expect(a.sync.flag()).not.toBeNull()
    a.busy.on = false
    const r2 = await run(a, aliceChat)
    expect(r2.held).toBe(0)
    expect(read(a.root, 'src/hot.js')).toBe('export const hot = 1\n')
    expect(a.sync.flag()?.files).toContain('src/hot.js')
    a.sync.answered()
    expect(a.sync.flag()).toBeNull()
  })
})

describe('deletes, media and names', () => {
  test('a received delete goes to the trash; a large local delete asks first', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    fs.rmSync(path.join(d.root, 'src/d.js'))
    await run(d, daveChat)
    const r = await run(a, aliceChat)
    expect(r.trashed).toBe(1)
    expect(a.trashed).toEqual([path.join(a.root, 'src', 'd.js')])
    // many files gone at once: asked; "Keep them on the team" sends no delete
    for (let i = 0; i < 60; i++) put(a.root, `many/f${i}.txt`, `${i}`)
    await run(a, aliceChat)
    fs.rmSync(path.join(a.root, 'many'), { recursive: true })
    a.answer = 'no'
    await run(a, aliceChat)
    expect(a.asks.at(-1)).toMatchObject({ kind: 'sync-deletes', count: 60 })
    expect(fs.existsSync(teamFile('many/f1.txt'))).toBe(true)
  })

  test('a received delete of a file edited here keeps the local version as a copy, never the file (PR 3 restore)', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    const syncId = (h.ctx.db.query("SELECT id FROM sync_roots WHERE project_id = ? AND kind = 'project'").get(projectId) as { id: string }).id
    const before = (await syncOf(h.ctx).repo(syncId).ref('refs/heads/main'))!
    put(d.root, 'src/gone.js', 'v1\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // alice edits it here with no send yet (busy server moment: no ask, read-only for this step)
    put(a.root, 'src/gone.js', 'alice edit\n')
    // Files › Version history: dave puts the folder back to the point before gone.js (the restore deletes it)
    expect((await dave.raw('POST', `/api/sync/${syncId}/restore`, { commit: before })).status).toBe(200)
    // her next sync: the merge keeps her edit as a conflict copy on the team (the restore is authoritative for
    // deletes); the file itself does not come back
    const r = await run(a, aliceChat)
    expect(r.outcome).toBe('synced')
    expect(fs.existsSync(path.join(a.root, 'src/gone.js'))).toBe(false)
    // the copy the merge made on the team (its name is the team's conflict-copy name) comes back to this computer
    const copy = fs.readdirSync(path.join(a.root, 'src')).find((f) => f.startsWith('gone (') && f.endsWith('.js'))
    expect(copy && read(a.root, `src/${copy}`)).toBe('alice edit\n')
    expect(fs.existsSync(teamFile(`src/${copy}`))).toBe(true)
    expect(fs.existsSync(teamFile('src/gone.js'))).toBe(false)
  })

  test('media over 1 MB: sent as an upload, listed on other computers, fetched on request', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    const big = PNG(1_200_000)
    put(d.root, 'video/poster.png', big)
    const sent = await run(d, daveChat)
    expect(sent.sent).toBe(1)
    expect(sha(fs.readFileSync(teamFile('video/poster.png')))).toBe(sha(big))
    await run(a, aliceChat)
    expect(fs.existsSync(path.join(a.root, 'video/poster.png'))).toBe(false)
    expect(a.sync.media.map((m) => m.path)).toContain('video/poster.png')
    expect(await a.sync.getMedia()).toBeGreaterThanOrEqual(1)
    expect(sha(fs.readFileSync(path.join(a.root, 'video/poster.png')))).toBe(sha(big))
  })

  test('a case-only clash with a local name is not written', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    put(a.root, 'Logo.txt', 'local\n')
    put(d.root, 'logo.txt', 'team\n')
    await run(d, daveChat)
    a.sync.answered()
    const r = await run(a, aliceChat)
    expect(r.problems).toContain('logo.txt')
    expect(read(a.root, 'Logo.txt')).toBe('local\n')
  })

  test('Use the team\'s files: this computer\'s files move aside and the flag is set', async () => {
    const root = fresh('Site')
    put(root, 'mine.txt', 'mine\n')
    const a = computer(alice, 'alice', { root })
    // Not now (the bar's No): nothing moves, asked again at the next run
    a.answer = 'no'
    expect(await run(a, aliceChat)).toMatchObject({ outcome: 'off', off: 'not_now' })
    expect(read(root, 'mine.txt')).toBe('mine\n')
    // something runs in the folder: the question is not put at all
    a.busy.on = true
    expect(await run(a, aliceChat)).toMatchObject({ outcome: 'off', off: 'not_linked' })
    expect(a.asks.length).toBe(1)
    a.busy.on = false
    a.answer = 'team'
    const r = await run(a, aliceChat)
    expect(a.asks[1]).toMatchObject({ kind: 'sync-both' })
    expect(r.outcome).toBe('synced')
    expect(fs.readFileSync(path.join(path.dirname(root), 'Site (before linking)', 'mine.txt'), 'utf8')).toBe('mine\n')
    expect(fs.existsSync(path.join(root, 'mine.txt'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'index.html'))).toBe(true)
    expect(a.sync.flag()).not.toBeNull()
  })
})

// ---------------------------------------------------------------- the server sync changes of #1036 / #1048
describe('after the server sync changes (#1036, #1048)', () => {
  test('a delete of a large media file carries its base, so the team deletes it too', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    const big = PNG(1_300_000)
    put(d.root, 'video/trailer.png', big)
    await run(d, daveChat)
    await run(a, aliceChat)
    expect(await a.sync.getMedia()).toBeGreaterThanOrEqual(1)
    fs.rmSync(path.join(a.root, 'video/trailer.png'))
    const r = await run(a, aliceChat)
    expect(r.notDeleted).toBe(0)
    expect(fs.existsSync(teamFile('video/trailer.png'))).toBe(false)
  })

  test('a delete the team does not take (its file changed meanwhile) comes back and is not sent again', async () => {
    const a = computer(alice, 'alice')
    await run(a, aliceChat)
    put(a.root, 'notes/keep.txt', 'v1\n')
    await run(a, aliceChat)
    fs.rmSync(path.join(a.root, 'notes/keep.txt'))
    // the team file changes between the server's hash and its delete
    syncHooks.afterHash = (p) => { if (p === 'notes/keep.txt') fs.writeFileSync(teamFile('notes/keep.txt'), 'changed on the team\n') }
    let r
    try { r = await run(a, aliceChat) } finally { delete syncHooks.afterHash }
    expect(r.notDeleted).toBe(1)
    expect(fs.readFileSync(teamFile('notes/keep.txt'), 'utf8')).toBe('changed on the team\n')
    // the receive brings the team's file back; the next sync sends no delete
    const r2 = await run(a, aliceChat)
    expect(read(a.root, 'notes/keep.txt')).toBe('changed on the team\n')
    expect(r2.sent).toBe(0)
    expect(fs.existsSync(teamFile('notes/keep.txt'))).toBe(true)
  })

  test('the team\'s history started again (since null, needsCombine): a fresh start that loses nothing', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat)
    await run(d, daveChat)
    put(d.root, 'fresh/keep.txt', 'keep\n')
    put(d.root, 'fresh/edited.txt', 'base\n')
    put(d.root, 'fresh/gone.txt', 'gone\n')
    put(d.root, 'fresh/local-del.txt', 'del\n')
    put(d.root, 'fresh/team-changed.txt', 'old\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // dave: one file deleted, one changed on the team
    fs.rmSync(path.join(d.root, 'fresh/gone.txt'))
    put(d.root, 'fresh/team-changed.txt', 'new from dave\n')
    await run(d, daveChat)
    // alice: one edit, one delete, not sent yet; her point is one the server no longer has
    put(a.root, 'fresh/edited.txt', 'alice edit\n')
    fs.rmSync(path.join(a.root, 'fresh/local-del.txt'))
    const key = `team/alice/${projectId}`
    a.store.write(key, { ...a.store.read(key, a.root), head: 'f'.repeat(40) })
    const a2 = computer(alice, 'alice', { root: a.root, store: a.store })
    const r = await run(a2, aliceChat)
    expect(r.outcome).toBe('synced')
    // the edit is sent, with no copy of the team's unchanged file beside it
    expect(fs.readFileSync(teamFile('fresh/edited.txt'), 'utf8')).toBe('alice edit\n')
    expect(fs.readdirSync(path.join(a.root, 'fresh')).filter((f) => f.includes('(Team version'))).toEqual([])
    // the local delete is sent, not undone by the full list
    expect(fs.existsSync(path.join(a.root, 'fresh/local-del.txt'))).toBe(false)
    expect(fs.existsSync(teamFile('fresh/local-del.txt'))).toBe(false)
    // the team's change comes (this computer had not changed the file)
    expect(read(a.root, 'fresh/team-changed.txt')).toBe('new from dave\n')
    // the file the team no longer has stays here, is never sent back as new, and is not deleted
    expect(read(a.root, 'fresh/gone.txt')).toBe('gone\n')
    expect(fs.existsSync(teamFile('fresh/gone.txt'))).toBe(false)
    expect(r.localOnly).toBe(1)
    put(a.root, 'fresh/gone.txt', 'edited later\n')
    const r2 = await run(a2, aliceChat)
    expect(r2.sent).toBe(0)
    expect(fs.existsSync(teamFile('fresh/gone.txt'))).toBe(false)
    expect(read(a.root, 'fresh/keep.txt')).toBe('keep\n')
  })

  test('a folder that is gone is never synced (no send of every file as deleted)', async () => {
    const a = computer(alice, 'alice')
    await run(a, aliceChat)
    const before = fs.readdirSync(path.join(files().root, folder)).length
    fs.rmSync(a.root, { recursive: true })
    const r = await run(a, aliceChat)
    expect(r).toMatchObject({ outcome: 'off', off: 'missing', sent: 0 })
    expect(fs.readdirSync(path.join(files().root, folder)).length).toBe(before)
  })

  test('the new refusals and the full team folder have their own words in every language', () => {
    for (const table of Object.values(STRINGS) as Record<string, string>[]) {
      for (const k of ['sync.offStorage', 'sync.offRoots', 'sync.offMissing', 'sync.notDeleted', 'sync.localOnly', 'sync.offFull']) expect(table[k]?.length).toBeGreaterThan(10)
    }
  })
})

// ---------------------------------------------------------------- review of #1028 (H3, M7, C2, M10, the extension)
describe('review of #1028', () => {
  test('H3: the flag is kept per folder by real path, not per chat state; held files block the clear', () => {
    const dir = path.join(base, `flags${++n}`)
    const flags = new FlagStore(path.join(dir, 'flags.json'))
    flags.set('/w/Promo', ['src/a.js'])
    flags.set('/w/Promo', ['src/b.js'])
    expect(flags.get('/w/Promo')?.files).toEqual(['src/a.js', 'src/b.js'])
    // another state of the same folder holds code: no clear
    flags.setHeld('/w/Promo', 'team/alice/p2', true)
    expect(flags.clear('/w/Promo')).toBe(false)
    expect(new FlagStore(path.join(dir, 'flags.json')).get('/w/Promo')).not.toBeNull()
    flags.setHeld('/w/Promo', 'team/alice/p2', false)
    expect(flags.clear('/w/Promo')).toBe(true)
    expect(flags.get('/w/Promo')).toBeNull()
    // held code without a flag sets one (it never clears early)
    flags.setHeld('/w/Other', 'k', true)
    expect(flags.get('/w/Other')?.files).toEqual(['*'])
  })

  test('H3: a flag set through one sync state is the folder\'s, for another state of that folder', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat); a.sync.answered()
    await run(d, daveChat)
    put(d.root, 'src/h3.js', 'export const h3 = 1\n')
    await run(d, daveChat)
    await run(a, aliceChat)
    // the same folder from another state key (another project or chat linking it): one flag
    const other = new FolderSync({ key: 'team/alice/another-project', root: a.root, store: a.store, http: httpOf(alice), words, trash: async () => true, running: async () => false, tmpDir: path.join(base, `tmp${++n}`), sleep: async () => {} })
    expect(other.flag()?.files).toContain('src/h3.js')
    other.answered()
    expect(a.sync.flag()).toBeNull()
  })

  test('M7: a file with the exec bit is code even with picture bytes; a picture is never written with the bit', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat); a.sync.answered()
    await run(d, daveChat)
    put(d.root, 'bin/run.png', PNG(800))
    fs.chmodSync(path.join(d.root, 'bin/run.png'), 0o755)
    put(d.root, 'img/plain.png', PNG(900))
    await run(d, daveChat)
    await run(a, aliceChat)
    expect(a.sync.flag()?.files).toContain('bin/run.png')
    expect(a.sync.flag()?.files).not.toContain('img/plain.png')
    expect(fs.statSync(path.join(a.root, 'img/plain.png')).mode & 0o111).toBe(0)
  })

  test('C2: a received delete waits while something runs in the folder, then goes to the trash', async () => {
    const a = computer(alice, 'alice')
    const d = computer(dave, 'dave')
    await run(a, aliceChat); a.sync.answered()
    await run(d, daveChat)
    put(d.root, 'src/hold-del.js', 'x\n')
    await run(d, daveChat)
    await run(a, aliceChat); a.sync.answered()
    fs.rmSync(path.join(d.root, 'src/hold-del.js'))
    await run(d, daveChat)
    a.busy.on = true
    const r = await run(a, aliceChat)
    expect(r.held).toBe(1)
    expect(fs.existsSync(path.join(a.root, 'src/hold-del.js'))).toBe(true)
    // the flag cannot be cleared while the delete waits
    a.sync.answered()
    expect(a.sync.flag()).not.toBeNull()
    a.busy.on = false
    const r2 = await run(a, aliceChat)
    expect(r2.held).toBe(0)
    expect(r2.trashed).toBe(1)
    expect(fs.existsSync(path.join(a.root, 'src/hold-del.js'))).toBe(false)
    expect(a.sync.flag()?.files).toContain('src/hold-del.js')
  })

  test('C2: the whole process tree counts (a prompt helper\'s own child too)', () => {
    const rows = [{ pid: 10, ppid: 1, name: 'zsh' }, { pid: 11, ppid: 10, name: 'gitstatusd' }, { pid: 12, ppid: 11, name: 'node' }, { pid: 20, ppid: 1, name: 'zsh' }, { pid: 21, ppid: 20, name: 'gitstatusd' }]
    expect([...busyShells(rows, [10, 20])]).toEqual([10])
  })

  test('M10: tool settings are left out both ways, by their folded key', () => {
    const root = fresh('M10')
    for (const p of ['mise.toml', 'MISE.TOML', '.mise.toml', '.VSCode/settings.json', '.idea/x.xml', '.npmrc', '.Yarnrc.yml', '.yarnrc', 'bunfig.toml', '.GITattributes', 'ok.txt']) put(root, p, 'x')
    expect([...scanFolder(root).files.keys()]).toEqual(['ok.txt'])
    for (const p of ['mise.toml', 'sub/.mise.toml', '.vscode/tasks.json', 'a/.idea/w.xml', '.npmrc', '.yarnrc.yml', 'bunfig.toml', '.gitmodules', '.git. /config', 'GIT~1/config']) expect(judgePath(p).kind).toBe('exclude')
  })

  test('the turn\'s folder_sync call is never in the Chrome extension\'s schema; the app\'s schema keeps the sync counts', () => {
    const c = { callId: 'c1', turnId: '0190a2b4-0000-7000-8000-000000000001', chatId: '0190a2b4-0000-7000-8000-000000000002', tool: 'folder_sync', args: {}, deadline: 1 }
    expect(BrowserCall.safeParse(c).success).toBe(false)
    expect(AppBrowserCall.safeParse(c).success).toBe(true)
    const r = { callId: 'c1', ok: true, content: [], terminal: { outcome: 'ran', sync: { got: 2, sent: 1 } } }
    expect((AppBrowserResult.parse(r).terminal as { sync?: unknown }).sync).toEqual({ got: 2, sent: 1 })
    expect(fs.readFileSync(new URL('../../shared/src/api/browser.ts', import.meta.url), 'utf8')).not.toContain('folder_sync')
  })
})
