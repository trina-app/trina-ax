// Settings › Connectors (/settings/connectors, a section of the Settings dialog for everyone; it was a page of its own
// until 2026-11-12, docs/DECISIONS.md "Connectors in Settings"): what the AI may use
// with the person's own accounts, kept simple like Claude's Settings › Connectors. On top the section's title, one line,
// a search box and, for owners and admins, "Add custom connector" (any MCP server or API by its address); a member reads
// "Not listed? Ask an admin to add it." in its place (lib/connectors.ts customConnectorAction). Then what an
// admin asked the person to connect
// (components/integrations/AnswerDialog.tsx, only while there is something), and two sections:
// - **Your connectors**: one line each (ConnectorsView.tsx ConnectorRow) for every connection the person can use: the
//   built-in ones they connected (Google Drive, Gmail, …), their own MCP connections, and what the team provides
//   (TemplatesView.tsx useFromTeam, with a "Team" label). One status on the right (Connected, Reconnect, Needs
//   attention, or Connect for a team template not connected yet); the row opens the connection's page, which keeps
//   everything else (switches, errors, "Run without asking", tools, disconnect, the privacy note).
// - **Discover**: only what is not connected yet: Trina's built-in cards first, then the listed MCP services
//   (lib/connectors.ts), each with a + that connects at once (a Google card opens Google during the click). One that
//   cannot be connected now comes last: one the team has not set up yet shows an owner or admin "Set up" (Admin) and a
//   member "Not set up yet" (its page has "Ask admin to add it", and the card then says "Asked":
//   components/integrations/AskAdmin.tsx); one turned off for members is left out for them (docs/DECISIONS.md "Plain
//   words for members").
// A card opens its page inside Settings, a page under the section (SettingsDialog.tsx): /settings/connectors/<id> for a
// built-in's (AppDetail.tsx) or a listed service's (ConnectionPage.tsx), /settings/connectors/mcp/<connection id> for one
// of the person's connections or a team connection they may use; its way back is the list. The old addresses lead here
// with their query (/connectors, /connectors/<id>, /connectors/mcp/<id>, /settings/integrations: App.tsx and
// SettingsDialog.tsx), keeping ?add=1, ?template=, ?request= and ?drive=1 (old Drive links: Google Drive's page). The
// state (the lists, Drive's and the Google apps' sign-ins, the add dialog) lives in ConnectorsProvider, one for the
// list and its pages, so a + can open Google during the click and its page shows the same sign-in.
// Phones (below 768 px, QA TC-262): the section's top (the line, the search and Add) scrolls away with the list, the
// phone bar says the name, and the small links take a 44 px tap. In the phone app nothing signs in
// to Google here (connecting is done on a computer): a built-in one's + only opens its page, and its page shows what it
// is now, Disconnect, and one line "Connect … on a computer".
import { Check, Plus, Search } from 'lucide-react'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Navigate, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { isRecommendable, isRecommended, isRequestableService, recommendedFirst, SLACK, type Integration, type IntegrationList, type MyIntegrationTemplate, type SlackAdmin } from '@mycel/shared/api'
import { api, API, errorText } from '../lib/api'
import { connectionHref, connectorAuth, connectorFor, connectorHref, connectorLogo, connectorTeamApp, CONNECTORS, CONNECTORS_HOME, customConnectorAction, isConnected, servesAt, serverAppMissing, SLACK_ADMIN_PATH, SLACK_APP, slackLogo, type Connector } from '../lib/connectors'
import { aboutKey, builtInLogo, builtInName, BUILT_IN_ORDER, isBuiltIn, driveCardState, DRIVE_TOOL_LIST, fits, GOOGLE, GOOGLE_PRIVACY, GOOGLE_TERMS, googleAppCardState, isGoogleApp, lineKey, unavailableKeys, type BuiltInId } from '../lib/googleApps'
import { connectionRowStatus, emptyForm, onTeamServer, splitByScope, toInput } from '../lib/integrations'
import { useLocale, useT } from '../i18n'
import { putCached, readIntegrations, SHARED, useCachedRead } from '../store/listCache'
import { integrationsChanged, notificationsChanged, reloadAsked } from '../store/live'
import { isAdmin, isOwner, useMe } from '../store/session'
import { useFreeRoam } from '../store/demo'
import { Button, EmptyState, ErrorNote, Skeleton, Switch, inputCls } from '../components/ui'
import { useRecommendedTools } from '../lib/teamTools'
import { ConnectorRow, DiscoverCard, twinLines, type DiscoverItem } from '../components/integrations/ConnectorsView'
import { DriveTeamShares, useDriveParts } from '../components/integrations/DriveConnector'
import { AppDetail } from '../components/integrations/AppDetail'
import { GoogleAppDetail, Note, useGoogleApps } from '../components/integrations/GoogleAppConnector'
import { useDriveConnection } from '../components/settings/DriveConnection'
import { TeamCliTools } from '../components/settings/TeamCliTools'
import { SlackAccount } from '../components/settings/SlackAccount'
import { SettingsHold, useSettingsTeamPage } from '../components/settings/SettingsBar'
import { MyRequests } from '../components/integrations/AnswerDialog'
import { IntegrationDialog } from '../components/integrations/IntegrationDialog'
import { reserveSignInWindow, useIntegrationActions } from '../components/integrations/IntegrationRow'
import { ConnectionPage, ListedServicePage } from '../components/integrations/ConnectionPage'
import { createLocalApp, localAppsBridge } from '../components/integrations/LocalApp'
import { LocalProgramsHere } from '../components/integrations/LocalProgramsHere'
import { useProgramsReady } from '../components/integrations/PasteProgram'
import { desktop } from '../lib/desktop'
import { connectionIconUrl } from '../lib/connectionLogo'
import { localAppById, localAppCliHelp, localAppDownload, localAppLogo, localAppOf, localAppSpec, localAppsFor, type LocalAppEntry } from '../lib/localApps'
import { AskAdminAction, ListedAsk, useServiceAsks } from '../components/integrations/AskAdmin'
import { readMyTemplates, TEMPLATES_KEY, useFromTeam } from '../components/integrations/TemplatesView'
import { mobileApp } from '../lib/mobile'
import { setupReturnState, setupReturnStep } from '../lib/welcome'
import { showSlackCard } from '../lib/slackState'

