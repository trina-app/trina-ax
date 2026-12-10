// The guards on tabs the AI drives (as the desktop browser's net guard, desktop/src/main/pane/net-guard.ts):
//  - every request to one of the team's own addresses fails (CDP Fetch), navigations included: the AI must never
//    press its own cards in the person's signed-in team page
//  - after the AI's javascript_tool, the document's requests to sites the last call did not allow fail (a script can
//    carry what it read anywhere); the page's own site and the allowed ones go on. Reset when the page navigates.
//  - while the run has secrets on record (taint.ts), every request of its tabs (frames, workers, pages the AI never
//    scripted, between calls too) is checked: one that carries a secret to another site fails, in "Allow all sites" too
//  - a page whose server answered from this computer or the office network while its name is a public one (DNS
//    rebinding) is stopped, and the AI hears it with its next result
import { classifyIp, isLoopbackIp } from '../../desktop/src/common/netaddr'
import { redactUrl } from '../../desktop/src/common/input'
import { sameSite } from '../../desktop/src/common/site-permissions'
import { cdp, type Target } from './cdp'
import { allowed, checkUrl, hostKey, isTeamHost, isThisComputer, keyMatches, loopbackKey, office, splitHost } from './sites'
import { live } from './state'
import { addNotice, autoAttachParams, pushConsole, type TabState } from './tabs'
import { findLeak, hasSecrets, noteBlock, siteOfUrl } from './taint'

const teamHosts = () => live.link?.teamHosts ?? []

/** Fetch patterns for the team's addresses (and their subdomains, any port). */
export function teamPatterns(hosts: readonly string[]): { urlPattern: string }[] {
  const out: { urlPattern: string }[] = []
  for (const raw of hosts) {
    const h = splitHost(raw.toLowerCase()).name
    if (!h || /[*?\\]/.test(h)) continue
    for (const p of [`*://${h}/*`, `*://${h}:*`, `*://*.${h}/*`, `*://*.${h}:*`]) out.push({ urlPattern: p })
  }
  return out
}

/** Turn the Fetch guard on for a tab (or one of its child targets) as its state says. */
export async function applyFetch(st: TabState, target: Target = st.target): Promise<void> {
  if (!st.attached) return
  // while a call runs, page loads are checked too: a redirect or a click must not open a site nobody allowed
  // while the run has secrets on record, every request is looked at (taint.ts)
  const patterns = st.scripted || hasSecrets() ? [{ urlPattern: '*' }] : [...teamPatterns(teamHosts()), ...(st.busy > 0 ? [{ urlPattern: '*', resourceType: 'Document' }] : [])]
  if (patterns.length) await cdp(target, 'Fetch.enable', { patterns })
  else await cdp(target, 'Fetch.disable').catch(() => {})
  // a script's WebSocket does not pass through Fetch: none opens from a document the AI scripted
  await cdp(target, 'Network.setBlockedURLs', { urls: st.scripted ? ['ws://*', 'wss://*'] : [] }).catch(() => {})
}

/** Removed from a scripted document's main world before the AI's script runs: peer connections reach any address
 * without a request Fetch could see (best effort: README "Limits"). */
const UNGUARDED_APIS = `(() => {
  const gone = ['RTCPeerConnection', 'webkitRTCPeerConnection', 'RTCDataChannel', 'RTCIceTransport'];
  const strip = (w) => { try { for (const n of gone) { try { Object.defineProperty(w, n, { value: undefined, writable: false, configurable: false }); } catch (e) {} } } catch (e) {} };
  strip(window);
  try { for (let i = 0; i < window.frames.length; i++) { try { strip(window.frames[i]); } catch (e) {} } } catch (e) {}
  return true;
})()`

/** The AI is about to run its script in this document. */
export async function markScripted(st: TabState): Promise<void> {
  if (!st.scripted) {
    st.scripted = true
    await applyFetch(st)
    for (const sid of st.children.keys()) await applyFetch(st, { tabId: st.tabId, sessionId: sid }).catch(() => {})
    // windows it opens and its service and shared workers are attached (and guarded, or closed) from now on
    await cdp(st.target, 'Target.setAutoAttach', autoAttachParams(true)).catch(() => {})
  }
  await cdp(st.target, 'Runtime.evaluate', { expression: UNGUARDED_APIS, returnByValue: true }).catch(() => {})
}

