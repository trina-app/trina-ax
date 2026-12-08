// A short summary of one of the person's own Claude Code CLI sessions, built without AI from its session file
// (docs/decisions/20261207-continue-claude-session.md). Pure: no fs and no node imports, so the web can import the
// types. The desktop app reads the file (desktop/src/common/claude-sessions.ts) and feeds it here line by line.
//
// The CLI's line types are not documented and change between versions (sample lines from 2.1.3xx in
// tests/unit/claude-session.test.ts): every line is parsed on its own, unknown types are ignored, and a bad line is
// skipped. Never kept: tool results, file text a tool wrote or replaced, thinking, pictures.

export interface ClaudeSessionInfo { id: string; title: string | null; firstPrompt: string | null; startedAt: string | null; updatedAt: string; branch: string | null; source: 'cli' | 'other'; sizeBytes: number }
/** a recent session from any folder (the Home list; docs/decisions/20261208-claude-session-home.md): its folder's last
 * name and its real path with the home folder shown as `~` */
export interface RecentClaudeSession extends ClaudeSessionInfo { folderName: string; folderPath: string }
export interface ClaudeSessionSummary { id: string; title: string | null; goal: string | null; files: string[]; commands: string[]; lastState: string | null; branch: string | null; startedAt: string | null; updatedAt: string | null; compactions: number; truncated: boolean }

/** a line longer than this is skipped (very long base64 pictures and tool results) */
export const CLAUDE_SESSION_LINE_MAX = 256 * 1024
const GOAL_MAX = 300
const FIRST_PROMPT_MAX = 120
const FILES_MAX = 30
const COMMANDS_MAX = 5
const COMMAND_MAX = 160
const LAST_STATE_MAX = 500
const EDIT_TOOLS: ReadonlySet<string> = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])
/** the system lines with which Claude Code marks a compaction (server/src/chat/carried-reads.ts COMPACTION_SUBTYPES) */
const COMPACTION_SUBTYPES: ReadonlySet<string> = new Set(['compact_boundary', 'microcompact_boundary'])
/** entrypoints of sessions not started in the CLI in a terminal (an SDK program, another app) */
const OTHER_ENTRYPOINTS: ReadonlySet<string> = new Set(['t3-code', 'claude-desktop'])

/** Claude names its project folder after the real cwd with every non-alphanumeric character replaced by '-' (the rule
 * of server/src/engine/claude.ts projectSlug; Windows `C:\x` -> `C--x`) */
export function projectSlug(realFolder: string): string { return realFolder.replace(/[^a-zA-Z0-9]/g, '-') }

const HIDDEN = '•••'
/** token-like strings in a command, replaced by ••• (the person still reviews the text before it is sent) */
export function redactCommand(cmd: string): string {
  return cmd
    .replace(/(Authorization:\s*)[^'"\n]+/gi, `$1${HIDDEN}`)
    .replace(/\b(Bearer|Basic|Token)\s+[A-Za-z0-9._~+/=-]+/g, `$1 ${HIDDEN}`)
    .replace(/(\b[a-z][a-z0-9+.-]*:\/\/[^:/\s@]+:)[^@\s]+@/gi, `$1${HIDDEN}@`)
    .replace(/((?:--?)?[A-Za-z0-9_-]*(?:TOKEN|SECRET|PASSWORD|PASSWD|KEY|AUTH)[A-Za-z0-9_-]*\s*=\s*)("[^"]*"|'[^']*'|[^\s'"]+)/gi, `$1${HIDDEN}`)
    .replace(/\bsk-[A-Za-z0-9_-]{16,}/g, HIDDEN)
    .replace(/\bgh[pousr]_[A-Za-z0-9]{20,}/g, HIDDEN)
    .replace(/\bgithub_pat_[A-Za-z0-9_]{20,}/g, HIDDEN)
    .replace(/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, HIDDEN)
    .replace(/\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g, HIDDEN)
    .replace(/\b[0-9a-fA-F]{32,}\b/g, HIDDEN)
    .replace(/[A-Za-z0-9+_=-]{32,}/g, (run) => {
      // a long base64 run: letters and digits, and not a long kebab/snake name (its longest piece is short)
      if (!/\d/.test(run) || !/[A-Za-z]/.test(run)) return run
      const longest = Math.max(...run.split(/[-_]/).map((p) => p.length))
      return longest >= 24 ? HIDDEN : run
    })
}

/** text the engine writes as a user line itself (an interruption, a slash command's echo, a reminder), not the
 * person's message (from server/src/chat/session-slim.ts ENGINE_USER_TEXT, plus task notifications and reminders) */
