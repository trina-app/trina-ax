// The parts a shared chat draws as a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md;
// the page puts them together: pages/Chat.tsx, the rules: lib/groupChat.ts):
//   - `GroupHead`: someone else's face, name and time above their message on the left, and the ✦ tag of a message to
//     Trina (`AddressTag`); my own messages sit on the right with only the tag;
//   - `PeopleMessageView`: a message people wrote to each other (store/peopleMessages.ts): its photos (thumbnails) and
//     files (a file row) above its words, each opening the preview beside the chat (Messages.tsx AttachmentView), 답장 ·
//     ⋯ (copy, edit, delete as the server allows), "(edited)", a "deleted message" stub, "read by N" on my newest one, a
//     long press on a phone;
//   - `QuoteBlock`: the message a reply quotes, as the server renders it for me (withheld, deleted), a tap goes to it;
//   - `ReplyChip`: the quote above the box while I write a reply;
//   - `AddressSwitch`: the box's "✦ to Trina / to people" (Tab switches it; the page keeps it per chat);
//   - `AskAiChip`: "Ask Trina" under my fresh people message;
//   - `ChatNotifyMenu`: my notice level for the chat (all, mentions, off), opened from the chat's title menu.
import clsx from 'clsx'
import { AlertTriangle, BellOff, ChevronDown, Loader2, Users } from 'lucide-react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import type { Chat, ChatNotifyLevel, NotificationPreferences, ReplyQuote, UserRef } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'

type TFunction = ReturnType<typeof useT>
import { aiName } from '../../lib/tabs'
import { formatTime } from '../../lib/format'
import { mentionIds, quoteJumps, quoteLook, type Side } from '../../lib/groupChat'
import { destructive } from '../../lib/destructive'
import { api, API, errorText } from '../../lib/api'
import { useAutoGrow } from '../../lib/autoGrow'
import { useAvatarOf, useNameOf, usePeopleList } from '../../store/people'
import { usePeopleMessages, type ViewPeople } from '../../store/peopleMessages'
import { useChats } from '../../store/chats'
import { toast } from '../../store/ui'
import { Avatar } from '../Avatar'
import { AiMark } from '../rooms/AiFace'
import { MenuButton } from '../rooms/MenuButton'
import { MentionedText } from '../rooms/MessageText'
import { Button, inputCls, useMediaQuery } from '../ui'
import { Tooltip } from '../Tooltip'
import { enterSends } from '../composer/keys'
import { ActionIcon, MessageActionSheet, useActionItems, useMessagePress, type MessageAction } from '../messages/MessageActions'
import { AttachmentView } from './Messages'

/** "Sent a photo", "Sent 3 files": what a photo or a file sent alone says where its words would be (a quote of it) */
export function sentFilesText(t: TFunction, f: NonNullable<ReplyQuote['files']>): string {
  return f.photos ? (f.n > 1 ? t('chat.group.sentPhotos', { n: f.n }) : t('chat.group.sentPhoto')) : f.n > 1 ? t('chat.group.sentFiles', { n: f.n }) : t('chat.group.sentFile')
}
/** a quote's words: its text, or what a photo or a file sent alone was */
const quoteWords = (t: TFunction, q: ReplyQuote, text: string) => text || (q.files ? sentFilesText(t, q.files) : '')

/** quiet on a computer until the message is hovered or focused, as an AI chat's row (Messages.tsx ON_HOVER) */
const ON_HOVER = 'transition [@media(hover:hover)]:opacity-0 group-focus-within:opacity-100 group-hover:opacity-100'
/** a phone keeps a message's actions in its long-press sheet (Messages.tsx IN_SHEET) */
const IN_SHEET = 'max-md:pointer-coarse:not-focus-within:sr-only'

