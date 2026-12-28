// The desktop app sets up <app> in Chrome for the person's own AI apps by itself (desktop/src/main/chrome-local.ts,
// docs/decisions/20261208-app-sets-up-chrome-local.md): it carries only the pin of a chrome-v release, downloads the one
// file this computer needs, checks its size and sha256 before anything runs, and runs the helper's own
// `install --profiles=check` (when due) and `uninstall` (the switch off); one copy, the installed program when it is as
// new as the pin; the mark that the app made the setup; what Settings shows. The programs are a fake `run` and the
// download a fake `fetch` (nothing starts, nothing goes to the network); every folder is a temp one, never a real HOME.
// The pin file itself and the NSIS step are checked too.
import { afterEach, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { APP_MARK, CHROME_LOCAL_REFRESH_MS, ChromeLocalSetup, compareVersions, setsUpChromeLocal, type ChromeLocalDeps } from '../../desktop/src/main/chrome-local'
import { HELPER_PLATFORMS, helperPlatform, readPin, type HelperPin } from '../../desktop/src/common/chrome-local-pin'
import base from '../../desktop/electron-builder.config'

const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chlocal-')); dirs.push(d); return d }
const sha = (b: Uint8Array) => createHash('sha256').update(b).digest('hex')

/** a pin whose every platform names these bytes */
function pinFor(bytes: Uint8Array, version = '0.13.4'): HelperPin {
  const files = Object.fromEntries(HELPER_PLATFORMS.map((p) => [p, { asset: `trina-chrome-${p}`, sha256: sha(bytes), size: bytes.byteLength }])) as HelperPin['files']
  return { version, release: `https://github.com/trina-app/trina-ax/releases/download/chrome-v${version}/`, files }
}

/** A computer: a made-up HOME, the release (a fake fetch), and a fake run that acts like the helper (install copies the
 * program into ~/.trina-chrome/bin and writes state.json; uninstall removes the folder) */
function computer(o: { installed?: string; found?: ('claude' | 'codex' | 'claude-desktop')[]; served?: Uint8Array | 'offline' | 'http404'; deps?: Partial<ChromeLocalDeps> } = {}) {
  const root = tmp()
  const home = path.join(root, 'home')
  const temp = path.join(root, 'temp')
  fs.mkdirSync(home, { recursive: true })
  fs.mkdirSync(temp, { recursive: true })
  const release = new TextEncoder().encode('the real helper 0.13.4')
  const baseDir = path.join(home, '.trina-chrome')
  const program = path.join(baseDir, 'bin', 'trina-chrome')
  const versions = new Map<string, string>()
  if (o.installed) { fs.mkdirSync(path.dirname(program), { recursive: true }); fs.writeFileSync(program, 'installed'); versions.set(program, o.installed) }
  const calls: { file: string; args: string[]; env: NodeJS.ProcessEnv; content?: string }[] = []
  const fetches: string[] = []
  const found = o.found ?? ['claude', 'codex']
  const run: NonNullable<ChromeLocalDeps['run']> = async (file, args, x) => {
    calls.push({ file, args, env: x.env, ...(fs.existsSync(file) ? { content: fs.readFileSync(file, 'utf8') } : {}) })
    if (args[0] === 'version') {
      if (versions.has(file)) return { code: 0, out: `${versions.get(file)}\n` }
      return fs.existsSync(file) && fs.readFileSync(file, 'utf8') === 'the real helper 0.13.4' ? { code: 0, out: '0.13.4\n' } : { code: 1, out: '' }
    }
    if (args[0] === 'install') {
      fs.mkdirSync(path.dirname(program), { recursive: true })
      if (file !== program) { fs.copyFileSync(file, program); versions.delete(program) }
      const results = (['claude', 'codex', 'claude-desktop'] as const).map((app) => ({ app, state: found.includes(app) ? 'added' : 'absent', file: '/x' }))
      fs.writeFileSync(path.join(baseDir, 'state.json'), JSON.stringify({ apps: true, at: 'now', results, ...(args.includes('--no-skill') ? { skill: false } : {}) }))
      return { code: 0, out: 'Done.' }
    }
    if (args[0] === 'uninstall') { fs.rmSync(baseDir, { recursive: true, force: true }); versions.delete(program); return { code: 0, out: 'Done.' } }
    return { code: 2, out: '' }
  }
  let served: Uint8Array | 'offline' | 'http404' = o.served ?? release
  const fakeFetch: NonNullable<ChromeLocalDeps['fetch']> = async (url) => {
    fetches.push(url)
    if (served === 'offline') throw new TypeError('fetch failed')
    if (served === 'http404') return new Response('no', { status: 404 })
    const bytes = served
    // in two chunks, as a network gives them
    return new Response(new ReadableStream({ start(c) { c.enqueue(bytes.slice(0, 5)); c.enqueue(bytes.slice(5)); c.close() } }))
  }
  let now = 1_000_000
  const deps: ChromeLocalDeps = { userData: path.join(root, 'userData'), dev: false, appVersion: '0.47.0', platform: 'darwin', arch: 'arm64', home, env: { PATH: '/usr/bin', ELECTRON_RUN_AS_NODE: '1', MYCEL_DESKTOP_USER_DATA: '/x', HOME: home }, run, fetch: fakeFetch, pin: pinFor(release), tempDir: () => temp, now: () => now, ...o.deps }
  const setup = new ChromeLocalSetup(deps)
  return { root, home, temp, program, baseDir, calls, fetches, setup, versions, deps, release, serve: (b: typeof served) => { served = b }, tick: (ms: number) => { now += ms }, runs: () => calls.filter((c) => c.args[0] !== 'version') }
}

describe('which app sets it up', () => {
  const ask = (platform: string, env: Record<string, string | undefined> = {}, o: { packaged?: boolean; store?: boolean } = {}) =>
    setsUpChromeLocal({ platform, packaged: o.packaged ?? true, store: o.store ?? false, env })
  const own = { MYCEL_DESKTOP_USER_DATA: '/tmp/scratch/ud' }

  test('the installed app on a Mac, Windows and Linux (.deb and AppImage); not a store build or another system', () => {
    for (const p of ['darwin', 'win32', 'linux']) {
      expect(ask(p)).toBe(true)
      expect(ask(p, {}, { store: true })).toBe(false)
    }
    expect(ask('linux', { APPIMAGE: '/home/kim/App.AppImage' })).toBe(true)
    expect(ask('freebsd')).toBe(false)
  })

  test('a copy with its own data folder never does: the setup works on the real home folder', () => {
    for (const p of ['darwin', 'win32', 'linux']) for (const packaged of [true, false]) {
      expect(ask(p, own, { packaged })).toBe(false)
      expect(ask(p, { ...own, MYCEL_CHROME_LOCAL_HELPER: '/tmp/helper' }, { packaged })).toBe(false)
    }
  })

  test('a development run only when it names the helper', () => {
    expect(ask('darwin', {}, { packaged: false })).toBe(false)
    expect(ask('darwin', { MYCEL_CHROME_LOCAL_HELPER: '/tmp/helper' }, { packaged: false })).toBe(true)
  })

  test('main.ts makes the setup only then, with the real start, and takes none everywhere else', () => {
    const main = fs.readFileSync(path.resolve(import.meta.dir, '../../desktop/src/main/main.ts'), 'utf8')
    expect(main).toContain('const chromeLocal = setsUpChromeLocal({ platform: process.platform, packaged: app.isPackaged, store: storeBuild(process), env: process.env })\n  ? new ChromeLocalSetup(')
    expect(main.match(/new ChromeLocalSetup\(/g)).toHaveLength(1)
    expect(main).toMatch(/if \(chromeLocal\) \{\n\s+const check = \(\) => void chromeLocal\.ensure\(\)/)
  })
})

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

describe('the pin', () => {
  test('helper.json: a chrome-v release of this repository, a size and a sha256 for every system and processor', () => {
    const pin = readPin()
    expect(pin.version).toMatch(/^\d+\.\d+\.\d+$/)
    expect(Object.keys(pin.files).sort()).toEqual([...HELPER_PLATFORMS].sort())
    // Windows: the signed exe the separate installer is
    expect(pin.files['windows-x64'].asset).toBe(`Trina-AX-Chrome-Setup-${pin.version}.exe`)
    expect(() => readPin({ ...pin, release: 'https://example.com/' })).toThrow(/chrome-v/)
    expect(() => readPin({ ...pin, files: { ...pin.files, 'linux-arm64': { ...pin.files['linux-arm64'], sha256: 'x' } } })).toThrow(/linux-arm64/)
  })
  test("only this computer's file: a Mac's processor, Windows x64, a Linux processor", () => {
    expect(helperPlatform('darwin', 'arm64')).toBe('darwin-arm64')
    expect(helperPlatform('darwin', 'x64')).toBe('darwin-x64')
    expect(helperPlatform('win32', 'x64')).toBe('windows-x64')
    expect(helperPlatform('linux', 'arm64')).toBe('linux-arm64')
    expect(helperPlatform('freebsd', 'x64')).toBeNull()
  })
  test('the app carries no helper program (only the pin, in its code)', () => {
    const all = [...base.mac.extraFiles, ...base.win.extraFiles, ...base.linux.extraFiles].map((f) => `${f.from} ${f.to}`)
    expect(all.join('\n')).not.toContain('trina-chrome')
    const pkg = fs.readFileSync(path.join(import.meta.dir, '../../desktop/package.json'), 'utf8')
    expect(pkg).not.toContain('chrome-local')
  })
})

describe('setting up', () => {
  test('first run: downloads only this computer\'s file, runs its own install (no profile window), marks the setup as the app\'s, leaves no download behind', async () => {
    const c = computer()
    expect(c.setup.state()).toEqual({ on: true, busy: true, apps: null })
    await c.setup.ensure()
    expect(c.fetches).toEqual(['https://github.com/trina-app/trina-ax/releases/download/chrome-v0.13.4/trina-chrome-darwin-arm64'])
    expect(c.runs().map((r) => [path.dirname(path.dirname(r.file)) === c.temp, r.args, r.content])).toEqual([[true, ['install', '--profiles=check'], 'the real helper 0.13.4']])
    expect(fs.readFileSync(c.program, 'utf8')).toBe('the real helper 0.13.4')
    expect(fs.existsSync(path.join(c.baseDir, APP_MARK))).toBe(true)
    expect(fs.readdirSync(c.temp)).toEqual([])
    expect(c.setup.state()).toEqual({ on: true, busy: false, apps: [{ app: 'claude', state: 'added' }, { app: 'codex', state: 'added' }, { app: 'claude-desktop', state: 'absent' }] })
  })
  test('a file whose size or sha256 differs from the pin runs nothing and leaves nothing', async () => {
    for (const bad of [new TextEncoder().encode('the real helper 0.13.5'), new TextEncoder().encode('short'), new TextEncoder().encode('the real helper 0.13.4 and more')]) {
      const c = computer({ served: bad })
      await c.setup.ensure()
      expect(c.runs()).toEqual([])
      expect(fs.readdirSync(c.temp)).toEqual([])
      expect(fs.existsSync(c.baseDir)).toBe(false)
      // being online does not fix a file that is not the pinned one: Settings says so, not "once online"
      expect(c.setup.state()).toEqual({ on: true, busy: false, apps: null, checkFailed: true })
    }
  })
  test('offline (or an HTTP error): nothing runs, Settings says it sets itself up once online; the next check does it', async () => {
    const c = computer({ served: 'offline' })
    await c.setup.ensure()
    expect(c.runs()).toEqual([])
    expect(c.setup.state()).toEqual({ on: true, busy: false, apps: null, offline: true })
    c.serve('http404')
    await c.setup.ensure()
    expect(c.runs()).toEqual([])
    // the release has no such file: not a network matter
    expect(c.setup.state()).toEqual({ on: true, busy: false, apps: null, checkFailed: true })
    c.serve('offline')
    await c.setup.ensure()
    expect(c.setup.state()).toEqual({ on: true, busy: false, apps: null, offline: true })
    c.serve(c.release)
    await c.setup.ensure()
    expect(c.runs().map((r) => r.args[0])).toEqual(['install'])
    expect(c.setup.state().offline).toBeUndefined()
    expect(c.setup.state().checkFailed).toBeUndefined()
    expect(c.setup.state().apps?.length).toBe(3)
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
  test('runs again only when due, and then without a download: an app update, a day later; the program gone downloads again', async () => {
    const c = computer()
    await c.setup.ensure()
    await c.setup.ensure()
    expect(c.runs().length).toBe(1)
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0' }).ensure()
    expect(c.runs().length).toBe(2)
    expect(c.runs()[1]!.file).toBe(c.program)
    c.tick(CHROME_LOCAL_REFRESH_MS + 1)
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0' }).ensure()
    expect(c.runs().length).toBe(3)
    expect(c.fetches.length).toBe(1)
    fs.rmSync(c.program)
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0' }).ensure()
    expect(c.runs().length).toBe(4)
    expect(c.fetches.length).toBe(2)
  })
  test('a separate installer that set it up first: as new or newer runs as it is (no download, no app mark); older is replaced', async () => {
    const newer = computer({ installed: '0.14.0' })
    await newer.setup.ensure()
    expect(newer.fetches).toEqual([])
    expect(newer.runs().map((r) => r.file)).toEqual([newer.program])
    expect(fs.readFileSync(newer.program, 'utf8')).toBe('installed')
    expect(fs.existsSync(path.join(newer.baseDir, APP_MARK))).toBe(false)
    const same = computer({ installed: '0.13.4' })
    await same.setup.ensure()
    expect(same.fetches).toEqual([])
    const older = computer({ installed: '0.12.8' })
    await older.setup.ensure()
    expect(older.fetches.length).toBe(1)
    expect(fs.readFileSync(older.program, 'utf8')).toBe('the real helper 0.13.4')
    expect(fs.existsSync(path.join(older.baseDir, APP_MARK))).toBe(false)
  })
  test('an older separate installer run later (a downgrade): the next start downloads the pinned one again', async () => {
    const c = computer()
    await c.setup.ensure()
    fs.writeFileSync(c.program, 'old installer')
    c.versions.set(c.program, '0.12.8')
    await new ChromeLocalSetup(c.deps).ensure()
    expect(c.fetches.length).toBe(2)
    expect(fs.readFileSync(c.program, 'utf8')).toBe('the real helper 0.13.4')
  })
  test('a new pin (an app update with a newer helper) downloads the newer one', async () => {
    const c = computer()
    await c.setup.ensure()
    const next = new TextEncoder().encode('the real helper 0.13.9')
    c.serve(next)
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0', pin: pinFor(next, '0.13.9') }).ensure()
    expect(c.fetches.at(-1)).toBe('https://github.com/trina-app/trina-ax/releases/download/chrome-v0.13.9/trina-chrome-darwin-arm64')
    expect(fs.readFileSync(c.program, 'utf8')).toBe('the real helper 0.13.9')
  })
  test("the person's earlier --no-skill stays their choice", async () => {
    const c = computer({ installed: '0.13.4' })
    fs.writeFileSync(path.join(c.baseDir, 'state.json'), JSON.stringify({ apps: true, skill: false, results: [] }))
    await c.setup.ensure()
    expect(c.runs()[0]!.args).toEqual(['install', '--profiles=check', '--no-skill'])
  })
  test('Windows: the signed exe by its release name, into a temp folder as trina-chrome.exe; the installed one in %LOCALAPPDATA%', async () => {
    const c = computer()
    const win = new ChromeLocalSetup({ ...c.deps, platform: 'win32', arch: 'x64', home: 'C:\\Users\\mina', env: { LOCALAPPDATA: 'C:\\Users\\mina\\AppData\\Local' }, pin: readPin() })
    expect(win.installed()).toBe('C:\\Users\\mina\\AppData\\Local\\trina-chrome\\bin\\trina-chrome.exe')
    expect(win.wanted()!.url).toMatch(/\/chrome-v\d+\.\d+\.\d+\/Trina-AX-Chrome-Setup-\d+\.\d+\.\d+\.exe$/)
    expect(new ChromeLocalSetup({ ...c.deps, platform: 'linux', arch: 'arm64', pin: readPin() }).wanted()!.url).toMatch(/\/trina-chrome-linux-arm64$/)
  })
})

describe('the switch', () => {
  test("off removes exactly what the setup added (the installed program's own uninstall), stays off over a restart and an update", async () => {
    const c = computer()
    await c.setup.ensure()
    const s = await c.setup.set(false)
    expect(s).toEqual({ on: false, busy: false, apps: null })
    expect(c.runs().at(-1)).toMatchObject({ file: c.program, args: ['uninstall'] })
    expect(fs.existsSync(c.baseDir)).toBe(false)
    const n = c.runs().length
    await new ChromeLocalSetup({ ...c.deps, appVersion: '0.49.0' }).ensure()
    expect(c.runs().length).toBe(n)
    expect(new ChromeLocalSetup(c.deps).state()).toEqual({ on: false, busy: false, apps: null })
  })
  test('on again after off: the copy the app kept runs (no second download); the helper\'s folder was removed all the same', async () => {
    const c = computer()
    await c.setup.ensure()
    expect(c.fetches.length).toBe(1)
    await c.setup.set(false)
    expect(fs.existsSync(c.baseDir)).toBe(false)
    expect(fs.readFileSync(c.setup.kept(), 'utf8')).toBe('the real helper 0.13.4')
    const s = await c.setup.set(true)
    expect(c.fetches.length).toBe(1)
    expect(c.runs().at(-1)).toMatchObject({ file: c.setup.kept(), args: ['install', '--profiles=check'] })
    expect(fs.readFileSync(c.program, 'utf8')).toBe('the real helper 0.13.4')
    // used: the app's own copy goes (one copy)
    expect(fs.existsSync(path.dirname(c.setup.kept()))).toBe(false)
    expect(s.apps?.filter((a) => a.state === 'added').map((a) => a.app)).toEqual(['claude', 'codex'])
  })
  test('a kept copy older than the pin (an app update since) is dropped and the pinned file downloaded', async () => {
    const c = computer()
    await c.setup.ensure()
    await c.setup.set(false)
    const next = new TextEncoder().encode('the real helper 0.13.9')
    c.serve(next)
    const later = new ChromeLocalSetup({ ...c.deps, appVersion: '0.48.0', pin: pinFor(next, '0.13.9') })
    await later.set(true)
    expect(c.fetches.length).toBe(2)
    expect(fs.readFileSync(c.program, 'utf8')).toBe('the real helper 0.13.9')
    expect(fs.existsSync(path.dirname(later.kept()))).toBe(false)
  })
  test('Try again after a failed download: the switch on again downloads now; with the program there, nothing is downloaded', async () => {
    const c = computer({ served: 'offline' })
    await c.setup.ensure()
    c.serve(c.release)
    const s = await c.setup.set(true)
    expect(c.fetches.length).toBe(2)
    expect(s.offline).toBeUndefined()
    await c.setup.set(true)
    expect(c.fetches.length).toBe(2)
    expect(c.runs().at(-1)).toMatchObject({ file: c.program, args: ['install', '--profiles=check'] })
  })
  test('on again downloads and sets it up at once', async () => {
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
  test("the Windows uninstaller removes the setup only when the app made it, never on an update", () => {
    const nsh = fs.readFileSync(path.join(import.meta.dir, '../../desktop/build-resources/installer.nsh'), 'utf8')
    const un = nsh.slice(nsh.indexOf('!macro customUnInstall'))
    expect(un.indexOf('${ifNot} ${isUpdated}')).toBeLessThan(un.indexOf(APP_MARK))
    expect(un).toContain(`\${if} \${FileExists} "$LOCALAPPDATA\\trina-chrome\\${APP_MARK}"`)
    expect(un).toContain(`ExecWait '"$LOCALAPPDATA\\trina-chrome\\bin\\trina-chrome.exe" uninstall'`)
  })
})
