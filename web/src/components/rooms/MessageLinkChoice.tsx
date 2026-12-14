// Slack's private-link prompt in a room's box (docs/DECISIONS.md "Message links and their previews",
// docs/decisions/20261214-message-link-share-prompt.md): while the text holds links to room messages, the box asks the
// server once per changed set of links which of them some reader of this room (or thread) cannot see
// (POST …/message-links/audience, after a short pause). Nothing shows while typing. At Send:
//   - links some here cannot see that may be shown: one question for all of them, "Show this message to everyone
//     here?", with the cards as they will be stored, **Show to everyone** (picked: Enter) and **Cancel** (nothing is
//     sent; the text stays as it was, to take the link out);
//   - a link that may not be shown (an AI answer, an app's card, a shared answer, past the first five): the send stops
//     with the reason;
//   - the check still on its way is awaited; a failure (429 included) is tried once more, and a second failure stops the
//     send with Try again. The server refuses the same sends (rooms/service.ts gateLinks), so nothing gets past this box.
// No names, no count.
import { X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API, ApiError, MESSAGE_LINK_CHECK_MAX, MESSAGE_LINK_PREVIEWS_MAX, parseMessageLinks, type MessageLinkAudience } from '@mycel/shared/api'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { Button } from '../ui'
import { Tooltip } from '../Tooltip'
import { MessageLinkCard } from './MessageLinkCard'

type Item = MessageLinkAudience['items'][number]
type Link = { roomId: string; messageId: string }
/** the pause after the last change before the box asks */
export const AUDIENCE_DEBOUNCE_MS = 400
/** how long the answer counts at Send before it is asked again */
export const ANSWER_FRESH_MS = 60_000

/** The message links of `text` the box asks about, in order, each message once: any host and any room (the server
 * reads the ids, and refuses a send it would have to ask about); one more than MESSAGE_LINK_CHECK_MAX tells "too many". */
export function askableLinks(text: string): Link[] {
  if (!text.includes('/rooms/')) return []
  return parseMessageLinks(text).slice(0, MESSAGE_LINK_CHECK_MAX + 1).map((l) => ({ roomId: l.roomId, messageId: l.messageId }))
}

/** The audience answer, tried once more after a failure (a 429 after its Retry-After, at most 3 s; anything else after
 * a second); null when both fail: the send stops. */
export async function askAudience(call: () => Promise<MessageLinkAudience>, wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))): Promise<Item[] | null> {
  try {
    return (await call()).items
  } catch (e) {
    const after = e instanceof ApiError && e.status === 429 ? Math.min(3, Math.max(1, Number(e.body.retryAfter ?? 1) || 1)) : 1
    await wait(after * 1000)
    try {
      return (await call()).items
    } catch {
      return null
    }
  }
}

/** What Send does: `send` (with these snapshots: none, or the ones the person said yes to), `ask` the question,
 * `blocked` (a link that cannot be shown, or too many links), `failed` (the check failed twice). */
export type LinkPlan =
  | { kind: 'send'; share: string[] }
  | { kind: 'ask'; share: string[] }
  | { kind: 'blocked'; why: 'kind' | 'many' | 'tooMany' }
  | { kind: 'failed' }

/** The plan for the box's links from the check's answer (`items`; null: it failed twice). */
export function linkSendPlan(links: readonly Link[], items: readonly Item[] | null): LinkPlan {
  if (!links.length) return { kind: 'send', share: [] }
  if (links.length > MESSAGE_LINK_CHECK_MAX) return { kind: 'blocked', why: 'tooMany' }
  if (items === null) return { kind: 'failed' }
  const present = new Set(links.map((l) => l.messageId))
  const unseen = items.filter((i) => present.has(i.messageId))
  const refused = unseen.find((i) => !i.snapshotAllowed)
  if (refused) return { kind: 'blocked', why: refused.why ?? 'kind' }
  const share = unseen.map((i) => i.messageId)
  return share.length ? { kind: 'ask', share } : { kind: 'send', share: [] }
}

/** The box's check of its links. `check()` gives the answer for the text as it is now (the one already in, the one on
 * its way, or a new one); a failure is not kept, so the next Send asks again. `threadRootId`: who sees the thread reads
 * it (null for a reply that also goes to the room). */
