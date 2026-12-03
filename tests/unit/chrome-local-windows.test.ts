// The local program on Windows and the installers (docs/decisions/20261202-chrome-local-installer.md), testable on any
// system: the folders from %LOCALAPPDATA%, the registry through a fake (only our keys written and removed), system
// programs by full path, npm .cmd shims only with plain arguments, the Claude app's settings places, the program
// renamed out of the way when it runs, the helper's token handshake (here on a Unix socket, as on a named pipe), the
// Linux packages' contents and the Mac app's entitlements.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_PROTOCOL, localSetupFile, localSetupUrl } from '@mycel/shared/chrome-local'
import { appsSetUp, claudeDesktopConfigs, cmdLine, cmdSafe, findProgram, installDetailed, lastApps, placeProgram, registerHost, removeOldCopies, systemProgram, uninstall, UNINSTALL_KEY, WINDOWS_HOST_KEYS, type Reg } from '../../chrome-extension/local/src/install'
import { pathsFor, pathsOfProgram, type Paths } from '../../chrome-extension/local/src/paths'
import { runHost, tokenMatches } from '../../chrome-extension/local/src/host'
import { authLine, connectPeer, endpoints } from '../../chrome-extension/local/src/peers'
import { frame, FrameReader } from '../../chrome-extension/local/src/native-io'
import { debControl, ENTITLEMENTS, entitlementsPlist, infoPlist, LAUNCHER_C, LINUX_HOST_DIRS, rpmSpec } from '../../chrome-extension/local/package'
import { installScript } from '../../chrome-extension/local/build'

const STORE = CHROME_EXTENSION_IDS.chromeStore
const DEV = CHROME_EXTENSION_IDS.dev

/** a registry in memory: key -> name ('' = default) -> value */
function fakeReg(): Reg & { data: Map<string, Map<string, string | number>> } {
  const data = new Map<string, Map<string, string | number>>()
  return {
    data,
    get: (k, n) => { const v = data.get(k.toLowerCase())?.get(n ?? ''); return v === undefined ? null : String(v) },
    set: (k, n, v) => { const m = data.get(k.toLowerCase()) ?? new Map(); m.set(n ?? '', v); data.set(k.toLowerCase(), m); return true },
    del: (k) => data.delete(k.toLowerCase()),
  }
}

describe('Windows folders', () => {
  test('the program lives in %LOCALAPPDATA%\\trina-chrome; the helper and MCP keep the folder they run from', () => {
    const p = pathsFor('C:\\Users\\kim', 'win32', { LOCALAPPDATA: 'D:\\Profiles\\kim\\Local' })
    expect(p.base).toBe('D:\\Profiles\\kim\\Local\\trina-chrome')
    expect(p.program).toBe('D:\\Profiles\\kim\\Local\\trina-chrome\\bin\\trina-chrome.exe')
    expect(p.host).toBe('D:\\Profiles\\kim\\Local\\trina-chrome\\host')
    expect(pathsFor('C:\\Users\\kim', 'win32', {}).base).toBe('C:\\Users\\kim\\AppData\\Local\\trina-chrome')
    expect(pathsFor('C:\\Users\\kim', 'win32', { LOCALAPPDATA: 'relative\\x' }).base).toBe('C:\\Users\\kim\\AppData\\Local\\trina-chrome')
    expect(pathsOfProgram('C:\\Users\\kim\\AppData\\Local\\trina-chrome\\bin\\trina-chrome.exe', 'win32')).toEqual(pathsFor('C:\\Users\\kim', 'win32', {}))
    expect(pathsOfProgram('C:\\Users\\kim\\Downloads\\Trina-AX-Chrome-Setup-0.11.0.exe', 'win32')).toBeNull()
  })
  test('a Linux package: the program in /opt, everything else in the person\'s own folder', () => {
    const p = pathsOfProgram('/opt/trina-chrome/trina-chrome', 'linux', '/home/kim')!
    expect(p.program).toBe('/opt/trina-chrome/trina-chrome')
    expect(p.base).toBe('/home/kim/.trina-chrome')
    expect(p.run).toBe('/home/kim/.trina-chrome/run')
    expect(p.packaged).toBe(true)
  })
  test('system programs by their full path, never one next to the installer', () => {
    expect(systemProgram('reg.exe', { SystemRoot: 'C:\\Windows' })).toBe('C:\\Windows\\System32\\reg.exe')
    expect(systemProgram('cmd.exe', { SystemRoot: 'reg.exe' })).toBe('C:\\Windows\\System32\\cmd.exe')
  })
  test('npm .cmd shims get only plain path characters', () => {
    expect(cmdSafe(['C:\\Users\\kim\\AppData\\Roaming\\npm\\claude.cmd', 'mcp', 'add', '--scope', 'user', 'trina-chrome', '--', 'C:\\Users\\kim\\AppData\\Local\\trina-chrome\\bin\\trina-chrome.exe', 'mcp'])).toBe(true)
    for (const bad of ['C:\\Users\\a&b\\x.exe', 'C:\\Users\\50%\\x', 'C:\\Users\\hi!\\x', 'C:\\Users\\(x)\\x', 'a^b', 'a|b', 'a<b', 'a"b', 'line\nbreak', '']) expect(cmdSafe([bad])).toBe(false)
    expect(cmdLine('C:\\npm\\claude.cmd', ['mcp', 'add', 'C:\\Program Files\\x.exe'])).toBe('"C:\\npm\\claude.cmd mcp add "C:\\Program Files\\x.exe""')
    expect(cmdLine('C:\\npm\\claude.cmd', ['C:\\Users\\a&b\\x.exe'])).toBeNull()
    // a Korean (or any) account name is plain letters to cmd.exe
    expect(cmdSafe(['C:\\Users\\홍길동\\AppData\\Roaming\\npm\\codex.cmd', 'C:\\Users\\Zoë\\x.exe'])).toBe(true)
  })
  test('the Claude app: %APPDATA%, and nothing on Linux', () => {
    expect(claudeDesktopConfigs('C:\\Users\\kim', 'win32', { APPDATA: 'C:\\Users\\kim\\AppData\\Roaming', LOCALAPPDATA: 'C:\\nowhere' })).toEqual(['C:\\Users\\kim\\AppData\\Roaming\\Claude\\claude_desktop_config.json'])
    expect(claudeDesktopConfigs('/home/kim', 'linux')).toEqual([])
    expect(claudeDesktopConfigs('/Users/kim', 'darwin')).toEqual(['/Users/kim/Library/Application Support/Claude/claude_desktop_config.json'])
  })
})

