// The whole-folder Version history of a synced folder (Files › a folder's menu › Version history; plan "Whole-project
// history and restore (web)", PR 3; docs/decisions/20261203-folder-history.md). The same words and dialog style as a
// file's history (pages/Files.tsx HistoryModal). Server: shared/src/api/sync-history.ts.
//
// - One row per point, newest first: one plain sentence (who, names as they are now, "Former member" for a deleted
//   account; what they did; how many files, left out when none the person can see), and when. A row opens to its file
//   names.
// - A person who can change the folder gets one action per row, "Restore the folder to this point", confirmed first, and
//   "Start the history again" (the way out when the history is full), confirmed first and saying what it removes.
//   A person who can only read sees the list only.
// - Media are not in the history: the dialog says "Videos and pictures stay as they are."
import { ArchiveRestore, ChevronDown, ChevronRight, RotateCcw } from 'lucide-react'
import { useEffect, useState } from 'react'
import { type Locale, type SyncFolder, type SyncHistory, type SyncPerson, type SyncPoint, type SyncPointFiles } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { formatDateTime, formatSize, intlTag } from '../lib/format'
import { baseName } from '../lib/paths'
import { useLocale, useT } from '../i18n'
import { toast } from '../store/ui'
import { destructive } from '../lib/destructive'
import { Badge, Button, ErrorNote, Modal, Skeleton } from './ui'
import clsx from 'clsx'
import { Link } from 'react-router-dom'

type T = ReturnType<typeof useT>

/** Only a folder the server keeps the history of (mode 'trina') shows Version history; GitHub mode (later) does not. */
export function folderHistoryOf(folders: readonly SyncFolder[] | null, path: string): SyncFolder | null {
  const nfc = path.normalize('NFC')
  return folders?.find((f) => f.mode === 'trina' && f.folder.normalize('NFC') === nfc) ?? null
}

/** The chat that manages who can open `path` (a chat's synced folder, or a folder inside it), or null. */
export function chatManagedOf(folders: readonly SyncFolder[] | null, path: string): SyncFolder['chat'] | null {
  const nfc = path.normalize('NFC')
  const f = folders?.find((x) => x.chat && (nfc === x.folder.normalize('NFC') || nfc.startsWith(x.folder.normalize('NFC') + '/')))
  return f?.chat ?? null
}

/** The GitHub-mode project folder that holds `path` (the folder or inside it), or null. */
export function githubManagedOf(folders: readonly SyncFolder[] | null, path: string): SyncFolder | null {
  const nfc = path.normalize('NFC')
  return folders?.find((x) => x.mode === 'github' && (nfc === x.folder.normalize('NFC') || nfc.startsWith(x.folder.normalize('NFC') + '/'))) ?? null
}

/** One quiet line inside a GitHub-mode project folder (docs/decisions/20261205-folder-sync-github.md): changes here reach
 * no computer. The repository's name only for the person who set it and admins; others are told whom to ask. */
export function GitHubManagedLine({ folder, className }: { folder: SyncFolder; className?: string }) {
  const t = useT()
  const g = folder.github
  const more = g?.repo ? t('files.githubRepo', { repo: g.repo }) : g?.linker ? t('files.githubAsk', { name: g.linker }) : t('files.githubAskEditor')
  return (
    <p className={clsx('rounded-md bg-subtle px-3 py-2 text-sm text-muted break-words', className)} data-testid="files-github-managed">
      {t('files.githubManaged')} {more}
    </p>
  )
}

/** One quiet line inside a chat's synced folder whose access the chat manages (docs/decisions/20261205-folder-sync-solo.md): who can open it follows the chat, with a link to the chat. Also the whole of Admin › Folder permissions for
 * that folder (nothing there can change it). */
export function ChatManagedLine({ chat, className }: { chat: NonNullable<SyncFolder['chat']>; className?: string }) {
  const t = useT()
  const title = chat.title.trim() || t('chat.untitled')
  return (
    <p className={clsx('flex flex-wrap items-baseline gap-x-2 gap-y-1 rounded-md bg-subtle px-3 py-2 text-sm text-muted', className)} data-testid="files-chat-managed">
      <span className="min-w-0 break-words">{t('files.chatManaged', { chat: title })}</span>
      {/* phones: the link's text is about 20 px high; its tap area reaches past it as the Files chip's does (a tap just
          above or below the words opened nothing at 390 px, QA 2026-12-06) */}
      <Link to={`/c/${chat.chatId}`} className="relative shrink-0 font-medium text-ink underline decoration-line-strong underline-offset-4 hover:text-accent max-md:after:absolute max-md:after:-inset-x-2 max-md:after:-inset-y-3 max-md:after:content-['']" data-testid="files-chat-managed-open">{t('files.chatManagedOpen')}</Link>
    </p>
  )
}

