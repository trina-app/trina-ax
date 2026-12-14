// Builds the local program (docs/decisions/20261201-chrome-standalone-local-mcp.md, 20261202-chrome-local-installer.md)
// into chrome-extension/local/dist/, one executable each (bun --compile: no Node or Bun needed):
//   trina-chrome-darwin-arm64, trina-chrome-darwin-x64    Mac (the setup command; the Mac app's two helpers)
//   trina-chrome-linux-x64, trina-chrome-linux-arm64      Linux (the setup command; the .deb and .rpm)
//   trina-chrome-windows-x64.exe                          Windows (the installer people double-click, once signed)
//   install.sh                                            the setup command's script (Mac, Linux), the sha256 inside
//   SHA256SUMS
// The version is the extension's (EXTENSION_VERSION): the popup of that version downloads the files of the GitHub
// Release chrome-v<version> through https://trina.app/chrome/<version>/<file>. On a Mac each Mac program is signed ad
// hoc (Apple silicon runs nothing unsigned); the release signs them again with the Developer ID (package.ts).
// Run: bun chrome-extension/local/build.ts [--only=darwin-arm64,windows-x64,…]
import { $ } from 'bun'
import { createHash } from 'node:crypto'
import { mkdirSync, readFileSync, rmSync, writeFileSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { EXTENSION_VERSION } from '../build'
import { CHROME_LOCAL_INSTALL_BASE } from '../../shared/src/chrome-local'

const HERE = import.meta.dir
const DIST = join(HERE, 'dist')
const ROOT = join(HERE, '..', '..')
export const TARGETS = {
  'darwin-arm64': 'bun-darwin-arm64',
  'darwin-x64': 'bun-darwin-x64',
  'linux-x64': 'bun-linux-x64',
  'linux-arm64': 'bun-linux-arm64',
  'windows-x64': 'bun-windows-x64',
} as const
export type Target = keyof typeof TARGETS
export const programFile = (t: Target) => `trina-chrome-${t}${t.startsWith('windows') ? '.exe' : ''}`
/** the programs install.sh takes, by system and processor */
export type ScriptSums = Record<'darwin-arm64' | 'darwin-x64' | 'linux-x64' | 'linux-arm64', string>

const sha256 = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex')

/** The Windows exe as a GUI program (PE optional header Subsystem = 2, IMAGE_SUBSYSTEM_WINDOWS_GUI) instead of bun's
 * console program: a double-click (the installer), Settings › Apps' uninstall and Chrome's start of the helper then
 * open no console window, which a console program cannot get rid of from inside (console.ts says why). Chrome (cmd.exe
 * /c with pipes), the AI apps (pipes) and a redirected terminal still get its output; typed in a terminal it attaches to
 * that terminal (console.ts). Done here, on the bytes, for every bun version and build host (bun's own
 * --windows-hide-console works only when compiling on Windows); signing comes after, in its own job.
 * docs/decisions/20261204-win-installer-gui-subsystem.md */
export function windowsGuiSubsystem(exe: Buffer): Buffer {
  if (exe.length < 0x40 || exe.toString('latin1', 0, 2) !== 'MZ') throw new Error('not a Windows program (no MZ)')
  const pe = exe.readUInt32LE(0x3c)
  if (pe + 24 + 70 > exe.length || exe.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a Windows program (no PE header)')
  const magic = exe.readUInt16LE(pe + 24)
  if (magic !== 0x20b && magic !== 0x10b) throw new Error('unknown optional header')
  // Subsystem: offset 68 of the optional header in both PE32 and PE32+
  const at = pe + 24 + 68
  const now = exe.readUInt16LE(at)
  if (now !== 2 && now !== 3) throw new Error(`unexpected subsystem ${now}`)
  const out = Buffer.from(exe)
  out.writeUInt16LE(2, at)
  return out
}

/** The setup's icon: the desktop app's (editions/trina/branding/logo/make.py writes it: 16…128 px BMP with a mask, 256 px
 * PNG, the light tile), so the installer looks like the app's at every size File Explorer draws */
export const SETUP_ICON = join(ROOT, 'desktop', 'build-resources', 'icon.ico')

/** The sizes in an .ico's directory, in order (0 in the byte means 256) */
export function icoSizes(ico: Buffer): number[] {
  if (ico.length < 6 || ico.readUInt16LE(0) !== 0 || ico.readUInt16LE(2) !== 1) throw new Error('not an .ico')
  return Array.from({ length: ico.readUInt16LE(4) }, (_, i) => ico[6 + 16 * i] || 256)
}

/** The exe's icon groups all pointing at the one made from our .ico. `bun build --compile --windows-icon` writes our
 * .ico as a new group with icons 1…n, but bun's own program keeps its named group of one 256 px entry pointing at icon 1,
 * which now holds our 16 px picture. Windows takes the first group, the named one, so File Explorer drew 16 px blown up
 * to "256" (owner, chrome-v0.16.18). Each other group's data entry (offset and size, in the resource directory) is set
 * to ours; nothing moves. Fails when no group lists the .ico's sizes or an entry is not the size of its picture. */
export function windowsIconGroups(exe: Buffer, sizes: number[]): Buffer {
  const out = Buffer.from(exe)
  const pe = out.readUInt32LE(0x3c)
  if (out.toString('latin1', 0, 2) !== 'MZ' || out.toString('latin1', pe, pe + 4) !== 'PE\0\0') throw new Error('not a Windows program')
  const sections = out.readUInt16LE(pe + 6), optSize = out.readUInt16LE(pe + 20), opt = pe + 24
  const dataDirs = opt + (out.readUInt16LE(opt) === 0x20b ? 112 : 96)
  const rsrcRva = out.readUInt32LE(dataDirs + 2 * 8)
  const secs = Array.from({ length: sections }, (_, i) => {
    const s = opt + optSize + 40 * i
    return { va: out.readUInt32LE(s + 12), size: Math.max(out.readUInt32LE(s + 8), out.readUInt32LE(s + 16)), raw: out.readUInt32LE(s + 20) }
  })
  const file = (rva: number) => {
    const s = secs.find((x) => rva >= x.va && rva < x.va + x.size)
    if (!s) throw new Error(`resource address ${rva} is in no section`)
    return rva - s.va + s.raw
  }
  const base = file(rsrcRva)
  /** a resource directory's entries: [name or id, offset of what it points at (from base), is a directory] */
  const entries = (at: number) => {
    const n = out.readUInt16LE(at + 12) + out.readUInt16LE(at + 14)
    return Array.from({ length: n }, (_, i) => {
      const id = out.readUInt32LE(at + 16 + 8 * i), to = out.readUInt32LE(at + 20 + 8 * i)
      return { id, at: base + (to & 0x7fffffff), dir: (to & 0x80000000) !== 0 }
    })
  }
  /** every data entry (IMAGE_RESOURCE_DATA_ENTRY: rva, size) of one resource type, with the name or id above it */
  const dataOf = (type: number) => {
    const t = entries(base).find((e) => e.id === type && e.dir)
    if (!t) return []
    return entries(t.at).flatMap((name) => (name.dir ? entries(name.at) : [name]).map((lang) => ({ id: name.id, entry: lang.at })))
  }
  const read = (entry: number) => out.subarray(file(out.readUInt32LE(entry)), file(out.readUInt32LE(entry)) + out.readUInt32LE(entry + 4))
  const icons = new Map(dataOf(3).map((d) => [d.id, read(d.entry)]))
  const groups = dataOf(14).map((g) => {
    const b = read(g.entry)
    return { ...g, list: Array.from({ length: b.readUInt16LE(4) }, (_, i) => ({ size: b[6 + 14 * i] || 256, icon: b.readUInt16LE(6 + 14 * i + 12) })) }
  })
  const ours = groups.find((g) => g.list.length === sizes.length && g.list.every((e, i) => e.size === sizes[i]))
  if (!ours) throw new Error(`no icon group of the sizes ${sizes.join(', ')} in the exe (groups: ${groups.map((g) => g.list.map((e) => e.size).join('/')).join('; ')})`)
  for (const e of ours.list) {
    const pic = icons.get(e.icon)
    if (!pic) throw new Error(`icon ${e.icon} is missing`)
    const px = pic.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47])) ? pic.readUInt32BE(16) : pic.readInt32LE(4)
    if (px !== e.size) throw new Error(`icon ${e.icon} is ${px} px, its group says ${e.size}`)
  }
  for (const g of groups) {
    if (g === ours) continue
    out.writeUInt32LE(out.readUInt32LE(ours.entry), g.entry)
    out.writeUInt32LE(out.readUInt32LE(ours.entry + 4), g.entry + 4)
  }
  return out
}

