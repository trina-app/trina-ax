// Standalone mode's site settings (docs/decisions/20261201-chrome-standalone-local-mcp.md), kept only in this
// profile's own storage: the sites the person allowed for good, office addresses, this computer's ports, and "Allow all
// sites in this profile". The AI side (the local MCP server, the helper) never sets them: a call that came over the native
// port is checked against these, whatever it carries. Pure: tests/unit/chrome-ext-local-rules.test.ts.
import { isLoopbackName } from '../../desktop/src/common/netaddr'
import { LocalSiteSettings } from '../../shared/src/chrome-local'
import { hostKey, office, sensitive, siteKeyCovers, splitHost, suffixKey, type SiteRules } from './sites'

export interface LocalSettings {
  /** standalone is on in this profile */
  on: boolean
  sites: string[]
  office: string[]
  /** this computer's addresses, name:port */
  loopback: string[]
  allSites: boolean
  /** profiles "Connect all" leaves alone (keys `<browser>/<folder>`) */
  skip: string[]
  /** the person let their AI apps on this computer search this profile's browsing history */
  history?: boolean
  /** standalone turned itself on here (the program was on this computer; docs/decisions/20261204-chrome-profile-auto-on.md):
   * a profile the person skipped in "Connect all" goes off again */
  auto?: boolean
  /** the person's own name for this profile (empty: the browser's) */
  label?: string
  /** "Allow all sites in all my profiles" was turned on here */
  allProfiles?: boolean
  /** the installation of the program these settings were made under (local.ready installId) */
  installId?: string
}

export const LOCAL_SETTINGS_KEY = 'standalone'
export const EMPTY: LocalSettings = { on: false, sites: [], office: [], loopback: [], allSites: false, skip: [] }
const LIST_MAX = 500

const strings = (v: unknown, max = LIST_MAX): string[] => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0 && x.length <= 260).slice(0, max) : [])

export function parseSettings(v: unknown): LocalSettings {
  const o = v && typeof v === 'object' ? (v as Record<string, unknown>) : {}
  const label = typeof o.label === 'string' ? o.label.replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, 60) : ''
  return {
    on: o.on === true, sites: strings(o.sites), office: strings(o.office), loopback: strings(o.loopback, 200), allSites: o.allSites === true, skip: strings(o.skip, 200),
    ...(o.history === true ? { history: true } : {}), ...(o.auto === true ? { auto: true } : {}), ...(label ? { label } : {}), ...(o.allProfiles === true ? { allProfiles: true } : {}), ...(typeof o.installId === 'string' && /^[0-9a-f]{32}$/.test(o.installId) ? { installId: o.installId } : {}),
  }
}

/** What one person allowed for a while (Allow once): per run, ten minutes */
export interface OnceGrants { sites: string[]; office: string[]; loopback: string[] }
export const ONCE_MS = 10 * 60_000

/** The rules a standalone call runs under: this profile's settings and the run's once-answers. Never anything the call
 * itself carried. */
export function rulesFor(s: LocalSettings, once: OnceGrants = { sites: [], office: [], loopback: [] }): SiteRules {
  return {
    sites: [...s.sites, ...once.sites],
    office: [...s.office, ...once.office],
    loopback: [...s.loopback, ...once.loopback],
    ...(s.allSites ? { anySite: true } : {}),
    ownSensitive: true,
  }
}

/** What the ask window offers for a host the call needs: an address of this computer (per port), an office address,
 * a banking/payment/crypto site (never "all sites"), or a plain site */
export type AskKind = 'loopback' | 'office' | 'sensitive' | 'site'
export function askKind(host: string): AskKind {
  const { name } = splitHost(host)
  if (isLoopbackName(name)) return 'loopback'
  if (office(host)) return 'office'
  if (sensitive(host)) return 'sensitive'
  return 'site'
}

export type AskDecision = 'once' | 'always' | 'all' | 'no'
/** "Allow all sites in this profile" is offered only for a plain public site */
export const offersAll = (kind: AskKind) => kind === 'site'

const add = (list: string[], v: string) => (list.includes(v) ? list : [...list, v].slice(-LIST_MAX))

/** The settings after an Always or All answer (once and no change nothing kept) */
export function applyDecision(s: LocalSettings, host: string, d: AskDecision): LocalSettings {
  const kind = askKind(host)
  if (d === 'all' && offersAll(kind)) return { ...s, allSites: true, sites: add(s.sites, host) }
  if (d !== 'always' && d !== 'all') return s
  if (kind === 'loopback') return { ...s, loopback: add(s.loopback, host) }
  if (kind === 'office') return { ...s, office: add(s.office, host) }
  return { ...s, sites: add(s.sites, host) }
}

