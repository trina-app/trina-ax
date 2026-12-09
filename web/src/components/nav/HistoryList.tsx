// Trina history as one list (the phone's ☰ drawer; the computer's Trina panel draws the same with panels/TrinaList.tsx):
// my pins first, then the chats by date, and "더 보기" for the next page. What the list holds and why: docs/DECISIONS.md
// "Pinned chats", "Session markers". The history's filter and my sections are gone from the screen
// (docs/decisions/20261209-simple-member-ui.md, Phase 1b). The header's "⋯" (HistoryHeadActions) is here too.
import clsx from 'clsx'
import { ChevronDown, Loader2, Trash2 } from 'lucide-react'
import { useCallback, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Chat, HistoryViewChoice } from '@mycel/shared/api'
import { dateBucket, type DateBucket } from '../../lib/format'
import { useT, type MessageKey } from '../../i18n'
import { aiName } from '../../lib/tabs'
import { waitingOrRunning, type MarkerView } from '../../lib/sessionMarkers'
import { useChats } from '../../store/chats'
import { loadChatList, loadMoreShown } from '../../lib/chatListLoad'
import { cardChats, reasonText, useSessionMarkers } from '../../store/sessionMarkers'
import { strongestMark } from '../../lib/historyGroups'
import { forkRows, type TreeRow } from '../../lib/forkTree'
import { useFolds } from '../panels/folds'
import { isUnused, SessionMarker } from '../chat/ChatState'
import { useProjects } from '../../store/projects'
import { MoveToProjectDialog } from '../chat/ChatProject'
import { HistoryGroups, useHistoryGroups, useSeesProject } from '../history/HistoryGroups'
import { MenuButton, type MenuItem, type RowMenuOpen } from '../rooms/MenuButton'
import { LoadError } from '../LoadError'
import { ChatItem, type ChatPeek } from './ChatItem'
import { foldRuns, newestRunsOnly } from './TaskRunsRow'
import { useLocation, useNavigate } from 'react-router-dom'

const BUCKET_LABEL: Record<DateBucket, MessageKey> = { today: 'sidebar.today', yesterday: 'sidebar.yesterday', week: 'sidebar.week', month: 'sidebar.month', older: 'sidebar.older' }

/** How the Trina history is filtered, grouped and sorted, like Claude's: only what the chat list itself knows. Status "Active" is
 * every chat in the list (deleted ones are under the 트리나 panel's 삭제한 기록); "Waiting": a spinner or a "?" row
 * (an answer runs or waits its turn, a card waits for the person, an answer failed or paused and was not seen; not a new
 * answer: docs/DECISIONS.md "Session markers"). */
const VIEW = {
  status: { label: 'sidebar.view.status', options: { all: 'sidebar.status.all', waiting: 'sidebar.filter.active', project: 'sidebar.filter.project', noProject: 'sidebar.filter.noProject', confidential: 'sidebar.filter.confidential' } },
  activity: { label: 'sidebar.view.activity', options: { all: 'sidebar.activity.all', today: 'sidebar.today', week: 'sidebar.week', month: 'sidebar.month' } },
  group: { label: 'sidebar.view.group', options: { none: 'sidebar.group.none', date: 'sidebar.group.date', project: 'sidebar.group.project' } },
  sort: { label: 'sidebar.view.sort', options: { updated: 'sidebar.sort.updated', created: 'sidebar.sort.created', title: 'sidebar.sort.title' } },
} as const satisfies Record<string, { label: MessageKey; options: Record<string, MessageKey> }>
type ViewKey = keyof typeof VIEW
export type RecentsView = { [K in ViewKey]: keyof (typeof VIEW)[K]['options'] }
/** Group by: Date on every surface, as Claude Code's session sidebar and the phone's drawer (the owner, 2026-11-22:
 * docs/decisions/20261122-history-view-per-person.md; it was None from 2026-11-14) */
const DEFAULT_VIEW: RecentsView = { status: 'all', activity: 'all', group: 'date', sort: 'updated' }
/** what differs from the default only, so a later default reaches everyone who did not choose otherwise */
const VIEW_KEY = 'mycel.sidebar.historyView.v2'
/** 2026-11-12 to 11-14 the default was Group by: Project, so what this key kept never held a grouping (the default was
 * left out): its other choices are kept, and the grouping is the new default (a "project" here was never chosen) */
