// App-led linking on Windows and Linux (docs/decisions/20261203-desktop-chrome-pair-winlinux.md): where the app listens
// (a socket in the app's folder on Linux, a named pipe per user and session on Windows, the same name the Go helper
// makes), the Windows pipe's key file and the key-first line, the registry keys (a fake registry) and the manifest next
// to the helper, the AppImage's helper copied out, Windows' "is the browser running", and the environment a browser
// started from an AppImage gets. Testable on any system.
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { chromePairKeyFile, chromePairPipeName, chromePairSocketPath, keyMatches, listenForPairs, NonceStore, writePairKey } from '../../desktop/src/common/chrome-pair'
import { browserRunning, browserSpawnEnv, copyHelperOut, nativeHostManifest, registerWindowsHost, WINDOWS_HOST_KEYS, type WinReg } from '../../desktop/src/common/chrome-profiles'
import { ChromeProfilesHost } from '../../desktop/src/main/chrome-profiles'

let dir: string
beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tpw-'))) })
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const fakeReg = (): WinReg & { data: Map<string, string> } => {
  const data = new Map<string, string>()
  return { data, get: (k) => data.get(k.toLowerCase()) ?? null, set: (k, v) => (data.set(k.toLowerCase(), v), true) }
}

describe('where the app listens', () => {
  test('Windows: one pipe per user and session, the same name the helper makes (desktop/native/term/pair_test.go)', () => {
    expect(chromePairPipeName('Team AX', 'ACME', 'Kim', 'Console')).toBe('\\\\.\\pipe\\team-ax-chrome-pair-707211dca915bc64')
    expect(chromePairPipeName('Team AX', 'acme', 'kim', 'console')).toBe(chromePairPipeName('Team AX', 'ACME', 'Kim', 'Console'))
    expect(chromePairPipeName('Team AX', 'ACME', 'Kim', 'RDP-Tcp#3')).not.toBe(chromePairPipeName('Team AX', 'ACME', 'Kim', 'Console'))
    const env = { APPDATA: 'C:\\Users\\kim\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Users\\kim\\AppData\\Local', USERDOMAIN: 'ACME', USERNAME: 'Kim', SESSIONNAME: 'Console' }
    expect(chromePairSocketPath({ home: 'C:\\Users\\kim', dataDirName: 'Team AX', userData: 'C:\\Users\\kim\\AppData\\Roaming\\Team AX', platform: 'win32', env })).toEqual({ path: '\\\\.\\pipe\\team-ax-chrome-pair-707211dca915bc64', fixed: true })
    const dev = chromePairSocketPath({ home: 'C:\\Users\\kim', dataDirName: 'Team AX', userData: 'C:\\work\\dev-data', platform: 'win32', env })!
    expect(dev.fixed).toBe(false)
    expect(dev.path.startsWith('\\\\.\\pipe\\team-ax-chrome-pair-dev-')).toBe(true)
    expect(chromePairKeyFile({ dataDirName: 'Team AX', env, fixed: true, userData: 'x' })).toBe('C:\\Users\\kim\\AppData\\Local\\Team AX\\chrome\\pair-707211dca915bc64.key')
  })
  test('Linux: the app\'s own folder in $XDG_CONFIG_HOME or ~/.config, as the helper computes it', () => {
    expect(chromePairSocketPath({ home: '/home/kim', dataDirName: 'Team AX', userData: '/home/kim/.config/Team AX', platform: 'linux' })).toEqual({ path: '/home/kim/.config/Team AX/chrome/pair.sock', fixed: true })
    expect(chromePairSocketPath({ home: '/home/kim', dataDirName: 'Team AX', userData: '/x/cfg/Team AX', platform: 'linux', env: { XDG_CONFIG_HOME: '/x/cfg' } })).toEqual({ path: '/x/cfg/Team AX/chrome/pair.sock', fixed: true })
    expect(chromePairSocketPath({ home: '/home/kim', dataDirName: 'Team AX', userData: '/tmp/dev', platform: 'linux', tempDir: () => '/run/user/1000' })).toMatchObject({ fixed: false })
  })
})

