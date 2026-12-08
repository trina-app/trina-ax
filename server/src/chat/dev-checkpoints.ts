// Local Claude Code checkpoints, the server's side (docs/decisions/20261208-local-claude-checkpoints.md; wire:
// shared/src/api/dev-checkpoints.ts). The desktop app captures the linked folder before and after each turn and sends
// what changed, paths and line counts only: it becomes the answer's "Changes" step (Step.changes). Undo happens in the
// folder, on the person's computer; then the page tells the server, which marks that answer's and every later answer's
// Changes step Undone and leaves a mark so the next Local Claude Code turn cuts the CLI's conversation back to before
// the undone turn (DevAgentRunArgs.rewind). No migration: the CLI's place per turn and the mark are chat_card_approvals
// rows (gone with the chat).
import type { Database } from 'bun:sqlite'
import type { DevAgentRunArgs, DevTurnChanges, Step } from '@mycel/shared/api'
import type { ChatRuntime } from './runtime'
import { publicStep, type StoredStep } from './store'
import { stepToOthers, type TurnExec } from './turn'

/** the Changes step's id in its answer */
export const CHANGES_STEP_ID = 'changes'
/** how long after its end a turn still takes its changes (the app captures after the CLI ended, Stop included) */
export const CHANGES_LATE_MS = 5 * 60_000
const CLI_KIND = 'devagent_cli'
const REWIND_KIND = 'devagent_rewind'
/** the note a fresh session starts with when the conversation cannot be cut back (the CLI's words: not shown in the app) */
export const REWIND_NOTE = 'Note: the user undid the file changes of earlier turns in this folder with the app\'s Undo. The files are back as they were before those turns; earlier edits are no longer there, so read the files again before relying on them.'

/** the Changes step of a turn (no content: the files' paths and counts) */
export function changesStep(c: DevTurnChanges): Pick<StoredStep, 'id' | 'kind' | 'tool' | 'label' | 'status' | 'changes'> {
  return { id: CHANGES_STEP_ID, kind: 'tool', tool: 'changes', label: `Changes · ${c.count}`, status: 'ok', changes: c }
}

// ---------------- the CLI's place per turn (for the cut-back) ----------------
/** The last CLI message of a turn's stream-json lines (an assistant line's uuid): where the conversation stood after it. */
export class CliTail {
  last: string | null = null
  see(line: string) {
    if (!line.includes('"assistant"') || !line.includes('"uuid"')) return
    try {
      const v = JSON.parse(line) as { type?: unknown; uuid?: unknown; parent_tool_use_id?: unknown }
      // (a sub-agent's line is not the main conversation's)
      if (v.type === 'assistant' && typeof v.uuid === 'string' && /^[A-Za-z0-9-]{1,100}$/.test(v.uuid) && !v.parent_tool_use_id) this.last = v.uuid
    } catch {}
  }
}

/** `session`: the CLI's session after the turn; `resumed`: the one it went on from (null: a fresh one); `at`: the
 * message it was cut back at (after an Undo), null when it went on from the end; `last`: its last message */
interface CliTurn { session: string | null; resumed: string | null; at?: string | null; last: string | null; stopped?: boolean }

