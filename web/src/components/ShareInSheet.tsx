// The phone app's share sheet target (share-in-v1, store/shareIn.ts; docs/decisions/20261130-share-into-trina.md), and
// the Mac app's share menu (docs/decisions/20261130-mac-share-extension.md): a photo, a file, a link or a text shared to
// the app from another app opens this sheet over whatever page is on screen.
// The common pattern of team chat apps, in our words and parts (the "Share to conversation" dialog's list:
// chat/ShareToRoom.tsx): what came on top (pictures as small squares, other files by name, the text), then "Ask <AI>"
// (a new chat only the person sees, with the files and the text in its box; nothing is sent by itself), then my
// conversations, recent first, under a search (not while the team hides its chat rooms, lib/teamChat.ts: then "Ask"
// alone). Until one is picked the sheet has no message field and no Send (QA
// TC-9546: a greyed Send with nothing to send it to); the shared text shows with what came. Picking one opens the
// message field with the shared text in it and Send; Send uploads the
// files as that conversation's files (ROOM_FILES_MAX a message: more go as further messages) and sends, then a toast says
// where with Open. A conversation that takes no files (a project's room for someone who may only read it) is shown but
// cannot be picked while files are shared. ✕ (and Back) puts the share away: the app deletes its copies. With the app's
// team screen (change-team-v1, or the Mac app's team list) one quiet line names the team and offers another: the share
// waits for the team chosen.
import clsx from 'clsx'
import { Check, FileText, Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { ROOM_FILES_MAX, ROOM_MESSAGE_MAX, type Room, type RoomFile } from '@mycel/shared/api'
import { useLocale, useT } from '../i18n'
import { api, errorText } from '../lib/api'
import { desktop, desktopTakesShares } from '../lib/desktop'
import { appChangesTeam, changeTeamInApp } from '../lib/mobile'
import { navigateTo } from '../lib/nav'
import { newChatPath } from '../lib/newChat'
import { matchRooms } from '../lib/roomRefs'
import { aiName } from '../lib/tabs'
import { handFilesToComposer } from '../lib/teamAttach'
import { uploadFile } from '../lib/upload'
import { useRooms } from '../store/rooms'
import { roomTarget } from '../store/roomUploads'
import { useMe } from '../store/session'
import { finishShareIn, useShareIn, watchShareIn } from '../store/shareIn'
import { toast } from '../store/ui'
import { ROOM_OPTION_CLS, RoomOptionLabel } from './chat/RoomRefMenu'
import { useGuestNoAi } from './GuestView'
import { useRoomTitle } from './rooms/RoomIcon'
import { useRoomsHidden } from '../lib/teamChat'
import { TrinaStar } from './TrinaStar'
import { Button, inputCls, Modal, Spinner, useMediaQuery } from './ui'

/** Whether I may send files from this device to the room (a project's room needs write on its Chat attachments
 * folder: rooms/RoomComposer.tsx `attach`). */
export const roomTakesFiles = (r: Pick<Room, 'project' | 'projectRoom'>): boolean =>
  (r.project?.room ? (r.project.attach ?? (r.project.canSave ? 'ok' : 'read_only')) : r.projectRoom ? 'read_only' : 'ok') === 'ok'

/** The files of one share in the messages they go in: at most ROOM_FILES_MAX each, the note with the first. */
export function shareBatches<T>(files: readonly T[], max = ROOM_FILES_MAX): T[][] {
  const out: T[][] = []
  for (let i = 0; i < files.length; i += max) out.push(files.slice(i, i + max))
  return out.length ? out : [[]]
}

/** Mounted with the signed-in app (App.tsx), beside every page: watches for shares while someone is signed in (never
 * on the sign-in page) and shows the sheet over the page on screen. Settings (a dialog of its own) closes first: the
 * person just chose to share something, and two dialogs would leave one of them out of reach. */
export default function ShareInSheet({ settingsOpen = false, closeSettings }: { settingsOpen?: boolean; closeSettings?: () => void }) {
  useEffect(() => watchShareIn(), [])
  const share = useShareIn((s) => s.share)
  const waits = !!share && settingsOpen
  useEffect(() => { if (waits) closeSettings?.() }, [waits, closeSettings])
  // a new share is a new sheet (its own pick, message and search)
  return share && !settingsOpen ? <Sheet key={share.shareId} /> : null
}

function Sheet() {
  const t = useT()
  const locale = useLocale()
  const id = useId()
  const me = useMe()
  const share = useShareIn((s) => s.share)!
  const title = useRoomTitle()
  const rooms = useRooms((s) => s.rooms)
  const loaded = useRooms((s) => s.loaded)
  const noAi = useGuestNoAi()
  // the team hides its chat rooms (lib/teamChat.ts): "Ask <AI>" only, no rooms or DMs and no search for them
  const roomsHidden = useRoomsHidden()
  const [query, setQuery] = useState('')
  const [picked, setPicked] = useState<string | null>(null)
  const [note, setNote] = useState(share.text ?? '')
  const [busy, setBusy] = useState(false)
  // the files already up in a conversation: trying Send again there does not send them twice
  const sent = useRef<{ roomId: string; files: (RoomFile | undefined)[] } | null>(null)
  // a phone (a touch screen, or a phone-wide window): the keyboard does not come up over the list before anything is
  // touched (QA TC-9546)
  const touch = useMediaQuery('(pointer: coarse), (max-width: 639.98px)')
  const files = share.files.length > 0

  useEffect(() => { if (!loaded && !roomsHidden) void useRooms.getState().loadRooms() }, [loaded, roomsHidden])
  const hits = useMemo(() => (roomsHidden ? [] : matchRooms(rooms, query, title, 50)), [rooms, query, title, roomsHidden])
  const room = hits.find((r) => r.id === picked && (!files || roomTakesFiles(r))) ?? null
  const label = (r: Room) => (r.kind === 'dm' ? t('composer.roomDm', { name: title(r) }) : title(r))
  const ai = aiName(t)
  // the app's own team screen: the phone's (change-team-v1) or the Mac app's team list; the share waits for the team
  const switchTeam = appChangesTeam() ? () => void changeTeamInApp().catch(() => {}) : desktopTakesShares() ? () => desktop()?.openTeams() : null
  // "Ask" is a match for an empty search, or one that its words hold
  const askShown = !noAi && (!query.trim() || t('shareIn.ask', { ai }).toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()))

  const ask = () => {
    if (busy) return
    // the new-chat box (Home, draft "new"): the files go up there as if picked, the text into the box
    handFilesToComposer('new', share.files, note.trim() || null)
    finishShareIn()
    navigateTo(newChatPath())
  }

  const send = async (to: Room) => {
    if (busy) return
    const body = note.trim()
    if (!body && !files) return
    setBusy(true)
    try {
      if (sent.current?.roomId !== to.id) sent.current = { roomId: to.id, files: [] }
      const done = sent.current.files
      for (const [i, f] of share.files.entries()) {
        if (done[i]) continue
        const r = await uploadFile(f, roomTarget(to.id, f), { client: api })
        if (r.kind !== 'room') throw new Error('unexpected upload result')
        done[i] = r.file
      }
      const up = done.filter((f): f is RoomFile => !!f)
      // each goes like a message from the room's box (store/rooms.ts send: on screen at once, tried again on failure)
      shareBatches(up).forEach((batch, i) => useRooms.getState().send(to.id, { body: i === 0 ? body : '', mentions: [], files: batch }))
      finishShareIn()
      toast({ level: 'success', text: up.length ? t('shareRoom.sentFiles', { room: label(to), n: up.length }) : t('shareRoom.sent', { room: label(to) }), action: { label: t('shareRoom.open'), run: () => navigateTo(`/rooms/${to.id}`) } })
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
      setBusy(false)
    }
  }

  return (
    <Modal
      open
      onClose={() => { if (!busy) finishShareIn() }}
      width={420}
      title={t('shareIn.title')}
      footer={
        room && (
          <>
            <label className="w-full">
              <span className="sr-only">{t('shareRoom.note')}</span>
              <textarea
                value={note}
                onChange={(e) => setNote(e.target.value)}
                maxLength={ROOM_MESSAGE_MAX}
                rows={note.includes('\n') || note.length > 40 ? 3 : 1}
                placeholder={t('shareRoom.note')}
                className={clsx(inputCls, 'resize-none')}
                data-testid="share-in-note"
              />
            </label>
            <Button variant="primary" busy={busy} disabled={!files && !note.trim()} onClick={() => void send(room)} data-testid="share-in-send">
              {t('shareRoom.send')}
            </Button>
          </>
        )
      }
    >
      <div className="-mx-5 -mt-5 space-y-3 border-b border-line px-5 py-3 max-sm:-mx-4 max-sm:px-4">
        <Shared text={!room} />
        {switchTeam && me && (
          <p className="flex min-w-0 items-center gap-1 text-xs text-muted" data-testid="share-in-team">
            <span className="min-w-0 truncate">{t('shareIn.team', { team: me.team.name })}</span>
            <span aria-hidden>·</span>
            <button type="button" className="touch-hit shrink-0 font-medium text-accent-text hover:underline" onClick={switchTeam} data-testid="share-in-switch-team">
              {t('shareIn.switchTeam')}
            </button>
          </p>
        )}
        {!roomsHidden && <label className="relative block">
          <span className="sr-only">{t('shareRoom.search')}</span>
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('shareRoom.search')}
            className={`${inputCls} pl-9`}
            data-autofocus={touch ? undefined : ''}
            data-testid="share-in-search"
          />
        </label>}
      </div>
      {/* a phone: the focus starts on the list (not the search, whose keyboard would cover it, nor ✕, whose tip would show) */}
      <ul id={`${id}-list`} role="listbox" aria-label={t('shareIn.title')} tabIndex={-1} data-autofocus={touch ? '' : undefined} className="pt-3 outline-none" data-testid="share-in-list">
        {askShown && (
          <li role="option" aria-selected={false} onClick={ask} className={clsx(ROOM_OPTION_CLS, 'cursor-pointer hover:bg-hover')} data-testid="share-in-ask">
            <span className="flex size-[22px] shrink-0 items-center justify-center rounded-md bg-accent-soft text-accent-text"><TrinaStar size={14} /></span>
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium text-ink">{t('shareIn.ask', { ai })}</span>
              <span className="block truncate text-xs text-muted">{t('shareIn.askHint')}</span>
            </span>
          </li>
        )}
        {roomsHidden ? null : !loaded ? (
          <li className="list-none"><Spinner className="pt-3" label={t('common.loading')} /></li>
        ) : !hits.length ? (
          query.trim() && !askShown ? <li className="list-none pt-1 text-sm text-muted">{t('shareRoom.noMatch')}</li> : null
        ) : (
          hits.map((r) => {
            const takes = !files || roomTakesFiles(r)
            const on = r.id === room?.id
            return (
              <li
                key={r.id}
                role="option"
                aria-selected={on}
                aria-disabled={!takes || undefined}
                onClick={() => { if (takes) setPicked(r.id) }}
                className={clsx(ROOM_OPTION_CLS, takes ? 'cursor-pointer' : 'opacity-50', on ? 'bg-accent-soft' : takes && 'hover:bg-hover')}
                data-testid="share-in-room"
                data-room-id={r.id}
              >
                <RoomOptionLabel room={r} end={takes ? <Check size={16} strokeWidth={2.5} aria-hidden className={clsx('shrink-0 text-accent-text', !on && 'invisible')} /> : <span className="shrink-0 text-xs text-faint">{t('shareIn.noFiles')}</span>} />
              </li>
            )
          })
        )}
      </ul>
    </Modal>
  )
}

