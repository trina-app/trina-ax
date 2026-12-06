// Minimal MCP (JSON-RPC 2.0) server side: initialize, tools/list, tools/call, ping.
import { BOOKKEEPING_TOOLS, bookkeepingNotOffered } from '../engine/bookkeeping-tools'
import { internalErrorText } from '../tools/internal-error'
import { z } from 'zod'
import { EDIT_FILES_TOOL, EditFilesInput, FILE_TOOLS } from '@mycel/shared'
import type { Database } from 'bun:sqlite'
import type { FileService, ToolCtx } from '../files/service'
import { toolRegistry } from '../tools/registry'
import { loadPrincipal, withHiddenFolders, withMoreHiddenFolders } from '../policy/access'
import { SEARCH_LEFT_OUT } from '../chat/search-path'
import { authorize } from '../policy/authorize'
import type { TurnToolSet } from '../turns'
import { confidentialTurn, localTool } from '../safe-ops/confidential'
import { safeText } from '../safe-ops/strings'
import { cardEndShort, endOfText } from '../policy/refusal'
import { KeyRefusal, KEYS_HIDDEN_NOTE } from '../integrations/connections/hide-args'
import { ON_DEMAND_TOOLS } from '../engine/api-tools-defer'
import { ENGINE_ONLY_TOOLS, TERMINAL_CHECK_TOOL } from '../engine/claude'

const toolList = Object.entries(FILE_TOOLS).map(([name, t]) => {
  const schema = z.toJSONSchema(t.input as any, { target: 'draft-7' }) as any
  delete schema.$schema
  return { name, description: t.description, inputSchema: schema }
})
export const MCP_TOOL_NAMES = toolList.map((t) => t.name)

/** Claude Code's id of the tool call (`_meta` of tools/call), or null */
export function toolUseIdOf(params: unknown): string | null {
  const meta = (params as { _meta?: unknown } | null)?._meta
  const id = meta && typeof meta === 'object' ? (meta as Record<string, unknown>)['claudecode/toolUseId'] : undefined
  return typeof id === 'string' && id.length > 0 && id.length <= 200 ? id : null
}

/** Claude Code's mark for a tool that goes with every request (never behind its tool search): every tool but the
 * ones loaded on demand (engine/claude.ts CLAUDE_TOOL_SEARCH). Other engines ignore it. */
export const ALWAYS_LOAD_META = { 'anthropic/alwaysLoad': true } as const
/** Loaded on demand by Claude Code: the API engine's list (ON_DEMAND_TOOLS) and a few more tools that a request needs
 * now and then (taking a share back, who can open a file, a room's file, connecting a service). Claude Code's search
 * finds them by their words, so the API engine's smaller models keep their own list. */
export const CLAUDE_ON_DEMAND_TOOLS: ReadonlySet<string> = new Set([...ON_DEMAND_TOOLS,
  'stop_sharing', 'who_can_open', 'room_file', 'save_room_file', 'connect_service'])
// (not shared_with_me nor search_chats: the instructions send everyday requests to them, so they are always loaded;
// tests/unit/routed-tools-loaded.test.ts)

/** The tools a turn's tools/list gives: the file tools and the turn's own (or every registered one); the everyday ones
 * marked to go with every request, the large and rarely needed ones loaded on demand (docs/decisions/
 * 20261201-parity-batch1.md). */
export const listedTools = (files: FileService, extra?: TurnToolSet): { name: string; description: string; inputSchema: unknown; _meta?: typeof ALWAYS_LOAD_META }[] =>
  [...toolList, ...(extra ? extra.list() : toolRegistry(files).list())].map((t) => (CLAUDE_ON_DEMAND_TOOLS.has(t.name) ? t : { ...t, _meta: ALWAYS_LOAD_META }))

