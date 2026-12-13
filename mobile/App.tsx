import { StatusBar } from 'expo-status-bar'
import { NavigationBar } from 'expo-navigation-bar'
import { requireOptionalNativeModule } from 'expo'
import * as Application from 'expo-application'
import Constants from 'expo-constants'
import * as Crypto from 'expo-crypto'
import * as WebBrowser from 'expo-web-browser'
import { getLocales } from 'expo-localization'
import { createContext, useCallback, useContext, useEffect, useRef, useState, type ComponentRef, type ComponentType, type RefAttributes, type ReactNode } from 'react'
import { AccessibilityInfo, ActivityIndicator, Alert, Appearance, AppState, BackHandler, PermissionsAndroid, findNodeHandle, Keyboard, KeyboardAvoidingView, Linking, Platform, Pressable, ScrollView, Share, StyleSheet, Text, TextInput, TurboModuleRegistry, View, type TurboModule } from 'react-native'
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context'
import { WebView as NativeWebView, type WebViewProps } from 'react-native-webview'
import { dictationEventScript, shareEventScript, documentId, documentScript, FileTransfers, loadStartFences, MobileReceiver, readNewDocument, replyScript, sameDocumentScript, StuckLoad, stillStuck, type PageNav } from './src/bridge'
import { backAction, nativeGateLost, openScript, START_TAB_SCRIPT, swipeGate } from './src/nav'
import { clearDownloadCache, fileTransferIO } from './src/files'
import { PhoneDictation, type DictationNative } from './src/dictation'
import { PhotoPicks } from './src/photos'
import { httpFailure, probeAnswer, Reconnect } from './src/reconnect'
import { SheetGate } from './src/sheet'
import { clearPickCache, photoPickIO } from './src/photo-io'
import { ShareInbox } from './src/share-in'
import { clearShareCache, shareInIO, tidyAppGroup } from './src/share-in-io'
import { APPEARANCE_CAPABILITY, LANGUAGE_CAPABILITY, type PageLocale, BADGE_CAPABILITY, CHANGE_TEAM_CAPABILITY, DICTATION_CAPABILITY, GOOGLE_SIGNIN_CAPABILITY, googleSignInReturn, readGoogleSignInReturn, MOBILE_CAPABILITIES, NAV_CAPABILITY, PHOTO_PICK_CAPABILITY, PUSH_CAPABILITY, PUSH_LABEL_CAPABILITY, PUSH_PERMISSION_CAPABILITY, PUSH_REGISTERED_CAPABILITY, SHARE_IN_CAPABILITY, SHARE_TEXT_CAPABILITY, googleOAuthUrl, navigationDecision, offersPasskey, PASSKEY_CAPABILITY, sameTeam, type MobileConfig, PUSH_SYNC_CAPABILITY, PUSH_CLEAR_CAPABILITY } from './src/protocol'
import { accentInk, installGuide, mobileProduct, mobileService } from './src/product'
import { appBadge, devicePushToken, devices, forgetDelivered, labels, notificationPermission, onNotificationTap, openAppSettings, pushSyncNative, quietForeground } from './src/push'
import { takesClear, takesSync } from './src/badge'
import { DARK, LIGHT, frame, insetScript, isDark, padding, pageInsets, type Insets, type Padding, type Palette } from './src/look'
import { currentDevice, leaveTeam, rememberDevice, startRemovals } from './src/device'
import { fill, inputError, offlineError, stringsFor, type Strings } from './src/strings'
import { checkTeam, leftSessions, pageLanguageOf, readTeamInput, rememberPageLanguage, rememberSelfPadded, savedTeam, savedTeamSince, saveTeamUrl, selfPaddedTeam } from './src/team'
import { moveSecureItems } from './src/secure'
import { LinkGate, isPageEntry, readAppLink, type LinkOffer, type TeamInputOk } from './src/team-link'
import { ReinstallSignOut, reinstallDone, wasReinstalled } from './src/install'
import { reinstallDeps } from './src/files'
import type { TeamAddress } from './src/address'
import { hostLineNow } from './src/team-link'
import { readSessionCheck, sessionCheckScript } from './src/session-check'
import { LeaveAsk, OneSwitch, ended, oweForSwitch, owesSignOut, signedOut } from './src/leave'

const product = mobileProduct(Constants.expoConfig?.extra?.teamAxEdition)
/** the hosted team domain (bare names) and the install guide link of ③, from the edition (app.config.ts) */
const service = mobileService(Constants.expoConfig?.extra?.teamAxService, Constants.expoConfig?.extra?.teamAxService)
const VERSION = Constants.expoConfig?.version ?? '1.0.0'
/** the installed build (CFBundleVersion / versionCode): Settings › About shows it next to VERSION (QA TC-8071) */
const BUILD = Application.nativeBuildVersion
const language = getLocales()[0]?.languageCode
/** The words of the app's own screens: the page's language once the team's page said (language-v1, kept for the team),
 * the phone's before (App). */
const Words = createContext<Strings>(stringsFor(language))
/** ③'s "install it yourself" page: the repository's guide, which links no paid plan (App Review 3.1.1, Google Play
 * payments); phones have no "create a team" button for the same reason */
const INSTALL_GUIDE = installGuide(service.repository, language?.toLowerCase().startsWith('ko') ?? false)
/** Links that open the app: `<scheme>://open?url=…` and the hosted team domain's invite and team links (universal
 * links, app links). Every one goes through screen ④ (LinkAsk) before anything is fetched. */
const LINKS = { teamDomain: service.teamDomain, loopbackHttp: false, scheme: product.scheme, universal: !!service.teamDomain }
/** The host to show for a team address: punycode with its port, as the app connected to it (never Unicode). */
const hostOf = (origin: string) => { try { return new URL(origin).host } catch { return origin } }
quietForeground()
/** share-in-v1: what another app shared to this one (src/share-in.ts), for the app's whole run: it waits across team
 * pages, a sign-in and a team change until a signed-in page takes it. */
const shares = new ShareInbox(shareInIO())
/** The address expo-sharing opens the app with after a share (`<scheme>://expo-sharing`, both platforms). */
const isShareLink = (url: string | null | undefined) => !!url && url.toLowerCase().startsWith(`${product.scheme.toLowerCase()}://expo-sharing`)
type WebHandle = { goBack(): void; reload(): void; injectJavaScript(script: string): void; clearCache?(includeDiskFiles: boolean): void }
// WebView 14's public component declaration omits the forwarded ref; native implementations expose these methods.
const WebView = NativeWebView as unknown as ComponentType<WebViewProps & RefAttributes<WebHandle>>
/** iPhone: the app's own module (modules/edge-swipe) that turns the page's edge swipe on and off while WebKit keeps its
 * pictures of earlier screens (src/nav.ts swipeGate); null on Android and in a build without it. */
interface EdgeSwipeModule { setEnabled(enabled: boolean): Promise<number> }
const edgeSwipe = Platform.OS === 'ios' ? requireOptionalNativeModule<EdgeSwipeModule>('EdgeSwipe') : null
/** The app's own module (modules/dictation) that turns voice input into words on the phone (dictation-v1,
 * src/dictation.ts); null in a build without it (the team server transcribes then). iPhone: the page's samples go in.
 * Android (1.0.10): the phone's recognizer opens the microphone itself, so the app asks for it before a recording (the
 * same permission the page's own recording asks for); a refusal is a recording that did not start (the page's own
 * recording then asks again and shows its blocked-mic note). */
const dictationModule = requireOptionalNativeModule<DictationNative>('Dictation')
const dictationNative: DictationNative | null = !dictationModule ? null : Platform.OS !== 'android' ? dictationModule : {
  check: l => dictationModule.check(l), install: (n, l) => dictationModule.install(n, l),
  start: async (n, l) => (await PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.RECORD_AUDIO).catch(() => null)) === PermissionsAndroid.RESULTS.GRANTED && dictationModule.start(n, l),
  push: () => {}, stop: n => dictationModule.stop(n), cancel: n => dictationModule.cancel(n),
  addListener: (e, cb) => dictationModule.addListener(e, cb),
}
/** Android: the app's own module (modules/web-passkey) that turns WebAuthn on for the team page's WebView (passkey-v1,
 * the admin step-up); null on the iPhone (WKWebView needs only the entitlement) and in a build without it. */
interface WebPasskeyModule { supported(): boolean; enable(): Promise<{ on: number; turnedOn: number }> }
const webPasskey = Platform.OS === 'android' ? requireOptionalNativeModule<WebPasskeyModule>('WebPasskey') : null
/** passkey-v1 for the team at `origin` (src/protocol.ts offersPasskey) */
const passkeyFor = (origin: string): boolean => {
  let webAuthn = false
  try { webAuthn = !!webPasskey?.supported() } catch { /* none */ }
  return offersPasskey({ platform: Platform.OS === 'ios' ? 'ios' : 'android', osVersion: Platform.Version, webAuthn, origin, teamDomain: service.teamDomain })
}
/** The colours around the page: the page's look once it said (appearance-v1), the phone's before. */
const Look = createContext<Palette>(LIGHT)
type PageLook = { dark: boolean; system: boolean }
/** iOS: the status bar text is the system's default style, which follows the look of the app's windows. In the simulator
 * (iOS 26) React Native's StatusBar style kept the look of the launch and did not follow later changes, so iOS gets no
 * StatusBar style: a page with a theme of its own sets that look on the app's windows, a page that follows the phone
 * (and every native screen) leaves the windows to the phone, so a change of the phone's look still reaches the page. */
