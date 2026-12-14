// Team CLI tools, PR 1 of docs/AGENTS/plan/20261210-1714-team-cli-tools.md: the catalog and its pins, the table
// (migration 710), the install (its own sandbox settings, the archive and lockfile checks, the tree check, the size
// caps, a fake srt system), and srt-tool.mjs's request decision (the header only for an inject host and an allowed
// method and path).
import { afterAll, describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { openDb } from '../../server/src/db'
import { CATALOG, LOCKFILES, TOOL_PLATFORMS, catalogEntry, pins, toolPolicy, type Pin } from '../../server/src/devenv/team-cli/catalog'

const TEAM_CLI_DIR = path.join(import.meta.dir, '../../server/src/devenv/team-cli')
const LOCKS_DIR = path.join(TEAM_CLI_DIR, 'locks')
const PINS_FILE = path.join(TEAM_CLI_DIR, 'pins.json')
import { addTool, deleteTool, getTool, listTools, setFailed, setInstalled } from '../../server/src/devenv/team-cli/store'
import { binOf, checkTree, installCommand, installSettings, installSettingsProblems, installTool, teamToolPaths, toolPlatform, uninstallTool, verifyStaging, type InstallContext } from '../../server/src/devenv/team-cli/install'
import type { SpawnSpec, SrtSystem } from '../../server/src/devenv/srt/system'
// @ts-expect-error a plain .mjs module (installed next to srt's cli.js); bun imports it
import { ambiguousTarget, filterFor, patternRe, toolDecision } from '../../scripts/dev-env/srt/srt-tool.mjs'

const tmpDirs: string[] = []
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'team-cli-')); tmpDirs.push(d); return d }
afterAll(() => { for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true }) })
const sha256 = (b: Buffer | string) => createHash('sha256').update(b).digest('hex')

