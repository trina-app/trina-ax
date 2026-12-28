// The Windows updater's wiring (desktop/src/main/updater.ts) with Electron and electron-updater replaced by fakes:
// nothing is ready to install before the signed release names the download; a contradicted download is deleted,
// announced once and not downloaded again; an unreadable manifest keeps the download; no new download while one is
// being checked; a file replaced after its check is never installed (restart or quit). The pure check is in
// office-update-desktop.test.ts. The Mac updater (Squirrel.Mac): the checked zip is handed to Squirrel only after the
// signed release names it, and a Squirrel error leaves nothing ready. Nothing asks to restart (2026-11-16): a ready update
// is recorded for the next start and installs on quit or by itself when idle and nothing would be lost; an app that
// cannot update itself where it runs gets one line with "Move to Applications". Linux: the AppImage installs like Windows
// (its processor's entry of the signed release's `linux`), the .deb gets one line once per version with the download page.
import { afterAll, afterEach, beforeEach, describe, expect, mock, test } from 'bun:test'
import crypto from 'node:crypto'
import { EventEmitter } from 'node:events'
import { electronMock } from '../fixtures/electron-mock'
import fs from 'node:fs'
import path from 'node:path'
import { fileUrl, OFFICE_PRODUCT, publicKeyOf, signRelease, type OfficeRelease } from '../../server/src/office/release'
import { WORK } from '../lib/env'

const DIR = path.join(WORK, 'office-update-desktop-updater')
fs.rmSync(DIR, { recursive: true, force: true })
fs.mkdirSync(DIR, { recursive: true })
/** electron-updater's cache folder (its `pending` download folder is DIR itself here; the ready one is kept in CACHE/kept) */
const CACHE = DIR
const pem = crypto.generateKeyPairSync('ed25519').privateKey.export({ format: 'pem', type: 'pkcs8' }) as string
const KEYS = [publicKeyOf(pem)]
const sha = (b: Uint8Array | string) => crypto.createHash('sha256').update(b).digest('hex')
const TEAM = 'https://acme.example.test'

function signed(exe: Uint8Array, version = '0.3.0'): string {
  const name = `Team-AX-Setup-${version}-win-x64.exe`
  const r: OfficeRelease = {
    format: 1, product: OFFICE_PRODUCT, channel: 'stable', version, minFrom: '0.2.0-0', publishedAt: new Date().toISOString(), notes: '',
    office: [{ arch: 'universal', file: 'x.zip', url: fileUrl('https://f.example.test', version, 'x.zip'), sha256: sha('z'), size: 1 }],
    windows: {
      version,
      installer: { file: name, url: fileUrl('https://f.example.test', version, name), sha256: sha(exe), size: exe.byteLength },
      latestYml: { file: 'latest.yml', url: fileUrl('https://f.example.test', version, 'latest.yml'), sha256: sha('y'), size: 1 },
    },
  }
  return signRelease(r, pem)
}

