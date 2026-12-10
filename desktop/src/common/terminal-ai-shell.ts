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
import { createHash, randomBytes } from 'node:crypto'
import { chmodSync, existsSync, mkdirSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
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
const ZSH_PLAIN = `# Cleared by category where zsh allows it (review of the follow-up): tracing first (a PS4 with $(...) would run
# for every line below), then the output back on the terminal (powerlevel10k's instant prompt sends it to a file until
# its first precmd hook)
# functions that shadow the commands used below go first
unfunction builtin command exec unfunction enable 2>/dev/null
# every builtin and reserved word enabled again (a startup file can disable one)
enable builtin 2>/dev/null; builtin enable -m '*' 2>/dev/null; builtin enable -r -m '*' 2>/dev/null
builtin unsetopt xtrace verbose nounset
PS4='+ '
[[ -n "$TTY" && -w "$TTY" ]] && exec <"$TTY" >"$TTY" 2>&1
# every trap: trap commands and TRAP* functions
builtin trap -
builtin unfunction -m 'TRAP*' 2>/dev/null
# every hook array (precmd_functions, chpwd_functions, zsh_directory_name_functions, ...) and every special function
for _mycel_a in \${(k)parameters[(I)*_functions]}; do [[ \${(tP)_mycel_a} == array* ]] && builtin set -A $_mycel_a; done
for _mycel_a in precmd preexec chpwd periodic zshexit zshaddhistory zsh_directory_name command_not_found_handler; do builtin unfunction $_mycel_a 2>/dev/null; done
builtin unset _mycel_a
# every scheduled command, the line editor (its widgets: accept-line, zle -F handlers)
if (( \${+zsh_scheduled_events} )); then while (( \${#zsh_scheduled_events} )); do builtin sched -1 2>/dev/null || break; done; fi
builtin zle -D zle-line-init zle-line-finish zle-line-pre-redraw zle-keymap-select zle-history-line-set zle-isearch-update zle-isearch-exit 2>/dev/null
# no line editor, no prompt expansion, no spelling prompts, and no .zlogout / /etc/zlogout when the tab closes (zsh
# reads them on its way out, in the project folder by then)
builtin unsetopt zle prompt_subst correct correct_all rcs
# paths the shell expands or checks on its own (cd's search path, mail checks before a prompt)
builtin unset CDPATH cdpath MAILPATH mailpath MAIL MAILCHECK TMOUT REPORTTIME REPORTMEMORY BASH_ENV ENV
builtin hash -r
# a prompt with no named directories (%~ calls zsh_directory_name); no mark after output with no last newline (its
# "%" ended the step's output: Mac re-check 12-07); the prompt starts with OSC 133;A, the run's end mark for its step's
# output (common/terminal.ts runStepText; terminals that do not know it ignore it)
PROMPT=$'%{\\e]133;A\\a%}%/ %# ' PS1=$'%{\\e]133;A\\a%}%/ %# ' RPROMPT='' RPS1='' PROMPT2='> ' PS2='> ' PROMPT_EOL_MARK='' SPROMPT='zsh: correct %R to %r [nyae]? '
[[ -n "$_mycel_seal" && -r "$_mycel_seal" ]] && builtin source "$_mycel_seal"
builtin unset _mycel_seal _mycel_zd _mycel_wrap
`

/** One of zsh's startup files in our ZDOTDIR: the person's own file of that name, read with their ZDOTDIR set. */
function zshStep(name: string, last: boolean): string {
  const head = name === '.zshenv'
    ? `_mycel_zd="\${MYCEL_AI_ZDOTDIR:-$HOME}"\n_mycel_seal="$MYCEL_AI_SEAL"\nbuiltin unset MYCEL_AI_ZDOTDIR MYCEL_AI_SEAL\n_mycel_wrap="$ZDOTDIR"\n`
    : ''
  return `# Team AX: the AI tab's zsh (desktop/src/common/terminal-ai-shell.ts)
${head}ZDOTDIR="$_mycel_zd"
[[ -r "$ZDOTDIR/${name}" ]] && builtin source "$ZDOTDIR/${name}"
_mycel_zd="\${ZDOTDIR:-$HOME}"
${last ? `ZDOTDIR="$_mycel_zd"\n${ZSH_PLAIN}` : 'ZDOTDIR="$_mycel_wrap"\n'}`
}

const BASH_RC = `# Team AX: the AI tab's bash (desktop/src/common/terminal-ai-shell.ts): what a login bash reads, then a plain prompt
_mycel_seal="$MYCEL_AI_SEAL"; builtin unset MYCEL_AI_SEAL
if [ -r /etc/profile ]; then . /etc/profile; fi
if [ -r "$HOME/.bash_profile" ]; then . "$HOME/.bash_profile"
elif [ -r "$HOME/.bash_login" ]; then . "$HOME/.bash_login"
elif [ -r "$HOME/.profile" ]; then . "$HOME/.profile"; fi
# functions that shadow the commands used below go first; then tracing (a PS4 with $(...) runs for every traced
# line), then every trap of every signal
unset -f builtin command unset set trap compgen declare printf shopt source . [ test eval exec hash enable alias unalias cd export 2>/dev/null
# every builtin the seal uses enabled again (a startup file can disable one with enable -n)
enable builtin unset set trap compgen declare printf shopt source . [ test eval exec hash enable alias unalias cd export 2>/dev/null
builtin set +xvu; PS4='+ '
for _mycel_s in $(builtin compgen -A signal) DEBUG ERR RETURN EXIT; do builtin trap - "$_mycel_s" 2>/dev/null; done; builtin unset _mycel_s
builtin unset PROMPT_COMMAND CDPATH MAILPATH MAIL MAILCHECK TMOUT BASH_ENV ENV
builtin unset -f command_not_found_handle 2>/dev/null
builtin hash -r
# ble.sh keeps hooks of its own (starship registers there): detached, and no line editor at all (no bind -x)
if [ -n "\${BLE_VERSION-}" ]; then ble-detach 2>/dev/null; fi
builtin set +o emacs +o vi
PS1='\\[\\e]133;A\\a\\]\\w \\$ '; PS0=''; PS2='> '
if [ -n "$_mycel_seal" ] && [ -r "$_mycel_seal" ]; then builtin source "$_mycel_seal"; fi
builtin unset _mycel_seal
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
export function aiSealScript(shell: 'zsh' | 'bash', folder: string, git: Record<string, string> | null, token = '', ceiling?: string, ours?: string): string {
  const f = q(folder)
  // the shell started in an empty folder of ours (its startup files ran there, not in the project: a DEBUG trap or a
  // plugin that runs git at startup reads nothing of it); it goes into the folder at the end, once the seal checked
  // history expansion off here, so `!` and `^` in an approved line run as shown and nothing is typed into the tab for
  // it (the typed line showed in the tab before every AI command: Linux app QA of 0.40.0, LOW 1); main/terminal.ts types
  // historyOffLine only into a tab whose seal did not run
  const lines: string[] = [shell === 'zsh' ? 'builtin setopt no_bang_hist' : 'builtin set +H']
  if (shell === 'zsh') {
    // (by code point: a folder name with an emoji is one character to zsh)
    const pat = folder.replace(/[^A-Za-z0-9_/.-]/gu, (c) => `\\${c}`)
    lines.push(`path=(\${(M)path:#/*})`, `path=(\${path:#${pat}})`, `path=(\${path:#${pat}/*})`)
    if (git) lines.push(`builtin unset -m 'GIT_*'`)
  } else {
    lines.push(`_mycel_p=''; _mycel_ifs="$IFS"; IFS=:; builtin set -f`,
      `for _mycel_d in $PATH; do case "$_mycel_d" in ${f}|${f}/*) ;; /*) _mycel_p="\${_mycel_p:+$_mycel_p:}$_mycel_d" ;; esac; done`,
      `IFS="$_mycel_ifs"; builtin set +f; PATH="$_mycel_p"; builtin unset _mycel_p _mycel_d _mycel_ifs`)
    if (git) lines.push(`for _mycel_v in $(builtin compgen -e); do case "$_mycel_v" in GIT_*) builtin unset "$_mycel_v" ;; esac; done; builtin unset _mycel_v`)
  }
  lines.push('builtin export PATH')
  if (git) {
    // a run with no click: none of the person's aliases (zsh's global ones rewrite any word), and no function named
    // like a command the read-only set runs (an autoenv or rvm `cd`, a `git` wrapper)
    lines.push(shell === 'zsh' ? `builtin unalias -m '*' 2>/dev/null; builtin unalias -s -m '*' 2>/dev/null` : 'builtin unalias -a 2>/dev/null')
    for (const fn of RO_NAMES) lines.push(shell === 'zsh' ? `builtin unfunction ${fn} 2>/dev/null` : `builtin unset -f ${fn} 2>/dev/null`)
    for (const [k, v] of Object.entries(git)) if (/^GIT_[A-Za-z0-9_]+$/.test(k)) lines.push(`builtin export ${k}=${q(v)}`)
  } else {
    // the startup files ran under GIT_CEILING_DIRECTORIES of ours: the person's own value back, unless their startup
    // files set one of their own
    const back = ceiling === undefined ? 'builtin unset GIT_CEILING_DIRECTORIES' : `builtin export GIT_CEILING_DIRECTORIES=${q(ceiling)}`
    lines.push(ours ? `if [ "\${GIT_CEILING_DIRECTORIES-}" = ${q(ours)} ]; then ${back}; fi` : back)
  }
  // last: the proof that all of this ran (the app types a no-click line only after it sees it; an invisible OSC)
  // the seal checks its own result: anything it could not clear (a readonly PROMPT_COMMAND or PS1, a readonly hook
  // array, `readonly -f ls`, a function named like a builtin it uses) means no marker, and the person is asked
  // (final review of #1049: every class it can detect fails closed)
  // its variables are named by the tab's token: a startup file cannot make them readonly beforehand
  const v = `_mycel_ok_${(token || 'x').replace(/[^A-Za-z0-9]/g, '').slice(0, 16)}`
  const real = (() => { try { return realpathSync(folder) } catch { return folder } })()
  lines.push(...(shell === 'zsh' ? zshVerify(v, real, !!git) : bashVerify(v, real, !!git)))
  // only then into the folder, by its physical path (a prompt hook left behind runs in our empty folder, never in the
  // project), and only there the marker
  // ([[ ]] is a keyword in both shells: a function named [ cannot answer for it)
  const ok = `[[ -n "\${${v}-}" ]]`
  lines.push(`${ok} && builtin cd -P -- ${q(real)} && [[ "$PWD" == ${q(real)} ]]${token ? ` && builtin printf '\\033]777;mycel-sealed;%s\\007' ${q(token)}` : ''}`)
  lines.push(`builtin unset ${v} _mycel_n`)
  return `${lines.join('\n')}\n`
}

/** the names each shell's seal calls without a `builtin` in front, or relies on: removed first, and never a function
 * when the marker is printed (only these: oh-my-zsh's bashcompinit defines `compgen` in zsh, which the zsh seal never
 * calls; increment review of #1049) */
const ZSH_SEAL_NAMES = ['builtin', 'command', 'exec', 'unfunction', 'enable']
const BASH_SEAL_NAMES = ['builtin', 'command', 'unset', 'set', 'trap', 'compgen', 'declare', 'printf', 'shopt', 'source', '.', '[', 'test', 'eval', 'exec', 'hash', 'enable', 'alias', 'unalias', 'cd', 'export']

/** zsh: what must hold after the seal (every hook array empty, no TRAP* or special function, no trap, no shadowing
 * function, every builtin enabled, zsh's own tables not replaced, the options and prompt ours, no mail or cd path,
 * nothing scheduled, PATH absolute and outside the folder) */
function zshVerify(v: string, folder: string, noClick: boolean): string[] {
  const fns = [...ZSH_SEAL_NAMES, 'precmd', 'preexec', 'chpwd', 'periodic', 'zshexit', 'zshaddhistory', 'zsh_directory_name', 'command_not_found_handler', ...(noClick ? RO_NAMES : [])]
  const pat = folder.replace(/[^A-Za-z0-9_/.-]/gu, (c) => `\\${c}`)
  return [
    `${v}=1`,
    `[[ \${(t)parameters} == *special* && \${(t)functions} == *special* && \${(t)aliases} == *special* ]] || ${v}=`,
    `(( \${#dis_builtins} + \${#dis_reswords} )) && ${v}=`,
    `for _mycel_n in \${(k)parameters[(I)*_functions]}; do [[ \${(tP)_mycel_n} == array* ]] && (( \${#\${(P)_mycel_n}} )) && ${v}=; done`,
    `(( \${#\${(k)functions[(I)TRAP*]}} )) && ${v}=`,
    // (trap commands are not listed in a subshell: through a file of ours)
    `if [[ -n "\${_mycel_seal-}" ]]; then builtin trap >| "\${_mycel_seal}.t"; [[ -s "\${_mycel_seal}.t" ]] && ${v}=; else ${v}=; fi`,
    `for _mycel_n in ${fns.join(' ')}; do (( \${+functions[\$_mycel_n]} )) && ${v}=; done`,
    `[[ -o zle || -o xtrace || -o verbose || -o prompt_subst || -o rcs || -o correct || -o correct_all ]] && ${v}=`,
    `[[ "\${PROMPT-}" == $'%{\\e]133;A\\a%}%/ %# ' && -z "\${RPROMPT-}" && "\${PS4-}" == '+ ' && "\${PS2-}" == '> ' ]] || ${v}=`,
    `[[ -n "\${MAILPATH-}\${MAIL-}\${CDPATH-}\${TMOUT-}\${REPORTTIME-}" ]] && ${v}=`,
    `(( \${+zsh_scheduled_events} )) && (( \${#zsh_scheduled_events} )) && ${v}=`,
    `(( \${#\${path:#/*}} || \${path[(I)${pat}]} || \${path[(I)${pat}/*]} )) && ${v}=`,
    ...(noClick ? [`(( \${#aliases} + \${#galiases} + \${#saliases} )) && ${v}=`] : []),
  ]
}

/** bash: the same (no PROMPT_COMMAND, the prompts ours, no trap left, no readline or tracing, no shadowing or disabled
 * builtin, PATH absolute and outside the folder) */
function bashVerify(v: string, folder: string, noClick: boolean): string[] {
  const fns = [...BASH_SEAL_NAMES, 'command_not_found_handle', ...(noClick ? RO_NAMES : [])]
  const f = q(folder)
  return [
    `${v}=1`,
    `[[ -z "\${PROMPT_COMMAND[*]-}" ]] || ${v}=`,
    `[[ "$PS1" == '\\[\\e]133;A\\a\\]\\w \\$ ' && "$PS2" == '> ' && "$PS4" == '+ ' && -z "\${PS0-}" ]] || ${v}=`,
    `[[ -z "\${MAILPATH-}\${MAIL-}\${CDPATH-}\${TMOUT-}\${BASH_ENV-}" ]] || ${v}=`,
    // (trap -p is not reliable in a subshell on bash 3.2: through a file of ours)
    `if [[ -n "\${_mycel_seal-}" ]]; then builtin trap -p > "\${_mycel_seal}.t"; [[ -s "\${_mycel_seal}.t" ]] && ${v}=; else ${v}=; fi`,
    `[[ -z "$(builtin enable -n)" ]] || ${v}=`,
    `for _mycel_n in ${fns.join(' ')}; do builtin declare -F "$_mycel_n" >/dev/null 2>&1 && ${v}=; done`,
    `for _mycel_n in emacs vi xtrace verbose; do builtin shopt -qo "$_mycel_n" && ${v}=; done`,
    `case ":$PATH:" in *::*|*:[!/]*|*:${f}:*|*:${f}/*) ${v}= ;; esac`,
    ...(noClick ? [`[[ -z "$(builtin alias)" ]] || ${v}=`] : []),
  ]
}

/** the commands the read-only set, the free reads and their wrappers run (terminal-rules.ts READ_ONLY, FREE_READ,
 * WRAPPERS) */
const RO_NAMES = ['ls', 'cat', 'head', 'tail', 'grep', 'egrep', 'fgrep', 'rg', 'find', 'file', 'wc', 'which', 'diff', 'stat', 'du', 'pwd', 'echo', 'cd', 'git', 'basename', 'dirname', 'realpath', 'sort', 'uniq', 'cut', 'tr', 'timeout', 'time', 'nice', 'nohup', 'stdbuf', 'noglob']

/** the marker the seal script prints, as it reaches the tab */
export const sealMark = (token: string) => `\u001b]777;mycel-sealed;${token}\u0007`

/** The wrapper files' names in our folder, by their content: a newer app writes new names, a tab that is starting never
 * reads a file half rewritten */
export function aiShellLayout(): { zsh: string; bashrc: string; files: Record<string, string> } {
  const files = aiShellFiles()
  const v = createHash('sha256').update(JSON.stringify(files)).digest('hex').slice(0, 12)
  const out: Record<string, string> = {}
  for (const [name, text] of Object.entries(files)) out[name.replace(/^zsh\//, `zsh-${v}/`).replace(/^bashrc$/, `bashrc-${v}`)] = text
  return { zsh: `zsh-${v}`, bashrc: `bashrc-${v}`, files: out }
}

/** One read of a tab whose marker was not seen yet: `held` (kept back from the read before) + `s`. The marker is cut out
 * when it is there; else the end that could be its start is held back for the next read, so a marker split over two
 * reads is found and never reaches the tail or the screen. */
export function takeSealMark(held: string, s: string, mark: string): { sealed: boolean; out: string; held: string } {
  const all = held + s
  if (all.includes(mark)) return { sealed: true, out: all.split(mark).join(''), held: '' }
  for (let k = Math.min(mark.length - 1, all.length); k > 0; k--) if (all.endsWith(mark.slice(0, k))) return { sealed: false, out: all.slice(0, -k), held: all.slice(-k) }
  return { sealed: false, out: all, held: '' }
}

/** Write the wrapper folder's files once (the folder is the app's own, 0700): each by a new temp file and a rename. */
export function writeAiShellFiles(dir: string) {
  const layout = aiShellLayout()
  mkdirSync(join(dir, layout.zsh), { recursive: true, mode: 0o700 })
  mkdirSync(join(dir, 'cwd'), { recursive: true, mode: 0o700 })
  chmodSync(dir, 0o700)
  for (const [name, text] of Object.entries(layout.files)) {
    const file = join(dir, name)
    if (existsSync(file)) continue
    const tmp = `${file}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`
    writeFileSync(tmp, text, { mode: 0o600, flag: 'wx' })
    renameSync(tmp, file)
  }
}

/** The argv and the extra environment of an AI tab's shell: null when this shell cannot be started with a plain prompt
 * (asked for every line then). `seal`: the tab's seal script file. */
export function aiShellStart(argv0: string, env: Record<string, string>, dir: string, seal: string): { argv: string[]; env: Record<string, string>; cwd: string } | null {
  const kind = aiShellKind(argv0)
  const cwd = join(dir, 'cwd')
  // git run by a startup file in our empty folder looks no further up (the seal script restores the person's value)
  const startEnv = { ...env, GIT_CEILING_DIRECTORIES: dir, MYCEL_AI_SEAL: seal }
  const layout = aiShellLayout()
  if (kind === 'zsh') {
    const orig = env.ZDOTDIR && env.ZDOTDIR.startsWith('/') ? env.ZDOTDIR : env.HOME ?? ''
    return { argv: [argv0, '-l'], env: { ...startEnv, ZDOTDIR: join(dir, layout.zsh), MYCEL_AI_ZDOTDIR: orig }, cwd }
  }
  if (kind === 'bash') return { argv: [argv0, '--noprofile', '--rcfile', join(dir, layout.bashrc), '-i'], env: startEnv, cwd }
  return null
}
