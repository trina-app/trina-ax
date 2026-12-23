// Security of `task` on the team MCP's browser tools (docs/decisions/20261223-remote-mcp-browser-tasks.md): a task picks a
// run only inside its own connection and session. One person, one OAuth client (connection) or one session can never
// reach another's run, its tabs or its window, whatever session id or task name it sends; calls without a session id
// are one run per connection, never one shared by two.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import type { BrowserCall } from '@mycel/shared/api'
import { startHarness, type Harness } from '../lib/b-harness'
import { mcpBrowserKit } from '../lib/mcp-browser-kit'
import { remoteOAuthOf, type RemoteOAuth } from '../../server/src/connectors/remote-mcp/oauth'
import { remoteToolsOf } from '../../server/src/connectors/remote-mcp/tools'
import { browserPausedUntil } from '../../server/src/connectors/remote-mcp/browser-pause'

setDefaultTimeout(30_000)
const ORIGIN = 'https://team.example'
let h: Harness
let oauth: RemoteOAuth
beforeAll(async () => {
  h = await startHarness({ name: 'sec-remote-mcp-browser-tasks', askUserTimeoutMs: 5000, relay: { windowGoneMs: 600, sweepMs: 100 } })
  oauth = remoteOAuthOf(h.ctx, { origin: ORIGIN })
})
afterAll(async () => { await h.close() })
const { ext, link, serve, connect } = mcpBrowserKit(() => h, () => oauth)

const call = (token: string, name: string, args: unknown, session: string | null) => remoteToolsOf(h.ctx).browser(token, name, args, undefined, session)
const wipe = () => { h.ctx.db.query('DELETE FROM chrome_links').run(); h.ctx.db.query('DELETE FROM remote_mcp_browser_pauses').run(); h.ctx.db.query('DELETE FROM remote_mcp_limits').run() }
const last = (e: { calls(): BrowserCall[] }) => e.calls().at(-1)!
const del = (token: string, session: string) => fetch(`${h.url}/mcp`, { method: 'DELETE', headers: { authorization: `Bearer ${token}`, 'mcp-session-id': session } })

test('different people with the same session id and task name: each reaches only their own profile, in runs of their own', async () => {
  wipe()
  const a = await link('alice', 'Alice P'), b = await link('bob', 'Bob P')
  const ea = await ext(a.token), eb = await ext(b.token)
  const sa = serve(ea), sb = serve(eb)
  try {
    const ca = connect('alice', true), cb = connect('bob', true)
    for (const task of [undefined, 'flights']) {
      expect((await call(ca.token, 'tabs_context', task ? { task } : {}, 'same-session')).isError).toBeFalsy()
      expect((await call(cb.token, 'tabs_context', task ? { task } : {}, 'same-session')).isError).toBeFalsy()
    }
    expect(ea.calls().length).toBe(2)
    expect(eb.calls().length).toBe(2)
    const aRuns = new Set(ea.calls().map((c) => c.run!.id)), bRuns = new Set(eb.calls().map((c) => c.run!.id))
    expect(aRuns.size).toBe(2)
    expect([...aRuns].some((r) => bRuns.has(r))).toBe(false)
    expect(ea.calls().some((c) => eb.calls().some((d) => d.turnId === c.turnId))).toBe(false)
    // bob naming alice's profile, with alice's task, gets nothing of hers
    const r = await call(cb.token, 'tabs_context', { task: 'flights', profile: a.linkId }, 'same-session')
    expect(r.isError).toBe(true)
    expect(ea.calls().length).toBe(2)
  } finally { sa(); sb(); ea.ws.close(); eb.ws.close() }
})

