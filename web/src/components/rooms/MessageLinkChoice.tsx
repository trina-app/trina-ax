// Slack's private-link prompt in a room's box (docs/DECISIONS.md "Message links and their previews",
// docs/decisions/20261214-message-link-share-prompt.md): while the text holds links to room messages, the box asks the
// server once per changed set of links which of them some reader of this room (or thread) cannot see
// (POST …/message-links/audience, after a short pause). Nothing shows while typing. At Send, for such links, one
// question for all of them, "Show this message to everyone here?", with the cards as they will be stored and
// **Show to everyone** (primary: Enter on the question), **Send link only** and **Cancel** (nothing is sent, the text stays). A link
// that cannot be shown (an AI answer, an app's card, a shared answer, past the first five) says so and goes as a link.
// Never skipped: the check still on its way is awaited, an old answer is asked again, a failure (429 included) is tried
// once more, and a second failure asks with Try again. The server refuses a send that skipped the question
// (rooms/service.ts gateLinks; `linkOnly` says it was answered). No names, no count.
import { X } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { API, ApiError, MESSAGE_LINK_CHECK_MAX, MESSAGE_LINK_PREVIEWS_MAX, parseMessageLinks, type MessageLinkAudience } from '@mycel/shared/api'
import { api } from '../../lib/api'
import { useT } from '../../i18n'
import { Button } from '../ui'
import { Tooltip } from '../Tooltip'
import { MessageLinkCard } from './MessageLinkCard'

type Item = MessageLinkAudience['items'][number]
type Link = { roomId: string; messageId: string; rootId?: string }
/** the pause after the last change before the box asks */
export const AUDIENCE_DEBOUNCE_MS = 400
/** how long the answer counts at Send before it is asked again (check() measures it when Send is pressed) */
export const ANSWER_FRESH_MS = 60_000

/** The message links of `text` the box asks about, in order, each message once: any host and any room (the server
 * reads the ids, and refuses a send that skipped the question); one more than MESSAGE_LINK_CHECK_MAX tells "too many". */
