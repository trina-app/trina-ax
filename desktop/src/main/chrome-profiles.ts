// App-led linking of the <app> in Chrome extension, the app's side (bridge `chromeProfiles`, shared/src/desktop-bridge.ts):
// lists this OS user's browser profiles, opens one on the store page or on the extension's pair page with a nonce,
// registers the native helper with the browsers, and answers the helper over the app's socket by asking the team page
// on screen for a pair code (common/chrome-pair.ts, common/chrome-profiles.ts). No Electron import: the team page is
// anything that can receive a message (tests/e2e/chrome-app-link.test.ts drives this with a fake page).
//
// Environment (development and tests; ignored in a packaged app):
//   MYCEL_CHROME_HOST_HELPER   the helper program; a development run else takes <app>/native-build/chrome-host (what
//                              native/chrome-host/build.sh makes) when it is there
//   MYCEL_CHROME_REGISTER_HOST 1: a development run writes the host manifests too (a packaged app always does; a
//                              development run also does when MYCEL_CHROME_DATA_DIRS points the browsers at test
//                              folders: their manifests are nobody else's)
//   MYCEL_CHROME_DATA_DIRS, MYCEL_CHROME_BINARIES: common/chrome-profiles.ts
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type net from 'node:net'
import { appProfileKey, chromeExtensionIds, chromeProfileLabel, type ChromeNativeReply } from '@mycel/shared/chrome-native'
import type { DesktopBrowserProfile } from '@mycel/shared/desktop-bridge'
import { chromePairKeyFile, chromePairSocketPath, listenForPairs, NonceStore, writePairKey, type PairServerDeps } from '../common/chrome-pair'
import { BROWSERS, browserBinary, browserDataDirs, browserLabel, browserRunning, chromeStoreUrl, copyHelperOut, devHostScript, findMark, listProfiles, nativeHostDirs, nativeHostManifest, openProfile, pairPageUrl, registerWindowsHost, systemReg, wakePageUrl, writeNativeHostManifests, type ChromeEnv, type Exec, type WinReg } from '../common/chrome-profiles'

/** the team page as this host needs it: Electron's WebContents fits */
export interface PageLike { send(channel: string, payload: unknown): void; isDestroyed(): boolean }

export interface ChromeProfilesDeps {
  userData: string
  /** the app's data folder name (PRODUCT.desktopDataDir): the helper's default socket is under it */
  dataDirName: string
  /** the app's own folder (app.getAppPath()): a development run's helper is <it or its parent>/native-build/chrome-host */
  appPath?: string
  /** a line for the app's log (why app-led linking is off in this run) */
  log?: (msg: string, detail?: unknown) => void
  /** this user's temp folder (tests) */
  tempDir?: () => string
  /** an unpacked app: allows the dev extension id and the environment overrides */
  dev: boolean
  execPath: string
  /** the team page on screen, signed in */
  team: () => { origin: string; name: string; page: PageLike } | null
  env?: ChromeEnv
  exec?: Exec
  /** how long the page has to answer a pair request */
  askMs?: number
  /** the side panel's local engines on the same socket (main/local-engines.ts); absent: refused */
  engine?: PairServerDeps['engine']
  /** the registry (Windows; tests give a fake one) */
  reg?: WinReg
  /** how many times a `hello`'s mark is looked for (400 ms apart) */
  findTries?: number
  /** called before the app opens a profile for the AI (open): the returned function gives the app's window its focus
   * back when it had it (the browser takes focus when it opens a window); `done`: nothing more is wanted (the window
   * had no focus, has it again, or lost it to the person after a focus-back) */
  keepFocus?: (done: () => void) => () => void
  /** how long after opening a running browser the focus goes back (tests) */
  focusBackMs?: number
  /** how long after starting a browser the focus goes back at the latest when the profile has not said hello (tests) */
  coldFocusBackMs?: number
  /** a browser that had to start (tests: its lock file, and how long it is given after it) */
  isRunning?: (dataDir: string) => boolean
  settleMs?: number
}

