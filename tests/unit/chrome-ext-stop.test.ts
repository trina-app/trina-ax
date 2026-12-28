/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// Stop in the person's Chrome (manual QA 2026-11-28, F and G): a stopped task's window closes (its tabs' debugger goes
// with it, so Chrome's "debugging" bar can go), Disconnect closes every task's window, and a stop holds only the answer
// that was running (a server that stops the chat's answer itself, hello.runStops), so the next message works at once.
// A small stand-in for the chrome.* APIs the worker's run and call code uses.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { uuidv7 } from '@mycel/shared/api'

const removedWindows: number[] = []
/** tabs the extension let go of (chrome.debugger.detach), Chrome's target list, and what the fake Chrome hangs on */
const detached: number[] = []
const navigated: [number, string][] = []
let targets: { type: string; id: string; tabId?: number; url: string; title: string; attached: boolean }[] = []
const hang: { detach?: boolean; navigate?: boolean; fail?: string } = {}
let nextWin = 100, nextTab = 1000, nextGroup = 1
const wins = new Set<number>()
const tabs = new Map<number, { id: number; windowId: number; groupId: number; active: boolean; url: string }>()
const noop = { addListener() {} }
const store = new Map<string, unknown>()
const area = {
  get: async (k: string) => (store.has(k) ? { [k]: store.get(k) } : {}),
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) store.set(k, v) },
  remove: async (k: string) => { store.delete(k) },
}
;(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: { session: area, local: area },
  windows: {
    create: async () => { const id = nextWin++, t = nextTab++; wins.add(id); tabs.set(t, { id: t, windowId: id, groupId: -1, active: true, url: 'about:blank' }); return { id, tabs: [{ id: t }] } },
    get: async (id: number) => { if (!wins.has(id)) throw new Error('no window'); return { id } },
    remove: async (id: number) => { removedWindows.push(id); wins.delete(id); for (const [k, t] of tabs) if (t.windowId === id) tabs.delete(k) },
    onRemoved: noop,
  },
  tabs: {
    update: async () => ({}),
    query: async (q: { groupId?: number; windowId?: number }) => [...tabs.values()].filter((t) => (q.groupId === undefined || t.groupId === q.groupId) && (q.windowId === undefined || t.windowId === q.windowId)),
    get: async (id: number) => { const t = tabs.get(id); if (!t) throw new Error('no tab'); return t },
    group: async (o: { groupId?: number; tabIds: number[] }) => { const g = o.groupId ?? nextGroup++; for (const id of o.tabIds) tabs.get(id)!.groupId = g; return g },
    create: async (o: { windowId: number }) => { const t = nextTab++; tabs.set(t, { id: t, windowId: o.windowId, groupId: -1, active: false, url: 'about:blank' }); return { id: t } },
    remove: async (id: number) => { tabs.delete(id) },
    onCreated: noop, onRemoved: noop, onUpdated: noop,
  },
  tabGroups: { update: async () => {}, onRemoved: noop },
  debugger: {
    attach: async () => {},
    detach: async (t: { tabId: number }) => { detached.push(t.tabId); if (hang.detach) await new Promise(() => {}) },
    getTargets: async () => targets,
    onEvent: noop, onDetach: noop,
    sendCommand: async (t: { tabId: number }, m: string, p?: { url?: string }) => {
      if (m === 'Page.navigate') navigated.push([t.tabId, String(p?.url)])
      if (hang.fail === m) throw new Error('the tab did not answer')
      if (hang.navigate && m === 'Page.navigate') await new Promise(() => {})
      return m === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'f', url: 'about:blank' } } } : {}
    },
  },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  runtime: { getManifest: () => ({ version: '0.0.0' }) },
}

