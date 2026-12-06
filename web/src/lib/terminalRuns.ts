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

/** The latest run this window relayed with this exact line (in this chat when it is known): its call id, else null. */
export function runCallId(command: string, chatId?: string | null): string | null {
  const line = command.trim()
  for (let i = runs.length - 1; i >= 0; i--) {
    const r = runs[i]!
    if (r.command.trim() === line && (!chatId || !r.chatId || r.chatId === chatId)) return r.callId
  }
  return null
}

/** tests */
export function clearRuns() {
  runs.length = 0
}
