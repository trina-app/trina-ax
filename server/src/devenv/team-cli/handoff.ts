// The server's side of a team CLI tool's token handoff (scripts/dev-env/srt/srt-tool.mjs takeToken; docs/AGENTS/plan/
// 20261211-0010-team-cli-run.md scope 2). The run's srt-tool.mjs listens on a one-shot unix socket in the run's host
// folder `h` (devenv/tr/<runId>/h, which no sandbox sees) before srt makes the sandbox. This checks the listener before
// the token leaves: the socket must belong to the account the run runs as (or to this server's account), and the
// listener must answer a fresh nonce with HMAC(SHA-256(key), nonce), which only a process holding the key's hash can
// compute. Then it sends the one-time key and the token and waits for "ok". The token is never in an argv, a file or a
// process environment; the key's SHA-256 is all the run's environment holds.
//
// What stays: a process of the same account as srt-tool.mjs that is not in a sandbox (the server's own on the direct
// path, or another run's run-wrap or srt-tool.mjs where runs are an account of their own) and that can read srt-tool's
// environment (/proc/<pid>/environ) could make the socket first and answer the proof. Such a process is ours, not a
// tool's: a tool runs in its sandbox, in a PID namespace of its own and with the base folder hidden, and its run starts
// only after the socket is gone.
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'

export const HANDOFF_MS = 30_000

/** A one-time key and its SHA-256 (hex) for one run. */
export function handoffKey(): { key: string; sha256: string } {
  const key = crypto.randomBytes(32).toString('hex')
  return { key, sha256: crypto.createHash('sha256').update(key).digest('hex') }
}

/** what srt-tool.mjs answers to `nonce` (its handoffProof): HMAC-SHA256 keyed with the key's SHA-256 */
export const handoffProof = (keySha256: string, nonce: string) => crypto.createHmac('sha256', Buffer.from(keySha256, 'hex')).update(`srt-tool\n${nonce}`).digest('hex')

/** The uid of a local account (/etc/passwd, else `id -u`), or null. */
export function accountUid(name: string): number | null {
  if (!/^[a-z_][a-z0-9_-]{0,31}$/.test(name)) return null
  try {
    for (const l of fs.readFileSync('/etc/passwd', 'utf8').split('\n')) {
      const f = l.split(':')
      if (f[0] === name && /^\d+$/.test(f[2] ?? '')) return Number(f[2])
    }
  } catch {}
  try {
    const r = Bun.spawnSync(['id', '-u', name], { stdout: 'pipe', stderr: 'ignore', env: { PATH: '/usr/bin:/bin' } })
    const out = r.stdout.toString().trim()
    return r.exitCode === 0 && /^\d+$/.test(out) ? Number(out) : null
  } catch { return null }
}

/** Sends the token to the run's socket. Resolves when srt-tool.mjs said "ok"; rejects on a timeout, a socket of another
 * account (o.owners: the uids it may belong to; default this process's), a wrong proof or anything else. */
export async function sendToken(sock: string, key: string, token: string, o: { ms?: number; alive?: () => boolean; owners?: readonly number[] } = {}): Promise<void> {
  if (/[\r\n]/.test(token)) throw new Error('a token with a line break')
  const owners = o.owners ?? (process.getuid ? [process.getuid()] : [])
  const deadline = Date.now() + (o.ms ?? HANDOFF_MS)
  // wait for the socket (srt-tool.mjs makes it as soon as node starts)
  for (;;) {
    let st: fs.Stats | undefined
    try { st = fs.lstatSync(sock) } catch {}
    if (st?.isSocket()) {
      if (owners.length && !owners.includes(st.uid)) throw new Error('the handoff socket belongs to another account')
      break
    }
    if (st) throw new Error('the handoff path is not a socket')
    if (o.alive && !o.alive()) throw new Error('the run ended before it took its token')
    if (Date.now() > deadline) throw new Error('the run did not open its handoff socket in time')
    await Bun.sleep(50)
  }
  const sha = crypto.createHash('sha256').update(key).digest('hex')
  const nonce = crypto.randomBytes(32).toString('hex')
  await new Promise<void>((resolve, reject) => {
    const c = net.createConnection(sock)
    let answer = '', sent = false, settled = false
    const end = (err?: Error) => { if (settled) return; settled = true; clearTimeout(t); if (err) { c.destroy(); reject(err) } else resolve() }
    const t = setTimeout(() => end(new Error('no answer from the run\'s handoff')), Math.max(1000, deadline - Date.now()))
    c.setEncoding('utf8')
    c.on('connect', () => c.write(`hello ${nonce}\n`))
    c.on('data', (d) => {
      answer += d
      if (answer.length > 4096) return end(new Error('the run\'s handoff said too much'))
      if (sent || !answer.includes('\n')) return
      const line = answer.slice(0, answer.indexOf('\n'))
      answer = answer.slice(line.length + 1)
      const want = Buffer.from(handoffProof(sha, nonce), 'hex')
      const m = /^proof ([0-9a-f]{64})$/.exec(line.trim())
      if (!m || !crypto.timingSafeEqual(want, Buffer.from(m[1]!, 'hex'))) return end(new Error('the handoff socket is not the run\'s'))
      sent = true
      c.write(`${key}\n${JSON.stringify({ token })}\n`)
    })
    c.on('close', () => (sent && answer.startsWith('ok') ? end() : end(new Error('the run refused the handoff'))))
    c.on('error', (e) => end(e))
  })
}
