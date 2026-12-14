// Team CLI tools PR 2b scope 7 (docs/AGENTS/plan/20261211-0119-team-cli-ai.md): a real run of runTool (server/src/devenv/
// team-cli/run.ts), not of srt-tool.mjs alone, through run-wrap, srt and tool.mjs, with a stand-in tool: a shell script
// installed where the catalog's gh is, which prints what it sees and writes its environment to its work folder. Runs in
// the image of tests/linux/Dockerfile.team-cli (tests/linux/team-cli-run-wrap-run.ts starts it, --privileged).
//
//   direct   as the server account (axserver), with the real directSystem spawn (run-wrap and srt with no unit: the
//            Docker direct path)
//   root     as root: the run account path. Makes a team server's folders (as install-linux.sh), runs root's setup pass
//            (mycel-ctl devenv-acl setup, as install-srt.sh), then plays systemd's part of trina-dev@.service for each run
//            (scripts/dev-env/srt/devenv-run.service.in: ExecStartPre devenv-acl run, ExecStart run-wrap --unit as axrun
//            with UMask 0007, ExecStopPost devenv-acl done) on a unix socket, and starts `account` as axserver. Not
//            played: systemd's own sandbox of the unit (ProtectSystem, InaccessiblePaths, ProtectProc, PrivateTmp, the
//            cgroup limits), which the VM tests cover.
//   account  as axserver, started by `root`: the server's side, whose SrtSystem writes the arguments file and asks the
//            root side to start the unit, as systemdSystem does with systemctl. With network, it first installs the
//            catalog's real gh through installTool on this path (the staging grants and the copy into place).
//
// Checks, in both: the run's result and cleaned output; the tool sees the catalog's FAKE token (its SHA-256), never the
// real one: no process of the run has the real token in its environment or command line while it runs (the root side,
// or the server itself on the direct path, reads every /proc/<pid>/environ and cmdline it can), no file under the base
// folder or /tmp holds it after the run (the tool's env dump in its work folder among them); srt-tool.mjs's policy and
// the base folder are hidden from the tool; the installed tool is read-only; a host off the list is refused and that
// refusal comes back from the run's log (on the run account path: a file the run account wrote that the server reads);
// the audit row; nothing of the run is left. Prints "ok"/"FAIL" lines; exits 1 on a failure.
//   bun tests/linux/team-cli-run-wrap.ts direct|root
import crypto from 'node:crypto'
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { openDb } from '../../server/src/db'
import { catalogEntry, pinOf } from '../../server/src/devenv/team-cli/catalog'
import { binOf, installTool, teamToolPaths, toolPlatform, uninstallTool } from '../../server/src/devenv/team-cli/install'
import { runTool, toolRunPaths } from '../../server/src/devenv/team-cli/run'
import { addTool, setInstalled } from '../../server/src/devenv/team-cli/store'
import { setAccess } from '../../server/src/integrations/connections/store'
import { devenvPaths, srtArgv, unitArgs } from '../../server/src/devenv/srt/config'
import { directSystem, runsAsOwnAccount, type SpawnSpec, type Spawned, type SrtSystem } from '../../server/src/devenv/srt/system'

const mode = process.argv[2] ?? 'direct'
const SRV = 'axserver', RUN = 'axrun'
const CTL = '/opt/mycel-ctl/mycel-ctl'
const UNIT_SOCK = '/run/tc-units.sock'
const idOf = (u: string, f = '-u') => Number(Bun.spawnSync(['id', f, u]).stdout.toString().trim())
const RUN_ID = 'tclirunwrap00001'

