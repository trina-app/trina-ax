// Route module "chrome" — owner: component B (docs/WORKPLAN.md). The AI's browser in the person's own Chrome
// (docs/decisions/20261128-trina-in-chrome.md). Implements: CHROME (shared/src/api/chrome.ts) and the extension's
// WebSocket CHROME_WS_PATH (off contract, like /api/ws). Logic: chrome/store.ts (codes, links), chrome/links.ts (live
// connections), realtime/browser-relay.ts (calls).
import type { ServerWebSocket } from 'bun'
import { API, BrowserUploadTicket, CHROME_WS_PATH, CHROME_WS_PROTOCOL, ChromeClientFrame, type ChromeLink } from '@mycel/shared/api'
import type { RouteModule } from './module'
import { fail } from '../http/errors'
import type { AppContextC } from '../http/env'
import { getChatRuntime } from '../chat/runtime'
import { audit } from '../admin/audit'
import { authOf } from '../auth/service'
import { tokenGuard } from '../auth/accounts'
import { getTeamSettings } from '../admin/settings'
import { isGuestUser } from '../credentials/guest-ai'
import { bunConn, type ConnHooks } from './ws'
import { chromeWindowOf } from '../chrome/links'
import { addLinkSite, codeNeedsFind, linkByToken, linkOf, linkSites, linksOf, mintCode, redeemCode, removeLinkSite, unlink, updateLink, type LinkRow } from '../chrome/store'
import { siteToKeep } from '@mycel/shared/web-site'
import { coversTeam, teamHosts } from '../chrome/team-hosts'
import { keepAsk, remoteBrowserOf } from '../connectors/remote-mcp/browser'
import { teamAllowsAlways } from '../chat/always-allow'
import { allProfilesOn, setAllProfiles, teamAllowsProfileAll } from '../chrome/all-sites'
import { everythingOn, historyYesAll, setEverything, setHistoryYesAll } from '../chrome/history-yes'
import { mintPanelSession } from '../chrome/panel'

interface WsData {
  events: {
    onOpen?(evt: Event, ws: { raw: ServerWebSocket<WsData> }): void
    onMessage?(evt: MessageEvent, ws: { raw: ServerWebSocket<WsData> }): void
    onClose?(evt: CloseEvent, ws: { raw: ServerWebSocket<WsData> }): void
  }
  url: URL
  protocol: string
}

/** codes a person makes per 15 minutes (each Connect press on the team page) */
const pairKey = (userId: string) => ({ kind: 'app-code' as const, id: `chrome:${userId}` })