const ASK_MS = 20_000
/** a profile the app opened for the AI gives the app's window its focus back once more when its extension says hello
 * (the profile is up: a browser that had to start shows its window late, on Windows seconds after its lock file) for
 * this long after the open (the server waits 25 s for it) */
export const WAKE_FOCUS_MS = 30_000
/** a profile whose store page the app opened links itself by its extension's install for this long after */
export const STORE_WAIT_MS = 30 * 60_000

/** why the app cannot pair a profile now: the socket path does not fit, the socket did not open, no helper program, or
 * (a development run) the browsers were not told about the helper */
export type PairUnavailable = 'socket_path' | 'listen_failed' | 'no_helper' | 'not_registered'

export class ChromeProfilesHost {
  readonly nonces = new NonceStore()
  private server?: net.Server
  private asks = new Map<string, { page: PageLike; resolve: (r: { code: string } | null) => void }>()
  /** computerId(), read once (undefined: not yet) */
  private computer: string | null | undefined
  private readonly env: ChromeEnv
  readonly socket: string | null
  /** the helper finds the socket by itself (the app's default folder); else the start script names it */
  private readonly socketFixed: boolean
  private listening: 'no' | 'yes' | 'failed' = 'no'
  /** Windows: this run's key the helper sends first on the pipe */
  private key: string | undefined
  /** Windows: the helper the registry was pointed at this run */
  private registeredWith: string | undefined
  /** manifests written this run (a development run that does not register has none) */
  private registered = false
  /** profile key → the link its extension last said it holds (`hello`, this run): Settings › AI browser matches it
   * even when the team does not know the link's profile yet (a link made from the icon) */
  private held = new Map<string, string>()
  /** "<browser>/<dir>" → when the app opened that profile on the store page (Add to Chrome, Connect all, an AI's connect) */
  private storeOpened = new Map<string, number>()
  /** "<browser>/<dir>" → the focus-back of an open for the AI, until its profile says hello (WAKE_FOCUS_MS) */
  private waking = new Map<string, { back: () => void; until: number }>()

  constructor(private d: ChromeProfilesDeps) {
    this.env = d.env ?? { platform: process.platform, home: os.homedir(), env: process.env, overrides: d.dev }
    const s = chromePairSocketPath({ home: this.env.home, dataDirName: d.dataDirName, userData: d.userData, platform: this.env.platform, env: this.env.env, ...(d.tempDir ? { tempDir: d.tempDir } : {}) })
    this.socket = s?.path ?? null
    this.socketFixed = !!s?.fixed
  }

  /** the helper next to the app's program: a Mac's Contents/MacOS/chrome-host (Swift), Windows' and Linux's mycel-term
   * (the terminal helper, whose second job it is: desktop/native/term/pair.go); a dev run's MYCEL_CHROME_HOST_HELPER,
   * else the one the build scripts made in the app's folder */
  helperPath(): string | null {
    const own = this.d.dev ? this.env.env.MYCEL_CHROME_HOST_HELPER : undefined
    const win = this.env.platform === 'win32'
    const name = this.env.platform === 'darwin' ? 'chrome-host' : win ? 'mycel-term.exe' : 'mycel-term'
    // (`electron .` gives the desktop folder as the app path, `electron dist/main.cjs` its dist folder)
    const arch = process.arch === 'arm64' ? 'arm64' : 'x64'
    const sub = this.env.platform === 'darwin' ? ['chrome-host'] : ['term', `${win ? 'windows' : 'linux'}-${arch}`, name]
    const built = this.d.dev && this.d.appPath ? [this.d.appPath, path.dirname(this.d.appPath)].map((d) => path.join(d, 'native-build', ...sub)) : []
    for (const p of own ? [own] : [path.join(path.dirname(this.d.execPath), name), ...built]) if (fs.existsSync(p)) return p
    return null
  }

