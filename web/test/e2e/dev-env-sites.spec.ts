// Dev environment sites (docs/DECISIONS.md "Dev environment: sites a person allows", docs/decisions/
// 20261207-devenv-net-one-card.md): the chat's ONE site card when a command needs sites that are not allowed (allow all
// sites / allow only these sites / don't allow; this answer only when the team's Always switch is off), and Settings >
// sites: the person's own list with Remove, and her Full internet switch, which asks first with the warning. With the
// team's No network the section says so and shows nothing to allow. A server without the srt runner has no section.
// DEV_ENV_SHOTS=<folder> saves screenshots of each step there.
import AxeBuilder from '@axe-core/playwright'
import path from 'node:path'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset as resetTo, signIn, watchConsole } from './helpers'

const shot = async (page: Page, name: string) => {
  const dir = process.env.DEV_ENV_SHOTS
  // after the switch's and the dialog's transitions
  if (dir) { await page.waitForTimeout(400); await page.screenshot({ path: path.join(dir, `${name}.png`) }) }
}
const noSerious = async (page: Page, sel: string) => {
  const axe = await new AxeBuilder({ page }).include(sel).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
  expect(axe.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id)).toEqual([])
}

for (const lang of ['en', 'ko'] as const) {
  test.describe(lang, () => {
    const en = lang === 'en'
    const tag = lang
    const reset = (page: Page) => resetTo(page, en ? { teamLocale: 'en', usersFollowTeam: true } : {})

    test('one card for a command blocked on several sites: "Allow all sites" turns on the command internet', async ({ page }) => {
      await reset(page)
      const errors = watchConsole(page)
      await page.request.post('/__test/dev-env', { data: {} })
      await signIn(page)
      await page.getByTestId('composer-input').fill('devenvsite ask')
      await page.getByTestId('send').click()
      const card = page.getByTestId('dev-env-site-card')
      await expect(card).toHaveCount(1)
      await expect(card.getByTestId('dev-env-site-hosts')).toContainText('www.reddit.com')
      await expect(card.getByTestId('dev-env-site-hosts')).toContainText('api.github.com')
      await expect(card.getByTestId('dev-env-site-command')).toContainText('last30days.py')
      if (en) {
        await expect(card).toContainText('An AI command tried to reach 5 sites')
        await expect(card.getByTestId('dev-env-site-more')).toHaveText('and 2 more, which open only with all sites allowed')
        await expect(card.getByTestId('dev-env-site-body')).toContainText('can send files you can read')
        await expect(card.getByTestId('dev-env-site-all')).toHaveText('Allow all sites')
        await expect(card.getByTestId('dev-env-site-always')).toHaveText('Allow only these sites')
        await expect(card.getByTestId('dev-env-site-deny')).toHaveText("Don't allow")
        await expect(card.getByTestId('dev-env-site-keeps')).toHaveText('With "Allow only these sites" the sites stay on your list until you remove them.')
      } else {
        await expect(card.getByTestId('dev-env-site-keeps')).toHaveText('"이 사이트들만 허용"을 고르면 사이트가 내 목록에 계속 남아요.')
        await expect(card).toContainText('AI 명령이 사이트 5곳에 접속하려고 했어요')
        await expect(card.getByTestId('dev-env-site-all')).toHaveText('모든 사이트 허용')
        await expect(card.getByTestId('dev-env-site-always')).toHaveText('이 사이트들만 허용')
        await expect(card.getByTestId('dev-env-site-deny')).toHaveText('허용 안 함')
      }
      // three buttons, "this answer only" is not one of them while the team's Always switch is on
      await expect(card.getByTestId('dev-env-site-once')).toHaveCount(0)
      await noSerious(page, '[data-testid="dev-env-site-card"]')
      await card.scrollIntoViewIfNeeded()
      await shot(page, `${tag}-1-chat-card`)
      const answer = page.waitForRequest((r) => r.url().includes('/answer') && r.method() === 'POST')
      await card.getByTestId('dev-env-site-all').click()
      expect((await answer).postDataJSON()).toMatchObject({ kind: 'dev_env_site', decision: 'all' })
      await expect(card).toHaveCount(0)

      await page.goto('/settings/dev-env-sites')
      const s = page.getByTestId('dev-env-sites')
      await expect(s.getByTestId('dev-env-full-switch')).toBeChecked()
      await expect(s.getByTestId('dev-env-full-on')).toBeVisible()
      if (en) await expect(s.getByTestId('dev-env-full')).toContainText('AI command internet: all sites')
      else await expect(s.getByTestId('dev-env-full')).toContainText('AI 명령의 인터넷: 모든 사이트')
      await noSerious(page, '[data-testid="dev-env-sites"]')
      await shot(page, `${tag}-2-settings-all-sites`)
      expect(realErrors(errors)).toEqual([])
    })

    test('one site: "Allow only this site" puts it on her own list', async ({ page }) => {
      await reset(page)
      await page.request.post('/__test/dev-env', { data: {} })
      await signIn(page)
      await page.getByTestId('composer-input').fill('devenvsiteone ask')
      await page.getByTestId('send').click()
      const card = page.getByTestId('dev-env-site-card')
      await expect(card).toContainText('api.openweathermap.org')
      await expect(card.getByTestId('dev-env-site-hosts')).toHaveCount(0)
      if (en) await expect(card).toContainText('An AI command tried to reach api.openweathermap.org')
      await expect(card.getByTestId('dev-env-site-always')).toHaveText(en ? 'Allow only this site' : '이 사이트만 허용')
      const answer = page.waitForRequest((r) => r.url().includes('/answer') && r.method() === 'POST')
      await card.getByTestId('dev-env-site-always').click()
      expect((await answer).postDataJSON()).toMatchObject({ kind: 'dev_env_site', decision: 'always' })
      await page.goto('/settings/dev-env-sites')
      const s = page.getByTestId('dev-env-sites')
      await expect(s.getByTestId('dev-env-site')).toHaveCount(1)
      await expect(s.getByTestId('dev-env-site')).toContainText('api.openweathermap.org')
      await expect(s.getByTestId('dev-env-full-switch')).not.toBeChecked()
    })

    test('the team does not allow all sites: the card and Settings say so', async ({ page }) => {
      await reset(page)
      await page.request.post('/__test/dev-env', { data: { fullTeamOff: true } })
      await signIn(page)
      await page.getByTestId('composer-input').fill('devenvsite ask')
      await page.getByTestId('send').click()
      const card = page.getByTestId('dev-env-site-card')
      await expect(card).toBeVisible()
      await expect(card.getByTestId('dev-env-site-all')).toHaveCount(0)
      await expect(card.getByTestId('dev-env-site-body')).toHaveText(en ? "Your team doesn't allow all sites. You can allow only these sites." : '팀에서 모든 사이트 허용을 막아 두었어요. 이 사이트들만 허용할 수 있어요.')
      // the hosts not listed: never "open with all sites" where that choice is not there
      await expect(card.getByTestId('dev-env-site-more')).toHaveText(en ? "and 2 more, which this card can't open" : '외 2곳은 이 카드로 열 수 없어요')
      await expect(card.getByTestId('dev-env-site-keeps')).toHaveCount(0)
      await card.scrollIntoViewIfNeeded()
      await shot(page, `${tag}-6-card-team-off`)
      await card.getByTestId('dev-env-site-deny').click()
      await expect(card).toHaveCount(0)
      await page.goto('/settings/dev-env-sites')
      const s = page.getByTestId('dev-env-sites')
      await expect(s.getByTestId('dev-env-full-switch')).toBeDisabled()
      await expect(s.getByTestId('dev-env-full')).toContainText(en ? "Your team doesn't allow all sites." : '팀에서 모든 사이트 허용을 막아 두었어요.')
    })

    test('the team\'s Always switch is off: "This answer only" and "Don\'t allow"', async ({ page }) => {
      await reset(page)
      await page.request.post('/__test/dev-env', { data: {} })
      await signIn(page)
      await page.getByTestId('composer-input').fill('devenvsitenoalways ask')
      await page.getByTestId('send').click()
      const card = page.getByTestId('dev-env-site-card')
      await expect(card.getByTestId('dev-env-site-once')).toHaveText(en ? 'This answer only' : '이번만 허용')
      await expect(card.getByTestId('dev-env-site-all')).toHaveCount(0)
      await expect(card.getByTestId('dev-env-site-always')).toHaveCount(0)
      const answer = page.waitForRequest((r) => r.url().includes('/answer') && r.method() === 'POST')
      await card.getByTestId('dev-env-site-once').click()
      expect((await answer).postDataJSON()).toMatchObject({ kind: 'dev_env_site', decision: 'once' })
    })

    test('Full internet asks first with the warning; Remove takes a site off', async ({ page }) => {
      await reset(page)
      await page.request.post('/__test/dev-env', { data: { sites: ['api.openweathermap.org', '*.example-cdn.net'] } })
      await signIn(page)
      await page.goto('/settings/dev-env-sites')
      const s = page.getByTestId('dev-env-sites')
      await expect(s.getByTestId('dev-env-site')).toHaveCount(2)
      // the switch asks first; Cancel leaves it off
      await s.locator('label', { has: page.getByTestId('dev-env-full-switch') }).click()
      const warning = page.getByTestId('dev-env-full-warning')
      await expect(warning).toBeVisible()
      if (en) await expect(warning).toContainText('The AI can send files you can read to any site.')
      await shot(page, `${tag}-3-full-internet-warning`)
      await page.getByRole('button', { name: en ? 'Cancel' : '취소' }).click()
      await expect(s.getByTestId('dev-env-full-switch')).not.toBeChecked()
      // the second time: turn on
      await s.locator('label', { has: page.getByTestId('dev-env-full-switch') }).click()
      const put = page.waitForRequest((r) => r.url().endsWith('/api/dev-env/full-internet') && r.method() === 'PUT')
      await page.getByRole('button', { name: en ? 'Turn on' : '켜기' }).click()
      expect((await put).postDataJSON()).toEqual({ on: true, acceptWarning: 1 })
      await expect(s.getByTestId('dev-env-full-switch')).toBeChecked()
      await expect(s.getByTestId('dev-env-full-on')).toBeVisible()
      await shot(page, `${tag}-4-full-internet-on`)
      // off needs no confirm
      const off = page.waitForRequest((r) => r.url().endsWith('/api/dev-env/full-internet') && r.method() === 'PUT')
      await s.locator('label', { has: page.getByTestId('dev-env-full-switch') }).click()
      expect((await off).postDataJSON()).toEqual({ on: false })
      await expect(s.getByTestId('dev-env-full-on')).toHaveCount(0)
      // Remove asks, then the site is gone
      await s.getByTestId('dev-env-site-remove').first().click()
      await page.getByRole('button', { name: en ? 'Remove' : '삭제', exact: true }).click()
      await expect(s.getByTestId('dev-env-site')).toHaveCount(1)
      await expect(s.getByTestId('dev-env-site')).toContainText('*.example-cdn.net')
    })

    test('No network: nothing to allow, no Full internet switch', async ({ page }) => {
      await reset(page)
      await page.request.post('/__test/dev-env', { data: { network: 'offline', sites: ['api.openweathermap.org'] } })
      await signIn(page)
      await page.goto('/settings/dev-env-sites')
      const s = page.getByTestId('dev-env-sites')
      await expect(s.getByTestId('dev-env-sites-no-network')).toBeVisible()
      await expect(s.getByTestId('dev-env-site')).toHaveCount(0)
      await expect(s.getByTestId('dev-env-full')).toHaveCount(0)
      await shot(page, `${tag}-5-no-network`)
    })
  })
}