/** Keep where the CLI's conversation stood after this turn: its session, the one it resumed, its last message. */
export function recordCliTurn(db: Database, o: { chatId: string; userId: string; turnId: string } & CliTurn) {
  // (stopped: the turn was cut off; its last message, when known, is still where its conversation stands)
  try {
    db.query('INSERT INTO chat_card_approvals (chat_id, user_id, kind, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(o.chatId, o.userId, CLI_KIND, o.turnId, JSON.stringify({ session: o.session, resumed: o.resumed, at: o.at ?? null, last: o.last, ...(o.stopped ? { stopped: true } : {}) }), new Date().toISOString())
  } catch {}
}

function cliTurn(db: Database, chatId: string, turnId: string): CliTurn | null {
  try {
    const r = db.query('SELECT detail FROM chat_card_approvals WHERE chat_id = ? AND kind = ? AND target = ? ORDER BY id DESC LIMIT 1').get(chatId, CLI_KIND, turnId) as { detail: string } | null
    return r ? JSON.parse(r.detail) as CliTurn : null
  } catch { return null }
}

/**
 * The next Local Claude Code turn of the chat after an Undo: the run's `resume` and `rewind` (clearRewind once the run
 * started). `resume`: the turn's own choice (the chat's last session when it continues it, else null). With a mark: the
 * session the undone turn resumed, cut at the message the turn before it ended with (forked), or a fresh session with
 * the note.
 */
export function rewindFor(db: Database, chatId: string, resume: string | null): { resume: string | null; rewind?: NonNullable<DevAgentRunArgs['rewind']> } {
  let mark: { session: string | null; at: string | null } | null = null
  try {
    const r = db.query('SELECT detail FROM chat_card_approvals WHERE chat_id = ? AND kind = ? ORDER BY id DESC LIMIT 1').get(chatId, REWIND_KIND) as { detail: string } | null
    if (r) mark = JSON.parse(r.detail)
  } catch { mark = null }
  if (!mark) return { resume }
  // a branch (an edited message) starts fresh anyway; a turn that goes on cuts back when it can
  if (resume && mark.session && mark.at) return { resume: mark.session, rewind: { at: mark.at, note: REWIND_NOTE } }
  return { resume: null, rewind: { at: null, note: REWIND_NOTE } }
}

/** A turn after an Undo ended: it went through (the mark is used up), or failed (the next turn starts a fresh session
 * with the note: the CLI may refuse the hidden flag). A stopped turn leaves the mark as it is. */
export function settleRewind(db: Database, chatId: string, ok: boolean) {
  try {
    if (ok) db.query('DELETE FROM chat_card_approvals WHERE chat_id = ? AND kind = ?').run(chatId, REWIND_KIND)
    else db.query('UPDATE chat_card_approvals SET detail = ? WHERE chat_id = ? AND kind = ?').run(JSON.stringify({ session: null, at: null }), chatId, REWIND_KIND)
  } catch {}
}

// ---------------- the desktop app's changes ----------------
/**
 * The changes of turn `turnId` of `userId`: on the running turn's answer (a step), or on the answer of a turn that
 * ended at most CHANGES_LATE_MS ago (Stop: the app captures once the CLI ended). 'retry': the turn is ending and its
 * answer is being written (the app sends again); 'not_found': not this person's Local Claude Code turn, or too late.
 * A second summary for the same turn is ignored.
 */
export function takeChanges(rt: ChatRuntime, running: TurnExec | null, turnId: string, userId: string, c: DevTurnChanges): 'ok' | 'retry' | 'not_found' {
  if (running) {
    if (!running.steps.some((s) => s.id === CHANGES_STEP_ID)) {
      const st = changesStep(c)
      running.addStep({ id: st.id, kind: st.kind, tool: st.tool, label: st.label, status: st.status })
      running.updateStep(CHANGES_STEP_ID, { changes: c })
    }
    return 'ok'
  }
  const exec = rt.execFor(turnId)
  if (exec) return exec.spec.userId === userId && exec.devAgent ? 'retry' : 'not_found'
  const t = rt.db.query("SELECT chat_id, ended_at FROM turns WHERE id = ? AND user_id = ? AND engine = 'local-claude' AND status NOT IN ('queued','running')").get(turnId, userId) as { chat_id: string; ended_at: string | null } | null
  if (!t?.ended_at || Date.now() - Date.parse(t.ended_at) > CHANGES_LATE_MS) return 'not_found'
  const m = rt.db.query("SELECT id, steps FROM messages WHERE turn_id = ? AND chat_id = ? AND role = 'assistant' ORDER BY created_at DESC LIMIT 1").get(turnId, t.chat_id) as { id: string; steps: string | null } | null
  if (!m) return 'not_found'
  let steps: StoredStep[] = []
  try { steps = JSON.parse(m.steps || '[]') as StoredStep[] } catch { steps = [] }
  if (!Array.isArray(steps)) steps = []
  if (steps.some((s) => s?.id === CHANGES_STEP_ID)) return 'ok'
  const now = new Date().toISOString()
  const step: StoredStep = { ...changesStep(c), startedAt: now, endedAt: now }
  steps.push(step)
  rt.db.query('UPDATE messages SET steps = ? WHERE id = ?').run(JSON.stringify(steps), m.id)
  rt.hub.publish(userId, { type: 'message.step', data: { chatId: t.chat_id, messageId: m.id, step: publicStep(step) } })
  return 'ok'
}

// ---------------- Undo ----------------
/**
 * The person undid answer `messageId`'s turn in their folder (the app restored it to that turn's "before" checkpoint,
 * so every later turn is undone too): that answer's and every later answer's Changes step in the chat say Undone, and
 * the next turn cuts the CLI's conversation back to before it. Returns the answers marked; null when the answer has no
 * Changes step with a checkpoint. The route checked the chat is the person's own private chat.
 */
export function markChangesUndone(rt: ChatRuntime, userId: string, chatId: string, messageId: string): string[] | null {
  const rows = rt.db.query("SELECT id, turn_id, steps, created_at FROM messages WHERE chat_id = ? AND role = 'assistant' ORDER BY created_at, id").all(chatId) as { id: string; turn_id: string | null; steps: string | null; created_at: string }[]
  const at = rows.findIndex((r) => r.id === messageId)
  if (at < 0) return null
  const parse = (s: string | null): StoredStep[] => { try { const v = JSON.parse(s || '[]'); return Array.isArray(v) ? v : [] } catch { return [] } }
  const first = parse(rows[at]!.steps).find((s) => s?.id === CHANGES_STEP_ID)
  if (!first?.changes || first.changes.before === null) return null
  const marked: string[] = []
  for (const r of rows.slice(at)) {
    const steps = parse(r.steps)
    const st = steps.find((s) => s?.id === CHANGES_STEP_ID)
    if (!st?.changes || st.undone || st.status === 'running') continue
    st.undone = true
    rt.db.query('UPDATE messages SET steps = ? WHERE id = ?').run(JSON.stringify(steps), r.id)
    marked.push(r.id)
    const step: Step = publicStep(st)
    rt.hub.publish(userId, { type: 'message.step', data: { chatId, messageId: r.id, step } })
    stepToOthers(rt, chatId, r.id, userId, st)
  }
  // where the CLI's conversation goes back to: the session the undone turn resumed, at the message the turn before it
  // (in that session) ended with; none known: a fresh session with the note
  const undone = rows[at]!.turn_id ? cliTurn(rt.db, chatId, rows[at]!.turn_id!) : null
  let session: string | null = null, cut: string | null = null
  if (undone?.resumed && undone.at) { session = undone.resumed; cut = undone.at }
  else if (undone?.resumed) {
    for (const r of rows.slice(0, at).reverse()) {
      const prev = r.turn_id ? cliTurn(rt.db, chatId, r.turn_id) : null
      // the turn just before in that session: its last message, or (a stopped turn with none known) no cut: fresh
      if (prev?.session === undone.resumed) { if (prev.last) { session = undone.resumed; cut = prev.last } break }
    }
  }
  rt.db.transaction(() => {
    rt.db.query('DELETE FROM chat_card_approvals WHERE chat_id = ? AND kind = ?').run(chatId, REWIND_KIND)
    rt.db.query('INSERT INTO chat_card_approvals (chat_id, user_id, kind, target, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(chatId, userId, REWIND_KIND, '', JSON.stringify({ session, at: cut }), new Date().toISOString())
  })()
  return marked
}
