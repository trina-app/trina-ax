// Running git in a folder the app does not trust (a linked folder, the repository around it): one module for the folder
// panel's Git summary (main/git-summary.ts) and Local Claude Code's checkpoints (common/checkpoints.ts).
// - git by its absolute path from PATH's absolute entries outside the folder and its repository (Windows would run a
//   git.exe from the working folder first);
// - none of the app's GIT_* variables (GIT_DIR, GIT_INDEX_FILE, GIT_CONFIG_*: they would point it elsewhere or add
//   config); no system config, prompts, optional locks or lazy fetches;
// - command-line config ahead of the repository's own (command-line config wins), so nothing the repository names runs:
//   hooks, fsmonitor, the untracked cache, external diff, transports, credential helpers, submodules; and every filter
//   driver the config names emptied (`filter.<name>.clean=` etc.: an empty command is no filter, checked on git 2.50),
//   so a clean or smudge program (LFS included) never runs and files are taken as they are on disk.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import { delimiter as pathDelimiter, isAbsolute, join, sep } from 'node:path'

const under = (a: string, b: string) => a === b || a.startsWith(b.endsWith(sep) ? b : b + sep)
const real = (p: string): string | null => { try { return fs.realpathSync(p) } catch { return null } }

/** The git program by its absolute path: the first `git` (Windows: `git.exe`) in PATH's absolute entries, never one in
 * the working folder or under any of `untrusted`. Null: none. */
export function resolveGit(env: NodeJS.ProcessEnv, untrusted: readonly string[], platform: NodeJS.Platform = process.platform): string | null {
  const win = platform === 'win32'
  const pathVar = win ? Object.entries(env).find(([k]) => k.toUpperCase() === 'PATH')?.[1] : env.PATH
  const delim = win ? ';' : platform === process.platform ? pathDelimiter : ':'
  const name = win ? 'git.exe' : 'git'
  const bad = untrusted.map((u) => real(u) ?? u)
  for (const raw of (pathVar ?? '').split(delim)) {
    const dir = raw.trim().replace(/^"(.*)"$/, '$1')
    // an empty or relative entry means the working folder: never
    if (!dir || !isAbsolute(dir)) continue
    const r = real(dir)
    if (!r || bad.some((u) => under(r, u) || under(dir, u))) continue
    const file = join(r, name)
    try {
      const st = fs.statSync(file)
      if (st.isFile() && (win || (st.mode & 0o111) !== 0)) return file
    } catch { /* not here */ }
  }
  return null
}

/** The environment for git: the app's without any GIT_* variable, then ours. */
export function safeGitEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(env)) if (!/^GIT_/i.test(k)) out[k] = v
  return { ...out, GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_NOSYSTEM: '1', GIT_NO_LAZY_FETCH: '1', GIT_PAGER: 'cat', LC_ALL: 'C' }
}

/** Config given on every command, ahead of the repository's own: nothing it names runs. */
export function safeGitConfig(platform: NodeJS.Platform = process.platform): string[] {
  return [
    '-c', `core.hooksPath=${platform === 'win32' ? 'NUL' : '/dev/null'}`,
    '-c', 'core.fsmonitor=false',
    '-c', 'core.untrackedCache=false',
    '-c', 'core.quotepath=false',
    '-c', 'core.pager=cat',
    '-c', 'diff.external=',
    '-c', 'protocol.allow=never',
    '-c', 'credential.helper=',
    '-c', 'submodule.recurse=false',
    '-c', 'commit.gpgsign=false',
  ]
}

/** `git config --list --name-only -z` output → the config naming each filter driver emptied (`-c filter.<name>.clean=`
 * and its smudge, process and required): files are read and written as they are, no program runs. */
export function filterOverrides(configNames: string): string[] | null {
  const names = new Set<string>()
  for (const k of configNames.split('\0')) {
    const m = /^filter\.(.+)\.[^.]+$/i.exec(k.trim())
    if (!m) continue
    // a name that cannot be given back on the command line: not emptied, so the caller does not run git there (null)
    if (!/^[\w.@+-]{1,100}$/.test(m[1]!)) return null
    names.add(m[1]!)
  }
  return [...names].flatMap((n) => ['-c', `filter.${n}.clean=`, '-c', `filter.${n}.smudge=`, '-c', `filter.${n}.process=`, '-c', `filter.${n}.required=false`])
}

/** a config key from the repository's own config that would run a program while status or diff read files */
export function runsProgram(key: string): boolean {
  const k = key.toLowerCase()
  return /^filter\..+\.(clean|smudge|process)$/.test(k) || /^diff\..+\.(command|textconv)$/.test(k) || /^include(if\..+)?\.path$/.test(k)
}

/** A Mac's /usr/bin/git without the command line tools asks to install them: `xcode-select -p` only prints a path. */
let macTools: { at: number; yes: Promise<boolean> } | undefined
export function macHasGit(): Promise<boolean> {
  if (!macTools || Date.now() - macTools.at > 60_000) {
    macTools = { at: Date.now(), yes: new Promise((resolve) => execFile('/usr/bin/xcode-select', ['-p'], { timeout: 1500, env: {} }, (err) => resolve(!err))) }
  }
  return macTools.yes
}
