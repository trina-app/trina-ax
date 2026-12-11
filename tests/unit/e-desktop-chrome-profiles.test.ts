// App-led linking of the <app> in Chrome extension, the desktop app's file side (desktop/src/common/chrome-profiles.ts,
// desktop/src/main/chrome-profiles.ts): profiles from Local State, the extension found in Preferences, the host
// manifest (our ids only, the dev id only in a dev run, nothing when no id is known), the folders it goes in, and how a
// profile is opened (argument list, the pair page with a nonce or the store page, a cold start first). Only temp
// folders: never a real browser's.
import { afterEach, describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS, CHROME_NATIVE_HOST, chromeExtensionIds } from '@mycel/shared/chrome-native'
import { browserBinary, browserDataDirs, browserLabel, findMark, installedId, isInstalledEntry, listProfiles, nativeHostDirs, nativeHostManifest, openProfile, parseLocalState, windowsMinimizedStart, writeNativeHostManifests, type ChromeEnv } from '../../desktop/src/common/chrome-profiles'
import { ChromeProfilesHost } from '../../desktop/src/main/chrome-profiles'
import { keepFocus } from '../../desktop/src/main/focus-back'
import { fakeWindow } from '../lib/fake-focus-window'

const DEV = CHROME_EXTENSION_IDS.dev
const dirs: string[] = []
afterEach(() => { for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true }) })
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chprof-')); dirs.push(d); return d }
const env = (vars: Record<string, string>, o: Partial<ChromeEnv> = {}): ChromeEnv => ({ platform: 'darwin', home: '/Users/x', env: vars, overrides: true, ...o })

function browserDir(profiles: Record<string, { name?: string; user_name?: string; ext?: string[]; secure?: boolean; state?: number }>) {
  const root = tmp()
  const info_cache: Record<string, unknown> = {}
  for (const [dir, p] of Object.entries(profiles)) {
    info_cache[dir] = { name: p.name, user_name: p.user_name ?? '' }
    fs.mkdirSync(path.join(root, dir), { recursive: true })
    const settings = Object.fromEntries((p.ext ?? []).map((id) => [id, { state: p.state ?? 1, location: 4, path: `/Users/x/dev/chrome-extension`, first_install_time: '13380000000000000' }]))
    fs.writeFileSync(path.join(root, dir, p.secure ? 'Secure Preferences' : 'Preferences'), JSON.stringify({ extensions: { settings } }))
  }
  fs.writeFileSync(path.join(root, 'Local State'), JSON.stringify({ profile: { info_cache } }))
  return root
}

