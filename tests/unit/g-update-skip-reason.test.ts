// Component G: every automatic-update check of a Linux self-install leaves one plain reason with its time (plan
// 20261129-1812-update-skip-reason): the app's hourly check (OpsService.autoUpdateTick, data/update-auto-check.json)
// and the root update timer (mycel-ctl update, root/update-last.json), both in UpdateStatus.lastChecks. A server that
// stayed on an older version while newer releases existed left us guessing which updater skipped it, and why.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { UpdateStatus } from '@mycel/shared/api'
import type { AppConfig } from '../../server/src/app-config'
import { setSetting, teamTimeZone } from '../../server/src/admin/settings'
import { createContext, type AppContext } from '../../server/src/context'
import { openDb } from '../../server/src/db'
import { silentLogger } from '../../server/src/log'
import { writeManifest } from '../../server/src/system/bundle'
import { resolveLayout } from '../../server/src/system/layout'
import { OpsService } from '../../server/src/system/ops'
import { zonedParts } from '../../server/src/system/time-zone'
import type { ReleaseFeed } from '../../server/src/system/update'
import { autoCheckNote, type AutoCheckCode } from '../../server/src/system/update-job'

const ROOT = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-skip-')))
afterAll(() => fs.rmSync(ROOT, { recursive: true, force: true }))