const PROJECT_DEFAULT_KEY = 'mycel.sidebar.historyView'
/** before 2026-11-12 (docs/DECISIONS.md "Trina history by project") the whole view was kept, its grouping the old
 * default "by date" for everyone who ever touched the menu: its other choices are kept, a grouping by date is not */
const OLD_VIEW_KEY = 'mycel.sidebar.recentsView'
const DAY = 86_400_000
/** `inProject`: the chat is in a project the person sees (one they no longer see counts as none, as its header and the
 * chat page say: docs/DECISIONS.md "Trina history by project") */
const passes = (v: RecentsView, c: Chat, seen: MarkerView, now: number, inProject: (c: Chat) => boolean) => {
  const s = v.status
  const ok = s === 'waiting' ? waitingOrRunning(c, seen) : s === 'project' ? inProject(c) : s === 'noProject' ? !inProject(c) : s === 'confidential' ? !!c.confidential : true
  const age = now - new Date(c.updatedAt).getTime()
  const fresh = v.activity === 'today' ? dateBucket(c.updatedAt) === 'today' : v.activity === 'week' ? age <= 7 * DAY : v.activity === 'month' ? age <= 30 * DAY : true
  return ok && fresh
}
export const rememberedView = (key = VIEW_KEY, base: RecentsView = DEFAULT_VIEW): RecentsView => {
  try {
    const kept = localStorage.getItem(key)
    const between = kept === null && key === VIEW_KEY ? localStorage.getItem(PROJECT_DEFAULT_KEY) : null
    const v = JSON.parse(kept ?? between ?? (key === VIEW_KEY ? localStorage.getItem(OLD_VIEW_KEY) : null) ?? '{}') as Partial<RecentsView>
    // an older key's grouping is the default it had then, never a choice: the new default takes its place
    if (kept === null && key === VIEW_KEY && (between !== null ? v.group === 'project' : v.group === 'date')) delete v.group
    const out = { ...base }
    for (const k of Object.keys(VIEW) as ViewKey[]) if (v[k] && v[k] in VIEW[k].options) (out as Record<string, string>)[k] = v[k] as string
    return out
  } catch {
    return base
  }
}

/** Status "Confidential" means something only where chats are marked: while Safe operations 1A is on for this server
 * (Me.server.allChatsConfidential, every chat) or where a 1A workflow worked in a chat (server/src/safe-ops/confidential.ts
 * markConfidentialTurn; nobody marks one by hand). Elsewhere it was an option that always showed nothing (TC-1031). */
export const showsConfidential = (o: { safeOps: boolean; chats: readonly Pick<Chat, 'confidential'>[] }) => o.safeOps || o.chats.some((c) => c.confidential)
/** a menu's choices, without "Confidential" where it means nothing (`confidential` false) */
export const viewOptions = (k: ViewKey, confidential: boolean): [string, MessageKey][] =>
  Object.entries(VIEW[k].options as Record<string, MessageKey>).filter(([id]) => confidential || k !== 'status' || id !== 'confidential')
/** the view in use: a kept "Confidential" whose option is not shown is "Active" (kept as it was in this browser: it is
 * back when the option is, and a list still loading does not lose it) */
export const shownView = (v: RecentsView, confidential: boolean): RecentsView => (!confidential && v.status === 'confidential' ? { ...v, status: 'all' } : v)

/** my pinned chats, the most recently pinned first (docs/DECISIONS.md "Pinned chats") */
const pinnedFirst = (list: Chat[]) => list.filter((c) => c.pinnedAt).sort((a, b) => b.pinnedAt!.localeCompare(a.pinnedAt!))

/** a kept choice over `base` (a value this version does not offer is left out) */
export const viewFrom = (c: HistoryViewChoice, base: RecentsView): RecentsView => {
  const out = { ...base }
  for (const k of Object.keys(VIEW) as ViewKey[]) if (c[k] && c[k]! in VIEW[k].options) (out as Record<string, string>)[k] = c[k]!
  return out
}

/** The history's view: what the list draws (my pins, then by date, newest first). The filter that changed it is gone
 * from the screen (Phase 1b); a choice kept on the account (prefs.historyView) or in this browser is left as it is and
 * no longer read. */
