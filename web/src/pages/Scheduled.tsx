// Scheduled tasks, from the 트리나 list (like Claude's "Scheduled"): /scheduled lists the person's own tasks as quiet cards
// (name, what it does, "Paused · Weekdays at 09:00", how the last run went), /scheduled/:id is one task: run now, on/off,
// its last run, and what it does, when, and with what. The same rules as before in Settings › Scheduled tasks
// (docs/DECISIONS.md "Scheduled tasks: run now, edit, pause", "Scheduled tasks nobody confirmed"): a finished or expired
// one-time task keeps its switch, disabled, with the reason linked to it; a free-text task nobody confirmed has "Check
// again" instead, which opens its schedule card here; edits go through ScheduleEditDialog. New tasks are made by the AI
// in a chat (its card) or from a template. Only presentation moved: the API is the same (shared/src/api/schedules.ts).
import { writeAppDraft } from '../lib/provenance'
import clsx from 'clsx'
import { CalendarClock, ChevronDown, LayoutTemplate, MessageSquarePlus, Pencil, Play, Plus, Search, ShieldAlert, Trash2, X } from 'lucide-react'
import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useParams } from 'react-router-dom'
import { CONNECTORS_HOME } from '../lib/connectors'
import { useTeamPlace } from '../lib/teamPlace'
import type { Project, Schedule, ScheduleReviewCard, ScheduleRun } from '@mycel/shared/api'
import { api, API, errorText, isApiError } from '../lib/api'
import { formatDateTime, formatElapsed } from '../lib/format'
import { newChatPath } from '../lib/newChat'
import { optimistic } from '../lib/optimistic'
import { cardLine, lastRunOf, nextDueRead, outcomeLabel, outcomeReason, outcomeTone, runLabel, runReason, runTone, saveLine, scheduleName, schedulePreview, scheduleState, sourceName, stateLabel, zonedRepeat, type Tone } from '../lib/scheduleText'
import { browserTimeZone, zoneLabel } from '../lib/time-zones'
import { zoneOffset } from '@mycel/shared/schedule-zone'
import { useLocale, useT } from '../i18n'
import { putCached, readSchedules, scheduleKey, SHARED, useCachedRead } from '../store/listCache'
import { chatChanged, reloadAsked, schedulesChanged } from '../store/live'
import { useMeStrict } from '../store/session'
import { toast } from '../store/ui'
import { destructive } from '../lib/destructive'
import AskCard from '../components/chat/AskCard'
import { copyRoomIds, WithRoomNames } from '../components/RoomNames'
import { ScheduleEditDialog } from '../components/settings/ScheduleEditDialog'
import { ScheduleTemplates } from '../components/settings/ScheduleTemplates'
import { TitleMenu } from '../components/TitleMenu'
import { MenuButton } from '../components/rooms/MenuButton'
import { PhoneBarAction } from '../components/phone/PhoneBarAction'
import { Button, EmptyState, ErrorNote, IconButton, Modal, PageHeader, Skeleton, StickyHeader, inputCls, pageColumn, useMediaQuery } from '../components/ui'
import { Tooltip } from '../components/Tooltip'
import { ListHeading, ListRow } from '../components/list/List'

const DOT: Record<Tone | 'ok', string> = { ok: 'bg-ok', muted: 'bg-faint', warn: 'bg-warn', danger: 'bg-danger' }
const TEXT: Record<Tone, string> = { muted: 'text-muted', warn: 'text-warn', danger: 'text-danger' }

/** a task's on / off: its queue (lib/optimistic.ts) */

/** The person's own tasks and the team time zone they run in, kept fresh when another screen changes them, when a
 * task's run changes (chat.updated of a task's last run chat: Run now's from its answer on, a run at its time once the
 * list is read again at that time, lib/scheduleText.ts nextDueRead), and after a reset connection, so the "Last run"
 * block follows a run without a reload. */
/** GET /api/schedules */
type ScheduleList = { items: Schedule[]; timeZone: string }

function useScheduleList() {
  const t = useT(), locale = useLocale()
  // the list as this window last read it (store/listCache.ts, shared with the "paused for review" banner and Search):
  // a visit after the first shows it at once and reads it again behind it
  // (an on / off still on its way stays as on screen: readSchedules keeps it for every reader)
  const list = useCachedRead<ScheduleList>(SHARED.schedules, readSchedules)
  const items = list.data?.items ?? null
  const tz = list.data?.timeZone ?? ''
  const error = list.failed ? errorText(list.failed, locale, t('error.network')) : null
  const shown = useRef<Schedule[] | null>(null)
  shown.current = items
  // `life` changes when the page goes: an action's answer that comes after it changes nothing here
  const life = useRef(0)
  const load = list.reload
  useEffect(() => {
    life.current++
    // the events of one run come close together (its chat made, queued, running): read once for them
    let timer: ReturnType<typeof setTimeout> | null = null
    const soon = () => { timer ??= setTimeout(() => { timer = null; void load() }, 250) }
    const offs = [
      schedulesChanged.on(() => void load()),
      reloadAsked.on(() => void load()),
      chatChanged.on((ev) => { if (shown.current?.some((x) => x.lastChatId === ev.chatId)) soon() }),
    ]
    return () => { life.current++; if (timer) clearTimeout(timer); for (const off of offs) off() }
  }, [load])
  // a run at its time: read again when the first one is due (and, while one is due and not started, again a little
  // later: the server starts it at its next tick), so its chat is known and its end is followed
  useEffect(() => {
    const wait = nextDueRead(items, Date.now())
    if (wait === null) return
    const timer = setTimeout(() => void load(), wait)
    return () => clearTimeout(timer)
  }, [items, load])
  // a change made here shows at once; a read on its way when it was made is read again (it may be from before it)
  const edit = (f: (cur: Schedule[]) => Schedule[]) => putCached<ScheduleList>(SHARED.schedules, (d) => (d ? { ...d, items: f(d.items) } : d))
  const replace = (u: Schedule) => edit((cur) => cur.map((x) => (x.id === u.id ? u : x)))
  const add = (u: Schedule) => edit((cur) => [u, ...cur.filter((x) => x.id !== u.id)])
  const drop = (id: string) => edit((cur) => cur.filter((x) => x.id !== id))
  return { items, tz, error, load, replace, add, drop, life }
}

