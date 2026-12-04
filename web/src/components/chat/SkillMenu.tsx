// The "/" list of skills in the message box. Typing "/" at the start of the message lists the skills the person
// can use (GET /api/skills: skills/**/*.md with a name header that they can read, the skills of their groups, marked
// with the group's name, and their own personal skills in users/<me>/skills/, marked "Personal"; inside a project's
// chat also that project's own skills, marked with the project's name: docs/DECISIONS.md "Project skills"); choosing one
// writes "/<name> " and the server puts that
// skill in front of the message (server/src/chat/skills.ts). Arrow keys move, Enter / Tab choose, Esc closes. Every
// match is in the list, which scrolls (like Claude Code's "/" menu): the arrow keys keep the chosen row in sight, so a
// sixth or a twentieth skill is as easy to reach as the first, on a phone as well. A skill with a form (metadata
// `inputs`) opens it (skills/SkillForm.tsx): its values come back as the message, ready to send; closing the form
// leaves "/<name> " for a free request.
import clsx from 'clsx'
import { Sparkles } from 'lucide-react'
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react'
import { skillSummary, skillTitle, type SkillInfo } from '@mycel/shared/api'
import { api, API } from '../../lib/api'
import { useT } from '../../i18n'
import { readCached, useListCache } from '../../store/listCache'
import { SkillFormDialog } from '../skills/SkillForm'

/** The skills that fit what is typed after "/" (null: not a skill command, the menu stays closed). All of them. */
export function matchSkills(skills: SkillInfo[], text: string): SkillInfo[] | null {
  if (!text.startsWith('/') || text.includes('\n')) return null
  const q = text.slice(1).toLowerCase()
  // a chosen skill followed by its input: done
  if (skills.some((s) => q.startsWith(s.name.toLowerCase() + ' '))) return null
  // the name people read counts too: "/광고" finds ad-copy by its title
  const hits = skills.filter((s) => s.name.toLowerCase().includes(q) || s.path.toLowerCase().includes(q) || !!s.title?.toLowerCase().includes(q))
  return hits.sort((a, b) => Number(!a.name.toLowerCase().startsWith(q)) - Number(!b.name.toLowerCase().startsWith(q)))
}

/** Where a scrolling list should be (its scrollTop) so a row is wholly in sight: unchanged when it already is, else
 * the least move that shows it (the row's top at the top, or its bottom at the bottom). */
export function scrollToShow(row: { top: number; height: number }, view: { scrollTop: number; height: number }): number {
  if (row.top < view.scrollTop) return row.top
  if (row.top + row.height > view.scrollTop + view.height) return row.top + row.height - view.height
  return view.scrollTop
}

/** `projectId`: the chat's project (its own skills join the list, with their badge); none outside a project. */
const NO_SKILLS: SkillInfo[] = []

