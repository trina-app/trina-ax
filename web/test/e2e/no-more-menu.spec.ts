// No 더보기 (docs/decisions/20261210-remove-more-menu.md): the rail and the phone's tabs have no More; 스킬 is a row of
// Settings (나's list on a phone) that opens the Skills page; 예약 작업 is in the photo's menu (나's list on a phone); an
// old /more link opens Home; with the team's chat rooms hidden, a DM's notice in 알림 still opens the DM. With SHOTS_DIR
// set, the rail, the photo's menu and Settings' 스킬 row are saved at 1440 and 390 px, light and dark.
import fs from 'node:fs'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { reset, signIn } from './helpers'
import { openAccountMenu, openSettings, openTab, trinaRowLink } from './nav'
import { ROOM_ID, routeRoom } from './rooms-mock'
import { DICTS } from '../../src/i18n'

const t = DICTS.ko
const SHOTS = process.env.SHOTS_DIR
const MSG = '019a5f00-0000-7000-8000-00000000b001'
const BOB = { id: 'bob', name: 'Bob' }

async function start(page: Page, width: number) {
  await page.setViewportSize({ width, height: width < 768 ? 844 : 900 })
  await reset(page)
  await signIn(page)
}

/** the team hides its chat rooms (Me.team.teamChat), as the server says it */
async function roomsHidden(page: Page) {
  await page.route('**/api/me', async (route) => {
    const r = await route.fetch()
    const me = (await r.json()) as { team: Record<string, unknown> }
    await route.fulfill({ response: r, json: { ...me, team: { ...me.team, teamChat: 'hidden' } } })
  })
}

/** one unread DM from Bob in 알림 (GET /api/notifications), opening its room */
async function dmNotice(page: Page) {
  const at = new Date(Date.now() - 60_000).toISOString()
  const item = { id: '019a5f00-0000-7000-8000-00000000c001', eventType: 'room.dm', sourceId: MSG, code: 'room.dm', createdAt: at, readAt: null, chatId: null, link: 'room', outcome: null, room: { id: ROOM_ID, kind: 'dm', name: null, from: 'Bob', fromId: 'bob', message: MSG, count: 1, people: 1, at, reason: 'message', preview: '견적서 확인 부탁드려요' } }
  await page.route('**/api/notifications?*', (route) => route.fulfill({ json: { items: [item], nextCursor: null, unreadCount: 1, callsUnreadCount: 0, roomUnreadCount: 1, noticeUnreadCount: 1 } }))
  await page.route(/\/api\/notifications\/[^/]+\/read$/, (route) => route.fulfill({ json: { ...item, readAt: new Date().toISOString() } }))
}

for (const width of [1440, 390] as const) {
  const phone = width < 768
  test.describe(`${width} px`, () => {
    test('no 더보기 anywhere; an old /more link opens Home', async ({ page }) => {
      await start(page, width)
      if (phone) {
        await expect(page.getByTestId('bottom-tabs')).toBeVisible()
        await expect(page.getByTestId('tab-more')).toHaveCount(0)
        await expect(page.getByTestId('bottom-tabs')).not.toContainText('더보기')
      } else {
        const rail = page.getByTestId('rail')
        expect(await rail.getByRole('link').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))).toEqual(['rail-ai', 'rail-files', 'rail-projects', 'rail-chats', 'rail-activity'])
        await expect(rail).not.toContainText('더보기')
      }
      await page.goto('/more')
      await expect(page).toHaveURL(/\/$/)
      await expect(page.getByTestId('more-page')).toHaveCount(0)
    })

    test('스킬 is reached from Settings (나 on a phone) and opens the Skills page', async ({ page }) => {
      await start(page, width)
      const row = await trinaRowLink(page, 'skills')
      await expect(row).toContainText(t['settings.skills'])
      await row.click()
      await expect(page).toHaveURL(/\/skills$/)
      await expect(page.getByTestId('settings-dialog')).toHaveCount(0)
      // its old address in Settings opens the page too
      await page.goto('/settings/skills')
      await expect(page).toHaveURL(/\/skills$/)
    })

    test('예약 작업 is in the photo\'s menu (나 on a phone) and opens Scheduled', async ({ page }) => {
      await start(page, width)
      const row = await trinaRowLink(page, 'scheduled')
      await expect(row).toContainText(t['sidebar.scheduled'])
      if (!phone) {
        // in order: my status, 예약 작업, Settings
        const ids = await page.getByTestId('account-dropdown').getByRole('menuitem').evaluateAll((els) => els.map((e) => e.getAttribute('data-testid')))
        expect(ids.slice(0, 3)).toEqual(['account-status', 'account-scheduled', 'account-settings'])
      }
      await row.click()
      await expect(page).toHaveURL(/\/scheduled$/)
      await expect(page.getByRole('heading', { level: 1 })).toHaveText(t['sidebar.scheduled'])
    })

    test('the team hides its chat rooms: no 대화방 entry, and a DM\'s notice in 알림 opens the DM', async ({ page }) => {
      await dmNotice(page)
      await routeRoom(page, { kind: 'dm', members: [BOB], messages: [{ id: MSG, author: BOB, body: '견적서 확인 부탁드려요' }] })
      await start(page, width)
      // (after the sign-in, which brings its own Me: the next GET /api/me says the rooms are hidden)
      await roomsHidden(page)
      await page.reload()
      if (phone) {
        await expect(page.getByTestId('tab-chats')).toHaveCount(0)
        await openTab(page, 'activity')
        await page.getByTestId('notification-item').filter({ hasText: '견적서' }).first().click()
      } else {
        await expect(page.getByTestId('rail-chats')).toHaveCount(0)
        await page.getByTestId('rail-activity').click()
        await page.getByTestId('activity-panel').getByTestId('activity-panel-row').filter({ hasText: '견적서' }).first().click()
      }
      await expect(page).toHaveURL(new RegExp(`/rooms/${ROOM_ID}`))
      await expect(page.getByText('견적서 확인 부탁드려요').last()).toBeVisible()
      // a computer: 알림 stays lit beside the DM (no 더보기 to light)
      if (!phone) await expect(page.getByTestId('rail-activity')).toHaveAttribute('aria-current', 'page')
    })
  })
}

