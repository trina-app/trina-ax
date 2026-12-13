// The phone app's identity for universal links (iOS) and app links (Android) (docs/DECISIONS.md "First run, phase 2"):
// every team server serves these two files under /.well-known/, so a tapped invite or team link on a hosted team
// address (`https://<name>.<teamDomain>/invite/…`, `/join#t=…`) opens the phone app (its screen ④ asks first), and so
// does a link to one of the team's pages (a chat, a room, a file: team-link.ts APP_PAGE_LINKS), which opens there. The
// values are the edition's (editions/<name>/branding/mobile.json: appleTeamId, bundleId); a test keeps them equal.
// Self-hosted servers serve the files too (harmless); the app declares only the hosted domain, so their links open
// the app through "앱에서 열기" (`<linkScheme>://open?url=…`) instead.
import { APP_PAGE_LINKS } from './team-link'

export const APP_LINKS = {
  /** <Apple developer team>.<bundle id> */
  iosAppIds: ['YWW96288YY.app.trina.ax'] as readonly string[],
  androidPackage: 'app.trina.ax',
  /** SHA-256 of the certificates the app is signed with, "AA:BB:…". Now: the edition's upload key, which signs the APK
   * published on the release channel's update feed. The app is not public on Google Play yet; once
   * Play signs it, installs from Play carry Play's app signing key instead, so add that key's fingerprint here too
   * (Play Console › Test and release › App integrity › App signing). An empty list makes /.well-known/assetlinks.json
   * answer 404. */
  androidCertSha256: [
    '6F:9C:90:4B:59:83:9C:1C:F4:9C:95:95:77:EE:01:FE:78:02:63:35:CC:32:F8:FB:79:CA:F3:BA:08:C9:CA:7A',
    // Google Play's app signing key: installs from Play are signed with it (Play Console › App integrity › App signing)
    '8E:15:1D:64:3C:87:6B:8D:B4:B1:C5:A6:5A:47:00:E2:32:85:66:16:DB:90:79:45:0F:F6:6B:0B:BB:49:9C:81',
  ] as readonly string[],
}

/** The pages that open the app: an invite link and the team link (its token is in the fragment, `#t=`); and the team's
 * own pages people send each other (team-link.ts APP_PAGE_LINKS: a chat, a room, a file link, a project, Files). */
export const APP_LINK_PATHS = { invite: '/invite/*', join: '/join' } as const

/** APP_PAGE_LINKS as iOS components: a prefix with `*` after it, a whole path as it is. */
export const appPageComponents = () => APP_PAGE_LINKS.map((l) => ({ '/': 'prefix' in l ? `${l.prefix}*` : l.path, comment: 'a page of the team' }))

/** /.well-known/apple-app-site-association (iOS 13+ `components`; JSON, served without a redirect). `webcredentials`:
 * the app may use this host's passkeys in its WebView (admin step-up, the app's `webcredentials:*.<team domain>`; for
 * the wildcard iOS reads the file at the root domain, so the trina.app root serves the same file). */
export function appleAppSiteAssociation(ids = APP_LINKS) {
  return {
    webcredentials: { apps: [...ids.iosAppIds] },
    applinks: {
      details: [
        {
          appIDs: [...ids.iosAppIds],
          components: [
            { '/': APP_LINK_PATHS.invite, comment: 'an invite link' },
            { '/': APP_LINK_PATHS.join, '#': 't=*', comment: 'the team link' },
            ...appPageComponents(),
          ],
        },
      ],
    },
  }
}

const certPrints = (ids: typeof APP_LINKS) => ids.androidCertSha256.filter((p) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(p))

/** /.well-known/assetlinks.json, or null while no valid certificate fingerprint is set. `get_login_creds`: the app may
 * use this host's passkeys (Android's Credential Manager checks the passkey's relying party, the team's host, here
 * before the app's WebView may ask for one: admin step-up). */
export function assetLinks(ids = APP_LINKS) {
  const prints = certPrints(ids)
  if (!prints.length) return null
  return [{ relation: ['delegate_permission/common.handle_all_urls', 'delegate_permission/common.get_login_creds'], target: { namespace: 'android_app', package_name: ids.androidPackage, sha256_cert_fingerprints: prints } }]
}

/** The origins the Android app's passkey answers carry (`clientDataJSON.origin`): the app's WebView asks for a passkey
 * on the app's behalf (WEB_AUTHENTICATION_SUPPORT_FOR_APP), so the origin names the app's signing certificate, not the
 * page: `android:apk-key-hash:` + the certificate's SHA-256 in unpadded base64url. One per fingerprint above. */
export function androidAppOrigins(ids = APP_LINKS): string[] {
  return certPrints(ids).map((p) => `android:apk-key-hash:${btoa(String.fromCharCode(...p.split(':').map((h) => parseInt(h, 16)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')}`)
}

/**
 * The App Store id of an `apps.apple.com` listing (`…/app/<name>/id6829192435?platform=iphone` → `6829192435`), or
 * null for '' or anything else. Used for Apple's Smart App Banner on the join pages (docs/DECISIONS.md "Get the app").
 */
export function appStoreId(listing: string): string | null {
  try {
    const u = new URL(listing)
    if (u.protocol !== 'https:' || u.hostname !== 'apps.apple.com') return null
    return /\/id(\d{5,15})$/.exec(u.pathname)?.[1] ?? null
  } catch {
    return null
  }
}

/**
 * Apple's Smart App Banner for the invite and team-link pages (`/invite/<token>`, `/join`), or null when the edition
 * names no App Store listing. Never an `app-argument`: an invite's token is in its path, and the team link's token is
 * in the fragment, which the server never sees (the address without it tells the app nothing). The id is digits only,
 * so the tag needs no escaping.
 */
export function smartAppBanner(iphoneListing: string): string | null {
  const id = appStoreId(iphoneListing)
  return id ? `<meta name="apple-itunes-app" content="app-id=${id}" />` : null
}

/** The pages the Smart App Banner goes on: an invite (`/invite/<token>`) and the team link (`/join`). */
export const joinPagePath = (p: string) => p === '/join' || /^\/invite\/[^/]+$/.test(p)
