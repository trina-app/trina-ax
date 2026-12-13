// Scheduled tasks: a person's prompt that the server sends for them on a schedule ("every weekday at 9:00, summarize
// what changed in shared/회의록"). Each run is a new chat of theirs ("<title> · <date>", no emoji; title_source
// 'schedule' and the turn's client_kind mark it as a run, not the title) with their own access and the engine and model
// a chat they start then would get, as if they had typed it, so the folder rules, budgets and audit apply unchanged —
// except web addresses: the text is the AI's (tools/schedules.ts), so the message is marked auto_sent and only the
// addresses the person saw on the schedule's card open without asking (tools/url-gate.ts). A run is unattended: its turn has
// client_kind 'schedule', nothing in it waits for a person (ask_user and confirmation cards answer "no" at once,
// turn.ts waitForPerson), and the message tells the AI so. Times are the team's time zone (ChatRuntime.timeZone).
// A free-text task runs only after its owner confirmed it on the schedule card (confirmed_at; templates need no card):
// one nobody confirmed — made before the card, or by an older build after a rollback — is paused for review instead of
// run, cannot be resumed with the switch, and resumes when its owner confirms the same card again
// (chat/schedule-review.ts, docs/DECISIONS.md "Scheduled tasks nobody confirmed").
// The office Mac may be off at the time: a run that was missed happens once when the server is back, then the
// schedule continues from now. Its owner can also run it once now (runNow, "지금 실행") with the same rules, and edit
// it through the same card (chat/schedule-edit.ts). Runs of one task never overlap: "run now" is refused while one is
// queued or running, and a run at its time waits for one (runDue), then runs.
import type { Database } from 'bun:sqlite'
import { z } from 'zod'
import { budgetBlock } from '../admin/budgets'
import { newChatEngine, turnEngine } from '../admin/engine-choice'
import type { AppContext } from '../context'
import { newId } from '../db'
import { ToolError } from '../policy/errors'
import { HttpError } from '../http/errors'
import { tr } from './i18n'
import type { Locale } from '@mycel/shared/api'
import { notificationsOf } from '../notifications/service'
import { storedRunOutcome } from './schedule-outcome'
import type { ChatRuntime } from './runtime'
import { zonedParts, zonedToUtc } from '../system/time-zone'
import { rememberUrls } from '../tools/url-gate'
import { audit } from '../admin/audit'
import { missingTemplateKey } from '../integrations/connections/schedule-needs'
import { checkLapse, scopeColumns, type PersonalSend, type SaveFolder, type ScopeSource } from './schedule-scope'
import { inZone } from '../policy/zone'
import { volumeKey } from '../policy/names'
import { canRead, membersOnlyNow } from './projects'
import { Audiences, chatFor, isSharedRow } from './shared'
import { isGuestUser } from '../credentials/guest-ai'
import type { ChatRow } from './store'
import { updateWaitingFor } from '../system/update-wait'
import { CronError, describeTiming, isOnce, MAX_EVERY_MINUTES, nextOf, parseCron, REPEATS, storedTiming, timingOf, type LegacyRepeat, type Timing, type TimingSource } from './schedule-timing'
import { zonedDay } from '../system/time-zone'

/** One entry of a task's run history (Schedules.runs; shared/src/api/schedules.ts ScheduleRun). */
export type ScheduleRunItem = { id: string; status: 'running' | LastOutcome; startedAt: string; endedAt: string | null; chatId: string | null; error: string | null; needName?: string; needSignIn?: true }
/** A team template each member signs in to (OAuth), while it is there: a run it held back asks for a sign-in, not a key
 * (QA TC-3052); a removed template keeps the key words */
export const templateSignsIn = (db: Database, templateId: string) =>
  (db.query('SELECT auth FROM integration_templates WHERE id=?').get(templateId) as { auth: string } | null)?.auth === 'oauth'
type LastOutcome = 'done' | 'problems' | 'error' | 'stopped' | 'interrupted' | 'budget_exceeded' | 'user_unavailable' | 'needs_key' | 'project_gone'

export const SCHEDULES_PER_PERSON = 50
/** Scheduled runs of one person queued or running at once (security review of #1353, M2): the next waits for one */
export const RUNS_AT_ONCE = 2

/** Does this task run more often than hourly (every N minutes under 60, a cron schedule by the minute)? It depends on the
 * schedule's interval only, never on the time of day: the gap between the next two occurrences after `dueAt`, not
 * between `dueAt` and the next one ("Run now" at 08:30 on a daily 09:00 task is 30 minutes before its next run, and
 * that does not make it frequent). A task with fewer than two more occurrences (a one-time task) is not frequent. */
export function isFrequent(s: TimingSource, dueAt: string, tz: string): boolean {
  const first = nextRun(s, new Date(dueAt), tz)
  const second = first && nextRun(s, first, tz)
  return !!first && !!second && second.getTime() - first.getTime() < 3_600_000
}
/** a run refused because the queue was full is tried again this much later */
export const QUEUE_FULL_RETRY_MS = 60_000
const TICK_MS = 30_000

export const ScheduleInput = z.object({
  title: z.string().trim().min(1).max(80),
  prompt: z.string().trim().min(3).max(4000),
  repeat: z.enum(REPEATS),
  // a cron schedule carries its own times (chat/schedule-timing.ts); every other kind needs one
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'HH:MM (24-hour)').optional(),
  weekday: z.number().int().min(0).max(6).optional().describe('weekly: 0 = Sunday … 6 = Saturday'),
  weekdays: z.array(z.number().int().min(0).max(6)).min(1).max(7).optional().describe('weekly: several days, 0 = Sunday … 6 = Saturday'),
  day: z.union([z.number().int().min(1).max(31), z.literal('last')]).optional().describe('monthly: day of the month, 1–31, or "last"'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe('once: YYYY-MM-DD; interval: the day it starts counting from'),
  everyMinutes: z.number().int().min(1).max(MAX_EVERY_MINUTES).optional().describe('interval: minutes between runs'),
  cron: z.string().trim().min(1).max(200).optional().describe('cron: five fields in the team\'s time zone'),
  projectId: z.string().optional(),
  /** one line for the person (migration 479): what each run does, in their app language */
  summary: z.string().trim().max(140).optional(),
}).superRefine((s, c) => {
  if (s.repeat !== 'cron' && !s.time) c.addIssue({ code: 'custom', path: ['time'], message: 'needs a time (HH:MM)' })
  if (s.repeat === 'weekly' && s.weekday === undefined && !s.weekdays?.length) c.addIssue({ code: 'custom', path: ['weekday'], message: 'weekly needs a weekday' })
  if (s.repeat === 'monthly' && s.day === undefined) c.addIssue({ code: 'custom', path: ['day'], message: 'monthly needs a day' })
  if (s.repeat === 'once' && !s.date) c.addIssue({ code: 'custom', path: ['date'], message: 'once needs a date' })
  if (s.repeat === 'interval' && !s.everyMinutes) c.addIssue({ code: 'custom', path: ['everyMinutes'], message: 'interval needs everyMinutes' })
  if (s.repeat === 'cron') {
    if (!s.cron) c.addIssue({ code: 'custom', path: ['cron'], message: 'cron needs a cron expression' })
    else try { parseCron(s.cron) } catch (e) { c.addIssue({ code: 'custom', path: ['cron'], message: e instanceof CronError ? e.message : 'not a cron expression' }) }
  }
})
export type ScheduleInput = z.infer<typeof ScheduleInput>

