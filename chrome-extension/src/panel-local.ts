// The person's own Claude Code or Codex as an engine of the side panel (docs/decisions/20261129-chrome-local-engines.md).
// It has the shape of the panel's engine (send, stream events, cancel, chats: panel-engine.ts of the side panel) and
// talks to the desktop app over the native helper (shared/src/local-engine.ts): `engine.status` as one message, each
// answer on its own port (`connectNative`), Stop as `engine.cancel` on that port. Closing the panel closes the port,
// and the app stops the answer. The chats (title, the CLI's session id, the last messages) live in this profile's
// chrome.storage.local only; the team server never sees them.
import { CHROME_NATIVE_HOST } from '../../shared/src/chrome-native'
import { LOCAL_ENGINE_LIMITS, LocalEngineEvent, LocalEngineStatus, LocalSetupResult, type LocalEngineId, type LocalEngineMcp, type LocalEnginePage } from '../../shared/src/local-engine'
import { fill, uiLanguage } from './i18n'
import { LOCAL_MESSAGES, type LocalMessageKey } from './local-messages'
import { LOCALES, type Locale } from './messages'
import { loadLink, type LinkInfo } from './state'
import { HeldQueue } from './panel-queue'
import type { PanelQueue, PanelSend } from './panel-engine'

// ---------------------------------------------------------------- the panel's engine shape (panel-engine.ts)
export interface LocalStep { id: string; label: string; status: 'running' | 'ok' | 'error' }
export interface LocalMessage {
  id: string
  chatId: string
  role: 'user' | 'assistant'
  content: string
  attachments: { id: string; name: string; kind: string }[]
  steps: LocalStep[]
  status: 'streaming' | 'done' | 'error' | 'stopped'
  createdAt: string
  error?: { message?: string } | null
}
export interface LocalChat { id: string; title: string; updatedAt: string; runState: 'idle' | 'queued' | 'running'; shared: boolean }
export type LocalEvent =
  | { type: 'message'; message: LocalMessage }
  | { type: 'delta'; chatId: string; messageId: string; offset: number; text: string; reset?: true }
  | { type: 'step'; chatId: string; messageId: string; step: LocalStep }
  | { type: 'done'; chatId: string; message: LocalMessage }
  | { type: 'chat'; chatId: string; chat: LocalChat | null }
  | { type: 'queue'; chatId: string; queue: PanelQueue }
  | { type: 'state' }
export type LocalEngineState = { ready: true } | { ready: false; title: string; body?: string; steps?: string[]; retry?: boolean }
/** the line under the composer while browser tools are off: plain words, the Set up button (none while it runs), and
 * the last setup's result when it did not connect */
export interface LocalNote { text: string; action?: string; running?: true; result?: string }
export interface LocalSend { text: string; page?: { title: string; url: string; selection?: string; blocked?: true } | null; screenshot?: Blob | null; files?: File[]; beforeSend?: (chatId: string) => Promise<void>; windowId?: number | null }
/** why it cannot answer yet, as the desktop app said (null: it can, or not asked yet) */
export type LocalBlock = 'no_app' | 'old_app' | 'unsupported' | 'missing' | 'signed_out' | null

// ---------------------------------------------------------------- what it uses (tests give their own)
export interface NativePort {
  postMessage(m: unknown): void
  disconnect(): void
  onMessage: { addListener(f: (m: unknown) => void): void }
  onDisconnect: { addListener(f: () => void): void }
}
export interface LocalDeps {
  sendNative: (m: unknown) => Promise<unknown>
  connectNative: () => NativePort
  store: { get(k: string): Promise<Record<string, unknown>>; set(o: Record<string, unknown>): Promise<void> }
  link: () => Promise<Pick<LinkInfo, 'origin' | 'label' | 'locale'> | null>
  now?: () => number
  /** Chrome's name for this computer's system (chrome.runtime.getPlatformInfo: mac, win, linux, cros…) */
  platform?: () => Promise<string>
  /** a one-time key for this send's tab in front (panel-targets.ts mintPanelKey), and its end */
  panelKey?: (chatId: string, windowId: number) => Promise<string | null>
  panelKeyEnd?: (key: string) => void
}
const chromeDeps = (): LocalDeps => ({
  sendNative: (m) => chrome.runtime.sendNativeMessage(CHROME_NATIVE_HOST, m),
  connectNative: () => chrome.runtime.connectNative(CHROME_NATIVE_HOST) as unknown as NativePort,
  store: { get: (k) => chrome.storage.local.get(k), set: (o) => chrome.storage.local.set(o) },
  link: () => loadLink(),
  platform: () => chrome.runtime.getPlatformInfo().then((p) => p.os),
  panelKey: (chatId, windowId) => chrome.runtime.sendMessage({ type: 'panel.key', chatId, windowId }).then((k: unknown) => (typeof k === 'string' ? k : null), () => null),
  panelKeyEnd: (key) => { void chrome.runtime.sendMessage({ type: 'panel.keyEnd', key }).catch(() => {}) },
})

