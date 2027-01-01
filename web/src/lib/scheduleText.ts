// How a scheduled task reads on the Scheduled pages (pages/Scheduled.tsx): its name, its repeat in words, its state and
// how its last run went. Pure, so the list, the detail page and the tests read the same.
import type { Schedule, ScheduleRun } from '@mycel/shared/api'
import type { Locale } from '@mycel/shared/api'
import type { MessageKey, Params } from '../i18n'
import { teamTimeNote, timingInZone } from '@mycel/shared/schedule-zone'

type T = (key: MessageKey, params?: Params) => string
const TAG: Record<Locale, string> = { ko: 'ko-KR', en: 'en-US', id: 'id-ID', ja: 'ja-JP', es: 'es-ES', zh: 'zh-CN' }

export type Tone = 'muted' | 'warn' | 'danger'
/** How a last-run result reads: a clean success stays quiet, problems and failures stand out. */
export function outcomeTone(o: Schedule['lastOutcome']): Tone {
  if (o === 'problems') return 'warn'
  if (o === 'error' || o === 'stopped' || o === 'interrupted' || o === 'budget_exceeded' || o === 'user_unavailable' || o === 'needs_key' || o === 'project_gone') return 'danger'
  return 'muted'
}

/** A template's own name in the person's language; a task's title. */
export const scheduleName = (s: Pick<Schedule, 'templateId' | 'title'>, t: T) =>
  s.templateId === 'daily-file-index' || s.templateId === 'weekly-summary' ? t(`scheduleTemplates.${s.templateId}`) : s.title

const weekdayName = (n: number, locale: Locale) =>
  new Intl.DateTimeFormat(TAG[locale] ?? locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + n)))

/** A one-time task's day ("2026-10-29") in the person's words ("Oct 29, 2026", "2026. 10. 29."), as the weekday is
 * (QA TC-073: the card showed the stored form). The day is the team's own date: read and shown in UTC, never shifted. */
export const onceDate = (date: string | null | undefined, locale: Locale) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(date ?? '')
  if (!m) return date ?? ''
  return new Intl.DateTimeFormat(TAG[locale] ?? locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(Date.UTC(+m[1]!, +m[2]! - 1, +m[3]!)))
}

/** An interval as its biggest whole unit: 90 → 90 minutes, 120 → 2 hours, 2880 → 2 days. */
export function intervalUnit(minutes: number): { n: number; unit: 'minutes' | 'hours' | 'days' } {
  if (minutes > 0 && minutes % 1440 === 0) return { n: minutes / 1440, unit: 'days' }
  if (minutes > 0 && minutes % 60 === 0) return { n: minutes / 60, unit: 'hours' }
  return { n: minutes, unit: 'minutes' }
}

/** "Weekdays (Mon–Fri) at 09:00", in the team's time zone (the times the server keeps); several days of the week as the
 * language lists them, the last day of the month, every N minutes, hours or days, a cron schedule as written. */
export function repeatText(s: Schedule, t: T, locale: Locale): string {
  const days = s.weekdays?.length ? s.weekdays : [s.weekday ?? 0]
  const weekday = new Intl.ListFormat(TAG[locale] ?? locale, { type: 'conjunction' }).format(days.map((d) => weekdayName(d, locale)))
  if (s.repeat === 'interval') {
    const { n, unit } = intervalUnit(s.everyMinutes ?? 0)
    return t(`schedules.repeat.interval.${unit}` as MessageKey, { n: String(n), time: s.time, date: onceDate(s.date, locale) })
  }
  if (s.repeat === 'cron') return t('schedules.repeat.cron', { cron: s.cron ?? '' })
  if (s.repeat === 'monthly' && s.day === 'last') return t('schedules.repeat.monthlyLast', { time: s.time })
  return t(`schedules.repeat.${s.repeat}` as MessageKey, { time: s.time, date: onceDate(s.date, locale), day: String(s.day ?? ''), weekday })
}

/** A task's repeat as the reader's clock shows it (audit 2026-12-02 A3: the card and the list said the team's 11:00
 * where the answer and the created card said 9:00 for a reader in Jakarta): the repeat in the reader's zone, and
 * `note`, the team's time when the clocks differ. If the conversion isn't exact, the text keeps the team's
 * schedule and the note names its zone. Without both zones, show the repeat as stored. Use the offsets at
 * the next run to account for daylight saving changes, or today's offsets if there is no next run. */
export function zonedRepeat(s: Schedule, t: T, locale: Locale, teamZone: string | null | undefined, viewerZone: string | null | undefined): { text: string; note: string; exact: boolean } {
  if (!teamZone) return { text: repeatText(s, t, locale), note: '', exact: true }
  const z = timingInZone(s, teamZone, viewerZone, s.nextRunAt ? new Date(s.nextRunAt) : new Date())
  return { text: repeatText(z.timing, t, locale), note: teamTimeNote(z, teamZone, locale), exact: z.exact }
}

