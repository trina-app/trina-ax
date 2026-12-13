// Component G: the root-run scripts (installer, uninstaller, pf-load). Running them needs root and a Mac
// (tests/install/g-macos-install.ts); this file checks what can be checked without root: the safe file helpers the
// installer uses in folders the role accounts own (scripts/macos/safe-fs.sh), run for real against planted links,
// plus syntax and the rules that keep a compromised server account from steering a root write.
import { describe, expect, test } from 'bun:test'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import os from 'node:os'
import { WORK } from '../lib/env'

const REPO = path.resolve(import.meta.dir, '..', '..')
const read = (p: string) => fs.readFileSync(path.join(REPO, p), 'utf8')
fs.mkdirSync(path.join(WORK, 'g-scripts'), { recursive: true })
// real path: nolink checks every component from /, and the work folder may sit below a symlink (/tmp)
const W = fs.realpathSync(path.join(WORK, 'g-scripts'))

/** run a snippet with the helpers loaded; SAFE_ROOTS = [root] */
function helpers(root: string, snippet: string) {
  const script = `set -euo pipefail
die() { echo "die: $*" >&2; exit 9; }
SAFE_ROOTS=("$ROOT"); ITMP="$ROOT/.itmp"; mkdir -p "$ITMP"; chmod 700 "$ITMP"
. "${path.join(REPO, 'scripts', 'macos', 'safe-fs.sh')}"
${snippet}`
  const p = Bun.spawnSync(['/bin/bash', '-c', script], { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ROOT: root }, stdout: 'pipe', stderr: 'pipe' })
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }
}
const me = `${process.getuid!()}:${process.getgid!()}`

// macOS scripts (BSD mv -h, stat -f): run where they run; the Linux ports have their own cases below
describe.skipIf(process.platform !== 'darwin')('installer safe file helpers (safe-fs.sh)', () => {
  test('put replaces a planted symlink instead of writing through it', () => {
    const root = path.join(W, 'put')
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'app'), { recursive: true })
    const victim = path.join(W, 'victim-put')
    fs.writeFileSync(victim, 'system file\n')
    fs.symlinkSync(victim, path.join(root, 'app', 'state.json'))
    fs.writeFileSync(path.join(root, 'src'), '{"ok":true}\n')
    const r = helpers(root, `put "$ROOT/src" ${me.replace(':', ' ')} 640 "$ROOT/app/state.json"`)
    expect(r.code).toBe(0)
    expect(fs.readFileSync(victim, 'utf8')).toBe('system file\n')
    expect(fs.lstatSync(path.join(root, 'app', 'state.json')).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(path.join(root, 'app', 'state.json'), 'utf8')).toBe('{"ok":true}\n')
    expect(fs.statSync(path.join(root, 'app', 'state.json')).mode & 0o777).toBe(0o640)
  })

  test('put replaces a planted hard link instead of writing into the linked file', () => {
    const root = path.join(W, 'put-hard')
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'config'), { recursive: true })
    const victim = path.join(W, 'victim-hard')
    fs.writeFileSync(victim, 'system file\n')
    fs.linkSync(victim, path.join(root, 'config', 'server.json'))
    fs.writeFileSync(path.join(root, 'src'), 'new\n')
    expect(helpers(root, `put "$ROOT/src" ${me.replace(':', ' ')} 600 "$ROOT/config/server.json"`).code).toBe(0)
    expect(fs.readFileSync(victim, 'utf8')).toBe('system file\n')
    expect(fs.statSync(victim).mode & 0o777).not.toBe(0o600)
  })

  test('mk and put refuse a symlink anywhere on the way, and paths outside the install folders', () => {
    const root = path.join(W, 'mk')
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'app', 'engines'), { recursive: true })
    const outside = path.join(W, 'outside')
    fs.mkdirSync(outside, { recursive: true })
    fs.chmodSync(outside, 0o755)
    fs.symlinkSync(outside, path.join(root, 'app', 'engines', 'claude'))
    const r = helpers(root, `mk ${me.replace(':', ' ')} 700 "$ROOT/app/engines/claude/abc123"`)
    expect(r.code).toBe(9)
    expect(r.err).toContain('symbolic link')
    expect(fs.existsSync(path.join(outside, 'abc123'))).toBe(false)
    expect(fs.statSync(outside).mode & 0o777).toBe(0o755)
    fs.writeFileSync(path.join(root, 'src'), 'x')
    expect(helpers(root, `put "$ROOT/src" ${me.replace(':', ' ')} 600 "$ROOT/app/engines/claude/f"`).code).toBe(9)
    expect(helpers(root, `mk ${me.replace(':', ' ')} 700 "${outside}/x"`).err).toContain('outside the install folders')
    expect(helpers(root, `mk ${me.replace(':', ' ')} 700 "$ROOT/app/../../x"`).code).toBe(9)
    expect(helpers(root, `mk ${me.replace(':', ' ')} 750 "$ROOT/app/versions"`).code).toBe(0)
    expect(fs.statSync(path.join(root, 'app', 'versions')).mode & 0o777).toBe(0o750)
  })
})

