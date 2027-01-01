import { expect, test } from '@playwright/test'
import { reset, signIn } from './helpers'
import { activityRows } from './nav'
import { TOP_FOLDER_LABELS } from '@mycel/shared'
import { CSRF_HEADER, ERROR_MESSAGES, type Schedule } from '@mycel/shared/api'
import { ko } from '../../src/i18n/ko'
import { en } from '../../src/i18n/en'
import { id } from '../../src/i18n/id'

test('templates stay dormant, select readable source/private output, and reuse the request after a lost response', async ({ page }) => {
  await reset(page)
  const requests: Record<string, unknown>[] = []
  await page.route('**/api/schedule-templates', async route => {
    if (route.request().method() === 'GET') return route.fulfill({ json: { items: [{ id: 'daily-file-index', version: 1, repeat: 'daily' }, { id: 'weekly-summary', version: 1, repeat: 'weekly' }], timeZone: 'Asia/Seoul' } })
    const body = route.request().postDataJSON(); requests.push(body)
    if (requests.length === 1) return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'Synthetic lost response' } } })
    return route.fulfill({ json: { id: 'template-fixture', title: 'Weekly', prompt: 'internal template prompt', repeat: 'weekly', time: body.time, weekday: body.weekday, day: null, date: null, projectId: null, enabled: true, nextRunAt: '2026-11-02T00:00:00Z', lastRunAt: null, lastChatId: null, templateId: body.templateId, templateVersion: 1, sourcePath: body.sourcePath, outputPath: body.outputPath, pendingDueAt: null, retryAt: null, lastOutcome: null } })
  })
  await page.route('**/api/files/tree*', route => {
    const path = new URL(route.request().url()).searchParams.get('path') ?? ''
    return route.fulfill({ json: { path, access: path ? 'read' : 'none', entries: path ? [] : [{ path: 'shared', name: 'shared', type: 'folder', size: null, mime: null, mtime: '2026-10-01T00:00:00Z', access: 'read' }], nextCursor: null } })
  })
  await signIn(page)
  await page.goto('/scheduled')
  await expect(page.getByTestId('scheduled-empty')).toBeVisible()
  await page.getByTestId('new-task').click()
  await page.getByTestId('new-task-template').click()
  const form = page.getByTestId('schedule-templates')
  await expect(form.getByTestId('template-create')).toBeDisabled()
  expect(requests).toHaveLength(0)
  await form.getByTestId('template-kind').selectOption('weekly-summary')
  await form.getByTestId('template-source').click()
  await expect(page.getByTestId('folder-pick')).toBeDisabled()
  await page.getByRole('dialog').getByRole('button', { name: '전사 공유' }).click()
  await page.getByTestId('folder-pick').click()
  await form.getByTestId('template-time').fill('08:30')
  await form.getByTestId('template-weekday').selectOption('1')
  await form.getByTestId('template-create').click()
  await expect(form.getByTestId('template-create')).toBeEnabled()
  await form.getByTestId('template-create').click()
  // created: the dialog closes and the task is in the list
  await expect(page.getByText('예약 작업을 만들었어요.')).toBeVisible()
  await expect(form).toHaveCount(0)
  expect(requests).toHaveLength(2)
  expect(requests[0]).toEqual(requests[1])
  expect(requests[1]).toMatchObject({ templateId: 'weekly-summary', sourcePath: 'shared', time: '08:30', weekday: 1, outputPath: 'users/olga/reports' })
  await expect(page.getByTestId('schedule-list')).toContainText('전사 공유 → 내 파일 › reports')
  await expect(page.getByTestId('schedule-list')).not.toContainText('internal template prompt')
})

