// App-led linking, the running app's end (shared/src/chrome-native.ts): the nonces the app put in the pair pages it
// opened, and the socket the native helper (desktop/native/chrome-host on a Mac, desktop/native/term's pairing
// mode on Windows and Linux) relays each extension message to.
//
// What protects it (docs/decisions/20261128-chrome-app-led-linking.md, 20261203-desktop-chrome-pair-winlinux.md):
// - the socket is in a 0700 folder of this OS user's own (app data, or the per-user temp folder), and is 0600: another
//   OS user cannot connect; on Windows a named pipe, whose helper talks only to a server that runs as this user (and,
//   in a release build, is the app's own program);
// - Chrome starts the helper only for the extension ids in the manifest's allowed_origins and tells it the caller
//   (argv[1]); the app checks that origin against the same ids again;
// - a nonce is 32 random bytes, lives CHROME_PAIR_NONCE_TTL_MS, is good for one `pair` (and one `linked` after it) and
//   exists only in the address of the one profile the app opened (and the browser's command line: `ps` shows it to
//   this OS user for the moment the browser's second process runs);
// - the code comes from the team page on screen, signed in, and every link shows the page's notice with Undo.
// What it cannot do: tell which profile a message comes from (Chrome does not say), or check the peer's code signature
// (Node gives no peer pid; and a process of this user could start the signed helper itself, so it would prove nothing).
// It never sees a link token or a session, and never logs a nonce or a code.
import { execFileSync } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { CHROME_NATIVE_MAX_BYTES, CHROME_PAIR_NONCE_TTL_MS, ChromeNativeRequest, type ChromeNativeReply } from '@mycel/shared/chrome-native'
import { isLocalEngineRequest, LOCAL_ENGINE_LINE_MAX } from '@mycel/shared/local-engine'

/** what a nonce is bound to: the profile the app opened and the names the reply gives it */
export interface PairBinding {
  browser: string
  dir: string
  label: string
  email?: string
  /** "Chrome on Mac" */
  browserLabel: string
  /** the team on the app's screen when it opened the profile: the code must come from that same team */
  teamOrigin: string
}
interface Entry { b: PairBinding; at: number; paired: boolean; linked: boolean }

export class NonceStore {
  private m = new Map<string, Entry>()
  constructor(private now: () => number = Date.now, private ttl = CHROME_PAIR_NONCE_TTL_MS) {}
  /** a new nonce for a profile the app is opening (32 random bytes, base64url) */
  mint(b: PairBinding): string {
    this.purge()
    const n = crypto.randomBytes(32).toString('base64url')
    this.m.set(n, { b, at: this.now(), paired: false, linked: false })
    // at most a few dozen at once: one per profile opened in the last two minutes
    while (this.m.size > 64) this.m.delete(this.m.keys().next().value!)
    return n
  }
  private live(n: string): Entry | null {
    const e = this.m.get(n)
    if (!e) return null
    if (this.now() - e.at > this.ttl) { this.m.delete(n); return null }
    return e
  }
  /** `pair`: the binding, once; a used, unknown or expired nonce gives null */
  take(n: string): PairBinding | null {
    const e = this.live(n)
    if (!e || e.paired) return null
    e.paired = true
    return e.b
  }
  /** `linked`: once per nonce, after its `pair`, within the same lifetime */
  linked(n: string): PairBinding | null {
    const e = this.live(n)
    if (!e || !e.paired || e.linked) return null
    e.linked = true
    return e.b
  }
  /** a pair that got no code (no team, refused): its `linked` may never come */
  drop(n: string) { this.m.delete(n) }
  private purge() { for (const [n, e] of this.m) if (this.now() - e.at > this.ttl) this.m.delete(n) }
}

/** the longest Unix socket path macOS takes (sun_path is 104 bytes with its closing NUL) */
export const SOCKET_PATH_MAX = 103

/** This OS user's own temp folder: macOS's per-user DARWIN_USER_TEMP_DIR (0700, /var/folders/…/T/, short), never
 * $TMPDIR (a terminal or a tool may point it anywhere, long, or shared like /tmp); elsewhere the system's temp folder.
 * '' when macOS does not say (no shared folder is taken instead: no socket, and the app says so). */
