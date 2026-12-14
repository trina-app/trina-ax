// Team CLI tools PR 3 (docs/AGENTS/plan/20261211-0342-team-cli-admin.md): the admin API of Admin › Connected apps ›
// CLI tools and the members' read-only list, through the real HTTP app with a fake srt system that plays srt-tool.mjs's
// side of the token handoff. Admin only (the role read from the database); the token sealed in the browser and never
// sent back; add validates the tool, the token and the access rule; the install runs in the background (installing,
// then ready or failed); Replace token runs the check command through runTool's gate before it saves; Update; who may
// use it; Test; Remove takes the Always rows; a tool not shipped refused; the team's dev environment off.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { API, type SealingKey, type TeamCliAdminList, type TeamCliAdminTool } from '@mycel/shared/api'
import { catalogEntry, pins } from '../../server/src/devenv/team-cli/catalog'
import { binOf, teamToolPaths, toolPlatform } from '../../server/src/devenv/team-cli/install'
import { getTool } from '../../server/src/devenv/team-cli/store'
import { INSTALL_INTERRUPTED, resetInterruptedInstalls } from '../../server/src/devenv/team-cli/service'
import { integrationsOf } from '../../server/src/integrations/connections/service'
import { setSrtSystem } from '../../server/src/devenv/srt/runner'
import { saveTeamSetting, teamSetting } from '../../server/src/devenv/setting'
import type { SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'
import { sealSecret } from '../../web/src/lib/seal'
import { jsonBody, makeCApp, type CApp } from '../lib/c-app'
// @ts-expect-error a plain .mjs module (installed next to srt's cli.js); bun imports it
import { takeToken } from '../../scripts/dev-env/srt/srt-tool.mjs'

process.env.MYCEL_DEV_ENV = '1'

const TOKEN = 'ghp_ADMINTOKENabcdefghijklmnopqrstuvwxy12'
const NEW_TOKEN = 'ghp_NEWTOKENabcdefghijklmnopqrstuvwxyz123'
const BAD_TOKEN = 'ghp_BADTOKENabcdefghijklmnopqrstuvwxyz123'
const LIST = '/api/admin/team-cli-tools'

let A: CApp
let key: SealingKey
let base = ''
const spawns: SpawnSpec[] = []
/** what a "run" prints and its exit code, by the token it was handed */
let play: (s: SpawnSpec, token: string) => { code: number; out: string } = (_s, token) => ({ code: token === BAD_TOKEN ? 1 : 0, out: token === BAD_TOKEN ? 'HTTP 401: Bad credentials' : `Logged in to github.com account octo (${token})` })
/** an install run: fails unless the version is already in place */
let installRuns = 0

function fakeSystem(): SrtSystem {
  return {
    async spawn(s: SpawnSpec) {
      spawns.push(s)
      let resolve!: (v: { code: number | null; signal: string | null }) => void
      const exited = new Promise<{ code: number | null; signal: string | null }>((r) => { resolve = r })
      if (!s.tool) {
        // an install run: it fails (the real install's own tests are team-cli-store.test.ts)
        installRuns++
        fs.writeFileSync(s.exitFile, '1\n')
        setTimeout(() => resolve({ code: 1, signal: null }), 5)
        return { pid: 1, exited }
      }
      void takeToken(s.env.TRINA_TOOL_SOCK!, s.env.TRINA_TOOL_KEY_SHA256!, 5000).then((token: string) => {
        const r = play(s, token)
        fs.writeFileSync(s.stdoutFile, r.out)
        fs.writeFileSync(s.exitFile, `${r.code}\n`)
        resolve({ code: r.code, signal: null })
      }, () => resolve({ code: 2, signal: null }))
      return { pid: 1, exited }
    },
    stop: async () => {}, unit: async () => ({ state: '', result: '', memoryBytes: null }), units: async () => [], forget: async () => {},
    oomKills: () => null, cpuUsec: () => null, procs: () => [], selfTest: async () => '',
  } as unknown as SrtSystem
}

/** the pinned version in place, as an earlier install left it: installing it again only checks it and is ready */
function placeInstalled(id: 'gh' | 'supabase' | 'wrangler') {
  const pin = pins()[id]!
  const platform = toolPlatform(process.arch, 'linux')!
  const bin = path.join(teamToolPaths(base).version(id, pin.version), binOf(catalogEntry(id)!, pin, platform))
  fs.mkdirSync(path.dirname(bin), { recursive: true })
  fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 })
}

