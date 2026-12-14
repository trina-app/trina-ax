// App-led linking of the <app> in Chrome extension, the desktop app's side (shared/src/chrome-native.ts): the browser
// profiles of this OS user, read from each browser's own files, the native messaging host manifests that let Chrome,
// Edge and Brave start our helper for our extension ids only, and how a profile is opened on the store page or on the
// extension's pair page. No Electron here (tests/unit/e-desktop-chrome-profiles.test.ts).
//
// Environment (development and tests only: honoured when `overrides` is on, i.e. an unpacked app or a test):
//   MYCEL_CHROME_DATA_DIRS  `chrome=/tmp/a,edge=/tmp/b`: the browsers' user data folders instead of the real ones (only
//                           the listed browsers); the app then opens them with --user-data-dir
//   MYCEL_CHROME_BINARIES   `chrome=/path/to/Chromium`: the programs that open them
import { execFileSync, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_NATIVE_HOST, CHROME_PAIR_PAGE, chromeExtensionIds, chromeStoreUrl, isMadeUpProfileName } from '@mycel/shared/chrome-native'
import type { DesktopBrowserProfile } from '@mycel/shared/desktop-bridge'

export type BrowserId = DesktopBrowserProfile['browser']
export const BROWSERS: readonly BrowserId[] = ['chrome', 'edge', 'brave']
type Platform = NodeJS.Platform

export interface ChromeEnv {
  platform: Platform
  home: string
  env: NodeJS.ProcessEnv
  /** read MYCEL_CHROME_DATA_DIRS / MYCEL_CHROME_BINARIES (never in a packaged app) */
  overrides: boolean
}
export const chromeEnv = (overrides: boolean): ChromeEnv => ({ platform: process.platform, home: os.homedir(), env: process.env, overrides })

function parseMap(v: string | undefined): Partial<Record<BrowserId, string>> {
  const out: Partial<Record<BrowserId, string>> = {}
  for (const part of (v ?? '').split(',')) {
    const i = part.indexOf('=')
    const k = part.slice(0, i).trim() as BrowserId
    const p = part.slice(i + 1).trim()
    if (i > 0 && BROWSERS.includes(k) && path.isAbsolute(p)) out[k] = p
  }
  return out
}

/** each browser's user data folder for this OS user (whether or not the browser is installed) */
export function browserDataDirs(e: ChromeEnv): { dirs: Partial<Record<BrowserId, string>>; overridden: boolean } {
  const own = e.overrides ? parseMap(e.env.MYCEL_CHROME_DATA_DIRS) : {}
  if (Object.keys(own).length) return { dirs: own, overridden: true }
  if (e.platform === 'darwin') {
    const s = path.join(e.home, 'Library', 'Application Support')
    return { dirs: { chrome: path.join(s, 'Google', 'Chrome'), edge: path.join(s, 'Microsoft Edge'), brave: path.join(s, 'BraveSoftware', 'Brave-Browser') }, overridden: false }
  }
  if (e.platform === 'win32') {
    const l = e.env.LOCALAPPDATA || path.join(e.home, 'AppData', 'Local')
    return { dirs: { chrome: path.win32.join(l, 'Google', 'Chrome', 'User Data'), edge: path.win32.join(l, 'Microsoft', 'Edge', 'User Data'), brave: path.win32.join(l, 'BraveSoftware', 'Brave-Browser', 'User Data') }, overridden: false }
  }
  const c = e.env.XDG_CONFIG_HOME && path.isAbsolute(e.env.XDG_CONFIG_HOME) ? e.env.XDG_CONFIG_HOME : path.join(e.home, '.config')
  return { dirs: { chrome: path.join(c, 'google-chrome'), edge: path.join(c, 'microsoft-edge'), brave: path.join(c, 'BraveSoftware', 'Brave-Browser') }, overridden: false }
}

