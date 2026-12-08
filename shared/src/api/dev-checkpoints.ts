// Local Claude Code checkpoints (docs/decisions/20261208-local-claude-checkpoints.md): before and after each turn the
// desktop app writes the chat's linked folder to a hidden git commit (refs/mycel/checkpoints/<chatId>/<n>). The server
// keeps only what a turn changed by path and line counts (Step.changes); the full diff is read from the app
// (DesktopBridge.checkpoints), and Undo restores the folder there, then tells the server (the Changes steps say Undone and
// the CLI's conversation is cut back for the next turn).
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { endpoint } from './endpoint'

/** checkpoints kept per chat in a folder; older refs are deleted */
export const CHECKPOINT_KEEP = 50
/** files a Changes step lists one by one; the rest are only counted */
export const CHANGES_LIST_MAX = 200
/** the oldest `claude` whose `--resume-session-at` (with `--fork-session`) cuts a conversation back, as tested */
export const REWIND_MIN_CLI = '2.1.339'

/** Why a turn ran without checkpoints (the step says so): not a git repository, too many untracked files, git took
 * longer than its time, the folder is refused (home, app data), or git failed. */
export const DevChangesSkip = z.enum(['not_git', 'too_big', 'timeout', 'refused_folder', 'failed'])
export type DevChangesSkip = z.infer<typeof DevChangesSkip>

/** One changed file, relative to the linked folder: M changed, A added, D deleted, R renamed (`from` its old path).
 * `binary`: no line counts. */
export const DevChangeFile = z.object({
  path: z.string().min(1).max(1024),
  from: z.string().max(1024).optional(),
  status: z.enum(['M', 'A', 'D', 'R']),
  add: z.number().int().min(0),
  del: z.number().int().min(0),
  binary: z.literal(true).optional(),
}).strict()
export type DevChangeFile = z.infer<typeof DevChangeFile>

/** What one turn changed in the folder (POST .../changes; Step.changes). `before`/`after`: the turn's checkpoint numbers
 * in the chat (null: none was written). `count`, `add`, `del`: all files and lines (the list may stop at
 * CHANGES_LIST_MAX). No file content. */
export const DevTurnChanges = z.object({
  before: z.number().int().min(0).nullable(),
  after: z.number().int().min(0).nullable(),
  files: z.array(DevChangeFile).max(CHANGES_LIST_MAX),
  count: z.number().int().min(0),
  add: z.number().int().min(0),
  del: z.number().int().min(0),
  skipped: DevChangesSkip.optional(),
}).strict()
export type DevTurnChanges = z.infer<typeof DevTurnChanges>

/** the desktop app posts a turn's changes here (derived from the turn id, as the events path) */
export const devChangesPath = (turnId: string) => `/api/dev-agent/turns/${turnId}/changes`

/** The person undid the turn of this answer in their folder (and so every later one): the answers whose Changes steps
 * now say Undone. */
export const DevChangesUndoneResult = z.object({ messageIds: z.array(Uuid7).max(500) })

// ---------------- the page and the desktop app (DesktopBridge.checkpoints) ----------------
/** one file of a turn's diff, read from the app: its unified patch (cut at `truncated`) */
export interface DevDiffFile {
  path: string
  from?: string
  status: 'M' | 'A' | 'D' | 'R'
  add: number
  del: number
  binary?: boolean
  /** the unified diff text of this file (hunks only, no "diff --git" header) */
  patch: string
  /** the app cut the patch (a very big file) */
  truncated?: boolean
}
export type DevDiffResult = { ok: true; files: DevDiffFile[]; truncated: boolean } | { ok: false; code: DevCheckpointError }
/** Undo: `changed` lists files changed in the folder since the chat's last checkpoint (not by the AI's turns); the page
 * then offers "Undo anyway" (force). */
export type DevUndoResult = { ok: true } | { ok: false; code: 'changed'; files: string[] } | { ok: false; code: DevCheckpointError }
/** no_folder: the chat has no linked folder here; gone: the checkpoint was pruned or the folder is another repository;
 * busy: Local Claude Code runs in the chat now; failed: git failed */
export type DevCheckpointError = 'no_folder' | 'gone' | 'busy' | 'failed'
export const DEV_CHECKPOINTS_BRIDGE_VERSION = 1

export const DEV_CHECKPOINTS = {
  devAgentChanges: endpoint({ method: 'POST', path: '/api/dev-agent/turns/:turnId/changes', auth: 'user', owner: 'B', body: DevTurnChanges, response: z.object({ ok: z.literal(true) }), summary: 'Local Claude Code: the desktop app sends what a turn of this person changed in the linked folder (paths and line counts, no content), while the turn runs or just after it ended; shown as the Changes step.' }),
  devChangesUndone: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/changes-undone', auth: 'user', owner: 'B', response: DevChangesUndoneResult, summary: 'Local Claude Code: the person undid this answer\'s changes in their folder (and every later answer\'s): their Changes steps say Undone, and the next turn cuts the CLI\'s conversation back to before it.' }),
} as const
