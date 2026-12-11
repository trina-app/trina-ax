// Team CLI tools PR 2a (docs/AGENTS/plan/20261211-0010-team-cli-run.md): the gh subcommand and flag allowlist, the
// GraphQL read-only filter, the one-shot token handoff, the token row (no connection anywhere, redacted for the people
// who may run it), and one run with a fake srt system that plays srt-tool.mjs's side of the handoff.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { checkArgv } from '../../server/src/devenv/team-cli/argv'
import { catalogEntry, pins, toolPolicy } from '../../server/src/devenv/team-cli/catalog'
import { handoffKey, sendToken } from '../../server/src/devenv/team-cli/handoff'
import { binOf, teamToolPaths } from '../../server/src/devenv/team-cli/install'
import { hiddenValues, runTool, toolEnv, toolSettings, type ToolRunContext } from '../../server/src/devenv/team-cli/run'
import { addTeamTool, removeTeamTool } from '../../server/src/devenv/team-cli/service'
import { addTool, getTool, setInstalled } from '../../server/src/devenv/team-cli/store'
import { integrationsOf, type Integrations } from '../../server/src/integrations/connections/service'
import { getRow, mayUse, mayUseCliTool, usable } from '../../server/src/integrations/connections/store'
import { connectRows } from '../../server/src/chat/connect-service'
import type { SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'
import { makeCApp, type CApp } from '../lib/c-app'
// @ts-expect-error a plain .mjs module (installed next to srt's cli.js); bun imports it
import { filterFor, graphqlKinds, graphqlReadOnly, takeToken } from '../../scripts/dev-env/srt/srt-tool.mjs'

const viewer = (id: string, role: 'owner' | 'admin' | 'member') => ({ id, role })

describe('gh allowlist', () => {
  const ok = (a: string[]) => checkArgv('gh', a)
  test('read subcommands with their own flags pass', () => {
    for (const a of [['pr', 'list', '-R', 'o/r', '--state', 'open', '-L', '5'], ['pr', 'list', '--repo=o/r', '--json', 'number,title'], ['pr', 'view', '12', '-R', 'o/r', '-c'],
      ['issue', 'list', '-Ro/r', '-sopen'], ['run', 'view', '9', '-R', 'o/r', '-v'], ['auth', 'status'], ['repo', 'view', 'o/r'], ['release', 'view', '-R', 'o/r', '--', 'v1']]) {
      const r = ok(a)
      expect(r.ok, a.join(' ')).toBe(true)
    }
    expect((ok(['pr', 'list', '-R', 'o/r']) as { key: string }).key).toBe('gh pr list')
  })
  test('everything else is refused before a process starts', () => {
    for (const a of [['api', 'user'], ['alias', 'set', 'x', '!sh'], ['extension', 'install', 'x/y'], ['gist', 'create', '/proc/self/environ'], ['pr', 'create', '-R', 'o/r'],
      ['pr', 'list', '--jq', '.[]'], ['pr', 'list', '-q', '.'], ['pr', 'list', '--template', '{{.}}'], ['pr', 'view', '--web'], ['run', 'view', '1', '--log'], ['run', 'view', '1', '--log-failed'],
      ['auth', 'status', '-t'], ['auth', 'status', '--show-token'], ['auth', 'token'], ['workflow', 'run', 'x'], ['pr', 'list', '-R'], ['pr', 'list', '--repo', '--json'],
      ['pr', 'view', '/etc/passwd'], ['pr', 'view', '1', '2'], ['pr', 'list', '-R', 'https://evil.example/x'], ['repo', 'view', '--', '../x'], ['pr', 'list', '-Rx', 'y'], ['pr', 'list\n'], ['--repo', 'o/r', 'pr', 'list']]) {
      expect(ok(a).ok, a.join(' ')).toBe(false)
    }
  })
})

describe('wrangler and supabase: read-only in v1', () => {
  test('their read subcommands pass, everything that changes or reveals values does not', () => {
    for (const a of [['whoami'], ['deployments', 'list', '--name', 'site'], ['kv', 'key', 'list', '--namespace-id', 'abc'], ['d1', 'info', 'db']]) expect(checkArgv('wrangler', a).ok, a.join(' ')).toBe(true)
    for (const a of [['deploy'], ['secret', 'put', 'X'], ['kv', 'key', 'get', 'k'], ['d1', 'execute', 'db'], ['login'], ['tail', 'x'], ['dev']]) expect(checkArgv('wrangler', a).ok, a.join(' ')).toBe(false)
    for (const a of [['projects', 'list'], ['functions', 'list', '--project-ref', 'r'], ['gen', 'types', 'typescript', '--project-id', 'r']]) expect(checkArgv('supabase', a).ok, a.join(' ')).toBe(true)
    for (const a of [['secrets', 'list'], ['db', 'push'], ['functions', 'deploy'], ['login'], ['projects', 'api-keys']]) expect(checkArgv('supabase', a).ok, a.join(' ')).toBe(false)
    expect(checkArgv('vercel', ['ls']).ok).toBe(false)
  })
  test('their HTTP lists only read', () => {
    const at = (id: string, m: string, p: string) => filterFor(toolPolicy(catalogEntry(id)!), 'T', () => {})(new Request(`https://${catalogEntry(id)!.injectHosts[0]}${p}`, { method: m, ...(m === 'GET' ? {} : { body: '{}' }) }), { target: { host: catalogEntry(id)!.injectHosts[0], port: 443 }, requestTarget: p, scheme: 'https' })
    return Promise.all([
      at('wrangler', 'GET', '/client/v4/accounts/a/workers/scripts').then((d: { action: string }) => expect(d.action).toBe('allow')),
      at('wrangler', 'PUT', '/client/v4/accounts/a/workers/scripts/s').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('supabase', 'GET', '/v1/projects').then((d: { action: string }) => expect(d.action).toBe('allow')),
      at('supabase', 'GET', '/v1/projects/r/secrets').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('supabase', 'POST', '/v1/projects/r/functions/deploy').then((d: { action: string }) => expect(d.action).toBe('deny')),
    ])
  })
})

describe('GraphQL read-only filter', () => {
  test('queries and fragments pass; mutations, subscriptions, batches and odd documents do not', () => {
    expect(graphqlKinds('query Q { a } fragment F on T { b }')).toEqual(['query', 'fragment'])
    expect(graphqlKinds('{ a(s: "mutation { x }") }')).toEqual(['query'])
    expect(graphqlKinds('""" mutation """ query { a }')).toBeNull()
    for (const [b, want] of [['{"query":"query { viewer { login } }"}', true], ['{"query":"mutation { addComment(input: {}) { clientMutationId } }"}', false],
      ['{"query":"query { a } mutation { b }"}', false], ['[{"query":"{ a }"}]', false], ['{"query":"{ a"}', false], ['not json', false], ['{"query":"fragment F on T { a }"}', false]] as const)
      expect(graphqlReadOnly(b).ok, b).toBe(want)
  })
  test('the filter: a mutation to /graphql gets 403 and no header; a query gets the real header', async () => {
    const f = filterFor(toolPolicy(catalogEntry('gh')!), 'REAL', () => {})
    const info = { target: { host: 'api.github.com', port: 443 }, requestTarget: '/graphql', scheme: 'https' }
    const q = await f(new Request('https://api.github.com/graphql', { method: 'POST', body: '{"query":"query { viewer { login } }"}' }), info)
    expect(q.setHeaders).toEqual([['authorization', 'Bearer REAL']])
    const m = await f(new Request('https://api.github.com/graphql', { method: 'POST', body: '{"query":"mutation { createIssue(input: {}) { issue { id } } }"}' }), info)
    expect(m).toMatchObject({ action: 'deny', status: 403 })
    const big = await f(new Request('https://api.github.com/graphql', { method: 'POST', body: JSON.stringify({ query: `query { a${' '.repeat(300_000)} }` }) }), info)
    expect(big.action).toBe('deny')
    // v1 gh only reads: no REST write gets the header
    const w = await f(new Request('https://api.github.com/repos/o/r/issues', { method: 'POST', body: '{}' }), { ...info, requestTarget: '/repos/o/r/issues' })
    expect(w.action).toBe('deny')
  })
})

describe('token handoff', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tch-'))
  afterAll(() => fs.rmSync(dir, { recursive: true, force: true }))
  test('one connection, the right key, the token arrives and the socket is gone', async () => {
    const sock = path.join(dir, 's1'), k = handoffKey()
    const got = takeToken(sock, k.sha256, 5000)
    await sendToken(sock, k.key, 'tok-123', { ms: 5000 })
    expect(await got).toBe('tok-123')
    expect(fs.existsSync(sock)).toBe(false)
  })
  test('a wrong key is refused', async () => {
    const sock = path.join(dir, 's2'), k = handoffKey()
    const got = takeToken(sock, k.sha256, 5000)
    const sent = sendToken(sock, handoffKey().key, 'tok', { ms: 5000 })
    await expect(got).rejects.toThrow(/wrong key/)
    await expect(sent).rejects.toThrow()
    expect(fs.existsSync(sock)).toBe(false)
  })
  test('no token ever in the environment of the run', () => {
    const e = catalogEntry('gh')!
    const env = toolEnv(e, { binDir: '/x', home: '/h', tmp: '/t', host: '/hh', keySha256: 'a'.repeat(64), sock: '/hh/s' })
    expect(env.GH_TOKEN).toBe(e.fakeToken)
    expect(Object.keys(env)).not.toContain('TRINA_TOOL_TOKEN')
    expect(JSON.stringify(env)).not.toContain('REAL')
  })
})

