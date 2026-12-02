// A listed app's program found where it installs itself (docs/decisions/20261202-local-app-known-paths.md): its known
// paths after PATH, Windows' Path read again from the registry, an .exe with the right name but another product (the
// Aside browser's Aside.exe) never started, and "the app is installed, its command-line tool is not" told apart from
// "nothing is installed". Found on a real Windows PC with the Aside browser and no Aside CLI (2026-12-02).
import { describe, expect, test } from 'bun:test'
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { LOCAL_APP_PRESETS, LocalResult, localCommandKey, presetOf, type LocalAppSpec, type LocalCall } from '@mycel/shared/api'
import { commandHash, LocalApps } from '../../desktop/src/common/local-apps'
import { expandKnownPath, expandWinVars, findProgram, parseRegQuery, peProductName, readRegistryPath, systemRoot, type ProgramHost } from '../../desktop/src/common/programs'
import { LocalError, localTransport, notReadyWords } from '../../server/src/integrations/connections/local'
import { reasonText } from '../../server/src/integrations/connections/text'

const ASIDE = LOCAL_APP_PRESETS.find((p) => p.id === 'aside')!.spec
const EGO = LOCAL_APP_PRESETS.find((p) => p.id === 'ego-lite')!.spec
const HOME_W = 'C:\\Users\\qa'
const START = `${HOME_W}\\AppData\\Roaming\\Microsoft\\Windows\\Start Menu\\Programs`
const INIT = { jsonrpc: '2.0', id: 'i1', method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 't', version: '1' } } }

/** a Windows computer: files (path → the ProductName in its version information, '' for none), its environment, the
 * registry's Path, the Start Menu */
function winHost(o: { files?: Record<string, string>; env?: NodeJS.ProcessEnv; registry?: () => string[] | null; start?: string[] } = {}): Partial<ProgramHost> {
  const at = new Map(Object.entries(o.files ?? {}).map(([k, v]) => [k.toLowerCase(), v]))
  return {
    platform: 'win32', home: HOME_W, env: { PATHEXT: '.COM;.EXE;.BAT;.CMD', SystemRoot: 'C:\\Windows', APPDATA: `${HOME_W}\\AppData\\Roaming`, ...o.env },
    isFile: (p) => at.has(p.toLowerCase()), isExecutable: () => true, readText: () => null,
    productName: (p) => at.get(p.toLowerCase()) || null,
    registryPath: async () => (o.registry ? o.registry() : null),
    list: (d) => (d === START ? (o.start ?? []).map((name) => ({ name, dir: false })) : []),
  }
}

/** a one-shot run (the guide check's `aside --help`): prints a help without `guide` and exits */
function fakeOnce() {
  const c = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; pid: number; kill: () => boolean }
  c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.pid = 4244
  c.kill = () => true
  setTimeout(() => { c.stdout.write('Usage: aside <task>\n'); c.stdout.end(); c.stderr.end(); setTimeout(() => c.emit('exit', 0, null), 1) }, 1)
  return c
}

function fakeMcp() {
  const c = new EventEmitter() as EventEmitter & { stdin: PassThrough; stdout: PassThrough; stderr: PassThrough; pid: number; kill: () => boolean }
  c.stdin = new PassThrough(); c.stdout = new PassThrough(); c.stderr = new PassThrough(); c.pid = 4243
  c.kill = () => { setTimeout(() => c.emit('exit', null, 'SIGTERM'), 1); return true }
  let buf = ''
  c.stdin.on('data', (d: Buffer) => {
    buf += d.toString()
    let i
    while ((i = buf.indexOf('\n')) >= 0) {
      const m = JSON.parse(buf.slice(0, i)); buf = buf.slice(i + 1)
      if (m.id === undefined) continue
      const result = m.method === 'initialize' ? { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' } } : { tools: [] }
      c.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: m.id, result }) + '\n')
    }
  })
  return c
}

