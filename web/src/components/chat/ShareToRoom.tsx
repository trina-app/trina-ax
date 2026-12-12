// "대화방에 보내기" (shared/src/api/chats.ts shareAnswerToRoom; like Slack's "forward" and Slack AI's "share to channel"): a
// finished answer of my own AI chat goes to a room I am in as my message: my one-line note, then the answer (its Markdown
// kept) as a quote headed "<AI> 답변" (components/rooms/RoomMessages.tsx). The dialog (a bottom sheet on phones) lists my
// rooms as the "#" list does (components/chat/RoomRefMenu.tsx: the same filter and rows) under a search field; the note
// and 보내기 stay at its foot while the list scrolls. Arrow keys in the search move the pick, Enter there takes it and
// goes on to the note, Enter in the note sends. An answer too long for one room message is said to be cut before it is
// sent (the server cuts it). 보내기 sends at once: the press is my yes (the owner, 2026-12-10: "내가 승인을 하니깐 전달을
// 하는거지"; docs/decisions/20261210-answer-share-just-sends.md), with no second step. Sent: the dialog closes and a toast
// says where (and how many files went), with Undo. Never in a confidential chat (the server refuses it;
// components/chat/Messages.tsx hides the button).
import clsx from 'clsx'
import { Check, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ANSWER_NOTE_MAX, answerNote, answerShareCut, uuidv7, type AnswerSharePlace, type Room } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'
import { errorText } from '../../lib/api'
import { matchRooms } from '../../lib/roomRefs'
import { isProjectRoom, roomsOffered } from '../../lib/rooms'
import { useRoomsHidden } from '../../lib/teamChat'
import { aiName } from '../../lib/tabs'
import { useRooms } from '../../store/rooms'
import { useChats } from '../../store/chats'
import type { FolderWords } from '../../lib/folderLabels'
import { toast } from '../../store/ui'
import { navigateTo } from '../../lib/nav'
import { useRoomTitle } from '../rooms/RoomIcon'
import { Button, inputCls, Modal, Spinner, useMediaQuery } from '../ui'
import { ROOM_OPTION_CLS, RoomOptionLabel } from './RoomRefMenu'

/** The comment panel's "# room" chip of an answer in its chat's open thread (Message.roomThread): set at once after a send
 * to the chat's project room (where its comments become that room's thread), gone after Undo */
function setRoomThread(chatId: string, messageId: string, v: { roomId: string; rootId: string; name: string } | undefined) {
  useChats.setState((st) => {
    const th = st.threads[chatId]
    return th ? { threads: { ...st.threads, [chatId]: { ...th, messages: th.messages.map((x) => (x.id === messageId ? { ...x, roomThread: v } : x)) } } } : {}
  })
}