function windowLook(page: PageLook | null) {
  if (Platform.OS === 'ios') Appearance.setColorScheme(!page || page.system ? 'unspecified' : page.dark ? 'dark' : 'light')
}
/** The phone's look, read from the OS each time it may have changed: on mount, when the app comes back and when the OS
 * says so. React Native's useColorScheme keeps a cached value that only the OS's change event updates, and Android
 * sends none to an activity created again after BACK, so the bands around an older team's page kept the old look. */
interface AppearanceModule extends TurboModule { getColorScheme(): string | null }
const NativeAppearance = TurboModuleRegistry.get<AppearanceModule>('Appearance')
/** React Native's networking module: on Android its cookie jar is the WebView's CookieManager (clearCookies removes the
 * WebView's cookies too); on iOS it is the shared cookie storage the WebView copies from (sharedCookiesEnabled). */
interface NetworkingModule extends TurboModule { clearCookies(callback: (ok: boolean) => void): void }
const NativeNetworking = TurboModuleRegistry.get<NetworkingModule>('Networking')
/** Every cookie the WebView holds goes (the phone is in one team at a time; called before the next team's page loads). */
function clearWebCookies(): Promise<void> {
  return new Promise(resolve => {
    const timer = setTimeout(resolve, 2000)
    const done = () => { clearTimeout(timer); resolve() }
    try { if (NativeNetworking) NativeNetworking.clearCookies(done); else done() } catch { done() }
  })
}
/** Asks the page of the team being left to sign out (TeamWeb); the server's status, 0 without an answer. */
type Leaving = (origin: string) => Promise<number>
/** How long the app reads the saved team again while on screen before it shows Try again. */
const RETRY_FOR_MS = 30_000
const osScheme = (): string | null => { try { return NativeAppearance?.getColorScheme() ?? Appearance.getColorScheme() ?? null } catch { return Appearance.getColorScheme() ?? null } }
function usePhoneScheme(): string | null {
  const [scheme, setScheme] = useState(osScheme)
  useEffect(() => {
    const read = () => setScheme(osScheme())
    read()
    const change = Appearance.addChangeListener(read)
    const active = AppState.addEventListener('change', state => { if (state === 'active') read() })
    return () => { change.remove(); active.remove() }
  }, [])
  return scheme
}
/** Android draws edge to edge (target SDK 36), so the window no longer shrinks for the keyboard: a screen lifts itself
 * by the keyboard's height (React Native reports it without the navigation bar under it). 0 on iOS. */
function useAndroidKeyboard(): number {
  const [keyboard, setKeyboard] = useState(0)
  useEffect(() => {
    if (Platform.OS !== 'android') return
    const show = Keyboard.addListener('keyboardDidShow', e => setKeyboard(e.endCoordinates.height))
    const hide = Keyboard.addListener('keyboardDidHide', () => setKeyboard(0))
    return () => { show.remove(); hide.remove() }
  }, [])
  return keyboard
}
/** The bridge's config on the page; `document`: the page's document id with it (src/bridge.ts documentScript), when
 * the bridge is installed on a new document (not a session reset's new config). */
const bootstrap = (config: MobileConfig, ready = false, document?: string) => `if(window.top===window.self){${document ? documentScript(document) : ''}Object.defineProperty(window,'mycelMobile',{value:Object.freeze(${JSON.stringify(config)}),configurable:true});${ready ? "window.dispatchEvent(new Event('mycel:mobile-ready'));" : ''}}true;`

