// One Undo under the answer (audit A #4, docs/decisions/20261202-answer-undo.md): the AI says "use Undo under this
// answer", so an answer that put files in the trash or changed a skill has it there, next to its
// actions, not only on a row inside the folded step list. It takes back every such step, newest first, records them as
// undone, and the answer then says "Undone". With one such step it is the only Undo button; with several it reads
// "Undo all" and each row keeps its own.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { Step } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { useUi } from '../../src/store/ui'
import Steps from '../../src/components/chat/Steps'
import { AnswerUndo, AnswerUndoContext, undoableSteps, useStepUndos } from '../../src/components/chat/stepUndo'
import { installDom, mount, removeDom } from './dom-host'

const step = (o: Partial<Step>): Step => ({ id: 's', kind: 'tool', tool: 'write', label: 'Save · a.txt', status: 'ok', startedAt: '2026-12-02T01:00:00.000Z', endedAt: '2026-12-02T01:00:01.000Z', ...o })
const save = step({ id: 'w' })
const trash = step({ id: 'd', tool: 'delete_files', label: 'Move to trash · a-v2.txt', trashed: { ids: ['t1'] } })
const trash2 = step({ id: 'd2', tool: 'delete_files', label: 'Move to trash · b.txt', trashed: { ids: ['t2'] } })
const memory = step({ id: 'r', tool: 'remember', label: 'Remembered: short answers', memory: { id: '01900000-0000-7000-8000-000000000001', change: 'created', text: 'short answers' } })

const calls: string[] = []
const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'en' })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(String(input), 'http://x')
    calls.push(`${init?.method ?? 'GET'} ${url.pathname}`)
    const json = (b: unknown, status = 200) => new Response(status === 204 ? null : JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } })
    if (url.pathname === '/api/memories' && (init?.method ?? 'GET') === 'GET') return json({ items: [{ id: '01900000-0000-7000-8000-000000000001', text: 'short answers', sourceChatId: null, createdAt: '2026-12-02T01:00:00.000Z' }], nextCursor: null })
    // tg*: purged from the trash (404); tb*: already put back (409 already_restored)
    if (url.pathname.startsWith('/api/files/trash/tg')) return json({ error: { code: 'not_found', message: 'Not found.' } }, 404)
    if (url.pathname.startsWith('/api/files/trash/tb')) return json({ error: { code: 'conflict', message: 'It is already back in its place.', params: { reason: 'already_restored' } } }, 409)
    if (url.pathname.endsWith('/restore')) return json({ entry: { name: 'a-v2.txt', path: 'users/u/Documents/a-v2.txt', type: 'file', size: 10, mtime: '2026-12-02T01:00:00.000Z', mime: 'text/plain', access: 'write' } })
    return json(null, 204)
  }) as unknown as typeof fetch
})
afterEach(() => { calls.length = 0; useStepUndos.setState({ s: {} }); useUi.setState({ toasts: [] }) })
afterAll(() => { globalThis.fetch = realFetch; removeDom(); useLocaleStore.setState({ locale }) })

/** the answer's steps (folded list, opened) and its Undo, as AssistantMessage puts them */
function Answer({ steps }: { steps: Step[] }) {
  const scope = { chatId: 'c1', messageId: 'm1', count: undoableSteps(steps).length }
  return (
    <AnswerUndoContext.Provider value={scope}>
      <Steps steps={steps} streaming={false} />
      <div data-testid="answer-actions"><AnswerUndo steps={steps} scope={scope} /></div>
    </AnswerUndoContext.Provider>
  )
}

