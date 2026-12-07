// What a shell command does, roughly, and the AI's short description of one as it may show (docs/AGENTS/plan/
// 20261122-0156-step-labels-plain.md): the step list's words (step-labels.ts) and the desktop app's run card
// (desktop/src/common/terminal.ts) read the same. Its own file so the desktop app imports it without the step list's
// words (tests/unit/desktop-shared-imports.test.ts).
import { maskSecrets } from './secrets'

/** what kind of work a command is (the step list's SHELL_KIND_WORDS and the run card's titles) */
export type ShellKind = 'install' | 'make' | 'download' | 'change' | 'check' | 'wait' | 'run'

const clip = (s: unknown, n = 80) => {
  const v = String(s ?? '').replace(/\s+/g, ' ').trim()
  return v.length > n ? v.slice(0, n - 1) + '…' : v
}

/** A command with what is inside closed quotes left out ('…' always, "…" unless something in it runs: $ or `), read
 * left to right as the shell does (a quote inside the other kind is text; a backslash escapes the next character
 * outside single quotes). Anything unbalanced: the command as written (a ">" then still counts). */
function withoutQuoted(c: string): string {
  // a "…" inside "$(…)" or `…` would close the outer quote early: no double-quoted text is left out then (review)
  const nested = /\$\(|`/.test(c)
  let out = '', i = 0
  while (i < c.length) {
    const ch = c[i]!
    if (ch === '\\') { out += c.slice(i, i + 2); i += 2; continue }
    if (ch === "'" || ch === '"') {
      let j = i + 1
      for (; j < c.length; j++) {
        if (ch === '"' && c[j] === '\\') { j++; continue }
        if (c[j] === ch) break
      }
      if (j >= c.length) return c
      const inner = c.slice(i + 1, j)
      out += ch === '"' && (nested || /[$`]/.test(inner)) ? c.slice(i, j + 1) : ch + ch
      i = j + 1
      continue
    }
    out += ch
    i++
  }
  return out
}

/** What a shell command does, roughly, from its parts (split at && || ; | and new lines). Anything that changes or
 * removes files (rm, mv, a "> file" redirect, sed -i, find -delete…) is said as such first, whatever else the command
 * does; then an install, making something (a render, a build), a download, a pause, a look at files (only programs that
 * read, with no redirect or command substitution); else "run". The words are the server's own: a room card asks with
 * them, never with the AI's description (docs/AGENTS/plan/20261122-0156-step-labels-plain.md). */
