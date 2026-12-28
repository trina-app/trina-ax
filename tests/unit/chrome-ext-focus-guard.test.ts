/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// AI work never takes the person's focus (owner report 2026-12-22; chrome-extension/src/focus-guard.ts). Chrome raises
// a window by itself when a page in it opens a tab or a window (measured on macOS: the AI's click on a target=_blank link
// in its background window, a popup, window.open); the person's window gets the focus back. A person who clicks into a
// window themselves, Chrome raised over another app, a panel run in the person's own window and the asks meant to come
// to the front are left alone. The real-Chromium check is tests/e2e/chrome-focus-real.test.ts.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

const ev = <F extends (...a: never[]) => unknown>() => { const l: F[] = []; return { l, addListener: (f: F) => { l.push(f) } } }
const onFocusChanged = ev<(id: number) => void>()
const onCreated = ev<(t: { id?: number; windowId: number; openerTabId?: number; groupId: number }) => void>()
/** windows the extension focused (chrome.windows.update focused: true) */
const focused: number[] = []
/** windows that were made to flash (drawAttention) */
const attention: number[] = []
/** runs with a call working now (runs.setBusyRuns) */
const busy = new Set<string>()
let nextWin = 500, nextTab = 5000, nextGroup = 50
const tabs = new Map<number, { id: number; windowId: number; groupId: number }>()
const wins = new Set<number>()
const session = new Map<string, unknown>()
const area = (m: Map<string, unknown>) => ({
  get: async (k: string) => (m.has(k) ? { [k]: m.get(k) } : {}),
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) m.set(k, v) },
  remove: async (k: string) => { m.delete(k) },
})
const noop = { addListener() {} }
const realChrome = (globalThis as unknown as { chrome?: unknown }).chrome
const fake = {
  storage: { session: area(session), local: area(new Map()) },
  windows: {
    create: async () => { const id = nextWin++, t = nextTab++; wins.add(id); tabs.set(t, { id: t, windowId: id, groupId: -1 }); return { id, tabs: [{ id: t }] } },
    get: async (id: number) => { if (!wins.has(id)) throw new Error('no window'); return { id } },
    getLastFocused: async () => ({ id: 1, focused: true }),
    update: async (id: number, o: { focused?: boolean; drawAttention?: boolean }) => { if (o.focused) focused.push(id); if (o.drawAttention) attention.push(id); return { id } },
    remove: async (id: number) => { wins.delete(id) },
    onRemoved: noop, onFocusChanged,
  },
  tabs: {
    get: async (id: number) => { const t = tabs.get(id); if (!t) throw new Error('no tab'); return t },
    query: async () => [],
    group: async (o: { groupId?: number; tabIds: number[] }) => { const g = o.groupId ?? nextGroup++; for (const id of o.tabIds) tabs.get(id)!.groupId = g; return g },
    create: async (o: { windowId: number }) => { const t = nextTab++; tabs.set(t, { id: t, windowId: o.windowId, groupId: -1 }); return { id: t } },
    onCreated, onRemoved: noop, onUpdated: noop,
  },
  tabGroups: { update: async () => {}, onRemoved: noop },
  debugger: { getTargets: async () => [], attach: async () => {}, detach: async () => {}, onEvent: noop, onDetach: noop,
    sendCommand: async (_t: unknown, m: string) => (m === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'f', url: 'about:blank' } } } : {}) },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  runtime: { getManifest: () => ({ version: '0.0.0' }) },
}

let guard: typeof import('../../chrome-extension/src/focus-guard')
let runs: typeof import('../../chrome-extension/src/runs')
beforeAll(async () => {
  ;(globalThis as unknown as { chrome: unknown }).chrome = fake
  guard = await import('../../chrome-extension/src/focus-guard')
  runs = await import('../../chrome-extension/src/runs')
  guard.installFocusGuard()
  runs.installRunListeners()
  runs.setBusyRuns(() => busy)
})
afterAll(() => { (globalThis as unknown as { chrome: unknown }).chrome = realChrome })
beforeEach(() => { guard.resetFocusGuard(); focused.length = 0; attention.length = 0; busy.clear() })
const tick = (ms = 10) => new Promise((r) => setTimeout(r, ms))

