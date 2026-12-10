// A program that runs as a connector on the team server (server/src/devenv/srt/stdio.ts, scripts/dev-env/srt/
// stdio-bridge.mjs; docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md PR-2): the real bridge and a small
// stdio program, started by fake systems for the three ways the server reaches a run (the systemd template through the
// forwarder, a Mac team server through the slot's port, the Docker direct path through the --pid forwarder). srt itself
// is not here: the sandbox lines run in Docker (tests/linux/srt-connector.ts) and on the office Mac (tests/macos).
import { afterAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawn as spawnChild } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { CONNECTOR_LIMITS, DENIED_NAMES, DENIED_RANGES, connectorEnv, connectorEnvReserved, connectorPaths, connectorSettings, connectorSettingsProblems, devenvPaths } from '../../server/src/devenv/srt/config'
import { CONNECTOR_MAX, ConnectorServerError, DIRECT_CONNECTOR_MAX, LineFramer, bridgeCommand, connectorCap, connectorLimits, connectorMemoryBase, connectorRunFiles, listeningPort, liveConnectorRuns, newToken, pickToStop, specProblems, startConnector, sweepConnectorRuns, type ConnectorContext, type ConnectorRun } from '../../server/src/devenv/srt/stdio'
import type { Forwarder, SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'

setDefaultTimeout(60_000)
const REPO = path.join(import.meta.dir, '..', '..')
const BRIDGE = path.join(REPO, 'scripts/dev-env/srt/stdio-bridge.mjs')
const ROOT = fs.mkdtempSync(path.join(os.tmpdir(), 'srt-stdio-'))
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }))

/** a small stdio MCP-like program: one JSON line in, one out */
const PROGRAM = path.join(ROOT, 'program.js')
fs.writeFileSync(PROGRAM, `
const rl = require('readline').createInterface({ input: process.stdin, crlfDelay: Infinity })
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
process.stderr.write('program up, key=' + (process.env.API_KEY || '') + '\\n')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.method === 'env') out({ id: m.id, result: process.env[m.params.name] ?? null })
  else if (m.method === 'argv') out({ id: m.id, result: process.argv.slice(2) })
  else if (m.method === 'big') out({ id: m.id, result: 'y'.repeat(m.params.n), got: m.params.blob ? m.params.blob.length : 0 })
  else if (m.method === 'crash') process.exit(7)
  else out({ id: m.id, result: m.params ?? null })
})
rl.on('close', () => process.exit(0))
`)

let nBase = 0
function newBase() {
  const base = path.join(ROOT, `b${++nBase}`)
  fs.mkdirSync(path.join(base, 'team', 'users', 'alice'), { recursive: true })
  return base
}

/** A fake system: the command runs with bash (no srt), its output into the run's files, in a process group of its
 * own. `way`: how the server reaches the bridge. */
/** a port nothing listens on now (the system's pick, given back at once) */
function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer()
    srv.once('error', reject)
    srv.listen({ host: '127.0.0.1', port: 0 }, () => { const p = (srv.address() as net.AddressInfo).port; srv.close(() => resolve(p)) })
  })
}

