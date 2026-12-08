// The desktop app sets up <app> in Chrome for the person's own AI apps by itself (desktop/src/main/chrome-local.ts,
// docs/decisions/20261208-app-sets-up-chrome-local.md): it runs the newer of its own copy of the local helper and the
// installed one, with the helper's own `install --profiles=check` (when due: first run, an update, the program gone, a
// day later) and `uninstall` (the switch off); one copy; the mark that the app made the setup; what Settings shows. The
// programs here are a fake `run` (no program starts) and every folder is a temp one: never a real HOME. The pinned
// helper files and the packaging rules are checked too (desktop/native/chrome-local/helper.json, the electron-builder
// configs, the NSIS uninstaller, win-sign's skip).
import { afterEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { APP_MARK, CHROME_LOCAL_REFRESH_MS, ChromeLocalSetup, compareVersions, type ChromeLocalDeps } from '../../desktop/src/main/chrome-local'
import { HELPER_PLATFORMS, readPin, SYSTEM_PLATFORMS } from '../../desktop/scripts/chrome-local-fetch'
import { signedAlready } from '../../desktop/scripts/win-sign'
import base, { CHROME_LOCAL_HELPER } from '../../desktop/electron-builder.config'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chlocal-')); dirs.push(d); return d }

/** A computer: a made-up HOME, the app's folder with its copy of the helper, and a fake run that acts like the helper
 * (install copies the program into ~/.trina-chrome/bin and writes state.json; uninstall removes the folder) */
function computer(o: { appHelper?: string | null; installed?: string; found?: ('claude' | 'codex' | 'claude-desktop')[]; deps?: Partial<ChromeLocalDeps> } = {}) {
  const root = tmp()
  const home = path.join(root, 'home')
  const appDir = path.join(root, 'Trina AX.app', 'Contents', 'MacOS')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(appDir, { recursive: true })
  const own = path.join(appDir, 'trina-chrome-arm64')
  const versions = new Map<string, string>()
  if (o.appHelper !== null) { fs.writeFileSync(own, 'app copy'); versions.set(own, o.appHelper ?? '0.13.4') }
  const baseDir = path.join(home, '.trina-chrome')
  const program = path.join(baseDir, 'bin', 'trina-chrome')
  if (o.installed) { fs.mkdirSync(path.dirname(program), { recursive: true }); fs.writeFileSync(program, 'installed'); versions.set(program, o.installed) }
  const calls: { file: string; args: string[]; env: NodeJS.ProcessEnv }[] = []
  const found = o.found ?? ['claude', 'codex']
  const run: NonNullable<ChromeLocalDeps['run']> = async (file, args, x) => {
    calls.push({ file, args, env: x.env })
    if (args[0] === 'version') return versions.has(file) ? { code: 0, out: `${versions.get(file)}\n` } : { code: 1, out: '' }
    if (args[0] === 'install') {
      fs.mkdirSync(path.dirname(program), { recursive: true })
      if (file !== program) { fs.copyFileSync(file, program); versions.set(program, versions.get(file)!) }
      const results = (['claude', 'codex', 'claude-desktop'] as const).map((app) => ({ app, state: found.includes(app) ? 'added' : 'absent', file: '/x' }))
      fs.writeFileSync(path.join(baseDir, 'state.json'), JSON.stringify({ apps: true, at: 'now', results, ...(args.includes('--no-skill') ? { skill: false } : {}) }))
      return { code: 0, out: 'Done.' }
    }
    if (args[0] === 'uninstall') { fs.rmSync(baseDir, { recursive: true, force: true }); versions.delete(program); return { code: 0, out: 'Done.' } }
    return { code: 2, out: '' }
  }
  let now = 1_000_000
  const deps: ChromeLocalDeps = { userData: path.join(root, 'userData'), execPath: path.join(appDir, 'Trina AX'), dev: false, appVersion: '0.47.0', platform: 'darwin', arch: 'arm64', home, env: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', MYCEL_DESKTOP_USER_DATA: '/x', HOME: home }, run, now: () => now, ...o.deps }
  const setup = new ChromeLocalSetup(deps)
  return { root, home, own, program, baseDir, calls, setup, versions, deps, tick: (ms: number) => { now += ms }, runs: () => calls.filter((c) => c.args[0] !== 'version') }
}

describe('versions', () => {
  test('SemVer order, pre-releases below their release, null for no version', () => {
    expect(compareVersions('0.13.4', '0.13.4')).toBe(0)
    expect(compareVersions('0.13.10', '0.13.9')).toBe(1)
    expect(compareVersions('0.9.0', '0.13.0')).toBe(-1)
    expect(compareVersions('1.0.0-beta.2', '1.0.0')).toBe(-1)
    expect(compareVersions('1.0.0-beta.11', '1.0.0-beta.2')).toBe(1)
    expect(compareVersions('1.0.0-rc.1', '1.0.0-beta.11')).toBe(1)
    expect(compareVersions('0.0.0-dev', 'garbage')).toBeNull()
  })
})

describe('where the programs are', () => {
  test("the app's copy next to its program: one per processor on a Mac, trina-chrome.exe on Windows, trina-chrome on Linux", () => {
    const c = computer()
    expect(c.setup.bundled()).toBe(c.own)
    expect(new ChromeLocalSetup({ ...c.deps, arch: 'x64' }).bundled()).toBeNull()
    const win = tmp()
    fs.writeFileSync(path.join(win, 'trina-chrome.exe'), 'x')
    expect(new ChromeLocalSetup({ ...c.deps, platform: 'win32', execPath: path.join(win, 'Trina AX.exe') }).bundled()).toBe(path.join(win, 'trina-chrome.exe'))
    const lin = tmp()
    fs.writeFileSync(path.join(lin, 'trina-chrome'), 'x')
    expect(new ChromeLocalSetup({ ...c.deps, platform: 'linux', execPath: path.join(lin, 'trina-ax') }).bundled()).toBe(path.join(lin, 'trina-chrome'))
  })
  test('the installed program is where the separate installer puts it (one copy)', () => {
    const c = computer()
    expect(c.setup.installed()).toBe(c.program)
    const w = new ChromeLocalSetup({ ...c.deps, platform: 'win32', home: 'C:\\Users\\mina', env: { LOCALAPPDATA: 'C:\\Users\\mina\\AppData\\Local' } })
    expect(w.installed()).toBe('C:\\Users\\mina\\AppData\\Local\\trina-chrome\\bin\\trina-chrome.exe')
  })
  test('MYCEL_CHROME_LOCAL_HELPER only in a development run', () => {
    const c = computer({ appHelper: null })
    const f = path.join(c.root, 'helper')
    fs.writeFileSync(f, 'x')
    expect(new ChromeLocalSetup({ ...c.deps, env: { MYCEL_CHROME_LOCAL_HELPER: f } }).bundled()).toBeNull()
    expect(new ChromeLocalSetup({ ...c.deps, dev: true, env: { MYCEL_CHROME_LOCAL_HELPER: f } }).bundled()).toBe(f)
  })
  test('no copy in the app (a store build, an older dev run): not available, nothing runs', async () => {
    const c = computer({ appHelper: null })
    expect(c.setup.available()).toBe(false)
    await c.setup.ensure()
    expect(c.calls).toEqual([])
    expect(c.setup.state().busy).toBe(false)
  })
})

describe('setting up', () => {
  test("first run: the app's copy runs the helper's own install (no profile window), copies itself, marks the setup as the app's", async () => {
    const c = computer()
    expect(c.setup.state()).toEqual({ on: true, busy: true, apps: null })
    await c.setup.ensure()
    expect(c.runs().map((r) => [r.file, r.args])).toEqual([[c.own, ['install', '--profiles=check']]])
    expect(fs.readFileSync(c.program, 'utf8')).toBe('app copy')
    expect(fs.existsSync(path.join(c.baseDir, APP_MARK))).toBe(true)
    expect(c.setup.state()).toEqual({ on: true, busy: false, apps: [{ app: 'claude', state: 'added' }, { app: 'codex', state: 'added' }, { app: 'claude-desktop', state: 'absent' }] })
  })
  test("the AI apps' environment: the CLIs' folders, no Electron or app variables, no dialog", async () => {
    const c = computer()
    await c.setup.ensure()
    const env = c.runs()[0]!.env
    expect(env.ELECTRON_RUN_AS_NODE).toBeUndefined()
    expect(env.MYCEL_DESKTOP_USER_DATA).toBeUndefined()
    expect(env.TRINA_CHROME_NO_DIALOG).toBe('1')
    expect(String(env.PATH).split(':')).toEqual(expect.arrayContaining(['/usr/bin', path.join(c.home, '.local', 'bin')]))
  })
  test('runs again only when due: an app update, a helper update, the program gone, a day later', async () => {
    const c = computer()
    await c.setup.ensure()
    await c.setup.ensure()
    expect(c.runs().length).toBe(1)
    // the app updated (same helper)
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0' }).ensure()
    expect(c.runs().length).toBe(2)
    // a day later (an AI app installed since)
    c.tick(CHROME_LOCAL_REFRESH_MS + 1)
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0' }).ensure()
    expect(c.runs().length).toBe(3)
    // the program removed by hand
    fs.rmSync(c.program)
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0' }).ensure()
    expect(c.runs().length).toBe(4)
  })
  test('a separate installer that set it up first: the newer program wins, nothing copied over a newer one, no app mark', async () => {
    const newer = computer({ installed: '0.14.0' })
    await newer.setup.ensure()
    expect(newer.runs().map((r) => r.file)).toEqual([newer.program])
    expect(fs.readFileSync(newer.program, 'utf8')).toBe('installed')
    expect(fs.existsSync(path.join(newer.baseDir, APP_MARK))).toBe(false)
    // the same version: the installed one (nothing to copy)
    const same = computer({ installed: '0.13.4' })
    await same.setup.ensure()
    expect(same.runs().map((r) => r.file)).toEqual([same.program])
    // an older one: the app's copy replaces it
    const older = computer({ installed: '0.12.8' })
    await older.setup.ensure()
    expect(older.runs().map((r) => r.file)).toEqual([older.own])
    expect(fs.readFileSync(older.program, 'utf8')).toBe('app copy')
    expect(fs.existsSync(path.join(older.baseDir, APP_MARK))).toBe(false)
  })
  test('an older separate installer run later (a downgrade): the next start brings the newer program back', async () => {
    const c = computer()
    await c.setup.ensure()
    c.versions.set(c.program, '0.12.8')
    fs.writeFileSync(c.program, 'old installer')
    await new ChromeLocalSetup(c.deps).ensure()
    expect(c.runs().at(-1)!.file).toBe(c.own)
    expect(fs.readFileSync(c.program, 'utf8')).toBe('app copy')
  })
  test("the person's earlier --no-skill stays their choice", async () => {
    const c = computer({ installed: '0.13.4' })
    fs.writeFileSync(path.join(c.baseDir, 'state.json'), JSON.stringify({ apps: true, skill: false, results: [] }))
    await c.setup.ensure()
    expect(c.runs()[0]!.args).toEqual(['install', '--profiles=check', '--no-skill'])
  })
  test('no AI app found: the state says so (Settings: "No AI apps found")', async () => {
    const c = computer({ found: [] })
    await c.setup.ensure()
    expect(c.setup.state().apps!.every((a) => a.state === 'absent')).toBe(true)
  })
})

describe('the switch', () => {
  test("off removes exactly what the setup added (the helper's own uninstall), stays off over a restart and an update", async () => {
    const c = computer()
    await c.setup.ensure()
    const s = await c.setup.set(false)
    expect(s).toEqual({ on: false, busy: false, apps: null })
    expect(c.runs().at(-1)!.args).toEqual(['uninstall'])
    // the installed program (newest, same version) runs its uninstall
    expect(c.runs().at(-1)!.file).toBe(c.program)
    expect(fs.existsSync(c.baseDir)).toBe(false)
    const n = c.runs().length
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.49.0' }).ensure()
    expect(c.runs().length).toBe(n)
    expect(new ChromeLocalSetup(c.deps).state()).toEqual({ on: false, busy: false, apps: null })
  })
  test('on again sets it up at once', async () => {
    const c = computer()
    await c.setup.set(false)
    const s = await c.setup.set(true)
    expect(c.runs().at(-1)!.args[0]).toBe('install')
    expect(s.on).toBe(true)
    expect(s.apps?.filter((a) => a.state === 'added').map((a) => a.app)).toEqual(['claude', 'codex'])
  })
  test('off while a setup runs: the setup finishes, then the uninstall', async () => {
    const c = computer()
    const first = c.setup.ensure()
    const off = c.setup.set(false)
    await Promise.all([first, off])
    expect(c.runs().map((r) => r.args[0])).toEqual(['install', 'uninstall'])
    expect(fs.existsSync(c.baseDir)).toBe(false)
  })
})

describe('what ships', () => {
  test('helper.json pins a chrome-v release: a version, a sha256 and a size for every platform the app is built for', () => {
    const pin = readPin()
    expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect([...SYSTEM_PLATFORMS.mac, ...SYSTEM_PLATFORMS.win, ...SYSTEM_PLATFORMS.linux].sort()).toEqual([...HELPER_PLATFORMS].sort())
    expect(() => readPin(JSON.stringify({ ...pin, release: 'https://example.com/' }))).toThrow(/chrome-v/)
    expect(() => readPin(JSON.stringify({ ...pin, files: { ...pin.files, 'linux-arm64': { ...pin.files['linux-arm64'], sha256: 'x' } } }))).toThrow(/linux-arm64/)
  })
  test('each package carries it next to the program; a Mac both processors, the same file in both builds', () => {
    const from = (list: { from: string; to: string }[]) => list.filter((f) => f.from.startsWith('native-build/chrome-local/')).map((f) => f.to)
    expect(from(base.mac.extraFiles)).toEqual(['MacOS/trina-chrome-arm64', 'MacOS/trina-chrome-x64'])
    expect(base.mac.x64ArchFiles).toContain('trina-chrome-arm64,trina-chrome-x64')
    expect(from(base.win.extraFiles)).toEqual(['trina-chrome.exe'])
    expect(from(base.linux.extraFiles)).toEqual(['trina-chrome'])
    const pkg = JSON.parse(fs.readFileSync(path.join(import.meta.dir, '../../desktop/package.json'), 'utf8')) as { scripts: Record<string, string> }
    for (const [name, script] of Object.entries(pkg.scripts).filter(([n]) => n.startsWith('dist:'))) {
      const sys = name.startsWith('dist:mac') ? 'mac' : name === 'dist:win' ? 'win' : 'linux'
      expect(`${name}: ${script}`).toContain(`bun scripts/chrome-local-fetch.ts ${sys} && electron-builder`)
    }
  })
  test('the Developer ID build signs the two Mac helpers itself, with only the two entitlements a bun program needs', () => {
    expect(CHROME_LOCAL_HELPER.test('trina-chrome-arm64')).toBe(true)
    expect(CHROME_LOCAL_HELPER.test('trina-chrome-x64')).toBe(true)
    expect(CHROME_LOCAL_HELPER.test('chrome-host')).toBe(false)
    const ents = fs.readFileSync(path.join(import.meta.dir, '../../desktop/build-resources/entitlements.mac.chrome-local.plist'), 'utf8')
    expect([...ents.matchAll(/<key>([^<]+)<\/key>/g)].map((m) => m[1])).toEqual(['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory'])
    const inherit = fs.readFileSync(path.join(import.meta.dir, '../../desktop/build-resources/entitlements.mac.inherit.plist'), 'utf8')
    expect(inherit).not.toContain('allow-unsigned-executable-memory')
  })
  test('Windows: the pre-signed helper is not signed again; any other file is', () => {
    const valid = () => ({ status: 'Valid', message: '', subject: 'CN=Trina Inc.', timestamped: true })
    expect(signedAlready('C:\\b\\win-unpacked\\trina-chrome.exe', valid)).toBe(true)
    expect(signedAlready('C:\\b\\win-unpacked\\Trina AX.exe', valid)).toBe(false)
    expect(signedAlready('C:\\b\\win-unpacked\\trina-chrome.exe', () => ({ status: 'NotSigned', message: '', subject: '', timestamped: false }))).toBe(false)
    expect(signedAlready('C:\\b\\win-unpacked\\trina-chrome.exe', () => { throw new Error('no pwsh') })).toBe(false)
  })
  test("the Windows uninstaller removes the setup only when the app made it, never on an update", () => {
    const nsh = fs.readFileSync(path.join(import.meta.dir, '../../desktop/build-resources/installer.nsh'), 'utf8')
    const un = nsh.slice(nsh.indexOf('!macro customUnInstall'))
    expect(un.indexOf('${ifNot} ${isUpdated}')).toBeLessThan(un.indexOf(APP_MARK))
    expect(un).toContain(`\${if} \${FileExists} "$LOCALAPPDATA\\trina-chrome\\${APP_MARK}"`)
    expect(un).toContain(`ExecWait '"$LOCALAPPDATA\\trina-chrome\\bin\\trina-chrome.exe" uninstall'`)
  })
})