export interface ScheduleRow {
  /** `repeat` and the columns after it as an older build reads them; `rule` (migration 426) holds the kinds it does not
   * know (chat/schedule-timing.ts): read a row's timing with timingOf */
  id: string; user_id: string; title: string; prompt: string; repeat: LegacyRepeat; time: string
  /** what each run does in one line for the person, in their app language (migration 479); null: show the instruction */
  summary?: string | null
  weekday: number | null; day: number | null; date: string | null; project_id: string | null; enabled: number
  template_id: string | null; template_version: number | null; template_source_path: string | null; template_output_path: string | null
  pending_due_at: string | null; retry_at: string | null; deferred_count: number
  next_run_at: string | null; last_run_at: string | null; last_chat_id: string | null; created_at: string
  /** JSON: addresses the person saw on the schedule's card; each run's chat gets them as allowed (tools/url-gate.ts) */
  allowed_urls: string | null
  /** JSON: ids of "allow" team connections the person let this schedule write to without asking */
  write_connections: string | null
  /** when the person approved this task on its card; NULL: a template (needs none) or nobody confirmed it */
  confirmed_at: string | null
  /** when the server paused it because nobody confirmed it (the owner is told; cleared when they confirm it) */
  review_since: string | null
  /** what the card let runs save and send without a card (migration 282, chat/schedule-scope.ts): the save folder as
   * the card showed it, the places whose content may go there, the person's own connections with their pinned
   * recipients, and a lapse (the folder moved or its rules changed: runs save in the own folder until confirmed again) */
  save_folder?: string | null; save_folder_id?: string | null; save_rule?: string | null; save_readers?: number | null
  save_sources?: string | null; personal_sends?: string | null; save_lapsed_at?: string | null; save_lapse_reason?: string | null
  /** chat/schedule-timing.ts: the kinds an older build does not know (migration 426) */
  rule?: string | null
  /** the shared chat the task was made in: its runs post there (migration 426; docs/decisions/20261118-shared-schedules-any-frequency.md) */
  chat_id?: string | null
  /** JSON PostPlace[]: the rooms and teammates its card named, where its runs post without a card (migration 712) */
  post_places?: string | null
}

/** A place a task's runs post to (schedule_create `post_to`, docs/decisions/20261213-scheduled-post-to-room.md): a
 * room of the person's, or a teammate (their 1:1 chat, made on the first post when there is none). */
export interface PostPlace { kind: 'room' | 'person'; id: string }

/** What the person approved on a scheduled task's card (tools/schedules.ts, chat/schedule-review.ts). Its presence is
 * the confirmation: a free-text task created without one never runs. `save`, `sources`, `personalSends`: the save
 * folder, the places and the pinned personal connections the card showed (chat/schedule-scope.ts). */
export interface ScheduleApproval { allowedUrls: string[]; writeConnections: string[]; /** made without its card: its runs send nothing (tools/schedules.ts) */ quiet?: boolean; save?: SaveFolder | null; sources?: ScopeSource[]; personalSends?: PersonalSend[]; /** where its runs post (the card named them) */ postPlaces?: PostPlace[] }

/** A free-text task nobody confirmed on its card: it never runs and the switch cannot resume it (unknown = paused). */
export function needsReview(s: Pick<ScheduleRow, 'template_id' | 'confirmed_at'>): boolean {
  return !s.template_id && !s.confirmed_at
}

/** The JSON string list of a schedule column (a bad or missing value is an empty list). */
export function scheduleList(v: string | null | undefined): string[] {
  if (!v) return []
  try { const a = JSON.parse(v); return Array.isArray(a) ? a.filter((x): x is string => typeof x === 'string') : [] } catch { return [] }
}

// ---------------- time zone arithmetic (system/time-zone.ts; re-exported for the callers that import them here) ----------------
export { zonedParts, zonedToUtc } from '../system/time-zone'

/** The first run strictly after `after` (null: a once-schedule whose time has passed, a cron schedule that never comes). */
export function nextRun(s: TimingSource, after: Date, tz: string): Date | null {
  return nextOf(s, after, tz)
}

/** "every weekday at 09:00" etc., for lists and the AI. */
export function describeSchedule(s: TimingSource): string {
  return describeTiming(s)
}

/** ScheduleInput's timing as it is stored: an interval without a start counts from today (team zone), a cron task
 * keeps "00:00" in the old time column. */
export function inputTiming(input: ScheduleInput, now: Date, tz: string): Timing {
  return timingOf({ ...input, time: input.time ?? '00:00', date: input.repeat === 'interval' ? input.date ?? zonedDay(now, tz) : input.date ?? null })
}

/** What a run in a shared chat is told of its card's allowances: not the save folder, the places or the pinned
 * recipients themselves (everyone in the chat reads the transcript; security review of #1353, L2) */
export const SHARED_RUN_ALLOWANCE = '- The rest of what the user allowed on the task\'s card goes on without a card; its details are not shown here because other people see this chat. Save files in the user\'s own folder unless the instruction names a place.'

/** The block in front of a scheduled run's message (the AI must not wait for anyone). `allows`: what this task's card
 * let its runs do without a card (chat/schedule-cover.ts runAllowance), said instead of "everything is declined". */
