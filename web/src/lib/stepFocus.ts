// The desktop folder panel's sub-agent row asks the chat to show that sub-task's step
// (docs/decisions/20261209-folder-panel-agents.md; bridge terminalChat.onAgentStepOpen). The step lists open what holds
// it (the folded list, the sub-task row of its parent), then the page scrolls it into view.
import { Emitter } from './emitter'

/** the id of a step to show (the CLI's Agent call id: the sub-task step's id) */
export const stepFocus = new Emitter<string>()
/** the newest request, for a step list drawn just after it (the folded list opens, then its sub-task row mounts) */
let last: { id: string; at: number } | null = null
/** the step a list drawn now should open: asked within the last 2 seconds */
export function stepWanted(): string | null {
  return last && Date.now() - last.at < 2000 ? last.id : null
}

/** Open the step lists that hold this step, then scroll to it (after they drew it). */
export function showStep(id: string): void {
  if (typeof id !== 'string' || !id || id.length > 100) return
  last = { id, at: Date.now() }
  stepFocus.emit(id)
  // (the lists open over a few frames: a folded list, then a sub-task's own sub-task)
  let tries = 0
  const go = () => {
    const el = [...document.querySelectorAll<HTMLElement>('[data-step-id]')].find((x) => x.dataset.stepId === id)
    if (!el) { if (++tries < 10) requestAnimationFrame(go); return }
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    el.scrollIntoView({ block: 'center', behavior: reduce ? 'auto' : 'smooth' })
    el.querySelector<HTMLElement>('button')?.focus({ preventScroll: true })
  }
  requestAnimationFrame(() => requestAnimationFrame(go))
}