test('inbox shows generic events, persists preferences and marks items read without requesting OS permission', async ({ page }) => {
  await reset(page)
  // the page's list, each notice with its own 읽음 표시, is a phone's (/activity); on a computer the notices are 활동's
  // panel beside the rail and one opens by itself (nav rail #673, components/panels/ActivityPanel.tsx)
  await page.setViewportSize({ width: 390, height: 844 })
  let prefs = { scheduleSuccess: true, scheduleFailure: true, connectionReconnect: true, skillSuggestions: true }
  let readAt: string | null = null, reads = 0, preferenceUpdates = 0
  await page.addInitScript(() => {
    ;(window as unknown as { permissionCalls: number }).permissionCalls = 0
    Notification.requestPermission = async () => { (window as unknown as { permissionCalls: number }).permissionCalls++; return 'denied' }
  })
  const item = () => ({ id: 'notification-fixture', eventType: 'schedule.success', sourceId: 'opaque-occurrence', code: 'schedule.success', createdAt: '2026-10-27T01:00:00Z', readAt, chatId: null, link: null })
  await page.route('**/api/notification-preferences', async route => {
    if (route.request().method() === 'PATCH') { preferenceUpdates++; prefs = { ...prefs, ...route.request().postDataJSON() } }
    return route.fulfill({ json: prefs })
  })
  await page.route('**/api/notifications?*', route => route.fulfill({ json: { items: [item()], nextCursor: null, unreadCount: readAt ? 0 : 1 } }))
  await page.route('**/api/notifications/*/read', route => { reads++; readAt = '2026-10-27T01:10:00Z'; return route.fulfill({ json: item() }) })
  await signIn(page)
  // the notices are on Activity; the switches stay in Settings › Notifications
  await page.goto('/activity')
  const feed = page.getByTestId('activity')
  // a scheduled run is Trina's answer to my ask: 나를 부른 것 has its dot
  await expect(feed.getByTestId('activity-tab-calls-unread')).toBeAttached()
  await expect(feed.getByTestId('notification-item')).toContainText('예약 작업이 완료됐어요')
  // the item's own button (the header's 모두 읽음 표시, TC-457, is a second button with these words)
  await feed.getByTestId('notification-item').getByRole('button', { name: '읽음 표시' }).click()
  await expect(feed.getByRole('button', { name: '읽음 표시' })).toHaveCount(0)
  await expect(feed.getByTestId('activity-tab-calls-unread')).toHaveCount(0)
  expect(reads).toBe(1)
  await page.goto('/settings/notifications')
  const pane = page.getByTestId('notifications')
  // a switch now (ui.tsx Switch): its track sits over the hidden checkbox, which is what a person clicks
  await pane.getByTestId('notification-pref-scheduleSuccess').uncheck({ force: true })
  await expect(pane.getByTestId('notification-pref-scheduleSuccess')).not.toBeChecked()
  expect(preferenceUpdates).toBe(1)
  await page.reload()
  await expect(pane.getByTestId('notification-pref-scheduleSuccess')).not.toBeChecked()
  expect(await page.evaluate(() => (window as unknown as { permissionCalls: number }).permissionCalls)).toBe(0)
})

test('access revocation drops an inbox chat link; changing locale during a save does not leave preferences disabled', async ({ page }) => {
  await reset(page)
  // the page's list, each notice with its own 읽음 표시, is a phone's (/activity); on a computer the notices are 활동's
  // panel beside the rail and one opens by itself (nav rail #673, components/panels/ActivityPanel.tsx)
  await page.setViewportSize({ width: 390, height: 844 })
  let allowed = true, changed = false, release!: () => void, received!: () => void
  const held = new Promise<void>(resolve => { release = resolve }), started = new Promise<void>(resolve => { received = resolve })
  await page.route('**/api/notification-preferences', async route => {
    if (route.request().method() === 'PATCH') { received(); await held; changed = true }
    return route.fulfill({ json: { scheduleSuccess: !changed, scheduleFailure: true, connectionReconnect: true, skillSuggestions: true } })
  })
  await page.route('**/api/notifications?*', route => route.fulfill({ json: { items: [{ id: 'event-access', sourceId: 'opaque', eventType: 'schedule.success', code: 'schedule.success', createdAt: '2026-10-27T00:00:00Z', readAt: null, chatId: allowed ? 'private-result' : null, link: allowed ? 'chat' : null }], nextCursor: null, unreadCount: 1 } }))
  await signIn(page); await page.goto('/activity')
  const feed = page.getByTestId('activity')
  await expect(feed.locator('a[href="/c/private-result"]')).toBeVisible()
  allowed = false
  await page.request.post('/__test/revoke', { data: { path: 'shared' } })
  await expect(feed.locator('a[href="/c/private-result"]')).toHaveCount(0)
  await page.goto('/settings/notifications')
  const pane = page.getByTestId('notifications'), pref = pane.getByTestId('notification-pref-scheduleSuccess')
  await pref.uncheck({ force: true }); await started
  const result = await page.request.patch('/api/me', { headers: { [CSRF_HEADER]: '1' }, data: { locale: 'en' } })
  expect(result.ok()).toBeTruthy()
  await expect(pane.getByRole('heading', { name: 'Notifications', exact: true })).toBeVisible()
  release()
  await expect(pref).toBeEnabled(); await expect(pref).not.toBeChecked()
})

