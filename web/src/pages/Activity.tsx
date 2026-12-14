// 알림 (활동 before, and the Inbox in Settings › Notifications before that; docs/decisions/20261209-simple-member-ui-2.md):
// a page of its own, read like Drive's Activity page. The title and its two tabs (전체 · 나를 부른 것, a dot on 나를 부른
// 것 while something there is unread; no 안 읽음 switch); under them a search that narrows what is loaded; the notices
// grouped under their day (오늘, 어제, a date), newest first. A row is the writer's photo (a bell for a notice of the
// app's own), who and the time, the line, and underneath where it was (a DM, #room › Thread) or what it is about. The
// unread count sits on the right. The whole row opens the place and reads it; a notice with nowhere to open keeps its
// "Mark as read". The preferences stay in Settings › Notifications (the gear). An old link to a removed tab (`?tab=dms`,
// `threads`) opens 전체, `?tab=mentions` 나를 부른 것; an old link to 대화's 멘션·스레드 (`?in=chats`) opens it too.
// "Nothing here" is never said while older pages are left: a tab or a search that shows nothing of what is loaded reads
// the next pages by itself (AUTO_PAGES of them, once for that choice), then says "not in the latest N" with "Load more".
// A read again (a new notice, the rooms changing) is one request: the newest rows, with the older ones already loaded
// kept after them. "Mark all as read" (at the end of the tools, while the tab has something unread) reads the whole tab
// on the server in one call, the rows not loaded yet too (POST /api/notifications/read, the same tab rule:
// activityTabHas).
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import clsx from 'clsx'
import { AtSign, Bell, Check, CheckCheck, CircleUserRound, Folder, Hash, Inbox, Lock, MessageCircle, MessagesSquare, Search, Settings, X } from 'lucide-react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { activityTabHas, type InboxNotification } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { koreanKeep } from '../lib/koreanWords'
import { intlTag, localDay } from '../lib/format'
import { badgeText, isPrivateChannel, isProjectRoom } from '../lib/rooms'
import { aiName, TAB_ROOT } from '../lib/tabs'
import { keepPendingReads, markAllNoticesRead, markNoticeRead, noticeReadAsked, noticeReadKey } from '../store/inbox'
import { optimisticPending } from '../lib/optimistic'
import { byDay, callsCount, chipOfParam, foldable, foldSame, rowTime, rowUnread, type ActivityChip } from '../lib/activityKinds'
import { ME_HINT_SEEN_KEY } from '../lib/localData'
import { useLocale, useT, type MessageKey } from '../i18n'
import { accessChanged, notificationsChanged, reloadAsked } from '../store/live'
import { peekCached, rememberCached, useListCache } from '../store/listCache'
import { FEED_KEY, type KeptFeed } from '../components/panels/ActivityPanel'
import { useRooms } from '../store/rooms'
import { unreadRooms } from '../components/rail/railBadges'
import { Button, EmptyState, ErrorNote, IconButton, Skeleton, inputCls, pageColumn, stickyCls, useMediaQuery } from '../components/ui'
import { PhoneBarAction } from '../components/phone/PhoneBarAction'
import { Face, isRoomRow, roomNoticeLink, roomRowText, RoomRowFile, type RoomNotice } from '../components/settings/RoomNoticeRow'
import { chatRowOf, chatThreadRowLine, isChatConversationRow, noticeFoldKey, noticeLink, noticeText } from '../components/settings/Notifications'
import { HandoverNoticeExtras } from '../components/handover/HandoverNotice'
import { FileRequestExtras } from '../components/FileRequestNotice'
import { AccessRequestExtras } from '../components/AccessRequestNotice'
import { LeaverNoticeExtras, PausedNoticeExtras } from '../components/rooms/apps/PausedNotice'
import { KeyFilesNoticeExtras } from '../components/settings/KeyFilesNotice'
import { useRoomTitle } from '../components/rooms/RoomIcon'
import { requestableName } from '../lib/googleApps'
import { Tooltip } from '../components/Tooltip'
import { rowName } from '../components/list/List'
import { Avatar } from '../components/Avatar'
import { useKeptScroll } from '../lib/keptScroll'
import { useAvatarOf, usePeopleList } from '../store/people'

/** a reply in a thread under a shared AI chat's answer, or a mention of me in a shared chat: a conversation row, as a
 * room thread's */
export const isChatThreadRow = (item: InboxNotification): boolean => isChatConversationRow(item)

type T = ReturnType<typeof useT>
type Filter = ActivityChip
const FILTERS: { id: Filter; label: MessageKey; icon?: typeof Bell }[] = [
  { id: 'all', label: 'feed.tab.all' },
  { id: 'calls', label: 'feed.tab.calls', icon: AtSign },
]
/** A tab. The tab list scrolls sideways, which cuts anything drawn outside it: the focus ring is drawn inside the tab.
 * A phone: the two share the width equally, 44px tall, words only (no icons), never scrolling sideways. */
export const tabCls = 'inline-flex h-10 shrink-0 items-center gap-1.5 border-b-2 px-3 text-sm transition focus-visible:-outline-offset-2 max-md:h-11 max-md:min-w-0 max-md:justify-center max-md:px-1'
/** while nothing loaded shows, this many older pages (30 rows each) are read by themselves, once per tab and search
 * text: 300 rows with the first page, then "Load more" */
