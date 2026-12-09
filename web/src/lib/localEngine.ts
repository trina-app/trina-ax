// Local Claude Code on the page (docs/decisions/20261208-dev-mode-local-claude.md): where the composer offers it, and
// what a turn that could not run says. The server decides every turn (chat/dev-agent.ts devAgentOff); the page only
// leaves it out where it cannot run, and puts the desktop app's reason into words with what to do.
import { useEffect, useState } from 'react'
import { TERMINAL_BRIDGE_VERSION_DEV_AGENT, type DesktopFolderChip } from '@mycel/shared'
import type { ApiErrorBody, Chat, Effort, EngineId } from '@mycel/shared/api'
import type { MessageKey } from '../i18n'
import { desktop } from './desktop'

/**
 * Whether this chat may offer Local Claude Code: the person's own private chat (not shared, a room's side chat or
 * confidential; not a guest), open in a desktop app that runs it (its pane version, TERMINAL_BRIDGE_VERSION_DEV_AGENT). A linked
 * folder and an installed `claude` are the app's to check when the message is sent (localEngineErrorKey).
 */
export function localEngineHere(o: { chat: Pick<Chat, 'deletedAt' | 'shared' | 'sideRoomId' | 'confidential'> | null | undefined; guest: boolean; allConfidential: boolean; paneVersion: number }): boolean {
  const c = o.chat
  return !!c && !c.deletedAt && !c.shared && !c.sideRoomId && !c.confidential && !o.guest && !o.allConfidential && o.paneVersion >= TERMINAL_BRIDGE_VERSION_DEV_AGENT
}

/**
 * Whether a new chat's box (Home, a project's page) may offer Local Claude Code (Local Claude Code QA 12-08: it was
 * offered only once the chat existed, so nobody could start one with it): the chat being started is the person's own
 * private chat (not shared in a team project; not a guest; not while every chat is confidential), in a desktop app that
 * runs it. The chat is made private on send; with no folder linked yet, the app asks for one on its card before the run
 * (desktop main/terminal.ts chatFolderAsk).
 */
export function localEngineNew(o: { shared: boolean; guest: boolean; allConfidential: boolean; paneVersion: number }): boolean {
  return !o.shared && !o.guest && !o.allConfidential && o.paneVersion >= TERMINAL_BRIDGE_VERSION_DEV_AGENT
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

// ---------------- a coding chat (docs/decisions/20261209-coding-chat-local-claude.md) ----------------
// A chat where Local Claude Code runs (localEngineHere) and is switched on for the person, with a folder linked on this
// computer. There it is the only Claude: the server's Claude Code leaves the picker, a chat still on it shows (and on its
// next send becomes) Local Claude Code, and its mark is Claude's own. The server decides every turn as before.

export const LOCAL: EngineId = 'local-claude'

/** whether this computer's desktop app names a folder linked to the shown chat (its folder chip); false elsewhere */
export function useChatFolderLinked(on: boolean, chatId: string): boolean {
  const [linked, setLinked] = useState(false)
  useEffect(() => {
    const bridge = on ? desktop()?.terminalChat : undefined
    setLinked(false)
    if (!bridge) return
    let live = true
    // only this chat's chip (the app may still send the last chat's for a moment) and a folder that is there; an older
    // app's chip names neither: its name (review of #1286)
    const of = (c: DesktopFolderChip | null | undefined) => !!c && (c.chat === undefined || c.chat === chatId) && (c.linked ?? !!c.name)
    void bridge.chip().then((c) => live && setLinked(of(c)), () => {})
    const off = bridge.onChip((c) => setLinked(of(c)))
    return () => { live = false; off() }
  }, [on, chatId])
  return linked
}

/** whether a new chat's project has a folder linked on this computer (an older app, or no project: false) */
export function useProjectFolderLinked(projectId: string | null, on: boolean): boolean {
  const [linked, setLinked] = useState(false)
  useEffect(() => {
    const ask = on && projectId ? desktop()?.terminalChat?.projectLinked : undefined
    setLinked(false)
    if (!ask || !projectId) return
    let live = true
    void ask(projectId).then((v) => live && setLinked(v === true), () => {})
    return () => { live = false }
  }, [projectId, on])
  return linked
}

/** A coding chat's engines: the person's, with Local Claude Code in place of the server's Claude Code (Codex and the API
 * engine stay); elsewhere the person's plus Local Claude Code where it runs, as before. */
export function chatEngines(o: { pickable: readonly EngineId[]; local: readonly EngineId[]; localHere: boolean; coding: boolean }): EngineId[] {
  if (!o.localHere || !o.local.length) return [...o.pickable]
  if (!o.coding) return [...o.pickable, ...o.local]
  return [...o.local, ...o.pickable.filter((e) => e !== 'claude-code' && !o.local.includes(e))]
}

/** A coding chat's choice: one still on the server's Claude Code (or none) reads as Local Claude Code, its model kept
 * when Local Claude Code lists it, else its default; the level stays the chat's. Any other choice as it is. */
export function codingChoice<C extends { engine: EngineId | undefined; model: string | null | undefined; effort?: Effort | null }>(c: C, localModels: readonly { id: string }[] | undefined): C {
  if (c.engine && c.engine !== 'claude-code') return c
  const model = c.model && localModels?.some((m) => m.id === c.model) ? c.model : null
  return { ...c, engine: LOCAL, model }
}
