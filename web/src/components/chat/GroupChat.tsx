// The parts a shared chat draws as a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md;
// the page puts them together in the rooms' runs: pages/Chat.tsx, components/rooms/MessageRun.tsx MessageRuns; the
// rules: lib/groupChat.ts; the look: docs/decisions/20261210-group-chat-rooms-look.md):
//   - `PeopleMessageView`: a message people wrote to each other (store/peopleMessages.ts), a row of its writer's run:
//     its quote, its words, its photos (thumbnails) and files (a file row), each opening the preview beside the chat
//     (Messages.tsx AttachmentView), the hover bar 답장 · ⋯ (copy, edit, delete as the server allows), "(edited)", a
//     "deleted message" stub, a long press on a phone;
//   - `QuoteBlock`: the message a reply quotes, as the server renders it for me (withheld, deleted), a tap goes to it;
//   - `ReplyChip`: the quote above the box while I write a reply;
//   - `AiCallButton`: the box's ✦, which puts "@Trina" in the text ("@Trina" is the one way to ask her);
//   - `ChatNotifyMenu`: my notice level for the chat (all, mentions, off), opened from the chat's title menu.
import clsx from 'clsx'
import { AlertTriangle, BellOff, Loader2 } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Chat, ChatNotifyLevel, NotificationPreferences, ReplyQuote } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'

type TFunction = ReturnType<typeof useT>
import { aiName } from '../../lib/tabs'
import { mentionIds, quoteJumps, quoteLook, sentFilesText } from '../../lib/groupChat'
export { sentFilesText }
import { destructive } from '../../lib/destructive'
import { api, API, errorText } from '../../lib/api'
import { useAutoGrow } from '../../lib/autoGrow'
import { useNameOf, usePeopleList } from '../../store/people'
import { usePeopleMessages, type ViewPeople } from '../../store/peopleMessages'
import { useChats } from '../../store/chats'
import { toast } from '../../store/ui'
import { AiMark } from '../rooms/AiFace'
import { MenuButton } from '../rooms/MenuButton'
import { MentionedText } from '../rooms/MessageText'
import { MENTION_ALL_WORDS } from '../rooms/useMentionMenu'
import { allMentionNames } from '../../lib/rooms'
import { Button, inputCls } from '../ui'
import { Tooltip } from '../Tooltip'
import { enterSends } from '../composer/keys'
import { MessageActions, MessageActionSheet, ROOM_PRESS_SKIP, useMessagePress, type MessageAction } from '../messages/MessageActions'
import { messageRowClass, WORDS } from '../rooms/MessageRun'
import { AttachmentView } from './Messages'
import { SendUploadChips } from './SendUploadChips'

/** a quote's words: its text, or what a photo or a file sent alone was */
const quoteWords = (t: TFunction, q: ReplyQuote, text: string) => text || (q.files ? sentFilesText(t, q.files) : '')


/** A quote above a message's words (the message a reply quotes; one line, its words made plain: lib/groupChat.ts
 * quotePlain), as the server rendered it for me: someone's words
 * (Trina's mark for one of her answers), "Deleted message", or the withheld-answer wording (rooms.withheldAnswer). `onJump`: a tap goes to the
 * original (not a fork's static copy, nor one with nothing to show). */
export function QuoteBlock({ q, onJump, className }: { q: ReplyQuote; onJump?: (q: ReplyQuote) => void; className?: string }) {
  const t = useT()
  const nameOf = useNameOf()
  const look = quoteLook(q, [aiName(t), t('rooms.aiName')])
  const who = q.ai ? aiName(t) : q.author ? nameOf(q.author) ?? q.author.name : t('rooms.goneUser')
  const words = look.state === 'text' ? quoteWords(t, q, look.text) : t(look.state === 'deleted' ? 'chat.group.quoteDeleted' : 'rooms.withheldAnswer')
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-muted">
        {q.ai && <AiMark place="menu" />}
        <span className="truncate">{who}</span>
      </span>
      <span className={clsx('truncate text-sm', look.state === 'text' ? 'text-muted' : 'text-faint italic')} data-testid="quote-text">{words}</span>
    </>
  )
  // one line with "…", no wider than a short sentence (the owner-reviewed mockup)
  const cls = clsx('flex w-fit max-w-[min(100%,28rem)] min-w-0 flex-col gap-0.5 border-l-2 border-line-strong py-0.5 pr-2 pl-2 text-left', className)
  if (onJump && quoteJumps(q))
    return (
      <button type="button" onClick={() => onJump(q)} title={t('chat.group.quoteOpen')} className={clsx(cls, 'rounded-r-md hover:bg-hover/60')} data-testid="message-quote" data-quote-id={q.id} data-quote-kind={q.kind}>
        {body}
      </button>
    )
  return <div className={cls} data-testid="message-quote" data-quote-id={q.id} data-quote-kind={q.kind} data-quote-state={look.state}>{body}</div>
}

