// "@" in a shared chat's main box (docs/decisions/20261210-main-box-mentions.md): typing "@" and the start of a name
// lists who may be mentioned here: Trina first ("@트리나" anywhere asks her: shared/src/chat-send-route.ts), then the
// people who see the chat now (GET /api/chats/:id/mention-people; never me). Arrow keys move, Enter or Tab picks, Esc
// closes, as in a room's box (rooms/useMentionMenu.tsx, whose list this draws alike). Picking writes "@name ". The box
// keeps plain text (the AI chat's box draws its "#" room tokens itself): what is sent mentions the people of the list
// whose "@name" is in the text (lib/groupChat.ts mentionIds); the server keeps only people who see the chat. An "@name"
// of anyone else stays plain text, and only the sender is told (pages/Chat.tsx).
// A comment box (`everyone`: docs/decisions/20261221-comment-mention-everyone.md) also lists the rooms' "@전체" (the same
// row, word and hint as rooms/useMentionMenu.tsx): first for a bare "@", after the people once something is typed; the
// send then mentions everyone who sees the chat (Comments.tsx mentionsAllIn).
import clsx from 'clsx'
import { Users } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import type { UserRef } from '@mycel/shared/api'
import { useT } from '../../i18n'
import { ALL_MENTION_ID, allMatches, insertMention, matchMembers, mentionAt } from '../../lib/rooms'
import { aiName } from '../../lib/tabs'
import { useOverlayEntry } from '../../lib/backCloses'
import { usePeople } from '../../store/people'
import { Avatar } from '../Avatar'
import { GuestTagFor } from '../GuestTag'
import { AiMark } from '../rooms/AiFace'
import { MENTION_ALL_WORDS } from '../rooms/useMentionMenu'
import { scrollToShow } from './SkillMenu'

const NO_WORDS: readonly string[] = []

/** Trina's row in the list (no person has this id) */
export const AI_MENTION_ID = '@ai'

/** The "@name"s in the box that stand out as tokens (QA 12-10, item 9: as a room's box draws them, components/
 * TokenTextarea.tsx): each "@<name>" of `names` (Trina's and the people's who see the chat) where a mention may start
 * (the text's start or after a space) and the name ends (no ASCII letter or digit right after: "@Bob" in "@Bobby" is
 * none; a Korean particle after "@트리나" is outside the token), the longest name first, never overlapping. */
export function chatMentionTokens(text: string, names: readonly { name: string; kind: 'ai' | 'person' | 'all' }[]): { start: number; end: number; kind: string }[] {
  const out: { start: number; end: number; kind: string }[] = []
  const sorted = [...names].filter((n) => n.name).sort((a, b) => b.name.length - a.name.length)
  const low = text.toLocaleLowerCase()
  for (const n of sorted) {
    const needle = `@${n.name.toLocaleLowerCase()}`
    for (let at = low.indexOf(needle); at >= 0; at = low.indexOf(needle, at + 1)) {
      const end = at + needle.length
      if (at > 0 && !/\s/.test(text[at - 1]!)) continue
      if (end < text.length && /[A-Za-z0-9_]/.test(text[end]!)) continue
      if (out.some((r) => at < r.end && end > r.start)) continue
      out.push({ start: at, end, kind: n.kind })
    }
  }
  return out.sort((a, b) => a.start - b.start)
}

/** How many people "@전체" tells in a comment box, or 0 where it is not offered: only a comment box the server said I
 * may use it in (ComposerGroup.everyone), with 2+ other people who see the chat. */
export function everyoneCount(group: { people: readonly { id: string }[]; meId: string; comment?: boolean; everyone?: boolean } | undefined): number {
  if (!group?.comment || !group.everyone) return 0
  const n = group.people.filter((p) => p.id !== group.meId).length
  return n >= 2 ? n : 0
}

/** `everyone`: the box offers "@전체", which tells this many people (0 or absent: not offered) */
export function useChatMentionMenu({ text, setText, input, people, meId, enabled, ai: callable = true, everyone = 0 }: { text: string; setText: (s: string) => void; input: RefObject<HTMLTextAreaElement | null>; people: readonly UserRef[]; meId: string; enabled: boolean; ai?: boolean; everyone?: number }) {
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
  const allName = t('rooms.mentionAll')
  const allWords = everyone > 0 ? MENTION_ALL_WORDS : NO_WORDS
  const names = [ai, ...shown.map((p) => p.name), ...allWords]
  const at = useMemo(() => (enabled && caret !== null ? mentionAt(text, caret, names) : null), [enabled, text, caret, names.join('\n')]) // eslint-disable-line react-hooks/exhaustive-deps
  const hitsFor = (a: { query: string } | null) => {
    if (!a || closedFor === text) return []
    const q = a.query.toLowerCase()
    // (a guest whose AI is off: no Trina to call)
    const trina = callable && (!q || ai.toLowerCase().startsWith(q)) ? [{ id: AI_MENTION_ID, name: ai }] : []
    const all = everyone > 0 && allMatches(a.query, MENTION_ALL_WORDS) ? [{ id: ALL_MENTION_ID, name: allName }] : []
    // "@전체" first for a bare "@"; once something is typed, after the people it fits (as a room's box)
    return a.query ? [...trina, ...matchMembers(shown, a.query, meId), ...all] : [...trina, ...all, ...matchMembers(shown, a.query, meId)]
  }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const hits = useMemo(() => hitsFor(at), [at, closedFor, text, ai, shown, meId, callable, everyone, allName])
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
  const pick = (u: { name: string }, here: { at: { start: number } | null; caret: number | null } = { at, caret }) => {
    if (!here.at || here.caret === null) return
    const next = insertMention(text, here.at.start, here.caret, u.name)
    setText(next.text)
    setCaret(next.caret)
    caretNext.current = next.caret
  }
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return false
    // Enter right after "@" (faster than the caret was followed, QA 12-10: a bare "@" was sent): the list as the caret
    // stands now; it picks, never sends
    if (!open && e.key === 'Enter' && !e.shiftKey && enabled) {
      const c = input.current?.selectionStart ?? null
      const now = c === null ? null : mentionAt(text, c, names)
      const list = hitsFor(now)
      if (!now || !list.length) return false
      e.preventDefault()
      pick(list[0]!, { at: now, caret: c })
      return true
    }
    if (!open) return false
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
              data-all={u.id === ALL_MENTION_ID ? '' : undefined}
            >
              {u.id === ALL_MENTION_ID ? (
                <>
                  <span aria-hidden className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-accent-soft text-accent-text">
                    <Users size={12} />
                  </span>
                  <span className="truncate font-medium text-ink">{u.name}</span>
                  <span className="truncate text-xs text-muted">{t('rooms.mentionAllHint', { n: everyone })}</span>
                </>
              ) : u.id === AI_MENTION_ID ? (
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
  // what stands out in the box: Trina (where she may be called) and the people who see the chat
  const tokens = useMemo(() => (enabled ? chatMentionTokens(text, [...(callable ? [{ name: ai, kind: 'ai' as const }] : []), ...shown.map((p) => ({ name: p.name, kind: 'person' as const })), ...allWords.map((name) => ({ name, kind: 'all' as const }))]) : []), [enabled, text, callable, ai, shown, allWords])
  return {
    list,
    open,
    onKeyDown,
    track,
    tokens,
    inputProps: {
      'aria-controls': open ? `${id}-list` : undefined,
      'aria-activedescendant': open ? optionId(active) : undefined,
    },
    reset: () => setClosedFor(null),
  }
}