// 알림's name fits the rail on one line in every language ("Notifications" broke into "Notificatio / ns": English says
// "Alerts"); the other places' names take two lines at most
test('알림 is one line at the rail\'s width in all six languages, every other name two at most', async ({ page }) => {
  for (const locale of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
    await page.setViewportSize({ width: 1440, height: 900 })
    await reset(page, { teamLocale: locale, usersFollowTeam: true })
    await signIn(page)
    await expect(page.getByTestId('rail-activity')).toContainText(DICTS[locale]['inbox.title'])
    const lines = await page.getByTestId('rail').getByTestId('rail-label').evaluateAll((els) => els.map((e) => ({ text: e.textContent, lines: Math.round(e.getBoundingClientRect().height / parseFloat(getComputedStyle(e).lineHeight)) })))
    // 알림 on one line; every name on two at most (ja "プロジェクト" takes two, whole: QA 2026-11-22 F15), never a word cut
    // inside (the label is as wide as its text needs)
    for (const l of lines) expect({ locale, text: l.text, ok: l.lines <= (l.text === DICTS[locale]['inbox.title'] ? 1 : 2) }).toEqual({ locale, text: l.text, ok: true })
    const cut = await page.getByTestId('rail').getByTestId('rail-label').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth + 1).map((e) => e.textContent))
    expect({ locale, cut }).toEqual({ locale, cut: [] })
    if (SHOTS) {
      fs.mkdirSync(SHOTS, { recursive: true })
      await page.getByTestId('rail').screenshot({ path: path.join(SHOTS, `rail-labels-${locale}.png`) })
    }
  }
})

// The screenshots the owner asked for (only with SHOTS_DIR): the rail, the photo's menu, Settings' 스킬 row
for (const width of [1440, 390] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`shots ${width} ${scheme}`, async ({ page }) => {
      test.skip(!SHOTS, 'SHOTS_DIR not set')
      fs.mkdirSync(SHOTS!, { recursive: true })
      const shot = (name: string) => page.screenshot({ path: path.join(SHOTS!, `${name}-${width}-${scheme}.png`) })
      await page.emulateMedia({ colorScheme: scheme })
      await start(page, width)
      await page.waitForTimeout(400)
      await shot('rail')
      if (width >= 768) {
        await openAccountMenu(page)
        await page.waitForTimeout(200)
        await shot('profile-menu')
        await page.keyboard.press('Escape')
        await openSettings(page)
        await expect(page.getByTestId('settings-link-skills')).toBeVisible()
      } else {
        await openTab(page, 'me')
        await expect(page.getByTestId('settings-scheduled')).toBeVisible()
        await shot('profile-menu')
        await page.getByTestId('settings-row-skills').scrollIntoViewIfNeeded()
      }
      await page.waitForTimeout(200)
      await shot('settings-skills')
    })
  }
}