/** The Discover cards shown before "More services" (docs/decisions/20261209-simple-member-ui.md, Phase 1b): Google's
 * (Drive, Gmail, Calendar, Docs, Sheets) and what the team recommends each person connect; every other service is behind
 * the button. A search shows every match. */
export const firstDiscover = <C extends { id: string }>(cards: readonly C[], recommended: Parameters<typeof isRecommended>[0]): C[] =>
  cards.filter((c) => isBuiltIn(c.id) || isRecommended(recommended, c.id))

function useConnectorsState() {
  const admin = isAdmin(useMe())
  const t = useT(), locale = useLocale()
  // the connections as this window last read them (store/listCache.ts, shared with Search): a visit after the first
  // shows the page at once and reads it again behind it
  const cached = useCachedRead<IntegrationList>(SHARED.integrations, readIntegrations)
  const list = {
    data: cached.data ?? null,
    error: cached.failed ? errorText(cached.failed, locale, t('error.network')) : null,
    reload: cached.reload,
    setData: (f: (d: IntegrationList | null) => IntegrationList | null) => putCached<IntegrationList>(SHARED.integrations, (d) => f(d ?? null) ?? undefined),
  }
  const drive = useDriveConnection()
  const google = useGoogleApps()
  // a member's asks to add an app the team has not set up (none for an owner or admin)
  const asks = useServiceAsks(admin)
  // the admin's requests load again with the list: a sign-in that finished may have connected one
  const [requests, setRequests] = useState(0)
  const reloadList = list.reload, reloadGoogle = google.load, reloadAsks = asks.reload
  const reload = useCallback(() => { void reloadList(); void reloadGoogle(); void reloadAsks(); setRequests((n) => n + 1) }, [reloadList, reloadGoogle, reloadAsks])
  useEffect(() => reloadAsked.on(reload), [reload])
  // a connection of mine went without me (its template changed or went): the lists again, so no stale row stays
  useEffect(() => integrationsChanged.on(reload), [reload])
  // an app I asked for may be ready now (its notice comes with notifications.changed): only while I have an ask open,
  // the asks again, and when fewer are open the apps too, so its page offers Connect without a reload
  const onNotice = useRef(() => {})
  onNotice.current = () => {
    const before = asks.open
    if (before) void reloadAsks().then((n) => { if (n !== null && n < before) { void reloadGoogle(); drive.load() } })
  }
  useEffect(() => notificationsChanged.on(() => onNotice.current()), [])
  const actions = useIntegrationActions({
    add: (i) => list.setData((d) => (d ? { ...d, items: [...d.items, i] } : d)),
    replace: (i) => list.setData((d) => (d ? { ...d, items: d.items.map((x) => (x.id === i.id ? i : x)) } : d)),
    reload,
  })
  const [dialog, setDialog] = useState<{ existing?: Integration; connector?: Connector; local?: 'choice' | 'only'; programs?: 'choice' | 'only' } | null>(null)
  // Aside or ego lite connecting from its card or its page (the desktop app asks in its own window meanwhile), and why
  // the last try did not work, for that app's page
  const navigate = useNavigate()
  const [localBusy, setLocalBusy] = useState<string | null>(null)
  const [localError, setLocalError] = useState<{ id: string; text: string } | null>(null)
  const connectLocal = async (a: LocalAppEntry) => {
    if (localBusy) return
    setLocalBusy(a.id)
    setLocalError(null)
    try {
      const i = await createLocalApp(a.name, localAppSpec(a))
      actions.saved(i, null, true)
      navigate(connectionHref(i.id))
    } catch (e) {
      setLocalError({ id: a.id, text: errorText(e, locale, t('error.network')) })
    } finally { setLocalBusy(null) }
  }
  const local = { busy: localBusy, error: localError, connect: (a: LocalAppEntry) => void connectLocal(a) }
  // a listed service (GitHub, Notion …): Connect is one click, as for a built-in app (QA TC-6928). Its name and address
  // are the catalog's and it signs in at the service, so there is nothing to ask first: the connection is made and the
  // sign-in window (reserved during the click) goes to the service. The phone app makes connections on a computer
  // (the dialog says so); a failure stays on the page, by the button
  const [listedBusy, setListedBusy] = useState<string | null>(null)
  const [listedError, setListedError] = useState<{ id: string; text: string } | null>(null)
  const connectListed = async (c: Connector) => {
    if (listedBusy) return
    if (mobileApp() || connectorAuth(c) !== 'oauth') return setDialog({ connector: c })
    const win = reserveSignInWindow()
    setListedBusy(c.id)
    setListedError(null)
    try {
      const i = await api.call(API.createIntegration, { body: toInput({ ...emptyForm('mcp'), name: c.name, url: c.url }) })
      actions.saved(i, { window: win }, true)
      navigate(connectionHref(i.id))
    } catch (e) {
      win?.close()
      setListedError({ id: c.id, text: errorText(e, locale, t('error.network')) })
      // from the list's +: to the service's page, where the error is said
      if (window.location.pathname !== connectorHref(c.id)) navigate(connectorHref(c.id))
    } finally { setListedBusy(null) }
  }
  // a failure is said on that service's page until the page is left
  const where = useLocation().pathname
  useEffect(() => setListedError((e) => (e && where !== connectorHref(e.id) ? null : e)), [where])
  const listed = { busy: listedBusy, error: listedError, connect: (c: Connector) => void connectListed(c) }
  return { list, drive, google, asks, requests, reload, actions, dialog, setDialog, admin, local, listed }
}
type ConnectorsState = ReturnType<typeof useConnectorsState>
const Ctx = createContext<ConnectorsState | null>(null)
const useConnectors = () => useContext(Ctx)!

/** Settings › Connectors and the pages under it (SettingsDialog.tsx, pages/Settings.tsx): one element for the list and
 * every page, so their state stays while the person goes from one to the other (/settings/connectors, …/<id>,
 * …/mcp/<id>). */
