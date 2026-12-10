// 파일's "Shared with me" (/files?view=shared, a row under 최근 파일 in components/panels/FilesPanel.tsx; file sharing P2,
// docs/decisions/20261116-files-shared-with-me.md): the files people shared with me that open for me now, newest first
// (GET /api/files/shared-with-me). Each row: the file's name, who shared it and when; never where it lives. A row opens
// its link page (/f/<id>, pages/FileLink.tsx), which then offers "‹ Shared with me" back here. On a phone the phone's
// bar, ‹ back to 파일 (as RecentFiles).
//
// The list as last read (store/fileLists.ts) shows at once and is read again behind it. It reads again on a share
// change anywhere (file_shares_changed), a new notice, an access or file change, a live connection that could not resume,
// and when the window comes back after 30 s. A page may come back empty while there is more (the server stops after a
// bounded amount of work): the store reads on by itself, and the empty line shows only once there is nothing more.
// A shared folder (folder sharing, docs/AGENTS/plan/20261116-1330-folder-share-web.md) is a row with a folder's mark; it
// opens its link page, which lists what is inside.
// A search box (QA 12-03 #34) keeps the rows whose name or sharer has the words; while it filters, the list reads on to
// its end by itself (the end of the list is in view), so a file on a later page is found too. Still no folder or path
// in a row (docs/decisions/20261116-files-shared-with-me.md "No path, ever"): who shared it and when tell two
// "QA-notes.txt" apart.
import clsx from 'clsx'
import { Folder, Search, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { artifactDocUrl, fileLinkUrl } from '@mycel/shared/api'
import { useLocale, useT } from '../i18n'
import { errorText } from '../lib/api'
import { formatShortDate } from '../lib/format'
import { FILES_SHARED as SHARED_WITH_ME } from '../lib/nav'
import { useGoBack } from '../lib/back'
import { useBackLabel } from '../lib/backStack'
import { PhonePageBar } from '../components/phone/PhonePageBar'
import { ListRow } from '../components/list/List'
import { FileKindIcon } from '../components/chat/TeamFilePicker'
import { readMoreShared, readSharedWithMe, useFileLists } from '../store/fileLists'
import { accessChanged, fileSharesChanged, filesChanged, notificationsChanged, reloadAsked } from '../store/live'
import { Button, EmptyState, ErrorNote, Skeleton, useMediaQuery } from '../components/ui'
import { Tooltip } from '../components/Tooltip'
import { GridSection, GridSections, LinkCard, ViewToggle } from '../components/files/FileGrid'
import { gridSections, useFilesView } from '../lib/filesView'
import { useMeStrict } from '../store/session'

/** the window back after this long: read again */
const STALE_MS = 30_000

export default function SharedFiles() {
  const t = useT(), locale = useLocale()
  const list = useFileLists((s) => s.shared)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const back = useGoBack('/files')
  const backLabel = useBackLabel('/files', () => null)
  const readAt = useRef(0)
  // list or grid, as this person last chose here (lib/filesView.ts). A card shows its type tile, never a thumbnail: a row
  // here has no path (docs/decisions/20261116-files-shared-with-me.md "No path, ever")
  const me = useMeStrict()
  const [layout, setLayout] = useFilesView(me.user.id, 'shared')
  const load = useCallback(async (fresh = false) => {
    try {
      await readSharedWithMe({ fresh })
      readAt.current = Date.now()
      setError(null)
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])
  useEffect(() => {
    void load()
    const again = () => void load(true)
    const offs = [fileSharesChanged.on(again), notificationsChanged.on(again), filesChanged.on(again), accessChanged.on(again), reloadAsked.on(again)]
    // a window back after a while (a change missed while the computer slept): read again
    const returned = () => { if (document.visibilityState === 'visible' && Date.now() - readAt.current > STALE_MS) again() }
    window.addEventListener('focus', returned)
    document.addEventListener('visibilitychange', returned)
    return () => {
      offs.forEach((off) => off())
      window.removeEventListener('focus', returned)
      document.removeEventListener('visibilitychange', returned)
    }
  }, [load])
  const readMore = useCallback(async () => {
    setMore(true)
    try {
      await readMoreShared()
      setError(null)
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
    } finally {
      setMore(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])
  // the end of the list in view: read on (a person scrolls; Load more stays for a keyboard and a failed read)
  const end = useRef<HTMLDivElement>(null)
  const next = list?.next ?? null
  const rows = list?.items.length ?? 0
  useEffect(() => {
    const el = end.current
    if (!el || !next || !rows || typeof IntersectionObserver === 'undefined') return
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) void readMore() })
    io.observe(el)
    return () => io.disconnect()
  }, [next, rows, readMore])

  const [q, setQ] = useState('')
  const all = list?.items ?? null
  const want = q.trim().normalize('NFC').toLocaleLowerCase(locale)
  const items = useMemo(
    () => (all && want ? all.filter((f) => f.name.normalize('NFC').toLocaleLowerCase(locale).includes(want) || (f.sharedBy ?? '').normalize('NFC').toLocaleLowerCase(locale).includes(want)) : all),
    [all, want, locale],
  )
  const searchField = all && all.length > 0 && (
    <label className={phone ? 'mb-1 flex h-11 min-w-0 items-center gap-1.5 rounded-lg border border-field-border bg-surface px-3 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent' : 'ml-auto flex h-8 w-56 min-w-0 items-center gap-1.5 rounded-lg border border-field-border bg-surface px-2 focus-within:border-accent focus-within:ring-1 focus-within:ring-accent'}>
      <Search size={phone ? 16 : 14} className="shrink-0 text-faint" aria-hidden />
      <span className="sr-only">{t('filesPanel.sharedSearch')}</span>
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        onKeyDown={(e) => { if (e.key === 'Escape' && q) { e.preventDefault(); setQ('') } }}
        placeholder={t('filesPanel.sharedSearch')}
        maxLength={200}
        className={phone ? 'w-full min-w-0 bg-transparent text-base outline-none placeholder:text-faint' : 'w-full min-w-0 bg-transparent text-sm outline-none placeholder:text-faint'}
        data-testid="shared-files-search"
        data-own-clear
      />
      {q && (
        <Tooltip label={t('files.search.clear')}>
          <button type="button" className="touch-hit text-faint hover:text-ink" onClick={() => setQ('')} aria-label={t('files.search.clear')}>
            <X size={14} aria-hidden />
          </button>
        </Tooltip>
      )}
    </label>
  )
  return (
    <div className="@container flex h-full flex-col" data-testid="shared-files">
      {phone ? (
        <PhonePageBar onBack={back} backLabel={backLabel} title={t('filesPanel.shared')} heading backTestId="files-back" titleTestId="files-title" />
      ) : (
        <div className="flex items-center gap-2 border-b border-line px-4 py-3 sm:px-6">
          <h1 className="text-title font-semibold">{t('filesPanel.shared')}</h1>
          {searchField}
          <ViewToggle value={layout} onChange={setLayout} className={clsx(!searchField && 'ml-auto')} />
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2 sm:px-6">
        {phone && (
          <div className="flex items-center gap-2">
            <div className="min-w-0 flex-1">{searchField}</div>
            <ViewToggle value={layout} onChange={setLayout} className="mb-1" />
          </div>
        )}
        {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
        {!items && !error && <Skeleton lines={5} className="py-2" />}
        {items && !items.length && !next && (
          <div data-testid="shared-files-empty">
            <EmptyState title={want ? t('filesPanel.sharedNoMatch', { q: q.trim() }) : t('filesPanel.sharedEmptyFolders')} />
          </div>
        )}
        {items && items.length > 0 && layout === 'grid' && (
          <GridSections testId="shared-grid">
            {/* no thumbnails here (no path): a shared picture is a short card with its tile */}
            {gridSections(items, (f) => (f.kind === 'folder' ? 'folder' : 'doc')).map((sec) => (
              <GridSection key={sec.kind} kind={sec.kind}>
                {sec.items.map((f) => (
                  <LinkCard
                    key={f.linkId}
                    kind={sec.kind}
                    to={f.artifact ? artifactDocUrl(f.artifact) : fileLinkUrl(f.linkId)}
                    state={{ from: SHARED_WITH_ME }}
                    name={f.name}
                    meta={t('filesPanel.sharedMeta', { name: f.sharedBy ?? t('filesPanel.formerMember'), date: formatShortDate(f.sharedAt, locale) })}
                    testId="shared-card"
                  />
                ))}
              </GridSection>
            ))}
          </GridSections>
        )}
        {items && items.length > 0 && layout === 'list' && (
          <ul data-testid="shared-files-list">
            {items.map((f) => (
              <ListRow
                key={f.linkId}
                to={f.artifact ? artifactDocUrl(f.artifact) : fileLinkUrl(f.linkId)}
                state={{ from: SHARED_WITH_ME }}
                icon={f.kind === 'folder' ? <Folder size={18} className="text-accent-text" aria-hidden /> : <FileKindIcon name={f.name} />}
                name={f.name}
                nameTitle={f.name}
                meta={t('filesPanel.sharedMeta', { name: f.sharedBy ?? t('filesPanel.formerMember'), date: formatShortDate(f.sharedAt, locale) })}
                scale="page"
                testId="shared-file"
                link={{ 'data-kind': f.kind ?? 'file' }}
                nameTestId="shared-file-name"
                metaTestId="shared-file-meta"
              />
            ))}
          </ul>
        )}
        {next && items && (
          <div ref={end} className="py-3">
            <Button className="w-full" busy={more} onClick={() => void readMore()} data-testid="shared-files-more">
              {t('common.loadMore')}
            </Button>
          </div>
        )}
      </div>
    </div>
  )
}
