// Route module "dev-agent" — owner: component B (docs/WORKPLAN.md). Local Claude Code
// (docs/decisions/20261208-dev-mode-local-claude.md; contract: shared/src/api/dev-agent.ts):
//   POST /api/dev-agent/turns/:turnId/events            the desktop app: the CLI's stream-json lines, or its end
//   POST /api/dev-agent/turns/:turnId/ask               the desktop app: a permission prompt (long-polls, `pending`)
//   POST /api/dev-agent/turns/:turnId/token             the desktop app: a fresh dev token (the previous one ends soon)
//   POST /api/dev-agent/turns/:turnId/mcp               the desktop app: the CLI's MCP message to the team's tools
//                                                        (the session AND the turn's dev token; chat/dev-agent-team.ts)
//   POST /api/dev-agent/turns/:turnId/asks/:askId/answer the page: the person's answer on the card
//   GET/PUT /api/chats/:id/dev-agent                    the chat's permission mode
//   POST /api/dev-proxy/v1/messages(/count_tokens)      the CLI's model calls (through the app's forwarder)
// Everything here is the person's own: a turn of theirs that runs as Local Claude Code; anything else is the same 404.
// The dev proxy needs the session (the kit) AND the turn's dev token, of the same person, while that turn runs.
import { API, DEV_PROXY_PATH, DEV_TOKEN_HEADER, type DevAgentAskResult } from '@mycel/shared/api'
import type { Database } from 'bun:sqlite'
import type { RouteModule } from './module'
import { fail } from '../http/errors'
import { getChatRuntime, type ChatRuntime } from '../chat/runtime'
import { devAgentSettings, setDevAgentMode } from '../chat/dev-agent'
import { apiError, DEV_TOKEN_FAMILY, tokenRow, type AdmittedRow } from '../proxy/model-proxy'
import { audit } from '../admin/audit'
import { engineOn } from '../admin/engine-choice'
import type { TurnExec } from '../chat/turn'
import { DevTeamMcp } from '../chat/dev-agent-team'

/** while a team tool call waits (a card), a comment goes out this often */
export const DEV_TEAM_MCP_PING_MS = 15_000

/** the person's own running Local Claude Code turn, or null (also while Admin › Engines has the engine off: switching it
 * off stops its turns, chat/runtime.ts stopLocalClaudeTurns, and refuses here at once) */
export function ownDevTurn(rt: Pick<ChatRuntime, 'execFor' | 'ctx'>, turnId: string, userId: string): TurnExec | null {
  if (!engineOn(rt.ctx, 'local-claude')) return null
  const exec = rt.execFor(turnId)
  if (!exec || exec.spec.userId !== userId || !exec.devAgent || exec.status !== 'running' || exec.stopReason) return null
  return exec
}

/**
 * The dev route's token check: a `dev` token (proxy/model-proxy.ts issueDevToken), not revoked or expired, of the person
 * whose session sent it, for a Local Claude Code turn of theirs that runs now. A server turn's `mpx_` token, another
 * person's, an ended or stopped turn's: refused. Returns the row as the Claude path's (its AI connection) or a refusal.
 */
export function admitDev(db: Database, rt: Pick<ChatRuntime, 'execFor' | 'ctx'>, tok: string | null | undefined, userId: string): AdmittedRow | Response {
  const t = (tok ?? '').trim()
  if (!t) return apiError(401, 'authentication_error', 'missing dev token')
  const row = tokenRow(db, t)
  if (!row || row.revoked_at || row.expires_at < new Date().toISOString()) return apiError(401, 'authentication_error', 'invalid dev token')
  const refuse = (reason: string) => {
    try { audit(db, { actor: userId, action: 'proxy.refused', target: row.turn_id, detail: { reason, path: DEV_PROXY_PATH } }) } catch {}
    return apiError(403, 'permission_error', `refused by the team server: ${reason}`)
  }
  if (row.family !== DEV_TOKEN_FAMILY) return refuse('not a Local Claude Code token')
  if (row.user_id !== userId) return refuse('the token is another person\'s')
  if (!ownDevTurn(rt, row.turn_id, userId)) return apiError(401, 'authentication_error', 'the turn is not running')
  return { ...row, family: 'anthropic' }
}

async function readAll(body: AsyncIterable<Uint8Array>): Promise<ArrayBuffer> {
  const parts: Uint8Array[] = []
  let n = 0
  for await (const p of body) { parts.push(p); n += p.byteLength }
  const out = new Uint8Array(n)
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.byteLength }
  return out.buffer
}