describe('profiles', () => {
  test('Local State: folder, name and account; odd entries left out', () => {
    expect(parseLocalState({ profile: { info_cache: {
      Default: { name: 'Work', user_name: 'mina@acme.test' },
      'Profile 2': { name: 'Person 2', user_name: '' },
      'Profile 3': { name: 'Guest', is_ephemeral: true },
      '../evil': { name: 'x' },
      'Profile 4': 'not an object',
      'Profile 5': { name: 'Your Chrome', is_using_default_name: true, user_name: 'ann@acme.test' },
    } } })).toEqual([{ dir: 'Default', name: 'Work', email: 'mina@acme.test' }, { dir: 'Profile 2', name: 'Person 2' }, { dir: 'Profile 5', name: '', email: 'ann@acme.test' }])
    for (const bad of [null, 1, 'x', {}, { profile: {} }, { profile: { info_cache: [] } }]) expect(parseLocalState(bad)).toEqual([])
  })

  test('Local State: the name Chrome shows (the Google name for a default or domain name), the folder only when nothing is known', () => {
    const names = (cache: Record<string, unknown>) => parseLocalState({ profile: { info_cache: cache } }).map((p) => p.name)
    expect(names({
      // Chrome's profile menu shows "dion", not the account
      Default: { name: 'Your Chrome', is_using_default_name: true, user_name: 'dion@x.test', gaia_given_name: 'dion', gaia_name: 'Dion Nam' },
      // a name the person gave stays, whatever the Google name
      'Profile 1': { name: 'Work', is_using_default_name: false, user_name: 'dion@acme.test', gaia_given_name: 'dion' },
      // a managed profile Chrome named after its domain
      'Profile 2': { name: 'lab.example.edu', user_name: 'mina@lab.example.edu', gaia_given_name: 'Mina' },
      // no given name: the full Google name
      'Profile 3': { name: 'Person 3', user_name: 'ann@x.test', gaia_name: 'Ann Lee' },
      // no Google name: none, so it is named after the account (chromeProfileLabel)
      'Profile 4': { name: 'Person 4', is_using_default_name: true, user_name: 'bo@x.test' },
      // not signed in: Chrome's own made-up name, as its menu shows it
      'Profile 5': { name: 'Person 5', is_using_default_name: true },
      // nothing at all: the folder
      'Profile 8': {},
      'Profile 9': { user_name: 'cy@x.test' },
    })).toEqual(['dion', 'Work', 'Mina', 'Ann Lee', '', 'Person 5', 'Profile 8', ''])
  })

  test('Local State: two profiles with one Google name keep their accounts (a request by name stays apart); a name the person gave stays', () => {
    expect(parseLocalState({ profile: { info_cache: {
      Default: { name: 'Your Chrome', is_using_default_name: true, user_name: 'dion@home.test', gaia_given_name: 'dion' },
      'Profile 1': { name: 'Person 2', is_using_default_name: true, user_name: 'dion@work.test', gaia_given_name: 'Dion' },
      'Profile 2': { name: 'dion', is_using_default_name: false },
    } } }).map((p) => p.name)).toEqual(['', '', 'dion'])
    // a Google name only: no account to fall back on, so it keeps it
    expect(parseLocalState({ profile: { info_cache: { Default: { name: 'Person 1', gaia_name: 'Ann Lee' } } } }).map((p) => p.name)).toEqual(['Ann Lee'])
  })

  test('installed: our id in Preferences or Secure Preferences; disabled, another id or no file is not', () => {
    const root = browserDir({ Default: { ext: [DEV] }, 'Profile 2': { ext: [DEV], secure: true }, 'Profile 3': { ext: ['a'.repeat(32)] }, 'Profile 4': { ext: [DEV], state: 0 } })
    expect(installedId(path.join(root, 'Default'), [DEV])).toBe(DEV)
    expect(installedId(path.join(root, 'Profile 2'), [DEV])).toBe(DEV)
    expect(installedId(path.join(root, 'Profile 3'), [DEV])).toBeNull()
    expect(installedId(path.join(root, 'Profile 4'), [DEV])).toBeNull()
    expect(installedId(path.join(root, 'Nope'), [DEV])).toBeNull()
    // the dev id counts only where the app allows it (a dev run)
    expect(installedId(path.join(root, 'Default'), chromeExtensionIds(false))).toBeNull()
  })

  test('a removed extension\'s leftover entry is not installed (QA run 3b, A-75); a store or unpacked install is', () => {
    const store = { path: `${DEV}/0.8.2_0`, location: 1, first_install_time: '13380000000000000', install_time: '13380000000000000', state: 1 }
    const unpacked = { path: '/Users/x/dev/chrome-extension', location: 4, first_install_time: '13380000000000000' }
    expect(isInstalledEntry(store)).toBe(true)
    expect(isInstalledEntry(unpacked)).toBe(true)
    expect(isInstalledEntry({ install_time: '13380000000000000' })).toBe(true)
    for (const gone of [{}, { state: 1 }, { path: '' }, { ...store, state: 0 }, { ...store, state: 2 }, { ...store, disable_reasons: [1] }, { ...store, disable_reasons: 1 }, null, 'x', []]) expect(isInstalledEntry(gone)).toBe(false)
    // Chrome left `{}` in Secure Preferences after Remove: not installed, in either file, unless the other has a real one
    const root = tmp()
    for (const [dir, sec, pref] of [['Default', {}, undefined], ['Profile 2', undefined, {}], ['Profile 3', {}, unpacked]] as const) {
      fs.mkdirSync(path.join(root, dir))
      if (sec) fs.writeFileSync(path.join(root, dir, 'Secure Preferences'), JSON.stringify({ extensions: { settings: { [DEV]: sec } } }))
      if (pref) fs.writeFileSync(path.join(root, dir, 'Preferences'), JSON.stringify({ extensions: { settings: { [DEV]: pref } } }))
    }
    expect(installedId(path.join(root, 'Default'), [DEV])).toBeNull()
    expect(installedId(path.join(root, 'Profile 2'), [DEV])).toBeNull()
    expect(installedId(path.join(root, 'Profile 3'), [DEV])).toBe(DEV)
  })

  test('list: every browser listed in the override, in its own order, with installed', () => {
    const chrome = browserDir({ Default: { name: 'Person 1', user_name: 'me@acme.test', ext: [DEV] }, 'Profile 2': { name: 'Home' } })
    const brave = browserDir({ Default: { name: 'Brave one' } })
    const e = env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome},brave=${brave}` })
    expect(listProfiles(e, [DEV])).toEqual([
      { browser: 'chrome', dir: 'Default', name: 'Person 1', email: 'me@acme.test', installed: true, id: DEV },
      { browser: 'chrome', dir: 'Profile 2', name: 'Home', installed: false },
      { browser: 'brave', dir: 'Default', name: 'Brave one', installed: false },
    ])
    // a packaged app ignores the override: the real folders (none of which exist under this made-up home)
    expect(listProfiles({ ...e, overrides: false }, [DEV])).toEqual([])
  })

  test('real folders per system; labels', () => {
    expect(browserDataDirs(env({}, { overrides: false })).dirs.chrome).toBe('/Users/x/Library/Application Support/Google/Chrome')
    expect(browserDataDirs(env({}, { platform: 'linux', home: '/home/x' })).dirs.brave).toBe('/home/x/.config/BraveSoftware/Brave-Browser')
    expect(browserDataDirs(env({ LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }, { platform: 'win32' })).dirs.edge).toBe('C:\\Users\\x\\AppData\\Local\\Microsoft\\Edge\\User Data')
    expect(browserBinary('chrome', env({}, { overrides: false }), (p) => p === '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')).toBe('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome')
    expect(browserBinary('edge', env({}), () => false)).toBeNull()
    expect(browserLabel('chrome', 'darwin')).toBe('Chrome on Mac')
    expect(browserLabel('edge', 'win32')).toBe('Edge on Windows')
  })
})

describe('host manifest', () => {
  test('our ids only, no wildcard; the dev id only in a dev run; nothing while no store id is known', () => {
    const m = nativeHostManifest('/Apps/X.app/Contents/MacOS/chrome-host', true)!
    expect(m).toMatchObject({ name: CHROME_NATIVE_HOST, path: '/Apps/X.app/Contents/MacOS/chrome-host', type: 'stdio' })
    const origins = m.allowed_origins as string[]
    expect(origins).toContain(`chrome-extension://${DEV}/`)
    for (const o of origins) expect(o).toMatch(/^chrome-extension:\/\/[a-p]{32}\/$/)
    expect(JSON.stringify(m)).not.toContain('*')
    const prod = nativeHostManifest('/x', false)
    if (chromeExtensionIds(false).length) expect(prod!.allowed_origins as string[]).not.toContain(`chrome-extension://${DEV}/`)
    else expect(prod).toBeNull()
  })

  test('written into each browser folder that exists (and only temp folders here); unchanged files are left alone', () => {
    const chrome = tmp()
    const e = env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome},edge=${path.join(chrome, 'no-edge')}` })
    const where = nativeHostDirs(e)
    expect(where).toEqual([path.join(chrome, 'NativeMessagingHosts')])
    const files = writeNativeHostManifests(where, '/opt/helper', true)
    expect(files).toEqual([path.join(chrome, 'NativeMessagingHosts', `${CHROME_NATIVE_HOST}.json`)])
    expect(JSON.parse(fs.readFileSync(files[0]!, 'utf8')).allowed_origins).toEqual(chromeExtensionIds(true).map((id) => `chrome-extension://${id}/`))
    // the store item is let in; a packaged app's manifest never names the dev id
    expect(chromeExtensionIds(false)).toEqual([CHROME_EXTENSION_IDS.chromeStore])
    const before = fs.statSync(files[0]!).mtimeMs
    writeNativeHostManifests(where, '/opt/helper', true)
    expect(fs.statSync(files[0]!).mtimeMs).toBe(before)
    expect(writeNativeHostManifests(where, '/opt/helper', false)).toEqual(chromeExtensionIds(false).length ? files : [])
    // the real per-user folders on a Mac (computed, not written)
    expect(nativeHostDirs(env({}, { overrides: false }), () => true)).toEqual([
      '/Users/x/Library/Application Support/Google/Chrome/NativeMessagingHosts',
      '/Users/x/Library/Application Support/Microsoft Edge/NativeMessagingHosts',
      '/Users/x/Library/Application Support/BraveSoftware/Brave-Browser/NativeMessagingHosts',
      '/Users/x/Library/Application Support/Chromium/NativeMessagingHosts',
    ])
    expect(nativeHostDirs(env({}, { platform: 'win32' }), () => true)).toEqual([])
  })

  test('a dev run registers a start script that names its socket', () => {
    const chrome = tmp(), userData = tmp()
    const helper = path.join(userData, 'fake-helper')
    fs.writeFileSync(helper, '#!/bin/sh\n', { mode: 0o755 })
    const host = new ChromeProfilesHost({ userData, dataDirName: 'Team AX', dev: true, execPath: '/nowhere/Electron', team: () => null, env: env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome}`, MYCEL_CHROME_HOST_HELPER: helper }) })
    const [f] = host.register()
    const m = JSON.parse(fs.readFileSync(f!, 'utf8'))
    expect(m.path).toBe(path.join(userData, 'chrome', 'chrome-host.sh'))
    const script = fs.readFileSync(m.path, 'utf8')
    expect(script).toContain(`MYCEL_CHROME_PAIR_SOCKET='${host.socket}'`)
    expect(script).toContain(`exec '${helper}' "$@"`)
    expect(fs.statSync(m.path).mode & 0o777).toBe(0o700)
  })
})

describe('opening a profile', () => {
  test('a running browser: one argument list with the profile and the URL (no shell)', async () => {
    const calls: string[][] = []
    const ok = await openProfile({ binary: '/b/Chrome', dataDir: '/d', passDataDir: false, dir: 'Profile 2', url: 'chrome-extension://x/pair.html#nonce=n', running: true, exec: async (f, a) => { calls.push([f, ...a]); return true } })
    expect(ok).toBe(true)
    expect(calls).toEqual([['/b/Chrome', '--profile-directory=Profile 2', 'chrome-extension://x/pair.html#nonce=n']])
    expect(await openProfile({ binary: '/b', dataDir: '/d', passDataDir: false, dir: '../x', url: 'u', running: true, exec: async () => true })).toBe(false)
  })

  test('a browser that is not running starts on the profile first; a test folder is passed as --user-data-dir', async () => {
    const d = tmp()
    const calls: string[][] = []
    const ok = await openProfile({ binary: '/b', dataDir: d, passDataDir: true, dir: 'Default', url: 'U', settleMs: 0, exec: async (_f, a) => { calls.push(a); if (calls.length === 1) fs.symlinkSync('x-1', path.join(d, 'SingletonLock')); return true } })
    expect(ok).toBe(true)
    expect(calls).toEqual([[`--user-data-dir=${d}`, '--profile-directory=Default', '--no-first-run', '--no-default-browser-check'], [`--user-data-dir=${d}`, '--profile-directory=Default', 'U']])
  })

  test('no URL: a running browser opens a window of the profile; a browser that had to start gets no URL after it (coldUrl: false)', async () => {
    const calls: string[][] = []
    expect(await openProfile({ binary: '/b', dataDir: '/d', passDataDir: false, dir: 'Profile 1', running: true, exec: async (_f, a) => { calls.push(a); return true } })).toBe(true)
    expect(calls).toEqual([['--profile-directory=Profile 1']])
    const d = tmp()
    const cold: string[][] = []
    expect(await openProfile({ binary: '/b', dataDir: d, passDataDir: false, dir: 'Default', url: 'W', coldUrl: false, settleMs: 0, exec: async (_f, a) => { cold.push(a); fs.symlinkSync('x-1', path.join(d, 'SingletonLock')); return true } })).toBe(true)
    expect(cold).toEqual([['--profile-directory=Default', '--no-first-run', '--no-default-browser-check']])
  })

  test('Windows, no background (Connect, the store page): the start and the URL as before, nothing minimised', async () => {
    const d = tmp()
    const calls: [string[], boolean][] = []
    let up = false
    expect(await openProfile({ binary: 'C:\\b\\chrome.exe', dataDir: d, passDataDir: false, dir: 'Default', url: 'U', settleMs: 0, platform: 'win32', isRunning: () => up, exec: async (_f, a, o) => { calls.push([a, !!o?.minimized]); up = true; return true } })).toBe(true)
    expect(calls).toEqual([[['--profile-directory=Default', '--no-first-run', '--no-default-browser-check'], false], [['--profile-directory=Default', 'U'], false]])
  })

  test('windowsMinimizedStart: cmd start /min with each argument quoted; anything cmd could misread starts directly', () => {
    const chrome = 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'
    expect(windowsMinimizedStart(chrome, ['--profile-directory=Profile 3', '--no-first-run'], { SystemRoot: 'C:\\WINDOWS' })).toEqual({
      file: 'C:\\WINDOWS\\System32\\cmd.exe',
      args: ['/d', '/s', '/c', `"start "" /min "${chrome}" "--profile-directory=Profile 3" "--no-first-run""`],
    })
    // no SystemRoot (or a relative one): the usual folder
    expect(windowsMinimizedStart(chrome, [], { SystemRoot: 'x' })?.file).toBe('C:\\Windows\\System32\\cmd.exe')
    // & | < > ( ) are plain text inside quotes
    expect(windowsMinimizedStart('C:\\Users\\A&B (x)\\chrome.exe', ['--user-data-dir=C:\\t|<>'], {})).not.toBeNull()
    for (const bad of ['a"b', '%PATH%', 'a!b', 'a^b', 'a\nb', '']) expect(windowsMinimizedStart(chrome, [bad], {})).toBeNull()
    expect(windowsMinimizedStart('chrome.exe', [], {})).toBeNull()
    expect(windowsMinimizedStart('C:\\a%b\\chrome.exe', [], {})).toBeNull()
  })

  test('open (the AI needs a closed linked profile): the wake page in a running browser, no nonce; focus goes back; only a profile with the extension', async () => {
    const chrome = browserDir({ 'Profile 1': { name: 'Work', ext: [DEV] }, 'Profile 2': { name: 'Home' } })
    fs.symlinkSync('x-1', path.join(chrome, 'SingletonLock'))
    const bin = path.join(tmp(), 'chrome')
    fs.writeFileSync(bin, '')
    const calls: string[][] = []
    let focused = 0
    const ud = tmp()
    const host = new ChromeProfilesHost({ userData: ud, dataDirName: 'Team AX', dev: true, execPath: '/x', tempDir: () => ud, team: () => null, env: env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome}`, MYCEL_CHROME_BINARIES: `chrome=${bin}` }), exec: async (_f, a) => { calls.push(a); return true }, keepFocus: () => () => { focused++ }, focusBackMs: 10 })
    expect(await host.open({ browser: 'chrome', dir: 'Profile 1', page: true })).toBe('opened')
    expect(calls.at(-1)).toEqual([`--user-data-dir=${chrome}`, '--profile-directory=Profile 1', `chrome-extension://${DEV}/pair.html#wake`])
    await Bun.sleep(30)
    expect(focused).toBe(1)
    // an older extension: a plain window of the profile
    expect(await host.open({ browser: 'chrome', dir: 'Profile 1', page: false })).toBe('opened')
    expect(calls.at(-1)).toEqual([`--user-data-dir=${chrome}`, '--profile-directory=Profile 1'])
    // no extension there, no such profile, not a browser: nothing opened
    const n = calls.length
    expect(await host.open({ browser: 'chrome', dir: 'Profile 2', page: true })).toBe('failed')
    expect(await host.open({ browser: 'chrome', dir: 'Profile 9', page: true })).toBe('failed')
    expect(await host.open({ browser: 'safari', dir: 'Default' })).toBe('failed')
    expect(calls.length).toBe(n)
    expect((host.nonces as unknown as { m: Map<string, unknown> }).m.size).toBe(0)
    host.stop()
  })

  test('open, browser not running (Windows 12-07: online after 30 s): every OS starts on the profile, then hands it the wake page', async () => {
    for (const platform of ['win32', 'darwin', 'linux'] as const) {
      const chrome = browserDir({ 'Profile 1': { name: 'Work', ext: [DEV] } })
      const bin = path.join(tmp(), 'chrome')
      fs.writeFileSync(bin, '')
      const calls: string[][] = []
      const minimized: boolean[] = []
      let up = false
      let focused = 0
      const ud = tmp()
      const host = new ChromeProfilesHost({ userData: ud, dataDirName: 'Team AX', dev: true, execPath: '/x', tempDir: () => ud, team: () => null, env: env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome}`, MYCEL_CHROME_BINARIES: `chrome=${bin}` }, { platform }), exec: async (_f, a, o) => { calls.push(a); minimized.push(!!o?.minimized); up = true; return true }, isRunning: () => up, settleMs: 0, keepFocus: () => () => { focused++ }, focusBackMs: 60_000, coldFocusBackMs: 10 })
      expect(await host.open({ browser: 'chrome', dir: 'Profile 1', page: true })).toBe('opened')
      // the profile flag first, the extension's page last, one argument list each: the start, then the page. Windows
      // (12-08: Chrome's start-up window took the foreground, the app could not take it back): the start is minimised
      // and not active, the page gets its own window (it closes itself) instead of restoring the start-up window
      const win = platform === 'win32'
      expect(calls).toEqual([[`--user-data-dir=${chrome}`, '--profile-directory=Profile 1', '--no-first-run', '--no-default-browser-check'], [`--user-data-dir=${chrome}`, '--profile-directory=Profile 1', ...(win ? ['--new-window'] : []), `chrome-extension://${DEV}/pair.html#wake`]])
      expect(minimized).toEqual([win, false])
      await Bun.sleep(30)
      expect(focused).toBe(1)
      // an older extension (no wake page): the browser starts on the profile and nothing more, as before (minimised on
      // Windows: its window is there, so the profile's extension runs)
      calls.length = 0
      minimized.length = 0
      up = false
      expect(await host.open({ browser: 'chrome', dir: 'Profile 1', page: false })).toBe('opened')
      expect(calls).toEqual([[`--user-data-dir=${chrome}`, '--profile-directory=Profile 1', '--no-first-run', '--no-default-browser-check']])
      expect(minimized).toEqual([win])
      host.stop()
    }
  })

  test('open: the app takes its focus back once more when the opened profile says hello (it is up), once, not for another profile', async () => {
    const chrome = browserDir({ 'Profile 1': { name: 'Work', ext: [DEV] }, 'Profile 2': { name: 'Home', ext: [DEV] } })
    fs.symlinkSync('x-1', path.join(chrome, 'SingletonLock'))
    const bin = path.join(tmp(), 'chrome')
    fs.writeFileSync(bin, '')
    let focused = 0
    const ud = tmp()
    const host = new ChromeProfilesHost({ userData: ud, dataDirName: 'Team AX', dev: true, execPath: '/x', tempDir: () => ud, team: () => null, findTries: 1, env: env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome}`, MYCEL_CHROME_BINARIES: `chrome=${bin}` }), exec: async () => true, keepFocus: () => () => { focused++ }, focusBackMs: 60_000 })
    const markIn = (dir: string) => {
      const m = crypto.randomBytes(32).toString('base64url')
      const f = path.join(chrome, dir, 'Local Extension Settings', DEV)
      fs.mkdirSync(f, { recursive: true })
      fs.writeFileSync(path.join(f, '000003.log'), `junk appHelloMark"${m}"junk`)
      return m
    }
    expect(await host.open({ browser: 'chrome', dir: 'Profile 1', page: true })).toBe('opened')
    expect(focused).toBe(0)
    await host.hello({ mark: markIn('Profile 2'), linkId: 'l2' })
    expect(focused).toBe(0)
    await host.hello({ mark: markIn('Profile 1'), linkId: 'l1' })
    expect(focused).toBe(1)
    await host.hello({ mark: markIn('Profile 1'), linkId: 'l1' })
    expect(focused).toBe(1)
    host.stop()
  })

  test('open: the person goes to another app after the first focus-back; the profile\'s hello then takes no focus', async () => {
    const chrome = browserDir({ 'Profile 1': { name: 'Work', ext: [DEV] } })
    fs.symlinkSync('x-1', path.join(chrome, 'SingletonLock'))
    const bin = path.join(tmp(), 'chrome')
    fs.writeFileSync(bin, '')
    const { w, calls } = fakeWindow()
    const app = { focus: () => { calls.push('app.focus') } }
    const ud = tmp()
    const host = new ChromeProfilesHost({ userData: ud, dataDirName: 'Team AX', dev: true, execPath: '/x', tempDir: () => ud, team: () => null, findTries: 1, env: env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome}`, MYCEL_CHROME_BINARIES: `chrome=${bin}` }), exec: async () => true, keepFocus: (done) => keepFocus(w, app, 'win32', done), focusBackMs: 10 })
    expect(await host.open({ browser: 'chrome', dir: 'Profile 1', page: true })).toBe('opened')
    // the browser's window takes the focus; the first focus-back brings the app's window forward
    w.blur()
    await Bun.sleep(30)
    expect(calls).toEqual(['top:true', 'show', 'focus', 'top:false'])
    // then the person goes to another app (Slack): the profile's hello takes nothing back, and nothing is kept for it
    calls.length = 0
    w.blur()
    expect((host as unknown as { waking: Map<string, unknown> }).waking.size).toBe(0)
    const m = crypto.randomBytes(32).toString('base64url')
    const f = path.join(chrome, 'Profile 1', 'Local Extension Settings', DEV)
    fs.mkdirSync(f, { recursive: true })
    fs.writeFileSync(path.join(f, '000003.log'), `junk appHelloMark"${m}"junk`)
    await host.hello({ mark: m, linkId: 'l1' })
    expect(calls).toEqual([])
    host.stop()
  })

  test('connect: the pair page with a fresh nonce bound to that profile; the store page without the extension', async () => {
    const chrome = browserDir({ Default: { name: 'Person 1', user_name: 'me@acme.test', ext: [DEV] }, 'Profile 2': { name: 'Home' } })
    fs.symlinkSync('x-1', path.join(chrome, 'SingletonLock'))
    const bin = path.join(tmp(), 'chrome')
    fs.writeFileSync(bin, '')
    const urls: string[] = []
    const page = { send: () => {}, isDestroyed: () => false }
    const ud = tmp()
    // no helper program: nothing could answer the pair page, so Connect says so and opens nothing
    const bare = new ChromeProfilesHost({ userData: ud, dataDirName: 'Team AX', dev: true, execPath: '/x', tempDir: () => ud, team: () => ({ origin: 'https://acme.test', name: 'Acme', page }), env: env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome}`, MYCEL_CHROME_BINARIES: `chrome=${bin}` }), exec: async (_f, a) => { urls.push(a[a.length - 1]!); return true } })
    expect(await bare.connect({ browser: 'chrome', dir: 'Default' })).toBe('unavailable')
    bare.stop()
    expect(urls).toEqual([])
    // a helper built in the app's folder (native/chrome-host/build.sh): found without MYCEL_CHROME_HOST_HELPER, and the
    // manifests written by themselves, because the browsers' folders are test folders
    const app = tmp()
    fs.mkdirSync(path.join(app, 'native-build'))
    fs.writeFileSync(path.join(app, 'native-build', 'chrome-host'), '', { mode: 0o755 })
    const host = new ChromeProfilesHost({ userData: ud, dataDirName: 'Team AX', dev: true, execPath: '/x', appPath: app, tempDir: () => ud, team: () => ({ origin: 'https://acme.test', name: 'Acme', page }), env: env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome}`, MYCEL_CHROME_BINARIES: `chrome=${bin}` }), exec: async (_f, a) => { urls.push(a[a.length - 1]!); return true } })
    host.start()
    // each with this computer's key (a random id kept in the app's folder: the same on every read)
    const computer = host.computerId()!
    expect(computer).toMatch(/^[0-9a-f]{32}$/)
    expect(host.list()).toEqual([{ browser: 'chrome', dir: 'Default', name: 'Person 1', email: 'me@acme.test', installed: true, key: `${computer}:chrome/Default` }, { browser: 'chrome', dir: 'Profile 2', name: 'Home', installed: false, key: `${computer}:chrome/Profile 2` }])
    expect(fs.readFileSync(path.join(ud, 'chrome', 'computer-id'), 'utf8').trim()).toBe(computer)
    expect(await host.connect({ browser: 'chrome', dir: 'Default' })).toBe('pair')
    host.stop()
    expect(JSON.parse(fs.readFileSync(path.join(chrome, 'NativeMessagingHosts', 'com.mycel.chrome_host.json'), 'utf8')).path).toBe(path.join(ud, 'chrome', 'chrome-host.sh'))
    expect(fs.readFileSync(path.join(ud, 'chrome', 'chrome-host.sh'), 'utf8')).toContain(`MYCEL_CHROME_PAIR_SOCKET='${host.socket}'`)
    expect(await host.connect({ browser: 'chrome', dir: 'Profile 2' })).toBe('store')
    expect(await host.connect({ browser: 'chrome', dir: 'Profile 9' })).toBe('failed')
    expect(await host.connect({ browser: 'safari', dir: 'Default' })).toBe('failed')
    expect(urls[1]).toMatch(/^https:\/\/chromewebstore\.google\.com\//)
    const m = /^chrome-extension:\/\/([a-p]{32})\/pair\.html#nonce=([A-Za-z0-9_-]{43})$/.exec(urls[0]!)
    expect(m?.[1]).toBe(DEV)
    expect(host.nonces.take(m![2]!)).toEqual({ browser: 'chrome', dir: 'Default', label: 'me@acme.test', email: 'me@acme.test', browserLabel: 'Chrome on Mac', teamOrigin: 'https://acme.test' })
  })
})

