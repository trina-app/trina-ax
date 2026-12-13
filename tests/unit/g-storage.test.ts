// Storage use of the team disk (L17, review UX-14 / BIZ-03): statfs levels (80% notice once per 24 h, 90% / 95% in
// diagnostics), writes refused with 507 storage_full when the free space would drop under max(512 MiB, 2%), the
// breakdown of what uses the space, GET /api/admin/storage. The refusal applies on Linux or with a plan; a Mac keeps
// its own checks. A plan smaller than the disk: the plan's bytes are the capped total, with a 7-day grace period and a
// hard cap of 2x.
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { diskReserve } from '../../server/src/system/disk-stat'
import { TEAM_DATA_KEY, parseTeamDataMark, setTeamDataMark, shownLevel, shownView, teamDataBytesNow, teamUsed } from '../../server/src/system/storage'
import { ALERT_KEY, NOTICE_KEY, assertStorageRoom, assertStorageRoomForAI, cappedSnapshot, simpleFloorBytes, configureStorageGuard, GRACE_KEY, GRACE_MS, GRACE_TOLD_KEY, levelOf, reserveBytes, snapshotOf, storageRoom, storageState, treeBytes, type GuardStore, type StatFs } from '../../server/src/system/storage'
import type { AppConfig } from '../../server/src/app-config'
import { openDb } from '../../server/src/db'
import { silentLogger } from '../../server/src/log'
import { BackupError, BackupManager, SERVER_OWN_SETTINGS } from '../../server/src/system/backup'
import { resolveLayout } from '../../server/src/system/layout'
import { WORK } from '../lib/env'
import { getOps } from '../../server/src/routes/system'
import { HttpError } from '../../server/src/http/errors'
import { ToolError } from '../../server/src/policy/errors'
import { Plan, planDiskBytes, planStorageBytes, setLimitsPlatformForTests, setPlanForTests } from '../../server/src/system/limits'
import { getSetting, setSetting } from '../../server/src/admin/settings'
import { addMember, harness, withOwner, type Client, type Harness } from './a-lib'

const GiB = 1024 ** 3
/** a disk of `total` bytes with `used` used (4 KiB blocks, no root-reserved blocks) */
const disk = (total: number, used: number): StatFs => ({ bsize: 4096, blocks: total / 4096, bfree: (total - used) / 4096, bavail: (total - used) / 4096 })

/** a measurement of the team's data that makes it equal to statfs used (teamBytes + used - diskUsedBytes): the plan's
 * limit applies only after the first measurement (capOf) */
const statfsMark = () => setTeamDataMark({ at: '2026-11-02T00:00:00.000Z', teamBytes: 0, diskUsedBytes: 0 })

describe('levels and room', () => {
  afterEach(() => { configureStorageGuard(null); setLimitsPlatformForTests(null) })
  test('levels at 80 / 90 / 95 %; the reserve is max(512 MiB, 2%)', () => {
    expect([0, 79.9, 80, 89.9, 90, 94.9, 95, 100].map(levelOf)).toEqual(['ok', 'ok', 'warn', 'warn', 'high', 'high', 'full', 'full'])
    expect(reserveBytes(20 * GiB)).toBe(512 * 1024 * 1024)
    expect(reserveBytes(200 * GiB)).toBe(Math.floor(200 * GiB * 0.02))
    expect(snapshotOf(disk(20 * GiB, 5 * GiB))).toEqual({ totalBytes: 20 * GiB, freeBytes: 15 * GiB, usedBytes: 5 * GiB, percent: 25 })
    // root-reserved blocks are not the team's: the percent is of used + available
    expect(snapshotOf({ bsize: 1, blocks: 100, bfree: 10, bavail: 0 }).percent).toBe(100)
  })
  test('writes are refused near full where limits apply (507 for people, a tool error for the AI); not on a Mac without a plan', () => {
    let s = disk(20 * GiB, 19.4 * GiB) // 0.6 GiB free, reserve 0.5 GiB
    configureStorageGuard({ root: '/', statfs: () => s })
    setLimitsPlatformForTests('darwin')
    setPlanForTests(null)
    expect(storageRoom(200 * 1024 * 1024)).toBeNull()
    expect(() => assertStorageRoom(GiB)).not.toThrow()
    setLimitsPlatformForTests('linux')
    expect(storageRoom(50 * 1024 * 1024)!.ok).toBe(true)
    expect(storageRoom(200 * 1024 * 1024)!.ok).toBe(false)
    const e = (() => { try { assertStorageRoom(200 * 1024 * 1024) } catch (x) { return x } })() as HttpError
    expect(e).toBeInstanceOf(HttpError)
    expect(e.status).toBe(507)
    expect(e.code).toBe('storage_full')
    expect(() => assertStorageRoomForAI(200 * 1024 * 1024)).toThrow(ToolError)
    s = disk(20 * GiB, 10 * GiB)
    expect(() => assertStorageRoom(GiB)).not.toThrow()
    setPlanForTests(undefined)
  })
  test('a Mac without a plan: the AI\'s writes still keep max(2 GB, min(5%, 10 GB)) of the disk free (the simple floor); people\'s uploads are not refused by it', () => {
    configureStorageGuard({ root: '/', statfs: () => s })
    setLimitsPlatformForTests('darwin')
    setPlanForTests(null)
    // 100 GiB disk: the floor is 5 GiB; 6 GiB free
    let s = disk(100 * GiB, 94 * GiB)
    expect(simpleFloorBytes(100 * GiB)).toBe(5 * GiB)
    expect(simpleFloorBytes(20 * GiB)).toBe(2 * GiB)
    expect(storageRoom(GiB)).toBeNull()
    expect(() => assertStorageRoomForAI(0.5 * GiB)).not.toThrow()
    expect(() => assertStorageRoomForAI(1.5 * GiB)).toThrow(ToolError)
    expect(() => assertStorageRoom(1.5 * GiB)).not.toThrow()
    // a small disk: 2 GiB at least
    s = disk(20 * GiB, 18.5 * GiB)
    expect(() => assertStorageRoomForAI(1)).toThrow(ToolError)
    s = disk(20 * GiB, 10 * GiB)
    expect(() => assertStorageRoomForAI(GiB)).not.toThrow()
    // no guard (no team disk known): no check
    configureStorageGuard(null)
    expect(() => assertStorageRoomForAI(1000 * GiB)).not.toThrow()
    setPlanForTests(undefined)
  })
  test('the floor is capped at 10 GiB: a 1.8 TB disk with 91 GB free takes the AI\'s writes; a 20 GB disk with 1.5 GB free does not', () => {
    const GB = 1000 ** 3
    let s = disk(1.8e12, 1.8e12 - 91 * GB)
    configureStorageGuard({ root: '/', statfs: () => s })
    setLimitsPlatformForTests('darwin')
    setPlanForTests(null)
    expect(simpleFloorBytes(1.8e12)).toBe(10 * GiB)
    expect(simpleFloorBytes(1.8e12)).toBe(diskReserve(1.8e12))
    expect(() => assertStorageRoomForAI(0)).not.toThrow()
    expect(() => assertStorageRoomForAI(50 * GB)).not.toThrow()
    s = disk(20 * GB, 20 * GB - 1.5 * GB)
    expect(() => assertStorageRoomForAI(0)).toThrow(ToolError)
    expect(() => assertStorageRoomForAI(1)).toThrow(ToolError)
    configureStorageGuard(null)
    setPlanForTests(undefined)
  })
  test('treeBytes counts what is on disk, without following links', async () => {
    const d = fs.mkdtempSync(path.join(fs.realpathSync(require('node:os').tmpdir()), 'mycel-tree-'))
    fs.mkdirSync(path.join(d, 'a', 'b'), { recursive: true })
    fs.writeFileSync(path.join(d, 'a', 'b', 'f'), Buffer.alloc(100_000))
    fs.symlinkSync('/usr', path.join(d, 'link'))
    const n = await treeBytes(d)
    expect(n).toBeGreaterThanOrEqual(100_000)
    expect(n).toBeLessThan(10_000_000)
    fs.rmSync(d, { recursive: true, force: true })
  })
})