/** The guard on every frame and worker of the tab (after secrets were first recorded for its run). */
export async function applyFetchAll(st: TabState): Promise<void> {
  await applyFetch(st).catch(() => {})
  for (const sid of st.children.keys()) await applyFetch(st, { tabId: st.tabId, sessionId: sid }).catch(() => {})
}

export interface PausedRequest {
  url: string
  method?: string
  postData?: string
  hasPostData?: boolean
  postDataEntries?: { bytes?: string }[]
}

/** A request's body as text (the form, JSON or bytes a page sends), bounded. */
export function bodyOf(req: PausedRequest): string {
  const parts: string[] = []
  if (typeof req.postData === 'string') parts.push(req.postData)
  for (const e of req.postDataEntries ?? []) {
    if (!e?.bytes) continue
    try {
      const bin = atob(e.bytes)
      parts.push(new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0))))
    } catch {
      // not base64: skipped
    }
    if (parts.reduce((n, p) => n + p.length, 0) > 2_000_000) break
  }
  return parts.join('\n')
}

/** A request that carries a secret of the run to another site: the sentence the AI hears, or null. The secret's own
 * site's page (its main frame, the AI ran no script in it) sends what it likes: that is the site's own traffic. */
export function secretVerdict(st: Pick<TabState, 'runId' | 'host' | 'scripted' | 'mainFrameId'>, req: PausedRequest, frameId: string | undefined, child: boolean, resourceType?: string): string | null {
  // every run's secrets: a tab another run used, or a run id that changed, still keeps them (taint.ts)
  if (!hasSecrets()) return null
  // the secret's own site's page, as it is now (not a navigation away from it: st.host is still the old page then),
  // sends its own secrets where it likes; every other secret in the same request is still checked
  const pageSite = st.host ? siteOfUrl(`https://${st.host}/`) : ''
  const ownPage = !child && frameId === st.mainFrameId && resourceType !== 'Document' && !st.scripted && Boolean(pageSite)
  const leak = findLeak(undefined, req.url, [req.url, bodyOf(req)], ownPage ? (t) => t.origins.includes(pageSite) : undefined)
  if (!leak) return null
  return noteBlock(st.runId ?? '', leak, child || (frameId && frameId !== st.mainFrameId) ? 'request from a frame of the page' : 'request of the page')
}

/** A request whose body Fetch did not include (a Blob, a file, a stream): unreadable here (the extension never asks the
 * Network domain for bodies: cdp-methods.ts) */
export function unreadableBody(req: PausedRequest): boolean {
  if (!req.hasPostData) return false
  const entries = req.postDataEntries ?? []
  // any part without its bytes (a Blob or File in a form) makes the whole body unreadable, even beside a text field
  if (entries.length) return entries.some((e) => !e?.bytes)
  return typeof req.postData !== 'string'
}

/** Let a paused request go on, or fail it (as if an ad blocker had stopped it). */
export async function onRequestPaused(st: TabState, target: Target, params: { requestId: string; request: PausedRequest; resourceType?: string; frameId?: string }): Promise<void> {
  let secret: string | null = null
  if (hasSecrets()) {
    // a body that cannot be read (a file, a stream) from a document the AI typed into or scripted while secrets are on
    // record goes only to that page's own site: what the AI put there could be inside it
    const dest = siteOfUrl(params.request.url)
    if ((st.typed || st.scripted) && unreadableBody(params.request) && dest && dest !== (st.host ? siteOfUrl(`https://${st.host}/`) : '')) secret = 'Blocked, nothing was sent: after the AI typed into or scripted this page, it tried to send a body the extension cannot read (a file or a stream) to another site while secrets the user\'s pages showed are on record. Ask the user to do this upload themselves.'
    else secret = secretVerdict(st, params.request, params.frameId, Boolean(target.sessionId), params.resourceType)
  }
  if (secret) {
    pushConsole(st, { level: 'error', text: `[blocked] a request to ${siteOfUrl(params.request.url)} was not sent: ${secret.replace(/^Blocked, nothing was sent: /, '').slice(0, 200)}`, host: st.host })
    addNotice(st, secret)
    st.secretBlock = secret
    await cdp(target, 'Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' }).catch(() => {})
    return
  }
  let verdict = requestVerdict(params.request.url, st)
  // the main page of a tab the AI drives now: only sites the call allows (the person is asked about another)
  if (verdict === 'go' && st.busy > 0 && !target.sessionId && params.resourceType === 'Document' && params.frameId === st.mainFrameId) {
    const v = checkUrl(params.request.url, st.rules, teamHosts())
    if (v.kind === 'need') {
      st.blockedNav = 'office' in v && v.office ? { host: v.host, office: true } : { host: v.host }
      verdict = 'fail'
    } else if (v.kind === 'blocked') verdict = 'fail'
  }
  if (verdict === 'fail') {
    pushConsole(st, { level: 'error', text: `[blocked] ${redactUrl(params.request.url).slice(0, 300)}: not allowed for the AI's browser.`, host: st.host })
    await cdp(target, 'Fetch.failRequest', { requestId: params.requestId, errorReason: 'BlockedByClient' }).catch(() => {})
  } else await cdp(target, 'Fetch.continueRequest', { requestId: params.requestId }).catch(() => {})
}

