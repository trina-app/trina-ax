// "/" in a room's message box (lib/roomCommands.ts; docs/decisions/20261214-room-slash-invite.md): typing "/" at the
// start of an empty box lists the commands the box may run here, with what each does, in the "@" list's look; arrow
// keys move, Enter or Tab picks, Esc closes (Back on a phone too). Picking "/invite" writes "/invite @" so the "@" list
// opens at once with the people who can be added. A box where no command may run lists nothing: "/" is just text.
import clsx from 'clsx'
import { UserPlus } from 'lucide-react'
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react'
import { useT } from '../../i18n'
import { useOverlayEntry } from '../../lib/backCloses'
import { matchCommands, slashQuery, type RoomCommand } from '../../lib/roomCommands'

export function useSlashMenu({ text, setText, input, offered, afterPick }: { text: string; setText: (s: string) => void; input: RefObject<HTMLTextAreaElement | null>; offered: readonly RoomCommand[]; afterPick?: () => void }) {
  const t = useT()
  const id = useId()
  const [active, setActive] = useState(0)
  const [closedFor, setClosedFor] = useState<string | null>(null)
  const caretNext = useRef<number | null>(null)
  const query = slashQuery(text, null)
  const hits = useMemo(() => (query === null || closedFor === text ? [] : matchCommands(query, offered)), [query, closedFor, text, offered])
  const open = hits.length > 0
  useOverlayEntry(open, () => setClosedFor(text))
  useEffect(() => setActive(0), [query])
  // the caret at the end of what was written, then the "@" list reads where it is (it opens)
  useLayoutEffect(() => {
    const c = caretNext.current
    const el = input.current
    if (c === null || !el) return
    caretNext.current = null
    el.focus()
    el.setSelectionRange(c, c)
    afterPick?.()
  })
  const pick = (c: RoomCommand) => {
    const next = c === 'invite' ? '/invite @' : `/${c} `
    setText(next)
    caretNext.current = next.length
  }
  /** the key was for the list (true: the box must not act on it, e.g. not send) */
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
    <div className="px-2 pt-2" data-testid="slash-menu">
      <ul id={`${id}-list`} role="listbox" aria-label={t('rooms.slash.list')} className="relative">
        {hits.map((c, i) => (
          <li key={c} id={optionId(i)} role="option" aria-selected={i === active}>
            <button
              type="button"
              tabIndex={-1}
              // the focus stays in the message box
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => pick(c)}
              onMouseMove={() => i !== active && setActive(i)}
              className={clsx('flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm max-md:min-h-11', i === active && 'bg-accent-soft')}
              data-testid="slash-option"
            >
              <span aria-hidden className="flex size-[22px] shrink-0 items-center justify-center rounded-full bg-subtle text-muted">
                <UserPlus size={12} />
              </span>
              <span className="shrink-0 font-medium text-ink">/{c}</span>
              <span className="shrink-0 text-xs text-faint">{t('rooms.slash.inviteArgs')}</span>
              <span className="min-w-0 truncate text-xs text-muted">{t('rooms.slash.inviteHint')}</span>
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
    /** for the box: which command of the list is chosen, for a screen reader */
    aria: open ? { 'aria-controls': `${id}-list`, 'aria-activedescendant': optionId(active) } : null,
  }
}
