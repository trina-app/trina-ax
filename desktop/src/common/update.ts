// Desktop app updates (docs/OFFICE.md "자동 업데이트"), the parts without Electron (unit-tested in
// tests/unit/office-update.test.ts, "desktop updater configuration").
//
// Windows: electron-updater with the generic provider pointed at the open team's own address + /downloads/ (the team
// server puts the installer and its latest.yml there after each of its updates: an office Mac, server/src/office/update.ts,
// or a Linux server, server/src/system/windows-app.ts, both from the signed release feed), with the team session as a
// Bearer token because /downloads/ is for signed-in people only. Checked 20 s after start and every 4 hours, downloaded
// in the background, installed when the app quits or when the person clicks "다시 시작". The installer is unsigned
// NSIS (no Authenticode certificate yet, so SmartScreen warns; no publisherName, so electron-updater asks for no
// signature). latest.yml's sha512 comes from the same server, so it proves nothing on its own: before anything
// installs, the downloaded file must be the one the product's Ed25519-signed release names (./update-verify.ts, owner
// decision 2026-11-11), read from the team's /downloads/<channel>.json or the release feed.
// macOS (the Developer ID signed, notarized dmg, since 0.5.5): the same as Windows, electron-updater's Mac updater on
// <team address>/downloads/latest-mac.yml and the update zip it names (the team server puts both there from the signed
// release, office/update.ts offerMac). The zip must be the one the signed release names before it is handed to
// Squirrel.Mac, which also takes only an app signed by the same Developer ID team. A team server that offers no
// latest-mac.yml yet (older than 0.5.5) keeps the old notice: /downloads/index.json read with the team page's own
// cookies, a newer Mac item announced once per version, with a link to Settings > Get the apps.
// Linux (docs/decisions/20261119-linux-desktop-app.md): the AppImage (APPIMAGE set) like Windows, electron-updater's
// AppImage updater on <team address>/downloads/latest-linux.yml (latest-linux-arm64.yml) and the AppImage it names,
// checked against the signed release before it replaces the AppImage on quit. The .deb updates through no updater (a
// dpkg install would ask for an admin password): it reads the team's signed /downloads/<channel>.json and says once per
// version that a newer one is out, with the download page (./update-verify.ts linuxNotice).
// Store build (Mac App Store: process.mas; Microsoft Store: process.windowsStore, true inside an MSIX package): nothing;
// the store updates it, and a store does not allow pointing to another download (editions/trina/mac-app-store,
// editions/trina/microsoft-store). Settings > Get the apps of such a build lists no installer either, for the Mac or Windows
// (the bridge's store flag, web/src/lib/downloads.ts offeredDownloads).
export const FIRST_CHECK_MS = 20_000
export const CHECK_EVERY_MS = 4 * 3600_000

export type UpdateMode = 'auto-install' | 'notice' | 'off'

/** a Mac App Store or Microsoft Store build (Electron's process.mas / process.windowsStore): the store updates it */
export function storeBuild(p: { mas?: boolean; windowsStore?: boolean }): boolean {
  return p.mas === true || p.windowsStore === true
}

/** the packaged app's package.json says it is the Developer ID build (electron-builder.devid.config.ts extraMetadata) */
export function selfUpdatingMac(pkg: unknown): boolean {
  return !!pkg && typeof pkg === 'object' && (pkg as { macSelfUpdate?: unknown }).macSelfUpdate === true
}

/** what this build does: electron-updater in a packaged Windows app, in the Developer ID signed Mac app (`macSigned`)
 * and in a Linux AppImage (`appImage`: the APPIMAGE path the AppImage runtime sets), the notice in any other packaged
 * Mac app (an unsigned dmg: Squirrel.Mac would refuse every update) and in a Linux .deb, never in a store build
 * (MYCEL_DESKTOP_UPDATE_TEST forces a mode in development and tests, not in a store build). A packaged copy with its own
 * data folder (`ownData`, MYCEL_DESKTOP_USER_DATA: a test, a scratch copy of a release) never updates itself: its
 * installer would replace the installed app, and a restart could lose the variable and open the person's real data. */