const NAMES: Record<LocalEngineId, string> = { 'claude-code': 'Claude Code', codex: 'Codex' }
const DESCRIBE: Record<LocalEngineId, LocalMessageKey> = { 'claude-code': 'localDescClaude', codex: 'localDescCodex' }
const COMMAND: Record<LocalEngineId, string> = { 'claude-code': 'claude', codex: 'codex' }
const CHATS_MAX = 30
const MESSAGES_MAX = 40
const CONTENT_MAX = 40_000
const CANCEL_GRACE_MS = 3000
/** the app waits 3 minutes for the sign-in page; a little more here, then the panel gives up waiting */
const SETUP_WAIT_MS = 4 * 60_000

interface StoredChat { id: string; title: string; updatedAt: string; sessionId?: string; messages: LocalMessage[] }

const toLocale = (lang: string): Locale => {
  const l = lang.replace('-', '_')
  if ((LOCALES as readonly string[]).includes(l)) return l as Locale
  if (l.startsWith('zh')) return 'zh_CN'
  const two = l.slice(0, 2)
  return (LOCALES as readonly string[]).includes(two) ? (two as Locale) : 'en'
}
export const lt = (key: LocalMessageKey, subs: string[] = []) => fill(LOCAL_MESSAGES[toLocale(uiLanguage())][key], subs)

const rand = () => {
  const b = new Uint8Array(16)
  crypto.getRandomValues(b)
  return [...b].map((x) => x.toString(16).padStart(2, '0')).join('')
}
const cut = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s)

export class LocalEngine {
  private st: LocalEngineState
  private mcp: LocalEngineMcp | null = null
  private listeners = new Set<(e: LocalEvent) => void>()
  private runs = new Map<string, { port: NativePort; runId: string; message: LocalMessage; ended: boolean; key?: string }>()
  /** the desktop app takes a panel key with engine.run (its status said so: docs/decisions/20261218-panel-local-tab.md) */
  private keys = false
  private d: LocalDeps
  private origin: string | null = null
  private setupRunning = false
  private setupError: string | null = null
  private block: LocalBlock = null
  /** words only: no screenshot or file goes to the CLI from the panel */
  readonly takesFiles = false
  /** messages sent while an answer runs: held here (no server) and sent as one when it ends (panel-queue.ts) */
  private readonly held = new HeldQueue((chatId, m) => this.send(chatId, m as LocalSend), (chatId, queue) => this.emit({ type: 'queue', chatId, queue }))

  constructor(readonly id: LocalEngineId, deps?: Partial<LocalDeps>) {
    this.d = { ...chromeDeps(), ...deps } as LocalDeps
    this.st = { ready: false, title: lt('localLoading') }
  }
  label(): string { return NAMES[this.id] }
  describe(): string { return lt(DESCRIBE[this.id]) }
  /** no desktop app, or one that does not run engines on this system: it cannot be picked (the reason instead of the
   * line); an older app, no CLI or a CLI signed out: it can, and its screen gives the steps */
  availability(): { disabled?: string; hint?: string } {
    if (this.block === 'no_app' || this.block === 'unsupported') return { disabled: lt('localNeedsApp') }
    if (this.block && !this.st.ready) return { hint: this.st.title }
    return {}
  }
  state(): LocalEngineState { return this.st }
  private now() { return this.d.now ? this.d.now() : Date.now() }
  private emit(e: LocalEvent) { for (const f of this.listeners) try { f(e) } catch { /* one screen's error */ } }
  subscribe(f: (e: LocalEvent) => void): () => void { this.listeners.add(f); return () => { this.listeners.delete(f) } }