describe('the extension\'s one-time mark (QA run 3, A-75)', () => {
  test('found only in our extension\'s storage; another id\'s folder or no mark: null; Preferences not written yet still finds it', async () => {
    const mark = 'Mk' + 'x'.repeat(41)
    const chrome = browserDir({ Default: { name: 'Your Chrome', ext: [DEV] }, 'Profile 2': { name: 'Home', ext: [DEV] }, 'Profile 3': { name: 'Old' } })
    const edge = browserDir({ Default: { name: 'Your Chrome', ext: [DEV] } })
    const put = (root: string, dir: string, id: string, file: string, text: string) => { const f = path.join(root, dir, 'Local Extension Settings', id); fs.mkdirSync(f, { recursive: true }); fs.writeFileSync(path.join(f, file), text) }
    // LevelDB keeps a fresh write as written in its log: key and JSON value among binary bytes
    put(edge, 'Default', DEV, '000003.log', `\u0000\u0001profileMark"${mark}"\u0000`)
    put(chrome, 'Default', DEV, '000003.log', `profileMark"${'y'.repeat(43)}"`)
    // the same mark under another extension's folder is not ours
    put(chrome, 'Profile 2', 'a'.repeat(32), '000003.log', mark)
    const e = env({ MYCEL_CHROME_DATA_DIRS: `chrome=${chrome},edge=${edge}` })
    expect(await findMark(e, [DEV], mark)).toEqual({ browser: 'edge', dir: 'Default' })
    expect(await findMark(e, [DEV], 'z'.repeat(43))).toBeNull()
    expect(await findMark(e, [DEV], 'not a mark')).toBeNull()
    expect(await findMark(e, [DEV], '../' + 'x'.repeat(40))).toBeNull()
    // just added again: the browser has not listed it in Preferences yet (review), its storage already has the mark
    const fresh = 'Fr' + 'q'.repeat(41)
    put(chrome, 'Profile 3', DEV, '000005.log', `profileMark"${fresh}"`)
    expect(await findMark(e, [DEV], fresh)).toEqual({ browser: 'chrome', dir: 'Profile 3' })
  })
})
