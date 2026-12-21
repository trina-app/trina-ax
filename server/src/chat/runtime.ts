// Chat runtime of one server: the turn queue (team-wide limit, one turn per chat), turn creation for send /
// edit / regenerate, stop, restart recovery, chat-trash purge, and the shared pieces turns need (hub, browser
// relay, engines, settings). Installed by the chats route module's init(); other B modules reach it with
// getChatRuntime(ctx).
import { reportTurnEnd } from '../system/error-reports'
import { dropChatMedia } from '../integrations/connections/media'
import { chatFilesOf } from './chat-files'
import { teamDefault } from '../admin/engine-choice'
import type { Database } from 'bun:sqlite'
import fs from 'node:fs'
import path from 'node:path'
import { ANSWER_STEP_LIMIT_MAX, ANSWER_STEP_LIMIT_MIN, DEFAULT_ANSWER_STEP_LIMIT, DEFAULT_LOCALE, type Attachment, type ChatRunState, type ChatQueueSnapshot, type QueueHeld, type Effort, type EngineId, type FileChange, type Locale, type TurnStarted } from '@mycel/shared/api'
import type { AppContext } from '../context'
import type { Running } from '../server'
import { atLeast, type Principal } from '../policy/access'
import { canSeeProject } from './projects'
import { newId } from '../db'
import { Schedules } from './schedules'
import { Hub, type HubOptions } from '../realtime/hub'
import { BrowserRelay, type BrowserRelayOptions } from '../realtime/browser-relay'
import { ChromeLinks } from '../chrome/links'
import { ChromeComputers } from '../chrome/computer'
import { onLinksEnded, sweepChrome, unlink as unlinkChrome, unlinkAll as unlinkAllChrome } from '../chrome/store'
import { LocalRelay } from '../realtime/local-relay'
import { startPresence, type Presence, type PresenceOptions } from '../realtime/presence'
import { startRoomTyping } from '../rooms/typing'
import { startLooking, type Looking } from '../realtime/looking'
import { ChatStore, type ChatRow, type MessageRow } from './store'
import { LocalEngines, safeModel, type EngineProvider } from './engines'
import { STALL_TIMEOUT_MS, TurnExec, composeMessage, settleAskStep, settleWaitingStep, type LauncherStop, type TurnSpec } from './turn'
import { engineError, tr } from './i18n'
import { sendGates } from './send-gates'
import { cutOffReason, RESUME_CHAIN_MAX, RESUME_WINDOW_MS, resumeCause, resumeCid, resumedOf } from './restart-resume'
import { forgetPurgedChats, launcherSockOf, retryPendingForgets } from './forget'
import { effectiveConcurrency, memoryAdmission } from '../system/limits'
import { getSetting, setSetting, teamTimeZone } from '../admin/settings'
import { updateUnderway } from '../system/update-underway'
import { setTeamTimeZoneSource } from '../system/time-zone'
import { HttpError } from '../http/errors'
import { fairOrder, selectFairHead, type QueueTiming } from './fair-queue'
import { QueueStore } from './queue-store'
import { launcherStatus } from '../native'
import { MCP_TOOL_TIMEOUT_MS } from '../engine/claude'
import { maskStoredTitles, placeholderTitle } from './title'
import { hideKeysInStoredMemories, redactorFor, type Redactor } from '../integrations/connections/redact'
import { givenSecrets, redactorWithTyped } from './typed-secrets'
import { findKeysInOldFiles } from '../integrations/connections/file-scan'
import { memoryLines } from './prompt'
import { isConversationRow, noteSharedMessage, unreadByUser, type Ring } from './message-notices'
import { isInternalChat } from './internal-chats'
import { unsharePeopleChecked } from './people-guard'
import { emptyAnswerText } from './step-record'
import { Audiences, chatFor, chatView, chatWriters, liveChat, isSharedRow, labelName, labelledTranscript, peopleFor, messageFor, recordOlderAnswers, severalAuthors, unshareUncheckedChats } from './shared'
import { publishDoneToOthers } from './live-answer'
import { newAnswerRecord } from './shared-answers'
import { SharedWaiting } from './shared-waiting'
import { SendQueue } from './send-queue'
import { answersToSave, answerWords, closeChatQuestions, questionsWaitInCall, pressParent, labelsHidden, hasOpenQuestion, questionsSeen, openCardsIn, chatsWithCardsOf, readyAnswers, reopenAnswers, saveAnswered, type AnsweredQuestion } from './open-questions'
import { saveTypedOnly } from './typed-text'

export const DEFAULT_CONCURRENCY = 3
export const DEFAULT_ASK_USER_TIMEOUT_MS = 10 * 60_000
export const MAX_ASK_USER_TIMEOUT_MS = 15 * 60_000
export const DEFAULT_CHAT_TRASH_DAYS = 7
/** Claude Code --max-turns of an answer when the team setting is missing or bad (Admin > Team settings answerStepLimit) */
export const DEFAULT_MAX_ENGINE_TURNS = DEFAULT_ANSWER_STEP_LIMIT
/** Queue capacity is separate from execution capacity; supports all 60 people asking three times. */
export const QUEUE_TEAM_MIN = 10
export const QUEUE_PER_USER = 3
export const QUEUE_RETRY_AFTER_S = 30
/** how many of the person's newest memories a turn reads (then cut to what fits in the memory block, prompt.ts) */
export const MEMORIES_FOR_PROMPT = 100

/** how often answers held back for memory look again (system/limits.ts memoryAdmission) */
export const MEMORY_RECHECK_MS = 2000
/** at most START_BURST engines are launched (TurnExec.run) within START_SPREAD_MS; the rest of a burst launch that
 * much later, in dispatch order (15 engines launched in one instant froze a 2-core server for 0.5-1.3 s; QA TC-277).
 * Only the launch waits: the turn is claimed, holds its slot and counts as running from dispatch, as before. */
export const START_BURST = 3
export const START_SPREAD_MS = 200
/** after the engine launcher stopped for an update, queued answers wait at least this long while this server is about
 * to switch versions (the update restarts it next, and they run on the new version), and at most LAUNCHER_HOLD_MAX_MS
 * for a launcher that is back */
const UPDATE_HOLD_MS = 120_000
const LAUNCHER_HOLD_MAX_MS = 10 * 60_000
/** settings key: the server stopped answers for an update (shutdown); the next start's recovery reads and clears it */
export const STOPPED_FOR_UPDATE = 'chat.stoppedForUpdate'

/** An answer a stop left streaming: its steps still running become stopped (Step.stopped; status 'error' for older
 * apps). Returns how many of them were work (not the AI's thinking). A stored list that does not read is left as it is. */
export function stopRunningSteps(db: Database, messageId: string, now: string): number {
  const row = db.query("SELECT steps FROM messages WHERE id = ? AND status = 'streaming'").get(messageId) as { steps: string | null } | null
  if (!row?.steps) return 0
  let steps: { kind?: string; status?: string; stopped?: true; endedAt?: string | null }[]
  try { steps = JSON.parse(row.steps) } catch { return 0 }
  if (!Array.isArray(steps)) return 0
  let n = 0, work = 0
  for (const st of steps) if (st && st.status === 'running') { st.status = 'error'; st.stopped = true; st.endedAt = now; n++; if (st.kind !== 'thinking') work++ }
  if (n) db.query('UPDATE messages SET steps = ? WHERE id = ?').run(JSON.stringify(steps), messageId)
  return work
}
/** how often a quarantined turn slot (termination unconfirmed) looks whether its engine is gone (probeQuarantined) */
export const QUARANTINE_PROBE_MS = 2000
/** a claim that throws (its transaction rolled back) is tried this many times before its turn fails */
export const CLAIM_TRIES = 3
/** a quarantined slot whose engine was never confirmed gone is released this long after its launch's own hard stop, or
 * after QUARANTINE_HOLD_MAX_MS past the stop when that comes first (chat/turn.ts): a bounded wait, never forever */
export const QUARANTINE_RELEASE_GRACE_MS = 5 * 60_000
/** Engines that may be up at once, per slot: answers waiting for a person hold no slot but keep their (idle) engine,
 * so without this cap every queued answer could start beside them where memory is not checked (a Mac, office mode) */
export const LIVE_ENGINES_PER_SLOT = 2
/** An answered turn waits for a slot at most until this long after its card opened, then goes on over the limit: the
 * engines end a tool call after MCP_TOOL_TIMEOUT_MS (engine/claude.ts), and the answer must reach it before that */
export const SLOT_WAIT_MAX_MS = MCP_TOOL_TIMEOUT_MS - 5 * 60_000

/** Is the engine's process group gone? Only "no such process" counts; EPERM (another account's engine, the normal
 * case) and any other answer mean it may still run. The launcher reports the group in the same pid namespace (the
 * bridge's peer check relies on the same, server.ts). */
export function processGroupGone(pgid: number): boolean {
  if (!Number.isSafeInteger(pgid) || pgid <= 1) return false
  try { process.kill(-pgid, 0); return false } catch (e) { return (e as NodeJS.ErrnoException).code === 'ESRCH' }
}
/** an answer that ran at least this long is worth telling the person about when it ends (chat.updated notify 'answer';
 * docs/DECISIONS.md "Session markers"): a shorter one gets its row's marker only */
export const LONG_ANSWER_MS = 60_000
/** what a chat.updated asks the apps to tell the person (ServerEvent chat.updated notify) */
export type ChatNotify = 'card' | 'answer'
const QUEUE_FULL: Record<Locale, Record<'queue_full' | 'queue_full_user', string>> = {
  ko: { queue_full: '지금 요청이 많아 잠시 뒤 다시 보내 주세요.', queue_full_user: '이미 기다리는 질문이 3개 있어요. 앞의 답이 끝난 뒤 다시 보내 주세요.' },
  en: { queue_full: 'There are many requests right now. Please send it again in a moment.', queue_full_user: 'You already have 3 questions waiting. Send it again when an earlier answer is done.' },
  id: { queue_full: 'Sedang banyak permintaan. Kirim lagi sebentar lagi.', queue_full_user: 'Sudah ada 3 pertanyaan Anda yang menunggu. Kirim lagi setelah jawaban sebelumnya selesai.' }, ja: { queue_full: "現在リクエストが集中しています。しばらくしてから再送信してください。", queue_full_user: "すでに3件の質問が待機中です。先の回答が完了してから再送信してください。" }, es: { queue_full: "Hay muchas solicitudes en este momento. Vuelva a enviarla en un momento.", queue_full_user: "Ya tiene 3 preguntas en espera. Vuelva a enviarla cuando termine una respuesta anterior." }, zh: { queue_full: '现在请求较多，请稍后再发送。', queue_full_user: '你已经有3个问题在等待。请等之前的回答结束后再发送。' },
}

export interface ChatRuntimeOptions {
  engines?: EngineProvider
  hub?: HubOptions
  relay?: BrowserRelayOptions
  /** the stall guard's silence (STALL_TIMEOUT_MS; tests shorten it) */
  stallTimeoutMs?: number
  /** Status-only polling while installed startup waits for an idle launcher. */
  recoveryPollMs?: number
  askUserTimeoutMs?: number
  /** the server's safety cards wait after the answer ends (chat/open-questions.ts CARD_LATER_TOOLS; default on). The
   * test harness turns it off for the tests of each card's own logic, which then wait inside the call as a Slack
   * question's card does; tests/unit/b-safety-cards-wait.test.ts runs with it on */
  safetyCardsWait?: boolean
  timeZone?: string
  /** tests: a fixed --max-turns instead of the team setting */
  maxEngineTurns?: number
  purgeIntervalMs?: number
  /** tests: how long an answer must run before its end is worth telling (default LONG_ANSWER_MS) */
  longAnswerMs?: number
  /** tests: presence's timings (a test harness starts without the warm-up that holds phone pushes after a start) */
  presence?: Partial<PresenceOptions>
}

const pendingOptions = new WeakMap<AppContext, ChatRuntimeOptions>()
const runtimes = new WeakMap<AppContext, ChatRuntime>()

/** Tests: options for the runtime that buildApp() will create for this context. */
export function configureChat(ctx: AppContext, o: ChatRuntimeOptions) { pendingOptions.set(ctx, o) }

export function installChatRuntime(ctx: AppContext): ChatRuntime {
  let rt = runtimes.get(ctx)
  if (!rt) { rt = new ChatRuntime(ctx, pendingOptions.get(ctx) ?? {}); runtimes.set(ctx, rt) }
  return rt
}

export function getChatRuntime(ctx: AppContext): ChatRuntime {
  const rt = runtimes.get(ctx)
  if (!rt) throw new Error('chat runtime not installed (routes/chats.ts init)')
  return rt
}

/** A person's name changed (their own rename, an admin's): shared chats and the AI's transcript labels name them anew
 * (ChatStore.userRef keeps names it read; QA TC-1410). No runtime yet: nothing was kept. */
export function forgetUserName(ctx: AppContext, userId: string) { runtimes.get(ctx)?.store.forgetName(userId) }

/** The chats that keep an engine session holding what a person read (three times the person's id): their own chats,
 * the chats whose session their turn ended, and the chats with a session of their own (a shared chat's, per person). */
export const SESSION_CHATS_OF = `SELECT id FROM chats WHERE user_id = ? AND engine_session_id IS NOT NULL
    UNION SELECT c.id FROM chats c JOIN messages m ON m.id = c.engine_session_leaf_id JOIN turns t ON t.id = m.turn_id
    WHERE t.user_id = ? AND c.engine_session_id IS NOT NULL
    UNION SELECT DISTINCT t.chat_id FROM turns t JOIN chats c ON c.id = t.chat_id WHERE t.user_id = ? AND t.engine_session_blob IS NOT NULL
      AND (c.user_id <> t.user_id OR c.project_id IS NOT NULL OR c.shared_at IS NOT NULL OR c.people_shared_at IS NOT NULL)`

/**
 * Forget the engine sessions of a person's chats (their read access shrank or the account was disabled: tab 2
 * "권한 회수", review H7). The next turn of each chat starts a fresh session from the chat's DB history.
 * For component A (folder rule changes, account changes). Returns the number of chats reset.
 */
export function resetEngineSessions(ctx: AppContext, userId: string): number {
  // turns of this person running right now keep their session until they end; they must not store it then
  runtimes.get(ctx)?.revokeRunningSessions(userId)
  // their own chats, the shared chats of others whose session their turn wrote, and every chat that keeps a session of
  // their own (chat/shared.ts ownSessionOn: a shared chat keeps one per person, each holding what that person read)
  const rows = ctx.db.query(`${SESSION_CHATS_OF}`).all(userId, userId, userId) as { id: string }[]
  for (const r of rows) {
    ctx.db.query('UPDATE chats SET engine_session_id = NULL, engine_session_leaf_id = NULL WHERE id = ?').run(r.id)
    fs.rmSync(path.join(ctx.config.dataDir, 'sessions', r.id), { recursive: true, force: true })
  }
  // (their sessions' files are gone with the folders above; no turn of theirs points at one any more)
  ctx.db.query(`UPDATE turns SET engine_session_blob = NULL WHERE user_id = ? AND engine_session_blob IS NOT NULL
    AND chat_id IN (SELECT id FROM chats WHERE user_id <> ? OR project_id IS NOT NULL OR shared_at IS NOT NULL OR people_shared_at IS NOT NULL)`).run(userId, userId)
  return rows.length
}

/** A disabled or deleted account: its running and queued turns stop now (they would otherwise go on with the
 * engine on the owner's subscription until the answer ends; their tool calls are already refused). */
