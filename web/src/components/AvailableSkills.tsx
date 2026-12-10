// "쓸 수 있는 스킬" on the Team skills page: every skill the person can use (GET /api/skills, the same list as the "/"
// menu: the team skills in the skills/ folders they can read, the skills of each of their groups in a section titled
// with the group's current name (docs/DECISIONS.md "Group skills"), and their own personal skills), the most used first
// (GET /api/skills/popular: the top 10 of the last 30 days have a count). A row is one line of text: clicking it starts
// a chat with the skill, and its "…" menu also opens the file. The whole description is the row's tooltip. The same
// read-only list for members and admins; what only skill managers and admins do (review suggestions, recent changes)
// stays in the page's other tabs. Each project the person sees that has skills of its own has a section, "{project}
// 프로젝트 스킬", with the line "이 프로젝트 채팅에서만" (docs/DECISIONS.md "Project skills"): its rows open the project, and
// one whose name a wider skill of the person's already has carries a small "같은 이름: 팀 전체" (a project only adds
// names). "옮기기" in a row's menu moves a skill to another level (skills/MoveSkillDialog.tsx).
// A chat starts from the skill's name, so of two skills with one name the server picks
// (server/src/chat/skills.ts). A skill with a form (metadata `inputs`) opens it instead (skills/SkillForm.tsx), from
// the row, its run button and its menu.
// Under the lists (docs/DECISIONS.md "W6"; FLOW-v6 §4.2, §6): for owners and admins, the kept skills the team does not
// have, folded in one line ("트리나가 준비한 스킬 · N개 더": components/skills/PackRows.tsx), nothing pre-checked,
// [팀에 넣기 · n개] (the rows then move up into the list); hidden while the search box has text, absent when nothing is
// missing, and a skill shipped later only raises its count (no notice, dot or prompt). "스킬 넣기" (Home's block, the
// empty-team line, the goal card) comes with it unfolded (/skills?catalog=open, lib/nav.ts SKILL_CATALOG). Then "내 스킬 가져오기" for
// everyone on a computer: owners and admins pick a folder and apply it (skills/BringSkillsSheet.tsx), members suggest
// (skills/ContributeSheet.tsx: 스킬로 제안); on a phone one plain line says it is done on a computer. Nothing adds a skill
// by itself (docs/DECISIONS.md "DS3").
import clsx from 'clsx'
import { ArrowRightLeft, ChevronDown, ChevronRight, FileText, FolderUp, History, MessageSquarePlus, MoreHorizontal, PenLine, Play, ScrollText, Sparkles } from 'lucide-react'
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { skillSummary, type SkillInfo } from '@mycel/shared/api'
import { api, API } from '../lib/api'
import { useTeamPlace } from '../lib/teamPlace'
import { answersFileInputs } from '../lib/desktop'
import { newChatPath } from '../lib/newChat'
import { canPickHandle, canPickInput } from '../lib/skillScan'
import { navigateTo } from '../lib/nav'
import { namedProduct } from '../lib/tabs'
import { parentPath } from '../lib/paths'
import { isSkillsPath } from '../lib/skillIssues'
import { useT } from '../i18n'
import { useCachedRead } from '../store/listCache'
import { accessChanged, filesChanged, reloadAsked, skillsChanged } from '../store/live'
import { useFreeRoam } from '../store/demo'
import { isAdmin, useMe } from '../store/session'
import { toast } from '../store/ui'
import { BringSkillsSheet } from './skills/BringSkillsSheet'
import { ContributeSheet } from './skills/ContributeSheet'
import { MoveSkillDialog } from './skills/MoveSkillDialog'
import { SkillEditDialog } from './skills/SkillEditDialog'
import { SkillVersionsDialog } from './skills/SkillVersionsDialog'
import { isGuestMe } from '../lib/guests'
import { installPacks, PackNotes, PackRows, usePackCatalog, type PackInstallOutcome } from './skills/PackRows'
import { SkillFormDialog } from './skills/SkillForm'
import { ListHeading, ListRow } from './list/List'
import { MenuButton } from './rooms/MenuButton'
import { Button, EmptyState, ErrorNote, IconButton, Skeleton, useMediaQuery } from './ui'

type Skill = SkillInfo & { uses?: number }