/** "Describe it in a chat": a new chat with a start for the sentence in its box. */
function useStartInChat() {
  const t = useT(), me = useMeStrict(), navigate = useNavigate()
  return () => {
    // a start for the sentence in the new-chat box, unless something is already typed there
    // the app's words: kept as the box's base, so only what the person adds counts as typed (lib/provenance.ts)
    writeAppDraft(me.user.id, 'new', t('scheduled.chatStarter'))
    navigate(newChatPath())
  }
}

/** "New task ⌄": describe it to the AI in a new chat (it makes it on a card), or fill in a template. */
function NewTaskMenu({ onTemplate, testId }: { onTemplate: () => void; testId: string }) {
  const t = useT()
  const box = useRef<HTMLDivElement>(null)
  const [open, setOpen] = useState(false)
  const menuItems = () => [...(box.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
  useEffect(() => {
    if (!open) return
    menuItems()[0]?.focus()
    // not on losing focus: Safari moves focus off a button when it is pressed (TitleMenu)
    const outside = (e: MouseEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false) }
    document.addEventListener('mousedown', outside)
    return () => document.removeEventListener('mousedown', outside)
  }, [open])
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) return
    if (e.key === 'Escape' || e.key === 'Tab') {
      if (e.key === 'Escape') e.stopPropagation()
      setOpen(false)
      box.current?.querySelector('button')?.focus()
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault()
      const all = menuItems()
      const at = all.indexOf(document.activeElement as HTMLElement)
      all[(at + (e.key === 'ArrowDown' ? 1 : all.length - 1)) % all.length]?.focus()
    }
  }
  const inChat = useStartInChat()
  const items = [
    { label: t('scheduled.newInChat'), icon: <MessageSquarePlus size={15} aria-hidden />, run: inChat, id: 'chat' },
    { label: t('scheduled.newFromTemplate'), icon: <LayoutTemplate size={15} aria-hidden />, run: onTemplate, id: 'template' },
  ]
  return (
    <div ref={box} className="relative" onKeyDown={onKeyDown}>
      <Button variant="primary" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((v) => !v)} data-testid={testId}>
        {t('scheduled.newTask')} <ChevronDown size={14} aria-hidden />
      </Button>
      {open && (
        <div role="menu" aria-label={t('scheduled.newTask')} className="absolute top-full right-0 z-30 mt-1 w-60 rounded-lg border border-line-soft bg-surface p-1 text-left shadow-pop animate-pop-in">
          {items.map((it) => (
            <button key={it.id} role="menuitem" type="button" data-testid={`new-task-${it.id}`}
              className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm -outline-offset-2 hover:bg-hover focus:bg-hover"
              onClick={() => { setOpen(false); it.run() }}>
              {it.icon} {it.label}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

/** A phone's "+" in the top bar (phone/PhoneBarAction.tsx): the same two ways to start, as a bottom sheet. */
function NewTaskSheet({ onTemplate }: { onTemplate: () => void }) {
  const t = useT()
  const inChat = useStartInChat()
  return (
    <MenuButton
      label={t('scheduled.newTask')}
      sheetTitle={t('scheduled.newTask')}
      icon={<Plus size={22} aria-hidden />}
      muted
      buttonClassName="size-11"
      testId="new-task-phone"
      items={[
        { label: t('scheduled.newInChat'), icon: <MessageSquarePlus size={18} aria-hidden />, onSelect: inChat, testId: 'new-task-chat' },
        { label: t('scheduled.newFromTemplate'), icon: <LayoutTemplate size={18} aria-hidden />, onSelect: onTemplate, testId: 'new-task-template' },
      ]}
    />
  )
}

/** The zone line under the list and a task's repeat: the team's zone by its city ("Time zone: Seoul (UTC+9)"), or, for a
 * reader in another zone, that the times are theirs and which zone the team runs on. */
function zoneLine(tz: string, t: ReturnType<typeof useT>, locale: string): string {
  const mine = browserTimeZone()
  const now = new Date()
  return mine && mine !== tz && zoneOffset(mine, now) !== zoneOffset(tz, now)
    ? t('schedules.timeZoneYours', { tz: zoneLabel(mine, locale), team: zoneLabel(tz, locale) })
    : t('schedules.timeZone', { tz: zoneLabel(tz, locale) })
}

function ScheduleCard({ s, tz }: { s: Schedule; tz: string }) {
  const t = useT(), locale = useLocale()
  const place = useTeamPlace()
  const waiting = scheduleState(s) === 'review'
  const line = cardLine(s, t, locale, { team: tz, viewer: browserTimeZone() })
  return (
    // one column (phones): a plain row of the list (hairlines between rows, no filled card); two columns keep the cards
    // a lapsed save folder: the task opens with its card to check it again ("다시 확인")
    <Link to={`/scheduled/${s.id}`} state={s.saveLapsed ? { recheck: true } : undefined} className="block h-full rounded-xl bg-subtle px-4 py-3.5 transition-colors hover:bg-hover max-sm:-mx-2 max-sm:rounded-lg max-sm:bg-transparent max-sm:px-2 max-sm:py-3" data-testid="schedule-item" data-review={waiting ? 'waiting' : undefined}>
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate text-row font-medium">{scheduleName(s, t)}</span>
        {waiting && <ShieldAlert size={14} className="shrink-0 text-warn" aria-hidden />}
      </span>
      {/* what it does for the person, in their app language (Schedule.summary, QA 12-04 NEW-A-5), with the instruction that
          really runs under it (the AI's line is not what the person confirmed on the card, so it never hides it); an
          older task: its instruction */}
      {!s.templateId && s.summary && <span className="mt-1 block truncate text-label leading-5 text-ink" data-testid="schedule-card-summary">{s.summary}</span>}
      <span className={clsx('mt-1 text-label leading-5 text-muted', s.summary && !s.templateId ? 'line-clamp-1' : 'line-clamp-2')} data-testid="schedule-card-text">{s.templateId ? schedulePreview(s, place) : <WithRoomNames text={s.prompt} />}</span>
      {/* The time zone at the end of a team-time repeat must stay visible on narrow cards. */}
      <span className={clsx('mt-1.5 block text-xs', line.exact ? 'truncate' : 'wrap-anywhere', waiting ? 'text-warn' : 'text-faint')}>{line.text}</span>
      {/* where its runs may save without asking, like a template's folders; a lapsed one asks to be checked again */}
      {s.saveFolder && (
        <span className={clsx('mt-1 block truncate text-xs', s.saveLapsed ? 'text-warn' : 'text-faint')} data-testid="schedule-card-save" data-lapsed={s.saveLapsed ? 'yes' : undefined}>
          {saveLine(s, t, place)}
          {s.saveLapsed && <><span aria-hidden> · </span><span className="font-medium text-accent-text">{t('schedules.review')}</span></>}
        </span>
      )}
      {/* the last result in words beside its dot: phones have no hover title, and every failure is the same red */}
      {s.lastOutcome && (
        <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs" data-testid="schedule-card-outcome" data-outcome={s.lastOutcome}>
          <span className={clsx('size-2 shrink-0 rounded-full', DOT[s.lastOutcome === 'done' ? 'ok' : outcomeTone(s.lastOutcome)])} aria-hidden />
          <span className={clsx('truncate', s.lastOutcome === 'done' ? 'text-faint' : TEXT[outcomeTone(s.lastOutcome)])}>{outcomeLabel(s, t)}</span>
        </span>
      )}
    </Link>
  )
}

/** /scheduled */
export function ScheduledList() {
  const t = useT(), locale = useLocale()
  const { items, tz, error, load, add } = useScheduleList()
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [templateOpen, setTemplateOpen] = useState(false)
  const startInChat = useStartInChat()
  const q = query.trim().toLowerCase()
  const shown = items?.filter((s) => !q || scheduleName(s, t).toLowerCase().includes(q)) ?? []
  const closeSearch = () => { setQuery(''); setSearching(false) }
  // a phone: "+" in the top bar opens the two ways to start as a sheet, and the search is a field over the list (no
  // title row of buttons under the bar)
  const phone = useMediaQuery('(max-width: 767.98px)')
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {phone ? (
        <>
          <h1 className="sr-only">{t('settings.schedules')}</h1>
          <PhoneBarAction><NewTaskSheet onTemplate={() => setTemplateOpen(true)} /></PhoneBarAction>
        </>
      ) : (
      /* the page's title bar like the other pages (Projects, Trash): full width, with its bottom line */
      <PageHeader
        title={t('settings.schedules')}
        actions={
          <>
            {searching ? (
              <div className="relative w-48 sm:w-56">
                <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
                <input type="search" autoFocus value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); closeSearch() } }}
                  placeholder={t('scheduled.search')} aria-label={t('scheduled.search')} className={`${inputCls} pr-8 pl-9`} data-testid="scheduled-search" data-own-clear />
                <Tooltip label={t('scheduled.closeSearch')}>
                  <button type="button" aria-label={t('scheduled.closeSearch')} onClick={closeSearch} className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-faint hover:text-ink">
                    <X size={14} aria-hidden />
                  </button>
                </Tooltip>
              </div>
            ) : (
              items && items.length > 0 && (
                <IconButton label={t('scheduled.search')} onClick={() => setSearching(true)} data-testid="scheduled-search-open">
                  <Search size={16} />
                </IconButton>
              )
            )}
            <NewTaskMenu onTemplate={() => setTemplateOpen(true)} testId="new-task" />
          </>
        }
      />
      )}
      <div className={clsx(pageColumn, 'p-4 sm:p-6')}>
        {phone && items && items.length > 0 && (
          <div className="relative mb-2">
            <Search size={16} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
            <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('scheduled.search')} aria-label={t('scheduled.search')} className={`${inputCls} h-11 pl-9`} data-testid="scheduled-search" />
          </div>
        )}
        {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
        {!items && !error && <Skeleton lines={4} />}
        {items && !items.length && (
          <div data-testid="scheduled-empty">
            <EmptyState screen icon={<CalendarClock size={28} aria-hidden />} title={t('schedules.empty')}>
              <p>{t('scheduled.emptyBody')}</p>
              {/* the same two ways to start as the "New task" menu, shown as buttons so the first step is visible; the
                  one primary button on the page stays "New task" */}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <Button onClick={startInChat} data-testid="scheduled-empty-chat">
                  <MessageSquarePlus size={15} aria-hidden /> {t('scheduled.newInChat')}
                </Button>
                <Button onClick={() => setTemplateOpen(true)} data-testid="scheduled-empty-template">
                  <LayoutTemplate size={15} aria-hidden /> {t('scheduled.newFromTemplate')}
                </Button>
              </div>
            </EmptyState>
          </div>
        )}
        {items && items.length > 0 && (
          <>
            {shown.length ? (
              <ul className="grid gap-3 sm:grid-cols-2 max-sm:gap-0 max-sm:divide-y max-sm:divide-line" data-testid="schedule-list">
                {shown.map((s) => (
                  <li key={s.id} className="min-w-0">
                    <ScheduleCard s={s} tz={tz} />
                  </li>
                ))}
              </ul>
            ) : (
              <p className="py-12 text-center text-sm text-muted" data-testid="scheduled-no-match">{t('scheduled.noMatch', { q: query.trim() })}</p>
            )}
            {tz && <p className="mt-4 text-xs text-faint" data-testid="scheduled-tz">{zoneLine(tz, t, locale)}</p>}
          </>
        )}
      </div>
      <Modal open={templateOpen} onClose={() => setTemplateOpen(false)} title={t('scheduleTemplates.title')} width={560}>
        <ScheduleTemplates inDialog onCancel={() => setTemplateOpen(false)} onCreated={(s) => { add(s); setTemplateOpen(false); toast({ level: 'success', text: t('scheduled.created') }) }} />
      </Modal>
    </div>
  )
}

