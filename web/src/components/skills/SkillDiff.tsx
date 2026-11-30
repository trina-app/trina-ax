// A file's changes as lines (server/src/skills/diff.ts lineDiff): added lines green, removed ones red, the rest plain;
// a hunk's "@@ … @@" line shows as a quiet "…" (people are not developers). Used by the versions dialog and the review
// of a suggested edit (docs/decisions/20261130-team-skill-edit-suggestions.md).
import clsx from 'clsx'
import { useT } from '../../i18n'

export interface FileChange { path: string; change: 'added' | 'removed' | 'changed'; diff: string | null; added: number; removed: number; truncated: boolean }

export function SkillDiff({ text, testId = 'skill-diff' }: { text: string; testId?: string }) {
  const t = useT()
  const lines = text.split('\n')
  return (
    <div className="scroll-thin max-h-72 overflow-auto rounded-lg border border-line py-1 font-mono text-code-sm leading-5" data-testid={testId}>
      {lines.map((l, i) => {
        // the marker in its own column, the line's own text whole after it (a Markdown list's "- " stays its own)
        const op = l.startsWith('@@') || l === '…' ? 'gap' : l.startsWith('+') ? 'add' : l.startsWith('-') ? 'del' : 'same'
        const body = op === 'gap' ? '…' : op === 'same' ? l.slice(l.startsWith(' ') ? 1 : 0) : l.slice(1)
        return (
          <div key={i} className={clsx('flex', op === 'add' && 'bg-ok-soft text-ok', op === 'del' && 'bg-danger-soft text-danger', op === 'gap' && 'text-faint')} data-op={op}>
            <span className="w-6 shrink-0 text-center select-none" aria-label={op === 'add' ? t('skillVersions.lineAdded') : op === 'del' ? t('skillVersions.lineRemoved') : undefined} data-testid="skill-diff-mark">
              {op === 'add' ? '+' : op === 'del' ? '−' : ''}
            </span>
            <span className="min-w-0 flex-1 pr-3 whitespace-pre-wrap [overflow-wrap:anywhere]" data-testid="skill-diff-text">{body || ' '}</span>
          </div>
        )
      })}
    </div>
  )
}

/** Each changed file: its name with what happened to it ("+3 −1"), then its lines. */
export function FileChanges({ files, testId = 'skill-file-changes' }: { files: readonly FileChange[]; testId?: string }) {
  const t = useT()
  return (
    <div className="space-y-3" data-testid={testId}>
      {files.map((f) => (
        <section key={f.path} className="space-y-1" data-testid="skill-file-change" data-path={f.path}>
          <p className="flex flex-wrap items-baseline gap-x-2 text-label">
            <span className="font-mono break-all text-ink">{f.path}</span>
            <span className="text-faint tabular-nums">
              {f.change === 'added' ? t('skillVersions.fileAdded') : f.change === 'removed' ? t('skillVersions.fileRemoved') : `+${f.added} −${f.removed}`}
            </span>
          </p>
          {f.diff ? <SkillDiff text={f.diff + (f.truncated ? '\n…' : '')} /> : <p className="text-xs text-muted">{t('skillVersions.notText')}</p>}
        </section>
      ))}
    </div>
  )
}
