// Settings › Connectors for programs on the team server (docs/decisions/20261206-paste-connect.md; plan
// docs/AGENTS/plan/20261206-0834-paste-mcp-command-connect.md PR-6), through the HTTP routes: whether this server runs
// programs (ready), the paste box's add with each value sealed in the browser (never a plain value), a program's state
// (running, stopped, its log while it needs a look, with every secret hidden), Stop and Restart for whoever manages it,
// nothing of it for a member of a team program; and the shared reading of a pasted program (shared/src/connect/program.ts)
// that the chat card and the paste box both use.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { parsePasted } from '@mycel/shared/connect/paste'
import { programComputerOnly, programFields, programLine, programSpec, programValues, type PastedProgram } from '@mycel/shared/connect/program'
import type { Integration } from '@mycel/shared/api'
import { integrationsOf, type Integrations } from '../../server/src/integrations/connections/service'
import type { ProgramStart } from '../../server/src/integrations/connections/stdio-srt'
import { getRow } from '../../server/src/integrations/connections/store'
import { setSetting } from '../../server/src/admin/settings'
import { credentialsOf } from '../../server/src/credentials/store'
import { sealSecret } from '../../web/src/lib/seal'
import { jsonBody, makeCApp, type CApp } from '../lib/c-app'
import { fakeRun, type FakeRun } from '../lib/connector-fakes'

setDefaultTimeout(30_000)

const KEY = 'sk-live-settings-0123456789abcdef'
let A: CApp
let svc: Integrations
const runs: FakeRun[] = []
let problem = ''
const fresh = () => {
  svc = integrationsOf(A.ctx, { programs: { start: async (s) => { const r = fakeRun({ hide: s.hide, stderr: `Error: API_KEY=${KEY} was refused (401)` }); runs.push(r); return r }, cap: () => 6, problem: async () => problem } })
}
beforeAll(async () => { A = await makeCApp('program-settings'); fresh() })
afterAll(async () => { await svc?.programs.close(); await A?.close() })

const one = (text: string) => parsePasted(text).items[0] as PastedProgram
const sealed = async (v: string) => sealSecret(await credentialsOf(A.ctx).sealer.publicKey(), v, 'integration.secret')
const SPEC = { adapter: 'mcp' as const, command: 'npx', args: ['-y', '@acme/files-mcp'], env: ['API_KEY'], runsOn: 'server' as const }

describe('a pasted program, read the same by the chat card and the paste box', () => {
  test('its spec, fields, the values the paste held, the line with •••• and docker', () => {
    const i = one(JSON.stringify({ mcpServers: { files: { command: 'npx', args: ['-y', '@acme/files', '--api-key', KEY], env: { REGION: 'eu', TOKEN: '${TOKEN}' } } } }))
    expect(programSpec(i, 'server')).toMatchObject({ adapter: 'mcp', command: 'npx', runsOn: 'server' })
    expect(JSON.stringify(programSpec(i, 'server'))).not.toContain(KEY)
    expect(programSpec(i, 'computer')).not.toHaveProperty('runsOn')
    expect(programFields(i).sort()).toEqual(['API_KEY', 'REGION', 'TOKEN'].sort())
    // a placeholder holds no value: the card asks for it
    expect(programValues(i)).toEqual({ API_KEY: KEY, REGION: 'eu' })
    expect(programLine(i)).toBe('npx -y @acme/files --api-key ••••')
    expect(programLine(i)).not.toContain(KEY)
    expect(programComputerOnly(i)).toBe(false)
    expect(programComputerOnly(one('docker run -i --rm mcp/fetch'))).toBe(true)
  })
})

