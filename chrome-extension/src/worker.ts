// The extension's service worker: listeners first (a worker woken by an event must find them at the top level), then
// the connection. The popup talks to it with chrome.runtime messages (popup.ts).
import { runningCalls, stopAllRuns, stopRun, WINDOW_CLOSED, workingRuns } from './calls'
import { connect, linked, rename, unlink } from './link'
import { cancelPairing, cleanLabel, deniedConnect, installPairingListeners, pairState, profileEmail, shouldAskEmail, startPairing, teamOrigin, wantPairing } from './pairing'
import { live, loadLink, refreshBadge, rememberedLocale, saveLink } from './state'

/** the popup's last rename could not be kept (offline): it says so once */
let renameFailed = false
import { browserLabel } from './ids'
import { installRunListeners, setBusyRuns, setRunClosedHandler, sweepRuns, sweepStray, tasksActive } from './runs'
import { installTabListeners, setUserStopHandler } from './tabs'
import { answerAsk } from './history'
import { PANEL_COMMAND, panelMessage } from './panel-worker'
import { installPanelPorts } from './panel-targets'
import { answerAsk as answerLocalAsk, askProfiles, askView, autoLocal, noticeOff, checkLocal, enableLocal, probeHelper, renameLocal, setAllProfiles, connectAll, disconnectClient, localStatus, offerToOthers, removeLocalSite, setLocalAllSites, markSetupStarted, setupApps, skipProfile, turnOffLocal, uninstallLocal, watchSetup, type LocalStatus } from './local'
import { CHROME_LOCAL_UNINSTALL_URL } from '../../shared/src/chrome-local'
import { armAutoPair, autoPair, tellApp } from './app-hello'
import { openWelcome, showLinkedTab } from './welcome-tab'
import { allowPair, loadTaint, secretNotices } from './taint'
import { currentMark, markName, oneProfile, setMarkNameSource } from './title-mark'

/** a secret-guard notice stays in the popup this long */
const SECRET_NOTICE_MS = 60 * 60_000

export interface PopupStatus {
  linked: boolean
  origin?: string
  team?: string
  user?: string
  /** what the person called this browser profile at Connect */
  label?: string
  /** the name an empty Connect field falls back to ("Chrome on Mac") */
  suggestedLabel: string
  /** the profile's Google account, when the extension may read it: the Connect field starts with it */
  email?: string
  /** Connect asks Chrome, once, for the permission to read that account (an empty field then becomes the email) */
  askEmail: boolean
  /** the last Connect's Chrome prompt was answered No (the popup was closed then): it says so once */
  denied?: true
  online: boolean
  /** the tasks working now, each with its own Stop */
  runs: { id: string; title: string; tabs: number }[]
  stopped: boolean
  renameFailed: boolean
  pair: Awaited<ReturnType<typeof pairState>>
  /** the person's language as the team told it (also the last team's, after Disconnect): the popup speaks it (else
   * the language of the team page in front at Connect, else the browser's) */
  locale?: string
  /** standalone: the person's own AI apps on this computer (local.ts) */
  local: LocalStatus
  /** mac, win, linux, cros: the setup command is offered on a Mac only for now */
  platform: string
  /** this extension's version: the setup command of the same version */
  version: string
  /** secrets the guard kept from going to another site lately (taint.ts), newest first: masked, never the value */
  secrets: { id: string; masked: string; from: string; to: string; allowed: boolean }[]
}

installTabListeners()
// a link made from the icon: the desktop app learns which profile holds it
installPairingListeners(async () => { await linked(); void tellApp() })
installRunListeners()
installPanelPorts()
// the shortcut opens the side panel of the window it was pressed in (a user gesture, as Chrome requires)
chrome.commands.onCommand.addListener((command, tab) => {
  if (command !== PANEL_COMMAND) return
  // at once (an await first would lose the gesture)
  if (tab?.windowId !== undefined) void chrome.sidePanel.open({ windowId: tab.windowId }).catch(() => {})
})
setUserStopHandler(stopAllRuns)
setRunClosedHandler((runId) => stopRun(runId, WINDOW_CLOSED, true))
setBusyRuns(() => new Set(runningCalls().map((c) => c.run.id)))
// the name in the AI's tab titles (title-mark.ts): the team link's label, else the standalone name, else the account
// (just "[Trina]" when it is the person's only profile: oneProfile)
setMarkNameSource(async () => {
  if (!live.link) live.link = await loadLink()
  const local = await localStatus()
  // the helper's count of this computer's profiles, asked again for the next mark (no helper: nothing is asked)
  askProfiles()
  const only = oneProfile({ teamLinked: Boolean(live.link), profiles: local.profiles })
  return markName({ only, linkLabel: live.link?.label, localLabel: local.label, localProfile: local.profile, email: live.link?.label ? null : await profileEmail() })
})

