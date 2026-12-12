// Files' grid view (docs/decisions/20261209-files-grid-view.md): the list/grid switch in a place's header, and the grid
// in sections, each its own grid, in this order (the listing's own order kept inside each):
//   - 폴더: compact pills, 48 px or a little taller for a name on two lines (the folder or project mark, the name, ⋯
//     under the pointer);
//   - 아티팩트: artifacts made from a template (FileEntry.artifact): tall cards with the first page of the newest version
//     (GET /api/files/thumb, the same read check) in a 16:9 box, the kind's badge, the title, the version and the time;
//     the kind's placeholder where there is no picture (documents and dashboards until their renderer lands). A card
//     opens the viewer /a/<id> (docs/decisions/20261209-artifacts-drive-grid.md);
//   - 사진: tall cards with the picture's thumbnail (GET /api/files/thumb, after the server's read check), loaded lazily
//     in a fixed 4:3 box so nothing jumps;
//   - 문서: short cards (about 80 px) for every file without a picture: the coloured type tile on the left (the kind's
//     icon and its extension), the name and the meta line beside it.
// Three grids rather than one: a tall picture card next to a short document card leaves a ragged hole in every row of
// a single grid, and a big empty box for a PDF says less than its tile. The arrow keys move across the sections in
// reading order (lib/filesView.ts gridMove: by where the cards are on screen).
import clsx from 'clsx'
import { File as FileIcon, FileArchive, FileAudio, FileCode, FileImage, FileSpreadsheet, FileText, FileVideo, Folder, FolderKanban, LayoutDashboard, LayoutGrid, List, Presentation, CodeXml } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useT } from '../../i18n'
import { api, API } from '../../lib/api'
import { extTag, gridMove, wantsThumb, type CardKind, type FilesLayout } from '../../lib/filesView'
import { iconKind, type FileIconKind } from '../../lib/preview'
import { Tooltip } from '../Tooltip'

const ICONS: Record<FileIconKind, typeof FileIcon> = { folder: Folder, image: FileImage, pdf: FileText, doc: FileText, sheet: FileSpreadsheet, slides: Presentation, audio: FileAudio, video: FileVideo, code: FileCode, archive: FileArchive, text: FileText, other: FileIcon }
/** a type tile's colours, from the app's own tokens (no new colours): its background, and the icon and tag on it */
const TONES: Partial<Record<FileIconKind, { bg: string; fg: string }>> = {
  pdf: { bg: 'bg-danger-soft', fg: 'text-danger' },
  sheet: { bg: 'bg-ok-soft', fg: 'text-ok' },
  slides: { bg: 'bg-warn-soft', fg: 'text-warn' },
  doc: { bg: 'bg-accent-soft', fg: 'text-accent-text' },
  image: { bg: 'bg-accent-soft', fg: 'text-accent-text' },
}
const PLAIN = { bg: 'bg-hover', fg: 'text-muted' }

/** The two-button switch between the list and the grid (aria-pressed; each button its tooltip); on a phone each takes
 * taps from a 44 px box (touch-hit), the size of every phone target, 4 px apart so neither box covers the other. */
export function ViewToggle({ value, onChange, className }: { value: FilesLayout; onChange: (v: FilesLayout) => void; className?: string }) {
  const t = useT()
  const one = (v: FilesLayout, label: string, Icon: typeof List) => (
    <Tooltip label={label}>
      <button
        type="button"
        aria-label={label}
        aria-pressed={value === v}
        onClick={() => onChange(v)}
        className={clsx('touch-hit inline-flex size-7 items-center justify-center rounded-md transition max-md:size-10', value === v ? 'bg-surface text-ink shadow-sm' : 'text-muted hover:text-ink')}
        data-testid={`files-layout-${v}`}
      >
        <Icon size={15} aria-hidden />
      </button>
    </Tooltip>
  )
  return (
    <div role="group" aria-label={t('files.layout')} className={clsx('inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-subtle p-0.5 max-md:gap-1', className)} data-testid="files-layout">
      {one('list', t('files.layoutList'), List)}
      {one('grid', t('files.layoutGrid'), LayoutGrid)}
    </div>
  )
}

/**
 * The grid's sections, one keyboard area: the arrow keys, Home and End move between the cards' main buttons
 * (`data-card-focus`) in reading order, from one section into the next.
 */
