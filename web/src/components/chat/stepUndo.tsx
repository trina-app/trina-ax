// Undo of what an answer did that can be taken back (docs/decisions/20261202-answer-undo.md, 20261201-undo-not-cards.md):
// a memory (remember, a change, forget), one of the person's own skills (saved, fixed, deleted) and items put in the
// trash. Each kind goes through the routes the person already has (Settings › Memory, the Files screen); nothing here
// is a route of its own.
// One Undo sits under the answer, next to its copy and share buttons, where the AI says it is (audit A #4: the AI said
// "use Undo under this answer" while the only Undo was on a row inside the folded step list). It takes back every
// undoable step of the answer, newest first. A step row keeps its own Undo only when the answer has several undoable
// steps, so one of them can go back alone; with one, the answer's Undo is the only button (no two buttons for one
// thing). Once done the answer says "Undone" under it (its text is the AI's and stays as it was), the step says so too,
// and the server keeps it on the step (Step.undone) for a reload and the person's other windows.
import { Undo2 } from 'lucide-react'
import { createContext, useContext } from 'react'
import { create } from 'zustand'
import type { Locale, Memory, Step } from '@mycel/shared/api'
import { api, API, ApiError, errorText } from '../../lib/api'
import { toast } from '../../store/ui'
import { useLocale, useT } from '../../i18n'

type TFunction = ReturnType<typeof useT>
export type UndoKind = 'memory' | 'skill' | 'trash'

/** What a step's Undo takes back; null: nothing (an older skill step without the version or the trash item it needs). */
export function undoKind(s: Step): UndoKind | null {
  if (s.status === 'running') return null
  if (s.memory) return 'memory'
  if (s.skill) return (s.skill.change === 'fixed' && !s.skill.versionId) || (s.skill.change === 'deleted' && !s.skill.trashIds?.length) ? null : 'skill'
  if (s.trashed) return 'trash'
  return null
}

/** The steps of an answer its Undo takes back, in the answer's order: what the answer did to files and skills. A memory
 * the AI kept keeps its Undo on its own step row only (memories save on their own on many answers: an Undo under each
 * of those would stand on most old answers, review of the P1 batch). */
const answerKind = (s: Step) => { const k = undoKind(s); return k === 'trash' || k === 'skill' }
export const undoableSteps = (steps: readonly Step[]): Step[] => steps.filter(answerKind)

/** Where a step row is: the answer it belongs to, and whether that answer shows the Undo under it (`count`: how many
 * undoable steps it has). Absent (a step list on its own): every row keeps its Undo and nothing is recorded. */
export interface AnswerUndoScope { chatId: string; messageId: string; count: number }
export const AnswerUndoContext = createContext<AnswerUndoScope | null>(null)

/** This window's undo presses, by answer and step: 'busy' while it runs, 'done' once taken back (the server's
 * Step.undone says the same after a reload). */
export const useStepUndos = create<{ s: Record<string, 'busy' | 'done'> }>(() => ({ s: {} }))
const keyOf = (messageId: string | undefined, stepId: string) => `${messageId ?? ''}:${stepId}`
const setState = (key: string, v: 'busy' | 'done' | null) => useStepUndos.setState((st) => {
  const s = { ...st.s }
  if (v) s[key] = v
  else delete s[key]
  return { s }
})

/** A step's undo state in this window. */
export function useStepUndoState(step: Step, messageId?: string): 'idle' | 'busy' | 'done' {
  const local = useStepUndos((st) => st.s[keyOf(messageId, step.id)])
  return step.undone ? 'done' : local ?? 'idle'
}

/** The person's memories as they are now (their own list, newest first; a few pages at most). */
async function currentMemories(): Promise<Memory[]> {
  const out: Memory[] = []
  let cursor: string | undefined
  for (let i = 0; i < 5; i++) {
    const r = await api.call(API.listMemories, { query: { limit: 100, ...(cursor ? { cursor } : {}) } })
    out.push(...r.items)
    if (!r.nextCursor) break
    cursor = r.nextCursor
  }
  return out
}

