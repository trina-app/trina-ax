// Auto mode for the AI's commands, the desktop's side (docs/decisions/20261206-terminal-auto-mode.md; plan
// docs/AGENTS/plan/20261206-0947-terminal-auto-mode.md, Decisions 3). The team server's engine reviews each run (Claude
// Code's own auto mode) and sends a run it let through with a verdict; this app decides what runs on this computer. One
// order, the same on Mac, Windows and Linux:
//   1. the guard (terminal-guard.ts): refused;
//   2. the person's rules and the read-only set (terminal-rules.ts decide): run. In 자동 only EXACT rules count here
//      (exactOnly: every ` *` rule goes to the review, owner 2026-12-06); received code overrides this step as today;
//   3. the floors (autoFloor): always the run card, even with an "allowed" verdict, forged or not;
//   4. the verdict: runs with no click only while this computer's own mode is 자동 (verdictRuns);
//   5. the run card, as today.
// The floors are deterministic and hold against a forged verdict from a team server that was broken into (the accepted
// risk of the decision file). Pure functions: main/terminal.ts calls them; tests/unit/e-terminal-auto.test.ts.
import { posix, win32 } from 'node:path'
import { cdTargets, homeOrAbove, tokenize, type TermRule, type TermShell } from './terminal-rules'
import { psLine } from './terminal-rules-ps'

/** this computer's own mode for the AI's commands (매번 묻기, 자동), per team and person in terminal.json; only the app's
 * own views turn 자동 on (the mode sheet, the first-run card: after the pane's removal) */
export type TermAutoMode = 'ask' | 'auto'

/** Why a run is asked even with a verdict */
export type AutoFloor =
  | 'no-folder' // the chat has no folder (the home folder or above): the folder question first
  | 'leaves-folder' // a word that leaves the folder: ~, $HOME, .., an absolute path outside, a cd out
  | 'home-walk' // a program that walks the whole home folder (find ~, ls -R ~, du ~, rg … ~, Get-ChildItem ~ -Recurse)
  | 'critical-remove' // removing the folder itself, a folder above it, the home folder, a disk root, or all of it (rm -rf *)
  | 'form' // a line this app cannot read for certain

/** In 자동 the person's ` *` rules do not count (the review decides those lines); exact rules stay and resolve first. */
export function exactOnly(rules: readonly TermRule[]): TermRule[] {
  return rules.filter((r) => !r.pattern.includes('*'))
}

/** programs that walk a tree: with the home folder (or above) as a word, the whole home folder */
const WALKERS = new Set(['find', 'ls', 'du', 'tree', 'rg', 'grep', 'egrep', 'ag', 'fd', 'locate', 'mdfind', 'rsync', 'tar', 'zip', 'cp', 'get-childitem', 'gci', 'dir', 'select-string'])
/** programs that remove */
const REMOVERS = new Set(['rm', 'rmdir', 'unlink', 'trash', 'shred', 'remove-item', 'ri', 'del', 'erase', 'rd'])
/** a program by its own path in these places is a system program, not a path the run leaves to */
const SYSTEM_BINS = ['/bin/', '/usr/bin/', '/usr/local/bin/', '/opt/homebrew/bin/', '/usr/sbin/', '/sbin/']
/** words that are a device the run may write to (a discard) */
const DEVICES = new Set(['/dev/null', '/dev/stdout', '/dev/stderr', '/dev/stdin'])

const base = (w: string) => w.split(/[\\/]/).pop()!.replace(/\.exe$/i, '').toLowerCase()

/** The value part of an option word (`--out=../x` → `../x`); the word itself otherwise */
const valueOf = (w: string) => {
  const m = /^--?[A-Za-z][\w-]*=(.*)$/.exec(w)
  return m ? m[1]! : w
}

/**
 * The floor of one line in `folder` (the run's real start folder), or null: none. POSIX lines through the rules' own
 * tokenizer (every word, redirect targets included; `cd` targets followed), PowerShell lines through its reader; a line
 * either cannot read is 'form'. A path that does not resolve for certain counts as leaving.
 */