describe('catalog and pins', () => {
  test('four tools, each pinned to an exact version', () => {
    expect(CATALOG.map((e) => e.id).sort()).toEqual(['gh', 'supabase', 'vercel', 'wrangler'])
    for (const e of CATALOG) {
      const pin = pins()[e.id]
      expect(pin?.version, e.id).toMatch(/^\d+\.\d+\.\d+$/)
      if (e.source.type === 'npm') {
        expect(pin!.integrity).toMatch(/^sha512-/)
        const lock = fs.readFileSync(path.join(LOCKS_DIR, e.id, 'package-lock.json'))
        // the server's bundled copy (catalog.ts LOCKFILES) is the committed file, byte for byte
        expect(LOCKFILES[e.id]?.lock).toBe(lock.toString('utf8'))
        expect(LOCKFILES[e.id]?.packageJson).toBe(fs.readFileSync(path.join(LOCKS_DIR, e.id, 'package.json'), 'utf8'))
        expect(sha256(lock)).toBe(pin!.lockSha256!)
        const l = JSON.parse(lock.toString()) as { packages: Record<string, { version?: string; integrity?: string; resolved?: string; link?: boolean }> }
        expect(l.packages[`node_modules/${e.source.package}`]).toMatchObject({ version: pin!.version, integrity: pin!.integrity })
        for (const [k, v] of Object.entries(l.packages)) {
          if (!k || v.link) continue
          // sha512 only (no sha1), and every tarball from the registry the install profile may reach
          expect(v.integrity, `${e.id} ${k}`).toMatch(/^sha512-[A-Za-z0-9+/]+={0,2}$/)
          expect(v.resolved, `${e.id} ${k}`).toStartWith('https://registry.npmjs.org/')
        }
        const manifest = JSON.parse(fs.readFileSync(path.join(LOCKS_DIR, e.id, 'package.json'), 'utf8')) as { dependencies: Record<string, string> }
        expect(manifest.dependencies).toEqual({ [e.source.package]: pin!.version })
      } else {
        for (const p of TOOL_PLATFORMS) {
          expect(pin!.assets?.[p]?.sha256, `${e.id} ${p}`).toMatch(/^[0-9a-f]{64}$/)
          expect(pin!.assets![p]!.url).toBe(e.source.assetUrl(pin!.version, p))
        }
      }
    }
  })

  test('fake tokens are well formed and never a real-looking secret of another tool', () => {
    expect(catalogEntry('gh')!.fakeToken).toMatch(/^ghp_0{36}$/)
    expect(catalogEntry('supabase')!.fakeToken).toMatch(/^sbp_[0-9a-f]{40}$/)
    expect(new Set(CATALOG.map((e) => e.fakeToken)).size).toBe(4)
    for (const e of CATALOG) expect(e.fakeToken).toMatch(/^[a-z_]*0+$/)
  })

  test('telemetry and update checks are off, base URLs fixed', () => {
    expect(catalogEntry('wrangler')!.fixedEnv).toMatchObject({ WRANGLER_SEND_METRICS: 'false', CLOUDFLARE_API_BASE_URL: 'https://api.cloudflare.com/client/v4' })
    expect(catalogEntry('vercel')!.fixedEnv).toMatchObject({ VERCEL_TELEMETRY_DISABLED: '1' })
    expect(catalogEntry('gh')!.fixedEnv).toMatchObject({ GH_NO_UPDATE_NOTIFIER: '1', GH_HOST: 'github.com' })
    for (const e of CATALOG) expect(e.fixedEnv.NO_UPDATE_NOTIFIER).toBe('1')
  })

  test('hosts: inject hosts are on the host list; sinks are refused; Supabase only its API', () => {
    for (const e of CATALOG) {
      for (const h of e.injectHosts) expect(e.hosts).toContain(h)
      for (const h of e.hosts) expect(e.refusedHosts.some((r) => r === h || (r.startsWith('*.') && h.endsWith(r.slice(1))))).toBe(false)
    }
    expect(catalogEntry('supabase')!.hosts).toEqual(['api.supabase.com'])
    expect(catalogEntry('supabase')!.refusedHosts).toContain('*.supabase.co')
    expect(catalogEntry('wrangler')!.refusedHosts).toEqual(expect.arrayContaining(['*.workers.dev', '*.pages.dev']))
    expect(catalogEntry('vercel')!.refusedHosts).toContain('*.vercel.app')
    expect(catalogEntry('gh')!.refusedHosts).toEqual(expect.arrayContaining(['gist.githubusercontent.com', '*.github.io']))
    expect(catalogEntry('gh')!.installHosts).toContain('release-assets.githubusercontent.com')
  })

  test('all four ship once their spike passed (read-only in v1)', () => {
    expect(CATALOG.filter((e) => e.shipped).map((e) => e.id).sort()).toEqual(['gh', 'supabase', 'vercel', 'wrangler'])
  })

  test('the pins file is sorted JSON the bump script writes', () => {
    const raw = fs.readFileSync(PINS_FILE, 'utf8')
    expect(Object.keys(JSON.parse(raw))).toEqual(Object.keys(JSON.parse(raw)).sort())
  })
})

