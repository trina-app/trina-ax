// The team invite link (onboarding stream E): an admin makes it on Admin › Members, copies the link and the
// ready-made message; someone opens it in another browser, the token leaves the address bar, they join with name,
// username and password (no second password field), and land on Home with the welcome card, never on the form of the
// skill the link names (docs/DECISIONS.md "A new member lands on Home"). A revoked link says to ask for a new one.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { realErrors, reset, signIn, watchConsole } from './helpers'
import { DICTS } from '../../src/i18n'
const ko = DICTS.ko

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

test('make the team link, copy the message, join with it, land on Home; a revoked link asks for a new one', async ({ page, browser }) => {
  const errors = watchConsole(page)
  await reset(page)
  expect((await page.request.post('/__test/skills', { data: { files: [{ path: 'skills/광고-문구.md', name: '광고 문구', description: '광고 문구 세 줄' }] } })).ok()).toBe(true)
  await signIn(page)
  await page.goto('/admin/members')
  // the team link is made in a popup from the header's "Team invite link" button
  await page.getByTestId('team-link-open').click()
  const card = page.getByRole('dialog').getByTestId('team-link-form')
  await expect(card).toBeVisible()
  await page.getByTestId('team-link-skill').selectOption('skills/광고-문구.md')
  await page.getByTestId('team-link-create').click()
  const url = ((await page.getByTestId('team-link-url').textContent()) ?? '').trim()
  expect(url).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/join#t=tl[0-9a-f]+$/)
  await expect(page.getByTestId('team-link-uses')).toHaveText('0/20명')
  await audit(page, 'members, the open team link')
  await page.getByRole('button', { name: '메시지 복사' }).click()
  const message = await page.evaluate(() => navigator.clipboard.readText())
  expect(message).toContain('Acme에 초대할게요.')
  expect(message).toContain("우리 팀용으로 '광고 문구' 스킬을 준비해 뒀어요.")
  expect(message.endsWith(url)).toBe(true)

  const other = await browser.newContext({ locale: 'ko-KR' })
  const p2 = await other.newPage()
  const requests: string[] = []
  p2.on('request', (r) => requests.push(r.url()))
  await p2.goto(url)
  await expect(p2.getByRole('heading', { name: /팀에 참여하기/ })).toBeVisible()
  // the token is out of the address bar, and no request carried it in its address
  await expect(p2).toHaveURL(/\/join$/)
  const token = url.split('#t=')[1]!
  await expect(p2.getByTestId('invite-password2')).toHaveCount(0)
  // the message names the skill; the join page does not
  await expect(p2.getByText('광고 문구')).toHaveCount(0)
  await audit(p2, 'the join page')
  await p2.getByTestId('invite-name').fill('New Person')
  await p2.getByTestId('invite-username').fill('newbie')
  await p2.getByTestId('invite-password').fill('another password 1')
  await p2.getByTestId('invite-password-show').click()
  await expect(p2.getByTestId('invite-password')).toHaveAttribute('type', 'text')
  await p2.getByTestId('invite-submit').click()
  // the page after joining (joined.spec.ts), then Home
  await p2.getByTestId('joined-browser').click()
  // Home: nothing opens by itself
  await expect(p2.getByTestId('composer-input')).toBeVisible()
  await expect(p2).toHaveURL(/\/$/)
  await expect(p2.getByTestId('skill-form')).toHaveCount(0)
  await expect(p2.getByRole('dialog')).toHaveCount(0)
  expect(requests.filter((r) => r.includes(token))).toEqual([])
  await other.close()

  // the admin sees the use; turning the link off makes it say so
  await page.reload()
  // the page lists the link with its uses; its popup has the details and "turn off"
  await expect(page.getByTestId('team-link-row')).toContainText('1/20명')
  await page.getByTestId('team-link-open').click()
  await expect(page.getByTestId('team-link-uses')).toHaveText('1/20명')
  await page.getByTestId('team-link-revoke').click()
  await page.getByRole('dialog').getByRole('button', { name: '링크 끄기' }).click()
  await expect(page.getByTestId('team-link-form')).toBeVisible()
  const late = await browser.newContext({ locale: 'ko-KR' })
  const p3 = await late.newPage()
  await p3.goto(url)
  await expect(p3.getByTestId('join-problem')).toHaveText('더 이상 쓰지 않는 초대 링크예요. 링크를 보낸 분께 새 링크를 부탁해 주세요.')
  await expect(p3.getByTestId('invite-submit')).toHaveCount(0)
  await late.close()
  expect(realErrors(errors)).toEqual([])
})

