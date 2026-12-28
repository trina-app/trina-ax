// The local helper and MCP server of standalone mode (chrome-extension/local/, docs/decisions/
// 20261201-chrome-standalone-local-mcp.md): only our extension ids, a 0700 folder and a 0600 socket, only the browser
// frames pass from a session (never a site list, "all sites" or another run's id), each answer to the session that asked;
// and the MCP server end to end against a real helper in this process with a fake extension on its stdin/stdout.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_PROTOCOL, LOCAL_RUN_PREFIX, protocolsMeet } from '@mycel/shared/chrome-local'
import { admitFromSession, allowedCaller, runHost } from '../../chrome-extension/local/src/host'
import { clientName, LocalMcp, matchProfile, STOPPED_TEXT } from '../../chrome-extension/local/src/mcp'
import { ownInstall, pathsFor, pathsOfProgram, sysOf } from '../../chrome-extension/local/src/paths'
import { uninstall } from '../../chrome-extension/local/src/install'
import { frame, FrameReader, LineReader } from '../../chrome-extension/local/src/native-io'
import { TOOLS } from '../../chrome-extension/local/src/tools'

const DEV = CHROME_EXTENSION_IDS.dev
const STORE = CHROME_EXTENSION_IDS.chromeStore

describe('what a session may send', () => {
  const s = { calls: new Set<string>(['c1']), runs: new Set<string>([`${LOCAL_RUN_PREFIX}a`]), histories: new Set<string>() }
  const owners = { calls: new Map<string, unknown>() }
  test('a call: site lists, all sites and the side panel flags are taken out', () => {
    const out = admitFromSession({ type: 'browser.call', call: { callId: 'c2', tool: 'navigate', args: {}, sites: ['evil.com'], office: ['10.0.0.1'], anySite: true, run: { id: `${LOCAL_RUN_PREFIX}a`, title: 'Claude Code', here: true, pageSite: true } } }, s, owners)
    expect(out).toEqual({ type: 'browser.call', call: { callId: 'c2', tool: 'navigate', args: {}, run: { id: `${LOCAL_RUN_PREFIX}a`, title: 'Claude Code' } } })
  })
  test('only standalone runs, fresh call ids', () => {
    expect(admitFromSession({ type: 'browser.call', call: { callId: 'c3', run: { id: 'mcp:abc' } } }, s, owners)).toBeNull()
    expect(admitFromSession({ type: 'browser.call', call: { callId: 'c3', run: { id: '0190-chat-run' } } }, s, owners)).toBeNull()
    expect(admitFromSession({ type: 'browser.call', call: { callId: 'taken', run: { id: `${LOCAL_RUN_PREFIX}a` } } }, s, { calls: new Map([['taken', {}]]) })).toBeNull()
  })
  test('cancel and run.end only of its own; anything else is dropped', () => {
    expect(admitFromSession({ type: 'browser.cancel', callId: 'c1' }, s, owners)).toEqual({ type: 'browser.cancel', callId: 'c1' })
    expect(admitFromSession({ type: 'browser.cancel', callId: 'other' }, s, owners)).toBeNull()
    expect(admitFromSession({ type: 'run.end', runId: `${LOCAL_RUN_PREFIX}a`, close: true }, s, owners)).toEqual({ type: 'run.end', runId: `${LOCAL_RUN_PREFIX}a`, close: true })
    expect(admitFromSession({ type: 'run.end', runId: `${LOCAL_RUN_PREFIX}b` }, s, owners)).toBeNull()
    for (const type of ['hello', 'label', 'locale', 'history.access', 'local.ready', 'auth']) expect(admitFromSession({ type }, s, owners)).toBeNull()
  })
  test('callers and versions', () => {
    expect(allowedCaller(`chrome-extension://${STORE}/`, [STORE])).toBe(true)
    expect(allowedCaller(`chrome-extension://${DEV}/`, [STORE])).toBe(false)
    expect(allowedCaller(undefined, [STORE])).toBe(false)
    expect(protocolsMeet({ protocol: 2, minProtocol: 1 }, { protocol: 1, minProtocol: 1 })).toBe(true)
    expect(protocolsMeet({ protocol: 3, minProtocol: 2 }, { protocol: 1, minProtocol: 1 })).toBe(false)
  })
})

