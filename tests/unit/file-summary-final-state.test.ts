// The file line under an answer shows each file as the answer left it (audit A #4, docs/decisions/20261202-answer-undo.md):
// "Create a note, rename it, delete it" listed "Created …-v2.txt" for a file in the trash. Over any sequence of the
// answer's file events: a rename or a move names the new place (a moved folder takes the answer's files along), the trash
// keeps the line with its trash item, a restore clears it, a delete for good drops it. And the "Undone" record on the
// steps clears the trash mark of the files those steps put back.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { Database } from 'bun:sqlite'
import type { FileChangeSummary, Step } from '@mycel/shared/api'
import { fileSummaryOf } from '../../server/src/chat/turn'
import { markStepsUndone } from '../../server/src/chat/step-undone'
import type { ChatRuntime } from '../../server/src/chat/runtime'

type Row = { path: string; action: string; detail: string | null }
const ev = (path: string, action: string, detail?: Record<string, unknown>): Row => ({ path, action, detail: detail ? JSON.stringify(detail) : null })
const created = (path: string) => ev(path, 'create')
const moved = (from: string, to: string, folder = false) => [ev(from, 'delete', { movedTo: to, ...(folder ? { folder: true } : {}) }), ev(to, 'create', { movedFrom: from, ...(folder ? { folder: true } : {}) })]
const trashed = (path: string, trashId: string, folder = false) => ev(path, 'delete', { trashId, folder })

describe('file summary: each file as the answer left it', () => {
  test('create, rename, trash: the new name, in the trash (never "Created" alone)', () => {
    const s = fileSummaryOf([created('users/u/Documents/a.txt'), ...moved('users/u/Documents/a.txt', 'users/u/Documents/a-v2.txt'), trashed('users/u/Documents/a-v2.txt', 't1')])!
    expect(s.saved).toEqual([{ path: 'users/u/Documents/a-v2.txt', action: 'create', trashId: 't1' }])
  })

  test('a file deleted for good leaves the list (and an answer with nothing else has no line)', () => {
    expect(fileSummaryOf([created('shared/a.txt'), ev('shared/a.txt', 'delete')])).toBeNull()
    expect(fileSummaryOf([created('shared/a.txt'), created('shared/b.txt'), ev('shared/a.txt', 'delete')])!.saved).toEqual([{ path: 'shared/b.txt', action: 'create' }])
  })

  test('a folder put in the trash takes the answer\'s files in it; a file elsewhere stays', () => {
    const s = fileSummaryOf([created('shared/p/a.txt'), created('shared/p/q/b.txt'), created('shared/pp.txt'), trashed('shared/p', 't9', true)])!
    expect(s.saved).toEqual([
      { path: 'shared/p/a.txt', action: 'create', trashId: 't9' },
      { path: 'shared/p/q/b.txt', action: 'create', trashId: 't9' },
      { path: 'shared/pp.txt', action: 'create' },
    ])
  })

  test('a restore in the same answer clears the trash mark', () => {
    const s = fileSummaryOf([created('shared/a.txt'), trashed('shared/a.txt', 't1'), ev('shared/a.txt', 'restore', { trashId: 't1' })])!
    expect(s.saved).toEqual([{ path: 'shared/a.txt', action: 'create' }])
  })

  test('a file made again where one went to the trash is new there', () => {
    const s = fileSummaryOf([ev('shared/a.txt', 'update'), trashed('shared/a.txt', 't1'), created('shared/a.txt')])!
    expect(s.saved).toEqual([{ path: 'shared/a.txt', action: 'create' }])
  })

  test('a moved folder takes the answer\'s files along to its new place', () => {
    const s = fileSummaryOf([created('shared/old/a.txt'), ...moved('shared/old', 'shared/new', true)])!
    expect(s.saved.map((x) => x.path)).toEqual(['shared/new/a.txt', 'shared/new'])
    expect(s.saved[0]).toEqual({ path: 'shared/new/a.txt', action: 'create' })
  })

  test('a changed file, then moved: moved to its new place, then in the trash', () => {
    const s = fileSummaryOf([ev('shared/a.txt', 'update'), ...moved('shared/a.txt', 'shared/b/a.txt'), trashed('shared/b/a.txt', 't2')])!
    expect(s.saved).toEqual([{ path: 'shared/b/a.txt', action: 'create', moved: true, trashId: 't2' }])
  })
})

describe('Undone on the steps clears the trash mark of what they put back', () => {
  const db = new Database(':memory:')
  const published: unknown[] = []
  const rt = { db, hub: { publish: (_u: string, e: unknown) => published.push(e), hasOpenWindow: () => false }, store: { chatRow: () => null } } as unknown as ChatRuntime
  beforeAll(() => db.run('CREATE TABLE messages (id TEXT PRIMARY KEY, chat_id TEXT, steps TEXT, files TEXT, turn_id TEXT)'))
  afterAll(() => db.close())
  const step = (o: Partial<Step>): Step => ({ id: 's', kind: 'tool', tool: 'delete_files', label: 'Move to trash', status: 'ok', startedAt: '2026-12-02T00:00:00.000Z', endedAt: '2026-12-02T00:00:01.000Z', ...o })

  test('only undoable steps are marked; the file line reads as before the trash step', () => {
    const steps = [step({ id: 'w', tool: 'write', label: 'Save' }), step({ id: 'd', trashed: { ids: ['t1'] } })]
    const files: FileChangeSummary = { saved: [{ path: 'shared/a.txt', action: 'create', trashId: 't1' }, { path: 'shared/b.txt', action: 'create', trashId: 't2' }], conflicts: [], rejected: [] }
    db.query('INSERT INTO messages (id, chat_id, steps, files) VALUES (?,?,?,?)').run('m1', 'c1', JSON.stringify(steps), JSON.stringify(files))
    expect(markStepsUndone(rt, 'u1', 'm1', ['w', 'd'])).toBe(1)
    const row = db.query('SELECT steps, files FROM messages WHERE id = ?').get('m1') as { steps: string; files: string }
    const after = JSON.parse(row.steps) as Step[]
    expect(after.find((s) => s.id === 'w')!.undone).toBeUndefined()
    expect(after.find((s) => s.id === 'd')!.undone).toBe(true)
    expect((JSON.parse(row.files) as FileChangeSummary).saved).toEqual([{ path: 'shared/a.txt', action: 'create' }, { path: 'shared/b.txt', action: 'create', trashId: 't2' }])
    expect(published).toHaveLength(1)
    // a second time: nothing more to mark
    expect(markStepsUndone(rt, 'u1', 'm1', ['d'])).toBe(0)
  })
})
