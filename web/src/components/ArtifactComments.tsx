// Comments in the artifact viewer (docs/design/artifacts.md §11 Phase 2; decision
// docs/decisions/20261214-artifacts-comments.md; API shared/src/api/artifact-comments.ts). Shown in the viewer's side
// column on a computer (a tab beside History) and in a bottom sheet on a phone (pages/ArtifactView.tsx).
// - The list: oldest first, open ones first, the resolved ones folded under "Resolved (n)". Each comment: who and
//   when, where (slide 3 · its block; "older version v2" when the artifact has moved on: a press shows that version and
//   slide), the words (plain text, the people it mentions in the mention look), and Resolve / Reopen (its author or an
//   editor), Delete (its author), "AI에게 반영 요청" (an editor: the comment becomes their request in the request box,
//   with the request box's queue and limits), and what the AI did with it.
// - The box: anchored to the slide shown, optionally one of its blocks; "@" lists the people the server offers (the
//   rooms' mention box). People the artifact does not open for come last in that list, dimmed, "not shared yet"; picked
//   anyway, the send is refused (here and by the server: nothing is saved): the box says so and offers Share to someone
//   who may share it, so a mention never shares it by itself.
import clsx from 'clsx'
import { Check, MessageSquare, RotateCcw, Sparkles, Trash2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react'
import { ARTIFACT_COMMENT_MAX, type ArtifactComment, type ArtifactCommentBlock, type ArtifactCommentPerson, type ArtifactDocEdit, type ArtifactDocKind } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../lib/api'
import { formatRelative } from '../lib/format'
import { mentionClass, mentionParts } from '../lib/rooms'
import { useLocale, useT } from '../i18n'
import { toast } from '../store/ui'
import { TokenTextarea } from './TokenTextarea'
import { useMentionMenu } from './rooms/useMentionMenu'
import { composing } from './composer/keys'
import { Button, IconButton } from './ui'

export interface CommentsState {
  items: ArtifactComment[]
  canApply: boolean
  blocks: ArtifactCommentBlock[]
}

/** open comments per page (the slide markers), for comments anchored to a page */
export function marksOf(items: readonly ArtifactComment[]): Record<number, number> {
  const m: Record<number, number> = {}
  for (const c of items) if (!c.resolved && c.page !== null) m[c.page] = (m[c.page] ?? 0) + 1
  return m
}

const APPLIED_KEY = { queued: 'artifactDoc.comments.appliedQueued', running: 'artifactDoc.comments.appliedRunning', done: 'artifactDoc.comments.appliedDone', failed: 'artifactDoc.comments.appliedFailed' } as const

export function ArtifactComments({ id, kind, state, latest, shown, page, meId, canShare, focus, onReload, onJump, onApplied, onShare, autoFocus }: {
  id: string
  kind: ArtifactDocKind
  state: CommentsState | null
  latest: number
  /** the version shown (a new comment is made on it) */
  shown: number
  /** the page shown, from 0 */
  page: number
  meId: string
  canShare: boolean
  /** a comment to show (an Activity link): scrolled to and marked */
  focus: string | null
  onReload: () => Promise<void>
  onJump: (version: number, page: number | null) => void
  onApplied: (edit: ArtifactDocEdit) => void
  onShare: () => void
  autoFocus?: boolean
}) {
  const t = useT()
  const locale = useLocale()
  const [onlyPage, setOnlyPage] = useState(false)
  const [showResolved, setShowResolved] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const listRef = useRef<HTMLOListElement>(null)
  const items = state?.items ?? []
  const here = (c: ArtifactComment) => !onlyPage || c.page === page || c.page === null
  const open = items.filter((c) => !c.resolved && here(c))
  const resolved = items.filter((c) => !!c.resolved && here(c))
  const slides = kind === 'slides'

  useEffect(() => {
    if (!focus || !state) return
    const c = state.items.find((x) => x.id === focus)
    if (c?.resolved) setShowResolved(true)
    requestAnimationFrame(() => listRef.current?.parentElement?.querySelector<HTMLElement>(`[data-comment-id="${CSS.escape(focus)}"]`)?.scrollIntoView({ block: 'center' }))
  }, [focus, state])

  const act = async (c: ArtifactComment, what: 'resolve' | 'reopen' | 'delete' | 'apply') => {
    if (busy) return
    setBusy(c.id)
    try {
      // no confirm (docs/decisions/20261123-do-then-undo.md: never a new one); the toast says it is gone
      if (what === 'delete') {
        await api.call(API.deleteArtifactDocComment, { params: { id, commentId: c.id } })
        toast({ level: 'info', text: t('artifactDoc.comments.deleted') })
      }
      else if (what === 'apply') {
        const r = await api.call(API.applyArtifactDocComment, { params: { id, commentId: c.id }, body: {} })
        onApplied(r.edit)
        toast({ level: 'success', text: t('artifactDoc.comments.applySent') })
      } else await api.call(API.resolveArtifactDocComment, { params: { id, commentId: c.id }, body: { resolved: what === 'resolve' } })
      await onReload()
    } catch (e) {
      const reason = isApiError(e) ? e.body.params?.reason : undefined
      const text = isApiError(e, 'rate_limited') ? t('artifactDoc.edit.limited')
        : reason === 'already_applied' ? t('artifactDoc.comments.alreadyApplied')
        : reason === 'already_done' ? t('artifactDoc.comments.alreadyDone')
        : reason === 'queue_full' ? t('artifactDoc.edit.queueFull')
        : reason === 'no_ai' ? t('artifactDoc.edit.noAi')
        : reason === 'artifact_confidential' ? t('artifactDoc.edit.confidential')
        : reason === 'outside' ? t('artifactDoc.outside')
        : errorText(e, locale, t('error.network'))
      toast({ level: 'error', text })
      // applied meanwhile (another tab or person): show it as it is now, without the button
      if (reason === 'already_done' || reason === 'already_applied') void onReload().catch(() => {})
    } finally {
      setBusy(null)
    }
  }

  const where = (c: ArtifactComment) => {
    const at = c.page === null ? t('artifactDoc.comments.whole') : slides ? t('artifactDoc.comments.slide', { n: c.page + 1 }) : t('artifactDoc.comments.page')
    // the block's own words (never its field name); a block with no words: "Block"
    return c.slot ? `${at} · ${c.slotLabel || t('artifactDoc.comments.block')}` : at
  }

  const row = (c: ArtifactComment) => {
    const parts = mentionParts(c.body, c.mentions)
    const applying = c.applied && (c.applied.status === 'queued' || c.applied.status === 'running')
    // applied once (the AI saved a version from it): not offered again (the server refuses it too, 409 already_done)
    const applied = c.applied?.status === 'done'
    return (
      <li key={c.id} data-testid="artifact-comment" data-comment-id={c.id} data-resolved={c.resolved ? '' : undefined} className={clsx('rounded-xl border px-3 py-2.5', c.id === focus ? 'border-accent/50 bg-accent-soft' : 'border-line-soft bg-surface', c.resolved && 'opacity-80')}>
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 truncate text-sm font-medium text-ink" data-testid="artifact-comment-author">{c.author?.name ?? t('artifactDoc.someone')}</span>
          <span className="shrink-0 text-xs text-muted">{formatRelative(c.createdAt, locale)}</span>
        </div>
        <button type="button" onClick={() => onJump(c.version, c.page)} className="mt-0.5 flex max-w-full items-center gap-1.5 text-left text-xs text-muted hover:text-ink" data-testid="artifact-comment-where">
          <span className="truncate">{where(c)}</span>
          {c.version < latest && <span className="shrink-0 rounded bg-warn-soft px-1 text-nano font-medium text-warn" data-testid="artifact-comment-older">{t('artifactDoc.comments.older', { v: c.version })}</span>}
        </button>
        <p className="mt-1.5 text-sm break-words whitespace-pre-wrap text-ink" data-testid="artifact-comment-body">
          {parts.map((x, i) => (x.userId ? <span key={i} className={clsx(mentionClass(x.userId === meId))}>{x.text}</span> : <span key={i}>{x.text}</span>))}
        </p>
        {c.applied && (
          <p className={clsx('mt-1.5 flex items-center gap-1 text-xs', c.applied.status === 'failed' ? 'text-warn' : 'text-accent-text')} data-testid="artifact-comment-applied" data-status={c.applied.status}>
            <Sparkles size={12} aria-hidden />{t(APPLIED_KEY[c.applied.status], { v: c.applied.version ?? latest })}
          </p>
        )}
        {c.resolved && <p className="mt-1.5 text-xs text-muted">{t('artifactDoc.comments.resolvedBy', { who: c.resolved.by?.name ?? t('artifactDoc.someone') })}</p>}
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {state?.canApply && !c.resolved && !applied && (
            <Button size="sm" busy={busy === c.id} disabled={!!applying || busy !== null} onClick={() => void act(c, 'apply')} title={t('artifactDoc.comments.applyHint')} data-testid="artifact-comment-apply">
              <Sparkles size={14} className="text-accent-text" aria-hidden />{t('artifactDoc.comments.apply')}
            </Button>
          )}
          {c.canResolve && (c.resolved
            ? <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(c, 'reopen')} data-testid="artifact-comment-reopen"><RotateCcw size={14} aria-hidden />{t('artifactDoc.comments.reopen')}</Button>
            : <Button size="sm" variant="ghost" disabled={busy !== null} onClick={() => void act(c, 'resolve')} data-testid="artifact-comment-resolve"><Check size={14} aria-hidden />{t('artifactDoc.comments.resolve')}</Button>)}
          {c.canDelete && <IconButton label={t('artifactDoc.comments.delete')} compact disabled={busy !== null} onClick={() => void act(c, 'delete')} className="ml-auto" data-testid="artifact-comment-delete"><Trash2 size={14} aria-hidden /></IconButton>}
        </div>
      </li>
    )
  }

  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={t('artifactDoc.comments.title')} data-testid="artifact-comments">
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2">
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={onlyPage} onChange={(e) => setOnlyPage(e.target.checked)} className="accent-[var(--color-accent)]" data-testid="artifact-comments-only-page" />
          {slides ? t('artifactDoc.comments.onlySlide') : t('artifactDoc.comments.onlyPage')}
        </label>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        {!state ? null : open.length === 0 && resolved.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-4 py-8 text-center text-sm text-muted" data-testid="artifact-comments-empty">
            <MessageSquare size={20} className="text-faint" aria-hidden />
            {t('artifactDoc.comments.empty')}
          </div>
        ) : (
          <>
            <ol ref={listRef} className="flex flex-col gap-2" data-testid="artifact-comments-list">{open.map(row)}</ol>
            {resolved.length > 0 && (
              <div className="mt-3">
                <button type="button" aria-expanded={showResolved} onClick={() => setShowResolved(!showResolved)} className="px-1 text-xs font-medium text-muted hover:text-ink" data-testid="artifact-comments-resolved-toggle">
                  {t('artifactDoc.comments.resolvedCount', { n: resolved.length })}
                </button>
                {showResolved && <ol className="mt-2 flex flex-col gap-2" data-testid="artifact-comments-resolved">{resolved.map(row)}</ol>}
              </div>
            )}
          </>
        )}
      </div>
      <CommentBox id={id} kind={kind} shown={shown} page={page} latest={latest} blocks={state?.blocks ?? []} meId={meId} canShare={canShare} canApply={!!state?.canApply} onShare={onShare} onPosted={onReload} autoFocus={autoFocus} />
    </section>
  )
}

