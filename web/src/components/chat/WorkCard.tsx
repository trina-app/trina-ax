// The work card beside a chat (plan docs/AGENTS/plan/20261209-2334-shared-chat-3c.md; the rules: lib/workCard.ts).
// Read only, two sections, each only when it has something, and the card (or its header button) only when one has
// (lib/workCard.ts workCardShows; UX review 12-11: no empty states):
// - the chat's files, as the comments: "이 채팅의 파일 N" (every file of the chat), the newest WORK_FILES_MAX (a row opens
//   the file beside the chat), then "모두 보기 ›" (the chat's files as a list, WorkFilesSheet) when there are more than
//   those, else "폴더에서 보기 ›" (Files at its folder) when it has one (QA 12-11: the heading read "폴더 · 아티팩트");
// - in a shared chat, its comments (`WorkComments`): how many, the two newest (the preview of "이 채팅의 댓글", unread ones in
//   its orange), a line opening that answer's comments and "모두 보기 ›" opening "이 채팅의 댓글"; read from the same list
//   (store/peopleMessages.ts, kept live by the chat.people event) through lib/workCard.ts visibleComments.
// Who has a shared chat open now is not in the card: the header's faces ring them in green (`useChatHere`: GET
// /api/chats/:id/viewers, read every 15 s while the chat is open and when the window comes back; `HereFaces`,
// PeopleStack's `here`).
// - Floating (`WorkCardFloat`): in the chat's right margin when there is room; ⌄ folds it, remembered on this device.
// - Otherwise a header button (`WorkCardButton`): a popover under it on a computer, a sheet on a phone. Folded with room
//   to float, the same button brings the floating card back.
import clsx from 'clsx'
import { ChevronDown, NotebookText, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { UserRef } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { openFilePreview, openTeamFile } from '../../lib/sidePanel'
import { aiName } from '../../lib/tabs'
import { withMe, WORK_CARD_GAP, WORK_CARD_W, type WorkFile } from '../../lib/workCard'
import { useLocale, useT } from '../../i18n'
import { useFaceOf, useNameOf } from '../../store/people'
import type { ViewPeople } from '../../store/peopleMessages'
import { Avatar, type AvatarUser } from '../Avatar'
import { FaceStack } from '../FaceStack'
import { IconButton, Modal, useMediaQuery } from '../ui'
import { Tooltip } from '../Tooltip'
import { CommentPreview } from './Comments'
import { FileKindIcon } from './TeamFilePicker'
import { FileSearchField, Highlighted } from '../FileContentSearch'
import { FileTypeIcon } from '../files/FileGrid'
import { ListRow } from '../list/List'
import { formatDateTime, formatShortDate } from '../../lib/format'

/** how often who has the chat open is read again while the card shows */
export const VIEWERS_EVERY_MS = 15_000
/** the card folded on this device (localStorage; about the app, not the person) */
export const WORK_CARD_FOLDED_KEY = 'mycel.workCard.folded'

export type WorkCardData = {
  chatId: string
  /** the newest of the chat's files (the card shows these) */
  files: WorkFile[]
  /** how many files the chat has in all (the heading's number); absent: `files.length` */
  fileCount?: number
  /** open the chat's files as a list (WorkFilesSheet), "모두 보기 ›" when there are more than the card shows */
  onAllFiles?: () => void
  /** the folder "Show in folder" opens; null: none */
  folder: string | null
  /** a shared chat (it has comments); false: a chat only I see (no 댓글 section) */
  shared: boolean
  meId: string
  /** a shared chat's comments (lib/workCard.ts workComments); absent: no such section (a chat only I see) */
  comments?: WorkCardComments
}

export type WorkCardComments = {
  count: number
  /** how many I have not read (the comment line's "새 댓글 N") */
  unread: number
  /** the newest, newest first */
  latest: ViewPeople[]
  unreadIds: ReadonlySet<string>
  mentionedOf: (ids: readonly string[]) => { id: string; name: string }[]
  /** open one answer's comments (null: the chat's own) */
  onOpen: (answerId: string | null) => void
  /** open "이 채팅의 댓글" */
  onAll: () => void
}

export function useWorkCardFolded(): [boolean, (v: boolean) => void] {
  const [folded, setFolded] = useState(() => { try { return localStorage.getItem(WORK_CARD_FOLDED_KEY) === '1' } catch { return false } })
  const set = (v: boolean) => {
    setFolded(v)
    try { if (v) localStorage.setItem(WORK_CARD_FOLDED_KEY, '1'); else localStorage.removeItem(WORK_CARD_FOLDED_KEY) } catch { /* storage blocked */ }
  }
  return [folded, set]
}

/** Who else has the chat open now, while `on`; null until known and after a failure (the card then says nothing about
 * who is here, never "only you"). */
export function useChatWatchers(chatId: string, on: boolean): UserRef[] | null {
  const [people, setPeople] = useState<UserRef[] | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    setPeople(null)
    const read = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
      api.call(API.chatWatchers, { params: { id: chatId } }).then((r) => live && setPeople(r.people), () => live && setPeople(null))
    }
    read()
    const timer = setInterval(read, VIEWERS_EVERY_MS)
    const back = () => { if (document.visibilityState === 'visible') read() }
    document.addEventListener('visibilitychange', back)
    return () => { live = false; clearInterval(timer); document.removeEventListener('visibilitychange', back) }
  }, [chatId, on])
  return on ? people : null
}