export function autoFloor(command: string, folder: string, home: string, shell: TermShell, platform: NodeJS.Platform = process.platform): AutoFloor | null {
  const win = platform === 'win32'
  const P = win ? win32 : posix
  const inside = (abs: string, root: string) => {
    const a = win ? abs.toLowerCase() : abs
    const r = win ? root.toLowerCase() : root
    return a === r || a.startsWith(r.endsWith(P.sep) ? r : r + P.sep)
  }
  if (folder === home || homeOrAbove(folder, home) || (win && inside(home, folder))) return 'no-folder'
  // the words of each command, as one list per command (program first)
  let commands: string[][]
  let cwds: (string | null)[] = []
  if (shell === 'powershell') {
    const st = psLine(command)
    if (!st) return 'form'
    commands = st.flatMap((pipe) => pipe.map((words) => words.map((w) => w.value)))
  } else {
    const toks = tokenize(command)
    if (!toks) return 'form'
    commands = [[]]
    for (const t of toks) {
      if (t.t === 'w') commands[commands.length - 1]!.push(t.w.value)
      else if (t.t === 'op') commands.push([])
      // a redirect's target is the next word: kept with the command it belongs to
    }
    commands = commands.filter((c) => c.length)
    // the folders the line moves to: each must stay inside; one this cannot tell is leaving
    const cds = cdTargets(command, folder, home)
    if (cds === null) return 'leaves-folder'
    if (cds.some((d) => !inside(P.resolve(d), folder))) return 'leaves-folder'
    cwds = cds
  }
  // (a cd inside the folder moves where the later relative words point; the first word that leaves wins either way)
  let cwd = folder
  let cdAt = 0
  for (const words of commands) {
    const prog = base(words[0] ?? '')
    if (/^(cd|pushd|chdir|set-location|sl|push-location)$/.test(prog) && cwds[cdAt]) cwd = P.resolve(cwds[cdAt++]!)
    let walksHome = false
    let removesCritical = false
    for (let i = 0; i < words.length; i++) {
      const raw = words[i]!
      // the home folder by any name: ~, ~/x, $HOME, ${HOME}, $env:USERPROFILE, %USERPROFILE%
      if (/^~/.test(raw) || /\$\{?HOME\}?|\$env:(USERPROFILE|HOMEDRIVE|HOMEPATH|HOME)\b|%USERPROFILE%|%HOMEPATH%/i.test(raw)) {
        if (WALKERS.has(prog) && (raw === '~' || raw === '~/' || /^\$\{?HOME\}?\/?$/.test(raw) || /^\$env:USERPROFILE\\?$/i.test(raw))) walksHome = true
        if (REMOVERS.has(prog)) removesCritical = true
        if (!walksHome && !removesCritical) return 'leaves-folder'
        continue
      }
      if (raw.includes('://')) continue
      const v = valueOf(raw)
      if (i === 0 && SYSTEM_BINS.some((b) => v.startsWith(b))) continue
      if (DEVICES.has(v) || (win && /^\$null$/i.test(v))) continue
      const absolute = P.isAbsolute(v) || (win && /^[A-Za-z]:/.test(v))
      const dots = v.split(/[\\/]/).includes('..')
      if (!absolute && !dots) {
        // all of the folder: `rm -rf *`, `rm -rf .`, `rm -rf ./`
        if (REMOVERS.has(prog) && i > 0 && /^(\*|\.\*|\.|\.\/|\.\\|\.\/\*|\*\.\*)$/.test(v) && cwd === folder) removesCritical = true
        continue
      }
      const abs = P.resolve(cwd, v)
      if (REMOVERS.has(prog) && i > 0 && (abs === P.parse(abs).root || inside(folder, abs))) { removesCritical = true; continue }
      if (WALKERS.has(prog) && i > 0 && inside(home, abs)) { walksHome = true; continue }
      if (!inside(abs, folder)) return 'leaves-folder'
      if (REMOVERS.has(prog) && i > 0 && abs === folder) removesCritical = true
    }
    if (removesCritical) return 'critical-remove'
    if (walksHome) return 'home-walk'
  }
  return null
}

/** Step 4: does an "allowed" verdict run with no click? Only in this computer's own 자동, with no floor, no received
 * code, no pull-then-run line, and a call that names its person. Anything missing: the run card. */
export function verdictRuns(o: { mode: TermAutoMode; verdict: boolean; floor: AutoFloor | null; pulled: boolean; gitLine: boolean; unchecked: boolean }): boolean {
  return o.mode === 'auto' && o.verdict && o.floor === null && !o.pulled && !o.gitLine && !o.unchecked
}

/**
 * The remotes of a repository's .git/config text, for the review's environment lines: each `url` of a `[remote "…"]`
 * section, with any user and password of an http(s) address taken out (a token can sit there), at most 10. Read as
 * text, never by running git.
 */
export function remotesOf(config: string): string[] {
  const out: string[] = []
  let inRemote = false
  for (const line of config.split(/\r?\n/)) {
    const sec = /^\s*\[([^\]]+)\]\s*$/.exec(line)
    if (sec) { inRemote = /^remote\s+"[^"]*"$/.test(sec[1]!.trim()); continue }
    if (!inRemote) continue
    const m = /^\s*url\s*=\s*(.+?)\s*$/.exec(line)
    if (!m) continue
    let url = m[1]!.replace(/^"(.*)"$/, '$1')
    url = url.replace(/^(https?:\/\/)[^/@\s]*@/i, '$1')
    if (url && !/\s/.test(url) && !out.includes(url)) out.push(url)
    if (out.length >= 10) break
  }
  return out
}

/** Why a terminal_write is refused before any question (outside the folder, a link, a name the sync never writes), or
 * null. `rel` is relative to the chat's folder. */
export function writeRefused(rel: string, folder: string, home: string, platform: NodeJS.Platform = process.platform): string | null {
  const P = platform === 'win32' ? win32 : posix
  if (folder === home || homeOrAbove(folder, home)) return 'this chat has no folder on the computer, only the home folder'
  if (!rel || rel.length > 1000 || /[\u0000-\u001f\u007f]/.test(rel)) return 'not a file name'
  if (P.isAbsolute(rel) || (platform === 'win32' && /^[A-Za-z]:/.test(rel)) || rel.startsWith('~')) return 'the path must be relative to the chat\'s folder'
  const parts = rel.split(/[\\/]/)
  if (parts.some((p) => p === '..' || p === '')) return 'the path leaves the chat\'s folder'
  if (parts.some((p) => p === '.git' || p === 'node_modules')) return 'files inside .git and node_modules are not written'
  return null
}
