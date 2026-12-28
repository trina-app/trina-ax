// The audit log of the AI's desktop terminal (server/src/chat/terminal-tools.ts, docs/decisions/20261130-desktop-terminal-ai.md
// "Audit"): one audit_log row per AI terminal action, admins see it in Admin › Audit (listAudit). Who, which chat, the
// tool, the line asked for a run (the person's stored keys hidden), the tab, the result and the time. Never the output.
import { describe, expect, test } from 'bun:test'
import { BrowserResult } from '../../shared/src/api/browser'
import { listAudit } from '../../server/src/admin/audit'
import { openDb } from '../../server/src/db'
import { auditTerminal, TERMINAL_AUDIT_ACTION, terminalTool } from '../../server/src/chat/terminal-tools'

const USER = '0193c0de-0000-7000-8000-0000000000a1'
const CHAT = '0193c0de-0000-7000-8000-0000000000c1'
const TURN = '0193c0de-0000-7000-8000-0000000000e1'

function setup(relayAnswer: Partial<BrowserResult> = {}, o: { paneVersion?: number; shared?: boolean; notice?: string | null } = {}) {
  const db = openDb(':memory:')
  const calls: unknown[] = []
  const relay = {
    paneVersion: () => o.paneVersion ?? 2,
    call: async (c: unknown) => {
      calls.push(c)
      return { callId: 'x', ok: true, content: [{ type: 'text', text: 'SECRET-OUTPUT line from the tab' }], ...relayAnswer } as BrowserResult
    },
  }
  const exec = {
    rt: { db, relay },
    spec: { userId: USER, chatId: CHAT, turnId: TURN, clientKind: 'desktop', locale: 'en' },
    shared: o.shared ? { kind: 'people' } : null,
    restricted: false,
    templateRun: false,
    appWindow: 'win-1',
    fromSlack: false,
    files: {},
    livePrincipal: () => ({ id: USER }),
    abort: new AbortController(),
    redact: (s: string) => s.replace(/sk-[A-Za-z0-9]+/g, '[hidden]'),
    confirmSharedTerminal: async () => o.notice ?? null,
    patchToolStep: () => {},
  }
  return { db, exec, calls }
}
const rows = (db: ReturnType<typeof openDb>) =>
  (db.query('SELECT actor_id, action, target, detail, at FROM audit_log WHERE action = ? ORDER BY id').all(TERMINAL_AUDIT_ACTION) as { actor_id: string; action: string; target: string; detail: string; at: string }[]).map((r) => ({ ...r, detail: JSON.parse(r.detail) }))

describe('one row per AI terminal action', () => {
  test('a run: the exact line asked, the tab, the result, never the output', async () => {
    const { db, exec } = setup({ terminal: { outcome: 'ran', tab: 't4' } })
    const tool = terminalTool(exec as never, 'terminal_run')
    await tool.call({ command: 'npm run dev -- --port 5173' }, exec.files as never)
    const [r, ...more] = rows(db)
    expect(more).toEqual([])
    expect(r.actor_id).toBe(USER)
    expect(r.target).toBe(CHAT)
    expect(r.detail).toEqual({ tool: 'terminal_run', chatId: CHAT, turnId: TURN, result: 'ran', command: 'npm run dev -- --port 5173', tab: 't4' })
    expect(Date.parse(r.at)).toBeGreaterThan(Date.now() - 60_000)
    expect(JSON.stringify(r)).not.toContain('SECRET-OUTPUT')
  })
  test('a read: only that it happened and which tab', async () => {
    const { db, exec } = setup({ terminal: { outcome: 'read', tab: 't1' } })
    await terminalTool(exec as never, 'terminal_read').call({ lines: 50 }, exec.files as never)
    const [r] = rows(db)
    expect(r.detail).toEqual({ tool: 'terminal_read', chatId: CHAT, turnId: TURN, result: 'read', tab: 't1' })
    expect(JSON.stringify(r)).not.toContain('SECRET-OUTPUT')
  })
  // one test per result, each with its own database and its own 5 s limit (seven in one test, ~0.5 s of migrations
  // each on CI, came near bun's 5 s limit and once went over it)
  test.each(['declined', 'timeout', 'guard', 'refused', 'interrupted', 'closed', 'cancelled'] as const)('each result the desktop says is kept: %s', async (outcome) => {
    const { db, exec } = setup({ ok: outcome === 'interrupted' || outcome === 'closed', terminal: { outcome } })
    await terminalTool(exec as never, outcome === 'refused' || outcome === 'interrupted' || outcome === 'closed' ? 'terminal_stop' : 'terminal_run').call({ command: 'ls', tab: 't2' }, exec.files as never)
    expect(rows(db).map((r) => r.detail.result)).toEqual([outcome])
  })
  test('an older app that says no outcome: error', async () => {
    const { db, exec } = setup({ ok: false, error: 'boom' })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'ls' }, exec.files as never)
    expect(rows(db)[0].detail.result).toBe('error')
  })
  test('refused by a server rule: kept with the reason, nothing sent to the app', async () => {
    // a shared chat from an app before terminal v3
    const { db, exec, calls } = setup({}, { shared: true })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'rm -rf build' }, exec.files as never)
    expect(calls).toEqual([])
    expect(rows(db)[0].detail).toMatchObject({ tool: 'terminal_run', result: 'server_rule', reason: 'no terminal in this app', command: 'rm -rf build' })
    // a shared chat from a v3 app whose person did not go on from the notice
    const no = setup({}, { shared: true, paneVersion: 3, notice: 'Nothing was fetched from Terminal: the user did not answer.' })
    const r = await terminalTool(no.exec as never, 'terminal_run').call({ command: 'ls' }, no.exec.files as never)
    expect(no.calls).toEqual([])
    expect(r.isError).toBe(true)
    expect(rows(no.db)[0].detail).toMatchObject({ result: 'server_rule', reason: 'notice declined' })
    const old = setup({}, { paneVersion: 1 })
    await terminalTool(old.exec as never, 'terminal_read').call({}, old.exec.files as never)
    expect(rows(old.db)[0].detail).toMatchObject({ result: 'server_rule', reason: 'no terminal in this app' })
  })
  test("the person's stored keys are hidden in the line kept", () => {
    const { db, exec } = setup()
    auditTerminal(exec as never, { tool: 'terminal_run', args: { command: 'curl -H "x: sk-abc123" x' }, result: 'ran' })
    expect(rows(db)[0].detail.command).toBe('curl -H "x: [hidden]" x')
  })
  test('a sub-agent call is refused by the server and kept', async () => {
    const { db, exec, calls } = setup()
    await terminalTool(exec as never, 'terminal_read').call({}, {} as never)
    expect(calls).toEqual([])
    expect(rows(db)[0].detail).toMatchObject({ result: 'server_rule', reason: 'sub-agent' })
  })
  test('admins read it in the audit list (source admin)', async () => {
    const { db, exec } = setup({ terminal: { outcome: 'ran', tab: 't9' } })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'make test' }, exec.files as never)
    const page = listAudit(db, { source: 'admin' }, USER)
    const e = page.items.find((x) => x.action === TERMINAL_AUDIT_ACTION)!
    expect(e).toBeTruthy()
    expect(e.detail).toMatchObject({ tool: 'terminal_run', command: 'make test', result: 'ran', tab: 't9' })
  })
})