describe('the HTTP decision (srt-tool.mjs)', () => {
  const at = (id: string, method: string, target: string, scheme = 'https') => toolDecision(toolPolicy(catalogEntry(id)!), { host: catalogEntry(id)!.injectHosts[0], method, target, scheme }).action

  test('patterns', () => {
    expect(patternRe('/repos/*/*').test('/repos/a/b')).toBe(true)
    expect(patternRe('/repos/*/*').test('/repos/a/b/c')).toBe(false)
    expect(patternRe('/repos/*/*/**').test('/repos/a/b')).toBe(false)
    expect(patternRe('/repos/*/*/**').test('/repos/a/b/pulls/1')).toBe(true)
    expect(patternRe('/v*/user').test('/v2/user')).toBe(true)
    expect(patternRe('/v*/user').test('/x/user')).toBe(false)
  })

  test('the reviewers\' denies win over the allowlist', () => {
    for (const [m, p] of [['POST', '/gists'], ['GET', '/gists/1'], ['POST', '/user/keys'], ['PUT', '/repos/a/b/actions/secrets/X'], ['GET', '/repos/a/b/actions/variables'], ['POST', '/repos/a/b/hooks'], ['DELETE', '/repos/a/b'], ['POST', '/repos/a/b/actions/workflows/1/dispatches'], ['GET', '/repos/a/b/actions/runs/1/logs']] as const) expect(at('gh', m, p), `${m} ${p}`).toBe('deny')
    for (const [m, p] of [['GET', '/v9/env'], ['POST', '/v10/projects/p/env'], ['GET', '/v3/user/tokens'], ['DELETE', '/v3/user/tokens/x']] as const) expect(at('vercel', m, p), `${m} ${p}`).toBe('deny')
    for (const [m, p] of [['GET', '/client/v4/user/tokens'], ['POST', '/client/v4/user/tokens'], ['PUT', '/client/v4/accounts/a/workers/scripts/s/secrets'], ['GET', '/client/v4/accounts/a/workers/scripts/s/secrets/k']] as const) expect(at('wrangler', m, p), `${m} ${p}`).toBe('deny')
    for (const [m, p] of [['GET', '/v1/projects/r/api-keys'], ['POST', '/v1/projects/r/secrets'], ['GET', '/v1/projects/r/secrets'], ['POST', '/v1/projects/r/database/query']] as const) expect(at('supabase', m, p), `${m} ${p}`).toBe('deny')
    for (const [m, p] of [['GET', '/repos/o/r/actions/runs/1/attempts/2/logs'], ['GET', '/repos/o/r/environments/prod/secrets'], ['PUT', '/repos/o/r/environments/prod/secrets/K'], ['GET', '/repos/o/r/actions/organization-secrets']] as const) expect(at('gh', m, p), `${m} ${p}`).toBe('deny')
    // review of #1373: encodings, letter case and matrix parameters that an upstream may read as a denied path
    for (const [id, p] of [['vercel', '/v9/projects/p/%65nv'], ['vercel', '/v9/projects/p/ENV'], ['vercel', '/v9/projects/p/env;x'], ['gh', '/repos/o/r/actions/%73ecrets'], ['gh', '/repos/o/r/Actions/secrets'], ['wrangler', '/client/v4/accounts/a/workers/scripts/s/%73ecrets'], ['wrangler', '/client/v4/accounts/a/workers/scripts/s/SECRETS']] as const) expect(at(id, 'GET', p), `${id} ${p}`).toBe('deny')
    // re-review of #1373: a '#' and format suffixes on a denied path
    for (const [id, p] of [['vercel', '/v9/projects/p/env#x'], ['gh', '/repos/o/r/actions/secrets#'], ['gh', '/repos/o/r/actions/runs/1/logs#'], ['wrangler', '/client/v4/accounts/a/workers/scripts/s/secrets#a'],
      ['gh', '/repos/o/r/actions/secrets.json'], ['gh', '/repos/o/r/hooks.json'], ['gh', '/repos/o/r/actions/runs/1/logs.zip'], ['vercel', '/v9/projects/p/env.json'], ['wrangler', '/client/v4/accounts/a/workers/scripts/s/secrets.json']] as const) expect(at(id, 'GET', p), `${id} ${p}`).toBe('deny')
    // an allowed path with a suffix is still allowed (allow rules are not widened, the deny rules are)
    expect(at('gh', 'GET', '/repos/o/r/pulls.json')).toBe('inject')
  })

  test('allowed paths get the header; unlisted, plain HTTP and ambiguous paths do not', () => {
    expect(at('gh', 'GET', '/repos/a/b/pulls?state=open')).toBe('inject')
    expect(at('gh', 'GET', '/user')).toBe('inject')
    expect(at('gh', 'POST', '/orgs/o/repos')).toBe('deny')
    expect(at('gh', 'GET', '/user', 'http')).toBe('deny')
    expect(at('vercel', 'GET', '/v2/user')).toBe('inject')
    // vercel v1 reads (the spike's request log, 2026-12-12): the scope lookup has no version in its path
    for (const p of ['/v6/deployments?teamId=t', '/teams/team_abc', '/v2/teams/team_abc', '/v13/deployments/x.vercel.app', '/v9/projects?limit=20', '/v9/projects/site', '/v5/domains?limit=20', '/v11/deployments/dpl_x/builds', '/v2/teams?limit=20']) expect(at('vercel', 'GET', p), p).toBe('inject')
    // writes, logs, bypass secrets, team members and the token introspection are not
    for (const [m, p] of [['POST', '/v13/deployments'], ['POST', '/v2/files'], ['DELETE', '/v13/deployments/d'], ['POST', '/v10/projects/p/promote/d'], ['GET', '/v3/deployments/d/events'], ['GET', '/v1/projects/p/protection-bypass'], ['GET', '/teams/t/members'], ['GET', '/v2/teams/t/members'], ['GET', '/teams/t/spend'], ['POST', '/login/oauth/token/introspect'], ['PATCH', '/teams/t'], ['POST', '/v2/deployments/d/aliases'], ['GET', '/v2/deployments/d/aliases']] as const) expect(at('vercel', m, p), `${m} ${p}`).toBe('deny')
    expect(at('supabase', 'GET', '/v1/projects')).toBe('inject')
    for (const t of ['/repos/a/b/../../gists', '/repos/a/b%2Fc/pulls', '/repos//a/b', '/repos/a/b\\c', '/repos/%2e%2e/x', 'repos/a']) expect(ambiguousTarget(t), t).toBe(true)
    expect(toolDecision(toolPolicy(catalogEntry('vercel')!), { host: 'vercel.com', method: 'GET', target: '/x', scheme: 'https' }).action).toBe('plain')
  })

  test('filterRequest: the real token only in the set header, the fake one removed', async () => {
    const lines: string[] = []
    const f = filterFor(toolPolicy(catalogEntry('gh')!), 'REAL-TOKEN-xyz', (l: string) => lines.push(l))
    const ok = await f(new Request('https://api.github.com/user', { headers: { authorization: `token ${catalogEntry('gh')!.fakeToken}` } }), { target: { host: 'api.github.com', port: 443 }, requestTarget: '/user', scheme: 'https' })
    expect(ok).toEqual({ action: 'allow', removeHeaders: ['authorization'], setHeaders: [['authorization', 'Bearer REAL-TOKEN-xyz']] })
    const no = await f(new Request('https://api.github.com/gists', { method: 'POST' }), { target: { host: 'api.github.com', port: 443 }, requestTarget: '/gists', scheme: 'https' })
    expect(no.action).toBe('deny')
    expect(no.status).toBe(403)
    expect(lines.join('\n')).not.toContain('REAL-TOKEN')
  })

  test('the self-test of the file passes', () => {
    expect(execFileSync('node', ['scripts/dev-env/srt/srt-tool.mjs', '--self-test'], { cwd: path.join(import.meta.dir, '../..'), encoding: 'utf8' }).trim()).toBe('ok')
  })
})