const ENGINE_USER_TEXT = /^\s*(\[Request interrupted|<command-|<local-command-|<bash-|<user-memory-input>|<task-notification|<system-reminder>|Caveat: )/

type Rec = Record<string, unknown>
const isRec = (v: unknown): v is Rec => !!v && typeof v === 'object' && !Array.isArray(v)
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null)
const clip = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** the person's own message text, or null: a user line with text and no tool result, not one the engine wrote for
 * itself (meta, compact summary, transcript-only, a tool's follow-up, an interruption) — session-slim.ts isPrompt */
function promptText(l: Rec): string | null {
  const m = l.message
  if (l.type !== 'user' || !isRec(m) || m.role !== 'user') return null
  if (l.isMeta === true || l.isCompactSummary === true || l.isVisibleInTranscriptOnly === true || l.toolUseResult !== undefined || l.sourceToolUseID !== undefined) return null
  const c = m.content
  const texts = typeof c === 'string' ? [c] : Array.isArray(c)
    ? (c.some((b) => isRec(b) && b.type === 'tool_result') ? null
      : c.filter((b) => isRec(b) && b.type === 'text').map((b) => String((b as Rec).text ?? '')))
    : null
  if (!texts) return null
  const real = texts.filter((t) => t.trim() && !ENGINE_USER_TEXT.test(t))
  return real.length ? real.join('\n').trim() : null
}

function parse(raw: string): Rec | null {
  if (!raw || raw.length > CLAUDE_SESSION_LINE_MAX) return null
  try { const o: unknown = JSON.parse(raw); return isRec(o) ? o : null } catch { return null }
}

/** a file path shown relative to the folder when it is inside it */
function relative(file: string, folder: string): string {
  const f = folder.replace(/[\\/]+$/, '')
  if (!f) return file
  if (file === f) return '.'
  for (const sep of ['/', '\\']) if (file.startsWith(f + sep)) return file.slice(f.length + 1)
  return file
}

/** Feed the session file's lines in order with `line`, then `finish`. A caller that skipped part of the file sets
 * `truncated` on the result itself. */
export function newSummaryBuilder(o: { id: string; folder: string }): { line(raw: string): void; finish(): ClaudeSessionSummary } {
  let customTitle: string | null = null
  let aiTitle: string | null = null
  let goal: string | null = null
  const files: string[] = []
  const seen = new Set<string>()
  let commands: string[] = []
  let lastState: string | null = null
  let branch: string | null = null
  let startedAt: string | null = null
  let updatedAt: string | null = null
  let compactions = 0
  let truncated = false
  return {
    line(raw) {
      const l = parse(raw)
      if (!l || l.isSidechain === true) return
      const ts = str(l.timestamp)
      if (ts) { startedAt ??= ts; updatedAt = ts }
      branch = str(l.gitBranch) ?? branch
      if (l.type === 'custom-title') customTitle = str(l.customTitle) ?? customTitle
      else if (l.type === 'ai-title') aiTitle = str(l.aiTitle) ?? aiTitle
      else if (l.type === 'system') { if (typeof l.subtype === 'string' && COMPACTION_SUBTYPES.has(l.subtype)) compactions++ }
      else if (l.type === 'user') { if (goal === null) { const t = promptText(l); if (t) goal = clip(t, GOAL_MAX) } }
      else if (l.type === 'assistant' && isRec(l.message) && Array.isArray(l.message.content)) {
        for (const b of l.message.content) {
          if (!isRec(b)) continue
          if (b.type === 'text') { const t = str(b.text)?.trim(); if (t) lastState = clip(t, LAST_STATE_MAX) }
          else if (b.type === 'tool_use' && isRec(b.input)) {
            const name = str(b.name)
            if (name && EDIT_TOOLS.has(name)) {
              const p = str(b.input.file_path) ?? str(b.input.notebook_path)
              if (!p || seen.has(p)) continue
              seen.add(p)
              if (files.length < FILES_MAX) files.push(relative(p, o.folder)); else truncated = true
            } else if (name === 'Bash') {
              const c = str(b.input.command)?.trim().split('\n')[0]?.trim()
              if (c) commands = [...commands, clip(redactCommand(c), COMMAND_MAX)].slice(-COMMANDS_MAX)
            }
          }
        }
      }
    },
    finish: () => ({ id: o.id, title: customTitle ?? aiTitle, goal, files: [...files], commands: [...commands], lastState, branch, startedAt, updatedAt, compactions, truncated }),
  }
}

/** a session's list entry from the lines at the start of its file (and any later lines the caller read for the title) */
export function infoFromHead(o: { id: string; lines: string[]; sizeBytes: number; mtime: string }): Omit<ClaudeSessionInfo, never> {
  let customTitle: string | null = null
  let aiTitle: string | null = null
  let firstPrompt: string | null = null
  let startedAt: string | null = null
  let branch: string | null = null
  let entrypoint: string | null = null
  for (const raw of o.lines) {
    const l = parse(raw)
    if (!l || l.isSidechain === true) continue
    startedAt ??= str(l.timestamp)
    branch = str(l.gitBranch) ?? branch
    entrypoint ??= str(l.entrypoint)
    if (l.type === 'custom-title') customTitle = str(l.customTitle) ?? customTitle
    else if (l.type === 'ai-title') aiTitle = str(l.aiTitle) ?? aiTitle
    else if (l.type === 'user' && firstPrompt === null) { const t = promptText(l); if (t) firstPrompt = clip(t, FIRST_PROMPT_MAX) }
  }
  const other = !!entrypoint && (entrypoint.startsWith('sdk') || OTHER_ENTRYPOINTS.has(entrypoint))
  return { id: o.id, title: customTitle ?? aiTitle, firstPrompt, startedAt, updatedAt: o.mtime, branch, source: other ? 'other' : 'cli', sizeBytes: o.sizeBytes }
}