function manager(host: Partial<ProgramHost>, o: { searchPath?: string[]; now?: () => number; platform?: string } = {}) {
  const asked: { program: string; lines: string[] }[] = []
  const spawned: { file: string; args: readonly string[]; opts: Record<string, unknown> }[] = []
  const confirmedKeys: string[] = []
  const apps = new LocalApps({
    confirm: async (c) => { asked.push(c); return true }, confirmed: () => null, setConfirmed: (_t, _i, h) => { confirmedKeys.push(h) }, settings: () => ({}), isRoot: () => false,
    platform: o.platform ?? 'win32', programHost: host, searchPath: () => o.searchPath ?? ['C:\\Windows\\System32'], locale: () => 'en', now: o.now,
    spawn: ((file: string, args: readonly string[], opts: Record<string, unknown>) => { spawned.push({ file, args, opts }); return args.at(-1) === 'mcp' ? fakeMcp() : fakeOnce() }) as never,
    killTree: () => {}, sleep: async () => {},
  })
  let n = 0
  const call = (spec: LocalAppSpec, c: Partial<LocalCall> = {}) => apps.call('team', { callId: `k-${++n}`, turnId: null, connectionId: 'conn-k', name: 'Aside', spec, message: INIT, deadline: Date.now() + 5000, ...c })
  return { apps, asked, spawned, confirmedKeys, call }
}

// ---------------------------------------------------------------- Windows: known paths

describe('Windows: a listed app\'s own install folders, after PATH', () => {
  const CLI = `${HOME_W}\\AppData\\Local\\Aside\\CLI\\current\\aside.exe`
  test('Aside CLI in %LOCALAPPDATA%\\Aside\\CLI\\current: found, started there; the command and its confirm key stay `aside mcp`', async () => {
    const m = manager(winHost({ files: { [CLI]: 'Aside CLI' }, env: { LOCALAPPDATA: `${HOME_W}\\AppData\\Local` } }))
    const r = await m.call(ASIDE)
    expect(r.ok).toBe(true)
    expect(m.asked).toEqual([expect.objectContaining({ program: CLI, lines: ['aside mcp'] })])
    expect(m.spawned[0]).toMatchObject({ file: CLI, args: ['mcp'], opts: expect.objectContaining({ shell: false }) })
    // the key the person confirmed is the preset's own: a found full path changes neither it nor the preset match
    expect(m.confirmedKeys).toEqual([commandHash(ASIDE)])
    expect(presetOf(ASIDE)?.id).toBe('aside')
    expect(localCommandKey(ASIDE)).toBe(JSON.stringify(['mcp', 'aside', ['mcp']]))
  })
  test('Aside\'s order: %ASIDE_CLI_INSTALL_DIR% first; LOCALAPPDATA unset falls back to ~\\AppData\\Local; then ~\\.local\\bin, ~\\.aside\\bin', () => {
    const known = LOCAL_APP_PRESETS.find((p) => p.id === 'aside')!.knownPaths!.win32!
    const look = (files: Record<string, string>, env: NodeJS.ProcessEnv = {}) => findProgram('aside', [], winHost({ files, env }), { knownPaths: known, windowsProduct: 'Aside CLI' }).program
    const own = 'D:\\AsideCLI\\current\\aside.exe'
    expect(look({ [own]: 'Aside CLI', [CLI]: 'Aside CLI' }, { ASIDE_CLI_INSTALL_DIR: 'D:\\AsideCLI' })).toBe(own)
    expect(look({ [CLI]: 'Aside CLI' })).toBe(CLI)
    expect(look({ [`${HOME_W}\\.local\\bin\\aside.exe`]: 'Aside CLI' })).toBe(`${HOME_W}\\.local\\bin\\aside.exe`)
    expect(look({ [`${HOME_W}\\.aside\\bin\\aside.exe`]: 'Aside CLI' })).toBe(`${HOME_W}\\.aside\\bin\\aside.exe`)
    expect(look({})).toBeNull()
  })
  test('a variable is never a way to another place: a share, a relative value, a %, a ; or an unknown unset name skips the path', () => {
    const env = (v: string) => ({ ASIDE_CLI_INSTALL_DIR: v })
    for (const v of ['\\\\evil.example\\s', '//evil.example/s', 'relative\\dir', 'C:\\a%PATH%', 'C:\\a;C:\\b', 'C:\\a"b', 'C:\\a\nb']) {
      expect(expandWinVars('%ASIDE_CLI_INSTALL_DIR%\\current\\aside.exe', env(v), HOME_W)).toBeNull()
    }
    expect(expandWinVars('%NOT_SET%\\x.exe', {}, HOME_W)).toBeNull()
    expect(expandWinVars('%localappdata%\\x.exe', {}, HOME_W)).toBe(`${HOME_W}\\AppData\\Local\\x.exe`)
    expect(expandWinVars('%SystemRoot%\\System32', { SYSTEMROOT: 'C:\\Windows' }, HOME_W)).toBe('C:\\Windows\\System32')
    expect(expandKnownPath('~\\.aside\\bin\\aside.exe', winHost())).toBe(`${HOME_W}\\.aside\\bin\\aside.exe`)
    // SystemRoot (where reg.exe and cmd.exe are taken from) only as a local drive path
    expect(systemRoot({ SystemRoot: '\\\\evil\\s' })).toBe('C:\\Windows')
    expect(systemRoot({ SystemRoot: 'D:\\Win' })).toBe('D:\\Win')
  })
  test('a typed command (not the preset\'s exactly) never gets the known paths', async () => {
    const m = manager(winHost({ files: { [CLI]: 'Aside CLI' }, env: { LOCALAPPDATA: `${HOME_W}\\AppData\\Local` } }))
    const r = await m.call({ adapter: 'mcp', command: 'aside', args: ['mcp', '--verbose'], env: [] })
    expect(r).toMatchObject({ ok: false, cause: 'not_found' })
  })
})

