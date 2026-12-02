// The team this phone is in, kept in two places so the app never forgets it on a read that failed
// (docs/AGENTS/plan/20261201-1140-mobile-keeps-team.md): the keychain / Keystore item, and a plain file in the app's
// documents that holds the team address and nothing else (no token, no cookie). Pure, no native imports: tests load it.
//
// A read that failed is never "no team": an iPhone started in the background for a silent sync while locked could not
// read the keychain, and the app showed "Join your team" until the person pasted the team again.
import type { Slot } from './device'

/** What the phone has: a team, surely none, or not readable now (read again later; never "no team"). */
export type TeamRead = { kind: 'team'; origin: string } | { kind: 'none' } | { kind: 'unreadable' }

export interface TeamStores {
  /** the keychain / Keystore item: the team address as text */
  secure: Slot
  /** the plain file: JSON {"origin": "<team address>"} */
  file: Slot
  /** the team address in `raw`, or null when it is not one (src/address.ts parseTeamAddress) */
  valid(raw: string): string | null
}

/** The file's whole content: the team address only. */
export function teamFileText(origin: string): string {
  return JSON.stringify({ origin })
}
function fromFile(raw: string | null, valid: TeamStores['valid']): string | null {
  if (!raw) return null
  try {
    const v: unknown = JSON.parse(raw)
    const origin = v && typeof v === 'object' ? (v as { origin?: unknown }).origin : null
    return typeof origin === 'string' ? valid(origin) : null
  } catch { return null } // a half-written file: the keychain copy (written first) answers
}

type Got = { ok: true; value: string | null } | { ok: false }
const got = (slot: Slot): Promise<Got> => slot.get().then(value => ({ ok: true as const, value }), () => ({ ok: false as const }))

/** The keychain copy wins (it is written first); the file answers when the keychain cannot be read or lost its item.
 * A copy found in one place only is written back to the other (best effort). "none" only when both answered and
 * neither holds a team. */
export async function readTeam(s: TeamStores): Promise<TeamRead> {
  const [k, f] = await Promise.all([got(s.secure), got(s.file)])
  const fromKey = k.ok && k.value ? s.valid(k.value) : null
  const fromDisk = f.ok ? fromFile(f.value, s.valid) : null
  if (fromKey) {
    if (f.ok && fromDisk !== fromKey) await s.file.set(teamFileText(fromKey)).catch(() => {})
    return { kind: 'team', origin: fromKey }
  }
  if (fromDisk) {
    if (k.ok) await s.secure.set(fromDisk).catch(() => {})
    return { kind: 'team', origin: fromDisk }
  }
  return k.ok && f.ok ? { kind: 'none' } : { kind: 'unreadable' }
}

/** Saves the team in both places: the keychain first (its failure is the save's failure: the phone stays in the old
 * team), then the file. A file that could not be written is removed, so it never names an older team. `null` (only a
 * leave the person chose) removes both. */
export async function writeTeam(s: Pick<TeamStores, 'secure' | 'file'>, origin: string | null): Promise<void> {
  if (origin === null) {
    await s.secure.set(null)
    await s.file.set(null).catch(() => {})
    return
  }
  await s.secure.set(origin)
  await s.file.set(teamFileText(origin)).catch(() => s.file.set(null).catch(() => {}))
}

/** The one-time move of the keychain items the app reads at launch to "readable after the first unlock". Each item is
 * read and written again in place with the new accessibility (an update of the same item, never a delete and an add),
 * then read back; anything that fails stops the move without the done mark, so it is tried again at the next foreground
 * launch and no value is ever lost. `move(key, value)` writes with the new accessibility. */
export async function moveKeychain(io: { keys: readonly string[]; get(key: string): Promise<string | null>; move(key: string, value: string): Promise<void>; done: Slot }): Promise<boolean> {
  try {
    if ((await io.done.get()) === '1') return true
    for (const key of io.keys) {
      const value = await io.get(key)
      if (value === null) continue
      await io.move(key, value)
      if ((await io.get(key)) !== value) return false
    }
    await io.done.set('1')
    return true
  } catch { return false }
}