export function makeHandler(files: FileService, db: Database, ctx: ToolCtx, extra?: TurnToolSet) {
  const insert = db.query('INSERT INTO tool_events (turn_id, user_id, tool, summary, ok, tool_use_id, parent_tool_use_id) VALUES (?,?,?,?,?,?,?)')
  type CallResult = { result: { content: unknown[]; isError?: true }; beforeDelivery?: () => void }
  type Owner = Awaited<ReturnType<ToolCtx['files']['forCall']>>
  const failed = (text: string): CallResult => ({ result: { content: [{ type: 'text', text }], isError: true } })

  /** One tool call (tools/call params): which agent made it, the person as they are now, the turn's checks, the tool
   * and its audit row. `owner`: the agent state edit_files already looked up for its call (every file uses that one) */
  async function callTool(params: any, owner?: Owner): Promise<CallResult> {
    const name = String(params?.name ?? '')
    // which agent made the call (docs/DECISIONS.md "Sub-agents"): the main AI or one of its sub-agents. Same person,
    // same checks; a sub-agent has its own read-before-write state, and the audit row says which one it was
    const toolUseId = toolUseIdOf(params)
    // (Auto mode's rule check is Claude Code's hook calling, never a model's tool call: no agent to wait for, and its
    // tool does nothing with files; chat/terminal-auto.ts)
    // (the audit row says it was the hook; chat/tools.ts add() keeps the name for Trina's own tool alone)
    const call = owner ?? (ENGINE_ONLY_TOOLS.includes(name) && extra?.has(name) ? { files: ctx.files, agent: name === TERMINAL_CHECK_TOOL ? 'hook' : 'prompt', known: true } : await ctx.files.forCall(toolUseId, { signal: ctx.signal }))
    const audit = { run: (turnId: string | null, userId: string, tool: string, summary: string, ok: number) => insert.run(turnId, userId, tool, summary, ok, toolUseId, call.agent) }
    // the person as they are now (tab 2 "권한 회수": access that shrank applies from the next tool call): role and
    // groups are loaded again for every call, and a disabled or deleted account gets nothing
    const user = loadPrincipal(db, ctx.user.id)
    if (!user) {
      audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), `${name} -> denied: account disabled`.slice(0, 1000), 0)
      return failed('Access denied: this account is disabled.')
    }
    ctx.user = user
    // this call's own context: read-only calls of one answer run at the same time (mcp/socket.ts), so each keeps the
    // person as loaded for it, as when calls ran one at a time, and its agent's state
    const callCtx: ToolCtx = { ...ctx, user, files: call.files }
    const caller = { files: call.files, ...(typeof toolUseId === 'string' && toolUseId ? { toolUseId } : {}) }
    // a chat turn: the person's stored connection keys in what this tool saves or sends to a connected service are
    // hidden before any check, card, write or call (integrations/connections/hide-args.ts, QA TC-3041, TC-3081); the
    // AI is told after the call
    // what the AI is told after the call when something was hidden (null: nothing was)
    let hidden: string | null = null
    // the call named a file copied into this shared chat: the AI is told it was the chat's copy (a result or a refusal)
    let copyLine: string | null = null
    // a chat shared with people "with files": a path to a file copied into it means the chat's copy, for everyone
    // (chat/copy-paths.ts); fails closed: a lookup that throws runs nothing
    if (extra?.mapPaths) {
      try {
        const before = params?.arguments ?? {}
        const mapped = extra.mapPaths(name, before, caller)
        if (mapped !== before) { params = { ...params, arguments: mapped }; copyLine = extra.mappedNote?.() ?? null }
      } catch {
        audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), `${name} -> not run (the chat's copies could not be looked up)`, 0)
        return failed('The files of this chat could not be looked up, so nothing was done. Try again.')
      }
    }
    if (extra?.hideKeys) {
      try {
        const h = extra.hideKeys(name, params?.arguments ?? {})
        if (h.hidden) { params = { ...params, arguments: h.args }; hidden = h.note ?? KEYS_HIDDEN_NOTE }
      } catch (e) {
        // a call to a connected service whose data cannot be sent with the key taken out (a file's base64), or whose
        // person's stored keys cannot all be read now: not sent
        if (e instanceof KeyRefusal) {
          audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), `${name} -> not sent (${e.short})`, 0)
          return failed(e.message)
        }
        audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), `${name} -> not run (the key check failed)`, 0)
        return failed('What you gave this tool could not be checked for stored keys, so nothing was saved or sent. Try again.')
      }
    }
    const withNote = (r: CallResult): CallResult => {
      const add = [hidden && !r.result.isError ? hidden : null, copyLine].filter((x): x is string => !!x)
      return add.length ? { ...r, result: { ...r.result, content: [...r.result.content, ...add.map((text) => ({ type: 'text' as const, text }))] } } : r
    }
    // a bookkeeping tool this turn does not offer (engine/bookkeeping-tools.ts): a resumed session still carries it; a
    // plain answer, never an unknown-tool error
    if (extra && !extra.has(name) && BOOKKEEPING_TOOLS.has(name)) {
      audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), `${name} -> not offered this turn`, 1)
      return { result: { content: [{ type: 'text' as const, text: bookkeepingNotOffered(name) }] } }
    }
    if (extra?.has(name)) {
      const out: Awaited<ReturnType<TurnToolSet['call']>> = await extra.call(name, params?.arguments ?? {}, caller).catch((e) => ({ content: [{ type: 'text' as const, text: internalErrorText(name, e, { turnId: ctx.turnId, userId: ctx.user.id }) }], isError: true, summary: `${name} -> internal: ${String(e?.message ?? e).slice(0, 200)}` }))
      audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), out.summary.slice(0, 1000), out.isError ? 0 : 1)
      // a room file's content (room_file) is checked again before it goes, as a read's is below
      if (out.beforeDelivery) {
        try { out.beforeDelivery() } catch { return failed(safeText(db, ctx.user.id, 'changed')) }
        return withNote({ result: { content: out.content, ...(out.isError ? { isError: true as const } : {}) }, beforeDelivery: out.beforeDelivery })
      }
      return withNote({ result: { content: out.content, ...(out.isError ? { isError: true as const } : {}) } })
    }
    const registry = extra ? null : toolRegistry(files)
    // fail closed: a check that throws stops the save
    // one argument object for the check, the left-out lookup and the call (a call sent without arguments got a new {} at
    // each, so the search ran without the places its check had hidden)
    const args = params?.arguments ?? {}
    // a file tool whose card may wait after the answer ends (chat/tools.ts fileCallLater: write, edit, make_file's own
    // checks); never a file of an edit_files batch (`owner`: one file of the batch must not wait while the rest go on)
    const fileRun = (): Promise<CallResult> => fileCall(name, args, params?.arguments, caller, callCtx, registry, audit, withNote)
    if (!owner && extra?.fileCallLater) return extra.fileCallLater(name, args, caller, fileRun, (text) => withNote({ result: { content: [{ type: 'text', text }] } }))
    return fileRun()
  }

  /** The file-tool part of callTool: the turn's checks and cards (beforeFileTool), the call, its audit row and note. */
  async function fileCall(name: string, args: any, given: unknown, caller: { files: ToolCtx['files'] }, callCtx: ToolCtx, registry: ReturnType<typeof toolRegistry> | null,
    audit: { run: (turnId: string | null, userId: string, tool: string, summary: string, ok: number) => unknown }, withNote: (r: CallResult) => CallResult): Promise<CallResult> {
    // (the arguments as the call gave them: afterFileTool reads these)
    const params = { arguments: given }
    const refusal = extra?.beforeFileTool ? await extra.beforeFileTool(name, args, caller).catch(() => ({ refusal: 'The save could not be checked, so nothing was written. Try again.', summary: `${name} -> not written (the check failed)` })) : null
    if (refusal) {
      // a wider-audience refusal: the audit line says how its card ended (a scheduled run asked nobody)
      const r = typeof refusal === 'string' ? { refusal, summary: `${name} -> ${((e) => (e === 'failed' ? 'the check failed' : cardEndShort(e)))(endOfText(refusal))} (wider audience)` } : refusal
      // a card kept with the call to run again with the person's answer (fileCallLater): said so, not as a refusal
      const waits = !!extra?.callWaiting?.()
      audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), (waits ? `${name} -> waits for the user's card (runs again with their answer)` : r.summary).slice(0, 1000), 0)
      return withNote(failed(r.refusal))
    }
    // a shared chat's search or listing that leaves out what some of its people cannot open (chat/turn.ts
    // sharedSearchLeftOut, set by beforeFileTool): run with those places hidden, as its read card's check was
    const leftOut = typeof args === 'object' ? SEARCH_LEFT_OUT.get(args)?.scope ?? null : null
    const out = await withMoreHiddenFolders(leftOut, () => (registry?.has(name) ? registry.call(name, args, callCtx) : files.call(name, args, callCtx)))
    audit.run(ctx.turnId, ctx.user.id, name.slice(0, 64), out.summary.slice(0, 1000), out.isError ? 0 : 1)
    let note: string | void = ''
    try { note = extra?.afterFileTool?.(name, !!out.isError, params?.arguments, out.text, caller, out.images?.length ?? 0) } catch {}
    try { out.beforeDelivery?.() } catch {
      return failed(safeText(db,ctx.user.id,'changed'))
    }
    const content = out.content ?? [{ type: 'text', text: out.text }, ...(out.images ?? [])]
    return withNote({ result: { content: note ? [...content, { type: 'text', text: note }] : content, ...(out.isError ? { isError: true as const } : {}) }, beforeDelivery: out.beforeDelivery })
  }

  /**
   * edit_files (docs/DECISIONS.md "Bulk edits in one call"): the same replacement in up to 50 files, one after the
   * other, each as its own edit call through callTool. So every file gets exactly what a separate edit gets: the person
   * loaded again, the template scope, the skills/ card, the wider-audience card, read-before-write, the version, a
   * conflict copy, the per-turn limits, its file event and its own audit row (tool 'edit', this call's id). A file that
   * fails does not stop the others; the answer lists every file. Stop ends the batch before the next file. A file
   * named twice (also as "./a.md" and "a.md", or in another case on a case-insensitive disk) runs once: the edit
   * leaves the file "read" with its new content, so a second run would apply a replacement whose new text holds the old
   * one again. The batch's agent is looked up once, for every file.
   */
  async function editFiles(params: any) {
    const toolUseId = toolUseIdOf(params)
    const owner = await ctx.files.forCall(toolUseId, { signal: ctx.signal })
    const row = (summary: string, ok: number) => insert.run(ctx.turnId, ctx.user.id, EDIT_FILES_TOOL, summary.slice(0, 1000), ok, toolUseId, owner.agent)
    let copyLine: string | null = null
    // a path to a file copied into this shared chat is the chat's copy (chat/copy-paths.ts): mapped once here, so the
    // batch's card, its one-entry-per-file and each file's edit all see the same path
    if (extra?.mapPaths) {
      try {
        const before = params?.arguments ?? {}
        const mapped = extra.mapPaths(EDIT_FILES_TOOL, before, { files: owner.files })
        if (mapped !== before) { params = { ...params, arguments: mapped }; copyLine = extra.mappedNote?.() ?? null }
      } catch {
        row(`${EDIT_FILES_TOOL} -> not run (the chat's copies could not be looked up)`, 0)
        return failed('The files of this chat could not be looked up, so nothing was done. Try again.').result
      }
    }
    const a = EditFilesInput.safeParse(params?.arguments ?? {})
    if (!a.success) {
      row(`${EDIT_FILES_TOOL} -> invalid input`, 0)
      return failed('Invalid input: ' + a.error.issues.map((i) => `${i.path.join('.') || '(input)'}: ${i.message}`).join('; ')).result
    }
    const { old_string, new_string, replace_all } = a.data
    // a room's AI session asks once for the whole batch (chat/turn.ts confirmRoomChange); a no stops every file
    const batchNo = extra?.beforeBatch ? await extra.beforeBatch(EDIT_FILES_TOOL, params?.arguments ?? {}, { files: owner.files }).catch(() => ({ refusal: 'The change could not be checked, so nothing was changed. Try again.', summary: `${EDIT_FILES_TOOL} -> not changed (the check failed)` })) : null
    if (batchNo) { row(batchNo.summary, 0); return failed(batchNo.refusal).result }
    // the file each path names: its actual name when the person (as they are now) may read it, so no other path
    // learns anything; else the path as typed without "." and empty parts (such a path fails as an edit anyway)
    const me = loadPrincipal(db, ctx.user.id)
    const rules = files.rules()
    const fileOf = (p: string) => {
      // a chat file under two spellings (its id, an older version's id, its name) is one file: its chain's path
      try { const k = extra?.batchKey?.(p); if (k) return k } catch {}
      try { if (me) return authorize(files.fx, rules, me, p, 'read').rel } catch {}
      return p.split('/').filter((s) => s !== '' && s !== '.').join('/')
    }
    const first = new Map<string, string>()
    const spellings = new Map<string, string>()
    for (const p of new Set(a.data.file_paths)) {
      const f = fileOf(p)
      const was = first.get(f)
      if (was === undefined) first.set(f, p)
      else spellings.set(p, was)
    }
    const same = [...spellings].map(([p, was]) => `- ${p}: the same file as ${was} (handled once)`)
    const paths = [...first.values()]
    const lines: string[] = []
    let edited = 0
    for (const [i, p] of paths.entries()) {
      if (ctx.signal?.aborted) { lines.push(...paths.slice(i).map((q) => `- ${q}: not changed (the answer was stopped)`)); break }
      const r = await callTool({ ...params, name: 'edit', arguments: { file_path: p, old_string, new_string, ...(replace_all !== undefined ? { replace_all } : {}) } }, owner)
      let { result } = r
      // an edit never carries one (only image and PDF reads do); checked anyway, like the socket does
      try { r.beforeDelivery?.() } catch { result = failed(safeText(db, ctx.user.id, 'changed')).result }
      const said = result.content.flatMap((c) => (c && typeof c === 'object' && (c as { type?: unknown }).type === 'text' ? [String((c as { text?: unknown }).text ?? '')] : [])).join(' ').replace(/\s+/g, ' ').trim()
      if (!result.isError) edited++
      lines.push(`- ${p}: ${said}`)
    }
    const none = edited === 0
    row(`${EDIT_FILES_TOOL} ${paths.length} files -> ${edited} edited, ${paths.length - edited} not`, none ? 0 : 1)
    const head = `${edited} of ${paths.length} file${paths.length === 1 ? '' : 's'} edited. Each file was checked and saved on its own:`
    return { content: [{ type: 'text', text: [head, ...lines, ...same, ...(copyLine ? [copyLine] : [])].join('\n') }], ...(none ? { isError: true as const } : {}) }
  }

  return async function handle(msg: any): Promise<any | null> {
    if (!msg || typeof msg !== 'object' || msg.jsonrpc !== '2.0') return null
    const reply = (result: unknown) => ({ jsonrpc: '2.0', id: msg.id, result })
    switch (msg.method) {
      case 'initialize':
        return reply({ protocolVersion: typeof msg.params?.protocolVersion === 'string' ? msg.params.protocolVersion : '2025-06-18',
          capabilities: { tools: {} }, serverInfo: { name: 'team', version: '0.1.0' } })
      case 'ping': return reply({})
      // file tools first, then the extra tools. A chat turn brings its own set (`extra`: B's tools plus every
      // ctx.services.turnTools entry, which includes C's registry tools). Without one (stage-1 turns, direct
      // tests) the tools other components registered in tools/registry.ts are served as they are.
      case 'tools/list': return reply({ tools: listedTools(files, extra) })
      case 'tools/call': {
        const name = String(msg.params?.name ?? '')
        if(confidentialTurn(db,ctx.turnId) && !localTool(name)) return reply({content:[{type:'text',text:safeText(db,ctx.user.id,'external')}],isError:true})
        // the person stopped this answer (their Chrome's Stop): nothing more runs, whatever the tool
        let stopped: string | null = null
        try { stopped = extra?.stopped?.() ?? null } catch { stopped = null }
        if (stopped) return reply({ content: [{ type: 'text', text: stopped }], isError: true })
        // while our tool runs the engine waits on it: the turn's stall guard waits too (chat/turn.ts ownCallStarted)
        let ended: (() => void) | undefined
        try { ended = extra?.callStarted?.() } catch {}
        try {
          // the batch of edits a chat turn offers: each file goes through callTool below as its own edit call
          // a shared project chat: its sub-folders some of its people may not open are not there for the person in this
          // call, the read card and every tool alike (policy/access.ts withHiddenFolders; fails closed in the turn)
          let hiddenScope: ReturnType<NonNullable<TurnToolSet['hiddenFolders']>> = null
          try { hiddenScope = extra?.hiddenFolders?.() ?? null } catch { return reply(failed('The call could not be checked, so nothing was read or changed. Try again.').result) }
          if (name === EDIT_FILES_TOOL && extra?.has(name)) return reply(await withHiddenFolders(hiddenScope, () => editFiles(msg.params)))
          const r = await withHiddenFolders(hiddenScope, () => callTool(msg.params))
          const response = reply(r.result)
          if (r.beforeDelivery) Object.defineProperty(response, 'beforeDelivery', { value: r.beforeDelivery })
          return response
        } finally { try { ended?.() } catch {} }
      }
      default:
        if (msg.id === undefined) return null // notification
        return { jsonrpc: '2.0', id: msg.id, error: { code: -32601, message: 'method not found' } }
    }
  }
}
