// Scheduled tasks of the signed-in person (server/src/chat/schedules.ts). The AI creates them (schedule_create tool);
// the person sees, runs now, edits, pauses and deletes them in Settings. Owner: B (server/src/routes/memories.ts).
import { z } from 'zod'
import { endpoint, empty } from './endpoint'
import { UserRef } from './entities'
import { AskUserRequest } from './ws'

/** Result of a scheduled run, separate from "the run ended" (server/src/chat/schedule-outcome.ts). */
export const ScheduleRunOutcome = z.enum(['succeeded', 'problems', 'failed'])
export type ScheduleRunOutcome = z.infer<typeof ScheduleRunOutcome>

export const Schedule = z.object({
  id: z.string(),
  title: z.string(),
  prompt: z.string(),
  /** what each run does in one line for the person, in their app language (written by the AI with the task; QA 12-04
   * NEW-A-5). Absent: older tasks and an instruction edited by hand: the app shows the instruction */
  summary: z.string().optional(),
  /** interval: every `everyMinutes` from `date` + `time`; cron: `cron` (five fields, the team's time zone; `L` = the
   * last day of the month). Older servers send only the first five */
  repeat: z.enum(['once', 'daily', 'weekdays', 'weekly', 'monthly', 'interval', 'cron']),
  time: z.string(),
  /** weekly: its first day (older clients read this one); `weekdays` has them all */
  weekday: z.number().nullable(),
  weekdays: z.array(z.number()).nullable().optional(),
  /** monthly: 1–31, or 'last' (the last day of the month) */
  day: z.union([z.number(), z.literal('last')]).nullable(),
  date: z.string().nullable(),
  everyMinutes: z.number().nullable().optional(),
  cron: z.string().nullable().optional(),
  projectId: z.string().nullable(),
  /** made in a shared chat: its runs post there (null: each run is a new chat of the owner's). `title`: the chat's
   * title, while its owner may still open it */
  postsIn: z.object({ chatId: z.string(), title: z.string() }).nullable().optional(),
  enabled: z.boolean(),
  resumeBlockedReason: z.enum(['completed', 'expired']).nullable().optional(),
  nextRunAt: z.string().nullable(),
  lastRunAt: z.string().nullable(),
  lastChatId: z.string().nullable(),
  templateId: z.string().nullable().optional(), templateVersion: z.number().nullable().optional(),
  sourcePath: z.string().nullable().optional(), outputPath: z.string().nullable().optional(),
  pendingDueAt: z.string().nullable().optional(), retryAt: z.string().nullable().optional(), deferredCount: z.number().optional(),
  lastOutcome: z.enum(['done', 'problems', 'error', 'stopped', 'interrupted', 'budget_exceeded', 'user_unavailable', 'needs_key', 'project_gone']).nullable().optional(),
  /** when lastOutcome came: the run's end, or when an occurrence was skipped. A "Run now" run moves only lastChatId (not
   * lastRunAt, the last run at its time), so this is the time of the last run the page links to; older servers omit it */
  lastOutcomeAt: z.string().nullable().optional(),
  /** a run of it is queued or running now; its chat is lastChatId (lastOutcome is still the run before it). Older
   * servers omit it */
  running: z.boolean().optional(),
  /** lastOutcome 'needs_key': the connection template whose own key the run needed (its owner has not connected it, or
   * its key stopped working); older servers omit it. `signIn`: the template is one each member signs in to with their
   * own account (no key) */
  lastNeed: z.object({ templateId: z.string(), name: z.string(), signIn: z.literal(true).optional() }).nullable().optional(),
  /** lastOutcome 'project_gone' for a team project that is still there but only its members use now (its owner, an owner
   * or admin, is not one since the update from 0.4.0): Add me to it and the task starts again. Older servers omit it */
  lastMembersOnly: z.boolean().optional(),
  /** a free-text task nobody confirmed on its card: paused, resumed only by confirming its card again ("다시 확인",
   * getScheduleReview / confirmScheduleReview); older servers omit it */
  needsReview: z.boolean().optional(),
  /** when the server paused it for that reason (null: off since before, or never paused for it) */
  reviewSince: z.string().nullable().optional(),
  /** the team folder its card lets runs put new files in without a card (server/src/chat/schedule-scope.ts), null for
   * none; older servers omit it */
  saveFolder: z.string().nullable().optional(),
  /** how many people could read it when the card was answered */
  saveReaders: z.number().nullable().optional(),
  /** the places whose content may go there although fewer people see them (`key` identifies one for an edit that takes
   * it away; `kind` 'mine' is the person's own folder, 'root' the team folder's top, a room and a folder by `name`) */
  saveSources: z.array(z.object({ key: z.string(), kind: z.enum(['mine', 'room', 'folder', 'root']), name: z.string().nullable() })).optional(),
  /** the person's own connections runs may send to, and only to these recipients */
  personalSends: z.array(z.object({ name: z.string(), pins: z.array(z.string()) })).optional(),
  /** the save permission is paused (the folder moved, renamed or deleted, its permissions changed, or the person's write
   * access gone): runs save in the own folder until "다시 확인" (getScheduleReview); null while it holds */
  saveLapsed: z.enum(['folder', 'rules', 'access']).nullable().optional(),
})
export type Schedule = z.infer<typeof Schedule>

