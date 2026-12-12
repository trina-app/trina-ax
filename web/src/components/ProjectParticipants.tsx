// Who sees a team project (docs/DECISIONS.md "Projects live only in projects/", "Project members in one panel"): the
// member picker of the project create, share and members dialogs, and the count line under it. People come from the
// people directory (/api/people, every member may read it: a name and a title); groups ("부서" in Korean copy) are a
// member's own groups (Me.groups) and, for admins, every group (Admin › Groups). The creator always sees the project.
// Each row shows who it is the way the people list does (docs/DECISIONS.md "The member picker shows faces"): a person's
// picture and title (the directory's, which every member reads), a group's mark and, only for admins (who read every
// group's members in Admin › Groups), how many active people it holds and up to 3 of their faces; a member's own groups
// say "내 부서" instead, since members do not read who is in a group.
// The count is the server's (POST /api/projects/access-preview), so it matches who really sees it: its members ("멤버
// 3명"), the owner and admins only when they are members (docs/DECISIONS.md "Project contents only for members": no part
// for the owner and admins by role any more).
import { GuestTagFor } from './GuestTag'
import { Fragment, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Search, Users, X } from 'lucide-react'
import clsx from 'clsx'
import type { Group, ProjectAccessPreview, ProjectParticipant, ProjectPerson, SubjectType } from '@mycel/shared/api'
import { ApiError } from '@mycel/shared/api'
import { api, API } from '../lib/api'
import { useT } from '../i18n'
import { usePeopleList } from '../store/people'
import { isAdmin, useMe } from '../store/session'
import { IconButton } from './ui'
import { Avatar, type AvatarUser } from './Avatar'
import { FaceStack } from './FaceStack'
import { ListRow } from './list/List'

export const participantKey = (x: { subjectType: string; subjectId: string }) => `${x.subjectType}:${x.subjectId}`
export const sameParticipants = (a: readonly ProjectParticipant[], b: readonly ProjectParticipant[]) => {
  const ka = new Set(a.map(participantKey))
  return ka.size === new Set(b.map(participantKey)).size && b.every((x) => ka.has(participantKey(x)))
}

/** A person or group the picker can show: its name, and for a person the directory's title (two people of one name) and
 * photo version. A group: `members`, its active people, only for an admin (who reads them in Admin › Groups); `mine`, I
 * am in it. */
export interface ParticipantOption extends ProjectParticipant {
  name: string
  /** the words after the name instead of a group's kind (a file's "Everyone on the team": "Everyone in the team, also
   * people who join later") */
  kind?: string
  /** listed before the others where it shows (a file's "Everyone on the team") */
  first?: boolean
  title?: string
  avatarVersion?: number
  members?: readonly AvatarUser[]
  mine?: boolean
}

const NO_EXTRA: readonly ParticipantOption[] = []
/** What the picker offers: groups (a member's own; every group for admins), then the active people, both by name. */
export function useParticipantOptions(extra: readonly ParticipantOption[] = NO_EXTRA): ParticipantOption[] {
  const me = useMe()
  const people = usePeopleList()
  const admin = isAdmin(me)
  const [allGroups, setAllGroups] = useState<Group[] | null>(null)
  useEffect(() => {
    if (!admin) return
    let live = true
    api.call(API.listGroups).then((r) => live && setAllGroups(r.items), () => live && setAllGroups([]))
    return () => { live = false }
  }, [admin])
  return useMemo(() => {
    const mine = new Set((me?.groups ?? []).map((g) => g.id))
    const byId = new Map((people ?? []).map((p) => [p.id, p]))
    const groups: ParticipantOption[] = admin
      // an admin: who is in it, the active people only (the directory's, once read: no "0 people" before it), by name
      ? (allGroups ?? []).map((g) => ({ subjectType: 'group', subjectId: g.id, name: g.name, mine: mine.has(g.id), ...(people ? { members: g.memberIds.flatMap((id) => byId.get(id) ?? []).sort(byName) } : {}) }))
      : (me?.groups ?? []).map((g) => ({ subjectType: 'group', subjectId: g.id, name: g.name, mine: true }))
    const persons = (people ?? []).map((p) => ({ subjectType: 'user' as const, subjectId: p.id, name: p.name, ...(p.title ? { title: p.title } : {}), ...(p.avatarVersion ? { avatarVersion: p.avatarVersion } : {}) }))
    const out = new Map<string, ParticipantOption>()
    // a person named only by `extra` (a member switched off, not in the directory) keeps the letter
    for (const x of [...groups.sort(byName), ...persons.sort(byName), ...extra]) if (!out.has(participantKey(x))) out.set(participantKey(x), x)
    return [...out.values()]
  }, [admin, allGroups, me, people, extra])
}
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name)
/** what a search compares: case and width folded, spaces left out ("김 강현" finds 김강현) */
const fold = (s: string) => s.normalize('NFKC').toLowerCase().replace(/\s+/g, '')

