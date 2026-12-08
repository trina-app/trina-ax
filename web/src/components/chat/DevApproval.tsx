// Local Claude Code's approval card (docs/decisions/20261208-dev-mode-local-claude.md): the person's own `claude` asked
// to run a tool (Step.approval on the call's own step). While it waits: what it wants to do, readably (a command in
// mono; a file's path and a short diff or the start of the new file; any other tool's name and input), and Allow /
// Always allow / Deny (POST /api/dev-agent/turns/:turnId/asks/:askId/answer). Once answered, one small line says what
// was answered. Only the person whose turn it is answers (the server checks); the server decides what "Always allow"
// covers (an exact command line, a command's prefix, never a bare edit). It is the person's own, in all their Local
// Claude Code chats, removable in Settings › 트리나에게 허용한 것 (docs/decisions/20261123-one-always-allow.md).
import clsx from 'clsx'
import { Check, CircleDashed, MessageCircleQuestion, X } from 'lucide-react'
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

/** answer an ask of a running turn (a question card: its answers, question → answer) */
export function answerApproval(turnId: string, askId: string, allow: boolean, always = false, answers?: Record<string, string>): Promise<unknown> {
  return api.call(API.devAgentAnswer, { params: { turnId, askId }, body: { allow, ...(always ? { always: true } : {}), ...(answers ? { answers } : {}) } })
}

type Question = NonNullable<Approval['questions']>[number]
/** one question's picks and its "Other" text */
interface QPick { chosen: string[]; other: string | null }

/** The answer Claude Code reads for one question: the chosen labels joined with ", " (several choices), the "Other"
 * text in place of a label (or after them); empty when nothing is chosen. */
export function questionAnswer(q: QPick): string {
  const other = q.other?.trim()
  return [...q.chosen, ...(other ? [other] : [])].join(', ')
}

/** The CLI's AskUserQuestion as a question card (docs/decisions/20261208-engine-picker-t3-style.md): each question with
 * its short header, its options as buttons with their line, one or several choices, and "Other" with a text field. Send
 * answers every question; Skip says no (the CLI hears the person did not answer). */