/** `compose`: a skill form's message goes into the box, `written` the app's words of it (lib/provenance.ts) */
export function useSkillMenu(text: string, setText: (s: string) => void, projectId: string | null | undefined, compose: (message: string, written: string) => void) {
  const t = useT()
  // the list as this window last read it (store/listCache.ts) shows at once; it is read again each time a message
  // starts with "/" (a skill saved a moment ago shows up without a reload)
  const listKey = `skills:menu:${projectId ?? ''}`
  const kept = useListCache((s) => s.data[listKey] as SkillInfo[] | undefined)
  const [failed, setFailed] = useState(false)
  const [active, setActive] = useState(0)
  const [closedFor, setClosedFor] = useState<string | null>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const pointer = useRef<{ x: number; y: number } | null>(null)
  const [form, setForm] = useState<SkillInfo | null>(null)
  const wanted = text.startsWith('/')
  // none when it could not be read (and nothing was kept)
  const skills = wanted ? kept ?? (failed ? NO_SKILLS : null) : null
  useEffect(() => {
    if (!wanted) return
    let live = true
    setFailed(false)
    readCached(listKey, () => api.call(API.listSkills, projectId ? { query: { projectId } } : undefined).then((r) => r.items)).catch(() => live && setFailed(true))
    return () => { live = false }
  }, [wanted, listKey, projectId])
  const hits = useMemo(() => (skills && closedFor !== text ? matchSkills(skills, text) : null), [skills, text, closedFor])
  const open = !!hits?.length
  useEffect(() => setActive(0), [text])
  // the arrow keys move past the rows in sight (or typing changes the rows): the list scrolls, only the list and never
  // the page, to keep the chosen row shown
  useEffect(() => {
    const list = listRef.current
    const row = list?.children[active] as HTMLElement | undefined
    if (!list || !row) return
    list.scrollTop = scrollToShow({ top: row.offsetTop, height: row.offsetHeight }, { scrollTop: list.scrollTop, height: list.clientHeight })
  }, [active, hits])

  const choose = (s: SkillInfo) => {
    setText(`/${s.name} `)
    if (s.inputs?.length) setForm(s)
  }
  /** Handles the key when the menu is open; true = handled (don't send the message). */
  const onKeyDown = (e: KeyboardEvent): boolean => {
    if (!open || e.nativeEvent.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : hits!.length - 1)) % hits!.length)
      return true
    }
    if ((e.key === 'Enter' && !e.shiftKey) || e.key === 'Tab') {
      e.preventDefault()
      choose(hits![active] ?? hits![0]!)
      return true
    }
    if (e.key === 'Escape') {
      e.preventDefault()
      setClosedFor(text)
      return true
    }
    return false
  }

  const dialog = form ? <SkillFormDialog path={form.path} skill={form} onClose={() => setForm(null)} onCompose={compose} /> : null
  const list = open ? (
    <div className="px-3 pt-3" data-testid="skill-menu">
      <div className="mb-1 flex items-center justify-between px-2 text-xs text-faint">
        <span className="flex items-center gap-1.5 font-medium text-muted"><Sparkles size={13} aria-hidden /> {t('skills.menu')}</span>
        <span className="max-sm:hidden">{t('skills.hint')}</span>
      </div>
      {/* about five and a half rows, so the cut row says there is more; at most 40% of a short window (a phone on its
          side, the keyboard up); "relative" makes the rows' offsetTop count from the list */}
      <ul ref={listRef} role="listbox" aria-label={t('skills.menu')} className="relative max-h-[min(16rem,40dvh)] overflow-y-auto overscroll-contain" data-testid="skill-menu-list">
        {hits!.map((s, i) => (
          <li key={s.path} role="option" aria-selected={i === active}>
            <button
              type="button"
              // keep the focus in the message box
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => choose(s)}
              // only a real move of the pointer picks the row: the list scrolling under a pointer that stands still
              // (the arrow keys) must not take the choice back
              onMouseMove={(e) => {
                const p = pointer.current
                if (p && p.x === e.clientX && p.y === e.clientY) return
                pointer.current = { x: e.clientX, y: e.clientY }
                if (i !== active) setActive(i)
              }}
              // one highlighted row: the pointer moving onto a row makes it the chosen one (no second hover colour)
              className={clsx('flex w-full flex-col rounded-xl px-2 py-1.5 text-left', i === active && 'bg-accent-soft')}
            >
              {/* the name people read first; the command it writes beside it ("/ad-copy") */}
              <span className="flex min-w-0 items-center gap-1.5 text-sm font-medium text-ink">
                <span className="truncate">{s.title ? skillTitle(s) : `/${s.name}`}</span>
                {s.title && <span className="shrink-0 font-mono text-xs font-normal text-faint">/{s.name}</span>}
                {s.personal && <span className="shrink-0 rounded-full bg-hover px-1.5 text-micro font-normal text-muted" data-testid="skill-personal">{t('skills.personal')}</span>}
                {/* a skill of one of the person's groups: the group's name (only its members see it) */}
                {s.group && <span className="max-w-[10rem] shrink-0 truncate rounded-full bg-hover px-1.5 text-micro font-normal text-muted" title={t('skills.groupBadge', { group: s.group.name })} data-testid="skill-group">{s.group.name}</span>}
                {/* a skill of this chat's project: the project's name (only its chats use it) */}
                {s.project && <span className="max-w-[10rem] shrink-0 truncate rounded-full bg-accent-soft px-1.5 text-micro font-normal text-accent-text" title={t('skills.projectBadge', { project: s.project.name })} data-testid="skill-project">{s.project.name}</span>}
                {/* it runs instead of a team (or group, or project) skill of the same name: that one is not in this list */}
                {s.replaces && <span className="shrink-0 text-micro font-normal text-faint" data-testid="skill-replaces">{t(s.replaces === 'team' ? 'skills.replacesTeam' : s.replaces === 'group' ? 'skills.replacesGroup' : 'skills.replacesProject')}</span>}
              </span>
              <span className="truncate text-xs text-muted">{skillSummary(s) || s.path}</span>
            </button>
          </li>
        ))}
      </ul>
    </div>
  ) : null
  const menu = list || dialog ? <>{list}{dialog}</> : null
  /** open: the list is shown (Space types into the command, it does not start voice input) */
  return { menu, onKeyDown, open }
}
