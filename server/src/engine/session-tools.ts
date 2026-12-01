// The tools a resumed Claude Code session sends again. Claude Code (2.1.305, 2.1.333) records the tool list of a
// session in its transcript and a resumed session replays that list (prompt_snapshot_tool_replay), also a tool our
// tool server no longer lists on this turn (set_title after the chat got its title, a disconnected service's tools,
// browser tools after a phone turn, Agent when sub-agents are off). The lockdown of a resumed turn (model proxy
// checkToolNames, the init check) takes these names as well, or the answer stops "for safety" (QA 2026-12-01).
// Calling one is still checked: our tool server runs only the turn's own tools, Claude Code's deny list refuses an
// Agent or WebSearch the turn does not offer. Plan: docs/AGENTS/plan/20261201-1048-lockdown-session-replay.md.
import { TEAM_TOOL_PREFIX } from '@mycel/shared'

/** Claude Code's own tools a replay may bring back (each denied by --disallowedTools on a turn that does not offer it) */
const REPLAYABLE_BUILTINS: ReadonlySet<string> = new Set(['Agent', 'WebSearch', 'ToolSearch'])
/** the transcript records that carry a tool list (a line without one of these words is not parsed) */
const MARKERS = ['prompt_snapshot', 'api-request-shape', 'deferred_tools_record', 'tool_offer_record']
const NAME_MAX = 200
/** at most this many names (a session lists about 60 to 200 tools) */
const NAMES_MAX = 1000
/** a name a replay may bring back: one of our tools or Claude Code's Agent / WebSearch / ToolSearch, nothing else */
export const isReplayable = (n: string): boolean => n.length <= NAME_MAX && (n.startsWith(TEAM_TOOL_PREFIX) || REPLAYABLE_BUILTINS.has(n))

const names = (list: unknown, out: Set<string>) => {
  if (!Array.isArray(list)) return
  for (const t of list) {
    const n = typeof t === 'string' ? t : t && typeof t === 'object' ? (t as { name?: unknown }).name : undefined
    if (typeof n === 'string' && isReplayable(n) && out.size < NAMES_MAX) out.add(n)
  }
}

/** The full tool names (mcp__team__… and Agent / WebSearch / ToolSearch) the session's transcript records as offered.
 * Never throws: a line that is not JSON is skipped. */
export function replayedTools(stash: Uint8Array | null): Set<string> {
  const out = new Set<string>()
  if (!stash) return out
  for (const line of Buffer.from(stash).toString('utf8').split('\n')) {
    if (!MARKERS.some((m) => line.includes(m))) continue
    let o: Record<string, unknown>
    try { o = JSON.parse(line) } catch { continue }
    if (!o || typeof o !== 'object') continue
    if (o.type === 'api-request-shape') names((o.shape as { tools?: unknown } | undefined)?.tools, out)
    const a = o.type === 'attachment' ? (o.attachment as Record<string, unknown> | undefined) : undefined
    if (!a || typeof a !== 'object') continue
    if (a.type === 'prompt_snapshot') names(a.tools, out)
    else if (a.type === 'deferred_tools_record') { names(a.entries, out); names(a.nameOnlyAnnouncements, out) }
    else if (a.type === 'tool_offer_record') names(a.offered, out)
  }
  return out
}
