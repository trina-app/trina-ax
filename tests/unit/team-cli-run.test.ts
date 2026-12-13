// Team CLI tools PR 2a (docs/AGENTS/plan/20261211-0010-team-cli-run.md): the gh subcommand and flag allowlist, the
// GraphQL read-only filter, the one-shot token handoff, the token row (no connection anywhere, redacted for the people
// who may run it), and one run with a fake srt system that plays srt-tool.mjs's side of the handoff.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import { checkArgv } from '../../server/src/devenv/team-cli/argv'
import { catalogEntry, pins, toolPolicy } from '../../server/src/devenv/team-cli/catalog'
import { handoffKey, sendToken } from '../../server/src/devenv/team-cli/handoff'
import { binOf, teamToolPaths } from '../../server/src/devenv/team-cli/install'
import { cleanOutput, hide, hiddenValues, runTool, toolEnv, toolSettings, type ToolRunContext } from '../../server/src/devenv/team-cli/run'
import { addTeamTool, removeTeamTool } from '../../server/src/devenv/team-cli/service'
import { addTool, getTool, setInstalled } from '../../server/src/devenv/team-cli/store'
import { integrationsOf, type Integrations } from '../../server/src/integrations/connections/service'
import { getRow, mayUse, mayUseCliTool, usable } from '../../server/src/integrations/connections/store'
import { connectRows } from '../../server/src/chat/connect-service'
import type { SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'
import { makeCApp, type CApp } from '../lib/c-app'
// @ts-expect-error a plain .mjs module (installed next to srt's cli.js); bun imports it
import { filterFor, graphqlKinds, graphqlReadOnly, takeToken } from '../../scripts/dev-env/srt/srt-tool.mjs'

// team tools run only while the team's dev environment is in force (run.ts teamToolsOn): the server's flag here, the
// team's default setting (on)
process.env.MYCEL_DEV_ENV = '1'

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
  test('a value may start with a dash where the tool reads the next word as the value (gh, supabase), not in wrangler', () => {
    for (const a of [['issue', 'list', '-R', 'o/r', '--search', '-label:bug'], ['issue', 'list', '-R', 'o/r', '-S', '-label:bug'], ['issue', 'list', '-R', 'o/r', '-S-label:bug'], ['pr', 'list', '-R', 'o/r', '--search=-label:bug']])
      expect(ok(a).ok, a.join(' ')).toBe(true)
    expect(checkArgv('supabase', ['functions', 'list', '--project-ref', '-r']).ok).toBe(true)
    expect(checkArgv('wrangler', ['versions', 'list', '--name', '-x']).ok).toBe(false)
    expect(checkArgv('wrangler', ['versions', 'list', '--name=-x']).ok).toBe(true)
    // a missing value and a path are still refused
    expect(ok(['issue', 'list', '-R', 'o/r', '--search']).ok).toBe(false)
    expect(ok(['issue', 'list', '-R', '/etc/passwd']).ok).toBe(false)
    expect(ok(['issue', 'list', '-R', 'o/r', '--search', 'https://evil.example/']).ok).toBe(false)
  })
  test('everything else is refused before a process starts', () => {
    for (const a of [['api', 'user'], ['alias', 'set', 'x', '!sh'], ['extension', 'install', 'x/y'], ['gist', 'create', '/proc/self/environ'], ['pr', 'create', '-R', 'o/r'],
      ['pr', 'list', '--jq', '.[]'], ['pr', 'list', '-q', '.'], ['pr', 'list', '--template', '{{.}}'], ['pr', 'view', '--web'], ['run', 'view', '1', '--log'], ['run', 'view', '1', '--log-failed'],
      ['auth', 'status', '-t'], ['auth', 'status', '--show-token'], ['auth', 'token'], ['workflow', 'run', 'x'], ['pr', 'list', '-R'], ['pr', 'list', '--repo'], ['issue', 'list', '-R', 'o/r', '--search'],
      ['pr', 'view', '/etc/passwd'], ['pr', 'view', '1', '2'], ['pr', 'list', '-R', 'https://evil.example/x'], ['repo', 'view', '--', '../x'], ['pr', 'list', '-Rx', 'y'], ['pr', 'list\n'], ['--repo', 'o/r', 'pr', 'list']]) {
      expect(ok(a).ok, a.join(' ')).toBe(false)
    }
  })
})

