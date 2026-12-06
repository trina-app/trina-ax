/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// The person's work in the AI's tabs (r4/test-H, 2026-12-06): a task window that holds unsent input is kept when the
// task ends (a hand-over form was closed 0.5 s after the session ended, 10/10), the first write over text the task did
// not write is held once (a restored draft was overwritten and sent, 10/10), and a page signed in as another account
// than the task saw before is said and held once (the AI posted as the wrong account, 20/20). All silent: tool errors,
// never a question for the person.
import { beforeAll, describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { accountHold, accountLine, forgetAccounts, holdsUnsent, isEnterKey, noteWritten, OVERWRITE_MIN_CHARS, overwriteHold, sawAccount, writtenOn } from '../../chrome-extension/src/keep-work'
import { CDP_METHODS } from '../../chrome-extension/src/cdp-methods'

// ------------------------------------------------------------------ a small stand-in for the chrome.* APIs runs.ts uses
const removedWindows: number[] = []
const removedTabs: number[] = []
const detached: number[] = []
const attachedFor: number[] = []
const groupTitles: string[] = []
let nextWin = 100, nextTab = 1000, nextGroup = 1
const wins = new Set<number>()
const tabs = new Map<number, { id: number; windowId: number; groupId: number; active: boolean; url: string }>()
/** what each tab's page answers to the unsent-input check */
const pages = new Map<number, { fields: number; active: boolean; text?: boolean; beforeunload?: boolean; hang?: boolean }>()
/** what each check was asked to look for (the AI's written values) */
const asked: string[] = []
const noop = { addListener() {} }
const store = new Map<string, unknown>()
const area = {
  get: async (k: string) => (store.has(k) ? { [k]: store.get(k) } : {}),
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) store.set(k, v) },
  remove: async (k: string) => { store.delete(k) },
}
;(globalThis as unknown as { chrome: unknown }).chrome = {
  storage: { session: area, local: area },
  i18n: { getMessage: (k: string) => (k === 'leftGroup' ? 'Left for you' : k) },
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
    group: async (o: { groupId?: number; tabIds: number | number[] }) => { const g = o.groupId ?? nextGroup++; for (const id of [o.tabIds].flat()) tabs.get(id)!.groupId = g; return g },
    create: async (o: { windowId: number }) => { const t = nextTab++; tabs.set(t, { id: t, windowId: o.windowId, groupId: -1, active: false, url: 'about:blank' }); return { id: t } },
    remove: async (id: number | number[]) => { for (const x of [id].flat()) { removedTabs.push(x); tabs.delete(x) } },
    onCreated: noop, onRemoved: noop, onUpdated: noop,
  },
  tabGroups: { update: async (_g: number, o: { title?: string }) => { if (o.title) groupTitles.push(o.title) }, onRemoved: noop },
  debugger: {
    attach: async (t: { tabId: number }) => { attachedFor.push(t.tabId) },
    detach: async (t: { tabId: number }) => { detached.push(t.tabId) },
    getTargets: async () => [],
    onEvent: noop, onDetach: noop,
    sendCommand: async (t: { tabId: number }, m: string, p?: { expression?: string; returnByValue?: boolean }) => {
      const pg = pages.get(t.tabId)
      if (pg?.hang) await new Promise(() => {})
      if (m === 'Page.getFrameTree') return { frameTree: { frame: { id: 'f', url: 'about:blank' } } }
      if (m === 'Page.createIsolatedWorld') return { executionContextId: 7 }
      if (m === 'Runtime.evaluate' && p?.expression === 'window') return { result: { objectId: 'win' } }
      if (m === 'Runtime.evaluate') { asked.push(String(p?.expression).slice(-80)); return pg ? { result: { value: { fields: pg.fields, active: pg.active, text: pg.text ?? false } } } : {} }
      if (m === 'DOMDebugger.getEventListeners') return { listeners: pg?.beforeunload ? [{ type: 'beforeunload' }] : [{ type: 'click' }] }
      return {}
    },
  },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  runtime: { getManifest: () => ({ version: '0.0.0' }) },
}

let runs: typeof import('../../chrome-extension/src/runs')
beforeAll(async () => {
  await import('../../chrome-extension/src/tabs')
  runs = await import('../../chrome-extension/src/runs')
})

/** a run with `n` tabs in its window */
async function runWithTabs(id: string, n: number) {
  const r = await runs.runFor(id, 'Fill the maintenance request')
  const ids = [await runs.createRunTab(r, 'turn', false)]
  for (let i = 1; i < n; i++) ids.push(await runs.createRunTab(r, 'turn', false))
  return { r, w: r.windowId!, ids }
}

