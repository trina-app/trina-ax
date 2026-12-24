// The team MCP's live browser runs are bounded per person (browser.ts LIVE_RUNS): one person's many tasks and sessions
// never push another person's runs out, an evicted run still gets its run.end, and a Stop finds the run's connection
// for as long as the run lives (runOwner is tied to the run, not a FIFO).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { startHarness, type Harness } from '../lib/b-harness'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { LIVE_RUNS, MCP_RUN_IDLE, remoteBrowserOf } from '../../server/src/connectors/remote-mcp/browser'
import { browserPausedUntil } from '../../server/src/connectors/remote-mcp/browser-pause'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'
import { getChatRuntime } from '../../server/src/chat/runtime'

setDefaultTimeout(30_000)
let h: Harness
let oauth: RemoteOAuth
beforeAll(async () => {
  h = await startHarness({ name: 'remote-mcp-browser-live-caps', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } })
  oauth = remoteOAuthOf(h.ctx, { origin: 'https://team.example' })
})
afterAll(async () => { await h.close() })

const { ext, link, serve, connect, authOf } = mcpBrowserKit(() => h, () => oauth)
const call = (token: string, args: unknown, session: string) => remoteToolsOf(h.ctx).browser(token, 'tabs_context', args, undefined, session)
const wipe = () => { h.ctx.db.query('DELETE FROM chrome_links').run(); h.ctx.db.query('DELETE FROM remote_mcp_browser_pauses').run(); h.ctx.db.query('DELETE FROM remote_mcp_limits').run() }
type Frames = { frames: { type: string }[] }
const closes = (e: Frames) => e.frames.filter((f) => f.type === 'run.end' && (f as { close?: boolean }).close).map((f) => (f as unknown as { runId: string }).runId)
const internals = () => remoteBrowserOf(h.ctx) as unknown as { live: Map<string, { userId: string }>; runOwner: Map<string, string> }
const liveOf = (user: string) => [...internals().live.values()].filter((x) => x.userId === user).length

test('one person flooding runs never evicts another person\'s live run; the evicted ones get their run.end', async () => {
  wipe()
  const before = { ...LIVE_RUNS }, idle = { ...MCP_RUN_IDLE }
  LIVE_RUNS.perPerson = 3; LIVE_RUNS.all = 6
  MCP_RUN_IDLE.ms = 60_000; MCP_RUN_IDLE.closeMs = 120_000
  const pa = await link('alice', 'A'), pb = await link('bob', 'B'), pc = await link('carol', 'C'), pd = await link('erin', 'D')
  const ea = await ext(pa.token), eb = await ext(pb.token), ec = await ext(pc.token), ed = await ext(pd.token)
  const stops = [serve(ea), serve(eb), serve(ec), serve(ed)]
  try {
    const ca = connect('alice', true), cb = connect('bob', true), cc = connect('carol', true), cd = connect('erin', true)
    expect((await call(cb.token, {}, 'b')).isError).toBeFalsy()
    const bobRun = eb.calls()[0]!.run!.id
    // alice: many tasks, sessions and connections (each a new run); she never holds more than her cap
    const ca2 = connect('alice', true, 'Codex')
    for (let i = 0; i < 12; i++) {
      expect((await call(i % 2 ? ca.token : ca2.token, { task: `t${i}` }, `s${i % 3}`)).isError).toBeFalsy()
      expect(liveOf('alice')).toBeLessThanOrEqual(LIVE_RUNS.perPerson)
    }
    const aliceRuns = [...new Set(ea.calls().map((c) => c.run!.id))]
    expect(aliceRuns.length).toBe(12)
    // each of hers that went got its run.end close (her window closed, never left to the extension's 10 min)
    for (let i = 0; i < 40 && closes(ea).length < 9; i++) await Bun.sleep(25)
    expect(closes(ea)).toEqual(aliceRuns.slice(0, 9))
    expect(closes(eb)).toEqual([])
    expect(internals().live.has(bobRun)).toBe(true)
    // the server full (alice 3, bob 1, carol 2): erin's new run takes one of alice's (the most idle runs), never bob's or carol's
    expect((await call(cc.token, {}, 'c1')).isError).toBeFalsy()
    expect((await call(cc.token, {}, 'c2')).isError).toBeFalsy()
    expect(internals().live.size).toBe(6)
    expect((await call(cd.token, {}, 'd')).isError).toBeFalsy()
    for (let i = 0; i < 40 && closes(ea).length < 10; i++) await Bun.sleep(25)
    expect(closes(ea)).toEqual(aliceRuns.slice(0, 10))
    expect(closes(eb)).toEqual([])
    expect(closes(ec)).toEqual([])
    expect(internals().live.has(bobRun)).toBe(true)
    // ended runs leave nothing behind in runOwner
    for (const id of internals().runOwner.keys()) expect(internals().live.has(id)).toBe(true)
  } finally { Object.assign(LIVE_RUNS, before); Object.assign(MCP_RUN_IDLE, idle); for (const s of stops) s(); for (const e of [ea, eb, ec, ed]) e.ws.close() }
})

