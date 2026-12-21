// Comments under Trina's answers (docs/decisions/20261211-comments-under-answers.md; option D, the owner-reviewed
// mockup proto-d): in a shared chat the box always asks Trina, and people talk to each other only here.
//   - `CommentLine`: under an answer, a grey "N comments" with the faces of who commented (their photos); orange with "N
//     new" only while there are comments I have not read (Message.comments). Beside it (or alone, with none) a quiet
//     grey "댓글 달기", always in sight on a computer (a phone: in the long-press sheet);
//   - `ChatCommentsCard`: the comments on the chat itself (a shared chat with no answer yet), one line at the top;
//   - `CommentsPanel`: one answer's comments (or the chat's) in the thread column beside the chat (the whole screen on a
//     phone): the answer's first line on top, the comments in the rooms' runs (rooms/MessageRun.tsx MessageRuns, each a
//     PeopleMessageView: @mentions, photos and files, edit, delete), and the comment box (Composer as a comment box);
//     what is in sight is marked read (POST …/comments/read);
//     In a project chat whose answer went to its project's room, those comments ARE that room's thread (option D step 2,
//     docs/decisions/20261211-answer-comments-room-thread.md): a "# room" chip in the header goes there, and the room's
//     thread panel (rooms/ThreadPanel.tsx) draws this same panel with its own head and the answer card on top;
//   - `AllComments`: the header ⋯'s "이 채팅의 댓글" (and the work card's 모두 보기): every comment grouped by answer, the
//     newest first; a click goes to the answer and opens its comments. A computer: the right column, as an answer's
//     comments (Google Docs' comment sidebar), whose comments then have ← back to the list; a phone: the bottom sheet;
//   - "@전체" in the box (docs/decisions/20261221-comment-mention-everyone.md): `everyone` (GET …/mention-people) offers
//     the rooms' row (ChatMentionMenu.tsx); a comment whose text then has the word goes with mentionsAll and shows it as
//     a mention (rooms/MessageText.tsx MentionedText, CommentPreview);
//   - `chatterHint`: whether the box's words look like talk to people ("댓글로 남길까요?" above the box, the mockup's one
//     button);
//   - previews (the panel's head, "이 채팅의 댓글", the chat's own card) read as the panel does: lib/groupChat.ts
//     quotePlain for an answer's first line, commentPreview for a comment.
import clsx from 'clsx'
import { ArrowLeft, Hash, MessageCircle, X } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { API, roomMentionAllIn, type Attachment, type Chat, type CommentSummary, type UserRef } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { commentPreview, quotePlain, sentFilesText } from '../../lib/groupChat'
import { ALL_MENTION_ID, allMentionNames, mentionClass } from '../../lib/rooms'
import { MENTION_ALL_WORDS } from '../rooms/useMentionMenu'
import { api } from '../../lib/api'
import { aiName } from '../../lib/tabs'
import { navigateTo } from '../../lib/nav'
import { useStickToBottom } from '../../lib/stickToBottom'
import { visibleComments } from '../../lib/workCard'
import { useChats } from '../../store/chats'
import { commentsOf, usePeopleMessages, type ViewPeople } from '../../store/peopleMessages'
import { useFaceOf, useNameOf } from '../../store/people'
import type { ViewMessage } from '../../store/thread'
import { Avatar } from '../Avatar'
import { IconButton, Modal } from '../ui'
import { AiMark } from '../rooms/AiFace'
import { MessageRuns } from '../rooms/MessageRun'
import { SENDER_NAME } from '../messages/senderName'
import Composer, { type ComposerHandle } from './Composer'
import { everyoneCount } from './ChatMentionMenu'
import { composerInset } from './composerBox'
import { PeopleMessageView } from './GroupChat'

const NO_PEOPLE: readonly UserRef[] = []
/** a comment panel shows no date lines (the mockup): every comment counts as one day */
const ONE_DAY = () => ''

/** Words that read like talk to people, not a request to Trina: a short line asking when, where, who, lunch, a meeting, a
 * laugh or a thanks (the mockup's own rule; Enter still asks Trina, the line only offers a comment) */
