// What Admin › Connectors and Settings › Connectors (pages/Connectors.tsx) share, like Claude's Connectors: the
// title row of Admin's page (the title, the search and Add with its ⌄ menu), which stays at the top while the page
// scrolls; one line of the connected ones (ConnectorRow); and Discover's grid of tiles (DiscoverGrid). A listed service's or a
// connection's page is ConnectionPage.tsx.
import { Check, Loader2, Plus, Search, Settings } from 'lucide-react'
import clsx from 'clsx'
import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import type { Integration } from '@mycel/shared/api'
import { connectorLogo, type Connector } from '../../lib/connectors'
import { isConnectionIcon } from '../../lib/connectionLogo'
import { desktop } from '../../lib/desktop'
import { formatDate } from '../../lib/format'
import { useLocale, useT } from '../../i18n'
import { ConnectionRow, connectionLogo } from './ConnectionRow'
import { RoomAppEntry } from './RoomAppEntry'
import { CatalogPicker, type CatalogItem } from '../catalog/CatalogPicker'
import { useFreeRoam } from '../../store/demo'
import { Button, IconButton, StickyHeader, inputCls, useMediaQuery } from '../ui'
import { SplitAction, type AddMenuItem } from '../PageActions'
import { Tooltip } from '../Tooltip'

// the split button (Add ⌄, a connector's Connect ⌄) is every page's now (components/PageActions.tsx)
export { SplitAction, type AddMenuItem } from '../PageActions'

/** `onAdd`: this person may add a connection by its address (owners and admins; without it no Add button, and a
 * member adds from Discover). `moreAdd`: other ways to add (Admin: ask a member to connect), in a small menu next to
 * Add connection. */
export function ConnectorsHeader({ title, query, onQuery, onAdd, moreAdd, noSearch }: {
  title: string
  query: string
  onQuery: (q: string) => void
  onAdd?: () => void
  moreAdd?: AddMenuItem[]
  /** a page where searching the list does nothing (Admin's CLI tools pages): no search box, and on a phone, whose bar
   * names the page, no header row at all */
  noSearch?: boolean
}) {
  const t = useT()
  return (
    <StickyHeader className={`-mt-3 mb-2 flex flex-wrap items-center gap-x-4 gap-y-3 py-3 ${noSearch ? 'max-md:hidden' : ''}`} testId="connectors-header">
      {/* a phone: the bar above says the name (Admin's and Settings' phone bar), so only the search row stays here */}
      <h2 className="text-title font-semibold tracking-tight max-md:sr-only">{title}</h2>
      <div className="flex w-full items-center gap-2 sm:ml-auto sm:w-auto">
        {!noSearch && <div className="relative min-w-0 flex-1 sm:w-52 sm:flex-none">
          <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
          <input type="search" value={query} onChange={(e) => onQuery(e.target.value)} placeholder={t('catalog.search')} aria-label={t('catalog.search')} className={`${inputCls} pl-9`} data-testid="connector-search" />
        </div>}
        {onAdd && (moreAdd?.length ? (
          <SplitAction label={t('integrations.add')} icon={<Plus size={15} aria-hidden />} onPrimary={onAdd} items={moreAdd} testId="integration-add" menuLabel={t('integrations.addMore')} />
        ) : (
          <Button variant="primary" className="shrink-0" onClick={onAdd} data-testid="integration-add">
            <Plus size={15} aria-hidden /> {t('integrations.add')}
          </Button>
        ))}
      </div>
    </StickyHeader>
  )
}

/** The ids of the headings of a page's two sections (the connections, Discover), for goToSection and aria-labelledby.
 * Each page makes its own: a dialog (Settings) opens over the page it came from, which stays mounted under it (App.tsx), so
 * two such pages can be mounted at once. */
export function useSectionIds() {
  return { connected: useId(), discover: useId() }
}

/** A section heading of the page, which takes the keyboard when something leads there (tabIndex -1, no ring: it is not
 * a control). */
export const sectionTitleCls = 'text-title-sm font-semibold focus:outline-none'

/** Show a section of the page and give its heading the keyboard: back from a connector's page (Discover), and after
 * adding from Discover (the connections, where the new one is). From the next paint on, for a few frames, for a section
 * that only shows once the page has drawn its new state. The scrolling area keeps the title row's height free at its
 * top (useStickyHeader), so the heading lands under it. */