let failed = 0
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} [${mode === 'account' ? 'run account' : mode}] ${name}${detail ? ` — ${detail.replace(/\s+/g, ' ').slice(0, 600)}` : ''}`)
  if (!ok) failed++
}

/** every /proc/<pid>/environ and cmdline this process may read: how many it read, and the pids that hold `needle` */
function scanProcs(needle: string): { read: number; leaks: string[] } {
  let read = 0
  const leaks: string[] = []
  for (const p of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(p)) continue
    for (const f of ['environ', 'cmdline']) {
      try { const t = fs.readFileSync(`/proc/${p}/${f}`, 'latin1'); read++; if (t.includes(needle)) leaks.push(`${p}/${f}`) } catch { /* gone, or not ours to read */ }
    }
  }
  return { read, leaks }
}
/** files under `roots` (no links followed) that hold `needle`; `skip`: files to leave out */
function scanFiles(roots: string[], needle: string, skip: (f: string) => boolean = () => false): { files: number; leaks: string[] } {
  let files = 0
  const leaks: string[] = []
  const walk = (d: string) => {
    let names: string[] = []
    try { names = fs.readdirSync(d) } catch { return }
    for (const n of names) {
      const p = path.join(d, n)
      let st: fs.Stats
      try { st = fs.lstatSync(p) } catch { continue }
      if (st.isDirectory()) walk(p)
      else if (st.isFile() && !skip(p) && st.size < 64 << 20) { try { files++; if (fs.readFileSync(p).includes(needle)) leaks.push(p) } catch { /* not ours to read */ } }
    }
  }
  for (const r of roots) walk(r)
  return { files, leaks }
}

// ---------------------------------------------------------------- root: systemd's part, on the run account path
if (mode === 'root') {
  const BASE = '/var/lib/mycel'
  const SRV_UID = idOf(SRV), SRV_GID = idOf(SRV, '-g'), RUN_UID = idOf(RUN)
  const IDS = ['--base', BASE, '--run-uid', String(RUN_UID), '--server-uid', String(SRV_UID), '--server-gid', String(SRV_GID)]
  const sh = (cmd: string) => { const r = Bun.spawnSync(['bash', '-c', cmd]); if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr.toString()}`) }
  // the server's folders as install-linux.sh makes them: <base>, root/ and run/ are root's
  fs.mkdirSync(BASE, { recursive: true, mode: 0o755 })
  for (const d of ['root', 'run']) fs.mkdirSync(path.join(BASE, d), { mode: 0o755 })
  for (const d of ['data', 'team', 'devenv/run']) fs.mkdirSync(path.join(BASE, d), { recursive: true, mode: 0o700 })
  sh(`chown -R ${SRV}:${SRV} ${BASE}/data ${BASE}/team ${BASE}/devenv && chmod 700 ${BASE}/data ${BASE}/team ${BASE}/devenv`)
  const ctl = async (...a: string[]) => {
    const p = Bun.spawn([CTL, 'devenv-acl', ...a, ...IDS], { stdout: 'pipe', stderr: 'pipe' })
    const out = (await new Response(p.stdout).text()) + (await new Response(p.stderr).text())
    return { code: await p.exited, out }
  }
  // the run template as install-srt.sh writes it (its User= line is what runsAsOwnAccount reads: installTool then copies)
  fs.mkdirSync('/etc/systemd/system', { recursive: true })
  fs.writeFileSync('/etc/systemd/system/trina-dev@.service', `# install=mycel\n# run-uid=${RUN_UID}\n[Service]\nUser=${RUN}\n`, { mode: 0o644 })
  const setup = await ctl('setup')
  check('root\'s setup pass (install-srt.sh)', setup.code === 0, setup.out)

  // the token: the root side knows it only to look for it; the server gets it on stdin (never an argv or environment)
  const TOKEN = `ghp_REAL${crypto.randomBytes(16).toString('hex')}`
  const passes: string[] = []
  const units = new Map<string, number>()
  const server = net.createServer((c) => {
    let buf = ''
    c.setEncoding('utf8')
    c.on('data', async (d) => {
      buf += d
      const i = buf.indexOf('\n')
      if (i < 0) return
      const req = JSON.parse(buf.slice(0, i)) as { start?: string; stop?: string }
      buf = buf.slice(i + 1)
      if (req.stop) { const pid = units.get(req.stop); if (pid) { try { process.kill(-pid, 'SIGTERM') } catch {} } c.end('{}\n'); return }
      const id = req.start!
      if (!/^[a-z0-9]{16}$/.test(id)) { c.end('{"error":"bad run id"}\n'); return }
      // ExecStartPre=-+ devenv-acl run
      const pre = await ctl('run', id, '--limit', '60s')
      passes.push(`run ${id}: ${pre.code} ${pre.out.trim()}`)
      // ExecStart=- run-wrap --unit as the run account, UMask=0007, a session of its own (KillMode=control-group)
      const p = Bun.spawn(['/usr/bin/setsid', 'setpriv', `--reuid=${RUN}`, `--regid=${RUN}`, '--clear-groups', '--', '/bin/bash', '-c', 'umask 0007; exec "$@"', 'unit',
        '/opt/trina/devenv/run-wrap', '--unit', `${BASE}/devenv/run`, id, String(SRV_UID)], { cwd: '/', env: { PATH: '/usr/bin:/bin', LANG: 'C' }, stdin: 'ignore', stdout: 'inherit', stderr: 'inherit' })
      units.set(id, p.pid)
      let procs = 0
      const procLeaks = new Set<string>()
      const tick = setInterval(() => { const s = scanProcs(TOKEN); procs += s.read; for (const l of s.leaks) procLeaks.add(l) }, 100)
      const code = await p.exited
      clearInterval(tick)
      units.delete(id)
      // what the run left before the server removes it: its home, work and host folder, its TMPDIR, /tmp
      const files = scanFiles([`${BASE}/devenv`, '/tmp', '/var/tmp'], TOKEN)
      // ExecStopPost=-+ devenv-acl done
      const post = await ctl('done', id, '--limit', '40s')
      passes.push(`done ${id}: ${post.code} ${post.out.trim()}`)
      c.end(JSON.stringify({ code, procsRead: procs, procLeaks: [...procLeaks], filesRead: files.files, fileLeaks: files.leaks, pre: pre.code, post: post.code }) + '\n')
    })
  })
  try { fs.rmSync(UNIT_SOCK, { force: true }) } catch {}
  await new Promise<void>((r) => server.listen(UNIT_SOCK, () => r()))
  fs.chmodSync(UNIT_SOCK, 0o666)
  const child = Bun.spawn(['setpriv', `--reuid=${SRV}`, `--regid=${SRV}`, '--init-groups', '--', '/usr/local/bin/bun', import.meta.path, 'account', BASE],
    { cwd: '/', stdin: 'pipe', stdout: 'inherit', stderr: 'inherit', env: { PATH: '/usr/local/bin:/usr/bin:/bin', HOME: '/home/axserver', LANG: 'C.UTF-8', ...(process.env.TC_INSTALL ? { TC_INSTALL: process.env.TC_INSTALL } : {}) } })
  child.stdin.write(`${TOKEN}\n`)
  child.stdin.end()
  const code = await child.exited
  server.close()
  for (const l of passes) console.log(`     pass ${l.slice(0, 300)}`)
  check('every devenv-acl pass of the runs finished', passes.length > 0 && passes.every((l) => / 0 devenv-acl /.test(l)), passes.filter((l) => !/ 0 devenv-acl /.test(l)).join(' | '))
  // after every done pass: nothing under the run folders or the installed tools is the run account's
  const own = Bun.spawnSync(['find', `${BASE}/devenv`, '-uid', String(RUN_UID)]).stdout.toString().trim()
  check('after the runs nothing under devenv/ is the run account\'s', own === '', own)
  process.exit(code || failed ? 1 : 0)
}

