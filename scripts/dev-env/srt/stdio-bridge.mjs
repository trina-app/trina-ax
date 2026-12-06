// The stdio bridge of a connector program (docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md D6). A program
// that a team connects as an MCP server (stdio) runs on the team server inside srt, as a long-lived run of its own. An
// srt run has no pipe to the server (its stdout and stderr go to files), so this script runs first inside the sandbox,
// on the node srt already uses: it listens on 127.0.0.1:<port> in the run's own network, and the server reaches that
// port through the forwarder (Linux: mycel-sandbox port-forward) or the slot's port (a Mac team server).
//
//   node stdio-bridge.mjs --port <1024-65535|env|any> --token-sha256 <64 hex> -- <program> [args...]
//
// --port any: a free port the system picks (Linux: the run's own network); the listening line on stderr names it.
// --port env: the run's slot port (TRINA_PREVIEW_PORT, a Mac team server: srt-mac.mjs lets the run bind only that one).
// The token itself is never in an argv or a file: the argv holds its SHA-256, and the server sends the token over the
// connection. install-srt.sh and install-srt-mac.sh put this file in /opt/trina/devenv, owned by root.
//
// The connection:
//   1. The bridge takes exactly one connection, then stops listening. None within ACCEPT_MS: it exits.
//   2. The first line must be the 32-byte token (64 hex). A wrong token closes the connection and the bridge exits.
//   3. The second line is {"env":{NAME:value,...},"args":{"<i>":value,...}}: the program's own values (its keys and
//      tokens). env reaches the program's environment only; the runner's names (HOME, PATH, the proxies ...) are
//      refused. args fills argument i of the program (counted from 0 after the program), which must be the word
//      SECRET_ARG in this argv: a key the program takes as an argument (--api-key <key>) reaches its argv inside this
//      sandbox only, never the server's argv or the run's arguments file.
//   4. The bridge starts the program with pipes (no shell) and answers {"trina-bridge":"started"}, or
//      {"trina-bridge":"failed","message":...} and exits. From then on it passes bytes both ways: newline-delimited
//      JSON-RPC from the server to the program's stdin, and the program's stdout back. Its stderr is the run's stderr
//      file (the server reads it only through the connection's redactor).
//   5. The program ends: the connection ends and the bridge exits with its code. The connection ends: the program's
//      process group gets SIGTERM, then SIGKILL, and the bridge exits.
import { spawn } from 'node:child_process'
import { createHash, timingSafeEqual } from 'node:crypto'
import { realpathSync } from 'node:fs'
import net from 'node:net'
import { pathToFileURL } from 'node:url'

export const ACCEPT_MS = 60_000
export const HELLO_MS = 15_000
/** How long a fixed port (a Mac team server's slot port) that is still in use is waited for: a program started again
 * after a crash gets the same slot, and the port can still be held for a moment by what ends there (CI 2026-12-07,
 * EADDRINUSE on the restart). Inside the server's START_MS. --port any never waits (the system picks a free port). */
export const LISTEN_WAIT_MS = 10_000
export const MAX_TOKEN_LINE = 256
export const MAX_START_LINE = 1 << 20
export const MAX_ENV = 200
/** the word in this argv where the start line's `args` puts a secret value (server/src/devenv/srt/stdio.ts SECRET_ARG) */
export const SECRET_ARG = '@trina-secret-arg'
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*$/

/** Names the program's own values may never set (server/src/devenv/srt/config.ts connectorEnvReserved; a unit test
 * checks that the two agree). */
export function reserved(name) {
  return ['HOME', 'TMPDIR', 'PATH', 'SHELL', 'NODE_OPTIONS', 'CLAUDE_CODE_TMPDIR'].includes(name) || /^(LD_|DYLD_)/.test(name) || /(^|_)PROXY$/i.test(name) || /^NO_PROXY$/i.test(name)
}