export function goToSection(id: string, frames = 10) {
  requestAnimationFrame(() => {
    const h = document.getElementById(id)
    if (!h) { if (frames > 1) goToSection(id, frames - 1); return }
    h.scrollIntoView({ block: 'start' })
    h.focus({ preventScroll: true })
  })
}

/** A connection fits the search box: its name or address. */
export const matchesQuery = (i: Integration, query: string) => {
  const q = query.trim().toLowerCase()
  return !q || `${i.name} ${i.url}`.toLowerCase().includes(q)
}

/** How many Discover rows show before "Show all": the five built-in ones and five well-known services. */
export const DISCOVER_FIRST = 10

/** One card of Discover (Connectors' and Admin › Connectors'): what it is, its state, what opens it and what its +
 * does. `off`: it cannot be connected now (the team has not set it up); `setUp`/`asked` say why on its right. */
export interface DiscoverItem { id: string; name: string; line: string; logo: string; state: 'added' | 'reconnect' | 'available' | 'off'; setUp?: boolean; asked?: boolean;
  /** where an owner's or admin's "Set up" goes (default: Admin › Connected apps) */
  setUpTo?: string;
  /** off, and nothing an owner or admin can set up either (a hosted team's Google Drive and Google apps: the hosting
   * service turns them on): "Not ready yet" for everyone, never "Set up"; its page says why */
  noSetUp?: boolean
  /** off, with this short line on its right for everyone (why it cannot be connected now, or "Ask admin to add it") */
  offLine?: string; onOpen: () => void; onAdd: () => void }

/** Discover (Connectors' and Admin › Connectors'): the shared catalog grid (components/catalog/CatalogPicker.tsx,
 * docs/decisions/20261212-catalog-picker-grid.md). A tile: logo, name and one line (what it is), or up to two (why it
 * cannot be connected now: "아직 설정 안 됨", "요청 보냄"), and one icon-size control at its right: the + that connects
 * at once, or an owner's or admin's "Set up" (a gear to Admin). A phone's two columns show no control: the tile opens the page, whose
 * main button is Connect (or Set up), and where "Add to a conversation" is. The tile opens its page, which has the rest (what it does, "Add to a conversation"
 * for a service with a conversation app). The page's own search filters the cards. `linkState`: the history state "Set
 * up" carries to Admin (opened from the welcome steps: their way back, onboarding/SetupReturn.tsx). */
export function DiscoverGrid({ cards, admin, linkState }: { cards: readonly DiscoverItem[]; admin: boolean; linkState?: unknown }) {
  const t = useT()
  const items: CatalogItem[] = cards.map((c) => {
    const off = c.state === 'off'
    const offLine = !off ? null : c.offLine ?? (!admin || c.noSetUp ? t(c.asked ? 'serviceRequest.asked' : c.noSetUp ? 'drive.notReadyShort' : 'gapps.off.notSetUp') : null)
    return {
      id: c.id,
      name: c.name,
      icon: <LogoTile src={c.logo} className="size-7 rounded-lg p-1" />,
      line: offLine ?? c.line,
      lineTestId: offLine ? 'connector-off' : undefined,
      // why it cannot be connected: read whole (two lines), not only on hover
      lineWrap: !!offLine,
      testId: 'connector-open',
      cardTestId: 'connector-card',
      cardData: { 'data-id': c.id, 'data-state': c.state },
      action: off ? (offLine ? undefined : (
        // icon-size, as the + (QA 0.50.0 walk: the word "설정하기" took the tile's line); its words are its label and tooltip
        <Tooltip label={t('connectors.setUp')}>
          <Link to={c.setUpTo ?? '/admin/connectors'} state={linkState} aria-label={t('connectors.setUp')} className="touch-hit inline-flex size-8 items-center justify-center rounded-full border border-line text-muted hover:bg-hover hover:text-ink" data-testid="connector-set-up"><Settings size={16} aria-hidden /></Link>
        </Tooltip>
      )) : (
        <IconButton label={t('integrations.discover.add', { name: c.name })} className="rounded-full border border-line" onClick={c.onAdd} data-testid="connector-add">
          <Plus size={16} aria-hidden />
        </IconButton>
      ),
    }
  })
  return <CatalogPicker testId="connector-list" searchable={false} items={items} searchLabel={t('connectors.discover')} onPick={(id) => cards.find((c) => c.id === id)?.onOpen()} />
}

