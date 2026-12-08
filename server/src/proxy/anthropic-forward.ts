// The Claude path's forwarding (./model-proxy.ts): the checks of a model request whose proxy token was admitted, the
// real credential of the turn's AI connection put on it (credentials/broker.ts), the answer streamed back as it comes
// and its usage counted. One code for the engine's proxy on 127.0.0.1 and for the dev route on the app's own HTTP server
// (routes/dev-agent.ts, docs/decisions/20261208-dev-mode-local-claude.md), which differs only in what it skips: the
// turn's tool lockdown (`lockdown` false: the person's own CLI sends its stock tools).
import type { Database } from 'bun:sqlite'
import { audit } from '../admin/audit'
import { confidentialTurn, externalSearch } from '../safe-ops/confidential'
import { gatewayModelIds } from '../app-config'
import { accountRefusal, providerError, upstreamSpeaksForAccount } from './anthropic-refusal'
import { aliveSignal, apiError, BETA_RE, checkProxyRequest, checkToolNames, DROP_RESPONSE, expectedAnswer, FORWARD_HEADERS, OWN_LOGIN_UPSTREAM, overBudget, retryAfterSeconds, SERVER_WIDE_403_MS, SHORT_RETRY_S, toolPolicyOf, unreachable, type AdmittedRow, type ProxyOpts, type TokenRow } from './model-proxy'

export interface ForwardOptions {
  /** office own-login: the engine's own credential goes on (ProxyOpts.ownLogin, no broker) */
  own: boolean
  /** check the turn's tool lockdown (checkToolNames); false only on the dev route */
  lockdown: boolean
  /** the request's bytes when the caller read them already (the dev route's bounded read) */
  body?: ArrayBuffer
  /** the client hung up while the answer streamed */
  onStreamCancel?: () => void
}

export type AnthropicForwarder = ReturnType<typeof anthropicForwarder>

