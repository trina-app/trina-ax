// Office mode (docs/OFFICE.md): one Mac in a small office runs the team server for the desks on its network, as
// the signed-in macOS user, with that Mac's own Claude Code login (dev mode's engine setup: local-login, engine.sb
// sandbox, the permission function, the engine lockdown). Bundled as app/server/src/office.js by
// scripts/build-office.ts and run by app/bin/bun; `~/TeamAX/teamax <command>` is the short way to call it.
//
//   run                 the supervisor (the LaunchAgent runs this): office TLS, config/server.json, the server, the
//                       helper page; re-checks the Mac's addresses every 30 s and restarts the server with a new
//                       certificate when one appeared
//   configure [--label L] [--app-port N] [--lan-port N] [--helper-port N|0] [--run-dir D] [--claude-bin P]
//             [--codex-bin P] [--ca-constraints 0|1] [--public-host H|''] [--tunnel-token-file F]
//             [--public-allow-from CIDR,…] [--public-countries KR,…] [--proxy-port N]
//             [--claude-token-file F] [--claude-auth local-login|subscription] [--remove-claude-mcp]
//                       write config/office.env (merged with what is there); --tunnel-token-file checks the
//                       Cloudflare Tunnel connector token and copies it to config/tunnel-token (600);
//                       --claude-token-file checks the owner's `claude setup-token` token, copies it to
//                       config/claude-oauth-token (600) and switches Claude to subscription mode (the model proxy with
//                       per-turn tokens; engines never see this Mac's login). --claude-auth local-login switches back;
//                       when this Mac account's ~/.claude.json has MCP settings (which local-login removes) only with
//                       --remove-claude-mcp
//   install [--no-open] write the LaunchAgent, (re)start it, wait until it answers, print the addresses and the
//                       first-run setup link (and open it on this Mac)
//   start | stop | restart | status | logs [n] | info | card | setup-link
//   check-ports                    are the app, office and certificate-page ports free? (office-install.sh)
//   reset-link [--username U]      one-time password reset link (24 h) for the owner or a member
//   backup                         a backup now (the same as the nightly one, on this Mac's disk)
//   archive --out FILE             encrypted copy of the database + team folder for an external disk (password on stdin)
//   restore-archive --in FILE [--replace]
//                                  put an archive's database and team folder in place (password on stdin); without
//                                  --replace only into an installation where nobody has set up the team yet. Every
//                                  sign-in ends (everyone signs in again) and unused invite / reset links are gone
//   public-address set HOST TOKEN-FILE | off | status
//                                  the internet address through a Cloudflare Tunnel (docs/OFFICE.md "인터넷 주소"):
//                                  the token goes to config/tunnel-token, cloudflared runs as a second LaunchAgent
//                                  (<label>.tunnel), the server answers https://HOST. The tunnel itself (DNS, ingress)
//                                  is made on the owner's Mac with scripts/office/public-address.ts
//   tailscale-address on [--port N] [--bin PATH] | off | status
//                                  the Tailscale address https://<machine>.<tailnet>.ts.net:<port> for the devices of
//                                  the tailnet, from anywhere, with a real certificate (./tailscale.ts, docs/OFFICE.md
//                                  "Tailscale 주소"). Needs the Tailscale app signed in and HTTPS certificates on for
//                                  the tailnet. The port must not be one `tailscale serve` / Funnel uses
//   desktop list | add FILE [--version V] [--keep] | remove FILE
//           | add-from DIR... [--fallback DIR] [--manifest FILE] [--dry-run]
//                                  the desktop app installers members download under Settings → Apps (data/downloads,
//                                  ./desktop.ts); add-from offers the newest <artifactBase>-Setup-*-x64.exe / <artifactBase>-*-mac*.dmg
//                                  found in the folders (office-install.sh runs it; a --fallback folder only after a
//                                  yes on the terminal; with the bundle's desktop.sha256 only the files it lists).
//                                  No restart needed.
//   update [status|check|now|pause|resume|channel stable|beta|time HH:MM|run]
//                                  automatic updates (./update-cli.ts, docs/OFFICE.md "자동 업데이트"): the third
//                                  LaunchAgent (<label>.update) checks the release feed in the team's update window
//   uninstall-agent                stop and remove the LaunchAgents (office-uninstall.sh)
//   claude-mcp check [--summary] | backups | restore FILE [--yes] | save
//                                  the MCP settings local-login removes from this Mac account's ~/.claude.json
//                                  (./claude-mcp.ts): what would go (office-install.sh runs it; exit 3 = something),
//                                  the copies kept in config/claude-mcp-backups, putting one back (lists every server
//                                  first; writes with --yes), and save: a copy now (office-install.sh, before the
//                                  server first starts)
// Every command takes --home <dir> (default: the folder above app/).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Database } from 'bun:sqlite'
import { endSessions } from '../system/backup'
import { launchAgent, plist } from '../../../scripts/dev-service'
import { REPO_ROOT } from '../app-config'
import { peerAllowed } from '../http/middleware'
import {
  addInstaller, findInstallers, listInstallers, MANIFEST, planAdd, platformOf, platformWord, readManifest, removeInstaller, sha256File, 
  sizeText, versionFromName, type AddPlan, type AddResult, type DownloadItem, type Found, type Signature,
} from './desktop'
import { deskCard, helperFetch, windowsThumbprint, type HelperState } from './helper'
import { deskOrigins, loadSettings, MAX_RUN_DIR, officePaths, parseEnvFile, publicOrigin, runDirFor, serverConfig, settingsFrom, settingsText, tailnetOrigin, tunnelLabel, type OfficePaths, type OfficeSettings } from './settings'
import { ensureOfficeTls, fingerprints, lanInfo, localHostName, type LanInfo } from './tls'
import { certCheckDue, daysLeft, findTailscaleBin, readNode, readServePorts, refreshTailnetCert, runner, tailnetCertPaths, type Run, type TailnetNode } from './tailscale'
import { TOKEN_RE } from '../proxy/subscription'
import { reloadMarkedUpdateAgent, removeUpdateAgent, syncUpdateAgent, updateCommand } from './update-cli'
import { clearStaleFailure, noteRecovery, updateView } from './update'
import { dbReaderLevel, exit75Decision, type Exit75Decision, extraWaitSeconds, goForward, previousDecision, releaseIn, setAsidePrevious, updateRunning, writeHealMarker } from './forward'
import { isMigrating, MIGRATE_WAIT_MS, probeHealth } from './health'
import { OfficeWatchdog, officeWatchdogKills, WATCH_EVERY_MS, WATCH_TIMEOUT_MS } from './watchdog'
import { claudeMcpCommand, headline, scanClaudeMcp } from './claude-mcp'
import { ensureAgentProgram, loginItemOffText, loginItemState } from './login-item'
import { PRODUCT } from '@mycel/shared'
import { koResolveMarks } from '@mycel/shared/ko-particle'

const CHECK_MS = 30_000
/** main.ts EXIT.schemaTooNew (not imported: main.ts is the server's entry point) */
export const EXIT_SCHEMA_TOO_NEW = 75
const TLS_RECHECK_MS = 6 * 3600_000
const STOP_GRACE_MS = 12_000

/** the desk addresses people type: https://<IPv4>:port and https://<host>.local:port */
const SHOWN = /^https:\/\/(?:\d{1,3}(?:\.\d{1,3}){3}|[a-z0-9-]+\.local):\d+$/i

const say = (s: string) => console.log(`${new Date().toISOString()} [office] ${s}`)