describe('wrangler and supabase: read-only in v1', () => {
  test('their read subcommands pass, everything that changes or reveals values does not', () => {
    for (const a of [['whoami'], ['versions', 'list', '--name', 'site'], ['kv', 'key', 'list', '--namespace-id', 'abc'], ['d1', 'info', 'db']]) expect(checkArgv('wrangler', a).ok, a.join(' ')).toBe(true)
    for (const a of [['deploy'], ['deployments', 'list', '--name', 'site'], ['versions', 'view', 'v', '--name', 'site'], ['secret', 'put', 'X'], ['kv', 'key', 'get', 'k'], ['d1', 'execute', 'db'], ['login'], ['tail', 'x'], ['dev']]) expect(checkArgv('wrangler', a).ok, a.join(' ')).toBe(false)
    for (const a of [['projects', 'list'], ['functions', 'list', '--project-ref', 'r'], ['gen', 'types', 'typescript', '--project-id', 'r']]) expect(checkArgv('supabase', a).ok, a.join(' ')).toBe(true)
    for (const a of [['secrets', 'list'], ['db', 'push'], ['functions', 'deploy'], ['login'], ['projects', 'api-keys']]) expect(checkArgv('supabase', a).ok, a.join(' ')).toBe(false)
  })
  test('vercel: its reads pass; deploys, logs, env and a path or token do not', () => {
    for (const a of [['whoami'], ['ls'], ['list', 'site', '--environment', 'production', '--status', 'READY,ERROR'], ['ls', '--all', '--json', '-n', '5'], ['ls', '--meta', 'k=v', '--scope', 'acme'], ['inspect', 'site-abc123.vercel.app'], ['teams', 'ls'], ['teams', 'list', '--next', '1'], ['project', 'ls'], ['project', 'list', '-q', 'site'], ['domains', 'ls', '--json'], ['ls', '-S', 'acme']]) expect(checkArgv('vercel', a).ok, a.join(' ')).toBe(true)
    for (const a of [['deploy'], ['--prod'], ['build'], ['dev'], ['logs', 'x'], ['inspect', 'x', '--logs'], ['inspect', 'x', '--json'], ['project', 'ls', '--json'], ['env', 'ls'], ['env', 'pull'], ['promote', 'x'], ['rm', 'x'], ['alias', 'set', 'a', 'b'], ['ls', '--token', 'x'], ['ls', '--cwd', '/tmp'], ['ls', '-A', 'x'], ['ls', '--debug'], ['inspect', 'https://x.vercel.app'], ['ls', 'a', 'b'], ['login'], ['inspect', 'x', '--wait'], ['inspect', 'x', '--timeout', '9m'], ['project', 'ls', '--format', 'json'], ['ls', '--format', 'json'], ['inspect', 'x', '--format', 'json'], ['project', 'inspect', 'p'], ['teams', 'switch', 't'], ['ls', '--scope', '-x']]) expect(checkArgv('vercel', a).ok, a.join(' ')).toBe(false)
  })
  test('their HTTP lists only read', () => {
    const at = (id: string, m: string, p: string) => filterFor(toolPolicy(catalogEntry(id)!), 'T', () => {})(new Request(`https://${catalogEntry(id)!.injectHosts[0]}${p}`, { method: m, ...(m === 'GET' ? {} : { body: '{}' }) }), { target: { host: catalogEntry(id)!.injectHosts[0], port: 443 }, requestTarget: p, scheme: 'https' })
    return Promise.all([
      at('wrangler', 'GET', '/client/v4/accounts/a/workers/scripts').then((d: { action: string }) => expect(d.action).toBe('allow')),
      at('wrangler', 'PUT', '/client/v4/accounts/a/workers/scripts/s').then((d: { action: string }) => expect(d.action).toBe('deny')),
      // KV: namespaces and key names, never a value; Worker settings and version details carry plain-text bindings
      at('wrangler', 'GET', '/client/v4/accounts/a/storage/kv/namespaces').then((d: { action: string }) => expect(d.action).toBe('allow')),
      at('wrangler', 'GET', '/client/v4/accounts/a/storage/kv/namespaces/n/keys').then((d: { action: string }) => expect(d.action).toBe('allow')),
      at('wrangler', 'GET', '/client/v4/accounts/a/storage/kv/namespaces/n/values/k').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('wrangler', 'GET', '/client/v4/accounts/a/storage/kv/namespaces/n/bulk/get').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('wrangler', 'GET', '/client/v4/accounts/a/workers/scripts/s/settings').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('wrangler', 'GET', '/client/v4/accounts/a/workers/scripts/s/versions/v').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('wrangler', 'GET', '/client/v4/accounts/a/workers/services/s/environments/production/settings').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('wrangler', 'GET', '/client/v4/accounts/a/workers/scripts/s/content').then((d: { action: string }) => expect(d.action).toBe('deny')),
      at('wrangler', 'GET', '/client/v4/accounts/a/pages/projects/p').then((d: { action: string }) => expect(d.action).toBe('deny')),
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
  const JSON_TYPE = { 'content-type': 'application/json; charset=utf-8' }
  const post = (t: string, body: string, headers: Record<string, string> = JSON_TYPE) => new Request(`https://api.github.com${t}`, { method: 'POST', body, headers })
  const at = (t: string) => ({ target: { host: 'api.github.com', port: 443 }, requestTarget: t, scheme: 'https' })
  const MUTATION = '{"query":"mutation { createIssue(input: {}) { issue { id } } }"}', QUERY = '{"query":"query { viewer { login } }"}'
  test('the filter: a mutation to /graphql gets 403 and no header; a query gets the real header', async () => {
    const f = filterFor(toolPolicy(catalogEntry('gh')!), 'REAL', () => {})
    const q = await f(post('/graphql', QUERY), at('/graphql'))
    expect(q.setHeaders).toEqual([['authorization', 'Bearer REAL']])
    const m = await f(post('/graphql', MUTATION), at('/graphql'))
    expect(m).toMatchObject({ action: 'deny', status: 403 })
    const big = await f(post('/graphql', JSON.stringify({ query: `query { a${' '.repeat(300_000)} }` })), at('/graphql'))
    expect(big.action).toBe('deny')
    // v1 gh only reads: no REST write gets the header
    const w = await f(post('/repos/o/r/issues', '{}'), at('/repos/o/r/issues'))
    expect(w.action).toBe('deny')
  })
  test('every spelling of the endpoint gets the body check; a query string, another body type or an encoding is refused', async () => {
    const f = filterFor(toolPolicy(catalogEntry('gh')!), 'REAL', () => {})
    for (const t of ['/graphql/', '/GraphQL', '/graphql.json']) expect((await f(post(t, MUTATION), at(t))).action, t).toBe('deny')
    expect((await f(post('/graphql/', QUERY), at('/graphql/'))).action).toBe('allow')
    for (const t of ['/graphql?query=mutation%7Ba%7D', '/graphql?', '/graphql/?x=1']) expect((await f(post(t, QUERY), at(t))).action, t).toBe('deny')
    for (const h of [{} as Record<string, string>, { 'content-type': 'application/graphql' }, { 'content-type': 'text/plain' }, { ...JSON_TYPE, 'content-encoding': 'gzip' }, { ...JSON_TYPE, 'content-encoding': 'identity' }])
      expect((await f(post('/graphql', QUERY, h), at('/graphql'))).action, JSON.stringify(h)).toBe('deny')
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
    // the server's side with another run's key: the listener's proof does not match, nothing is sent
    const sock = path.join(dir, 's2'), k = handoffKey()
    const got = takeToken(sock, k.sha256, 5000)
    await expect(sendToken(sock, handoffKey().key, 'tok', { ms: 5000 })).rejects.toThrow(/not the run's/)
    await expect(got).rejects.toThrow(/closed before the token/)
    expect(fs.existsSync(sock)).toBe(false)
    // a client that gets past the hello but sends a wrong key: refused by the listener
    const s5 = path.join(dir, 's5'), k5 = handoffKey()
    const got5 = takeToken(s5, k5.sha256, 5000)
    while (!fs.existsSync(s5)) await Bun.sleep(20)
    const c = net.createConnection(s5)
    c.on('data', () => c.write(`${handoffKey().key}\n{"token":"tok"}\n`))
    c.on('error', () => {})
    c.write(`hello ${'a'.repeat(64)}\n`)
    await expect(got5).rejects.toThrow(/wrong key/)
    c.destroy()
  })
  test('the listener is checked before the token leaves: its owner and its proof', async () => {
    // a socket of another account: refused before connecting
    const s3 = path.join(dir, 's3'), k3 = handoffKey()
    const got3 = takeToken(s3, k3.sha256, 3000)
    await expect(sendToken(s3, k3.key, 'tok', { ms: 3000, owners: [process.getuid!() + 1] })).rejects.toThrow(/another account/)
    await expect(got3).rejects.toThrow()
    // an impostor at the path that does not hold the key's hash: its proof is wrong, the token never goes
    const s4 = path.join(dir, 's4'), k4 = handoffKey()
    let heard = ''
    const srv = net.createServer((c) => { c.on('data', (d) => { heard += d.toString(); if (!heard.includes('proof-sent')) { c.write(`proof ${'0'.repeat(64)}\n`); heard += 'proof-sent' } }) })
    await new Promise<void>((r) => srv.listen(s4, r))
    await expect(sendToken(s4, k4.key, 'tok-secret', { ms: 3000 })).rejects.toThrow(/not the run's/)
    srv.close()
    expect(heard).not.toContain('tok-secret')
    expect(heard).not.toContain(k4.key)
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

  test('an access rule names only groups and people that exist', () => {
    expect(() => svc.createCliToolRow('dana', { toolId: 'gh', name: 'GitHub CLI', tokenEnv: 'GH_TOKEN', token: 'x', access: { everyone: false, groups: ['no-such-group'], users: [] } })).toThrow()
    expect(() => svc.createCliToolRow('dana', { toolId: 'gh', name: 'GitHub CLI', tokenEnv: 'GH_TOKEN', token: 'x', access: { everyone: false, groups: [], users: ['nobody'] } })).toThrow()
    expect((A.ctx.db.query("SELECT count(*) AS n FROM integrations WHERE local_app LIKE '%\"cli\"%'").get() as { n: number }).n).toBe(1)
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
    expect(settings.network).toMatchObject({ strictAllowlist: true, allowedDomains: ['api.github.com'], requireHostMatch: true, ambiguousRequestTarget: 'refuse', refuseOpaqueTunnels: true })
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

  test('output is plain text: no ANSI escapes, no Node warnings, no proxy notice; the token is hidden even inside colours', () => {
    const raw = '\x1b[33m▲ \x1b[43;33m[\x1b[43;30mWARNING\x1b[43;33m]\x1b[0m \x1b[1mProxy environment variables detected. We\'ll use your proxy for fetch requests.\x1b[0m\n\n'
      + '(node:12) [UNDICI-EHPA] Warning: EnvHttpProxyAgent is experimental, expect them to change at any time.\n(Use `node --trace-warnings ...` to show where the warning was created)\n'
      + '\x1b]8;;https://dash.cloudflare.com\x07link\x1b]8;;\x07 \x1b[1m⛅️ wrangler\x1b[0m 4.1\r\nToken: \x1b[32mSECRETTOKEN123\x1b[0m\n'
    const out = hide(cleanOutput(raw), hiddenValues('SECRETTOKEN123', 'fake-token-000'))
    expect(out).toBe('link ⛅️ wrangler 4.1\nToken: ••••\n')
    expect(out).not.toContain('\x1b')
    // a tool's own words that only mention a warning stay
    expect(cleanOutput('Warning: 2 pull requests are drafts\n')).toBe('Warning: 2 pull requests are drafts\n')
  })

  test('the tool environment asks for no colours and no Node warnings', () => {
    const env = toolEnv(catalogEntry('wrangler')!, { binDir: '/b', home: '/h', tmp: '/t', host: '/hh', keySha256: 'k', sock: '/s' })
    expect(env).toMatchObject({ NODE_NO_WARNINGS: '1', FORCE_COLOR: '0', NO_COLOR: '1' })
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
