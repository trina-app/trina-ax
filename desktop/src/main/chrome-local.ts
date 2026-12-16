// The app sets up <app> in Chrome for the person's own AI apps by itself (docs/decisions/
// 20261208-app-sets-up-chrome-local.md). It carries no program, only the pin of a published chrome-v release
// (common/chrome-local-pin.ts: per system and processor the file's name, size and sha256). When the installed program is
// missing or older than the pin, it downloads the one file this computer needs from that release into a temporary
// folder, checks its size and sha256 against the pin, and only then runs it: the program's own `install`, which copies
// itself to its folder, registers itself with every Chrome-family browser, adds its MCP server to Claude Code, Codex and
// the Claude app (each only when found, through the app's own command) and adds its skill, exactly as the separate
// installer does. A download that fails or does not match runs nothing; the next start or the hourly check tries again,
// and Settings says why (offline: it sets itself up once online; a file that did not match: it could not) with "Try
// again" (set(true)).
//
// One copy: the program lives where the separate installer puts it (~/.trina-chrome/bin/trina-chrome,
// %LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe). The installed one runs when it is as new as the pin or newer (no
// download). Runs when the switch is on and: never run yet, the app or the program changed version, the program is
// gone, the last setup found nothing, the last download failed, or a day passed (an AI app installed since). Off: the
// installed program's `uninstall` (only what install added); before it, the app copies the program into its own data
// folder (chrome-local-kept), so on again runs that copy instead of downloading the same file (the copy goes once used). A mark file in the helper's folder says the app made the
// setup (no program was there before): the Windows uninstaller then removes it too (build-resources/installer.nsh).
//
// No Electron import (tests/unit/e-desktop-chrome-local.test.ts drives it with a fake download and fake programs, and a
// made-up HOME). Environment (development runs only): MYCEL_CHROME_LOCAL_HELPER, a local file used instead of the
// download (it is still checked against the pin).
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_LOCAL_DIR } from '@mycel/shared/chrome-local'
import { helperPlatform, readPin, type HelperPin } from '../common/chrome-local-pin'
import { defaultSearchPath, envFor } from '../common/local-apps'
import { engineSearchDirs } from '../common/local-engine'
import { ownDataFolder } from '../common/link-handler'

export type ChromeLocalApp = 'claude' | 'codex' | 'claude-desktop'
export interface ChromeLocalAppResult { app: ChromeLocalApp; state: 'added' | 'absent' | 'failed' }
/** what Settings › AI browser shows: the switch, whether a setup runs now, what the last setup found (null: none yet,
 * or the helper's folder is gone), and why the last download failed (offline: no network, it sets itself up once
 * online; checkFailed: a file that did not match the pin, which being online does not fix) */
export interface ChromeLocalState { on: boolean; busy: boolean; apps: ChromeLocalAppResult[] | null; offline?: boolean; checkFailed?: boolean }

export interface ChromeLocalDeps {
  userData: string
  dev: boolean
  appVersion: string
  platform?: string
  arch?: string
  home?: string
  env?: NodeJS.ProcessEnv
  log?: (msg: string, detail?: unknown) => void
  /** run a program with arguments, no shell (tests); default: execFile with a time limit */
  run?: (file: string, args: string[], o: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number }) => Promise<{ code: number | null; out: string }>
  /** the download (tests); default: fetch, following GitHub's redirect */
  fetch?: (url: string, init: { signal: AbortSignal; redirect: 'follow' }) => Promise<Response>
  /** the pin (tests); default: native/chrome-local/helper.json */
  pin?: HelperPin
  /** where the download goes (tests); default: the system's temporary folder */
  tempDir?: () => string
  now?: () => number
}

/** Whether this app sets the helper up at all: the installed app does (not a store build). The setup works on the person's
 * real home folder, so a copy with its own data folder (MYCEL_DESKTOP_USER_DATA: a test, a scratch copy of a release)
 * never does, and a development run only when it names the helper itself (2026-12-16: a scratch copy of a signed build
 * ran the install on the tester's own Claude Code, Codex and Claude app). */