describe('a plan smaller than the disk', () => {
  const plan = (diskGiB: number) => Plan.parse({ format: 1, plan: 'small', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB, maxActiveMembers: 3 })
  const DAY = 24 * 3600_000
  const T0 = Date.parse('2026-11-02T00:00:00.000Z')
  let s: StatFs
  let now: number
  let kept: Map<string, string>
  const room = (bytes = 0) => storageRoom(bytes)!
  const since = () => kept.get(GRACE_KEY) ?? null
  beforeAll(() => {
    now = T0
    kept = new Map()
    s = disk(80 * GiB, GiB)
    const store: GuardStore = { get: (k) => kept.get(k) ?? null, set: (k, v) => { if (v === null) kept.delete(k); else kept.set(k, v) } }
    configureStorageGuard({ root: '/', statfs: () => s, store, now: () => now })
    setPlanForTests(plan(5))
    statfsMark()
  })
  afterEach(() => { now = T0; kept.clear(); s = disk(80 * GiB, GiB); setPlanForTests(plan(5)); statfsMark() })
  afterAll(() => { configureStorageGuard(null); setPlanForTests(undefined) })

  test('80 GB disk, 5 GB plan, under the limit: the plan is the total, writes pass, no grace state', () => {
    expect(cappedSnapshot(true)).toEqual({ totalBytes: 5 * GiB, usedBytes: GiB, freeBytes: 4 * GiB, percent: 20 })
    expect(room(GiB)).toEqual({ ok: true, freeBytes: 4 * GiB, reserveBytes: 512 * 1024 * 1024 })
    expect(since()).toBeNull()
    expect(storageState()).toEqual({ writesRefused: false, graceEndsAt: null })
  })
  test('the limit is the plan\'s bytes of team data: no real-disk reserve taken off it (a 2.5 GB plan is not over at 2.0 GB)', () => {
    s = disk(80 * GiB, 5 * GiB - reserveBytes(5 * GiB) + 4096)
    expect(room().ok).toBe(true)
    expect(since()).toBeNull()
    s = disk(80 * GiB, 5 * GiB)
    expect(room().ok).toBe(true)
    expect(since()).toBeNull()
    s = disk(80 * GiB, 5 * GiB + 4096)
    expect(room().ok).toBe(true)
    expect(since()).toBe(new Date(T0).toISOString())
  })
  test('a write that first crosses the limit goes through, and the measured use starts the grace period', () => {
    s = disk(80 * GiB, 4 * GiB)
    expect(room(GiB).ok).toBe(true)
    expect(since()).toBeNull()
    s = disk(80 * GiB, 5.2 * GiB)
    expect(room().ok).toBe(true)
    expect(since()).toBe(new Date(T0).toISOString())
  })
  test('a write that never lands starts no grace period, so the first real crossing gets all 7 days', () => {
    s = disk(80 * GiB, 4.2 * GiB)
    expect(room(GiB).ok).toBe(true)
    expect(since()).toBeNull()
    now = T0 + 30 * 86_400_000
    s = disk(80 * GiB, 5.2 * GiB)
    expect(room(1024 ** 2).ok).toBe(true)
    expect(since()).toBe(new Date(now).toISOString())
  })
  test('a write refused at the hard cap starts no grace period', () => {
    expect(room(10 * GiB).ok).toBe(false)
    expect(since()).toBeNull()
  })
  test('over the limit, in grace: writes pass, the free space is 0, the percent is at most 100', () => {
    s = disk(80 * GiB, 6 * GiB)
    expect(cappedSnapshot(true)).toMatchObject({ totalBytes: 5 * GiB, usedBytes: 6 * GiB, freeBytes: 0, percent: 100 })
    expect(room(GiB).ok).toBe(true)
    now = T0 + GRACE_MS - 1
    expect(room(GiB).ok).toBe(true)
    expect(since()).toBe(new Date(T0).toISOString())
    expect(storageState()).toEqual({ writesRefused: false, graceEndsAt: new Date(T0 + GRACE_MS).toISOString() })
  })
  test('after grace: writes are refused, for people and for the AI, until the use drops', () => {
    s = disk(80 * GiB, 6 * GiB)
    room()
    now = T0 + GRACE_MS
    expect(room().ok).toBe(false)
    expect(storageState().writesRefused).toBe(true)
    const e = (() => { try { assertStorageRoom(1) } catch (x) { return x } })() as HttpError
    expect(e.status).toBe(507)
    expect(e.code).toBe('storage_full')
    expect(() => assertStorageRoomForAI(1)).toThrow(ToolError)
    s = disk(80 * GiB, 2 * GiB)
    expect(room(GiB).ok).toBe(true)
    expect(since()).toBeNull()
  })
  test('a hard cap of 2x applies at once, also in grace', () => {
    s = disk(80 * GiB, 9.5 * GiB)
    expect(room(GiB).ok).toBe(false)
    expect(room(0.5 * GiB).ok).toBe(true)
    s = disk(80 * GiB, 10.5 * GiB)
    expect(room().ok).toBe(false)
    expect(storageState().writesRefused).toBe(true)
  })
  test('a dip under the limit: writes work at once, but the grace period goes on until the use is under 80%', () => {
    s = disk(80 * GiB, 6 * GiB)
    room()
    now = T0 + 6 * DAY
    s = disk(80 * GiB, 4.4 * GiB) // under the limit, above 80%
    expect(room(0.1 * GiB).ok).toBe(true)
    expect(since()).toBe(new Date(T0).toISOString())
    expect(storageState().graceEndsAt).toBeNull()
    s = disk(80 * GiB, 5.1 * GiB)
    now = T0 + GRACE_MS
    expect(room().ok).toBe(false)
    s = disk(80 * GiB, 3.9 * GiB)
    expect(room().ok).toBe(true)
    expect(since()).toBeNull()
  })
  test('a grace state written while the clock was ahead comes back to now', () => {
    kept.set(GRACE_KEY, new Date(T0 + 30 * DAY).toISOString())
    s = disk(80 * GiB, 6 * GiB)
    room()
    expect(since()).toBe(new Date(T0).toISOString())
  })
  test('what is pending counts only at the hard cap, and only where a plan caps the disk', () => {
    s = disk(80 * GiB, 9 * GiB)
    expect(storageRoom(0.5 * GiB, 0.4 * GiB)!.ok).toBe(true)
    expect(storageRoom(0.5 * GiB, 0.6 * GiB)!.ok).toBe(false)
    setPlanForTests(null)
    setLimitsPlatformForTests('linux')
    expect(storageRoom(GiB, 500 * GiB)!.ok).toBe(true)
    setLimitsPlatformForTests(null)
  })
  test('a restore keeps the grace state of the server', () => {
    expect(SERVER_OWN_SETTINGS).toContain(GRACE_KEY)
    expect(SERVER_OWN_SETTINGS).toContain(GRACE_TOLD_KEY)
    // and the last measurement of the team's data: an older copy's would charge the team every disk change since
    expect(SERVER_OWN_SETTINGS).toContain(TEAM_DATA_KEY)
  })
  test('grace cleared after the use drops: going over again gets a new grace period', () => {
    s = disk(80 * GiB, 6 * GiB)
    room()
    now = T0 + 8 * DAY
    s = disk(80 * GiB, 2 * GiB)
    expect(room().ok).toBe(true)
    expect(since()).toBeNull()
    s = disk(80 * GiB, 6 * GiB)
    expect(room().ok).toBe(true)
    expect(since()).toBe(new Date(T0 + 8 * DAY).toISOString())
  })
  test('a look at the state starts nothing and clears nothing', () => {
    s = disk(80 * GiB, 6 * GiB)
    expect(storageState()).toEqual({ writesRefused: false, graceEndsAt: null })
    expect(since()).toBeNull()
  })
  test('an upgrade clears the grace state, because the cap rises', () => {
    s = disk(80 * GiB, 6 * GiB)
    room()
    now = T0 + 8 * DAY
    expect(room().ok).toBe(false)
    setPlanForTests(plan(20))
    expect(room().ok).toBe(true)
    expect(since()).toBeNull()
  })
  test('no plan: no change, and the grace state is not read', () => {
    setPlanForTests(null)
    setLimitsPlatformForTests('linux')
    const old = new Date(T0 - 30 * DAY).toISOString()
    kept.set(GRACE_KEY, old)
    s = disk(80 * GiB, 70 * GiB)
    expect(cappedSnapshot(true)).toMatchObject({ totalBytes: 80 * GiB, freeBytes: 10 * GiB })
    expect(room(GiB)).toEqual({ ok: true, freeBytes: 10 * GiB, reserveBytes: reserveBytes(80 * GiB) })
    expect(storageState()).toEqual({ writesRefused: false, graceEndsAt: null })
    expect(since()).toBe(old) // a bad plan file for a minute does not give a new grace period
    setLimitsPlatformForTests(null)
  })
  test('a plan larger than the disk uses the disk; an old grace state is ignored', () => {
    setPlanForTests(plan(100))
    kept.set(GRACE_KEY, new Date(T0 - 30 * DAY).toISOString())
    s = disk(80 * GiB, 70 * GiB)
    expect(cappedSnapshot(true)).toMatchObject({ totalBytes: 80 * GiB, freeBytes: 10 * GiB, percent: 87.5 })
    expect(room(GiB).ok).toBe(true)
    s = disk(80 * GiB, 79 * GiB)
    expect(room(GiB).ok).toBe(false)
  })
  test('the real-disk check still applies when the plan is nearly the disk', () => {
    setPlanForTests(plan(79))
    s = disk(80 * GiB, 78.5 * GiB)
    expect(room(0).ok).toBe(false) // in grace for the plan, but the real disk is near full
    expect(storageState().writesRefused).toBe(true)
  })
})