/** The skill's file in Files (its folder, the file selected). */
export const skillFileLink = (path: string) => `/files?path=${encodeURIComponent(parentPath(path))}&select=${encodeURIComponent(path)}`
/** The text a skill row puts in the composer: the slash command and a space for the request. */
export const skillPrompt = (name: string) => '/' + name + ' '
/** A new chat with "/<name> " in the message box. */
export const skillChatLink = (name: string) => newChatPath({ prompt: skillPrompt(name) })

/** The folder of a team or group skill below its skills root, when it sits in a subfolder ("general" for
 * skills/general/intro-deck/SKILL.md; "" for skills/x.md and skills/x/SKILL.md): the one place a path still helps a
 * person who manages the folders. The full path is in the row's "…" menu. */
export const skillSubfolder = (path: string) => {
  const root = /^(skills\/|(?:groups|projects)\/[^/]+\/skills\/)/.exec(path)
  if (!root) return ''
  const dirs = path.slice(root[0].length).split('/')
  dirs.pop()
  if (path.endsWith('/SKILL.md')) dirs.pop()
  return dirs.join('/')
}

/** What people type for a skill, and read as its name: its title with "/name" beside it, else "/name" alone (the "/"
 * menu shows the same). Never the folder name turned into words. */
const skillShown = (s: Pick<SkillInfo, 'name' | 'title'>) => { const title = s.title?.trim(); return title && title !== s.name ? title : null }

/** The skills the person can use, the most used first (the counts are a bonus: the list still shows when they don't
 * load). */
export const AVAILABLE_KEY = 'skills:available'
export const readAvailable = (): Promise<Skill[]> =>
  Promise.all([api.call(API.listSkills, { query: { shadowed: '1', projects: '1', groups: '1' } }), api.call(API.popularSkills).catch(() => null)]).then(([list, popular]) => {
    const uses = new Map(popular?.items.map((p) => [p.path, p.uses]))
    return list.items.map((s) => ({ ...s, uses: uses.get(s.path) ?? 0 })).sort((a, b) => b.uses - a.uses)
  })

/** `query`: the page's search box, matched against the name and the description. `catalogOpen`: the ready-made skills'
 * fold starts open ("스킬 넣기" led here). */
export function AvailableSkills({ query, catalogOpen }: { query: string; catalogOpen?: boolean }) {
  const t = useT()
  // as this window last read it (store/listCache.ts): a visit after the first shows it at once and reads it behind it
  // (not when 팀 스킬 read it a moment ago: it asks for it beside its own lists)
  const { data, failed, reload } = useCachedRead<Skill[]>(AVAILABLE_KEY, readAvailable, { minAgeMs: 10_000 })
  const items = data ?? null
  useEffect(() => {
    const load = () => void reload()
    const offs = [
      accessChanged.on(load), skillsChanged.on(load), reloadAsked.on(load),
      filesChanged.on((changes) => { if (changes.some((c) => isSkillsPath(c.path) || (c.from && isSkillsPath(c.from)))) load() }),
    ]
    return () => { for (const off of offs) off() }
  }, [reload])
  // never "no skills" for a list that did not load
  if (failed && !items) return <ErrorNote onRetry={() => void reload()}>{t('error.network')}</ErrorNote>
  return <AvailableSkillsList items={items} query={query} catalogOpen={catalogOpen} />
}

/** The groups of `items`' group skills, one each, by name (letter case ignored) then id: the server's order
 * (server/src/chat/skills.ts groupOrder). A group with no skill the person can use is not there. */
export function skillGroups(items: readonly Skill[]): { id: string; name: string }[] {
  const by = new Map<string, { id: string; name: string }>()
  for (const s of items) if (s.group && !by.has(s.group.id)) by.set(s.group.id, s.group)
  const key = (n: string) => n.normalize('NFC').toLowerCase()
  return [...by.values()].sort((a, b) => (key(a.name) < key(b.name) ? -1 : key(a.name) > key(b.name) ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0))
}

/** The projects of `items`' project skills, one each, by name (letter case ignored) then id. */
export function skillProjects(items: readonly Skill[]): { id: string; name: string }[] {
  return skillGroups(items.map((s) => ({ ...s, group: s.project })))
}

/** The list without the data load (null: still loading). The team's skills, then one section for each of the person's
 * groups that has skills (titled with the group's current name), then one for each project with skills of its own, then
 * the personal skills. */