export function ConnectorsSettings() {
  const { id, integrationId } = useParams()
  // a free-roam demo: the list only, read-only (a connection's page changes or removes it; server/src/demo/guard.ts
  // refuses connecting, changing and removing)
  const freeRoam = useFreeRoam()
  if (freeRoam && (id || integrationId)) return <Navigate to={CONNECTORS_HOME} replace />
  return (
    <ConnectorsProvider>
      {integrationId ? <CustomConnectorPage /> : id ? <ConnectorPage /> : <ConnectorsHome />}
    </ConnectorsProvider>
  )
}

/** The section and the pages under it: one state for all of them. */
function ConnectorsProvider({ children }: { children: ReactNode }) {
  const s = useConnectorsState()
  const navigate = useNavigate()
  const { dialog, setDialog, actions, list } = s
  // a Google sign-in under way (Drive's or an app's): Settings stays open against a stray click beside it or Esc, so its
  // confirm step is not lost (components/settings/SettingsBar.tsx SettingsHold)
  const hold = useContext(SettingsHold)
  const signingIn = s.drive.d.inProgress || Object.values(s.google.flows).some((f) => f.inProgress)
  useEffect(() => { hold(signingIn) }, [hold, signingIn])
  useEffect(() => () => hold(false), [hold])
  return (
    <Ctx.Provider value={s}>
      {children}
      {dialog && (
        <IntegrationDialog
          scope={dialog.existing?.scope ?? 'personal'}
          existing={dialog.existing}
          connector={dialog.connector}
          local={dialog.local}
          programs={dialog.programs}
          onClose={() => setDialog(null)}
          onSaved={(i, next) => {
            setDialog(null)
            const created = !dialog.existing && !list.data?.items.some((x) => x.id === i.id)
            actions.saved(i, next, created)
            // a new connection: its page, where its row is (the button that opened the dialog may be gone)
            if (!dialog.existing) navigate(connectionHref(i.id))
          }}
        />
      )}
    </Ctx.Provider>
  )
}

/** `setUp`: off because the team has not set it up yet, which an owner or admin does in Admin (a member asks an admin
 * from its page); `asked`: a member who asked an admin to add it */
type Card = DiscoverItem

/** The welcome step this list was opened from (ToolsStep's "Connect another tool"), as history state to pass on, else
 * undefined. */
function useSetupReturnState() {
  const step = setupReturnStep(useLocation().state)
  return step ? setupReturnState(step) : undefined
}

/** The team's Slack as Admin › Connected apps reads it (GET /api/admin/slack), for an owner or admin; null: not read
 * (a member, a failed read, an older server). */
function useSlackAdmin(admin: boolean) {
  const [slack, setSlack] = useState<SlackAdmin | null>(null)
  useEffect(() => {
    if (!admin) return
    let live = true
    api.call(SLACK.slackAdmin).then((s) => { if (live) setSlack(s) }, () => {})
    return () => { live = false }
  }, [admin])
  return slack
}