/** the program that opens a browser: the first that exists */
export function browserBinary(browser: BrowserId, e: ChromeEnv, exists: (p: string) => boolean = fs.existsSync): string | null {
  const own = e.overrides ? parseMap(e.env.MYCEL_CHROME_BINARIES)[browser] : undefined
  if (own) return exists(own) ? own : null
  const mac = { chrome: 'Google Chrome', edge: 'Microsoft Edge', brave: 'Brave Browser' }[browser]
  const list =
    e.platform === 'darwin'
      ? ['/Applications', path.join(e.home, 'Applications')].map((d) => path.join(d, `${mac}.app`, 'Contents', 'MacOS', mac))
      : e.platform === 'win32'
        ? [e.env.PROGRAMFILES, e.env['PROGRAMFILES(X86)'], e.env.LOCALAPPDATA].filter((d): d is string => !!d).map((d) =>
            browser === 'chrome' ? path.win32.join(d, 'Google', 'Chrome', 'Application', 'chrome.exe')
            : browser === 'edge' ? path.win32.join(d, 'Microsoft', 'Edge', 'Application', 'msedge.exe')
            : path.win32.join(d, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe'))
        : (browser === 'chrome' ? ['google-chrome', 'google-chrome-stable'] : browser === 'edge' ? ['microsoft-edge', 'microsoft-edge-stable'] : ['brave-browser', 'brave-browser-stable']).map((n) => path.join('/usr/bin', n))
  return list.find(exists) ?? null
}

/** "Chrome on Mac": the browser and the system, as the pair reply and the link's label name them */
export function browserLabel(browser: BrowserId, platform: Platform): string {
  const b = { chrome: 'Chrome', edge: 'Edge', brave: 'Brave' }[browser]
  return `${b} on ${platform === 'darwin' ? 'Mac' : platform === 'win32' ? 'Windows' : 'Linux'}`
}

const readJson = (file: string): unknown => {
  try {
    const st = fs.statSync(file)
    // Preferences of a profile with many extensions can be a few MB; anything far larger is not a browser's file
    if (!st.isFile() || st.size > 32 * 1024 * 1024) return null
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}
const obj = (v: unknown): Record<string, unknown> | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null)
const str = (v: unknown, max: number): string | undefined => (typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : undefined)
/** a profile folder name as Chrome makes them ("Default", "Profile 3", "Guest Profile" is not listed): no path parts */
export const isProfileDir = (d: string): boolean => /^[A-Za-z0-9 ._-]{1,64}$/.test(d) && d !== '.' && d !== '..'

/**
 * The name Chrome shows for a profile (its profile menu and picker, ProfileAttributesEntry::GetName): the name the person
 * gave it; for a name Chrome made up ("Your Chrome", "Person 1", `is_using_default_name`), or a managed profile Chrome
 * named after its account's domain, the Google name ("dion": `gaia_given_name`, else `gaia_name`). No Google name but an
 * account: none, so the profile is named after its account (shared chromeProfileLabel). Nothing at all: the folder.
 * `google: false`: leave the Google name out (it is another profile's name too: parseLocalState).
 */
export function profileName(p: Record<string, unknown>, dir: string, email?: string, google = true): string {
  const own = str(p.name, 200)
  const gaia = google ? str(p.gaia_given_name, 200) ?? str(p.gaia_name, 200) : undefined
  const domain = email?.split('@')[1]?.toLowerCase()
  const madeUp = p.is_using_default_name === true || (!!own && isMadeUpProfileName(own)) || (!!own && !!domain && own.toLowerCase() === domain)
  if (own && !madeUp) return own
  if (gaia) return gaia
  return p.is_using_default_name === true && email ? '' : own ?? (email ? '' : dir)
}

/** Local State's `profile.info_cache`: folder → name and Google account, in the browser's own order */
export function parseLocalState(json: unknown): { dir: string; name: string; email?: string }[] {
  const cache = obj(obj(obj(json)?.profile)?.info_cache)
  if (!cache) return []
  const found: { dir: string; p: Record<string, unknown>; email?: string }[] = []
  for (const [dir, v] of Object.entries(cache)) {
    const p = obj(v)
    if (!p || !isProfileDir(dir) || p.is_ephemeral === true || p.is_omitted_from_profile_list === true) continue
    const raw = str(p.user_name, 254)
    const email = raw?.includes('@') ? raw : undefined
    found.push({ dir, p, ...(email ? { email } : {}) })
  }
  // two profiles with one Google name ("dion" at home and at work): neither takes it, so each keeps its account and a
  // request by name stays apart (connect_browser_profile matches names; Chrome would add "(Person 2)")
  const first = found.map((f) => profileName(f.p, f.dir, f.email))
  const count = new Map<string, number>()
  for (const n of first) if (n) count.set(n.toLowerCase(), (count.get(n.toLowerCase()) ?? 0) + 1)
  return found.slice(0, 100).map((f, i) => {
    const shared = !!first[i] && (count.get(first[i]!.toLowerCase()) ?? 0) > 1 && first[i] !== profileName(f.p, f.dir, f.email, false)
    return { dir: f.dir, name: shared ? profileName(f.p, f.dir, f.email, false) : first[i]!, ...(f.email ? { email: f.email } : {}) }
  })
}

/** the first of our extension ids that this profile's Preferences or Secure Preferences list (installed, not removed) */
export function installedId(profileFolder: string, ids: string[]): string | null {
  for (const f of ['Secure Preferences', 'Preferences']) {
    const settings = obj(obj(obj(readJson(path.join(profileFolder, f)))?.extensions)?.settings)
    if (!settings) continue
    for (const id of ids) if (isInstalledEntry(settings[id])) return id
  }
  return null
}

/**
 * One `extensions.settings` entry of a browser's (Secure) Preferences is an extension that is there and on: the browser
 * writes where it lives (`path`: "<id>/<version>" from the store, the folder of an unpacked one) and when it came
 * (`first_install_time` / `install_time`) on every install. After a removal the browser can leave the id behind with
 * nothing of that (an empty `{}`, QA run 3b A-75): not installed, so Settings › AI browser offers Add again. State 0 is
 * turned off by the person and 2 removed (an external one); either, or a disable reason, cannot pair.
 */
export function isInstalledEntry(v: unknown): boolean {
  const s = obj(v)
  if (!s) return false
  const placed = (typeof s.path === 'string' && s.path.length > 0) || s.first_install_time !== undefined || s.install_time !== undefined
  if (!placed || s.state === 0 || s.state === 2) return false
  return !(Array.isArray(s.disable_reasons) && s.disable_reasons.length) && !(typeof s.disable_reasons === 'number' && s.disable_reasons !== 0)
}

export interface FoundProfile extends DesktopBrowserProfile {
  /** our extension id installed there (pair page), when installed */
  id?: string
}

/** every browser profile of this OS user (Chrome, Edge, Brave), with whether our extension is in it */
export function listProfiles(e: ChromeEnv, ids: string[]): FoundProfile[] {
  const out: FoundProfile[] = []
  const { dirs } = browserDataDirs(e)
  for (const browser of BROWSERS) {
    const root = dirs[browser]
    if (!root) continue
    for (const p of parseLocalState(readJson(path.join(root, 'Local State')))) {
      const id = installedId(path.join(root, p.dir), ids)
      out.push({ browser, dir: p.dir, name: p.name, ...(p.email ? { email: p.email } : {}), installed: !!id, ...(id ? { id } : {}) })
    }
  }
  return out
}

/** the extension storage files of one profile are read at most this large (a log of a few KB is usual) */
const MARK_FILE_MAX = 2 * 1024 * 1024
/** per profile: its LevelDB logs and at most this many of its newest tables */
const MARK_TABLES_MAX = 2

/**
 * Which profile of this OS user holds the extension's one-time mark (docs/decisions/20261130-browser-relink-and-phone.md):
 * the extension writes it into its own storage (chrome.storage.local) just before it spends a pair code from its own
 * icon, and the browser keeps that storage in the profile's folder (`Local Extension Settings/<our id>/`, LevelDB: a
 * fresh write is in its .log as written). Only our extension ids' folders are read (not whether Preferences lists it
 * yet: the browser writes those a few seconds late, review), only for the mark's bytes, without blocking the app; nothing
 * of it leaves the computer but the profile found. A mark is random (32 bytes), so a match is that profile.
 */
export async function findMark(e: ChromeEnv, ids: string[], mark: string): Promise<{ browser: BrowserId; dir: string } | null> {
  if (!/^[A-Za-z0-9_-]{43}$/.test(mark)) return null
  const needle = Buffer.from(mark, 'utf8')
  const { dirs } = browserDataDirs(e)
  for (const browser of BROWSERS) {
    const root = dirs[browser]
    if (!root) continue
    for (const p of parseLocalState(readJson(path.join(root, 'Local State')))) {
      for (const id of ids) {
        const folder = path.join(root, p.dir, 'Local Extension Settings', id)
        let files: { f: string; t: number; log: boolean }[] = []
        try {
          const names = (await fs.promises.readdir(folder)).filter((n) => /\.(log|ldb)$/.test(n))
          files = (await Promise.all(names.map(async (n) => { try { const st = await fs.promises.stat(path.join(folder, n)); return st.isFile() && st.size <= MARK_FILE_MAX ? { f: path.join(folder, n), t: st.mtimeMs, log: n.endsWith('.log') } : null } catch { return null } })))
            .filter((x): x is { f: string; t: number; log: boolean } => !!x)
        } catch { continue }
        const tables = files.filter((x) => !x.log).sort((a, b) => b.t - a.t).slice(0, MARK_TABLES_MAX)
        for (const x of [...files.filter((y) => y.log), ...tables]) {
          try { if ((await fs.promises.readFile(x.f)).includes(needle)) return { browser, dir: p.dir } } catch { /* written or removed just now: the next one */ }
        }
      }
    }
  }
  return null
}

// ---------------------------------------------------------------- native messaging host manifests

/** The manifest Chrome reads to start the helper: our ids only (the dev id only in a development run), no wildcard. */
export function nativeHostManifest(helperPath: string, dev: boolean): Record<string, unknown> | null {
  const ids = chromeExtensionIds(dev)
  if (!ids.length) return null
  return {
    name: CHROME_NATIVE_HOST,
    description: 'Links this browser profile to your team through the desktop app on this computer',
    path: helperPath,
    type: 'stdio',
    allowed_origins: ids.map((id) => `chrome-extension://${id}/`),
  }
}

// ---------------------------------------------------------------- Windows: the registry

/** The few registry operations registration needs, on HKCU only (tests give a fake one) */
export interface WinReg {
  /** a key's default value, or null when it is not there */
  get(key: string): string | null
  set(key: string, value: string): boolean
}

/** reg.exe by its full path (never one found in the working folder) */
export function systemReg(env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): WinReg {
  const reg = path.win32.join(env.SystemRoot && path.win32.isAbsolute(env.SystemRoot) ? env.SystemRoot : 'C:\\Windows', 'System32', 'reg.exe')
  const run = (args: string[]) => execFileSync(reg, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 15_000, windowsHide: true })
  return {
    get(key) {
      try { return run(['query', key, '/ve']).split(/\r?\n/).map((l) => l.match(/^\s+\S.*?\s{4}REG_\w+\s{4}(.*)$/)).find(Boolean)?.[1] ?? null } catch { return null }
    },
    set(key, value) {
      try { run(['add', key, '/ve', '/t', 'REG_SZ', '/d', value, '/f']); return true } catch { return false }
    },
  }
}

/** where each browser looks for per-user helpers on Windows (every profile of that browser); Chromium and Chrome for
 * Testing only in a development run */
export const WINDOWS_HOST_KEYS = {
  chrome: 'HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts',
  edge: 'HKCU\\Software\\Microsoft\\Edge\\NativeMessagingHosts',
  brave: 'HKCU\\Software\\BraveSoftware\\Brave-Browser\\NativeMessagingHosts',
  chromium: 'HKCU\\Software\\Chromium\\NativeMessagingHosts',
  cft: 'HKCU\\Software\\Google\\Chrome for Testing\\NativeMessagingHosts',
} as const

/** Windows: the manifest in `dir` and each browser's key pointing at it; what was written (unchanged ones count) */
export function registerWindowsHost(dir: string, manifest: Record<string, unknown>, reg: WinReg, dev: boolean): string[] {
  const file = path.join(dir, `${CHROME_NATIVE_HOST}.json`)
  const text = JSON.stringify(manifest, null, 2) + '\n'
  try {
    fs.mkdirSync(dir, { recursive: true })
    if (!(fs.existsSync(file) && fs.readFileSync(file, 'utf8') === text)) {
      const tmp = `${file}.${process.pid}.tmp`
      fs.writeFileSync(tmp, text)
      fs.renameSync(tmp, file)
    }
  } catch { return [] }
  const done = [file]
  for (const [b, k] of Object.entries(WINDOWS_HOST_KEYS)) {
    if (!dev && (b === 'chromium' || b === 'cft')) continue
    const key = `${k}\\${CHROME_NATIVE_HOST}`
    const now = reg.get(key)
    if ((now !== null && path.win32.normalize(now).toLowerCase() === path.win32.normalize(file).toLowerCase()) || reg.set(key, file)) done.push(key)
  }
  return done
}

// ---------------------------------------------------------------- Linux: an AppImage's helper

/** An AppImage runs from a mount that changes every start: its helper is copied into a folder of this user's own
 * (made 0700, never through a link) by a temporary file and a rename (a running copy is never written over). */
export function copyHelperOut(helper: string, dir: string): string {
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
  const st = fs.lstatSync(dir)
  if (!st.isDirectory() || (typeof process.getuid === 'function' && st.uid !== process.getuid())) throw new Error(`not this user's folder: ${dir}`)
  fs.chmodSync(dir, 0o700)
  const out = path.join(dir, path.basename(helper))
  const same = fs.existsSync(out) && fs.statSync(out).size === fs.statSync(helper).size && fs.readFileSync(out).equals(fs.readFileSync(helper))
  if (same) return out
  const tmp = `${out}.${process.pid}.tmp`
  fs.copyFileSync(helper, tmp)
  fs.chmodSync(tmp, 0o700)
  fs.renameSync(tmp, out)
  return out
}

/** where each browser looks for per-user hosts (macOS, Linux; Windows uses the registry: registerWindowsHost). Only
 * for browsers whose user data folder exists (installed and started once). Chromium too: it reads its own folder. */
export function nativeHostDirs(e: ChromeEnv, exists: (p: string) => boolean = fs.existsSync): string[] {
  if (e.platform === 'win32') return []
  const { dirs, overridden } = browserDataDirs(e)
  const roots = Object.values(dirs)
  if (!overridden) roots.push(e.platform === 'darwin' ? path.join(e.home, 'Library', 'Application Support', 'Chromium') : path.join(e.env.XDG_CONFIG_HOME && path.isAbsolute(e.env.XDG_CONFIG_HOME) ? e.env.XDG_CONFIG_HOME : path.join(e.home, '.config'), 'chromium'))
  return roots.filter(exists).map((r) => path.join(r, 'NativeMessagingHosts'))
}

/** A dev run (or a socket elsewhere than the helper's default) starts the helper through a small script that names
 * the socket: Chrome gives a host no arguments of ours. Written into the app's own user data folder (0700 script). */
export function devHostScript(file: string, helper: string, socket: string): string {
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  fs.writeFileSync(file, `#!/bin/sh\nMYCEL_CHROME_PAIR_SOCKET=${q(socket)} exec ${q(helper)} "$@"\n`, { mode: 0o700 })
  fs.chmodSync(file, 0o700)
  return file
}

/** Write (or refresh) the manifest in each folder; returns the files written. Nothing when no id is allowed yet. */
export function writeNativeHostManifests(dirs: string[], helperPath: string, dev: boolean): string[] {
  const m = nativeHostManifest(helperPath, dev)
  if (!m) return []
  const text = JSON.stringify(m, null, 2) + '\n'
  const done: string[] = []
  for (const d of dirs) {
    try {
      fs.mkdirSync(d, { recursive: true })
      const f = path.join(d, `${CHROME_NATIVE_HOST}.json`)
      if (fs.existsSync(f) && fs.readFileSync(f, 'utf8') === text) { done.push(f); continue }
      const tmp = `${f}.${process.pid}.tmp`
      fs.writeFileSync(tmp, text, { mode: 0o644 })
      fs.renameSync(tmp, f)
      done.push(f)
    } catch {
      /* a folder we may not write: that browser falls back to the in-profile Connect */
    }
  }
  return done
}

// ---------------------------------------------------------------- opening a profile

/** the page a profile opens on: the store page without the extension, else the pair page with the app's nonce */
export function pairPageUrl(id: string, nonce: string): string {
  return `chrome-extension://${id}/${CHROME_PAIR_PAGE}#nonce=${nonce}`
}
/** the extension's page the app opens to wake a closed profile for the AI: it minimises its window or closes itself
 * (docs/decisions/20261207-browser-profile-opens-itself.md) */
export function wakePageUrl(id: string): string {
  return `chrome-extension://${id}/${CHROME_PAIR_PAGE}#wake`
}
export { chromeStoreUrl }

/** `minimized`: Windows starts the program with its first window minimised and not active (windowsMinimizedStart) */
export type Exec = (file: string, args: string[], o?: { minimized?: boolean }) => Promise<boolean>
/** start a program with an argument list (no shell), detached from the app (a browser it starts outlives the app).
 * True when it exited 0 (a running browser took the URL from it, or `start` handed it on) or still runs after a few
 * seconds (it is the browser). */
export const execBrowser: Exec = (file, args, o) =>
  new Promise((resolve) => {
    let settled = false
    const done = (ok: boolean) => { if (!settled) { settled = true; resolve(ok) } }
    const min = o?.minimized && process.platform === 'win32' ? windowsMinimizedStart(file, args) : null
    let child: ReturnType<typeof spawn>
    try {
      child = min
        ? spawn(min.file, min.args, { detached: true, stdio: 'ignore', windowsHide: true, windowsVerbatimArguments: true, env: browserSpawnEnv() })
        : spawn(file, args, { detached: true, stdio: 'ignore', windowsHide: true, env: browserSpawnEnv() })
    } catch {
      return done(false)
    }
    child.once('error', () => done(false))
    child.once('exit', (code) => done(code === 0))
    child.unref()
    setTimeout(() => done(true), 4000).unref()
  })

/**
 * Windows: the command that starts `file` with its first window minimised and not active (cmd's `start /min` gives it
 * SW_SHOWMINNOACTIVE, which Chrome, Edge and Brave use for their first window; Node's spawn can only give SW_HIDE, which
 * they ignore). A browser the app starts for the AI then does not take the foreground from the app (or from the app the
 * person went to): Windows lets the program the foreground app starts take the foreground, and the app cannot take it
 * back (docs/decisions/20261208-windows-chrome-cold-start-focus.md). cmd reads its command line itself, so only an
 * argument it cannot misread goes through it, each one quoted: no `"`, `%`, `!`, `^` or control character (inside
 * quotes `&`, `|`, `<`, `>` and `(` are plain text; `/d` skips AutoRun). Else null: the caller starts it directly.
 */
export function windowsMinimizedStart(file: string, args: string[], env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env): { file: string; args: string[] } | null {
  const plain = (a: string) => a.length > 0 && !/["%!^\x00-\x1f\x7f]/.test(a)
  if (!path.win32.isAbsolute(file) || ![file, ...args].every(plain)) return null
  const root = env.SystemRoot && path.win32.isAbsolute(env.SystemRoot) ? env.SystemRoot : 'C:\\Windows'
  const q = (a: string) => `"${a}"`
  // /s: cmd takes everything between the first and the last quote of the line as the command, as it is
  return { file: path.win32.join(root, 'System32', 'cmd.exe'), args: ['/d', '/s', '/c', `"start "" /min ${[file, ...args].map(q).join(' ')}"`] }
}

/** Chrome on macOS and Linux holds `SingletonLock` (a symlink) in its user data folder while it runs; on Windows it
 * keeps `lockfile` open for writing with no write sharing (an open for writing fails: running; missing, or opens: not
 * running). Opening it for a moment could in theory meet Chrome's own creation of it at the very start; asked every
 * 200 ms while waiting, that does not happen in practice. */
export function browserRunning(dataDir: string, platform: string = process.platform): boolean {
  if (platform === 'win32') {
    try { fs.closeSync(fs.openSync(path.join(dataDir, 'lockfile'), 'r+')); return false } catch (e) { return (e as NodeJS.ErrnoException).code !== 'ENOENT' }
  }
  try { fs.lstatSync(path.join(dataDir, 'SingletonLock')); return true } catch { return false }
}

/** A browser started from an AppImage would inherit its mount's environment (its libraries first): not passed on
 * (LD_LIBRARY_PATH goes whole: the AppImage's runtime set it, and a person's own value is rare on a desktop) */
export function browserSpawnEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  if (!env.APPIMAGE) return env
  const { APPIMAGE: _a, APPDIR: _d, ARGV0: _v, OWD: _o, LD_LIBRARY_PATH: _l, ...rest } = env
  return rest
}

/**
 * Open a profile on a URL. A browser that is not running starts on the profile first, and the URL follows once it is up:
 * on a cold start Chrome opens command-line tabs before it has loaded the profile's extensions and shows
 * ERR_BLOCKED_BY_CLIENT for an extension page (seen with Chromium 1255 on this Mac). A running browser takes the URL at
 * once (its second process hands it over and exits; one that is still starting queues it until it is up). `coldUrl:
 * false`: a browser that had to start gets no URL after its own first window. No URL: a running browser opens a window
 * of the profile. `isRunning`: the check for the browser's lock (tests). `background` (the AI's open): the browser does
 * not come in front of the app; on Windows a browser that has to start opens its first window minimised and not active,
 * and the URL gets a window of its own (`--new-window`: the wake page then closes it, or minimises it when it is the
 * profile's only one, and Windows activates the window under it again) instead of restoring that first window
 * (docs/decisions/20261208-windows-chrome-cold-start-focus.md).
 */
export async function openProfile(o: { binary: string; dataDir: string; passDataDir: boolean; dir: string; url?: string; coldUrl?: boolean; exec?: Exec; running?: boolean; settleMs?: number; platform?: Platform; isRunning?: () => boolean; background?: boolean }): Promise<boolean> {
  const exec = o.exec ?? execBrowser
  if (!isProfileDir(o.dir)) return false
  // the folder only when it is not the browser's default (tests): an explicit default changes nothing but is not needed
  const base = [...(o.passDataDir ? [`--user-data-dir=${o.dataDir}`] : []), `--profile-directory=${o.dir}`]
  // a browser that is not running starts on the profile first (Windows: its lockfile; elsewhere SingletonLock)
  const platform = o.platform ?? process.platform
  const isRunning = o.isRunning ?? (() => browserRunning(o.dataDir, platform))
  const running = o.running ?? isRunning()
  const quiet = !!o.background && platform === 'win32'
  if (!running) {
    if (!(await exec(o.binary, [...base, '--no-first-run', '--no-default-browser-check'], ...(quiet ? [{ minimized: true }] : [])))) return false
    const end = Date.now() + 10_000
    while (!isRunning() && Date.now() < end) await new Promise((r) => setTimeout(r, 200))
    await new Promise((r) => setTimeout(r, o.settleMs ?? 2500))
    if (!o.url || o.coldUrl === false) return true
  }
  return exec(o.binary, [...base, ...(o.url ? [...(quiet ? ['--new-window'] : []), o.url] : [])])
}
