// The AI's own tabs on macOS and Linux start the person's shell with their startup files (their PATH, their tools), but
// never their interactive prompt: a git-aware prompt (oh-my-zsh, powerlevel10k, bash's __git_ps1, direnv, nvm's cd hook)
// runs `git status` in the folder before every line, which would start the repository's filters with no click (third
// review of #1035). Claude Code, the floor, runs commands from a snapshot of the shell's environment and never runs a
// prompt. docs/decisions/20261203-terminal-git-sealed-reads.md.
//
// zsh: ZDOTDIR points at a folder of ours whose .zshenv, .zprofile, .zshrc and .zlogin source the person's own (from
// their ZDOTDIR or home, following a ZDOTDIR their .zshenv sets), and the last one then drops every hook and sets a plain
// prompt. bash: an rcfile that reads what a login bash reads (/etc/profile, then the first of .bash_profile,
// .bash_login, .profile), then the same. The shell starts in an empty folder of ours, so whatever the startup files run
// runs there. After that a per-tab seal script goes into the project folder and, for a run with no click, removes
// every GIT_* variable the startup files set and puts the sealed git config back (terminal-rules.ts gitSealedBase,
// gitSeal), and keeps only absolute PATH entries outside the folder. Other shells cannot be wrapped this way: a line
// there is never run with no click (main/terminal.ts).
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export type AiShell = 'zsh' | 'bash' | null

/** the shell a path names, when the AI's tab can start it with a plain prompt */
export function aiShellKind(argv0: string): AiShell {
  const base = (argv0.split('/').pop() || '').toLowerCase()
  return base === 'zsh' ? 'zsh' : base === 'bash' ? 'bash' : null
}

/** a value in single quotes for sh, zsh and bash */
const q = (v: string) => `'${v.replace(/'/g, `'\\''`)}'`

/** what both shells do last: no hook of any kind, a plain prompt, then the tab's seal script */
const ZSH_PLAIN = `precmd_functions=() preexec_functions=() chpwd_functions=() periodic_functions=() zshaddhistory_functions=() zshexit_functions=()
builtin unfunction precmd preexec chpwd periodic zshexit TRAPALRM TRAPDEBUG 2>/dev/null
builtin zle -D zle-line-init zle-line-finish zle-line-pre-redraw zle-keymap-select zle-history-line-set zle-isearch-update zle-isearch-exit 2>/dev/null
builtin unsetopt prompt_subst
PROMPT='%~ %# ' PS1='%~ %# ' RPROMPT='' RPS1='' PROMPT2='> ' PS2='> '
builtin unset TMOUT
[[ -n "$MYCEL_AI_SEAL" && -r "$MYCEL_AI_SEAL" ]] && builtin source "$MYCEL_AI_SEAL"
builtin unset MYCEL_AI_SEAL _mycel_zd _mycel_wrap
`

/** One of zsh's startup files in our ZDOTDIR: the person's own file of that name, read with their ZDOTDIR set. */
function zshStep(name: string, last: boolean): string {
  const head = name === '.zshenv'
    ? `_mycel_zd="\${MYCEL_AI_ZDOTDIR:-$HOME}"\nbuiltin unset MYCEL_AI_ZDOTDIR\n_mycel_wrap="$ZDOTDIR"\n`
    : ''
  return `# Team AX: the AI tab's zsh (desktop/src/common/terminal-ai-shell.ts)
