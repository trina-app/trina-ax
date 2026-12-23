// Route module "ws" — owner: component B (docs/WORKPLAN.md).
// GET /api/ws: WebSocket upgrade (off-contract route; protocol in shared/src/api/ws.ts). POST /api/ws/frames: one
// client frame too large for a relayed socket. The hub authenticates
// after the upgrade so the browser sees a close code (4401 sign in, 4403 origin, 4400 bad parameters) instead of
// an opaque failed handshake. A relayed socket comes through here too (relay-client/upgrade.ts gives `server`).
import type { ServerWebSocket } from 'bun'
import { API, FRAME_POST_LIMIT, WS_PATH, WS_PROTOCOL } from '@mycel/shared/api'
import { windowOf } from '../http/window-owner'
import type { RouteModule } from './module'
import type { RealtimeConn } from '../services'
import { fail } from '../http/errors'
import type { AppContextC } from '../http/env'
import { getChatRuntime } from '../chat/runtime'

interface WsData {
  /** hono/bun's websocket handler (main.ts) dispatches to these */
  events: {
    onOpen?(evt: Event, ws: { raw: ServerWebSocket<WsData> }): void
    onMessage?(evt: MessageEvent, ws: { raw: ServerWebSocket<WsData> }): void
    onClose?(evt: CloseEvent, ws: { raw: ServerWebSocket<WsData> }): void
  }
  url: URL
  protocol: string
}

export interface ConnHooks { message: ((d: string) => void)[]; close: (() => void)[]; closed: boolean }

/** Wrap a Bun ServerWebSocket as a RealtimeConn. The hub registers its handlers only after the (async) session
 * lookup; a socket that closed meanwhile calls a late onClose handler at once, so it never stays "open". */
export function bunConn(ws: ServerWebSocket<WsData>, hooks: ConnHooks): RealtimeConn {
  return {
    send(d) { if (!hooks.closed) ws.send(d) },
    close(code, reason) { try { ws.close(code, reason) } catch {} },
    bufferedAmount() { try { return ws.getBufferedAmount() } catch { return 0 } },
    ping() { if (!hooks.closed) ws.ping() },
    onMessage(fn) { hooks.message.push(fn) },
    onClose(fn) { if (hooks.closed) fn(); else hooks.close.push(fn) },
  }
}

export const wsRoutes: RouteModule = {
  name: 'ws',
  owner: 'B',
  register(kit, ctx) {
    kit.raw('GET', WS_PATH, async (c) => {
      if ((c.req.header('upgrade') ?? '').toLowerCase() !== 'websocket') fail('bad_request', 'WebSocket upgrade expected')
      const server = (c.env as { server?: { upgrade(req: Request, o: { data: WsData; headers?: HeadersInit }): boolean } } | undefined)?.server
      if (!server) fail('unavailable', 'WebSockets are not available on this connection')
      const req = c.req.raw
      const info = (c as unknown as AppContextC).get('info')
      const offered = (req.headers.get('sec-websocket-protocol') ?? '').split(',').map((s) => s.trim()).filter(Boolean)
      // answer with our protocol name, never echo the bearer-token protocol
      const chosen = offered.includes(WS_PROTOCOL) ? WS_PROTOCOL : null
      const hooks: ConnHooks = { message: [], close: [], closed: false }
      const data: WsData = {
        url: new URL(req.url),
        protocol: chosen ?? '',
        events: {
          onOpen(_e, ws) {
            const conn = bunConn(ws.raw, hooks)
            void getChatRuntime(ctx).hub.attach(conn, req, info).catch((err: unknown) => {
              ctx.log.error('websocket attach failed', { err })
              conn.close(1011, 'internal error')
            })
          },
          onMessage(e) {
            const d = typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data as ArrayBuffer)
            for (const f of hooks.message) f(d)
          },
          onClose() { hooks.closed = true; for (const f of hooks.close.splice(0)) f() },
        },
      }
      // Bun upgrades only the request object it handed over. Through the office public address that is this object with
      // its url set to https://<host> (http/tunnel.ts withPublicUrl); only on a Bun that refuses that is it a copy, and
      // the original is in env.upgradeReq. The hub checks this one (https Origin, cookie name).
      const original = (c.env as { upgradeReq?: Request } | undefined)?.upgradeReq ?? req
      const ok = server!.upgrade(original, { data, headers: chosen ? { 'Sec-WebSocket-Protocol': chosen } : undefined })
      if (!ok) fail('bad_request', 'WebSocket upgrade failed')
      return new Response(null)
    })

    // one client frame over HTTPS instead of the window's socket (docs/decisions/20261223-large-frames-over-http.md): a
    // large browser.result or local.result that a relayed team's socket would refuse (the relay takes at most 4 MB per
    // message). Only for the window's open socket of this very sign-in (x-mycel-window)
    kit.handle(API.wsFrame, ({ c, body, auth }) => {
      const hub = getChatRuntime(ctx).hub
      const windowId = windowOf(c, hub, auth)
      if (!windowId || !hub.frameFromHttp(auth.user.id, windowId, auth.session.id, body)) fail('not_found')
    }, { jsonLimit: FRAME_POST_LIMIT })
  },
}
