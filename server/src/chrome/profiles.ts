// Which of the person's linked browser profiles a browser call goes to (docs/decisions/20261128-trina-in-chrome.md).
// One rule for the in-app AI (chat/tools.ts) and the person's own MCP apps (connectors/remote-mcp/browser.ts).
import { PRODUCT } from '@mycel/shared'
import type { ChromeNotConnected } from '@mycel/shared/api'
import { urlsOf } from '../realtime/browser-tools'
import { siteCovers } from './store'

/**
 * What the AI tells the person about a profile that is not linked (any more): Disconnect in the extension's popup or in
 * Settings › AI browser removes the link, so opening that browser does not bring it back (QA TC-9606: the AI said "open
 * Chrome and it reconnects automatically"). One sentence for the refusal and the prompt's profile list.
 */
export const NOT_LINKED = `A profile the user names that is not among their linked profiles is not linked: the user disconnected it (in the ${PRODUCT.displayName} extension or Settings › AI browser) or never linked it, and opening its browser does not bring it back. Tell the user to connect it again with the ${PRODUCT.displayName} icon in that browser profile (Connect) or in Settings › AI browser, or ask which linked profile to use.`

/** `app`: the desktop app's own browser next to the chat, one more choice in a desktop-app turn (id APP_PROFILE_ID) */
/** `allSites`: "Allow all sites in this profile" holds (chrome/all-sites.ts linkAllowsAll; the chat's own rule is the
 * caller's) */
/** `here`: the profile is on the computer this message came from (true), on another one (false), or it can't be told
 * (null or absent: treated as here, as before devices were known); `device`: that computer's plain name ("MacBook Pro",
 * "Windows PC"), when known (docs/decisions/20261201-device-facts-phase0.md) */
/** `opens`: closed now, but the desktop app of the computer that holds it is open: a call that needs it opens it there
 * (chrome/computer.ts wake, docs/decisions/20261207-browser-profile-opens-itself.md) */
/** `notConnected`: closed and it cannot open by itself now, and why (chrome/computer.ts reach): the AI tells the person
 * the one thing to do (docs/decisions/20261207-browser-two-states.md) and the server does not try to open it */
export interface ChromeProfile { linkId: string; label: string; email: string | null; online: boolean; sites: string[]; onlyListed: boolean; allSites?: boolean; app?: boolean; here?: boolean | null; device?: string | null; opens?: boolean; notConnected?: ChromeNotConnected }

/** What fixes a profile whose extension does not connect when opened: its link made again in that profile (the pair page
 * renews the same link, its sites and settings kept) */
const connectAgain = () => `if you have connect_browser_profile, call it with this profile to connect it again; else tell the user to click the ${PRODUCT.displayName} icon in that browser profile and choose Connect, or to press Open next to the profile in Settings › AI browser in the ${PRODUCT.displayName} desktop app`

/**
 * A linked profile has two states for the person and the AI (docs/decisions/20261207-browser-two-states.md): connected
 * (online, or closed while its computer's desktop app opens it by itself) or not connected. Whether its window is open is
 * never the person's business. Not connected: the one thing to tell the user, by why (chrome/computer.ts reach).
 */
export function notConnectedFix(why: ChromeNotConnected): string {
  const app = PRODUCT.displayName
  if (why === 'no_app') return `the ${app} desktop app is not open on the computer that has this profile: tell the user to open the ${app} app on that computer (it then opens the profile by itself whenever you need it)`
  if (why === 'old_app') return `the ${app} desktop app on the computer that has this profile is too old to open it by itself: tell the user to update the ${app} app on that computer (quit and open it again to update)`
  // the app opened it and its extension did not connect (docs/decisions/20261224-browser-opened-not-connected.md): opening
  // it again does not help; connecting it again does (the pair page renews this same link)
  if (why === 'no_connect') return `the ${app} desktop app opened this profile's window, but the ${app} extension in it did not connect (it may be signed out of this team, connected to another team, or turned off), so opening it again does not help: ${connectAgain()}`
  return `${app} does not know which computer this profile is on (it was connected from the extension's icon): tell the user to open that browser profile once, or to connect it again from Settings › AI browser in the ${app} desktop app on that computer, so it opens by itself from then on`
}