export function installScript(version: string, sums: ScriptSums): string {
  return `#!/bin/sh
# Trina AX in Chrome for Claude Code, Codex and Claude: the one-time setup on a Mac or Linux (version ${version}).
# Most people use the installer file the extension offers instead; this is the same, for a terminal.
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
  sum_darwin_arm64="${sums['darwin-arm64']}"
  sum_darwin_x64="${sums['darwin-x64']}"
  sum_linux_x64="${sums['linux-x64']}"
  sum_linux_arm64="${sums['linux-arm64']}"
  case "$(uname -s)" in
    Darwin)
      os="darwin"
      arch="x64"
      if [ "$(uname -m)" = "arm64" ] || [ "$(sysctl -n hw.optional.arm64 2>/dev/null || echo 0)" = "1" ]; then arch="arm64"; fi
      if [ "$arch" = "arm64" ]; then want="$sum_darwin_arm64"; else want="$sum_darwin_x64"; fi ;;
    Linux)
      os="linux"
      case "$(uname -m)" in
        x86_64|amd64) arch="x64"; want="$sum_linux_x64" ;;
        aarch64|arm64) arch="arm64"; want="$sum_linux_arm64" ;;
        *) echo "This computer's processor ($(uname -m)) is not supported yet."; exit 1 ;;
      esac ;;
    *)
      echo "This command is for a Mac or Linux. On Windows, download the installer from the extension's window."
      exit 1 ;;
  esac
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
    cp "$TRINA_CHROME_FROM/trina-chrome-$os-$arch" "$tmp"
  elif ! curl -fsSL --proto '=https' --retry 3 "$base/trina-chrome-$os-$arch" -o "$tmp"; then
    echo "! The download did not work. Check your internet connection and run the same command again."
    exit 1
  fi
  if command -v sha256sum > /dev/null 2>&1; then got="$(sha256sum "$tmp" | cut -d ' ' -f 1)"; else got="$(shasum -a 256 "$tmp" | cut -d ' ' -f 1)"; fi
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
  const only = process.argv.find((a) => a.startsWith('--only='))?.split('=')[1]?.split(',')
  rmSync(DIST, { recursive: true, force: true })
  mkdirSync(DIST, { recursive: true })
  const sums = {} as Record<Target, string>
  for (const [t, target] of Object.entries(TARGETS) as [Target, string][]) {
    if (only && !only.includes(t)) continue
    const out = join(DIST, programFile(t))
    const define = ['--define', `__LOCAL_VERSION__=${JSON.stringify(EXTENSION_VERSION)}`]
    // Windows: the installer's icon and the words Windows shows in its file properties and in SmartScreen (bun takes
    // these only when it compiles on Windows: the release builds the exe on a Windows runner)
    const win = t.startsWith('windows') && process.platform === 'win32'
      ? ['--windows-icon', SETUP_ICON, '--windows-title', 'Trina AX for Chrome', '--windows-publisher', 'Trina Inc.', '--windows-version', `${EXTENSION_VERSION}.0`, '--windows-description', 'Trina AX for Claude Code and Codex: setup and connector', '--windows-copyright', 'Trina Inc.']
      : []
    await $`bun build --compile --minify --target=${target} ${define} ${win} ${join(HERE, 'src', 'main.ts')} --outfile ${out}`.quiet()
    if (t.startsWith('darwin') && process.platform === 'darwin' && existsSync('/usr/bin/codesign')) await $`/usr/bin/codesign --force --sign - ${out}`.quiet()
    if (t.startsWith('windows')) writeFileSync(out, windowsGuiSubsystem(readFileSync(out)))
    if (win.length) writeFileSync(out, windowsIconGroups(readFileSync(out), icoSizes(readFileSync(SETUP_ICON))))
    if (!t.startsWith('windows')) chmodSync(out, 0o755)
    sums[t] = sha256(out)
  }
  writeFileSync(join(DIST, 'install.sh'), installScript(EXTENSION_VERSION, { 'darwin-arm64': sums['darwin-arm64'] ?? '', 'darwin-x64': sums['darwin-x64'] ?? '', 'linux-x64': sums['linux-x64'] ?? '', 'linux-arm64': sums['linux-arm64'] ?? '' }), { mode: 0o755 })
  writeFileSync(join(DIST, 'SHA256SUMS'), Object.entries(sums).map(([t, s]) => `${s}  ${programFile(t as Target)}\n`).join('') + `${sha256(join(DIST, 'install.sh'))}  install.sh\n`)
  console.log(`built ${DIST} (version ${EXTENSION_VERSION})`)
}

if (import.meta.main) await build()