function fakeSystem(base: string, way: 'template' | 'mac' | 'direct') {
  const live = new Map<string, { pid: number; port: number | null }>()
  const stops: string[] = []
  const forward = async ({ runId, port, socket }: { runId: string; port: number; socket: string }): Promise<Forwarder | { error: string }> => {
    if (!live.has(runId)) return { error: 'the run is not running' }
    // (port-forward looks at the run's listening sockets; a test connect here would take the bridge's one connection)
    fs.rmSync(socket, { force: true })
    const srv = net.createServer((inSock) => { const out = net.createConnection({ host: '127.0.0.1', port }); inSock.pipe(out); out.pipe(inSock); out.on('error', () => inSock.destroy()); inSock.on('error', () => out.destroy()) })
    await new Promise<void>((r) => srv.listen(socket, () => r()))
    let end!: () => void
    const exited = new Promise<void>((r) => { end = r })
    return { socket, stop: () => { srv.close(); end() }, exited }
  }
  const sys: SrtSystem & { slotOf?: (runId: string) => { account: string; port: number } | null; _stops: string[]; _live: typeof live; _slotPort: number | null } = {
    _stops: stops, _live: live,
    // a Mac team server's slot: one port, the same for the next run of the slot (a program started again after a crash
    // gets it back), found free once (a random port met another listener in CI)
    _slotPort: null,
    async spawn(s: SpawnSpec) {
      let port: number | null = null
      const env = { ...s.env }
      if (way === 'mac') { port = sys._slotPort ??= await freePort(); env.TRINA_PREVIEW_PORT = String(port); env.PORT = String(port) }
      if (way === 'template') fs.writeFileSync(path.join(devenvPaths(base).run, `${s.runId}.args`), `trina-run-1\0${s.cwd}\0`, { mode: 0o600 })
      const out = fs.openSync(s.stdoutFile, 'a'), err = fs.openSync(s.stderrFile, 'a')
      const p = spawnChild('/bin/bash', ['-c', s.command], { cwd: s.cwd, env, stdio: ['ignore', out, err], detached: true })
      fs.closeSync(out); fs.closeSync(err)
      live.set(s.runId, { pid: p.pid!, port })
      const exited = new Promise<{ code: number | null; signal: string | null }>((r) => p.once('exit', (code, signal) => {
        live.delete(s.runId)
        if (way !== 'template') fs.rmSync(path.join(devenvPaths(base).run, `${s.runId}.args`), { force: true })
        fs.writeFileSync(s.exitFile, `${code ?? 137}\n`)
        r({ code, signal })
      }))
      return { pid: p.pid!, exited }
    },
    async stop(runId) { stops.push(runId); const l = live.get(runId); if (l) { try { process.kill(-l.pid, 'SIGTERM') } catch {} } },
    async unit(runId) { return { state: live.has(runId) ? 'active' : '', result: '', memoryBytes: null } },
    async units() { return [...live.keys()].map((r) => `trina-dev@${r}.service`) },
    async forget() {},
    oomKills() { return 0 },
    cpuUsec() { return null },
    procs() { return [] },
    async selfTest() { return '' },
    forward: way === 'template' ? forward : null,
    bridge: null,
    connectorForward: way === 'direct' ? forward : null,
  }
  if (way === 'mac') sys.slotOf = (runId) => { const l = live.get(runId); return l?.port ? { account: '_axdev1', port: l.port } : null }
  return sys
}

const SECRET = `sk-test-${crypto.randomBytes(8).toString('hex')}`
function ctxOf(base: string, system: SrtSystem, platform: 'linux' | 'darwin' = 'linux'): ConnectorContext {
  return { base, id: 'mycel', teamRoot: path.join(base, 'team'), system, platform, denyHosts: ['team.example.com'], denyAddrs: ['203.0.113.7'],
    hide: (s) => s.split(SECRET).join('[hidden]'), bridge: { node: process.execPath, script: BRIDGE }, startMs: 20_000 }
}

/** one request and its answer */
function call(run: ConnectorRun, method: string, params?: unknown): Promise<{ id: number; result: unknown; got?: number }> {
  const id = Math.floor(Math.random() * 1e9)
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error(`no answer to ${method}`)), 15_000)
    run.onLine((l) => { const m = JSON.parse(l); if (m.id === id) { clearTimeout(t); resolve(m) } })
    run.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
  })
}

const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }

