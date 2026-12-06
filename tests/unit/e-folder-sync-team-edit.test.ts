// Folder sync, one computer and a team-side edit (Linux app QA of 0.40.0 on qa.trina.app, item 6): Dion changes
// notes.txt on his computer while Raka changes the same line of it on the team (the Files screen on the web or the
// API, not another computer). The turn-start sync makes the text conflict; the run's own sync right after it sends
// nothing new. Before the fix that sync reported nothing waiting: the run was typed and the pane said "Synced just now"
// while notes.txt waited for the combine. Now every sync names the files that wait in the chat (the changes list's
// `waiting`), so the run is held ("combine first") and the pane shows the waiting line until the AI combines.
//
// One real team server (tests/lib/b-harness), the desktop app's real sync engine and TerminalHost (a helper that ends at
// once, no real shell), a real AI turn of the fake engine for the combine.
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { API } from '@mycel/shared/api'
import { addTestPerson, startHarness, type Harness } from '../lib/b-harness'
import { componentC } from '../../server/src/team-files/component'
import { configureSyncGit } from '../../server/src/sync/git'
import { syncOf } from '../../server/src/sync/service'
import { openPendingOfChat } from '../../server/src/sync/pending'
import { FolderSync, type SyncHttp, type SyncReport } from '../../desktop/src/main/sync/engine'
import { SyncStore } from '../../desktop/src/main/sync/state'
import { TerminalHost } from '../../desktop/src/main/terminal'

setDefaultTimeout(120_000)

const TEAM = 'team'
const base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'e-sync-teamedit-')))
let h: Harness
let projectId = '', folder = '', chatId = ''

const files = () => componentC(h.ctx).files
const teamAbs = (rel: string) => path.join(files().root, folder, rel)
const teamRead = (rel: string) => fs.readFileSync(teamAbs(rel), 'utf8')
const sha = (b: string | Buffer) => crypto.createHash('sha256').update(b).digest('hex')
const userData = path.join(base, 'dion-app-data')
const root = path.join(base, 'dion-computer', 'Notes')
const put = (rel: string, data: string) => { const f = path.join(root, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, data) }
const read = (rel: string) => fs.readFileSync(path.join(root, rel), 'utf8')

function httpOf(user: string): SyncHttp {
  const body = async (res: Response) => { try { return await res.json() } catch { return null } }
  return {
    json: async (method, p, b) => {
      const res = await h.req(user, p, { method, ...(b !== undefined ? { body: JSON.stringify(b), headers: { 'content-type': 'application/json' } } : {}) })
      return { status: res.status, body: await body(res) }
    },
    download: async (p, file, max) => {
      const res = await h.req(user, p)
      const buf = Buffer.from(await res.arrayBuffer())
      if (buf.length > max) throw new Error('too large')
      fs.writeFileSync(file, buf, { mode: 0o600, flag: 'wx' })
      return res.status
    },
    form: async (p, fields, file) => {
      const form = new FormData()
      for (const [k, v] of Object.entries(fields)) form.set(k, v)
      form.set('file', new File([new Uint8Array(file)], 'send.zip'))
      const res = await h.req(user, p, { method: 'POST', body: form })
      return { status: res.status, body: await body(res) }
    },
    put: async (p, bytes) => {
      const res = await h.req(user, p, { method: 'PUT', body: new Uint8Array(bytes), headers: { 'content-type': 'application/octet-stream' } })
      return { status: res.status, body: await body(res) }
    },
  }
}

const words = { teamCopy: 'Team version', yourCopy: 'Your version', beforeLinking: (n: string) => `${n} (before linking)` }
const engine = () => new FolderSync({
  key: `${TEAM}/dion/${projectId}`, root, store: new SyncStore(path.join(userData, 'folder-sync')), http: httpOf('dion'), words, stableMs: 0,
  trash: async (abs) => { fs.rmSync(abs, { recursive: true, force: true }); return true },
  running: async () => false,
  tmpDir: path.join(userData, 'folder-sync', 'tmp'),
  sleep: async () => {},
})
const run = (s: FolderSync, o: { sendOnly?: boolean } = {}): Promise<SyncReport> => s.sync({ chatId, ask: async () => 'yes', retryMs: 0, ...o })

/** a team-side write as the Files screen (web or phone) or the files API makes it: over the file's current bytes */
const teamSave = (userId: string, rel: string, text: string) => {
  const abs = teamAbs(rel)
  const r = files().save(userId, `${folder}/${rel}`, text, fs.existsSync(abs) ? sha(fs.readFileSync(abs)) : null)
  expect(r.conflict).toBeFalsy()
}

const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
async function turn(user: string, content: string): Promise<string> {
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: 'cm-' + crypto.randomUUID(), attachmentIds: [] } })
  const end = Date.now() + 60_000
  for (;;) {
    const m = h.ctx.db.query("SELECT content, status, error FROM messages WHERE turn_id = ? AND role = 'assistant'").get(r.turnId) as { content: string; status: string; error: string | null } | null
    if (m && m.status !== 'streaming') { if (m.status === 'error') throw new Error(`turn error: ${m.error}`); return m.content }
    if (Date.now() > end) throw new Error('turn did not end')
    await Bun.sleep(25)
  }
}