const AUTO_PAGES = 9

/** Which tabs a notice shows under (shared: the server marks a tab read by the same rule) */
export const inFilter = activityTabHas

const at = rowTime

/** The day heading: Today, Yesterday, or the weekday and date ("Tuesday, November 3"; the year when not this year). */
function dayLabel(iso: string, t: T, locale: ReturnType<typeof useLocale>, now = new Date()): string {
  const d = new Date(iso)
  const today = localDay(now)
  const yesterday = localDay(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))
  const day = localDay(d)
  if (day === today) return t('feed.today')
  if (day === yesterday) return t('sidebar.yesterday')
  return new Intl.DateTimeFormat(intlTag(locale), { weekday: 'long', month: 'long', day: 'numeric', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) }).format(d)
}

const timeOf = (iso: string, locale: ReturnType<typeof useLocale>) => new Intl.DateTimeFormat(intlTag(locale), { timeStyle: 'short' }).format(new Date(iso))

/** The page for the address. On a computer 활동's list is the panel beside the rail (components/panels/ActivityPanel.tsx,
 * which picks the chip `?tab=` names): this page is then the notice opened from it (`?n=<id>`) or, with none, where to
 * look. A phone: the whole Activity. An old link to 대화's 멘션·스레드 (`?in=chats`, removed) goes here, its tab kept. */
export default function Activity() {
  const [params] = useSearchParams()
  const computer = useMediaQuery('(min-width: 768px)')
  if (params.get('in') === 'chats') {
    const next = new URLSearchParams(params)
    next.delete('in')
    const rest = next.toString()
    return <Navigate to={rest ? `/activity?${rest}` : '/activity'} replace />
  }
  if (computer) return <ActivityOpened key={params.get('n') ?? ''} id={params.get('n')} />
  return <ActivityPage />
}

/** The main area beside 활동's list: the notice opened from it (read as it opens), or what the list is for and a quiet
 * link to the notification settings. */