export function GridSections({ children, testId = 'file-grid' }: { children: ReactNode; testId?: string }) {
  const t = useT()
  return (
    <div
      role="group"
      aria-label={t('files.gridLabel')}
      aria-description={t('files.gridKeys')}
      className="flex flex-col gap-4 px-1 py-2"
      onKeyDown={(ev) => {
        if (ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return
        const at = (ev.target as HTMLElement).closest<HTMLElement>('[data-card-focus]')
        if (!at || at !== ev.target) return
        const all = [...ev.currentTarget.querySelectorAll<HTMLElement>('[data-card-focus]')]
        const boxes = all.map((el) => {
          const r = (el.closest('li') ?? el).getBoundingClientRect()
          return { top: Math.round(r.top), mid: r.left + r.width / 2 }
        })
        const to = gridMove(all.indexOf(at), ev.key, boxes)
        if (to === null) return
        ev.preventDefault()
        all[to]!.focus()
        all[to]!.scrollIntoView({ block: 'nearest' })
      }}
      data-testid={testId}
    >
      {children}
    </div>
  )
}

/** the columns of each section: 2 on a phone (a narrow page); on a wider page as many as fit, folders and pictures at
 * least 156 px wide (6 at 1440 px with the panels open), documents at least 232 px (their name sits beside the tile)
 * and one a row on a phone */
const COLUMNS: Record<CardKind, string> = {
  artifact: 'grid-cols-2 @lg:grid-cols-[repeat(auto-fill,minmax(200px,1fr))]',
  folder: 'grid-cols-2 @lg:grid-cols-[repeat(auto-fill,minmax(156px,1fr))]',
  picture: 'grid-cols-2 @lg:grid-cols-[repeat(auto-fill,minmax(156px,1fr))]',
  doc: 'grid-cols-1 @lg:grid-cols-[repeat(auto-fill,minmax(232px,1fr))]',
}

const SECTION_LABEL = { folder: 'files.section.folders', artifact: 'files.section.artifacts', picture: 'files.section.pictures', doc: 'files.section.documents' } as const

/** One section: a small muted label (폴더 / 아티팩트 / 사진 / 문서), then its own grid. */
export function GridSection({ kind, children }: { kind: CardKind; children: ReactNode }) {
  const t = useT()
  const label = t(SECTION_LABEL[kind])
  return (
    <section aria-label={label} data-testid={`file-grid-${kind}s`}>
      <h2 className="mb-1.5 px-1 text-meta font-medium text-muted">{label}</h2>
      <ul className={clsx('grid gap-2.5 @lg:gap-3', COLUMNS[kind])}>{children}</ul>
    </section>
  )
}

/** A picture card's picture: the thumbnail of a picture the server may show (`path` given), else its type tile (a
 * picture the server could not make a thumbnail of). */
export function CardPreview({ name, path, thumb = true, dim = false }: { name: string; path?: string | null; thumb?: boolean; dim?: boolean }) {
  const [failed, setFailed] = useState(false)
  const show = thumb && !!path && !failed && wantsThumb(name)
  return (
    <span className={clsx('relative flex aspect-[4/3] w-full items-center justify-center overflow-hidden rounded-t-[11px] bg-subtle', dim && 'opacity-60')} data-testid="file-card-preview" data-preview={show ? 'thumb' : 'tile'}>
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
        <TypeTile name={name} />
      )}
    </span>
  )
}

/** page: a free-form artifact (html, react, svg, mermaid, markdown, code; PR 13), never a thumbnail */
export type ArtifactKind = 'slides' | 'document' | 'dashboard' | 'page'
/** an artifact kind's icon and tone (the app's own tokens: slides as the slides type tile, documents as documents) */
export const ARTIFACT_KINDS: Record<ArtifactKind, { icon: typeof FileIcon; bg: string; fg: string }> = {
  slides: { icon: Presentation, bg: 'bg-warn-soft', fg: 'text-warn' },
  document: { icon: FileText, bg: 'bg-accent-soft', fg: 'text-accent-text' },
  dashboard: { icon: LayoutDashboard, bg: 'bg-ok-soft', fg: 'text-ok' },
  page: { icon: CodeXml, bg: 'bg-subtle', fg: 'text-ink' },
}

/** An artifact card's first page: the server's thumbnail of the newest version (`path` given and `thumb`) in a fixed
 * 16:9 box, else (none made, a document or dashboard before its renderer, a failed load) the kind's placeholder. The
 * kind's badge sits in the lower left corner either way. */
