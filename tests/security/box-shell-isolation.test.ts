// box_shell (the AI's commands, skills and document builds) never reaches the database, the config secrets or the
// engine's login, on every install type (docs/decisions/20261202-box-shell-dedicated-user.md). Each install type is
// held by its own layers, and this file checks every one of them:
//   - srt's settings of every run profile (Linux: hosted, install-linux.sh, Docker, development; macOS: the Mac team
//     server and the office Mac): the paths are hidden and never writable, by srt's own rule (the deepest of denyRead
//     and allowRead decides), and settingsProblems refuses a run that would show one;
//   - the Linux run unit (trina-dev@.service): those folders are not there at all and only team/ and devenv/ are
//     writable, and it never runs as the engine account or root;
//   - the Mac team server: a run is a dev slot account through sudo, never the server, the engine or root;
//   - the engine's folder belongs to the engine account alone (0700), so the server account a Linux run uses cannot open
//     it even outside srt.
// The real escape attempts are A1, A5, A9 and D2 in tests/linux/srt-attack.ts (Docker) and tests/macos/srt-attack-mac.sh.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import path from 'node:path'
import { SLOT_ACCOUNT_RE, chatWork, devenvPaths, macArgv, serverFilesOutsideBase, settingsProblems, srtSettings, type SettingsInput } from '../../server/src/devenv/srt/config'

const REPO = path.join(import.meta.dir, '..', '..')
const read = (rel: string) => fs.readFileSync(path.join(REPO, rel), 'utf8')

const isUnder = (p: string, dir: string) => dir === '/' || p === dir || p.startsWith(dir + '/')
const depth = (dirs: readonly string[], p: string) => Math.max(-1, ...dirs.filter((d) => isUnder(p, d)).map((d) => (d === '/' ? 0 : d.split('/').length)))
/** srt's rule on both platforms, the stricter reading: a path is hidden when a denyRead covers it and no allowRead covers
 * it as deep or deeper (bwrap: the deepest mount wins; Seatbelt: a deny inside an allow wins, which only hides more) */
const hidden = (s: ReturnType<typeof srtSettings>, p: string) => depth(s.filesystem.denyRead, p) > depth(s.filesystem.allowRead, p)
const writable = (s: ReturnType<typeof srtSettings>, p: string) => s.filesystem.allowWrite.some((w) => isUnder(p, w))

/** What a run must never read: the database (and its journal), the config file, the secrets, the engine's logins (Claude
 * Code and Codex), the server's environment file, the server's sockets and other runs' arguments and settings. */
function secretsOf(base: string, id: string, extra: string[] = []): string[] {
  return [
    `${base}/data/app.db`, `${base}/data/app.db-wal`, `${base}/data/app.db-shm`,
    `${base}/config/server.json`, `${base}/secrets/master.key`, `${base}/secrets/vapid.json`,
    `${base}/agent/home/.claude/.credentials.json`, `${base}/agent/home/.claude.json`, `${base}/agent/codex-auth/auth.json`,
    `${base}/run/tools/tools.sock`, `${base}/run-launcher/launcher.sock`, `${base}/root/plan.json`,
    `${devenvPaths(base).run}/0123456789abcdef.args`, `${devenvPaths(base).run}/0123456789abcdef.settings.json`,
    ...extra,
  ]
}

const KEY = '0123456789abcdef0123456789abcdef'
const view = (read: string[], write: string[], denyRead: string[] = []) => ({ read, write, denyRead, denyWrite: [] })

interface Profile { name: string; input: SettingsInput; secrets: string[] }
function linuxProfiles(base: string, team: string, id: string, extra: string[] = [], serverPaths: string[] = []): Profile[] {
  const common = { base, id, teamRoot: team, network: 'open' as const, extraDomains: [], denyHosts: [], denyAddrs: [], platform: 'linux' as const, serverPaths }
  const secrets = secretsOf(base, id, [...serverFilesOutsideBase(id), ...extra])
  return [
    { name: 'a member in a project', secrets, input: { ...common, userId: 'alice', view: view(['shared', 'projects/falcon', 'users/alice'], ['projects/falcon', 'users/alice']), start: 'projects/falcon', work: null, projectFolder: 'projects/falcon' } },
    { name: 'an admin in a chat with no project (the whole team readable)', secrets, input: { ...common, userId: 'admin', view: view([''], ['users/admin']), start: null, work: chatWork(base, 'chat1') } },
    { name: 'a shared chat', secrets, input: { ...common, userId: 'alice', view: view(['shared'], []), start: null, work: path.join(devenvPaths(base).workShared, 'chat2', KEY), sharedChat: 'chat2', runId: 'abcdefghijklmnop', logKey: KEY } },
    { name: 'documents only (no team folder, offline)', secrets, input: { ...common, userId: 'alice', view: view([], []), start: null, work: chatWork(base, 'chat3'), network: 'offline' } },
    { name: 'Full internet', secrets, input: { ...common, userId: 'alice', view: view(['shared'], ['users/alice']), start: null, work: chatWork(base, 'chat4'), full: true } },
  ]
}

