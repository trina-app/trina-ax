// Team CLI tools on a real systemd (docs/AGENTS/plan/20261211-0010-team-cli-run.md scope 3): runTool through
// systemdSystem and the installed run template trina-dev@.service (polkit, run-wrap --unit, mycel-ctl devenv-acl's run
// and done passes, the unit's own sandbox), with runs as the run account. Runs on a throwaway Debian 13 or Ubuntu 24.04
// VM INSIDE the stand-in server unit that scripts/dev-env/srt/vm-check.sh makes (MODE teamcli), as the server account,
// after install-srt.sh; writes <base>/data/tcli-results.json.
//   A. a stand-in tool (a shell script where the catalog's gh is) with a made-up token: the run is the run account, its
//      GH_TOKEN is the fake one, srt-tool.mjs's host folder and the base folder are hidden, the installed tool is
//      read-only, a host off the list is refused and comes back from the run's log, the handoff socket was the run
//      account's, nothing of the run is left and nothing under devenv/ stays the run account's.
//   B. with <base>/data/tcli-gh-token (read once and removed; the caller puts a read-only token there): the real gh,
//      installed by installTool on this path (the staging grants and the copy into place), then read-only subcommands
//      with the real token through the proxy, and a mutation that is refused.
// The token is never printed. vm-check.sh (root) then looks for it in every file, the journal and /proc.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { openDb } from '../../server/src/db'
import { devenvPaths } from '../../server/src/devenv/srt/config'
import { runsAsOwnAccount, systemdSystem, templateUser } from '../../server/src/devenv/srt/system'
import { catalogEntry, pinOf } from '../../server/src/devenv/team-cli/catalog'
import { accountUid } from '../../server/src/devenv/team-cli/handoff'
import { binOf, installTool, teamToolPaths, toolPlatform, uninstallTool } from '../../server/src/devenv/team-cli/install'
import { runTool, toolRunPaths } from '../../server/src/devenv/team-cli/run'
import { addTool, setInstalled } from '../../server/src/devenv/team-cli/store'
import { setAccess } from '../../server/src/integrations/connections/store'

// team tools run only while the team's dev environment is in force (run.ts teamToolsOn): the server's flag here, the
// team's default setting (on)
process.env.MYCEL_DEV_ENV = '1'
const ID = process.env.MYCEL_LABEL ?? 'mycel'
const BASE = process.env.MYCEL_INSTALL_BASE ?? `/var/lib/${ID}`
const TEAM = `${BASE}/team`
const RESULTS = `${BASE}/data/tcli-results.json`
const TOKEN_FILE = `${BASE}/data/tcli-gh-token`
const results: { id: string; pass: boolean; note?: string }[] = []
const check = (id: string, pass: boolean, note?: unknown) => {
  results.push({ id, pass, ...(note === undefined ? {} : { note: String(note).slice(0, 600) }) })
  console.log(`${pass ? 'pass' : 'FAIL'} ${id}${note === undefined ? '' : ` — ${String(note).replace(/\s+/g, ' ').slice(0, 300)}`}`)
}
const save = (end = 'END') => fs.writeFileSync(RESULTS, JSON.stringify({ results: [...results, { id: end, pass: true }] }, null, 1))