export interface RecentsViewState { view: RecentsView; changed: ViewKey[]; base: RecentsView }
export const FLAT_HISTORY: RecentsViewState = { view: DEFAULT_VIEW, changed: [], base: DEFAULT_VIEW }
export const DEFAULT_RECENTS_VIEW = DEFAULT_VIEW

/** The history by date (Today, Yesterday, This week, This month, Older; by creation with Sort by: Date created) or in
 * one list (`by` 'none'), each date a header that folds (kept in the account's folds, `section:trina-date:<bucket>`, as
 * Claude Code's date groups). Folded, a date keeps the chat on screen drawn and shows its strongest session marker. A
 * scheduled task's runs are one row (TaskRunsRow). Used by the panel at rest (panels/TrinaList.tsx) and the filtered
 * list and the drawer (HistoryList). */
export function DateGroups({ chats, row, by, created, projectTag = false }: { chats: Chat[]; row: (c: Chat, tree?: TreeRow) => ReactNode; by: 'date' | 'none'; created: boolean; projectTag?: boolean }) {
  const t = useT()
  // continuations right under the chat they came from, in that chat's date and place (lib/forkTree.ts), as the Claude app
  const { groups, treeOf } = useMemo(() => {
    const bucket = (c: Chat) => (by === 'date' ? dateBucket(created ? c.createdAt : c.updatedAt) : '')
    const treeOf = new Map<string, TreeRow>()
    const g = new Map<string, Chat[]>()
    for (const r of forkRows(chats)) {
      const key = bucket(r.top)
      if (!g.has(key)) g.set(key, [])
      g.get(key)!.push(r.chat)
      treeOf.set(r.chat.id, r)
    }
    return { groups: [...g.entries()], treeOf }
  }, [chats, by, created])
  const treeRow = useCallback((c: Chat) => row(c, treeOf.get(c.id)), [row, treeOf])
  return (
    <>
      {groups.map(([key, items]) => {
        // a date whose chats were all runs of a task whose newest run is in a later date: no empty header
        const rows = foldRuns(items, treeRow, { pool: chats, menuSpace: true, projectTag })
        if (!rows.length) return null
        return key ? <DateGroup key={key} bucket={key as DateBucket} label={t(BUCKET_LABEL[key as DateBucket])} items={items} rows={rows} row={treeRow} /> : <ul key="all">{rows}</ul>
      })}
    </>
  )
}

function DateGroup({ bucket, label, items, rows, row }: { bucket: DateBucket; label: string; items: Chat[]; rows: ReactNode[]; row: (c: Chat) => ReactNode }) {
  const t = useT()
  const { folds, set } = useFolds()
  const key = `section:trina-date:${bucket}`
  const folded = folds[key] === 'folded'
  const bodyId = useId()
  const requests = useChats((s) => s.requests)
  const cards = useMemo(() => cardChats(requests), [requests])
  const here = useSessionMarkers((s) => (s.visible ? s.onScreen : null))
  const mark = folded ? strongestMark(items, (c) => ({ card: cards.has(c.id), here: c.id === here })) : null
  const open = /^\/c\/([^/]+)/.exec(useLocation().pathname)?.[1] ?? null
  const openRow = folded ? items.find((c) => c.id === open) : undefined
  return (
    <div className="mb-2" data-testid="history-date" data-bucket={bucket} data-folded={folded ? '' : undefined}>
      <h3 className="flex items-center pr-2 pl-1 text-meta font-medium text-faint">
        <button type="button" aria-expanded={!folded} aria-controls={bodyId} onClick={() => set(key, folded ? 'open' : 'folded')} className="flex min-h-7 min-w-0 flex-1 items-center gap-1 rounded-md px-2 pt-1 text-left hover:text-ink max-md:min-h-11 pointer-coarse:min-h-11" data-testid="history-date-fold">
          <span className="truncate">{label}</span>
          <ChevronDown size={12} className={clsx('shrink-0 transition-transform motion-reduce:transition-none', folded && '-rotate-90')} aria-hidden />
          {folded && <span className="ml-auto shrink-0 tabular-nums" data-testid="history-date-count">{items.length}</span>}
        </button>
        {mark && <span className="ml-1 flex shrink-0 items-center" data-testid="history-date-marker"><SessionMarker marker={mark.marker} label={reasonText(mark.marker.reason, t)} /></span>}
      </h3>
      <ul id={bodyId}>{folded ? (openRow ? row(openRow) : null) : rows}</ul>
    </div>
  )
}