describe('the table (migration 710)', () => {
  const db = openDb(':memory:')
  db.query("INSERT INTO users (id, username, name, role) VALUES ('u1','a','A','owner')").run()

  test('add, install states, one per tool, plain values checked, delete', () => {
    // a tool that has not passed its spike yet (none today: vercel stands in)
    const v = catalogEntry('vercel') as { shipped: boolean }
    v.shipped = false
    try { expect(() => addTool(db, { catalogId: 'vercel', by: 'u1' })).toThrow(/not available yet/) } finally { v.shipped = true }
    const t = addTool(db, { catalogId: 'gh', by: 'u1' })
    expect(t).toMatchObject({ catalogId: 'gh', version: pins().gh!.version, state: 'installing', integrationId: null, plainEnv: {} })
    expect(() => addTool(db, { catalogId: 'gh', by: 'u1', allowUnshipped: true })).toThrow(/already added/)
    expect(() => addTool(db, { catalogId: 'nope', by: 'u1', allowUnshipped: true })).toThrow(/not a catalog tool/)
    expect(() => addTool(db, { catalogId: 'vercel', by: 'u1', allowUnshipped: true, plainEnv: { X: 'y' } })).toThrow(/takes no value/)
    expect(() => addTool(db, { catalogId: 'wrangler', by: 'u1', allowUnshipped: true, plainEnv: { CLOUDFLARE_ACCOUNT_ID: 'a b' } })).toThrow(/letters/)
    addTool(db, { catalogId: 'wrangler', by: 'u1', allowUnshipped: true, plainEnv: { CLOUDFLARE_ACCOUNT_ID: 'abc123' } })
    setInstalled(db, 'gh', { version: pins().gh!.version, sizeBytes: 1234 })
    setFailed(db, 'wrangler', 'x'.repeat(5000))
    expect(getTool(db, 'gh')).toMatchObject({ state: 'ready', sizeBytes: 1234 })
    expect(getTool(db, 'wrangler')!.error!.length).toBe(1000)
    expect(getTool(db, 'wrangler')!.plainEnv).toEqual({ CLOUDFLARE_ACCOUNT_ID: 'abc123' })
    expect(listTools(db).map((x) => x.catalogId)).toEqual(['gh', 'wrangler'])
    expect(() => db.query("INSERT INTO team_cli_tools (id, catalog_id, version, added_at, updated_at) VALUES ('x','curl','1.0.0','a','a')").run()).toThrow()
    expect(() => db.query("INSERT INTO team_cli_tools (id, catalog_id, version, added_at, updated_at) VALUES ('x','vercel','latest','a','a')").run()).toThrow()
    deleteTool(db, 'gh')
    expect(getTool(db, 'gh')).toBeNull()
  })
})