test('one person, two OAuth clients, the same session id and task: separate runs; one client\'s DELETE or Stop does not touch the other\'s', async () => {
  wipe()
  const w = await link('alice', 'Shared profile')
  const e = await ext(w.token)
  const stop = serve(e)
  try {
    const cc = connect('alice', true, 'Claude Code'), cx = connect('alice', true, 'Codex')
    expect(cc.grantId).not.toBe(cx.grantId)
    expect((await call(cc.token, 'tabs_context', { task: 'flights' }, 'sid')).isError).toBeFalsy()
    const ccRun = last(e)
    expect((await call(cx.token, 'tabs_context', { task: 'flights' }, 'sid')).isError).toBeFalsy()
    const cxRun = last(e)
    expect(ccRun.run!.id).not.toBe(cxRun.run!.id)
    expect(ccRun.turnId).not.toBe(cxRun.turnId)
    expect(cxRun.run!.title).toBe('Codex · flights')
    // Codex ends its session: Claude Code's task run of the same session id goes on
    expect((await del(cx.token, 'sid')).status).toBe(204)
    for (let i = 0; i < 40 && !e.frames.some((f) => f.type === 'run.end'); i++) await Bun.sleep(25)
    const ended = e.frames.filter((f) => f.type === 'run.end').map((f) => (f as { runId: string }).runId)
    expect(ended).toEqual([cxRun.run!.id])
    expect((await call(cc.token, 'tabs_context', { task: 'flights' }, 'sid')).isError).toBeFalsy()
    expect(last(e).run!.id).toBe(ccRun.run!.id)
    // the person presses Stop on Claude Code's task window: that connection pauses, Codex's does not
    e.send({ type: 'run.stopped', runId: ccRun.run!.id })
    for (let i = 0; i < 40 && !browserPausedUntil(h.ctx.db, cc.grantId, Date.now()); i++) await Bun.sleep(25)
    expect(browserPausedUntil(h.ctx.db, cc.grantId, Date.now())).toBeTruthy()
    expect(browserPausedUntil(h.ctx.db, cx.grantId, Date.now())).toBeFalsy()
    expect((await call(cx.token, 'tabs_context', { task: 'flights' }, 'sid')).isError).toBeFalsy()
  } finally { stop(); e.ws.close() }
})

test('one connection, different sessions with the same task name: separate runs; a DELETE ends only its own session\'s tasks', async () => {
  wipe()
  const w = await link('alice', 'Sessions')
  const e = await ext(w.token)
  const stop = serve(e)
  try {
    const c = connect('alice', true)
    expect((await call(c.token, 'tabs_context', { task: 'research' }, 's1')).isError).toBeFalsy()
    const one = last(e)
    expect((await call(c.token, 'tabs_context', { task: 'research' }, 's2')).isError).toBeFalsy()
    const two = last(e)
    expect(one.run!.id).not.toBe(two.run!.id)
    expect(one.turnId).not.toBe(two.turnId)
    expect((await del(c.token, 's2')).status).toBe(204)
    for (let i = 0; i < 40 && !e.frames.some((f) => f.type === 'run.end'); i++) await Bun.sleep(25)
    expect(e.frames.filter((f) => f.type === 'run.end').map((f) => (f as { runId: string }).runId)).toEqual([two.run!.id])
  } finally { stop(); e.ws.close() }
})

test('a task name is only a name: another run\'s id, or a name another session uses, never picks that run', async () => {
  wipe()
  const w = await link('alice', 'Names')
  const e = await ext(w.token)
  const stop = serve(e)
  try {
    const c = connect('alice', true), other = connect('alice', true, 'Codex')
    expect((await call(c.token, 'tabs_context', { task: 'mine' }, 'victim')).isError).toBeFalsy()
    const victim = last(e).run!.id
    expect((await call(c.token, 'tabs_context', {}, 'victim')).isError).toBeFalsy()
    const victimMain = last(e).run!.id
    const seen = new Set(e.calls().map((x) => x.run!.id))
    for (const [token, task, session] of [[other.token, victim, 'victim'], [other.token, victimMain, null], [c.token, victim, 'attacker'], [c.token, 'mine', 'attacker'], [c.token, victim.toUpperCase(), 'victim']] as const) {
      expect((await call(token, 'tabs_context', { task }, session)).isError).toBeFalsy()
      const got = last(e).run!.id
      expect(seen.has(got)).toBe(false)
      seen.add(got)
    }
  } finally { stop(); e.ws.close() }
})

test('calls without an Mcp-Session-Id: one run per connection, never shared by two connections or two people; task works there too', async () => {
  wipe()
  const a = await link('alice', 'No session'), b = await link('bob', 'Bob none')
  const ea = await ext(a.token), eb = await ext(b.token)
  const sa = serve(ea), sb = serve(eb)
  try {
    const c1 = connect('alice', true), c2 = connect('alice', true, 'Cursor'), cb = connect('bob', true)
    const ids: string[] = [], turns: string[] = []
    for (const [token, e] of [[c1.token, ea], [c2.token, ea], [cb.token, eb]] as const) {
      expect((await call(token, 'tabs_context', {}, null)).isError).toBeFalsy()
      ids.push(last(e).run!.id); turns.push(last(e).turnId)
      // the same connection without a session again: its one run
      expect((await call(token, 'tabs_context', {}, null)).isError).toBeFalsy()
      expect(last(e).run!.id).toBe(ids.at(-1)!)
      expect((await call(token, 'tabs_context', { task: 't' }, null)).isError).toBeFalsy()
      ids.push(last(e).run!.id); turns.push(last(e).turnId)
    }
    expect(new Set(ids).size).toBe(ids.length)
    expect(new Set(turns).size).toBe(turns.length)
  } finally { sa(); sb(); ea.ws.close(); eb.ws.close() }
})