describe('the token row and one run', () => {
  let A: CApp
  let svc: Integrations
  let rowId = ''
  const TOKEN = 'ghp_REALTOKENabcdefghijklmnopqrstuvwxyz12'
  const spawns: SpawnSpec[] = []
  beforeAll(async () => {
    A = await makeCApp('team-cli-run')
    svc = integrationsOf(A.ctx)
    // the tool as an admin adds it, without the real install (its own tests are team-cli-store.test.ts)
    addTool(A.ctx.db, { catalogId: 'gh', by: 'dana' })
    rowId = svc.createCliToolRow('dana', { toolId: 'gh', name: 'GitHub CLI', tokenEnv: 'GH_TOKEN', token: TOKEN, access: { everyone: false, groups: ['marketing'], users: [] } })
    A.ctx.db.query('UPDATE team_cli_tools SET integration_id = ? WHERE catalog_id = ?').run(rowId, 'gh')
    setInstalled(A.ctx.db, 'gh', { version: pins().gh!.version, sizeBytes: 1 })
  })
  afterAll(async () => { await A.close() })

  test('the row is no connection: no list, count, turn tool or manage action; mayUse says no to all', () => {
    const row = getRow(A.ctx.db, rowId)!
    for (const u of ['alice', 'bob', 'carol', 'dana']) {
      expect(mayUse(A.ctx.db, row, u)).toBe(false)
      expect(usable(A.ctx.db, u).map((r) => r.id)).not.toContain(rowId)
      expect(svc.list(viewer(u, u === 'dana' ? 'owner' : u === 'carol' ? 'admin' : 'member'), 'en').items.map((i) => i.id)).not.toContain(rowId)
    }
    expect(svc.listTeam(viewer('dana', 'owner'), 'en').map((i) => i.id)).not.toContain(rowId)
    expect(connectRows(A.ctx.db, 'dana', 'team').rows.map((r) => r.id)).not.toContain(rowId)
  })

  test('the access rule decides who may run it; its token is redacted for them only', () => {
    const row = getRow(A.ctx.db, rowId)!
    expect(mayUseCliTool(A.ctx.db, row, 'alice')).toBe(true) // marketing
    expect(mayUseCliTool(A.ctx.db, row, 'bob')).toBe(false)
    expect(svc.secretsFor('alice')).toContain(TOKEN)
    expect(svc.secretsFor('bob')).not.toContain(TOKEN)
    expect(svc.cliToken(rowId, 'GH_TOKEN')).toBe(TOKEN)
    // the token is sealed: not in the database's plain text
    const raw = A.ctx.db.query('SELECT * FROM integrations WHERE id = ?').get(rowId)
    expect(JSON.stringify(raw)).not.toContain(TOKEN)
  })

  function fakeSystem(play: (s: SpawnSpec, token: string) => { code: number; out: string }): SrtSystem {
    return {
      async spawn(s) {
        spawns.push(s)
        let resolve!: (v: { code: number | null; signal: string | null }) => void
        const exited = new Promise<{ code: number | null; signal: string | null }>((r) => { resolve = r })
        // srt-tool.mjs's side: take the token over the socket, then "run"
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
    } as SrtSystem
  }

  const runCtx = (system: SrtSystem): ToolRunContext => ({
    db: A.ctx.db, base: path.join(A.data, 'tc'), id: 'mycel', teamRoot: A.team, system, platform: 'linux-x64',
    token: (id, env) => svc.cliToken(id, env), timeoutMs: 5000,
  })

  test('a run: argv checked, token handed over the socket only, output cleaned, audited', async () => {
    const ctx = runCtx(fakeSystem((s, token) => ({ code: 0, out: `ok ${token} ${s.env.GH_TOKEN} ${Buffer.from(token).toString('base64')}\n` })))
    const pin = pins().gh!
    const bin = path.join(teamToolPaths(ctx.base).version('gh', pin.version), binOf(catalogEntry('gh')!, pin, 'linux-x64'))
    fs.mkdirSync(path.dirname(bin), { recursive: true }); fs.writeFileSync(bin, '#!/bin/sh\n', { mode: 0o755 })
    const r = await runTool(ctx, { userId: 'alice', tool: 'gh', args: ['pr', 'list', '-R', 'o/r'] })
    expect(r.ok).toBe(true)
    expect(r.stdout).toBe('ok •••• •••• ••••\n')
    const s = spawns.at(-1)!
    expect(s.tool).toBe(true)
    expect(s.command).toContain("'pr' 'list' '-R' 'o/r'")
    for (const v of [JSON.stringify(s.env), s.command, fs.existsSync(s.settingsFile) ? fs.readFileSync(s.settingsFile, 'utf8') : '']) expect(v).not.toContain(TOKEN)
    const settings = toolSettings(catalogEntry('gh')!, { base: ctx.base, teamRoot: A.team, installDir: '/i', home: '/h', work: '/w', tmp: '/t', host: '/hh' })
    expect(settings.network).toMatchObject({ strictAllowlist: true, allowedDomains: ['api.github.com', 'uploads.github.com'], requireHostMatch: true, ambiguousRequestTarget: 'refuse', refuseOpaqueTunnels: true })
    expect(settings.filesystem.denyRead).toEqual(expect.arrayContaining([ctx.base, A.team, '/hh']))
    // the run's folders are gone
    expect(fs.existsSync(path.join(ctx.base, 'devenv', 'tr'))).toBe(fs.existsSync(path.join(ctx.base, 'devenv', 'tr')) && fs.readdirSync(path.join(ctx.base, 'devenv', 'tr')).length === 0)
    const a = A.ctx.db.query("SELECT detail FROM audit_log WHERE action = 'team_cli.run' ORDER BY id DESC LIMIT 1").get() as { detail: string }
    expect(JSON.parse(a.detail)).toMatchObject({ sub: 'gh pr list', exit: 0 })
    expect(a.detail).not.toContain(TOKEN)
  })

  test('refused before a process starts: not allowed, not on the list, a guest-free check', async () => {
    const n = spawns.length
    const ctx = runCtx(fakeSystem(() => ({ code: 0, out: '' })))
    expect((await runTool(ctx, { userId: 'bob', tool: 'gh', args: ['pr', 'list', '-R', 'o/r'] })).refused).toMatch(/not available to you/)
    expect((await runTool(ctx, { userId: 'alice', tool: 'gh', args: ['api', 'user'] })).refused).toMatch(/not a subcommand/)
    expect((await runTool(ctx, { userId: 'alice', tool: 'vercel', args: ['ls'] })).refused).toMatch(/not set up/)
    expect((await runTool({ ...ctx, platform: null }, { userId: 'alice', tool: 'gh', args: ['auth', 'status'] })).refused).toMatch(/Linux/)
    expect(spawns.length).toBe(n)
  })

  test('hidden values cover the usual encodings', () => {
    const v = hiddenValues('secret-token-1', 'fake-token-000')
    expect(v).toEqual(expect.arrayContaining(['secret-token-1', Buffer.from('secret-token-1').toString('hex'), Buffer.from('secret-token-1').toString('base64url')]))
  })

  test('only an owner or admin adds a tool; remove takes the token row with it', async () => {
    await expect(addTeamTool(A.ctx.db, svc, { base: '/x', id: 'mycel', teamRoot: A.team, system: fakeSystem(() => ({ code: 0, out: '' })) }, { byUserId: 'alice', catalogId: 'gh', token: 't' })).rejects.toThrow(/owner or admin/)
    removeTeamTool(A.ctx.db, svc, path.join(A.data, 'tc'), { byUserId: 'dana', catalogId: 'gh' })
    expect(getRow(A.ctx.db, rowId)).toBeNull()
    expect(getTool(A.ctx.db, 'gh')).toBeNull()
    expect(A.ctx.db.query('SELECT count(*) AS n FROM integration_access WHERE integration_id = ?').get(rowId)).toEqual({ n: 0 })
  })
})