test('a join link on a weak connection: Try again, also after a refresh, then the form', async ({ page, browser }) => {
  await reset(page)
  await signIn(page)
  const made = await page.request.post('/api/admin/team-link', { headers: { [CSRF_HEADER]: '1' }, data: {} })
  expect(made.ok()).toBe(true)
  const { url } = ((await made.json()) as { link: { url: string } }).link
  const other = await browser.newContext({ locale: 'ko-KR' })
  const p2 = await other.newPage()
  // the link's details do not arrive (no connection)
  await p2.route('**/api/team-link/info', (r) => r.abort('internetdisconnected'))
  await p2.goto(url)
  await expect(p2.getByTestId('join-load-error')).toHaveText(DICTS.ko['error.network'])
  await expect(p2.getByTestId('join-problem')).toHaveCount(0)
  await expect(p2).toHaveURL(/\/join$/)
  // a refresh: the address has no token any more, yet the page still has the link
  await p2.reload()
  await expect(p2.getByTestId('join-retry')).toBeVisible()
  await p2.unroute('**/api/team-link/info')
  await p2.getByTestId('join-retry').click()
  await expect(p2.getByTestId('join-form')).toBeVisible()
  await other.close()
})

test('the team link row says which groups people join; an admin changes them on the same link (QA TC-458)', async ({ page }) => {
  const errors = watchConsole(page)
  await reset(page)
  await signIn(page)
  const h = { [CSRF_HEADER]: '1' }
  const leads = (await (await page.request.post('/api/admin/groups', { headers: h, data: { name: 'Leads' } })).json()) as { id: string }
  await page.request.post('/api/admin/groups', { headers: h, data: { name: 'Field' } })
  const made = await page.request.post('/api/admin/team-link', { headers: h, data: { groupIds: [leads.id] } })
  const { url } = ((await made.json()) as { link: { url: string } }).link
  await page.goto('/admin/members')
  const row = page.getByTestId('team-link-row')
  await expect(row).toContainText(ko['teamLink.joins'].replace('{groups}', 'Leads'))
  // the popup: "Change groups", the same checks, "Make a new group", the one line about people who joined
  await page.getByTestId('team-link-row').getByTestId('member-more').click()
  await page.getByTestId('team-link-row-open').click()
  const dialog = page.getByRole('dialog')
  await dialog.getByTestId('team-link-groups-change').click()
  const edit = dialog.getByTestId('team-link-groups-edit')
  await expect(edit).toContainText(ko['teamLink.groupsKeep'])
  await expect(edit.getByTestId('group-checks-new')).toHaveAttribute('href', '/admin/groups')
  await edit.getByRole('checkbox', { name: 'Leads' }).uncheck()
  await edit.getByRole('checkbox', { name: 'Field' }).check()
  await edit.getByTestId('team-link-groups-save').click()
  await expect(dialog.getByTestId('team-link-groups')).toHaveText('Field')
  // the same address
  await expect(dialog.getByTestId('team-link-url')).toHaveText(url)
  await dialog.getByTestId('team-link-done').click()
  await expect(row).toContainText(ko['teamLink.joins'].replace('{groups}', 'Field'))
  expect(realErrors(errors)).toEqual([])
})
