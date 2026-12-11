// 알림's list panel beside the rail (활동 before; docs/decisions/20261209-simple-member-ui-2.md): the one place with every
// notice, read like Drive's Activity page: the rows under their day (오늘, 어제, a date), newest first, read and unread
// together. Its header: "Mark all as read" while the filter has something unread (전체: every notice; 나를 부른 것: those
// rows alone; the server reads them, and a conversation row's room or thread is read to its newest message too).
// Notification settings are in Settings and beside this list on the right (pages/Activity.tsx), not here. Then the
// owner's setup row while it shows and the two filters, 전체 · 나를 부른 것 (lib/activityKinds.ts; a link's `?tab=` picks
// one; no "⋯" and no 안 읽음 switch). A row is two lines: a conversation's where and when, then "who: line" (a 1:1 DM:
// the person's name, then the line); a notice's words and when. A notice opens on the right while 알림 stays lit
// (lib/rail.ts railState): its chat, project, scheduled task or setup page; one with no page of its own, or with buttons
// or a job's log under it, opens as itself (/activity?n=<id>, pages/Activity.tsx). Opening one reads it. The rail's mark
// counts the unread rows of 나를 부른 것 (store/inbox.ts useActivityCounts).
import clsx from 'clsx'
import { Bell, CalendarClock, CheckCheck, MessagesSquare, Plug } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import type { InboxNotification } from '@mycel/shared/api'
import { useLocale, useT } from '../../i18n'
import { api, API, errorText } from '../../lib/api'
import { ACTIVITY_CHIPS, byDay, callsCount, chipOf, chipOfParam, foldable, foldSame, inChip, newestFirst, rowTime, rowUnread, type ActivityChip } from '../../lib/activityKinds'
import { dayLabel } from '../../lib/activity'
import { intlTag, localDay } from '../../lib/format'
import { ACTIVITY_OPENED_KEY } from '../../lib/localData'
import { RAIL_STATE_KEY, useRailHere } from '../../lib/rail'
import { aiName, TAB_ROOT } from '../../lib/tabs'
import { accessChanged, notificationsChanged, reloadAsked } from '../../store/live'
import { keepPendingReads, markAllNoticesRead, markNoticeRead } from '../../store/inbox'
import { peekCached, rememberCached } from '../../store/listCache'
import { useRooms } from '../../store/rooms'
import { unreadRooms } from '../rail/railBadges'
import { SetupRow } from '../onboarding/SetupRow'
import { chatRowOf, chatThreadRowLine, isChatConversationRow, noticeFoldKey, noticeLink, noticeText } from '../settings/Notifications'
import { isRoomRow, roomRowText } from '../settings/RoomNoticeRow'
import { useRoomTitle } from '../rooms/RoomIcon'
import { Avatar } from '../Avatar'
import { TrinaStar } from '../TrinaStar'
import { useAvatarOf } from '../../store/people'
import { IconButton } from '../ui'
import { ListRow } from '../list/List'
import { PanelFrame, panelRowBox } from './PanelFrame'

/** while the unread ones are not all loaded, this many older pages are read by themselves */
const AUTO_PAGES = 9
const PAGE = 30

/** A notice opens as itself in the main area (not at its link) when it has no page of its own or carries what only its
 * own view shows: a handover's buttons, an ask to add an app with its button, a paused room app's Resume now. */
export function opensAsItself(item: InboxNotification): boolean {
  return !noticeLink(item) || !!item.handover || (item.code === 'service.request' && !!item.serviceRequest?.open)
    // an app paused in a room that can still be resumed: its Resume now (components/rooms/apps/PausedNotice.tsx)
    || (item.code === 'room_app.paused' && !!item.roomApp?.canResume && !!item.roomApp.pausedUntil)
}

/** A page's address as a notice leads there: a room's or thread's `?m=` (the message it starts at, which the room drops
 * once it has scrolled there) is the same page. */