  /** the line under the composer while browser tools are off (null: they are on): plain words and one Set up button;
   * the desktop app does the rest (adds <app> to the CLI, opens the CLI's sign-in page in the browser) */
  note(): LocalNote | null {
    if (this.setupRunning) return { text: lt('localSetupRunning'), running: true }
    if (!this.mcp || this.mcp.state === 'ready' || !this.origin) return null
    const name = NAMES[this.id]
    return {
      text: lt(this.mcp.state === 'signin' ? 'localMcpSignin' : 'localMcpMissing', [name]),
      action: lt('localSetupButton'),
      ...(this.setupError ? { result: this.setupError } : {}),
    }
  }

  /** Set up: one request to the desktop app on its own port (it waits on the sign-in in the browser), then the status
   * again so the note goes away; a refusal (an older app), no app, or a setup that did not connect: one plain line */
  async setup(): Promise<void> {
    if (this.setupRunning || !this.origin) return
    this.setupRunning = true
    this.setupError = null
    this.emit({ type: 'state' })
    const name = NAMES[this.id]
    const reply = await new Promise<unknown>((resolve) => {
      let port: NativePort
      try { port = this.d.connectNative() } catch { return resolve(null) }
      let done = false
      const end = (m: unknown) => { if (done) return; done = true; clearTimeout(t); try { port.disconnect() } catch { /* gone */ } resolve(m) }
      const t = setTimeout(() => end(null), SETUP_WAIT_MS)
      port.onMessage.addListener((m) => end(m))
      port.onDisconnect.addListener(() => end(null))
      try { port.postMessage({ type: 'engine.setup', engine: this.id, origin: this.origin }) } catch { end(null) }
    })
    const r = LocalSetupResult.safeParse(reply)
    const reason = (reply as { type?: unknown; reason?: unknown } | null)?.type === 'error' ? (reply as { reason?: unknown }).reason : null
    this.setupRunning = false
    if (r.success && r.data.ok) this.setupError = null
    else if (r.success) {
      const e = r.data.error
      this.setupError = e === 'timeout' ? lt('localSetupTimeout') : e === 'not_installed' || e === 'signed_out' || e === 'unsupported' ? null : lt('localSetupFailed', [name])
    } else this.setupError = reason === 'refused' ? lt('localSetupOldApp') : lt('localSetupNoApp')
    // the app asked the CLI again after the setup: the note goes (connected) or stays with the button
    if (r.success || reason !== 'refused') await this.start()
    this.emit({ type: 'state' })
  }

  /** No answer from a desktop app. On a Mac, Windows and Linux: install or open it (the same steps everywhere, no
   * system named: the app's own answer decides the rest, docs/decisions/20261203-local-engines-winlinux.md). ChromeOS
   * and any other system has no desktop app: say so. */
  private async noApp(name: string, steps: boolean) {
    // (a system Chrome cannot name counts as one with the app: the steps)
    const os = await Promise.resolve().then(() => this.d.platform?.() ?? 'mac').catch(() => 'mac')
    if (os !== 'mac' && os !== 'win' && os !== 'linux') {
      this.block = 'unsupported'
      return this.set({ ready: false, title: lt('localUnsupportedTitle'), body: lt('localUnsupportedBody', [name]) })
    }
    this.block = 'no_app'
    this.set({ ready: false, title: lt('localNoAppTitle'), body: lt('localNoAppBody', [name]), ...(steps ? { steps: [lt('localNoApp1'), lt('localNoApp2')] } : {}), retry: true })
  }