for (const way of ['template', 'mac', 'direct'] as const) {
  describe(`a connector program through the ${way} path`, () => {
    test('handshake, the program\'s own values over the connection, 1 MB lines both ways, stop', async () => {
      const base = newBase()
      const sys = fakeSystem(base, way)
      const run = await startConnector(ctxOf(base, sys, way === 'mac' ? 'darwin' : 'linux'), { integrationId: 'conn-1', command: process.execPath, args: [PROGRAM, 'it\'s $HOME `x` ; |', '--flag=a b'], env: { API_KEY: SECRET, OTHER: 'v' } })
      const files = connectorRunFiles(base, 'conn-1', run.runId)
      expect(liveConnectorRuns().has(run.runId)).toBe(true)
      // the values reach the program's environment, never an argv or a file the server wrote
      expect((await call(run, 'env', { name: 'API_KEY' })).result).toBe(SECRET)
      expect((await call(run, 'env', { name: 'HOME' })).result).toBe(connectorPaths(base, 'conn-1').home)
      for (const f of [files.settings, files.state]) expect(fs.readFileSync(f, 'utf8')).not.toContain(SECRET)
      // the arguments are words, shell syntax and all
      expect((await call(run, 'argv')).result).toEqual(['it\'s $HOME `x` ; |', '--flag=a b'])
      // 1 MB each way in one line
      const big = await call(run, 'big', { n: 1 << 20, blob: 'z'.repeat(1 << 20) })
      expect((big.result as string).length).toBe(1 << 20)
      expect(big.got).toBe(1 << 20)
      // the arguments file (systemd) is gone once the program is up
      expect(fs.existsSync(files.args)).toBe(false)
      // the raw stderr: 0600, read only through the redactor
      expect(fs.statSync(files.stderr).mode & 0o777).toBe(0o600)
      expect(fs.statSync(files.stdout).mode & 0o777).toBe(0o600)
      for (let i = 0; i < 50 && !run.stderrTail().includes('program up'); i++) await Bun.sleep(100)
      expect(run.stderrTail()).toContain('program up, key=[hidden]')
      expect(run.stderrTail()).not.toContain(SECRET)
      const pid = [...sys._live.values()][0]!.pid
      await run.stop()
      expect((await run.exited).why).toBe('stopped')
      await Bun.sleep(300)
      expect(alive(pid)).toBe(false)
      // the run's files go when it ends; the tail stays as it was kept, redacted
      for (const f of [files.settings, files.args, files.state, files.stdout, files.stderr, files.exit, files.socket]) expect(fs.existsSync(f)).toBe(false)
      expect(fs.existsSync(path.join(devenvPaths(base).runTmp, run.runId))).toBe(false)
      expect(run.stderrTail()).toContain('[hidden]')
      expect(run.stderrTail()).not.toContain(SECRET)
      expect(liveConnectorRuns().has(run.runId)).toBe(false)
      // the home stays (caches, logins); Remove deletes it (PR-3)
      expect(fs.existsSync(connectorPaths(base, 'conn-1').home)).toBe(true)
      expect(() => run.send('{}')).toThrow()
    })

    test('a crash ends the run and its files; the next call starts it again (the caller)', async () => {
      const base = newBase()
      const sys = fakeSystem(base, way)
      const run = await startConnector(ctxOf(base, sys, way === 'mac' ? 'darwin' : 'linux'), { integrationId: 'conn-2', command: process.execPath, args: [PROGRAM], env: {} })
      const files = connectorRunFiles(base, 'conn-2', run.runId)
      run.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'crash' }))
      const r = await Promise.race([run.exited, Bun.sleep(15_000).then(() => ({ why: 'timeout' }))])
      expect(r.why).toBe('')
      for (const f of [files.settings, files.state, files.stderr]) expect(fs.existsSync(f)).toBe(false)
      const again = await startConnector(ctxOf(base, sys, way === 'mac' ? 'darwin' : 'linux'), { integrationId: 'conn-2', command: process.execPath, args: [PROGRAM], env: {} })
      expect(again.runId).not.toBe(run.runId)
      expect((await call(again, 'echo', { a: 1 })).result).toEqual({ a: 1 })
      await again.stop()
    })
  })
}

