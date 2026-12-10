// PWA: service worker registration (production builds only), the "install as an app" prompt and the facts that the
// install guide (Settings > Apps and about, components/settings/InstallGuide.tsx) uses: the platform, "already installed" and
// the step order. The service worker caches only hashed static files; index.html, /api and the WebSocket always go
// to the network.
import { useEffect, useState } from 'react'
import { clientKind } from './desktop'

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

let deferred: BeforeInstallPromptEvent | null = null
const listeners = new Set<() => void>()

export function initPwa() {
  if (typeof window === 'undefined') return
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault()
    deferred = e as BeforeInstallPromptEvent
    listeners.forEach((l) => l())
  })
  window.addEventListener('appinstalled', () => {
    deferred = null
    listeners.forEach((l) => l())
  })
  if (import.meta.env.PROD && 'serviceWorker' in navigator && window.isSecureContext) {
    window.addEventListener('load', () => {
      // Inside the phone app the app shows its own offline / cannot-reach screen, with "Change team address". A worker's
      // cached offline page would hide it (Android's WebView runs workers), and a person whose team server is gone
      // could not leave. So the app's WebView gets no worker, and one left from before is removed.
      if (insidePhoneApp(window)) {
        void navigator.serviceWorker.getRegistrations().then(all => Promise.all(all.map(r => r.unregister()))).catch(() => {})
        return
      }
      navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => { /* not fatal: the app works without it */ })
    })
  }
}
/** react-native-webview defines window.ReactNativeWebView before the page's own scripts run (both platforms). */
export const insidePhoneApp = (w: object) => typeof (w as { ReactNativeWebView?: { postMessage?: unknown } }).ReactNativeWebView?.postMessage === 'function'

/** Installed: the browser shows the app in its own window (display-mode: standalone), or iOS Safari opened it from
 * the Home Screen (navigator.standalone). */
export const standaloneOf = (displayStandalone: boolean, navStandalone: unknown) => displayStandalone || navStandalone === true
export const isStandalone = () => typeof window !== 'undefined' && standaloneOf(!!window.matchMedia?.('(display-mode: standalone)').matches, (navigator as { standalone?: boolean }).standalone)
export type Platform = 'ios' | 'android' | 'mac' | 'windows' | 'linux' | 'other'
/** iPadOS Safari says "Macintosh", so a Mac with touch points is an iPad. Linux: a Linux desktop's browser (X11 or
 * Wayland, "Linux" in the user agent; not FreeBSD and the like, whose "X11" user agent names no Linux), never Android (its user agent says Linux too), ChromeOS ("CrOS": the Linux
 * desktop app does not run there) or an Android tablet asking for the desktop site (Chrome then sends a Linux desktop
 * user agent, but the device has touch points and an ARM processor in navigator.platform; an ARM Linux laptop with a
 * touchscreen is missed that way and gets no app link, the price of never offering a Linux app to a tablet). */
export function platformOf(ua: string, navPlatform = '', maxTouchPoints = 0): Platform {
  if (/iPad|iPhone|iPod/.test(ua) || (navPlatform === 'MacIntel' && maxTouchPoints > 1)) return 'ios'
  if (/Android/i.test(ua)) return 'android'
  if (/Macintosh|Mac OS X/i.test(ua)) return 'mac'
  if (/Windows/i.test(ua)) return 'windows'
  if (/CrOS/.test(ua)) return 'other'
  if (/Linux/.test(ua)) return maxTouchPoints > 0 && /arm|aarch64/i.test(navPlatform) ? 'other' : 'linux'
  return 'other'
}
/** The computers the desktop app is made for (macOS, Windows, Linux): their browsers get its `<scheme>://` links. */
export type DesktopPlatform = 'mac' | 'windows' | 'linux'
export const desktopPlatform = (p: Platform): p is DesktopPlatform => p === 'mac' || p === 'windows' || p === 'linux'
export function platform(): Platform {
  if (typeof navigator === 'undefined') return 'other'
  return platformOf(navigator.userAgent, navigator.platform, navigator.maxTouchPoints)
}
export const isIos = () => platform() === 'ios'

/** The computer's browser, for the install steps: Chrome and Edge install from the address bar, Safari (macOS 14+)
 * from File → Add to Dock, Firefox cannot install a web app. Other Chromium browsers (Brave, Whale, Arc, Opera…) are
 * shown Chrome's steps; only the old Presto Opera is "other". */
export type Browser = 'chrome' | 'edge' | 'safari' | 'firefox' | 'other'
export function browserOf(ua: string): Browser {
  if (/Edg\//.test(ua)) return 'edge'
  if (/OPR\//.test(ua)) return 'chrome'
  if (/Opera/.test(ua)) return 'other'
  if (/Firefox\/|FxiOS/.test(ua)) return 'firefox'
  if (/Chrome\/|Chromium\/|CriOS/.test(ua)) return 'chrome'
  if (/Safari\//.test(ua) && /Version\//.test(ua)) return 'safari'
  return 'other'
}
export const browser = (): Browser => (typeof navigator === 'undefined' ? 'other' : browserOf(navigator.userAgent))
/** Whether this browser can install the page as an app (the guide's steps work in it) */
export const canInstallIn = (b: Browser) => b !== 'firefox' && b !== 'other'

/** The step groups of the install guide. A Mac, Windows or Linux computer uses the desktop steps. */
export type GuidePlatform = 'ios' | 'android' | 'desktop'
const GUIDES: GuidePlatform[] = ['ios', 'android', 'desktop']
/** The steps for this device first, then the others in a fixed order. */
export function guideOrder(p: Platform): GuidePlatform[] {
  const first: GuidePlatform = p === 'ios' || p === 'android' ? p : 'desktop'
  return [first, ...GUIDES.filter((g) => g !== first)]
}
/** The guide is for a web browser only. The desktop app and the phone app are already apps. */
export const installGuideShown = () => clientKind() === 'web'
/** Push needs the installed app: iOS gives web push (16.4+) only to a Home Screen app, never to a Safari tab. */
export const pushNeedsInstall = (p: Platform = platform(), standalone = isStandalone(), web = installGuideShown()) => web && p === 'ios' && !standalone

export function useInstallPrompt() {
  const [, setN] = useState(0)
  useEffect(() => {
    const l = () => setN((n) => n + 1)
    listeners.add(l)
    return () => {
      listeners.delete(l)
    }
  }, [])
  return {
    canPrompt: !!deferred,
    async prompt() {
      if (!deferred) return false
      await deferred.prompt()
      const r = await deferred.userChoice
      deferred = null
      listeners.forEach((l) => l())
      return r.outcome === 'accepted'
    },
  }
}