export function scheduledRunBlock(title: string, when: string, allows?: string | null, shared = false): string {
  return [
    `<scheduled_run title="${title.replace(/["<>]/g, "'")}">`,
    // what cannot happen in a run, and that it is not the person's no (docs/DECISIONS.md "Refusals say why, who and what
    // next": every run reported "the user did not allow saving to …" for a card nobody saw); then what this task's card
    // allowed without a card (chat/schedule-cover.ts runAllowance)
    `This message was sent automatically by the user's scheduled task (${when}). Nobody is watching this chat now: do not ask questions or wait for answers. No confirmation card is shown in a run, so a step that needs the user's yes on one is skipped: saving where more people can see it than what you read, moving or copying files to where other people see them, changing skills, any change after reading a team chat room, connecting a service, making a video, opening more web addresses than a run may open without asking. That is not the user refusing anything.${allows ? ' What the user allowed for this task on its card goes on without one:' : ''}`,
    ...(allows ? [allows] : []),
    // a task made in a shared chat runs there (docs/decisions/20261118-shared-schedules-any-frequency.md)
    ...(shared ? ['This run is in the shared chat the task was made in: everyone who sees this chat reads your answer. Reading a place some of them cannot open needs the user\'s yes on a card, so it is skipped in a run; say so in the summary without naming the place.'] : []),
    'Do the task with what you can find, save files in the user\'s personal folder unless the task names another folder, and end with a short summary of what you did and found, with each skipped step and that the user can do it in a chat (or change the task on the Scheduled page).',
    '</scheduled_run>',
  ].join('\n')
}

// ---------------- store + runner ----------------
export class Schedules {
  constructor(private db: Database, private rt: ChatRuntime) {}

  list(userId: string): ScheduleRow[] {
    return this.db.query('SELECT * FROM schedules WHERE user_id = ? ORDER BY created_at').all(userId) as ScheduleRow[]
  }
  get(userId: string, id: string): ScheduleRow | null {
    return this.db.query('SELECT * FROM schedules WHERE id = ? AND user_id = ?').get(id, userId) as ScheduleRow | null
  }

  /** Why create() would refuse (too many, a time that has passed), checked before anyone is asked; else the first run. */
  check(userId: string, input: ScheduleInput, now = new Date()): Date {
    const n = (this.db.query('SELECT count(*) AS n FROM schedules WHERE user_id = ?').get(userId) as { n: number }).n
    if (n >= SCHEDULES_PER_PERSON) throw new ToolError(`at most ${SCHEDULES_PER_PERSON} scheduled tasks per person; delete one first`)
    const timing = inputTiming(input, now, this.rt.timeZone)
    const next = nextRun(timing, now, this.rt.timeZone)
    if (!next) throw new ToolError(timing.repeat === 'cron' ? 'that cron schedule never comes' : 'that time has already passed')
    return next
  }