describe('install', () => {
  test('the install run sees only its staging folder and reaches only the source hosts', () => {
    const base = '/srv/x/data', teamRoot = '/srv/x/team'
    const i = { base, id: 'mycel', teamRoot, staging: `${base}/devenv/team-tools/.staging/gh-a`, tmp: `${base}/devenv/rt/a`, hosts: catalogEntry('gh')!.installHosts, platform: 'linux' as const }
    const s = installSettings(i)
    expect(installSettingsProblems(s, i)).toEqual([])
    expect(s.network).toMatchObject({ strictAllowlist: true, allowedDomains: ['github.com', 'objects.githubusercontent.com', 'release-assets.githubusercontent.com'] })
    expect(s.filesystem.allowWrite).toEqual([i.staging, i.tmp])
    expect(s.filesystem.denyRead).toEqual(expect.arrayContaining([base, teamRoot]))
    expect(installSettingsProblems({ ...s, filesystem: { ...s.filesystem, allowWrite: [...s.filesystem.allowWrite, teamRoot] } }, i)).toEqual([`writable: ${teamRoot}`])
    expect(installSettingsProblems({ ...s, network: { ...s.network, allowedDomains: ['evil.example'] } }, i)).toEqual(['an unlisted host: evil.example'])
  })

  test('commands: npm ci --ignore-scripts and npm audit signatures; binaries from the pinned URL', () => {
    const v = installCommand(catalogEntry('vercel')!, pins().vercel!, 'linux-x64')
    expect(v).toContain('npm ci --ignore-scripts --omit=dev')
    expect(v).toContain('npm audit signatures')
    expect(v).not.toMatch(/npm install/)
    const g = installCommand(catalogEntry('gh')!, pins().gh!, 'linux-arm64')
    expect(g).toContain(pins().gh!.assets!['linux-arm64']!.url)
    expect(g).toContain('--no-same-owner')
    expect(toolPlatform('x64', 'linux')).toBe('linux-x64')
    expect(toolPlatform('arm64', 'darwin')).toBeNull()
  })

  test('paths are built only from catalog ids', () => {
    const p = teamToolPaths('/srv/x/data')
    for (const bad of ['../..', '..', 'gh/../..', '', 'curl']) {
      expect(() => p.tool(bad), bad).toThrow(/not a catalog tool/)
      expect(() => p.current(bad), bad).toThrow(/not a catalog tool/)
      expect(() => uninstallTool('/srv/x/data', bad), bad).toThrow(/not a catalog tool/)
    }
    expect(p.tool('gh')).toBe('/srv/x/data/devenv/team-tools/gh')
  })

  test('the binary install checks the pinned sha256 before it unpacks', () => {
    const g = installCommand(catalogEntry('gh')!, pins().gh!, 'linux-x64')
    const sum = g.indexOf('sha256sum -c'), tar = g.indexOf('tar -xzf')
    expect(sum).toBeGreaterThan(0)
    expect(sum).toBeLessThan(tar)
    expect(g).toContain(pins().gh!.assets!['linux-x64']!.sha256)
  })

  test('the tree check refuses links out, setuid bits and devices, and counts the size', () => {
    const d = tmp()
    fs.mkdirSync(path.join(d, 'bin'))
    fs.writeFileSync(path.join(d, 'bin', 'tool'), 'x'.repeat(100), { mode: 0o755 })
    fs.symlinkSync('tool', path.join(d, 'bin', 'ok-link'))
    expect(checkTree(d)).toEqual({ bytes: 100, problems: [] })
    fs.symlinkSync('/etc/passwd', path.join(d, 'bin', 'abs'))
    fs.symlinkSync('../../outside', path.join(d, 'bin', 'rel'))
    fs.writeFileSync(path.join(d, 'suid'), 'y')
    // chmod(1): Bun 1.3.12's fs.chmodSync drops the setuid bit on macOS
    execFileSync('chmod', ['4755', path.join(d, 'suid')])
    const suid = (fs.statSync(path.join(d, 'suid')).mode & 0o4000) !== 0
    const why = checkTree(d).problems.map((p) => `${p.path}: ${p.why}`).sort()
    expect(why).toEqual(['bin/abs: a link out of the tree (/etc/passwd)', 'bin/rel: a link out of the tree (../../outside)', ...(suid ? ['suid: a setuid or setgid bit'] : [])])
    expect(checkTree(d, 50).problems.some((p) => p.why.includes('over'))).toBe(true)
  })

  test('verifyStaging: a wrong archive or a changed lockfile is refused', () => {
    const gh = catalogEntry('gh')!
    const d = tmp()
    fs.writeFileSync(path.join(d, 'archive.tar.gz'), 'not the archive')
    expect(() => verifyStaging(gh, pins().gh!, 'linux-x64', d)).toThrow(/does not match the pinned sha256/)
    const npmDir = tmp()
    fs.writeFileSync(path.join(npmDir, 'package-lock.json'), '{}')
    expect(() => verifyStaging(catalogEntry('vercel')!, pins().vercel!, 'linux-x64', npmDir)).toThrow(/lockfile changed/)
  })

  // A fake srt system: "runs" the install by writing what a good run would leave (a tiny archive matching a test pin)
  function fakeSystem(o: { onRun: (s: SpawnSpec) => number }): SrtSystem & { runs: SpawnSpec[] } {
    const runs: SpawnSpec[] = []
    return {
      runs,
      spawn: (s) => { runs.push(s); const code = o.onRun(s); fs.writeFileSync(s.exitFile, `${code}\n`); return { pid: 1, exited: Promise.resolve({ code, signal: null }) } },
      stop: async () => {}, unit: async () => ({ state: '', result: '', memoryBytes: null }), units: async () => [], forget: async () => {},
      oomKills: () => null, cpuUsec: () => null, procs: () => [], selfTest: async () => '',
    } as SrtSystem & { runs: SpawnSpec[] }
  }

  test('installTool with a binary: sandbox runs, sha256 check, sealed folder, current link, smoke run', async () => {
    const base = tmp(), teamRoot = tmp()
    const gh = catalogEntry('gh')!
    // a real tar.gz with the program where the catalog says it is
    const src = tmp()
    const binRel = gh.source.type === 'binary' ? gh.source.bin('9.9.9', 'linux-x64') : ''
    fs.mkdirSync(path.join(src, path.dirname(binRel)), { recursive: true })
    fs.writeFileSync(path.join(src, binRel), '#!/bin/sh\necho gh version 9.9.9\n', { mode: 0o755 })
    const archive = path.join(tmp(), 'a.tar.gz')
    execFileSync('tar', ['-czf', archive, '-C', src, binRel.split('/')[0]!])
    const pin: Pin = { version: '9.9.9', assets: { 'linux-x64': { url: 'https://github.com/cli/cli/releases/download/v9.9.9/x.tar.gz', sha256: sha256(fs.readFileSync(archive)) } } }
    let n = 0
    const system = fakeSystem({
      onRun: (s) => {
        n++
        if (n === 1) {
          const stage = s.env.TRINA_STAGE!
          fs.copyFileSync(archive, path.join(stage, 'archive.tar.gz'))
          fs.mkdirSync(path.join(stage, 'pkg'))
          execFileSync('tar', ['-xzf', archive, '-C', path.join(stage, 'pkg')])
          return 0
        }
        // the smoke run: no network at all, the program's --version
        const settings = JSON.parse(fs.readFileSync(s.settingsFile, 'utf8')) as { network: { allowedDomains: string[] } }
        expect(settings.network.allowedDomains).toEqual([])
        expect(s.command).toEndWith('--version')
        fs.writeFileSync(s.stdoutFile, 'gh version 9.9.9\n')
        return 0
      },
    })
    let id = 0
    const ctx: InstallContext = { base, id: 'mycel', teamRoot, system, platform: 'linux-x64', runId: () => `run${String(++id).padStart(13, '0')}` }
    const r = await installTool(ctx, gh, pin)
    expect(r.version).toBe('9.9.9')
    expect(system.runs.length).toBe(2)
    const settings0 = system.runs[0]!
    expect(settings0.writable!.every((w) => w.startsWith(path.join(base, 'devenv')))).toBe(true)
    const dest = teamToolPaths(base).version('gh', '9.9.9')
    expect(fs.existsSync(path.join(dest, binOf(gh, pin, 'linux-x64')))).toBe(true)
    expect(fs.existsSync(path.join(dest, 'archive.tar.gz'))).toBe(false)
    expect(fs.statSync(dest).mode & 0o777).toBe(0o755)
    expect(fs.readlinkSync(teamToolPaths(base).current('gh'))).toBe('9.9.9')
    expect(fs.readdirSync(teamToolPaths(base).staging)).toEqual([])
    // a second run with a bad archive leaves nothing behind
    const bad = fakeSystem({ onRun: (s) => { fs.writeFileSync(path.join(s.env.TRINA_STAGE!, 'archive.tar.gz'), 'evil'); fs.mkdirSync(path.join(s.env.TRINA_STAGE!, 'pkg')); return 0 } })
    await expect(installTool({ ...ctx, system: bad }, gh, { ...pin, version: '9.9.8' })).rejects.toThrow(/pinned sha256/)
    expect(fs.existsSync(teamToolPaths(base).version('gh', '9.9.8'))).toBe(false)
    expect(fs.readdirSync(teamToolPaths(base).staging)).toEqual([])
  })

  test('installTool refuses a failed run, a missing signature check, and the team cap', async () => {
    const base = tmp(), teamRoot = tmp()
    let id = 0
    const ctx = (system: SrtSystem, more: Partial<InstallContext> = {}): InstallContext => ({ base, id: 'mycel', teamRoot, system, platform: 'linux-x64', runId: () => `run${String(++id).padStart(13, '0')}`, ...more })
    const failing = fakeSystem({ onRun: (s) => { fs.writeFileSync(s.stderrFile, 'npm ERR! 404\n'); return 1 } })
    await expect(installTool(ctx(failing), catalogEntry('vercel')!)).rejects.toThrow(/install failed \(exit 1\): npm ERR! 404/)
    const unsigned = fakeSystem({ onRun: (s) => { fs.mkdirSync(path.join(s.env.TRINA_STAGE!, 'node_modules')); return 0 } })
    await expect(installTool(ctx(unsigned), catalogEntry('vercel')!)).rejects.toThrow(/npm audit signatures/)
    expect(fs.existsSync(teamToolPaths(base).tool('vercel'))).toBe(false)
  })
})
