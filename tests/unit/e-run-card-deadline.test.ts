// A request's questions on the run card wait from the request's first arrival in the app, never from when the card is
// placed again (re-check of #1184, item 10: after the person left the chat and came back, the step said "the app
// closed"). Covered: hiding and placing the card again does not extend the wait; the call's deadline on the team server
// (with the clock offset) ends it sooner; a deadline already past is not trusted; the call sent again (a reconnect)
// keeps its first arrival.
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalHost } from '../../desktop/src/main/terminal'

setDefaultTimeout(30_000)
const dirs: string[] = []
const temp = () => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'run-card-deadline-'))); dirs.push(d); return d }
const hosts: TerminalHost[] = []
afterAll(() => {
  for (const h of hosts) h.closeAll()
  for (const d of dirs) rmSync(d, { recursive: true, force: true })
})
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const WAIT = 900

function setup(o: { clockOffset?: number } = {}) {
  const userData = temp()
  const helper = join(temp(), 'helper.sh')
  writeFileSync(helper, '#!/bin/sh\nexit 0\n')
  chmodSync(helper, 0o755)
  const folder = join(temp(), 'shop')
  mkdirSync(folder, { recursive: true })
  const t = new TerminalHost({ userData, helper, program: 'test', version: '0', send: () => {}, testShell: '/bin/sh', askWaitMs: WAIT, ...(o.clockOffset !== undefined ? { clockOffset: () => o.clockOffset! } : {}) })
  hosts.push(t)
  ;(t as unknown as { saved: { projects: Record<string, string> } }).saved.projects['team/p1'] = folder
  t.setPerson('team', 'A')
  t.setContext('team', 'chat1', { id: 'p1', name: 'Shop' })
  return t
}
let seq = 0
const run = (command: string, deadline?: number) => ({ callId: `d${++seq}`, chatId: 'chat1', turnId: 'turn-1', tool: 'terminal_run', args: { command }, user: 'A', ...(deadline !== undefined ? { deadline } : {}) })
const outcome = (r: { terminal?: { outcome?: string } }) => r.terminal?.outcome
async function shown(t: TerminalHost) {
  for (let i = 0; i < 80 && !t.state().ask; i++) await sleep(10)
  return t.state().ask!
}

describe('the run card waits from the request, not from the card', () => {
  test('hidden and placed again (the person left the chat and came back): no answer at the first wait, not later', async () => {
    const t = setup()
    const started = Date.now()
    const p = t.aiCall('team', 'A', run('touch lin9.txt'))
    const q = await shown(t)
    expect(q.kind).toBe('run')
    // the window hides the card and places it again a few times (app-window.ts placeCard / markShown)
    for (let i = 0; i < 4; i++) {
      await sleep(150)
      t.markShown(null)
      await sleep(20)
      t.markShown(q.id)
    }
    const r = await p
    const took = Date.now() - started
    expect(outcome(r)).toBe('timeout')
    expect(took).toBeGreaterThanOrEqual(WAIT - 50)
    expect(took).toBeLessThan(WAIT + 400)
  })

  test("the call's deadline on the team server ends it sooner (server time, the clock offset taken off)", async () => {
    // the server's clock runs 60 s ahead; its deadline is 20.3 s away in its time: the app stops 20 s before, ~0.3 s
    const t = setup({ clockOffset: 60_000 })
    const started = Date.now()
    const r = await t.aiCall('team', 'A', run('touch a.txt', Date.now() + 60_000 + 20_300))
    expect(outcome(r)).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(WAIT - 200)
  })

  test("a deadline already past (a clock far off) is not trusted: the app's own wait holds", async () => {
    const t = setup()
    const p = t.aiCall('team', 'A', run('touch b.txt', Date.now() - 60_000))
    await shown(t)
    await sleep(150)
    expect(t.state().ask).toBeTruthy()
    expect(outcome(await p)).toBe('timeout')
  })

  test('the call sent again after a reconnect is the same request: one question, one wait', async () => {
    const t = setup()
    const call = run('touch c.txt')
    const started = Date.now()
    const p1 = t.aiCall('team', 'A', call)
    await shown(t)
    await sleep(300)
    const p2 = t.aiCall('team', 'A', { ...call })
    expect(p2).toBe(p1)
    expect(outcome(await p2)).toBe('timeout')
    expect(Date.now() - started).toBeLessThan(WAIT + 400)
  })
})