function ActivityOpened({ id }: { id: string | null }) {
  const t = useT(), locale = useLocale()
  // the list beside it (components/panels/ActivityPanel.tsx keeps what it read): with nothing in it there is nothing to
  // pick, so the hint to pick one is left out (QA TC-1088)
  const feed = useListCache((s) => s.data[FEED_KEY] as KeptFeed | undefined)
  const empty = !!feed && !feed.items.length && !feed.cursor
  const [item, setItem] = useState<InboxNotification | null>(null)
  const [error, setError] = useState<string | null>(null)
  const life = useRef(0)
  // read as it opens, once: a read that failed is not asked again by the reads after it (each failure reads every list
  // again), the notice shows unread then
  const marked = useRef(false)
  const load = useCallback(async () => {
    if (!id) return
    const generation = ++life.current
    try {
      const got = await api.call(API.getNotification, { params: { id } })
      if (generation !== life.current) return
      setError(null)
      // the list read it as it opened it (one ask, one answer, one toast at most): shown read while that is on its way
      if (got.readAt || marked.current || noticeReadAsked(got.id)) return setItem(!got.readAt && optimisticPending(noticeReadKey(got.id)) ? { ...got, readAt: new Date().toISOString() } : got)
      marked.current = true
      // on screen at once (a failure puts it back with a toast: store/inbox.ts); a read again of this notice meanwhile
      // shows its own answer
      void markNoticeRead(got, (readAt) => { if (generation === life.current) setItem({ ...got, readAt }) })
    } catch (e) {
      if (generation === life.current) setError(errorText(e, locale, t('error.network')))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, locale])
  useEffect(() => {
    void load()
    const off = notificationsChanged.on(() => void load())
    return () => (off(), void life.current++)
  }, [load])
  if (!id)
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center" data-testid="activity-pick">
        {/* the page's heading also before a notice is picked (QA audit 12-02 #66: /activity on a computer had no h1) */}
        <h1 className="sr-only">{t('inbox.title')}</h1>
        <Bell size={28} className="text-faint" aria-hidden />
        {/* no unread total here (QA 12-10): the rail's badge counts what calls me, the list's dots show what is unread, and
            a third number that counted something else ("66" beside a badge of 2) only read as a mismatch */}
        {empty && <p className="text-sm font-semibold text-ink">{t('notifications.empty')}</p>}
        {!empty && <p className="max-w-sm text-sm text-muted" data-testid="activity-pick-hint">{t('activity.pick')}</p>}
        {/* the list's settings, quietly, where there is room (its panel has no gear: docs/decisions/20261127-activity-lean.md) */}
        <Link to="/settings/notifications" className="mt-2 inline-flex items-center gap-1.5 rounded-md px-2 py-1 text-sm text-muted hover:bg-hover hover:text-ink" data-testid="activity-pick-settings">
          <Settings size={14} aria-hidden />
          {t('feed.settings')}
        </Link>
      </div>
    )
  return (
    <div className="h-full overflow-y-auto" data-testid="activity-opened">
      <div className={clsx(pageColumn, 'px-4 pt-5 pb-6 sm:px-6')}>
        <h1 className="sr-only">{t('inbox.title')}</h1>
        {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
        {!item && !error && <Skeleton lines={3} />}
        {item && (
          <ul data-testid="notifications-inbox">
            <NoticeRow item={item} onRead={() => void load()} onChanged={() => void load()} />
          </ul>
        )}
      </div>
    </div>
  )
}

/** what the page keeps between visits */
type KeptPage = { items: InboxNotification[]; cursor: string | null; serverUnread: number; serverCalls?: number }

function ActivityPage() {
  const t = useT(), locale = useLocale()
  const [params, setParams] = useSearchParams()
  const filters = FILTERS
  const filter: Filter = chipOfParam(params.get('tab')) ?? 'all'
  const shows = (item: InboxNotification, f: Filter) => inFilter(item, f)
  const title = t('inbox.title')
  const setFilter = (f: Filter) => setParams((p) => { const n = new URLSearchParams(p); if (f === 'all') n.delete('tab'); else n.set('tab', f); return n }, { replace: true })
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  // the list as this window last showed it (store/listCache.ts): a visit after the first shows it at once and reads
  // it behind it
  const feedKey = 'feed:page:all'
  const [kept] = useState(() => peekCached<KeptPage>(feedKey))
  const [items, setItems] = useState<InboxNotification[] | null>(kept?.items ?? null)
  const [cursor, setCursor] = useState<string | null>(kept?.cursor ?? null)
  const [error, setError] = useState<string | null>(null)
  // the server's unread count with the last read
  const [serverUnread, setServerUnread] = useState(kept?.serverUnread ?? 0)
  // and of 나를 부른 것's
  const [serverCalls, setServerCalls] = useState(kept?.serverCalls ?? 0)
  useEffect(() => { rememberCached<KeptPage>(feedKey, items ? { items, cursor, serverUnread, serverCalls } : undefined) }, [feedKey, items, cursor, serverUnread, serverCalls])
  // the older page on its way (its cursor), and how many reads have ended: the reading of older pages looks again
  // after each, so a read that lands meanwhile never leaves it waiting
  const [paging, setPaging] = useState<string | null>(null)
  const [ended, setEnded] = useState(0)
  const life = useRef(0), sequence = useRef(0), shown = useRef(items?.length ?? 0)
  // what is on screen, for the reads that land later (a page goes on only where the list still ends)
  const itemsRef = useRef<InboxNotification[] | null>(items), cursorRef = useRef<string | null>(cursor), pagingRef = useRef<string | null>(null)
  const setList = (next: InboxNotification[] | null) => { itemsRef.current = next; shown.current = next?.length ?? 0; setItems(next) }
  const setEnd = (next: string | null) => { cursorRef.current = next; setCursor(next) }
  const searchRef = useRef<HTMLInputElement>(null)
  const roomTitle = useRoomTitle()
  const rooms = useRooms((s) => s.rooms)
  useEffect(() => { life.current++; return () => { life.current++ } }, [])

  /** `after`: the older page after that cursor (one at a time; its rows go on only while the list still ends there).
   * Else a read again: the newest rows (as many as are shown, up to the API's 100, in one request), with the older rows
   * already loaded kept after them from where the new first rows end in what was there; those keep how they were read. */
  const load = useCallback(async (after?: string) => {
    const generation = life.current
    if (after) {
      if (pagingRef.current === after) return
      pagingRef.current = after
      setPaging(after)
      try {
        const inbox = await api.call(API.listNotifications, { query: { limit: 30, cursor: after } })
        if (generation !== life.current || cursorRef.current !== after) return
        setList(keepPendingReads([...new Map([...(itemsRef.current ?? []), ...inbox.items].map((item) => [item.id, item])).values()], itemsRef.current))
        setEnd(inbox.nextCursor)
        setServerUnread(inbox.unreadCount)
        setServerCalls(callsCount(inbox))
        setError(null)
      } catch (e) { if (generation === life.current && cursorRef.current === after) setError(errorText(e, locale, t('error.network'))) }
      finally {
        if (generation === life.current) {
          if (pagingRef.current === after) { pagingRef.current = null; setPaging(null) }
          setEnded((n) => n + 1)
        }
      }
      return
    }
    const seq = ++sequence.current
    try {
      const inbox = await api.call(API.listNotifications, { query: { limit: Math.min(100, Math.max(30, shown.current)) } })
      if (generation !== life.current || seq !== sequence.current) return
      const fresh = inbox.items, tail = fresh.at(-1), previous = itemsRef.current ?? []
      const from = inbox.nextCursor && tail ? previous.findIndex((x) => x.id === tail.id) : -1
      const ids = new Set(fresh.map((x) => x.id))
      const older = from >= 0 ? previous.slice(from + 1).filter((x) => !ids.has(x.id)) : []
      // (a row being marked read here keeps its mark: this read may be from before it)
      setList(keepPendingReads([...fresh, ...older], previous))
      setEnd(older.length ? cursorRef.current : inbox.nextCursor)
      setServerUnread(inbox.unreadCount)
      setServerCalls(callsCount(inbox))
      setError(null)
    } catch (e) { if (generation === life.current && seq === sequence.current) setError(errorText(e, locale, t('error.network'))) }
    finally { if (generation === life.current) setEnded((n) => n + 1) }
    // useT returns a fresh function; its translations change only with locale. setList and setEnd use refs and setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])
  useEffect(() => {
    void load()
    const off = notificationsChanged.on(() => void load()), reload = reloadAsked.on(() => void load())
    const access = accessChanged.on(() => { setList(null); setEnd(null); void load() })
    // a conversation row grows while its run goes on (another reply in the thread) without a new notice: read the rows
    // again once the rooms have been quiet for a second, and at least every 5 seconds while they keep changing
    let timer: ReturnType<typeof setTimeout> | undefined, since = 0
    const off2 = useRooms.subscribe((s, before) => {
      if (s.rooms === before.rooms) return
      const now = Date.now()
      if (!since) since = now
      clearTimeout(timer)
      timer = setTimeout(() => { since = 0; void load() }, now - since >= 5000 ? 0 : 1000)
    })
    return () => { off(); reload(); access(); off2(); clearTimeout(timer) }
  }, [load])

  /** a folded row: its notices read together, then one read again */
  const readAll = async (list: InboxNotification[]) => {
    const unread = list.filter((x) => !x.readAt)
    if (!unread.length) return
    const generation = life.current
    const ids = new Set(unread.map((x) => x.id))
    await Promise.all(unread.map((item) => markNoticeRead(item, (readAt) => { if (generation === life.current) setList(itemsRef.current?.map((x) => (x.id === item.id && ids.has(x.id) ? { ...x, readAt } : x)) ?? null) })))
    if (generation === life.current) await load()
  }
  const read = async (item: InboxNotification) => {
    if (item.readAt) return
    const generation = life.current
    // shown read at once; a failure puts it back with a toast (store/inbox.ts), then the rows are read again
    await markNoticeRead(item, (readAt) => { if (generation === life.current) setList(itemsRef.current?.map((x) => (x.id === item.id ? { ...x, readAt } : x)) ?? null) })
    if (generation === life.current) await load()
  }

  /** the words a row can be found by: who, where and the line of a conversation; the text of the app's own notice */
  const wordsOf = (item: InboxNotification): string => {
    if (isRoomRow(item)) {
      const listed = rooms.find((r) => r.id === item.room.id)
      const { who, where, line } = roomRowText(item.room, t, listed ? roomTitle(listed) : null)
      return `${who} ${where} ${line}`
    }
    // a chat thread's row: who and the chat's title (its line is a sentence around them)
    if (isChatThreadRow(item)) { const r = chatRowOf(item); if (!r.gone) return `${r.name ?? ''} ${r.title ?? ''} ${r.preview ?? ''}` }
    const text = noticeText(item, t, locale)
    return typeof text === 'string' ? text : ''
  }

  // (나를 부른 것's dot: the server's count too, the one the rail's number reads)
  const unreadIn = (f: Filter) => (f === 'calls' && serverCalls > 0) || !!items?.some((x) => !x.readAt && shows(x, f))
  // the server's unread counts: a tab has something unread beyond the loaded rows too
  const canMarkAll = unreadIn(filter) || (filter === 'all' ? serverUnread : serverCalls) > 0
  const [marking, setMarking] = useState(false)
  /** every unread notice of the tab, on the server (the rows not loaded yet too): shown read at once, then read again
   * with the counts (the rail's, the tab dots; the rooms' badges follow their room.read events) */
  const markAll = async () => {
    if (marking) return
    const generation = life.current, tab = filter
    setMarking(true)
    // shown read at once; a failure puts the rows back with a toast (store/inbox.ts)
    const marked = new Set(itemsRef.current?.filter((x) => !x.readAt && shows(x, tab)).map((x) => x.id))
    const was = { unread: serverUnread, calls: serverCalls }
    const r = await markAllNoticesRead(tab, (readAt) => {
      if (generation !== life.current) return
      setList(itemsRef.current?.map((x) => (marked.has(x.id) && !x.readAt === !!readAt ? { ...x, readAt } : x)) ?? null)
      // the tab read: nothing of it is left beyond the loaded rows either (the button goes)
      if (tab === 'all') setServerUnread(readAt ? 0 : was.unread)
      setServerCalls(readAt ? 0 : was.calls)
    })
    if (r.ok && generation === life.current) setError(null)
    // the server says so to every window too; this one reads again now
    notificationsChanged.emit()
    if (generation === life.current) setMarking(false)
  }
  const q = query.trim().toLocaleLowerCase()
  const visible = useMemo(() => (items ?? [])
    .filter((x) => shows(x, filter) && (!q || wordsOf(x).toLocaleLowerCase().includes(q)))
    .sort((a, b) => at(b).localeCompare(at(a))),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [items, filter, q, rooms, locale])
  // under their day, as Drive's Activity (lib/activityKinds.ts byDay)
  const groups = useMemo(() => byDay(visible, at, (iso) => localDay(new Date(iso))).map((g) => ({ ...g, label: dayLabel(at(g.items[0]!), t, locale) })),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  [visible, locale])
  // nothing loaded shows here and older pages are left: read them by themselves, one after another, at most AUTO_PAGES
  // for this choice of tab and search (a read again keeps the rows, so it starts no new run)
  const choice = `${filter}|${q}`
  // a phone: each tab's list comes back where it was after a notice opened from it (lib/keptScroll.ts)
  const keep = useKeptScroll<HTMLDivElement>(`activity:${choice}`)
  const auto = useRef({ choice, pages: 0 })
  if (auto.current.choice !== choice) auto.current = { choice, pages: 0 }
  const empty = !!items && !visible.length && !!cursor && !error
  const seeking = empty && auto.current.pages < AUTO_PAGES
  useEffect(() => {
    // a page still on its way from where the list ended before (a read again moved the end) does not hold this one back
    if (!seeking || !cursor || paging === cursor || auto.current.choice !== choice) return
    auto.current.pages++
    void load(cursor)
  }, [seeking, cursor, paging, ended, choice, load])
  // waiting on an older page (asked by itself or with "Load more"), or about to ask: a skeleton, never "nothing here"
  const waiting = empty && (!!paging || seeking)

  // a phone: the tabs share the width; the search is in the top bar (phone/PhoneBarAction.tsx), its field opens here;
  // every control 44px
  const phone = useMediaQuery('(max-width: 767.98px)')
  const openSearch = () => { setSearching(true); requestAnimationFrame(() => searchRef.current?.focus()) }
  return (
    // the scroll bar's room is kept when a tab's list is short (Windows, a Mac with a mouse): a tab never moves the page
    <div ref={keep} className="flex h-full flex-col overflow-y-auto [scrollbar-gutter:stable]" data-testid="activity">
      <div className={clsx(stickyCls, 'shrink-0 border-b border-line')}>
        <div className={clsx(pageColumn, 'px-4 pt-4 sm:px-6 sm:pt-5 max-md:pt-1')}>
          <div className="flex items-center justify-between gap-3 max-md:block">
            {/* phones: the top bar says the page's name (components/PhoneTopBar.tsx); here for screen readers only */}
            <h1 className="text-title font-semibold tracking-tight max-md:sr-only">{title}</h1>
            <Tooltip label={t('feed.settings')}>
              <Link to="/settings/notifications" className="ml-auto inline-flex size-9 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink max-md:hidden" aria-label={t('feed.settings')} data-testid="activity-settings">
                <Settings size={18} aria-hidden />
              </Link>
            </Tooltip>
          </div>
          {/* a phone: the tabs share the width with a small gap and keep clear of the screen's edges (QA audit 12-02 #71:
              "Threads" and its underline ran to the right edge) */}
          {/* phones: the gear at the end of the tabs' row (phone review 12-11: on a row of its own it took a whole line) */}
          <div className="max-md:flex max-md:items-center max-md:gap-1">
          <div role="tablist" aria-label={title} className="scroll-thin -mb-px mt-2 flex gap-1 overflow-x-auto max-md:mt-0 max-md:grid max-md:min-w-0 max-md:flex-1 max-md:auto-cols-[minmax(0,1fr)] max-md:grid-flow-col max-md:gap-1 max-md:overflow-visible max-md:px-1" data-testid="activity-tabs">
            {filters.map(({ id, label, icon: Icon }) => {
              const on = filter === id
              const word = t(label)
              return (
                <button key={id} type="button" role="tab" aria-selected={on} onClick={() => setFilter(id)}
                  className={clsx(tabCls, on ? 'border-ink font-semibold text-ink' : 'border-transparent text-muted hover:text-ink')}
                  data-testid={`activity-tab-${id}`}>
                  {Icon && <Icon size={15} aria-hidden className="max-md:hidden" />}
                  {/* as wide as when bold, so the selected tab does not push the others */}
                  <span className="grid min-w-0">
                    <span className="col-start-1 row-start-1 truncate">{word}</span>
                    <span aria-hidden className="invisible col-start-1 row-start-1 truncate font-semibold">{word}</span>
                  </span>
                  {id !== 'all' && unreadIn(id) && <span className="size-1.5 rounded-full bg-accent" data-testid={`activity-tab-${id}-unread`}><span className="sr-only">{t('notifications.unreadMark')}</span></span>}
                </button>
              )
            })}
          </div>
          {phone && (
            <Tooltip label={t('feed.settings')}>
              <Link to="/settings/notifications" className="inline-flex size-11 shrink-0 items-center justify-center rounded-lg text-muted hover:bg-hover hover:text-ink" aria-label={t('feed.settings')} data-testid="activity-settings-phone">
                <Settings size={18} aria-hidden />
              </Link>
            </Tooltip>
          )}
          </div>
        </div>
      </div>

      <div className={clsx(pageColumn, 'flex-1 px-4 pb-6 sm:px-6')}>
        {/* the tools: a search of what is loaded */}
        {/* (on a phone nothing shows here while no search is open and nothing is unread: no empty row; the search's
            button is the top bar's, PhoneBarAction) */}
        <div className={clsx('flex flex-wrap items-center gap-2 py-3', phone && !searching && !canMarkAll && 'hidden')} data-testid="activity-tools">
          {searching
            ? <div className="relative min-w-0 flex-1 sm:max-w-xs">
                <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
                <input ref={searchRef} type="search" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape') { setQuery(''); setSearching(false) } }}
                  placeholder={t('feed.search')} aria-label={t('feed.search')} className={`${inputCls} h-9 pr-9 pl-9 max-md:h-11 max-md:pr-11`} data-testid="activity-search" data-own-clear autoFocus />
                <IconButton label={t('picker.clearSearch')} className="absolute top-1/2 right-1 -translate-y-1/2 max-md:right-0 max-md:size-11" onClick={() => { setQuery(''); setSearching(false) }} data-testid="activity-search-clear">
                  <X size={14} aria-hidden />
                </IconButton>
              </div>
            : !phone && <IconButton label={t('feed.search')} className="size-9 border border-field-border" onClick={() => setSearching(true)} data-testid="activity-search-open"><Search size={16} aria-hidden /></IconButton>}
          {phone && !searching && (
            <PhoneBarAction>
              <IconButton label={t('feed.search')} className="size-11 text-muted" onClick={openSearch} data-testid="activity-search-open">
                <Search size={20} aria-hidden />
              </IconButton>
            </PhoneBarAction>
          )}
          {/* quiet, at the end of the row: only while the tab has something unread */}
          {canMarkAll && (
            <button type="button" onClick={() => void markAll()} disabled={marking} aria-busy={marking || undefined}
              className="ml-auto inline-flex h-9 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium text-muted hover:bg-hover hover:text-ink disabled:opacity-50 max-md:h-11"
              data-testid="activity-mark-all-read">
              <CheckCheck size={15} aria-hidden /> {t('feed.markAllRead')}
            </button>
          )}
        </div>

        {error && <ErrorNote onRetry={() => void load()}>{error}</ErrorNote>}
        {((!items && !error) || waiting) && <Skeleton lines={4} />}
        {/* "nothing here" only when no older page is left */}
        {items && !visible.length && !cursor && (
          <EmptyState screen icon={<Inbox size={28} />} title={q && items.length ? t('feed.emptyFiltered') : filter === 'calls' ? t('feed.callsEmpty') : t('notifications.empty')}>
            {/* 대화 has unread conversations (its tab's count, components/rail/railBadges.ts): "nothing here" points there */}
            {unreadRooms(rooms) > 0 && <Link to={TAB_ROOT.chats} className="font-medium text-accent-text hover:underline" data-testid="activity-new-in-chats">{t('feed.newInChats')}</Link>}
          </EmptyState>
        )}
        {groups.map((g, i) => (
          <section key={g.day} aria-labelledby={`activity-day-${g.day}`} data-testid="activity-day">
            <h2 id={`activity-day-${g.day}`} className={clsx('-mx-4 border-line px-4 pt-4 pb-1 text-sm font-semibold text-ink sm:-mx-6 sm:px-6', i > 0 && 'mt-1 border-t')}>{g.label}</h2>
            <ul data-testid="notifications-inbox">
              {/* the same words on one day are one row (lib/activityKinds.ts foldSame); opening it reads them all */}
              {foldSame(g.items, (x) => (isRoomRow(x) || !foldable(x) ? null : noticeFoldKey(x, t, locale))).map(({ item, more }) => isRoomRow(item)
                ? <RoomRow key={item.id} item={item} onOpen={() => void read(item)} />
                : isChatThreadRow(item)
                  ? <ChatThreadRow key={item.id} item={item} onOpen={() => void read(item)} />
                  : <NoticeRow key={item.id} item={item} times={more.length + 1} unreadN={rowUnread(item, more)} onRead={() => void readAll([item, ...more])} onChanged={() => void load()} />)}
            </ul>
          </section>
        ))}
        {/* nothing among the rows read so far: says so, with the way to older ones */}
        {empty && !waiting && <p className="pt-3 text-sm text-muted" data-testid="activity-not-in-recent">{t('feed.notInRecent', { n: items!.length })}</p>}
        {cursor && items && !paging && !waiting && <div className="pt-3"><Button onClick={() => void load(cursor)} data-testid="activity-load-more">{t('common.loadMore')}</Button></div>}
        {phone && items && <MeHint />}
      </div>
    </div>
  )
}

/** A phone's line at the end of 활동, once on this browser: Settings are under the photo at the top right (MeButton.tsx;
 * docs/decisions/20261201-phone-activity-tab.md: 나 is no tab any more). Marked seen only once it has scrolled into view
 * (a long list may keep it below the fold for several visits); it stays for this visit. No IntersectionObserver: seen as
 * it shows. Storage blocked: never shown (a line every visit would be noise). */
function MeHint() {
  const t = useT()
  const [show] = useState(() => {
    try {
      return localStorage.getItem(ME_HINT_SEEN_KEY) === null
    } catch {
      return false
    }
  })
  const ref = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    const el = ref.current
    if (!show || !el) return
    const seen = () => {
      try {
        localStorage.setItem(ME_HINT_SEEN_KEY, '1')
      } catch { /* blocked */ }
    }
    if (typeof IntersectionObserver === 'undefined') return seen()
    const io = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return
      seen()
      io.disconnect()
    })
    io.observe(el)
    return () => io.disconnect()
  }, [show])
  if (!show) return null
  return (
    <p ref={ref} className="mt-6 flex items-center justify-center gap-2 px-4 text-center text-sm text-muted text-balance break-keep" data-testid="activity-me-hint">
      <CircleUserRound size={16} className="shrink-0" aria-hidden />
      <span>{t('feed.meHint')}</span>
    </p>
  )
}