export function setsUpChromeLocal(s: { platform: string; packaged: boolean; store: boolean; env: Record<string, string | undefined> }): boolean {
  if (!['darwin', 'win32', 'linux'].includes(s.platform) || s.store || ownDataFolder(s)) return false
  return s.packaged || !!s.env.MYCEL_CHROME_LOCAL_HELPER
}

/** a setup again after this long, for an AI app installed since */
export const CHROME_LOCAL_REFRESH_MS = 24 * 60 * 60_000
/** the install runs each AI app's own command (up to a minute each) */
const INSTALL_MS = 5 * 60_000
const VERSION_MS = 15_000
/** the whole download (about 90 to 120 MB) */
const DOWNLOAD_MS = 15 * 60_000
/** the file in the helper's folder that says the app made this setup */
export const APP_MARK = 'by-desktop-app'
const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/

/** SemVer order of two versions (a pre-release is lower than its release); null: one is no version */
export function compareVersions(a: string, b: string): number | null {
  const x = VERSION_RE.exec(a.trim())
  const y = VERSION_RE.exec(b.trim())
  if (!x || !y) return null
  for (let i = 1; i <= 3; i++) {
    const d = Number(x[i]) - Number(y[i])
    if (d) return Math.sign(d)
  }
  if (!x[4] || !y[4]) return x[4] ? -1 : y[4] ? 1 : 0
  const pa = x[4].split('.')
  const pb = y[4].split('.')
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    if (pa[i] === undefined) return -1
    if (pb[i] === undefined) return 1
    const na = /^\d+$/.test(pa[i]!) ? Number(pa[i]) : null
    const nb = /^\d+$/.test(pb[i]!) ? Number(pb[i]) : null
    if (na !== null && nb !== null) { if (na !== nb) return Math.sign(na - nb); continue }
    if (na !== null) return -1
    if (nb !== null) return 1
    if (pa[i] !== pb[i]) return pa[i]! < pb[i]! ? -1 : 1
  }
  return 0
}

interface Record_ { on?: boolean; appVersion?: string; helperVersion?: string; at?: number; failedAt?: number; failedKind?: 'network' | 'check' }

const defaultRun: NonNullable<ChromeLocalDeps['run']> = (file, args, o) => new Promise((resolve) => {
  execFile(file, args, { env: o.env, cwd: o.cwd, timeout: o.timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null) : 0
    resolve({ code, out: `${stdout ?? ''}${stderr ?? ''}` })
  })
})


/** why a download was not used (the log says which; nothing runs either way): `network`, no answer or a server error
 * (online later fixes it); `check`, a file that is not the pinned one (wrong size or sha256, or not there: a 4xx) */
export class DownloadError extends Error {
  constructor(message: string, readonly kind: 'network' | 'check' = 'check') { super(message) }
}

export class ChromeLocalSetup {
  private readonly platform: string
  private readonly home: string
  private readonly env: NodeJS.ProcessEnv
  private running: Promise<void> | null = null
  private busy = false
  /** the start's setup has not run yet (Settings says "Setting up…" until it has) */
  private first = true

  constructor(private d: ChromeLocalDeps) {
    this.platform = d.platform ?? process.platform
    this.home = d.home ?? os.homedir()
    this.env = d.env ?? process.env
  }

  private p() { return this.platform === 'win32' ? path.win32 : path.posix }
  private pin(): HelperPin { return this.d.pin ?? readPin() }

  /** the helper's own folder (paths.ts baseFor) */
  base(): string {
    if (this.platform !== 'win32') return path.posix.join(this.home, CHROME_LOCAL_DIR)
    const local = this.env.LOCALAPPDATA && path.win32.isAbsolute(this.env.LOCALAPPDATA) ? this.env.LOCALAPPDATA : path.win32.join(this.home, 'AppData', 'Local')
    return path.win32.join(local, 'trina-chrome')
  }

