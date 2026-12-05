// The instances' model upstream, on its own loopback port. Each instance's model proxy sends its requests to
// http://127.0.0.1:<port>/i/<id>.<secret>/v1/messages (engine.modelUpstreams.anthropic), with a DUMMY credential.
// Here the path secret is checked, the dummy is dropped and the ONE real credential (a 0600 file) is put on instead.
// Only POST /v1/messages and /v1/messages/count_tokens pass. Answers come back with an allowlist of headers; every
// failure is the neutral answer of ./model.ts, except "prompt is too long" (passed through) and the daily cap / PAUSE
// (403 budget_exceeded).
import fs from 'node:fs'
import http from 'node:http'
import type { GateConfig } from './config.ts'
import { readSecretFile } from './config.ts'
import type { GateLog } from './log.ts'
import {
  BUDGET_STATUS, FORWARD_REQUEST_HEADERS, NEUTRAL_HEADERS, NEUTRAL_STATUS, SseRewriter, allowedResponseHeaders, betaFor,
  budgetError, isPromptTooLong, mergeUsage, neutralError, nextUtcDay, pinModel, restError, visitorWeighted, weighted, type Usage,
} from './model.ts'
import type { Instance } from './pool.ts'
import type { GateState } from './state.ts'
import type { GateStats } from './stats.ts'

const PATH_RE = /^\/i\/([0-9a-f]{8})\.([A-Za-z0-9_-]{43})(\/v1\/messages(?:\/count_tokens)?)$/
const MAX_BODY = 64 * 1024 * 1024
const MAX_COOLDOWN_S = 3600
/** A counting semaphore with a wait limit. */
export class Semaphore {
  active = 0
  private queue: Array<(ok: boolean) => void> = []
  private max: number
  constructor(max: number) { this.max = max }
  get waiting() { return this.queue.length }
  acquire(waitMs: number): Promise<boolean> {
    if (this.active < this.max) { this.active++; return Promise.resolve(true) }
    return new Promise((resolve) => {
      const done = (ok: boolean) => { clearTimeout(t); resolve(ok) }
      const t = setTimeout(() => { const i = this.queue.indexOf(done); if (i >= 0) this.queue.splice(i, 1); resolve(false) }, waitMs)
      this.queue.push(done)
    })
  }
  release(): void {
    const next = this.queue.shift()
    if (next) next(true) // the slot passes straight on
    else this.active = Math.max(0, this.active - 1)
  }
}

export interface UpstreamDeps {
  cfg: GateConfig
  log: GateLog
  state: GateState
  stats: GateStats
  paused: () => boolean
  instance: (id: string, secret: string) => Instance | null
}

export interface UpstreamStatus {
  streams: number; waiting: number; cooldownUntil: string | null
  /** the API key is resting at its rate limit until about this time (the 429's retry-after, at most an hour): the
   * landing page says so and every model call gets the rest stop with this time. null: not resting */
  restUntil: string | null
  lastStatus: number | null; credentialRefusedAt: string | null
}