/** Settings › Connectors: the list */
function ConnectorsHome() {
  const t = useT(), locale = useLocale()
  const navigate = useNavigate()
  const { list, drive, google, asks, requests, actions, setDialog, admin, local, listed: listedConnect } = useConnectors()
  const hosted = useMe()?.server.deployment === 'hosted'
  // a free-roam demo (store/demo.ts): what the demo has connected, read-only; nothing to connect, ask for or set up
  const freeRoam = useFreeRoam()
  // opened from the welcome steps' "Connect another tool": "Set up" (to Admin) carries their way back
  const fromStep = useSetupReturnState()
  const owner = isOwner(useMe())
  const slack = useSlackAdmin(admin)
  const [query, setQuery] = useState('')
  const [all, setAll] = useState(false)
  const [params, setParams] = useSearchParams()
  // the phone app: Google's sign-in is not started from here (connecting is done on a computer, QA TC-262)
  const inApp = !!mobileApp()
  const personalAllowed = list.data?.personalAllowed
  const programsReady = useProgramsReady(!!list.data?.localAllowed && !freeRoam)
  // ?add=1 (Search's "Connect an app") opens the add dialog once the list says members may add their own, for owners
  // and admins (a member's Search comes here without it); ?drive=1 (old Drive links, a notice) opens Google Drive's page
  useEffect(() => {
    if (params.get('add') !== '1' || personalAllowed === undefined) return
    if (customConnectorAction(personalAllowed, admin) === 'add') setDialog({})
    setParams((p) => { p.delete('add'); return p }, { replace: true })
  }, [params, personalAllowed, admin, setParams, setDialog])

  const mine = list.data ? splitByScope(list.data.items).mine : []
  const team = list.data ? splitByScope(list.data.items).team : null
  // two of one's own connections with one name: a line under each says which is which
  const twinLine = twinLines(mine, t, locale)
  const fromTeam = useFromTeam({
    team, latest: list.data?.items, version: requests, query,
    onOpen: (i) => navigate(connectionHref(i.id)),
    onConnected: (i, signIn) => actions.saved(i, signIn, !list.data?.items.some((x) => x.id === i.id)),
  })
  if (params.get('drive') === '1') return <Navigate to={connectorHref('google-drive')} replace />
  const q = query.trim()

  // the built-in cards: Google Drive (its own connection), then the Google apps this server knows (none on an older one)
  const dState = driveCardState(drive.connection)
  const builtIns: Card[] = BUILT_IN_ORDER.flatMap((id): Card[] => {
    const name = builtInName(id)
    const open = () => navigate(connectorHref(id))
    // a member who asked an admin to add it: "Asked" in place of "Not set up yet"
    const asked = !admin && asks.stateOf(id) !== 'none'
    if (id === 'google-drive') {
      const setUp = !!drive.connection && !drive.connection.configured
      // a hosted team: nothing to set up in Admin (the hosting service turns it on; DriveConnector.tsx says so)
      return [{ id, name, line: t(lineKey(id)), logo: builtInLogo(id), state: dState, setUp, asked: setUp && asked, noSetUp: setUp && hosted, onOpen: open,
        onAdd: () => { open(); if (dState === 'available' && !inApp) drive.start() } }]
    }
    const v = google.apps?.find((x) => x.id === id)
    if (!v) return []
    // one that needs a new sign-in stays in Your connectors even when it cannot be connected now: its page disconnects it
    const setUp = v.reason === 'not_set_up'
    return [{ id, name, line: t(lineKey(id)), logo: builtInLogo(id), state: v.status === 'needs_reconnect' ? 'reconnect' : googleAppCardState(v), setUp, asked: setUp && asked, noSetUp: setUp && hosted, onOpen: open,
      onAdd: () => { open(); if (!inApp) void google.flows[id].start() } }]
  })
  // the listed services: added from their page or with + (one click: the connection and its sign-in, QA TC-6928); only while members may add their own
  // (every connection the person can use counts as connected: their own, the team's, the ones made from a template;
  // and a template the team set up for them, connected or not, is in Your connectors, never in Discover as well: QA
  // TC-179)
  const urls = [...(list.data?.items ?? []).map((i) => i.url), ...fromTeam.urls]
  // GitHub signs in through the server's GitHub App: without one (an older server says nothing: as before) it cannot be
  // connected yet, so its card says so like a Google card the team has not set up (docs/INTEGRATIONS.md "GitHub")
  // Microsoft 365 the same with the server's Microsoft app (docs/decisions/20261125-m365-connector.md); Asana, HubSpot,
  // Box sign in only through the team's own app: not set up until an admin did (a template or a team connection to it
  // is in Your connectors then, never here)
  const notSetUp = (c: Connector) => serverAppMissing(c, list.data) || !!connectorTeamApp(c)
  const listed: Card[] = personalAllowed ? CONNECTORS.map((c) => ({
    id: c.id, name: c.name, line: t(`integrations.catalog.${c.id}`), logo: connectorLogo(c),
    state: isConnected(c, urls) ? 'added' as const : notSetUp(c) ? 'off' as const : 'available' as const,
    ...(notSetUp(c) ? { setUp: true, asked: !admin && asks.stateOf(c.id) !== 'none', ...(connectorTeamApp(c) ? { setUpTo: `/admin/connectors/${c.id}` } : {}) } : {}),
    onOpen: () => navigate(connectorHref(c.id)), onAdd: () => listedConnect.connect(c),
  })) : []
  // the team turned own connections off: a member who searches still finds a listed service, with "Ask admin to add it"
  // in place of + (its page has the button), never "Nothing matches" (QA TC-2932); not in Discover without a search
  const askable: Card[] = personalAllowed === false && !admin && q ? CONNECTORS.filter((c) => isRequestableService(c.id) && !isConnected(c, urls)).map((c) => ({
    id: c.id, name: c.name, line: t(`integrations.catalog.${c.id}`), logo: connectorLogo(c), state: 'off' as const,
    offLine: t(asks.stateOf(c.id) !== 'none' ? 'serviceRequest.asked' : 'serviceRequest.ask'),
    onOpen: () => navigate(connectorHref(c.id)), onAdd: () => navigate(connectorHref(c.id)),
  })) : []
  // a Google app that is not available yet (Google's review) or not on this kind of server stays, with its short line on
  // the right, instead of disappearing (QA TC-2958)
  const offLineOf = (c: Card): string | null => {
    const v = c.state === 'off' ? google.apps?.find((x) => x.id === c.id) : undefined
    const k = v && (v.reason === 'service_limited' || v.reason === 'unsupported') ? unavailableKeys(v.reason, admin)?.short : null
    return k ? t(k) : null
  }
  // Discover: only what is not connected yet (connected ones are in Your connectors). The Google ones first, always in
  // their order (Drive, Gmail, Calendar, Docs, Sheets: QA TC-138), also one that cannot be connected yet because the
  // team has not set it up ("off"): an owner or admin sees "Set up", which goes to Admin, where it is set up; a member
  // sees "Not set up yet" ("Asked" once they asked), and its page has "Ask admin to add it".
  // Aside and ego lite (lib/localApps.ts): their own cards while the team allows apps on the computer and people's own
  // connections; + connects at once in the desktop app (the app asks once in its own window); elsewhere (the web, the
  // phone) the card says it works in the desktop app, in the same grey words as its connection's row
  const desk = !!localAppsBridge()
  const localCards: Card[] = list.data?.localAllowed && personalAllowed ? localAppsFor(desktop()?.platform).filter((a) => !mine.some((i) => localAppOf(i)?.id === a.id)).map((a) => ({
    id: a.id, name: a.name, line: t(a.line), logo: localAppLogo(a), state: desk ? 'available' as const : 'off' as const,
    ...(desk ? {} : { offLine: t('localApps.status.desktopOnly') }),
    onOpen: () => navigate(connectorHref(a.id)), onAdd: () => { navigate(connectorHref(a.id)); local.connect(a) },
  })) : []
  // Slack (a team tool only, set up in Admin › Connected apps › Slack): for an owner or admin whose team has not added it,
  // a card after the Google ones that opens that page, as Admin's own card does (an admin only where Add to Slack is
  // offered: the team's own app is the owner's to set up). The welcome steps' "다른 도구 보기" leads here, so Slack is
  // one click away from them (it left their rows on 2026-11-22)
  const openSlack = () => navigate(SLACK_ADMIN_PATH, { state: fromStep })
  const slackCard: Card[] = showSlackCard(slack, { admin, owner })
    ? [{ id: SLACK_APP.id, name: SLACK_APP.name, line: t('slack.admin.desc'), logo: slackLogo, state: 'available', onOpen: openSlack, onAdd: openSlack }] : []
  // "각자 연결하도록 권하기" (was "팀 추천") (shared/src/api/team-tools.ts): the tools the team recommends come first, with the words on their line;
  // nothing is hidden or gated (docs/decisions/20261120-team-vs-personal-onboarding.md)
  const recommended = list.data?.recommendedTools
  const tag = (c: Card): Card => (isRecommended(recommended, c.id) ? { ...c, line: `${t('connectors.recommendedTag')} · ${c.line}` } : c)
  const cards = freeRoam ? [] : recommendedFirst([...builtIns.map((c) => { const offLine = offLineOf(c); return offLine ? { ...c, offLine } : c }), ...slackCard, ...localCards, ...listed, ...askable].map(tag), recommended)
    .filter((c) => c.state === 'available' || (c.state === 'off' && (c.setUp || !!c.offLine)))
    .filter((c) => fits(q, c.name, c.line))
  const first = firstDiscover(cards, recommended)
  const shownCards = q || all ? cards : first

  // Your connectors: the built-in ones connected (or needing a new sign-in), the person's own connections, and what the
  // team provides (useFromTeam), one line each, by name
  const yours: { name: string; row: ReactNode }[] = [
    ...builtIns.filter((c) => c.state === 'added' || c.state === 'reconnect').filter((c) => fits(q, c.name)).map((c) => ({ name: c.name, row: (
      <ConnectorRow key={c.id} id={c.id} logo={c.logo} name={c.name} status={c.state === 'reconnect' ? 'reconnect' : 'connected'} onOpen={c.onOpen} />
    ) })),
    ...mine.filter((i) => fits(q, i.name, i.url)).map((i) => {
      // added but never signed in: not connected yet, so its line says what its page says ("로그인 필요", QA TC-205),
      // never "Connected" or "Reconnect"
      const c = connectorFor(i.url)
      // Aside or ego lite: its own logo (any other program on the computer: its first letter)
      const app = onTeamServer(i) ? undefined : localAppOf(i)
      return { name: i.name, row: (
        <ConnectorRow key={i.id} id={i.id} catalogId={c?.id} logo={c ? connectorLogo(c) : app ? localAppLogo(app) : connectionIconUrl(i)} name={i.name}
          line={twinLine(i)} status={connectionRowStatus(i)} onOpen={() => navigate(connectionHref(i.id))} />
      ) }
    }),
    ...fromTeam.rows,
  ].sort((a, b) => a.name.localeCompare(b.name))

  const loading = !list.data && !list.error
  const nothing = !!q && fromTeam.ready && !cards.length && !yours.length
  // nothing connected and nothing this person can add (the team has set nothing up for members): say so once
  // (a free-roam demo with nothing connected: its own line above says it all)
  const empty = !q && !loading && fromTeam.ready && !cards.length && !yours.length && !freeRoam
  // next to the search: an owner or admin's Add custom connector; a member's "Not listed? Ask an admin to add it." (an
  // owner who asked why a member's screen had no Add, 2026-11-18: the line was under Discover's last card, out of sight);
  // not with the empty list's own words for members, which say the same
  const custom = freeRoam ? null : customConnectorAction(personalAllowed, admin)
  // in the desktop app Add custom connector also adds a program on this computer; a member, who adds no server by its
  // address, gets it for that alone (the dialog says to ask an admin for an address)
  const localHere = desk && !!list.data?.localAllowed && !!personalAllowed
  // and where this team server runs programs, a program on the team server too, from a pasted command or config (a
  // member, on the web or the phone, gets only that; docs/decisions/20261206-paste-connect.md)
  const serverHere = !!list.data?.localAllowed && !!personalAllowed && programsReady
  const addCustom = custom === 'add' ? () => setDialog({ ...(localHere ? { local: 'choice' as const } : {}), ...(serverHere ? { programs: 'choice' as const } : {}) })
    : custom === 'ask' && (localHere || serverHere) ? () => setDialog({ ...(localHere ? { local: 'only' as const } : {}), ...(serverHere ? { programs: localHere ? 'choice' as const : 'only' as const } : {}) }) : null
  const headActions = (
    <>
      <div className="relative w-[calc(100vw-2rem)] min-w-0 sm:w-60">
        <Search size={15} className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-faint" aria-hidden />
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t('integrations.search')} aria-label={t('integrations.search')} className={`${inputCls} pl-9`} data-testid="connector-search" />
      </div>
      {addCustom && (
        <Button onClick={addCustom} data-testid="integration-add">
          <Plus size={15} aria-hidden /> {t('connectorsPage.addCustom')}
        </Button>
      )}
      {/* members: the address form (kind, sign-in method, headers, scopes) is an admin's job */}
      {custom === 'ask' && !addCustom && !empty && (
        <p className="text-sm text-muted" data-testid="connector-not-listed">
          {t('integrations.discover.customHint')} <span data-testid="connector-ask-admin">{t('integrations.discover.askAdmin')}</span>
        </p>
      )}
    </>
  )
  return (
    <div data-testid="integrations">
      {/* the section's top, like Settings' other sections: its name (a phone's bar says it, so there for screen readers
          only), one line, the search and Add; it scrolls with the list (QA TC-262) */}
      <div data-testid="connectors-header">
        <h2 className="text-title font-semibold max-md:sr-only">{t('integrations.title')}</h2>
        <p className="mt-1 text-sm text-muted max-md:mt-0">{t('connectorsPage.desc')}</p>
        <div className="mt-3 flex flex-wrap items-center gap-2">{headActions}</div>
      </div>
      <div className="mt-6 space-y-8 pb-6">
        {/* what an admin asked this person to connect: answered, its own page, with its row */}
        {freeRoam && <p className="text-sm text-muted" data-testid="connectors-demo">{t('demo.free.connectors')}</p>}
        {!freeRoam && <MyRequests version={requests} onConnected={(i, signIn) => { actions.saved(i, signIn, !list.data?.items.some((x) => x.id === i.id)); navigate(connectionHref(i.id)) }} />}
        {list.error && <ErrorNote onRetry={() => void list.reload()}>{list.error}</ErrorNote>}
        {/* a service a member looked for and did not find: where to go next is the line next to the search */}
        {/* the team turned own connections off: said once, whether or not this person has any (QA TC-2932) */}
        {personalAllowed === false && !freeRoam && (
          <p role="note" className="rounded-xl bg-warn-soft px-3 py-2 text-sm text-warn" data-testid="integrations-personal-off">{t('integrations.personalOff')}</p>
        )}
        {loading ? <Skeleton lines={4} /> : nothing ? (
          <EmptyState title={t('integrations.noMatch', { q })} />
        ) : empty ? (
          <EmptyState title={t('connectors.none')}>
            {!admin && <p data-testid="connector-ask-admin">{t('connectors.noneMember')}</p>}
          </EmptyState>
        ) : (
          <>
            {yours.length > 0 && (
              <section aria-labelledby="connectors-yours">
                <h3 id="connectors-yours" className="mb-1 text-title-sm font-semibold">{t('connectors.yours')}</h3>
                <ul data-testid="connected-apps">{yours.map((x) => x.row)}</ul>
              </section>
            )}
            {/* the desktop app: the programs this computer confirmed, each with Remove (LocalProgramsHere.tsx) */}
            {!q && !freeRoam && desk && <LocalProgramsHere items={list.data?.items ?? []} />}
            {!q && !freeRoam && <SlackAccount />}
            {/* the team's CLI tools this person may ask the AI to use: read-only (settings/TeamCliTools.tsx) */}
            {!q && !freeRoam && <TeamCliTools />}
            {cards.length > 0 && !freeRoam && (
              <section aria-labelledby="connectors-discover" data-testid="connector-discover">
                <div className="mb-1 flex items-center gap-2">
                  <h3 id="connectors-discover" className="text-title-sm font-semibold" data-testid="connector-discover-title">{q ? t('connectors.results') : t('connectors.discover')}</h3>
                  {!q && cards.length > first.length && (
                    // a text link; on a phone 44 px tall (and at least as wide), still without a box
                    <button type="button" className="touch-hit ml-auto text-sm text-muted hover:text-ink max-md:inline-flex max-md:min-h-11 max-md:min-w-11 max-md:items-center max-md:justify-end" aria-expanded={all} onClick={() => setAll((v) => !v)} data-testid="connector-show-all">
                      {all ? t('connectors.showLess') : t('connectors.moreServices', { count: cards.length - first.length })}
                    </button>
                  )}
                </div>
                <ul className="grid gap-x-6 sm:grid-cols-2" data-testid="connector-list">
                  {shownCards.map((c) => <DiscoverCard key={c.id} c={c} admin={admin} linkState={fromStep} />)}
                </ul>
              </section>
            )}
          </>
        )}
      </div>
      {fromTeam.dialog}
    </div>
  )
}