test('a server without the srt dev environment has no section', async ({ page }) => {
  await resetTo(page)
  await signIn(page)
  await page.goto('/settings/profile')
  await expect(page.getByTestId('settings-dialog')).toBeVisible()
  await expect(page.locator('a[href="/settings/dev-env-sites"]')).toHaveCount(0)
})

// DEV_ENV_SHOTS=<folder>: the one site card and Settings at a phone's and a computer's width, light and dark (for the
// owner's review). Skipped otherwise.
for (const width of [390, 1440] as const) {
  for (const scheme of ['light', 'dark'] as const) {
    test(`shots: the site card and Settings at ${width} px, ${scheme}`, async ({ page }) => {
      test.skip(!process.env.DEV_ENV_SHOTS, 'screenshots only')
      await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
      await page.emulateMedia({ colorScheme: scheme })
      await resetTo(page)
      await page.request.post('/__test/dev-env', { data: {} })
      await signIn(page)
      await page.getByTestId('composer-input').fill('devenvsite ask')
      await page.getByTestId('send').click()
      const card = page.getByTestId('dev-env-site-card')
      await expect(card.getByTestId('dev-env-site-all')).toBeVisible()
      await card.scrollIntoViewIfNeeded()
      await shot(page, `w${width}-${scheme}-1-card`)
      await card.getByTestId('dev-env-site-all').click()
      await expect(card).toHaveCount(0)
      await page.goto('/settings/dev-env-sites')
      await expect(page.getByTestId('dev-env-full-switch')).toBeChecked()
      await shot(page, `w${width}-${scheme}-2-settings`)
      // the team's policy off: the card without "Allow all sites"
      await page.request.post('/__test/dev-env', { data: { fullTeamOff: true } })
      await page.goto('/')
      await page.getByTestId('composer-input').fill('devenvsite ask')
      await page.getByTestId('send').click()
      const off = page.getByTestId('dev-env-site-card')
      await expect(off.getByTestId('dev-env-site-body')).toBeVisible()
      await off.scrollIntoViewIfNeeded()
      await shot(page, `w${width}-${scheme}-3-card-team-off`)
    })
  }
}