let calls: typeof import('../../chrome-extension/src/calls')
let runs: typeof import('../../chrome-extension/src/runs')
let state: typeof import('../../chrome-extension/src/state')
let tabsMod: typeof import('../../chrome-extension/src/tabs')
beforeAll(async () => {
  tabsMod = await import('../../chrome-extension/src/tabs')
  calls = await import('../../chrome-extension/src/calls')
  runs = await import('../../chrome-extension/src/runs')
  state = await import('../../chrome-extension/src/state')
})
// the link these tests set stays in the shared module state: a later file's worker would connect to it (#1062)
afterAll(() => { state.live.link = null })

const link = (runStops: boolean) => ({ origin: 'https://acme.test', token: 't', linkId: 'l', user: { name: 'A', username: 'a' }, team: { name: 'Acme' }, teamHosts: [], runStops })

/** one tabs_context call of a run and answer; its result */
function call(runId: string, turnId = uuidv7()): Promise<{ ok: boolean; stopped?: boolean }> {
  return new Promise((resolve) => {
    calls.handleCall({ callId: `c-${Math.random()}`, turnId, chatId: uuidv7(), tool: 'tabs_context', args: {}, deadline: Date.now() + 60_000, run: { id: runId, title: 'Task' } } as never, (f) => {
      if (f.type === 'browser.result') resolve(f.result as { ok: boolean; stopped?: boolean })
    })
  })
}
const settle = () => new Promise((r) => setTimeout(r, 20))

describe('Stop in the person\'s Chrome', () => {
  test('a stopped run\'s window closes (G)', async () => {
    state.live.link = link(true)
    const r = await runs.runFor('chat-g', 'Task')
    await runs.createRunTab(r, uuidv7(), false)
    const w = r.windowId!
    expect(wins.has(w)).toBe(true)
    calls.stopRun('chat-g')
    await settle()
    expect(removedWindows).toContain(w)
    expect((await runs.allRuns()).some((x) => x.id === 'chat-g')).toBe(false)
  })

  test('Disconnect: every task\'s window closes', async () => {
    const a = await runs.runFor('chat-a', 'A'), b = await runs.runFor('chat-b', 'B')
    await runs.createRunTab(a, uuidv7(), false)
    await runs.createRunTab(b, uuidv7(), false)
    await runs.closeAllRuns()
    expect(removedWindows).toEqual(expect.arrayContaining([a.windowId, b.windowId].filter((x): x is number => x !== null)))
    expect(await runs.allRuns()).toEqual([])
  })

  test('a server that stops the answer itself: the next message in that chat works at once (F)', async () => {
    state.live.link = link(true)
    calls.stopRun('chat-f')
    const r = await call('chat-f')
    expect(r.stopped).toBeUndefined()
    expect(r.ok).toBe(true)
  })

  test('Stop between two calls of one answer: that answer stays held, a new one is not (F, review)', async () => {
    state.live.link = link(true)
    const turn = uuidv7()
    expect((await call('chat-between', turn)).ok).toBe(true)
    calls.stopRun('chat-between')
    expect((await call('chat-between', turn)).stopped).toBe(true)
    expect((await call('chat-between')).stopped).toBeUndefined()
  })

  test('an older server, or an MCP app\'s run: the whole run waits (as before)', async () => {
    state.live.link = link(false)
    calls.stopRun('chat-old')
    expect((await call('chat-old')).stopped).toBe(true)
    state.live.link = link(true)
    calls.stopRun('mcp:grant-1')
    expect((await call('mcp:grant-1')).stopped).toBe(true)
  })

  test('an MCP app\'s run whose window closed (the person quit Chrome): told as closed, not held, no pause (Chrome QA A-74)', async () => {
    state.live.link = link(true)
    const told: [string, boolean][] = []
    calls.setRunStoppedHandler((id, closed) => told.push([id, closed]))
    try {
      calls.stopRun('mcp:grant-quit', calls.WINDOW_CLOSED, true)
      expect(told).toEqual([['mcp:grant-quit', true]])
      const r = await call('mcp:grant-quit')
      expect(r.ok).toBe(true)
      expect(r.stopped).toBeUndefined()
      // a Stop the person pressed still holds the run and says so
      calls.stopRun('mcp:grant-quit')
      expect(told.at(-1)).toEqual(['mcp:grant-quit', false])
      expect((await call('mcp:grant-quit')).stopped).toBe(true)
    } finally { calls.setRunStoppedHandler(() => {}) }
  })
})

