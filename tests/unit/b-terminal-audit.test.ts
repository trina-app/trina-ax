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

function setup(relayAnswer: Partial<BrowserResult> = {}, o: { paneVersion?: number; shared?: boolean } = {}) {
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
  test('each result the desktop says is kept: declined, timeout, guard, refused, interrupted', async () => {
    for (const outcome of ['declined', 'timeout', 'guard', 'refused', 'interrupted', 'closed', 'cancelled'] as const) {
      const { db, exec } = setup({ ok: outcome === 'interrupted' || outcome === 'closed', terminal: { outcome } })
      await terminalTool(exec as never, outcome === 'refused' || outcome === 'interrupted' || outcome === 'closed' ? 'terminal_stop' : 'terminal_run').call({ command: 'ls', tab: 't2' }, exec.files as never)
      expect(rows(db)[0].detail.result).toBe(outcome)
    }
  })
  test('an older app that says no outcome: error', async () => {
    const { db, exec } = setup({ ok: false, error: 'boom' })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'ls' }, exec.files as never)
    expect(rows(db)[0].detail.result).toBe('error')
  })
  test('refused by a server rule: kept with the reason, nothing sent to the app', async () => {
    const { db, exec, calls } = setup({}, { shared: true })
    await terminalTool(exec as never, 'terminal_run').call({ command: 'rm -rf build' }, exec.files as never)
    expect(calls).toEqual([])
    expect(rows(db)[0].detail).toMatchObject({ tool: 'terminal_run', result: 'server_rule', reason: 'a shared chat', command: 'rm -rf build' })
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
