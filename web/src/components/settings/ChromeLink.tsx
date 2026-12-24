// Settings › AI browser › "Your browsers" (docs/decisions/20261128-trina-in-chrome.md): the AI's browser in the person's own
// Chrome, Edge or Brave through the <app> extension. On computers only (never a phone: settingsTabs.ts chromeLinkHere).
// Below the browsers, in the desktop app only, the row for the person's own AI apps (ChromeLocalRow; at any width:
// ChromeLocalSettings is the row alone where "Your browsers" is not shown).
// Each browser profile the person linked is one compact row (a person may link several, one per identity: work mail,
// personal; the owner has about ten: docs/decisions/20261209-browsers-list-rows.md): a dot for Connected or Not
// connected (docs/decisions/20261207-browser-two-states.md; not connected: its words, when it was last used and what to
// do), its name with the account apart, its site choice, and a button that opens the rest under the row: the
// choice's line, the sites, History search, Rename and Disconnect (no question: Connect again is one click in that profile).
// The explanations are once, above the rows. Each row has one site choice: ask for each site (the default), allow all sites
// (docs/decisions/20261129-chrome-profile-allow-all.md; not offered, with one line, while the team does not allow it),
// only listed sites. Under it, unless all sites are allowed, the profile's sites as removable chips and "Add site" (the
// only ones, or the ones the AI uses without asking). It replaced a "Sites (n)" fold, an "Ask for each site" switch and
// an "Only these sites" switch that said the same thing three ways (QA 11-29).
// Above the profiles, one switch "Don't ask for sites in any profile" (docs/decisions/20261130-browser-all-profiles.md):
// every profile, linked now or later, uses all sites; while it is on a profile's choice is all sites or only listed
// sites (the one way to narrow a profile), and its own choice comes back when the switch goes off.
// No link:
// how to connect; with links, one line on connecting another profile. Inside the desktop app, while one is linked: one
// line that the AI uses these and the app's own browser, picking one per step (no switch: docs/decisions/
// 20261128-browser-profiles-every-turn.md). The list is read again every 10 s while the page is
// visible and when the window gets focus. The extension's own Connect opens /connect-chrome (pages/ConnectChrome.tsx).
import { ChevronLeft, ChevronRight, Pencil, Plus, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { PRODUCT } from '@mycel/shared'
import { ChromeLinkLabel, ChromeSite, type ChromeAllProfiles, type ChromeLink } from '@mycel/shared/api'
import { chromeProfileLabel, chromeStoreUrl, isMadeUpProfileName } from '@mycel/shared/chrome-native'
import { computerNameOf, computerOfAppProfile, osOfBrowserLabel } from '@mycel/shared/device'
import { linkOfProfile as sharedLinkOfProfile } from '@mycel/shared/api'
import type { DesktopBrowserProfile, DesktopChromeLocal } from '@mycel/shared'
import { useLocale, useT } from '../../i18n'
import { api, API, errorText, isApiError } from '../../lib/api'
import { desktop, isDesktop } from '../../lib/desktop'
import { formatRelative } from '../../lib/format'
import { holdOnline } from '../../lib/chromeLinkView'
import { toast } from '../../store/ui'
import { useChromeLinks } from '../../store/chromeLinks'
import { Button, IconButton, Skeleton, Switch, TextAction, inputCls, noKeyRepeat } from '../ui'
import { SettingRow } from './SettingRow'

export const CHROME_REFRESH_MS = 10_000

export interface ChromeLinkData { links: ChromeLink[]; allProfiles?: ChromeAllProfiles }
/** one change to a profile (PATCH /api/chrome/links/:id) */
export type ChromeLinkPatch = { label?: string; onlyListed?: boolean; allSites?: boolean; addSite?: string; removeSite?: string; history?: boolean }

/** What the person typed as a site, as the server keeps it: "https://www.naver.com/news" → "www.naver.com"; null when it
 * is no site name. */
export function siteOf(typed: string): string | null {
  let s = typed.trim().toLowerCase()
  if (!s) return null
  if (/^[a-z][a-z0-9+.-]*:\/\//.test(s)) {
    try { s = new URL(s).hostname } catch { return null }
  } else s = s.split(/[/?#]/)[0]!.replace(/:\d+$/, '')
  s = s.replace(/\.$/, '')
  return s.includes('.') && ChromeSite.safeParse(s).success ? s : null
}

export interface ChromeLinkViewProps {
  /** null while the first read is under way */
  data: ChromeLinkData | null
  /** inside the desktop app: the line that the app's own browser is a choice too (while a profile is linked) */
  inApp: boolean
  /** the team's address as the person sees it (location.host) */
  host: string
  /** what is being saved: a link's id */
  busy?: string | null
  onDisconnect(link: ChromeLink): void
  /** resolves true when the change was kept */
  onPatch(link: ChromeLink, patch: ChromeLinkPatch): Promise<boolean>
  /** the profile whose page starts open, its "Add site" field open too (tests, screenshots; the first one) */
  openIds?: string[]
  now?: number
  /** inside a desktop app that links profiles itself: this computer's browser profiles (null while read), else undefined */
  profiles?: DesktopBrowserProfile[] | null
  /** the profile being opened ("<browser>/<dir>"), or 'all' */
  connecting?: string | null
  /** profiles whose store page was opened: each connects by itself once the extension is in ("<browser>/<dir>") */
  waiting?: ReadonlySet<string>
  /** profiles just opened to link (Connect, Connect all): the row says so until the link shows or 30 s pass */
  linking?: ReadonlySet<string>
  onConnectProfile?(p: DesktopBrowserProfile): void
  onConnectAll?(ps: DesktopBrowserProfile[]): void
  /** "Don't ask for sites in any profile" switched */
  onAllProfiles?(on: boolean): void
  /** the desktop app sets up <app> in Chrome for the person's own AI apps (bridge chromeLocal): its one row */
  local?: { state: DesktopChromeLocal | null; saving: boolean; onToggle(on: boolean): void }
}

/** how often this computer's profiles are read while a store page is open (an added extension connects within it) */
export const WAIT_POLL_MS = 3000
/** an older extension (it does not ask the app on install) is connected from Settings this long after it arrived */
export const FALLBACK_MS = 20_000
/** a store page opened from here is read in the background this long (the app links an install by itself as long) */
export const BACKGROUND_WAIT_MS = 30 * 60_000
/** how long a row says "linking in that profile" after it was opened */
export const LINKING_MS = 30_000

const BROWSER_NAMES: Record<DesktopBrowserProfile['browser'], string> = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave' }
export const profileKey = (p: DesktopBrowserProfile) => `${p.browser}/${p.dir}`

/** The link a profile of this computer already has (shared/src/chrome-native.ts). */
export function linkOfProfile(p: DesktopBrowserProfile, links: ChromeLink[]): ChromeLink | undefined {
  return sharedLinkOfProfile(p, links)
}

const NONE: ReadonlySet<string> = new Set()

export function ChromeLinkView({ data, inApp, host, busy = null, onDisconnect, onPatch, openIds = [], now = Date.now(), profiles, connecting = null, waiting = NONE, linking = NONE, onConnectProfile, onConnectAll, onAllProfiles, local }: ChromeLinkViewProps) {
  const t = useT()
  const product = PRODUCT.displayName
  const appLinks = profiles !== undefined
  // list → detail (owner 12-09, like Chrome's Site settings): the list of profiles, or one profile's page in its place
  const [detailId, setDetailId] = useState<string | null>(openIds[0] ?? null)
  // where the focus goes back to: the row that was opened, or the list's title after a disconnect
  const backTo = useRef<string | null>(null)
  useEffect(() => {
    if (detailId !== null || !backTo.current) return
    document.getElementById(backTo.current)?.focus()
    backTo.current = null
  }, [detailId])
  // "Don't ask for sites in any profile": shown while the team allows it (or while it is on, to turn it off)
  const every = data?.allProfiles
  // the profiles follow the all-sites row (`sites`; an older server: `on`); the switch reads on only with all three
  const everyOn = !!(every?.sites ?? every?.on) && !!every?.offered
  const sitesOnly = everyOn && !every?.on
  const showEvery = !!every && (every.offered || every.on) && !!data?.links.length
  // the profiles are on two or more computers: each row says which one (one computer: nothing new)
  // (by system: one Mac with an app-made and an extension-made link, or an id made again after a reinstall, is one)
  const computers = new Set((data?.links ?? []).map((l) => osOfBrowserLabel(l.browser)).filter(Boolean)).size > 1
  // inside the app: this computer's profile of the link, for an honest state and one way to get it back when it cannot be
  // reached (QA run 3, A-75); only a link the app made knows its profile for sure (review: a name or an account may be
  // another computer's, and the app's Connect would not renew an icon-made link)
  const ownOf = (l: ChromeLink) => {
    const own = l.appProfile ? profiles?.find((p) => p.key === l.appProfile) : undefined
    return own && onConnectProfile ? { profile: own, connecting: connecting === profileKey(own) || connecting === 'all', anyConnecting: !!connecting, onReopen: () => onConnectProfile(own) } : {}
  }
  // the profile whose page is open (gone from the list, e.g. disconnected in that browser: the list again)
  const detail = detailId ? data?.links.find((l) => l.id === detailId) : undefined
  return (
    <section className="mb-8" data-testid="chrome-link" aria-labelledby="chrome-link-title">
      <h2 id="chrome-link-title" className="mb-1 text-title-sm font-semibold">{t('settings.chrome.title')}</h2>
      <p className="mb-3 text-sm text-muted">{t('settings.chrome.intro')}</p>
      {detail ? (
        <LinkDetail key={detail.id} link={detail} every={everyOn} computers={computers} busy={busy} startAdding={openIds.includes(detail.id)} now={now} onPatch={onPatch}
          onBack={() => { backTo.current = `chrome-row-${detail.id}`; setDetailId(null) }}
          onDisconnect={(l) => { backTo.current = 'chrome-links-title'; setDetailId(null); onDisconnect(l) }} {...ownOf(detail)} />
      ) : (
        <>
          {appLinks && data && <ThisComputer profiles={profiles} links={data.links} connecting={connecting} waiting={waiting} linking={linking} onConnect={(p) => onConnectProfile?.(p)} onConnectAll={(ps) => onConnectAll?.(ps)} />}
          {!data ? (
            <Skeleton lines={2} />
          ) : data.links.length === 0 ? (
            appLinks ? null : (
              <div data-testid="chrome-link-how">
                <p className="text-sm text-muted">{t('settings.chrome.how', { product, host })}</p>
                <a className="mt-2 inline-block text-sm text-accent-text underline" href={chromeStoreUrl('chrome')} target="_blank" rel="noreferrer" data-testid="chrome-link-store">{t('settings.chrome.store')}</a>
                <p className="mt-2 text-sm text-muted">{t('settings.chrome.oneEach')}</p>
              </div>
            )
          ) : (
            <>
              {/* the explanations once, above the rows (owner 12-09: they repeated on every profile); the switch for every
                  profile beside the title, its long words for screen readers (the rows show what it does) */}
              <div className="mb-3 flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
                <div className="min-w-0 flex-1 basis-72">
                  <h3 id="chrome-links-title" tabIndex={-1} className="text-row font-semibold text-ink outline-none" data-testid="chrome-links-title">{t('settings.chrome.connectedTitle')}</h3>
                  <p className="mt-0.5 text-meta break-keep text-muted" data-testid="chrome-links-desc">{t('settings.chrome.connectedDesc')}</p>
                  {everyOn && <p className="mt-1 text-meta break-keep text-muted" data-testid="chrome-all-profiles-note">{t(sitesOnly ? 'settings.chrome.sitesOnlyNote' : 'settings.chrome.everyOnNote')}
                    {/* sites alone: the switch reads off, so withdrawing them needs its own way (review of #1531) */}
                    {sitesOnly && <>{' '}<TextAction className="text-meta" disabled={busy === 'all-profiles'} onClick={() => void onAllProfiles?.(false)} data-testid="chrome-all-profiles-sites-off">{t('settings.chrome.sitesOnlyOff')}</TextAction></>}</p>}
                  {/* the team does not let people allow all sites: said once for every row */}
                  {(showEvery && !every?.offered) || data.links.some((l) => l.allSitesOffered === false) ? (
                    <p className="mt-1 text-meta break-keep text-muted" data-testid={showEvery && !every?.offered ? 'chrome-all-profiles-off' : 'chrome-link-all-off'}>{t('settings.chrome.allOffByTeam')}</p>
                  ) : null}
                </div>
                {showEvery && (
                  <div className="flex shrink-0 items-center gap-3 md:pt-0.5" data-testid="chrome-all-profiles">
                    <label htmlFor="chrome-all-profiles" className="text-sm font-medium text-ink">{t('settings.chrome.allProfiles')}</label>
                    <span id="chrome-all-profiles-desc" className="sr-only">{t(every?.on ? 'settings.chrome.allProfilesOn' : 'settings.chrome.allProfilesOff')}</span>
                    <Switch id="chrome-all-profiles" external describedBy="chrome-all-profiles-desc" checked={!!every?.on} disabled={busy === 'all-profiles' || (!every?.offered && !every?.on)} label={t('settings.chrome.allProfiles')} onChange={(v) => onAllProfiles?.(v)} testId="chrome-all-profiles-switch" />
                  </div>
                )}
              </div>
              <ul className="@container divide-y divide-line md:overflow-hidden md:rounded-xl md:border md:border-line" data-testid="chrome-links">
                {data.links.map((l) => <LinkRow key={l.id} link={l} every={everyOn} computers={computers} now={now} onOpen={() => setDetailId(l.id)} profile={ownOf(l).profile} />)}
              </ul>
              {!appLinks && (
                <p className="mt-3 text-sm text-muted" data-testid="chrome-link-another">
                  {t('settings.chrome.another', { product, host })} {t('settings.chrome.oneEach')}{' '}
                  <a className="text-accent-text underline" href={chromeStoreUrl('chrome')} target="_blank" rel="noreferrer" data-testid="chrome-link-store">{t('settings.chrome.store')}</a>
                </p>
              )}
              {inApp && <p className="mt-3 text-sm text-muted" data-testid="chrome-uses-both">{t('settings.chrome.usesBoth')}</p>}
            </>
          )}
        </>
      )}
      {/* the person's own AI apps: a row of its own under the browsers, apart from them (walk of PR #1266) */}
      {local && <div className="mt-6 border-t border-line" data-testid="chrome-local-place"><ChromeLocalRow {...local} noBrowser={appLinks && profiles?.length === 0} /></div>}
    </section>
  )
}

const LOCAL_APP_NAMES = { claude: 'Claude Code', codex: 'Codex' } as const

/** "Also use in Claude Code, Codex and Claude" (docs/decisions/20261208-app-sets-up-chrome-local.md): the desktop app
 * sets up <app> in Chrome for the person's own AI apps by itself; one switch, on by default, and always one line under
 * it (the row never changes height): the apps it was added to (with no Chrome, Edge or Brave here: that it works once
 * one is installed), that none was found, that it sets itself up once online, that the downloaded file did not match,
 * "Off", or what runs now. Every failed line ends with one small "Try again" (the switch's on again: no download when
 * the program is there or kept). Nothing else (the extension's popup keeps the details). */
export function ChromeLocalRow({ state, saving, onToggle, noBrowser = false }: { state: DesktopChromeLocal | null; saving: boolean; onToggle(on: boolean): void; noBrowser?: boolean }) {
  const t = useT()
  const locale = useLocale()
  const on = state?.on ?? true
  const name = (app: 'claude' | 'codex' | 'claude-desktop') => (app === 'claude-desktop' ? t('settings.chrome.localClaudeApp') : LOCAL_APP_NAMES[app])
  // "Claude Code and Codex" in each language's own way (Korean: a comma, as the rest of Settings)
  const list = (apps: string[]) => (locale === 'ko' || typeof Intl.ListFormat !== 'function' ? apps.join(', ') : new Intl.ListFormat(locale, { type: 'conjunction' }).format(apps))
  const added = (state?.apps ?? []).filter((a) => a.state === 'added').map((a) => name(a.app))
  const failed = (state?.apps ?? []).filter((a) => a.state === 'failed').map((a) => name(a.app))
  const running = saving || !state || state.busy
  const retry = on && !running && (!!state?.checkFailed || !!state?.offline || failed.length > 0)
  const line = !on ? t(running && state ? 'settings.chrome.localTurningOff' : 'settings.chrome.localOff')
    : running ? t('settings.chrome.localWorking')
    : state.checkFailed ? t('settings.chrome.localCheckFailed')
    : state.offline ? t('settings.chrome.localOffline')
    : [added.length ? t(noBrowser ? 'settings.chrome.localAddedNoBrowser' : 'settings.chrome.localAdded', { apps: list(added) }) : null, failed.length ? t('settings.chrome.localFailed', { apps: list(failed) }) : null].filter(Boolean).join(' · ') || t('settings.chrome.localNone')
  return (
    <div data-testid="chrome-local">
      <SettingRow inline id="chrome-local" title={t('settings.chrome.localTitle')}
        desc={<><span data-testid="chrome-local-apps">{line}</span>{retry && <>{' · '}<button type="button" className="touch-hit font-medium whitespace-nowrap text-accent-text underline-offset-2 hover:underline" onClick={() => onToggle(true)} data-testid="chrome-local-retry">{t('settings.chrome.localRetry')}</button></>}</>}
        control={<Switch id="chrome-local" external describedBy="chrome-local-desc" checked={on} disabled={saving || !!state?.busy} label={t('settings.chrome.localTitle')} onChange={onToggle} testId="chrome-local-switch" />} />
    </div>
  )
}

/** the desktop app's setup for the person's AI apps (bridge chromeLocal): read now, and every 2 s while it runs; null
 * outside the desktop app */
function useChromeLocal(): { state: DesktopChromeLocal | null; saving: boolean; onToggle(on: boolean): void } | undefined {
  const t = useT()
  const cl = desktop()?.chromeLocal
  const [localState, setLocalState] = useState<DesktopChromeLocal | null>(null)
  const [localSaving, setLocalSaving] = useState(false)
  useEffect(() => {
    if (!cl) return
    let stop = false
    let timer: number | undefined
    const tick = () => void cl.get().then((s) => {
      if (stop) return
      setLocalState(s)
      if (s?.busy) timer = window.setTimeout(tick, 2000)
    }, () => {})
    tick()
    return () => { stop = true; window.clearTimeout(timer) }
  }, [cl])
  if (!cl) return undefined
  const onToggle = (on: boolean) => {
    setLocalSaving(true)
    // on (or Try again): "Setting up…" at once; off: "Turning off…" until the uninstall ends
    setLocalState((s) => (s ? { ...s, on, busy: true, apps: on ? s.apps : null, offline: false, checkFailed: false } : { on, busy: true, apps: null }))
    void cl.set(on).then((s) => setLocalState(s), () => toast({ level: 'error', text: t('error.network') })).finally(() => setLocalSaving(false))
  }
  return { state: localState, saving: localSaving, onToggle }
}

/** Only the row for the person's own AI apps, where "Your browsers" is not shown: a narrow desktop window (Settings ›
 * AI browser folded into 트리나에게 허용한 것, pages/BrowserSettings.tsx) or a server without browser links */
export function ChromeLocalSettings() {
  const local = useChromeLocal()
  // this computer's browsers, as the wide page reads them: none found, the line says it works once one is installed
  // (a narrow window shows no "no browser" note of its own; walk of PR #1270)
  const cp = desktop()?.chromeProfiles
  const [profiles, setProfiles] = useState<DesktopBrowserProfile[] | null>(null)
  useEffect(() => {
    if (!cp) return
    let live = true
    void cp.list().then((ps) => { if (live) setProfiles(ps) }, () => {})
    return () => { live = false }
  }, [cp])
  return local ? <section className="mb-8 border-t border-line" data-testid="chrome-link-local-only"><ChromeLocalRow {...local} noBrowser={profiles?.length === 0} /></section> : null
}

/** The desktop app's list of this computer's browser profiles: Connect on each one not linked yet, Connect all. */
function ThisComputer({ profiles, links, connecting, waiting, linking, onConnect, onConnectAll }: { profiles: DesktopBrowserProfile[] | null; links: ChromeLink[]; connecting: string | null; waiting: ReadonlySet<string>; linking: ReadonlySet<string>; onConnect(p: DesktopBrowserProfile): void; onConnectAll(ps: DesktopBrowserProfile[]): void }) {
  const t = useT()
  if (!profiles) return <div className="mb-4"><Skeleton lines={2} /></div>
  if (!profiles.length) return <p className="mb-4 text-sm text-muted" data-testid="chrome-profiles-none">{t('settings.chrome.noProfiles')}</p>
  // the linked ones are in the list below: only the profiles still to connect show here (none left: nothing)
  const open = profiles.filter((p) => !linkOfProfile(p, links))
  if (!open.length) return null
  // a link made from the extension's own icon has no tie to a folder of this computer (the browser never tells which
  // profile it was): when one matches no profile here, its profile may be among these, said plainly (released-app QA of
  // 0.22.0). Connect there renews that same link (one row, its sites kept) under the browser's own name for it.
  // only a link that could be one of these: no account (an account that matches no profile is another person's or
  // another computer's), not made by the desktop app (that one knows its profile), and the browser of a profile still
  // to connect
  const sameBrowserAs = (l: ChromeLink, p: DesktopBrowserProfile) => !l.browser || l.browser.toLowerCase().startsWith(BROWSER_NAMES[p.browser].toLowerCase())
  const unmatched = links.some((l) => !l.email && !l.appProfile && !profiles.some((p) => linkOfProfile(p, [l])) && open.some((p) => sameBrowserAs(l, p)))
  return (
    <div className="mb-6" data-testid="chrome-profiles">
      <div className="flex items-center justify-between gap-3">
        {/* once one is linked: how many more there are here (docs/decisions/20261130-chrome-extension-guide.md) */}
        <h3 className="text-sm font-semibold text-ink" data-testid="chrome-profiles-title">{profiles.some((p) => linkOfProfile(p, links)) ? t('settings.chrome.moreHere', { n: open.length }) : t('settings.chrome.thisComputer')}</h3>
        {/* every profile still to connect: one without the extension gets its store page and connects by itself after */}
        {open.length > 1 && (
          <Button size="sm" variant="secondary" busy={connecting === 'all'} disabled={!!connecting} onClick={() => onConnectAll(open)} data-testid="chrome-profiles-all">{t('settings.chrome.connectAll')}</Button>
        )}
      </div>
      <p className="mt-0.5 mb-2 text-xs text-muted" data-testid="chrome-profiles-hint">{t('settings.chrome.appHint')}</p>
      {unmatched && <p className="mb-2 text-xs text-muted" data-testid="chrome-profiles-unmatched">{t('settings.chrome.unmatched', { product: PRODUCT.displayName })}</p>}
      <ul className="divide-y divide-line md:rounded-xl md:border md:border-line">
        {open.map((p) => {
          const name = BROWSER_NAMES[p.browser]
          // the name it gets when linked (the same on every way of linking)
          const shown = chromeProfileLabel(p.name, name, p.email)
          return (
            <li key={profileKey(p)} className="flex items-center gap-3 py-2.5 text-sm md:px-4" data-testid="chrome-profile-row">
              <div className="min-w-0 flex-1">
                <div className="truncate font-medium text-ink" title={shown} data-testid="chrome-profile-name">{shown}</div>
                <div className="truncate text-xs text-muted">{[name, p.email && !shown.includes(p.email) ? p.email : null].filter(Boolean).join(' · ')}</div>
                {/* why it is not connected, and that it connects by itself once the extension is in */}
                {!p.installed && <div className="text-xs text-muted" data-testid="chrome-profile-why">{waiting.has(profileKey(p)) ? t('settings.chrome.waitingExtension', { browser: name }) : t('settings.chrome.noExtension')}</div>}
                {p.installed && linking.has(profileKey(p)) && <div className="text-xs text-muted" data-testid="chrome-profile-why">{t('settings.chrome.linkingHere', { browser: name })}</div>}
              </div>
              <Button size="sm" variant="secondary" className="shrink-0" busy={connecting === profileKey(p) || (p.installed && linking.has(profileKey(p)))} disabled={!!connecting} onClick={() => onConnect(p)} aria-label={`${p.installed ? t('settings.chrome.connect') : t('settings.chrome.install', { browser: name })} ${shown} (${name})`} data-testid="chrome-profile-connect">
                {p.installed ? t('settings.chrome.connect') : t('settings.chrome.install', { browser: name })}
              </Button>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

/** The computer a link is on, as its row says it (docs/decisions/20261201-device-facts-phase0.md): this computer by
 * the desktop app's own name with "(this computer)", another by its system ("Mac", "Windows PC"); null: not known. */
function computerLabel(l: Pick<ChromeLink, 'appProfile' | 'browser'>, t: ReturnType<typeof useT>): string | null {
  const d = desktop()
  const mine = d?.device?.computer && computerOfAppProfile(l.appProfile) === d.device.computer ? d.device : null
  if (mine) return t('integrations.devices.here', { name: mine.name })
  return computerNameOf({ appProfile: l.appProfile, browser: l.browser }, [])
}

/** a profile's site choice: ask for each new site, all sites, only the listed ones */
export type SiteMode = 'ask' | 'all' | 'listed'
/** `every`: "Don't ask for sites in any profile" is on (and the team allows it): all sites unless limited to the list */
export const siteModeOf = (l: Pick<ChromeLink, 'onlyListed' | 'allSites' | 'allSitesOffered'>, every = false): SiteMode =>
  l.onlyListed ? 'listed' : (l.allSites || every) && l.allSitesOffered !== false ? 'all' : 'ask'
/** the one change that sets a mode (the server keeps "all" and "listed" apart); under `every`, "all" only lifts the
 * limit, so the profile's own choice is what comes back when the switch goes off */
export const siteModePatch = (m: SiteMode, every = false): ChromeLinkPatch => (m === 'all' ? (every ? { onlyListed: false } : { allSites: true }) : m === 'listed' ? { onlyListed: true } : { allSites: false, onlyListed: false })

/** The profile's own name in its label: "Work (ann@x.com)" (shared chromeProfileLabel) is "Work", the account shown apart;
 * any other label as it is. */
export function linkName(l: Pick<ChromeLink, 'label' | 'email'>): string {
  const tail = l.email ? ` (${l.email})` : ''
  if (tail && l.label.length > tail.length && l.label.toLowerCase().endsWith(tail.toLowerCase())) return l.label.slice(0, -tail.length).trim() || l.label
  return l.label
}

/** The name a linked profile's row shows: its label's own name (linkName); a link named after its account, a name the
 * browser made up or its folder ("Profile 8", linked before the desktop app read Chrome's own name) shows this
 * computer's current name for that profile ("dion", as Chrome shows it). A name the person gave with Rename stays. */
export function shownName(l: Pick<ChromeLink, 'label' | 'email'>, profile?: Pick<DesktopBrowserProfile, 'name'>): string {
  const own = linkName(l)
  const current = profile?.name.trim()
  if (!current || isMadeUpProfileName(current) || current.toLowerCase() === l.email?.toLowerCase()) return own
  return own.toLowerCase() === l.email?.toLowerCase() || isMadeUpProfileName(own) ? current : own
}

/** What a linked profile's row and page say about it: its name, the account and browser, Connected or Not connected
 * (docs/decisions/20261207-browser-two-states.md: online, or its computer's desktop app opens it by itself, the server's
 * `available`; this computer's profile whose extension is gone is Not connected whatever the server says), what to do when
 * not, and its site setting in words. */
function useLinkFacts(l: ChromeLink, { every, computers, now, profile }: { every: boolean; computers: boolean; now: number; profile?: DesktopBrowserProfile | undefined }) {
  const t = useT()
  const locale = useLocale()
  const mode = siteModeOf(l, every)
  const shown = shownName(l, profile)
  // the account and the browser, each once (not the account when the name is it)
  // the person's profiles are on two or more computers (`computers`): which one, "Chrome · MacBook Pro (this computer)"
  // (docs/decisions/20261201-device-facts-phase0.md); one computer: as before
  const where = computers ? computerLabel(l, t) : null
  const browser = l.browser && l.browser !== l.label ? (where ? `${l.browser.replace(/ on (Mac|Windows|Linux|ChromeOS)$/, '')} · ${where}` : l.browser) : where
  const extras = [l.email && l.email !== shown && !shown.includes(l.email) ? l.email : null, browser].filter((x): x is string => !!x)
  const gone = !!profile && !profile.installed
  const connected = l.online || (!gone && !!l.available)
  const since = l.lastSeenAt ? { when: formatRelative(l.lastSeenAt, locale, now) } : null
  const state = connected ? t('settings.chrome.online') : since ? t('settings.chrome.notConnectedSince', since) : t('settings.chrome.notConnected')
  const fix = gone ? t('settings.chrome.extensionGone', { product: PRODUCT.displayName })
    : l.notConnected === 'no_app' ? t('settings.chrome.appClosedHint', { product: PRODUCT.displayName })
      : l.notConnected === 'old_app' ? t('settings.chrome.appOldHint', { product: PRODUCT.displayName })
        // opened for the AI and its extension did not connect: Open here pairs it again (docs/decisions/20261224-browser-opened-not-connected.md)
        : l.notConnected === 'no_connect' ? t('settings.chrome.didNotConnectHint', { product: PRODUCT.displayName })
          : t('settings.chrome.notReachableHint', { product: PRODUCT.displayName })
  // the setting in words; only listed sites with none: everything is blocked there (warning colour)
  const blocked = connected && mode === 'listed' && !l.sites.length
  const summary = !connected ? t('settings.chrome.notConnected')
    : mode === 'all' ? t(every ? 'settings.chrome.modeAllEvery' : 'settings.chrome.modeAll')
      : mode === 'listed' ? (l.sites.length ? `${t('settings.chrome.modeListed')} · ${t('settings.chrome.onlyCount', { n: l.sites.length })}` : t('settings.chrome.onlyNone'))
        : l.sites.length ? `${t('settings.chrome.askEach')} · ${t('settings.chrome.allowedCount', { n: l.sites.length })}` : t('settings.chrome.askEach')
  return { mode, shown, extras, connected, since, state, fix, blocked, summary }
}

/** One linked profile in the list (owner 12-09: about ten profiles on one screen; list → detail like Chrome's Site
 * settings): one button, no control in it: the state as a dot, the name, the account and browser muted under it (when it
 * was last used, when not connected), its setting in words on the right ("Ask for each site · 2 allowed", "Only listed
 * sites · 1 site", "No listed sites · all blocked" in the warning colour, "Not connected") and "›". It opens the
 * profile's page in place of the list. In a narrow column the words go under the name (container query). */
function LinkRow({ link: l, every, computers, now, onOpen, profile }: { link: ChromeLink; every: boolean; computers: boolean; now: number; onOpen(): void; profile?: DesktopBrowserProfile | undefined }) {
  const t = useT()
  const f = useLinkFacts(l, { every, computers, now, profile })
  const meta = [!f.connected && f.since ? t('settings.chrome.lastUsed', f.since) : null, ...f.extras].filter(Boolean).join(' · ')
  return (
    <li className="text-sm" data-testid="chrome-link-row">
      <button type="button" id={`chrome-row-${l.id}`} onClick={onOpen} data-testid="chrome-link-open"
        className="grid w-full grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-x-2.5 py-2.5 text-start transition [grid-template-areas:'dot_name_chev'_'._sum_chev'] hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-accent md:px-4 @xl:grid-cols-[auto_minmax(0,1fr)_auto_auto] @xl:[grid-template-areas:'dot_name_sum_chev']">
        {/* the state: a filled dot when connected, a ring when not; its words for screen readers */}
        <span className={`[grid-area:dot] ${f.connected ? 'size-2 rounded-full bg-ok' : 'size-2 rounded-full border border-muted'}`} title={f.state} aria-hidden />
        <span className="sr-only" data-testid="chrome-link-state">{f.state}</span>
        <span className="flex min-w-0 flex-col [grid-area:name]">
          <span className="truncate text-row font-medium text-ink" title={l.label} data-testid="chrome-link-label">{f.shown}</span>
          {meta && <span className="truncate text-meta text-muted" title={meta} data-testid="chrome-link-account">{meta}</span>}
        </span>
        <span className={`min-w-0 truncate text-meta [grid-area:sum] @xl:max-w-72 @xl:text-end ${f.blocked ? 'text-warn' : 'text-muted'}`} data-testid="chrome-link-summary">{f.summary}</span>
        <ChevronRight size={16} className="text-muted [grid-area:chev] rtl:rotate-180" aria-hidden />
      </button>
    </li>
  )
}

/** One profile's page, in place of the list: "‹ Connected browsers" back, its name with Rename, the account, browser and
 * state, what to do when it is not connected, its site choice with its line, its sites with Add site, History search,
 * and Disconnect at the bottom as quiet destructive words (no question: Connect again is one click in that profile; the
 * list comes back). The focus moves to the name when the page opens. Escape is the Settings dialog's, not a way back. */
function LinkDetail({ link: l, every = false, busy, startAdding, now, onBack, onDisconnect, onPatch, profile, connecting = false, anyConnecting = false, onReopen, computers = false }: { link: ChromeLink; every?: boolean; computers?: boolean; busy: string | null; startAdding: boolean; now: number; onBack(): void; onDisconnect(l: ChromeLink): void; onPatch(l: ChromeLink, p: ChromeLinkPatch): Promise<boolean>; profile?: DesktopBrowserProfile; connecting?: boolean; anyConnecting?: boolean; onReopen?(): void }) {
  const t = useT()
  const f = useLinkFacts(l, { every, computers, now, profile })
  const { mode, shown } = f
  const [adding, setAdding] = useState(startAdding)
  const [name, setName] = useState<string | null>(null)
  const [site, setSite] = useState('')
  const [siteError, setSiteError] = useState(false)
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => { heading.current?.focus() }, [])
  const saving = busy === l.id || busy === `unlink:${l.id}`
  // the team does not let people allow all sites in a profile: that choice is not offered (one line above the rows says so)
  const allOffered = l.allSitesOffered !== false
  const modeId = `chrome-mode-${l.id}`
  const rename = async (e?: FormEvent) => {
    e?.preventDefault()
    if (name === null) return
    const label = ChromeLinkLabel.safeParse(name)
    if (!label.success || label.data === shown || label.data === linkName(l) || label.data === l.label) return setName(null)
    if (await onPatch(l, { label: label.data })) setName(null)
  }
  const add = async (e: FormEvent) => {
    e.preventDefault()
    const s = siteOf(site)
    if (!s) return setSiteError(true)
    setSiteError(false)
    if (l.sites.includes(s) || (await onPatch(l, { addSite: s }))) setSite('')
  }
  const hint = mode === 'all' ? t(every ? 'settings.chrome.allByEvery' : 'settings.chrome.askEachOff') : mode === 'listed' ? t('settings.chrome.onlyListedHint') : t('settings.chrome.askEachOn')
  return (
    <div className="text-sm" data-testid="chrome-link-detail">
      <Button size="sm" variant="ghost" className="-ms-2.5" onClick={onBack} data-testid="chrome-link-back">
        <ChevronLeft size={15} className="rtl:rotate-180" aria-hidden /> {t('settings.chrome.connectedTitle')}
      </Button>
      {/* the name (Rename in place), then the state, the account and the browser */}
      <div className="mt-2 flex min-w-0 items-center gap-2.5">
        <span className={f.connected ? 'size-2 shrink-0 rounded-full bg-ok' : 'size-2 shrink-0 rounded-full border border-muted'} aria-hidden />
        {name === null ? (
          <>
            <h3 ref={heading} tabIndex={-1} className="min-w-0 truncate text-title-sm font-semibold text-ink outline-none" title={l.label} data-testid="chrome-link-label">{shown}</h3>
            <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setName(shown)} aria-label={`${t('settings.chrome.rename')} ${shown}`} data-testid="chrome-link-rename">
              <Pencil size={13} aria-hidden /> {t('settings.chrome.rename')}
            </Button>
          </>
        ) : (
          <form className="flex min-w-0 flex-1 items-center gap-2" onSubmit={(e) => void rename(e)}>
            <input
              className={`${inputCls} h-9 max-w-72 py-1`}
              aria-label={t('settings.chrome.nameLabel')}
              value={name}
              maxLength={60}
              autoFocus
              disabled={saving}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setName(null) } }}
              onBlur={() => void rename()}
              data-testid="chrome-link-name"
            />
          </form>
        )}
      </div>
      <p className="mt-0.5 ps-[1.125rem] text-meta text-muted">
        <span data-testid="chrome-link-state">{f.state}</span>
        {f.extras.length > 0 && <span data-testid="chrome-link-account">{` · ${f.extras.join(' · ')}`}</span>}
      </p>
      {/* not connected: what to do; inside the app, the one button that brings this profile back (its extension gone: the
          store page, then it links by itself; else the profile opens and links again). Either way the same link is
          renewed, its sites kept (docs/decisions/20261130-browser-relink-and-phone.md) */}
      {!f.connected && (
        <div className="mt-2 flex items-center gap-3 ps-[1.125rem]" data-testid="chrome-link-unreachable">
          <p className="min-w-0 flex-1 text-meta break-keep text-muted" data-testid="chrome-link-unreachable-hint">{f.fix}</p>
          {profile && onReopen && (
            <Button size="sm" variant="secondary" className="shrink-0" busy={connecting} disabled={anyConnecting || !!busy} onClick={onReopen} aria-label={`${profile.installed ? t('settings.chrome.openProfile') : t('settings.chrome.addAgain')} ${l.label}`} data-testid="chrome-link-reopen">
              {profile.installed ? t('settings.chrome.openProfile') : t('settings.chrome.addAgain')}
            </Button>
          )}
        </div>
      )}
      <div className="mt-4 space-y-4 rounded-xl md:border md:border-line md:p-4">
        {/* the one site choice; while "every profile" is on, "all" says it is that setting's (a profile still narrows to its list) */}
        <div>
          <label htmlFor={modeId} className="text-sm font-medium text-ink">{t('settings.chrome.siteMode')}</label>
          <select id={modeId} aria-describedby={`${modeId}-desc`} className={`${inputCls} mt-1 block h-9 w-full py-1 md:w-72`} value={mode} disabled={saving}
            onChange={(e) => void onPatch(l, siteModePatch(e.target.value as SiteMode, every))} data-testid="chrome-link-mode">
            {!every && <option value="ask">{t('settings.chrome.askEach')}</option>}
            {(allOffered || mode === 'all') && <option value="all">{t(every ? 'settings.chrome.modeAllEvery' : 'settings.chrome.modeAll')}</option>}
            <option value="listed">{t('settings.chrome.modeListed')}</option>
          </select>
          <p id={`${modeId}-desc`} className="mt-1 text-meta break-keep text-muted">{hint}</p>
        </div>
        {/* the profile's sites (what the AI uses without asking, or the only ones) */}
        {mode !== 'all' && (
          <div className="space-y-2" data-testid="chrome-link-sites">
            {l.sites.length ? (
              <ul className="flex flex-wrap gap-1.5" aria-label={t('settings.chrome.sitesLabel', { name: shown })}>
                {l.sites.map((s) => (
                  <li key={s} className="flex items-center gap-0.5 rounded-full border border-line bg-surface py-0.5 ps-2.5 pe-0.5 text-xs text-ink" data-testid="chrome-link-site">
                    <span className="break-all">{s}</span>
                    <IconButton compact className="p-0.5" label={`${t('settings.chrome.removeSite')} ${s}`} disabled={saving} onClick={() => void onPatch(l, { removeSite: s })} data-testid="chrome-link-site-remove">
                      <X size={12} aria-hidden />
                    </IconButton>
                  </li>
                ))}
              </ul>
            ) : mode === 'listed' ? (
              <p className="text-xs text-warn" data-testid="chrome-link-sites-none">{t('settings.chrome.sitesNoneOnly')}</p>
            ) : null}
            {adding || mode === 'listed' ? (
              <form className="flex items-start gap-2" onSubmit={(e) => void add(e)}>
                <div className="min-w-0 flex-1 md:max-w-80">
                  <input
                    className={inputCls}
                    aria-label={t('settings.chrome.addSite')}
                    aria-invalid={siteError || undefined}
                    placeholder="example.com"
                    value={site}
                    disabled={saving}
                    autoFocus={adding && mode !== 'listed'}
                    onChange={(e) => { setSite(e.target.value); setSiteError(false) }}
                    onKeyDown={(e) => { if (e.key === 'Escape' && !site) { e.preventDefault(); e.stopPropagation(); setAdding(false) } }}
                    data-testid="chrome-link-site-input"
                  />
                  {siteError && <p role="alert" className="mt-1 text-xs text-danger" data-testid="chrome-link-site-error">{t('settings.chrome.badSite')}</p>}
                </div>
                <Button type="submit" className="shrink-0" disabled={saving || !site.trim()} data-testid="chrome-link-site-add">{t('settings.chrome.addSite')}</Button>
              </form>
            ) : (
              <TextAction className="gap-1 text-xs" onClick={() => setAdding(true)} data-testid="chrome-link-site-open">
                <Plus size={12} aria-hidden /> {t('settings.chrome.addSite')}
              </TextAction>
            )}
          </div>
        )}
        {/* the AI may search this profile's history (search_browser_history; an older server says nothing) */}
        {l.history !== undefined && (
          <div className="flex items-start justify-between gap-4 border-t border-line pt-3" data-testid="chrome-link-history-place">
            <div className="min-w-0">
              <label htmlFor={`chrome-history-${l.id}`} className="text-sm font-medium text-ink">{t('settings.chrome.history')}</label>
              <p id={`chrome-history-${l.id}-desc`} className="mt-0.5 text-meta break-keep text-muted">{t('settings.chrome.historyDesc')}</p>
            </div>
            <Switch id={`chrome-history-${l.id}`} external describedBy={`chrome-history-${l.id}-desc`} checked={l.history} disabled={saving} label={t('settings.chrome.history')} onChange={(v) => void onPatch(l, { history: v })} testId="chrome-link-history" />
          </div>
        )}
      </div>
      {/* Disconnect: quiet destructive words at the bottom (no question: Connect again is one click in that profile) */}
      <div className="mt-3">
        <TextAction tone="danger" className="text-sm" disabled={!!busy} onClick={() => onDisconnect(l)} onKeyDown={noKeyRepeat} aria-label={`${t('settings.chrome.disconnect')} ${shown}`} data-testid="chrome-link-disconnect">
          {t('settings.chrome.disconnect')}
        </TextAction>
      </div>
    </div>
  )
}

/** The section with its reads: nothing at all when this server has no Chrome links (an older server: 404). */
export function ChromeLinkSettings() {
  const t = useT()
  const locale = useLocale()
  const [data, setData] = useState<ChromeLinkData | null>(null)
  const [absent, setAbsent] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const live = useRef(true)
  const offlineSince = useRef(new Map<string, number>())
  /** the links the rows show now (holdOnline compares a new read with them) */
  const shownLinks = useRef<ChromeLink[] | undefined>(undefined)
  const cp = desktop()?.chromeProfiles
  // the app's own setup for the person's AI apps (bridge chromeLocal)
  const localRow = useChromeLocal()
  const [profiles, setProfiles] = useState<DesktopBrowserProfile[] | null>(null)
  const [connecting, setConnecting] = useState<string | null>(null)
  /** profiles whose store page this page opened: connected by themselves as soon as the extension is in */
  const [waiting, setWaiting] = useState<ReadonlySet<string>>(() => new Set())
  const busyConnect = useRef(false)
  /** opened to link just now: "<browser>/<dir>" → when (dropped once linked or after LINKING_MS) */
  const [linking, setLinking] = useState<ReadonlyMap<string, number>>(() => new Map())
  const opened = (k: string) => setLinking((m) => new Map(m).set(k, Date.now()))
  const read = useCallback(async () => {
    // this computer's profiles (new ones show up by themselves): read with the links
    if (cp) void cp.list().then((ps) => { if (live.current) setProfiles(ps) }, () => { if (live.current) setProfiles([]) })
    try {
      const r = await api.call(API.chromeLinks)
      if (!live.current) return
      // a profile whose extension is reloading reads Connected for a few seconds more, not "Not reachable" (QA run 3b)
      const at = Date.now()
      const next = { ...r, links: holdOnline(shownLinks.current, r.links, offlineSince.current, at) }
      shownLinks.current = next.links
      setData(next)
      // Home's and the chat's setup guidance read the same count (store/chromeLinks.ts)
      useChromeLinks.getState().set(next.links.length)
      setNow(at)
    } catch (e) {
      // an older server without browser links: no section. Anything else (offline, a restart): what is shown stays, and
      // the next read tries again
      if (live.current && isApiError(e, 'not_found')) setAbsent(true)
    }
  }, [cp])
  useEffect(() => {
    live.current = true
    void read()
    const tick = () => { if (document.visibilityState === 'visible') void read() }
    const timer = window.setInterval(tick, CHROME_REFRESH_MS)
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      live.current = false
      window.clearInterval(timer)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [read])
  // a profile opened to link: the list read every few seconds until its link shows (or 30 s pass)
  useEffect(() => {
    if (!linking.size) return
    const timer = window.setInterval(() => {
      setLinking((m) => new Map([...m].filter(([, at]) => Date.now() - at < LINKING_MS)))
      if (document.visibilityState === 'visible') void read()
    }, WAIT_POLL_MS)
    return () => window.clearInterval(timer)
  }, [linking, read])
  // while a store page is open: this computer's profiles and the links every few seconds (no time limit: the person may
  // come back later; focus reads too)
  useEffect(() => {
    if (!cp || !waiting.size) return
    // the profiles and the links (the extension links itself in the background): read whether or not the window is in
    // front, so the row says Connected when the person comes back; in the background only while the app would still link
    // an install by itself (BACKGROUND_WAIT_MS), not for as long as Settings stays open
    const since = Date.now()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible' || Date.now() - since < BACKGROUND_WAIT_MS) void read() }, WAIT_POLL_MS)
    return () => window.clearInterval(timer)
  }, [cp, waiting, read])
  // A profile whose store page this page opened links by itself: its extension asks the app on install (docs/decisions/
  // 20261205-chrome-install-connects-itself.md), with no window of the app in front. Only an older extension, which
  // does not ask, is connected from here, once its extension has been there FALLBACK_MS without a link.
  const seenInstalled = useRef(new Map<string, number>())
  useEffect(() => {
    if (!cp || !waiting.size || !profiles || !data) return
    // linked for sure (the link its extension holds, or the one the app made for it), never by a name or an account
    const linked = profiles.filter((p) => waiting.has(profileKey(p)) && data.links.some((l) => (p.linkId && l.id === p.linkId) || (p.key && l.appProfile === p.key)))
    if (linked.length) setWaiting((w) => { const n = new Set(w); for (const p of linked) n.delete(profileKey(p)); return n })
    // never while another Connect runs (Connect all opens them one after the other): the next read tries again
    if (busyConnect.current || connecting) return
    const now = Date.now()
    for (const p of profiles) if (p.installed && waiting.has(profileKey(p)) && !seenInstalled.current.has(profileKey(p))) seenInstalled.current.set(profileKey(p), now)
    const arrived = profiles.find((p) => p.installed && waiting.has(profileKey(p)) && !linkOfProfile(p, data.links) && now - (seenInstalled.current.get(profileKey(p)) ?? now) >= FALLBACK_MS)
    if (!arrived) return
    busyConnect.current = true
    setWaiting((w) => { const n = new Set(w); n.delete(profileKey(arrived)); return n })
    setConnecting(profileKey(arrived))
    // a Connect that could not run says why, as the button's does (it used to end silently and leave "Connect")
    void cp.connect({ browser: arrived.browser, dir: arrived.dir }).then((r) => {
      if (r === 'pair') opened(profileKey(arrived))
      else if (r === 'failed') toast({ level: 'error', text: t('settings.chrome.openFailed') })
      else if (r === 'unavailable') toast({ level: 'error', text: t('settings.chrome.appCannotLink', { product: PRODUCT.displayName }), ms: 12_000 })
    }, () => {}).finally(() => {
      busyConnect.current = false
      setConnecting(null)
      window.setTimeout(() => void read(), 3000)
    })
  }, [cp, waiting, profiles, data, read, connecting, t])
  // an older server without browser links: only the row for the person's own AI apps (the app's, no server)
  if (absent) return localRow ? <section className="mb-8" data-testid="chrome-link-local-only"><ChromeLocalRow {...localRow} noBrowser={!!cp && profiles?.length === 0} /></section> : null
  const fail = (e: unknown) => toast({ level: 'error', text: errorText(e, locale, t('error.network')) })
  const onDisconnect = async (l: ChromeLink) => {
    setBusy(`unlink:${l.id}`)
    try {
      await api.call(API.chromeUnlink, { params: { id: l.id } })
      toast({ level: 'success', text: t('settings.chrome.disconnected', { label: l.label }) })
    } catch (e) {
      // gone already (disconnected in that browser): the list read below shows it
      if (!isApiError(e, 'not_found')) fail(e)
    } finally {
      setBusy(null)
      void read()
    }
  }
  const onPatch = async (l: ChromeLink, patch: ChromeLinkPatch): Promise<boolean> => {
    setBusy(l.id)
    try {
      const next = await api.call(API.chromeUpdateLink, { params: { id: l.id }, body: patch })
      setData((d) => (d ? { ...d, links: d.links.map((x) => (x.id === next.id ? { ...next, online: next.online || x.online } : x)) } : d))
      return true
    } catch (e) {
      if (isApiError(e, 'not_found')) void read()
      else fail(e)
      return false
    } finally {
      setBusy(null)
    }
  }
  const onAllProfiles = async (on: boolean) => {
    setBusy('all-profiles')
    try {
      const next = await api.call(API.chromeSetAllProfiles, { body: { on } })
      setData((d) => (d ? { ...d, allProfiles: next } : d))
    } catch (e) {
      fail(e)
    } finally {
      setBusy(null)
    }
  }
  const onConnectProfile = async (p: DesktopBrowserProfile) => {
    setConnecting(profileKey(p))
    try {
      const r = await cp!.connect({ browser: p.browser, dir: p.dir })
      if (r === 'pair') opened(profileKey(p))
      if (r === 'failed') toast({ level: 'error', text: t('settings.chrome.openFailed') })
      else if (r === 'unavailable') toast({ level: 'error', text: t('settings.chrome.appCannotLink', { product: PRODUCT.displayName }), ms: 12_000 })
      else if (r === 'store') {
        setWaiting((w) => new Set(w).add(profileKey(p)))
        toast({ level: 'info', text: t('settings.chrome.storeOpened', { product: PRODUCT.displayName }), ms: 10_000 })
      }
    } finally {
      setConnecting(null)
      // the link shows up as soon as the extension spent its code
      window.setTimeout(() => void read(), 3000)
    }
  }
  const onConnectAll = async (ps: DesktopBrowserProfile[]) => {
    setConnecting('all')
    try {
      // one after the other: each opens its browser profile (a browser takes a moment to open the next one); a profile
      // without the extension opens on its store page and connects by itself once it is added
      const stores: string[] = []
      for (const p of ps) {
        const r = await cp!.connect({ browser: p.browser, dir: p.dir }).catch(() => 'failed' as const)
        if (r === 'store') stores.push(profileKey(p))
        if (r === 'pair') opened(profileKey(p))
        await new Promise((r) => window.setTimeout(r, 1200))
      }
      if (stores.length) {
        setWaiting((w) => new Set([...w, ...stores]))
        toast({ level: 'info', text: t('settings.chrome.storesOpened', { n: stores.length }), ms: 12_000 })
      }
    } finally {
      setConnecting(null)
      window.setTimeout(() => void read(), 3000)
    }
  }
  return <ChromeLinkView data={data} inApp={isDesktop()} host={window.location.host} busy={busy} now={now} onDisconnect={(l) => void onDisconnect(l)} onPatch={onPatch} onAllProfiles={(on) => void onAllProfiles(on)} {...(localRow ? { local: localRow } : {})}
    {...(cp ? { profiles, connecting, waiting, linking: new Set(linking.keys()), onConnectProfile: (p: DesktopBrowserProfile) => void onConnectProfile(p), onConnectAll: (ps: DesktopBrowserProfile[]) => void onConnectAll(ps) } : {})} />
}
