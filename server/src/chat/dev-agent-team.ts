// Local Claude Code's team tools (docs/decisions/20261208-local-claude-team-tools.md). The person's own `claude` gets the
// tools the server engine gets in that chat (chat/tools.ts buildToolSet, the same objects: no second copy of any tool),
// minus the ones that make no sense on that computer (LOCAL_CLAUDE_LEFT_OUT), over MCP: the desktop app forwards each
// JSON-RPC message of the CLI to POST /api/dev-agent/turns/:turnId/mcp (routes/dev-agent.ts), which runs it through the
// server engine's handler (mcp/protocol.ts makeHandler) in the socket's order (mcp/socket.ts CallQueue). So access
// checks, cards, one-Always rules, budgets and the tool_events rows are the server engine's.
import type { Database } from 'bun:sqlite'
import { FILE_TOOLS, TEAM_TOOL_PREFIX } from '@mycel/shared'
import { TerminalToolName } from '@mycel/shared/api'
import { DEV_TEAM_CONTEXT_MAX, DEV_TEAM_MCP_SERVER, DEV_TEAM_TOOL_PREFIX } from '@mycel/shared/api'
import type { FileService, ToolCtx } from '../files/service'
import type { TurnToolSet } from '../turns'
import { makeHandler, toolUseIdOf } from '../mcp/protocol'
import { CallQueue, parallelCall } from '../mcp/socket'
import { ENGINE_ONLY_TOOLS } from '../engine/claude'
import { BROWSER_TOOL_NAMES } from '../realtime/browser-tools'
import { PARENT_ONLY_TOOLS } from './subagents'
import { CAPTURE_KEY_TOOL } from './captured-keys'
import { BOX_SHELL_TOOL } from '../devenv/tool'

/**
 * The server engine's tools Local Claude Code does not get: the desktop terminal's (the CLI has its own Bash, Read and
 * Edit on that computer), the engine-only hook tools, the browser tools and capture_key (the turn has no browser of
 * ours: the CLI can drive one of its own), todo_write (the CLI's own TodoWrite is the answer's checklist) and box_shell (a
 * guard: the turn never sets up the dev environment, and the CLI runs commands on its own computer). Nothing
 * here starts another Local Claude Code turn: sub-agents are the CLI's own, and a schedule never runs this engine.
 */
export const LOCAL_CLAUDE_LEFT_OUT: ReadonlySet<string> = new Set([
  ...TerminalToolName.options, 'terminal_write', ...ENGINE_ONLY_TOOLS, ...BROWSER_TOOL_NAMES, CAPTURE_KEY_TOOL, 'todo_write', BOX_SHELL_TOOL,
])

/** The turn's tool set as Local Claude Code gets it: the same set, without LOCAL_CLAUDE_LEFT_OUT (listed nor called). */
export function localClaudeTools<T extends TurnToolSet>(set: T): T {
  const ok = (n: string) => !LOCAL_CLAUDE_LEFT_OUT.has(n)
  const out = Object.create(set) as T
  out.list = () => set.list().filter((t) => ok(t.name))
  out.has = (n) => ok(n) && set.has(n)
  return out
}

/** The CLI's name of a team tool (`mcp__mycel_team__read`) as the turn reads its own (`mcp__team__read`); any other
 * name as it is. */
export const teamToolName = (name: string) => (name.startsWith(DEV_TEAM_TOOL_PREFIX) ? TEAM_TOOL_PREFIX + name.slice(DEV_TEAM_TOOL_PREFIX.length) : name)

/** The CLI's lines with its team tool names as the turn's own (the stream parser and the steps know `mcp__team__*`):
 * only a line that names one is parsed and written again. */
export function renameTeamTools(line: string): string {
  if (!line.includes(DEV_TEAM_TOOL_PREFIX)) return line
  try {
    const ev = JSON.parse(line) as { type?: string; message?: { content?: unknown } }
    if (ev.type !== 'assistant' || !Array.isArray(ev.message?.content)) return line
    let changed = false
    for (const b of ev.message.content as { type?: unknown; name?: unknown }[]) {
      if (b && b.type === 'tool_use' && typeof b.name === 'string' && b.name.startsWith(DEV_TEAM_TOOL_PREFIX)) { b.name = teamToolName(b.name); changed = true }
    }
    return changed ? JSON.stringify(ev) : line
  } catch { return line }
}

/** The team's context for the CLI's instructions (--append-system-prompt-file): what the team tools are, then the
 * server engine's own sections (company profile, team skills, connected services), cut to DEV_TEAM_CONTEXT_MAX. */