export function stopTurnsOf(ctx: AppContext, userId: string, why?: StoppedFor): number {
  return runtimes.get(ctx)?.stopUserTurns(userId, why) ?? 0
}

/** Why an answer was stopped for its requester (messages.stopped_for, migration 435): their account was deleted or
 * switched off. The people still in a shared chat read it under the answer (Message.stoppedFor, QA TC-7431). */
export type StoppedFor = 'requester_removed' | 'requester_disabled'

/** Someone stopped seeing these shared chats (their project's members changed: admin/folders.ts afterAccessChange): their
 * running or queued turn in them stops now, so nothing more of it reaches them and it reads nothing more with their
 * access (a shared chat runs one turn at a time; another person's turn there goes on). */
export function stopTurnsIn(ctx: AppContext, userId: string, chatIds: readonly string[]): number {
  return runtimes.get(ctx)?.stopUserTurnsIn(userId, chatIds) ?? 0
}

/** After an access change: the others in the chats where someone who lost them had a card open (ChatRuntime). */
export function cardsAfterAccessChange(ctx: AppContext, cards: readonly { userId: string; chatId: string }[]): void {
  runtimes.get(ctx)?.cardsAfterAccessChange(cards)
}

/** Everyone in this chat hears it again as they see it (chat.updated): an account change of its creator (QA TC-7431). */
export function publishChatChanged(ctx: AppContext, userId: string, chatId: string): void {
  runtimes.get(ctx)?.publishChat(userId, chatId, 'updated')
}

/** Any access changed (admin/folders.ts afterAccessChange): every running answer of a shared chat works out who gets its
 * live text again before its next piece (chat/live-answer.ts). */
export function forgetLiveViewers(ctx: AppContext): void {
  runtimes.get(ctx)?.forgetLiveViewers()
}

