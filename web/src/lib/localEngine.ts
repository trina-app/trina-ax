// Local Claude Code on the page (docs/decisions/20261208-dev-mode-local-claude.md): where the composer offers it, and
// what a turn that could not run says. The server decides every turn (chat/dev-agent.ts devAgentOff); the page only
// leaves it out where it cannot run, and puts the desktop app's reason into words with what to do.
import { TERMINAL_BRIDGE_VERSION_DEV_AGENT } from '@mycel/shared'
import type { ApiErrorBody, Chat } from '@mycel/shared/api'
import type { MessageKey } from '../i18n'

/**
 * Whether this chat may offer Local Claude Code: the person's own private chat (not shared, a room's side chat or
 * confidential; not a guest), open in a desktop app that runs it (its pane version, TERMINAL_BRIDGE_VERSION_DEV_AGENT). A linked
 * folder and an installed `claude` are the app's to check when the message is sent (localEngineErrorKey).
 */
export function localEngineHere(o: { chat: Pick<Chat, 'deletedAt' | 'shared' | 'sideRoomId' | 'confidential'> | null | undefined; guest: boolean; allConfidential: boolean; paneVersion: number }): boolean {
  const c = o.chat
  return !!c && !c.deletedAt && !c.shared && !c.sideRoomId && !c.confidential && !o.guest && !o.allConfidential && o.paneVersion >= TERMINAL_BRIDGE_VERSION_DEV_AGENT
}

/** the desktop app's reasons a run did not start (desktop/src/main/dev-agent.ts NO and run()), each with what to do */
const LOCAL_ERROR: Record<string, MessageKey> = {
  no_folder: 'devAgent.error.no_folder',
  refused_folder: 'devAgent.error.refused_folder',
  no_claude: 'devAgent.error.no_claude',
  cli_too_old: 'devAgent.error.cli_too_old',
  busy: 'devAgent.error.busy',
}

/**
 * The words for an answer Local Claude Code could not start, by the app's code (params.code, or the start of the
 * reason in an older server's message: "no_folder: …"); null for any other error (the server's own words stand).
 */
export function localEngineErrorKey(error: ApiErrorBody | null | undefined): MessageKey | null {
  if (!error || error.params?.reason !== 'local_engine_not_started') return null
  const code = typeof error.params.code === 'string' ? error.params.code : /(?:^|:\s*)([a-z_]{2,30}):/.exec(error.message)?.[1]
  return (code && LOCAL_ERROR[code]) || null
}