for (const timezoneId of ['Asia/Jakarta', 'UTC']) {
  test.describe(`schedule settings in a ${timezoneId} browser`, () => {
    test.use({ timezoneId })
    for (const [locale, dict] of [['ko', ko], ['en', en], ['id', id]] as const) {
      test(`team dates, terminal once states and deletion preserve the result chat (${locale})`, async ({ page }) => {
        await reset(page, { teamLocale: locale, usersFollowTeam: true })
        await page.clock.setFixedTime(new Date('2026-10-28T14:00:00Z'))
        await signIn(page)
        const created = await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title: 'Schedule result' } })
        expect(created.ok()).toBeTruthy()
        const chat = await created.json()
        const base: Schedule = { id: 'active', title: 'Active once', prompt: 'Scheduled task fixture', repeat: 'once', time: '00:09', date: '2026-10-29', weekday: null, day: null, projectId: null, enabled: true, nextRunAt: '2026-10-28T15:09:00Z', lastRunAt: null, lastChatId: null, resumeBlockedReason: null }
        let items: Schedule[] = [
          base,
          { ...base, id: 'deferred', title: 'Deferred once', nextRunAt: '2026-10-28T14:00:00Z', pendingDueAt: '2026-10-28T14:00:00Z', retryAt: '2026-10-28T15:10:00Z' },
          { ...base, id: 'completed', title: 'Completed once', enabled: false, nextRunAt: null, lastRunAt: '2026-10-28T13:00:00Z', lastChatId: chat.id, lastOutcome: 'done', resumeBlockedReason: 'completed' },
          { ...base, id: 'expired', title: 'Expired once', date: '2026-10-27', enabled: false, nextRunAt: null, resumeBlockedReason: 'expired' },
          { ...base, id: 'future', title: 'Future once', enabled: false, nextRunAt: null },
          { ...base, id: 'daily', title: 'Recurring task', repeat: 'daily', date: null, enabled: false, nextRunAt: null },
        ]
        const patches: string[] = [], deleted: string[] = []
        await page.route('**/api/schedules', route => route.fulfill({ json: { items, timeZone: 'Asia/Seoul' } }))
        await page.route('**/api/schedules/*', route => {
          const key = route.request().url().split('/').pop()!
          if (route.request().method() === 'DELETE') {
            deleted.push(key); items = items.filter(item => item.id !== key)
            return route.fulfill({ status: 204 })
          }
          patches.push(key)
          const item = items.find(item => item.id === key)!
          item.enabled = route.request().postDataJSON().enabled
          item.nextRunAt = item.enabled ? base.nextRunAt : null
          return route.fulfill({ json: item })
        })
        const open = async (id: string) => {
          await page.goto(`/scheduled/${id}`)
          return page.getByTestId('schedule-view')
        }
        // the list: every task as a card, the states in words, the team's time zone
        await page.goto('/scheduled')
        const list = page.getByTestId('schedule-list')
        await expect(list.getByTestId('schedule-item')).toHaveCount(6)
        await expect(list.getByTestId('schedule-item').filter({ hasText: 'Completed once' })).toContainText(dict['schedules.completed'])
        await expect(list.getByTestId('schedule-item').filter({ hasText: 'Future once' })).toContainText(dict['schedules.paused'])
        // the zone line: the times are the reader's (this browser's zone), the team runs on Seoul (audit 2026-12-02 A3)
        await expect(page.getByTestId('scheduled-tz')).toHaveText(dict['schedules.timeZoneYours'].replace('{tz}', timezoneId === 'UTC' ? 'UTC' : `${{ ko: '자카르타', en: 'Jakarta', id: 'Jakarta' }[locale]} (UTC+7)`).replace('{team}', `${{ ko: '서울', en: 'Seoul', id: 'Seoul' }[locale]} (UTC+9)`))
        // the next run on the reader's clock (this browser's zone), as everywhere else in the app
        const wall = await page.evaluate(({ locale }) => {
          const formatter = new Intl.DateTimeFormat({ ko: 'ko-KR', en: 'en-US', id: 'id-ID' }[locale], { dateStyle: 'medium', timeStyle: 'short' })
          return [formatter.format(new Date('2026-10-28T15:09:00Z')), formatter.format(new Date('2026-10-28T15:10:00Z'))]
        }, { locale })
        let view = await open('active')
        await expect(view.getByTestId('schedule-status')).toHaveText(dict['schedules.next'].replace('{time}', wall[0]!))
        view = await open('deferred')
        await expect(view.getByTestId('schedule-deferred')).toHaveText(dict['scheduleTemplates.deferred'].replace('{time}', wall[1]!))
        await expect(view.getByRole('switch', { name: dict['scheduled.switch'] })).toBeChecked()
        for (const [key, reason] of [['completed', 'completed'], ['expired', 'expired']] as const) {
          view = await open(key)
          // Run now is offered on a finished one-time task, so the hint points to it
          await expect(view.getByTestId('schedule-blocked-hint')).toHaveText(dict[`scheduled.${reason}RunHint`])
          await expect(view.getByTestId('schedule-status')).toHaveText(dict[`schedules.${reason}`])
          // visible but disabled, described by the reason (no silent no-op, no PATCH)
          const sw = view.getByRole('switch', { name: dict['scheduled.switch'] })
          await expect(sw).toBeDisabled()
          await expect(sw).toHaveAccessibleDescription(dict[`scheduled.${reason}RunHint`])
        }
        for (const key of ['future', 'daily']) {
          view = await open(key)
          const sw = view.getByRole('switch', { name: dict['scheduled.switch'] })
          await expect(sw).not.toBeChecked()
          await sw.click()
          await expect(sw).toBeChecked()
          await sw.click()
          await expect(sw).not.toBeChecked()
        }
        expect(patches).toEqual(['future', 'future', 'daily', 'daily'])
        view = await open('completed')
        await expect(view.getByTestId('schedule-run-link')).toHaveAttribute('href', `/c/${chat.id}`)
        await page.getByTestId('schedule-menu').click()
        await page.getByTestId('schedule-delete').click()
        await expect(page.getByRole('dialog')).toContainText(dict['schedules.deleteBody'].replace('{title}', 'Completed once'))
        await page.getByRole('dialog').getByRole('button', { name: dict['common.delete'], exact: true }).click()
        await expect(page).toHaveURL(/\/scheduled$/)
        await expect(page.getByTestId('schedule-item').filter({ hasText: 'Completed once' })).toHaveCount(0)
        expect(deleted).toEqual(['completed'])
        const kept = await page.request.get(`/api/chats/${chat.id}`)
        expect(kept.ok()).toBeTruthy()
        expect((await kept.json()).deletedAt).toBeNull()
        await page.goto(`/c/${chat.id}`)
        await expect(page.getByTestId('composer-input')).toBeVisible()
      })
    }
  })
}

