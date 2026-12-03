// Where the desktop terminal tools are off (server/src/chat/terminal-tools.ts terminalOff, plan
// docs/AGENTS/plan/20261201-1543-terminal-always-shared.md (g) "Still off"): a guest's own turn, a confidential chat, a
// restricted or template run, Slack, a scheduled or resumed turn, a window without the terminal; a sub-agent never
// gets them (subagents.ts) and its call is refused. A shared chat needs the app of pane version 3. Every engine gets
// the same tool set from the server, so this holds for the Claude Code, Codex and API engines alike ((j)).
import { afterAll, describe, expect, test } from 'bun:test'
import { TERMINAL_BRIDGE_VERSION, TERMINAL_BRIDGE_VERSION_SHARED } from '@mycel/shared'
import { TerminalToolName } from '@mycel/shared/api'
import { makeEnv } from '../lib/env'
import { terminalOff, terminalTool, TERMINAL_TOOL_NAMES } from '../../server/src/chat/terminal-tools'
import { buildAgentDefinitions, PARENT_ONLY_TOOLS } from '../../server/src/chat/subagents'
import { TEAM_TOOL_PREFIX } from '@mycel/shared'

const env = makeEnv('b-terminal-off')
afterAll(() => env.db.close())
const db = env.db
db.query("INSERT INTO chats (id, user_id, engine_session_id) VALUES ('c-plain', 'alice', 's1'), ('c-secret', 'alice', 's2')").run()
db.query("INSERT INTO safe_ops_chats (chat_id, material) VALUES ('c-secret', 1)").run()
db.query("UPDATE users SET guest = 1 WHERE id = 'erin'").run()

/** a turn as terminalOff reads it: from alice's desktop window of pane version `pane` */
const exec = (o: { user?: string; chat?: string; pane?: number; shared?: boolean; restricted?: boolean; templateRun?: boolean; fromSlack?: boolean; clientKind?: string; recovered?: boolean; window?: string | null } = {}) => ({
  rt: { db, relay: { paneVersion: () => o.pane ?? TERMINAL_BRIDGE_VERSION_SHARED } },
  spec: { userId: o.user ?? 'alice', chatId: o.chat ?? 'c-plain', clientKind: o.clientKind ?? 'desktop', ...(o.recovered ? { recovered: true } : {}) },
  shared: o.shared ?? false,
  restricted: o.restricted ?? false,
  templateRun: o.templateRun ?? false,
  fromSlack: o.fromSlack ?? false,
  appWindow: o.window === undefined ? 'win-1' : o.window,
}) as unknown as Parameters<typeof terminalOff>[0]
const offFor = (e: Parameters<typeof terminalOff>[0]) => TERMINAL_TOOL_NAMES.map((n) => terminalOff(e, n))

describe('terminalOff: where the tools are not offered', () => {
  test('on: the person\'s own turn from their desktop app, private and shared chats', () => {
    expect(offFor(exec())).toEqual([null, null, null, null])
    expect(offFor(exec({ shared: true }))).toEqual([null, null, null, null])
  })
  test("a guest's own turn: off", () => {
    expect(offFor(exec({ user: 'erin' }))).toEqual(TERMINAL_TOOL_NAMES.map(() => 'a guest'))
    expect(offFor(exec({ user: 'erin', shared: true }))).toEqual(TERMINAL_TOOL_NAMES.map(() => 'a guest'))
  })
  test('a confidential chat: off', () => {
    expect(offFor(exec({ chat: 'c-secret' }))).toEqual(TERMINAL_TOOL_NAMES.map(() => 'confidential'))
  })
  test('restricted and template runs, Slack, a scheduled or web turn, a turn resumed after a restart: off', () => {
    expect(terminalOff(exec({ restricted: true }), 'terminal_run')).toBe('restricted')
    expect(terminalOff(exec({ templateRun: true }), 'terminal_run')).toBe('restricted')
    expect(terminalOff(exec({ fromSlack: true }), 'terminal_run')).toBe('slack')
    expect(terminalOff(exec({ clientKind: 'schedule' }), 'terminal_run')).toBe('not from the desktop app')
    expect(terminalOff(exec({ clientKind: 'web' }), 'terminal_run')).toBe('not from the desktop app')
    expect(terminalOff(exec({ recovered: true }), 'terminal_run')).toBe('resumed after a restart')
  })
  test('the window: none, an older app, a shared chat or terminal_files on an app before pane version 3', () => {
    expect(terminalOff(exec({ window: null }), 'terminal_run')).toBe('no terminal in this app')
    expect(terminalOff(exec({ pane: TERMINAL_BRIDGE_VERSION - 1 }), 'terminal_run')).toBe('no terminal in this app')
    expect(terminalOff(exec({ pane: TERMINAL_BRIDGE_VERSION }), 'terminal_run')).toBeNull()
    expect(terminalOff(exec({ pane: TERMINAL_BRIDGE_VERSION }), 'terminal_files')).toBe('no terminal in this app')
    expect(terminalOff(exec({ pane: TERMINAL_BRIDGE_VERSION, shared: true }), 'terminal_run')).toBe('no terminal in this app')
  })
})

describe('sub-agents never get the terminal tools', () => {
  test('the sub-agents\' definitions leave them out and deny them by name', () => {
    for (const n of TerminalToolName.options) expect(PARENT_ONLY_TOOLS.has(n)).toBe(true)
    const defs = buildAgentDefinitions({ tools: ['read_file', ...TERMINAL_TOOL_NAMES], webSearch: false })
    for (const d of Object.values(defs)) {
      for (const n of TERMINAL_TOOL_NAMES) {
        expect(d.tools).not.toContain(n)
        expect(d.disallowedTools).toContain(TEAM_TOOL_PREFIX + n)
      }
    }
  })
  test("a call that comes with a sub-agent's turn state is refused before anything goes to the computer", async () => {
    const audited: unknown[] = []
    const mainFiles = {}
    const e = {
      ...(exec() as object),
      rt: { db: { query: () => ({ run: (...a: unknown[]) => audited.push(a), get: () => null, all: () => [] }), exec: () => {} }, relay: { paneVersion: () => TERMINAL_BRIDGE_VERSION_SHARED }, store: {} },
      spec: { userId: 'alice', chatId: 'c-plain', clientKind: 'desktop', turnId: 't1' },
      files: mainFiles,
      livePrincipal: () => ({}),
      redact: (s: string) => s,
      browserCall: () => { throw new Error('must not reach the computer') },
    } as unknown as Parameters<typeof terminalTool>[0]
    for (const n of TERMINAL_TOOL_NAMES) {
      const r = await terminalTool(e, n).call({ command: 'ls', tab: 't1', in: [], out: [] }, { another: 'turn state' } as never)
      expect(JSON.stringify(r)).toContain('Not available to a sub-agent.')
    }
  })
})