export function AvailableSkillsList({ items, query = '', catalogOpen = false }: { items: Skill[] | null; query?: string; catalogOpen?: boolean }) {
  const t = useT()
  const admin = isAdmin(useMe())
  const [running, setRunning] = useState<Skill | null>(null)
  const [moving, setMoving] = useState<Skill | null>(null)
  // "Edit" / "Suggest edit" and "Versions" in a row's menu (docs/decisions/20261130-team-skill-edit-suggestions.md)
  const [editing, setEditing] = useState<Skill | null>(null)
  const [versions, setVersions] = useState<Skill | null>(null)
  if (!items) return <Skeleton lines={3} />
  const q = query.trim().toLowerCase()
  // the kept skills the team lacks and the way to bring one's own, under the lists; the catalog hides while searching
  const below = (
    <div className="space-y-1" data-testid="skill-below">
      {admin && !q && <PackCatalogFold startOpen={catalogOpen} />}
      <BringOwnLine />
    </div>
  )
  if (!items.some((s) => !s.shadowedBy || s.project)) return <div className="space-y-6"><NoSkills />{below}</div>
  // a skill another one of its name replaced is not in the lists below, and not in the counts: its own section
  const shown = q ? items.filter((s) => `${s.name} ${s.title ?? ''} ${s.description}`.toLowerCase().includes(q)) : items
  if (!shown.length) return <div className="space-y-6"><EmptyState icon={<Sparkles size={22} />} title={t('skills.noMatch', { q: query.trim() })} />{below}</div>
  // a project's skill stays in its project's section, with a small "같은 이름" when a wider one runs instead
  const hidden = shown.filter((s) => s.shadowedBy && !s.project)
  return (
    <div className="space-y-6">
      <div className="space-y-6" data-testid="skill-list">
        <SkillSection title={t('skills.fromTeam')} items={shown.filter((s) => !s.personal && !s.group && !s.project && !s.shadowedBy)} folders={admin} onRun={setRunning} onMove={setMoving} onEdit={setEditing} onVersions={setVersions} />
        {skillGroups(shown.filter((s) => !s.shadowedBy && !s.notMember)).map((g) => (
          <SkillSection key={g.id} title={t('skills.fromGroup', { group: g.name })} items={shown.filter((s) => s.group?.id === g.id && !s.shadowedBy && !s.notMember)} folders={admin} onRun={setRunning} onMove={setMoving} onEdit={setEditing} onVersions={setVersions} testId={`skill-group-${g.id}`} />
        ))}
        {skillProjects(shown).map((p) => (
          <SkillSection key={p.id} title={t('skills.fromProject', { project: p.name })} hint={t('skills.projectHint')} items={shown.filter((s) => s.project?.id === p.id)} folders={admin} onRun={setRunning} onMove={setMoving} onEdit={setEditing} onVersions={setVersions} testId={`skill-project-${p.id}`} />
        ))}
        {/* owner and admins: the groups they are not in, to manage (move, edit, delete); they do not run for them */}
        {skillGroups(shown.filter((s) => s.notMember)).map((g) => (
          <SkillSection key={g.id} title={t('skills.fromGroupManaged', { group: g.name })} hint={t('skills.managedGroupHint')} items={shown.filter((s) => s.group?.id === g.id && s.notMember)} folders={admin} onRun={setRunning} onMove={setMoving} onEdit={setEditing} onVersions={setVersions} testId={`skill-managed-group-${g.id}`} />
        ))}
        <SkillSection title={t('skills.personal')} items={shown.filter((s) => s.personal)} folders={admin} onRun={setRunning} onMove={setMoving} onEdit={setEditing} onVersions={setVersions} />
        <SkillSection title={t('skills.shadowedTitle')} items={hidden} folders={admin} onRun={setRunning} onMove={setMoving} onEdit={setEditing} onVersions={setVersions} testId="skill-shadowed" />
      </div>
      {below}
      {running && <SkillFormDialog path={running.path} skill={running} onClose={() => setRunning(null)} />}
      {moving && <MoveSkillDialog path={moving.path} name={skillShown(moving) ?? `/${moving.name}`} onClose={() => setMoving(null)} />}
      {editing && <SkillEditDialog path={editing.path} name={skillShown(editing) ?? `/${editing.name}`} onClose={() => setEditing(null)} />}
      {versions && <SkillVersionsDialog path={versions.path} name={skillShown(versions) ?? `/${versions.name}`} onClose={() => setVersions(null)} />}
    </div>
  )
}