describe('framing', () => {
  test('native messages round trip; too large is not sent', () => {
    const got: unknown[] = []
    const r = new FrameReader((m) => got.push(m), () => got.push('end'))
    const f = frame({ a: 1 })!
    r.push(f.subarray(0, 3))
    r.push(Buffer.concat([f.subarray(3), frame({ b: 'é' })!]))
    expect(got).toEqual([{ a: 1 }, { b: 'é' }])
    expect(frame({ x: 'y'.repeat(1024 * 1024) })).toBeNull()
  })
  test('lines', () => {
    const got: unknown[] = []
    const r = new LineReader((m) => got.push(m), () => got.push('long'), 20)
    r.push('{"a":1}\n{"b"')
    r.push(':2}\nnot json\n')
    expect(got).toEqual([{ a: 1 }, { b: 2 }])
    // a character cut between two chunks stays whole
    const kr = Buffer.from('{"t":"café ✓ 😀"}\n', 'utf8')
    const r2got: unknown[] = []
    const r2 = new LineReader((m) => r2got.push(m), () => {})
    r2.push(kr.subarray(0, 8))
    r2.push(kr.subarray(8))
    expect(r2got).toEqual([{ t: 'café ✓ 😀' }])
    r.push('x'.repeat(30))
    expect(got.at(-1)).toBe('long')
  })
})

describe('the MCP server', () => {
  test('names and profiles', () => {
    expect(clientName({ name: 'claude-code' })).toBe('Claude Code')
    expect(clientName({ name: 'codex-mcp-client' })).toBe('Codex')
    expect(clientName({ name: 'claude-ai' })).toBe('Claude')
    expect(clientName({})).toBe('AI app')
    const list = [{ key: 'chrome/Default', name: 'Work', email: 'kim@acme.example' }, { key: 'chrome/Profile 2', name: 'Home' }]
    expect(matchProfile(list, 'work')?.key).toBe('chrome/Default')
    expect(matchProfile(list, 'kim@acme.example')?.key).toBe('chrome/Default')
    expect(matchProfile(list, 'chrome/Profile 2')?.name).toBe('Home')
    expect(matchProfile(list, 'nope')).toBeNull()
  })
  test('the tool list: browser tools with profile, the profile tools, file_upload of local paths, no preview', () => {
    const names = TOOLS.map((t) => t.name)
    for (const n of ['list_browser_profiles', 'connect_browser_profile', 'connect_all_browser_profiles', 'search_browser_history', 'navigate', 'read_page', 'computer', 'javascript_tool', 'read_network_requests', 'file_upload']) expect(names).toContain(n)
    expect(names).not.toContain('preview_start')
    // this computer's files by path, never team files (docs/decisions/20261209-chrome-local-file-upload.md)
    const up = TOOLS.find((t) => t.name === 'file_upload')!.inputSchema as { properties: Record<string, unknown>; required: string[] }
    expect(Object.keys(up.properties).sort()).toEqual(['coordinate', 'how', 'paths', 'profile', 'ref', 'tabId', 'task'])
    expect(up.required).toEqual(['paths'])
    for (const t of TOOLS) expect(t.description.startsWith('Trina AX in Chrome:')).toBe(true)
    expect((TOOLS.find((t) => t.name === 'navigate')!.inputSchema.properties as Record<string, unknown>).profile).toBeDefined()
  })
})

