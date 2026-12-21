// Admin screens (admin and owner). Admins never see other people's chats or memories (tab 1); the system screen
// (diagnostics, update, backup / restore, export, connection) is the owner's; admins see the storage use there, and in
// office mode the automatic update card (docs/OFFICE.md "자동 업데이트").
//
// From 768 px (tablets and computers): the menu in its own 240 px column beside the page (the app's rail is beside it
// already, so the menu is a list with the names at every computer width and two rails never stand side by side:
// docs/AGENTS/plan/20261112-1839-nav-rail.md §2.1), staying where it is while the page scrolls. Groups: People · Connections (AI providers: the AI engines and the accounts they use, Engines.tsx; MCP, App
// connectors, AI apps, plugins) · Activity · Team (team settings, with the team's AI settings, and the server). Home
// (/admin) comes first: what needs attention, then one line per area (Home.tsx). Every page here is for the whole team:
// the menu's title is the team's ("<team> admin", with its logo) and one line above every page says so ("Applies to
// everyone in <team>", common.tsx AdminScope), so page titles keep the same nouns as Settings'. Old addresses: /admin/engines and /admin/credentials (AI engines, AI connections) open
// AI providers; their "Team provider settings" tab (?tab=team, focus=limits) opens Team settings at #ai or #ai-limits.
// Slack is one of the connected apps, not a menu item (owner, 2026-11-12): /admin/slack (its menu item until then, and
// where "Add to Slack" came back with ?slack=…) opens Slack's page in Connected apps with the same query, for the
// owner and admins alike (admins manage Slack too since 2026-11-13).
//
// Below 768 px (phones): /admin is a list (PhoneRoot.tsx) and each page opens over it with a push, under its own bar
// (‹ and the page's name; the phone top bar steps aside for /admin). The list is always under a page, also one opened
// from a link, and Back returns to it at the same place (lib/backStack.ts; docs/DECISIONS.md "Admin and Settings on
// phones: a list you tap into"). Team settings is one more list there: its groups, each a page at
// /admin/settings/<group> under "‹ Team settings" (teamSettingsGroups.ts); System too, at /admin/system/<group> under
// "‹ System" (systemGroups.ts). Computers keep each one page.
//
// The admin step-up (server/src/auth/mfa.ts): an owner's or admin's sign-in confirms it's them before any page here
// answers. Until then (Me.session.stepUp not verified), and while the recovery codes it made are on screen, Admin shows
// the step-up screen (components/stepup/StepUp.tsx) in place of every page, with "Back to the app"; nothing else in the
// app waits for it.
import { Activity, Bot, BotMessageSquare, Cable, Cpu, FolderLock, Gauge, House, KeyRound, Palette, Puzzle, ScrollText, Settings2, Users, UsersRound } from 'lucide-react'
import { lazy, Suspense, useEffect, useRef, useState } from 'react'
import { Link, Navigate, NavLink, useLocation, useParams } from 'react-router-dom'
import clsx from 'clsx'
import { teamIconUrl } from '@mycel/shared'
import { useT, type MessageKey } from '../../i18n'
import { useGoBack } from '../../lib/back'
import { BELOW, entryBelow, useBackLabel, useKeptScroll, useListUnderPage } from '../../lib/backStack'
import { isAdmin, isOwner, useMeStrict } from '../../store/session'
import { Spinner, useMediaQuery } from '../../components/ui'
import { PhonePageBar } from '../../components/phone/PhonePageBar'
import { settingsPageName } from '../settingsTabs'
import { AdminScope } from './common'
import { teamSettingsGroup, teamSettingsRedirect } from './teamSettingsGroups'
import { systemGroup, systemRedirect } from './systemGroups'
import { APP_CONNECTORS, CONNECTORS, SLACK_ADMIN_PATH, SLACK_APP } from '../../lib/connectors'
import { folderName } from '../../lib/access-view'
import { ADMIN_DETAILS, adminChain, adminDesktopOf, adminParent, isAdminDetail } from './adminScreens'
import { AdminBarProvider, type AdminBar } from './phoneBar'
import { AdminBarSlot } from './barActions'
import { SetupReturn, useSetupReturnShown } from '../../components/onboarding/SetupReturn'
import { StepUp } from '../../components/stepup/StepUp'
import { useShownRecoveryCodes } from '../../components/RecoveryCodes'
import { needsRecoveryCodes, stepUpPending } from '../../lib/stepUp'

