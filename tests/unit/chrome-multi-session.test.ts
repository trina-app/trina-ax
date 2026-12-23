/// <reference path="../../chrome-extension/src/chrome.d.ts" />
// Several AI sessions on one Chrome profile at once (owner report 2026-12-23: "한 프로필을 3개 세션이 쓰니깐 서로가
// 서로꺼를 뺏고 있는데?"; docs/decisions/20261223-chrome-runs-per-task.md). End to end in this process: the local MCP
// servers (chrome-extension/local/src/mcp.ts) talk to a real helper (host.ts), whose extension side is the extension's
// own call and run code (calls.ts, runs.ts, tools.ts) on a small stand-in for chrome.*. Each session, and each task of
// one session (its sub-agents run over the same connection: Claude Code sends no agent id), works in its own window and
// tab group, sees only its own tabs, and cannot close, drive or read another's; a working run never loses its window to
// a new one.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { uuidv7 } from '@mycel/shared/api'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_PROTOCOL, LOCAL_RUN_PREFIX, LOCAL_RUNS_MAX } from '@mycel/shared/chrome-local'
import { admitFromSession, foreignRun, RUNS_FULL_TEXT, RUNS_PER_SESSION, runHost } from '../../chrome-extension/local/src/host'
import { LocalMcp, RUN_IDLE, taskOf, TASK_MAX_CHARS } from '../../chrome-extension/local/src/mcp'
import { pathsFor } from '../../chrome-extension/local/src/paths'
import { frame, FrameReader } from '../../chrome-extension/local/src/native-io'

const DEV = CHROME_EXTENSION_IDS.dev

// ------------------------------------------------------------------ chrome.* stand-in
let nextWin = 500, nextTab = 5000, nextGroup = 50
const wins = new Set<number>()
const tabs = new Map<number, { id: number; windowId: number; groupId: number; active: boolean; url: string }>()
const noop = { addListener() {} }
const store = new Map<string, unknown>()
const area = {
  get: async (k: string) => (store.has(k) ? { [k]: store.get(k) } : {}),
  set: async (o: Record<string, unknown>) => { for (const [k, v] of Object.entries(o)) store.set(k, v) },
  remove: async (k: string) => { store.delete(k) },
}
const fakeChrome = {
  storage: { session: area, local: area },
  windows: {
    create: async () => { const id = nextWin++, t = nextTab++; wins.add(id); tabs.set(t, { id: t, windowId: id, groupId: -1, active: true, url: 'about:blank' }); return { id, tabs: [{ id: t }] } },
    get: async (id: number) => { if (!wins.has(id)) throw new Error('no window'); return { id } },
    remove: async (id: number) => { wins.delete(id); for (const [k, t] of tabs) if (t.windowId === id) tabs.delete(k) },
    update: async () => ({}),
    onRemoved: noop, onFocusChanged: noop,
  },
  tabs: {
    update: async () => ({}),
    query: async (q: { groupId?: number; windowId?: number }) => [...tabs.values()].filter((t) => (q.groupId === undefined || t.groupId === q.groupId) && (q.windowId === undefined || t.windowId === q.windowId)),
    get: async (id: number) => { const t = tabs.get(id); if (!t) throw new Error('no tab'); return t },
    group: async (o: { groupId?: number; tabIds: number[] }) => { const g = o.groupId ?? nextGroup++; for (const id of o.tabIds) tabs.get(id)!.groupId = g; return g },
    ungroup: async () => {},
    create: async (o: { windowId: number }) => { const t = nextTab++; tabs.set(t, { id: t, windowId: o.windowId, groupId: -1, active: false, url: 'about:blank' }); return { id: t } },
    remove: async (id: number) => { tabs.delete(id) },
    onCreated: noop, onRemoved: noop, onUpdated: noop,
  },
  tabGroups: { update: async () => {}, onRemoved: noop },
  debugger: {
    attach: async () => {}, detach: async () => {}, getTargets: async () => [],
    onEvent: noop, onDetach: noop,
    sendCommand: async (_t: unknown, m: string) => (m === 'Page.getFrameTree' ? { frameTree: { frame: { id: 'f', url: 'about:blank' } } } : {}),
  },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, setTitle: async () => {} },
  runtime: {
    getManifest: () => ({ version: '0.0.0' }), lastError: undefined as { message: string } | undefined, onMessage: noop, onConnect: noop,
    // the helper's native port (local.ts), played by the test
    connectNative: () => { const p = { onMessage: listeners(), onDisconnect: listeners(), postMessage: () => {}, disconnect: () => {} }; ports.push(p); return p },
  },
}
function listeners() { const fs: ((...a: unknown[]) => void)[] = []; return { addListener: (f: (...a: unknown[]) => void) => fs.push(f), fire: (...a: unknown[]) => { for (const f of fs) f(...a) } } }
const ports: { onDisconnect: ReturnType<typeof listeners> }[] = []

