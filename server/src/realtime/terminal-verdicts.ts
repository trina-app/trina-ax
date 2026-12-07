// Auto mode's verdicts, as the server gave them (docs/decisions/20261206-terminal-auto-mode.md, gate 1 of PR c). A
// terminal_run or terminal_write the review let through goes to the desktop app with `auto` on the call; the team page
// relays it, so the field alone proves nothing. The app's main process asks GET /api/terminal/verdicts/:callId through
// its own session and runs with no click only when this record names the same line.
//   - one record per call, for the person the call is for, the line (or path) it was given for, until the call's deadline;
//   - read once (take), gone when the call is over (revokeCall) or at its deadline.
import type { TerminalVerdictRecord } from '@mycel/shared/api'

interface Entry extends TerminalVerdictRecord { userId: string; expiresAt: number }

export class TerminalVerdicts {
  private byCall = new Map<string, Entry>()

  issue(callId: string, e: { userId: string; tool: TerminalVerdictRecord['tool']; line: string; chatId: string; turnId: string; sha256?: string; expiresAt: number }) {
    this.sweep()
    this.byCall.set(callId, { userId: e.userId, by: 'classifier', tool: e.tool, line: e.line.slice(0, 4000), chatId: e.chatId, turnId: e.turnId, ...(e.sha256 ? { sha256: e.sha256 } : {}), expiresAt: e.expiresAt })
  }

  /** The record of this person's call, once; null for anything else (no such call, another person's, used, expired) */
  take(callId: string, userId: string, now = Date.now()): TerminalVerdictRecord | null {
    const e = this.byCall.get(callId)
    if (!e || e.userId !== userId) return null
    this.byCall.delete(callId)
    if (e.expiresAt < now) return null
    return { by: e.by, tool: e.tool, line: e.line, chatId: e.chatId, turnId: e.turnId, ...(e.sha256 ? { sha256: e.sha256 } : {}) }
  }

  revokeCall(callId: string) { this.byCall.delete(callId) }

  private sweep(now = Date.now()) {
    if (this.byCall.size < 500) return
    for (const [k, e] of this.byCall) if (e.expiresAt < now) this.byCall.delete(k)
  }
}
