// Single-use upload tickets for terminal_files `out` (docs/decisions/20261201-terminal-shared-heavy-jobs.md): the AI
// names files in the chat's folder on the person's computer; the server gives the desktop app one ticket per file, the
// app asks the person on its bar, reads the file and sends its bytes once with PUT /api/terminal/files/:ticket through
// the team page's own session. The server keeps the bytes in a folder of the call until the call's result comes; the
// tool then saves them where the chat saves files, with every check a save there gets (chat/terminal-files.ts).
//   - a ticket is 32 random bytes (base64url), bound to the person, the window the call went to and the call;
//   - it ends at the call's deadline, when the call is over (revokeCall), or on first use;
//   - a file is at most TERMINAL_FILES_OUT_MAX_BYTES; all bytes kept or on their way on this server at most
//     TERMINAL_FILES_OUT_PENDING_BYTES: a file over either is refused (and what came of it removed), not queued.
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { TERMINAL_FILES_OUT_MAX_BYTES, TERMINAL_FILES_OUT_PENDING_BYTES } from '@mycel/shared/api'

export interface OutTicketInput {
  userId: string
  windowId: string
  callId: string
  /** the path the AI named, relative to the chat's folder on the computer */
  path: string
  /** epoch ms: the ticket is gone after this (the call's deadline) */
  expiresAt: number
}

interface Ticket extends OutTicketInput { id: string; file: string }

/** A file that came in for a call */
export interface OutReceived { path: string; file: string; size: number; sha256: string }

export type ReceiveResult = { ok: true; size: number; sha256: string } | { ok: false; why: 'not_found' | 'too_large' | 'busy' | 'failed' }

export class TerminalOutTickets {
  private tickets = new Map<string, Ticket>()
  /** what each call received, until the call takes it */
  private received = new Map<string, OutReceived[]>()
  /** calls whose files may still come (issue to take) */
  private live = new Set<string>()
  /** bytes kept or on their way */
  private pending = 0

  constructor(private now: () => number = Date.now, private maxFile = TERMINAL_FILES_OUT_MAX_BYTES, private maxPending = TERMINAL_FILES_OUT_PENDING_BYTES) {}

  /** Bytes kept or on their way now (tests). */
  get pendingBytes(): number { return this.pending }

  /** Tickets for one call's files: each file goes to `dir` (the call's own new folder) as its place in the list. */
  issue(dir: string, files: OutTicketInput[]): string[] {
    this.sweep()
    for (const f of files) this.live.add(f.callId)
    return files.map((f, i) => {
      const id = randomBytes(32).toString('base64url')
      this.tickets.set(id, { ...f, id, file: path.join(dir, String(i)) })
      return id
    })
  }

  /**
   * The bytes for a ticket of this person, once. `not_found` (the route answers 404 for every such case alike): no such
   * ticket, another person's (it stays usable), expired. `too_large` / `busy`: over a file's cap or the server's; the
   * ticket is used up and nothing is kept.
   */
  async receive(id: string, userId: string, windowId: string | null | undefined, body: AsyncIterable<Uint8Array>): Promise<ReceiveResult> {
    this.sweep()
    const t = this.tickets.get(id)
    // the person's own (the ticket itself is the protection: random, single use, until the call's deadline); the window
    // the call went to too (x-mycel-window, set by the team page, so it can be forged: not a security check of its own,
    // it only keeps a mixed-up call of another window apart). Any mismatch is the same 404 and the ticket stays usable
    if (!t || t.userId !== userId || !windowId || t.windowId !== windowId) return { ok: false, why: 'not_found' }
    this.tickets.delete(id)
    let size = 0
    let reserved = 0
    const hash = createHash('sha256')
    let out: fs.WriteStream | null = null
    const drop = () => { this.pending -= reserved; reserved = 0; try { fs.rmSync(t.file, { force: true }) } catch { /* gone */ } }
    try {
      out = fs.createWriteStream(t.file, { flags: 'wx', mode: 0o600 })
      await new Promise<void>((res, rej) => { out!.once('open', () => res()); out!.once('error', rej) })
      for await (const ch of body) {
        size += ch.length
        if (size > this.maxFile) { out.destroy(); drop(); return { ok: false, why: 'too_large' } }
        if (this.pending + ch.length > this.maxPending) { out.destroy(); drop(); return { ok: false, why: 'busy' } }
        this.pending += ch.length
        reserved += ch.length
        hash.update(ch)
        if (!out.write(ch)) await new Promise<void>((res) => out!.once('drain', () => res()))
      }
      await new Promise<void>((res, rej) => out!.end((e?: Error | null) => (e ? rej(e) : res())))
    } catch (e) {
      out?.destroy()
      drop()
      // the body over the route's own cap (http/route.ts boundedBody) is the same refusal
      return { ok: false, why: (e as { code?: unknown })?.code === 'payload_too_large' ? 'too_large' : 'failed' }
    }
    const sha256 = hash.digest('hex')
    // the call's files were taken (it ended) while the bytes came: nothing is kept
    if (!this.live.has(t.callId)) { drop(); return { ok: false, why: 'not_found' } }
    const list = this.received.get(t.callId) ?? []
    list.push({ path: t.path, file: t.file, size, sha256 })
    this.received.set(t.callId, list)
    return { ok: true, size, sha256 }
  }

  /** The call is over (its result came, it failed or was stopped): the tickets it did not use go. What it received
   * stays until take(). */
  revokeCall(callId: string): void {
    for (const t of [...this.tickets.values()]) if (t.callId === callId) this.tickets.delete(t.id)
  }

  /** What a call received, once (the caller saves it and removes the folder); its bytes no longer count. */
  take(callId: string): OutReceived[] {
    this.revokeCall(callId)
    this.live.delete(callId)
    const list = this.received.get(callId) ?? []
    this.received.delete(callId)
    for (const r of list) this.pending -= r.size
    return list
  }

  private sweep() {
    const now = this.now()
    for (const t of [...this.tickets.values()]) if (t.expiresAt <= now) this.tickets.delete(t.id)
  }
}
