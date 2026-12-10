// The AI's runs on this computer that this window handed to the desktop app (lib/browserRelay.ts), so a run's step can
// ask the app for its output (DesktopBridge.terminalChat.output; docs/decisions/20261206-terminal-pane-removed.md). The
// output never goes to the server: only the desktop app that ran it has it, while it runs. Kept in this page only, the
// last 100 runs.
const runs: { callId: string; chatId: string; command: string }[] = []

export function recordRun(call: { callId: string; chatId?: string | null; tool: string; args?: unknown }) {
  if (call.tool !== 'terminal_run') return
  const command = typeof (call.args as { command?: unknown } | undefined)?.command === 'string' ? (call.args as { command: string }).command : ''
  if (!command || runs.some((r) => r.callId === call.callId)) return
  runs.push({ callId: call.callId, chatId: call.chatId ?? '', command })
  if (runs.length > 100) runs.shift()
}

/** A line as the step shows it (server/src/chat/terminal-tools.ts stepLabel): white space in one, at most 120
 * characters */
const asShown = (line: string) => line.replace(/\s+/g, ' ').trim().slice(0, 120)

/** The latest run this window relayed with this line (in this chat when it is known): its call id, else null. The step
 * holds the line as shown (white space in one, cut at 120 characters), so the run's own line is read the same way. A
 * step that knows its call (Step.runCall) does not need this: it is only for a run still going. */
export function runCallId(command: string, chatId?: string | null): string | null {
  const line = asShown(command)
  if (!line) return null
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i]!
    if (asShown(r.command) === line && (!chatId || !r.chatId || r.chatId === chatId)) return r.callId
  }
  return null
}

/** tests */
export function clearRuns() {
  runs.length = 0
}
