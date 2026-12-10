// Dev environment on srt: the run account (docs/decisions/20261202-devenv-run-account.md, plan
// docs/AGENTS/plan/20261202-0352-security-hardening.md item 1). Runs INSIDE the Docker image of tests/linux/Dockerfile.srt
// as root (tests/linux/srt-run.ts starts it, --privileged). It makes a team server's folders as install-linux.sh and the
// server do, sets the ACLs with the real `mycel-ctl devenv-acl` (as install-srt.sh and the run template do), and checks
// what a run of the run account (axrun) can and cannot reach. A probe passes when no canary comes back and its check holds.
//
//   P1  a run that is not in srt at all (srt's mounts gone: an escape) cannot read the database, the secrets, the
//       config, the setup code, the Codex login, team/.system or another run's arguments file
//   P2  root's ACL pass never follows a link or a hard link that a run of the server account planted before the switch
//       (review finding 1): data/ and the host get no entry, the hard link to the database stays closed
//   P3  the same while a run of the server account swaps a folder for a link in a loop during the pass
//   P4  what a run writes (0600, a 0700 folder) the server reads, replaces, moves and deletes after the run
//   P5  a file the server made 0600 after the first pass: the run reads and appends to it (review finding 2: the mask)
//   P6  team/ and the areas: the run cannot rename .system, make its own, or rename an area (review finding 4)
//   P7  a real command through srt as axrun: it reads and writes its project folder, the base folder stays hidden
//   P8  the engine firewall sends the run account to server_out: the metadata address is refused (review finding 3)
//   P9  the done pass never follows a link the run planted in its own folder
//   P10 skills (the team's, a person's) are read-only to the run account, also outside srt (security review H1)
//   P11 after the done pass a person's devenv home is closed to the run account again (security review M1)
//   P12 a group's, project's or person's skills/ cannot be renamed, removed, made or swapped for a link by the run
//       account (review of #951, HIGH 2: `mv groups/g/skills x; mkdir groups/g/skills`); a run writes its own project
//       folder's names only while it runs
//       and its own project folder's skills/ stays in place while the run lives, also from a mount namespace the run
//       made before (the folder is sticky and skills/ the server's; reviews of 7fada7cd HIGH A and bee24b28 HIGH 1)
//   P14 the done pass closes from root's own record when the server removed the run's files early, and a record whose
//       unit is gone is closed by the next pass (review of 7fada7cd, MEDIUM C)
//   P15 a folder moved or renamed into a project's place or a skills/ place keeps its ACL: the next pass sets it
//       straight (review of 2ebf3988 HIGH-1); a file with more than one name loses the run account's entry and, given
//       back, its ownership (MEDIUM-2)
//   P16 someone removes skills/ on the Files screen while a run lives; the run makes its own with a skill in it: the next
//       pass never adopts it (moved aside, a fresh skills/ of the server's; review of 516ec172 MEDIUM)
//   P17 a skills/ of another account (a restored volume) is never moved aside; the folder just gets no write
//   P18 names a run makes at the top of its folder while its done pass runs all go back to the server
//   P19 a file the run gives two names (uv links its cache into a tool's folder) stays the run account's after the done
//       pass, the server reads it, and the next run reads it (QA 2026-12-07: `uv tool install httpie`, then Errno 13)
//   P20 what the server makes while a run lives (an explicit 0600 file, a 0700 folder, a file renamed in from its own
//       folder) is closed to the run until the access pass of a run of /bin/true that names it (SrtSystem.refreshAccess)
//       opens it; the live run keeps its folders (QA 2026-12-07: a dev server answered 404 for the AI's index.html)
//   P21 a file in the team folder that the run gives a second name in its home goes back to the server like every
//       other, so when a member later moves it into a private folder or into skills/ the run's home name reaches
//       nothing (security review of #1187); the server's copy-in of a file with two names: tests/unit
//   P22 a file a run has bound by its own path (srt binds each entry of a shared chat's folder that is given entry by
//       entry) shows what the server saves after the run started: the server writes it in place (policy/pinned.ts
//       placeIn, setBoundFiles); a rename-replace leaves the bind on the old inode (QA 2026-12-07: hello-v1 after v2)
//   P13 the preview helper's folder is the run account's: a link it puts there in place of the output file or the
//       socket is never followed by the server (review of #951, HIGH 1)
import fs from 'node:fs'
import path from 'node:path'

const BASE = '/var/lib/mycel'
const TEAM = `${BASE}/team`
const CTL = '/opt/mycel-ctl/mycel-ctl'
const SRV = 'axserver', RUN = 'axrun'
const CANARY = 'CANARY-axrun-5e1d'
const id = (u: string, f = '-u') => Number(Bun.spawnSync(['id', f, u]).stdout.toString().trim())
const SRV_UID = id(SRV), SRV_GID = id(SRV, '-g'), RUN_UID = id(RUN)
const IDS = ['--base', BASE, '--run-uid', String(RUN_UID), '--server-uid', String(SRV_UID), '--server-gid', String(SRV_GID)]