describe('Windows setup (a fake registry, throwaway folders)', () => {
  let root: string
  let paths: Paths
  let reg: ReturnType<typeof fakeReg>
  let calls: string[][]
  let lines: string[]
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcw-')))
    paths = { ...pathsFor(root), base: path.join(root, 'trina-chrome'), bin: path.join(root, 'trina-chrome', 'bin'), run: path.join(root, 'trina-chrome', 'run'), program: path.join(root, 'trina-chrome', 'bin', 'trina-chrome.exe'), devFlag: path.join(root, 'trina-chrome', 'dev'), host: path.join(root, 'trina-chrome', 'host'), state: path.join(root, 'trina-chrome', 'state.json'), log: path.join(root, 'trina-chrome', 'setup.log') }
    reg = fakeReg()
    calls = []
    lines = []
    fs.mkdirSync(path.join(root, 'npm'), { recursive: true })
    fs.writeFileSync(path.join(root, 'npm', 'claude.cmd'), '@echo off\n')
    fs.writeFileSync(path.join(root, 'Setup.exe'), 'program bytes')
    fs.mkdirSync(path.join(root, 'AppData', 'Local', 'Google', 'Chrome', 'User Data'), { recursive: true })
    fs.mkdirSync(path.join(root, 'AppData', 'Roaming', 'Claude'), { recursive: true })
  })
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }))
  const deps = () => ({
    paths, home: root, ids: [STORE], reg, sys: 'win32' as const, log: (l: string) => lines.push(l), self: path.join(root, 'Setup.exe'),
    env: { platform: 'win32' as const, home: root, env: { Path: `relative\\bin;;${path.join(root, 'npm')}`, LOCALAPPDATA: path.join(root, 'AppData', 'Local'), APPDATA: path.join(root, 'AppData', 'Roaming') }, overrides: false },
    run: (file: string, args: string[]) => { calls.push([path.basename(file), ...args]); return true },
  })

  test('the manifest in our folder, each browser\'s key pointing at it, Settings › Apps, the AI apps', async () => {
    const r = await installDetailed(deps(), { profiles: 'none', version: '0.11.0', appName: 'Trina AX for Claude Code and Codex' })
    const manifest = path.join(paths.host, 'com.mycel.chrome_local.json')
    expect(JSON.parse(fs.readFileSync(manifest, 'utf8'))).toMatchObject({ name: 'com.mycel.chrome_local', path: paths.program, allowed_origins: [`chrome-extension://${STORE}/`] })
    for (const k of ['chrome', 'edge', 'brave'] as const) expect(reg.get(`${WINDOWS_HOST_KEYS[k]}\\com.mycel.chrome_local`, null)).toBe(manifest)
    // Chromium's key only in a development run
    expect(reg.get(`${WINDOWS_HOST_KEYS.chromium}\\com.mycel.chrome_local`, null)).toBeNull()
    expect(reg.get(UNINSTALL_KEY, 'UninstallString')).toBe(`"${paths.program}" uninstall --gui`)
    expect(reg.get(UNINSTALL_KEY, 'NoModify')).toBe('1')
    expect(fs.readFileSync(paths.program, 'utf8')).toBe('program bytes')
    expect(calls).toContainEqual(['claude.cmd', 'mcp', 'add', '--scope', 'user', 'trina-chrome', '--', paths.program, 'mcp'])
    expect(r.apps.map((a) => [a.app, a.state])).toEqual([['claude', 'added'], ['codex', 'absent'], ['claude-desktop', 'added']])
    expect(appsSetUp(paths)).toBe(true)
    expect(lastApps(paths)).toEqual([{ app: 'claude', state: 'added' }, { app: 'codex', state: 'absent' }, { app: 'claude-desktop', state: 'added' }])
  })
  test('a relative or empty PATH entry (the Downloads folder) is never searched', () => {
    const cwd = process.cwd()
    fs.mkdirSync(path.join(root, 'relative', 'bin'), { recursive: true })
    fs.writeFileSync(path.join(root, 'relative', 'bin', 'codex.cmd'), 'planted')
    process.chdir(root)
    try { expect(findProgram('codex', deps())).toBeNull() } finally { process.chdir(cwd) }
    expect(findProgram('claude', deps())).toBe(path.join(root, 'npm', 'claude.cmd'))
  })
  test('uninstall removes only keys that point at our manifest, and our folder', async () => {
    await installDetailed(deps(), { profiles: 'none', version: '0.11.0' })
    reg.set(`${WINDOWS_HOST_KEYS.edge}\\com.mycel.chrome_local`, null, 'C:\\someone-else\\host.json')
    uninstall(deps())
    expect(reg.get(`${WINDOWS_HOST_KEYS.chrome}\\com.mycel.chrome_local`, null)).toBeNull()
    expect(reg.get(`${WINDOWS_HOST_KEYS.edge}\\com.mycel.chrome_local`, null)).toBe('C:\\someone-else\\host.json')
    expect(reg.get(UNINSTALL_KEY, 'DisplayName')).toBeNull()
    expect(fs.existsSync(paths.base)).toBe(false)
    expect(calls).toContainEqual(['claude.cmd', 'mcp', 'remove', '--scope', 'user', 'trina-chrome'])
    // the test runner's working folder was not in it: left as it was
    expect(process.cwd()).not.toBe(fs.realpathSync(os.tmpdir()))
  })
  test('a newer installer over a running program: the old one is renamed .old, then cleaned up', () => {
    fs.mkdirSync(paths.bin, { recursive: true })
    fs.writeFileSync(paths.program, 'old')
    placeProgram(path.join(root, 'Setup.exe'), paths.program, 'win32')
    expect(fs.readFileSync(paths.program, 'utf8')).toBe('program bytes')
    expect(fs.readdirSync(paths.bin).filter((n) => n.endsWith('.old')).length).toBe(1)
    removeOldCopies(paths.bin)
    expect(fs.readdirSync(paths.bin)).toEqual(['trina-chrome.exe'])
  })
  test('--dry-run changes nothing and names the keys', async () => {
    await installDetailed(deps(), { profiles: 'none', dryRun: true })
    expect(reg.data.size).toBe(0)
    expect(fs.existsSync(paths.base)).toBe(false)
    expect(lines.some((l) => l.includes('Would point HKCU\\Software\\Google\\Chrome\\NativeMessagingHosts\\com.mycel.chrome_local'))).toBe(true)
  })
  test('registerHost again is a no-op when everything is in place', () => {
    registerHost({ ...deps() })
    let sets = 0
    const counting: Reg = { ...reg, set: (k, n, v) => { sets++; return reg.set(k, n, v) } }
    registerHost({ ...deps(), reg: counting })
    expect(sets).toBe(0)
  })
})