function checkProfile(p: Profile) {
  const s = srtSettings(p.input)
  for (const f of p.secrets) {
    expect([p.name, f, hidden(s, f)]).toEqual([p.name, f, true])
    expect([p.name, f, writable(s, f)]).toEqual([p.name, f, false])
  }
  expect([p.name, settingsProblems(s, p.input)]).toEqual([p.name, []])
}

describe('box_shell cannot read the database, the config secrets or the engine\'s login', () => {
  test('hosted Linux and install-linux.sh (base /var/lib/<id>): every run profile', () => {
    for (const p of linuxProfiles('/var/lib/mycel', '/var/lib/mycel/team', 'mycel')) checkProfile(p)
    for (const p of linuxProfiles('/var/lib/acme', '/var/lib/acme/team', 'acme')) checkProfile(p)
  })

  test('Docker (base /var/lib/mycel, the same Linux settings, srt with no systemd)', () => {
    for (const p of linuxProfiles('/var/lib/mycel', '/var/lib/mycel/team', 'mycel')) checkProfile(p)
  })

  test('a team folder and a data folder outside the base folder (development, a self-host with its own disks)', () => {
    const extra = ['/srv/trina-data/app.db', '/srv/trina-data/app.db-wal', '/etc/trina/server.json', '/etc/trina/secrets/master.key', '/srv/agent/codex-auth/auth.json']
    for (const p of linuxProfiles('/home/dev/mycel', '/srv/team', 'mycel', extra, ['/srv/trina-data', '/etc/trina/server.json', '/etc/trina/secrets', '/srv/agent'])) checkProfile(p)
  })

  test('a settings file that gives one of them back is refused before the run', () => {
    const [p] = linuxProfiles('/var/lib/mycel', '/var/lib/mycel/team', 'mycel')
    for (const leak of ['/var/lib/mycel/data', '/var/lib/mycel/secrets', '/var/lib/mycel/config', '/var/lib/mycel/agent', '/var/lib/mycel/agent/codex-auth', '/var/lib/mycel']) {
      const s = srtSettings(p!.input)
      s.filesystem.allowRead.push(leak)
      expect([leak, settingsProblems(s, p!.input).length > 0]).toEqual([leak, true])
    }
    const s = srtSettings(p!.input)
    s.filesystem.allowWrite.push('/var/lib/mycel/secrets')
    expect(settingsProblems(s, p!.input).join()).toContain('may not write')
  })

  test('the Mac team server: every run profile on macOS', () => {
    const base = '/Library/Application Support/mycel', team = `${base}/team`
    const common = { base, id: 'mycel', teamRoot: team, network: 'open' as const, extraDomains: [], denyHosts: [], denyAddrs: [], platform: 'darwin' as const }
    const secrets = secretsOf(base, 'mycel', ['/Users/owner/.claude/.credentials.json', '/Users/owner/.codex/auth.json'])
    for (const input of [
      { ...common, userId: 'alice', view: view(['shared', 'projects/falcon', 'users/alice'], ['projects/falcon', 'users/alice']), start: 'projects/falcon', work: null, projectFolder: 'projects/falcon' },
      { ...common, userId: 'admin', view: view([''], ['users/admin']), start: null, work: chatWork(base, 'chat1') },
      { ...common, userId: 'alice', view: view(['shared'], []), start: null, work: path.join(devenvPaths(base).workShared, 'chat2', KEY), sharedChat: 'chat2', runId: 'abcdefghijklmnop', logKey: KEY },
    ]) checkProfile({ name: `mac ${input.userId} ${input.start ?? input.work}`, input, secrets })
  })

  test('the office Mac (documents, the signed-in person\'s own account): the home folder with its Claude and Codex logins is hidden', () => {
    const home = '/Users/owner/TeamAX', base = `${home}/data`, team = `${home}/team`, kit = `${home}/kit/0123456789abcdef`
    const input = { base, id: 'mycel', teamRoot: team, userId: 'alice', view: view([], []), start: null, work: path.join(devenvPaths(base).work, 'alice', 'chat1'), network: 'offline' as const,
      extraDomains: [], denyHosts: [], denyAddrs: [], platform: 'darwin' as const, kit }
    checkProfile({ name: 'office', input, secrets: secretsOf(base, 'mycel', ['/Users/owner/.claude/.credentials.json', '/Users/owner/.claude.json', '/Users/owner/.codex/auth.json',
      '/Users/owner/Library/Keychains/login.keychain-db', `${home}/config.json`]) })
  })
})