for (const [locale, dict] of [['ko', ko], ['en', en], ['id', id]] as const) {
  test(`personal schedule limit differs from plan limits and follows the UI language (${locale})`, async ({ page }) => {
    await reset(page, { teamLocale: locale, usersFollowTeam: true })
    const requests: Record<string, unknown>[] = []
    let planLimit = false
    await page.route('**/api/schedule-templates', route => {
      if (route.request().method() === 'GET') return route.fulfill({ json: { items: [{ id: 'daily-file-index', version: 1, repeat: 'daily' }], timeZone: 'Asia/Seoul' } })
      requests.push(route.request().postDataJSON())
      return route.fulfill({ status: 409, json: { error: planLimit
        ? { code: 'plan_limit', message: ERROR_MESSAGES.plan_limit.en }
        : { code: 'conflict', message: en['scheduleTemplates.limit'].replace('{n}', '20'), params: { reason: 'schedule_limit', limit: 20 } } } })
    })
    await page.route('**/api/files/tree*', route => {
      const path = new URL(route.request().url()).searchParams.get('path') ?? ''
      return route.fulfill({ json: { path, access: path ? 'read' : 'none', entries: path ? [] : [{ path: 'shared', name: 'shared', type: 'folder', size: null, mime: null, mtime: '2026-10-01T00:00:00Z', access: 'read' }], nextCursor: null } })
    })
    await signIn(page)
    await page.goto('/scheduled')
    await page.getByTestId('new-task').click()
    await page.getByTestId('new-task-template').click()
    const form = page.getByTestId('schedule-templates')
    await form.getByTestId('template-source').click()
    // shared/ by its word in the UI language (docs/DECISIONS.md "Team folder basics")
    await page.getByRole('dialog').getByRole('button', { name: TOP_FOLDER_LABELS.shared[locale] }).click()
    await page.getByTestId('folder-pick').click()
    for (let i = 0; i < 2; i++) {
      await form.getByTestId('template-create').click()
      await expect(form.getByRole('alert')).toHaveText(dict['scheduleTemplates.limit'].replace('{n}', '20'))
      await expect(form).not.toContainText(ERROR_MESSAGES.plan_limit[locale])
    }
    expect(requests).toHaveLength(2)
    expect(requests[0]).toEqual(requests[1])

    const nextLocale = locale === 'en' ? 'id' : 'en', nextDict = nextLocale === 'en' ? en : id
    const changed = await page.request.patch('/api/me', { headers: { [CSRF_HEADER]: '1' }, data: { locale: nextLocale } })
    expect(changed.ok()).toBeTruthy()
    await expect(form.getByRole('alert')).toHaveText(nextDict['scheduleTemplates.limit'].replace('{n}', '20'))
    expect(requests).toHaveLength(2)

    const restored = await page.request.patch('/api/me', { headers: { [CSRF_HEADER]: '1' }, data: { locale } })
    expect(restored.ok()).toBeTruthy()
    await expect(form.getByRole('alert')).toHaveText(dict['scheduleTemplates.limit'].replace('{n}', '20'))
    planLimit = true
    await form.getByTestId('template-create').click()
    await expect(form.getByRole('alert')).toHaveText(ERROR_MESSAGES.plan_limit[locale])
    await expect(form).not.toContainText(dict['scheduleTemplates.limit'].replace('{n}', '20'))
    expect(requests).toHaveLength(3)
    expect(requests[2]).toEqual(requests[0])
  })
}

