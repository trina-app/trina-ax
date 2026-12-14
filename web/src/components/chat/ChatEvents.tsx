// Who changed a chat's people, between its messages (docs/decisions/20261122-shared-chat-leave-and-lost-notices.md, QA
// TC-7289): "{actor} added {names}", "{actor} removed {names}", "{actor} left", and who restored a file's version ("{actor}
// restored {file} to version {n}", QA TC-v1c-01), in the rooms' event style (a quiet centred line). Read with the chat's audience (GET /api/chats/:id/audience `events`) for a chat shared with people, again
// whenever how many see it or how many messages it has changes.
import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import type { ChatAudience } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { formatDateTime } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { labeledPath } from '@mycel/shared'
import { useMe } from '../../store/session'

export type AudienceEvent = NonNullable<ChatAudience['events']>[number]

/** The chat's lines, oldest first ([] while not read, for a chat not shared with people, or when the read fails). `key`:
 * read again when it changes (the chat's count of people). */
export function useAudienceEvents(chatId: string | null, key: unknown): AudienceEvent[] {
  const [events, setEvents] = useState<AudienceEvent[]>([])
  // (another chat's lines never stay on screen while this one's are read; the same chat's stay while they are read
  // again, so they do not blink on every change)
  useEffect(() => { setEvents([]) }, [chatId])
  useEffect(() => {
    if (!chatId) return
    let live = true
    // (the lines only: not the files list the Share dialog reads, files=0)
    api.call(API.getChatAudience, { params: { id: chatId }, query: { files: '0' } }).then((a) => { if (live) setEvents(a.events ?? []) }, () => {})
    return () => { live = false }
  }, [chatId, key])
  return events
}

/** The lines that fall after `after` (exclusive; null: from the start) and up to `until` (inclusive; null: to the end). */
export function eventsBetween(events: readonly AudienceEvent[], after: string | null, until: string | null): AudienceEvent[] {
  return events.filter((e) => (after === null || e.at > after) && (until === null || e.at <= until))
}

export function ChatEventLine({ e }: { e: AudienceEvent }) {
  const t = useT()
  const locale = useLocale()
  const me = useMe()?.user.id ?? null
  const names = e.names.join(t('rooms.nameSep'))
  const text = e.kind === 'left' ? t('chat.event.left', { actor: e.actor })
    // the chat's synced folder moved when it was shared (docs/decisions/20261205-folder-sync-solo.md): its place
    // in the Files screen's words ("Shared › Promo")
    // ("your synced folder" for the person who shared it)
    : e.kind === 'folder' ? t(e.mine ? 'chat.event.folderMine' : 'chat.event.folder', { actor: e.actor, place: labeledPath(e.names[0] ?? '', locale, me, ' › ') })
    // someone restored the chat's synced folder to an earlier point (Files › Version history)
    : e.kind === 'folderRestored' ? t('chat.event.folderRestored', { name: e.actor, time: formatDateTime(e.names[0] ?? e.at, locale) })
    : e.kind === 'restored' ? t('chat.event.restored', { actor: e.actor, file: e.names[0] ?? '', n: e.version ?? 1 })
    : t(e.kind === 'added' ? 'chat.event.added' : 'chat.event.removed', { actor: e.actor, names })
  return <p className="text-center text-xs break-words text-faint" title={formatDateTime(e.at, locale)} data-testid="chat-event" data-kind={e.kind}>{text}</p>
}

/** A chat made by "Continue in a chat only you see" (Chat.forkedFrom, docs/decisions/20261126-chat-fork.md): one quiet
 * row above its copied messages, "Continued from ‹title›", the title a link while I may still open that chat, and at its
 * end "Original chat ›" to the same place (plan 20261209-2334-shared-chat-3c: "새 채팅으로" leads back). Not on a
 * phone (below 768 px, the composer's phone row): the line under the box says the same with the same link (WhoSees.tsx
 * ForkWho) and stays in sight, and on a short continuation both were on one screen, the same words twice (QA after
 * #651). A computer keeps both (the UX review): there the box's line is a small footnote beside the AI notice. */
export function ForkedFromLine({ from }: { from: { title: string; chatId?: string } }) {
  const t = useT()
  const mark = '\u0001'
  const [before = '', after = ''] = t('chat.forkedFrom', { title: mark }).split(mark)
  const title = from.title.trim() || t('chat.untitled')
  return (
    <div className="flex items-center gap-3 rounded-xl border border-line bg-surface px-3 py-2 max-md:hidden" data-testid="chat-forked-from-row">
      <p className="min-w-0 flex-1 text-xs break-words text-muted" data-testid="chat-forked-from">
        {before}
        {from.chatId
          ? <Link to={`/c/${from.chatId}`} className="font-medium text-ink underline decoration-line-strong underline-offset-4 hover:decoration-ink" title={t('chat.forkedFromOpen')} data-testid="chat-forked-from-link">{title}</Link>
          : <span className="font-medium text-ink">{title}</span>}
        {after}
      </p>
      {from.chatId && (
        <Link to={`/c/${from.chatId}`} className="shrink-0 text-xs font-medium whitespace-nowrap text-accent-text hover:underline" data-testid="chat-forked-back">
          {t('chat.forkedBack')}<span aria-hidden className="ml-0.5">›</span>
        </Link>
      )}
    </div>
  )
}
