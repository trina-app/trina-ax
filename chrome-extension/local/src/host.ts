// The helper Chrome starts for the extension in one browser profile (native messaging; docs/decisions/
// 20261201-chrome-standalone-local-mcp.md). Chrome starts it only for the extension ids in its manifest and names the
// caller as the first argument; it checks that again. It serves one Unix socket in ~/.trina-chrome/run (folder 0700,
// socket 0600: this OS user only) for the person's AI app sessions (the `mcp` mode) and relays the team mode's browser
// frames between them and the extension, each answer to the session that asked. Only those frames pass: a session can
// never send the extension a hello, a site list or "all sites", and only runs of its own. It writes no log and keeps
// nothing; the socket goes when Chrome closes the port.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { CHROME_LOCAL_MIN_PROTOCOL, CHROME_LOCAL_PROTOCOL, LOCAL_RUN_PREFIX, LocalExtFrame, LocalSiteSettings, protocolsMeet, type LocalClient, type LocalProfile } from '../../../shared/src/chrome-local'
import { findMark, listProfiles } from '../../../desktop/src/common/chrome-profiles'
import { ConnectAll } from './connect-all'
import { FrameReader, frame, LineReader } from './native-io'
import { connectPeer, liveProfiles, socketFiles } from './peers'
import { browserEnv, extensionIds, privateDir, randomHex, type Paths } from './paths'

export const VERSION = typeof __LOCAL_VERSION__ === 'string' ? __LOCAL_VERSION__ : '0.0.0-dev'
declare const __LOCAL_VERSION__: string | undefined

/** the caller Chrome named is one of our extension ids */
export const allowedCaller = (origin: string | undefined, ids: string[]) => typeof origin === 'string' && ids.some((id) => origin === `chrome-extension://${id}/`)

const CALL_ID = /^[A-Za-z0-9:_-]{1,80}$/
const NAME_MAX = 80
/** what one session may have waiting at once */
const CALLS_PER_SESSION = 64

interface Session { id: string; name: string | null; since: number; sock: net.Socket; calls: Set<string>; runs: Set<string>; histories: Set<string> }

/** A session's frame as it may reach the extension (null: dropped). Pure: tests/unit/chrome-local-host.test.ts. */
export function admitFromSession(m: unknown, s: Pick<Session, 'calls' | 'runs' | 'histories'>, owners: { calls: Map<string, unknown>; histories?: Map<string, unknown> }): Record<string, unknown> | null {
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  switch (o.type) {
    case 'browser.call': {
      const c = o.call as Record<string, unknown> | undefined
      const run = c?.run as Record<string, unknown> | undefined
      if (!c || typeof c.callId !== 'string' || !CALL_ID.test(c.callId) || owners.calls.has(c.callId) || s.calls.size >= CALLS_PER_SESSION) return null
      if (!run || typeof run.id !== 'string' || !run.id.startsWith(LOCAL_RUN_PREFIX) || run.id.length > 100) return null
      // never a site list, "all sites" or the side panel's flags: the extension decides sites itself
      const { sites: _s, office: _o, anySite: _a, ...call } = c
      return { type: 'browser.call', call: { ...call, run: { id: run.id, title: String(run.title ?? '').slice(0, 80) } } }
    }
    case 'browser.cancel':
      return typeof o.callId === 'string' && s.calls.has(o.callId) ? { type: 'browser.cancel', callId: o.callId } : null
    case 'run.end':
      return typeof o.runId === 'string' && s.runs.has(o.runId) ? { type: 'run.end', runId: o.runId, close: o.close === true } : null
    case 'history.search':
      return typeof o.id === 'string' && CALL_ID.test(o.id) && !owners.histories?.has(o.id) ? { ...o, type: 'history.search' } : null
    default:
      return null
  }
}

export interface HostDeps { paths: Paths; origin: string | undefined; stdin: NodeJS.ReadableStream; stdout: NodeJS.WritableStream; exit: (code: number) => void }

