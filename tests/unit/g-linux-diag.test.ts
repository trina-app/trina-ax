// Diagnostics on a Linux install (L16): nftables status file, the launcher (systemd) and its sandbox report over the
// launcher protocol, kernel isolation, cron/at, the disk by its levels; the Linux and Team AX Cloud wording never
// talks about a Mac, and the Mac wording stays byte for byte what it was.
import { afterAll, beforeAll, describe, expect, spyOn, test } from 'bun:test'
import fs from 'node:fs'
import net from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { LauncherStatus } from '@mycel/shared'
import type { AppConfig } from '../../server/src/app-config'
import { createContext, type AppContext } from '../../server/src/context'
import { openDb } from '../../server/src/db'
import { silentLogger } from '../../server/src/log'
import { resolveLayout } from '../../server/src/system/layout'
import { Plan, setPlanForTests } from '../../server/src/system/limits'
import { configureStorageGuard, GRACE_KEY, setTeamDataMark, storageRoom, storageState, TEAM_DATA_KEY } from '../../server/src/system/storage'
import { setNoticesForTests } from '../../server/src/system/managed'
import { DiskSpaceUnknown } from '../../server/src/system/disk-stat'
import { M } from '../../server/src/system/messages'
import { engineStatusMessages, hostMessages, ML } from '../../server/src/system/messages-linux'
import { runsOnWsl } from '../../server/src/system/wsl'
import { OpsService } from '../../server/src/system/ops'
import { launcherStatus } from '../../server/src/native'
import { T as ENGINE_T } from '../../server/src/admin/engines'
import { EXIT_ADDRESS_URL, learnExitAddresses, noteEgressIp } from '../../server/src/tools/egress'
import { publicAddress } from '../../server/src/system/connection'
import { SERVICE_HOSTS } from '../../shared/src/service-hosts'

const MAC_WORDS = /맥|\bMac\b|pbpaste|launchctl|\/Library|menubar|메뉴바|Time Machine|\/var\/at|LaunchDaemon|Finder/

/** every entry of a message table rendered with sample arguments */
function render(table: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(table)) {
    const t = typeof v === 'function' ? (v as (...a: unknown[]) => unknown)('label', 'logs', '/dir', 3) : v
    if (t && typeof t === 'object') for (const [l, s] of Object.entries(t as Record<string, string>)) out[`${k}.${l}`] = String(s)
  }
  return out
}

describe('wording', () => {
  test('the Mac keeps its own messages untouched', () => {
    expect(hostMessages('mac', { id: 'mycel', base: '/Library/Application Support/mycel' })).toBe(M)
    expect(engineStatusMessages('mac', '/x')).toEqual({})
    // a few lines a Mac owner knows, byte for byte
    expect(M.firewall.ko).toBe('AI 엔진 방화벽(pf)')
    expect(M.launcherNotRunning('app.treesoop.mycel', '/Library/Logs/mycel').en).toContain('sudo launchctl kickstart -k system/app.treesoop.mycel.launcher')
    expect(ENGINE_T.notInstalled!.ko).toBe('서버 맥에 설치되어 있지 않아요.')
  })
  // the entries a Linux install's diagnostics and engine status can show
  const USED = ['relay', 'relayOff', 'relayPublic', 'relayConnecting', 'relayOffline', 'relayReplaced', 'diskTeam', 'diskData', 'diskLow', 'diskReadOnly', 'diskOk',
    'engineOk', 'engineNotInstalled', 'engineNotLoggedIn', 'engineSetupToken', 'engineSetupTokenExpired', 'engineSetupTokenInvalid', 'engineSetupTokenExpiring',
    'subscriptionRejected', 'modelProxy', 'modelProxyOk', 'modelProxyPortInUse', 'modelProxyNotStarted', 'engineCodexLogin', 'engineCheckFailed', 'queue', 'queueDetail', 'queueLong',
    'firewall', 'firewallOk', 'firewallMissing', 'firewallStale', 'firewallOff', 'sandbox', 'sandboxOk', 'sandboxMissing', 'cronDeny', 'cronDenyOk', 'cronDenyMissing',
    'launcher', 'launcherOk', 'launcherDown', 'launcherNotRunning', 'launcherDenied', 'launcherTimeout', 'sockets', 'socketsOk', 'socketsTooLong', 'lan', 'lanOk', 'lanFailed',
    'backups', 'backupNone', 'backupOld', 'backupOk', 'backupFailed', 'backupNoSpace', 'restoreFailed', 'restoreFolderRules', 'update', 'updateOk', 'updateRolledBack', 'goBackBounced', 'releaseSig', 'releaseUnsigned', 'releaseSigned',
    'exitAddress', 'exitAddressKnown', 'exitAddressKnownRelay', 'exitAddressUnknown', 'exitAddressOff']
  for (const host of ['linux', 'hosted'] as const) {
    test(`${host}: no Mac, launchctl, pbpaste or /Library in what it can show`, () => {
      const m = hostMessages(host, { id: 'mycel', base: '/var/lib/mycel' }) as unknown as Record<string, unknown>
      const used = render(Object.fromEntries(USED.map((k) => [k, m[k]])))
      for (const [k, s] of Object.entries(used)) expect(MAC_WORDS.test(s), `${host} ${k}: ${s}`).toBe(false)
      const eng = { ...ENGINE_T, ...engineStatusMessages(host, '/var/lib/mycel') }
      for (const [k, s] of Object.entries(render(eng))) expect(MAC_WORDS.test(s), `${host} engine ${k}: ${s}`).toBe(false)
    })
  }
  test('a Linux server inside WSL: no "office network" advice (its NAT reaches only this PC), the Windows guide instead', () => {
    // WSL QA 2026-11-28: the check said the team could connect "only from the office network"
    const OFFICE = /office network|사무실|jaringan kantor|社内|red interna|办公室|install-linux/i
    const wsl = hostMessages('linux', { id: 'mycel', base: '/var/lib/mycel', wsl: true })
    const plain = hostMessages('linux', { id: 'mycel', base: '/var/lib/mycel' })
    for (const l of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
      expect(wsl.relayOff[l], l).not.toMatch(OFFICE)
      expect(wsl.relayOff[l], l).toContain('docs/INSTALL-WINDOWS.md')
      expect(wsl.relayOffline[l], l).not.toMatch(OFFICE)
      expect(plain.relayOff[l], l).toContain('install-linux.sh')
    }
    // a hosted server never takes the WSL words
    expect(hostMessages('hosted', { id: 'mycel', base: '/var/lib/mycel', wsl: true }).relayOff).toEqual(hostMessages('hosted', { id: 'mycel', base: '/var/lib/mycel' }).relayOff)
    expect(runsOnWsl('darwin')).toBe(false)
  })
  test('Linux names its commands; Team AX Cloud points at the admin screens or support, never at a server shell', () => {
    const lin = hostMessages('linux', { id: 'mycel-a', base: '/var/lib/mycel-a' })
    expect(lin.launcherNotRunning(null, null).ko).toContain('sudo systemctl restart mycel-a-launcher')
    expect(lin.launcherNotRunning(null, null).en).toContain('journalctl -u mycel-a-launcher -n 100')
    expect(lin.firewallStale.en).toContain('systemctl status mycel-a-firewall.timer')
    expect(lin.engineSetupToken.en).toContain('sudo /var/lib/mycel-a/root/set-claude-token < token-file')
    const hosted = render(hostMessages('hosted', { id: 'mycel', base: '/var/lib/mycel' }) as unknown as Record<string, unknown>)
    for (const k of ['launcherNotRunning.ko', 'firewallMissing.en', 'engineSetupToken.en', 'engineCodexLogin.ko']) expect(hosted[k]).not.toMatch(/sudo|systemctl|journalctl|mycel-ctl/)
    expect(hosted['engineSetupToken.en']).toContain('Admin > AI providers')
    // QA TC-3000: no hint, in any language or host, sends people to the old AI engines page (an "Admin > …" path;
    // "AI engine" as a word for the engine itself is fine)
    const OLD_PAGE = /(Admin|관리자|管理|Administración) (>|›) (AI engines|AI 엔진|Mesin AI|AIエンジン|Motores de IA|AI 引擎)/
    for (const h of ['linux', 'hosted'] as const) {
      const all = { ...render(hostMessages(h, { id: 'mycel', base: '/var/lib/mycel' }) as unknown as Record<string, unknown>), ...render({ ...ENGINE_T, ...engineStatusMessages(h, '/var/lib/mycel') }) }
      for (const [k, s] of Object.entries(all)) expect(OLD_PAGE.test(String(s)), `${h} ${k}: ${s}`).toBe(false)
    }
    expect(hosted['launcherDown.ko']).toContain('호스팅 지원팀')
  })
})

