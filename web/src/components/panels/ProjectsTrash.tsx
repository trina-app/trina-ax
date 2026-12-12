// The Projects list's Trash (docs/decisions/20261121-projects-trash-out-of-list.md; the owner, 2026-11-21: "지운 게
// 저렇게 보여야해?"): a team project in the trash is no row of any group in the list; one quiet "Trash" row with a count
// sits at the bottom instead, as Drive and Notion have it. It shows only to someone who can restore at least one of
// them (Project.canRestore: the owner and admins, its creator while a member) and opens a dialog (a bottom sheet on a
// phone) of the trashed projects the list already gives them (GET /api/projects?manage=1): its name, who moved it there
// and when (the in-the-trash note's words), and Restore where they may. Nothing new is read: every row is one the
// person saw before (as a "in the trash" row, or in Files › Trash). A link to a trashed project still opens its note.
import { ArchiveRestore, Trash2 } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import clsx from 'clsx'
import type { Project } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'
import { formatShortDate } from '../../lib/format'
import { readManagedList } from '../../store/projects'
import { useMe } from '../../store/session'
import { trashProject } from '../projectActions'
import { useTrashLines } from '../ProjectTrashNote'
import { Button, Modal } from '../ui'
import { ListIcon } from '../list/List'
import { panelRow } from './PanelFrame'

/** When the files trash deletes a trashed project's folder for good: the day it went there plus the team's trash days
 * (Me.team.trashRetentionDays, what the server's purge date was made from; null when unknown) */
export function goesForGood(p: Pick<Project, 'trashed'>, days: number | undefined): number | null {
  const at = p.trashed ? Date.parse(p.trashed.at) : NaN
  return Number.isFinite(at) && days && days > 0 ? at + days * 86_400_000 : null
}

/** The trashed projects of the manage=1 list the person may see there: a member's (wasMember) or one they may restore
 * (canRestore), its folder still in the trash (`trashed`; one deleted for good from Files › Trash is not restorable),
 * and not past the day the trash deletes it for good (nobody can bring it back then; QA audit 12-02 B6) */
export function trashedProjects(list: readonly Project[] | null | undefined, o: { days?: number; now?: number } = {}): Project[] {
  const now = o.now ?? Date.now()
  return (list ?? [])
    .filter((p) => p.inTrash && !!p.trashed && (!!p.wasMember || !!p.canRestore) && !((goesForGood(p, o.days) ?? Infinity) <= now))
    .sort((a, b) => (b.trashed?.at ?? '').localeCompare(a.trashed?.at ?? '') || a.id.localeCompare(b.id))
}

/** The Trash row shows when at least one of them is the person's to restore */
export const showsProjectsTrash = (trashed: readonly Project[]) => trashed.some((p) => !!p.canRestore)

export function ProjectsTrash({ managed }: { managed: readonly Project[] | null }) {
  const t = useT()
  const days = useMe()?.team.trashRetentionDays
  const trashed = useMemo(() => trashedProjects(managed, { days }), [managed, days])
  const [open, setOpen] = useState(false)
  const button = useRef<HTMLButtonElement>(null)
  return (
    <>
      {showsProjectsTrash(trashed) && (
        <div className="mt-3 border-t border-line pt-2">
          <button
            ref={button}
            type="button"
            onClick={() => setOpen(true)}
            className={clsx(panelRow, 'text-muted')}
            data-testid="projects-trash-row"
          >
            <ListIcon><Trash2 /></ListIcon>
            <span className="min-w-0 flex-1 truncate">{t('projectsPanel.trash')}</span>
            {/* the number on screen; a screen reader hears "Trash, 3 projects" */}
            <span aria-hidden className="shrink-0 text-meta text-faint tabular-nums" data-testid="projects-trash-count">{trashed.length}</span>
            <span className="sr-only">, {t('projectsPanel.trashCount', { n: trashed.length })}</span>
          </button>
        </div>
      )}
      {/* stays open while its last project is restored (it says the trash is empty then) */}
      <Modal open={open} onClose={() => setOpen(false)} size="list" title={t('projectsPanel.trashTitle')} returnTo={button.current}>
        <div data-testid="projects-trash-dialog">
          {trashed.length ? (
            <ul className="divide-y divide-line">
              {trashed.map((p) => <TrashedProject key={p.id} project={p} onOpen={() => setOpen(false)} />)}
            </ul>
          ) : (
            <p className="py-2 text-sm text-faint" data-testid="projects-trash-empty">{t('projectsPanel.trashEmpty')}</p>
          )}
        </div>
      </Modal>
    </>
  )
}

/** One trashed project: its name (its page, the in-the-trash note), who moved it there and when, and Restore for whoever
 * may (the project's page's own restore: lib/optimistic.ts, so it leaves this list and is back in its group at once) */
function TrashedProject({ project: p, onOpen }: { project: Project; onOpen: () => void }) {
  const t = useT()
  const locale = useLocale()
  const { moved, restores } = useTrashLines(p)
  // when it goes for good, and on a row without Restore who can bring it back (QA audit 12-02 B6: rows with no button
  // and no reason)
  const end = goesForGood(p, useMe()?.team.trashRetentionDays)
  const until = end ? t('projectsPanel.trashUntil', { date: formatShortDate(new Date(end).toISOString(), locale) }) : null
  const [busy, setBusy] = useState(false)
  const restore = async () => {
    if (busy) return
    setBusy(true)
    const r = await trashProject(p, false, true)
    setBusy(false)
    // refused (its folder deleted for good from Files › Trash meanwhile, say): the server's words are shown; the list
    // as the server has it now
    if (!r.ok) void readManagedList({ fresh: true }).catch(() => {})
  }
  return (
    <li className="flex items-center gap-3 py-3 first:pt-0 last:pb-0" data-testid="projects-trash-item">
      <div className="min-w-0 flex-1">
        <Link to={`/projects/${p.id}`} onClick={onOpen} className="block truncate text-sm font-medium text-ink hover:underline" title={p.name} data-testid="projects-trash-name">
          {p.name}
        </Link>
        {/* who moved it and when it goes: one line on a computer (the wide list dialog), two on a phone */}
        <div className="sm:flex sm:flex-wrap sm:items-baseline sm:gap-x-2">
          {moved && <p className="mt-0.5 text-meta text-muted break-keep" data-testid="projects-trash-moved">{moved}</p>}
          {(until || !p.canRestore) && (
            <p className="mt-0.5 text-meta text-faint break-keep" data-testid="projects-trash-when">
              {[!p.canRestore ? restores : null, until].filter(Boolean).join(' · ')}
            </p>
          )}
        </div>
      </div>
      {p.canRestore && (
        <Button size="sm" busy={busy} onClick={() => void restore()} data-testid="projects-trash-restore">
          <ArchiveRestore size={14} aria-hidden /> {t('common.restore')}
        </Button>
      )}
    </li>
  )
}
