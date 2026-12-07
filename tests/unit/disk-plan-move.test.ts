// A hosted team that paid on the small server gets its plan file at once and moves to a bigger server a little later
// (server/src/system/disk-plan.ts). While the control plane says the move is waiting or running, the disk being smaller
// than the plan is no warning: a quiet "step still ahead" with a plain line. The warning only when the move failed or is
// well past its time, or when no move is known at all. States: pending (waiting), in progress (moving), done (the disk
// grew), failed; and an older control plane that reports nothing (the grace after plan.json was made).
import { describe, expect, test } from 'bun:test'
import { serverMoveUnderway } from '@mycel/shared/api'
import { NoticesFile } from '@mycel/shared/cloud-protocol'
import { diskPlanCheck, MOVE_GRACE_MS } from '../../server/src/system/disk-plan'
import { ML } from '../../server/src/system/messages-linux'

const GiB = 1024 ** 3
const now = Date.parse('2026-12-07T10:00:00Z')
const at = (minutes: number) => new Date(now + minutes * 60_000).toISOString()
const small = { diskBytes: 5 * GiB, planBytes: 80 * GiB, planUpdatedAt: at(-1), now }

describe('the disk smaller than the plan', () => {
  test('pending (waiting for the move): quiet, with the minutes left', () => {
    expect(diskPlanCheck({ ...small, move: { state: 'waiting', since: at(-2), expectedBy: at(13) } })).toEqual({ kind: 'moving', minutesLeft: 13 })
  })
  test('in progress (moving): quiet; past its expected end but not late: quiet, no minutes', () => {
    expect(diskPlanCheck({ ...small, move: { state: 'moving', since: at(-8), expectedBy: at(7) } })).toEqual({ kind: 'moving', minutesLeft: 7 })
    expect(diskPlanCheck({ ...small, move: { state: 'moving', since: at(-60), expectedBy: at(-30) } })).toEqual({ kind: 'moving', minutesLeft: null })
  })
  test('waiting with no expected end (no room yet, or a move by hand): quiet for a day, then the calm warning', () => {
    expect(diskPlanCheck({ ...small, move: { state: 'waiting', since: at(-60), expectedBy: null } })).toEqual({ kind: 'moving', minutesLeft: null })
    expect(diskPlanCheck({ ...small, move: { state: 'waiting', since: at(-25 * 60), expectedBy: null } })).toEqual({ kind: 'late' })
  })
  test('well past the expected time: the calm warning', () => {
    expect(diskPlanCheck({ ...small, move: { state: 'moving', since: at(-200), expectedBy: at(-130) } })).toEqual({ kind: 'late' })
  })
  test('failed (the automatic move gave up): the calm warning at once', () => {
    expect(diskPlanCheck({ ...small, move: { state: 'failed', since: at(-30), expectedBy: at(-15) } })).toEqual({ kind: 'late' })
  })
  test('done (the disk grew): no row, whatever the notices still say', () => {
    expect(diskPlanCheck({ ...small, diskBytes: 80 * GiB, move: { state: 'moving', since: at(-20), expectedBy: at(-5) } })).toEqual({ kind: 'none' })
    expect(diskPlanCheck({ ...small, diskBytes: 79 * GiB, move: null })).toEqual({ kind: 'none' })
    // a larger disk after a move to a smaller plan is normal
    expect(diskPlanCheck({ ...small, diskBytes: 100 * GiB, move: null })).toEqual({ kind: 'none' })
  })
  test('an older control plane that reports no move: quiet in the grace after plan.json was made, then a mismatch', () => {
    expect(diskPlanCheck({ ...small, move: null, planUpdatedAt: at(-30) })).toEqual({ kind: 'moving', minutesLeft: null })
    expect(diskPlanCheck({ ...small, move: null, planUpdatedAt: new Date(now - MOVE_GRACE_MS - 1).toISOString() })).toEqual({ kind: 'mismatch' })
    expect(diskPlanCheck({ ...small, move: null, planUpdatedAt: null })).toEqual({ kind: 'mismatch' })
  })
  test('the apps use the same rule for "the move is underway"', () => {
    expect(serverMoveUnderway({ state: 'moving', since: at(-5), expectedBy: at(10) }, now)).toBe(true)
    expect(serverMoveUnderway({ state: 'failed', since: at(-5), expectedBy: at(10) }, now)).toBe(false)
    expect(serverMoveUnderway({ state: 'moving', since: at(-300), expectedBy: at(-200) }, now)).toBe(false)
    expect(serverMoveUnderway(null, now)).toBe(false)
  })
})

describe('the words', () => {
  test('the quiet line says payment is done and the server is moving; never "contact support"', () => {
    const eta = ML.storageMoving(80, 13), none = ML.storageMoving(80, null)
    expect(eta.ko).toBe('결제가 끝났어요. 더 큰 서버로 옮기는 중이에요(약 13분 남음). 그동안 계속 쓰셔도 돼요. 옮기고 나면 디스크가 요금제 크기(80 GB)가 돼요.')
    for (const t of [eta, none]) for (const s of Object.values(t)) expect(s).not.toMatch(/지원팀|support|dukungan|サポート|soporte|支持/)
    expect(Object.keys(eta).sort()).toEqual(['en', 'es', 'id', 'ja', 'ko', 'zh'])
  })
  test('late and mismatch: calm (data is safe, keep working) with one next step', () => {
    const late = ML.storageMoveLate(5, 80), mm = ML.storagePlanMismatch(5, 80)
    expect(late.ko).toContain('데이터는 안전하고')
    expect(late.ko).toContain('하루가 지나도 그대로면 호스팅 지원팀에 알려 주세요')
    expect(mm.en).toBe('The disk (5 GB) is smaller than the plan (80 GB). Your data is safe and you can keep working. Contact the hosting support team and they will match the size.')
    for (const t of [late, mm]) expect(Object.keys(t).sort()).toEqual(['en', 'es', 'id', 'ja', 'ko', 'zh'])
  })
})

describe('notices.json', () => {
  test('serverMove is optional: an older file parses, a new one keeps it, a bad state is refused', () => {
    const base = { format: 1, issuedAt: at(0), notices: [] }
    expect(NoticesFile.parse(base).serverMove).toBeUndefined()
    expect(NoticesFile.parse({ ...base, serverMove: null }).serverMove).toBeNull()
    expect(NoticesFile.parse({ ...base, serverMove: { state: 'moving', since: at(-1), expectedBy: null } }).serverMove?.state).toBe('moving')
    expect(NoticesFile.safeParse({ ...base, serverMove: { state: 'done', since: at(-1), expectedBy: null } }).success).toBe(false)
  })
})