describe('helper and MCP server together (a fake extension)', () => {
  let home: string
  let ud: string
  const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
  const fromHost: Record<string, any>[] = []
  let exited = -1
  beforeAll(async () => {
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tch-')))
    ud = fs.mkdtempSync(path.join(os.tmpdir(), 'tch-ud-'))
    fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work', user_name: 'kim@acme.example' } } } }))
    const p = pathsFor(home)
    fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(p.devFlag, 'x')
    // the extension's storage holds the mark the helper looks for
    const store = path.join(ud, 'Default', 'Local Extension Settings', DEV)
    fs.mkdirSync(store, { recursive: true })
    fs.writeFileSync(path.join(store, '000003.log'), `...localMark${'M'.repeat(43)}...`)
    process.env.MYCEL_CHROME_DATA_DIRS = `chrome=${ud}`
    const reader = new FrameReader((m) => fromHost.push(m as Record<string, any>), () => {})
    ext.stdout.on('data', (c: Buffer) => reader.push(c))
    runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: (c) => { exited = c } })
    ext.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.10.0', mark: 'M'.repeat(43) }))
    for (let i = 0; i < 100 && !fromHost.some((m) => m.type === 'local.ready'); i++) await Bun.sleep(20)
  })
  afterAll(() => {
    ext.stdin.end()
    delete process.env.MYCEL_CHROME_DATA_DIRS
    for (const d of [home, ud]) fs.rmSync(d, { recursive: true, force: true })
  })

  test('a caller that is not ours gets nothing', () => {
    let code = -1
    runHost({ paths: pathsFor(home), origin: 'chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/', stdin: new PassThrough(), stdout: new PassThrough(), exit: (c) => { code = c } })
    expect(code).toBe(1)
  })

  test('ready, named from Local State; folder 0700, socket 0600', () => {
    const ready = fromHost.find((m) => m.type === 'local.ready')!
    expect(ready.profile).toEqual({ key: 'chrome/Default', browser: 'chrome', dir: 'Default', name: 'Work', email: 'kim@acme.example' })
    const run = pathsFor(home).run
    expect(fs.statSync(run).mode & 0o777).toBe(0o700)
    const sock = fs.readdirSync(run).filter((f) => f.endsWith('.sock'))
    expect(sock.length).toBe(1)
    expect(fs.statSync(path.join(run, sock[0]!)).mode & 0o777).toBe(0o600)
    expect(exited).toBe(-1)
  })

  test('an MCP call reaches the extension without site lists and the answer comes back to that session only', async () => {
    const mcp = new LocalMcp({ paths: pathsFor(home), env: { platform: 'darwin', home, env: { MYCEL_CHROME_DATA_DIRS: `chrome=${ud}` }, overrides: true }, ids: [DEV], callMs: 20_000 })
    await mcp.handle({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { clientInfo: { name: 'claude-code' } } })
    // a second session listens in: it must not get the first one's answer
    const other = net.connect(path.join(pathsFor(home).run, fs.readdirSync(pathsFor(home).run).find((f) => f.endsWith('.sock'))!))
    const otherLines: string[] = []
    other.on('data', (c) => otherLines.push(c.toString()))
    const answer = mcp.handle({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'navigate', arguments: { url: 'https://example.com', profile: 'Work', sites: ['x'] } } })
    let call: any
    for (let i = 0; i < 200 && !call; i++) { call = fromHost.find((m) => m.type === 'browser.call'); await Bun.sleep(20) }
    expect(call.call.tool).toBe('navigate')
    expect(call.call.args).toEqual({ url: 'https://example.com', sites: ['x'] })
    expect(call.call.sites).toBeUndefined()
    expect(call.call.anySite).toBeUndefined()
    expect(call.call.run.id.startsWith(LOCAL_RUN_PREFIX)).toBe(true)
    expect(call.call.run.title).toBe('Claude Code')
    // the popup hears which app is connected
    expect(fromHost.some((m) => m.type === 'local.clients' && m.clients.some((c: any) => c.name === 'Claude Code'))).toBe(true)
    ext.stdin.write(frame({ type: 'browser.ack', callId: call.call.callId }))
    ext.stdin.write(frame({ type: 'browser.result', result: { callId: call.call.callId, ok: true, content: [{ type: 'text', text: 'Opened example.com' }, { type: 'image', mime: 'image/png', data: 'iVBOR' }] } }))
    const r = (await answer) as any
    expect(r.result.content).toEqual([{ type: 'text', text: 'Opened example.com' }, { type: 'image', data: 'iVBOR', mimeType: 'image/png' }])
    expect(otherLines.join('')).not.toContain('Opened example.com')
    // the next call is the same turn (the extension then returns only what changed on the page; benchmark 2026-12-06)
    const second = mcp.handle({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'read_page', arguments: {} } })
    let call2: any
    for (let i = 0; i < 200 && !call2; i++) { call2 = fromHost.filter((m) => m.type === 'browser.call')[1]; await Bun.sleep(20) }
    expect(call2.call.turnId).toBe(call.call.turnId)
    expect(call2.call.callId).not.toBe(call.call.callId)
    ext.stdin.write(frame({ type: 'browser.result', result: { callId: call2.call.callId, ok: true, content: [{ type: 'text', text: 'page' }] } }))
    await second
    // a stop the person pressed: the next call says so
    ext.stdin.write(frame({ type: 'run.stopped', runId: call.call.run.id }))
    await Bun.sleep(100)
    const stopped = (await mcp.handle({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'read_page', arguments: {} } })) as any
    expect(stopped.result.content[0].text).toBe(STOPPED_TEXT)
    // an unknown profile is never swapped for another
    const wrong = (await mcp.handle({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'read_page', arguments: { profile: 'Bank' } } })) as any
    expect(wrong.result.isError).toBe(true)
    expect(wrong.result.content[0].text).toContain('No browser profile named "Bank"')
    other.destroy()
    mcp.close()
  })

  test('the extension closing its port ends the helper and removes the socket', async () => {
    ext.stdin.end()
    for (let i = 0; i < 50 && exited === -1; i++) await Bun.sleep(20)
    expect(exited).toBe(0)
    expect(fs.readdirSync(pathsFor(home).run).filter((f) => f.endsWith('.sock'))).toEqual([])
  })
})