describe('the reason of each outcome', () => {
  const f = { current: '0.22.0', version: '0.23.0' }
  test('every outcome says what happened in plain words, naming the release', () => {
    const cases: [AutoCheckCode, Parameters<typeof autoCheckNote>[1], 'installed' | 'skipped' | 'failed', RegExp][] = [
      ['off', f, 'skipped', /automatic updates are off/],
      ['no_feed', { current: '0.22.0' }, 'skipped', /no release feed or release key/],
      ['no_feed', { current: '0.22.0', feedError: 'release feed signature does not verify' }, 'skipped', /^could not read the release feed: release feed signature does not verify$/],
      ['up_to_date', { current: '0.22.0', version: '0.22.0' }, 'skipped', /^already up to date: 0\.22\.0 is the newest release$/],
      ['up_to_date', { current: '0.22.1', version: '0.22.0' }, 'skipped', /^already up to date: 0\.22\.1 runs, the feed's newest is 0\.22\.0$/],
      ['cannot_read', f, 'skipped', /release 0\.23\.0 cannot open this server's data/],
      ['paused', f, 'skipped', /publisher paused release 0\.23\.0/],
      ['needs_root', f, 'skipped', /release 0\.23\.0 also changes root-owned parts.*root update timer.*sudo mycel-ctl update/],
      ['rollout', { ...f, turnAt: '2026-12-01T03:00:00.000Z' }, 'skipped', /reaches this server in its staged roll-out at 2026-12-01T03:00:00\.000Z/],
      ['rollout', { ...f, turnAt: null }, 'skipped', /leaves this server out/],
      ['held', { ...f, holdReason: 'the new version did not answer /api/health within 180 s' }, 'skipped', /0\.23\.0 failed or was rolled back here.*on hold \(the new version did not answer \/api\/health within 180 s\)/],
      ['held', { ...f, rootHold: true }, 'skipped', /root update of release 0\.23\.0 failed here/],
      ['outside_window', { ...f, window: '03:00-05:00', timeZone: 'Asia/Seoul', nextWindowAt: '2026-11-30T18:00:00.000Z' }, 'skipped', /^release 0\.23\.0 waits for the update window 03:00-05:00 \(Asia\/Seoul\), next open at 2026-11-30T18:00:00\.000Z$/],
      ['outside_window', { ...f, window: '04:00-04:00', timeZone: 'UTC', nextWindowAt: null }, 'skipped', /never opens/],
      ['busy', { ...f, running: 2 }, 'skipped', /2 answers were running/],
      ['locked', { ...f, holder: 'backup' }, 'skipped', /another operation was running \(backup\)/],
      ['updated', f, 'installed', /installing release 0\.23\.0 \(from 0\.22\.0\)/],
      ['failed', { ...f, error: 'bundle sha256 mismatch' }, 'failed', /the update to 0\.23\.0 failed: bundle sha256 mismatch/],
    ]
    for (const [code, facts, result, re] of cases) {
      const n = autoCheckNote(code, facts)
      expect({ code, ...n }).toMatchObject({ code, result })
      expect(n.reason).toMatch(re)
      expect(n.reason.length).toBeLessThanOrEqual(300)
    }
    expect(autoCheckNote('failed', { ...f, error: 'x'.repeat(1000) }).reason.length).toBe(300)
    // a feed URL's query (a token) never reaches the log line or the UI
    expect(autoCheckNote('no_feed', { current: '0.22.0', feedError: 'GET https://releases.test/stable.json?token=s3cret#a failed' }).reason).toBe('could not read the release feed: GET https://releases.test/stable.json failed')
  })
})

describe('the server keeps the reasons and shows them in the update status', () => {
  let ctx: AppContext
  const base = path.join(ROOT, 'srv')
  beforeAll(async () => {
    for (const d of ['run', 'root', 'config', 'data', 'team', 'secrets', 'status']) fs.mkdirSync(path.join(base, d), { recursive: true })
    const dir = path.join(base, 'app', 'versions', '0.22.0')
    fs.mkdirSync(path.join(dir, 'server', 'src'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'server', 'src', 'main.js'), '// 0.22.0\n')
    await writeManifest(dir, '0.22.0')
    fs.symlinkSync('versions/0.22.0', path.join(base, 'app', 'current'))
    fs.writeFileSync(path.join(base, 'root', 'install.json'), JSON.stringify({ id: 'mycel', autoUpdate: true, systemd: false }))
    const cfg: AppConfig = {
      mode: 'prod', configFile: path.join(base, 'config', 'server.json'), listen: { host: '127.0.0.1', port: 0 }, tls: null, publicOrigins: [],
      teamRoot: path.join(base, 'team'), dataDir: path.join(base, 'data'), logDir: null, logLevel: 'error',
      engine: { authMode: 'managed', runDir: path.join(ROOT, 'r') }, relay: { url: null, teamName: null }, update: { channel: 'stable', feedUrl: null, auto: true },
      validateResponses: false, setupToken: null,
    }
    ctx = createContext({ config: cfg, db: openDb(path.join(cfg.dataDir, 'app.db')), log: silentLogger })
  })
  afterAll(async () => { await ctx.close() })

  const at = new Date('2026-11-03T03:30:00Z')
  const feed = (version: string): ReleaseFeed => ({ version, minFrom: null, urgent: false, needsRoot: false, notes: '', publishedAt: at.toISOString(), bundles: [] })
  const ops = (o: { feed?: ReleaseFeed | null; error?: string; usable?: boolean } = {}) => {
    const s = new OpsService(ctx, { layout: resolveLayout(ctx.config, { MYCEL_INSTALL_BASE: base, MYCEL_LABEL: 'mycel' }, 'linux'), platform: 'linux', engines: async () => [], launcherStatus: async () => null, now: () => at })
    Object.defineProperty(s.updates, 'feedUsable', { get: () => o.usable ?? true })
    s.updates.checkFeed = async () => o.feed ?? null
    s.updates.lastCheckError = () => o.error ?? null
    return s
  }

  test('a check outside the window says which window and when it opens next; the record survives a restart', async () => {
    const tz = teamTimeZone(ctx.db)
    const p = zonedParts(at, tz)
    // a window that opens two hours later in the team's zone
    const hm = (h: number) => `${String((h + 24) % 24).padStart(2, '0')}:${String(p.min).padStart(2, '0')}`
    setSetting(ctx.db, 'updateWindow', `${hm(p.h + 2)}-${hm(p.h + 3)}`)
    try {
      expect(await ops({ feed: feed('999.0.0') }).autoUpdateTick()).toBe('outside_window')
      // a new OpsService (the server restarted) reads the same record
      const app = ops().lastAutoChecks()!.app!
      expect(app).toMatchObject({ at: at.toISOString(), result: 'skipped' })
      expect(app.reason).toBe(`release 999.0.0 waits for the update window ${hm(p.h + 2)}-${hm(p.h + 3)} (${tz}), next open at ${new Date(at.getTime() + 2 * 3600_000).toISOString()}`)
    } finally { setSetting(ctx.db, 'updateWindow', null) }
  })

  test('up to date, a feed that cannot be read, and no feed at all each say so', async () => {
    expect(await ops({ feed: feed(ctx.version) }).autoUpdateTick()).toBe('up_to_date')
    expect(ops().lastAutoChecks()!.app!.reason).toBe(`already up to date: ${ctx.version} is the newest release`)
    expect(await ops({ feed: null, error: 'feed: HTTP 503' }).autoUpdateTick()).toBe('no_feed')
    expect(ops().lastAutoChecks()!.app!.reason).toBe('could not read the release feed: feed: HTTP 503')
    expect(await ops({ usable: false }).autoUpdateTick()).toBe('no_feed')
    expect(ops().lastAutoChecks()!.app!.reason).toMatch(/no release feed or release key/)
  })

  test("the root update timer's record (root/update-last.json) is read and checked; a bad one is left out", () => {
    const file = path.join(base, 'root', 'update-last.json')
    fs.writeFileSync(file, JSON.stringify({ at: '2026-11-30T01:02:03Z', result: 'skipped', code: 'ok', from: '0.22.0', to: '0.23.0', reason: "release 0.23.0 does not change root files, so it is left to the app's own hourly check (when its automatic updates are on; update window 03:00-05:00 Asia/Seoul)", scheduled: true, onlyIfNeedsRoot: true }))
    const lc = ops().lastAutoChecks()!
    expect(lc.root).toEqual({ at: '2026-11-30T01:02:03Z', result: 'skipped', scheduled: true, reason: "release 0.23.0 does not change root files, so it is left to the app's own hourly check (when its automatic updates are on; update window 03:00-05:00 Asia/Seoul)" })
    // the shape the API answers with
    expect(UpdateStatus.shape.lastChecks.safeParse(lc).success).toBe(true)
    // a URL's query (a feed token) is never shown; an administrator's run is not the timer's
    fs.writeFileSync(file, JSON.stringify({ at: '2026-11-30T01:02:03Z', result: 'failed', reason: 'feed: Get "https://releases.test/stable.json?token=s3cret": refused' }))
    expect(ops().lastAutoChecks()!.root).toEqual({ at: '2026-11-30T01:02:03Z', result: 'failed', reason: 'feed: Get "https://releases.test/stable.json": refused' })
    fs.writeFileSync(file, JSON.stringify({ at: 'yesterday', result: 'skipped', reason: 'x' }))
    expect(ops().lastAutoChecks()!.root).toBeNull()
    fs.writeFileSync(file, JSON.stringify({ at: '2026-11-30T01:02:03Z', result: 'failed', reason: 'y'.repeat(2000) }))
    expect(ops().lastAutoChecks()!.root!.reason.length).toBe(300)
    fs.rmSync(file)
    expect(ops().lastAutoChecks()!.root).toBeNull()
  })

  test('the hosted cloud has none (its control plane updates it)', () => {
    ctx.config.deployment = 'hosted'
    try { expect(ops().lastAutoChecks()).toBeUndefined() } finally { ctx.config.deployment = undefined }
  })
})