describe('Settings: programs on the team server', () => {
  let mine: Integration
  test('ready: a server that runs programs with the team switch on; not with a problem or the switch off', async () => {
    expect((await A.json('/api/integrations/programs/ready', { as: 'bob' })).body).toEqual({ ready: true })
    problem = 'bwrap is missing'
    expect((await A.json('/api/integrations/programs/ready', { as: 'bob' })).body).toEqual({ ready: false })
    problem = ''
    setSetting(A.ctx.db, 'localApps', false)
    try { expect((await A.json('/api/integrations/programs/ready', { as: 'bob' })).body).toEqual({ ready: false }) } finally { setSetting(A.ctx.db, 'localApps', true) }
  })

  test('the paste box adds a member\'s own program with its value sealed; started, its tools listed; no plain value stored', async () => {
    const r = await A.json('/api/integrations/programs', { as: 'bob', ...jsonBody({ name: 'Acme files', spec: SPEC, scope: 'personal', values: [{ name: 'API_KEY', sealed: await sealed(KEY) }] }) })
    expect(r.status).toBe(201)
    mine = r.body
    expect(mine).toMatchObject({ kind: 'local', scope: 'personal', status: 'connected', hasSecret: true, local: { runsOn: 'server' } })
    expect(JSON.stringify(getRow(A.ctx.db, mine.id))).not.toContain(KEY)
    expect(runs.at(-1)).toBeDefined()
  })

  test('a plain value in place of a sealed one is refused; a member asking for the team is refused', async () => {
    const plain = await A.json('/api/integrations/programs', { as: 'bob', ...jsonBody({ name: 'P', spec: SPEC, scope: 'personal', values: [{ name: 'API_KEY', sealed: KEY }] }) })
    expect(plain.status).toBe(400)
    const team = await A.json('/api/integrations/programs', { as: 'bob', ...jsonBody({ name: 'T', spec: SPEC, scope: 'team', values: [{ name: 'API_KEY', sealed: await sealed(KEY) }] }) })
    expect(team.status).toBe(403)
    // refused for who they are before any value is opened: a value that cannot open still reads 403, not 400
    const BAD = { kid: '0123456789abcdef', epk: 'A'.repeat(87), iv: 'B'.repeat(16), ct: 'C'.repeat(40) }
    const early = await A.json('/api/integrations/programs', { as: 'bob', ...jsonBody({ name: 'T', spec: SPEC, scope: 'team', values: [{ name: 'API_KEY', sealed: BAD }] }) })
    expect(early.status).toBe(403)
    setSetting(A.ctx.db, 'localApps', false)
    try {
      const off = await A.json('/api/integrations/programs', { as: 'bob', ...jsonBody({ name: 'P', spec: SPEC, scope: 'personal', values: [{ name: 'API_KEY', sealed: BAD }] }) })
      expect(off.status).toBe(403)
    } finally { setSetting(A.ctx.db, 'localApps', true) }
  })

  test('its owner reads it running, stops it (stopped, audited) and restarts it', async () => {
    expect((await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob' })).body).toEqual({ running: true, log: null })
    const stop = await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob', ...jsonBody({ action: 'stop' }) })
    expect(stop.status).toBe(200)
    expect((await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob' })).body).toEqual({ running: false, log: null })
    expect(A.ctx.db.query("SELECT count(*) AS n FROM audit_log WHERE target = ? AND action = 'integration.update' AND detail LIKE '%\"program\":\"stop\"%'").get(mine.id)).toEqual({ n: 1 })
    const restart = await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob', ...jsonBody({ action: 'restart' }) })
    expect(restart.body).toMatchObject({ status: 'connected' })
    expect((await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob' })).body).toMatchObject({ running: true })
  })

  test('someone else reads nothing of a personal program and cannot stop it', async () => {
    expect((await A.json(`/api/integrations/${mine.id}/program`, { as: 'alice' })).status).toBe(404)
    expect((await A.json(`/api/integrations/${mine.id}/program`, { as: 'carol', ...jsonBody({ action: 'stop' }) })).status).toBe(404)
  })

  test('three crashes: needs a look, with its log (the key hidden) for whoever manages it; Restart clears it', async () => {
    // the AI's calls start it again each time, and it falls over (Check again would clear the count: it is not used here)
    const start = () => (svc as unknown as { programStart(id: string): ProgramStart }).programStart(mine.id)
    for (let n = 0; n < 3; n++) {
      await svc.programs.request(mine.id, start, { jsonrpc: '2.0', id: n + 1, method: 'initialize', params: {} }, { deadline: Date.now() + 5_000 }).catch(() => {})
      runs.at(-1)!.crash()
      await new Promise((r) => setTimeout(r, 10))
    }
    const v = (await A.json('/api/integrations', { as: 'bob' })).body.items.find((x: Integration) => x.id === mine.id) as Integration
    expect(v.lastErrorReason).toBe('program_crashed')
    const st = (await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob' })).body
    expect(st.log).toContain('was refused')
    expect(st.log).not.toContain(KEY)
    const restart = await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob', ...jsonBody({ action: 'restart' }) })
    expect(restart.body).toMatchObject({ status: 'connected' })
    expect((await A.json(`/api/integrations/${mine.id}/program`, { as: 'bob' })).body.log).toBeNull()
  })

  test('a team program: a member sees the command with ••••, but not its state, and cannot stop it; an admin can', async () => {
    const team = await A.json('/api/integrations/programs', { as: 'carol', ...jsonBody({ name: 'Team files', spec: SPEC, scope: 'team', values: [{ name: 'API_KEY', sealed: await sealed(KEY) }] }) })
    expect(team.status).toBe(201)
    const seen = (await A.json('/api/integrations', { as: 'bob' })).body.items.find((x: Integration) => x.id === team.body.id) as Integration
    expect(seen).toMatchObject({ canManage: false, local: { runsOn: 'server' } })
    expect(JSON.stringify(seen)).not.toContain(KEY)
    expect((await A.json(`/api/integrations/${team.body.id}/program`, { as: 'bob' })).status).toBe(403)
    expect((await A.json(`/api/integrations/${team.body.id}/program`, { as: 'bob', ...jsonBody({ action: 'stop' }) })).status).toBe(403)
    expect((await A.json(`/api/integrations/${team.body.id}/program`, { as: 'carol', ...jsonBody({ action: 'stop' }) })).status).toBe(200)
  })

  test('an app on a computer or a remote connection has no program state', async () => {
    const id = (A.ctx.db.query("SELECT id FROM integrations WHERE local_app IS NULL LIMIT 1").get() as { id: string } | null)?.id
    if (id) expect([403, 404]).toContain((await A.json(`/api/integrations/${id}/program`, { as: 'carol' })).status)
  })
})