// ---------------------------------------------------------------- Windows: the registry's Path

describe('Windows: PATH read again from the registry at check time', () => {
  test('a CLI installed after the app started: found on the next check, with no restart', async () => {
    let path: string[] = []
    let t = 1_000_000
    const tools = `${HOME_W}\\tools`
    const m = manager(winHost({ files: { [`${tools}\\aside.exe`]: 'Aside CLI' }, env: { USERPROFILE: HOME_W }, registry: () => path }), { now: () => t })
    expect(await m.call(ASIDE)).toMatchObject({ ok: false, cause: 'not_found' })
    // the installer adds its folder to the person's Path (as %USERPROFILE%\tools)
    path = ['C:\\Windows\\System32', '%USERPROFILE%\\tools']
    t += 5000
    const r = await m.call(ASIDE)
    expect(r.ok).toBe(true)
    expect(m.spawned[0]!.file).toBe(`${tools}\\aside.exe`)
    // the program started gets that Path too
    expect(String((m.spawned[0]!.opts.env as NodeJS.ProcessEnv).PATH)).toContain(tools)
  })
  test('reg.exe from System32 by its full path, no shell, async, both keys; its output read', async () => {
    const runs: { file: string; args: readonly string[]; opts: Record<string, unknown> }[] = []
    const out: Record<string, string> = {
      'HKLM\\SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment': '\r\nHKEY_LOCAL_MACHINE\\SYSTEM\\...\\Environment\r\n    Path    REG_EXPAND_SZ    %SystemRoot%\\system32;C:\\Program Files\\nodejs\\\r\n\r\n',
      'HKCU\\Environment': '\r\nHKEY_CURRENT_USER\\Environment\r\n    Path    REG_SZ    C:\\Users\\qa\\AppData\\Local\\Aside\\CLI;\r\n',
    }
    const run = (async (file: string, args: readonly string[], opts: Record<string, unknown>) => { runs.push({ file, args, opts }); return { code: 0, stdout: out[args[1]!] ?? '' } }) as never
    expect(await readRegistryPath({ SystemRoot: 'C:\\Windows' }, run)).toEqual(['%SystemRoot%\\system32', 'C:\\Program Files\\nodejs\\', 'C:\\Users\\qa\\AppData\\Local\\Aside\\CLI'])
    expect(runs.map((r) => r.file)).toEqual(['C:\\Windows\\System32\\reg.exe', 'C:\\Windows\\System32\\reg.exe'])
    expect(runs.map((r) => r.args[1]).sort()).toEqual(Object.keys(out).sort())
    for (const r of runs) { expect(r.args.slice(2)).toEqual(['/v', 'Path']); expect(r.opts).toMatchObject({ shell: false, windowsHide: true }) }
    expect(parseRegQuery('nothing here')).toBeNull()
    // reg.exe failed: null (the app's own PATH stays)
    expect(await readRegistryPath({}, (async () => ({ code: 1, stdout: '' })) as never)).toBeNull()
  })
})