export function runHost(d: HostDeps): void {
  const ids = extensionIds(d.paths)
  if (!allowedCaller(d.origin, ids)) return d.exit(1)
  const env = browserEnv(d.paths)
  const sessions = new Map<string, Session>()
  const callOwner = new Map<string, Session>()
  const historyOwner = new Map<string, Session>()
  let profile: LocalProfile | null = null
  let extVersion = ''
  let server: net.Server | null = null
  let sockPath = ''
  let connectAll: ConnectAll | null = null
  let ended = false

  const toExt = (m: unknown) => { const f = frame(m); if (f) d.stdout.write(f) }
  const clients = (): LocalClient[] => [...sessions.values()].filter((s) => s.name).map((s) => ({ id: s.id, name: s.name!, since: s.since }))
  const tellClients = () => toExt({ type: 'local.clients', clients: clients() })

  const end = () => {
    if (ended) return
    ended = true
    connectAll?.stop()
    for (const s of sessions.values()) s.sock.destroy()
    try { server?.close() } catch { /* closed */ }
    if (sockPath) try { fs.unlinkSync(sockPath) } catch { /* gone */ }
    d.exit(0)
  }

  const fromExt = (m: unknown) => {
    if (!m || typeof m !== 'object') return
    const o = m as Record<string, unknown>
    if (o.type === 'local.hello') return void hello(o)
    if (!server) return
    switch (o.type) {
      case 'browser.ack': {
        const s = callOwner.get(String(o.callId))
        s?.sock.write(`${JSON.stringify(o)}\n`)
        return
      }
      case 'browser.result': {
        const id = String((o.result as Record<string, unknown> | undefined)?.callId ?? '')
        const s = callOwner.get(id)
        callOwner.delete(id)
        s?.calls.delete(id)
        s?.sock.write(`${JSON.stringify(o)}\n`)
        return
      }
      case 'history.result': case 'history.asking': {
        const s = historyOwner.get(String(o.id))
        if (o.type === 'history.result') { historyOwner.delete(String(o.id)); s?.histories.delete(String(o.id)) }
        s?.sock.write(`${JSON.stringify(o)}\n`)
        return
      }
      case 'run.stopped':
        for (const s of sessions.values()) if (s.runs.has(String(o.runId))) s.sock.write(`${JSON.stringify(o)}\n`)
        return
    }
    const f = LocalExtFrame.safeParse(o)
    if (!f.success) return
    const x = f.data
    switch (x.type) {
      case 'local.connectAll':
        connectAll?.stop()
        connectAll = new ConnectAll({ env, ids, live: () => liveProfiles(d.paths.run) }, { skip: x.skip, stores: x.stores, onChange: (rows, done) => toExt({ type: 'local.progress', rows, done }) })
        void connectAll.run().catch(() => {})
        return
      case 'local.skip':
        connectAll?.setSkip(x.key, x.skip)
        return
      case 'local.offer':
        void offer(x.from, x.settings)
        return
      case 'local.disconnect': {
        // the person disconnected that app here: it is told, so it does not come back by itself
        const s = sessions.get(x.client)
        s?.sock.end(`${JSON.stringify({ type: 'disconnected' })}\n`)
        setTimeout(() => s?.sock.destroy(), 200)
        return
      }
    }
  }

  /** this profile's site settings to every other connected profile, each of which asks its own person */
  async function offer(from: string, settings: LocalSiteSettings) {
    for (const file of socketFiles(d.paths.run)) {
      if (file === sockPath) continue
      const p = await connectPeer(file, 1500)
      if (!p) continue
      p.send({ type: 'local.offer', from, settings })
      setTimeout(() => p.close(), 300)
    }
  }

  async function hello(o: Record<string, unknown>) {
    const theirs = { protocol: Number(o.protocol), minProtocol: Number(o.minProtocol) }
    const ours = { protocol: CHROME_LOCAL_PROTOCOL, minProtocol: CHROME_LOCAL_MIN_PROTOCOL }
    if (!Number.isFinite(theirs.protocol) || !Number.isFinite(theirs.minProtocol) || !protocolsMeet(theirs, ours)) {
      toExt({ type: 'local.mismatch', ...ours, version: VERSION })
      return
    }
    extVersion = String(o.version ?? '').slice(0, 40)
    if (!server) await listen()
    // which profile this is: the folder holding the extension's fresh mark, named from Local State. The browser writes
    // the extension's storage to disk a moment after the extension set it: looked for again for a few seconds, and the
    // extension told again once found
    const mark = typeof o.mark === 'string' ? o.mark : null
    if (mark && !profile) profile = await findProfile(mark)
    toExt({ type: 'local.ready', ...ours, version: VERSION, profile })
    tellClients()
    if (mark && !profile) {
      for (let i = 0; i < 40 && !profile && !ended; i++) {
        await new Promise((r) => setTimeout(r, 250))
        profile = await findProfile(mark)
      }
      if (profile) toExt({ type: 'local.ready', ...ours, version: VERSION, profile })
    }
  }

  async function findProfile(mark: string): Promise<LocalProfile | null> {
    const at = await findMark(env, ids, mark).catch(() => null)
    if (!at) return null
    const p = listProfiles(env, ids).find((x) => x.browser === at.browser && x.dir === at.dir)
    return { key: `${at.browser}/${at.dir}`, browser: at.browser, dir: at.dir, name: (p?.name || p?.email || at.dir).slice(0, 200), ...(p?.email ? { email: p.email } : {}) }
  }

  async function listen() {
    privateDir(d.paths.base)
    privateDir(d.paths.run)
    // the same profile's earlier helper (Chrome restarted the extension's port): its socket is left to it; a dead one goes
    sockPath = path.join(d.paths.run, `${randomHex(4)}.sock`)
    server = net.createServer((sock) => accept(sock))
    await new Promise<void>((res, rej) => { server!.once('error', rej); server!.listen(sockPath, () => res()) })
    fs.chmodSync(sockPath, 0o600)
  }

  function accept(sock: net.Socket) {
    const s: Session = { id: randomHex(6), name: null, since: Date.now(), sock, calls: new Set(), runs: new Set(), histories: new Set() }
    sessions.set(s.id, s)
    sock.write(`${JSON.stringify({ type: 'hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: CHROME_LOCAL_MIN_PROTOCOL, version: VERSION, extVersion, profile })}\n`)
    const reader = new LineReader((m) => fromSession(s, m), () => sock.destroy(), 8 * 1024 * 1024)
    sock.on('data', (c) => reader.push(c))
    sock.on('error', () => {})
    sock.on('close', () => {
      sessions.delete(s.id)
      // its calls stop and its windows close: nobody is there to read them
      for (const id of s.calls) { toExt({ type: 'browser.cancel', callId: id }); callOwner.delete(id) }
      for (const r of s.runs) toExt({ type: 'run.end', runId: r, close: true })
      for (const h of s.histories) historyOwner.delete(h)
      if (s.name) tellClients()
    })
  }

  function fromSession(s: Session, m: unknown) {
    const sock = s.sock
    const o = m as Record<string, unknown> | null
    if (o?.type === 'client') {
      const first = s.name === null
      s.name = String(o.name ?? 'AI app').replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, NAME_MAX) || 'AI app'
      if (first) tellClients()
      return
    }
    if (o?.type === 'local.offer') {
      const f = LocalExtFrame.safeParse(o)
      if (f.success && f.data.type === 'local.offer') toExt({ type: 'local.offer', from: f.data.from, settings: f.data.settings })
      return
    }
    const out = admitFromSession(m, s, { calls: callOwner, histories: historyOwner })
    if (!out) return
    // past what Chrome takes from a helper (1 MB): answered at once, never left waiting
    if (!frame(out)) {
      if (out.type === 'browser.call') {
        const callId = (out.call as { callId: string }).callId
        sock.write(`${JSON.stringify({ type: 'browser.result', result: { callId, ok: false, content: [{ type: 'text', text: 'This call is too large to send to the browser (over 1 MB). Send less at once.' }], error: 'too large' } })}\n`)
      }
      return
    }
    if (out.type === 'browser.call') {
      const call = out.call as { callId: string; run: { id: string } }
      callOwner.set(call.callId, s)
      s.calls.add(call.callId)
      s.runs.add(call.run.id)
    }
    if (out.type === 'history.search') { historyOwner.set(String(out.id), s); s.histories.add(String(out.id)) }
    toExt(out)
  }

  const reader = new FrameReader(fromExt, end)
  d.stdin.on('data', (c: Buffer) => reader.push(c))
  d.stdin.on('end', end)
  d.stdin.on('close', end)
  d.stdin.on('error', end)
}