/** What came: pictures as small squares (four at most, then +n), other files by name, the text (two lines, `text`:
 * while no conversation is picked; then it is in the message field), and the files the app left out. */
function Shared({ text }: { text: boolean }) {
  const t = useT()
  const share = useShareIn((s) => s.share)!
  const pictures = share.files.filter((f) => f.type.startsWith('image/') && f.type !== 'image/heic' && f.type !== 'image/heif')
  const others = share.files.filter((f) => !pictures.includes(f))
  const [urls, setUrls] = useState<string[]>([])
  useEffect(() => {
    const made = pictures.slice(0, 4).map((f) => URL.createObjectURL(f))
    setUrls(made)
    return () => made.forEach((u) => URL.revokeObjectURL(u))
    // the share's files do not change while the sheet is open (a new share is a new sheet)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [share.shareId])
  const more = pictures.length - urls.length
  return (
    <div className="min-w-0 space-y-2" data-testid="share-in-what">
      {urls.length > 0 && (
        <div className="flex gap-1.5">
          {urls.map((u, i) => (
            <img key={u} src={u} alt={pictures[i]!.name} className="size-14 shrink-0 rounded-lg object-cover ring-1 ring-line" />
          ))}
          {more > 0 && <span className="flex size-14 shrink-0 items-center justify-center rounded-lg bg-subtle text-sm font-medium text-muted tabular-nums">+{more}</span>}
        </div>
      )}
      {others.length > 0 && (
        <ul className="space-y-1">
          {others.slice(0, 3).map((f, i) => (
            <li key={i} className="flex min-w-0 items-center gap-2 text-sm text-ink">
              <FileText size={15} className="shrink-0 text-muted" aria-hidden />
              <span className="min-w-0 truncate">{f.name}</span>
            </li>
          ))}
          {others.length > 3 && <li className="text-xs text-muted">{t('shareIn.moreFiles', { n: others.length - 3 })}</li>}
        </ul>
      )}
      {text && share.text && <p className="line-clamp-2 text-sm break-words text-ink" data-testid="share-in-text">{share.text}</p>}
      {share.leftOut.length > 0 && <p role="note" className="text-xs text-muted">{t('shareIn.leftOut', { n: share.leftOut.length })}</p>}
    </div>
  )
}