/** Restore trash items. One already back (409 already_restored: a second press, the Files screen, another window) is
 * done; one that is gone (404: the trash was emptied, or it is out of reach now) is not, and is counted: an Undo that
 * brought nothing back never says "Undone" (gap QA 2026-12-02). */
const restore = async (ids: readonly string[]): Promise<number> => {
  let gone = 0
  for (const id of ids) {
    await api.call(API.restoreTrash, { params: { id } }).catch((e: unknown) => {
      if (e instanceof ApiError && e.status === 409 && e.body.params?.reason === 'already_restored') return
      if (e instanceof ApiError && e.status === 404) { gone++; return }
      throw e
    })
  }
  return gone
}

/** After a restore: true when something is back (the rest said in a notice), false when nothing could come back. */
function restored(gone: number, total: number, t: TFunction): boolean {
  if (!gone) return true
  if (gone >= total) { toast({ level: 'error', text: t('steps.trashUndoGone') }); return false }
  toast({ level: 'warn', text: t('steps.trashUndoSome', { n: total - gone, total }) })
  return true
}

/** Take one step back. true: it is back (or there was nothing left to take back, said in a notice); false: it stays
 * as it is (a failure, or a memory changed since: said in a notice). */
async function undoOne(step: Step, t: TFunction, locale: Locale): Promise<boolean> {
  const kind = undoKind(step)
  try {
    if (kind === 'memory') {
      // a new memory is deleted, a change put back, a forgotten one kept again; one that is gone, or that changed since
      // the step, is left as it is, with a line saying so
      const memory = step.memory!
      const now = await currentMemories()
      const it = now.find((m) => m.id === memory.id)
      if (memory.change === 'forgotten') {
        if (it || now.some((m) => m.text === memory.text)) { toast({ level: 'info', text: t('memory.undoBack') }); return true }
        await api.call(API.createMemory, { body: { text: memory.text } })
      } else {
        if (!it) { toast({ level: 'info', text: t('memory.undoGone') }); return true }
        if (it.text !== memory.text) { toast({ level: 'info', text: t('memory.undoChanged') }); return false }
        if (memory.change === 'created') await api.call(API.deleteMemory, { params: { id: memory.id } })
        else if (memory.before !== undefined) await api.call(API.updateMemory, { params: { id: memory.id }, body: { text: memory.before } })
      }
    } else if (kind === 'skill') {
      // a new skill's folder goes to the trash, a fix restores the version before it, a delete brings it back
      const skill = step.skill!
      if (skill.change === 'saved') {
        // the SKILL.md only; its folder too when nothing else is in it now
        await api.call(API.remove, { query: { path: skill.path } })
        const folder = skill.path.replace(/\/SKILL\.md$/, '')
        const left = await api.call(API.tree, { query: { path: folder, limit: 1 } }).then((r) => r.entries.length, () => 1)
        if (!left) await api.call(API.remove, { query: { path: folder } }).catch(() => undefined)
      } else if (skill.change === 'fixed') await api.call(API.restoreVersion, { body: { path: skill.path, versionId: skill.versionId! } })
      else if (!restored(await restore(skill.trashIds ?? []), skill.trashIds?.length ?? 0, t)) return false
    } else if (kind === 'trash') { if (!restored(await restore(step.trashed!.ids), step.trashed!.ids.length, t)) return false }
    else return true
    return true
  } catch (e) {
    if (e instanceof ApiError && e.status === 404) { toast({ level: 'info', text: t(kind === 'memory' ? 'memory.undoGone' : 'skill.undoGone') }); return true }
    toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    return false
  }
}

/** Take `steps` back, newest first, one at a time; stops at the first that stays. Each one taken back is kept as done in
 * this window and, inside an answer, recorded on the server (Step.undone). */
