// A thread (docs/DECISIONS.md "스레드와 반응"), at /rooms/:roomId/t/:messageId: on computers a plain column beside the
// room (a hairline on its left, a divider there to resize it: components/PanelDivider.tsx; the room keeps 420 px), on
// phones the whole screen (the room's header gives way to the thread's, with a back arrow; the bottom tabs stay away
// as in the room). The column is components/rooms/RoomSideColumn.tsx: drawn here (`frame`), or by the room page or the
// file viewer (components/rooms/ViewerColumn.tsx) around this (frame={false}). The root on top with its reactions, a
// hairline with how many replies, the replies (the room's list: runs, reactions, my AI questions asked here), and the
// reply box with "대화방에도 보내기" (a file dropped anywhere on the thread goes into it: components/FileDropZone.tsx). What
// I see is marked read in the thread (POST …/thread/read) while the window has
// the focus and the end of the thread is in sight. A thread I cannot see (nothing of it after my join, it is gone) says so.
// `alone`: a message that cannot have a thread (an AI answer only its asker sees), shown by itself from what this window
// has, with no reply count and no box. `closeX`: the ✕ at every width, never the phone's ‹ (the file viewer's sheet on a
// phone, which closes back to the file). `covered`: under the side chat (pages/Room.tsx, where one panel fits): nothing
// in it is marked read.
// An answer card whose thread is its answer's comments (RoomMessage.answerComments: a shared project chat's answer in its
// project's room, option D step 2, docs/decisions/20261211-answer-comments-room-thread.md): the room has no replies of
// its own there. A viewer the server lets read them (sharedFrom.comments) gets the chat's own comment panel
// (chat/Comments.tsx CommentsPanel) under this head with the card on top: the same rows, read and written through the
// chat's API, live by its events. Anyone else: the card and one line that the talk is in the chat, no box.
import { Loader2 } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { RoomMessage, UserRef } from '@mycel/shared/api'
import { api, API, ApiError, errorText, isApiError } from '../../lib/api'
import { usePeopleMessages } from '../../store/peopleMessages'
import { CommentsPanel } from '../chat/Comments'
import { lookingAt, onWindowFocus } from '../../lib/attention'
import { newestSeq, TARGET_PAGES } from '../../lib/rooms'
import { holdPlace, ROOM_ROW, useStickToBottom } from '../../lib/stickToBottom'
import { useLocale, useT } from '../../i18n'
import { findMessage, placeKey, useRooms, type PendingSend } from '../../store/rooms'
import { ErrorNote, Skeleton } from '../ui'
import { ThreadCountLine, ThreadHead } from './ThreadParts'
import { RoomComposer } from './RoomComposer'
import { RoomMessages } from './RoomMessages'
import { RoomSideColumn } from './RoomSideColumn'
import type { SideSeed } from './SideChatPanel'
import { ImageGroup } from '../ImageViewer'
import { FileDropZone } from '../FileDropZone'
import { AiMark } from './AiFace'

const NO_PENDING: PendingSend[] = []
const NO_REPLIES: RoomMessage[] = []
/** a message shown alone that this window no longer has: as a thread that cannot be seen */
const ALONE_GONE = new ApiError(404, { code: 'not_found', message: '' })

/** `highlight`: a message a link points at (an Inbox row), the root or a reply, scrolled to and marked once. `frame`
 * false: the column around it is the caller's (RoomSideColumn). `alone`: `rootId` is a message without a thread, shown
 * by itself. */