function arg(args: string[], name: string): string | undefined {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

/** <home> = the folder above app/ when running from a bundle (app/server/src/office.js). */
export function defaultHome(): string | null {
  const app = REPO_ROOT
  return fs.existsSync(path.join(app, 'teamax')) && path.basename(app) === 'app' ? path.dirname(app) : null
}

function mainScript(): string {
  for (const f of [path.join(import.meta.dir, 'main.js'), path.join(import.meta.dir, '..', 'main.ts')]) if (fs.existsSync(f)) return f
  throw new Error('server entry point (main.js) not found next to office.js')
}

function webDist(): string | null {
  const d = path.join(REPO_ROOT, 'web', 'dist')
  return fs.existsSync(path.join(d, 'index.html')) ? d : null
}

// ---- state shared by `run` and the commands -------------------------------------------------------------------

interface Prepared { settings: OfficeSettings; origins: string[]; helper: HelperState; peers: string[]; changed: boolean; reason: string | null; left: string[]; key: string; tailnet: TailnetNode | null }

/** The Tailscale CLI of these settings as a runner, or null (no Tailscale address, or no CLI found). */
export function tailscaleRun(s: Pick<OfficeSettings, 'tailscaleHost' | 'tailscaleBin'>): Run | null {
  if (!s.tailscaleHost) return null
  const bin = findTailscaleBin({ configured: s.tailscaleBin })
  return bin ? runner(bin) : null
}

/** What `tailscale status` says now, when a Tailscale address is set (null: none set). A missing CLI is a problem. */
export function tailnetNode(s: Pick<OfficeSettings, 'tailscaleHost' | 'tailscaleBin'>, run: Run | null = tailscaleRun(s)): TailnetNode | null {
  if (!s.tailscaleHost) return null
  if (!run) return { certName: null, ipv4: null, running: false, problem: `the Tailscale CLI was not found${s.tailscaleBin ? ` at ${s.tailscaleBin}` : ''}: install the Tailscale app (or set TEAMAX_TAILSCALE_BIN)` }
  const n = readNode(run)
  if (!n.problem && n.certName && n.certName !== s.tailscaleHost) return { ...n, problem: `this Mac's Tailscale name is now ${n.certName}, not ${s.tailscaleHost}: run teamax tailscale-address on again` }
  return n
}

/** The node as server.json should see it: a check that gave no IPv4 (a failed or slow `tailscale status`, a short
 * reconnect, sleep) keeps the last known one, so server.json and the server do not change for a short gap. Only a
 * different IPv4 changes it. The listener itself retries a bind that fails while the address is gone. */
export function stickyTailnet(node: TailnetNode | null, lastIp: string | null): TailnetNode | null {
  if (!node || node.ipv4 || !lastIp) return node
  return { ...node, ipv4: lastIp }
}

/** The supervisor's certificate step: `tailscale cert` when due. Returns a line for the log when something happened
 * or is wrong ('' = nothing to say). */
export function tailnetCertStep(s: OfficeSettings, run: Run | null, lastCheck: number, now = new Date()): { line: string; checked: boolean } {
  if (!s.tailscaleHost || !run) return { line: '', checked: false }
  const dir = officePaths(s.home).tls
  if (!certCheckDue(dir, s.tailscaleHost, lastCheck, now)) return { line: '', checked: false }
  const r = refreshTailnetCert(dir, s.tailscaleHost, run, now)
  const line = [r.changed ? `Tailscale certificate for ${s.tailscaleHost} written (${Math.floor(r.daysLeft ?? 0)} days left); the server loads it within a minute` : '', r.warning ?? ''].filter(Boolean).join('; ')
  return { line, checked: true }
}

/** Certificates for the addresses the Mac has now, config/server.json, ADDRESSES.txt, DESK-CARD.html. `changed` =
 * the running server must restart (a new certificate, or server.json changed: new subnet, settings). Tests pass
 * `addrs` / `subnets` instead of this Mac's interfaces. */
export function prepare(home: string, o: { addrs?: string[]; subnets?: [string, string][]; host?: string | null; tailnet?: TailnetNode | null } = {}): Prepared {
  const s = loadSettings(home)
  const p = officePaths(home)
  for (const d of [p.data, p.team, p.tls, p.config]) { fs.mkdirSync(d, { recursive: true, mode: 0o700 }); fs.chmodSync(d, 0o700) }
  fs.mkdirSync(p.serverLogs, { recursive: true, mode: 0o750 })
  const host = o.host === undefined ? localHostName() : o.host
  const lan: LanInfo = o.addrs ? { addrs: o.addrs, subnets: o.subnets ?? [] } : lanInfo({ includeVpn: s.includeVpn })
  const t = ensureOfficeTls(p.tls, { host, addrs: lan.addrs, subnets: lan.subnets, constraints: s.caConstraints })
  // the Tailscale address: the listener binds to this Mac's Tailscale IPv4 address (a new one rewrites server.json)
  const node = o.tailnet !== undefined ? o.tailnet : tailnetNode(s)
  const cfg = serverConfig(s, t.names, lan.subnets, node?.ipv4 ?? null)
  const json = JSON.stringify(cfg, null, 2) + '\n'
  let before = ''
  try { before = fs.readFileSync(p.serverJson, 'utf8') } catch {}
  const tmp = `${p.serverJson}.tmp-${process.pid}`
  fs.writeFileSync(tmp, json, { mode: 0o600 })
  fs.renameSync(tmp, p.serverJson)
  const fp = fingerprints(t.ca)
  const origins = deskOrigins(t.names, s.lanPort, { shown: true })
  const helper: HelperState = {
    caPem: fs.readFileSync(path.join(p.tls, 'ca.crt'), 'utf8'), caDer: new Uint8Array(t.ca.raw), sha256: fp.sha256, sha1: fp.sha1,
    origins, caName: /CN=([^\n]+)/.exec(t.ca.subject)?.[1] ?? `${PRODUCT.displayName} office CA`,
  }
  fs.writeFileSync(p.info, infoText(s, helper, t.left), { mode: 0o644 })
  fs.writeFileSync(p.card, deskCard(helper, { helper: helperOrigins(s, origins)[0] ?? null, caCer: path.join(p.tls, 'ca.cer'), made: new Date().toISOString().slice(0, 16).replace('T', ' '), public: publicOrigin(s) }), { mode: 0o644 })
  const configChanged = !!before && before !== json
  return {
    settings: s, origins, helper, peers: cfg.allowedPeers, left: t.left, key: JSON.stringify([host, lan, node?.ipv4 ?? null]), tailnet: node,
    changed: t.changed || configChanged, reason: t.reason ?? (configChanged ? 'server.json changed (office subnet or settings)' : null),
  }
}

export function helperOrigins(s: OfficeSettings, origins: string[]): string[] {
  if (!s.helperPort) return []
  return origins.map((o) => { const u = new URL(o); u.protocol = 'http:'; u.port = String(s.helperPort); return u.origin })
}

export function infoText(s: OfficeSettings, h: HelperState, left: string[] = []): string {
  const helpers = helperOrigins(s, h.origins)
  const p = officePaths(s.home)
  const pub = publicOrigin(s)
  const ts = tailnetOrigin(s)
  return [
    `${PRODUCT.displayName} 사무실 모드 / office mode — ${new Date().toISOString()}`,
    '',
    ...(ts ? [
      'Tailscale 주소 (같은 tailnet의 기기, 어디서나, 인증서 설치 필요 없음) / Tailscale address (devices on the tailnet, from anywhere, no certificate to install):',
      `  ${ts}`,
      '',
    ] : []),
    ...(pub ? [
      '인터넷 주소 (인증서 설치 필요 없음, 어디서나) / internet address (no certificate to install, from anywhere):',
      `  ${pub}`,
      '',
      '사무실 안 대체 경로 (사무실 인증서를 설치한 데스크) / in-office fallback (desks with the office certificate):',
    ] : ['데스크(윈도우 Edge·Chrome)에서 여는 주소 / address for the desks:']),
    ...h.origins.slice(0, 1).map((o) => `  ${o}`),
    ...(h.origins.length > 1 ? [`  (이름으로 / by name: ${h.origins.slice(1).join(', ')})`] : []),
    '',
    helpers.length ? '처음 한 번, 인증서 받는 곳 / first time: certificate page (http://)' : '인증서 페이지 꺼짐 (TEAMAX_HELPER_PORT=0): 아래 ca.cer 를 USB로 나눠 주세요',
    ...helpers.slice(0, 1).map((o) => `  ${o}`),
    `  또는 USB로 / or on a USB stick: ${path.join(p.tls, 'ca.cer')}`,
    '',
    '인증서 지문: 데스크에서 설치 전에 이 값과 비교 (인증서 → 자세히 → 지문)',
    'certificate thumbprint: the desks compare it before installing (certificate → Details → Thumbprint)',
    `  ${windowsThumbprint(h.sha1)}`,
    `  SHA-256 ${h.sha256}`,
    `인쇄용 데스크 카드 / printable desk card: ${p.card}   (${path.join(p.home, 'teamax')} card)`,
    '',
    `이 맥에서 / on this Mac: http://localhost:${s.appPort}`,
    ...(left.length ? ['', `인증서에 넣지 않은 주소 (사무실 대역 밖) / left out (outside the office subnet): ${left.join(', ')}`] : []),
    '',
  ].join('\n')
}

// ---- the supervisor --------------------------------------------------------------------------------------------

export async function run(home: string): Promise<never> {
  const p = officePaths(home)
  let st = prepare(home)
  let lastTls = Date.now()
  const s = st.settings
  const tsRun = tailscaleRun(s)
  let lastTailnetCert = 0
  const tailnetStep = () => {
    try {
      const r = tailnetCertStep(s, tsRun, lastTailnetCert)
      if (r.checked) lastTailnetCert = Date.now()
      if (r.line) say(r.line)
    } catch (e) { say(`Tailscale certificate check failed: ${(e as Error).message}`) }
  }
  let tailnetProblem: string | null | undefined // undefined: nothing said yet (the first state is always logged)
  const tailnetSay = (n: TailnetNode | null) => {
    const pr = n?.problem ?? null
    if (pr !== tailnetProblem) say(pr ? `Tailscale address ${tailnetOrigin(s)}: ${pr}` : `Tailscale address ${tailnetOrigin(s)} on ${n?.ipv4}`)
    tailnetProblem = pr
  }
  let lastTailnetIp = st.tailnet?.ipv4 ?? null
  if (s.tailscaleHost) { tailnetSay(st.tailnet); tailnetStep() }
  say(`home ${p.home}; desks: ${st.origins.join('  ')}${st.changed ? ` (new server certificate: ${st.reason})` : ''}`)
  if (st.left.length) say(`left out of the certificate (not private addresses): ${st.left.join(', ')}`)
  if (runDirFor(s).length > MAX_RUN_DIR) say(`warning: engine socket folder ${runDirFor(s)} is long; set TEAMAX_RUN_DIR if chats fail with "bind: invalid argument"`)

  let helperState = st.helper
  let helperPeers = st.peers
  let helper: ReturnType<typeof Bun.serve> | null = null
  const startHelper = () => {
    if (!s.helperPort || helper) return
    try {
      // the same peers as the office port (the office subnet): a VPN peer gets nothing here either
      helper = Bun.serve({
        hostname: '0.0.0.0', port: s.helperPort, maxRequestBodySize: 1024,
        fetch: (req, server) => peerAllowed(server.requestIP(req)?.address, helperPeers) // IPv4 listener: plain a.b.c.d
          ? helperFetch(req, helperState)
          : new Response('Forbidden\n', { status: 403, headers: { 'content-type': 'text/plain; charset=utf-8' } }),
      })
      say(`certificate page on port ${s.helperPort}`)
    } catch (e) {
      say(`certificate page not started (port ${s.helperPort}): ${(e as Error).message}; retrying in ${CHECK_MS / 1000} s`)
    }
  }
  startHelper()

  let child: ReturnType<typeof Bun.spawn> | null = null
  let stopping = false
  let restarting = false
  let failures = 0
  let startedAt = 0
  const env: Record<string, string> = { ...(process.env as Record<string, string>), MYCEL_CONFIG: p.serverJson }
  delete env.MYCEL_MODE
  const dist = webDist()
  if (dist) env.MYCEL_WEB_DIST = dist
  // HTML to PDF: the browser office-install.sh installed (an explicit MYCEL_HTML_PDF_BROWSER of the agent wins)
  const browser = officeBrowserEnv(p, env)
  if (browser) env.MYCEL_HTML_PDF_BROWSER = browser
  // documents: the kit office-install.sh installed (devenv/kit.ts): documents mode for builds, the page render
  Object.assign(env, officeDocKitEnv(p, env, s.documentsMode))
  // a server that runs but stopped answering (office/watchdog.ts): watched once this start answered
  const watchdog = new OfficeWatchdog(p.data)
  const spawnServer = () => {
    startedAt = Date.now()
    watchdog.started()
    child = Bun.spawn([process.execPath, mainScript(), '--config', p.serverJson], { cwd: p.home, env, stdin: 'ignore', stdout: 'ignore', stderr: 'inherit' })
    const me = child
    say(`server started (pid ${me.pid})`)
    void me.exited.then(async (code) => {
      if (stopping || restarting || child !== me) return
      // QA TC-335: 75 = the database is newer than this build. Restarting it can never help.
      if (code === EXIT_SCHEMA_TOO_NEW && schemaTooNew()) return
      failures = Date.now() - startedAt > 60_000 ? 1 : failures + 1
      const wait = Math.min(30_000, 1000 * 2 ** Math.min(failures, 5))
      say(`server exited (${code}); starting it again in ${wait / 1000} s (see ${p.serverLogs})`)
      await Bun.sleep(wait)
      if (!stopping && child === me) spawnServer()
    })
  }
  const stopServer = async () => {
    const c = child
    if (!c) return
    c.kill('SIGTERM')
    const done = await Promise.race([c.exited.then(() => true), Bun.sleep(STOP_GRACE_MS).then(() => false)])
    if (!done) { c.kill('SIGKILL'); await c.exited }
  }
  // exit 75: go forward to a newer kept release that reads the database (launchd starts the supervisor again from the
  // new app/), or stop starting the server with one message (the check below looks again every 30 s: a restored
  // backup or a reinstall ends it). true = handled, do not restart.
  let blocked: string | null = null
  const schemaTooNew = (): boolean => {
    let d: Exit75Decision
    try { d = exit75Decision(home) } catch (e) { say(`exit 75 check failed: ${(e as Error).message}`); return false }
    if (d.kind === 'restart') { if (blocked) say(`the database can be read again (${d.reason}): starting the server`); blocked = null; return false }
    if (d.kind === 'forward') {
      if (updateRunning(home)) { blocked = 'an update run is busy'; return true }
      let line: string
      try { line = goForward(home, d.to) } catch (e) { say(`going forward to ${d.to.version} failed: ${(e as Error).message}`); blocked = 'forward failed'; return true }
      const msg = `the server exited 75: ${d.from?.version ?? 'app/'} cannot read the database (it needs schema level ${d.need}); went forward: ${line}`
      say(`${msg}; the supervisor starts again from the new app/`)
      noteRecovery(home, { kind: 'updated', version: d.to.version, message: msg })
      stopping = true
      clearInterval(timer)
      helper?.stop(true)
      process.exit(0) // KeepAlive: launchd runs app/server/src/office.js run again, now the new version
    }
    if (blocked !== d.message) {
      say(`${d.message} (checked again every ${CHECK_MS / 1000} s)`)
      noteRecovery(home, { kind: 'failed', version: null, message: d.message })
    }
    blocked = d.message
    return true
  }
  spawnServer()

  const check = async () => {
    if (stopping || restarting) return
    if (blocked && !schemaTooNew()) spawnServer()
    startHelper()
    try { const r = reloadMarkedUpdateAgent(s); if (r) say(r) } catch (e) { say(`update agent reload failed: ${(e as Error).message}`) }
    const host = localHostName()
    const lan = lanInfo({ includeVpn: s.includeVpn })
    const seen = tailnetNode(s, tsRun)
    if (s.tailscaleHost) { tailnetSay(seen); tailnetStep() }
    const node = stickyTailnet(seen, lastTailnetIp)
    if (node?.ipv4) lastTailnetIp = node.ipv4
    const key = JSON.stringify([host, lan, node?.ipv4 ?? null])
    if (key === st.key && Date.now() - lastTls < TLS_RECHECK_MS) return
    try {
      const next = prepare(home, { addrs: lan.addrs, subnets: lan.subnets, host, tailnet: node })
      lastTls = Date.now()
      st = next
      helperState = next.helper
      helperPeers = next.peers
      if (!next.changed) return
      say(`new server certificate (${next.reason}); restarting the server. desks: ${next.origins.join('  ')}`)
      restarting = true
      try { await stopServer(); spawnServer() } finally { restarting = false }
    } catch (e) {
      say(`address check failed: ${(e as Error).message}`)
    }
  }
  const timer = setInterval(() => void check(), CHECK_MS)
  let watching = false
  const watch = async () => {
    if (stopping || restarting || watching || !child || blocked) return
    watching = true
    try {
      const me = child
      const h = await probeHealth(s.appPort, WATCH_TIMEOUT_MS)
      if (stopping || restarting || child !== me) return
      // an update run (the update agent) stops and starts the server itself: like the bootstrap with a pending
      // version, the watchdog never acts then, and counts again from the next answer
      let updating = false
      try { updating = updateRunning(home) } catch {}
      if (updating) { watchdog.started(); return }
      let kill = officeWatchdogKills(null)
      try { kill = officeWatchdogKills(fs.readFileSync(p.env, 'utf8')) } catch { /* no office.env: the default */ }
      const act = watchdog.look(h, kill)
      if (!act) return
      say(act.line)
      if (act.kind !== 'kill') return
      restarting = true
      try { await stopServer(); spawnServer() } finally { restarting = false }
    } finally { watching = false }
  }
  const watchTimer = setInterval(() => void watch(), WATCH_EVERY_MS)

  const shutdown = async (sig: string) => {
    if (stopping) return
    stopping = true
    say(`stopping (${sig})`)
    clearInterval(timer)
    clearInterval(watchTimer)
    helper?.stop(true)
    await stopServer()
    process.exit(0)
  }
  process.on('SIGTERM', () => void shutdown('SIGTERM'))
  process.on('SIGINT', () => void shutdown('SIGINT'))
  return await new Promise<never>(() => {})
}

// ---- commands ----------------------------------------------------------------------------------------------------

/** config/office.env merged with command-line choices (configure). */
export function configure(home: string, args: string[], env: Record<string, string | undefined> = process.env): OfficeSettings {
  const p = officePaths(home, env)
  let cur: Record<string, string> = {}
  try { cur = parseEnvFile(fs.readFileSync(p.env, 'utf8')) } catch {}
  const flags: [string, string][] = [
    ['--label', 'TEAMAX_LABEL'], ['--app-port', 'TEAMAX_APP_PORT'], ['--lan-port', 'TEAMAX_LAN_PORT'], ['--helper-port', 'TEAMAX_HELPER_PORT'],
    ['--run-dir', 'TEAMAX_RUN_DIR'], ['--claude-bin', 'TEAMAX_CLAUDE_BIN'], ['--codex-bin', 'TEAMAX_CODEX_BIN'], ['--ca-constraints', 'TEAMAX_CA_CONSTRAINTS'],
    ['--public-host', 'TEAMAX_PUBLIC_HOST'], ['--public-allow-from', 'TEAMAX_PUBLIC_ALLOW_FROM'], ['--public-countries', 'TEAMAX_PUBLIC_COUNTRIES'],
    ['--proxy-port', 'TEAMAX_PROXY_PORT'], ['--claude-auth', 'TEAMAX_CLAUDE_AUTH'],
    ['--tailscale-host', 'TEAMAX_TAILSCALE_HOST'], ['--tailscale-port', 'TEAMAX_TAILSCALE_PORT'], ['--tailscale-bin', 'TEAMAX_TAILSCALE_BIN'],
  ]
  const wasAuth = (cur.TEAMAX_CLAUDE_AUTH ?? '').trim() || 'local-login'
  for (const [f, k] of flags) { const v = arg(args, f); if (v !== undefined) cur[k] = v }
  // the owner's setup-token: checked before anything is written, then subscription mode (unless --claude-auth says)
  const claudeTokenFile = arg(args, '--claude-token-file')
  const claudeToken = claudeTokenFile ? readClaudeToken(claudeTokenFile) : null
  if (claudeToken && arg(args, '--claude-auth') === undefined) cur.TEAMAX_CLAUDE_AUTH = 'subscription'
  // a new LAN port moves the helper page along with it unless it was chosen explicitly
  if (arg(args, '--lan-port') !== undefined && arg(args, '--helper-port') === undefined) delete cur.TEAMAX_HELPER_PORT
  const s = settingsFrom(home, cur)
  // back to this Mac's login from the setup-token mode: the server starts removing the MCP settings of ~/.claude.json
  // (engine/claude-json-guard.ts), so not without the owner's yes when there are any (office test O3)
  if (wasAuth === 'subscription' && s.claudeAuth === 'local-login' && !args.includes('--remove-claude-mcp')) {
    const scan = scanClaudeMcp(path.resolve(arg(args, '--as-home') ?? home), env.HOME || os.homedir())
    if (scan.findings.length || scan.backupsLink || scan.unchecked.length)
      throw new Error(`${headline(scan)} (teamax claude-mcp check lists them). With this Mac's own Claude login the server removes them at every start and after every AI turn, keeping a copy in config/claude-mcp-backups. Add --remove-claude-mcp to switch anyway, or stay in the setup-token mode`)
  }
  // --as-home: the folder the settings are meant for (office-install.sh --check-only writes them into a scratch one)
  const sock = path.join(runDirFor({ ...s, home: path.resolve(arg(args, '--as-home') ?? home) }), 'private', 'server.sock')
  if (Buffer.byteLength(sock) > 103) throw new Error(`the engine socket path ${sock} is longer than macOS allows (103 bytes): install into a shorter folder or pass --run-dir <short folder>`)
  const tokenFile = arg(args, '--tunnel-token-file')
  const token = tokenFile ? readTunnelToken(tokenFile) : null
  if (tokenFile && !s.publicHost) throw new Error('--tunnel-token-file needs --public-host <name> (the internet address this tunnel serves)')
  const asHome = officePaths(path.resolve(arg(args, '--as-home') ?? home), env)
  if (s.claudeAuth === 'subscription' && !claudeToken && !fs.existsSync(asHome.claudeToken) && !fs.existsSync(p.claudeToken))
    throw new Error('subscription mode needs the owner\'s token: --claude-token-file <file with the output of `claude setup-token`>')
  fs.mkdirSync(p.config, { recursive: true, mode: 0o700 })
  fs.writeFileSync(p.env, settingsText(s), { mode: 0o600 })
  if (token) writeSecret(p.tunnelToken, token)
  if (claudeToken) writeSecret(p.claudeToken, claudeToken + '\n')
  return s
}

/** The owner's long-lived Claude token from a file (the output of `claude setup-token`: one sk-ant-oat01-… line). Never
 * printed. */
export function readClaudeToken(file: string): string {
  let raw: string
  try {
    const st = fs.lstatSync(file)
    if (!st.isFile()) throw Object.assign(new Error('not a regular file'), { code: 'not a regular file' })
    raw = fs.readFileSync(file, 'utf8')
  } catch (e) { throw new Error(`Claude token file ${file}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`) }
  const t = raw.trim()
  if (!TOKEN_RE.test(t)) throw new Error(`${file} is not a Claude subscription token (one line starting sk-ant-oat01-, made with \`claude setup-token\`)`)
  return t
}

/**
 * A Cloudflare Tunnel connector token from a file (what `public-address.ts` writes, or the dashboard's "token"): one
 * base64 line of {"a": account, "t": tunnel id, "s": secret}. Checked so a wrong file (the origin cert, a token with
 * a line break inside) fails here and not as a connector that never connects. The token is never printed.
 */
export function readTunnelToken(file: string): string {
  let raw: string
  try { raw = fs.readFileSync(file, 'utf8') } catch (e) { throw new Error(`tunnel token file ${file}: ${(e as NodeJS.ErrnoException).code ?? (e as Error).message}`) }
  const t = raw.trim()
  let ok = false
  if (/^[A-Za-z0-9+/_=-]{40,4096}$/.test(t)) {
    try {
      const j = JSON.parse(Buffer.from(t, 'base64').toString('utf8')) as Record<string, unknown>
      ok = typeof j.a === 'string' && typeof j.t === 'string' && /^[0-9a-f-]{36}$/i.test(j.t) && typeof j.s === 'string' && j.s.length >= 16
    } catch {}
  }
  if (!ok) throw new Error(`${file} is not a Cloudflare Tunnel connector token (one line, made by scripts/office/public-address.ts)`)
  return t
}

/** tunnel id inside a connector token (for status lines; the secret is never shown) */
export function tunnelIdOf(token: string): string | null {
  try { const j = JSON.parse(Buffer.from(token, 'base64').toString('utf8')) as { t?: unknown }; return typeof j.t === 'string' ? j.t : null } catch { return null }
}

/** write a secret file with mode 600 from the start (temporary file + rename) */
function writeSecret(file: string, text: string) {
  const tmp = `${file}.tmp-${process.pid}`
  fs.rmSync(tmp, { force: true })
  fs.writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
  fs.renameSync(tmp, file)
  fs.chmodSync(file, 0o600)
}

async function answers(url: string, timeoutMs = 2000): Promise<boolean> {
  try { return (await fetch(url, { signal: AbortSignal.timeout(timeoutMs), tls: { rejectUnauthorized: false } } as RequestInit)).ok } catch { return false }
}

/** MYCEL_HTML_PDF_BROWSER for the office server: <home>/browser/chrome-headless-shell/current/chrome-headless-shell when
 * office-install.sh put it there (scripts/system/packages.json); null when the environment names one already or there is
 * none (the server then says HTML cannot be printed to PDF). */
export function officeBrowserEnv(p: Pick<OfficePaths, 'browser'>, env: Record<string, string | undefined>): string | null {
  if (env.MYCEL_HTML_PDF_BROWSER) return null
  try { return fs.statSync(p.browser).isFile() ? p.browser : null } catch { return null }
}

/** The document kit's environment for the office server (docs/decisions/20261124-office-mac-doc-kit.md), when
 * office-install.sh put the kit in <home>/kit/current: the kit (MYCEL_DOC_KIT), its fonts for every page render
 * (MYCEL_KIT_FONTS_DIR, files/office-profile.ts), and the documents profile of the dev environment (box_shell builds
 * files with no network in a chat's work folder; its folders under <home>/data/devenv). Nothing without the kit, or when
 * the agent's environment sets the dev environment itself. */
export function officeDocKitEnv(p: Pick<OfficePaths, 'home' | 'data'>, env: Record<string, string | undefined>, documentsMode = true): Record<string, string> {
  if (env.MYCEL_DEV_ENV !== undefined || env.MYCEL_DOC_KIT !== undefined) return {}
  const kit = path.join(p.home, 'kit', 'current')
  try { if (!fs.statSync(path.join(kit, '.key')).isFile()) return {} } catch { return {} }
  // the owner's off switch: TEAMAX_DOCUMENTS_MODE=0 in config/office.env (then teamax restart); the page render stays
  const off = !documentsMode
  return { MYCEL_DOC_KIT: kit, MYCEL_KIT_FONTS_DIR: path.join(kit, 'fonts'), MYCEL_DEV_ENV: '1', MYCEL_DEV_ENV_DOCUMENTS_ONLY: '1', MYCEL_INSTALL_BASE: p.data, ...(off ? { MYCEL_DOCUMENTS_MODE: '0' } : {}) }
}

function agentPath(s: OfficeSettings): string {
  const dirs = [path.join(s.home, 'app', 'bin')]
  for (const b of [s.claudeBin, s.codexBin]) if (b) dirs.push(path.dirname(b))
  dirs.push(path.join(os.homedir(), '.local', 'bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin', '/opt/homebrew/bin', '/usr/local/bin')
  return [...new Set(dirs)].join(':')
}

export function agentPlist(s: OfficeSettings, bun: string): string {
  const p = officePaths(s.home)
  return plist({
    bun, root: s.home, path: agentPath(s), home: os.homedir(), log: p.officeLog, label: s.label,
    args: [path.join(s.home, 'app', 'server', 'src', 'office.js'), 'run', '--home', s.home],
    env: { TEAMAX_HOME: s.home },
  })
}

/** the cloudflared LaunchAgent: app/bin/cloudflared, the connector token read from config/tunnel-token (never on the
 * command line or in the plist), no self-update (the zip pins its version), metrics only on loopback, no remote
 * diagnostics, kept alive by launchd. */
export function tunnelPlist(s: OfficeSettings, cloudflared = path.join(s.home, 'app', 'bin', 'cloudflared')): string {
  const p = officePaths(s.home)
  return plist({
    bun: cloudflared, root: s.home, path: '/usr/bin:/bin:/usr/sbin:/sbin', home: os.homedir(), log: p.tunnelLog, label: tunnelLabel(s),
    args: ['tunnel', '--no-autoupdate', '--metrics', '127.0.0.1:0', '--management-diagnostics=false', 'run', '--token-file', p.tunnelToken],
  })
}

function setupLinks(s: OfficeSettings, origins: string[]): { local: string; desk: string | null } | null {
  let token = ''
  try { token = fs.readFileSync(officePaths(s.home).setupToken, 'utf8').trim() } catch {}
  if (!/^[A-Za-z0-9_-]{16,200}$/.test(token)) return null
  return { local: `http://localhost:${s.appPort}/setup?token=${token}`, desk: origins[0] ? `${origins[0]}/setup?token=${token}` : null }
}

/** Wait for the server on 127.0.0.1. A version that updates a large database first answers "migrating" meanwhile
 * (office/health.ts). The wait goes on while it says so, `seconds` from its last "migrating" and at most
 * MIGRATE_WAIT_MS in all, with a line every minute; 'still-migrating' when that ran out. Under the updater
 * (`migratingIsUp`, TEAMAX_UPDATE_RUN) it returns 'migrating' after UPDATER_MIGRATE_WAIT_MS instead: the updater waits
 * for the rest, and kills an installer that takes 10 minutes. That first part of the wait is here and not only in the
 * updater because the updater that runs this install is the previous version's (an updater without this change waits
 * 150 s and does not know "migrating"): a migration that ends within it gets through such an update too. An updater
 * that waits itself says so (TEAMAX_UPDATER_WAITS_MIGRATING, updaterMs 0). */
export async function waitHealthy(s: Pick<OfficeSettings, 'appPort'>, seconds: number, o: { migratingIsUp?: boolean; say?: (line: string) => void; migrateMs?: number; updaterMs?: number; pollMs?: number } = {}): Promise<'up' | 'migrating' | 'still-migrating' | false> {
  const start = Date.now()
  const migrateMs = o.migrateMs ?? MIGRATE_WAIT_MS
  let end = start + seconds * 1000, said = 0, migrating = false
  for (;;) {
    const h = await probeHealth(s.appPort, 1500)
    const now = Date.now()
    if (typeof h === 'string') return 'up'
    migrating = isMigrating(h)
    if (isMigrating(h)) {
      if (o.migratingIsUp && now - start >= (o.updaterMs ?? UPDATER_MIGRATE_WAIT_MS)) return 'migrating'
      end = now - start < migrateMs ? Math.max(end, now + seconds * 1000) : Math.min(end, now)
      if (o.say && now - said >= 60_000) { o.say(`the server is updating its database (${h.progress || '-'}), ${Math.round((now - start) / 1000)} s so far ...`); said = now }
    }
    if (now >= end) return migrating ? 'still-migrating' : false
    await Bun.sleep(o.pollMs ?? 1000)
  }
}
/** `office.js install` run by hand: the LaunchAgent is loaded but the server did not answer within the wait. Not 0 (the
 * setup link and the rest are not printed, and a script must not take it for an install that answers), and not 1 (the
 * server may be up a minute later: office-install.sh says "still starting", not "did not start"). */
export const INSTALL_STILL_STARTING = 3
/** What `office.js install` says and returns when its wait ended with no answer and nothing is handed to an updater.
 * Pure. Under the updater, or with the LaunchAgent gone: 1, as before (the updater rolls back). */
export function installNoAnswer(o: { underUpdater: boolean; agentLoaded: boolean; teamax: string; logs: string }): { code: number; line: string } {
  if (o.underUpdater || !o.agentLoaded) return { code: 1, line: `the server did not answer within 90 s; see ${o.logs}` }
  return { code: INSTALL_STILL_STARTING, line: `the server has not answered yet (waited 90 s). It may still be starting: check with ${o.teamax} status in a minute; see ${o.logs}` }
}
/** how long `office.js install` under the updater waits for a migrating server itself: the updater kills the installer
 * after 10 minutes (update.ts), which may spend 4 of them on a new headless browser before it stops the server */
export const UPDATER_MIGRATE_WAIT_MS = 4 * 60_000

/** accounts.js / admin.js of this bundle (or the sources in a checkout) with this installation's config */
function runTool(home: string, tool: 'accounts' | 'admin', args: string[], stdin: 'inherit' | 'ignore' = 'ignore', onJson?: (j: Record<string, unknown>) => string): number {
  const p = officePaths(home)
  const src = tool === 'accounts' ? ['accounts.js', path.join('..', 'auth', 'cli.ts')] : ['admin.js', path.join('..', 'system', 'cli.ts')]
  const file = src.map((f) => path.join(import.meta.dir, f)).find((f) => fs.existsSync(f))
  if (!file) throw new Error(`${src[0]} missing from this bundle`)
  const r = Bun.spawnSync([process.execPath, file, ...args], {
    cwd: p.home, stdin, stdout: onJson ? 'pipe' : 'inherit', stderr: 'inherit',
    env: { ...(process.env as Record<string, string>), MYCEL_CONFIG: p.serverJson, MYCEL_MODE: 'dev' },
  })
  if (onJson) {
    const out = r.stdout?.toString() ?? ''
    let j: Record<string, unknown> | null = null
    try { j = JSON.parse(out) } catch {}
    console.log(j ? onJson(j) : out.trim())
  }
  return r.exitCode ?? 1
}

const mb = (n: unknown) => typeof n === 'number' ? `${(n / 1024 / 1024).toFixed(1)} MB` : '?'

/** `teamax backup`: two lines instead of the backup's JSON */
export function backupSummary(j: Record<string, unknown>): string {
  const db = j.db as { size?: number } | undefined, team = j.team as { archiveSize?: number } | undefined
  return `백업을 만들었어요 / backup made: ${j.id ?? '?'} (${j.createdAt ?? ''}; 데이터베이스 ${mb(db?.size)}, 팀 폴더 ${mb(team?.archiveSize)})\n` +
    '  관리자 > 시스템 > 백업에 보이고, 이 맥의 디스크에 있어요. 외장 디스크로는 / to an external disk: teamax archive <파일 / file>'
}

/** `teamax archive`: three lines instead of the archive's JSON */
export function archiveSummary(j: Record<string, unknown>): string {
  return `보관본을 만들었어요 / archive written: ${j.file ?? '?'} (${mb(j.size)}, 팀 파일 ${j.files ?? '?'}개, ${j.encrypted ? '암호화됨 / encrypted' : '암호 없음 / not encrypted'})\n` +
    `  SHA-256 ${j.sha256 ?? '?'}\n  암호를 잊으면 복원할 수 없어요 / without the password it cannot be restored.`
}

/** Is something listening on 127.0.0.1:port? */
async function listening(port: number): Promise<boolean> {
  try {
    const sock = await Promise.race([
      Bun.connect({ hostname: '127.0.0.1', port, socket: { data() {} } }),
      Bun.sleep(800).then(() => null),
    ])
    sock?.end()
    return !!sock
  } catch { return false }
}

/** The ports this installation needs that another program holds. office-install.sh runs this after stopping its own
 * agent, so a port held by the previous version of this installation is free again. */
export async function portProblems(s: Pick<OfficeSettings, 'appPort' | 'lanPort' | 'helperPort'> & Partial<Pick<OfficeSettings, 'proxyPort' | 'tailscaleHost' | 'tailscalePort'>>, o: { tailnetIp?: string | null; servePorts?: number[] } = {}): Promise<string[]> {
  const out: string[] = []
  // the Tailscale port: tailscaled answers the ports `tailscale serve` / Funnel use, so our listener would get nothing
  if (s.tailscaleHost && s.tailscalePort && o.servePorts?.includes(s.tailscalePort)) out.push(`port ${s.tailscalePort} is used by \`tailscale serve\` / Funnel on this Mac: choose another with teamax tailscale-address on --port <port>`)
  const want: [number, string, string][] = [
    ...(s.tailscaleHost && s.tailscalePort && o.tailnetIp ? [[s.tailscalePort, o.tailnetIp, '--tailscale-port'] as [number, string, string]] : []),
    [s.appPort, '127.0.0.1', '--app-port'], [s.lanPort, '0.0.0.0', '--lan-port'],
    ...(s.proxyPort ? [[s.proxyPort, '127.0.0.1', '--proxy-port'] as [number, string, string]] : []),
    ...(s.helperPort ? [[s.helperPort, '0.0.0.0', '--helper-port'] as [number, string, string]] : []),
  ]
  for (const [port, hostname, flag] of want) {
    let busy = hostname.startsWith('100.') ? false : await listening(port)
    if (!busy) {
      // the Tailscale address: only "in use" counts (an address that is not up yet is the listener's own wait)
      try { Bun.listen({ hostname, port, socket: { data() {} } }).stop(true) } catch (e) { busy = !hostname.startsWith('100.') || /EADDRINUSE|in use/i.test(`${(e as { code?: string }).code ?? ''} ${(e as Error).message}`) }
    }
    if (busy) out.push(`port ${port} is in use by another program: choose another with ${flag} <port>${flag === '--app-port' ? ' (with an internet address, the owner then runs public-address.ts set <name> --port <that port> so the tunnel points at it)' : ''}`)
  }
  return out
}

/** the newest server log (logs/server/*.log, JSON lines) */
function newestServerLog(dir: string): string | null {
  try {
    const files = fs.readdirSync(dir).filter((f) => !f.startsWith('.')).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).isFile())
    files.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)
    return files[0] ?? null
  } catch { return null }
}

