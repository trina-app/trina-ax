// The disk.plan check (system/ops.ts linuxStorage): what a hosted server's disk being smaller than its plan means.
//
// A team that pays while its server is still the small one gets the new plan file at once (members, answers at a time)
// and moves to a bigger server a little later (the control plane's free-upgrade move: a fresh backup, then a restore).
// Until then the disk is smaller than plan.json says on purpose. The control plane says so in notices.json
// (`serverMove`, shared/src/cloud-protocol/files.ts); this module turns that into one of four answers. An older control
// plane says nothing: then a short grace after the plan file was made stands in for it, and after that the disk is a
// plain mismatch (a grow that failed). Never a guess from time alone while the control plane reports a state.
import { serverMoveUnderway, type ServerMoveInfo } from '@mycel/shared/api'

/** a disk this much smaller than the plan counts (rounding, the file system's own share) */
const MISMATCH_SHARE = 0.1
/** no move state from the control plane: this long after plan.json was made, a smaller disk is still taken as a move in
 * progress (the control plane's own "stuck" time for the move job is 3 hours) */
export const MOVE_GRACE_MS = 3 * 3_600_000

export type DiskPlanVerdict =
  /** the disk is the plan's size or larger: no row */
  | { kind: 'none' }
  /** the move is waiting or running and not late: a quiet "step still ahead" row. minutesLeft: until the expected
   * end, null when nobody can say or it is already past */
  | { kind: 'moving'; minutesLeft: number | null }
  /** the move gave up, or it is well past its expected time: a calm warning */
  | { kind: 'late' }
  /** no move is known: the disk did not grow (a calm warning) */
  | { kind: 'mismatch' }

export function diskPlanCheck(o: { diskBytes: number; planBytes: number; move: ServerMoveInfo | null; planUpdatedAt: string | null; now: number }): DiskPlanVerdict {
  if (!(o.planBytes > 0) || (o.planBytes - o.diskBytes) / o.planBytes <= MISMATCH_SHARE) return { kind: 'none' }
  const m = o.move
  if (m) {
    if (!serverMoveUnderway(m, o.now)) return { kind: 'late' }
    const by = m.expectedBy === null ? NaN : Date.parse(m.expectedBy)
    return { kind: 'moving', minutesLeft: Number.isFinite(by) && by > o.now ? Math.max(1, Math.ceil((by - o.now) / 60_000)) : null }
  }
  const made = o.planUpdatedAt === null ? NaN : Date.parse(o.planUpdatedAt)
  if (Number.isFinite(made) && o.now - made < MOVE_GRACE_MS) return { kind: 'moving', minutesLeft: null }
  return { kind: 'mismatch' }
}