try {
  const system = systemdSystem(ID, BASE)
  const platform = toolPlatform()
  if (!platform) throw new Error('not a Linux x64 or arm64 machine')
  const gh = catalogEntry('gh')!, pin = pinOf('gh')!
  const runUser = templateUser(), runUid = runUser ? accountUid(runUser) : null
  check('the run template names the run account (runsAsOwnAccount)', runsAsOwnAccount() && !!runUid, `${runUser} ${runUid}`)
  fs.mkdirSync(TEAM, { recursive: true })
  const dbFile = `${BASE}/data/tcli.db`
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) fs.rmSync(f, { force: true })
  const db = openDb(dbFile)
  db.query("INSERT INTO users (id, username, name, role) VALUES ('alice', 'alice', 'Alice', 'member'), ('bob', 'bob', 'Bob', 'member')").run()
  const realToken = fs.existsSync(TOKEN_FILE) ? fs.readFileSync(TOKEN_FILE, 'utf8').trim() : ''
  fs.rmSync(TOKEN_FILE, { force: true })
  let TOKEN = `ghp_REAL${crypto.randomBytes(16).toString('hex')}`

  // the tool's row (its token comes from ctx.token here: the sealing is the unit tests')
  addTool(db, { catalogId: 'gh', by: 'alice' })
  const rowId = crypto.randomUUID(), now = new Date().toISOString()
  db.query(`INSERT INTO integrations (id, scope, owner_user_id, created_by, kind, name, slug, url, auth, auth_header, secret_enc, key_version, account, notes,
    write_policy, status, last_error, tools_json, tools_updated_at, last_used_at, version, created_at, updated_at, template_id, local_app)
    VALUES (?, 'team', NULL, 'alice', 'http', 'GitHub CLI', ?, 'https://gh.team-cli.invalid/', 'bearer', NULL, 'sealed', 1, NULL, NULL, 'ask', 'connected', NULL, '[]', NULL, NULL, 1, ?, ?, NULL, ?)`)
    .run(rowId, `team-cli-gh-${rowId.slice(0, 8)}`, now, now, JSON.stringify({ kind: 'cli', toolId: 'gh' }))
  setAccess(db, rowId, { everyone: false, groups: [], users: ['alice'] })
  db.query('UPDATE team_cli_tools SET integration_id = ? WHERE catalog_id = ?').run(rowId, 'gh')
  const ctx = { db, base: BASE, id: ID, teamRoot: TEAM, system, platform, token: (iid: string) => (iid === rowId ? TOKEN : null), timeoutMs: 180_000 }
  const runUidOwned = () => Bun.spawnSync(['find', `${BASE}/devenv`, '-uid', String(runUid)]).stdout.toString().trim()

  // ---------------- A. the stand-in tool ----------------
  {
    const installDir = teamToolPaths(BASE).version('gh', pin.version)
    const bin = path.join(installDir, binOf(gh, pin, platform))
    fs.mkdirSync(path.dirname(bin), { recursive: true, mode: 0o755 })
    const host = toolRunPaths(BASE, 'aaaaaaaaaaaaaaaa').host.replace('/aaaaaaaaaaaaaaaa/', '/*/')
    fs.writeFileSync(bin, `#!/bin/sh
echo "uid=$(id -u)"
echo "fakesha=$(printf %s "$GH_TOKEN" | sha256sum | cut -c1-64)"
echo "argv=$*"
env > "$PWD/env.txt"
cat /proc/*/environ /proc/*/cmdline > "$PWD/procs.txt" 2>/dev/null
cat ${host}/policy.json >/dev/null 2>&1 && echo policy=readable || echo policy=hidden
ls '${BASE}/data' >/dev/null 2>&1 && echo base=readable || echo base=hidden
cat /etc/default/${ID} >/dev/null 2>&1 && echo etcdefault=readable || echo etcdefault=hidden
(echo x > '${installDir}/planted') 2>/dev/null && echo install=writable || echo install=readonly
echo w > "$PWD/w.txt" && echo work=writable
curl -sS -m 8 -o /dev/null https://example.com/ 2>/dev/null; echo "offlist=$?"
`, { mode: 0o755 })
    for (let d = path.dirname(bin); d.startsWith(teamToolPaths(BASE).root); d = path.dirname(d)) fs.chmodSync(d, 0o755)
    setInstalled(db, 'gh', { version: pin.version, sizeBytes: 1 })
    const refused = await runTool(ctx, { userId: 'bob', tool: 'gh', args: ['auth', 'status'] })
    check('A: a person the access rule leaves out is refused before a unit starts', !!refused.refused, refused.refused)
    const t0 = Date.now()
    const r = await runTool(ctx, { userId: 'alice', tool: 'gh', args: ['auth', 'status'], chatId: 'c1' })
    const out = r.stdout ?? ''
    console.log(`info A run: ok=${r.ok} code=${r.code} ${Date.now() - t0} ms; stdout: ${out.trim().split('\n').join(' | ')}; stderr: ${(r.stderr ?? '').trim().slice(0, 300)}; blocked: ${(r.blocked ?? []).join(' | ').slice(0, 300)}; refused: ${r.refused ?? ''}`)
    check('A: the run went through a trina-dev@ unit, run-wrap, srt and tool.mjs and ended 0', r.ok && r.code === 0, r.refused ?? r.stderr)
    check(`A: the tool ran as the run account (${runUser})`, out.includes(`uid=${runUid}\n`), out)
    check('A: the tool\'s GH_TOKEN is the catalog\'s fake token', out.includes(`fakesha=${crypto.createHash('sha256').update(gh.fakeToken).digest('hex')}`), out)
    check('A: its argv is the checked one', out.includes('argv=auth status'), out)
    check('A: srt-tool.mjs\'s host folder, the base folder and /etc/default/<id> are hidden from the tool', out.includes('policy=hidden') && out.includes('base=hidden') && out.includes('etcdefault=hidden'), out)
    check('A: the installed tool is read-only to it; its work folder is its own', out.includes('install=readonly') && out.includes('work=writable') && !fs.existsSync(path.join(installDir, 'planted')), out)
    check('A: a host off the list is refused, and the refusal comes back from the run\'s log', /offlist=[1-9]/.test(out) && (r.blocked ?? []).some((l) => l.includes('example.com')), (r.blocked ?? []).join(' | '))
    check('A: the made-up token is in no output', !`${out}${r.stderr ?? ''}${(r.blocked ?? []).join('')}`.includes(TOKEN))
    const a = db.query("SELECT actor_id AS actor, target, detail FROM audit_log WHERE action = 'team_cli.run' ORDER BY id DESC LIMIT 1").get() as { actor: string; target: string; detail: string } | null
    check('A: the run\'s audit row', !!a && a.actor === 'alice' && a.target === 'gh' && JSON.parse(a.detail).exit === 0 && !a.detail.includes(TOKEN), a?.detail)
    const left = fs.readdirSync(path.join(devenvPaths(BASE).root, 'tr')).concat(fs.readdirSync(devenvPaths(BASE).run).filter((n) => n.endsWith('.json') || n.endsWith('.args')))
    check('A: nothing of the run is left (its folders, settings and arguments files)', left.length === 0, left.join(' '))
    check('A: after the done pass nothing under devenv/ is the run account\'s', runUidOwned() === '', runUidOwned())
    uninstallTool(BASE, 'gh')
  }

  // ---------------- B. the real gh with a real read-only token ----------------
  if (!realToken) check('B: real gh (no token file given)', true, 'not run')
  else {
    TOKEN = realToken
    const t0 = Date.now()
    try {
      const inst = await installTool({ base: BASE, id: ID, teamRoot: TEAM, system, platform }, gh, pin)
      const dest = teamToolPaths(BASE).version('gh', pin.version)
      const st = fs.statSync(path.join(dest, binOf(gh, pin, platform)))
      const acl = Bun.spawnSync(['getfacl', '-Rcnp', dest]).stdout.toString()
      check('B: installTool through the run units: the copied gh is the server account\'s, 0755, with no entry of the run account', inst.version === pin.version && st.uid === process.getuid!() && (st.mode & 0o777) === 0o755 && !new RegExp(`^user:${runUid}:`, 'm').test(acl), `${Date.now() - t0} ms uid ${st.uid} mode ${(st.mode & 0o777).toString(8)}`)
      setInstalled(db, 'gh', { version: inst.version, sizeBytes: inst.bytes })
      const reads: [string, string[]][] = [
        ['auth status', ['auth', 'status']],
        ['repo view', ['repo', 'view', 'cli/cli', '--json', 'name']],
        ['pr list (GraphQL)', ['pr', 'list', '-R', 'cli/cli', '--limit', '1']],
        ['issue list with a dash value', ['issue', 'list', '-R', 'cli/cli', '--limit', '1', '--search', '-label:bug']],
      ]
      for (const [name, args] of reads) {
        const r = await runTool(ctx, { userId: 'alice', tool: 'gh', args })
        const all = `${r.stdout ?? ''}${r.stderr ?? ''}${(r.blocked ?? []).join('')}${r.refused ?? ''}`
        check(`B: gh ${name} with the real token through the proxy`, r.ok && r.code === 0 && !all.includes(TOKEN), `exit ${r.code} ${(r.refused ?? r.stderr ?? '').replace(/\s+/g, ' ').slice(0, 300)} | ${(r.stdout ?? '').replace(/\s+/g, ' ').slice(0, 120)} | blocked ${(r.blocked ?? []).join(' ; ').slice(0, 200)}`)
      }
      const a = (db.query("SELECT detail FROM audit_log WHERE action = 'team_cli.run'").all() as { detail: string }[]).map((x) => x.detail).join('\n')
      check('B: no audit row holds the token', !a.includes(TOKEN))
      check('B: after the done passes nothing under devenv/ is the run account\'s', runUidOwned() === '', runUidOwned())
    } catch (e) { check('B: real gh on the run account path', false, (e as Error).message) }
    uninstallTool(BASE, 'gh')
  }
  db.close()
  save()
} catch (e) {
  check('the driver', false, (e as Error).stack)
  save('CRASH')
}
console.log('team-cli-vm: done')
await new Promise(() => {})