describe('a restart that meets its port still held (CI 2026-12-07: EADDRINUSE on the Mac path\'s restart)', () => {
  test('the slot port is held when the program starts again: the bridge waits for it, and the start succeeds', async () => {
    const base = newBase()
    const sys = fakeSystem(base, 'mac')
    const ctx = ctxOf(base, sys, 'darwin')
    const run = await startConnector(ctx, { integrationId: 'conn-race', command: process.execPath, args: [PROGRAM], env: {} })
    const port = sys.slotOf!(run.runId)!.port
    run.send(JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'crash' }))
    expect((await Promise.race([run.exited, Bun.sleep(15_000).then(() => ({ why: 'timeout' }))])).why).toBe('')
    // something still holds the slot's port (what ended there, for a moment): held for 1.5 s while the program restarts
    const holder = net.createServer()
    await new Promise<void>((r) => holder.listen({ host: '127.0.0.1', port }, () => r()))
    const released = Bun.sleep(1500).then(() => new Promise<void>((r) => holder.close(() => r())))
    const t0 = Date.now()
    const again = await startConnector(ctx, { integrationId: 'conn-race', command: process.execPath, args: [PROGRAM], env: {} })
    await released
    // it started on the same port, after the holder let go, and it works
    expect(sys.slotOf!(again.runId)!.port).toBe(port)
    expect(Date.now() - t0).toBeGreaterThanOrEqual(1400)
    expect((await call(again, 'echo', { a: 1 })).result).toEqual({ a: 1 })
    await again.stop()
  })
  test('the bridge by itself: a fixed port in use is waited for; given up after the wait with the real reason; --port any never waits', async () => {
    const { listenWaiting } = await import(BRIDGE) as { listenWaiting(s: net.Server, port: number, fail: (e: Error) => void, waitMs?: number): void }
    const port = await freePort()
    const holder = net.createServer()
    await new Promise<void>((r) => holder.listen({ host: '127.0.0.1', port }, () => r()))
    // held past the wait: it fails with EADDRINUSE
    const failed = await new Promise<string>((resolve) => { const s = net.createServer(); listenWaiting(s, port, (e) => resolve((e as NodeJS.ErrnoException).code ?? e.message), 300); s.once('listening', () => { s.close(); resolve('listened') }) })
    expect(failed).toBe('EADDRINUSE')
    // let go during the wait: it listens
    setTimeout(() => holder.close(), 300)
    const s2 = net.createServer()
    const got = await new Promise<string>((resolve) => { listenWaiting(s2, port, (e) => resolve(e.message), 5000); s2.once('listening', () => resolve('listened')) })
    expect(got).toBe('listened')
    s2.close()
  })
})

describe('the bridge', () => {
  /** the bridge by itself on a port, with the hash of `token` */
  async function bridgeOn(hash: string, args: string[] = [process.execPath, PROGRAM]) {
    // --port any: the bridge picks a free port and names it (a fixed random port met another listener in CI)
    const p = spawnChild(process.execPath, [BRIDGE, '--port', 'any', '--token-sha256', hash, '--', ...args], { stdio: ['ignore', 'ignore', 'pipe'] })
    let err = ''
    p.stderr!.on('data', (d) => { err += d })
    const code = new Promise<number | null>((r) => p.once('exit', (c) => r(c)))
    for (let i = 0; i < 100 && !err.includes('listening'); i++) await Bun.sleep(50)
    return { port: listeningPort(err) ?? 0, code, err: () => err, pid: p.pid! }
  }
  const connect = (port: number) => new Promise<net.Socket>((resolve, reject) => { const s = net.createConnection({ host: '127.0.0.1', port }); s.once('connect', () => resolve(s)); s.once('error', reject) })
  const closed = (s: net.Socket) => new Promise<string>((r) => { let got = ''; s.on('data', (d) => { got += d }); s.once('close', () => r(got)); s.on('error', () => {}) })

  test('a wrong token closes the connection and the bridge exits; nothing else is accepted', async () => {
    const a = newToken(), b = newToken()
    const br = await bridgeOn(a.hash)
    const s = await connect(br.port)
    const gone = closed(s)
    s.write(`${b.token}\n{"env":{}}\n`)
    expect(await gone).toBe('')
    expect(await br.code).toBe(3)
    expect(br.err()).toContain('wrong token')
    // the bridge is gone: no second try
    await expect(connect(br.port)).rejects.toThrow()
  })

  test('one connection only: a second one is refused while the first holds it', async () => {
    const a = newToken()
    const br = await bridgeOn(a.hash)
    const s1 = await connect(br.port)
    await Bun.sleep(100)
    const second = await connect(br.port).then((s) => closed(s).then(() => 'closed'), () => 'refused')
    expect(['refused', 'closed']).toContain(second)
    s1.write(`${a.token}\n{"env":{}}\n`)
    const first = await new Promise<string>((r) => s1.once('data', (d) => r(String(d))))
    expect(first).toContain('"started"')
    s1.end()
    expect(await br.code).toBe(0)
  })

  test('the runner\'s names are refused in the program\'s own values; a missing program says why', async () => {
    const a = newToken()
    const br = await bridgeOn(a.hash)
    const s = await connect(br.port)
    const got = closed(s)
    s.write(`${a.token}\n{"env":{"PATH":"/tmp/evil"}}\n`)
    expect(await got).toContain('the runner sets PATH')
    expect(await br.code).toBe(3)
    const c = newToken()
    const br2 = await bridgeOn(c.hash, ['/nonexistent/program'])
    const s2 = await connect(br2.port)
    const got2 = closed(s2)
    s2.write(`${c.token}\n{"env":{}}\n`)
    expect(await got2).toContain('cannot start /nonexistent/program')
    expect(await br2.code).toBe(127)
  })

  test('no connection in time, a bad argv: the bridge exits', async () => {
    const r = Bun.spawnSync([process.execPath, BRIDGE, '--port', '80', '--token-sha256', 'x', '--', 'a'])
    expect(r.exitCode).toBe(2)
    const r2 = Bun.spawnSync([process.execPath, BRIDGE, '--port', '40000', '--token-sha256', newToken().hash])
    expect(r2.exitCode).toBe(2)
  })

  test('the bridge\'s list of the runner\'s names is the server\'s', async () => {
    const mod = await import(BRIDGE) as { reserved(n: string): boolean }
    for (const n of ['HOME', 'TMPDIR', 'PATH', 'SHELL', 'NODE_OPTIONS', 'LD_PRELOAD', 'DYLD_INSERT_LIBRARIES', 'HTTPS_PROXY', 'https_proxy', 'ALL_PROXY', 'NO_PROXY', 'no_proxy', 'API_KEY', 'GITHUB_TOKEN', 'PROXYCHAINS', 'NODE_ENV']) {
      expect(mod.reserved(n)).toBe(connectorEnvReserved(n))
    }
    expect(connectorEnvReserved('API_KEY')).toBe(false)
    expect(connectorEnvReserved('https_proxy')).toBe(true)
  })
})