/** One short section of the detail page's side column (Instructions, Repeats, ...). */
function Side({ label, children, testId }: { label: string; children: ReactNode; testId: string }) {
  return (
    <section className="py-4 first:pt-0" data-testid={testId}>
      <h2 className="text-meta font-medium">{label}</h2>
      <div className="mt-1.5 text-sm text-muted">{children}</div>
    </section>
  )
}

/** The task page's run history: the first page, the pages "Show more" added, and whether there are more. */
export type RunsState = { items: ScheduleRun[] | null; more: boolean; busy: boolean; failed: boolean; onMore: () => void }

const RUNS_PAGE = 10

/** A task's runs (GET /api/schedules/:id/runs), newest first: the first 10, more with "Show more"; read again when the
 * task's own last run changes (a run starts, ends, or "Run now"), keeping as many rows as were shown. */
function useScheduleRuns(s: Schedule | null): RunsState {
  const t = useT(), locale = useLocale()
  const [items, setItems] = useState<ScheduleRun[] | null>(null)
  const [cursor, setCursor] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const shown = useRef(RUNS_PAGE)
  const life = useRef(0)
  const id = s?.id ?? null
  const key = s ? `${s.id}|${s.running ? 1 : 0}|${s.lastChatId ?? ''}|${s.lastOutcomeAt ?? ''}|${s.lastOutcome ?? ''}` : null
  useEffect(() => { shown.current = RUNS_PAGE; setItems(null); setCursor(null) }, [id])
  useEffect(() => {
    if (!id) return
    const generation = ++life.current
    api.call(API.listScheduleRuns, { params: { id }, query: { limit: Math.min(shown.current, 100) } }).then((r) => {
      if (generation !== life.current) return
      setItems(r.items); setCursor(r.nextCursor); setFailed(false)
    }, () => { if (generation === life.current) setFailed(true) })
  }, [id, key])
  const onMore = () => {
    if (!id || !cursor || busy) return
    const generation = life.current
    setBusy(true)
    api.call(API.listScheduleRuns, { params: { id }, query: { cursor, limit: RUNS_PAGE } }).then((r) => {
      if (generation !== life.current) return
      setItems((cur) => { const next = [...(cur ?? []), ...r.items.filter((x) => !cur?.some((y) => y.id === x.id))]; shown.current = next.length; return next })
      setCursor(r.nextCursor)
    }, (e) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) })).finally(() => setBusy(false))
  }
  return { items, more: !!cursor, busy, failed, onMore }
}