const seal = (s: string) => sealSecret(key, s, 'integration.secret')
const list = async (as: 'dana' | 'carol' | 'alice' = 'dana') => (await A.json<TeamCliAdminList>(LIST, { as })).body
const tool = async (id: string) => (await list()).tools.find((t) => t.id === id)
async function until(fn: () => Promise<boolean>, ms = 3000) {
  const end = Date.now() + ms
  while (Date.now() < end) { if (await fn()) return; await Bun.sleep(20) }
  throw new Error('timed out')
}

beforeAll(async () => {
  A = await makeCApp('team-cli-admin')
  base = path.join(A.data, 'tc')
  setSrtSystem(fakeSystem(), { base, id: 'mycel', plan: null, platform: 'linux' })
  key = (await A.json<SealingKey>('/api/credentials/sealing-key', { as: 'dana' })).body
})
afterAll(async () => { setSrtSystem(null); await A.close() })

describe('the admin API', () => {
  test('owners and admins only; members and guests get 403; the catalog lists the shipped tools', async () => {
    expect((await A.json(LIST, { as: 'alice' })).status).toBe(403)
    const l = await list('carol')
    expect(l.unavailable).toBeNull()
    expect(l.catalog.map((c) => c.id)).toEqual(['gh', 'vercel', 'wrangler', 'supabase'])
    expect(l.catalog.find((c) => c.id === 'wrangler')!.plainFields).toEqual(['CLOUDFLARE_ACCOUNT_ID'])
    expect(l.tools).toEqual([])
    const r = await A.json(LIST, { as: 'alice', ...jsonBody({ tool: 'gh', token: await seal(TOKEN) }) })
    expect(r.status).toBe(403)
    expect(getTool(A.ctx.db, 'gh')).toBeNull()
  })

  test('a tool not shipped is refused (vercel stands in); an unknown group in the rule and a token on two lines are refused, nothing half-made', async () => {
    const v = catalogEntry('vercel') as { shipped: boolean }
    v.shipped = false
    let r = await A.json(LIST, { as: 'dana', ...jsonBody({ tool: 'vercel', token: await seal(TOKEN) }) }).finally(() => { v.shipped = true })
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('not_shipped')
    r = await A.json(LIST, { as: 'dana', ...jsonBody({ tool: 'gh', token: await seal(TOKEN), access: { everyone: false, groups: ['no-such'], users: [] } }) })
    expect(r.status).toBe(400)
    expect(getTool(A.ctx.db, 'gh')).toBeNull()
    r = await A.json(LIST, { as: 'dana', ...jsonBody({ tool: 'gh', token: await seal('a\nb') }) })
    expect(r.status).toBe(400)
    expect(r.body.error.params.reason).toBe('token_line')
    r = await A.json(LIST, { as: 'dana', ...jsonBody({ tool: 'gh', token: await seal(TOKEN), plain: { CLOUDFLARE_ACCOUNT_ID: 'abc' } }) })
    expect(r.body.error.params.reason).toBe('plain')
    expect(getTool(A.ctx.db, 'gh')).toBeNull()
    expect((A.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE local_app LIKE '%\"cli\"%'").get() as { n: number }).n).toBe(0)
  })

  test('add: rows at once (installing), then a failed install says why; Try again with the version in place is ready', async () => {
    const r = await A.json<TeamCliAdminTool>(LIST, { as: 'carol', ...jsonBody({ tool: 'gh', token: await seal(TOKEN), access: { everyone: false, groups: ['marketing'], users: [] } }) })
    expect(r.status).toBe(201)
    expect(r.body).toMatchObject({ id: 'gh', state: 'installing', vendor: 'GitHub', access: { everyone: false, groups: ['marketing'], users: [] }, addedBy: { id: 'carol', name: 'Carol Park' } })
    expect(JSON.stringify(r.body)).not.toContain(TOKEN)
    await until(async () => (await tool('gh'))?.state === 'failed')
    expect((await tool('gh'))!.error).toMatch(/install failed/)
    expect(installRuns).toBeGreaterThan(0)
    // twice: refused
    expect((await A.json(LIST, { as: 'dana', ...jsonBody({ tool: 'gh', token: await seal(TOKEN) }) })).body.error.params.reason).toBe('exists')
    placeInstalled('gh')
    const again = await A.json<TeamCliAdminTool>(`${LIST}/gh/install`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })
    expect(again.status).toBe(200)
    await until(async () => (await tool('gh'))?.state === 'ready')
    const t = (await tool('gh'))!
    expect(t.version).toBe(pins().gh!.version)
    expect(t.catalogVersion).toBe(t.version)
    const actions = (A.ctx.db.query("SELECT action FROM audit_log WHERE action LIKE 'team_cli.%' ORDER BY id").all() as { action: string }[]).map((x) => x.action)
    expect(actions).toEqual(expect.arrayContaining(['team_cli.add', 'team_cli.token_add', 'team_cli.install_failed']))
    // never the token in the audit log or the database's plain text
    expect(JSON.stringify(A.ctx.db.query("SELECT * FROM audit_log WHERE action LIKE 'team_cli.%'").all())).not.toContain(TOKEN)
  })

  test('members see the tools they may use, read-only, with whose token; others see none', async () => {
    const alice = await A.json('/api/team-cli-tools', { as: 'alice' })
    expect(alice.body.items).toEqual([{ id: 'gh', name: 'GitHub CLI', vendor: 'GitHub', addedBy: 'Carol Park' }])
    expect((await A.json('/api/team-cli-tools', { as: 'bob' })).body.items).toEqual([])
  })

  test('Test runs the check command through runTool (the admin needs no access rule) and cleans the output', async () => {
    const r = await A.json(`${LIST}/gh/test`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(true)
    expect(r.body.output).toContain('Logged in to github.com account octo (••••)')
    expect(JSON.stringify(r.body)).not.toContain(TOKEN)
    expect(spawns.at(-1)!.command).toContain("'auth' 'status'")
    expect((await A.json(`${LIST}/gh/test`, { as: 'alice', method: 'POST', headers: { 'x-mycel-csrf': '1' } })).status).toBe(403)
    expect((await tool('gh'))!.lastRun).toMatchObject({ by: 'Dana Choi', exit: 0, refused: false })
  })

  test('Replace token: a token that fails the check is not saved; one that works is', async () => {
    const svc = integrationsOf(A.ctx)
    const rowId = getTool(A.ctx.db, 'gh')!.integrationId!
    let r = await A.json(`${LIST}/gh/token`, { as: 'carol', ...jsonBody({ token: await seal(BAD_TOKEN) }, 'PUT') })
    expect(r.status).toBe(200)
    expect(r.body.ok).toBe(false)
    expect(r.body.output).toContain('Bad credentials')
    expect(svc.cliToken(rowId, 'GH_TOKEN')).toBe(TOKEN)
    r = await A.json(`${LIST}/gh/token`, { as: 'carol', ...jsonBody({ token: await seal(NEW_TOKEN) }, 'PUT') })
    expect(r.body.ok).toBe(true)
    expect(JSON.stringify(r.body)).not.toContain(NEW_TOKEN)
    expect(svc.cliToken(rowId, 'GH_TOKEN')).toBe(NEW_TOKEN)
    expect(A.ctx.db.query("SELECT count(*) AS n FROM audit_log WHERE action = 'team_cli.token_replace'").get()).toEqual({ n: 1 })
    expect((await A.json(`${LIST}/gh/token`, { as: 'alice', ...jsonBody({ token: await seal(TOKEN) }, 'PUT') })).status).toBe(403)
  })

  test('who may use it: checked as a connection rule, audited, read by the members list', async () => {
    let r = await A.json(`${LIST}/gh/access`, { as: 'dana', ...jsonBody({ access: { everyone: false, groups: ['nope'], users: [] } }, 'PUT') })
    expect(r.status).toBe(400)
    r = await A.json<TeamCliAdminTool>(`${LIST}/gh/access`, { as: 'dana', ...jsonBody({ access: { everyone: false, groups: [], users: ['bob'] } }, 'PUT') })
    expect(r.body.access).toEqual({ everyone: false, groups: [], users: ['bob'] })
    expect((await A.json('/api/team-cli-tools', { as: 'alice' })).body.items).toEqual([])
    expect((await A.json('/api/team-cli-tools', { as: 'bob' })).body.items.map((i: { id: string }) => i.id)).toEqual(['gh'])
    expect(A.ctx.db.query("SELECT count(*) AS n FROM audit_log WHERE action = 'team_cli.access'").get()).toEqual({ n: 1 })
  })

  test('Update to the catalog version when it differs: installs it and records the change', async () => {
    A.ctx.db.query("UPDATE team_cli_tools SET version = '0.0.1' WHERE catalog_id = 'gh'").run()
    expect((await tool('gh'))!.catalogVersion).not.toBe('0.0.1')
    // runs refuse an old version (runTool's own gate)
    expect((await A.json(`${LIST}/gh/test`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })).body.refused).toMatch(/catalog's version/)
    await A.json(`${LIST}/gh/install`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })
    await until(async () => (await tool('gh'))?.state === 'ready' && (await tool('gh'))?.version === pins().gh!.version)
    expect(A.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'team_cli.update' ORDER BY id DESC LIMIT 1").get()).toEqual({ detail: JSON.stringify({ from: '0.0.1', to: pins().gh!.version }) })
  })

  test('the team dev environment off: the page says so, add, test and replace are refused in words, runTool refuses too', async () => {
    const before = teamSetting(A.ctx.db)
    saveTeamSetting(A.ctx.db, { ...before, enabled: false })
    try {
      const l = await list()
      expect(l.unavailable).toBe('off')
      // the tools stay listed, to be removed or turned back on
      expect(l.tools.map((t) => t.id)).toEqual(['gh'])
      expect((await A.json('/api/team-cli-tools', { as: 'bob' })).body.items).toEqual([])
      let r = await A.json(LIST, { as: 'dana', ...jsonBody({ tool: 'supabase', token: await seal('sbp_x') }) })
      expect(r.status).toBe(503)
      expect(r.body.error.params).toMatchObject({ reason: 'unavailable', why: 'off' })
      r = await A.json(`${LIST}/gh/token`, { as: 'dana', ...jsonBody({ token: await seal(TOKEN) }, 'PUT') })
      expect(r.status).toBe(503)
      r = await A.json(`${LIST}/gh/test`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })
      expect(r.status).toBe(503)
      expect(integrationsOf(A.ctx).cliToken(getTool(A.ctx.db, 'gh')!.integrationId!, 'GH_TOKEN')).toBe(NEW_TOKEN)
      // the gate under the page: replaceTeamToken through runTool refuses with the dev environment off
      const { replaceTeamToken } = await import('../../server/src/devenv/team-cli/service')
      const n = spawns.length
      const res = await replaceTeamToken(A.ctx.db, integrationsOf(A.ctx), { base, id: 'mycel', teamRoot: A.team, system: fakeSystem(), platform: 'linux-x64' }, { byUserId: 'dana', catalogId: 'gh', token: TOKEN })
      expect(res.refused).toMatch(/dev environment is off/)
      expect(spawns.length).toBe(n)
      expect(integrationsOf(A.ctx).cliToken(getTool(A.ctx.db, 'gh')!.integrationId!, 'GH_TOKEN')).toBe(NEW_TOKEN)
    } finally { saveTeamSetting(A.ctx.db, before) }
  })

  test('an install a restart cut short: failed with plain words at start-up, and Try again is accepted', async () => {
    A.ctx.db.query("UPDATE team_cli_tools SET state = 'installing' WHERE catalog_id = 'gh'").run()
    // no install of this process behind it: Install again is not refused as busy
    const again = await A.json<TeamCliAdminTool>(`${LIST}/gh/install`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })
    expect(again.status).toBe(200)
    await until(async () => (await tool('gh'))?.state === 'ready')
    // what start-up does (routes/team-cli.ts registerTeamCliRoutes)
    A.ctx.db.query("UPDATE team_cli_tools SET state = 'installing' WHERE catalog_id = 'gh'").run()
    expect(resetInterruptedInstalls(A.ctx.db)).toBe(1)
    expect(await tool('gh')).toMatchObject({ state: 'failed', error: INSTALL_INTERRUPTED })
    await A.json(`${LIST}/gh/install`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })
    await until(async () => (await tool('gh'))?.state === 'ready')
  })

  test('a new tool\'s token is tried once after its install; two adds at once: one is added, the other is told it exists', async () => {
    placeInstalled('supabase')
    const [a, b] = await Promise.all([seal('sbp_one_0123456789abcdef'), seal('sbp_two_0123456789abcdef')]).then(([x, y]) => Promise.all([
      A.json(LIST, { as: 'dana', ...jsonBody({ tool: 'supabase', token: x }) }),
      A.json(LIST, { as: 'carol', ...jsonBody({ tool: 'supabase', token: y }) }),
    ]))
    expect([a.status, b.status].sort()).toEqual([201, 409])
    expect((a.status === 409 ? a : b).body.error.params.reason).toBe('exists')
    await until(async () => !!(await tool('supabase'))?.addCheck)
    const t = (await tool('supabase'))!
    expect(t.addCheck).toMatchObject({ ok: true })
    expect(t.addCheck!.output).toContain('Logged in')
    expect(spawns.at(-1)!.command).toContain("'projects' 'list'")
    expect(JSON.stringify(t)).not.toContain('sbp_one_0123456789abcdef')
    expect((A.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE local_app LIKE '%\"supabase\"%'").get() as { n: number }).n).toBe(1)
  })

  test('the last run is read through the (target, action) index, newest first with no sort', () => {
    const plan = (A.ctx.db.query("EXPLAIN QUERY PLAN SELECT actor_id, detail, at FROM audit_log WHERE target = ? AND action = 'team_cli.run' ORDER BY id DESC LIMIT 1").all('gh') as { detail: string }[]).map((r) => r.detail).join(' | ')
    expect(plan).toMatch(/USING INDEX audit_log_target_action/)
    expect(plan).not.toMatch(/TEMP B-TREE/)
  })

  test('Remove: the token row, the install and every Always row for the tool go; members and other tools keep theirs', async () => {
    A.ctx.db.query("INSERT INTO card_always_allow (user_id, kind, created_at) VALUES ('bob', 'cli:gh pr list', '2026-12-11T00:00:00Z'), ('bob', 'seen:cli:gh:x', '2026-12-11T00:00:00Z'), ('bob', 'cli:supabase projects list', '2026-12-11T00:00:00Z')").run()
    const rowId = getTool(A.ctx.db, 'gh')!.integrationId!
    expect((await A.req(`${LIST}/gh`, { as: 'alice', method: 'DELETE' })).status).toBe(403)
    const r = await A.req(`${LIST}/gh`, { as: 'carol', method: 'DELETE' })
    expect(r.status).toBe(204)
    expect(getTool(A.ctx.db, 'gh')).toBeNull()
    expect(A.ctx.db.query('SELECT id FROM integrations WHERE id = ?').get(rowId)).toBeNull()
    expect(fs.existsSync(teamToolPaths(base).tool('gh'))).toBe(false)
    expect((A.ctx.db.query("SELECT kind FROM card_always_allow WHERE user_id = 'bob' AND kind LIKE '%cli:%' ORDER BY kind").all() as { kind: string }[]).map((x) => x.kind)).toEqual(['cli:supabase projects list'])
    expect((await A.json(`${LIST}/gh/test`, { as: 'dana', method: 'POST', headers: { 'x-mycel-csrf': '1' } })).status).toBe(404)
    expect((await list()).tools.map((t) => t.id)).toEqual(['supabase'])
  })
})