export function updateMode(platform: string, packaged: boolean, forced?: string, store = false, macSigned = false, appImage?: string, ownData = false): UpdateMode {
  if (store || (packaged && ownData)) return 'off'
  if (forced === 'auto-install' || forced === 'notice' || forced === 'off') return forced
  if (!packaged) return 'off'
  if (platform === 'win32') return 'auto-install'
  if (platform === 'darwin') return macSigned ? 'auto-install' : 'notice'
  if (platform === 'linux') return appImage ? 'auto-install' : 'notice'
  return 'off'
}

/** <team origin>/downloads/ (only an https team address; a dev address on *.localhost may be http) */
export function feedUrlFor(origin: string): string | null {
  let u: URL
  try { u = new URL(origin) } catch { return null }
  const devHttp = u.protocol === 'http:' && (u.hostname === 'localhost' || u.hostname.endsWith('.localhost') || u.hostname === '127.0.0.1')
  if (u.protocol !== 'https:' && !devHttp) return null
  if (u.username || u.password) return null
  return `${u.origin}/downloads/`
}

/** electron-updater's generic provider options for a team */
export function genericFeed(origin: string, token: string | null): { provider: 'generic'; url: string; requestHeaders?: Record<string, string> } | null {
  const url = feedUrlFor(origin)
  if (!url) return null
  return { provider: 'generic', url, ...(token && /^[A-Za-z0-9_-]{20,200}$/.test(token) ? { requestHeaders: { Authorization: `Bearer ${token}` } } : {}) }
}

/** semver order (numbers as numbers; a release after its pre-releases) */
export function compareVersions(a: string, b: string): number {
  const split = (v: string) => {
    const core = v.split('+', 1)[0]!
    const dash = core.indexOf('-')
    return { nums: (dash < 0 ? core : core.slice(0, dash)).split('.').map((x) => parseInt(x, 10) || 0), pre: dash < 0 ? null : core.slice(dash + 1).split('.') }
  }
  const x = split(a), y = split(b)
  for (let i = 0; i < 3; i++) if ((x.nums[i] ?? 0) !== (y.nums[i] ?? 0)) return (x.nums[i] ?? 0) < (y.nums[i] ?? 0) ? -1 : 1
  if (!x.pre || !y.pre) return x.pre === y.pre ? 0 : x.pre ? -1 : 1
  for (let i = 0; i < Math.max(x.pre.length, y.pre.length); i++) {
    const p = x.pre[i], q = y.pre[i]
    if (p === q) continue
    if (p === undefined) return -1
    if (q === undefined) return 1
    const pn = /^\d+$/.test(p), qn = /^\d+$/.test(q)
    if (pn && qn) { if (Number(p) !== Number(q)) return Number(p) < Number(q) ? -1 : 1; continue }
    if (pn !== qn) return pn ? -1 : 1
    return p < q ? -1 : 1
  }
  return 0
}

/** The newest Mac app in /downloads/index.json that is newer than this one, or null. */
export function macNotice(index: unknown, appVersion: string): { version: string; file: string } | null {
  const items = (index as { items?: unknown })?.items
  if (!Array.isArray(items)) return null
  let best: { version: string; file: string } | null = null
  for (const i of items) {
    if (!i || typeof i !== 'object') continue
    const { platform, version, file } = i as Record<string, unknown>
    if (platform !== 'mac' || typeof version !== 'string' || typeof file !== 'string') continue
    if (!/^\d{1,4}\.\d{1,4}\.\d{1,6}(-[0-9A-Za-z.]{1,40})?$/.test(version)) continue
    if (compareVersions(version, appVersion) <= 0) continue
    if (!best || compareVersions(version, best.version) > 0) best = { version, file }
  }
  return best
}