test('a scheduled run that needed a sign-in template asks the member to sign in with their own account, a key template keeps the key words (QA TC-3052)', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const at = new Date().toISOString()
  const skipped = (id: string, name: string, signIn: boolean) => ({ id, eventType: 'schedule.failure', code: 'schedule.failure', sourceId: `s-${id}`, createdAt: at, readAt: null, chatId: null, link: 'integrations', outcome: 'failed',
    needsKey: { templateId: `tpl-${id}`, name, ...(signIn ? { signIn: true } : {}) }, schedule: { title: `Weekly ${name}` } })
  await page.route('**/api/notifications?*', (r) => r.fulfill({ json: { unreadCount: 2, nextCursor: null, items: [skipped('n1', 'Wiki', true), skipped('n2', 'Tasks', false)] } }))
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto('/activity')
    // a computer: the 활동 panel's rows; a phone: the 활동 page, each notice its whole row
    const items = width < 1052 ? page.getByTestId('notification-item') : await activityRows(page)
    await expect(items.filter({ hasText: 'Scheduled task "Weekly Wiki" did not run: sign in to Wiki with your own account.' })).toBeVisible()
    await expect(items.filter({ hasText: 'Wiki' })).not.toContainText('key')
    await expect(items.filter({ hasText: 'Scheduled task "Weekly Tasks" did not run: it needs your own key for Tasks.' })).toBeVisible()
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/inbox-needs-signin-${width}.png` })
  }
})

test('the Scheduled page of a run held back by a sign-in template asks for a sign-in, never a key (QA TC-3052)', async ({ page }) => {
  await reset(page, { teamLocale: 'en', usersFollowTeam: true })
  await signIn(page)
  const at = new Date().toISOString()
  const task = { id: 'task-needs-signin', title: 'Weekly wiki', prompt: 'Summarise my Wiki', repeat: 'daily', time: '09:00', weekday: null, day: null, date: null, projectId: null, enabled: true, nextRunAt: at, lastRunAt: at, lastChatId: null, templateId: null, templateVersion: null, sourcePath: null, outputPath: null, pendingDueAt: null, retryAt: null, deferredCount: 0,
    lastOutcome: 'needs_key', lastOutcomeAt: at, lastNeed: { templateId: 'tpl-wiki', name: 'Wiki', signIn: true } }
  await page.route('**/api/schedules', (r) => r.request().method() === 'GET' ? r.fulfill({ json: { items: [task], timeZone: 'Asia/Seoul' } }) : r.fallback())
  await page.route(`**/api/schedules/${task.id}/runs*`, (r) => r.fulfill({ json: { items: [{ id: 'run-1', status: 'needs_key', startedAt: at, endedAt: null, chatId: null, error: null, needName: 'Wiki', needSignIn: true }], nextCursor: null } }))
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(`/scheduled/${task.id}`)
    await expect(page.getByTestId('schedule-outcome-reason')).toContainText('Needs you to sign in to Wiki')
    await expect(page.getByTestId('schedule-next-step')).toContainText('Sign in to Wiki with your own account in Settings › Connectors, then use Run now.')
    await expect(page.getByTestId('schedule-connect-template')).toHaveText('Sign in to Wiki')
    await expect(page.locator('main')).not.toContainText('your own key')
    if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/scheduled-needs-signin-${width}.png` })
  }
})

test.describe('team time on narrow schedule cards', () => {
  test.use({ timezoneId: 'UTC', viewport: { width: 640, height: 720 } })
  test('the time zone stays visible when the monthly repeat wraps', async ({ page }) => {
    await reset(page, { teamLocale: 'id', usersFollowTeam: true })
    await signIn(page)
    const item: Schedule = { id: 'monthly', title: 'Monthly notes', prompt: 'Summarize my notes', repeat: 'monthly', day: 29, time: '07:15', date: null, weekday: null, projectId: null, enabled: true, nextRunAt: '2027-03-28T22:15:00Z', lastRunAt: null, lastChatId: null, resumeBlockedReason: null }
    await page.route('**/api/schedules', route => route.fulfill({ json: { items: [item], timeZone: 'Asia/Seoul' } }))
    await page.goto('/scheduled')
    const repeat = page.getByTestId('schedule-item').getByText('07:15 (waktu Seoul)')
    await expect(repeat).toBeVisible()
    await expect.poll(() => repeat.evaluate(el => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true)
  })
})