/** A phone (or a browser that cannot pick folders): skills from Claude Code or Codex go in on a computer. */
function usePicksFolders(): boolean {
  const narrow = useMediaQuery('(max-width: 767.98px)')
  return !narrow && (answersFileInputs() || canPickHandle() || canPickInput())
}

/** "트리나가 준비한 스킬 · N개 더" (owners and admins): the kept skills the team does not have, folded; open, nothing is
 * checked, and [팀에 넣기 · n개] installs what is (the brand action runs first on the server). The rows that went in
 * leave this list for the one above. Absent when nothing is missing; the line says so when the catalog does not load. */
function PackCatalogFold({ startOpen = false }: { startOpen?: boolean }) {
  const t = useT()
  const { catalog, failed, reload } = usePackCatalog()
  const [open, setOpen] = useState(startOpen)
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState(false)
  const [outcome, setOutcome] = useState<PackInstallOutcome | null>(null)
  if (failed && !catalog) return <div data-testid="skill-catalog-failed"><ErrorNote onRetry={reload}>{t('skillPack.loadFailed')}</ErrorNote></div>
  if (!catalog) return null
  const missing = catalog.skills.filter((s) => !s.inTeam)
  if (!missing.length) return null
  const chosen = missing.filter((s) => checked.has(s.name))
  const install = async (items = chosen) => {
    setBusy(true)
    try {
      const r = await installPacks(items)
      setOutcome(r)
      setChecked((x) => { const next = new Set(x); for (const s of items) if (!r.failed.includes(s.name)) next.delete(s.name); return next })
      if (r.went.length) toast({ level: r.taken.length || r.blocked.length || r.failed.length ? 'warn' : 'success', text: t('skillPack.installed', { n: r.went.length }) })
    } finally {
      setBusy(false)
    }
  }
  const retry = () => { const items = missing.filter((s) => outcome?.failed.includes(s.name)); if (items.length) void install(items) }
  return (
    <section aria-labelledby="skill-catalog-title" data-testid="skill-catalog" data-open={open || undefined}>
      <button
        type="button"
        id="skill-catalog-title"
        className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-1.5 rounded-lg px-2 py-2 text-left text-sm font-medium md:hover:bg-hover"
        aria-expanded={open}
        aria-controls="skill-catalog-rows"
        onClick={() => setOpen((x) => !x)}
        data-testid="skill-catalog-toggle"
      >
        <span className="min-w-0 flex-1">{t('skills.catalog.more', { ...namedProduct(t), n: missing.length })}</span>
        <ChevronDown size={16} className={clsx('shrink-0 text-faint transition', open && 'rotate-180')} aria-hidden />
      </button>
      {open && (
        <div id="skill-catalog-rows" className="space-y-3">
          <PackRows items={missing} checked={checked} onToggle={(name, on) => setChecked((x) => { const next = new Set(x); if (on) next.add(name); else next.delete(name); return next })} outcome={outcome} disabled={busy} />
          <PackNotes outcome={outcome} onRetry={busy ? undefined : retry} />
          <div className="flex items-center gap-2">
            <Button variant="primary" busy={busy} disabled={!chosen.length} onClick={() => void install()} data-testid="skill-catalog-install">{t('skills.catalog.install', { n: chosen.length })}</Button>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={busy} data-testid="skill-catalog-fold">{t('skills.catalog.fold')}</Button>
          </div>
        </div>
      )}
    </section>
  )
}

/** "내 스킬 가져오기", everyone on a computer: owners and admins bring a folder in (it applies), members suggest it. A
 * phone: one plain line, no button. */
function BringOwnLine() {
  const t = useT()
  const me = useMe()
  const admin = isAdmin(me)
  const computer = usePicksFolders()
  const [open, setOpen] = useState(false)
  // a free-roam demo: nothing comes in from the visitor's own computer (QA TC-5613; the server refuses it too)
  const freeRoam = useFreeRoam()
  if (!me || freeRoam) return null
  if (!computer) return <p className="text-label text-muted" data-testid="skill-bring-phone">{t('skills.catalog.bringPhone')}</p>
  return (
    <>
      <button
        type="button"
        className="-mx-2 flex min-h-11 w-[calc(100%+1rem)] items-center gap-2 rounded-lg px-2 py-2 text-left text-sm font-medium md:hover:bg-hover"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        data-testid="skill-bring"
        data-role={admin ? 'admin' : 'member'}
      >
        <FolderUp size={16} className="shrink-0 text-muted" aria-hidden />
        <span className="min-w-0 flex-1">{t('skills.catalog.bring')}</span>
        <ChevronRight size={16} className="shrink-0 text-faint" aria-hidden />
      </button>
      {open && (admin ? <BringSkillsSheet team={me.team.name} onClose={() => setOpen(false)} /> : <ContributeSheet folder={null} onClose={() => setOpen(false)} />)}
    </>
  )
}

