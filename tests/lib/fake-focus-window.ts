// A window for desktop/src/main/focus-back.ts in tests: records its calls; blur() hands the focus to another window.
import type { FocusWindow } from '../../desktop/src/main/focus-back'

export function fakeWindow(o: { focused?: boolean; minimized?: boolean; focusThrows?: boolean } = {}) {
  const calls: string[] = []
  let focused = o.focused ?? true
  let minimized = o.minimized ?? false
  let onBlur: (() => void)[] = []
  const w: FocusWindow & { blur(): void; minimize(): void } = {
    isDestroyed: () => false,
    isFocused: () => focused,
    isMinimized: () => minimized,
    restore: () => { calls.push('restore'); minimized = false },
    show: () => { calls.push('show') },
    // a focus call that takes (the window gets its focus), or one that throws
    focus: () => { calls.push('focus'); if (o.focusThrows) throw new Error('gone'); focused = true },
    setAlwaysOnTop: (f) => { calls.push(`top:${f}`) },
    once: (_e, l) => { onBlur.push(l) },
    // another window took the focus (the browser's, or another app the person went to)
    blur: () => { focused = false; const l = onBlur; onBlur = []; for (const f of l) f() },
    minimize: () => { minimized = true },
  }
  return { w, calls }
}