// ---------------------------------------------------------------- direct and account: the server's side
// team tools run only while the team's dev environment is in force (run.ts teamToolsOn): the server's flag here, the
// team's default setting (on)
process.env.MYCEL_DEV_ENV = '1'
const BASE = mode === 'account' ? process.argv[3]! : process.env.TC_BASE ?? '/home/axserver/tc-run/data'
const TEAM = path.join(BASE, 'team')
const TOKEN = mode === 'account' ? (await new Response(Bun.stdin.stream()).text()).trim() : `ghp_REAL${crypto.randomBytes(16).toString('hex')}`
if (!TOKEN.startsWith('ghp_REAL')) throw new Error('no token on stdin')
fs.mkdirSync(TEAM, { recursive: true, mode: 0o700 })
fs.mkdirSync(path.join(BASE, 'data'), { recursive: true, mode: 0o700 })
const platform = toolPlatform()
if (!platform) throw new Error('not a Linux x64 or arm64 machine')
const gh = catalogEntry('gh')!, pin = pinOf('gh')!

/** The server's side of a unit on the run account path: the arguments file and the start, as systemdSystem's startUnit
 * does with `systemctl start --wait`; the root side (mode root) is systemd and the template. */
function unitSystem(): SrtSystem & { reports: Record<string, unknown>[] } {
  const reports: Record<string, unknown>[] = []
  const ask = (req: object) => new Promise<Record<string, unknown>>((resolve, reject) => {
    const c = net.createConnection(UNIT_SOCK)
    let buf = ''
    c.setEncoding('utf8')
    c.on('connect', () => c.write(JSON.stringify(req) + '\n'))
    c.on('data', (d) => { buf += d })
    c.on('close', () => { try { resolve(JSON.parse(buf)) } catch { reject(new Error(`unit: ${buf}`)) } })
    c.on('error', reject)
  })
  return {
    reports,
    spawn(s: SpawnSpec): Spawned {
      const runDir = devenvPaths(BASE).run
      const args = path.join(runDir, `${s.runId}.args`)
      fs.writeFileSync(args, unitArgs({ cwd: s.cwd, env: s.env, stdoutFile: s.stdoutFile, stderrFile: s.stderrFile, exitFile: s.exitFile, argv: srtArgv(s) }), { mode: 0o600, flag: 'wx' })
      for (const f of new Set([s.stdoutFile, s.stderrFile])) fs.closeSync(fs.openSync(f, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW, 0o640))
      const exited = ask({ start: s.runId }).then((r) => { reports.push({ runId: s.runId, ...r }); fs.rmSync(args, { force: true }); return { code: null, signal: null } })
      return { pid: 0, exited }
    },
    async stop(runId) { await ask({ stop: runId }).catch(() => null) },
    unit: async () => ({ state: '', result: '', memoryBytes: null }), units: async () => [], forget: async () => {},
    oomKills: () => null, cpuUsec: () => null, procs: () => [], selfTest: async () => '',
  }
}

