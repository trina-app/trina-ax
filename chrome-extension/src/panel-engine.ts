// What the side panel talks to (docs/decisions/20261129-chrome-side-panel.md): one interface per engine, so the panel's
// screen (panel.ts) never knows whose AI answers. PR 1 ships the team's Trina AI (panel-trina.ts). Another engine (the
// person's own Claude Code or Codex on their computer, through the desktop app) implements the same interface and is
// added to the list in panel.ts; the screen shows a picker once there is more than one.
import type { PageContext } from './panel-worker'
import type { AskFormValue, AskQuestion } from '../../shared/src/ask-questions'

export interface PanelAttachment { id: string; name: string; kind: string }
/** `tool`: the team's step tool (its line names a team path: the panel says the folder in words, never the path) */
export interface PanelStep { id: string; label: string; status: 'running' | 'ok' | 'error'; tool?: string }
export interface PanelMessage {
  id: string
  chatId: string
  role: 'user' | 'assistant'
  /** Markdown; while `status` is 'streaming', the text so far */
  content: string
  attachments: PanelAttachment[]
  steps: PanelStep[]
  status: 'streaming' | 'done' | 'error' | 'stopped' | string
  createdAt: string
  error?: { message?: string } | null
}
export interface PanelChat {
  id: string
  title: string
  updatedAt: string
  runState: 'idle' | 'queued' | 'running'
  /** others see it (a shared or project chat): "this page" starts off there */
  shared: boolean
}
/** a card the AI waits on; the screen shows ask_user and browser_site, anything else opens the engine's own app.
 * `questions` (2-4): a card that asks several at once, each with its own options; `question` then names them all and
 * `intro` is the line above them (shared/src/ask-questions.ts) */
export type PanelCard =
  | { kind: 'ask_user'; requestId: string; turnId: string; question: string; options?: { label: string; value: string }[]; multiple?: boolean; allowText?: boolean; intro?: string; questions?: AskQuestion[] }
  | { kind: 'browser_site'; requestId: string; turnId: string; host: string; site?: string; profile?: string; noAlways?: true; allSites?: true; allProfiles?: true; everything?: true }
  | { kind: string; requestId: string; turnId: string }
export type PanelCardAnswer =
  | { kind: 'ask_user'; answer: string | string[] | AskFormValue | null }
  | { kind: 'browser_site'; decision: 'once' | 'always' | 'all' | 'all_profiles' | 'everything' | 'deny' }

/** My messages that wait for the running answer of a chat and go as one message when it ends
 * (docs/decisions/20261207-server-send-queue.md; panel-queue.ts). `paused`: stopped / error (`error` says why when the
 * server knows) / away: they wait for "Send now". */
export interface PanelQueued { id: string; content: string; attachments: PanelAttachment[] }
export interface PanelQueue { items: PanelQueued[]; paused: 'stopped' | 'error' | 'away' | null; error?: string | null }

/** What an engine tells the screen, for any of its chats (the screen keeps only the open chat's). */
export type PanelEvent =
  | { type: 'message'; message: PanelMessage }
  | { type: 'delta'; chatId: string; messageId: string; offset: number; text: string; reset?: true }
  | { type: 'step'; chatId: string; messageId: string; step: PanelStep }
  | { type: 'done'; chatId: string; message: PanelMessage }
  | { type: 'attachments'; chatId: string; messageId: string; attachments: PanelAttachment[] }
  | { type: 'card'; chatId: string; card: PanelCard }
  | { type: 'cardClosed'; chatId: string; requestId: string }
  /** a chat changed (null: gone) */
  | { type: 'chat'; chatId: string; chat: PanelChat | null }
  /** my waiting messages of a chat changed */
  | { type: 'queue'; chatId: string; queue: PanelQueue }
  /** the engine reconnected: the open chat is read again */
  | { type: 'reload' }
  /** the engine's state changed (ready, needs a step, offline): the screen asks `state()` again */
  | { type: 'state' }

/** ready, or what stops it, with words the screen shows (`steps`: plain steps, one per line) */
export type PanelEngineState = { ready: true } | { ready: false; title: string; body?: string; steps?: string[]; retry?: boolean }

export interface PanelSend {
  text: string
  /** a starter of the panel's own (its words, sent as they are): none of it is the person's typing (the server's
   * SendMessageBody.notTyped) */
  notTyped?: true
  /** "this page" was on: the tab's title, address and selection, sent as material (never as the person's words) */
  page?: PageContext | null
  /** a screenshot of the tab (PNG) */
  screenshot?: Blob | null
  /** files the person attached from their computer (only to an engine with `takesFiles`) */
  files?: File[]
  /** files the engine has uploaded for it already (a message the panel holds: never uploaded twice) */
  attached?: { id: string; name: string }[]
  /** call once the chat's id is known, before the message goes: the browser work of this answer then happens on the tab
   * the person is on (panel-targets.ts) */
  beforeSend?: (chatId: string) => Promise<void>
  /** the Chrome window whose panel sends (a local engine notes its tab and gets its key there: panel-targets.ts) */
  windowId?: number | null
}

export interface PanelEngine {
  /** "trina", "claude-code", "codex" */
  readonly id: string
  /** the picker's name for it */
  label(): string
  /** the picker's one line under the name (what answers, with what) */
  describe(): string
  /** can it be picked here: `disabled` says why not (it cannot run in this browser at all); `hint` says what it needs
   * first (it can be picked, its screen then shows the steps) */
  availability(): { disabled?: string; hint?: string }
  /** the composer's attach: a screenshot of the tab and files from the computer (false: words and "this page" only) */
  readonly takesFiles: boolean
  /** sign in or connect (no prompt the person did not ask for); called again by retry */
  start(): Promise<void>
  state(): PanelEngineState
  /** events of all this engine's chats; returns the way to stop listening */
  subscribe(f: (e: PanelEvent) => void): () => void
  recentChats(): Promise<PanelChat[]>
  /** one chat with its messages (oldest first) and its open cards */
  openChat(id: string): Promise<{ chat: PanelChat; messages: PanelMessage[]; cards: PanelCard[] }>
  /** send in `chatId` (null: a new chat); the new chat and the messages the send made. `queue`: the chat was still
   * answering when it arrived, so the message waits instead (never a failure) */
  send(chatId: string | null, m: PanelSend): Promise<{ chat: PanelChat; messages: PanelMessage[]; queue?: PanelQueue }>
  /** my waiting messages of this chat */
  queued(chatId: string): Promise<PanelQueue>
  /** the message waits for the running answer of `chatId` and goes when it ends */
  enqueue(chatId: string, m: PanelSend): Promise<PanelQueue>
  /** take one waiting message back (never sent) */
  unqueue(chatId: string, itemId: string): Promise<PanelQueue>
  /** paused ones go now (or when the running answer ends) */
  sendQueuedNow(chatId: string): Promise<PanelQueue>
  /** stop the running answer of this chat (the waiting messages then go, as on the web) */
  cancel(chatId: string): Promise<void>
  answer(card: PanelCard, a: PanelCardAnswer): Promise<void>
  /** "Open in …": the chat in the engine's own app, or its home */
  appUrl(chatId?: string): string | null
  /** the engine's own error code of the last refused send, as words (null: the screen's generic words) */
  sendError?(e: unknown): string | null
}