/** Once-answers of a run, with the new one */
export function addOnce(g: OnceGrants, host: string): OnceGrants {
  const kind = askKind(host)
  if (kind === 'loopback') return { ...g, loopback: add(g.loopback, host) }
  if (kind === 'office') return { ...g, office: add(g.office, host) }
  return { ...g, sites: add(g.sites, host) }
}

/** The popup's × on one allowed site */
export function removeSite(s: LocalSettings, host: string): LocalSettings {
  return { ...s, sites: s.sites.filter((x) => x !== host), office: s.office.filter((x) => x !== host), loopback: s.loopback.filter((x) => x !== host) }
}

/** What another profile's offer may add here: plain public sites and office addresses only. Banking, payment and crypto
 * sites, public suffixes (co.uk, com.au, github.io: a key that would cover every site under it, client review E-1),
 * this computer's addresses and "all sites" are never copied (each is asked in this profile), so one click on an offer
 * (which any program of this user could make appear) never grants more than the list it shows. */
export function offerSites(offer: LocalSiteSettings): string[] {
  const o = LocalSiteSettings.safeParse(offer)
  if (!o.success) return []
  return [...new Set([...o.data.sites, ...o.data.office].filter((h) => {
    const k = askKind(h)
    return k === 'office' || (k === 'site' && !suffixKey(h))
  }))].slice(0, LIST_MAX)
}

/** The settings after this profile's person pressed Copy on an offer: offerSites added, nothing of this profile's removed */
export function mergeOffer(s: LocalSettings, offer: LocalSiteSettings): LocalSettings {
  let out = s
  for (const h of offerSites(offer)) out = askKind(h) === 'office' ? { ...out, office: add(out.office, h) } : { ...out, sites: add(out.sites, h) }
  return out
}

/** What this profile offers to another */
export const offerOf = (s: LocalSettings): LocalSiteSettings => ({ sites: s.sites, office: s.office, loopback: s.loopback, allSites: s.allSites })

/** Is a host covered by these settings for good (the popup's list shows what is) */
export const covered = (s: LocalSettings, host: string) => [...s.sites, ...s.office].some((k) => siteKeyCovers(k, host)) || s.loopback.includes(host)

// ------------------------------------------------------------------ scripts and network bodies

export const SCRIPT_REFUSED = 'Not run: scripts and network responses are never used on banking, payment or crypto sites in this mode. Use read_page, get_page_text, find, computer or form_input there.'

/** A standalone script or network body is refused on this page: a banking, payment or crypto site (even allowed) */
export function scriptRefused(pageUrl: string): boolean {
  try {
    return sensitive(hostKey(new URL(pageUrl)))
  } catch {
    return true
  }
}

const SECRET_KEYS = 'access_token|id_token|refresh_token|auth_token|session_token|sessionid|session_id|sid|csrf_token|xsrf_token|api_key|apikey|client_secret|password|passwd|secret|token'
const KEY_VALUE = new RegExp(`((?:["']?)\\b(?:${SECRET_KEYS})\\b(?:["']?)\\s*[:=]\\s*["']?)([^"'&\\s,;}<]{6,})`, 'gi')
const JWT = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g
const BEARER = /\b(Bearer|Basic)\s+[A-Za-z0-9._~+/=-]{8,}/g

/** A network response body with token-like values hidden (JWTs, access/refresh/id tokens, session ids, Bearer values) */
export function maskTokens(text: string): string {
  return text.replace(JWT, '[hidden token]').replace(BEARER, '$1 [hidden]').replace(KEY_VALUE, '$1[hidden]')
}

/** The person's one Always allow at their team (every site and the history in all their profiles,
 * docs/decisions/20261217-chrome-ext-one-prompt.md): the team says it holds (hello, `consent`), and the AI apps on this
 * computer use it too while this profile is linked. Read live, never copied into this profile's own settings: when the
 * person turns it off at the team, or unlinks, the profile's own choices are what is left. */
export const TEAM_EVERYTHING_KEY = 'teamEverything'
export async function setTeamEverything(on: boolean): Promise<void> {
  if (on) await chrome.storage.local.set({ [TEAM_EVERYTHING_KEY]: true }).catch(() => {})
  else await chrome.storage.local.remove(TEAM_EVERYTHING_KEY).catch(() => {})
}
export async function teamEverything(): Promise<boolean> {
  return (await chrome.storage.local.get(TEAM_EVERYTHING_KEY).catch(() => ({} as Record<string, unknown>)))[TEAM_EVERYTHING_KEY] === true
}