export function askableLinks(text: string): Link[] {
  if (!text.includes('/rooms/')) return []
  return parseMessageLinks(text).slice(0, MESSAGE_LINK_CHECK_MAX + 1).map((l) => ({ roomId: l.roomId, messageId: l.messageId, ...(l.rootId ? { rootId: l.rootId } : {}) }))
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

/** What Send does: `send` at once (nothing to ask), `ask` (Show to everyone shares `share`; `note`: some others cannot
 * be shown and go as links), `linkOnly` (nothing can be shown: the reason, then Send link only), `failed` (the check
 * failed twice: Try again, or Send link only). Every answer but Cancel sends with linkOnly. */
export type LinkPlan =
  | { kind: 'send' }
  | { kind: 'ask'; share: string[]; note?: 'kind' | 'many' }
  | { kind: 'linkOnly'; note: 'kind' | 'many' | 'tooMany' }
  | { kind: 'failed' }

/** The plan for the box's links from the check's answer (`items`; null: it failed twice). */
export function linkSendPlan(links: readonly Link[], items: readonly Item[] | null): LinkPlan {
  if (!links.length) return { kind: 'send' }
  if (links.length > MESSAGE_LINK_CHECK_MAX) return { kind: 'linkOnly', note: 'tooMany' }
  if (items === null) return { kind: 'failed' }
  const present = new Set(links.map((l) => l.messageId))
  const unseen = items.filter((i) => present.has(i.messageId))
  const refused = unseen.find((i) => !i.snapshotAllowed)
  const note = refused ? refused.why ?? 'kind' : undefined
  const share = unseen.filter((i) => i.snapshotAllowed).map((i) => i.messageId)
  if (share.length) return { kind: 'ask', share, ...(note ? { note } : {}) }
  return note ? { kind: 'linkOnly', note } : { kind: 'send' }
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
    const ls = linksRef.current.map((l) => ({ roomId: l.roomId, messageId: l.messageId, ...(l.rootId ? { rootId: l.rootId } : {}) }))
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
  // after a send (the server may have refused it: someone new here since): the next Send asks the server again
  const invalidate = useCallback(() => setDone(null), [])
  return { links, items, check, invalidate }
}

/** a press of the picked answer this soon after the question shows is not an answer (the Enter that sent, held or
 * pressed twice, must not show a private message to everyone) */
export const PROMPT_ARM_MS = 400

/** The box's question at Send (LinkPlan other than send). */
export function MessageLinkPrompt({ plan, items, onShare, onLinkOnly, onRetry, onCancel }: { plan: Exclude<LinkPlan, { kind: 'send' }>; items: readonly Item[] | undefined; onShare: () => void; onLinkOnly: () => void; onRetry: () => void; onCancel: () => void }) {
  const t = useT()
  const cards = plan.kind === 'ask' ? (items ?? []).filter((i) => plan.share.includes(i.messageId) && i.preview) : []
  const many = plan.kind === 'ask' && plan.share.length > 1
  const shownAt = useRef(0)
  useEffect(() => { shownAt.current = Date.now() }, [plan])
  const armed = (f: () => void) => () => { if (Date.now() - shownAt.current >= PROMPT_ARM_MS) f() }
  const title = plan.kind === 'ask' ? t(many ? 'rooms.link.shareQuestionMany' : 'rooms.link.shareQuestion') : plan.kind === 'failed' ? t('rooms.link.failedTitle') : plan.note === 'tooMany' ? t('rooms.link.tooManyTitle') : t('rooms.link.cannotShowTitle')
  const why = plan.kind === 'ask' ? t(many ? 'rooms.link.shareWhyMany' : 'rooms.link.shareWhy') : plan.kind === 'failed' ? t('rooms.link.failedWhy') : null
  const note = plan.kind === 'ask' || plan.kind === 'linkOnly' ? plan.note : undefined
  const noteText = note === 'many' ? t('rooms.link.noteMany', { n: MESSAGE_LINK_PREVIEWS_MAX }) : note === 'tooMany' ? t('rooms.link.noteTooMany', { n: MESSAGE_LINK_CHECK_MAX }) : note === 'kind' ? t('rooms.link.noteKind') : null
  // the focus is on the question itself, not on a button: Enter there gives the picked answer (not a held Enter, not
  // within PROMPT_ARM_MS); Space or the next words typed answer nothing
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => { box.current?.focus() }, [plan.kind])
  const primary = plan.kind === 'ask' ? onShare : plan.kind === 'failed' ? onRetry : onLinkOnly
  return (
    <div
      ref={box}
      tabIndex={-1}
      role="alertdialog"
      aria-labelledby="message-link-prompt-q"
      aria-describedby="message-link-prompt-why"
      onKeyDown={(e) => {
        if (e.key === 'Enter' && e.target === e.currentTarget) {
          e.preventDefault()
          if (!e.repeat) armed(primary)()
          return
        }
        if (e.key !== 'Escape') return
        e.preventDefault()
        e.stopPropagation()
        onCancel()
      }}
      className="relative mx-3 mt-2.5 rounded-xl border border-accent/40 bg-accent-soft/40 p-3 outline-none focus-visible:ring-2 focus-visible:ring-accent/40 max-md:mx-2"
      data-testid="message-link-prompt"
      data-kind={plan.kind}
    >
      <Tooltip label={t('common.close')}>
        <button type="button" onClick={onCancel} aria-label={t('common.close')} className="absolute top-2 right-2 rounded-md p-1 text-faint hover:bg-hover hover:text-ink" data-testid="message-link-prompt-close">
          <X size={14} aria-hidden />
        </button>
      </Tooltip>
      <p id="message-link-prompt-q" className="pr-7 text-sm font-semibold text-ink">{title}</p>
      <div id="message-link-prompt-why" className="pr-7">
        {why && <p className="mt-0.5 text-xs text-muted">{why}</p>}
        {noteText && <p className="mt-0.5 text-xs text-muted" data-testid="message-link-note">{noteText}</p>}
      </div>
      {cards.length > 0 && (
        <div className="scroll-thin mt-2 max-h-64 space-y-1.5 overflow-y-auto max-md:max-h-44" data-testid="message-link-prompt-cards">
          {cards.map((i) => <div key={i.messageId} className="max-w-xl" data-testid="message-link-choice-card"><MessageLinkCard p={i.preview!} nested={[]} still /></div>)}
        </div>
      )}
      <div className="mt-2.5 flex flex-wrap items-center justify-end gap-1.5 max-md:flex-col-reverse max-md:items-stretch">
        <Button size="sm" variant="ghost" onClick={onCancel} data-testid="message-link-cancel">{t('common.cancel')}</Button>
        {plan.kind === 'linkOnly' ? (
          <Button size="sm" variant="primary" onClick={armed(onLinkOnly)} data-testid="message-link-only">{t('rooms.link.linkOnly')}</Button>
        ) : (
          <Button size="sm" variant="secondary" onClick={armed(onLinkOnly)} data-testid="message-link-only">{t('rooms.link.linkOnly')}</Button>
        )}
        {plan.kind === 'ask' && <Button size="sm" variant="primary" onClick={armed(onShare)} data-testid="message-link-show">{t('rooms.link.shareAll')}</Button>}
        {plan.kind === 'failed' && <Button size="sm" variant="primary" onClick={onRetry} data-testid="message-link-retry">{t('common.retry')}</Button>}
      </div>
    </div>
  )
}
