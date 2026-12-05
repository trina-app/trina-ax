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
import type { TurnExec } from './turn'

/** how long the turn waits for the app's sync */
export const TURN_SYNC_WAIT_MS = 10_000

type Exec = Pick<TurnExec, 'rt' | 'spec' | 'shared' | 'restricted' | 'templateRun' | 'appWindow' | 'fromSlack'>

/** Should this turn ask its desktop app to sync the chat's folder first? */
export function turnSyncWanted(exec: Exec): boolean {
  if (terminalOff(exec, 'terminal_run') !== null || !exec.appWindow) return false
  if (exec.rt.relay.paneVersion(exec.spec.userId, exec.appWindow) < TERMINAL_BRIDGE_VERSION_SYNC) return false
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

