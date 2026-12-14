// Messages waiting for the running answer to end (kept and sent by the server, store/sendQueue.ts), under the
// conversation: each one can be edited or taken back; a stopped or failed answer pauses them with "Send now". The status line is a polite live
// region, so a screen reader hears "waiting" and "paused" without the focus moving. A shared chat: a file from the
// computer in a waiting message keeps the line saying where it was saved and who can see it, and one quiet line says how
// many other people have messages waiting (never whose or what: docs/decisions/20261118-shared-chat-queued-sends.md).
import clsx from 'clsx'
import { Clock, FileText, FolderOpen, Pencil, X } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { useT } from '../../i18n'
import type { QueuedMessage, ReplyQuote } from '@mycel/shared/api'
import { useSendQueue } from '../../store/sendQueue'
import { Button, IconButton, inputCls, useAnnounce } from '../ui'
import { SecretWarning, useSecretHold } from './SecretWarning'
import { WithRoomRefs } from './RoomRefMenu'
import { fromWire, toWire } from '../../lib/roomRefs'
import { SharedQueuedLine } from './ComposerFiles'
import { UserText } from './Messages'
import { capBlankLines } from '../../lib/blankLines'
import { enterSends } from '../composer/keys'
import { QuoteBlock } from './GroupChat'
import { AiMark } from '../rooms/AiFace'
import { MentionedText } from '../rooms/MessageText'

/** a shared chat: who sees the files (as the line under the box counts them), and how many other people have messages waiting */
/** `group`: a shared chat drawn as a group chat (docs/decisions/20261210-shared-chat-group-chat.md): each waiting
 * message says "✦ To Trina · Waiting · N" (its place in my line), and others' line "N people waiting" */
export interface QueueShared {
  audience: number; kind?: 'project' | 'people'; othersWaiting: number; group?: boolean
  /** a group chat: the quote of the message a waiting reply quotes (null: not on screen; the row says "답장" alone) */
  quoteOf?: (r: NonNullable<QueuedMessage['replyTo']>) => ReplyQuote | null
  /** a group chat: the names of the people a waiting message mentions, and me (my own name lit) */
  mentionedOf?: (ids: readonly string[]) => { id: string; name: string }[]
  meId?: string
}