export function DevQuestionCard({ approval }: { approval: Approval }) {
  const t = useT()
  const locale = useLocale()
  const turnId = useContext(ApprovalTurn)
  const questions = approval.questions ?? []
  const [picks, setPicks] = useState<QPick[]>(() => questions.map(() => ({ chosen: [], other: null })))
  const [busy, setBusy] = useState<'send' | 'skip' | null>(null)
  const [error, setError] = useState<string | null>(null)
  if (approval.state !== 'pending') {
    const answered = approval.state === 'allowed'
    return (
      <div className="ml-11 space-y-0.5 pr-1 pl-0.5 text-xs text-muted" data-testid="devagent-question-state" data-state={approval.state}>
        <p className="flex items-center gap-1.5">
          {answered ? <Check size={12} aria-hidden className="shrink-0 text-ok" /> : <CircleDashed size={12} aria-hidden className="shrink-0 text-faint" />}
          <span>{t(answered ? 'devAgent.answered.question' : approval.state === 'expired' ? 'devAgent.answered.expired' : 'devAgent.answered.skipped')}</span>
        </p>
        {answered && Object.entries(approval.answers ?? {}).map(([q, a]) => (
          <p key={q} className="break-words"><span className="text-faint">{q}</span> · <span className="text-ink">{a}</span></p>
        ))}
      </div>
    )
  }
  const set = (i: number, f: (p: QPick) => QPick) => setPicks((all) => all.map((p, j) => (j === i ? f(p) : p)))
  const choose = (i: number, q: Question, label: string) => set(i, (p) => q.multiSelect
    ? { ...p, chosen: p.chosen.includes(label) ? p.chosen.filter((x) => x !== label) : [...p.chosen, label] }
    : { chosen: [label], other: null })
  const toggleOther = (i: number, q: Question) => set(i, (p) => (p.other === null ? { chosen: q.multiSelect ? p.chosen : [], other: '' } : { ...p, other: null }))
  const ready = picks.every((p) => questionAnswer(p) !== '')
  const send = async (skip: boolean) => {
    if (!turnId || busy) return
    setBusy(skip ? 'skip' : 'send')
    setError(null)
    const answers = skip ? undefined : Object.fromEntries(questions.map((q, i) => [q.question, questionAnswer(picks[i]!)]))
    try { await answerApproval(turnId, approval.askId, !skip, false, answers) }
    catch (e) { setError(errorText(e, locale, t('error.network'))); setBusy(null) }
  }
  const titleId = `devagent-q-${approval.askId}`
  return (
    <div role="group" aria-labelledby={titleId} className="mt-1.5 mb-2 ml-6 space-y-3 rounded-xl border border-line bg-surface p-3 shadow-sm max-sm:ml-0" data-testid="devagent-question">
      <p id={titleId} className="flex items-center gap-1.5 text-xs font-medium text-muted">
        <MessageCircleQuestion size={14} aria-hidden className="shrink-0 text-accent-text" />{t('devAgent.question.title')}
      </p>
      {questions.map((q, i) => {
        const p = picks[i]!
        const name = `${titleId}-${i}`
        return (
          <fieldset key={i} className="space-y-1.5" data-testid="devagent-question-item">
            <legend className="mb-1.5 text-sm text-ink">
              {q.header && <span className="mr-1.5 inline-block rounded-md bg-accent-soft px-1.5 py-0.5 align-middle text-xs font-medium text-accent-text" data-testid="devagent-question-header">{q.header}</span>}
              <span className="align-middle font-medium break-words">{q.question}</span>
              {q.multiSelect && <span className="ml-1.5 align-middle text-xs text-faint">{t('devAgent.question.multi')}</span>}
            </legend>
            <div className="grid gap-1.5 sm:grid-cols-2">
              {q.options.map((o) => {
                const on = p.chosen.includes(o.label)
                return (
                  <button key={o.label} type="button" role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={on} name={name} onClick={() => choose(i, q, o.label)}
                    className={clsx('flex min-h-11 flex-col items-start rounded-lg border px-2.5 py-2 text-left transition', on ? 'border-accent bg-accent-soft' : 'border-line hover:bg-hover')}
                    data-testid="devagent-question-option">
                    <span className={clsx('flex w-full items-center gap-1.5 text-sm', on ? 'font-medium text-accent-text' : 'text-ink')}>
                      <span className="min-w-0 flex-1 break-words">{o.label}</span>
                      {on && <Check size={14} aria-hidden className="shrink-0" />}
                    </span>
                    {o.description && <span className="mt-0.5 text-xs break-words text-muted">{o.description}</span>}
                  </button>
                )
              })}
              <button type="button" role={q.multiSelect ? 'checkbox' : 'radio'} aria-checked={p.other !== null} onClick={() => toggleOther(i, q)}
                className={clsx('flex min-h-11 items-center rounded-lg border px-2.5 py-2 text-left text-sm transition', p.other !== null ? 'border-accent bg-accent-soft font-medium text-accent-text' : 'border-dashed border-line text-muted hover:bg-hover')}
                data-testid="devagent-question-other">
                {t('devAgent.question.other')}
              </button>
            </div>
            {p.other !== null && (
              <input autoFocus value={p.other} onChange={(e) => set(i, (x) => ({ ...x, other: e.target.value }))} maxLength={1000} placeholder={t('devAgent.question.otherPlaceholder')}
                aria-label={`${q.question} · ${t('devAgent.question.other')}`}
                className="w-full rounded-lg border border-field-border bg-surface px-2.5 py-2 text-sm text-ink outline-none focus:border-accent" data-testid="devagent-question-text" />
            )}
          </fieldset>
        )
      })}
      {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      <div className="flex flex-wrap items-center justify-end gap-2 max-sm:flex-col-reverse max-sm:items-stretch">
        <Button size="sm" variant="ghost" className="max-sm:w-full" disabled={!!busy || !turnId} busy={busy === 'skip'} onClick={() => void send(true)} data-testid="devagent-question-skip">{t('devAgent.question.skip')}</Button>
        <Button size="sm" variant="primary" className="max-sm:w-full" disabled={!!busy || !turnId || !ready} busy={busy === 'send'} onClick={() => void send(false)} data-testid="devagent-question-send">{t('devAgent.question.send')}</Button>
      </div>
    </div>
  )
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
  if (approval.questions?.length) return <DevQuestionCard approval={approval} />
  return <DevAskCard approval={approval} />
}

function DevAskCard({ approval }: { approval: Approval }) {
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