/** The schedule card shown again for "다시 확인": the same server card as when the AI creates a task (title, schedule,
 * the whole instruction, its addresses with long random-looking parts marked, the "allow" connections, the save folder
 * and pinned own connections). Its requestId binds the answer to exactly this content: a change in between
 * (connections, the folder) is refused and the card is shown anew. A task whose save folder lapsed (saveLapsed) gets its
 * card for the folder as it is now: "resave" allows it again, "keep" leaves it. */
export const ScheduleReviewCard = z.object({ request: AskUserRequest })
export type ScheduleReviewCard = z.infer<typeof ScheduleReviewCard>
export const ConfirmScheduleReview = z.object({ requestId: z.string().min(1).max(200), answer: z.string().min(1).max(40) }).strict()

/** Admin view: a task waiting for its owner to confirm it again. Metadata only: never its title or instruction (the
 * person's own words, like their chats). */
export const ScheduleAwaitingReview = z.object({
  id: z.string(), user: UserRef, repeat: Schedule.shape.repeat, time: z.string(), weekday: z.number().nullable(), weekdays: Schedule.shape.weekdays, day: Schedule.shape.day,
  date: z.string().nullable(), everyMinutes: Schedule.shape.everyMinutes, cron: Schedule.shape.cron, reviewSince: z.string().nullable(),
})
export type ScheduleAwaitingReview = z.infer<typeof ScheduleAwaitingReview>

export const ScheduleTemplateId = z.enum(['daily-file-index', 'weekly-summary'])
export const CreateScheduleFromTemplate = z.object({
  requestId: z.uuid(), templateId: ScheduleTemplateId, version: z.literal(1),
  sourcePath: z.string().min(1).max(1000), outputPath: z.string().min(1).max(1000),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/), weekday: z.number().int().min(0).max(6).optional(),
}).strict().superRefine((s, c) => {
  if (s.templateId === 'weekly-summary' && s.weekday === undefined) c.addIssue({ code: 'custom', path: ['weekday'], message: 'weekly needs a weekday' })
})
export type CreateScheduleFromTemplate = z.infer<typeof CreateScheduleFromTemplate>
/** "수정" of a free-text task (chat/schedule-edit.ts): the fields schedule_create takes, plus the project it runs in
 * (null: none). The server checks them like schedule_create and shows the same schedule card before anything changes;
 * sizes here only bound the request (the limits are the server's: title 1–80, instruction 3–4,000 characters). */
const TaskFields = {
  kind: z.literal('task'),
  title: z.string().max(200),
  prompt: z.string().max(8000),
  repeat: Schedule.shape.repeat,
  time: z.string().max(10),
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  weekdays: z.array(z.number().int().min(0).max(6)).max(7).nullable().optional(),
  day: z.union([z.number().int().min(1).max(31), z.literal('last')]).nullable().optional(),
  date: z.string().max(20).nullable().optional(),
  everyMinutes: z.number().int().min(1).max(527040).nullable().optional(),
  cron: z.string().max(200).nullable().optional(),
  projectId: z.string().max(64).nullable(),
  /** the save folder (server/src/chat/schedule-scope.ts): another one, null for none; left out: as it is */
  saveFolder: z.string().max(1000).nullable().optional(),
  /** the keys (Schedule.saveSources) of the places to keep; left out: all. Only taking places away is possible here */
  saveSources: z.array(z.string().max(200)).max(20).optional(),
}
export const ScheduleTaskEdit = z.object(TaskFields).strict()
export type ScheduleTaskEdit = z.infer<typeof ScheduleTaskEdit>
/** Saving it: the answer to that card (requestId binds it to exactly these fields, addresses and connections). */
export const ScheduleTaskSave = z.object({ ...TaskFields, requestId: z.string().min(1).max(200), answer: z.string().min(1).max(40) }).strict()
/** A template's time and folders (no card: an approved template; the folders are checked like at creation). */
export const ScheduleTemplateEdit = z.object({
  kind: z.literal('template'),
  time: z.string().max(10),
  weekday: z.number().int().min(0).max(6).nullable().optional(),
  sourcePath: z.string().min(1).max(1000),
  outputPath: z.string().min(1).max(1000),
}).strict()
export type ScheduleTemplateEdit = z.infer<typeof ScheduleTemplateEdit>
export const ScheduleEdit = z.discriminatedUnion('kind', [ScheduleTaskSave, ScheduleTemplateEdit])
export type ScheduleEdit = z.infer<typeof ScheduleEdit>
/** One entry of a task's run history (GET /api/schedules/:id/runs, newest first): a run (its turn) or an occurrence that
 * did not run (a usage limit, the owner's account, a key it needed, a project its owner did not see). `status`: a
 * finished run's result as lastOutcome reads it ('done' only for a clean success, 'problems', 'error', 'stopped',
 * 'interrupted'), 'running' while it is queued or running, or why an occurrence did not run. `chatId`: the run's chat
 * while it is there (null: it did not run, or its chat was deleted). `error`: the first line of a failed run's error
 * message (in the owner's language, as the chat showed it), at most 200 characters; null otherwise. `needName`: for
 * 'needs_key', the template whose own key it needed, by the name it had then; `needSignIn`: that template is one each
 * member signs in to (no key). */
