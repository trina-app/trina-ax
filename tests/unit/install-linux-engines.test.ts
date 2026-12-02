// The installer's engine sources (docs/decisions/20261203-engines-follow-kit.md): the engines' official addresses only
// (the same rule as native/cmd/mycel-ctl engines.go engineURLAllowed), and the host's read-only cache holding the
// lock's download as published (<cache>/<name>/<lock sha12>/<the URL's file name>; Codex: the .tar.gz, which the lock's
// sha256 is of). Before, from_cache compared a cached Codex program with the archive's sha256, so Codex never came from
// the cache. These tests run the two functions with bash; sha256sum and stat -c are shimmed where they are missing.
import { describe, expect, test } from 'bun:test'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const REPO = path.resolve(import.meta.dir, '../..')
const SCRIPT = fs.readFileSync(path.join(REPO, 'scripts', 'install-linux.sh'), 'utf8')
const fn = (name: string) => {
  const m = SCRIPT.match(new RegExp(`^${name}\\(\\) \\{[^\\n]*\\n[\\s\\S]*?^\\}\\n`, 'm'))
  expect(m).not.toBeNull()
  return m![0]
}
const SHIMS = `command -v sha256sum >/dev/null || sha256sum() { shasum -a 256 "$@"; }
stat() { if [ "$1" = -c ]; then wc -c < "$3" | tr -d ' '; else command stat "$@"; fi; }
die() { echo "DIE $*"; exit 3; }
`
const run = (body: string, env: Record<string, string> = {}) =>
  spawnSync('bash', ['-c', SHIMS + fn('engine_url_ok') + fn('from_cache') + body], { encoding: 'utf8', env: { ...process.env, ...env } })

describe('install-linux.sh engine sources', () => {
  test('only the engines\' official addresses', () => {
    for (const ok of ['https://downloads.claude.ai/claude-code-releases/2.1.333/linux-x64/claude',
      'https://github.com/openai/codex/releases/download/rust-v0.163.0/codex-x86_64-unknown-linux-musl.tar.gz']) {
      expect(run(`engine_url_ok '${ok}' && echo yes`).stdout.trim()).toBe('yes')
    }
    for (const bad of ['http://downloads.claude.ai/claude-code-releases/x', 'https://evil.example/claude', 'https://downloads.claude.ai.evil.example/claude-code-releases/x',
      'https://github.com/someone/codex/releases/x', 'https://github.com/openai/codex/releases/../../x', 'https://downloads.claude.ai/claude-code-releases/x?token=1']) {
      expect(run(`engine_url_ok '${bad}' && echo yes || echo no`).stdout.trim()).toBe('no')
    }
  })

  test('the cache gives the lock\'s download as published, checked against the lock\'s sha256 and size', () => {
    const d = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-engine-cache-'))
    try {
      const tgz = Buffer.from('a codex release archive')
      const sha = createHash('sha256').update(tgz).digest('hex')
      const url = 'https://github.com/openai/codex/releases/download/rust-v0.172.0/codex-aarch64-unknown-linux-musl.tar.gz'
      fs.mkdirSync(path.join(d, 'codex', sha.slice(0, 12)), { recursive: true })
      fs.writeFileSync(path.join(d, 'codex', sha.slice(0, 12), 'codex-aarch64-unknown-linux-musl.tar.gz'), tgz)
      const out = path.join(d, 'out.tar.gz')
      const r = run(`ENGINE_CACHE='${d}'; from_cache codex ${sha} ${tgz.length} '${url}' '${out}' && echo taken || echo not`)
      expect(r.stdout.trim()).toBe('taken')
      expect(fs.readFileSync(out)).toEqual(tgz)
      fs.rmSync(out)
      // the wrong size, the wrong hash, a link, or an address that is not an engine's: not taken
      expect(run(`ENGINE_CACHE='${d}'; from_cache codex ${sha} ${tgz.length + 1} '${url}' '${out}' && echo taken || echo not`).stdout.trim()).toBe('not')
      expect(fs.existsSync(out)).toBe(false)
      expect(run(`ENGINE_CACHE='${d}'; from_cache codex ${'0'.repeat(64)} ${tgz.length} '${url}' '${out}' && echo taken || echo not`).stdout.trim()).toBe('not')
      expect(run(`ENGINE_CACHE='${d}'; from_cache codex ${sha} ${tgz.length} 'https://evil.example/codex-aarch64-unknown-linux-musl.tar.gz' '${out}' && echo taken || echo not`).stdout.trim()).toBe('not')
      // the program under the name "codex" (the old layout's guess) is not the lock's file
      fs.writeFileSync(path.join(d, 'codex', sha.slice(0, 12), 'codex'), 'program')
      expect(run(`ENGINE_CACHE='${d}'; from_cache codex ${sha} ${tgz.length} 'https://github.com/openai/codex/releases/download/x/codex' '${out}' && echo taken || echo not`).stdout.trim()).toBe('not')
    } finally { fs.rmSync(d, { recursive: true, force: true }) }
  })

  test('the installer writes root/engines.json and installs root\'s copies of the pins', () => {
    expect(SCRIPT).toContain('for f in engines.lock.json codex.model_catalog.json; do [ ! -f "$KROOT/$f" ] || rootfile 644 "$f"; done')
    expect(SCRIPT).toContain('install -o root -g root -m 644 "$ITMP/engines.json" "$BASE/root/engines.json"')
    // an engine from a file is the person's own (source file); a download is the pin's (source lock)
    expect(SCRIPT).toMatch(/if \[ -n "\$src" \]; then ENG_REC\+="\$name\|\$\{got:-\}\|\$sha\|\|file"/)
    expect(SCRIPT).toContain('|$(lockget "$name" sha256)|lock"')
    // the installer set the links: a switch mycel-ctl left unsettled must not put them back
    expect(SCRIPT).toContain('delete j.switch')
  })
})