export function ArtifactPreview({ kind, path, thumb = true, dim = false }: { kind: ArtifactKind; path?: string | null; thumb?: boolean; dim?: boolean }) {
  const [failed, setFailed] = useState(false)
  // only slides have a renderer on the server so far: documents and dashboards show the placeholder without asking
  const show = thumb && !!path && !failed && kind === 'slides'
  const k = ARTIFACT_KINDS[kind] ?? ARTIFACT_KINDS.slides
  const Icon = k.icon
  return (
    <span className={clsx('relative flex aspect-video w-full items-center justify-center overflow-hidden rounded-t-[11px] border-b border-line bg-subtle', dim && 'opacity-60')} data-testid="file-card-preview" data-preview={show ? 'thumb' : 'placeholder'}>
      {show ? (
        <img
          src={api.url(API.thumb, { query: { path: path! } })}
          alt=""
          loading="lazy"
          decoding="async"
          draggable={false}
          onError={() => setFailed(true)}
          className="size-full object-cover object-top"
          data-testid="file-card-thumb"
        />
      ) : (
        <span className={clsx('flex size-12 items-center justify-center rounded-xl', k.bg, k.fg)} aria-hidden>
          <Icon size={22} strokeWidth={1.75} aria-hidden />
        </span>
      )}
      <ArtifactBadge kind={kind} className="absolute bottom-1.5 left-1.5" />
    </span>
  )
}

/** The kind's badge: its icon and name (슬라이드 / 문서 / 대시보드). */
export function ArtifactBadge({ kind, className }: { kind: ArtifactKind; className?: string }) {
  const t = useT()
  const k = ARTIFACT_KINDS[kind] ?? ARTIFACT_KINDS.slides
  const Icon = k.icon
  return (
    <span className={clsx('inline-flex items-center gap-1 rounded-md bg-surface/90 px-1.5 py-0.5 text-xs leading-4 font-medium text-ink shadow-sm', className)} data-testid="artifact-kind" data-kind={kind}>
      <Icon size={11} className={k.fg} aria-hidden />
      {t(`artifactDoc.kind.${kind}`)}
    </span>
  )
}

/** A file's type icon as Drive's list shows it (its kind, lib/preview.ts iconKind): the same mark wherever a file is
 * listed (Drive, "이 채팅의 파일"). */
export function FileTypeIcon({ name, folder = false, size = 16, className }: { name: string; folder?: boolean; size?: number; className?: string }) {
  const Icon = ICONS[iconKind(name, folder)]
  return <Icon size={size} className={className} aria-hidden />
}

/** The coloured type tile, 40 px: the kind's icon and its extension ("PDF", "XLSX"). */
export function TypeTile({ name, dim = false }: { name: string; dim?: boolean }) {
  const kind = iconKind(name)
  const Icon = ICONS[kind]
  const tone = TONES[kind] ?? PLAIN
  const tag = extTag(name)
  return (
    <span className={clsx('flex size-10 shrink-0 flex-col items-center justify-center gap-0.5 rounded-lg', tone.bg, tone.fg, dim && 'opacity-60')} data-testid="file-card-preview" data-preview="tile">
      <Icon size={tag ? 14 : 20} strokeWidth={1.75} aria-hidden />
      {tag && <span className="font-mono text-nano leading-none font-bold tracking-tight" aria-hidden data-testid="file-card-tag">{tag}</span>}
    </span>
  )
}

/** A folder pill's mark: the folder, or a project's mark. */
export function FolderMark({ project = false, dim = false }: { project?: boolean; dim?: boolean }) {
  const Icon = project ? FolderKanban : Folder
  return <Icon size={18} className={clsx('shrink-0 text-accent-text', dim && 'opacity-60')} aria-hidden data-testid="file-card-preview" data-preview="folder" />
}

/** A card's frame: 12 px corners (8 px on a pill), a hairline border, ink at 6 % under the pointer; `active` the accent
 * (open or selected), as a list row shows it. */
export const cardClass = (active: boolean, dim = false, kind: CardKind = 'picture') =>
  clsx(
    'group relative flex min-w-0 border transition-colors',
    kind === 'folder' ? 'rounded-lg' : 'rounded-xl',
    (kind === 'picture' || kind === 'artifact') && 'flex-col',
    active ? 'border-accent bg-accent-soft' : 'border-line bg-surface hover:bg-[color-mix(in_srgb,var(--c-ink)_6%,var(--c-surface))]',
    dim && 'text-muted',
  )

