// The folder sync at the start of a turn (docs/decisions/20261202-folder-sync.md, "Desktop app"; plan "When the app
// syncs" 1). When a turn starts from a desktop app that can keep the chat's folder in step (pane version
// TERMINAL_BRIDGE_VERSION_SYNC) and the chat's project (or, a chat with no project, the chat itself) has a synced folder, the server asks that app, on the terminal's
// channel (BrowserCall tool FOLDER_SYNC_CALL), to sync before the AI starts. It waits at most 10 s; then the turn goes on
// and the AI is told the folder was not synced. The AI never sees or calls this: it is not a tool.
//
// Only where the terminal tools are offered in this turn (terminalOff: the desktop app, not Slack, not a scheduled or
// recovered run, not a guest, not a confidential, template or restricted run), so the sync reaches only the sender's own
// computer.
import { TERMINAL_BRIDGE_VERSION_SYNC } from '@mycel/shared'
import { FOLDER_SYNC_CALL } from '@mycel/shared/api'
import { terminalOff } from './terminal-tools'
import { chatRootOf } from '../sync/chat-folder'
import { conflictsOf, openPendingOfChat } from '../sync/pending'
import { syncOf } from '../sync/service'
import type { TurnExec } from './turn'

/** how long the turn waits for the app's sync */
export const TURN_SYNC_WAIT_MS = 10_000

type Exec = Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'appWindow' | 'fromSlack'>

/** Should this turn ask its desktop app to sync the chat's folder first? */
export function turnSyncWanted(exec: Exec): boolean {
  if (terminalOff(exec, 'terminal_run') !== null || !exec.appWindow) return false
  if (exec.rt.relay.paneVersion(exec.spec.userId, exec.appWindow) < TERMINAL_BRIDGE_VERSION_SYNC) return false
  // a window on the long-poll fallback never gets the turn's sync (routes/browser.ts filters it): no 10 s wait for it
  if (!exec.rt.relay.socketOpen(exec.spec.userId, exec.appWindow)) return false
  try {
    const row = exec.rt.db.query('SELECT 1 FROM sync_roots r JOIN chats c ON c.project_id = r.project_id WHERE c.id = ? LIMIT 1').get(exec.spec.chatId)
    // or the chat's own synced folder (a chat with no project: sync/chat-folder.ts)
    return !!row || !!chatRootOf(exec.rt.db, exec.spec.chatId)
  } catch {
    // a server without the folder sync's table
    return false
  }
}

/** Ask the app to sync and wait (at most TURN_SYNC_WAIT_MS). 'synced', 'not synced', or null: not asked. */
export async function turnStartSync(exec: Exec & Pick<TurnExec, 'abort'>): Promise<'synced' | 'not synced' | null> {
  if (!turnSyncWanted(exec)) return null
  const signal = AbortSignal.any([exec.abort.signal, AbortSignal.timeout(TURN_SYNC_WAIT_MS)])
  try {
    const r = await exec.rt.relay.call({ userId: exec.spec.userId, windowId: exec.appWindow!, turnId: exec.spec.turnId, chatId: exec.spec.chatId, tool: FOLDER_SYNC_CALL, args: {}, signal, terminal: { user: exec.spec.userId } })
    return r.ok ? 'synced' : 'not synced'
  } catch {
    return 'not synced'
  }
}


/** What the AI is told of the chat's synced folder on every main-AI turn (prompt.ts environmentSection; reviews of batch
 * 2026-12-05): which folder is kept in step (the project's, or the chat's own), GitHub mode (the team folder is not the
 * code), how many text conflicts wait at chat:sync/ (the person can still read their folder), and, for the web on a
 * computer, that the desktop app could run heavy work on the person's own computer. Null: nothing to say. */
export interface FolderSyncPrompt { place: 'project' | 'chat' | null; github: boolean; waiting: number; offerApp: boolean }

/** The web's desktop-app hint at most once per chat (sync_app_hints, migration 708): this turn's, or none yet (then it is
 * this turn's). A turn that builds its prompt again (a fresh engine session) keeps it. */
function appHintOnce(db: TurnExec['rt']['db'], chatId: string, turnId: string | null): boolean {
  const had = db.query('SELECT turn_id FROM sync_app_hints WHERE chat_id = ?').get(chatId) as { turn_id: string | null } | null
  if (had) return !!turnId && had.turn_id === turnId
  db.query('INSERT OR IGNORE INTO sync_app_hints (chat_id, turn_id, at) VALUES (?, ?, ?)').run(chatId, turnId, new Date().toISOString())
  return true
}

export function folderSyncPrompt(exec: Pick<TurnExec, 'rt' | 'spec'>, o: { webComputer: boolean }): FolderSyncPrompt | null {
  const db = exec.rt.db
  try {
    const chat = db.query('SELECT project_id FROM chats WHERE id = ?').get(exec.spec.chatId) as { project_id: string | null } | null
    if (!chat) return null
    const github = !!chat.project_id && !!db.query('SELECT 1 FROM sync_github WHERE project_id = ?').get(chat.project_id)
    const place = github ? null
      // the project folder itself (a linked subfolder alone is not "the project")
      : chat.project_id ? (db.query("SELECT 1 FROM sync_roots WHERE project_id = ? AND kind = 'project' LIMIT 1").get(chat.project_id) ? 'project' : null)
      : (chatRootOf(db, exec.spec.chatId) ? 'chat' : null)
    const sync = syncOf(exec.rt.ctx)
    const waiting = openPendingOfChat(exec.rt.ctx, exec.spec.chatId).filter((r) => sync.readableRoot(exec.spec.userId, r.root_id)).reduce((n, r) => n + conflictsOf(r).length, 0)
    if (!github && !place && !waiting) return null
    return { place, github, waiting, offerApp: o.webComputer && !!place && appHintOnce(db, exec.spec.chatId, exec.spec.turnId ?? null) }
  } catch {
    // a server without the folder sync's tables
    return null
  }
}