  /** the installed program (by the separate installer or by an earlier run of this) */
  installed(): string { return this.p().join(this.base(), 'bin', this.platform === 'win32' ? 'trina-chrome.exe' : 'trina-chrome') }

  /** the pinned file for this computer (null: a system the helper does not exist for) */
  wanted(): { url: string; asset: string; sha256: string; size: number; version: string } | null {
    const pl = helperPlatform(this.platform, this.d.arch ?? process.arch)
    if (!pl) return null
    const pin = this.pin()
    const f = pin.files[pl]
    return { url: `${pin.release}${f.asset}`, asset: f.asset, sha256: f.sha256, size: f.size, version: pin.version }
  }

  /** the app can set it up on this system (Settings shows the row only then) */
  available(): boolean { return this.wanted() !== null }

  private recordFile() { return path.join(this.d.userData, 'chrome-local.json') }
  private record(): Record_ {
    try { const r = JSON.parse(fs.readFileSync(this.recordFile(), 'utf8')) as unknown; return r && typeof r === 'object' ? r as Record_ : {} } catch { return {} }
  }
  private save(r: Record_) {
    try {
      fs.mkdirSync(this.d.userData, { recursive: true })
      const tmp = `${this.recordFile()}.${process.pid}.tmp`
      fs.writeFileSync(tmp, `${JSON.stringify(r)}\n`, { mode: 0o600 })
      fs.renameSync(tmp, this.recordFile())
    } catch (e) { this.d.log?.('chrome-local: could not keep the setting', String((e as Error)?.message ?? e)) }
  }

  /** on unless the person turned it off */
  on(): boolean { return this.record().on !== false }

  /** what the last setup found, from the helper's own state.json (only the three apps and their state) */
  apps(): ChromeLocalAppResult[] | null {
    try {
      const s = JSON.parse(fs.readFileSync(this.p().join(this.base(), 'state.json'), 'utf8')) as { apps?: unknown; results?: unknown }
      if (s.apps !== true || !Array.isArray(s.results)) return null
      return s.results.filter((x): x is ChromeLocalAppResult => !!x && typeof x === 'object' && ['claude', 'codex', 'claude-desktop'].includes((x as ChromeLocalAppResult).app) && ['added', 'absent', 'failed'].includes((x as ChromeLocalAppResult).state))
        .slice(0, 3).map((x) => ({ app: x.app, state: x.state }))
    } catch { return null }
  }

  state(): ChromeLocalState {
    const on = this.on()
    const apps = on ? this.apps() : null
    const rec = this.record()
    const failed = on && !apps && !!rec.failedAt
    return { on, busy: this.busy || (on && this.first && this.available()), apps, ...(failed ? (rec.failedKind === 'check' ? { checkFailed: true } : { offline: true }) : {}) }
  }

  /** the copy of the program the app keeps in its own data folder when the switch goes off (the helper's uninstall
   * removes its whole folder): on again runs it instead of downloading the same file again */
  kept(): string { return path.join(this.d.userData, 'chrome-local-kept', this.platform === 'win32' ? 'trina-chrome.exe' : 'trina-chrome') }
  private dropKept() { fs.rmSync(path.dirname(this.kept()), { recursive: true, force: true }) }

  /** the person asked for no skill (`install --no-skill`): the app keeps that choice */
  private skillRefused(): boolean {
    try { return (JSON.parse(fs.readFileSync(this.p().join(this.base(), 'state.json'), 'utf8')) as { skill?: unknown }).skill === false } catch { return false }
  }

  /** the CLIs' environment: the folders the side panel's engines look in (Claude Code from its installer, npm's, …) and
   * the system's; never Electron's own variables */
  private childEnv(): NodeJS.ProcessEnv {
    const dirs = engineSearchDirs(this.home, defaultSearchPath(this.env, this.home, this.platform), this.platform, this.env)
    const all = this.platform === 'win32' ? dirs : [...new Set([...dirs, '/usr/bin', '/bin', '/usr/sbin', '/sbin'])]
    return envFor({ TRINA_CHROME_NO_DIALOG: '1' }, all, this.env, this.platform)
  }

