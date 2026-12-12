// Small app-wide UI state: toasts / notices, the connection banner, a newer server.
import { create } from 'zustand'
import type { ConnState } from '../lib/realtime'

export interface Toast {
  id: number
  level: 'info' | 'warn' | 'error' | 'success'
  text: string
  /** stays until closed */
  sticky?: boolean
  /** how long it stays when not sticky (default 4.5 s, 8 s for errors) */
  ms?: number
  /** a quiet second line */
  detail?: string
  /** a small picture on the left (a finished deck's cover) */
  image?: string
  /** a toast with an action may fold into the same one on screen (its newest action wins): server notices */
  fold?: boolean
  /** `primary`: the toast's one main action as a button (else an underlined link like Undo) */
  action?: { label: string; run: () => void; primary?: boolean }
  /** a second link before the action ("Open" beside "Undo" after a send: decision 20261210-answer-share-just-sends) */
  action2?: { label: string; run: () => void }
  /** how many times the same notice came while it was on screen (folded into this one, shown as "×3"); unset = once */
  count?: number
  /** one of a kind on screen: a toast of the same group takes the place of the one showing (the newest wins, no count).
   * The AI chats' "waiting for you" and "answer ready" notices: one per chat stacked over the page's last rows on a
   * phone (gap QA 2026-12-02) */
  group?: string
  /** a download on its way (lib/downloadNotice.ts): a thin bar under the text, `done` of `total` bytes; no `total`:
   * a moving stripe (the size is not known) */
  progress?: { done: number; total?: number }
}

interface UiState {
  toasts: Toast[]
  conn: ConnState
  /** the server reported a different version than the one this page was loaded with */
  updateReady: boolean
  searchOpen: boolean
  /** what search opened on: 'rooms' from a phone's 대화 tab (its rooms, people and messages), else everything */
  searchScope: 'rooms' | null
  /** the room search opened in, with "This conversation" on (⌘F in a room or a thread, the room menu's Search in this
   * conversation: lib/searchKeys.ts); null otherwise */
  searchHere: string | null
  toast: (t: Omit<Toast, 'id'>) => number
  dismiss: (id: number) => void
  setConn: (s: ConnState) => void
  setUpdateReady: (v: boolean) => void
  setSearchOpen: (v: boolean, scope?: 'rooms', here?: string | null) => void
}

let nextId = 1
/** each shown toast's own timer (not sticky): a folded repeat starts it again */
const timers = new Map<number, ReturnType<typeof setTimeout>>()
/** The same notice (level and words) a second time while the first is on screen is one notice with a count, never a
 * second box: three conflict copies of one file, or one notice said again by two sources, stacked over the card and the
 * composer on a phone (audit 2026-12-02 A1). */
/** a toast with an action (an Undo of one change) folds only when it says so (`fold`): two "Moved" toasts each undo
 * their own move, so neither may take the other's place; a server notice's action opens the newest of the same thing */
/** a toast with a group (a download's running notice) is one of a kind: never folded into or with another */
const sameNotice = (a: Omit<Toast, 'id'>, b: Omit<Toast, 'id'>) => !a.group && !b.group && (!b.action || !!b.fold) && (!a.action || !!a.fold) && a.level === b.level && a.text === b.text && (a.detail ?? '') === (b.detail ?? '')
/** Toasts a screen holds back while it is on screen (holdToasts): each match is asked before a toast shows. */
const holds = new Set<(t: Omit<Toast, 'id'>) => boolean>()
/**
 * While a screen already shows what a toast would say, it holds that toast back: `match` is asked for every toast
 * until the returned function is called (on unmount). A held toast is dropped, not queued (docs/DECISIONS.md "W5":
 * 내 스킬 가져오기 lists a Claude Code or Codex proposal itself, so the live notice about it would only cover the step).
 */
export function holdToasts(match: (t: Omit<Toast, 'id'>) => boolean): () => void {
  holds.add(match)
  return () => { holds.delete(match) }
}
/** At most five on screen: the oldest go first, but never a download's running notice (Toast.progress) while another can
 * go: it is sticky, and a notice that left the list counts as closed by the person (lib/downloadNotice.ts). */
function keepFive(list: Toast[]): Toast[] {
  const out = [...list]
  while (out.length > 4) {
    const i = out.findIndex((x) => !x.progress)
    out.splice(i >= 0 ? i : 0, 1)
  }
  return out
}
export const useUi = create<UiState>((set, get) => {
  /** a toast that is not sticky goes after its time (default 4.5 s, 8 s for errors), counted from its last repeat */
  const later = (t: Toast) => {
    const was = timers.get(t.id)
    if (was) clearTimeout(was)
    timers.delete(t.id)
    if (t.sticky) return
    timers.set(t.id, setTimeout(() => get().dismiss(t.id), t.ms ?? (t.level === 'error' ? 8000 : 4500)))
  }
  return {
    toasts: [],
    conn: 'idle',
    updateReady: false,
    searchOpen: false,
    searchScope: null,
    searchHere: null,
    toast(t) {
      const id = nextId++
      for (const match of holds) { try { if (match(t)) return id } catch { /* a broken match holds nothing */ } }
      // one of its group on screen: this one takes that one's place
      const mate = t.group ? get().toasts.find((x) => x.group === t.group) : undefined
      if (mate) {
        // in its place, under its id (no second entrance, and whoever holds the id can still close it)
        const next: Toast = { ...t, id: mate.id }
        set((s) => ({ toasts: s.toasts.map((x) => (x.id === mate.id ? next : x)) }))
        later(next)
        return mate.id
      }
      const same = get().toasts.find((x) => sameNotice(x, t))
      if (same) {
        // folded: the latest action (it opens the newest copy), the count, and its time on screen starts again
        const folded: Toast = { ...same, ...t, id: same.id, count: (same.count ?? 1) + 1, sticky: !!(same.sticky || t.sticky) }
        set((s) => ({ toasts: s.toasts.map((x) => (x.id === same.id ? folded : x)) }))
        later(folded)
        return same.id
      }
      set((s) => ({ toasts: [...keepFive(s.toasts), { ...t, id }] }))
      later({ ...t, id })
      return id
    },
    dismiss: (id) => {
      const timer = timers.get(id)
      if (timer) clearTimeout(timer)
      timers.delete(id)
      set((s) => ({ toasts: s.toasts.filter((x) => x.id !== id) }))
    },
    setConn: (conn) => set({ conn }),
    setUpdateReady: (updateReady) => set({ updateReady }),
    setSearchOpen: (searchOpen, scope, here) => set({ searchOpen, searchScope: searchOpen ? (scope ?? null) : null, searchHere: searchOpen ? (here ?? null) : null }),
  }
})

export const toast = (t: Omit<Toast, 'id'>) => useUi.getState().toast(t)