  /** ask the desktop app whether this CLI can answer here (retry: ask the CLI again, not the app's cache) */
  async start(): Promise<void> {
    const fresh = !this.st.ready && this.st.title !== lt('localLoading')
    const name = NAMES[this.id]
    const l = await this.d.link().catch(() => null)
    this.origin = l?.origin ?? null
    if (!this.origin) return this.noApp(name, false)
    let reply: unknown
    try { reply = await this.d.sendNative({ type: 'engine.status', engine: this.id, origin: this.origin, ...(fresh ? { fresh: true } : {}) }) } catch { reply = { type: 'error', reason: 'app_not_running' } }
    const s = LocalEngineStatus.safeParse(reply)
    if (!s.success) {
      const reason = (reply as { reason?: unknown } | null)?.reason
      // an app that answers but knows no engines (older), else no app at all
      if (reason !== 'refused') return this.noApp(name, true)
      this.block = 'old_app'
      this.set({ ready: false, title: lt('localOldAppTitle'), body: lt('localOldAppBody', [name]), retry: true })
      return
    }
    this.mcp = s.data.mcp ?? null
    this.keys = s.data.panelKey === true
    this.block = s.data.ready ? null : s.data.block === 'unsupported' ? 'unsupported' : s.data.block === 'signed_out' ? 'signed_out' : s.data.block === 'old_app' ? 'old_app' : 'missing'
    if (s.data.ready) return this.set({ ready: true })
    const cmd = COMMAND[this.id]
    if (s.data.block === 'unsupported') return this.set({ ready: false, title: lt('localUnsupportedTitle'), body: lt('localUnsupportedBody', [name]) })
    if (s.data.detail && s.data.block === 'not_installed') return this.set({ ready: false, title: lt('localMissingTitle', [name]), body: s.data.detail, steps: [lt(this.id === 'codex' ? 'localMissingCodex1' : 'localMissingClaude1'), lt('localMissing3')], retry: true })
    if (s.data.block === 'signed_out') return this.set({ ready: false, title: lt('localSignedOutTitle', [name]), body: lt('localSignedOutBody', [name]), steps: [lt('localSignedOut1', [this.id === 'codex' ? 'codex login' : 'claude']), lt('localSignedOut2')], retry: true })
    this.set({ ready: false, title: lt('localMissingTitle', [name]), steps: [lt(this.id === 'codex' ? 'localMissingCodex1' : 'localMissingClaude1'), lt('localMissing2', [cmd]), lt('localMissing3')], retry: true })
  }
  private set(s: LocalEngineState) { this.st = s; this.emit({ type: 'state' }) }