/** No skill yet: owners and admins read so (the catalog below has the kept skills); members learn that the owner or an
 * admin puts them in, and how a suggestion gets there. */
function NoSkills() {
  const t = useT()
  const admin = isAdmin(useMe())
  return (
    <EmptyState icon={<Sparkles size={22} />} title={t(admin ? 'skills.noSkills' : 'skills.catalog.memberEmpty')}>
      {!admin && <p data-testid="skill-none-member">{t('skills.noSkillsHintFiles')}</p>}
    </EmptyState>
  )
}

/** `folders`: each team skill's folder before its line ("skills/general/ · …"), for owners and admins, who manage the
 * folders; a member reads the title and the line only (a raw path told them nothing: docs/DECISIONS.md "W3"). */
type RowActions = { onRun: (s: Skill) => void; onMove: (s: Skill) => void; onEdit: (s: Skill) => void; onVersions: (s: Skill) => void }
function SkillSection({ title, hint, items, folders, testId, ...acts }: { title: string; hint?: string; items: Skill[]; folders: boolean; testId?: string } & RowActions) {
  if (!items.length) return null
  return (
    <section aria-label={title} data-testid={testId}>
      <ListHeading as="h2" className="mb-1 flex items-center gap-2">
        {title}
        {/* phones: the count as plain text, no pill */}
        <span className="rounded-full bg-subtle px-1.5 text-xs text-muted tabular-nums max-md:bg-transparent max-md:px-0 max-md:font-normal" data-testid="skill-count">{items.length}</span>
      </ListHeading>
      {hint && <p className="-mt-0.5 mb-1 text-xs text-muted" data-testid="skill-section-hint">{hint}</p>}
      {/* a page's list (ListRow scale="page"): its rows' words flush with the heading, their fill reaching out past them */}
      <ul>
        {items.map((s) => <SkillRow key={s.path} skill={s} folder={folders} {...acts} />)}
      </ul>
    </section>
  )
}

/** Where a wider skill of the same name is, as the "같은 이름" chip says it. */
const whereOf = (s: Skill, t: ReturnType<typeof useT>) =>
  s.shadowedBy?.tier === 'personal' ? t('skills.where.personal') : s.shadowedBy?.tier === 'group' ? t('skills.where.group', { group: s.shadowedBy.group?.name ?? '' }) : t('skills.where.team')

