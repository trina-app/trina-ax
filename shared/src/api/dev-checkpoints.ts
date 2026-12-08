// Local Claude Code checkpoints (docs/decisions/20261208-local-claude-checkpoints.md): before and after each turn the
// desktop app writes the chat's linked folder to a hidden git commit (refs/mycel/checkpoints/<chatId>/<n>). The server
// keeps only what a turn changed by path and line counts (Step.changes); the full diff is read from the app
// (DesktopBridge.checkpoints), and Undo restores the folder there, then tells the server (the Changes steps say Undone and
// the CLI's conversation is cut back for the next turn).
import { z } from 'zod'
import { Uuid7 } from '../ids'
import { endpoint } from './endpoint'
import { DevTurnChanges } from './entities'

/** checkpoints kept per chat in a folder; older refs are deleted */
export const CHECKPOINT_KEEP = 50
export { CHANGES_LIST_MAX } from './entities'
/** the oldest `claude` whose `--resume-session-at` (with `--fork-session`) cuts a conversation back, as tested */
export const REWIND_MIN_CLI = '2.1.339'

// the Changes step's types live with Step (entities.ts: the Chrome extension bundles that file, not this one)
export { DevChangeFile, DevChangesSkip, DevTurnChanges } from './entities'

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
/** `blocked`: a folder is where a file goes back (or a file where a folder must be): never removed, so nothing was
 * done. `cancelled`: the person said no on the app's own "Undo anyway" dialog. */
/** `tooLarge`: files left out of the checkpoints for their size that a turn changed: not undone. `submodules`: submodules a
 * turn moved or edited inside: not undone either. `changed`: `removes`
 * names the listed files "Undo anyway" would delete (the rest it restores). `partial`: it stopped halfway; `files` were
 * already changed, and the turns are not marked undone. */
export type DevUndoResult =
  | { ok: true; tooLarge?: string[]; submodules?: string[] }
  | { ok: false; code: 'changed'; files: string[]; removes?: string[] }
  | { ok: false; code: 'blocked' | 'partial'; files: string[] }
  | { ok: false; code: DevCheckpointError | 'cancelled' }
/** no_folder: the chat has no linked folder here; gone: the checkpoint was pruned, already undone, or the folder is
 * another one; busy: Local Claude Code runs in this folder now, or another Undo; failed: git failed */
export type DevCheckpointError = 'no_folder' | 'gone' | 'busy' | 'failed'

export const DEV_CHECKPOINTS = {
  devAgentChanges: endpoint({ method: 'POST', path: '/api/dev-agent/turns/:turnId/changes', auth: 'user', owner: 'B', body: DevTurnChanges, response: z.object({ ok: z.literal(true) }), summary: 'Local Claude Code: the desktop app sends what a turn of this person changed in the linked folder (paths and line counts, no content), while the turn runs or just after it ended; shown as the Changes step.' }),
  devChangesUndone: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/changes-undone', auth: 'user', owner: 'B', response: DevChangesUndoneResult, summary: 'Local Claude Code: the person undid this answer\'s changes in their folder (and every later answer\'s): their Changes steps say Undone, and the next turn cuts the CLI\'s conversation back to before it.' }),
} as const