const CHATTER = /(언제|어디서|어디야|누가|몇 ?시|점심|회의|ㅋㅋ|ㅎㅎ|고마워요|감사해요|lunch|meeting|thanks|thank you|lol|haha|when are|who is)/i
export function chatterHint(text: string): boolean {
  const s = text.trim()
  return s.length > 0 && s.length <= 24 && !s.startsWith('/') && CHATTER.test(s)
}

/** Above the box while its words look like talk to people: the mockup's one dashed button "💬 댓글로 남길까요?". Enter
 * still asks Trina; the click posts the words as a comment (under the answer whose comments are open, else the newest
 * answer, else on the chat). */
export function ChatterHint({ onComment }: { onComment: () => void }) {
  const t = useT()
  return (
    <div role="status" className="flex px-4 pt-2.5 -mb-1" data-testid="chatter-hint">
      <button type="button" onClick={onComment} className="touch-hit inline-flex items-center gap-1.5 rounded-full border border-dashed border-accent/45 px-3 py-1 text-xs font-medium text-accent-text hover:bg-accent-soft" data-testid="chatter-hint-comment">
        <MessageCircle size={13} aria-hidden />{t('chat.comments.hint')}
      </button>
    </div>
  )
}

/** Under an answer: "N comments" (orange with "N new" while some are unread), the faces of who commented (their photos,
 * as everywhere else). Beside it, or alone while there are none, "댓글 달기": quiet grey text, always in sight on a
 * computer (a phone has it in the long-press sheet). */
/** `onOpen(write)`: 댓글 달기 (write: the box takes the caret) or the line of comments (read them) */
export function CommentLine({ summary, onOpen }: { summary: CommentSummary | undefined; onOpen: (write: boolean) => void }) {
  const t = useT()
  const faceOf = useFaceOf()
  const count = summary?.count ?? 0
  const fresh = !!summary && summary.unread > 0
  const add = (
    <button type="button" onClick={() => onOpen(true)} className={clsx('touch-hit flex shrink-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-xs text-faint hover:text-ink hover:underline max-md:hidden', !count && 'hover:bg-hover')} data-testid="comment-add">
      {!count && <MessageCircle size={13} aria-hidden className="shrink-0" />}
      <span>{t('chat.comments.add')}</span>
    </button>
  )
  if (!summary || !count) return <div className="mt-1 -ml-1 flex">{add}</div>
  return (
    <div className="mt-1 -ml-1 flex max-w-full min-w-0 items-center gap-1" data-testid="comment-row">
      <button type="button" onClick={() => onOpen(false)} className={clsx('touch-hit group/c flex min-w-0 items-center gap-1.5 rounded-md px-1 py-0.5 text-left text-xs hover:bg-hover', fresh ? 'font-medium text-accent-text' : 'text-faint hover:text-ink')} data-testid="comment-line" data-unread={fresh ? '' : undefined}>
        <MessageCircle size={13} aria-hidden className="shrink-0" />
        <span className="shrink-0 group-hover/c:underline">{t('chat.comments.count', { n: count })}</span>
        {fresh && <span className="shrink-0 rounded-full bg-accent px-1.5 text-micro leading-4 font-semibold text-accent-ink" data-testid="comment-new">{t('chat.comments.new', { n: summary.unread })}</span>}
        {summary.people.length > 0 && (
          <span className="flex shrink-0 -space-x-1" aria-hidden data-testid="comment-faces">
            {summary.people.map((u) => <Avatar key={u.id} user={faceOf(u)} size={16} />)}
          </span>
        )}
      </button>
      <span className="text-xs text-faint max-md:hidden" aria-hidden>·</span>
      {add}
    </div>
  )
}

/** A comment's one-line preview (lib/groupChat.ts commentPreview): its words with no leftover call to Trina, its
 * "@name"s as names, or "Sent a photo" for a photo sent alone */