/** directSystem, with this process looking at every process of the run (all this account's) while it runs and at the
 * files it left before runTool removes them */
function watchedDirect(): SrtSystem & { reports: Record<string, unknown>[] } {
  const d = directSystem({})
  const reports: Record<string, unknown>[] = []
  return {
    ...d,
    reports,
    async spawn(s: SpawnSpec) {
      const sp = await d.spawn(s)
      let procs = 0
      const procLeaks = new Set<string>()
      const tick = setInterval(() => { const r = scanProcs(TOKEN); procs += r.read; for (const l of r.leaks) procLeaks.add(l) }, 100)
      const exited = sp.exited.then((r) => {
        clearInterval(tick)
        const files = scanFiles([path.join(BASE, 'devenv'), '/tmp', '/var/tmp'], TOKEN)
        reports.push({ runId: s.runId, procsRead: procs, procLeaks: [...procLeaks], filesRead: files.files, fileLeaks: files.leaks })
        return r
      })
      return { ...sp, exited }
    },
  }
}

const system = mode === 'account' ? unitSystem() : watchedDirect()
const db = openDb(path.join(BASE, 'data', 'app.db'))
db.query("INSERT INTO users (id, username, name, role) VALUES ('alice', 'alice', 'Alice', 'member'), ('bob', 'bob', 'Bob', 'member')").run()