describe('the parts', () => {
  test('the command: the bridge, then each word quoted; no secret, the token\'s hash only', () => {
    const { token, hash } = newToken()
    const c = bridgeCommand({ port: 23456, hash, command: 'npx', args: ['-y', "@x/y'; rm -rf / #"] })
    expect(c).toBe(`exec '/opt/trina/node/bin/node' '/opt/trina/devenv/stdio-bridge.mjs' --port 23456 --token-sha256 ${hash} -- 'npx' '-y' '@x/y'\\''; rm -rf / #'`)
    expect(c).not.toContain(token)
    expect(bridgeCommand({ port: 'env', hash, command: 'uvx', args: [] })).toContain('--port env')
    expect(bridgeCommand({ port: 'any', hash, command: 'uvx', args: [] })).toContain('--port any')
    // the port from the bridge's own line only: the first one, a whole line, a real port
    expect(listeningPort('srt: x\nstdio-bridge: listening on 127.0.0.1:41234\nstdio-bridge: listening on 127.0.0.1:1\n')).toBe(41234)
    expect(listeningPort('x stdio-bridge: listening on 127.0.0.1:41234')).toBeNull()
    expect(listeningPort('stdio-bridge: listening on 127.0.0.1:0\n')).toBeNull()
    expect(listeningPort('stdio-bridge: listening on 127.0.0.1:70000\n')).toBeNull()
    expect(() => bridgeCommand({ port: 1, hash, command: 'a', args: ['x\0y'] })).toThrow()
  })

  test('line framing: split across chunks, many in one chunk, too long refused', () => {
    const got: string[] = []
    const f = new LineFramer((l) => got.push(l), 1024)
    f.push(Buffer.from('{"a":1}\n{"b"'))
    f.push(Buffer.from(':2}\r\n\n{"c":3}\n'))
    expect(got).toEqual(['{"a":1}', '{"b":2}', '{"c":3}'])
    expect(() => f.push(Buffer.alloc(2000, 120))).toThrow(/longer than/)
    const g = new LineFramer(() => {}, 10)
    g.push(Buffer.from('12345'))
    expect(() => g.push(Buffer.from('678901\n'))).toThrow(/longer than/)
  })

  test('a spec with a reserved name, a NUL or a bad id is refused before anything is made', () => {
    expect(specProblems({ integrationId: 'ok-1', command: 'npx', args: [], env: { API_KEY: 'x' } })).toEqual([])
    expect(specProblems({ integrationId: '../x', command: 'npx', args: [], env: {} }).join()).toContain('safe connection id')
    expect(specProblems({ integrationId: 'a', command: 'npx', args: [], env: { PATH: '/x', NODE_OPTIONS: '--require x', LD_PRELOAD: 'x', http_proxy: 'x' } })).toHaveLength(4)
    expect(specProblems({ integrationId: 'a', command: 'npx', args: ['a\0b'], env: {} }).join()).toContain('NUL')
  })

  test('the budget: 25 % of the slice in 768 MB programs, at most 6, 2 on the direct path; none fits: 0', () => {
    const GiB = 1024 ** 3
    expect(connectorCap({ memoryBytes: 3 * GiB })).toBe(1)
    expect(connectorCap({ memoryBytes: 6 * GiB })).toBe(2)
    expect(connectorCap({ memoryBytes: 8 * GiB })).toBe(2)
    expect(connectorCap({ memoryBytes: 64 * GiB })).toBe(CONNECTOR_MAX)
    // a server too small for one program within the budget: 0 (the registry still runs one, a second waits for it)
    expect(connectorCap({ memoryBytes: 2 * GiB })).toBe(0)
    expect(connectorCap({ memoryBytes: 512 * 1024 ** 2 })).toBe(0)
    expect(connectorCap({ memoryBytes: null })).toBe(1)
    expect(connectorCap({ memoryBytes: 16 * GiB, direct: true })).toBe(DIRECT_CONNECTOR_MAX)
    expect(connectorCap({ memoryBytes: 4 * GiB, perProgramMiB: 512 })).toBe(2)
    expect(connectorLimits()).toEqual(CONNECTOR_LIMITS)
    // the whole run (srt, the bridge, npx's node and the server's node) fits: an idle probe run used ~216 MiB
    expect(CONNECTOR_LIMITS).toMatchObject({ memoryMiB: 768, pids: 128, cpus: 0.5 })
    expect(connectorLimits(100000).memoryMiB).toBe(4096)
    // the slice's MemoryMax when there is one, else the machine's
    const cg = path.join(ROOT, 'cg')
    fs.mkdirSync(path.join(cg, 'mycel.slice', 'mycel-devenv.slice'), { recursive: true })
    fs.writeFileSync(path.join(cg, 'mycel.slice', 'mycel-devenv.slice', 'memory.max'), String(3 * GiB))
    expect(connectorMemoryBase({ id: 'mycel', direct: false, cgroupRoot: cg, total: 99 })).toBe(3 * GiB)
    fs.writeFileSync(path.join(cg, 'mycel.slice', 'mycel-devenv.slice', 'memory.max'), 'max')
    expect(connectorMemoryBase({ id: 'mycel', direct: false, cgroupRoot: cg, total: 99 })).toBe(99)
  })

  test('at the cap: the least recently used program with no call in flight goes; with every one busy the start waits', () => {
    expect(pickToStop([{ key: 'a', lastUsed: 1, inFlight: 0 }], 2)).toEqual({ stop: null })
    expect(pickToStop([{ key: 'a', lastUsed: 5, inFlight: 0 }, { key: 'b', lastUsed: 1, inFlight: 2 }, { key: 'c', lastUsed: 3, inFlight: 0 }], 3)).toEqual({ stop: 'c' })
    expect(pickToStop([{ key: 'a', lastUsed: 5, inFlight: 1 }, { key: 'b', lastUsed: 1, inFlight: 1 }], 2)).toEqual({ refuse: 'too many programs are working; try again in a minute' })
  })

  test('the connector profile: only its home and temp folder, no team folder, Full internet with the deny lists', () => {
    const base = '/var/lib/mycel', teamRoot = `${base}/team`
    for (const platform of ['linux', 'darwin'] as const) {
      const i = { base, id: 'mycel', teamRoot, integrationId: 'conn-1', runId: 'abcdefghij012345', denyHosts: ['Team.Example.com'], denyAddrs: ['203.0.113.7'], serverPaths: ['/etc/mycel/secret'], platform }
      const s = connectorSettings(i)
      const home = `${base}/devenv/connectors/conn-1/home`, tmp = `${base}/devenv/rt/abcdefghij012345`
      expect(s.filesystem.allowWrite).toEqual([home, tmp])
      expect(s.filesystem.denyRead).toContain(base)
      expect(s.filesystem.denyRead).toContain('/')
      expect(s.filesystem.allowRead.filter((r) => r.startsWith(base))).toEqual([home, tmp])
      expect(s.network.strictAllowlist).toBe(false)
      expect(s.network.allowLocalBinding).toBe(platform === 'linux')
      for (const r of DENIED_RANGES) expect(s.network.deniedResolvedAddresses).toContain(r)
      for (const d of DENIED_NAMES) expect(s.network.deniedDomains).toContain(d)
      expect(s.network.deniedDomains).toContain('team.example.com')
      expect(s.network.deniedResolvedAddresses).toContain('203.0.113.7')
      expect(connectorSettingsProblems(s, i)).toEqual([])
      // a builder bug fails closed
      const wider = { ...s, filesystem: { ...s.filesystem, allowRead: [...s.filesystem.allowRead, `${teamRoot}/shared`], allowWrite: [...s.filesystem.allowWrite, `${base}/devenv/home/alice`] } }
      expect(connectorSettingsProblems(wider, i).join('\n')).toMatch(/may not read.*team\/shared[\s\S]*may not write.*home\/alice/)
      const open = { ...s, network: { ...s.network, deniedResolvedAddresses: ['10.0.0.0/8'] } }
      expect(connectorSettingsProblems(open, i).join()).toContain('169.254.0.0/16')
      const noBase = { ...s, filesystem: { ...s.filesystem, denyRead: s.filesystem.denyRead.filter((d) => d !== base) } }
      expect(connectorSettingsProblems(noBase, i).join()).toContain('base folder is not hidden')
    }
    const env = connectorEnv({ base, integrationId: 'conn-1', runId: 'abcdefghij012345', platform: 'linux', boxPython: null })
    expect(env.HOME).toBe(`${base}/devenv/connectors/conn-1/home`)
    expect(env.TMPDIR).toBe(`${base}/devenv/rt/abcdefghij012345`)
    // uv and uvx after node and Python, as in a run (a pasted `uvx pkg`)
    expect(env.PATH).toBe('/opt/trina/node/bin:/opt/trina/uv:/usr/local/bin:/usr/bin:/bin')
    expect(connectorEnv({ base, integrationId: 'conn-1', runId: 'abcdefghij012345', platform: 'linux', boxPython: '/opt/trina/python/x/bin' }).PATH).toBe('/opt/trina/node/bin:/opt/trina/python/x/bin:/opt/trina/uv:/usr/local/bin:/usr/bin:/bin')
    expect(connectorEnv({ base, integrationId: 'conn-1', runId: 'abcdefghij012345', platform: 'darwin', boxPython: null }).PATH.split(':').slice(0, 3)).toEqual(['/opt/trina/node/bin', '/opt/trina/python3/bin', '/opt/trina/uv'])
    expect(Object.keys(env).some((k) => connectorEnvReserved(k) && !['HOME', 'TMPDIR', 'PATH', 'SHELL', 'CLAUDE_CODE_TMPDIR', 'NODE_USE_ENV_PROXY'].includes(k))).toBe(false)
  })

  test('the start-up sweep stops what an earlier server left and removes its files; a live run stays', async () => {
    const base = newBase()
    const sys = fakeSystem(base, 'template')
    const run = devenvPaths(base).run
    fs.mkdirSync(run, { recursive: true })
    const old = 'oldrun0000000001', keep = 'liverun000000002'
    for (const r of [old, keep]) {
      const f = connectorRunFiles(base, 'conn-9', r)
      fs.mkdirSync(path.dirname(f.stderr), { recursive: true })
      for (const p of [f.settings, f.args, f.state, f.stderr, f.stdout, f.exit]) fs.writeFileSync(p, r === old ? `{"runId":"${r}","integrationId":"conn-9"}` : '{}')
      fs.mkdirSync(path.join(devenvPaths(base).runTmp, r), { recursive: true })
    }
    // an output file with no record at all (a crash between the spawn and the record)
    fs.writeFileSync(path.join(connectorPaths(base, 'conn-9').run, 'strayrun00000003.err'), 'x')
    const stopped = await sweepConnectorRuns(base, sys, new Set([keep]))
    expect(stopped).toEqual([old])
    expect(sys._stops).toEqual([old])
    for (const p of Object.values(connectorRunFiles(base, 'conn-9', old))) expect(fs.existsSync(p)).toBe(false)
    expect(fs.existsSync(path.join(devenvPaths(base).runTmp, old))).toBe(false)
    expect(fs.existsSync(path.join(connectorPaths(base, 'conn-9').run, 'strayrun00000003.err'))).toBe(false)
    expect(fs.existsSync(connectorRunFiles(base, 'conn-9', keep).state)).toBe(true)
    expect(fs.existsSync(connectorRunFiles(base, 'conn-9', keep).stderr)).toBe(true)
  })

  test('the direct path: once the run\'s first process is reaped, its pid is never forwarded to (review N1 of #1157)', async () => {
    const base = newBase()
    const sys = fakeSystem(base, 'direct')
    // the run's first process is reaped at once, while the rest of the run (here: the bridge) is still being killed:
    // its pid may be another process of the account by now
    const spawn = sys.spawn.bind(sys)
    let forwards = 0
    const fwd = sys.connectorForward!
    sys.connectorForward = async (o) => { forwards++; return fwd(o) }
    sys.spawn = async (s: SpawnSpec) => ({ ...(await spawn(s)), rootExited: Promise.resolve() })
    await expect(startConnector({ ...ctxOf(base, sys), startMs: 5000 }, { integrationId: 'conn-n1', command: process.execPath, args: [PROGRAM], env: { API_KEY: SECRET } })).rejects.toThrow(/cannot reach the program's bridge: the run ended/)
    expect(forwards).toBe(0)
    expect(fs.readdirSync(devenvPaths(base).run)).toEqual([])
    // reaped while the forwarder starts: the forwarder is stopped and nothing is sent
    const base2 = newBase()
    const sys2 = fakeSystem(base2, 'direct')
    const spawn2 = sys2.spawn.bind(sys2)
    let reap!: () => void
    const reaped = new Promise<void>((r) => { reap = r })
    const fwd2 = sys2.connectorForward!
    let stopped = 0
    sys2.connectorForward = async (o) => { const f = await fwd2(o); reap(); await Bun.sleep(10); return 'error' in f ? f : { ...f, stop: () => { stopped++; f.stop() } } }
    sys2.spawn = async (s: SpawnSpec) => ({ ...(await spawn2(s)), rootExited: reaped })
    await expect(startConnector({ ...ctxOf(base2, sys2), startMs: 5000 }, { integrationId: 'conn-n1b', command: process.execPath, args: [PROGRAM], env: { API_KEY: SECRET } })).rejects.toThrow(/cannot reach the program's bridge: the run ended/)
    expect(stopped).toBe(1)
  })

  test('a forwarder the server cannot run (QA 2026-12-06: exit 126 in a run unit) fails at once with its reason, as the server\'s setup', async () => {
    const base = newBase()
    const sys = fakeSystem(base, 'template')
    let tries = 0
    sys.forward = async () => { tries++; return { error: "a run unit cannot run /opt/trina/devenv/mycel-sandbox (exit 126: env: 'x': Permission denied): run install-srt.sh again", server: true as const } }
    const t0 = Date.now()
    const e = await startConnector({ ...ctxOf(base, sys), startMs: 20_000 }, { integrationId: 'conn-fwd', command: process.execPath, args: [PROGRAM], env: {} }).catch((x) => x)
    expect(e).toBeInstanceOf(ConnectorServerError)
    expect(e.message).toContain('Permission denied')
    expect(e.message).toContain('install-srt.sh')
    // once, not again and again until the deadline
    expect(tries).toBe(1)
    expect(Date.now() - t0).toBeLessThan(10_000)
    expect(fs.readdirSync(devenvPaths(base).run)).toEqual([])
    // no forwarder at all is the server's too
    const sys2 = fakeSystem(base, 'template')
    sys2.forward = null
    await expect(startConnector({ ...ctxOf(base, sys2), startMs: 5000 }, { integrationId: 'conn-fwd2', command: process.execPath, args: [PROGRAM], env: {} })).rejects.toBeInstanceOf(ConnectorServerError)
  })

  test('a start that cannot reach the bridge leaves nothing behind', async () => {
    const base = newBase()
    const sys = fakeSystem(base, 'template')
    sys.forward = async () => ({ error: 'nothing listens on this port in the run' })
    const ctx = { ...ctxOf(base, sys), startMs: 3000 }
    await expect(startConnector(ctx, { integrationId: 'conn-x', command: process.execPath, args: [PROGRAM], env: { API_KEY: SECRET } })).rejects.toThrow(/cannot reach the program's bridge/)
    expect(fs.readdirSync(devenvPaths(base).run)).toEqual([])
    expect(fs.readdirSync(connectorPaths(base, 'conn-x').run)).toEqual([])
    expect(Object.keys(sys._live)).toEqual([])
  })
})