test('a Stop on an old run still pauses its connection after many other runs came and went; a run that ended maps to nothing', async () => {
  wipe()
  const idle = { ...MCP_RUN_IDLE }
  MCP_RUN_IDLE.ms = 60_000; MCP_RUN_IDLE.closeMs = 120_000
  const p = await link('alice', 'Old')
  const e = await ext(p.token)
  const stop = serve(e)
  try {
    const old = connect('alice', true), busy = connect('alice', true, 'Codex')
    expect((await call(old.token, { task: 'long' }, 'keep')).isError).toBeFalsy()
    const oldRun = e.calls()[0]!.run!.id
    // other runs come and go (DELETE ends them)
    for (let i = 0; i < 40; i++) {
      h.ctx.db.query('DELETE FROM remote_mcp_limits').run()
      expect((await call(busy.token, { task: `x${i}` }, `gone-${i}`)).isError).toBeFalsy()
      remoteBrowserOf(h.ctx).endSession(busy.grantId, `gone-${i}`)
    }
    const owners = internals().runOwner
    expect(owners.get(oldRun)).toBe(old.grantId)
    expect([...owners.values()].filter((g) => g === busy.grantId)).toEqual([])
    // a Stop on a run that ended pauses nothing
    const ended = e.calls().at(-1)!.run!.id
    remoteBrowserOf(h.ctx).runStopped('alice', ended)
    expect(browserPausedUntil(h.ctx.db, busy.grantId, Date.now())).toBeFalsy()
    // the old run's Stop pauses its connection
    e.send({ type: 'run.stopped', runId: oldRun })
    for (let i = 0; i < 40 && !browserPausedUntil(h.ctx.db, old.grantId, Date.now()); i++) await Bun.sleep(25)
    expect(browserPausedUntil(h.ctx.db, old.grantId, Date.now())).toBeTruthy()
  } finally { Object.assign(MCP_RUN_IDLE, idle); stop(); e.ws.close() }
})

test('a connection revoked while its call waits for its profile leaves no runOwner entry and no live run', async () => {
  wipe()
  const p = await link('alice', 'Sleeping')
  const c = connect('alice', true)
  const computers = getChatRuntime(h.ctx).computers as unknown as { closedState: (...a: unknown[]) => unknown; wake: (...a: unknown[]) => Promise<unknown> }
  const was = { closedState: computers.closedState, wake: computers.wake }
  let woke!: () => void
  const waking = new Promise<void>((r) => { woke = r })
  let e: Awaited<ReturnType<typeof ext>> | null = null
  let stop = () => {}
  let started = false
  // the profile is closed and its desktop app opens it: the call waits in wake while the person disconnects the app
  computers.closedState = () => ({ opens: true })
  computers.wake = async () => { started = true; await waking; e = await ext(p.token); stop = serve(e); return 'online' }
  try {
    const pending = call(c.token, { profile: 'Sleeping', task: 'late' }, 'revoked')
    for (let i = 0; i < 100 && !started; i++) await Bun.sleep(10)
    expect(started).toBe(true)
    oauth.disconnect(c.grantId, authOf('alice'))
    woke()
    const r = await pending
    expect(r.isError).toBe(true)
    expect([...internals().runOwner.values()]).not.toContain(c.grantId)
    expect([...internals().live.values()].some((x) => (x as unknown as { grantId: string }).grantId === c.grantId)).toBe(false)
  } finally { Object.assign(computers, was); stop(); (e as { ws: WebSocket } | null)?.ws.close() }
})