// ---------------------------------------------------------------- Windows: the right program, never the browser

describe('Windows: an .exe by that name but another product is never started', () => {
  const BROWSER = 'C:\\Program Files\\Aside\\Application\\Aside.exe'
  test('the Aside browser\'s Aside.exe in PATH: skipped (no confirm, nothing started); the CLI after it is taken', async () => {
    const browserOnly = manager(winHost({ files: { [BROWSER]: 'Aside' } }), { searchPath: ['C:\\Program Files\\Aside\\Application'] })
    const r = await browserOnly.call(ASIDE)
    expect(r).toMatchObject({ ok: false, failure: 'start_failed', cause: 'not_found' })
    expect(r.error).toContain('aside.exe is "Aside", not Aside CLI, so it was not started')
    // the browser itself says Aside is installed: its tool is what is missing
    expect(r.appInstalled).toBe(true)
    expect(browserOnly.asked).toHaveLength(0)
    expect(browserOnly.spawned).toHaveLength(0)
    const cli = `${HOME_W}\\.local\\bin\\aside.exe`
    const both = manager(winHost({ files: { [BROWSER]: 'Aside', [cli]: 'Aside CLI' } }), { searchPath: ['C:\\Program Files\\Aside\\Application'] })
    expect((await both.call(ASIDE)).ok).toBe(true)
    expect(both.spawned[0]!.file).toBe(cli)
  })
  test('an .exe whose version information cannot be read is not taken either; a program the person typed is not checked', async () => {
    const m = manager(winHost({ files: { 'C:\\bin\\aside.exe': '' } }), { searchPath: ['C:\\bin'] })
    expect(await m.call(ASIDE)).toMatchObject({ ok: false, cause: 'not_found' })
    const typed = manager(winHost({ files: { [BROWSER]: 'Aside' } }))
    // the person's own full path: it is started (that it then exits here is the fake's doing)
    await typed.call({ adapter: 'mcp', command: BROWSER, args: ['--x'], env: [] })
    expect(typed.spawned[0]!.file).toBe(BROWSER)
  })
})

// ---------------------------------------------------------------- the app without its command-line tool

describe('the app is installed, its command-line tool is not', () => {
  test('Windows: Start Menu Aside.lnk and no CLI → appInstalled, and the server stores local_cli_missing with Aside\'s guide', async () => {
    const m = manager(winHost({ files: { 'C:\\Program Files\\Aside\\Application\\Aside.exe': 'Aside' }, start: ['Aside.lnk'] }), { searchPath: ['C:\\Program Files\\Aside\\Application'] })
    const r = await m.call(ASIDE)
    expect(r).toMatchObject({ ok: false, failure: 'start_failed', cause: 'not_found', appInstalled: true })
    expect(r.error).toContain('Aside is installed, but its command-line tool is not')
    expect(LocalResult.parse(r).appInstalled).toBe(true)
    // nothing at all: as before
    const none = await manager(winHost()).call(ASIDE)
    expect(none).toMatchObject({ cause: 'not_found' })
    expect(none.appInstalled).toBeUndefined()
  })
  test('ego lite: its shortcut, the same answer; its Windows folder is not guessed (only PATH and the registry)', async () => {
    const r = await manager(winHost({ start: ['ego lite.lnk'] })).call(EGO)
    expect(r).toMatchObject({ ok: false, cause: 'not_found', appInstalled: true })
    expect(LOCAL_APP_PRESETS.find((p) => p.id === 'ego-lite')!.knownPaths?.win32).toBeUndefined()
  })
  const relay = (r: Partial<LocalResult>) => ({ windowAlive: () => true, call: async () => ({ callId: 'x', ok: false, ...r }) }) as never
  const send = (spec: LocalAppSpec, name: string, r: Partial<LocalResult>) => localTransport({ relay: relay(r), userId: 'u', via: { windowId: 'w', turnId: null }, row: { id: 'c', name }, spec })('https://local-app.invalid/c', { method: 'POST', headers: [], body: Buffer.from(JSON.stringify(INIT)) } as never)
  test('the server: reason local_cli_missing, words that never say to download the app again, the app\'s own guide', async () => {
    const e = await send(ASIDE, 'Aside', { failure: 'start_failed', cause: 'not_found', appInstalled: true }).catch((x) => x)
    expect(e).toBeInstanceOf(LocalError)
    expect(e.reason).toBe('local_cli_missing')
    expect(e.message).toContain('https://aside.com/developers')
    expect(e.message).not.toContain('aside.com/download')
    const ego = await send(EGO, 'ego lite', { failure: 'start_failed', cause: 'not_found', appInstalled: true }).catch((x) => x)
    expect(ego.message).toContain('https://lite.ego.app/document/en/docs/ego-browser')
    // an older desktop app (no appInstalled): as before
    expect((await send(ASIDE, 'Aside', { failure: 'start_failed', cause: 'not_found' }).catch((x) => x)).reason).toBe('local_missing')
    expect(notReadyWords({ name: 'Aside', last_error: 'local_cli_missing' }, ASIDE)).toContain('command-line tool')
    expect(reasonText('local_cli_missing', 'en', undefined, 'Aside')).toBe('Aside is installed, but its command-line tool isn’t. Install the tool from Aside, then press Check again.')
    for (const L of ['ko', 'id', 'ja', 'es', 'zh'] as const) expect(reasonText('local_cli_missing', L, undefined, 'Aside')).toContain('Aside')
  })
})