const Home = lazy(() => import('./Home'))
const PhoneRoot = lazy(() => import('./PhoneRoot'))
const Members = lazy(() => import('./Members'))
const Groups = lazy(() => import('./Groups'))
const Folders = lazy(() => import('./Folders'))
const Engines = lazy(() => import('./Engines'))
const Integrations = lazy(() => import('./Integrations'))
const AiApps = lazy(() => import('./AiApps'))
const CompanyAgent = lazy(() => import('./CompanyAgent'))
const Plugins = lazy(() => import('./Plugins'))
const TeamSettingsPage = lazy(() => import('./TeamSettings'))
const Brand = lazy(() => import('./Brand'))
const Usage = lazy(() => import('./Usage'))
const Audit = lazy(() => import('./Audit'))
const System = lazy(() => import('./System'))
const SignInMethods = lazy(() => import('./SignInMethods'))

/** the pages that are a form: one narrow column (centred) on a computer */
const NARROW = new Set(['settings', 'system', 'sign-in'])

type Section = { id: string; label: MessageKey; icon: typeof Users; ownerOnly?: boolean }

/** The menu, in groups; Home's id is '' (/admin). */
const MENU: { label: MessageKey | null; items: Section[] }[] = [
  { label: null, items: [{ id: '', label: 'admin.home', icon: House }] },
  {
    label: 'admin.group.people',
    items: [
      { id: 'members', label: 'admin.members', icon: Users },
      { id: 'groups', label: 'admin.groups', icon: UsersRound },
      { id: 'folders', label: 'admin.folders', icon: FolderLock },
      { id: 'sign-in', label: 'admin.signIn', icon: KeyRound },
    ],
  },
  {
    label: 'admin.group.connections',
    items: [
      { id: 'providers', label: 'admin.providers', icon: Cpu },
      { id: 'connectors', label: 'admin.integrations', icon: Cable },
      { id: 'ai-apps', label: 'aiApps.title', icon: Bot },
      // AI apps asking the team's own AI over MCP (CompanyAgent.tsx; off by default)
      { id: 'company-agent', label: 'admin.companyAgent', icon: BotMessageSquare },
      { id: 'plugins', label: 'admin.plugins', icon: Puzzle },
    ],
  },
  {
    label: 'admin.group.activity',
    items: [
      { id: 'usage', label: 'admin.usage', icon: Gauge },
      { id: 'audit', label: 'admin.audit', icon: ScrollText },
    ],
  },
  {
    label: 'admin.group.team',
    items: [
      { id: 'settings', label: 'admin.settings', icon: Settings2 },
      // the brand kit every slide, document and dashboard is drawn with (Brand.tsx)
      { id: 'brand', label: 'admin.brand', icon: Palette },
      // owner: everything; admins: the storage use (and, in office mode, the automatic update card)
      { id: 'system', label: 'admin.system', icon: Activity },
    ],
  },
]

/** The name of an address for the phone's ‹ label: Admin's list and pages (a group of Team settings or System by its
 * own name), and Settings' (lib/backStack.ts). Every page pushed under Admin (an item's page, a group) has the page
 * above it named here (test/unit/admin-back-names.test.ts); the bar shows it whole (phone/PhonePageBar.tsx). */
