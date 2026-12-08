// The plain text of a Claude Code session's summary (desktop terminalChat.claudeSummary) that the person reviews and
// edits before it goes as the first message's file (components/chat/ClaudeSessionReview.tsx;
// docs/AGENTS/plan/20261207-0954-continue-claude-session.md). Only this text is sent.
import type { DesktopBridge } from '@mycel/shared'

type TerminalChat = NonNullable<DesktopBridge['terminalChat']>
export type ClaudeSessionInfo = Awaited<ReturnType<NonNullable<TerminalChat['claudeSessions']>>>['sessions'][number]
export type ClaudeSessionSummary = NonNullable<Awaited<ReturnType<NonNullable<TerminalChat['claudeSummary']>>>>
/** a session of any project folder, for Home's list (TerminalChat.recentClaudeSessions) */
export type RecentClaudeSession = Awaited<ReturnType<NonNullable<TerminalChat['recentClaudeSessions']>>>[number]

/** The file's name without `.txt` (lib/longPaste.ts pastedTextFile adds it); server chat/prompt.ts names it */
export const CLAUDE_SESSION_FILE = 'claude-code-session'

export interface ClaudeSessionLabels {
  title: string
  goal: string
  files: string
  commands: string
  stopped: string
  branch: string
  truncated: string
}

/** The summary as plain text, one labelled part each; parts with nothing in them are left out. */
export function claudeSessionText(s: ClaudeSessionSummary, l: ClaudeSessionLabels): string {
  const parts: string[] = []
  if (s.title?.trim()) parts.push(`${l.title}: ${s.title.trim()}`)
  if (s.goal?.trim()) parts.push(`${l.goal}:\n${s.goal.trim()}`)
  if (s.branch?.trim()) parts.push(`${l.branch}: ${s.branch.trim()}`)
  if (s.files.length) parts.push(`${l.files}:\n${s.files.map((f) => `- ${f}`).join('\n')}`)
  if (s.commands.length) parts.push(`${l.commands}:\n${s.commands.map((c) => `- ${c}`).join('\n')}`)
  if (s.lastState?.trim()) parts.push(`${l.stopped}:\n${s.lastState.trim()}`)
  if (s.truncated) parts.push(`(${l.truncated})`)
  return parts.join('\n\n')
}

/** The line a session shows in the list: its title, else its first prompt (one line, cut) */
export function sessionLabel(s: Pick<ClaudeSessionInfo, 'title' | 'firstPrompt'>, fallback: string): string {
  const v = (s.title?.trim() || s.firstPrompt?.trim() || '').replace(/\s+/g, ' ')
  return v ? (v.length > 80 ? `${v.slice(0, 79)}…` : v) : fallback
}