// ---------------------------------------------------------------- the Mac

describe('Mac: unchanged, plus the folders the listed apps install to', () => {
  const HOME = '/Users/qa'
  const macHost = (files: string[]): Partial<ProgramHost> => {
    const at = new Set(files)
    return { platform: 'darwin', home: HOME, env: { PATH: '/usr/bin' }, isFile: (p) => at.has(p), isExecutable: (p) => at.has(p), readText: () => null }
  }
  test('PATH first, as before; no version check and no registry on the Mac', async () => {
    const m = manager({ ...macHost(['/opt/homebrew/bin/aside', `${HOME}/.aside/bin/aside`]), productName: () => { throw new Error('never on the Mac') }, registryPath: () => { throw new Error('never on the Mac') } }, { platform: 'darwin', searchPath: ['/opt/homebrew/bin', '/usr/bin'] })
    expect((await m.call(ASIDE)).ok).toBe(true)
    expect(m.spawned[0]!.file).toBe('/opt/homebrew/bin/aside')
  })
  test('Aside CLI where it puts itself (~/.aside/cli/Aside CLI.app), ego-browser in ~/.local/share/ego', async () => {
    const aside = `${HOME}/.aside/cli/Aside CLI.app/Contents/MacOS/aside`
    const m = manager(macHost([aside]), { platform: 'darwin', searchPath: ['/usr/bin'] })
    expect((await m.call(ASIDE)).ok).toBe(true)
    expect(m.spawned[0]!.file).toBe(aside)
    const ego = `${HOME}/.local/share/ego/active_version_dir/Helpers/ego-browser`
    expect(findProgram('ego-browser', ['/usr/bin'], macHost([ego]), { knownPaths: LOCAL_APP_PRESETS.find((p) => p.id === 'ego-lite')!.knownPaths!.darwin }).program).toBe(ego)
  })
  test('the app bundle without its tool: appInstalled; nothing at all: as before', async () => {
    const r = await manager(macHost(['/Applications/Aside.app/Contents/Info.plist']), { platform: 'darwin', searchPath: ['/usr/bin'] }).call(ASIDE)
    expect(r).toMatchObject({ cause: 'not_found', appInstalled: true })
    const ego = await manager(macHost([`${HOME}/Applications/ego lite.app/Contents/Info.plist`]), { platform: 'darwin', searchPath: ['/usr/bin'] }).call(EGO)
    expect(ego).toMatchObject({ cause: 'not_found', appInstalled: true })
    const none = await manager(macHost([]), { platform: 'darwin', searchPath: ['/usr/bin'] }).call(ASIDE)
    expect(none.appInstalled).toBeUndefined()
  })
})

// ---------------------------------------------------------------- an .exe's version information, read, never run