/** A service's logo. On white in both themes, like the logo pages of most of them: they are drawn for a light background. */
export function ConnectorLogo({ c, className }: { c: Connector; className?: string }) {
  return <LogoTile src={connectorLogo(c)} className={className} />
}

/** A connection without a listed logo: its first letter. */
export function InitialTile({ name, className }: { name: string; className?: string }) {
  return <span className={`flex shrink-0 items-center justify-center rounded-xl border border-line bg-subtle text-base font-semibold text-muted ${className ?? 'size-10'}`} aria-hidden>{name.trim().charAt(0).toUpperCase() || '?'}</span>
}

/** Two connections in one list with the same name (two "Higgsfield"): each gets one short line under its name, so they
 * are told apart and the right one is opened or deleted. The account the service named, else how it connects (with a sign-in or a key)
 * and the day it was added. undefined for a name said once. A plain function: a list may be drawn inside a render callback. */
export function twinLines(list: readonly Pick<Integration, 'name'>[], t: ReturnType<typeof useT>, locale: ReturnType<typeof useLocale>) {
  const key = (n: string) => n.trim().toLocaleLowerCase()
  const seen = new Map<string, number>()
  for (const i of list) seen.set(key(i.name), (seen.get(key(i.name)) ?? 0) + 1)
  return (i: Pick<Integration, 'name' | 'kind' | 'auth' | 'account' | 'createdAt'>): string | undefined => {
    if ((seen.get(key(i.name)) ?? 0) < 2) return undefined
    if (i.account) return i.account
    const added = t('connectors.addedOn', { date: formatDate(i.createdAt, locale) })
    // a program, or a service with no sign-in: only the day (never "None · Added …")
    if (i.kind === 'local' || i.auth === 'none') return added
    return `${t(i.auth === 'oauth' ? 'integrations.auth.oauth' : 'integrations.auth.key')} · ${added}`
  }
}

/** What one row of "Your connectors" says on its right: one status or one button, nothing else. `off`: set up and
 * turned off (Admin › Connected apps › Slack); `connecting`: on and not connected yet (Slack, lib/slackState.ts). */
export type RowStatus = 'connected' | 'on' | 'off' | 'connecting' | 'signin' | 'reconnect' | 'attention' | 'elsewhere' | 'unconfirmed' | 'connect'

/** One row of Connectors' "Your connectors", like Claude's list: logo, name (a small "Team" label for what the team
 * provides) and one status on the right. The row opens the connector's page, where everything else is (switches,
 * errors, "Run without asking", disconnect). `onConnect`: the Connect button (a team template not connected yet). */