export function createUpstream(d: UpstreamDeps) {
  const sem = new Semaphore(d.cfg.limits.maxStreams)
  /** each instance's own stream limit, inside the global one: one visitor never takes every stream */
  const perInstance = new Map<string, Semaphore>()
  const instanceSem = (id: string) => {
    let s = perInstance.get(id)
    if (!s) { s = new Semaphore(d.cfg.limits.streamsPerInstance); perInstance.set(id, s) }
    return s
  }
  const dropIdle = (id: string, s: Semaphore) => { if (s.active === 0 && s.waiting === 0 && perInstance.get(id) === s) perInstance.delete(id) }
  let cooldownUntil = 0
  let lastStatus: number | null = null
  let credentialRefusedAt: number | null = null
  let cred: { mtime: number; value: string } | null = null
  const credential = (): string => {
    const st = fs.statSync(d.cfg.ai.credentialFile)
    if (!cred || cred.mtime !== st.mtimeMs) cred = { mtime: st.mtimeMs, value: readSecretFile(d.cfg.ai.credentialFile) }
    return cred.value
  }

  const send = (res: http.ServerResponse, status: number, body: unknown, headers: Record<string, string> = NEUTRAL_HEADERS) => {
    if (res.headersSent) { res.destroy(); return }
    res.writeHead(status, headers)
    res.end(typeof body === 'string' ? body : JSON.stringify(body))
  }
  const neutral = (res: http.ServerResponse) => send(res, NEUTRAL_STATUS, neutralError())
  const overCap = () => d.paused() || d.state.dailyTokens() >= d.cfg.limits.dailyWeightedTokens

  /** a 429 pauses calls for its retry-after (at most an hour; 30 s when it names none). The rate-limit headers are read
   * here only for that and are never passed on */
  const noteLimits = (h: Headers, status: number) => {
    if (status !== 429) return
    const now = Date.now()
    const ra = Number(h.get('retry-after'))
    const until = now + Math.min(Number.isFinite(ra) && ra > 0 ? ra : 30, MAX_COOLDOWN_S) * 1000
    if (until > cooldownUntil) { cooldownUntil = until; d.log.warn('upstream limited: calls wait', { untilMs: until - now }) }
  }
  /** resting at the key's rate limit: the time the AI is expected back, else 0 */
  const restingUntil = (now = Date.now()): number => (now < cooldownUntil ? cooldownUntil : 0)
  /** the rest stop: a 403 budget stop with the time (model.ts restError), never "busy" on every try */
  const rest = (res: http.ServerResponse, until: number) => send(res, BUDGET_STATUS, restError(until))

  const count = (inst: Instance, u: Usage) => {
    // the day, the stats and the log: the account's true use (cache writes counted fully)
    const w = weighted(u)
    if (w > 0) { d.state.addTokens(w); d.stats.bump(inst.locale, 'tokens', w) }
    // the visitor: what the instance counts against its demo limit (cache writes at 0.1, model.ts visitorWeighted)
    const v = visitorWeighted(u)
    if (v > 0) {
      inst.tokens += v
      // the instance's own demo limit (the gate's cap without its margin): counted once per visitor
      if (!inst.hitLimit && inst.cap > 0 && inst.tokens >= inst.cap / d.cfg.limits.instanceCapMargin) { inst.hitLimit = true; d.stats.bump(inst.locale, 'hitLimit') }
    }
    // one line per completed request, to work out later what one visitor and one question cost (the usage fields as the
    // API reported them: counts only)
    d.log.info('upstream usage', {
      instance: inst.id, tokens: Math.max(0, w), visitor: Math.max(0, v),
      in: u.input_tokens ?? 0, cw: u.cache_creation_input_tokens ?? 0, cr: u.cache_read_input_tokens ?? 0, out: u.output_tokens ?? 0,
    })
  }

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x')
    const m = PATH_RE.exec(url.pathname)
    if (!m || req.method !== 'POST') return send(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } })
    for (const [k, v] of url.searchParams) if (k !== 'beta' || v !== 'true') return send(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } })
    const inst = d.instance(m[1]!, m[2]!)
    if (!inst) {
      d.log.warn('model request with a wrong path secret', { instance: m[1] })
      return send(res, 404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } })
    }
    const apiPath = m[3]!
    const messages = apiPath === '/v1/messages'
    if (overCap()) {
      d.log.info('model request stopped: daily cap or pause', { instance: inst.id })
      // the daily cap starts again at the next UTC day: the visitor is told when; PAUSE has no time
      return d.paused() ? send(res, BUDGET_STATUS, budgetError()) : rest(res, nextUtcDay())
    }
    // the gate's own per-visitor cap (the instance's demo limit with a margin): the instance stops itself first; this
    // holds even if its own count went wrong
    if (inst.cap > 0 && inst.tokens >= inst.cap) {
      d.log.info('model request stopped: instance cap', { instance: inst.id, tokens: inst.tokens, cap: inst.cap })
      return send(res, BUDGET_STATUS, budgetError())
    }
    // the key is resting at its rate limit: the rest stop with its time, before anything goes upstream (no tokens, no
    // question used)
    const resting = restingUntil()
    if (resting) return rest(res, resting)

    // the request body (the instance's proxy checked it; it is passed on as it came)
    const chunks: Buffer[] = []
    let size = 0
    try {
      for await (const c of req) { size += (c as Buffer).length; if (size > MAX_BODY) throw new Error('too large'); chunks.push(c as Buffer) }
    } catch { return neutral(res) }
    // the model pin: a model outside the allow-list becomes the default Sonnet (model.ts pinModel says why)
    const pinned = pinModel(Buffer.concat(chunks), d.cfg.ai.models, d.cfg.ai.defaultModel)
    if (pinned.was !== null) d.log.info('model request: model pinned', { instance: inst.id, asked: pinned.was, sent: d.cfg.ai.defaultModel })

    // a stream of this instance's own, then one of the gate's; both within the same wait
    const waitUntil = Date.now() + d.cfg.limits.streamWaitMs
    const own = instanceSem(inst.id)
    if (!(await own.acquire(d.cfg.limits.streamWaitMs))) { dropIdle(inst.id, own); d.log.warn('model request: instance stream limit', { instance: inst.id }); return neutral(res) }
    if (!(await sem.acquire(Math.max(0, waitUntil - Date.now())))) {
      own.release(); dropIdle(inst.id, own)
      d.log.warn('model request: no free stream', { instance: inst.id })
      return neutral(res)
    }
    let released = false
    const release = () => { if (!released) { released = true; sem.release(); own.release(); dropIdle(inst.id, own) } }
    res.on('close', release)
    const abort = new AbortController()
    res.on('close', () => { if (!res.writableFinished) abort.abort() })

    const headers: Record<string, string> = {}
    for (const k of FORWARD_REQUEST_HEADERS) { const v = req.headers[k]; if (typeof v === 'string' && v) headers[k] = v }
    let secret: string
    try { secret = credential() } catch (e) { d.log.error('credential file unreadable', { error: String((e as Error).message).slice(0, 120) }); release(); return neutral(res) }
    headers['x-api-key'] = secret
    const beta = betaFor(headers['anthropic-beta'])
    if (beta) headers['anthropic-beta'] = beta
    else delete headers['anthropic-beta']

    let up: Response
    try {
      up = await fetch(d.cfg.ai.upstream + apiPath + url.search, { method: 'POST', headers, body: new Uint8Array(pinned.body), redirect: 'manual', signal: abort.signal })
    } catch {
      if (!abort.signal.aborted) d.log.warn('upstream unreachable', { instance: inst.id })
      release()
      return neutral(res)
    }
    lastStatus = up.status
    noteLimits(up.headers, up.status)
    const raw: Record<string, string> = {}
    up.headers.forEach((v, k) => { raw[k] = v })
    const outHeaders = allowedResponseHeaders(raw)

    if (up.status < 200 || up.status >= 300) {
      let text = ''
      try { text = await up.text() } catch {}
      release()
      if (isPromptTooLong(up.status, text)) return send(res, 400, text, { 'content-type': 'application/json', 'cache-control': 'no-store' })
      let type = ''
      try { type = String((JSON.parse(text) as { error?: { type?: unknown } }).error?.type ?? '').slice(0, 40) } catch {}
      if (up.status === 401 || up.status === 403) credentialRefusedAt = Date.now()
      // a 429 just started a rest: this turn reads the same as the next ones
      const restNow = restingUntil()
      if (restNow) { d.log.warn('upstream limited: answered with the rest stop', { instance: inst.id, status: up.status, type, path: apiPath }); return rest(res, restNow) }
      d.log.warn('upstream error answered neutrally', { instance: inst.id, status: up.status, type, path: apiPath })
      return neutral(res)
    }

    const sse = (up.headers.get('content-type') ?? '').includes('text/event-stream')
    if (!sse || !up.body) {
      let text = ''
      try { text = await up.text() } catch { release(); return neutral(res) }
      release()
      if (messages) {
        try {
          const j = JSON.parse(text) as { type?: unknown; usage?: unknown }
          if (j?.type === 'error') return neutral(res)
          const u: Usage = {}
          mergeUsage(u, j?.usage)
          count(inst, u)
        } catch {}
      }
      return send(res, up.status, text, { ...outHeaders, 'content-type': outHeaders['content-type'] ?? 'application/json' })
    }

    res.writeHead(up.status, outHeaders)
    const rw = new SseRewriter()
    const dec = new TextDecoder()
    let counted = false
    const finish = () => { if (!counted) { counted = true; if (messages) count(inst, rw.usage) } }
    try {
      for await (const chunk of up.body as unknown as AsyncIterable<Uint8Array>) {
        const out = rw.feed(dec.decode(chunk, { stream: true }))
        if (out && !res.write(out)) await new Promise<void>((ok) => { res.once('drain', ok); res.once('close', ok) })
        if (res.destroyed) break
      }
      const tail = rw.feed(dec.decode()) + rw.end()
      if (tail && !res.destroyed) res.write(tail)
    } catch {
      // the stream broke off upstream: the instance gets the neutral error event, what was used still counts
      if (!res.destroyed && !abort.signal.aborted) res.write(rw.neutralEvent() + '\n\n')
    }
    finish()
    if (rw.sawError) d.log.warn('upstream stream error answered neutrally', { instance: inst.id })
    release()
    if (!res.destroyed) res.end()
  }

  const server = http.createServer((req, res) => {
    handle(req, res).catch((e) => {
      d.log.error('upstream handler failed', { error: String((e as Error)?.message ?? e).slice(0, 200) })
      try { neutral(res) } catch {}
    })
  })
  server.on('upgrade', (_req, sock) => sock.destroy())
  // a long answer can stream for many minutes
  server.requestTimeout = 0
  server.headersTimeout = 60_000
  server.keepAliveTimeout = 5_000

  return {
    server,
    status(): UpstreamStatus {
      const resting = restingUntil()
      return { streams: sem.active, waiting: sem.waiting, cooldownUntil: cooldownUntil > Date.now() ? new Date(cooldownUntil).toISOString() : null, restUntil: resting ? new Date(resting).toISOString() : null, lastStatus, credentialRefusedAt: credentialRefusedAt ? new Date(credentialRefusedAt).toISOString() : null }
    },
  }
}
