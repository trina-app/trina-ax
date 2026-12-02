// Builds the local program (docs/decisions/20261201-chrome-standalone-local-mcp.md) into chrome-extension/local/dist/:
//   trina-chrome-darwin-arm64, trina-chrome-darwin-x64   one executable each (bun --compile: no Node or Bun needed)
//   install.sh                                         the setup command's script, with both programs' sha256 inside
//   SHA256SUMS
// The version is the extension's (EXTENSION_VERSION): the popup of that version shows
// `curl -fsSL https://trina.app/chrome/<version>/install.sh | sh`, which the GitHub Release chrome-v<version> serves.
// On a Mac each program is signed ad hoc (Apple silicon runs nothing unsigned); a Developer ID signature, when the
// release has one, replaces it. Run: bun chrome-extension/local/build.ts [--only=arm64|x64]
import { $ } from 'bun'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { EXTENSION_VERSION } from '../build'
import { CHROME_LOCAL_INSTALL_BASE } from '../../shared/src/chrome-local'

const HERE = import.meta.dir
const DIST = join(HERE, 'dist')
export const TARGETS = { arm64: 'bun-darwin-arm64', x64: 'bun-darwin-x64' } as const

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

/** The setup script: everything in one function called on its last line (a download cut short runs nothing). It takes
 * the program for this Mac from the same release, checks its sha256, puts it in ~/.trina-chrome/bin and runs its
 * install. `TRINA_CHROME_FROM` (a folder) takes the programs from there instead: tests and a release check. */
export function installScript(version: string, sums: Record<keyof typeof TARGETS, string>): string {
  return `#!/bin/sh
# Trina AX in Chrome for Claude Code, Codex and Claude: the one-time setup on a Mac (version ${version}).
# What it does: puts one program in ~/.trina-chrome (checked by its sha256 below), registers it with your browsers
# and adds it to Claude Code, Codex and the Claude desktop app when they are there. No sudo; only your own files.
# Each step names the settings file it changed. Codex's is in $CODEX_HOME when that is set, Claude Code's in
# $CLAUDE_CONFIG_DIR when that is set.
# Only some apps: add  -s -- --only claude  (or codex, claude-desktop; several with commas) after "sh".
# It ends with an error (exit 1) when no Chrome, Edge or Brave with the extension is found: install them and run it again.
# Undo: ~/.trina-chrome/bin/trina-chrome uninstall
set -eu

trina_chrome_setup() {
  version="${version}"
  base="${CHROME_LOCAL_INSTALL_BASE}/$version"
  sum_arm64="${sums.arm64}"
  sum_x64="${sums.x64}"
  if [ "$(uname -s)" != "Darwin" ]; then
    echo "This setup is for a Mac for now. Windows and Linux are coming soon."
    exit 1
  fi
  arch="x64"
  if [ "$(uname -m)" = "arm64" ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then arch="arm64"; fi
  if [ "$arch" = "arm64" ]; then want="$sum_arm64"; else want="$sum_x64"; fi
  dir="$HOME/.trina-chrome"
  if [ -L "$dir" ] || [ -L "$dir/bin" ]; then
    echo "! $dir is a link to somewhere else, so nothing was installed. Remove it and run the same command again."
    exit 1
  fi
  mkdir -p "$dir/bin"
  chmod 700 "$dir"
  tmp="$(mktemp "$dir/bin/.download.XXXXXX")"
  trap 'rm -f "$tmp"' EXIT
  echo "Setting up Trina AX in Chrome $version for Claude Code, Codex and Claude…"
  if [ -n "\${TRINA_CHROME_FROM:-}" ]; then
    cp "$TRINA_CHROME_FROM/trina-chrome-darwin-$arch" "$tmp"
  elif ! curl -fsSL --proto '=https' --retry 3 "$base/trina-chrome-darwin-$arch" -o "$tmp"; then
    echo "! The download did not work. Check your internet connection and run the same command again."
    exit 1
  fi
  got="$(shasum -a 256 "$tmp" | cut -d ' ' -f 1)"
  if [ "$got" != "$want" ]; then
    echo "! The downloaded program did not match its checksum, so nothing was installed. Run the same command again."
    exit 1
  fi
  echo "✓ Program checked (sha256 $got)"
  chmod 755 "$tmp"
  mv -f "$tmp" "$dir/bin/trina-chrome"
  trap - EXIT
  "$dir/bin/trina-chrome" install "$@"
}

trina_chrome_setup "$@"
`
}

async function build() {
  const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1]
  rmSync(DIST, { recursive: true, force: true })
  mkdirSync(DIST, { recursive: true })
  const sums = {} as Record<keyof typeof TARGETS, string>
  for (const [arch, target] of Object.entries(TARGETS) as [keyof typeof TARGETS, string][]) {
    const out = join(DIST, `trina-chrome-darwin-${arch}`)
    if (only && only !== arch) continue
    await $`bun build --compile --minify --target=${target} --define __LOCAL_VERSION__=${JSON.stringify(EXTENSION_VERSION)} ${join(HERE, 'src', 'main.ts')} --outfile ${out}`.quiet()
    if (process.platform === 'darwin' && existsSync('/usr/bin/codesign')) await $`/usr/bin/codesign --force --sign - ${out}`.quiet()
    chmodSync(out, 0o755)
    sums[arch] = sha256(out)
  }
  writeFileSync(join(DIST, 'install.sh'), installScript(EXTENSION_VERSION, { arm64: sums.arm64 ?? '', x64: sums.x64 ?? '' }), { mode: 0o755 })
  writeFileSync(join(DIST, 'SHA256SUMS'), Object.entries(sums).map(([a, s]) => `${s}  trina-chrome-darwin-${a}\n`).join('') + `${sha256(join(DIST, 'install.sh'))}  install.sh\n`)
  console.log(`built ${DIST} (version ${EXTENSION_VERSION})`)
}

if (import.meta.main) await build()