export function userTempDir(platform: NodeJS.Platform = process.platform, env: NodeJS.ProcessEnv = process.env): string {
  // Linux: the user's own runtime folder when there is one (/tmp is shared by every user)
  if (platform === 'linux' && env.XDG_RUNTIME_DIR && path.isAbsolute(env.XDG_RUNTIME_DIR)) return env.XDG_RUNTIME_DIR
  if (platform !== 'darwin') return os.tmpdir()
  try {
    const d = execFileSync('/usr/bin/getconf', ['DARWIN_USER_TEMP_DIR'], { encoding: 'utf8', timeout: 2000 }).trim()
    return path.isAbsolute(d) ? d : ''
  } catch { return '' }
}

/**
 * Where the app listens for the native helper, short and independent of how long the user data path is:
 * - the app run from its default folder (~/Library/Application Support/<data folder>): `<it>/chrome/pair.sock`, the
 *   path the helper computes by itself (a release helper takes no other);
 * - any other user data folder (a development run, MYCEL_DESKTOP_USER_DATA, tests): `<this user's temp folder>/
 *   mycel-chrome/<12 hex of the folder's sha256>.sock`, which the host start script names (devHostScript).
 * `fixed`: the helper finds it without being told. null when even that is too long for a Unix socket.
 */
export function chromePairSocketPath(o: { home: string; dataDirName: string; userData: string; tempDir?: () => string; platform?: NodeJS.Platform | string; env?: NodeJS.ProcessEnv | Record<string, string | undefined> }): { path: string; fixed: boolean } | null {
  const platform = o.platform ?? 'darwin'
  const env = o.env ?? {}
  if (platform === 'win32') {
    // a named pipe: the helper computes the same name from the user (the app's default folder), else a development
    // run names it to the helper (MYCEL_CHROME_PAIR_SOCKET in the browser's environment)
    const own = env.APPDATA && path.win32.isAbsolute(env.APPDATA) ? path.win32.join(env.APPDATA, o.dataDirName) : null
    if (own && path.win32.resolve(o.userData).toLowerCase() === own.toLowerCase()) return { path: chromePairPipeName(o.dataDirName, env.USERDOMAIN ?? '', env.USERNAME ?? '', env.SESSIONNAME ?? ''), fixed: true }
    return { path: `\\\\.\\pipe\\${pipeSlug(o.dataDirName)}-chrome-pair-dev-${crypto.createHash('sha256').update(path.win32.resolve(o.userData).toLowerCase()).digest('hex').slice(0, 12)}`, fixed: false }
  }
  // Linux: the app's own folder in $XDG_CONFIG_HOME (or ~/.config), as the helper computes it; a Mac: Application Support
  const own = platform === 'darwin' ? path.join(o.home, 'Library', 'Application Support', o.dataDirName)
    : path.join(env.XDG_CONFIG_HOME && path.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : path.join(o.home, '.config'), o.dataDirName)
  const fixed = path.join(own, 'chrome', 'pair.sock')
  if (path.resolve(o.userData) === own && Buffer.byteLength(fixed) <= SOCKET_PATH_MAX) return { path: fixed, fixed: true }
  const temp = (o.tempDir ?? userTempDir)()
  if (!temp) return null
  const short = path.join(temp, 'mycel-chrome', `${crypto.createHash('sha256').update(path.resolve(o.userData)).digest('hex').slice(0, 12)}.sock`)
  return Buffer.byteLength(short) <= SOCKET_PATH_MAX ? { path: short, fixed: false } : null
}

const pipeSlug = (dataDirName: string) => dataDirName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')

const pairUserHash = (domain: string, user: string, session: string) => crypto.createHash('sha256').update(`${domain}\\${user}|${session}`.toLowerCase()).digest('hex').slice(0, 16)

/** The Windows app's pipe for this user in this Windows session: `\\.\pipe\<data folder slug>-chrome-pair-<16 hex of
 * domain\user|session>` (the helper, mycel-term, makes the same name: desktop/native/term/pair_name.go; both tests check
 * one value). Two sessions of one user (the console and a remote desktop) get two pipes. */
export function chromePairPipeName(dataDirName: string, domain: string, user: string, session = ''): string {
  return `\\\\.\\pipe\\${pipeSlug(dataDirName)}-chrome-pair-${pairUserHash(domain, user, session)}`
}

/** Windows: the file with the app's per-run key, in the person's own %LOCALAPPDATA% (theirs alone): the helper sends the
 * key as its first line on the pipe, and another user, who can see the pipe's name, cannot read it. The default
 * folder's name is what the helper computes; a development run names it to the helper (MYCEL_CHROME_PAIR_KEY). */
