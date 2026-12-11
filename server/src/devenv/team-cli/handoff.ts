// The server's side of a team CLI tool's token handoff (scripts/dev-env/srt/srt-tool.mjs takeToken; docs/AGENTS/plan/
// 20261211-0010-team-cli-run.md scope 2). The run's srt-tool.mjs listens on a one-shot unix socket in the run's own
// TMPDIR before srt makes the sandbox; this connects, sends the one-time key and the token, and waits for "ok". The
// token is never in an argv, a file or a process environment; the key's SHA-256 is all the run's environment holds.
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'

export const HANDOFF_MS = 30_000

/** A one-time key and its SHA-256 (hex) for one run. */
export function handoffKey(): { key: string; sha256: string } {
  const key = crypto.randomBytes(32).toString('hex')
  return { key, sha256: crypto.createHash('sha256').update(key).digest('hex') }
}

/** Sends the token to the run's socket. Resolves when srt-tool.mjs said "ok"; rejects on a timeout or anything else. */
export async function sendToken(sock: string, key: string, token: string, o: { ms?: number; alive?: () => boolean } = {}): Promise<void> {
  if (/[\r\n]/.test(token)) throw new Error('a token with a line break')
  const deadline = Date.now() + (o.ms ?? HANDOFF_MS)
  // wait for the socket (srt-tool.mjs makes it as soon as node starts)
  for (;;) {
    let st: fs.Stats | undefined
    try { st = fs.lstatSync(sock) } catch {}
    if (st?.isSocket()) break
    if (st) throw new Error('the handoff path is not a socket')
    if (o.alive && !o.alive()) throw new Error('the run ended before it took its token')
    if (Date.now() > deadline) throw new Error('the run did not open its handoff socket in time')
    await Bun.sleep(50)
  }
  await new Promise<void>((resolve, reject) => {
    const c = net.createConnection(sock)
    let answer = ''
    const t = setTimeout(() => { c.destroy(); reject(new Error('no answer from the run\'s handoff')) }, Math.max(1000, deadline - Date.now()))
    c.setEncoding('utf8')
    c.on('connect', () => c.write(`${key}\n${JSON.stringify({ token })}\n`))
    c.on('data', (d) => { answer += d })
    c.on('close', () => { clearTimeout(t); answer.startsWith('ok') ? resolve() : reject(new Error('the run refused the handoff')) })
    c.on('error', (e) => { clearTimeout(t); reject(e) })
  })
}
