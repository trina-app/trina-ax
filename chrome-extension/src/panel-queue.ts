// Messages the person sent in the side panel while an answer was still running (docs/AGENTS/plan/
// 20261221-0214-chrome-panel-send-queue.md). The team's AI keeps them on the team's server, the same queue as the web
// app (docs/decisions/20261207-server-send-queue.md: panel-trina.ts). This is the hold for an engine with no such server
// (the person's own Claude Code or Codex: panel-local.ts) and for a team server that does not take the panel's queue
// yet: the same rules, kept in the panel. When the answer ends they go as one message (texts joined by a blank line,
// the files together); Stop sends them too; an answer that failed pauses them until "Send now"; at most 10 wait.
import type { PanelQueue, PanelSend } from './panel-engine'

/** as the server's QUEUE_ITEMS_MAX (shared/src/api/entities.ts) */
export const HELD_MAX = 10

export class QueueFull extends Error { constructor() { super('queue_full') } }

interface Held { id: string; send: PanelSend }

/** one message from several: texts joined by a blank line, the files and pages of all; the first page and screenshot go
 * as they are, a later screenshot as a file */
export function combine(list: PanelSend[]): PanelSend {
  const files: File[] = []
  const attached: { id: string; name: string }[] = []
  let screenshot: Blob | null = null
  for (const s of list) {
    files.push(...(s.files ?? []))
    attached.push(...(s.attached ?? []))
    if (s.screenshot) {
      if (!screenshot) screenshot = s.screenshot
      else files.push(new File([s.screenshot], `screenshot-${files.length + 1}.png`, { type: 'image/png' }))
    }
  }
  const first = list[0]!
  return {
    text: list.map((s) => s.text.trim()).filter(Boolean).join('\n\n'),
    page: list.find((s) => s.page)?.page ?? null,
    screenshot,
    ...(files.length ? { files } : {}),
    ...(attached.length ? { attached } : {}),
    // all of it was the panel's own words only when every part was
    ...(list.every((s) => s.notTyped) ? { notTyped: true as const } : {}),
    ...(first.windowId !== undefined ? { windowId: first.windowId } : {}),
    ...(first.beforeSend ? { beforeSend: first.beforeSend } : {}),
  }
}

/** The panel's own hold, per chat. `send` makes the one message (the engine's own send); `emit` tells the screen. */
export class HeldQueue {
  private held = new Map<string, { items: Held[]; paused: PanelQueue['paused'] }>()
  private sending = new Set<string>()
  constructor(private readonly send: (chatId: string, m: PanelSend) => Promise<unknown>, private readonly emit: (chatId: string, q: PanelQueue) => void) {}

  view(chatId: string): PanelQueue {
    const q = this.held.get(chatId)
    return { items: (q?.items ?? []).map((h) => ({ id: h.id, content: h.send.text, attachments: [
      ...(h.send.attached ?? []).map((a) => ({ id: a.id, name: a.name, kind: 'file' })),
      ...(h.send.files ?? []).map((f, i) => ({ id: `${h.id}-${i}`, name: f.name, kind: 'file' })),
    ] })), paused: q?.paused ?? null, error: null }
  }

  has(chatId: string) { return (this.held.get(chatId)?.items.length ?? 0) > 0 }

  add(chatId: string, m: PanelSend): PanelQueue {
    const q = this.held.get(chatId) ?? { items: [], paused: null }
    if (q.items.length >= HELD_MAX) throw new QueueFull()
    q.items.push({ id: crypto.randomUUID(), send: m })
    this.held.set(chatId, q)
    return this.changed(chatId)
  }

  remove(chatId: string, itemId: string): PanelQueue {
    const q = this.held.get(chatId)
    if (q) {
      q.items = q.items.filter((h) => h.id !== itemId)
      if (!q.items.length) this.held.delete(chatId)
    }
    return this.changed(chatId)
  }

  /** the answer of this chat ended: done or stopped sends them (Stop sends them, as on the web); an error pauses them */
  ended(chatId: string, status: 'done' | 'stopped' | 'error' | string): void {
    const q = this.held.get(chatId)
    if (!q?.items.length || q.paused) return
    if (status === 'error') { q.paused = 'error'; this.changed(chatId); return }
    void this.flush(chatId)
  }

  /** they wait for "Send now" (a send that met a busy chat more than once) */
  pause(chatId: string): void {
    const q = this.held.get(chatId)
    if (!q?.items.length || q.paused) return
    q.paused = 'error'
    this.changed(chatId)
  }

  /** a paused hold goes when the running answer ends (Send now while one runs) */
  resume(chatId: string): PanelQueue {
    const q = this.held.get(chatId)
    if (q) q.paused = null
    return this.changed(chatId)
  }

  /** "Send now": a paused hold goes (the engine sends now; while an answer still runs, the caller waits for its end) */
  async sendNow(chatId: string): Promise<PanelQueue> {
    const q = this.held.get(chatId)
    if (q) q.paused = null
    await this.flush(chatId)
    return this.view(chatId)
  }

  private async flush(chatId: string) {
    const q = this.held.get(chatId)
    if (!q?.items.length || this.sending.has(chatId)) return
    this.sending.add(chatId)
    const taken = q.items
    this.held.delete(chatId)
    this.changed(chatId)
    try {
      await this.send(chatId, combine(taken.map((h) => h.send)))
    } catch {
      // never lost: back in front of anything added meanwhile, paused with Send now
      const now = this.held.get(chatId) ?? { items: [], paused: null }
      this.held.set(chatId, { items: [...taken, ...now.items], paused: 'error' })
      this.changed(chatId)
    } finally {
      this.sending.delete(chatId)
    }
  }

  private changed(chatId: string): PanelQueue {
    const v = this.view(chatId)
    this.emit(chatId, v)
    return v
  }
}
