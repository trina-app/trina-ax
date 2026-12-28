// A browser WebSocket that reaches the team over the relay takes the same route as a direct one (tab 4 "중계로 들어온
// 요청"): the app (ctx.appFetch, via 'relay') gets the upgrade request with a stand-in for Bun's `server.upgrade`, so
// the route that matches the path decides, with its own checks (Origin, subprotocol, per-address limits) and its own
// refusals as HTTP statuses. When it accepts, its open / message / close handlers (hono/bun's `data.events`) are driven
// by the relay stream, and the `raw` socket they see is the relay's VirtualWebSocket in the shape of a Bun
// ServerWebSocket (routes/ws.ts bunConn). Only keep-alive differs: the relay pings the browser, so ping() does nothing.
// Before 2026-12-23 every relayed WebSocket went to the realtime hub whatever its path, and the browser extension
// (/api/chrome/ws) could not connect to any team reached through the relay.
import type { AppBindings } from '../http/env'
import type { VirtualWebSocket } from '../services'
import type { RelayWsRoute } from './client'

interface WsContextLike { raw: RelaySocketAsBun }
interface WsEvents {
  onOpen?(evt: Event, ws: WsContextLike): void
  onMessage?(evt: MessageEvent, ws: WsContextLike): void
  onClose?(evt: CloseEvent, ws: WsContextLike): void
}
interface UpgradeData { events?: WsEvents }

/** the part of Bun's ServerWebSocket the routes use */
export interface RelaySocketAsBun {
  readonly data: UpgradeData
  send(d: string | Uint8Array): void
  close(code?: number, reason?: string): void
  getBufferedAmount(): number
  ping(): void
}

type AppFetch = (req: Request, env: AppBindings) => Promise<Response>

/** RelayClientOptions.routeWs for this server: route a relayed WebSocket through the app. */
export function routeThroughApp(appFetch: AppFetch): (req: Request, info: { ip: string | null }) => Promise<RelayWsRoute | Response> {
  return async (req, info) => {
    let accepted: { data: UpgradeData; protocol: string } | null = null
    const server = {
      upgrade(_req: Request, o?: { data?: UpgradeData; headers?: HeadersInit }): boolean {
        if (accepted) return false
        accepted = { data: o?.data ?? {}, protocol: new Headers(o?.headers).get('sec-websocket-protocol') ?? '' }
        return true
      },
    }
    const res = await appFetch(req, { ip: info.ip, via: 'relay', server })
    const got = accepted as { data: UpgradeData; protocol: string } | null
    if (!got) return res
    await res.body?.cancel().catch(() => {})
    return { protocol: got.protocol, attach: (ws) => drive(ws, got.data) }
  }
}

function drive(ws: VirtualWebSocket, data: UpgradeData): void {
  const raw: RelaySocketAsBun = {
    data,
    send: (d) => ws.send(d),
    close: (code, reason) => ws.close(code, reason),
    getBufferedAmount: () => ws.bufferedAmount,
    ping: () => {},
  }
  const c: WsContextLike = { raw }
  const ev = data.events ?? {}
  ws.onMessage = (d) => ev.onMessage?.(new MessageEvent('message', { data: d }), c)
  ws.onClose = (code, reason) => ev.onClose?.(new CloseEvent('close', { code, reason }), c)
  ev.onOpen?.(new Event('open'), c)
}
