// Share for one file (QA TC-3093, docs/DECISIONS.md "A member shares their own files"; plan
// docs/AGENTS/plan/20261115-1407-file-share-links.md "UI" 1): the file's owner (the team owner and admins for a team file)
// adds people and groups who may view it, Drive style, in as few parts as that takes. Opened from a file row's ⋯ in
// Files, the file panel's ⋯ (a phone) and the "Share…" of a Copy link toast; a phone gets the app's bottom sheet (ui.tsx
// Modal). Folders keep their own dialog (components/FolderAccess.tsx).
// The parts: the people-and-groups search of the other Share dialogs (components/ProjectParticipants.tsx; a member is
// offered only their own groups, never a guest), and one press saves the picks (PUT /api/files/shares add); "People with
// access": the owner, then each person or group with "Can view" and ✕ (asked first: "Remove access for Bob?"); a team
// file's one grey line that the folder's people open it too. Footer: Copy link and Share (with picks) or Done. Someone who
// may not share sees who has it, the reason in one grey line (naming the owner to ask), and Copy link; with an owner
// and sharing on, they press "Ask <owner> to share it", pick people and press "Ask <owner>" (the access request asked for
// them, QA TC-7230; the search shows only after that press, QA audit 12-02 B1); the file's owner keeps ✕ even then (the
// team's switch off, edit access lost: docs/decisions/20261116-ai-share-card-and-stop.md). Not here: general access, roles, notify,
// message. "Everyone on the team" (QA TC-3509) is the search's first option, with one line before the press that the
// whole team, also people who join later, will be able to open it. A refusal (403 not the owner or sharing off, 400, 429) says why in the server's words.
// A folder in the person's own files (folder sharing, docs/AGENTS/plan/20261116-1330-folder-share-web.md) opens this same
// dialog: the server's answer has kind 'folder', and
// FolderShareParts.tsx adds what a folder needs (what it holds, why it can't be shared, Paused + Resume, Stop sharing
// with Undo). A file or folder inside a shared folder lists the people of the folders above it ("through Work"), with no
// ✕ there. Taking people off is always the owner's, also while the team switch is off; it answers with Undo.
// A team file's list ends with its folder: "Everyone who can open <folder>", with how many where the caller may know it
// (GET /api/files/audience), so the list is never "only the owner" for a file 18 people open (QA audit 12-02 B1).
// An artifact's file (the server's answer has `artifact`; docs/design/artifacts.md §10.4, decision
// docs/decisions/20261209-artifacts-share.md): each row and the new picks get Can view / Can edit (a plain file never
// does), one grey line says what editors can do, and Copy link copies its /a/<id> page. A confidential artifact says it
// can't be shared and offers no search.
import { Folder, Users, X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { create } from 'zustand'
import { artifactDocUrl, type FileShareRow, type FileShares, type FolderAudience, type ProjectParticipant } from '@mycel/shared/api'
import { api, API, ApiError, errorText, isConnectionError } from '../lib/api'
import { artifactTitle } from '../lib/filesView'
import { useLocale, useT } from '../i18n'
import { usePeopleList } from '../store/people'
import { useMe } from '../store/session'
import { toast } from '../store/ui'
import { isGuestMe } from '../lib/guests'
import { fileSharesChanged } from '../store/live'
import { blockedKey, holdsText, keptText, removedToast } from './FolderShareParts'
import { Avatar } from './Avatar'
import { ListHeading, ListRow } from './list/List'
import { ParticipantPicker, participantKey, useParticipantOptions, type ParticipantOption } from './ProjectParticipants'
import { ShareCopyLink, useCopyLink, useTeamOrigin } from './ShareCopyLink'
import { useFolderName } from '../lib/folderLabels'
import { localLinkToast } from './LocalLinkNote'
import { EveryoneLine, useWithEveryone } from './ShareEveryone'
import { Button, ErrorNote, IconButton, Modal, Skeleton, menuOpener } from './ui'

/** The words of a refusal: the server's own (403, 400, 429), else "try again". */
function refusal(e: unknown, locale: ReturnType<typeof useLocale>, fallback: string): string {
  return e instanceof ApiError && !isConnectionError(e) && e.status < 500 ? errorText(e, locale, fallback) : fallback
}

/** The file's /f/<id> address on `origin` (the team origin: components/ShareCopyLink.tsx useTeamOrigin; made on first
 * use: POST /api/files/link). */
export async function fileLinkHref(path: string, origin = location.origin): Promise<string> {
  const r = await api.call(API.fileLink, { body: { path } })
  return `${origin}${r.url}`
}

/**
 * Copy link for a team file (not a folder): its /f/<id> link, and a toast true for the case. One's own personal file
 * not shared with anyone yet: only they can open it until they share it, with "Share…" to do that.
 */
export function useCopyTeamFileLink(o: { inDialog?: boolean } = {}) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  const origin = useTeamOrigin()
  const copy = useCopyLink()
  return async (path: string) => {
    const own = !!me && path.startsWith(`users/${me.user.id}/`)
    try {
      const [href, shares] = await Promise.all([fileLinkHref(path, origin), own ? api.call(API.fileShares, { query: { path } }) : Promise.resolve(null)])
      // refused by the browser: its own toast with the link, never "Link copied"
      if (!(await copy(href))) return
      // from the Share dialog: an address on this computer only says so here (components/LocalLinkNote.tsx localLinkToast)
      const local = o.inDialog ? localLinkToast(t, href) : {}
      if (shares && !shares.people.length) toast({ level: 'success', text: t('fileLink.copiedOnlyYou'), ms: 10_000, ...local, action: { label: t('fileLink.shareAction'), run: () => openFileShare(path) } })
      else toast({ level: 'success', text: t('fileLink.copied'), ...local })
    } catch (e) {
      toast({ level: 'error', text: refusal(e, locale, t('error.network')) })
    }
  }
}

