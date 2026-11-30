// The hosting service's console, as this team server reaches it for Sign in with Google (google-login-broker.ts), the
// setup console's owner claim (setup-console.ts), a hosted team's name (system/cloud-team-name.ts) and problem reports
// (system/problem-reports.ts). Every call is signed with this server's relay team key (<data>/relay/team-key.pem).
//
// Google Drive, Gmail, Google Calendar, Google Docs and Google Sheets never go through the hosting service any more
// (docs/decisions/20261130-google-broker-removed.md): a company connects them with its own Google app
// (integrations/google-drive/own-app.ts). What stays here is only what Sign in with Google and the calls above need:
//  - where the console is: MYCEL_GOOGLE_DRIVE_BROKER_URL (the variable keeps its old name: it is an operator's setting),
//    or, left out, the edition's console on a hosted server (brokerOrigin) and on a self-installed server with a public
//    address (selfInstalledDefault, docs/decisions/20261127-google-signin-selfhost.md);
//  - a self-installed server's registration at the console with the signed `register` call of
//    shared/src/cloud-protocol/drive-broker.ts (the console fetches this server's public key at GOOGLE_BROKER_KEY_PATH on
//    its own address, routes/drive.ts) and `admin.js google-broker-key` for a registration by hand.
// Nothing from these calls is logged.
import crypto, { type KeyObject } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { brokerSelfOrigin, DRIVE_BROKER_MAX_BODY_BYTES, DRIVE_BROKER_PATHS, driveBrokerAuthorization, driveBrokerSigningString } from '@mycel/shared/cloud-protocol'
import type { AppContext } from '../context'
import { publicHostOf, runKindOf } from '../system/deployment'
import { loadPrivateKey, publicKeyOf } from '@mycel/shared/relay-protocol'
import { SERVICE_HOSTS } from '@mycel/shared/service-hosts'

export interface BrokerIdentity { key: KeyObject; publicKey: string }
/** selfOrigin: this self-installed server's own address (https://<public host>), which it registers itself with the
 * console when the console does not serve it yet (`register`); absent: a hosted server, or a variable an operator set */
export interface BrokerOptions { origin: string; identity: () => BrokerIdentity; selfOrigin?: string }
type Fetch = (url: string, init: RequestInit) => Promise<Response>

/** The hosting service's console, where a hosted server signs in when its environment names none (null: an edition
 * without a hosted service). */
export const HOSTED_BROKER_ORIGIN: string | null = SERVICE_HOSTS.accountHost ? brokerUrlOrigin(`https://${SERVICE_HOSTS.accountHost}`) : null

/** The console origin from MYCEL_GOOGLE_DRIVE_BROKER_URL; left out of the environment on a hosted server,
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

/** An operator's console address as an origin: https, or http to this machine; never a path, query or credentials. */
export function brokerUrlOrigin(raw: string): string | null {
  let u: URL
  try { u = new URL(raw) } catch { return null }
  const loopback = u.hostname === '127.0.0.1' || u.hostname === 'localhost' || u.hostname === '[::1]'
  if (u.username || u.password || u.search || u.hash || (u.pathname !== '/' && u.pathname !== '')) return null
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && loopback)) return null
  return u.origin
}

/** A self-installed server's default (variable left out): the edition's console, and its own address to register
 * there. null: the variable is set (also empty or "off"), a hosted or dev server, office or self-installed without a
 * public address, an edition without a hosted service, or NODE_ENV=test (tests pass their own env). */
export function selfInstalledDefault(ctx: Pick<AppContext, 'config'>, env: Record<string, string | undefined> = process.env): { origin: string; selfOrigin: string } | null {
  if (env.MYCEL_GOOGLE_DRIVE_BROKER_URL !== undefined || env.NODE_ENV === 'test' || !HOSTED_BROKER_ORIGIN) return null
  const kind = runKindOf(ctx.config)
  if (kind !== 'selfhost' && kind !== 'office') return null
  const host = publicHostOf(ctx.config)
  const selfOrigin = host ? brokerSelfOrigin(`https://${host.toLowerCase()}`) : null
  // never register the console's own address
  if (!selfOrigin || selfOrigin === HOSTED_BROKER_ORIGIN) return null
  return { origin: HOSTED_BROKER_ORIGIN, selfOrigin }
}

/** What a self-installed server's operator gives the hosting service to register it by hand (`admin.js
 * google-broker-key`): the PUBLIC part of the relay team key the console calls are signed with (base64 SPKI), and the
 * server's public address (https://<tunnel.host>, the only address the browser may come back to), or null when it has
 * none. Never the private key. The key is only read, never made: the server makes it as its own account on start, and
 * a command run as another account (root) must not leave a key file the server cannot read. publicKey null: no key yet. */
export function googleBrokerKey(dataDir: string, tunnelHost: string | null | undefined): { publicKey: string | null; address: string | null } {
  const address = tunnelHost ? `https://${tunnelHost}` : null
  let pem: string
  try { pem = fs.readFileSync(path.join(dataDir, 'relay', 'team-key.pem'), 'utf8') } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return { publicKey: null, address }
    throw e
  }
  return { publicKey: publicKeyOf(loadPrivateKey(pem)), address }
}

/** A refresh token the hosting service sealed (its `ev1.` envelope) for a Google connection made through its retired
 * Google data broker: useless to this server and to Google, so it is never sent to Google (docs/decisions/
 * 20261130-google-broker-removed.md). Such a connection asks for a new sign-in once the company's own app is set. */
export const isBrokerToken = (token: string) => token.startsWith('ev1.')

/** Ask the console to serve this self-installed server at `selfOrigin` (the signed `register` call: the console fetches
 * the key at GOOGLE_BROKER_KEY_PATH on that address). true: it said yes. Any refusal, an older console (404) or no
 * answer: false. */
export async function registerAtConsole(o: BrokerOptions, fetcher: Fetch = fetch, now: () => number = Date.now): Promise<boolean> {
  if (!o.selfOrigin) return false
  const p = DRIVE_BROKER_PATHS.register, text = JSON.stringify({ v: 1, origin: o.selfOrigin })
  if (Buffer.byteLength(text) > DRIVE_BROKER_MAX_BODY_BYTES) return false
  try {
    const id = o.identity()
    const ts = now(), nonce = crypto.randomBytes(18).toString('base64url')
    const sig = crypto.sign(null, Buffer.from(driveBrokerSigningString(p, ts, nonce, crypto.createHash('sha256').update(text).digest('hex')), 'utf8'), id.key).toString('base64')
    const r = await fetcher(o.origin + p, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(20_000),
      headers: { 'content-type': 'application/json', authorization: driveBrokerAuthorization(id.publicKey, ts, nonce, sig) }, body: text,
    })
    if (!r.ok || Number(r.headers.get('content-length')) > 65_536) return false
    const raw = await r.text()
    if (raw.length > 65_536) return false
    const json = JSON.parse(raw) as unknown
    return !!json && typeof json === 'object' && !Array.isArray(json) && (json as { ok?: unknown }).ok === true
  } catch { return false }
}