/** The runs under the task's "Runs" heading: a row each, with its dot, date and time, how long it took and, for one
 * that did not succeed, why; the row opens its chat ("Open"). A run of it now is the live first row. */
function RunList({ s, runs }: { s: Schedule; runs?: RunsState }) {
  const t = useT(), locale = useLocale()
  const last = lastRunOf(s)
  // the history on its way: a skeleton (not the last run as a placeholder row whose time then jumps)
  if (runs && !runs.items && !runs.failed) return <Skeleton lines={2} />
  const items = runs?.items && !runs.failed ? runs.items : last ? [last] : []
  // a run started a moment ago that the history has not got yet (it is read again when the task changes)
  const list = s.running && !items.some((r) => r.status === 'running') && last ? [last, ...items] : items
  if (!list.length) return <p className="mt-2 text-meta text-faint">{t('scheduled.noRuns')}</p>
  const newest = list[0]!
  // what to do next, under the newest row, only when that run failed (red, not "finished with problems") and it is the
  // run the task's own last result is about (not one the server leaves out of it, TC-360)
  const failed = !s.running && newest.status === s.lastOutcome && runTone(newest) === 'danger'
  const next = failed ? outcomeReason(s, t) : ''
  const keyLink = failed && newest.status === 'needs_key' && s.lastNeed ? s.lastNeed : null
  return (
    <>
      <ul className="mt-1 -mx-3">
        {list.map((r, i) => {
          const tone = runTone(r)
          const took = r.endedAt && r.startedAt ? formatElapsed(Date.parse(r.endedAt) - Date.parse(r.startedAt), locale) : ''
          const reason = runReason(r, t, { membersOnly: i === 0 && s.lastOutcome === 'project_gone' && !!s.lastMembersOnly })
          const meta = [runLabel(r, t), took].filter(Boolean).join(' · ')
          const row = (
            <ListRow key={r.id} to={r.chatId ? `/c/${r.chatId}` : undefined} testId={r.chatId ? 'schedule-run-link' : 'schedule-run'}
              link={{ 'data-outcome': r.status, 'data-run': r.id }}
              name={
                // the dot in the name's line (not a row icon: on a phone that is a 32px tile)
                <span className="flex min-w-0 items-center gap-2">
                  <span aria-hidden className={clsx('size-2 shrink-0 rounded-full', tone ? DOT[tone] : 'bg-accent motion-safe:animate-pulse')} />
                  {r.startedAt ? <time dateTime={r.startedAt} className="truncate">{formatDateTime(r.startedAt, locale)}</time> : <span className="truncate">{runLabel(r, t)}</span>}
                </span>
              }
              meta={
                <span className={clsx(tone && tone !== 'ok' && TEXT[tone])} title={reason || undefined}>
                  {meta}
                  {reason && <span data-testid="schedule-outcome-reason"> · {reason}</span>}
                </span>
              }
              end={r.chatId ? <span className="shrink-0 self-center text-meta text-accent-text">{t('scheduled.openRun')}</span> : undefined} />
          )
          if (i > 0 || (!next && !keyLink)) return row
          return (
            <Fragment key={r.id}>
              {row}
              {/* the newest run failed: what to do ("…then use Run now") right under it, as a third line in line with
                  its second (the row's inset); a key it needed links to where it is connected */}
              <li className="px-3 pb-1.5" data-testid="schedule-next-step">
                {next && <p className="text-meta text-muted">{next}</p>}
                {keyLink && (
                  <Link to={`${CONNECTORS_HOME}?template=${encodeURIComponent(keyLink.templateId)}`} className="mt-0.5 inline-block text-meta text-accent-text hover:underline" data-testid="schedule-connect-template">
                    {t(keyLink.signIn ? 'connect.signIn' : 'integrations.template.connectNamed', { name: keyLink.name })}
                  </Link>
                )}
              </li>
            </Fragment>
          )
        })}
      </ul>
      {/* in line with the rows' dots (no inset of its own) */}
      {runs?.more && !runs.failed && (
        <button type="button" disabled={runs.busy} onClick={runs.onMore} className="mt-2 inline-flex min-h-6 items-center text-meta text-accent-text hover:underline disabled:opacity-50 pointer-coarse:min-h-11" data-testid="schedule-runs-more">
          {runs.busy ? t('common.loading') : t('scheduled.showMoreRuns')}
        </button>
      )}
    </>
  )
}

