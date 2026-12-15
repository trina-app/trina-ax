// A sheet dashboard's bytes never reach the AI raw through its other readers (server/src/artifacts/sheet-reseal.ts;
// decision docs/decisions/20261215-sheet-dashboard-reseal.md): copy_files into the work folder (a file, a folder),
// room_file on a project room's team file, and the file list's reader. The fixture team: alice and erin in marketing,
// bob in finance. alice's dashboards are bound to a sheet only she opens.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { API, uuidv7, type Room } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { runArtifactDoc } from '../../server/src/artifacts/tool'
import { docRow } from '../../server/src/artifacts/store'
import { registerBuiltInTemplates } from '../../server/src/artifacts/templates'
import { flushReseal, kickReseal, markReseal } from '../../server/src/artifacts/sheet-reseal'
import { fileSharesOf } from '../../server/src/files/shares'
import { TurnFiles } from '../../server/src/files/service'
import { componentC } from '../../server/src/team-files/component'
import { roomFilesOf } from '../../server/src/rooms/files'
import { prepare } from '../../server/src/file-list/prepare'
import { teamSource } from '../../server/src/chat/places-copy'
import type { DashboardContent } from '../../server/src/artifacts/model'

setDefaultTimeout(180_000)
const CANARY = 'AI-RESEAL-CANARY-9902'
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

let h: Harness
const ws: Record<string, TestSocket> = {}
const abs = (rel: string) => path.join(h.team, ...rel.split('/'))
const tc = (id: string) => ({ user: h.ctx.files.principal(id), turnId: null, files: new TurnFiles() })
const sheet = 'users/alice/AI Pay.csv'

beforeAll(async () => {
  h = await startHarness({ name: 'artifacts-sheet-reseal-ai', askUserTimeoutMs: 3000, stallTimeoutMs: 60_000 })
  registerBuiltInTemplates()
  for (const u of ['alice', 'erin']) { ws[u] = await h.ws(u); await ws[u]!.next('hello') }
  fs.mkdirSync(abs('users/alice'), { recursive: true })
  fs.writeFileSync(abs(sheet), `Name,Amount,Note\nPro,5,${CANARY}\nBasic,3,x\n`)
})
afterAll(async () => { for (const s of Object.values(ws)) s.close(); await h.close() })

