// How a two-step sign-in recovery code is stored (re-audit 2026-12-03 P3). A recovery code is a second factor of the
// same strength as the authenticator, yet it sits in the database and in every backup, while the authenticator's
// secret is sealed with credentials.key outside them. A code has about 50 bits: as a fast unsalted SHA-256 (the
// first form) a copy of the database could be searched in hours on one GPU. Now each code is kept as scrypt, with its
// salt (one per person's set of codes), of that same SHA-256 ("s1$<salt>$<hash>"), so the codes already stored are converted without the plain
// codes (db-steps.ts mfaRecoveryScrypt), and a guess costs one scrypt.
import crypto from 'node:crypto'
import { hashToken, safeEqual } from './passwords'

const PREFIX = 's1$'
/** N=2^14, r=8: about 16 MiB and some tens of milliseconds a check on a server; ten unused codes at most per person */
const PARAMS = { N: 1 << 14, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

/** what a code is before the slow hash: its normalised form's SHA-256 (the first stored form) */
export const recoveryDigest = (code: string): string => hashToken(normalRecoveryCode(code))
/** the code as typed, with spaces and the dash taken out, lower case */
export const normalRecoveryCode = (code: string): string => code.trim().toLowerCase().replace(/[\s-]/g, '')

const slow = (digest: string, salt: Buffer): string => crypto.scryptSync(digest, salt, 32, PARAMS).toString('base64url')

/** a new salt for one person's set of codes: one scrypt per check compares against all of them */
export const newRecoverySalt = (): Buffer => crypto.randomBytes(16)

/** the stored form of a digest (recoveryDigest) with this salt (one per person's set: newRecoverySalt) */
export function sealDigest(digest: string, salt: Buffer = newRecoverySalt()): string {
  return `${PREFIX}${salt.toString('base64url')}$${slow(digest, salt)}`
}

/** a stored row in the first form (a bare SHA-256): converted at start */
export const isOldRecoveryHash = (stored: string): boolean => !stored.startsWith(PREFIX)

/** The stored code (either form) this digest matches, or null: one scrypt per distinct salt (one per person's set),
 * so a wrong guess costs one slow hash, not one per code. */
export function findRecovery(stored: readonly string[], digest: string): string | null {
  const bySalt = new Map<string, string>()
  let hit: string | null = null
  for (const row of stored) {
    if (isOldRecoveryHash(row)) { if (safeEqual(row, digest)) hit ??= row; continue }
    const [salt, hash] = row.slice(PREFIX.length).split('$')
    if (!salt || !hash) continue
    let mine = bySalt.get(salt)
    if (mine === undefined) { mine = slow(digest, Buffer.from(salt, 'base64url')); bySalt.set(salt, mine) }
    if (safeEqual(mine, hash)) hit ??= row
  }
  return hit
}

// ---------------- the check at sign-in: off the event loop, fairly ----------------
/** recovery-code checks hashing at once; more wait (each is ~16 MiB and tens of ms of scrypt) */
const CHECK_SLOTS = 2
/** waiting checks from unknown addresses past which a new one is refused (429, not counted): only a memory bound */
const CHECK_QUEUE = 512
let checking = 0
/**
 * Waiting checks, served fairly (fifth review of #1040): one person at a time in turn (round-robin), so no account,
 * however many addresses it guesses from, delays another person by more than one check each; and a check from an
 * address where the person passed the code step goes before that person's (and everyone's) checks from elsewhere.
 * auth/mfa.ts admits at most one check per (person, address) and two per person from unknown addresses.
 */
class FairQueue {
  private byUser = new Map<string, (() => void)[]>()
  private order: string[] = []
  size = 0
  push(user: string, run: () => void): void {
    const q = this.byUser.get(user)
    if (q) q.push(run)
    else { this.byUser.set(user, [run]); this.order.push(user) }
    this.size++
  }
  shift(): (() => void) | undefined {
    const user = this.order.shift()
    if (user === undefined) return undefined
    const q = this.byUser.get(user)!
    const run = q.shift()!
    if (q.length) this.order.push(user)
    else this.byUser.delete(user)
    this.size--
    return run
  }
}
const queuedKnown = new FairQueue()
const queuedOther = new FairQueue()
const slowAsync = (digest: string, salt: Buffer): Promise<string> =>
  new Promise((resolve, reject) => crypto.scrypt(digest, salt, 32, PARAMS, (err, key) => (err ? reject(err) : resolve(key.toString('base64url')))))

/** findRecovery for a sign-in (round 2 of the re-audit 2026-12-03): the scrypt runs in the thread pool, never on the
 * event loop, at most CHECK_SLOTS at once; waiting checks are served fairly (FairQueue); `full` past CHECK_QUEUE. */
export async function findRecoveryAsync(stored: readonly string[], digest: string, o: { user: string; known: boolean; full: () => never }): Promise<string | null> {
  if (checking < CHECK_SLOTS) checking++
  else {
    // only checks from unknown addresses are bounded here: known ones are already at most 20 a person (auth/mfa.ts), so
    // many accounts' unknown guesses can never refuse a person's check from their own address
    if (!o.known && queuedOther.size >= CHECK_QUEUE) o.full()
    await new Promise<void>((r) => (o.known ? queuedKnown : queuedOther).push(o.user, r))
  }
  try {
    const bySalt = new Map<string, string>()
    let hit: string | null = null
    for (const row of stored) {
      if (isOldRecoveryHash(row)) { if (safeEqual(row, digest)) hit ??= row; continue }
      const [salt, hash] = row.slice(PREFIX.length).split('$')
      if (!salt || !hash) continue
      let mine = bySalt.get(salt)
      if (mine === undefined) { mine = await slowAsync(digest, Buffer.from(salt, 'base64url')); bySalt.set(salt, mine) }
      if (safeEqual(mine, hash)) hit ??= row
    }
    return hit
  } finally {
    const next = queuedKnown.shift() ?? queuedOther.shift()
    if (next) next()
    else checking--
  }
}

/** Would a check from an unknown address be refused at once because the line is full? (Asked before anything is
 * counted or written: routes/auth.ts.) */
export const recoveryLineFull = (): boolean => checking >= CHECK_SLOTS && queuedOther.size >= CHECK_QUEUE
