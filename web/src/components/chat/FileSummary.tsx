// "파일 3개 저장 · 1개 충돌 사본 · 1개 권한 없음" under an answer (turn file_events: files only, a moved one marked
// 옮김). Open it to see each file; a click previews it. Rejected writes explain why and offer to ask the AI to save into
// the person's own folder.
// Each file as the answer left it (FileChangeSummary: renamed, moved): one a later step put in the trash reads "In the
// trash" and is counted apart, with no link to open, until that step is undone (`restored`: its trash items, from the
// answer's steps); then it reads as before.
// Not shown when each file it lists is a new file that has its own artifact card in the same answer (`carded`: the
// cards' paths, components/chat/ArtifactDocCard.tsx, whose small line says the folder): the card says it once. A list
// with an edit, a move, a file without a card, a conflict, a refusal or a trashed file stays (UX picks 12-11).
import { ChevronDown, ChevronRight, FileCheck2, FileWarning, Ban } from 'lucide-react'
import { useState } from 'react'
import type { FileChangeSummary } from '@mycel/shared/api'
import { openTeamFile } from '../../lib/sidePanel'
import { useT } from '../../i18n'
import { useFolderWords } from '../../lib/folderLabels'
import { useTeamPlace } from '../../lib/teamPlace'
import { Button } from '../ui'

/** the busiest folders of the rest of a long list, shown by name */
const MORE_FOLDERS_SHOWN = 5

const NONE: ReadonlySet<string> = new Set()
/** a file of the list that is in the trash now (a later step put it there and nobody took that step back) */
const inTrash = (s: FileChangeSummary['saved'][number], restored: ReadonlySet<string>) => !!s.trashId && !restored.has(s.trashId)

/** every file of the list is a new file with its own artifact card (and nothing else to say): no summary */
export function onlyCarded(f: FileChangeSummary, carded: ReadonlySet<string>): boolean {
  return carded.size > 0 && f.saved.length > 0 && !f.more?.count && !f.conflicts.length && !f.rejected.length
    && f.saved.every((s) => s.action === 'create' && !s.moved && !s.trashId && carded.has(s.path))
}

export function summaryCounts(f: FileChangeSummary, restored: ReadonlySet<string> = NONE) {
  // a long list keeps its first files; the rest come as a count per folder (FileChangeSummary.more)
  const trashed = f.saved.filter((s) => inTrash(s, restored)).length
  return { saved: f.saved.length - trashed + (f.more?.count ?? 0), trashed, conflicts: f.conflicts.length, rejected: f.rejected.length }
}

// defaultOpen: tests render the open list without a click
export default function FileSummary({ files, onAskOwnFolder, disabled, defaultOpen = false, restored = NONE, carded = NONE }: { files: FileChangeSummary; onAskOwnFolder: (path: string) => void; disabled?: boolean; defaultOpen?: boolean; restored?: ReadonlySet<string>; /** the paths of the answer's artifact cards */ carded?: ReadonlySet<string> }) {
  const t = useT()
  const words = useFolderWords()
  const place = useTeamPlace()
  const [open, setOpen] = useState(defaultOpen)
  const c = summaryCounts(files, restored)
  if ((!c.saved && !c.trashed && !c.conflicts && !c.rejected) || onlyCarded(files, carded)) return null
  const parts = [c.saved && t('files.summary.saved', { n: c.saved }), c.trashed && t('files.summary.inTrash', { n: c.trashed }), c.conflicts && t('files.summary.conflicts', { n: c.conflicts }), c.rejected && t('files.summary.rejected', { n: c.rejected })].filter(Boolean)
  return (
    <div className="mt-3 rounded-xl border border-line bg-surface text-sm" data-testid="file-summary">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="flex w-full items-center gap-2 px-3 py-2 text-left hover:bg-hover">
        {c.rejected || c.conflicts ? <FileWarning size={15} className="text-warn" aria-hidden /> : <FileCheck2 size={15} className="text-ok" aria-hidden />}
        <span className="flex-1">{parts.join(' · ')}</span>
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
      </button>
      {open && (
        <ul className="space-y-1 border-t border-line px-3 py-2">
          {files.saved.map((s) => inTrash(s, restored) ? (
            // in the trash: said, never a link to a file that is not there
            <li key={s.path} className="flex items-center gap-2" data-testid="file-summary-trashed">
              <span className="w-14 shrink-0 text-xs text-faint">{t('files.summary.trashed')}</span>
              <span className="min-w-0 truncate text-muted line-through" title={s.path}>{words.path(s.path, ' › ')}</span>
            </li>
          ) : (
            <li key={s.path} className="flex items-center gap-2">
              <span className="w-14 shrink-0 text-xs text-faint">{t(s.moved ? 'files.summary.moved' : s.action === 'create' ? 'files.summary.created' : 'files.summary.updated')}</span>
              {/* the place in words (Projects › Falcon › notes › a.txt, as the Files screen says it), the path on hover
                  (QA TC-7337: raw projects/… paths) */}
              <button type="button" className="min-w-0 truncate text-left text-accent-text hover:underline" title={s.path} onClick={() => openTeamFile(s.path)}>
                {words.path(s.path, ' › ')}
              </button>
            </li>
          ))}
          {files.more && files.more.count > 0 && (
            <li className="pt-1 text-xs text-faint" data-testid="file-summary-more">
              {/* the count first, then each folder as "50 in Projects › Falcon › notes" (QA TC-7337: a "for example:" line
                  that only repeated the count); past 5 folders, how many more */}
              <div>{t('files.summary.more', { n: files.more.count, folders: files.more.folders.length })}</div>
              <ul className="mt-0.5 space-y-0.5">
                {files.more.folders.slice(0, MORE_FOLDERS_SHOWN).map((f) => (
                  <li key={f.path} className="truncate" title={f.path}>{t('files.summary.moreFolder', { path: words.path(f.path, ' › '), n: f.count })}</li>
                ))}
                {files.more.folders.length > MORE_FOLDERS_SHOWN && <li>{t('files.summary.moreFolders', { n: files.more.folders.length - MORE_FOLDERS_SHOWN })}</li>}
              </ul>
            </li>
          )}
          {files.conflicts.map((x) => (
            <li key={x.copyPath} className="text-xs">
              <span className="text-warn">{t('files.summary.conflictLine')}</span>{' '}
              <button type="button" className="text-accent-text hover:underline" title={x.copyPath} onClick={() => openTeamFile(x.copyPath)}>
                {place(x.copyPath)}
              </button>{' '}
              <span className="text-faint">({t('files.summary.original')}: </span>
              <button type="button" className="text-accent-text hover:underline" title={x.path} onClick={() => openTeamFile(x.path)}>
                {place(x.path)}
              </button>
              <span className="text-faint">)</span>
            </li>
          ))}
          {files.rejected.map((x, i) => (
            <li key={`${x.path}-${i}`} className="space-y-1 rounded-lg bg-danger-soft px-2 py-1.5 text-xs text-danger">
              <span className="flex items-start gap-1.5">
                <Ban size={13} className="mt-0.5 shrink-0" aria-hidden />
                <span title={x.path || undefined}>{x.path ? t('files.summary.rejectedLine', { path: words.path(x.path, ' › ') }) : t('files.summary.rejectedHidden')}</span>
              </span>
              <Button size="sm" variant="secondary" disabled={disabled} onClick={() => onAskOwnFolder(x.path)}>
                {t('files.summary.askOwnFolderFiles')}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