/** "Work" on another computer as a step and the AI say it: "Work · MacBook Pro"; on this computer (or unknown) the name only */
export const profileWhere = (p: Pick<ChromeProfile, 'label' | 'here' | 'device'>) => (p.here === false && p.device ? `${p.label} · ${p.device}` : p.label)

/** the id the AI names the desktop app's own browser by (`profile: "app"`); never a link id (those are uuids) */
export const APP_PROFILE_ID = 'app'

/** A profile's name as a shared chat shows it (its cards, steps and the AI's list): a name that is an email address (the
 * extension names a profile after its Google account) keeps only its part before the @ ("ann@…"): the person still
 * recognises it, the chat's other members do not get the address (docs/decisions/20261128-chrome-default-browser-name.md). */
export function sharedChatLabel(label: string): string {
  const v = label.trim()
  // "Work (ann@acme.com)" (chromeProfileLabel adds the account in parentheses): "Work (ann@…)"
  const named = /^(.+?) \(([^\s@()]+)@[^\s@()]+\.[^\s@()]+\)( \d+)?$/.exec(v)
  if (named) return `${named[1]} (${named[2]}@…)${named[3] ?? ''}`
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v) ? `${v.slice(0, v.indexOf('@'))}@…` : label
}

/**
 * "Only these sites" (Settings › AI browser): a profile limited to its own list opens nothing else, on every path (an
 * address the person typed, one the AI chose, a page's link, an MCP app), except an office-network address the person
 * allows on the office card. The refusal for the AI when `host` is outside the list, else null. Checked before any card:
 * no card asks for a site the profile would refuse anyway (QA run 2, A-26: a typed address opened, an AI-chosen one
 * got the normal card).
 */
/** What the AI hears when a closed profile was not opened by the desktop app (after the refusal's own words) */
export function wakeNote(outcome: 'no_app' | 'old_app' | 'failed' | 'limited' | 'timeout' | 'short' | 'stopped'): string {
  // the call had no time left to wait for it (nothing is known yet: its state stays Connected)
  if (outcome === 'short') return ` The ${PRODUCT.displayName} desktop app opened it on the user's computer, but this call had no time left to wait for its extension: call again in a moment.`
  if (outcome === 'timeout') return ` The ${PRODUCT.displayName} desktop app opened it on the user's computer, but its extension did not connect, so opening it again does not help: ${connectAgain()}. Do not try that profile again before that.`
  if (outcome === 'limited') return ` It was opened several times in the last minutes and did not connect: ${connectAgain()}.`
  if (outcome === 'old_app') return ` The ${PRODUCT.displayName} desktop app on that computer is too old to open it by itself (it updates itself when restarted).`
  if (outcome === 'failed') return ` The ${PRODUCT.displayName} desktop app could not open it on the user's computer.`
  // its computer's app closed after the list was made
  if (outcome === 'no_app') return ` Why: ${notConnectedFix('no_app')}.`
  return ''
}

export function ownListRefusal(profile: Pick<ChromeProfile, 'label' | 'sites' | 'onlyListed' | 'app'>, host: string, settings = 'Settings › AI browser'): string | null {
  if (!profile.onlyListed || profile.app) return null
  if (siteCovers(profile.sites, host)) return null
  return `Not opened: the user's browser profile "${profile.label}" is limited to its own sites, and ${host.toLowerCase().replace(/^www\./, '')} is not one of them. Do not try it there again; use another profile, or tell the user they can add the site to that profile in ${settings}.`
}

