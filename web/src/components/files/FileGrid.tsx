// Files' grid view (docs/decisions/20261209-files-grid-view.md): the list/grid switch in a place's header, the grid of
// cards with the arrow keys (lib/filesView.ts gridMove), and a card's picture box: a picture's thumbnail
// (GET /api/files/thumb, after the server's read check; loaded lazily in a fixed 4:3 box so nothing jumps), or a type
// tile (the kind's icon and its extension as a coloured tag) for a document, a PDF, any other file, and a folder.
// Uniform cards, not a masonry wall: names (often long Korean ones) line up two lines each, and the rows read across.
import clsx from 'clsx'
import { File as FileIcon, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, FolderKanban, LayoutGrid, List, Presentation } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { useT } from '../../i18n'
import { api, API } from '../../lib/api'
import { extTag, gridMove, wantsThumb, type FilesLayout } from '../../lib/filesView'
import { iconKind, type FileIconKind } from '../../lib/preview'
import { Tooltip } from '../Tooltip'

const ICONS: Record<FileIconKind, typeof FileIcon> = { folder: Folder, image: FileImage, pdf: FileText, doc: FileText, sheet: FileSpreadsheet, slides: Presentation, audio: FileAudio, video: FileVideo, code: FileCode, archive: FileArchive, text: FileText, other: FileIcon }
/** a type tile's colours, from the app's own tokens (no new colours): the tag, and the icon */
const TONES: Partial<Record<FileIconKind, { tag: string; icon: string }>> = {
  pdf: { tag: 'bg-danger-soft text-danger', icon: 'text-danger' },
  sheet: { tag: 'bg-ok-soft text-ok', icon: 'text-ok' },
  slides: { tag: 'bg-warn-soft text-warn', icon: 'text-warn' },
  doc: { tag: 'bg-accent-soft text-accent-text', icon: 'text-accent-text' },
  image: { tag: 'bg-accent-soft text-accent-text', icon: 'text-accent-text' },
}
const PLAIN = { tag: 'bg-hover text-muted', icon: 'text-muted' }

/** The two-button switch between the list and the grid (aria-pressed; each button its tooltip). */
export function ViewToggle({ value, onChange, className }: { value: FilesLayout; onChange: (v: FilesLayout) => void; className?: string }) {
  const t = useT()
  const one = (v: FilesLayout, label: string, Icon: typeof List) => (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={value === v}
        onClick={() => onChange(v)}
        className={clsx('inline-flex size-7 items-center justify-center rounded-md transition max-md:size-10', value === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
        data-testid={`files-layout-${v}`}
      >
        <Icon size={15} aria-hidden />
      </button>
    </Tooltip>
  )
  return (
    <div role="group" aria-label={t('files.layout')} className={clsx('inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-subtle p-0.5', className)} data-testid="files-layout">
      {one('list', t('files.layoutList'), List)}
      {one('grid', t('files.layoutGrid'), LayoutGrid)}
    </div>
  )
}

/**
 * The grid: 2 cards a row on a phone, up to 5 on a wide page (the page's own width, @container: an open file panel
 * makes it narrower). The arrow keys, Home and End move between the cards' main buttons (`data-card-focus`).
 */
export function CardGrid({ children, testId = 'file-grid' }: { children: ReactNode; testId?: string }) {
  const t = useT()
  return (
    <ul
      aria-label={t('files.gridLabel')}
      aria-description={t('files.gridKeys')}
      className="grid grid-cols-2 gap-3 px-1 py-2 max-md:gap-2.5 @lg:grid-cols-3 @3xl:grid-cols-4 @5xl:grid-cols-5"
      onKeyDown={(ev) => {
        if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
        const at = (ev.target as HTMLElement).closest<HTMLElement>('[data-card-focus]')
        if (!at || at !== ev.target) return
        const all = [...ev.currentTarget.querySelectorAll<HTMLElement>('[data-card-focus]')]
        const tops = all.map((el) => el.closest('li')?.offsetTop ?? el.offsetTop)
        const to = gridMove(all.indexOf(at), ev.key, tops)
        if (to === null) return
        ev.preventDefault()
        all[to]!.focus()
        all[to]!.scrollIntoView({ block: 'nearest' })
      }}
      data-testid={testId}
    >
      {children}
    </ul>
  )
}

/** A card's picture: the thumbnail of a picture the server may show (`path` given), else the type tile. */
export function CardPreview({ name, path, folder = false, project = false, thumb = true, dim = false }: { name: string; path?: string | null; folder?: boolean; project?: boolean; thumb?: boolean; dim?: boolean }) {
  const [failed, setFailed] = useState(false)
  const kind = iconKind(name, folder)
  const show = !folder && thumb && !!path && !failed && wantsThumb(name)
  return (
    <span className={clsx('relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-t-[11px] bg-subtle', dim && 'opacity-60')} data-testid="file-card-preview" data-preview={show ? 'thumb' : folder ? 'folder' : 'tile'}>
      {show ? (
        <img
          src={api.url(API.thumb, { query: { path: path! } })}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="size-full object-cover"
          data-testid="file-card-thumb"
        />
      ) : (
        <TypeTile name={name} kind={kind} project={project} />
      )}
    </span>
  )
}

function TypeTile({ name, kind, project }: { name: string; kind: FileIconKind; project: boolean }) {
  if (kind === 'folder') {
    const Icon = project ? FolderKanban : Folder
    return <Icon size={44} strokeWidth={1.5} className="text-accent-text" aria-hidden />
  }
  const Icon = ICONS[kind]
  const tone = TONES[kind] ?? PLAIN
  const tag = extTag(name)
  return (
    <span className="flex flex-col items-center gap-2">
      <Icon size={36} strokeWidth={1.5} className={tone.icon} aria-hidden />
      {tag && <span className={clsx('rounded-md px-1.5 py-0.5 font-mono text-xs font-semibold tracking-wide', tone.tag)} aria-hidden data-testid="file-card-tag">{tag}</span>}
    </span>
  )
}

/** The card's frame: 12 px corners, a hairline border, ink at 6 % under the pointer; `active` the accent (open or
 * selected), as a list row shows it. */
export const cardClass = (active: boolean, dim = false) =>
  clsx(
    'group relative flex min-w-0 flex-col rounded-xl border transition-colors',
    active ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-[color-mix(in_srgb,var(--c-ink)_6%,var(--c-surface))]',
    dim && 'text-muted',
  )

/** The words under the picture: the name on at most two lines (14 px), then one muted line (13 px). */
export function CardText({ name, title, meta, badges }: { name: string; title?: string; meta: ReactNode; badges?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col gap-1 px-3 pt-2 pb-2.5">
      <span className="line-clamp-2 text-sm leading-5 break-words [overflow-wrap:anywhere]" title={title ?? name} data-testid="file-card-name">{name}</span>
      <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
        <span className="min-w-0 truncate" data-testid="file-card-meta">{meta}</span>
        {badges}
      </span>
    </span>
  )
}

/** The class of a card's main button or link: the whole card, a visible focus ring inside its corners. */
export const cardFocusClass = 'flex min-w-0 flex-1 flex-col rounded-xl text-left outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas'