  /** a development run writes the manifests only when told to, or when the browsers' folders are test folders */
  private mayRegister(): boolean {
    // a packaged app run from another user data folder (MYCEL_DESKTOP_USER_DATA): its release helper takes no socket
    // but the default one, so it cannot pair, and must not point the browsers' manifest at itself
    if (!this.d.dev && !this.socketFixed) return false
    return !this.d.dev || this.env.env.MYCEL_CHROME_REGISTER_HOST === '1' || browserDataDirs(this.env).overridden
  }

  /** listen on the socket and (a packaged app, or a development run that may) write the host manifests */
  start(): void {
    if (this.server) return
    if (!this.socket) return void this.d.log?.('chrome pairing off: no socket path fits', { userData: this.d.userData })
    this.listening = 'no'
    try {
      // Windows: a fresh key for this run, in the person's own folder (the helper's first line on the pipe)
      if (this.env.platform === 'win32') {
        const file = chromePairKeyFile({ dataDirName: this.d.dataDirName, env: this.env.env, fixed: this.socketFixed, userData: this.d.userData })
        if (!file) throw new Error('no %LOCALAPPDATA% for the pair key')
        this.key = writePairKey(file)
      }
      this.server = this.listen(this.socket)
    } catch (err) {
      // the folder could not be made ours (another owner, a link): no pairing this run, and the window still opens
      this.server = undefined
      this.listening = 'failed'
      this.d.log?.('chrome pairing off: the pair socket folder is not usable', { socket: this.socket, err: String((err as Error)?.message ?? err) })
      return
    }
    if (!this.mayRegister()) return
    // Windows: the registry is asked through reg.exe; not before the window opens
    if (this.env.platform === 'win32') setTimeout(() => this.registerSafe(), 0)
    else this.registerSafe()
  }

  /** register, never throwing at start (a folder that is not ours, a full disk): pairing is then off with a log line */
  private registerSafe(): void {
    try { this.register() } catch (err) { this.d.log?.('chrome pairing off: the helper could not be registered', { err: String((err as Error)?.message ?? err) }) }
  }

  private listen(socket: string) {
    return listenForPairs(socket, {
      nonces: this.nonces,
      ids: () => chromeExtensionIds(this.d.dev),
      team: () => { const t = this.d.team(); return t ? { origin: t.origin, name: t.name } : null },
      askCode: (challenge, profile) => this.ask(challenge, profile),
      linked: (l) => { const t = this.d.team(); if (t && !t.page.isDestroyed()) t.page.send('bridge:chrome-linked', l) },
      hello: (h) => this.hello(h),
      ...(this.d.engine ? { engine: this.d.engine } : {}),
    }, (state, err) => {
      this.listening = state === 'listening' ? 'yes' : 'failed'
      if (state === 'failed') this.d.log?.('chrome pairing off: the pair socket did not open', { socket: this.socket, err: String((err as Error)?.message ?? err) })
    }, this.key)
  }

  stop(): void {
    this.server?.close()
    this.server = undefined
    this.listening = 'no'
    for (const a of this.asks.values()) a.resolve(null)
    this.asks.clear()
  }

  /** Why a profile cannot pair now, or null when it can (what Connect answers, `unavailable`, instead of a pair page that
   * would say "not running"). The socket file gone while the app runs (a temp folder cleaned): listened again. */
  async unavailable(): Promise<PairUnavailable | null> {
    if (!this.socket || (!this.d.dev && !this.socketFixed)) return 'socket_path'
    // the socket file gone (a cleaned temp folder) or an earlier listen that failed: once more
    if ((this.listening === 'yes' && this.env.platform !== 'win32' && !fs.existsSync(this.socket)) || this.listening === 'failed') { this.stop(); this.start() }
    if (!this.server) this.start()
    for (let i = 0; i < 20 && this.listening === 'no'; i++) await new Promise((r) => setTimeout(r, 50))
    if (this.listening !== 'yes') return 'listen_failed'
    if (!this.helperPath()) return 'no_helper'
    if (!this.registered) return 'not_registered'
    return null
  }