// --- fakes ---
let served = new Map<string, string>()
const fetched: string[] = []
let quitHandlers: ((e: unknown, code: number) => void)[] = []
const dialogs: string[] = []
const opened: string[] = []
let moved = 0
const idle = { seconds: 0, state: 'active', focused: false }
class FakeUpdater extends EventEmitter {
  autoDownload = true
  autoInstallOnAppQuit = true
  allowDowngrade = true
  disableDifferentialDownload = false
  disableWebInstaller = false
  forceDevUpdateConfig = false
  requestHeaders: Record<string, string> | null = null
  logger: unknown = null
  /** electron-updater's DownloadedUpdateHelper: what install() runs (installerPath); `pending` is its download folder */
  downloadedUpdateHelper = { cacheDir: CACHE, _file: null as string | null, _packageFile: null, versionInfo: null as unknown, fileInfo: null, _downloadedFileInfo: null as unknown }
  get installerPath() { return this.downloadedUpdateHelper._file }
  set installerPath(p: string | null) { this.downloadedUpdateHelper._file = p }
  available: { version: string } | null = null
  /** the next downloadUpdate fails (network) after it emptied `pending`, as electron-updater does */
  failDownload = false
  /** what the next downloadUpdate puts on disk */
  next: { file: string; bytes: Uint8Array } | null = null
  downloads = 0
  installs: string[] = []
  setFeedURL() {}
  async checkForUpdates() { return this.available ? { isUpdateAvailable: true, updateInfo: this.available } : { isUpdateAvailable: false, updateInfo: { version: '0.2.5' } } }
  async downloadUpdate() {
    this.downloads++
    const n = this.next!
    // another version: electron-updater empties its `pending` folder first (the file it had is gone)
    const h = this.downloadedUpdateHelper
    if (h._file && h._file !== n.file) fs.rmSync(h._file, { force: true })
    if (this.failDownload) { Object.assign(h, { _file: null, versionInfo: null, _downloadedFileInfo: null }); throw new Error('net::ERR_CONNECTION_RESET') }
    fs.writeFileSync(n.file, n.bytes)
    Object.assign(h, { _file: n.file, versionInfo: { version: this.available!.version }, _downloadedFileInfo: { fileName: path.basename(n.file) } })
    this.emit('update-downloaded', { version: this.available!.version, downloadedFile: n.file })
    return [n.file]
  }
  quitAndInstall() { this.installs.push(`restart ${this.installerPath}`) }
  install() { this.installs.push(`quit ${this.installerPath}`); return true }
}
const fake = new FakeUpdater()
/** Electron's autoUpdater (Squirrel.Mac): checkForUpdates stages what electron-updater's proxy serves */
class FakeNative extends EventEmitter {
  checks = 0
  fail: string | null = null
  checkForUpdates() { this.checks++; setTimeout(() => (this.fail ? this.emit('error', new Error(this.fail)) : this.emit('update-downloaded')), 1) }
}
const native = new FakeNative()
const ses = {
  cookies: { get: async () => [{ name: 'mycel_session', value: 'a'.repeat(32) }] },
  fetch: async (url: string) => {
    fetched.push(url)
    const b = served.get(url)
    return b === undefined ? new Response('nf', { status: 404 }) : new Response(b)
  },
}
mock.module('electron', () => electronMock({
  app: { isPackaged: true, getVersion: () => '0.2.5', getPath: () => DIR, once: (ev: string, h: (e: unknown, code: number) => void) => { if (ev === 'quit') quitHandlers.push(h) }, isInApplicationsFolder: () => false, moveToApplicationsFolder: () => { moved++; return true } },
  dialog: { showMessageBox: async (o: { message: string; buttons?: string[] }) => { dialogs.push(o.message); return { response: o.buttons?.[0] === 'Move to Applications' || o.buttons?.[0] === 'Open the download page' ? 0 : 1 } } },
  shell: { openExternal: async (u: string) => { opened.push(u) } },
  powerMonitor: { getSystemIdleTime: () => idle.seconds, getSystemIdleState: () => idle.state },
  BaseWindow: { getAllWindows: () => [{ isDestroyed: () => false, isFocused: () => idle.focused }] },
  session: { fromPartition: () => ses, defaultSession: ses },
  autoUpdater: native,
}))
mock.module('electron-updater', () => ({ autoUpdater: fake }))
const { DesktopUpdater } = await import('../../desktop/src/main/updater')
const { SESSION_COOKIE } = await import('@mycel/shared/api')
ses.cookies.get = async () => [{ name: SESSION_COOKIE, value: 'a'.repeat(32) }]

let changed = 0
type Blockers = { pageBusy: boolean | null; browserTabs: number; resume: { page: { teamId: string; path: string } | null; window: 'shown' | 'minimized' | 'none'; at: number } }
const noBlockers = (): Blockers => ({ pageBusy: false, browserTabs: 0, resume: { page: null, window: 'shown', at: Date.now() } })
let blockers = noBlockers()
let appsOpened = 0
function updater(platform: NodeJS.Platform = 'win32', mode = 'auto-install') {
  const u = new DesktopUpdater({ team: () => ({ id: 't1', origin: TEAM }), window: () => null, locale: () => 'en', openApps: () => { appsOpened++ }, changed: () => { changed++ }, restartBlockers: async () => blockers }, { keys: KEYS, product: OFFICE_PRODUCT, platform })
  ;(u as unknown as { mode: string }).mode = mode
  return u
}
const settle = async () => { for (let i = 0; i < 50; i++) await new Promise((r) => setTimeout(r, 5)) }

beforeEach(() => {
  served = new Map()
  fetched.length = 0
  quitHandlers = []
  dialogs.length = 0
  opened.length = 0
  moved = 0
  Object.assign(idle, { seconds: 0, state: 'active', focused: false })
  blockers = noBlockers()
  fs.rmSync(path.join(DIR, 'update-pending.json'), { force: true })
  fs.rmSync(path.join(DIR, 'update-resume.json'), { force: true })
  changed = 0
  appsOpened = 0
  fake.removeAllListeners()
  native.removeAllListeners()
  Object.assign(native, { checks: 0, fail: null })
  Object.assign(fake, { installerPath: null, available: { version: '0.3.0' }, next: null, downloads: 0, installs: [], failDownload: false })
  Object.assign(fake.downloadedUpdateHelper, { _file: null, versionInfo: null, _downloadedFileInfo: null })
  fs.rmSync(path.join(CACHE, 'kept'), { recursive: true, force: true })
})
afterAll(() => { mock.restore() })

