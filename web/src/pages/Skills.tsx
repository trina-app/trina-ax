// 팀 스킬 (docs/DECISIONS.md "팀 스킬 관리"): the skills I can use (everyone, read-only: components/AvailableSkills.tsx),
// suggestions to review for the folders I manage ([등록] writes the skill under skills/, [거절] turns it down), my own
// suggestions with their status, and for the owner and admins every recent change under skills/ with a link to its
// version history (where the previous version can be restored). The owner and admins also read, under the heading, who
// can change the team skills, with [바꾸기] (admin/SkillManagers.tsx). Quiet on purpose: rows keep to a line or two, the
// details open on demand. /skills?run=<path> opens that skill's form (components/skills/SkillForm.tsx; the invite
// link and the welcome steps link here).
// Members contribute (docs/DECISIONS.md "MC"): 검토 groups the suggestions by person, so three members give three
// groups; a skill folder from a member's computer reads as such (its app, its files, a path on their computer, a team
// skill of the same name) and is registered as skills/<folder name>/ with its files. /skills?batch=<id> (the Inbox
// line of a batch) opens 검토 at that person. /skills?catalog=open ("스킬 넣기" on Home and in the goal card) opens the
// ready-made skills the team lacks, unfolded, for owners and admins.
// 검토 대기 shows only what waits (the owner, 2026-11-16: a suggestion registered weeks ago sat there, so the tab looked
// like work): waiting suggestions and share proposals. What was decided is under them in "검토함", folded (ListSection),
// so nothing is lost: a registration, and a turn-down with its note, which 최근 변경 does not have. A person's heading only
// when it helps (several people, or several of one person). Folders are said in words (팀 스킬, a group's name), not as
// paths. docs/decisions/20261116-skills-review-tab.md
// The lists are read side by side and kept (store/listCache.ts): a visit after the first shows them at once and reads
// them again behind it (docs/DECISIONS.md "Lists, Search and Settings open at once").
import clsx from 'clsx'
import { Bot, History, Lightbulb, Search, Trash2, Users } from 'lucide-react'
import { useEffect, useId, useRef, useState } from 'react'
import { useLocation, useNavigate, useSearchParams } from 'react-router-dom'
import { isSkillName, SKILL_SHARE_LIMITS, skillLabel, type SkillChange, type SkillShare, type SkillSuggestion, type SkillsOverview } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { formatDateTime, formatSize } from '../lib/format'
import { FILES_TRASH, navigateTo } from '../lib/nav'
import { useFolderWords } from '../lib/folderLabels'
import { useTeamPlace } from '../lib/teamPlace'
import { skillFolderWords, skillPlaceWords } from '../lib/skillPlaces'
import { useLocale, useT } from '../i18n'
import { readCached, useCachedRead } from '../store/listCache'
import { skillsChanged } from '../store/live'
import { rememberSkillsWaiting } from '../store/skillsWaiting'
import { isAdmin, useMeStrict } from '../store/session'
import { toast } from '../store/ui'
import { AVAILABLE_KEY, AvailableSkills, readAvailable } from '../components/AvailableSkills'
import { ListHeading, ListRow, ListSection } from '../components/list/List'
import { Markdown } from '../components/Markdown'
import { SkillIssues } from '../components/SkillIssues'
import { SkillListNote } from '../components/SkillListNote'
import { SkillFormDialog } from '../components/skills/SkillForm'
import { SkillEditorsLine } from './admin/SkillManagers'
import { FileChanges } from '../components/skills/SkillDiff'
import { Badge, Button, EmptyState, ErrorNote, Field, Modal, Skeleton, StickyHeader, TabPanel, Tabs, inputCls, pageColumn, promptDialog, useMediaQuery } from '../components/ui'

type Tab = 'skills' | 'review' | 'mine' | 'changes'

/** a changed file's version history, a folder; a deleted one is in 파일 › 휴지통 (as the server's notice links:
 * server/src/skills/changes.ts historyLink) */
const historyLink = (c: SkillChange) => {
  if (c.change === 'delete') return FILES_TRASH
  const dir = c.path.includes('/') ? c.path.slice(0, c.path.lastIndexOf('/')) : ''
  if (c.kind === 'folder') return `/files?path=${encodeURIComponent(c.path)}`
  return `/files?path=${encodeURIComponent(dir)}&select=${encodeURIComponent(c.path)}&history=${encodeURIComponent(c.path)}`
}

/** 팀 스킬's lists, kept together (store/listCache.ts) */
interface SkillsPage {
  overview: SkillsOverview
  mine: SkillSuggestion[]
  /** the suggestions for the folders the person manages, waiting ones first, decided ones after them: null when the
   * person manages no skills folder */
  review: SkillSuggestion[] | null
  shares: SkillShare[]
  /** every recent change under skills/: the owner and admins only */
  changes: SkillChange[] | null
}

/** The page's lists in two rounds of requests side by side (before: five one after another): the overview, my
 * suggestions and the changes, then what the overview says there is to review. */
