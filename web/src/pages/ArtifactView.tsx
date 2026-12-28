// /a/:id — an artifact made from a template, full screen (docs/design/artifacts.md §10.5; decision
// docs/decisions/20261209-artifacts-viewer.md). No side bar and no source chat beside it.
// - Header: ← back, the title and kind, ‹ v3 / 5 › (the version shown), Download ▾ (the formats the server offers for
//   it, meta.exports: PowerPoint, PDF, Word for documents with a writer; the version shown is downloaded. The server
//   builds the file, so the button says "Preparing…" until it arrives; a failure is a toast. None offered: disabled
//   with a hint), History (a side column on a computer, open by default; a bottom sheet on a phone), Share and
//   사본 만들기 (decision docs/decisions/20261209-artifacts-share.md). Share opens the file's Share dialog (can view /
//   can edit per person or group, Copy link /a/<id>) for someone the folder rules let read it; someone it was shared
//   with gets Copy link there instead (the dialog works on a path they never see). 사본 만들기 copies the version
//   shown into their own My files › Artifacts and offers to open it.
// - Body: the version's pages (GET /api/artifact-docs/:id/pages), drawn by the server from the checked content as
//   static HTML, shown one at a time in the sandbox frame (the receiver /sandbox/frame; a confidential artifact outside
//   the desktop app in the static frame, lib/artifacts.ts frameRunsScripts). Slides fit the frame (16:9, centred); a
//   document or dashboard scrolls. ‹ 3 / 8 ›, ← → PageUp PageDown Home End, and on slides a swipe or a click on the
//   left or right third (a layer over the frame takes them: the page has no script and nothing to click).
// - History: newest first, "v4 · 김지민 · '표를 차트로' · 2시간 전" (the request only where the server allows it), the
//   version shown marked, Restore on older kept versions for someone who may write the file. Restore is one press
//   with Undo in the toast (docs/decisions/20261123-do-then-undo.md); the view then follows the newest.
// - 수정 요청 (docs/design/artifacts.md §7, §10.5; decision docs/decisions/20261209-artifacts-ai-edit.md): for someone who
//   may change it (the owner, a folder writer, an edit grant; never a viewer), the request box above the history on a
//   computer, a 수정 요청 button and bottom sheet on a phone (components/ArtifactEditBox.tsx). While a request runs or
//   waits, the page asks every 1.5 s; when one ends, the newest version appears (unless an older one is being looked at).
// - A free-form artifact (kind page, PR 13; docs/decisions/20261209-artifacts-freeform.md): /pages gives its source,
//   which components/FreeFormFrame.tsx runs in the sandbox frame as the chat panel runs a page, with the brand's base
//   colours and font; Download gives the version shown as an HTML file. History, restore, Share and copy as above.
// - 직접 수정 (phase 2; docs/decisions/20261214-artifacts-direct-edit.md): on a document, for someone who may change it,
//   Edit in the header turns the page into its text fields (components/DocTextEditor.tsx) on the newest version; Save
//   (or Ctrl/Cmd+S) makes the next version, Cancel leaves. While in it the page holds the artifact (renewed every 20 s):
//   AI edits wait, an AI edit already running shows and Save waits for it. A Save on an old version is refused
//   ("changed meanwhile") and the person copies their text before loading the new one. Cancel or Back with typed text
//   leaves at once with Undo in the toast, which brings the edit mode back with the text (docs/decisions/
//   20261123-do-then-undo.md); closing or reloading the tab gets the browser's own "leave this page?".
// - 템플릿으로 저장 (phase 2, decision docs/decisions/20261214-artifacts-team-templates.md): for someone the server offers it
//   (meta.saveAsTemplate: edit on it, not a page, not confidential), components/artifacts/SaveTemplateDialog.tsx.
// - Comments (docs/decisions/20261214-artifacts-comments.md; components/ArtifactComments.tsx): a Comments button with the
//   open comments' count in the header; on a computer a tab beside History in the side column, on a phone a bottom
//   sheet. A slide with open comments shows a marker with their count (a press opens them). /a/<id>?comment=<cid> (an
//   Activity mention) opens the comments at that one, on its version and slide.
// - A dashboard bound to a sheet in Drive (phase 2; docs/decisions/20261214-artifacts-sheet-dashboards.md): /pages draws
//   the newest version with the sheet's values now, read with the viewer's own rights, and says so in `data`. A line
//   above the page: "Updated 14:02 from Sales 2026.xlsx" with Refresh (reads again), or, where the viewer cannot open
//   the sheet, a quiet note (never the file's name): those tiles show no values (`hidden`: the sheet is narrower than
//   the dashboard's readers), or the values saved on <date>.
// Someone who cannot open it, and an unknown id, get one "not found" card (the server's 404 says nothing more), with
// Request access: the server answers it the same for both, and the request names only the link. One in the trash says
// so, with the way to Files › Trash, only to someone the server says may see it there.
import clsx from 'clsx'
import { ArrowLeft, ChevronDown, ChevronLeft, ChevronRight, CodeXml, Copy, Download, FileText, History, LayoutDashboard, LayoutTemplate, Link2, MessageSquare, Presentation, RefreshCw, RotateCcw, Share2, Sparkles, Table2, Trash2, X, PencilLine } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { artifactDocUrl, type ArtifactDocBoundData, type ArtifactDocEdit, type ArtifactDocTextBlock, type ArtifactDocTextProblem, type ArtifactDocExport, type ArtifactDocKind, type ArtifactDocMeta, type ArtifactDocPages, type ArtifactDocVersion } from '@mycel/shared/api'
import { api, API, errorText, isApiError, saveBlob } from '../lib/api'
import { DownloadNotice, readWithProgress } from '../lib/downloadNotice'
import { wrapHtml, frameRunsScripts } from '../lib/artifacts'
import { isDesktop } from '../lib/desktop'
import { useFrameFiles } from '../lib/useFrameFiles'
import { formatMonthDay, formatRelative, formatTime } from '../lib/format'
import { useGoBack } from '../lib/back'
import { changedFields, changedText, EXPORT_LABEL, exportErrorKey, exportFileName, exportItems, fieldValues, historyWhat, KIND_LABEL, pageForKey } from '../lib/artifactDocs'
import { useLocale, useT } from '../i18n'
import { toast } from '../store/ui'
import SandboxFrame, { StaticFrame } from '../components/SandboxFrame'
import FreeFormFrame, { freeFormDownload } from '../components/FreeFormFrame'
import { Tooltip } from '../components/Tooltip'
import { openFileShare } from '../components/FileShareDialog'
import { useCopyLink, useTeamOrigin } from '../components/ShareCopyLink'
import { ArtifactEditBox } from '../components/ArtifactEditBox'
import { DocTextEditor } from '../components/DocTextEditor'
import { ArtifactComments, marksOf, type CommentsState } from '../components/ArtifactComments'
import { useMe } from '../store/session'
import { MenuButton, type MenuItem } from '../components/rooms/MenuButton'
import { SaveTemplateDialog } from '../components/artifacts/SaveTemplateDialog'
import { Button, buttonClass, EmptyState, IconButton, PreviewLoading, useFocusTrap, useMediaQuery, WaitLine } from '../components/ui'

const KIND_ICON: Record<ArtifactDocKind, typeof Presentation> = { slides: Presentation, document: FileText, dashboard: LayoutDashboard, page: CodeXml }