export function teamContextText(o: { person: string; sections: (string | null | undefined)[] }): string {
  const head = [
    '# Trina team tools',
    `You run inside Trina, the team's workspace, for ${o.person.replace(/[\r\n]+/g, ' ').slice(0, 100)}. Besides your own tools on this computer you have the team's tools, named ${DEV_TEAM_TOOL_PREFIX}<name> (MCP server "${DEV_TEAM_MCP_SERVER}"): the team files and folders (paths relative to the team root, e.g. "shared/notes.md"; they are not on this computer, so use these tools for them, never Bash or Read), team skills (skill, find_skills), sharing, chat rooms and the user's connected services. They run on the team server as this user, with this user's access.`,
    'Some of them ask the user on a card in the Trina chat first (a write where more people see it, a skill change, a connected service); the call then waits for the answer. When a team tool refuses or the user says no, say so and do not get the same result another way. Below, a tool named without the prefix is that team tool.',
  ].join('\n')
  const text = [head, ...o.sections.map((s) => (s ?? '').trim()).filter(Boolean)].join('\n\n')
  return text.length > DEV_TEAM_CONTEXT_MAX ? `${text.slice(0, DEV_TEAM_CONTEXT_MAX - 40)}\n… (cut to fit)` : text
}

type Reply = Record<string, unknown> & { beforeDelivery?: () => void }

/** One running turn's team tools over MCP: the server engine's handler with the turn's set, its messages in the
 * socket's order (reads side by side, anything else alone). */
export class DevTeamMcp {
  private handle: (msg: unknown) => Promise<Reply | null>
  private queue = new CallQueue()
  constructor(private o: { files: FileService; db: Database; ctx: ToolCtx; tools: TurnToolSet; ended: () => boolean }) {
    this.handle = makeHandler(o.files, o.db, o.ctx, o.tools) as (msg: unknown) => Promise<Reply | null>
  }

  /** a tools/call (answered as an event stream), not a quick message */
  static isCall(msg: unknown): boolean { return (msg as { method?: unknown } | null)?.method === 'tools/call' }

  /** One JSON-RPC message: its answer (null: a notification, nothing to say). Only a tools/call waits in the socket's
   * order (reads side by side, anything else alone); initialize, ping, tools/list and notifications answer at once, never
   * behind a call whose card waits (the relay gives a request 100 s to its head). A tool the turn does not offer to Local
   * Claude Code, or one only the main AI has called by a sub-agent of the CLI (or by a caller not known), is refused
   * before the handler. */
  run(msg: unknown): Promise<Reply | null> {
    const m = msg as { jsonrpc?: unknown; id?: unknown; method?: unknown; params?: { name?: unknown } } | null
    const id = m && (typeof m.id === 'string' || typeof m.id === 'number') ? m.id : null
    const refuse = (text: string): Reply => ({ jsonrpc: '2.0', id, result: { content: [{ type: 'text', text }], isError: true } })
    const failed = (e: unknown): Reply | null => (id === null ? null : { jsonrpc: '2.0', id, error: { code: -32603, message: String((e as Error)?.message ?? e).slice(0, 200) } })
    // not JSON-RPC 2.0: an invalid request (a notification of it: nothing to say)
    if (!m || m.jsonrpc !== '2.0') return Promise.resolve(id === null ? null : { jsonrpc: '2.0', id, error: { code: -32600, message: 'invalid request' } })
    if (this.o.ended()) return Promise.resolve(id === null ? null : refuse('The answer has ended.'))
    if (!DevTeamMcp.isCall(msg)) return this.handle(msg).catch(failed)
    return new Promise((resolve) => {
      this.queue.push(parallelCall(msg), async () => {
        if (this.o.ended()) return resolve(refuse('The answer has ended.'))
        try {
          const name = String(m.params?.name ?? '')
          if (!Object.hasOwn(FILE_TOOLS, name) && !this.o.tools.has(name)) return resolve(refuse(`Unknown tool: ${name.slice(0, 64)}`))
          // the tools only the main AI has (chat/subagents.ts PARENT_ONLY_TOOLS): the server engine's sub-agents never
          // get them; the CLI's sub-agent asks through the same server, so its call is refused here. Fails closed: once a
          // sub-agent started, a call whose agent the stream never named counts as a sub-agent's (the main AI's own calls
          // are named by its stream line, which forCall waits for)
          if (PARENT_ONLY_TOOLS.has(name)) {
            const owner = await this.o.ctx.files.forCall(toolUseIdOf(m.params), { signal: this.o.ctx.signal })
            if (owner.agent || (!owner.known && this.o.ctx.files.subagents)) return resolve(refuse(`${name} is not available to a sub-agent; report back to the main agent instead.`))
          }
          const out = await this.handle(msg)
          if (this.o.ended()) return resolve(refuse('The answer has ended.'))
          // content checked again before it goes (a read whose source access changed meanwhile), as the socket does
          try { out?.beforeDelivery?.() } catch { return resolve(refuse('The source access changed, so this result is not shown.')) }
          resolve(out)
        } catch (e) { resolve(failed(e)) }
      })
    })
  }
}