// docs/decisions/20261201-terminal-always-allow.md: the rule that let a run go without a question, whose tab a read or
// stop touched, and one row for each rule the person added or removed on their computer
describe('Always allow in the audit log', () => {
  const ruleRows = (db: ReturnType<typeof openDb>, what: string) =>
    (db.query('SELECT actor_id, action, target, detail FROM audit_log WHERE action = ? ORDER BY id').all(`${TERMINAL_AUDIT_ACTION}.${what}`) as { actor_id: string; detail: string }[]).map((r) => ({ ...r, detail: JSON.parse(r.detail) }))
  test('a run by a rule keeps the rule; a click keeps none', async () => {
    const { db, exec } = setup({ terminal: { outcome: 'ran', tab: 't2', tabBy: 'ai', rule: 'npm run *' } })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'npm run build' }, exec.files as never)
    expect(rows(db)[0]!.detail).toMatchObject({ result: 'ran', rule: 'npm run *', tabBy: 'ai', tab: 't2' })
    const clicked = setup({ terminal: { outcome: 'ran', tab: 't3' } })
    await terminalTool(clicked.exec as never, 'terminal_run').call({ command: 'npm run build' }, clicked.exec.files as never)
    expect(rows(clicked.db)[0]!.detail.rule).toBeUndefined()
  })
  test('a read of the person\'s own tab says so', async () => {
    const { db, exec } = setup({ terminal: { outcome: 'read', tab: 't1', tabBy: 'person' } })
    await terminalTool(exec as never, 'terminal_read').call({}, exec.files as never)
    expect(rows(db)[0]!.detail).toMatchObject({ result: 'read', tab: 't1', tabBy: 'person' })
  })
  test('rules added and removed: one row each, never output, keys hidden', async () => {
    const { db, exec } = setup({ terminal: { outcome: 'ran', tab: 't2', added: [{ pattern: 'ffmpeg *', folder: '~/work/Site' }], removed: [{ pattern: 'curl -H sk-abc123 *', folder: '~' }] } })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'ffmpeg -i a.mp4 b.webm' }, exec.files as never)
    const added = ruleRows(db, 'rule_added')
    expect(added).toHaveLength(1)
    expect(added[0]!.actor_id).toBe(USER)
    expect(added[0]!.detail).toMatchObject({ rule: 'ffmpeg *', folder: '~/work/Site', chatId: CHAT })
    const removed = ruleRows(db, 'rule_removed')
    expect(removed[0]!.detail.rule).toBe('curl -H [hidden] *')
    expect(JSON.stringify([...added, ...removed])).not.toContain('SECRET-OUTPUT')
  })
  test('the call says whom it is for, and whether no Always holds (the team\'s switch)', async () => {
    const { exec, calls } = setup({ terminal: { outcome: 'ran', tab: 't2' } })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'ls' }, exec.files as never)
    expect((calls[0] as { terminal?: unknown }).terminal).toEqual({ user: USER })
  })
})