describe('the Windows updater installs only a download the signed release names', () => {
  test('a matching download: ready, restart and quit install that file; electron-updater installs nothing by itself', async () => {
    const exe = crypto.randomBytes(3000)
    const file = path.join(DIR, 'good.exe')
    served.set(`${TEAM}/downloads/stable.json`, signed(exe))
    fake.next = { file, bytes: exe }
    const u = updater()
    await u.check()
    await settle()
    expect(fake.autoInstallOnAppQuit).toBe(false)
    expect(fake.autoDownload).toBe(false)
    expect(fake.disableWebInstaller).toBe(true)
    expect(u.ready).toBe('0.3.0')
    expect(fetched[0]).toBe(`${TEAM}/downloads/stable.json`)
    // nothing asks; the next start knows what was ready
    expect(dialogs).toEqual([])
    expect(JSON.parse(fs.readFileSync(path.join(DIR, 'update-pending.json'), 'utf8')).version).toBe('0.3.0')
    u.stop()
    u.restartNow()
    expect(fake.installs).toEqual([`restart ${file}`])
    quitHandlers.forEach((h) => h({}, 0))
    expect(fake.installs).toEqual([`restart ${file}`, `quit ${file}`])
  })

  test('another program than the signed release names: deleted, said once, never ready, not downloaded again', async () => {
    const file = path.join(DIR, 'evil.exe')
    served.set(`${TEAM}/downloads/stable.json`, signed(crypto.randomBytes(3000)))
    fake.next = { file, bytes: crypto.randomBytes(3000) }
    const u = updater()
    await u.check()
    await settle()
    expect(u.ready).toBeNull()
    expect(fs.existsSync(file)).toBe(false)
    expect(dialogs).toEqual(["This update didn't pass its safety check, so it wasn't installed."])
    expect(quitHandlers).toEqual([])
    u.restartNow()
    expect(fake.installs).toEqual([])
    await u.check()
    await settle()
    expect(fake.downloads).toBe(1)
    expect(dialogs.length).toBe(1)
  })

  test('nothing signed can be read (server down, no internet): the download stays, no notice, checked again next time', async () => {
    const exe = crypto.randomBytes(3000)
    const file = path.join(DIR, 'unread.exe')
    fake.next = { file, bytes: exe }
    const u = updater()
    await u.check()
    await settle()
    expect(u.ready).toBeNull()
    expect(fs.existsSync(file)).toBe(true)
    expect(dialogs).toEqual([])
    // the team server is back: the next check verifies the same download
    served.set(`${TEAM}/downloads/stable.json`, signed(exe))
    await u.check()
    await settle()
    expect(u.ready).toBe('0.3.0')
  })

  test('a file replaced after its check is not installed, by restart or on quit', async () => {
    const exe = crypto.randomBytes(3000)
    const file = path.join(DIR, 'swapped.exe')
    served.set(`${TEAM}/downloads/stable.json`, signed(exe))
    fake.next = { file, bytes: exe }
    const u = updater()
    await u.check()
    await settle()
    expect(u.ready).toBe('0.3.0')
    fs.writeFileSync(file, crypto.randomBytes(3000))
    quitHandlers.forEach((h) => h({}, 0))
    u.restartNow()
    expect(fake.installs).toEqual([])
    expect(u.ready).toBeNull()
    expect(fs.existsSync(file)).toBe(false)
  })

  test('no new check or download while a download is being checked', async () => {
    const exe = crypto.randomBytes(3000)
    const file = path.join(DIR, 'slow.exe')
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const realFetch = ses.fetch
    ses.fetch = async (url: string) => { await gate; return realFetch(url) }
    try {
      served.set(`${TEAM}/downloads/stable.json`, signed(exe))
      fake.next = { file, bytes: exe }
      const u = updater()
      await u.check()
      expect(fake.downloads).toBe(1)
      // a timer check while the manifest is still on its way: nothing is downloaded over the file being checked
      await u.check()
      expect(fake.downloads).toBe(1)
      release()
      await settle()
      expect(u.ready).toBe('0.3.0')
    } finally { ses.fetch = realFetch }
  })
})

function signedMac(zip: Uint8Array, version = '0.3.0'): string {
  const f = (file: string, sha256: string, size: number) => ({ file, url: fileUrl('https://f.example.test', version, file), sha256, size })
  const r: OfficeRelease = {
    format: 1, product: OFFICE_PRODUCT, channel: 'stable', version, minFrom: '0.2.0-0', publishedAt: new Date().toISOString(), notes: '',
    office: [{ arch: 'universal', ...f('x.zip', sha('z'), 1) }], windows: null,
    mac: { version, dmg: f(`Trina-AX-${version}-mac-universal.dmg`, sha('d'), 1), zip: f(`Trina-AX-${version}-mac-universal.zip`, sha(zip), zip.byteLength), latestYml: f('latest-mac.yml', sha('y'), 1) },
  }
  return signRelease(r, pem)
}

