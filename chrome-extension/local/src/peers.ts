// The helpers serving this computer's browser profiles, as an MCP session (or another helper) sees them: one socket each
// in ~/.trina-chrome/run. Connecting gives the helper's hello line (its profile and version). A socket file nobody
// answers on is left by a helper that ended without cleaning up: it is removed (only a socket of this user's, in our
// own folder).
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import type { LocalProfile } from '../../../shared/src/chrome-local'
import { LineReader } from './native-io'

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

export function socketFiles(runDir: string): string[] {
  try {
    return fs.readdirSync(runDir).filter((n) => /^[0-9a-f]{8,32}\.sock$/.test(n)).map((n) => path.join(runDir, n))
  } catch {
    return []
  }
}

/** Connect to one helper and wait for its hello (null: nobody answered; a dead socket file is removed) */
export function connectPeer(file: string, timeoutMs = 3000): Promise<Peer | null> {
  return new Promise((resolve) => {
    let done = false
    const lines: ((m: Record<string, unknown>) => void)[] = []
    const closes: (() => void)[] = []
    let hello: HostHello | null = null
    const s = net.connect(file)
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
      if (!hello && (e.code === 'ECONNREFUSED' || e.code === 'ENOENT')) removeStale(file)
    })
    s.on('close', () => {
      peer.closed = true
      finish(null)
      for (const f of closes) f()
    })
  })
}

function removeStale(file: string) {
  try {
    const st = fs.lstatSync(file)
    if (st.isSocket() && (typeof process.getuid !== 'function' || st.uid === process.getuid())) fs.unlinkSync(file)
  } catch { /* gone already */ }
}

/** The profiles whose extension is connected now (keys), by asking each helper once */
export async function liveProfiles(runDir: string, except?: string): Promise<Map<string, LocalProfile>> {
  const out = new Map<string, LocalProfile>()
  const peers = await Promise.all(socketFiles(runDir).filter((f) => f !== except).map((f) => connectPeer(f, 1500)))
  for (const p of peers) {
    if (p?.hello.profile) out.set(p.hello.profile.key, p.hello.profile)
    p?.close()
  }
  return out
}