/** Put a restored archive (<dir>/db/app.sqlite, <dir>/team) in place of data/app.db and team/. The previous ones
 * stay next to them as *.before-restore-<time>. Every sign-in ends (the same as the admin restore, endSessions):
 * a session ended after the archive was made must not work again. The engine session stashes (data/sessions)
 * belong to the replaced database and are moved aside too, so every chat starts fresh from the restored history. */
export function swapInRestore(home: string, restored: string, stamp = new Date().toISOString().replace(/[:.]/g, '-')): { db: string; team: string; sessions: string | null } {
  const p = officePaths(home)
  const db = path.join(p.data, 'app.db')
  const oldDb = `${db}.before-restore-${stamp}`
  const oldTeam = `${p.team}.before-restore-${stamp}`
  const incoming = path.join(restored, 'db', 'app.sqlite')
  endSessions(incoming) // before it is in place: a failure here leaves the current installation untouched
  if (fs.existsSync(db)) fs.renameSync(db, oldDb)
  for (const sfx of ['-wal', '-shm']) fs.rmSync(db + sfx, { force: true })
  fs.renameSync(incoming, db)
  fs.chmodSync(db, 0o600)
  if (fs.existsSync(p.team)) fs.renameSync(p.team, oldTeam)
  fs.renameSync(path.join(restored, 'team'), p.team)
  fs.chmodSync(p.team, 0o700)
  const stashes = path.join(p.data, 'sessions')
  let oldSessions: string | null = null
  if (fs.existsSync(stashes)) {
    oldSessions = `${stashes}.before-restore-${stamp}`
    try { fs.renameSync(stashes, oldSessions) } catch { fs.rmSync(stashes, { recursive: true, force: true }); oldSessions = null }
  }
  fs.rmSync(p.setupToken, { force: true })
  fs.rmSync(restored, { recursive: true, force: true })
  return { db: oldDb, team: oldTeam, sessions: oldSessions }
}

