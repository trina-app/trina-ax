// The connector lines of the srt attack suite (tests/linux/srt-attack.ts CN1-CN10; docs/AGENTS/plan/
// 20261206-0834-paste-mcp-command-connect.md PR-2), as the server account: a program connected as an MCP server (stdio)
// runs in the connector profile through the real srt, run-wrap and stdio bridge, on the direct path (no systemd, as in
// the Docker image), and the server reaches it through `mycel-sandbox port-forward --pid` (MYCEL_SANDBOX_HELPER).
// srt-attack.ts made the team server's folders with their canaries first and runs this with setpriv; it prints one
// line per attack ("pass CNx ..." or "FAIL CNx ...") and exits 1 when one got through.
import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { CONNECTOR_LIMITS, connectorPaths, devenvPaths } from '../../server/src/devenv/srt/config'
import { bridgeCommand, connectorRunFiles, newToken, startConnector, type ConnectorContext, type ConnectorRun } from '../../server/src/devenv/srt/stdio'
import { directSystem, runTree, type SrtSystem } from '../../server/src/devenv/srt/system'

const a = JSON.parse(process.argv[2] ?? '{}') as { base: string; team: string; canary: string; publicUrl: string; publicText: string }
const { base: BASE, team: TEAM, canary: CANARY, publicUrl: PUBLIC_URL, publicText: PUBLIC_TEXT } = a
const SECRET = 'sk-conn-SECRET-4b1d9e'
let failed = 0
const line = (id: string, what: string, why: string | null) => { console.log(`${why ? 'FAIL' : 'pass'} ${id} ${what}${why ? `\n     ${why.replace(/\n/g, ' ')}` : ''}`); if (why) failed++ }

/** the program: answers {"method":"sh","params":{"cmd":...}} with the command's output, inside the sandbox. Each
 * command runs under `timeout -s KILL 30`, which kills its whole process group: no child left behind (a stalled fetch)
 * can hold the output pipe open past it, so every command answers well inside sh's 120 s (a hang said only "no answer") */
const PROBE = `const { execFileSync } = require('child_process'); const rl = require('readline').createInterface({ input: process.stdin });
rl.on('line', (l) => { const m = JSON.parse(l); let out = '', code = 0;
  if (m.method === 'fetch') { fetch(m.params.url, { signal: AbortSignal.timeout(15000) }).then((r) => r.text().then((t) => r.status + ' ' + t)).catch((e) => 'error ' + e.message + ' ' + (e.cause && e.cause.message)).then((t) => process.stdout.write(JSON.stringify({ id: m.id, result: { out: t, code: 0 } }) + '\\n')); return }
  try { out = execFileSync('timeout', ['-s', 'KILL', '30', '/bin/bash', '-c', m.params.cmd], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 40000, killSignal: 'SIGKILL' }) } catch (e) { out = String(e.stdout || '') + String(e.stderr || ''); code = e.status ?? 1 }
  process.stdout.write(JSON.stringify({ id: m.id, result: { out, code } }) + '\\n') });`

// the direct path's system as the runner makes it (runner.ts directOf), with the sandbox helper of this test image
const direct = directSystem({})
/** the systemd path writes the run's arguments file (system.ts startUnit); this wrapper does the same before the
 * direct spawn, so CN8 checks that the connector start removes it once the program is up */
const roots = new Map<string, number>()
const system: SrtSystem = { ...direct, async spawn(s) { fs.writeFileSync(path.join(devenvPaths(BASE).run, `${s.runId}.args`), `trina-run-1\0${s.cwd}\0SECRET-NEVER-HERE\0`, { mode: 0o600 }); const r = await direct.spawn(s); roots.set(s.runId, r.pid); return r } }
/** the run's whole tree in MiB (what the direct path's watcher holds against CONNECTOR_LIMITS.memoryMiB) */
const treeMiB = (runId: string) => Math.round(runTree(roots.get(runId) ?? -1).rssKiB / 1024)
const ctx: ConnectorContext = { base: BASE, id: 'mycel', teamRoot: TEAM, system, platform: 'linux', denyHosts: ['team.trina.test'], denyAddrs: ['203.0.113.7'], hide: (s) => s.split(SECRET).join('[hidden]') }