  create(userId: string, input: ScheduleInput, now = new Date(), approval?: ScheduleApproval, o: { chatId?: string | null } = {}): ScheduleRow {
    const next = this.check(userId, input, now)
    const s = storedTiming(inputTiming(input, now, this.rt.timeZone))
    const id = newId()
    const scope = scopeColumns(approval?.save ?? null, approval?.sources ?? [], approval?.personalSends ?? [])
    this.db.query(`INSERT INTO schedules (id, user_id, title, prompt, repeat, time, weekday, day, date, project_id, next_run_at, allowed_urls, write_connections, confirmed_at,
      save_folder, save_folder_id, save_rule, save_readers, save_sources, personal_sends, rule, chat_id, quiet, summary, post_places)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(id, userId, input.title, input.prompt, s.repeat, s.time, s.weekday, s.day, s.date, input.projectId ?? null, next.toISOString(),
      approval?.allowedUrls.length ? JSON.stringify(approval.allowedUrls) : null, approval?.writeConnections.length ? JSON.stringify(approval.writeConnections) : null,
      approval ? now.toISOString() : null, scope.save_folder, scope.save_folder_id, scope.save_rule, scope.save_readers, scope.save_sources, scope.personal_sends, s.rule, o.chatId ?? null, approval?.quiet ? 1 : 0, input.summary || null,
      // (a quiet task posts nowhere: it has no places)
      approval?.postPlaces?.length && !approval.quiet ? JSON.stringify(approval.postPlaces) : null)
    return this.get(userId, id)!
  }

  /** Nobody confirmed this free-text task: off, its pending occurrence dropped, marked for its owner's review (told in
   * the inbox, notifications/service.ts). Audited. */
  pauseForReview(s: ScheduleRow, now = new Date(), reason: 'run' | 'upgrade' = 'run'): void {
    this.db.query('UPDATE schedules SET enabled=0,next_run_at=NULL,pending_due_at=NULL,retry_at=NULL,review_since=COALESCE(review_since,?) WHERE id=?').run(now.toISOString(), s.id)
    audit(this.db, { actor: null, action: 'schedule.review_paused', target: s.id, detail: { userId: s.user_id, wasEnabled: !!s.enabled, reason } })
    try { notificationsOf(this.rt.ctx).reconcile(s.user_id) } catch { this.rt.log.warn('schedule notification deferred') }
  }

  /** Disabled one-time tasks cannot replay a consumed occurrence or move a past due time. */
  resumeBlockedReason(s: ScheduleRow, now = new Date()): 'completed' | 'expired' | null {
    if (s.enabled || !isOnce(s)) return null
    if (s.last_run_at) return 'completed'
    return nextRun(s, now, this.rt.timeZone) ? null : 'expired'
  }

  setEnabled(userId: string, id: string, enabled: boolean, now = new Date(), locale: Locale = this.rt.userLocale(userId)): ScheduleRow | null {
    const s = this.get(userId, id)
    if (!s) return null
    if (!!s.enabled === enabled) return s
    // nobody confirmed it: only its card resumes it (chat/schedule-review.ts)
    if (enabled && needsReview(s)) throw new HttpError('conflict', tr('scheduleReview', locale), { params: { reason: 'schedule_review' } })
    const reason = enabled ? this.resumeBlockedReason(s, now) : null
    if (reason) throw new HttpError('conflict', tr(reason === 'completed' ? 'scheduleCompleted' : 'scheduleExpired', locale), { params: { reason: `schedule_${reason}` } })
    const next = enabled ? nextRun(s, now, this.rt.timeZone) : null
    this.db.transaction(() => {
      this.db.query('UPDATE schedules SET enabled = ?, next_run_at = ?, pending_due_at = NULL, retry_at = NULL WHERE id = ?').run(enabled && next ? 1 : 0, next?.toISOString() ?? null, id)
      audit(this.db, { actor: userId, action: enabled ? 'schedule.resumed' : 'schedule.paused', target: id, detail: { nextRunAt: next?.toISOString() ?? null } })
    })()
    return this.get(userId, id)
  }

  /**
   * The person started to read this project again (chat/project-joins.ts: Add me, "Add me to these", a group): their
   * tasks that a due run paused because they did not see it (runDue: `schedule.project_gone`, paused) are turned on
   * again, with their next time from now. Only a task untouched since that pause (its latest audit row is that pause,
   * for this project), still off, confirmed, not a finished one-time task, and that can run now. Audited
   * `schedule.resumed` (no actor: the server did it, `via: project_member`). Returns the ids turned on.
   * The project came back from the trash (chat/project-restore.ts): `pausedSince` (when its folder went to the trash)
   * keeps it to the tasks paused while it was there, and `via` is `project_restored` (QA TC-1014).
   */
  resumeForProject(userId: string, projectId: string, now = new Date(), o: { pausedSince?: string; via?: 'project_member' | 'project_restored' } = {}): string[] {
    const rows = this.db.query(`SELECT * FROM schedules s WHERE s.user_id = ? AND s.enabled = 0
      AND EXISTS(SELECT 1 FROM schedule_project_skips k WHERE k.schedule_id = s.id AND k.project_id = ?)`).all(userId, projectId) as ScheduleRow[]
    const resumed: string[] = []
    for (const s of rows) {
      const last = this.db.query('SELECT action, detail, at FROM audit_log WHERE target = ? ORDER BY id DESC LIMIT 1').get(s.id) as { action: string; detail: string | null; at: string } | null
      let d: { project?: unknown; paused?: unknown } | null = null
      try { d = JSON.parse(last?.detail ?? 'null') } catch { d = null }
      if (last?.action !== 'schedule.project_gone' || d?.project !== projectId || d?.paused !== true) continue
      if (o.pausedSince && last.at < o.pausedSince) continue
      if (needsReview(s) || this.resumeBlockedReason(s, now)) continue
      if (s.project_id && !this.rt.projectForChat(s.project_id, this.rt.ctx.files.principal(userId))) continue
      if (this.templateProjectGone(s)) continue
      const next = nextRun(s, now, this.rt.timeZone)
      if (!next) continue
      this.db.transaction(() => {
        this.db.query('UPDATE schedules SET enabled = 1, next_run_at = ?, pending_due_at = NULL, retry_at = NULL WHERE id = ? AND enabled = 0').run(next.toISOString(), s.id)
        audit(this.db, { actor: null, action: 'schedule.resumed', target: s.id, detail: { nextRunAt: next.toISOString(), via: o.via ?? 'project_member', project: projectId } })
      })()
      resumed.push(s.id)
    }
    return resumed
  }

  /** "지금 실행" (Settings): one run now with the rules of a scheduled run, as its person: unattended (nothing waits
   * for anyone), only the addresses and connections its card allowed, the budgets, the person's access and, for a
   * template, its folders. It is outside the schedule: the next run, on/off and a pending occurrence stay as they are;
   * a paused task runs too (the person asked). Refused: a task nobody confirmed (it never runs), one that is running
   * now, a used-up budget; a full queue is refused like a message (429). Audited. */
  runNow(userId: string, id: string, now = new Date(), locale: Locale = this.rt.userLocale(userId)): { row: ScheduleRow; chatId: string } {
    const s = this.get(userId, id)
    if (!s) throw new HttpError('not_found')
    if (needsReview(s)) throw new HttpError('conflict', tr('scheduleReview', locale), { params: { reason: 'schedule_review' } })
    if (this.db.query("SELECT 1 FROM turns WHERE schedule_id = ? AND user_id = ? AND status IN ('queued','running') LIMIT 1").get(s.id, userId))
      throw new HttpError('conflict', tr('scheduleRunning', locale), { params: { reason: 'schedule_running' } })
    // it needs the person's own key for an admin's template that they have not connected (or that stopped working):
    // said now, not run without the service (integrations/connections/schedule-needs.ts)
    const need = missingTemplateKey(this.db, s)
    if (need) throw new HttpError('conflict', tr('scheduleNeedsKey', locale, { name: need.name }), { params: { reason: 'schedule_needs_key', templateId: need.templateId } })
    // its project is gone for its owner: never run as a chat without it (docs/DECISIONS.md "Project skills"); a
    // template's folder in a project its owner does not read now is the same
    if ((s.project_id && !this.rt.projectForChat(s.project_id, this.rt.ctx.files.principal(userId))) || this.templateProjectGone(s)) throw new HttpError('conflict', tr('scheduleProjectGone', locale), { params: { reason: 'schedule_project_gone' } })
    const blocked = budgetBlock(this.db, userId, locale, now)
    if (blocked) throw new HttpError('budget_exceeded', blocked.message)
    // its own occurrence key: never a whole minute, so never the key of a scheduled occurrence (turns_schedule_occurrence)
    const t = now.getTime()
    const dueAt = new Date(t % 60_000 === 0 ? t + 1 : t).toISOString()
    const chatId = this.start(s, now, dueAt, (chat) => { if (chat) this.db.query('UPDATE schedules SET last_chat_id = ? WHERE id = ?').run(chat, s.id) }, 'manual')
    if (!chatId) {
      const again = budgetBlock(this.db, userId, locale, now)
      throw again ? new HttpError('budget_exceeded', again.message) : new HttpError('forbidden')
    }
    audit(this.db, { actor: userId, action: 'schedule.run_now', target: s.id, detail: { scheduledFor: dueAt, template: s.template_id ?? undefined } })
    return { row: this.get(userId, id)!, chatId }
  }

  delete(userId: string, id: string): boolean {
    const gone = this.db.query('DELETE FROM schedules WHERE id = ? AND user_id = ?').run(id, userId).changes > 0
    // its runs are ordinary chats again (Chat.schedule is gone): the lists that fold them hear it
    if (gone) this.publishRuns(userId, id)
    return gone
  }

  /** chat.updated for the newest run chats of a task (at most 200, the ones a list shows): its name changed, or it was
   *  deleted, so the lists that fold its runs into one row (Chat.schedule) draw that row again. */
  publishRuns(userId: string, id: string): void {
    const chats = this.db.query(`SELECT t.chat_id FROM turns t JOIN chats c ON c.id = t.chat_id AND c.deleted_at IS NULL
      WHERE t.schedule_id = ? AND t.user_id = ? GROUP BY t.chat_id ORDER BY MAX(t.started_at) DESC LIMIT 200`).all(id, userId) as { chat_id: string }[]
    for (const c of chats) {
      try { this.rt.publishChat(userId, c.chat_id, 'updated') } catch (e) { this.rt.log.warn('schedule run chat event failed', { err: e, schedule: id }) }
    }
  }

  /** The last run's result: 'done' only for a clean success; a finished run with refused/failed tools is 'problems',
   *  a finished run without an answer is 'error' (chat/schedule-outcome.ts). */
  lastOutcome(userId: string, id: string): LastOutcome | null {
    return this.lastResult(userId, id)?.outcome ?? null
  }

  /** lastOutcome with when it came: the run's end, or when an occurrence was skipped. A "Run now" run moves only
   *  last_chat_id (runNow), so the Scheduled page shows this time for the last run, not last_run_at.
   *  A skip for a project its owner did not see ('project_gone') is read against the project now (QA TC-360): once
   *  they see it again (Add me resumed the task) it is history, and the result before it is the last one; while they
   *  still do not, `membersOnly` says it is a project only its members use now (not one that is gone). */
  lastResult(userId: string, id: string): { outcome: LastOutcome; at: string | null; membersOnly?: true } | null {
    let row = this.lastRow(userId, id, true)
    let membersOnly = false
    if (row?.code === 'project_gone') {
      const s = this.get(userId, id)
      // a check that cannot be made (the owner is no longer there) keeps the skip as it is
      let gone: string | null | undefined
      try { gone = s ? this.projectGoneNow(s) : undefined } catch { gone = undefined }
      if (gone === null) row = this.lastRow(userId, id, false)
      else if (gone) membersOnly = membersOnlyNow(this.db, this.rt.ctx.files, userId, gone)
    }
    if (!row) return null
    if (row.code !== 'done') return { outcome: row.code, at: row.at, ...(membersOnly ? { membersOnly: true as const } : {}) }
    const outcome = storedRunOutcome({ status: 'done', run_outcome: row.run_outcome })
    return { outcome: outcome === 'succeeded' ? 'done' : outcome === 'problems' ? 'problems' : 'error', at: row.at }
  }

  /** The run history of one of the person's own tasks (the task page's "Runs"), newest first: each run (its turn, with
   *  its result as lastResult reads it, its start, end and chat while that is still there) and each occurrence that did
   *  not run (schedule_outcomes, the template and project skips). Only the task's owner: another person, an admin
   *  included, gets null (the route answers not_found, as for every other own-task call). Keyset paged: `cursor` is the
   *  last row's "<time>|<id>" from the page before. */
  runs(userId: string, id: string, o: { cursor?: string; limit?: number } = {}): { items: ScheduleRunItem[]; nextCursor: string | null } | null {
    if (!this.get(userId, id)) return null
    const limit = Math.min(Math.max(o.limit ?? 10, 1), 100)
    const cur = /^([^|]{1,40})\|([^|]{1,80})$/.exec(o.cursor ?? '')
    const at = cur?.[1] ?? null, after = cur?.[2] ?? null
    const rows = this.db.query(`SELECT * FROM (
      SELECT t.id, t.status code, t.run_outcome, t.started_at at, t.ended_at ended, c.id chat, t.error, NULL need, NULL need_tpl FROM turns t
        LEFT JOIN chats c ON c.id = t.chat_id AND c.deleted_at IS NULL AND (c.user_id = t.user_id OR c.id = (SELECT chat_id FROM schedules WHERE id = t.schedule_id))
        WHERE t.schedule_id=? AND t.user_id=?
      UNION ALL SELECT id, code, NULL, created_at, NULL, NULL, NULL, NULL, NULL FROM schedule_outcomes WHERE schedule_id=? AND user_id=?
      UNION ALL SELECT id, 'needs_key', NULL, created_at, NULL, NULL, NULL, template_name, template_id FROM schedule_template_skips WHERE schedule_id=? AND user_id=?
      UNION ALL SELECT id, 'project_gone', NULL, created_at, NULL, NULL, NULL, NULL, NULL FROM schedule_project_skips WHERE schedule_id=? AND user_id=?
    ) WHERE (? IS NULL OR at < ? OR (at = ? AND id < ?)) ORDER BY at DESC, id DESC LIMIT ?`)
      .all(id, userId, id, userId, id, userId, id, userId, at, at, at, after, limit + 1) as { id: string; code: string; run_outcome: string | null; at: string; ended: string | null; chat: string | null; error: string | null; need: string | null; need_tpl: string | null }[]
    // a run in the shared chat the task was made in (someone else's chat): linked while its owner may still open it
    const sees = new Map<string, boolean>()
    const linked = (chat: string | null) => {
      if (!chat) return null
      let v = sees.get(chat)
      if (v === undefined) {
        const own = (this.db.query('SELECT user_id FROM chats WHERE id = ?').get(chat) as { user_id: string } | null)?.user_id === userId
        try { v = own || !!chatFor(this.rt, userId, chat, 'view') } catch { v = false }
        sees.set(chat, v)
      }
      return v ? chat : null
    }
    const items = rows.slice(0, limit).map((r): ScheduleRunItem => {
      let status: ScheduleRunItem['status']
      if (r.code === 'queued' || r.code === 'running') status = 'running'
      else if (r.code === 'done') {
        const out = storedRunOutcome({ status: 'done', run_outcome: r.run_outcome })
        status = out === 'succeeded' ? 'done' : out === 'problems' ? 'problems' : 'error'
      } else status = r.code as ScheduleRunItem['status']
      // a failed run's error as its chat showed it (chat/i18n.ts engineError, in the owner's language): one short line
      const error = status === 'error' && r.error ? (r.error.split('\n').find((l) => l.trim())?.trim().slice(0, 200) ?? null) : null
      return { id: r.id, status, startedAt: r.at, endedAt: r.ended, chatId: linked(r.chat), error, ...(r.need !== null ? { needName: r.need } : {}),
        ...(r.need_tpl && templateSignsIn(this.db, r.need_tpl) ? { needSignIn: true as const } : {}) }
    })
    const last = rows.length > limit ? items[items.length - 1] : undefined
    return { items, nextCursor: last ? `${last.startedAt}|${last.id}` : null }
  }

  /** The newest run or skipped occurrence of a task; without its project skips when `projectSkips` is false. */
  private lastRow(userId: string, id: string, projectSkips: boolean): { code: LastOutcome; run_outcome: string | null; at: string | null } | null {
    return this.db.query(`SELECT code, run_outcome, at FROM (
      SELECT status code, run_outcome, ended_at at FROM turns WHERE schedule_id=? AND user_id=? AND status IN ('done','error','stopped','interrupted')
      UNION ALL SELECT code, NULL run_outcome, created_at at FROM schedule_outcomes WHERE schedule_id=? AND user_id=?
      UNION ALL SELECT 'needs_key' code, NULL run_outcome, created_at at FROM schedule_template_skips WHERE schedule_id=? AND user_id=?
      UNION ALL SELECT 'project_gone' code, NULL run_outcome, created_at at FROM schedule_project_skips WHERE schedule_id=? AND user_id=? AND ?
    ) ORDER BY at DESC LIMIT 1`).get(id, userId, id, userId, id, userId, id, userId, projectSkips ? 1 : 0) as { code: LastOutcome; run_outcome: string | null; at: string | null } | null
  }

  /** The project a task's owner does not see now (its project, or the team project its template's folder is in), as a
   *  due run reads it (runDue); null when they see it, or the task has none. */
  private projectGoneNow(s: ScheduleRow): string | null {
    if (s.project_id && !this.rt.projectForChat(s.project_id, this.rt.ctx.files.principal(s.user_id))) return s.project_id
    return this.templateProjectGone(s)
  }

  /** A run of this task is queued or running now (its chat is last_chat_id: start() commits it with the turn). */
  isRunning(s: Pick<ScheduleRow, 'id' | 'user_id'>): boolean {
    return this.runningChat(s) !== null
  }

  /** lastOutcome 'needs_key': the template the last skipped run needed, by the name it had then. */
  lastNeed(userId: string, id: string): { templateId: string; name: string; signIn?: true } | null {
    const r = this.db.query('SELECT template_id, template_name FROM schedule_template_skips WHERE schedule_id=? AND user_id=? ORDER BY created_at DESC LIMIT 1').get(id, userId) as { template_id: string; template_name: string } | null
    return r ? { templateId: r.template_id, name: r.template_name, ...(templateSignsIn(this.db, r.template_id) ? { signIn: true as const } : {}) } : null
  }

  /** One pending occurrence per schedule. A retry never changes its original due key. */
  runDue(now = new Date()): string[] {
    if (!this.rt.acceptingTurns) return []
    // an update waits for running work before the server restarts (system/update-wait.ts): no new run meanwhile.
    // Nothing is written, so the due run starts once the update is in (a missed run happens after the restart)
    if (updateWaitingFor(this.rt.ctx.config, now)) return []
    const due = this.db.query(`SELECT * FROM schedules WHERE enabled=1 AND
      ((pending_due_at IS NOT NULL AND (retry_at IS NULL OR retry_at <= ?)) OR
       (pending_due_at IS NULL AND next_run_at IS NOT NULL AND next_run_at <= ?))
      ORDER BY COALESCE(pending_due_at,next_run_at),id`).all(now.toISOString(), now.toISOString()) as ScheduleRow[]
    const started: string[] = []
    for (const s of due) {
      // a free-text task nobody confirmed never runs (made before the card, or by an older build): paused for review
      if (needsReview(s)) { this.pauseForReview(s, now); continue }
      const originalDue = s.pending_due_at ?? s.next_run_at!
      // a run of the same task is still queued or running ("지금 실행" just before its time, or a slow earlier run):
      // this occurrence waits for it and starts at a tick after it ends, never next to it (two runs would write the
      // same output). Nothing is written meanwhile: next_run_at / pending_due_at keep its key, so a restart still runs it.
      const running = this.runningChat(s)
      if (running) { this.noteWaiting(s, originalDue, running, now); continue }
      // Durable before admission: crash here leaves this exact occurrence pending for the next process.
      this.db.query('UPDATE schedules SET pending_due_at=COALESCE(pending_due_at,?) WHERE id=?').run(originalDue, s.id)
      const next = isOnce(s) ? null : nextRun(s, now, this.rt.timeZone)
      const commit = (chatId: string | null) => {
        this.db.query('UPDATE schedules SET next_run_at=?,enabled=?,last_run_at=?,last_chat_id=COALESCE(?,last_chat_id),pending_due_at=NULL,retry_at=NULL WHERE id=?')
          .run(next?.toISOString() ?? null, next ? 1 : 0, now.toISOString(), chatId, s.id)
        if (Date.parse(originalDue) < now.getTime() - TICK_MS)
          this.db.query("INSERT INTO audit_log(actor_id,action,target,detail) VALUES(NULL,'schedule.coalesced',?,?)")
            .run(s.id, JSON.stringify({ originalDue, acceptedAt: now.toISOString() }))
      }
      try {
        // the owner's own key for a template the task needs is missing or stopped working: this occurrence does not
        // start, and its result and the owner's inbox say which template to connect (never anyone else's key)
        const ownerActive = !!this.db.query("SELECT 1 FROM users WHERE id=? AND status='active' AND deleted_at IS NULL").get(s.user_id)
        const need = ownerActive ? missingTemplateKey(this.db, s) : null
        // a task in a project its owner no longer sees (the folder's access was taken away, or it is in the trash): the
        // run does not start, rather than run as a chat without the project (docs/DECISIONS.md "Project skills")
        // A template task whose folder is in a team project its owner does not read now (docs/DECISIONS.md "Project
        // contents only for members": an owner or admin who is not a member, after the update from 0.4.0) is the same,
        // instead of a run that fails every day at its start
        const gone = !ownerActive || need ? null
          : s.project_id && !this.rt.projectForChat(s.project_id, this.rt.ctx.files.principal(s.user_id)) ? s.project_id
          : this.templateProjectGone(s)
        const chatId = need || gone ? null : this.start(s, now, originalDue, commit)
        if (chatId) started.push(s.id)
        else this.db.transaction(() => {
          commit(null)
          const active = this.db.query("SELECT 1 FROM users WHERE id=? AND status='active' AND deleted_at IS NULL").get(s.user_id)
          if (!active) this.db.query('UPDATE schedules SET enabled=0,next_run_at=NULL WHERE id=?').run(s.id)
          if (gone) {
            this.db.query('INSERT INTO schedule_project_skips(id,user_id,schedule_id,scheduled_for,project_id,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(schedule_id,scheduled_for) DO NOTHING')
              .run(newId(), s.user_id, s.id, originalDue, gone, now.toISOString())
            // paused after this one notice (not one at every run while the project stays gone); its owner turns it on again
            this.db.query('UPDATE schedules SET enabled=0,next_run_at=NULL WHERE id=?').run(s.id)
            this.db.query("INSERT INTO audit_log(actor_id,action,target,detail) VALUES(NULL,'schedule.project_gone',?,?)").run(s.id, JSON.stringify({ originalDue, project: gone, paused: true }))
          } else if (need) {
            this.db.query('INSERT INTO schedule_template_skips(id,user_id,schedule_id,scheduled_for,template_id,template_name,created_at) VALUES(?,?,?,?,?,?,?) ON CONFLICT(schedule_id,scheduled_for) DO NOTHING')
              .run(newId(), s.user_id, s.id, originalDue, need.templateId, need.name, now.toISOString())
            this.db.query("INSERT INTO audit_log(actor_id,action,target,detail) VALUES(NULL,'schedule.needs_key',?,?)").run(s.id, JSON.stringify({ originalDue, template: need.templateId }))
          } else {
            this.db.query('INSERT INTO schedule_outcomes(id,user_id,schedule_id,scheduled_for,code,created_at) VALUES(?,?,?,?,?,?) ON CONFLICT(schedule_id,scheduled_for) DO NOTHING')
              .run(newId(), s.user_id, s.id, originalDue, active ? 'budget_exceeded' : 'user_unavailable', now.toISOString())
          }
        })()
        if (!chatId) { try { notificationsOf(this.rt.ctx).reconcile(s.user_id) } catch { this.rt.log.warn('schedule notification deferred') } }
      } catch (e) {
        const retry = new Date(now.getTime() + QUEUE_FULL_RETRY_MS).toISOString()
        this.db.query('UPDATE schedules SET retry_at=?,deferred_count=deferred_count+1 WHERE id=?').run(retry, s.id)
        const reason = e instanceof HttpError ? e.extra.params?.reason ?? e.code : 'admission_failed'
        this.db.query("INSERT INTO audit_log(actor_id,action,target,detail) VALUES(NULL,'schedule.deferred',?,?)")
          .run(s.id, JSON.stringify({ reason, originalDue, retryAt: retry }))
        if (!(e instanceof HttpError)) this.rt.log.warn('scheduled task admission failed; occurrence preserved', { schedule: s.id })
      }
    }
    return started
  }

  /**
   * A template task (Daily file index, Weekly summary) reads one folder its owner chose. When its owner cannot read
   * that folder now (the same access check as schedule-templates.ts validateTemplateFolders) and it is in a team
   * project (`projects/<name>/…`), the project's id, else null. Such a run could not start (validateTemplateTurn
   * refuses the folder at dispatch), so it is skipped, paused and its owner told once, as a task whose project is gone
   * (QA TC-360: an owner's task on an admin's project from 0.4.0 stayed on and failed every day). Only the folder the
   * task reads counts: a member with access to just a folder inside a project keeps a working task. The project is the
   * one on that folder as the volume compares names (projects.ts projectOnFolder), a live one first, then the oldest; a
   * folder in projects/ that no project uses: null (unchanged).
   */
  private templateProjectGone(s: Pick<ScheduleRow, 'user_id' | 'template_id' | 'template_source_path'>): string | null {
    const src = s.template_id ? s.template_source_path : null
    if (!src || !inZone(src)) return null
    const files = this.rt.ctx.files
    let reads = false
    try { reads = canRead(files, files.principal(s.user_id), src) } catch { reads = false }
    if (reads) return null
    const ci = files.fx.caseInsensitive
    const segs = src.split('/')
    const top = volumeKey(`${segs[0]}/${segs[1]}`, ci)
    const rows = this.db.query('SELECT id, folder_path FROM projects ORDER BY trashed_with IS NOT NULL, created_at, id').all() as { id: string; folder_path: string }[]
    return rows.find((p) => volumeKey(p.folder_path, ci) === top)?.id ?? null
  }

  /** The chat of a run of this task that is queued or running now, or null. */
  private runningChat(s: Pick<ScheduleRow, 'id' | 'user_id'>): string | null {
    return (this.db.query("SELECT chat_id FROM turns WHERE schedule_id = ? AND user_id = ? AND status IN ('queued','running') LIMIT 1").get(s.id, s.user_id) as { chat_id: string } | null)?.chat_id ?? null
  }

  /** An occurrence waits for the run before it: logged once (audit `schedule.waited`), not at every tick. */
  private noteWaiting(s: ScheduleRow, originalDue: string, runningChatId: string, now: Date) {
    const seen = this.db.query("SELECT 1 FROM audit_log WHERE action = 'schedule.waited' AND target = ? AND json_extract(detail, '$.originalDue') = ? LIMIT 1").get(s.id, originalDue)
    if (seen) return
    this.db.query("INSERT INTO audit_log(actor_id,action,target,detail) VALUES(NULL,'schedule.waited',?,?)")
      .run(s.id, JSON.stringify({ originalDue, runningChatId, at: now.toISOString() }))
    this.rt.log.info('scheduled run waits for the run of the same task before it', { schedule: s.id, originalDue })
  }

  private start(s: ScheduleRow, now: Date, originalDue: string, commit: (chatId: string | null) => void, how: 'scheduled' | 'manual' = 'scheduled'): string | null {
    const user = this.db.query("SELECT id, CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(s.user_id) as { id: string; role: string } | null
    if (!user) return null
    const locale = this.rt.userLocale(s.user_id)
    if (budgetBlock(this.db, s.user_id, locale, now)) { this.rt.log.info('scheduled task skipped: budget used up', { schedule: s.id }); return null }
    const project = s.project_id ? this.rt.projectForChat(s.project_id, this.rt.ctx.files.principal(s.user_id)) : null
    // a project gone since the caller looked: no run outside it (runDue and runNow say why)
    if (s.project_id && !project) return null
    // its save folder moved, renamed or deleted, its rules changed, or its owner's write access gone: kept as a lapse
    // (one notice), and the run saves in the own folder instead (chat/schedule-scope.ts; the run is told why)
    try { checkLapse(this.rt.ctx, s, now) } catch (e) { this.rt.log.warn('schedule save folder check failed', { schedule: s.id, err: String(e) }) }
    // the owner's AI, as for a chat they start now (admin/engine-choice.ts, the same as Slack and rooms): their own
    // default engine, model and depth when they may pick and it is on, else the team default; decided at each run, so a
    // later change of either applies. A run that posts into a shared chat (or its own run chat) answers there as a person
    // sending there would: with that chat's model and depth (engineFor below, once the chat is decided)
    const person = { id: user.id, role: user.role }
    const fresh = newChatEngine(this.rt.ctx, person, {}, locale)
    const te = turnEngine(this.rt.ctx, person, fresh, {}, locale, (e) => this.rt.defaultModelFor(e))
    let madeHere = false
    const p = zonedParts(now, this.rt.timeZone)
    const date = `${p.y}-${String(p.m).padStart(2, '0')}-${String(p.d).padStart(2, '0')}`
    const id = newId(), ts = now.toISOString()
    // a task made in a shared chat posts there (docs/decisions/20261118-shared-schedules-any-frequency.md): the run is a
    // turn in that chat as its owner, with every gate of that chat (chat/turn.ts: a read some of its people cannot open
    // needs the owner's card, and nobody answers one in a run). While its owner cannot continue that chat (taken out of
    // it, the chat deleted, its project gone) the run is a new chat of theirs, as for any task
    // a task that runs more often than hourly, made outside a shared chat, keeps one chat of its own for its runs (one
    // under the other) instead of a new chat at every run (security review of #1353, M2)
    const frequent = !s.chat_id && isFrequent(s, originalDue, this.rt.timeZone)
    const turn = this.rt.createTurn({
      // decided inside the admission transaction (security review of #1353, L1): at most RUNS_AT_ONCE runs of this
      // person at a time (the next waits for one to end), whether its owner may still continue the shared chat, and
      // the addresses its card allowed, all with the turn row
      chat: () => {
        const runs = (this.db.query("SELECT count(*) AS n FROM turns WHERE user_id = ? AND client_kind = 'schedule' AND status IN ('queued','running')").get(s.user_id) as { n: number }).n
        if (runs >= RUNS_AT_ONCE) throw new HttpError('conflict', tr('scheduleTooMany', locale), { params: { reason: 'schedule_too_many' } })
        // a task made without its card (quiet) posts into its shared chat only while no guest is among the people there
        // (a guest added since: the run is a new chat of its owner's, as when they cannot continue it; fails closed)
        const shared = this.postsInto(s)
        const guestNow = (c: ChatRow) => { if (!(s as { quiet?: number }).quiet) return false; try { return new Audiences(this.db, this.rt.files).ofChat(c).some((u) => isGuestUser(this.db, u)) } catch { return true } }
        const into = (shared && !guestNow(shared) ? shared : null) ?? (frequent ? this.ownRunChat(s) : null)
        if (into) { rememberUrls(this.db, into.id, scheduleList(s.allowed_urls), 'allowed'); return into }
        this.db.query("INSERT INTO chats(id,user_id,project_id,title,title_source,engine,model,effort,created_at,updated_at) VALUES(?,?,?,?,'schedule',?,?,?,?,?)")
          .run(id, s.user_id, project ? s.project_id : null, `${s.title} · ${date}`, fresh.engine, fresh.model, fresh.effort ?? null, ts, ts)
        madeHere = true
        // the run's message is the AI's text (auto_sent): only the addresses the person saw on the schedule's card open
        // without asking (docs/DECISIONS.md "Outbound web channels")
        rememberUrls(this.db, id, scheduleList(s.allowed_urls), 'allowed')
        return this.rt.store.chatRow(id)!
      },
      userId: s.user_id, locale, windowId: null, clientKind: 'schedule', engine: te.engine, model: te.model, ...(te.substitutedFrom ? { substitutedFrom: te.substitutedFrom } : {}),
      engineFor: (chat) => (madeHere ? te : turnEngine(this.rt.ctx, person, chat, {}, locale, (e) => this.rt.defaultModelFor(e))),
      scheduled: { id: s.id, dueAt: originalDue, commit: (chatId) => {
        commit(chatId)
        if (s.template_id) this.db.query('UPDATE turns SET template_source_path=?,template_output_path=? WHERE schedule_id=? AND scheduled_for=?')
          .run(s.template_source_path, s.template_output_path, s.id, originalDue)
      } },
      // Keep the client contract <=64 chars; uniqueness is the durable two-column occurrence key.
      user: { parentId: (chat) => chat.active_leaf_id ?? null, content: s.prompt, attachments: [], clientMessageId: `${how === 'manual' ? 'n' : 's'}-${s.id}-${Date.parse(originalDue)}` },
    })
    return turn.assistantMessage.chatId
  }

  /** The chat of this task's last run, for a task that runs more often than hourly: its owner's own run chat of this
   * task, still there and private, under its newest answer; else null (a new chat). */
  private ownRunChat(s: Pick<ScheduleRow, 'id' | 'user_id' | 'last_chat_id' | 'project_id'>): ChatRow | null {
    if (!s.last_chat_id) return null
    const row = this.rt.store.chatRow(s.last_chat_id)
    if (!row || row.deleted_at || row.user_id !== s.user_id || row.title_source !== 'schedule' || row.room_id || isSharedRow(row) || (row.project_id ?? null) !== (s.project_id ?? null)) return null
    if (!this.db.query('SELECT 1 FROM turns WHERE chat_id = ? AND schedule_id = ? LIMIT 1').get(row.id, s.id)) return null
    const leaf = row.active_leaf_id ? this.rt.store.messageRow(row.active_leaf_id) : null
    return leaf && leaf.role !== 'assistant' ? { ...row, active_leaf_id: leaf.parent_id } : row
  }

  /** The shared chat a task's runs post in: the one it was made in, while its owner may still continue it (chatFor
   * 'continue': in its audience now, not deleted, not read-only), under its newest answer; else null (a new chat). */
  postsInto(s: Pick<ScheduleRow, 'id' | 'user_id' | 'chat_id'>): ChatRow | null {
    if (!s.chat_id) return null
    let row: ChatRow
    try { row = chatFor(this.rt, s.user_id, s.chat_id, 'continue').row } catch {
      this.rt.log.info('scheduled run goes to a new chat: its owner cannot continue the shared chat it was made in', { schedule: s.id })
      return null
    }
    // the newest answer it continues under (a message left without an answer: the answer before it)
    const leaf = row.active_leaf_id ? this.rt.store.messageRow(row.active_leaf_id) : null
    return leaf && leaf.role !== 'assistant' ? { ...row, active_leaf_id: leaf.parent_id } : row
  }

  /** The team's time zone changed (Admin > Settings): every enabled schedule's next run is computed again in it. */
  recomputeAll(now = new Date()): number {
    const rows = this.db.query('SELECT * FROM schedules WHERE enabled = 1 AND pending_due_at IS NULL').all() as ScheduleRow[]
    for (const s of rows) {
      const next = nextRun(s, now, this.rt.timeZone)
      this.db.query('UPDATE schedules SET next_run_at = ?, enabled = ? WHERE id = ?').run(next?.toISOString() ?? null, next ? 1 : 0, s.id)
    }
    return rows.length
  }

  /** The server's loop (not in tests): every 30 s, plus once right away for runs missed while the server was off. */
  startLoop(ctx: AppContext): void {
    const tick = () => { try { this.runDue() } catch (e) { ctx.log.warn('scheduled tasks tick failed', { err: String(e) }) } }
    const first = setTimeout(tick, 5000)
    const every = setInterval(tick, TICK_MS)
    first.unref?.(); every.unref?.()
    ctx.onClose(() => { clearTimeout(first); clearInterval(every) })
  }
}