describe('the key on the pipe', () => {
  test('a fresh key each run; only exactly it passes', () => {
    const f = path.join(dir, 'chrome', 'pair.key')
    const a = writePairKey(f)
    const b = writePairKey(f)
    expect(a).toMatch(/^[0-9a-f]{64}$/)
    expect(a).not.toBe(b)
    expect(fs.readFileSync(f, 'utf8')).toBe(b)
    expect(keyMatches(JSON.stringify({ key: b }), b)).toBe(true)
    expect(keyMatches(JSON.stringify({ key: a }), b)).toBe(false)
    expect(keyMatches('not json', b)).toBe(false)
  })
  // re-audit 12-03b P3-3: the temp file had a predictable name and was opened without 'wx', so a link put there first
  // was followed and the key written through it
  test('the key is never written through a link at the temp name', () => {
    const f = path.join(dir, 'chrome', 'pair.key')
    fs.mkdirSync(path.dirname(f), { recursive: true })
    const victim = path.join(dir, 'victim.txt')
    fs.writeFileSync(victim, 'keep')
    fs.symlinkSync(victim, `${f}.${process.pid}.tmp`)
    const key = writePairKey(f)
    expect(fs.readFileSync(victim, 'utf8')).toBe('keep')
    expect(fs.lstatSync(f).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(f, 'utf8')).toBe(key)
    const src = fs.readFileSync(path.join(import.meta.dir, '../../desktop/src/common/chrome-pair.ts'), 'utf8')
    expect(src).toContain("flag: 'wx'")
  })
  test('the server takes a message only after the key line', async () => {
    const socket = path.join(dir, 's', 'p.sock')
    const key = 'k'.repeat(64)
    const asked: unknown[] = []
    const server = listenForPairs(socket, { nonces: new NonceStore(), ids: () => [CHROME_EXTENSION_IDS.dev], team: () => null, askCode: async () => null, linked: (l) => asked.push(l) }, () => {}, key)
    await new Promise((r) => server.once('listening', r))
    const talk = (lines: string) => new Promise<string>((resolve) => {
      let out = ''
      const c = net.connect(socket, () => c.write(lines))
      c.on('data', (d) => { out += d.toString() })
      c.on('close', () => resolve(out))
      c.on('error', () => resolve(out))
    })
    const msg = `${JSON.stringify({ origin: `chrome-extension://${CHROME_EXTENSION_IDS.dev}/`, request: { type: 'pair', nonce: 'x'.repeat(43), challenge: 'y'.repeat(43) } })}\n`
    expect(await talk(msg)).toBe('')
    expect(await talk(`${JSON.stringify({ key: 'w'.repeat(64) })}\n${msg}`)).toBe('')
    const ok = await talk(`${JSON.stringify({ key })}\n${msg}`)
    expect(JSON.parse(ok).type).toBeDefined()
    server.close()
  })
})

describe('registration on Windows', () => {
  test('the manifest next to the helper, each browser\'s key pointing at it; Chromium and Chrome for Testing only in a development run', () => {
    const reg = fakeReg()
    const helper = path.join(dir, 'mycel-term.exe')
    const done = registerWindowsHost(dir, nativeHostManifest(helper, false)!, reg, false)
    const file = path.join(dir, 'com.mycel.chrome_host.json')
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toMatchObject({ name: 'com.mycel.chrome_host', path: helper, allowed_origins: [`chrome-extension://${CHROME_EXTENSION_IDS.chromeStore}/`] })
    for (const b of ['chrome', 'edge', 'brave'] as const) expect(reg.get(`${WINDOWS_HOST_KEYS[b]}\\com.mycel.chrome_host`)).toBe(file)
    expect(reg.get(`${WINDOWS_HOST_KEYS.cft}\\com.mycel.chrome_host`)).toBeNull()
    expect(done.length).toBe(4)
    registerWindowsHost(dir, nativeHostManifest(helper, true)!, reg, true)
    expect(reg.get(`${WINDOWS_HOST_KEYS.cft}\\com.mycel.chrome_host`)).toBe(file)
  })
  test('the host writes it next to mycel-term in the install folder (a packaged app)', () => {
    const install = path.join(dir, 'Programs', 'Trina AX')
    fs.mkdirSync(install, { recursive: true })
    fs.writeFileSync(path.join(install, 'mycel-term.exe'), 'x')
    const reg = fakeReg()
    const host = new ChromeProfilesHost({ userData: path.join(dir, 'Roaming', 'Team AX'), dataDirName: 'Team AX', dev: false, execPath: path.join(install, 'Trina AX.exe'), team: () => null, reg,
      env: { platform: 'win32', home: dir, overrides: false, env: { APPDATA: path.join(dir, 'Roaming'), LOCALAPPDATA: path.join(dir, 'Local'), USERDOMAIN: 'A', USERNAME: 'k' } } })
    expect(host.helperPath()).toBe(path.join(install, 'mycel-term.exe'))
    const done = host.register()
    expect(done[0]).toBe(path.join(install, 'com.mycel.chrome_host.json'))
    expect(reg.get(`${WINDOWS_HOST_KEYS.chrome}\\com.mycel.chrome_host`)).toBe(path.join(install, 'com.mycel.chrome_host.json'))
  })
})