/** The synced folders the person can open (read again when the Files screen opens). */
export function useSyncFolders(): SyncFolder[] | null {
  const [folders, setFolders] = useState<SyncFolder[] | null>(null)
  useEffect(() => {
    let live = true
    // an older server (404) or a guest (403): no synced folders, no menu item
    api.call(API.syncFolders, {}).then((r) => live && setFolders(r.folders), () => live && setFolders([]))
    return () => { live = false }
  }, [])
  return folders
}

const personName = (p: SyncPerson, t: T) => p.name ?? t('folderHistory.former')
function names(people: readonly SyncPerson[], locale: Locale, t: T): string {
  if (!people.length) return t('folderHistory.team')
  const list = people.map((p) => personName(p, t))
  try { return new Intl.ListFormat(intlTag(locale) ?? locale, { type: 'conjunction' }).format(list) } catch { return list.join(', ') }
}

/** The plain sentence of a point: "Dion changed 3 files on their computer", "Dion sent the folder for the first time
 * (5 files)", "Dion and Raka combined two versions", "Dion restored the folder to today 14:02", ... The count is part of
 * the sentence, and left out when the point changed no file the person can see (never "0 files"). */
export function pointText(p: SyncPoint, locale: Locale, t: T): string {
  const who = names(p.people, locale, t)
  const n = p.files
  if (p.kind === 'merge') return t('folderHistory.merge', { names: who })
  if (p.kind === 'restore') return t('folderHistory.restore', { name: who, time: formatDateTime(p.restoredTo ?? p.at, locale) })
  if (p.kind === 'restart') return t('folderHistory.restart', { name: who })
  if (p.kind === 'removed') return t('folderHistory.removed')
  if (p.kind === 'team') {
    if (!p.people.length) return n ? t('folderHistory.teamAnon', { n }) : t('folderHistory.teamAnonNoCount')
    return n ? t('folderHistory.teamBy', { name: who, n }) : t('folderHistory.teamByNoCount', { name: who })
  }
  // a computer's send (and any kind a newer server adds: the person and the count, as a computer's)
  if (p.first) return n ? t('folderHistory.first', { name: who, n }) : t('folderHistory.firstNoCount', { name: who })
  return n ? t('folderHistory.computer', { name: who, n }) : t('folderHistory.computerNoCount', { name: who })
}

/** A point of a computer's or the team's change that changed no file the person can see: a send whose changes only wait
 * to be combined (a conflict with the team's), so the point itself is empty. Labelled, not "0 files" (a first send has
 * nothing to wait for). */
export const waitingPoint = (p: SyncPoint): boolean => p.files === 0 && !p.first && (p.kind === 'computer' || p.kind === 'team')