describe('focus guard', () => {
  test('a window the AI opened something in takes the focus from the person\'s window: theirs gets it back', () => {
    guard.focusChanged(1, 1000)
    guard.aiOpened(9, {}, 2000)
    guard.focusChanged(9, 2010)
    expect(focused).toEqual([1])
  })

  test('Chrome raised it before the opening was known (tabs.onCreated comes after the raise): still back', () => {
    guard.focusChanged(1, 1000)
    guard.focusChanged(9, 2000)
    expect(focused).toEqual([])
    guard.aiOpened(9, {}, 2020)
    expect(focused).toEqual([1])
  })

  test('Linux window managers report "no window" between two windows: the person was still in Chrome', () => {
    guard.focusChanged(1, 1000)
    guard.aiOpened(9, {}, 2000)
    guard.focusChanged(-1, 2005)
    guard.focusChanged(9, 2010)
    expect(focused).toEqual([1])
  })

  test('the person clicked into the AI\'s window themselves (no opening, or one long after): left alone', () => {
    guard.focusChanged(1, 1000)
    guard.focusChanged(9, 2000)
    guard.aiOpened(9, {}, 2000 + guard.LATE_MS + 1)
    expect(focused).toEqual([])
    // an opening long before: its grace is over
    guard.aiOpened(8, {}, 3000)
    guard.focusChanged(8, 3000 + guard.FOCUS_GRACE_MS + 1)
    expect(focused).toEqual([])
  })

  test('the person was in another app (Chrome had no focus for a while): no Chrome window is pushed to the front', () => {
    guard.focusChanged(1, 1000)
    guard.focusChanged(-1, 2000)
    guard.aiOpened(9, {}, 9000)
    guard.focusChanged(9, 9010)
    expect(focused).toEqual([])
  })

  test('the person was in the window that opened it (finishing a sign-in in the run\'s window): nothing was taken', () => {
    guard.focusChanged(7, 1000)
    guard.focusChanged(9, 2000)
    guard.aiOpened(9, { opener: 7, popup: true }, 2010)
    expect(focused).toEqual([])
  })

  test('a popup sent behind the person\'s window flashes (drawAttention) without taking the focus', async () => {
    guard.focusChanged(1, 1000)
    guard.focusChanged(9, 2000)
    guard.aiOpened(9, { opener: 7, popup: true }, 2010)
    await tick()
    expect(focused).toEqual([1])
    expect(attention).toEqual([9])
    // a tab in the run's own window: no flashing
    guard.focusChanged(1, 3000)
    guard.focusChanged(7, 3500)
    guard.aiOpened(7, { opener: 7 }, 3510)
    await tick()
    expect(focused).toEqual([1, 1])
    expect(attention).toEqual([9])
  })

  test('never back to another AI window, never to the window that has the focus', () => {
    guard.aiOpened(8, {}, 1000)
    guard.focusChanged(8, 1000)
    guard.aiOpened(9, {}, 1100)
    guard.focusChanged(9, 1110)
    expect(focused).toEqual([])
  })
})