describe('the Mac updater hands Squirrel.Mac only a zip the signed release names', () => {
  test('a matching zip: Squirrel stages it, then ready; restart goes through electron-updater; no quit handler', async () => {
    const zip = crypto.randomBytes(3000)
    served.set(`${TEAM}/downloads/stable.json`, signedMac(zip))
    fake.next = { file: path.join(DIR, 'good.zip'), bytes: zip }
    const u = updater('darwin')
    await u.check()
    await settle()
    expect(native.checks).toBe(1)
    expect(u.ready).toBe('0.3.0')
    expect(quitHandlers).toEqual([])
    expect(dialogs).toEqual([])
    expect(JSON.parse(fs.readFileSync(path.join(DIR, 'update-pending.json'), 'utf8')).version).toBe('0.3.0')
    u.stop()
    u.restartNow()
    expect(fake.installs.length).toBe(1)
  })

  test('a zip the signed release does not name (or a Windows-only release): never given to Squirrel', async () => {
    served.set(`${TEAM}/downloads/stable.json`, signedMac(crypto.randomBytes(3000)))
    fake.next = { file: path.join(DIR, 'evil.zip'), bytes: crypto.randomBytes(3000) }
    const u = updater('darwin')
    await u.check()
    await settle()
    expect(native.checks).toBe(0)
    expect(u.ready).toBeNull()
    expect(fs.existsSync(path.join(DIR, 'evil.zip'))).toBe(false)
    const zip = crypto.randomBytes(3000)
    served.set(`${TEAM}/downloads/stable.json`, signed(zip))
    fake.next = { file: path.join(DIR, 'win.zip'), bytes: zip }
    const v = updater('darwin')
    await v.check()
    await settle()
    expect(native.checks).toBe(0)
    expect(v.ready).toBeNull()
  })

  test('Squirrel refuses (an app run from the dmg): nothing ready, not downloaded again in this run', async () => {
    const zip = crypto.randomBytes(3000)
    served.set(`${TEAM}/downloads/stable.json`, signedMac(zip))
    fake.next = { file: path.join(DIR, 'ro.zip'), bytes: zip }
    native.fail = 'Cannot update while running on a read-only volume'
    const u = updater('darwin')
    await u.check()
    await settle()
    expect(native.checks).toBe(1)
    expect(u.ready).toBeNull()
    // one plain line, and its button moves the app into Applications
    expect(dialogs).toEqual(["Trina AX can't update itself from where it is now. Move it to Applications to get version 0.3.0."])
    expect(moved).toBe(1)
    expect(fs.existsSync(path.join(DIR, 'update-pending.json'))).toBe(false)
    await u.check()
    await settle()
    expect(fake.downloads).toBe(1)
    expect(dialogs.length).toBe(1)
  })

  test('another Squirrel error (not where the app runs): tried again quietly, the second time one line with the download page', async () => {
    const zip = crypto.randomBytes(3000)
    served.set(`${TEAM}/downloads/stable.json`, signedMac(zip))
    fake.next = { file: path.join(DIR, 'other.zip'), bytes: zip }
    native.fail = 'Code signature at URL did not pass validation'
    const app = (await import('electron')).app as unknown as { isInApplicationsFolder: () => boolean }
    const was = app.isInApplicationsFolder
    app.isInApplicationsFolder = () => true
    try {
      const u = updater('darwin')
      await u.check()
      await settle()
      expect(u.ready).toBeNull()
      expect(dialogs).toEqual([])
      expect(moved).toBe(0)
      // the same refusal again: one line with the download page, and no more downloads of it in this run
      await u.check()
      await settle()
      expect(dialogs).toEqual(["Trina AX couldn't update to version 0.3.0. Download the new version from the website."])
      const n = fake.downloads
      await u.check()
      await settle()
      expect(fake.downloads).toBe(n)
      // a passing error (the next run): staged and ready
      native.fail = null
      const v = updater('darwin')
      await v.check()
      await settle()
      expect(v.ready).toBe('0.3.0')
    } finally { app.isInApplicationsFolder = was }
  })
})

function signedLinux(img: Uint8Array, version = '0.3.0', arch: string = process.arch): string {
  const f = (file: string, sha256: string, size: number) => ({ file, url: fileUrl('https://f.example.test', version, file), sha256, size })
  const other = f(`Trina-AX-${version}-linux-other.AppImage`.replace('other', arch === 'arm64' ? 'x86_64' : 'arm64'), sha('o'), 1)
  const mine = f(`Trina-AX-${version}-linux-${arch === 'arm64' ? 'arm64' : 'x86_64'}.AppImage`, sha(img), img.byteLength)
  const r: OfficeRelease = {
    format: 1, product: OFFICE_PRODUCT, channel: 'stable', version, minFrom: '0.2.0-0', publishedAt: new Date().toISOString(), notes: '',
    office: [{ arch: 'universal', ...f('x.zip', sha('z'), 1) }], windows: null,
    linux: {
      version, appImageX64: arch === 'arm64' ? other : mine, appImageArm64: arch === 'arm64' ? mine : other,
      debX64: f(`Trina-AX-${version}-linux-amd64.deb`, sha('d'), 1), debArm64: f(`Trina-AX-${version}-linux-arm64.deb`, sha('e'), 1),
      latestYml: f('latest-linux.yml', sha('y'), 1), latestYmlArm64: f('latest-linux-arm64.yml', sha('w'), 1),
    },
  }
  return signRelease(r, pem)
}