/** The argv after the script: { port, hash, command, args }. Throws on anything else. */
export function parseArgs(argv, env = process.env) {
  let port = null, hash = null, i = 0
  for (; i < argv.length && argv[i] !== '--'; i += 2) {
    const [k, v] = [argv[i], argv[i + 1]]
    if (v === undefined) throw new Error(`stdio-bridge: ${k} needs a value`)
    if (k === '--port') port = v === 'env' ? env.TRINA_PREVIEW_PORT ?? '' : v === 'any' ? '0' : v
    else if (k === '--token-sha256') hash = v
    else throw new Error(`stdio-bridge: unknown option ${String(k).slice(0, 40)}`)
  }
  if (argv[i] !== '--' || i + 1 >= argv.length) throw new Error('stdio-bridge: usage: --port N --token-sha256 H -- program [args...]')
  if (port !== '0' && (!/^[0-9]{4,5}$/.test(port ?? '') || Number(port) < 1024 || Number(port) > 65535)) throw new Error('stdio-bridge: --port takes 1024-65535, env or any')
  if (!/^[0-9a-f]{64}$/.test(hash ?? '')) throw new Error('stdio-bridge: --token-sha256 takes 64 lowercase hex')
  return { port: Number(port), hash, command: argv[i + 1], args: argv.slice(i + 2) }
}

/** Is `line` the token whose SHA-256 is `hash`? In constant time. */
export function tokenOk(line, hash) {
  if (!/^[0-9a-f]{64}$/.test(line)) return false
  const a = createHash('sha256').update(Buffer.from(line, 'hex')).digest()
  return timingSafeEqual(a, Buffer.from(hash, 'hex'))
}

/** The start line's argument values: { index: value } for arguments that are SECRET_ARG in `args`, each one exactly
 * once. Returns the program's arguments with them in place. Throws with the reason. */
export function fillArgs(args, given) {
  if (given === undefined || given === null) {
    if (args.includes(SECRET_ARG)) throw new Error('an argument has no value')
    return args
  }
  if (typeof given !== 'object' || Array.isArray(given)) throw new Error('the start line\'s args is not an object')
  const out = [...args]
  for (const [k, v] of Object.entries(given)) {
    if (!/^(0|[1-9][0-9]{0,2})$/.test(k) || Number(k) >= args.length || args[Number(k)] !== SECRET_ARG) throw new Error(`no secret argument at ${String(k).slice(0, 10)}`)
    if (typeof v !== 'string' || v.includes('\0') || v.length > 65536) throw new Error(`bad value for argument ${k}`)
    out[Number(k)] = v
  }
  if (out.includes(SECRET_ARG)) throw new Error('an argument has no value')
  return out
}

/** The start line: the program's own environment values, checked. Throws with the reason. */
export function parseStart(line) {
  let v
  try { v = JSON.parse(line) } catch { throw new Error('the start line is not JSON') }
  const env = v && typeof v === 'object' && !Array.isArray(v) ? v.env ?? {} : null
  if (!env || typeof env !== 'object' || Array.isArray(env)) throw new Error('the start line has no env object')
  const entries = Object.entries(env)
  if (entries.length > MAX_ENV) throw new Error('too many environment values')
  for (const [k, val] of entries) {
    if (!NAME_RE.test(k)) throw new Error(`bad environment name ${k.slice(0, 40)}`)
    if (reserved(k)) throw new Error(`the runner sets ${k}`)
    if (typeof val !== 'string' || val.includes('\0')) throw new Error(`bad value for ${k}`)
  }
  return Object.fromEntries(entries)
}

/** Read lines from `sock` until `want` lines are in; the rest of the bytes stays for the program. */
function readLines(sock, want, limits, ms) {
  return new Promise((resolve, reject) => {
    let buf = Buffer.alloc(0)
    const lines = []
    const done = (err, val) => { clearTimeout(t); sock.off('data', onData); sock.off('close', onClose); sock.off('error', onClose); err ? reject(err) : resolve(val) }
    const t = setTimeout(() => done(new Error('no hello in time')), ms)
    const onClose = () => done(new Error('the connection closed'))
    const onData = (d) => {
      buf = Buffer.concat([buf, d])
      for (;;) {
        const at = buf.indexOf(10)
        const max = limits[lines.length]
        if (at < 0) { if (buf.length > max) return done(new Error('a hello line is too long')); return }
        if (at > max) return done(new Error('a hello line is too long'))
        lines.push(buf.subarray(0, at).toString('utf8').replace(/\r$/, ''))
        buf = buf.subarray(at + 1)
        if (lines.length === want) { sock.pause(); return done(null, { lines, rest: buf }) }
      }
    }
    sock.on('data', onData); sock.on('close', onClose); sock.on('error', onClose)
  })
}