export function ConnectorRow({ id, catalogId, logo, name, team, line, note, status, onOpen, onConnect, testId = 'connected-app' }: {
  id: string
  /** one short line under the name: what tells it apart from another row of the same name (twinLines) */
  line?: string
  /** the listed service it is (lib/connectors.ts connectorFor): one with a conversation app gets "Get updates in a
   * conversation" under the row (RoomAppEntry) */
  catalogId?: string | null
  logo?: string
  name: string
  team?: boolean
  /** after the name: what needs attention (Admin: nobody may use it) */
  note?: ReactNode
  status: RowStatus
  onOpen: () => void
  onConnect?: () => void
  testId?: string
}) {
  const t = useT()
  // a phone: the note goes under the name; at the row's right it would take the room the name needs (QA TC-1549)
  const phone = useMediaQuery('(max-width: 767.98px)')
  // a free-roam demo (store/demo.ts): a row to read, not a page to open (its page changes or removes the connection,
  // which server/src/demo/guard.ts refuses); only what is connected: a sign-in, a reconnect or a team template to
  // connect would each be a new connection
  const freeRoam = useFreeRoam()
  if (freeRoam && status !== 'connected' && status !== 'on') return null
  return (
    <ConnectionRow testId={testId} data={{ 'data-id': id, 'data-state': status }} className="border-b border-line last:border-b-0" onOpen={freeRoam ? undefined : onOpen} openTestId="connector-row-open"
      logo={logo ? <LogoTile src={logo} className={connectionLogo} /> : <InitialTile name={name} className={connectionLogo} />} name={name} line={line}
      badge={team && <span className="shrink-0 rounded-full border border-line px-1.5 text-micro text-muted" data-testid="connector-row-team">{t('connectors.team')}</span>}
      children={freeRoam ? undefined : <RoomAppEntry catalogId={catalogId} />}
      more={phone && note ? <span className="mt-1 flex">{note}</span> : undefined}
      end={<>
        {!phone && note}
        {status === 'connected' || status === 'on' ? (
          <span className="flex items-center gap-1 text-xs text-muted" data-testid="connector-row-status">
            <Check size={14} className="text-ok" aria-hidden /> {t(status === 'on' ? 'appConnectors.on' : 'drive.status.connected')}
          </span>
        ) : status === 'unconfirmed' ? (
          // saved, its check got no clear answer: quiet, not a warning (docs/decisions/20261129-connector-honest-status.md)
          <span className="text-xs text-muted" data-testid="connector-row-status">{t('integrations.status.unconfirmed')}</span>
        ) : status === 'off' ? (
          <span className="text-xs text-muted" data-testid="connector-row-status">{t('appConnectors.off')}</span>
        ) : status === 'elsewhere' ? (
          // an app on a computer, read away from it: where it works, in the neutral style (not a fault)
          <span className="text-xs text-muted" data-testid="connector-row-status">{t(desktop()?.localApps ? 'localApps.status.otherComputer' : 'localApps.status.desktopOnly')}</span>
        ) : status === 'connecting' ? (
          // a spinner: it is under way (QA TC-2132); its page says how long it can take
          <span className="flex items-center gap-1 text-xs text-warn" role="status" data-testid="connector-row-status">
            <Loader2 size={12} className="animate-spin" aria-hidden /> {t('slack.state.connecting')}
          </span>
        ) : status === 'signin' ? (
          <button type="button" className="touch-hit rounded-lg px-2 py-1 text-xs font-medium text-warn hover:bg-hover max-md:min-h-11" onClick={onOpen} aria-label={`${t('integrations.status.needs_auth')}: ${name}`} data-testid="connector-row-status">{t('integrations.status.needs_auth')}</button>
        ) : status === 'reconnect' ? (
          <button type="button" className="touch-hit rounded-lg px-2 py-1 text-xs font-medium text-warn hover:bg-hover max-md:min-h-11" onClick={onOpen} aria-label={`${t('drive.reconnect')}: ${name}`} data-testid="connector-row-status">{t('drive.reconnect')}</button>
        ) : status === 'attention' ? (
          <button type="button" className="touch-hit rounded-lg px-2 py-1 text-xs font-medium text-warn hover:bg-hover max-md:min-h-11" onClick={onOpen} aria-label={`${t('connectors.state.attention')}: ${name}`} data-testid="connector-row-status">{t('connectors.state.attention')}</button>
        ) : (
          <Button size="sm" variant="primary" className="shrink-0" onClick={onConnect ?? onOpen} aria-label={`${t('aiApps.connect')}: ${name}`} data-testid="template-connect">{t('aiApps.connect')}</Button>
        )}
      </>} />
  )
}

/** A logo on a white tile. A connection's own service icon (lib/connectionLogo.ts: a square tile of its own, found on
 * the service's website or uploaded) fills the tile edge to edge; one that does not load leaves the tile empty, never a
 * broken image. */
export function LogoTile({ src, className }: { src: string; className?: string }) {
  const [failed, setFailed] = useState(false)
  const own = isConnectionIcon(src)
  return (
    <span className={clsx('flex shrink-0 items-center justify-center rounded-lg border border-line bg-white', own ? 'overflow-hidden' : 'p-1.5', className)} data-own-icon={own || undefined}>
      {!failed && <img src={src} alt="" className={clsx('size-full', own ? 'object-cover' : 'object-contain')} onError={() => setFailed(true)} data-testid="connector-logo" />}
    </span>
  )
}