/** a VS_VERSIONINFO-style block: key, value (text or bytes), children, 32-bit aligned */
function blk(key: string, value: string | Buffer | null, children: Buffer[] = []): Buffer {
  const pad = (b: Buffer) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4)])
  const k = Buffer.from(`${key}\0`, 'utf16le')
  const v = value === null ? Buffer.alloc(0) : typeof value === 'string' ? Buffer.from(`${value}\0`, 'utf16le') : value
  const headAndKey = pad(Buffer.concat([Buffer.alloc(6), k]))
  const body = Buffer.concat([headAndKey, children.length ? pad(v) : v, ...children.map(pad)])
  body.writeUInt16LE(body.length, 0)
  body.writeUInt16LE(value === null ? 0 : typeof value === 'string' ? value.length + 1 : v.length, 2)
  body.writeUInt16LE(typeof value === 'string' ? 1 : 0, 4)
  return body
}
/** a PE32+ file with one .rsrc section holding this version information */
function peWith(product: string): Buffer {
  const info = blk('VS_VERSION_INFO', Buffer.alloc(52), [blk('StringFileInfo', null, [blk('040904b0', null, [blk('CompanyName', 'Someone'), blk('ProductName', product)])])])
  const RVA = 0x1000, RAW = 0x400
  const rsrc = Buffer.alloc(88 + info.length)
  // root → type 16 (RT_VERSION) → name 1 → language 0x409 → data
  rsrc.writeUInt16LE(1, 14); rsrc.writeUInt32LE(16, 16); rsrc.writeUInt32LE((0x80000000 | 24) >>> 0, 20)
  rsrc.writeUInt16LE(1, 24 + 14); rsrc.writeUInt32LE(1, 40); rsrc.writeUInt32LE((0x80000000 | 48) >>> 0, 44)
  rsrc.writeUInt16LE(1, 48 + 14); rsrc.writeUInt32LE(0x409, 64); rsrc.writeUInt32LE(72, 68)
  rsrc.writeUInt32LE(RVA + 88, 72); rsrc.writeUInt32LE(info.length, 76)
  info.copy(rsrc, 88)
  const file = Buffer.alloc(RAW + rsrc.length)
  file.write('MZ', 0, 'latin1'); file.writeUInt32LE(64, 0x3c)
  file.write('PE\0\0', 64, 'latin1'); file.writeUInt16LE(1, 64 + 6); file.writeUInt16LE(240, 64 + 20)
  const opt = 64 + 24
  file.writeUInt16LE(0x20b, opt); file.writeUInt32LE(16, opt + 108); file.writeUInt32LE(RVA, opt + 112 + 16); file.writeUInt32LE(rsrc.length, opt + 112 + 20)
  const sec = opt + 240
  file.write('.rsrc', sec, 'latin1'); file.writeUInt32LE(rsrc.length, sec + 8); file.writeUInt32LE(RVA, sec + 12); file.writeUInt32LE(rsrc.length, sec + 16); file.writeUInt32LE(RAW, sec + 20)
  rsrc.copy(file, RAW)
  return file
}
const reader = (b: Buffer) => (off: number, len: number) => (off >= 0 && len >= 0 && off + len <= b.length ? b.subarray(off, off + len) : null)

describe('peProductName: the ProductName from the file\'s bytes', () => {
  test('a PE file\'s version information', () => {
    expect(peProductName(reader(peWith('Aside CLI')))).toBe('Aside CLI')
    expect(peProductName(reader(peWith('Aside')))).toBe('Aside')
  })
  test('not a PE file, cut short, or offsets that point outside it: null, never a throw', () => {
    const good = peWith('Aside CLI')
    expect(peProductName(reader(Buffer.from('#!/bin/sh\necho hi\n')))).toBeNull()
    expect(peProductName(reader(good.subarray(0, 300)))).toBeNull()
    for (let i = 0; i < 200; i++) {
      const bad = Buffer.from(good)
      const at = 64 + Math.floor(Math.random() * (bad.length - 64))
      bad.writeUInt8(Math.floor(Math.random() * 256), at)
      expect(() => peProductName(reader(bad))).not.toThrow()
    }
    const lfanew = Buffer.from(good); lfanew.writeUInt32LE(0xfffffff0, 0x3c)
    expect(peProductName(reader(lfanew))).toBeNull()
  })
})
