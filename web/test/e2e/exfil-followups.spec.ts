// Follow-ups of the outbound-web fixes (docs/DECISIONS.md "Scheduled tasks nobody confirmed", "Allow a site for one
// conversation"): the address card's "allow this site in this conversation" choice, and "다시 확인" for a scheduled task
// made without its card — the same server card on the task's page (Scheduled in the sidebar), the banner that says some wait, the admin's list.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'

async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}
async function waitingTask(page: Page) {
  const r = await page.request.post('/__test/schedule-review', { data: {} })
  expect(r.ok()).toBeTruthy()
}

test('the address card: one sentence and the address, its choices as buttons, what "always" covers under them', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'siteask ask please')
  const card = page.getByTestId('ask-card')
  await expect(card).toHaveAttribute('data-origin', 'server')
  await expect(card).toHaveAttribute('data-kind', 'buttons')
  await expect(card).toContainText('AI가 이 페이지를 열려고 해요.')
  await expect(card).not.toContainText('내 정보가 들어 있지')
  // "Always allow this site" first (docs/decisions/20261210-asks-person-already-asked.md)
  await expect(card.getByTestId('ask-choice').first()).toContainText('이 사이트 항상 허용 (example.co.kr)')
  // re-QA 12-03 #18: no paragraphs in the question, no radios and no second "답하기" button (a phone showed it disabled)
  await expect(card.getByTestId('ask-note')).toContainText('앞으로 모든 채팅에서 example.co.kr의 다른 페이지도 묻지 않고 열어요')
  // the all-sites risk sentence stays in the question (every app that answers the card shows it)
  await expect(card).toContainText('모든 사이트 허용: 문서, 웹 페이지, 대화 메시지에 숨겨진 지시 하나로')
  await expect(card.getByTestId('ask-detail-mark')).toHaveCount(0)
  await expect(card.getByRole('radio')).toHaveCount(0)
  await expect(card.getByRole('button', { name: '답하기' })).toHaveCount(0)
  await expect(card.getByTestId('ask-choice')).toHaveCount(4)
  await card.getByRole('button', { name: '이 사이트 항상 허용 (example.co.kr)' }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByTestId('assistant-message').first()).toContainText('You chose "site"')
  expect(realErrors(errors)).toEqual([])
})

test('an address with a random-looking part: the part is marked, and the card offers its site first too', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'markask ask please')
  const card = page.getByTestId('ask-card')
  await expect(card).toHaveAttribute('data-origin', 'server')
  await expect(card.getByTestId('ask-detail-mark')).toHaveText('c2fsyxj5ltk4nzy1ndmy')
  await expect(card.getByTestId('ask-choice').first()).toContainText('이 사이트 항상 허용 (example.co.kr)')
  // three answers: three buttons, no radios
  await expect(card.getByRole('radio')).toHaveCount(0)
  await card.getByRole('button', { name: '열지 않기', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(page.getByTestId('assistant-message').first()).toContainText('You chose "deny"')
  expect(realErrors(errors)).toEqual([])
})

test('a task made without its card: the banner, "다시 확인" opens the same card, keeping it paused changes nothing, resuming turns it on', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await waitingTask(page)
  await page.reload()
  const banner = page.getByTestId('schedule-review-banner')
  await expect(banner).toContainText('확인 카드 없이 만들어진 예약 작업 1개를 멈춰 뒀어요')
  await banner.getByRole('link', { name: '예약 작업 보기' }).click()
  await expect(page).toHaveURL(/\/scheduled$/)
  await expect(banner).toHaveCount(0)
  const card0 = page.getByTestId('schedule-item')
  await expect(card0).toHaveAttribute('data-review', 'waiting')
  await expect(card0).toContainText('다시 확인 필요')
  await card0.click()
  await expect(page).toHaveURL(/\/scheduled\/[0-9a-f-]+$/)
  const item = page.getByTestId('schedule-view')
  await expect(item).toHaveAttribute('data-review', 'waiting')
  await expect(item.getByTestId('schedule-review-hint')).toContainText('확인 카드 없이 만들어진 예약 작업이라 멈춰 뒀어요')
  // no plain switch and no run now: only the card resumes it
  await expect(item.getByRole('switch')).toHaveCount(0)
  await expect(item.getByTestId('schedule-run-now')).toHaveCount(0)
  await item.getByTestId('schedule-review').click()
  const card = item.getByTestId('schedule-review-card').getByTestId('ask-card')
  await expect(card).toHaveAttribute('data-origin', 'server')
  await expect(card).toContainText('제목: 아침 요약')
  await expect(card).toContainText('일정: 매일 09:00')
  const details = card.getByTestId('ask-detail')
  await expect(details).toHaveCount(2)
  await expect(details.first().getByTestId('ask-detail-text')).toContainText('users/olga/요약.md')
  await expect(details.nth(1).getByTestId('ask-detail-mark')).toHaveText('c2fsyxj5ltk4nzy1ndmy')
  // keep it paused: the card closes, nothing changed
  await card.getByRole('button', { name: '계속 멈춰 두기', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(item).toHaveAttribute('data-review', 'waiting')
  // resume
  await item.getByTestId('schedule-review').click()
  const again = item.getByTestId('schedule-review-card').getByTestId('ask-card')
  await again.getByRole('button', { name: '다시 켜기', exact: true }).click()
  await expect(page.getByText('예약 작업을 다시 켰어요.')).toBeVisible()
  await expect(item).not.toHaveAttribute('data-review', 'waiting')
  await expect(item.getByRole('switch', { name: '예약대로 실행' })).toBeChecked()
  await page.goto('/')
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await expect(page.getByTestId('schedule-review-banner')).toHaveCount(0)
  expect(realErrors(errors)).toEqual([])
})

test('admins see tasks waiting for their owner: who and when, never the title or instruction', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await waitingTask(page)
  await page.goto('/admin/members')
  const list = page.getByTestId('admin-schedule-reviews')
  await expect(list.getByTestId('admin-schedule-review')).toHaveCount(1)
  await expect(list).toContainText('매일 09:00')
  await expect(list).toContainText('부터 멈춤')
  await expect(list).not.toContainText('아침 요약')
  await expect(list).not.toContainText('feeds.example.com')
  // the admin's own waiting task also shows the banner ("…예약 작업 1개") above the page: the card's heading here
  await expect(page.getByRole('heading', { name: '확인을 기다리는 예약 작업' })).toBeVisible()
})

for (const scheme of ['light', 'dark'] as const) {
  test(`the schedule card on the task's page has no serious accessibility problems (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    await waitingTask(page)
    await page.goto('/scheduled')
    await page.getByTestId('schedule-item').click()
    await page.getByTestId('schedule-review').click()
    await expect(page.getByTestId('schedule-review-card').getByTestId('ask-detail-mark').first()).toBeVisible()
    const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
    const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
    expect(serious.map((v) => `${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
  })
}