function SkillRow({ skill: s, folder, onRun, onMove, onEdit, onVersions }: { skill: Skill; folder: boolean } & RowActions) {
  const t = useT()
  // the name people type ("/estimate-docs"), with its title before it when the skill has one; the description
  // without a lead that repeats the title. No path here: the "…" menu has it (a subfolder stays as a short hint).
  const title = skillShown(s)
  const command = `/${s.name}`
  const shown = title ?? command
  // a skill a member suggested keeps their name (docs/DECISIONS.md "MC")
  const sub = s.personal || !folder ? '' : skillSubfolder(s.path)
  const line = [sub, s.suggestedBy ? t('skills.suggestedBy', { name: s.suggestedBy }) : '', skillSummary(s)].filter(Boolean).join(' · ')
  // a skill another one of its name replaced: which one runs instead (a project's: the small chip instead)
  const shadow = s.shadowedBy && !s.project ? (s.shadowedBy.tier === 'personal' ? t('skills.shadowedByPersonal') : t('skills.shadowedByGroup', { group: s.shadowedBy.group?.name ?? '' })) : ''
  const where = s.project && s.shadowedBy ? whereOf(s, t) : ''
  // a skill with a form opens it; any other starts a chat with "/<name> " in the message box, as before
  // a replaced skill is never run from here (a chat with its name runs the one that replaced it, and its form would
  // send that name too): its row opens the file, the details. A project's skill runs in its project's chats only:
  // its row opens the project, where the "/" menu has it
  const use = () => (s.shadowedBy || s.notMember ? navigateTo(skillFileLink(s.path)) : s.project ? navigateTo(`/projects/${s.project.id}`) : s.inputs?.length ? onRun(s) : navigateTo(skillChatLink(s.name)))
  return (
    // the lists' row (components/list/List.tsx): the icon, the name (at medium weight, as the "/" menu's: `strong`) and its
    // line, the uses at its end; 실행 and "…" beside it, outside its button
    <ListRow
      scale="page"
      onClick={use}
      strong
      icon={<ScrollText aria-hidden />}
      rowTitle={s.description || shown}
      name={
        <span className="flex min-w-0 items-baseline gap-1.5">
          <span className="truncate" data-testid="skill-name">{shown}</span>
          {title && <span className="shrink-0 font-mono text-meta font-normal text-faint" data-testid="skill-command">{command}</span>}
          {/* a project skill whose name a wider skill already has: that one runs (a project only adds names) */}
          {where && <span className="shrink-0 rounded-full border border-line px-1.5 text-micro font-normal text-muted" title={t('skills.sameNameTip', { where })} data-testid="skill-same-name">{t('skills.sameName', { where })}</span>}
        </span>
      }
      meta={
        (shadow || line) && (
          <>
            {shadow && <span className="block truncate" data-testid="skill-shadow-note">{shadow}</span>}
            {line && <span className="block truncate">{line}</span>}
          </>
        )
      }
      tag={s.uses ? <span title={t('skills.usesHint')}>{t('skills.uses', { uses: s.uses })}</span> : undefined}
      end={!s.shadowedBy && !s.notMember && <span className="sr-only">{t('skills.use')}</span>}
      testId="skill-use"
      li={{ className: clsx(s.shadowedBy && 'opacity-70'), 'data-testid': 'skill-row', 'data-path': s.path, 'data-shadowed': s.shadowedBy ? s.shadowedBy.tier : undefined }}
      actions={
        <>
          {!!s.inputs?.length && !s.shadowedBy && !s.project && !s.notMember && (
            <IconButton label={t('skillForm.runNamed', { name: shown })} onClick={() => onRun(s)} data-testid="skill-run">
              <Play size={16} aria-hidden />
            </IconButton>
          )}
          <SkillMenu skill={s} onUse={s.shadowedBy || s.notMember ? null : use} onMove={() => onMove(s)} onEdit={() => onEdit(s)} onVersions={() => onVersions(s)} />
        </>
      }
    />
  )
}

/** A row's "…": on a computer a small menu under it, the file's path at its foot; on a phone (below 768px) a 44px "…"
 * and a bottom sheet with the skill's name on top and no path (rooms/MenuButton.tsx, the app's one sheet). */
type MenuProps = { skill: Skill; onUse: (() => void) | null; onMove: (() => void) | null; onEdit: (() => void) | null; onVersions: (() => void) | null; editLabel: string }
function SkillMenu(props: { skill: Skill; onUse: (() => void) | null; onMove: () => void; onEdit: () => void; onVersions: () => void }) {
  const t = useT()
  const me = useMe()
  const phone = useMediaQuery('(max-width: 767.98px)')
  // a free-roam demo: no "Move" (QA TC-5616). The visitor's one person may not write at the other levels, so the
  // dialog only offered disabled places with no word why
  const freeRoam = useFreeRoam()
  // a shared skill (the team's, a group's, a project's) has versions and takes edits: the owner and admins edit it, others
  // suggest an edit (the dialog asks the server which, so a member who manages a group's skills saves at once too); a
  // personal skill is the person's own file, a guest suggests nothing
  const shared = !props.skill.personal
  const admin = isAdmin(me)
  const shown: MenuProps = {
    // Move: a team skill only for the owner and admins (QA TC-9544: a member saw every place disabled); one's own, a
    // group's and a project's skills as before (the dialog says where each can go)
    // and a team's or group's skill only for who approves changes to it (the server's mayChange; an older server: the
    // owner and admins for a team skill)
    ...props, onMove: freeRoam || (!props.skill.personal && !props.skill.project && (props.skill.mayChange === false || (props.skill.mayChange === undefined && !admin && !props.skill.group))) ? null : props.onMove,
    onEdit: shared && !freeRoam && !isGuestMe(me) ? props.onEdit : null,
    onVersions: shared ? props.onVersions : null,
    // the server says whether this person changes it at once (QA TC-9551: a team skill manager on a group's skill saw
    // Suggest edit); an older server: the owner and admins, and a project's skill
    editLabel: (props.skill.mayChange ?? (admin || !!props.skill.project)) ? t('skillEdit.menuEdit') : t('skillEdit.menuSuggest'),
  }
  return phone ? <SkillSheet {...shown} /> : <SkillDropdown {...shown} />
}