describe('wired into the runs', () => {
  test('a background run\'s tab opens a tab or a popup (the AI\'s click): the person\'s window gets the focus back', async () => {
    guard.focusChanged(1, Date.now())
    const r = await runs.runFor('mcp:focus-1', 'Task')
    busy.add(r.id)
    const first = await runs.createRunTab(r, 'turn-1', false)
    const task = r.windowId!
    // the run's own window: opened without focus, and should Chrome raise it anyway, back
    guard.focusChanged(task, Date.now())
    expect(focused).toEqual([1])
    focused.length = 0
    guard.focusChanged(1, Date.now())
    await tick(5)
    // a popup window the page opened: Chrome focused it, then told the extension about its tab
    const popup = nextWin++
    guard.focusChanged(popup, Date.now())
    for (const f of onCreated.l) f({ id: nextTab++, windowId: popup, openerTabId: first, groupId: -1 })
    await tick()
    expect(focused).toEqual([1])
    expect(attention).toEqual([popup])
  })

  test('the AI\'s call hears that a popup opened for the person (a sign-in): it tells them instead of waiting', async () => {
    const tabsMod = await import('../../chrome-extension/src/tabs')
    guard.focusChanged(1, Date.now())
    const r = await runs.runFor('mcp:focus-4', 'Task')
    busy.add(r.id)
    const first = await runs.createRunTab(r, 'turn-1', false)
    await tabsMod.attach(first, { allSites: true } as never)
    const popup = nextWin++
    guard.focusChanged(popup, Date.now())
    for (const f of onCreated.l) f({ id: nextTab++, windowId: popup, openerTabId: first, groupId: -1 })
    await tick()
    expect(tabsMod.takeNotices([first])).toEqual([runs.POPUP_LEFT])
  })

  test('between calls a popup from the run\'s window is the person\'s own click there: Chrome\'s focus stays', async () => {
    const r = await runs.runFor('mcp:focus-3', 'Task')
    const first = await runs.createRunTab(r, 'turn-1', false)
    const task = r.windowId!
    // well after the window was made (its own grace is over)
    guard.resetFocusGuard()
    // the person clicked into the run's window (to finish a sign-in) and opens a popup from its page
    guard.focusChanged(1, Date.now() - 3000)
    guard.focusChanged(task, Date.now() - 2000)
    const popup = nextWin++
    guard.focusChanged(popup, Date.now())
    for (const f of onCreated.l) f({ id: nextTab++, windowId: popup, openerTabId: first, groupId: -1 })
    await tick()
    expect(focused).toEqual([])
    // no call works: whatever opened it was not the AI's click, even with the person in another window
    guard.focusChanged(1, Date.now())
    const popup3 = nextWin++
    guard.focusChanged(popup3, Date.now())
    for (const f of onCreated.l) f({ id: nextTab++, windowId: popup3, openerTabId: first, groupId: -1 })
    await tick()
    expect(focused).toEqual([])
    // during a call with the person in the window that opened it: nothing was taken either
    busy.add(r.id)
    guard.focusChanged(task, Date.now())
    const popup2 = nextWin++
    guard.focusChanged(popup2, Date.now())
    for (const f of onCreated.l) f({ id: nextTab++, windowId: popup2, openerTabId: first, groupId: -1 })
    await tick()
    expect(focused).toEqual([])
  })

  test('a panel run works in the person\'s own window: a popup its page opens keeps Chrome\'s focus', async () => {
    guard.focusChanged(1, Date.now())
    const r = await runs.runFor('mcp:focus-2', 'Task')
    const t = nextTab++
    wins.add(1)
    tabs.set(t, { id: t, windowId: 1, groupId: -1 })
    await runs.hereRun(r, { windowId: 1, tabId: t }, 'turn-1')
    const popup = nextWin++
    guard.focusChanged(popup, Date.now())
    for (const f of onCreated.l) f({ id: nextTab++, windowId: popup, openerTabId: t, groupId: -1 })
    await tick()
    expect(focused).toEqual([])
  })

  test('a tab the person opens from their own page is not the AI\'s: nothing moves', async () => {
    guard.focusChanged(1, Date.now())
    const mine = nextTab++
    tabs.set(mine, { id: mine, windowId: 1, groupId: -1 })
    const w = nextWin++
    guard.focusChanged(w, Date.now())
    for (const f of onCreated.l) f({ id: nextTab++, windowId: w, openerTabId: mine, groupId: -1 })
    await tick()
    expect(focused).toEqual([])
  })
})