const rowCls = '-mx-2 flex min-w-0 items-start gap-3 rounded-lg px-2 py-3 hover:bg-hover'

/** One row's frame: the photo, who and the time on one line, the line, and where it was under it; on the right, while
 * unread, the count (or a dot). */
function RowBody({ face, who, iso, unread, line, context, count }: { face: ReactNode; who: ReactNode; iso: string; unread: boolean; line: ReactNode; context: ReactNode; count?: ReactNode }) {
  const locale = useLocale()
  return <>
    {face}
    <span className="min-w-0 flex-1">
      <span className="flex min-w-0 items-baseline gap-2">
        <span className={clsx('min-w-0 truncate', rowName({ unread }))}>{who}</span>
        <time dateTime={iso} className="shrink-0 text-xs text-faint">{timeOf(iso, locale)}</time>
      </span>
      <span className={clsx('mt-0.5 block text-sm break-words', unread ? 'text-ink' : 'text-muted')}>{line}</span>
      {context && <span className="mt-1 flex min-w-0 items-center gap-1.5 text-xs text-muted">{context}</span>}
    </span>
    {unread && <span className="mt-0.5 shrink-0">{count ?? <span className="block size-2 rounded-full bg-accent" />}</span>}
  </>
}

/** A conversation: who wrote (and how many more), the newest line, and where (Direct message, #room, › Thread), the
 * count of what is unread there on the right. Opens the place at my first unread message. */