/** The picker's label and the picker, as a group (not a <label> around it: a click on a row's text would focus the
 * search and swap the list for the results). */
export function MembersField({ label, children }: { label: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id}>
      <p id={id} className="mb-1.5 block text-label font-medium text-ink">{label}</p>
      {children}
    </div>
  )
}

/**
 * The members now and a search to add. The list: `fixed` first (always in and not changed here: me or the creator, a
 * person or group with a rule set in Admin › Folder permissions; the tag says why), then the groups and people chosen,
 * each with × to take them out. With `current` (the members saved now: the members dialog) a row added since is marked
 * 새로 and a row taken out stays, struck through, with 되돌리기 until the save. Focusing the search lists everyone who
 * can be added (and the ones already in, marked 추가됨), typing narrows it, and the results take the list's place (on a phone's sheet too) until one is added,
 * Esc, or focus leaves the picker (the search is cleared then). After × or 되돌리기 the keyboard stays on the row.
 * `groupPeople` (the members dialog: GET …/people's groups): a group row says how many people it holds and opens to
 * list them. `notes`: words a row's second line ends with (a group's "except Kim": people in it who left the project).
 */
export function ParticipantPicker({ options, value, onChange, fixed = new Map(), current, groupPeople, notes, placeholder, exclude, phoneTags, unavailable, removeTip, readOnly = false, hideEmpty = false, columns = false, testId = 'project-participants' }: {
  options: readonly ParticipantOption[]
  value: readonly ProjectParticipant[]
  /** in a list dialog (Modal size="list"): the members in two columns on a computer, a group's people across both */
  columns?: boolean
  onChange: (v: ProjectParticipant[]) => void
  /** key → the tag shown instead of × (e.g. "만든 사람") */
  fixed?: ReadonlyMap<string, string>
  /** the members as saved now: rows show what the save changes */
  current?: readonly ProjectParticipant[]
  /** group id → the people in the project it holds */
  groupPeople?: ReadonlyMap<string, readonly ProjectPerson[]>
  /** key → words at the end of the row's second line */
  notes?: ReadonlyMap<string, string>
  /** the search's words ("Add by name or group" by default; a chat's Share dialog: "Add people and groups") */
  placeholder?: string
  /** keys never offered in the results (a chat's Share dialog: me, who is always in it) */
  exclude?: ReadonlySet<string>
  /** key → a short tag a phone shows instead of the row's whole tag (a chat's Share dialog: "You" for "You · Started
   * this chat") */
  phoneTags?: ReadonlyMap<string, string>
  /** key → a result that cannot be added (a guest in another place: "In the 'Quote prep' room"): shown greyed out with
   * those words and no Add, with `action` beside it (the owner's and admins' "Make team member") */
  unavailable?: ReadonlyMap<string, { text: string; action?: ReactNode }>
  /** words after the ×'s name in its tooltip (a chat's Share dialog: "What they've already seen stays seen.") */
  removeTip?: string
  /** who is in it, without the search and without × (someone else's shared chat) */
  readOnly?: boolean
  /** nothing under the search while nobody is picked (a file's Share dialog: who has it is listed apart) */
  hideEmpty?: boolean
  testId?: string
}) {
  const t = useT()
  const [q, setQ] = useState('')
  // the group rows opened to show their people
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const toggle = (id: string) => setOpened((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n })
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  // focus put back on the box after an add: not a person asking for the list again
  const quiet = useRef(false)
  const searchId = useId()
  /** focus put on an element by the picker itself: the search taking it is not someone asking for the results */
  const focusQuiet = (el: HTMLElement | null | undefined) => { quiet.current = true; el?.focus(); quiet.current = false }
  // where the keyboard goes after × or 되돌리기 swapped the button under it (the row's other button, or the search)
  const [focusTo, setFocusTo] = useState<string | null>(null)
  useEffect(() => {
    if (!focusTo) return
    focusQuiet(box.current?.querySelector<HTMLElement>(`[data-testid="${focusTo}"]`) ?? input.current)
    setFocusTo(null)
  }, [focusTo])
  const byKey = useMemo(() => new Map(options.map((x) => [participantKey(x), x])), [options])
  const picked = new Set(value.map(participantKey))
  const before = current ? new Set(current.map(participantKey)) : null
  const searching = open && !readOnly
  const bare = hideEmpty && !searching && !value.length && !fixed.size && !current?.length

  // fixed ones in their order, then the chosen and the ones taken out before saving: groups, then people, by name
  const rows: ParticipantOption[] = []
  const seen = new Set<string>()
  for (const k of [...fixed.keys(), ...value.map(participantKey), ...(current ?? []).map(participantKey)]) {
    const x = byKey.get(k)
    if (x && !seen.has(k)) { seen.add(k); rows.push(x) }
  }
  const rank = (x: ParticipantOption) => (fixed.has(participantKey(x)) ? 0 : x.first ? 1 : 2)
  rows.sort((a, b) => rank(a) - rank(b) || (rank(a) === 0 ? 0 : a.subjectType === b.subjectType ? byName(a, b) : a.subjectType === 'group' ? -1 : 1))

  const needle = fold(q)
  const results = options.filter((x) => !exclude?.has(participantKey(x)) && (!needle || fold(x.name).includes(needle) || fold(x.title ?? '').includes(needle)))
  const isIn = (x: ParticipantOption) => picked.has(participantKey(x)) || fixed.has(participantKey(x))

  const add = (x: ParticipantOption) => {
    onChange([...value, { subjectType: x.subjectType, subjectId: x.subjectId }])
    setQ('')
    setOpen(false)
    focusQuiet(input.current)
  }
  const close = () => { setQ(''); setOpen(false) }
  const remove = (x: ParticipantOption) => {
    onChange(value.filter((y) => participantKey(y) !== participantKey(x)))
    // a member saved now stays as a struck-through row with 되돌리기; any other row goes (the search, then)
    setFocusTo(before?.has(participantKey(x)) ? `participant-undo-${x.subjectType}-${x.subjectId}` : `${testId}-search`)
  }
  const undo = (x: ParticipantOption) => {
    onChange([...value, { subjectType: x.subjectType, subjectId: x.subjectId }])
    setFocusTo(`participant-remove-${x.subjectType}-${x.subjectId}`)
  }
  const meId = useMe()?.user.id
  /** a person's short tags: 나 for me (one word, projects.youTag, everywhere: QA TC-1084) and the fixed tag (나, 만든 사람) */
  const tags = (x: ParticipantOption) => {
    const tag = fixed.get(participantKey(x))
    const you = x.subjectType === 'user' && x.subjectId === meId && tag !== t('projects.youTag') && t('projects.youTag')
    return [you, tag].filter(Boolean).join(' · ')
  }
  /** the words after the name: a person's title, a group's kind (with how many people when that may be read; `n`: how
   * many of them are in the project, the members dialog's), then the tags unless the row shows them on its own
   * (`inline`: the members list, which puts the tags at the row's right; `withNote`: false where the row draws the note
   * itself, noteOf) */
  const sub = (x: ParticipantOption, n?: number, inline = false, withNote = true) => {
    const count = n ?? x.members?.length
    const kind = x.kind ?? (x.subjectType !== 'group' ? x.title : count !== undefined ? t('projects.groupCount', { n: count }) : x.mine ? t('projects.groupMine') : t('projects.groupTag'))
    return [kind, !inline && tags(x), withNote && notes?.get(participantKey(x))].filter(Boolean).join(' · ')
  }

  /** a group's "except Kim" in the list: after the second line on desktop, on its own wrapped line on a phone (never cut) */
  const noteOf = (x: ParticipantOption, lead: string) => {
    const note = notes?.get(participantKey(x))
    return note ? <>{lead && <span className="max-sm:hidden"> · </span>}<span className="max-sm:block max-sm:whitespace-normal max-sm:break-words">{note}</span></> : null
  }

  return (
    <div
      ref={box}
      className="rounded-lg border border-line"
      data-testid={testId}
      // focus left the picker (not to a result): the list again
      onBlur={(e) => { if (!box.current?.contains(e.relatedTarget as Node | null)) close() }}
      // Esc closes the results first (from the search or a result); the dialog stays open
      onKeyDown={(e) => { if (e.key === 'Escape' && searching) { e.preventDefault(); close(); focusQuiet(input.current) } }}
    >
      {!readOnly && <label htmlFor={searchId} className={clsx('flex items-center gap-2 px-2.5', !bare && 'border-b border-line')}>
        <Search size={14} className="shrink-0 text-faint" aria-hidden />
        <input
          ref={input}
          id={searchId}
          className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none max-sm:min-h-10"
          value={q}
          onChange={(e) => { setQ(e.target.value); setOpen(true) }}
          onFocus={() => { if (!quiet.current) setOpen(true) }}
          onClick={() => setOpen(true)}
          onKeyDown={(e) => { if (e.key === 'ArrowDown') setOpen(true) }}
          placeholder={placeholder ?? t('projects.participantsSearch')}
          aria-label={placeholder ?? t('projects.participantsSearch')}
          autoComplete="off"
          data-testid={`${testId}-search`}
        />
      </label>}
      {searching ? (
        // the box keeps the focus on a click anywhere in the results (a row, the padding, the scrollbar): the list stays
        // until the add
        <ul className="p-1 sm:max-h-72 sm:overflow-y-auto" aria-label={t('projects.searchResults')} onMouseDown={(e) => e.preventDefault()} data-testid={`${testId}-results`}>
          {results.map((x) => {
            const added = isIn(x)
            const away = added ? undefined : unavailable?.get(participantKey(x))
            if (away)
              return (
                <ListRow
                  key={participantKey(x)}
                  face
                  icon={<Face x={x} />}
                  name={<span className="flex min-w-0 items-baseline gap-1.5 text-muted"><span className="truncate">{x.name}</span><GuestTagFor userId={x.subjectId} /></span>}
                  // the place wraps rather than being cut beside the button on a phone
                  meta={<span className="block whitespace-normal break-keep">{away.text}</span>}
                  actions={away.action}
                  li={{ 'data-testid': `participant-elsewhere-${x.subjectType}-${x.subjectId}` }}
                />
              )
            return (
              <ListRow
                key={participantKey(x)}
                onClick={() => add(x)}
                disabled={added}
                face
                icon={<Face x={x} />}
                name={x.subjectType === 'user' ? <span className="flex min-w-0 items-baseline gap-1.5"><span className="truncate">{x.name}</span><GuestTagFor userId={x.subjectId} /></span> : x.name}
                meta={sub(x) || undefined}
                end={
                  <span className="flex shrink-0 items-center gap-2.5 self-center">
                    {x.members && x.members.length > 0 && <FaceStack people={x.members} count={x.members.length} size={28} testId={`participant-faces-${x.subjectId}`} />}
                    <span className={clsx('text-meta font-medium', added ? 'text-faint' : 'text-accent-text')}>{added ? t('projects.added') : t('projects.add')}</span>
                  </span>
                }
                testId={`participant-add-${x.subjectType}-${x.subjectId}`}
                link={{ 'data-added': added ? '' : undefined }}
              />
            )
          })}
          {!results.length && <li className="px-3 py-2 text-sm text-faint">{t('projects.participantsNone')}</li>}
        </ul>
      ) : bare ? null : (
        // (in two columns, a list dialog's: as long as it is, up to the dialog's own cap, which scrolls; a gap wide enough
        // that a row's × never reads as its neighbour's)
        <ul className={clsx('p-1', columns ? 'sm:grid sm:grid-cols-2 sm:content-start sm:gap-x-8' : 'sm:max-h-72 sm:overflow-y-auto')} aria-label={t('projects.participants')}>
          {rows.map((x) => {
            const k = participantKey(x)
            const tag = fixed.get(k)
            const out = !!before && before.has(k) && !picked.has(k)
            const fresh = !!before && !before.has(k) && picked.has(k)
            const inside = x.subjectType === 'group' ? groupPeople?.get(x.subjectId) : undefined
            // one line per person (as a chat app's member list): the name and 새로, then its title or group kind in
            // small faint words on the same line (cut first when long), the tags at the row's right, × or 되돌리기 beside it. A group with a
            // note (the members dialog's "except Kim": people in it who left the project) keeps those words on a second
            // line, where the names have the row's width (QA TC-1402)
            const s = sub(x, inside?.length, true, false)
            const role = tags(x)
            const open = opened.has(x.subjectId)
            // (a note, or a description given in words (x.kind): on the second line, wrapped, never cut: QA TC-3839)
            const below = !!notes?.get(k) || !!x.kind
            return (
              <Fragment key={k}>
                <ListRow
                  face
                  icon={<Face x={x} />}
                  name={
                    <>
                      <span className={clsx(out && 'text-faint line-through')}>{x.name}</span>
                      {x.subjectType === 'user' && <GuestTagFor userId={x.subjectId} className="ml-1.5" />}
                      {fresh && <span className="ml-1.5 text-meta font-medium text-accent-text">{t('projects.newTag')}</span>}
                      {s && !below && <span className="ml-1.5 text-meta font-normal text-faint">{s}</span>}
                    </>
                  }
                  // the note wraps on its own line on a phone, never cut (noteOf, QA TC-1402)
                  meta={below ? <>{s}{noteOf(x, s)}</> : undefined}
                  metaWrap={below}
                  nameTitle={[x.name, s].filter(Boolean).join(' · ')}
                  // a phone: the short tag ("You"), the whole one in the tooltip and the accessible name (never cut)
                  tag={role && phoneTags?.has(k) ? <><span className="sm:hidden">{phoneTags.get(k)}<span className="sr-only"> · {role}</span></span><span className="max-sm:hidden">{role}</span></> : role || undefined}
                  tagTitle={role && phoneTags?.has(k) ? role : undefined}
                  tagTestId={`participant-tags-${x.subjectType}-${x.subjectId}`}
                  // a group with its people known (the members dialog): the row opens to list them
                  {...(inside ? {
                    onClick: () => toggle(x.subjectId),
                    expanded: open,
                    end: <ChevronDown size={14} className={clsx('shrink-0 self-center text-faint transition-transform motion-reduce:transition-none', open && 'rotate-180')} aria-hidden />,
                    testId: `participant-group-toggle-${x.subjectId}`,
                    link: { 'aria-controls': `${testId}-group-${x.subjectId}` },
                  } : {})}
                  li={{ 'data-testid': `participant-${x.subjectType}-${x.subjectId}`, 'data-state': tag !== undefined ? 'fixed' : out ? 'removed' : fresh ? 'new' : 'member' }}
                  actions={tag === undefined && !readOnly ? (out ? (
                    <button type="button" className="touch-hit shrink-0 rounded-md px-2 py-1 text-xs font-medium text-accent-text hover:bg-hover" onClick={() => undo(x)} data-testid={`participant-undo-${x.subjectType}-${x.subjectId}`}>
                      {/* (its name starts with the words it shows: "Undo · Keep Bob") */}
                      {t('common.undo')}<span className="sr-only"> · {t('projects.undoRemoveLabel', { name: x.name })}</span>
                    </button>
                  ) : (
                    <IconButton label={t('projects.removeMember', { name: x.name })} tip={removeTip ? `${t('projects.removeMember', { name: x.name })} · ${removeTip}` : true} onClick={() => remove(x)} className="touch-hit shrink-0" data-testid={`participant-remove-${x.subjectType}-${x.subjectId}`}>
                      <X size={14} aria-hidden />
                    </IconButton>
                  )) : undefined}
                />
                {inside && (
                  // (in two columns: the group's people across both, under its row)
                  <li hidden={!open} className="sm:col-span-2" data-testid={`participant-group-people-row-${x.subjectId}`}>
                    <ul id={`${testId}-group-${x.subjectId}`} className="pt-1 pb-1 pl-[calc(1.375rem+var(--spacing-list-face))]" aria-label={x.name} data-testid={`participant-group-people-${x.subjectId}`}>
                      {open && inside.map((u) => (
                        <li key={u.id} className="flex min-h-7 items-center gap-2 text-xs text-muted">
                          <Avatar user={u} size={18} />
                          <span className="min-w-0 truncate">{u.name}</span>
                        </li>
                      ))}
                      {open && !inside.length && <li className="text-xs text-faint">{t('projects.groupNobody')}</li>}
                    </ul>
                  </li>
                )}
              </Fragment>
            )
          })}
          {!rows.length && <li className="px-3 py-2 text-sm text-faint">{t('projects.membersNone')}</li>}
        </ul>
      )}
    </div>
  )
}