export function FolderHistoryModal({ syncId, path, onClose, onRestored }: { syncId: string; path: string; onClose: () => void; onRestored: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [data, setData] = useState<SyncHistory | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [open, setOpen] = useState<string | null>(null)
  const [opened, setOpened] = useState<Record<string, SyncPointFiles['files'] | 'error'>>({})
  const load = (offset = 0) =>
    api.call(API.syncHistory, { params: { id: syncId }, query: { offset, limit: 30 } }).then(
      (r) => setData((d) => (offset && d ? { ...r, points: [...d.points, ...r.points] } : r)),
      (e) => setError(errorText(e, locale, t('error.network'))),
    )
  useEffect(() => {
    void load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [syncId])
  const toggle = (p: SyncPoint) => {
    setOpen((o) => (o === p.commit ? null : p.commit))
    if (opened[p.commit]) return
    api.call(API.syncPoint, { params: { id: syncId, commit: p.commit } }).then(
      (r) => setOpened((o) => ({ ...o, [p.commit]: r.files })),
      () => setOpened((o) => ({ ...o, [p.commit]: 'error' })),
    )
  }
  // restore and start again go through lib/destructive.ts (one confirm call for the app): restore asks first and its
  // toast offers Undo (a restore of the point it replaced); start again asks first and cannot be undone
  const restore = async (p: SyncPoint) => {
    const time = formatDateTime(p.at, locale)
    const before = data?.points[0]?.commit ?? null
    const to = (commit: string) => api.call(API.syncRestore, { params: { id: syncId }, body: { commit } })
    // the list read again from the top, and no row left open on files it no longer has (it showed an empty skeleton)
    const after = async () => { onRestored(); setOpen(null); setOpened({}); await load() }
    setBusy(p.commit)
    try {
      await destructive({
        confirm: { title: t('folderHistory.restoreTitle', { time }), body: t('folderHistory.restoreBody'), confirm: t('folderHistory.restoreConfirm') },
        run: async () => { const r = await to(p.commit); await after(); return r },
        done: () => ({ level: 'success', text: t('folderHistory.restored', { time }), ...(before ? { undo: async () => { await to(before); await after() } } : {}) }),
      })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setBusy(null)
    }
  }
  const restart = async () => {
    setBusy('restart')
    try {
      await destructive({
        confirm: { title: t('folderHistory.restartTitle'), body: t('folderHistory.restartBody'), confirm: t('folderHistory.restartConfirm') },
        run: async () => { const r = await api.call(API.syncRestart, { params: { id: syncId } }); setOpen(null); setOpened({}); await load(); return r },
        done: () => ({ level: 'success', text: t('folderHistory.restarted') }),
      })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setBusy(null)
    }
  }
  const full = !!data && data.bytes >= data.maxBytes
  const last = data?.points.at(-1)
  return (
    <Modal open onClose={onClose} title={t('files.historyOf', { name: baseName(path) })} size="list">
      {error && <ErrorNote>{error}</ErrorNote>}
      {!data && !error && <Skeleton lines={4} />}
      {data && (
        <>
          <p className="mb-2 text-sm text-muted" data-testid="folder-history-media">{t('folderHistory.media')}</p>
          {data.removedAt && <p className="mb-2 text-sm text-muted" data-testid="folder-history-removed">{t('folderHistory.removedNote')}</p>}
          {!data.points.length && <p className="text-sm text-muted">{t('files.noHistory')}</p>}
          <ul className="divide-y divide-line" data-testid="folder-history-list">
            {data.points.map((p, i) => {
              const files = opened[p.commit]
              return (
                <li key={p.commit} className="py-2.5 text-sm" data-kind={p.kind} data-testid="folder-history-point">
                  <div className="flex flex-wrap items-center gap-2">
                    <button type="button" className="flex min-w-0 flex-1 items-start gap-1 text-left" aria-expanded={open === p.commit} onClick={() => toggle(p)} data-testid="folder-history-open">
                      {open === p.commit ? <ChevronDown size={14} className="mt-0.5 shrink-0" aria-hidden /> : <ChevronRight size={14} className="mt-0.5 shrink-0" aria-hidden />}
                      <span className="min-w-0">
                        <span className="block" data-testid="folder-history-who">{pointText(p, locale, t)}</span>
                        {/* a phone: when, under who (a computer: its own column, below) */}
                        <span className="block text-xs text-faint sm:hidden">
                          {waitingPoint(p) && <><span data-testid="folder-history-waiting">{t('folderHistory.waiting')}</span> · </>}{formatDateTime(p.at, locale)}
                        </span>
                      </span>
                    </button>
                    {/* a computer: when, in a right-aligned column of its own before the button (owner 12-12: the
                        sentences on one line in the wide list dialog) */}
                    <span className="shrink-0 text-right text-xs text-faint tabular-nums max-sm:hidden sm:w-36" data-testid="folder-history-when">
                      {waitingPoint(p) && <>{t('folderHistory.waiting')} · </>}{formatDateTime(p.at, locale)}
                    </span>
                    {i === 0 ? (
                      <Badge tone="neutral">{t('files.currentVersion')}</Badge>
                    ) : (
                      data.canRestore && (
                        // the short word everywhere (the row says which point; as the projects trash and skill versions),
                        // the whole action for a screen reader
                        <Button size="sm" busy={busy === p.commit} disabled={!!busy} onClick={() => void restore(p)} aria-label={t('folderHistory.restoreAction')} data-testid="folder-history-restore">
                          <ArchiveRestore size={14} aria-hidden />
                          {t('folderHistory.restoreShort')}
                        </Button>
                      )
                    )}
                  </div>
                  {open === p.commit && (
                    <div className="mt-1 pl-5 text-xs text-muted" data-testid="folder-history-files">
                      {files === 'error' ? t('error.network') : !files ? <Skeleton lines={1} /> : !files.length ? t('folderHistory.noFiles') : (
                        <ul>
                          {files.map((f) => (
                            <li key={f.path} className="break-all" data-change={f.change}>{t(`folderHistory.change.${f.change}`)} · {f.path}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
          {data.more && (
            <Button size="sm" variant="ghost" className="mt-2" onClick={() => void load(data.points.length)} data-testid="folder-history-more">{t('common.loadMore')}</Button>
          )}
          {!data.more && last?.kind === 'restart' && <p className="mt-2 text-xs text-faint" data-testid="folder-history-earlier-gone">{t('folderHistory.earlierGone')}</p>}
          <section className="mt-4 border-t border-line pt-3">
            <p className="text-xs text-muted" data-testid="folder-history-size">{t('folderHistory.size', { size: formatSize(data.bytes, locale), max: formatSize(data.maxBytes, locale) })}</p>
            {full && <p className="mt-1 text-xs text-warn" data-testid="folder-history-full">{t('folderHistory.full')}</p>}
            {data.canRestore && (
              <Button size="sm" variant="ghost" className="mt-2" busy={busy === 'restart'} disabled={!!busy} onClick={() => void restart()} data-testid="folder-history-restart">
                <RotateCcw size={14} aria-hidden /> {t('folderHistory.restartAction')}
              </Button>
            )}
          </section>
        </>
      )}
    </Modal>
  )
}