/** /settings/connectors/:id: a built-in card's page, or a listed service's. */
function ConnectorPage() {
  const { id = '' } = useParams()
  const { admin } = useConnectors()
  const page = <ConnectorPageBody id={id} />
  // an owner or admin: "각자 연결하도록 권하기" (was "팀 추천"), under the page of a tool each person can connect (never Slack's,
  // which is only the team's) (docs/decisions/20261121-onboarding-google-team-or-own.md)
  return admin && isRecommendable(id) ? <>{page}<RecommendRow id={id} /></> : page
}

/** "각자 연결하도록 권하기" (was "팀 추천"): an owner or admin asks everyone to connect this tool (TeamSettings.recommendedTools), as in the welcome
 * steps' 팀이 쓸 도구: it comes first in everyone's list. Each person still connects their own account. */
function RecommendRow({ id }: { id: string }) {
  const t = useT()
  const m = useRecommendedTools()
  const { list } = useConnectors()
  if (m.tools === undefined) return null
  const error = m.error?.id === id ? m.error.text : null
  return (
    <section className="w-full max-w-3xl border-t border-line pt-5 pb-10" data-testid="team-recommend">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0 space-y-0.5">
          <label htmlFor="team-recommend-switch" className="text-sm font-medium text-ink">{t('connectors.recommend')}</label>
          <p className={`text-sm ${error ? 'text-warn' : 'text-muted'}`} role={error ? 'alert' : undefined} data-testid="team-recommend-line">{error ?? t('connectors.recommendHint')}</p>
        </div>
        <Switch id="team-recommend-switch" external checked={m.on(id)} disabled={m.saving !== null} label={t('connectors.recommend')}
          onChange={(v) => { void m.set(id, v).then(() => void list.reload()) }} testId="team-recommend-switch" />
      </div>
    </section>
  )
}