/** a row's face, in the list's icon box: a person's picture (or letter), a group's mark */
const Face = ({ x }: { x: ParticipantOption }) =>
  x.subjectType === 'group' ? <Users /> : <Avatar user={{ id: x.subjectId, name: x.name, avatarVersion: x.avatarVersion }} size="fill" />

/**
 * Who would see it (the server's count; the last one stays while it counts again; the names are the list above it):
 * "멤버 3명", for everyone (docs/DECISIONS.md "Project contents only for members": a team project is its members', the
 * owner and admins included only as members, so there is no part for them by role). No owner's or admin's name anywhere.
 */
export function AccessSummary({ count, testId = 'project-access-summary' }: { count: AccessCount | null; testId?: string }) {
  const t = useT()
  const last = useRef<AccessCount | null>(null)
  if (count !== null) last.current = count
  const c = count ?? last.current
  return (
    <p className={clsx('text-xs leading-5 break-keep text-muted', count === null && c !== null && 'opacity-60')} aria-live="polite" data-testid={testId}>
      {!c ? t('projects.whoCounting') : accessWords(t, c)}
    </p>
  )
}

/** The count line: the project's members ("멤버 3명"). */
export function accessWords(t: ReturnType<typeof useT>, c: AccessCount): string {
  return t('projects.whoMembers', { n: c.n })
}