${head}ZDOTDIR="$_mycel_zd"
[[ -r "$ZDOTDIR/${name}" ]] && builtin source "$ZDOTDIR/${name}"
_mycel_zd="\${ZDOTDIR:-$HOME}"
${last ? `ZDOTDIR="$_mycel_zd"\n${ZSH_PLAIN}` : 'ZDOTDIR="$_mycel_wrap"\n'}`
}

const BASH_RC = `# Team AX: the AI tab's bash (desktop/src/common/terminal-ai-shell.ts): what a login bash reads, then a plain prompt
if [ -r /etc/profile ]; then . /etc/profile; fi
if [ -r "$HOME/.bash_profile" ]; then . "$HOME/.bash_profile"
elif [ -r "$HOME/.bash_login" ]; then . "$HOME/.bash_login"
elif [ -r "$HOME/.profile" ]; then . "$HOME/.profile"; fi
builtin unset PROMPT_COMMAND
builtin trap - DEBUG
PS1='\\w \\$ '; PS0=''; PS2='> '
builtin unset TMOUT
if [ -n "$MYCEL_AI_SEAL" ] && [ -r "$MYCEL_AI_SEAL" ]; then . "$MYCEL_AI_SEAL"; fi
builtin unset MYCEL_AI_SEAL
`

/** the static files of the wrapper folder */
export function aiShellFiles(): Record<string, string> {
  return {
    'zsh/.zshenv': zshStep('.zshenv', false),
    'zsh/.zprofile': zshStep('.zprofile', false),
    'zsh/.zshrc': zshStep('.zshrc', false),
    'zsh/.zlogin': zshStep('.zlogin', true),
    'bashrc': BASH_RC,
  }
}

/** The seal script of one tab, in the tab's shell, with builtins only (a program the PATH finds could be the folder's):
 * PATH keeps absolute entries outside `folder`; with `noClick`, every GIT_* variable goes and `git` (the sealed config,
 * the variables of gitSealedBase) is set again. */
export function aiSealScript(shell: 'zsh' | 'bash', folder: string, git: Record<string, string> | null): string {
  const f = q(folder)
  // the shell started in an empty folder of ours (its startup files ran there, not in the project: a DEBUG trap or a
  // plugin that runs git at startup reads nothing of it); now, with every hook gone, into the folder
  const lines: string[] = [`builtin cd -- ${f} || builtin exit 1`]
  if (shell === 'zsh') {
    lines.push(`path=(\${(M)path:#/*})`, `path=(\${path:#${folder.replace(/[^A-Za-z0-9_/.-]/g, (c) => `\\${c}`)}})`, `path=(\${path:#${folder.replace(/[^A-Za-z0-9_/.-]/g, (c) => `\\${c}`)}/*})`)
    if (git) lines.push(`builtin unset -m 'GIT_*'`)
  } else {
    lines.push(`_mycel_p=''; _mycel_ifs="$IFS"; IFS=:; set -f`,
      `for _mycel_d in $PATH; do case "$_mycel_d" in ${f}|${f}/*) ;; /*) _mycel_p="\${_mycel_p:+$_mycel_p:}$_mycel_d" ;; esac; done`,
      `IFS="$_mycel_ifs"; set +f; PATH="$_mycel_p"; builtin unset _mycel_p _mycel_d _mycel_ifs`)
    if (git) lines.push(`for _mycel_v in $(compgen -e); do case "$_mycel_v" in GIT_*) builtin unset "$_mycel_v" ;; esac; done; builtin unset _mycel_v`)
  }
  lines.push('builtin export PATH')
  if (git) for (const [k, v] of Object.entries(git)) if (/^GIT_[A-Za-z0-9_]+$/.test(k)) lines.push(`builtin export ${k}=${q(v)}`)
  return `${lines.join('\n')}\n`
}

/** Write the wrapper folder's files (the folder is the app's own, 0700). */
export function writeAiShellFiles(dir: string) {
  mkdirSync(join(dir, 'zsh'), { recursive: true, mode: 0o700 })
  mkdirSync(join(dir, 'cwd'), { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  for (const [name, text] of Object.entries(aiShellFiles())) writeFileSync(join(dir, name), text, { mode: 0o600 })
}

/** The argv and the extra environment of an AI tab's shell: null when this shell cannot be started with a plain prompt
 * (asked for every line then). `seal`: the tab's seal script file. */
export function aiShellStart(argv0: string, env: Record<string, string>, dir: string, seal: string): { argv: string[]; env: Record<string, string>; cwd: string } | null {
  const kind = aiShellKind(argv0)
  const cwd = join(dir, 'cwd')
  if (kind === 'zsh') {
    const orig = env.ZDOTDIR && env.ZDOTDIR.startsWith('/') ? env.ZDOTDIR : env.HOME ?? ''
    return { argv: [argv0, '-l'], env: { ...env, ZDOTDIR: join(dir, 'zsh'), MYCEL_AI_ZDOTDIR: orig, MYCEL_AI_SEAL: seal }, cwd }
  }
  if (kind === 'bash') return { argv: [argv0, '--noprofile', '--rcfile', join(dir, 'bashrc'), '-i'], env: { ...env, MYCEL_AI_SEAL: seal }, cwd }
  return null
}