/** Strip `profile` from a call's input (and a batch's actions): what the extension gets has none. */
export function withoutProfile(args: Record<string, unknown>): Record<string, unknown> {
  const { profile: _p, ...rest } = args
  void _p
  if (Array.isArray(rest.actions)) rest.actions = rest.actions.map((a) => a && typeof a === 'object' && (a as { input?: unknown }).input && typeof (a as { input: unknown }).input === 'object' ? { ...(a as object), input: withoutProfile((a as { input: Record<string, unknown> }).input) } : a)
  return rest
}

/**
 * The `profile` a call names (name, account email when only one profile has it, or id; a batch's own or its first
 * action's), else the profile this run used last, else the open profile whose sites hold the call's address (several:
 * the AI asks), else the only linked browser profile open (several: the AI asks), else the desktop app's own browser
 * (in a desktop-app turn, docs/decisions/20261128-browser-profiles-every-turn.md). A named profile that is not open is
 * refused, never swapped for another. A site kept in a profile that is closed does not hold the call back when another
 * linked profile is open (the 2026-11-29 benchmark: an older closed profile's Always kept a task from the open one;
 * docs/decisions/20261129-browser-outline-delta.md); with no linked profile open it is refused, as the app's own
 * browser is not signed in as that profile.
 * `ready`: the profile is connected now. A refusal for a closed profile names it (`wake`): the caller may open it through
 * the person's desktop app (chrome/computer.ts wake) and pick again.
 */