/** Under a form's time field, which edits the team's clock (the time a task is stored and run in): the same time on
 * the reader's clock ("Monday 09:00", the day named in full as the repeat says it), or null when the two zones show the same time. Forms keep the team's clock because a
 * monthly day near a month's edge cannot always be said on the reader's (shared/src/schedule-zone.ts `exact`). */
export function readerTime(time: string, weekday: number | null, teamZone: string | null | undefined, viewerZone: string | null | undefined, locale: Locale): string | null {
  if (!teamZone || !/^\d{1,2}:\d{2}$/.test(time)) return null
  const z = timingInZone({ repeat: weekday === null ? 'daily' : 'weekly', time, weekdays: weekday === null ? null : [weekday] }, teamZone, viewerZone)
  if (!z.shifted || !z.exact) return null
  const day = weekday === null ? '' : `${new Intl.DateTimeFormat(TAG[locale] ?? locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2026, 0, 4 + (z.timing.weekdays?.[0] ?? 0))))} `
  return `${day}${z.timing.time}`
}

/** on · paused · waiting for its owner's check ("다시 확인") · a one-time task that ran or whose time passed */
export type ScheduleState = 'on' | 'paused' | 'review' | 'completed' | 'expired'
export function scheduleState(s: Schedule): ScheduleState {
  if (s.enabled) return 'on'
  if (s.resumeBlockedReason) return s.resumeBlockedReason
  return s.needsReview ? 'review' : 'paused'
}
const STATE_KEY: Record<Exclude<ScheduleState, 'on'>, MessageKey> = { paused: 'schedules.paused', review: 'schedules.reviewBadge', completed: 'schedules.completed', expired: 'schedules.expired' }
/** The short word for a state that is not "on" ("Paused"); empty for a task that is on. */
export const stateLabel = (s: Schedule, t: T) => {
  const state = scheduleState(s)
  return state === 'on' ? '' : t(STATE_KEY[state])
}

/** The last run's result in words ("Last run failed"); empty before the first run. A list card shows it beside its
 *  dot, because the dot's colour alone says nothing on a phone (no hover) and every failure is the same red. */
export const outcomeLabel = (s: Schedule, t: T) => (!s.lastOutcome ? ''
  // a project that is still there, only for its members now: not "Project gone" (QA TC-360)
  : s.lastOutcome === 'project_gone' && s.lastMembersOnly ? t('scheduleTemplates.outcome.members_only')
  // a template each member signs in to: a sign-in, not a key (QA TC-3052)
  : s.lastOutcome === 'needs_key' && s.lastNeed?.signIn ? t('scheduleTemplates.outcome.needs_signIn')
  : t(`scheduleTemplates.outcome.${s.lastOutcome}` as MessageKey))

const RUN_STATE: Partial<Record<NonNullable<Schedule['lastOutcome']>, MessageKey>> = {
  done: 'scheduled.run.done', problems: 'scheduled.run.problems', error: 'scheduled.run.error', stopped: 'scheduled.run.stopped', interrupted: 'scheduled.run.interrupted',
}
/** The last run under the task page's "Last run" heading, without saying "last run" again: "Running" while a run is
 *  queued or running, "Succeeded", "Failed"…; an occurrence that did not run says why ("Usage limit prevented the
 *  run"); empty before the first run (or from an older server, which says neither). */
export const runStateLabel = (s: Schedule, t: T) => {
  if (s.running) return t('scheduled.run.running')
  if (!s.lastOutcome) return ''
  const key = RUN_STATE[s.lastOutcome]
  return key ? t(key) : outcomeLabel(s, t)
}

/** Why the last run did not succeed, in plain words, with the next step ("…then use Run now to try again"); empty for a
 *  success or before the first run. The API gives only the outcome code, not the error text, so this explains the code. */
export const outcomeReason = (s: Schedule, t: T) =>
  // a run that needed the owner's own key for an admin's template names it ("…your own key for Demo Wiki…")
  // (a template each member signs in to: "Sign in to Wiki with your own account…", QA TC-3052)
  s.lastOutcome === 'needs_key' ? t(s.lastNeed?.signIn ? 'scheduled.reason.needs_signInNamed' : 'scheduled.reason.needs_keyNamed', { name: s.lastNeed?.name ?? '' })
    : s.lastOutcome === 'project_gone' && s.lastMembersOnly ? t('scheduled.reason.members_only')
    : s.lastOutcome && s.lastOutcome !== 'done' ? t(`scheduled.reason.${s.lastOutcome}` as MessageKey) : ''

/** A run of the task page's "Runs" list in words: its state ("Succeeded", "Running", "Not run") and, for one that did
 *  not succeed, why in one short line (a failed run's own error line when the server has one). */
export const runLabel = (r: ScheduleRun, t: T) =>
  r.status === 'running' ? t('scheduled.run.running')
    : r.status in RUN_STATE ? t(RUN_STATE[r.status as keyof typeof RUN_STATE]!)
    : t('scheduled.run.skipped')
