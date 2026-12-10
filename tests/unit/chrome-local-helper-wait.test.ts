// A helper that never learns its browser profile (Windows QA 2026-12-09: in 2 of 5 fresh runs Chrome had a second
// helper that announced its pipe but stayed unnamed) must not slow the AI app's calls: LocalMcp.pick() takes a named
// helper at once and waits for an unnamed one only when nothing else answers, once; the helper takes itself off the
// run folder when its lookup gives up; and a helper whose port closed exits (chrome-extension/local/src/mcp.ts, host.ts).
import { afterAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PassThrough } from 'node:stream'
import { CHROME_EXTENSION_IDS } from '@mycel/shared/chrome-native'
import { CHROME_LOCAL_PROTOCOL } from '@mycel/shared/chrome-local'
import { runHost } from '../../chrome-extension/local/src/host'
import { LocalMcp, NAME_WAIT_MS } from '../../chrome-extension/local/src/mcp'
import { pathsFor } from '../../chrome-extension/local/src/paths'
import { frame, FrameReader } from '../../chrome-extension/local/src/native-io'
import type { Peer } from '../../chrome-extension/local/src/peers'

const DEV = CHROME_EXTENSION_IDS.dev
const ROOT = path.join(import.meta.dir, '..', '..')
const dirs: string[] = []
const tmp = (p: string) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), p))); dirs.push(d); return d }
afterAll(() => { for (const d of dirs) fs.rmSync(d, { recursive: true, force: true }) })