// A plan counts the team's data, not the software we install (docs/decisions/20261207-storage-counts-team-data.md):
// a new hosted Free team showed 1.9 of 5 GB with no files (an app version, the engines and root binaries on its disk)
describe('a plan counts the team\'s data', () => {
  const plan = (diskGiB: number) => Plan.parse({ format: 1, plan: 'free', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB, maxActiveMembers: 3 })
  const MiB = 1024 * 1024
  let s: StatFs
  let kept: Map<string, string>
  const real = () => snapshotOf(s)
  beforeAll(() => {
    kept = new Map()
    const store: GuardStore = { get: (k) => kept.get(k) ?? null, set: (k, v) => { if (v === null) kept.delete(k); else kept.set(k, v) } }
    configureStorageGuard({ root: '/', statfs: () => s, store })
  })
  afterEach(() => { kept.clear(); configureStorageGuard({ root: '/', statfs: () => s, store: { get: (k) => kept.get(k) ?? null, set: (k, v) => { if (v === null) kept.delete(k); else kept.set(k, v) } } }); setPlanForTests(undefined); setLimitsPlatformForTests(null) })
  afterAll(() => { configureStorageGuard(null); setPlanForTests(undefined) })

  test('a new Free team: 1.9 GB of software on a 5 GB disk, 10 MB of team data: the plan shows 10 MB of 5 GB', () => {
    setPlanForTests(plan(5))
    s = disk(4.84 * GiB - (4.84 * GiB) % 4096, 1.9 * GiB - (1.9 * GiB) % 4096)
    // before the first measurement: statfs, as before
    expect(teamUsed(real())).toBe(real().usedBytes)
    setTeamDataMark({ at: '2026-12-07T10:00:00.000Z', teamBytes: 10 * MiB, diskUsedBytes: real().usedBytes })
    expect(JSON.parse(kept.get(TEAM_DATA_KEY)!)).toMatchObject({ teamBytes: 10 * MiB })
    const v = shownView(real())
    expect(v.usedBytes).toBe(10 * MiB)
    expect(v.totalBytes).toBe(5 * GiB)
    expect(v.percent).toBe(0.2)
    // free is what the real disk has (it is smaller than the plan here)
    expect(v.freeBytes).toBe(real().freeBytes)
    expect(shownLevel(real())).toBe('ok')
  })
  test('between measurements an upload counts at once (the disk\'s change since), never below 0', () => {
    setPlanForTests(plan(5))
    s = disk(20 * GiB, 2 * GiB)
    setTeamDataMark({ at: '2026-12-07T10:00:00.000Z', teamBytes: 100 * MiB, diskUsedBytes: 2 * GiB })
    s = disk(20 * GiB, 2 * GiB + 300 * MiB)
    expect(teamUsed(real())).toBe(400 * MiB)
    // the prune removed a version: the figure never goes negative, and the next measurement sets it right
    s = disk(20 * GiB, GiB)
    expect(teamUsed(real())).toBe(0)
  })
  test('a restart reads the last measurement from the settings', () => {
    setPlanForTests(plan(5))
    s = disk(20 * GiB, 3 * GiB)
    kept.set(TEAM_DATA_KEY, JSON.stringify({ at: '2026-12-07T10:00:00.000Z', teamBytes: 50 * MiB, diskUsedBytes: 3 * GiB }))
    configureStorageGuard({ root: '/', statfs: () => s, store: { get: (k) => kept.get(k) ?? null, set: (k, v) => { if (v === null) kept.delete(k); else kept.set(k, v) } } })
    expect(teamUsed(real())).toBe(50 * MiB)
    // a broken value is ignored: statfs
    expect(parseTeamDataMark('{"teamBytes":-1,"diskUsedBytes":2,"at":"x"}')).toBeNull()
    expect(parseTeamDataMark('nope')).toBeNull()
  })
  test('no plan (a Mac, self-hosted): the real disk, as before', () => {
    setPlanForTests(null)
    s = disk(20 * GiB, 8 * GiB)
    setTeamDataMark({ at: '2026-12-07T10:00:00.000Z', teamBytes: 10 * MiB, diskUsedBytes: 8 * GiB })
    expect(shownView(real())).toEqual(real())
    expect(teamUsed(real())).toBe(8 * GiB)
    expect(teamDataBytesNow({ get: (k) => kept.get(k) ?? null, teamRoot: '/', statfs: () => s })).toBeNull()
  })
  test('a real disk filled by software still warns: the level is the worse of the plan and the disk', () => {
    setPlanForTests(plan(5))
    s = disk(5 * GiB, 4.5 * GiB)
    setTeamDataMark({ at: '2026-12-07T10:00:00.000Z', teamBytes: 100 * MiB, diskUsedBytes: 4.5 * GiB })
    expect(shownView(real()).percent).toBe(2)
    expect(shownLevel(real())).toBe('high')
    // and the plan's side when it is the worse one
    s = disk(80 * GiB, 10 * GiB)
    setTeamDataMark({ at: '2026-12-07T10:00:00.000Z', teamBytes: 4.9 * GiB, diskUsedBytes: 10 * GiB })
    expect(shownLevel(real())).toBe('full')
  })
  test('the plan\'s limit on a larger disk counts the team\'s data: 10 GB of software is not over a 5 GB plan', () => {
    setPlanForTests(plan(5))
    setLimitsPlatformForTests('linux')
    s = disk(80 * GiB, 10 * GiB)
    setTeamDataMark({ at: '2026-12-07T10:00:00.000Z', teamBytes: GiB, diskUsedBytes: 10 * GiB })
    expect(storageRoom(GiB)!.ok).toBe(true)
    expect(storageRoom(0)!.freeBytes).toBe(4 * GiB)
    expect(kept.get(GRACE_KEY) ?? null).toBeNull()
    // the team's data goes over: the grace period starts
    s = disk(80 * GiB, 14.8 * GiB)
    expect(storageRoom(0)!.ok).toBe(true)
    expect(kept.get(GRACE_KEY)).toBeString()
    // the hard cap is 2x the plan of team data, not of the disk
    expect(storageRoom(5.5 * GiB)!.ok).toBe(false)
  })
  test('the control plane\'s figure (admin.js cloud-status): the team\'s data with a plan and a measurement, else null', () => {
    setPlanForTests(plan(5))
    s = disk(20 * GiB, 2 * GiB)
    const get = (k: string) => kept.get(k) ?? null
    expect(teamDataBytesNow({ get, teamRoot: '/', statfs: () => s })).toBeNull()
    setTeamDataMark({ at: '2026-12-07T10:00:00.000Z', teamBytes: 7 * MiB, diskUsedBytes: 2 * GiB })
    expect(teamDataBytesNow({ get, teamRoot: '/', statfs: () => s })).toBe(7 * MiB)
    expect(teamDataBytesNow({ get, teamRoot: '/', statfs: () => { throw new Error('EIO') } })).toBeNull()
  })
})

