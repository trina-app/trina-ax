// Route module "browser" — owner: component B (docs/WORKPLAN.md).
// Long-poll fallback of the browser relay for windows whose WebSocket is blocked (company proxies):
// GET /api/browser/calls waits for browser.call of this window, POST /api/browser/results answers one.
// PUT /api/terminal/files/:ticket: one file of a terminal_files out call from the desktop app (realtime/terminal-out.ts).
// Contract: shared/src/api/browser.ts
import { API, APP_ONLY_CALLS, BrowserUploadTicket, type BrowserCall } from '@mycel/shared/api'
import type { RouteModule } from './module'
import { fail } from '../http/errors'
import { getChatRuntime } from '../chat/runtime'
import { ownWindow, windowOf } from '../http/window-owner'

/** Screenshots come back base64 inside the result (contract: up to 20 MB of image data). */
export const BROWSER_RESULT_LIMIT = 25 * 1024 * 1024

export const browserRoutes: RouteModule = {
  name: 'browser',
  owner: 'B',
  register(kit, ctx) {
    const rt = getChatRuntime(ctx)
    kit.handle(API.pollCalls, async ({ c, query, auth }) => {
      if (!/^[A-Za-z0-9_-]{8,64}$/.test(query.windowId)) fail('validation', undefined, { fields: { 'query.windowId': 'bad window id' } })
      // only the sign-in that owns this window polls it (docs/decisions/20261201-window-session-binding.md)
      const calls = await rt.relay.poll(auth.user.id, ownWindow(rt.hub, auth, query.windowId), query.waitMs ?? 25_000, c.req.raw.signal, query.pane)
      // the turn's folder sync is not offered over the long-poll fallback (its contract is browser.ts's, which the Chrome
      // extension bundles: shared/src/api/browser-app.ts); that turn starts after its 10 s wait with "not synced", and
      // the sync before each terminal_run still runs
      // (nor Auto mode's turn-start report and rule check: no answer means a normal turn and the review decides)
      return { calls: calls.filter((x): x is BrowserCall => !APP_ONLY_CALLS.includes(x.tool)) }
    })
    // file_upload's files, one ticket each (realtime/browser-uploads.ts): the person's own, once, after the file is
    // checked again; whatever goes wrong is the same 404 (no hint whether a ticket exists or whose it is)
    kit.handle(API.browserUpload, ({ c, auth }) => {
      const ticket = c.req.param('ticket') ?? ''
      const got = BrowserUploadTicket.safeParse(ticket).success ? rt.relay.uploads.take(ticket, auth.user.id) : null
      if (!got) return fail('not_found')
      // the Buffer as it is (no copy of up to 100 MB)
      return new Response(got.bytes as unknown as Uint8Array<ArrayBuffer>, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'content-length': String(got.bytes.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment' },
      })
    })
    // terminal_files out's files, one ticket each (realtime/terminal-out.ts): the person's own, once, until the call's
    // deadline, from the window the call went to, which this sign-in owns (docs/decisions/20261201-window-session-binding.md);
    // a ticket that is not there (or not theirs, or used, or expired) is the same 404
    kit.handle(API.terminalFileOut, async ({ c, body, auth }) => {
      const ticket = c.req.param('ticket') ?? ''
      if (!BrowserUploadTicket.safeParse(ticket).success) return fail('not_found')
      const r = await rt.relay.terminalOut.receive(ticket, auth.user.id, windowOf(c, rt.hub, auth), body)
      if (r.ok) return { size: r.size, sha256: r.sha256 }
      if (r.why === 'too_large') return fail('payload_too_large')
      if (r.why === 'busy') return fail('unavailable')
      return fail('not_found')
    })
    // Auto mode's verdict check (realtime/terminal-verdicts.ts): the desktop app's main process asks, once per call, for
    // the verdict the server gave it; anything else (another person's call, used, expired, none) is the same 404
    kit.handle(API.terminalVerdict, ({ c, auth }) => {
      const callId = c.req.param('callId') ?? ''
      const v = /^[A-Za-z0-9_-]{1,100}$/.test(callId) ? rt.relay.verdicts.take(callId, auth.user.id) : null
      return v ?? fail('not_found')
    })
    // the result names its window (x-mycel-window), which this sign-in owns; only the window the call went to answers it
    kit.handle(API.postResult, ({ c, body, auth }) => {
      if (!rt.relay.result(auth.user.id, body, windowOf(c, rt.hub, auth) ?? undefined)) fail('not_found')
    }, { jsonLimit: BROWSER_RESULT_LIMIT })
  },
}