/** a row's face: a person's picture (or letter), a group's mark */
const Face = ({ row }: { row: { subjectType: string; subjectId: string; name: string; avatarVersion?: number } }) =>
  row.subjectType === 'group' ? <Users /> : <Avatar user={{ id: row.subjectId, name: row.name, avatarVersion: row.avatarVersion }} size="fill" />

export function FileShareDialog({ path, onClose, returnTo }: { path: string; onClose: () => void; returnTo?: HTMLElement | null }) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()
  // a folder by the name the screens give it ("Company-wide", "My files"), never its name on disk ("shared": QA 12-03
  // NEW-B-5); a file keeps its own name, an artifact without its app extension (.tslides …: the name Drive shows)
  const folderName = useFolderName()
  const name = artifactTitle(folderName(path))
  const [shares, setShares] = useState<FileShares | null>(null)
  const [loadError, setLoadError] = useState<unknown>(null)
  const [picks, setPicks] = useState<ProjectParticipant[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const copyFileLink = useCopyTeamFileLink({ inDialog: true })
  const copyHref = useCopyLink()
  const origin = useTeamOrigin()
  // an artifact: the level new picks get (Can view by default), and a row whose level is being saved
  const [pickEdit, setPickEdit] = useState(false)
  const [leveling, setLeveling] = useState<string | null>(null)
  // someone who may not share it asks its owner: the search shows only after "Ask <owner> to share it" (QA audit 12-02
  // B1: a box that looked like ordinary sharing only sent a request)
  const [asking, setAsking] = useState(false)
  // a team file's folder: who opens it through that folder, as far as the caller may know (GET /api/files/audience:
  // a count only where they can write; never names). Null: not asked or not answered, the row says the folder alone
  const folderPath = path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : ''
  const [folderAud, setFolderAud] = useState<FolderAudience | null>(null)

  const load = useCallback(() => {
    setLoadError(null)
    api.call(API.fileShares, { query: { path } }).then(setShares, setLoadError)
  }, [path])
  useEffect(load, [load])
  const teamFile = !!shares?.teamFile && shares.kind !== 'folder'
  useEffect(() => {
    if (!teamFile || !folderPath) return
    let live = true
    api.call(API.folderAudience, { query: { path: folderPath } }).then((a) => { if (live) setFolderAud(a) }, () => {})
    return () => { live = false }
  }, [teamFile, folderPath])

  // the rows the server sent (a group I am not in, someone out of the directory) name themselves in the picker too
  const extra = useMemo<ParticipantOption[]>(() => (shares?.people ?? []).map((r) => ({ subjectType: r.subjectType, subjectId: r.subjectId, name: r.name, ...(r.title ? { title: r.title } : {}), ...(r.avatarVersion ? { avatarVersion: r.avatarVersion } : {}) })), [shares])
  // "Everyone on the team" first (QA TC-3509), then groups and people
  const options = useWithEveryone(useParticipantOptions(extra))
  // not offered: me, the owner, whoever has it already, and never a guest (the server refuses them)
  const people = usePeopleList()
  const exclude = useMemo(() => new Set([
    me ? `user:${me.user.id}` : '',
    shares?.owner ? `user:${shares.owner.id}` : '',
    ...(shares?.people ?? []).map(participantKey),
    ...(people ?? []).filter((p) => p.guest).map((p) => `user:${p.id}`),
  ].filter(Boolean)), [me, shares, people])

  const artifact = shares?.artifact
  /** Copy link: an artifact's /a/<id> page (the link page checks who opens it, like /f/<id>); any other file its /f/<id> */
  const copyLink = async (p: string) => {
    if (!artifact) return copyFileLink(p)
    if (await copyHref(`${origin}${artifactDocUrl(artifact.id)}`)) toast({ level: 'success', text: t('fileLink.copied') })
  }
  const share = async () => {
    if (!picks.length || busy) return
    setBusy(true)
    setError(null)
    try {
      const add = artifact ? picks.map((p) => ({ ...p, edit: pickEdit })) : picks
      const r = await api.call(API.putFileShares, { body: { path, add, remove: [] } })
      // (no toast: the new rows show in the list under the field)
      setShares(r)
      setPicks([])
      fileSharesChanged.emit()
    } catch (e) {
      setError(refusal(e, locale, t('chat.share.saveFailed')))
    } finally {
      setBusy(false)
    }
  }

  /** Someone who may not share it asks the owner to share it with the people picked (POST /api/files/shared/:id/ask-for,
   * the existing access request asked for other people; the owner answers in Activity). */
  const ask = async () => {
    if (!shares?.owner || !picks.length || busy) return
    setBusy(true)
    setError(null)
    try {
      const id = shares.link?.id ?? (await api.call(API.fileLink, { body: { path } })).id
      const r = await api.call(API.askFileShareFor, { params: { id }, body: { people: picks.filter((p) => p.subjectType === 'user').map((p) => p.subjectId) } })
      setPicks([])
      setAsking(false)
      toast({ level: 'success', text: r.asked || r.already ? t('fileShare.asked', { owner: shares.owner.name }) : t('fileShare.askedNone') })
    } catch (e) {
      setError(refusal(e, locale, t('chat.share.saveFailed')))
    } finally {
      setBusy(false)
    }
  }

  /** a removal or Stop took effect: the rows now, and Undo while the server offers it (10 minutes, files/share-undo.ts).
   * Neither asks first: the Undo puts back exactly who had it (docs/decisions/20261123-do-then-undo.md) */
  const removed = (r: FileShares, text: string) => {
    setShares(r)
    fileSharesChanged.emit()
    removedToast(t, locale, text, r.undo, (back) => setShares(back))
  }
  /** an artifact's row between Can view and Can edit (PUT levels) */
  const setLevel = async (row: FileShareRow, edit: boolean) => {
    if (!!row.edit === edit) return
    const key = participantKey(row)
    setLeveling(key)
    setError(null)
    try {
      setShares(await api.call(API.putFileShares, { body: { path, add: [], remove: [], levels: [{ subjectType: row.subjectType, subjectId: row.subjectId, edit }] } }))
      fileSharesChanged.emit()
    } catch (e) {
      setError(refusal(e, locale, t('chat.share.saveFailed')))
    } finally {
      setLeveling(null)
    }
  }
  const remove = async (row: FileShareRow) => {
    setError(null)
    try {
      const r = await api.call(API.putFileShares, { body: { path, add: [], remove: [{ subjectType: row.subjectType, subjectId: row.subjectId }] } })
      removed(r, t('fileShare.removed', { name: row.name }))
    } catch (e) {
      setError(refusal(e, locale, t('chat.share.saveFailed')))
    }
  }
  const stop = async () => {
    if (!shares || busy) return
    setBusy(true)
    setError(null)
    try {
      const r = await api.call(API.putFileShares, { body: { path, add: [], remove: [], stop: true } })
      // what stays shared on its own (files and folders inside) is said in the same toast, as the old question did
      const own = shares.ownShares && shares.ownShares.files + shares.ownShares.folders > 0 ? shares.ownShares : null
      removed(r, [t('fileShare.stopped', { name }), own ? t('fileShare.stopKeeps', { names: keptText(t, locale, own) }) : ''].filter(Boolean).join(' '))
    } catch (e) {
      setError(refusal(e, locale, t('chat.share.saveFailed')))
    } finally {
      setBusy(false)
    }
  }
  const resume = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      setShares(await api.call(API.putFileShares, { body: { path, add: [], remove: [], resume: true } }))
      fileSharesChanged.emit()
    } catch (e) {
      setError(refusal(e, locale, t('chat.share.saveFailed')))
    } finally {
      setBusy(false)
    }
  }

  const folder = shares?.kind === 'folder'
  const paused = !!shares?.paused
  const canShare = !!shares?.canShare && !paused && !shares?.artifact?.confidential
  // taking people off: whoever may share, and the file's owner always (the team's switch off, edit access lost, also
  // while paused); a team file's staff too
  const mayRemove = !!shares && (shares.canShare || shares.mine || !!shares.canStop)
  const blocked = shares?.blocked
  const ownerRow = shares?.owner
  // may not share, but can ask the file's owner to (a file with an owner, sharing not off, never a guest): people only
  const askable = !!shares && !shares.canShare && !shares.off && !shares.mine && !folder && !blocked && !!ownerRow && !isGuestMe(me)
  const askOptions = useMemo(() => options.filter((o) => o.subjectType === 'user'), [options])
  return (
    <Modal
      open
      onClose={onClose}
      returnTo={returnTo}
      width={480}
      title={<span className="block min-w-0 truncate" data-testid="file-share-title">{t('folderAccess.title', { name })}</span>}
      footer={
        <>
          {error && <p role="alert" className="mr-auto w-full text-sm break-keep text-danger" data-testid="file-share-error">{error}</p>}
          {/* a folder that can't be shared has no link (the server refuses one) */}
          {!blocked && <ShareCopyLink onCopy={() => void copyLink(path)} unsaved={picks.length > 0 && (canShare || askable) ? (canShare ? t('fileShare.share') : t('fileShare.askOwner', { owner: ownerRow?.name ?? '' })) : null} testId="file-share-copy-link" />}
          {folder && mayRemove && shares.people.length > 0 && !picks.length && (
            <Button variant="ghost-danger" busy={busy} onClick={() => void stop()} data-testid="file-share-stop">{t('fileShare.stop')}</Button>
          )}
          {canShare && picks.length > 0
            ? <Button variant="primary" busy={busy} onClick={() => void share()} data-testid="file-share-save">{t('fileShare.share')}</Button>
            : askable && picks.length > 0
              ? <Button variant="primary" busy={busy} onClick={() => void ask()} data-testid="file-share-ask">{t('fileShare.askOwner', { owner: ownerRow?.name ?? '' })}</Button>
              : <Button variant="primary" onClick={onClose} data-testid="file-share-done">{t('common.done')}</Button>}
        </>
      }
    >
      <div className="space-y-4" data-testid="file-share-dialog" data-path={path} data-kind={shares?.kind ?? 'file'}>
        {loadError ? <ErrorNote onRetry={load}>{errorText(loadError, locale, t('error.network'))}</ErrorNote> : null}
        {!shares && !loadError && <Skeleton lines={3} />}
        {/* a folder: what it holds, and that what is added later follows */}
        {folder && shares.holds && !blocked && (
          <p className="-mt-1 text-sm break-keep text-muted" data-testid="file-share-holds">{[holdsText(t, shares.holds), t('fileShare.folderLater')].join(' · ')}</p>
        )}
        {folder && blocked && <p className="text-sm break-keep text-muted" data-testid="file-share-blocked" data-block={blocked}>{t(blockedKey(blocked))}</p>}
        {folder && paused && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="file-share-paused">
            <p className="min-w-0 flex-1 text-sm break-keep text-ink">{t('fileShare.paused')}</p>
            <Button size="sm" busy={busy} onClick={() => void resume()} data-testid="file-share-resume">{t('fileShare.resume')}</Button>
          </div>
        )}
        {shares && canShare && (
          // the search's own words name it ("Add people or groups"): no label above it saying the same
          <ParticipantPicker options={options} value={picks} onChange={(v) => { setPicks(v); setError(null) }} placeholder={t('fileShare.add')} exclude={exclude} hideEmpty testId="file-share-picker" />
        )}
        {shares && canShare && artifact && picks.length > 0 && (
          <div className="flex flex-wrap items-center justify-end gap-2" data-testid="file-share-pick-level-row">
            <LevelSelect value={pickEdit} onChange={setPickEdit} label={t('fileShare.levelNew')} testId="file-share-pick-level" />
          </div>
        )}
        {shares && canShare && <EveryoneLine picks={picks} folder={folder} testId="file-share-everyone-line" />}
        {/* an artifact: what an editor can do, and what they never see (§10.4) */}
        {artifact && !artifact.confidential && <p className="text-sm break-keep text-muted" data-testid="file-share-artifact-note">{t('fileShare.artifactNote')}</p>}
        {artifact?.confidential && <p className="text-sm break-keep text-muted" data-testid="file-share-confidential">{t('fileShare.artifactConfidential')}</p>}
        {folder && shares.wideSavesOn && !blocked && <p className="text-sm break-keep text-muted" data-testid="file-share-wide-saves">{t('fileShare.wideSaves')}</p>}
        {shares && (
          <section aria-labelledby="file-share-with">
            <ListHeading id="file-share-with" className="mb-1">{t('fileShare.withAccess')}</ListHeading>
            <ul className="-mx-3" data-testid="file-share-people">
              {ownerRow && (
                <ListRow face icon={<Face row={{ subjectType: 'user', subjectId: ownerRow.id, name: ownerRow.name }} />} name={ownerRow.name} tag={t('fileShare.owner')} li={{ 'data-testid': 'file-share-owner' }}
                  // the rows below have ✕: an unseen one here keeps "Owner" at the edge "Can view" ends at
                  // no-tooltip: an invisible spacer, never focused or pressed
                  actions={mayRemove && shares.people.length ? <span className="invisible" aria-hidden><IconButton label="" tip={false} tabIndex={-1} className="touch-hit shrink-0"><X size={14} /></IconButton></span> : undefined} />
              )}
              {shares.people.map((row) => (
                <ListRow
                  key={participantKey(row)}
                  face
                  icon={<Face row={row} />}
                  name={row.name}
                  meta={row.inactive ? t('fileShare.inactive') : row.title || undefined}
                  tag={artifact && canShare ? undefined : t(row.edit ? 'fileShare.canEdit' : 'fileShare.canView')}
                  li={{ 'data-testid': `file-share-row-${row.subjectType}-${row.subjectId}`, 'data-level': row.edit ? 'edit' : 'view' }}
                  end={artifact && canShare ? (
                    <LevelSelect value={!!row.edit} busy={leveling === participantKey(row)} onChange={(v) => void setLevel(row, v)} label={t('fileShare.levelFor', { name: row.name })} testId={`file-share-level-${row.subjectType}-${row.subjectId}`} />
                  ) : undefined}
                  actions={mayRemove ? (
                    <IconButton label={t('fileShare.removeLabel', { name: row.name })} onClick={() => void remove(row)} className="touch-hit shrink-0" data-testid={`file-share-remove-${row.subjectType}-${row.subjectId}`}>
                      <X size={14} aria-hidden />
                    </IconButton>
                  ) : undefined}
                />
              ))}
              {/* the people of the shared folders above it: they open it through that folder (changed there, no ✕) */}
              {(shares.through ?? []).flatMap((f) => f.people.map((row) => (
                <ListRow
                  key={`${f.path}:${participantKey(row)}`}
                  face
                  icon={<Face row={row} />}
                  name={row.name}
                  meta={t('fileShare.through', { folder: folderName(f.path) })}
                  tag={t('fileShare.canView')}
                  li={{ 'data-testid': `file-share-through-${row.subjectType}-${row.subjectId}` }}
                  // no-tooltip: an invisible spacer (the rows with ✕ above end at the same edge), never focused or pressed
                  actions={mayRemove && shares.people.length ? <span className="invisible" aria-hidden><IconButton label="" tip={false} tabIndex={-1} className="touch-hit shrink-0"><X size={14} /></IconButton></span> : undefined}
                />
              )))}
              {/* a team file: everyone who opens its folder opens it too, one row (QA audit 12-02 B1: the list said "only
                  the owner" while 18 people open it); the count where the caller may know it */}
              {teamFile && folderPath && (
                <ListRow
                  face
                  icon={<Folder />}
                  name={t('fileShare.folderRow', { folder: folderName(folderPath) })}
                  meta={folderAud?.everyone ? t('fileShare.folderRowTeam') : folderAud?.people ? t('fileShare.folderRowCount', { n: folderAud.people }) : undefined}
                  li={{ 'data-testid': 'file-share-folder-row' }}
                  // no-tooltip: an invisible spacer (the rows with ✕ above end at the same edge), never focused or pressed
                  actions={mayRemove && shares.people.length ? <span className="invisible" aria-hidden><IconButton label="" tip={false} tabIndex={-1} className="touch-hit shrink-0"><X size={14} /></IconButton></span> : undefined}
                />
              )}
            </ul>
            {/* a team folder, or a team file at the top of the tree (no folder row): the old line says it */}
            {shares.teamFile && (folder || !folderPath) && <p className="mt-2 text-sm break-keep text-muted" data-testid="file-share-folder-too">{t('fileShare.folderToo')}</p>}
          </section>
        )}
        {shares && !shares.canShare && !blocked && (
          <p className="text-sm break-keep text-muted" data-testid="file-share-why">
            {shares.off ? t(folder ? 'fileShare.offFolder' : 'fileShare.off') : askable ? t('fileShare.ownerOnlyAsk', { owner: ownerRow?.name ?? '' }) : ownerRow && !shares.mine ? t('fileShare.ownerOnlyNamed', { owner: ownerRow.name }) : t('fileShare.ownerOnly')}
          </p>
        )}
        {askable && !asking && (
          <Button size="sm" onClick={() => setAsking(true)} data-testid="file-share-ask-start">{t('fileShare.askStart', { owner: ownerRow?.name ?? '' })}</Button>
        )}
        {askable && asking && (
          <ParticipantPicker options={askOptions} value={picks} onChange={(v) => { setPicks(v); setError(null) }} placeholder={t('fileShare.askWho', { owner: ownerRow?.name ?? '' })} exclude={exclude} hideEmpty testId="file-share-ask-picker" />
        )}
      </div>
    </Modal>
  )
}