async function readSkillsPage(admin: boolean): Promise<SkillsPage> {
  const [overview, mine, changes] = await Promise.all([
    api.call(API.skillsOverview),
    api.call(API.listSkillSuggestions, { query: { scope: 'mine', limit: 100 } }).then((r) => r.items),
    admin ? api.call(API.listSkillChanges, { query: { limit: 100 } }).then((r) => r.items) : Promise.resolve(null),
  ])
  const [review, shares] = await Promise.all([
    overview.managedFolders.length ? api.call(API.listSkillSuggestions, { query: { scope: 'review', limit: 100 } }).then((r) => r.items) : Promise.resolve(null),
    // share proposals to the person's groups that others made (the server lists only what they may apply)
    overview.sharesToReview ? api.call(API.listSkillShares, { query: { scope: 'review' } }).then((r) => r.items) : Promise.resolve([]),
  ])
  // the navigation's count (store/skillsWaiting.ts) follows what this page just read
  rememberSkillsWaiting(overview)
  return { overview, mine, review, shares, changes }
}

export default function Skills() {
  const t = useT()
  const locale = useLocale()
  const me = useMeStrict()
  const [params, setParams] = useSearchParams()
  // the page's lists as this window last read them (store/listCache.ts): a visit after the first shows them at once
  const admin = isAdmin(me)
  const page = useCachedRead<SkillsPage>(`skills:page:${admin ? 'admin' : 'member'}`, () => readSkillsPage(admin))
  const overview = page.data?.overview ?? null
  const error = page.failed ? errorText(page.failed, locale, t('error.network')) : null
  // a manager of a skills folder (the team's, or a group's: docs/DECISIONS.md "Group skills"), or someone with a share
  // proposal to one of their groups to apply
  const manages = !!overview?.managedFolders.length || !!overview?.sharesToReview
  const [tab, setTab] = useState<Tab>(params.get('mine') ? 'mine' : params.get('review') || params.get('batch') ? 'review' : 'skills')
  // ?batch=<id>: the person whose batch the Inbox line named, once the review list is in
  const [batch, setBatch] = useState<string | null>(params.get('batch'))
  const [query, setQuery] = useState('')
  const review = page.data?.review ?? null
  // 검토 대기: what waits; what was decided goes under it, folded
  // (a person with only share proposals manages no folder: no suggestion can wait for them)
  const waitingList = review?.filter((s) => s.status === 'pending') ?? (overview && !overview.managedFolders.length ? [] : null)
  const reviewed = review?.filter((s) => s.status !== 'pending') ?? []
  const mine = page.data?.mine ?? null
  const changes = page.data?.changes ?? null
  const shares = page.data?.shares ?? null
  const [open, setOpen] = useState<SkillSuggestion | null>(null)
  // ?run=<path>: that skill's form, on top of the page; closing it takes the parameter out of the address, or goes back
  // to the page that opened it when its link said where (`state.back`, a path in this app)
  const run = params.get('run')
  const navigate = useNavigate()
  const location = useLocation()
  const back = (location.state as { back?: unknown } | null)?.back
  const closeRun = () => {
    if (typeof back === 'string' && back.startsWith('/') && !back.startsWith('//')) return navigate(back, { replace: true })
    const next = new URLSearchParams(params)
    next.delete('run')
    setParams(next, { replace: true })
  }

  const load = page.reload
  useEffect(() => skillsChanged.on(() => void load()), [load])
  // the skills tab's list waits for the overview to show; its read does not (the list joins it)
  useEffect(() => void readCached(AVAILABLE_KEY, readAvailable).catch(() => {}), [])
  // a link chose the tab: "my suggestions" (its ?mine= is gone from the address by then) or 스킬 넣기's open catalog
  const linkedTab = useRef(!!params.get('mine') || params.get('catalog') === 'open')
  // first visit: managers land on what waits for them
  useEffect(() => {
    if (overview && !linkedTab.current && overview.pendingReview + (overview.sharesToReview ?? 0) > 0) setTab('review')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [overview === null])
  // a banner's link while already on this page; ?mine= goes once applied, like ?review=, so the same link works again
  useEffect(() => {
    if (params.get('mine')) {
      linkedTab.current = true
      setTab('mine')
      const next = new URLSearchParams(params)
      next.delete('mine')
      setParams(next, { replace: true })
    } else if (params.get('review')) setTab('review')
    else if (params.get('batch')) {
      setTab('review')
      setBatch(params.get('batch'))
      const next = new URLSearchParams(params)
      next.delete('batch')
      setParams(next, { replace: true })
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params])
  // a banner's link: /skills?review=<id> opens that suggestion
  useEffect(() => {
    const id = params.get('review')
    if (!id || !review) return
    const s = review.find((x) => x.id === id)
    if (s) setOpen(s)
    else api.call(API.getSkillSuggestion, { params: { id } }).then((x) => x.canReview && setOpen(x), () => {})
    setParams({}, { replace: true })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [review, params])

  // suggestions and share proposals to the person's groups, together
  const waiting = (overview?.pendingReview ?? 0) + (overview?.sharesToReview ?? 0)
  const count = waiting ? ` (${waiting})` : ''
  // `short`: a phone's word, so the four fit the width (components/ui.tsx Tabs)
  const tabs: { id: Tab; label: string; short: string }[] = [
    // what everyone can use, members included (before: a member's page listed no skill at all)
    { id: 'skills', label: t('skills.tabSkills'), short: t('skills.tabSkillsShort') },
    ...(manages ? [{ id: 'review' as const, label: `${t('skills.tabReview')}${count}`, short: `${t('skills.tabReviewShort')}${count}` }] : []),
    { id: 'mine', label: t('skills.tabMine'), short: t('skills.tabMineShort') },
    ...(isAdmin(me) ? [{ id: 'changes' as const, label: t('skills.tabChanges'), short: t('skills.tabChangesShort') }] : []),
  ]
  const current = tabs.some((x) => x.id === tab) ? tab : 'skills'
  const panels = useId()

  return (
    <div className="flex h-full flex-col overflow-y-auto">
      <div className={clsx(pageColumn, 'p-4 sm:p-6')}>
        <StickyHeader className="-mt-3 mb-2 flex flex-wrap items-center gap-x-4 gap-y-3 py-3" testId="skills-header">
          {/* phones: the top bar says the name (components/PhoneTopBar.tsx) */}
          <h1 className="text-title font-semibold tracking-tight max-md:sr-only">{t('skills.title')}</h1>
          {overview && <Tabs segmented value={current} onChange={setTab} items={tabs} label={t('skills.title')} panels={panels} />}
          {overview && current === 'skills' && (
            <div className="relative w-full sm:ml-auto sm:w-56">
              <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
              <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('skills.search')} aria-label={t('skills.search')} className={`${inputCls} pl-9`} data-testid="skill-search" />
            </div>
          )}
        </StickyHeader>
        {/* the owner and admins: who can change the team skills, one line (members and other skill managers do not see it),
            on the skills' own tab only: the other tabs start with their list */}
        {isAdmin(me) && current === 'skills' && <SkillEditorsLine key={`editors-${me.user.id}`} className="mb-4 max-md:mt-3.5" />}
        <SkillIssues key={`issues-${me.user.id}`} className="mb-5" />
        <SkillListNote list={overview?.aiList} className="mb-5" />
        {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
        {!overview && !error && <Skeleton lines={5} />}
        {overview && (
          <TabPanel base={panels} value={current}>
            {current === 'skills' && <AvailableSkills key={`skills-${me.user.id}`} query={query} catalogOpen={params.get('catalog') === 'open'} />}
            {current === 'review' && (
              <>
                <ShareReviews items={shares} />
                {/* nothing waits and no proposal either: the plain empty state */}
                {!(waitingList?.length === 0 && shares?.length) && <SuggestionList items={waitingList} empty={t('skills.noReview')} onOpen={setOpen} testId="review-list" grouped focusBatch={batch} />}
                {reviewed.length > 0 && (
                  <ListSection id={`${panels}-reviewed`} label={t('skills.reviewed')} count={reviewed.length} foldKey="skills:reviewed" folded labelTestId="reviewed-head" className="mt-6" data-testid="reviewed-section">
                    <SuggestionList items={reviewed} empty="" testId="reviewed-list" />
                  </ListSection>
                )}
              </>
            )}
            {current === 'mine' && <SuggestionList items={mine} empty={t('skills.noMineFiles')} testId="mine-list" onView={setOpen} />}
            {current === 'changes' && <ChangeList items={changes} />}
          </TabPanel>
        )}
      </div>
      {run && <SkillFormDialog key={run} path={run} onClose={closeRun} />}
      {open && overview && (
        <ReviewDialog
          s={open}
          folders={overview.suggestFolders.filter((f) => overview.managedFolders.some((m) => f === m || f.startsWith(m + '/')))}
          onClose={() => setOpen(null)}
          onDone={() => {
            setOpen(null)
            skillsChanged.emit()
          }}
        />
      )}
    </div>
  )
}

/** Share proposals (내 스킬 가져오기) that others made to one of the person's groups (docs/DECISIONS.md "Group skills"):
 * one row each, who and which group, opening the share page where the person applies or leaves it. */
function ShareReviews({ items }: { items: SkillShare[] | null }) {
  const t = useT()
  if (!items?.length) return null
  return (
    <section className="mb-5" aria-label={t('skills.sharesToReview')} data-testid="share-review-list">
      <ListHeading as="h2" className="mb-1">{t('skills.sharesToReview')}</ListHeading>
      {/* the page's lists' density (ListRow scale="page"), as the skills under it */}
      <ul>
        {items.map((s) => (
          <ListRow
            scale="page"
            key={s.id}
            to={`/skills/share/${s.id}`}
            icon={<Users />}
            name={t('skills.shareRow', { who: s.proposer?.name ?? '', group: s.targetGroup?.name ?? '', n: s.candidates.filter((c) => c.group !== 'excluded').length })}
            testId="share-review-row"
            link={{ 'data-id': s.id }}
          />
        ))}
      </ul>
    </section>
  )
}

function StatusBadge({ s }: { s: SkillSuggestion }) {
  const t = useT()
  // an applied edit is not a registered skill
  return <Badge tone={s.status === 'approved' ? 'ok' : s.status === 'rejected' ? 'danger' : 'warn'}>{s.edit && s.status === 'approved' ? t('skills.status.applied') : t(`skills.status.${s.status}`)}</Badge>
}

/** A skill folder's app by its own name. */
const appName = (app: 'claude' | 'codex') => (app === 'codex' ? 'Codex' : 'Claude')
/** The name a person reads: a skill folder's title (else its folder name as words); another suggestion's name. */
const suggestionTitle = (s: SkillSuggestion, t: ReturnType<typeof useT>) => (s.edit ? t('skills.editOf', { name: s.edit.skill.title }) : s.source.kind === 'folder' ? skillLabel({ name: s.name, title: s.folder?.title }) : s.name)

// the places in words: lib/skillPlaces.ts (the suggestion dialog says them too)
export { skillFolderWords, skillPlaceWords }

/** The suggestions in groups by who sent them, in the order the list has them (waiting first). */
export function byPerson(items: readonly SkillSuggestion[]): { id: string; name: string; items: SkillSuggestion[] }[] {
  const groups = new Map<string, { id: string; name: string; items: SkillSuggestion[] }>()
  for (const s of items) {
    const g = groups.get(s.suggester.id) ?? { id: s.suggester.id, name: s.suggester.name, items: [] }
    g.items.push(s)
    groups.set(s.suggester.id, g)
  }
  return [...groups.values()]
}

function SuggestionList({ items, empty, onOpen, onView, testId, grouped, focusBatch }: { items: SkillSuggestion[] | null; empty: string; onOpen?: (s: SkillSuggestion) => void; onView?: (s: SkillSuggestion) => void; testId: string; grouped?: boolean; focusBatch?: string | null }) {
  const t = useT()
  const locale = useLocale()
  const words = useFolderWords()
  const place = useTeamPlace()
  const list = useRef<HTMLDivElement>(null)
  // the Inbox line of a batch: its person's group comes into view
  const focusPerson = focusBatch ? items?.find((s) => s.batchId === focusBatch)?.suggester.id ?? null : null
  useEffect(() => {
    if (!focusPerson) return
    const el = [...(list.current?.querySelectorAll<HTMLElement>('[data-person]') ?? [])].find((x) => x.getAttribute('data-person') === focusPerson)
    el?.scrollIntoView?.({ block: 'start' })
  }, [focusPerson])
  if (!items) return <Skeleton lines={3} />
  if (!items.length) return <EmptyState icon={<Lightbulb size={22} />} title={empty} />
  const groups = grouped ? byPerson(items) : []
  // a person's heading only when it helps: several people, or several of one person (one row says its person itself)
  const headed = groups.length > 1 || (groups[0]?.items.length ?? 0) > 1
  const meta = (s: SkillSuggestion) => [
    // a waiting one says where it would go ("into Team skills"); a decided one only the place: nothing is left to do;
    // an edit names its skill in its title already
    ...(s.edit ? [] : [s.folder ? t('skills.folderMeta', { app: appName(s.folder.app), n: s.folder.files.length })
      : s.status === 'pending' ? t('skills.into', { folder: skillPlaceWords(s, t, words.path) }) : skillPlaceWords(s, t, words.path)]),
    // under a person's heading: the heading names the person
    headed ? formatDateTime(s.createdAt, locale) : t('skills.by', { name: s.suggester.name, time: formatDateTime(s.createdAt, locale) }),
    ...(s.reviewer ? [t('skills.reviewedBy', { name: s.reviewer.name })] : []),
  ].join(' · ')
  const rows = (group: SkillSuggestion[]) => (
    <ul className="divide-y divide-line" data-testid={grouped ? undefined : testId}>
      {group.map((s) => (
        <li key={s.id} className="flex flex-wrap items-start gap-3 py-3 text-sm" data-testid="suggestion" data-id={s.id} data-status={s.status} data-kind={s.source.kind}>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-2">
              <span className="font-medium">{suggestionTitle(s, t)}</span>
              {s.folder && <span className="font-mono text-xs text-faint">/{s.name}</span>}
              {/* in the review tab ("검토 대기") a waiting row needs no badge saying so; decided ones keep theirs */}
              {!(onOpen && s.status === 'pending') && <StatusBadge s={s} />}
            </span>
            {s.description && <span className="mt-0.5 block truncate text-xs text-muted" title={s.description}>{s.edit ? t('skills.editReason', { reason: s.description }) : s.description}</span>}
            {/* a phone shows the whole line on two rows ("… · reviewed by <name>" was cut); a computer keeps one */}
            <span className="block text-xs text-faint md:truncate" title={meta(s)} data-testid="suggestion-meta">{meta(s)}</span>
            {s.status === 'pending' && s.folder?.sameName && <span className="block text-xs text-warn" data-testid="suggestion-same-name">{t('skills.folderSameName', { title: s.folder.sameName.title })}</span>}
            {s.status === 'pending' && s.folder?.personalPath && <span className="block text-xs text-warn">{t('skills.folderPersonalPath')}</span>}
            {s.reviewNote && <span className="block text-xs text-muted" data-testid="review-note">{t('skills.reviewNote', { note: s.reviewNote })}</span>}
            {s.resultPath && !s.edit && (
              // where it was registered: a quiet link in the line's grey (before: the accent colour, which read as an error)
              <button type="button" className="block text-left text-xs text-muted underline decoration-line-strong underline-offset-4 hover:text-ink" onClick={() => navigateTo(`/files?path=${encodeURIComponent(s.resultPath!.slice(0, s.resultPath!.lastIndexOf('/')))}&select=${encodeURIComponent(s.resultPath!)}`)} data-testid="suggestion-result">
                {t('skills.resultAt', { path: place(s.resultPath) })}
              </button>
            )}
          </span>
          {onOpen && s.status === 'pending' && s.canReview && (
            // one per waiting row: quiet, so a list of several is not a column of primaries (the dialog has the primary)
            <Button size="sm" onClick={() => onOpen(s)} data-testid="review-open">
              {t('skills.review')}
            </Button>
          )}
          {/* my own waiting edit: its changes before → after (read only) */}
          {onView && s.status === 'pending' && s.edit && (
            <Button size="sm" variant="ghost" onClick={() => onView(s)} data-testid="suggestion-view">
              {t('skills.viewChanges')}
            </Button>
          )}
        </li>
      ))}
    </ul>
  )
  if (!grouped) return rows(items)
  return (
    <div ref={list} className="space-y-5" data-testid={testId}>
      {groups.map((g) => (
        <section key={g.id} data-testid="review-group" data-person={g.id} className="scroll-mt-20">
          {headed && <ListHeading className="border-b border-line pb-1.5" testId="review-group-head">{t('skills.groupBy', { name: g.name, n: g.items.length })}</ListHeading>}
          {rows(g.items)}
        </section>
      ))}
    </div>
  )
}

function ChangeList({ items }: { items: SkillChange[] | null }) {
  const t = useT()
  const locale = useLocale()
  const place = useTeamPlace()
  if (!items) return <Skeleton lines={3} />
  if (!items.length) return <EmptyState icon={<History size={22} />} title={t('skills.noChanges')} />
  return (
    <ul className="divide-y divide-line" data-testid="change-list">
      {items.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-2 py-2.5 text-sm" data-testid="skill-change">
          <Badge tone={c.change === 'delete' ? 'danger' : 'neutral'}>{t(`skills.change.${c.change}`)}</Badge>
          <span className="min-w-0 flex-1">
            {/* a phone shows the whole place on two lines (QA TC-9545: "QA-Design 폴더 › s…") */}
            <span className="block text-xs break-words md:truncate" title={c.path}>
              {place(c.path)}
              {c.kind === 'skill' || c.kind === 'rule' ? <span className="ml-1 font-sans text-faint">({t(`skills.kind.${c.kind}`)})</span> : null}
            </span>
            <span className="block text-xs text-faint">
              {c.actor?.name ?? '—'} · {formatDateTime(c.at, locale)}
              {c.from ? ` · ${t('skills.change.from', { path: place(c.from) })}` : ''}
              {c.group ? ` · ${t('skills.fromGroup', { group: c.group.name })}` : ''}
              {c.suggestedBy ? ` · ${t('skillVersions.fromSuggestion', { name: c.suggestedBy.name })}` : ''}
            </span>
          </span>
          {c.byAi && (
            <Badge tone="accent">
              <Bot size={12} className="mr-0.5 inline" aria-hidden />
              {t('skills.change.ai')}
            </Badge>
          )}
          <Button size="sm" variant="ghost" onClick={() => navigateTo(historyLink(c))}>
            {c.change === 'delete' ? <><Trash2 size={13} aria-hidden /> {t('files.trash')}</> : <><History size={13} aria-hidden /> {t('skills.change.history')}</>}
          </Button>
        </li>
      ))}
    </ul>
  )
}

/** A skill folder's name as the server takes it (skills/<name>/SKILL.md; shared isSkillName): lowercase letters in any
 * language and digits in words joined by single hyphens, at most 64. */
export const folderNameOk = (raw: string) => isSkillName(raw.trim().normalize('NFC'))

function ReviewDialog(props: { s: SkillSuggestion; folders: string[]; onClose: () => void; onDone: () => void }) {
  // a waiting new skill the reviewer turned into an edit to the skill of its name (as-edit) is reviewed as an edit
  const [s, setS] = useState(props.s)
  // one already approved or turned down (an Activity line opened later): what happened, nothing to press (QA TC-9543)
  if (s.status !== 'pending') return <HandledDialog s={s} onClose={props.onClose} />
  return s.edit ? <EditReviewDialog s={s} onClose={props.onClose} onDone={props.onDone} /> : <NewSkillReviewDialog {...props} s={s} onAsEdit={setS} />
}

/** A suggestion someone already decided: "Already handled", applied or turned down by whom, the reason; Close only. */
function HandledDialog({ s, onClose }: { s: SkillSuggestion; onClose: () => void }) {
  const t = useT()
  const locale = useLocale()
  const title = s.edit ? t('skills.editOf', { name: s.edit.skill.title }) : suggestionTitle(s, t)
  const outcome = s.status === 'approved' ? (s.edit ? t('skills.status.applied') : t('skills.status.approved')) : t('skills.status.rejected')
  return (
    <Modal open onClose={onClose} width={560} title={t('skills.handledTitle')} footer={<Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>}>
      <div className="space-y-2 text-sm" data-testid="review-handled" data-status={s.status}>
        <p className="font-medium text-ink">{title}</p>
        <p className="text-xs text-faint">{t('skills.by', { name: s.suggester.name, time: formatDateTime(s.createdAt, locale) })}</p>
        {s.description && <p className="text-ink">{s.edit ? t('skills.editReason', { reason: s.description }) : s.description}</p>}
        <p role="note" className="rounded-lg bg-subtle px-3 py-2 text-xs text-muted" data-testid="review-handled-note">
          {s.reviewer ? t('skills.handledNote', { outcome, name: s.reviewer.name }) : t('skills.handledNoteNoName', { outcome })}
        </p>
        {s.reviewNote && <p className="text-xs text-muted">{t('skills.reviewNote', { note: s.reviewNote })}</p>}
      </div>
    </Modal>
  )
}

/** A suggested edit to a skill (docs/decisions/20261130-team-skill-edit-suggestions.md): the reason, each changed file
 * against the skill's text now (a note when the skill changed since it was written), [Apply] (a new version, the
 * suggester credited) or [Decline] with a reason that goes back to them. */
function EditReviewDialog({ s: first, onClose, onDone }: { s: SkillSuggestion; onClose: () => void; onDone: () => void }) {
  const t = useT()
  const locale = useLocale()
  // the lists carry the diff too; the dialog reads it once more so it is against the text now
  const [s, setS] = useState(first)
  useEffect(() => {
    let live = true
    api.call(API.getSkillSuggestion, { params: { id: first.id } }).then((x) => live && setS(x), () => {})
    return () => { live = false }
  }, [first.id])
  const edit = s.edit!
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const run = async (what: 'approve' | 'reject') => {
    let note: string | null = null
    if (what === 'reject') {
      note = await promptDialog({ title: t('skills.decline'), label: t('skills.rejectNote'), confirm: t('skills.decline'), allowEmpty: true, maxLength: 500, quiet: true })
      if (note === null) return
    }
    setBusy(what)
    setError(null)
    try {
      if (what === 'approve') {
        // an edit is applied as the server kept it: the body's fields are a new skill's and not read for an edit
        await api.call(API.approveSkillSuggestion, { params: { id: s.id }, body: { targetFolder: s.targetFolder, name: s.name, description: s.description, content: s.content.trim() ? s.content : '.' } })
        toast({ level: 'success', text: t('skills.applied', { name: edit.skill.title }) })
      } else {
        await api.call(API.rejectSkillSuggestion, { params: { id: s.id }, body: note ? { note } : {} })
        toast({ level: 'success', text: t('skills.rejectedToast') })
      }
      onDone()
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(null)
      // another reviewer decided it meanwhile: read it again, so the handled view shows
      api.call(API.getSkillSuggestion, { params: { id: s.id } }).then((x) => setS(x), () => {})
    }
  }
  if (s.status !== 'pending') return <HandledDialog s={s} onClose={onClose} />
  return (
    <Modal
      open
      onClose={onClose}
      width={720}
      title={s.canReview ? t('skills.reviewEditTitle') : t('skills.myEditTitle')}
      footer={
        <>
          {s.canReview ? (
            <>
              <Button variant="ghost" className="mr-auto" busy={busy === 'reject'} disabled={!!busy} onClick={() => run('reject')} data-testid="review-reject">
                {t('skills.decline')}
              </Button>
              <Button variant="ghost" onClick={onClose}>{t('common.cancel')}</Button>
              <Button variant="primary" busy={busy === 'approve'} disabled={!!busy || edit.gone || !edit.files.length} onClick={() => run('approve')} data-testid="review-approve">
                {t('skills.apply')}
              </Button>
            </>
          ) : (
            <Button variant="ghost" onClick={onClose}>{t('common.close')}</Button>
          )}
        </>
      }
    >
      <div className="space-y-3" data-testid="review-edit">
        <p className="text-sm font-medium text-ink">{t('skills.editOf', { name: edit.skill.title })}</p>
        <p className="text-xs text-faint">{t('skills.by', { name: s.suggester.name, time: formatDateTime(s.createdAt, locale) })}</p>
        {s.description && <p className="text-sm text-ink" data-testid="review-edit-reason">{t('skills.editReason', { reason: s.description })}</p>}
        {edit.gone ? (
          <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn" data-testid="review-edit-gone">{t('skills.editGone')}</p>
        ) : (
          <>
            {edit.stale && <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn" data-testid="review-edit-stale">{t('skills.editStale', { base: edit.baseVersion ?? 0, now: edit.currentVersion ?? 0 })}</p>}
            {edit.files.length ? <FileChanges files={edit.files} /> : <p className="text-sm text-muted" data-testid="review-edit-same">{t('skills.editSame')}</p>}
            {s.canReview && <p className="text-xs text-muted">{t('skills.editApplyWarn')}</p>}
          </>
        )}
        {error && <p role="alert" className="text-sm text-danger">{error}</p>}
      </div>
    </Modal>
  )
}

function NewSkillReviewDialog({ s, folders, onClose, onDone, onAsEdit }: { s: SkillSuggestion; folders: string[]; onClose: () => void; onDone: () => void; onAsEdit: (s: SkillSuggestion) => void }) {
  const t = useT()
  const locale = useLocale()
  const words = useFolderWords()
  const place = useTeamPlace()
  const isDir = s.source.kind === 'folder'
  // a skill folder: the files that go with it, with their text (GET …/:id gives it to its reviewer), so the owner reads
  // everything the team's AI would read, not only SKILL.md
  const [full, setFull] = useState<SkillSuggestion['folder'] | null>(null)
  useEffect(() => {
    if (!isDir) return
    let live = true
    api.call(API.getSkillSuggestion, { params: { id: s.id } }).then((x) => live && setFull(x.folder ?? null), () => {})
    return () => { live = false }
  }, [isDir, s.id])
  const dir = isDir ? full ?? s.folder ?? null : null
  // a skill folder goes into a folder of skills, never into another skill's folder (the server refuses that too)
  const [skillDirs, setSkillDirs] = useState<string[] | null>(null)
  // a skill the team or a group already has under this name: the review offers it as an edit to that skill instead
  const [taken, setTaken] = useState<{ path: string; title: string } | null>(null)
  useEffect(() => {
    let live = true
    api.call(API.listSkills).then((r) => {
      if (!live) return
      if (isDir) setSkillDirs(r.items.filter((x) => /\/SKILL\.md$/i.test(x.path)).map((x) => x.path.slice(0, x.path.lastIndexOf('/'))))
      const key = (n: string) => n.normalize('NFC').trim().toLowerCase().replace(/[\s_]+/g, '-')
      const same = r.items.find((x) => !x.personal && !x.project && key(x.name) === key(s.name))
      setTaken(same ? { path: same.path, title: same.title?.trim() || same.name } : s.folder?.sameName ?? null)
    }, () => live && setSkillDirs([]))
    return () => { live = false }
  }, [isDir, s.name, s.folder?.sameName])
  const [converting, setConverting] = useState(false)
  const asEdit = async () => {
    if (!taken) return
    setConverting(true)
    setError(null)
    try {
      onAsEdit(await api.call(API.suggestionAsEdit, { params: { id: s.id }, body: { path: taken.path } }))
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setConverting(false)
    }
  }
  const places = isDir ? folders.filter((f) => !(skillDirs ?? []).some((d) => f === d || f.startsWith(d + '/'))) : folders
  const [folder, setFolder] = useState(folders.includes(s.targetFolder) ? s.targetFolder : (folders[0] ?? s.targetFolder))
  const [name, setName] = useState(s.name)
  const [description, setDescription] = useState(s.description)
  const [fileName, setFileName] = useState('')
  const [content, setContent] = useState(s.content)
  const [preview, setPreview] = useState(true)
  const contentTabs = useId()
  const phone = useMediaQuery('(max-width: 767.98px)')
  const [busy, setBusy] = useState<'approve' | 'reject' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const nameBad = isDir ? !!name.trim() && !folderNameOk(name) : name.includes('/')
  const ready = !!name.trim() && !nameBad && !!content.trim()
  const run = async (what: 'approve' | 'reject') => {
    let note: string | null = null
    if (what === 'reject') {
      note = await promptDialog({ title: t('skills.reject'), label: t('skills.rejectNote'), confirm: t('skills.reject'), quiet: true })
      if (note === null) return
    }
    setBusy(what)
    setError(null)
    try {
      if (what === 'approve') {
        const r = await api.call(API.approveSkillSuggestion, { params: { id: s.id }, body: { targetFolder: folder, name: name.trim(), description: description.trim(), content, ...(!isDir && fileName.trim() ? { fileName: fileName.trim() } : {}) } })
        toast({ level: 'success', text: t('skills.registered', { path: r.resultPath ? place(r.resultPath) : '' }) })
      } else {
        await api.call(API.rejectSkillSuggestion, { params: { id: s.id }, body: note ? { note } : {} })
        toast({ level: 'success', text: t('skills.rejectedToast') })
      }
      onDone()
    } catch (e) {
      setError(errorText(e, locale, t('error.network')))
      setBusy(null)
    }
  }
  return (
    <Modal
      open
      onClose={onClose}
      width={720}
      title={t('skills.reviewTitle')}
      footer={
        <>
          <Button variant="ghost" className="mr-auto" busy={busy === 'reject'} disabled={!!busy} onClick={() => run('reject')} data-testid="review-reject">
            {t('skills.reject')}
          </Button>
          <Button variant="ghost" onClick={onClose}>
            {t('common.cancel')}
          </Button>
          <Button variant="primary" busy={busy === 'approve'} disabled={!ready || !!busy} onClick={() => run('approve')} data-testid="review-approve">
            {t('skills.register')}
          </Button>
        </>
      }
    >
      <div className="space-y-3" data-testid="review-dialog">
        <p className="text-xs text-faint">
          {t('skills.by', { name: s.suggester.name, time: formatDateTime(s.createdAt, locale) })} ·{' '}
          {dir ? t('skills.folderMeta', { app: appName(dir.app), n: dir.files.length }) : s.source.kind === 'file' && s.source.path ? t('skills.source.file', { path: place(s.source.path) }) : t('skills.source.message')}
        </p>
        <p role="note" className="rounded-lg bg-warn-soft px-3 py-2 text-xs text-warn">
          {t('skills.registerWarn')}
        </p>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label={t('suggest.folder')}>
            <select className={inputCls} value={folder} onChange={(e) => setFolder(e.target.value)} data-testid="review-folder">
              {(places.length ? places : [s.targetFolder]).map((f) => (
                <option key={f} value={f}>
                  {skillFolderWords(f, words.path)}
                </option>
              ))}
            </select>
          </Field>
          {isDir ? (
            // a skill folder: its folder name is its name (/name runs it); the title stays as the member wrote it
            <Field label={t('skills.folderName')} hint={`${folder}/${name.trim() || '…'}/SKILL.md`} error={nameBad ? t('skills.folderNameRule') : null}>
              <input className={`${inputCls} font-mono`} value={name} onChange={(e) => setName(e.target.value)} maxLength={64} spellCheck={false} autoCapitalize="off" data-testid="review-name" />
            </Field>
          ) : (
            <Field label={t('skills.fileName')} hint={`${folder}/${fileName.trim() || name.trim().replace(/\s+/g, '-') || '…'}.md`}>
              <input className={inputCls} value={fileName} onChange={(e) => setFileName(e.target.value)} maxLength={80} placeholder={name.trim().replace(/\s+/g, '-')} data-testid="review-file-name" />
            </Field>
          )}
        </div>
        {taken && name.trim() === s.name && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-lg bg-warn-soft px-3 py-2" role="note" data-testid="review-same-name">
            <p className="min-w-0 flex-1 text-xs text-warn">{t('skills.sameNameEdit', { name: taken.title })}</p>
            <Button size="sm" busy={converting} disabled={converting} onClick={() => void asEdit()} data-testid="review-as-edit">{t('skills.asEdit')}</Button>
          </div>
        )}
        {dir?.personalPath && <p className="text-xs text-warn" role="note">{t('skills.folderPersonalPath')}</p>}
        {!isDir && (
          <Field label={t('suggest.name')} error={name.includes('/') ? t('suggest.nameSlash') : null}>
            <input className={inputCls} value={name} onChange={(e) => setName(e.target.value)} maxLength={60} data-testid="review-name" />
          </Field>
        )}
        <Field label={t('suggest.description')}>
          <input className={inputCls} value={description} onChange={(e) => setDescription(e.target.value)} maxLength={isDir ? 1024 : 300} data-testid="review-description" />
        </Field>
        {dir && dir.files.some((f) => f.path !== 'SKILL.md') && (
          <div className="space-y-1" data-testid="review-files">
            <p className="text-label font-medium text-ink">{t('skills.folderFiles')}</p>
            <ul className="space-y-1 text-xs text-muted">
              {dir.files.filter((f) => f.path !== 'SKILL.md').map((f) => (
                <li key={f.path} data-testid="review-file">
                  {f.text === undefined ? (
                    <span className="font-mono break-all">{f.path} <span className="font-sans text-faint">· {formatSize(f.bytes, locale)}</span></span>
                  ) : (
                    <details>
                      <summary className="cursor-pointer font-mono break-all hover:text-ink">{f.path} <span className="font-sans text-faint">· {formatSize(f.bytes, locale)}</span></summary>
                      <pre className="mt-1 max-h-48 overflow-auto rounded-lg border border-line bg-subtle px-3 py-2 font-mono text-xs whitespace-pre-wrap break-words text-ink" data-testid="review-file-text">{f.text}</pre>
                    </details>
                  )}
                </li>
              ))}
            </ul>
          </div>
        )}
        {dir && dir.scriptsDropped > 0 && <p className="text-xs text-muted">{t('skills.folderScripts', { n: dir.scriptsDropped })}</p>}
        <div>
          {/* a phone: the two as one segmented row of 44px (a computer keeps the small pills) */}
          <Tabs segmented={phone} value={preview ? 'preview' : 'edit'} onChange={(v) => setPreview(v === 'preview')} items={[{ id: 'preview', label: t('skills.preview') }, { id: 'edit', label: t('skills.edit') }]} label={t('suggest.content')} panels={contentTabs} />
          <TabPanel base={contentTabs} value={preview ? 'preview' : 'edit'}>
            {preview ? (
              <div className="mt-2 max-h-80 overflow-y-auto rounded-lg border border-line px-3 py-2 text-sm" data-testid="review-preview">
                <Markdown text={content} />
              </div>
            ) : (
              <textarea className={`${inputCls} mt-2 h-auto min-h-60 resize-y py-2 font-mono text-label`} value={content} onChange={(e) => setContent(e.target.value)} maxLength={isDir ? SKILL_SHARE_LIMITS.fileBytes : 16000} aria-label={t('suggest.content')} data-testid="review-content" />
            )}
          </TabPanel>
        </div>
        {error && (
          <p role="alert" className="text-sm text-danger">
            {error}
          </p>
        )}
      </div>
    </Modal>
  )
}