const hosts: TerminalHost[] = []
function fakeHelper(): string {
  const f = path.join(base, 'helper.sh')
  if (!fs.existsSync(f)) { fs.writeFileSync(f, '#!/bin/sh\nexit 0\n'); fs.chmodSync(f, 0o755) }
  return f
}
/** Dion's terminal pane with the chat shown, its project linked to his folder and the rule `make *` there. */
function dionTerminal(): TerminalHost {
  const t = new TerminalHost({ userData, helper: fakeHelper(), program: 'test', version: '0', send: () => {}, testShell: '/bin/sh', syncStableMs: 0, trash: async (abs) => { fs.rmSync(abs, { recursive: true, force: true }); return true } })
  hosts.push(t)
  ;(t as unknown as { saved: { rules: Record<string, unknown[]> } }).saved.rules = { [`${TEAM}/dion`]: [{ id: 'r1', pattern: 'make *', folder: root, at: '2026-12-05T00:00:00Z' }] }
  t.setPerson(TEAM, 'dion')
  t.setContext(TEAM, chatId, { id: projectId, name: 'Notes' })
  t.setProjectFolder(root)
  // the folder panel open: its sync line is in state().panel
  t.openPanel('chat')
  return t
}
let seq = 0
async function aiRun(t: TerminalHost) {
  const p = t.aiCall(TEAM, 'dion', { callId: `c${++seq}`, chatId, tool: 'terminal_run', args: { command: 'make render' }, user: 'dion' }, undefined, httpOf('dion'))
  let ask: ReturnType<TerminalHost['state']>['ask'] = null
  let done = false
  void p.then(() => { done = true }, () => { done = true })
  for (let i = 0; i < 400 && !done && !(ask = t.state().ask); i++) await Bun.sleep(25)
  if (ask) {
    // the app window places the card; a press counts a second later
    t.markShown(ask.id)
    await Bun.sleep(1100)
    t.answer(ask.id, true, ask.command)
  }
  return { ask, result: await p }
}
const resultText = (r: { content: { type: string; text?: string }[] }) => r.content.map((c) => c.text ?? '').join('')

beforeAll(async () => {
  configureSyncGit(undefined)
  h = await startHarness({ name: 'e-sync-teamedit', stallTimeoutMs: 60_000 })
  for (const [id, name] of [['dion', 'Dion Nam'], ['raka', 'Raka Putra']] as const) {
    h.ctx.db.query("INSERT INTO users (id, username, name, role) VALUES (?, ?, ?, 'member')").run(id, id, name)
    addTestPerson(id, { id, name, role: 'member', locale: 'en' })
  }
  const p = await h.api('dion').call(API.createProject, { body: { name: 'Notes', participants: [{ subjectType: 'user', subjectId: 'raka' }], instructions: '' } })
  projectId = p.id
  folder = p.folderPath
  chatId = (await h.api('dion').call(API.createChat, { body: { projectId } })).id
  fs.mkdirSync(root, { recursive: true })
}, 120_000)

afterAll(async () => {
  for (const t of hosts) t.closeAll()
  await h?.close()
  if (base.startsWith(fs.realpathSync(os.tmpdir()))) fs.rmSync(base, { recursive: true, force: true })
})
afterEach(() => { (syncOf(h.ctx) as unknown as { recent: Map<string, number[]> }).recent.clear() })

const NOTES = 'line one\nline two\nline three\n'

describe('folder sync: a conflict with a team-side edit', () => {
  test('a waiting combine holds every run and the pane says so, until the AI combines', async () => {
    // 1 linked and synced once
    put('notes.txt', NOTES)
    expect(await run(engine())).toMatchObject({ outcome: 'synced', sent: 1 })
    expect(teamRead('notes.txt')).toBe(NOTES)
    // 2 a line on the computer; 3 the same place changed on the team by another member (web / API), not a computer
    put('notes.txt', NOTES + 'from the computer\n')
    teamSave('raka', 'notes.txt', NOTES + 'from the web\n')
    // the turn-start sync (no questions): the conflict is made, the computer's file stays
    const first = await engine().sync({ chatId, retryMs: 0 })
    expect(first.outcome).toBe('combine')
    expect(first.combine).toEqual(['notes.txt'])
    expect(openPendingOfChat(h.ctx, chatId)).toHaveLength(1)
    expect(read('notes.txt')).toBe(NOTES + 'from the computer\n')
    expect(teamRead('notes.txt')).toBe(NOTES + 'from the web\n')
    // 4 the AI runs a command: the run's own sync sends nothing new, yet the file still waits: nothing is typed
    const t = dionTerminal()
    const held = await aiRun(t)
    expect(held.ask).toBeNull()
    expect(held.result.ok).toBe(false)
    expect(held.result.terminal?.outcome).toBe('guard')
    expect(resultText(held.result)).toContain('combined first: notes.txt')
    // the folder panel: the waiting line, never "Synced just now"
    expect(t.state().panel?.sync?.combine).toBe(1)
    // a send-only sync (after a run) keeps it, and so does the state on disk (an app start)
    expect((await run(engine(), { sendOnly: true })).combine).toEqual(['notes.txt'])
    expect(engine().combineWaiting).toEqual(['notes.txt'])
    // nothing was lost meanwhile
    expect(read('notes.txt')).toBe(NOTES + 'from the computer\n')
    expect(teamRead('notes.txt')).toBe(NOTES + 'from the web\n')
    // 5 the AI combines in the chat (reads chat:sync/, writes the team file): the next run goes on its rule
    const pid = openPendingOfChat(h.ctx, chatId)[0]!.id
    const combined = NOTES + 'from the web\nfrom the computer\n'
    await turn('dion', fake(
      { tool: 'read', args: { file_path: `chat:sync/${pid}/notes.txt` }, sayResult: true },
      { tool: 'write', args: { file_path: `${folder}/notes.txt`, content: combined }, sayResult: true },
    ))
    expect(teamRead('notes.txt')).toBe(combined)
    const after = await aiRun(t)
    expect(after.result.terminal?.outcome).toBe('ran')
    expect(openPendingOfChat(h.ctx, chatId)).toHaveLength(0)
    expect(read('notes.txt')).toBe(combined)
    expect(t.state().panel?.sync?.combine).toBe(0)
  })
})