export function ThreadPanel({ roomId, rootId, roomTitle, members, meId, onClose, onAskTrina, onAskFile, focusBox = false, highlight = null, frame = true, alone = false, closeX = false, covered = false }: { roomId: string; rootId: string; roomTitle: string; members: UserRef[]; meId: string | null; onClose: () => void; onAskTrina?: (m: RoomMessage, ask?: string) => void; onAskFile?: (seed: SideSeed) => void; focusBox?: boolean; highlight?: string | null; frame?: boolean; alone?: boolean; closeX?: boolean; covered?: boolean }) {
  const t = useT()
  const locale = useLocale()
  // a DM whose other person left the team: the thread reads, nobody writes in it (pages/Room.tsx says so under the room)
  const gone = useRooms((s) => !!s.rooms.find((r) => r.id === roomId)?.gone)
  const goneName = useRooms((s) => s.rooms.find((r) => r.id === roomId)?.peers[0]?.name ?? null)
  const key = placeKey(roomId, rootId)
  const threaded = useRooms((s) => (alone ? null : s.threadViews[key] ?? null))
  // alone: the message as this window has it (the timeline), never asked for as a thread (the server has none for it)
  const single = useRooms((s) => (alone ? findMessage(s, roomId, rootId) ?? null : null))
  const view = alone ? { root: single, replies: NO_REPLIES, loading: false, error: single ? null : ALONE_GONE, nextCursor: null } : threaded
  const allPending = useRooms((s) => s.pending[roomId]) ?? NO_PENDING
  const pending = useMemo(() => allPending.filter((p) => p.threadRootId === rootId), [allPending, rootId])
  const replies = view?.replies ?? NO_REPLIES
  const root = view?.root ?? null
  // new replies, pictures loading and a phone's keyboard: at the bottom it stays there (lib/stickToBottom.ts)
  const list = useStickToBottom()
  const { scroller, content, stick } = list
  const last = replies.at(-1)

  useEffect(() => {
    stick.current = true
    if (alone) return
    useRooms.getState().openThread(roomId, rootId)
    return () => useRooms.getState().closeThread(roomId, rootId)
  }, [roomId, rootId, alone])
  useLayoutEffect(() => {
    list.follow()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [last?.id, replies.length, pending.length, root?.id])

  const tryRead = useCallback(() => {
    const el = scroller.current
    const tv = alone ? undefined : useRooms.getState().threadViews[placeKey(roomId, rootId)]
    if (!el || !tv || tv.loading || !tv.root || covered) return
    // on screen and looked at (the phone app: on screen; lib/attention.ts)
    if (!lookingAt()) return
    if (el.scrollHeight - el.scrollTop - el.clientHeight > 80) return
    // my position in a thread I follow (the server leaves it alone when I do not follow it)
    const seq = newestSeq(tv.replies)
    if (seq > 0) void useRooms.getState().markThreadRead(roomId, rootId, seq)
  }, [roomId, rootId, alone, covered])
  useEffect(() => {
    tryRead()
  }, [tryRead, last?.seq, root?.thread?.newReplies, view?.loading])
  useEffect(() => {
    window.addEventListener('focus', tryRead)
    document.addEventListener('visibilitychange', tryRead)
    // the desktop app's window came to the front (its page may get no focus event of its own)
    const offWindow = onWindowFocus(tryRead)
    return () => {
      window.removeEventListener('focus', tryRead)
      document.removeEventListener('visibilitychange', tryRead)
      offWindow()
    }
  }, [tryRead])

  const onScroll = () => {
    const el = scroller.current
    if (!el) return
    list.onScroll()
    const tv = useRooms.getState().threadViews[key]
    if (el.scrollTop < 200 && tv?.nextCursor && !tv.loading) {
      // the reply in sight stays where it is (lib/stickToBottom.ts holdPlace)
      const keep = holdPlace(el, ROOM_ROW, list.reanchor)
      void useRooms
        .getState()
        .loadOlderReplies(roomId, rootId)
        .finally(() => requestAnimationFrame(keep))
    }
    tryRead()
  }

  // the reply a link points at but older than the newest page: older pages until it is there, at most TARGET_PAGES
  const tries = useRef(0)
  useEffect(() => {
    if (!highlight || !view || view.loading || view.error || !view.root || !view.nextCursor || tries.current >= TARGET_PAGES) return
    if (view.root.id === highlight || view.replies.some((m) => m.id === highlight)) return
    tries.current++
    void useRooms.getState().loadOlderReplies(roomId, rootId)
  }, [highlight, view, roomId, rootId])

  const notFound = !!view?.error && (isApiError(view.error, 'not_found') || isApiError(view.error, 'forbidden'))
  const count = root?.thread?.replyCount ?? replies.filter((m) => !m.deletedAt).length

  // the card's thread is its answer's comments: the chat's panel, for a viewer who may read them
  const comments = root && !alone && !root.deletedAt && root.answerComments && root.sharedFrom?.comments ? root.sharedFrom : null
  if (comments && !notFound) {
    const panel = (
      <FileDropZone className="flex min-h-0 flex-1 flex-col" data-testid="thread-drop">
        <AnswerCommentsThread roomId={roomId} root={root!} chatId={comments.chatId} answerId={comments.messageId} writable={comments.comments === 'write'} members={members} meId={meId} onClose={onClose} onAskTrina={onAskTrina} onAskFile={onAskFile} highlight={highlight}
          head={<ThreadHead where={roomTitle} onClose={onClose} closeX={closeX} testIds="thread" whereTestId="thread-room" comments />} />
      </FileDropZone>
    )
    return frame ? <RoomSideColumn label={t('chat.comments.title')} testId="room-thread" divider="thread">{panel}</RoomSideColumn> : panel
  }

  const body = (
    // a file dropped anywhere on the thread goes into its reply box (none: the overlay says nothing can be attached)
    <FileDropZone className="flex min-h-0 flex-1 flex-col" data-testid="thread-drop">
      <ThreadHead where={roomTitle} onClose={onClose} closeX={closeX} testIds="thread" whereTestId="thread-room" comments={!!root?.answerComments} />
      <div ref={scroller} onScroll={onScroll} className="scroll-thin min-h-0 flex-1 overflow-y-auto" data-testid="thread-scroller">
        <div ref={content} className="px-4 pt-3 pb-6">
          {notFound ? (
            <div className="py-12 text-center" data-testid="thread-not-found">
              <p className="text-sm text-muted">{t('rooms.threadNotFound')}</p>
            </div>
          ) : (
            // the thread's pictures, root and replies: ← → in the image viewer walks through these
            <ImageGroup>
              {!root && view?.loading && <Skeleton lines={3} className="pt-2" />}
              {!!view?.error && !notFound && <ErrorNote onRetry={() => void useRooms.getState().loadThread(roomId, rootId)}>{errorText(view.error, locale, t('error.network'))}</ErrorNote>}
              {root && <RoomMessages roomId={roomId} messages={[root]} pending={NO_PENDING} meId={meId} members={members} variant="root" onAskTrina={onAskTrina} onAskFile={onAskFile} highlight={highlight} />}
              {/* an app's thread (docs/DECISIONS.md "Apps posting in rooms"): one chip asks the side chat to sum it up */}
              {root?.app && !root.deletedAt && !alone && onAskTrina && (
                <button type="button" onClick={() => onAskTrina(root, t('roomApps.askThread'))} className="mt-1 inline-flex items-center gap-1.5 rounded-full border border-line px-3 py-1 text-xs text-ink hover:bg-hover max-md:min-h-11" data-testid="thread-app-summarise">
                  <AiMark place="menu" />
                  {t('roomApps.chipThread')}
                </button>
              )}
              {/* (an answer card whose comments I may not read: no count, the line below says where they are) */}
              {root && !alone && !root.answerComments && (
                <ThreadCountLine count={count} testId="thread-count" />
              )}
              {view?.loading && root && !replies.length && <Loader2 size={16} className="mx-auto my-2 animate-spin text-faint" aria-label={t('common.loading')} />}
              <RoomMessages roomId={roomId} messages={replies} pending={pending} meId={meId} members={members} variant="reply" onAskTrina={onAskTrina} onAskFile={onAskFile} dayBefore={root?.createdAt ?? null} highlight={highlight} />
            </ImageGroup>
          )}
        </div>
      </div>
      {/* an answer card whose comments I may not read (I do not see its chat, or the answer is hidden from me): no box */}
      {!notFound && root && !root.deletedAt && !alone && root.answerComments && (
        <p role="status" className="shrink-0 border-t border-line px-4 py-3 text-center text-sm text-muted" data-testid="thread-comments-elsewhere">{t('rooms.answerCommentsElsewhere')}</p>
      )}
      {!notFound && root && !root.deletedAt && !alone && !gone && !root.answerComments && (
        <RoomComposer roomId={roomId} threadRootId={rootId} members={members} meId={meId} autoFocus={focusBox} onSent={() => { stick.current = true }} />
      )}
      {/* where the message box would be, the reason there is none (the room's own foot says the same, pages/Room.tsx); on
          a phone the thread covers the room, so without it nothing says why */}
      {!notFound && root && !alone && gone && (
        <p role="status" className="shrink-0 border-t border-line px-4 py-3 text-center text-sm text-muted" data-testid="thread-peer-gone">{t('rooms.peerGone', { name: goneName ?? t('rooms.goneUser') })}</p>
      )}
    </FileDropZone>
  )
  if (!frame) return body
  return (
    <RoomSideColumn label={t('rooms.thread')} testId="room-thread" divider="thread">
      {body}
    </RoomSideColumn>
  )
}

/** The comments of the answer a card came from, as the room's thread (see the top): the chat's people messages loaded
 * here (their events keep them live while loaded), the people "@" may mention in that chat, the card on top. */
function AnswerCommentsThread({ roomId, root, chatId, answerId, writable, members, meId, onClose, onAskTrina, onAskFile, highlight, head }: { roomId: string; root: RoomMessage; chatId: string; answerId: string; writable: boolean; members: UserRef[]; meId: string | null; onClose: () => void; onAskTrina?: (m: RoomMessage, ask?: string) => void; onAskFile?: (seed: SideSeed) => void; highlight: string | null; head: React.ReactNode }) {
  const [people, setPeople] = useState<UserRef[]>([])
  const [everyone, setEveryone] = useState(false)
  useEffect(() => {
    if (!usePeopleMessages.getState().byChat[chatId]?.loaded) void usePeopleMessages.getState().load(chatId)
    let live = true
    api.call(API.chatMentionPeople, { params: { id: chatId } }).then((r) => { if (live) { setPeople(r.people); setEveryone(!!r.everyone) } }, () => {})
    return () => { live = false }
  }, [chatId])
  const mentionedOf = (ids: readonly string[]) => ids.map((id) => ({ id, name: people.find((p) => p.id === id)?.name ?? members.find((p) => p.id === id)?.name ?? '' })).filter((x) => x.name)
  return (
    <CommentsPanel chat={{ id: chatId }} answer={null} answerId={answerId} meId={meId ?? ''} people={people} everyone={everyone} writable={writable && !!meId} mentionedOf={mentionedOf} onClose={onClose} head={head}
      top={<div className="pt-2 pb-1" data-testid="thread-answer-card"><RoomMessages roomId={roomId} messages={[root]} pending={NO_PENDING} meId={meId} members={members} variant="root" onAskTrina={onAskTrina} onAskFile={onAskFile} highlight={highlight} /></div>} />
  )
}
