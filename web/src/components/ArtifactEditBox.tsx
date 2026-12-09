// The artifact viewer's 수정 요청 box (docs/design/artifacts.md §7, §10.5; decision
// docs/decisions/20261209-artifacts-ai-edit.md): someone who can edit types a change, and the AI saves it as a new version
// (POST /api/artifact-docs/:id/edits). Under the box: the running request ("만드는 중… (v6)", or whose request runs),
// the waiting ones ("… 다음 차례로 넣었어요"), and the caller's own last outcomes with the AI's short reply. Shown in the
// viewer's side column on a computer and in a bottom sheet on a phone (pages/ArtifactView.tsx). Viewers never get it.
import clsx from 'clsx'
import { Check, Clock, Sparkles, TriangleAlert } from 'lucide-react'
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ARTIFACT_EDIT_REQUEST_MAX, type ArtifactDocEdit } from '@mycel/shared/api'
import { useT } from '../i18n'
import { Button, WaitLine } from './ui'
import { composing } from './composer/keys'

/** the outcome line of a failed request, by its reason */
const FAILED_KEY = { timeout: 'artifactDoc.edit.failedTimeout', no_change: 'artifactDoc.edit.failedNoChange', no_ai: 'artifactDoc.edit.noAi', gone: 'artifactDoc.edit.failedGone' } as const

export function ArtifactEditBox({ edits, latest, sending, onSend, autoFocus, titled = true }: { edits: ArtifactDocEdit[]; latest: number; sending: boolean; onSend: (text: string) => Promise<boolean>; autoFocus?: boolean; /** false: a sheet whose own heading names it already */ titled?: boolean }) {
  const t = useT()
  const [text, setText] = useState('')
  const hintId = useId()
  const running = edits.find((e) => e.status === 'running') ?? null
  const waiting = edits.filter((e) => e.status === 'queued')
  const ended = edits.filter((e) => e.status === 'done' || e.status === 'failed')
  const mineActive = edits.some((e) => e.mine && (e.status === 'running' || e.status === 'queued'))
  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    const words = text.trim()
    if (!words || sending) return
    if (await onSend(words)) setText('')
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    // ⌘/Ctrl + Enter sends; Enter alone is a new line (requests are often two lines)
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !composing(e)) { e.preventDefault(); void submit() }
  }
  const who = (e: ArtifactDocEdit) => e.askedBy?.name ?? t('artifactDoc.someone')
  return (
    <section className="flex flex-col gap-2" aria-label={t('artifactDoc.edit.title')} data-testid="artifact-edit">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2">
        {titled && (
          <h2 className="flex items-center gap-1.5 text-list-head font-list-head text-list-head-ink">
            <Sparkles size={14} className="text-accent-text" aria-hidden />
            {t('artifactDoc.edit.title')}
          </h2>
        )}
        <div className="rounded-xl border border-field-border bg-surface transition focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
          <textarea
            value={text}
            onChange={(e) => setText(e.target.value)}
            onKeyDown={onKey}
            rows={3}
            maxLength={ARTIFACT_EDIT_REQUEST_MAX}
            placeholder={t('artifactDoc.edit.placeholder')}
            aria-label={t('artifactDoc.edit.title')}
            aria-describedby={hintId}
            autoFocus={autoFocus}
            className="block max-h-40 min-h-18 w-full resize-none bg-transparent px-3 pt-2.5 text-sm text-ink outline-none placeholder:text-faint"
            data-testid="artifact-edit-input"
          />
          <div className="flex items-center justify-between gap-2 px-2 pb-2">
            <span className="pl-1 text-xs tabular-nums text-faint" aria-hidden>{text.length > ARTIFACT_EDIT_REQUEST_MAX - 100 ? `${text.length}/${ARTIFACT_EDIT_REQUEST_MAX}` : ''}</span>
            <Button type="submit" size="sm" variant="primary" busy={sending} disabled={!text.trim()} data-testid="artifact-edit-send">{t('artifactDoc.edit.send')}</Button>
          </div>
        </div>
        <p id={hintId} className="text-xs text-muted">{t('artifactDoc.edit.hint')}</p>
      </form>
      {(running || waiting.length > 0) && (
        <ol className="flex flex-col gap-1.5" aria-live="polite" data-testid="artifact-edit-queue">
          {running && (
            <li className={clsx('rounded-lg px-3 py-2 text-sm', running.mine ? 'bg-accent-soft text-ink' : 'bg-subtle text-ink')} data-testid="artifact-edit-running" data-mine={running.mine || undefined}>
              <WaitLine text={running.mine ? t('artifactDoc.edit.running', { v: latest + 1 }) : t('artifactDoc.edit.runningOther', { who: who(running) })} hint={running.mine && running.request ? `“${running.request}”` : undefined} />
            </li>
          )}
          {waiting.map((e) => (
            <li key={e.id} className="flex items-start gap-2 rounded-lg bg-subtle px-3 py-2 text-sm text-ink" data-testid="artifact-edit-queued" data-mine={e.mine || undefined}>
              <Clock size={15} className="mt-0.5 shrink-0 text-faint" aria-hidden />
              <span className="min-w-0">
                <span className="block break-words">
                  {e.mine
                    ? (running ? t('artifactDoc.edit.queuedMine', { who: who(running), n: e.position ?? 1 }) : t('artifactDoc.edit.queuedSoon'))
                    : t('artifactDoc.edit.queuedOther', { who: who(e), n: e.position ?? 1 })}
                </span>
                {e.mine && e.request && <span className="block text-xs break-words text-faint">“{e.request}”</span>}
              </span>
            </li>
          ))}
        </ol>
      )}
      {!mineActive && ended.length > 0 && (
        <ul className="flex flex-col gap-1.5" data-testid="artifact-edit-ended">
          {ended.slice(0, 1).map((e) => (
            <li key={e.id} className="flex items-start gap-2 rounded-lg border border-line-soft px-3 py-2 text-sm" data-testid="artifact-edit-outcome" data-status={e.status}>
              {e.status === 'done'
                ? <Check size={15} className="mt-0.5 shrink-0 text-ok" aria-hidden />
                : <TriangleAlert size={15} className="mt-0.5 shrink-0 text-warn" aria-hidden />}
              <span className="min-w-0">
                <span className="block break-words text-ink">
                  {e.status === 'done' ? t('artifactDoc.edit.done', { v: e.version ?? latest }) : t(FAILED_KEY[e.error as keyof typeof FAILED_KEY] ?? 'artifactDoc.edit.failed')}
                </span>
                {e.reply && <span className="mt-0.5 block text-xs break-words text-muted" data-testid="artifact-edit-reply">{e.reply}</span>}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