  /** the manifests for each browser on this computer; the files (and, on Windows, registry keys) written */
  register(dirs = nativeHostDirs(this.env)): string[] {
    let helper = this.helperPath()
    if (!helper || !this.socket) { if (!helper) this.d.log?.('chrome pairing off: no helper program', { dev: this.d.dev }); return [] }
    // an app run from the disk image or moved by macOS's App Translocation: its path goes away, so a manifest would
    // name a helper that is gone (written again at the next start from the installed copy)
    if (!this.d.dev && /^\/Volumes\/|\/AppTranslocation\//.test(helper)) return []
    if (this.env.platform === 'win32') {
      // registered this run with the same helper: nothing to ask the registry again (each Connect calls this)
      if (this.registered && this.registeredWith === helper) return [helper]
      // Windows: the manifest next to the helper in the install folder (not the roaming app data; the uninstaller removes
      // both), a development run's in its own folder; a per-user key per browser points at it. The helper is started
      // directly (a development run names its pipe and key in the browser's environment).
      const manifestDir = this.d.dev ? path.join(this.d.userData, 'chrome') : path.dirname(helper)
      const m = nativeHostManifest(helper, this.d.dev)
      const done = m ? registerWindowsHost(manifestDir, m, this.d.reg ?? systemReg(this.env.env), this.d.dev) : []
      if (done.length) { this.registered = true; this.registeredWith = helper }
      return done
    }
    // an AppImage runs from a mount that changes every start: the helper is copied out into the app's own folder first
    if (this.env.platform === 'linux' && this.env.env.APPIMAGE) {
      try { helper = copyHelperOut(helper, path.join(this.d.userData, 'chrome', 'bin')) } catch (err) {
        this.d.log?.('chrome pairing off: the helper could not be copied out of the AppImage', { err: String((err as Error)?.message ?? err) })
        return []
      }
    }
    // the helper finds the default folder's socket by itself; any other (a dev run, another user data folder) is named
    // by a start script in the app's own folder
    const target = this.socketFixed ? helper : devHostScript(path.join(this.d.userData, 'chrome', 'chrome-host.sh'), helper, this.socket)
    const files = writeNativeHostManifests(dirs, target, this.d.dev)
    if (files.length) this.registered = true
    return files
  }

  list(): DesktopBrowserProfile[] {
    const computer = this.computerId()
    return listProfiles(this.env, chromeExtensionIds(this.d.dev)).map(({ id: _id, ...p }) => {
      const key = computer ? appProfileKey(computer, p.browser, p.dir) : null
      const linkId = key ? this.held.get(key) : undefined
      return { ...p, ...(key ? { key } : {}), ...(linkId ? { linkId } : {}) }
    })
  }

  /**
   * The extension spoke first (docs/decisions/20261205-chrome-install-connects-itself.md). The app finds the profile by
   * the one-time mark the extension just wrote into its own storage (findMark: the browser writes it to the profile's
   * folder at once, read a few times for a moment). A linked profile (`linkId`) is remembered as holding that link, and
   * the team page on screen is told so it keeps the profile on the link. A fresh install (`challenge`) is linked like
   * Connect: a code from the team page on screen for that challenge and that profile, and a nonce for its `linked`.
   */
  async hello(h: { mark: string; challenge?: string; linkId?: string; origin?: string }): Promise<ChromeNativeReply> {
    const computer = this.computerId()
    if (!computer) return { type: 'error', reason: 'refused' }
    let p: Awaited<ReturnType<typeof findMark>> = null
    for (let i = 0; i < (this.d.findTries ?? 8) && !p; i++) {
      if (i) await new Promise((r) => setTimeout(r, 400))
      p = await findMark(this.env, chromeExtensionIds(this.d.dev), h.mark)
    }
    if (!p) return { type: 'error', reason: 'refused' }
    const key = appProfileKey(computer, p.browser, p.dir)
    const team = this.d.team()
    // a profile the app opened for the AI is up: the app's window takes its focus back (once)
    const w = this.waking.get(`${p.browser}/${p.dir}`)
    if (w) { this.waking.delete(`${p.browser}/${p.dir}`); if (Date.now() <= w.until) w.back() }
    if (h.linkId) {
      this.held.set(key, h.linkId)
      if (this.held.size > 200) this.held.delete(this.held.keys().next().value!)
      // the team on screen keeps the profile on its link (only a link of this team: another team's link is not its)
      if (team && h.origin === team.origin && !team.page.isDestroyed()) team.page.send('bridge:chrome-profile-known', { linkId: h.linkId, appProfile: key })
      return { type: 'ok' }
    }
    if (!h.challenge) return { type: 'ok' }
    // only a profile the person asked to connect from the app (its store page opened by the app a while ago): an
    // install from anywhere else (Chrome Sync on another computer, another person of a shared OS account) is not
    // linked by itself; it shows Connect in Settings as before
    const asked = this.storeOpened.get(`${p.browser}/${p.dir}`)
    if (asked === undefined || Date.now() - asked > STORE_WAIT_MS) return { type: 'error', reason: 'refused' }
    if (!team) return { type: 'error', reason: 'no_team' }
    const found = listProfiles(this.env, chromeExtensionIds(this.d.dev)).find((x) => x.browser === p!.browser && x.dir === p!.dir)
    const bl = browserLabel(p.browser, this.env.platform)
    const label = chromeProfileLabel(found?.name, bl, found?.email)
    const nonce = this.nonces.mint({ browser: p.browser, dir: p.dir, label, ...(found?.email ? { email: found.email } : {}), browserLabel: bl, teamOrigin: team.origin })
    // spent here (no pair page): only its `linked` is left
    this.nonces.take(nonce)
    let got: { code: string } | null = null
    try { got = await this.ask(h.challenge, { browser: p.browser, dir: p.dir }) } catch { got = null }
    if (!got || !/^[A-Za-z0-9_-]{43}$/.test(got.code)) { this.nonces.drop(nonce); return { type: 'error', reason: 'refused' } }
    this.storeOpened.delete(`${p.browser}/${p.dir}`)
    return { type: 'code', origin: team.origin, code: got.code, team: team.name.slice(0, 200), label, ...(found?.email ? { email: found.email } : {}), browser: bl, nonce }
  }

  /** The key of the profile that holds the extension's one-time mark (common/chrome-profiles.ts findMark), or null */
  async find(mark: unknown): Promise<string | null> {
    const computer = this.computerId()
    if (!computer || typeof mark !== 'string') return null
    const p = await findMark(this.env, chromeExtensionIds(this.d.dev), mark)
    return p ? appProfileKey(computer, p.browser, p.dir) : null
  }

  /** This computer's id for its browser profiles (32 random hex, kept in the app's folder; docs/decisions/
   * 20261130-browser-qa-run2.md): a link the app makes knows which profile of which computer it is. null: it cannot be
   * kept (a read-only folder), and links are matched as before. On Windows it is kept in the local (not roaming) app
   * data: a roaming profile copies the app's folder to every computer the person signs in to, and two computers must
   * never share one id (review). */
  computerId(): string | null {
    if (this.computer !== undefined) return this.computer
    return (this.computer = readComputerId({ platform: this.env.platform, env: this.env.env, userData: this.d.userData, dataDirName: this.d.dataDirName }))
  }

  /** open a profile: the store page without the extension, the pair page with a fresh nonce with it */
  async connect(p: { browser: unknown; dir: unknown }): Promise<'store' | 'pair' | 'failed' | 'unavailable'> {
    if (typeof p?.browser !== 'string' || typeof p.dir !== 'string' || !BROWSERS.includes(p.browser as never)) return 'failed'
    const browser = p.browser as DesktopBrowserProfile['browser']
    const found = listProfiles(this.env, chromeExtensionIds(this.d.dev)).find((x) => x.browser === browser && x.dir === p.dir)
    const { dirs, overridden } = browserDataDirs(this.env)
    const binary = browserBinary(browser, this.env)
    const dataDir = dirs[browser]
    if (!found || !binary || !dataDir) return 'failed'
    const bl = browserLabel(browser, this.env.platform)
    let url: string
    let nonce: string | null = null
    if (found.id) {
      // the browser may have made its folder (or lost the manifest) since the app started: write the manifests again
      if (this.mayRegister()) try { this.register() } catch { /* the pair page falls back */ }
      // nothing would answer the pair page: the app says why (Settings › AI browser), not a page that says "not running"
      const why = await this.unavailable()
      if (why) { this.d.log?.('chrome pairing unavailable', { why }); return 'unavailable' }
      // the team on screen now: the code must come from it (no team: the pair page says to open one)
      const team = this.d.team()
      if (!team) return 'failed'
      nonce = this.nonces.mint({ browser, dir: found.dir, label: chromeProfileLabel(found.name, bl, found.email), ...(found.email ? { email: found.email } : {}), browserLabel: bl, teamOrigin: team.origin })
      // the nonce goes only into this argument list (the browser's second process shows it in `ps` while it runs)
      url = pairPageUrl(found.id, nonce)
    } else url = chromeStoreUrl(browser)
    const ok = await openProfile({ binary, dataDir, passDataDir: overridden, dir: found.dir, url, ...(this.d.exec ? { exec: this.d.exec } : {}) })
    if (!ok && nonce) this.nonces.drop(nonce)
    if (ok && !found.id) this.noteStoreOpened(browser, found.dir)
    return ok ? (found.id ? 'pair' : 'store') : 'failed'
  }

  /**
   * Open a linked profile that is closed, so its extension connects and the AI's browser call goes on (docs/decisions/
   * 20261207-browser-profile-opens-itself.md, 20261207-windows-cold-start-wake.md). Only a profile of this computer
   * with the extension in it. The browser opens the extension's wake page in the profile (`page`: the extension knows
   * it; it minimises its window or closes itself, and its message wakes the extension's worker at once), else a plain
   * window of the profile; a browser that is not running starts on the profile first and gets the wake page once it is
   * up. The browser stays behind the app (Windows: a browser that has to start opens minimised and not active, the wake
   * page gets a window of its own; openProfile `background`). The app's window takes its focus back after the open (a
   * started browser: at its hello) and when the profile says hello, not after the person went elsewhere. No pair code,
   * no nonce: the link is not renewed.
   */
  async open(p: { browser: unknown; dir: unknown; page?: unknown }): Promise<'opened' | 'failed'> {
    if (typeof p?.browser !== 'string' || typeof p.dir !== 'string' || !BROWSERS.includes(p.browser as never)) return 'failed'
    const browser = p.browser as DesktopBrowserProfile['browser']
    const found = listProfiles(this.env, chromeExtensionIds(this.d.dev)).find((x) => x.browser === browser && x.dir === p.dir)
    const { dirs, overridden } = browserDataDirs(this.env)
    const binary = browserBinary(browser, this.env)
    const dataDir = dirs[browser]
    if (!found?.id || !binary || !dataDir) return 'failed'
    const wakeKey = `${browser}/${found.dir}`
    let entry: { back: () => void; until: number } | undefined
    // nothing more wanted (the person went elsewhere after a focus-back, or the window has its focus): no focus at hello
    const back = this.d.keepFocus?.(() => { if (entry && this.waking.get(wakeKey) === entry) this.waking.delete(wakeKey) })
    const isRunning = this.d.isRunning ? () => this.d.isRunning!(dataDir) : () => browserRunning(dataDir, this.env.platform)
    const running = isRunning()
    // a browser that had to start: the wake page follows its own first window (no plain window: nothing to follow)
    const ok = await openProfile({ binary, dataDir, passDataDir: overridden, dir: found.dir, running, isRunning, platform: this.env.platform, background: true, ...(this.d.settleMs !== undefined ? { settleMs: this.d.settleMs } : {}), ...(p.page === true ? { url: wakePageUrl(found.id) } : { coldUrl: false }), ...(this.d.exec ? { exec: this.d.exec } : {}) })
    if (ok && back) {
      entry = { back, until: Date.now() + WAKE_FOCUS_MS }
      this.waking.set(wakeKey, entry)
      if (this.waking.size > 20) this.waking.delete(this.waking.keys().next().value!)
      // a browser that had to start shows its window late (Windows: seconds after its lock file), and a focus lost after
      // a focus-back counts as the person's: its first focus-back waits for the profile's hello, at the latest this long
      setTimeout(back, running ? this.d.focusBackMs ?? 1500 : this.d.coldFocusBackMs ?? 10_000).unref?.()
    }
    return ok ? 'opened' : 'failed'
  }

  /** the app opened this profile on the store page: its extension's install links it by itself (hello) for a while */
  noteStoreOpened(browser: DesktopBrowserProfile['browser'], dir: string, at = Date.now()): void {
    this.storeOpened.set(`${browser}/${dir}`, at)
    if (this.storeOpened.size > 100) this.storeOpened.delete(this.storeOpened.keys().next().value!)
  }

  /** ask the team page on screen for a code (bridge:chrome-pair-request → bridge:chrome-pair-answer) */
  private ask(challenge: string, profile?: { browser: string; dir: string }): Promise<{ code: string } | null> {
    const t = this.d.team()
    if (!t || t.page.isDestroyed()) return Promise.resolve(null)
    const id = crypto.randomUUID()
    return new Promise((resolve) => {
      const timer = setTimeout(() => { this.asks.delete(id); resolve(null) }, this.d.askMs ?? ASK_MS)
      timer.unref?.()
      this.asks.set(id, { page: t.page, resolve: (r) => { clearTimeout(timer); this.asks.delete(id); resolve(r) } })
      // the profile this code is for, as the link will keep it (the page passes it on with its pair request)
      const computer = profile && BROWSERS.includes(profile.browser as never) ? this.computerId() : null
      t.page.send('bridge:chrome-pair-request', { id, challenge, ...(computer && profile ? { appProfile: appProfileKey(computer, profile.browser as DesktopBrowserProfile['browser'], profile.dir) } : {}) })
    })
  }

  /** the page's answer: only from the page that was asked, once */
  answer(from: PageLike, id: unknown, r: unknown): void {
    const a = typeof id === 'string' ? this.asks.get(id) : undefined
    if (!a || a.page !== from) return
    const code = r && typeof r === 'object' && typeof (r as { code?: unknown }).code === 'string' ? (r as { code: string }).code : null
    a.resolve(code ? { code } : null)
  }
}

/** This computer's id for its browser profiles and its device facts (32 random hex, kept in the app's folder; docs/
 * decisions/20261130-browser-qa-run2.md, 20261201-device-facts-phase0.md): made once, read after that. null: it cannot be
 * kept (a read-only folder). On Windows it is kept in the local (not roaming) app data: a roaming profile copies the
 * app's folder to every computer the person signs in to, and two computers must never share one id (review). */
export function readComputerId(o: { platform: NodeJS.Platform | string; env: NodeJS.ProcessEnv | Record<string, string | undefined>; userData: string; dataDirName: string }): string | null {
  const local = o.platform === 'win32' && o.env.LOCALAPPDATA ? path.join(o.env.LOCALAPPDATA, o.dataDirName) : o.userData
  const file = path.join(local, 'chrome', 'computer-id')
  try {
    const v = fs.readFileSync(file, 'utf8').trim()
    if (/^[0-9a-f]{32}$/.test(v)) return v
  } catch { /* not made yet */ }
  try {
    const v = crypto.randomBytes(16).toString('hex')
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
    fs.writeFileSync(file, v + '\n', { mode: 0o600 })
    return v
  } catch {
    return null
  }
}