/**
 * The whole history as the filter and sort on the 트리나 기록 header choose it (`viewState`; the list has no title row of
 * its own). `peek` is the hover quick view of the column it sits in.
 */
/** `caps`: the Trina panel's grouped view (by hand, "Group by: Project"): at most five projects and three rows each,
 * "N more" and "Show all projects" (docs/DECISIONS.md "Trina history by project"); none: every project, every row (the
 * phone's drawer) */
export function HistoryList({ onNavigate, peek, viewState = FLAT_HISTORY, caps }: { onNavigate: () => void; peek: ChatPeek; viewState?: RecentsViewState; caps?: { projects: number; rows: number } }) {
  const t = useT()
  const chats = useChats((s) => s.chats)
  // the move dialog of a row's "…" (ChatItem): kept here, not in the row, so that it stays open when the moved chat's row
  // goes to another group (a date, a project) and is made again, as the share right after the move needs
  // (components/chat/ChatProject.tsx, the switch "프로젝트 멤버와 공유")
  const [moving, setMoving] = useState<Chat | null>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const loaded = useChats((s) => s.chatsLoaded)
  const cursor = useChats((s) => s.chatsCursor)
  const loadChats = useChats((s) => s.loadChats)
  const [more, setMore] = useState(false)
  // a first read that failed: the calm notice in place of the list, which reads again by itself (components/LoadError.tsx);
  // it spun forever before. The error stays until a read works, so the notice stays while it reads again
  const [chatsError, setChatsError] = useState<unknown>(null)
  // the first read is shared with the rail's marks (lib/chatListLoad.ts)
  const readChats = useCallback(() => loadChatList().then(() => setChatsError(null), (e: unknown) => setChatsError(e ?? new Error('failed'))), [])
  useEffect(() => {
    if (!loaded) void readChats()
  }, [loaded, readChats])

  const { view } = viewState
  const requests = useChats((s) => s.requests)
  // session markers as this window sees them: the chats with a card open here, the chat on screen in a visible window
  const cards = useMemo(() => cardChats(requests), [requests])
  const here = useSessionMarkers((s) => (s.visible ? s.onScreen : null))
  // the whole history as the filter and sort choose it: a chat made only to hold attachments (a file attached, nothing
  // sent yet) is not a conversation yet; pinned chats come first, without a header (`pinnedRows`), the rest follow by
  // project, by date or in one list
  // before the first read of the project list, a chat with a project counts as in one (the read then sorts it out)
  const listed = useProjects((s) => s.listed)
  const seesProject = useSeesProject()
  const inProject = useCallback((c: Chat) => !!c.projectId && (!listed || seesProject(c.projectId)), [listed, seesProject])
  const filtered = useMemo(() => {
    const now = Date.now()
    const shown = chats.filter((c) => !isUnused(c) && !c.pinnedAt && passes(view, c, { card: cards.has(c.id), here: c.id === here }, now, inProject))
    const when = (c: Chat) => (view.sort === 'created' ? c.createdAt : c.updatedAt)
    return shown.sort((a, b) => (view.sort === 'title' ? (a.title || '').localeCompare(b.title || '') : when(b).localeCompare(when(a))))
  }, [chats, view, cards, here, inProject])
  const pinnedRows = useMemo(() => {
    const now = Date.now()
    return pinnedFirst(chats.filter((c) => !isUnused(c) && passes(view, c, { card: cards.has(c.id), here: c.id === here }, now, inProject)))
  }, [chats, view, cards, here, inProject])
  // the history by project (docs/DECISIONS.md "Trina history by project"); without a chat in a project there are no
  // headers: the plain list, by date or in one list
  // capped, a task's runs count as one row (its newest run stands for them)
  const openChat = /^\/c\/([^/]+)/.exec(useLocation().pathname)?.[1] ?? null
  const groupRows = useMemo(() => (caps ? newestRunsOnly(filtered) : filtered), [caps, filtered])
  const groupCaps = useMemo(() => (caps ? { ...caps, open: openChat } : {}), [caps?.projects, caps?.rows, openChat]) // eslint-disable-line react-hooks/exhaustive-deps
  const byProject = useHistoryGroups(groupRows, groupCaps)
  const grouped = byProject.grouped && view.group === 'project'
  const row = (c: Chat, tree?: TreeRow) => <ChatItem key={c.id} chat={c} onNavigate={onNavigate} peek={peek} onMove={setMoving} {...(tree ? { tree } : {})} />

  return (
    <>
      <div ref={listRef} data-testid="recents-list">
        {/* the chats, and the projects the person sees for their headers (one read): no flat list first */}
        {(!loaded || !byProject.ready) && !chatsError && <Loader2 size={16} className="mx-auto mt-4 animate-spin text-faint" aria-label={t('common.loading')} />}
        {!loaded && !!chatsError && <LoadError error={chatsError} onRetry={readChats} what="chats" minor className="mx-1 mt-2" />}
        {loaded && !chats.some((c) => !isUnused(c)) && <p className="px-3 py-2 text-sm text-faint">{t('sidebar.noChats')}</p>}
        {loaded && chats.some((c) => !isUnused(c)) && !filtered.length && !pinnedRows.length && (
          <p className="px-3 py-2 text-sm text-faint" data-testid="recents-no-match">
            {t('sidebar.filter.none')}
          </p>
        )}
        {byProject.ready && pinnedRows.length > 0 && (
          <ul className="mb-2" data-testid="ai-chats-pinned">
            {pinnedRows.map((c) => row(c))}
          </ul>
        )}
        {byProject.ready && grouped && <HistoryGroups state={byProject} row={row} pool={filtered} onNavigate={onNavigate} menuSpace />}
        {byProject.ready && !grouped && <DateGroups chats={filtered} row={row} by={view.group === 'none' ? 'none' : 'date'} created={view.sort === 'created'} />}
        {cursor && (
          <button
            type="button"
            className="w-full rounded-lg px-3 py-1.5 text-left text-meta text-muted hover:bg-hover"
            disabled={more}
            onClick={async () => {
              setMore(true)
              await loadMoreShown(loadChats, () => useChats.getState().chats.filter((c) => !isUnused(c) && !c.pinnedAt).length)
              setMore(false)
            }}
          >
            {more ? t('common.loading') : t('sidebar.more')}
          </button>
        )}
      </div>
      {moving && (
        <MoveToProjectDialog
          chat={moving}
          onClose={() => {
            const id = moving.id
            setMoving(null)
            // the moved row is a new row in its project's group (docs/DECISIONS.md "Trina history by project"): the
            // dialog's way back to the old "···" is gone, so the keyboard goes to the row's "···" where it is now
            requestAnimationFrame(() => {
              if (document.activeElement && document.activeElement !== document.body) return
              listRef.current?.querySelector(`a[href="/c/${id}"]`)?.closest('li')?.querySelector<HTMLElement>('[data-testid="chat-row-menu"]')?.focus()
            })
          }}
          onMoved={(c) => {
            useChats.getState().upsertChat(c)
            // the dialog read the project list a moment ago: the row goes to its project's group at once
            const p = c.projectId ? useProjects.getState().byId[c.projectId] : undefined
            if (p) byProject.projects.add(p)
          }}
        />
      )}
    </>
  )
}

/** The 트리나 기록 header's "⋯" on the computer's panel: 삭제한 기록 (the drawer has a row of its own for it). The history's
 * filter and my sections are gone from the screen (docs/decisions/20261209-simple-member-ui.md, Phase 1b): the list is
 * my pins, then every other chat by date. `open`: the header's right-click, long press and menu key (MenuButton
 * useRowMenu) open the "⋯". */
export function HistoryHeadActions({ open }: { open?: RowMenuOpen }) {
  const t = useT()
  const navigate = useNavigate()
  const items: MenuItem[] = [{ label: t('sidebar.trash'), icon: <Trash2 size={14} aria-hidden />, onSelect: () => navigate('/trash'), testId: 'nav-trash' }]
  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <MenuButton
        label={t('trinaList.recentMenu', { name: aiName(t) })}
        tip={t('trinaList.recentMenu', { name: aiName(t) })}
        compact
        muted
        items={items}
        {...open}
        testId="trina-recent-menu"
        // 44 px to tap: a phone, and a touch screen wider than a phone (touch-hit is phones' only)
        buttonClassName="max-md:min-h-11 max-md:min-w-11 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      />
    </div>
  )
}
