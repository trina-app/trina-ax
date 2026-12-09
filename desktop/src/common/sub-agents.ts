// The sub-agents of a Local Claude Code turn, read from the CLI's own stream-json lines on this computer
// (docs/decisions/20261209-folder-panel-agents.md): each Agent / Task call (its id, its description, the call it runs
// under), when it started, and how it ended. The folder panel shows them as T3 Code's Lineage section. The team page
// is never asked: this list comes only from the CLI the app started. Pure (no Electron, no clock of its own).

/** at most this many rows (the first ones a turn started: later ones are left out) */
export const SUB_AGENTS_MAX = 20
/** a title is cut to this many characters */
export const SUB_AGENT_TITLE_MAX = 120
/** an id the CLI gives a tool call ("toolu_01…"): short, plain */
const ID = /^[A-Za-z0-9_-]{1,100}$/

export type SubAgentStatus = 'running' | 'done' | 'failed'
export interface SubAgentView {
  /** the Agent call's tool_use id (the team page's step of the sub-task has this id) */
  id: string
  /** its description (or its type); '' when the CLI named neither */
  title: string
  /** the Agent call it runs under (a sub-agent's own sub-agent), when that one is in the list */
  parentId?: string
  status: SubAgentStatus
  /** epoch ms */
  startedAt: number
  endedAt?: number
}

/** the Agent tool (Task in older CLIs) */
const isAgentTool = (name: unknown) => name === 'Agent' || name === 'Task'

/** one line, no control characters, at most SUB_AGENT_TITLE_MAX characters */
export function subAgentTitle(s: unknown): string {
  if (typeof s !== 'string') return ''
  const one = s.replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').replace(/\s+/g, ' ').trim()
  const chars = [...one]
  return chars.length > SUB_AGENT_TITLE_MAX ? `${chars.slice(0, SUB_AGENT_TITLE_MAX - 1).join('')}…` : one
}

export class SubAgentTracker {
  private rows: SubAgentView[] = []
  private byId = new Map<string, SubAgentView>()

  /** the list now (copies) */
  list(): SubAgentView[] {
    return this.rows.map((r) => ({ ...r }))
  }

  /** One stdout line of the CLI. true: the list changed. */
  push(line: string, now: number): boolean {
    let ev: any
    try { ev = JSON.parse(line) } catch { return false }
    if (!ev || typeof ev !== 'object') return false
    const content = ev.message && Array.isArray(ev.message.content) ? ev.message.content as unknown[] : null
    if (!content) return false
    let changed = false
    if (ev.type === 'assistant') {
      const parent = typeof ev.parent_tool_use_id === 'string' && this.byId.has(ev.parent_tool_use_id) ? ev.parent_tool_use_id as string : undefined
      for (const b of content as any[]) {
        if (!b || b.type !== 'tool_use' || !isAgentTool(b.name) || typeof b.id !== 'string' || !ID.test(b.id)) continue
        if (this.byId.has(b.id) || this.rows.length >= SUB_AGENTS_MAX) continue
        const input = b.input && typeof b.input === 'object' ? b.input : {}
        const title = subAgentTitle(input.description) || subAgentTitle(input.subagent_type)
        const row: SubAgentView = { id: b.id, title, ...(parent ? { parentId: parent } : {}), status: 'running', startedAt: now }
        this.rows.push(row)
        this.byId.set(b.id, row)
        changed = true
      }
    } else if (ev.type === 'user') {
      const results = (content as any[]).filter((b) => b && b.type === 'tool_result' && typeof b.tool_use_id === 'string')
      for (const b of results) {
        const row = this.byId.get(b.tool_use_id)
        if (!row || row.status !== 'running') continue
        // an error result, or the CLI's own result saying the sub-agent did not complete
        const r = results.length === 1 ? ev.tool_use_result : undefined
        const notDone = typeof r === 'string' || (r && typeof r === 'object' && typeof r.status === 'string' && r.status !== 'completed')
        row.status = b.is_error === true || notDone ? 'failed' : 'done'
        row.endedAt = now
        changed = true
      }
    }
    return changed
  }

  /** The CLI's process ended: what still runs ended with it (done when the turn ended well, else failed). true: changed. */
  end(ok: boolean, now: number): boolean {
    let changed = false
    for (const r of this.rows) {
      if (r.status !== 'running') continue
      r.status = ok ? 'done' : 'failed'
      r.endedAt = now
      changed = true
    }
    return changed
  }
}

/** A list from elsewhere in the app (IPC): checked again, capped, the same shape or nothing. */
export function subAgentsOf(raw: unknown): SubAgentView[] {
  if (!Array.isArray(raw)) return []
  const out: SubAgentView[] = []
  const ids = new Set<string>()
  for (const x of raw.slice(0, SUB_AGENTS_MAX)) {
    if (!x || typeof x !== 'object') continue
    const r = x as Record<string, unknown>
    if (typeof r.id !== 'string' || !ID.test(r.id) || ids.has(r.id)) continue
    if (r.status !== 'running' && r.status !== 'done' && r.status !== 'failed') continue
    if (typeof r.startedAt !== 'number' || !Number.isFinite(r.startedAt)) continue
    const ended = typeof r.endedAt === 'number' && Number.isFinite(r.endedAt) ? r.endedAt : undefined
    const parent = typeof r.parentId === 'string' && ids.has(r.parentId) ? r.parentId : undefined
    ids.add(r.id)
    out.push({ id: r.id, title: subAgentTitle(r.title), ...(parent ? { parentId: parent } : {}), status: r.status, startedAt: r.startedAt, ...(ended !== undefined ? { endedAt: ended } : {}) })
  }
  return out
}

/** T3's compact elapsed time: 42s, 5m, 1.5h, 12h (the words come from the panel's locale) */
export function elapsedParts(ms: number): { unit: 's' | 'm' | 'h'; n: string } {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return { unit: 's', n: String(s) }
  const m = Math.floor(s / 60)
  if (m < 60) return { unit: 'm', n: String(m) }
  if (m >= 600) return { unit: 'h', n: String(Math.floor(m / 60)) }
  return { unit: 'h', n: String(Math.floor(m / 6) / 10) }
}
