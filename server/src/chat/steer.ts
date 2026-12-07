// Steering a running answer (docs/decisions/20261207-steer-running-answer.md; plan
// docs/AGENTS/plan/20261207-0147-background-work-and-steer.md, PR 4): a message the asker sends while their own answer
// runs goes INTO that answer, as Claude Code's queued input does, instead of waiting for it to end
// (chat/send-queue.ts).
//
// - Claude Code (login and managed): the turn runs with stream-json input and stdin kept open (engine/claude.ts
//   `input`, the launcher's input op, native.ts). A message goes in as one `priority: "next"` user line
//   (engine/input-line.ts); Claude Code reads it at its next tool boundary and replays it (`isReplay`). One written
//   when no tool call is left runs as a second turn of the same process: a second result, the same answer going on
//   (spike on the pinned 2.1.333, docs/AGENTS/evidence/20261207-steer-spike/). Stdin is closed once every line written
//   has come back and a result followed; a line that never came back (the engine ended first, Stop, an error) goes to
//   the queue instead.
// - The API engine (engine/api-agent.ts): the messages wait here and the server's own loop takes them at each round's
//   end, after the round's tool results.
// - Codex, a text-mode launch and a launcher without the op: none; messages wait in the queue as before.
//
// Steer text gets the server's framing (steerText): a fixed line before the person's words, so the line never starts
// with their text and a "/compact" stays their text (--disable-slash-commands stays on as well).
import type { LaunchHandle } from '../native'
import { inputLine } from '../engine/input-line'

/** The server's line in front of a message sent into a running answer: what it is, never a command. */
export const STEER_NOTE = '[The user sent this message while you were working on this answer. It is their own message: take it into account from here on, then go on with the answer.]'

/** A message sent into a running answer, as the engine reads it. */
export const steerText = (content: string) => `${STEER_NOTE}\n\n${content}`

/** One running answer's way in: a launch with input, or the API engine's loop. */
export interface SteerSink {
  readonly kind: 'claude' | 'api'
  /** true: the engine has it (it will read it); false: not taken (the queue then holds it) */
  write(id: string, text: string): Promise<boolean>
  /** no more messages: the ids taken and not delivered yet, oldest first (they go to the queue) */
  end(): string[]
  /** ids delivered so far, oldest first */
  readonly delivered: readonly string[]
}

/** No more input for this launch: its stdin closes (the engine ends after its result). A handle that cannot close it
 * (a test's wrapper, an older client) ends the engine instead: its answer is complete at its result. */
export function endInput(h: Pick<LaunchHandle, 'closeInput' | 'kill'> | null | undefined) {
  if (!h) return
  if (h.closeInput) h.closeInput()
  else h.kill()
}

/** how long a result with lines still unread waits for the engine to start on them before stdin is closed */
export const SETTLE_MS = 30_000

/**
 * One Claude Code launch with stream-json input. Its parser says how many user lines came back (replays: the launch's
 * own message first) and how many results came; `update` follows them. Stdin closes after a result when every line
 * written came back and none is on its way, or when the engine has not started on the rest within SETTLE_MS.
 */
export class ClaudeInput implements SteerSink {
  readonly kind = 'claude' as const
  /** ids taken by the launcher, oldest first */
  private sent: string[] = []
  private replays = 0
  private results = 0
  private writing = 0
  private closed = false
  private ended = false
  /** the engine ended a turn (a result) and has not started on another line since */
  private idle = false
  private settle: ReturnType<typeof setTimeout> | null = null
  delivered: string[] = []

  constructor(private handle: () => Pick<LaunchHandle, 'input' | 'closeInput' | 'kill'> | null, private o: { settleMs?: number; onDelivered?: (id: string) => void } = {}) {}

  async write(id: string, text: string): Promise<boolean> {
    const h = this.handle()
    const line = inputLine(text)
    if (this.closed || !h?.input || !line) return false
    this.writing++
    let ok = false
    try { ok = (await h.input(line)).ok } catch { ok = false } finally { this.writing-- }
    // the launcher took it before any close-input of ours (one connection, in order): the engine reads it, unless the
    // answer has already ended (end(): its fallback is done, so it goes to the queue now)
    if (ok && !this.ended) { this.sent.push(id); this.idle = false; this.stopSettle(); return true }
    this.maybeClose()
    return false
  }

  /** the parser's counts after a line of the engine */
  update(replays: number, results: number, failed: boolean) {
    if (this.ended) return
    for (; this.replays < replays; this.replays++) {
      // the first is the launch's own message
      if (this.replays === 0) continue
      const id = this.sent[this.delivered.length]
      if (id === undefined) continue
      this.delivered.push(id)
      this.idle = false
      this.stopSettle()
      this.o.onDelivered?.(id)
    }
    if (results > this.results) {
      this.results = results
      this.idle = true
      // (an error result too: Claude Code 2.1.333 still runs a line it read before it as a second turn, so stdin stays
      // open for it; nothing more is written once the answer is stopping, see the turn's steer())
      void failed
      this.maybeClose()
      // lines it has not read: it starts on them at once (a second turn); if it does not, stdin closes after a while
      if (!this.closed && this.delivered.length < this.sent.length && !this.settle) {
        this.settle = setTimeout(() => { this.settle = null; if (this.idle) this.close() }, this.o.settleMs ?? SETTLE_MS)
        ;(this.settle as { unref?: () => void }).unref?.()
      }
    }
  }

  private maybeClose() {
    if (!this.closed && this.idle && this.writing === 0 && this.delivered.length === this.sent.length) this.close()
  }
  private stopSettle() { if (this.settle) { clearTimeout(this.settle); this.settle = null } }
  private close() {
    if (this.closed) return
    this.closed = true
    this.stopSettle()
    try { endInput(this.handle()) } catch {}
  }

  end(): string[] {
    this.ended = true
    this.close()
    return this.sent.slice(this.delivered.length)
  }
}

/** The API engine's waiting messages: taken by its loop at a round's end (engine/api-agent.ts `steers`). */
export class ApiSteers implements SteerSink {
  readonly kind = 'api' as const
  private waiting: { id: string; text: string }[] = []
  private closed = false
  delivered: string[] = []
  constructor(private o: { onDelivered?: (id: string) => void } = {}) {}
  async write(id: string, text: string): Promise<boolean> {
    if (this.closed) return false
    this.waiting.push({ id, text })
    return true
  }
  /** what goes to the model now */
  take(): string[] {
    if (this.closed) return []
    const now = this.waiting
    this.waiting = []
    for (const w of now) { this.delivered.push(w.id); this.o.onDelivered?.(w.id) }
    return now.map((w) => w.text)
  }
  end(): string[] {
    this.closed = true
    const left = this.waiting.map((w) => w.id)
    this.waiting = []
    return left
  }
}

/** A queued message that may go into a running answer: plain text the person typed, nothing else (files, a side chat's
 * quote, text the app wrote and an old browser's stored queue wait for the answer's end as before). */
export function steerable(b: { content: string; attachmentIds?: readonly string[]; lead?: string; provenance?: { kind: string }; upload?: true }): boolean {
  return !!b.content.trim() && !b.attachmentIds?.length && !b.lead && (!b.provenance || b.provenance.kind === 'typed') && !b.upload
}