function ConnectorPageBody({ id }: { id: string }) {
  const { google, asks, admin } = useConnectors()
  if (id === 'google-drive') return <DrivePage />
  if (isGoogleApp(id)) {
    if (!google.apps) return <PageSkeleton />
    const v = google.apps.find((x) => x.id === id)
    if (!v) return <Navigate to={CONNECTORS_HOME} replace />
    // a member, the team has not set it up, never connected: ask an admin to add it (once the server says what was asked)
    const ask = !admin && asks.ready && v.reason === 'not_set_up' && v.status === 'disconnected'
      ? { state: asks.stateOf(v.id), busy: asks.busy === v.id, onAsk: () => void asks.ask(v.id, builtInName(v.id), () => void google.load()), onWithdraw: () => void asks.withdraw(v.id), error: asks.error?.service === v.id ? asks.error.text : null }
      : undefined
    return <GoogleAppDetail v={v} g={google} ask={ask} />
  }
  const app = localAppById(id)
  if (app) return <LocalListedPage a={app} />
  const c = CONNECTORS.find((x) => x.id === id)
  return c ? <ListedPage c={c} /> : <Navigate to={CONNECTORS_HOME} replace />
}

function PageSkeleton() {
  return <Skeleton lines={6} />
}

/** Google Drive's page: Trina's own connector, the same layout as the Google apps'. */
function DrivePage() {
  const t = useT()
  const { drive, asks, admin } = useConnectors()
  const p = useDriveParts(drive)
  const id: BuiltInId = 'google-drive'
  const name = builtInName(id)
  const ready = p.linked && !p.reconnect
  // a member, the team has not set Google Drive up: "Ask admin to add it" in place of the Connect button that cannot
  // work and of "Your admin needs to turn this on"; once asked, when they will hear
  const ask = !admin && asks.ready && p.unavailable && !p.linked && !p.shares.length ? asks.stateOf(id) : null
  const askError = ask && asks.error?.service === id ? asks.error.text : null
  const line = ask === 'none' ? null : ask ? t('serviceRequest.waiting', { name }) : p.line !== t('drive.cardDesc') ? p.line : null
  // the phone app (QA TC-262): no Google sign-in here, connecting is done on a computer. What it is now (Connected and
  // the account, Reconnect required, why it is off), Disconnect once there is a connection, and one line to connect (or
  // connect again) on a computer when that can be done there. A member's "Ask admin to add it" and an owner or admin's
  // "Set it up" stay: they work on a phone.
  const inApp = !!mobileApp() && !!drive.connection && !ask && !(p.unavailable && admin)
  const onComputer = inApp && !p.unavailable && (!p.linked || p.reconnect)
    ? t(p.linked ? 'integrations.reconnectOnComputer' : 'integrations.onComputer', { name }) : null
  const appActions = p.linked ? (
    <>
      {ready && <span className="flex items-center gap-1 text-sm text-ok" data-testid="drive-connected"><Check size={14} aria-hidden />{t('drive.status.connected')}</span>}
      <Button busy={drive.d.busy} onClick={() => void drive.disconnect()} data-testid="drive-disconnect">{t('drive.disconnect')}</Button>
    </>
  ) : null
  return (
    <AppDetail embedded inSettings testId="drive-detail" state={p.state} logo={builtInLogo(id)} name={name} byLine={t('gapps.byLineDrive', { line: t(lineKey(id)) })}
      actions={ask ? <AskAdminAction state={ask} busy={asks.busy === id} onAsk={() => void asks.ask(id, name, drive.load)} onWithdraw={() => void asks.withdraw(id)} />
        : inApp ? appActions
        : p.action}
      status={(line || onComputer || askError || p.busy || p.unverified || p.shares.length > 0 || drive.d.error || drive.revokeWarning) ? <>
        {line && <Note tone={p.reconnect ? 'warn' : undefined} testId={ask ? 'service-asked-note' : 'drive-detail-line'}>{line}</Note>}
        {onComputer && <Note testId="drive-on-computer">{onComputer}</Note>}
        {askError && <Note tone="warn" testId="service-ask-error">{askError}</Note>}
        <div className="empty:hidden">{p.steps}</div>
        <DriveTeamShares shares={p.shares} />
      </> : undefined}
      about={t(aboutKey(id))} canChange={false}
      developer={t('gapps.dev.trina')} category={t('gapps.drive.category')} signIn={GOOGLE} links={{ by: GOOGLE, privacy: GOOGLE_PRIVACY, terms: GOOGLE_TERMS }}
      tools={DRIVE_TOOL_LIST.map((x) => ({ name: x.name, title: t(`gapps.drive.tool.${x.name}`), changes: x.changes }))} />
  )
}