/** Chrome downloaded a newer version of the extension. It applies it only when the worker stops, which the connection's
 * 20 s ping never lets happen while Chrome runs (a profile kept 0.10.3 for a week): reloaded once no task is going on
 * (no call running and no run with a call in its last ten minutes: runs.ts tasksActive; a reload clears the tasks'
 * windows, tab groups and the secret guard), checked again on each alarm. The reloaded worker connects again by itself. */
let updateWaiting = false
async function updateWhenIdle(): Promise<void> {
  if (!updateWaiting || (await tasksActive(new Set(runningCalls().map((c) => c.run.id))))) return
  chrome.runtime.reload()
}
chrome.runtime.onUpdateAvailable?.addListener(() => { updateWaiting = true; void updateWhenIdle() })

chrome.alarms.onAlarm.addListener((a) => {
  if (a.name !== 'reconnect') return
  void updateWhenIdle()
  void connect()
  // standalone on here, or a profile added later that turns itself on (local.ts autoLocal)
  void autoLocal()
  void watchSetup()
  // a fresh install the app could not link yet (closed, signed out): asked again
  void appLink()
  // a task's window closes after ten minutes without a call
  void sweepRuns(new Set(runningCalls().map((c) => c.run.id)))
})
chrome.runtime.onStartup.addListener(() => { void connect(); void autoLocal(); void tellApp(); void appLink() })
chrome.runtime.onInstalled.addListener((d) => {
  void connect()
  void autoLocal()
  // added to this profile: the desktop app links it now, no click (docs/decisions/20261205-chrome-install-connects-itself.md);
  // updated: the app learns which link this profile holds
  // not linked by the app (added from the store on its own): one tab with the ways to use it, once
  if (d?.reason === 'install') void armAutoPair().then(appLink).catch(() => false).then((ok) => { if (!ok) return openWelcome(d.reason) })
  else void tellApp()
})

/** A fresh install linked by the desktop app in the background: connect now, tell the app which profile holds the link,
 * and say so in one tab ("Connected to <team>") where the person is (the store page): the welcome tab when it is open
 * (never two tabs). True when linked now. */
async function appLink(): Promise<boolean> {
  if ((await autoPair()) !== 'linked') return false
  await linked()
  void tellApp()
  await showLinkedTab()
  return true
}
void chrome.alarms.create('reconnect', { periodInMinutes: 1 })