/** The quote above the box while I write a reply: whose message and its start, ✕ takes it away. */
/** The quote above the box while I write a reply: "Reply · <who>" and its text. Where the reply goes is the text's
 * own "@" rule (the orange "@Trina" token is the one sign; the owner-reviewed mockup, QA 12-10) */
export function ReplyChip({ q, onCancel }: { q: ReplyQuote; onCancel: () => void }) {
  const t = useT()
  const nameOf = useNameOf()
  const look = quoteLook(q, [aiName(t), t('rooms.aiName')])
  const who = q.ai ? aiName(t) : q.author ? nameOf(q.author) ?? q.author.name : t('rooms.goneUser')
  return (
    <div className="mx-3 mt-3 flex min-w-0 items-start gap-2 rounded-lg bg-subtle py-1.5 pr-1 pl-2.5" data-testid="composer-reply">
      <span className="flex min-w-0 flex-1 flex-col border-l-2 border-accent pl-2">
        <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-ink">
          {q.ai && <AiMark place="menu" />}
          <span className="truncate" data-testid="composer-reply-to">{t('chat.group.replyQuiet', { name: who })}</span>
        </span>
        <span className="truncate text-xs text-muted">{look.state === 'text' ? quoteWords(t, q, look.text) : t(look.state === 'deleted' ? 'chat.group.quoteDeleted' : 'rooms.withheldAnswer')}</span>
      </span>
      <button type="button" onClick={onCancel} aria-label={t('chat.group.replyCancel')} className="touch-hit inline-flex size-7 shrink-0 items-center justify-center rounded-md text-faint hover:bg-hover hover:text-ink" data-testid="composer-reply-cancel">
        <span aria-hidden className="text-base leading-none">×</span>
      </button>
    </div>
  )
}

/** The box's ✦ (a group chat where Trina may be called): puts "@Trina " where the caret is, for whoever does not know
 * "@" (docs/decisions/20261210-group-chat-at-only.md) */
export function AiCallButton({ onCall }: { onCall: () => void }) {
  const t = useT()
  const ai = aiName(t)
  const label = t('chat.group.callAi', { ai })
  return (
    <Tooltip label={label}>
      {/* a computer: ✦ and her name; a phone: the ✦ alone (its name says it) */}
      <button type="button" onClick={onCall} aria-label={label} className="touch-hit inline-flex h-8 shrink-0 items-center justify-center gap-1 rounded-full px-2.5 text-sm font-medium whitespace-nowrap text-accent-text hover:bg-accent-soft max-md:size-11 max-md:px-0" data-testid="ai-call">
        <AiMark place="menu" />
        <span className="max-md:hidden">{ai}</span>
      </button>
    </Tooltip>
  )
}

/** Above the box's text while a guest whose AI is off writes "@Trina": she can't be called here, said before the send
 * (it goes to the people). Anyone else gets no cue: the orange "@Trina" token is the sign (QA 12-10) */
export function AiCallCue() {
  const t = useT()
  return (
    <p role="status" className="mx-4 mt-2 -mb-1 flex items-center gap-1 text-xs font-medium text-muted" data-testid="ai-call-cue">
      {t('chat.group.cannotCallAi', { ai: aiName(t) })}
    </p>
  )
}

/** A floating chip over the end of the list: "Trina answered ↑", "Back to latest" */
export function FloatChip({ children, onClick, testId }: { children: ReactNode; onClick: () => void; testId: string }) {
  return (
    <button type="button" onClick={onClick} className="touch-hit inline-flex h-9 items-center gap-1.5 rounded-full border border-line bg-surface px-3.5 text-sm font-medium text-ink shadow-md hover:bg-hover max-md:min-h-11" data-testid={testId}>
      {children}
    </button>
  )
}

