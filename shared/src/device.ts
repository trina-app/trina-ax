// Which device a window runs on (docs/decisions/20261201-device-facts-phase0.md): the operating system, the desktop or
// phone app's version, the web browser, and for a newer desktop app a plain name ("MacBook Pro", "Windows PC") and its
// computer's random id. The server reads it from each WebSocket (realtime/hub.ts): the User-Agent says the system and
// the app's version; the desktop app's page adds the rest on connect (DesktopBridge.device). Display facts only: a
// window can claim anything, so nothing decides access by them. One place for the server, the web and the desktop app.

export type DeviceOs = 'mac' | 'windows' | 'linux' | 'ios' | 'android' | 'chromeos'
/** desktop: the desktop app; phone: the phone app; web: a web browser (a computer's or a phone's); panel: the Chrome
 * extension's side panel */
export type DeviceKind = 'desktop' | 'phone' | 'web' | 'panel'

export interface DeviceFacts {
  kind: DeviceKind
  os: DeviceOs | null
  /** "Windows 11", "macOS 15.1" (the desktop app's hello; absent otherwise) */
  osVersion?: string
  /** the desktop or phone app's version ("0.31.0") */
  appVersion?: string
  /** a web window's browser ("Chrome", "Edge", "Safari") */
  browser?: string
  /** the desktop app's plain name for its computer ("MacBook Pro", "Windows PC"); never a hostname */
  name?: string
  /** the computer's random id (32 hex) the desktop app keeps (desktop/src/main/chrome-profiles.ts computerId); the same
   * one its browser profile links carry in `app_profile` */
  computer?: string
}

/** What a desktop app's page says on connect (WsConnectQuery dn / dv / dc). */
export interface DeviceHello { name?: string | null; osVersion?: string | null; computer?: string | null }

/** A claimed text as a display fact: control, format and bidi characters out, spaces folded, at most `max` characters. */
export function cleanClaim(v: unknown, max = 40): string | undefined {
  if (typeof v !== 'string') return undefined
  const s = v.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff"<>`]/g, ' ').replace(/\s+/g, ' ').trim()
  return s ? [...s].slice(0, max).join('').trim() : undefined
}

const COMPUTER_ID = /^[0-9a-f]{32}$/

/** The device a User-Agent names. `chMobile`: Chromium's Sec-CH-UA-Mobile ("?1" on a phone). */
export function deviceOfUserAgent(ua: string | null | undefined, chMobile?: string | null): DeviceFacts {
  const s = ua ?? ''
  const os: DeviceOs | null = /\b(iPhone|iPad|iPod)\b/.test(s) ? 'ios'
    : /\bAndroid\b/.test(s) ? 'android'
      : /\bCrOS\b/.test(s) ? 'chromeos'
        : /\bWindows\b/.test(s) ? 'windows'
          : /\b(Macintosh|Mac OS X)\b/.test(s) ? 'mac'
            : /\b(Linux|X11)\b/.test(s) ? 'linux' : null
  // the desktop app (Electron): "… TrinaAX/0.31.0 Chrome/… Electron/…". The app's name is any token without spaces or
  // slashes (Electron drops the spaces): a Windows test copy is "<app> (copy)", so "<App>(copy)/0.40.0"; read as a
  // web browser, its AI was told nothing there reaches the computer while its terminal ran (Windows QA 2026-12-06 N8)
  const desktop = /(?:^|\s)[^\s/]+\/(\d+\.\d+\.\d+[\w.-]*)\s+Chrome\/[\d.]+\s+Electron\//.exec(s)
  if (desktop) return { kind: 'desktop', os, appVersion: desktop[1]!.slice(0, 24) }
  // the phone app's WebView: "… TrinaAX-Mobile/1.0.14" (mobile/App.tsx applicationNameForUserAgent)
  const phone = /\b[A-Za-z0-9]+-Mobile\/(\d+\.\d+\.\d+[\w.-]*)/.exec(s)
  if (phone) return { kind: 'phone', os: os ?? (chMobile?.trim() === '?1' ? 'android' : null), appVersion: phone[1]!.slice(0, 24) }
  const browser = /\bEdg(A|iOS)?\//.test(s) ? 'Edge'
    : /\bWhale\//.test(s) ? 'Whale'
      : /\bSamsungBrowser\//.test(s) ? 'Samsung Internet'
        : /\b(OPR|Opera)\//.test(s) ? 'Opera'
          : /\b(Firefox|FxiOS)\//.test(s) ? 'Firefox'
            : /\b(Chrome|CriOS|Chromium)\//.test(s) ? 'Chrome'
              : /\bSafari\//.test(s) ? 'Safari' : undefined
  return { kind: 'web', os, ...(browser ? { browser } : {}) }
}