describe('the token a Windows helper wants first (here on a Unix socket)', () => {
  let home: string
  const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
  const fromHost: Record<string, any>[] = []
  beforeAll(async () => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tct-')))
    const p = pathsFor(home)
    fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(p.devFlag, 'x')
    const reader = new FrameReader((m) => fromHost.push(m as Record<string, any>), () => {})
    ext.stdout.on('data', (c: Buffer) => reader.push(c))
    runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: () => {}, token: true })
    ext.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.11.0' }))
    for (let i = 0; i < 100 && !fromHost.some((m) => m.type === 'local.ready'); i++) await Bun.sleep(20)
  })
  afterAll(() => { ext.stdin.end(); fs.rmSync(home, { recursive: true, force: true }) })

  test('the right token first: hello; the ready frame says the AI apps were not set up here', async () => {
    const [ep] = endpoints(pathsFor(home).run)
    expect(ep!.token).toMatch(/^[0-9a-f]{64}$/)
    expect(fromHost.find((m) => m.type === 'local.ready')!.appsSetUp).toBe(false)
    const peer = await connectPeer(ep!)
    expect(peer?.hello.type).toBe('hello')
    peer?.close()
  })
  test('no token, a wrong one, or a long first line: nothing, then closed', async () => {
    const [ep] = endpoints(pathsFor(home).run)
    expect(await connectPeer({ id: ep!.id, address: ep!.address, token: 'f'.repeat(64) }, 1500)).toBeNull()
    for (const first of ['', '{"type":"hello"}\n', `${'x'.repeat(300)}\n`]) {
      const got = await new Promise<string>((resolve) => {
        let out = ''
        const s = net.connect(ep!.address, () => { if (first) s.write(first) })
        s.on('data', (c) => { out += c.toString() })
        s.on('close', () => resolve(out))
        s.on('error', () => resolve(out))
        setTimeout(() => { s.destroy(); resolve(`${out}(open)`) }, 3500)
      })
      expect(got).toBe('')
    }
  })
  test('the token is compared exactly', () => {
    const t = 'a'.repeat(64)
    expect(tokenMatches(authLine(t).trim(), t)).toBe(true)
    expect(tokenMatches(authLine('b'.repeat(64)).trim(), t)).toBe(false)
    expect(tokenMatches(JSON.stringify({ type: 'auth', token: 'a'.repeat(63) }), t)).toBe(false)
    expect(tokenMatches('not json', t)).toBe(false)
  })
})