/** A people message, a row of its writer's run as a room's message (components/rooms/MessageRun.tsx; the run above
 * has their face, name and time: docs/decisions/20261210-group-chat-rooms-look.md): its quote (a thin bar, the name
 * above the words), its photos (thumbnails) and files (a file row), its words with no bubble and "(edited)" after them,
 * the hover bar 답장 · ⋯ on a computer, a long press for the same as a sheet on a touch screen. No read count, as in
 * rooms (docs/decisions/20261210-group-chat-no-read-count.md). `onReply`: 답장; `onJump`: a tap on its quote. */
export function PeopleMessageView({ p, chatId, mentioned, people = [], meId, onReply, onJump }: {
  p: ViewPeople
  chatId: string
  mentioned: { id: string; name: string }[]
  /** who may be mentioned now (the people who see the chat): an edit may add an "@name" of theirs */
  people?: readonly { id: string; name: string }[]
  meId: string
  onReply?: (p: ViewPeople) => void
  onJump: (q: ReplyQuote) => void
}) {
  const t = useT()
  const locale = useLocale()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(p.content)
  const [saving, setSaving] = useState(false)
  const editRef = useRef<HTMLTextAreaElement>(null)
  useAutoGrow(editRef, [draft, editing])
  const press = useMessagePress(!p.local && !editing && !p.deleted, ROOM_PRESS_SKIP)
  const store = usePeopleMessages.getState()
  const mine = !!p.author && p.author.id === meId
  // its "@전체" (mentionsAll: docs/decisions/20261221-comment-mention-everyone.md) stands out as a room's does
  const withAll = useMemo(() => [...mentioned, ...allMentionNames(p, MENTION_ALL_WORDS)], [mentioned, p])
  // the directory: the names its mentions show (Chat.tsx mentionedOf) and the run's face and name
  usePeopleList()
  const startEdit = () => { setDraft(p.content); setEditing(true) }
  const save = async () => {
    if (!draft.trim() || saving) return
    setSaving(true)
    try {
      // the "@name"s the edited text has: the ones it had and new ones of people who see the chat (the server keeps only
      // those who may be mentioned)
      await store.edit(chatId, p.id, draft, mentionIds(draft, [...mentioned, ...people.filter((x) => !mentioned.some((m) => m.id === x.id))], meId))
      setEditing(false)
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    } finally {
      setSaving(false)
    }
  }
  const remove = () => void destructive({
    confirm: { title: t('rooms.deleteTitle'), body: t('chat.group.deleteBody'), confirm: t('common.delete') },
    run: async () => {
      try { await store.remove(chatId, p.id); return true } catch (e) { toast({ level: 'error', text: errorText(e, locale, t('error.network')) }); return false }
    },
    done: () => null,
  })
  const actions: MessageAction[] = p.local || p.deleted || editing ? [] : [
    ...(onReply ? [{ id: 'reply' as const, label: t('chat.group.reply'), run: () => onReply(p), testId: 'people-reply', menuTestId: 'people-sheet-reply' }] : []),
    ...(p.content ? [{ id: 'copy' as const, label: t('common.copy'), copy: { text: () => p.content }, testId: 'people-copy', menuTestId: 'people-sheet-copy' }] : []),
    ...(p.canEdit ? [{ id: 'edit' as const, label: t('chat.edit'), run: startEdit, testId: 'people-edit', menuTestId: 'people-sheet-edit' }] : []),
    ...(p.canDelete ? [{ id: 'delete' as const, label: t('common.delete'), run: remove, danger: true, testId: 'people-delete', menuTestId: 'people-sheet-delete' }] : []),
  ]
  // its photos and files (a file from someone's computer I may not open is never sent to me: the server leaves it out)
  const files = p.deleted ? [] : (p.attachments ?? []).filter((a) => !(a.unavailable && a.source !== 'team'))
  const edited = p.editedAt && !p.deleted ? <span className="ml-1 text-xs text-faint select-none" data-testid="people-edited">{t('rooms.edited')}</span> : null
  return (
    <div className={clsx(messageRowClass(false), press.box)} data-testid="people-message" data-message-id={p.id} data-run-row="" data-mine={mine ? '' : undefined} data-deleted={p.deleted ? '' : undefined} {...press.bind}>
      {p.deleted ? (
        <p className={clsx('text-reading leading-reading text-faint', WORDS)} data-testid="people-deleted">{t('rooms.deleted')}</p>
      ) : editing ? (
        <form className="my-1 w-full rounded-2xl border border-field-border bg-surface p-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
          <textarea ref={editRef} aria-label={t('chat.editMessage')} className={clsx(inputCls, 'h-auto max-h-[min(24rem,50dvh)] min-h-16 resize-none overflow-y-auto border-0 py-2 focus:ring-0!')} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus data-testid="people-edit-input"
            onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(false) } else if (enterSends(e)) { e.preventDefault(); void save() } }} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
            <Button size="sm" variant="primary" type="submit" disabled={!draft.trim() || saving} data-testid="people-edit-save">{t('common.save')}</Button>
          </div>
        </form>
      ) : (
        <div className={clsx('min-w-0', p.local && 'opacity-70')}>
          {p.replyTo && <QuoteBlock q={p.replyTo} onJump={onJump} className="my-1" />}
          {(p.content || (!files.length && p.editedAt)) && (
            <p className={clsx('text-reading leading-reading break-words whitespace-pre-wrap [overflow-wrap:anywhere]', WORDS)} data-testid="people-text">
              {p.content && <MentionedText text={p.content} mentioned={withAll} meId={meId} allStrong={!mine} />}
              {edited}
            </p>
          )}
        </div>
      )}
      {files.length > 0 && (
        <div className={clsx('mt-1 flex flex-wrap items-end gap-2', p.local && 'opacity-70')} data-testid="people-attachments">
          {files.map((a) => <AttachmentView key={a.id} a={a} align="start" chatId={chatId} />)}
        </div>
      )}
      {/* sent while its files were still uploading: their chips until it is posted (lib/sendUploads.ts) */}
      {!!p.local?.uploads?.length && <div className="mt-1"><SendUploadChips ids={p.local.uploads} align="start" onRemove={(id) => void store.dropUpload(chatId, p.local!.clientId, id)} /></div>}
      {files.length > 0 && !p.content && edited}
      {p.local?.state === 'sending' && (
        <span className="flex items-center gap-1 text-xs text-faint" role="status"><Loader2 size={12} className="animate-spin" aria-hidden /> {p.local.uploads?.length ? t('chat.sendsAfterUpload') : t('chat.sending')}</span>
      )}
      {p.local?.state === 'failed' && (
        <span className="flex flex-wrap items-center gap-2 text-xs text-danger" role="alert" data-testid="people-send-failed">
          <AlertTriangle size={13} aria-hidden /> {t('chat.notSent')}
          {p.local.error && <span className="basis-full">{p.local.error}</span>}
          {p.local.uploadFailed ? (
            <>
              <button type="button" className="font-medium underline" onClick={() => void store.retryUploads(chatId, p.local!.clientId)}>{t('chat.uploadRetry')}</button>
              <button type="button" className="underline" onClick={() => void store.sendWithoutFailed(chatId, p.local!.clientId)}>{t('chat.sendWithoutFile')}</button>
            </>
          ) : <button type="button" className="font-medium underline" onClick={() => void store.sendAgain(chatId, p.local!.clientId)}>{t('chat.sendAgain')}</button>}
          <button type="button" className="text-faint underline" onClick={() => store.dropLocal(chatId, p.local!.clientId)}>{t('common.delete')}</button>
        </span>
      )}
      {/* a computer: the hover bar (Reply and More, no reactions); a touch screen: the long press's one sheet */}
      {actions.length > 0 && <MessageActions layout="float" actions={actions} moreTestId="people-more" />}
      <MessageActionSheet signal={press.signal} actions={actions} testId="people-sheet" />
    </div>
  )
}