/** A listed service's page (its connection, once there is one, with everything its row offers). */
function ListedPage({ c }: { c: Connector }) {
  const t = useT()
  const { list, asks, admin, listed } = useConnectors()
  const mine = list.data ? splitByScope(list.data.items).mine : []
  const have = mine.filter((i) => servesAt(c, i.url))
  // a member whose team has no working connection to it they may use (at any of its official addresses): ask an admin
  // to add it for the team (QA TC-133); one who may connect their own keeps Connect, with the ask under it. Their own
  // open request always shows ("Request sent", "Cancel request"), whatever team connections exist meanwhile (one not
  // connected yet does not end it: QA final)
  const teamWorks = !!list.data && splitByScope(list.data.items).team.some((i) => servesAt(c, i.url) && i.status === 'connected')
  const asked = isRequestableService(c.id) && asks.stateOf(c.id) !== 'none'
  // GitHub without the server's GitHub App: no Connect (it would fail at sign-in); a member asks an admin, an owner or
  // admin reads where it is set up (docs/INTEGRATIONS.md "GitHub"). A team template with the company's own GitHub App
  // is the team's setup: the page sends the person to it (its row under Your connectors connects it)
  // Asana, HubSpot, Box (connectorTeamApp) are the same, always: only an admin's setup with the team's own app connects them
  const teamApp = !!connectorTeamApp(c)
  const noServerApp = serverAppMissing(c, list.data) || teamApp
  const templates = useCachedRead<MyIntegrationTemplate[]>(noServerApp ? TEMPLATES_KEY : null, readMyTemplates).data
  const viaTemplate = noServerApp && !!templates?.some((x) => servesAt(c, x.url))
  // a team connection to it (any state) is the team's setup too: no "set it up" note for an admin then
  const teamHas = !!list.data && splitByScope(list.data.items).team.some((i) => servesAt(c, i.url))
  const notSetUp = noServerApp && !viaTemplate && !teamHas
  const own = !!list.data?.personalAllowed && !noServerApp
  const askFor = !admin && asks.ready && !!list.data && !have.length && isRequestableService(c.id) && (asked || !teamWorks) && !viaTemplate ? c.id : null
  // connected: the connection's page (with two connections to it, the first; the other is its own row in the list)
  if (have.length) return <McpShell><MinePage i={have[0]} about={t('connectors.mcp.about', { name: c.name })} /></McpShell>
  return (
    <McpShell>
      <ListedServicePage inSettings c={c} state={askFor ? 'ask' : 'available'}
        actions={own ? <Button variant="primary" busy={listed.busy === c.id} onClick={() => listed.connect(c)} data-testid="connector-connect">{t('aiApps.connect')}</Button>
          : askFor ? <AskAdminAction state={asks.stateOf(askFor)} busy={asks.busy === askFor} onAsk={() => void asks.ask(askFor, c.name)} onWithdraw={() => void asks.withdraw(askFor)} /> : null}
        status={listed.error?.id === c.id ? <Note tone="warn" testId="connector-connect-error">{listed.error.text}</Note>
          : askFor ? <ListedAsk asks={asks} service={askFor} name={c.name} inline={own} />
          : viaTemplate ? (teamApp ? <Note testId="connector-team-app-template">{t('connectors.teamApp.viaTemplate', { name: c.name })}</Note>
            : <Note testId={`connector-${c.id === 'github' ? 'github' : 'microsoft'}-template`}>{t(c.id === 'github' ? 'connectors.github.viaTemplate' : 'connectors.microsoft.viaTemplate')}</Note>)
          : notSetUp && admin ? (teamApp ? <Note testId="connector-team-app-not-set-up">{t('connectors.teamApp.notSetUpAdmin', { name: c.name })}</Note>
            : <Note testId={`connector-${c.id === 'github' ? 'github' : 'microsoft'}-not-set-up`}>{t(c.id === 'github' ? 'connectors.github.notSetUpAdmin' : 'connectors.microsoft.notSetUpAdmin')}</Note>) : undefined}
        about={t('connectors.mcp.about', { name: c.name })} />
    </McpShell>
  )
}

/** Aside's or ego lite's page (/settings/connectors/<id>): once connected, its connection's page; before, what it is,
 * the install hint, and Connect in the desktop app (elsewhere, in grey, that it works in the desktop app). */