// QA 2026-12-11: a copy of the program run from a throwaway folder (<qa>/home/.trina-chrome/bin/trina-chrome) answered
// the extension's local.setupApps and `codex mcp add` rewrote the person's real ~/.codex/config.toml to the copy's path.
// Only the person's own install (baseFor(home), or the Linux package) sets up their AI apps.
describe('local.setupApps only from the person own install', () => {
  let tmp: string
  let realHome: string
  let bin: string
  const saved: Record<string, string | undefined> = {}
  beforeAll(() => {
    tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tch-own-')))
    realHome = path.join(tmp, 'person')
    bin = path.join(tmp, 'bin')
    fs.mkdirSync(realHome, { recursive: true })
    fs.mkdirSync(bin)
    for (const n of ['codex', 'claude']) fs.writeFileSync(path.join(bin, n), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
    // the AI apps' folders and the browsers' are this test's own (nothing of this computer's is read or written)
    for (const k of ['CODEX_HOME', 'CLAUDE_CONFIG_DIR', 'MYCEL_CHROME_DATA_DIRS', 'PATH']) saved[k] = process.env[k]
    process.env.CODEX_HOME = path.join(realHome, '.codex')
    process.env.CLAUDE_CONFIG_DIR = path.join(realHome, '.claude')
    process.env.MYCEL_CHROME_DATA_DIRS = `chrome=${path.join(tmp, 'ud')}`
    process.env.PATH = bin
    // one profile with the extension and its mark, so the helper gets ready
    const ud = path.join(tmp, 'ud')
    fs.mkdirSync(ud)
    fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
    const store = path.join(ud, 'Default', 'Local Extension Settings', DEV)
    fs.mkdirSync(store, { recursive: true })
    fs.writeFileSync(path.join(store, '000003.log'), `...localMark${'Q'.repeat(43)}...`)
    fs.mkdirSync(process.env.CODEX_HOME)
    fs.writeFileSync(path.join(process.env.CODEX_HOME, 'config.toml'), `[mcp_servers.trina-chrome]\ncommand = "${pathsFor(realHome).program}"\nargs = ["mcp"]\n`)
  })
  afterAll(() => {
    for (const [k, v] of Object.entries(saved)) if (v === undefined) delete process.env[k]; else process.env[k] = v
    fs.rmSync(tmp, { recursive: true, force: true })
  })

  async function ask(p: ReturnType<typeof pathsFor>): Promise<{ apps: unknown[]; calls: string[][] }> {
    fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(p.devFlag, 'x')
    const calls: string[][] = []
    const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
    const got: Record<string, any>[] = []
    const reader = new FrameReader((m) => got.push(m as Record<string, any>), () => {})
    ext.stdout.on('data', (c: Buffer) => reader.push(c))
    runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: () => {}, install: { home: realHome, extraBin: [bin], log: () => {}, run: (file, args) => { calls.push([path.basename(file), ...args]); return true } } })
    ext.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.10.0', mark: 'Q'.repeat(43) }))
    for (let i = 0; i < 100 && !got.some((m) => m.type === 'local.ready'); i++) await Bun.sleep(20)
    expect(got.some((m) => m.type === 'local.ready')).toBe(true)
    ext.stdin.write(frame({ type: 'local.setupApps', force: true }))
    let apps: any
    for (let i = 0; i < 200 && !apps; i++) { apps = got.find((m) => m.type === 'local.apps'); await Bun.sleep(20) }
    ext.stdin.end()
    return { apps: apps?.apps, calls }
  }

  test('a copy in another folder changes nothing of the person\'s', async () => {
    const before = fs.readFileSync(path.join(process.env.CODEX_HOME!, 'config.toml'), 'utf8')
    const copy = pathsFor(path.join(tmp, 'qa', 'home'))
    const r = await ask(copy)
    expect(r.apps).toEqual([])
    expect(r.calls).toEqual([])
    expect(fs.readFileSync(path.join(process.env.CODEX_HOME!, 'config.toml'), 'utf8')).toBe(before)
    expect(fs.existsSync(copy.state)).toBe(false)
  })

  test('the person\'s own install sets their apps up with its own path', async () => {
    const own = pathsFor(realHome)
    const r = await ask(own)
    expect(r.calls).toContainEqual(['codex', 'mcp', 'add', 'trina-chrome', '--', own.program, 'mcp'])
    expect(r.calls.some((c) => c.includes(path.join(tmp, 'qa')))).toBe(false)
    expect((r.apps as { app: string; state: string }[]).find((a) => a.app === 'codex')?.state).toBe('added')
  })
})

