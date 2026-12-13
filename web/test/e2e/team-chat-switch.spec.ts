// The team chat switch (docs/decisions/20261213-team-chat-switch.md): the setup steps' invite step asks "팀원끼리 대화도
// Trina에서 할까요?" (ON by default, a press saves at once), and Admin › Team settings › 팀 대화 turns it off and on again;
// OFF takes 대화 off the rail (the phone's tabs) and an old /rooms link says the team does not use chat; ON brings it back.
// With SHOTS_DIR set, the question, the Admin row and the rail with it OFF are saved at 1440 and 390 px, light and dark.
import path from 'node:path'
import fs from 'node:fs'
import { expect, test, type Page } from '@playwright/test'
import { noSlack, realErrors, reset, signIn, watchConsole } from './helpers'
import { DICTS } from '../../src/i18n'

const t = DICTS.ko
const SHOTS = process.env.SHOTS_DIR

async function shots(page: Page, name: string, width: number) {
  if (!SHOTS) return
  fs.mkdirSync(SHOTS, { recursive: true })
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(150)
    await page.screenshot({ path: path.join(SHOTS, `${name}-${width}-${scheme}.png`) })
  }
  await page.emulateMedia({ colorScheme: 'light' })
}

/** the team setting as the mock server keeps it */
const teamChat = async (page: Page) => ((await (await page.request.get('/api/admin/settings')).json()) as { teamChat?: string }).teamChat ?? 'shown'

/** the 대화 place: the rail's item on a computer, the bottom tab on a phone */
const chatsPlace = (page: Page, phone: boolean) => page.getByTestId(phone ? 'tab-chats' : 'rail-chats')

for (const width of [1440, 390] as const) {
  const phone = width < 768
  test.describe(`${width} px`, () => {
    test.beforeEach(async ({ page }) => {
      await page.setViewportSize({ width, height: phone ? 844 : 900 })
    })

    test('the setup steps\' invite step asks once: ON by default, a press turns it off and on at once', async ({ page }) => {
      const errors = watchConsole(page)
      await reset(page)
      await signIn(page)
      await noSlack(page)
      await page.goto('/welcome')
      await page.getByTestId('welcome-profile').getByRole('button', { name: '나중에 하기' }).click()
      await page.getByTestId('skills-later').click()
      await expect(page.getByTestId('welcome-team-files')).toBeVisible()
      await page.getByTestId('welcome-later').click()
      // a computer has 팀 도구 before the invite (a phone walks past it)
      if (!phone) {
        await expect(page.getByTestId('welcome-tools')).toBeVisible()
        await page.getByTestId('welcome-later').click()
      }
      await expect(page.getByTestId('invite-step')).toBeVisible()
      const row = page.getByTestId('welcome-team-chat')
      await expect(row).toContainText(t['welcome.teamChat.question'])
      await expect(row).toContainText(t['welcome.teamChat.hint'])
      await expect(row).toHaveAttribute('data-on', 'true')
      await expect(row.getByRole('checkbox', { name: t['welcome.teamChat.question'] })).toBeChecked()
      expect(await teamChat(page)).toBe('shown')
      await row.scrollIntoViewIfNeeded()
      await shots(page, 'wizard-question', width)
      // off: saved at once
      await row.locator('label').last().click()
      await expect(row).toHaveAttribute('data-on', 'false')
      await expect.poll(() => teamChat(page)).toBe('hidden')
      await shots(page, 'wizard-question-off', width)
      // and on again
      await row.locator('label').last().click()
      await expect(row).toHaveAttribute('data-on', 'true')
      await expect.poll(() => teamChat(page)).toBe('shown')
      expect(realErrors(errors)).toEqual([])
    })

    test('Admin › Team settings › 팀 대화: off takes 대화 away (an old /rooms link says so), on brings it back', async ({ page }) => {
      const errors = watchConsole(page)
      await reset(page)
      await signIn(page)
      await page.goto(phone ? '/admin/settings/general' : '/admin/settings')
      const row = page.getByTestId('team-chat')
      await expect(row).toHaveAttribute('data-on', 'true')
      await expect(row).toContainText(t['teamSettings.teamChat'])
      await expect(row).toContainText(t['teamSettings.row.teamChatDesc'].slice(0, 20))
      // off, saved
      await row.locator('label').last().click()
      await expect(row).toHaveAttribute('data-on', 'false')
      await page.getByTestId('team-settings-savebar').getByRole('button', { name: t['common.save'] }).click()
      await expect.poll(() => teamChat(page)).toBe('hidden')
      await row.scrollIntoViewIfNeeded()
      await shots(page, 'admin-row-off', width)
      // the rail (the phone's tabs) has no 대화
      await page.goto('/')
      await expect(page.getByTestId(phone ? 'bottom-tabs' : 'rail')).toBeVisible()
      await expect(chatsPlace(page, phone)).toHaveCount(0)
      await shots(page, 'rail-off', width)
      // an old link to the rooms list
      await page.goto('/rooms')
      await expect(page.getByTestId('team-chat-off')).toContainText(t['rooms.teamChatOff'])
      await expect(page.getByTestId('rooms-new-message')).toHaveCount(0)
      await expect(page.getByTestId('topbar-new-dm')).toHaveCount(0)
      await shots(page, 'rooms-off', width)
      // on again: 대화 is back
      await page.goto(phone ? '/admin/settings/general' : '/admin/settings')
      await page.getByTestId('team-chat').locator('label').last().click()
      await expect(page.getByTestId('team-chat')).toHaveAttribute('data-on', 'true')
      await page.getByTestId('team-settings-savebar').getByRole('button', { name: t['common.save'] }).click()
      await expect.poll(() => teamChat(page)).toBe('shown')
      await page.goto('/')
      await expect(chatsPlace(page, phone)).toBeVisible()
      await shots(page, 'rail-on', width)
      expect(realErrors(errors)).toEqual([])
    })
  })
}