  // ---------------------------------------------------------------- chats (this profile only)
  private key() { return `localChats:${this.id}` }
  private async chats(): Promise<StoredChat[]> {
    const got = (await this.d.store.get(this.key()).catch(() => ({} as Record<string, unknown>)))[this.key()]
    return Array.isArray(got) ? (got as StoredChat[]) : []
  }
  private async save(c: StoredChat) {
    const all = (await this.chats()).filter((x) => x.id !== c.id)
    c.messages = c.messages.slice(-MESSAGES_MAX).map((m) => ({ ...m, content: cut(m.content, CONTENT_MAX) }))
    all.unshift(c)
    await this.d.store.set({ [this.key()]: all.slice(0, CHATS_MAX) }).catch(() => {})
  }
  private view(c: StoredChat): LocalChat {
    return { id: c.id, title: c.title, updatedAt: c.updatedAt, runState: this.runs.has(c.id) ? 'running' : 'idle', shared: false }
  }
  async recentChats(): Promise<LocalChat[]> {
    return (await this.chats()).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).map((c) => this.view(c))
  }
  async openChat(id: string): Promise<{ chat: LocalChat; messages: LocalMessage[]; cards: never[] }> {
    const c = (await this.chats()).find((x) => x.id === id)
    if (!c) throw new Error('not_found')
    const live = this.runs.get(id)
    const messages = c.messages.map((m) => (live && m.id === live.message.id ? live.message : m))
    return { chat: this.view(c), messages, cards: [] }
  }

  // ---------------------------------------------------------------- an answer
  async send(chatId: string | null, m: LocalSend): Promise<{ chat: LocalChat; messages: LocalMessage[]; queue?: PanelQueue }> {
    if (!this.st.ready || !this.origin) throw new Error('not_ready')
    const text = cut(m.text.trim(), LOCAL_ENGINE_LIMITS.text)
    if (!text) throw new Error(m.screenshot ? 'no_screenshot' : 'empty')
    const all = await this.chats()
    // still answering: the message waits and goes when the answer ends (never "busy")
    if (chatId && this.runs.has(chatId) && all.some((c) => c.id === chatId)) return { chat: this.view(all.find((c) => c.id === chatId)!), messages: [], queue: this.held.add(chatId, { ...m, text } as PanelSend) }
    const nowIso = new Date(this.now()).toISOString()
    const chat: StoredChat = (chatId && all.find((c) => c.id === chatId)) || { id: `local-${rand()}`, title: cut(text.replace(/\s+/g, ' '), 60), updatedAt: nowIso, messages: [] }
    await m.beforeSend?.(chat.id).catch(() => {})
    const user: LocalMessage = { id: `u-${rand()}`, chatId: chat.id, role: 'user', content: text, attachments: [], steps: [], status: 'done', createdAt: nowIso }
    const answer: LocalMessage = { id: `a-${rand()}`, chatId: chat.id, role: 'assistant', content: '', attachments: [], steps: [], status: 'streaming', createdAt: nowIso }
    chat.messages.push(user, answer)
    chat.updatedAt = nowIso
    await this.save(chat)
    const link = await this.d.link().catch(() => null)
    const page: LocalEnginePage | undefined = m.page ? { title: cut(m.page.title, LOCAL_ENGINE_LIMITS.title), url: cut(m.page.url, LOCAL_ENGINE_LIMITS.url), ...(m.page.selection && !m.page.blocked ? { selection: cut(m.page.selection, LOCAL_ENGINE_LIMITS.selection) } : {}) } : undefined
    const runId = rand()
    // the tab in front for its browser calls: only with the team's browser tools, to an app that takes the key
    // (the worker notes the tab in front now and makes the key in one step: never a key for an earlier message's tab)
    const key = this.keys && this.mcp?.state === 'ready' && typeof m.windowId === 'number' ? await this.d.panelKey?.(chat.id, m.windowId).catch(() => null) ?? null : null
    let port: NativePort
    try { port = this.d.connectNative() } catch { if (key) this.d.panelKeyEnd?.(key); return this.fail(chat, answer, lt('localAppGone')) }
    const run = { port, runId, message: answer, ended: false, ...(key ? { key } : {}) }
    this.runs.set(chat.id, run)
    port.onMessage.addListener((raw) => this.onEvent(chat, run, raw))
    port.onDisconnect.addListener(() => { if (!run.ended) void this.finish(chat, run, 'error', { message: lt('localAppGone') }) })
    port.postMessage({
      type: 'engine.run', engine: this.id, runId, origin: this.origin, text,
      ...(page ? { page } : {}),
      ...(link?.label ? { profile: cut(link.label, LOCAL_ENGINE_LIMITS.profile) } : {}),
      ...(chat.sessionId ? { resume: chat.sessionId } : {}),
      ...(key ? { panelKey: key } : {}),
      ...(link?.locale && /^[a-z]{2}$/.test(link.locale) ? { locale: link.locale } : {}),
    })
    this.emit({ type: 'chat', chatId: chat.id, chat: this.view(chat) })
    return { chat: this.view(chat), messages: [user, answer] }
  }

  private async fail(chat: StoredChat, answer: LocalMessage, message: string) {
    answer.status = 'error'
    answer.error = { message }
    await this.save(chat)
    return { chat: this.view(chat), messages: chat.messages.slice(-2) }
  }

  private onEvent(chat: StoredChat, run: { port: NativePort; runId: string; message: LocalMessage; ended: boolean }, raw: unknown) {
    const p = LocalEngineEvent.safeParse(raw)
    const msg = run.message
    if (!p.success) {
      // the helper's own refusal (no app at its socket, not our app): the answer ends with words
      const reason = (raw as { type?: unknown; reason?: unknown } | null)?.type === 'error' ? (raw as { reason?: unknown }).reason : null
      if (reason) void this.finish(chat, run, 'error', { message: reason === 'refused' ? lt('localOldAppBody', [NAMES[this.id]]) : lt('localAppGone') })
      return
    }
    const e = p.data
    if (e.runId !== run.runId) return
    if (e.type === 'engine.text') {
      const offset = msg.content.length
      msg.content = cut(msg.content + e.text, CONTENT_MAX)
      this.emit({ type: 'delta', chatId: chat.id, messageId: msg.id, offset, text: e.text })
    } else if (e.type === 'engine.step') {
      const i = msg.steps.findIndex((s) => s.id === e.step.id)
      if (i >= 0) msg.steps[i] = e.step
      else msg.steps.push(e.step)
      this.emit({ type: 'step', chatId: chat.id, messageId: msg.id, step: e.step })
    } else if (e.type === 'engine.ask') {
      // Trina's approval page for a site: a link in the answer (opens in a new tab: the person's own team page)
      const add = `${msg.content ? '\n\n' : ''}[${lt('localApprove')}](${e.url})\n\n`
      const offset = msg.content.length
      msg.content += add
      this.emit({ type: 'delta', chatId: chat.id, messageId: msg.id, offset, text: add })
    } else {
      if (e.sessionId) chat.sessionId = e.sessionId
      const words = e.status === 'stopped' ? null
        : e.error === 'busy' ? lt('localBusy')
        : e.error === 'too_long' ? lt('localTooLong')
        : e.error === 'signed_out' ? lt('localSignedOutBody', [NAMES[this.id]])
        : e.error === 'not_installed' ? lt('localMissingTitle', [NAMES[this.id]])
        : e.status === 'error' ? `${lt('localFailed', [NAMES[this.id]])}${e.detail ? ` ${e.detail}` : ''}` : null
      void this.finish(chat, run, e.status, words ? { message: words } : null)
      // a sign-in that ended or a CLI that went away: the panel shows the steps again
      if (e.error === 'signed_out' || e.error === 'not_installed') void this.start()
    }
  }

  private async finish(chat: StoredChat, run: { port: NativePort; runId: string; message: LocalMessage; ended: boolean; key?: string }, status: LocalMessage['status'], error: { message: string } | null) {
    if (run.ended) return
    run.ended = true
    // the answer is over: its key gives no tab any more
    if (run.key) this.d.panelKeyEnd?.(run.key)
    if (this.runs.get(chat.id) === run) this.runs.delete(chat.id)
    const msg = run.message
    msg.status = status
    for (const s of msg.steps) if (s.status === 'running') s.status = status === 'done' ? 'ok' : 'error'
    if (error) msg.error = error
    if (status === 'stopped' && !msg.content) msg.content = lt('localStopped')
    try { run.port.disconnect() } catch { /* gone */ }
    const stored = (await this.chats()).find((c) => c.id === chat.id) ?? chat
    stored.sessionId = chat.sessionId ?? stored.sessionId
    stored.updatedAt = new Date(this.now()).toISOString()
    stored.messages = stored.messages.map((m) => (m.id === msg.id ? msg : m))
    if (!stored.messages.some((m) => m.id === msg.id)) stored.messages.push(msg)
    await this.save(stored)
    this.emit({ type: 'done', chatId: chat.id, message: msg })
    this.emit({ type: 'chat', chatId: chat.id, chat: this.view(stored) })
    // what waited for this answer goes now (an error pauses it: Send now)
    this.held.ended(chat.id, status)
  }

  // ---------------------------------------------------------------- messages that wait for the answer
  async queued(chatId: string): Promise<PanelQueue> { return this.held.view(chatId) }
  async enqueue(chatId: string, m: LocalSend): Promise<PanelQueue> {
    const text = cut(m.text.trim(), LOCAL_ENGINE_LIMITS.text)
    if (!text) throw new Error('empty')
    // no answer runs any more (it ended a moment ago): it goes now
    if (!this.runs.has(chatId)) { await this.send(chatId, m); return this.held.view(chatId) }
    return this.held.add(chatId, { ...m, text } as PanelSend)
  }
  async unqueue(chatId: string, itemId: string): Promise<PanelQueue> { return this.held.remove(chatId, itemId) }
  async sendQueuedNow(chatId: string): Promise<PanelQueue> {
    // an answer runs: they go when it ends
    return this.runs.has(chatId) ? this.held.resume(chatId) : this.held.sendNow(chatId)
  }

  /** Stop: the app ends the CLI and answers `stopped`; no answer in a moment: the port closes (the app stops it too) */
  async cancel(chatId: string): Promise<void> {
    const run = this.runs.get(chatId)
    if (!run) return
    try { run.port.postMessage({ type: 'engine.cancel', runId: run.runId }) } catch { /* closed */ }
    setTimeout(() => {
      if (run.ended) return
      void this.chats().then((all) => this.finish(all.find((c) => c.id === chatId) ?? { id: chatId, title: '', updatedAt: '', messages: [] }, run, 'stopped', null))
    }, CANCEL_GRACE_MS)
  }

  /** no cards of its own: Trina's approval page opens from the link in the answer */
  async answer(): Promise<void> {}
  /** no app of its own to open */
  appUrl(): string | null { return null }
  sendError(e: unknown): string | null {
    const m = String((e as Error)?.message ?? e)
    if (m === 'no_screenshot') return lt('localNoScreenshot', [NAMES[this.id]])
    if (m === 'not_ready') return this.st.ready ? null : this.st.title
    return null
  }
}
