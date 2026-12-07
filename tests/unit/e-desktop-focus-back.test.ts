// The app's window takes its focus back after it opened a browser profile for the AI (desktop/src/main/focus-back.ts;
// docs/decisions/20261207-windows-cold-start-wake.md): on Windows too (12-07: Chrome's window kept the foreground),
// only when the window had focus before, and not when it has it again.
import { describe, expect, test } from 'bun:test'
import { keepFocus, type FocusWindow } from '../../desktop/src/main/focus-back'

function fakeWindow(o: { focused?: boolean; minimized?: boolean } = {}) {
  const calls: string[] = []
  let focused = o.focused ?? true
  let minimized = o.minimized ?? false
  const w: FocusWindow & { blur(): void; minimize(): void } = {
    isDestroyed: () => false,
    isFocused: () => focused,
    isMinimized: () => minimized,
    restore: () => { calls.push('restore'); minimized = false },
    show: () => { calls.push('show') },
    focus: () => { calls.push('focus') },
    setAlwaysOnTop: (f) => { calls.push(`top:${f}`) },
    blur: () => { focused = false },
    minimize: () => { minimized = true },
  }
  return { w, calls }
}
const fakeApp = (calls: string[]) => ({ focus: (o?: { steal: boolean }) => { calls.push(`app.focus:${JSON.stringify(o ?? {})}`) } })

describe('focus back', () => {
  test('Windows: the window goes on top for a moment and is focused there (restored first when minimised)', () => {
    const { w, calls } = fakeWindow()
    const back = keepFocus(w, fakeApp(calls), 'win32')
    w.blur()
    back()
    expect(calls).toEqual(['top:true', 'show', 'focus', 'top:false'])
    calls.length = 0
    w.minimize()
    back()
    expect(calls).toEqual(['restore', 'top:true', 'show', 'focus', 'top:false'])
  })

  test('macOS: the app steals the focus back as before; Linux: focus()', () => {
    const mac = fakeWindow()
    const backMac = keepFocus(mac.w, fakeApp(mac.calls), 'darwin')
    mac.w.blur()
    backMac()
    expect(mac.calls).toEqual(['app.focus:{"steal":true}', 'focus'])
    const linux = fakeWindow()
    const backLinux = keepFocus(linux.w, fakeApp(linux.calls), 'linux')
    linux.w.blur()
    backLinux()
    expect(linux.calls).toEqual(['focus'])
  })

  test('nothing when the window did not have focus, still has it, is gone, or there is none', () => {
    for (const platform of ['win32', 'darwin', 'linux']) {
      const away = fakeWindow({ focused: false })
      keepFocus(away.w, fakeApp(away.calls), platform)()
      expect(away.calls).toEqual([])
      const still = fakeWindow()
      keepFocus(still.w, fakeApp(still.calls), platform)()
      expect(still.calls).toEqual([])
      const gone = fakeWindow()
      const back = keepFocus(gone.w, fakeApp(gone.calls), platform)
      gone.w.blur()
      gone.w.isDestroyed = () => true
      back()
      expect(gone.calls).toEqual([])
      const calls: string[] = []
      keepFocus(undefined, fakeApp(calls), platform)()
      expect(calls).toEqual([])
    }
  })
})
