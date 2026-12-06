// A program on the team server as a connection (docs/decisions/20261206-paste-connect.md, the plan's D9): the parts of
// its page (ConnectionPage.tsx) that are its own. Everyone who sees it reads what runs, each secret as ••••; whoever
// manages it (its owner, or an owner or admin in Admin › Connected apps for a team program) also reads whether it runs
// now, with Stop (it starts again at the AI's next call), and, while it needs a look (it stopped three times in
// 10 minutes), the end of its error output with every secret hidden. Nothing else: Check again and Delete stay in ⋯.
import { useEffect, useState } from 'react'
import { localCommandLines, type Integration, type ProgramState } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useT } from '../../i18n'
import { Button } from '../ui'
import { Detail } from './AppDetail'
import { Note } from './GoogleAppConnector'
import type { IntegrationActions } from './IntegrationRow'

/** It stopped three times in 10 minutes (server text.ts program_crashed): "Needs attention", with Restart and its log. */
export const programNeedsLook = (i: Pick<Integration, 'lastErrorReason'>) => i.lastErrorReason === 'program_crashed'

/** What it does now, read again whenever the connection changes (a Restart, a check) and on `reload` (a Stop changes
 * nothing of the connection itself: QA 2026-12-07 saw "Running" stay after Stop until a reload). null: not known (yet). */
function useProgramState(i: Integration, manage: boolean): [ProgramState | null, () => void] {
  const [s, setS] = useState<ProgramState | null>(null)
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!manage) return
    let live = true
    api.call(API.integrationProgram, { params: { id: i.id } }).then((x) => { if (live) setS(x) }, () => { if (live) setS(null) })
    return () => { live = false }
  }, [i.id, i.updatedAt, i.status, i.lastErrorReason, manage, tick])
  return [s, () => setTick((n) => n + 1)]
}

/** Under the header, while it does not work: why, in one line (the line under its name already says where it runs),
 * and for whoever manages it Restart by the words and, while it needs a look, its error log. */
export function ProgramStatus({ i, manage, actions, trouble }: { i: Integration; manage: boolean; actions: IntegrationActions; trouble: string | null }) {
  const t = useT()
  const [s] = useProgramState(i, manage && programNeedsLook(i))
  const busy = actions.checking === i.id
  return (
    <>
      {trouble && (manage ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          <Note tone="warn" testId="integration-error">{trouble}</Note>
          <Button size="sm" busy={busy} onClick={() => void actions.program(i, 'restart')} data-testid="program-restart">{t('programs.restart')}</Button>
        </div>
      ) : <Note tone="warn" testId="integration-error">{trouble}</Note>)}
      {manage && programNeedsLook(i) && s?.log && (
        <details className="max-w-3xl text-sm" data-testid="program-log">
          <summary className="touch-hit cursor-pointer font-medium text-accent-text max-md:min-h-11">{t('programs.log')}</summary>
          <pre className="scroll-thin mt-2 max-h-60 overflow-auto rounded-lg border border-line bg-subtle px-3 py-2 font-mono text-xs whitespace-pre-wrap text-ink [overflow-wrap:anywhere]">{s.log}</pre>
        </details>
      )}
    </>
  )
}

/** In its details: what runs (each secret as ••••) and the settings it reads (each by its name, its value as ••••), and
 * for whoever manages it whether it runs now, with Stop while it does. */
export function ProgramDetails({ i, manage, actions }: { i: Integration; manage: boolean; actions: IntegrationActions }) {
  const t = useT()
  const [s, reload] = useProgramState(i, manage)
  const busy = actions.checking === i.id
  const env = i.local?.adapter === 'mcp' ? i.local.env : []
  return (
    <>
      {i.local && (
        <Detail label={t('localApps.runs')} testId="program-command">
          <span className="font-mono text-xs [overflow-wrap:anywhere]">{localCommandLines(i.local).map((l) => <span key={l} className="block">{l}</span>)}</span>
        </Detail>
      )}
      {env.length > 0 && (
        <Detail label={t('programs.values')} testId="program-values">
          <span className="font-mono text-xs [overflow-wrap:anywhere]">{env.map((n) => <span key={n} className="block" data-name={n}>{`${n}=••••`}</span>)}</span>
        </Detail>
      )}
      {manage && s && !programNeedsLook(i) && (
        <Detail label={t('programs.state')} testId="program-state">
          <span className="flex flex-wrap items-center gap-2">
            <span data-state={s.running ? 'running' : 'stopped'}>{t(s.running ? 'localApps.running' : 'localApps.stopped')}</span>
            {/* stopped: nothing to press, it starts again at the AI's next call */}
            {s.running && <Button size="sm" busy={busy} onClick={() => void actions.program(i, 'stop').then(reload)} data-testid="program-stop">{t('localApps.stop')}</Button>}
          </span>
        </Detail>
      )}
    </>
  )
}