function LocalListedPage({ a }: { a: LocalAppEntry }) {
  const t = useT()
  const { list, local } = useConnectors()
  if (!list.data) return <PageSkeleton />
  const have = splitByScope(list.data.items).mine.find((i) => localAppOf(i)?.id === a.id)
  const help = <LocalAppHelp a={a} />
  if (have) return <LocalMinePage i={have} a={a} />
  const desk = !!localAppsBridge()
  const allowed = !!list.data.localAllowed && !!list.data.personalAllowed
  const error = local.error?.id === a.id ? local.error.text : null
  return (
    <McpShell privacy={false}>
      <AppDetail embedded inSettings testId="connector-detail" state={desk && allowed ? 'available' : 'elsewhere'} logo={localAppLogo(a)} name={a.name}
        byLine={t('connectors.byLine', { name: a.name, line: t(a.line) })}
        actions={desk && allowed ? (
          <Button variant="primary" busy={local.busy === a.id} onClick={() => local.connect(a)} data-testid="connector-connect">{t('aiApps.connect')}</Button>
        ) : (
          <span className="text-xs text-muted" data-testid="connection-status" data-state="elsewhere">{t(allowed ? 'localApps.status.desktopOnly' : 'appConnectors.off')}</span>
        )}
        status={<>
          <LocalAppInstall a={a} />
          {error && <Note tone="warn" testId="local-app-error">{error}</Note>}
          {help}
        </>}
        about={t('localApps.about')} canChange asks="ask" developer={a.name}
        tools={[]} toolsNote={<span data-testid="connector-tools-note">{t('connectors.toolsAfter')}</span>} />
    </McpShell>
  )
}

/** What to do when a listed app on the computer connects and still reaches nothing (Aside: LocalAppEntry.help). */
function LocalAppHelp({ a }: { a: LocalAppEntry }) {
  const t = useT()
  return a.help ? <Note testId="local-app-help">{t(a.help)}</Note> : null
}

/** What to install first, with the app's download page (macOS and Windows). `missing`: its check found no program on
 * this computer, so it is said as the thing to fix. */
function LocalAppInstall({ a, missing }: { a: LocalAppEntry; missing?: boolean }) {
  const t = useT()
  const href = localAppDownload(a)
  return (
    <Note testId="local-app-install" tone={missing ? 'warn' : undefined} reason={missing ? 'local_missing' : undefined}>
      {t(a.install)}
      {href && <>{' '}<a href={href} target="_blank" rel="noopener noreferrer" className="text-accent-text hover:underline" data-testid="local-app-download">{href.replace(/^https:\/\//, '')}</a></>}
    </Note>
  )
}

/** The app is on this computer but its command-line tool is not (reason local_cli_missing): the short steps and the
 * app's own guide (LocalAppPreset.cliHelpUrl). */
export function LocalAppCliMissing({ a }: { a: LocalAppEntry }) {
  const t = useT()
  const href = localAppCliHelp(a)
  if (!a.cliMissing) return null
  return (
    <Note testId="local-app-cli-missing" tone="warn" reason="local_cli_missing">
      {t(a.cliMissing)}
      {href && <>{' '}<a href={href} target="_blank" rel="noopener noreferrer" className="text-accent-text hover:underline" data-testid="local-app-cli-help">{t('localApps.cliHelp', { name: a.name })}</a></>}
    </Note>
  )
}

/** A connected Aside or ego lite: its connection's page, with its own About and help (and, when its check found no
 * program on this computer, where to get it). */
function LocalMinePage({ i, a }: { i: Integration; a: LocalAppEntry }) {
  const t = useT()
  return <McpShell privacy={false}><MinePage i={i} about={t('localApps.about')}>{i.lastErrorReason === 'local_missing' && <LocalAppInstall a={a} missing />}{i.lastErrorReason === 'local_cli_missing' && <LocalAppCliMissing a={a} />}<LocalAppHelp a={a} /></MinePage></McpShell>
}

/** /settings/connectors/mcp/:integrationId: one of the person's own connections (added by address, from the list or
 * from a team template), or a team connection they may use (read-only: its state, its tools, "Ask every time"). */
function CustomConnectorPage() {
  const t = useT()
  const { integrationId = '' } = useParams()
  const { list } = useConnectors()
  if (!list.data) return <PageSkeleton />
  const i = list.data.items.find((x) => x.id === integrationId)
  if (!i) return <Navigate to={CONNECTORS_HOME} replace />
  const server = onTeamServer(i)
  const app = server ? undefined : localAppOf(i)
  if (app) return <LocalMinePage i={i} a={app} />
  return (
    // an app on the computer keeps no key or sign-in on the server (its settings stay on that computer): no privacy note;
    // a program on the team server keeps its values there, sealed, as a key is
    <McpShell privacy={i.kind !== 'local' || server} team={i.scope === 'team'}>
      {/* a program on the team server: program words, not an account's (QA 2026-12-07) */}
      <MinePage i={i} about={t(server ? (i.scope === 'team' ? 'programs.aboutTeam' : 'programs.about') : i.scope === 'team' ? 'connectors.mcp.aboutTeam' : 'connectors.mcp.about', { name: i.name })} />
    </McpShell>
  )
}

/** One connection's page in Settings: the person's own with what its row always offered (check, tools, sign in, edit,
 * delete, in ⋯), a team connection read-only, as the team provides it. Deleted: the page it was on shows what is left
 * (the listed service's page, or the list). */
function MinePage({ i, about, children }: { i: Integration; about: string; children?: ReactNode }) {
  const { actions, setDialog } = useConnectors()
  // the team's connection: the line over the page says the team set it up
  useSettingsTeamPage(i.scope === 'team')
  return <ConnectionPage inSettings i={i} actions={actions} readOnly={i.scope === 'team'} onEdit={() => setDialog({ existing: i })} about={about}>{children}</ConnectionPage>
}

/** A connection's page (inside Settings' column, which scrolls it); the privacy note (moved off the list) at its end: a
 * team connection's keys are the team's, not "yours", so its note says nobody sees them again. */
function McpShell({ children, privacy = true, team = false }: { children: ReactNode; privacy?: boolean; team?: boolean }) {
  const t = useT()
  return (
    <div className="pb-6">
      {children}
      {privacy && <p className="max-w-3xl text-xs text-faint" data-testid="connector-privacy">{t(team ? 'integrations.privacyTeam' : 'integrations.privacy')}</p>}
    </div>
  )
}