/** My notice level for a shared chat (the 대화방 rooms' rules: all, mentions, off), opened from the chat's title menu
 * (`openRequest`), with no button of its own. As the room's bell (RoomNotifyMenu): 기본값 first, ticked while the level
 * is not my own choice (Chat.notifyLevelSource), with the level it gives now; then my own choices. An older server
 * (no source): the three levels, the one in force ticked. The server answers with the chat as it is now. */
/** my notification preferences, read once per page load (the room default decides a chat's default level) */
let prefsRead: Promise<NotificationPreferences | null> | null = null
const readPrefs = () => (prefsRead ??= api.call(API.getNotificationPreferences, {}).catch(() => { prefsRead = null; return null }))

/** The level a chat gives me with no choice of my own (server chat/message-notices.ts levelFrom): my room default from
 * Settings › Notifications ('none' → off, 'all' → all), else the chat's kind (a chat shared with people: all; a
 * project's: mentions). Null while my preferences are not known. */
export function chatDefaultLevel(chat: Pick<Chat, 'shared' | 'projectId'>, prefs: Pick<NotificationPreferences, 'roomLevel'> | null): ChatNotifyLevel | null {
  if (!prefs) return null
  if (prefs.roomLevel === 'none') return 'off'
  if (prefs.roomLevel === 'all') return 'all'
  return chat.shared?.kind === 'people' && !chat.projectId ? 'all' : 'mentions'
}