/** `roomId`: the room picked at the start (a room's side chat shares to its room); the person may still pick another */
export default function ShareToRoom({ chatId, messageId, answer, onClose, roomId }: { chatId: string; messageId: string; answer: string; onClose: () => void; roomId?: string }) {
  const t = useT()
  const locale = useLocale()
  const id = useId()
  const title = useRoomTitle()
  const rooms = useRooms((s) => s.rooms)
  const loaded = useRooms((s) => s.loaded)
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(roomId ?? null)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const listRef = useRef<HTMLUListElement>(null)
  const noteRef = useRef<HTMLInputElement>(null)
  /** one id per room and note: sending the same again (a lost answer) gets the first message back */
  const sendId = useRef<{ key: string; id: string } | null>(null)
  // a phone: the keyboard does not come up over the list before anything is touched
  const touch = useMediaQuery('(pointer: coarse)')

  // a project's chat: its project's own room is picked at the start, where the answer's thread belongs
  // (docs/decisions/20261210-answer-to-room-thread.md); the person may still pick another
  const projectId = useChats((s) => s.chats.find((c) => c.id === chatId)?.projectId ?? null)
  const projectRoom = projectId ? rooms.find((r) => r.project?.id === projectId && isProjectRoom(r))?.id ?? null : null
  useEffect(() => { if (!roomId && projectRoom) setPicked((p) => p ?? projectRoom) }, [roomId, projectRoom])
  // the rooms are the 대화 list's (store/rooms.ts); read here when they never loaded
  useEffect(() => { if (!loaded) void useRooms.getState().loadRooms() }, [loaded])
  // the team hides its general rooms and DMs (lib/teamChat.ts): a project's own rooms only
  const roomsHidden = useRoomsHidden()
  const hits = useMemo(() => matchRooms(roomsOffered(rooms, roomsHidden), query, title, 50), [rooms, query, title, roomsHidden])
  // a room the search no longer shows is not picked (nothing is sent to a room out of sight)
  const room = hits.find((r) => r.id === picked) ?? null
  const label = (r: Room) => (r.kind === 'dm' ? t('composer.roomDm', { name: title(r) }) : title(r))
  const cut = answerShareCut(note, answer)
  const optionId = (r: Room) => `${id}-room-${r.id}`

  // the picked room stays in sight as the arrow keys move it (the dialog's body is what scrolls)
  useEffect(() => {
    if (room) listRef.current?.querySelector<HTMLElement>(`[data-room-id="${room.id}"]`)?.scrollIntoView({ block: 'nearest' })
  }, [room])

  const move = (step: 1 | -1) => {
    if (!hits.length) return
    const i = room ? hits.indexOf(room) : -1
    const next = i < 0 ? (step > 0 ? 0 : hits.length - 1) : (i + step + hits.length) % hits.length
    setPicked(hits[next]!.id)
  }

  const send = async (to: Room) => {
    if (busy) return
    const n = answerNote(note)
    const key = `${to.id}\n${n}`
    if (sendId.current?.key !== key) sendId.current = { key, id: uuidv7() }
    setBusy(true)
    try {
      const r = await useRooms.getState().shareAnswer(chatId, messageId, { roomId: to.id, ...(n ? { note: n } : {}), clientMessageId: sendId.current.id })
      // an older server still asks first: nothing went; say so (the press can be made again after its update)
      if (r.status !== 'sent') { setBusy(false); toast({ level: 'warn', text: t('shareRoom.olderServer') }); return }
      onClose()
      const files = r.message.files.length
      const sentId = r.message.id
      const text = files ? t('shareRoom.sentFiles', { room: label(to), n: files }) : t('shareRoom.sent', { room: label(to) })
      // it starts a thread there, and Open goes to the thread (a room's side chat may have sent it into a thread already:
      // the room). Its project's room: the answer's comments are that thread, the comment panel gets its chip at once
      const root = r.message.threadRootId ? null : r.message.id
      if (root && r.message.answerComments) setRoomThread(chatId, messageId, { roomId: to.id, rootId: root, name: to.name ?? label(to) })
      toast({ level: 'success', text, ms: 10_000, action2: { label: t('shareRoom.open'), run: () => navigateTo(root ? `/rooms/${to.id}/t/${root}` : `/rooms/${to.id}`) }, action: { label: t('common.undo'), run: () => void useRooms.getState().remove(to.id, sentId).then(() => { setRoomThread(chatId, messageId, undefined); toast({ level: 'info', text: t('postedCard.undone') }) }, (e) => toast({ level: 'error', text: errorText(e, locale, t('postedCard.undoFailed')) })) } })
      // the video's MP4 was not ready: it went as its page (review of #363)
      if (r.videoAsPage) toast({ level: 'info', text: t('shareRoom.videoAsPage') })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
      setBusy(false)
    }
  }

  return (
    <Modal
      key="pick"
      open
      onClose={onClose}
      // a list dialog (wide and short on a computer, the rooms in two columns; owner 12-12: no tall narrow column). The
      // grid fills row by row (left, then right), the order ↑/↓ step through: one room at a time, as in one column
      size="list"
      title={t('chat.shareToRoom')}
      footer={
        <>
          <label className="w-full">
            <span className="sr-only">{t('shareRoom.note')}</span>
            <input
              ref={noteRef}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return
                e.preventDefault()
                if (room) void send(room)
              }}
              maxLength={ANSWER_NOTE_MAX}
              placeholder={t('shareRoom.note')}
              className={inputCls}
              data-testid="share-room-note"
            />
          </label>
          {cut && (
            <p role="note" className="w-full text-xs leading-5 break-keep text-muted" data-testid="share-room-cut">
              {t('shareRoom.cut', { history: t('sidebar.aiChats', { name: aiName(t) }) })}
            </p>
          )}
          <Button variant="primary" busy={busy} disabled={!room} onClick={() => room && void send(room)} data-testid="share-room-send">
            {t('shareRoom.send')}
          </Button>
        </>
      }
    >
      <div className="-mx-5 -mt-5 border-b border-line px-5 py-3 max-sm:-mx-4 max-sm:px-4">
        <label className="relative block">
          <span className="sr-only">{t('shareRoom.search')}</span>
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing || e.keyCode === 229) return
              if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
                e.preventDefault()
                move(e.key === 'ArrowDown' ? 1 : -1)
              } else if (e.key === 'Enter') {
                e.preventDefault()
                const to = room ?? hits[0]
                if (!to) return
                setPicked(to.id)
                noteRef.current?.focus()
              }
            }}
            role="combobox"
            aria-expanded={hits.length > 0}
            aria-controls={`${id}-list`}
            aria-activedescendant={room ? optionId(room) : undefined}
            aria-autocomplete="list"
            placeholder={t('shareRoom.search')}
            className={`${inputCls} pl-9`}
            data-autofocus={touch ? undefined : ''}
            data-testid="share-room-search"
          />
        </label>
      </div>
      {!loaded ? (
        <Spinner className="pt-4" label={t('common.loading')} />
      ) : !rooms.length ? (
        <p className="pt-4 text-sm text-muted">{t('rooms.listEmpty')}</p>
      ) : !hits.length ? (
        <p className="pt-4 text-sm text-muted" data-testid="share-room-none">{t('shareRoom.noMatch')}</p>
      ) : (
        <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label={t('composer.roomMenu')} className="pt-3 sm:grid sm:grid-cols-2 sm:gap-x-2" data-testid="share-room-list">
          {hits.map((r) => {
            const on = r.id === room?.id
            return (
              <li
                key={r.id}
                id={optionId(r)}
                role="option"
                aria-selected={on}
                // the focus stays in the search field (the keyboard goes on from there)
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => setPicked(r.id)}
                className={clsx(ROOM_OPTION_CLS, 'cursor-pointer', on ? 'bg-accent-soft' : 'hover:bg-hover')}
                data-testid="share-room-option"
                data-room-id={r.id}
              >
                <RoomOptionLabel room={r} end={<Check size={16} strokeWidth={2.5} aria-hidden className={clsx('shrink-0 text-accent-text', !on && 'invisible')} />} />
              </li>
            )
          })}
        </ul>
      )}
    </Modal>
  )
}

/** A place the answer used that some people of the room cannot see, as the app names it (also the share of a whole
 * chat: components/chat/ShareChat.tsx). */
export function placeName(t: ReturnType<typeof useT>, place: AnswerSharePlace, words?: FolderWords): string {
  switch (place.kind) {
    case 'folder': {
      // in the Files screen's words when given ("부서 › 영업"), with how many files read there count ("…의 파일 2개")
      const at = place.path ? (words ? words.path(place.path.replace(/\/+$/, ''), ' › ') : `${place.path.replace(/\/+$/, '')}/`) : t('rooms.aiRootFolder')
      return place.files ? t('shareRoom.placeFiles', { place: at, n: place.files }) : at
    }
    case 'mine':
      return place.files ? t('shareRoom.placeMineCount', { n: place.files }) : t('shareRoom.placeMineFiles')
    case 'service':
      return place.name
    case 'room':
      return t('shareRoom.placeRoom', { name: place.name || t('rooms.all') })
    case 'conversation':
      return t('shareRoom.placeConversation')
  }
}