describe('Linux', () => {
  test('an AppImage\'s helper is copied into a folder of the user\'s own, 0700, replaced by a rename', () => {
    const helper = path.join(dir, 'mount', 'mycel-term')
    fs.mkdirSync(path.dirname(helper), { recursive: true })
    fs.writeFileSync(helper, 'v1')
    const out = copyHelperOut(helper, path.join(dir, 'data', 'chrome', 'bin'))
    expect(fs.readFileSync(out, 'utf8')).toBe('v1')
    expect(fs.statSync(out).mode & 0o777).toBe(0o700)
    expect(fs.statSync(path.dirname(out)).mode & 0o777).toBe(0o700)
    fs.writeFileSync(helper, 'v2')
    expect(fs.readFileSync(copyHelperOut(helper, path.dirname(out)), 'utf8')).toBe('v2')
    fs.symlinkSync(path.join(dir, 'mount'), path.join(dir, 'link'))
    expect(() => copyHelperOut(helper, path.join(dir, 'link'))).toThrow()
  })
  test('an AppImage whose helper cannot be copied out: pairing is off with a log line, the app still starts', () => {
    const helper = path.join(dir, 'mount', 'mycel-term')
    fs.mkdirSync(path.dirname(helper), { recursive: true })
    fs.writeFileSync(helper, 'x')
    const userData = path.join(dir, 'data')
    fs.mkdirSync(path.join(userData, 'chrome'), { recursive: true })
    fs.symlinkSync(path.join(dir, 'mount'), path.join(userData, 'chrome', 'bin'))
    const logs: string[] = []
    const host = new ChromeProfilesHost({ userData, dataDirName: 'Team AX', dev: true, execPath: path.join(dir, 'mount', 'app'), team: () => null, log: (m) => logs.push(m), tempDir: () => dir,
      env: { platform: 'linux', home: dir, overrides: true, env: { APPIMAGE: '/a.AppImage', MYCEL_CHROME_HOST_HELPER: helper, MYCEL_CHROME_REGISTER_HOST: '1' } } })
    expect(() => host.start()).not.toThrow()
    expect(logs).toContain('chrome pairing off: the helper could not be copied out of the AppImage')
    host.stop()
  })
  test('a browser started from an AppImage does not get its mount\'s environment', () => {
    const env = browserSpawnEnv({ APPIMAGE: '/a.AppImage', APPDIR: '/tmp/.mount', LD_LIBRARY_PATH: '/tmp/.mount/usr/lib', ARGV0: 'x', OWD: '/h', HOME: '/home/kim', PATH: '/usr/bin' })
    expect(env).toEqual({ HOME: '/home/kim', PATH: '/usr/bin' })
    expect(browserSpawnEnv({ LD_LIBRARY_PATH: '/opt/x', HOME: '/h' })).toEqual({ LD_LIBRARY_PATH: '/opt/x', HOME: '/h' })
  })
  test('Windows "is the browser running": no lockfile means no', () => {
    expect(browserRunning(dir, 'win32')).toBe(false)
    fs.writeFileSync(path.join(dir, 'lockfile'), '')
    // a lockfile nobody holds (Chrome closed): it opens, so not running
    expect(browserRunning(dir, 'win32')).toBe(false)
  })
})