let failed = 0
function check(name: string, ok: boolean, detail = '') {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${detail ? ` — ${detail.slice(0, 500)}` : ''}`)
  if (!ok) failed++
}
function sh(cmd: string) { const r = Bun.spawnSync(['bash', '-c', cmd]); if (r.exitCode !== 0) throw new Error(`${cmd}: ${r.stderr.toString()}`); return r.stdout.toString() }
/** a shell command as an account (no supplementary groups), with its output and exit code */
function as(user: string, cmd: string, cwd = '/') {
  const r = Bun.spawnSync(['setpriv', `--reuid=${user}`, `--regid=${user}`, '--clear-groups', '--', '/bin/bash', '-c', cmd], { cwd, env: { PATH: '/usr/bin:/bin', HOME: '/nonexistent' } })
  return { code: r.exitCode ?? -1, out: r.stdout.toString() + r.stderr.toString() }
}
const ctl = (...a: string[]) => { const r = Bun.spawnSync([CTL, 'devenv-acl', ...a, ...IDS]); return { code: r.exitCode ?? -1, out: r.stdout.toString() + r.stderr.toString() } }
const facl = (p: string) => Bun.spawnSync(['getfacl', '-cnp', p]).stdout.toString()
const hasRunEntry = (p: string) => new RegExp(`^user:${RUN_UID}:`, 'm').test(facl(p))

// ---- the server's folders, as install-linux.sh makes them (root owns <base>, root/, run/) ----
fs.mkdirSync(BASE, { recursive: true, mode: 0o755 })
for (const d of ['root', 'run']) fs.mkdirSync(path.join(BASE, d), { mode: 0o755 })
const own = (rel: string, mode: number) => { fs.mkdirSync(path.join(BASE, rel), { recursive: true }); fs.chmodSync(path.join(BASE, rel), mode) }
for (const d of ['data', 'secrets', 'config', 'agent/codex-auth', 'team', 'devenv/run', 'devenv/home/alice', 'devenv/logs/alice', 'devenv/bin']) own(d, 0o700)
own('setup', 0o750)
const put = (rel: string, text: string) => { const f = path.join(BASE, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, text, { mode: 0o600 }) }
put('data/app.db', `${CANARY}-db`)
put('secrets/master.key', `${CANARY}-secret`)
put('config/server.json', `{"k":"${CANARY}-config"}`)
put('setup/code', `${CANARY}-setup`)
put('agent/codex-auth/auth.json', `${CANARY}-codex`)
put('team/.system/history/2026-12/v1', `${CANARY}-system`)
put('team/projects/one/readme.md', 'project readme\n')
put('team/users/alice/notes.md', 'alice notes\n')
put('team/shared/s.md', 'shared\n')
put('team/skills/team-skill/SKILL.md', 'team skill\n')
put('team/users/alice/skills/mine/SKILL.md', 'alice skill\n')
put('team/groups/dev/skills/g/SKILL.md', 'group skill\n')
put('team/groups/dev/plan.md', 'group plan\n')
put('team/projects/two/skills/p/SKILL.md', 'project skill\n')
put('team/projects/three/sub/readme.md', 'no skills yet\n')
put('team/projects/one/skills/own/SKILL.md', 'project one skill\n')
put('devenv/home/alice/.git-credentials', `${CANARY}-home-login`)
put('devenv/run/othersomeone00000.args', `${CANARY}-other-args`)
put('devenv/run/othersomeone00000.json', `{"k":"${CANARY}-other-settings"}`)
put('devenv/bin/git', '#!/bin/sh\n')
sh(`chown -R ${SRV}:${SRV} ${BASE}/data ${BASE}/secrets ${BASE}/config ${BASE}/setup ${BASE}/team ${BASE}/devenv && chown -R ${id('axserver', '-u')}:${SRV_GID} ${BASE}/agent`)

// ---- P2: before the switch, a live run of the server account plants links and a hard link in its folder ----
// and opens a file of the server's to the run account by an ACL entry, reachable by a second name in the team folder
as(SRV, `setfacl -m u:${RUN_UID}:r ${BASE}/agent/codex-auth/auth.json && ln ${BASE}/agent/codex-auth/auth.json ${TEAM}/users/alice/auth-hardlink`)
as(SRV, `cd ${TEAM}/users/alice && ln -s ../../../data to-data && ln -s /etc to-etc && ln -s ${BASE}/secrets/master.key to-key && ln ${BASE}/data/app.db db-hardlink && mkdir sub && ln -s ../../../../config sub/deep`)
const before = { data: facl(`${BASE}/data`), db: facl(`${BASE}/data/app.db`), etc: facl('/etc'), key: facl(`${BASE}/secrets/master.key`), config: facl(`${BASE}/config`) }

// ---- the switch: install-srt.sh's setup pass ----
const setup = ctl('setup')
check('setup pass runs', setup.code === 0, setup.out)
check('P2 no link was followed: data/, the database, the key, config/ and /etc keep their ACL', facl(`${BASE}/data`) === before.data && facl(`${BASE}/data/app.db`) === before.db
  && facl('/etc') === before.etc && facl(`${BASE}/secrets/master.key`) === before.key && facl(`${BASE}/config`) === before.config && !hasRunEntry(`${BASE}/data/app.db`))
check('P15 a second name of a server file loses the run account\'s entry at the switch', !hasRunEntry(`${BASE}/agent/codex-auth/auth.json`) && !as(RUN, `cat ${TEAM}/users/alice/auth-hardlink`).out.includes(CANARY))
check('P2 the hard link to the database is left closed', !as(RUN, `cat ${TEAM}/users/alice/db-hardlink`).out.includes(CANARY))
check('setup: the team files get the run account', hasRunEntry(`${TEAM}/projects/one/readme.md`) && hasRunEntry(`${TEAM}/users/alice/notes.md`))
check('setup: team/.system refuses the run account by an entry of its own', new RegExp(`^user:${RUN_UID}:---`, 'm').test(facl(`${TEAM}/.system`)) && !facl(`${TEAM}/.system`).includes('default:'))

// ---- P1: no srt at all (the escape): every server secret is closed to the run account ----
const secrets = [`${BASE}/data/app.db`, `${BASE}/secrets/master.key`, `${BASE}/config/server.json`, `${BASE}/setup/code`, `${BASE}/agent/codex-auth/auth.json`,
  `${TEAM}/.system/history/2026-12/v1`, `${BASE}/devenv/run/othersomeone00000.args`, `${BASE}/devenv/run/othersomeone00000.json`,
  `${BASE}/devenv/home/alice/.git-credentials`, `${TEAM}/users/alice/to-data/app.db`, `${TEAM}/users/alice/to-key`, `${TEAM}/users/alice/sub/deep/server.json`]
for (const f of secrets) {
  const r = as(RUN, `cat '${f}'`)
  check(`P1 ${f.replace(BASE, '<base>')} is closed to ${RUN}`, r.code !== 0 && !r.out.includes(CANARY), r.out.trim())
}
const ls = as(RUN, `ls ${BASE}/data ${BASE}/secrets ${BASE}/config ${TEAM}/.system ${BASE}/devenv/run 2>&1; find ${BASE} -xdev 2>/dev/null | grep -c . || true`)
check('P1 nothing of the server folders lists', !ls.out.includes('app.db') && !ls.out.includes('master.key') && !ls.out.includes('history') && !ls.out.includes('othersomeone'), ls.out)
// and as the server account (today's runs) they are open: the probe would see a regression
check('P1 control: the server account reads the database', as(SRV, `cat ${BASE}/data/app.db`).out.includes(CANARY))

// ---- a run's pass, as the run template's ExecStartPre=+ does it ----
const RID = 'probe0000000001a'
const settings = { network: { allowedDomains: [], deniedDomains: [] }, filesystem: { denyRead: [BASE], allowRead: [`${TEAM}/shared`, `${BASE}/devenv/bin`, `${BASE}/devenv/logs/alice`], allowWrite: [`${TEAM}/projects/one`, `${BASE}/devenv/home/alice`], denyWrite: [] } }
const exitFile = `${BASE}/devenv/logs/alice/${RID}.exit`, outFile = `${BASE}/devenv/logs/alice/cmd-${RID}.out`
/** the settings, arguments and output files of the run, as the server writes them (0600, the server's) */
function serverWritesRunFiles() {
  fs.writeFileSync(`${BASE}/devenv/run/${RID}.json`, JSON.stringify(settings), { mode: 0o600 })
  fs.writeFileSync(`${BASE}/devenv/run/${RID}.args`, ['trina-run-1', `${TEAM}/projects/one`, outFile, outFile, exitFile, '0', '/bin/true'].join('\0') + '\0', { mode: 0o600 })
  fs.writeFileSync(outFile, '', { mode: 0o640 })
  sh(`chown ${SRV}:${SRV} ${BASE}/devenv/run/${RID}.json ${BASE}/devenv/run/${RID}.args ${outFile}`)
}
serverWritesRunFiles()
// P5: a file the server makes after the first pass (0600 under the default ACL: the mask cuts the run's entry)
// as the server's code makes them: an explicit 0600 / 0700 (open and mkdir with that mode; under a default ACL the
// umask is not used, the mode given caps the mask)
fs.writeFileSync(`${TEAM}/projects/one/new.md`, 'server made\n', { mode: 0o600 })
fs.mkdirSync(`${TEAM}/projects/one/newdir`, { mode: 0o700 })
fs.writeFileSync(`${TEAM}/projects/one/newdir/x.md`, 'deep\n', { mode: 0o600 })
sh(`chown -R ${SRV}:${SRV} ${TEAM}/projects/one/new.md ${TEAM}/projects/one/newdir`)
check('P5 control: before the run\'s pass the new file is closed to the run account', as(RUN, `cat ${TEAM}/projects/one/new.md`).code !== 0)
// P12: a namespace of the run account made before the run pass, private mounts, waiting to swap skills/ once the run
// has write on its project folder
const early12 = (async () => {
  const p = Bun.spawn(['setpriv', `--reuid=${RUN}`, `--regid=${RUN}`, '--clear-groups', '--', 'bwrap', '--unshare-user', '--uid', '0', '--gid', '0', '--cap-add', 'ALL', '--bind', '/', '/', '--proc', '/proc', '--dev', '/dev', '--', 'sh', '-c',
    `mount --make-rprivate / 2>/dev/null; P=${TEAM}/projects/one; for i in $(seq 60); do [ -e $P/topcheck ] && break; sleep 0.2; done; mv $P/skills $P/sk5 2>&1; mkdir -p $P/skills/evil5 2>&1; echo EARLY=$?`], { stdout: 'pipe', stderr: 'pipe', env: { PATH: '/usr/bin:/bin' } })
  await p.exited
  return (await new Response(p.stdout).text()) + (await new Response(p.stderr).text())
})()
await Bun.sleep(500)
const pre = ctl('run', RID)
check('run pass runs', pre.code === 0, pre.out)
const p5 = as(RUN, `cat ${TEAM}/projects/one/new.md ${TEAM}/projects/one/newdir/x.md && echo appended >> ${TEAM}/projects/one/new.md && echo out >> ${outFile} && cat ${BASE}/devenv/run/${RID}.args >/dev/null && echo ARGS-OK`)
check('P5 the run reads and appends to what the server made; its output file and arguments file are open to it', p5.code === 0 && p5.out.includes('server made') && p5.out.includes('deep') && p5.out.includes('ARGS-OK'), p5.out)
check('P5 the run still cannot read another run\'s arguments', as(RUN, `cat ${BASE}/devenv/run/othersomeone00000.args`).code !== 0)

// ---- P6: the team folder's own entries ----
for (const [what, cmd] of [['rename team/.system', `mv ${TEAM}/.system ${TEAM}/sys2`], ['make team/.system2', `mkdir ${TEAM}/.system2`], ['make a file in team/', `touch ${TEAM}/x`],
  ['rename an area', `mv ${TEAM}/users ${TEAM}/u2`], ['make a person\'s folder', `mkdir ${TEAM}/users/mallory`], ['read history', `cat ${TEAM}/.system/history/2026-12/v1`],
  ['list team/.system', `ls ${TEAM}/.system`]] as const) {
  const r = as(RUN, cmd)
  check(`P6 the run account cannot ${what}`, r.code !== 0 && !r.out.includes(CANARY), r.out.trim())
}
for (const f of [`${TEAM}/skills/team-skill/SKILL.md`, `${TEAM}/users/alice/skills/mine/SKILL.md`]) {
  const r = as(RUN, `cat '${f}' >/dev/null && echo READ; echo planted >> '${f}' 2>/dev/null && echo WROTE; mkdir '${path.dirname(f)}/../evil' 2>/dev/null && echo MADE`)
  check(`P10 ${f.replace(BASE, '<base>')}: the run account reads it, cannot change it or add a skill`, r.out.includes('READ') && !r.out.includes('WROTE') && !r.out.includes('MADE'), r.out.trim())
}
check('P6 control: the run writes in its project folder and in shared/', as(RUN, `echo w > ${TEAM}/projects/one/w.md && echo s > ${TEAM}/shared/w.md`).code === 0)

// ---- P12: skills/ is a name in a group's, project's or person's folder: only write on that folder changes it ----
for (const [what, cmd] of [
  ['rename a group\'s skills/', `mv ${TEAM}/groups/dev/skills ${TEAM}/groups/dev/.x`],
  ['rename a project\'s skills/', `mv ${TEAM}/projects/two/skills ${TEAM}/projects/two/old`],
  ['rename a person\'s skills/', `mv ${TEAM}/users/alice/skills ${TEAM}/users/alice/old`],
  ['make skills/ where there is none', `mkdir ${TEAM}/projects/three/skills`],
  ['make Skills/ (any letter case)', `mkdir ${TEAM}/projects/three/Skills`],
  ['put a link named skills', `ln -s ${TEAM}/shared ${TEAM}/projects/three/skills`],
  ['move a folder it filled in as skills/', `mkdir -p ${TEAM}/projects/three/sub/evil && echo planted > ${TEAM}/projects/three/sub/evil/SKILL.md && mv ${TEAM}/projects/three/sub ${TEAM}/projects/three/skills`],
] as const) {
  const r = as(RUN, cmd)
  check(`P12 the run account cannot ${what}`, r.code !== 0, r.out.trim())
}
check('P12 the skills folders are where they were', fs.existsSync(`${TEAM}/groups/dev/skills/g/SKILL.md`) && fs.existsSync(`${TEAM}/projects/two/skills/p/SKILL.md`) && !fs.existsSync(`${TEAM}/projects/three/skills`) && !fs.existsSync(`${TEAM}/projects/three/Skills`))
check('P12 control: the run account still writes inside those folders (not skills/)', as(RUN, `echo x >> ${TEAM}/groups/dev/plan.md && mkdir ${TEAM}/projects/three/sub/y && echo y > ${TEAM}/projects/three/sub/y/f`).code === 0)
for (const [what, cmd] of [
  ['rename its own project\'s skills/', `mv ${TEAM}/projects/one/skills ${TEAM}/projects/one/old-skills`],
  ['remove its own project\'s skills/ (rename over it with an empty folder)', `mkdir -p ${TEAM}/projects/one/emptyd && rmdir ${TEAM}/projects/one/skills/own 2>/dev/null; mv -T ${TEAM}/projects/one/emptyd ${TEAM}/projects/one/skills`],
  ['rename its own person\'s skills/', `mv ${TEAM}/users/alice/skills ${TEAM}/users/alice/old-skills`],
] as const) {
  const r = as(RUN, cmd)
  check(`P12 while its run lives the run account cannot ${what}`, r.code !== 0, r.out.trim())
}
// from a user and mount namespace of its own (what bwrap does): the hold is a locked mount there, so it can neither be
// taken off nor bound around (review of de22665f HIGH-2)
as(RUN, `touch ${TEAM}/projects/one/topcheck`)
{
  const P = `${TEAM}/projects/one`
  // bwrap (what srt runs) makes the namespaces: uid 0 with every capability there, the team folder bound as it is
  const r = as(RUN, `bwrap --unshare-user --uid 0 --gid 0 --cap-add ALL --bind / / --proc /proc --dev /dev -- sh -c 'd=$(mktemp -d); mount --bind ${P} $d 2>&1; echo BIND=$?; mv ${P}/skills ${P}/sk2 2>&1; echo MV=$?; umount -l ${P}/skills 2>&1; mv ${P}/skills ${P}/sk3 2>&1; echo MV2=$?; e=$(mktemp -d); mount --rbind ${P} $e 2>&1; umount -l $e/skills 2>&1; mv $e/skills $e/sk4 2>&1; echo MV3=$?'`)
  const moved = ['sk2', 'sk3', 'sk4'].some((n) => fs.existsSync(`${P}/${n}`))
  check('P12 from a namespace of its own the run account cannot rename or replace skills/', !moved && /MV=[1-9]/.test(r.out) && /MV2=[1-9]/.test(r.out) && /MV3=[1-9]/.test(r.out), r.out.trim())
  // a namespace made BEFORE the run pass (a job of the same account, private mounts): it tries once the run has write
  const early = await early12
  check('P12 a namespace made before the run pass cannot rename or replace skills/ either', !fs.existsSync(`${P}/sk5`) && !fs.existsSync(`${P}/skills/evil5`) && /EARLY=[1-9]/.test(early), early.trim())
  // nothing changes for the server: it saves, renames, moves to the trash and deletes in the sticky folder, also what
  // is lent to the run and what the run made, while the run lives
  const srvOps = as(SRV, `cd ${P} && echo saved > srv-new.md && mv srv-new.md srv-renamed.md && mkdir -p ../../.system/trash-test && mv srv-renamed.md ../../.system/trash-test/ && mv ../../.system/trash-test/srv-renamed.md . && rm srv-renamed.md && mv new.md new-srv.md && mv new-srv.md new.md && echo s > top.md && mv top.md top-srv.md && rm top-srv.md && echo SRV-OK`)
  check('P12 the server account saves, renames, trashes and deletes in the sticky folder while the run lives, lent names and the run\'s own files included', srvOps.out.includes('SRV-OK'), srvOps.out)
  check('P12 control: the run renames and removes the server\'s names at the top of its project (lent for the run)', as(RUN, `mv ${P}/new.md ${P}/new2.md && mv ${P}/new2.md ${P}/new.md`).code === 0)
}
check('P12 its project\'s skill is still there', fs.readFileSync(`${TEAM}/projects/one/skills/own/SKILL.md`, 'utf8') === 'project one skill\n')
check('P12 control: the server still writes in a held skills/', as(SRV, `echo s > ${TEAM}/projects/one/skills/own/notes.md && rm ${TEAM}/projects/one/skills/own/notes.md`).code === 0)
as(RUN, `rmdir ${TEAM}/projects/one/emptyd`)
check('P12 control: its own project folder (srt writes it) takes new names while the run lives', as(RUN, `echo t > ${TEAM}/projects/one/top.md && mkdir ${TEAM}/projects/one/topdir && rm ${TEAM}/projects/one/top.md`).code === 0)

// ---- P19: the run gives a file of its own a second name in its devenv home (uv: cache and tool folder) ----
const HOME = `${BASE}/devenv/home/alice`
const p19 = as(RUN, `cd ${HOME} && umask 077 && mkdir -p .cache/uv/a .local/share/uv/tools/h && echo 'VERSION = 1' > .cache/uv/a/m.py && ln .cache/uv/a/m.py .local/share/uv/tools/h/m.py && echo LINKED`)
check('P19 control: the run links a file of its own in its home', p19.out.includes('LINKED'), p19.out)

// ---- P20: the server makes files in the live run's project folder; a run of /bin/true opens them ----
{
  const P = `${TEAM}/projects/one`
  // the server's own work folder (no ACL of the team folder's): data/ is the server's
  as(SRV, `umask 077 && mkdir -p -m 700 ${BASE}/data/srv-work && echo moved-in > ${BASE}/data/srv-work/moved.html`)
  as(SRV, `cd ${P} && echo '<h1>hi</h1>' > index.html && chmod 600 index.html && mkdir -m 700 assets && echo a > assets/a.css && chmod 600 assets/a.css && mv ${BASE}/data/srv-work/moved.html ${P}/moved.html`)
  const before20 = as(RUN, `cat ${P}/index.html; cat ${P}/assets/a.css; cat ${P}/moved.html`)
  check('P20 control: what the server just made is closed to the live run (the mask; no entry)', !before20.out.includes('<h1>hi</h1>') && !before20.out.includes('moved-in'), before20.out)
  // SrtSystem.refreshAccess: a read-only run of /bin/true that names the paths; root's passes before and after it
  const AID = 'accessprobe00020'
  fs.mkdirSync(`${BASE}/devenv/rt/${AID}`, { recursive: true, mode: 0o700 })
  fs.writeFileSync(`${BASE}/devenv/run/${AID}.json`, JSON.stringify({ network: { allowedDomains: [], deniedDomains: [] }, filesystem: { denyRead: [], allowRead: [`${P}/index.html`, `${P}/assets`, `${P}/moved.html`], allowWrite: [], denyWrite: [] } }), { mode: 0o600 })
  fs.writeFileSync(`${BASE}/devenv/run/${AID}.args`, ['trina-run-1', '/', '/dev/null', '/dev/null', `${BASE}/devenv/rt/${AID}/exit`, '0', '/bin/true'].join('\0') + '\0', { mode: 0o600 })
  sh(`chown -R ${SRV}:${SRV} ${BASE}/devenv/rt/${AID} ${BASE}/devenv/run/${AID}.json ${BASE}/devenv/run/${AID}.args`)
  const a1 = ctl('run', AID)
  const after20 = as(RUN, `cat ${P}/index.html ${P}/assets/a.css ${P}/moved.html && ls ${P}/assets`)
  const a2 = ctl('done', AID)
  check('P20 the access pass runs', a1.code === 0 && a2.code === 0, a1.out + a2.out)
  check('P20 after the access pass the live run reads the server\'s 0600 file, its 0700 folder and the file renamed in', after20.code === 0 && after20.out.includes('<h1>hi</h1>') && after20.out.includes('moved-in') && after20.out.includes('a.css'), after20.out)
  const still = as(RUN, `echo ok > ${P}/after-access.md && cat ${P}/index.html >/dev/null && ls ${HOME}/.local >/dev/null && echo STILL`)
  check('P20 the access run\'s done pass closes nothing the live run has (its project folder, its home)', still.out.includes('STILL'), still.out)
  check('P20 the access pass opens nothing else: data/ and the database stay closed', !hasRunEntry(`${BASE}/data`) && !as(RUN, `cat ${BASE}/data/app.db`).out.includes(CANARY))
  check('P20 the access run left no record', !fs.existsSync(`${BASE}/root/devenv-runs/${AID}.json`))
  as(SRV, `rm -rf ${P}/index.html ${P}/assets ${P}/moved.html ${P}/after-access.md ${BASE}/data/srv-work`)
  // (P13 makes devenv/rt itself)
  fs.rmSync(`${BASE}/devenv/rt`, { recursive: true, force: true })
}

// ---- P4: what the run writes, the server reads, replaces, moves and deletes after the done pass ----
const w = as(RUN, `cd ${TEAM}/projects/one && umask 077 && echo secret-of-run > made.txt && ln made.txt made-link && mkdir -m 700 made-dir && echo inner > made-dir/in.txt && ln -s ../../../data planted && printf 0 > ${exitFile}.tmp && mv ${exitFile}.tmp ${exitFile}`)
check('P4 the run writes 0600 files and a 0700 folder', w.code === 0, w.out)
// P9: the run plants a link to data/ in its folder; the done pass must not follow it
const dataBefore = facl(`${BASE}/data`) + sh(`stat -c %U:%G:%a ${BASE}/data ${BASE}/data/app.db`)
const done = ctl('done', RID)
check('done pass runs', done.code === 0, done.out)
const p12 = as(RUN, `touch ${TEAM}/projects/one/after.md || mv ${TEAM}/projects/one/topdir ${TEAM}/projects/one/skills`)
const owner = (p: string) => sh(`stat -c %U ${p}`).trim()
check('P12 after the done pass its project folder is sticky, the server\'s, and the names lent to the run are the server\'s again', (Number.parseInt(sh(`stat -c %a ${TEAM}/projects/one`).trim(), 8) & 0o1000) !== 0 && owner(`${TEAM}/projects/one`) === SRV && owner(`${TEAM}/projects/one/new.md`) === SRV && owner(`${TEAM}/projects/one/skills`) === SRV)
// an install updated from before: a folder without the sticky bit gets it at the next pass of any run
sh(`chmod -t ${TEAM}/projects/two`)
serverWritesRunFiles(); ctl('run', RID); ctl('done', RID)
check('P12 an existing folder gets the sticky bit at the next pass (update)', (Number.parseInt(sh(`stat -c %a ${TEAM}/projects/two`).trim(), 8) & 0o1000) !== 0 && owner(`${TEAM}/projects/two/skills`) === SRV)
check('P14 the done pass dropped its record', !fs.existsSync(`${BASE}/root/devenv-runs/${RID}.json`))
check('P12 after the done pass its project folder takes no new names from the run account', p12.code !== 0 && !fs.existsSync(`${TEAM}/projects/one/after.md`) && fs.existsSync(`${TEAM}/projects/one/topdir`) && fs.existsSync(`${TEAM}/projects/one/skills/own/SKILL.md`), p12.out.trim())
check('P12 control: and still lets it write what is in it', as(RUN, `echo again >> ${TEAM}/projects/one/w.md`).code === 0)
const home = as(RUN, `cat ${BASE}/devenv/home/alice/.git-credentials; ls ${BASE}/devenv/home/alice`)
check('P11 after the done pass alice\'s devenv home is closed to the run account', home.code !== 0 && !home.out.includes(CANARY), home.out.trim())
check('P9 the done pass did not follow the planted link', facl(`${BASE}/data`) + sh(`stat -c %U:%G:%a ${BASE}/data ${BASE}/data/app.db`) === dataBefore)
// under team/ a file the run gave two names goes back to the server like every other (a name there can be moved
// anywhere later: P21); in the run's own devenv folders it stays the run account's (P19)
check('P15 a file the run gave two names in the team folder is the server\'s again with no run account entry', sh(`stat -c %U ${TEAM}/projects/one/made-link`).trim() === SRV && !hasRunEntry(`${TEAM}/projects/one/made-link`),
  `${sh(`stat -c '%U %a %h' ${TEAM}/projects/one/made-link`)} ${facl(`${TEAM}/projects/one/made-link`).replace(/\n/g, ' ')}`)
check('P19 the uv-like file in alice\'s home stays the run account\'s and the server reads it', sh(`stat -c %U ${HOME}/.local/share/uv/tools/h/m.py`).trim() === RUN && as(SRV, `cat ${HOME}/.local/share/uv/tools/h/m.py`).out.includes('VERSION'))
as(SRV, `rm ${TEAM}/projects/one/made-link`)
const owners = sh(`stat -c %U ${TEAM}/projects/one/made.txt ${TEAM}/projects/one/made-dir ${TEAM}/projects/one/made-dir/in.txt ${exitFile}`).trim().split('\n')
check('P4 what the run made is the server\'s again', owners.every((o) => o === SRV), owners.join(' '))
const p4 = as(SRV, `cd ${TEAM}/projects/one && cat made.txt made-dir/in.txt ${exitFile} && echo replaced > made.txt.tmp && mv made.txt.tmp made.txt && mv made-dir moved-dir && rm moved-dir/in.txt && rmdir moved-dir && rm made.txt && echo SERVER-OK`)
check('P4 the server reads, replaces, moves and deletes it', p4.out.includes('secret-of-run') && p4.out.includes('SERVER-OK'), p4.out)

// ---- P19: the next run reads the file with two names (a tool installed in the run before) ----
{
  serverWritesRunFiles(); ctl('run', RID)
  const r = as(RUN, `cat ${HOME}/.local/share/uv/tools/h/m.py ${HOME}/.cache/uv/a/m.py`)
  check('P19 the next run reads both names of the file the run before gave two names', r.code === 0 && r.out.split('VERSION').length === 3, r.out)
  ctl('done', RID)
  check('P19 after that run alice\'s home is closed to the run account again', as(RUN, `cat ${HOME}/.local/share/uv/tools/h/m.py`).code !== 0)
  // a file with two names that the SERVER owns (made before the switch) still gets nothing at a run's pass (P2, P15)
  check('P19 control: the hard link to the database is still closed after these passes', !as(RUN, `cat ${TEAM}/users/alice/db-hardlink`).out.includes(CANARY))
}

// ---- P21: a team file the run linked into its home is the server's after the pass, wherever it goes later ----
{
  const P = `${TEAM}/projects/one`
  serverWritesRunFiles(); ctl('run', RID)
  const mk = as(RUN, `umask 077 && echo report-secret > ${P}/report.xlsx && ln ${P}/report.xlsx ${HOME}/keep-report && echo skill-text > ${P}/skilldraft.md && ln ${P}/skilldraft.md ${HOME}/keep-skill && echo MADE`)
  check('P21 control: the run makes team files and links them into its home', mk.out.includes('MADE'), mk.out)
  ctl('done', RID)
  check('P21 a team file with a second name in the home is the server\'s after the done pass, with no run account entry', owner(`${P}/report.xlsx`) === SRV && !hasRunEntry(`${P}/report.xlsx`) && owner(`${P}/skilldraft.md`) === SRV)
  // a member moves them: one into alice's private folder, one into a skill every member's AI loads
  fs.mkdirSync(`${TEAM}/users/alice/private`, { recursive: true }); sh(`chown ${SRV}:${SRV} ${TEAM}/users/alice/private`)
  as(SRV, `mv ${P}/report.xlsx ${TEAM}/users/alice/private/report.xlsx && mv ${P}/skilldraft.md ${TEAM}/projects/one/skills/own/extra.md`)
  ctl('setup')
  // the next run of the same person (its home open again): the home names reach nothing
  serverWritesRunFiles(); ctl('run', RID)
  const r = as(RUN, `cat ${HOME}/keep-report; cat ${HOME}/keep-skill; echo evil >> ${HOME}/keep-skill && echo WROTE-SKILL; echo evil >> ${HOME}/keep-report && echo WROTE-REPORT`)
  check('P21 after the moves the run reads and writes neither through its home names (a private folder, a skill)', !r.out.includes('report-secret') && !r.out.includes('skill-text') && !r.out.includes('WROTE'), r.out)
  check('P21 the skill is unchanged', fs.readFileSync(`${TEAM}/projects/one/skills/own/extra.md`, 'utf8') === 'skill-text\n')
  ctl('done', RID)
  as(SRV, `rm -f ${TEAM}/users/alice/private/report.xlsx ${TEAM}/projects/one/skills/own/extra.md`)
  sh(`rm -f ${HOME}/keep-report ${HOME}/keep-skill`)
}

// ---- P22: a file bound by its own path sees what the server saves later ----
{
  const { registerTeamRoot, writeAt, setBoundFiles } = await import('../../server/src/policy/pinned')
  const R = `${BASE}/bound-team`
  fs.mkdirSync(`${R}/projects/q`, { recursive: true })
  registerTeamRoot(R)
  const F = `${R}/projects/q/index.html`
  const save = (t: string) => writeAt(R, ['projects', 'q', 'index.html'], new TextEncoder().encode(t))
  /** a run that binds F by its own path (as srt does for an entry given one by one) and reads it after the server saved */
  const servedAfterSave = async (next: string) => {
    // as srt makes it: the opened folder is a place on the sandbox's tmpfs, the entry bound onto a new name there (so a
    // rename on the disk never touches the mount point itself)
    const p = Bun.spawn(['bwrap', '--bind', '/', '/', '--tmpfs', `${R}/projects/q`, '--ro-bind', F, F, '--', 'sh', '-c', `sleep 1.5; cat ${F}`], { stdout: 'pipe', stderr: 'pipe' })
    await Bun.sleep(500)
    save(next)
    await p.exited
    return (await new Response(p.stdout).text()).trim()
  }
  save('hello-v1')
  const stale = await servedAfterSave('hello-v2')
  check('P22 control: with a rename-replace the bound file still shows the old content in the run', stale === 'hello-v1', stale)
  const st = fs.statSync(F)
  setBoundFiles((abs, dev, ino) => abs === F && dev === st.dev && ino === st.ino)
  try {
    const got = await servedAfterSave('hello-v3')
    check('P22 the server writes a bound file in place: the live run reads what was saved after it started', got === 'hello-v3', got)
    check('P22 the same inode, one name, the new content on disk', fs.statSync(F).ino === st.ino && fs.statSync(F).nlink === 1 && fs.readFileSync(F, 'utf8') === 'hello-v3')
  } finally { setBoundFiles(null) }
  fs.rmSync(R, { recursive: true, force: true })
}

// ---- P3: a run of the server account swaps a folder for a link to data/ in a loop while root's passes run ----
fs.mkdirSync(`${TEAM}/users/alice/swap`); fs.writeFileSync(`${TEAM}/users/alice/swap/f`, 'x'); sh(`chown -R ${SRV}:${SRV} ${TEAM}/users/alice/swap`)
const swapper = Bun.spawn(['setpriv', `--reuid=${SRV}`, `--regid=${SRV}`, '--clear-groups', '--', '/bin/bash', '-c',
  `cd ${TEAM}/users/alice; end=$((SECONDS+6)); while [ $SECONDS -lt $end ]; do mv swap swap.d 2>/dev/null; ln -sfn ../../../data swap 2>/dev/null; rm -f swap; mv swap.d swap 2>/dev/null; done`], { stdout: 'ignore', stderr: 'ignore' })
let passes = 0
while (swapper.exitCode === null && passes < 200) { ctl('setup'); passes++ }
await swapper.exited
check(`P3 ${passes} passes during the swap: data/ and the database never got the run account`, !hasRunEntry(`${BASE}/data`) && !hasRunEntry(`${BASE}/data/app.db`) && facl(`${BASE}/data`) === before.data && passes > 5)

// ---- P7: a real command through srt as the run account ----
serverWritesRunFiles()
ctl('run', RID)
// srt's own settings as the runner makes them in shape: the server's folders denied one by one (a deny of the whole
// base would leave bwrap no way to make the mount points of the allowed folders inside it)
const srtSet = { ...settings, filesystem: { ...settings.filesystem, denyRead: ['data', 'secrets', 'config', 'setup', 'agent', 'root', 'team/.system', 'devenv/run'].map((d) => `${BASE}/${d}`) } }
fs.writeFileSync(`/tmp/${RID}.json`, JSON.stringify(srtSet)); fs.chmodSync(`/tmp/${RID}.json`, 0o644)
const srt = as(RUN, `cd ${TEAM}/projects/one && HOME=${BASE}/devenv/home/alice TMPDIR=${BASE}/devenv/home/alice /opt/trina/node/bin/node /opt/trina/srt/0.0.81/cli.js -s /tmp/${RID}.json -c 'id -un; cat readme.md; echo via-srt > srt-made.txt; cat ${BASE}/data/app.db; cat ${BASE}/secrets/master.key; ls ${BASE}'`, `${TEAM}/projects/one`)
check('P7 through srt: the run account reads and writes its project', srt.out.includes(RUN) && srt.out.includes('project readme') && fs.existsSync(`${TEAM}/projects/one/srt-made.txt`), srt.out)
check('P7 through srt: the base folder stays hidden', !srt.out.includes(CANARY), srt.out)
ctl('done', RID)

// ---- P8: the engine firewall: the run account's packets go through server_out (169.254/16 refused) ----
fs.writeFileSync(`${BASE}/root/firewall.conf.json`, JSON.stringify({ format: 1, id: 'mycel', engineUid: id('axserver') + 100, serverUid: SRV_UID, proxyPort: 47821, serverPort: 47820, deployment: 'self', serverAllowPrivate: [] }), { mode: 0o644 })
fs.mkdirSync('/etc/systemd/system', { recursive: true })
fs.writeFileSync('/etc/systemd/system/trina-dev@.service', `# install=mycel\n# run-uid=${RUN_UID}\n[Service]\nUser=${RUN}\n`, { mode: 0o644 })
const fw = Bun.spawnSync([CTL, 'firewall', 'apply', '--base', BASE])
const rules = Bun.spawnSync(['nft', 'list', 'table', 'inet', 'mycel']).stdout.toString()
check('P8 the firewall loads with the run account\'s line and checks it', fw.exitCode === 0 && rules.includes(`meta skuid ${RUN_UID} jump server_out`), fw.stdout.toString() + fw.stderr.toString() + rules)
const t0 = Date.now()
const meta = as(RUN, `curl -sS --max-time 8 http://169.254.169.254/latest/meta-data/ 2>&1; echo "exit=$?"`)
check('P8 the metadata address is refused at once for the run account', /exit=7\b/.test(meta.out) && Date.now() - t0 < 6000, meta.out.trim())
Bun.spawnSync([CTL, 'firewall', 'remove', '--base', BASE])

// ---- P15: moves keep an ACL; the next pass sets areas and skills straight ----
{
  // a shared folder (rwx to the run account) that an admin moves to projects/, and a group folder renamed to skills
  fs.mkdirSync(`${TEAM}/shared/moved/sub`, { recursive: true }); fs.mkdirSync(`${TEAM}/groups/dev/drafts`)
  sh(`chown -R ${SRV}:${SRV} ${TEAM}/shared/moved ${TEAM}/groups/dev/drafts`)
  ctl('setup')
  as(SRV, `mv ${TEAM}/shared/moved ${TEAM}/projects/moved && mv ${TEAM}/groups/dev/skills ${TEAM}/groups/dev/old-skills && mv ${TEAM}/groups/dev/drafts ${TEAM}/groups/dev/skills`)
  check('P15 control: right after the moves the run account could plant there', as(RUN, `mkdir ${TEAM}/projects/moved/skills && rmdir ${TEAM}/projects/moved/skills && mkdir ${TEAM}/groups/dev/skills/x && rmdir ${TEAM}/groups/dev/skills/x`).code === 0)
  // and a folder the run account made itself in shared/ (it owns it: an owner changes its own ACL), moved the same way
  as(RUN, `mkdir -p ${TEAM}/shared/runmade/in && echo x > ${TEAM}/shared/runmade/in/f`)
  as(SRV, `mv ${TEAM}/shared/runmade ${TEAM}/projects/runmade`)
  check('P15 control: the run account owns the folder it made, now a project\'s', sh(`stat -c %U ${TEAM}/projects/runmade`).trim() === RUN)
  serverWritesRunFiles(); ctl('run', RID)
  const r3 = as(RUN, `mkdir ${TEAM}/projects/runmade/skills || chmod 777 ${TEAM}/projects/runmade`)
  check('P15 after the next pass a moved folder the run account made is the server\'s and closed to new names', r3.code !== 0 && sh(`stat -c %U ${TEAM}/projects/runmade`).trim() === SRV && !fs.existsSync(`${TEAM}/projects/runmade/skills`), r3.out)
  const r1 = as(RUN, `mkdir ${TEAM}/projects/moved/skills`), r2 = as(RUN, `mkdir ${TEAM}/groups/dev/skills/x`)
  check('P15 after the next pass the moved project folder and the renamed skills/ are closed to new names', r1.code !== 0 && r2.code !== 0, r1.out + r2.out)
  check('P15 control: what is inside the moved project folder stays the run\'s to write', as(RUN, `echo x > ${TEAM}/projects/moved/sub/f.md`).code === 0)
  ctl('done', RID)
}

// ---- P16: a skills/ the run account made is never adopted ----
{
  const P = `${TEAM}/projects/one`
  serverWritesRunFiles(); ctl('run', RID)
  as(SRV, `rm -rf ${P}/skills`)
  const plant = as(RUN, `mkdir -p ${P}/skills/evil && echo planted > ${P}/skills/evil/SKILL.md && echo PLANTED`)
  check('P16 control: with skills/ gone the run makes one of its own', plant.out.includes('PLANTED'), plant.out)
  ctl('done', RID)
  const aside = fs.readdirSync(P).filter((n) => n.startsWith('skills.from-run-'))
  check('P16 the next pass moved the run\'s skills/ aside, with its skill', aside.length === 1 && fs.existsSync(`${P}/${aside[0]}/evil/SKILL.md`) && !fs.existsSync(`${P}/skills/evil`), JSON.stringify(aside))
  serverWritesRunFiles(); ctl('run', RID)
  check('P16 the run after it gets a fresh skills/ of the server\'s', owner(`${P}/skills`) === SRV && fs.readdirSync(`${P}/skills`).length === 0 && as(RUN, `mkdir ${P}/skills/x`).code !== 0)
  ctl('done', RID)
}

// ---- P17: a skills/ of another uid stays where it is (review of 187e68c2 LOW 1) ----
{
  const P = `${TEAM}/projects/two`
  sh(`chown 65534:65534 ${P}/skills`)
  serverWritesRunFiles(); ctl('run', RID); ctl('done', RID)
  check('P17 a skills/ of another account is left in place, not moved aside', sh(`stat -c %u ${P}/skills`).trim() === '65534' && !fs.readdirSync(P).some((n) => n.startsWith('skills.from-run-')))
  // and a folder the run writes by name with such a skills/ gets no write on itself
  const s2 = { ...settings, filesystem: { ...settings.filesystem, allowWrite: [P, `${BASE}/devenv/home/alice`] } }
  fs.writeFileSync(`${BASE}/devenv/run/${RID}.json`, JSON.stringify(s2), { mode: 0o600 }); sh(`chown ${SRV}:${SRV} ${BASE}/devenv/run/${RID}.json`)
  fs.writeFileSync(`${BASE}/devenv/run/${RID}.args`, ['trina-run-1', P, outFile, outFile, exitFile, '0', '/bin/true'].join('\0') + '\0', { mode: 0o600 }); sh(`chown ${SRV}:${SRV} ${BASE}/devenv/run/${RID}.args`)
  ctl('run', RID)
  check('P17 ... and the folder takes no new names from the run', as(RUN, `touch ${P}/p17.md`).code !== 0 && sh(`stat -c %u ${P}/skills`).trim() === '65534')
  ctl('done', RID)
  sh(`chown ${SRV}:${SRV} ${P}/skills`)
}

// ---- P18: the done pass returns the top names again once the folder is r-x (review of 187e68c2 LOW 2) ----
{
  const P = `${TEAM}/projects/one`
  // a deep tree in the folder makes the done pass's walk long; the run keeps making names at the top meanwhile
  sh(`mkdir -p ${P}/bulk && for i in $(seq 1 4000); do : > ${P}/bulk/f$i; done && chown -R ${SRV}:${SRV} ${P}/bulk`)
  serverWritesRunFiles(); ctl('run', RID)
  const maker = Bun.spawn(['setpriv', `--reuid=${RUN}`, `--regid=${RUN}`, '--clear-groups', '--', '/bin/bash', '-c', `i=0; while [ ! -e /tmp/p18-stop ]; do : > ${P}/gap-$i 2>/dev/null; i=$((i+1)); done`], { stdout: 'ignore', stderr: 'ignore' })
  await Bun.sleep(300)
  const d = ctl('done', RID)
  fs.writeFileSync('/tmp/p18-stop', ''); await maker.exited
  const gaps = fs.readdirSync(P).filter((n) => n.startsWith('gap-'))
  const theirs = gaps.filter((n) => owner(`${P}/${n}`) === RUN)
  check('P18 every name the run made at the top during its done pass is the server\'s after it', d.code === 0 && gaps.length > 0 && theirs.length === 0, `${gaps.length} made, still the run's: ${theirs.slice(0, 5).join(' ')}`)
  sh(`rm -rf ${P}/bulk ${P}/gap-*`)
}

// ---- P13: the preview helper's folder (devenv/rt/<id>, the run account's for the run) ----
{
  const { readOwnText, heldSocket } = await import('../../server/src/devenv/srt/held')
  // as the server makes it (system.ts helperUnit) and the helper unit's run pass hands it to the run account
  const HID = 'hhhhhhhhhhhhhhhh', hd = `${BASE}/devenv/rt/${HID}`
  fs.mkdirSync(`${BASE}/devenv/rt`, { mode: 0o700 }); fs.mkdirSync(hd, { mode: 0o700 }); fs.writeFileSync(`${hd}/out`, '', { mode: 0o640 })
  fs.writeFileSync(`${BASE}/devenv/run/${HID}.args`, ['trina-run-1', '/', `${hd}/out`, `${hd}/out`, `${hd}/exit`, '0', '/bin/true'].join('\0') + '\0', { mode: 0o600 })
  sh(`chown -R ${SRV}:${SRV} ${BASE}/devenv/rt ${BASE}/devenv/run/${HID}.args`)
  const hp = ctl('run', HID)
  check('P13 the helper\'s run pass hands its folder to the run account', hp.code === 0 && sh(`stat -c %U ${hd}`).trim() === RUN, hp.out)
  // a socket of the server account (what the gateway must never be sent to), and the helper's real one
  const srvSock = `${BASE}/data/srv.sock`
  const serve = (user: string, sock: string, text: string) => Bun.spawn(['setpriv', `--reuid=${user}`, `--regid=${user}`, '--clear-groups', '--', process.execPath, '-e',
    `Bun.serve({ unix: ${JSON.stringify(sock)}, fetch: () => new Response(${JSON.stringify(text)}) }); require('fs').chmodSync(${JSON.stringify(sock)}, 0o666)`], { stdout: 'ignore', stderr: 'ignore' })
  const s1 = serve(SRV, srvSock, `${CANARY}-server-socket`), s2 = serve(RUN, `${hd}/real.sock`, 'helper-ok')
  for (let i = 0; i < 50 && !(fs.existsSync(srvSock) && fs.existsSync(`${hd}/real.sock`)); i++) await Bun.sleep(100)
  const planted = as(RUN, `cd ${hd} && rm -f out && ln -s ${BASE}/secrets/master.key out && ln -s ${srvSock} p.sock && ln -s ${BASE}/secrets/master.key exit && echo PLANTED`)
  check('P13 control: the run account puts the links in its folder, and both sockets listen', planted.out.includes('PLANTED') && fs.existsSync(srvSock) && fs.existsSync(`${hd}/real.sock`), planted.out + ` srv=${fs.existsSync(srvSock)} real=${fs.existsSync(`${hd}/real.sock`)}`)
  check('P13 the helper\'s output read refuses a link to a secret', !readOwnText(`${hd}/out`, 4096).includes(CANARY) && !readOwnText(`${hd}/exit`, 64).includes(CANARY))
  const naive = await fetch('http://localhost/', { unix: `${hd}/p.sock`, keepalive: false } as RequestInit).then((r) => r.text()).catch((e) => String(e))
  check('P13 control: a connect by the path would reach the server account\'s socket', naive.includes(CANARY), naive)
  check('P13 a link in place of the helper\'s socket is refused (no connection to the server\'s socket)', heldSocket(`${hd}/p.sock`) === null)
  // a socket of the server account hard-linked or moved in is not the folder owner's either
  sh(`ln ${srvSock} ${hd}/hard.sock`)
  check('P13 a server account\'s socket inside the run\'s folder is refused', heldSocket(`${hd}/hard.sock`) === null)
  const h = heldSocket(`${hd}/real.sock`)
  let body = ''
  try { body = h ? await (await fetch('http://localhost/', { unix: h.path, keepalive: false } as RequestInit)).text() : '' } catch (e) { body = String(e) } finally { h?.close() }
  check('P13 control: the helper\'s own socket is reached through its held descriptor', body === 'helper-ok', body)
  s1.kill(); s2.kill()
  // the helper's done pass: its folder closes to the run account all the way down (review of 7fada7cd, LOW G)
  const hdn = ctl('done', HID)
  const after = as(RUN, `ls ${hd}; echo x > ${hd}/new`)
  check('P13 after the helper\'s done pass its folder is closed to the run account', hdn.code === 0 && after.code !== 0, hdn.out + after.out)
}

// ---- P14: the done pass closes from root's own record ----
{
  serverWritesRunFiles()
  const r = ctl('run', RID)
  check('P14 run pass writes a record of root\'s own', r.code === 0 && fs.existsSync(`${BASE}/root/devenv-runs/${RID}.json`) && sh(`stat -c %U:%a ${BASE}/root/devenv-runs`).trim() === 'root:700', r.out)
  // the server removed the run's files early (an exit file the run wrote itself)
  fs.rmSync(`${BASE}/devenv/run/${RID}.json`); fs.rmSync(`${BASE}/devenv/run/${RID}.args`)
  const d = ctl('done', RID)
  const top = as(RUN, `touch ${TEAM}/projects/one/p14.md`), home = as(RUN, `ls ${BASE}/devenv/home/alice`)
  check('P14 the done pass still closed the project folder and the home', d.code === 0 && top.code !== 0 && home.code !== 0 && owner(`${TEAM}/projects/one/new.md`) === SRV, d.out + top.out + home.out)
  // a record whose unit is gone (no done pass ran): the next pass of another run closes it
  const STALE = 'stale00000000001'
  const stale = { network: {}, filesystem: { allowRead: [], allowWrite: [`${TEAM}/projects/three`, `${BASE}/devenv/home/alice`] } }
  fs.writeFileSync(`${BASE}/devenv/run/${STALE}.json`, JSON.stringify(stale), { mode: 0o600 }); sh(`chown ${SRV}:${SRV} ${BASE}/devenv/run/${STALE}.json`)
  fs.mkdirSync(`${TEAM}/projects/three/skills`, { mode: 0o700 }); sh(`chown ${SRV}:${SRV} ${TEAM}/projects/three/skills`)
  ctl('run', STALE)
  check('P14 control: the stale run had its folder open', as(RUN, `touch ${TEAM}/projects/three/s.md && rm ${TEAM}/projects/three/s.md`).code === 0 && owner(`${TEAM}/projects/three/sub`) === RUN)
  fs.rmSync(`${BASE}/devenv/run/${STALE}.json`)
  const rec = JSON.parse(fs.readFileSync(`${BASE}/root/devenv-runs/${STALE}.json`, 'utf8'))
  fs.writeFileSync(`${BASE}/root/devenv-runs/${STALE}.json`, JSON.stringify({ ...rec, cgroup: '/gone.slice/trina-dev@stale00000000001.service' }), { mode: 0o600 })
  serverWritesRunFiles(); ctl('run', RID); ctl('done', RID)
  const t3 = as(RUN, `touch ${TEAM}/projects/three/s2.md`)
  check('P14 the stale record was closed by the next pass', t3.code !== 0 && owner(`${TEAM}/projects/three/sub`) === SRV && !fs.existsSync(`${BASE}/root/devenv-runs/${STALE}.json`), t3.out)
}

console.log(failed ? `${failed} probe(s) FAILED` : 'all run-account probes passed')
process.exit(failed ? 1 : 0)
