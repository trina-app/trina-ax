// The terminal's AI calls by behaviour (desktop/src/main/terminal.ts, plan 20261201-1543-terminal-always-shared (c)):
// tabs are kept per team, person and chat; a call for another person than the one signed in is refused; another
// person signing in ends the tabs of the one before and drops their removal queue; only the pane's own answer adds a
// rule. The helper is a small script that ends at once (no real shell runs).
import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalHost } from '../../desktop/src/main/terminal'
import type { BrowserResult } from '@mycel/shared/api/browser'

const dirs: string[] = []
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'term-tabs-')))
  dirs.push(d)
  return d
}
const hosts: TerminalHost[] = []
afterAll(() => {
  for (const h of hosts) h.closeAll()
  for (const d of dirs) if (d.startsWith(realpathSync(tmpdir()))) rmSync(d, { recursive: true, force: true })
})

/** a helper that ends at once: the tab's run returns without waiting for output */
function fakeHelper(): string {
  const f = join(temp(), 'helper.sh')
  writeFileSync(f, '#!/bin/sh\nexit 0\n')
  chmodSync(f, 0o755)
  return f
}
const host = (helper: string | null = fakeHelper()) => {
  const h = new TerminalHost({ userData: temp(), helper, program: 'test', version: '0', send: () => {}, testShell: '/bin/sh' })
  hosts.push(h)
  return h
}
let seq = 0
const call = (tool: string, args: unknown, o: { chat?: string; user?: string } = {}) => ({ callId: `c${++seq}`, chatId: o.chat ?? 'chat1', tool, args, ...('user' in o ? { user: o.user } : {}) })
const text = (r: BrowserResult) => (r.content[0] as { text: string }).text
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))

describe('the person check', () => {
  test('a call for another person than the one signed in is refused (also where the app has no terminal)', async () => {
    for (const t of [host(), host(null)]) {
      const r = await t.aiCall('team', 'A', call('terminal_read', {}, { user: 'B' }))
      expect(r.ok).toBe(false)
      expect(r.terminal?.outcome).toBe('refused')
      expect(text(r)).toContain('signed in as another person')
    }
  })
  test('the same call id for another person is not answered from the first person\'s cache', async () => {
    const t = host()
    t.setContext('team', 'chat1', null)
    t.setPerson('team', 'A')
    t.newTab('person')
    const c = call('terminal_read', {}, { user: 'A' })
    const a = await t.aiCall('team', 'A', c)
    expect(text(a)).toContain('Tabs of this chat: t1')
    const b = await t.aiCall('team', 'B', { ...c, user: 'B' })
    expect(text(b)).toBe('This chat has no terminal tab.')
  })
})

describe('tabs per team, person and chat', () => {
  test("person A's tabs are not seen or used by person B; B signing in ends them", async () => {
    const t = host()
    t.setContext('team', 'chat1', null)
    t.setPerson('team', 'A')
    const id = t.newTab('person')!
    expect(t.state().tabs.map((x) => x.id)).toEqual([id])
    // another chat of A: not this chat's tab
    expect(text(await t.aiCall('team', 'A', call('terminal_read', {}, { chat: 'chat2', user: 'A' })))).toBe('This chat has no terminal tab.')
    // B's call (B is signed in now): A's tab is gone, B cannot read or stop it
    const read = await t.aiCall('team', 'B', call('terminal_read', { tab: id }, { user: 'B' }))
    expect(read.ok).toBe(false)
    expect(text(read)).toContain(`No tab ${id} in this chat`)
    const stop = await t.aiCall('team', 'B', call('terminal_stop', { tab: id }, { user: 'B' }))
    expect(stop.ok).toBe(false)
    expect(text(stop)).toContain(`No tab ${id} in this chat`)
    expect(t.state().tabs).toEqual([])
    expect(t.state().known).toEqual([])
    // A signs in again: the tab did not come back
    expect(text(await t.aiCall('team', 'A', call('terminal_read', {}, { user: 'A' })))).toBe('This chat has no terminal tab.')
  })
  test('a sign-out ends the tabs of that team only', () => {
    const t = host()
    t.setPerson('team', 'A')
    t.setPerson('other', 'A')
    t.setContext('other', 'chat1', null)
    const keep = t.newTab('person')!
    t.setContext('team', 'chat1', null)
    t.newTab('person')
    t.setPerson('team', null)
    expect(t.state().known).toEqual([keep])
  })
})

