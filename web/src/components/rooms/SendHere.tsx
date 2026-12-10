// One click under an answer of a room's Trina side chat (docs/DECISIONS.md "Trina side chat: send here"): the answer
// goes to where it belongs at once, no picker, search or note. An answer to a question about a room message: "스레드에
// 보내기" (that message's thread) with ▾ for "대화방에 보내기"; any other answer: "대화방에 보내기" (lib/sideChatSend.ts
// decides which). A quiet text button, as the side chat's "Share to room" was, with the shared send icon (the AI chat's
// "대화방에 보내기", components/messages/MessageActions.tsx); its words stay because one click sends. Sent, it is one line for this page's
// session (store/sideChats.ts sends): "✓ 스레드에 보냈어요 · 보기" ("앞부분만" when the server cut it: there is no warning
// before sending any more), the focus on 보기, said in a status region. 보기 is the panel's (`onView`: the thread at the
// reply, or the room at the message). The click is the person's yes: nothing is asked first, and a toast offers Undo
// (docs/decisions/20261210-answer-share-just-sends.md). A thread that is gone: one short line under the answer (SendHereNote) and the
// room offered instead, for every answer about that message (store/sideChats.ts goneRoots, by the thread's root); any
// other failure is that line too, never a toast. The button's words are shared (rooms.ts SIDE_CHAT_SEND): the AI names
// it as the person sees it.
// Double sends: a guard while one is on its way, and one clientMessageId per click, reused only for trying the same
// again after a failure that may have sent it (no answer, 5xx). Never across clicks: the server
// gives the first message back for a known id, a deleted one too. Both are kept with the answer (store/sideChats.ts), so
// a panel closed and opened again meanwhile (🕘, a phone's back, 보기) keeps them. The focus moves (to 보기, or back to the button) only while it is still here: not out of the
// box the person went on typing in.
import clsx from 'clsx'
import { Check, ChevronDown } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { SIDE_CHAT_SEND, uuidv7 } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'
import { errorText, isApiError } from '../../lib/api'
import type { SendTarget } from '../../lib/sideChatSend'
import { useRooms } from '../../store/rooms'
import { toast } from '../../store/ui'
import { useSideChats, type SendHereState } from '../../store/sideChats'
import { MenuButton } from './MenuButton'
import { ActionIcon } from '../messages/MessageActions'

export type SentHere = NonNullable<SendHereState['sent']>
type To = 'thread' | 'room'

const NONE: SendHereState = {}
const BTN = 'touch-hit flex items-center gap-1 rounded-md px-1.5 py-0.5 text-xs text-muted hover:bg-hover hover:text-ink disabled:opacity-50'

/** the sent line's words */
export const sentKey = (s: Pick<SentHere, 'to' | 'cut'>): 'sideChat.sentThreadCut' | 'sideChat.sentThread' | 'sideChat.sentRoomCut' | 'sideChat.sentRoom' =>
  s.to === 'thread' ? (s.cut ? 'sideChat.sentThreadCut' : 'sideChat.sentThread') : (s.cut ? 'sideChat.sentRoomCut' : 'sideChat.sentRoom')