/** The facts with a desktop app's hello added (only a desktop app's: a web page has no bridge to say it). */
export function withHello(f: DeviceFacts, h: DeviceHello | null | undefined): DeviceFacts {
  if (!h || f.kind !== 'desktop') return f
  const name = cleanClaim(h.name, 40)
  const osVersion = cleanClaim(h.osVersion, 40)
  const computer = typeof h.computer === 'string' && COMPUTER_ID.test(h.computer) ? h.computer : undefined
  return { ...f, ...(name ? { name } : {}), ...(osVersion ? { osVersion } : {}), ...(computer ? { computer } : {}) }
}

/** The system's name as people say it. */
export const osWord = (os: DeviceOs | null | undefined): string =>
  os === 'mac' ? 'Mac' : os === 'windows' ? 'Windows' : os === 'linux' ? 'Linux' : os === 'ios' ? 'iOS' : os === 'android' ? 'Android' : os === 'chromeos' ? 'ChromeOS' : 'an unknown system'

/** A computer's name when it has none of its own (UX review: never a hostname). */
export const computerWord = (os: DeviceOs | null | undefined): string =>
  os === 'mac' ? 'Mac' : os === 'windows' ? 'Windows PC' : os === 'linux' ? 'Linux PC' : os === 'chromeos' ? 'Chromebook' : 'computer'

/** The device's plain name: its own ("MacBook Pro"), else by its kind and system ("Windows PC", "iPhone"). */
export function deviceName(f: DeviceFacts): string {
  if (f.name) return f.name
  if (f.kind === 'phone' || ((f.kind === 'web') && (f.os === 'ios' || f.os === 'android'))) return f.os === 'ios' ? 'iPhone' : f.os === 'android' ? 'Android phone' : 'phone'
  return computerWord(f.os)
}

/** A phone or tablet (no browser profiles, no apps on the computer). */
export const onPhone = (f: DeviceFacts) => f.kind === 'phone' || f.os === 'ios' || f.os === 'android'

/** One key per device as far as the facts tell: the computer's id, else its kind and system (two old Windows apps of one
 * person are one "Windows PC" then; different systems are always different devices). */
export function deviceKey(f: DeviceFacts): string {
  if (f.computer) return `c:${f.computer}`
  if (f.kind === 'desktop' || f.kind === 'panel') return `os:${f.os ?? 'unknown'}`
  if (f.kind === 'phone') return `phone:${f.os ?? 'unknown'}`
  return `web:${f.os ?? 'unknown'}:${f.browser ?? 'browser'}`
}

/** The computer a device runs on, as a browser profile's key would name it: its id, else its system. A phone has none. */
export function computerKeyOf(f: DeviceFacts): { computer?: string; os: DeviceOs | null } | null {
  if (onPhone(f)) return null
  return { ...(f.computer ? { computer: f.computer } : {}), os: f.os }
}

/** One sentence about a device for the AI: "the <app> desktop app 0.31.0 on Windows 11 (Windows PC)". */
export function describeDevice(f: DeviceFacts, product: string): string {
  const sys = f.osVersion ?? osWord(f.os)
  switch (f.kind) {
    case 'desktop': return `the ${product} desktop app${f.appVersion ? ` ${f.appVersion}` : ''} on ${sys} (${deviceName(f)})`
    case 'phone': return `the ${product} phone app${f.appVersion ? ` ${f.appVersion}` : ''} on ${f.os === 'ios' ? 'an iPhone or iPad' : f.os === 'android' ? 'Android' : 'a phone'}`
    case 'panel': return `the ${product} side panel in a browser on ${sys}`
    default: return `${product} in ${f.browser ?? 'a web browser'} on ${onPhone(f) ? (f.os === 'ios' ? 'an iPhone or iPad' : 'an Android phone') : sys}`
  }
}

/** "0.30.0" < "0.31.0" (numbers only; a pre-release counts as its release). */
export function versionBelow(v: string | undefined, than: string): boolean {
  if (!v) return false
  const a = v.split(/[.-]/).slice(0, 3).map((x) => parseInt(x, 10) || 0)
  const b = than.split('.').map((x) => parseInt(x, 10) || 0)
  for (let i = 0; i < 3; i++) { if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) < (b[i] ?? 0) }
  return false
}

/** What a desktop app of this version can't do yet (keyed on the version the window says, so a forgotten bridge bump
 * still tells the truth): the release that brought each ability. */
