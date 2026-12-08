// The app sets up <app> in Chrome for the person's own AI apps by itself (docs/decisions/
// 20261208-app-sets-up-chrome-local.md): it carries the local helper of chrome-extension/local (the program the separate
// installer installs, already built and signed by a chrome-v release: native/chrome-local/helper.json) and runs that
// program's own `install` and `uninstall`. Nothing of the install is written here: the helper registers itself with every
// Chrome-family browser, adds its MCP server to Claude Code, Codex and the Claude app (each only when found, through the
// app's own command) and adds its skill, exactly as the separate installer does.
//
// One copy: the program lives where the separate installer puts it (~/.trina-chrome/bin/trina-chrome,
// %LOCALAPPDATA%\trina-chrome\bin\trina-chrome.exe). The newer of the app's copy and the installed one runs; the app's
// copy, when newer, copies itself there (the helper's install does). Runs when the switch is on and: never run yet, the
// app or a program changed version, the program is gone, or a day passed (an AI app installed since). Off: the newer
// program's `uninstall` (only what install added). A mark file in the helper's folder says the app made the setup (no
// program was there before): the Windows uninstaller then removes it too (build-resources/installer.nsh).
//
// No Electron import (tests/unit/e-desktop-chrome-local.test.ts drives it with a fake program and a made-up HOME).
// Environment (development runs only): MYCEL_CHROME_LOCAL_HELPER, the app's copy of the program.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_LOCAL_DIR } from '@mycel/shared/chrome-local'
import { defaultSearchPath, envFor } from '../common/local-apps'
import { engineSearchDirs } from '../common/local-engine'

export type ChromeLocalApp = 'claude' | 'codex' | 'claude-desktop'
export interface ChromeLocalAppResult { app: ChromeLocalApp; state: 'added' | 'absent' | 'failed' }
/** what Settings › AI browser shows: the switch, whether a setup runs now, and what the last setup found (null: none
 * yet, or the helper's folder is gone) */
export interface ChromeLocalState { on: boolean; busy: boolean; apps: ChromeLocalAppResult[] | null }

export interface ChromeLocalDeps {
  userData: string
  /** the app's own program (the packaged app's copy of the helper is next to it) */
  execPath: string
  /** the app's folder (a development run's copy: <it or its parent>/native-build/chrome-local) */
  appPath?: string
  dev: boolean
  appVersion: string
  platform?: string
  arch?: string
  home?: string
  env?: NodeJS.ProcessEnv
  log?: (msg: string, detail?: unknown) => void
  /** run a program with arguments, no shell (tests); default: execFile with a time limit */
  run?: (file: string, args: string[], o: { env: NodeJS.ProcessEnv; cwd: string; timeoutMs: number }) => Promise<{ code: number | null; out: string }>
  now?: () => number
}

/** a setup again after this long, for an AI app installed since */
export const CHROME_LOCAL_REFRESH_MS = 24 * 60 * 60_000
/** the install runs each AI app's own command (up to a minute each) */
const INSTALL_MS = 5 * 60_000
const VERSION_MS = 15_000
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

interface Record_ { on?: boolean; appVersion?: string; helperVersion?: string; at?: number }