export const chromeRoutes: RouteModule = {
  name: 'chrome',
  owner: 'B',
  register(kit, ctx) {
    const rt = getChatRuntime(ctx)

    const view = (l: LinkRow): ChromeLink => {
      const online = rt.chrome.online(l.id)
      // the person's two states (docs/decisions/20261207-browser-two-states.md): a closed profile whose computer's
      // desktop app opens it by itself is Connected, by the same rule wake() uses (chrome/computer.ts reach)
      const reach = online ? 'opens' : rt.computers.reach(l.user_id, l.app_profile, l.id)
      return {
        id: l.id, label: l.label, email: l.email, browser: l.browser, appProfile: l.app_profile, createdAt: l.created_at, lastSeenAt: l.last_seen_at, online, version: l.version,
        sites: linkSites(ctx.db, l.id), onlyListed: l.only_listed === 1, allSites: l.all_sites === 1 && l.only_listed !== 1, allSitesOffered: teamAllowsProfileAll(ctx.db),
        history: l.history_off !== 1, available: reach === 'opens', ...(reach === 'opens' ? {} : { notConnected: reach }),
      }
    }
    // `on`: the switch reads on only while all it says holds (sites, the history yes and the AI apps' record; review of
    // #1531: a profile's history off clears the last two); `sites`: the all-sites row alone, which the profiles follow
    const allProfiles = (userId: string) => {
      const sites = allProfilesOn(ctx.db, userId)
      return { on: sites && historyYesAll(ctx.db, userId) && everythingOn(ctx.db, userId), sites, offered: teamAllowsProfileAll(ctx.db) }
    }
    kit.handle(API.chromeLinks, ({ auth }) => ({ links: linksOf(ctx.db, auth.user.id).map(view), allProfiles: allProfiles(auth.user.id) }))

    // "Allow all sites and history in every profile" (docs/decisions/20261130-browser-all-profiles.md,
    // 20261218-settings-switch-equals-always-allow.md): exactly the one question's Always allow, on and off. On: every
    // site in all the person's profiles, now and later, the history yes for all of them and the record that covers the
    // AI apps connected to <app> (user_chrome_everything); off: all three go. A profile limited to its list, or with its
    // history off, keeps that (linkAllowsAll, history_off). On only while the team allows it (off is always possible).
    kit.handle(API.chromeSetAllProfiles, ({ auth, body }) => {
      if (body.on && !teamAllowsProfileAll(ctx.db)) fail('forbidden')
      const who = auth.user.id
      // the three together or none (review of #1531)
      ctx.db.transaction(() => {
        if (setAllProfiles(ctx.db, who, body.on, 'settings')) audit(ctx.db, { actor: who, action: 'ai.always_allow', target: who, detail: { kind: 'chrome_all_profiles', on: body.on, via: 'settings' } })
        if (setHistoryYesAll(ctx.db, who, body.on)) audit(ctx.db, { actor: who, action: 'ai.always_allow', target: who, detail: { kind: 'chrome_history_all_profiles', on: body.on, via: 'settings' } })
        if (setEverything(ctx.db, who, body.on, 'settings')) audit(ctx.db, { actor: who, action: 'ai.always_allow', target: who, detail: { kind: 'chrome_everything', on: body.on, via: 'settings' } })
      })()
      // the helper's AI apps on the person's computers hear it now
      rt.chrome.consentChanged(who)
      return allProfiles(who)
    })

    // a profile's name and site rules: only the person's own profile; every change is audited
    kit.handle(API.chromeUpdateLink, ({ c, auth, params, body }) => {
      if (!linkOf(ctx.db, auth.user.id, params.id)) fail('not_found')
      // a site as the site card keeps one (a registrable domain), never a public suffix or the team's own address
      let site: string | null = null
      if (body.addSite) {
        site = siteToKeep(body.addSite)
        if (!site || coversTeam(ctx, site, [new URL(c.req.url).hostname])) fail('validation', undefined, { fields: { addSite: 'not a site that can be allowed' } })
      }
      // "Allow all sites in this profile": only while the team lets people allow things for good (Rule A, the person's own
      // choice; turning it off is always possible)
      if (body.allSites === true && !teamAllowsProfileAll(ctx.db)) fail('forbidden')
      if (body.allSites === true && body.onlyListed === true) fail('validation', undefined, { fields: { allSites: 'not with onlyListed' } })
      updateLink(ctx.db, auth.user.id, params.id, { label: body.label, onlyListed: body.onlyListed, allSites: body.allSites, history: body.history, appProfile: body.appProfile })
      if (site) addLinkSite(ctx.db, params.id, site)
      if (body.removeSite) removeLinkSite(ctx.db, params.id, body.removeSite)
      // the extension's popup shows the new name at once
      if (body.label !== undefined) rt.chrome.tellLabel(params.id, body.label)
      // history search off: the extension drops Chrome's history permission now (on: it may ask again at the next search)
      if (body.history !== undefined) rt.chrome.tellHistory(params.id, body.history)
      // ...and on again: an MCP app's earlier no or unanswered window in that profile is forgotten (a chat's grant does the same)
      if (body.history === true) remoteBrowserOf(ctx).historyAllowed(auth.user.id, params.id)
      // off in any profile forgets the person's one yes for all their profiles: the next search asks once again
      // (docs/decisions/20261215-history-one-ask-all-profiles.md)
      const forgotYes = body.history === false && setHistoryYesAll(ctx.db, auth.user.id, false)
      // ...and the one question's Always allow (it named the history too)
      const forgotEverything = body.history === false && setEverything(ctx.db, auth.user.id, false)
      if (forgotEverything) rt.chrome.consentChanged(auth.user.id)
      audit(ctx.db, { actor: auth.user.id, action: 'chrome.link_update', target: params.id, detail: { ...(body.label !== undefined ? { label: true } : {}), ...(body.onlyListed !== undefined ? { onlyListed: body.onlyListed } : {}), ...(body.allSites !== undefined ? { allSites: body.allSites } : {}), ...(body.history !== undefined ? { history: body.history } : {}), ...(forgotYes ? { historyYesAll: false } : {}), ...(forgotEverything ? { everything: false } : {}), ...(body.addSite ? { addSite: body.addSite } : {}), ...(body.removeSite ? { removeSite: body.removeSite } : {}), ...(body.appProfile ? { appProfile: true } : {}) } })
      return view(linkOf(ctx.db, auth.user.id, params.id)!)
    })

    kit.handle(API.chromeUnlink, ({ auth, params }) => {
      if (!unlink(ctx.db, auth.user.id, params.id)) fail('not_found')
      rt.chrome.drop(params.id)
      audit(ctx.db, { actor: auth.user.id, action: 'chrome.unlink', target: params.id })
    })

    // a question of the person's own MCP app (connectors/remote-mcp/browser.ts): only the person it is for, from their
    // own signed-in page (a cookie session; never an app's token, which must not answer its own ask); another
    // person's, an answered or an expired one: the same 404
    const asks = () => remoteBrowserOf(ctx).asks
    kit.handle(API.browserAsk, ({ auth, params }) => {
      if (auth.via !== 'cookie') fail('not_found')
      const a = asks().view(params.id, auth.user.id)
      if (!a) return fail('not_found')
      return { id: a.id, client: { name: a.client.name, connectedAt: a.client.connectedAt, connectionId: a.grantId }, profile: a.profile, host: a.host, url: a.url, kind: a.kind, always: a.kind === 'office' ? teamAllowsAlways(ctx.db) : !!a.site, site: a.site, allSites: !!a.allSites && teamAllowsProfileAll(ctx.db), allProfiles: !!a.allSites && teamAllowsProfileAll(ctx.db), expiresAt: new Date(a.expiresAt).toISOString() }
    })
    kit.handle(API.browserAskDecide, ({ auth, params, body }) => {
      if (auth.via !== 'cookie') fail('not_found')
      const a = asks().decide(params.id, auth.user.id, body.decision, (x) => { if (body.decision !== 'no') keepAsk(ctx, x, body.decision) })
      if (!a) return fail('not_found')
      audit(ctx.db, { actor: auth.user.id, action: 'remote_mcp.browser_ask', target: a.grantId, detail: { decision: body.decision, kind: a.kind, host: a.host, profile: a.linkId } })
    })

    // the signed-in team page in that Chrome (web /connect-chrome): the person's own browser session only, never an app's
    // or a script's bearer token, and never a guest
    kit.handle(API.chromePair, ({ c, auth, body }) => {
      if (auth.via !== 'cookie') fail('forbidden')
      if (isGuestUser(ctx.db, auth.user.id)) fail('forbidden')
      const hold = authOf(ctx).limiter.hold([pairKey(auth.user.id)])
      if (hold.wait > 0) fail('rate_limited', undefined, { retryAfter: hold.wait })
      // the sign-in's second factor goes with the code to the link and its side panel (migration 476_b)
      const mfaAt = (ctx.db.query('SELECT mfa_at FROM sessions WHERE id = ?').get(auth.session.id) as { mfa_at: string | null } | null)?.mfa_at ?? null
      const made = mintCode(ctx.db, auth.user.id, body.challenge, Date.now(), body.appProfile ?? null, body.profileTag ?? null, mfaAt)
      audit(ctx.db, { actor: auth.user.id, action: 'chrome.pair_code', target: auth.user.id, detail: { ip: c.get('info').ip, expiresAt: made.expiresAt } })
      return made
    })

    // the extension spends the code with its verifier; a wrong one counts against the address (as invite links do)
    kit.handle(API.chromeRedeem, async ({ c, body }) => {
      const info = c.get('info')
      const guard = tokenGuard(ctx, info.ip)
      // a code from the extension's own icon names no profile: the person's open desktop app looks for the extension's
      // mark among this computer's profiles, so a relink after the extension was removed renews that profile's link
      // (QA run 3, A-75). Only for a live code of an active member, and not when the install's own token still names
      // its link. The code is spent below whatever the verifier, as before.
      const findFor = body.mark ? codeNeedsFind(ctx.db, body) : null
      const found = findFor && body.mark ? await rt.computers.find(findFor, body.mark).catch(() => null) : null
      const got = redeemCode(ctx.db, { ...body, found })
      if (got === 'full') return fail('conflict', undefined, { params: { reason: 'links_full' } })
      if (!got) { guard.fail(); return fail('gone') }
      // the old token's socket closes; the link itself goes on with the new token
      if (got.replaced) rt.chrome.drop(got.replaced, true)
      const u = ctx.db.query('SELECT name, username FROM users WHERE id = ?').get(got.link.user_id) as { name: string; username: string }
      audit(ctx.db, { actor: got.link.user_id, action: 'chrome.link', target: got.link.id, detail: { ip: info.ip, label: got.link.label, version: got.link.version, ...(got.link.browser ? { browser: got.link.browser } : {}), ...(got.replaced ? { replaced: got.replaced } : {}), ...(found ? { found: true } : {}) } })
      return { token: got.token, linkId: got.link.id, label: got.link.label, user: { name: u.name, username: u.username }, team: { name: getTeamSettings(ctx.db).teamName }, teamHosts: teamHosts(ctx, [new URL(c.req.url).hostname]) }
    })

    // file_upload's files for the person's linked Chrome: its link token, the person's own ticket, once; every failure is
    // the same 404 (no hint whether a ticket exists or whose it is)
    kit.handle(API.chromeUpload, ({ c }) => {
      const m = /^Bearer\s+([A-Za-z0-9_-]{43})\s*$/.exec(c.req.header('authorization') ?? '')
      const link = m ? linkByToken(ctx.db, m[1]!) : null
      const ticket = c.req.param('ticket') ?? ''
      const got = link && BrowserUploadTicket.safeParse(ticket).success ? rt.relay.uploads.take(ticket, link.user_id, chromeWindowOf(link.id)) : null
      if (!got) return fail('not_found')
      return new Response(got.bytes as unknown as Uint8Array<ArrayBuffer>, {
        status: 200,
        headers: { 'content-type': 'application/octet-stream', 'content-length': String(got.bytes.length), 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'content-disposition': 'attachment' },
      })
    })

    // one extension frame over HTTPS instead of its socket (docs/decisions/20261223-large-frames-over-http.md): a large
    // browser.result that a relayed team's socket would refuse (the relay takes at most 4 MB per message). The link token
    // is checked before the body is read; a bad one counts against the address as a wrong redeem does
    kit.handle(API.chromeFrame, async ({ c, body }) => {
      const guard = tokenGuard(ctx, c.get('info').ip)
      const m = /^Bearer\s+([A-Za-z0-9_-]{43})\s*$/.exec(c.req.header('authorization') ?? '')
      if (!m || !linkByToken(ctx.db, m[1]!)) { guard.fail(); return fail('unauthorized') }
      const parts: Uint8Array[] = []
      for await (const ch of body) parts.push(ch)
      let frame: ChromeClientFrame
      try {
        const r = ChromeClientFrame.safeParse(JSON.parse(new TextDecoder().decode(Buffer.concat(parts))))
        if (!r.success) return fail('bad_request')
        frame = r.data
      } catch { return fail('bad_request') }
      const got = rt.chrome.postFrame(m[1]!, frame)
      if (got === 'unknown') { guard.fail(); return fail('unauthorized') }
      if (got === 'offline') return fail('not_found')
    })

    // the side panel of a linked profile signs in with its link (chrome/panel.ts): its link token, a member's live link;
    // every failure is the same 401 and counts against the address (as a wrong redeem does)
    kit.handle(API.chromePanelSession, ({ c }) => {
      const info = c.get('info')
      const guard = tokenGuard(ctx, info.ip)
      const m = /^Bearer\s+([A-Za-z0-9_-]{43})\s*$/.exec(c.req.header('authorization') ?? '')
      const link = m ? linkByToken(ctx.db, m[1]!) : null
      if (!link || isGuestUser(ctx.db, link.user_id)) { guard.fail(); return fail('unauthorized') }
      const made = mintPanelSession(ctx, link, c.req.header('user-agent') ?? null)
      audit(ctx.db, { actor: link.user_id, action: 'chrome.panel_session', target: link.id, detail: { ip: info.ip, session: made.id, expiresAt: made.expiresAt } })
      return { token: made.token, expiresAt: made.expiresAt }
    })

    // the extension's live connection: the token comes in the first frame (chrome/links.ts), never in a header or address
    kit.raw('GET', CHROME_WS_PATH, async (c) => {
      if ((c.req.header('upgrade') ?? '').toLowerCase() !== 'websocket') fail('bad_request')
      const server = (c.env as { server?: { upgrade(req: Request, o: { data: WsData; headers?: HeadersInit }): boolean } } | undefined)?.server
      if (!server) fail('unavailable')
      // only a browser extension opens it (a page of a website cannot pretend to be one: the browser sets Origin)
      const origin = c.req.header('origin') ?? ''
      if (!/^(chrome|moz)-extension:\/\/[a-z0-9-]{1,64}$/.test(origin)) fail('forbidden')
      const offered = (c.req.header('sec-websocket-protocol') ?? '').split(',').map((s) => s.trim())
      if (!offered.includes(CHROME_WS_PROTOCOL)) fail('bad_request')
      const ip = (c as unknown as AppContextC).get('info').ip ?? 'unknown'
      // sockets waiting for their first frame per address (one script cannot hold the server's sockets open)
      if (!rt.chrome.mayOpen(ip)) fail('rate_limited', undefined, { retryAfter: 10 })
      const hooks: ConnHooks = { message: [], close: [], closed: false }
      const data: WsData = {
        url: new URL(c.req.url),
        protocol: CHROME_WS_PROTOCOL,
        events: {
          onOpen(_e, ws) { rt.chrome.attach(bunConn(ws.raw as never, hooks), Date.now, ip) },
          onMessage(e) {
            const d = typeof e.data === 'string' ? e.data : new TextDecoder().decode(e.data as ArrayBuffer)
            for (const f of hooks.message) f(d)
          },
          onClose() { hooks.closed = true; for (const f of hooks.close.splice(0)) f() },
        },
      }
      const original = (c.env as { upgradeReq?: Request } | undefined)?.upgradeReq ?? c.req.raw
      const ok = server!.upgrade(original, { data, headers: { 'Sec-WebSocket-Protocol': CHROME_WS_PROTOCOL } })
      if (!ok) fail('bad_request')
      return new Response(null)
    })
  },
}
