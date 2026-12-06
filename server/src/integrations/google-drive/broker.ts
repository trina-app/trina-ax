// Google sign-in through the hosting service (shared/src/cloud-protocol/drive-broker.ts): a hosted team server, or a
// self-installed server the hosting service registered, has no Google client of its own. The control plane holds ONE
// Google client whose ONE return address is on the console host, so a new team address needs no new registration at
// Google.
//
// When it is used (driveBrokerFor): on a server WITHOUT a Google client of its own (no client.json, no
// MYCEL_GOOGLE_DRIVE_CLIENT_FILE), when MYCEL_GOOGLE_DRIVE_BROKER_URL names the control plane's console origin (e.g.
// https://account.trina.app; https, or http to this machine), or, on a HOSTED server whose environment leaves the
// variable out, the edition's console (https://SERVICE_HOSTS.accountHost): the control plane already serves every hosted
// team by the relay key it recorded at enroll, so a new hosted team gets Drive with no setup (an empty value or "off"
// turns it off). A SELF-INSTALLED server (selfhost or office, not dev) with a public address (tunnel.host) and the variable
// left out uses the same console since 2026-11-25 (docs/decisions/20261125-google-broker-self-install-default.md) and
// registers ITSELF there: it publishes its relay public key at GOOGLE_BROKER_KEY_PATH on its own address and asks the
// console to `register` that address; the console fetches the key there and serves the server only when it matches
// (selfOrigin). An operator may still register a server by hand (`admin.js google-broker-key` prints the key and
// address). Empty or "off" turns it off; no public address: off, no call to the hosting service. A server with its own
// client keeps the direct flow (oauth.ts) unchanged. Even when it is set, Drive turns on only after the hosting service answers that it serves this server
// (oauth.ts checkBroker); an unregistered or removed server stays "Not available yet".
//
// Trust boundaries:
//  - Every call is signed with this server's relay team key (<data>/relay/team-key.pem; it exists even when the relay is
//    off). The control plane serves only a key it recorded (a hosted team's, or a registered server's), and sends the
//    browser only to the address it recorded for that key, never to one from the request.
//  - The refresh token this server keeps is SEALED by the control plane with this team's id as associated data: it is
//    useless to Google without the control plane, and useless to the control plane for any other team. It is sealed a
//    second time here, in the Drive store's own key context, like a direct token.
//  - Nothing from these calls is logged; errors become DriveError codes without the answer's body.
import crypto, { type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import {
  brokerSelfOrigin, DRIVE_BROKER_MAX_BODY_BYTES, DRIVE_BROKER_PATHS, driveBrokerAuthorization, driveBrokerConnectUrl, driveBrokerSigningString,
  isDriveBrokerLocale, type DriveBrokerOp, type DriveBrokerPurpose, type GoogleBrokerApp,
} from '@mycel/shared/cloud-protocol'
import type { AppContext } from '../../context'
import { isHosted, publicHostOf, runKindOf } from '../../system/deployment'
import { loadOrCreateKey } from '../../relay-client/registration'
import { loadPrivateKey, publicKeyOf } from '@mycel/shared/relay-protocol'
import { SERVICE_HOSTS } from '@mycel/shared/service-hosts'
import { DriveError } from './store'
import { stepUpOffHonoured } from '../../auth/step-up-off'
import type { DriveFetch } from './client'

export interface BrokerIdentity { key: KeyObject; publicKey: string }
/** selfOrigin: this self-installed server's own address (https://<public host>), which it registers itself with the
 * console when the console does not serve it yet (`register`); absent: a hosted server, or a variable an operator set */
export interface BrokerOptions { origin: string; identity: () => BrokerIdentity; selfOrigin?: string }

/** The hosting service's console, where a hosted server signs in when its environment names none (null: an edition
 * without a hosted service). */
export const HOSTED_BROKER_ORIGIN: string | null = SERVICE_HOSTS.accountHost ? brokerUrlOrigin(`https://${SERVICE_HOSTS.accountHost}`) : null

/** The control plane origin from MYCEL_GOOGLE_DRIVE_BROKER_URL; left out of the environment on a hosted server,
 * HOSTED_BROKER_ORIGIN (hostedDefault). null: not set on a self-installed server, set empty or "off", or not usable. */
export function brokerOrigin(env: Record<string, string | undefined> = process.env, hosted = false): string | null {
  const v = env.MYCEL_GOOGLE_DRIVE_BROKER_URL
  if (v === undefined) return hostedDefault(env, hosted)
  const raw = v.trim()
  return raw && raw !== 'off' ? brokerUrlOrigin(raw) : null
}

/** The edition's console for a hosted server that names none; never under NODE_ENV=test (a test app never calls the
 * real hosting service; tests pass their own env to see the default). */
export function hostedDefault(env: Record<string, string | undefined>, hosted: boolean): string | null {
  return hosted && env.NODE_ENV !== 'test' ? HOSTED_BROKER_ORIGIN : null
}

/** An operator's broker address as an origin: https, or http to this machine; never a path, query or credentials. */
export function brokerUrlOrigin(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) return null
  return u.origin
}