// Released-app QA of 0.22.0: after Stop, Chrome's "started debugging this browser" bar stayed on the task's window, and
// an idle about:blank window kept it with no task running. No debugger is ever left without a live run.
describe('no debugger without a live run', () => {
  const rules = { sites: [], office: [] }

  test('a call still going after Stop opens no window for its run', async () => {
    state.live.link = link(true)
    const r = await runs.runFor('chat-zombie', 'Task')
    calls.stopRun('chat-zombie')
    await settle()
    const before = wins.size
    await expect(runs.createRunTab(r, uuidv7(), true)).rejects.toThrow(runs.RUN_ENDED)
    expect(wins.size).toBe(before)
  })

  test('a debugger this worker does not hold (an attach of a stopped worker) is let go; a live run\'s tab is kept until its run ends', async () => {
    targets = [{ type: 'page', id: 't1', tabId: 4242, url: 'about:blank', title: '', attached: true }]
    const r = await runs.runFor('chat-live', 'Task')
    const tab = await runs.createRunTab(r, uuidv7(), false)
    await tabsMod.attach(tab, rules)
    targets.push({ type: 'page', id: 't2', tabId: tab, url: 'about:blank', title: '', attached: true })
    detached.length = 0
    await runs.sweepStray()
    expect(detached).toEqual([4242])
    calls.stopRun('chat-live')
    await settle()
    expect(detached).toContain(tab)
    expect(tabsMod.tabState(tab)).toBeUndefined()
    targets = []
  })

  test('a live run\'s tab this worker does not know (the worker started again) goes to about:blank before it is let go', async () => {
    const r = await runs.runFor('chat-restart', 'Task')
    const tab = await runs.createRunTab(r, uuidv7(), false)
    targets = [{ type: 'page', id: 't3', tabId: tab, url: 'https://example.com/', title: '', attached: true }]
    detached.length = 0
    navigated.length = 0
    await runs.sweepStray()
    expect(navigated).toEqual([[tab, 'about:blank']])
    expect(detached).toEqual([tab])
    targets = []
    calls.stopRun('chat-restart')
    await settle()
  })

  test('an attach that fails half way lets go of the debugger at once', async () => {
    const r = await runs.runFor('chat-half', 'Task')
    const tab = await runs.createRunTab(r, uuidv7(), false)
    hang.fail = 'Network.enable'
    detached.length = 0
    try {
      await expect(tabsMod.attach(tab, rules)).rejects.toThrow()
    } finally { delete hang.fail }
    expect(detached).toEqual([tab])
    expect(tabsMod.tabState(tab)).toBeUndefined()
    await runs.endRun('chat-half')
  })

  test('Stop closes the task\'s window even while Chrome hangs on letting go (a system prompt)', async () => {
    const r = await runs.runFor('chat-hang', 'Task')
    const tab = await runs.createRunTab(r, uuidv7(), false)
    const st = await tabsMod.attach(tab, rules)
    st.scripted = true
    const w = r.windowId!
    hang.navigate = true
    hang.detach = true
    try {
      calls.stopRun('chat-hang')
      for (let i = 0; i < 80 && !removedWindows.includes(w); i++) await Bun.sleep(100)
      expect(removedWindows).toContain(w)
    } finally { delete hang.navigate; delete hang.detach }
  }, 15_000)
})