const defaultRun: NonNullable<ChromeLocalDeps['run']> = (file, args, o) => new Promise((resolve) => {
  execFile(file, args, { env: o.env, cwd: o.cwd, timeout: o.timeoutMs, windowsHide: true, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, stdout, stderr) => {
    const code = err ? (typeof (err as { code?: unknown }).code === 'number' ? (err as { code: number }).code : null) : 0
    resolve({ code, out: `${stdout ?? ''}${stderr ?? ''}` })
  })
})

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

  /** the helper's own folder (paths.ts baseFor) */
  base(): string {
    if (this.platform !== 'win32') return path.posix.join(this.home, CHROME_LOCAL_DIR)
    const local = this.env.LOCALAPPDATA && path.win32.isAbsolute(this.env.LOCALAPPDATA) ? this.env.LOCALAPPDATA : path.win32.join(this.home, 'AppData', 'Local')
    return path.win32.join(local, 'trina-chrome')
  }

  /** the installed program (by the separate installer or by an earlier run of this) */
  installed(): string { return this.p().join(this.base(), 'bin', this.platform === 'win32' ? 'trina-chrome.exe' : 'trina-chrome') }

  /** the app's own copy: next to the app's program (a Mac: one per processor), a development run's native-build */
  bundled(): string | null {
    const arch = (this.d.arch ?? process.arch) === 'arm64' ? 'arm64' : 'x64'
    const name = this.platform === 'darwin' ? `trina-chrome-${arch}` : this.platform === 'win32' ? 'trina-chrome.exe' : 'trina-chrome'
    const sub = this.platform === 'darwin' ? `darwin-${arch}` : this.platform === 'win32' ? 'windows-x64' : `linux-${arch}`
    const own = this.d.dev ? this.env.MYCEL_CHROME_LOCAL_HELPER : undefined
    const built = this.d.dev && this.d.appPath ? [this.d.appPath, path.dirname(this.d.appPath)].map((x) => path.join(x, 'native-build', 'chrome-local', sub, this.platform === 'win32' ? 'trina-chrome.exe' : 'trina-chrome')) : []
    for (const f of own ? [own] : [path.join(path.dirname(this.d.execPath), name), ...built]) if (fs.existsSync(f)) return f
    return null
  }

  /** the app carries the helper (Settings shows the row only then) */
  available(): boolean { return this.bundled() !== null }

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
    return { on, busy: this.busy || (on && this.first && this.available()), apps: on ? this.apps() : null }
  }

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

  /** the program that runs: the newer of the installed one and the app's (the app's when the versions are equal and
   * the installed one is missing; the installed one on a tie, so nothing is copied) */
  private async pick(): Promise<{ file: string; version: string | null; installed: boolean } | null> {
    const own = this.bundled()
    const inst = this.installed()
    const [ov, iv] = await Promise.all([own ? this.version(own) : null, this.version(inst)])
    if (iv && (!ov || (compareVersions(iv, ov) ?? -1) >= 0)) return { file: inst, version: iv, installed: true }
    if (own) return { file: own, version: ov, installed: false }
    return null
  }

  /** set up when due (start, after an update, a day later); `force`: now (the switch turned on) */
  ensure(force = false): Promise<void> {
    if (this.running) return this.running
    this.running = this.ensureNow(force).finally(() => { this.running = null; this.busy = false; this.first = false })
    return this.running
  }

  private async ensureNow(force: boolean): Promise<void> {
    const rec = this.record()
    if (rec.on === false) return
    if (!this.bundled()) return
    const had = fs.existsSync(this.installed())
    const pick = await this.pick()
    if (!pick) return
    const now = (this.d.now ?? Date.now)()
    // (!pick.installed: the app's copy is newer than the installed one, which an older installer may have put back)
    const due = force || !had || !pick.installed || !rec.at || rec.appVersion !== this.d.appVersion || rec.helperVersion !== (pick.version ?? undefined) || now - rec.at > CHROME_LOCAL_REFRESH_MS || this.apps() === null
    if (!due) return
    this.busy = true
    const args = ['install', '--profiles=check', ...(this.skillRefused() ? ['--no-skill'] : [])]
    const r = await this.run(pick.file, args, INSTALL_MS)
    // exit 1 also when no browser profile has the extension yet: the AI apps were set up all the same
    this.d.log?.('chrome-local: set up', { program: pick.file, version: pick.version, code: r.code, out: r.out.slice(-4000) })
    // (turned off while this ran: set() waits for it, then removes what it added)
    if (this.record().on === false) return
    if (!had && fs.existsSync(this.installed())) {
      try { fs.writeFileSync(this.p().join(this.base(), APP_MARK), 'set up by the desktop app; its uninstaller removes this setup\n', { mode: 0o600 }) } catch { /* the uninstaller leaves it */ }
    }
    const after = fs.existsSync(this.installed()) ? await this.version(this.installed()) : pick.version
    this.save({ ...this.record(), appVersion: this.d.appVersion, helperVersion: after ?? pick.version ?? undefined, at: now })
  }

  private async removeNow(): Promise<void> {
    const pick = await this.pick()
    if (!pick) return
    const r = await this.run(pick.file, ['uninstall'], INSTALL_MS)
    this.d.log?.('chrome-local: removed', { program: pick.file, code: r.code, out: r.out.slice(-4000) })
  }

  /** the switch: on sets up now, off removes exactly what the setup added */
  async set(on: boolean): Promise<ChromeLocalState> {
    const { at: _a, helperVersion: _h, ...rest } = this.record()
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