export function noticePage(to: string): string {
  const at = to.indexOf('?')
  if (at < 0 || !/^\/rooms\//.test(to)) return to
  const q = new URLSearchParams(to.slice(at + 1))
  q.delete('m')
  const rest = q.toString()
  return rest ? `${to.slice(0, at)}?${rest}` : to.slice(0, at)
}

/** the history entry's state key that names the notice opened from here (its page can be another notice's too) */
export const NOTICE_STATE_KEY = 'notice'

/** where a notice opens: its own view, or its page with 활동 kept lit and the notice named (openNotice) */
export function noticeTarget(item: InboxNotification): { to: string; state?: Record<string, string> } {
  if (opensAsItself(item)) return { to: `/activity?n=${encodeURIComponent(item.id)}` }
  return { to: noticeLink(item)!.to, state: { [RAIL_STATE_KEY]: 'activity', [NOTICE_STATE_KEY]: item.id } }
}

/** The one notice open on the right, or none: its own view (?n=); else, while 활동 is lit, the notice this entry was
 * opened from (its state names it, or `kept` names it for this page: the rail's 활동 reopening it), or, with no name (a link from elsewhere that lit 활동), the only notice that leads to this page. Two notices
 * can lead to one page (two people joined one project): the page alone then picks none, so at most one row is selected. */
export function openNotice(
  items: readonly InboxNotification[],
  at: { pathname: string; search: string; state?: unknown; lit: string | null },
  kept?: { here: string; id: string } | null,
): string | null {
  if (at.pathname === '/activity') return new URLSearchParams(at.search).get('n')
  if (at.lit !== 'activity') return null
  const here = noticePage(`${at.pathname}${at.search}`)
  const leadsHere = (x: InboxNotification) => { const to = noticeLink(x)?.to; return !opensAsItself(x) && !!to && noticePage(to) === here }
  const named = namedNotice(at.state) ?? (kept?.here === here ? kept.id : null)
  if (named) {
    const item = items.find((x) => x.id === named)
    return item && leadsHere(item) ? named : null
  }
  const matches = items.filter(leadsHere)
  return matches.length === 1 ? matches[0]!.id : null
}
const namedNotice = (state: unknown): string | null => {
  const v = state && typeof state === 'object' ? (state as Record<string, unknown>)[NOTICE_STATE_KEY] : undefined
  return typeof v === 'string' ? v : null
}
/** the notice last opened from here and its page, for this browser tab (sessionStorage, as lib/rail.ts keeps each
 * place's page, so the rail's 활동 reopening that page after a reload still names it; signing out clears it): another
 * page with 활동 lit forgets it */
type Kept = { here: string; id: string }
function readKept(): Kept | null {
  try {
    const v = JSON.parse(sessionStorage.getItem(ACTIVITY_OPENED_KEY) ?? 'null') as Partial<Kept> | null
    return v && typeof v.here === 'string' && typeof v.id === 'string' ? { here: v.here, id: v.id } : null
  } catch {
    return null
  }
}
function writeKept(v: Kept | null) {
  try {
    if (v) sessionStorage.setItem(ACTIVITY_OPENED_KEY, JSON.stringify(v))
    else sessionStorage.removeItem(ACTIVITY_OPENED_KEY)
  } catch {
    /* not kept: a private window may refuse */
  }
}
/** what is kept, brought up to date with the entry on screen (only while 활동 is lit on a page of its notices) */
function keptFor(at: { pathname: string; search: string; state?: unknown; lit: string | null }): Kept | null {
  const kept = readKept()
  if (at.lit !== 'activity' || at.pathname === '/activity') return kept
  const named = namedNotice(at.state), here = noticePage(`${at.pathname}${at.search}`)
  if (named) {
    if (kept?.here !== here || kept.id !== named) writeKept({ here, id: named })
    return { here, id: named }
  }
  if (kept && kept.here !== here) {
    writeKept(null)
    return null
  }
  return kept
}

/** what 알림's list keeps between visits */
export type KeptFeed = { items: InboxNotification[]; cursor: string | null; unread: number; calls?: number }
export const FEED_KEY = 'feed:panel'

export function ActivityPanel() {
  const t = useT(), locale = useLocale()
  const newInChats = useRooms((s) => unreadRooms(s.rooms) > 0)
  const { pathname, search, state, key } = useLocation()
  const navigationType = useNavigationType()
  const navigate = useNavigate()
  // a link to a filter (/activity?tab=calls, an old ?tab=mentions too) picks it: as the list opens, and when a link is
  // followed later. Back and Forward (POP) never put an older filter back over the one picked since; a filter picked on
  // /activity writes the address (a replace), so Back to it finds the filter picked there
  const asked = pathname === '/activity' ? chipOfParam(new URLSearchParams(search).get('tab')) : null
  const [chip, setChip] = useState<ActivityChip>(asked ?? 'all')
  useEffect(() => { if (asked && navigationType !== 'POP') setChip(asked) }, [asked, key, navigationType])
  const pick = (c: ActivityChip) => {
    setChip(c)
    if (pathname !== '/activity') return
    const next = new URLSearchParams(search)
    if (c === 'all') next.delete('tab')
    else next.set('tab', c)
    const rest = next.toString()
    navigate(rest ? `/activity?${rest}` : '/activity', { replace: true, state })
  }
  // the list as this window last showed it (store/listCache.ts): 알림 again shows it at once and reads it behind it
  const [kept] = useState(() => peekCached<KeptFeed>(FEED_KEY))
  const [items, setItems] = useState<InboxNotification[] | null>(kept?.items ?? null)
  const [cursor, setCursor] = useState<string | null>(kept?.cursor ?? null)
  const [unread, setUnread] = useState(kept?.unread ?? 0)
  const [calls, setCalls] = useState(kept?.calls ?? 0)
  useEffect(() => { rememberCached<KeptFeed>(FEED_KEY, items ? { items, cursor, unread, calls } : undefined) }, [items, cursor, unread, calls])
  const [error, setError] = useState<string | null>(null)
  const [paging, setPaging] = useState(false)
  const [marking, setMarking] = useState(false)
  const pages = useRef(0)
  const itemsRef = useRef<InboxNotification[] | null>(items)
  const life = useRef(0)
  // the newest read again wins: an older answer that lands late (or one sent before a row was read here) is dropped
  const sequence = useRef(0)
  useEffect(() => {
    life.current++
    return () => void life.current++
  }, [])

  /** the newest rows again (as many as are loaded), or `after` the next older page */
  const load = useCallback(async (after?: string) => {
    const generation = life.current
    const seq = after ? sequence.current : ++sequence.current
    if (after) setPaging(true)
    try {
      const limit = after ? PAGE : Math.min(100, Math.max(PAGE, itemsRef.current?.length ?? 0))
      const r = await api.call(API.listNotifications, { query: { limit, ...(after ? { cursor: after } : {}) } })
      if (generation !== life.current || seq !== sequence.current) return
      if (!after) pages.current = 0
      // (a row being marked read here keeps its mark: this read may be from before it)
      const next = keepPendingReads(after ? [...new Map([...(itemsRef.current ?? []), ...r.items].map((x) => [x.id, x])).values()] : r.items, itemsRef.current)
      itemsRef.current = next
      setItems(next)
      setCursor(r.nextCursor)
      setUnread(r.unreadCount)
      setCalls(callsCount(r))
      setError(null)
    } catch (e) {
      if (generation === life.current) setError(errorText(e, locale, t('error.network')))
    } finally {
      if (generation === life.current && after) setPaging(false)
    }
    // useT returns a fresh function; its translations change only with locale
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locale])
  useEffect(() => {
    void load()
    const offs = [notificationsChanged.on(() => void load()), reloadAsked.on(() => void load()), accessChanged.on(() => void load())]
    return () => offs.forEach((off) => off())
  }, [load])
  // unread ones not loaded yet: the older pages, by themselves, a few at most (the filters' dots and "Mark all as read"
  // go by the loaded rows, so an old unread mention must be among them)
  const loadedUnread = items?.filter((x) => !x.readAt).length ?? 0
  useEffect(() => {
    if (!cursor || paging || loadedUnread >= unread || pages.current >= AUTO_PAGES) return
    pages.current++
    void load(cursor)
  }, [cursor, paging, loadedUnread, unread, load])

  /** the rows through `f`, on screen and for the reads after */
  const patch = (f: (x: InboxNotification) => InboxNotification) => {
    const next = itemsRef.current?.map(f) ?? null
    itemsRef.current = next
    setItems(next)
  }
  // read at once, with the rail's mark (store/inbox.ts); a failure puts it back with a toast
  const read = (item: InboxNotification) => {
    if (item.readAt) return
    sequence.current++
    let shown = false
    const call = inChip(item, 'calls')
    void markNoticeRead(item, (readAt) => {
      patch((x) => (x.id === item.id ? { ...x, readAt } : x))
      if (!!readAt === shown) return
      shown = !!readAt
      setUnread((n) => Math.max(0, n + (readAt ? -1 : 1)))
      if (call) setCalls((n) => Math.max(0, n + (readAt ? -1 : 1)))
    })
  }
  const markAll = async () => {
    const tab = chip
    if (marking) return
    setMarking(true)
    sequence.current++
    const was = { unread, calls }
    const marked = new Set(itemsRef.current?.filter((x) => !x.readAt && inChip(x, tab)).map((x) => x.id))
    await markAllNoticesRead(tab, (readAt) => {
      patch((x) => (marked.has(x.id) && !x.readAt === !!readAt ? { ...x, readAt } : x))
      // 전체 empties both counts, 나를 부른 것 its own (the read after says how much of the rest is left)
      if (tab === 'all') setUnread(readAt ? 0 : was.unread)
      setCalls(readAt ? 0 : was.calls)
    })
    // the server says so to every window too; this one reads again now
    notificationsChanged.emit()
    setMarking(false)
  }

  // the row open on the right: its own view (?n=), or its page opened from here (알림 still lit)
  // (one row at most: openNotice)
  const lit = useRailHere()
  const at = { pathname, search, state, lit }
  const openId = openNotice(items ?? [], at, keptFor(at))
  const isOpen = (item: InboxNotification) => openId !== null && openId === item.id

  const shown = newestFirst((items ?? []).filter((x) => inChip(x, chip)))
  // a filter's dot: the server's count of it (the rail's number reads the same) or a loaded row of it still unread
  const unreadIn = (c: ActivityChip) => (c === 'calls' && calls > 0) || (items ?? []).some((x) => !x.readAt && inChip(x, c))
  // under their day (오늘, 어제, a date: as Drive's Activity); the same words on the same day are one row (opening it
  // reads them all); a conversation's row never folds
  const days = byDay(shown, rowTime, (iso) => localDay(new Date(iso))).map((d) => ({
    day: d.day,
    rows: foldSame(d.items, (x) => (isRoomRow(x) || !foldable(x) ? null : noticeFoldKey(x, t, locale))),
  }))
  const row = ({ item, more }: { item: InboxNotification; more: InboxNotification[] }) => (
    <NoticeRow key={item.id} item={item} times={more.length + 1} unreadN={rowUnread(item, more)} open={isOpen(item)} onOpen={() => { read(item); more.forEach(read) }} />
  )
  const empty = !!items && !shown.length
  const canMarkAll = chip === 'all' ? unread > 0 : unreadIn('calls')
  return (
    <PanelFrame
      title={t('inbox.title')}
      testId="activity-panel"
      actions={
        canMarkAll && (
          <IconButton label={t('feed.markAllRead')} onClick={() => void markAll()} disabled={marking} data-testid="activity-panel-mark-all">
            <CheckCheck size={16} aria-hidden />
          </IconButton>
        )
      }
      top={
        <>
          <SetupRow />
          <div role="group" aria-label={t('activity.chips')} className="flex items-center gap-1 pt-1" data-testid="activity-panel-chips">
            {ACTIVITY_CHIPS.map((c) => (
              <button key={c} type="button" aria-pressed={chip === c} onClick={() => pick(c)} className={chipCls(chip === c)} data-testid={`activity-chip-${c}`}>
                {t(c === 'all' ? 'feed.tab.all' : 'feed.tab.calls')}
                {c !== 'all' && unreadIn(c) && <span className="size-1.5 shrink-0 rounded-full bg-accent" data-testid={`activity-chip-${c}-dot`}><span className="sr-only">{t('notifications.unreadMark')}</span></span>}
              </button>
            ))}
          </div>
        </>
      }
    >
      {error && <p role="alert" className="px-3 py-2 text-meta text-danger">{error}</p>}
      {!items && !error && <div className="mx-auto mt-4 size-4 animate-spin rounded-full border-2 border-line border-t-faint" role="status" aria-label={t('common.loading')} />}
      {empty && !cursor && <p className="px-3 py-2 text-sm text-faint" data-testid="activity-panel-empty">{chip === 'all' ? t('notifications.empty') : t('feed.callsEmpty')}</p>}
      {/* 대화 has unread conversations (the rail's count): "nothing here" points there */}
      {empty && !cursor && newInChats && <Link to={TAB_ROOT.chats} className="block px-3 pb-2 text-sm font-medium text-accent-text hover:underline" data-testid="activity-new-in-chats">{t('feed.newInChats')}</Link>}
      {days.length > 0 && (
        <div aria-label={t('inbox.title')} data-testid="activity-panel-list">
          {days.map((d) => (
            <section key={d.day} aria-labelledby={`activity-panel-day-${d.day}`} data-testid="activity-panel-day">
              <h3 id={`activity-panel-day-${d.day}`} className="px-3 pt-3 pb-1 text-meta font-semibold text-muted" data-testid="activity-panel-day-label">
                {dayLabel(d.day, intlTag(locale), { today: t('feed.today'), yesterday: t('sidebar.yesterday') })}
              </h3>
              <ul>{d.rows.map(row)}</ul>
            </section>
          ))}
        </div>
      )}
      {cursor && items && (
        <button type="button" onClick={() => void load(cursor)} disabled={paging} className={clsx(panelRowBox, 'text-meta text-muted')} data-testid="activity-panel-more">
          {t('common.loadMore')}
        </button>
      )}
    </PanelFrame>
  )
}

/** a filter: 28 px, a touch screen takes taps from a 44 px box around it (its ::after: 26 px inside the border + 2 × 9)
 * and it is at least 44 px wide; the same look either way */
const chipCls = (on: boolean) => clsx(
  "relative inline-flex h-7 shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full border px-2 text-meta font-medium pointer-coarse:min-w-11 pointer-coarse:after:absolute pointer-coarse:after:inset-x-0 pointer-coarse:after:-inset-y-[9px] pointer-coarse:after:content-['']",
  on ? 'border-ink bg-ink text-canvas' : 'border-field-border text-muted hover:bg-hover hover:text-ink',
)

/** a row's time under its day's heading: the time of day */
const timeOfDay = (iso: string, locale: Parameters<typeof intlTag>[0]) => new Intl.DateTimeFormat(intlTag(locale), { timeStyle: 'short' }).format(new Date(iso))

/** The writer's photo in the row's people box: the AI's mark for an answer of the AI, the letter without a photo. */
function RowFace({ id, name, ai }: { id?: string | null; name?: string | null; ai?: boolean }) {
  const user = useAvatarOf(id && name ? { id, name } : null)
  if (ai) return <TrinaStar size={18} />
  return user ? <Avatar user={user} size="fill" /> : <MessagesSquare />
}

/** the row's dot while unread (a screen reader hears what it is) */
/** A row's unread mark: a dot, or for a fold with more than one unread notice how many (lib/activityKinds.ts rowUnread),
 * so the rows add up to 알림's number. */
function UnreadDot({ label, n = 1 }: { label: string; n?: number }) {
  if (n > 1)
    return (
      <span className="mt-0.5 min-w-4 shrink-0 rounded-full bg-accent px-1 text-center text-nano leading-4 font-medium text-accent-ink tabular-nums max-md:mt-0" data-testid="activity-panel-dot" data-count={n}>
        <span aria-hidden>{n}</span><span className="sr-only">{label} {n}</span>
      </span>
    )
  return (
    <span className="mt-1.5 size-2 shrink-0 rounded-full bg-accent max-md:mt-0" data-testid="activity-panel-dot">
      <span className="sr-only">{label}</span>
    </span>
  )
}

/** A conversation (a mention, a reply in a thread I follow, in a room or under a shared AI chat's answer), two lines:
 * where it was (#room › 스레드, a group chat, the shared chat's title) and when, then "who: the line" cut to one line
 * (the line carries its own @name; a screen reader hears "mention" on the dot). A 1:1 DM says the person's name once,
 * on the first line. The writer's photo; a dot while unread. Opens the room or the thread (noticeTarget), 활동 still lit. */
function ConversationRow({ item, open, onOpen }: { item: InboxNotification; open: boolean; onOpen: () => void }) {
  const t = useT(), locale = useLocale()
  const title = useRoomTitle()
  const roomId = item.room?.id
  const listed = useRooms((s) => (roomId ? s.rooms.find((r) => r.id === roomId) ?? null : null))
  const unread = !item.readAt
  const target = noticeLink(item) ? noticeTarget(item) : null
  let face: ReactNode, who: string, line: ReactNode, where: string | null, mention: boolean
  if (isRoomRow(item)) {
    const words = roomRowText(item.room, t, listed ? title(listed) : null)
    face = <RowFace id={item.room.fromId} name={item.room.from} ai={item.room.ai} />
    who = words.who
    line = words.line
    mention = !!words.mark
    // a 1:1 DM: its person's name is the place (and once is enough)
    where = item.room.kind === 'dm' ? null : words.where
    if (item.room.kind === 'dm' && item.room.thread) who = `${who} › ${t('rooms.thread')}`
  } else {
    const th = chatRowOf(item)
    face = <RowFace id={th.byId} name={th.name ?? undefined} />
    who = th.name ?? aiName(t)
    // who is before the line and the chat above it: the line names neither
    line = chatThreadRowLine(item, t)
    mention = th.mention && !th.gone
    where = th.title && !th.gone ? th.title : null
  }
  const at = item.room?.at ?? item.createdAt
  return (
    <ListRow
      to={target?.to}
      state={target?.state}
      onClick={onOpen}
      selected={open}
      unread={unread}
      face
      icon={face}
      name={where ? <bdi data-testid="activity-panel-where">{where}</bdi> : <bdi data-testid="activity-panel-who">{who}</bdi>}
      nameEnd={<time dateTime={at}>{timeOfDay(at, locale)}</time>}
      nameTestId="activity-panel-text"
      // (one unread look for every row, QA 12-11: the first line semibold in ink and the dot; the second line keeps the
      // meta's colour, read or not, as a notice's time does)
      meta={
        <span>
          {where && <><bdi data-testid="activity-panel-who">{who}</bdi>{line ? ': ' : null}</>}
          {line ? <bdi data-testid="activity-panel-line">{line}</bdi> : null}
        </span>
      }
      metaTestId="activity-panel-meta"
      end={unread && <UnreadDot label={mention ? t('notifications.room.mention') : t('notifications.unreadMark')} />}
      testId="activity-panel-row"
      link={{ 'data-unread': unread ? '' : undefined, 'data-chip': 'conversation' }}
    />
  )
}

/** the chat a notice is about (shared with me, lost, left), while I still see its title */
function noticeChat(item: InboxNotification): string | null {
  if (item.code === 'chat.shared') return item.chatShared?.title ?? null
  if (item.code === 'chat.lost') return item.chatLost?.title ?? null
  if (item.code === 'chat.left') return item.chatLeft?.title ?? null
  return null
}

/** One notice: its kind's icon, its words (two lines at most, the whole width: audit 12-02 #37), and under them when
 * (with "3 times" for a fold of the same words that day, foldSame); a dot while unread (a fold with more than one unread:
 * how many, rowUnread). A notice about a chat says the
 * words on one line and the chat's title under them, before the time. A link to where it opens (noticeTarget), so it
 * can also open in a new tab. A conversation row is ConversationRow. */
function NoticeRow({ item, times = 1, unreadN = item.readAt ? 0 : 1, open, onOpen }: { item: InboxNotification; times?: number; unreadN?: number; open: boolean; onOpen: () => void }) {
  const t = useT(), locale = useLocale()
  if (isRoomRow(item) || isChatConversationRow(item)) return <ConversationRow item={item} open={open} onOpen={onOpen} />
  const unread = unreadN > 0
  const kind = chipOf(item)
  const Icon = kind === 'trina' ? CalendarClock : kind === 'requests' ? Plug : Bell
  // a file shared with me that no longer opens (docs/decisions/20261120-file-share-gone-notice.md): muted, opens
  // nothing; while unread a press only reads it (read, it drops out of the list on the next load)
  const gone = item.code === 'file.shared' && !!item.fileShare?.gone
  const target = gone ? null : noticeTarget(item)
  const chat = noticeChat(item)
  const text = noticeText(item, t, locale)
  return (
    <ListRow
      to={target?.to}
      state={target?.state}
      onClick={gone && !unread ? undefined : onOpen}
      selected={open}
      unread={unread && !gone}
      wrap={!chat}
      icon={<Icon />}
      name={text}
      // (a chat's notice is cut to one line above the chat's title: the whole words on hover)
      nameTitle={chat && typeof text === 'string' ? text : undefined}
      nameTestId="activity-panel-text"
      meta={
        <>
          {chat && <><bdi data-testid="activity-panel-chat">{chat}</bdi>{' · '}</>}
          <time dateTime={item.createdAt}>{timeOfDay(item.createdAt, locale)}</time>
          {times > 1 && <span data-testid="activity-panel-times">{' · '}{t('activity.times', { count: times })}</span>}
        </>
      }
      end={unread && <UnreadDot label={t('notifications.unreadMark')} n={unreadN} />}
      testId="activity-panel-row"
      link={{ 'data-unread': unread ? '' : undefined, 'data-chip': kind ?? 'other', ...(gone ? { 'data-gone': '' } : {}) }}
    />
  )
}
