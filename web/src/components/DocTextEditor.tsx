// The edit mode of a document artifact (pages/ArtifactView.tsx; docs/decisions/20261214-artifacts-direct-edit.md): the
// document's text fields in their place, one plain field each (GET /api/artifact-docs/:id/text). Headings, paragraphs,
// bullet items, table header cells, cells and caption, callouts can be typed into; every other block (a chart, the
// signatures, a page break, the special blocks of D2–D4) shows as a quiet "ask the AI" line where it is. Tab moves
// through the fields in document order (they are plain form fields in that order). A one-line field takes no line break
// (Enter does nothing there, a pasted break becomes a space); paragraphs and callouts keep theirs. A problem the server
// found on Save shows under its field (aria-invalid, aria-describedby), and the first one gets the focus.
import clsx from 'clsx'
import { Sparkles } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import type { ArtifactDocTextBlock, ArtifactDocTextField, ArtifactDocTextProblem } from '@mycel/shared/api'
import { ASK_AI_BLOCK, fieldLabel, oneLine, problemText } from '../lib/artifactDocs'
import { composing } from './composer/keys'
import { useT } from '../i18n'

export interface DocTextEditorProps {
  blocks: readonly ArtifactDocTextBlock[]
  /** the typed values by path */
  draft: Record<string, string>
  onChange: (path: string, value: string) => void
  /** the server's problems by path, from the last Save */
  problems: Record<string, ArtifactDocTextProblem>
  /** saving, or an AI edit runs: the fields stay readable but cannot be typed into */
  readOnly?: boolean
  /** bump to move the focus to the first field with a problem */
  focusProblem?: number
}

const fieldId = (path: string) => `dte-${path.replace(/[^a-z0-9]+/gi, '-')}`

export function DocTextEditor({ blocks, draft, onChange, problems, readOnly, focusProblem }: DocTextEditorProps) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!focusProblem) return
    box.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus()
  }, [focusProblem])
  const field = (b: ArtifactDocTextBlock, f: ArtifactDocTextField, cls?: string) => (
    <TextField key={f.path} field={f} value={draft[f.path] ?? f.value} onChange={(v) => onChange(f.path, v)} problem={problems[f.path]} readOnly={readOnly} className={cls} label={fieldLabel(f, b, t)} />
  )
  return (
    <div ref={box} className="h-full overflow-y-auto bg-canvas" data-testid="doc-text-editor">
      <div className="mx-auto my-4 flex max-w-3xl flex-col gap-3 rounded-xl border border-line-soft bg-surface px-4 py-6 shadow-sm md:my-8 md:px-10 md:py-10">
        {blocks.map((b) => {
          const fields = b.fields
          if (!fields.length) {
            const what = t(ASK_AI_BLOCK[b.t] ?? 'artifactDoc.direct.block.other')
            return (
              <p key={b.index} className="flex items-center gap-2 rounded-lg border border-dashed border-line px-3 py-2 text-xs text-muted" data-testid="doc-text-ask-ai" data-block={b.t}>
                <Sparkles size={13} className="shrink-0" aria-hidden />{t('artifactDoc.direct.askAi', { what })}
              </p>
            )
          }
          switch (b.t) {
            case 'heading':
              return <div key={b.index} className={clsx(b.level === 1 ? 'mt-3' : 'mt-1')}>{field(b, fields[0]!, clsx('font-semibold', b.level === 1 ? 'text-xl' : b.level === 2 ? 'text-lg' : 'text-base'))}</div>
            case 'para':
              return <div key={b.index}>{field(b, fields[0]!, 'text-sm leading-relaxed')}</div>
            case 'callout':
              return <div key={b.index} className={clsx('rounded-r-lg border-l-2 py-1 pl-3', b.tone === 'warn' ? 'border-warn bg-warn-soft' : 'border-accent bg-accent-soft')}>{field(b, fields[0]!, 'text-sm')}</div>
            case 'bullets':
              return (
                <ul key={b.index} className="flex list-disc flex-col gap-1 pl-5 marker:text-muted">
                  {fields.map((f) => <li key={f.path}>{field(b, f, 'text-sm')}</li>)}
                </ul>
              )
            case 'table': {
              const cols = b.columns ?? 1
              const head = fields.filter((f) => f.role === 'column')
              const cells = fields.filter((f) => f.role === 'cell')
              const caption = fields.find((f) => f.role === 'caption')
              const rows: ArtifactDocTextField[][] = []
              for (let k = 0; k < cells.length; k += cols) rows.push(cells.slice(k, k + cols))
              return (
                <div key={b.index} className="flex flex-col gap-1.5">
                  <div className="overflow-x-auto rounded-lg border border-line-soft">
                    <table className="w-full border-collapse text-sm">
                      <thead><tr>{head.map((f) => <th key={f.path} className="min-w-28 border-b border-line-soft bg-subtle p-1 text-left align-top font-semibold">{field(b, f, 'text-xs')}</th>)}</tr></thead>
                      <tbody>{rows.map((r, ri) => <tr key={ri}>{r.map((f) => <td key={f.path} className="min-w-28 border-t border-line-soft p-1 align-top">{field(b, f, 'text-xs')}</td>)}</tr>)}</tbody>
                    </table>
                  </div>
                  {caption && field(b, caption, 'text-xs text-muted')}
                </div>
              )
            }
            default:
              return <div key={b.index} className="flex flex-col gap-1">{fields.map((f) => field(b, f, 'text-sm'))}</div>
          }
        })}
      </div>
    </div>
  )
}

/** One text field: grows with its text; a one-line field never takes a line break. */
function TextField({ field: f, value, onChange, problem, readOnly, className, label }: { field: ArtifactDocTextField; value: string; onChange: (v: string) => void; problem?: ArtifactDocTextProblem; readOnly?: boolean; className?: string; label: string }) {
  const t = useT()
  const ref = useRef<HTMLTextAreaElement>(null)
  // as tall as its text (no inner scroll bar): measured after every change
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  const id = fieldId(f.path)
  const count = [...value].length
  const over = count > f.max
  const bad = !!problem || over
  // Enter that ends a Korean or Japanese composition is the IME's, never refused
  const onKey = (e: ReactKeyboardEvent<HTMLTextAreaElement>) => { if (!f.multiline && e.key === 'Enter' && !composing(e)) e.preventDefault() }
  return (
    <div className="min-w-0">
      <textarea
        ref={ref}
        id={id}
        rows={1}
        value={value}
        readOnly={readOnly}
        aria-label={label}
        aria-invalid={bad || undefined}
        aria-describedby={bad ? `${id}-problem` : undefined}
        onChange={(e) => onChange(f.multiline ? e.target.value : oneLine(e.target.value))}
        onKeyDown={onKey}
        className={clsx(
          'block w-full resize-none overflow-hidden rounded-md border bg-transparent px-1.5 py-1 text-ink outline-none transition-colors',
          'focus:bg-surface focus:ring-1 read-only:opacity-70',
          bad ? 'border-danger bg-danger-soft focus:border-danger focus:ring-danger' : 'border-transparent hover:border-line-soft focus:border-accent focus:ring-accent',
          className,
        )}
        data-testid="doc-text-field"
        data-path={f.path}
      />
      {bad && (
        <p id={`${id}-problem`} className="mt-0.5 px-1.5 text-xs text-danger" data-testid="doc-text-problem" data-path={f.path}>
          {problem ? problemText(problem, t) : t('artifactDoc.direct.problem.tooLong', { max: f.max })}
          {over && <span className="ml-1 tabular-nums">({count}/{f.max})</span>}
        </p>
      )}
    </div>
  )
}