export function chromePairKeyFile(o: { dataDirName: string; env: NodeJS.ProcessEnv | Record<string, string | undefined>; fixed: boolean; userData: string }): string | null {
  const e = o.env
  if (!o.fixed) return path.join(o.userData, 'chrome', 'pair.key')
  if (!e.LOCALAPPDATA || !path.win32.isAbsolute(e.LOCALAPPDATA)) return null
  return path.win32.join(e.LOCALAPPDATA, o.dataDirName, 'chrome', `pair-${pairUserHash(e.USERDOMAIN ?? '', e.USERNAME ?? '', e.SESSIONNAME ?? '')}.key`)
}

/** a fresh random key in the key file (written by a new temporary file of a random name and a rename; never through a
 * link) */
export function writePairKey(file: string): string {
  const key = crypto.randomBytes(32).toString('hex')
  fs.mkdirSync(path.dirname(file), { recursive: true })
  if (fs.lstatSync(path.dirname(file)).isSymbolicLink()) throw new Error(`not a folder of its own: ${path.dirname(file)}`)
  // a fresh random name, created new ('wx'): never an existing file or a link someone put there (re-audit 12-03b P3-3)
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  fs.writeFileSync(tmp, key, { mode: 0o600, flag: 'wx' })
  fs.renameSync(tmp, file)
  return key
}

/** the helper's first line on a pipe: exactly this run's key (compared in constant time) */
export function keyMatches(line: string, key: string): boolean {
  let o: unknown
  try { o = JSON.parse(line) } catch { return false }
  const got = (o as { key?: unknown } | null)?.key
  return typeof got === 'string' && got.length === key.length && crypto.timingSafeEqual(Buffer.from(got), Buffer.from(key))
}

export interface PairServerDeps {
  nonces: NonceStore
  /** the extension ids the app lets in (chromeExtensionIds(dev)) */
  ids: () => string[]
  /** the team page on screen, signed in: its team address and name; null when there is none */
  team: () => { origin: string; name: string } | null
  /** ask that page for a code bound to the challenge (POST /api/chrome/pair as itself); null: it said no. `profile`: the
   * profile the app opened (its browser and folder): the page names it with the code, and the link keeps it */
  askCode: (challenge: string, profile: { browser: string; dir: string }) => Promise<{ code: string } | null>
  /** a profile linked: the page's notice with Undo */
  linked: (l: { linkId: string; label: string; browser: string }) => void
  /** the extension spoke first (`hello`: a fresh install asks to be linked, or a linked one says which link it holds);
   * absent: refused (main/chrome-profiles.ts) */
  hello?: (h: { mark: string; challenge?: string; linkId?: string; origin?: string }) => Promise<ChromeNativeReply>
  /** the side panel's local engines (main/local-engines.ts): an `engine.*` first line from an allowed extension origin;
   * the connection is theirs from then on (`rest`: what came after the first line). Absent: refused. */
  engine?: (c: { origin: string; request: unknown; socket: net.Socket; rest: Buffer }) => void
}

/** the caller is one of the extension ids the app lets in */
export const allowedOrigin = (d: Pick<PairServerDeps, 'ids'>, origin: unknown): origin is string =>
  typeof origin === 'string' && d.ids().some((id) => origin === `chrome-extension://${id}/`)

/** one message from the helper: `{origin, request}`; the reply to send back */
export async function handlePairMessage(d: PairServerDeps, msg: unknown): Promise<ChromeNativeReply> {
  const refuse = (reason: 'bad_nonce' | 'no_team' | 'refused'): ChromeNativeReply => ({ type: 'error', reason })
  if (!msg || typeof msg !== 'object') return refuse('refused')
  const { origin, request } = msg as { origin?: unknown; request?: unknown }
  if (!allowedOrigin(d, origin)) return refuse('refused')
  const r = ChromeNativeRequest.safeParse(request)
  if (!r.success) return refuse('refused')
  if (r.data.type === 'hello') {
    if (!d.hello) return refuse('refused')
    const { type: _t, ...h } = r.data
    try { return await d.hello(h) } catch { return refuse('refused') }
  }
  if (r.data.type === 'linked') {
    const b = d.nonces.linked(r.data.nonce)
    if (!b) return refuse('bad_nonce')
    d.linked({ linkId: r.data.linkId, label: b.label, browser: b.browserLabel })
    return { type: 'ok' }
  }
  const b = d.nonces.take(r.data.nonce)
  if (!b) return refuse('bad_nonce')
  const team = d.team()
  // the team on screen now must be the one the profile was opened for (a team switch in between: Connect again)
  if (!team || team.origin !== b.teamOrigin) { d.nonces.drop(r.data.nonce); return refuse('no_team') }
  let got: { code: string } | null = null
  try { got = await d.askCode(r.data.challenge, { browser: b.browser, dir: b.dir }) } catch { got = null }
  if (!got || !/^[A-Za-z0-9_-]{43}$/.test(got.code)) { d.nonces.drop(r.data.nonce); return refuse('refused') }
  return { type: 'code', origin: team.origin, code: got.code, team: team.name.slice(0, 200), label: b.label, ...(b.email ? { email: b.email } : {}), browser: b.browserLabel }
}