/** How long the count waits after the last pick before it asks the server (QA TC-1408). */
export const ACCESS_COUNT_DEBOUNCE_MS = 400

/** The server's count for the line under the picker; `hiddenAnswers`: the answers of its shared chats the people who
 * gain it would start seeing although they used places some of them can't open (the widening warning) */
export interface AccessCount { n: number; hiddenAnswers?: number
  /** the whole dry run these counts came from, and the participants it was for (`for`: their key): the Members dialog
   * shows what the people added would see in place and saves in one press when its own check still says the same */
  preview?: ProjectAccessPreview; for?: string }

/** How many people would see the project with these participants (the server's dry run; `removeRules`: other settings
 * of its folder taken out too), asked again 400 ms after the last change (QA TC-1408: the dry run also counts the
 * answers the people added would start seeing, a walk of the project's shared chats); null while asking. When the dry
 * run fails (past its 60 a minute, 429) the last count comes back, with no error: the widening warning that reads it
 * stays (QA TC-1695); null only when no count came yet. */
export function useAccessCount(participants: readonly ProjectParticipant[], o: { projectId?: string; enabled: boolean; removeRules?: readonly RuleRef[] }): AccessCount | null {
  const [n, setN] = useState<AccessCount | null>(null)
  const last = useRef<AccessCount | null>(null)
  // a refused dry run asks again by itself (after the server's Retry-After), so the kept count is soon the picks' own
  const [retry, setRetry] = useState(0)
  const key = participants.map(participantKey).sort().join(',')
  const removing = (o.removeRules ?? []).map(ruleKey).sort().join(',')
  useEffect(() => {
    if (!o.enabled) return
    let live = true
    let again: ReturnType<typeof setTimeout> | undefined
    if (!retry) setN(null)
    const h = setTimeout(() => {
      api.call(API.previewProjectAccess, { body: { participants: [...participants], ...(o.projectId ? { projectId: o.projectId } : {}), ...(o.removeRules?.length ? { removeRules: [...o.removeRules] } : {}) } }).then((r) => {
        if (!live) return
        last.current = { n: r.people, ...(r.hiddenAnswers ? { hiddenAnswers: r.hiddenAnswers } : {}), preview: r, for: `${key}|${removing}` }
        setN(last.current)
      }, (e) => {
        if (!live) return
        setN(last.current)
        // only a refusal that passes (the limit, a server busy or starting) is asked again, a few times
        const passing = e instanceof ApiError && (e.status === 429 || e.status >= 500 || e.body.retryAfter !== undefined)
        if (!passing || retry >= 8) return
        const wait = e.body.retryAfter
        again = setTimeout(() => { if (live) setRetry((x) => x + 1) }, Math.min(60, Math.max(1, wait ?? 15)) * 1000)
      })
    }, ACCESS_COUNT_DEBOUNCE_MS)
    return () => { live = false; clearTimeout(h); clearTimeout(again) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, removing, o.projectId, o.enabled, retry])
  // new picks start the retries over
  useEffect(() => { setRetry(0) }, [key, removing, o.projectId])
  return n
}

/** Another setting on a project's own folder (a person or group who only reads, an everyone or role setting), taken
 * out from the members dialog (PUT …/participants `removeRules`). */
export interface RuleRef { subjectType: SubjectType; subjectId: string | null }
export const ruleKey = (r: { subjectType: string; subjectId: string | null }) => `${r.subjectType}:${r.subjectId ?? ''}`

/** The widening confirm's lines: who gains it, and what they will see (only what there is). Asked by someone who
 * manages the project without being a member (`contentsHidden`): no numbers, only that they will see its files and
 * chats. */
export function widenLines(t: ReturnType<typeof useT>, p: ProjectAccessPreview): string[] {
  if (p.contentsHidden) return [t('projects.othersSee')]
  return [
    ...(p.files ? [p.othersFiles ? t('projects.widenFilesOthers', { n: p.files, m: p.othersFiles }) : t('projects.widenFiles', { n: p.files })] : []),
    ...(p.sharedChats ? [t('projects.widenChats', { n: p.sharedChats })] : []),
    // the project skills by name (the people who gain it use them in its chats): three, then "외 N"
    ...(p.skills ? [t('projects.widenSkills', { n: p.skills, m: p.added, names: skillList(t, p) })] : []),
  ]
}

const skillList = (t: ReturnType<typeof useT>, p: ProjectAccessPreview) => {
  const names = p.skillNames ?? []
  const more = p.skills - Math.min(names.length, 3)
  return [...names.slice(0, 3), ...(more > 0 ? [t('projects.whoMore', { n: more })] : [])].join(', ')
}