/** The words under a picture: the name on at most two lines (14 px, text-row-history), then one muted line (13 px). */
export function CardText({ name, title, meta, badges }: { name: string; title?: string; meta: ReactNode | readonly string[]; badges?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-col gap-1 px-3 pt-2 pb-2.5">
      <CardName name={name} title={title} />
      <CardMeta meta={meta} badges={badges} />
    </span>
  )
}

export function CardName({ name, title, lines = 2, className }: { name: string; title?: string; lines?: 1 | 2; className?: string }) {
  // words break at their spaces; a word wider than the whole line breaks only as the last resort (break-words, not
  // anywhere: "Presentatio|ns" broke with room for it; word-break stays normal)
  return <span className={clsx('text-row-history break-words', lines === 2 ? 'line-clamp-2' : 'truncate', className)} title={title ?? name} data-testid="file-card-name">{name}</span>
}

/** The muted line under a card's name. `meta` as parts (the time, the size): each kept whole, on two lines when the
 * card is narrow (QA 12-11: "11월 17일 오전 10:27 · 1…." was cut with room to spare); other words cut to one line. */
export function CardMeta({ meta, badges }: { meta: ReactNode | readonly string[]; badges?: ReactNode }) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-meta text-muted">
      {Array.isArray(meta) ? (
        <span className="line-clamp-2 min-w-0" data-testid="file-card-meta">
          {(meta as readonly string[]).filter(Boolean).map((part, i) => (
            <span key={i}>{i > 0 && ' · '}<span className="whitespace-nowrap">{part}</span></span>
          ))}
        </span>
      ) : (
        <span className="min-w-0 truncate" data-testid="file-card-meta">{meta as ReactNode}</span>
      )}
      {badges}
    </span>
  )
}

/** The class of a card's main button or link: the whole card, a visible focus ring inside its corners. A picture card
 * stacks the picture over its words; a document card puts the tile beside them; a pill is one line. */
export const cardFocusClass = (kind: CardKind = 'picture') =>
  clsx(
    'flex min-w-0 flex-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2 focus-visible:ring-offset-canvas',
    (kind === 'picture' || kind === 'artifact') && 'flex-col rounded-xl',
    // (the room for the ⋯ at the top right is kept by the name's line only: DocText; the meta line under it takes the
    // card's whole width)
    kind === 'doc' && 'min-h-20 items-start gap-3 rounded-xl p-3',
    // (a folder's name on up to two lines across the pill: QA 12-11 "instagram…" was cut with room to spare. Where a
    // pointer hovers, the ⋯ shows over the name's end only under the pointer; a touch screen keeps its room: the ⋯ as
    // drawn (its 44 px tap box goes around it, Files.tsx) and its 4 px from the edge, so a name's last word goes to the
    // next line rather than under it (phone review 12-11 "SyncQA Sol|o") and a long word keeps its line
    // ("Presentatio|ns")
    kind === 'folder' && 'min-h-12 items-center gap-2.5 rounded-lg py-1.5 pr-3 pl-3 [@media(hover:none)]:pr-9',
  )

/** A short card's words: the name (2 lines) and the meta line under it. */
export function DocText({ name, title, meta, badges }: { name: string; title?: string; meta: ReactNode | readonly string[]; badges?: ReactNode }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      {/* (the ⋯ sits by the name's line at the top right: only the name keeps clear of it) */}
      <CardName name={name} title={title} className="pr-7" />
      <CardMeta meta={meta} badges={badges} />
    </span>
  )
}

/** A card that is a link (최근 파일, Shared with me): the same three shapes, no checkbox or ⋯. A folder (Shared with
 * me) gets the pill; a picture with a `thumb` path the tall card; anything else the short card. */
export function LinkCard({ kind, to, state, name, title, meta, thumb = null, testId }: { kind: CardKind; to: string; state?: unknown; name: string; title?: string; meta: ReactNode | readonly string[]; thumb?: string | null; testId: string }) {
  return (
    <li className={cardClass(false, false, kind)} data-kind={kind} data-testid={testId}>
      <Link to={to} state={state} className={cardFocusClass(kind)} title={kind === 'folder' ? (title ?? name) : undefined} data-card-focus>
        {kind === 'folder' ? (
          <>
            <FolderMark />
            <CardName name={name} title={title} />
          </>
        ) : kind === 'picture' ? (
          <>
            <CardPreview name={name} path={thumb} />
            <CardText name={name} title={title} meta={meta} />
          </>
        ) : (
          <>
            <TypeTile name={name} />
            <DocText name={name} title={title} meta={meta} />
          </>
        )}
      </Link>
    </li>
  )
}