export function CommentPreview({ p, mentioned, meId }: { p: Pick<ViewPeople, 'content' | 'attachments'> & Partial<Pick<ViewPeople, 'mentionsAll' | 'author'>>; mentioned: { id: string; name: string }[]; meId: string }) {
  const t = useT()
  // its "@전체" (mentionsAll) reads as a mention too, strong for everyone but its writer (as a room's message)
  const parts = commentPreview(p, [...mentioned, ...allMentionNames(p, MENTION_ALL_WORDS)], [aiName(t), t('rooms.aiName')], (f) => sentFilesText(t, f))
  return (
    <span data-testid="comment-preview">
      {parts.map((x, i) => (x.userId ? <span key={i} className={clsx(mentionClass(x.userId === ALL_MENTION_ID ? p.author?.id !== meId : x.userId === meId))} data-mention={x.userId === ALL_MENTION_ID ? 'all' : undefined}>{x.text}</span> : <span key={i}>{x.text}</span>))}
    </span>
  )
}

/** The comments on the chat itself, at its top: "Chat comments N · who: the newest" */
export function ChatCommentsCard({ items, onOpen, meId, mentionedOf }: { items: readonly ViewPeople[]; onOpen: () => void; meId: string; mentionedOf: (ids: readonly string[]) => { id: string; name: string }[] }) {
  const t = useT()
  const nameOf = useNameOf()
  const last = [...items].reverse().find((p) => !p.deleted)
  if (!items.length) return null
  return (
    <button type="button" onClick={onOpen} className="flex w-full min-w-0 items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2 text-left text-sm hover:bg-hover" data-testid="chat-comments-card">
      <MessageCircle size={14} aria-hidden className="shrink-0 text-muted" />
      <span className="shrink-0 font-medium text-ink">{t('chat.comments.chat', { n: items.length })}</span>
      {last && (
        <span className="min-w-0 truncate text-muted">
          {nameOf(last.author) ?? last.author?.name}: <CommentPreview p={last} mentioned={mentionedOf(last.mentions)} meId={meId} />
        </span>
      )}
    </button>
  )
}

/** One answer's comments (or the chat's: `answer` null) with their box. `writable`: I may comment now; `people`: who "@"
 * may mention (the people who see the chat). In a room's thread (rooms/ThreadPanel.tsx): `answerId` names the answer
 * (the room has no ViewMessage of it), `head` replaces the header, `top` (the answer card) goes above the comments and
 * `placeholder` is the room thread's own words for the box ("답글 남기기": it reads as a reply there). */