describe('diagnostics of an installed Linux server', () => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-ld-')))
  const base = path.join(root, 'b')
  const sock = path.join(root, 'l.sock')
  let ctx: AppContext
  let server: net.Server
  let status: LauncherStatus | null
  const fw = (o: object) => fs.writeFileSync(path.join(base, 'run', 'firewall.json'), JSON.stringify({ format: 1, at: new Date().toISOString(), backend: 'nftables', table: 'inet mycel', loaded: true, rules: 7, engineUid: 990, proxyPort: 47821, sha256: 'x', error: null, ...o }))
  const procSys = path.join(root, 'proc-sys')
  const ops = (o: { hosted?: boolean } = {}) => {
    ctx.config.deployment = o.hosted ? 'hosted' : undefined
    const layout = resolveLayout(ctx.config, { MYCEL_INSTALL_BASE: base, MYCEL_LABEL: 'mycel' }, 'linux')
    return new OpsService(ctx, { layout, platform: 'linux', engines: async () => [], launcherStatus: async () => status, procSysDir: procSys, atDir: path.join(root, 'etc') })
  }
  const check = async (o: { hosted?: boolean } = {}, id = 'sandbox') => (await ops(o).diagnostics('en')).checks.find((c) => c.id === id)
  beforeAll(async () => {
    for (const d of ['run', 'root', 'config', 'data', 'team', 'secrets', 'status']) fs.mkdirSync(path.join(base, d), { recursive: true })
    fs.mkdirSync(path.join(procSys, 'kernel', 'yama'), { recursive: true })
    fs.mkdirSync(path.join(procSys, 'user'), { recursive: true })
    fs.writeFileSync(path.join(procSys, 'kernel', 'yama', 'ptrace_scope'), '1\n')
    fs.writeFileSync(path.join(procSys, 'user', 'max_user_namespaces'), '15000\n')
    fs.mkdirSync(path.join(root, 'etc'), { recursive: true })
    server = net.createServer((c) => c.end()).listen(sock)
    await new Promise((r) => server.once('listening', r))
    const cfg: AppConfig = {
      mode: 'prod', configFile: path.join(base, 'config', 'server.json'), listen: { host: '127.0.0.1', port: 0 }, tls: null, publicOrigins: [],
      teamRoot: path.join(base, 'team'), dataDir: path.join(base, 'data'), logDir: null, logLevel: 'error',
      engine: { authMode: 'managed', launcherSock: sock, agentUid: 990, runDir: path.join(root, 'r') }, relay: { url: null, teamName: null }, update: { channel: 'stable', feedUrl: null },
      validateResponses: false, setupToken: null,
    }
    ctx = createContext({ config: cfg, db: openDb(path.join(cfg.dataDir, 'app.db')), log: silentLogger })
    status = { ev: 'status', os: 'linux', sandbox: 'bwrap', bwrapVersion: '0.12.0', landlockAbi: 6, landlockMode: 'required-scoped', scoped: true, seccomp: true, cgroup: 'delegated', liveTurns: 0, maxLiveTurns: 4, firewall: { loaded: true, at: null } }
  })
  afterAll(async () => { server.close(); await ctx.close(); fs.rmSync(root, { recursive: true, force: true }) })

  test('automatic updates and unsigned versions are shown; the needs-root line knows whether the timer is on (update audit P3)', async () => {
    const units = path.join(root, 'units')
    fs.mkdirSync(path.join(units, 'timers.target.wants'), { recursive: true })
    fs.writeFileSync(path.join(units, 'mycel-update.timer'), '[Timer]\n')
    fs.mkdirSync(path.join(base, 'app', 'versions'), { recursive: true })
    const link = path.join(units, 'timers.target.wants', 'mycel-update.timer')
    const updOps = () => new OpsService(ctx, { layout: resolveLayout(ctx.config, { MYCEL_INSTALL_BASE: base, MYCEL_LABEL: 'mycel', MYCEL_UNIT_DIR: units }, 'linux'), platform: 'linux', engines: async () => [], launcherStatus: async () => status, procSysDir: procSys, atDir: path.join(root, 'etc') })
    const checks = async () => (await updOps().diagnostics('en')).checks
    const inst = (o: object) => fs.writeFileSync(path.join(base, 'root', 'install.json'), JSON.stringify({ format: 1, id: 'mycel', systemd: true, autoUpdate: true, allowUnsigned: false, ...o }, null, 2))
    ctx.config.deployment = undefined
    ctx.config.update = { ...ctx.config.update, auto: true }
    inst({})
    fs.symlinkSync(path.join(units, 'mycel-update.timer'), link)
    let c = await checks()
    expect(c.find((x) => x.id === 'auto_update')).toMatchObject({ status: 'ok', label: 'Automatic updates' })
    expect(c.find((x) => x.id === 'auto_update')!.detail).toContain('03:00-05:00')
    expect(c.find((x) => x.id === 'unsigned_updates')).toBeUndefined()
    // off three ways: install.json, the timer, the app's own updates
    for (const off of [() => inst({ autoUpdate: false }), () => fs.rmSync(link), () => { ctx.config.update = { ...ctx.config.update, auto: false } }]) {
      inst({}); if (!fs.existsSync(link)) fs.symlinkSync(path.join(units, 'mycel-update.timer'), link); ctx.config.update = { ...ctx.config.update, auto: true }
      off()
      const a = (await checks()).find((x) => x.id === 'auto_update')!
      expect(a).toMatchObject({ status: 'warn' })
      expect(a.detail).toContain('sudo mycel-ctl auto-update on')
    }
    // a release that needs root: "the update timer installs it" only while the timer is on
    fs.writeFileSync(path.join(ctx.config.dataDir, 'update-check.json'), JSON.stringify({ at: new Date().toISOString(), error: null, feed: { version: '99.0.0', minFrom: null, urgent: false, needsRoot: true, notes: '', publishedAt: new Date().toISOString(), bundles: [] } }))
    expect((await checks()).find((x) => x.id === 'update_root')!.detail).toContain('Automatic updates are off on this server')
    inst({}); if (!fs.existsSync(link)) fs.symlinkSync(path.join(units, 'mycel-update.timer'), link); ctx.config.update = { ...ctx.config.update, auto: true }
    expect((await checks()).find((x) => x.id === 'update_root')!.detail).toContain('The update timer installs it in the team\'s update window')
    // a release the update timer holds after it was rolled back here (root/update-failed.json, 0.2.19 review S1): said
    // instead, with the time in the team's zone
    const failed = path.join(base, 'root', 'update-failed.json')
    const hold = (until: number, result = 'rolled_back') => fs.writeFileSync(failed, JSON.stringify({ version: '99.0.0', result, detail: 'exited 3 times', at: new Date().toISOString(), failures: 1, until: new Date(until).toISOString() }))
    hold(Date.now() + 20 * 3600_000)
    c = await checks()
    expect(c.find((x) => x.id === 'update_root')).toBeUndefined()
    const held = c.find((x) => x.id === 'update_held')!
    expect(held).toMatchObject({ status: 'warn' })
    expect(held.detail).toMatch(/^The new version 99\.0\.0 did not start properly on this server and was rolled back\. The update timer tries it again in the update window after \d{4}-\d\d-\d\d \d\d:\d\d \(.+\); to try it now, run `sudo mycel-ctl update` there\.$/)
    hold(Date.now() + 3600_000, 'error')
    expect((await checks()).find((x) => x.id === 'update_held')!.detail).toContain('Installing the new version 99.0.0 failed on this server.')
    // over, or more than a week ahead (the clock went back): the plain line again
    for (const until of [Date.now() - 60_000, Date.now() + 8 * 86_400_000]) {
      hold(until)
      c = await checks()
      expect(c.find((x) => x.id === 'update_held')).toBeUndefined()
      expect(c.find((x) => x.id === 'update_root')!.detail).toContain('The update timer installs it')
    }
    fs.rmSync(failed)
    // a window that never opens, or is too short for the 15-minute checks
    for (const w of ['00:00-00:00', '03:00-03:20']) {
      ctx.db.query("INSERT INTO settings (key, value) VALUES ('updateWindow', ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(JSON.stringify(w))
      const a = (await checks()).find((x) => x.id === 'auto_update')!
      expect(a).toMatchObject({ status: 'warn' })
      expect(a.detail).toContain('shorter than 30 minutes')
    }
    ctx.db.query("DELETE FROM settings WHERE key = 'updateWindow'").run()
    // unsigned versions accepted
    inst({ allowUnsigned: true })
    c = await checks()
    expect(c.find((x) => x.id === 'unsigned_updates')).toMatchObject({ status: 'warn', label: 'Unsigned versions' })
    expect(c.find((x) => x.id === 'unsigned_updates')!.detail).toContain('sudo mycel-ctl allow-unsigned off')
    // the hosted service updates its tenants: neither line
    c = (await (() => { ctx.config.deployment = 'hosted'; return updOps() })().diagnostics('en')).checks
    expect(c.find((x) => x.id === 'auto_update')).toBeUndefined()
    ctx.config.deployment = undefined
    fs.rmSync(path.join(ctx.config.dataDir, 'update-check.json'), { force: true })
    fs.rmSync(path.join(base, 'root', 'install.json'), { force: true })
    fs.rmSync(path.join(base, 'app'), { recursive: true, force: true })
  })
  test('firewall: missing, stale, not loaded, ok', async () => {
    expect((await check({}, 'pf_anchor'))).toMatchObject({ status: 'fail', label: 'AI engine firewall (nftables)' })
    expect((await check({}, 'pf_anchor'))!.detail).toContain('sudo mycel-ctl firewall apply')
    fw({ at: new Date(Date.now() - 20 * 60_000).toISOString() })
    expect((await check({}, 'pf_anchor'))!.detail).toContain('mycel-firewall.timer')
    fw({ loaded: false, error: 'nft: table busy' })
    expect((await check({}, 'pf_anchor'))!.detail).toContain('nft: table busy')
    // nft's whole answer from an older mycel-ctl: one plain line, no echoed command or "^^^^^" (QA TC-310 retest)
    fw({ loaded: false, error: 'the table is not in effect now: table inet mycel is not loaded (nft list: Error: No such file or directory\nlist table inet mycel\n                ^^^^^)' })
    const raw = (await check({}, 'pf_anchor'))!.detail!
    expect(raw).toContain('(the table is not in effect now: table inet mycel is not loaded)')
    expect(raw).not.toMatch(/\^|\n|Error:|nft list/)
    fw({})
    expect(await check({}, 'pf_anchor')).toMatchObject({ status: 'ok', detail: '7 nftables rules (the engine account reaches 127.0.0.1:47821 only)' })
  })
  test('firewall: the file says loaded, the launcher finds the rules not in effect (QA TC-310)', async () => {
    const saved = status
    try {
      fw({})
      status = { ...saved!, firewall: { loaded: true, at: null, live: true } }
      expect((await check({}, 'pf_anchor'))!.status).toBe('ok')
      status = { ...saved!, firewall: { loaded: true, at: null, live: false, liveProblem: 'a loopback connection to a port other than the model proxy went through' } }
      const c = (await check({}, 'pf_anchor'))!
      expect(c.status).toBe('fail')
      expect(c.detail).toContain("network protection (its nftables rules) is off right now")
      expect(c.detail).toContain('sudo mycel-ctl firewall apply')
      expect(c.detail).toContain('went through')
      const h = (await check({ hosted: true }, 'pf_anchor'))!
      expect(h.status).toBe('fail')
      expect(h.detail).not.toMatch(/sudo|mycel-ctl|nft|loopback/)
      // a launcher from before the live test leaves it out: the file decides
      status = { ...saved!, firewall: { loaded: true, at: null } }
      expect((await check({}, 'pf_anchor'))!.status).toBe('ok')
    } finally { status = saved }
  })
  test('launcher and its sandbox report', async () => {
    expect(await check({}, 'launcher')).toMatchObject({ status: 'ok' })
    expect(await check()).toMatchObject({ status: 'ok', detail: 'Applied to every engine run (bwrap 0.12.0, Landlock ABI 6, seccomp)' })
    status = { ...status!, scoped: false, landlockAbi: 4 }
    expect((await check())!.status).toBe('warn')
    expect((await check({ hosted: true }))!.status).toBe('fail')
    status = { ...status!, landlockAbi: 0 }
    expect((await check())!.detail).toContain('Landlock')
    status = { ...status!, sandbox: 'none' }
    expect((await check())!.status).toBe('fail')
    const keep = status
    status = null
    expect((await check())!.status).toBe('unknown')
    status = { ...keep!, sandbox: 'bwrap', landlockAbi: 6, scoped: true }
  })
  test('kernel isolation: ptrace_scope, cgroup delegation, user namespaces', async () => {
    expect((await check({}, 'kernel_isolation'))!.status).toBe('ok')
    fs.writeFileSync(path.join(procSys, 'kernel', 'yama', 'ptrace_scope'), '0\n')
    status = { ...status!, cgroup: 'none' }
    const k = await check({}, 'kernel_isolation')
    expect(k!.status).toBe('warn')
    expect(k!.detail).toContain('ptrace_scope')
    expect(k!.detail).toContain('cgroup')
    expect((await check({ hosted: true }, 'kernel_isolation'))!.status).toBe('fail')
    fs.writeFileSync(path.join(procSys, 'kernel', 'yama', 'ptrace_scope'), '1\n')
    status = { ...status!, cgroup: 'delegated' }
  })
  test('cron / at: absent is fine; present without the engine account warns', async () => {
    expect(await check({}, 'cron_deny')).toMatchObject({ status: 'ok' })
    fs.writeFileSync(path.join(root, 'etc', 'cron.deny'), 'someone\n')
    expect(await check({}, 'cron_deny')).toMatchObject({ status: 'warn' })
    fs.rmSync(path.join(root, 'etc', 'cron.deny'))
  })
  // QA: a Linux server reached through a Cloudflare tunnel (or its own domain) said the team could only connect from
  // the office network. The line now says what the server knows: relay connected, a public address set up, or neither.
  test('the relay line: office network only, a public address set up (tunnel.host or an origin), relay connected', async () => {
    const relay = async (o: { hosted?: boolean } = {}, locale: 'en' | 'ko' = 'en') => (await ops(o).diagnostics(locale)).checks.find((c) => c.id === 'relay')!
    const { tunnel, publicOrigins } = ctx.config
    const relayService = ctx.services.relay
    try {
      // neither: office network only, and how to change that on this server
      const off = await relay()
      expect(off).toMatchObject({ label: 'Remote access (relay)', status: 'warn' })
      expect(off.detail).toContain('No relay or public address is set up, so the team can connect only from the office network.')
      expect(off.detail).toContain('Admin > System > Connection')
      expect(off.detail).toContain('--public-host <HOST>')
      expect((await relay({}, 'ko')).detail).toStartWith('중계 서버도 공개 주소도 설정되어 있지 않아서 사무실 네트워크에서만 접속할 수 있어요.')
      // the hosted cloud keeps pointing at support, never at a shell
      expect((await relay({ hosted: true })).detail).toContain('Contact the hosting support team')
      // origins that are not a public address: plain http, localhost, an IP address, a local name, another port
      ctx.config.publicOrigins = ['http://team.example.com', 'https://localhost', 'https://203.0.113.9', 'https://nas.local', 'https://team.example.com:8443']
      expect((await relay()).status).toBe('warn')
      // the Linux installer's --public-host (tunnel.host): no relay needed, from outside too
      ctx.config.tunnel = { host: 'team.example.com', allowFrom: [], countries: [] }
      expect(await relay()).toMatchObject({ status: 'ok', detail: 'A public address is set up (https://team.example.com), so the team can connect from outside without the relay.' })
      expect((await relay({}, 'ko')).detail).toBe('공개 주소(https://team.example.com)가 설정되어 있어요. 중계 서버 없이도 밖에서 이 주소로 접속할 수 있어요.')
      expect((await relay({ hosted: true })).status).toBe('ok')
      // the server's own domain in publicOrigins (MYCEL_PUBLIC_ORIGINS) counts too
      ctx.config.tunnel = null
      ctx.config.publicOrigins = ['http://localhost:47820', 'https://ax.example.org']
      expect((await relay()).detail).toContain('(https://ax.example.org)')
      // a hosted team address in publicOrigins (the control plane lists it there) is the relay's: a hosted server whose
      // relay is not registered yet still says so and points at support, not "connect from outside without the relay"
      ctx.config.publicOrigins = [`https://acme.${SERVICE_HOSTS.teamDomain}`]
      expect(await relay({ hosted: true })).toMatchObject({ status: 'warn', detail: expect.stringContaining('Contact the hosting support team') })
      expect((await relay()).status).toBe('warn')
      // this server's address at its own relay is not a way around the relay either
      ctx.config.publicOrigins = ['https://acme.relay.example.org', 'https://ax.example.org']
      ctx.services.relay = { status: () => ({ mode: 'self-relay', address: 'https://acme.relay.example.org', state: 'not_registered', detail: null, connectedSince: null, direct: { enabled: false, port: 8443, fingerprintSha256: null } }) }
      expect((await relay()).detail).toContain('(https://ax.example.org)')
      // a connected relay shows its address, as before
      ctx.services.relay = { status: () => ({ mode: 'self-relay', address: 'https://acme.relay.example', state: 'connected', detail: null, connectedSince: new Date().toISOString(), direct: { enabled: false, port: 8443, fingerprintSha256: null } }) }
      expect(await relay()).toMatchObject({ status: 'ok', detail: 'https://acme.relay.example' })
    } finally {
      ctx.config.tunnel = tunnel
      ctx.config.publicOrigins = publicOrigins
      ctx.services.relay = relayService
    }
  })
  test('publicAddress: tunnel.host first, else the first https origin with an internet name on the standard port', () => {
    expect(publicAddress({ tunnel: null, publicOrigins: [] })).toBeNull()
    expect(publicAddress({ tunnel: { host: 'a.example.com', allowFrom: [], countries: [] }, publicOrigins: ['https://b.example.com'] })).toBe('a.example.com')
    expect(publicAddress({ tunnel: null, publicOrigins: ['https://mini.local:8443', 'https://192.168.1.5:8443', 'http://acme.localhost:19100', 'https://acme.localhost', 'https://[2001:db8::1]', 'not a url', 'https://B.Example.com/'] })).toBe('b.example.com')
    for (const o of ['https://server.lan', 'https://box.home.arpa', 'https://srv.internal', 'https://team.example.com:443x', 'https://ci.test', 'https://nas.localdomain', 'https://ax.example', 'https://x.invalid', 'https://srv.private'])
      expect(publicAddress({ tunnel: null, publicOrigins: [o] }), o).toBeNull()
    // the standard port written out, a trailing dot, an internationalized name (punycode, as tunnel.host is kept)
    expect(publicAddress({ tunnel: null, publicOrigins: ['https://team.example.com:443'] })).toBe('team.example.com')
    expect(publicAddress({ tunnel: null, publicOrigins: ['https://team.example.com.'] })).toBe('team.example.com')
    expect(publicAddress({ tunnel: null, publicOrigins: ['https://팀.예시.한국'] })).toMatch(/^xn--[a-z0-9-]+\.xn--[a-z0-9-]+\.xn--[a-z0-9-]+$/)
    // a relay's team address: the hosted service's (<team>.trina.app) and this server's at its own relay
    expect(publicAddress({ tunnel: null, publicOrigins: [`https://acme.${SERVICE_HOSTS.teamDomain}`, `https://${SERVICE_HOSTS.teamDomain}`, 'https://ax.example.org'] })).toBe('ax.example.org')
    expect(publicAddress({ tunnel: null, publicOrigins: ['https://acme.relay.example.org'] }, 'https://acme.relay.example.org')).toBeNull()
    expect(publicAddress({ tunnel: null, publicOrigins: ['https://acme.relay.example.org'] }, 'not a url')).toBe('acme.relay.example.org')
    // credentials or a path in an origin never come out: the host only
    expect(publicAddress({ tunnel: null, publicOrigins: ['https://user:secret@ax.example.org/path?q=1'] })).toBe('ax.example.org')
  })
  test('no Mac-only checks; the disk by levels; hosted wording', async () => {
    fw({})
    const d = await ops().diagnostics('ko')
    expect(d.checks.find((c) => c.id === 'time_machine')).toBeUndefined()
    expect(d.checks.find((c) => c.id === 'disk.team')!.label).toBe('저장 공간')
    for (const c of d.checks) expect(MAC_WORDS.test(`${c.label} ${c.detail ?? ''}`), `${c.id}: ${c.detail}`).toBe(false)
    const hd = await ops({ hosted: true }).diagnostics('en')
    expect(hd.checks.find((c) => c.id === 'sockets')).toBeUndefined()
    expect(hd.checks.find((c) => c.id === 'update')!.detail).toContain('the hosting provider installs updates')
    for (const c of hd.checks) expect(`${c.detail ?? ''}`).not.toMatch(/sudo |systemctl|journalctl/)
  })
  test('a restore that kept the backup\'s folder permissions asks for a check; one that kept today\'s says nothing (QA TC-195)', async () => {
    fw({})
    const rr = path.join(base, 'data', 'restore-result.json')
    const at = new Date().toISOString()
    try {
      fs.writeFileSync(rr, JSON.stringify({ ok: true, backupId: 'b', at, folderRules: 'backup' }))
      const c = await check({}, 'restore')
      expect(c?.status).toBe('warn')
      expect(c?.detail).toContain('Admin › Folder permissions')
      fs.writeFileSync(rr, JSON.stringify({ ok: true, backupId: 'b', at, folderRules: 'kept' }))
      expect(await check({}, 'restore')).toBeUndefined()
    } finally { fs.rmSync(rr, { force: true }) }
  })
  test('a plan limit is a warning, a full real disk a failure: the control plane rolls an update back on a failure', async () => {
    const GiB = 1024 ** 3
    const plan = (diskGiB: number) => Plan.parse({ format: 1, plan: 'small', maxConcurrency: 1, memoryMiB: 2048, cpuCores: 1, diskGiB, maxActiveMembers: 3 })
    let used = 0
    const statfs = spyOn(fs, 'statfsSync').mockImplementation((() => {
      const b = 80 * GiB / 4096, free = (80 * GiB - used) / 4096
      return { type: 0, bsize: 4096, blocks: b, bfree: free, bavail: free, files: 0, ffree: 0 }
    }) as unknown as typeof fs.statfsSync)
    const o = ops()
    const status = async () => {
      const c = (await o.diagnostics('en')).checks
      return { team: c.find((x) => x.id === 'disk.team')!.status, plan: c.find((x) => x.id === 'disk.plan')?.status, backups: c.find((x) => x.id === 'backups')!.status }
    }
    const lastError = path.join(base, 'data', 'backups', 'last-error.json')
    try {
      setPlanForTests(plan(5))
      // the plan's limit applies after a measurement of the team's data (storage.ts capOf): one that makes it statfs used
      setTeamDataMark({ at: new Date().toISOString(), teamBytes: 0, diskUsedBytes: 0 })
      used = 11 * GiB // over the hard cap: writes are refused
      expect(await status()).toMatchObject({ team: 'warn', plan: undefined })
      used = 4.9 * GiB // at 98% of the plan, no grace state yet
      expect((await status()).team).toBe('warn')
      used = 79.8 * GiB // the real disk is near full
      expect((await status()).team).toBe('fail')
      // the team's data over the plan (a grace period runs) and the real disk at 96%: still a failure, the one signal
      // of a physically full disk the control plane's operator alert gets (resources.diskUsed is the team's data)
      used = 77 * GiB
      setTeamDataMark({ at: new Date().toISOString(), teamBytes: 6 * GiB, diskUsedBytes: 77 * GiB })
      storageRoom(0)
      expect(storageState().graceEndsAt).toBeString()
      expect((await status()).team).toBe('fail')
      used = 40 * GiB // under 95% of the real disk: the grace period's warning
      setTeamDataMark({ at: new Date().toISOString(), teamBytes: 6 * GiB, diskUsedBytes: 40 * GiB })
      expect((await status()).team).toBe('warn')
      ctx.db.query("DELETE FROM settings WHERE key IN (?, ?)").run(TEAM_DATA_KEY, GRACE_KEY)
      setPlanForTests(plan(100)) // a disk grow failed
      used = 11 * GiB
      expect(await status()).toMatchObject({ team: 'ok', plan: 'warn' })
      // the hosting service says it is moving the server (notices.json serverMove): a step still ahead, never a warning
      const iso = (min: number) => new Date(Date.now() + min * 60_000).toISOString()
      const move = (state: 'waiting' | 'moving' | 'failed', expectedBy: string | null) =>
        setNoticesForTests({ format: 1, issuedAt: iso(0), notices: [], serverMove: { state, since: iso(-3), expectedBy } })
      const row = async () => (await o.diagnostics('ko')).checks.find((x) => x.id === 'disk.plan')!
      for (const st of ['waiting', 'moving'] as const) {
        move(st, iso(12))
        expect(await row()).toMatchObject({ status: 'unknown', pending: 'scheduled' })
        expect((await row()).detail).toContain('결제가 끝났어요. 더 큰 서버로 옮기는 중이에요')
      }
      move('failed', iso(-1))
      expect(await row()).toMatchObject({ status: 'warn' })
      expect((await row()).pending).toBeUndefined()
      setNoticesForTests(undefined)
      fs.mkdirSync(path.dirname(lastError), { recursive: true })
      fs.writeFileSync(lastError, JSON.stringify({ at: new Date().toISOString(), message: 'no room', reason: 'plan_space' }))
      expect((await status()).backups).toBe('warn')
      fs.writeFileSync(lastError, JSON.stringify({ at: new Date().toISOString(), message: 'no room', reason: 'disk_space' }))
      expect((await status()).backups).toBe('fail')
    } finally {
      fs.rmSync(lastError, { force: true })
      statfs.mockRestore()
      setPlanForTests(undefined)
      setNoticesForTests(undefined)
      configureStorageGuard(null)
    }
  })
  test('the Mac rule: a big disk 95% full is low, not read-only; under 10 GiB free it is read-only (absoluteFloor capped)', async () => {
    const GiB = 1024 ** 3
    let total = 0, free = 0
    const statfs = spyOn(fs, 'statfsSync').mockImplementation((() => ({ type: 0, bsize: 4096, blocks: total / 4096, bfree: free / 4096, bavail: free / 4096, files: 0, ffree: 0 })) as unknown as typeof fs.statfsSync)
    const layout = resolveLayout(ctx.config, { MYCEL_INSTALL_BASE: base, MYCEL_LABEL: 'mycel' }, 'linux')
    const mac = new OpsService(ctx, { layout, platform: 'darwin', engines: async () => [], launcherStatus: async () => status, procSysDir: procSys, atDir: path.join(root, 'etc') })
    const team = async () => (await mac.diagnostics('en')).checks.find((c) => c.id === 'disk.team')!
    try {
      // 1.8 TB with 85 GB free: 5% would be 90 GB (read-only before the cap), the cap keeps the floor at 10 GiB
      total = 1.8e12; free = 85e9
      expect((await team()).status).toBe('warn')
      expect((await team()).detail).not.toBe(M.diskReadOnly(free).en)
      free = 9 * GiB
      expect((await team()).status).toBe('fail')
      // a small disk keeps its 10 GiB floor (QA TC-209)
      total = 100 * GiB; free = 9.5 * GiB
      expect((await team()).status).toBe('fail')
    } finally { statfs.mockRestore(); configureStorageGuard(null) }
  })
  test('free space that cannot be read (QA TC-3099): a disk warning, and the rest of the report still comes', async () => {
    fw({})
    const statfs = spyOn(fs, 'statfsSync').mockImplementation((() => { throw new DiskSpaceUnknown('could not read the free disk space of x') }) as unknown as typeof fs.statfsSync)
    try {
      const d = await ops().diagnostics('en')
      for (const id of ['disk.team', 'disk.data']) {
        const c = d.checks.find((x) => x.id === id)!
        expect(c.status).toBe('warn')
        expect(c.detail).toBe(M.diskUnknown.en)
      }
      expect(d.checks.find((x) => x.id === 'sandbox')).toBeDefined()
    } finally { statfs.mockRestore(); configureStorageGuard(null) }
  })
  test('one Linux disk unreadable (QA TC-3099, TC-3383): the other keeps its storage level, the unreadable one warns', async () => {
    fw({})
    const L = resolveLayout(ctx.config, { MYCEL_INSTALL_BASE: base, MYCEL_LABEL: 'mycel' }, 'linux')
    expect(L.teamRoot.startsWith(L.dataDir) || L.dataDir.startsWith(L.teamRoot)).toBe(false)
    const GiB = 1024 ** 3
    const b = 80 * GiB / 4096
    const half = { type: 0, bsize: 4096, frsize: 4096, blocks: b, bfree: b / 2, bavail: b / 2, files: 0, ffree: 0 }
    const run = async (unreadable: string) => {
      const statfs = spyOn(fs, 'statfsSync').mockImplementation(((p: string) => {
        if (String(p).startsWith(unreadable)) throw new DiskSpaceUnknown(`could not read the free disk space of ${unreadable}`)
        return half
      }) as unknown as typeof fs.statfsSync)
      try {
        const c = (await ops().diagnostics('en')).checks
        return { team: c.find((x) => x.id === 'disk.team')!, data: c.find((x) => x.id === 'disk.data')! }
      } finally { statfs.mockRestore(); configureStorageGuard(null) }
    }
    // the Linux level check (ML.storage / ML.storageOk), not the Mac-style one the old gate fell back to
    const levelOk = { label: ML.storage.en, status: 'ok', detail: ML.storageOk(40 * GiB, 50).en }
    const unknown = { label: ML.storage.en, status: 'warn', detail: M.diskUnknown.en }
    const dataOff = await run(L.dataDir)
    expect(dataOff.team).toMatchObject(levelOk)
    expect(dataOff.data).toMatchObject(unknown)
    // the other way round: the team disk unreadable, the data disk readable
    const teamOff = await run(L.teamRoot)
    expect(teamOff.team).toMatchObject(unknown)
    expect(teamOff.data).toMatchObject(levelOk)
  })
  test('the public exit address (QA 0.2.12 N5): unknown, turned off, known by family or by the relay; never the address itself', async () => {
    const env = 'MYCEL_EXIT_ADDRESS_CHECK'
    const before = process.env[env]
    const exit = async (o: { hosted?: boolean } = {}, locale: 'en' | 'ko' = 'en') => (await ops(o).diagnostics(locale)).checks.find((c) => c.id === 'exit_address')!
    try {
      delete process.env[env]
      const unknown = await exit()
      expect(unknown).toMatchObject({ group: 'connection', label: 'Public address of the server', status: 'warn' })
      // what "unknown" means for the team, and what the server does about it
      expect(unknown.detail).toContain('every web address the AI opens asks a person, and scheduled tasks open none')
      expect(unknown.detail).toContain(EXIT_ADDRESS_URL)
      expect((await exit({}, 'ko')).detail).toContain('예약 작업은 웹 주소를 하나도 열지 않아요')
      // the hosted cloud: nothing to check on a server the customer cannot reach, so support instead
      const hosted = await exit({ hosted: true })
      expect(hosted.detail).not.toContain(EXIT_ADDRESS_URL)
      expect(hosted.detail).toContain('Contact the hosting support team')
      process.env[env] = 'off'
      const off = await exit()
      expect(off.status).toBe('warn')
      expect(off.detail).toContain('MYCEL_EXIT_ADDRESS_CHECK=off')
      expect(off.detail).toContain('scheduled tasks open none')
      // learned from the feed: which families, never the address
      learnExitAddresses(ctx, { v4: { ip: '203.0.113.7', family: 4 }, v6: { error: 'no route' } })
      const known = await exit()
      expect(known).toMatchObject({ status: 'ok', detail: 'Known (IPv4). Web addresses the AI opens follow the normal rules; addresses that lead back to this server are refused.' })
      learnExitAddresses(ctx, { v4: { ip: '203.0.113.7', family: 4 }, v6: { ip: '2001:db8::7', family: 6 } })
      const both = await exit({}, 'ko')
      expect(both.detail).toContain('알고 있어요(IPv4, IPv6)')
      const d = JSON.stringify(await ops().diagnostics('en'))
      expect(d).not.toContain('203.0.113.7')
      expect(d).not.toContain('2001:db8::7')
    } finally {
      if (before === undefined) delete process.env[env]; else process.env[env] = before
    }
  })
  test('the exit address the relay reported counts as known', async () => {
    const other = createContext({ config: { ...ctx.config, dataDir: path.join(root, 'relay-data') }, db: openDb(':memory:'), log: silentLogger })
    try {
      const layout = resolveLayout(other.config, { MYCEL_INSTALL_BASE: base, MYCEL_LABEL: 'mycel' }, 'linux')
      const diag = async () => (await new OpsService(other, { layout, platform: 'linux', engines: async () => [], launcherStatus: async () => status, procSysDir: procSys, atDir: path.join(root, 'etc') }).diagnostics('en')).checks.find((c) => c.id === 'exit_address')!
      expect((await diag()).status).toBe('warn')
      noteEgressIp(other, '198.51.100.9')
      expect(await diag()).toMatchObject({ status: 'ok', detail: expect.stringContaining('Known (reported by the relay)') })
      expect((await diag()).detail).not.toContain('198.51.100.9')
      // an IPv6 answer of the feed while IPv4 failed for another reason than no route does not make it known: still
      // the relay's, not "Known (IPv6)"
      learnExitAddresses(other, { v4: { error: 'timeout' }, v6: { ip: '2001:db8::9', family: 6 } })
      expect((await diag()).detail).toContain('Known (reported by the relay)')
      // without an IPv4 route it is the IPv6 one that counts
      learnExitAddresses(other, { v4: { noRoute: 'ENETUNREACH' }, v6: { ip: '2001:db8::9', family: 6 } })
      expect((await diag()).detail).toContain('Known (IPv6)')
    } finally { await other.close() }
  })
  test('the launcher protocol: {"op":"status"} -> one status line (an older launcher\'s error = null)', async () => {
    const s2 = path.join(root, 's2.sock')
    const srv = net.createServer((c) => c.on('data', (b) => {
      const req = JSON.parse(b.toString().split('\n')[0]!)
      c.end(req.op === 'status' ? JSON.stringify({ ev: 'status', os: 'linux', sandbox: 'bwrap', landlockAbi: 6, scoped: true, seccomp: true, cgroup: 'delegated', extra: 1 }) + '\n' : '')
    })).listen(s2)
    await new Promise((r) => srv.once('listening', r))
    expect(await launcherStatus(s2)).toMatchObject({ ev: 'status', sandbox: 'bwrap', landlockAbi: 6 })
    srv.close()
    const s3 = path.join(root, 's3.sock')
    const old = net.createServer((c) => c.on('data', () => c.end(JSON.stringify({ ev: 'error', message: 'unknown op' }) + '\n'))).listen(s3)
    await new Promise((r) => old.once('listening', r))
    expect(await launcherStatus(s3)).toBeNull()
    old.close()
    expect(await launcherStatus(path.join(root, 'none.sock'), 500)).toBeNull()
  })
})