export const ScheduleRun = z.object({
  id: z.string(),
  status: z.enum(['running', 'done', 'problems', 'error', 'stopped', 'interrupted', 'budget_exceeded', 'user_unavailable', 'needs_key', 'project_gone']),
  startedAt: z.string(),
  endedAt: z.string().nullable(),
  chatId: z.string().nullable(),
  error: z.string().nullable(),
  needName: z.string().nullable().optional(),
  needSignIn: z.literal(true).optional(),
})
export type ScheduleRun = z.infer<typeof ScheduleRun>
export const ScheduleRunsPage = z.object({ items: z.array(ScheduleRun), nextCursor: z.string().nullable() })
export type ScheduleRunsPage = z.infer<typeof ScheduleRunsPage>

/** "지금 실행": the run started now and the task as it is after it. */
export const ScheduleRunStarted = z.object({ schedule: Schedule, chatId: z.string() })

export const SCHEDULES = {
  listScheduleTemplates: endpoint({ method: 'GET', path: '/api/schedule-templates', auth: 'user', owner: 'B', response: z.object({ items: z.array(z.object({ id: ScheduleTemplateId, version: z.literal(1), repeat: z.enum(['daily', 'weekly']) })), timeZone: z.string() }), summary: 'Dormant templates; listing creates no scheduled work.' }),
  createScheduleFromTemplate: endpoint({ method: 'POST', path: '/api/schedule-templates', auth: 'user', owner: 'B', body: CreateScheduleFromTemplate, response: Schedule, summary: 'Explicitly create a private-output scheduled template, idempotent per user/request.' }),
  listSchedules: endpoint({ method: 'GET', path: '/api/schedules', auth: 'user', owner: 'B', response: z.object({ items: z.array(Schedule), timeZone: z.string() }), summary: 'Own scheduled tasks and the team time zone they run in.' }),
  updateSchedule: endpoint({ method: 'PATCH', path: '/api/schedules/:id', auth: 'user', owner: 'B', body: z.object({ enabled: z.boolean() }), response: Schedule, summary: 'Pause or resume one of the own scheduled tasks.' }),
  runScheduleNow: endpoint({ method: 'POST', path: '/api/schedules/:id/run', auth: 'user', owner: 'B', body: z.object({}).strict(), response: ScheduleRunStarted, summary: 'Run one of the own tasks once now, with the rules of a scheduled run; its schedule and on/off stay as they are.' }),
  listScheduleRuns: endpoint({ method: 'GET', path: '/api/schedules/:id/runs', auth: 'user', owner: 'B', query: z.object({ cursor: z.string().max(200).optional(), limit: z.coerce.number().int().min(1).max(100).optional() }), response: ScheduleRunsPage, summary: 'Run history of one of the own tasks, newest first: each run with its result, start, end and chat, and the occurrences that did not run. Paged (limit, default 10; nextCursor).' }),
  scheduleEditCard: endpoint({ method: 'POST', path: '/api/schedules/:id/edit', auth: 'user', owner: 'B', body: ScheduleTaskEdit, response: ScheduleReviewCard, summary: 'Check an edit of an own free-text task and show its schedule card (nothing changes yet).' }),
  editSchedule: endpoint({ method: 'PUT', path: '/api/schedules/:id', auth: 'user', owner: 'B', body: ScheduleEdit, response: Schedule, summary: 'Save an edit: a free-text task with the answer to its card, a template with its time and folders.' }),
  deleteSchedule: endpoint({ method: 'DELETE', path: '/api/schedules/:id', auth: 'user', owner: 'B', response: empty, status: 204, summary: 'Delete one of the own scheduled tasks.' }),
  getScheduleReview: endpoint({ method: 'GET', path: '/api/schedules/:id/review', auth: 'user', owner: 'B', response: ScheduleReviewCard, summary: 'The schedule card of an own task nobody confirmed (needsReview), or whose save folder lapsed (saveLapsed), to check it again.' }),
  confirmScheduleReview: endpoint({ method: 'POST', path: '/api/schedules/:id/review', auth: 'user', owner: 'B', body: ConfirmScheduleReview, response: Schedule, summary: 'Answer that card with one of its options: resume (confirmed, runs again with the addresses, connections and save folder it showed) or keep it paused; for a lapsed save folder, resave (allowed again as it is now) or keep.' }),
  listSchedulesAwaitingReview: endpoint({ method: 'GET', path: '/api/admin/schedule-reviews', auth: 'admin', owner: 'B', response: z.object({ items: z.array(ScheduleAwaitingReview) }), summary: 'Scheduled tasks paused until their owners confirm them again (metadata only).' }),
} as const