export const DESKTOP_ABILITIES = {
  /** its own browser types passwords and codes the person gives (2026-11-30, browser-secrets-like-claude) */
  passwords: '0.30.0',
  /** Settings › AI browser links Chrome, Edge or Brave profiles of this computer from the app (app-led linking) */
  chromeLink: '0.22.0',
  /** it opens a closed linked browser profile of this computer by itself when the AI needs it (bridge
   * chromeProfiles.open; docs/decisions/20261207-browser-profile-opens-itself.md) */
  openProfile: '0.43.0',
} as const
export type DesktopAbility = keyof typeof DESKTOP_ABILITIES
export const lacks = (f: DeviceFacts, a: DesktopAbility) => f.kind === 'desktop' && versionBelow(f.appVersion, DESKTOP_ABILITIES[a])

/** The model family from a Mac's hw.model ("MacBookPro18,3" -> "MacBook Pro"); "Mac" when it does not say. */
export function macModelName(hwModel: string | null | undefined): string {
  const m = (hwModel ?? '').trim()
  if (/^MacBookPro/i.test(m)) return 'MacBook Pro'
  if (/^MacBookAir/i.test(m)) return 'MacBook Air'
  if (/^MacBook/i.test(m)) return 'MacBook'
  if (/^Macmini/i.test(m)) return 'Mac mini'
  if (/^iMacPro/i.test(m)) return 'iMac Pro'
  if (/^iMac/i.test(m)) return 'iMac'
  if (/^MacPro/i.test(m)) return 'Mac Pro'
  return 'Mac'
}

/** "Windows 11" from os.release() "10.0.22631" (build 22000 and later is Windows 11), "Windows 10" before it. */
export function windowsVersionName(release: string | null | undefined): string {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(release ?? '')
  if (!m) return 'Windows'
  if (m[1] === '10' && m[2] === '0') return Number(m[3]) >= 22000 ? 'Windows 11' : 'Windows 10'
  return 'Windows'
}

/** The computer id a browser profile's app key starts with (shared/src/chrome-native.ts appProfileKey), or null. */
export const computerOfAppProfile = (key: string | null | undefined): string | null => (key ? /^([0-9a-f]{32}):/.exec(key)?.[1] ?? null : null)

/** The system a link's browser name ends with ("Chrome on Mac"), or null. */
export function osOfBrowserLabel(browser: string | null | undefined): DeviceOs | null {
  const m = / on (Mac|Windows|Linux|ChromeOS)$/.exec(browser ?? '')?.[1]
  return m === 'Mac' ? 'mac' : m === 'Windows' ? 'windows' : m === 'Linux' ? 'linux' : m === 'ChromeOS' ? 'chromeos' : null
}

/** Is a browser profile (its app key and browser name) on this computer: true, false, or null when it can't be told. */
/** `online`: the person's devices with a window open now; a profile whose id is another computer's on the same system
 * counts as elsewhere only while that computer is online (an id made again after a reinstall leaves old links with the
 * old id: they are still this computer's as far as anyone can tell). */
export function profileOnComputer(p: { appProfile?: string | null; browser?: string | null }, here: { computer?: string; os: DeviceOs | null } | null, online: readonly DeviceFacts[] = []): boolean | null {
  if (!here) return null
  const id = computerOfAppProfile(p.appProfile)
  const os = osOfBrowserLabel(p.browser)
  if (os && here.os && os !== here.os) return false
  if (id && here.computer) return id === here.computer ? true : online.some((d) => d.computer === id) ? false : null
  return null
}

/** Two devices are the same computer or phone as far as the facts tell: the same id; else the same system on a computer
 * when one of them has no id (the web page and the desktop app on one Mac); a phone only another window of its phone. */
export function sameDevice(a: DeviceFacts, b: DeviceFacts): boolean {
  if (onPhone(a) || onPhone(b)) return onPhone(a) && onPhone(b) && a.os === b.os && a.kind === b.kind
  if (a.computer && b.computer) return a.computer === b.computer
  return a.os === b.os
}

/** The computer a browser profile link is on, by its plain name: the desktop app of that computer while it is open and
 * says its name ("MacBook Pro"), else the system its browser name ends with ("Mac", "Windows PC"); null: not known. */
export function computerNameOf(link: { appProfile?: string | null; browser?: string | null }, online: readonly DeviceFacts[]): string | null {
  const id = computerOfAppProfile(link.appProfile)
  const named = id ? online.find((d) => d.computer === id) : undefined
  if (named) return deviceName(named)
  const os = osOfBrowserLabel(link.browser)
  return os ? computerWord(os) : null
}