export default function QueuedMessages({ chatId, onFocusComposer, shared }: { chatId: string; onFocusComposer: () => void; shared?: QueueShared }) {
  const t = useT()
  const announce = useAnnounce()
  const q = useSendQueue((s) => s.queues[chatId])
  const editing = useSendQueue((s) => s.editing[chatId] ?? null)
  const list = useRef<HTMLUListElement>(null)
  // leaving the chat ends an edit in progress, like Cancel: otherwise its messages would not go when the answer ends
  useEffect(() => () => useSendQueue.getState().setEditing(chatId, null), [chatId])
  const others = shared?.othersWaiting ?? 0
  const othersLine = others > 0 && (
    <p role="status" aria-live="polite" className="flex items-center gap-1.5 text-xs text-muted" data-testid="outbox-others">
      <Clock size={12} className="shrink-0" aria-hidden /> {t(shared?.group ? 'chat.group.othersWaiting' : 'outbox.othersWaiting', { n: others })}
    </p>
  )
  if (!q?.items.length) return othersLine ? <div className="flex justify-end">{othersLine}</div> : null
  const { remove, update, setEditing, sendNow } = useSendQueue.getState()

  const status = q.paused === 'stopped' ? t('outbox.pausedStopped')
    // a send the server could not make says why (a file no longer there, the AI budget used up)
    : q.paused === 'error' ? (q.error ? t('outbox.pausedErrorWhy', { reason: q.error }) : t('outbox.pausedError'))
    : q.paused === 'away' ? t('outbox.pausedAway')
    : q.items.length > 1 ? t('outbox.waitingMany', { n: q.items.length }) : t('outbox.waitingOne')

  /** After an item went away: focus the next item's "don't send" (or the one before), else the message box. */
  const focusAfterRemove = (index: number) => {
    requestAnimationFrame(() => {
      const buttons = [...(list.current?.querySelectorAll<HTMLElement>('[data-testid="outbox-remove"]') ?? [])]
      const next = buttons[Math.min(index, buttons.length - 1)]
      if (next) next.focus()
      else onFocusComposer()
    })
  }

  return (
    <section aria-label={t('outbox.label')} className="flex flex-col items-end gap-2" data-testid="outbox" data-paused={q.paused ?? undefined}>
      <ul ref={list} className="flex w-full flex-col items-end gap-2">
        {q.items.map((it, i) => (
          <QueuedItem
            key={it.id}
            item={it}
            place={i + 1}
            shared={shared}
            editing={editing === it.id}
            onEdit={() => setEditing(chatId, it.id)}
            onCancelEdit={() => setEditing(chatId, null)}
            onSave={(content) => {
              update(chatId, it.id, content)
              setEditing(chatId, null)
            }}
            onRemove={() => {
              remove(chatId, it.id)
              announce(t('outbox.removed'))
              focusAfterRemove(i)
            }}
          />
        ))}
      </ul>
      <div className="flex flex-wrap items-center justify-end gap-x-3 gap-y-1">
        {othersLine}
        <p role="status" aria-live="polite" className="flex items-center gap-1.5 text-xs text-muted" data-testid="outbox-status">
          <Clock size={12} className="shrink-0" aria-hidden /> {status}
        </p>
        {q.paused && (
          <Button
            size="sm"
            variant="primary"
            disabled={!!editing}
            onClick={() => {
              sendNow(chatId)
              onFocusComposer()
            }}
            data-testid="outbox-send-now"
          >
            {t('outbox.sendNow')}
          </Button>
        )}
      </div>
    </section>
  )
}