/** how long the helper has to send its line; the reply may take longer (the page asks the team server) */
const READ_MS = 2000

/** Listen for the helper: one line in, one line out, per connection. `state`: told 'listening', or 'failed' with why
 * (the app says so instead of a pair page that waits for nobody). */
export function listenForPairs(socket: string, d: PairServerDeps, state: (s: 'listening' | 'failed', err?: unknown) => void = () => {}, key?: string): net.Server {
  const pipe = socket.startsWith('\\\\.\\pipe\\')
  // a pipe takes nothing before its key line (Windows); a Unix socket needs none (0700 folder, 0600 socket), but takes
  // one when given (tests)
  if (pipe && !key) throw new Error('a named pipe needs a key')
  if (!pipe) {
    const dir = path.dirname(socket)
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    // a real folder of this OS user (not a link, not someone else's), then 0700; else throw: no socket this run
    const st = fs.lstatSync(dir)
    if (!st.isDirectory() || (typeof process.getuid === 'function' && st.uid !== process.getuid())) throw new Error(`not this user's folder: ${dir}`)
    fs.chmodSync(dir, 0o700)
    try { fs.rmSync(socket, { force: true }) } catch { /* a socket a crashed run left: replaced below */ }
  }
  const server = net.createServer((sock) => {
    let buf = Buffer.alloc(0)
    let done = false
    const timer = setTimeout(() => sock.destroy(), READ_MS)
    sock.on('error', () => sock.destroy())
    sock.on('close', () => clearTimeout(timer))
    let authed = !key
    sock.on('data', (chunk: Buffer) => {
      if (done) return
      buf = Buffer.concat([buf, chunk])
      if (!authed) {
        const k = buf.indexOf(0x0a)
        if (k < 0) { if (buf.length > 200) sock.destroy(); return }
        if (!keyMatches(buf.subarray(0, k).toString('utf8'), key!)) return void sock.destroy()
        authed = true
        buf = buf.subarray(k + 1)
      }
      const i = buf.indexOf(0x0a)
      // (a local engine's run request may be larger than a pair message: LOCAL_ENGINE_LINE_MAX)
      if (i < 0 && buf.length <= LOCAL_ENGINE_LINE_MAX) return
      done = true
      clearTimeout(timer)
      sock.removeAllListeners('data')
      if (i < 0 || i > LOCAL_ENGINE_LINE_MAX) return void sock.destroy()
      let msg: unknown = null
      try { msg = JSON.parse(buf.subarray(0, i).toString('utf8')) } catch { msg = null }
      const { origin, request } = (msg && typeof msg === 'object' ? msg : {}) as { origin?: unknown; request?: unknown }
      if (!isLocalEngineRequest(request) && i > CHROME_NATIVE_MAX_BYTES) return void sock.destroy()
      if (isLocalEngineRequest(request)) {
        // a local engine (status, or a run that streams on this connection): only an allowed origin, only when the app
        // offers engines; the helper's line stays the only way in
        if (!d.engine || !allowedOrigin(d, origin)) return void sock.end(JSON.stringify({ type: 'error', reason: 'refused' }) + '\n')
        return d.engine({ origin, request, socket: sock, rest: buf.subarray(i + 1) })
      }
      void handlePairMessage(d, msg).then((reply) => { if (!sock.destroyed) sock.end(JSON.stringify(reply) + '\n') }, () => sock.destroy())
    })
  })
  // no app-led linking this run (the in-profile Connect still works): the host says why when someone presses Connect
  server.on('error', (e) => state('failed', e))
  server.listen(socket, () => {
    if (!pipe) try { fs.chmodSync(socket, 0o600) } catch { /* the folder is 0700 anyway */ }
    state('listening')
  })
  return server
}