export function SendHere({ chatId, answerId, roomId, target, onView }: { chatId: string; answerId: string; roomId: string; target: SendTarget | null; onView: (sent: SentHere) => void }) {
  const t = useT()
  const locale = useLocale()
  const state = useSideChats((s) => s.sends[answerId]) ?? NONE
  const patch = (p: Partial<SendHereState>) => useSideChats.getState().patchSend(answerId, p)
  // the thread, unless a send found it gone (for every answer about it)
  const gone = useSideChats((s) => !!target && !!s.goneRoots[target.rootId])
  const thread = gone ? null : target
  const busy = !!state.sending
  const box = useRef<HTMLSpanElement>(null)
  const control = useRef<HTMLButtonElement>(null)
  const view = useRef<HTMLButtonElement>(null)
  /** sent from here just now: the focus goes to 보기 (not when a panel opens on an answer sent before) */
  const justSent = useRef(false)
  const [said, setSaid] = useState('')
  useEffect(() => {
    if (!state.sent || !justSent.current) return
    justSent.current = false
    view.current?.focus()
  }, [state.sent])
  /** is the focus still here (this button, its ▾ and menu, or nowhere), so moving it takes nothing away */
  const focusHere = () => {
    const a = document.activeElement as HTMLElement | null
    if (!a || a === document.body || !document.body.contains(a) || box.current?.contains(a)) return true
    return !!a.closest?.('[role="dialog"]') || !!a.closest?.('[role="menu"]')
  }

  const send = async (to: To) => {
    const sends = () => useSideChats.getState().sends[answerId] ?? NONE
    if (sends().sending) return
    const rootId = to === 'thread' ? thread?.rootId : undefined
    if (to === 'thread' && !rootId) return
    const key = rootId ? `thread:${rootId}` : 'room'
    const attempt = sends().attempt?.to === key ? sends().attempt! : { to: key, id: uuidv7() }
    patch({ sending: true, attempt, error: null })
    try {
      const r = await useRooms.getState().shareAnswer(chatId, answerId, { roomId, ...(rootId ? { threadRootId: rootId } : {}), clientMessageId: attempt.id })
      // (an older server could still ask first: nothing went, the click can be made again)
      if (r.status !== 'sent') { patch({ sending: false, attempt: null }); return }
      const sent: SentHere = { to, roomId, rootId: rootId ?? null, messageId: r.message.id, cut: r.cut }
      justSent.current = focusHere()
      setSaid(t(sentKey(sent)))
      // the video's MP4 was not ready: it went as its page (review of #363)
      if (r.videoAsPage) toast({ level: 'info', text: t('shareRoom.videoAsPage') })
      patch({ sent, sending: false, attempt: null })
      const id = r.message.id
      toast({ level: 'success', text: t(sentKey(sent)), ms: 10_000, action: { label: t('common.undo'), run: () => void useRooms.getState().remove(roomId, id).then(() => { patch({ sent: undefined }); toast({ level: 'info', text: t('postedCard.undone') }) }, (e) => toast({ level: 'error', text: errorText(e, locale, t('postedCard.undoFailed')) })) } })
    } catch (e) {
      // refused (4xx): nothing went, the next click is a new one; no answer or a server failure: it may have gone, so
      // trying the same again keeps the id (the server then gives the first message back)
      const refused = isApiError(e) && e.status < 500
      const back = focusHere()
      // the asked message's thread is gone (deleted, or no longer one I see): the room instead
      const lost = !!rootId && isApiError(e) && (e.body.params?.reason === 'thread_root' || !!e.body.fields?.['body.threadRootId'])
      if (lost) useSideChats.getState().rootGone(rootId!)
      patch({ sending: false, ...(refused ? { attempt: null } : {}), error: lost ? t('sideChat.noThread') : errorText(e, locale, t('error.network')) })
      if (back) requestAnimationFrame(() => control.current?.focus())
    }
  }

  const sent = state.sent
  return (
    <>
      {sent ? (
        <span className="flex min-w-0 items-center gap-1 px-1.5 text-xs text-muted" data-testid="send-here-sent" data-to={sent.to}>
          <Check size={13} strokeWidth={2.5} className="shrink-0 text-ok" aria-hidden />
          <span className="min-w-0">{t(sentKey(sent))}</span>
          <span aria-hidden>·</span>
          <button ref={view} type="button" onClick={() => onView(sent)} className="touch-hit shrink-0 rounded-sm font-medium text-ink underline-offset-2 hover:underline" data-testid="send-here-view">
            {t('sideChat.view')}
          </button>
        </span>
      ) : thread ? (
        // the thread, with the room one choice away (▾)
        <span ref={box} className="flex items-center" data-testid="send-here">
          <button ref={control} type="button" disabled={busy} aria-busy={busy} onClick={() => void send('thread')} className={clsx(BTN, 'pr-1')} data-testid="send-here-thread">
            <ActionIcon id="sendToChat" size={13} />
            {SIDE_CHAT_SEND.thread[locale]}
          </button>
          <MenuButton
            label={t('sideChat.sendElsewhere')}
            icon={<ChevronDown size={13} aria-hidden />}
            muted
            buttonClassName="touch-hit"
            items={[{ label: SIDE_CHAT_SEND.room[locale], icon: <ActionIcon id="sendToChat" size={14} />, onSelect: () => { control.current?.focus(); void send('room') }, testId: 'send-here-room-item' }]}
            testId="send-here-more"
          />
        </span>
      ) : (
        <span ref={box} className="flex items-center" data-testid="send-here">
          <button ref={control} type="button" disabled={busy} aria-busy={busy} onClick={() => void send('room')} className={BTN} data-testid="send-here-room">
            <ActionIcon id="sendToChat" size={13} />
            {SIDE_CHAT_SEND.room[locale]}
          </button>
        </span>
      )}
      {/* always here, so what it says is read out when it changes */}
      <span role="status" className="sr-only" data-testid="send-here-status">{said}</span>
    </>
  )
}

/** The failure of the last click under this answer, one short line under it (null: none). */
export function SendHereNote({ answerId }: { answerId: string }) {
  const error = useSideChats((s) => s.sends[answerId]?.error)
  if (!error) return null
  return (
    <p role="alert" className="mt-1 text-xs leading-5 break-keep text-danger" data-testid="send-here-error">
      {error}
    </p>
  )
}
