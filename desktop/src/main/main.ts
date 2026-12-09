/**
 * The desktop app (component E): the team's web page in a window, plus the in-app browser pane the AI drives
 * over CDP when a browser tool call arrives through the team page's WebSocket (design tab 5).
 *
 * Environment (development and tests only; ignored in packaged builds unless noted):
 *   MYCEL_DESKTOP_USER_DATA    user data folder (teams.json, partitions); also honoured when packaged
 *   MYCEL_DESKTOP_TEAM         team address to add and open at start (dev convenience)
 *   MYCEL_DESKTOP_TEST_PUBLIC_HOSTS  comma-separated names the browser maps to 127.0.0.1 and treats as public sites
 *   MYCEL_DESKTOP_TEST_PRIVATE_HOSTS comma-separated office-style names (nas.lan) the browser maps to 127.0.0.1
 *   MYCEL_DESKTOP_TEST_DNS_HOSTS     comma-separated names the browser's resolver maps to 127.0.0.1 with no exemption:
 *                                    the checks see them as DNS names answering with this computer's address
 *   MYCEL_DESKTOP_UPDATE_TEST  auto-install | notice | off: the updater's mode in an unpacked app (./updater.ts);
 *                              MYCEL_DESKTOP_UPDATE_FIRST_MS the first check's delay
 *   MYCEL_DESKTOP_UPDATE_UNVERIFIED  1: an unpacked app installs an update without the signed-release check
 *                              (../common/update-verify.ts verificationRequired; a packaged app always checks)
 *   MYCEL_DESKTOP_TEST_FILE_CHOOSER  1: answer the team page's file input with the app's own dialog, as the Mac App
 *                              Store build does (common/file-chooser.ts)
 *   MYCEL_DESKTOP_TEST_DOWNLOADS  a folder that stands in for the computer's Downloads folder (main/downloads.ts)
 *   MYCEL_CONSOLE_ORIGIN       the hosting console the app signs in to for "Create a team for free" (http only on
 *                              127.0.0.1, else https; common/create-team.ts consoleOrigin)
 *   MYCEL_DESKTOP_TEST_STORE   1: the first-run and create screens as in the Mac App Store build (no create row, no plans)
 *   MYCEL_DESKTOP_TEST_CREATE_POLL_MS  how often the starting screen asks the console (main/create-team.ts)
 *   MYCEL_DESKTOP_TEST_OFFER_RETRY_MS  how soon an unknown "Create a team for free" answer is asked again (unpacked only)
 *   MYCEL_CHROME_HOST_HELPER, MYCEL_CHROME_REGISTER_HOST, MYCEL_CHROME_DATA_DIRS, MYCEL_CHROME_BINARIES  app-led
 *                              linking of the <app> in Chrome extension (main/chrome-profiles.ts)
 *   MYCEL_DESKTOP_TEST_PASSWORD_STORE  Linux: gnome-libsecret | kwallet5 | kwallet6, the keyring Chromium uses (Playwright's
 *                              Electron loader sets --password-store=basic, Electron's fixed-key fallback, which "Apps on
 *                              your computer" refuses to seal settings with)
 *   MYCEL_DESKTOP_TEST_SUB_AGENTS  1 (unpacked only): globalThis.__mycelTestSubAgents(chatId, turnId, list) gives the folder
 *                              panel a Local Claude Code run's sub-agents, as main/dev-agent.ts onSubAgents does (e2e)
 */
import { existsSync, mkdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, extname, join, normalize, resolve, sep } from 'node:path'
import { app, clipboard, ClipboardItem, dialog, Menu, nativeImage, nativeTheme, net, Notification, powerMonitor, protocol, session, shell, type IpcMainEvent, type IpcMainInvokeEvent, ipcMain, type MenuItemConstructorOptions, type WebContents } from 'electron'
import { APP_DOWNLOADS } from '@mycel/shared/app-downloads'
import { DESKTOP_BRIDGE_GLOBAL, DESKTOP_BRIDGE_VERSION } from '@mycel/shared/desktop-bridge'
import { PRODUCT } from '@mycel/shared/product'
import type { SyncHttp } from './sync/engine'
import { AppBrowserCall as BrowserCall, FOLDER_SYNC_CALL, TERMINAL_BLOCKED_CALL, TERMINAL_CHECK_CALL, TERMINAL_PROMPT_CALL, TERMINAL_TURN_CALL, TERMINAL_WRITE_CALL } from '@mycel/shared/api/browser-app'
import { DEVAGENT_RUN_CALL, DEVAGENT_STOP_CALL } from '@mycel/shared/api/dev-agent'
import { LocalCall, LOCAL_APPS_BRIDGE_VERSION, type LocalResult } from '@mycel/shared/api/local-apps'
import { errorResult } from '../common/browser-result'
import { asUiLocale, DEFAULT_UI_LOCALE, STRINGS, t, type UiKey, type UiLocale } from '../common/i18n'
import { isOwnUiUrl, isTrustedAppSender, UI_SCHEME } from '../common/trust'
import { LINK_SCHEME, linkFromArgv } from '../common/address'
import { dataDirName, partitionFor } from '../common/teams'
import { NO_KIT, parseKit, type Kit } from '../common/kit'
import { answersFileChoosers } from '../common/file-chooser'
import { DOCK_DOT, dockBadgeOf } from '../common/notify'
import { overlayPng } from '../common/taskbar-badge'
import { clipboardPng } from '../common/context-menu'
import { storeBuild } from '../common/update'
import { INSTALLED_TOAST_ACTIVATOR_CLSID, windowsIdentity } from '../common/app-id'
import { macShareExtensionPath, macShareGroupDir, SEND_TO_MARKER, sendToPaths, ShareInbox, shareLinkId } from '../common/share-in'
import { refusesUnsandboxed, registersLinkHandler } from '../common/linux'
import { macRegistersBundle } from '../common/link-handler'
import { AppWindow, type AllowAllOutcome } from './app-window'
import { workFilesVersion } from './work-files'
import { scanAsk } from '../common/work-files'
import { BROWSER_BRIDGE_VERSION, TERMINAL_BRIDGE_VERSION_DEV_ASK, GOOGLE_SIGNIN_BRIDGE_VERSION, TERMINAL_BRIDGE_VERSION_AUTO, TERMINAL_BRIDGE_VERSION_SYNC, TERMINAL_CHAT_BRIDGE_VERSION, WORK_FILES_WIDE_VERSION, DEV_CHECKPOINTS_BRIDGE_VERSION } from '@mycel/shared/desktop-bridge'
import { isTerminalTool } from '@mycel/shared/terminal-tools'
import { debug } from './debug'
import { AppTray, keepsRunningInTray } from './tray'
import { HostClassifier } from './pane/classify'
import { openExternal } from './security'
import { asSiteAccess } from '../common/site-permissions'
import { TeamsStore } from './teams-store'
import { DesktopUpdater } from './updater'
import { onLaunch, takeResume } from './update-launch'
import { SignInReturn } from '../common/sign-in-return'
import { CodeReturn } from '../common/code-return'
import { forwardLink, linkSocketPath, listenForLinks } from './link-forward'
import { handoffLog, setHandoffLogDir } from './handoff-log'
import { ConsoleSignIn } from './console-signin'
import { CreateTeam } from './create-team'
import { consoleOrigin, createLinks } from '../common/create-team'
import { APP_PRIVACY_PATH, APP_TERMS_PATH, isAppFinishSetupLink } from '@mycel/shared/cloud-protocol/owner-claim'
import { execFile } from 'node:child_process'
import { deviceInfo } from './device-info'
/** macOS's own tool that (re)registers an app bundle with LaunchServices */
const LSREGISTER = '/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister'
import { LocalAppsHost } from './local-apps'
import { DictationHost } from './dictation'
import { WHISPER_HOST_LIMITS, whisperModelDir, whisperSpawn, whisperWorkerPath } from './whisper-dictation'
import { keepFocus } from './focus-back'
import { ChromeProfilesHost } from './chrome-profiles'
import { ChromeLocalSetup } from './chrome-local'
import { LocalEngines } from './local-engines'
import { DevAgent } from './dev-agent'
import { DevCheckpoints } from './dev-checkpoints'
import { findTermHelper, pickedFolder, TerminalHost, type AutoFacts } from './terminal'
import { claudeDataDir, findClaudeSession, listClaudeSessions, listRecentClaudeSessions, summarizeClaudeSession } from '../common/claude-sessions'

// the folder of the bundled main.cjs (Bun inlines __dirname at build time, so look for it at run time):
// packaged = <app.asar>/dist, `electron .` = desktop/dist, `electron dist/main.cjs` = that file's folder
const DIST =
  [join(app.getAppPath(), 'dist'), app.getAppPath(), ...(process.argv[1] ? [dirname(join(process.cwd(), process.argv[1]))] : [])].find((d) =>
    existsSync(join(d, 'page-script.js')),
  ) ?? join(app.getAppPath(), 'dist')
const dev = !app.isPackaged
// a kit build for one team (common/kit.ts): the first-run screen's suggested address and language
const kit: Kit = (() => {
  try {
    return parseKit(JSON.parse(readFileSync(join(DIST, 'kit.json'), 'utf8')))
  } catch {
    return NO_KIT
  }
})()

// Windows: the same AppUserModelID as the installer's shortcuts (common/app-id.ts), before any Notification exists.
// Without it Electron uses its own default id and Windows drops every notification silently (QA TC-342). The toast
// activator (a press on a notification's button) is fixed too. A copy that is not the installed app (a development run,
// or a test copy with its own data folder) takes its own id, name and activator: Electron points the Start menu
// shortcut and the activator at whatever runs with them (Windows QA 2026-12-04).
const otherCopy = !app.isPackaged || !!process.env.MYCEL_DESKTOP_USER_DATA
const winId = windowsIdentity({ platform: process.platform, windowsStore: process.windowsStore, copy: otherCopy, displayName: PRODUCT.displayName, installedClsid: INSTALLED_TOAST_ACTIVATOR_CLSID })
app.setName(winId?.name ?? PRODUCT.displayName)
if (winId) {
  app.setAppUserModelId(winId.aumid)
  try { app.setToastActivatorCLSID(winId.clsid) } catch (err) { debug('toast activator not set', String(err)) }
}
// the settings folder keeps its first name (PRODUCT.desktopDataDir) when the product is renamed: Electron would
// otherwise take the new name and every desk would forget its teams, window and language. A development run keeps its
// own folder next to it (common/teams.ts dataDirName): its dev teams never reach the installed app.
app.setPath('userData', process.env.MYCEL_DESKTOP_USER_DATA || join(app.getPath('appData'), dataDirName(PRODUCT.desktopDataDir, app.isPackaged)))
setHandoffLogDir(app.getPath('userData'))

// Sandboxed srcdoc frames (artifacts, previews) stay in the team page's renderer process, so the page-level
// document-start script that removes RTCPeerConnection reaches them before their own scripts run. Electron's
// debugger cannot pause a new out-of-process frame, so an isolated sandboxed frame would run first (tested).
// Trade-off recorded in docs/DECISIONS.md: origin isolation (opaque origin, CSP) stays; process isolation of
// sandboxed frames is given up.
app.commandLine.appendSwitch('disable-features', 'IsolateSandboxedIframes')
// development and tests only: a Linux keyring instead of the --password-store=basic that a test launcher may have set
const testStore = dev && process.platform === 'linux' ? process.env.MYCEL_DESKTOP_TEST_PASSWORD_STORE : undefined
if (testStore && ['gnome-libsecret', 'kwallet5', 'kwallet6'].includes(testStore)) app.commandLine.appendSwitch('password-store', testStore)

