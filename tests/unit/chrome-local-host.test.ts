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
import { pathsFor } from '../../chrome-extension/local/src/paths'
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
    expect(Object.keys(up.properties).sort()).toEqual(['coordinate', 'how', 'paths', 'profile', 'ref', 'tabId'])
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