export function pickProfile<P extends ChromeProfile>(ps: readonly P[], current: string | null, ready: (p: P) => boolean, tool: string, raw: Record<string, unknown>, ask = 'ask the user once (ask_user)'): { profile: P; args: Record<string, unknown> } | { refused: string; why: string; wake?: string } {
  const names = ps.map((p) => `"${p.label}"`).join(', ')
  let asked = typeof raw.profile === 'string' ? raw.profile.trim() : ''
  if (!asked && tool === 'browser_batch' && Array.isArray(raw.actions)) {
    for (const a of raw.actions as { input?: { profile?: unknown } }[]) if (typeof a?.input?.profile === 'string') { asked = a.input.profile.trim(); break }
  }
  const args = withoutProfile(raw)
  if (asked) {
    const k = asked.toLowerCase()
    const byName = ps.filter((x) => x.label.toLowerCase() === k)
    // a linked profile the person named "app" next to the app's own browser: which one is meant
    const appToo = ps.some((x) => x.app) && k === APP_PROFILE_ID && byName.some((x) => !x.app)
    if ((!ps.some((x) => x.linkId === asked) || appToo) && byName.length > 1) return { refused: `Several browser profiles are named "${byName[0]!.label}": pass the id of the one you mean (${byName.map((x) => x.linkId).join(', ')}), or ask the user which account to use.`, why: 'same name' }
    const p = ps.find((x) => x.linkId === asked) ?? byName[0] ?? (ps.filter((x) => x.email?.toLowerCase() === k).length === 1 ? ps.find((x) => x.email?.toLowerCase() === k) : undefined)
    if (!p) return { refused: `No browser profile named "${asked.slice(0, 80)}" is linked now. The user's linked profiles: ${names || 'none'}. ${NOT_LINKED}`, why: 'unknown' }
    // not connected, and why: the server opens it by itself when it can (`wake`), else the AI hears what to tell the user
    if (!ready(p)) return { refused: `The browser profile "${p.label}" is not connected now${p.notConnected ? `: ${notConnectedFix(p.notConnected)}` : ''}. Do not use another profile instead; tell the user it is not connected, or ask which profile to use.`, why: 'offline', ...(p.notConnected ? {} : { wake: p.linkId }) }
    return { profile: p, args }
  }
  const last = current ? ps.find((x) => x.linkId === current) : undefined
  if (last && ready(last)) return { profile: last, args }
  const hosts = urlsOf(tool, args).map((u) => { try { return new URL(/^[a-z]+:\/\//i.test(u) ? u : `https://${u}`).hostname } catch { return '' } }).filter(Boolean)
  // a linked browser profile before the app's own browser: the person linked it to be used (the owner's bug: a desktop
  // turn never reached the Chrome that said "online")
  let open = ps.filter((p) => !p.app && ready(p))
  if (hosts.length) {
    // (a profile on another computer never pins it: it is used only when named, below)
    const pinned = ps.filter((p) => !p.app && p.here !== false && siteCovers(p.sites, hosts[0]!))
    const pinnedOpen = pinned.filter((p) => ready(p))
    if (pinnedOpen.length === 1) return { profile: pinnedOpen[0]!, args }
    if (pinnedOpen.length > 1) return { refused: `Several open browser profiles have ${hosts[0]} among their sites (${pinnedOpen.map((p) => `"${p.label}"`).join(', ')}): pass \`profile\` with the one whose account this step needs. If the task does not say which account, ${ask}.`, why: 'which one' }
    // the profiles that kept the site are closed: an open one does the call (below), not one limited to its own sites
    // (it could not open this one); none, the person opens the profile that kept it
    if (pinned.length) open = open.filter((p) => !p.onlyListed)
    if (pinned.length && !open.length) {
      const app = ps.some((p) => p.app && ready(p)) ? ' If the user would rather use the app\'s own browser for it (not signed in there as in their profile), call again with profile "app" once they say so.' : ''
      const p = pinned[0]!
      return { refused: `The address belongs to the browser profile "${p.label}", which is not connected now${p.notConnected ? `: ${notConnectedFix(p.notConnected)}` : ''}. Do not use another profile instead; tell the user it is not connected.${app}`, why: 'pinned offline', ...(p.notConnected ? {} : { wake: p.linkId }) }
    }
  }
  // the computer the person writes on first (docs/decisions/20261201-device-facts-phase0.md): a profile known to be on
  // another computer is never picked by itself (the owner's Windows turn drove the Mac's Chrome without a word)
  const near = open.filter((p) => p.here !== false)
  const away = open.filter((p) => p.here === false)
  if (near.length === 1) return { profile: near[0]!, args }
  if (near.length > 1) return { refused: `Several browser profiles are open (${near.map((p) => `"${p.label}"`).join(', ')}): pass \`profile\` with the one whose account this step needs. If the task does not say which account, ${ask}.`, why: 'which one' }
  const app = ps.find((p) => p.app && ready(p))
  if (app) return { profile: app, args }
  if (away.length) return { refused: `No browser profile is open on the computer the user writes from. ${away.map((p) => `"${p.label}"${p.device ? ` is on ${p.device}` : ''}`).join(', ')}: another computer. Do not use it on your own: ${ask} whether to do it there, naming that computer, and pass \`profile\` once they say yes; or they open a browser profile on this computer.`, why: 'other computer' }
  // the one to open: the profile this run used, else the only one on this computer that opens by itself
  const closed = ps.filter((p) => !p.app && p.here !== false && p.opens && !ready(p))
  const wake = (last && closed.includes(last) ? last : closed.length === 1 ? closed[0] : undefined)?.linkId
  // ones that open by themselves, but not picked alone (several, or on another computer): they are connected, the AI
  // names one (never "none is open")
  const openable = ps.filter((p) => !p.app && p.opens && !ready(p))
  if (!wake && openable.length) return { refused: `The user's connected browser profiles (${openable.map((p) => `"${profileWhere(p)}"`).join(', ')}) are not in use yet: pass \`profile\` with the one whose account this step needs (it opens by itself). If the task does not say which account, or the profile is on another computer, ${ask}.`, why: 'which one' }
  // each one's reason, when known (several: at most three, the AI tells the user the one for the profile they need)
  const why = ps.filter((p) => !p.app && p.notConnected).slice(0, 3).map((p) => ` "${p.label}": ${notConnectedFix(p.notConnected!)}.`).join('')
  return { refused: `None of the user's browser profiles is connected now.${why || ' Tell the user to check Settings › AI browser.'}`, why: 'none open', ...(wake ? { wake } : {}) }
}
