// Scheduled tasks (src/pages/Scheduled.tsx ScheduleView, src/lib/scheduleText.ts; QA B-W12-2, B-W26-3, CHAT-12, SCHED-03):
// a finished or expired one-time task keeps its switch, disabled and described by the reason (no silent no-op); the
// last run's result (succeeded / finished with problems / failed) is shown with the link to its chat; a task nobody
// confirmed has "Check again" instead of the switch and no run now; the card's line reads like Claude's.
import { describe, expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import type { Chat, Schedule, ScheduleRun } from '@mycel/shared/api'
import { translate, type MessageKey, type Params } from '../../src/i18n'
import { cardLine, nextDueRead, onceDate, outcomeLabel, outcomeReason, outcomeTone, RUN_AT_DUE, saveLine, schedulePreview, scheduleState } from '../../src/lib/scheduleText'
import { teamPlace } from '../../src/lib/teamPlace'
import { snippetAround, titleFirst } from '../../src/components/SearchDialog'
import { ScheduleView, type RunsState } from '../../src/pages/Scheduled'

const base: Schedule = { id: 'once-1', title: 'Team rule', prompt: 'Write today', repeat: 'once', time: '04:18', date: '2026-10-29', weekday: null, day: null,
  projectId: null, enabled: true, nextRunAt: '2026-10-28T19:18:00Z', lastRunAt: null, lastChatId: null, resumeBlockedReason: null }
const render = (s: Schedule) =>
  renderToStaticMarkup(<MemoryRouter><ScheduleView s={s} tz="Asia/Seoul" onToggle={() => {}} onRunNow={() => {}} onReview={() => {}} /></MemoryRouter>)
const toggle = (html: string) => /<button[^>]*data-testid="schedule-toggle"[^>]*>/.exec(html)?.[0] ?? ''
const decode = (s: string) => s.replace(/&#x27;/g, "'").replace(/&quot;/g, '"').replace(/&amp;/g, '&')
const t = (key: MessageKey, params?: Params) => translate('en', key, params)

describe('scheduled task page', () => {
  test('a completed one-time task: switch disabled and described by the reason, the result linked', () => {
    const html = decode(render({ ...base, enabled: false, nextRunAt: null, lastRunAt: '2026-10-28T19:18:15Z', lastChatId: 'chat-1', resumeBlockedReason: 'completed', lastOutcome: 'problems' }))
    const sw = toggle(html)
    expect(sw).toContain('role="switch"')
    expect(sw).toContain('aria-checked="false"')
    expect(sw).toContain('disabled=""')
    const described = /aria-describedby="([^"]+)"/.exec(sw)?.[1]
    expect(described).toBeTruthy()
    expect(html).toContain(`id="${described}"`)
    // Run now is offered, so the hint points to it, not to "create a new schedule"
    expect(html).toContain(t('scheduled.completedRunHint'))
    expect(html).not.toContain(t('schedules.completedHint'))
    expect(html).toContain(t('schedules.completed'))
    // the result: finished with problems, not "completed"
    expect(html).toContain(t('scheduleTemplates.outcome.problems'))
    expect(html).toContain('data-outcome="problems"')
    expect(html).toContain('href="/c/chat-1"')
  })

  test('without Run now, a completed task keeps the "create a new schedule" hint', () => {
    const s = { ...base, enabled: false, nextRunAt: null, resumeBlockedReason: 'completed' as const }
    const html = decode(renderToStaticMarkup(<MemoryRouter><ScheduleView s={s} tz="Asia/Seoul" onToggle={() => {}} /></MemoryRouter>))
    expect(html).toContain(t('schedules.completedHint'))
  })

  test('a failed last run: in the status line under the title, with the reason and a link to the result', () => {
    const html = decode(render({ ...base, repeat: 'daily', date: null, lastRunAt: '2026-10-28T19:18:15Z', lastChatId: 'chat-9', lastOutcome: 'error' }))
    expect(html).toContain('data-testid="schedule-status-outcome"')
    expect(html).toContain(t('scheduleTemplates.outcome.error'))
    expect(html).toContain(t('scheduled.reason.error'))
    expect(html).toContain(t('scheduled.runsTitle'))
    expect(html).toContain(t('scheduled.openRun'))
    expect(html).toContain('href="/c/chat-9"')
    // a success stays quiet: no outcome in the status line, no reason
    const ok = decode(render({ ...base, lastRunAt: '2026-10-28T19:18:15Z', lastOutcome: 'done' }))
    expect(ok).not.toContain('data-testid="schedule-status-outcome"')
    expect(ok).not.toContain('data-testid="schedule-outcome-reason"')
  })

  test('every failed outcome has a reason in every language', () => {
    for (const o of ['problems', 'error', 'stopped', 'interrupted', 'budget_exceeded', 'user_unavailable'] as const)
      for (const locale of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
        const r = outcomeReason({ ...base, lastOutcome: o }, (key, params) => translate(locale, key, params))
        expect(r).not.toBe(`scheduled.reason.${o}`)
        expect(r.length).toBeGreaterThan(0)
      }
    expect(outcomeReason({ ...base, lastOutcome: 'done' }, t)).toBe('')
  })

  test('a task paused for a project only its members use now says so, not "Project gone" (QA TC-360)', () => {
    const paused = { ...base, repeat: 'daily' as const, date: null, enabled: false, lastOutcome: 'project_gone' as const, lastMembersOnly: true }
    for (const locale of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const) {
      const tl = (key: MessageKey, params?: Params) => translate(locale, key, params)
      expect(outcomeLabel(paused, tl)).toBe(tl('scheduleTemplates.outcome.members_only'))
      expect(outcomeReason(paused, tl)).toBe(tl('scheduled.reason.members_only'))
      expect(outcomeLabel(paused, tl)).not.toBe(tl('scheduleTemplates.outcome.project_gone'))
    }
    const html = decode(render({ ...paused, lastRunAt: '2026-10-28T19:18:15Z' }))
    expect(html).toContain(t('scheduleTemplates.outcome.members_only'))
    expect(html).toContain(t('scheduled.reason.members_only'))
    expect(html).not.toContain(t('scheduleTemplates.outcome.project_gone'))
    // a project that is really gone (trashed) still says so
    const gone = { ...paused, lastMembersOnly: undefined }
    expect(outcomeLabel(gone, t)).toBe(t('scheduleTemplates.outcome.project_gone'))
    expect(outcomeReason(gone, t)).toBe(t('scheduled.reason.project_gone'))
  })

  test('search: the part of an instruction that matched, on one line', () => {
    expect(snippetAround('On Monday,\n  sum the weekly notes', 'weekly')).toBe('On Monday, sum the weekly notes')
    const long = `${'a'.repeat(60)} weekly ${'b'.repeat(80)}`
    const cut = snippetAround(long, 'weekly')
    expect(cut.startsWith('…')).toBe(true)
    expect(cut.endsWith('…')).toBe(true)
    expect(cut).toContain('weekly')
    expect(snippetAround('nothing here', 'weekly')).toBe('')
  })

  test('search: a chat with the text in its title comes before a newer one that has it only in its messages', () => {
    const chat = (id: string, title: string) => ({ id, title }) as Chat
    const found = [chat('new', 'Two attachments'), chat('named', 'Onboarding guide'), chat('old', 'Q3 notes'), chat('also', 'onboarding v2')]
    expect(titleFirst(found, 'onboarding').map((c) => c.id)).toEqual(['named', 'also', 'new', 'old'])
    expect(titleFirst(found, 'zzz').map((c) => c.id)).toEqual(['new', 'named', 'old', 'also'])
  })

  test('a paused recurring or future task, or one that is on, keeps a working switch', () => {
    for (const s of [{ ...base, enabled: false, nextRunAt: null }, { ...base, repeat: 'daily' as const, date: null, enabled: false, nextRunAt: null }, base]) {
      const sw = toggle(render(s))
      expect(sw).not.toContain('disabled=""')
      expect(sw).not.toContain('aria-describedby')
      expect(sw).toContain(`aria-checked="${s.enabled}"`)
    }
  })

  test('a task nobody confirmed: "Check again" instead of the switch, and no run now', () => {
    const html = decode(render({ ...base, repeat: 'daily', date: null, enabled: false, nextRunAt: null, needsReview: true }))
    expect(toggle(html)).toBe('')
    expect(html).toContain('data-testid="schedule-review"')
    expect(html).not.toContain('data-testid="schedule-run-now"')
    expect(html).toContain(t('schedules.reviewHint'))
  })

  test('the list card: a template\'s folders and the save folder in place words, never the disk path (QA after #651)', () => {
    const ko = (p: string) => teamPlace(p, 'ko', { me: 'qa-admin', nameOf: () => null })
    const tpl = { ...base, templateId: 'weekly-summary', sourcePath: 'shared', outputPath: 'users/qa-admin/reports' }
    expect(schedulePreview(tpl, ko)).toBe('전사 공유 → 내 폴더 › reports')
    expect(saveLine({ ...base, saveFolder: 'shared/주간보고' }, (k, v) => translate('ko', k, v), ko)).toBe('저장: 전사 공유 › 주간보고')
  })

  test('no runs yet says so; a template shows its folders, never its prompt', () => {
    expect(decode(render(base))).toContain(t('scheduled.noRuns'))
    // once each: the next run under the title, "no runs yet" under Runs; no details block of the same lines (QA after #651)
    const once = decode(render(base))
    const count = (x: string) => once.split(x).length - 1
    expect(count(t('scheduled.noRuns'))).toBe(1)
    expect(count(t('schedules.next', { time: '' }).trim())).toBe(1)
    expect(once).not.toContain('data-testid="schedule-details"')
    // a task that ran: when it last ran, in the details
    expect(decode(render({ ...base, lastRunAt: '2026-10-28T19:18:15Z', lastChatId: 'chat-1', lastOutcome: 'done' }))).toContain('data-testid="schedule-details"')
    const html = decode(render({ ...base, templateId: 'weekly-summary', prompt: 'internal template prompt', sourcePath: 'shared/notes', outputPath: 'users/olga/reports' }))
    // in place words, never the disk path (QA TC-8922)
    expect(html).toContain('Company-wide › notes')
    expect(html).toMatch(/My (folder|files) › reports/)
    expect(html).not.toContain('users/olga')
    expect(html).not.toContain('internal template prompt')
  })

  test('the card line: the state, then the repeat in words', () => {
    expect(cardLine({ ...base, repeat: 'weekdays', date: null, enabled: false, nextRunAt: null }, t, 'en').text).toBe(`${t('schedules.paused')} · ${t('schedules.repeat.weekdays', { time: '04:18' })}`)
    expect(cardLine({ ...base, repeat: 'daily', date: null }, t, 'en').text).toBe(t('schedules.repeat.daily', { time: '04:18' }))
    expect(scheduleState({ ...base, enabled: false, resumeBlockedReason: 'expired' })).toBe('expired')
  })

  test('the texts exist in every language', () => {
    for (const locale of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const)
      for (const key of ['schedules.completedHint', 'schedules.expiredHint', 'scheduleTemplates.outcome.problems', 'notifications.event.schedule.problems', 'sidebar.scheduled', 'scheduled.switch', 'scheduled.openRun', 'scheduled.emptyBody', 'scheduled.expiredRunHint', 'search.inInstruction', 'search.fileNamesFailed'] as const)
        expect(translate(locale, key)).not.toBe(key)
  })

  test('result tone: success quiet, problems a warning, failures an error', () => {
    expect(outcomeTone('done')).toBe('muted')
    expect(outcomeTone('problems')).toBe('warn')
    for (const o of ['error', 'stopped', 'interrupted', 'budget_exceeded', 'user_unavailable'] as const) expect(outcomeTone(o)).toBe('danger')
    expect(decode(render({ ...base, lastOutcome: 'done', lastChatId: 'c' }))).toContain(t('scheduled.run.done'))
  })

  // the "Runs" list: one heading, then a row per run (the history the page reads; without it, the one last run the
  // task itself knows)
  const history = (html: string) => /data-testid="schedule-history"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
  const count = (s: string, part: string) => s.split(part).length - 1
  const ago = (ms: number) => new Date(Date.now() - ms).toISOString()
  const run = (o: Partial<ScheduleRun>): ScheduleRun => ({ id: 'r', status: 'done', startedAt: ago(3600_000), endedAt: ago(3600_000 - 125_000), chatId: 'chat-r', error: null, ...o })
  const runs = (items: ScheduleRun[], more = false): RunsState => ({ items, more, busy: false, failed: false, onMore: () => {} })
  const withRuns = (s: Schedule, r: RunsState) =>
    decode(renderToStaticMarkup(<MemoryRouter><ScheduleView s={s} tz="Asia/Seoul" onToggle={() => {}} onRunNow={() => {}} runs={r} /></MemoryRouter>))
  const daily = { ...base, repeat: 'daily' as const, date: null }

  test('every run is a row, newest first: its time, its result and how long it took, linked to its chat', () => {
    const block = history(withRuns({ ...daily, lastOutcome: 'done', lastChatId: 'chat-1' }, runs([
      run({ id: 'a', chatId: 'chat-1' }),
      run({ id: 'b', status: 'error', chatId: 'chat-2', error: 'The AI could not answer just now.', endedAt: ago(3600_000 - 30_000) }),
      run({ id: 'c', status: 'problems', chatId: 'chat-3' }),
      run({ id: 'd', status: 'budget_exceeded', chatId: null, endedAt: null }),
    ], true)))
    expect(count(block, t('scheduled.runsTitle'))).toBe(1)
    expect(block.indexOf('href="/c/chat-1"')).toBeLessThan(block.indexOf('href="/c/chat-2"'))
    expect(block).toContain(`${t('scheduled.run.done')} · 2 min`)
    // a failed run: its own error line; problems and a skip: their short reason; a skip has no chat to open
    expect(block).toContain(`${t('scheduled.run.error')} · 30 sec<span data-testid="schedule-outcome-reason"> · The AI could not answer just now.</span>`)
    expect(block).toContain(t('scheduled.runReason.problems'))
    expect(block).toContain(`${t('scheduled.run.skipped')}<span data-testid="schedule-outcome-reason"> · ${t('scheduled.runReason.budget_exceeded')}</span>`)
    expect(count(block, 'data-testid="schedule-run-link"')).toBe(3)
    expect(count(block, 'data-testid="schedule-run"')).toBe(1)
    expect(count(block, `>${t('scheduled.openRun')}<`)).toBe(3)
    expect(block).toContain('data-testid="schedule-runs-more"')
    // the newest succeeded: no "what to do next" line
    expect(block).not.toContain('data-testid="schedule-next-step"')
  })

  test('a run on its way is the live first row, before the history has it', () => {
    const block = history(withRuns({ ...daily, lastChatId: 'chat-4', lastOutcome: 'error', running: true }, runs([run({ id: 'old', status: 'error', chatId: 'chat-0' })])))
    expect(block.indexOf('data-outcome="running"')).toBeLessThan(block.indexOf('data-outcome="error"'))
    expect(block).toContain(t('scheduled.run.running'))
    expect(block).toContain('href="/c/chat-4"')
    // the run before it is history: no next step for it while a new one runs
    expect(block).not.toContain('data-testid="schedule-next-step"')
  })

  test('the next step sits right under the newest run, and only when that run failed', () => {
    const failed = history(withRuns({ ...daily, lastOutcome: 'error', lastChatId: 'chat-1' }, runs([
      run({ id: 'a', status: 'error', chatId: 'chat-1' }), run({ id: 'b', chatId: 'chat-2' }),
    ], true)))
    const step = failed.indexOf('data-testid="schedule-next-step"')
    expect(step).toBeGreaterThan(failed.indexOf('href="/c/chat-1"'))
    expect(step).toBeLessThan(failed.indexOf('href="/c/chat-2"'))
    expect(failed).toContain(t('scheduled.reason.error'))
    // in line with the rows' dots: no inset of its own
    expect(failed).toMatch(/<button[^>]*class="mt-2 inline-flex[^"]*"[^>]*data-testid="schedule-runs-more"/)
    // finished with problems is not failed: no next step
    const problems = history(withRuns({ ...daily, lastOutcome: 'problems', lastChatId: 'chat-1' }, runs([run({ id: 'a', status: 'problems', chatId: 'chat-1' })])))
    expect(problems).not.toContain('data-testid="schedule-next-step"')
  })

  test('the newest failed: its next step once, under it; a key it needed links to connect it', () => {
    const block = history(withRuns({ ...daily, lastOutcome: 'needs_key', lastNeed: { templateId: 'tpl', name: 'Demo Wiki' } }, runs([run({ id: 'k', status: 'needs_key', chatId: null, needName: 'Demo Wiki', endedAt: null })])))
    expect(block).toContain(t('scheduled.runReason.needs_keyNamed', { name: 'Demo Wiki' }))
    expect(count(block, 'data-testid="schedule-next-step"')).toBe(1)
    expect(block).toContain(t('scheduled.reason.needs_keyNamed', { name: 'Demo Wiki' }))
    expect(block).toContain('data-testid="schedule-connect-template"')
  })

  test('a template each member signs in to asks for a sign-in, never "your own key"; a key template keeps the key words (QA TC-3052)', () => {
    const task = { ...daily, lastOutcome: 'needs_key' as const, lastNeed: { templateId: 'tpl', name: 'Demo Wiki', signIn: true as const } }
    const block = history(withRuns(task, runs([run({ id: 's', status: 'needs_key', chatId: null, needName: 'Demo Wiki', needSignIn: true, endedAt: null })])))
    expect(block).toContain(t('scheduled.runReason.needs_signInNamed', { name: 'Demo Wiki' }))
    expect(block).toContain(t('scheduled.reason.needs_signInNamed', { name: 'Demo Wiki' }))
    expect(block).toContain(t('connect.signIn', { name: 'Demo Wiki' }))
    expect(block).not.toMatch(/your own key/i)
    // a non-breaking hyphen: "sign‑in" never splits at a phone's width
    expect(outcomeLabel(task, t)).toBe('Needs your sign\u2011in')
    expect(outcomeReason(task, t)).toBe('Sign in to Demo Wiki with your own account in Settings › Connectors, then use Run now.')
    // a key template: as before
    const keyTask = { ...daily, lastOutcome: 'needs_key' as const, lastNeed: { templateId: 'tpl', name: 'Demo Wiki' } }
    expect(outcomeLabel(keyTask, t)).toBe(t('scheduleTemplates.outcome.needs_key'))
    expect(outcomeReason(keyTask, t)).toBe(t('scheduled.reason.needs_keyNamed', { name: 'Demo Wiki' }))
    for (const l of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const)
      for (const k of ['scheduleTemplates.outcome.needs_signIn', 'scheduled.reason.needs_signInNamed', 'scheduled.runReason.needs_signInNamed'] as const) expect(translate(l, k, { name: 'X' })).toBeTruthy()
  })

  test('without the history (an older server, a test): the one last run the task knows; none yet says so', () => {
    const block = history(decode(render({ ...daily, lastRunAt: ago(3 * 3600_000), lastChatId: 'chat-5', lastOutcome: 'error' })))
    expect(count(block, 'data-testid="schedule-run-link"')).toBe(1)
    expect(block).toContain('href="/c/chat-5"')
    // "Failed" says it; the next step says what to do
    expect(block).toContain(t('scheduled.run.error'))
    expect(block).toContain(t('scheduled.reason.error'))
    expect(history(decode(render(daily)))).toContain(t('scheduled.noRuns'))
  })

  test('a run at its time is looked for when it is due (no chat event names it before the list knows its chat)', () => {
    const now = Date.parse('2026-11-11T09:00:00Z')
    const at = (ms: number) => new Date(now + ms).toISOString()
    const daily = { ...base, repeat: 'daily' as const, date: null }
    // the next due time, plus a moment for the server's tick
    expect(nextDueRead([{ ...daily, nextRunAt: at(60_000) }, { ...daily, id: 'b', nextRunAt: at(3600_000) }], now)).toBe(60_000 + RUN_AT_DUE)
    // due a moment ago and not started yet: again shortly; long past, or paused, or already running: not looked for
    expect(nextDueRead([{ ...daily, nextRunAt: at(-30_000) }], now)).toBe(RUN_AT_DUE)
    expect(nextDueRead([{ ...daily, nextRunAt: at(-3600_000) }], now)).toBeNull()
    expect(nextDueRead([{ ...daily, enabled: false, nextRunAt: at(60_000) }], now)).toBeNull()
    expect(nextDueRead([{ ...daily, running: true, nextRunAt: at(60_000) }], now)).toBeNull()
    // a run retried after a full queue
    expect(nextDueRead([{ ...daily, nextRunAt: null, retryAt: at(5000) }], now)).toBe(5000 + RUN_AT_DUE)
    expect(nextDueRead(null, now)).toBeNull()
  })

  test('the block\'s words exist in every language', () => {
    for (const locale of ['en', 'ko', 'id', 'ja', 'es', 'zh'] as const)
      for (const key of ['scheduled.run.running', 'scheduled.run.done', 'scheduled.run.problems', 'scheduled.run.error', 'scheduled.run.stopped', 'scheduled.run.interrupted', 'scheduled.run.skipped', 'scheduled.runsTitle', 'scheduled.openRun', 'scheduled.runReason.problems', 'rooms.roomNotIn'] as const)
        expect(translate(locale, key)).not.toBe(key)
  })
})