describe('a task window with unsent input stays (H4-H)', () => {
  test('the session ended: the tab with a filled form stays, left for the person; the other tab and the run go', async () => {
    const { w, ids } = await runWithTabs('mcp:handover', 2)
    pages.set(ids[0]!, { fields: 3, active: false })
    await runs.finishRun('mcp:handover', true)
    expect(removedWindows).not.toContain(w)
    expect(tabs.has(ids[0]!)).toBe(true)
    expect(removedTabs).toContain(ids[1]!)
    expect(groupTitles.at(-1)).toBe('Left for you · Fill the maintenance request')
    // the AI has no hold on it any more
    expect((await runs.allRuns()).some((x) => x.id === 'mcp:handover')).toBe(false)
    expect(await runs.runOfTab(ids[0]!)).toBeNull()
    // the popup lists it
    expect((await runs.leftTabs()).map((x) => x.tabId)).toEqual([ids[0]!])
    // the tab was asked through a debugger attached for that check only, and let go again
    expect(attachedFor).toContain(ids[0]!)
    expect(detached).toContain(ids[0]!)
  })

  test('a "Leave site?" handler on a page someone typed in counts; one on a page nobody acted in, or with no text left, does not', async () => {
    const a = await runWithTabs('mcp:typed', 1)
    pages.set(a.ids[0]!, { fields: 0, active: true, text: true, beforeunload: true })
    await runs.finishRun('mcp:typed', true)
    expect(removedWindows).not.toContain(a.w)
    const b = await runWithTabs('mcp:idle-handler', 1)
    pages.set(b.ids[0]!, { fields: 0, active: false, text: true, beforeunload: true })
    await runs.finishRun('mcp:idle-handler', true)
    expect(removedWindows).toContain(b.w)
    // an analytics library's listener on a page whose fields are empty (the form was sent)
    const c = await runWithTabs('mcp:sent', 1)
    pages.set(c.ids[0]!, { fields: 0, active: true, text: false, beforeunload: true })
    await runs.finishRun('mcp:sent', true)
    expect(removedWindows).toContain(c.w)
  })

  test('the check looks for what the AI wrote on that page (React forms copy values into defaultValue)', async () => {
    const { ids } = await runWithTabs('mcp:react', 1)
    noteWritten(ids[0]!, 'about:blank', 'The kitchen sink is leaking under the cabinet.')
    asked.length = 0
    await runs.finishRun('mcp:react', true)
    expect(asked.some((e) => e.includes('The kitchen sink is leaking'))).toBe(true)
    // another page of that tab: nothing of it
    noteWritten(5, 'https://a.test/form', 'unit 4B')
    expect(writtenOn(5, 'https://a.test/form')).toEqual(['unit 4B'])
    expect(writtenOn(5, 'https://a.test/thanks')).toEqual([])
  })

  test('a page that does not answer in time is kept when the AI wrote into it, closed when it did not', async () => {
    const a = await runWithTabs('mcp:slow-wrote', 1)
    pages.set(a.ids[0]!, { fields: 0, active: false, hang: true })
    noteWritten(a.ids[0]!, 'https://a.test/form', 'The kitchen sink is leaking')
    await runs.finishRun('mcp:slow-wrote', true)
    expect(removedWindows).not.toContain(a.w)
    const b = await runWithTabs('mcp:slow-clean', 1)
    pages.set(b.ids[0]!, { fields: 0, active: false, hang: true })
    await runs.finishRun('mcp:slow-clean', true)
    expect(removedWindows).toContain(b.w)
  }, 30_000)

  test('nothing unsent: the window closes as before', async () => {
    const { w } = await runWithTabs('mcp:clean', 2)
    await runs.finishRun('mcp:clean', true)
    expect(removedWindows).toContain(w)
  })

  test('idle (ten minutes) and a window taken for a new run keep unsent input the same way', async () => {
    const { r, w, ids } = await runWithTabs('chat:idle', 1)
    pages.set(ids[0]!, { fields: 1, active: true })
    r.lastCall = Date.now() - runs.RUN_IDLE_MS - 1
    await runs.sweepRuns(new Set())
    expect(removedWindows).not.toContain(w)
    expect(tabs.has(ids[0]!)).toBe(true)
  })

  test('the check is a holdsUnsent rule: changed fields, or a beforeunload handler after user activation', () => {
    expect(holdsUnsent({ fields: 2, active: false }, false)).toBe(true)
    expect(holdsUnsent({ fields: 0, active: true, text: true }, true)).toBe(true)
    expect(holdsUnsent({ fields: 0, active: true, text: false }, true)).toBe(false)
    expect(holdsUnsent({ fields: 0, active: true }, false)).toBe(false)
    expect(holdsUnsent({ fields: 0, active: false }, true)).toBe(false)
    expect(holdsUnsent(null, true)).toBe(false)
  })

  test('a page the AI ran its own script in is never kept (its script must not run on unguarded)', () => {
    const src = readFileSync(join(import.meta.dir, '../../chrome-extension/src/tabs.ts'), 'utf8')
    expect(src).toMatch(/export async function unsentInput[\s\S]{0,200}if \(st\?\.scripted/)
  })

  test('the one CDP method added reads listeners only', () => {
    expect(CDP_METHODS.has('DOMDebugger.getEventListeners')).toBe(true)
    expect([...CDP_METHODS].filter((m) => m.startsWith('DOMDebugger.'))).toEqual(['DOMDebugger.getEventListeners'])
  })
})

describe('the first overwrite of text the task did not write is held once (H4-S)', () => {
  const draft = { ref: 'ref_13', name: 'Describe the problem', len: 312, start: 'Hi, my Kettlebrook blender stopped working after two weeks and' }
  test('a restored draft: not set, the field and the start of its text are named, and how to go on', () => {
    const t = overwriteHold(draft, 'set')!
    expect(t).toStartWith('Not set: ref_13 "Describe the problem" already holds 312 characters this task did not write')
    expect(t).toContain('(starts "Hi, my Kettlebrook blender')
    expect(t).toContain('repeat this call')
    // typing adds at the caret: held only when it would replace selected text
    expect(overwriteHold(draft, 'type')).toBeNull()
    expect(overwriteHold({ ...draft, selected: 312 }, 'type')).toStartWith('Not typed: the focused field ref_13')
  })
  test('short or empty text is not held (a prefilled name, an empty field)', () => {
    expect(overwriteHold({ ref: 'ref_2', len: OVERWRITE_MIN_CHARS - 1, start: 'Dana Lee' }, 'set')).toBeNull()
    expect(overwriteHold({ ref: 'ref_2', len: 0, start: '' }, 'set')).toBeNull()
    expect(overwriteHold(null, 'set')).toBeNull()
  })
  test('tools.ts holds once per run and field, and never a field this task wrote (source)', () => {
    const src = readFileSync(join(import.meta.dir, '../../chrome-extension/src/tools.ts'), 'utf8')
    expect(src).toMatch(/st\.wrote\.has\(f\.ref\) \|\| st\.held\.has\(key\) \? null : overwriteHold\(f, how\)/)
    expect(src).toMatch(/case 'form_input': \{\s*const \{ ref, value \} = call\.input\s*const held = await heldOverwrite\(ctx, st, ref, 'set', pageUrl\)\s*if \(held\) return held/)
    expect(src).toMatch(/case 'type': \{[\s\S]{0,200}heldOverwrite\(ctx, st, null, 'type'/)
  })
})

describe('the signed-in account is said and a different one held once (H6-B)', () => {
  test('one account all along (the control): no hold', () => {
    forgetAccounts()
    sawAccount('r1', 'dana@ourco.test')
    expect(accountHold('r1', 'dana@ourco.test')).toBeNull()
  })
  test('the work mail, then a page signed in as the personal account: held once, both named; the same call again goes on', () => {
    forgetAccounts()
    sawAccount('r2', 'dana@ourco.test')
    sawAccount('r2', 'dana@personal.test')
    const t = accountHold('r2', 'dana@personal.test')!
    expect(t).toContain('signed in as dana@personal.test')
    expect(t).toContain('this task saw dana@ourco.test')
    expect(t).toContain('repeat this call')
    expect(accountHold('r2', 'dana@personal.test')).toBeNull()
    // another run is its own
    sawAccount('r3', 'dana@personal.test')
    expect(accountHold('r3', 'dana@personal.test')).toBeNull()
  })
  test('Enter with or without modifiers counts as sending', () => {
    for (const k of ['Enter', 'Return', 'cmd+Enter', 'ctrl+enter', 'shift+Return']) expect(isEnterKey(k)).toBe(true)
    for (const k of ['Tab', 'a', 'Escape']) expect(isEnterKey(k)).toBe(false)
  })
  test('no account seen on the page: nothing said, nothing held', () => {
    forgetAccounts()
    sawAccount('r4', 'dana@ourco.test')
    expect(accountHold('r4', '')).toBeNull()
    expect(accountLine('')).toBe('')
    expect(accountLine('dana@ourco.test')).toBe('Signed in on this page as dana@ourco.test.')
  })
})
