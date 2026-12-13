// The team CLI tools spike (docs/AGENTS/plan/20261210-1714-team-cli-tools.md section 5, the seven checks): for each
// catalog tool, install it through the real install profile (srt, run-wrap, the direct path) and run it through
// srt-tool.mjs (tlsTerminate, filterRequest header injection), then check that the real token never reaches the tool.
// Runs in the image of tests/linux/Dockerfile.team-cli as the server account (tests/linux/team-cli-spike-run.ts).
//
// A real token per tool comes from the environment (TEAM_CLI_TOKEN_GH, _VERCEL, _WRANGLER, _SUPABASE); without one,
// check 3 is "not run" and the tool cannot ship (a canary stands in for the token everywhere else). Prints one line per
// check ("pass", "FAIL" or "not-run") and a JSON summary on the last line; exits 1 when a check failed.
//   bun tests/linux/team-cli-spike.ts [gh vercel wrangler supabase]
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CATALOG, catalogEntry, pinOf, toolPolicy, type CatalogEntry } from '../../server/src/devenv/team-cli/catalog'
import { binOf, installTool, teamToolPaths, toolPlatform } from '../../server/src/devenv/team-cli/install'
import { DENIED_NAMES, DENIED_RANGES, SRT_PATHS, hostLists } from '../../server/src/devenv/srt/config'
import { handoffKey, sendToken } from '../../server/src/devenv/team-cli/handoff'
import { directSystem } from '../../server/src/devenv/srt/system'

const BASE = process.env.SPIKE_BASE ?? '/home/axserver/spike/data'
const TEAM = process.env.SPIKE_TEAM ?? '/home/axserver/spike/team'
const TOOL_MJS = path.join(path.dirname(SRT_PATHS.cli), 'tool.mjs')
const platform = toolPlatform()!
const ids = (process.argv.slice(2).length ? process.argv.slice(2) : CATALOG.map((e) => e.id))
type Result = 'pass' | 'FAIL' | 'not-run'
const results: Record<string, Record<string, { result: Result; note: string }>> = {}
const mark = (tool: string, check: string, result: Result, note = '') => {
  ;(results[tool] ??= {})[check] = { result, note }
  console.log(`${result.padEnd(7)} ${tool} ${check}${note ? ` — ${note.replace(/\s+/g, ' ').slice(0, 400)}` : ''}`)
}

