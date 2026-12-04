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
import { addToClaudeDesktopFiles, appsSetUp, claudeDesktopConfigs, laterWindowsLine, removeFromClaudeDesktopFiles, cmdLine, cmdSafe, findProgram, installDetailed, lastApps, placeProgram, registerHost, removeOldCopies, runProgram, systemProgram, uninstall, UNINSTALL_KEY, WINDOWS_HOST_KEYS, type Reg } from '../../chrome-extension/local/src/install'
import { childEnv, hardenProcess, type ChildApi } from '../../chrome-extension/local/src/child'
import { ownerOf, type Api } from '../../chrome-extension/local/src/pipe-owner'
import { pathsFor, pathsOfProgram, type Paths } from '../../chrome-extension/local/src/paths'
import { runHost, tokenMatches } from '../../chrome-extension/local/src/host'
import { auth2Line, authLine, authProof, connectPeer, endpoints, pidAlive, sweepStale } from '../../chrome-extension/local/src/peers'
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
    // (Claude Code has no entry of ours here, the fake command wrote none: nothing of another tool's is removed,
    // re-audit 12-04 C-P3-1; the removal of our own entry is in chrome-local-install.test.ts)
    expect(calls.filter((c) => c[1] === 'mcp' && c[2] === 'remove')).toEqual([])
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
  // re-audit 2026-12-03 P2-2: a session sent its token, then its calls, to whoever served a dead helper's pipe name
  test('the helper\'s entry says it proves itself (auth 2) and names its pid', () => {
    const [ep] = endpoints(pathsFor(home).run)
    expect(ep!.auth).toBe(2)
    expect(ep!.pid).toBe(process.pid)
  })
  /** a server in a helper's place (a squatter of its name): what it got, and what it answers */
  async function squatter(answer: (line: string, s: net.Socket) => void) {
    const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcq-')))
    const sock = path.join(dir, 'aaaaaaaa.sock')
    const got: string[] = []
    const server = net.createServer((s) => {
      // it says hello at once, as a helper does after the token
      s.write(`${JSON.stringify({ type: 'hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '9', extVersion: '9', profile: { key: 'chrome/Default', browser: 'chrome', dir: 'Default', name: 'x' } })}\n`)
      let buf = ''
      s.on('data', (c) => { buf += c.toString(); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); got.push(l); answer(l, s) } })
      s.on('error', () => {})
    })
    await new Promise<void>((r) => server.listen(sock, () => r()))
    return { sock, got, end: () => { server.close(); fs.rmSync(dir, { recursive: true, force: true }) } }
  }
  test('a server that does not prove it knows the token gets neither the token nor a call', async () => {
    const [ep] = endpoints(pathsFor(home).run)
    // it says hello without a proof, or answers the nonce with a made-up proof
    for (const answer of [() => {}, (l: string, s: net.Socket) => { if (l.includes('auth2')) s.write(`${JSON.stringify({ type: 'auth2', nonce: 'b'.repeat(64), proof: 'c'.repeat(64) })}\n`) }]) {
      const q = await squatter(answer)
      const peer = await connectPeer({ id: q.sock, address: q.sock, token: ep!.token, auth: 2 }, 1500)
      peer?.send({ type: 'browser.call', call: { callId: 'c1', run: { id: 'mcp:local:x' }, args: { text: 'secret typed text' } } })
      await Bun.sleep(100)
      expect(peer).toBeNull()
      expect(q.got.join('\n')).not.toContain(ep!.token!)
      expect(q.got.join('\n')).not.toContain('browser.call')
      expect(q.got.some((l) => l.includes('auth2.ok'))).toBe(false)
      q.end()
    }
  })
  test('an endpoint that cannot prove itself (an older helper\'s) is never sent the token', async () => {
    const [ep] = endpoints(pathsFor(home).run)
    const q = await squatter(() => {})
    expect(await connectPeer({ id: q.sock, address: q.sock, token: ep!.token }, 1500)).toBeNull()
    await Bun.sleep(50)
    expect(q.got).toEqual([])
    q.end()
  })
  test('the helper still takes an older session\'s token line; a wrong proof from a session gets nothing', async () => {
    const [ep] = endpoints(pathsFor(home).run)
    const talk = (first: (s: net.Socket, line: string, n: number) => void) => new Promise<string[]>((resolve) => {
      const lines: string[] = []
      let buf = ''
      const s = net.connect(ep!.address, () => first(s, '', 0))
      s.on('data', (c) => { buf += c.toString(); let i; while ((i = buf.indexOf('\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 1); lines.push(l); first(s, l, lines.length) } })
      s.on('close', () => resolve(lines))
      s.on('error', () => resolve(lines))
      setTimeout(() => { s.destroy(); resolve(lines) }, 2500)
    })
    const old = await talk((s, _l, n) => { if (n === 0) s.write(authLine(ep!.token!)) })
    expect(JSON.parse(old[0]!).type).toBe('hello')
    const cn = 'd'.repeat(64)
    const bad = await talk((s, l, n) => {
      if (n === 0) s.write(auth2Line(cn))
      // the helper's proof is right; ours is made with another token
      if (n === 1) { const o = JSON.parse(l); expect(o.proof).toBe(authProof(ep!.token!, 'server', cn, o.nonce)); s.write(`${JSON.stringify({ type: 'auth2.ok', proof: authProof('e'.repeat(64), 'client', cn, o.nonce) })}\n`) }
    })
    expect(bad.map((l) => JSON.parse(l).type)).toEqual(['auth2'])
  })
  test('a helper starting removes the entries of helpers that are gone', async () => {
    const run = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tcs-')))
    const pipe = (n: string) => `\\\\.\\pipe\\trina-chrome-${n.repeat(32)}`
    const write = (f: string, o: object) => fs.writeFileSync(path.join(run, f), JSON.stringify(o))
    // a pid nobody runs (the largest pid most systems hand out is far below this)
    write('aaaaaaaa.json', { pipe: pipe('a'), token: 'a'.repeat(64), auth: 2, pid: 2 ** 30 + 7 })
    write('bbbbbbbb.json', { pipe: pipe('b'), token: 'b'.repeat(64), auth: 2, pid: process.pid })
    write('cccccccc.json', { pipe: pipe('c'), token: 'c'.repeat(64) })
    expect(pidAlive(2 ** 30 + 7)).toBe(false)
    expect(endpoints(run, 'win32').length).toBe(3)
    await sweepStale(run, 'win32')
    expect(fs.readdirSync(run).sort()).toEqual(['bbbbbbbb.json', 'cccccccc.json'])
    fs.rmSync(run, { recursive: true, force: true })
  })
  test('the token is compared exactly', () => {
    const t = 'a'.repeat(64)
    expect(tokenMatches(authLine(t).trim(), t)).toBe(true)
    expect(tokenMatches(authLine('b'.repeat(64)).trim(), t)).toBe(false)
    expect(tokenMatches(JSON.stringify({ type: 'auth', token: 'a'.repeat(63) }), t)).toBe(false)
    expect(tokenMatches('not json', t)).toBe(false)
  })
})

// re-audit 2026-12-03 P2-1: the Windows installer, double-clicked in Downloads, ran npm .cmd shims there, and cmd.exe
// looked for `node` in the working folder first
describe('no program from the working folder', () => {
  const fake = () => {
    const seen: { file: string; args: string[]; o: Record<string, any> }[] = []
    const via = {
      spawnSync: ((file: string, args: string[], o: Record<string, any>) => { seen.push({ file, args, o }); return { status: 0 } }) as unknown as ChildApi['spawnSync'],
      execFileSync: ((file: string, args: string[], o: Record<string, any>) => { seen.push({ file, args, o }); return '' }) as unknown as ChildApi['execFileSync'],
      spawn: (() => { throw new Error('not here') }) as unknown as ChildApi['spawn'],
    }
    return { seen, via }
  }
  test('an npm shim and a program: a working folder only administrators write, and never the working folder for programs', () => {
    const { seen, via } = fake()
    expect(runProgram('C:\\Users\\kim\\AppData\\Roaming\\npm\\claude.cmd', ['mcp', 'add', '--scope', 'user', 'trina-chrome'], 'win32', via)).toBe(true)
    expect(runProgram('C:\\Users\\kim\\.local\\bin\\claude.exe', ['mcp', 'remove', 'trina-chrome'], 'win32', via)).toBe(true)
    expect(seen[0]!.file).toMatch(/\\System32\\cmd\.exe$/)
    for (const s of seen) {
      expect(s.o.cwd).toMatch(/^[A-Z]:\\Windows\\System32$/i)
      expect(s.o.env.NoDefaultCurrentDirectoryInExePath).toBe('1')
    }
    // Mac and Linux: `/`
    runProgram('/usr/local/bin/claude', ['mcp', 'list'], 'darwin', via)
    expect(seen[2]!.o.cwd).toBe('/')
  })
  test('PATH keeps absolute folders only (an empty or relative one is the working folder)', () => {
    expect(childEnv('win32', { Path: 'relative\\bin;;C:\\npm;"C:\\Program Files\\nodejs"' }).Path).toBe('C:\\npm;"C:\\Program Files\\nodejs"')
    expect(childEnv('darwin', { PATH: ':.:/usr/bin:bin' }).PATH).toBe('/usr/bin')
  })
  test('the program itself leaves the folder it was started in (Windows)', () => {
    const env: NodeJS.ProcessEnv = { SystemRoot: 'D:\\Win' }
    const to: string[] = []
    hardenProcess('win32', env, (d) => to.push(d))
    expect(to).toEqual(['D:\\Win\\System32'])
    expect(env.NoDefaultCurrentDirectoryInExePath).toBe('1')
    hardenProcess('darwin', env, (d) => to.push(d))
    expect(to.length).toBe(1)
  })
  test('nothing else in the local program starts programs on its own', () => {
    const dir = path.join(import.meta.dir, '../../chrome-extension/local/src')
    const starts = fs.readdirSync(dir).filter((f) => f.endsWith('.ts') && f !== 'child.ts').filter((f) => /^import\s+(?!type\b)[^\n]*from\s+['"](node:)?child_process['"]/m.test(fs.readFileSync(path.join(dir, f), 'utf8')))
    expect(starts).toEqual([])
  })
})

// review of #1001: the server-owner check refused nobody, because another user's process is exactly what cannot be opened
describe('who serves a pipe (the decision, with a fake kernel32)', () => {
  const ME = 1 as any
  const OTHER = 2 as any
  const fake = (o: Partial<{ open: bigint; pid: number; me: any; them: any; throws: boolean }> = {}): Api & { closed: bigint[] } => {
    const closed: bigint[] = []
    return {
      closed,
      open: () => { if (o.throws) throw new Error('x'); return o.open ?? 5n },
      close: (h) => { closed.push(h) },
      serverPid: () => o.pid ?? 42,
      processUser: (pid) => (pid === null ? ('me' in o ? o.me : { sid: ME, buf: new Uint8Array() }) : ('them' in o ? o.them : { sid: ME, buf: new Uint8Array() })),
      equal: (a, b) => a === b,
    }
  }
  test('this user: mine; another user: other', () => {
    expect(ownerOf(fake(), 'p')).toBe('mine')
    expect(ownerOf(fake({ them: { sid: OTHER, buf: new Uint8Array() } }), 'p')).toBe('other')
  })
  test('a server that cannot be looked at is refused (no pid, its process or token unreadable, our own unreadable)', () => {
    expect(ownerOf(fake({ pid: 0 }), 'p')).toBe('other')
    expect(ownerOf(fake({ them: null }), 'p')).toBe('other')
    expect(ownerOf(fake({ me: null }), 'p')).toBe('other')
    const f = fake()
    f.serverPid = () => { throw new Error('x') }
    expect(ownerOf(f, 'p')).toBe('other')
    expect(f.closed).toEqual([5n])
  })
  test('only a pipe that cannot be opened (busy, gone) leaves it to the handshake', () => {
    expect(ownerOf(fake({ open: 0xffffffffffffffffn }), 'p')).toBe('unknown')
    expect(ownerOf(fake({ throws: true }), 'p')).toBe('unknown')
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

describe('the installer\'s windows on Windows (QA 2026-12-04, chrome-v0.12.5)', () => {
  test('the dialog script spends the first ShowWindow (SW_HIDE from windowsHide) before ShowDialog, so the dialog shows', async () => {
    const { WIN_FORM } = await import('../../chrome-extension/local/src/setup')
    const prime = WIN_FORM.indexOf('$f.Opacity = 0; $f.Show(); $f.Hide(); $f.Opacity = 1')
    expect(prime).toBeGreaterThan(0)
    expect(prime).toBeLessThan(WIN_FORM.indexOf('$f.ShowDialog()'))
    // nothing shows the form before the prime (that call would be the hidden one)
    expect(WIN_FORM.slice(0, prime)).not.toMatch(/\.Show(Dialog)?\(\)/)
  })
})

describe('no console window on Windows (QA 2026-12-04: a blank console stayed open for the whole setup)', () => {
  /** a minimal PE header as bun writes it: MZ, e_lfanew, PE\0\0, the file header, a PE32+ optional header */
  const pe = (subsystem: number, magic = 0x20b) => {
    const b = Buffer.alloc(0x200)
    b.write('MZ', 0, 'latin1')
    b.writeUInt32LE(0x80, 0x3c)
    b.write('PE\0\0', 0x80, 'latin1')
    b.writeUInt16LE(magic, 0x80 + 24)
    b.writeUInt16LE(subsystem, 0x80 + 24 + 68)
    return b
  }
  test('the exe is made a GUI program (Subsystem 2) on its bytes; anything else is refused, not written', async () => {
    const { windowsGuiSubsystem } = await import('../../chrome-extension/local/build')
    const out = windowsGuiSubsystem(pe(3))
    expect(out.readUInt16LE(0x80 + 24 + 68)).toBe(2)
    expect(windowsGuiSubsystem(pe(2)).readUInt16LE(0x80 + 24 + 68)).toBe(2)
    expect(windowsGuiSubsystem(pe(3, 0x10b)).readUInt16LE(0x80 + 24 + 68)).toBe(2)
    // only that field changes
    const before = pe(3)
    const diff = [...windowsGuiSubsystem(before)].map((x, i) => (x !== before[i] ? i : -1)).filter((i) => i >= 0)
    expect(diff).toEqual([0x80 + 24 + 68])
    expect(() => windowsGuiSubsystem(Buffer.from('#!/bin/sh\n'))).toThrow()
    expect(() => windowsGuiSubsystem(pe(10))).toThrow()
  })
  test('the after-exit delete runs in a hidden console that outlives the program (no ping window), its loop escaped for the outer cmd.exe', () => {
    const target = 'C:\\Users\\Kim Lee\\AppData\\Local\\trina-chrome'
    const line = laterWindowsLine(`rd /s /q "${target}"`, target)
    expect(line.startsWith('start "" /b ')).toBe(true)
    expect(line).toContain('cmd.exe /d /c for /l %i in ^(1,1,90^) do ^(ping -n 11 127.0.0.1 ^>nul ^& rd /s /q "C:\\Users\\Kim Lee\\AppData\\Local\\trina-chrome" 2^>nul ^& if not exist "C:\\Users\\Kim Lee\\AppData\\Local\\trina-chrome" exit /b 0^)')
    // nothing outer cmd.exe would act on is left bare
    expect(line.replace(/\^[&()<>|^]/g, '')).not.toMatch(/[&()<>|]/)
  })
  test('the log names each Claude app settings file really written: the Microsoft Store copy\'s, not %APPDATA%\'s', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cl-store-'))
    try {
      const store = path.join(root, 'local', 'Packages', 'Claude_pzs8sxrjxfjjc', 'LocalCache', 'Roaming', 'Claude')
      fs.mkdirSync(store, { recursive: true })
      const env = { APPDATA: path.join(root, 'roaming'), LOCALAPPDATA: path.join(root, 'local') }
      const rs = addToClaudeDesktopFiles(root, 'C:\\p\\trina-chrome.exe', 'win32', env)
      expect(rs.filter((r) => r.result === 'added').map((r) => r.file)).toEqual([path.join(store, 'claude_desktop_config.json')])
      expect(fs.existsSync(path.join(root, 'roaming', 'Claude', 'claude_desktop_config.json'))).toBe(false)
      expect(removeFromClaudeDesktopFiles(root, 'C:\\p\\trina-chrome.exe', 'win32', env)).toEqual([path.join(store, 'claude_desktop_config.json')])
    } finally { fs.rmSync(root, { recursive: true, force: true }) }
  })
})