async function undoSteps(steps: readonly Step[], scope: AnswerUndoScope | null, t: TFunction, locale: Locale): Promise<void> {
  const done: string[] = []
  for (const step of [...steps].reverse()) {
    const key = keyOf(scope?.messageId, step.id)
    setState(key, 'busy')
    const ok = await undoOne(step, t, locale)
    setState(key, ok ? 'done' : null)
    if (!ok) break
    done.push(step.id)
  }
  // (the record is the answer's own; the undo itself already happened, so a failed record only loses the mark on reload)
  if (scope && done.length) await api.call(API.markStepsUndone, { params: { id: scope.chatId, messageId: scope.messageId }, body: { stepIds: done } }).catch(() => undefined)
}

const LINK = 'touch-hit shrink-0 rounded-sm text-xs font-medium text-ink underline-offset-2 hover:underline disabled:opacity-50'
const TEST_ID: Record<UndoKind, string> = { memory: 'memory', skill: 'skill', trash: 'trash' }

/** A step row's Undo (or "Undone"). Inside an answer with one undoable step the answer's Undo is the button, so the row
 * only says "Undone" once it is. */
export function StepUndo({ step }: { step: Step }) {
  const t = useT()
  const locale = useLocale()
  const scope = useContext(AnswerUndoContext)
  const state = useStepUndoState(step, scope?.messageId)
  const kind = undoKind(step)
  if (step.skill && !kind) return <span className="shrink-0 text-xs text-faint" data-testid="step-skill-undo-none">{t('skill.undoGone')}</span>
  if (!kind) return null
  if (state === 'done') return <span className="shrink-0 text-xs text-faint" data-testid={`step-${TEST_ID[kind]}-undone`}>{t('steps.memoryUndone')}</span>
  if (scope && scope.count === 1 && kind !== 'memory') return null
  return (
    <button type="button" disabled={state === 'busy'} onClick={() => void undoSteps([step], scope, t, locale)} className={LINK} data-testid={`step-${TEST_ID[kind]}-undo`}>
      {t('common.undo')}
    </button>
  )
}

/** The answer's Undo, next to its copy and share buttons: every undoable step of the answer, newest first ("Undo all"
 * when there are several, each row then keeping its own). Once all are back: "Undone", so the answer's text is not
 * read as how things are now. Nothing for an answer with nothing to take back. */
export function AnswerUndo({ steps, scope }: { steps: readonly Step[]; scope: AnswerUndoScope }) {
  const t = useT()
  const locale = useLocale()
  const states = useStepUndos((st) => st.s)
  const list = undoableSteps(steps)
  if (!list.length) return null
  const stateOf = (s: Step) => (s.undone ? 'done' : states[keyOf(scope.messageId, s.id)] ?? 'idle')
  const left = list.filter((s) => stateOf(s) !== 'done')
  if (!left.length) {
    return (
      <span className="inline-flex items-center gap-1 px-1.5 text-xs text-faint" role="status" data-testid="answer-undone">
        <Undo2 size={13} aria-hidden /> {t('steps.memoryUndone')}
      </span>
    )
  }
  const busy = list.some((s) => stateOf(s) === 'busy')
  return (
    <button type="button" disabled={busy} onClick={() => void undoSteps(left, scope, t, locale)}
      className="touch-hit inline-flex h-8 shrink-0 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-ink hover:bg-hover disabled:opacity-50" data-testid="answer-undo">
      <Undo2 size={14} aria-hidden /> {list.length > 1 ? t('chat.undoAll') : t('common.undo')}
    </button>
  )
}

/** The trash items an answer's steps took back (recorded, or pressed in this window): the file line reads those files
 * as before the trash step. */
export function useRestoredTrash(steps: readonly Step[], messageId: string): ReadonlySet<string> {
  const states = useStepUndos((st) => st.s)
  const out = new Set<string>()
  for (const s of steps) {
    if (!(s.undone || states[keyOf(messageId, s.id)] === 'done')) continue
    for (const id of [...(s.trashed?.ids ?? []), ...(s.skill?.trashIds ?? [])]) out.add(id)
  }
  return out
}
