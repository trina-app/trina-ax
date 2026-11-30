// The desktop terminal tools for Trina's own AI (docs/decisions/20261130-desktop-terminal-ai.md; inputs:
// shared/src/terminal-tools.ts). They ride on the browser.call channel to the desktop window that sent the turn; the
// desktop app runs them on its terminal dock's tabs of this chat, and asks the person in its own bar before every
// terminal_run. The terminal is the person's own computer, so only where nobody else reads the answer: the person's own
// private AI chat, sent from their desktop app. Never a shared or project-shared chat, a room's side chat, Slack, a
// scheduled run, a guest, a confidential, template or restricted run, nor a sub-agent.
import { TERMINAL_BRIDGE_VERSION, TERMINAL_TOOLS, terminalToolJsonSchema } from '@mycel/shared'
import type { TerminalOutcome, TerminalToolName } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { isGuestUser } from '../credentials/guest-ai'
import { confidentialChat } from '../safe-ops/confidential'
import { tr } from './i18n'
import { mainOnly } from './shared-actions'
import type { Tool } from './tools'
import type { TurnExec } from './turn'

export const TERMINAL_TOOL_NAMES: readonly TerminalToolName[] = ['terminal_read', 'terminal_run', 'terminal_stop']

const text = (t: string, isError = false) => ({ content: [{ type: 'text' as const, text: t }], ...(isError ? { isError: true } : {}) })

type Exec = Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'appWindow' | 'fromSlack'>

/** Why the terminal tools are not offered in this turn, or null: they are. */
export function terminalOff(exec: Exec): string | null {
  if (exec.shared) return 'a shared chat'
  if (exec.restricted || exec.templateRun) return 'restricted'
  if (exec.spec.clientKind !== 'desktop') return 'not from the desktop app'
  if (exec.fromSlack) return 'slack'
  const { db } = exec.rt
  if (isGuestUser(db, exec.spec.userId)) return 'a guest'
  if (confidentialChat(db, exec.spec.chatId)) return 'confidential'
  const side = (db.query('SELECT side_room_id FROM chats WHERE id = ?').get(exec.spec.chatId) as { side_room_id: string | null } | null)?.side_room_id
  if (side) return 'a room chat'
  // the window's desktop app has the terminal (not a store build, not an older app)
  if (!exec.appWindow || exec.rt.relay.paneVersion(exec.spec.userId, exec.appWindow) < TERMINAL_BRIDGE_VERSION) return 'no terminal in this app'
  return null
}

/** The audit log's row for one AI terminal action (admins see it on the activity log; Admin › Audit): who, which chat,
 * the tool, the line asked (terminal_run, the person's stored keys hidden), the tab, what happened and when. Never the
 * tab's output. `result`: the desktop's outcome, or `server_rule` when the server refused before sending. */
export const TERMINAL_AUDIT_ACTION = 'ai.terminal'
export function auditTerminal(exec: Pick<TurnExec, 'rt' | 'spec' | 'redact'>, e: { tool: TerminalToolName; args: Record<string, unknown>; result: TerminalOutcome | 'server_rule'; tab?: string; reason?: string }) {
  const command = e.tool === 'terminal_run' && typeof e.args.command === 'string' ? exec.redact(e.args.command.slice(0, 4000)) : undefined
  const asked = typeof e.args.tab === 'string' || typeof e.args.tab === 'number' ? String(e.args.tab).slice(0, 40) : undefined
  const tab = e.tab ?? asked
  try {
    audit(exec.rt.db, {
      actor: exec.spec.userId,
      action: TERMINAL_AUDIT_ACTION,
      target: exec.spec.chatId,
      detail: { tool: e.tool, chatId: exec.spec.chatId, turnId: exec.spec.turnId, result: e.result, ...(command !== undefined ? { command } : {}), ...(tab ? { tab } : {}), ...(e.reason ? { reason: e.reason } : {}) },
    })
  } catch {
    /* the audit write must not break the answer (a read-only database during a backup) */
  }
}

const LABEL = { terminal_read: 'terminalRead', terminal_run: 'terminalRun', terminal_stop: 'terminalStop' } as const

export function terminalTool(exec: TurnExec, name: TerminalToolName): Tool {
  return {
    name,
    description: TERMINAL_TOOLS[name].description,
    inputSchema: terminalToolJsonSchema(name),
    label(args, locale) {
      const verb = tr(LABEL[name], locale)
      const a = (args ?? {}) as { command?: unknown; tab?: unknown }
      const what = name === 'terminal_run' && typeof a.command === 'string' ? a.command : typeof a.tab === 'string' || typeof a.tab === 'number' ? String(a.tab) : ''
      const shown = what.replace(/\s+/g, ' ').trim().slice(0, 120)
      return shown ? `${verb} · ${exec.redact(shown)}` : verb
    },
    async call(rawArgs, files) {
      const args = (rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? rawArgs : {}) as Record<string, unknown>
      const main = mainOnly(exec, files)
      const off = terminalOff(exec) ?? (main === 'sub-agent' ? 'sub-agent' : main === 'disabled' ? 'disabled account' : null)
      if (off) {
        auditTerminal(exec, { tool: name, args, result: 'server_rule', reason: off })
        if (main === 'disabled') return { ...text('Access denied: this account is disabled.', true), summary: `${name} -> denied` }
        if (main === 'sub-agent') return { ...text('Not available to a sub-agent.', true), summary: `${name} -> refused: sub-agent` }
        return { ...text(`Not available here (${off}). The terminal tools work only in the user's own private chat in the desktop app.`, true), summary: `${name} -> refused: ${off}` }
      }
      const { rt, spec } = exec
      const r = await rt.relay.call({ userId: spec.userId, windowId: exec.appWindow!, turnId: spec.turnId, chatId: spec.chatId, tool: name, args, signal: exec.abort.signal })
      auditTerminal(exec, { tool: name, args, result: r.terminal?.outcome ?? 'error', tab: r.terminal?.tab })
      const content = r.content.filter((c) => c.type === 'text').map((c) => ({ type: 'text' as const, text: (c as { text: string }).text }))
      if (!r.ok) content.push({ type: 'text', text: `Error: ${r.error ?? 'terminal tool failed'}` })
      if (!content.length) content.push({ type: 'text', text: r.ok ? 'OK' : 'Error' })
      return { content, isError: !r.ok, summary: `${name} -> ${r.ok ? 'ok' : 'error: ' + (r.error ?? '').slice(0, 200)}` }
    },
  }
}