// ---- with network, on the run account path: the real install of gh (the staging grants, the copy into place) ----
if (mode === 'account' && process.env.TC_INSTALL !== '0') {
  let id = 0
  try {
    check('the run template names the run account: installTool copies (runsAsOwnAccount)', runsAsOwnAccount())
    const r = await installTool({ base: BASE, id: 'mycel', teamRoot: TEAM, system, platform, runId: () => `tcliinstall${String(++id).padStart(5, '0')}` }, gh, pin)
    const dest = teamToolPaths(BASE).version('gh', pin.version)
    const st = fs.statSync(path.join(dest, binOf(gh, pin, platform)))
    const acl = Bun.spawnSync(['getfacl', '-Rcnp', dest]).stdout.toString()
    const runUid = idOf(RUN)
    check('install as the run account: the copied tool is the server account\'s, 0755, with no entry of the run account', r.version === pin.version && st.uid === process.getuid!() && (st.mode & 0o777) === 0o755 && !new RegExp(`^user:${runUid}:`, 'm').test(acl), `uid ${st.uid} mode ${(st.mode & 0o777).toString(8)}`)
    check('install: no staging folder, run folder or copy left', fs.readdirSync(teamToolPaths(BASE).staging).length === 0 && fs.readdirSync(teamToolPaths(BASE).tool('gh')).sort().join(' ') === `${pin.version} current` && fs.readdirSync(path.join(BASE, 'devenv', 'tr')).length === 0)
  } catch (e) {
    const m = String((e as Error).message)
    // no network in this container: not a failure of the path (exit 6/7 of curl: no name, no connection)
    if (/exit 6|exit 7|Could not resolve|Failed to connect/i.test(m)) console.log(`not-run [run account] install of gh: no network (${m.slice(0, 200)})`)
    else check('install of gh on the run account path', false, m)
  }
  uninstallTool(BASE, 'gh')
}