  private async run(file: string, args: string[], timeoutMs: number) {
    const env = this.childEnv()
    const cwd = fs.existsSync(this.home) ? this.home : os.tmpdir()
    return (this.d.run ?? defaultRun)(file, args, { env, cwd, timeoutMs })
  }

  /** a program's version (`<it> version`), or null when it does not answer one */
  async version(file: string): Promise<string | null> {
    if (!fs.existsSync(file)) return null
    try {
      const r = await this.run(file, ['version'], VERSION_MS)
      const v = r.out.trim().split(/\r?\n/).pop()?.trim() ?? ''
      return r.code === 0 && VERSION_RE.test(v) ? v : null
    } catch { return null }
  }

  /**
   * The pinned file for this computer in a new temporary folder of its own, its size and sha256 checked against the pin
   * while it is written; the caller removes the folder. Throws DownloadError (and leaves nothing) on a network failure,
   * a wrong size or a wrong sha256. A development run may name a local file instead (MYCEL_CHROME_LOCAL_HELPER), checked
   * the same way.
   */
  async download(): Promise<{ file: string; dir: string; version: string }> {
    const w = this.wanted()
    if (!w) throw new DownloadError('no helper for this system')
    const dir = fs.mkdtempSync(path.join(this.d.tempDir?.() ?? os.tmpdir(), 'trina-chrome-'))
    const file = path.join(dir, this.platform === 'win32' ? 'trina-chrome.exe' : 'trina-chrome')
    try {
      const hash = createHash('sha256')
      let size = 0
      const out = fs.openSync(file, 'wx', 0o700)
      try {
        const write = (chunk: Uint8Array) => {
          size += chunk.byteLength
          if (size > w.size) throw new DownloadError(`${w.asset}: more than the pinned ${w.size} bytes`)
          hash.update(chunk)
          fs.writeSync(out, chunk)
        }
        const local = this.d.dev ? this.env.MYCEL_CHROME_LOCAL_HELPER : undefined
        if (local) write(fs.readFileSync(local))
        else {
          const ctl = new AbortController()
          const timer = setTimeout(() => ctl.abort(), DOWNLOAD_MS)
          try {
            const res = await (this.d.fetch ?? fetch)(w.url, { signal: ctl.signal, redirect: 'follow' })
            if (!res.ok || !res.body) throw new DownloadError(`${w.asset}: HTTP ${res.status}`, res.status >= 500 || res.status === 429 || res.status === 408 ? 'network' : 'check')
            const reader = res.body.getReader()
            for (;;) {
              const { done, value } = await reader.read()
              if (done) break
              if (value) write(value)
            }
          } catch (e) {
            throw e instanceof DownloadError ? e : new DownloadError(`${w.asset}: ${String((e as Error)?.message ?? e)}`, 'network')
          } finally { clearTimeout(timer) }
        }
      } finally { fs.closeSync(out) }
      if (size !== w.size) throw new DownloadError(`${w.asset}: ${size} bytes, the pin says ${w.size}`)
      const got = hash.digest('hex')
      if (got !== w.sha256) throw new DownloadError(`${w.asset}: sha256 ${got}, the pin says ${w.sha256}`)
      if (this.platform !== 'win32') fs.chmodSync(file, 0o755)
      return { file, dir, version: w.version }
    } catch (e) {
      fs.rmSync(dir, { recursive: true, force: true })
      throw e
    }
  }

  /** set up when due (start, after an update, an hourly check); `force`: now (the switch turned on) */
  ensure(force = false): Promise<void> {
    if (this.running) return this.running
    this.running = this.ensureNow(force).finally(() => { this.running = null; this.busy = false; this.first = false })
    return this.running
  }