export const runReason = (r: ScheduleRun, t: T, o: { membersOnly?: boolean } = {}) => {
  // the label already says it ("Failed", "Stopped"): a reason only where it adds something
  if (r.status === 'running' || r.status === 'done' || r.status === 'stopped') return ''
  if (r.status === 'error') return r.error ?? ''
  if (r.status === 'needs_key') return r.needName ? t(r.needSignIn ? 'scheduled.runReason.needs_signInNamed' : 'scheduled.runReason.needs_keyNamed', { name: r.needName }) : t('scheduled.runReason.needs_key')
  if (r.status === 'project_gone' && o.membersOnly) return t('scheduled.runReason.members_only')
  return t(`scheduled.runReason.${r.status}` as MessageKey)
}
/** The dot's tone of a run (a success is green, problems amber, the rest red); null while it runs. */
export const runTone = (r: ScheduleRun): Tone | 'ok' | null =>
  r.status === 'running' ? null : r.status === 'done' ? 'ok' : outcomeTone(r.status)

/** A task's last run as one row (a server without the run history): what the Schedule itself says of it. */
export function lastRunOf(s: Schedule): ScheduleRun | null {
  const status = s.running ? 'running' as const : s.lastOutcome
  if (!status) return null
  // while one runs, the time the Schedule has is the run before it's
  return { id: `last-${s.id}`, status, startedAt: s.running ? '' : s.lastOutcomeAt ?? s.lastRunAt ?? '', endedAt: null, chatId: s.lastChatId, error: null, needName: s.lastNeed?.name ?? null }
}

/** The card's dim line, like Claude's: "Paused · Weekdays (Mon–Fri) at 09:00". The last result has its own line under
 *  it (outcomeLabel), so a long repeat never cuts it off. */
export const cardLine = (s: Schedule, t: T, locale: Locale, zones?: { team: string | null | undefined; viewer: string | null | undefined }) => {
  const repeat = zonedRepeat(s, t, locale, zones?.team, zones?.viewer)
  const when = repeat.exact ? repeat.text : `${repeat.text} (${repeat.note})`
  return { text: [stateLabel(s, t), when].filter(Boolean).join(' · '), exact: repeat.exact }
}

/** A team path in words for the viewer ("전사 공유 › 주간보고", "내 폴더 › reports": lib/teamPlace.ts useTeamPlace). */
type Place = (path: string) => string

/** What it does: a task's instruction, a template's folders in place words ("전사 공유 → 내 폴더 › reports"; its prompt is
 *  the server's own, never shown). */
export const schedulePreview = (s: Schedule, place: Place) => (s.templateId ? `${s.sourcePath ? place(s.sourcePath) : ''} → ${s.outputPath ? place(s.outputPath) : ''}` : s.prompt)

/** A place whose content may go into a task's save folder, in words ("내 폴더", "#영업 대화", "부서 › marketing"). */
export const sourceName = (x: NonNullable<Schedule['saveSources']>[number], t: T, place: Place) =>
  x.kind === 'mine' ? t('scheduled.sourceMineFiles') : x.kind === 'root' ? t('scheduled.sourceRoot') : x.kind === 'room' ? t('scheduled.sourceRoom', { name: x.name ?? '?' }) : x.name ? place(x.name) : '?'

/** The list card's save line, the shape of a template's folders line: "저장: 전사 공유 › 주간보고", or "저장 폴더를 다시
 *  확인해 주세요" when its permission lapsed (server/src/chat/schedule-scope.ts); '' for a task without a save folder. */
export const saveLine = (s: Schedule, t: T, place: Place) => (!s.saveFolder ? '' : s.saveLapsed ? t('scheduled.saveLapsed') : t('scheduled.saveLine', { folder: place(s.saveFolder) }))

/** how long after a task's due time the page looks for its run (the server starts runs at a tick every 30 s), and how
 * long it keeps looking for a run that is due and not started (the server may be busy or catching up) */
export const RUN_AT_DUE = 10_000
const DUE_LOOK = 3 * 60_000
/** When to read the list again for a run at its time: the next time a task is due (or retried), plus RUN_AT_DUE; for a
 * task due a moment ago whose run has not started yet, RUN_AT_DUE from now. null: nothing is due. */
export function nextDueRead(items: readonly Schedule[] | null, now: number): number | null {
  let best: number | null = null
  for (const x of items ?? []) {
    if (x.running) continue
    for (const iso of [x.enabled ? x.nextRunAt : null, x.retryAt ?? null]) {
      const due = iso ? Date.parse(iso) : NaN
      if (!Number.isFinite(due) || due < now - DUE_LOOK) continue
      const wait = Math.max(due - now, 0) + RUN_AT_DUE
      if (best === null || wait < best) best = wait
    }
  }
  // setTimeout takes at most 2^31-1 ms (about 24 days)
  return best === null ? null : Math.min(best, 2 ** 31 - 1)
}