function RoomRow({ item, onOpen }: { item: RoomNotice; onOpen: () => void }) {
  const t = useT()
  const title = useRoomTitle()
  const listed = useRooms((s) => s.rooms.find((r) => r.id === item.room.id) ?? null)
  const { who, where, line, mark, file } = roomRowText(item.room, t, listed ? title(listed) : null)
  const unread = !item.readAt
  const n = item.room.count ?? 1
  // a private channel (a named group room) has its lock, as in the Chats list
  const PlaceIcon = item.room.thread ? MessagesSquare : listed && isProjectRoom(listed) ? Folder : listed && isPrivateChannel(listed) ? Lock : item.room.kind === 'dm' || item.room.kind === 'group' ? MessageCircle : Hash
  return (
    <li data-testid="notification-item" data-row-key={item.id}>
      <Link to={roomNoticeLink(item.room)} onClick={onOpen} className={rowCls} data-testid="notification-room-row" data-unread={unread ? '' : undefined}>
        <RowBody
          face={<Face room={item.room} />}
          who={<bdi data-testid="notification-room-who">{who}</bdi>}
          iso={item.room.at ?? item.createdAt}
          unread={unread}
          line={<><span className={clsx('line-clamp-2', koreanKeep(line))} data-testid="notification-room-line">
            {/* no orange "@" of its own (the line names who, and "in #room" says it is a mention): read out only */}
            {mark && <span className="sr-only">{mark}: </span>}
            <bdi>{line}</bdi>
          </span>{file && <RoomRowFile name={file} />}</>}
          context={<><PlaceIcon size={13} aria-hidden className="shrink-0" /><bdi className="truncate" data-testid="notification-room-where">{mark ? t('feed.mentionIn', { where }) : where}</bdi></>}
          count={<span className="rounded-full bg-accent px-1.5 text-micro font-medium text-accent-ink" data-testid="notification-room-count">
            <span aria-hidden>{badgeText(n)}</span><span className="sr-only">{t('rooms.unread', { n })}</span>
          </span>}
        />
      </Link>
    </li>
  )
}