const testPublic = new Set(
  dev
    ? (process.env.MYCEL_DESKTOP_TEST_PUBLIC_HOSTS ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [],
)
const testPrivate = new Set(
  dev
    ? (process.env.MYCEL_DESKTOP_TEST_PRIVATE_HOSTS ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [],
)
const testDns = new Set(
  dev
    ? (process.env.MYCEL_DESKTOP_TEST_DNS_HOSTS ?? '')
        .split(',')
        .map((s) => s.trim().toLowerCase())
        .filter(Boolean)
    : [],
)
const testMapped = new Set([...testPublic, ...testPrivate])
const resolverRules = [...testMapped, ...testDns].map((h) => `MAP ${h} 127.0.0.1`)
if (resolverRules.length) app.commandLine.appendSwitch('host-resolver-rules', resolverRules.join(', '))

protocol.registerSchemesAsPrivileged([{ scheme: UI_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: false, corsEnabled: false } }])

// One app at a time (audit row 38): a second start (on Windows and Linux every trina-ax:// link) hands its command line
// to the first one ('second-instance' below) and exits at once. app.quit() did not: will-quit holds the first quit back
// to write cookies, so the second app could still reach whenReady, open a window, start the updater and write
// teams.json next to the first one. app.exit skips will-quit; and the second app sets up nothing (`primary`).
// A packaged AppImage that its AppRun started without Chromium's sandbox (user namespaces blocked, Ubuntu 24.04): one
// dialog that points to the .deb, then quit, before anything else is set up (common/linux.ts refusesUnsandboxed)
const linuxStart = { platform: process.platform, packaged: app.isPackaged, env: process.env }
const unsandboxed = refusesUnsandboxed({ ...linuxStart, noSandbox: app.commandLine.hasSwitch('no-sandbox') })
if (unsandboxed) app.whenReady().then(refuseUnsandboxed)
let primary = !unsandboxed && app.requestSingleInstanceLock()
// macOS: a second start may have been given a link (LaunchServices started this copy for it): wait a moment for its
// open-url and hand the link to the running app before quitting (./link-forward.ts). Nothing else is set up here.
const linkSocket = process.platform === 'darwin' ? linkSocketPath(app.getPath('userData')) : null
if (!primary && !unsandboxed && linkSocket) {
  const quit = setTimeout(() => app.exit(0), 3000)
  app.on('open-url', (e, url) => {
    e.preventDefault()
    clearTimeout(quit)
    void forwardLink(linkSocket, url).then((ok) => { handoffLog(`second start: link handed to the running app: ${ok ? 'yes' : 'no'}`); app.exit(0) })
  })
} else if (!primary && !unsandboxed) app.exit(0)
// an update an earlier run left ready (./update-launch.ts): while ShipIt is still installing this app, this start steps
// aside at once (ShipIt drops the update when the app is open again; a waiter opens the new version when it is done)
let updateFailed: string | null = null
if (primary && (app.isPackaged || process.env.MYCEL_DESKTOP_UPDATE_TEST) && !storeBuild(process)) {
  const d = onLaunch({ userData: app.getPath('userData'), version: app.getVersion(), platform: process.platform, execPath: process.execPath })
  if (d.kind === 'wait') {
    primary = false
    app.releaseSingleInstanceLock()
    app.exit(0)
  } else if (d.kind === 'failed' && d.notice) updateFailed = d.pending.version
}

// Links from outside (`trina-ax://open?url=<team link>`, the web's "앱에서 열기"; docs/DECISIONS.md "First run, phase 2"):
// the packaged app answers the scheme (the dmg, Mac App Store and Microsoft Store builds also declare it in their
// manifests: electron-builder.config.ts protocols). A development run does not take it over unless asked.
// On Linux only the .deb registers it (its menu entry, extraMetadata.desktopName); an AppImage has no entry to name.
if (primary && registersLinkHandler(linuxStart)) app.setAsDefaultProtocolClient(LINK_SCHEME)
else if (primary && process.env.MYCEL_DESKTOP_REGISTER_SCHEME === '1' && process.argv[1]) app.setAsDefaultProtocolClient(LINK_SCHEME, process.execPath, [resolve(process.argv[1])])
// macOS: LaunchServices hands a link to ONE registered copy of the app with this bundle id, and old builds, mounted
// installers or copies elsewhere on the disk may stay registered (owner's Mac 2026-11-22: 23 of them). It then starts
// that copy instead of passing the link to this one. Register this copy again at every start, so its path is the
// newest registration (best effort; ./link-forward.ts covers a newer copy that is started anyway). Only the installed
// app (in /Applications or ~/Applications) does it: a test copy with its own data folder, a mounted installer or a build
// folder must not take the links of the whole Mac (../common/link-handler.ts).
if (primary && process.platform === 'darwin' && !process.mas) {
  const bundle = resolve(process.execPath, '../../..')
  if (macRegistersBundle({ packaged: app.isPackaged, env: process.env, bundle, home: homedir() })) execFile(LSREGISTER, ['-f', bundle], { timeout: 15_000 }, (e) => handoffLog(`registered this copy for ${LINK_SCHEME}: links: ${e ? 'failed' : 'ok'}`))
}
// What another Mac app shared through the share menu (common/share-in.ts; desktop/native/share-extension): the
// extension's link names a folder in the App Group container, which comes into this app's data folder and waits for the
// team page (bridge:share-take). Not in the Mac App Store build (no extension there). A development run may point it at
// a folder of its own (MYCEL_DESKTOP_TEST_SHARE_GROUP) to try it without the signed extension.
// Only an app that carries the extension (the dmg) looks at the App Group: another build (the unsigned dmg, a
// development run) would make macOS ask about another app's data.
const testShareGroup = !app.isPackaged ? process.env.MYCEL_DESKTOP_TEST_SHARE_GROUP : undefined
// Windows: Explorer's Send to › <app> (common/share-in.ts sendToPaths; docs/decisions/20261203-send-to-windows.md): the
// app keeps a shortcut in the person's SendTo folder (sendToFolder) and takes the files a start after its marker names,
// into the same inbox and the same sheet. Not the Microsoft Store build. The installed app writes the person's SendTo
// folder; a copy with its own data folder does not, and a development run only into MYCEL_DESKTOP_TEST_SEND_TO_DIR.
const sendToFolder = process.platform !== 'win32' || storeBuild(process) ? null
  : !app.isPackaged ? process.env.MYCEL_DESKTOP_TEST_SEND_TO_DIR || null
  : process.env.MYCEL_DESKTOP_USER_DATA ? null : join(app.getPath('appData'), 'Microsoft', 'Windows', 'SendTo')
const sendToWanted = process.platform === 'win32' && !storeBuild(process) && (app.isPackaged || !!process.env.MYCEL_DESKTOP_TEST_SEND_TO_DIR)
const shareInbox = primary && process.platform === 'darwin' && !process.mas && (testShareGroup || (app.isPackaged && existsSync(macShareExtensionPath(process.execPath))))
  ? new ShareInbox({ groupDir: testShareGroup || macShareGroupDir(homedir()), dataDir: join(app.getPath('userData'), 'share-in') })
  : primary && sendToWanted ? new ShareInbox({ groupDir: null, dataDir: join(app.getPath('userData'), 'share-in') })
  : null
const shareInboxReady = shareInbox?.start() ?? Promise.resolve()
/** the first window was made (whenReady): a later share with no window opens one */
let windowStarted = false
/** Send to's files from this app's own start (Windows), taken once the window is up */
let launchSendTo: string[] | null = sendToWanted ? sendToPaths(process.argv) : null
async function receiveSendTo(paths: string[]) {
  await shareInboxReady
  const ok = await shareInbox!.receiveFiles(paths)
  handoffLog(`send-to: ${ok ? 'a share came in' : 'nothing to take'}`)
  if (ok) showShare()
}
/** the Send to shortcut points at this program (written again when it is missing or points elsewhere) */
function keepSendToShortcut() {
  if (!sendToFolder) return
  const lnk = join(sendToFolder, `${PRODUCT.displayName}.lnk`)
  try {
    const cur = shell.readShortcutLink(lnk)
    if (cur.target.toLowerCase() === process.execPath.toLowerCase() && cur.args === SEND_TO_MARKER) return
  } catch { /* none yet */ }
  try {
    mkdirSync(sendToFolder, { recursive: true })
    const ok = shell.writeShortcutLink(lnk, 'replace', { target: process.execPath, args: SEND_TO_MARKER, description: PRODUCT.displayName, icon: process.execPath, iconIndex: 0 })
      || shell.writeShortcutLink(lnk, 'create', { target: process.execPath, args: SEND_TO_MARKER, description: PRODUCT.displayName, icon: process.execPath, iconIndex: 0 })
    handoffLog(`send-to shortcut: ${ok ? 'written' : 'failed'}`)
  } catch { handoffLog('send-to shortcut: failed') }
}
async function receiveShare(id: string) {
  await shareInboxReady
  const ok = await shareInbox!.receive(id)
  handoffLog(`share-in: ${ok ? 'a share came in' : 'nothing to take'}`)
  if (ok) showShare()
}
function showShare() {
  // no window: the team page takes it when it is up (still starting), or a window opens for it (the window was closed
  // and the app kept running, as the Dock's click does)
  if (!win || win.win.isDestroyed()) {
    if (windowStarted && !win) void createWindow()
    return
  }
  win.app?.webContents.send('bridge:share-in')
  if (win.win.isMinimized()) win.win.restore()
  win.win.show()
  win.win.focus()
}

/** a link that started the app (Windows, Linux: its command line; macOS: open-url before the window exists) */
let launchLink: string | null = linkFromArgv(process.argv)
/** Every link goes to screen ④ (AppWindow.offerLink), never straight to a team. `trina-ax://finish-setup` (the console's
 * and the team pages' way back to a lost owner claim, contract appFinishSetupLink) carries nothing: it runs this app's
 * own create flow (CreateTeam.finishSetup), which asks the console for the person's own team's claim. */
function onLink(url: string) {
  // the share menu's hand-off (above): never an address for screen ④
  const shared = shareLinkId(url, LINK_SCHEME)
  if (shared) {
    if (shareInbox) void receiveShare(shared)
    else linkLog('share link, but this build has no share menu', url)
    return
  }
  if (!win || win.win.isDestroyed()) {
    linkLog('link kept until the window is up', url)
    launchLink = url
    // the app runs in the tray with no window (Windows, Linux): a window opens and takes the link
    if (windowStarted && !win && appTray) void createWindow()
    return
  }
  if (isAppFinishSetupLink(url, LINK_SCHEME)) finishSetup('link')
  else win.offerLink(url)
  if (win.win.isMinimized()) win.win.restore()
  win.win.show()
  win.win.focus()
}
// macOS hands links over here, also the one that launched the app (before ready)
// the running app: links a second start was given (above)
if (primary && linkSocket) listenForLinks(linkSocket, (line) => {
  const link = linkFromArgv([line])
  linkLog('link from a second start', link)
  if (link) onLink(link)
})
if (primary) app.on('open-url', (e, url) => {
  e.preventDefault()
  linkLog('open-url', url)
  onLink(url)
})
/** which way a link came in (the sign-in hand-off's first step), always on: the kind of link only, never its address
 * or a code */
function linkLog(step: string, url: string | null) {
  handoffLog(`${step} ${url === null ? '(no link)' : url.includes('#code=') ? '(sign-in code link)' : '(link)'}`)
}

/** "install the .deb" (refusesUnsandboxed above): the language last picked in this app, else English */
async function refuseUnsandboxed() {
  console.warn('[desktop] the AppImage was started without the sandbox: not running')
  let L: UiLocale = DEFAULT_UI_LOCALE
  try { L = new TeamsStore(app.getPath('userData')).loadLocale() ?? kit.locale ?? DEFAULT_UI_LOCALE } catch {}
  const buttons = APP_DOWNLOADS.page ? [t(L, 'sandbox.download'), t(L, 'sandbox.quit')] : [t(L, 'sandbox.quit')]
  try {
    const r = await dialog.showMessageBox({ type: 'error', title: t(L, 'sandbox.title'), message: t(L, 'sandbox.message', { app: PRODUCT.displayName }), detail: t(L, 'sandbox.detail'), buttons, defaultId: 0, cancelId: buttons.length - 1, noLink: true })
    if (APP_DOWNLOADS.page && r.response === 0) await shell.openExternal(APP_DOWNLOADS.page)
  } catch (e) {
    console.warn('[desktop] sandbox dialog', (e as Error).message)
  }
  app.exit(0)
}

let win: AppWindow | undefined

// "Create a team for free": whether the console offers it (GET /api/app/v1/me without a token). An unknown answer
// (offline at start, a slow network, a portal's redirect) is asked again by itself until the console answers, and the
// first screen changes when it does: before, one failed ask at start left the old "Join your team" screen until the
// app restarted (live QA of 0.20.0). Nothing waits on it. Set up once for the app (not per window): the retry waits,
// a watch of net.online (Electron's main process has no "online" event: read once a second for a minute, then every
// 5 s) and the computer waking, all while the answer is unknown, and all stopped once it is known or the app quits.
const OFFER_RETRY_MS = process.env.MYCEL_DESKTOP_TEST_OFFER_RETRY_MS && !app.isPackaged && Number(process.env.MYCEL_DESKTOP_TEST_OFFER_RETRY_MS) > 0
  ? [Number(process.env.MYCEL_DESKTOP_TEST_OFFER_RETRY_MS)] : [2000, 5000, 15_000, 30_000, 60_000]
interface OfferWatch { signin: ConsoleSignIn; tries: number; retry?: NodeJS.Timeout; poll?: NodeJS.Timeout; stopped: boolean; onResume?: () => void }
let offerWatch: OfferWatch | null = null
function offerKnown(): boolean {
  const k = offerWatch?.signin.knownOffer()
  return k !== null && k !== undefined && k !== 'unknown'
}
function stopOfferWatch() {
  if (!offerWatch) return
  offerWatch.stopped = true
  clearTimeout(offerWatch.retry)
  clearTimeout(offerWatch.poll)
  if (offerWatch.onResume) powerMonitor.removeListener('resume', offerWatch.onResume)
  offerWatch.onResume = undefined
}
function askOffer(fresh: boolean) {
  const w = offerWatch
  if (!w || w.stopped) return
  const before = w.signin.knownOffer()
  void w.signin.probe(fresh).then((v) => {
    if (v !== before) win?.createChanged(false)
    clearTimeout(w.retry)
    if (w.stopped) return
    if (v !== 'unknown') return stopOfferWatch()
    w.retry = setTimeout(() => askOffer(true), OFFER_RETRY_MS[Math.min(w.tries++, OFFER_RETRY_MS.length - 1)])
    w.retry.unref?.()
  })
}
function startOfferWatch(signin: ConsoleSignIn) {
  if (offerWatch) return
  const w: OfferWatch = { signin, tries: 0, stopped: false }
  offerWatch = w
  const started = Date.now()
  let wasOnline = net.online
  const tick = () => {
    if (w.stopped || offerKnown()) return
    const online = net.online
    if (online && !wasOnline) { w.tries = 0; askOffer(true) }
    wasOnline = online
    w.poll = setTimeout(tick, Date.now() - started < 60_000 ? 1000 : 5000)
    w.poll.unref?.()
  }
  tick()
  w.onResume = () => { if (!w.stopped && !offerKnown()) { w.tries = 0; askOffer(true) } }
  powerMonitor.on('resume', w.onResume)
  app.once('before-quit', stopOfferWatch)
  askOffer(false)
}
/** "Create a team for free" (main/create-team.ts): made when the app is ready (its user data folder) */
let consoleSignIn: ConsoleSignIn | undefined
let createTeam: CreateTeam | undefined
/** the Mac App Store build's first-run and create screens (a development run may ask for them: MYCEL_DESKTOP_TEST_STORE) */
const storeScreens = process.mas === true || (dev && process.env.MYCEL_DESKTOP_TEST_STORE === '1')
// the AI's runs on this computer (main/terminal.ts): off in the store builds (a sandboxed app has no real login shell)
// and where the helper program was not built. Runs live as long as the app, across windows; quitting ends them. There
// is no terminal pane (docs/decisions/20261206-terminal-pane-removed.md): the run card and the folder panel only.
const terminal = new TerminalHost({
  userData: app.getPath('userData'),
  helper: findTermHelper({ packaged: app.isPackaged, distDir: DIST, store: storeBuild(process) || storeScreens }),
  program: PRODUCT.artifactBase,
  version: app.getVersion(),
  send: (channel, payload) => win?.sendTerm(channel, payload),
  testShell: dev ? process.env.MYCEL_DESKTOP_TEST_SHELL || null : null,
  asking: () => win?.terminalAsking(),
  // the team page's folder chip for the chat it shows (bridge terminalChat.onChip)
  chip: (c) => win?.sendChip(c),
  // another chat's project and title, through the team page's own session (the folder that chat's run starts in)
  projectOf: async (chatId) => (win ? win.chatInfo(chatId) : { project: null, title: null, named: false }),
  pickFolder: async (title, at) => {
    if (!win) return null
    const r = await dialog.showOpenDialog(win.win, { title, message: title, buttonLabel: t(locale(), 'term.pickButton'), defaultPath: at, properties: ['openDirectory', 'createDirectory'] })
    return !r.canceled && r.filePaths[0] ? r.filePaths[0] : null
  },
  // the folder sync's received deletes: the system trash (a test run keeps them in the app's own trash folder)
  trash: async (abs) => {
    if (dev && process.env.MYCEL_DESKTOP_TEST_NO_TRASH === '1') return false
    await shell.trashItem(abs)
    return true
  },
  syncWords: () => {
    const L = locale()
    return { teamCopy: t(L, 'sync.teamCopy'), yourCopy: t(L, 'sync.yourCopy'), beforeLinking: (name: string) => t(L, 'sync.beforeLinking', { name }), newFolder: t(L, 'term.newFolderName') }
  },
  ...(dev && process.env.MYCEL_DESKTOP_TEST_SYNC_STABLE_MS ? { syncStableMs: Number(process.env.MYCEL_DESKTOP_TEST_SYNC_STABLE_MS) } : {}),
  // GitHub mode's Connect GitHub (Settings › Connectors › GitHub of the team shown) and GitHub's own page to let the app
  // see more repositories (docs/decisions/20261205-folder-sync-github.md)
  openPage: (path) => { void win?.openPage(path) },
  openExternal: (url) => { if (url.startsWith('https://github.com/')) openExternal(url) },
  // a call's deadline is in the team server's time (the run card's questions end before it)
  clockOffset: () => win?.clockOffset ?? 0,
  // Auto mode's facts and the person's value, through the app's own request (the run card's link, the one-time question)
  autoFacts: (team) => autoFactsCached(team),
  autoSave: (team, mode) => autoSaveOf(team, mode),
  // a folder no longer linked: its Local Claude Code checkpoints go (main/dev-checkpoints.ts)
  unlinked: (folder) => { void devCheckpoints?.forgetFolder(folder) },
  // the folder panel's "This computer": the plain name the team page tells its server, never the hostname
  computerName: () => deviceInfo({ userData: app.getPath('userData'), dataDirName: PRODUCT.desktopDataDir, systemVersion: process.getSystemVersion() }).name,
})
/** a connector sign-in's one-time return address on 127.0.0.1, for the team the window shows (common/sign-in-return.ts) */
const signInReturn = new SignInReturn({ current: () => win?.team?.origin })
/** a sign-in's one-time code back from the system browser over 127.0.0.1 (common/code-return.ts): redeemed for the team
 * on screen with its session, like the code of the app link; the window comes forward for the account's confirm */
const codeReturn = new CodeReturn({
  deliver: (code, team) => {
    if (!win || win.win.isDestroyed() || !win.claimReturnedCode(code, team)) return false
    if (win.win.isMinimized()) win.win.restore()
    win.win.show()
    win.win.focus()
    return true
  },
  page: () => t(locale(), 'signin.codeBack', { app: PRODUCT.displayName }),
})
/** apps on this computer as connectors (main/local-apps.ts): made when the app is ready (its user data folder) */
let localApps: LocalAppsHost | undefined
// voice input transcribed on this computer (main/dictation.ts): the page that started the recording gets its words.
// The Windows app: whisper.cpp's worker beside the program and its model in the user's local app data
// (main/whisper-dictation.ts), used only where the team server may not hear the sound (the bridge's scope)
let dictationPage: WebContents | null = null
const whisperWorker = process.mas ? null : whisperWorkerPath(process.env, process.execPath, process.platform, dev)
const dictation = new DictationHost({
  send: (ev) => { if (dictationPage && !dictationPage.isDestroyed()) dictationPage.send('bridge:dictation-event', ev) },
  ...(whisperWorker
    ? {
        helper: () => (existsSync(whisperWorker) ? whisperWorker : null),
        spawn: whisperSpawn({ worker: whisperWorker, modelDir: whisperModelDir(process.env, app.getPath('appData'), dataDirName(PRODUCT.desktopDataDir, app.isPackaged)), fetch: (url, init) => net.fetch(url, init) }),
        ...WHISPER_HOST_LIMITS,
      }
    : {}),
})
// the side panel's local engines (main/local-engines.ts): the person's own Claude Code and Codex, over the same socket
// or named pipe, on a Mac, Windows and Linux alike (docs/decisions/20261203-local-engines-winlinux.md)
const localEngines = (process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux') && !storeBuild(process) ? new LocalEngines({ userData: app.getPath('userData'), log: (msg, detail) => console.warn(`[desktop] ${msg}`, detail ?? '') }) : null
// Local Claude Code (main/dev-agent.ts): where the terminal runs (never a store build), with the same CLI search
const devCheckpoints = localEngines && terminal.available ? new DevCheckpoints({
  env: () => localEngines.env(),
  log: (msg, detail) => console.warn(`[desktop] ${msg}`, detail ?? ''),
  // "Undo anyway" overwrites files changed outside the answers: asked on the app's own dialog, never only on the page
  confirmForce: async ({ restores, removes }) => {
    if (!win) return false
    const L = locale()
    const list = (files: string[]) => files.slice(0, 15).map((f) => `  ${f}`).join('\n') + (files.length > 15 ? '\n  …' : '')
    const parts = [t(L, 'checkpoints.forceDetail'), ...(restores.length ? [`${t(L, 'checkpoints.forceRestores')}\n${list(restores)}`] : []), ...(removes.length ? [`${t(L, 'checkpoints.forceRemoves')}\n${list(removes)}`] : [])]
    const r = await dialog.showMessageBox(win.win, { type: 'warning', message: t(L, 'checkpoints.forceTitle'), detail: parts.join('\n\n'), buttons: [t(L, 'checkpoints.forceOk'), t(L, 'checkpoints.forceCancel')], defaultId: 1, cancelId: 1, noLink: true })
    return r.response === 0
  },
}) : null
const devAgent = localEngines && terminal.available ? new DevAgent({ userData: app.getPath('userData'), engines: localEngines, log: (msg, detail) => console.warn(`[desktop] ${msg}`, detail ?? ''), ...(devCheckpoints ? { checkpoints: devCheckpoints } : {}), onSubAgents: (chatId, turnId, list) => terminal.setSubAgents(chatId, turnId, list) }) : null
// (e2e, unpacked only: a run's sub-agents with no Claude Code installed; the list is checked as any other)
if (!app.isPackaged && process.env.MYCEL_DESKTOP_TEST_SUB_AGENTS === '1') (globalThis as unknown as { __mycelTestSubAgents?: unknown }).__mycelTestSubAgents = (chatId: string, turnId: string, list: unknown) => terminal.setSubAgents(chatId, turnId, list)
// app-led linking of the <app> in Chrome extension (main/chrome-profiles.ts): not a store build (the helper is the Swift
// program on a Mac and mycel-term's pairing mode on Windows and Linux; docs/decisions/20261203-desktop-chrome-pair-winlinux.md)
const chromeProfiles = (process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux') && !storeBuild(process)
  ? new ChromeProfilesHost({ userData: app.getPath('userData'), dataDirName: PRODUCT.desktopDataDir, dev, execPath: process.execPath, appPath: app.getAppPath(), log: (msg, detail) => console.warn(`[desktop] ${msg}`, detail ?? ''), team: () => win?.chromePairTeam() ?? null, keepFocus: (done) => keepAppFocus(done), ...(localEngines ? { engine: (c: Parameters<LocalEngines['handle']>[0]) => localEngines.handle(c) } : {}) })
  : null
// <app> in Chrome for the person's own AI apps (Claude Code, Codex, the Claude app), set up by the app itself with the
// local helper it downloads from the pinned chrome release (main/chrome-local.ts, docs/decisions/
// 20261208-app-sets-up-chrome-local.md): not a store build
const chromeLocal = (process.platform === 'darwin' || process.platform === 'win32' || process.platform === 'linux') && !storeBuild(process)
  ? new ChromeLocalSetup({ userData: app.getPath('userData'), dev, appVersion: app.getVersion(), log: (msg, detail) => console.warn(`[desktop] ${msg}`, detail ?? '') })
  : null
/** The app's window had focus before it opened a browser profile for the AI: the returned function gives it back (the
 * browser takes focus when it opens a window; docs/decisions/20261207-browser-profile-opens-itself.md, Windows too:
 * ./focus-back.ts). Nothing when the person was elsewhere. */
function keepAppFocus(done?: () => void): () => void {
  return keepFocus(win?.win, app, process.platform, done)
}
// Windows and Linux: the app keeps running in the notification area after its window closes (./tray.ts)
const appTray = primary && keepsRunningInTray(process.platform, process.env)
  ? new AppTray({ userData: app.getPath('userData'), iconDir: join(DIST, 'tray'), locale: () => locale(), open: () => openFromTray(), quit: () => app.quit() })
  : null
function openFromTray() {
  if (!win || win.win.isDestroyed()) return void createWindow()
  if (win.win.isMinimized()) win.win.restore()
  win.win.show()
  win.win.focus()
}
const updater = new DesktopUpdater({
  team: () => (win?.team && win.app ? { id: win.team.id, origin: win.team.origin } : null),
  window: () => win?.win ?? null,
  locale: () => locale(),
  openApps: () => {
    const origin = win?.team?.origin
    if (origin && win?.app) void win.app.webContents.loadURL(`${origin}/settings/apps`)
  },
  changed: () => buildMenu(),
  // no window (closed on a Mac, the app still running): nothing on screen to lose, and it comes back without one shown
  restartBlockers: async () => (win ? win.restartBlockers() : { pageBusy: false, browserTabs: 0, resume: { page: null, window: 'none', at: Date.now() } }),
})
// Language of the app's own screens, menus and prompts: what the team page last reported (its person's choice, else
// the team default) or what was picked on the team list; before either, a kit build's language, else English. Not the
// system language.
let store: TeamsStore | undefined
let uiLocale: UiLocale | null = null
/** set once a language was picked while the app runs (the team list, or a team page reporting its language) */
let uiPicked = false
const locale = (): UiLocale => (uiLocale ??= store?.loadLocale() ?? kit.locale ?? DEFAULT_UI_LOCALE)
/** The language someone chose for the app (on the team list or a team page, or a kit build's), null when nothing was
 * (English only by default): a team page starts in it before anyone signs in there (bridge:info `locale`). */
const chosenLocale = (): UiLocale | null => (uiPicked ? locale() : store?.loadLocale() ?? kit.locale ?? null)
function setUiLocale(next: UiLocale | null) {
  if (!next) return
  uiPicked = true
  if (next === locale()) return
  uiLocale = next
  try {
    store?.saveLocale(next)
  } catch {
    /* read-only user data: the language lasts until the app quits */
  }
  buildMenu()
  win?.localeChanged({ locale: next, strings: STRINGS[next] })
}

// ----------------------------------------------------------- own screens

const UI_TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' }
const UI_CSP = "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src 'none'; frame-src 'none'; base-uri 'none'; form-action 'none'"


/** a box the page says (its CSS pixels), or null */
function asBox(v: unknown): { x: number; y: number; width: number; height: number } | null {
  if (!v || typeof v !== 'object') return null
  const b = v as Record<string, unknown>
  const n = (x: unknown) => typeof x === 'number' && Number.isFinite(x) && Math.abs(x) < 100_000
  return n(b.x) && n(b.y) && n(b.width) && n(b.height) && (b.width as number) >= 0 && (b.height as number) >= 0 ? { x: b.x as number, y: b.y as number, width: b.width as number, height: b.height as number } : null
}

function serveUi(req: Request): Response {
  const u = new URL(req.url)
  let path: string
  try {
    path = decodeURIComponent(u.pathname)
  } catch {
    return new Response('not found', { status: 404 }) // malformed %-escape
  }
  if (path.includes('\0')) return new Response('not found', { status: 404 })
  const rel = normalize(path).replace(/^[/\\]+/, '')
  const root = join(DIST, 'ui')
  const file = join(root, rel)
  if (u.host !== 'app' || !file.startsWith(root + sep) || !UI_TYPES[extname(file)]) return new Response('not found', { status: 404 })
  try {
    return new Response(readFileSync(file), { headers: { 'content-type': UI_TYPES[extname(file)], 'content-security-policy': UI_CSP, 'x-content-type-options': 'nosniff' } })
  } catch {
    return new Response('not found', { status: 404 })
  }
}

// ------------------------------------------------------------------- IPC

const fromShell = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(win && e.sender === win.shell.webContents && e.senderFrame && isOwnUiUrl(e.senderFrame.url))
const fromChrome = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(win && e.sender === win.chrome.webContents && e.senderFrame && isOwnUiUrl(e.senderFrame.url))
const fromHostbar = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(win && e.sender === win.hostbar.webContents && e.senderFrame && isOwnUiUrl(e.senderFrame.url))
/** Auto mode's facts for the sheet, from the team server through the app's own request (GET /api/me): the team value
 * and why the AI's connection cannot use Auto, and whether the person chose a mode (Me.user.autoModeSet). null: no
 * answer (no sheet). */
async function autoFactsOf(http: SyncHttp | undefined): Promise<AutoFacts | null> {
  if (!http) return null
  try {
    const r = await http.json('GET', '/api/me')
    const me = r.status === 200 && r.body && typeof r.body === 'object' ? r.body as { team?: { autoMode?: unknown }; user?: { terminalAutoOff?: unknown; autoModeSet?: unknown } } : null
    if (!me) return null
    const t = me.team?.autoMode
    const off = me.user?.terminalAutoOff
    const set = me.user?.autoModeSet === true
    // (Me.team.autoMode is absent while the team value is off, or for someone who may not use it: the sheet says so)
    if (t !== 'allowed' && t !== 'default') return { team: null, off: 'team', set }
    return { team: t, off: off === 'engine' || off === 'gateway' || off === 'office-login' || off === 'connection' ? off : null, set }
  } catch { return null }
}
/** autoFactsOf for the run card (its link, the one-time question), kept a minute per team (a run card does not wait for
 * the team server each time); dropped when the app saves a mode */
const autoFactsCache = new Map<string, { at: number; facts: AutoFacts }>()
async function autoFactsCached(team: string): Promise<AutoFacts | null> {
  if (!win || win.team?.id !== team) return null
  const had = autoFactsCache.get(team)
  if (had && Date.now() - had.at < 60_000) return had.facts
  const facts = await autoFactsOf(win.syncHttp())
  if (facts && win?.team?.id === team) autoFactsCache.set(team, { at: Date.now(), facts })
  return facts
}
/** the mode the app's own card chose, saved as the person's value (as the page does after the pill's sheet) */
async function autoSaveOf(team: string, mode: 'ask' | 'auto'): Promise<void> {
  autoFactsCache.delete(team)
  const http = win && win.team?.id === team ? win.syncHttp() : undefined
  if (!http) return
  await http.json('PUT', '/api/ai-allowances/auto-mode', { on: mode === 'auto', via: 'pill' })
}

const fromTerm = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(win && e.sender === win.term.webContents && e.senderFrame && isOwnUiUrl(e.senderFrame.url))
/** the folder panel's own view (docs/decisions/20261208-folder-side-panel.md) or the run card's: the panel's buttons; a
 * run's answer is taken only from the card's (fromTerm) */
const fromPanel = (e: IpcMainEvent | IpcMainInvokeEvent) => fromTerm(e) || Boolean(win && e.sender === win.side.webContents && e.senderFrame && isOwnUiUrl(e.senderFrame.url))
const fromFindBar = (e: IpcMainEvent | IpcMainInvokeEvent) => Boolean(win && e.sender === win.findBar.view.webContents && e.senderFrame && isOwnUiUrl(e.senderFrame.url))
const fromApp = (e: IpcMainEvent | IpcMainInvokeEvent) =>
  Boolean(
    win &&
      isTrustedAppSender(
        e.senderFrame ? { url: e.senderFrame.url, origin: e.senderFrame.origin, isTop: e.senderFrame.parent === null, isAppView: e.sender === win.app?.webContents } : null,
        win.allowedOrigins(),
      ),
  )

/** The shown chat's linked folder for a Claude Code session call from the team page (claudeSessions, claudeSummary):
 * undefined when the call does not count (not the app's page, no terminal, nobody signed in, the team or page changed
 * meanwhile); null when the chat has no linked folder that is there. */
async function claudeFolderFor(e: IpcMainInvokeEvent): Promise<string | null | undefined> {
  if (!fromApp(e) || !terminal.available || !win) return undefined
  const w = win
  const team = w.team?.id
  const me = await w.terminalPerson()
  if (!team || !me || win !== w || w.team?.id !== team || e.sender !== w.app?.webContents) return undefined
  return terminal.linkedFolder()
}

/** A Claude Code call from the team page that needs no shown chat (the Home list, a summary by id, linking a chat to a
 * session's folder): the team it counts for, or undefined when it does not count (the same checks as claudeFolderFor). */
async function claudeTeamFor(e: IpcMainInvokeEvent): Promise<string | undefined> {
  if (!fromApp(e) || !terminal.available || !win) return undefined
  const w = win
  const team = w.team?.id
  const me = await w.terminalPerson()
  if (!team || !me || win !== w || w.team?.id !== team || e.sender !== w.app?.webContents) return undefined
  return team
}
const claudeData = () => claudeDataDir({ env: process.env, home: homedir() })

function registerIpc() {
  ipcMain.on('ui:strings', (e) => {
    const L = locale()
    e.returnValue = fromShell(e) || fromChrome(e) || fromHostbar(e) || fromFindBar(e) || fromPanel(e) ? { locale: L, strings: STRINGS[L] } : null
  })
  // welcome / team list
  ipcMain.handle('ui:welcome-state', (e) => (fromShell(e) ? win!.welcomeState() : null))
  ipcMain.handle('ui:add-team', (e, address: string, confirmed: unknown) => (fromShell(e) ? win!.addTeam(String(address), confirmed === true) : null))
  // the first-run and create screens' links: the address is the app's own (common/create-team.ts createLinks, the Free
  // plan's terms as the console sent them), the screen only names which
  ipcMain.on('ui:open-link', (e, kind: unknown) => {
    if (!fromShell(e) || !consoleSignIn) return
    const links = createLinks({ macAppStore: storeScreens, console: consoleSignIn.origin })
    const v = createTeam?.view()
    const plan = v?.screen === 'name' ? v.plan : null
    const url = kind === 'demo' ? links.demo : kind === 'pricing' ? links.pricing : kind === 'console' && !storeScreens ? links.console : kind === 'terms' ? plan?.termsUrl : kind === 'privacy' ? plan?.privacyUrl
      // the sign-in screen's terms and privacy line: the console's own pages (also in the store build: no plans there)
      : kind === 'consoleTerms' ? links.console + APP_TERMS_PATH : kind === 'consolePrivacy' ? links.console + APP_PRIVACY_PATH : null
    if (url && (url.startsWith('https://') || url === links.console || url === links.console + APP_TERMS_PATH || url === links.console + APP_PRIVACY_PATH)) openExternal(url)
  })
  // the create screens (main/create-team.ts)
  ipcMain.on('ui:create-start', (e) => fromShell(e) && !storeScreens && createTeam?.start())
  ipcMain.on('ui:create-signin', (e) => fromShell(e) && createTeam?.signInAgain())
  ipcMain.on('ui:create-google', (e) => fromShell(e) && createTeam?.google())
  ipcMain.on('ui:create-send-code', (e, email: unknown) => fromShell(e) && typeof email === 'string' && void createTeam?.sendCode(email.slice(0, 300)))
  ipcMain.on('ui:create-verify', (e, code: unknown) => fromShell(e) && typeof code === 'string' && void createTeam?.verifyCode(code.slice(0, 20)))
  ipcMain.on('ui:create-verify-mfa', (e, code: unknown) => fromShell(e) && typeof code === 'string' && void createTeam?.verifyMfa(code.slice(0, 20)))
  ipcMain.on('ui:create-other-email', (e) => fromShell(e) && createTeam?.otherEmail())
  ipcMain.on('ui:create-cancel', (e) => fromShell(e) && createTeam?.cancel())
  ipcMain.on('ui:create-submit', (e, name: unknown, slug: unknown, agreedAt: unknown) => {
    if (fromShell(e) && typeof name === 'string' && typeof slug === 'string' && typeof agreedAt === 'number') void createTeam?.submit(name.slice(0, 200), slug.slice(0, 60), agreedAt)
  })
  ipcMain.on('ui:create-act', (e, kind: unknown) => fromShell(e) && typeof kind === 'string' && void createTeam?.act(kind))
  // the host strip above the team's sign-in pages
  ipcMain.handle('ui:hostbar-state', (e) => (fromHostbar(e) ? win!.hostbarState() : null))
  ipcMain.on('ui:hostbar-teams', (e) => fromHostbar(e) && win!.showWelcome())
  // the find bar (Cmd/Ctrl+F): its text, next / previous, close (main/find-bar.ts)
  ipcMain.handle('ui:find-state', (e) => (fromFindBar(e) ? win!.findBar.state() : null))
  ipcMain.on('ui:find-query', (e, text: unknown) => fromFindBar(e) && typeof text === 'string' && win!.findBar.query(text))
  ipcMain.on('ui:find-step', (e, forward: unknown) => fromFindBar(e) && win!.findBar.step(forward !== false))
  ipcMain.on('ui:find-close', (e) => fromFindBar(e) && win!.findBar.close(true))
  // one picker at a time: a second press while it is open brings the window forward and opens no other (Windows QA
  // 2026-12-06 N9: each press stacked another picker)
  let folderPicking = false
  // the run card and the folder panel (main/terminal.ts, ui/terminal.ts): only their own page answers a run, never the
  // team page or a site (docs/decisions/20261206-terminal-pane-removed.md)
  ipcMain.handle('ui:term-state', (e) => (fromPanel(e) ? terminal.state() : null))
  ipcMain.on('ui:term-close', (e, id: unknown) => fromTerm(e) && typeof id === 'string' && terminal.close(id))
  // the person's answer to the AI's run, on the run card only
  ipcMain.on('ui:term-answer', (e, id: unknown, yes: unknown, shown: unknown, always?: unknown) => fromTerm(e) && typeof id === 'string' && terminal.answer(id, yes === true, shown, always))
  ipcMain.on('ui:term-escape', (e, id: unknown, shown: unknown) => fromTerm(e) && typeof id === 'string' && terminal.dismiss(id, shown))
  // the folder question: a folder it offered, the system's picker, or a new folder under ~/Trina
  ipcMain.on('ui:term-folder-choice', (e, id: unknown, shown: unknown, choice: unknown) => fromTerm(e) && typeof id === 'string' && terminal.answerFolder(id, shown, choice))
  ipcMain.on('ui:term-folder-pick', (e, id: unknown, shown: unknown) => {
    if (!fromTerm(e) || typeof id !== 'string' || folderPicking) return
    folderPicking = true
    void terminal.pickForFolder(id, shown, t(locale(), 'term.pickAny')).finally(() => { folderPicking = false })
  })
  ipcMain.on('ui:term-folder-new', (e, id: unknown, shown: unknown) => fromTerm(e) && typeof id === 'string' && terminal.newForFolder(id, shown))
  // the run card's "자동 모드로 바꾸기" (매번 묻기): the app's own mode sheet in front of the card
  ipcMain.on('ui:term-auto-mode', (e, id: unknown, shown: unknown) => fromTerm(e) && typeof id === 'string' && void terminal.autoFromCard(id, shown))
  // the card's page asks for its height (its content); the panel closes (Escape, its ✕)
  ipcMain.on('ui:term-size', (e, h: unknown) => fromTerm(e) && typeof h === 'number' && win!.cardSize(h))
  ipcMain.on('ui:term-panel-close', (e) => fromPanel(e) && terminal.openPanel(false))
  // the floating panel's page asks for its height (its content); from the panel's own view only
  // (the panel's own view only, never the card's: fromPanel takes both)
  ipcMain.on('ui:term-panel-size', (e, h: unknown) => fromPanel(e) && e.sender === win!.side.webContents && typeof h === 'number' && win!.panelSize(h))
  // "Asked in the chat '…'": open that chat
  ipcMain.on('ui:term-open-chat', (e, chatId: unknown) => fromTerm(e) && typeof chatId === 'string' && /^[A-Za-z0-9_-]{1,100}$/.test(chatId) && void win?.openPage(`/c/${chatId}`))
  // the folder panel's Stop (Ctrl-C, then the run ends with what it started), for the person signed in now
  ipcMain.on('ui:term-stop', (e, id: unknown) => {
    if (!fromPanel(e) || typeof id !== 'string' || !win) return
    void win.terminalPerson().then((me) => { const team = win?.team?.id; if (me && team) void terminal.stopFromPanel(id, { team, me }) })
  })
  // the folder panel: the first link's question (send / combine, the team's files, not now, GitHub mode)
  ipcMain.on('ui:term-link-answer', (e, choice: unknown) => {
    if (!fromPanel(e) || !win) return
    void win.terminalPerson().then((me) => { const team = win?.team?.id; if (me && team) void terminal.answerLink(team, me, choice, win!.syncHttp()).catch(() => {}) })
  })
  // the folder panel: unlink the chat's folder (the next run asks for one again; nothing on the computer changes)
  ipcMain.on('ui:term-unlink', (e) => fromPanel(e) && terminal.unlinkFromPanel())
  // the folder panel's Claude Code session (one it shows): the team page opens its review; the panel closes
  ipcMain.on('ui:term-claude-open', (e, id: unknown) => {
    if (!fromPanel(e) || typeof id !== 'string' || id.length > 100 || !terminal.claudeShown(id) || !win?.app) return
    if (!win.app.webContents.isDestroyed()) win.app.webContents.send('bridge:terminal-claude-open', id)
    terminal.openPanel(false)
  })
  // the folder panel's sub-agent (one it shows for the chat on screen): the team page scrolls to its step and opens it
  ipcMain.on('ui:term-agent-open', (e, id: unknown) => {
    if (!fromPanel(e) || typeof id !== 'string' || id.length > 100 || !terminal.agentShown(id) || !win?.app) return
    if (!win.app.webContents.isDestroyed()) win.app.webContents.send('bridge:terminal-agent-open', id)
  })
  // GitHub mode: the repository the person picked on the pane's own bar (one of the list it showed)
  ipcMain.on('ui:term-pick-repo', (e, id: unknown, shown: unknown, full: unknown) => fromTerm(e) && typeof id === 'string' && terminal.pickRepo(id, shown, full))
  // GitHub mode: the synced line's quiet "use a GitHub repository instead" opens the repository step on the bar
  ipcMain.on('ui:term-use-github', (e) => {
    if (!fromPanel(e) || !win) return
    void win.terminalPerson().then((me) => { const team = win?.team?.id; if (me && team) void terminal.useGitHub(team, me, win!.syncHttp()).catch(() => {}) })
  })
  // GitHub mode: an admin's "Switch back to normal sync" on the GitHub line (confirmed on the bar; the server checks the role)
  ipcMain.on('ui:term-reset-github', (e) => {
    if (!fromPanel(e) || !win) return
    void win.terminalPerson().then((me) => { const team = win?.team?.id; if (me && team) void terminal.resetGitHub(team, me, win!.syncHttp()).catch(() => {}) })
  })
  // the folder panel's Open in Finder / Explorer / Files: the chat's linked folder as the app knows it (never a path
  // from a page)
  ipcMain.on('ui:term-reveal', (e) => {
    // taken only once the panel has been where it is for its moment (review M1), as Unlink and Stop
    if (!fromPanel(e) || !terminal.panelSettled()) return
    const f = terminal.folder()
    if (f.chosen && f.path && !f.missing && existsSync(f.path)) void shell.openPath(f.path)
  })
  ipcMain.on('ui:term-copy', (e, text: unknown) => fromPanel(e) && typeof text === 'string' && clipboard.writeText(text))
  // the folder sync's Get: the videos, pictures and large files that are only on the team (main/sync/engine.ts)
  ipcMain.on('ui:term-sync-media', (e) => {
    if (!fromPanel(e) || !win) return
    void win.terminalPerson().then((me) => { const team = win?.team?.id; if (me && team) void terminal.syncGetMedia(team, me, win!.syncHttp()).catch(() => {}) })
  })
  // the folder panel's Choose folder / Change: the folder linked to the shown chat's project on this computer
  ipcMain.on('ui:term-folder', async (e) => {
    const project = terminal.shownProject
    if (!fromPanel(e) || !win || !project) return
    if (folderPicking) { win.win.focus(); return }
    folderPicking = true
    try {
      const L = locale()
      // a chat with no project links a folder of its own: "this chat", never a blank project name
      const pick = project.chat || !project.name ? t(L, 'term.pickChatFolder') : t(L, 'term.pickFolder', { project: project.name })
      const r = await dialog.showOpenDialog(win.win, { title: pick, message: pick, buttonLabel: t(L, 'term.pickButton'), defaultPath: terminal.folder().path ?? homedir(), properties: ['openDirectory', 'createDirectory'] })
      // another project's linked folder, inside it or around it: refused, said in the folder panel (Choose folder)
      // the picker's answer cleaned as the folder question's is (a trailing "/", a file: its folder; terminal.ts pickedFolder)
      const picked = r.canceled ? null : pickedFolder(r.filePaths[0])
      if (picked && terminal.shownProject?.id === project.id) terminal.setProjectFolder(picked)
    } finally {
      folderPicking = false
    }
  })
  ipcMain.handle('ui:remove-team', (e, id: string) => (fromShell(e) ? win!.removeTeam(String(id)) : null))
  ipcMain.on('ui:open-team', (e, id: string) => fromShell(e) && void win!.openTeam(String(id)))
  // screen ④: the person's answer for the host it showed (AppWindow.answerLink)
  ipcMain.handle('ui:link-answer', (e, yes: unknown, host: unknown) => (fromShell(e) ? win!.answerLink(yes === true, String(host ?? '')) : null))
  // Cancel while a sleeping trial team starts (AppWindow.cancelWake)
  ipcMain.on('ui:cancel-wake', (e) => fromShell(e) && win!.cancelWake())
  ipcMain.on('ui:link-shown', (e, id: unknown) => fromShell(e) && typeof id === 'number' && win!.linkShown(id))
  ipcMain.on('ui:back', (e) => fromShell(e) && win!.back())
  ipcMain.on('ui:set-locale', (e, l: unknown) => fromShell(e) && setUiLocale(asUiLocale(l)))
  ipcMain.on('ui:retry', (e) => fromShell(e) && win!.retry())
  ipcMain.on('ui:offline-left', (e) => fromShell(e) && win!.leftOffline())
  // pane toolbar
  ipcMain.handle('ui:pane-state', (e) => (fromChrome(e) ? (win!.pane?.state() ?? null) : null))
  ipcMain.on('ui:pane-navigate', (e, url: string) => fromChrome(e) && void win!.pane?.userNavigate(String(url)))
  ipcMain.on('ui:pane-history', (e, dir: string) => fromChrome(e) && (dir === 'back' || dir === 'forward' || dir === 'reload') && win!.pane?.userHistory(dir))
  ipcMain.on('ui:pane-new-tab', (e) => fromChrome(e) && void win!.pane?.newTab())
  ipcMain.on('ui:pane-select', (e, id: string) => fromChrome(e) && win!.pane?.selectTab(String(id)))
  ipcMain.on('ui:pane-close-tab', (e, id: string) => fromChrome(e) && win!.pane?.closeTab(String(id)))
  ipcMain.on('ui:pane-close', (e) => fromChrome(e) && win!.pane?.hide())
  // ↗ in the toolbar: the page on screen in the person's own browser (security.ts openExternal: http/https only)
  ipcMain.on('ui:pane-open-external', (e) => {
    const url = fromChrome(e) ? win!.pane?.externalUrl() : null
    if (url) openExternal(url)
  })
  ipcMain.on('ui:pane-stop', (e) => fromChrome(e) && win!.pane?.stop())
  ipcMain.on('ui:pane-answer', (e, a: { id?: string; decision?: string }) => {
    if (!fromChrome(e) || !a?.id) return
    win!.pane?.answer(String(a.id), a.decision === 'always' ? 'always' : a.decision === 'once' ? 'once' : 'deny')
  })
  ipcMain.on('ui:pane-toolbar-height', (e, h: number) => {
    if (!fromChrome(e) || !Number.isFinite(h)) return
    win!.pane?.setToolbarHeight(h)
    // the toolbar rendered: the browser may be drawn under it (AppWindow.chromeUp)
    win!.chromeUp()
  })
  // the edge handle between the team page and the browser (AppWindow.paneDrag / paneKey)
  ipcMain.handle('ui:pane-width', (e) => (fromChrome(e) ? win!.paneWidth() : null))
  ipcMain.on('ui:pane-drag', (e, phase: unknown, edgeX: unknown) => {
    if (!fromChrome(e) || (phase !== 'start' && phase !== 'move' && phase !== 'end' && phase !== 'reset')) return
    win!.paneDrag(phase, typeof edgeX === 'number' && Number.isFinite(edgeX) ? edgeX : undefined)
  })
  ipcMain.on('ui:pane-resize-key', (e, key: unknown, shift: unknown) => fromChrome(e) && typeof key === 'string' && win!.paneKey(key.slice(0, 20), shift === true))
  ipcMain.handle('ui:pane-sites', (e) => (fromChrome(e) ? (win!.pane?.siteSettings() ?? { always: [], privateAlways: [], siteAccess: 'ask', teamAllowsAll: true }) : null))
  // the person's own setting, in the desktop's own screen (the pane toolbar). The team page has its own narrow channels
  // below (Settings > AI browser), where "all" needs the person's click on the app's own dialog. Either way the team's
  // policy is checked here: "all" is refused while the team does not allow it (pane.setSiteAccess).
  ipcMain.on('ui:pane-site-access', (e, v: unknown) => fromChrome(e) && win!.pane?.setSiteAccess(asSiteAccess(v)))
  ipcMain.on('ui:pane-site-remove', (e, host: string) => fromChrome(e) && win!.pane?.revokeSite(String(host)))
  ipcMain.on('ui:pane-sites-clear', (e) => fromChrome(e) && win!.pane?.revokeAllSites())

  // team page bridge (shared/src/desktop-bridge.ts); store: a Mac App Store or Microsoft Store build, where Settings >
  // Apps offers no installer
  ipcMain.on('bridge:info', (e) => {
    e.returnValue = fromApp(e) ? { global: DESKTOP_BRIDGE_GLOBAL, bridgeVersion: DESKTOP_BRIDGE_VERSION, appVersion: app.getVersion(), platform: process.platform, store: storeBuild(process), workFiles: workFilesVersion({ platform: process.platform, mas: process.mas }), workFilesWide: workFilesVersion({ platform: process.platform, mas: process.mas }) ? WORK_FILES_WIDE_VERSION : 0, downloads: !process.mas, localApps: process.mas ? 0 : LOCAL_APPS_BRIDGE_VERSION, dictation: process.mas ? 0 : dictation.version(), dictationScope: whisperWorker ? 'blocked' : 'all', googleSignIn: GOOGLE_SIGNIN_BRIDGE_VERSION, paneVersion: terminal.available ? (devAgent ? TERMINAL_BRIDGE_VERSION_DEV_ASK : TERMINAL_BRIDGE_VERSION_AUTO) : BROWSER_BRIDGE_VERSION, chromeProfiles: chromeProfiles ? 1 : 0, chromeLocal: chromeLocal?.available() ? 1 : 0, locale: chosenLocale(), shareIn: shareInbox ? 1 : 0, terminalRules: terminal.available ? 1 : 0, terminalChat: terminal.available ? TERMINAL_CHAT_BRIDGE_VERSION : 0, checkpoints: devCheckpoints && devAgent ? DEV_CHECKPOINTS_BRIDGE_VERSION : 0, device: deviceInfo({ userData: app.getPath('userData'), dataDirName: PRODUCT.desktopDataDir, systemVersion: process.getSystemVersion() }) } : null
  })
  // voice input on this Mac (main/dictation.ts): the team page's top frame only; the sound comes in as samples, the
  // words go back to that page alone, and a reload or another page ends its recording
  const dictationLanguage = (v: unknown) => (typeof v === 'string' ? v.slice(0, 8) : '')
  ipcMain.handle('bridge:dictation-check', (e, lang: unknown) => (fromApp(e) && !process.mas ? dictation.check(dictationLanguage(lang)) : { state: 'unavailable' }))
  ipcMain.handle('bridge:dictation-install', (e, lang: unknown) => {
    if (!fromApp(e) || process.mas) return 'failed'
    const language = dictationLanguage(lang)
    const page = e.sender
    return dictation.install(language, (percent) => { if (!page.isDestroyed()) page.send('bridge:dictation-progress', { language, percent }) })
  })
  ipcMain.handle('bridge:dictation-start', async (e, lang: unknown) => {
    if (!fromApp(e) || process.mas) return null
    const page = e.sender
    if (dictationPage !== page) {
      dictationPage = page
      // both go once either fires (a page reloaded ten times keeps no stale listeners)
      const end = () => {
        page.off('destroyed', end)
        page.off('did-navigate', end)
        if (dictationPage === page) { dictation.stopAll(); dictationPage = null }
      }
      page.once('destroyed', end)
      page.once('did-navigate', end)
    }
    return dictation.start(dictationLanguage(lang))
  })
  // app-led Chrome linking (main/chrome-profiles.ts): the team page lists the profiles, opens one, and answers the
  // app's pair requests (only the page that was asked)
  // the terminal's rules for Settings › Allowed for <app> (main/terminal.ts): the signed-in person's own on this computer;
  // the page may list and remove them, never add one
  ipcMain.handle('bridge:terminal-rules', async (e) => {
    if (!fromApp(e) || !terminal.available) return []
    const me = await win?.terminalPerson()
    const team = win?.team?.id
    return me && team ? terminal.rules(team, me).map((r) => ({ id: r.id, pattern: r.pattern, folder: r.folder, at: r.at })) : []
  })
  ipcMain.handle('bridge:terminal-remove-rule', async (e, id: unknown) => {
    if (!fromApp(e) || typeof id !== 'string') return false
    const me = await win?.terminalPerson()
    const team = win?.team?.id
    return !!(me && team && terminal.removeRule(team, me, id))
  })
  // the chat's folder chip and the run card's place (bridge terminalChat; docs/decisions/20261206-terminal-pane-removed.md):
  // the page says where its composer and chip are (the card takes only part of it: common/run-card-place.ts), opens the
  // app's own folder panel, and reads a run's output for its step: only a run this app ran for the person signed in to
  // the team shown, plain text, secrets masked (review B8). Nothing here answers a run.
  ipcMain.on('bridge:terminal-composer', (e, box: unknown) => fromApp(e) && win?.composerAt(asBox(box)))
  ipcMain.on('bridge:terminal-panel', (e, box: unknown) => fromApp(e) && terminal.available && win?.openFolderPanel(asBox(box) ?? { x: 0, y: 0, width: 0, height: 0 }))
  ipcMain.handle('bridge:terminal-chip', (e) => (fromApp(e) ? terminal.chip() : null))
  // Auto mode's sheet (docs/decisions/20261206-terminal-auto-mode.md): the page only opens it; the choice is made on the
  // app's own card and only there can 자동 be turned on. The page gets the mode chosen back (to save the person's value)
  ipcMain.handle('bridge:terminal-auto-mode', async (e, raw: unknown) => {
    if (!fromApp(e) || !terminal.available || !win) return null
    const team = win.team?.id
    const me = await win.terminalPerson()
    if (!team || !me || win.team?.id !== team) return null
    // only a tap on the pill comes from the page. The one-time question is never the page's: the app asks it itself,
    // just before the first run card (main/terminal.ts aiRun). A page that still asks for it (a team server before
    // 0.43.1 did, each time its composer mounted: app start, Home, every chat opened) gets no sheet (launch day 12-07).
    // The team value and whether the AI's connection can use Auto come from the app's own request to the team server
    // (security review of #1179, item 8)
    const o = (raw && typeof raw === 'object' ? raw : {}) as { first?: unknown; at?: unknown }
    if (o.first !== undefined) return null
    const facts = await autoFactsOf(win.syncHttp())
    if (!facts) return null
    // the pill's box (the page's CSS pixels): the sheet goes beside it, whole inside the window (run-card-place
    // anchoredRect); without one (an older page) it is placed like a run card. Only a place: a wrong box cannot put it
    // off screen
    const at = asBox(o.at)
    const w = win
    w.autoSheetAt(at)
    try {
      return await terminal.openAutoMode(team, me, {
        ...(facts.team ? { team: facts.team } : {}),
        ...(facts.off ? { off: facts.off } : {}),
      })
    } finally { w.autoSheetAt(null) }
  })
  ipcMain.handle('bridge:terminal-output', async (e, callId: unknown) => {
    if (!fromApp(e) || typeof callId !== 'string' || callId.length > 100 || !terminal.available) return null
    const me = await win?.terminalPerson()
    const team = win?.team?.id
    return me && team ? terminal.runOutput(team, me, callId) : null
  })
  // the chat's linked folder's Claude Code sessions, read-only (docs/decisions/20261207-continue-claude-session.md): only
  // for the window that asked, the person signed in to the team shown, and the folder the chip shows; nothing is sent
  ipcMain.handle('bridge:terminal-claude-sessions', async (e) => {
    const folder = await claudeFolderFor(e)
    if (!folder) return { folder: null, sessions: [] }
    try {
      return { folder, sessions: await listClaudeSessions(folder, { dataDir: claudeDataDir({ env: process.env, home: homedir() }) }) }
    } catch (err) {
      debug('claude sessions not listed', String(err))
      return { folder, sessions: [] }
    }
  })
  ipcMain.handle('bridge:terminal-claude-summary', async (e, id: unknown) => {
    if (typeof id !== 'string' || id.length === 0 || id.length > 100) return null
    const folder = await claudeFolderFor(e)
    if (!folder) return null
    try {
      return await summarizeClaudeSession(folder, id, { dataDir: claudeDataDir({ env: process.env, home: homedir() }) })
    } catch (err) {
      debug('claude session not summarized', String(err))
      return null
    }
  })
  // the Home list (docs/decisions/20261208-claude-session-home.md): recent sessions of any folder, metadata only
  ipcMain.handle('bridge:terminal-claude-recent', async (e) => {
    if (!(await claudeTeamFor(e))) return []
    try {
      return await listRecentClaudeSessions({ dataDir: claudeData(), home: homedir() })
    } catch (err) {
      debug('recent claude sessions not listed', String(err))
      return []
    }
  })
  ipcMain.handle('bridge:terminal-claude-summary-by-id', async (e, id: unknown) => {
    if (typeof id !== 'string' || id.length === 0 || id.length > 100) return null
    if (!(await claudeTeamFor(e))) return null
    try {
      const found = await findClaudeSession(id, { dataDir: claudeData() })
      return found ? await summarizeClaudeSession(found.folder, id, { dataDir: claudeData() }) : null
    } catch (err) {
      debug('claude session not summarized', String(err))
      return null
    }
  })
  // link a chat to the folder of a session: the folder comes from the session's own cwd, never from the page; the folder
  // question's rules decide (terminal.linkChatFolder)
  ipcMain.handle('bridge:terminal-claude-link', async (e, chatId: unknown, id: unknown) => {
    if (typeof chatId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(chatId) || typeof id !== 'string' || id.length === 0 || id.length > 100) return false
    try {
      const team = await claudeTeamFor(e)
      if (!team) return false
      const found = await findClaudeSession(id, { dataDir: claudeData() })
      if (!found || !win || win.team?.id !== team || e.sender !== win.app?.webContents) return false
      return await terminal.linkChatFolder(team, chatId, found.folder)
    } catch (err) {
      debug('claude session folder not linked', String(err))
      return false
    }
  })
  // Local Claude Code checkpoints (docs/decisions/20261208-local-claude-checkpoints.md): a turn's diff and Undo, only in
  // the chat's own linked folder on this computer (refused as the runner refuses it), for the window that asked and the
  // person signed in to the team shown; the page names the chat and checkpoint numbers, never a path
  const checkpointFolder = async (e: IpcMainInvokeEvent, chatId: unknown): Promise<string | null> => {
    if (!devCheckpoints || typeof chatId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(chatId)) return null
    const team = await claudeTeamFor(e)
    if (!team) return null
    const f = await terminal.chatFolder(team, chatId)
    return 'folder' in f ? f.folder : null
  }
  ipcMain.handle('bridge:checkpoints-diff', async (e, o: unknown) => {
    const x = (o && typeof o === 'object' ? o : {}) as { chatId?: unknown; before?: unknown; after?: unknown }
    const folder = await checkpointFolder(e, x.chatId)
    if (!folder || !devCheckpoints) return { ok: false, code: 'no_folder' }
    return devCheckpoints.diff(folder, x.chatId as string, Number(x.before), Number(x.after))
  })
  ipcMain.handle('bridge:checkpoints-undo', async (e, o: unknown) => {
    const x = (o && typeof o === 'object' ? o : {}) as { chatId?: unknown; before?: unknown; force?: unknown }
    const folder = await checkpointFolder(e, x.chatId)
    if (!folder || !devCheckpoints) return { ok: false, code: 'no_folder' }
    return devCheckpoints.undo(folder, x.chatId as string, Number(x.before), x.force === true)
  })
  ipcMain.handle('bridge:chrome-profiles-list', (e) => (fromApp(e) && chromeProfiles ? chromeProfiles.list() : []))
  ipcMain.handle('bridge:chrome-profiles-find', (e, mark: unknown) => (fromApp(e) && chromeProfiles ? chromeProfiles.find(mark) : null))
  ipcMain.handle('bridge:chrome-profiles-connect', (e, p: unknown) => (fromApp(e) && chromeProfiles && p && typeof p === 'object' ? chromeProfiles.connect(p as { browser: unknown; dir: unknown }) : 'failed'))
  ipcMain.handle('bridge:chrome-profiles-open', (e, p: unknown) => (fromApp(e) && chromeProfiles && p && typeof p === 'object' ? chromeProfiles.open(p as { browser: unknown; dir: unknown; page?: unknown }) : 'failed'))
  ipcMain.on('bridge:chrome-pair-answer', (e, id: unknown, r: unknown) => { if (fromApp(e)) chromeProfiles?.answer(e.sender, id, r) })
  ipcMain.handle('bridge:chrome-local-get', (e) => (fromApp(e) && chromeLocal?.available() ? chromeLocal.state() : null))
  ipcMain.handle('bridge:chrome-local-set', (e, on: unknown) => (fromApp(e) && chromeLocal?.available() && typeof on === 'boolean' ? chromeLocal.set(on) : null))
  // a refused microphone is turned on again in the system's settings (a fixed address; the page names nothing): macOS
  // System Settings › Privacy & Security › Microphone, Windows Settings › Privacy & security › Microphone
  ipcMain.on('bridge:mic-settings', (e) => {
    if (!fromApp(e)) return
    const page = process.platform === 'darwin' ? 'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone' : process.platform === 'win32' ? 'ms-settings:privacy-microphone' : null
    if (page) void shell.openExternal(page).catch(() => {})
  })
  ipcMain.on('bridge:dictation-push', (e, id: unknown, samples: unknown) => fromApp(e) && e.sender === dictationPage && typeof id === 'number' && samples instanceof Float32Array && dictation.push(id, samples))
  ipcMain.on('bridge:dictation-stop', (e, id: unknown) => fromApp(e) && e.sender === dictationPage && typeof id === 'number' && dictation.stop(id))
  ipcMain.on('bridge:dictation-cancel', (e, id: unknown) => fromApp(e) && e.sender === dictationPage && typeof id === 'number' && dictation.cancel(id))
  ipcMain.handle('bridge:browser-run', async (e, raw: unknown) => {
    const call = BrowserCall.safeParse(raw)
    const callId = typeof (raw as { callId?: unknown })?.callId === 'string' ? (raw as { callId: string }).callId.slice(0, 100) : 'invalid'
    if (!fromApp(e)) return errorResult(callId, 'The browser pane is not available to this page.')
    if (!call.success) return errorResult(callId, 'Malformed browser call.')
    // Local Claude Code (docs/decisions/20261208-dev-mode-local-claude.md, main/dev-agent.ts): the person's own `claude`
    // in the chat's linked folder; only where the terminal runs (not the store builds), for the person this app checked
    // is signed in to the open team, talking to that team only
    if (call.data.tool === DEVAGENT_RUN_CALL || call.data.tool === DEVAGENT_STOP_CALL) {
      if (!devAgent) return errorResult(call.data.callId, 'Local Claude Code is not in this version of the app.')
      if (call.data.tool === DEVAGENT_STOP_CALL) {
        const turnId = typeof call.data.args.turnId === 'string' ? call.data.args.turnId : ''
        devAgent.stop(turnId)
        return { callId: call.data.callId, ok: true, content: [] }
      }
      const team = win!.team?.id
      if (!team) return errorResult(call.data.callId, 'No team is open in the desktop app.')
      const me = await win!.terminalPerson()
      if (!me || win!.team?.id !== team || (call.data.user !== undefined && call.data.user !== me)) return errorResult(call.data.callId, 'Who is signed in could not be checked. Sign in and try again.')
      const http = win!.devAgentHttp()
      if (!http) return errorResult(call.data.callId, 'No team is open in the desktop app.')
      const args = call.data.args
      if (args.turnId !== call.data.turnId || args.chatId !== call.data.chatId) return errorResult(call.data.callId, 'bad_call: Malformed Local Claude Code call.')
      // no folder linked (a chat just started from Home): the folder question on the card first, then the run
      return devAgent.run(call.data.callId, args, { http, folder: await terminal.chatFolderAsk(team, me, { callId: call.data.callId, chatId: call.data.chatId, turnId: call.data.turnId }) })
    }
    // the terminal tools (main/terminal.ts): on the open team's tabs of the call's chat; a run waits for the person's yes
    // on the terminal pane's own bar, never the page's
    if (isTerminalTool(call.data.tool) || call.data.tool === FOLDER_SYNC_CALL || call.data.tool === TERMINAL_TURN_CALL || call.data.tool === TERMINAL_CHECK_CALL || call.data.tool === TERMINAL_WRITE_CALL || call.data.tool === TERMINAL_BLOCKED_CALL || call.data.tool === TERMINAL_PROMPT_CALL) {
      const team = win!.team?.id
      if (!team) return errorResult(call.data.callId, 'No team is open in the desktop app.')
      // the person signed in to this team, as the app itself checks it (the tabs and rules are theirs)
      const me = await win!.terminalPerson()
      if (!me || win!.team?.id !== team) return errorResult(call.data.callId, 'Who is signed in could not be checked. Sign in and try again.')
      // the turn's folder sync (docs/decisions/20261202-folder-sync.md): the chat's folder before the AI starts
      if (call.data.tool === FOLDER_SYNC_CALL) return terminal.turnSync(team, me, call.data, win!.syncHttp())
      // Auto mode (docs/decisions/20261206-terminal-auto-mode.md): the turn-start report and the rule check read only; the
      // write needs this computer's own 자동 and a verdict (main/terminal.ts). The app reports no pane version that asks
      // for them until its mode sheet ships (TERMINAL_BRIDGE_VERSION_AUTO)
      if (call.data.tool === TERMINAL_TURN_CALL) return terminal.autoTurn(team, me, call.data)
      if (call.data.tool === TERMINAL_CHECK_CALL) return terminal.autoCheck(team, me, call.data)
      if (call.data.tool === TERMINAL_WRITE_CALL) return terminal.aiWrite(team, me, call.data, win!.teamIo())
      if (call.data.tool === TERMINAL_PROMPT_CALL) return terminal.aiPrompt(team, me, call.data)
      if (call.data.tool === TERMINAL_BLOCKED_CALL) return terminal.aiBlocked(team, me, call.data, win!.teamIo(), win!.syncHttp())
      return terminal.aiCall(team, me, call.data, win!.teamIo(), win!.syncHttp())
    }
    if (!win!.pane) return errorResult(call.data.callId, 'The browser pane is not available (no team is open).')
    const pane = win!.pane
    // the pane's data must belong to the person signed in now (common/browser-owner.ts)
    if (!(await win!.ensureBrowserOwner().catch(() => false))) return errorResult(call.data.callId, 'The browser identity could not be verified. Sign in and try again.')
    if (!fromApp(e) || win!.pane !== pane) return errorResult(call.data.callId, 'The browser pane changed while identity was checked. Try again.')
    return pane.run({ ...call.data, tool: call.data.tool })
  })
  ipcMain.on('bridge:browser-cancel', (e, callId: string) => {
    if (!fromApp(e)) return
    win!.pane?.cancel(String(callId))
    terminal.cancel(String(callId))
  })
  // apps on this computer (main/local-apps.ts): only the open team's page, for that team; the app's own dialog asks
  // before a command runs, and the page never answers it
  ipcMain.handle('bridge:local-run', async (e, raw: unknown): Promise<LocalResult> => {
    const callId = typeof (raw as { callId?: unknown })?.callId === 'string' ? (raw as { callId: string }).callId.slice(0, 100) : 'invalid'
    const team = fromApp(e) ? win?.team?.id : undefined
    if (!team || !localApps) return { callId, ok: false, failure: 'not_desktop', error: 'no team is open in the desktop app' }
    const call = LocalCall.safeParse(raw)
    if (!call.success) return { callId, ok: false, failure: 'failed', error: 'malformed call' }
    return localApps.apps.call(team, call.data)
  })
  ipcMain.on('bridge:local-cancel', (e, callId: unknown) => fromApp(e) && typeof callId === 'string' && localApps?.apps.cancel(callId.slice(0, 100)))
  ipcMain.on('bridge:local-stop', (e, id: unknown) => {
    const team = fromApp(e) ? win?.team?.id : undefined
    if (team && typeof id === 'string') localApps?.apps.stop(team, id.slice(0, 100))
  })
  ipcMain.handle('bridge:local-running', (e) => { const team = fromApp(e) ? win?.team?.id : undefined; return team && localApps ? localApps.apps.runningIds(team) : [] })
  ipcMain.handle('bridge:local-settings', (e, id: unknown, values: unknown) => { const team = fromApp(e) ? win?.team?.id : undefined; return team && localApps ? localApps.setSettings(team, id, values) : 'unavailable' })
  ipcMain.handle('bridge:local-setting-names', (e, id: unknown) => { const team = fromApp(e) ? win?.team?.id : undefined; return team && localApps ? localApps.settingNames(team, id) : [] })
  // Settings › Connectors' "Programs connected on this computer": the ids confirmed for this team, and Remove (the next
  // call asks again); never a value or a command
  ipcMain.handle('bridge:local-connected', (e) => { const team = fromApp(e) ? win?.team?.id : undefined; return team && localApps ? localApps.connected(team) : [] })
  ipcMain.handle('bridge:local-forget', (e, id: unknown) => { const team = fromApp(e) ? win?.team?.id : undefined; return team && localApps ? localApps.forget(team, id) : false })
  ipcMain.on('bridge:pane', (e, what: string) => {
    if (!fromApp(e) || !win?.pane) return
    // the team page's Browser entry: the person's own (common/keyboard-focus.ts keyboardTaken)
    if (what === 'open' || what === 'close' || what === 'toggle') win.paneByPerson(what)
  })
  ipcMain.handle('bridge:pane-state', (e) => (fromApp(e) ? win!.paneStateForPage() : null))
  ipcMain.handle('bridge:connection', (e) => (fromApp(e) ? win!.connection() : null))
  // Windows: a press on a notification's button that reaches no live Notification object (Action Center after the
  // object is gone): "Mark as read" of a notification this run made (common/notify.ts activated); the live object's
  // own 'action' and this one read once together
  if (process.platform === 'win32') Notification.handleActivation((a) => win?.notificationActivated(a))
  ipcMain.on('bridge:notify', (e, n: { title?: string; body?: string; tag?: unknown; open?: unknown; read?: unknown }) => fromApp(e) && win!.notify({ title: String(n?.title ?? ''), body: String(n?.body ?? ''), tag: n?.tag, open: n?.open, read: n?.read }))
  // Settings › Notifications' "Test notification": shown while focused too, with the app's own words (the page gives
  // none), a few a minute apart from the others; the answer says whether the system took it ('off': notifications are
  // off for the app in the system's settings)
  ipcMain.handle('bridge:notify-test', (e) => (fromApp(e) ? win!.testNotify() : 'unsupported'))
  // session markers (docs/DECISIONS.md): the dock shows how many chats and rooms want the person, at 0 a dot while rooms
  // have unread messages the number does not count. setBadgeCount(0) clears the dot too: both set the Dock's one label.
  // Windows: the same count (1-9, 9+) or dot drawn over the taskbar button (common/taskbar-badge.ts); Linux: the
  // launcher's count where the desktop reads it (GNOME and KDE docks with the Unity count), no dot there.
  ipcMain.on('bridge:badge', (e, n: unknown, dot: unknown) => {
    if (!fromApp(e)) return
    const badge = dockBadgeOf(n, dot)
    if (process.platform === 'darwin') {
      if (badge === DOCK_DOT) app.dock?.setBadge(DOCK_DOT)
      else app.setBadgeCount(badge)
    } else if (process.platform === 'win32') {
      taskbarBadge = badge
      showTaskbarBadge()
    } else if (process.platform === 'linux') app.setBadgeCount(badge === DOCK_DOT ? 0 : badge)
  })
  ipcMain.handle('bridge:focus', (e) => (fromApp(e) ? win!.teamFocused() : false))
  ipcMain.on('bridge:open-teams', (e) => fromApp(e) && win!.showWelcome())
  // the team page's "다른 팀으로 전환" from a page that still asks for the menu under the pointer (team servers before
  // 2026-11-15): the app's own team screen as well. The floating menu over the rail is gone (owner 2026-11-15); the OS
  // menu's 팀 keeps every team and ⌘1–9.
  ipcMain.on('bridge:team-menu', (e) => fromApp(e) && win!.showWelcome())
  // the team page draws the address and "Switch team" under its sign-in card: no strip above it there
  ipcMain.on('bridge:host-line', (e, drawn: unknown) => fromApp(e) && win?.setPageHostLine(drawn === true))
  ipcMain.on('bridge:set-locale', (e, l: unknown) => fromApp(e) && setUiLocale(asUiLocale(l)))
  // the Mac's share menu and Windows' Send to (common/share-in.ts): the team page's top frame takes what waits, whole, and says when it is done
  ipcMain.handle('bridge:share-take', async (e) => {
    if (!fromApp(e) || !shareInbox) return null
    await shareInboxReady
    return shareInbox.take()
  })
  ipcMain.on('bridge:share-done', (e, id: unknown) => {
    if (fromApp(e) && shareInbox && typeof id === 'string') void shareInbox.done(id)
  })
  // 이미지 복사 (the image viewer, a picture's right-click menu): the PNG the page read through its own file routes goes on
  // the computer's clipboard as a picture; nothing is fetched here. Bytes that are no PNG the system can draw: false
  ipcMain.handle('bridge:copy-image', async (e, bytes: unknown) => {
    const png = fromApp(e) ? clipboardPng(bytes) : null
    if (!png || nativeImage.createFromBuffer(Buffer.from(png.buffer, png.byteOffset, png.byteLength)).isEmpty()) return false
    try {
      await clipboard.write([new ClipboardItem({ 'image/png': new Blob([png as BlobPart], { type: 'image/png' }) })])
      return true
    } catch {
      return false
    }
  })
  // the look chosen on the team page (Settings: light, dark or system) becomes the whole app's look (themeSource): the
  // app's own screens (the browser toolbar's ui.css) and the window's colour follow it, and so do the sites open in the
  // in-app browser: their prefers-color-scheme is now the app's theme, not the computer's. Only the team page may set it
  ipcMain.on('bridge:set-theme', (e, t: unknown) => {
    if (fromApp(e) && (t === 'light' || t === 'dark' || t === 'system') && nativeTheme.themeSource !== t) nativeTheme.themeSource = t
  })
  // the welcome steps' team files: the folder picked last gave nothing to read; 'mac-blocked' when macOS privacy kept the
  // app out of it (a word, never the error's text)
  // downloads with no save window: the page says it shows the notice, and asks for a saved file by its number only
  ipcMain.on('bridge:downloads-ready', (e) => fromApp(e) && win!.downloads.pageReady(e.sender))
  ipcMain.on('bridge:download-show', (e, id: unknown) => fromApp(e) && typeof id === 'number' && Number.isSafeInteger(id) && win!.downloads.show(id))
  ipcMain.handle('bridge:folder-problem', (e, name: unknown) => (fromApp(e) && e.senderFrame ? win!.folderProblem(e.senderFrame.origin, String(name ?? '').slice(0, 1024)) : null))

  // "Find work files on this computer" (main/work-files.ts): the page only asks; the app shows its own dialog, looks in
  // this process and hands out ids, never paths. A read takes an id of the latest look of the asking origin only.
  // part 5: the page may ask for the wide look and give the company's names (a flag and short words, never a path);
  // the app decides what it can see and lists every place in its own dialog first
  ipcMain.handle('bridge:work-files-scan', (e, ask: unknown) => (fromApp(e) && e.senderFrame ? win!.workFiles.scan(e.senderFrame.origin, scanAsk(ask)) : { state: 'unavailable' }))
  // part 5, a Mac: Full Disk Access (a probe that reads nothing), its Settings pane, a restart
  ipcMain.handle('bridge:work-files-full-disk', (e) => (fromApp(e) ? win!.workFiles.fullDisk() : 'unknown'))
  ipcMain.on('bridge:work-files-full-disk-settings', (e) => fromApp(e) && win!.workFiles.openFullDiskSettings())
  ipcMain.on('bridge:work-files-relaunch', (e) => { if (fromApp(e)) void win!.workFiles.relaunch() })
  ipcMain.on('bridge:work-files-stop', (e) => fromApp(e) && win!.workFiles.stop())
  // TC-3300: the files the person ticked, asked again in the app's own window before any is read (ids only, never a path)
  ipcMain.handle('bridge:work-files-add', (e, ids: unknown) => (fromApp(e) && e.senderFrame && Array.isArray(ids) && ids.length <= 100 && ids.every((id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,64}$/.test(id)) ? win!.workFiles.add(e.senderFrame.origin, ids as string[]) : { state: 'refused' }))
  // a file coming from its cloud first: the page hears so while it waits (bridge:work-files-reading, to the asking frame)
  const readWorkFile = (frame: Electron.WebFrameMain, fileId: string) =>
    win!.workFiles.read(frame.origin, fileId, (cloud) => { try { if (!frame.isDestroyed() && !frame.detached) frame.send('bridge:work-files-reading', { id: fileId, cloud }) } catch { /* the page is gone */ } })
  ipcMain.handle('bridge:work-files-read', (e, id: unknown) => (fromApp(e) && e.senderFrame ? readWorkFile(e.senderFrame, String(id ?? '').slice(0, 100)) : { ok: false, reason: 'unknown' }))
  ipcMain.on('bridge:work-files-settings', (e) => fromApp(e) && win!.workFiles.openSettings())
  // "Choose it yourself": a folder macOS kept the app out of, picked in the system's folder window (only a root's id)
  ipcMain.handle('bridge:work-files-pick', (e, id: unknown) => (fromApp(e) && e.senderFrame && (id === 'documents' || id === 'desktop' || id === 'downloads') ? win!.workFiles.pickRoot(e.senderFrame.origin, id) : { state: 'unavailable' }))
  // "Choose a folder…" (MAN-057): any folder the person picks in the system's folder window, after a look (no path from the page)
  ipcMain.handle('bridge:work-files-pick-folder', (e) => (fromApp(e) && e.senderFrame ? win!.workFiles.pickFolder(e.senderFrame.origin) : { state: 'unavailable' }))

  // Settings > AI browser on the team page (shared/src/desktop-bridge.ts DesktopBrowserSettings): read the setting, go
  // back to asking, remove one always-allowed site, clear them all. Nothing here makes the browser more open: "all" is
  // only a request, committed by the person's click on the app's own dialog (AppWindow.requestAllowAll).
  // a connector sign-in's return address: only for the team page's top frame at the team's own address (not its pinned
  // direct one), and it goes only there (common/sign-in-return.ts)
  ipcMain.handle('bridge:sign-in-return-open', (e) => (fromApp(e) && e.senderFrame && e.senderFrame.origin === win?.team?.origin ? signInReturn.open(e.senderFrame.origin) : null))
  ipcMain.on('bridge:sign-in-return-close', (e, port: unknown) => fromApp(e) && typeof port === 'number' && signInReturn.close(port))
  // the return address for sign-in codes: its port for the team page's top frame at the team's own address, which tells
  // its server (shared APP_RETURN_HEADER); the address hands codes only to that team's window (claimReturnedCode)
  ipcMain.handle('bridge:code-return-port', (e) => (fromApp(e) && e.senderFrame && e.senderFrame.origin === win?.team?.origin ? codeReturn.port() : null))
  // the app's key for that team's held sign-in codes (the sha256 of its proof, shared APP_RETURN_KEY_HEADER): the same
  // frame only; the proof itself never leaves the main process but on that team's claim (AppWindow.claimSignIn)
  // "Get a new link" on the team page of a team with no owner account yet (S5 expired, Google `no_owner`): the top frame
  // of the team on screen only; it carries nothing, the app asks the console for its own account's claim (finishSetup)
  ipcMain.on('bridge:finish-team-setup', (e) => { if (fromApp(e) && e.senderFrame && e.senderFrame.origin === win?.team?.origin) finishSetup('page') })
  ipcMain.handle('bridge:code-return-key', (e) => (fromApp(e) && e.senderFrame && e.senderFrame.origin === win?.team?.origin ? codeReturn.key(e.senderFrame.origin) : null))
  ipcMain.handle('bridge:browser-settings', (e) => (fromApp(e) ? (win!.browserSettings() ?? null) : null))
  ipcMain.handle('bridge:browser-access', async (e, v: unknown): Promise<AllowAllOutcome> => {
    if (!fromApp(e) || !win?.pane) return 'unavailable'
    if (v === 'ask') return win.pane.siteSettings().siteAccess === 'ask' ? 'unchanged' : (win.pane.setSiteAccess('ask'), 'changed')
    if (v === 'all') return win.requestAllowAll()
    return 'unavailable'
  })
  ipcMain.handle('bridge:browser-site-remove', (e, host: unknown) => {
    if (!fromApp(e) || !win?.pane) return null
    const s = win.pane.siteSettings()
    // only a host that is in the list (no other effect possible, but nothing unchecked reaches the store)
    if (typeof host === 'string' && host.length <= 300 && (s.always.includes(host) || s.privateAlways.includes(host))) win.pane.revokeSite(host)
    return win.pane.siteSettings()
  })
  ipcMain.handle('bridge:browser-sites-clear', (e) => {
    if (!fromApp(e) || !win?.pane) return null
    win.pane.revokeAllSites()
    return win.pane.siteSettings()
  })
}

// ------------------------------------------------------------------ menu

/** The OS menu's 팀 items: every team (⌘1–9, the open one ticked), then "팀 목록…" (add a team). */
function teamMenuItems(): MenuItemConstructorOptions[] {
  const tr = (k: UiKey) => t(locale(), k)
  const teamItems: MenuItemConstructorOptions[] = (win?.teamList() ?? []).map((x, i) => ({
    label: x.label,
    type: 'radio',
    checked: x.id === win?.team?.id,
    accelerator: i < 9 ? `CmdOrCtrl+${i + 1}` : undefined,
    click: () => void win?.openTeam(x.id),
  }))
  return [...teamItems, ...(teamItems.length ? [{ type: 'separator' as const }] : []), { label: tr('menu.teams'), click: () => win?.showWelcome() }]
}

/** The product's help pages: the docs on the website of its download page (none in an edition without one). */
const DOCS_URL = APP_DOWNLOADS.page ? new URL('/docs/', APP_DOWNLOADS.page).href : ''

function buildMenu() {
  const L = locale()
  const tr = (k: UiKey) => t(L, k)
  const mac = process.platform === 'darwin'
  // Settings of the open team (Cmd/Ctrl+,, as in every app); on the team list it opens the last team's
  const settings: MenuItemConstructorOptions = { id: 'settings', label: tr('menu.settings'), accelerator: 'CmdOrCtrl+,', click: () => void win?.openPage('/settings') }
  // a check now, with one line on what it found (updater.ts checkNow); none where the store or nothing updates the app
  const checkUpdates: MenuItemConstructorOptions[] = updater.mode === 'off' ? [] : [{ id: 'check-updates', label: tr('menu.checkUpdates'), click: () => void updater.checkNow() }]
  const help: MenuItemConstructorOptions[] = [
    // Settings › About with the report sheet open (a team server that has no reports shows About: version and source)
    { id: 'report-problem', label: tr('menu.reportProblem'), click: () => void win?.openPage('/settings/about?report=1') },
    ...(DOCS_URL ? [{ id: 'docs', label: tr('menu.docs'), click: () => void openExternal(DOCS_URL) }] : []),
    // Windows and Linux have no app menu: About and the update check are here, as in most apps there
    ...(mac ? [] : [{ type: 'separator' as const }, ...checkUpdates, { role: 'about' as const, label: tr('menu.about') }]),
  ]
  const template: MenuItemConstructorOptions[] = [
    ...(mac
      ? [{ label: PRODUCT.displayName, submenu: [{ role: 'about' as const, label: tr('menu.about') }, ...checkUpdates, { type: 'separator' as const }, settings, { type: 'separator' as const }, { role: 'hide' as const, label: tr('menu.hide') }, { role: 'hideOthers' as const, label: tr('menu.hideOthers') }, { role: 'unhide' as const, label: tr('menu.showAll') }, { type: 'separator' as const }, { role: 'quit' as const, label: tr('menu.quit') }] }]
      : []),
    // every item carries its label from the app's own strings: a role's default label follows the OS language,
    // which would mix two languages in one menu (docs/DECISIONS.md "언어")
    { label: tr('menu.edit'), submenu: [{ role: 'undo', label: tr('menu.undo') }, { role: 'redo', label: tr('menu.redo') }, { type: 'separator' }, { role: 'cut', label: tr('menu.cut') }, { role: 'copy', label: tr('menu.copy') }, { role: 'paste', label: tr('menu.paste') }, { role: 'selectAll', label: tr('menu.selectAll') },
      // the find bar over the screen in front (main/find-bar.ts); a page that takes Cmd/Ctrl+F itself keeps it: the menu
      // only gets a key the page left (common/find-bar.ts)
      { type: 'separator' },
      { id: 'find', label: tr('menu.find'), accelerator: 'CmdOrCtrl+F', click: () => win?.find('open') },
      { id: 'find-next', label: tr('menu.findNext'), accelerator: 'CmdOrCtrl+G', click: () => win?.find('next') },
      { id: 'find-prev', label: tr('menu.findPrev'), accelerator: 'Shift+CmdOrCtrl+G', click: () => win?.find('prev') },
      // Windows and Linux: Settings at the end of Edit (their apps' Edit › Preferences)
      ...(mac ? [] : [{ type: 'separator' as const }, settings])] },
    {
      label: tr('menu.view'),
      submenu: [
        { label: tr('menu.reload'), accelerator: 'CmdOrCtrl+R', click: () => win?.app?.webContents.reload() },
        { label: tr('menu.browser'), accelerator: 'CmdOrCtrl+Shift+B', click: () => win?.paneByPerson('toggle') },
        // the folder panel for every chat: the chat's folder and the programs the AI left running, each with Stop (also
        // for a team server too old for the page's chip: review B6)
        ...(terminal.available ? [{ id: 'run-panel', label: tr('menu.runPanel'), click: () => win?.openFolderPanel(null) } as MenuItemConstructorOptions] : []),
        { type: 'separator' },
        { role: 'resetZoom', label: tr('menu.actualSize') },
        { role: 'zoomIn', label: tr('menu.zoomIn') },
        { role: 'zoomOut', label: tr('menu.zoomOut') },
        { type: 'separator' },
        { role: 'togglefullscreen', label: tr('menu.fullScreen') },
        ...(dev ? [{ label: tr('menu.devtools'), accelerator: 'Alt+CmdOrCtrl+I', click: () => win?.app?.webContents.toggleDevTools() } as MenuItemConstructorOptions] : []),
      ],
    },
    // one item for the list and adding a team: both were the same screen
    { label: tr('menu.team'), submenu: teamMenuItems() },
    // a downloaded update (Windows, Mac): installs on quit or by itself when idle, or now from here
    ...(updater.ready ? [{ label: tr('update.ready.menu'), click: () => { updater.restartNow() } }] : []),
    {
      label: tr('menu.window'),
      role: 'windowMenu',
      submenu: [
        { role: 'minimize', label: tr('menu.minimize') },
        ...(process.platform === 'darwin'
          ? [{ role: 'zoom' as const, label: tr('menu.zoom') }, { type: 'separator' as const }, { role: 'front' as const, label: tr('menu.front') }]
          : [{ role: 'close' as const, label: tr('menu.close') },
              // closing the window leaves the app in the tray (./tray.ts): Quit is here and in the tray's menu
              { type: 'separator' as const }, { role: 'quit' as const, label: tr('menu.quit'), accelerator: 'Ctrl+Q' }]),
      ],
    },
    // the Help menu (on a Mac with the system's search field over the menus)
    { label: tr('menu.help'), role: 'help', submenu: help },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
  appTray?.menu()
}

// ------------------------------------------------------------- lifecycle

async function createWindow() {
  store = new TeamsStore(app.getPath('userData'))
  localApps ??= new LocalAppsHost({
    userData: app.getPath('userData'),
    preload: join(DIST, 'preload-local-confirm.cjs'),
    parent: () => (win && !win.win.isDestroyed() ? win.win : null),
    locale,
    teamLabel: (team) => win?.teamList().find((x) => x.id === team)?.label ?? '',
    // Settings shows whether the program runs now: told to the open team's page
    onChange: (team, id, running) => { if (win?.team?.id === team && win.app && !win.app.webContents.isDestroyed()) win.app.webContents.send('bridge:local-running', { id, running }) },
    // Connect pressed after the check stopped waiting: the open team's page checks the connection again
    onConfirmed: (team, id) => { if (win?.team?.id === team && win.app && !win.app.webContents.isDestroyed()) win.app.webContents.send('bridge:local-confirmed', { id }) },
    // the confirm opened or closed: the open team's page says so while it waits (it can sit behind other windows)
    onAsking: (team, s) => { if (win?.team?.id === team && win.app && !win.app.webContents.isDestroyed()) win.app.webContents.send('bridge:local-asking', s) },
  })
  consoleSignIn ??= new ConsoleSignIn({
    origin: consoleOrigin({ packaged: app.isPackaged, env: process.env }),
    userData: app.getPath('userData'),
    fetch: (url, init) => net.fetch(url, init),
    openExternal,
    locale,
    donePage: () => t(locale(), 'create.browserDone'),
  })
  const signin = consoleSignIn
  createTeam ??= new CreateTeam({
    signin,
    store: storeScreens,
    userData: app.getPath('userData'),
    locale,
    timeZone: () => Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC',
    changed: () => win?.createChanged(createTeam?.view().screen !== 'off'),
    openTeam: async (origin, label, path) => { await win?.openCreatedTeam(origin, label, path) },
    pollMs: dev && Number(process.env.MYCEL_DESKTOP_TEST_CREATE_POLL_MS) > 0 ? Number(process.env.MYCEL_DESKTOP_TEST_CREATE_POLL_MS) : undefined,
    // a development run's tests: a shorter gap after a claim (MYCEL_DESKTOP_TEST_FINISH_GAP_MS), never in a packaged app
    finishGapMs: dev && Number(process.env.MYCEL_DESKTOP_TEST_FINISH_GAP_MS) > 0 ? { page: Number(process.env.MYCEL_DESKTOP_TEST_FINISH_GAP_MS), link: Number(process.env.MYCEL_DESKTOP_TEST_FINISH_GAP_MS) } : undefined,
  })
  const create = createTeam
  // whether the console offers "Create a team for free" (asked once without a token; asked again later while unknown)
  const offer = () => {
    startOfferWatch(signin)
    return signin.knownOffer() ?? 'checking'
  }
  // the app restarted by itself to install an update: the page and window come back as they were (once)
  const resume = takeResume(app.getPath('userData'))
  win = new AppWindow({
    store,
    terminal,
    signInProof: (origin) => codeReturn.proof(origin),
    locale,
    distDir: DIST,
    pageScript: readFileSync(join(DIST, 'page-script.js'), 'utf8'),
    appVersion: app.getVersion(),
    classifier: new HostClassifier(testPublic, testMapped),
    suggestedTeam: kit.team,
    answerFileChoosers: answersFileChoosers(process.mas === true, app.isPackaged, process.env.MYCEL_DESKTOP_TEST_FILE_CHOOSER),
    macAppStore: storeScreens,
    createView: () => create.view(),
    createOffer: offer,
    // the Mac App Store build may not write to Downloads without the save window: it keeps the window
    downloadsDir: () => (process.mas ? null : (!app.isPackaged && process.env.MYCEL_DESKTOP_TEST_DOWNLOADS) || app.getPath('downloads')),
    onTeamsChanged: () => buildMenu(),
    quietStart: resume?.window,
    badgeCleared: () => {
      taskbarBadge = 0
      showTaskbarBadge()
      if (process.platform === 'linux') app.setBadgeCount(0)
    },
  })
  // the taskbar's count comes back on a new window (Windows keeps it per window)
  showTaskbarBadge()
  win.win.on('closed', () => {
    // quitting closes the window before will-quit: keep which team it showed (its cookies are written on quit)
    lastTeam = win?.team?.id ?? lastTeam
    win = undefined
    signInReturn.close()
  })
  buildMenu()
  const initial = dev ? process.env.MYCEL_DESKTOP_TEAM : undefined
  // set by the developer for this run: no "not run by us" question
  if (initial) await win.addTeam(initial, true)
  // a team was being made when the app closed: back to its starting screen ("You can close the app")
  else if (create.pending()) {
    win.showWelcome()
    create.start()
  } else if (await win.openLast(resume?.page ?? null, launchLink)) launchLink = null
  if (launchLink) {
    const link = launchLink
    launchLink = null
    if (isAppFinishSetupLink(link, LINK_SCHEME)) finishSetup('link')
    else win.offerLink(link)
  }
}

/** Windows: the last count or dot the page sent, drawn over the taskbar button of the window (none at 0) */
let taskbarBadge: number | typeof DOCK_DOT = 0
function showTaskbarBadge() {
  if (process.platform !== 'win32' || !win || win.win.isDestroyed()) return
  const o = overlayPng(taskbarBadge)
  try {
    if (!o) win.win.setOverlayIcon(null, '')
    else win.win.setOverlayIcon(nativeImage.createFromBuffer(o.png, { scaleFactor: 2 }), o.label === DOCK_DOT ? t(locale(), 'badge.dot') : t(locale(), 'badge.count', { n: o.label }))
  } catch (err) { debug('taskbar badge failed', String(err)) }
}

/** "Get a new link" for a team whose owner account is not made yet. From the team page's own button (`page`, the bridge
 * call): the owner claim of the account's own team, opened in this window. From a link outside the app (`link`: any web
 * page can open one): never while the owner setup page (S5) is on screen, and only to the app's own confirm screen
 * ("You already have a team · Open it"); the claim is asked only by the person's press there. CreateTeam.finishSetup
 * also ignores one right after a claim, and asks one at a time. */
function finishSetup(from: 'page' | 'link') {
  if (!win || win.win.isDestroyed() || !createTeam) return
  if (from === 'link' && win.showsOwnerSetup()) {
    handoffLog('finish-setup link ignored: the owner setup page is on screen')
    return
  }
  const skipped = createTeam.finishSetup(from)
  if (skipped) handoffLog(`finish-setup ignored: ${skipped}`)
}

// write cookies of the open team (page and browser) to disk before quitting. The window is already closed by
// will-quit (Cmd+Q, Quit, the last window on Windows), so the team is the one it showed last (lastTeam).
let flushed = false
let lastTeam: string | undefined

// only the app that holds the lock
if (primary) {
  app.whenReady().then(async () => {
    const uiSes = session.fromPartition('mycel-ui')
    uiSes.protocol.handle(UI_SCHEME, serveUi)
    for (const s of [uiSes, session.defaultSession]) {
      s.setPermissionRequestHandler((_wc, _p, done) => done(false))
      s.setPermissionCheckHandler(() => false)
    }
    // nothing in this app may create <webview> or open windows on its own
    app.on('web-contents-created', (_e, wc) => {
      wc.on('will-attach-webview', (ev) => ev.preventDefault())
    })
    registerIpc()
    chromeProfiles?.start()
    windowStarted = true
    await createWindow()
    // Windows and Linux: an icon in the notification area keeps the app reachable after its window closes (./tray.ts)
    if (appTray) void appTray.start()
    // Windows: Send to › <app> (the shortcut, and the files this start was given)
    keepSendToShortcut()
    if (launchSendTo?.length) void receiveSendTo(launchSendTo)
    launchSendTo = null
    updater.start()
    // the local helper for the person's own AI apps: set up after the window is up, in the background (first run, after
    // an update; then checked every hour, which acts only after a failed download or a day; nothing when it is off)
    if (chromeLocal) {
      const check = () => void chromeLocal.ensure().catch((err) => console.warn('[desktop] chrome-local setup failed', String((err as Error)?.message ?? err)))
      setTimeout(check, 5000)
      setInterval(check, 60 * 60_000).unref()
    }
    // still the old version after the update was installed twice on quit: one plain line with the download page
    if (updateFailed) void updater.offerDownload(updateFailed)
  })

  app.on('second-instance', (_e, argv) => {
    if (win && !win.win.isDestroyed()) {
      if (win.win.isMinimized()) win.win.restore()
      win.win.focus()
    } else if (windowStarted && !win && !linkFromArgv(argv)) {
      // started again from the Start menu or the desktop while the app runs in the tray: the window comes back, as a
      // click on the Dock does on a Mac (a link opens it through onLink below)
      void createWindow()
    }
    // Windows: Explorer's Send to (a start with the shortcut's marker and the picked files)
    const sent = sendToWanted && shareInbox ? sendToPaths(argv) : null
    if (sent) { if (sent.length) void receiveSendTo(sent); return }
    // Windows and Linux: a link opens a second instance with the link as an argument
    const link = linkFromArgv(argv)
    linkLog('second-instance', link)
    if (link) onLink(link)
  })
  app.on('activate', () => {
    if (!win) void createWindow()
  })
  // write cookies of the open team (page and browser) to disk before quitting (lastTeam, flushed: above)
  app.on('before-quit', () => { debug('before-quit'); appTray?.stop(); terminal.closeAll(); localApps?.apps.stopAll(); dictation.stopAll(); chromeProfiles?.stop(); localEngines?.stopAll(); devAgent?.stopAll() })
  app.on('will-quit', (e) => {
    debug('will-quit', flushed)
    // every program an app on this computer started ends with the app: asked to stop first (before-quit, and here),
    // killed on the last pass, after which no timer of the app runs to finish one that ignored it
    localApps?.apps.stopAll(undefined, flushed)
    if (flushed) return
    e.preventDefault()
    const id = win?.team?.id ?? lastTeam
    const sessions = id ? [session.fromPartition(partitionFor(id, 'app')), session.fromPartition(partitionFor(id, 'browser'))] : []
    debug('flushing cookies of', id ?? 'no team')
    void Promise.race([Promise.all(sessions.map((s) => s.cookies.flushStore().catch(() => {}))), new Promise((r) => setTimeout(r, 2000))]).finally(() => {
      flushed = true
      // quit again from a new task: a quit asked while Electron still handles the one just held back is ignored (the
      // first Cmd+Q only closed the window)
      setTimeout(() => app.quit(), 0)
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform === 'darwin') return
    // Windows, Linux: the app stays in the tray as a Mac app in the Dock (./tray.ts); no icon made: it quits
    if (appTray?.active) return appTray.closedToTray()
    app.quit()
  })
}