/** My level in a group chat (docs/decisions/20261210-shared-chat-group-chat.md; QA of build 1b3997981a): the three
 * levels, the one in force ticked, the default's level marked "기본값". Picking the default's level goes back to the
 * default (it follows Settings again); another is my own choice. The menu's tick says what it is now (no toast); the title
 * shows a bell crossed out while my own level is off (ChatNotifyMark). */
export function ChatNotifyMenu({ chat, openRequest, onShown, focusBack }: { chat: Chat; openRequest: number; onShown: (c: Chat) => void; focusBack?: () => void }) {
  const t = useT()
  const locale = useLocale()
  const now = chatLevel(chat)
  const source = chat.notifyLevelSource
  // the default's level: the level in force while it is the default; with my own level, from my preferences
  const [prefs, setPrefs] = useState<NotificationPreferences | null>(null)
  useEffect(() => {
    if (source !== 'own') return
    let live = true
    void readPrefs().then((p) => { if (live) setPrefs(p) })
    return () => { live = false }
  }, [source])
  const byDefault = !source ? null : source === 'own' ? chatDefaultLevel(chat, prefs) : now
  const word = (l: ChatNotifyLevel) => t(`rooms.notify.${l}`)
  const choose = async (l: ChatNotifyLevel) => {
    if (l === now && (source !== 'own' || l !== byDefault)) return
    // (an older server has no default to go back to: the level itself)
    const level = source && l === byDefault ? null : l
    try {
      const c = await api.call(API.setChatNotifyLevel, { params: { id: chat.id }, body: { level } })
      useChats.getState().upsertChat(c)
      onShown(c)
    } catch (e) {
      toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
    }
  }
  return (
    <MenuButton
      label={t('rooms.menu.notify')}
      heading={t('rooms.notify.heading')}
      bare
      buttonClassName="hidden!"
      className="absolute right-1.5 bottom-0"
      openRequest={openRequest}
      focusBack={focusBack}
      testId="chat-notify-menu"
      items={(['all', 'mentions', 'off'] as const).map((l) => ({ label: word(l), ...(l === byDefault ? { hint: t('chat.group.notifyDefault') } : {}), checked: now === l, onSelect: () => void choose(l), testId: `chat-notify-${l}` }))}
    />
  )
}

/** Beside the chat's title while my own level there is off: a bell crossed out (mentions only has no mark) */
export function ChatNotifyMark({ chat }: { chat: Pick<Chat, 'notifyLevel' | 'notifyLevelSource' | 'muted' | 'projectId'> }) {
  const t = useT()
  const level = chatLevel(chat)
  const own = chat.notifyLevelSource ? chat.notifyLevelSource === 'own' : !!chat.muted
  if (!own || level !== 'off') return null
  const label = t('rooms.notify.button', { level: t('rooms.notify.off') })
  return (
    <Tooltip label={label}>
      <span role="img" aria-label={label} className="inline-flex shrink-0 text-faint" data-testid="chat-notify-mark" data-level={level}>
        <BellOff size={14} aria-hidden />
      </span>
    </Tooltip>
  )
}

/** The chat's level now (an older server: from Mute and the kind) */
export const chatLevel = (chat: Pick<Chat, 'notifyLevel' | 'muted' | 'projectId'>): ChatNotifyLevel => chat.notifyLevel ?? (chat.muted ? 'off' : chat.projectId ? 'mentions' : 'all')