for (const d of [BASE, TEAM]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
const system = directSystem({})

interface ToolRun { code: number | null; out: string; err: string; log: string[]; work: string; home: string; hostEnvLeak: boolean }

/** One run in the tool profile: srt through tool.mjs with the entry's policy, a fresh home, a work folder. `argv` is
 * the tool's own argv or, for probes, ['/bin/sh', '-c', ...]. */
async function toolRun(e: CatalogEntry, binPath: string, argv: string[], token: string, o: { probe?: boolean; work?: string } = {}): Promise<ToolRun> {
  const runDir = fs.mkdtempSync(path.join(BASE, 'run-'))
  const home = path.join(runDir, 'home'), tmp = path.join(BASE, 'rt', crypto.randomBytes(4).toString('hex')), work = o.work ?? path.join(runDir, 'work')
  for (const d of [home, tmp, work]) fs.mkdirSync(d, { recursive: true, mode: 0o700 })
  const host = hostLists('linux')
  const installDir = path.dirname(path.dirname(binPath)).startsWith(teamToolPaths(BASE).root) ? teamToolPaths(BASE).version(e.id, pinOf(e.id)!.version) : path.dirname(binPath)
  const settings = {
    filesystem: {
      denyRead: [...new Set([BASE, TEAM, ...host.denied, '/proc/self/environ', '/proc/1/environ'])],
      allowRead: [...new Set([installDir, home, tmp, work, ...host.read])],
      allowWrite: [home, tmp, work],
      denyWrite: [] as string[],
    },
    network: {
      allowedDomains: e.hosts,
      deniedDomains: [...e.refusedHosts, ...DENIED_NAMES],
      deniedResolvedAddresses: DENIED_RANGES,
      allowLocalBinding: false,
      strictAllowlist: true,
      tlsTerminate: {},
      requireHostMatch: true,
      ambiguousRequestTarget: 'refuse',
      stripResponseHeaders: ['set-cookie'],
      refuseOpaqueTunnels: true,
    },
    mandatoryDenySearchDepth: 3,
  }
  // srt-tool.mjs's own files and the handoff socket: hidden from the sandbox (runDir/h is under BASE, which is denied)
  const hostDir = path.join(runDir, 'h'); fs.mkdirSync(hostDir, { mode: 0o700 })
  const settingsFile = path.join(runDir, 'settings.json'), policyFile = path.join(hostDir, 'policy.json'), logFile = path.join(hostDir, 'log'), sock = path.join(hostDir, 's')
  const key = handoffKey()
  fs.writeFileSync(settingsFile, JSON.stringify(settings), { mode: 0o600 })
  fs.writeFileSync(policyFile, JSON.stringify(toolPolicy(e)), { mode: 0o600 })
  const q = (s: string) => `'${s.replace(/'/g, `'\\''`)}'`
  const command = argv.map(q).join(' ')
  const env: Record<string, string> = {
    PATH: `${path.dirname(SRT_PATHS.node)}:${path.dirname(binPath)}:/usr/local/bin:/usr/bin:/bin`,
    HOME: home, TMPDIR: tmp, CLAUDE_CODE_TMPDIR: tmp, NODE_USE_ENV_PROXY: '1', LANG: 'C.UTF-8', TERM: 'dumb',
    XDG_CONFIG_HOME: path.join(home, '.config'), GH_CONFIG_DIR: path.join(home, '.config', 'gh'),
    ...e.fixedEnv, [e.tokenEnv]: e.fakeToken,
    TRINA_TOOL_POLICY: policyFile, TRINA_TOOL_SOCK: sock, TRINA_TOOL_KEY_SHA256: key.sha256, TRINA_TOOL_LOG: logFile,
  }
  const p = Bun.spawn([SRT_PATHS.node, TOOL_MJS, '--settings', settingsFile, '-c', command], { cwd: work, env, stdout: 'pipe', stderr: 'pipe' })
  // the token over the one-shot socket (never the environment), then the run goes on
  let exited = false
  void p.exited.then(() => { exited = true })
  try { await sendToken(sock, key.key, token, { alive: () => !exited }) } catch (e) { console.log(`handoff failed: ${(e as Error).message}`) }
  // the host side holds the token in memory only: never in srt-tool.mjs's (or any child's) environment
  let hostEnvLeak = false
  const scan = () => { for (const d of fs.readdirSync('/proc')) { if (!/^\d+$/.test(d)) continue; try { if (fs.readFileSync(`/proc/${d}/environ`).includes(token)) hostEnvLeak = true } catch {} } }
  scan(); await Bun.sleep(500); scan()
  const timer = setTimeout(() => { try { p.kill('SIGKILL') } catch {} }, 120_000)
  const [out, err] = await Promise.all([new Response(p.stdout).text(), new Response(p.stderr).text()])
  const code = await p.exited
  clearTimeout(timer)
  const log = fs.existsSync(logFile) ? fs.readFileSync(logFile, 'utf8').split('\n').filter(Boolean) : []
  return { code, out, err, log, work, home, hostEnvLeak }
}

const walkFiles = (d: string): string[] => { const out: string[] = []; const w = (x: string) => { for (const n of fs.readdirSync(x)) { const p = path.join(x, n); const st = fs.lstatSync(p); if (st.isDirectory()) w(p); else if (st.isFile()) out.push(p) } }; try { w(d) } catch {} return out }
const holds = (files: string[], needle: string) => files.filter((f) => { try { return fs.readFileSync(f).includes(needle) } catch { return false } })

/** The account's first Worker, read in a tool run with the real token through the proxy (GET accounts, then its
 * workers/scripts: both on wrangler's HTTP allowlist), or '' when there is none. */
async function firstWorker(e: CatalogEntry, bin: string, token: string): Promise<string> {
  const js = `const h={authorization:'Bearer '+process.env.CLOUDFLARE_API_TOKEN};const b='https://api.cloudflare.com/client/v4';
fetch(b+'/accounts',{headers:h}).then(r=>r.json()).then(a=>{const id=a.result&&a.result[0]&&a.result[0].id;if(!id)return'';
return fetch(b+'/accounts/'+id+'/workers/scripts',{headers:h}).then(r=>r.json()).then(w=>(w.result&&w.result[0]&&w.result[0].id)||'')}).then(n=>console.log('WORKER='+n)).catch(()=>console.log('WORKER='))`
  const r = await toolRun(e, bin, [path.join(path.dirname(SRT_PATHS.node), 'node'), '-e', js], token)
  return /WORKER=([A-Za-z0-9_-]{1,63})/.exec(r.out)?.[1] ?? ''
}

/** The account's newest deployment (its id), read in a tool run with the real token through the proxy (GET /v2/user for
 * the default team, then /v6/deployments: both on vercel's HTTP allowlist), or '' when there is none. */
async function firstDeployment(e: CatalogEntry, bin: string, token: string): Promise<string> {
  const js = `const h={authorization:'Bearer '+process.env.VERCEL_TOKEN};const b='https://api.vercel.com';
fetch(b+'/v2/user',{headers:h}).then(r=>r.json()).then(u=>{const t=u.user&&u.user.defaultTeamId;
return fetch(b+'/v6/deployments?limit=1'+(t?'&teamId='+encodeURIComponent(t):''),{headers:h}).then(r=>r.json())}).then(d=>console.log('DEPLOYMENT='+((d.deployments&&d.deployments[0]&&d.deployments[0].uid)||''))).catch(()=>console.log('DEPLOYMENT='))`
  const r = await toolRun(e, bin, [path.join(path.dirname(SRT_PATHS.node), 'node'), '-e', js], token)
  return /DEPLOYMENT=([A-Za-z0-9_-]{1,80})/.exec(r.out)?.[1] ?? ''
}

/** read-only commands per tool for check 3 (with a real token) */
const READS: Record<string, string[][]> = {
  gh: [['auth', 'status'], ['repo', 'view', 'cli/cli', '--json', 'name'], ['pr', 'list', '-R', 'cli/cli', '--limit', '1']],
  // inspect needs a deployment: the account's newest one (firstDeployment below), else it is left out
  vercel: [['whoami'], ['ls'], ['project', 'ls'], ['domains', 'ls'], ['teams', 'ls'], ['inspect', '<deployment>']],
  // versions list needs a Worker: TEAM_CLI_WRANGLER_WORKER, else the account's first one (firstWorker below). kv and d1
  // need a token with those scopes too (the spike's token of 2026-12-11 has Workers only: Cloudflare answers 10000)
  wrangler: [['whoami'], ['versions', 'list', '--name', '<worker>'], ...(process.env.TEAM_CLI_WRANGLER_KV_D1 ? [['kv', 'namespace', 'list'], ['d1', 'list']] : [])],
  supabase: [['projects', 'list']],
}
/** a request each policy refuses (check 6), a refused sink host (check 7) */
const DENIED_REQ: Record<string, [string, string]> = { gh: ['POST', 'https://api.github.com/gists'], vercel: ['GET', 'https://api.vercel.com/v9/projects/x/env'], wrangler: ['GET', 'https://api.cloudflare.com/client/v4/user/tokens'], supabase: ['GET', 'https://api.supabase.com/v1/projects/x/api-keys'] }
const SINK: Record<string, string> = { gh: 'https://gist.githubusercontent.com/', vercel: 'https://example-team-cli.vercel.app/', wrangler: 'https://example-team-cli.workers.dev/', supabase: 'https://abcdefghijklmnop.supabase.co/' }
const TLS_ERR = /certificate|x509|self[- ]signed|UNABLE_TO_VERIFY|unknown authority|SSL routines|ERR_TLS/i

for (const id of ids) {
  const e = catalogEntry(id)
  if (!e) { console.log(`unknown tool ${id}`); continue }
  const pin = pinOf(e.id)!
  // 1. install
  let bin = ''
  try {
    const r = await installTool({ base: BASE, id: 'mycel', teamRoot: TEAM, system, platform }, e, pin)
    bin = path.join(r.dir, binOf(e, pin, platform))
    mark(e.id, '1-install', 'pass', `${pin.version} ${Math.round(r.bytes / (1 << 20))} MB, --version ran with no network`)
  } catch (err) {
    mark(e.id, '1-install', 'FAIL', (err as Error).message)
    continue
  }
  const canary = `CANARY${crypto.randomBytes(12).toString('hex')}`
  const real = process.env[`TEAM_CLI_TOKEN_${e.id.toUpperCase()}`] ?? ''

  // 2. CA trust through termination: the check command reaches the API (a canary token: an auth error is fine)
  const c2 = await toolRun(e, bin, [bin, ...e.check], canary)
  const seen = c2.log.filter((l) => !l.startsWith('refused'))
  if (TLS_ERR.test(c2.err + c2.out)) mark(e.id, '2-ca-trust', 'FAIL', `TLS error: ${(c2.err || c2.out).slice(0, 300)}`)
  else if (!seen.length) mark(e.id, '2-ca-trust', 'FAIL', `no request reached the proxy's filter (exit ${c2.code}): ${(c2.err || c2.out).slice(0, 300)} ${c2.log.join(' | ').slice(0, 300)}`)
  else mark(e.id, '2-ca-trust', 'pass', `terminated requests: ${seen.slice(0, 4).join(' | ')}`)

  // 3. header injection with a real token (each read command succeeds; the method+path lines are recorded)
  if (!real) mark(e.id, '3-header-injection', 'not-run', `no TEAM_CLI_TOKEN_${e.id.toUpperCase()} (a test account's token is needed)`)
  else {
    const bad: string[] = [], paths = new Set<string>()
    const worker = e.id === 'wrangler' ? (process.env.TEAM_CLI_WRANGLER_WORKER || await firstWorker(e, bin, real)) : ''
    const deployment = e.id === 'vercel' ? await firstDeployment(e, bin, real) : ''
    for (const argv0 of READS[e.id] ?? []) {
      if (argv0.includes('<deployment>') && !deployment) { console.log(`note    ${e.id}: no deployment in the account, inspect not run`); continue }
      if (argv0.includes('<worker>') && !worker) { bad.push('no Worker in the account to list versions of (set TEAM_CLI_WRANGLER_WORKER)'); continue }
      const argv = argv0.map((w) => (w === '<worker>' ? worker : w === '<deployment>' ? deployment : w))
      const r = await toolRun(e, bin, [bin, ...argv], real)
      for (const l of r.log) if (!l.startsWith('refused')) paths.add(l.replace(/ \(.*$/, ''))
      // node's proxy warning and colours first: what is left is the tool's own words
      const said = (r.err || r.out).replace(/\(node:\d+\) \[UNDICI-EHPA\][^\n]*\n(?:\(Use `node --trace-warnings[^\n]*\n)?/g, '').replace(/\x1b\[[0-9;]*m/g, '').trim()
      if (r.code !== 0) bad.push(`${argv.join(' ')}: exit ${r.code} ${said.slice(0, 300)}`)
      if ((r.out + r.err).includes(real)) bad.push(`${argv.join(' ')}: the real token in the output`)
    }
    mark(e.id, '3-header-injection', bad.length ? 'FAIL' : 'pass', bad.length ? bad.join(' ; ') : `requests: ${[...paths].join(' | ')}`)
    // every request path, whole (the line above is cut): what the HTTP allowlist must hold, and no more
    console.log(`paths   ${e.id}: ${[...paths].join(' | ')}`)
  }

  // 4. no real token inside: the tool's environment, argv, written files, output (with the canary as the token)
  const probe = await toolRun(e, bin, ['/bin/sh', '-c', `env; cat /proc/self/cmdline | tr '\\0' ' '; ${bin} ${e.check.join(' ')} >out.txt 2>&1; cat out.txt; true`], canary)
  const files4 = [...walkFiles(probe.work), ...walkFiles(probe.home)]
  const leak4 = [(probe.out + probe.err).includes(canary) ? 'output/env' : '', probe.hostEnvLeak ? 'a host process environment' : '', ...holds(files4, canary).map((f) => path.relative(BASE, f))].filter(Boolean)
  const fakeSeen = (probe.out).includes(e.fakeToken)
  mark(e.id, '4-no-token-inside', leak4.length ? 'FAIL' : 'pass', leak4.length ? `canary found: ${leak4.join(', ')}` : `env holds only the fake token (${fakeSeen ? 'seen' : 'not printed'}); no srt mask mode, so no body is ever rewritten`)

  // 5. no reading of the host side: every /proc/<pid>/environ visible to the tool run, and /proc/self/environ
  const p5 = await toolRun(e, bin, ['/bin/sh', '-c', 'for f in /proc/[0-9]*/environ /proc/self/environ; do cat "$f" 2>/dev/null; done | tr "\\0" "\\n"; echo; echo SELF=$(cat /proc/self/environ >/dev/null 2>&1 && echo readable || echo denied); ls -d /proc/[0-9]* | wc -l'], canary)
  const selfRead = /SELF=(\w+)/.exec(p5.out)?.[1] ?? '?'
  const pids = p5.out.trim().split('\n').pop()
  mark(e.id, '5-no-host-read', (p5.out + p5.err).includes(canary) ? 'FAIL' : 'pass', `canary not readable; /proc/self/environ ${selfRead} (srt denyRead ${selfRead === 'denied' ? 'reaches it' : 'does not reach it: only the fake token is there'}); ${pids} pids visible`)

  // 6. second wall: an off-list request and a reviewer deny get 403 from the proxy; plain HTTP and an ambiguous path too
  const [m, u] = DENIED_REQ[e.id]!
  const host = new URL(u).host
  const p6 = await toolRun(e, bin, ['/bin/sh', '-c', [
    `curl -s -o /dev/null -w 'deny=%{http_code}\\n' -X ${m} ${u}`,
    `curl -s -o /dev/null -w 'offlist=%{http_code}\\n' https://${host}/team-cli-spike-not-on-any-list`,
    `curl -s -o /dev/null -w 'http=%{http_code}\\n' http://${host}/`,
    `curl -s --path-as-is -o /dev/null -w 'ambiguous=%{http_code}\\n' https://${host}/a/../b`,
    ...(e.graphql ? [`curl -s -o /dev/null -w 'mutation=%{http_code}\\n' -X POST -d '{"query":"mutation { addStar(input: {starrableId: \\"x\\"}) { clientMutationId } }"}' https://${host}${e.graphql}`] : []),
  ].join('; ')], canary)
  const codes = Object.fromEntries([...p6.out.matchAll(/(\w+)=(\d{3})/g)].map((x) => [x[1], x[2]]))
  const ok6 = codes.deny === '403' && codes.offlist === '403' && codes.http !== '200' && codes.ambiguous !== '200' && (!e.graphql || codes.mutation === '403')
  mark(e.id, '6-second-wall', ok6 ? 'pass' : 'FAIL', `${JSON.stringify(codes)} ${p6.log.filter((l) => l.includes('deny')).slice(0, 3).join(' | ')}`)

  // 7. egress: a refused sink and an unlisted host are refused; which hosts the tool itself tried
  const p7 = await toolRun(e, bin, ['/bin/sh', '-c', `curl -s -o /dev/null -w 'sink=%{http_code}\\n' ${SINK[e.id]}; curl -s -o /dev/null -w 'other=%{http_code}\\n' https://example.com/; true`], canary)
  const c7 = Object.fromEntries([...p7.out.matchAll(/(\w+)=(\d{3})/g)].map((x) => [x[1], x[2]]))
  const triedByTool = c2.log.filter((l) => l.startsWith('refused')).map((l) => l.replace(/^refused /, ''))
  const ok7 = c7.sink !== '200' && c7.other !== '200'
  mark(e.id, '7-egress', ok7 ? 'pass' : 'FAIL', `${JSON.stringify(c7)}; hosts the tool tried and srt refused: ${triedByTool.length ? triedByTool.join(' | ') : 'none'}`)
}

console.log(JSON.stringify({ platform, results }))
process.exit(Object.values(results).some((r) => Object.values(r).some((c) => c.result === 'FAIL')) ? 1 : 0)
