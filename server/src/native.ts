// Start / talk to the native helpers (native/): gate (peer credentials) and launcher (runs engine turns).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import net from 'node:net'
import crypto from 'node:crypto'
import type { Subprocess } from 'bun'
import { LauncherForget, LauncherStatus as LauncherStatusSchema, type LaunchEvent, type LauncherStatus, type LaunchRequest } from '@mycel/shared'
import { connectUnix } from './system/sockets'
import { inputLineProblem } from './engine/input-line'

async function waitReady(p: Subprocess<any, 'pipe', any>, what: string, ms = 5000) {
  const reader = (p.stdout as ReadableStream<Uint8Array>).getReader()
  const t = setTimeout(() => p.kill(), ms)
  let s = ''
  while (!s.includes('ready')) {
    const { value, done } = await reader.read()
    if (done) { clearTimeout(t); throw new Error(`${what} did not start: exit ${await p.exited}`) }
    s += new TextDecoder().decode(value)
  }
  clearTimeout(t)
  reader.releaseLock()
}

export async function startGate(bin: string, listen: string, upstream: string, secret: string, mode = '0600') {
  // --exit-with-parent: stdin stays open (we never end it); when this process dies, even by kill -9, the pipe closes
  // and the helper exits instead of staying behind as an orphan
  const p = Bun.spawn([path.join(bin, 'mycel-gate'), '--listen', listen, '--upstream', upstream, '--mode', mode, '--exit-with-parent'],
    { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: {} })
  p.stdin.write(secret + '\n'); p.stdin.flush()
  await waitReady(p, 'gate')
  return p
}

/** macOS: run every engine turn under sandbox-exec with this profile (scripts/macos/engine.sb). localLogin opens the
 * account's own Claude login files and direct HTTPS (dev: the engine runs as the owner with the owner's login);
 * localCodex (with localLogin) also its Codex login, only when a Codex binary is configured. */
export interface LauncherSandbox { profile: string; localLogin: boolean; localCodex?: boolean; proxyPort?: number }

