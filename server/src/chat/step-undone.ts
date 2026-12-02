// "Undone" on an answer the person took back (docs/decisions/20261202-answer-undo.md). The app undoes each step through
// the routes it already has (a memory through the memory routes, a skill and the trash through the file routes); this
// records which steps it took back, on the steps themselves (Step.undone), so the step and the answer say "Undone" after
// a reload and in the person's other windows, and the answer's file line stops saying those files are in the trash.
// It changes no file and no memory itself: it is only the answer's own record, and only its asker writes it.
import type { FileChangeSummary, Step } from '@mycel/shared/api'
import type { ChatRuntime } from './runtime'
import { publicStep, type StoredStep } from './store'
import { stepToOthers } from './turn'

/** A step the app can take back (the web's stepUndo.ts undoKind): a memory, a skill or items put in the trash. */
export const undoableStep = (s: Pick<Step, 'memory' | 'skill' | 'trashed'>): boolean => !!(s.memory || s.skill || s.trashed)

/** Mark `stepIds` of answer `messageId` undone for its asker `userId` (the route checked the chat and the asker). Steps
 * with nothing to undo, or already marked, are skipped. Returns how many it marked. */
export function markStepsUndone(rt: ChatRuntime, userId: string, messageId: string, stepIds: readonly string[]): number {
  const row = rt.db.query('SELECT chat_id, steps, files FROM messages WHERE id = ?').get(messageId) as { chat_id: string; steps: string | null; files: string | null } | null
  if (!row?.steps) return 0
  let steps: StoredStep[]
  try { steps = JSON.parse(row.steps) as StoredStep[] } catch { return 0 }
  if (!Array.isArray(steps)) return 0
  const want = new Set(stepIds)
  const marked: StoredStep[] = []
  for (const st of steps) if (st && want.has(st.id) && undoableStep(st) && !st.undone && st.status !== 'running') { st.undone = true; marked.push(st) }
  if (!marked.length) return 0
  // the files those steps put in the trash are back: the file line reads as it did before the trash step
  const back = new Set(marked.flatMap((s) => [...(s.trashed?.ids ?? []), ...(s.skill?.trashIds ?? [])]))
  let files: FileChangeSummary | null = null
  if (back.size && row.files) {
    try { files = JSON.parse(row.files) as FileChangeSummary } catch { files = null }
    if (files?.saved) files.saved = files.saved.map((f) => { if (!f.trashId || !back.has(f.trashId)) return f; const { trashId: _t, ...rest } = f; return rest })
  }
  rt.db.transaction(() => {
    rt.db.query('UPDATE messages SET steps = ? WHERE id = ?').run(JSON.stringify(steps), messageId)
    if (files) rt.db.query('UPDATE messages SET files = ? WHERE id = ?').run(JSON.stringify(files), messageId)
  })()
  for (const st of marked) {
    const step: Step = st.sv ? { ...publicStep(st), label: st.sv.label } : { ...st }
    rt.hub.publish(userId, { type: 'message.step', data: { chatId: row.chat_id, messageId, step } })
    stepToOthers(rt, row.chat_id, messageId, userId, st)
  }
  return marked.length
}