/** Whether this server signs in through the hosting service: no Google client of its own, and the broker URL set (or
 * left out on a hosted server: brokerOrigin). The hosting service decides whether it serves this server. */
export function driveBrokerFor(ctx: AppContext, ownClient: boolean, clientFromEnv: boolean, env: Record<string, string | undefined> = process.env): BrokerOptions | null {
  if (ownClient || clientFromEnv) return null
  const identity = () => { const { key, publicKey } = loadOrCreateKey(ctx.config.dataDir); return { key, publicKey } }
  const origin = brokerOrigin(env, isHosted(ctx.config))
  if (origin) return { origin, identity }
  const self = selfInstalledDefault(ctx, env)
  return self ? { origin: self.origin, identity, selfOrigin: self.selfOrigin } : null
}

/** A self-installed server's default (variable left out): the edition's console, and its own address to register
 * there. null: the variable is set (also empty or "off"), MYCEL_ADMIN_STEP_UP=off honoured, a hosted or dev server, office or self-installed without a
 * public address, an edition without a hosted service, or NODE_ENV=test (tests pass their own env). */
export function selfInstalledDefault(ctx: Pick<AppContext, 'config'>, env: Record<string, string | undefined> = process.env): { origin: string; selfOrigin: string } | null {
  if (env.MYCEL_GOOGLE_DRIVE_BROKER_URL !== undefined || env.NODE_ENV === 'test' || !HOSTED_BROKER_ORIGIN) return null
  // the operator turned the admin step-up off (auth/step-up-off.ts): such a server uses no Trina broker at all
  if (stepUpOffHonoured(ctx.config, env)) return null
  const kind = runKindOf(ctx.config)
  if (kind !== 'selfhost' && kind !== 'office') return null
  const host = publicHostOf(ctx.config)
  const selfOrigin = host ? brokerSelfOrigin(`https://${host.toLowerCase()}`) : null
  // never register the console's own address
  if (!selfOrigin || selfOrigin === HOSTED_BROKER_ORIGIN) return null
  return { origin: HOSTED_BROKER_ORIGIN, selfOrigin }
}

/** What a self-installed server's operator gives the hosting service to register it (`admin.js google-broker-key`): the
 * PUBLIC part of the relay team key every broker call is signed with (base64 SPKI), and the server's public address
 * (https://<tunnel.host>, the only address the browser may come back to), or null when it has none. Never the private
 * key. The key is only read, never made: the server makes it as its own account on start, and a command run as
 * another account (root) must not leave a key file the server cannot read. publicKey null: no key yet. */
export function googleBrokerKey(dataDir: string, tunnelHost: string | null | undefined): { publicKey: string | null; address: string | null } {
  const address = tunnelHost ? `https://${tunnelHost}` : null
  let pem: string
  try { pem = fs.readFileSync(path.join(dataDir, 'relay', 'team-key.pem'), 'utf8') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { publicKey: null, address }
    throw e
  }
  return { publicKey: publicKeyOf(loadPrivateKey(pem)), address }
}

