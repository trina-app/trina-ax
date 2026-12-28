// The hosted service's addresses: where hosted team addresses live, the official relay, the pages the relay links
// to, and the default phone push gateway. They live here and only here. An edition with its own hosted service (editions/<name>/branding/service.json)
// writes its values into this file with `bun scripts/edition-service.ts editions/<name>/branding/service.json --apply`.
// Contract test vectors (shared/src/cloud-protocol/vectors*) keep their own example hosts on purpose.
export const SERVICE_HOSTS = {
  /** hosted team addresses are https://<team>.<teamDomain> */
  teamDomain: 'trina.app',
  /** the official relay the team server may connect to (Admin > System) */
  officialRelayUrl: 'wss://relay.trina.app/connect',
  /** where people get a claim code and manage the hosted service */
  accountHost: 'account.trina.app',
  /** the service status page */
  statusHost: 'status.trina.app',
  /** the phone push gateway a team server uses when its operator sets none (MYCEL_PUSH_GATEWAY, push.gatewayUrl);
   *  '' = no default, phone push stays off until the operator sets one (server/src/app-config.ts) */
  pushGatewayUrl: 'https://push.trina.app',
} as const

/** The public shop is an ordinary Chrome site only under the hosting service's domain block. */
export const CHROME_SHOP_HOST: string = 'shop.trina.app'

/** Skip only the service-domain entry for this exact host; configured team hosts still block it. */
export function isChromeTeamHostException(hostname: string, blockedHost: string): boolean {
  return CHROME_SHOP_HOST === `shop.${SERVICE_HOSTS.teamDomain}`
    && blockedHost.toLowerCase().replace(/\.$/, '') === SERVICE_HOSTS.teamDomain
    && hostname.toLowerCase().replace(/\.$/, '') === CHROME_SHOP_HOST
}

/** Is this host the hosted service's own (the official relay, a hosted team address)? */
export function isServiceHost(hostname: string): boolean {
  const h = hostname.toLowerCase()
  return h === SERVICE_HOSTS.teamDomain || h.endsWith(`.${SERVICE_HOSTS.teamDomain}`)
}

/** The origin of the hosting service's phone-check page (the admin step-up's text message: Google sends and checks the
 * code there, docs/AGENTS/plan/20261213-0539-admin-mfa-passkey-sms.md section 6). The team page may frame it (the app's
 * CSP frame-src, the desktop app's and the phone app's frame rules), and a team server offers texts only when the
 * hosting service names a page at this origin. null: an edition without a hosted service. */
export const PHONE_CHECK_ORIGIN: string | null = SERVICE_HOSTS.accountHost ? `https://${SERVICE_HOSTS.accountHost}` : null
