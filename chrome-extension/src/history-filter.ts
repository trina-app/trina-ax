// What of the person's browsing history the team's AI may see (search_browser_history;
// docs/decisions/20261129-browser-history-search.md): web pages only, never the team's own addresses, account-security
// and password pages (sites.ts hardBlock, accountPage), banking, payment and crypto sites (shared/src/sensitive-sites.ts), and no part
// of an address that looks like a secret (a token, a code, a session id, a user name and password). Pure: unit-tested in
// tests/unit/chrome-ext-history.test.ts; history.ts calls Chrome.
import { CHROME_HISTORY_TITLE_MAX, CHROME_HISTORY_URL_MAX, type ChromeHistoryResult } from '../../shared/src/api/chrome'
import { accountPage, hardBlock, hostKey, office, sensitive } from './sites'
import { stripMark } from './title-mark'

/** the optional permissions a history search asks for, in one Chrome prompt */
export const HISTORY_PERMISSIONS = { permissions: ['history', 'sessions'] }
/** query keys whose value is a secret (or might be): shown as "…" */
const SECRET_KEY = /^(?:.*[_-])?(token|tokens|code|key|apikey|secret|sig|signature|session|sessionid|sid|ssid|auth|authorization|password|passwd|pass|pwd|otp|ticket|state|nonce|jwt|hash|assertion|saml|samlresponse|credential|credentials|login_hint|email)$/i
/** a value that looks random enough to be a secret: long, no spaces, mixed letters and digits */
const RANDOM = /^[A-Za-z0-9_\-+/=.%~]{24,}$/

/** random-looking enough to be a token: long, no spaces, letters and digits mixed */
function secretLike(v: string): boolean {
  return RANDOM.test(v) && /[0-9]/.test(v) && /[A-Za-z]/.test(v)
}

function decodeSafe(s: string): string {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}

/** a value of a query string kept as is, or "…" when it may be a secret */
function keepValue(key: string, value: string): string {
  if (SECRET_KEY.test(key)) return '…'
  if (secretLike(value)) return '…'
  return value
}

/**
 * The address as the AI may see it, or null when it is never shown: not a web page, the team's own, an account or
 * password page, banking, payment or crypto. User name and password go; secret-looking query values become "…"; a
 * fragment with a value in it (#access_token=…) goes.
 */
export function shownUrl(raw: string, teamHosts: readonly string[]): string | null {
  let u: URL
  try {
    u = new URL(raw)
  } catch {
    return null
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return null
  if (hardBlock(u, teamHosts) || accountPage(u)) return null
  // banking, payment and crypto; office-network addresses (a private IP, an intranet name)
  if (sensitive(hostKey(u)) || office(hostKey(u))) return null
  u.username = ''
  u.password = ''
  if (u.search) {
    const kept = [...u.searchParams].map(([k, v]) => [k, keepValue(k, v)] as const)
    u.search = ''
    for (const [k, v] of kept) u.searchParams.append(k, v)
  }
  // a path part that looks like a secret (a reset or invite token, a share id): "…"
  const parts = u.pathname.split('/')
  if (parts.some((p) => secretLike(decodeSafe(p)))) u.pathname = parts.map((p) => (secretLike(decodeSafe(p)) ? '…' : p)).join('/')
  if (u.hash && (u.hash.includes('=') || u.hash.length > 80 || secretLike(decodeSafe(u.hash.slice(1))))) u.hash = ''
  const s = u.toString().replace(/%E2%80%A6/gi, '…')
  return s.length > CHROME_HISTORY_URL_MAX ? null : s
}

/** a page title as plain one-line text */
export function shownTitle(raw: string | undefined): string {
  // a visit made while the AI used the tab has this profile's title mark in Chrome's history (title-mark.ts): never shown
  return stripMark(raw ?? '').replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, CHROME_HISTORY_TITLE_MAX)
}

/** every word of `text` is in the title or the address (case-insensitive); '' matches everything */
export function matches(text: string, title: string, url: string): boolean {
  const words = text.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return true
  const hay = `${title} ${safeDecode(url)}`.toLowerCase()
  return words.every((w) => hay.includes(w))
}

function safeDecode(s: string): string {
  try {
    return decodeURI(s)
  } catch {
    return s
  }
}

export interface RawPage { url?: string; title?: string; lastVisitTime?: number; visitCount?: number }

/** Chrome's pages as the AI may see them, newest first, at most `max`, with how many the rules left out. */
export function filterPages(pages: readonly RawPage[], teamHosts: readonly string[], max: number): { items: NonNullable<ChromeHistoryResult['items']>; hidden: number } {
  const items: NonNullable<ChromeHistoryResult['items']> = []
  const seen = new Set<string>()
  let hidden = 0
  for (const p of [...pages].sort((a, b) => (b.lastVisitTime ?? 0) - (a.lastVisitTime ?? 0))) {
    const url = p.url ? shownUrl(p.url, teamHosts) : null
    if (!url) { hidden++; continue }
    if (seen.has(url)) continue
    seen.add(url)
    if (items.length >= max) continue
    items.push({ title: shownTitle(p.title), url, lastVisitTime: Math.round(p.lastVisitTime ?? 0), visitCount: Math.max(0, Math.round(p.visitCount ?? 0)) })
  }
  return { items, hidden }
}

/** Closed tabs (chrome.sessions, newest first) in the range and matching the words, as the AI may see them. */
export function filterClosed(sessions: readonly { lastModified: number; tab?: { url?: string; title?: string; incognito?: boolean }; window?: { incognito?: boolean; tabs?: { url?: string; title?: string; incognito?: boolean }[] } }[], text: string, start: number | undefined, end: number | undefined, teamHosts: readonly string[], max: number): { closed: NonNullable<ChromeHistoryResult['closed']>; hidden: number } {
  const closed: NonNullable<ChromeHistoryResult['closed']> = []
  let hidden = 0
  for (const s of sessions) {
    // lastModified is in seconds
    const at = s.lastModified * 1000
    if ((start !== undefined && at < start) || (end !== undefined && at > end)) continue
    // an incognito window's tabs never show (when the extension is allowed there)
    if (s.window?.incognito) continue
    for (const t of s.tab ? [s.tab] : s.window?.tabs ?? []) {
      if (t.incognito) continue
      const url = t.url ? shownUrl(t.url, teamHosts) : null
      if (!url) { hidden++; continue }
      const title = shownTitle(t.title)
      if (!matches(text, title, url)) continue
      if (closed.length < max) closed.push({ title, url, closedAt: at })
    }
  }
  return { closed, hidden }
}