/** One task: the part the page draws (exported for tests). The actions are absent where they are not offered. */
export function ScheduleView({ s, tz, project, onToggle, onRunNow, running, onReview, review, runs }: {
  s: Schedule; tz: string | null
  /** its run history (useScheduleRuns); without it (a test, an older server) the one last run the task knows */
  runs?: RunsState
  /** the project it runs in, when it has one and it can be read */
  project?: Pick<Project, 'id' | 'name'> | null
  onToggle: () => void
  onRunNow?: () => void
  running?: boolean
  /** "Check again": open its card (a task nobody confirmed) */
  onReview?: () => void
  /** that card, while it is open */
  review?: ReactNode
}) {
  const t = useT(), locale = useLocale()
  const place = useTeamPlace()
  const base = useId()
  const [more, setMore] = useState(false)
  const state = scheduleState(s)
  const blocked = state === 'completed' || state === 'expired'
  const waiting = state === 'review'
  // its save folder lapsed (moved, renamed, its permissions changed): runs save in the own folder until checked again
  const lapsed = !waiting && !!s.saveFolder && !!s.saveLapsed
  const name = scheduleName(s, t)
  // every time on the page on the reader's clock, like the rest of the app (audit 2026-12-02 A3)
  const when = (iso: string | null | undefined) => formatDateTime(iso, locale)
  const repeat = zonedRepeat(s, t, locale, tz, browserTimeZone())
  const hintId = `${base}-hint`
  const status = state === 'on' ? (s.nextRunAt ? t('schedules.next', { time: when(s.nextRunAt) }) : '') : stateLabel(s, t)
  // a last run that did not succeed also shows under the title: on a phone the run section is far below the fold (not
  // while a new run is on its way: the block below says so)
  const badOutcome = !s.running && s.lastOutcome && s.lastOutcome !== 'done' ? s.lastOutcome : null
  // a finished or expired one-time task can still run once with "Run now", so its hint says that, not "create a new schedule"
  const runNowShown = !!onRunNow && !waiting
  const hint = blocked
    ? t(runNowShown ? (state === 'completed' ? 'scheduled.completedRunHint' : 'scheduled.expiredRunHint') : `schedules.${state}Hint`)
    : waiting ? t('schedules.reviewHint') : state === 'paused' ? t('schedules.pausedHint') : ''
  const long = !s.templateId && (s.prompt.length > 180 || s.prompt.split('\n').length > 3)
  // the next run in the details only when the status line under the title does not say it (a task that waits for a check
  // again says that there, and still runs)
  const nextHere = s.enabled && !!s.nextRunAt && !(state === 'on' && status)
  // when the last run ended (a "Run now" run too: it moves only lastChatId); older servers: the last run at its time
  const lastAt = s.lastOutcomeAt ?? s.lastRunAt
  return (
    <div data-testid="schedule-view" data-review={waiting ? 'waiting' : undefined}>
      <div className="flex flex-wrap items-start gap-x-6 gap-y-4">
        <div className="min-w-0 flex-[1_1_18rem]">
          <h1 className="text-display font-semibold tracking-tight break-words">{name}</h1>
          {!s.templateId && s.summary && <p className="mt-1 text-sm text-muted break-words" data-testid="schedule-summary">{s.summary}</p>}
          {(status || badOutcome) && (
            <p className={clsx('mt-1.5 text-sm', waiting ? 'text-warn' : 'text-muted')} data-testid="schedule-status">
              {status}
              {status && badOutcome && <span aria-hidden> · </span>}
              {badOutcome && <span className={TEXT[outcomeTone(badOutcome)]} data-testid="schedule-status-outcome">{outcomeLabel(s, t)}</span>}
            </p>
          )}
          {hint && (
            <p id={hintId} className={clsx('mt-1 flex items-start gap-1 text-xs', waiting ? 'text-warn' : 'text-faint')} data-testid={blocked ? 'schedule-blocked-hint' : waiting ? 'schedule-review-hint' : 'schedule-paused-hint'}>
              {waiting && <ShieldAlert size={13} className="mt-px shrink-0" aria-hidden />}
              {hint}
            </p>
          )}
          {lapsed && (
            <p className="mt-1 flex items-start gap-1 text-xs text-warn" data-testid="schedule-save-lapsed">
              <ShieldAlert size={13} className="mt-px shrink-0" aria-hidden />
              {t('scheduled.saveLapsedHintFiles')}
            </p>
          )}
          {s.pendingDueAt && <p className="mt-1 text-xs text-faint" data-testid="schedule-deferred">{t('scheduleTemplates.deferred', { time: when(s.retryAt ?? s.pendingDueAt) })}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-4">
          {onRunNow && !waiting && (
            <Button size="sm" busy={running} title={t('schedules.runNowHint')} onClick={onRunNow} data-testid="schedule-run-now">
              {!running && <Play size={13} aria-hidden />} {t('schedules.runNow')}
            </Button>
          )}
          {lapsed && onReview && (
            <Button size="sm" variant="primary" aria-expanded={!!review} onClick={onReview} data-testid="schedule-save-recheck">
              {t('schedules.review')}
            </Button>
          )}
          {waiting ? (
            <Button size="sm" variant="primary" aria-describedby={hintId} aria-expanded={!!review} onClick={onReview} data-testid="schedule-review">
              {t('schedules.review')}
            </Button>
          ) : (
            <span className="flex items-center gap-2 text-sm text-muted">
              {/* a disabled switch has no label: the state is already in the status line and the hint */}
              {!blocked && <span aria-hidden>{s.enabled ? t('scheduled.on') : stateLabel(s, t)}</span>}
              <button type="button" role="switch" aria-checked={s.enabled} aria-label={t('scheduled.switch')} disabled={blocked}
                aria-describedby={blocked ? hintId : undefined} onClick={blocked ? undefined : onToggle} data-testid="schedule-toggle"
                className="relative h-5 w-9 shrink-0 rounded-full bg-field-border transition after:absolute after:top-0.5 after:left-0.5 after:size-4 after:rounded-full after:bg-white after:transition aria-checked:bg-accent aria-checked:after:translate-x-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:cursor-not-allowed disabled:opacity-50 dark:aria-checked:after:bg-accent-ink" />
            </span>
          )}
        </div>
      </div>
      {review && <div className="mt-5" data-testid="schedule-review-card">{review}</div>}
      {/* phone: what it is first, then its runs; wide: the runs on the left, what it is beside them */}
      <div className="mt-8 grid gap-x-12 gap-y-8 border-t border-line pt-6 lg:grid-cols-[minmax(0,1fr)_340px]">
        <section aria-labelledby={`${base}-history`} className="order-2 min-w-0 lg:order-1" data-testid="schedule-history">
          <ListHeading as="h2" id={`${base}-history`}>{t('scheduled.runsTitle')}</ListHeading>
          <RunList s={s} runs={runs} />
        </section>
        <div className="order-1 min-w-0 divide-y divide-line lg:order-2">
          <Side label={t('schedules.field.prompt')} testId="schedule-instructions">
            {s.templateId ? (
              <p>{t('scheduleTemplates.hint')}</p>
            ) : (
              <>
                {/* a room the AI named by its id reads as its name, for a viewer in it (components/RoomNames.tsx) */}
                <p className={clsx('break-words whitespace-pre-wrap', !more && long && 'line-clamp-3')} onCopy={copyRoomIds}><WithRoomNames text={s.prompt} /></p>
                {long && (
                  <button type="button" aria-expanded={more} onClick={() => setMore((v) => !v)} className="mt-1 text-xs text-accent-text hover:underline">
                    {t(more ? 'scheduled.showLess' : 'scheduled.showMore')}
                  </button>
                )}
              </>
            )}
          </Side>
          <Side label={t('scheduled.repeats')} testId="schedule-repeats">
            <p>{repeat.text}</p>
            {repeat.note ? <p className="mt-0.5 text-xs text-faint" data-testid="schedule-team-time">{repeat.note}</p>
              : tz && <p className="mt-0.5 text-xs text-faint">{zoneLine(tz, t, locale)}</p>}
          </Side>
          {/* made in a shared chat: each run's result goes there, for everyone in it */}
          {s.postsIn && (
            <Side label={t('scheduled.postsIn')} testId="schedule-posts-in">
              <Link to={`/c/${s.postsIn.chatId}`} className="break-words text-ink hover:underline">{s.postsIn.title || t('chat.untitled')}</Link>
              <p className="mt-0.5 text-xs text-faint">{t('scheduled.postsInHint')}</p>
            </Side>
          )}
          <Side label={t('scheduled.runsWith')} testId="schedule-runs-with">
            {s.templateId ? (
              <>
                <p>{t('scheduleTemplates.source')}: <span className="text-ink">{s.sourcePath && place(s.sourcePath)}</span></p>
                <p>{t('scheduleTemplates.output')}: <span className="text-ink">{s.outputPath && place(s.outputPath)}</span></p>
              </>
            ) : s.projectId && project ? (
              <Link to={`/projects/${project.id}`} className="text-ink hover:underline">{project.name}</Link>
            ) : (
              <p>{t('schedules.noProject')}</p>
            )}
            {/* what its card lets runs save and send without asking */}
            {!s.templateId && s.saveFolder && (
              <p className={clsx('mt-1', s.saveLapsed && 'text-warn')} data-testid="schedule-save-folder">{saveLine(s, t, place)}</p>
            )}
            {!s.templateId && s.saveFolder && !!s.saveSources?.length && (
              <p className="mt-0.5 text-xs text-faint" data-testid="schedule-save-sources">{t('scheduled.saveSources', { list: s.saveSources.map((x) => sourceName(x, t, place)).join(', ') })}</p>
            )}
            {!s.templateId && !!s.personalSends?.length && (
              <p className="mt-1" data-testid="schedule-sends">{t('scheduled.sends', { list: s.personalSends.map((x) => `${x.name} · ${x.pins.map((p) => `'${p}'`).join(', ')}`).join('; ') })}</p>
            )}
          </Side>
          {/* what the title's status line and the runs do not say already: "다음 실행" is under the title while the task
              is on, "아직 실행한 적이 없어요" under Runs (QA after #651: each was there twice) */}
          {(nextHere || lastAt) && (
            <Side label={t('scheduled.details')} testId="schedule-details">
              {nextHere && <p>{t('schedules.next', { time: when(s.nextRunAt!) })}</p>}
              {lastAt && <p>{t('scheduled.lastRunAt', { time: when(lastAt) })}</p>}
            </Side>
          )}
        </div>
      </div>
    </div>
  )
}

/** /scheduled/:id */
export function ScheduledTask() {
  const t = useT(), locale = useLocale(), navigate = useNavigate()
  const { id = '' } = useParams()
  const location = useLocation()
  const { items, tz, error, load, replace, drop, life } = useScheduleList()
  const s = items?.find((x) => x.id === id) ?? null
  const runs = useScheduleRuns(s)
  const [projects, setProjects] = useState<Project[] | null>(null)
  useEffect(() => {
    let live = true
    api.call(API.listProjects).then((r) => { if (live) setProjects(r.items) }, () => { if (live) setProjects([]) })
    return () => { live = false }
  }, [])
  const fail = (e: unknown) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
  // on / off shows at once (lib/optimistic.ts); a refusal puts back what the server has, with one toast
  const toggle = async (x: Schedule) => {
    const enabled = !x.enabled
    // the kept list takes it also when the page is gone by now (Search and the banner read it)
    await optimistic({
      key: scheduleKey(x.id), from: x.enabled, to: enabled,
      show: (v) => replace({ ...x, enabled: v }),
      send: () => api.call(API.updateSchedule, { params: { id: x.id }, body: { enabled } }),
      confirmed: (u) => u.enabled,
      settle: (u) => replace(u),
    })
  }
  // "다시 확인": the task's card, here; resuming is answering it
  const [review, setReview] = useState<ScheduleReviewCard | null>(null)
  const openReview = async (x: Schedule) => {
    if (review) { setReview(null); return }
    const generation = life.current
    try {
      const card = await api.call(API.getScheduleReview, { params: { id: x.id } })
      if (generation === life.current) setReview(card)
    } catch (e) {
      fail(e)
      if (generation === life.current) void load()
    }
  }
  const answerReview = async (x: Schedule, requestId: string, answer: string | string[] | null) => {
    const value = Array.isArray(answer) ? answer[0] ?? null : answer
    // "Skip" leaves it paused, like "Keep it paused"
    if (!value || value === 'keep') { setReview(null); return }
    const generation = life.current
    try {
      const u = await api.call(API.confirmScheduleReview, { params: { id: x.id }, body: { requestId, answer: value } })
      replace(u)
      if (generation !== life.current) return
      setReview(null)
      schedulesChanged.emit()
      if (value === 'resave') toast({ level: 'success', text: t('schedules.resaveDone') })
      else if (u.enabled) toast({ level: 'success', text: t('schedules.reviewDone') })
    } catch (e) {
      // the task or its connections changed since the card was shown: show the card as it is now
      if (isApiError(e, 'conflict') && e.body.params?.reason === 'schedule_card_changed') {
        fail(e)
        try {
          const card = await api.call(API.getScheduleReview, { params: { id: x.id } })
          if (generation === life.current) setReview(card)
        } catch { if (generation === life.current) { setReview(null); void load() } }
        return
      }
      throw e
    }
  }
  // from the list's "다시 확인" of a lapsed save folder: its card opens at once (once per visit)
  const rechecked = useRef(false)
  useEffect(() => {
    if (rechecked.current || !s?.saveLapsed || !(location.state as { recheck?: boolean } | null)?.recheck) return
    rechecked.current = true
    void openReview(s)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [s?.id, s?.saveLapsed])
  // "지금 실행": a run now, in a new chat (the toast opens it)
  const [running, setRunning] = useState(false)
  const runNow = async (x: Schedule) => {
    const generation = life.current
    setRunning(true)
    try {
      const r = await api.call(API.runScheduleNow, { params: { id: x.id }, body: {} })
      replace(r.schedule)
      if (generation !== life.current) return
      // and read again: a quick run may have ended before this answer came (its chat's events are followed from here)
      void load()
      toast({ level: 'success', text: t('schedules.runStarted'), action: { label: t('schedules.openRun'), run: () => navigate(`/c/${r.chatId}`) } })
    } catch (e) { fail(e) } finally { if (generation === life.current) setRunning(false) }
  }
  const [editing, setEditing] = useState(false)
  const remove = async (x: Schedule) => {
    const generation = life.current
    // lib/destructive.ts: its confirm, then "Scheduled task deleted." (no undo: the server keeps no deleted task)
    await destructive({
      confirm: { title: t('schedules.deleteTitle'), body: t('schedules.deleteBody', { title: scheduleName(x, t) }), confirm: t('common.delete') },
      run: async () => {
        if (generation !== life.current) return false
        try {
          await api.call(API.deleteSchedule, { params: { id: x.id } })
        } catch (e) {
          fail(e)
          return false
        }
        drop(x.id)
        if (generation !== life.current) return true
        if (x.needsReview) schedulesChanged.emit()
        navigate('/scheduled', { replace: true })
        return true
      },
      done: () => ({ text: t('schedules.deleted'), level: 'success' }),
    })
  }
  const project = s?.projectId ? projects?.find((p) => p.id === s.projectId) ?? null : null
  // a phone: "Edit" in the top bar and a red "Delete" row at the end of the page, as an iOS app has them (the name is
  // the page's big heading; no second bar with the name as a menu)
  const phone = useMediaQuery('(max-width: 767.98px)')
  return (
    <div className="flex h-full flex-col overflow-y-auto">
      {phone && s && (
        <PhoneBarAction>
          <button type="button" onClick={() => setEditing(true)} className="flex h-11 items-center rounded-md px-3 text-sm font-medium text-accent-text hover:bg-hover" data-testid="schedule-edit-bar">
            {t('common.edit')}
          </button>
        </PhoneBarAction>
      )}
      <StickyHeader bar className="flex h-12 shrink-0 items-center border-b border-line px-4 sm:px-6 max-md:hidden" testId="scheduled-topline">
        <nav aria-label={t('files.breadcrumb')} className="flex min-w-0 items-center gap-1.5 text-sm">
          {/* phones: the top bar above says 예약 작업, with its ‹ (components/PhoneTopBar.tsx) */}
          <Link to="/scheduled" className="shrink-0 text-muted hover:text-ink max-md:hidden">{t('settings.schedules')}</Link>
          {s && (
            <>
              <span className="text-faint max-md:hidden" aria-hidden>/</span>
              <TitleMenu
                name={scheduleName(s, t)}
                testId="schedule-menu"
                items={[
                  { label: t('common.edit'), icon: <Pencil size={14} aria-hidden />, onSelect: () => setEditing(true), testId: 'schedule-edit' },
                  { label: t('common.delete'), icon: <Trash2 size={14} aria-hidden />, onSelect: () => void remove(s), danger: true, testId: 'schedule-delete' },
                ]}
              />
            </>
          )}
        </nav>
      </StickyHeader>
      <div className="mx-auto w-full max-w-[1080px] px-4 pt-8 pb-12 sm:px-6 sm:pt-10">
        {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
        {!items && !error && <Skeleton lines={5} />}
        {items && !s && (
          <EmptyState screen title={t('scheduled.notFound')}>
            <Link to="/scheduled" className="text-sm text-accent-text hover:underline">{t('settings.schedules')}</Link>
          </EmptyState>
        )}
        {s && (
          <ScheduleView s={s} tz={tz || null} project={project} running={running} runs={runs}
            onToggle={() => void toggle(s)} onRunNow={() => void runNow(s)} onReview={() => void openReview(s)}
            review={review ? <AskCard key={review.request.requestId} req={review} onAnswer={(requestId, body) => answerReview(s, requestId, body.kind === 'ask_user' && (typeof body.answer === 'string' || Array.isArray(body.answer)) ? body.answer : null)} /> : undefined} />
        )}
        {phone && s && (
          <button type="button" onClick={() => void remove(s)} className="mt-8 flex min-h-11 w-full items-center justify-center rounded-lg bg-subtle px-4 text-sm font-medium text-danger" data-testid="schedule-delete-row">
            {t('common.delete')}
          </button>
        )}
      </div>
      {editing && s && (
        <ScheduleEditDialog key={s.id} s={s} tz={tz || null} onClose={() => setEditing(false)}
          onSaved={(u) => { replace(u); setEditing(false); if (u.needsReview === false) schedulesChanged.emit(); toast({ level: 'success', text: t('schedules.edited') }) }} />
      )}
    </div>
  )
}