/** Everyone with the chat open now, me last (lib/workCard.ts withMe), read once for the work card and the header's
 * faces; null while unknown, after a failure and while not `on` (a chat only I see, or a confidential one). */
export function useChatHere(chatId: string, on: boolean, me: AvatarUser): AvatarUser[] | null {
  const others = useChatWatchers(chatId, on)
  // each with the people directory's photo (the list names them only: their letters showed, "Q Q")
  const faceOf = useFaceOf()
  const { id, name, avatarVersion } = me
  return useMemo(() => withMe<AvatarUser>(others && others.map(faceOf), { id, name, ...(avatarVersion ? { avatarVersion } : {}) }), [others, faceOf, id, name, avatarVersion])
}

/** The header's faces of who has the chat open now, each ringed in green (as Google Docs shows who is in a document),
 * where the header has no faces of its own (a chat shared by name, a phone). Only when someone besides me is here: my
 * face alone says nothing (the work card says it). */
export function HereFaces({ here, testId }: { here: AvatarUser[] | null; testId: string }) {
  const t = useT()
  if (!here || here.length < 2) return null
  const word = t('chat.here')
  return (
    <span className="flex shrink-0 items-center" data-testid={`${testId}-here`}>
      <FaceStack people={here} count={here.length} shown={3} phoneShown={2} size={24} tips here={{ ids: new Set(here.map((p) => p.id)), word }} testId={`${testId}-here`} />
      <span className="sr-only">{t('chat.hereNames', { names: here.map((p) => p.name).join(', ') })}</span>
    </span>
  )
}

/** The card's sections, each only when it has something (lib/workCard.ts workCardShows): the files and, in a shared chat,
 * the comments. `look`: 'card' (floating or a popover) or 'sheet' (a phone, larger rows). */
function WorkCardBody({ data, look, onLeave }: { data: WorkCardData; look: 'card' | 'sheet'; onLeave?: () => void }) {
  return (
    <>
      {data.files.length > 0 && <WorkFiles data={data} look={look} onLeave={onLeave} />}
      {data.shared && data.comments && data.comments.count > 0 && <WorkComments c={data.comments} meId={data.meId} look={look} onLeave={onLeave} />}
    </>
  )
}

/** Open one of the chat's files: a chat's own file in its preview, a team file as Drive opens it (beside the chat). */
function openWorkFile(chatId: string, f: WorkFile) {
  if (f.chatFileId) openFilePreview({ source: 'chat', chatId, fileId: f.chatFileId, name: f.name })
  else openTeamFile(f.path, null, chatId)
}

/** The card's 파일 section, as its 댓글 section: "이 채팅의 파일 N", the newest files one row each (the name, under it who
 * made it), then one link: "모두 보기 ›" when the chat has more than these, else "폴더에서 보기 ›" when it has a folder. */