export async function main(argv = process.argv.slice(2)) {
  let a
  try { a = parseArgs(argv) } catch (e) { console.error(e.message); process.exit(2) }
  const server = net.createServer({ pauseOnConnect: true })
  server.maxConnections = 1
  const acceptTimer = setTimeout(() => { console.error('stdio-bridge: no connection in time'); process.exit(4) }, ACCEPT_MS)
  server.once('connection', async (sock) => {
    clearTimeout(acceptTimer)
    // exactly one connection: nothing else is accepted after this one, whatever it sends
    server.close()
    sock.resume()
    let hello
    try { hello = await readLines(sock, 2, [MAX_TOKEN_LINE, MAX_START_LINE], HELLO_MS) } catch (e) { console.error(`stdio-bridge: ${e.message}`); sock.destroy(); process.exit(3) }
    if (!tokenOk(hello.lines[0], a.hash)) { console.error('stdio-bridge: wrong token'); sock.destroy(); process.exit(3) }
    let own, args
    try { own = parseStart(hello.lines[1]); args = fillArgs(a.args, JSON.parse(hello.lines[1]).args) } catch (e) {
      sock.end(JSON.stringify({ 'trina-bridge': 'failed', message: e.message }) + '\n'); console.error(`stdio-bridge: ${e.message}`); setTimeout(() => process.exit(3), 200)
      return
    }
    const child = spawn(a.command, args, { env: { ...process.env, ...own }, stdio: ['pipe', 'pipe', 'inherit'], detached: true, shell: false })
    let started = false, ending = false
    const killGroup = (sig) => { try { process.kill(-child.pid, sig) } catch { try { child.kill(sig) } catch {} } }
    child.once('error', (e) => {
      const message = `cannot start ${String(a.command).slice(0, 200)}: ${e.code ?? e.message}`
      console.error(`stdio-bridge: ${message}`)
      if (!started) { sock.end(JSON.stringify({ 'trina-bridge': 'failed', message }) + '\n'); setTimeout(() => process.exit(127), 200) }
    })
    child.once('spawn', () => {
      started = true
      sock.write(JSON.stringify({ 'trina-bridge': 'started' }) + '\n')
      if (hello.rest.length) child.stdin.write(hello.rest)
      sock.pipe(child.stdin)
      child.stdout.pipe(sock, { end: false })
      sock.resume()
    })
    child.stdin.on('error', () => {})
    child.once('exit', (code, signal) => {
      ending = true
      const finish = () => { sock.end(); setTimeout(() => process.exit(code ?? (signal ? 128 : 1)), 200) }
      if (child.stdout.readableEnded) finish(); else child.stdout.once('end', finish)
      setTimeout(finish, 2000).unref()
    })
    const lost = () => {
      if (ending) return
      ending = true
      killGroup('SIGTERM')
      setTimeout(() => { killGroup('SIGKILL'); process.exit(0) }, 3000).unref()
      child.once('exit', () => process.exit(0))
    }
    sock.once('close', lost)
    sock.on('error', () => {})
  })
  listenWaiting(server, a.port, (e) => { console.error(`stdio-bridge: cannot listen on 127.0.0.1:${a.port}: ${e.code ?? e.message}`); process.exit(5) })
}

/** Listen on 127.0.0.1:port; a fixed port still in use (EADDRINUSE) is tried again, 50 ms then doubling up to 1 s, for at
 * most `waitMs`. Says once on stderr that it waits, then the listening line (the server waits for it). */
export function listenWaiting(server, port, fail, waitMs = LISTEN_WAIT_MS) {
  const until = Date.now() + waitMs
  let delay = 50, said = false
  const onError = (e) => {
    if (e.code !== 'EADDRINUSE' || port === 0 || Date.now() + delay > until) { server.off('error', onError); fail(e); return }
    if (!said) { said = true; console.error(`stdio-bridge: port ${port} is still in use, waiting for it`) }
    setTimeout(() => server.listen({ host: '127.0.0.1', port, backlog: 1 }), delay)
    delay = Math.min(delay * 2, 1000)
  }
  server.on('error', onError)
  server.once('listening', () => { server.off('error', onError); server.on('error', (e) => fail(e)); console.error(`stdio-bridge: listening on 127.0.0.1:${server.address().port}`) })
  server.listen({ host: '127.0.0.1', port, backlog: 1 })
}

const isMain = (() => { try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1] ?? '')).href } catch { return false } })()
if (isMain) await main()