let calls: typeof import('../../chrome-extension/src/calls')
let runs: typeof import('../../chrome-extension/src/runs')

// ------------------------------------------------------------------ the helper, with the extension's code behind it
let home: string
let ud: string
const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
let ready = false
const toHost = (m: unknown) => ext.stdin.write(frame(m))

/** what the extension does with the helper's frames (local.ts, without its site asks: every site is allowed here) */
/** how long the extension takes to start the next call (a call waiting for the person's answer to a site) */
const slow = { ms: 0 }
/** every run.end that reached the extension */
const ends: { runId: string; close: boolean }[] = []
function fromHost(m: Record<string, any>) {
  if (m.type === 'local.ready') ready = true
  if (m.type === 'browser.call') {
    const go = () => calls.handleCall(m.call, (f) => toHost(f), { local: true, rules: { anySite: true } })
    if (slow.ms) setTimeout(go, slow.ms); else go()
  }
  if (m.type === 'run.end') { ends.push({ runId: m.runId, close: m.close === true }); void runs.finishRun(m.runId, m.close === true) }
}

beforeAll(async () => {
  ;(globalThis as unknown as { chrome: unknown }).chrome = fakeChrome
  calls = await import('../../chrome-extension/src/calls')
  runs = await import('../../chrome-extension/src/runs')
  // the worker's wiring: the runs with a call running are the call handler's
  runs.setBusyRuns(() => new Set(calls.runningCalls().map((c) => c.run.id)))
  await runs.closeAllRuns()
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tms-')))
  ud = fs.mkdtempSync(path.join(os.tmpdir(), 'tms-ud-'))
  fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work', user_name: 'kim@acme.example' } } } }))
  const p = pathsFor(home)
  fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
  fs.writeFileSync(p.devFlag, 'x')
  const st = path.join(ud, 'Default', 'Local Extension Settings', DEV)
  fs.mkdirSync(st, { recursive: true })
  fs.writeFileSync(path.join(st, '000003.log'), `...localMark${'M'.repeat(43)}...`)
  process.env.MYCEL_CHROME_DATA_DIRS = `chrome=${ud}`
  const reader = new FrameReader((m) => fromHost(m as Record<string, any>), () => {})
  ext.stdout.on('data', (c: Buffer) => reader.push(c))
  runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: () => {} })
  toHost({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.20.3', mark: 'M'.repeat(43) })
  for (let i = 0; i < 200 && !ready; i++) await Bun.sleep(20)
})
afterAll(async () => {
  ext.stdin.end()
  await runs.closeAllRuns()
  delete process.env.MYCEL_CHROME_DATA_DIRS
  for (const d of [home, ud]) fs.rmSync(d, { recursive: true, force: true })
})

