// The helpers serving this computer's browser profiles, as an MCP session (or another helper) sees them: one endpoint
// each in the run folder. Mac and Linux: a Unix socket (0600 in a 0700 folder). Windows: a named pipe, whose name,
// token and helper pid are in a file of the person's own folder (`<8 hex>.json`). A pipe's name can be seen by any user
// of the computer, and once its helper is gone anyone may serve that name: so the session and the helper prove to each
// other that they know the token before anything else is sent, and the token itself never goes over the pipe
// (docs/decisions/20261203-chrome-local-pipe-handshake.md; before: docs/decisions/20261202-chrome-local-installer.md).
// Connecting gives the helper's hello line (its profile and version). An endpoint nobody answers on, or whose helper
// is gone, is left by a helper that ended without cleaning up: its file is removed (only one of this user's, in our own
// folder).
import { createHmac, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { LocalProfile } from '../../../shared/src/chrome-local'
import { LineReader } from './native-io'
import { randomHex, sysOf, type Sys } from './paths'
import { pipeOwner } from './pipe-owner'

export interface HostHello { type: 'hello'; protocol: number; minProtocol: number; version: string; extVersion: string; profile: LocalProfile | null; /** the extension's protocol (a helper of protocol 2 or later says it) */ extProtocol?: number }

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
 * to, `token` the secret both sides prove they know (Windows), `auth` 2 when the helper proves it too (a helper from
 * before 2026-12-03 only takes the token and proves nothing), `pid` the helper's process */
export interface Endpoint { id: string; address: string; token?: string; auth?: 2; pid?: number }

export const PIPE_NAME = /^\\\\\.\\pipe\\trina-chrome-[0-9a-f]{32}$/
export const TOKEN = /^[0-9a-f]{64}$/
/** the first line a session sends a helper that wants a token (at most AUTH_MAX bytes, within AUTH_MS) */
export const AUTH_MAX = 128
export const AUTH_MS = 2000
/** an older session's first line: the token itself (still taken by a helper; never sent by this version) */
export const authLine = (token: string) => `${JSON.stringify({ type: 'auth', token })}\n`

// ---------------------------------------------------------------- the handshake (auth 2)
//   session -> helper  {"type":"auth2","nonce":<32 random bytes, hex>}
//   helper -> session  {"type":"auth2","nonce":<its own>,"proof":HMAC(token, "server", both nonces)}
//   session            checks the proof; a wrong one: closed, nothing more sent
//   session -> helper  {"type":"auth2.ok","proof":HMAC(token, "client", both nonces)}
//   helper             checks it; then its hello, and the session's frames
export const NONCE = /^[0-9a-f]{64}$/
const PROOF = /^[0-9a-f]{64}$/
export function authProof(token: string, side: 'server' | 'client', clientNonce: string, serverNonce: string): string {
  return createHmac('sha256', Buffer.from(token, 'utf8')).update(`trina-chrome local ${side}\n${clientNonce}\n${serverNonce}`).digest('hex')
}
/** a proof as received equals the one expected (constant time) */
export function proofMatches(got: unknown, want: string): boolean {
  return typeof got === 'string' && PROOF.test(got) && timingSafeEqual(Buffer.from(got), Buffer.from(want))
}
export const auth2Line = (nonce: string) => `${JSON.stringify({ type: 'auth2', nonce })}\n`

/** the helper process is still there (a pid nobody runs any more: its endpoint is left over). Only a certain "no such
 * process" counts as gone: any other answer keeps the entry. */
export function pidAlive(pid: number): boolean {
  try { process.kill(pid, 0); return true } catch (e) { return (e as NodeJS.ErrnoException)?.code !== 'ESRCH' }
}

/** what a run-folder entry says about its helper (pure: tests) */
function parseEntry(raw: string): { token: string; auth?: 2; pid?: number } | null {
  if (TOKEN.test(raw)) return { token: raw }
  try {
    const o = JSON.parse(raw) as { token?: unknown; auth?: unknown; pid?: unknown }
    if (typeof o.token !== 'string' || !TOKEN.test(o.token)) return null
    return { token: o.token, ...(o.auth === 2 ? { auth: 2 as const } : {}), ...(Number.isSafeInteger(o.pid) && (o.pid as number) > 0 ? { pid: o.pid as number } : {}) }
  } catch { return null }
}

/** The helpers' endpoints in the run folder */
export function endpoints(runDir: string, sys: Sys = sysOf()): Endpoint[] {
  let names: string[]
  try { names = fs.readdirSync(runDir) } catch { return [] }
  if (sys !== 'win32') {
    // a helper started with a token (tests of the Windows handshake) leaves it next to its socket
    return names.filter((n) => /^[0-9a-f]{8,32}\.sock$/.test(n)).map((n) => {
      const f = path.join(runDir, n)
      let e: ReturnType<typeof parseEntry> = null
      try { e = parseEntry(fs.readFileSync(`${f}.token`, 'utf8')) } catch { /* none */ }
      return { id: f, address: f, ...(e ?? {}) }
    })
  }
  const out: Endpoint[] = []
  for (const n of names) {
    if (!/^[0-9a-f]{8,32}\.json$/.test(n)) continue
    const f = path.join(runDir, n)
    try {
      const st = fs.lstatSync(f)
      if (!st.isFile() || st.size > 1024) continue
      const raw = fs.readFileSync(f, 'utf8')
      const o = JSON.parse(raw) as { pipe?: unknown }
      const e = parseEntry(raw)
      if (typeof o.pipe === 'string' && PIPE_NAME.test(o.pipe) && e) out.push({ id: f, address: o.pipe, ...e })
    } catch { /* being written, or not ours */ }
  }
  return out
}

/** the endpoints' ids (files), for the callers that only need to tell them apart */
export const socketFiles = (runDir: string, sys: Sys = sysOf()) => endpoints(runDir, sys).map((e) => e.id)

/** Connect to one helper and wait for its hello (null: nobody answered, or it could not prove itself; a dead endpoint's
 * file is removed). A string is a socket file (Mac, Linux). An endpoint with a token: the handshake above; one whose
 * helper cannot prove itself (from before auth 2) is not connected to at all. */
export async function connectPeer(at: Endpoint | string, timeoutMs = 3000, sys: Sys = sysOf()): Promise<Peer | null> {
  const ep: Endpoint = typeof at === 'string' ? { id: at, address: at } : at
  if (ep.token && ep.auth !== 2) return null
  if (ep.pid && !pidAlive(ep.pid)) { removeStale(ep.id, ep.address !== ep.id); return null }
  // Windows: a pipe served by another user is never connected to (pipe-owner.ts)
  if (ep.token && (await pipeOwner(ep.address, sys)) === 'other') return null
  return open(ep, timeoutMs)
}

function open(ep: Endpoint, timeoutMs: number): Promise<Peer | null> {
  const file = ep.id
  return new Promise((resolve) => {
    let done = false
    const lines: ((m: Record<string, unknown>) => void)[] = []
    const closes: (() => void)[] = []
    let hello: HostHello | null = null
    const s = net.connect(ep.address)
    // the handshake: our nonce first; the helper's proof before anything else of ours
    const clientNonce = randomHex(32)
    let proven = !ep.token
    // a server that answered the handshake wrongly is not ours: its entry goes (the helper it names is gone)
    let stale = false
    if (ep.token) s.once('connect', () => s.write(auth2Line(clientNonce)))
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
      if (!m || typeof m !== 'object') return void (proven ? undefined : s.destroy())
      const o = m as Record<string, unknown>
      if (!proven) {
        const ok = o.type === 'auth2' && typeof o.nonce === 'string' && NONCE.test(o.nonce) && proofMatches(o.proof, authProof(ep.token!, 'server', clientNonce, o.nonce))
        if (!ok) { stale = true; return void s.destroy() }
        proven = true
        s.write(`${JSON.stringify({ type: 'auth2.ok', proof: authProof(ep.token!, 'client', clientNonce, o.nonce as string) })}\n`)
        return
      }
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
    s.on('close', () => { if (stale) removeStale(file, ep.address !== ep.id) })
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
    if (pipeFile ? st.isFile() : st.isSocket() && (typeof process.getuid !== 'function' || st.uid === process.getuid())) {
      fs.unlinkSync(file)
      if (!pipeFile) try { fs.unlinkSync(`${file}.token`) } catch { /* none */ }
    }
  } catch { /* gone already */ }
}

/** A helper starting: the entries left by helpers that are gone (their pid no longer runs, or nobody listens on the
 * socket) are removed, so no session tries them. An older helper's entry (no pid) stays until a connect finds it dead. */
export async function sweepStale(runDir: string, sys: Sys = sysOf()): Promise<void> {
  for (const ep of endpoints(runDir, sys)) {
    if (ep.pid) { if (!pidAlive(ep.pid)) removeStale(ep.id, ep.address !== ep.id); continue }
    if (sys === 'win32') continue
    // a socket: is anyone there? (connected: closed again at once, nothing said)
    await new Promise<void>((res) => {
      const s = net.connect(ep.address)
      const t = setTimeout(() => { s.destroy(); res() }, 1000)
      s.once('connect', () => { clearTimeout(t); s.destroy(); res() })
      s.once('error', (e: NodeJS.ErrnoException) => { clearTimeout(t); if (e.code === 'ECONNREFUSED' || e.code === 'ENOENT') removeStale(ep.id, false); res() })
    })
  }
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
