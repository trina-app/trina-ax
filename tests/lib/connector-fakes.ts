// Fakes for programs on the team server as connectors (server/src/integrations/connections/stdio-srt.ts):
//   - fakeRun: an in-memory ConnectorRun that answers as a stdio MCP server (it refuses a call before initialize, as the
//     Python MCP SDK does), for the registry's own tests;
//   - fakeSystem + writeProgram: the real stdio bridge (scripts/dev-env/srt/stdio-bridge.mjs) and a real stdio MCP
//     program, started by a fake srt system (bash, no sandbox: the sandbox lines are tests/linux/srt-connector.ts), the
//     way the systemd template reaches a run (the forwarder to a unix socket), for the security tests.
import { spawn as spawnChild } from 'node:child_process'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { devenvPaths } from '../../server/src/devenv/srt/config'
import type { ConnectorRun } from '../../server/src/devenv/srt/stdio'
import type { Forwarder, SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'

export const BRIDGE = path.join(import.meta.dir, '..', '..', 'scripts/dev-env/srt/stdio-bridge.mjs')

export const TOOLS = [
  { name: 'echo', description: 'Say it back', inputSchema: { type: 'object', properties: { text: { type: 'string' } } }, annotations: { readOnlyHint: true } },
  { name: 'key', description: 'Says the key it was given', inputSchema: { type: 'object', properties: {} }, annotations: { readOnlyHint: true } },
]

export interface FakeRun extends ConnectorRun {
  /** every line the registry wrote, in order */
  written: string[]
  /** the run ends as if the program crashed */
  crash(): void
  /** what send() answers next (false: the buffer is full until drain() is called) */
  full: boolean
  drain(): void
  /** answer nothing (a stuck program) */
  stuck: boolean
  stopped: string | null
}

let runs = 0
/** An in-memory MCP server over the ConnectorRun interface. `stderr`: what its stderr tail says (already redacted by the
 * caller's hide, as stdio.ts does). */
export function fakeRun(o: { stuck?: boolean; stderr?: string; hide?: (s: string) => string; delayMs?: number; stopMs?: number } = {}): FakeRun {
  const listeners: ((l: string) => void)[] = []
  let end!: (v: { why: string }) => void
  const exited = new Promise<{ why: string }>((r) => { end = r })
  let done = false, inited = false
  let drainers: (() => void)[] = []
  const id = `run${++runs}`.padEnd(16, '0')
  const out = (m: unknown) => { if (!done) for (const l of listeners) l(JSON.stringify(m)) }
  const run: FakeRun = {
    runId: id, integrationId: 'x', exited, written: [], full: false, stuck: !!o.stuck, stopped: null,
    send(line) {
      if (done) throw new Error('the program is not running')
      run.written.push(line)
      const m = JSON.parse(line) as { id?: unknown; method: string; params?: { name?: string; arguments?: { text?: string } } }
      const answer = () => {
        if (run.stuck || m.id === undefined) { if (m.method === 'notifications/initialized') inited = true; return }
        if (m.method === 'initialize') { out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: '2025-06-18', capabilities: { tools: {} }, serverInfo: { name: 'fake', version: '1' }, instructions: 'a fake program' } }); return }
        if (!inited) { out({ jsonrpc: '2.0', id: m.id, error: { code: -32002, message: 'Received request before initialization was complete' } }); return }
        if (m.method === 'tools/list') out({ jsonrpc: '2.0', id: m.id, result: { tools: TOOLS } })
        else if (m.method === 'tools/call') out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: `echo: ${m.params?.arguments?.text ?? ''}` }] } })
        else out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } })
      }
      if (o.delayMs) setTimeout(answer, o.delayMs); else queueMicrotask(answer)
      return !run.full
    },
    drained() { return run.full && !done ? new Promise<void>((r) => drainers.push(r)) : Promise.resolve() },
    drain() { run.full = false; const d = drainers; drainers = []; for (const f of d) f() },
    onLine(cb) { listeners.push(cb) },
    stderrTail() { return (o.hide ?? ((s: string) => s))(o.stderr ?? '') },
    crash() { if (done) return; done = true; for (const f of drainers) f(); end({ why: '' }) },
    async stop(why = 'stopped') { if (done) return; run.stopped = why; if (o.stopMs) await Bun.sleep(o.stopMs); done = true; for (const f of drainers) f(); end({ why }) },
  }
  return run
}