/** one AI session (an MCP server process of Claude Code, Codex or the Claude app) */
async function session(name = 'claude-code'): Promise<LocalMcp> {
  const mcp = new LocalMcp({ paths: pathsFor(home), env: { platform: 'darwin', home, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` }, overrides: true }, ids: [DEV], callMs: 20_000 })
  await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name } } })
  return mcp
}
let rpc = 10
async function tool(mcp: LocalMcp, name: string, args: Record<string, unknown> = {}): Promise<{ text: string; isError: boolean }> {
  const r = (await mcp.handle({ jsonrpc: '2.0', id: rpc++, method: 'tools/call', params: { name, arguments: args } })) as { result: { content: { type: string; text?: string }[]; isError?: boolean } }
  return { text: r.result.content.filter((c) => c.type === 'text').map((c) => c.text).join('\n'), isError: !!r.result.isError }
}
const createdTab = (text: string) => /Created tab (c\d+)/.exec(text)?.[1] ?? null
const tabsOf = async (mcp: LocalMcp, args: Record<string, unknown> = {}) => {
  const r = await tool(mcp, 'tabs_context', args)
  return (JSON.parse(r.text.slice(0, r.text.lastIndexOf('}') + 1)) as { tabs: { tabId: string }[] }).tabs.map((t) => t.tabId).sort()
}
const windowOfTab = (aiTab: string) => tabs.get(Number(aiTab.slice(1)))?.windowId

describe('three sessions on one profile at once', () => {
  test('three separate sessions: each its own window and tabs; none sees, closes or drives another\'s', async () => {
    const [a, b, c] = await Promise.all([session(), session(), session('codex')])
    const made = await Promise.all([a, b, c].map((s) => tool(s, 'tabs_create')))
    const [ta, tb, tc] = made.map((m) => createdTab(m.text)!)
    expect([ta, tb, tc].every(Boolean)).toBe(true)
    expect(new Set([ta, tb, tc].map(windowOfTab)).size).toBe(3)
    expect(await tabsOf(a)).toEqual([ta!])
    expect(await tabsOf(b)).toEqual([tb!])
    expect(await tabsOf(c)).toEqual([tc!])
    // b names a's tab: no such tab for b; a's tab stays
    const close = await tool(b, 'tabs_close', { tabId: ta })
    expect(close.isError).toBe(true)
    expect(close.text).toContain(`No tab ${ta}`)
    expect(tabs.has(Number(ta!.slice(1)))).toBe(true)
    const read = await tool(c, 'get_page_text', { tabId: ta })
    expect(read.isError).toBe(true)
    for (const s of [a, b, c]) s.close()
    await Bun.sleep(150)
  })

  test('three agents of one session at once (sub-agents over one connection), each with its own task: own windows, own tabs', async () => {
    const s = await session()
    const made = await Promise.all(['flights', 'hotel', 'visa'].map((task) => tool(s, 'tabs_create', { task })))
    const [t1, t2, t3] = made.map((m) => createdTab(m.text)!)
    expect([t1, t2, t3].every(Boolean)).toBe(true)
    expect(new Set([t1, t2, t3].map(windowOfTab)).size).toBe(3)
    expect(await tabsOf(s, { task: 'flights' })).toEqual([t1!])
    expect(await tabsOf(s, { task: 'hotel' })).toEqual([t2!])
    // the hotel agent cannot close the flights agent's tab; its own, yes
    const byId = await tool(s, 'tabs_close', { tabId: t1, task: 'hotel' })
    expect(byId.isError).toBe(true)
    expect(byId.text).toContain(`No tab ${t1}`)
    expect(tabs.has(Number(t1!.slice(1)))).toBe(true)
    expect((await tool(s, 'tabs_close', { tabId: t2, task: 'hotel' })).isError).toBe(false)
    expect(tabs.has(Number(t2!.slice(1)))).toBe(false)
    expect(tabs.has(Number(t1!.slice(1)))).toBe(true)
    expect(tabs.has(Number(t3!.slice(1)))).toBe(true)
    // every task's run is named after the app and the task
    const titles = (await runs.allRuns()).map((r) => r.title)
    expect(titles).toEqual(expect.arrayContaining(['Claude Code · flights', 'Claude Code · visa']))
    s.close()
    await Bun.sleep(150)
    // the session ended: every task's window closed
    for (const t of [t1, t3]) expect(tabs.has(Number(t!.slice(1)))).toBe(false)
  })

  test('without a task, a session is one run as before (its agents share it)', async () => {
    const s = await session()
    const one = createdTab((await tool(s, 'tabs_create')).text)!
    const two = createdTab((await tool(s, 'tabs_create')).text)!
    expect(windowOfTab(one)).toBe(windowOfTab(two))
    expect(await tabsOf(s)).toEqual([one, two].sort())
    s.close()
    await Bun.sleep(150)
  })

  test('calls of one run that need a window at once get one window, not one each (no window left without its run)', async () => {
    const s = await session()
    const before = wins.size
    const made = (await Promise.all([1, 2, 3].map(() => tool(s, 'tabs_create')))).map((m) => createdTab(m.text)!)
    expect(new Set(made.map(windowOfTab)).size).toBe(1)
    expect(wins.size).toBe(before + 1)
    expect(await tabsOf(s)).toEqual([...made].sort())
    s.close()
    await Bun.sleep(150)
    expect(wins.size).toBe(before)
  })
})

describe('a run id is its session\'s own (the helper)', () => {
  test('pure: a call or run.end for a run another session holds never passes; a session\'s runs are bounded', () => {
    const a = { calls: new Set<string>(), runs: new Set<string>([`${LOCAL_RUN_PREFIX}a`]), histories: new Set<string>() }
    const b = { calls: new Set<string>(), runs: new Set<string>(), histories: new Set<string>() }
    const owners = { calls: new Map(), runs: new Map<string, unknown>([[`${LOCAL_RUN_PREFIX}a`, a]]) }
    const call = (run: string) => ({ type: 'browser.call', call: { callId: `c${Math.random().toString(36).slice(2, 8)}`, tool: 'tabs_context', args: {}, run: { id: run, title: 'x' } } })
    expect(admitFromSession(call(`${LOCAL_RUN_PREFIX}a`), a, owners)).not.toBeNull()
    expect(admitFromSession(call(`${LOCAL_RUN_PREFIX}a`), b, owners)).toBeNull()
    expect(admitFromSession({ type: 'run.end', runId: `${LOCAL_RUN_PREFIX}a`, close: true }, b, owners)).toBeNull()
    expect(admitFromSession(call(`${LOCAL_RUN_PREFIX}b`), b, owners)).not.toBeNull()
    const many = { ...b, runs: new Set(Array.from({ length: 32 }, (_, i) => `${LOCAL_RUN_PREFIX}m${i}`)) }
    expect(foreignRun(call(`${LOCAL_RUN_PREFIX}new`).call, many, owners.runs)).toBe('full')
    expect(foreignRun(call(`${LOCAL_RUN_PREFIX}m3`).call, many, owners.runs)).toBeNull()
    expect(foreignRun(call(`${LOCAL_RUN_PREFIX}a`).call, b, owners.runs)).toBe('foreign')
  })

  test('another session that sends a call for a session\'s run id is refused at once and sees nothing', async () => {
    const a = await session()
    const ta = createdTab((await tool(a, 'tabs_create')).text)!
    const runId = (await runs.allRuns()).find((r) => r.windowId === windowOfTab(ta))!.id
    expect(runId.startsWith(LOCAL_RUN_PREFIX)).toBe(true)
    // a second process on this computer speaks the helper's line protocol itself
    const sockFile = fs.readdirSync(pathsFor(home).run).find((f) => f.endsWith('.sock'))!
    const sock = net.connect(path.join(pathsFor(home).run, sockFile))
    const lines: Record<string, any>[] = []
    let buf = ''
    sock.on('data', (c) => { buf += c.toString(); let i; while ((i = buf.indexOf('\n')) >= 0) { lines.push(JSON.parse(buf.slice(0, i))); buf = buf.slice(i + 1) } })
    await new Promise((r) => sock.once('connect', r))
    sock.write(`${JSON.stringify({ type: 'browser.call', call: { callId: 'steal1', turnId: uuidv7(), chatId: uuidv7(), tool: 'tabs_context', args: {}, deadline: Date.now() + 20_000, run: { id: runId, title: 'x' } } })}\n`)
    sock.write(`${JSON.stringify({ type: 'run.end', runId, close: true })}\n`)
    for (let i = 0; i < 100 && !lines.some((l) => l.type === 'browser.result'); i++) await Bun.sleep(20)
    const res = lines.find((l) => l.type === 'browser.result')
    expect(res?.result.ok).toBe(false)
    expect(JSON.stringify(res)).not.toContain(ta)
    // a's window is still there and still a's
    expect(tabs.has(Number(ta.slice(1)))).toBe(true)
    expect(await tabsOf(a)).toEqual([ta])
    sock.destroy()
    a.close()
    await Bun.sleep(150)
  })
})

describe('task names', () => {
  test('folded, bounded; none is the session\'s own run; not a text is an error', () => {
    expect(taskOf(undefined)).toEqual({ task: null })
    expect(taskOf('  ')).toEqual({ task: null })
    expect(taskOf(' flights\n  search ')).toEqual({ task: 'flights search' })
    expect((taskOf('x'.repeat(100)) as { task: string }).task.length).toBe(TASK_MAX_CHARS)
    expect('error' in taskOf(3)).toBe(true)
    // invisible and direction characters never reach the tab group's title
    expect(taskOf('fl\u200bights\u202e moc.liam\u2066')).toEqual({ task: 'flights moc.liam' })
    expect(taskOf('\u200b\u200d\ufeff')).toEqual({ task: null })
  })

  test('a long session (the Claude app runs for days): tasks that came and went never use up its runs; a task that comes back keeps its id', async () => {
    const before = { ...RUN_IDLE }
    RUN_IDLE.ms = 30; RUN_IDLE.closeMs = 60
    const s = await session()
    try {
      const n = RUNS_PER_SESSION + 8
      const ids: string[] = []
      for (let i = 0; i < n; i++) {
        const r = await tool(s, 'tabs_create', { task: `job ${i}` })
        expect(r.isError).toBe(false)
        ids.push((await runs.allRuns()).find((x) => x.title === `Claude Code · job ${i}`)!.id)
        // it goes quiet: its window closes, its id is the session's no more in the helper
        await Bun.sleep(120)
      }
      const back = await tool(s, 'tabs_create', { task: 'job 3' })
      expect(back.isError).toBe(false)
      expect((await runs.allRuns()).find((x) => x.title === 'Claude Code · job 3')!.id).toBe(ids[3]!)
    } finally { Object.assign(RUN_IDLE, before); s.close(); await Bun.sleep(150) }
  }, 30_000)

  test('past the live-runs cap, the call says so plainly (not "another session\'s")', () => {
    expect(RUNS_FULL_TEXT).toContain(`${RUNS_PER_SESSION} browser tasks`)
    expect(RUNS_FULL_TEXT).not.toContain('another AI session')
  })

  test('the same name (any case) is the same task; a stop of one task holds only that task', async () => {
    const s = await session()
    const a = createdTab((await tool(s, 'tabs_create', { task: 'Mail' })).text)!
    expect(await tabsOf(s, { task: 'mail' })).toEqual([a])
    const b = createdTab((await tool(s, 'tabs_create', { task: 'calendar' })).text)!
    const mailRun = (await runs.allRuns()).find((r) => r.windowId === windowOfTab(a))!
    // the person presses Stop on the mail task in the extension
    toHost({ type: 'run.stopped', runId: mailRun.id })
    await Bun.sleep(100)
    const held = await tool(s, 'tabs_context', { task: 'mail' })
    expect(held.isError).toBe(true)
    expect(await tabsOf(s, { task: 'calendar' })).toEqual([b])
    s.close()
    await Bun.sleep(150)
  })
})

describe('a call longer than the idle time (one waiting for the person to allow a site)', () => {
  test('the MCP sends no idle end while its call runs; the end counts from when it returned', async () => {
    const before = { ...RUN_IDLE }
    RUN_IDLE.ms = 30; RUN_IDLE.closeMs = 60
    const s = await session()
    try {
      ends.length = 0
      slow.ms = 250
      expect((await tool(s, 'tabs_create', { task: 'long' })).isError).toBe(false)
      slow.ms = 0
      const id = (await runs.allRuns()).find((x) => x.title === 'Claude Code · long')!.id
      // nothing ended it while it ran (250 ms, past both idle times)
      expect(ends.filter((e) => e.runId === id)).toEqual([])
      await Bun.sleep(150)
      expect(ends.filter((e) => e.runId === id)).toEqual([{ runId: id, close: false }, { runId: id, close: true }])
    } finally { slow.ms = 0; Object.assign(RUN_IDLE, before); s.close(); await Bun.sleep(150) }
  })

  test('the helper drops a close for a run its session still has a call open on (an older MCP), and still closes it when the session goes', async () => {
    const sockFile = fs.readdirSync(pathsFor(home).run).find((f) => f.endsWith('.sock'))!
    const sock = net.connect(path.join(pathsFor(home).run, sockFile))
    sock.on('data', () => {})
    await new Promise((r) => sock.once('connect', r))
    const runId = `${LOCAL_RUN_PREFIX}oldmcp01`
    ends.length = 0
    slow.ms = 300
    sock.write(`${JSON.stringify({ type: 'browser.call', call: { callId: 'old1', turnId: uuidv7(), chatId: uuidv7(), tool: 'tabs_create', args: {}, deadline: Date.now() + 20_000, run: { id: runId, title: 'Old' } } })}\n`)
    await Bun.sleep(50)
    sock.write(`${JSON.stringify({ type: 'run.end', runId, close: true })}\n`)
    await Bun.sleep(100)
    expect(ends.filter((e) => e.runId === runId)).toEqual([])
    // the process dies before its call returns: the helper still names the run
    sock.destroy()
    await Bun.sleep(100)
    slow.ms = 0
    expect(ends.filter((e) => e.runId === runId)).toEqual([{ runId, close: true }])
    await Bun.sleep(400)
    await runs.endRun(runId)
  })
})

describe('a transport that went away frees its runs\' windows for others', () => {
  test('the helper\'s native port closes: its AI apps\' runs are finished (a new run may take their windows), a team chat\'s not', async () => {
    await runs.closeAllRuns()
    const local = await import('../../chrome-extension/src/local')
    store.set('standalone', { on: true })
    await local.startLocal(true)
    const a = await runs.runFor(`${LOCAL_RUN_PREFIX}gone`, 'T')
    await runs.createRunTab(a, uuidv7(), false)
    const team = await runs.runFor('chat-stays', 'Chat')
    ports.at(-1)!.onDisconnect.fire()
    await Bun.sleep(50)
    expect(a.finished).toBe(true)
    expect(team.finished).toBeFalsy()
    // its window stays until another run needs it
    expect(wins.has(a.windowId!)).toBe(true)
    await local.turnOffLocal()
  })
})

describe('a working run never loses its window to a new one', () => {
  test('profile full of working sessions (quiet between two steps): a new one waits and hears busy; nobody\'s tabs go', async () => {
    await runs.closeAllRuns()
    const all = []
    for (let i = 0; i < LOCAL_RUNS_MAX; i++) { const r = await runs.runFor(`${LOCAL_RUN_PREFIX}full${i}`, 'T'); await runs.createRunTab(r, uuidv7(), false); all.push(r) }
    // each is thinking between two steps for a while (an AI turn takes 15-60 s), none said it finished
    for (const r of all) r.lastCall = Date.now() - 30_000
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 300
    try {
      const fresh = await runs.runFor(`${LOCAL_RUN_PREFIX}fresh`, 'New')
      await expect(runs.createRunTab(fresh, uuidv7(), false)).rejects.toThrow(runs.LOCAL_BUSY)
      for (const r of all) expect(wins.has(r.windowId!)).toBe(true)
      // one says its work ended (its app's run.end): the new one gets that window
      await runs.finishRun(all[1]!.id, false)
      expect(typeof (await runs.createRunTab(fresh, uuidv7(), false))).toBe('number')
      expect(wins.has(all[0]!.windowId!)).toBe(true)
    } finally { runs.RUN_SLOT.waitMs = before }
  })

  test('the call opening a run\'s window is cancelled: a call waiting for that window opens it itself', async () => {
    await runs.closeAllRuns()
    const all: { id: string }[] = []
    for (let i = 0; i < LOCAL_RUNS_MAX; i++) { const r = await runs.runFor(`${LOCAL_RUN_PREFIX}c${i}`, 'T'); await runs.createRunTab(r, uuidv7(), false); all.push(r) }
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 2000
    try {
      const r = await runs.runFor(`${LOCAL_RUN_PREFIX}cancelled`, 'C')
      const stop = new AbortController()
      const opener = runs.createRunTab(r, uuidv7(), false, stop.signal)
      const waiter = runs.createRunTab(r, uuidv7(), false)
      setTimeout(() => stop.abort(), 100)
      // a window frees a little later
      setTimeout(() => { void runs.finishRun(all[0]!.id, false) }, 900)
      await expect(opener).rejects.toThrow(runs.WINDOW_WAIT_STOPPED)
      expect(typeof (await waiter)).toBe('number')
    } finally { runs.RUN_SLOT.waitMs = before }
  })

  test('calls of one run waiting for its window share one wait: a busy profile answers them all at once', async () => {
    await runs.closeAllRuns()
    for (let i = 0; i < LOCAL_RUNS_MAX; i++) { const r = await runs.runFor(`${LOCAL_RUN_PREFIX}w${i}`, 'T'); await runs.createRunTab(r, uuidv7(), false) }
    const before = runs.RUN_SLOT.waitMs
    runs.RUN_SLOT.waitMs = 400
    try {
      const r = await runs.runFor(`${LOCAL_RUN_PREFIX}waiter`, 'W')
      const t0 = Date.now()
      const got = await Promise.allSettled([1, 2, 3].map(() => runs.createRunTab(r, uuidv7(), false)))
      expect(got.every((g) => g.status === 'rejected')).toBe(true)
      expect(Date.now() - t0).toBeLessThan(400 * 2)
    } finally { runs.RUN_SLOT.waitMs = before }
  })
})