describe('root scripts', () => {
  test('syntax', () => {
    for (const f of ['scripts/install-macos.sh', 'scripts/uninstall-macos.sh', 'scripts/macos/safe-fs.sh']) {
      expect(Bun.spawnSync(['/bin/bash', '-n', path.join(REPO, f)]).exitCode).toBe(0)
    }
    expect(Bun.spawnSync(['/bin/sh', '-n', path.join(REPO, 'scripts/macos/pf-load.sh')]).exitCode).toBe(0)
  })

  test('the installer runs no program from the install folder as root and writes there only through put', () => {
    const s = read('scripts/install-macos.sh')
    expect(s).toMatch(/^BUN="\$BUNDLE\/bin\/bun"$/m) // the bun of the bundle being installed, not app/current's
    expect(s).not.toMatch(/"\$BASE\/app\/current\/bin\/bun"\s+-e/)
    // no shell redirection straight into the install folder (put stages in the root-only $ITMP and renames)
    expect(s).not.toMatch(/>\s*"\$BASE\//)
    // chown -R only on the fresh copy it just made, never on an existing folder the server could fill with hard links
    for (const m of s.matchAll(/^[^#\n]*chown -R [^\n]*/gm)) expect(m[0]).toContain('$DEST.partial')
    // the logs top folder and crash/ are root's (launchd and newsyslog work there as root)
    expect(s).toContain('mk root wheel 755 "$LOGS"\n')
    expect(s).toContain('mk root wheel 755 "$LOGS/crash"\n')
    // a repair run stops the role accounts' processes before touching their folders
    expect(s.indexOf('pkill -KILL -u')).toBeLessThan(s.indexOf('mk root wheel 755 "$BASE"'))
  })

  test('git for project sync: only the Command Line Tools\' git; softwareupdate only inside the 20-minute limit', () => {
    const s = read('scripts/install-macos.sh')
    const code = s.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')
    // never the /usr/bin/git stub (a dialog, or exit 69)
    expect(code.replaceAll('/Library/Developer/CommandLineTools/usr/bin/git', '')).not.toContain('/usr/bin/git')
    expect(code).toContain('CLT_GIT=/Library/Developer/CommandLineTools/usr/bin/git')
    expect(code).toMatch(/clt_git\(\) \{ \[ -x "\$CLT_GIT" \] && xcode-select -p >\/dev\/null 2>&1 && "\$CLT_GIT" --version/)
    // softwareupdate runs only in clt_install, and clt_install only through limited 1200; a failure is a warning
    const calls = [...code.matchAll(/^.*\bsoftwareupdate\b.*$/gm)].map((m) => m[0].trim()).filter((l) => !/\bsay "/.test(l))
    expect(calls.length).toBe(2)
    for (const c of calls) expect(c).toMatch(/^(label=\$\(softwareupdate -l |softwareupdate -i "\$label")/)
    expect([...code.matchAll(/\bclt_install\b/g)].length).toBe(2) // defined once, called once
    expect(code).toContain('limited 1200 clt_install && GIT_V=$(clt_git); then')
    // the marker in /tmp is removed first and made with noclobber (no planted link is followed), and removed after
    expect(code).toContain('rm -f "$CLT_MARK" 2>/dev/null || true\n  if (set -C; : > "$CLT_MARK")')
    // before anything stops: the step comes before the repair run stops the daemons
    expect(code.indexOf('limited 1200 clt_install')).toBeLessThan(code.indexOf('pkill -KILL -u'))
    expect(code.indexOf('limited 1200 clt_install')).toBeGreaterThan(code.indexOf('if [ "$CHECK" = 1 ]; then'))
  })

  test('pf-load writes only into the root-owned run/ folder, through a temp file and a rename', () => {
    const s = read('scripts/macos/pf-load.sh')
    for (const m of s.matchAll(/>\s*"([^"]+)"/g)) expect(['$T', '$TMP']).toContain(m[1]!)
    expect(s).toContain('STATUS="$BASE/run/pf.json"')
    expect(s).not.toContain('$BASE/status')
    expect(s).toMatch(/mktemp "\$BASE\/run\//)
  })

  test('the uninstaller does not chown hard links it finds in the kept data', () => {
    const s = read('scripts/uninstall-macos.sh')
    expect(s).not.toMatch(/chown -R root:wheel/)
    expect(s).toContain('-type f -links 1')
  })
})

// root/set-claude-token (subscription mode): how the owner stores the `claude setup-token` token for the server account.
// Run unprivileged here (MYCEL_SET_TOKEN_TEST=1, everything owned by the test user); the root run with the role
// accounts is in tests/install/g-macos-install.ts.
describe.skipIf(process.platform !== 'darwin')('set-claude-token', () => {
  const base = path.join(W, 'set-token')
  const secrets = path.join(base, 'secrets')
  const dest = path.join(secrets, 'claude-oauth-token')
  const TOKEN = 'sk-ant-oat01-' + 'a1B2_c3-'.repeat(8)
  const run = (input: string, ...args: string[]) => {
    const p = Bun.spawnSync(['/bin/bash', path.join(REPO, 'scripts', 'macos', 'set-claude-token.sh'), '--base', base, ...args],
      { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', MYCEL_SET_TOKEN_TEST: '1' }, stdin: Buffer.from(input), stdout: 'pipe', stderr: 'pipe' })
    return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }
  }
  const fresh = () => { fs.rmSync(base, { recursive: true, force: true }); fs.mkdirSync(secrets, { recursive: true }); fs.chmodSync(secrets, 0o700) }

  test('stores a setup-token from stdin as a 600 file; refuses anything else and changes nothing', () => {
    fresh()
    expect(run('hello world\n').code).not.toBe(0)
    expect(run('sk-ant-api03-' + 'x'.repeat(40) + '\n').code).not.toBe(0) // an API key is not a subscription token
    const argTok = run('', TOKEN)
    expect(argTok.code).not.toBe(0) // never on the command line
    expect(argTok.out + argTok.err).not.toContain(TOKEN) // and a token pasted there is not printed back
    expect(fs.existsSync(dest)).toBe(false)
    const r = run(`  ${TOKEN}\r\n`)
    expect(r.code).toBe(0)
    expect(fs.readFileSync(dest, 'utf8')).toBe(TOKEN + '\n')
    expect(fs.statSync(dest).mode & 0o777).toBe(0o600)
    expect(r.out + r.err).not.toContain(TOKEN)
    expect(fs.readdirSync(base).filter((n) => n.startsWith('.token-tmp'))).toEqual([]) // staging folder cleaned up
  })

  test('replaces a planted link instead of writing through it; --remove forgets the token', () => {
    fresh()
    const victim = path.join(W, 'victim-token')
    fs.writeFileSync(victim, 'someone else\n')
    fs.symlinkSync(victim, dest)
    expect(run(TOKEN + '\n').code).toBe(0)
    expect(fs.readFileSync(victim, 'utf8')).toBe('someone else\n')
    expect(fs.lstatSync(dest).isSymbolicLink()).toBe(false)
    expect(run('', '--remove').code).toBe(0)
    expect(fs.existsSync(dest)).toBe(false)
  })

  test('refuses a secrets folder others can open, or a linked one', () => {
    fresh()
    fs.chmodSync(secrets, 0o755)
    expect(run(TOKEN + '\n').code).not.toBe(0)
    fs.rmSync(secrets, { recursive: true })
    fs.mkdirSync(path.join(base, 'elsewhere'), { mode: 0o700 })
    fs.symlinkSync(path.join(base, 'elsewhere'), secrets)
    expect(run(TOKEN + '\n').code).not.toBe(0)
    expect(fs.readdirSync(path.join(base, 'elsewhere'))).toEqual([])
  })
})

// ---------------- Linux (scripts/install-linux.sh, scripts/linux/*; linux-runtime spec 3.1.3, 3.5) ----------------
// The static rules run everywhere; the helpers and set-claude-token run for real on Linux only (GNU stat/mv/chmod).
// In Docker from the repository root (unprivileged, like CI):
//   docker run --rm --user 1000:1000 -e MYCEL_WORK=/tmp/work -v "$PWD:/src:ro" -w /src oven/bun:1.3.12-debian \
//     bun test tests/unit/g-scripts.test.ts
const linux = process.platform === 'linux'
function linuxHelpers(root: string, snippet: string) {
  const script = `set -euo pipefail
die() { echo "die: $*" >&2; exit 9; }
SAFE_ROOTS=("$ROOT"); ITMP="$ROOT/.itmp"; mkdir -p "$ITMP"; chmod 700 "$ITMP"
. "${path.join(REPO, 'scripts', 'linux', 'safe-fs.sh')}"
${snippet}`
  const p = Bun.spawnSync(['/bin/bash', '-c', script], { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', ROOT: root }, stdout: 'pipe', stderr: 'pipe' })
  return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }
}

describe('Linux root scripts: syntax and rules', () => {
  test('syntax', () => {
    for (const f of ['scripts/install-linux.sh', 'scripts/linux/safe-fs.sh', 'scripts/linux/account.sh', 'scripts/linux/set-claude-token.sh', 'scripts/linux/engines.sh']) {
      const p = Bun.spawnSync(['/bin/bash', '-n', path.join(REPO, f)], { stderr: 'pipe' })
      expect(`${f}: ${p.exitCode} ${p.stderr.toString()}`).toBe(`${f}: 0 `)
    }
  })

  test('the installer runs no program from the install folder as root and writes there only through put / install', () => {
    const s = read('scripts/install-linux.sh')
    expect(s).toMatch(/^KBUN="\$BUNDLE\/bin\/bun"$/m) // the bun of the kit being installed, not app/current's
    expect(s).not.toMatch(/"\$BASE\/app\/[^"]*bin\/bun"/)
    expect(s).not.toMatch(/>\s*"\$BASE\//) // no shell redirection straight into the install folder
    // chown -R only on copies root just made in root-only places
    for (const m of s.matchAll(/^[^#\n]*chown -R [^\n]*/gm)) expect(/\$STAGE\/\$VERSION|\$RKIT|\$SBX\.new/.test(m[0])).toBe(true)
    // a repair run stops the role accounts' processes before touching their folders
    expect(s.indexOf('\nkill_accounts\n')).toBeGreaterThan(0)
    expect(s.indexOf('\nkill_accounts\n')).toBeLessThan(s.indexOf('mk root root 755 "$BASE"\n'))
    // the firewall is loaded before the units start (fail closed), the engine version runs as the engine account
    expect(s.indexOf('firewall apply --base')).toBeLessThan(s.indexOf('systemctl restart "$ID-launcher.service"'))
    // (engines.sh holds the engine's download and version check, shared with `mycel-ctl update`; the installer sources it)
    expect(read('scripts/linux/engines.sh')).toMatch(/runuser -u "\$AGT_USER" -- \/usr\/bin\/env -i [^\n]*bwrap --unshare-all/)
    expect(s).toContain('. "$ENGINES_SH"')
    // downloads only over https, checked against the pinned SHA-256 (engines.sh)
    expect(read('scripts/linux/engines.sh')).toContain('--proto =https --proto-redir =https')
    expect(read('scripts/linux/engines.sh')).toMatch(/sha256sum "\$out"/)
  })

  test('a minimal system (no procps): the /etc folders are made before writing, sysctl may be missing, check says so', () => {
    // 2026-11-11: the 0.4.0 kit on a fresh debian:trixie stopped with "/etc/sysctl.d/60-mycel.conf.tmp: No such file or
    // directory": a minimal Debian 13 has no procps, so neither /etc/sysctl.d nor sysctl
    const s = read('scripts/install-linux.sh')
    const before = (a: string, b: string) => {
      expect(s.indexOf(a)).toBeGreaterThan(0)
      expect(s.indexOf(a)).toBeLessThan(s.indexOf(b))
    }
    before('mkdir -p /etc/sysctl.d\n', '> "$SYSCTL_F.tmp"')
    before('mkdir -p /etc/apparmor.d\n', 'install -o root -g root -m 644 "$T" "/etc/apparmor.d/$ID-bwrap"')
    before('mkdir -p "$UNIT_DIR"\n', 'install -o root -g root -m 644 "$f" "$UNIT_DIR/')
    before('mkdir -p /etc/systemd/journald.conf.d\n', 'install -o root -g root -m 644 "$ITMP/journald.conf" "$JD"')
    // no sysctl: the value goes to /proc; the reload is not called unguarded
    expect(s).toMatch(/if command -v sysctl >\/dev\/null 2>&1; then sysctl -q -p "\$SYSCTL_F"[^\n]*\n\s+else \{ printf '1\\n' > \/proc\/sys\/kernel\/yama\/ptrace_scope; \} 2>\/dev\/null; fi/)
    expect(s.match(/sysctl -q -p/g)!.length).toBe(1)
    // the check names it (and warns with --skip-apt, which installs nothing)
    const check = s.slice(s.indexOf('if [ "$CMD" = check ]; then'), s.indexOf('if PF=$("$CTL_KIT" preflight'))
    expect(check).toContain('sysctl not installed yet (install adds procps)')
    expect(check).toContain('sysctl is missing (package procps) and --skip-apt installs nothing: install would stop')
    // procps is in an always group, so every install, --minimal included, the image and docker/Dockerfile get it
    const list = JSON.parse(read('scripts/system/packages.json')) as { groups: Record<string, { install: string; packages?: Record<string, unknown> }> }
    expect(Object.values(list.groups).some((g) => g.install === 'always' && g.packages && 'procps' in g.packages)).toBe(true)
  })

  test('--image-mode (template build, scripts/image/customize.sh): accepted, install only, enables and starts nothing', () => {
    const run = (...a: string[]) => Bun.spawnSync(['/bin/bash', path.join(REPO, 'scripts', 'install-linux.sh'), ...a], { stdout: 'pipe', stderr: 'pipe' })
    // the pilot of 2026-10-30: customize.sh passes it, and the installer stopped with "unknown option --image-mode"
    // with --auto-update it stops at the argument checks (it implies --hosted), so the test never installs, even as root
    const img = run('install', '--image-mode', '--auto-update').stderr.toString()
    expect(img).not.toContain('unknown option')
    expect(img).toContain('--auto-update is for self-installs')
    expect(run('repair', '--image-mode').stderr.toString()).toContain('--image-mode is for install only')
    const s = read('scripts/install-linux.sh')
    expect(s).toMatch(/--image-mode\) IMAGE_MODE=1; HOSTED=1;/)
    // it exits after install.json and the units, before any unit is enabled or started
    const exit = s.indexOf('in image mode: units installed, none enabled or started')
    expect(exit).toBeGreaterThan(s.indexOf('install -o root -g root -m 644 "$ITMP/install.json" "$INSTALL_JSON"'))
    expect(exit).toBeLessThan(s.indexOf('systemctl enable "${ENABLE[@]}"'))
    expect(s).toContain('if [ "$IMAGE_MODE" = 0 ] && [ ! -f "$BASE/setup/code" ]')
    expect(s).toMatch(/if \[ "\$IMAGE_MODE" = 1 \]; then\n\s+say "image mode: engine firewall not loaded/)
    // an engine version it cannot read only warns for a file that matched the pinned SHA-256 (no --engine NAME=FILE)
    expect(s).toContain('if [ "$IMAGE_MODE" = 1 ] && [ -z "$got" ] && [ -z "$src" ]; then')
  })

  test('an image never carries an AI engine: --image-mode records the engines, `engines` fetches them at first boot', () => {
    // docs/decisions/20261205-image-without-engines.md: the image is published (the qcow2 on the feed) and Claude Code is
    // not ours to hand out
    const run = (...a: string[]) => Bun.spawnSync(['/bin/bash', path.join(REPO, 'scripts', 'install-linux.sh'), ...a], { stdout: 'pipe', stderr: 'pipe' })
    const s = read('scripts/install-linux.sh')
    const fn = (name: string) => s.slice(s.indexOf(`${name}() {`), s.indexOf('\n}\n', s.indexOf(`${name}() {`)))
    // image mode downloads nothing and refuses an engine file
    expect(fn('fetch_engines')).toMatch(/^fetch_engines\(\) \{\n  local [^\n]*\n  \[ "\$IMAGE_MODE" = 0 \] \|\| return 0\n/)
    expect(s).toContain('[ -z "$file" ] || [ "$IMAGE_MODE" = 0 ] || die "--image-mode: an image carries no engine binary;')
    // ... and installs none: the engine is recorded at its current path (config, launcher, install.json) and left out
    const inst = fn('install_engines')
    expect(inst).toContain('if [ -n "$req" ] && [ -z "$src" ] && [ "$IMAGE_MODE" = 1 ]; then\n      deferred=1\n')
    expect(inst.indexOf('deferred=1')).toBeLessThan(inst.indexOf('put "$stage"'))
    expect(inst).toContain('[ "$deferred" = 0 ]')
    // the `engines` command: known, takes no --engine, reads root/install.json, refuses while the role accounts run,
    // and exits before anything else of an install
    expect(run('engines', '--image-mode').stderr.toString()).toContain('--image-mode is for install only')
    expect(run('frobnicate').stderr.toString()).toContain('install, update, repair, engines, uninstall, check')
    expect(s).toContain('if [ "$CMD" = repair ] || [ "$CMD" = update ] || [ "$CMD" = engines ] || [ "$CMD" = uninstall ]; then')
    const eng = s.slice(s.indexOf('if [ "$CMD" = engines ]; then\n  if [ -z "$CLAUDE_REQ$CODEX_REQ" ]'))
    const branch = eng.slice(0, eng.indexOf('\nfi\n'))
    expect(branch).toContain('pgrep -u "$u"')
    expect(branch.indexOf('fetch_engines')).toBeLessThan(branch.indexOf('install_engines'))
    expect(branch).toMatch(/say "engines: done"\n  exit 0$/)
    expect(s.indexOf('if [ "$CMD" = engines ]; then\n  if [ -z "$CLAUDE_REQ$CODEX_REQ" ]')).toBeLessThan(s.indexOf('\nstop_units\nkill_accounts\n'))
    // a stalled or unreachable download fails with the host it needs (engines.sh, shared with `mycel-ctl update`)
    const es = read('scripts/linux/engines.sh')
    const efn = (name: string) => es.slice(es.indexOf(`${name}() {`), es.indexOf('\n}\n', es.indexOf(`${name}() {`)))
    expect(efn('download')).toContain('--connect-timeout 30 --speed-limit 51200 --speed-time 120')
    expect(efn('download')).toContain('this server must reach ${host%%/*} over https')
    expect(fn('fetch_engines')).toContain('engine_fetch "$name" "$ARCH" "$sha" "$size" "$url" "$member" "$msha" "$msize" "$stage"')
    // the image build stops when an engine got in anyway, after the kit is installed and before services are set
    const c = read('scripts/image/customize.sh')
    expect(c).toContain('--image-mode --engine claude --engine codex)')
    expect(c).not.toMatch(/--engine (claude|codex)=/)
    const check = c.indexOf('found="$(engines_in_image | sort -u)"')
    expect(check).toBeGreaterThan(c.indexOf('install-linux.sh --image-mode failed'))
    expect(check).toBeLessThan(c.indexOf('# ---- 6. services'))
    expect(c).toContain('[[ -z "$found" ]] || die "the image carries an AI engine binary')
    // the image keeps the kit: mycel-enroll runs its installer at first boot
    expect(read('native/cmd/mycel-enroll/main.go')).toContain('flag.StringVar(&p.Kit, "kit", "/usr/lib/mycel/kit"')
  })

  test.skipIf(process.platform !== 'linux')('the image build check finds an engine anywhere on the disk', () => {
    const c = read('scripts/image/customize.sh')
    const fnText = c.slice(c.indexOf('engines_in_image() {'), c.indexOf('\n}\n', c.indexOf('engines_in_image() {')) + 2)
    // the function scans /: run it on a scratch tree by turning / into the tree for find (a test only)
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-img-'))
    const kit = path.join(root, 'kit', 'app', '0.1')
    fs.mkdirSync(path.join(kit, 'engines'), { recursive: true })
    fs.writeFileSync(path.join(kit, 'engines', 'codex-1.model_catalog.json'), '{}')
    const blob = crypto.randomBytes(1000)
    fs.writeFileSync(path.join(root, 'blob'), blob)
    fs.writeFileSync(path.join(root, 'other'), crypto.randomBytes(1000))
    const sha = crypto.createHash('sha256').update(blob).digest('hex')
    // and Codex's program (memberSha256/memberSize; its sha256/size are the archive's)
    const prog = crypto.randomBytes(900)
    fs.writeFileSync(path.join(root, 'prog'), prog)
    const psha = crypto.createHash('sha256').update(prog).digest('hex')
    fs.writeFileSync(path.join(kit, 'engines.lock.json'), `{\n  "claude": {\n    "linux-amd64": {\n      "sha256": "${sha}",\n      "size": 1000\n    }\n  },\n  "codex": {\n    "linux-amd64": {\n      "sha256": "${'1'.repeat(64)}",\n      "size": 5,\n      "memberSha256": "${psha}",\n      "memberSize": 900\n    }\n  }\n}\n`)
    const body = fnText.replaceAll('find / -xdev', `find "${root}"`)
    const r1 = Bun.spawnSync(['/bin/bash', '-c', `KITDIR="${root}/kit"\n${body}\nengines_in_image | sort -u`], { stdout: 'pipe' })
    expect(r1.stdout.toString().trim().split('\n')).toEqual([path.join(root, 'blob'), path.join(root, 'prog')])
    fs.mkdirSync(path.join(root, 'seed', 'app', 'engines', 'claude', 'abc'), { recursive: true })
    fs.writeFileSync(path.join(root, 'seed', 'app', 'engines', 'claude', 'abc', 'claude'), 'x')
    fs.mkdirSync(path.join(root, 'bin'))
    fs.copyFileSync('/bin/true', path.join(root, 'bin', 'codex'))
    const r2 = Bun.spawnSync(['/bin/bash', '-c', `KITDIR="${root}/kit"\n${body}\nengines_in_image | sort -u`], { stdout: 'pipe' })
    expect(r2.stdout.toString().trim().split('\n')).toEqual([path.join(root, 'bin', 'codex'), path.join(root, 'blob'), path.join(root, 'prog'), path.join(root, 'seed', 'app', 'engines', 'claude', 'abc', 'claude')].sort())
    fs.rmSync(root, { recursive: true, force: true })
  })

  test('setup/code goes once the team has its owner: at a repair or update, and at an uninstall that keeps the data', () => {
    // 11-11 code audit, row 120: the code stayed after the owner was made (the server deletes only data/setup-token)
    const s = read('scripts/install-linux.sh')
    const fn = s.match(/^drop_spent_setup_code\(\) \{[\s\S]*?^\}$/m)?.[0]
    expect(fn).toBeDefined()
    const work = fs.mkdtempSync(path.join(os.tmpdir(), 'setup-code-'))
    try {
      const run = (o: { db: boolean; token: boolean }) => {
        const base = fs.mkdtempSync(path.join(work, 'base-'))
        fs.mkdirSync(path.join(base, 'setup')); fs.mkdirSync(path.join(base, 'data'))
        fs.writeFileSync(path.join(base, 'setup', 'code'), 'code\n')
        if (o.db) fs.writeFileSync(path.join(base, 'data', 'app.db'), '')
        if (o.token) fs.writeFileSync(path.join(base, 'data', 'setup-token'), 'code\n')
        const p = Bun.spawnSync(['/bin/bash', '-c', `set -euo pipefail\n${fn}\ndrop_spent_setup_code`], { env: { PATH: '/usr/bin:/bin', BASE: base }, stderr: 'pipe' })
        expect(p.exitCode).toBe(0)
        return fs.existsSync(path.join(base, 'setup', 'code'))
      }
      expect(run({ db: true, token: false })).toBe(false) // set up: spent
      expect(run({ db: true, token: true })).toBe(true) // the database is there, nobody set the team up yet
      expect(run({ db: false, token: false })).toBe(true) // a new install before its first start
    } finally { fs.rmSync(work, { recursive: true, force: true }) }
    // called after step 11 (install, repair, update) and by an uninstall that keeps the data
    const step11 = s.indexOf('# ---- 11) one-time setup code')
    expect(s.indexOf('\ndrop_spent_setup_code\n', step11)).toBeGreaterThan(step11)
    expect(s).toMatch(/elif \[ -d "\$BASE" \]; then\n\s+drop_spent_setup_code\n/)
  })

  test('unit templates: the spec\'s hardening, the launcher\'s sandbox flags, only known placeholders', () => {
    const dir = path.join(REPO, 'scripts', 'linux', 'systemd')
    const known = new Set(['BASE', 'ID', 'SRV', 'AGT', 'SRV_UID', 'AGT_UID', 'PORT', 'PROXY_PORT', 'TLS_PORT', 'PUBKEYS', 'ENGINE_ARGS', 'CA_BUNDLE', 'LANDLOCK', 'CGROUP', 'ALLOW_UNSIGNED_ENV'])
    const names = fs.readdirSync(dir).sort()
    expect(names).toEqual(['firewall.service.in', 'firewall.timer.in', 'launcher.service.in', 'server.service.in', 'slice.in', 'update.service.in', 'update.timer.in'])
    // the service and timer templates use only the placeholders every released mycel-ctl knows: an older mycel-ctl renders
    // them during `mycel-ctl update` and refuses an unknown one; only slice.in (which an older one skips) has SLICE_LIMITS
    for (const n of names) for (const m of fs.readFileSync(path.join(dir, n), 'utf8').matchAll(/@([A-Z_]+)@/g)) expect(known.has(m[1]!) || (n === 'slice.in' && m[1] === 'SLICE_LIMITS')).toBe(true)
    // 1A (QA 2026-10-30 B1): both units in one slice, the server runs root's copies of the 1A programs
    for (const n of ['launcher.service.in', 'server.service.in']) expect(fs.readFileSync(path.join(dir, n), 'utf8')).toContain('\nSlice=@ID@.slice\n')
    expect(fs.readFileSync(path.join(dir, 'server.service.in'), 'utf8')).toContain('MYCEL_SAFE_OPS_BIN=@BASE@/root/safe-ops')
    expect(fs.readFileSync(path.join(dir, 'slice.in'), 'utf8')).toMatch(/\n\[Slice\]\n@SLICE_LIMITS@\n/)
    const l = fs.readFileSync(path.join(dir, 'launcher.service.in'), 'utf8')
    for (const k of ['--sandbox bwrap', '--dedicated-account', '--firewall-status @BASE@/run/firewall.json', '--cgroup @CGROUP@', '--landlock @LANDLOCK@', 'Delegate=memory pids cpu', 'NoNewPrivileges=yes', 'CapabilityBoundingSet=\n', 'KillMode=control-group'])
      expect(l).toContain(k)
    // directives that break bwrap (spec 3.2.2 "넣지 않는 것") must not be set
    for (const k of ['ProtectKernelTunables=', 'ProtectProc=', 'PrivateDevices=', 'PrivateUsers=', 'RestrictNamespaces=', 'ProtectControlGroups=', 'MemoryDenyWriteExecute=', 'SystemCallFilter='])
      for (const n of ['launcher.service.in', 'server.service.in']) expect(fs.readFileSync(path.join(dir, n), 'utf8')).not.toContain('\n' + k)
    // systemd's ProtectHostname filters sethostname: bwrap --hostname (the engine sandbox) fails with EPERM (spike S1)
    expect(l).not.toContain('\nProtectHostname=')
    // the server unit runs the converters' bwrap too: ProtectHostname there breaks its /proc mount
    expect(fs.readFileSync(path.join(dir, 'server.service.in'), 'utf8')).not.toContain('\nProtectHostname=')
    const srv = fs.readFileSync(path.join(dir, 'server.service.in'), 'utf8')
    expect(srv).toContain('MYCEL_SANDBOX_HELPER=@BASE@/root/mycel-sandbox')
    expect(srv).toContain('KillMode=mixed')
    // the memory safety net: a share of the machine's RAM (no placeholder: older renderers draw new templates), no swap,
    // no MemoryHigh (it throttles a leaking server instead of ending it)
    expect(srv).toContain('\nMemoryMax=75%\n')
    expect(srv).toContain('\nMemorySwapMax=0\n')
    expect(srv).not.toContain('\nMemoryHigh=')
    expect([...srv.matchAll(/@([A-Z_]+)@/g)].map((m) => m[1]).every((k) => ['ID', 'SRV', 'BASE', 'PUBKEYS', 'ALLOW_UNSIGNED_ENV'].includes(k!))).toBe(true)
    const aa = read('scripts/linux/apparmor-bwrap.in')
    expect(aa).toMatch(/profile @ID@-bwrap \/usr\/bin\/bwrap flags=\(unconfined\) \{\n\s+userns,/)
  })
})

describe.skipIf(!linux)('installer safe file helpers, Linux (scripts/linux/safe-fs.sh)', () => {
  test('put replaces a planted symlink instead of writing through it', () => {
    const root = path.join(W, 'lput')
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'app'), { recursive: true })
    const victim = path.join(W, 'lvictim-put')
    fs.writeFileSync(victim, 'system file\n')
    fs.symlinkSync(victim, path.join(root, 'app', 'state.json'))
    fs.writeFileSync(path.join(root, 'src'), '{"ok":true}\n')
    const r = linuxHelpers(root, `put "$ROOT/src" ${me.replace(':', ' ')} 640 "$ROOT/app/state.json"`)
    expect(r.code).toBe(0)
    expect(fs.readFileSync(victim, 'utf8')).toBe('system file\n')
    expect(fs.lstatSync(path.join(root, 'app', 'state.json')).isSymbolicLink()).toBe(false)
    expect(fs.readFileSync(path.join(root, 'app', 'state.json'), 'utf8')).toBe('{"ok":true}\n')
    expect(fs.statSync(path.join(root, 'app', 'state.json')).mode & 0o777).toBe(0o640)
  })

  test('put replaces a planted link to a folder (mv -T renames over the link, not into the folder)', () => {
    const root = path.join(W, 'lput-dir')
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'config'), { recursive: true })
    const victimDir = path.join(W, 'lvictim-dir')
    fs.rmSync(victimDir, { recursive: true, force: true })
    fs.mkdirSync(victimDir)
    fs.symlinkSync(victimDir, path.join(root, 'config', 'server.json'))
    fs.writeFileSync(path.join(root, 'src'), 'new\n')
    expect(linuxHelpers(root, `put "$ROOT/src" ${me.replace(':', ' ')} 600 "$ROOT/config/server.json"`).code).toBe(0)
    expect(fs.readdirSync(victimDir)).toEqual([])
    expect(fs.readFileSync(path.join(root, 'config', 'server.json'), 'utf8')).toBe('new\n')
  })

  test('put replaces a planted hard link instead of writing into the linked file', () => {
    const root = path.join(W, 'lput-hard')
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'config'), { recursive: true })
    const victim = path.join(W, 'lvictim-hard')
    fs.writeFileSync(victim, 'system file\n')
    fs.chmodSync(victim, 0o644)
    fs.linkSync(victim, path.join(root, 'config', 'server.json'))
    fs.writeFileSync(path.join(root, 'src'), 'new\n')
    expect(linuxHelpers(root, `put "$ROOT/src" ${me.replace(':', ' ')} 600 "$ROOT/config/server.json"`).code).toBe(0)
    expect(fs.readFileSync(victim, 'utf8')).toBe('system file\n')
    expect(fs.statSync(victim).mode & 0o777).toBe(0o644)
  })

  test('mk and put refuse a symlink anywhere on the way, and paths outside the install folders', () => {
    const root = path.join(W, 'lmk')
    fs.rmSync(root, { recursive: true, force: true })
    fs.mkdirSync(path.join(root, 'app', 'engines'), { recursive: true })
    const outside = path.join(W, 'loutside')
    fs.rmSync(outside, { recursive: true, force: true })
    fs.mkdirSync(outside, { recursive: true })
    fs.chmodSync(outside, 0o755)
    fs.symlinkSync(outside, path.join(root, 'app', 'engines', 'claude'))
    const r = linuxHelpers(root, `mk ${me.replace(':', ' ')} 700 "$ROOT/app/engines/claude/abc123"`)
    expect(r.code).toBe(9)
    expect(r.err).toContain('symbolic link')
    expect(fs.existsSync(path.join(outside, 'abc123'))).toBe(false)
    expect(fs.statSync(outside).mode & 0o777).toBe(0o755)
    // GNU chmod follows a link: mk on the link itself must refuse before chmod
    expect(linuxHelpers(root, `mk ${me.replace(':', ' ')} 700 "$ROOT/app/engines/claude"`).code).toBe(9)
    expect(fs.statSync(outside).mode & 0o777).toBe(0o755)
    fs.writeFileSync(path.join(root, 'src'), 'x')
    expect(linuxHelpers(root, `put "$ROOT/src" ${me.replace(':', ' ')} 600 "$ROOT/app/engines/claude/f"`).code).toBe(9)
    expect(linuxHelpers(root, `mk ${me.replace(':', ' ')} 700 "${outside}/x"`).err).toContain('outside the install folders')
    expect(linuxHelpers(root, `mk ${me.replace(':', ' ')} 700 "$ROOT/app/../../x"`).code).toBe(9)
    expect(linuxHelpers(root, `mk ${me.replace(':', ' ')} 750 "$ROOT/app/versions"`).code).toBe(0)
    expect(fs.statSync(path.join(root, 'app', 'versions')).mode & 0o777).toBe(0o750)
  })
})

describe.skipIf(!linux)('set-claude-token, Linux', () => {
  const base = path.join(W, 'lset-token')
  const secrets = path.join(base, 'secrets')
  const dest = path.join(secrets, 'claude-oauth-token')
  const TOKEN = 'sk-ant-oat01-' + 'a1B2_c3-dE4f'.repeat(8) // 13 + 96 characters, like a real one
  const run = (input: string, ...args: string[]) => {
    const p = Bun.spawnSync(['/bin/bash', path.join(REPO, 'scripts', 'linux', 'set-claude-token.sh'), '--base', base, ...args],
      { env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', MYCEL_SET_TOKEN_TEST: '1' }, stdin: Buffer.from(input), stdout: 'pipe', stderr: 'pipe' })
    return { code: p.exitCode, out: p.stdout.toString(), err: p.stderr.toString() }
  }
  const fresh = () => { fs.rmSync(base, { recursive: true, force: true }); fs.mkdirSync(secrets, { recursive: true }); fs.chmodSync(secrets, 0o700) }

  test('stores a setup-token from stdin as a 600 file; a token wrapped over lines is joined; anything else is refused', () => {
    fresh()
    expect(run('hello world\n').code).not.toBe(0)
    expect(run('sk-ant-api03-' + 'x'.repeat(96) + '\n').code).not.toBe(0) // an API key is not a subscription token
    expect(run(TOKEN.slice(0, 60) + '\n').code).not.toBe(0) // cut short (only the first line of a wrapped paste)
    const argTok = run('', TOKEN)
    expect(argTok.code).not.toBe(0)
    expect(argTok.out + argTok.err).not.toContain(TOKEN)
    expect(fs.existsSync(dest)).toBe(false)
    // a terminal wrapped the token at 40 columns, with CRs and indentation (docs/INSTALL.md known issue 14)
    const wrapped = '  ' + TOKEN.match(/.{1,40}/g)!.join('\r\n   ') + '\r\n\n'
    const r = run(wrapped)
    expect(r.code).toBe(0)
    expect(fs.readFileSync(dest, 'utf8')).toBe(TOKEN + '\n')
    expect(fs.statSync(dest).mode & 0o777).toBe(0o600)
    expect(r.out + r.err).not.toContain(TOKEN)
    expect(fs.readdirSync(base).filter((n) => n.startsWith('.token-tmp'))).toEqual([])
  })

  test('replaces a planted link instead of writing through it; --remove forgets the token', () => {
    fresh()
    const victim = path.join(W, 'lvictim-token')
    fs.writeFileSync(victim, 'someone else\n')
    fs.symlinkSync(victim, dest)
    expect(run(TOKEN + '\n').code).toBe(0)
    expect(fs.readFileSync(victim, 'utf8')).toBe('someone else\n')
    expect(fs.lstatSync(dest).isSymbolicLink()).toBe(false)
    expect(run('', '--remove').code).toBe(0)
    expect(fs.existsSync(dest)).toBe(false)
  })

  test('refuses a secrets folder others can open, or a linked one', () => {
    fresh()
    fs.chmodSync(secrets, 0o755)
    expect(run(TOKEN + '\n').code).not.toBe(0)
    fs.rmSync(secrets, { recursive: true })
    fs.mkdirSync(path.join(base, 'elsewhere'), { mode: 0o700 })
    fs.symlinkSync(path.join(base, 'elsewhere'), secrets)
    expect(run(TOKEN + '\n').code).not.toBe(0)
    expect(fs.readdirSync(path.join(base, 'elsewhere'))).toEqual([])
  })
})