const peer = (file: string, profile: { key: string; name: string } | null): Peer => ({
  path: file,
  hello: { type: 'hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: 'x', extVersion: 'x', profile: profile ? { ...profile, browser: 'chrome', dir: profile.key.split('/')[1]! } : null },
  send() {}, onLine() {}, onClose() {}, close() {}, closed: false,
})

/** a session whose helpers are these (no run folder), on a clock that moves 2 s with every look */
function session(peers: Peer[]) {
  const home = tmp('tchw-')
  let clock = 1_000_000
  const mcp = new LocalMcp({ paths: pathsFor(home), env: { platform: 'darwin', home, env: {}, overrides: true }, ids: [DEV], now: () => clock, open: async () => false })
  const map = new Map(peers.map((p) => [p.hello.profile?.key ?? `unknown/${p.path}`, p]))
  let looks = 0
  ;(mcp as unknown as { refresh: () => Promise<Map<string, Peer>> }).refresh = async () => { looks++; clock += 2000; return map }
  return { mcp, looks: () => looks }
}

describe('pick(): a named helper is never held up by an unnamed one', () => {
  test('a named helper and an unnamed one: no wait, by default or by name', async () => {
    const s = session([peer('/run/a.sock', { key: 'chrome/Default', name: 'Work' }), peer('/run/b.sock', null)])
    const t0 = Date.now()
    const r = await s.mcp.pick('')
    expect('peer' in r && r.peer.path).toBe('/run/a.sock')
    const r2 = await s.mcp.pick('work')
    expect('peer' in r2 && r2.peer.path).toBe('/run/a.sock')
    expect(s.looks()).toBe(2)
    expect(Date.now() - t0).toBeLessThan(300)
  })

  test('a profile asked for that no named helper is: the unnamed one may be it, so a bounded wait, once', async () => {
    const s = session([peer('/run/a.sock', { key: 'chrome/Default', name: 'Work' }), peer('/run/b.sock', null)])
    const r = await s.mcp.pick('Bank')
    expect('error' in r && r.error).toContain('No browser profile named "Bank"')
    const first = s.looks()
    expect(first).toBeGreaterThan(1)
    expect(first).toBeLessThanOrEqual(NAME_WAIT_MS / 2000 + 2)
    // given up on: the next call does not wait for it again
    await s.mcp.pick('Bank')
    expect(s.looks()).toBe(first + 1)
  })

  test('only an unnamed helper: one bounded wait, then never again', async () => {
    const s = session([peer('/run/b.sock', null)])
    const r = await s.mcp.pick('')
    expect('error' in r).toBe(true)
    const first = s.looks()
    expect(first).toBeGreaterThan(1)
    expect(first).toBeLessThanOrEqual(NAME_WAIT_MS / 2000 + 2)
    const t0 = Date.now()
    const r2 = await s.mcp.pick('')
    expect('error' in r2).toBe(true)
    expect(s.looks()).toBe(first + 1)
    expect(Date.now() - t0).toBeLessThan(300)
  })

  test('an unnamed helper that gets its name while the call waits is taken', async () => {
    const b = peer('/run/b.sock', null)
    const s = session([b])
    setTimeout(() => { b.hello.profile = { key: 'chrome/Profile 1', browser: 'chrome', dir: 'Profile 1', name: 'Home' } }, 700)
    const r = await s.mcp.pick('')
    expect('peer' in r && r.peer.path).toBe('/run/b.sock')
  })
})

describe('the helper: gives up on a profile it cannot find, and exits when its port closes', () => {
  function host(nameWaitMs?: number) {
    const home = tmp('tchw-h-')
    const ud = tmp('tchw-ud-')
    fs.writeFileSync(path.join(ud, 'Local State'), JSON.stringify({ profile: { info_cache: { Default: { name: 'Work' } } } }))
    const p = pathsFor(home)
    fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(p.devFlag, 'x')
    process.env.MYCEL_CHROME_DATA_DIRS = `chrome=${ud}`
    const ext = { stdin: new PassThrough(), stdout: new PassThrough() }
    const got: Record<string, any>[] = []
    const reader = new FrameReader((m) => got.push(m as Record<string, any>), () => {})
    ext.stdout.on('data', (c: Buffer) => reader.push(c))
    const st = { exited: -1 }
    runHost({ paths: p, origin: `chrome-extension://${DEV}/`, stdin: ext.stdin, stdout: ext.stdout, exit: (c) => { st.exited = c }, ...(nameWaitMs !== undefined ? { nameWaitMs } : {}) })
    const socks = () => { try { return fs.readdirSync(p.run).filter((f) => f.endsWith('.sock')) } catch { return [] } }
    return { ext, got, st, socks, p }
  }

  test('a mark nobody has: listed while it looks, then off the run folder; the port stays for the extension', async () => {
    const h = host(500)
    h.ext.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.10.0', mark: 'Q'.repeat(43) }))
    for (let i = 0; i < 100 && !h.got.some((m) => m.type === 'local.ready'); i++) await Bun.sleep(10)
    expect(h.got.find((m) => m.type === 'local.ready')!.profile).toBeNull()
    expect(h.socks().length).toBe(1)
    for (let i = 0; i < 200 && h.socks().length; i++) await Bun.sleep(10)
    expect(h.socks()).toEqual([])
    expect(h.st.exited).toBe(-1)
    // the extension's own frames still get an answer (here: how many profiles are connected)
    h.ext.stdin.write(frame({ type: 'local.profiles' }))
    for (let i = 0; i < 100 && !h.got.some((m) => m.type === 'local.profiles'); i++) await Bun.sleep(10)
    expect(h.got.some((m) => m.type === 'local.profiles')).toBe(true)
    h.ext.stdin.end()
    for (let i = 0; i < 100 && h.st.exited === -1; i++) await Bun.sleep(10)
    expect(h.st.exited).toBe(0)
    delete process.env.MYCEL_CHROME_DATA_DIRS
  })

  test('the port closing while it still looks for its profile ends it at once', async () => {
    const h = host()
    h.ext.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.10.0', mark: 'R'.repeat(43) }))
    for (let i = 0; i < 100 && !h.socks().length; i++) await Bun.sleep(10)
    expect(h.socks().length).toBe(1)
    h.ext.stdin.end()
    for (let i = 0; i < 100 && h.st.exited === -1; i++) await Bun.sleep(10)
    expect(h.st.exited).toBe(0)
    expect(h.socks()).toEqual([])
    delete process.env.MYCEL_CHROME_DATA_DIRS
  })

  test('the real program: stdin closed (the browser closed the port) and it exits, its socket gone', async () => {
    const home = tmp('tchw-p-')
    const p = pathsFor(home)
    fs.mkdirSync(p.base, { recursive: true, mode: 0o700 })
    fs.writeFileSync(p.devFlag, 'x')
    const proc = Bun.spawn(['bun', path.join(ROOT, 'chrome-extension/local/src/main.ts'), `chrome-extension://${DEV}/`], { cwd: ROOT, env: { ...process.env, HOME: home, USERPROFILE: home }, stdin: 'pipe', stdout: 'pipe', stderr: 'ignore' })
    proc.stdin.write(frame({ type: 'local.hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: 1, version: '0.10.0', mark: 'S'.repeat(43) })!)
    await proc.stdin.flush()
    const socks = () => { try { return fs.readdirSync(p.run).filter((f) => f.endsWith('.sock')) } catch { return [] } }
    for (let i = 0; i < 300 && !socks().length; i++) await Bun.sleep(10)
    expect(socks().length).toBe(1)
    const t0 = Date.now()
    await proc.stdin.end()
    const code = await Promise.race([proc.exited, Bun.sleep(5000).then(() => 'still running')])
    if (code === 'still running') proc.kill()
    expect(code).toBe(0)
    expect(Date.now() - t0).toBeLessThan(3000)
    expect(socks()).toEqual([])
  }, 20_000)
})