function CommentBox({ id, kind, shown, page, latest, blocks, meId, canShare, canApply, onShare, onPosted, autoFocus }: {
  id: string; kind: ArtifactDocKind; shown: number; page: number; latest: number; blocks: ArtifactCommentBlock[]; meId: string; canShare: boolean; canApply: boolean
  onShare: () => void; onPosted: () => Promise<void>; autoFocus?: boolean
}) {
  const t = useT()
  const locale = useLocale()
  const [text, setText] = useState('')
  const [slot, setSlot] = useState('')
  const [sending, setSending] = useState(false)
  const [people, setPeople] = useState<ArtifactCommentPerson[]>([])
  const [refused, setRefused] = useState<string[] | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => {
    let live = true
    api.call(API.listArtifactDocCommentPeople, { params: { id } }).then((r) => { if (live) setPeople(r.items) }, () => {})
    return () => { live = false }
  }, [id])
  const members = useMemo(() => people.map((p) => ({ id: p.id, name: p.name })), [people])
  // people the artifact does not open for: listed after the others, dimmed, "not shared yet" (a send still refuses them)
  const notSharedHint = t('artifactDoc.comments.notShared')
  const muted = useMemo(() => ({ ids: new Set(people.filter((p) => !p.canRead).map((p) => p.id)), hint: notSharedHint }), [people, notSharedHint])
  const menu = useMentionMenu({ text, setText, input, members, meId, muted })
  const pageBlocks = blocks.filter((b) => b.page === page)
  // another slide: the block picked was this one's
  useEffect(() => setSlot(''), [page, shown])
  const anchor = kind === 'page' ? null : page
  const submit = async (e?: FormEvent) => {
    e?.preventDefault()
    const words = text.trim()
    if (!words || sending) return
    const mentions = menu.mentions()
    // someone the artifact does not open for: said here first (the server refuses it the same way)
    const cannot = mentions.filter((m) => people.find((p) => p.id === m)?.canRead === false)
    if (cannot.length) { setRefused(cannot); return }
    setSending(true)
    try {
      await api.call(API.postArtifactDocComment, { params: { id }, body: { body: words, version: shown, page: anchor, slot: slot && anchor !== null ? slot : null, mentions } })
      setText('')
      menu.reset()
      setRefused(null)
      await onPosted()
    } catch (err) {
      const p = isApiError(err, 'conflict') ? err.body.params : undefined
      if (p?.reason === 'mention_no_access') setRefused(String(p.people ?? '').split(',').filter(Boolean))
      else {
        const bad = isApiError(err, 'validation') && err.body.fields?.body === 'bad_chars'
        toast({ level: 'error', text: isApiError(err, 'rate_limited') ? t('artifactDoc.comments.limited') : p?.reason === 'comments_full' ? t('artifactDoc.comments.full') : p?.reason === 'too_many_open' ? t('artifactDoc.comments.tooManyOpen') : bad ? t('artifactDoc.comments.badChars') : errorText(err, locale, t('error.network')) })
      }
    } finally {
      setSending(false)
    }
  }
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (menu.onKeyDown(e)) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && !composing(e)) { e.preventDefault(); void submit() }
  }
  const refusedNames = (refused ?? []).map((uid) => people.find((p) => p.id === uid)?.name ?? '').filter(Boolean).join(', ')
  const at = anchor === null ? t('artifactDoc.comments.whole') : kind === 'slides' ? t('artifactDoc.comments.slide', { n: page + 1 }) : t('artifactDoc.comments.page')
  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-2 border-t border-line-soft p-3" data-testid="artifact-comment-box">
      <div className="flex min-w-0 items-center gap-2 text-xs text-muted">
        <span className="shrink-0" data-testid="artifact-comment-anchor">{at}{shown < latest ? ` · v${shown}` : ''}</span>
        {anchor !== null && pageBlocks.length > 0 && (
          <select value={slot} onChange={(e) => setSlot(e.target.value)} aria-label={t('artifactDoc.comments.block')} className="min-w-0 flex-1 truncate rounded-md border border-field-border bg-surface px-1.5 py-1 text-xs text-ink max-md:min-h-11" data-testid="artifact-comment-block">
            <option value="">{kind === 'slides' ? t('artifactDoc.comments.wholeSlide') : t('artifactDoc.comments.wholePage')}</option>
            {pageBlocks.map((b, i) => <option key={b.slot} value={b.slot}>{b.label || `${t('artifactDoc.comments.block')} ${i + 1}`}</option>)}
          </select>
        )}
      </div>
      {menu.list}
      <div className="rounded-xl border border-field-border bg-surface transition focus-within:border-accent focus-within:ring-1 focus-within:ring-accent">
        <TokenTextarea
          ref={input}
          value={text}
          {...menu.inputProps}
          onKeyDown={onKey}
          rows={2}
          maxLength={ARTIFACT_COMMENT_MAX}
          placeholder={t('artifactDoc.comments.placeholder')}
          aria-label={t('artifactDoc.comments.placeholder')}
          autoFocus={autoFocus}
          className="block max-h-40 min-h-14 w-full resize-none bg-transparent px-3 pt-2.5 text-sm text-ink outline-none placeholder:text-faint"
          data-testid="artifact-comment-input"
        />
        <div className="flex items-center justify-between gap-2 px-2 pb-2">
          <span className="pl-1 text-xs text-faint">{canApply ? '' : t('artifactDoc.comments.suggestHint')}</span>
          <Button type="submit" size="sm" variant="primary" busy={sending} disabled={!text.trim()} data-testid="artifact-comment-send">{t('artifactDoc.comments.send')}</Button>
        </div>
      </div>
      {refused && refused.length > 0 && (
        <div className="flex flex-col gap-2 rounded-lg border-l-2 border-warn bg-warn-soft px-3 py-2 text-xs text-ink" role="alert" data-testid="artifact-comment-no-access">
          <span>{canShare ? t('artifactDoc.comments.noAccessShare', { names: refusedNames || t('artifactDoc.someone') }) : t('artifactDoc.comments.noAccessAsk', { names: refusedNames || t('artifactDoc.someone') })}</span>
          {canShare && <Button size="sm" className="self-start" onClick={onShare} data-testid="artifact-comment-share">{t('artifactDoc.share')}</Button>}
        </div>
      )}
    </form>
  )
}