function WorkFiles({ data, look, onLeave }: { data: WorkCardData; look: 'card' | 'sheet'; onLeave?: () => void }) {
  const t = useT()
  const open = (f: WorkFile) => {
    openWorkFile(data.chatId, f)
    onLeave?.()
  }
  const byWords = (f: WorkFile) => (f.by.kind === 'ai' ? aiName(t) : f.by.user?.id === data.meId ? t('chat.workCard.byMe') : t('chat.workCard.byPerson', { name: f.by.user?.name ?? t('chat.workCard.someone') }))
  const row = look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-8 text-label'
  const link = clsx('mt-1 inline-flex items-center font-medium text-accent-text hover:underline', look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-7 text-label')
  const count = data.fileCount ?? data.files.length
  const all = data.onAllFiles && count > data.files.length ? data.onAllFiles : null
  return (
    <section className="border-t border-line py-2.5 first:border-t-0" data-testid="work-card-files">
      <h3 className="mb-1 flex min-w-0 items-center gap-1.5 text-meta text-faint">
        <span className="truncate">{t('chat.workCard.files')}</span>
        <span className="shrink-0 tabular-nums" data-testid="work-card-files-count">{count}</span>
      </h3>
      <ul>
        {data.files.map((f) => (
          <li key={f.key}>
            {/* the file's name, and under it who made it: neither cut to fit the other (QA 12-10: "QA Membe…") */}
            <button type="button" onClick={() => open(f)} className={clsx('flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left text-ink hover:bg-hover', row)} title={`${f.name} · ${byWords(f)}`} data-testid="work-card-file">
              <FileKindIcon name={f.name} size={15} />
              <span className="flex min-w-0 flex-col">
                <span className="min-w-0 truncate">{f.name}</span>
                <span className="min-w-0 truncate text-meta text-faint" data-testid="work-card-file-by">{byWords(f)}</span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {all ? (
        // (the card's popover or sheet closes first, then the list opens: one dialog at a time)
        <button type="button" onClick={() => { onLeave?.(); requestAnimationFrame(all) }} aria-label={t('chat.workCard.allFilesLabel')} className={link} data-testid="work-card-all-files">
          {t('chat.workCard.seeAll')}<span aria-hidden className="ml-1">›</span>
        </button>
      ) : data.folder != null && (
        <Link to={`/files?path=${encodeURIComponent(data.folder)}`} onClick={onLeave} className={link} data-testid="work-card-open-folder">
          {t('chat.workCard.openFolder')}<span aria-hidden className="ml-1">›</span>
        </Link>
      )}
    </section>
  )
}

/** The card's 댓글 section: "댓글 N" (a plain count; review: no "새 댓글 N" pill here), the newest comments one line each (face,
 * name, the preview; an unread one in orange), "모두 보기 ›". Only with a comment (none: no section). */
function WorkComments({ c, meId, look, onLeave }: { c: WorkCardComments; meId: string; look: 'card' | 'sheet'; onLeave?: () => void }) {
  const t = useT()
  const faceOf = useFaceOf()
  const nameOf = useNameOf()
  const row = look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-8 text-label'
  const go = (f: () => void) => () => { f(); onLeave?.() }
  return (
    <section className="border-t border-line py-2.5" data-testid="work-card-comments">
      <h3 className="mb-1 flex min-w-0 items-center gap-1.5 text-meta text-faint">
        <span className="truncate">{t('chat.comments.title')}</span>
        <span className="shrink-0 tabular-nums" data-testid="work-card-comments-count">{c.count}</span>
      </h3>
      <ul>
          {c.latest.map((p) => {
            const fresh = c.unreadIds.has(p.id)
            return (
              <li key={p.id}>
                <button type="button" onClick={go(() => c.onOpen(p.answerId ?? null))} className={clsx('flex w-full min-w-0 items-center gap-2 rounded-md px-1 py-0.5 text-left hover:bg-hover', row, fresh ? 'text-accent-text' : 'text-ink')}
                  data-testid="work-card-comment" data-answer-id={p.answerId ?? ''} data-unread={fresh ? '' : undefined}>
                  {p.author ? <Avatar user={faceOf(p.author)} size={20} /> : <span className="h-5 w-5 shrink-0" aria-hidden />}
                  <span className="min-w-0 truncate">
                    <span className={clsx(fresh ? 'font-semibold' : 'font-medium')}>{nameOf(p.author) ?? p.author?.name}</span>{' '}
                    <span className={fresh ? undefined : 'text-muted'}><CommentPreview p={p} mentioned={c.mentionedOf(p.mentions)} meId={meId} /></span>
                  </span>
                </button>
              </li>
            )
          })}
      </ul>
      <button type="button" onClick={go(c.onAll)} className={clsx('mt-1 inline-flex items-center font-medium text-accent-text hover:underline', look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-7 text-label')} aria-label={t('chat.workCard.allCommentsLabel')} data-testid="work-card-all-comments">
        {t('chat.workCard.seeAll')}<span aria-hidden className="ml-1">›</span>
      </button>
    </section>
  )
}

function CardFrame({ children, head, className, testId }: { children: ReactNode; head: ReactNode; className?: string; testId: string }) {
  const t = useT()
  return (
    <aside aria-label={t('chat.workCard.title')} className={clsx('rounded-2xl border border-line bg-surface px-3.5 pt-1.5 pb-1 shadow-md', className)} style={{ width: WORK_CARD_W }} data-testid={testId}>
      <div className="flex h-9 items-center gap-1.5">
        <h2 className="min-w-0 flex-1 truncate text-label font-semibold text-ink">{t('chat.workCard.title')}</h2>
        {head}
      </div>
      {children}
    </aside>
  )
}

/** The card in the chat's right margin (its area is `relative`). */
export function WorkCardFloat({ data, onFold }: { data: WorkCardData; onFold: () => void }) {
  const t = useT()
  return (
    <div className="pointer-events-none absolute top-0 right-0 z-10" style={{ padding: WORK_CARD_GAP }}>
      <CardFrame testId="work-card" className="pointer-events-auto"
        head={<IconButton label={t('chat.workCard.fold')} compact onClick={onFold} data-testid="work-card-fold"><ChevronDown size={15} aria-hidden /></IconButton>}>
        <WorkCardBody data={data} look="card" />
      </CardFrame>
    </div>
  )
}

/** The header's button: brings a folded card back where it can float; else a popover (a computer) or a sheet (a phone). */
export function WorkCardButton({ data, phone, canFloat, onUnfold }: { data: WorkCardData; phone: boolean; canFloat: boolean; onUnfold: () => void }) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const wrap = useRef<HTMLSpanElement>(null)
  const button = useRef<HTMLButtonElement>(null)
  // a popover closes on a press outside it and on Escape (focus back to the button)
  useEffect(() => {
    if (!open || phone) return
    const down = (e: PointerEvent) => { if (!wrap.current?.contains(e.target as Node)) setOpen(false) }
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { setOpen(false); button.current?.focus() } }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [open, phone])
  // room came (a wider window): the floating card takes over
  useEffect(() => { if (canFloat) setOpen(false) }, [canFloat])
  const label = t('chat.workCard.title')
  const press = () => (canFloat ? onUnfold() : setOpen((v) => !v))
  return (
    <span ref={wrap} className="relative shrink-0">
      <Tooltip label={label}>
      <button ref={button} type="button" onClick={press} aria-label={label} aria-expanded={canFloat ? undefined : open} aria-haspopup={canFloat ? undefined : 'dialog'}
        className={clsx('inline-flex items-center gap-1.5 rounded-md text-muted hover:bg-hover hover:text-ink', phone ? 'justify-center p-3' : 'h-8 px-2 text-label font-medium', open && 'bg-hover text-ink')}
        data-testid="work-card-button">
        <NotebookText size={phone ? 20 : 16} aria-hidden />
        {/* the word too where the header has room (a narrow computer window: the icon, its name on hover) */}
        {!phone && <span className="max-lg:hidden">{label}</span>}
      </button>
      </Tooltip>
      {open && !phone && (
        <div className="absolute top-full right-0 z-30 mt-1.5">
          <CardFrame testId="work-card-popover" className="shadow-pop"
            head={<IconButton label={t('common.close')} compact onClick={() => { setOpen(false); button.current?.focus() }} data-testid="work-card-close"><X size={15} aria-hidden /></IconButton>}>
            <WorkCardBody data={data} look="card" onLeave={() => setOpen(false)} />
          </CardFrame>
        </div>
      )}
      {phone && (
        <Modal open={open} onClose={() => setOpen(false)} title={label} returnTo={button.current}>
          <div data-testid="work-card-sheet" className="-my-2.5">
            <WorkCardBody data={data} look="sheet" onLeave={() => setOpen(false)} />
          </div>
        </Modal>
      )}
    </span>
  )
}

/** a list longer than this gets a name search at its top */
export const FILES_SEARCH_FROM = 10

/** Every file of the chat as a list, titled "이 채팅의 파일 (N)": a phone's group chat's ⋯ opens it (no work card there),
 * and the card's "모두 보기 ›" where the chat has more files than the card shows. The rows are the app's shared list row
 * (ListRow) with Drive's type icon, as Drive lists files: one line each, the newest first, the date at the end; who sent
 * it only when that is someone else (a name, never "트리나" on every row). A name search at the top when the list is
 * longer than FILES_SEARCH_FROM; "폴더에서 보기 ›" in the title row beside ×, in reach without scrolling (owner 12-12). The files are the ones the
 * work card has (lib/workCard.ts workFiles: what this viewer's messages hold), nothing more. A computer: a wider dialog
 * (as "이 채팅의 댓글"); a phone: a sheet of the whole height that does not jump while the list narrows. */
export function WorkFilesSheet({ data, open, onClose }: { data: WorkCardData; open: boolean; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const phone = useMediaQuery('(max-width: 767.98px)')
  const [q, setQ] = useState('')
  useEffect(() => { if (!open) setQ('') }, [open])
  const files = useMemo(() => [...data.files].sort((a, b) => b.at.localeCompare(a.at)), [data.files])
  const query = q.trim().normalize('NFC').toLowerCase()
  const shown = query ? files.filter((f) => f.name.normalize('NFC').toLowerCase().includes(query)) : files
  const by = (f: WorkFile) => (f.by.kind === 'person' && f.by.user && f.by.user.id !== data.meId ? f.by.user.name : null)
  const folderLink = data.folder != null && (
    <Link to={`/files?path=${encodeURIComponent(data.folder)}`} onClick={onClose} className="inline-flex min-h-8 items-center rounded-md px-2 text-label font-medium whitespace-nowrap text-accent-text hover:bg-hover max-md:min-h-11" data-testid="chat-files-open-folder">
      {t('chat.workCard.openFolder')}<span aria-hidden className="ml-1">›</span>
    </Link>
  )
  return (
    <Modal open={open} onClose={onClose} width={640} title={t('chat.workCard.filesCount', { n: data.files.length })} headerEnd={folderLink || undefined}>
      <div data-testid="work-files-sheet" className="-mb-2 sm:min-h-[min(60vh,32rem)] max-sm:min-h-[calc(min(var(--app-h,100dvh)*0.92,var(--app-h,100dvh)-var(--safe-top)-0.5rem)-10rem)]">
        {files.length > FILES_SEARCH_FROM && (
          // (ui.tsx stickyCls's fill, stuck at the scroller's edge over its padding: top -1.25rem, as much padding of its own)
          <div className="sticky -top-5 z-20 -mt-5 bg-[var(--sticky-bg)] pt-5 pb-2">
            <FileSearchField value={q} onChange={setQ} phone={phone} label={t('files.search.placeholder')} placeholder={t('files.search.placeholder')} testId="chat-files-search" />
          </div>
        )}
        {shown.length === 0 ? (
          <p className="px-1 py-6 text-center text-sm text-muted" data-testid="chat-files-none">{t('picker.noResults', { q: q.trim() })}</p>
        ) : (
          <ul>
            {shown.map((f) => {
              const who = by(f)
              return (
                <ListRow
                  key={f.key}
                  icon={<FileTypeIcon name={f.name} />}
                  name={query ? <Highlighted text={f.name} query={q} /> : f.name}
                  nameTitle={f.name}
                  nameEnd={<>{who && <span className="mr-1.5 inline-block max-w-28 truncate align-bottom" data-testid="chat-file-by">{who}</span>}<time dateTime={f.at} title={formatDateTime(f.at, locale)}>{formatShortDate(f.at, locale)}</time></>}
                  onClick={() => { openWorkFile(data.chatId, f); onClose() }}
                  testId="chat-file-row"
                />
              )
            })}
          </ul>
        )}
      </div>
    </Modal>
  )
}