// ---- the stand-in tool where the catalog's gh is, as an install leaves it (the server account's, 0755) ----
const installDir = teamToolPaths(BASE).version('gh', pin.version)
const bin = path.join(installDir, binOf(gh, pin, platform))
const p = toolRunPaths(BASE, RUN_ID)
fs.mkdirSync(path.dirname(bin), { recursive: true, mode: 0o755 })
fs.writeFileSync(bin, `#!/bin/sh
echo "uid=$(id -u)"
echo "fakesha=$(printf %s "$GH_TOKEN" | sha256sum | cut -c1-64)"
echo "argv=$*"
echo "home=$HOME"
env > "$PWD/env.txt"
cat /proc/*/environ /proc/*/cmdline > "$PWD/procs.txt" 2>/dev/null
cat '${p.host}/policy.json' >/dev/null 2>&1 && echo policy=readable || echo policy=hidden
ls '${BASE}/data' >/dev/null 2>&1 && echo base=readable || echo base=hidden
(echo x > '${installDir}/planted') 2>/dev/null && echo install=writable || echo install=readonly
echo w > "$PWD/w.txt" && echo work=writable
curl -sS -m 8 -o /dev/null https://example.com/ 2>/dev/null; echo "offlist=$?"
sleep 1
`, { mode: 0o755 })
for (let d = path.dirname(bin); d.startsWith(teamToolPaths(BASE).root); d = path.dirname(d)) fs.chmodSync(d, 0o755)
addTool(db, { catalogId: 'gh', by: 'alice' })
const rowId = crypto.randomUUID()
const now = new Date().toISOString()
db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, auth_header, secret_enc, key_version, account, notes,
  write_policy, status, last_error, tools_json, tools_updated_at, last_used_at, version, created_at, updated_at, template_id, local_app)
  VALUES (?, 'team', NULL, 'alice', 'http', 'GitHub CLI', ?, 'https://gh.team-cli.invalid/', 'bearer', NULL, 'sealed', 1, NULL, NULL, 'ask', 'connected', NULL, '[]', NULL, NULL, 1, ?, ?, NULL, ?)`)
  .run(rowId, `team-cli-gh-${rowId.slice(0, 8)}`, now, now, JSON.stringify({ kind: 'cli', toolId: 'gh' }))
setAccess(db, rowId, { everyone: false, groups: [], users: ['alice'] })
db.query('UPDATE team_cli_tools SET integration_id = ? WHERE catalog_id = ?').run(rowId, 'gh')
setInstalled(db, 'gh', { version: pin.version, sizeBytes: 1 })

const ctx = { db, base: BASE, id: 'mycel', teamRoot: TEAM, system, platform, token: (iid: string) => (iid === rowId ? TOKEN : null), runId: () => RUN_ID, timeoutMs: 120_000 }
const before = system.reports.length
const refused = await runTool(ctx, { userId: 'bob', tool: 'gh', args: ['auth', 'status'] })
check('a person the access rule leaves out is refused before a process starts', !!refused.refused && system.reports.length === before, refused.refused)
const t0 = Date.now()
const r = await runTool(ctx, { userId: 'alice', tool: 'gh', args: ['auth', 'status'], chatId: 'c1' })
const out = r.stdout ?? ''
console.log(`     run: ok=${r.ok} code=${r.code} ${Date.now() - t0} ms; stdout: ${out.trim().split('\n').join(' | ')}; stderr: ${(r.stderr ?? '').trim().slice(0, 300)}; blocked: ${(r.blocked ?? []).join(' | ').slice(0, 300)}`)
check('the run went through run-wrap, srt and tool.mjs and ended 0', r.ok && r.code === 0, r.refused ?? r.stderr)
const wantUid = mode === 'account' ? idOf(RUN) : process.getuid!()
check(`the tool ran as ${mode === 'account' ? RUN : SRV}`, out.includes(`uid=${wantUid}\n`), out)
check('the tool\'s GH_TOKEN is the catalog\'s fake token', out.includes(`fakesha=${crypto.createHash('sha256').update(gh.fakeToken).digest('hex')}`), out)
check('its argv is the checked one', out.includes('argv=auth status'))
check('srt-tool.mjs\'s host folder and the base folder are hidden from the tool', out.includes('policy=hidden') && out.includes('base=hidden'), out)
check('the installed tool is read-only to it; its work folder is its own', out.includes('install=readonly') && out.includes('work=writable') && !fs.existsSync(path.join(installDir, 'planted')), out)
check('a host off the list is refused, and the refusal comes back from the run\'s log', /offlist=[1-9]/.test(out) && (r.blocked ?? []).some((l) => l.includes('example.com')), (r.blocked ?? []).join(' | '))
check('the real token is in no output', !`${out}${r.stderr ?? ''}${(r.blocked ?? []).join('')}`.includes(TOKEN))
const rep = system.reports.at(-1) as { procsRead?: number; procLeaks?: string[]; filesRead?: number; fileLeaks?: string[] } | undefined
check('while it ran, no process had the real token in its environment or command line', !!rep && (rep.procsRead ?? 0) > 0 && (rep.procLeaks ?? ['?']).length === 0, JSON.stringify(rep))
check('after it ran, no file under the base folder or /tmp held the real token (its env dump among them)', !!rep && (rep.filesRead ?? 0) > 0 && (rep.fileLeaks ?? ['?']).length === 0, JSON.stringify(rep))
const a = db.query("SELECT actor_id AS actor, target, detail FROM audit_log WHERE action = 'team_cli.run' ORDER BY id DESC LIMIT 1").get() as { actor: string; target: string; detail: string } | null
const ad = a ? JSON.parse(a.detail) as { sub?: string; exit?: number; chat?: string } : {}
check('the run\'s audit row', !!a && a.actor === 'alice' && a.target === 'gh' && ad.sub === 'gh auth status' && ad.exit === 0 && ad.chat === 'c1' && !a.detail.includes(TOKEN), a?.detail)
const left = [p.root, p.tmp, path.join(devenvPaths(BASE).run, `${RUN_ID}.json`), path.join(devenvPaths(BASE).run, `${RUN_ID}.args`)].filter((f) => fs.existsSync(f))
check('nothing of the run is left (its folders, settings and arguments files)', left.length === 0, left.join(' '))
db.close()
console.log(failed ? `${failed} check(s) failed` : 'all checks passed')
process.exit(failed ? 1 : 0)