/** "✦ To Trina": the mark of a message addressed to her */
export function AddressTag({ className }: { className?: string }) {
  const t = useT()
  return (
    <span className={clsx('inline-flex shrink-0 items-center gap-0.5 text-xs font-medium text-accent-text', className)} data-testid="to-ai-tag">
      <AiMark place="menu" />
      {t('chat.group.toAi', { ai: aiName(t) })}
    </span>
  )
}

/** Above someone else's message on the left: their face, name and time, and the tag of a message to Trina. `mine`: my
 * own on the right, only the tag (my name and face are not repeated, as in KakaoTalk). */
export function GroupHead({ author, at, mine, toAi }: { author: UserRef | null; at: string; mine: boolean; toAi?: boolean }) {
  const t = useT()
  const locale = useLocale()
  usePeopleList()
  const listed = useAvatarOf(author)
  const nameOf = useNameOf()
  if (mine) return toAi ? <div className="-mb-1 flex justify-end" data-testid="message-author-row"><AddressTag /></div> : null
  const user = listed && { ...listed, name: nameOf(listed) ?? listed.name }
  return (
    <div className="-mb-1 flex max-w-full min-w-0 items-center gap-1.5" data-testid="message-author-row">
      {user ? <Avatar user={user} size={22} /> : <span aria-hidden className="size-[22px] shrink-0 rounded-full bg-hover" />}
      <span className="min-w-0 truncate text-sm font-medium text-ink" data-testid="message-author">{user ? user.name : t('rooms.goneUser')}</span>
      <time dateTime={at} className="shrink-0 text-xs text-faint tabular-nums">{formatTime(at, locale)}</time>
      {toAi && <AddressTag className="ml-1" />}
    </div>
  )
}

/** A quote above a message's words (the message a reply quotes), as the server rendered it for me: someone's words
 * (Trina's mark for one of her answers), "Deleted message", or the withheld-answer wording (rooms.withheldAnswer). `onJump`: a tap goes to the
 * original (not a fork's static copy, nor one with nothing to show). */
export function QuoteBlock({ q, onJump, className }: { q: ReplyQuote; onJump?: (q: ReplyQuote) => void; className?: string }) {
  const t = useT()
  const nameOf = useNameOf()
  const look = quoteLook(q)
  const who = q.ai ? aiName(t) : q.author ? nameOf(q.author) ?? q.author.name : t('rooms.goneUser')
  const words = look.state === 'text' ? quoteWords(t, q, look.text) : t(look.state === 'deleted' ? 'chat.group.quoteDeleted' : 'rooms.withheldAnswer')
  const body = (
    <>
      <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-muted">
        {q.ai && <AiMark place="menu" />}
        <span className="truncate">{who}</span>
      </span>
      <span className={clsx('line-clamp-2 text-sm break-words [overflow-wrap:anywhere]', look.state === 'text' ? 'text-muted' : 'text-faint italic')} data-testid="quote-text">{words}</span>
    </>
  )
  const cls = clsx('flex min-w-0 flex-col gap-0.5 border-l-2 border-line-strong py-0.5 pl-2 text-left', className)
  if (onJump && quoteJumps(q))
    return (
      <button type="button" onClick={() => onJump(q)} title={t('chat.group.quoteOpen')} className={clsx(cls, 'w-full rounded-r-md hover:bg-hover/60')} data-testid="message-quote" data-quote-id={q.id} data-quote-kind={q.kind}>
        {body}
      </button>
    )
  return <div className={cls} data-testid="message-quote" data-quote-id={q.id} data-quote-kind={q.kind} data-quote-state={look.state}>{body}</div>
}