// ---- the internet address (cloudflared LaunchAgent) ---------------------------------------------------------

const tunnelAgentOf = (s: OfficeSettings) => launchAgent(tunnelLabel(s), officePaths(s.home).plist(tunnelLabel(s)))

/** Bring the cloudflared agent in line with the settings: (re)started with a public address and a token, stopped and
 * removed without one. Returns a line for the owner ('' when there is nothing to say). */
export async function syncTunnelAgent(s: OfficeSettings): Promise<string> {
  const p = officePaths(s.home)
  const ta = tunnelAgentOf(s)
  const file = p.plist(tunnelLabel(s))
  if (!s.publicHost) {
    const was = fs.existsSync(file) || ta.loaded()
    if (ta.loaded()) { ta.stop(); await Bun.sleep(500) }
    fs.rmSync(file, { force: true })
    return was ? '인터넷 주소 꺼짐 / internet address off (cloudflared stopped)' : ''
  }
  if (!fs.existsSync(p.tunnelToken)) return `인터넷 주소 ${s.publicHost}: 연결 토큰이 없어요 / no connector token: ${path.join(s.home, 'teamax')} public-address set ${s.publicHost} <token file>`
  const cf = path.join(s.home, 'app', 'bin', 'cloudflared')
  if (!fs.existsSync(cf)) return `cloudflared is missing from ${path.dirname(cf)}: run office-install.sh from a newer zip`
  if (ta.loaded()) { ta.stop(); await Bun.sleep(1000) }
  fs.mkdirSync(p.logs, { recursive: true, mode: 0o750 })
  // a long outage can fill the log with "origin unreachable" lines: keep one older file
  try { if (fs.statSync(p.tunnelLog).size > 10 * 1024 * 1024) fs.renameSync(p.tunnelLog, `${p.tunnelLog}.1`) } catch {}
  fs.mkdirSync(p.agentsDir, { recursive: true })
  fs.writeFileSync(file, tunnelPlist(s, cf), { mode: 0o644 })
  return `cloudflared (${tunnelLabel(s)}): ${ta.start()}`
}