export function CommentsPanel({ chat, answer, answerId: answerIdIn, head, top, placeholder: placeholderIn, meId, people, everyone: everyoneChat, writable, mentionedOf, onClose, onBack, write = false }: {
  chat: Pick<Chat, 'id'>
  answer: ViewMessage | null
  answerId?: string
  head?: ReactNode
  top?: ReactNode
  placeholder?: string
  meId: string
  people: readonly UserRef[]
  /** "@전체" on the chat's own comments: how many it tells (GET …/mention-people `everyone`); under an answer the panel
   * asks for that answer's count itself (without the people it is hidden from) */
  everyone?: number
  writable: boolean
  mentionedOf: (ids: readonly string[]) => { id: string; name: string }[]
  onClose: () => void
  /** opened from "이 채팅의 댓글" in the same column: ← goes back to that list */
  onBack?: () => void
  /** opened by 댓글 달기: the box takes the caret (on a touch screen the keyboard comes up: lib/keyboardHold.ts) */
  write?: boolean
}) {
  const t = useT()
  const chatId = chat.id
  const box = useRef<ComposerHandle>(null)
  useEffect(() => {
    if (!write || !writable) return
    const f = requestAnimationFrame(() => box.current?.focus())
    return () => cancelAnimationFrame(f)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])
  const answerId = answerIdIn ?? answer?.id ?? null
  // "@전체" under an answer: the count for that answer (whom the comment would tell), read once per panel
  const [answerEveryone, setAnswerEveryone] = useState<number | undefined>(undefined)
  useEffect(() => {
    if (!writable || !answerId) return
    let live = true
    api.call(API.chatMentionPeople, { params: { id: chatId }, query: { answerId } }).then((r) => { if (live) setAnswerEveryone(r.everyone) }, () => {})
    return () => { live = false }
  }, [chatId, answerId, writable])
  const everyone = answerId ? answerEveryone : everyoneChat
  const placeholder = placeholderIn ?? t('chat.comments.placeholder')
  const all = usePeopleMessages((s) => s.byChat[chatId]?.items)
  const items = useMemo(() => commentsOf(all ?? [], answerId), [all, answerId])
  const runItems = useMemo(() => items.map((p) => ({ ...p, authorKind: 'user' as const })), [items])
  const list = useStickToBottom()
  const { scroller, content } = list
  const last = items.at(-1)
  useEffect(() => { list.follow() /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [last?.id, items.length])
  // every comment of the chat read (a panel shows an answer's whole list; the chat holds only the newest page at first)
  useEffect(() => {
    let live = true
    void (async () => {
      for (let k = 0; k < 20 && live; k++) {
        const v = usePeopleMessages.getState().byChat[chatId]
        if (!v?.nextCursor) break
        await usePeopleMessages.getState().loadOlder(chatId).catch(() => {})
        if (usePeopleMessages.getState().byChat[chatId]?.nextCursor === v.nextCursor) break
      }
    })()
    return () => { live = false }
  }, [chatId])
  // what I see is read: the line under the answer turns grey again (mine, and in this window at once)
  const lastRead = useRef<string | null>(null)
  useEffect(() => {
    const id = last?.id
    if (!id || id.startsWith('local:') || lastRead.current === id) return
    lastRead.current = id
    void api.call(API.readComments, { params: { id: chatId }, body: { answerId } }).catch(() => {})
    if (answerId) useChats.setState((st) => {
      const th = st.threads[chatId]
      return th ? { threads: { ...st.threads, [chatId]: { ...th, messages: th.messages.map((m) => (m.id === answerId && m.comments ? { ...m, comments: { ...m.comments, unread: 0 } } : m)) } } } : {}
    })
  }, [last?.id, chatId, answerId])
  // Esc closes it, as ✕ does (not while a menu or a dialog of its own is open); opened from "이 채팅의 댓글", Esc goes
  // back to that list, as ← does (one step at a time, never both)
  const onEsc = onBack ?? onClose
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"][aria-modal="true"]')) onEsc() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onEsc])
  // the answer's first words as one plain line (no Markdown marks: "**B안**으로" reads "B안으로")
  const firstLine = answer ? quotePlain(answer.content) : ''
  // (`uploads`: files still uploading, handed over by the box: the comment is posted once they are up; lib/sendUploads.ts)
  const group = { people, meId, comment: true, placeholder, everyone }
  const send = async (text: string, attachments: Attachment[], _p: unknown, plain?: string, uploads?: string[]) => {
    const words = (plain ?? text).trim() ? plain ?? text : ''
    if (!words && !attachments.length && !uploads?.length) return
    list.stick.current = true
    void usePeopleMessages.getState().send({ author: { id: meId, name: '' }, chatId, content: words, mentions: mentionIdsIn(words, people, meId), ...(mentionsAllIn(words, group) ? { mentionsAll: true } : {}), answerId, ...(attachments.length ? { attachments } : {}), ...(uploads?.length ? { uploads } : {}) })
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="comments-panel" data-answer-id={answerId ?? ''}>
      {head ?? <div className={clsx('flex shrink-0 items-start gap-2 border-b border-line py-2.5 pr-4', onBack ? 'pl-2' : 'pl-4')}>
        {onBack && (
          <IconButton tip label={t('chat.comments.backToAll')} onClick={onBack} className="touch-hit mt-0.5 shrink-0" data-testid="comments-panel-back">
            <ArrowLeft size={16} aria-hidden />
          </IconButton>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="text-title-sm font-semibold text-ink">{t('chat.comments.title')}</h2>
          <p className="flex min-w-0 items-center gap-1 text-xs text-faint" data-testid="comments-panel-where">
            {answer ? <><AiMark place="menu" /><span className="truncate">{firstLine || aiName(t)}</span></> : <span className="truncate">{t('chat.comments.onChat')}</span>}
          </p>
        </div>
        {/* its project room's thread is these same comments: the chip goes there (a member of the room only) */}
        {answer?.roomThread && (
          <button type="button" onClick={() => navigateTo(`/rooms/${answer.roomThread!.roomId}/t/${answer.roomThread!.rootId}`)} title={t('chat.comments.inRoom')} aria-label={`${t('chat.comments.inRoom')}: ${answer.roomThread.name}`}
            className="touch-hit mt-0.5 inline-flex max-w-40 shrink-0 items-center gap-0.5 rounded-full border border-line px-2 py-0.5 text-xs text-muted hover:bg-hover hover:text-ink" data-testid="comments-room-chip">
            <Hash size={12} aria-hidden className="shrink-0" /><span className="truncate">{answer.roomThread.name}</span>
          </button>
        )}
        <IconButton tip label={t('common.close')} onClick={onClose} className="touch-hit shrink-0" data-testid="comments-panel-close">
          <X size={16} aria-hidden />
        </IconButton>
      </div>}
      <div ref={scroller} onScroll={list.onScroll} className="scroll-thin min-h-0 flex-1 overflow-y-auto" data-testid="comments-scroller">
        <div ref={content} className="px-4 pt-1 pb-6">
          {top}
          {items.length === 0 && <p className="py-8 text-center text-sm text-muted" data-testid="comments-empty">{t('chat.comments.none')}</p>}
          <MessageRuns messages={runItems} dayOf={ONE_DAY} dayBefore="-" row={(p) => <PeopleMessageView p={p} chatId={chatId} mentioned={mentionedOf(p.mentions)} people={people} meId={meId} onJump={() => {}} />} />
        </div>
      </div>
      {writable && (
        // (a bottom bar: a toast such as "보냈어요" sits above the box, never over it)
        <div className={clsx('shrink-0 pb-[var(--box-bottom)]', composerInset)} data-bottom-bar data-testid="comments-foot">
          <Composer ref={box} draftId={`${chatId}:comments:${answerId ?? 'chat'}`} ensureChat={async () => chatId} running={false} onSend={send} sendWhileUploading onStop={async () => {}} engine={{ engine: undefined, model: undefined, effort: null }} placeholder={placeholder}
            group={group} />
        </div>
      )}
    </div>
  )
}

/** A comment's "@전체": the box offers it (ChatMentionMenu.tsx everyoneCount) and the text has "@<word>" where a mention
 * may start (the server's own check, roomMentionAllIn) */
export function mentionsAllIn(text: string, group: Parameters<typeof everyoneCount>[0]): boolean {
  return everyoneCount(group) > 0 && roomMentionAllIn(text)
}

/** The ids of the people an "@name" of the text names (people who see the chat, never me), the longest name first */
export function mentionIdsIn(text: string, people: readonly UserRef[], meId: string): string[] {
  if (!text.includes('@')) return []
  const names = people.filter((p) => p.name && p.id !== meId).slice().sort((a, b) => b.name.length - a.name.length)
  const out: string[] = []
  for (let i = 0; i < text.length; i++) {
    if (text[i] !== '@' || (i > 0 && !/\s/.test(text[i - 1]!))) continue
    const hit = names.find((p) => text.startsWith(p.name, i + 1))
    if (hit && !out.includes(hit.id)) out.push(hit.id)
  }
  return out
}

/** the answers withheld from me: their comments never show ("이 채팅의 댓글", the work card's 댓글) */
export const withheldAnswers = (answers: readonly Pick<ViewMessage, 'id' | 'withheld'>[]): Set<string> => new Set(answers.filter((m) => m.withheld).map((m) => m.id))

/** "이 채팅의 댓글": every comment I see grouped by answer (the chat's own as one group), the newest group first, each
 * with its two newest comments and "N개 더 보기" for the rest (the mockup); a click goes to that answer and opens its
 * comments. Owner 12-12 ("여전히 세로로 엄청 길고 폭이 좁네", a modal of bordered cards): on a computer (`panel`) it is the
 * chat's right column, where an answer's comments open, the whole height, as Google Docs' comment sidebar; `onBack`
 * (its ←) goes back to the work card. A phone: the bottom sheet. Either way a thread is a compact block between
 * dividers, never a bordered card: the answer's first line dim, then one line per comment with the face. */
export function AllComments({ chatId, answers, onPick, onClose, onBack, panel = false, meId, mentionedOf }: { chatId: string; answers: readonly ViewMessage[]; onPick: (answerId: string | null) => void; onClose: () => void; onBack?: () => void; panel?: boolean; meId: string; mentionedOf: (ids: readonly string[]) => { id: string; name: string }[] }) {
  const t = useT()
  const nameOf = useNameOf()
  const faceOf = useFaceOf()
  const all = usePeopleMessages((s) => s.byChat[chatId]?.items)
  const groups = useMemo(() => {
    const by = new Map<string | null, ViewPeople[]>()
    for (const p of visibleComments(all ?? [], withheldAnswers(answers))) {
      const k = p.answerId ?? null
      ;(by.get(k) ?? by.set(k, []).get(k)!).push(p)
    }
    return [...by.entries()].sort((a, b) => b[1].at(-1)!.createdAt.localeCompare(a[1].at(-1)!.createdAt))
  }, [all, answers])
  // Esc closes the column, as ← does (not while a menu or a dialog of its own is open); the sheet has its own
  useEffect(() => {
    if (!panel) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape' && !e.defaultPrevented && !document.querySelector('[role="dialog"][aria-modal="true"]')) onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [panel, onClose])
  const list = (
    <div data-testid="all-comments" className={clsx(!panel && '-mx-5 -my-5 max-sm:-mx-4')}>
      {groups.length === 0 ? <p className="px-4 py-8 text-center text-sm text-muted" data-testid="all-comments-empty">{t('chat.comments.allEmpty')}</p> : (
        <ul className="divide-y divide-line" data-testid="all-comments-list">
          {groups.map(([answerId, ps]) => {
            const a = answerId ? answers.find((m) => m.id === answerId) : null
            // an answer this window has not read (an older page) or may not see: "트리나의 답", never the chat's own label
            const head = a && !a.withheld ? quotePlain(a.content) : answerId ? t('chat.comments.onAnswer', { ai: aiName(t) }) : t('chat.comments.onChat')
            return (
              <li key={answerId ?? 'chat'}>
                <button type="button" onClick={() => onPick(answerId)} className="block w-full px-4 py-2.5 text-left hover:bg-hover max-sm:py-3" data-testid="all-comments-group" data-answer-id={answerId ?? ''}>
                  <span className="flex min-w-0 items-center gap-1 text-xs text-faint">{answerId && <AiMark place="menu" />}<span className="truncate">{head}</span><span className="ml-auto shrink-0 pl-2 tabular-nums">{t('chat.comments.count', { n: ps.length })}</span></span>
                  {[...ps].slice(-2).map((p) => (
                    <span key={p.id} className="mt-1.5 flex min-w-0 items-center gap-2 text-sm text-ink">
                      {p.author ? <Avatar user={faceOf(p.author)} size={20} /> : <span className="size-5 shrink-0" aria-hidden />}
                      <span className="min-w-0 truncate"><span className={SENDER_NAME}>{nameOf(p.author) ?? p.author?.name}</span> <span className="text-muted"><CommentPreview p={p} mentioned={mentionedOf(p.mentions)} meId={meId} /></span></span>
                    </span>
                  ))}
                  {/* the rest behind the click: it opens that answer's comments (the whole button does) */}
                  {ps.length > 2 && <span className="mt-1 block pl-7 text-xs font-medium text-accent-text" data-testid="all-comments-more">{t('chat.comments.more', { n: ps.length - 2 })}</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
  if (!panel) return <Modal open onClose={onClose} size="list" title={t('chat.comments.all')}>{list}</Modal>
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="all-comments-panel">
      {/* ← back to the work card where the chat has one (none: × alone); × closes, as in a thread's head */}
      <div className={clsx('flex shrink-0 items-center gap-1 border-b border-line py-2 pr-3', onBack ? 'pl-2' : 'pl-4')}>
        {onBack && (
          <IconButton tip label={t('chat.comments.backToCard')} onClick={onBack} className="touch-hit shrink-0" data-testid="all-comments-back">
            <ArrowLeft size={16} aria-hidden />
          </IconButton>
        )}
        <h2 className="min-w-0 flex-1 truncate text-title-sm font-semibold text-ink">{t('chat.comments.all')}</h2>
        <IconButton tip label={t('common.close')} onClick={onClose} className="touch-hit shrink-0" data-testid="all-comments-close">
          <X size={16} aria-hidden />
        </IconButton>
      </div>
      <div className="scroll-thin min-h-0 flex-1 overflow-y-auto">{list}</div>
    </div>
  )
}

export { NO_PEOPLE }