/** A reply in a thread under a shared AI chat's answer that I follow (a conversation row, as a room thread's): who
 * replied or mentioned me with their photo, a line that names neither (Mentioned you / Replied in a thread), the
 * chat. Opens the thread (/c/<chat>/t/<answer>); one I no longer see says so and opens nothing. */
function ChatThreadRow({ item, onOpen }: { item: InboxNotification; onOpen: () => void }) {
  const t = useT()
  const th = chatRowOf(item)
  const unread = !item.readAt
  const link = noticeLink(item)
  usePeopleList() // the photo's version (components/settings/RoomNoticeRow.tsx Face)
  const user = useAvatarOf(th.byId && th.name ? { id: th.byId, name: th.name } : null)
  const text = chatThreadRowLine(item, t)
  const mention = th.mention && !th.gone
  const body = <RowBody
    face={user ? <Avatar user={user} size={36} className="mt-0.5" /> : <span aria-hidden className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-full bg-hover text-muted"><MessagesSquare size={16} /></span>}
    who={<bdi data-testid="notification-chat-thread-who">{th.name ?? aiName(t)}</bdi>}
    iso={item.createdAt}
    unread={unread}
    // a mention's line has no orange "@" in front ("@ @QA Member", phone review 12-11; none at all since the follow-up:
    // the line's own @name says it), "mention" read out only; Korean words stay whole ("@" never left at a line's end
    // before "트리나"): as RoomRow
    line={<span className={clsx('line-clamp-2', koreanKeep(text))} data-testid="notification-text">
      {mention && <span className="sr-only">{t('notifications.room.mention')}: </span>}
      <bdi>{text}</bdi>
    </span>}
    context={th.title && !th.gone ? <><MessagesSquare size={13} aria-hidden className="shrink-0" /><bdi className="truncate">{th.title}</bdi></> : null}
  />
  if (!link) return (
    <li data-testid="notification-item" data-row-key={item.id} data-unread={unread ? '' : undefined}>
      <button type="button" onClick={onOpen} className={clsx(rowCls, 'w-full text-left')} data-testid="notification-chat-thread-row">{body}</button>
    </li>
  )
  return (
    <li data-testid="notification-item" data-row-key={item.id}>
      <Link to={link.to} onClick={onOpen} className={rowCls} data-testid="notification-chat-thread-row" data-unread={unread ? '' : undefined}>{body}</Link>
    </li>
  )
}

/** A notice of the app's own: a bell for a photo, the app's name, the notice's words; under them what it is about (the
 * project). With a place to open the row is that link; without, it keeps "Mark as read". A handover's buttons sit under
 * the row, not in the link. */
function NoticeRow({ item, times = 1, unreadN = item.readAt ? 0 : 1, onRead, onChanged }: { item: InboxNotification; times?: number; unreadN?: number; onRead: () => void; onChanged: () => void }) {
  const t = useT(), locale = useLocale()
  const unread = unreadN > 0
  const link = noticeLink(item)
  const d = item.devEnv
  // what it is about: a project, or the chat someone shared with me (its title while I still see it)
  const project = item.link === 'project' && d?.projectName ? d.projectName : item.code === 'chat.shared' && item.chatShared?.title ? item.chatShared.title : item.code === 'chat.lost' && item.chatLost?.title ? item.chatLost.title : item.code === 'chat.left' && item.chatLeft?.title ? item.chatLeft.title : null
  // a member's ask to add an app (an owner or admin): what the row does while it waits, as a button inside the row's link
  // (the row opens the app's setup), and "Added" once members can connect it
  const sr = item.code === 'service.request' ? item.serviceRequest : undefined
  const ask = sr?.open
    ? <span className="mt-1 inline-flex h-8 items-center rounded-lg border border-field-border bg-surface px-3 text-sm font-medium text-ink" data-testid="notification-service-setup">{t('gapps.setUpLink', { name: requestableName(sr.service) })}</span>
    : sr?.added ? <span className="flex items-center gap-1 text-ok" data-testid="notification-service-added"><Check size={13} aria-hidden />{t('notifications.serviceRequest.added')}</span> : null
  const fileAsk = item.code === 'file.access_requested' && !!item.fileShare
  // a request to open my chat or project (docs/decisions/20261116-chat-project-ask-access.md): Share / Add and Decline
  const accessAsk = item.code === 'access.requested' && !!item.accessRequest
  const below = item.handover || item.roomApp?.roomId || item.roomAppLeaver?.roomId || item.keyFiles?.files.length || fileAsk || accessAsk ? <>
    {fileAsk && <FileRequestExtras item={item} onRead={onRead} onChanged={onChanged} />}
    {accessAsk && <AccessRequestExtras item={item} onRead={onRead} onChanged={onChanged} />}
    {item.handover && <HandoverNoticeExtras item={item} onRead={onRead} onChanged={onChanged} />}
    {item.code === 'room_app.paused' && <PausedNoticeExtras item={item} onRead={onRead} onChanged={onChanged} />}
    {item.code === 'room_app.leaver' && <LeaverNoticeExtras item={item} onRead={onRead} />}
    {/* older AI-made files with a saved key in them: each one to open (the row itself opens nothing) */}
    {item.code === 'files.stored_key' && <KeyFilesNoticeExtras item={item} onRead={onRead} />}
  </> : null
  const body = <RowBody
    face={<span aria-hidden className="mt-0.5 flex size-9 shrink-0 items-center justify-center rounded-lg bg-hover text-muted"><Bell size={16} /></span>}
    who={aiName(t)}
    iso={item.createdAt}
    unread={unread && !!link}
    line={<span data-testid="notification-text">{noticeText(item, t, locale)}{times > 1 && <span className="text-faint" data-testid="notification-times">{' · '}{t('activity.times', { count: times })}</span>}</span>}
    context={ask ?? (project ? <span className="block min-w-0 truncate" data-testid="notification-project"><bdi>{project}</bdi></span> : null)}
    // (a fold with more than one unread notice: how many, so the rows add up to 알림's number; lib/activityKinds.ts rowUnread)
    count={unread && link ? (unreadN > 1
      ? <span className="block min-w-4 rounded-full bg-accent px-1 text-center text-nano leading-4 font-medium text-accent-ink tabular-nums" data-testid="notification-unread" data-count={unreadN}><span aria-hidden>{unreadN}</span><span className="sr-only">{t('notifications.unreadMark')} {unreadN}</span></span>
      : <span className="block size-2 rounded-full bg-accent" data-testid="notification-unread"><span className="sr-only">{t('notifications.unreadMark')}</span></span>) : undefined}
  />
  if (!link) return (
    <li data-testid="notification-item" data-row-key={item.id} data-unread={unread ? '' : undefined}>
      <div className="flex min-w-0 items-start gap-3 py-3">
        {body}
        {unread && <Button size="sm" onClick={onRead}>{t('notifications.markRead')}</Button>}
      </div>
      {below && <div className="-mt-2 min-w-0 pb-3 pl-12">{below}</div>}
    </li>
  )
  return (
    <li data-testid="notification-item" data-row-key={item.id}>
      <Link to={link.to} onClick={onRead} className={rowCls} data-testid={link.testId} data-unread={unread ? '' : undefined}>{body}</Link>
      {below && <div className="-mt-2 min-w-0 pb-3 pl-12">{below}</div>}
    </li>
  )
}