/** What https://<public host>/api/health says through Cloudflare: 'ok', 'origin' (502/504: the tunnel is connected but
 * its ingress does not reach this Mac's app port, e.g. the app port was changed at install and the owner's Mac still
 * points the tunnel at 47830), 'tunnel' (530: no connector of that tunnel is running, or the token belongs to
 * another tunnel), 'none' (no answer: DNS, no internet). */
export type PublicProbe = 'ok' | 'origin' | 'tunnel' | 'none'
export function classifyPublic(status: number | null): PublicProbe {
  if (status === null) return 'none'
  if (status >= 200 && status < 400) return 'ok'
  if (status === 502 || status === 504) return 'origin'
  if (status === 530) return 'tunnel'
  return 'none'
}
async function probePublic(host: string, timeoutMs = 4000): Promise<PublicProbe> {
  try { return classifyPublic((await fetch(`https://${host}/api/health`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' })).status) } catch { return 'none' }
}
const probeWord = (r: PublicProbe) => r === 'ok' ? 'answers' : r === 'origin' ? '502 (the tunnel points elsewhere)' : r === 'tunnel' ? '530 (no connector)' : 'no answer'

/** wait until https://<public host>/api/health answers through Cloudflare (the connector needs a few seconds) */
async function waitPublic(host: string, seconds: number): Promise<PublicProbe> {
  let last: PublicProbe = 'none'
  for (let i = 0; i < seconds; i += 2) {
    last = await probePublic(host)
    if (last === 'ok') return last
    await Bun.sleep(2000)
  }
  return last
}

/** the owner-facing explanation of a probe that did not answer (Korean, then the command) */
export function publicProblem(s: Pick<OfficeSettings, 'publicHost' | 'appPort'>, r: PublicProbe, tunnelLog: string): string {
  const h = s.publicHost
  if (r === 'origin') return [
    `https://${h} → 502: Cloudflare 터널은 연결됐지만 이 맥의 앱 포트(127.0.0.1:${s.appPort})가 아닌 곳을 가리켜요 / the tunnel does not point at this Mac's app port.`,
    `  Cloudflare에 로그인한 맥에서 / on the Mac with the Cloudflare login: bun scripts/office/public-address.ts set ${h} --port ${s.appPort} --cert <cert 파일>`,
    '  (이 맥에서는 다시 할 일이 없어요 / nothing to redo on this Mac)',
  ].join('\n')
  if (r === 'tunnel') return [
    `https://${h} → 530: 이 이름의 터널에 연결된 cloudflared가 없어요 (토큰이 다른 터널 것이거나 cloudflared가 멈춤) / no connector for this name's tunnel.`,
    `  확인 / check: ${tunnelLog} , teamax public-address status , Cloudflare에 로그인한 맥에서 public-address.ts status ${h}`,
  ].join('\n')
  return `https://${h}: 아직 답이 없어요 / no answer yet: 이름(DNS)과 인터넷 연결을 확인해 주세요 (Cloudflare에 로그인한 맥에서 public-address.ts status ${h}), ${tunnelLog}`
}

async function publicAddress(home: string, args: string[]): Promise<number> {
  const [sub = 'status', ...rest] = args.filter((a, i) => !(a === '--home' || args[i - 1] === '--home'))
  const say2 = (t: string) => { if (t) console.log(t) }
  if (sub === 'set') {
    const [host, tokenFile] = rest
    if (!host || !tokenFile) { console.error('usage: teamax public-address set <app.example.com> <connector token file>'); return 2 }
    const before = loadSettings(home)
    const s = configure(home, ['--public-host', host, '--tunnel-token-file', tokenFile])
    console.log(`인터넷 주소 / internet address: https://${s.publicHost}  (토큰 / token: ${officePaths(home).tunnelToken}, 600)`)
    console.log(`이 맥의 앱 포트 / this Mac's app port: ${s.appPort} (Cloudflare 터널이 http://127.0.0.1:${s.appPort}을 가리켜야 해요 / the tunnel must point there)`)
    return (await applyPublicChange(s, before.publicHost !== s.publicHost)) ? 0 : 1
  }
  if (sub === 'off') {
    const before = loadSettings(home)
    const s = configure(home, ['--public-host', ''])
    fs.rmSync(officePaths(home).tunnelToken, { force: true })
    say2(await syncTunnelAgent(s))
    if (before.publicHost) await restartServer(s)
    console.log('인터넷 주소를 껐어요 / internet address off. 사무실 안 주소는 그대로예요 / the office addresses are unchanged.')
    const name = before.publicHost ?? '<name>'
    console.log(`Cloudflare 쪽 이름·터널 지우기 (Cloudflare에 로그인한 맥에서) / remove the name and tunnel at Cloudflare (on the Mac with the Cloudflare login): bun scripts/office/public-address.ts remove ${name} --cert <cert 파일>`)
    return 0
  }
  if (sub === 'status') {
    const s = loadSettings(home)
    const p = officePaths(home)
    if (!s.publicHost) { console.log('인터넷 주소 없음 / no internet address (teamax public-address set <name> <token file>)'); return 0 }
    const ta = tunnelAgentOf(s)
    let id: string | null = null
    try { id = tunnelIdOf(readTunnelToken(p.tunnelToken)) } catch {}
    const probe = await probePublic(s.publicHost, 6000)
    console.log(`internet address  https://${s.publicHost}  ${probeWord(probe)}`)
    console.log(`  app port        127.0.0.1:${s.appPort} (the tunnel's ingress must be http://127.0.0.1:${s.appPort})`)
    console.log(`  token           ${id ? `tunnel ${id} (${p.tunnelToken})` : 'missing or not a connector token'}`)
    console.log(`  cloudflared     ${!fs.existsSync(p.plist(tunnelLabel(s))) ? 'not installed' : ta.loaded() ? `running${ta.pid() ? ` (pid ${ta.pid()})` : ''}` : 'stopped'}`)
    if (s.publicAllowFrom.length || s.publicCountries.length) console.log(`  allow-list      ${[...s.publicAllowFrom, ...s.publicCountries].join(', ')}`)
    console.log(`  log             ${p.tunnelLog}`)
    if (probe !== 'ok') console.log(publicProblem(s, probe, p.tunnelLog))
    return 0
  }
  console.error('usage: teamax public-address set <app.example.com> <token file> | off | status')
  return 2
}

/** https://<Tailscale name>[:port]/api/health from this Mac, with the normal certificate check (the Let's Encrypt
 * certificate must be trusted as it is: that is the point). 'ok', 'cert' (TLS refused the certificate), 'none'. */
async function probeTailnet(origin: string, timeoutMs = 4000): Promise<'ok' | 'cert' | 'none'> {
  try { return (await fetch(`${origin}/api/health`, { signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' })).ok ? 'ok' : 'none' } catch (e) {
    return /certificate|CERT_|SSL|TLS/i.test(String((e as { code?: string }).code ?? '') + (e as Error).message) ? 'cert' : 'none'
  }
}
const tailnetWord = (r: 'ok' | 'cert' | 'none') => r === 'ok' ? 'answers' : r === 'cert' ? 'certificate refused' : 'no answer'

async function waitTailnet(origin: string, seconds: number): Promise<'ok' | 'cert' | 'none'> {
  let last: 'ok' | 'cert' | 'none' = 'none'
  for (let i = 0; i < seconds; i += 2) {
    last = await probeTailnet(origin)
    if (last === 'ok') return last
    await Bun.sleep(2000)
  }
  return last
}

/** teamax tailscale-address on [--port N] [--bin PATH] | off | status */
export async function tailscaleAddress(home: string, args: string[], o: { run?: Run; restart?: (s: OfficeSettings) => Promise<void>; probe?: (origin: string) => Promise<'ok' | 'cert' | 'none'>; out?: (l: string) => void } = {}): Promise<number> {
  const [sub = 'status'] = args.filter((a, i) => !a.startsWith('--') && !args[i - 1]?.startsWith('--'))
  const out = o.out ?? console.log
  const before = loadSettings(home)
  const p = officePaths(home)
  if (sub === 'on') {
    // --bin <path>: a Tailscale CLI outside the usual places (the not-found line below names this option)
    const binArg = arg(args, '--bin')
    const bin = o.run ? (binArg ?? before.tailscaleBin ?? 'tailscale') : findTailscaleBin({ configured: binArg ?? before.tailscaleBin })
    if (!bin) { out('Tailscale CLI를 찾지 못했어요 / the Tailscale CLI was not found: install the Tailscale app from https://tailscale.com/download/mac and sign in (or pass --bin <path>)'); return 1 }
    const run = o.run ?? runner(bin)
    const node = readNode(run)
    if (node.problem || !node.certName || !node.ipv4) { out(`Tailscale: ${node.problem ?? 'no certificate name'}`); return 1 }
    const portArg = arg(args, '--port')
    const next = settingsFrom(home, { ...parseEnvFile(fs.existsSync(p.env) ? fs.readFileSync(p.env, 'utf8') : ''), TEAMAX_TAILSCALE_HOST: node.certName, ...(portArg !== undefined ? { TEAMAX_TAILSCALE_PORT: portArg } : {}) })
    // a port our own running listener holds is fine; one `tailscale serve` uses or another program holds is not
    const moved = before.tailscaleHost !== next.tailscaleHost || before.tailscalePort !== next.tailscalePort
    const bad = await portProblems({ ...next, appPort: 0, lanPort: 0, helperPort: 0, proxyPort: 0 } as OfficeSettings, { tailnetIp: moved ? node.ipv4 : null, servePorts: readServePorts(run) })
      // portProblems names the install option (--tailscale-port); here the option is this command's --port
      .then((l) => l.filter((x) => x.includes(String(next.tailscalePort))).map((x) => x.replace('with --tailscale-port <port>', 'with teamax tailscale-address on --port <port>')))
    if (bad.length) { for (const b of bad) out(b); return 1 }
    // the certificate first: nothing is written when Tailscale cannot give one
    fs.mkdirSync(p.tls, { recursive: true, mode: 0o700 })
    const cert = refreshTailnetCert(p.tls, node.certName, run)
    if (!cert.ok) { out(`인증서를 받지 못했어요 / no certificate: ${cert.warning ?? 'unknown'}`); return 1 }
    const s = configure(home, ['--tailscale-host', node.certName, '--tailscale-port', String(next.tailscalePort), ...(o.run ? [] : ['--tailscale-bin', bin])])
    const origin = tailnetOrigin(s)!
    out(`Tailscale 주소 / Tailscale address: ${origin}  (${node.ipv4}, 인증서 ${Math.floor(cert.daysLeft ?? 0)}일 남음 / certificate ${Math.floor(cert.daysLeft ?? 0)} days left)`)
    await (o.restart ?? restartServer)(s)
    const r = await (o.probe ?? ((x: string) => waitTailnet(x, 30)))(origin)
    out(r === 'ok' ? `${origin} 답함 / answers. 같은 tailnet의 기기에서 이 주소를 여세요 / open it on any device of the tailnet.` : `${origin}: ${tailnetWord(r)} (see ${p.officeLog})`)
    out('팀장 계정 만들기(첫 설정)는 이 주소에서 안 돼요: 이 맥이나 사무실 데스크에서 하세요 / the first-run setup is refused on this address: do it on this Mac or an office desk.')
    return r === 'ok' ? 0 : 1
  }
  if (sub === 'off') {
    const s = configure(home, ['--tailscale-host', '', '--tailscale-port', ''])
    for (const f of Object.values(tailnetCertPaths(p.tls))) fs.rmSync(f, { force: true })
    if (before.tailscaleHost) await (o.restart ?? restartServer)(s)
    out('Tailscale 주소를 껐어요 / Tailscale address off. 사무실 안 주소는 그대로예요 / the office addresses are unchanged.')
    return 0
  }
  if (sub === 'status') {
    if (!before.tailscaleHost) { out('Tailscale 주소 없음 / no Tailscale address (teamax tailscale-address on)'); return 0 }
    const origin = tailnetOrigin(before)!
    const node = tailnetNode(before, o.run ?? tailscaleRun(before))
    const left = daysLeft(tailnetCertPaths(p.tls).crt)
    const r = await (o.probe ?? probeTailnet)(origin)
    out(`Tailscale address  ${origin}  ${tailnetWord(r)}`)
    out(`  this Mac        ${node?.ipv4 ?? 'no Tailscale IPv4 address'}${node?.problem ? ` (${node.problem})` : ''}`)
    out(`  certificate     ${left === null ? 'none yet' : `${Math.floor(left)} days left (Tailscale renews it; checked every 12 h)`}`)
    out(`  log             ${p.officeLog}`)
    return 0
  }
  out('usage: teamax tailscale-address on [--port N] [--bin PATH] | off | status')
  return 2
}

/** Start the agent. When launchd refuses and the owner switched the job off in System Settings (TC-3451), say that
 * instead of launchd's own error. */
export function startAgent(agent: { start(): string }, plistFile: string, home: string, state: (f: string) => 'on' | 'off' | 'unknown' = loginItemState): string {
  try { return agent.start() } catch (e) {
    if (state(plistFile) !== 'off') throw e
    throw new Error(`the server was not started\n${loginItemOffText('server', path.join(home, 'teamax'))}`)
  }
}

/** The first line of `teamax status`, and under it what to do when the owner switched the job off in System Settings. */
export function agentStatusLines(o: { installed: boolean; loaded: boolean; pid: number | null; plistFile: string; home: string; state?: (f: string) => 'on' | 'off' | 'unknown' }): string[] {
  if (!o.installed) return ['not installed']
  if (o.loaded) return [`running${o.pid ? ` (pid ${o.pid})` : ' (starting)'}`]
  if ((o.state ?? loginItemState)(o.plistFile) === 'off') return ['installed, switched off in System Settings', loginItemOffText('server', path.join(o.home, 'teamax'))]
  return ['installed, stopped (teamax start)']
}

/** the server reads the public address from server.json, which the supervisor writes at its start */
async function restartServer(s: OfficeSettings) {
  const agent = launchAgent(s.label, officePaths(s.home).plist(s.label))
  if (!fs.existsSync(officePaths(s.home).plist(s.label))) return
  if (agent.loaded()) { agent.stop(); await Bun.sleep(1000) }
  console.log(`${PRODUCT.displayName}: ${startAgent(agent, officePaths(s.home).plist(s.label), s.home)}`)
  const up = await waitHealthy(s, 90, { say: (l) => console.log(l) })
  if (up === 'still-migrating') console.log(`the server is still updating its database; see ${officePaths(s.home).officeLog}`)
  else if (!up) console.log(`the server did not answer within 90 s; see ${officePaths(s.home).officeLog}`)
}

/** true when the internet address answers afterwards (else the reason is printed and `set` exits 1) */
async function applyPublicChange(s: OfficeSettings, serverToo: boolean): Promise<boolean> {
  if (serverToo || !launchAgent(s.label, officePaths(s.home).plist(s.label)).loaded()) await restartServer(s)
  console.log(await syncTunnelAgent(s))
  if (!fs.existsSync(officePaths(s.home).plist(tunnelLabel(s)))) return false
  console.log(`https://${s.publicHost} 확인 중 / checking ...`)
  const r = await waitPublic(s.publicHost!, 60)
  if (r === 'ok') {
    console.log(`인터넷 주소가 답해요 / the internet address answers: https://${s.publicHost}`)
    console.log(`데스크 카드를 다시 인쇄해 주세요 / print the desk card again: ${path.join(s.home, 'teamax')} card`)
    return true
  }
  console.log(publicProblem(s, r, officePaths(s.home).tunnelLog))
  return false
}

// ---- desktop app installers (Settings → Apps) ---------------------------------------------------------------

export const downloadsDir = (home: string) => path.join(officePaths(home).data, 'downloads')

const DESKTOP_USAGE = [
  'usage: teamax desktop list',
  '       teamax desktop add <installer.exe|.dmg> [--version x.y.z] [--keep]   offer it under Settings → Apps',
  '       teamax desktop remove <file name>',
  '       teamax desktop add-from <folder>... [--fallback <folder>] [--manifest desktop.sha256] [--dry-run] [--keep]',
  '  --version  when the file name has no version     --keep  keep the older ones of the platform too',
].join('\n')

const what = (i: Omit<DownloadItem, 'sha256'>) =>
  `${platformWord(i.platform)}${i.arch && i.arch !== 'universal' ? ` (${i.arch === 'arm64' ? 'Apple Silicon' : 'Intel'} only)` : ''} ${i.version} (${i.file}, ${sizeText(i.size)}, ${signatureWord(i.signature, i.signed)})`

const signatureWord = (s: Signature | undefined, signed: boolean) =>
  signed || s === 'verified' ? '서명 확인됨 / signature verified' : s === 'unverified' ? '서명 있음(확인 안 됨) / signed, not verified' : '서명 없음 / unsigned'

function addedLine(r: AddResult): string {
  return (r.unchanged ? `이미 올라가 있어요 / already offered: ${what(r.item)}` : `데스크톱 앱을 올렸어요 / desktop app added: ${what(r.item)}`) +
    (r.removed.length ? `\n  이전 파일 지움 / older one removed: ${r.removed.join(', ')}` : '')
}

/** a yes/no question on the terminal (stderr, so office-install.sh's output filter does not hold it back); no
 * terminal = no */
export function askTerminal(q: string): boolean {
  if (!process.stdin.isTTY) return false
  process.stderr.write(`${q} [y/N] `)
  const buf = Buffer.alloc(256)
  let n = 0
  try { n = fs.readSync(0, buf, 0, buf.length, null) } catch { return false }
  return /^\s*(y|yes|예|네|ㅇ)/i.test(buf.toString('utf8', 0, n))
}

/** `teamax desktop …` (exit code) */
export function desktopCommand(home: string, argv: string[], out: (s: string) => void = console.log, o: { ask?: (q: string) => boolean } = {}): number {
  const args = argv.filter((a, i) => !(a === '--home' || argv[i - 1] === '--home'))
  const flag = (n: string) => { const i = args.indexOf(n); if (i < 0) return undefined; const v = args[i + 1]; args.splice(i, 2); return v }
  const version = flag('--version'), fallback = flag('--fallback'), manifestFile = flag('--manifest')
  const keep = args.includes('--keep'), dry = args.includes('--dry-run')
  const [sub = 'list', ...rest] = args.filter((a) => a !== '--keep' && a !== '--dry-run')
  const dir = downloadsDir(home)
  const teamax = path.join(home, 'teamax')
  const where = '팀원은 설정 → 앱에서 내려받아요 / members download it under Settings → Apps'
  if (sub === '--help' || sub === '-h' || sub === 'help') { out(DESKTOP_USAGE); return 0 }
  if (sub === 'list') {
    const { items, stray } = listInstallers(dir)
    if (!items.length) out(`올라간 데스크톱 앱 없음 / no desktop app offered (${dir}). 올리기 / add: ${teamax} desktop add <${PRODUCT.artifactBase}-Setup-…-x64.exe | ${PRODUCT.artifactBase}-…-mac-universal.dmg>`)
    for (const i of items) out(`${platformWord(i.platform).padEnd(8)} ${i.version.padEnd(10)} ${sizeText(i.size).padStart(9)}  ${i.signed ? 'verified  ' : i.signature === 'unverified' ? 'unverified' : 'unsigned  '}  ${i.file}${i.arch && i.arch !== 'universal' ? ` (${i.arch} only)` : ''}${i.sha256 ? `  sha256 ${i.sha256.slice(0, 16)}…` : ''}`)
    if (stray.length) out(`목록에 없는 파일 (안 보임) / files not in the list (not shown): ${stray.join(', ')}`)
    return 0
  }
  if (sub === 'add') {
    if (rest.length !== 1) { console.error(DESKTOP_USAGE); return 2 }
    const src = path.resolve(rest[0]!)
    if (!fs.existsSync(src)) { console.error(`teamax: 파일이 없어요 / no such file: ${src}`); return 1 }
    out(addedLine(addInstaller(dir, src, { version, keep })))
    out(where)
    return 0
  }
  if (sub === 'remove') {
    if (rest.length !== 1) { console.error(DESKTOP_USAGE); return 2 }
    if (!removeInstaller(dir, rest[0]!)) { console.error(`teamax: ${path.basename(rest[0]!)} is not offered (teamax desktop list)`); return 1 }
    out(`내렸어요 / removed: ${path.basename(rest[0]!)}`)
    return 0
  }
  if (sub === 'add-from') {
    // Which file per platform: with the bundle's desktop.sha256 only files it lists (by name and hash), from any of the
    // folders; without one, the newest in the bundle's folders (the bundle, the folder next to it). The --fallback
    // folder (~/Downloads) is looked at only for a platform those have nothing for, and its file is added only when
    // the owner says yes on the terminal: a stray or planted file there never becomes the app everyone downloads.
    const main = rest.map((d) => path.resolve(d))
    const fb = fallback ? path.resolve(fallback) : null
    const manifest = manifestFile ? readManifest(path.resolve(manifestFile)) : null
    type Pick = Found & { ask: boolean }
    const picks: Pick[] = []
    const notes: string[] = []
    for (const platform of ['windows', 'mac'] as const) {
      if (manifest) {
        const listed = [...main, ...(fb ? [fb] : [])].flatMap((d) => findInstallers([d]).filter((f) => f.platform === platform))
        let hit: Found | undefined
        for (const d of [...main, ...(fb ? [fb] : [])]) {
          let names: string[] = []
          try { names = fs.readdirSync(d) } catch { continue }
          for (const n of names) {
            const sha = manifest.get(n)
            if (!sha || platformOf(n) !== platform) continue
            const f = path.join(d, n)
            try { if (fs.statSync(f).isFile() && sha256File(f) === sha) { hit = { file: f, platform, version: versionFromName(n) ?? '' }; break } } catch {}
          }
          if (hit) break
        }
        if (hit && hit.version) picks.push({ ...hit, ask: false })
        // another copy of a listed file (same name and hash, e.g. the exe both next to the zip and in ~/Downloads) is no news
        const isListed = (f: Found) => { try { return manifest.get(path.basename(f.file)) === sha256File(f.file) } catch { return false } }
        for (const f of listed) if ((!hit || fs.realpathSync(f.file) !== fs.realpathSync(hit.file)) && !isListed(f)) notes.push(`목록(${MANIFEST})과 다른 파일이라 건너뜀 / not in the bundle's ${MANIFEST}, skipped: ${f.file} (to offer it anyway: ${teamax} desktop add "${f.file}")`)
        continue
      }
      const near = findInstallers(main).find((f) => f.platform === platform)
      if (near) { picks.push({ ...near, ask: false }); continue }
      const far = fb ? findInstallers([fb]).find((f) => f.platform === platform) : undefined
      if (far) picks.push({ ...far, ask: true })
    }
    if (!picks.length) {
      for (const n of notes) out(n)
      out(`데스크톱 앱 설치 파일 없음 / no desktop installer found (${PRODUCT.artifactBase}-Setup-*-x64.exe, ${PRODUCT.artifactBase}-*-mac*.dmg)`)
      return 0
    }
    let bad = 0, offered = 0
    for (const f of picks) {
      let plan: AddPlan
      try { plan = planAdd(dir, f.file, { keep }) } catch (e) { bad++; out(`올리지 못함 / not added: ${f.file}: ${(e as Error).message}`); continue }
      if (plan.action === 'refused') { out(`올리지 않음 / not added: ${f.file}: ${plan.reason}`); continue }
      if (plan.action === 'unchanged') { offered++; out(`이미 올라가 있어요 / already offered: ${what(plan.item)}`); continue }
      if (f.ask) {
        const q = koResolveMarks(`${f.file}은(는) 압축 파일 옆이 아니라 ${path.dirname(f.file)}에 있어요. 팀원 모두가 내려받을 앱으로 올릴까요? / found in ${path.dirname(f.file)}, not next to the bundle: offer it to everyone?`)
        if (dry) { out(`물어볼 파일 / would ask about: ${f.file} (${platformWord(f.platform)} ${f.version})`); continue }
        if (!(o.ask ?? askTerminal)(q)) { out(`올리지 않음 / not added: ${f.file} (${path.dirname(f.file)}의 파일은 묻고 올림 / files there are added only when you say yes; or: ${teamax} desktop add "${f.file}")`); continue }
      }
      if (dry) { out(`올릴 파일 / would add: ${f.file} (${platformWord(f.platform)} ${f.version})${plan.replaces.length ? `, replacing ${plan.replaces.join(', ')}` : ''}`); continue }
      try { out(`${addedLine(addInstaller(dir, f.file, { keep }))}\n  ← ${f.file}`); offered++ } catch (e) { bad++; out(`올리지 못함 / not added: ${f.file}: ${(e as Error).message}`) }
    }
    for (const n of notes) out(n)
    if (!dry && offered) out(where)
    if (!dry && !listInstallers(dir).items.length) out(`아직 올라간 데스크톱 앱 없음 / no desktop app is offered yet: ${teamax} desktop add <file>`)
    return bad ? 1 : 0
  }
  console.error(DESKTOP_USAGE)
  return 2
}

function teamIsSetUp(home: string): boolean {
  const db = path.join(officePaths(home).data, 'app.db')
  if (!fs.existsSync(db)) return false
  const d = new Database(db, { readonly: true })
  try { return ((d.query('SELECT COUNT(*) AS n FROM users').get() as { n: number }).n ?? 0) > 0 } catch { return false } finally { d.close() }
}

export async function main(argv: string[]): Promise<number> {
  const [cmd = 'status', ...args] = argv
  const home = arg(args, '--home') ?? process.env.TEAMAX_HOME ?? defaultHome()
  if (!home) { console.error('office: pass --home <install folder>'); return 2 }
  if (cmd === 'run') return await run(path.resolve(home))
  if (cmd === 'configure') { const s = configure(home, args); console.log(settingsText(s).trim()); return 0 }
  if (cmd === 'claude-mcp') return claudeMcpCommand(path.resolve(home), args)
  const s = loadSettings(home)
  const p = officePaths(home)
  const agent = launchAgent(s.label, p.plist(s.label))
  const lines = (txt: string) => console.log(txt)
  switch (cmd) {
    case 'install': {
      if (process.platform !== 'darwin') throw new Error('office mode runs on macOS')
      if (agent.loaded()) { agent.stop(); await Bun.sleep(1000) }
      if (tunnelAgentOf(s).loaded()) tunnelAgentOf(s).stop()
      const st = prepare(home)
      fs.mkdirSync(p.agentsDir, { recursive: true })
      fs.mkdirSync(p.logs, { recursive: true, mode: 0o750 })
      // <home>/bin/<product name> starts app/bin/bun: its file name is what the Mac shows under Login Items (./login-item.ts)
      const text = agentPlist(s, ensureAgentProgram(s.home) ?? process.execPath)
      fs.writeFileSync(p.plist(s.label), text, { mode: 0o644 })
      lines(`LaunchAgent ${p.plist(s.label)}: ${startAgent(agent, p.plist(s.label), s.home)}`)
      lines('waiting for the server ...')
      // an updater that knows "migrating" (TEAMAX_UPDATER_WAITS_MIGRATING) waits for it itself: hand it over at once
      const underUpdater = process.env.TEAMAX_UPDATE_RUN === '1'
      const waitOpts = { migratingIsUp: underUpdater, updaterMs: process.env.TEAMAX_UPDATER_WAITS_MIGRATING === '1' ? 0 : undefined, say: lines }
      let up = await waitHealthy(s, 90, waitOpts)
      // QA TC-335: when this version migrated (or is migrating) the database past what app.previous reads, a rollback
      // to it can never start, and the updater that runs this install may be an old one that rolls back anyway (and
      // then loops on exit 75). previousDecision (./forward.ts) decides; app.previous goes to app.unreadable.
      const prev = releaseIn(home, 'app.previous')
      if (prev && !up && underUpdater && dbReaderLevel(home) > prev.level) {
        const extra = extraWaitSeconds(process.env.TEAMAX_INSTALLER_STARTED, Date.now())
        if (extra > 0) { lines(`the server did not answer within 90 s; ${prev.version} cannot read the database any more, so waiting ${extra} s more`); up = await waitHealthy(s, extra, waitOpts) }
      }
      const pd = previousDecision({ up, underUpdater, need: dbReaderLevel(home), newLevel: releaseIn(home, 'app')?.level ?? 1, prevLevel: prev?.level ?? null })
      if (prev && pd.setAside) {
        lines(setAsidePrevious(home, prev, pd.why))
        if (pd.marker) writeHealMarker(home, { at: new Date().toISOString(), version: releaseIn(home, 'app')?.version ?? '?', previous: prev.version, reason: `${prev.version} reads schema level ${prev.level}; ${pd.why}` })
      }
      const handOver = pd.exitZero
      if (up === 'still-migrating') { lines(`the server was still updating its database after ${Math.round(MIGRATE_WAIT_MS / 60_000)} min; see ${p.officeLog} and ${p.serverLogs}`); return 1 }
      // not answering yet is not "did not start": a first start after a big update, or a slow Mac, can take longer than
      // this wait, and the LaunchAgent keeps starting it (QA TC-3761). By hand: INSTALL_STILL_STARTING, which
      // office-install.sh says in its own words; under the updater 1 as before (it rolls back).
      if (!up && !handOver) {
        const r = installNoAnswer({ underUpdater, agentLoaded: agent.loaded(), teamax: path.join(s.home, 'teamax'), logs: `${p.officeLog} and ${p.serverLogs}` })
        lines(r.line)
        // still starting: the internet address and the automatic updates are set up all the same (the cloudflared
        // agent was stopped above), so a server that answers a minute later is whole without a second run
        if (r.code === INSTALL_STILL_STARTING) {
          try { const tl = await syncTunnelAgent(s); if (tl) lines(tl) } catch (e) { lines(`cloudflared not started: ${(e as Error).message}`) }
          try { const ul = syncUpdateAgent(s, agentPath(s)); if (ul) lines(ul) } catch (e) { lines(`update agent not installed: ${(e as Error).message}`) }
        }
        return r.code
      }
      if (handOver) lines(`the server does not answer yet; there is nothing to roll back to, so the updater goes on waiting for it (see ${p.officeLog} and ${p.serverLogs})`)
      if (up === 'up' && !underUpdater) { const c = clearStaleFailure(home); if (c) lines(c) }
      if (up === 'migrating') lines('the server is updating its database before it starts; the update waits for it')
      const tl = await syncTunnelAgent(s)
      if (tl) lines(tl)
      try { const ul = syncUpdateAgent(s, agentPath(s)); if (ul) lines(ul) } catch (e) { lines(`update agent not installed: ${(e as Error).message}`) }
      if (s.publicHost && fs.existsSync(p.plist(tunnelLabel(s)))) {
        const r = await waitPublic(s.publicHost, 40)
        lines(r === 'ok' ? `https://${s.publicHost} 답함 / answers (앱 포트 / app port ${s.appPort})` : publicProblem(s, r, p.tunnelLog))
      }
      lines('')
      lines(fs.readFileSync(p.info, 'utf8'))
      lines('데스크마다 인쇄해 둘 카드 (지문 포함) / print the desk card (with the thumbprint) for every desk:')
      lines(`  open ${p.card}`)
      lines('')
      const link = setupLinks(s, st.origins)
      if (link) {
        lines('첫 설정 링크 (한 번만, 팀장 계정 만들기) / first-run setup link (owner account, once):')
        lines(`  이 맥에서 / on this Mac:  ${link.local}`)
        if (link.desk) lines(`  인증서를 설치한 데스크에서 / from a desk with the certificate:  ${link.desk}`)
        if (!args.includes('--no-open')) Bun.spawnSync(['/usr/bin/open', link.local])
      } else lines('팀이 이미 설정되어 있어요 / the team is already set up.')
      return 0
    }
    case 'start': {
      lines(startAgent(agent, p.plist(s.label), s.home))
      if (s.publicHost && fs.existsSync(p.plist(tunnelLabel(s)))) lines(`cloudflared: ${tunnelAgentOf(s).start()}`)
      // the update agent is never stopped by `teamax stop`; it is only unloaded when the owner switched the job off in
      // System Settings (TC-3451), and this is the command the status line names to bring it back
      const up = p.plist(`${s.label}.update`), ua = launchAgent(`${s.label}.update`, up)
      if (fs.existsSync(up) && !ua.loaded()) { try { lines(`automatic updates: ${ua.start()}`) } catch (e) { lines(loginItemState(up) === 'off' ? loginItemOffText('updates', path.join(s.home, 'teamax')) : `automatic updates not started: ${(e as Error).message}`) } }
      return 0
    }
    case 'stop': {
      lines(agent.stop())
      if (tunnelAgentOf(s).loaded()) lines(`cloudflared: ${tunnelAgentOf(s).stop()}`)
      return 0
    }
    case 'restart': {
      agent.stop(); await Bun.sleep(1000); lines(startAgent(agent, p.plist(s.label), s.home))
      const tl = await syncTunnelAgent(s)
      if (tl) lines(tl)
      return 0
    }
    case 'public-address': return await publicAddress(home, args)
    case 'tailscale-address': return await tailscaleAddress(home, args)
    case 'desktop': return desktopCommand(home, args)
    case 'update': return await updateCommand(home, args, agentPath(s))
    case 'uninstall-agent': {
      lines(fs.existsSync(p.plist(s.label)) || agent.loaded() ? agent.stop() : 'not installed')
      fs.rmSync(p.plist(s.label), { force: true })
      const ta = tunnelAgentOf(s)
      if (ta.loaded()) lines(`cloudflared: ${ta.stop()}`)
      fs.rmSync(p.plist(tunnelLabel(s)), { force: true })
      const ul = removeUpdateAgent(s)
      if (ul) lines(ul)
      return 0
    }
    case 'status': {
      const installed = fs.existsSync(p.plist(s.label))
      const loaded = agent.loaded()
      for (const l of agentStatusLines({ installed, loaded, pid: loaded ? agent.pid() : null, plistFile: p.plist(s.label), home: s.home })) lines(l)
      const here = await probeHealth(s.appPort)
      lines(`  this Mac  http://127.0.0.1:${s.appPort}  ${typeof here === 'string' ? 'answers' : isMigrating(here) ? `updating its database (${here.migrating}${here.progress ? `: ${here.progress}` : ''}); desks get no answer until it is done` : 'no answer'}`)
      if (s.publicHost) {
        const r = await probePublic(s.publicHost, 6000)
        lines(`  internet  https://${s.publicHost}  ${probeWord(r)}  (cloudflared ${tunnelAgentOf(s).loaded() ? 'running' : 'stopped'}, app port ${s.appPort})`)
        if (r !== 'ok') lines(publicProblem(s, r, p.tunnelLog))
      }
      if (s.tailscaleHost) {
        const o = tailnetOrigin(s)!
        lines(`  tailnet   ${o}  ${tailnetWord(await probeTailnet(o, 6000))}`)
      }
      let origins: string[] = []
      try { const cfg = JSON.parse(fs.readFileSync(p.serverJson, 'utf8')); origins = (cfg.publicOrigins as string[]).filter((o) => SHOWN.test(o)) } catch {}
      for (const o of origins) lines(`  desks     ${o}  ${(await answers(`${o}/api/health`)) ? 'answers' : 'no answer'}`)
      for (const o of helperOrigins(s, origins).slice(0, 1)) lines(`  CA page   ${o}  ${(await answers(o)) ? 'answers' : 'no answer'}`)
      const uv = updateView(home)
      lines(`  updates   ${uv.current} · ${uv.channel} · ${!uv.agentInstalled ? 'no update agent (office-install.sh from a 0.2.0+ zip)' : uv.paused ? 'paused (teamax update resume)' : `window ${uv.window} ${uv.timeZone}`}${uv.last ? ` · last: ${uv.last.kind}` : ''}`)
      const up = p.plist(`${s.label}.update`)
      if (uv.agentInstalled && !launchAgent(`${s.label}.update`, up).loaded() && loginItemState(up) === 'off') lines(loginItemOffText('updates', path.join(s.home, 'teamax')))
      lines(`  log       ${p.officeLog}`)
      return 0
    }
    case 'logs': {
      const n = Number(args.find((a) => /^\d+$/.test(a)) ?? 60)
      const tail = (f: string) => { try { return fs.readFileSync(f, 'utf8').trimEnd().split('\n').slice(-n).join('\n') } catch { return '' } }
      lines(`== ${p.officeLog}`)
      lines(tail(p.officeLog) || '(no log yet)')
      // the server's own log (requests, engine turns, errors) is where a failed chat shows up
      const srv = newestServerLog(p.serverLogs)
      if (srv) { lines(`\n== ${srv}`); lines(tail(srv)) }
      if (fs.existsSync(p.tunnelLog)) { lines(`\n== ${p.tunnelLog}`); lines(tail(p.tunnelLog)) }
      const ulog = path.join(p.logs, 'update.log')
      if (fs.existsSync(ulog)) { lines(`\n== ${ulog}`); lines(tail(ulog)) }
      return 0
    }
    case 'card': {
      if (!fs.existsSync(p.card)) { lines('(not prepared yet: teamax start)'); return 1 }
      lines(p.card)
      if (process.platform === 'darwin' && !args.includes('--no-open')) Bun.spawnSync(['/usr/bin/open', p.card])
      return 0
    }
    case 'check-ports': {
      const bad = await portProblems(s)
      for (const b of bad) console.error(`teamax: ${b}`)
      return bad.length ? 1 : 0
    }
    case 'info': {
      try { lines(fs.readFileSync(p.info, 'utf8')) } catch { lines('(not prepared yet: teamax start)') }
      return 0
    }
    case 'setup-link': {
      let origins: string[] = []
      try { origins = (JSON.parse(fs.readFileSync(p.serverJson, 'utf8')).publicOrigins as string[]).filter((o) => SHOWN.test(o)) } catch {}
      const link = setupLinks(s, origins)
      lines(link ? `${link.local}\n${link.desk ?? ''}`.trim() : 'no setup pending (the team is set up)')
      return link ? 0 : 1
    }
    case 'reset-link': return runTool(home, 'accounts', ['reset-link', ...(arg(args, '--username') ? ['--username', arg(args, '--username')!] : [])])
    case 'backup': return runTool(home, 'admin', ['backup'], 'ignore', backupSummary)
    case 'archive': {
      const out = arg(args, '--out')
      if (!out) throw new Error('archive needs --out <file>')
      return runTool(home, 'admin', ['archive', '--out', path.resolve(out), '--password-stdin'], 'inherit', archiveSummary)
    }
    case 'restore-archive': {
      const src = arg(args, '--in')
      if (!src) throw new Error('restore-archive needs --in <file>')
      if (teamIsSetUp(home) && !args.includes('--replace')) throw new Error('this installation already has a team; add --replace to put the archive in its place (the current data is kept next to it)')
      const to = path.join(p.home, `restore-${process.pid}`)
      const wasRunning = agent.loaded()
      if (wasRunning) { agent.stop(); await Bun.sleep(1000) }
      try {
        const code = runTool(home, 'admin', ['restore-archive', '--in', path.resolve(src), '--to', to, ...(args.includes('--plain') ? [] : ['--password-stdin'])], 'inherit')
        if (code !== 0) return code
        const kept = swapInRestore(home, to)
        lines(`restored. previous database: ${kept.db}; previous team folder: ${kept.team}\nevery sign-in ended: everyone (desks and the owner) signs in again; unused invite and reset links are gone (make new ones)`)
      } finally {
        fs.rmSync(to, { recursive: true, force: true })
        if (wasRunning) lines(agent.start())
      }
      return 0
    }
    default:
      console.error('usage: teamax install|start|stop|restart|status|logs [n]|info|card|setup-link|reset-link [--username U]|backup|archive [--out] FILE|restore-archive [--in] FILE [--replace]|public-address set HOST TOKEN-FILE|off|status|tailscale-address on [--port N] [--bin PATH]|off|status|desktop list|add FILE [--version x.y.z] [--keep]|remove FILE|update [status|check|now|pause|resume|channel stable|beta|time HH:MM]|check-ports|claude-mcp check|backups|restore FILE|uninstall-agent')
      return 2
  }
}

if (import.meta.main) {
  main(process.argv.slice(2)).then((code) => process.exit(code), (e) => {
    console.error(`teamax: ${(e as Error).message}`)
    process.exit(1)
  })
}