function QueuedItem({ item, place, shared, editing, onEdit, onCancelEdit, onSave, onRemove }: { item: QueuedMessage; place: number; shared?: QueueShared; editing: boolean; onEdit: () => void; onCancelEdit: () => void; onSave: (content: string) => void; onRemove: () => void }) {
  const t = useT()
  // "#" room tokens: "#<title>" in the box, kept with their rooms when saved (lib/roomRefs.ts)
  const [draft, setDraft] = useState(() => fromWire(item.content).text)
  const row = useRef<HTMLLIElement>(null)
  const backToEdit = () => requestAnimationFrame(() => row.current?.querySelector<HTMLElement>('[data-testid="outbox-edit"]')?.focus())
  const canSave = draft.trim().length > 0 || item.attachments.length > 0
  /** the edited text looks like a key: saving it waits for "Send anyway" (SecretWarning); it goes when the answer ends */
  const secret = useSecretHold(draft)
  const save = () => {
    onSave(toWire(draft, fromWire(item.content).picked))
    backToEdit()
  }
  const cancel = () => {
    secret.release()
    setDraft(fromWire(item.content).text)
    onCancelEdit()
    backToEdit()
  }
  return (
    <li ref={row} className="flex w-full max-w-[85%] flex-col items-end gap-1.5 sm:max-w-[80%]" data-testid="outbox-item" data-item-id={item.id}>
      {/* a group chat: its place in my line for Trina (the orange "@Trina" in it says who it is for: no "To Trina" tag,
          docs/decisions/20261210-group-chat-rooms-look.md) */}
      {shared?.group && (
        <span className="flex items-center gap-1.5 text-xs text-muted" data-testid="outbox-group-tag">
          <AiMark place="menu" />
          <span className="tabular-nums">{t('chat.group.waiting', { n: place })}</span>
        </span>
      )}
      {item.attachments.length > 0 && (
        <span className="flex flex-wrap justify-end gap-1.5">
          {item.attachments.map((a) => (
            <span key={a.id} className="inline-flex max-w-[220px] items-center gap-1.5 rounded-lg border border-dashed border-line px-2 py-1 text-xs text-muted">
              {a.source === 'team' ? <FolderOpen size={12} className="shrink-0" aria-hidden /> : <FileText size={12} className="shrink-0" aria-hidden />}
              <span className="truncate">{a.name || t('attach.unavailable')}</span>
            </span>
          ))}
        </span>
      )}
      {shared && <SharedQueuedLine attachments={item.attachments} audience={shared.audience} kind={shared.kind} className="text-right" />}
      {editing ? (
        <form
          className="w-full rounded-2xl border border-field-border bg-surface p-2 has-[textarea:focus]:border-accent has-[textarea:focus]:ring-1 has-[textarea:focus]:ring-accent"
          onSubmit={(e) => {
            e.preventDefault()
            if (!canSave || !secret.pass()) return
            save()
          }}
        >
          {/* the form draws the field's edge and focus; `!`: inputCls's own focus ring is emitted after ring-0 and would win */}
          <textarea
            aria-label={t('outbox.edit')}
            className={clsx(inputCls, 'h-auto min-h-20 resize-y border-0 py-2 focus:ring-0!')}
            value={draft}
            autoFocus
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.preventDefault()
                e.stopPropagation()
                cancel()
              } else if (enterSends(e)) {
                e.preventDefault()
                e.currentTarget.form?.requestSubmit()
              }
            }}
            data-testid="outbox-edit-input"
          />
          {secret.held && (
            <SecretWarning
              onSendAnyway={() => {
                secret.release()
                save()
              }}
              onEdit={() => {
                secret.release()
                row.current?.querySelector<HTMLElement>('[data-testid="outbox-edit-input"]')?.focus()
              }}
            />
          )}
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={cancel}>
              {t('common.cancel')}
            </Button>
            <Button size="sm" variant="primary" type="submit" disabled={!canSave} data-testid="outbox-save">
              {t('common.save')}
            </Button>
          </div>
        </form>
      ) : (
        (item.content || item.lead) && (
          <div className="max-w-full min-w-0 rounded-3xl border border-dashed border-line-strong bg-surface px-4 py-2.5 text-reading leading-7 text-muted max-md:leading-reading" data-testid="outbox-text">
            {/* a side chat's thread line or quoted message: on top, as the bubble will show it once it is sent */}
            {/* a group chat's reply: the quote on top, as the bubble will show it once it is sent */}
            {shared?.group && item.replyTo && (
              <QuoteBlock className="mb-1.5" q={shared.quoteOf?.(item.replyTo) ?? { kind: item.replyTo.kind, id: item.replyTo.id, author: null, text: t('chat.group.reply') }} />
            )}
            {item.lead ? (
              <UserText content={`${item.lead}\n\n${item.content}`} clamp quotes />
            ) : shared?.group && item.mentions?.length && shared.mentionedOf ? (
              <div className="line-clamp-[8] whitespace-pre-wrap [overflow-wrap:anywhere]"><MentionedText text={capBlankLines(item.content)} mentioned={shared.mentionedOf(item.mentions)} meId={shared.meId ?? null} /></div>
            ) : (
              <div className="line-clamp-[8] whitespace-pre-wrap [overflow-wrap:anywhere]"><WithRoomRefs text={capBlankLines(item.content)} /></div>
            )}
          </div>
        )
      )}
      {!editing && (
        <span className="flex items-center gap-1">
          <IconButton
            label={t('outbox.edit')}
            onClick={() => {
              setDraft(fromWire(item.content).text)
              onEdit()
            }}
            data-testid="outbox-edit"
          >
            <Pencil size={13} />
          </IconButton>
          <IconButton label={t('outbox.remove')} onClick={onRemove} data-testid="outbox-remove">
            <X size={14} />
          </IconButton>
        </span>
      )}
    </li>
  )
}