export default function App() {
  // undefined: not read yet; 'unreadable': the phone's storage did not answer (locked, a keystore error): read again,
  // never "no team" (docs/AGENTS/plan/20261201-1140-mobile-keeps-team.md); null: surely no team (first run)
  const [team, setTeam] = useState<TeamAddress | null | undefined | 'unreadable'>()
  // the saved team was still unreadable after RETRY_FOR_MS on screen: a Try again screen (never "Join your team")
  const [stuck, setStuck] = useState(false), readAgain = useRef<() => void>(() => {})
  // "Use a different team" on that screen: the Join box over it; the saved team stays until another team is connected
  const [choosing, setChoosing] = useState(false), decideWith = useRef<(origin: string) => void>(() => {})
  // the page's language (language-v1): the native screens use it; null until this team's page said (then the phone's)
  const [pageLanguage, setPageLanguage] = useState<PageLocale | null>(null)
  const t = stringsFor(pageLanguage ?? language), words = useRef(t)
  words.current = t
  // the first-run box over the team that is still connected ("다른 팀에 연결"): the team stays until another one answered
  // and the person said yes
  const [adding, setAdding] = useState(false)
  // screen ④: a link from outside waits for the person's yes (nothing is fetched before it)
  const gate = useRef(new LinkGate()), [link, setLink] = useState<LinkOffer | null>(null), linkRef = useRef<LinkOffer | null>(null)
  linkRef.current = link
  // the team this phone is in, for a link to one of its pages: undefined until the saved team is surely read
  const teamNow = useRef<string | null | undefined>(undefined)
  teamNow.current = team === undefined || team === 'unreadable' ? undefined : team?.origin ?? null
  // a page link that came before the saved team was read (the link started the app): decided once it is
  const pagePending = useRef<TeamInputOk | null>(null)
  /** A link to a page of a team (a room, a file a teammate sent: src/team-link.ts APP_PAGE_LINKS): on the team this
   * phone is in it opens there at once, nothing to connect. Another team's page opens in the browser as before, so the
   * phone never leaves its team for a link (④ would only offer to switch); with no team yet, ④ offers to connect. */
  const pageLink = (p: TeamInputOk) => {
    if (teamNow.current === p.origin) { setOpened(o => ({ path: p.entryPath, n: (o?.n ?? 0) + 1 })); return }
    if (teamNow.current) { inBrowser(p.origin + p.entryPath); return }
    setLink(gate.current.put(p))
  }
  /** an https link the app was handed but does not open itself: the browser's in-app tab (it never hands the link back) */
  const inBrowser = (url: string) => { void WebBrowser.openBrowserAsync(url).catch(() => Alert.alert(product.name, words.current.browserFailed)) }
  useEffect(() => {
    const take = (url: string | null | undefined) => {
      if (!url) return
      // a share from another app's share sheet: its items, not a team link
      if (isShareLink(url)) { void shares.ingest(); return }
      const p = readAppLink(url, LINKS)
      // an https link the system handed to the app that is none of the pages it opens (a crafted path the filters
      // matched): the browser, never nothing
      if (!p) { if (/^https:\/\//i.test(url)) inBrowser(url); return }
      if (!p.ok) { Alert.alert(product.name, words.current.linkBad); return }
      if (isPageEntry(p.entryPath)) {
        if (teamNow.current === undefined) { pagePending.current = p; return }
        pageLink(p)
        return
      }
      // an invite or a team link after a page link that still waits for the saved team: the newer one counts
      pagePending.current = null
      setLink(gate.current.put(p))
    }
    void Linking.getInitialURL().then(take, () => {})
    const sub = Linking.addEventListener('url', e => take(e.url))
    return () => sub.remove()
  }, [])
  // A tapped notification's path on the current team, with a counter so the same path can be opened twice.
  const [opened, setOpened] = useState<{ path: string; n: number } | null>(null)
  // the saved team is read: a page link that waited for it opens there, or asks on ④ for another team
  useEffect(() => {
    if (teamNow.current === undefined || !pagePending.current) return
    const p = pagePending.current
    pagePending.current = null
    pageLink(p)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [team])
  const since = useRef(Date.now()), hasTeam = useRef(false), device = useRef<string | null>(null), padsAtLaunch = useRef<string | null>(null)
  // deleted and installed again: the team address (keychain) is still there, the session the WebView kept is ended once
  // (one object for the whole launch, so switching teams and back never signs out again)
  const signOut = useRef<ReinstallSignOut | null>(null)
  // a team this phone left while its server did not confirm the sign-out: its first page signs out (and clears) first
  const owed = useRef<ReinstallSignOut | null>(null), leaving = useRef<Leaving | null>(null)
  const owedSignOut = async (origin: string) => {
    owed.current = await owesSignOut(leftSessions, origin).catch(() => false)
      ? new ReinstallSignOut(origin, () => signedOut(leftSessions, origin), () => Crypto.randomUUID(), true) : null
  }
  // the page's look (appearance-v1): status bar text and the native screens follow it; null until a page said
  const [page, setPage] = useState<PageLook | null>(null)
  const dark = isDark(page?.dark ?? null, usePhoneScheme())
  useEffect(() => windowLook(page), [page])
  useEffect(() => {
    try { clearDownloadCache() } catch { /* a later operation reports an inaccessible cache */ }
    // copies of picked photos a closed app never handed over (src/photo-io.ts)
    clearPickCache()
    // a share no page took before the app was closed; then what was shared to start the app this time (src/share-in.ts)
    clearShareCache()
    void shares.ingest().finally(tidyAppGroup)
    // back to the app: a share may have come meanwhile (the iPhone extension opens the app; Android may only resume it)
    const shareCheck = AppState.addEventListener('change', state => { if (state === 'active') void shares.ingest() })
    let off = () => {}, stopped = false, reading = false, decided = false, onScreenSince = 0
    let retry: ReturnType<typeof setTimeout> | null = null
    // Only a sure read decides: a team, or surely none. A read that failed (iOS started the closed app in the background
    // for a silent sync while the phone is locked; a keystore error) is read again: at every return to the screen, and
    // every 2 s while on screen; after RETRY_FOR_MS on screen a Try again screen. Nothing below runs before a sure read.
    const read = async () => {
      if (stopped || decided || reading) return
      reading = true
      if (retry) { clearTimeout(retry); retry = null }
      try {
        // iPhone, once: the items written before this build move to "readable after the first unlock", before anything
        // else writes them (src/secure.ts; tried again at the next launch when it could not finish)
        await moveSecureItems().catch(() => false)
        const saved = await savedTeam()
        // stopped, or the person connected another team meanwhile (decideWith)
        if (stopped || decided) return
        if (saved.kind === 'unreadable') {
          setTeam(t => t === undefined ? 'unreadable' : t)
          if (AppState.currentState === 'active') {
            if (!onScreenSince) onScreenSince = Date.now()
            if (Date.now() - onScreenSince >= RETRY_FOR_MS) setStuck(true)
            else retry = setTimeout(() => void read(), 2000)
          }
          return
        }
        decided = true; foreground.remove()
        await launch(saved.kind === 'team' ? saved.origin : null)
      } finally { reading = false }
    }
    readAgain.current = () => { setStuck(false); onScreenSince = 0; void read() }
    // the person connected another team from the Join box over the unreadable screen: that team is the sure answer
    decideWith.current = origin => {
      if (decided) return
      decided = true; foreground.remove(); if (retry) { clearTimeout(retry); retry = null }
      void launch(origin)
    }
    const foreground = AppState.addEventListener('change', state => { if (state === 'active') { onScreenSince = 0; void read() } })
    const launch = (origin: string | null) => Promise.all([savedTeamSince(), selfPaddedTeam()]).then(async ([chosen, pads]) => {
      since.current = chosen; hasTeam.current = !!origin; padsAtLaunch.current = pads
      const deps = reinstallDeps()
      const reinstalled = await wasReinstalled(deps, { ios: Platform.OS === 'ios', hasTeam: !!origin }).catch(() => false)
      // the keychain outlived the deleted app: its notification extension names nobody until this install registers
      if (reinstalled) await labels?.forget().catch(() => {})
      if (reinstalled && origin) signOut.current = new ReinstallSignOut(origin, () => reinstallDone(deps), () => Crypto.randomUUID())
      // removals owed to teams left while their server could not be reached, after the device of a team the app was
      // leaving when it stopped (saved: the new team) joins them; one after the other, never beside another run
      void startRemovals(devices, origin).catch(() => {})
      let deviceRead = true
      device.current = origin ? (await currentDevice(devices, origin).catch(() => { deviceRead = false; return null }))?.deviceId ?? null : null
      // what the extension may use belongs to this team and this device, or it goes (not when the device could not be read)
      if (deviceRead) await labels?.tidy(origin, device.current).catch(() => {})
      if (origin) await owedSignOut(origin)
      if (origin) setPageLanguage(await pageLanguageOf(origin))
      // a team connected meanwhile (decideWith) keeps the address it opened at (a link's page)
      setTeam(t => origin === null ? null : t && t !== 'unreadable' && t.origin === origin ? t : { origin, entryPath: '/' })
      off = onNotificationTap(() => since.current, () => device.current, path => { if (hasTeam.current) setOpened(o => ({ path, n: (o?.n ?? 0) + 1 })) })
    })
    void read()
    return () => { stopped = true; if (retry) clearTimeout(retry); foreground.remove(); off(); shareCheck.remove() }
  }, [])
  /** Leave the team on this phone: notifications stop, the phone is removed from the team (now, or at a later start if
   * that server cannot be reached), and it is signed out of it (QA TC-369: the WebView kept the session, and switching
   * back opened the team signed in). Only after the person chose another team that answered and it was saved. */
  async function leave(origin: string) {
    device.current = null; forgetDelivered()
    // the notification extension stops asking the team left for names
    await labels?.forget().catch(() => {})
    void leaveTeam(devices, origin).catch(() => {})
    // owed already (connect): a sign-out that gets no answer (the server, or no page on the cannot-reach screen) is done
    // at the next visit to that team; its page clears its storage and posts the sign-out with its own session
    const status = await (leaving.current?.(origin) ?? Promise.resolve(0)).catch(() => 0)
    if (ended(status)) await signedOut(leftSessions, origin).catch(() => {})
    // with or without the server: no session cookie stays on the phone (Android: React Native exposes no CookieManager
    // flush; the WebView writes it to disk soon after, and the owed sign-out covers a phone stopped before that)
    await clearWebCookies()
  }
  // one function for the box's [{old}(으)로 돌아가기]: Android back's handler is registered once, not on every render
  const closeAdding = useCallback(() => setAdding(false), [])
  // one switch at a time: the sign-out of the team left can take seconds. false: another switch is still running (the
  // screen that asked stays open and says so; nothing was saved or left)
  const switching = useRef(new OneSwitch())
  function connect(address: TeamAddress): Promise<boolean> {
    return switching.current.run(async () => {
      const old = team && team !== 'unreadable' && team.origin !== address.origin ? team.origin : null
      // the sign-out is owed before the new team is saved: an app stopped in between still signs out at the next visit
      const undo = old ? await oweForSwitch(leftSessions, old).catch(() => null) : null
      // the new team is saved first: if that fails (an address the store refuses), the phone is still in the old team
      // and only what this switch owed is taken back (an earlier switch's owed sign-out stays)
      try { await saveTeamUrl(address.origin) } catch (e) { await undo?.().catch(() => {}); throw e }
      // connected from the Join box over a saved team that could not be read: the launch goes on with this team
      if (team === undefined || team === 'unreadable') decideWith.current(address.origin)
      since.current = Date.now(); hasTeam.current = true
      if (old) await leave(old)
      await owedSignOut(address.origin)
      // the new team's page starts at the link's page (TeamWeb's first address)
      // another team's own screens: its page's language once it said, the phone's until then
      setPageLanguage(await pageLanguageOf(address.origin).catch(() => null))
      setOpened(null); setPage(null); setAdding(false); setChoosing(false); setTeam(address)
    })
  }
  // Android: the status bar icons and the three-button bar's contrast scrim follow the look (React Native set the scrim
  // once, from the phone's look at launch)
  return <SafeAreaProvider><Words.Provider value={t}><Look.Provider value={dark ? DARK : LIGHT}>{Platform.OS === 'android' && <><StatusBar style={dark ? 'light' : 'dark'} /><NavigationBar style={dark ? 'light' : 'dark'} /></>}
    {team === undefined || team === 'unreadable' ? choosing
      // nothing is deleted here: the saved team is replaced only when another team answered and was saved (connect)
      ? <Setup current={null} onDone={connect} onBack={() => { setChoosing(false); readAgain.current() }} />
      : <Center>{stuck ? <SavedTeamStuck onRetry={() => readAgain.current()} onOther={() => setChoosing(true)} /> : <ActivityIndicator color={product.accent} />}</Center>
      : team === null ? <Setup current={null} onDone={connect} />
      : <>
        <TeamWeb key={team.origin} address={team} hidden={adding || !!link} pads={padsAtLaunch.current === team.origin} signOut={owed.current?.origin === team.origin ? owed.current : signOut.current} leaving={leaving} opened={opened} onDevice={id => { device.current = id }} onAppearance={look => setPage(p => p?.dark === look.dark && p.system === look.system ? p : look)}
          onLanguage={setPageLanguage}
          onChangeTeam={() => setAdding(true)} />
        {adding && <View style={StyleSheet.absoluteFill}><Setup current={team.origin} onBack={closeAdding}
          // the same team again: its page opens there (a link's join page, or its start)
          onSame={address => { setAdding(false); setOpened(o => ({ path: address.entryPath, n: (o?.n ?? 0) + 1 })) }}
          onDone={connect} /></View>}
      </>}
    {team !== undefined && team !== 'unreadable' && link && <View style={StyleSheet.absoluteFill}><LinkAsk key={link.id} offer={link} gate={gate.current} current={team?.origin ?? null}
      // an answer counts only while its link is still the one on screen (a newer link replaced it otherwise; a link that
      // came while this one's switch waited stays open after it)
      onClose={() => { if (linkRef.current?.id === link.id) setLink(null) }}
      onSame={path => { if (linkRef.current?.id !== link.id) return; setLink(null); setAdding(false); setOpened(o => ({ path, n: (o?.n ?? 0) + 1 })) }}
      onDone={async address => { if (linkRef.current?.id !== link.id) return false; const ok = await connect(address); if (ok) setLink(l => l?.id === link.id ? null : l); return ok }} /></View>}
  </Look.Provider></Words.Provider></SafeAreaProvider>
}
// Insets as explicit padding on every native screen: with edge-to-edge (Android, targetSdk 36) the app draws under the
// status bar and the gesture bar, and buttons must stay clear of both.
function Center({ children }: { children: ReactNode }) {
  const i = useSafeAreaInsets(), c = useContext(Look)
  return <View style={[s.fill, s.center, { backgroundColor: c.canvas, paddingTop: i.top + 24, paddingBottom: i.bottom + 24, paddingLeft: i.left + 24, paddingRight: i.right + 24 }]}>{children}</View>
}
/** The saved team could not be read for a while (src/team-store.ts 'unreadable'): never "Join your team"; the app keeps
 * reading it at every return to the screen, and Try again reads it now. */
function SavedTeamStuck({ onRetry, onOther }: { onRetry: () => void; onOther: () => void }) {
  const c = useContext(Look), t = useContext(Words)
  return <>
    <Text style={[s.title, s.centerText, { color: c.ink }]} accessibilityRole="header" testID="saved-team-unreadable">{t.savedTeamTitle}</Text>
    <Text style={[s.hint, s.centerText, { color: c.muted }]}>{t.savedTeamHint}</Text>
    <Pressable style={s.button} onPress={onRetry} testID="saved-team-retry" accessibilityRole="button"><Text style={s.buttonText}>{t.retry}</Text></Pressable>
    <Pressable style={s.link} onPress={onOther} testID="saved-team-other" accessibilityRole="button"><Text style={[s.linkText, { color: c.ink }]}>{t.savedTeamOther}</Text></Pressable>
  </>
}
/** A sleeping free trial team is starting while it is added (about a minute): a calm wait, not an error; the add goes
 * on by itself when it answers (src/team-check.ts, QA wake gap 1). */
function WakingNote() {
  const c = useContext(Look), t = useContext(Words)
  return <View style={s.waking} accessibilityRole="progressbar" accessibilityLiveRegion="polite" testID="team-waking">
    <View style={s.wakingRow}><ActivityIndicator color={c.muted} /><Text style={[s.wakingTitle, { color: c.ink }]}>{t.waking}</Text></View>
    <Text style={[s.hint, { color: c.muted }]}>{t.wakingDetail}</Text>
  </View>
}
/** A question before connecting: an address the hosted service does not run (once, on the first connect), a renamed
 * team, or leaving the team this phone is in. [취소] has the focus. */
type Ask = { kind: 'outside' | 'renamed' | 'switch'; address: TeamAddress; host: string; hosted: boolean }
/**
 * The first-run screen: ① one box for an invite link, a team link, an address or a pasted message; ② no address; ③ no
 * team yet (docs/DECISIONS.md "First run: one box"). `current`: the team this phone is in, while another is being added
 * over it ([{team}(으)로 돌아가기]); it is left only when the new address answered and the person said yes.
 */
function Setup({ current, onDone, onBack, onSame }: { current: string | null; onDone: (address: TeamAddress) => Promise<boolean>; onBack?: () => void; onSame?: (address: TeamAddress) => void }) {
  const t = useContext(Words)
  const [value, setValue] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState(''), [waking, setWaking] = useState(false)
  const [view, setView] = useState<'main' | 'unknown' | 'none'>('main'), [ask, setAsk] = useState<Ask | null>(null)
  const cancelRef = useRef<ComponentRef<typeof Pressable>>(null)
  // the wait for a starting team can be cancelled (it lasts up to 3 minutes): the box is free again at once
  const stop = useRef<AbortController | null>(null)
  function cancelWake() { stop.current?.abort(); stop.current = null; setWaking(false); setBusy(false) }
  async function submit() {
    if (busy) return
    const r = readTeamInput(value, service.teamDomain)
    if (!r.ok) { setError(inputError(t, r.error)); return }
    if (current === r.origin) { onSame?.({ origin: r.origin, entryPath: r.entryPath }); return }
    setBusy(true); setError(''); setAsk(null)
    const mine = stop.current = new AbortController()
    try {
      // the name is checked only here, on the button, and only under the team domain
      // a sleeping trial team: "Resuming your team…" while it starts, then on by itself (QA wake gap 1)
      const c = await checkTeam(r.origin, service.teamDomain, () => setWaking(true), mine.signal)
      // cancelled meanwhile: nothing more (a later try has its own)
      if (mine.signal.aborted) return
      setWaking(false)
      if (!c.ok) {
        setError(c.reason === 'unknown' ? fill(t.teamUnknown, { name: r.name ?? r.host }) : c.reason === 'suspended' ? t.suspended : c.reason === 'notTeam' ? t.notTeam : c.reason === 'wakeTimeout' ? t.wakeTimeout : t.unreachableSetup)
        return
      }
      const address = { origin: c.origin, entryPath: r.entryPath }
      if (current === c.origin) { onSame?.(address); return }
      // a build without a hosted service has nothing to compare with: no "not run by" question there
      const hosted = c.renamed || r.hosted || !service.teamDomain
      if (current) setAsk({ kind: 'switch', address, host: hostOf(c.origin), hosted })
      else if (c.renamed) setAsk({ kind: 'renamed', address, host: hostOf(c.origin), hosted })
      else if (!hosted) setAsk({ kind: 'outside', address, host: hostOf(c.origin), hosted })
      else if (!await onDone(address)) setError(t.stillSwitching)
    } catch { if (!mine.signal.aborted) setError(t.saveFailed) }
    finally { if (!mine.signal.aborted) { setBusy(false); setWaking(false) } if (stop.current === mine) stop.current = null }
  }
  async function yes(a: Ask) {
    setBusy(true)
    // another switch still running: the question stays, so [Switch] can be tapped again
    try { if (!await onDone(a.address)) setError(t.stillSwitching) } catch { setError(t.saveFailed); setAsk(null) } finally { setBusy(false) }
  }
  // screen readers start on [취소] (the safe answer)
  useEffect(() => {
    if (!ask) return
    const id = setTimeout(() => { const n = cancelRef.current && findNodeHandle(cancelRef.current); if (n) AccessibilityInfo.setAccessibilityFocus(n) }, 300)
    return () => clearTimeout(id)
  }, [ask])
  // Android back: the question, then ② / ③, then back to the team this phone is in
  useEffect(() => {
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      // a switch under way (the old team's sign-out): back would cancel nothing
      if (busy) return true
      if (ask) { setAsk(null); return true }
      if (view !== 'main') { setView('main'); return true }
      if (onBack) { onBack(); return true }
      return false
    })
    return () => sub.remove()
  }, [ask, view, onBack, busy])
  // iOS: KeyboardAvoidingView; Android: the form is lifted by the keyboard (it covered the Connect button)
  const i = useSafeAreaInsets(), c = useContext(Look), keyboard = useAndroidKeyboard()
  const back = (label: string, onPress: () => void, testID: string, primary = false) =>
    <Pressable style={primary ? s.button : s.secondary} onPress={onPress} testID={testID} accessibilityRole="button">
      <Text style={primary ? s.buttonText : [s.secondaryText, { color: c.ink, borderColor: c.field }]}>{label}</Text>
    </Pressable>
  const body = view === 'unknown'
    ? <View testID="no-address-view">
      <Text style={[s.title, { color: c.ink }]} accessibilityRole="header">{t.noAddress}</Text>
      {[t.noAddressPaste, t.noAddressDevice, t.noAddressAsk].map((line, n) => <View key={n} style={s.step}><Text style={[s.stepNo, { color: c.muted }]}>{n + 1}.</Text><Text style={[s.stepText, { color: c.ink }]}>{line}</Text></View>)}
      {back(t.back, () => setView('main'), 'view-back')}
    </View>
    : view === 'none'
    ? <View testID="no-team-view">
      <Text style={[s.title, { color: c.ink }]} accessibilityRole="header">{t.noTeam}</Text>
      <Text style={[s.hint, { color: c.muted }]}>{t.noTeamBody}</Text>
      {/* no "create a team" here: it leads to a paid plan outside the app (App Review 3.1.1, Google Play payments) */}
      {INSTALL_GUIDE && back(`${t.noTeamDocs} ↗`, () => { void WebBrowser.openBrowserAsync(INSTALL_GUIDE).catch(() => Alert.alert(product.name, t.browserFailed)) }, 'install-docs')}
      {back(t.noTeamEnter, () => setView('main'), 'view-back', true)}
    </View>
    : <View>
      <Text style={[s.title, { color: c.ink }]} accessibilityRole="header">{t.setupTitle}</Text><Text style={[s.hint, { color: c.muted }]}>{t.setupHint}</Text>
      <TextInput style={[s.input, { borderColor: c.field, backgroundColor: c.surface, color: c.ink }]} value={value} onChangeText={v => { setValue(v); if (ask) setAsk(null) }} placeholder={t.setupPlaceholder} placeholderTextColor={c.field}
        autoCapitalize="none" autoCorrect={false} keyboardAppearance={c === DARK ? 'dark' : 'light'} accessibilityLabel={t.setupPlaceholder}
        keyboardType="url" returnKeyType="go" onSubmitEditing={() => void submit()} editable={!busy} testID="team-url" />
      {waking && <WakingNote />}
      {waking && <Pressable style={s.link} onPress={cancelWake} testID="team-waking-cancel" accessibilityRole="button"><Text style={[s.linkText, { color: c.ink }]}>{t.cancel}</Text></Pressable>}
      {!!error && <Text accessibilityRole="alert" style={[s.error, { color: c.danger }]} testID="setup-error">{error}</Text>}
      {ask ? <View style={[s.ask, { borderColor: c.field, backgroundColor: c.surface }]} testID="setup-ask" accessibilityViewIsModal>
        {ask.kind === 'switch' && current && <Text style={[s.askTitle, { color: c.ink }]}>{fill(t.switchTitle, { old: hostOf(current), new: ask.host })}</Text>}
        <Text style={[s.askHost, { color: c.ink }]} testID="setup-ask-host">{ask.host}</Text>
        {ask.kind === 'renamed' && <Text style={[s.askText, { color: c.ink }]}>{fill(t.renamed, { host: ask.host })}</Text>}
        {!ask.hosted && <Text style={[s.askText, { color: c.ink }]}>{t.outsideBody}</Text>}
        {ask.kind === 'switch' && current && <Text style={[s.askText, { color: c.muted }]}>{fill(t.switchBody, { old: hostOf(current) })}</Text>}
        <View style={s.askRow}>
          <Pressable ref={cancelRef} style={[s.secondary, s.askButton, busy && s.off]} onPress={() => setAsk(null)} disabled={busy} testID="setup-ask-cancel" accessibilityRole="button" accessibilityState={{ disabled: busy }}><Text style={[s.secondaryText, s.askButtonText, { color: c.ink, borderColor: c.field }]}>{t.cancel}</Text></Pressable>
          <Pressable style={[s.button, s.askButton]} onPress={() => void yes(ask)} disabled={busy} testID="setup-ask-yes" accessibilityRole="button" accessibilityLabel={ask.kind === 'switch' ? t.switchYes : t.outsideConnect} accessibilityState={{ disabled: busy, busy }}>
            {busy ? <ActivityIndicator color={accentInk(product.accent)} /> : <Text style={s.buttonText}>{ask.kind === 'switch' ? t.switchYes : t.outsideConnect}</Text>}</Pressable>
        </View>
      </View>
      : <Pressable style={s.button} onPress={() => void submit()} disabled={busy} testID="team-connect" accessibilityRole="button" accessibilityLabel={t.connect} accessibilityState={{ disabled: busy, busy }}>
        {busy ? <ActivityIndicator color={accentInk(product.accent)} /> : <Text style={s.buttonText}>{t.connect}</Text>}
      </Pressable>}
      <View style={s.helpRow}>
        <Pressable onPress={() => setView('unknown')} style={s.helpLink} testID="no-address" accessibilityRole="button"><Text style={[s.linkText, s.underline, { color: c.ink }]}>{t.noAddress}</Text></Pressable>
        <Pressable onPress={() => setView('none')} style={s.helpLink} testID="no-team" accessibilityRole="button"><Text style={[s.linkText, s.underline, { color: c.ink }]}>{t.noTeam}</Text></Pressable>
      </View>
      {onBack && <Pressable onPress={onBack} disabled={busy} style={[s.link, s.centered, busy && s.off]} testID="setup-back" accessibilityRole="button" accessibilityState={{ disabled: busy }}><Text style={[s.linkText, s.underline, { color: c.ink }]}>{current ? fill(t.backTo, { team: hostOf(current) }) : t.savedTeamBack}</Text></Pressable>}
    </View>
  return <View style={[s.fill, { backgroundColor: c.canvas, paddingTop: i.top, paddingBottom: keyboard ? keyboard + i.bottom : i.bottom, paddingLeft: i.left, paddingRight: i.right }]}><KeyboardAvoidingView style={s.fill} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
    <ScrollView contentContainerStyle={s.setup} keyboardShouldPersistTaps="handled">{body}</ScrollView>
  </KeyboardAvoidingView></View>
}
/**
 * ④ A link from outside: "{host}에 연결할까요? 직접 받은 링크가 맞을 때만 연결하세요.", the outside note when the hosted
 * service does not run it, and when this phone is in another team the switch line. [취소] has the focus; [연결] (or
 * [바꾸기]) only then checks the address and connects: the same path as the box, leaving the old team only now.
 */
function LinkAsk({ offer, gate, current, onClose, onSame, onDone }: { offer: LinkOffer; gate: LinkGate; current: string | null; onClose: () => void; onSame: (path: string) => void; onDone: (address: TeamAddress) => Promise<boolean> }) {
  const t = useContext(Words)
  const [busy, setBusy] = useState(false), [error, setError] = useState(''), busyRef = useRef(false), [waking, setWaking] = useState(false)
  busyRef.current = busy
  // while a starting team is waited for, Back is Cancel too
  const wakingRef = useRef(false)
  wakingRef.current = waking
  // the connect the person said yes to could not reach the team (or not be saved): [다시 시도] goes again with that link
  const [again, setAgain] = useState(false)
  // [연결] is on only once ④ has been on screen a while (the gate counts 600 ms from gate.shown)
  const [ready, setReady] = useState(false)
  // the team moved at its relay: its new address, asked once more before anything is saved
  const [moved, setMoved] = useState<TeamAddress | null>(null)
  const cancelRef = useRef<ComponentRef<typeof Pressable>>(null)
  const i = useSafeAreaInsets(), c = useContext(Look)
  const switching = !!current && current !== offer.origin
  const host = moved ? hostOf(moved.origin) : offer.host
  // Cancel stays open while a starting team is waited for (up to 3 minutes): the wait stops with the sheet
  const stop = useRef<AbortController | null>(null)
  function no() { stop.current?.abort(); gate.answer(false, offer.host, Date.now()); onClose() }
  async function yes() {
    if (busy) return
    if (moved) {
      setBusy(true)
      try {
        if (current === moved.origin) onSame(moved.entryPath)
        else if (!await onDone(moved)) { setError(t.stillSwitching); setAgain(true) }
      } catch { setError(t.saveFailed) } finally { setBusy(false) }
      return
    }
    // the yes counts for this host only, and not right after ④ appeared; [다시 시도] reuses the link that yes confirmed
    const o = again ? gate.retry(offer.host) : gate.answer(true, offer.host, Date.now())
    if (!o) return
    setBusy(true); setError(''); setAgain(false)
    const mine = stop.current = new AbortController()
    try {
      const r = await checkTeam(o.origin, service.teamDomain, () => setWaking(true), mine.signal)
      if (mine.signal.aborted) return
      setWaking(false)
      if (!r.ok) {
        if (r.reason === 'unreachable' || r.reason === 'wakeTimeout') { setError(r.reason === 'wakeTimeout' ? t.wakeTimeout : t.linkUnreachable); setAgain(true); return }
        setError(r.reason === 'unknown' ? fill(t.teamUnknown, { name: o.name ?? o.host }) : r.reason === 'suspended' ? t.suspended : t.notTeam)
        return
      }
      if (r.renamed) { setMoved({ origin: r.origin, entryPath: o.entryPath }); return }
      if (current === r.origin) onSame(o.entryPath)
      // another switch is still running: ④ stays with [Try again] (the gate keeps the link this yes confirmed)
      else if (!await onDone({ origin: r.origin, entryPath: o.entryPath })) { setError(t.stillSwitching); setAgain(true); return }
      gate.clear(offer.id)
    } catch { if (!mine.signal.aborted) { setError(t.saveFailed); setAgain(true) } } finally { if (!mine.signal.aborted) { setBusy(false); setWaking(false) } }
  }
  useEffect(() => {
    gate.shown(offer.id, Date.now())
    const on = setTimeout(() => setReady(true), 650)
    const id = setTimeout(() => { const n = cancelRef.current && findNodeHandle(cancelRef.current); if (n) AccessibilityInfo.setAccessibilityFocus(n) }, 300)
    // during a switch (the old team's sign-out) back cancels nothing
    const back = BackHandler.addEventListener('hardwareBackPress', () => { if (!busyRef.current || wakingRef.current) no(); return true })
    return () => { clearTimeout(id); clearTimeout(on); back.remove() }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [offer])
  return <View style={[s.fill, s.center, { backgroundColor: c.canvas, paddingTop: i.top + 24, paddingBottom: i.bottom + 24, paddingLeft: i.left + 24, paddingRight: i.right + 24 }]} accessibilityViewIsModal testID="link-ask">
    <View style={s.linkCard}>
      <Text style={[s.title, { color: c.ink }]} accessibilityRole="header" testID="link-title">{fill(t.linkTitle, { host })}</Text>
      <Text style={[s.hint, { color: c.muted }]}>{moved ? fill(t.renamed, { host }) : t.linkBody}</Text>
      {!offer.hosted && <Text style={[s.askText, { color: c.ink }]} testID="link-outside">{t.outsideBody}</Text>}
      {switching && <Text style={[s.askText, { color: c.muted }]}>{fill(t.switchBody, { old: hostOf(current!) })}</Text>}
      {waking && <WakingNote />}
      {!!error && <Text accessibilityRole="alert" style={[s.error, { color: c.danger }]} testID="link-error">{error}</Text>}
      <View style={s.askRow}>
        <Pressable ref={cancelRef} style={[s.secondary, s.askButton, busy && !waking && s.off]} onPress={no} disabled={busy && !waking} testID="link-cancel" accessibilityRole="button" accessibilityState={{ disabled: busy && !waking }}><Text style={[s.secondaryText, { color: c.ink, borderColor: c.field }]}>{t.cancel}</Text></Pressable>
        {(!error || again) && <Pressable style={[s.button, s.askButton, !ready && s.off]} onPress={() => void yes()} disabled={busy || !ready} testID="link-connect" accessibilityRole="button" accessibilityLabel={again ? t.retry : switching ? t.switchYes : t.outsideConnect} accessibilityState={{ disabled: busy || !ready, busy }}>
          {busy ? <ActivityIndicator color={accentInk(product.accent)} /> : <Text style={s.buttonText}>{again ? t.retry : switching ? t.switchYes : t.outsideConnect}</Text>}</Pressable>}
      </View>
    </View>
  </View>
}
type Failure = 'offline' | 'unreachable' | 'updating'
function TeamWeb({ address, hidden, pads, signOut, leaving, opened, onDevice, onAppearance, onLanguage, onChangeTeam }: { address: TeamAddress; hidden: boolean; pads: boolean; signOut: ReinstallSignOut | null; leaving: { current: Leaving | null }; opened: { path: string; n: number } | null; onDevice: (id: string) => void; onAppearance: (look: PageLook) => void; onLanguage: (locale: PageLocale) => void; onChangeTeam: () => void }) {
  const t = useContext(Words)
  const web = useRef<WebHandle>(null), navigation = useRef(0), loadFailed = useRef(false), cleanup = useRef(Promise.resolve()), ready = useRef(false)
  const [canBack, setCanBack] = useState(false), [pathname, setPathname] = useState(address.entryPath), [failed, setFailed] = useState<Failure | null>(null)
  // a sleeping hosted team (QA TC-1952): 'check' while the app asks the team after its page answered 503 (a spinner),
  // 'waking' while the team starts ("Resuming your team…"); null: the failure screen says why, as before
  const [starting, setStarting] = useState<'check' | 'waking' | null>(null), checkNow = useRef(false)
  // where Back goes in the document on screen, as the page said (nav-v1, src/nav.ts); null until it has (an older
  // server, a page loading): the WebView's own history then, as before
  const [pageNav, setPageNav] = useState<PageNav | null>(null)
  // iOS: the swipe goes off through the module and the property stays on, so a swipe back to a tab's root slides over
  // its picture, not a white view (src/nav.ts swipeGate); the property again if the module finds nothing to set
  const [nativeGate, setNativeGate] = useState(!!edgeSwipe), swipeSet = useRef(false)
  const gate = swipeGate(pageNav, nativeGate)
  useEffect(() => {
    if (!edgeSwipe || !nativeGate) return
    let gone = false
    edgeSwipe.setEnabled(gate.swipe).then(set => {
      if (set > 0) swipeSet.current = true
      else if (!gone && nativeGateLost(set, pageNav, swipeSet.current)) setNativeGate(false)
    }, () => { if (!gone && !swipeSet.current) setNativeGate(false) })
    return () => { gone = true }
  }, [gate.swipe, nativeGate, pageNav])
  const [source, setSource] = useState(address.origin + address.entryPath)
  // the team answered GET /api/me for a signed-in person (src/session-check.ts); until then the address stays under the page
  const [signedIn, setSignedIn] = useState(false), sessionCheck = useRef(0)
  // the check answered (either way), or 300 ms passed after the page loaded: before that a page that is not a sign-in
  // page gets no footer yet, so a signed-in open does not jump (shared hostLineNow)
  const [answered, setAnswered] = useState(false), [waited, setWaited] = useState(false), waitTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (waitTimer.current) clearTimeout(waitTimer.current) }, [])
  const checkSession = () => { sessionCheck.current++; web.current?.injectJavaScript(sessionCheckScript(sessionCheck.current)) }
  const insets = useSafeAreaInsets(), c = useContext(Look)
  // Does the page on screen pad itself (src/look.ts padding)? Predicted from this team's last page, confirmed by the
  // page (appearance-v1). Until a page of this team has said so, the app keeps its own padding, so a team server that
  // has not updated still fits between the system bars.
  const [pad, setPad] = useState<Padding>({ selfPadded: pads, confirmed: false })
  const padRef = useRef(pad), insetsRef = useRef<Insets>(insets), stuck = useRef(new StuckLoad(10_000))
  // the top-level URL on screen: every load start and navigation state change (the stuck-load check compares it)
  const currentUrl = useRef(address.origin + address.entryPath)
  padRef.current = pad; insetsRef.current = insets
  const selfPadded = pad.selfPadded
  const receiver = useRef<MobileReceiver | null>(null)
  if (!receiver.current) {
    // push-label-v1 only where the notification extension can read the label key (an iPhone build with the extension)
    const config: MobileConfig = { protocol: 1, appVersion: VERSION, ...(BUILD ? { appBuild: BUILD } : {}), platform: Platform.OS === 'ios' ? 'ios' : 'android', nonce: '0'.repeat(64), generation: 1, capabilities: [...MOBILE_CAPABILITIES, PUSH_CAPABILITY, PUSH_REGISTERED_CAPABILITY, PUSH_PERMISSION_CAPABILITY, APPEARANCE_CAPABILITY, NAV_CAPABILITY, SHARE_TEXT_CAPABILITY, PHOTO_PICK_CAPABILITY, BADGE_CAPABILITY, CHANGE_TEAM_CAPABILITY, GOOGLE_SIGNIN_CAPABILITY, LANGUAGE_CAPABILITY, SHARE_IN_CAPABILITY, ...(labels ? [PUSH_LABEL_CAPABILITY] : []), ...(takesSync(Platform.OS, !!labels) ? [PUSH_SYNC_CAPABILITY] : []), ...(takesClear(Platform.OS, pushSyncNative) ? [PUSH_CLEAR_CAPABILITY] : []), ...(dictationNative ? [DICTATION_CAPABILITY] : []), ...(passkeyFor(address.origin) ? [PASSKEY_CAPABILITY] : [])] }
    // the photo picker and the share sheet: one at a time, and not again right after one closed (src/sheet.ts)
    const sheets = new SheetGate()
    receiver.current = new MobileReceiver(address.origin, config, new FileTransfers(fileTransferIO()), async url => { await Linking.openURL(url) }, {
      token: () => devicePushToken(t.channelName),
      async registered({ deviceId, removeKey }) {
        await rememberDevice(devices, { origin: address.origin, deviceId, removeKey, at: Date.now() }); onDevice(deviceId)
        // the notification extension may ask this team for this device's room pushes now
        await labels?.registered(address.origin, deviceId).catch(() => {})
      },
      permission: notificationPermission, openSettings: openAppSettings,
      ...(labels ? { labelHash: () => labels!.keyHash(address.origin) } : {}),
      // signed out (or the session expired, or another person signed in): no names stay on the lock screen, and the
      // extension stops asking
      async signedOut() { forgetDelivered(); await labels?.forget().catch(() => {}) },
      // badge-v1: the page's count on the app icon (src/badge.ts)
      badge: n => appBadge.show(n),
    }, look => {
      onAppearance(look)
      if (padRef.current.confirmed) return
      // the insets first, then the app's padding goes: the page never sits under the status bar in between
      web.current?.injectJavaScript(insetScript(insetsRef.current))
      setPad(p => padding(p, 'appearance'))
      if (!padRef.current.selfPadded) void rememberSelfPadded(address.origin, true)
    }, nav => setPageNav(p => p?.canGoBack === nav.canGoBack && p.home === nav.home ? p : nav), async text => {
      // share-text-v1: the phone's own share sheet (the team invite message to KakaoTalk, Slack, a text message)
      await sheets.run(() => Share.share({ message: text }))
    // photo-pick-v1: the phone's own photo picker for the page's 사진 보관함 (no iOS menu before the library)
    }, new PhotoPicks(photoPickIO(), undefined, sheets),
    // change-team-v1: the 나 tab's "다른 팀으로 전환", the same screen as the signed-out footer's "다른 팀에 연결"
    () => changeTeam(),
    // dictation-v1: the words of the page's recording, back to the document that started it
    dictationNative ? new PhoneDictation(dictationNative, e => web.current?.injectJavaScript(dictationEventScript(e))) : undefined,
    // google-signin-v1: Google in the phone's auth session (Google refuses the WebView); its return address carries the
    // one-time code the page redeems with its own secret (docs/decisions/20261122-google-login-apps.md)
    async url => {
      const r = await WebBrowser.openAuthSessionAsync(url, googleSignInReturn(product.scheme))
      return r.type === 'success' ? readGoogleSignInReturn(r.url, product.scheme) : null
    },
    // language-v1: the app's own screens in the page's language, kept for this team (src/team.ts)
    locale => { onLanguage(locale); void rememberPageLanguage(address.origin, locale) },
    // share-in-v1: what another app shared, kept across this team's pages until one takes it
    shares)
    void receiver.current.disable()
  }
  const r = receiver.current
  useEffect(() => () => { navigation.current++; stuck.current.cancel(); void r.disable() }, [r])
  // share-in-v1: a share that came while this page is open; the page asks for it (a page that gets its bridge later
  // asks by itself)
  useEffect(() => shares.onChange(() => { if (ready.current) web.current?.injectJavaScript(shareEventScript(r.config.nonce)) }), [r])
  useEffect(() => {
    // under the first-run box ("다른 팀에 연결"), the box answers Android back
    if (hidden) return
    // back in the page; at the root of another tab, the start tab; else the system's (out of the app). src/nav.ts
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      const action = backAction(pageNav, canBack)
      if (action === 'exit') return false
      if (action === 'back') web.current?.goBack()
      else web.current?.injectJavaScript(START_TAB_SCRIPT)
      return true
    })
    return () => back.remove()
  }, [canBack, hidden, pageNav])
  useEffect(() => {
    // A tapped notification: same-origin path only (checked in src/push.ts), opened in this team's page: by its router
    // when it takes it (nav-v1: no reload, Back returns to where the person was), else a load of the path
    if (!opened) return
    const target = address.origin + opened.path
    if (!sameTeam(address.origin, target)) return
    setFailed(null)
    if (ready.current) web.current?.injectJavaScript(openScript(opened.path))
    else setSource(target)
  }, [opened, address.origin])
  // A page that pads itself draws under the status bar and the home indicator / navigation bar (web/src/index.css) and
  // gets the insets as CSS variables: before each load while the app expects it to, and again when they change
  // (Android's navigation mode). While the app pads the page it sends zero, so the page never pads twice.
  const insetJs = insetScript(pageInsets(selfPadded, insets))
  useEffect(() => { web.current?.injectJavaScript(insetJs) }, [insetJs])
  // Android: the page is lifted by the keyboard (its message box stayed under it); the page then sees a short viewport
  // and drops its own bottom inset (web/src/lib/viewport.ts)
  const keyboard = useAndroidKeyboard()
  useEffect(() => {
    const sub = AppState.addEventListener('change', state => {
      if (state !== 'active') return
      web.current?.injectJavaScript("window.dispatchEvent(new Event('focus'));window.dispatchEvent(new Event('mycel:mobile-foreground'));true;")
      // back from the background: ask again (a session may have ended meanwhile, or the last check was a blip)
      if (ready.current) checkSession()
    })
    return () => sub.remove()
  }, [])
  // leaving this team (App leave): the page clears its storage and signs out with its own session; the WebView's
  // storage goes too (iOS: local storage and IndexedDB; Android: its cache). 0 without the page or an answer in time.
  const leaveAsk = useRef(new LeaveAsk(() => Crypto.randomUUID()))
  useEffect(() => {
    const ask = leaveAsk.current
    const run: Leaving = async origin => {
      const page = web.current
      if (origin !== address.origin || !page || !sameTeam(address.origin, currentUrl.current)) return 0
      const status = await ask.start(address.origin, script => page.injectJavaScript(script))
      try { page.clearCache?.(true) } catch { /* the cookies still go (App leave) */ }
      return status
    }
    leaving.current = run
    return () => { if (leaving.current === run) leaving.current = null; ask.cancel() }
  }, [address.origin, leaving])
  // the document id installed with the bridge (src/bridge.ts documentScript): what a load end asks the page about
  const pageDocument = useRef('')
  const clear = () => { navigation.current++; cleanup.current = r.disable(); return cleanup.current }
  /** Installs the bridge on the page that has loaded; false when it did not (a newer load, a failure, not the team). */
  async function loaded(url: string): Promise<boolean> {
    const generation = navigation.current
    await cleanup.current
    const random = await Crypto.getRandomBytesAsync(32), id = await Crypto.getRandomBytesAsync(16)
    if (generation !== navigation.current || loadFailed.current || !sameTeam(address.origin, url)) return false
    r.activate({ ...r.config, nonce: Array.from(random, b => b.toString(16).padStart(2, '0')).join(''), generation: r.config.generation + 1 })
    pageDocument.current = documentId(id)
    web.current?.injectJavaScript(bootstrap(r.config, true, pageDocument.current))
    return true
  }
  // "다른 팀에 연결" / "팀 주소 바꾸기": the first-run box over this team, which stays connected until another team answered
  // and the person said yes (App connect)
  function changeTeam() { onChangeTeam() }
  function external(url: string) {
    try {
      const u = new URL(url)
      if (u.protocol !== 'https:' || u.username || u.password) return
      void (googleOAuthUrl(url) ? Linking.openURL(url) : WebBrowser.openBrowserAsync(url)).catch(() => Alert.alert(product.name, t.browserFailed))
    } catch { /* opaque/local schemes never leave the WebView */ }
  }
  const fail = (kind: Failure) => { ready.current = false; stuck.current.cancel(); void clear(); setPageNav(null); setFailed(kind) }
  // The failure screen tries again by itself (src/reconnect.ts, QA TC-2265): when the team answers its health check
  // again, the page loads again, as Try again does (the source is still the page that failed: a tapped push's chat).
  // A sleeping hosted team is woken by the check and waited for, with "Resuming your team…" on screen (QA TC-1952)
  const reconnect = useRef<Reconnect | null>(null)
  if (!reconnect.current) reconnect.current = new Reconnect(
    async signal => {
      const c = await checkTeam(address.origin, service.teamDomain, () => { if (!signal.aborted) setStarting('waking') }, signal)
      const answer = probeAnswer(c)
      // (Trina is updating: the screen says so, and keeps trying)
      if (answer === 'updating') setFailed(f => (f ? 'updating' : f))
      if (answer !== 'load' && !signal.aborted) setStarting(null)
      return answer === 'load'
    },
    () => { setStarting(null); setFailed(null) })
  useEffect(() => {
    const again = reconnect.current!
    if (!failed) { again.stop(); setStarting(null); return }
    again.start()
    // the page answered 503: ask now, not after the backoff's first step
    if (checkNow.current) { checkNow.current = false; again.now() }
  }, [failed])
  useEffect(() => {
    const again = reconnect.current!
    const sub = AppState.addEventListener('change', state => { if (state === 'active') again.wake(); else again.pause() })
    return () => { sub.remove(); again.stop() }
  }, [])
  /** The page has arrived: install the bridge; a page that does not confirm it pads itself gets the app's padding. */
  function settle(url: string) {
    void loaded(url).then(installed => {
      ready.current = installed && !loadFailed.current
      if (ready.current) {
        reconnect.current?.reset()
        checkSession()
        if (!waitTimer.current) waitTimer.current = setTimeout(() => setWaited(true), 300)
      }
      // after a reinstall: only on this team's own page, the one on screen, whose bridge was just installed
      const end = ready.current && sameTeam(address.origin, currentUrl.current) ? signOut?.script(address.origin, currentUrl.current, address.origin + address.entryPath) : null
      if (end) web.current?.injectJavaScript(end)
      const page = navigation.current
      setTimeout(() => {
        if (page !== navigation.current || !ready.current || padRef.current.confirmed || !padRef.current.selfPadded) return
        setPad(p => padding(p, 'unconfirmed')); void rememberSelfPadded(address.origin, false)
      }, 3000)
    }, () => fail('unreachable'))
  }
  // Offline / cannot reach the team: a native screen (the web page is not there to explain), retry reloads the page; the
  // app also does by itself once the team answers (reconnect above)
  // The team is starting (or the app asks it after a 503): the native note, not the relay's page in the web view (whose
  // reloads would install the bridge on the relay's page) and not "Could not reach your team"
  if (failed && starting) return <Center>
    {starting === 'waking' ? <WakingNote /> : <ActivityIndicator color={product.accent} testID="team-checking" />}
    <Pressable style={s.link} onPress={changeTeam} testID="waking-change-team" accessibilityRole="button"><Text style={[s.linkText, { color: c.ink }]}>{t.changeTeam}</Text></Pressable></Center>
  if (failed) return <Center>
    <Text style={[s.title, s.centerText, { color: c.ink }]} accessibilityRole="header" testID={failed === 'updating' ? 'updating-title' : undefined}>{failed === 'offline' ? t.offlineTitle : failed === 'updating' ? t.updatingTitle : t.unreachableTitle}</Text>
    <Text style={[s.hint, s.centerText, { color: c.muted }]}>{failed === 'offline' ? t.offlineHint : failed === 'updating' ? t.updatingHint : t.unreachableHint}</Text>
    <Pressable style={s.button} onPress={() => setFailed(null)} testID="retry" accessibilityRole="button"><Text style={s.buttonText}>{t.retry}</Text></Pressable>
    <Pressable style={s.link} onPress={changeTeam} testID="failed-change-team" accessibilityRole="button"><Text style={[s.linkText, { color: c.ink }]}>{t.changeTeam}</Text></Pressable></Center>
  // the team address the app connected to (drawn here: a page can draw anything) and "another team": on the sign-in
  // pages, and on every page until the team said someone is signed in
  const showFooter = hostLineNow({ path: pathname, signedIn, answered, waited })
  // Edge to edge for a page that pads itself: it fills the screen under the status bar and the home indicator /
  // navigation bar in its own colours (env(safe-area-inset-*), and --app-inset-* from insetScript for WebViews that
  // report none). Any other page keeps the app's padding (src/look.ts frame). The sign-in pages end above the app's own
  // "another team" footer.
  const edges = frame({ selfPadded, android: Platform.OS === 'android', footer: showFooter, keyboard, insets })
  return <View style={[s.fill, { backgroundColor: c.canvas, paddingTop: edges.top, paddingLeft: insets.left, paddingRight: insets.right, paddingBottom: edges.bottom }]}
    accessibilityElementsHidden={hidden} importantForAccessibility={hidden ? 'no-hide-descendants' : 'auto'}><View style={s.fill}>
    <WebView ref={web} source={{ uri: source }} style={[s.fill, { backgroundColor: c.canvas }]}
      injectedJavaScriptBeforeContentLoaded={insetJs}
      originWhitelist={['*']} applicationNameForUserAgent={`${product.userAgent}/${VERSION}`}
      sharedCookiesEnabled thirdPartyCookiesEnabled={false} mixedContentMode="never" allowFileAccess={false}
      allowFileAccessFromFileURLs={false} allowUniversalAccessFromFileURLs={false}
      injectedJavaScriptForMainFrameOnly injectedJavaScriptBeforeContentLoadedForMainFrameOnly
      javaScriptCanOpenWindowsAutomatically={false} setSupportMultipleWindows
      // iOS: the edge swipe only while Back has somewhere to go in the page (nav-v1; on through the module, gate above). No
      // pull-to-refresh: the page is live, and a pull at the top of a room (or of any list) reloaded the whole app
      allowsBackForwardNavigationGestures={gate.prop} allowsInlineMediaPlayback
      // iOS: no ^ v ✓ bar above the keyboard; the page's message box sits right on it (the page has no form to step through)
      hideKeyboardAccessoryView
      // Camera (photo attachment) and microphone (voice input) for the team's own page only; iOS asks once per app.
      mediaCapturePermissionGrantType="grantIfSameHostElseDeny"
      onShouldStartLoadWithRequest={request => {
        const decision = navigationDecision(address.origin, request.url, request.isTopFrame, service.phoneCheckHost)
        if (decision === 'external') external(request.url)
        return decision === 'internal'
      }}
      onOpenWindow={event => external(event.nativeEvent.targetUrl)}
      // Android also reports a same-document navigation (history.pushState: the web app moving to its next page, as
      // after sign-in) as a load start, with no load end after it. The document and its bridge stay then, so nothing
      // is fenced: fencing it left the bridge off until the next full load (no session reset, push or file share).
      // While a photo pick is on, a load start at the address on screen is such a step too (src/bridge.ts
      // loadStartFences)
      onLoadStart={event => {
        const sameUrl = event.nativeEvent.url === currentUrl.current
        currentUrl.current = event.nativeEvent.url; stuck.current.cancel()
        // passkey-v1 (Android): WebAuthn on for the WebView (the iPhone needs nothing). The WebView reads it when it makes
        // a document, and this first load started before it was on: that page is loaded once more (a phone walk: no
        // navigator.credentials until then). Later loads find it on already (turnedOn 0), so it happens once per WebView.
        if (webPasskey && r.config.capabilities.includes(PASSKEY_CAPABILITY)) void webPasskey.enable().then(e => { if (e.turnedOn > 0) web.current?.reload() }, () => {})
        if (!loadStartFences({ android: Platform.OS === 'android', loading: !!event.nativeEvent.loading, sameUrl, picking: r.picking })) return
        loadFailed.current = false; ready.current = false; void clear()
        // a new document: it says where Back goes once it has its bridge
        setPageNav(null)
        // the old page stays on screen until the new one arrives: its frame stays too (no padding change here)
        setPad(p => padding(p, 'load-start'))
        // Android: a same-document navigation reported as loading gets no load end; the bridge must not stay off
        if (Platform.OS === 'android') stuck.current.arm(event.nativeEvent.url,
          saved => stillStuck({ saved, current: currentUrl.current, origin: address.origin, ready: ready.current, failed: loadFailed.current }), settle)
      }}
      // A load end while the bridge is on may be a step within the page (iOS: react-native-webview's history shim
      // reports every pushState / replaceState / popstate as one; src/bridge.ts sameDocumentScript): the page is asked,
      // and only a new document gets the bridge again. Installing it again for a step gave the page a new nonce, which
      // cancelled what was on its way (QA TC-251: the photo picker's pick).
      onLoadEnd={event => {
        stuck.current.cancel()
        if (ready.current && pageDocument.current && !loadFailed.current && sameTeam(address.origin, event.nativeEvent.url)) { web.current?.injectJavaScript(sameDocumentScript(pageDocument.current)); return }
        settle(event.nativeEvent.url)
      }}
      onNavigationStateChange={state => {
        currentUrl.current = state.url; setCanBack(state.canGoBack)
        if (!sameTeam(address.origin, state.url)) return
        const next = new URL(state.url).pathname
        // the page moved (a sign-in or a sign-out changes the route without a load): ask again
        if (next !== pathname && ready.current) checkSession()
        setPathname(next)
      }}
      onMessage={event => {
        // the leave sign-out's answer (its one-time token), not a bridge message
        if (sameTeam(address.origin, event.nativeEvent.url) && leaveAsk.current.answer(event.nativeEvent.data)) return
        // the reinstall sign-out's answer (its one-time token), not a bridge message
        if (signOut && sameTeam(address.origin, event.nativeEvent.url) && signOut.answer(event.nativeEvent.data)) return
        // a load end's question (sameDocumentScript): a new document without the bridge, which it gets now
        if (ready.current && sameTeam(address.origin, event.nativeEvent.url) && readNewDocument(event.nativeEvent.data, pageDocument.current)) {
          ready.current = false; void clear(); setPageNav(null); settle(event.nativeEvent.url); return
        }
        // the answer to the app's own session check, not a bridge message
        const session = sameTeam(address.origin, event.nativeEvent.url) ? readSessionCheck(event.nativeEvent.data, sessionCheck.current) : null
        // a blip (offline, a relay 502) keeps what the last answer said; it still counts as the first answer
        if (session !== null) { if (session !== 'unknown') setSignedIn(session === 'in'); setAnswered(true); return }
        void r.receive(event.nativeEvent.data, event.nativeEvent.url).then(reply => {
          if (!reply) return
          // only to the document that asked (its nonce): a page that came meanwhile drops it (src/bridge.ts replyScript)
          web.current?.injectJavaScript(replyScript(reply, reply.nextGeneration ? bootstrap(r.config) : ''))
        }).catch(() => {})
      }}
      onFileDownload={event => { const url = event.nativeEvent.downloadUrl; if (sameTeam(address.origin, url)) web.current?.injectJavaScript(`window.dispatchEvent(new CustomEvent('mycel:download',{detail:{url:${JSON.stringify(url)}}}));true;`) }}
      onError={event => { loadFailed.current = true; fail(offlineError(event.nativeEvent.code, event.nativeEvent.description) ? 'offline' : 'unreachable') }}
      // a 503 may be a sleeping hosted team (the relay's team_waking / team_offline_cloud; the event has no headers): the
      // app asks the team at once, and that check wakes it (src/reconnect.ts httpFailure). Other 5xx: as before
      onHttpError={event => {
        const step = httpFailure(event.nativeEvent.statusCode)
        if (!step) return
        loadFailed.current = true
        if (step === 'check') { checkNow.current = true; setStarting('check') }
        fail('unreachable')
      }}
      onContentProcessDidTerminate={() => fail('unreachable')} onRenderProcessGone={() => fail('unreachable')}
      startInLoadingState renderLoading={() => <View style={[StyleSheet.absoluteFill, s.center, { backgroundColor: c.canvas }]}><ActivityIndicator color={product.accent} /></View>}
      testID="team-web" />
    </View>
    {showFooter && <View style={[s.footer, { backgroundColor: c.canvas, paddingBottom: insets.bottom + 8 }]}>
      <Text style={[s.footerHost, { color: c.muted }]} testID="team-host" numberOfLines={1} ellipsizeMode="middle">{hostOf(address.origin)}</Text>
      <Pressable onPress={changeTeam} style={s.footerButton} testID="change-team" accessibilityRole="button"><Text style={[s.linkText, s.underline, { color: c.ink }]}>{t.otherTeam}</Text></Pressable>
    </View>}
  </View>
}
// layout only; the colours come from the look (src/look.ts: the web app's light and dark tokens)
const s = StyleSheet.create({
  fill: { flex: 1 }, center: { alignItems: 'center', justifyContent: 'center', padding: 24 },
  setup: { flexGrow: 1, justifyContent: 'center', paddingHorizontal: 24, paddingVertical: 24 }, title: { fontSize: 24, fontWeight: '600', marginBottom: 8 },
  hint: { fontSize: 15, marginBottom: 16, lineHeight: 21 }, input: { borderWidth: 1, borderRadius: 10, padding: 14, fontSize: 16 },
  error: { marginTop: 10, lineHeight: 20 }, waking: { marginTop: 14 }, wakingRow: { flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 4 }, wakingTitle: { fontSize: 15, fontWeight: '600' }, button: { marginTop: 16, backgroundColor: product.accent, borderRadius: 10, padding: 14, alignItems: 'center', minWidth: 160 },
  buttonText: { color: accentInk(product.accent), fontSize: 16, fontWeight: '600' }, link: { marginTop: 16, padding: 8 }, footer: { alignItems: 'center', paddingTop: 8 }, footerButton: { paddingVertical: 8, paddingHorizontal: 16 },
  linkText: { fontSize: 15 }, centerText: { textAlign: 'center' }, underline: { textDecorationLine: 'underline' }, centered: { alignSelf: 'center' },
  secondary: { marginTop: 12, alignItems: 'center' }, secondaryText: { fontSize: 16, fontWeight: '500', borderWidth: 1, borderRadius: 10, padding: 13, minWidth: 160, width: '100%', textAlign: 'center', overflow: 'hidden' },
  helpRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'center', marginTop: 16, columnGap: 16 }, helpLink: { paddingVertical: 8, paddingHorizontal: 4 },
  step: { flexDirection: 'row', gap: 8, marginBottom: 12 }, stepNo: { fontSize: 15, lineHeight: 22, minWidth: 18 }, stepText: { flex: 1, fontSize: 15, lineHeight: 22 },
  ask: { marginTop: 16, borderWidth: 1, borderRadius: 12, padding: 16 }, askTitle: { fontSize: 16, fontWeight: '600', lineHeight: 22, marginBottom: 6 },
  askHost: { fontSize: 15, fontWeight: '600', marginBottom: 6 }, askText: { fontSize: 15, lineHeight: 21, marginBottom: 6 },
  askRow: { flexDirection: 'row', gap: 10, marginTop: 8 }, askButton: { flex: 1, minWidth: 0, marginTop: 0 },
  // two buttons side by side in the card: the outlined one's 160 pt minimum made the row 330 pt in a 311 pt card on a
  // 393 pt iPhone, so Cancel went past the card's border (QA AP-078)
  askButtonText: { minWidth: 0 },
  footerHost: { fontSize: 13, paddingHorizontal: 16 }, linkCard: { width: '100%', maxWidth: 480 }, off: { opacity: 0.5 },
})
