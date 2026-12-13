// Streams the team server answers with, sent by Bun.serve without the Bun 1.3.12 crash.
//
// Bun 1.3.12 crashes the whole process (segfault in RequestContext.onAbort) when a client hangs up while Bun.serve
// sends a JavaScript ReadableStream that is waiting (an async pull, or a start() that enqueues later) and the stream
// then ends: oven-sh/bun#32111, fixed upstream after 1.3.14 by oven-sh/bun#32120. A Bun "direct" stream, which writes
// to the socket itself, does not take that path (proxy/model-proxy.ts passAnswer, PR #1467).
//
// A route marks the stream it answers with (served); directFetch (http/tunnel.ts), the one place where an answer goes
// to Bun.serve, sends a marked stream through a direct stream (directAnswer). The same answer read by JavaScript (the
// relay client, app.fetch in tests) keeps the route's own stream: a direct stream read with a reader has its pull
// called again and again, so it must only ever reach Bun.serve.
//
// Only on a Bun with the bug (before 1.4.0; the fix was merged 2026-06-21, between 1.3.14 and 1.4.0): a direct stream
// reads the route's stream as fast as it can, and Bun 1.4 applies backpressure to a plain stream (a slow client slows
// the reads; measured on 1.4.4: 4 MB read ahead instead of the whole file). Bun 1.3.12 has none for either kind.

const marked = new WeakMap<Request, ReadableStream<Uint8Array>>()

/** whether directAnswer sends marked streams direct: on a Bun with oven-sh/bun#32111 (tests turn it on) */
export const servedDirect = { on: Bun.semver.order(Bun.version, '1.4.0') < 0 }

/** `body` is what the answer to `req` streams: if Bun.serve sends it, it goes out through a direct stream. Anything
 * that is not a JavaScript ReadableStream (a Bun.file, bytes, null) is left as it is. */
export function served<B>(req: Request, body: B): B {
  if (body instanceof ReadableStream) marked.set(req, body as ReadableStream<Uint8Array>)
  return body
}

/** The answer as Bun.serve should send it: a marked stream (served) of one of `reqs` goes out through a direct
 * stream; any other answer as it is. */
export function directAnswer(reqs: readonly Request[], res: Response): Response {
  if (!res || !servedDirect.on) return res // (a WebSocket upgrade answers nothing)
  for (const req of reqs) {
    const body = marked.get(req)
    if (!body) continue
    marked.delete(req)
    // only the very stream the route made (a later handler may have answered something else)
    if (res.body !== body) return res
    return new Response(directStream(body, req.signal), { status: res.status, statusText: res.statusText, headers: res.headers })
  }
  return res
}

/**
 * `body` through a Bun direct stream: each chunk written and flushed as it comes. When the client leaves (Bun cancels
 * the direct stream, and `signal`, the request's, aborts) `body` is cancelled, so the route's stream releases what it
 * holds. A `body` that fails part-way ends the answer there, as Bun ends a failing stream of its own.
 */
export function directStream(body: ReadableStream<Uint8Array>, signal: AbortSignal): ReadableStream<Uint8Array> {
  const reader = body.getReader()
  let left = false
  const leave = () => { if (!left) { left = true; reader.cancel().catch(() => {}) } }
  if (signal.aborted) leave()
  else signal.addEventListener('abort', leave, { once: true })
  const source: Bun.DirectUnderlyingSource<Uint8Array> = {
    type: 'direct',
    async pull(ctl) {
      let ended = false
      try {
        for (;;) {
          const { value, done } = await reader.read()
          if (done) { ended = true; break }
          if (left) break
          ctl.write(value)
          const f = ctl.flush()
          if (f instanceof Promise) f.catch(() => {})
        }
      } catch {} // the route's stream failed, the hang-up cancelled it, or the socket refused a write: it ends here
      signal.removeEventListener('abort', leave)
      // not read to its end (a write to a closed socket threw before Bun cancelled): the route's stream releases
      // what it holds now (a file descriptor, the zip generator)
      if (!ended) leave()
      try { ctl.close() } catch {}
    },
    cancel: leave,
  }
  // (the DOM typings this project loads hide Bun's direct-source constructor)
  return new ReadableStream<Uint8Array>(source as unknown as UnderlyingDefaultSource<Uint8Array>)
}
