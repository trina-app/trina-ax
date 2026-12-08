// Local Claude Code's "Changes" card (docs/decisions/20261208-local-claude-checkpoints.md): what a turn changed in the
// chat's linked folder (Step.changes: paths and line counts, never content), at the end of the answer, with View diff
// (read from the desktop app that ran it: DesktopBridge.checkpoints.diff) and Undo (the app puts the folder back to before
// the turn, which undoes every later turn too; then POST .../changes-undone marks the answers and cuts the CLI back).
// A browser, or an app without the bridge, shows the list only.
import clsx from 'clsx'
import { ChevronRight, FileDiff, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import type { DevChangeFile, DevCheckpointError, DevDiffFile, Step } from '@mycel/shared/api'
import { api, API, errorText } from '../../lib/api'
import { desktop } from '../../lib/desktop'
import { toast } from '../../store/ui'
import { useLocale, useT, type MessageKey } from '../../i18n'
import { Badge, Button, confirmDialog, Modal, Spinner } from '../ui'

type Changes = NonNullable<Step['changes']>

/** the answer's Changes step (its id is "changes"), or null */
export const changesStepOf = (steps: readonly Step[] | undefined): Step | null => steps?.find((s) => s.id === 'changes' && !!s.changes) ?? null
/** the answer's steps without the Changes step (the card shows it; the step list does not) */
export const withoutChanges = (steps: Step[]): Step[] => (steps.some((s) => s.id === 'changes' && s.changes) ? steps.filter((s) => !(s.id === 'changes' && s.changes)) : steps)

const LIST_FIRST = 6
const LINES_PAGE = 400
const STATUS: Record<DevChangeFile['status'], MessageKey> = { M: 'devChanges.status.M', A: 'devChanges.status.A', D: 'devChanges.status.D', R: 'devChanges.status.R' }
const STATUS_CLS: Record<DevChangeFile['status'], string> = { M: 'text-warn', A: 'text-ok', D: 'text-danger', R: 'text-accent' }
const ERROR: Record<DevCheckpointError, MessageKey> = { no_folder: 'devChanges.error.no_folder', gone: 'devChanges.error.gone', busy: 'devChanges.error.busy', failed: 'devChanges.error.failed' }

function Counts({ add, del, className }: { add: number; del: number; className?: string }) {
  return (
    <span className={clsx('shrink-0 font-mono text-xs tabular-nums', className)}>
      <span className="text-ok">+{add}</span> <span className="text-danger">−{del}</span>
    </span>
  )
}

function FileLine({ f }: { f: DevChangeFile }) {
  const t = useT()
  return (
    <li className="flex min-w-0 items-center gap-2 py-0.5 text-xs" data-testid="dev-changes-file">
      <span className={clsx('w-3 shrink-0 text-center font-mono font-semibold', STATUS_CLS[f.status])} title={t(STATUS[f.status])} aria-label={t(STATUS[f.status])}>{f.status}</span>
      <span className="min-w-0 flex-1 truncate font-mono text-ink" title={f.from ? `${f.from} → ${f.path}` : f.path}>{f.path}</span>
      {f.binary ? <span className="shrink-0 text-faint">{t('devChanges.binary')}</span> : <Counts add={f.add} del={f.del} />}
    </li>
  )
}

export function DevChangesCard({ chatId, messageId, steps, own }: { chatId: string; messageId: string; steps: Step[]; own: boolean }) {
  const t = useT()
  const locale = useLocale()
  const step = changesStepOf(steps)
  const [all, setAll] = useState(false)
  const [diffOpen, setDiffOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  /** Undo stopped: files changed outside the answers (Undo anyway offered), or a folder in the way (nothing offered) */
  const [held, setHeld] = useState<{ code: 'changed' | 'blocked' | 'partial'; files: string[]; removes?: string[] } | null>(null)
  /** what Undo did not reach: files left out for their size, submodules the answer moved or edited inside */
  const [notUndone, setNotUndone] = useState<{ tooLarge: string[]; submodules: string[] } | null>(null)
  if (!step?.changes) return null
  const c: Changes = step.changes
  const bridge = desktop()?.checkpoints
  if (c.skipped) {
    return <p className="mt-3 flex items-center gap-1.5 text-xs text-muted" data-testid="dev-changes-skipped" data-reason={c.skipped}><FileDiff size={13} aria-hidden className="shrink-0 text-faint" />{t(`devChanges.skip.${c.skipped}` as MessageKey)}</p>
  }
  const undone = !!step.undone
  const canAct = own && !!bridge && c.before !== null && c.after !== null
  const shown = all ? c.files : c.files.slice(0, LIST_FIRST)

  /** Undo; `force`: the person pressed "Undo anyway" under the conflict list (the desktop app asks once more on its own
   * dialog before it overwrites anything, main.ts confirmForce) */
  const undo = async (force = false) => {
    if (!bridge || c.before === null || busy) return
    if (!force && !(await confirmDialog({ title: t('devChanges.undoTitle'), body: t('devChanges.undoBody'), confirm: t('devChanges.undoConfirm'), danger: true }))) return
    setBusy(true)
    setError(null)
    try {
      const r = await bridge.undo({ chatId, before: c.before, ...(force ? { force: true } : {}) })
      if (!r.ok) {
        if (r.code === 'changed') setHeld({ code: r.code, files: r.files, ...(r.removes ? { removes: r.removes } : {}) })
        else if (r.code === 'blocked' || r.code === 'partial') setHeld({ code: r.code, files: r.files })
        else if (r.code !== 'cancelled') setError(t(ERROR[r.code]))
        setBusy(false)
        return
      }
      setHeld(null)
      setNotUndone(r.tooLarge?.length || r.submodules?.length ? { tooLarge: r.tooLarge ?? [], submodules: r.submodules ?? [] } : null)
      await api.call(API.devChangesUndone, { params: { id: chatId, messageId } })
      toast({ level: 'success', text: t('devChanges.undoneToast') })
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    }
    setBusy(false)
  }

  return (
    <section className={clsx('mt-3 rounded-xl border border-line bg-surface', undone && 'opacity-80')} aria-labelledby={`dev-changes-${messageId}`} data-testid="dev-changes" data-undone={undone ? 'true' : undefined}>
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 pt-2.5 pb-1.5">
        <FileDiff size={15} aria-hidden className="shrink-0 text-muted" />
        <h3 id={`dev-changes-${messageId}`} className="min-w-0 text-sm font-medium text-ink">
          {t('devChanges.title')} · {c.count === 1 ? t('devChanges.oneFile') : t('devChanges.files', { count: c.count })}
        </h3>
        <Counts add={c.add} del={c.del} />
        {undone && <Badge tone="neutral" className="ml-auto" ><span data-testid="dev-changes-undone">{t('devChanges.undone')}</span></Badge>}
      </div>
      {c.count === 0 ? (
        <p className="px-3 pb-2.5 text-xs text-muted">{t('devChanges.none')}</p>
      ) : (
        <ul className={clsx('px-3 pb-1.5', undone && 'line-through decoration-faint')}>{shown.map((f) => <FileLine key={`${f.status}:${f.path}`} f={f} />)}</ul>
      )}
      {(c.files.length > LIST_FIRST && !all) && <button type="button" className="touch-hit mx-3 mb-1.5 text-xs text-accent hover:underline" onClick={() => setAll(true)} data-testid="dev-changes-all">{t('devChanges.showAll', { count: c.files.length })}</button>}
      {c.count > c.files.length && all && <p className="px-3 pb-1.5 text-xs text-faint">{t('devChanges.more', { count: c.count - c.files.length })}</p>}
      {error && <p role="alert" className="px-3 pb-2 text-xs text-danger">{error}</p>}
      {notUndone && (
        <div role="status" className="mx-3 mb-2 space-y-1 rounded-lg border-l-2 border-warn bg-subtle px-2.5 py-2 text-xs text-ink" data-testid="dev-changes-not-undone">
          {notUndone.tooLarge.length > 0 && (
            <div data-testid="dev-changes-too-large">
              <p>{t('devChanges.tooLarge')}</p>
              <ul className="max-h-24 overflow-auto font-mono">{notUndone.tooLarge.map((f) => <li key={f} className="truncate" title={f}>{f}</li>)}</ul>
            </div>
          )}
          {notUndone.submodules.length > 0 && (
            <div data-testid="dev-changes-submodules">
              <p>{t('devChanges.submodules')}</p>
              <ul className="max-h-24 overflow-auto font-mono">{notUndone.submodules.map((f) => <li key={f} className="truncate" title={f}>{f}</li>)}</ul>
            </div>
          )}
        </div>
      )}
      {held && (held.code === 'partial' || !undone) && (
        <div role="alert" className="mx-3 mb-2 space-y-1.5 rounded-lg border-l-2 border-danger bg-danger-soft px-2.5 py-2 text-xs text-ink" data-testid="dev-changes-held" data-code={held.code}>
          <p className="font-medium">{t(held.code === 'changed' ? 'devChanges.changedTitle' : held.code === 'partial' ? 'devChanges.partialTitle' : 'devChanges.blockedTitle')}</p>
          <p className="text-muted">{t(held.code === 'changed' ? 'devChanges.changedBody' : held.code === 'partial' ? 'devChanges.partialBody' : 'devChanges.blockedBody')}</p>
          <ul className="max-h-32 overflow-auto font-mono" data-testid="dev-changes-changed">{held.files.map((f) => <li key={f} className="truncate" title={f}>{f}{held.removes?.includes(f) ? <span className="text-danger"> · {t('devChanges.willDelete')}</span> : null}</li>)}</ul>
          {held.code === 'changed' && <div className="flex justify-end"><Button size="sm" variant="danger" busy={busy} disabled={busy} onClick={() => void undo(true)} data-testid="dev-changes-anyway">{t('devChanges.undoAnyway')}</Button></div>}
        </div>
      )}
      {c.count > 0 && (canAct ? (
        <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line px-3 py-2 max-sm:flex-col-reverse max-sm:items-stretch">
          {!undone && <Button size="sm" variant="ghost" className="max-sm:w-full" busy={busy} disabled={busy} onClick={() => void undo(false)} data-testid="dev-changes-undo"><RotateCcw size={13} aria-hidden />{t('devChanges.undo')}</Button>}
          <Button size="sm" variant="secondary" className="max-sm:w-full" onClick={() => setDiffOpen(true)} data-testid="dev-changes-view"><FileDiff size={13} aria-hidden />{t('devChanges.viewDiff')}</Button>
        </div>
      ) : own && !bridge ? (
        <p className="border-t border-line px-3 py-2 text-xs text-faint">{t('devChanges.desktopOnly')}</p>
      ) : null)}
      {diffOpen && c.before !== null && c.after !== null && <DiffModal chatId={chatId} before={c.before} after={c.after} onClose={() => setDiffOpen(false)} />}
    </section>
  )
}

// ---------------- the diff ----------------
let hljsReady: Promise<typeof import('highlight.js').default> | null = null
const loadHljs = () => (hljsReady ??= import('highlight.js/lib/common').then((m) => m.default))

/** a line of a unified diff, its code highlighted on its own (the colours of the code blocks) */
function DiffLine({ line, lang }: { line: string; lang: { highlight(code: string): string } | null }) {
  const sign = line[0]
  const kind = line.startsWith('@@') ? 'hunk' : sign === '+' ? 'add' : sign === '-' ? 'del' : 'ctx'
  const code = kind === 'hunk' || (kind === 'ctx' && line.startsWith('\\')) ? line : line.slice(1)
  const html = lang && kind !== 'hunk' && code.length < 2000 ? lang.highlight(code) : null
  return (
    <div className={clsx('flex min-w-max', kind === 'add' && 'bg-[rgba(87,171,90,0.18)]', kind === 'del' && 'bg-[rgba(229,83,75,0.18)]', kind === 'hunk' && 'bg-white/5 text-[#8caaee]')} data-kind={kind}>
      <span className={clsx('w-5 shrink-0 text-center select-none', kind === 'add' ? 'text-[#a6d189]' : kind === 'del' ? 'text-[#e78284]' : 'text-[#8b8579]')} aria-hidden>{kind === 'hunk' ? '' : kind === 'ctx' ? ' ' : sign}</span>
      {html ? <code className="hljs pr-3 whitespace-pre" dangerouslySetInnerHTML={{ __html: html }} /> : <code className="pr-3 whitespace-pre">{code || ' '}</code>}
    </div>
  )
}

function DiffFileView({ f, hl }: { f: DevDiffFile; hl: typeof import('highlight.js').default | null }) {
  const t = useT()
  const [open, setOpen] = useState(true)
  const [limit, setLimit] = useState(LINES_PAGE)
  const lines = useMemo(() => f.patch.replace(/\n$/, '').split('\n'), [f.patch])
  const lang = useMemo(() => {
    const ext = /\.([A-Za-z0-9]+)$/.exec(f.path)?.[1]?.toLowerCase()
    if (!hl || !ext || !hl.getLanguage(ext)) return null
    return { highlight: (code: string) => { try { return hl.highlight(code, { language: ext, ignoreIllegals: true }).value } catch { return '' } } }
  }, [hl, f.path])
  return (
    <div className="overflow-hidden rounded-lg border border-line" data-testid="dev-diff-file" data-path={f.path}>
      <button type="button" className="flex w-full min-w-0 items-center gap-2 bg-subtle px-2.5 py-1.5 text-left text-xs hover:bg-hover" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChevronRight size={13} aria-hidden className={clsx('shrink-0 text-muted transition-transform', open && 'rotate-90')} />
        <span className={clsx('w-3 shrink-0 text-center font-mono font-semibold', STATUS_CLS[f.status])} aria-label={t(STATUS[f.status])}>{f.status}</span>
        <span className="min-w-0 flex-1 truncate font-mono text-ink" title={f.path}>{f.path}{f.from ? <span className="text-faint"> ← {f.from}</span> : null}</span>
        {!f.binary && <Counts add={f.add} del={f.del} />}
      </button>
      {open && (f.binary ? (
        <p className="px-3 py-2 text-xs text-muted">{t('devChanges.binary')}</p>
      ) : !f.patch ? null : (
        <div className="bg-code-bg text-code-ink">
          <pre className="m-0 overflow-x-auto py-1 font-mono text-xs leading-5" data-testid="dev-diff-patch">
            {lines.slice(0, limit).map((l, i) => <DiffLine key={i} line={l} lang={lang} />)}
          </pre>
          {lines.length > limit && <button type="button" className="touch-hit w-full border-t border-white/10 px-3 py-1.5 text-xs text-[#b9b3a8] hover:bg-white/5" onClick={() => setLimit(limit + LINES_PAGE)} data-testid="dev-diff-more">{t('devChanges.showMore')} · {lines.length - limit}</button>}
          {f.truncated && limit >= lines.length && <p className="border-t border-white/10 px-3 py-1.5 text-xs text-[#b9b3a8]">{t('devChanges.cut')}</p>}
        </div>
      ))}
    </div>
  )
}

function DiffModal({ chatId, before, after, onClose }: { chatId: string; before: number; after: number; onClose: () => void }) {
  const t = useT()
  const [state, setState] = useState<{ files: DevDiffFile[]; truncated: boolean } | { error: MessageKey } | null>(null)
  const [hl, setHl] = useState<typeof import('highlight.js').default | null>(null)
  useEffect(() => {
    let live = true
    const bridge = desktop()?.checkpoints
    if (!bridge) { setState({ error: 'devChanges.error.no_folder' }); return }
    bridge.diff({ chatId, before, after }).then((r) => { if (live) setState(r.ok ? { files: r.files, truncated: r.truncated } : { error: ERROR[r.code] }) }, () => { if (live) setState({ error: 'devChanges.error.failed' }) })
    void loadHljs().then((h) => { if (live) setHl(h) }, () => {})
    return () => { live = false }
  }, [chatId, before, after])
  return (
    <Modal open onClose={onClose} title={t('devChanges.diffTitle')} width={960}>
      <div className="space-y-2" data-testid="dev-diff">
        {state === null ? <div className="flex items-center gap-2 py-6 text-sm text-muted"><Spinner />{t('devChanges.loading')}</div>
          : 'error' in state ? <p role="alert" className="py-4 text-sm text-danger">{t(state.error)}</p>
          : (
            <>
              {state.files.map((f) => <DiffFileView key={`${f.status}:${f.path}`} f={f} hl={hl} />)}
              {state.truncated && <p className="text-xs text-faint">{t('devChanges.cutAll')}</p>}
            </>
          )}
      </div>
    </Modal>
  )
}