  private async ensureNow(force: boolean): Promise<void> {
    const rec = this.record()
    if (rec.on === false) return
    const w = this.wanted()
    if (!w) return
    const inst = this.installed()
    const had = fs.existsSync(inst)
    const iv = had ? await this.version(inst) : null
    // the installed program is as new as the pin or newer: it runs, nothing is downloaded
    const useInstalled = !!iv && (compareVersions(iv, w.version) ?? -1) >= 0
    const now = (this.d.now ?? Date.now)()
    const due = force || !had || !useInstalled || !!rec.failedAt || !rec.at || rec.appVersion !== this.d.appVersion || rec.helperVersion !== (useInstalled ? iv : w.version) || now - rec.at > CHROME_LOCAL_REFRESH_MS || this.apps() === null
    if (!due) return
    this.busy = true
    let program = inst
    let version = iv
    let temp: string | null = null
    // the copy kept when the switch went off: as new as the pin or newer, it runs as the installed one would (no download)
    if (!useInstalled && fs.existsSync(this.kept())) {
      const kv = await this.version(this.kept())
      if (kv && (compareVersions(kv, w.version) ?? -1) >= 0) { program = this.kept(); version = kv }
      else this.dropKept()
    }
    if (!useInstalled && program === inst) {
      try {
        const got = await this.download()
        program = got.file
        version = got.version
        temp = got.dir
      } catch (e) {
        // nothing runs: the next start or the hourly check tries again; Settings says it sets itself up once online
        this.d.log?.('chrome-local: download failed, nothing was run', String((e as Error)?.message ?? e))
        this.save({ ...this.record(), failedAt: now, failedKind: e instanceof DownloadError ? e.kind : 'network' })
        return
      }
    }
    try {
      const args = ['install', '--profiles=check', ...(this.skillRefused() ? ['--no-skill'] : [])]
      const r = await this.run(program, args, INSTALL_MS)
      // exit 1 also when no browser profile has the extension yet: the AI apps were set up all the same
      this.d.log?.('chrome-local: set up', { program, version, code: r.code, out: r.out.slice(-4000) })
    } finally {
      if (temp) fs.rmSync(temp, { recursive: true, force: true })
    }
    // (turned off while this ran: set() waits for it, then removes what it added)
    if (this.record().on === false) return
    // the kept copy is in place again: the app's own one goes
    if (program === this.kept() && fs.existsSync(inst)) this.dropKept()
    if (!had && fs.existsSync(inst)) {
      try { fs.writeFileSync(this.p().join(this.base(), APP_MARK), 'set up by the desktop app; its uninstaller removes this setup\n', { mode: 0o600 }) } catch { /* the uninstaller leaves it */ }
    }
    const after = fs.existsSync(inst) ? await this.version(inst) : version
    const { failedAt: _f, failedKind: _k, ...rest } = this.record()
    this.save({ ...rest, appVersion: this.d.appVersion, helperVersion: after ?? version ?? undefined, at: now })
  }

  /** the installed program's own uninstall (no program there: nothing was set up, nothing to remove) */
  private async removeNow(): Promise<void> {
    const inst = this.installed()
    if (!fs.existsSync(inst)) return
    // a copy for on again (no new download); the helper's folder still goes as a whole
    try {
      fs.mkdirSync(path.dirname(this.kept()), { recursive: true })
      fs.copyFileSync(inst, this.kept())
      if (this.platform !== 'win32') fs.chmodSync(this.kept(), 0o700)
    } catch (e) { this.d.log?.('chrome-local: could not keep a copy', String((e as Error)?.message ?? e)); this.dropKept() }
    const r = await this.run(inst, ['uninstall'], INSTALL_MS)
    this.d.log?.('chrome-local: removed', { program: inst, code: r.code, out: r.out.slice(-4000) })
  }

  /** the switch: on sets up now (also Settings' "Try again" after a failure), off removes exactly what the setup added */
  async set(on: boolean): Promise<ChromeLocalState> {
    const { at: _a, helperVersion: _h, failedAt: _f, failedKind: _k, ...rest } = this.record()
    this.save({ ...rest, on })
    if (this.running) await this.running.catch(() => {})
    if (on) await this.ensure(true)
    else {
      this.busy = true
      try { await this.removeNow() } finally { this.busy = false }
    }
    return this.state()
  }
}