// The hosted Free plan states 2.5 GB on its 5 GB disk (owner 2026-12-13, docs/decisions/20261213-free-storage-2-5gb.md):
// plan.json storageMiB 2560 with diskGiB 5. The card, the plan card and the limit use 2.5 GB; the disk check keeps 5.
describe('a plan that allows less than its disk (storageMiB)', () => {
  const MiB = 1024 * 1024
  const free = (storageMiB?: number) => Plan.parse({ format: 1, plan: 'free', maxConcurrency: 10, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3, ...(storageMiB ? { storageMiB } : {}) })
  const T0 = Date.parse('2026-12-13T00:00:00.000Z')
  let s: StatFs
  let now: number
  let kept: Map<string, string>
  const since = () => kept.get(GRACE_KEY) ?? null
  // the Free VM's disk: 4.84 GiB, 1.4 GiB of it software (1.4 to 2.4 GB, #1231; with more, the real disk's own reserve
  // refuses first, refusedBy)
  const SOFTWARE = 1.4 * GiB - (1.4 * GiB) % 4096
  const TOTAL = 4.84 * GiB - (4.84 * GiB) % 4096
  const withTeamData = (bytes: number) => { s = disk(TOTAL, SOFTWARE + bytes - (bytes % 4096)) }
  beforeAll(() => {
    now = T0
    kept = new Map()
    configureStorageGuard({ root: '/', statfs: () => s, store: { get: (k) => kept.get(k) ?? null, set: (k, v) => { if (v === null) kept.delete(k); else kept.set(k, v) } }, now: () => now })
  })
  afterEach(() => { now = T0; kept.clear(); configureStorageGuard({ root: '/', statfs: () => s, store: { get: (k) => kept.get(k) ?? null, set: (k, v) => { if (v === null) kept.delete(k); else kept.set(k, v) } }, now: () => now }); setPlanForTests(undefined); setLimitsPlatformForTests(null) })
  afterAll(() => { configureStorageGuard(null); setPlanForTests(undefined) })

  test('the plan states 2.5 GB: the storage figure is the team\'s data of 2.5 GB, the disk stays 5', () => {
    setPlanForTests(free(2560))
    expect(planStorageBytes()).toBe(2.5 * GiB)
    expect(planDiskBytes()).toBe(5 * GiB)
    withTeamData(0)
    setTeamDataMark({ at: '2026-12-13T00:00:00.000Z', teamBytes: 4 * MiB, diskUsedBytes: snapshotOf(s).usedBytes })
    const v = shownView(snapshotOf(s))
    expect(v.totalBytes).toBe(2.5 * GiB)
    expect(v.usedBytes).toBe(4 * MiB)
    expect(cappedSnapshot(true)!.totalBytes).toBe(2.5 * GiB)
    // no storageMiB, or one not under the disk: the disk, as before
    setPlanForTests(free())
    expect(planStorageBytes()).toBe(5 * GiB)
    setPlanForTests(free(8192))
    expect(planStorageBytes()).toBe(5 * GiB)
  })
  test('before the first measurement the plan starts no grace period: statfs counts the software too', () => {
    setPlanForTests(free(2560))
    s = disk(TOTAL, 2.6 * GiB - (2.6 * GiB) % 4096) // software alone over 2.5 GB
    expect(storageRoom(0)!.ok).toBe(true)
    expect(since()).toBeNull()
    expect(storageState()).toEqual({ writesRefused: false, graceEndsAt: null })
    // what people see is the real disk then, not the software over 2.5 GB ("almost full" on a new team)
    expect(shownView(snapshotOf(s)).totalBytes).toBe(TOTAL)
    expect(shownLevel(snapshotOf(s))).toBe('ok')
  })
  test('over at the plan\'s 2.5 GB of team data, not at 2.0 GB (no real-disk reserve off the plan); 7 days of grace', () => {
    setPlanForTests(free(2560))
    withTeamData(0)
    setTeamDataMark({ at: '2026-12-13T00:00:00.000Z', teamBytes: 0, diskUsedBytes: snapshotOf(s).usedBytes })
    withTeamData(2.1 * GiB)
    expect(storageRoom(0)!.ok).toBe(true)
    expect(since()).toBeNull()
    withTeamData(2.5 * GiB + 64 * MiB)
    expect(storageRoom(0)!.ok).toBe(true)
    expect(since()).toBe(new Date(T0).toISOString())
    now = T0 + GRACE_MS
    expect(storageRoom(0)!.ok).toBe(false)
  })
})