export const devAgentRoutes: RouteModule = {
  name: 'dev-agent',
  owner: 'B',
  register(kit, ctx) {
    const rt = getChatRuntime(ctx)
    const turnOf = (turnId: string, userId: string) => ownDevTurn(rt, turnId, userId) ?? fail('not_found')

    kit.handle(API.devAgentEvents, ({ params, body, auth }) => {
      const exec = turnOf(params.turnId, auth.user.id)
      const r = exec.devAgent!.ingest(body)
      if (r === 'gap') fail('conflict', undefined, { params: { reason: 'seq_gap' } })
      if (r === 'ended') fail('not_found')
      return r as Exclude<typeof r, 'gap' | 'ended'>
    }, { jsonLimit: 24 * 1024 * 1024 })

    kit.handle(API.devAgentAsk, async ({ params, body, auth }): Promise<DevAgentAskResult> => {
      const exec = turnOf(params.turnId, auth.user.id)
      return exec.devAgent!.ask(body, devAgentSettings(ctx.db, exec.spec.chatId, exec.spec.userId))
    }, { jsonLimit: 1024 * 1024 })

    // a fresh dev token while the CLI runs (DEV_TOKEN_RENEW_MS): the same turn, person and AI connection
    kit.handle(API.devAgentToken, ({ params, auth }) => {
      const exec = turnOf(params.turnId, auth.user.id)
      const r = exec.devAgent!.renewToken()
      if (!r) fail('not_found')
      return r!
    })

    // the team's tools (docs/decisions/20261208-local-claude-team-tools.md): one JSON-RPC message of the CLI, through the
    // app's forwarder. The session (the kit: the person, CSRF) and the turn's dev token, for exactly this turn. A tool
    // call answers as an event stream: a comment at once (the relay wants the head within 100 s) and every 15 s while a
    // card waits (the app server's idle limit), then the result
    kit.handle(API.devAgentTeamMcp, async ({ c, params, body, auth }) => {
      const admitted = admitDev(ctx.db, rt, c.req.header(DEV_TOKEN_HEADER), auth.user.id)
      if (admitted instanceof Response) return admitted
      const exec = ownDevTurn(rt, params.turnId, auth.user.id)
      if (!exec || admitted.turn_id !== params.turnId || !exec.devTeam) return apiError(404, 'not_found_error', 'no team tools for this turn')
      const team = exec.devTeam
      let msg: unknown = null
      try { msg = JSON.parse(new TextDecoder().decode(await readAll(body))) } catch {}
      if (!msg || typeof msg !== 'object' || Array.isArray(msg)) return Response.json({ jsonrpc: '2.0', id: null, error: { code: -32700, message: 'parse error' } }, { status: 400 })
      if (!DevTeamMcp.isCall(msg)) {
        const out = await team.run(msg)
        return out ? Response.json(out) : new Response(null, { status: 202 })
      }
      const enc = new TextEncoder()
      let ping: ReturnType<typeof setInterval> | null = null
      const stream = new ReadableStream<Uint8Array>({
        start(ctl) {
          const put = (s: string) => { try { ctl.enqueue(enc.encode(s)) } catch {} }
          put(': calling\n\n')
          ping = setInterval(() => put(': waiting\n\n'), DEV_TEAM_MCP_PING_MS)
          void team.run(msg).then((out) => {
            if (ping) clearInterval(ping)
            if (out) put(`event: message\ndata: ${JSON.stringify(out)}\n\n`)
            try { ctl.close() } catch {}
          })
        },
        cancel() { if (ping) clearInterval(ping) },
      })
      return new Response(stream, { status: 200, headers: { 'content-type': 'text/event-stream', 'cache-control': 'no-store' } })
    })

    kit.handle(API.devAgentAnswer, ({ params, body, auth }) => {
      const exec = turnOf(params.turnId, auth.user.id)
      if (!exec.devAgent!.answer(params.askId, body.allow, body.always === true, body.answers)) fail('not_found')
    })

    const ownChat = (chatId: string, userId: string) => {
      const chat = rt.store.chatRow(chatId)
      // the person's own private chat only (the engine runs nowhere else): a shared or room chat is the same 404
      if (!chat || chat.deleted_at || chat.user_id !== userId || chat.shared_at || chat.people_shared_at || chat.room_id || chat.side_room_id) fail('not_found')
      return chat!
    }
    kit.handle(API.getDevAgentChat, ({ params, auth }) => {
      ownChat(params.id, auth.user.id)
      return devAgentSettings(ctx.db, params.id, auth.user.id)
    })
    kit.handle(API.setDevAgentMode, ({ params, body, auth }) => {
      ownChat(params.id, auth.user.id)
      // Full access runs everything with no card: only with the composer's second confirm
      if (body.mode === 'full' && body.confirmFull !== true) fail('validation', undefined, { fields: { 'body.confirmFull': 'full access needs confirmFull' } })
      setDevAgentMode(ctx.db, params.id, auth.user.id, body.mode)
      audit(ctx.db, { actor: auth.user.id, action: 'ai.devmode.mode', target: params.id, detail: { mode: body.mode } })
      return devAgentSettings(ctx.db, params.id, auth.user.id)
    })

    // the CLI's model calls: the Claude path's forwarding (proxy/anthropic-forward.ts) without the tool lockdown and
    // without the engine peer check (the session and the token stand for it), the answer streamed as it comes
    const proxied = (path: '/v1/messages' | '/v1/messages/count_tokens') => async ({ c, body, auth }: { c: { req: { raw: Request; header(n: string): string | undefined } }; body: AsyncIterable<Uint8Array>; auth: { user: { id: string } } }) => {
      const admitted = admitDev(ctx.db, rt, c.req.header(DEV_TOKEN_HEADER), auth.user.id)
      if (admitted instanceof Response) return admitted
      const core = await rt.core()
      const fwd = core.proxy?.ready ? core.proxy.devForwarder() : null
      if (!fwd) return apiError(503, 'api_error', 'no AI connection path on this team server')
      const bytes = await readAll(body)
      const req = c.req.raw
      const url = new URL(path + new URL(req.url).search, 'http://dev-proxy.invalid')
      return fwd.forward(req, url, admitted, { own: false, lockdown: false, body: bytes })
    }
    kit.handle(API.devProxyMessages, proxied('/v1/messages'))
    kit.handle(API.devProxyCountTokens, proxied('/v1/messages/count_tokens'))
  },
}