describe('Linux: the AppImage installs only what the signed release names; the .deb says a new version is out', () => {
  test('AppImage: a matching download (this processor\'s entry) is ready and replaces the AppImage on quit; another file is deleted', async () => {
    const img = crypto.randomBytes(3000)
    const file = path.join(DIR, 'good.AppImage')
    served.set(`${TEAM}/downloads/stable.json`, signedLinux(img))
    fake.next = { file, bytes: img }
    const u = updater('linux')
    await u.check()
    await settle()
    expect(u.ready).toBe('0.3.0')
    expect(native.checks).toBe(0) // no Squirrel.Mac
    quitHandlers.forEach((h) => h({}, 0))
    expect(fake.installs).toEqual([`quit ${file}`])
    // the other processor's AppImage of the same release is not this app's
    const evil = path.join(DIR, 'other-arch.AppImage')
    served.set(`${TEAM}/downloads/stable.json`, signedLinux(img, '0.3.0', process.arch === 'arm64' ? 'x64' : 'arm64'))
    fake.next = { file: evil, bytes: img }
    quitHandlers = []
    const v = updater('linux')
    await v.check()
    await settle()
    expect(v.ready).toBeNull()
    expect(fs.existsSync(evil)).toBe(false)
  })

  test('.deb: one line once per version, its button opens the download page; nothing is downloaded', async () => {
    fs.rmSync(path.join(DIR, 'update-notice.json'), { force: true })
    served.set(`${TEAM}/downloads/stable.json`, signedLinux(crypto.randomBytes(10)))
    const u = updater('linux', 'notice')
    await u.check()
    expect(dialogs).toEqual(['Version 0.3.0 is out. You have 0.2.5.'])
    expect(opened.length + appsOpened).toBe(1)
    expect(fake.downloads).toBe(0)
    expect(fetched).toEqual([`${TEAM}/downloads/stable.json`])
    // the same version again (a later check, the next start): nothing
    await updater('linux', 'notice').check()
    expect(dialogs.length).toBe(1)
    // a manifest that does not verify, or one without a Linux app: nothing
    fs.rmSync(path.join(DIR, 'update-notice.json'), { force: true })
    served.set(`${TEAM}/downloads/stable.json`, signed(crypto.randomBytes(10), '0.4.0'))
    await updater('linux', 'notice').check()
    served.set(`${TEAM}/downloads/stable.json`, signedLinux(crypto.randomBytes(10), '0.4.0').replace(/"sig": "[^"]+"/, '"sig": "AAAA"'))
    await updater('linux', 'notice').check()
    expect(dialogs.length).toBe(1)
    fs.rmSync(path.join(DIR, 'update-notice.json'), { force: true })
  })
})

// the app menu's "Check for updates…" (audit 2026-12-02 #45): a check now, and one line on what it found, every time
describe('a packaged copy with its own data folder (MYCEL_DESKTOP_USER_DATA)', () => {
  const before = process.env.MYCEL_DESKTOP_USER_DATA
  afterEach(() => { if (before === undefined) delete process.env.MYCEL_DESKTOP_USER_DATA; else process.env.MYCEL_DESKTOP_USER_DATA = before })
  const start = (platform: NodeJS.Platform) => new DesktopUpdater({ team: () => ({ id: 't1', origin: TEAM }), window: () => null, locale: () => 'en', openApps: () => {}, changed: () => {}, restartBlockers: async () => blockers }, { keys: KEYS, product: OFFICE_PRODUCT, platform })

  test('neither checks, downloads nor installs, by itself or from the menu; the installed app does', async () => {
    const exe = crypto.randomBytes(512)
    let checks = 0
    const real = fake.checkForUpdates
    fake.checkForUpdates = async function (this: FakeUpdater) { checks++; return real.call(fake) }
    try {
      for (const own of [true, false]) {
        if (own) process.env.MYCEL_DESKTOP_USER_DATA = DIR; else delete process.env.MYCEL_DESKTOP_USER_DATA
        fake.next = { file: path.join(DIR, 'own-data.exe'), bytes: exe }
        served.set(`${TEAM}/downloads/stable.json`, signed(exe))
        const u = start('win32')
        expect(u.mode).toBe(own ? 'off' : 'auto-install')
        await u.check()
        await u.checkNow()
        await settle()
        expect({ checked: checks > 0, downloads: fake.downloads, ready: u.ready }).toEqual(own ? { checked: false, downloads: 0, ready: null } : { checked: true, downloads: 1, ready: '0.3.0' })
        expect(quitHandlers.length).toBe(own ? 0 : 1)
        u.stop()
      }
    } finally { delete (fake as Partial<FakeUpdater>).checkForUpdates }
  })
})

describe('Check for updates… checks now and says what it found', () => {
  test('nothing newer: "You have the newest version"', async () => {
    fake.available = null
    const u = updater()
    await u.checkNow()
    expect(dialogs).toEqual(['You have the newest version (0.2.5).'])
    expect(fake.downloads).toBe(0)
  })

  test('a newer version: "downloading" at once; once ready, "ready to install" with Restart now (Later installs nothing)', async () => {
    const exe = crypto.randomBytes(3000)
    const file = path.join(DIR, 'menu.exe')
    served.set(`${TEAM}/downloads/stable.json`, signed(exe))
    fake.next = { file, bytes: exe }
    const u = updater()
    await u.checkNow()
    await settle()
    expect(dialogs[0]).toBe("Version 0.3.0 is downloading. It installs when you quit the app, or by itself while you're away.")
    expect(u.ready).toBe('0.3.0')
    await u.checkNow()
    expect(dialogs[1]).toBe('Version 0.3.0 is ready to install.')
    expect(fake.installs).toEqual([])
    expect(fake.downloads).toBe(1)
    u.stop()
  })

  test('no team open: sign in first; nothing could be read: say so', async () => {
    const none = new DesktopUpdater({ team: () => null, window: () => null, locale: () => 'en', openApps: () => {}, changed: () => {}, restartBlockers: async () => blockers }, { keys: KEYS, product: OFFICE_PRODUCT, platform: 'win32' })
    ;(none as unknown as { mode: string }).mode = 'auto-install'
    await none.checkNow()
    expect(dialogs).toEqual(['Sign in to a team first. Updates come from your team.'])
    fake.checkForUpdates = async () => { throw new Error('offline') }
    try { await updater().checkNow() } finally { delete (fake as Partial<FakeUpdater>).checkForUpdates }
    expect(dialogs[1]).toBe("Couldn't check for updates. Check your internet connection and try again.")
  })

  test('.deb: the line about a newer version comes again from the menu, though the timer says it once per version', async () => {
    fs.rmSync(path.join(DIR, 'update-notice.json'), { force: true })
    served.set(`${TEAM}/downloads/stable.json`, signedLinux(crypto.randomBytes(10)))
    await updater('linux', 'notice').check()
    await updater('linux', 'notice').check()
    expect(dialogs).toEqual(['Version 0.3.0 is out. You have 0.2.5.'])
    await updater('linux', 'notice').checkNow()
    expect(dialogs).toEqual(['Version 0.3.0 is out. You have 0.2.5.', 'Version 0.3.0 is out. You have 0.2.5.'])
    fs.rmSync(path.join(DIR, 'update-notice.json'), { force: true })
  })
})

describe('a ready update restarts by itself only when nobody uses the app and nothing would be lost', () => {
  async function ready() {
    const zip = crypto.randomBytes(3000)
    served.set(`${TEAM}/downloads/stable.json`, signedMac(zip))
    fake.next = { file: path.join(DIR, `idle-${Math.random()}.zip`), bytes: zip }
    const u = updater('darwin')
    await u.check()
    await settle()
    u.stop()
    expect(u.ready).toBe('0.3.0')
    return u
  }

  test('in use, focused, busy, browser pages, or a page that cannot say: no restart', async () => {
    const u = await ready()
    idle.seconds = 60
    expect(await u.idleRestart()).toBe(false)
    idle.seconds = 3600
    idle.focused = true
    expect(await u.idleRestart()).toBe(false)
    idle.focused = false
    for (const b of [{ pageBusy: true }, { pageBusy: null }, { browserTabs: 1 }]) {
      blockers = { ...noBlockers(), ...b }
      expect(await u.idleRestart()).toBe(false)
    }
    expect(fake.installs).toEqual([])
  })

  test('idle (or the screen locked) and nothing busy: restarts into the update and keeps the open page', async () => {
    const u = await ready()
    idle.state = 'locked'
    blockers = { pageBusy: false, browserTabs: 0, resume: { page: { teamId: 't1', path: '/chat/abc' }, window: 'minimized', at: Date.now() } }
    expect(await u.idleRestart()).toBe(true)
    expect(fake.installs.length).toBe(1)
    const r = JSON.parse(fs.readFileSync(path.join(DIR, 'update-resume.json'), 'utf8'))
    expect([r.page.path, r.window]).toEqual(['/chat/abc', 'minimized'])
  })

  test('Windows: an installer changed since its check never restarts, and no page is kept for a restart that did not happen', async () => {
    const exe = crypto.randomBytes(3000)
    const file = path.join(DIR, 'idle-swapped.exe')
    served.set(`${TEAM}/downloads/stable.json`, signed(exe))
    fake.next = { file, bytes: exe }
    const u = updater()
    await u.check()
    await settle()
    u.stop()
    expect(u.ready).toBe('0.3.0')
    fs.writeFileSync(file, crypto.randomBytes(3000))
    idle.seconds = 3600
    expect(await u.idleRestart()).toBe(false)
    expect(fake.installs).toEqual([])
    expect(fs.existsSync(path.join(DIR, 'update-resume.json'))).toBe(false)
  })
})

// 2026-12-07: 0.41 had 0.42 waiting for a restart, 0.43 came out, and "Check for updates" still said 0.42 (every check
// stopped once an update was ready). A newer release now replaces the waiting one, but only after it is verified; until
// then the waiting one stays installable (Windows/AppImage: its file is kept outside electron-updater's pending folder,
// which a new download empties; Mac: Squirrel.Mac keeps what it staged).
describe('a newer release replaces the update waiting for a restart, only once it is verified', () => {
  const kept = (file: string) => path.join(CACHE, 'kept', path.basename(file))
  const pendingVersion = () => JSON.parse(fs.readFileSync(path.join(DIR, 'update-pending.json'), 'utf8')).version

  /** an updater with 0.3.0 downloaded, verified and ready; the feed then offers `next` */
  async function readyThenNewer(platform: NodeJS.Platform, sign: (b: Uint8Array, v?: string) => string, ext: string) {
    const old = crypto.randomBytes(3000)
    const oldFile = path.join(DIR, `ready-0.3.0.${ext}`)
    fake.available = { version: '0.3.0' }
    served.set(`${TEAM}/downloads/stable.json`, sign(old))
    fake.next = { file: oldFile, bytes: old }
    const u = updater(platform)
    await u.check()
    await settle()
    u.stop()
    expect(u.ready).toBe('0.3.0')
    const bytes = crypto.randomBytes(3000)
    const file = path.join(DIR, `newer-0.4.0.${ext}`)
    fake.available = { version: '0.4.0' }
    fake.next = { file, bytes }
    return { u, oldFile, old, file, bytes }
  }

  test('Windows: ready 0.3.0, the feed offers 0.4.0: downloaded, verified, ready 0.4.0; restart and quit install 0.4.0', async () => {
    const { u, oldFile, file, bytes } = await readyThenNewer('win32', signed, 'exe')
    served.set(`${TEAM}/downloads/stable.json`, signed(bytes, '0.4.0'))
    await u.check()
    await settle()
    u.stop()
    expect(fake.downloads).toBe(2)
    expect(u.ready).toBe('0.4.0')
    expect(pendingVersion()).toBe('0.4.0')
    // the replaced installer is gone (from pending and from kept)
    expect(fs.existsSync(oldFile)).toBe(false)
    expect(fs.existsSync(kept(oldFile))).toBe(false)
    expect(dialogs).toEqual([])
    u.restartNow()
    quitHandlers.forEach((h) => h({}, 0))
    expect(fake.installs).toEqual([`restart ${file}`, `quit ${file}`])
  })

  test('Windows: the newer download is refused: deleted and said once, 0.3.0 stays ready and installs its verified file', async () => {
    const { u, oldFile, old, file } = await readyThenNewer('win32', signed, 'exe')
    // the signed release names other bytes for 0.4.0
    served.set(`${TEAM}/downloads/stable.json`, signed(crypto.randomBytes(3000), '0.4.0'))
    await u.check()
    await settle()
    u.stop()
    expect(fake.downloads).toBe(2)
    expect(u.ready).toBe('0.3.0')
    expect(pendingVersion()).toBe('0.3.0')
    expect(fs.existsSync(file)).toBe(false)
    expect(dialogs).toEqual(["This update didn't pass its safety check, so it wasn't installed."])
    expect(fs.readFileSync(kept(oldFile))).toEqual(Buffer.from(old))
    quitHandlers.forEach((h) => h({}, 0))
    u.restartNow()
    expect(fake.installs).toEqual([`quit ${kept(oldFile)}`, `restart ${kept(oldFile)}`])
    // not downloaded again in this run; the menu says the ready one
    await u.checkNow()
    expect(fake.downloads).toBe(2)
    expect(dialogs[1]).toBe('Version 0.3.0 is ready to install.')
  })

  test('Windows: the newer download breaks off (electron-updater emptied pending): 0.3.0 stays ready and installs', async () => {
    const { u, oldFile } = await readyThenNewer('win32', signed, 'exe')
    fake.failDownload = true
    await u.check()
    await settle()
    u.stop()
    expect(u.ready).toBe('0.3.0')
    quitHandlers.forEach((h) => h({}, 0))
    expect(fake.installs).toEqual([`quit ${kept(oldFile)}`])
  })

  test('the feed offers the ready version: nothing is downloaded, the menu says it is ready', async () => {
    const { u, oldFile } = await readyThenNewer('win32', signed, 'exe')
    fake.available = { version: '0.3.0' }
    await u.check()
    await u.checkNow()
    await settle()
    expect(fake.downloads).toBe(1)
    expect(u.ready).toBe('0.3.0')
    expect(fs.existsSync(oldFile)).toBe(true) // not moved either
    expect(dialogs).toEqual(['Version 0.3.0 is ready to install.'])
  })

  test('the menu with 0.3.0 ready and 0.4.0 out says 0.4.0 is downloading, then 0.4.0 is ready', async () => {
    const { u, bytes } = await readyThenNewer('win32', signed, 'exe')
    served.set(`${TEAM}/downloads/stable.json`, signed(bytes, '0.4.0'))
    await u.checkNow()
    await settle()
    expect(dialogs[0]).toBe("Version 0.4.0 is downloading. It installs when you quit the app, or by itself while you're away.")
    expect(u.ready).toBe('0.4.0')
    await u.checkNow()
    expect(dialogs[1]).toBe('Version 0.4.0 is ready to install.')
    u.stop()
  })

  test('no idle restart into 0.3.0 while 0.4.0 downloads or is being checked', async () => {
    const { u, bytes } = await readyThenNewer('win32', signed, 'exe')
    let release!: () => void
    const gate = new Promise<void>((r) => { release = r })
    const realFetch = ses.fetch
    ses.fetch = async (url: string) => { await gate; return realFetch(url) }
    try {
      served.set(`${TEAM}/downloads/stable.json`, signed(bytes, '0.4.0'))
      await u.check()
      idle.seconds = 3600
      expect(await u.idleRestart()).toBe(false)
      expect(fake.installs).toEqual([])
      release()
      await settle()
      u.stop()
      expect(u.ready).toBe('0.4.0')
      expect(await u.idleRestart()).toBe(true)
    } finally { ses.fetch = realFetch }
  })

  test('Mac: 0.4.0 verified is handed to Squirrel.Mac and becomes ready; a refused one never reaches Squirrel, 0.3.0 stays', async () => {
    const { u, bytes } = await readyThenNewer('darwin', signedMac, 'zip')
    expect(native.checks).toBe(1)
    served.set(`${TEAM}/downloads/stable.json`, signedMac(bytes, '0.4.0'))
    await u.check()
    await settle()
    u.stop()
    expect(native.checks).toBe(2)
    expect(u.ready).toBe('0.4.0')
    expect(pendingVersion()).toBe('0.4.0')
    expect(dialogs).toEqual([])
    u.restartNow()
    expect(fake.installs.length).toBe(1)

    const r = await readyThenNewer('darwin', signedMac, 'zip')
    const checks = native.checks
    served.set(`${TEAM}/downloads/stable.json`, signedMac(crypto.randomBytes(3000), '0.4.0'))
    await r.u.check()
    await settle()
    r.u.stop()
    expect(native.checks).toBe(checks)
    expect(r.u.ready).toBe('0.3.0')
    expect(pendingVersion()).toBe('0.3.0')
    // the same version again: nothing downloaded
    fake.available = { version: '0.3.0' }
    const n = fake.downloads
    await r.u.check()
    expect(fake.downloads).toBe(n)
  })

  test('Mac: Squirrel.Mac refuses the newer zip: 0.3.0 (what it staged) stays ready', async () => {
    const { u, bytes } = await readyThenNewer('darwin', signedMac, 'zip')
    served.set(`${TEAM}/downloads/stable.json`, signedMac(bytes, '0.4.0'))
    native.fail = 'Code signature at URL did not pass validation'
    const app = (await import('electron')).app as unknown as { isInApplicationsFolder: () => boolean }
    const was = app.isInApplicationsFolder
    app.isInApplicationsFolder = () => true
    try {
      await u.check()
      await settle()
      u.stop()
      expect(u.ready).toBe('0.3.0')
      expect(pendingVersion()).toBe('0.3.0')
    } finally { app.isInApplicationsFolder = was }
  })

  test('Linux AppImage: 0.4.0 replaces 0.3.0 once verified; a refused 0.4.0 leaves 0.3.0 installing its kept AppImage', async () => {
    const { u, file, bytes } = await readyThenNewer('linux', signedLinux, 'AppImage')
    served.set(`${TEAM}/downloads/stable.json`, signedLinux(bytes, '0.4.0'))
    await u.check()
    await settle()
    u.stop()
    expect(u.ready).toBe('0.4.0')
    quitHandlers.forEach((h) => h({}, 0))
    expect(fake.installs).toEqual([`quit ${file}`])

    quitHandlers = []
    fake.installs = []
    const r = await readyThenNewer('linux', signedLinux, 'AppImage')
    served.set(`${TEAM}/downloads/stable.json`, signedLinux(crypto.randomBytes(3000), '0.4.0'))
    await r.u.check()
    await settle()
    r.u.stop()
    expect(r.u.ready).toBe('0.3.0')
    quitHandlers.forEach((h) => h({}, 0))
    expect(fake.installs).toEqual([`quit ${kept(r.oldFile)}`])
  })
})