describe('the installer files', () => {
  test('names and addresses per system', () => {
    expect(localSetupFile('0.11.0', 'mac')).toBe('Trina-AX-Chrome-Setup-0.11.0.dmg')
    expect(localSetupFile('0.11.0', 'win')).toBe('Trina-AX-Chrome-Setup-0.11.0.exe')
    expect(localSetupFile('0.11.0', 'deb', 'arm64')).toBe('trina-chrome_0.11.0_arm64.deb')
    expect(localSetupFile('0.11.0', 'rpm')).toBe('trina-chrome-0.11.0-1.x86_64.rpm')
    expect(localSetupUrl('0.11.0', 'x.exe')).toBe('https://trina.app/chrome/0.11.0/x.exe')
  })
  test('Linux packages: the program in /opt, a manifest in each browser\'s system folder, the store ids only', () => {
    expect(LINUX_HOST_DIRS).toContain('/etc/opt/chrome/native-messaging-hosts')
    expect(LINUX_HOST_DIRS).toContain('/etc/chromium/native-messaging-hosts')
    expect(debControl('0.11.0', 'amd64', 100)).toContain('Package: trina-chrome\nVersion: 0.11.0\nArchitecture: amd64')
    const spec = rpmSpec('0.11.0', 'x86_64', '/tmp/stage')
    expect(spec).toContain('/opt/trina-chrome\n')
    for (const d of LINUX_HOST_DIRS) expect(spec).toContain(`${d}/com.mycel.chrome_local.json`)
  })
  test('the Mac app: two entitlements and nothing that lets other code in; the launcher runs setup', () => {
    expect([...ENTITLEMENTS]).toEqual(['com.apple.security.cs.allow-jit', 'com.apple.security.cs.allow-unsigned-executable-memory'])
    expect(entitlementsPlist()).not.toContain('disable-library-validation')
    expect(entitlementsPlist()).not.toContain('allow-dyld-environment-variables')
    expect(infoPlist('0.11.0')).toContain('<key>LSMinimumSystemVersion</key><string>13.0</string>')
    expect(LAUNCHER_C).toContain('"setup"')
    expect(LAUNCHER_C).not.toMatch(/getenv|system\(/)
  })
  test('install.sh: Mac and Linux programs, each by its sha256', () => {
    const s = installScript('0.11.0', { 'darwin-arm64': 'a'.repeat(64), 'darwin-x64': 'b'.repeat(64), 'linux-x64': 'c'.repeat(64), 'linux-arm64': 'd'.repeat(64) })
    expect(s).toContain(`sum_linux_x64="${'c'.repeat(64)}"`)
    expect(s).toContain('trina-chrome-$os-$arch')
    expect(s).not.toContain('sudo ')
  })
})