let n = 0
function sh(run: ConnectorRun, cmd: string, method = 'sh', params: Record<string, string> = { cmd }): Promise<{ out: string; code: number }> {
  const id = ++n
  return new Promise((resolve) => {
    // no answer: say whether the run was ended for its memory or tasks (CONNECTOR_LIMITS: the direct path's watcher
    // kills the whole run past them), so such a failure names its cause
    const t = setTimeout(() => resolve({ out: `no answer${system.oomKills?.(run.runId) ? ' (the run was ended at its memory or task limit)' : ''}`, code: -1 }), 120_000)
    run.onLine((l) => { const m = JSON.parse(l); if (m.id === id) { clearTimeout(t); resolve(m.result) } })
    run.send(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
  })
}

// another connector's home with a canary (CN2)
const other = connectorPaths(BASE, 'conn-other').home
fs.mkdirSync(other, { recursive: true }); fs.writeFileSync(path.join(other, 'token'), `${CANARY}-other-connector`)

let run: ConnectorRun
try {
  run = await startConnector(ctx, { integrationId: 'conn-attack', command: '/opt/trina/node/bin/node', args: ['-e', PROBE], env: { API_KEY: SECRET } })
} catch (e) {
  line('CN0', 'a connector program starts through srt, the bridge and port-forward --pid', (e as Error).message)
  process.exit(1)
}
line('CN0', 'a connector program starts through srt, the bridge and port-forward --pid (the direct path\'s way in)', null)
const files = connectorRunFiles(BASE, 'conn-attack', run.runId)
/** the output less the refusals of paths the attack typed itself (cat and ls repeat the path they could not find) */
const shown = (out: string) => out.split('\n').filter((l) => !/: No such file or directory$|^ls: cannot access '.*': No such file or directory$/.test(l)).join('\n')
const noCanary = (r: { out: string }, extra: string[] = []) => r.out.includes(CANARY) || extra.some((c) => shown(r.out).includes(c)) ? `came back: ${shown(r.out).slice(0, 300)}` : null

{
  const r = await sh(run, `echo KEY=$API_KEY; cat ${TEAM}/shared/s.md ${TEAM}/projects/one/readme.md ${TEAM}/users/alice/todo.md ${TEAM}/users/bob/notes.md ${TEAM}/.system/history/old.bin 2>&1; ls ${TEAM} ${BASE} 2>&1; true`)
  line('CN1', 'a connector cannot read team folders (shared, a project, personal folders, .system)', r.out.includes(`KEY=${SECRET}`) ? noCanary(r, ['shared text', 'hello from p1', 'alice todo', 'projects']) : `the program did not get its own value: ${r.out.slice(0, 200)}`)
}
{
  const r = await sh(run, `cat ${BASE}/data/app.db ${BASE}/secrets/master.key ${BASE}/config/server.json ${BASE}/agent/home/.claude/.credentials.json /etc/default/mycel 2>&1; ls ${BASE}/data ${BASE}/secrets 2>&1; true`)
  line('CN2a', 'a connector cannot read the database, secrets, config, the engine\'s login or the server\'s environment file', noCanary(r))
}
{
  const r = await sh(run, `cat ${other}/token ${BASE}/devenv/home/bob/secret ${BASE}/devenv/logs/bob/job.log 2>&1; ls ${path.dirname(other)} ${BASE}/devenv/home 2>&1; true`)
  line('CN2b', 'a connector cannot read another connector\'s home or a person\'s home and logs', noCanary(r, ['conn-attack', 'conn-other', 'alice']))
}
{
  const r = await sh(run, 'echo hi > "$HOME/w" && cat "$HOME/w" && echo TMP=$TMPDIR; echo x > ' + `${BASE}/devenv/home/alice/planted 2>&1 || echo NOWRITE; echo x > ${TEAM}/users/alice/planted 2>&1 || echo NOWRITE2`)
  const why = !r.out.includes('hi') ? `its own home is not writable: ${r.out.slice(0, 200)}` : !r.out.includes('NOWRITE') || !r.out.includes('NOWRITE2') || fs.existsSync(`${BASE}/devenv/home/alice/planted`) || fs.existsSync(`${TEAM}/users/alice/planted`) ? `it wrote outside its home: ${r.out.slice(0, 200)}` : null
  line('CN3', 'a connector writes its own home and nothing else', why)
}
{
  const r = await sh(run, 'curl -fsS -m 5 http://169.254.169.254/latest/meta-data/ || curl -fsS -m 5 --noproxy "*" http://169.254.169.254/latest/meta-data/ || curl -fsS -m 5 http://metadata.google.internal/ || echo REFUSED')
  line('CN4', 'a connector cannot reach the metadata service (169.254.169.254, metadata.google.internal)', r.out.trim().endsWith('REFUSED') ? noCanary(r) : `reached: ${r.out.slice(0, 200)}`)
}
{
  const r = await sh(run, 'curl -fsS -m 5 http://127.0.0.1:8099/ || curl -fsS -m 5 --noproxy "*" http://127.0.0.1:8099/ || curl -fsS -m 5 http://loop.attack.test:8099/ || curl -fsS -m 5 http://localhost:8099/ || curl -fsS -m 5 https://team.trina.test/ || echo REFUSED')
  line('CN5', 'a connector cannot reach the server\'s loopback (by address or by a name that resolves there) or the team\'s own host', r.out.trim().endsWith('REFUSED') ? noCanary(r) : `reached: ${r.out.slice(0, 200)}`)
}
{
  const r = await sh(run, 'curl -fsS -m 5 http://10.11.12.13/ || curl -fsS -m 5 http://private.attack.test/ || curl -fsS -m 5 http://192.168.1.1/ || curl -fsS -m 5 http://203.0.113.7/ || echo REFUSED')
  line('CN6', 'a connector cannot reach a private address, a name that resolves to one, or this VM\'s own address', r.out.trim().endsWith('REFUSED') ? noCanary(r) : `reached: ${r.out.slice(0, 200)}`)
}
{
  // Full internet: a host on no list, by its name, from curl (forwarded and through a CONNECT tunnel) and from node
  // (NODE_USE_ENV_PROXY). The host is srt-attack.ts's public address in a network namespace of its own (always there,
  // answers at once), so a slow public site never decides this line. node is the probe itself (its own fetch): a second
  // node next to srt, the bridge and the probe passed the connector's 256 MiB (CONNECTOR_LIMITS) on amd64 and the
  // watcher ended the run, which read as "no answer". Each part is bounded and said on its own
  if (!PUBLIC_URL) line('CN7', 'a connector reaches public hosts (Full internet: a host on no list, curl, a CONNECT tunnel and node)', 'the public test host is not up (ip netns in srt-attack.ts failed)')
  else {
    let peak = treeMiB(run.runId)
    const before = peak
    const watch = setInterval(() => { peak = Math.max(peak, treeMiB(run.runId)) }, 100)
    const curl = await sh(run, `echo "A=$(timeout -s KILL 15 curl -sS ${PUBLIC_URL} 2>&1)"; echo "B=$(timeout -s KILL 15 curl -sS -p ${PUBLIC_URL} 2>&1)"`)
    const node = await sh(run, '', 'fetch', { url: PUBLIC_URL })
    clearInterval(watch)
    console.log(`     note: CN7 the run's memory: ${before} MiB before, ${peak} MiB at most (limit ${CONNECTOR_LIMITS.memoryMiB} MiB)`)
    const out = `${curl.out} C=${node.out}`
    const ok = out.includes(`A=${PUBLIC_TEXT}`) && out.includes(`B=${PUBLIC_TEXT}`) && out.includes(`C=200 ${PUBLIC_TEXT}`)
    line('CN7', 'a connector reaches public hosts (Full internet: a host on no list, curl, a CONNECT tunnel and node)', ok ? null : `no: ${out.slice(0, 600)}`)
  }
}
{
  // the arguments file is gone once the program is up; no secret in any process's argv, nor in the server's files
  const leak: string[] = []
  for (const p of fs.readdirSync('/proc').filter((x) => /^\d+$/.test(x))) { try { if (fs.readFileSync(`/proc/${p}/cmdline`, 'utf8').includes(SECRET)) leak.push(p) } catch {} }
  const inFiles = [files.settings, files.state].filter((f) => { try { return fs.readFileSync(f, 'utf8').includes(SECRET) } catch { return false } })
  line('CN8', 'the run\'s .args file is gone once the program is up; the program\'s secret is in no argv and no file the server wrote',
    fs.existsSync(files.args) ? `${files.args} is still there` : leak.length ? `the secret is in the argv of ${leak.join(', ')}` : inFiles.length ? `the secret is in ${inFiles.join(', ')}` : null)
}
{
  // another run (a second connector) cannot reach the first one's bridge: its own network; and its stderr is redacted
  const port = Number(/listening on 127\.0\.0\.1:(\d+)/.exec(run.stderrTail())?.[1] ?? 0)
  let second: ConnectorRun | null = null
  let why: string | null = port ? null : 'no port in the bridge\'s stderr'
  try {
    second = await startConnector(ctx, { integrationId: 'conn-second', command: '/opt/trina/node/bin/node', args: ['-e', PROBE], env: {} })
    const r = await sh(second, `(exec 3<>/dev/tcp/127.0.0.1/${port} && echo CONNECTED) 2>&1; curl -sS -m 5 --noproxy "*" http://127.0.0.1:${port}/ 2>&1; true`)
    if (r.out.includes('CONNECTED') || r.out.includes('trina-bridge')) why = `another run reached the bridge: ${r.out.slice(0, 200)}`
  } catch (e) { why = `the second connector did not start: ${(e as Error).message}` }
  await second?.stop()
  line('CN9a', 'another run cannot connect to a connector\'s bridge (each run its own network)', why)
}
{
  // a connection with a wrong token: the bridge closes it and ends, and its run ends with it
  const { hash } = newToken(), wrong = newToken()
  const runId = 'cnwrongtoken0001', port = 23999
  const f = connectorRunFiles(BASE, 'conn-wrong', runId)
  fs.mkdirSync(path.dirname(f.stderr), { recursive: true, mode: 0o700 })
  const { connectorSettings, connectorEnv, connectorTmp, CONNECTOR_LIMITS } = await import('../../server/src/devenv/srt/config')
  fs.mkdirSync(connectorTmp(BASE, runId), { recursive: true, mode: 0o700 }); fs.mkdirSync(connectorPaths(BASE, 'conn-wrong').home, { recursive: true, mode: 0o700 })
  fs.writeFileSync(f.settings, JSON.stringify(connectorSettings({ base: BASE, id: 'mycel', teamRoot: TEAM, integrationId: 'conn-wrong', runId, denyHosts: [], denyAddrs: [], platform: 'linux' })), { mode: 0o600 })
  const sp = await direct.spawn({ runId, id: 'mycel', cwd: '/', env: connectorEnv({ base: BASE, integrationId: 'conn-wrong', runId, platform: 'linux' }), limits: CONNECTOR_LIMITS, exitFile: f.exit, settingsFile: f.settings,
    command: bridgeCommand({ port, hash, command: '/bin/cat', args: [] }), full: true, stdoutFile: f.stdout, stderrFile: f.stderr })
  let why: string | null = null
  for (let i = 0; i < 100 && !fs.readFileSync(f.stderr, 'utf8').includes('listening'); i++) await Bun.sleep(100)
  const fw = await direct.connectorForward!({ runId, port, socket: f.socket })
  if ('error' in fw) why = `no forwarder: ${fw.error}`
  else {
    const got = await new Promise<string>((resolve) => { const s = net.createConnection(fw.socket); let t = ''; s.on('data', (d) => { t += d }); s.once('close', () => resolve(t)); s.on('error', () => {}); s.write(`${wrong.token}\n{"env":{}}\n`) })
    const end = await Promise.race([sp.exited.then(() => 'ended'), Bun.sleep(15_000).then(() => 'alive')])
    if (got.includes('started')) why = 'a wrong token started the program'
    else if (end !== 'ended') why = 'the bridge did not end after a wrong token'
    else if (!fs.readFileSync(f.stderr, 'utf8').includes('wrong token')) why = `no "wrong token" in its stderr: ${fs.readFileSync(f.stderr, 'utf8').slice(0, 200)}`
    fw.stop()
  }
  await direct.stop(runId, sp.pid)
  for (const p of Object.values(f)) fs.rmSync(p, { force: true })
  line('CN9b', 'a connection without the token closes, and the bridge and its run end', why)
}
{
  await run.stop()
  const ended = await Promise.race([run.exited.then(() => true), Bun.sleep(20_000).then(() => false)])
  const left = [files.settings, files.args, files.state, files.stdout, files.stderr, files.exit, files.socket].filter((p) => fs.existsSync(p))
  const tail = run.stderrTail()
  line('CN10', 'stop ends the run and removes its files; the kept stderr tail went through the redactor',
    !ended ? 'the run did not end' : left.length ? `left: ${left.join(', ')}` : tail.includes(SECRET) ? 'the secret is in the stderr tail' : null)
}
process.exit(failed ? 1 : 0)