/** The quote above the box while I write a reply: whose message and its start, ✕ takes it away. */
export function ReplyChip({ q, onCancel }: { q: ReplyQuote; onCancel: () => void }) {
  const t = useT()
  const nameOf = useNameOf()
  const look = quoteLook(q)
  const who = q.ai ? aiName(t) : q.author ? nameOf(q.author) ?? q.author.name : t('rooms.goneUser')
  return (
    <div className="mx-3 mt-3 flex min-w-0 items-start gap-2 rounded-lg bg-subtle py-1.5 pr-1 pl-2.5" data-testid="composer-reply">
      <span className="flex min-w-0 flex-1 flex-col border-l-2 border-accent pl-2">
        <span className="flex min-w-0 items-center gap-1 text-xs font-medium text-ink">
          {q.ai && <AiMark place="menu" />}
          <span className="truncate">{t('chat.group.replyingTo', { name: who })}</span>
        </span>
        <span className="truncate text-xs text-muted">{look.state === 'text' ? quoteWords(t, q, look.text) : t(look.state === 'deleted' ? 'chat.group.quoteDeleted' : 'rooms.withheldAnswer')}</span>
      </span>
      <button type="button" onClick={onCancel} aria-label={t('chat.group.replyCancel')} className="touch-hit inline-flex size-7 shrink-0 items-center justify-center rounded-md text-faint hover:bg-hover hover:text-ink" data-testid="composer-reply-cancel">
        <span aria-hidden className="text-base leading-none">×</span>
      </button>
    </div>
  )
}

/** The box's "✦ To Trina / To people" (a shared chat only): a pill in the box's row that opens the two choices; Tab in
 * the box switches it (pages/Chat.tsx keeps it per chat). `reply`: where a pending reply goes (a reply to Trina's answer
 * asks her: "To Trina · reply"); the switch shows it, and a switch (or Tab) while replying sends the reply the other way. */
export function AddressSwitch({ side, onSide, reply }: { side: Side; onSide: (s: Side) => void; reply?: Side | null }) {
  const t = useT()
  const ai = aiName(t)
  const shown: Side = reply ?? side
  const where = shown === 'trina' ? t('chat.group.toAi', { ai }) : t('chat.group.toPeople')
  // a phone (Tailwind's sm): the short word, and the button's name says that word (what shows is in the name)
  const narrow = useMediaQuery('(max-width: 639.98px)')
  const short = shown === 'trina' ? ai : t('chat.group.peopleShort')
  const name = t('chat.group.switchName', { where: narrow ? short : where })
  const icon = (
    <span className="inline-flex items-center gap-1">
      {shown === 'trina' ? <AiMark place="menu" /> : <Users size={14} aria-hidden className="shrink-0" />}
      {/* a phone's box row has no room for the whole words next to the model and the mic: a short word ("트리나" or
          "사람들") beside the mark */}
      <span className="whitespace-nowrap max-sm:hidden">{where}</span>
      <span className="whitespace-nowrap sm:hidden" data-testid="address-switch-short">{short}</span>
      {reply && <span className="whitespace-nowrap text-faint max-sm:hidden">· {t('chat.group.replyMark')}</span>}
      <ChevronDown size={13} aria-hidden className="shrink-0 text-faint" />
    </span>
  )
  return (
    <MenuButton
      label={name}
      tip={name}
      bare
      startAligned
      className="relative shrink-0"
      icon={icon}
      buttonClassName={clsx('touch-hit inline-flex h-8 items-center rounded-full border px-2.5 text-sm font-medium transition max-md:min-h-11', shown === 'trina' ? 'border-accent/40 bg-accent-soft text-accent-text hover:bg-accent-soft/80' : 'border-line bg-surface text-ink hover:bg-hover')}
      testId="address-switch"
      items={[
        { label: t('chat.group.toAi', { ai }), icon: <AiMark place="menu" />, checked: shown === 'trina', onSelect: () => onSide('trina'), testId: 'address-trina' },
        { label: t('chat.group.toPeople'), icon: <Users size={14} aria-hidden />, checked: shown === 'people', onSelect: () => onSide('people'), testId: 'address-people' },
      ]}
    />
  )
}

