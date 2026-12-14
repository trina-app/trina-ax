// lib/workCard.ts: what the work card beside a chat lists and where it floats (plan 20261209-2334-shared-chat-3c).
// Files only from the messages on screen (Trina's saved files, people's uploads and chat files; never a team file someone
// pointed at, an unavailable one or one in the trash), newest first, each once, at most 3; the folder (the project's,
// else where Trina saved the newest file); the card floats only with room beside the message column.
import { expect, test } from 'bun:test'
import type { Attachment } from '@mycel/shared/api'
import { CHAT_COLUMN, WORK_CARD_GAP, WORK_CARD_W, workCardRoom, workFiles, workFolder } from '../../src/lib/workCard'

const att = (o: Partial<Attachment> & { id: string; name: string }): Attachment => ({ path: '', size: 1, mime: 'application/octet-stream', kind: 'other', ...o })
const ai = (id: string, at: string, saved: { path: string; trashId?: string }[]) => ({ id, role: 'assistant' as const, author: null, createdAt: at, attachments: [] as Attachment[], files: { saved: saved.map((s) => ({ ...s, action: 'create' as const })), conflicts: [], rejected: [] } })
const q = (id: string, at: string, who: { id: string; name: string }, attachments: Attachment[]) => ({ id, role: 'user' as const, author: who, createdAt: at, attachments, files: null })
const MINJI = { id: 'minji', name: '민지' }

test('newest first, each once, at most 3: Trina\'s saved files and people\'s uploads', () => {
  const msgs = [
    q('q1', '2026-12-10T01:00:00Z', MINJI, [att({ id: 'a1', name: '견적.pdf', source: 'chat' })]),
    ai('m1', '2026-12-10T01:01:00Z', [{ path: 'projects/poster/v1.png' }]),
    q('q2', '2026-12-10T01:02:00Z', MINJI, [att({ id: 'a2', name: 'ref.png', path: 'users/minji/.attachments/c/ref.png' }), att({ id: 'a3', name: 'team.docx', path: 'shared/team.docx', source: 'team' }), att({ id: 'a4', name: 'gone.pdf', source: 'chat', unavailable: true })]),
    ai('m2', '2026-12-10T01:03:00Z', [{ path: 'projects/poster/v2.png' }, { path: 'projects/poster/old.png', trashId: 't1' }, { path: 'projects/poster/v1.png' }]),
  ]
  const f = workFiles(msgs)
  expect(f.map((x) => x.name)).toEqual(['v1.png', 'v2.png', 'ref.png'])
  expect(f[0]!.by).toEqual({ kind: 'ai' })
  expect(f[2]!.by).toEqual({ kind: 'person', user: MINJI })
  // all of them with room: the chat file too, never the team reference, the unavailable or the trashed one
  const all = workFiles(msgs, 10)
  expect(all.map((x) => x.name)).toEqual(['v1.png', 'v2.png', 'ref.png', '견적.pdf'])
  expect(all[3]).toMatchObject({ chatFileId: 'a1', path: '' })
  // a chat file the AI attached to its answer counts as Trina's
  expect(workFiles([{ ...ai('m3', '2026-12-10T02:00:00Z', []), attachments: [att({ id: 'x', name: 'out.xlsx', source: 'chat', origin: 'ai' })] }])[0]!.by).toEqual({ kind: 'ai' })
  expect(workFiles([])).toEqual([])
})

test('the folder: the project\'s, else where Trina saved the newest file, else none', () => {
  const f = workFiles([ai('m1', '2026-12-10T01:00:00Z', [{ path: 'users/me/견적/draft.docx' }])])
  expect(workFolder('projects/poster', f)).toBe('projects/poster')
  // a project at the team folder's root
  expect(workFolder('', f)).toBe('')
  expect(workFolder(null, f)).toBe('users/me/견적')
  expect(workFolder(undefined, workFiles([q('q', '2026-12-10T01:00:00Z', MINJI, [att({ id: 'u', name: 'a.png', path: 'users/minji/.attachments/c/a.png' })])]))).toBeNull()
  expect(workFolder(null, [])).toBeNull()
})

test('floats only with room beside the message column; the column moves left only as much as it must', () => {
  const min = CHAT_COLUMN + WORK_CARD_W + 2 * WORK_CARD_GAP
  expect(workCardRoom(0).floats).toBe(false)
  expect(workCardRoom(min - 1)).toEqual({ floats: false, shift: 0 })
  const at = workCardRoom(min)
  expect(at.floats).toBe(true)
  // the column's right edge never reaches the card's gap
  for (const w of [min, min + 100, 1098, 1300, 1700]) {
    const { shift } = workCardRoom(w)
    const right = w - shift - (w - shift - CHAT_COLUMN) / 2
    expect(right).toBeLessThanOrEqual(w - WORK_CARD_W - 2 * WORK_CARD_GAP + 0.001)
  }
  // wide enough to stay centred: no shift
  expect(workCardRoom(CHAT_COLUMN + 2 * (WORK_CARD_W + 2 * WORK_CARD_GAP)).shift).toBe(0)
})
