// The helpers serving this computer's browser profiles, as an MCP session (or another helper) sees them: one endpoint
// each in the run folder. Mac and Linux: a Unix socket (0600 in a 0700 folder). Windows: a named pipe, whose name and
// token are in a file of the person's own folder (`<8 hex>.json`); a pipe can be opened for reading by any user of the
// computer, so a session sends the token as its first line and gets nothing before (docs/decisions/
// 20261202-chrome-local-installer.md). Connecting gives the helper's hello line (its profile and version). An endpoint
// nobody answers on is left by a helper that ended without cleaning up: its file is removed (only one of this user's,
// in our own folder).
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { LocalProfile } from '../../../shared/src/chrome-local'
import { LineReader } from './native-io'
import { sysOf, type Sys } from './paths'

export interface HostHello { type: 'hello'; protocol: number; minProtocol: number; version: string; extVersion: string; profile: LocalProfile | null }

export interface Peer {
  path: string
  hello: HostHello
  send(m: unknown): void
  /** every line after the hello */
  onLine(f: (m: Record<string, unknown>) => void): void
  onClose(f: () => void): void
  close(): void
  closed: boolean
}

/** One helper's endpoint: `id` is its file in the run folder (the socket, or the pipe's file), `address` what to connect
 * to, `token` the first line it wants (Windows) */
export interface Endpoint { id: string; address: string; token?: string }

export const PIPE_NAME = /^\\\\\.\\pipe\\trina-chrome-[0-9a-f]{32}$/
export const TOKEN = /^[0-9a-f]{64}$/
/** the first line a session sends a helper that wants a token (at most AUTH_MAX bytes, within AUTH_MS) */
export const AUTH_MAX = 128
export const AUTH_MS = 2000
export const authLine = (token: string) => `${JSON.stringify({ type: 'auth', token })}\n`

/** The helpers' endpoints in the run folder */
export function endpoints(runDir: string, sys: Sys = sysOf()): Endpoint[] {
  let names: string[]
  try { names = fs.readdirSync(runDir) } catch { return [] }
  if (sys !== 'win32') {
    // a helper started with a token (tests of the Windows handshake) leaves it next to its socket
    return names.filter((n) => /^[0-9a-f]{8,32}\.sock$/.test(n)).map((n) => {
      const f = path.join(runDir, n)
      let token: string | undefined
      try { const t = fs.readFileSync(`${f}.token`, 'utf8'); if (TOKEN.test(t)) token = t } catch { /* none */ }
      return { id: f, address: f, ...(token ? { token } : {}) }
    })
  }
  const out: Endpoint[] = []
  for (const n of names) {
    if (!/^[0-9a-f]{8,32}\.json$/.test(n)) continue
    const f = path.join(runDir, n)
    try {
      const st = fs.lstatSync(f)
      if (!st.isFile() || st.size > 1024) continue
      const o = JSON.parse(fs.readFileSync(f, 'utf8')) as { pipe?: unknown; token?: unknown }
      if (typeof o.pipe === 'string' && PIPE_NAME.test(o.pipe) && typeof o.token === 'string' && TOKEN.test(o.token)) out.push({ id: f, address: o.pipe, token: o.token })
    } catch { /* being written, or not ours */ }
  }
  return out
}

/** the endpoints' ids (files), for the callers that only need to tell them apart */
export const socketFiles = (runDir: string, sys: Sys = sysOf()) => endpoints(runDir, sys).map((e) => e.id)

/** Connect to one helper and wait for its hello (null: nobody answered; a dead endpoint's file is removed). A string is
 * a socket file (Mac, Linux). */
export function connectPeer(at: Endpoint | string, timeoutMs = 3000): Promise<Peer | null> {
  const ep: Endpoint = typeof at === 'string' ? { id: at, address: at } : at
  const file = ep.id
  return new Promise((resolve) => {
    let done = false
    const lines: ((m: Record<string, unknown>) => void)[] = []
    const closes: (() => void)[] = []
    let hello: HostHello | null = null
    const s = net.connect(ep.address)
    if (ep.token) s.once('connect', () => s.write(authLine(ep.token!)))
    const finish = (p: Peer | null) => { if (!done) { done = true; clearTimeout(timer); resolve(p) } }
    const timer = setTimeout(() => { s.destroy(); finish(null) }, timeoutMs)
    const peer: Peer = {
      path: file,
      get hello() { return hello! },
      send: (m) => { if (!s.destroyed) s.write(`${JSON.stringify(m)}\n`) },
      onLine: (f) => { lines.push(f) },
      onClose: (f) => { closes.push(f) },
      close: () => s.destroy(),
      closed: false,
    }
    const reader = new LineReader((m) => {
      if (!m || typeof m !== 'object') return
      const o = m as Record<string, unknown>
      if (!hello) {
        if (o.type === 'hello') { hello = o as unknown as HostHello; finish(peer) }
        return
      }
      for (const f of lines) f(o)
    }, () => s.destroy())
    s.on('data', (c) => reader.push(c))
    s.on('error', (e: NodeJS.ErrnoException) => {
      if (!hello && (e.code === 'ECONNREFUSED' || e.code === 'ENOENT')) removeStale(file, ep.address !== ep.id)
    })
    s.on('close', () => {
      peer.closed = true
      finish(null)
      for (const f of closes) f()
    })
  })
}

function removeStale(file: string, pipeFile: boolean) {
  try {
    const st = fs.lstatSync(file)
    if (pipeFile ? st.isFile() : st.isSocket() && (typeof process.getuid !== 'function' || st.uid === process.getuid())) fs.unlinkSync(file)
  } catch { /* gone already */ }
}

/** The profiles whose extension is connected now (keys), by asking each helper once */
export async function liveProfiles(runDir: string, except?: string): Promise<Map<string, LocalProfile>> {
  const out = new Map<string, LocalProfile>()
  const peers = await Promise.all(endpoints(runDir).filter((e) => e.id !== except).map((e) => connectPeer(e, 1500)))
  for (const p of peers) {
    if (p?.hello.profile) out.set(p.hello.profile.key, p.hello.profile)
    p?.close()
  }
  return out
}