function SkillSheet({ skill: s, onUse, onMove, onEdit, onVersions, editLabel }: MenuProps) {
  const t = useT()
  const name = skillShown(s) ?? `/${s.name}`
  return (
    <MenuButton
      label={t('skills.moreNamed', { name })}
      tip={t('common.more')}
      sheetTitle={name}
      muted
      className="shrink-0"
      buttonClassName="size-11"
      testId="skill-more"
      items={[
        ...(onUse ? [{ label: t('skills.use'), icon: <MessageSquarePlus size={18} aria-hidden />, onSelect: onUse }] : []),
        { label: t('skills.viewFile'), icon: <FileText size={18} aria-hidden />, onSelect: () => navigateTo(skillFileLink(s.path)), testId: 'skill-file' },
        ...(onEdit ? [{ label: editLabel, icon: <PenLine size={18} aria-hidden />, onSelect: onEdit, testId: 'skill-edit-open' }] : []),
        ...(onVersions ? [{ label: t('skillEdit.menuVersions'), icon: <History size={18} aria-hidden />, onSelect: onVersions, testId: 'skill-versions-open' }] : []),
        ...(onMove ? [{ label: t('skills.move'), icon: <ArrowRightLeft size={18} aria-hidden />, onSelect: onMove, testId: 'skill-move-open' }] : []),
      ]}
    />
  )
}

function SkillDropdown({ skill: s, onUse, onMove, onEdit, onVersions, editLabel }: MenuProps) {
  const t = useT()
  const place = useTeamPlace()
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const menuItems = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
  useEffect(() => {
    if (!open) return
    menuItems()[0]?.focus()
    // not on losing focus: Safari moves focus off a button when it is pressed, and the click would find the menu gone
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.stopPropagation() // only the menu: not an open file or browser panel too (Layout)
      setOpen(false)
      box.current?.querySelector('button')?.focus() // Tab then moves on from the "…" button
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const items = menuItems()
      const at = items.indexOf(document.activeElement as HTMLElement)
      items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
    }
  }
  const item = 'flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm -outline-offset-2 hover:bg-hover focus:bg-hover'
  return (
    <div ref={box} className="relative shrink-0" onKeyDown={onKeyDown}>
      <IconButton label={t('skills.moreNamed', { name: skillShown(s) ?? `/${s.name}` })} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid="skill-more">
        <MoreHorizontal size={16} aria-hidden />
      </IconButton>
      {open && (
        <div role="menu" aria-label={t('skills.moreNamed', { name: skillShown(s) ?? `/${s.name}` })} className="absolute top-full right-0 z-30 mt-1 w-64 rounded-lg border border-line-soft bg-surface p-1 shadow-pop animate-pop-in">
          {onUse && (
            <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); onUse() }}>
              <MessageSquarePlus size={14} aria-hidden /> {t('skills.use')}
            </button>
          )}
          <button role="menuitem" type="button" className={item} onClick={() => navigateTo(skillFileLink(s.path))} data-testid="skill-file">
            <FileText size={14} aria-hidden /> {t('skills.viewFile')}
          </button>
          {onEdit && (
            <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); onEdit() }} data-testid="skill-edit-open">
              <PenLine size={14} aria-hidden /> {editLabel}
            </button>
          )}
          {onVersions && (
            <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); onVersions() }} data-testid="skill-versions-open">
              <History size={14} aria-hidden /> {t('skillEdit.menuVersions')}
            </button>
          )}
          {/* to another level: the team, a group, a project's chats, only me (skills/MoveSkillDialog.tsx) */}
          {onMove && (
            <button role="menuitem" type="button" className={item} onClick={() => { setOpen(false); onMove() }} data-testid="skill-move-open">
              <ArrowRightLeft size={14} aria-hidden /> {t('skills.move')}
            </button>
          )}
          {/* where the file is, for people who manage skills (the row itself keeps to the name and the description) */}
          <p className="mt-1 border-t border-line px-2 pt-1.5 pb-1 text-micro break-all text-faint" title={t('skills.pathLine', { path: s.path })} data-testid="skill-path">{place(s.path)}</p>
        </div>
      )}
    </div>
  )
}