/** Stage 1 convenience: start the launcher as the current user. Production: LaunchDaemon as _axagent (stage 3). */
export async function startLauncher(bin: string, o: { listen: string; agentRoot: string; toolsSock: string; allowCmds: string[]; sessionRoots?: string[]; sandbox?: LauncherSandbox; codexAuthDir?: string; proxyPort?: number }) {
  const args = [path.join(bin, 'mycel-launcher'), '--listen', o.listen, '--agent-root', o.agentRoot, '--bridge', path.join(bin, 'mycel-bridge'), '--tools-sock', o.toolsSock, '--exit-with-parent']
  for (const c of o.allowCmds) args.push('--allow-cmd', c)
  for (const s of o.sessionRoots ?? []) args.push('--session-root', s)
  if (o.sandbox) {
    args.push('--sandbox-profile', o.sandbox.profile, '--proxy-port', String(o.sandbox.proxyPort ?? o.proxyPort ?? 0))
    if (o.sandbox.localLogin) args.push('--local-login')
    if (o.sandbox.localLogin && o.sandbox.localCodex) args.push('--local-codex')
  } else if (o.proxyPort) args.push('--proxy-port', String(o.proxyPort))
  if (o.codexAuthDir) args.push('--codex-auth-dir', o.codexAuthDir)
  fs.mkdirSync(o.agentRoot, { recursive: true, mode: 0o700 })
  // stdin is a pipe we keep open (see startGate): the launcher stops its turns and exits when it closes. Engines get
  // only the environment of their launch request, never the launcher's.
  const p = Bun.spawn(args, { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit', env: { HOME: os.homedir() } })
  await waitReady(p, 'launcher')
  return p
}

/** Office own-login (TC-358): the Mac's real Claude refresh token, kept by the launcher's Claude login broker
 * (native/cmd/mycel-launcher/keychain.go), for the proxy's refresh terminator. */
export function launcherHeldLogin(sock: string) {
  const op = (req: Record<string, unknown>) => new Promise<Record<string, unknown> | null>((res) => {
    connectUnix(sock, (c) => {
      let b = ''
      c.setEncoding('utf8')
      c.setTimeout(15_000, () => c.destroy())
      c.on('connect', () => c.write(JSON.stringify(req) + '\n'))
      c.on('data', (d: string) => { b += d; if (b.includes('\n')) c.end() })
      c.on('close', () => { try { res(JSON.parse(b.split('\n')[0]!)) } catch { res(null) } })
      c.on('error', () => res(null))
    })
  })
  return {
    async refreshToken() { const r = await op({ op: 'claude-refresh-token' }); return r?.ev === 'refresh-token' && typeof r.value === 'string' ? r.value : null },
    async rotated(t: { accessToken?: string; refreshToken: string; expiresAt?: number }) { const r = await op({ op: 'claude-refresh-rotated', ...t }); return r?.ev === 'ok' },
  }
}

/** The boundary between the server and whatever runs engines as the engine account. */
export interface Launcher {
  launch(req: LaunchRequest): LaunchHandle
}
export interface LaunchHandle {
  events: AsyncIterable<LaunchEvent>
  kill(): void
  /** drop the connection without waiting for the launcher (a turn that gave up on it); the launcher ends a turn whose
   * connection closes before its exit */
  close?(): void
  /** a launch with `stdinOpen`: one more line into the engine's stdin (engine/input-line.ts inputLine), checked here and
   * again by the launcher; ok false with why when it was refused or the turn has ended */
  input?(line: string): Promise<{ ok: boolean; error?: string }>
  /** no more input lines: the engine reads an end of file */
  closeInput?(): void
}

/** how long input() waits for the launcher's answer to one line */
export const INPUT_ANSWER_MS = 10_000

/** Does this launcher take input lines into a running engine (LaunchRequest.stdinOpen)? Asked of its status ("ops"),
 * never read from a version: an older launcher ignores the flag, closes stdin and never answers an input line, so a
 * server uses its own queue with it (docs/decisions/20261207-server-send-queue.md). */
export async function launcherTakesInput(sock: string, timeoutMs = 3000): Promise<boolean> {
  return !!(await launcherStatus(sock, timeoutMs))?.ops?.includes('input')
}

export class SocketLauncher implements Launcher {
  constructor(private sock: string) {}
  /** the launcher socket (ChatGPT sign-ins talk to it directly, credentials/login.ts) */
  get path() { return this.sock }
  /** Which engine process owns this loopback TCP connection? Asked of the launcher because only the engine
   * account can see its own processes (the server uid gets EPERM). */
  tcpPeer(clientPort: number, serverPort: number): Promise<{ pid: number; pgid: number; sid: number } | null> {
    return new Promise((res) => {
      // connectUnix: a failed connect must not become an uncaught exception (launcher daemon down, see system/sockets.ts)
      connectUnix(this.sock, (c) => {
        let b = ""
        c.setEncoding("utf8")
        c.on("connect", () => c.write(JSON.stringify({ op: "tcp-peer", clientPort, serverPort }) + "\n"))
        c.on("data", (d: string) => { b += d })
        c.on("close", () => { try { const j = JSON.parse(b.split("\n")[0]); res(j.ev === "peer" ? { pid: j.pid, pgid: j.pgid, sid: j.sid } : null) } catch { res(null) } })
        c.on("error", () => res(null))
      })
    })
  }
  launch(req: LaunchRequest): LaunchHandle {
    const queue: LaunchEvent[] = []
    let wake: (() => void) | null = null
    let ended = false
    let killed = false
    let buf = ''
    let c: net.Socket | null = null
    // input lines sent and not answered yet, by the id each was sent with
    const asked = new Map<string, (r: { ok: boolean; error?: string }) => void>()
    let inputs = 0
    const end = () => { ended = true; for (const a of [...asked.values()]) a({ ok: false, error: 'the turn has ended' }); asked.clear(); wake?.() }
    const killLine = JSON.stringify({ op: 'kill' }) + '\n'
    // on the next macrotask: with the launcher daemon down, a connect started inside the request that sends a chat
    // message was an uncaught exception in Bun and ended the server (system/sockets.ts connectUnix)
    connectUnix(this.sock, (s) => {
      c = s
      s.setEncoding('utf8')
      s.on('data', (d: string) => {
        buf += d
        let i
        while ((i = buf.indexOf('\n')) >= 0) {
          const l = buf.slice(0, i); buf = buf.slice(i + 1)
          if (!l) continue
          let e: LaunchEvent
          try { e = JSON.parse(l) } catch { continue }
          // an input line's answer is for input(), not the turn's events
          if (e.ev === 'input') { const a = e.id ? asked.get(e.id) : undefined; if (a) { asked.delete(e.id!); a({ ok: e.ok, ...(e.error ? { error: e.error } : {}) }) } continue }
          queue.push(e)
        }
        wake?.()
      })
      s.on('close', end); s.on('error', (e) => { queue.push({ ev: 'error', message: 'launcher: ' + e.message }); end() })
      s.write(JSON.stringify(req) + '\n')
      if (killed) s.write(killLine)
    })
    return {
      kill: () => { if (!c) { killed = true; return } try { c.write(killLine) } catch {} },
      close: () => { killed = true; try { (c as net.Socket | null)?.destroy() } catch {} end() },
      input: (line: string) => new Promise((res) => {
        if (!req.stdinOpen) return res({ ok: false, error: 'this launch keeps no input open' })
        const why = inputLineProblem(line)
        if (why) return res({ ok: false, error: 'refused: ' + why })
        if (ended || !c) return res({ ok: false, error: ended ? 'the turn has ended' : 'not connected yet' })
        // a launcher that never answers (one without the op ignores it: check launcherTakesInput first) gives up after
        // INPUT_ANSWER_MS, so a caller never waits for good
        const id = String(++inputs)
        let settled = false
        const done = (r: { ok: boolean; error?: string }) => { if (!settled) { settled = true; clearTimeout(t); asked.delete(id); res(r) } }
        const t = setTimeout(() => done({ ok: false, error: 'no answer from the launcher' }), INPUT_ANSWER_MS)
        asked.set(id, done)
        try { c.write(JSON.stringify({ op: 'input', id, line }) + '\n') } catch { done({ ok: false, error: 'the launcher connection is gone' }) }
      }),
      closeInput: () => { try { (c as net.Socket | null)?.write(JSON.stringify({ op: 'close-input' }) + '\n') } catch {} },
      events: {
        async *[Symbol.asyncIterator]() {
          while (true) {
            if (queue.length) { const e = queue.shift()!; yield e; if (e.ev === 'exit' || e.ev === 'error') { (c as net.Socket | null)?.end(); return } continue }
            if (ended) return
            await new Promise<void>((r) => (wake = r)); wake = null
          }
        },
      },
    }
  }
}

// ---------------- the engine account's Codex login (launcher codex-status / codex-logout / codex-login) ----------------
export interface CodexLoginState { loggedIn: boolean; accountId?: string; lastRefresh?: string; problem?: string }

/** One request: stop at its terminal reply, disconnect, timeout, or caller cancellation. */
function exchange(sock: string, req: unknown, onEvent: (e: any) => boolean | void, timeoutMs = 15_000, signal?: AbortSignal): Promise<{ events: any[] }> {
  return new Promise((res) => {
    const events: any[] = []
    let c: net.Socket | null = null, b = '', done = false
    const finish = () => {
      if (done) return
      done = true; clearTimeout(t); signal?.removeEventListener('abort', finish)
      c?.destroy(); res({ events })
    }
    const t = setTimeout(finish, timeoutMs)
    signal?.addEventListener('abort', finish, { once: true })
    if (signal?.aborted) { finish(); return }
    // Failed Unix connects inside Bun request microtasks otherwise escape the socket error listener.
    connectUnix(sock, (s) => {
      c = s
      s.on('error', finish); s.on('close', finish)
      if (done) { s.destroy(); return }
      s.setEncoding('utf8')
      s.on('connect', () => s.write(JSON.stringify(req) + '\n'))
      s.on('data', (d: string) => {
        b += d
        let i
        while ((i = b.indexOf('\n')) >= 0) {
          const l = b.slice(0, i); b = b.slice(i + 1)
          try { const e = JSON.parse(l); events.push(e); if (onEvent(e) === true) { finish(); return } } catch {}
        }
      })
    })
  })
}

/** Ask the launcher about the engine account's Codex login (never returns a token). null = launcher unreachable
 * or no Codex login folder configured. */
export async function codexLoginState(sock: string): Promise<CodexLoginState | null> {
  const { events } = await exchange(sock, { op: 'codex-status' }, (e) => e.ev === 'codex_state' || e.ev === 'error')
  const e = events.find((x) => x.ev === 'codex_state')
  return e ? { loggedIn: !!e.loggedIn, ...(e.accountId ? { accountId: String(e.accountId) } : {}), ...(e.lastRefresh ? { lastRefresh: String(e.lastRefresh) } : {}), ...(e.problem ? { problem: String(e.problem) } : {}) } : null
}

export async function codexLogout(sock: string): Promise<{ ok: boolean; message?: string }> {
  const { events } = await exchange(sock, { op: 'codex-logout' }, (e) => e.ev === 'logout_done' || e.ev === 'error')
  const e = events.find((x) => x.ev === 'logout_done' || x.ev === 'error')
  return e?.ev === 'logout_done' ? { ok: !!e.ok, ...(e.message ? { message: e.message } : {}) } : { ok: false, message: e?.message ?? 'launcher unreachable' }
}

/** `codex login --device-auth` as the engine account. Events: started{pid} (bind the proxy token to it now),
 * stdout/stderr text, then exit{code} or error{message}. */
export function codexDeviceLogin(sock: string, o: { cmd: string; proxy: string; timeoutMs?: number }, on: { started?(pid: number): void; output?(text: string): void }): Promise<{ code: number | null; message?: string }> {
  return new Promise((res) => {
    connectUnix(sock, (c) => {
      let b = ''
      let result: { code: number | null; message?: string } | null = null
      c.setEncoding('utf8')
      c.on('connect', () => c.write(JSON.stringify({ op: 'codex-login', cmd: o.cmd, proxy: o.proxy, timeoutMs: o.timeoutMs ?? 0 }) + '\n'))
      c.on('data', (d: string) => {
        b += d
        let i
        while ((i = b.indexOf('\n')) >= 0) {
          const l = b.slice(0, i); b = b.slice(i + 1)
          let e: any
          try { e = JSON.parse(l) } catch { continue }
          if (e.ev === 'started') on.started?.(e.pid)
          else if (e.ev === 'stdout' || e.ev === 'stderr') on.output?.(Buffer.from(e.b64, 'base64').toString('utf8'))
          else if (e.ev === 'exit') { result = { code: e.code, ...(e.signal ? { message: e.signal } : {}) }; c.end() }
          else if (e.ev === 'error') { result = { code: null, message: e.message }; c.end() }
        }
      })
      c.on('close', () => res(result ?? { code: null, message: 'launcher closed the connection' }))
      c.on('error', (e) => { result ??= { code: null, message: 'launcher: ' + e.message } })
    })
  })
}

// ---------------- launcher status / forget (linux-runtime spec 3.3.2, both platforms) ----------------
/* launcherStatus(sock, timeoutMs) is defined further down (one function for both branches' callers) */

/** Delete a permanently deleted chat's engine folder (<agent root>/<chatId>, the engine account's). */
export async function launcherForget(sock: string, chatId: string): Promise<{ ok: boolean; message?: string }> {
  const req = LauncherForget.parse({ op: 'forget', chatId })
  const { events } = await exchange(sock, req, (e) => e.ev === 'forgot' || e.ev === 'error', 30_000)
  const e = events.find((x) => x.ev === 'forgot' || x.ev === 'error')
  if (e?.ev === 'forgot') return { ok: !!e.ok, ...(e.message ? { message: String(e.message) } : {}) }
  return { ok: false, message: e?.message ? String(e.message) : 'launcher unreachable' }
}

export const randomSecret = () => crypto.randomBytes(32).toString('hex')

/**
 * A ChatGPT sign-in for an AI connection (codex-login v2, docs/DECISIONS.md "AI 연결" D8): the launcher runs
 * `codex login --device-auth` as the engine account in a fresh folder <agent root>/.codex-login/<loginId>, through the
 * model proxy with the one-time proxy token in `proxy`; when it ends with a login it sends the resulting auth.json
 * ({ev:'codex_auth', b64}) and removes the folder in every case. Events: started{pid} (bind the token to it now),
 * stdout/stderr text, codex_auth, then exit{code, signal?} or error{message}. cancel() closes the connection (the
 * launcher stops the login and removes its folder).
 */
export function codexSignIn(sock: string, o: { cmd: string; proxy: string; loginId: string; timeoutMs?: number }, on: { started?(pid: number): void; output?(text: string): void; auth?(json: string): void }): { done: Promise<{ code: number | null; message?: string }>; cancel(): void } {
  let c: net.Socket | null = null
  let cancelled = false
  const done = new Promise<{ code: number | null; message?: string }>((res) => {
    let b = ''
    let result: { code: number | null; message?: string } | null = null
    connectUnix(sock, (s) => {
      c = s
      if (cancelled) { s.destroy(); res({ code: null, message: 'cancelled' }); return }
      s.setEncoding('utf8')
      s.on('connect', () => s.write(JSON.stringify({ op: 'codex-login', cmd: o.cmd, proxy: o.proxy, loginId: o.loginId, timeoutMs: o.timeoutMs ?? 0 }) + '\n'))
      s.on('data', (d: string) => {
        b += d
        let i
        while ((i = b.indexOf('\n')) >= 0) {
          const l = b.slice(0, i); b = b.slice(i + 1)
          let e: any
          try { e = JSON.parse(l) } catch { continue }
          if (e.ev === 'started') on.started?.(e.pid)
          else if (e.ev === 'stdout' || e.ev === 'stderr') on.output?.(Buffer.from(e.b64, 'base64').toString('utf8'))
          else if (e.ev === 'codex_auth' && typeof e.b64 === 'string') on.auth?.(Buffer.from(e.b64, 'base64').toString('utf8'))
          else if (e.ev === 'exit') { result = { code: e.code, ...(e.signal ? { message: e.signal } : {}) }; s.end() }
          else if (e.ev === 'error') { result = { code: null, message: e.message }; s.end() }
        }
      })
      s.on('close', () => res(result ?? { code: null, message: cancelled ? 'cancelled' : 'launcher closed the connection' }))
      s.on('error', (e) => { result ??= { code: null, message: 'launcher: ' + e.message } })
    })
  })
  return { done, cancel: () => { cancelled = true; try { (c as net.Socket | null)?.destroy() } catch {} } }
}

/**
 * A Claude sign-in for an AI connection (docs/DECISIONS.md "Claude 구독 연결: 브라우저에서"): the launcher runs the
 * official `claude setup-token` as the engine account in a fresh folder <agent root>/.claude-login/<loginId> on a
 * terminal of its own, through the model proxy with the one-time proxy token in `proxy`. It never forwards what the
 * program prints; it tells: started{pid} (bind the token to it now), url (the authorize address, once the paste prompt
 * is up), code{ok} (the pasted code was typed, or refused), failed{reason, detail?} (the program showed an error:
 * bad_code, exchange_failed, cli_error, unexpected_url; cli_exit = it ended before the address, detail = the last lines
 * of its screen, nothing secret yet), token (only after our code, only here), then exit{code, signal?} or error{message}.
 * sendCode() types the code once; cancel() closes the connection (the launcher stops the program and removes the
 * folder).
 */
export function claudeSignIn(sock: string, o: { cmd: string; proxy: string; loginId: string; timeoutMs?: number; exchangeTimeoutMs?: number }, on: { started?(pid: number): void; url?(url: string): void; code?(ok: boolean): void; failed?(reason: string, detail?: string): void; token?(token: string): void }): { done: Promise<{ code: number | null; message?: string }>; cancel(): void; sendCode(code: string): void } {
  let c: net.Socket | null = null
  let cancelled = false
  const done = new Promise<{ code: number | null; message?: string }>((res) => {
    let b = ''
    let result: { code: number | null; message?: string } | null = null
    connectUnix(sock, (s) => {
      c = s
      if (cancelled) { s.destroy(); res({ code: null, message: 'cancelled' }); return }
      s.setEncoding('utf8')
      s.on('connect', () => s.write(JSON.stringify({ op: 'claude-login', cmd: o.cmd, proxy: o.proxy, loginId: o.loginId, timeoutMs: o.timeoutMs ?? 0, exchangeTimeoutMs: o.exchangeTimeoutMs ?? 0 }) + '\n'))
      s.on('data', (d: string) => {
        b += d
        let i
        while ((i = b.indexOf('\n')) >= 0) {
          const l = b.slice(0, i); b = b.slice(i + 1)
          let e: any
          try { e = JSON.parse(l) } catch { continue }
          if (e.ev === 'started') on.started?.(e.pid)
          else if (e.ev === 'claude_url' && typeof e.url === 'string') on.url?.(e.url)
          else if (e.ev === 'claude_code') on.code?.(e.ok === true)
          else if (e.ev === 'claude_failed' && typeof e.reason === 'string') on.failed?.(e.reason, typeof e.detail === 'string' ? e.detail.slice(0, 400) : undefined)
          else if (e.ev === 'claude_token' && typeof e.b64 === 'string') on.token?.(Buffer.from(e.b64, 'base64').toString('utf8'))
          else if (e.ev === 'exit') { result = { code: e.code, ...(e.signal ? { message: e.signal } : {}) }; s.end() }
          else if (e.ev === 'error') { result = { code: null, message: e.message }; s.end() }
        }
      })
      s.on('close', () => res(result ?? { code: null, message: cancelled ? 'cancelled' : 'launcher closed the connection' }))
      s.on('error', (e) => { result ??= { code: null, message: 'launcher: ' + e.message } })
    })
  })
  return {
    done,
    cancel: () => { cancelled = true; try { (c as net.Socket | null)?.destroy() } catch {} },
    sendCode: (code: string) => { try { (c as net.Socket | null)?.write(JSON.stringify({ op: 'code', code }) + '\n') } catch {} },
  }
}

/** One-time migration (credentials/migrate.ts): the engine account's old Codex login (--codex-auth-dir), as JSON;
 * null = none there; undefined = this launcher does not know the request (older launcher) or did not answer. */
export async function codexExport(sock: string): Promise<string | null | undefined> {
  const { events } = await exchange(sock, { op: 'codex-export' }, (e) => e.ev === 'codex_export' || e.ev === 'error')
  const e = events.find((x) => x.ev === 'codex_export')
  if (!e) return undefined
  if (e.none) return null
  return typeof e.b64 === 'string' ? Buffer.from(e.b64, 'base64').toString('utf8') : undefined
}

/** Admin's "AI only" restart (mycel-launcher ending.go restartOp): the launcher refuses new turns, ends the running ones
 * with the reason "restart" and exits; its supervisor starts it again. The number of turns that ran, or null when it did
 * not answer (an older launcher answers "unknown op" or nothing). */
export async function launcherRestart(sock: string, timeoutMs = 5000): Promise<{ live: number } | null> {
  const { events } = await exchange(sock, { op: 'restart' }, (e) => e.ev === 'restarting' || e.ev === 'error', timeoutMs)
  const e = events.find((x) => x.ev === 'restarting')
  return e ? { live: typeof e.live === 'number' ? e.live : 0 } : null
}

/** The launcher's own report on its sandbox, cgroups and firewall check (`{"op":"status"}`, Linux launchers; see
 * shared/src/engine.ts LauncherStatus). null = unreachable, or a launcher that does not know the request. */
export async function launcherStatus(sock: string, timeoutMs = 3000, signal?: AbortSignal): Promise<LauncherStatus | null> {
  const { events } = await exchange(sock, { op: 'status' }, (e) => e.ev === 'status' || e.ev === 'error', timeoutMs, signal)
  const e = events.find((x) => x.ev === 'status')
  const p = e ? LauncherStatusSchema.safeParse(e) : null
  return p?.success ? p.data : null
}
