// The helper Chrome starts for the extension in one browser profile (native messaging; docs/decisions/
// 20261201-chrome-standalone-local-mcp.md). Chrome starts it only for the extension ids in its manifest and names the
// caller as the first argument; it checks that again. It serves one Unix socket in ~/.trina-chrome/run (folder 0700,
// socket 0600: this OS user only) for the person's AI app sessions (the `mcp` mode) and relays the team mode's browser
// frames between them and the extension, each answer to the session that asked. Only those frames pass: a session can
// never send the extension a hello, a site list or "all sites", and only runs of its own: a run id belongs to the
// session that used it first, so one AI session never sees or drives another's tabs (docs/decisions/
// 20261223-chrome-runs-per-task.md). It writes no log and keeps
// nothing; the socket goes when Chrome closes the port.
import { timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { CHROME_LOCAL_FILE_CHUNK_B64, CHROME_LOCAL_MIN_PROTOCOL, CHROME_LOCAL_PROTOCOL, CHROME_UPLOAD_MAX_BYTES, LOCAL_RUN_PREFIX, LocalExtFrame, LocalSiteSettings, protocolsMeet, type LocalClient, type LocalProfile } from '../../../shared/src/chrome-local'
import { findMark, listProfiles } from '../../../desktop/src/common/chrome-profiles'
import { ConnectAll } from './connect-all'
import { FrameReader, frame, LineReader } from './native-io'
import { AUTH_MAX, AUTH_MS, authProof, connectPeer, endpoints, liveProfiles, NONCE, proofMatches, sweepStale } from './peers'
import { browserEnv, extensionIds, installId, ownInstall, privateDir, randomHex, sysOf, type Paths, type Sys } from './paths'
import { appsSetUp, cleanUpAfterUninstall, lastApps, setupApps, uninstall, type InstallDeps } from './install'

/** what an AI app hears about a profile its person turned off */
export const OFF_TEXT = 'The user turned this browser profile off for AI apps. Nothing was done there. Ask them to click the Trina AX extension icon in that profile and press "Turn on in this profile", or use another profile.'

import { VERSION } from './version'
export { VERSION }

/** the caller Chrome named is one of our extension ids */
export const allowedCaller = (origin: string | undefined, ids: string[]) => typeof origin === 'string' && ids.some((id) => origin === `chrome-extension://${id}/`)

/** how long a helper looks for its profile's folder (the browser writes the extension's mark to disk a moment late) */
export const NAME_LOOKUP_MS = 10_000

const CALL_ID = /^[A-Za-z0-9:_-]{1,80}$/
const NAME_MAX = 80
/** what one session may have waiting at once */
const CALLS_PER_SESSION = 64
/** live runs one session may have at once (its own and its tasks': mcp.ts TASKS_MAX, with room to spare); a run its
 * session closed (run.end with close) no longer counts */
export const RUNS_PER_SESSION = 32
export const FOREIGN_RUN_TEXT = 'This call names a task of another AI session in this browser profile; nothing was done. Do not retry with that id.'
export const RUNS_FULL_TEXT = `This AI session already has ${RUNS_PER_SESSION} browser tasks open at once; nothing was done. Reuse the name of a task you already have as \`task\`, or wait a couple of minutes for a quiet one to close, then try again.`

interface Session { id: string; name: string | null; since: number; sock: net.Socket; calls: Set<string>; runs: Set<string>; histories: Set<string>; files: Set<string> }

const TICKET = /^[A-Za-z0-9_-]{43}$/
/** the file tickets one session may have on their way at once (a call has up to 20 files) */
const FILES_PER_SESSION = 40

/** The file tickets a file_upload call names that the calling session did not send (pieces of its own, not yet taken
 * by a call). Pure: tests/unit/chrome-local-upload.test.ts. */
export function foreignTickets(call: unknown, s: object, files: Map<string, unknown> | undefined): string[] {
  return ticketsOf(call).filter((t) => files?.get(t) !== s)
}
/** the tickets a file_upload call names */
function ticketsOf(call: unknown): string[] {
  const c = call as { tool?: unknown; args?: { files?: unknown } } | undefined
  if (c?.tool !== 'file_upload' || !Array.isArray(c.args?.files)) return []
  return c.args.files.map((f) => String((f as { ticket?: unknown } | null)?.ticket ?? ''))
}
/** Why a browser call may not name its run: 'foreign' (another session holds it), 'full' (a new run past
 * RUNS_PER_SESSION live ones), else null. Pure (tests). */
export function foreignRun(call: unknown, s: Pick<Session, 'runs'>, runs: Map<string, unknown> | undefined): 'foreign' | 'full' | null {
  const id = (call as { run?: { id?: unknown } } | undefined)?.run?.id
  if (typeof id !== 'string') return null
  const owner = runs?.get(id)
  if (owner !== undefined) return owner !== s ? 'foreign' : null
  return !s.runs.has(id) && s.runs.size >= RUNS_PER_SESSION ? 'full' : null
}
export const FOREIGN_TICKET_TEXT = 'This file_upload names files this session did not send to the browser; nothing was attached. Call file_upload again with the paths.'

/** A session's frame as it may reach the extension (null: dropped). Pure: tests/unit/chrome-local-host.test.ts. */
export function admitFromSession(m: unknown, s: Pick<Session, 'calls' | 'runs' | 'histories'> & { files?: Set<string> }, owners: { calls: Map<string, unknown>; histories?: Map<string, unknown>; files?: Map<string, unknown>; runs?: Map<string, unknown> }): Record<string, unknown> | null {
  if (!m || typeof m !== 'object') return null
  const o = m as Record<string, unknown>
  switch (o.type) {
    case 'local.file': {
      // a piece of a file the session's AI app read for its next file_upload (docs/decisions/20261209-chrome-local-file-upload.md):
      // only the shape the extension takes, and a ticket no other session uses
      const { ticket, size, offset, data } = o
      if (typeof ticket !== 'string' || !TICKET.test(ticket) || typeof data !== 'string' || data.length > CHROME_LOCAL_FILE_CHUNK_B64) return null
      if (!Number.isInteger(size) || !Number.isInteger(offset) || (size as number) < 0 || (size as number) > CHROME_UPLOAD_MAX_BYTES || (offset as number) < 0 || (offset as number) > (size as number)) return null
      const owner = owners.files?.get(ticket)
      if (owner !== undefined && owner !== s) return null
      if (owner === undefined && (s.files?.size ?? 0) >= FILES_PER_SESSION) return null
      return { type: 'local.file', ticket, size, offset, data }
    }
    case 'browser.call': {
      const c = o.call as Record<string, unknown> | undefined
      const run = c?.run as Record<string, unknown> | undefined
      if (!c || typeof c.callId !== 'string' || !CALL_ID.test(c.callId) || owners.calls.has(c.callId) || s.calls.size >= CALLS_PER_SESSION) return null
      if (!run || typeof run.id !== 'string' || !run.id.startsWith(LOCAL_RUN_PREFIX) || run.id.length > 100) return null
      // another session's run: never (its window, tabs and pages are that session's)
      if (foreignRun(c, s, owners.runs)) return null
      // file_upload: only files this session sent (docs/decisions/20261209-chrome-local-file-upload.md)
      if (foreignTickets(c, s, owners.files).length) return null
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

export interface HostDeps {
  paths: Paths
  origin: string | undefined
  stdin: NodeJS.ReadableStream
  stdout: NodeJS.WritableStream
  exit: (code: number) => void
  sys?: Sys
  /** a token on a Unix socket too (tests of the Windows handshake on a Mac) */
  token?: boolean
  /** what setupApps and uninstall use (tests give their own) */
  install?: Pick<InstallDeps, 'home' | 'run' | 'extraBin' | 'log'>
  /** how long hello looks for the profile's folder before the helper gives up (tests give less) */
  nameWaitMs?: number
}

/** An older session's first line (the token itself): true when it is exactly that token. Pure (tests). A session of
 * this version never sends it (the handshake in peers.ts); a helper still takes it from a session started before. */
export function tokenMatches(line: string, token: string): boolean {
  if (line.length > AUTH_MAX) return false
  let o: unknown
  try { o = JSON.parse(line) } catch { return false }
  const got = (o as { type?: unknown; token?: unknown } | null)
  if (!got || got.type !== 'auth' || typeof got.token !== 'string' || got.token.length !== token.length) return false
  return timingSafeEqual(Buffer.from(got.token), Buffer.from(token))
}

/** The profiles the person skipped in "Connect all" (any profile's list; docs/decisions/20261204-chrome-profile-auto-on.md):
 * a profile that turned itself on goes off again when its key is here. In the program's own folder (0700). */
export const skipFile = (p: Paths) => path.join(p.base, 'skip.json')
export function readSkip(p: Paths): string[] {
  try { const v = JSON.parse(fs.readFileSync(skipFile(p), 'utf8')) as unknown; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= 200).slice(-200) : [] } catch { return [] }
}
export function writeSkip(p: Paths, keys: string[]): void {
  try { privateDir(p.base); fs.writeFileSync(skipFile(p), JSON.stringify([...new Set(keys)].slice(-200)), { mode: 0o600 }) } catch { /* not kept: the extension's own list still skips */ }
}
/** "Allow all sites in all my profiles" was turned on in a profile (a hint: each profile's ask window offers all sites
 * first; nothing is allowed by it) */
export const allProfilesFile = (p: Paths) => path.join(p.base, 'all-profiles')
export const allProfilesOn = (p: Paths) => fs.existsSync(allProfilesFile(p))
function setAllProfilesHint(p: Paths, on: boolean) {
  try { if (on) { privateDir(p.base); fs.writeFileSync(allProfilesFile(p), 'on\n', { mode: 0o600 }) } else fs.rmSync(allProfilesFile(p), { force: true }) } catch { /* a hint only */ }
}
/** the person's own name over the browser's (the browser's kept as chromeName) */
export const withLabel = (profile: LocalProfile, label: string): LocalProfile => {
  const { chromeName, ...rest } = profile
  const base = { ...rest, name: chromeName ?? rest.name }
  return label && label !== base.name ? { ...base, name: label, chromeName: base.name } : base
}

/** the ready frame's word on the AI apps (state.json) */
function appsStateOf(p: Paths) { const apps = lastApps(p); return { appsSetUp: appsSetUp(p), ...(apps ? { apps } : {}) } }

/** the person's home, from the program's folder (~/.trina-chrome, or %LOCALAPPDATA%\\trina-chrome on Windows) */
const homeOf = (p: Paths) => (process.platform === 'win32' ? (process.env.USERPROFILE || path.dirname(path.dirname(path.dirname(p.base)))) : path.dirname(p.base))

export function runHost(d: HostDeps): void {
  const ids = extensionIds(d.paths)
  if (!allowedCaller(d.origin, ids)) return d.exit(1)
  const sys = d.sys ?? sysOf()
  const pipe = sys === 'win32'
  const appsState = () => appsStateOf(d.paths)
  let token = ''
  const env = browserEnv(d.paths)
  const sessions = new Map<string, Session>()
  const callOwner = new Map<string, Session>()
  const historyOwner = new Map<string, Session>()
  /** which session a file ticket is (its pieces and the call naming it come from that one only) */
  const fileOwner = new Map<string, Session>()
  /** which session a run is (the first that used its id): only that one's calls and run.end reach it */
  const runOwner = new Map<string, Session>()
  /** the run of each call waiting for its answer */
  const callRun = new Map<string, string>()
  let profile: LocalProfile | null = null
  /** the person's own name for this profile (the extension's hello, then local.label) */
  let label = ''
  /** its person turned it off there: the extension only lets the AI apps know (no call goes through) */
  let off = false
  let extVersion = ''
  /** the protocol the extension said it speaks (its hello) */
  let extProtocol = 0
  /** the ready frame: the AI apps' state, this profile's skip, the all-profiles hint */
  const readyExtra = () => { const id = installId(d.paths); return { ...appsState(), ...(profile && readSkip(d.paths).includes(profile.key) ? { skipped: true } : {}), ...(allProfilesOn(d.paths) ? { allProfiles: true } : {}), ...(id ? { installId: id } : {}) } }
  let server: net.Server | null = null
  let sockPath = ''
  let connectAll: ConnectAll | null = null
  let ended = false
  /** taken off the run folder: its profile was never found (hello) */
  let unlisted = false

  const toExt = (m: unknown) => { const f = frame(m); if (f) d.stdout.write(f) }
  const clients = (): LocalClient[] => [...sessions.values()].filter((s) => s.name).map((s) => ({ id: s.id, name: s.name!, since: s.since }))
  const tellClients = () => toExt({ type: 'local.clients', clients: clients() })

  /** the port is gone: everything goes and the process exits, whatever fails on the way */
  const end = () => {
    if (ended) return
    ended = true
    try {
      connectAll?.stop()
      for (const s of sessions.values()) s.sock.destroy()
      try { server?.close() } catch { /* closed */ }
      removeEndpoint()
      // uninstalled while it ran (Windows): its moved-aside file and the folder go now
      cleanUpAfterUninstall(d.paths)
    } catch { /* exits all the same */ } finally {
      d.exit(0)
    }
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
        callRun.delete(id)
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
        // kept for the profiles that turn themselves on later: this run covers every profile, so its list is the list
        // (a profile un-skipped since is not left in it)
        writeSkip(d.paths, x.skip)
        connectAll?.stop()
        connectAll = new ConnectAll({ env, ids, live: () => liveProfiles(d.paths.run) }, { skip: x.skip, stores: x.stores, onChange: (rows, done) => toExt({ type: 'local.progress', rows, done }) })
        void connectAll.run().catch(() => {})
        return
      case 'local.skip':
        writeSkip(d.paths, x.skip ? [...readSkip(d.paths), x.key] : readSkip(d.paths).filter((k) => k !== x.key))
        connectAll?.setSkip(x.key, x.skip)
        return
      case 'local.label': {
        label = x.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60)
        if (!profile) return
        profile = withLabel(profile, label)
        toExt({ type: 'local.profile', profile })
        // the AI apps connected now see the new name at once
        for (const s of sessions.values()) s.sock.write(`${JSON.stringify({ type: 'profile', profile })}\n`)
        return
      }
      case 'local.allProfiles':
        setAllProfilesHint(d.paths, x.on)
        void tellPeers({ type: 'local.allProfiles', on: x.on })
        return
      case 'local.profiles':
        void liveProfiles(d.paths.run, sockPath).then((live) => {
          const on = [...live.values()].filter((p) => !p.off).length + (profile && !off ? 1 : 0)
          toExt({ type: 'local.profiles', total: listProfiles(env, ids).length, live: on })
        }, () => {})
        return
      case 'local.offer':
        void offer(x.from, x.settings)
        return
      case 'local.setupApps': {
        // this person's AI apps (Claude Code, Codex, the Claude app): what the installer does, asked from the extension
        // (a Linux package cannot reach anyone's home; Set up again)
        if (!x.force && appsSetUp(d.paths)) return toExt({ type: 'local.apps', apps: [] })
        // only the person's own install points their AI apps at itself: a copy run from another folder would repoint
        // their real entries (the apps' own commands write the real HOME's files, whatever this folder is)
        if (!ownInstall(d.paths, d.install?.home ?? os.homedir(), sys)) return toExt({ type: 'local.apps', apps: [] })
        void setupApps({ paths: d.paths, env, ids, home: d.install?.home ?? homeOf(d.paths), log: () => {}, ...(d.install ?? {}) })
          .then((apps) => toExt({ type: 'local.apps', apps }))
          .catch(() => toExt({ type: 'local.apps', apps: [] }))
        return
      }
      case 'local.uninstall': {
        let ok = true
        try { uninstall({ paths: d.paths, env, ids, home: d.install?.home ?? homeOf(d.paths), log: () => {}, ...(d.install ?? {}) }) } catch { ok = false }
        toExt({ type: 'local.removed', ok })
        return
      }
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
    await tellPeers({ type: 'local.offer', from, settings })
  }

  /** one line to every other connected profile's helper (as a session: it passes on only what fromSession lets by) */
  async function tellPeers(m: Record<string, unknown>) {
    for (const ep of endpoints(d.paths.run, sys)) {
      if (ep.id === sockPath) continue
      const p = await connectPeer(ep, 1500)
      if (!p) continue
      p.send(m)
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
    extProtocol = theirs.protocol
    if (typeof o.label === 'string') label = o.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60)
    off = o.off === true
    if (!server) await listen()
    // which profile this is: the folder holding the extension's fresh mark, named from Local State. The browser writes
    // the extension's storage to disk a moment after the extension set it: looked for again for a few seconds, and the
    // extension told again once found
    const mark = typeof o.mark === 'string' ? o.mark : null
    if (mark && !profile) profile = await findProfile(mark)
    toExt({ type: 'local.ready', ...ours, version: VERSION, profile, ...readyExtra() })
    tellClients()
    if (mark && !profile) {
      const tries = Math.ceil((d.nameWaitMs ?? NAME_LOOKUP_MS) / 250)
      for (let i = 0; i < tries && !profile && !ended; i++) {
        await new Promise((r) => setTimeout(r, 250))
        profile = await findProfile(mark)
      }
      if (profile) {
        toExt({ type: 'local.ready', ...ours, version: VERSION, profile, ...readyExtra() })
        // an AI app that joined before the profile was found (its hello had none) learns its name now (re-walk
        // 2026-12-04: a running app listed the new profile as "Chrome profile")
        for (const s of sessions.values()) s.sock.write(`${JSON.stringify({ type: 'profile', profile })}\n`)
      }
    }
    // never found: no AI app can use a helper without its profile (they wait for its name, then pass it by), so it is
    // taken off the list (Windows QA 2026-12-09: a second helper left unnamed made every call wait 10 s). Its port
    // stays for the extension's own frames (set up the AI apps, Connect all, uninstall).
    if (mark && !profile && !ended) unlist()
  }

  /** stop taking AI app sessions: the endpoint goes, the sessions close */
  function unlist() {
    if (unlisted) return
    unlisted = true
    for (const s of sessions.values()) s.sock.destroy()
    try { server?.close() } catch { /* closed */ }
    removeEndpoint()
  }

  function removeEndpoint() {
    if (sockPath) try { fs.unlinkSync(sockPath) } catch { /* gone */ }
    if (d.token && !pipe && sockPath) try { fs.unlinkSync(`${sockPath}.token`) } catch { /* gone */ }
  }

  async function findProfile(mark: string): Promise<LocalProfile | null> {
    const at = await findMark(env, ids, mark).catch(() => null)
    if (!at) return null
    const p = listProfiles(env, ids).find((x) => x.browser === at.browser && x.dir === at.dir)
    return { ...withLabel({ key: `${at.browser}/${at.dir}`, browser: at.browser, dir: at.dir, name: (p?.name || p?.email || at.dir).slice(0, 200), ...(p?.email ? { email: p.email } : {}) }, label), ...(off ? { off: true } : {}) }
  }

  async function listen() {
    privateDir(d.paths.base)
    privateDir(d.paths.run)
    // what helpers that are gone left behind (Chrome killed, a crash, a log-off): no session should try it
    await sweepStale(d.paths.run, sys).catch(() => {})
    // the same profile's earlier helper (Chrome restarted the extension's port): its socket is left to it; a dead one goes
    server = net.createServer((sock) => (token ? authFirst(sock) : accept(sock)))
    if (pipe) {
      // a pipe of a random name; its name and a random token go into a file only this person can read, written once
      // the pipe listens (exclusive create: never another file in its place)
      const name = `\\\\.\\pipe\\trina-chrome-${randomHex(16)}`
      token = randomHex(32)
      await new Promise<void>((res, rej) => { server!.once('error', rej); server!.listen(name, () => res()) })
      sockPath = path.join(d.paths.run, `${randomHex(4)}.json`)
      // auth 2: this helper proves it knows the token (an older session, which reads only pipe and token, still works)
      fs.writeFileSync(sockPath, JSON.stringify({ pipe: name, token, auth: 2, pid: process.pid }), { mode: 0o600, flag: 'wx' })
      return
    }
    if (d.token) token = randomHex(32)
    sockPath = path.join(d.paths.run, `${randomHex(4)}.sock`)
    await new Promise<void>((res, rej) => { server!.once('error', rej); server!.listen(sockPath, () => res()) })
    fs.chmodSync(sockPath, 0o600)
    if (d.token) fs.writeFileSync(`${sockPath}.token`, JSON.stringify({ token, auth: 2, pid: process.pid }), { mode: 0o600, flag: 'wx' })
  }

  /** a session that must prove it knows the token first (the handshake in peers.ts: its nonce, our proof, its proof;
   * or an older session's token line), each line short and the whole within AUTH_MS, else closed with nothing more said */
  function authFirst(sock: net.Socket) {
    let buf = ''
    let clientNonce = ''
    let serverNonce = ''
    const timer = setTimeout(() => sock.destroy(), AUTH_MS)
    const fail = () => { clearTimeout(timer); sock.destroy() }
    const onData = (c: Buffer) => {
      buf += c.toString('utf8')
      for (;;) {
        const i = buf.indexOf('\n')
        if (i < 0) { if (buf.length > AUTH_MAX) fail(); return }
        const line = buf.slice(0, i)
        buf = buf.slice(i + 1)
        if (line.length > AUTH_MAX) return fail()
        let o: Record<string, unknown> | null = null
        try { o = JSON.parse(line) as Record<string, unknown> } catch { return fail() }
        if (!o || typeof o !== 'object') return fail()
        if (!clientNonce) {
          if (o.type === 'auth2' && typeof o.nonce === 'string' && NONCE.test(o.nonce)) {
            clientNonce = o.nonce
            serverNonce = randomHex(32)
            sock.write(`${JSON.stringify({ type: 'auth2', nonce: serverNonce, proof: authProof(token, 'server', clientNonce, serverNonce) })}\n`)
            continue
          }
          // an older session: the token itself
          if (tokenMatches(line, token)) return done()
          return fail()
        }
        if (o.type === 'auth2.ok' && proofMatches(o.proof, authProof(token, 'client', clientNonce, serverNonce))) return done()
        return fail()
      }
    }
    const done = () => {
      clearTimeout(timer)
      sock.off('data', onData)
      const rest = buf
      accept(sock)
      if (rest) sock.emit('data', Buffer.from(rest))
    }
    sock.on('data', onData)
    sock.on('error', () => {})
  }

  function accept(sock: net.Socket) {
    const s: Session = { id: randomHex(6), name: null, since: Date.now(), sock, calls: new Set(), runs: new Set(), histories: new Set(), files: new Set() }
    sessions.set(s.id, s)
    // extProtocol: what the extension said it speaks (the MCP offers file_upload of local files only when it can take them)
    sock.write(`${JSON.stringify({ type: 'hello', protocol: CHROME_LOCAL_PROTOCOL, minProtocol: CHROME_LOCAL_MIN_PROTOCOL, version: VERSION, extVersion, extProtocol, profile })}\n`)
    const reader = new LineReader((m) => fromSession(s, m), () => sock.destroy(), 8 * 1024 * 1024)
    sock.on('data', (c) => reader.push(c))
    sock.on('error', () => {})
    sock.on('close', () => {
      sessions.delete(s.id)
      // its calls stop and its windows close: nobody is there to read them
      for (const id of s.calls) { toExt({ type: 'browser.cancel', callId: id }); callOwner.delete(id); callRun.delete(id) }
      for (const r of s.runs) { toExt({ type: 'run.end', runId: r, close: true }); if (runOwner.get(r) === s) runOwner.delete(r) }
      for (const h of s.histories) historyOwner.delete(h)
      for (const t of s.files) fileOwner.delete(t)
      // files it sent that no call took: the extension forgets them now, not at their expiry
      if (s.files.size && !off) toExt({ type: 'local.fileDrop', tickets: [...s.files].slice(0, 100) })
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
    // another profile turned "all sites in all my profiles" on or off: a hint for this profile's ask window only
    if (o?.type === 'local.allProfiles' && typeof o.on === 'boolean') { toExt({ type: 'local.allProfiles', on: o.on }); return }
    if (o?.type === 'local.offer') {
      const f = LocalExtFrame.safeParse(o)
      if (f.success && f.data.type === 'local.offer') toExt({ type: 'local.offer', from: f.data.from, settings: f.data.settings })
      return
    }
    // a file_upload naming files of another session (or none sent): answered at once, never left waiting
    if (o?.type === 'browser.call' && foreignTickets(o.call, s, fileOwner).length) {
      const callId = String((o.call as { callId?: unknown } | undefined)?.callId ?? '')
      if (CALL_ID.test(callId)) sock.write(`${JSON.stringify({ type: 'browser.result', result: { callId, ok: false, content: [{ type: 'text', text: FOREIGN_TICKET_TEXT }], error: 'not this session\'s files' } })}\n`)
      return
    }
    // a call for another session's run (or one run too many): answered at once, never left waiting
    const why = o?.type === 'browser.call' ? foreignRun(o.call, s, runOwner) : null
    if (why) {
      const callId = String((o!.call as { callId?: unknown } | undefined)?.callId ?? '')
      const said = why === 'full' ? { text: RUNS_FULL_TEXT, error: 'too many tasks' } : { text: FOREIGN_RUN_TEXT, error: 'not this session\'s run' }
      if (CALL_ID.test(callId)) sock.write(`${JSON.stringify({ type: 'browser.result', result: { callId, ok: false, content: [{ type: 'text', text: said.text }], error: said.error } })}\n`)
      return
    }
    const out = admitFromSession(m, s, { calls: callOwner, histories: historyOwner, files: fileOwner, runs: runOwner })
    if (!out) return
    // the session closes a run it still has a call open on (an older MCP armed its idle end when a long call started):
    // dropped, so the run stays the session's and its close on the socket still names it
    if (out.type === 'run.end' && out.close === true && [...s.calls].some((c) => callRun.get(c) === out.runId)) return
    // the session closed its run (its window goes): the id is its own no more and stops counting toward its runs (a long
    // session, the Claude app's days, would else run out of them)
    if (out.type === 'run.end' && out.close === true) {
      const id = String(out.runId)
      s.runs.delete(id)
      if (runOwner.get(id) === s) runOwner.delete(id)
    }
    // a file_upload that passes: its tickets are the call's now (the extension takes each once)
    if (out.type === 'browser.call') for (const t of ticketsOf(out.call)) { fileOwner.delete(t); s.files.delete(t) }
    // turned off by its person: nothing reaches this profile; the app is told why
    if (off) {
      if (out.type === 'browser.call') sock.write(`${JSON.stringify({ type: 'browser.result', result: { callId: (out.call as { callId: string }).callId, ok: false, content: [{ type: 'text', text: OFF_TEXT }], error: 'turned off' } })}\n`)
      return
    }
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
      runOwner.set(call.run.id, s)
      callRun.set(call.callId, call.run.id)
    }
    if (out.type === 'history.search') { historyOwner.set(String(out.id), s); s.histories.add(String(out.id)) }
    if (out.type === 'local.file') {
      const t = String(out.ticket)
      // kept as this session's until the call naming it passes (above)
      fileOwner.set(t, s)
      s.files.add(t)
    }
    toExt(out)
  }

  const reader = new FrameReader(fromExt, end)
  d.stdin.on('data', (c: Buffer) => reader.push(c))
  d.stdin.on('end', end)
  d.stdin.on('close', end)
  d.stdin.on('error', end)
  // the browser's end of the other pipe gone (a write failed): the port is gone too
  d.stdout.on('error', end)
}
