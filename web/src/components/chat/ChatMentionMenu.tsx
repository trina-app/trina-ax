// "@" in a shared chat's main box (docs/decisions/20261210-main-box-mentions.md): typing "@" and the start of a name
// lists who may be mentioned here: Trina first ("@트리나" anywhere asks her: shared/src/chat-send-route.ts), then the
// people who see the chat now (GET /api/chats/:id/mention-people; never me). Arrow keys move, Enter or Tab picks, Esc
// closes, as in a room's box (rooms/useMentionMenu.tsx, whose list this draws alike). Picking writes "@name ". The box
// keeps plain text (the AI chat's box draws its "#" room tokens itself): what is sent mentions the people of the list
// whose "@name" is in the text (lib/groupChat.ts mentionIds); the server keeps only people who see the chat. An "@name"
// of anyone else stays plain text, and only the sender is told (pages/Chat.tsx).
import clsx from 'clsx'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { UserRef } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { insertMention, matchMembers, mentionAt } from '../../lib/rooms'
import { aiName } from '../../lib/tabs'
import { useOverlayEntry } from '../../lib/backCloses'
import { usePeople } from '../../store/people'
import { Avatar } from '../Avatar'
import { GuestTagFor } from '../GuestTag'
import { AiMark } from '../rooms/AiFace'
import { scrollToShow } from './SkillMenu'

/** Trina's row in the list (no person has this id) */
export const AI_MENTION_ID = '@ai'

export function useChatMentionMenu({ text, setText, input, people, meId, enabled, ai: callable = true }: { text: string; setText: (s: string) => void; input: RefObject<HTMLTextAreaElement | null>; people: readonly UserRef[]; meId: string; enabled: boolean; ai?: boolean }) {
  const t = useT()
  const id = useId()
  const ai = aiName(t)
  const byId = usePeople((s) => s.byId)
  const [caret, setCaret] = useState<number | null>(null)
  const [active, setActive] = useState(0)
  const [closedFor, setClosedFor] = useState<string | null>(null)
  const caretNext = useRef<number | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const shown = useMemo(() => people.filter((p) => p.id !== meId).map((p) => ({ ...p, name: byId[p.id]?.name || p.name })), [people, byId, meId])
  const at = useMemo(() => (enabled && caret !== null ? mentionAt(text, caret, [ai, ...shown.map((p) => p.name)]) : null), [enabled, text, caret, ai, shown])
  const hits = useMemo(() => {
    if (!at || closedFor === text) return []
    const q = at.query.toLowerCase()
    // (a guest whose AI is off: no Trina to call)
    const trina = callable && (!q || ai.toLowerCase().startsWith(q)) ? [{ id: AI_MENTION_ID, name: ai }] : []
    return [...trina, ...matchMembers(shown, at.query, meId)]
  }, [at, closedFor, text, ai, shown, meId, callable])
  const open = hits.length > 0
  useOverlayEntry(open, () => setClosedFor(text))
  useEffect(() => setActive(0), [at])
  useEffect(() => {
    const list = listRef.current
    const row = list?.children[active] as HTMLElement | undefined
    if (list && row) list.scrollTop = scrollToShow({ top: row.offsetTop, height: row.offsetHeight }, { scrollTop: list.scrollTop, height: list.clientHeight })
  }, [active, hits])
  useLayoutEffect(() => {
    const c = caretNext.current
    const el = input.current
    if (c === null || !el) return
    caretNext.current = null
    el.focus()
    el.setSelectionRange(c, c)
  })
  /** where the caret is now (after typing, a click, the arrow keys) */
  const track = () => setCaret(input.current?.selectionStart ?? null)
  const pick = (u: { name: string }) => {
    if (!at || caret === null) return
    const next = insertMention(text, at.start, caret, u.name)
    setText(next.text)
    setCaret(next.caret)
    caretNext.current = next.caret
  }
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!open || e.nativeEvent.isComposing || e.keyCode === 229) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : hits.length - 1)) % hits.length)
      return true
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault()
      pick(hits[active] ?? hits[0]!)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      setClosedFor(text)
      return true
    }
    return false
  }
  const optionId = (i: number) => `${id}-opt-${i}`
  const list = open ? (
    <div className="px-2 pt-2" data-testid="mention-menu">
      <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label={t('rooms.mentionList')} className="relative max-h-[min(14rem,40dvh)] overflow-y-auto overscroll-contain max-md:max-h-[min(14rem,calc(var(--app-h,100dvh)*0.25))]">
        {hits.map((u, i) => (
          <li key={u.id} id={optionId(i)} role="option" aria-selected={i === active}>
            <button
              type="button"
              tabIndex={-1}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(u)}
              onMouseMove={() => i !== active && setActive(i)}
              className={clsx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm max-md:min-h-11', i === active && 'bg-accent-soft')}
              data-testid="mention-option"
              data-ai={u.id === AI_MENTION_ID ? '' : undefined}
            >
              {u.id === AI_MENTION_ID ? (
                <>
                  <span aria-hidden className="flex size-[22px] shrink-0 items-center justify-center"><AiMark place="menu" /></span>
                  <span className="truncate font-medium text-ink">{u.name}</span>
                  <span className="truncate text-xs text-muted">{t('chat.group.mentionAiHint', { ai })}</span>
                </>
              ) : (
                <>
                  <Avatar user={{ ...u, avatarVersion: byId[u.id]?.avatarVersion }} size={22} />
                  <span className="truncate font-medium text-ink">{u.name}</span>
                  <GuestTagFor userId={u.id} />
                  {byId[u.id]?.title && <span className="truncate text-xs text-muted">{byId[u.id]!.title}</span>}
                </>
              )}
            </button>
          </li>
        ))}
      </ul>
    </div>
  ) : null
  return {
    list,
    open,
    onKeyDown,
    track,
    inputProps: {
      'aria-controls': open ? `${id}-list` : undefined,
      'aria-activedescendant': open ? optionId(active) : undefined,
    },
    reset: () => setClosedFor(null),
  }
}