export default function ArtifactView() {
  const { id = '' } = useParams()
  const t = useT()
  const locale = useLocale()
  const wide = useMediaQuery('(min-width: 768px)')
  const goBackNow = useGoBack('/files')
  const [meta, setMeta] = useState<ArtifactDocMeta | null>(null)
  const [versions, setVersions] = useState<ArtifactDocVersion[] | null>(null)
  // not found; 'trashed': it is in the trash, and this person may see it there (the server says so only to them)
  const [missing, setMissing] = useState<false | 'gone' | 'trashed'>(false)
  const [failed, setFailed] = useState<string | null>(null)
  // the version shown (null: the newest)
  const [picked, setPicked] = useState<number | null>(null)
  const [historyOpen, setHistoryOpen] = useState<boolean | null>(null)
  const [restoring, setRestoring] = useState<number | null>(null)
  const [copying, setCopying] = useState(false)
  const [savingTemplate, setSavingTemplate] = useState(false)
  // Request access on the 404 card: null not asked, else when (the server's answer is the same for any id)
  const [asked, setAsked] = useState<string | null>(null)
  const [asking, setAsking] = useState(false)
  // the request box's AI edits (running, waiting, the caller's own last ones) and the phone's 수정 요청 sheet
  const [edits, setEdits] = useState<ArtifactDocEdit[]>([])
  const [sending, setSending] = useState(false)
  const [editOpen, setEditOpen] = useState(false)
  const navigate = useNavigate()
  const copyHref = useCopyLink()
  const origin = useTeamOrigin()
  const exporter = useArtifactExport(id)
  // comments: the side column's tab (computer) or the sheet (phone), the page shown (lifted from Pages: a comment is
  // anchored to it), and a comment an Activity link asks for
  const meId = useMe()?.user.id ?? ''
  const [search, setSearch] = useSearchParams()
  const focusComment = search.get('comment')
  const [side, setSide] = useState<'history' | 'comments'>(focusComment ? 'comments' : 'history')
  const [commentsOpen, setCommentsOpen] = useState(!!focusComment)
  const [comments, setComments] = useState<CommentsState | null>(null)
  const [pageAt, setPageAt] = useState(0)

  // the artifact the page shows now: a late answer for another id (/a/x, then quickly /a/y) is dropped
  const current = useRef(id)
  current.current = id
  const load = useCallback(async () => {
    try {
      // the artifact first: someone who cannot open it (404) gets the card, and nothing more is asked for it
      const m = await api.call(API.getArtifactDoc, { params: { id } })
      if (current.current !== id) return null
      const [v, e] = await Promise.all([api.call(API.listArtifactDocVersions, { params: { id } }), api.call(API.listArtifactDocEdits, { params: { id } }).catch(() => null)])
      if (current.current !== id) return null
      setMeta(m)
      setVersions(v.items)
      if (e) setEdits(e.items)
      setMissing(false)
      setFailed(null)
      return m
    } catch (e) {
      if (current.current !== id) return null
      if (isApiError(e, 'not_found')) setMissing(e.body.params?.reason === 'trashed' ? 'trashed' : 'gone')
      else setFailed(errorText(e, locale, t('error.network')))
      return null
    }
  }, [id, locale, t])
  useEffect(() => { setMeta(null); setVersions(null); setMissing(false); setFailed(null); setPicked(null); setAsked(null); setEdits([]); setEditOpen(false); setComments(null); setPageAt(0); void load() }, [load])

  // 직접 수정: the edit mode of a document (see the header)
  const refreshAfterEdit = useCallback(async () => { setPicked(null); await load() }, [load])
  const direct = useDirectEdit(id, refreshAfterEdit)
  const goBack = () => { direct.leave(); goBackNow() }

  // while a request runs or waits: ask again every 1.5 s; one that ended brings the newest version (and my own says so)
  const active = edits.filter((e) => e.status === 'running' || e.status === 'queued')
  const activeKey = active.map((e) => `${e.id}:${e.status}`).join()
  useEffect(() => {
    if (!activeKey) return
    const was = new Set(activeKey.split(',').map((k) => k.split(':')[0]!))
    // one look at a time: a slow answer never stacks up, and load() runs once for an ended request
    let busy = false
    const timer = window.setInterval(async () => {
      if (busy) return
      busy = true
      try { await look() } finally { busy = false }
    }, 1500)
    const look = async () => {
      let next
      try { next = await api.call(API.listArtifactDocEdits, { params: { id } }) } catch (e) {
        // no longer open to them (unshared, trashed): stop asking, and show what the page says now
        if (isApiError(e, 'not_found') && current.current === id) { setEdits([]); await load() }
        return
      }
      if (current.current !== id) return
      const still = new Set(next.items.filter((e) => e.status === 'running' || e.status === 'queued').map((e) => e.id))
      const ended = [...was].filter((x) => !still.has(x))
      setEdits(next.items)
      if (!ended.length) return
      await load()
      const mineDone = next.items.find((e) => e.mine && e.status === 'done' && ended.includes(e.id))
      if (mineDone?.version) toast({ level: 'success', text: t('artifactDoc.edit.saved', { v: mineDone.version }) })
    }
    return () => window.clearInterval(timer)
  }, [activeKey, id, load, t])

  /** 수정 요청: the AI changes it as the caller (§7); true when it was queued */
  const sendEdit = async (request: string): Promise<boolean> => {
    if (sending) return false
    setSending(true)
    try {
      const r = await api.call(API.startArtifactDocEdit, { params: { id }, body: { request } })
      setEdits((list) => [r.edit, ...list.filter((e) => e.id !== r.edit.id)].sort((a, b) => rank(a) - rank(b)))
      return true
    } catch (e) {
      const reason = isApiError(e, 'conflict') || isApiError(e, 'forbidden') ? e.body.params?.reason : undefined
      const text = isApiError(e, 'rate_limited') ? t('artifactDoc.edit.limited')
        : reason === 'queue_full' ? t('artifactDoc.edit.queueFull')
        : reason === 'no_ai' ? t('artifactDoc.edit.noAi')
        : reason === 'artifact_confidential' ? t('artifactDoc.edit.confidential')
        : reason === 'outside' ? t('artifactDoc.outside')
        : errorText(e, locale, t('error.network'))
      toast({ level: 'error', text })
      return false
    } finally {
      setSending(false)
    }
  }

  const shown = picked ?? meta?.latest ?? null
  const showHistory = historyOpen ?? wide

  /** the comments, with the blocks of the version shown (a new comment anchors to one of them) */
  const loadComments = useCallback(async () => {
    if (shown === null) return
    try {
      const r = await api.call(API.listArtifactDocComments, { params: { id }, query: { version: shown } })
      if (current.current === id) setComments(r)
    } catch { /* the page's own load says what is wrong */ }
  }, [id, shown])
  useEffect(() => { if (meta) void loadComments() }, [meta, loadComments])
  const commentsShown = wide ? showHistory && side === 'comments' : commentsOpen
  // while they are in sight: again every 15 s (someone else's comment, an applied one's outcome)
  useEffect(() => {
    if (!commentsShown) return
    // not while the tab is hidden (a background tab asks for nothing)
    const timer = window.setInterval(() => { if (!document.hidden) void loadComments() }, 15_000)
    return () => window.clearInterval(timer)
  }, [commentsShown, loadComments])
  // an Activity link to one comment: its version and slide once the comments are here (then the link is spent)
  const focused = useRef<string | null>(null)
  useEffect(() => {
    if (!focusComment || !comments || focused.current === focusComment || !meta) return
    focused.current = focusComment
    const c = comments.items.find((x) => x.id === focusComment)
    if (c) { setPicked(c.version === meta.latest ? null : c.version); if (c.page !== null) setPageAt(c.page) }
  }, [focusComment, comments, meta])
  const openComments = () => {
    if (wide) { setSide('comments'); setHistoryOpen(true) } else setCommentsOpen(true)
  }
  const jumpTo = (v: number, page: number | null) => {
    if (!meta) return
    setPicked(v >= meta.latest ? null : v)
    if (page !== null) setPageAt(page)
    if (!wide) setCommentsOpen(false)
  }
  const onApplied = (e: ArtifactDocEdit) => setEdits((list) => [e, ...list.filter((x) => x.id !== e.id)].sort((a, b) => rank(a) - rank(b)))
  const openCount = comments?.items.filter((c) => !c.resolved).length ?? 0
  // open comments by page, whatever version they were made on (an older one says so in the list)
  const marks = useMemo(() => marksOf(comments?.items ?? []), [comments])

  // an earlier version back as the newest; Undo brings back the one that was newest
  const restore = async (v: number, undo = false) => {
    if (restoring !== null || !meta) return
    const was = meta.latest
    setRestoring(v)
    try {
      await api.call(API.restoreArtifactDoc, { params: { id }, body: { version: v } })
      setPicked(null)
      await load()
      toast({ level: 'success', text: undo ? t('artifactDoc.restoreUndone') : t('artifactDoc.restored', { v }), ...(!undo ? { action: { label: t('common.undo'), run: () => void restore(was, true) } } : {}) })
    } catch (e) {
      // checked like an edit as the person restoring: a picture they cannot open does not come back, and the toast says
      // which one and what to do instead
      const p = isApiError(e, 'conflict') ? e.body.params : undefined
      const text = p?.reason === 'not_restorable'
        ? (typeof p.picture === 'string' ? t('artifactDoc.notRestorablePicture', { v, picture: p.picture }) : t('artifactDoc.notRestorable', { v }))
        : p?.reason === 'outside' ? t('artifactDoc.outside')
        : p?.reason === 'busy' ? t('artifactDoc.edit.busy') : errorText(e, locale, t('error.network'))
      toast({ level: 'error', text })
    } finally {
      setRestoring(null)
    }
  }

  /** A free-form artifact's Download (PR 13): the version shown as one HTML file, built here from what the viewer runs
   * (through a grant: the server's masked source, http.ts). Saved as octet-stream, never a text/html blob of the app's
   * origin that a client ignoring `download` could open as a document here (the chat panel's way). The PDF of
   * script-free types comes with the export route, artifacts PR 9 */
  const [downloading, setDownloading] = useState(false)
  const downloadHtml = async () => {
    if (!meta || shown === null || downloading) return
    setDownloading(true)
    try {
      const p = await api.call(API.getArtifactDocPages, { params: { id }, query: { version: shown } })
      if (!p.free) return
      saveBlob(new Blob([freeFormDownload(p.free, meta.title)], { type: 'application/octet-stream' }), `${meta.title.replace(/[\\/:*?"<>|]+/g, ' ').trim() || 'artifact'} v${shown}.html`)
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setDownloading(false)
    }
  }
  /** Copy link: this page's address (the link page checks who opens it) */
  const copyLink = async () => { if (await copyHref(`${origin}${artifactDocUrl(id)}`)) toast({ level: 'success', text: t('fileLink.copied') }) }
  /** 사본 만들기: the version shown into my own files, then Open */
  const makeCopy = async () => {
    if (copying || !meta) return
    setCopying(true)
    try {
      const r = await api.call(API.copyArtifactDoc, { params: { id }, body: shown && shown !== meta.latest ? { version: shown } : {} })
      toast({ level: 'success', text: t('artifactDoc.copied'), ms: 10_000, action: { label: t('artifactDoc.openCopy'), run: () => navigate(artifactDocUrl(r.id)) } })
    } catch (e) {
      const p = isApiError(e, 'conflict') ? e.body.params : undefined
      toast({ level: 'error', text: p?.reason === 'not_copyable' ? (typeof p.picture === 'string' ? t('artifactDoc.notCopyablePicture', { picture: p.picture }) : t('artifactDoc.notCopyable')) : errorText(e, locale, t('error.network')) })
    } finally {
      setCopying(false)
    }
  }
  const askAccess = async () => {
    if (asking) return
    setAsking(true)
    try {
      const r = await api.call(API.requestArtifactDocAccess, { params: { id }, body: {} })
      setAsked(r.askedAt)
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setAsking(false)
    }
  }

  if (missing) {
    return (
      <div className="flex h-full items-center justify-center bg-canvas p-4" data-testid="artifact-view-missing">
        <div className="max-w-sm">
          {missing === 'trashed' ? (
            <EmptyState icon={<Trash2 size={22} aria-hidden />} title={t('artifactDoc.trashedTitle')}>
              <p>{t('artifactDoc.trashedBody')}</p>
              <div className="mt-4 flex justify-center gap-2">
                <Button onClick={goBack}>{t('artifactDoc.back')}</Button>
                <Link to="/trash" className={buttonClass({ variant: 'primary' })} data-testid="artifact-view-trash">{t('artifactDoc.openTrash')}</Link>
              </div>
            </EmptyState>
          ) : (
            <EmptyState title={t('artifactDoc.missingTitle')}>
              <p>{t('artifactDoc.missingBody')}</p>
              {asked && <p className="mt-3 text-sm text-ink" role="status" data-testid="artifact-view-asked">{t('artifactDoc.accessAsked')}</p>}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button onClick={goBack}>{t('artifactDoc.back')}</Button>
                {!asked && <Button variant="primary" busy={asking} onClick={() => void askAccess()} data-testid="artifact-view-request">{t('artifactDoc.requestAccess')}</Button>}
              </div>
            </EmptyState>
          )}
        </div>
      </div>
    )
  }

  const Icon = meta ? KIND_ICON[meta.kind] : Presentation
  const nVersions = versions?.length ?? 0
  const history = versions && meta ? (
    <HistoryList versions={versions} latest={meta.latest} shown={shown} canEdit={meta.canEdit && !meta.outside} restoring={restoring} onShow={(v) => setPicked(v === meta.latest ? null : v)} onRestore={(v) => void restore(v)} />
  ) : null
  // the request box: someone who may change it, while the file is the app's and not from a confidential chat (§6.3)
  const canAsk = !!meta && meta.canEdit && !meta.outside && !meta.confidential
  const editBox = meta && canAsk ? <ArtifactEditBox edits={edits} latest={meta.latest} sending={sending} onSend={sendEdit} autoFocus={!wide} titled={wide} /> : null
  const runningEdit = active.find((e) => e.status === 'running') ?? null
  // 직접 수정: a document of a template this server has, for someone who may change it, while the file is the app's
  const canDirect = !!meta && meta.kind === 'document' && meta.canEdit && !meta.outside && meta.template.name !== null
  const commentsPanel = meta && shown !== null ? (
    <ArtifactComments
      id={id}
      kind={meta.kind}
      state={comments}
      latest={meta.latest}
      shown={shown}
      page={pageAt}
      meId={meId}
      canShare={meta.canShare && !!meta.path}
      focus={focusComment}
      onReload={loadComments}
      onJump={jumpTo}
      onApplied={onApplied}
      onShare={() => { if (meta.path) openFileShare(meta.path) }}
      autoFocus={!wide && !focusComment}
    />
  ) : null
  const closeCommentsSheet = () => {
    setCommentsOpen(false)
    if (focusComment) { search.delete('comment'); setSearch(search, { replace: true }) }
  }
  // the phone's ⋯: the downloads (the formats offered, or a free-form page's HTML), 사본 만들기, then Share or Copy link
  const phoneItems: MenuItem[] = !meta ? [] : [
    ...(canDirect ? [{ label: t('artifactDoc.direct.edit'), icon: <PencilLine size={16} aria-hidden />, onSelect: () => void direct.start(), disabled: direct.starting, testId: 'artifact-direct-edit' }] : []),
    ...(meta.kind === 'page'
      ? [{ label: t('artifactDoc.downloadHtml'), icon: <Download size={16} aria-hidden />, onSelect: () => void downloadHtml(), disabled: downloading, testId: 'artifact-download' }]
      : exportItems(meta.exports).length
        ? exportItems(meta.exports).map((f) => ({ label: t('artifactDoc.downloadFormat', { format: t(EXPORT_LABEL[f]) }), hint: `v${shown ?? meta.latest}`, icon: <Download size={16} aria-hidden />, onSelect: () => void exporter.get(f, meta.title, shown ?? meta.latest), disabled: exporter.busy !== null, testId: `artifact-download-${f}` }))
        : [{ label: t('artifactDoc.download'), hint: t('artifactDoc.downloadNone'), icon: <Download size={16} aria-hidden />, onSelect: () => {}, disabled: true, testId: 'artifact-download' }]),
    { label: t('artifactDoc.copy'), icon: <Copy size={16} aria-hidden />, onSelect: () => void makeCopy(), disabled: copying, testId: 'artifact-copy' },
    ...(meta.saveAsTemplate ? [{ label: t('teamTemplates.save.title'), icon: <LayoutTemplate size={16} aria-hidden />, onSelect: () => setSavingTemplate(true), testId: 'artifact-save-template' }] : []),
    meta.canShare && meta.path
      ? { label: t('artifactDoc.share'), icon: <Share2 size={16} aria-hidden />, onSelect: () => openFileShare(meta.path!), testId: 'artifact-share' }
      : { label: t('rooms.menu.copyLink'), icon: <Link2 size={16} aria-hidden />, onSelect: () => void copyLink(), testId: 'artifact-copy-link' },
  ]

  return (
    <div className="flex h-full flex-col bg-canvas text-ink" data-testid="artifact-view">
      <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line-soft bg-surface px-2 md:gap-3 md:px-4">
        <IconButton label={t('artifactDoc.back')} onClick={goBack} data-testid="artifact-view-back"><ArrowLeft size={18} aria-hidden /></IconButton>
        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-accent-soft text-accent-text max-sm:hidden" aria-hidden><Icon size={16} /></span>
        <div className="min-w-0 flex-1">
          <h1 className="truncate text-title-sm" data-testid="artifact-view-title">{meta?.title ?? '…'}</h1>
          {meta && (
            <p className="truncate text-xs text-muted" data-testid="artifact-view-kind">
              {/* a phone: the version shown in this line (the History sheet picks another), so the title keeps the room */}
              {!wide && shown !== null && <><span className="tabular-nums" aria-live="polite" data-testid="artifact-version">v{shown} / {meta.latest}</span>{' · '}</>}
              {t(KIND_LABEL[meta.kind])}{meta.template.name ? ` · ${meta.template.name}` : ''}
            </p>
          )}
        </div>
        {direct.state && meta && <DirectEditActions direct={direct} wide={wide} />}
        {!direct.state && wide && meta && canDirect && (
          <Tooltip label={t('artifactDoc.direct.editTip')} description>
            <Button size="sm" busy={direct.starting} onClick={() => void direct.start()} data-testid="artifact-direct-edit"><PencilLine size={15} aria-hidden /><span className="max-lg:sr-only">{t('artifactDoc.direct.edit')}</span></Button>
          </Tooltip>
        )}
        {!direct.state && wide && meta && shown !== null && (
          <div className="flex items-center gap-0.5" role="group" aria-label={t('artifactDoc.versions')}>
            <IconButton label={t('artifactDoc.olderVersion')} disabled={shown <= 1} onClick={() => setPicked(shown - 1)} data-testid="artifact-version-prev"><ChevronLeft size={16} aria-hidden /></IconButton>
            <span className="min-w-14 text-center text-xs font-medium tabular-nums text-muted" aria-live="polite" data-testid="artifact-version">v{shown} / {meta.latest}</span>
            <IconButton label={t('artifactDoc.newerVersion')} disabled={shown >= meta.latest} onClick={() => setPicked(shown + 1 >= meta.latest ? null : shown + 1)} data-testid="artifact-version-next"><ChevronRight size={16} aria-hidden /></IconButton>
          </div>
        )}
        {!direct.state && wide && meta?.kind === 'page' && (
          <Tooltip label={t('artifactDoc.downloadHtml')} description>
            <Button size="sm" busy={downloading} onClick={() => void downloadHtml()} aria-label={t('artifactDoc.downloadHtml')} data-testid="artifact-download"><Download size={15} aria-hidden />{t('artifactDoc.download')}</Button>
          </Tooltip>
        )}
        {!direct.state && wide && meta && meta.kind !== 'page' && shown !== null && <DownloadMenu id={id} meta={meta} version={shown} />}
        {!direct.state && wide && meta && (
          <Tooltip label={t('artifactDoc.copyTip')} description>
            <Button size="sm" busy={copying} onClick={() => void makeCopy()} aria-label={t('artifactDoc.copy')} data-testid="artifact-copy"><Copy size={15} aria-hidden /><span className="max-lg:sr-only">{t('artifactDoc.copy')}</span></Button>
          </Tooltip>
        )}
        {/* 템플릿으로 저장 (team templates: components/artifacts/SaveTemplateDialog.tsx) */}
        {!direct.state && wide && meta?.saveAsTemplate && (
          <Tooltip label={t('teamTemplates.save.tip')} description>
            <Button size="sm" onClick={() => setSavingTemplate(true)} aria-label={t('teamTemplates.save.title')} data-testid="artifact-save-template"><LayoutTemplate size={15} aria-hidden /><span className="max-xl:sr-only">{t('teamTemplates.save.title')}</span></Button>
          </Tooltip>
        )}
        {!direct.state && wide && meta && (meta.canShare && meta.path
          ? <Tooltip label={t('artifactDoc.share')}><Button size="sm" variant="primary" onClick={() => openFileShare(meta.path!)} data-testid="artifact-share"><Share2 size={15} aria-hidden /><span>{t('artifactDoc.share')}</span></Button></Tooltip>
          : <Tooltip label={t('rooms.menu.copyLink')}><Button size="sm" onClick={() => void copyLink()} data-testid="artifact-copy-link"><Link2 size={15} aria-hidden /><span>{t('rooms.menu.copyLink')}</span></Button></Tooltip>)}
        {/* a phone: download, copy and share in one ⋯ (a bottom sheet), so the title is never squeezed */}
        {!direct.state && !wide && meta && shown !== null && (
          <>
            <MenuButton
              label={t('common.more')}
              items={phoneItems}
              sheetTitle={meta.title}
              buttonClassName="size-11"
              icon={exporter.busy || downloading ? <span className="size-4 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden data-testid="artifact-download-busy" /> : undefined}
              testId="artifact-more"
            />
            <span className="sr-only" role="status" aria-live="polite" data-testid="artifact-download-status">{exporter.busy ? t('artifactDoc.preparing', { format: t(EXPORT_LABEL[exporter.busy]) }) : ''}</span>
          </>
        )}
        {!direct.state && wide && meta && (
          <Tooltip label={t('artifactDoc.comments.title')}>
            <Button size="sm" aria-pressed={showHistory && side === 'comments'} onClick={() => { if (showHistory && side === 'comments') setHistoryOpen(false); else openComments() }} className="aria-pressed:border-accent/40 aria-pressed:bg-accent-soft aria-pressed:text-accent-text" data-testid="artifact-comments-toggle">
              <MessageSquare size={15} aria-hidden /><span className="max-lg:sr-only">{t('artifactDoc.comments.title')}</span>{openCount > 0 && <span className="tabular-nums opacity-70" data-testid="artifact-comments-count">{openCount}</span>}
            </Button>
          </Tooltip>
        )}
        {!direct.state && wide && (
          <Tooltip label={t('artifactDoc.history')}>
            <Button size="sm" aria-pressed={showHistory && side === 'history'} onClick={() => { if (showHistory && side === 'history') setHistoryOpen(false); else { setSide('history'); setHistoryOpen(true) } }} className="aria-pressed:border-accent/40 aria-pressed:bg-accent-soft aria-pressed:text-accent-text" data-testid="artifact-history-toggle">
              <History size={15} aria-hidden /><span>{t('artifactDoc.history')}</span>{nVersions > 0 && <span className="tabular-nums opacity-70">{nVersions}</span>}
            </Button>
          </Tooltip>
        )}
      </header>
      {direct.state && <DirectEditNotes direct={direct} />}
      {meta?.outside && <p className="border-b border-line-soft bg-warn-soft px-4 py-2 text-xs text-warn" data-testid="artifact-outside">{t('artifactDoc.outside')}</p>}
      {failed && <p className="px-4 py-3 text-sm text-danger" role="alert">{failed}</p>}
      {!direct.state && !wide && runningEdit && !editOpen && (() => {
        const line = <WaitLine text={runningEdit.mine ? t('artifactDoc.edit.running', { v: (meta?.latest ?? 0) + 1 }) : t('artifactDoc.edit.runningOther', { who: runningEdit.askedBy?.name ?? t('artifactDoc.someone') })} />
        const cls = 'flex w-full items-center border-b border-line-soft bg-accent-soft px-4 py-2 text-left text-xs text-ink'
        // a button only for someone who may ask (it opens the box); for a viewer it is a line that says what runs
        return canAsk
          ? <button type="button" onClick={() => setEditOpen(true)} className={cls} data-testid="artifact-edit-strip">{line}</button>
          : <div className={cls} data-testid="artifact-edit-strip">{line}</div>
      })()}
      <div className="flex min-h-0 flex-1">
        <main className="min-w-0 flex-1">
          {direct.state
            ? <DocTextEditor blocks={direct.state.blocks} draft={direct.state.draft} onChange={direct.change} problems={direct.state.problems} readOnly={direct.state.saving || direct.state.aiRunning} focusProblem={direct.state.focus} />
            : meta && shown !== null ? <Pages id={id} meta={meta} version={shown} at={pageAt} setAt={setPageAt} marks={marks} onMarks={openComments} /> : <PreviewLoading label={t('artifactDoc.loading')} />}
        </main>
        {!direct.state && wide && showHistory && (
          <aside className="flex w-80 shrink-0 flex-col border-l border-line-soft bg-surface" aria-label={side === 'comments' ? t('artifactDoc.comments.title') : t('artifactDoc.history')} data-testid={side === 'comments' ? 'artifact-comments-side' : 'artifact-history'}>
            {/* History (with the request box) and Comments share the column: one at a time */}
            <div className="flex gap-1 border-b border-line-soft px-3 pt-2" role="tablist" aria-label={t('artifactDoc.versions')}>
              {(['history', 'comments'] as const).map((k) => (
                <button key={k} type="button" role="tab" aria-selected={side === k} onClick={() => setSide(k)} className={clsx('-mb-px border-b-2 px-2 pt-1 pb-2 text-sm font-medium transition-colors max-md:min-h-11', side === k ? 'border-accent text-ink' : 'border-transparent text-muted hover:text-ink')} data-testid={`artifact-side-${k}`}>
                  {k === 'history' ? t('artifactDoc.history') : t('artifactDoc.comments.title')}
                  {k === 'comments' && openCount > 0 && <span className="ml-1 tabular-nums text-muted">{openCount}</span>}
                </button>
              ))}
            </div>
            {side === 'comments' ? commentsPanel : (
              <>
                {editBox && <div className="border-b border-line-soft p-4">{editBox}</div>}
                <h2 className="px-4 pt-4 pb-2 text-list-head font-list-head text-list-head-ink">{t('artifactDoc.history')}</h2>
                <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">{history}</div>
              </>
            )}
          </aside>
        )}
      </div>
      {/* a phone: the side column's two parts as a bottom bar (§10.5: [수정 요청] [기록]) */}
      {!direct.state && !wide && meta && (
        <nav className="flex shrink-0 gap-2 border-t border-line-soft bg-surface px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]" aria-label={t('artifactDoc.versions')} data-testid="artifact-phone-bar">
          {canAsk && (
            <Button variant="primary" className="flex-1" onClick={() => setEditOpen(true)} data-testid="artifact-edit-open"><Sparkles size={15} aria-hidden />{t('artifactDoc.edit.title')}</Button>
          )}
          <Button className="flex-1" onClick={() => setCommentsOpen(true)} data-testid="artifact-comments-toggle">
            <MessageSquare size={15} aria-hidden />{t('artifactDoc.comments.title')}{openCount > 0 && <span className="tabular-nums opacity-70" data-testid="artifact-comments-count">{openCount}</span>}
          </Button>
          <Button className="flex-1" aria-pressed={showHistory} onClick={() => setHistoryOpen(!showHistory)} data-testid="artifact-history-toggle">
            <History size={15} aria-hidden />{t('artifactDoc.history')}{nVersions > 0 && <span className="tabular-nums opacity-70">{nVersions}</span>}
          </Button>
        </nav>
      )}
      {direct.state && !wide && (
        <nav className="flex shrink-0 gap-2 border-t border-line-soft bg-surface px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]" aria-label={t('artifactDoc.direct.edit')} data-testid="artifact-direct-bar">
          <Button className="flex-1" disabled={direct.state.saving} onClick={() => void direct.cancel()} data-testid="artifact-direct-cancel">{t('artifactDoc.direct.cancel')}</Button>
          <Button variant="primary" className="flex-1" busy={direct.state.saving} disabled={direct.state.aiRunning || direct.state.stale !== null} onClick={() => void direct.save()} data-testid="artifact-direct-save">{t('artifactDoc.direct.save')}</Button>
        </nav>
      )}
      {!direct.state && !wide && showHistory && <HistorySheet onClose={() => setHistoryOpen(false)} returnTo={document.querySelector<HTMLElement>('[data-testid="artifact-history-toggle"]')}>{history}</HistorySheet>}
      {savingTemplate && meta && <SaveTemplateDialog meta={meta} onClose={() => setSavingTemplate(false)} returnTo={document.querySelector<HTMLElement>('[data-testid="artifact-save-template"]')} />}
      {!direct.state && !wide && commentsOpen && commentsPanel && <HistorySheet title={t('artifactDoc.comments.title')} testId="artifact-comments-sheet" tall onClose={closeCommentsSheet} returnTo={document.querySelector<HTMLElement>('[data-testid="artifact-comments-toggle"]')}>{commentsPanel}</HistorySheet>}
      {!wide && editOpen && editBox && <HistorySheet title={t('artifactDoc.edit.title')} testId="artifact-edit-sheet" onClose={() => setEditOpen(false)} returnTo={document.querySelector<HTMLElement>('[data-testid="artifact-edit-open"]')}><div className="px-2">{editBox}</div></HistorySheet>}
    </div>
  )
}

const EXPORT_ICON: Record<ArtifactDocExport, typeof Presentation> = { pptx: Presentation, pdf: FileText, docx: FileText }

/** One download at a time (Download ▾ on a computer, the phone's ⋯): fetches the version's file (built on the server,
 * then kept) and saves it under the server's name; `busy` is the format being prepared. Leaving the page stops the
 * request (the server stops the build). A failure is a toast. */
function useArtifactExport(id: string) {
  const t = useT()
  const [busy, setBusy] = useState<ArtifactDocExport | null>(null)
  const abort = useRef<AbortController | null>(null)
  useEffect(() => () => abort.current?.abort(), [])
  const get = async (format: ArtifactDocExport, title: string, version: number) => {
    if (abort.current) return
    const ac = new AbortController()
    abort.current = ac
    setBusy(format)
    // the running notice while the server builds the file and while it comes (lib/downloadNotice.ts), in a browser too:
    // the page fetches it itself, so nothing else shows how far it is; it goes when the file is handed on to be saved
    const notice = new DownloadNotice(`${title} v${version}.${format}`)
    notice.setCancel(() => ac.abort())
    try {
      const res = await api.call(API.exportArtifactDoc, { params: { id, format }, query: { version }, signal: ac.signal })
      const total = Number(res.headers.get('content-length') ?? 0)
      const blob = await readWithProgress(res, (received) => notice.update(received, total))
      notice.end(null)
      saveBlob(blob, exportFileName(res.headers.get('content-disposition'), `${title} v${version}.${format}`))
    } catch (e) {
      notice.end(null)
      if (ac.signal.aborted) return
      const key = exportErrorKey(isApiError(e) ? e.code : undefined, isApiError(e) ? e.body.params?.reason : undefined)
      toast({ level: 'error', text: t(key, { format: t(EXPORT_LABEL[format]) }) })
    } finally {
      if (abort.current === ac) { abort.current = null; setBusy(null) }
    }
  }
  return { busy, get }
}

/** Download ▾: the formats the server offers for this artifact, one line each (a menu with the arrow keys, Home, End,
 * Escape back to the button). A line fetches the shown version's file (built on the server, then kept), saves it under
 * the server's name, and the button says "Preparing PowerPoint…" meanwhile; leaving the page stops the request (the
 * server stops the build). A failure is a toast. None offered: the button is off, with the reason as its hint. */
function DownloadMenu({ id, meta, version }: { id: string; meta: ArtifactDocMeta; version: number }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const formats = exportItems(meta.exports)
  const items = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
  const close = () => { setOpen(false); box.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus() }
  useEffect(() => {
    if (!open) return
    items()[0]?.focus()
    // not on losing focus: Safari moves focus off a button when it is pressed, and the click would find the menu gone
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])
  const exporter = useArtifactExport(id)
  const busy = exporter.busy
  const get = async (format: ArtifactDocExport) => {
    close()
    await exporter.get(format, meta.title, version)
    // the focus back on Download when nothing else took it (the menu's line went with the menu)
    if (!document.activeElement || document.activeElement === document.body) box.current?.querySelector<HTMLElement>('[aria-haspopup="menu"]')?.focus()
  }
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape') { e.stopPropagation(); close() }
    else if (e.key === 'Tab') setOpen(false)
    else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const all = items()
      const at = all.indexOf(document.activeElement as HTMLElement)
      const next = e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : (at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length
      all[next]?.focus()
    }
  }
  if (!formats.length) {
    return (
      <Tooltip label={t('artifactDoc.downloadNone')} description>
        <span>
          {/* no-tooltip: the <span> around it carries the Tooltip (a disabled button gets no pointer events) */}
          <Button size="sm" disabled aria-label={t('artifactDoc.download')} data-testid="artifact-download"><Download size={15} aria-hidden /><span className="max-sm:sr-only">{t('artifactDoc.download')}</span></Button>
        </span>
      </Tooltip>
    )
  }
  return (
    <div ref={box} className="relative" onKeyDown={onKeyDown}>
      <Tooltip label={busy ? t('artifactDoc.preparing', { format: t(EXPORT_LABEL[busy]) }) : t('artifactDoc.download')}>
        {/* not disabled while it works (aria-disabled): a disabled button drops the focus the menu gave back to it */}
        <Button size="sm" aria-haspopup="menu" aria-expanded={open} aria-busy={busy !== null} aria-disabled={busy !== null} aria-label={t('artifactDoc.download')} onClick={() => { if (!busy) setOpen((v) => !v) }} data-testid="artifact-download">
          {busy ? <span className="size-3.5 animate-spin rounded-full border-2 border-current border-r-transparent" aria-hidden data-testid="artifact-download-busy" /> : <Download size={15} aria-hidden />}
          <span className="max-sm:sr-only" aria-hidden>{busy ? t('artifactDoc.preparing', { format: t(EXPORT_LABEL[busy]) }) : t('artifactDoc.download')}</span>
          {!busy && <ChevronDown size={14} className="text-faint max-sm:hidden" aria-hidden />}
        </Button>
      </Tooltip>
      {/* "Preparing PowerPoint…" said once, outside the labelled button (a live region inside a name is not read) */}
      <span className="sr-only" role="status" aria-live="polite" data-testid="artifact-download-status">{busy ? t('artifactDoc.preparing', { format: t(EXPORT_LABEL[busy]) }) : ''}</span>
      {open && (
        <div role="menu" aria-label={t('artifactDoc.downloadMenu')} className="absolute top-full right-0 z-30 mt-1 w-60 max-w-[calc(100vw-2rem)] rounded-lg border border-line-soft bg-surface p-1 shadow-pop animate-pop-in" data-testid="artifact-download-menu">
          {formats.map((f) => {
            const I = EXPORT_ICON[f]
            return (
              <button key={f} role="menuitem" type="button" className="flex w-full items-center gap-2.5 rounded px-2 py-2 text-left text-sm -outline-offset-2 hover:bg-hover focus:bg-hover max-md:min-h-11" onClick={() => void get(f)} data-testid={`artifact-download-${f}`}>
                <I size={15} className="shrink-0 text-muted" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block">{t(EXPORT_LABEL[f])}</span>
                  <span className="block text-xs text-muted">v{version}{f === 'pptx' ? ` · ${t('artifactDoc.export.editable')}` : ''}</span>
                </span>
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/** The phone's History: a bottom sheet over a scrim. The app's focus trap (ui.tsx useFocusTrap): the focus stays in it,
 * Escape closes it, and the focus goes back to the History button. */
function HistorySheet({ onClose, returnTo, children, title, testId = 'artifact-history-sheet', tall }: { onClose: () => void; returnTo: HTMLElement | null; children: ReactNode; title?: string; testId?: string; /** the comments: a fixed height, its own list scrolls above the box */ tall?: boolean }) {
  const t = useT()
  const name = title ?? t('artifactDoc.history')
  const inner = testId === 'artifact-history-sheet' ? 'artifact-history' : `${testId}-body`
  const ref = useRef<HTMLElement>(null)
  useFocusTrap(ref, true, onClose, returnTo)
  return (
    <div className="fixed inset-0 z-40 flex flex-col justify-end" data-testid={testId}>
      <button type="button" tabIndex={-1} aria-label={t('common.close')} className="absolute inset-0 animate-scrim-in bg-scrim" onClick={onClose} />
      <section ref={ref} role="dialog" aria-modal="true" aria-label={name} className={clsx('relative animate-pop-in rounded-t-2xl border-t border-line-soft bg-surface pb-[env(safe-area-inset-bottom)] shadow-pop', tall ? 'flex h-[80dvh] flex-col overflow-hidden' : 'max-h-[70vh] overflow-y-auto')} data-testid={inner}>
        <div className="sticky top-0 flex items-center justify-between bg-surface px-4 pt-3 pb-2">
          <h2 className="text-title-sm">{name}</h2>
          <IconButton label={t('common.close')} onClick={onClose} data-testid={testId === 'artifact-history-sheet' ? 'artifact-history-close' : `${testId}-close`}><X size={18} aria-hidden /></IconButton>
        </div>
        {tall ? <div className="flex min-h-0 flex-1 flex-col">{children}</div> : <div className="px-2 pb-4">{children}</div>}
      </section>
    </div>
  )
}

/** One version's pages, one at a time. The page shown is the page's (`at`: a comment anchors to it); `marks`: the
 * open comments per page, a marker on the slide that opens them (`onMarks`). */
function Pages({ id, meta, version, at, setAt, marks, onMarks }: { id: string; meta: ArtifactDocMeta; version: number; at: number; setAt: (f: (n: number) => number) => void; marks: Record<number, number>; onMarks: () => void }) {
  const t = useT()
  const locale = useLocale()
  const [data, setData] = useState<{ for: number; pages: ArtifactDocPages } | { for: number; error: string } | null>(null)
  useEffect(() => {
    let live = true
    api.call(API.getArtifactDocPages, { params: { id }, query: { version } }).then(
      (p) => { if (live) setData({ for: version, pages: p }) },
      (e) => { if (live) setData({ for: version, error: isApiError(e, 'not_found') ? t('artifactDoc.versionGone') : errorText(e, locale, t('error.network')) }) },
    )
    return () => { live = false }
  }, [id, version, locale, t])
  // Refresh of a dashboard bound to a sheet: the same version, its sheets read again (a failure keeps the page)
  const [refreshing, setRefreshing] = useState(false)
  const refresh = async () => {
    if (refreshing) return
    setRefreshing(true)
    try {
      const p = await api.call(API.getArtifactDocPages, { params: { id }, query: { version, refresh: '1' } })
      setData({ for: version, pages: p })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setRefreshing(false)
    }
  }
  const pages = data && data.for === version && 'pages' in data ? data.pages : null
  const count = pages?.pages.length ?? 0
  // another version keeps the place (within its pages once they are here; never reset while it loads)
  useEffect(() => { if (count > 0) setAt((a) => Math.min(a, count - 1)) }, [count, setAt])
  const go = useCallback((n: number) => setAt(() => Math.max(0, Math.min(count - 1, n))), [count, setAt])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT|BUTTON)$/.test(el.tagName)) && e.key === ' ') return
      if (el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName))) return
      if (document.querySelector('[role="dialog"][aria-modal="true"]')) return
      const n = pageForKey(e.key, at, count)
      if (n === null) return
      e.preventDefault()
      go(n)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [at, count, go])

  if (data && data.for === version && 'error' in data) return <div className="flex h-full items-center justify-center p-6 text-sm text-muted" data-testid="artifact-pages-error">{data.error}</div>
  if (!pages) return <PreviewLoading label={t('artifactDoc.loading')} />
  // a free-form artifact: run in the sandbox frame, as the chat panel runs a page (components/FreeFormFrame.tsx)
  if (pages.free) return <FreeFormFrame key={`${id}:${version}`} free={pages.free} title={meta.title} confidential={meta.confidential} />
  if (!count) return <div className="flex h-full items-center justify-center p-6 text-center text-sm text-muted" data-testid="artifact-no-pages">{t('artifactDoc.noPreview')}</div>
  const page = pages.pages[Math.min(at, count - 1)]!
  const mark = marks[at] ?? 0
  return (
    <div className="flex h-full flex-col">
      {pages.data && <SheetDataLine data={pages.data} refreshing={refreshing} onRefresh={refresh} />}
      <div className={clsx('relative min-h-0 flex-1', pages.layout === 'fit' ? 'p-3 md:p-6' : '')}>
        {/* the open comments of this page: a marker on the slide's corner (over the tap layer), a press opens them */}
        <PageFrame html={page.html} title={`${meta.title} · ${page.label}`} confidential={meta.confidential} fit={pages.layout === 'fit'} over={
          <>
            {pages.layout === 'fit' && count > 1 && <TapLayer at={at} count={count} go={go} />}
            {mark > 0 && (
              <button type="button" onClick={onMarks} aria-label={t('artifactDoc.comments.marker', { n: mark })} className="absolute top-2 right-2 z-10 flex items-center gap-1 rounded-full border border-line-soft bg-surface px-2 py-1 text-xs font-medium text-ink shadow-pop hover:bg-hover max-md:min-h-11 md:top-3 md:right-3" data-testid="artifact-comment-marker">
                <MessageSquare size={13} className="text-accent-text" aria-hidden /><span className="tabular-nums">{mark}</span>
              </button>
            )}
          </>
        } />
      </div>
      {count > 1 && (
        <div className="flex h-12 shrink-0 items-center justify-center gap-3 border-t border-line-soft bg-surface" data-testid="artifact-pager">
          <IconButton label={t('artifactDoc.prevPage')} disabled={at <= 0} onClick={() => go(at - 1)} data-testid="artifact-page-prev"><ChevronLeft size={18} aria-hidden /></IconButton>
          <span className="min-w-16 text-center text-sm tabular-nums text-muted" aria-live="polite" data-testid="artifact-page">{at + 1} / {count}</span>
          {Object.keys(marks).length > 0 && (
            <span className="flex items-center gap-0.5" aria-hidden data-testid="artifact-comment-dots">
              {Array.from({ length: count }, (_, i) => <span key={i} className={clsx('size-1.5 rounded-full', marks[i] ? 'bg-accent' : 'bg-line-soft', i === at && 'ring-2 ring-accent/30')} />)}
            </span>
          )}
          <IconButton label={t('artifactDoc.nextPage')} disabled={at >= count - 1} onClick={() => go(at + 1)} data-testid="artifact-page-next"><ChevronRight size={18} aria-hidden /></IconButton>
        </div>
      )}
    </div>
  )
}

/** Where a bound dashboard's numbers come from (shared ArtifactDocBoundData): "Updated <time> from <file>" with Refresh,
 * and a quiet note for what shows the values saved with the version (a sheet the viewer cannot open is never named). */
function SheetDataLine({ data, refreshing, onRefresh }: { data: ArtifactDocBoundData; refreshing: boolean; onRefresh: () => void }) {
  const t = useT()
  const locale = useLocale()
  const date = formatMonthDay(data.savedAt, locale)
  const file = data.files[0] ?? ''
  const notes: string[] = []
  // `hidden`: tiles whose sheet someone who reads the dashboard cannot open show no values at all (a dash)
  const hidden = data.hidden ?? 0
  if (data.failed.length) notes.push(t('artifactDoc.sheet.failed', { file: data.failed[0]!, date }))
  else if (hidden > 0) notes.push(t(data.fresh > 0 || hidden < data.saved ? 'artifactDoc.sheet.someHidden' : 'artifactDoc.sheet.hidden'))
  else if (data.saved > 0) notes.push(t(data.fresh > 0 ? 'artifactDoc.sheet.someNoAccess' : 'artifactDoc.sheet.noAccess', { date }))
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-1 border-b border-line-soft bg-surface px-3 py-2 text-xs text-muted md:px-4" data-testid="artifact-sheet-data">
      {data.fresh > 0 && (
        <span className="flex min-w-0 items-center gap-1.5" data-testid="artifact-sheet-updated">
          <Table2 size={14} className="shrink-0 text-accent-text" aria-hidden />
          <span className="min-w-0 truncate">{data.files.length > 1 ? t('artifactDoc.sheet.updatedMany', { time: formatTime(data.readAt, locale), file, n: data.files.length - 1 }) : t('artifactDoc.sheet.updated', { time: formatTime(data.readAt, locale), file })}</span>
        </span>
      )}
      {notes.map((n) => <span key={n} className="min-w-0" data-testid="artifact-sheet-note">{n}</span>)}
      {(data.fresh > 0 || data.failed.length > 0) && (
        <Button size="sm" variant="ghost" className="ml-auto max-md:min-h-11" onClick={onRefresh} disabled={refreshing} data-testid="artifact-sheet-refresh">
          <RefreshCw size={14} className={clsx(refreshing && 'animate-spin')} aria-hidden />
          {refreshing ? t('artifactDoc.sheet.refreshing') : t('artifactDoc.sheet.refresh')}
        </Button>
      )}
    </div>
  )
}

/** The page in the sandbox frame; its team pictures inlined as data: addresses with the viewer's own rights. */
function PageFrame({ html, title, confidential, fit, over }: { html: string; title: string; confidential: boolean; fit: boolean; /** laid over the page (the tap layer, the comment marker) */ over?: ReactNode }) {
  const t = useT()
  const scripts = frameRunsScripts({ confidential, desktop: isDesktop() })
  const files = useFrameFiles(html, { folder: '', scripts: false })
  const doc = useMemo(() => (files ? wrapHtml(files.html, location.origin) : null), [files])
  if (!files || !doc) return <PreviewLoading label={t('artifactDoc.loading')} />
  const cls = 'block h-full w-full border-0 bg-white'
  const frame = scripts ? <SandboxFrame html={doc} title={title} className={cls} /> : <StaticFrame html={files.html} title={title} className={cls} />
  // a slide: the frame itself is the 16:9 box, as large as fits (no letterbox inside it: a browser paints an opaque
  // backdrop behind a frame whose colour scheme differs from the app's, which showed as white bands in dark mode)
  if (fit) {
    return (
      <div className="grid h-full w-full place-items-center [container-type:size]" data-testid="artifact-page-frame">
        <div className="relative overflow-hidden rounded-lg bg-white shadow-pop" style={{ width: 'min(100cqw, calc(100cqh * 16 / 9))', aspectRatio: '16 / 9' }}>{frame}{over}</div>
      </div>
    )
  }
  return <div className="relative h-full w-full" data-testid="artifact-page-frame">{frame}{over}</div>
}

/** Over a slide: a swipe of 40px or more, or a click on the left or right third, turns the page. */
function TapLayer({ at, count, go }: { at: number; count: number; go: (n: number) => void }) {
  const start = useRef<{ x: number; y: number } | null>(null)
  const down = (e: ReactPointerEvent) => { start.current = { x: e.clientX, y: e.clientY } }
  const up = (e: ReactPointerEvent<HTMLDivElement>) => {
    const s = start.current
    start.current = null
    if (!s) return
    const dx = e.clientX - s.x, dy = e.clientY - s.y
    if (Math.abs(dx) >= 40 && Math.abs(dx) > Math.abs(dy)) return go(dx < 0 ? at + 1 : at - 1)
    if (Math.abs(dx) < 8 && Math.abs(dy) < 8) {
      const r = e.currentTarget.getBoundingClientRect()
      const x = (e.clientX - r.left) / r.width
      if (x < 1 / 3 && at > 0) go(at - 1)
      else if (x > 2 / 3 && at < count - 1) go(at + 1)
    }
  }
  return <div className="absolute inset-0 touch-pan-y select-none" aria-hidden onPointerDown={down} onPointerUp={up} data-testid="artifact-tap-layer" />
}

function HistoryList({ versions, latest, shown, canEdit, restoring, onShow, onRestore }: { versions: ArtifactDocVersion[]; latest: number; shown: number | null; canEdit: boolean; restoring: number | null; onShow: (v: number) => void; onRestore: (v: number) => void }) {
  const t = useT()
  const locale = useLocale()
  // after a restore the rows move under a pointer that did not: no hover look until it moves again, so only the
  // version shown is marked
  const [still, setStill] = useState(false)
  useEffect(() => { setStill(true) }, [latest])
  return (
    <ol className="flex flex-col gap-0.5" onPointerMove={() => { if (still) setStill(false) }} data-testid="artifact-history-list">
      {versions.map((v) => {
        const current = v.version === shown
        return (
          <li key={v.version} data-testid="artifact-history-row" data-version={v.version} data-current={current || undefined}>
            <div className={clsx('group rounded-lg px-2 py-2 transition-colors duration-150', current ? 'bg-accent-soft' : !still && 'pointer-fine:hover:bg-hover')}>
              <button type="button" disabled={!v.kept} onClick={() => onShow(v.version)} aria-current={current || undefined} className="flex w-full min-w-0 items-start gap-2.5 text-left disabled:cursor-default">
                <span className={clsx('mt-0.5 inline-flex h-5 min-w-8 shrink-0 items-center justify-center rounded-md px-1 text-nano font-semibold tabular-nums', current ? 'bg-accent text-accent-ink' : 'bg-subtle text-muted')}>v{v.version}</span>
                <span className="min-w-0 flex-1">
                  <span className="block text-row text-ink" data-testid="artifact-history-what">{historyWhat(v, t)}</span>
                  {v.fromComment && <span className="block text-xs text-muted" data-testid="artifact-history-from-comment">{t('artifactDoc.comments.fromComment', { who: v.fromComment.name })}</span>}
                  <span className="block text-xs text-muted">
                    {formatRelative(v.createdAt, locale)}
                    {v.version === latest ? ` · ${t('artifactDoc.newest')}` : ''}
                    {current ? ` · ${t('artifactDoc.viewing')}` : ''}
                    {!v.kept ? ` · ${t('artifactDoc.notKept')}` : ''}
                  </span>
                </span>
              </button>
              {canEdit && v.kept && v.version !== latest && (current || restoring === v.version) && (
                <div className="mt-2 pl-10.5">
                  <Button size="sm" busy={restoring === v.version} disabled={restoring !== null} onClick={() => onRestore(v.version)} data-testid="artifact-restore"><RotateCcw size={14} aria-hidden />{t('artifactDoc.restore')}</Button>
                </div>
              )}
            </div>
          </li>
        )
      })}
    </ol>
  )
}

/** the request box's order: running, waiting (in order), then ended (newest first, as the server sends them) */
const rank = (e: ArtifactDocEdit) => (e.status === 'running' ? 0 : e.status === 'queued' ? 1 + (e.position ?? 0) / 100 : 2)

// ---------------------------------------------------------------- 직접 수정 (direct text editing of a document)

interface DirectState {
  /** the version the fields are from (the Save's base) */
  base: number
  blocks: ArtifactDocTextBlock[]
  /** the fields as read, and as typed */
  read: Record<string, string>
  draft: Record<string, string>
  problems: Record<string, ArtifactDocTextProblem>
  /** a problem of the whole document (not one field's) */
  docProblem: boolean
  /** a newer version was saved meanwhile: its number (Save refused; copy, then load it) */
  stale: number | null
  aiRunning: boolean
  saving: boolean
  /** bumped to move the focus to the first field with a problem */
  focus: number
  /** the hold's 15 minutes are over (renew answered held: false): AI edits may run, so a Save may come back stale */
  holdEnded: boolean
}
type DirectEdit = ReturnType<typeof useDirectEdit>

/** Typed text left by Cancel or Back, kept for the toast's Undo (do-then-undo): the artifact, and the edit mode as it
 * was. One at a time; a new edit mode or another Undo forgets it. */
let leftDraft: { id: string; state: DirectState } | null = null
/** the artifact whose left text Undo brings back when its page opens (Back left it) */
let undoFor: string | null = null
const UNDO_EVENT = 'artifact-direct-undo'

/** The edit mode's state and calls: start (the newest version's fields and the hold), the hold renewed every 20 s (every
 * 3 s while an AI edit runs, to see it end), change, save, cancel and leave (typed text goes with Undo in the toast),
 * Ctrl/Cmd+S, and the browser's leave warning while something is typed. */
function useDirectEdit(id: string, refresh: () => Promise<void>) {
  const t = useT()
  const locale = useLocale()
  const navigate = useNavigate()
  const [state, setState] = useState<DirectState | null>(null)
  const [starting, setStarting] = useState(false)
  const ref = useRef(state)
  ref.current = state
  const dirty = !!state && changedFields(state.read, state.draft).length > 0
  const release = useCallback(() => { void api.call(API.releaseArtifactDocText, { params: { id } }).catch(() => {}) }, [id])

  const fetchFields = useCallback(async () => {
    const [text, hold] = await Promise.all([api.call(API.getArtifactDocText, { params: { id } }), api.call(API.holdArtifactDocText, { params: { id }, body: {} })])
    const read = fieldValues(text.blocks)
    return { base: text.version, blocks: text.blocks, read, draft: { ...read }, problems: {}, docProblem: false, stale: null, aiRunning: text.aiRunning || hold.aiRunning, saving: false, focus: 0, holdEnded: !hold.held } satisfies DirectState
  }, [id])

  /** `restore`: Undo of a Cancel or Back: the left text comes back on the version it was typed on; a newer version
   * since then shows the stale note (copy, then load), never a merge */
  const start = useCallback(async (restore = false) => {
    if (starting || ref.current) return
    setStarting(true)
    try {
      const fresh = await fetchFields()
      const left = restore && leftDraft?.id === id ? leftDraft.state : null
      leftDraft = null
      setState(left ? { ...left, saving: false, aiRunning: fresh.aiRunning, holdEnded: fresh.holdEnded, stale: fresh.base !== left.base ? fresh.base : left.stale } : fresh)
    } catch (e) {
      const reason = isApiError(e) ? e.body.params?.reason : undefined
      toast({ level: 'error', text: reason === 'outside' ? t('artifactDoc.outside') : errorText(e, locale, t('artifactDoc.direct.loadFailed')) })
    } finally { setStarting(false) }
  }, [fetchFields, locale, starting, t])

  // the hold, renewed while the edit mode is open; an AI edit that ended brings its version (silently when nothing is
  // typed yet, else as the stale note)
  const editing = !!state
  const aiRunning = state?.aiRunning ?? false
  useEffect(() => {
    if (!editing) return
    let busy = false
    const timer = window.setInterval(async () => {
      if (busy) return
      busy = true
      try {
        const h = await api.call(API.holdArtifactDocText, { params: { id }, body: {} })
        const cur = ref.current
        if (!cur) return
        if (h.latest > cur.base && !h.aiRunning) {
          if (changedFields(cur.read, cur.draft).length) setState({ ...cur, aiRunning: false, stale: h.latest, holdEnded: !h.held })
          else {
            const fresh = await fetchFields()
            // typed while the fields came: keep the typing (the next look says the version is newer, as stale)
            if (ref.current !== cur) return
            setState(fresh)
            await refresh()
          }
        } else if (h.aiRunning !== cur.aiRunning || !h.held !== cur.holdEnded) setState({ ...cur, aiRunning: h.aiRunning, holdEnded: !h.held })
      } catch {} finally { busy = false }
    }, aiRunning ? 3000 : 20_000)
    return () => window.clearInterval(timer)
  }, [editing, aiRunning, fetchFields, id, refresh])
  // Undo of a Cancel (this page) or of a Back (the page opened again): the edit mode comes back with the left text
  useEffect(() => {
    const take = () => { if (undoFor === id) { undoFor = null; void start(true) } }
    take()
    window.addEventListener(UNDO_EVENT, take)
    return () => window.removeEventListener(UNDO_EVENT, take)
  }, [id, start])
  // the browser's own "leave this page?" while something is typed
  useEffect(() => {
    if (!dirty) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = '' }
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [dirty])

  const change = useCallback((path: string, value: string) => {
    setState((s) => {
      if (!s) return s
      const problems = { ...s.problems }
      delete problems[path]
      return { ...s, draft: { ...s.draft, [path]: value }, problems }
    })
  }, [])

  // leaving the edit mode shows the newest version (another one may have been saved meanwhile); the ref at once, so the
  // page going away right after (Back) does not leave it again
  const close = useCallback(() => { ref.current = null; setState(null); release(); void refresh() }, [refresh, release])
  /** typed text left behind: kept for Undo in the toast, which opens the artifact again (if needed) in the edit mode */
  const stash = useCallback((cur: DirectState) => {
    if (!changedFields(cur.read, cur.draft).length) return
    leftDraft = { id, state: cur }
    toast({ level: 'info', text: t('artifactDoc.direct.discarded'), ms: 10_000, action: { label: t('common.undo'), run: () => {
      undoFor = id
      if (location.pathname === artifactDocUrl(id)) window.dispatchEvent(new Event(UNDO_EVENT))
      else navigate(artifactDocUrl(id))
    } } })
  }, [id, navigate, t])
  // the page goes away with the edit mode open (the side bar, the browser's Back, another artifact): the hold ends and
  // typed text goes with Undo, as Cancel
  const stashRef = useRef(stash)
  stashRef.current = stash
  useEffect(() => () => { const cur = ref.current; if (cur) { ref.current = null; release(); stashRef.current(cur) } }, [release])
  // another artifact in the same page (/a/x → /a/y): the edit mode was the other one's (left above)
  useEffect(() => { setState(null) }, [id])

  /** Leave the edit mode (Cancel, or the page's Back): at once; typed text goes with Undo in the toast, which opens the
   * artifact again if needed and brings the edit mode back with it. */
  const leave = useCallback(() => {
    const cur = ref.current
    if (!cur) return
    close()
    stash(cur)
  }, [close, stash])

  const save = useCallback(async () => {
    // every answer of a save is one toast (a group): a save that works takes the place of the last one's "couldn't
    // save", never beside it (QA 12-14)
    const group = `artifact-direct-save:${id}`
    const cur = ref.current
    if (!cur || cur.saving || cur.aiRunning || cur.stale !== null) return
    const fields = changedFields(cur.read, cur.draft)
    if (!fields.length) { toast({ level: 'info', text: t('artifactDoc.direct.noChange'), group }); close(); return }
    setState({ ...cur, saving: true })
    try {
      const r = await api.call(API.saveArtifactDocText, { params: { id }, body: { base: cur.base, fields } })
      if (r.saved) {
        setState(null)
        toast({ level: 'success', text: t('artifactDoc.direct.saved', { v: r.version }), group })
        await refresh()
        return
      }
      const problems = Object.fromEntries(r.problems.filter((p) => p.path in cur.read).map((p) => [p.path, p]))
      const docProblem = r.problems.some((p) => !(p.path in cur.read))
      setState((s) => (s ? { ...s, saving: false, problems, docProblem, focus: s.focus + 1 } : s))
      toast({ level: 'error', text: Object.keys(problems).length ? t('artifactDoc.direct.problems') : t('artifactDoc.direct.problemsDoc'), group })
    } catch (e) {
      const p = isApiError(e) ? e.body.params : undefined
      if (isApiError(e, 'conflict') && p?.reason === 'stale') {
        setState((s) => (s ? { ...s, saving: false, stale: typeof p.latest === 'number' ? p.latest : s.base + 1 } : s))
        return
      }
      setState((s) => (s ? { ...s, saving: false, ...(p?.reason === 'busy' ? { aiRunning: true } : {}) } : s))
      const text = isApiError(e, 'rate_limited') ? t('artifactDoc.direct.limited')
        : p?.reason === 'busy' ? t('artifactDoc.direct.busy')
        : p?.reason === 'outside' ? t('artifactDoc.outside')
        : errorText(e, locale, t('error.network'))
      toast({ level: 'error', text, group })
    }
  }, [close, id, locale, refresh, t])

  // Ctrl/Cmd+S saves while the edit mode is open (never the browser's Save page)
  useEffect(() => {
    if (!editing) return
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 's') { e.preventDefault(); void save() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [editing, save])

  /** Cancel: as leave, staying on the page */
  const cancel = leave
  /** the stale note: the typed text to the clipboard */
  const copyMine = useCallback(async () => {
    const cur = ref.current
    if (!cur) return
    try {
      await navigator.clipboard.writeText(changedText(cur.blocks, cur.read, cur.draft, t))
      toast({ level: 'success', text: t('artifactDoc.direct.copiedMine') })
    } catch { toast({ level: 'error', text: t('error.network') }) }
  }, [t])
  /** the stale note: drop the typed text and load the newest version's fields */
  const reload = useCallback(async () => {
    try { setState(await fetchFields()); await refresh() } catch (e) { toast({ level: 'error', text: errorText(e, locale, t('artifactDoc.direct.loadFailed')) }) }
  }, [fetchFields, locale, refresh, t])

  return { state, starting, dirty, start, change, save, cancel, leave, copyMine, reload }
}

/** The header's part in the edit mode: what is being edited, Cancel and Save (on a phone they are in the bottom bar). */
function DirectEditActions({ direct, wide }: { direct: DirectEdit; wide: boolean }) {
  const t = useT()
  const s = direct.state!
  return (
    <>
      <span className="truncate text-xs text-muted max-sm:hidden" data-testid="artifact-direct-editing">{t('artifactDoc.direct.editing', { v: s.base })}</span>
      {wide && (
        <>
          <Button size="sm" disabled={s.saving} onClick={() => void direct.cancel()} data-testid="artifact-direct-cancel">{t('artifactDoc.direct.cancel')}</Button>
          <Tooltip label={t('artifactDoc.direct.saveTip')}>
            <Button size="sm" variant="primary" busy={s.saving} disabled={s.aiRunning || s.stale !== null} onClick={() => void direct.save()} data-testid="artifact-direct-save">{t('artifactDoc.direct.save')}</Button>
          </Tooltip>
        </>
      )}
    </>
  )
}

/** Notes over the fields: an AI edit running, a newer version saved meanwhile (copy, then load), a whole-document problem. */
function DirectEditNotes({ direct }: { direct: DirectEdit }) {
  const t = useT()
  const s = direct.state!
  return (
    <>
      {s.aiRunning && s.stale === null && <div className="border-b border-line-soft bg-accent-soft px-4 py-2 text-xs text-ink" role="status" data-testid="artifact-direct-ai"><WaitLine text={t('artifactDoc.direct.aiRunning')} /></div>}
      {s.stale !== null && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line-soft bg-warn-soft px-4 py-2 text-xs text-warn" role="alert" data-testid="artifact-direct-stale">
          <span className="min-w-0 flex-1">{t('artifactDoc.direct.stale', { v: s.stale })}</span>
          <Button size="sm" onClick={() => void direct.copyMine()} data-testid="artifact-direct-copy"><Copy size={14} aria-hidden />{t('artifactDoc.direct.copyMine')}</Button>
          <Button size="sm" onClick={() => void direct.reload()} data-testid="artifact-direct-reload">{t('artifactDoc.direct.reload')}</Button>
        </div>
      )}
      {s.holdEnded && s.stale === null && (
        <div className="flex flex-wrap items-center gap-2 border-b border-line-soft bg-warn-soft px-4 py-2 text-xs text-warn" role="status" data-testid="artifact-direct-hold-ended">
          <span className="min-w-0 flex-1">{t('artifactDoc.direct.holdEnded')}</span>
          <Button size="sm" onClick={() => void direct.copyMine()} data-testid="artifact-direct-hold-copy"><Copy size={14} aria-hidden />{t('artifactDoc.direct.copyMine')}</Button>
        </div>
      )}
      {s.docProblem && <p className="border-b border-line-soft bg-danger-soft px-4 py-2 text-xs text-danger" role="alert" data-testid="artifact-direct-doc-problem">{t('artifactDoc.direct.problemsDoc')}</p>}
    </>
  )
}
