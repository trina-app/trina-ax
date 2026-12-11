// The work card beside a chat (plan docs/AGENTS/plan/20261209-2334-shared-chat-3c.md; the rules: lib/workCard.ts).
// Read only: the chat's folder with its newest files (a row opens the file beside the chat; "Show in folder" opens Files
// there) and, in a shared chat, who has the chat open now, me last (`useChatHere`: GET /api/chats/:id/viewers, read every
// 15 s while the chat is open and when the window comes back; nothing when it fails). Never in a chat only I see. The
// same list rings the header's faces in green (`HereFaces`, PeopleStack's `here`), one read for both.
// In a shared chat, between the two, the chat's comments (`WorkComments`): how many, the two newest (the preview of "이 채팅의
// 댓글", unread ones in its orange), a line opening that answer's comments and "모두 보기 ›" opening "이 채팅의 댓글"; read from
// the same list (store/peopleMessages.ts, kept live by the chat.people event) through lib/workCard.ts visibleComments.
// - Floating (`WorkCardFloat`): in the chat's right margin when there is room; ⌄ folds it, remembered on this device.
// - Otherwise a header button (`WorkCardButton`): a popover under it on a computer, a sheet on a phone. Folded with room
//   to float, the same button brings the floating card back.
import clsx from 'clsx'
import { ChevronDown, NotebookText, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { UserRef } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useFolderName } from '../../lib/folderLabels'
import { openFilePreview, openTeamFile } from '../../lib/sidePanel'
import { aiName } from '../../lib/tabs'
import { VIEWERS_SHOWN, withMe, WORK_CARD_GAP, WORK_CARD_W, type WorkFile } from '../../lib/workCard'
import { useT } from '../../i18n'
import { useFaceOf, useNameOf } from '../../store/people'
import type { ViewPeople } from '../../store/peopleMessages'
import { Avatar, type AvatarUser } from '../Avatar'
import { FaceStack } from '../FaceStack'
import { IconButton, Modal } from '../ui'
import { Tooltip } from '../Tooltip'
import { CommentPreview } from './Comments'
import { FileKindIcon } from './TeamFilePicker'

/** how often who has the chat open is read again while the card shows */
export const VIEWERS_EVERY_MS = 15_000
/** the card folded on this device (localStorage; about the app, not the person) */
export const WORK_CARD_FOLDED_KEY = 'mycel.workCard.folded'