describe('the answer\'s Undo', () => {
  test('nothing to take back: no Undo under the answer', async () => {
    const m = await mount(<Answer steps={[save]} />)
    try { expect(m.find('answer-undo')).toBeNull() } finally { await m.unmount() }
  })

  test('one undoable step: one Undo, under the answer; it restores, records and says "Undone"', async () => {
    const m = await mount(<Answer steps={[save, trash]} />)
    try {
      await m.click(m.container.querySelector('button[aria-expanded]')!)
      expect(m.get('answer-undo').textContent).toContain(translate('en', 'common.undo'))
      // no second button for the same thing on the step row
      expect(m.find('step-trash-undo')).toBeNull()
      await m.click('answer-undo')
      await m.until(() => m.find('answer-undone'), 'the answer says Undone')
      expect(calls).toEqual(['POST /api/files/trash/t1/restore', 'POST /api/chats/c1/messages/m1/undone'])
      expect(m.find('answer-undo')).toBeNull()
      expect(m.find('step-trash-undone')).not.toBeNull()
    } finally { await m.unmount() }
  })

  test('several: "Undo all" takes them back newest first; each row keeps its own Undo; a memory keeps its row only', async () => {
    const m = await mount(<Answer steps={[memory, save, trash, trash2]} />)
    try {
      await m.click(m.container.querySelector('button[aria-expanded]')!)
      expect(m.get('answer-undo').textContent).toContain(translate('en', 'chat.undoAll'))
      expect(m.find('step-trash-undo')).not.toBeNull()
      expect(m.find('step-memory-undo')).not.toBeNull()
      await m.click('answer-undo')
      await m.until(() => m.find('answer-undone'), 'the answer says Undone')
      expect(calls).toEqual(['POST /api/files/trash/t2/restore', 'POST /api/files/trash/t1/restore', 'POST /api/chats/c1/messages/m1/undone'])
      // the memory is not the answer's Undo: its row still offers its own
      expect(m.find('step-memory-undo')).not.toBeNull()
    } finally { await m.unmount() }
  })

  test('a memory alone: no Undo under the answer, the row keeps it', async () => {
    const m = await mount(<Answer steps={[memory]} />)
    try {
      expect(m.find('answer-undo')).toBeNull()
      await m.click(m.container.querySelector('button[aria-expanded]')!)
      expect(m.find('step-memory-undo')).not.toBeNull()
    } finally { await m.unmount() }
  })

  test('one row undone on its own: the answer\'s Undo takes back only the rest', async () => {
    const m = await mount(<Answer steps={[trash, trash2]} />)
    try {
      await m.click(m.container.querySelector('button[aria-expanded]')!)
      await m.click('step-trash-undo')
      await m.until(() => m.find('step-trash-undone'), 'the row says Undone')
      expect(m.find('answer-undone')).toBeNull()
      calls.length = 0
      await m.click('answer-undo')
      await m.until(() => m.find('answer-undone'), 'the answer says Undone')
      expect(calls).toEqual(['POST /api/files/trash/t2/restore', 'POST /api/chats/c1/messages/m1/undone'])
    } finally { await m.unmount() }
  })

  test('nothing came back (the trash was emptied): no "Undone", the Undo stays, a notice says why (gap QA 2026-12-02)', async () => {
    const m = await mount(<Answer steps={[save, step({ id: 'g', tool: 'delete_files', label: 'Move to trash · x', trashed: { ids: ['tg1', 'tg2'] } })]} />)
    try {
      await m.click('answer-undo')
      await m.until(() => useUi.getState().toasts.length > 0, 'a notice')
      expect(useUi.getState().toasts.map((x) => [x.level, x.text])).toEqual([['error', translate('en', 'steps.trashUndoGone')]])
      expect(m.find('answer-undone')).toBeNull()
      expect(m.find('answer-undo')).not.toBeNull()
      // not recorded as undone
      expect(calls.some((c) => c.endsWith('/undone'))).toBe(false)
    } finally { await m.unmount() }
  })

  test('some came back, some already back, some gone: "Undone", and the notice counts what came back', async () => {
    const m = await mount(<Answer steps={[save, step({ id: 'p', tool: 'delete_files', label: 'Move to trash · y', trashed: { ids: ['t1', 'tb1', 'tg1'] } })]} />)
    try {
      await m.click('answer-undo')
      await m.until(() => m.find('answer-undone'), 'the answer says Undone')
      expect(useUi.getState().toasts.map((x) => [x.level, x.text])).toEqual([['warn', translate('en', 'steps.trashUndoSome', { n: 2, total: 3 })]])
    } finally { await m.unmount() }
  })

  test('steps recorded as undone (a reload): "Undone" and no button', async () => {
    const m = await mount(<Answer steps={[save, { ...trash, undone: true }]} />)
    try {
      expect(m.find('answer-undo')).toBeNull()
      expect(m.find('answer-undone')).not.toBeNull()
    } finally { await m.unmount() }
  })
})