/** The configuration fingerprint of broker mode: connections made through one control plane origin belong together. */
/** A refresh token the hosting service sealed (its `ev1.` envelope): this server cannot open it, and never revokes it. */
export const isBrokerToken = (token: string) => token.startsWith('ev1.')
export const brokerKey = (origin: string) => 'broker:' + crypto.createHash('sha256').update(origin).digest('hex')

/** A Google app request the hosting service refused as a request (`invalid_request`: an older control plane that does
 * not know the `app` field, or not with this purpose). It reads as service_limited ("not available yet") everywhere;
 * only a team sign-in's start looks at it, to start again as "personal" (google-apps/service.ts brokerStart). */
export class BrokerRequestRefused extends DriveError {
  constructor() { super('service_limited', 409) }
}

/** The hosting service does not serve this key (`not_hosted`): not registered, disabled or removed. Reads as
 * broker_unavailable everywhere; only checkBroker looks at it, to register a self-installed server. */
/** A `start` with `locale` an older control plane refused as a request (it does not know the key): start() tries once
 * more without it. Never leaves start(). */
class LocaleRefused extends Error {}

export class BrokerNotServing extends DriveError {
  constructor() { super('broker_unavailable', 503) }
}

export class DriveBroker {
  constructor(readonly o: BrokerOptions, private readonly fetcher: DriveFetch = fetch, private readonly now: () => number = Date.now) {}

  /** A signed call. Answers only JSON objects; maps the broker's error codes to Drive errors without its message. */
  private async call(op: DriveBrokerOp, body: Record<string, unknown>, signal?: AbortSignal): Promise<Record<string, any>> {
    const forApp = 'app' in body, withLocale = 'locale' in body
    const path = DRIVE_BROKER_PATHS[op], text = JSON.stringify(body)
    if (Buffer.byteLength(text) > DRIVE_BROKER_MAX_BODY_BYTES) throw new DriveError('invalid_flow')
    let id: BrokerIdentity
    try { id = this.o.identity() } catch { throw new DriveError('broker_unavailable', 503) }
    const ts = this.now(), nonce = crypto.randomBytes(18).toString('base64url')
    const sig = crypto.sign(null, Buffer.from(driveBrokerSigningString(path, ts, nonce, crypto.createHash('sha256').update(text).digest('hex')), 'utf8'), id.key).toString('base64')
    const s = AbortSignal.any([AbortSignal.timeout(20_000), ...(signal ? [signal] : [])])
    let r: Response
    try {
      r = await this.fetcher(this.o.origin + path, { method: 'POST', redirect: 'manual', signal: s, headers: { 'content-type': 'application/json', authorization: driveBrokerAuthorization(id.publicKey, ts, nonce, sig) }, body: text })
    } catch {
      throw new DriveError(s.aborted && signal?.aborted ? 'cancelled' : 'broker_unavailable', s.aborted && signal?.aborted ? 409 : 503)
    }
    let json: any = null
    try {
      const len = Number(r.headers.get('content-length'))
      if (len > 65_536) throw new Error()
      const raw = await r.text()
      if (raw.length > 65_536) throw new Error()
      json = JSON.parse(raw)
    } catch { json = null }
    if (r.ok && json && typeof json === 'object' && !Array.isArray(json)) return json
    const code = typeof json?.error?.code === 'string' ? json.error.code : ''
    if (code === 'invalid_grant') throw new DriveError('needs_reconnect', 409)
    if (code === 'invalid_handoff') throw new DriveError('invalid_flow')
    // the person's language: an older control plane refuses the key it does not know; start() asks again without it
    if (withLocale && code === 'invalid_request') throw new LocaleRefused()
    // Google's answer lacks part of the access asked for (a box left unticked): sign in again and allow every access
    if (code === 'scope_denied') throw new DriveError('scope_denied', 409)
    // a Google app other than Drive (gmail, calendar, docs, sheets): an older control plane refuses the `app` field, and
    // a newer one may not offer that app yet; either way it is not available through the hosting service now
    if (forApp && code === 'invalid_request') throw new BrokerRequestRefused()
    if (forApp && code === 'app_unavailable') throw new DriveError('service_limited', 409)
    if (code === 'not_hosted') throw new BrokerNotServing()
    if (code === 'rate_limited' || r.status === 429) throw new DriveError('rate_limited', 503)
    if (code === 'provider_error') throw new DriveError('provider_unavailable', 503)
    throw new DriveError('broker_unavailable', 503)
  }

