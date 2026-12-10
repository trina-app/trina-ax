import { fetch } from 'expo/fetch'
import { File, Paths } from 'expo-file-system'
import { parseTeamAddress } from './address'
import type { Slot } from './device'
import { pageLocale, type PageLocale } from './protocol'
import { secureSlot } from './secure'
import { checkTeamWith, type CheckIo, type TeamCheck } from './team-check'
import { readTeam, writeTeam, type TeamRead, type TeamStores } from './team-store'
export { parseTeamAddress, readTeamInput } from './address'
export { sameTeam } from './protocol'
const since = secureSlot('team-ax.since')
/** The team address's second copy (src/team-store.ts): a plain file in the app's documents (iPhone: readable after the
 * first unlock, the default file protection) that holds the address and nothing else. Written to a temporary file and
 * moved over, so a stop in between leaves a whole old or new file (or none: the keychain copy answers). */
const teamFile: Slot = {
  async get() { const f = new File(Paths.document, 'team-ax-team.json'); return f.exists ? await f.text() : null },
  async set(value) {
    const f = new File(Paths.document, 'team-ax-team.json')
    if (value === null) { if (f.exists) f.delete(); return }
    const tmp = new File(Paths.document, 'team-ax-team.json.tmp')
    tmp.create({ overwrite: true })
    await tmp.write(value)
    await tmp.move(f, { overwrite: true })
  },
}
const stores: TeamStores = {
  secure: secureSlot('team-ax.origin'), file: teamFile,
  // as lenient as before this store (any https address reads as its origin): a stricter reader would forget teams
  valid: raw => parseTeamAddress(raw)?.origin ?? null,
}
/** The team this phone is in; 'unreadable' is never "no team" (src/team-store.ts). */
export function savedTeam(): Promise<TeamRead> {
  return readTeam(stores).catch((): TeamRead => ({ kind: 'unreadable' }))
}
/** Teams left on this phone whose sign-out the server has not confirmed yet (src/leave.ts). */
export const leftSessions: Slot = secureSlot('team-ax.left-sessions')
/** When the current team was chosen (ms). A notification older than this may come from the previous team. */
export async function savedTeamSince(): Promise<number> {
  try { const n = Number(await since.get()); return Number.isSafeInteger(n) && n > 0 ? n : 0 } catch { return 0 }
}
/** Saves the team the person chose (null: only a leave the person chose; nothing else ever forgets the team). */
export async function saveTeamUrl(origin: string | null) {
  if (origin === null) { await writeTeam(stores, null); await since.set(null); return }
  const checked = parseTeamAddress(origin)
  if (!checked || checked.entryPath !== '/' || checked.origin !== origin) throw new Error('invalid_team')
  await writeTeam(stores, origin)
  await since.set(String(Date.now()))
}
/** The add-team check (src/team-check.ts): a relay rename is followed once, a sleeping trial team is woken and
 * waited for; `onWaking` is told when it is starting. */
export type { TeamCheck } from './team-check'
export function checkTeam(origin: string, teamDomain: string | null = null, onWaking?: () => void, signal?: AbortSignal): Promise<TeamCheck> {
  return checkTeamWith({ fetch: fetch as unknown as CheckIo['fetch'], onWaking, signal }, origin, teamDomain)
}

// the team whose last page padded itself (src/look.ts padding): its next launch starts edge to edge, with no jump
const pads = secureSlot('team-ax.self-padded')
export async function selfPaddedTeam(): Promise<string | null> {
  try { return await pads.get() } catch { return null }
}
export async function rememberSelfPadded(origin: string, padded: boolean): Promise<void> {
  try {
    if (padded) await pads.set(origin)
    else if ((await pads.get()) === origin) await pads.set(null)
  } catch { /* the app then starts padded and the page confirms */ }
}

// the language the team's page last said (language-v1, src/protocol.ts): the app's own screens use it at the next
// launch too, for that team only (another team's screens follow the phone's language until its page says)
const language = secureSlot('team-ax.page-language')
export async function pageLanguageOf(origin: string): Promise<PageLocale | null> {
  try {
    const saved: unknown = JSON.parse((await language.get()) ?? 'null')
    return saved && typeof saved === 'object' && (saved as { origin?: unknown }).origin === origin && pageLocale((saved as { locale?: unknown }).locale) ? (saved as { locale: PageLocale }).locale : null
  } catch { return null }
}
export async function rememberPageLanguage(origin: string, locale: PageLocale): Promise<void> {
  try { await language.set(JSON.stringify({ origin, locale })) } catch { /* the phone's language at the next launch, until the page says */ }
}