export function anthropicForwarder(o: Pick<ProxyOpts, 'db' | 'broker' | 'onTurnEvent' | 'log' | 'fitImages' | 'ownLogin'>) {
  const db: Database = o.db
  // turns told "busy" (a short 429 or a 529) and not yet told it is over: only those hear "busy: off" on the next answer.
  // A turn that ends while busy stays here; the set is emptied when it grows large (the web app clears the line itself)
  const busyTurns = new Set<string>()
  /** AI connections Anthropic refused with an account-level 403 lately (connection id -> when) */
  const recent403 = new Map<string, number>()
  const busy = (turnId: string, on: boolean) => {
    if (on === busyTurns.has(turnId)) return
    if (on) { if (busyTurns.size >= 10_000) busyTurns.clear(); busyTurns.add(turnId) } else busyTurns.delete(turnId)
    o.onTurnEvent?.(turnId, { type: 'busy', on })
  }
  const refusedAudit = (row: TokenRow | null, reason: string, extra: Record<string, unknown> = {}) =>
    audit(db, { actor: row?.user_id ?? null, action: 'proxy.refused', target: row?.turn_id ?? null, detail: { reason, ...(row?.credential_id ? { credentialId: row.credential_id } : {}), ...extra } })

  /** An admitted request on `url` (its path: /v1/messages or /v1/messages/count_tokens) for the turn of `row`. */
  async function forward(req: Request, url: URL, row: AdmittedRow, f: ForwardOptions): Promise<Response> {
    if (!o.broker && !f.own) return apiError(503, 'api_error', 'no AI connection path on this team server')
    const broker = o.broker
    const gateway = broker?.gateway ?? null
    const body = f.body ?? await req.arrayBuffer()
    let parsed: unknown = null
    try { if (body.byteLength) parsed = JSON.parse(new TextDecoder().decode(body)) } catch {}
    const refused = (confidentialTurn(db,row.turn_id) && externalSearch(parsed) ? 'search is disabled for this confidential conversation' : null)
      ?? checkProxyRequest(req.method, url, parsed, gateway ? new Set(gatewayModelIds(gateway)) : undefined)
    if (refused) {
      refusedAudit(row, refused)
      o.onTurnEvent?.(row.turn_id, { type: 'refused', reason: refused.slice(0, 200) })
      return apiError(403, 'permission_error', `refused by the team server: ${refused}`)
    }
    // the lockdown of the turn's tools, for the main AI and every sub-agent alike: the answer stops (M1). Not on the dev
    // route: the person's own CLI runs its stock tools on their computer (Bash, Read, Edit, …), none of ours
    const outside = f.lockdown ? checkToolNames(parsed, toolPolicyOf(row)) : null
    if (outside) {
      refusedAudit(row, outside)
      o.log?.warn('model request refused: tools outside the lockdown', { turn: row.turn_id, reason: outside })
      o.onTurnEvent?.(row.turn_id, { type: 'lockdown', reason: outside })
      return apiError(403, 'permission_error', `refused by the team server: ${outside}`)
    }
    // 403, not 429: the SDK retries a 429 by itself (design tab 1 "예산 초과")
    if (overBudget(db, row.user_id, row.turn_id, row.budget_usd)) {
      o.onTurnEvent?.(row.turn_id, { type: 'budget' })
      return apiError(403, 'permission_error', 'budget_exceeded')
    }
    // office own-login: the engine's own credential, exactly one kind, on to the fixed upstream
    const ownCred = () => {
      const bearer = req.headers.get('authorization')?.replace(/^Bearer\s+/i, '').trim() ?? ''
      const key = req.headers.get('x-api-key')?.trim() ?? ''
      if (!bearer === !key) return { ok: false as const, status: 401, type: 'authentication_error', message: 'the engine sent no Claude login', event: undefined, retryAfter: undefined }
      return { ok: true as const, credentialId: '', upstream: o.ownLogin?.upstream ?? OWN_LOGIN_UPSTREAM,
        inject: bearer ? { type: 'anthropic-bearer' as const, token: bearer } : { type: 'anthropic-x-api-key' as const, key } }
    }
    const cred = broker ? await broker.forRequest({ credentialId: row.credential_id, family: row.family, turnId: row.turn_id, userId: row.user_id }, 'anthropic') : ownCred()
    if (!cred.ok) {
      if (cred.event) o.onTurnEvent?.(row.turn_id, cred.event)
      return apiError(cred.status, cred.type, cred.message, cred.retryAfter ? { 'retry-after': String(cred.retryAfter) } : {})
    }

    const headers = new Headers()
    for (const k of FORWARD_HEADERS) { const v = req.headers.get(k); if (v) headers.set(k, v) }
    // the body that goes out is the one checked above, written again: a raw body could say more than JSON.parse
    // saw (a duplicate key: JSON.parse keeps the last, another parser the first, e.g. a refused tool list)
    headers.set('content-type', 'application/json')
    if (o.fitImages && url.pathname.startsWith('/v1/messages')) {
      try {
        const fit = await o.fitImages(parsed, req.signal)
        if (fit && (fit.shrunk || fit.dropped || fit.pending)) o.log?.debug?.('model request images fitted', { turn: row.turn_id, ...fit, bodyBytes: body.byteLength })
      } catch (e) {
        if (req.signal.aborted) return unreachable(req)
        o.log?.warn('model request images not fitted', { turn: row.turn_id, err: (e as Error).message?.slice(0, 120) })
      }
    }
    const outBody = JSON.stringify(parsed)
    const beta = new Set((headers.get('anthropic-beta') ?? '').split(',').map((s) => s.trim()).filter((s) => BETA_RE.test(s)))
    if (cred.inject.type === 'anthropic-x-api-key') { headers.set('x-api-key', cred.inject.key); beta.delete('oauth-2025-04-20') }
    else if (cred.inject.type === 'anthropic-bearer') {
      headers.set('authorization', 'Bearer ' + cred.inject.token)
      beta.add('oauth-2025-04-20')
    } else return apiError(403, 'permission_error', 'this AI connection is not for Claude')
    if (beta.size) headers.set('anthropic-beta', [...beta].join(','))
    else headers.delete('anthropic-beta')

    // a gateway's turn is priced by the id it was asked for (server.json prices), not by what the answer calls it
    let model = String((parsed as { model?: unknown }).model ?? 'unknown')
    const answerModel = (m: unknown) => (!gateway && typeof m === 'string' ? m : model)
    // the engine hanging up (turn stopped) cancels the upstream request too
    const abort = new AbortController()
    req.signal.addEventListener('abort', () => abort.abort(), { once: true })
    let up: Response
    // when it went out: a refusal of a request sent before a passed check belongs to that check (credentials/confirm.ts)
    const sentAt = Date.now()
    try {
      // never follow a redirect: it would carry the request (and an x-api-key, which fetch keeps across origins) to
      // another host, or the real credential to a path the rules above do not allow
      up = await fetch(cred.upstream.replace(/\/$/, '') + url.pathname + url.search, { method: 'POST', headers, body: outBody, signal: abort.signal, redirect: 'manual' })
    } catch {
      return unreachable(req)
    }
    if (up.status >= 300 && up.status < 400) {
      await up.body?.cancel().catch(() => {})
      return apiError(502, 'api_error', 'the model service answered with a redirect; it is not followed')
    }
    const outHeaders = new Headers()
    for (const [k, v] of up.headers) if (!DROP_RESPONSE.has(k.toLowerCase())) outHeaders.set(k, v)

    // a free-roam demo (credentials/broker.ts freeRoam): its one connection is a stand-in that the demo gate swaps for
    // the real one, so whatever the upstream answers says nothing about it; nothing is marked and the answer goes on as it
    // came (the gate words its errors itself)
    const marks = !!broker && !broker.freeRoam
    // ...but the demo gate's own stop (its daily cap or its pause: a 403 budget_exceeded, the shape this proxy gives) ends
    // the turn on the budget path, like the demo limit
    if (up.status === 403 && broker?.freeRoam) {
      const text = await up.text()
      let gateStop = false, until: string | undefined
      try {
        const e = (JSON.parse(text) as { error?: { type?: unknown; message?: unknown; resume_at?: unknown } }).error
        gateStop = e?.type === 'budget_exceeded' || e?.message === 'budget_exceeded'
        // the gate's AI account is resting until a time it knows (the gate's rest stop): only a sane ISO time
        const at = typeof e?.resume_at === 'string' && e.resume_at.length <= 40 ? Date.parse(e.resume_at) : NaN
        if (Number.isFinite(at)) until = new Date(at).toISOString()
      } catch {}
      if (gateStop) o.onTurnEvent?.(row.turn_id, { type: 'budget', demoRest: true, ...(until ? { until } : {}) })
      return new Response(text, { status: up.status, headers: outHeaders })
    }
    // A refusal the free check does not confirm (credentials/confirm.ts): nothing is marked and no account event goes
    // to the turn; the engine gets a 529, which its SDK retries on the same account (a retry never runs a tool twice,
    // unlike moving the turn to another account after a tool ran). A refusal again marks it.
    const checkPassed = (status: number) => {
      o.log?.warn('model proxy: a refusal of an AI connection was not confirmed by its free check; the engine retries', { turn: row.turn_id, credential: cred.credentialId, status })
      busy(row.turn_id, true)
      return apiError(529, 'overloaded_error', 'the AI account is being checked again; try again')
    }
    if (up.status === 401 && broker && marks) {
      // this connection only, once its free check agrees: marked refused (the owner is told), the turn moves to
      // another connection or ends
      const text = await up.text().catch(() => '')
      const seen = { status: 401, code: 'upstream_401', error: providerError(401, text) }
      const r = 'kind' in cred ? await broker.confirmRefusal(cred.credentialId, sentAt, seen) : 'marked'
      if (r === 'passed') return checkPassed(401)
      o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'invalid' })
      return new Response(text, { status: up.status, headers: outHeaders })
    }
    // Anthropic's own refusal of the account (a subscription that ended, an API key out of credit, an account switched
    // off): marked, so it is not "healthy" again on the next turn, and the turn moves on (QA TC-4835,
    // ./anthropic-refusal.ts). Any other 403 skips the account in this turn only. Only /v1/messages, only an answer
    // in Anthropic's error shape with a request-id, only from Anthropic itself (never a gateway or another upstream).
    if ((up.status === 400 || up.status === 402 || up.status === 403) && broker && marks && 'kind' in cred && upstreamSpeaksForAccount(cred.upstream, !!gateway)) {
      const text = await up.text()
      let r = accountRefusal({ path: url.pathname, status: up.status, body: text, requestId: up.headers.get('request-id'), kind: cred.kind })
      if (r?.action === 'invalid' && up.status === 403) {
        // two different accounts refused with a 403 within a few minutes: more likely this server (a region, an IP)
        // than both accounts, so nothing is marked, the account is only skipped
        const now = Date.now()
        for (const [id, at] of recent403) if (now - at > SERVER_WIDE_403_MS) recent403.delete(id)
        const others = [...recent403.keys()].some((id) => id !== cred.credentialId)
        recent403.set(cred.credentialId, now)
        if (others) r = { action: 'skip' }
      }
      if (r?.action === 'invalid') {
        // an account-level 403 is confirmed by the free check first; a billing answer is marked as it came
        if (up.status === 403 && (await broker.confirmRefusal(cred.credentialId, sentAt, { status: 403, code: r.code, error: r.error })) === 'passed') return checkPassed(403)
        if (up.status !== 403) broker.markInvalid(cred.credentialId, r.code, up.status, r.error)
        o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'invalid' })
      } else if (r?.action === 'no_credit') {
        broker.onNoCredit(cred.credentialId)
        o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'no_credit' })
      } else if (r?.action === 'skip') {
        o.log?.warn('model proxy: the provider refused an AI connection (403); it is skipped in this turn', { turn: row.turn_id, credential: cred.credentialId })
        o.onTurnEvent?.(row.turn_id, { type: 'credential', credentialId: cred.credentialId, reason: 'skip' })
      }
      return new Response(text, { status: up.status, headers: outHeaders })
    }
    if (up.status === 429) {
      const s = retryAfterSeconds(up.headers.get('retry-after'))
      if (s !== null && s > SHORT_RETRY_S && broker) {
        // the subscription's own limit: this connection stays out until it resets; the turn moves on or ends
        await up.body?.cancel().catch(() => {})
        const until = new Date(Date.now() + s * 1000)
        // (a free-roam demo's stand-in is never held out: the answer ends, the next one tries the gate again)
        if (marks) broker.onLongLimit(cred.credentialId, until)
        o.onTurnEvent?.(row.turn_id, { type: 'rate_limit', retryAt: until.toISOString(), credentialId: cred.credentialId })
        return apiError(403, 'permission_error', 'subscription_limited', { 'retry-after': String(s) })
      }
      // a short burst limit: status and retry-after as they came, the SDK retries; the person is told it is busy
      busy(row.turn_id, true)
    }
    // 529: the provider is overloaded; the SDK retries it like a short limit
    if (up.status === 529) busy(row.turn_id, true)
    if (up.status >= 200 && up.status < 300) {
      broker?.succeeded(cred.credentialId)
      busy(row.turn_id, false)
    }
    const counts = url.pathname === '/v1/messages' && up.status < 400
    const record = (m: string, u: Record<string, unknown>) => { if (broker && Object.keys(u).length) broker.record(cred.credentialId, row.turn_id, m, u) }
    if (counts && (up.headers.get('content-type') ?? '').includes('text/event-stream') && up.body) {
      // pass the stream through as it arrives while reading usage from message_start / message_delta. Input and
      // cache numbers come from message_start, output from the last message_delta (a running total, not added up).
      const usage: Record<string, unknown> = {}
      let buf = ''
      let recorded = false
      const done = () => { if (!recorded) { recorded = true; record(model, usage) } }
      const dec = new TextDecoder()
      const reader = up.body.getReader()
      const alive = aliveSignal(row.turn_id, o.onTurnEvent)
      const scan = (chunk: Uint8Array) => {
        buf += dec.decode(chunk, { stream: true })
        let i
        while ((i = buf.indexOf('\n')) >= 0) {
          const l = buf.slice(0, i).trim(); buf = buf.slice(i + 1)
          if (!l.startsWith('data:')) continue
          try {
            const ev = JSON.parse(l.slice(5))
            if (ev.type === 'message_start') { Object.assign(usage, ev.message?.usage ?? {}); model = answerModel(ev.message?.model) }
            if (ev.type === 'message_delta' && ev.usage) Object.assign(usage, ev.usage)
          } catch {}
        }
        if (buf.length > 1 << 20) buf = '' // no line that long in a real stream
      }
      const stream = new ReadableStream<Uint8Array>({
        async pull(ctl) {
          try {
            const { value, done: end } = await reader.read()
            if (end) { done(); ctl.close(); return }
            ctl.enqueue(value)
            alive()
            scan(value)
          } catch (e) {
            done() // the stream broke off: what was seen so far still counts
            ctl.error(e)
          }
        },
        cancel() { done(); abort.abort(); reader.cancel().catch(() => {}); f.onStreamCancel?.() },
      }, { highWaterMark: 0 })
      return new Response(stream, { status: up.status, headers: outHeaders })
    }
    const text = await up.text()
    if (counts) try { const j = JSON.parse(text); if (j.usage) record(answerModel(j.model), j.usage) } catch {}
    // a gateway without token counting (OpenRouter answers 404): passed on as it came, not logged as a failure (a
    // side request; the answer itself is on /v1/messages, and the connection stays as it is)
    if (gateway && up.status === 404 && url.pathname === '/v1/messages/count_tokens') return expectedAnswer(new Response(text, { status: up.status, headers: outHeaders }))
    return new Response(text, { status: up.status, headers: outHeaders })
  }
  return { forward, refusedAudit }
}