/** "Ask Trina" under my fresh people message: sends my words to her, the message quoted */
export function AskAiChip({ onAsk }: { onAsk: () => void }) {
  const t = useT()
  const ai = aiName(t)
  return (
    <div className="-mt-2 flex justify-end">
      <button type="button" onClick={onAsk} title={t('chat.group.askAiHint', { ai })} className="touch-hit inline-flex h-8 items-center gap-1 rounded-full border border-line bg-surface px-3 text-xs font-medium text-ink shadow-sm hover:bg-hover max-md:min-h-11" data-testid="ask-ai-chip">
        <AiMark place="menu" />
        {t('chat.group.askAi', { ai })}
      </button>
    </div>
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

/** A people message. `mine`: on the right; else on the left under its writer's face and name. `readBy`: "Read by N" on
 * my newest one. `onReply`: 답장; `onJump`: a tap on its quote. */
export function PeopleMessageView({ p, chatId, mine, readBy, mentioned, people = [], meId, onReply, onJump }: {
  p: ViewPeople
  chatId: string
  mine: boolean
  readBy?: number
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
  const press = useMessagePress(!p.local && !editing && !p.deleted)
  const store = usePeopleMessages.getState()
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
  const [reply, ...rest] = actions[0]?.id === 'reply' ? actions : [null, ...actions]
  const side = mine ? 'items-end' : 'items-start'
  // its photos and files (a file from someone's computer I may not open is never sent to me: the server leaves it out)
  const files = p.deleted ? [] : (p.attachments ?? []).filter((a) => !(a.unavailable && a.source !== 'team'))
  // the words' bubble: not for a photo or a file sent alone (nothing to put in it), unless it quotes a message
  const bubble = !!p.content || !!p.replyTo || !files.length
  return (
    <div className={clsx('group flex min-w-0 flex-col gap-2', side, press.box)} data-testid="people-message" data-message-id={p.id} data-mine={mine ? '' : undefined} data-deleted={p.deleted ? '' : undefined} {...press.bind}>
      <GroupHead author={p.author} at={p.createdAt} mine={mine} />
      {files.length > 0 && (
        <div className={clsx('flex max-w-[85%] flex-wrap items-end gap-2', mine ? 'justify-end' : 'justify-start', p.local && 'opacity-70')} data-testid="people-attachments">
          {files.map((a) => <AttachmentView key={a.id} a={a} align={mine ? 'end' : 'start'} chatId={chatId} />)}
        </div>
      )}
      {(p.deleted || editing || bubble || mine || !!p.editedAt) && (
      <div className={clsx('flex max-w-[85%] min-w-0 items-end gap-1.5 sm:max-w-[80%]', mine && 'flex-row-reverse')}>
        {p.deleted ? (
          <p className="rounded-[1.125rem] border border-dashed border-line px-3.5 py-2 text-sm text-faint italic" data-testid="people-deleted">{t('rooms.deleted')}</p>
        ) : editing ? (
          <form className="w-[min(36rem,80vw)] rounded-2xl border border-field-border bg-surface p-2" onSubmit={(e) => { e.preventDefault(); void save() }}>
            <textarea ref={editRef} aria-label={t('chat.editMessage')} className={clsx(inputCls, 'h-auto max-h-[min(24rem,50dvh)] min-h-16 resize-none overflow-y-auto border-0 py-2 focus:ring-0!')} value={draft} onChange={(e) => setDraft(e.target.value)} autoFocus data-testid="people-edit-input"
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setEditing(false) } else if (enterSends(e)) { e.preventDefault(); void save() } }} />
            <div className="flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(false)}>{t('common.cancel')}</Button>
              <Button size="sm" variant="primary" type="submit" disabled={!draft.trim() || saving} data-testid="people-edit-save">{t('common.save')}</Button>
            </div>
          </form>
        ) : bubble ? (
          <div className={clsx('min-w-0 rounded-[1.125rem] px-3.5 py-2.5 text-reading leading-reading', mine ? 'bg-bubble' : 'bg-subtle', p.local && 'opacity-70')} data-testid="people-text">
            {p.replyTo && <QuoteBlock q={p.replyTo} onJump={onJump} className={p.content ? 'mb-1.5' : undefined} />}
            {p.content && <p className="break-words whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionedText text={p.content} mentioned={mentioned} meId={meId} /></p>}
          </div>
        ) : null}
        {/* beside the bubble, toward the middle: my time and "read by N"; "(edited)". (Someone else's photo or file sent
            alone has no row: its time is in the head) */}
        {!editing && !p.deleted && (
          <span className={clsx('flex shrink-0 flex-col pb-0.5 text-micro leading-4 text-faint tabular-nums', mine ? 'items-end' : 'items-start')}>
            {mine && readBy !== undefined && readBy > 0 && <span className="font-medium text-accent-text" data-testid="people-read-by">{t('chat.group.readBy', { n: readBy })}</span>}
            {p.editedAt && <span data-testid="people-edited">{t('rooms.edited')}</span>}
            {mine && !p.local && <time dateTime={p.createdAt}>{formatTime(p.createdAt, locale)}</time>}
          </span>
        )}
      </div>
      )}
      {p.local?.state === 'sending' && (
        <span className="flex items-center gap-1 text-xs text-faint" role="status"><Loader2 size={12} className="animate-spin" aria-hidden /> {t('chat.sending')}</span>
      )}
      {p.local?.state === 'failed' && (
        <span className="flex flex-wrap items-center justify-end gap-2 text-xs text-danger" role="alert" data-testid="people-send-failed">
          <AlertTriangle size={13} aria-hidden /> {t('chat.notSent')}
          {p.local.error && <span className="basis-full text-right">{p.local.error}</span>}
          <button type="button" className="font-medium underline" onClick={() => void store.sendAgain(chatId, p.local!.clientId)}>{t('chat.sendAgain')}</button>
          <button type="button" className="text-faint underline" onClick={() => store.dropLocal(chatId, p.local!.clientId)}>{t('common.delete')}</button>
        </span>
      )}
      {actions.length > 0 && (
        <div className={clsx('flex items-center gap-1 select-none', ON_HOVER, IN_SHEET)} data-testid="people-actions">
          {reply && <ReplyButton label={reply.label} onClick={(reply as { run: () => void }).run} testId="people-reply" />}
          {rest.length > 0 && <MoreMenu actions={rest as MessageAction[]} testId="people-more" />}
        </div>
      )}
      <MessageActionSheet signal={press.signal} actions={actions} testId="people-sheet" />
    </div>
  )
}

/** 답장 as a word with its arrow (the most used action of a group chat's message, as in the mockup) */
export function ReplyButton({ label, onClick, testId }: { label: string; onClick: () => void; testId: string }) {
  return (
    <button type="button" onClick={onClick} className="touch-hit inline-flex h-7 items-center gap-1 rounded-md px-1.5 text-xs font-medium text-muted hover:bg-hover hover:text-ink" data-testid={testId} data-action="reply">
      <ActionIcon id="reply" size={13} />
      {label}
    </button>
  )
}

/** ⋯ with the rest of a message's actions (a computer; a phone has them in the long-press sheet) */
export function MoreMenu({ actions, testId }: { actions: readonly MessageAction[]; testId: string }) {
  const t = useT()
  const items = useActionItems(actions)
  return <MenuButton label={t('common.more')} items={items} testId={testId} buttonClassName="touch-hit size-7 p-0!" />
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

/** keeps a value fresh for a minute's timer (the Ask chip): re-renders when `until` passes */
export function useTick(until: number | null) {
  const [, setN] = useState(0)
  useEffect(() => {
    if (!until) return
    const ms = until - Date.now()
    if (ms <= 0) return
    const id = setTimeout(() => setN((n) => n + 1), ms + 50)
    return () => clearTimeout(id)
  }, [until])
}