export function shellKind(command: string): ShellKind {
  const c = command.slice(0, 4000)
  // a redirect into a file (not 2>&1 or > /dev/null), sed -i, find -delete / -exec, tee: it writes
  // (a ">" inside quotes is text, not a redirect: grep -o '<title>[^<]*</title>' reads a page, QA b4s S4-E; double quotes
  // only when nothing in them runs: "$(…)" or `…` can hold a redirect)
  const quiet = withoutQuoted(c).replace(/(?<!\d)\d?>{1,2}\s*(?:\/dev\/null\b|&\d)/g, '')
  if (/>/.test(quiet.replace(/<<-?\s*['"]?\w+['"]?/g, '')) || /(?:^|\s)-(?:delete|exec|execdir|ok|okdir|fprint0?|fprintf|fls)\b/.test(c) || /\bsort\b[^|;&\n]*\s-o\b/.test(c) || /\bsed\s+(?:-\w*\s+)*-i/.test(c)) return 'change'
  const parts = c.split(/&&|\|\||[;|\n]/).map((p) => p.trim()
    // leading VAR=value assignments, export / env / sudo / time / exec in front of the program
    .replace(/^(?:(?:export|env|sudo|time|exec|nohup|command)\s+)*(?:[A-Za-z_][A-Za-z0-9_]*=(?:"[^"]*"|'[^']*'|\S*)\s*)*/, '')
    .replace(/^(?:sudo|time|exec|nohup|command)\s+/, '')).filter(Boolean)
  const progs = parts.map((p) => { const ws = p.split(/\s+/); return { p, w: ws[0]!.replace(/^.*\//, '').toLowerCase(), args: ws.slice(1).map((x) => x.toLowerCase()) } })
  const change = new Set(['rm', 'rmdir', 'mv', 'cp', 'chmod', 'chown', 'ln', 'truncate', 'dd', 'tee', 'touch', 'unlink', 'shred', 'rsync', 'kill', 'pkill', 'killall'])
  // (a program run by another: xargs rm, timeout 60 rm …)
  if (progs.some(({ w, args }) => change.has(w) || (['xargs', 'timeout', 'nice', 'watch', 'parallel', 'flock'].includes(w) && args.some((x) => change.has(x.replace(/^.*\//, '')))) || (w === 'git' && ['push', 'commit', 'reset', 'rm', 'mv', 'checkout', 'clean', 'restore', 'rebase', 'merge'].includes(args[0] ?? '')))) return 'change'
  const has = (re: RegExp) => progs.some(({ p }) => re.test(p))
  if (has(/^(?:npm|pnpm|yarn|bun|deno)\s+(?:i|install|add|ci)\b|^(?:pip3?|uv|pipx|poetry)\s+(?:install|add|sync)\b|^(?:python3?\s+-m\s+pip|uv\s+pip)\s+install\b|^(?:apt(?:-get)?|brew|apk|dnf|yum|cargo|gem|go)\s+(?:install|add|get)\b|^npx\s+\S+\s+install\b/i)) return 'install'
  // making something: the program itself, or a runner's script / tool named so (npx hyperframes render, npm run build)
  const makers = new Set(['ffmpeg', 'make', 'tsc', 'vite', 'webpack', 'pandoc', 'libreoffice', 'soffice', 'magick', 'convert', 'remotion', 'hyperframes'])
  const makeWord = /^(?:render|build|export|compile|bundle|remotion|hyperframes)$/
  if (progs.some(({ w, args }) => makers.has(w) || (['npx', 'bunx', 'pnpm', 'yarn', 'npm', 'bun', 'deno'].includes(w) && args.slice(0, 3).some((x) => makeWord.test(x))))) return 'make'
  if (has(/^(?:wget|git\s+(?:clone|pull|fetch)|curl\b.*(?:\s-[A-Za-z]*[oO]\b|--output|--remote-name))/i)) return 'download'
  const busy = progs.filter(({ w }) => !['cd', 'mkdir', 'set', 'source', '.', 'true', 'export'].includes(w))
  if (busy.length && busy.every(({ w }) => w === 'sleep')) return 'wait'
  const look = new Set(['ls', 'find', 'wc', 'du', 'df', 'cat', 'head', 'tail', 'stat', 'file', 'tree', 'grep', 'rg', 'test', '[', 'which', 'pwd', 'md5sum', 'sha256sum', 'shasum', 'ffprobe', 'identify', 'sort', 'uniq', 'jq', 'echo', 'printf', 'cut', 'tr'])
  const real = busy.filter(({ w }) => w !== 'sleep')
  if (real.length && !/\$\(|`/.test(c) && real.every(({ w }) => look.has(w))) return 'check'
  return 'run'
}

/** Does this text read as a shell command rather than words for a person? */
export const commandLike = (s: string) => /[|;&`$<>{}\\]|(?:^|\s)--?[A-Za-z]|^\s*(?:cd|ls|npm|npx|pnpm|yarn|bun|node|python3?|pip3?|sh|bash|curl|wget|git|find|sleep|export|rm|mkdir|cp|mv|cat|echo|ffmpeg|sudo)\s/i.test(s) || /\b[A-Za-z_][A-Za-z0-9_]*=\S/.test(s)

/** The AI's plain description of a command (box_shell `description`) as it may show in a step line: one line, at most
 * `max` characters (a step line 60, the run card's headline 100), without "$TRINA_WORK"-like paths or "NAME=value"
 * settings, and without " · " (the line's divider); '' when nothing is left or it reads like a command itself. */
export function shellDescription(v: unknown, max = 60): string {
  if (typeof v !== 'string') return ''
  const s = maskSecrets(v.slice(0, 300))
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\$\{?TRINA_[A-Z_]+\}?(?:\/[^\s"'`]*)?/g, '')
    .replace(/\s*·\s*/g, ' ').replace(/\s+/g, ' ').trim()
  if (!s || commandLike(s)) return ''
  return clip(s, max)
}