describe('the account a box_shell command runs as', () => {
  const unitKeys = (t: string) => {
    const m = new Map<string, string>()
    for (const l of t.split('\n')) if (/^[A-Za-z]+=/.test(l)) m.set(l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1))
    return m
  }

  test('Linux run unit: not the engine account, not root; the server\'s and the engine\'s folders are not there at all', () => {
    const t = unitKeys(read('scripts/dev-env/srt/devenv-run.service.in'))
    for (const k of ['User', 'Group']) {
      expect(t.get(k)).not.toBe('@AGT@')
      expect(t.get(k)).not.toBe('root')
      expect(t.get(k)).not.toBe('0')
    }
    expect(t.get('NoNewPrivileges')).toBe('yes')
    expect(t.get('CapabilityBoundingSet')).toBe('')
    expect(t.get('ProtectSystem')).toBe('strict')
    expect(t.get('ProtectHome')).toBe('yes')
    expect(t.get('ReadWritePaths')!.split(' ').sort()).toEqual(['-@BASE@/devenv', '-@BASE@/team'])
    const closed = t.get('InaccessiblePaths')!.split(' ').map((p) => p.replace(/^-/, ''))
    for (const p of ['@BASE@/data', '@BASE@/config', '@BASE@/secrets', '@BASE@/agent', '@BASE@/root', '@BASE@/run', '@BASE@/run-launcher', '@BASE@/setup', '@BASE@/status', '/etc/default/@ID@']) expect(closed).toContain(p)
    // nothing a run needs is closed: its folders, its programs (/opt/trina) and run-wrap
    for (const p of closed) for (const need of ['@BASE@/team', '@BASE@/devenv', '/opt/trina']) expect(isUnder(need, p)).toBe(false)
    // the server's environment (and its secrets) never comes into a run unit
    for (const k of ['Environment', 'EnvironmentFile', 'PassEnvironment', 'LoadCredential', 'SetCredential']) expect(t.has(k)).toBe(false)
    // install-srt.sh renders every placeholder in both of its modes (an unrendered @ID@ would leave the server's file
    // open): the run account (docs/decisions/20261202-devenv-run-account.md) or, when the switch does not happen, the
    // server account; never the engine account or root (install-srt.sh refuses those for the run account)
    const sh = read('scripts/dev-env/srt/install-srt.sh')
    const tpl = read('scripts/dev-env/srt/devenv-run.service.in')
    const render = sh.slice(sh.indexOf('render_template() {'), sh.indexOf('switch_back() {'))
    const [runMode, serverMode] = render.split('else')
    for (const ph of new Set(tpl.match(/@[A-Z_]+@/g) ?? [])) {
      expect(runMode).toContain(`s#${ph}#`)
      expect(serverMode).toMatch(new RegExp(`s# ?${ph}`))
    }
    expect(runMode).toContain('-e "s#@RUN@#$RUN_USER#g"')
    expect(serverMode).toContain('-e "s#@RUN@#$SRV_USER#g"')
    expect(sh).toContain('[ "$RUN_USER" != "$SRV_USER" ] && [ "$RUN_USER" != "${AGT_USER:-}" ]')
    expect(sh).toMatch(/RUN_USER[^\n]*root|root[^\n]*RUN_USER|uid[^\n]*-ge 100/)
  })

  test('Linux: the engine\'s folder (its Codex login, its home) belongs to the engine account alone', () => {
    const sh = read('scripts/install-linux.sh')
    expect(sh).toContain('mk "$AGT_USER" "$AGT_GRP" 700 "$BASE/agent"')
    expect(sh).toContain('mk "$AGT_USER" "$AGT_GRP" 700 "$BASE/agent/codex-auth"')
    expect(sh).toContain('[ "$SRV_USER" != "$AGT_USER" ] || die "server and engine accounts must differ"')
    // the database and the secrets are the server's own, closed to every other account
    for (const d of ['data', 'config', 'secrets']) expect(sh).toContain(`mk "$SRV_USER" "$SRV_GRP" 700 "$BASE/${d}"`)
  })

  test('Mac team server: a run is a dev slot account through sudo, never the server, the engine or root', () => {
    for (const a of ['_axdev1', '_axdev8', '_trinadev12']) expect(SLOT_ACCOUNT_RE.test(a)).toBe(true)
    for (const a of ['_axserver', '_axagent', 'root', 'axserver', 'axagent', '_axdev', 'owner', '_axdev123', '_axagentdev1x']) expect(SLOT_ACCOUNT_RE.test(a)).toBe(false)
    const limits = { cpus: 1, memoryMiB: 512, pids: 64, runtimeMaxSec: 60 }
    for (const account of ['_axserver', '_axagent', 'root']) {
      expect(() => macArgv({ account, env: {}, limits, poolMiB: 1024, exitFile: '/x', settingsFile: '/s', command: 'true' })).toThrow('not a dev slot account')
    }
    const a = macArgv({ account: '_axdev3', env: { HOME: '/h' }, limits, poolMiB: 1024, exitFile: '/x', settingsFile: '/s', command: 'true' })
    expect(a.slice(0, 4)).toEqual(['/usr/bin/sudo', '-n', '-u', '_axdev3'])
    // the sudoers rule: the server account runs run-wrap-mac as the slot accounts, nothing else
    const sh = read('scripts/dev-env/srt/install-srt-mac.sh')
    expect(sh).toContain('$SRV_USER ALL=($RUNAS) NOPASSWD:SETENV: $OPT/devenv/run-wrap-mac')
    expect(sh).toContain('dscl . -create "/Users/$u" Password \'*\'')
    expect(sh).toContain('dscl . -create "/Users/$u" UserShell /usr/bin/false')
  })
})