describe('ownInstall', () => {
  test('the person\'s folder or the Linux package only', () => {
    expect(ownInstall(pathsFor('/Users/kim', 'darwin'), '/Users/kim', 'darwin')).toBe(true)
    expect(ownInstall(pathsFor('/Users/kim/w/qa/home', 'darwin'), '/Users/kim', 'darwin')).toBe(false)
    expect(ownInstall({ base: '/Users/kim/.trina-chrome/', packaged: undefined }, '/Users/kim', 'darwin')).toBe(true)
    expect(ownInstall({ base: '/home/kim/.trina-chrome', packaged: true }, '/home/other', 'linux')).toBe(true)
    // pathsOfProgram takes any <folder>/.trina-chrome/bin/trina-chrome: that alone is not the person's own
    const copy = pathsOfProgram('/Users/kim/w/qa/home/.trina-chrome/bin/trina-chrome', 'darwin', '/Users/kim')!
    expect(copy.program).toBe('/Users/kim/w/qa/home/.trina-chrome/bin/trina-chrome')
    expect(ownInstall(copy, '/Users/kim', 'darwin')).toBe(false)
    const env = { LOCALAPPDATA: 'C:\\Users\\Kim\\AppData\\Local' }
    expect(ownInstall({ base: 'c:\\users\\kim\\appdata\\local\\TRINA-CHROME' }, 'C:\\Users\\Kim', 'win32', env)).toBe(true)
    expect(ownInstall({ base: 'D:\\qa\\trina-chrome' }, 'C:\\Users\\Kim', 'win32', env)).toBe(false)
  })
})

describe('ownInstall through links, and a copy\'s uninstall', () => {
  test('a HOME given through a symlink is still the person\'s own folder', () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tch-link-')))
    try {
      const realHome = path.join(tmp, 'real')
      fs.mkdirSync(path.join(realHome, '.trina-chrome', 'bin'), { recursive: true })
      fs.symlinkSync(realHome, path.join(tmp, 'link'))
      // the program's own path comes resolved; HOME as it was set
      const p = pathsOfProgram(path.join(realHome, '.trina-chrome', 'bin', 'trina-chrome'), 'darwin', path.join(tmp, 'link'))!
      expect(ownInstall(p, path.join(tmp, 'link'), sysOf())).toBe(true)
      expect(ownInstall(p, path.join(tmp, 'other'), sysOf())).toBe(false)
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  })

  test('uninstall of a copy removes only an entry that is exactly that copy', () => {
    const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'tch-unc-')))
    try {
      const home = path.join(tmp, 'person')
      const bin = path.join(tmp, 'bin')
      fs.mkdirSync(path.join(home, '.codex'), { recursive: true })
      fs.mkdirSync(bin)
      fs.writeFileSync(path.join(bin, 'codex'), '#!/bin/sh\nexit 0\n', { mode: 0o755 })
      const real = pathsFor(home)
      fs.writeFileSync(path.join(home, '.codex', 'config.toml'), `[mcp_servers.trina-chrome]\ncommand = "${real.program}"\nargs = ["mcp"]\n`)
      const copy = pathsFor(path.join(tmp, 'qa', 'home'))
      fs.mkdirSync(copy.bin, { recursive: true })
      const calls: string[][] = []
      const d = { paths: copy, env: { platform: 'darwin' as const, home, env: { PATH: bin }, overrides: false }, ids: [DEV], home, log: () => {}, extraBin: [bin], run: (f: string, a: string[]) => { calls.push([path.basename(f), ...a]); return true } }
      uninstall(d)
      expect(calls).toEqual([])
      // the copy's own entry would go
      fs.writeFileSync(path.join(home, '.codex', 'config.toml'), `[mcp_servers.trina-chrome]\ncommand = "${copy.program}"\nargs = ["mcp"]\n`)
      fs.mkdirSync(copy.bin, { recursive: true })
      uninstall(d)
      expect(calls).toEqual([['codex', 'mcp', 'remove', 'trina-chrome']])
    } finally { fs.rmSync(tmp, { recursive: true, force: true }) }
  })
})