/** `asking`: the popup that asks is waiting on Chrome's prompt now: no "not allowed" before the prompt was answered */
async function status(asking = false): Promise<PopupStatus> {
  if (!live.link) live.link = await loadLink()
  const l = live.link
  // only the Connect screen needs the account
  const email = l ? null : await profileEmail()
  const locale = l?.locale ?? (await rememberedLocale())
  return {
    linked: Boolean(l),
    origin: l?.origin,
    team: l?.team.name,
    user: l?.user.name,
    label: l?.label,
    suggestedLabel: browserLabel(navigator.userAgent, navigator.userAgentData, Boolean(navigator.brave)),
    ...(email ? { email } : {}),
    askEmail: l ? false : await shouldAskEmail(),
    ...(!l && !asking && (await deniedConnect()) ? { denied: true as const } : {}),
    online: live.online,
    runs: workingRuns(),
    stopped: live.stoppedAt > 0 && Date.now() - live.stoppedAt < 60_000,
    pair: await pairState(),
    renameFailed: (() => { const f = renameFailed; renameFailed = false; return f })(),
    ...(locale ? { locale } : {}),
    local: await localStatus(),
    platform: await Promise.resolve().then(() => chrome.runtime.getPlatformInfo()).then((p) => p.os, () => 'mac'),
    version: chrome.runtime.getManifest().version,
    secrets: await loadTaint().then(() => secretNotices().filter((n) => Date.now() - n.at < SECRET_NOTICE_MS).slice(0, 3).map((n) => ({ id: n.id, masked: n.masked, from: n.from, to: n.to, allowed: n.allowed === true }))),
  }
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  // only the extension's own pages (the popup) talk to the worker: it has no content scripts and no external pages
  if (sender.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(''))) return false
  // the side panel's own requests (panel-worker.ts): answered without touching the popup's state
  if (typeof msg?.type === 'string' && msg.type.startsWith('panel.')) {
    void panelMessage(msg).then((r) => reply(r ?? null), () => reply(null))
    return true
  }
  // the wake window's title (pair.ts): this profile's mark
  if (msg?.type === 'titleMark') { void currentMark().then(reply, () => reply('')); return true }
  // standalone (local.ts): the ask window, the profiles page and the popup
  if (msg?.type === 'localAskView') { reply(askView(String(msg.id ?? ''))); return false }
  if (msg?.type === 'localAskAnswer') {
    if (['once', 'always', 'all', 'no'].includes(msg.decision)) answerLocalAsk(String(msg.id ?? ''), msg.decision)
    reply({})
    return false
  }
  if (msg?.type === 'localStatus') { void localStatus().then(reply, () => reply(null)); return true }
  if (msg?.type === 'localConnectAll') { void connectAll(true).then(() => reply({}), () => reply({})); return true }
  if (msg?.type === 'localSkip') { void skipProfile(String(msg.key ?? ''), msg.skip === true).then(() => reply({}), () => reply({})); return true }
  void (async () => {
    switch (msg?.type) {
      case 'localCheck':
        await checkLocal()
        break
      case 'localOff':
        await turnOffLocal()
        break
      case 'localProbe':
        // the popup opened: is the program on this computer (and a profile never set turns itself on)
        await probeHelper()
        await autoLocal()
        break
      case 'localEnable':
        await enableLocal()
        break
      case 'localOffNotice':
        // pair.html#local in a profile its person turned off: the AI app hears so at once
        await noticeOff()
        break
      case 'localProfiles':
        askProfiles()
        break
      case 'localRename':
        await renameLocal(String(msg.label ?? ''))
        break
      case 'localAllProfiles':
        await setAllProfiles(msg.on === true)
        break
      case 'localRemoveSite':
        await removeLocalSite(String(msg.host ?? ''))
        break
      case 'localAllSites':
        await setLocalAllSites(msg.on === true)
        break
      case 'localOffer':
        await offerToOthers()
        break
      case 'localDisconnect':
        disconnectClient(String(msg.client ?? ''))
        break
      case 'localSetupStarted':
        await markSetupStarted()
        break
      case 'localSetupApps':
        setupApps(msg.force === true)
        break
      case 'localUninstall':
        await uninstallLocal()
        break
      case 'pair': {
        const origin = teamOrigin(String(msg.origin ?? ''))
        if (origin) await startPairing(origin, String(msg.label ?? ''))
        break
      }
      case 'want': {
        const origin = teamOrigin(String(msg.origin ?? ''))
        if (origin) await wantPairing(origin, String(msg.label ?? ''), msg.askEmail === true)
        break
      }
      case 'cancelPair':
        await cancelPairing()
        break
      case 'stop':
        if (typeof msg.runId === 'string') stopRun(msg.runId)
        break
      case 'secretAllow':
        // "Allow these two sites" on the popup's notice: that secret may go from its site to that site
        await loadTaint()
        if (typeof msg.id === 'string') allowPair(msg.id)
        break
      case 'rename': {
        const name = cleanLabel(String(msg.label ?? ''))
        if (live.link && rename(name)) {
          live.link = { ...live.link, label: name }
          await saveLink(live.link)
        } else renameFailed = true
        break
      }
      case 'linked':
        // the desktop app's pair page kept a new link (pair.ts): connect with it now
        await linked()
        void tellApp()
        break
      case 'disconnect':
        await unlink()
        break
      case 'historyAnswer':
        // the window that asks before the first history search (history-page.ts): its buttons' answer
        if (typeof msg.id === 'string') answerAsk(msg.id, msg.ok === true)
        reply({})
        return
    }
    void connect()
    reply(await status(msg?.asking === true))
  })()
  return true
})

refreshBadge()
void connect()
void autoLocal()
// the desktop app learns which link this profile holds (now and then: a worker starts again often)
void tellApp(true)
// removing the extension opens how to remove the helper on this computer too
try { void chrome.runtime.setUninstallURL(CHROME_LOCAL_UNINSTALL_URL).catch(() => {}) } catch { /* an older browser */ }
// a worker that starts again holds no debugger: any this extension still has from before goes (the Chrome bar too)
void sweepStray()