describe('rules: only the pane\'s own answer adds one', () => {
  test('Always allow on the bar, with exactly the offered rules, after the settle time', async () => {
    const t = host()
    t.setContext('team', 'chat1', null)
    t.setPerson('team', 'A')
    // a call cannot carry a rule: its extra fields do nothing
    const run = t.aiCall('team', 'A', call('terminal_run', { command: 'make build', always: ['make *'], rules: ['make *'] }, { user: 'A' }))
    await sleep(50)
    const ask = t.state().ask!
    expect(ask.offer).toEqual(['make *'])
    expect(t.rules('team', 'A')).toEqual([])
    // a press at once is not taken (a click meant for the question before)
    t.answer(ask.id, true, ask.command, ['make *'])
    expect(t.state().ask?.id).toBe(ask.id)
    await sleep(1100)
    // rules other than the ones shown: not taken
    t.answer(ask.id, true, ask.command, ['make * ', 'ls *'])
    t.answer(ask.id, true, ask.command, ['*'])
    expect(t.state().ask?.id).toBe(ask.id)
    t.answer(ask.id, true, ask.command, ['make *'])
    const r = await run
    expect(r.terminal?.outcome).toBe('ran')
    expect(r.terminal?.added?.map((x) => x.pattern)).toEqual(['make *'])
    // the result says the user approved it, and kept the rule
    expect(text(r)).toContain('The user approved it and allowed it for good (make *).')
    expect(t.rules('team', 'A').map((x) => x.pattern)).toEqual(['make *'])
    // the next run of that line is covered by the rule: no question
    const again = await t.aiCall('team', 'A', call('terminal_run', { command: 'make build' }, { user: 'A' }))
    expect(again.terminal?.outcome).toBe('ran')
    expect(again.terminal?.rule).toBe('make *')
    expect(text(again)).toContain('It ran without a question: the user allowed it for good (make *).')
    expect(text(again)).not.toContain('The user approved it')
    // the rule is A's only
    expect(t.rules('team', 'B')).toEqual([])
  })
  test('Run without Always adds no rule; a call that does not name its person gets no Always', async () => {
    const t = host()
    t.setContext('team', 'chat1', null)
    t.setPerson('team', 'A')
    const run = t.aiCall('team', 'A', call('terminal_run', { command: 'make build' }))
    await sleep(50)
    const ask = t.state().ask!
    expect(ask.offer).toEqual([])
    expect(ask.why).toBe('person')
    await sleep(1100)
    t.answer(ask.id, true, ask.command, [])
    t.answer(ask.id, true, ask.command)
    const r = await run
    expect(r.terminal?.outcome).toBe('ran')
    // Run (once): the result says the user approved it, and nothing about a rule
    expect(text(r)).toContain('The user approved it (this time only).')
    expect(text(r)).not.toContain('without a question')
    expect(t.rules('team', 'A')).toEqual([])
  })
})

describe('the removal queue', () => {
  const withRule = () => {
    const t = host(null)
    const h = t as unknown as { saved: { rules: Record<string, unknown[]> } }
    h.saved.rules = { 'team/A': [{ id: 'r1', pattern: 'make *', folder: '/Users/a/Site', at: '2026-12-01T00:00:00Z' }] }
    t.setPerson('team', 'A')
    expect(t.removeRule('team', 'A', 'r1')).toBe(true)
    return t
  }
  test('a removal goes once with that person\'s next result', async () => {
    const t = withRule()
    const r = await t.aiCall('team', 'A', call('terminal_read', {}, { user: 'A' }))
    expect(r.terminal?.removed?.map((x) => x.pattern)).toEqual(['make *'])
    const r2 = await t.aiCall('team', 'A', call('terminal_read', {}, { user: 'A' }))
    expect(r2.terminal?.removed).toBeUndefined()
  })
  test('a sign-out drops the queue', async () => {
    const t = withRule()
    t.setPerson('team', null)
    t.setPerson('team', 'A')
    const r = await t.aiCall('team', 'A', call('terminal_read', {}, { user: 'A' }))
    expect(r.terminal?.removed).toBeUndefined()
  })
  test('another person signing in drops it too', async () => {
    const t = withRule()
    t.setPerson('team', 'B')
    t.setPerson('team', 'A')
    const r = await t.aiCall('team', 'A', call('terminal_read', {}, { user: 'A' }))
    expect(r.terminal?.removed).toBeUndefined()
  })
})

/** a helper whose shell starts slowly (Windows PowerShell's first start after the app opens): it reads the typed line at
 * once but shows it back, with its output, only `ms` after it started (desktop/native/term frames: type, length, data) */
function slowHelper(ms: number): string {
  const d = temp()
  writeFileSync(join(d, 'slow.ts'), `
const start = Date.now()
let buf = Buffer.alloc(0)
let line = ''
const frame = (t: string, s: string) => { const b = Buffer.from(s); const h = Buffer.alloc(5); h[0] = t.charCodeAt(0); h.writeUInt32BE(b.length, 1); process.stdout.write(Buffer.concat([h, b])) }
process.stdin.on('data', (c: Buffer) => {
  buf = Buffer.concat([buf, c])
  while (buf.length >= 5) {
    const n = buf.readUInt32BE(1)
    if (buf.length < 5 + n) break
    const type = String.fromCharCode(buf[0]!)
    const data = buf.subarray(5, 5 + n).toString()
    buf = buf.subarray(5 + n)
    if (type === 'c') process.exit(0)
    if (type === 'd') line += data
  }
})
process.stdin.on('end', () => process.exit(0))
setTimeout(() => frame('o', 'PS> ' + line.replace(/\\r/g, '') + '\\r\\nbuilt\\r\\nPS> '), Math.max(0, ${ms} - (Date.now() - start)))
`)
  const f = join(d, 'helper.sh')
  writeFileSync(f, `#!/bin/sh\nexec "${process.execPath}" "${join(d, 'slow.ts')}"\n`)
  chmodSync(f, 0o755)
  return f
}

describe('a shell that starts slowly', () => {
  test('the run waits for the line to show and says it started, with its first output', async () => {
    const t = host(slowHelper(12_000))
    t.setContext('team', 'chat1', null)
    t.setPerson('team', 'A')
    const run = t.aiCall('team', 'A', call('terminal_run', { command: 'make build' }, { user: 'A' }))
    await sleep(50)
    const ask = t.state().ask!
    await sleep(1100)
    t.answer(ask.id, true, ask.command)
    const r = await run
    expect(r.terminal?.outcome).toBe('ran')
    expect(text(r)).toStartWith('Started in new tab')
    expect(text(r)).toContain('built')
  }, 40_000)
})