/** An artifact grant's level: Can view or Can edit (a native select: the phone's own picker, the keyboard as everywhere). */
function LevelSelect({ value, onChange, label, busy, testId }: { value: boolean; onChange: (edit: boolean) => void; label: string; busy?: boolean; testId: string }) {
  const t = useT()
  return (
    <select aria-label={label} className="ml-auto h-8 w-auto max-w-36 shrink-0 self-center rounded-lg border border-field-border bg-surface py-0 pr-7 pl-2.5 text-sm text-ink outline-none transition focus:border-accent focus:ring-1 focus:ring-accent disabled:opacity-60 max-md:min-h-11" value={value ? 'edit' : 'view'} disabled={busy} onChange={(e) => onChange(e.target.value === 'edit')} data-testid={testId}>
      <option value="view">{t('fileShare.canView')}</option>
      <option value="edit">{t('fileShare.canEdit')}</option>
    </select>
  )
}

/** One Share dialog for the app (FileShareHost, App.tsx), opened from anywhere: a Files row, the file panel, a toast. */
type Target = { path: string; seq: number; returnTo: HTMLElement | null }
const useFileShareHost = create<{ open: Target | null; seq: number }>(() => ({ open: null, seq: 0 }))
export const openFileShare = (path: string) => {
  const active = typeof document === 'undefined' ? null : document.activeElement
  const returnTo = menuOpener() ?? (active instanceof HTMLElement && active !== document.body ? active : null)
  useFileShareHost.setState((s) => ({ open: { path, seq: s.seq + 1, returnTo }, seq: s.seq + 1 }))
}

export function FileShareHost() {
  const open = useFileShareHost((s) => s.open)
  if (!open) return null
  return <FileShareDialog key={open.seq} path={open.path} returnTo={open.returnTo} onClose={() => useFileShareHost.setState({ open: null })} />
}