describe('the monitor and the API', () => {
  let h: Harness
  let owner: Client
  let member: Client
  let s: StatFs
  beforeAll(async () => {
    h = await harness('g-storage')
    owner = await withOwner(h)
    member = (await addMember(h, owner, { username: 'mina' })).client
    s = disk(50 * GiB, 10 * GiB)
    configureStorageGuard({ root: h.ctx.config.teamRoot, statfs: () => s })
    fs.mkdirSync(path.join(h.ctx.config.teamRoot, 'shared'), { recursive: true })
    fs.writeFileSync(path.join(h.ctx.config.teamRoot, 'shared', 'big.bin'), Buffer.alloc(300_000))
    fs.mkdirSync(path.join(h.ctx.config.teamRoot, '.system', 'trash'), { recursive: true })
    fs.writeFileSync(path.join(h.ctx.config.teamRoot, '.system', 'trash', 'old.bin'), Buffer.alloc(200_000))
  })
  afterAll(() => { configureStorageGuard(null); setLimitsPlatformForTests(null); setPlanForTests(undefined); h.close() })

  test('GET /api/admin/storage: admins and the owner; members are refused', async () => {
    const r = await owner.call('GET', '/api/admin/storage')
    expect(r).toMatchObject({ totalBytes: 50 * GiB, usedBytes: 10 * GiB, percent: 20, level: 'ok', writesRefused: false, breakdown: null, planDiskGiB: null })
    expect((await member.try('GET', '/api/admin/storage')).status).toBe(403)
  })
  test('the breakdown after a measurement; the plan\'s disk when there is one (the rest of the plan: GET /api/admin/plan)', async () => {
    await getOps(h.ctx)!.storage.measure()
    setPlanForTests(Plan.parse({ format: 1, plan: 'team', maxConcurrency: 3, memoryMiB: 4096, cpuCores: 2, diskGiB: 50, maxActiveMembers: 12 }))
    const r = await owner.call('GET', '/api/admin/storage')
    expect(r.breakdown.team).toBeGreaterThanOrEqual(300_000)
    expect(r.breakdown.trash).toBeGreaterThanOrEqual(200_000)
    expect(r.breakdown.team).toBeLessThan(r.breakdown.team + r.breakdown.trash)
    expect(typeof r.measuredAt).toBe('string')
    expect(r.planDiskGiB).toBe(50)
    expect(r.plan).toBeUndefined()
    setPlanForTests(undefined)
  })
  test('a measurement keeps the team\'s data: team files, trash and the database, not the rest of the disk', async () => {
    await getOps(h.ctx)!.storage.measure()
    // no plan: the card is the real disk, as before
    expect((await owner.call('GET', '/api/admin/storage')).usedBytes).toBe(10 * GiB)
    // with a plan the card shows the team's data of the plan (the disk here says 10 GB used)
    setPlanForTests(Plan.parse({ format: 1, plan: 'free', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3 }))
    try {
      const r = await owner.call('GET', '/api/admin/storage')
      expect(r.totalBytes).toBe(5 * GiB)
      expect(r.usedBytes).toBeGreaterThanOrEqual(500_000 + fs.statSync(path.join(h.ctx.config.dataDir, 'app.db')).size - 4096)
      expect(r.usedBytes).toBeLessThan(10 * 1024 * 1024)
    } finally { setPlanForTests(undefined) }
  })
  test('files of deleted chats and rooms (kept 30 days) are counted in the team files and shown as kept', async () => {
    const sys = path.join(h.ctx.config.teamRoot, '.system')
    await getOps(h.ctx)!.storage.measure()
    const before = (await owner.call('GET', '/api/admin/storage')).breakdown
    for (const d of ['chat-files-orphans/b1/c1', 'rooms-orphans/b2/r1']) {
      fs.mkdirSync(path.join(sys, d), { recursive: true })
      fs.writeFileSync(path.join(sys, d, 'f.bin'), Buffer.alloc(400_000))
    }
    await getOps(h.ctx)!.storage.measure()
    const after = (await owner.call('GET', '/api/admin/storage')).breakdown
    expect(after.kept - (before.kept ?? 0)).toBeGreaterThanOrEqual(800_000)
    expect(after.team - before.team).toBeGreaterThanOrEqual(800_000)
    expect(after.other).toBeLessThanOrEqual(before.other)
    fs.rmSync(path.join(sys, 'chat-files-orphans'), { recursive: true, force: true })
    fs.rmSync(path.join(sys, 'rooms-orphans'), { recursive: true, force: true })
  })
  test('files sent in conversations are a line of their own, not in the team files; Other does not grow', async () => {
    const sys = path.join(h.ctx.config.teamRoot, '.system')
    await getOps(h.ctx)!.storage.measure()
    const before = (await owner.call('GET', '/api/admin/storage')).breakdown
    expect(typeof before.rooms).toBe('number')
    fs.mkdirSync(path.join(sys, 'rooms', 'room-secret-xyz'), { recursive: true })
    fs.writeFileSync(path.join(sys, 'rooms', 'room-secret-xyz', 'resignation letter.pdf'), Buffer.alloc(600_000))
    await getOps(h.ctx)!.storage.measure()
    const after = (await owner.call('GET', '/api/admin/storage')).breakdown
    expect(after.rooms - before.rooms).toBeGreaterThanOrEqual(600_000)
    expect(after.team - before.team).toBeLessThan(600_000)
    expect(after.other).toBeLessThanOrEqual(before.other)
    // one number: no names, conversations or people in the answer
    const answer = JSON.stringify(await owner.call('GET', '/api/admin/storage'))
    expect(answer).not.toContain('room-secret-xyz')
    expect(answer).not.toContain('resignation')
    fs.rmSync(path.join(sys, 'rooms', 'room-secret-xyz'), { recursive: true, force: true })
  })
  test('from 80%: the owner and admins are told once per 24 h (audited)', () => {
    const ops = getOps(h.ctx)!
    expect(ops.storage.checkAlert()).toBe(false)
    s = disk(50 * GiB, 41 * GiB)
    const before = h.hub.events.length
    expect(ops.storage.checkAlert()).toBe(true)
    const told = h.hub.events.slice(before).filter((e) => (e.data as { data?: { code?: string } }).data?.code === 'storage_warn')
    expect(told.map((e) => e.target)).toEqual(['olga'])
    expect((told[0]!.data as { data: { message: string } }).data.message).toContain('82%')
    expect(ops.storage.checkAlert()).toBe(false)
    expect(getSetting<string>(h.ctx.db, ALERT_KEY)).toBeTruthy()
    expect(h.ctx.db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'storage.warn'").get()).toEqual({ n: 1 })
  })
  test('a notice kept in the Inbox: owner and admins only, at 80% and again at 95%, at most once a day each; it opens the storage card', async () => {
    const ops = getOps(h.ctx)!
    const db = h.ctx.db
    const admin = (await addMember(h, owner, { username: 'ada', role: 'admin' })).client
    const T0 = Date.parse('2026-12-20T00:00:00.000Z')
    let now = T0
    configureStorageGuard({ root: h.ctx.config.teamRoot, statfs: () => s, now: () => now })
    for (const k of Object.values(NOTICE_KEY)) db.query('DELETE FROM settings WHERE key = ?').run(k)
    db.query('DELETE FROM storage_notices').run() // the 80% test above kept one for the owner
    const rows = () => db.query("SELECT u.username AS who, n.percent, n.rooms_bytes FROM storage_notices n JOIN users u ON u.id = n.user_id WHERE n.event_type = 'storage.filling' ORDER BY n.created_at, u.username").all() as { who: string; percent: number; rooms_bytes: number | null }[]
    await ops.storage.measure()
    const rooms = ops.storage.status().breakdown!.rooms!

    s = disk(50 * GiB, 10 * GiB)
    ops.storage.checkAlert()
    expect(rows()).toEqual([]) // under 80%: nothing
    s = disk(50 * GiB, 41 * GiB)
    ops.storage.checkAlert()
    expect(rows()).toEqual([{ who: 'ada', percent: 82, rooms_bytes: rooms }, { who: 'olga', percent: 82, rooms_bytes: rooms }])
    now = T0 + 3600_000
    ops.storage.checkAlert()
    expect(rows()).toHaveLength(2) // not again within a day
    s = disk(50 * GiB, 48 * GiB)
    ops.storage.checkAlert()
    expect(rows().slice(2).map((r) => [r.who, r.percent])).toEqual([['ada', 96], ['olga', 96]]) // 95% is told the same day
    now = T0 + 2 * 3600_000
    ops.storage.checkAlert()
    expect(rows()).toHaveLength(4)
    s = disk(50 * GiB, 45 * GiB) // a dip to 90% the same day: the 95% notice counted for 80% too
    now = T0 + 3 * 3600_000
    ops.storage.checkAlert()
    expect(rows()).toHaveLength(4)
    s = disk(50 * GiB, 48 * GiB)
    now = T0 + 25 * 3600_000
    ops.storage.checkAlert()
    expect(rows()).toHaveLength(6) // a day later, still full: told again
    // one current fact: the older ones count as read, so a full disk for days is one unread row
    expect(db.query("SELECT COUNT(*) AS n FROM storage_notices n JOIN users u ON u.id = n.user_id WHERE u.username = 'ada' AND n.read_at IS NULL").get()).toEqual({ n: 1 })

    // in the Inbox: the words' numbers and the storage card; never for a member
    const item = (await admin.call('GET', '/api/notifications')).items.find((i: { code: string }) => i.code === 'storage.filling')
    expect(item).toMatchObject({ link: 'admin_storage', storage: { percent: 96, roomsBytes: rooms } })
    expect((await member.call('GET', '/api/notifications')).items.some((i: { code: string }) => i.code === 'storage.filling')).toBe(false)
    expect(JSON.stringify(item)).not.toMatch(/room-secret|resignation/)
    // demoted: the words stay, the link goes (the storage card is not theirs now); the later tests count one admin
    db.query("UPDATE users SET role = 'member' WHERE username = 'ada'").run()
    const after = (await admin.call('GET', '/api/notifications')).items.find((i: { code: string }) => i.code === 'storage.filling')
    expect(after).toMatchObject({ link: null })
    expect(after.storage).toBeUndefined() // no number of the team's files for someone no longer an admin
    configureStorageGuard({ root: h.ctx.config.teamRoot, statfs: () => s })
    s = disk(50 * GiB, 10 * GiB)
  })
  test('over the plan on a larger disk: the regular check starts the grace period with no write, tells once, the API shows the capped view', async () => {
    const ops = getOps(h.ctx)!
    const db = h.ctx.db
    const T0 = Date.parse('2026-12-01T00:00:00.000Z')
    let now = T0
    const told = () => h.hub.events.filter((e) => (e.data as { data?: { message?: string } }).data?.message?.match(/2026-12-(0[78]|1[45])/))
    db.query("DELETE FROM settings WHERE key = ?").run(ALERT_KEY)
    configureStorageGuard({ root: h.ctx.config.teamRoot, statfs: () => s, now: () => now, store: { get: (k) => getSetting<string | null>(db, k) ?? null, set: (k, v) => setSetting(db, k, v) } })
    setPlanForTests(Plan.parse({ format: 1, plan: 'small', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3 }))
    statfsMark()
    s = disk(80 * GiB, 6 * GiB)

    expect(ops.storage.checkAlert()).toBe(true)
    expect(getSetting<string>(db, GRACE_KEY)).toBe(new Date(T0).toISOString())
    expect(told().length).toBe(1)
    expect(db.query("SELECT COUNT(*) AS n FROM audit_log WHERE action = 'storage.grace'").get()).toEqual({ n: 1 })
    expect(ops.storage.checkAlert()).toBe(false) // told once; the 80% notice waits 24 h
    now = T0 + 25 * 3600_000
    expect(ops.storage.checkAlert()).toBe(true) // the 80% notice, on the capped view
    expect(told().length).toBe(1)
    expect(h.hub.events.at(-1)!.data).toMatchObject({ data: { code: 'storage_warn' } })

    expect(await owner.call('GET', '/api/admin/storage')).toMatchObject({ totalBytes: 5 * GiB, usedBytes: 6 * GiB, freeBytes: 0, percent: 100, level: 'full', writesRefused: false, graceEndsAt: new Date(T0 + GRACE_MS).toISOString(), planDiskGiB: 5 })
    now = T0 + GRACE_MS
    expect(await owner.call('GET', '/api/admin/storage')).toMatchObject({ writesRefused: true })
    const save = await owner.try('PUT', '/api/files/content', { path: 'shared/over.md', content: 'x', baseSha256: null })
    expect(save.status).toBe(507)
    // read and delete keep working, and "other" stays the real used value
    expect((await owner.try('GET', '/api/files/tree?path=shared')).status).toBe(200)
    expect((await owner.try('DELETE', '/api/files?path=' + encodeURIComponent('shared/big.bin'))).status).toBe(200)
    await ops.storage.measure()
    expect(ops.storage.status().breakdown!.other).toBeGreaterThan(5 * GiB)
    // the rest of this test drives the use by statfs alone: a measurement that makes the team's data statfs used
    configureStorageGuard({ root: h.ctx.config.teamRoot, statfs: () => s, now: () => now, store: { get: (k) => getSetting<string | null>(db, k) ?? null, set: (k, v) => setSetting(db, k, v) } })
    statfsMark()

    // the use drops: the regular check clears the state with no write; a new grace period tells again, after 24 h only
    s = disk(80 * GiB, 2 * GiB)
    ops.storage.checkAlert()
    expect(getSetting<string | null>(db, GRACE_KEY) ?? null).toBeNull()
    expect((await owner.call('GET', '/api/admin/storage')).graceEndsAt).toBeNull()
    expect(getSetting<string>(db, GRACE_TOLD_KEY)).toBeTruthy()
    s = disk(80 * GiB, 6 * GiB)
    ops.storage.checkAlert()
    expect(told().length).toBe(2)

    // the regular check with no plan known (a bad plan file) keeps the state; a plan that the disk does not exceed clears it
    const since = getSetting<string>(db, GRACE_KEY)
    expect(since).toBeTruthy()
    setPlanForTests(null)
    ops.storage.checkAlert()
    expect(getSetting<string>(db, GRACE_KEY)).toBe(since)
    setPlanForTests(Plan.parse({ format: 1, plan: 'pro', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 100, maxActiveMembers: 3 }))
    ops.storage.checkAlert()
    expect(getSetting<string | null>(db, GRACE_KEY) ?? null).toBeNull()

    // writes are refused already at the start: the notice says so, with no date
    setPlanForTests(Plan.parse({ format: 1, plan: 'small', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3 }))
    db.query('DELETE FROM settings WHERE key = ?').run(GRACE_TOLD_KEY)
    s = disk(80 * GiB, 12 * GiB)
    expect(ops.storage.checkAlert()).toBe(true)
    expect((h.hub.events.at(-1)!.data as { data: { message: string } }).data.message).not.toMatch(/\d{4}-\d{2}-\d{2}/)

    setPlanForTests(undefined)
    s = disk(50 * GiB, 10 * GiB)
    db.query('DELETE FROM settings WHERE key = ?').run(GRACE_KEY)
    db.query('DELETE FROM settings WHERE key = ?').run(TEAM_DATA_KEY)
    configureStorageGuard({ root: h.ctx.config.teamRoot, statfs: () => s })
  })
  test('a plan with storageMiB: the plan card and the storage card say 2.5 GB, not the 5 GB disk', async () => {
    setPlanForTests(Plan.parse({ format: 1, plan: 'free', maxConcurrency: 10, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3, storageMiB: 2560 }))
    try {
      expect((await owner.call('GET', '/api/admin/plan')).plan).toMatchObject({ id: 'free', diskGiB: 2.5 })
      expect(await owner.call('GET', '/api/admin/storage')).toMatchObject({ planDiskGiB: 2.5 })
    } finally { setPlanForTests(undefined) }
  })
  test('open upload sessions count toward the hard cap: several at once cannot pass it', async () => {
    const MiB = 1024 ** 2
    setPlanForTests(Plan.parse({ format: 1, plan: 'small', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3 }))
    statfsMark()
    s = disk(80 * GiB, 10 * GiB - 300 * MiB)
    const open = (name: string) => owner.try('POST', '/api/upload-sessions', { target: { kind: 'path', path: `shared/${name}` }, size: 200 * MiB, sha256: 'a'.repeat(64) })
    expect((await open('one.bin')).status).toBe(201)
    expect((await open('two.bin')).status).toBe(507)
    setPlanForTests(undefined)
    s = disk(50 * GiB, 10 * GiB)
  })
  test('uploads, saves and attachments get 507 near full (Linux)', async () => {
    setLimitsPlatformForTests('linux')
    s = disk(20 * GiB, 19.6 * GiB)
    const save = await owner.try('PUT', '/api/files/content', { path: 'shared/a.md', content: 'x'.repeat(100), baseSha256: null })
    expect(save.status).toBe(507)
    expect(save.body.error.code).toBe('storage_full')
    const sess = await owner.try('POST', '/api/upload-sessions', { target: { kind: 'path', path: 'shared/b.bin' }, size: 1000, sha256: 'a'.repeat(64) })
    expect(sess.status).toBe(507)
    expect((await owner.call('GET', '/api/admin/storage')).writesRefused).toBe(true)
    s = disk(20 * GiB, 5 * GiB)
    expect((await owner.try('PUT', '/api/files/content', { path: 'shared/a.md', content: 'x', baseSha256: null })).status).toBe(200)
    setLimitsPlatformForTests(null)
  })
  test('a file copy: no check with no plan, as before; refused over the plan\'s hard cap', async () => {
    const copy = (to: string) => owner.try('POST', '/api/files/copy', { from: 'shared/a.md', to })
    setLimitsPlatformForTests('linux')
    setPlanForTests(null)
    s = disk(20 * GiB, 19.6 * GiB)
    expect((await copy('shared/copy-1.md')).status).toBe(201)
    setPlanForTests(Plan.parse({ format: 1, plan: 'small', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3 }))
    statfsMark()
    s = disk(80 * GiB, 11 * GiB)
    expect((await copy('shared/copy-2.md')).status).toBe(507)
    setPlanForTests(undefined)
    setLimitsPlatformForTests(null)
    s = disk(50 * GiB, 10 * GiB)
  })
})

describe('backups under a plan smaller than the disk', () => {
  const DAY = 24 * 3600_000
  const base = path.join(WORK, 'g-storage-backups')
  const cfg = { mode: 'dev', configFile: null, dataDir: path.join(base, 'data'), teamRoot: path.join(base, 'team'), logDir: null } as unknown as AppConfig
  let mgr: BackupManager
  let layout: ReturnType<typeof resolveLayout>
  let s: StatFs
  let clock: number
  let db: ReturnType<typeof openDb>
  const reason = (o: Parameters<BackupManager['run']>[0]) => mgr.run(o).then(() => 'done', (e: BackupError) => e.reason)
  beforeAll(() => {
    fs.rmSync(base, { recursive: true, force: true })
    fs.mkdirSync(cfg.dataDir, { recursive: true })
    fs.mkdirSync(path.join(cfg.teamRoot, 'shared'), { recursive: true })
    fs.writeFileSync(path.join(cfg.teamRoot, 'shared', 'plan.md'), 'x')
    const dbFile = path.join(cfg.dataDir, 'app.db')
    db = openDb(dbFile)
    layout = resolveLayout(cfg)
    clock = Date.parse('2026-11-01T04:00:00Z')
    mgr = new BackupManager({ db, dbFile, layout, log: silentLogger, version: '0.1.0', now: () => new Date(clock) })
    setPlanForTests(Plan.parse({ format: 1, plan: 'small', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB: 5, maxActiveMembers: 3, localBackupRetentionDays: 3 }))
    configureStorageGuard({ root: cfg.teamRoot, statfs: () => s })
    statfsMark()
  })
  afterAll(() => { configureStorageGuard(null); setPlanForTests(undefined); db.close(); fs.rmSync(base, { recursive: true, force: true }) })

  test('a full backup needs the room a real disk of the plan\'s size has; a DB backup does not; a new chain drops old archives', async () => {
    s = disk(80 * GiB, 3.5 * GiB) // 1.5 GiB free under the plan
    expect(await reason({ kind: 'daily', scope: 'full' })).toBe('plan_space')
    expect(mgr.lastError()!.reason).toBe('plan_space')
    expect(await reason({ kind: 'pre-update', scope: 'db' })).toBe('done')
    // a mycel-ctl command has no guard: the real disk decides
    configureStorageGuard(null)
    const old = await mgr.run({ kind: 'manual', scope: 'full' })
    configureStorageGuard({ root: cfg.teamRoot, statfs: () => s })
    statfsMark()

    // inside the retention period an old archive does not count as room
    const file = path.join(layout.dbBackupsDir, `${old.id}.json`)
    fs.writeFileSync(file, JSON.stringify({ ...old, team: { ...old.team, archiveSize: 3 * GiB } }))
    clock += 2 * DAY
    expect(await reason({ kind: 'daily', scope: 'full' })).toBe('plan_space')
    // past it: a new full archive, and prune drops what the team cannot delete
    clock += 2 * DAY
    const fresh = await mgr.run({ kind: 'daily', scope: 'full' })
    expect(fresh.scope).toBe('full')
    expect(mgr.metas().map((m) => m.id)).not.toContain(old.id)
    expect(mgr.lastError()).toBeNull()
    // no old archives left: the gate holds again
    expect(await reason({ kind: 'daily', scope: 'full' })).toBe('plan_space')
  })
})