/** fail: a team address or this computer (always), or a site nobody allowed while the document is scripted. */
export function requestVerdict(raw: string, st: Pick<TabState, 'scripted' | 'rules' | 'host'>, hosts: readonly string[] = teamHosts()): 'go' | 'fail' {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return 'go'
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:' && u.protocol !== 'ws:' && u.protocol !== 'wss:') return 'go'
  if (isTeamHost(u.hostname, hosts)) return 'fail'
  // this computer: only a port the person allowed in a standalone call (sites.ts loopbackKey), never otherwise
  if (isThisComputer(u.hostname)) {
    const lb = st.rules.loopback ? loopbackKey(new URL(raw.replace(/^ws(s?):/, 'http$1:'))) : null
    return lb && st.rules.loopback!.includes(lb) ? 'go' : 'fail'
  }
  const host = hostKey(u)
  if (!st.scripted) return 'go'
  if (sameSite(host, st.host.replace(/^www\./, ''))) return 'go'
  return allowed(host, st.rules) ? 'go' : 'fail'
}

/**
 * The main document's server answered: was it this computer or the office network under a public name (DNS
 * rebinding)? A connection through a proxy shows the proxy's address, on its own port, not the page's: skipped.
 */
export async function checkDocumentSource(st: TabState, response: { url?: string; remoteIPAddress?: string; remotePort?: number; fromDiskCache?: boolean; fromServiceWorker?: boolean }): Promise<void> {
  const ip = response.remoteIPAddress
  if (!ip || !response.url || response.fromDiskCache || response.fromServiceWorker) return
  let u: URL
  try {
    u = new URL(response.url)
  } catch {
    return
  }
  const urlPort = Number(u.port || (u.protocol === 'https:' ? 443 : 80))
  if (response.remotePort !== undefined && response.remotePort !== urlPort) return
  const host = hostKey(u)
  const bad = documentSourceVerdict(loopbackKey(u) ?? host, ip, st.rules)
  if (!bad) return
  const text = `[blocked] ${redactUrl(response.url).slice(0, 300)} answered from ${bad === 'loopback' ? 'this computer' : 'an office-network address'} (${ip}); the page was stopped. Do not open it again; tell the user.`
  pushConsole(st, { level: 'error', text, host: st.host })
  addNotice(st, text)
  await cdp(st.target, 'Page.stopLoading').catch(() => {})
  await cdp(st.target, 'Page.navigate', { url: 'about:blank' }).catch(() => {})
}

/** null: fine. loopback: a page served from this computer. office: from the office network, not allowed as such. */
export function documentSourceVerdict(host: string, ip: string, rules: { office?: readonly string[]; loopback?: readonly string[] }): 'loopback' | 'office' | null {
  // a page of this computer the person allowed by its own name and port (standalone): not a rebinding
  if (isLoopbackIp(ip)) return rules.loopback?.includes(host) ? null : 'loopback'
  if (classifyIp(ip) !== 'private') return null
  // an office address the person allowed, or the page was asked for by its office name or IP (allowed by its own card)
  if ((rules.office ?? []).some((k) => keyMatches(k, host))) return null
  if (office(host)) return null
  return 'office'
}