export function pageName(to: string, t: (key: MessageKey) => string, devEnv: boolean | undefined, who: Parameters<typeof systemGroup>[1]): string | null {
  const path = to.split(/[?#]/)[0]!
  if (path === '/admin') return t('admin.title')
  // a folder of Folder permissions (under its rule editor): its name; By person (under a person): that view
  if (path === '/admin/folders') {
    const q = new URLSearchParams(to.split('?')[1]?.split('#')[0] ?? '')
    const folder = q.get('edit') ?? q.get('folder')
    if (folder !== null) return folder === '' ? t('accessView.rootFolder') : folderName(t, folder)
    if (q.get('view') === 'people') return t('folders.tabPerson')
  }
  if (path.startsWith('/admin/')) {
    const [id, sub] = path.slice('/admin/'.length).split('/')
    const group = id === 'settings' ? teamSettingsGroup(sub, devEnv) : id === 'system' ? systemGroup(sub, who) : undefined
    if (group) return t(group.label)
    const s = MENU.flatMap((g) => g.items).find((x) => x.id === id)
    return s ? t(s.label) : null
  }
  return settingsPageName(path, t)
}

/** where Folder permissions is opened as a detour from (lib/backStack.ts useListUnderPage `inside`) */
const DETOURS = ['/files', '/projects']

/** The old addresses that open another page (see the top of this file), else null. An item's page that is a phone's
 * only (adminScreens.ts ADMIN_DETAILS) is the item in its page on a computer, and the other way round. */
export function redirectOf(section: string, sub: string | undefined, search: string, phone: boolean): string | null {
  const q = new URLSearchParams(search)
  // Slack's menu item until 2026-11-12: its page in Connected apps, with the query "Add to Slack" came back with
  // (?slack=installed)
  if (section === 'slack') return `${SLACK_ADMIN_PATH}${search}`
  if (sub && !phone) {
    const desktop = adminDesktopOf(section, sub)
    if (desktop) return desktop
  }
  // a connector's and a plugin's page have their own address (/admin/connectors/<id>, /admin/plugins/<id>); the
  // queries that opened them in place lead there (a notice's ?drive=1, ?app=gmail; a link's ?focus=<plugin>)
  if (section === 'connectors' && !sub) {
    const app = q.get('app')
    if (app && /^[a-z0-9-]+$/.test(app)) return `/admin/connectors/${app}`
    if (q.get('drive') === '1') return '/admin/connectors/google-drive'
  }
  // a connector this app does not list (a typo, an old link): the list
  // (a team connection's page is /admin/connectors/mcp/<id>; Slack's is its own)
  if (section === 'connectors' && sub && sub !== 'mcp' && sub !== 'cli' && sub !== SLACK_APP.id && !APP_CONNECTORS.some((c) => c.id === sub) && !CONNECTORS.some((c) => c.id === sub)) return '/admin/connectors'
  if (section === 'plugins' && !sub && q.get('focus')) return `/admin/plugins/${encodeURIComponent(q.get('focus')!)}`
  // a phone: an engine is a page of its own (?engine= opened its row in place)
  if (phone && section === 'providers' && !sub && q.get('engine') && q.get('tab') !== 'team') return `/admin/providers/${encodeURIComponent(q.get('engine')!)}`
  // the team's AI settings moved from the AI providers page's second tab into Team settings: its old address opens them
  if ((section === 'engines' || section === 'providers') && q.get('tab') === 'team') return q.get('focus') === 'limits' ? '/admin/settings#ai-limits' : '/admin/settings#ai'
  // AI engines and AI connections are one page now: their old addresses open it (AI connections: at Claude Code's accounts)
  if (section === 'engines') return `/admin/providers${search}`
  if (section === 'credentials') return '/admin/providers?engine=claude-code'
  // MCP and App connectors are one page now, Connectors (App connectors' old address opens it at Google Drive)
  if (section === 'integrations') return `/admin/connectors${search}`
  if (section === 'app-connectors') return '/admin/connectors?drive=1'
  return null
}

/** An admin menu item. Only the page that is open has a fill; the item under the pointer only gets darker text: after a
 * notice opens Admin, the pointer can rest on another item, and the two looked alike (QA TC-3035). */
export const adminMenuItemClass = (current: boolean) =>
  clsx('flex items-center gap-2.5 rounded-lg px-3 py-1.5 text-sm focus-visible:-outline-offset-2', current ? 'bg-hover font-medium text-ink' : 'text-muted hover:text-ink')

/** A member who opened an /admin link (a shared link, an old bookmark, a notice meant for an admin): say the page is
 * for admins, with a way Home. Before, the link opened Home without a word (QA TC-272, ADM-28). The server refuses a
 * member's admin calls either way; this is only what the person sees. */
export function AdminOnly() {
  const t = useT()
  return (
    // the layout already has the <main> landmark; the heading is an h1 like on other pages (App.tsx NotFound)
    <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-12 text-center" data-testid="admin-only">
      <h1 className="text-display font-semibold text-balance text-ink">{t('admin.onlyAdmins.title')}</h1>
      <p className="max-w-md text-sm text-balance text-muted">{t('admin.onlyAdmins.hint')}</p>
      <Link to="/" replace className="mt-3 text-sm font-medium text-accent-text underline" data-testid="admin-only-home">
        {t('notFound.home')}
      </Link>
    </div>
  )
}

/** An Admin address with no page (a typo, a retired page): "Page not found" inside the Admin frame, with a way to Admin
 * Home. Before, it opened Admin Home without a word, so a wrong link looked like it had worked (audit 2026-12-02 #50). */
function AdminNotFound() {
  const t = useT()
  return (
    <div className="flex flex-col items-center gap-2 px-6 py-12 text-center" data-testid="admin-not-found">
      <h2 className="text-title font-semibold text-balance text-ink">{t('notFound.title')}</h2>
      <p className="max-w-md text-sm text-balance text-muted">{t('notFound.hint')}</p>
      <Link to="/admin" replace className="mt-3 text-sm font-medium text-accent-text underline max-md:inline-flex max-md:min-h-11 max-md:items-center max-md:px-3" data-testid="admin-not-found-home">
        {t('admin.notFoundHome')}
      </Link>
    </div>
  )
}

export default function AdminLayout() {
  const t = useT()
  const me = useMeStrict()
  const { section = '', sub } = useParams()
  const location = useLocation()
  const { search, hash } = location
  // phones: the list and its pages (below 768 px, the width of the phone top bar and tabs)
  const phone = useMediaQuery('(max-width: 767.98px)')
  const content = useRef<HTMLDivElement>(null)
  // the menu scrolls on its own: on a short window the current page's row is brought into it (the least scroll, none
  // when it already shows), so where I am is never below the menu's fold
  const menuRef = useRef<HTMLElement>(null)
  useEffect(() => {
    menuRef.current?.querySelector('[aria-current="page"]')?.scrollIntoView({ block: 'nearest' })
  }, [location.pathname, phone])
  // the width this entry first showed at: a redirect after a resize (Team settings' one page ↔ its groups) says what is
  // under it, so the new entry gets no list put under it (a resize never builds a back stack, lib/backStack.ts)
  const firstWidth = useRef<{ key: string; phone: boolean } | null>(null)
  if (firstWidth.current?.key !== location.key) firstWidth.current = { key: location.key, phone }
  const resized = firstWidth.current.phone !== phone
  const admin = isAdmin(me)
  const devEnv = me.server.devEnv
  // who sees which of System's groups (systemGroups.ts)
  const who = { owner: isOwner(me), features: me.server.features }
  // Team settings and System: a group's page on a phone, the one page on a computer (teamSettingsGroups.ts,
  // systemGroups.ts); no other page has pages under it
  const redirect = !admin ? null
    : redirectOf(section, sub, search, phone) ?? (section === 'settings' ? teamSettingsRedirect({ sub, hash, phone, devEnv })
      : section === 'system' ? systemRedirect({ sub, phone, ...who })
      : sub && !ADMIN_DETAILS[section] ? `/admin/${section}${search}${hash}` : null)
  const group = section === 'settings' ? teamSettingsGroup(sub, devEnv) : section === 'system' ? systemGroup(sub, who) : undefined
  const menu = MENU.map((g) => ({ ...g, items: g.items.filter((s) => !s.ownerOnly || isOwner(me)) })).filter((g) => g.items.length)
  const known = menu.some((g) => g.items.some((s) => s.id === section))
  // the page that stays (no redirect, allowed): only then may the list be put under it
  const final = admin && !redirect && known && section !== ''
  // the lists under a page (adminScreens.ts): Back goes group → Team settings → Admin, a connector → Connectors → Admin,
  // the rule editor → the folder → the tree → Admin. Folder permissions opened from a folder (Files' "who can see it",
  // a project's members) is a detour: Back goes straight back there
  const here = `${location.pathname}${search}`
  useListUnderPage(adminChain(here), phone, final, section === 'folders' ? DETOURS : undefined)
  useKeptScroll(content, 'admin', phone && admin && !redirect && known)
  const up = adminParent(here) ?? '/admin'
  const name = (p: string) => pageName(p, t, devEnv, who)
  // a folder, a person in By person, the rule editor: the same address with another query is still the page above it
  const label = useBackLabel(up, name) ?? (isAdminDetail(here) && entryBelow(location.key) === location.pathname ? name(up) : null)
  // (useBackLabel names a page by its path only: the editor's ‹ goes to a folder, named by its query)
  const goBack = useGoBack(up)
  // what the page on show tells the bar: an item's name as the title, a check before ‹ leaves (phoneBar.ts)
  const [bar, setBar] = useState<AdminBar | null>(null)
  // the bar's place for the page's own buttons, + and ⋯ (barActions.tsx); a computer's page keeps its buttons
  const [barSlot, setBarSlot] = useState<HTMLElement | null>(null)
  // opened from the welcome steps: their way back is the page's one back on a phone (SetupReturn.tsx), no ‹ beside it
  const setupBack = useSetupReturnShown() !== null
  // recovery codes the step-up just made: on screen until saved, whatever the next read of the account says
  const shownCodes = useShownRecoveryCodes((x) => x.codes)
  const back = () => {
    if (!bar?.beforeBack) return goBack()
    void bar.beforeBack().then((ok) => ok && goBack())
  }
  if (!admin) return <AdminOnly />
  if (stepUpPending(me) || shownCodes || needsRecoveryCodes(me.session.stepUp)) return <StepUp />
  if (redirect) return <Navigate to={redirect} replace state={resized ? { [BELOW]: entryBelow(location.key) ?? null } : undefined} />
  const current = menu.flatMap((g) => g.items).find((s) => s.id === section)

  const page = !current ? <AdminNotFound /> : (
    <AdminBarProvider value={setBar}>
    <AdminBarSlot value={phone ? barSlot : null}>
    <Suspense fallback={<Spinner />}>
      {section === '' && <Home />}
      {section === 'members' && <Members />}
      {section === 'groups' && <Groups />}
      {section === 'folders' && <Folders />}
      {section === 'providers' && <Engines />}
      {section === 'connectors' && <Integrations />}
      {section === 'ai-apps' && <AiApps />}
      {section === 'company-agent' && <CompanyAgent />}
      {section === 'plugins' && <Plugins />}
      {section === 'usage' && <Usage />}
      {section === 'audit' && <Audit />}
      {section === 'settings' && <TeamSettingsPage />}
      {section === 'brand' && <Brand />}
      {section === 'system' && <System />}
      {section === 'sign-in' && <SignInMethods />}
    </Suspense>
    </AdminBarSlot>
    </AdminBarProvider>
  )

  if (phone)
    return (
      <div className="flex h-full min-h-0 flex-col" data-testid="admin-phone">
        {/* the list's bar: ‹ back to where it came from (the 나 list: "‹ Settings"); its big title is in the list */}
        <PhonePageBar onBack={setupBack ? undefined : back} backLabel={label} title={bar?.title ?? (group ? t(group.label) : isAdminDetail(here) && section !== 'folders' ? '' : current && section ? t(current.label) : '')} titleHidden={!!section} backTestId="admin-back" titleTestId="admin-bar-title"
          action={<span ref={setBarSlot} className="contents" />} />
        <div ref={content} className="min-h-0 flex-1 overflow-y-auto" data-testid="admin-content">
          {section === '' ? (
            <Suspense fallback={<Spinner />}>
              <PhoneRoot groups={menu.filter((g): g is typeof g & { label: MessageKey } => g.label !== null)} />
            </Suspense>
          ) : (
            <div className="mx-auto w-full max-w-6xl p-4">
              {/* the list says once that every page here applies to the whole team (PhoneRoot.tsx); not again on each */}
              {/* opened from the welcome steps: the way back to them (components/onboarding/SetupReturn.tsx) */}
              <SetupReturn className="mb-3" />
              {page}
            </div>
          )}
        </div>
      </div>
    )

  return (
    <div className="flex h-full min-h-0 flex-row">
      <div className="flex w-60 shrink-0 flex-col border-r border-line" data-testid="admin-sidebar">
        {/* whose admin this is: the team's logo and "<team> admin", as the rail shows the team (its logo, else the
            product's mark) */}
        <h1 className="flex items-center gap-2 px-5 pt-6 pb-4 text-lg font-semibold tracking-tight" data-testid="admin-title">
          <img src={me.team.iconVersion ? teamIconUrl(me.team.iconVersion) : '/favicon.svg'} alt="" aria-hidden className="size-6 shrink-0 rounded-md object-cover" data-testid="admin-team-logo" />
          <span className="min-w-0 truncate">{t('admin.teamTitle', { team: me.team.name })}</span>
        </h1>
        <nav ref={menuRef} aria-label={t('admin.title')} className="scroll-thin flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-3 pb-6" data-testid="admin-menu">
          {menu.map((g) => {
            const links = g.items.map((s) => (
              <NavLink
                key={s.id}
                to={s.id ? `/admin/${s.id}` : '/admin'}
                // an item's own page (/admin/connectors/<id>, /admin/plugins/<id>) keeps its page marked
                end={!s.id}
                className={({ isActive }) => adminMenuItemClass(isActive)}
              >
                <s.icon size={15} className="shrink-0" aria-hidden /> <span>{t(s.label)}</span>
              </NavLink>
            ))
            if (!g.label) return <div key="home" className="flex flex-col">{links}</div>
            return (
              <div key={g.label} role="group" aria-labelledby={`admin-menu-${g.label}`} className="flex flex-col gap-0.5">
                <p id={`admin-menu-${g.label}`} className="px-3 pb-1 text-xs text-faint">
                  {t(g.label)}
                </p>
                {links}
              </div>
            )
          })}
        </nav>
      </div>
      <div className="min-h-0 min-w-0 flex-1 overflow-y-auto" data-testid="admin-content">
        <div className="mx-auto w-full max-w-6xl p-4 sm:p-6 lg:px-8 lg:py-7">
          {/* every page here applies to the whole team (Settings says "Just for you" the same way) */}
          {/* the form pages (Team settings, System) are one narrow column in the middle of the area, the others use the
              whole width; both are centred, so the page does not shift from one to the next */}
          <div className={clsx('w-full', NARROW.has(section) && 'mx-auto max-w-3xl')} data-testid="admin-column">
            {/* opened from the welcome steps: the way back to them (components/onboarding/SetupReturn.tsx) */}
            <SetupReturn className="mb-3" />
            {current && <AdminScope />}
            {page}
          </div>
        </div>
      </div>
    </div>
  )
}