export type WorkCardData = {
  chatId: string
  files: WorkFile[]
  /** the folder "Show in folder" opens; null: none */
  folder: string | null
  /** a shared chat: who has it open now is asked; false: a chat only I see (no such section) */
  shared: boolean
  meId: string
  /** who has it open now, me last (`useChatHere`); null: not known (the section is left out) */
  here: AvatarUser[] | null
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

/** The card's sections. `look`: 'card' (floating or a popover) or 'sheet' (a phone, larger rows). */
function WorkCardBody({ data, look, onLeave }: { data: WorkCardData; look: 'card' | 'sheet'; onLeave?: () => void }) {
  const viewers = data.shared ? data.here : null
  const t = useT()
  const folderName = useFolderName()
  const open = (f: WorkFile) => {
    if (f.chatFileId) openFilePreview({ source: 'chat', chatId: data.chatId, fileId: f.chatFileId, name: f.name })
    else openTeamFile(f.path, null, data.chatId)
    onLeave?.()
  }
  const byWords = (f: WorkFile) => (f.by.kind === 'ai' ? aiName(t) : f.by.user?.id === data.meId ? t('chat.workCard.byMe') : t('chat.workCard.byPerson', { name: f.by.user?.name ?? t('chat.workCard.someone') }))
  // me last, as "Olga (나)": one row each (face and name), so a long name of someone else never cuts mine (QA 12-10);
  // the first others up to VIEWERS_SHOWN with me, then "+ N more"
  const nameOf = (p: AvatarUser) => (p.id === data.meId ? t('chat.workCard.me', { name: p.name }) : p.name)
  const others = (viewers ?? []).filter((p) => p.id !== data.meId)
  const mine = (viewers ?? []).filter((p) => p.id === data.meId)
  const shownViewers = [...others.slice(0, Math.max(0, VIEWERS_SHOWN - mine.length)), ...mine]
  const moreViewers = (viewers?.length ?? 0) - shownViewers.length
  const row = look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-8 text-label'
  return (
    <>
      <section className="border-t border-line py-2.5 first:border-t-0" data-testid="work-card-folder">
        <h3 className="mb-1 truncate text-meta text-faint">
          {data.folder != null ? t('chat.workCard.folder', { name: folderName(data.folder) }) : t('chat.workCard.files')}
        </h3>
        {data.files.length ? (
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
        ) : (
          <p className="text-label text-muted" data-testid="work-card-no-files">{t('chat.workCard.noFiles')}</p>
        )}
        {data.folder != null && (
          <Link to={`/files?path=${encodeURIComponent(data.folder)}`} onClick={onLeave} className={clsx('mt-1 inline-flex items-center font-medium text-accent-text hover:underline', look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-7 text-label')} data-testid="work-card-open-folder">
            {t('chat.workCard.openFolder')}<span aria-hidden className="ml-1">›</span>
          </Link>
        )}
      </section>
      {data.shared && data.comments && <WorkComments c={data.comments} meId={data.meId} look={look} onLeave={onLeave} />}
      {data.shared && viewers && (
        <section className="border-t border-line py-2.5" data-testid="work-card-viewers">
          <h3 className="mb-1.5 text-meta text-faint">{t('chat.workCard.viewers')}</h3>
          {/* one row each, the green mark on every face (the heading says what it is): others first, me last */}
          <ul className="flex flex-col gap-1 text-label text-ink" data-testid={viewers.length > 1 ? 'work-card-viewing' : 'work-card-only-me'}>
            {shownViewers.map((p) => (
              <li key={p.id} className="flex min-w-0 items-center gap-2" data-testid="work-card-viewer" data-me={p.id === data.meId ? '' : undefined}>
                <span className="relative shrink-0">
                  <Avatar user={p} size={20} />
                  <span className="absolute -right-0.5 -bottom-0.5 h-2 w-2 rounded-full bg-ok ring-2 ring-surface" aria-hidden />
                </span>
                <span className="min-w-0 truncate">{nameOf(p)}</span>
              </li>
            ))}
            {moreViewers > 0 && <li className="pl-7 text-meta text-muted" data-testid="work-card-viewers-more">{t('chat.workCard.viewersMore', { n: moreViewers })}</li>}
          </ul>
        </section>
      )}
    </>
  )
}

/** The card's 댓글 section: "댓글 N" (with "새 댓글 N" while some are unread), the newest comments one line each (face,
 * name, the preview; an unread one in orange), "모두 보기 ›"; with none, one quiet line. */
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
        {c.count > 0 && <span className="shrink-0 tabular-nums" data-testid="work-card-comments-count">{c.count}</span>}
        {c.unread > 0 && <span className="shrink-0 rounded-full bg-accent px-1.5 text-micro leading-4 font-semibold text-accent-ink" data-testid="work-card-comments-new">{t('chat.comments.new', { n: c.unread })}</span>}
      </h3>
      {c.latest.length ? (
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
      ) : (
        <p className="text-label text-muted" data-testid="work-card-no-comments">{t('chat.workCard.noComments')}</p>
      )}
      {c.count > 0 && (
        <button type="button" onClick={go(c.onAll)} className={clsx('mt-1 inline-flex items-center font-medium text-accent-text hover:underline', look === 'sheet' ? 'min-h-11 text-sm' : 'min-h-7 text-label')} data-testid="work-card-all-comments">
          {t('chat.workCard.allComments')}<span aria-hidden className="ml-1">›</span>
        </button>
      )}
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
