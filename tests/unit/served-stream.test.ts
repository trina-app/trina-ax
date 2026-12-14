// A route's own stream (sync zip, file ranges, the remote MCP browser stream) goes to Bun.serve through a Bun direct
// stream (server/src/http/served-stream.ts): Bun 1.3.12 crashes in RequestContext.onAbort when a client hangs up on a
// waiting JavaScript stream (oven-sh/bun#32111). The same answer read by JavaScript (relay client, app.fetch) keeps
// the route's stream. The crash itself needs thousands of hang-ups to show; the repro is in the PR.
import { afterAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { directFetch } from '../../server/src/http/tunnel'
import { directAnswer, served, servedDirect } from '../../server/src/http/served-stream'
import { peerIp } from '../../server/src/main'
import { streamFile } from '../../server/src/team-files/download'

const enc = new TextEncoder()
// on by itself only on a Bun with the bug (before 1.4.0, as CI's 1.3.12); the tests check the direct path on any Bun
const wasOn = servedDirect.on
servedDirect.on = true
const cfg = { listen: { host: '127.0.0.1', port: 0 } }

let route: (req: Request) => Response | Promise<Response> = () => new Response('?')
const srv = Bun.serve({ port: 0, hostname: '127.0.0.1', idleTimeout: 0, fetch: directFetch(cfg, (req) => route(req), peerIp) })
const url = `http://127.0.0.1:${srv.port}/`
const W = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-served-'))
afterAll(() => { servedDirect.on = wasOn; srv.stop(true); fs.rmSync(W, { recursive: true, force: true }) })

/** a stream that waits in pull, as the routes' do */
function slow(parts: string[], o: { fail?: boolean; onCancel?: () => void } = {}): ReadableStream<Uint8Array> {
  let i = 0
  return new ReadableStream<Uint8Array>({
    async pull(c) {
      await Bun.sleep(1)
      if (i < parts.length) c.enqueue(enc.encode(parts[i++]!))
      else if (o.fail) c.error(new Error('broke'))
      else c.close()
    },
    cancel() { o.onCancel?.() },
  })
}

describe('served streams', () => {
  test('a marked stream reaches the client whole, with its status and headers', async () => {
    route = (req) => new Response(served(req, slow(['PK', 'zip', '-end'])), { status: 206, headers: { 'content-type': 'application/zip', 'x-test': '1' } })
    const r = await fetch(url)
    expect(r.status).toBe(206)
    expect(r.headers.get('content-type')).toBe('application/zip')
    expect(r.headers.get('x-test')).toBe('1')
    expect(await r.text()).toBe('PKzip-end')
  })

  test('a file Range answer (team-files/download.ts) goes out direct with the right bytes', async () => {
    const bytes = crypto.getRandomValues(new Uint8Array(300_000))
    const abs = path.join(W, 'a.bin')
    fs.writeFileSync(abs, bytes)
    route = (req) => streamFile({ abs, name: 'a.bin', req, disposition: 'attachment', via: 'direct' })
    const r = await fetch(url, { headers: { range: 'bytes=1000-' } })
    expect(r.status).toBe(206)
    expect(r.headers.get('content-range')).toBe(`bytes 1000-${bytes.length - 1}/${bytes.length}`)
    expect(Buffer.from(await r.arrayBuffer()).equals(Buffer.from(bytes.subarray(1000)))).toBe(true)
    // the answer's stream is marked for its request (else it would fall back to the plain stream unseen)
    const req = new Request('http://localhost/a.bin', { headers: { range: 'bytes=1000-' } })
    const res = await streamFile({ abs, name: 'a.bin', req, disposition: 'attachment', via: 'direct' })
    const out = directAnswer([req], res)
    expect(out).not.toBe(res)
    expect(out.headers.get('content-range')).toBe(res.headers.get('content-range'))
    await out.body?.cancel().catch(() => {})
  })

  test('on a Bun without the bug (servedDirect off) a marked answer goes out as it is', () => {
    servedDirect.on = false
    try {
      const req = new Request('http://localhost/')
      const res = new Response(served(req, slow(['x'])))
      expect(directAnswer([req], res)).toBe(res)
    } finally { servedDirect.on = true }
  })

  test('Bun.serve gets a direct stream; read in JavaScript (no directFetch) the route keeps its own stream', async () => {
    const req = new Request('http://localhost/x')
    const body = slow(['a'])
    const res = new Response(served(req, body))
    const out = directAnswer([req], res)
    expect(out).not.toBe(res)
    expect(out.body).not.toBe(body)
    expect(body.locked).toBe(true) // read by the direct stream
    // the relay client and app.fetch never call directAnswer: the answer is the route's own
    const req2 = new Request('http://localhost/y')
    const body2 = slow(['b'])
    const res2 = new Response(served(req2, body2))
    expect(res2.body === body2).toBe(true)
    expect(await res2.text()).toBe('b')
    await out.body?.cancel().catch(() => {})
  })

  test('unmarked answers, and a marked request answered with something else, are passed as they are', async () => {
    const plain = new Response('ok')
    expect(directAnswer([new Request('http://localhost/')], plain)).toBe(plain)
    const req = new Request('http://localhost/')
    served(req, slow(['x']))
    const other = new Response('{"error":"x"}', { status: 500 })
    expect(directAnswer([req], other)).toBe(other)
    // bytes, a Bun.file, null: never marked
    const req3 = new Request('http://localhost/')
    const bytes = new Uint8Array([1, 2])
    expect(served(req3, bytes)).toBe(bytes)
    const res3 = new Response(bytes)
    expect(directAnswer([req3], res3)).toBe(res3)
  })

  test('the client hanging up cancels the route stream', async () => {
    let cancelled = false
    let sent = 0
    route = (req) => new Response(served(req, new ReadableStream<Uint8Array>({
      async pull(c) { await Bun.sleep(5); sent++; c.enqueue(enc.encode('chunk ')) },
      cancel() { cancelled = true },
    })))
    const ac = new AbortController()
    const r = await fetch(url, { signal: ac.signal })
    const rd = r.body!.getReader()
    await rd.read()
    ac.abort()
    for (let i = 0; i < 100 && !cancelled; i++) await Bun.sleep(20)
    expect(cancelled).toBe(true)
    const at = sent
    await Bun.sleep(100)
    expect(sent - at).toBeLessThanOrEqual(1) // no more reads after the hang-up
  })

  test('a route stream that fails part-way ends the answer with what was sent, and the server keeps serving', async () => {
    route = (req) => new Response(served(req, slow(['first '], { fail: true })))
    const got = await fetch(url).then((r) => r.text()).catch(() => 'failed')
    expect(['first ', 'failed']).toContain(got)
    route = (req) => new Response(served(req, slow(['still here'])))
    expect(await (await fetch(url)).text()).toBe('still here')
  })

  test('many hang-ups around the end of short streams: the server stays up', async () => {
    route = (req) => new Response(served(req, new ReadableStream({ async pull(c) { await Bun.sleep(0); c.enqueue(new Uint8Array(8)); c.close() } })))
    const until = Date.now() + 1500
    let ok = 0
    await Promise.all(Array.from({ length: 10 }, async () => {
      while (Date.now() < until) {
        const ac = new AbortController()
        const t = setTimeout(() => ac.abort(), Math.random() * 10)
        try { await (await fetch(url, { signal: ac.signal })).arrayBuffer(); ok++ } catch {}
        clearTimeout(t)
      }
    }))
    expect(ok).toBeGreaterThan(0)
    route = () => new Response('alive')
    expect(await (await fetch(url)).text()).toBe('alive')
  })
})