/** settings table: key -> JSON value (tab 1). Unknown / bad values fall back to the default. */
export function readSetting<T>(db: AppContext['db'], key: string, ok: (v: unknown) => v is T, fallback: T): T {
  try {
    const r = db.query('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | null
    if (!r) return fallback
    const v = JSON.parse(r.value)
    return ok(v) ? v : fallback
  } catch { return fallback }
}
const isInt = (min: number, max: number) => (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max

/** A stored depth (chats.effort, turns.effort) as Effort; anything else (NULL, a value of a later version) = not chosen. */
export const effortOf = (v: string | null | undefined): Effort | null => (v === 'quick' || v === 'normal' || v === 'thorough' ? v : null)

export class ChatRuntime {
  readonly store: ChatStore
  /** scheduled tasks (schedules.ts); its loop runs outside tests */
  readonly schedules: Schedules
  readonly hub: Hub
  readonly relay: BrowserRelay
  /** the Chromes people linked: their live connections (chrome/links.ts), windows `chrome:<linkId>` of the relay */
  readonly chrome: ChromeLinks
  /** the browser profiles of the person's computer, through their open desktop app (chrome/computer.ts) */
  readonly computers: ChromeComputers
  private offChromeEnded: () => void
  private chromeSweeper: ReturnType<typeof setInterval>
  /** apps on the person's computer (realtime/local-relay.ts; integrations/connections/local.ts) */
  readonly localRelay: LocalRelay
  readonly presence: Presence
  /** what each open window shows now, in memory only (realtime/looking.ts): the AI's looking_at tool reads it */
  readonly looking: Looking
  /** who has messages waiting in each shared chat, and since when (shared-waiting.ts): the order they go in */
  readonly sharedWaiting = new SharedWaiting()
  /** messages people sent while an answer runs, kept and sent by the server (send-queue.ts) */
  readonly sendQueue: SendQueue = new SendQueue(((rt: ChatRuntime) => ({
    // read when used: the constructor sets the runtime's own fields after this one
    get db() { return rt.ctx.db },
    get log() { return rt.ctx.log },
    activeTurn: (chatId: string) => rt.activeTurn(chatId),
    endingUnconfirmed: (chatId: string) => rt.endingUnconfirmed(chatId),
    publishTo: (userId: string, event: Parameters<Hub['publish']>[1]) => rt.hub.publish(userId, event),
    chatChanged: (chatId: string) => {
      // a shared chat: everyone sees how many people wait (Chat.shared.waiting); a chat of one person has no count
      const r = rt.store.chatRow(chatId)
      if (r && !r.deleted_at && isSharedRow(r)) rt.publishChat(r.user_id, chatId, 'updated')
    },
    legacyAhead: (chatId: string, userId: string) => !!rt.sharedWaiting.ahead(chatId, userId),
  }))(this))
  readonly engines: EngineProvider
  /** how long an engine that has the turn may produce nothing before the turn ends (STALL_TIMEOUT_MS; a test may
   * change it). One answer has no time limit (docs/DECISIONS.md "No time limit on one answer"). */
  stallTimeoutMs: number
  /** an answer that ran this long tells the person when it ends (LONG_ANSWER_MS; a test may change it) */
  longAnswerMs: number
  /** the server's safety cards wait after the answer ends (ChatRuntimeOptions.safetyCardsWait; tests may switch it) */
  safetyCardsWait: boolean
  readonly queueStore: QueueStore
  readonly queueEpoch = newId()
  private queueRevision = 0
  private quarantined = new Set<string>()
  /** running turns that gave their slot back while they wait for a person (an open card): they stay the chat's running
   * turn, their engine stays up and idle, but the slot goes to the next answer (slotsInUse) */
  private parked = new Set<string>()
  /** parked turns a person answered, oldest first: each takes the next free slot, before any queued answer */
  private resuming: string[] = []
  private probing = false
  private probedAt = 0
  /** a quarantined slot whose engine was never confirmed gone waits this long past the turn's wall deadline (tests) */
  quarantineReleaseGraceMs = QUARANTINE_RELEASE_GRACE_MS
  /** at most startBurst engine launches within startSpreadMs (startSpreadMs or startBurst 0: launch at once; tests) */
  startBurst = START_BURST
  startSpreadMs = START_SPREAD_MS
  /** the start gate's clock: monotonic (a wall clock set back must not hold a launch); tests move a fake one forward */
  gateNow: () => number = () => performance.now()
  /** how often the capacity watcher probes quarantined slots (tests) */
  quarantineProbeMs = QUARANTINE_PROBE_MS
  /** how long an answered turn waits for a slot after its card opened before it goes on anyway (tests) */
  slotWaitMaxMs = SLOT_WAIT_MAX_MS
  /** the engine launcher stops or restarts (its orderly stop, QA TC-338): queued answers stay queued and launches wait
   * (launcherReady) until a launcher answers that is not stopping */
  private launcherHold: { stop: LauncherStop; since: number; waiters: (() => void)[] } | null = null
  private holdTimer: ReturnType<typeof setTimeout> | null = null
  /** how often a hold asks the launcher whether it is back; how long an update's hold lasts at least (tests) */
  launcherHoldPollMs = 1000
  updateHoldMs = UPDATE_HOLD_MS
  /** a launcher answers that takes turns again (tests replace it) */
  launcherBack: () => Promise<boolean> = async () => {
    // the installed launcher's socket; one the server started itself (dev, local login) has none known: nothing to
    // wait for (it does not come back without this server)
    const sock = launcherSockOf(this.ctx)
    if (!sock) return true
    const st = await launcherStatus(sock, 1000)
    return !!st && !st.stopping
  }
  /** why the server stops now (shutdown): an update (its answers say so, QA TC-338) or another restart; tests set it */
  shutdownCause: () => 'update' | 'restart' = () => updateUnderway(this.ctx.config, this.ctx.version) ? 'update' : 'restart'
  private dispatching = false
  /** the last dispatch failed outside one turn: the capacity watcher runs schedule() again */
  private dispatchRetry = false
  /** failed claims by turn (a claim's own transaction rolled back: safe to try again, CLAIM_TRIES times) */
  private claimFailures = new Map<string, { n: number; at: number }>()
  private recovering = false
  private recoveryTask: Promise<void> | null = null
  private recoveryRetry: ReturnType<typeof setTimeout> | null = null
  private recoveryAbort = new AbortController()
  private recoveryState: 'ready' | 'checking_launcher' | 'launcher_unreachable' | 'launcher_busy' | 'launcher_unknown' = 'ready'
  private queueRejections = { queue_full: 0, queue_full_user: 0, draining: 0 }
  private lastConcurrency = 0
  /** queued answers are waiting for memory (schedule() below); the watcher re-checks every MEMORY_RECHECK_MS */
  private memoryHeld = false
  /** queued answers wait because LIVE_ENGINES_PER_SLOT × the limit engines are up (logged once per change) */
  private capHeld = false
  /** turns whose chat was told they wait for a free place (Chat.waitingForPlace): told again when they go on */
  private placeTold = new Set<string>()
  private memoryCheckedAt = 0
  /** the start gate (launch below): dispatched turns whose engine launch waits, oldest first; when the last launches
   * were (gateNow()); the timer that launches the next ones */
  private startGate: TurnExec[] = []
  private recentLaunches: number[] = []
  private launchTimer: ReturnType<typeof setTimeout> | null = null
  private capacityWatcher: ReturnType<typeof setInterval>
  /** a fixed --max-turns (tests); null: the team setting, read when each answer starts */
  private engineTurnsOverride: number | null
  private queued: (TurnSpec & QueueTiming)[] = []
  private running = new Map<string, TurnExec>()
  private positions = new Map<string, number>()
  /** why queued answers wait though a slot is free, as last told with their positions (QA 12-04 NEW-A-4: "Waiting 1/2"
   * with no reason while another chat waited for a card): 'memory' = the machine is short of memory (answers waiting
   * for a person keep their engines up, idle), 'cards' = LIVE_ENGINES_PER_SLOT × the limit engines are up, most of them
   * waiting for a person; null = every slot is working on an answer (the normal line) */
  private heldReason: QueueHeld | null = null
  private closing = false
  private closeHooked = false
  private purger: ReturnType<typeof setInterval>

  constructor(readonly ctx: AppContext, private o: ChatRuntimeOptions) {
    this.store = new ChatStore(ctx.db)
    this.store.viewAttachments = (userId, atts) => {
      const view = ctx.services.attachments?.view
      if (!view) throw new Error('no attachment view') // the store blanks team references
      return view(userId, atts)
    }
    // a shared chat's message for one viewer: team references by the viewer's access, whoever attached them; a computer
    // upload only for its sender (chat/shared.ts)
    this.store.viewAttachmentsAs = (viewer, author, atts) => {
      const view = ctx.services.attachments?.viewAs
      if (!view) throw new Error('no attachment view')
      return view(viewer, author, atts)
    }
    this.hub = new Hub(ctx, o.hub)
    this.hub.onWindow((userId, windowId) => { try { this.windowCardsChanged(userId, windowId) } catch (e) { ctx.log.warn('chat update after a window change failed', { err: e }) } })
    this.chrome = new ChromeLinks(ctx, (userId, linkId) => { unlinkChrome(ctx.db, userId, linkId) })
    this.computers = new ChromeComputers(ctx.db, this.hub)
    // every session of a person ended (sign out everywhere, password changed, disabled, deleted): their Chrome too
    this.hub.onUserEnded((userId) => {
      try { unlinkAllChrome(ctx.db, userId) } catch (e) { ctx.log.warn('ending chrome links failed', { err: e }) }
      this.chrome.dropUser(userId)
    })
    // the person stopped a chat's run in their Chrome (its run id is the chat's id): that chat's running answer of theirs
    // stops using tools and asks what next (an MCP app's run is remote-mcp/browser.ts's)
    this.chrome.onRunStopped((userId, runId) => {
      for (const e of this.running.values()) if (e.spec.chatId === runId && e.spec.userId === userId && e.browserVia === 'chrome') e.chromeStopped = true
    })
    this.relay = new BrowserRelay(this.hub, ctx.log.child({ c: 'browser' }), o.relay, this.chrome)
    // links that ended outside a route (a password change keeping this session, 30 days unused) close at once
    this.offChromeEnded = onLinksEnded((ids) => { for (const id of ids) this.chrome.drop(id) })
    this.chromeSweeper = setInterval(() => { try { sweepChrome(ctx.db) } catch (e) { ctx.log.warn('chrome sweep failed', { err: e }) } }, 60 * 60_000)
    ;(this.chromeSweeper as { unref?: () => void }).unref?.()
    this.localRelay = new LocalRelay(this.hub, ctx.log.child({ c: 'local-apps' }), o.relay ? { windowGoneMs: o.relay.windowGoneMs, sweepMs: o.relay.sweepMs, pollStaleMs: o.relay.pollStaleMs, repollMs: o.relay.repollMs } : {})
    // online status from the same windows (docs/DECISIONS.md "접속 상태")
    this.presence = startPresence(this.hub, ctx, o.presence)
    // "Alice is typing…" in rooms, on the same sockets (docs/DECISIONS.md "입력 중 표시")
    startRoomTyping(this.hub, ctx)
    this.looking = startLooking(this.hub, ctx)
    this.engines = o.engines ?? new LocalEngines(ctx)
    this.stallTimeoutMs = o.stallTimeoutMs ?? STALL_TIMEOUT_MS
    this.longAnswerMs = o.longAnswerMs ?? LONG_ANSWER_MS
    this.safetyCardsWait = o.safetyCardsWait ?? true
    this.queueStore = new QueueStore(ctx.db)
    this.lastConcurrency = this.concurrency()
    // Plan updates can arrive outside the settings route. Lower C never kills existing turns.
    this.capacityWatcher = setInterval(() => {
      try {
        if (this.concurrency() !== this.lastConcurrency) this.schedule()
        else if ((this.memoryHeld || this.dispatchRetry) && Date.now() - this.memoryCheckedAt >= MEMORY_RECHECK_MS) this.schedule()
        if (this.quarantined.size && Date.now() - this.probedAt >= this.quarantineProbeMs) void this.probeQuarantined()
        // an answered turn whose tool call would time out waiting for a slot goes on (grantResumes)
        if (this.parked.size) this.grantResumes()
      }
      catch (err) { this.log.error('queue capacity refresh failed', { err }) }
    }, 250)
    this.capacityWatcher.unref?.()
    this.engineTurnsOverride = o.maxEngineTurns ?? null
    // the engines get the team's zone as TZ (engine/claude.ts, engine/codex.ts; one team per server process)
    if (!o.timeZone) setTeamTimeZoneSource(() => teamTimeZone(ctx.db))
    this.schedules = new Schedules(this.db, this)
    if (process.env.NODE_ENV !== 'test') this.schedules.startLoop(ctx)
    this.purger = setInterval(() => { try { this.purgeTrash() } catch (e) { this.log.error('chat purge failed', { err: e }) } }, o.purgeIntervalMs ?? 60 * 60_000)
    ;(this.purger as { unref?: () => void }).unref?.()
    // titles saved before they were checked for secrets (title.ts): once
    try {
      const masked = maskStoredTitles(ctx.db)
      if (masked) this.log.info('chat titles that looked like secrets were masked', { n: masked })
    } catch (e) { this.log.warn('masking chat titles failed', { err: e }) }
    // memories the AI saved with a stored connection key in them, before remember hid it (redact.ts): once, a moment
    // after start (the connections service reads the keys)
    const memoryScan = setTimeout(() => {
      try {
        const hidden = hideKeysInStoredMemories(ctx)
        if (hidden) this.log.info('stored keys in memories were hidden', { n: hidden })
      } catch (e) { this.log.warn('hiding stored keys in memories failed', { err: e }) }
      // then files the AI saved earlier with a stored key in them: their person is told, nothing is rewritten
      // (connections/file-scan.ts); counts only in the log
      void findKeysInOldFiles(ctx, { stopped: () => stopped }).then((r) => {
        if (r.found || !r.done) this.log.info('older AI-made files checked for stored keys', { scanned: r.scanned, found: r.found, people: r.people, done: r.done })
      }, (e) => { if (!stopped) this.log.warn('checking older AI-made files for stored keys failed', { err: e }) })
    }, 5_000)
    ;(memoryScan as { unref?: () => void }).unref?.()
    let stopped = false
    ctx.onClose(() => { stopped = true; clearTimeout(memoryScan) })
    // engine folders a launcher did not take before the last stop (chat/forget.ts)
    const retry = setTimeout(() => { void retryPendingForgets(ctx) }, 30_000)
    ;(retry as { unref?: () => void }).unref?.()
    ctx.onClose(() => clearTimeout(retry))
    ctx.onClose(() => this.shutdown())
  }

  get db() { return this.ctx.db }
  /** the team's time zone (Admin > Settings, admin/settings.ts teamTimeZone); a test may fix one */
  get timeZone(): string { return this.o.timeZone ?? teamTimeZone(this.ctx.db) }
  get files() { return this.ctx.files }
  get log() { return this.ctx.log }

  /** The engine core; once it runs, our shutdown hook is registered after its own so turns stop first. */
  async core(): Promise<Running> {
    const c = await this.ctx.core()
    if (!this.closeHooked) { this.closeHooked = true; this.ctx.onClose(() => this.shutdown()) }
    return c
  }

  // ---------------- settings ----------------
  /** min(the admin's setting, the plan's maxConcurrency): system/limits.ts, the same number diagnostics show */
  concurrency(): number { return effectiveConcurrency(this.db) }
  askUserTimeoutMs(): number {
    if (this.o.askUserTimeoutMs !== undefined) return this.o.askUserTimeoutMs
    return Math.min(MAX_ASK_USER_TIMEOUT_MS, readSetting(this.db, 'ask_user_timeout_sec', isInt(30, 900), DEFAULT_ASK_USER_TIMEOUT_MS / 1000) * 1000)
  }
  chatTrashDays(): number { return readSetting(this.db, 'chatTrashRetentionDays', isInt(1, 365), DEFAULT_CHAT_TRASH_DAYS) }
  /** tool rounds per answer (Claude Code --max-turns): Admin > Team settings answerStepLimit, default 500. Read when an
   * answer starts, so a change applies to the next answer. Each sub-agent gets the answer's cap (chat/turn.ts subagentLaunch);
   * the API engine gets the same cap (limits audit 1 #31: it kept its own 30 rounds); guests, scheduled runs and Slack
   * too since the parity audit (docs/decisions/20261201-parity-batch1.md) */
  get maxEngineTurns(): number {
    return this.engineTurnsOverride ?? readSetting(this.db, 'answerStepLimit', isInt(ANSWER_STEP_LIMIT_MIN, ANSWER_STEP_LIMIT_MAX), DEFAULT_MAX_ENGINE_TURNS)
  }
  /** tests: fix --max-turns for the answers that start from now on */
  set maxEngineTurns(n: number) { this.engineTurnsOverride = n }
  defaultEngine(): EngineId { return readSetting(this.db, 'defaultEngine', (v): v is EngineId => v === 'api' || v === 'claude-code' || v === 'codex', 'claude-code') }
  defaultModel(): string | null { return readSetting<string | null>(this.db, 'defaultModel', safeModel, null) }
  /** the team default model applies to the team default engine only */
  defaultModelFor(engine: EngineId): string | null { return engine === this.defaultEngine() ? this.defaultModel() : null }
  fallbackModel(model: string | undefined): string {
    const set = readSetting<string | null>(this.db, 'engine.fallbackModel', safeModel, null)
    if (set && set !== model) return set
    return model?.includes('sonnet') ? 'opus' : 'sonnet'
  }

  // ---------------- queue ----------------
  runState(chatId: string): ChatRunState {
    for (const e of this.running.values()) if (e.spec.chatId === chatId) return 'running'
    return this.queued.some((s) => s.chatId === chatId) ? 'queued' : 'idle'
  }
  activeTurn(chatId: string): string | null {
    for (const e of this.running.values()) if (e.spec.chatId === chatId) return e.id
    return this.queued.find((s) => s.chatId === chatId)?.turnId ?? null
  }
  /** Whose turn runs or waits in this chat now (a shared chat: the person it answers), or null. */
  activeTurnUser(chatId: string): string | null {
    for (const e of this.running.values()) if (e.spec.chatId === chatId) return e.spec.userId
    return this.queued.find((s) => s.chatId === chatId)?.userId ?? null
  }
  execFor(turnId: string): TurnExec | undefined { return this.running.get(turnId) }
  /** The chat's earlier answer ended but its engine's end is not confirmed yet (a quarantined slot, at most until its
   * launch's hard stop or 45 minutes after the stop, plus QUARANTINE_RELEASE_GRACE_MS): the chat takes no new message meanwhile and says why (Chat.ending). */
  endingUnconfirmed(chatId: string): boolean {
    for (const e of this.running.values()) if (e.spec.chatId === chatId && e.quarantineState()) return true
    return false
  }
  /** The AI of this chat waits for the person: an open card every window shows (a card for one desktop window only
   * is that window's, not the chat list's). */
  waitsForPerson(chatId: string, userId?: string): boolean {
    const turnId = this.activeTurn(chatId)
    const exec = turnId ? this.execFor(turnId) : undefined
    if (exec && (userId === undefined || exec.spec.userId === userId) && exec.openRequests().some((r) => !r.window)) return true
    // or a question of the AI that waits after its answer ended (chat/open-questions.ts): `userId`'s own, when given
    return hasOpenQuestion(this.db, chatId, userId)
  }
  /** Chat.askSeen for `viewer`: the AI waits on a card of theirs here and they saw every one: each was shown before the
   * chat was last on their screen, a card waiting inside a running answer's call as well as one kept after the answer
   * (questionsSeen). QA 12-04 #76: the "?" of a card waiting in its call stayed on 트리나 after the person had seen it,
   * because a running answer's card always counted as news. A card shown after that (a new one) is news again. Only
   * the chat's own person, whose seen time it keeps (chats.seen_at: /seen marks it for the creator only). */
  askSeen(r: Pick<ChatRow, 'id' | 'user_id' | 'seen_at'>, viewer: string): boolean {
    if (r.user_id !== viewer || !r.seen_at) return false
    const seen = Date.parse(r.seen_at)
    const id = this.activeTurn(r.id)
    const exec = id ? this.execFor(id) : undefined
    // queued, or another person's answer running here: not this person's card
    if (id && (!exec || exec.spec.userId !== viewer)) return false
    const live = exec ? exec.openRequests().filter((x) => !x.window) : []
    if (live.some((x) => x.shownAt === undefined || x.shownAt > seen)) return false
    if (!hasOpenQuestion(this.db, r.id, viewer)) return live.length > 0
    return questionsSeen(this.db, r.id, viewer, r.seen_at)
  }
  /** The person the AI of this shared chat is stopped on now, or null. While a turn runs: only that turn's open cards.
   * Idle: only the cards of the chat's latest turn (an older card stays for its person, but the chat went on without
   * it). A card for one desktop window counts only while that window is connected, and nobody counts who no longer sees
   * the chat. Who, never what: the cards stay their person's. */
  waitingOn(r: Pick<ChatRow, 'id' | 'user_id' | 'shared_at' | 'project_id' | 'people_shared_at'>, aud: Audiences): string | null {
    const holds = (userId: string, window: string | null) => aud.seesChat(userId, r) && (!window || this.hub.connectedWindows(userId).includes(window))
    const active = this.activeTurn(r.id)
    const exec = active ? this.execFor(active) : undefined
    if (exec?.openRequests().some((x) => holds(exec.spec.userId, x.window))) return exec.spec.userId
    const cards = openCardsIn(this.db, r.id)
    if (!cards.length) return null
    const turn = active ?? (this.db.query('SELECT id FROM turns WHERE chat_id = ? ORDER BY rowid DESC LIMIT 1').get(r.id) as { id: string } | null)?.id
    return cards.find((c) => c.turnId === turn && holds(c.userId, c.window))?.userId ?? null
  }
  /** A desktop window of this person opened or closed: the others in the chats where a card waits for that window hear
   * whether it still holds them up. */
  private windowCardsChanged(userId: string, window: string) {
    const chats = new Set(chatsWithCardsOf(this.db, userId, window))
    for (const e of this.running.values()) if (e.spec.userId === userId && e.openRequests().some((x) => x.window === window)) chats.add(e.spec.chatId)
    for (const id of chats) this.publishChat(userId, id, 'updated', { others: true })
  }
  /** These people may have lost a chat where their card was open (read before the change: the rows may be gone with the
   * account): the others there hear that it no longer holds them up. */
  cardsAfterAccessChange(cards: readonly { userId: string; chatId: string }[]) {
    const aud = new Audiences(this.db, this.files)
    for (const c of cards) {
      const r = this.store.chatRow(c.chatId)
      if (r && isSharedRow(r) && !aud.seesChat(c.userId, r)) this.publishChat(c.userId, c.chatId, 'updated', { others: true })
    }
  }
  execForMessage(messageId: string): TurnExec | undefined {
    for (const e of this.running.values()) if (e.spec.assistantId === messageId) return e
    return undefined
  }
  queuePosition(turnId: string): number | null {
    if (this.running.has(turnId)) return 0
    const i = this.orderedQueue().findIndex((s) => s.turnId === turnId)
    return i < 0 ? null : i + 1
  }
  queueSnapshot(chatId: string): ChatQueueSnapshot {
    const id = this.activeTurn(chatId)
    const spec = id ? this.running.get(id)?.spec ?? this.queued.find(s => s.turnId === id) : null
    const held = id ? this.queueHeld(id) : null
    return { state: this.runState(chatId), turnId: id, messageId: spec?.assistantId ?? null, position: id ? this.queuePosition(id) : null,
      epoch: this.queueEpoch, revision: this.queueRevision, ...(held ? { held } : {}) }
  }
  private activeCounts() {
    const counts = new Map<string, number>()
    for (const e of this.running.values()) counts.set(e.spec.userId, (counts.get(e.spec.userId) ?? 0) + 1)
    return counts
  }
  private queueEntries() { return this.queued.map((s, i) => ({ ...s, queueSeq: s.queueSeq ?? i + 1 })) }
  private orderedQueue() {
    return fairOrder(this.queueEntries(), this.activeCounts(), this.queueStore.tickets(), new Set([...this.running.values()].map(e => e.spec.chatId)))
  }
  get acceptingTurns() { return !this.closing && !this.recovering }
  queueDiagnostics() {
    const wait = this.db.query("SELECT MIN(COALESCE(queued_at,started_at)) AS oldest FROM turns WHERE status='queued'").get() as { oldest: string | null }
    const deferred = this.db.query('SELECT COUNT(*) n,MIN(pending_due_at) oldest FROM schedules WHERE pending_due_at IS NOT NULL').get() as { n: number; oldest: string | null }
    return { queuePolicyVersion: 1, recovery: this.recoveryState, waitingForMemory: this.memoryHeld, waitingUsers: new Set(this.queued.map(s => s.userId)).size,
      oldestWaitMs: wait.oldest ? Math.max(0, Date.now() - Date.parse(wait.oldest)) : 0,
      maxRunningPerUser: Math.max(0, ...this.activeCounts().values()), quarantined: this.quarantined.size, deferredSchedules: deferred.n,
      deferredOldestWaitMs: deferred.oldest ? Math.max(0, Date.now() - Date.parse(deferred.oldest)) : 0,
      rejected: { ...this.queueRejections } }
  }
  runningCount() { return this.running.size }
  /** Slots in use: running turns minus the ones waiting for a person (parked). At most the concurrency limit, except
   * that a lowered limit never stops answers already going. */
  slotsInUse() {
    let n = 0
    for (const id of this.running.keys()) if (!this.parked.has(id)) n++
    return n
  }

  /** A turn opened its first card (it waits for a person): its slot goes to the next answer. Its engine stays up, idle
   * on the tool call: the card's own time limit still ends it. A turn that was waiting for a slot
   * after an answer and opened another card (a tool running beside it) waits for the person again: it keeps its place
   * in line (grantResumes passes it by while a card is open), and what it was given stays held until it has a slot. */
  turnWaiting(exec: TurnExec) {
    if (this.running.get(exec.id) !== exec || this.quarantined.has(exec.id) || exec.stopReason) return
    if (this.parked.has(exec.id)) return
    this.parked.add(exec.id)
    // after the card is shown (never inside the tool call that opens it)
    queueMicrotask(() => this.schedule())
  }
  /** The turn holds no slot now (it waits for a person, or for a slot after an answer). */
  /** The asker typed in a chat whose answer to them is running (the send is refused with 409, the app resends it): their
   * cards waiting inside their calls end their wait, like Claude Code (TurnExec.movedOn). After the current task: the
   * caller may be inside a transaction that the 409 rolls back, and what a card keeps is written to the database. */
  askerTyped(chatId: string, userId: string): void {
    queueMicrotask(() => {
      for (const e of this.running.values()) if (e.spec.chatId === chatId && e.spec.userId === userId) { try { e.movedOn() } catch (err) { this.log.warn('ending a card wait after a new message failed', { err, turn: e.id }) } }
    })
  }
  isParked(exec: TurnExec): boolean { return this.running.get(exec.id) === exec && this.parked.has(exec.id) }
  /** The last open card of a parked turn closed (its answer already held, TurnExec.heldAnswers): it needs a slot to go
   * on. True when it has one now (the answers went on); false: it waits first in line and grantResumes calls
   * exec.resumeAnswers() when one is free. */
  turnResuming(exec: TurnExec): boolean {
    if (this.running.get(exec.id) !== exec || !this.parked.has(exec.id)) return true
    if (!this.resuming.includes(exec.id)) this.resuming.push(exec.id)
    this.grantResumes()
    const now = !this.parked.has(exec.id)
    // the chat says it waits for a free place (Chat.waitingForPlace)
    if (!now && !this.placeTold.has(exec.id)) { this.placeTold.add(exec.id); this.publishPlace(exec) }
    return now
  }
  /** The chat of a turn waiting for a slot after an answer, or no longer: its chat.updated (a room's AI has none). */
  private publishPlace(exec: TurnExec) {
    if (this.running.get(exec.id) !== exec) return
    try { this.publishChat(exec.spec.userId, exec.spec.chatId, 'updated') } catch (err) { this.log.warn('chat update for a slot wait failed', { err, turn: exec.id }) }
  }
  /** A person answered the AI here, and the answer waits for a free place to go on (its line in the chat). */
  waitsForPlace(chatId: string): boolean {
    for (const e of this.running.values()) if (e.spec.chatId === chatId && this.resuming.includes(e.id) && e.waitingForSlot && !e.waitingForPerson) return true
    return false
  }
  /** A turn waiting for a slot ended its wait without going on (stopped, ended): it leaves the line. */
  turnStopsWaiting(exec: TurnExec) {
    const r = this.resuming.indexOf(exec.id)
    if (r >= 0) this.resuming.splice(r, 1)
  }
  /** A turn is being stopped (Stop, the wall limit, shutdown) or its engine's end is unconfirmed: whether it waited for
   * a person or not, its engine may now be working (ending, or still running), so it holds a slot again until its end
   * is confirmed. That may go over the limit for a moment; nothing new starts until it is back under. */
  turnEngineEnding(exec: TurnExec) {
    this.ungate(exec)
    if (this.running.get(exec.id) !== exec) return
    this.turnStopsWaiting(exec)
    this.parked.delete(exec.id)
  }
  /** Answered turns take free slots first, oldest answer first (no memory check: their engine is already up). One
   * whose tool call would end before a slot is free (slotWaitMaxMs after its card opened) goes on over the limit. */
  private grantResumes() {
    const limit = this.concurrency()
    // an answer held while another card of its turn is still open: it reaches its tool before the tool call would end
    // (the turn stays parked: it still waits for a person)
    for (const id of this.parked) {
      const exec = this.running.get(id)
      if (exec?.waitingForPerson && exec.waitingForSlot && exec.heldSinceMs() >= this.slotWaitMaxMs) {
        this.log.warn('an answer held behind an open card goes on: its tool call would end first', { turn: id })
        try { exec.resumeAnswers() } catch (err) { this.log.error('resuming an answered turn failed', { err, turn: id }) }
      }
    }
    for (let i = 0; i < this.resuming.length;) {
      const id = this.resuming[i]!
      const exec = this.running.get(id)
      if (!exec || !this.parked.has(id)) { this.resuming.splice(i, 1); continue }
      // a card of it is open again: it waits for the person, in its place
      if (exec.waitingForPerson) { i++; continue }
      const overdue = exec.heldSinceMs() >= this.slotWaitMaxMs
      if (this.slotsInUse() >= limit && !overdue) { i++; continue }
      if (this.slotsInUse() >= limit) this.log.warn('an answered turn goes on over the limit: its tool call would end first', { turn: id })
      this.resuming.splice(i, 1)
      this.parked.delete(id)
      try { exec.resumeAnswers() } catch (err) { this.log.error('resuming an answered turn failed', { err, turn: id }) }
      // its chat said it waits for a place: the chat hears that it goes on
      if (this.placeTold.delete(id)) this.publishPlace(exec)
    }
  }
  /** The person's engine sessions were reset (access shrank) while these turns ran: they end without stashing. */
  revokeRunningSessions(userId: string): number {
    let n = 0
    for (const e of this.running.values()) if (e.spec.userId === userId) { e.sessionRevoked = true; n++ }
    return n
  }
  queuedCount() { return this.queued.length }
  /** Every running answer works out who gets its live text again (chat/live-answer.ts). */
  forgetLiveViewers() { for (const e of this.running.values()) e.forgetLiveViewers() }
  /** Stop every running and queued turn of one person (account disabled / deleted). */
  stopUserTurns(userId: string, why?: StoppedFor): number {
    // (their account is off: nobody's live text reaches them any more)
    this.forgetLiveViewers()
    this.db.query('UPDATE schedules SET pending_due_at=NULL, retry_at=NULL, enabled=0 WHERE user_id=?').run(userId)
    // their own running answers stop (labelled with why), then their queued turns are dropped one by one: a queued turn
    // of theirs never stops someone else's answer running in that chat (the plan review of QA TC-7431)
    let n = 0
    for (const e of [...this.running.values()]) if (e.spec.userId === userId) {
      if (why) e.stoppedFor = why
      if (this.stopChat(e.spec.chatId)) n++
    }
    // their messages waiting in any chat go too (send-queue.ts)
    this.sendQueue.dropUser(userId, null)
    return n + this.dropQueuedOf(userId, null, why)
  }

  /** Drop this person's queued turns (in these chats; null: anywhere), each as Stop drops a queued one. */
  private dropQueuedOf(userId: string, chatIds: ReadonlySet<string> | null, why?: StoppedFor): number {
    // (each drop may start the next turn in line: the place of each is found again)
    const turns = this.queued.filter((s) => s.userId === userId && (!chatIds || chatIds.has(s.chatId))).map((s) => s.turnId)
    let n = 0
    for (const turnId of turns) {
      const i = this.queued.findIndex((s) => s.turnId === turnId)
      if (i >= 0) { this.dropQueuedAt(i, why); n++ }
    }
    return n
  }

  /** Stop this person's running and queued turns in these chats (they lost the chats: stopTurnsIn). */
  stopUserTurnsIn(userId: string, chatIds: readonly string[]): number {
    // their messages waiting there no longer hold a place in line (shared-waiting.ts)
    this.sharedWaiting.dropUser(userId, chatIds)
    this.sendQueue.dropUser(userId, chatIds)
    const lost = new Set(chatIds)
    // an answer running there for someone else goes on, but its live text no longer reaches them (chat/live-answer.ts)
    for (const e of this.running.values()) if (lost.has(e.spec.chatId)) e.forgetLiveViewers()
    let n = 0
    // their running answer there stops (never another person's); their queued turns there are dropped, also while
    // someone else's answer runs (a leave, a removal: nothing of theirs waits to run there)
    for (const e of [...this.running.values()]) if (e.spec.userId === userId && lost.has(e.spec.chatId) && this.stopChat(e.spec.chatId)) n++
    return n + this.dropQueuedOf(userId, lost)
  }

  private enqueue(spec: TurnSpec & QueueTiming) {
    this.queued.push(spec)
    this.queueRevision++
  }

  /** The launcher said it stops (a turn's exit or a refused launch, chat/turn.ts): hold the queue until it is back. */
  launcherStopped(stop: LauncherStop) {
    if (this.closing) return
    if (this.launcherHold) { if (stop === 'update') this.launcherHold.stop = 'update'; return }
    this.launcherHold = { stop, since: Date.now(), waiters: [] }
    this.log.info('engine launcher stopping: queued answers wait for it', { stop })
    this.pollLauncherHold()
  }
  get launcherHeld() { return !!this.launcherHold }
  /** resolves once no hold is on (or the turn is stopped) */
  launcherReady(signal?: AbortSignal): Promise<void> {
    const h = this.launcherHold
    if (!h || signal?.aborted) return Promise.resolve()
    return new Promise((r) => { h.waiters.push(r); signal?.addEventListener('abort', () => r(), { once: true }) })
  }
  private pollLauncherHold() {
    this.holdTimer = setTimeout(async () => {
      this.holdTimer = null
      const h = this.launcherHold
      if (!h || this.closing) return
      let back = false
      try { back = await this.launcherBack() } catch {}
      const held = Date.now() - h.since
      // an update after which this server switches versions: at least updateHoldMs (the restart comes next and the queue
      // runs on the new version); one of root files only ('update-root') goes on as soon as the launcher is back
      if ((back && (h.stop !== 'update' || held >= this.updateHoldMs)) || held >= LAUNCHER_HOLD_MAX_MS) {
        this.endLauncherHold(back ? 'launcher back' : 'launcher not back in time')
        // the launcher's own stop (an update of root files only, a launcher restart) cut answers off while this server
        // stayed up: they go on now, as after a server restart (resumeCutOff)
        if (back) { try { this.resumeCutOff() } catch (err) { this.log.warn('continuing the answers cut off by the launcher stop failed', { err }) } }
        this.schedule()
      } else this.pollLauncherHold()
    }, this.launcherHoldPollMs)
    this.holdTimer.unref?.()
  }
  private endLauncherHold(why: string) {
    const h = this.launcherHold
    if (!h) return
    this.launcherHold = null
    if (this.holdTimer) clearTimeout(this.holdTimer)
    this.holdTimer = null
    this.log.info('engine launcher hold ended', { why, stop: h.stop, ms: Date.now() - h.since })
    for (const w of h.waiters.splice(0)) w()
  }

  schedule() {
    try { this.grantResumes() } catch (err) { this.log.error('resuming answered turns failed', { err }) }
    if (!this.acceptingTurns || this.dispatching || this.launcherHold) return
    this.dispatching = true
    try {
    const limit = this.concurrency()
    if (limit !== this.lastConcurrency) { this.lastConcurrency = limit; this.queueRevision++ }
    // Invalid queued state is terminal, never a permanent head blocking another user.
    for (const s of [...this.queued]) {
      const valid = this.db.query(`SELECT 1 FROM turns t JOIN users u ON u.id=t.user_id JOIN chats c ON c.id=t.chat_id
        JOIN messages a ON a.id=t.message_id JOIN messages m ON m.id=t.user_message_id
        WHERE t.id=? AND t.status='queued' AND u.status='active' AND u.deleted_at IS NULL AND c.deleted_at IS NULL`).get(s.turnId)
      // only this queued turn goes, never an answer running in that chat for someone else; one of a person whose account
      // went says why (messages.stopped_for, QA TC-7431)
      if (!valid) {
        const i = this.queued.findIndex((x) => x.turnId === s.turnId)
        if (i < 0) continue
        const u = this.db.query('SELECT status, deleted_at FROM users WHERE id = ?').get(s.userId) as { status: string; deleted_at: string | null } | null
        this.dropQueuedAt(i, u?.deleted_at ? 'requester_removed' : u && u.status !== 'active' ? 'requester_disabled' : undefined)
      }
    }
    // short of memory: the rest wait in the queue and the capacity watcher looks again (system/limits.ts). Turns that
    // wait for a person hold no slot, but their idle engines are in the memory the check reads.
    const slots = this.slotsInUse()
    const room = this.queued.length && slots < limit ? memoryAdmission(slots, limit, this.running.size) : limit
    this.memoryCheckedAt = Date.now()
    this.dispatchRetry = false
    // answered turns waiting for a slot (grantResumes above) go before every queued answer
    // and the engines up (waiting ones too) stay under LIVE_ENGINES_PER_SLOT × the limit: past it, answers stay queued
    const liveCap = LIVE_ENGINES_PER_SLOT * limit
    const capHeld = this.queued.length > 0 && this.running.size >= liveCap && this.slotsInUse() < limit
    if (capHeld !== this.capHeld) {
      if (capHeld) this.log.warn('queued answers wait: too many engines up (answers waiting for a person)', { live: this.running.size, cap: liveCap, queued: this.queued.length })
      this.capHeld = capHeld
    }
    while (!this.resuming.some((id) => !this.running.get(id)?.waitingForPerson) && this.slotsInUse() < room && this.running.size < liveCap && this.queued.length) {
      const busy = new Set([...this.running.values()].map((e) => e.spec.chatId))
      const head = selectFairHead(this.queueEntries(), this.activeCounts(), this.queueStore.tickets(), busy)
      if (!head) break
      const i = this.queued.findIndex(s => s.turnId === head.turnId)
      const spec = this.queued[i]!
      let exec: TurnExec
      let timing: ReturnType<QueueStore['claim']>
      // a claim that failed is tried again only after MEMORY_RECHECK_MS (a busy database gets time to settle)
      const failed = this.claimFailures.get(spec.turnId)
      if (failed && Date.now() - failed.at < MEMORY_RECHECK_MS) { this.dispatchRetry = true; break }
      try { timing = this.queueStore.claim(head.turnId, head.userId) } catch (err) {
        // the claim's transaction rolled back: nothing committed, so the turn may be claimed again a little later
        const n = (failed?.n ?? 0) + 1
        if (n < CLAIM_TRIES) {
          this.claimFailures.set(spec.turnId, { n, at: Date.now() })
          this.log.warn('claiming a queued turn failed; trying again', { err, turn: spec.turnId, tries: n })
          this.dispatchRetry = true
          break
        }
        this.claimFailures.delete(spec.turnId)
        this.dispatchFailed(spec, err)
        continue
      }
      this.claimFailures.delete(spec.turnId)
      try {
        this.queued.splice(i, 1)
        this.queueRevision++
        if (!timing) { this.queueStore.settle(spec.userId); continue }
        Object.assign(spec, timing)
        exec = new TurnExec(this, spec)
      } catch (err) {
        // After a committed claim only this turn fails: it is never claimed again (not replayed), the queue goes on.
        this.dispatchFailed(spec, err)
        continue
      }
      this.running.set(spec.turnId, exec)
      try { this.publishChat(spec.userId, spec.chatId, 'updated') } catch (err) { this.log.warn('chat update after dispatch failed', { err, turn: spec.turnId }) }
      this.launch(exec)
    }
    const held = this.queued.length > 0 && this.slotsInUse() < limit && this.slotsInUse() >= room
    if (held !== this.memoryHeld) {
      if (held) this.log.warn('queued answers wait for memory', { running: this.slotsInUse(), live: this.running.size, concurrency: limit, queued: this.queued.length })
      else this.log.info('memory is back; queued answers run again')
      this.memoryHeld = held
    }
    // the line's reason, read after the dispatch: a slot is free but memory or the engines up hold the answers back
    const capNow = this.queued.length > 0 && this.slotsInUse() < limit && this.running.size >= liveCap
    this.heldReason = !this.queued.length ? null : held ? 'memory' : capNow ? 'cards' : null
    this.publishPositions()
    } catch (err) {
      // Never a latched stop: the queue tries again shortly (capacity watcher). A turn whose own dispatch failed
      // ended with an error above; a committed claim is never replayed.
      this.dispatchRetry = true
      this.log.error('queue dispatch failed; trying again', { err })
    } finally { this.dispatching = false }
  }

  /** Launch a dispatched turn's engine (TurnExec.run) through the start gate: at most startBurst within startSpreadMs,
   * first in first out. The turn already holds its slot (running), so queue order, limits and positions are what they
   * were without the gate; only the engine starts up to a few hundred ms later in a burst. */
  private launch(exec: TurnExec) {
    this.startGate.push(exec)
    this.launchGated()
  }
  private launchGated() {
    let now = this.gateNow()
    while (this.startGate.length) {
      // the clock is read per launch: a launch's own work counts
      now = this.gateNow()
      while (this.recentLaunches.length && now - this.recentLaunches[0]! >= this.startSpreadMs) this.recentLaunches.shift()
      if (this.startSpreadMs > 0 && this.startBurst > 0 && this.recentLaunches.length >= this.startBurst) break
      const exec = this.startGate.shift()!
      this.recentLaunches.push(now)
      this.runExec(exec)
    }
    if (this.startGate.length && !this.launchTimer) {
      const wait = Math.max(1, Math.ceil(this.recentLaunches[0]! + this.startSpreadMs - now))
      this.launchTimer = setTimeout(() => { this.launchTimer = null; this.launchGated() }, wait)
    }
  }
  private runExec(exec: TurnExec) {
    // the opt-in error report of a failed or timed-out turn reads the saved end state after the turn's own end
    // (system/error-reports.ts; nothing happens when reports are off)
    exec.run().catch((err) => this.log.error('turn run failed', { err, turn: exec.id })).finally(() => { try { reportTurnEnd(this.db, exec.id) } catch { /* never breaks a turn */ } })
  }
  /** A turn stopped before its engine launched (Stop, a deleted chat, shutdown): it leaves the gate and runs now, which
   * only ends it (TurnExec.run skips the engine once stopReason is set), so its slot comes back at once. After the
   * stop's own code (a microtask), never inside it. */
  private ungate(exec: TurnExec) {
    const i = this.startGate.indexOf(exec)
    if (i < 0) return
    this.startGate.splice(i, 1)
    queueMicrotask(() => this.runExec(exec))
  }

  /** The dispatch of one queued turn threw (claim, the turn's start): that turn ends with an error, nothing else. */
  private dispatchFailed(spec: TurnSpec & QueueTiming, err: unknown) {
    this.log.error('turn dispatch failed; the answer ends with an error', { err, turn: spec.turnId })
    const i = this.queued.findIndex(s => s.turnId === spec.turnId)
    if (i >= 0) this.queued.splice(i, 1)
    this.claimFailures.delete(spec.turnId)
    this.positions.delete(spec.turnId)
    this.queueRevision++
    try {
      const now = new Date().toISOString()
      this.db.transaction(() => {
        this.db.query("UPDATE turns SET status='error', ended_at=?, error='dispatch failed', people_checked = CASE WHEN status = 'queued' THEN 1 ELSE people_checked END, shared_checked = CASE WHEN status = 'queued' AND shared_checked = 0 THEN 1 ELSE shared_checked END WHERE id=? AND status IN ('queued','running')").run(now, spec.turnId)
        this.db.query("UPDATE messages SET status='error', error=?, updated_at=? WHERE id=? AND status='streaming'")
          .run(JSON.stringify(engineError('crash', spec.locale)), now, spec.assistantId)
        this.queueStore.settle(spec.userId)
      })()
      {
        const row = this.store.messageRow(spec.assistantId), chatRow = this.store.chatRow(spec.chatId)
        if (row && chatRow) this.hub.publish(spec.userId, { type: 'message.done', data: { chatId: spec.chatId, messageId: spec.assistantId, status: 'error', message: messageFor(this, chatRow, row, spec.userId, spec.locale) } })
        if (row && chatRow) publishDoneToOthers(this, spec.chatId, spec.assistantId, spec.userId, 'error')
      }
      this.publishChat(spec.userId, spec.chatId, 'updated')
    } catch (e) {
      // the rows stay as they are (a restart's recovery ends them); the turn is out of the queue either way
      this.log.error('ending a turn whose dispatch failed failed', { err: e, turn: spec.turnId })
    }
  }

  private publishPositions() {
    const now = new Map<string, number>()
    for (const e of this.running.values()) now.set(e.id, 0)
    this.orderedQueue().forEach((s, i) => now.set(s.turnId, i + 1))
    const all = new Map([...this.running.values()].map((e) => [e.id, e.spec] as const))
    for (const s of this.queued) all.set(s.turnId, s)
    // a waiting answer is told again when the reason of the wait changed, not only its place
    const reasonChanged = this.heldReason !== this.toldReason
    this.toldReason = this.heldReason
    for (const [id, pos] of now) {
      if (this.positions.get(id) === pos && !(pos > 0 && reasonChanged)) continue
      const s = all.get(id)!
      this.hub.publish(s.userId, { type: 'queue.position', data: { chatId: s.chatId, messageId: s.assistantId, turnId: id, position: pos, epoch: this.queueEpoch, revision: this.queueRevision, ...(pos > 0 && this.heldReason ? { held: this.heldReason } : {}) } })
    }
    this.positions = now
  }
  private toldReason: QueueHeld | null = null
  private heldOf(turnId: string): { queueHeld?: QueueHeld } { const h = this.queueHeld(turnId); return h ? { queueHeld: h } : {} }
  /** why this chat's queued answer waits though a slot is free (heldReason); null: it waits for a working answer to end */
  queueHeld(turnId: string): QueueHeld | null {
    return this.heldReason && this.queued.some((s) => s.turnId === turnId) ? this.heldReason : null
  }

  /** called by TurnExec.finish */
  turnFinished(exec: TurnExec) {
    if (this.running.get(exec.id) !== exec) return
    this.running.delete(exec.id)
    // an answer in the person's Chrome finished: its run (the chat's) no longer holds one of the profile's runs; its
    // window stays for the next message (chrome-extension/src/runs.ts)
    if (exec.browserVia === 'chrome') try { this.chrome.endRun(exec.spec.userId, exec.spec.chatId, false) } catch (e) { this.log.warn('chrome run end failed', { err: e }) }
    this.quarantined.delete(exec.id)
    this.parked.delete(exec.id)
    this.placeTold.delete(exec.id)
    this.turnStopsWaiting(exec)
    this.queueRevision++
    this.positions.delete(exec.id)
    this.schedule()
  }
  /**
   * The person answered every AI question of an answer while that answer was still ending (routes/chats.ts answerLater
   * keeps the answers and leaves the next turn to this): once the chat is free, the next turn starts with them, as that
   * answer's own person and app (its turn row). Called when an answer ends (TurnExec.finish), when a quarantined slot is
   * let go (probeQuarantined) and after start-up recovery (a restart between the answer and the end): the answers are
   * in the database, so none is lost. `chatId`: that chat only. A turn that cannot start (the queue is full, the chat is
   * gone) opens its cards again (chat/open-questions.ts).
   */
  startAnsweredTurns(chatId?: string, recovered = false) {
    const rows = (chatId
      ? this.db.query('SELECT DISTINCT message_id, user_id, chat_id, turn_id FROM open_questions WHERE chat_id = ? AND answer IS NOT NULL').all(chatId)
      : this.db.query('SELECT DISTINCT message_id, user_id, chat_id, turn_id FROM open_questions WHERE answer IS NOT NULL').all()) as { message_id: string; user_id: string; chat_id: string; turn_id: string }[]
    for (const q of rows) {
      if (this.activeTurn(q.chat_id) || this.endingUnconfirmed(q.chat_id)) continue
      const ready = readyAnswers(this.db, q.message_id, q.user_id)
      if (!ready) continue
      const t = this.db.query('SELECT window_id, client_kind, engine, model, effort, session_id FROM turns WHERE id = ?').get(q.turn_id) as { window_id: string | null; client_kind: string | null; engine: EngineId; model: string | null; effort: string | null; session_id: string | null } | null
      const chat = this.store.chatRow(q.chat_id)
      try {
        if (!chat || chat.deleted_at || !t) throw new Error('the chat is gone')
        const locale = this.userLocale(q.user_id)
        const hidden = labelsHidden(this.db, isSharedRow(chat), q.message_id)
        // a browser site's call runs again in the window whose browser it was for
        // the answer goes on as the sign-in that asked the first turn (its step-up read live at each tool call)
        this.createTurn({ chat, userId: q.user_id, locale, windowId: ready.window ?? t.window_id, clientKind: t.client_kind, sessionId: t.session_id, engine: t.engine, model: t.model, effort: effortOf(t.effort),
          user: { parentId: (chat) => pressParent(this.db, chat.active_leaf_id, q.message_id), content: answerWords(ready.answers, ready.requests, locale, hidden), attachments: [], clientMessageId: `answer-${ready.requests.at(-1)!.requestId}` },
          answered: answersToSave(ready.answers, ready.requests, locale, hidden), ...(recovered ? { recovered: true as const } : {}) })
      } catch (e) {
        this.log.warn('the answer to the AI\'s question could not start the next turn', { err: e, turn: q.turn_id })
        for (const r of reopenAnswers(this.db, q.message_id, q.user_id)) this.hub.publish(q.user_id, { type: 'turn.request', data: r })
        try { this.publishChat(q.user_id, q.chat_id, 'updated') } catch {}
      }
    }
  }
  /** An engine whose termination is unproven still owns its slot (and its chat) until turnFinished confirms it, or
   * probeQuarantined finds the engine gone or the bounded wait over. */
  turnQuarantined(exec: TurnExec) {
    if (this.running.get(exec.id) !== exec || this.quarantined.has(exec.id)) return
    this.quarantined.add(exec.id)
    this.turnEngineEnding(exec)
    this.log.error('turn slot quarantined: termination unconfirmed', { turn: exec.id })
  }

  /** The launcher's count of live engines; null: no answer (unreachable, an older launcher). */
  async launcherLiveTurns(): Promise<number | null> {
    const sock = this.ctx.config.engine.launcherSock ?? path.join(this.ctx.engineConfig.runDir, 'launcher.sock')
    return (await launcherStatus(sock, 1000, this.recoveryAbort.signal))?.liveTurns ?? null
  }

  /** Each quarantined turn that already ended: its slot is given back once its engine is confirmed gone (its process
   * group no longer exists; with no group known, the launcher reports no live engine at all), or, unconfirmed, after
   * the bounded wait past the turn's wall deadline (the answer is already saved as failed). Until then it holds the
   * slot and its chat, so nothing new runs beside an engine that may still write (docs/DECISIONS.md). */
  async probeQuarantined(): Promise<void> {
    if (this.probing) return
    this.probing = true
    this.probedAt = Date.now()
    try {
      let live: number | null | undefined
      for (const id of [...this.quarantined]) {
        const exec = this.running.get(id)
        if (!exec) { this.quarantined.delete(id); continue }
        const q = exec.quarantineState()
        if (!q) {
          // still ending: its own finish releases or keeps the slot; one stuck on a launcher that never confirms the
          // end is made to end at the release time (the next probe then decides on its slot)
          if (exec.abandonOverdue()) this.log.error('quarantined turn never ended; stopped waiting for its launcher', { turn: id })
          continue
        }
        let reason: 'engine_gone' | 'launcher_idle' | 'deadline' | null = null
        if (q.pgid !== null) { if (processGroupGone(q.pgid)) reason = 'engine_gone' }
        else {
          if (live === undefined) live = await this.launcherLiveTurns().catch(() => null)
          if (live === 0) reason = 'launcher_idle'
        }
        if (!reason && performance.now() >= q.releaseAt) reason = 'deadline'
        if (!reason || this.running.get(id) !== exec || !this.quarantined.has(id)) continue
        if (reason === 'deadline') this.log.error('quarantined turn slot released at its deadline; engine end unconfirmed', { turn: id, pgid: q.pgid })
        else this.log.warn('quarantined turn slot released: engine gone', { turn: id, reason })
        this.turnFinished(exec)
        try { this.publishChat(exec.spec.userId, exec.spec.chatId, 'updated') } catch (err) { this.log.warn('chat update after a released slot failed', { err, turn: id }) }
        // its questions answered while it was ending: the next turn starts now (chat/open-questions.ts)
        try { this.startAnsweredTurns(exec.spec.chatId) } catch (err) { this.log.warn('starting an answered turn failed', { err, turn: id }) }
      }
    } catch (err) {
      this.log.error('quarantine probe failed', { err })
    } finally { this.probing = false }
  }

  /** Stop the running or queued turn of a chat. */
  stopChat(chatId: string): string | null {
    for (const e of this.running.values()) if (e.spec.chatId === chatId) {
      // an answer that already ended but whose engine end is unconfirmed: look again now (Stop cannot do more)
      if (e.quarantineState()) void this.probeQuarantined()
      else e.stop('stopped')
      return e.id
    }
    const i = this.queued.findIndex((s) => s.chatId === chatId)
    if (i < 0) return null
    return this.dropQueuedAt(i)
  }

  /** Stop the queued turn at this place in line (Stop on a queued answer, or the person's own turns dropped). */
  private dropQueuedAt(i: number, why?: StoppedFor): string {
    const spec = this.queued[i]!
    const chatId = spec.chatId
    const now = new Date().toISOString()
    this.db.transaction(() => {
      this.db.query("UPDATE turns SET status = 'stopped', ended_at = ?, people_checked = CASE WHEN status = 'queued' THEN 1 ELSE people_checked END, shared_checked = CASE WHEN status = 'queued' AND shared_checked = 0 THEN 1 ELSE shared_checked END WHERE id = ? AND status='queued'").run(now, spec.turnId)
      this.db.query("UPDATE messages SET status = 'stopped', stopped_for = ?, updated_at = ? WHERE id = ? AND status='streaming'").run(why ?? null, now, spec.assistantId)
      this.queueStore.settle(spec.userId)
    })()
    this.queued.splice(i, 1)
    this.claimFailures.delete(spec.turnId)
    this.positions.delete(spec.turnId)
    this.queueRevision++
    const row = this.store.messageRow(spec.assistantId)
    const chatRow = this.store.chatRow(chatId)
    if (row && chatRow) this.hub.publish(spec.userId, { type: 'message.done', data: { chatId, messageId: spec.assistantId, status: 'stopped', message: messageFor(this, chatRow, row, spec.userId, spec.locale) } })
    if (row && chatRow) publishDoneToOthers(this, chatId, spec.assistantId, spec.userId, 'stopped')
    this.publishChat(spec.userId, chatId, 'updated')
    this.schedule()
    this.publishPositions()
    return spec.turnId
  }

  // ---------------- turns ----------------
  /**
   * Save the (optional) user message and the empty answer, record the turn as queued and enqueue it.
   * `user` = new user message (send / edit); `answerTo` = existing user message (regenerate).
   */
  createTurn(o: {
    /** Scheduled runs create their chat inside the admission transaction, after the capacity check. */
    chat: ChatRow | (() => ChatRow); userId: string; locale: Locale; windowId: string | null; clientKind: string | null
    /** the sign-in that asks (TurnSpec.sessionId): none for a scheduled run, Slack or a turn the server starts */
    sessionId?: string | null
    /** sent from a linked profile's side panel (its link: chrome/panel.ts) */
    panelLink?: string | null
    engine: EngineId; model: string | null
    /** the depth (Effort); absent = the chat's own (null: not chosen) */
    effort?: Effort | null
    /** a scheduled run decides its engine, model and depth from the chat it lands in (the shared chat it posts into, or
     * its new chat), inside the admission transaction; it replaces engine / model / effort / substitutedFrom */
    engineFor?: (chat: ChatRow) => { engine: EngineId; model: string | null; effort?: Effort | null; substitutedFrom?: EngineId }
    substitutedFrom?: EngineId
    /** the person's device time zone (TurnSpec.timeZone) */
    timeZone?: string
    /** where the message was typed (TurnSpec.origin) */
    origin?: 'search'
    /** `parentId` a function: read inside the admission transaction from the chat `chat()` returned (a scheduled run that
     * continues an existing chat under its newest answer) */
    user?: { parentId: string | null | ((chat: ChatRow) => string | null); content: string; attachments: Attachment[]; clientMessageId: string
      /** the message it quotes (checked by the send: routes/chats.ts sendAs) and the people it mentions (kept by it) */
      reply?: { kind: string; id: string } | null; mentions?: readonly string[] }
    answerTo?: MessageRow
    scheduled?: { id: string; dueAt: string; commit(chatId: string): void }
    /** the user message answers the AI's open questions (chat/open-questions.ts): the engine message names them */
    answered?: AnsweredQuestion[]
    /** what of the user message the person typed (chat/typed-text.ts): a string only that part (an Edit of a message that
     * was not all typed: typedAfterEdit; a send with the app's text in it: sentTyped; a form's own text); `true` or
     * absent all of it, as before (a send, Slack, a scheduled run's task: its owner's text). Not with `answered` (a card
     * answer keeps its own words there) */
    typed?: true | string
    /** started by start-up recovery (TurnSpec.recovered) */
    recovered?: true
    /** the server sent the user message for the person (the continue after a restart: resumeCutOff): messages.auto_sent,
     * so none of it counts as their words, it closes none of their cards and tells nobody of a new message */
    autoSent?: true
  }): TurnStarted {
    // A resend is a read even during drain or at capacity. It never gets a new ticket.
    if (typeof o.chat !== 'function' && o.user) {
      const existing = this.existingTurn(o.chat.id, o.user.clientMessageId)
      if (existing) return existing
    }
    if (o.scheduled) {
      const existing = this.db.query('SELECT chat_id, user_message_id FROM turns WHERE schedule_id=? AND scheduled_for=? AND user_id=?')
        .get(o.scheduled.id, o.scheduled.dueAt, o.userId) as { chat_id: string; user_message_id: string } | null
      if (existing) {
        const message = this.store.messageRow(existing.user_message_id)
        if (!message?.client_message_id) throw new Error('scheduled occurrence lost its message')
        const result = this.existingTurn(existing.chat_id, message.client_message_id)
        if (!result) throw new Error('scheduled occurrence lost its turn')
        this.db.transaction(() => o.scheduled!.commit(existing.chat_id))()
        return result
      }
    }
    const turnId = newId(), now = new Date().toISOString()
    let userMessageId = o.answerTo?.id ?? '', assistantId = '', queueSeq = 0
    let chat!: ChatRow
    let closedQuestions: ReturnType<typeof closeChatQuestions> = []
    let engine = o.engine, model = o.model, effort: Effort | null = null, substitutedFrom = o.substitutedFrom
    this.db.transaction(() => {
      this.checkQueueRoom(o.userId, o.locale)
      chat = typeof o.chat === 'function' ? o.chat() : o.chat
      if (o.engineFor) {
        const te = o.engineFor(chat)
        engine = te.engine; model = te.model; substitutedFrom = te.substitutedFrom
        effort = te.effort !== undefined ? te.effort ?? null : effortOf(chat.effort) ?? teamDefault(this.ctx).effort ?? null
      // no depth named (the server's own turns: drafts, merges, Slack): the chat's, else the team default
      } else effort = o.effort !== undefined ? o.effort ?? null : effortOf(chat.effort) ?? teamDefault(this.ctx).effort ?? null
      if (this.endingUnconfirmed(chat.id)) throw new HttpError('conflict', tr('earlierAnswerEnding', o.locale), { params: { reason: 'earlier_answer_ending' } })
      if (this.activeTurn(chat.id) || this.db.query("SELECT 1 FROM turns WHERE chat_id=? AND status IN ('queued','running')").get(chat.id)) {
        throw new HttpError('conflict')
      }
      queueSeq = this.queueStore.admit(o.userId)
      // the next quiet moment gives the first in line a fresh grace period (shared-waiting.ts)
      this.sharedWaiting.turnStarted(chat.id)
      if (o.user) {
        userMessageId = this.store.insertMessage({ chatId: chat.id, parentId: typeof o.user.parentId === 'function' ? o.user.parentId(chat) : o.user.parentId, role: 'user', authorId: o.userId, content: o.user.content,
          attachments: o.user.attachments, status: 'done', clientMessageId: o.user.clientMessageId, autoSent: !!o.scheduled || !!o.autoSent, reply: o.user.reply ?? null, mentions: o.user.mentions ?? [] })
        if (o.answered?.length) saveAnswered(this.db, userMessageId, o.answered)
        else if (typeof o.typed === 'string') saveTypedOnly(this.db, userMessageId, o.typed)
      }
      // the AI's questions still open here go: answered ones with this turn, the rest because the chat went on. The
      // person's own new message, typed in an app they watch, also closes their waiting approval cards as not done, as
      // typing instead of answering a permission prompt does in Claude Code (docs/decisions/20261128-stale-approval-
      // cards.md). Not an answer to a card (a press), a scheduled run, a question from Slack or a turn the server starts:
      // nobody moved on there. Another person's message in a shared chat leaves them: only the asker decides their card
      // The server's continue after a restart (autoSent) closes the asker's cards still waiting under the cut answer too:
      // the continue goes on from there, and a press on one meanwhile would do its action a second time (the AI is told
      // which ones closed and asks again if it still needs them: open-questions.ts movedOnNote 'restart')
      const movedOnBy = o.user && !o.scheduled && (o.autoSent || (!o.answered?.length && !questionsWaitInCall(o.clientKind))) ? o.userId : null
      closedQuestions = closeChatQuestions(this.db, chat.id, userMessageId || null, movedOnBy)
      assistantId = this.store.insertMessage({ chatId: chat.id, parentId: userMessageId, role: 'assistant', authorId: null, content: '', status: 'streaming',
        turnId, engine, model })
      // a shared chat's answer is recorded from the moment it exists: what it reads, who saw the chat then (an answer
      // without a record is hidden from everyone but its runner: chat/shared-answers.ts)
      if (isSharedRow(chat)) newAnswerRecord(this.db, chat.id, assistantId)
      // shared_checked and people_checked stay 0 while it waits: they are set when THIS build starts it (queue-store.ts
      // claim, turns.ts create) or ends it without running it. A queued turn an older build picks up after a rollback
      // runs without the shared chats' gates and keeps 0, so the rollback guards see it (chat/shared.ts
      // unshareUncheckedChats, chat/people-guard.ts unsharePeopleChecked; they pass turns still queued)
      this.db.query(`INSERT INTO turns (id, chat_id, user_id, engine, model, effort, status, started_at, queued_at, message_id, user_message_id, window_id, client_kind, queue_seq, schedule_id, scheduled_for, shared_checked, people_checked, session_id)
        VALUES (?,?,?,?,?,?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, ?)`).run(turnId, chat.id, o.userId, engine, model, effort, now, now, assistantId, userMessageId, o.windowId, o.clientKind, queueSeq, o.scheduled?.id ?? null, o.scheduled?.dueAt ?? null, o.scheduled ? null : o.sessionId ?? null)
      // a chat without a title gets a placeholder from this message (title.ts); the AI may name it later (set_title)
      // never a stored connection secret of this person in it (QA INT-13, B-W5-1). A continuation's "<original>
      // (이어서)" (title_source 'fork', chat/fork.ts) is replaced by its first new message's placeholder the same way and
      // becomes automatic; nothing to make one of keeps it (docs/decisions/20261128-fork-retitle-first-message.md)
      const placeholder = o.user && (!chat.title || chat.title_source === 'fork')
        ? placeholderTitle(o.user.content, o.user.attachments, titleHider(redactorFor(this.ctx, o.userId), o.user.content), !!chat.side_room_id) : ''
      // the title as the row has it now, never the one read before the send's awaits (a rename meanwhile wins); an empty
      // one gets the placeholder
      const title = chat.title ? null : placeholder
      // a shared chat keeps its creator's engine: another person's turn runs on theirs without changing the chat's
      if (isSharedRow(chat) && chat.user_id !== o.userId) this.db.query("UPDATE chats SET active_leaf_id = ?, title = COALESCE(NULLIF(title, ''), ?, ''), updated_at = ? WHERE id = ?").run(assistantId, title, now, chat.id)
      else this.db.query("UPDATE chats SET active_leaf_id = ?, title = COALESCE(NULLIF(title, ''), ?, ''), engine = ?, model = ?, effort = ?, updated_at = ? WHERE id = ?")
        .run(assistantId, title, engine, model, effort, now, chat.id)
      // only while it is still the continuation's title (a rename by the person in the meantime wins)
      if (chat.title_source === 'fork' && placeholder) this.db.query("UPDATE chats SET title = ?, title_source = 'auto' WHERE id = ? AND title_source = 'fork'").run(placeholder, chat.id)
      // the chat's first message came from ⌘K "Ask Trina": search_chats leaves it out while that is its only question
      if (o.origin === 'search' && o.user) this.db.query('UPDATE chats SET from_search = 1 WHERE id = ? AND NOT EXISTS (SELECT 1 FROM messages WHERE chat_id = chats.id AND role = \'user\' AND id <> ?)').run(chat.id, userMessageId)
      o.scheduled?.commit(chat.id)
    })()
    const spec: TurnSpec & QueueTiming = { turnId, chatId: chat.id, userId: o.userId, assistantId, userMessageId, windowId: o.windowId, clientKind: o.clientKind, ...(o.sessionId && !o.scheduled ? { sessionId: o.sessionId } : {}), ...(o.panelLink ? { panelLink: o.panelLink } : {}), engine, model, effort, locale: o.locale,
      queueSeq, ...(substitutedFrom ? { substitutedFrom } : {}), ...(o.timeZone ? { timeZone: o.timeZone } : {}), ...(o.origin ? { origin: o.origin } : {}), ...(o.recovered ? { recovered: true as const } : {}) }
    // a shared chat: other people's questions this message closed before they answered (QA S-125; turn.ts names them).
    // Not for a scheduled run (nobody watches it to choose) or a regenerate (no new message)
    // Who asked, never the question's words: those are the asker's alone
    const closedOthers = isSharedRow(chat) && o.user && !o.scheduled ? closedQuestions.filter((q) => !q.answered && q.userId !== o.userId && q.question).map((q) => ({ name: labelName(this.store, q.userId) })) : []
    if (closedOthers.length) spec.closedOthers = closedOthers
    // the person's own waiting cards this message went past: each call is declined for the AI (turn.ts movedOnNote)
    const movedOn = closedQuestions.flatMap((q) => (q.movedOn ? [{ ...q.movedOn, userId: q.userId }] : []))
    const ownMoved = movedOn.filter((m) => m.userId === o.userId)
    if (ownMoved.length) spec.movedOn = ownMoved.map((m) => ({ tool: m.tool, args: m.args }))
    // another person's waiting read cards this message closed in a shared chat (docs/decisions/20261130-shared-chat-
    // waiting-card.md): whose request stopped there (turn.ts closedCardNote). Who, never what
    const closedCards = [...new Set(movedOn.filter((m) => m.userId !== o.userId).map((m) => m.userId))].map((id) => ({ name: labelName(this.store, id) }))
    if (closedCards.length) spec.closedCards = closedCards
    // what the sending window shows at this moment, for looking_at (realtime/looking.ts; never for a scheduled run)
    if (o.windowId && !o.scheduled) this.looking.snapshot(turnId, o.userId, o.windowId)
    // as the person who sent it sees them (a shared chat: chat/shared.ts messageFor)
    const asSender = (id: string) => messageFor(this, chat, this.store.messageRow(id)!, o.userId, o.locale)
    const userMessage = o.user ? asSender(userMessageId) : null
    const assistantMessage = asSender(assistantId)
    // a person's message in a chat shared with people or a project's shared chat tells the others (chat/message-notices.ts), before the chat.updated
    // below carries their unread number. Only what the person wrote: never a scheduled run's, the answer to the AI's
    // question or card (`answered`: their pick, written for the AI), or a question asked from Slack
    const told = o.user && !o.scheduled && !o.autoSent && !o.answered?.length && o.clientKind !== 'slack' ? noteSharedMessage(this.ctx, chat, userMessageId, o.userId) : undefined
    // Admission is already durable. Notification failure must not leave it outside the live queue.
    this.enqueue(spec)
    // a pause for an answer that stopped or failed: the person's own new turn (an Edit, a Regenerate) takes it off, they
    // go after that answer; anyone else's now sits under a conversation that went on (send-queue.ts)
    try { this.sendQueue.chatWentOn(chat.id, o.userId) } catch (err) { this.log.warn('queue pause update failed', { err, chat: chat.id }) }
    try {
    for (const q of closedQuestions) this.hub.publish(q.userId, { type: 'turn.request.closed', data: { turnId: q.turnId, requestId: q.requestId, reason: q.answered ? 'answered' : 'turn_ended' } })
    // the step under the asking answer stops waiting and says the person went past it ("답하지 않고 넘어가서 하지 않았어요")
    // (the server's continue: nobody went past it, the step just stops waiting)
    for (const m of movedOn) settleWaitingStep(this, m.userId, m.messageId, m.tool, o.autoSent ? null : 'moved_on')
    // the AI's questions this turn closed: each one's step holds its answer, or says it was not answered
    for (const q of closedQuestions) if (q.ask) settleAskStep(this, q.userId, q.ask, this.userLocale(q.userId))
    if (o.scheduled) this.publishChat(o.userId, chat.id, 'created')
    if (userMessage) this.hub.publish(o.userId, { type: 'message.created', data: { chatId: chat.id, message: userMessage } })
    this.hub.publish(o.userId, { type: 'message.created', data: { chatId: chat.id, message: assistantMessage } })
    } finally { this.schedule() }
    this.publishChat(o.userId, chat.id, 'updated', told?.size ? { notices: told } : {})
    return { userMessage, assistantMessage: asSender(assistantId), turnId,
      queuePosition: this.queuePosition(turnId) ?? 0, queueEpoch: this.queueEpoch, queueRevision: this.queueRevision, ...this.heldOf(turnId) }
  }

  /**
   * The queue is held in memory: it may not grow without end (docs/DECISIONS.md "클라우드 리눅스 서버"). The team may
   * have at most max(10, 4 × concurrency, 3 × min(active people,100)) waiting, one person at most 3; above that the send is refused with
   * 429 and Retry-After (the composer keeps the text). Running turns do not count.
   */
  checkQueueRoom(userId: string, locale: Locale): void {
    if (!this.acceptingTurns) {
      this.queueRejections.draining++
      throw new HttpError('unavailable', undefined, { retryAfter: QUEUE_RETRY_AFTER_S, params: { reason: this.recovering ? 'queue_recovery' : 'draining' } })
    }
    const counts = this.db.query("SELECT COUNT(*) team, COALESCE(SUM(user_id = ?),0) mine FROM turns WHERE status='queued'").get(userId) as { team: number; mine: number }
    // Conservatively include an in-memory item until reconciliation, including after a failed DB write.
    const team = Math.max(counts.team, this.queued.length)
    const mine = Math.max(counts.mine, this.queued.filter((s) => s.userId === userId).length)
    // the team's people (guests take no seat, so they add no room to the team's queue)
    const people = (this.db.query("SELECT COUNT(*) n FROM users WHERE status='active' AND deleted_at IS NULL AND guest = 0").get() as { n: number }).n
    const teamMax = Math.max(QUEUE_TEAM_MIN, 4 * this.concurrency(), QUEUE_PER_USER * Math.min(people, 100))
    if (team < teamMax && mine < QUEUE_PER_USER) return
    const reason = team >= teamMax ? 'queue_full' : 'queue_full_user'
    this.queueRejections[reason]++
    throw new HttpError('rate_limited', (QUEUE_FULL[locale] ?? QUEUE_FULL.en)[reason], { retryAfter: QUEUE_RETRY_AFTER_S, params: { reason } })
  }

  /** The turn that answers a client message id (idempotent resend). */
  /** `userId`: the caller; in a shared chat only a message they sent themselves is theirs to send again. */
  existingTurn(chatId: string, clientMessageId: string, userId?: string): TurnStarted | null {
    const u = this.db.query('SELECT id, author_id FROM messages WHERE chat_id = ? AND client_message_id = ?').get(chatId, clientMessageId) as { id: string; author_id: string | null } | null
    if (!u) return null
    const chat = this.store.chatRow(chatId)
    if (!chat || (userId !== undefined && isSharedRow(chat) && u.author_id !== userId)) return null
    const t = this.db.query('SELECT id, message_id FROM turns WHERE user_message_id = ? ORDER BY id LIMIT 1').get(u.id) as { id: string; message_id: string } | null
    const user = this.store.messageRow(u.id)
    const answer = t ? this.store.messageRow(t.message_id) : null
    if (!t || !user || !answer) return null
    const viewer = userId ?? chat.user_id
    const L = this.userLocale(viewer)
    return { userMessage: messageFor(this, chat, user, viewer, L), assistantMessage: messageFor(this, chat, answer, viewer, L), turnId: t.id, queuePosition: this.queuePosition(t.id) ?? 0, queueEpoch: this.queueEpoch, queueRevision: this.queueRevision, ...this.heldOf(t.id) }
  }

  /** A message as the API returns it: a streaming answer carries the live text, not the last 0.3 s save. */
  liveMessage(r: MessageRow) {
    const e = r.status === 'streaming' ? this.execForMessage(r.id) : undefined
    return this.store.toMessage(r, e ? { content: e.content, steps: e.steps.map((s) => ({ ...s })) } : undefined)
  }

  // ---------------- what turns need ----------------
  sessionStash(chatId: string, sid: string) { return path.join(this.ctx.config.dataDir, 'sessions', chatId, `${sid}.jsonl`) }

  groupNames(p: { groups: string[] }): string[] {
    if (!p.groups.length) return []
    return (this.db.query(`SELECT name FROM groups WHERE id IN (${p.groups.map(() => '?').join(',')}) ORDER BY name`).all(...p.groups) as { name: string }[]).map((r) => r.name)
  }
  memoriesForPrompt(userId: string): { id: string; text: string }[] {
    return this.db.query(`SELECT id, text FROM memories WHERE user_id = ? ORDER BY (source = 'user') DESC, created_at DESC, id DESC LIMIT ${MEMORIES_FOR_PROMPT}`).all(userId) as { id: string; text: string }[]
  }
  /** The ids of the person's memories the AI gets now: the newest MEMORIES_FOR_PROMPT that fit in the memory block
   * (prompt.ts memoryLines). The others are kept and listed, not given to the AI (Settings › 메모리 says so). */
  memoriesInUse(userId: string, memoryTokens?: number): Set<string> {
    const rows = this.memoriesForPrompt(userId)
    return new Set(rows.slice(0, memoryLines(rows, memoryTokens).length).map((r) => r.id))
  }
  /** The chat's project as the turn sees it: only while the person can still read the project folder (tab 2
   * "권한 회수": a project stays attached to the chat, but its name, folder and instructions stop reaching the AI), and
   * never while its folder is in the trash, for anyone, admins included: its path may be another folder's by now
   * (as for the dev environment's box). Admins still see, edit and delete the project itself (canSeeProject). */
  projectForChat(projectId: string | null, user: Principal) {
    if (!projectId) return null
    const p = this.store.projectRow(projectId)
    if (!p || p.trashed_with !== null || !canSeeProject(this.files, user, p)) return null
    return { id: p.id, name: p.name, folderPath: p.folder_path, instructions: p.instructions, createdBy: p.created_by, instructionsAuthor: p.instructions_author, instructionsAuthored: p.instructions_authored }
  }
  /**
   * Project instructions count as outside content (remember protection) unless this person wrote every saved version
   * of them: they are the recorded author and the instructions are still what they last saved (a build without the
   * author columns may have changed them since). Not created_by: an admin may have rewritten the creator's
   * instructions (docs/DECISIONS.md "Projects: a folder with instructions").
   */
  projectTaints(project: { instructions: string; instructionsAuthor: string | null; instructionsAuthored: string | null } | null, userId: string): boolean {
    if (!project || project.instructions.trim() === '') return false
    return !(project.instructionsAuthor === userId && project.instructionsAuthored === project.instructions)
  }
  /** Messages of a branch up to `leafId` (inclusive), for a fresh engine session. */
  history(leafId: string | null, shared: { runner: string; withheld: ReadonlySet<string>; everyone: boolean; copies?: ReadonlyMap<string, Pick<Attachment, 'id' | 'name'>> } | null = null): { id: string; role: 'user' | 'assistant'; content: string }[] {
    // a shared project chat (chat/shared.ts): who wrote each message, the attachments as the person whose turn it is
    // may see them now, and nothing of an answer hidden from them (chat/shared-answers.ts)
    if (shared) return labelledTranscript(this.store, leafId, shared.runner, shared.withheld, shared.everyone, shared.copies)
    // (an answer stopped or failed before any text, that ran tools: a line in its place, for its step record)
    return this.store.pathTo(leafId).flatMap((m): { id: string; role: 'user' | 'assistant'; content: string }[] => {
      if (m.role === 'user') return [{ id: m.id, role: m.role, content: composeMessage(m, this.store.attachmentsOf(m)) }]
      const content = m.content.trim() ? m.content : emptyAnswerText(m)
      return content === null ? [] : [{ id: m.id, role: m.role, content }]
    })
  }

  siteGranted(userId: string, host: string): boolean {
    return !!this.db.query('SELECT 1 FROM browser_site_grants WHERE user_id = ? AND host = ?').get(userId, host)
  }
  grantSite(userId: string, host: string) {
    this.db.query('INSERT OR IGNORE INTO browser_site_grants (user_id, host) VALUES (?, ?)').run(userId, host)
  }

  /** files.changed to everyone who can read the changed paths (each person sees only their visible paths).
   * Component C owns files.changed (team-files/changes.ts): once it listens to the FileService 'changed' events it
   * already published every tool write (and make_file / uploads), so this fallback only runs without C. */
  publishFileChanges(changes: FileChange[]) {
    if (this.files.events.listenerCount('changed') > 0) return
    const rules = this.files.rules()
    this.hub.publishEach((uid) => {
      let p
      try { p = this.files.principal(uid) } catch { return null }
      const mine = changes.filter((c) => atLeast(rules.access(p, c.path.split('/')), 'read'))
      return mine.length ? { type: 'files.changed', data: { changes: mine } } : null
    })
  }

  /**
   * chat.updated to the person's windows: the chat as the list shows it (its run state, Chat.waiting, unseen and
   * lastOutcome). `notify`: a live change worth telling the person about (docs/DECISIONS.md "Session markers": a card
   * opened, a long answer ended). `window`: to that window only (a card only it shows opened there; the chat itself is
   * the same as everyone's).
   */
  publishChat(userId: string, chatId: string, change: 'created' | 'updated' | 'deleted' | 'restored' | 'purged', o: { notify?: ChatNotify; window?: string; notices?: ReadonlyMap<string, Ring>; others?: boolean } = {}) {
    // a draft the server runs for its own work (internal-chats.ts) is not in the person's chat list: no event for it
    if (isInternalChat(this.db, chatId)) return
    const r = change === 'purged' ? null : this.store.chatRow(chatId)
    // an old room AI session (chats.room_id, docs/DECISIONS.md "Room @트리나 code removed") is not one of the person's
    // chats (not in the Trina list)
    if (r?.room_id) return
    // gone, in the trash or no longer shared: nobody's messages wait there any more (shared-waiting.ts)
    if (!r || r.deleted_at || change === 'deleted' || !isSharedRow(r)) this.sharedWaiting.drop(chatId)
    // and on the server's queue (send-queue.ts): all of them with the chat; a chat no longer shared keeps its creator's
    if (!r || r.deleted_at || change === 'deleted' || change === 'purged') this.sendQueue.dropChat(chatId)
    else if (!isSharedRow(r)) this.sendQueue.dropChat(chatId, r.user_id)
    // a shared project chat: everyone who sees it now gets it as they see it (chat/shared.ts); what is worth telling
    // (a card, a long answer) and a window's own change are only for the person whose turn it is (`userId`)
    if (r && isSharedRow(r)) {
      const aud = new Audiences(this.db, this.files)
      const hide = redactorFor(this.ctx, r.user_id).hide
      // the rows' faces (Chat.shared.people, as the lists give them): who wrote in it, read once, each person's own
      // view leaving them out; none for a chat in the trash (the trash list has none either)
      const writers = change === 'deleted' || r.deleted_at ? undefined : chatWriters(this.db, [chatId]).get(chatId) ?? []
      // everyone's unread number and mute here, read once (a busy project chat tells its whole audience at once)
      // (a chat shared with people only: a project's shared chat has none, chat/message-notices.ts isConversationRow)
      const unread = o.window || !isConversationRow(r) ? undefined : unreadByUser(this.db, chatId)
      // (its project's people, or the people and groups a chat outside projects is shared with: Audiences.ofChat)
      for (const uid of aud.ofChat(r)) {
        if (o.window && uid !== userId) continue
        // `others`: what changed is only what the rest of the chat is told (a card of one window of `userId`)
        if (o.others && uid === userId) continue
        const people = writers ? new Map([[chatId, peopleFor(writers, uid)]]) : undefined
        // `notice`: a person's message here gave them a notice that may ring (chat/message-notices.ts): the desktop app
        // tells it and rings, as for a room's message
        const notice = o.notices?.get(uid)
        const ev = { type: 'chat.updated' as const, data: { chatId, change, chat: liveChat(uid, r, chatView(this, uid, r, { aud, hide, ...(people ? { people } : {}), ...(unread ? { unread } : {}) })), ...(o.notify && uid === userId ? { notify: o.notify } : {}), ...(notice ? { notice } : {}) } }
        if (o.window) this.hub.publishTo(uid, o.window, ev)
        else this.hub.publish(uid, ev)
      }
      return
    }
    if (o.others) return
    // a chat of one person: only its person hears about it. Someone else's turn may outlive the chat's sharing (a deleted
    // project's shared chat went to its creator's trash, the rollback guard): its end tells nobody else, and its creator
    // as for their own chat (never to a window of the other person)
    if (r && r.user_id !== userId) {
      if (o.window) return
      userId = r.user_id
      o = {}
    }
    // the chat as its person's list has it (chat/shared.ts chatView, as GET /api/chats): its marker and last outcome
    // its creator's answers' after others wrote in it, never a stored connection secret in the title (QA B-W5-1), and
    // its fork line (Chat.forkedFrom, Chat.forkParents): without them a live update moved a continuation out from under
    // the chat it came from until a reload (QA 11-27)
    const chat = r ? liveChat(r.user_id, r, chatView(this, r.user_id, r)) : null
    const ev = { type: 'chat.updated' as const, data: { chatId, change, chat, ...(o.notify ? { notify: o.notify } : {}) } }
    if (o.window) this.hub.publishTo(userId, o.window, ev)
    else this.hub.publish(userId, ev)
  }

  // ---------------- start / stop ----------------
  /** Server start: turns that were running are interrupted (never run again from the start: tools may have written
   * files; their answers go on from where they stopped instead, resumeCutOff); queued turns start again in order
   * (tab 3 "서버 재시작"). */
  async recover() {
    // A blocked startup retries only the launcher status, never the DB recovery writes or ticket repair.
    if (this.recovering) return this.recoveryTask ?? Promise.resolve()
    this.recoveryTask = this.recoverState()
    try { await this.recoveryTask } finally { this.recoveryTask = null }
  }

  private async recoverState() {
    if (this.recoveryAbort.signal.aborted) return
    if (this.running.size) throw new Error('cannot recover over live turn executions')
    this.recovering = true
    this.queued = []
    // shared chats an older build ran turns in (without the read gate) stop being shared before anything runs
    // (chat/shared.ts unshareUncheckedChats)
    // (fails closed: a check that cannot run stops the recovery, nothing runs)
    const unshared = unshareUncheckedChats(this.db)
    if (unshared.length) this.log.warn('shared chats with turns of an older build are no longer shared', { n: unshared.length })
    // the same for chats shared with people and groups (chat/people-share.ts), and such a chat an older build moved
    // into a project becomes its creator's private project chat
    const peopleUnshared = unsharePeopleChecked(this.db)
    if (peopleUnshared.unshared.length || peopleUnshared.moved.length) this.log.warn('people-shared chats an older build ran or moved are no longer shared', { ran: peopleUnshared.unshared.length, moved: peopleUnshared.moved.length })
    // answers of shared chats from before migration 273 (or an older build's): seen by who sees the chat now, nobody
    // else (chat/shared-answers.ts). A failure leaves them hidden from everyone but their runners (fails closed)
    try { recordOlderAnswers(this.db, this.files) } catch (e) { this.log.warn('older shared answers not recorded', { err: e }) }
    const now = new Date().toISOString()
    this.db.query("UPDATE schedules SET enabled=0,pending_due_at=NULL,retry_at=NULL WHERE user_id NOT IN (SELECT id FROM users WHERE status='active' AND deleted_at IS NULL)").run()
    const running = this.db.query("SELECT id, message_id, user_id FROM turns WHERE status = 'running'").all() as { id: string; message_id: string | null; user_id: string }[]
    // the server that ran them stopped for an update (shutdown below): their answers say so (QA TC-338)
    const why = getSetting<string>(this.db, STOPPED_FOR_UPDATE) ? 'updating' : 'interrupted'
    this.db.transaction(() => { for (const t of running) {
      const locale = this.userLocale(t.user_id)
      // (the answer's last save is its last sign of life: "cut off in the last hours" counts from it, chat/restart-resume.ts)
      this.db.query("UPDATE turns SET status = 'interrupted', ended_at = ?, error = 'interrupted', cut_activity_at = COALESCE((SELECT updated_at FROM messages WHERE id = turns.message_id), started_at, ?) WHERE id = ?").run(now, now, t.id)
      if (t.message_id) {
        // a step still running when the process went (a command, a render): stopped, not failed, and the line says so
        const cutSteps = stopRunningSteps(this.db, t.message_id, now)
        const reason = why === 'updating' && cutSteps ? 'updating_step' : why
        this.db.query("UPDATE messages SET status = 'error', error = ?, updated_at = ? WHERE id = ? AND status = 'streaming'").run(JSON.stringify(engineError(reason, locale)), now, t.message_id)
      }
      this.db.query('UPDATE proxy_tokens SET revoked_at = ? WHERE turn_id = ? AND revoked_at IS NULL').run(now, t.id)
    } })()
    // Invalid users/chats/messages never survive a restart as runnable work.
    this.db.transaction(() => {
      const bad = this.db.query(`SELECT t.id,t.message_id FROM turns t WHERE t.status='queued' AND
        (NOT EXISTS(SELECT 1 FROM users u WHERE u.id=t.user_id AND u.status='active' AND u.deleted_at IS NULL)
         OR NOT EXISTS(SELECT 1 FROM chats c WHERE c.id=t.chat_id AND c.deleted_at IS NULL)
         OR NOT EXISTS(SELECT 1 FROM messages m WHERE m.id=t.message_id AND m.chat_id=t.chat_id)
         OR NOT EXISTS(SELECT 1 FROM messages m WHERE m.id=t.user_message_id AND m.chat_id=t.chat_id)
         -- a scheduled run of a free-text task nobody confirmed (queued before the upgrade): never runs (schedules.ts)
         OR EXISTS(SELECT 1 FROM schedules s WHERE s.id=t.schedule_id AND s.template_id IS NULL AND s.confirmed_at IS NULL))`).all() as { id: string; message_id: string | null }[]
      for (const t of bad) {
        this.db.query("UPDATE turns SET status='stopped',ended_at=?, people_checked = CASE WHEN status = 'queued' THEN 1 ELSE people_checked END, shared_checked = CASE WHEN status = 'queued' AND shared_checked = 0 THEN 1 ELSE shared_checked END WHERE id=?").run(now,t.id)
        if (t.message_id) this.db.query("UPDATE messages SET status='stopped',updated_at=? WHERE id=? AND status='streaming'").run(now,t.message_id)
      }
      this.queueStore.repair()
    })()
    const queued = this.db.query(`SELECT t.id, t.chat_id, t.user_id, t.message_id, t.user_message_id, t.window_id, t.client_kind, t.engine, t.model, t.effort, t.queue_seq
      FROM turns t JOIN chats c ON c.id = t.chat_id WHERE t.status = 'queued' AND c.deleted_at IS NULL ORDER BY t.queue_seq,t.id`).all() as {
      id: string; chat_id: string; user_id: string; message_id: string | null; user_message_id: string | null; window_id: string | null; client_kind: string | null; engine: string; model: string | null; effort: string | null; queue_seq: number }[]
    // queued turns of chats in the trash never run (stop would have caught them; a crash between writes may not)
    this.db.query(`UPDATE messages SET status = 'stopped', updated_at = ? WHERE status = 'streaming' AND id IN (SELECT t.message_id FROM turns t JOIN chats c ON c.id = t.chat_id
      WHERE t.status = 'queued' AND c.deleted_at IS NOT NULL)`).run(now)
    this.db.query(`UPDATE turns SET status = 'stopped', ended_at = ?, people_checked = CASE WHEN status = 'queued' THEN 1 ELSE people_checked END, shared_checked = CASE WHEN status = 'queued' AND shared_checked = 0 THEN 1 ELSE shared_checked END WHERE status = 'queued'
      AND (chat_id IN (SELECT id FROM chats WHERE deleted_at IS NOT NULL) OR chat_id NOT IN (SELECT id FROM chats))`).run(now)
    const seen = new Set<string>()
    for (const t of queued) {
      if (!t.message_id || !t.user_message_id || seen.has(t.chat_id)) {
        this.db.query("UPDATE turns SET status = 'stopped', ended_at = ?, people_checked = CASE WHEN status = 'queued' THEN 1 ELSE people_checked END, shared_checked = CASE WHEN status = 'queued' AND shared_checked = 0 THEN 1 ELSE shared_checked END WHERE id = ?").run(now, t.id)
        if (t.message_id) this.db.query("UPDATE messages SET status = 'stopped' WHERE id = ? AND status = 'streaming'").run(t.message_id)
        continue
      }
      seen.add(t.chat_id)
      this.queued.push({ turnId: t.id, chatId: t.chat_id, userId: t.user_id, assistantId: t.message_id, userMessageId: t.user_message_id, windowId: t.window_id,
        clientKind: t.client_kind, engine: t.engine === 'codex' || t.engine === 'api' ? t.engine : 'claude-code', model: t.model, effort: effortOf(t.effort), locale: this.userLocale(t.user_id), queueSeq: t.queue_seq,
        // put back in line by this recovery: no desktop terminal for it (TurnSpec.recovered)
        recovered: true })
    }
    this.queueStore.repair()
    this.queueRevision++
    // answers left streaming without a turn (crash between writes)
    const queuedIds = new Set(this.queued.map((s) => s.assistantId))
    const stale = this.db.query("SELECT id, chat_id FROM messages WHERE status = 'streaming'").all() as { id: string; chat_id: string }[]
    for (const m of stale) if (!queuedIds.has(m.id)) {
      const owner = (this.db.query('SELECT user_id FROM chats WHERE id = ?').get(m.chat_id) as { user_id: string } | null)?.user_id
      this.db.query("UPDATE messages SET status = 'error', error = ?, updated_at = ? WHERE id = ?").run(JSON.stringify(engineError(why, owner ? this.userLocale(owner) : DEFAULT_LOCALE)), now, m.id)
    }
    this.db.query('DELETE FROM settings WHERE key = ?').run(STOPPED_FOR_UPDATE)
    if (running.length || this.queued.length) this.log.info('turn queue recovered', { interrupted: running.length, requeued: this.queued.length })
    if (this.ctx.config.mode === 'prod') {
      this.recoveryState = 'checking_launcher'
      await this.checkRecoveryLauncher()
      return
    }
    this.recovering = false
    this.schedule()
    this.answeredAfterRecovery()
    // waiting messages kept over the restart go when their chat is free (send-queue.ts)
    this.sendQueue.start()
  }

  /** after start-up recovery: answers given while their answer was ending, cut off by the restart (startAnsweredTurns),
   * then the answers the stop cut off go on (resumeCutOff) */
  private answeredAfterRecovery() {
    try { this.startAnsweredTurns(undefined, true) } catch (err) { this.log.warn('starting answered turns after recovery failed', { err }) }
    try { this.resumeCutOff() } catch (err) { this.log.warn('continuing the answers cut off by the restart failed', { err }) }
  }

  /**
   * After start-up recovery: each answer a server stop cut off (an update, a restart, a crash: chat/restart-resume.ts,
   * docs/decisions/20261210-answers-survive-updates.md) that is still the newest of its chat goes on by itself. The
   * server sends the continue for its asker (the words of 이어서 하기, a server message shown as one quiet line) as that
   * answer's own person, app and sign-in; the turn resumes the engine session the stop handed back, and the AI is told
   * where it stopped (turn.ts restartContinuationBlock). Not when the chat went on, it is gone or read-only, the person
   * cannot write there any more, it was cut off long ago (RESUME_WINDOW_MS), a Slack question or a scheduled run (the
   * person continues it with 이어서 하기), or after RESUME_CHAIN_MAX continues in a row. Returns the turns started.
   */
  resumeCutOff(now = Date.now()): string[] {
    const since = new Date(now - RESUME_WINDOW_MS).toISOString()
    const rows = this.db.query(`SELECT t.id, t.chat_id, t.user_id, t.message_id, t.user_message_id, t.window_id, t.client_kind, t.engine, t.model, t.effort, t.session_id, m.error
      FROM turns t JOIN messages m ON m.id = t.message_id JOIN chats c ON c.id = t.chat_id JOIN users u ON u.id = t.user_id
      WHERE t.status = 'interrupted' AND m.status = 'error' AND c.deleted_at IS NULL AND c.active_leaf_id = t.message_id
        AND u.status = 'active' AND u.deleted_at IS NULL AND t.resume_tried_at IS NULL
        AND COALESCE(t.cut_activity_at, t.ended_at) >= ?
        AND NOT EXISTS (SELECT 1 FROM messages x WHERE x.parent_id = t.message_id)
      ORDER BY t.ended_at, t.id`).all(since) as { id: string; chat_id: string; user_id: string; message_id: string; user_message_id: string | null; window_id: string | null
        client_kind: string | null; engine: string; model: string | null; effort: string | null; session_id: string | null; error: string | null }[]
    const started: string[] = []
    const tried = this.db.query('UPDATE turns SET resume_tried_at = ? WHERE id = ?')
    for (const t of rows) {
      const reason = cutOffReason(t.error)
      if (!reason) continue
      // looked at once: a later pass (the launcher back again) leaves it to the person, whatever happens below
      tried.run(new Date(now).toISOString(), t.id)
      if (t.client_kind === 'slack' || t.client_kind === 'schedule' || t.client_kind === 'mcp') continue
      if (this.activeTurn(t.chat_id) || this.endingUnconfirmed(t.chat_id)) continue
      // the AI asked the person something there that still waits (ask_user, kept over the restart: open-questions.ts):
      // their answer starts the next turn, which goes on from it; a continue now would drop the question
      if (this.db.query('SELECT 1 FROM open_questions WHERE message_id = ? AND call_tool IS NULL AND answer IS NULL').get(t.message_id)) { this.log.info('answer cut off while it asked a question: its answer goes on', { turn: t.id }); continue }
      if (this.resumeChain(t.user_message_id) >= RESUME_CHAIN_MAX) { this.log.info('answer cut off again: left for the person to continue', { turn: t.id }); continue }
      const cause = resumeCause(reason)
      try {
        // the same gates as the person's own send (chat/send-gates.ts): not in the trash or read-only and they still see
        // it, a guest's AI on, their budget not used up, the chat's engine or the team default when it is switched off
        const chat = chatFor(this, t.user_id, t.chat_id, 'continue').row
        const locale = this.userLocale(t.user_id)
        const role = (this.db.query("SELECT CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE id = ?").get(t.user_id) as { role: string } | null)?.role ?? 'member'
        const { engine, model, effort, substitutedFrom } = sendGates(this.ctx, (e) => this.defaultModelFor(e), { id: t.user_id, role }, chat, locale)
        const r = this.createTurn({ chat, userId: t.user_id, locale, windowId: t.window_id, clientKind: t.client_kind, sessionId: t.session_id,
          engine, model, effort, ...(substitutedFrom ? { substitutedFrom } : {}),
          user: { parentId: t.message_id, content: tr('resumeMessage', locale), attachments: [], clientMessageId: resumeCid(t.id, cause) },
          recovered: true, autoSent: true })
        started.push(r.turnId)
        this.log.info('answer cut off by a server stop continues', { turn: t.id, next: r.turnId, cause })
      } catch (err) { this.log.warn('the answer cut off by the restart could not continue (Continue stays)', { err, turn: t.id }) }
    }
    return started
  }
  /** how many server continues in a row end at this user message (its own included) */
  private resumeChain(userMessageId: string | null): number {
    let n = 0
    let id = userMessageId
    while (id && n < RESUME_CHAIN_MAX) {
      const m = this.db.query('SELECT parent_id, client_message_id, auto_sent FROM messages WHERE id = ?').get(id) as { parent_id: string | null; client_message_id: string | null; auto_sent: number | null } | null
      if (!m?.auto_sent || !resumedOf(m.client_message_id)) break
      n++
      // the answer above it, then its question
      const a = m.parent_id ? this.db.query('SELECT parent_id FROM messages WHERE id = ?').get(m.parent_id) as { parent_id: string | null } | null : null
      id = a?.parent_id ?? null
    }
    return n
  }

  private async checkRecoveryLauncher(): Promise<void> {
    if (!this.recovering || this.recoveryAbort.signal.aborted) return
    const sock = this.ctx.config.engine.launcherSock ?? path.join(this.ctx.engineConfig.runDir, 'launcher.sock')
    const status = await launcherStatus(sock, 1000, this.recoveryAbort.signal)
    if (this.recoveryAbort.signal.aborted) return
    if (status?.liveTurns === 0) {
      this.recoveryState = 'ready'
      this.recovering = false
      this.log.info('queue recovery launcher confirmed idle')
      this.schedule()
      this.answeredAfterRecovery()
      return
    }
    const state = !status ? 'launcher_unreachable' : status.liveTurns === undefined ? 'launcher_unknown' : 'launcher_busy'
    if (this.recoveryState !== state) this.log.warn('queue recovery waiting for an idle launcher', { reason: state })
    this.recoveryState = state
    // Schedule only after this probe finished: one outstanding connect, no overlapping recovery attempts.
    this.recoveryRetry = setTimeout(() => {
      this.recoveryRetry = null
      void this.checkRecoveryLauncher().catch(err => this.log.error('queue recovery check failed', { err }))
    }, this.o.recoveryPollMs ?? 1000)
    this.recoveryRetry.unref?.()
  }

  userLocale(userId: string): Locale {
    const r = this.db.query('SELECT locale, prefs FROM users WHERE id = ?').get(userId) as { locale: string; prefs: string | null } | null
    let answer: unknown
    try { answer = JSON.parse(r?.prefs ?? '{}')?.answerLocale } catch {}
    const l = (answer ?? r?.locale) as string | undefined
    return l === 'en' || l === 'id' || l === 'ko' || l === 'ja' || l === 'es' || l === 'zh' ? l : DEFAULT_LOCALE
  }

  /** The launcher's answers for the last purge run (tests wait on it; chat/forget.ts never rejects). */
  lastForget: Promise<void> = Promise.resolve()

  /** Delete chats that stayed in the trash past the retention (messages, artifacts, engine session, work folder). */
  purgeTrash(now = Date.now()) {
    const cutoff = new Date(now - this.chatTrashDays() * 86400_000).toISOString()
    const rows = this.db.query('SELECT id, user_id FROM chats WHERE deleted_at IS NOT NULL AND deleted_at < ?').all(cutoff) as { id: string; user_id: string }[]
    const purged: string[] = []
    for (const c of rows) {
      if (this.activeTurn(c.id)) continue
      this.purgeChat(c.id)
      purged.push(c.id)
      this.publishChat(c.user_id, c.id, 'purged')
    }
    // the engine folders of these chats (the launcher's, in production) and any the launcher missed before
    this.lastForget = retryPendingForgets(this.ctx).then(() => forgetPurgedChats(this.ctx, purged))
    return rows.length
  }
  /** The chat's rows; what it left outside the DB goes with forgetPurgedChats (chat/forget.ts). */
  purgeChat(chatId: string) {
    this.db.transaction(() => {
      this.db.query('DELETE FROM messages WHERE chat_id = ?').run(chatId)
      this.db.query('DELETE FROM artifacts WHERE chat_id = ?').run(chatId)
      this.db.query('UPDATE memories SET source_chat_id = NULL WHERE source_chat_id = ?').run(chatId)
      // its forks move up a level in their person's list: under its own parent, or to the top (migration 463)
      this.db.query('UPDATE chats SET fork_parent = (SELECT fork_parent FROM chats WHERE id = ?) WHERE fork_parent = ?').run(chatId, chatId)
      this.db.query('DELETE FROM chats WHERE id = ?').run(chatId)
    })()
    // the files kept with a chat shared with people (chat/chat-files.ts): their rows went with the chat, their folder now
    try { chatFilesOf(this.ctx).removeChat(chatId) } catch (e) { this.log.warn('chat files not removed (the sweep tries again)', { err: e }) }
    // the files its connections' answers and Gmail attachments left (integrations/connections/media.ts; else 24 hours)
    try { dropChatMedia(this.ctx.engineConfig.dataDir, chatId) } catch (e) { this.log.warn('connection files not removed (the hourly sweep takes them)', { err: e }) }
  }

  /** Stop taking new turns and wait for the running ones (planned restart / update). */
  async drain(maxMs: number): Promise<boolean> {
    this.closing = true
    const all = Promise.all([...this.running.values()].map((e) => e.done))
    const r = await Promise.race([all.then(() => this.running.size === 0), Bun.sleep(maxMs).then(() => false)])
    return r
  }
  resume() { this.closing = false; this.schedule() }

  private shutdownP: Promise<void> | null = null
  shutdown(): Promise<void> {
    if (this.shutdownP) return this.shutdownP
    this.closing = true
    this.sendQueue.stop()
    clearInterval(this.purger)
    clearInterval(this.capacityWatcher)
    if (this.recoveryRetry) clearTimeout(this.recoveryRetry)
    this.recoveryRetry = null
    this.recoveryAbort.abort()
    // turns still in the start gate are stopped below and leave it then (ungate); nothing launches after this
    if (this.launchTimer) clearTimeout(this.launchTimer)
    this.launchTimer = null
    this.endLauncherHold('server stopping')
    this.shutdownP = (async () => {
      const execs = [...this.running.values()]
      let cause: 'update' | 'restart' = 'restart'
      if (execs.length) {
        try { cause = this.shutdownCause() } catch {}
        // the next start's recovery words for an answer that does not end in time (recoverState)
        if (cause === 'update') { try { setSetting(this.db, STOPPED_FOR_UPDATE, new Date().toISOString()) } catch (e) { this.log.warn('noting the update stop failed', { err: e }) } }
        this.log.info('stopping the running answers', { n: execs.length, cause })
      }
      // answers that only waited for a stopping launcher never ran: their end puts them back in the queue, and the next
      // start runs them in order (TurnExec.interruptForRequeue)
      for (const e of execs) e.interruptForRequeue(cause)
      await Promise.race([Promise.all(execs.map((e) => e.done)), Bun.sleep(6000)])
      this.relay.close()
      this.chrome.closeAll()
      this.offChromeEnded()
      clearInterval(this.chromeSweeper)
      this.localRelay.close()
      this.hub.close()
    })()
    return this.shutdownP
  }
}

/** A placeholder title's hider: the person's stored keys and any password, PIN or code they gave in this message
 * (typed-secrets.ts givenSecrets; a title travels further than the message: lists, pushes, links). */
function titleHider(stored: Redactor, text: string): (s: string) => string {
  try {
    const given = givenSecrets([text])
    return given.length ? redactorWithTyped(stored, given).hide : stored.hide
  } catch { return stored.hide }
}