export function useLinkChoice(roomId: string, threadRootId: string | null, text: string) {
  const links = useMemo(() => askableLinks(text), [text])
  const key = links.length && links.length <= MESSAGE_LINK_CHECK_MAX ? `${roomId}|${threadRootId}|${links.map((l) => l.messageId).join(',')}` : ''
  const [done, setDone] = useState<{ key: string; items: Item[]; at: number } | null>(null)
  const flight = useRef<{ key: string; p: Promise<Item[] | null> } | null>(null)
  const linksRef = useRef(links)
  linksRef.current = links
  const run = useCallback((k: string): Promise<Item[] | null> => {
    if (flight.current?.key === k) return flight.current.p
    const ls = linksRef.current
    const p = askAudience(() => api.call(API.roomMessageLinkAudience, { params: { id: roomId }, body: { links: ls, ...(threadRootId ? { threadRootId } : {}) } }))
    flight.current = { key: k, p }
    void p.then((items) => {
      if (flight.current?.key === k) flight.current = null
      if (items) setDone({ key: k, items, at: Date.now() })
    })
    return p
  }, [roomId, threadRootId])
  // asked ahead while typing, so the answer at Send is there at once
  useEffect(() => {
    if (!key || done?.key === key) return
    const timer = setTimeout(() => void run(key), AUDIENCE_DEBOUNCE_MS)
    return () => clearTimeout(timer)
  }, [key, done?.key, run])
  const check = useCallback(async (): Promise<Item[] | null> => {
    if (!key) return []
    // (an answer older than ANSWER_FRESH_MS is asked again: who is here may have changed)
    if (done?.key === key && Date.now() - done.at < ANSWER_FRESH_MS) return done.items
    return run(key)
  }, [key, done, run])
  const items = done?.key === key ? done.items : undefined
  const fresh = !!done && done.key === key && Date.now() - done.at < ANSWER_FRESH_MS
  return { links, items, fresh, check }
}

/** The box's answer at Send (LinkPlan other than send): the question, or why it cannot be sent. */
export function MessageLinkPrompt({ plan, items, onShare, onRetry, onCancel }: { plan: Exclude<LinkPlan, { kind: 'send' }>; items: readonly Item[] | undefined; onShare: () => void; onRetry: () => void; onCancel: () => void }) {
  const t = useT()
  const cards = plan.kind === 'ask' ? (items ?? []).filter((i) => plan.share.includes(i.messageId) && i.preview) : []
  const many = plan.kind === 'ask' && plan.share.length > 1
  const box = useRef<HTMLDivElement>(null)
  // the question takes the focus, on its picked answer (autoFocus): Enter shows the message; Esc goes back to the text
  useEffect(() => { if (plan.kind === 'blocked') box.current?.focus() }, [plan.kind])
  const title = plan.kind === 'ask' ? t(many ? 'rooms.link.shareQuestionMany' : 'rooms.link.shareQuestion') : plan.kind === 'failed' ? t('rooms.link.failedTitle') : t('rooms.link.blockedTitle')
  const why = plan.kind === 'ask'
    ? t(many ? 'rooms.link.shareWhyMany' : 'rooms.link.shareWhy')
    : plan.kind === 'failed'
      ? t('rooms.link.failedWhy')
      : plan.why === 'many' ? t('rooms.link.blockedMany', { n: MESSAGE_LINK_PREVIEWS_MAX }) : plan.why === 'tooMany' ? t('rooms.link.blockedTooMany', { n: MESSAGE_LINK_CHECK_MAX }) : t('rooms.link.blockedKind')
  return (
    <div
      ref={box}
      tabIndex={-1}
      role="alertdialog"
      aria-labelledby="message-link-prompt-q"
      aria-describedby="message-link-prompt-why"
      onKeyDown={(e) => {
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }}
      className="relative mx-3 mt-2.5 rounded-xl border border-accent/40 bg-accent-soft/40 p-3 outline-none max-md:mx-2"
      data-testid="message-link-prompt"
      data-kind={plan.kind}
    >
      <Tooltip label={t('common.close')}>
        <button type="button" onClick={onCancel} aria-label={t('common.close')} className="absolute top-2 right-2 rounded-md p-1 text-faint hover:bg-hover hover:text-ink" data-testid="message-link-prompt-close">
          <X size={14} aria-hidden />
        </button>
      </Tooltip>
      <p id="message-link-prompt-q" className="pr-7 text-sm font-semibold text-ink">{title}</p>
      <p id="message-link-prompt-why" className="mt-0.5 pr-7 text-xs text-muted">{why}</p>
      {cards.length > 0 && (
        <div className="scroll-thin mt-2 max-h-64 space-y-1.5 overflow-y-auto max-md:max-h-44" data-testid="message-link-prompt-cards">
          {cards.map((i) => <div key={i.messageId} className="max-w-xl" data-testid="message-link-choice-card"><MessageLinkCard p={i.preview!} nested={[]} still /></div>)}
        </div>
      )}
      {plan.kind !== 'blocked' && (
        <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5 max-md:flex-col-reverse max-md:items-stretch">
          <Button size="sm" variant="ghost" onClick={onCancel} data-testid="message-link-cancel">{t('common.cancel')}</Button>
          {plan.kind === 'ask' ? (
            <Button size="sm" variant="primary" onClick={onShare} autoFocus data-testid="message-link-show">{t('rooms.link.shareAll')}</Button>
          ) : (
            <Button size="sm" variant="primary" onClick={onRetry} autoFocus data-testid="message-link-retry">{t('common.retry')}</Button>
          )}
        </div>
      )}
    </div>
  )
}