  /** The broker serves this team now (signed; the hosting service knows this team key and has a Google client). */
  async ready(signal?: AbortSignal): Promise<boolean> {
    return (await this.serving(signal)) === 'yes'
  }
  /** 'yes': served; 'not_served': the hosting service does not know this key (or stopped serving it); 'no': anything
   * else (not reachable, not configured, rate limited) */
  async serving(signal?: AbortSignal): Promise<'yes' | 'not_served' | 'no'> {
    try { return (await this.call('status', { v: 1 }, signal)).ok === true ? 'yes' : 'no' } catch (e) { return e instanceof BrokerNotServing ? 'not_served' : 'no' }
  }
  /** Ask the hosting service to serve this self-installed server at `selfOrigin` (it fetches the key there). true: it
   * said yes. Any refusal or an older console (404): false. */
  async register(signal?: AbortSignal): Promise<boolean> {
    if (!this.o.selfOrigin) return false
    try { return (await this.call('register', { v: 1, origin: this.o.selfOrigin }, signal)).ok === true } catch { return false }
  }
  /** Google's sign-in address for this flow, and the hosting service's own start page for it when it sent one
   * (connectUrl: kept only when it is exactly that page on the configured origin, else dropped). `locale`: the
   * person's Trina language, for that page and Google's screen; an older control plane that refuses it as a request
   * is asked again without it (its page then follows the team or the browser, as before). */
  async start(purpose: DriveBrokerPurpose, returnState: string, codeChallenge: string, app?: GoogleBrokerApp, locale?: string | null): Promise<{ authorizationUrl: string; connectUrl?: string }> {
    const body = { v: 1, purpose, returnState, codeChallenge, ...(app ? { app } : {}) }
    let j: Record<string, any>
    if (!isDriveBrokerLocale(locale)) j = await this.call('start', body)
    else {
      try { j = await this.call('start', { ...body, locale }) } catch (e) {
        if (!(e instanceof LocaleRefused)) throw e
        j = await this.call('start', body)
      }
    }
    const url = typeof j.authorizationUrl === 'string' ? j.authorizationUrl : ''
    // only ever send a person to Google's own sign-in page, or to the hosting service's page on the origin set here
    let u: URL
    try { u = new URL(url) } catch { throw new DriveError('broker_unavailable', 503) }
    if (u.protocol !== 'https:' || u.hostname !== 'accounts.google.com') throw new DriveError('broker_unavailable', 503)
    const connectUrl = driveBrokerConnectUrl(this.o.origin, j.connectUrl)
    return connectUrl ? { authorizationUrl: u.href, connectUrl } : { authorizationUrl: u.href }
  }
  /** Google's token answer (access_token, expires_in, scope; refresh_token = the SEALED token). */
  redeem(handoff: string, codeVerifier: string, signal?: AbortSignal) { return this.call('redeem', { v: 1, handoff, codeVerifier }, signal) }
  /** `app`: the Google app the token was made for (google-apps/), left out for Drive */
  refresh(sealedRefreshToken: string, signal?: AbortSignal, app?: GoogleBrokerApp) { return this.call('refresh', { v: 1, refreshToken: sealedRefreshToken, ...(app ? { app } : {}) }, signal) }
  /** Forget one sealed token at the hosting service (its `revoke` address): from then on it refuses to refresh that
   * token for anyone, while Google is never asked (its revoke ends the person's whole grant of the one shared Google
   * app, which their other Trina servers use too; docs/decisions/20261128-google-broker-grant-kept.md). Best effort:
   * this server has deleted its copy either way. */
  async forget(sealedRefreshToken: string): Promise<boolean> {
    try { await this.call('revoke', { v: 1, refreshToken: sealedRefreshToken }); return true } catch { return false }
  }
}