test("a one-time task's day reads in the person's language, never shifted (QA TC-073)", () => {
  expect(onceDate('2026-10-29', 'en')).toBe('Oct 29, 2026')
  expect(onceDate('2026-01-01', 'en')).toBe('Jan 1, 2026')
  expect(onceDate('2026-10-29', 'ko')).toContain('2026')
  expect(onceDate('2026-10-29', 'ko')).toContain('29')
  expect(onceDate('2026-10-29', 'id')).toContain('Okt')
  // anything that is not a plain day stays as it is; none gives ''
  expect(onceDate('soon', 'en')).toBe('soon')
  expect(onceDate(null, 'en')).toBe('')
  const en = (key: MessageKey, params?: Params) => translate('en', key, params)
  expect(cardLine({ ...base }, en, 'en').text).toBe('Once on Oct 29, 2026 at 04:18')
})

// QA 12-04 NEW-A-5: the AI's line for the person (Schedule.summary, in their app language) under the task's name; an older
// task without one keeps its instruction as before
describe('a task\'s summary', () => {
  test('shown under the name when there is one; none for an older task', () => {
    const withLine = decode(render({ ...base, prompt: 'Reminder: it is Tuesday 10:00. Reply with a short, friendly reminder.', summary: '화요일마다 보드 확인을 알려 드려요' }))
    expect(withLine).toContain('data-testid="schedule-summary"')
    expect(withLine).toContain('화요일마다 보드 확인을 알려 드려요')
    expect(decode(render(base))).not.toContain('data-testid="schedule-summary"')
  })
})
