// Local Claude Code's approval card (docs/decisions/20261208-dev-mode-local-claude.md): the person's own `claude` asked
// to run a tool (Step.approval on the call's own step). While it waits: what it wants to do, readably (a command in
// mono; a file's path and a short diff or the start of the new file; any other tool's name and input), and Allow /
// Always allow / Deny (POST /api/dev-agent/turns/:turnId/asks/:askId/answer). Once answered, one small line says what
// was answered. Only the person whose turn it is answers (the server checks); the server decides what "Always allow"
// covers (an exact command line, a command's prefix, never a bare edit). It is the person's own, in all their Local
// Claude Code chats, removable in Settings › 트리나에게 허용한 것 (docs/decisions/20261123-one-always-allow.md).
import clsx from 'clsx'
import { Check, CircleDashed, X } from 'lucide-react'
import { createContext, useContext, useState } from 'react'
import type { Step } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { useLocale, useT, type MessageKey } from '../../i18n'
import { Button } from '../ui'

/** the turn the answer's steps belong to (Messages.tsx gives it): the card answers that turn's ask */
export const ApprovalTurn = createContext<string | null>(null)

type Approval = NonNullable<Step['approval']>

/** what an ask is about, for the card's words and its look */
export type ApprovalKind = 'command' | 'edit' | 'write' | 'other'
export function approvalKind(tool: string): ApprovalKind {
  if (tool === 'Bash') return 'command'
  if (tool === 'Edit' || tool === 'MultiEdit' || tool === 'NotebookEdit') return 'edit'
  if (tool === 'Write') return 'write'
  return 'other'
}

/** the call's key input from the card's one line ("Bash · bun test" → "bun test"); the line itself when it has no tool */
export function approvalTarget(a: Pick<Approval, 'tool' | 'input'>): string {
  const line = a.input ?? ''
  return line.startsWith(`${a.tool} · `) ? line.slice(a.tool.length + 3) : line === a.tool ? '' : line
}

const TITLE: Record<ApprovalKind, MessageKey> = { command: 'devAgent.ask.command', edit: 'devAgent.ask.edit', write: 'devAgent.ask.write', other: 'devAgent.ask.other' }
const STATE: Record<Exclude<Approval['state'], 'pending'>, MessageKey> = { allowed: 'devAgent.answered.allowed', denied: 'devAgent.answered.denied', expired: 'devAgent.answered.expired' }

/** answer an ask of a running turn */
export function answerApproval(turnId: string, askId: string, allow: boolean, always = false): Promise<unknown> {
  return api.call(API.devAgentAnswer, { params: { turnId, askId }, body: { allow, ...(always ? { always: true } : {}) } })
}

/** "- old" / "+ new" lines of an edit's preview, coloured; other lines as they are */
function DiffLines({ text }: { text: string }) {
  return (
    <>
      {text.split('\n').map((l, i) => (
        <span key={i} className={clsx('block', l.startsWith('+ ') ? 'bg-ok-soft text-ok' : l.startsWith('- ') ? 'bg-danger-soft text-danger' : l === '@@' ? 'text-faint' : '')}>{l || ' '}</span>
      ))}
    </>
  )
}

const PRE = 'max-h-56 overflow-auto rounded-lg border border-line bg-subtle px-2.5 py-2 font-mono text-xs leading-relaxed whitespace-pre-wrap text-ink [overflow-wrap:anywhere]'

export function DevApprovalCard({ approval }: { approval: Approval }) {
  const t = useT()
  const locale = useLocale()
  const turnId = useContext(ApprovalTurn)
  const [busy, setBusy] = useState<'allow' | 'always' | 'deny' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const kind = approvalKind(approval.tool)
  const target = approvalTarget(approval)
  if (approval.state !== 'pending') {
    const Icon = approval.state === 'allowed' ? Check : approval.state === 'denied' ? X : CircleDashed
    return (
      <p className="ml-11 flex items-center gap-1.5 pr-1 pl-0.5 text-xs text-muted" data-testid="devagent-approval-state" data-state={approval.state}>
        <Icon size={12} aria-hidden className={clsx('shrink-0', approval.state === 'allowed' ? 'text-ok' : 'text-faint')} />
        <span>{t(STATE[approval.state])}{approval.always ? ` · ${t('devAgent.answered.always')}` : ''}</span>
      </p>
    )
  }
  const answer = async (which: 'allow' | 'always' | 'deny') => {
    if (!turnId || busy) return
    setBusy(which)
    setError(null)
    try { await answerApproval(turnId, approval.askId, which !== 'deny', which === 'always') }
    catch (e) { setError(errorText(e, locale, t('error.network'))); setBusy(null) }
    // (on success the card goes when the step's new state arrives)
  }
  const titleId = `devagent-ask-${approval.askId}`
  return (
    <div role="group" aria-labelledby={titleId} className="mt-1.5 mb-2 ml-6 space-y-2.5 rounded-xl border border-line bg-surface p-3 shadow-sm max-sm:ml-0" data-testid="devagent-approval" data-kind={kind}>
      <p id={titleId} className="text-sm font-medium break-keep text-ink">{t(TITLE[kind], { tool: approval.tool })}</p>
      {kind === 'command' ? (
        <pre className={PRE} data-testid="devagent-approval-command">{approval.detail || target}</pre>
      ) : kind === 'other' ? (
        approval.detail ? <pre className={PRE} data-testid="devagent-approval-input">{approval.detail}</pre> : target ? <p className="font-mono text-xs break-all text-muted">{target}</p> : null
      ) : (
        <>
          {target && <p className="truncate font-mono text-xs text-muted" title={target} data-testid="devagent-approval-path">{target}</p>}
          {approval.detail && <pre className={PRE} data-testid="devagent-approval-preview">{kind === 'edit' ? <DiffLines text={approval.detail} /> : approval.detail}</pre>}
        </>
      )}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2 max-sm:flex-col-reverse max-sm:items-stretch">
        <Button size="sm" variant="ghost" className="max-sm:w-full" disabled={!!busy || !turnId} busy={busy === 'deny'} onClick={() => void answer('deny')} data-testid="devagent-deny">{t('devAgent.deny')}</Button>
        {/* one Always, the person's own in all their Local Claude Code chats (docs/decisions/20261123-one-always-allow.md);
            none where it cannot be kept (the team's switch off, an edit, a chained command) */}
        {!approval.noAlways && <Button size="sm" variant="secondary" className="max-sm:w-full" disabled={!!busy || !turnId} busy={busy === 'always'} onClick={() => void answer('always')} data-testid="devagent-always">{t('devAgent.always')}</Button>}
        <Button size="sm" variant="primary" className="max-sm:w-full" disabled={!!busy || !turnId} busy={busy === 'allow'} onClick={() => void answer('allow')} data-testid="devagent-allow">{t('devAgent.allow')}</Button>
      </div>
    </div>
  )
}