describe('finished runs free their slot (the 2026-11-29 benchmarks)', () => {
  /** the runs with a call running (the worker's runningCalls) */
  const busy = new Set<string>()
  beforeAll(() => runs.setBusyRuns(() => busy))
  const fill = async (prefix: string, n: number) => {
    const out = []
    for (let i = 0; i < n; i++) { const r = await runs.runFor(`${prefix}-${i}`, 'T'); await runs.createRunTab(r, uuidv7(), false); out.push(r) }
    return out
  }
  test('run.end with close: the window closes at once, nothing is held or told back as a stop', async () => {
    await runs.closeAllRuns()
    state.live.link = link(true)
    let told = 0
    calls.setRunStoppedHandler(() => { told++ })
    const [r] = await fill('mcp:end', 1)
    const w = r!.windowId!
    await runs.finishRun('mcp:end-0', true)
    expect(removedWindows).toContain(w)
    expect((await runs.allRuns()).some((x) => x.id === 'mcp:end-0')).toBe(false)
    expect(told).toBe(0)
    // not a stop: the same run's next call works at once
    expect((await call('mcp:end-0')).ok).toBe(true)
  })

  test('a finished chat run keeps its window but a new run takes it when all are taken; a working one is never taken', async () => {
    await runs.closeAllRuns()
    busy.clear()
    const all = await fill('chat-full', runs.MAX_RUNS)
    for (const r of all) if (r.id !== 'chat-full-2') busy.add(r.id)
    await runs.finishRun('chat-full-2', false)
    expect(wins.has(all[2]!.windowId!)).toBe(true)
    const fresh = await runs.runFor('chat-new', 'New')
    const w2 = all[2]!.windowId!
    await runs.createRunTab(fresh, uuidv7(), false)
    expect(removedWindows).toContain(w2)
    for (const r of all) if (r.id !== 'chat-full-2') expect(wins.has(r.windowId!)).toBe(true)
    busy.clear()
  })

  test('a finished run gives its window to a new run at once, and is told why; one thinking between two steps keeps it', async () => {
    await runs.closeAllRuns()
    busy.clear()
    const all = await fill('between', runs.MAX_RUNS)
    // one has a call running now; the others think between two steps (a minute and more: never taken for that, owner
    // report 2026-12-23); one said its work ended
    busy.add('between-0')
    for (const r of all) r.lastCall = Date.now() - 90_000
    await runs.finishRun('between-3', false)
    const fresh = await runs.runFor('between-new', 'New')
    const t0 = Date.now()
    await runs.createRunTab(fresh, uuidv7(), false)
    expect(Date.now() - t0).toBeLessThan(1000)
    expect(wins.has(all[0]!.windowId!)).toBe(true)
    expect(wins.has(all[3]!.windowId!)).toBe(false)
    // its next call that needs its tab hears why it is gone; navigate opens a new window for it (the one that just
    // got a window is between steps now, but not long enough to give it up: the yielded run waits instead)
    const back = await runs.runFor('between-3', 'T')
    await expect(runs.resolveRunTab(back, uuidv7(), undefined, true)).rejects.toThrow(runs.WINDOW_YIELDED)
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 300
    try {
      await expect(runs.createRunTab(back, uuidv7(), false)).rejects.toThrow(runs.PROFILE_BUSY)
      // quiet a long while, still not finished: nobody gives a window up
      for (const r of await runs.allRuns()) if (r.id !== 'between-0' && r.id !== 'between-3') r.lastCall = Date.now() - 5 * 60_000
      await expect(runs.createRunTab(back, uuidv7(), false)).rejects.toThrow(runs.PROFILE_BUSY)
      // one of them says its work ended: its window goes to the waiting run
      await runs.finishRun('between-1', false)
      expect(typeof (await runs.createRunTab(back, uuidv7(), false))).toBe('number')
      await expect(runs.resolveRunTab(back, uuidv7(), undefined, true)).resolves.toBeNumber()
    } finally { runs.RUN_SLOT.waitMs = before; busy.clear() }
  })

  test('a run whose window was given away and that is then stopped never opens a window again', async () => {
    await runs.closeAllRuns()
    busy.clear()
    const all = await fill('yield-stop', runs.MAX_RUNS)
    await runs.finishRun('yield-stop-2', false)
    await runs.createRunTab(await runs.runFor('yield-stop-new', 'New'), uuidv7(), false)
    expect(wins.has(all[2]!.windowId!)).toBe(false)
    // its next call starts, the person presses Stop, then the call asks for a tab
    const again = await runs.runFor('yield-stop-2', 'T')
    await runs.endRun('yield-stop-2')
    const open = wins.size
    await expect(runs.createRunTab(again, uuidv7(), false)).rejects.toThrow(runs.RUN_ENDED)
    expect(wins.size).toBe(open)
    // and the run that was taken while its call started is not brought back either once stopped
    await expect(runs.createRunTab(all[2]!, uuidv7(), false)).rejects.toThrow(runs.RUN_ENDED)
    expect(wins.size).toBe(open)
  })

  test('more runs than windows, all taking turns: no run loses its window while it thinks between steps', async () => {
    await runs.closeAllRuns()
    busy.clear()
    const all = await fill('turns', runs.MAX_RUNS)
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 200
    try {
      const extra = await runs.runFor('turns-extra', 'X')
      await expect(runs.createRunTab(extra, uuidv7(), false)).rejects.toThrow(runs.PROFILE_BUSY)
      for (const r of all) expect(wins.has(r.windowId!)).toBe(true)
    } finally { runs.RUN_SLOT.waitMs = before }
  })

  test('a run whose call is starting is never taken, even when idle', async () => {
    await runs.closeAllRuns()
    busy.clear()
    const all = await fill('start', runs.MAX_RUNS)
    for (const r of all) { r.lastCall = Date.now() - 90_000; r.finished = true }
    for (const r of all.slice(1)) busy.add(r.id)
    // start-0's next call is inside runFor (its storage write) when a new run asks for a window
    const starting = runs.runFor('start-0', 'T')
    const fresh = await runs.runFor('start-new', 'New')
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 300
    try {
      const got = runs.createRunTab(fresh, uuidv7(), false).then(() => 'window', (e) => String(e))
      const r0 = await starting
      // runFor made start-0 recent again: it is not idle, so it keeps its window and the new run waits
      expect(r0.windowId).not.toBeNull()
      expect(await got).toContain('busy')
    } finally { runs.RUN_SLOT.waitMs = before; busy.clear() }
  })

  test('every run working: a new run waits for a slot and gets one when a run finishes; else it says busy', async () => {
    await runs.closeAllRuns()
    busy.clear()
    const all = await fill('live', runs.MAX_RUNS)
    for (const r of all) busy.add(r.id)
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 3000
    try {
      const fresh = await runs.runFor('live-new', 'New')
      const got = runs.createRunTab(fresh, uuidv7(), false)
      setTimeout(() => { busy.delete('live-1'); void runs.finishRun('live-1', true) }, 300)
      expect(typeof (await got)).toBe('number')
      expect(wins.has(all[1]!.windowId!)).toBe(false)
      runs.RUN_SLOT.waitMs = 200
      const late = await runs.runFor('live-late', 'Late')
      busy.add('live-new')
      await expect(runs.createRunTab(late, uuidv7(), false)).rejects.toThrow(runs.PROFILE_BUSY)
    } finally { runs.RUN_SLOT.waitMs = before; busy.clear() }
  })

  test('two runs waiting for one freed slot: only one opens a window, never one too many', async () => {
    await runs.closeAllRuns()
    busy.clear()
    for (const r of await fill('race', runs.MAX_RUNS)) busy.add(r.id)
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 1500
    try {
      const a = await runs.runFor('race-a', 'A'), b = await runs.runFor('race-b', 'B')
      // both are working (their calls wait for a window): neither may take the other's
      busy.add('race-a'); busy.add('race-b')
      const both = Promise.allSettled([runs.createRunTab(a, uuidv7(), false), runs.createRunTab(b, uuidv7(), false)])
      setTimeout(() => { busy.delete('race-0'); void runs.finishRun('race-0', true) }, 200)
      const got = await both
      expect(got.map((g) => g.status).sort()).toEqual(['fulfilled', 'rejected'])
      expect((await runs.allRuns()).filter((r) => r.windowId !== null).length).toBe(runs.MAX_RUNS)
    } finally { runs.RUN_SLOT.waitMs = before; busy.clear() }
  })
})
