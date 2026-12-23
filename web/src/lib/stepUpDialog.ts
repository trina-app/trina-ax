// The "Confirm it's you" dialog's state (components/stepup/StepUpDialog.tsx draws it): whether it is open, why, and what
// runs once the sign-in is confirmed there. Kept apart from the dialog so lib code (lib/stepUpRefusal.ts) and the shared
// ErrorNote can open it without importing the dialog's screens.
import { create } from 'zustand'

/** Why the dialog is open: its first line. */
export type StepUpWhy = 'action' | 'password' | 'welcome'

interface DialogState {
  why: StepUpWhy | null
  /** runs once the sign-in is confirmed (else a toast says to try again) */
  then: (() => void) | null
  open: (why: StepUpWhy, then?: () => void) => void
  close: () => void
}

/** both, the one before first (two asks waiting on one confirm each go on) */
const chain = (a: (() => void) | null, b: (() => void) | undefined): (() => void) | null => {
  if (!a) return b ?? null
  if (!b) return a
  return () => { a(); b() }
}

export const useStepUpDialog = create<DialogState>((set, get) => ({
  why: null,
  then: null,
  // a screen's own ask (with its own first line) wins over the automatic one that may arrive for the same refusal;
  // what each of them waits to run is kept
  open: (why, then) => {
    const cur = get()
    const next = cur.why ? chain(cur.then, then) : (then ?? null)
    if (cur.why && why === 'action') { set({ then: next }); return }
    set({ why, then: next })
  },
  close: () => set({ why: null, then: null }),
}))

/** Open "Confirm it's you" here; `then` runs once the sign-in is confirmed in it. */
export function openStepUp(why: StepUpWhy, then?: () => void) {
  useStepUpDialog.getState().open(why, then)
}