/** a dashboard of alice's bound to her sheet (only she opens it): its file holds the sheet's values */
async function board(title: string): Promise<string> {
  const content: DashboardContent = { tiles: [{ layout: 'table', w: 2, slots: { title: 'People' }, bind: { file: sheet, range: 'A1:C3' } }] }
  const r = await runArtifactDoc(h.ctx, { action: 'create', template: 'B1', title, content } as never, tc('alice'))
  if (r.isError) throw new Error(r.text)
  const id = (r.structured as { id: string }).id
  await flushReseal(h.ctx)
  expect(fs.readFileSync(abs(docRow(h.ctx.db, id)!.path), 'utf8')).toContain(CANARY)
  return id
}
/** its bytes written outside artifact_doc (a Files save), then the file moved to `to` (wider than the sheet) */
async function outsideIn(id: string, to: string): Promise<string> {
  const p = docRow(h.ctx.db, id)!.path
  const o = h.ctx.files.writeBytes(tc('alice'), p, Buffer.from(fs.readFileSync(abs(p), 'utf8').replace(/"title":"[^"]*"/, '"title":"Saved in Files"')), new Map([[p, sha(fs.readFileSync(abs(p)))]]), 'human')
  if (o.isError) throw new Error(o.text)
  fs.mkdirSync(abs(path.posix.dirname(to)), { recursive: true })
  componentC(h.ctx).files.move('alice', p, to, 'fail', { confirm: true })
  await flushReseal(h.ctx)
  expect(fs.readFileSync(abs(to), 'utf8')).toContain(CANARY)
  return to
}
async function run(user: string, chatId: string, content: string): Promise<string> {
  const r = await h.api(user).call(API.sendMessage, { params: { id: chatId }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const done = await ws[user]!.next('message.done', (f) => f.data.message.turnId === r.turnId, 60_000)
  return done.data.message.content as string
}

test('copy_files into the work folder: a dashboard written outside artifact_doc goes as its sealed copy; a folder leaves it out', async () => {
  const id = await board('To work')
  const q = await outsideIn(id, 'shared/ai-dash/To work.tboard')
  fs.writeFileSync(abs('shared/ai-dash/notes.txt'), 'plain notes')
  // the work folder's source as copy_files takes it (chat/places-copy.ts teamSource; the work folder itself needs a box)
  const exec = { rt: { files: h.ctx.files, db: h.ctx.db }, livePrincipal: () => h.ctx.files.principal('alice'), sharedSources: () => [] } as never
  const one = teamSource(exec, q)
  if (typeof one === 'string') throw new Error(one)
  expect(one.source.kind).toBe('file')
  const bytes = fs.readFileSync((one.source as { abs: string }).abs, 'utf8')
  expect(bytes).not.toContain(CANARY)
  expect(bytes).toContain('Saved in Files')
  const dir = teamSource(exec, 'shared/ai-dash')
  if (typeof dir === 'string') throw new Error(dir)
  const include = (dir.source as { include: (sub: string, kind: 'file' | 'folder') => boolean }).include
  expect(include('To work.tboard', 'file')).toBe(false)
  expect(include('notes.txt', 'file')).toBe(true)
})

test('room_file on a project room\'s team file that waits for its seal: sealed before the AI reads it', async () => {
  const id = await board('To a room')
  const raw = fs.readFileSync(abs(docRow(h.ctx.db, id)!.path))
  const p = await h.api('alice').call(API.createProject, { body: { name: `Reseal room ${uuidv7().slice(-6)}`, participants: [{ subjectType: 'user', subjectId: 'erin' }], instructions: '' } })
  const room = await h.api('alice').call(API.openProjectRoom, { params: { id: p.id } }) as Room
  const chat = await h.api('alice').call(API.createChat, { body: { projectId: p.id } })
  const src = path.join(h.dataDir, `upload-${uuidv7()}`)
  fs.writeFileSync(src, raw)
  const f = await roomFilesOf(h.ctx).create('alice', room.id, 'Room dash.tboard', src, sha(raw))
  expect(f.teamFile).toBe(true)
  await h.api('alice').call(API.sendRoomMessage, { params: { id: room.id }, body: { body: 'the dashboard', clientMessageId: cm(), mentions: [], fileIds: [f.id] } })
  // its bytes put back as they came (a program, not the app), a row waiting for it, and its sheet's pin cannot be
  // checked now: the runs skip it (backing off), so it stays as it is on disk
  await flushReseal(h.ctx)
  fs.writeFileSync(abs(f.teamPath!), raw)
  const shares = fileSharesOf(h.ctx)
  const orig = shares.confirmPin
  shares.confirmPin = () => 'unsure'
  try {
    markReseal(h.ctx, f.teamPath!)
    await kickReseal(h.ctx)
    expect(fs.readFileSync(abs(f.teamPath!), 'utf8')).toContain(CANARY)
    const text = await run('alice', chat.id, `${fake({ tool: 'room_file', args: { room: room.id, file: f.id }, sayResult: true })}`)
    expect(text).not.toContain(CANARY)
    expect(text).toContain('try again')
  } finally { shares.confirmPin = orig }
})

test('the file list\'s reader never reads a dashboard\'s content: its name and date only', async () => {
  const id = await board('Listed')
  const rel = docRow(h.ctx.db, id)!.path
  const item = await prepare({ root: h.team } as never, rel)
  expect(item).toBeTruthy()
  expect(item!.group).toBe('meta')
  expect(JSON.stringify(item)).not.toContain(CANARY)
  expect(item!.text).toBeUndefined()
})
