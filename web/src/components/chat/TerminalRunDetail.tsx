// The opened part of a run's step (terminal_run; docs/decisions/20261206-terminal-pane-removed.md): the exact command,
// and in the desktop app that ran it its output (DesktopBridge.terminalChat.output: plain text, secrets masked, our own
// setup lines left out; never stored on the server), live while it runs. While the run waits for the person's OK, the
// question is on the app's own card just above the box: the step says so. On the web and the phone the output is not
// here: one quiet line says where it ran.
import { useEffect, useState } from 'react'
import { desktop } from '../../lib/desktop'
import { runCallId } from '../../lib/terminalRuns'
import { useT } from '../../i18n'

type Output = { text: string; running: boolean; waiting: boolean }

export function TerminalRunDetail({ command, running, ranBy, runCall }: { command: string; running: boolean; ranBy?: string | null; runCall?: string }) {
  const t = useT()
  const chat = desktop()?.terminalChat
  // the step's own call id once the run is over (Step.runCall); while it runs, the run this window relayed with its line
  const callId = chat ? runCall ?? runCallId(command) : null
  const [out, setOut] = useState<Output | null>(null)
  const [asked, setAsked] = useState(false)
  useEffect(() => {
    if (!chat || !callId) return
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const look = () => {
      void chat.output(callId).then((o) => {
        if (!live) return
        setOut(o)
        setAsked(true)
        // live while it runs (or waits for the OK), every 2 seconds
        if (running || o?.running) timer = setTimeout(look, 2000)
      }, () => live && setAsked(true))
    }
    look()
    return () => { live = false; clearTimeout(timer) }
  }, [chat, callId, running])
  const lines = out?.text ? out.text.split('\n') : []
  const shown = lines.length > 200 ? lines.slice(-200) : lines
  return (
    <div className="space-y-1.5" data-testid="step-terminal">
      <pre className="overflow-x-auto rounded-md bg-subtle px-2.5 py-1.5 font-mono text-xs whitespace-pre-wrap break-all text-ink" data-testid="step-terminal-command">{command}</pre>
      {chat && callId && running && asked && !out && (
        <p className="text-xs text-muted" role="status" aria-live="polite" data-testid="step-terminal-waiting">{t('steps.terminalWaiting')}</p>
      )}
      {out?.waiting && <p className="text-xs text-warn" role="status" aria-live="polite" data-testid="step-terminal-input">{t('steps.terminalInput')}</p>}
      {shown.length > 0 && (
        <pre className="max-h-72 overflow-auto rounded-md border border-line px-2.5 py-1.5 font-mono text-xs whitespace-pre-wrap break-all text-muted" data-testid="step-terminal-output">
          {lines.length > 200 ? `… ${t('steps.terminalCut', { n: lines.length - 200 })}\n` : ''}{shown.join('\n')}
        </pre>
      )}
      {!chat && <p className="text-xs text-faint" data-testid="step-terminal-elsewhere">{ranBy ? t('steps.terminalElsewhereBy', { name: ranBy }) : t('steps.terminalElsewhere')}</p>}
    </div>
  )
}