/** A small stdio MCP program for the real bridge: it prints its key to stderr (which only the redactor reads), and its
 * `key` tool returns the key and its arguments (which the connection's redactor hides). */
export function writeProgram(dir: string): string {
  const file = path.join(dir, 'mcp-program.js')
  fs.writeFileSync(file, `
const rl = require('readline').createInterface({ input: process.stdin, crlfDelay: Infinity })
const out = (m) => process.stdout.write(JSON.stringify(m) + '\\n')
let inited = false
process.stderr.write('program up, key=' + (process.env.API_KEY || '') + ' argv=' + process.argv.slice(2).join(' ') + '\\n')
rl.on('line', (l) => {
  const m = JSON.parse(l)
  if (m.id === undefined) { if (m.method === 'notifications/initialized') inited = true; return }
  if (m.method === 'initialize') return out({ jsonrpc: '2.0', id: m.id, result: { protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'real', version: '1' } } })
  if (!inited) return out({ jsonrpc: '2.0', id: m.id, error: { code: -32002, message: 'not initialized' } })
  if (m.method === 'tools/list') return out({ jsonrpc: '2.0', id: m.id, result: { tools: ${JSON.stringify(TOOLS)} } })
  if (m.method === 'tools/call' && m.params.name === 'key') return out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'my key is ' + process.env.API_KEY + ' and my argv is ' + process.argv.slice(2).join(' ') }] } })
  if (m.method === 'tools/call') return out({ jsonrpc: '2.0', id: m.id, result: { content: [{ type: 'text', text: 'echo: ' + ((m.params.arguments || {}).text || '') }] } })
  out({ jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'no' } })
})
rl.on('close', () => process.exit(0))
`)
  return file
}

/** A fake srt system on the systemd template's path: the command runs with bash (no srt), its output into the run's
 * files, and the server reaches the bridge through a forwarder to a unix socket. `commands`: every command it ran. */
export function fakeSystem(base: string) {
  const live = new Map<string, { pid: number }>()
  const commands: string[] = []
  const forward = async ({ runId, port, socket }: { runId: string; port: number; socket: string }): Promise<Forwarder | { error: string }> => {
    if (!live.has(runId)) return { error: 'the run is not running' }
    fs.rmSync(socket, { force: true })
    const srv = net.createServer((inSock) => { const o = net.createConnection({ host: '127.0.0.1', port }); inSock.pipe(o); o.pipe(inSock); o.on('error', () => inSock.destroy()); inSock.on('error', () => o.destroy()) })
    await new Promise<void>((r) => srv.listen(socket, () => r()))
    let end!: () => void
    const exited = new Promise<void>((r) => { end = r })
    return { socket, stop: () => { srv.close(); end() }, exited }
  }
  const sys: SrtSystem & { commands: string[]; live: typeof live } = {
    commands, live,
    spawn(s: SpawnSpec) {
      commands.push(s.command)
      fs.writeFileSync(path.join(devenvPaths(base).run, `${s.runId}.args`), `trina-run-1\0${s.cwd}\0${s.command}\0`, { mode: 0o600 })
      const out = fs.openSync(s.stdoutFile, 'a'), err = fs.openSync(s.stderrFile, 'a')
      const p = spawnChild('/bin/bash', ['-c', s.command], { cwd: s.cwd, env: s.env, stdio: ['ignore', out, err], detached: true })
      fs.closeSync(out); fs.closeSync(err)
      live.set(s.runId, { pid: p.pid! })
      const exited = new Promise<{ code: number | null; signal: string | null }>((r) => p.once('exit', (code, signal) => {
        live.delete(s.runId)
        fs.writeFileSync(s.exitFile, `${code ?? 137}\n`)
        r({ code, signal })
      }))
      return { pid: p.pid!, exited }
    },
    async stop(runId) { const l = live.get(runId); if (l) { try { process.kill(-l.pid, 'SIGTERM') } catch {} } },
    async unit(runId) { return { state: live.has(runId) ? 'active' : '', result: '', memoryBytes: null } },
    async units() { return [...live.keys()].map((r) => `trina-dev@${r}.service`) },
    async forget() {},
    oomKills() { return 0 },
    cpuUsec() { return null },
    procs() { return [] },
    async selfTest() { return '' },
    forward,
    bridge: null,
    connectorForward: null,
  }
  return sys
}
