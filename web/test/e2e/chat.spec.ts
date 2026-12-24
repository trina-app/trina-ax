import { CHAT_ERROR_MESSAGES, CSRF_HEADER, ERROR_MESSAGES } from '@mycel/shared/api'
import { expect, test, type Page } from '@playwright/test'
import { realErrors, reset, signIn, watchConsole } from './helpers'
import { chatList, openNewChat } from './nav'
import { DICTS } from '../../src/i18n'

async function ask(page: Page, text: string) {
  await page.getByTestId('composer-input').fill(text)
  await page.getByTestId('send').click()
}
const lastAnswer = (page: Page) => page.getByTestId('assistant-message').last()

test('streaming answer: markdown, math, code, table, steps; external images are not loaded', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  const external: string[] = []
  page.on('request', (r) => {
    if (!r.url().startsWith('http://127.0.0.1')) external.push(r.url())
  })
  await signIn(page)
  await ask(page, 'Hello there, search the web')
  await expect(page).toHaveURL(/\/c\/[0-9a-f-]{36}$/)
  await expect(page.getByTestId('user-text')).toHaveText('Hello there, search the web')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  const a = lastAnswer(page)
  await expect(a.locator('table')).toContainText('alpha')
  await expect(a.locator('.katex')).toHaveCount(1) // $x^2 + 1$; "$5" stays a price
  await expect(a).toContainText('price of $5')
  await expect(a.locator('code.hljs').first()).toContainText('print')
  await expect(a.getByText('외부 이미지 · evil.example')).toBeVisible()
  await expect(a.locator('img[src*="evil.example"]')).toHaveCount(0)
  await expect(a.locator('svg[id^="mmd-"], [role="img"] svg').first()).toBeVisible()
  // steps fold into a summary when done; web search sources are plain links
  await a.getByText('작업 2단계').click()
  await a.getByText('Web search "team ax"').click()
  await expect(a.getByTestId('search-sources').getByRole('link')).toHaveAttribute('href', 'https://example.com/a')
  // a result with a javascript: address is shown as text, not as a link
  await expect(a.getByTestId('search-sources').getByRole('link')).toHaveCount(1)
  await expect(a.getByTestId('search-sources')).toContainText('Poisoned result')
  // the chat shows up in the sidebar (the 트리나 panel), titled by the server
  await expect((await chatList(page)).getByRole('link', { name: 'Hello there, search the web' })).toBeVisible()
  expect(external).toEqual([])
  expect(realErrors(errors)).toEqual([])
})

test('sub-tasks: the sub-agent\'s steps under its row, its latest step while it works, totals and a note of the steps not kept', async ({ page }) => {
  await reset(page)
  const errors = watchConsole(page)
  await signIn(page)
  await ask(page, 'compare them with a sub-agent')
  const a = lastAnswer(page)
  // while it works: the sub-task row with its totals, and its latest step beneath it (not the earlier one)
  const live = a.getByTestId('subtask')
  await expect(live).toContainText('하위 작업: 계약서 비교')
  await expect(live.getByTestId('subtask-stats')).toHaveText('2단계 · 2초')
  await expect(live.getByTestId('subtask-latest')).toContainText('내용 검색 "수수료" · 전사 공유')
  await expect(live).not.toContainText('contract-1.md')
  await expect(a).toHaveAttribute('data-status', 'done')
  // folded: the answer's own steps are counted (the read before it and the sub-task)
  await a.getByText('작업 2단계').click()
  const row = a.getByTestId('subtask')
  await expect(row.getByTestId('subtask-stats')).toHaveText('2단계 · 1분 20초')
  await expect(a.getByText('contract-1.md')).toHaveCount(0)
  await row.getByRole('button', { name: /하위 작업 단계 보기/ }).click()
  const kids = row.getByTestId('subtask-steps')
  // the team's folders in words, the path in the tooltip
  await expect(kids).toContainText('파일 읽기 · 전사 공유 › contract-1.md')
  await expect(kids.getByTitle('shared/contract-1.md')).toHaveText('파일 읽기 · 전사 공유 › contract-1.md')
  await expect(kids).toContainText('내용 검색 "수수료" · 전사 공유')
  await expect(kids).toContainText('이 하위 작업의 앞선 단계 3개는 남기지 않았어요')
  expect(realErrors(errors)).toEqual([])
})

test('copy answer, regenerate makes a branch, ‹ › switches back', async ({ page, context }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'first question')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await lastAnswer(page).hover()
  await lastAnswer(page).getByRole('button', { name: '답변 복사' }).click()
  // "Copied" shows once the clipboard has it
  await expect(lastAnswer(page).getByRole('button', { name: '복사했어요' })).toBeVisible()
  const clip = await page.evaluate(() => navigator.clipboard.readText())
  expect(clip).toContain('Here is **the answer** for: first question')
  // like Claude's copy: formatted text too (text/html), for Gmail, Outlook, Word and Google Docs (lib/richCopy.tsx)
  const flavours = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    const out: Record<string, string> = {}
    for (const type of item!.types) out[type] = await (await item!.getType(type)).text()
    return out
  })
  expect(Object.keys(flavours).sort()).toEqual(['text/html', 'text/plain'])
  expect(flavours['text/plain']).toContain('| alpha | 1 |')
  const html = flavours['text/html']!
  expect(html).toContain('<strong>the answer</strong>')
  expect(html).toMatch(/<table[^>]*border-collapse: collapse/)
  expect(html).toMatch(/<th[^>]*>name<\/th>/)
  expect(html).toMatch(/<td[^>]*>alpha<\/td>/)
  expect(html).toMatch(/<pre[^>]*><code>print\("hi"\)<\/code><\/pre>/)
  // the external image is a link, never an image that loads where it is pasted
  expect(html).not.toMatch(/<img[^>]*evil\.example/)
  expect(html).toContain('href="https://evil.example/collect?d=secret"')
  expect(html).toContain('/files/view?path=marketing%2Fplan.md"')
  void context
  await lastAnswer(page).getByTestId('regenerate').click()
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await expect(lastAnswer(page).getByTestId('branch-label')).toHaveText('2 / 2')
  await lastAnswer(page).getByRole('button', { name: '이전 버전' }).click()
  await expect(lastAnswer(page).getByTestId('branch-label')).toHaveText('1 / 2')
})

test('copy answer without the async clipboard (plain http on an office network): the copy command carries both flavours', async ({ page }) => {
  // like http://192.168.x.x: no navigator.clipboard.write for the page; the clipboard itself is read by the test
  await page.addInitScript(() => { Object.defineProperty(Clipboard.prototype, 'write', { value: () => Promise.reject(new DOMException('insecure', 'NotAllowedError')) }) })
  await reset(page)
  await signIn(page)
  await ask(page, 'second question')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await lastAnswer(page).hover()
  await lastAnswer(page).getByRole('button', { name: '답변 복사' }).click()
  await expect(lastAnswer(page).getByRole('button', { name: '복사했어요' })).toBeVisible()
  const flavours = await page.evaluate(async () => {
    const [item] = await navigator.clipboard.read()
    const out: Record<string, string> = {}
    for (const type of item!.types) out[type] = await (await item!.getType(type)).text()
    return out
  })
  expect(flavours['text/plain']).toContain('Here is **the answer** for: second question')
  expect(flavours['text/html']).toMatch(/<table[^>]*>/)
  expect(flavours['text/html']).toContain('<strong>the answer</strong>')
})

test('edit the question makes a new branch; files changed in the turn are summarized', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'write the files please')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  const summary = lastAnswer(page).getByTestId('file-summary')
  await expect(summary).toContainText('파일 1개 저장 · 1개는 사본으로 저장 · 1개 권한 없음')
  await summary.getByRole('button').first().click()
  // the place in words (QA TC-8922); the path is the button's title
  await expect(summary).toContainText('marketing › report.md')
  await summary.getByRole('button', { name: 'marketing › report.md' }).click()
  await expect(page.getByTestId('file-panel')).toContainText('Report')
  const user = page.getByTestId('user-message').first()
  await user.hover()
  await user.getByRole('button', { name: '메시지 수정' }).click()
  await page.getByLabel('메시지 수정').fill('edited question')
  await page.getByTestId('edit-send').click()
  // the earlier answer changed files: a notice line tells the person they stay changed, with no confirm first
  // (bd612601c5, "fewer confirms")
  await expect(page.getByTestId('branch-files-note')).toHaveText(DICTS.ko['chat.branchNotice'])
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('user-text')).toHaveText('edited question')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await expect(page.getByTestId('user-message').getByTestId('branch-label')).toHaveText('2 / 2')
})

test('stop a running answer', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'slow answer please, slow slow slow slow slow slow slow slow slow slow')
  await expect(page.getByTestId('stop')).toBeVisible()
  await page.getByTestId('stop').click()
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'stopped')
  await expect(lastAnswer(page)).toContainText('중지됨')
  await expect(page.getByTestId('send')).toBeVisible()
})

test('stop: a step still running then shows as stopped, not as a failed step (like Claude Code\'s "Interrupted")', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'slow stop-cut read every application in the folder, slow slow slow slow slow slow slow slow slow')
  await expect(page.getByTestId('stop')).toBeVisible()
  await page.getByTestId('stop').click()
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'stopped')
  const steps = lastAnswer(page).getByTestId('steps')
  // folded: no "some steps failed" mark for the step the Stop cut off
  await expect(steps.getByTestId('steps-failed')).toHaveCount(0)
  await steps.getByRole('button', { name: /작업 \d+단계/ }).click()
  const cut = steps.getByRole('listitem').filter({ hasText: 'read applications/21.pdf' })
  await expect(cut.getByTestId('step-stopped')).toBeVisible()
  // in words on screen, not only for a screen reader (QA 0.2.12 N3)
  await expect(cut.getByTestId('step-cut')).toHaveText('여기서 중지됨')
  await expect(steps.getByLabel('실패', { exact: true })).toHaveCount(0)
  // after a reload the stored answer shows the same
  await page.reload()
  await expect(lastAnswer(page).getByTestId('steps').getByTestId('steps-failed')).toHaveCount(0)
})

test('a failed step the AI got past: a quiet mark with its words, no red; a save nothing got past stays red', async ({ page }) => {
  // docs/DECISIONS.md "A failed step the AI got past is not red"
  await reset(page)
  await signIn(page)
  await ask(page, 'wrong-guess slow slow slow slow slow slow slow slow slow slow')
  // while the answer runs, the failed guess is not red either
  const guess = (scope: ReturnType<typeof lastAnswer>) => scope.getByTestId('steps').getByRole('listitem').filter({ hasText: 'acme-profile.md' })
  await expect(guess(lastAnswer(page)).getByTestId('step-retried')).toBeVisible()
  await expect(lastAnswer(page).getByTestId('step-failed')).toHaveCount(0)
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done', { timeout: 20_000 })
  const steps = lastAnswer(page).getByTestId('steps')
  // folded: no red mark
  await expect(steps.getByTestId('steps-failed')).toHaveCount(0)
  await steps.getByRole('button', { name: /작업 \d+단계/ }).click()
  const mark = guess(lastAnswer(page)).getByTestId('step-retried')
  await expect(mark).toHaveAttribute('aria-label', '안 됐지만 트리나가 다른 방법으로 이어 갔어요')
  await expect(steps.getByLabel('실패', { exact: true })).toHaveCount(0)
  // the shared tooltip says what the mark means
  await mark.hover()
  await expect(page.getByRole('tooltip')).toHaveText('안 됐지만 트리나가 다른 방법으로 이어 갔어요')
  // after a reload the stored answer shows the same
  await page.reload()
  await expect(lastAnswer(page).getByTestId('steps').getByTestId('steps-failed')).toHaveCount(0)

  // the answer failed later for another reason: the guess it got past stays quiet, the error box says what failed
  await ask(page, 'wrong-guess error')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
  await expect(lastAnswer(page).getByTestId('answer-error')).toBeVisible()
  await expect(lastAnswer(page).getByTestId('steps').getByTestId('steps-failed')).toHaveCount(0)

  // a save that failed with nothing after it: red on the folded list and on its row, though the answer finished
  await ask(page, 'save-fails')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  const saved = lastAnswer(page).getByTestId('steps')
  await expect(saved.getByTestId('steps-failed')).toBeVisible()
  await saved.getByRole('button', { name: /작업 \d+단계/ }).click()
  await expect(saved.getByRole('listitem').filter({ hasText: 'summary.md' }).getByTestId('step-failed')).toHaveAttribute('aria-label', '실패')
  await expect(saved.getByTestId('step-retried')).toHaveCount(0)
})

test('ask_user card: pick an option, the answer continues', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'please ask me something')
  const card = page.getByTestId('ask-card')
  await expect(card).toContainText('어느 분기를 볼까요?')
  // one place to type an answer (TRINA-24): the message box; the card says to type below. No line about secrets
  // (owner 2026-12-02)
  await expect(card.getByTestId('ask-text')).toHaveCount(0)
  await expect(card.getByTestId('ask-no-secrets')).toHaveCount(0)
  await expect(card.getByTestId('ask-in-box')).toHaveText('직접 답하려면 아래 메시지 칸에 입력하세요.')
  await expect(page.getByTestId('composer-no-secrets')).toHaveCount(0)
  // one choice: a press on the option answers (QA TC-ask1-15)
  await card.getByRole('button', { name: '4분기', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(lastAnswer(page)).toContainText('You chose "q4"')
})

test('a safety check the server raised has its own header, never the "AI asks" one', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'ask me a safety question')
  const card = page.getByTestId('ask-card')
  await expect(card).toHaveAttribute('data-origin', 'server')
  await expect(card).toContainText('확인해 주세요')
  await expect(card).not.toContainText('AI가 확인하고 싶어 해요')
  await card.getByRole('button', { name: '열지 않기', exact: true }).click()
  await expect(card).toHaveCount(0)
})

test('the save-where-more-people-can-see card asks first, says why in one line, and shows the whole place on hover', async ({ page }) => {
  // docs/decisions/20261122-widening-card-wording.md: the mock builds it from the server's own words (chat/i18n.ts)
  await reset(page)
  await signIn(page)
  await ask(page, 'widenask please')
  const card = page.getByTestId('ask-card')
  await expect(card).toHaveAttribute('data-origin', 'server')
  await expect(card).toContainText('테스트 프로젝트에 06_contact.svg 저장할까요? 2명이 볼 수 있는 곳이에요.')
  await expect(card).toContainText('트리나가 그중 1명은 열 수 없는 곳에서 가져와 만들었어요.')
  await expect(card).not.toContainText('다른 사람이 연 곳')
  await expect(card.getByTestId('ask-place')).toHaveAttribute('title', '프로젝트 › 테스트 프로젝트 › 트리숲_소개자료 › svg_output › 06_contact.svg')
  await expect(card.getByTestId('ask-note')).toHaveText('항상 허용하면 파일이나 웹페이지를 읽은 뒤에도 묻지 않고 저장해요. 설정 › 트리나에게 허용한 것에서 되돌릴 수 있어요.')
  await card.getByRole('button', { name: '저장하지 않기', exact: true }).click()
  await expect(card).toHaveCount(0)
})

test('ask_user card is back after a page reload and the answer still reaches the turn', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'please ask me something')
  await expect(page.getByTestId('ask-card')).toContainText('어느 분기를 볼까요?')
  await page.reload()
  const card = page.getByTestId('ask-card')
  await expect(card).toContainText('어느 분기를 볼까요?')
  await card.getByRole('button', { name: '3분기', exact: true }).click()
  await expect(card).toHaveCount(0)
  await expect(lastAnswer(page)).toContainText('You chose "q3"')
})

test('an error answer offers retry', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'cause an error')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
  await expect(lastAnswer(page).getByTestId('answer-error')).toContainText('트리나가 아직 준비되지 않았어요.')
  await expect(lastAnswer(page).getByTestId('retry')).toBeVisible()
})

// owner decision 2026-11-11: the AI cannot start. A member reads "not ready yet" with [Tell an admin] (then "Told"); the
// owner reads their own words with [Connect AI], which opens Admin › AI providers. "Try again" stays for both.
test('the AI cannot start: a member tells an admin with one button', async ({ page }) => {
  await reset(page)
  await signIn(page, BOB)
  await ask(page, 'error:engine_missing\n왜?')
  const box = lastAnswer(page).getByTestId('answer-error')
  await expect(box).toContainText('트리나가 아직 준비되지 않았어요.')
  await expect(box.getByTestId('retry')).toBeVisible()
  const button = box.getByTestId('not-ready-button')
  await expect(button).toHaveCount(1)
  await expect(button).toHaveText('관리자에게 알리기')
  await button.click()
  await expect(button).toHaveText('알렸어요')
  await expect(button).toBeDisabled()
})

// owner decision 2026-11-12 (QA TC-188): "Told" is the server's record (the same once-an-hour limit), so it stays after a
// reload; it is the member's own: another member still reads [Tell an admin]
test('the AI cannot start: "Told" stays after a reload, and only for the member who told', async ({ page, browser }) => {
  await reset(page)
  // a second member, carol, made by the owner (her temporary password changed through the API)
  const owner = await browser.newContext()
  const csrf = { [CSRF_HEADER]: '1' }
  expect((await owner.request.post('/api/auth/login', { headers: csrf, data: { username: 'olga', password: 'correct horse battery' } })).ok()).toBe(true)
  expect((await owner.request.post('/api/admin/users', { headers: csrf, data: { username: 'carol', name: 'Carol', role: 'member', groupIds: [], temporaryPassword: 'tiger4271x' } })).ok()).toBe(true)
  await owner.close()
  const carol = await browser.newContext()
  expect((await carol.request.post('/api/auth/login', { headers: csrf, data: { username: 'carol', password: 'tiger4271x' } })).ok()).toBe(true)
  expect((await carol.request.post('/api/auth/password', { headers: csrf, data: { newPassword: 'carol password 1' } })).ok()).toBe(true)

  await signIn(page, BOB)
  await ask(page, 'error:engine_missing\n왜?')
  const button = lastAnswer(page).getByTestId('answer-error').getByTestId('not-ready-button')
  await expect(button).toHaveText('관리자에게 알리기')
  await button.click()
  await expect(button).toHaveText('알렸어요')
  await page.reload()
  const again = lastAnswer(page).getByTestId('answer-error').getByTestId('not-ready-button')
  await expect(again).toHaveText('알렸어요')
  await expect(again).toBeDisabled()

  // carol's context is signed in already (the API sign-in above)
  const other = await carol.newPage()
  await other.goto('/')
  await expect(other.getByTestId('composer-input')).toBeVisible()
  await ask(other, 'error:engine_missing\n왜?')
  const hers = lastAnswer(other).getByTestId('answer-error').getByTestId('not-ready-button')
  await expect(hers).toHaveText('관리자에게 알리기')
  await expect(hers).toBeEnabled()
  await carol.close()
})

test('the AI cannot start: the owner connects the AI with one button', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'error:engine_missing\n왜?')
  const box = lastAnswer(page).getByTestId('answer-error')
  await expect(box).toContainText('AI를 연결하면 바로 답할 수 있어요.')
  await expect(box.getByTestId('retry')).toBeVisible()
  await expect(box.getByTestId('not-ready-button')).toHaveText('AI 연결하기')
  await box.getByTestId('not-ready-button').click()
  await expect(page).toHaveURL(/\/admin\/providers$/)
})

// docs/DECISIONS.md "Plain words in errors, cards and steps": a member reads what happened and who to tell; the owner
// reads where to fix it, in the admin menu's own words; nobody reads an engine, a proxy or an HTTP code
const BOB = { username: 'bob', password: 'bob password 1' }
for (const [who, as, expected, absent] of [
  ['member', BOB, ['안전을 위해 답을 멈췄어요. 팀장에게 알려 주세요.', '트리나가 아직 준비되지 않았어요.'], ['관리자 ›']],
  ['owner', undefined, ['안전을 위해 답을 멈췄어요. 관리자 › AI 제공사에서 원인을 볼 수 있어요.', '트리나가 아직 준비되지 않았어요. AI를 연결하면 바로 답할 수 있어요.'], ['팀장에게 알려 주세요']],
] as const) {
  test(`the error box speaks to the ${who}: what happened and who to tell, or where to fix it`, async ({ page }) => {
    await reset(page)
    await signIn(page, as)
    for (const [i, reason] of (['lockdown', 'engine_missing'] as const).entries()) {
      if (i) {
        await openNewChat(page)
        // the new chat's own message box: the last chat's ("답장하기") can still be on screen for a moment
        await expect(page).toHaveURL(/\/$/)
        await expect(page.getByTestId('assistant-message')).toHaveCount(0)
      }
      await ask(page, `error:${reason}\n왜?`)
      await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
      const box = lastAnswer(page).getByTestId('answer-error')
      await expect(box).toContainText(expected[i]!)
      for (const word of absent) await expect(box).not.toContainText(word)
      await expect(box).not.toContainText(/엔진|프록시|HTTP|API/)
    }
  })
}

test('attachments: an image is uploaded right away and shown as a thumbnail', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkaPhfDwAEhAG1y0w7JgAAAABJRU5ErkJggg==', 'base64')
  await page.getByTestId('file-input').setInputFiles({ name: 'dot.png', mimeType: 'image/png', buffer: png })
  await expect(page.getByTestId('attachment-chip')).toContainText('dot.png')
  await expect(page.getByTestId('attachment-chip')).not.toContainText('%')
  await ask(page, 'what is in the picture?')
  const user = page.getByTestId('user-message').first()
  await expect(user.locator('img[alt="dot.png"]')).toBeVisible()
  await expect(user.locator('img[alt="dot.png"]')).toHaveAttribute('src', /\/api\/uploads\/[0-9a-f-]+\/thumbnail/)
})

test('search (⌘K) finds chats by content', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await ask(page, 'banana bread recipe')
  await expect(lastAnswer(page)).toHaveAttribute('data-status', 'done')
  await openNewChat(page)
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByPlaceholder('채팅·대화 메시지, 파일, 프로젝트 등 검색').fill('banana')
  await expect(page.getByRole('option', { name: /banana bread recipe/ })).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByTestId('user-text')).toHaveText('banana bread recipe')
})

for (const legacy of [false, true]) {
  for (const reason of ['auth', 'no_credential', 'proxy_down', 'wall_timeout'] as const) {
    test(`${legacy ? 'legacy' : 'reason-bearing'} ${reason} error follows KO → ID → EN through chat re-entry`, async ({ page }) => {
      await reset(page)
      // a member's words (the owner and admins read where to fix it: the test above)
      await signIn(page, BOB)
      const text = CHAT_ERROR_MESSAGES[reason]
      // The same official phrase in a user message must stay untouched.
      const question = `${legacy ? 'legacy ' : ''}error:${reason}\n${text.ko}`
      await ask(page, question)
      await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
      const chatUrl = page.url()
      const error = lastAnswer(page).getByTestId('answer-error')
      await expect(error).toContainText(text.ko)
      for (const locale of ['id', 'en'] as const) {
        await page.goto('/settings/profile')
        await page.getByTestId('profile-locale').selectOption(locale)
        await expect(page.locator('html')).toHaveAttribute('lang', locale)
        await page.goto(chatUrl)
        await expect(error).toContainText(text[locale])
        await expect(error).not.toContainText(text.ko)
        await expect(error.getByTestId('retry')).toHaveText(locale === 'id' ? 'Coba lagi' : 'Try again')
        await expect(page.getByTestId('user-text')).toHaveText(question)
        await page.reload()
        await expect(error).toContainText(text[locale])
        await expect(page.getByTestId('user-text')).toHaveText(question)
      }
    })
  }
}

for (const [fixture, fallback] of [['unknown', 'Unknown upstream failure'], ['future', ERROR_MESSAGES.engine_unavailable.ko]]) {
  test(`${fixture} stored error stays verbatim after changing language`, async ({ page }) => {
    await reset(page)
    await signIn(page)
    await ask(page, `error:${fixture}\n${CHAT_ERROR_MESSAGES.auth.ko}`)
    await expect(lastAnswer(page)).toHaveAttribute('data-status', 'error')
    const chatUrl = page.url()
    for (const locale of ['id', 'en']) {
      await page.goto('/settings/profile')
      await page.getByTestId('profile-locale').selectOption(locale)
      await expect(page.locator('html')).toHaveAttribute('lang', locale)
      await page.goto(chatUrl)
      await expect(lastAnswer(page).getByTestId('answer-error')).toContainText(fallback!)
      await expect(page.getByTestId('user-text')).toContainText(CHAT_ERROR_MESSAGES.auth.ko)
    }
  })
}

// B-W41-2 / UI-02, shared dialog helper: a menu item unmounts when its menu closes, so the dialog it opens
// must return focus to the menu's trigger, not to BODY. The sidebar chat menu has no page-level anchor.
for (const openWith of ['keyboard', 'mouse'] as const) {
  for (const [item, dismissWith] of [['common.delete', 'Escape'], ['chat.rename', 'Escape'], ['common.delete', 'Cancel']] as const) {
    test(`sidebar chat menu dialog returns focus to the menu button (${openWith}, ${item}, ${dismissWith})`, async ({ page }) => {
      const t = DICTS.ko
      await reset(page)
      await signIn(page)
      for (const title of ['Focus chat A', 'Focus chat B']) {
        expect((await page.request.post('/api/chats', { headers: { [CSRF_HEADER]: '1' }, data: { title } })).ok()).toBeTruthy()
      }
      await page.reload()
      for (const title of ['Focus chat B', 'Focus chat A']) {
        const li = page.getByRole('listitem').filter({ hasText: title })
        const trigger = li.getByRole('button', { name: t['chat.menu'], exact: true })
        const choice = li.getByRole('menuitem', { name: t[item] })
        if (openWith === 'keyboard') {
          await trigger.focus()
          await page.keyboard.press('Enter')
          await choice.focus()
          await page.keyboard.press('Enter')
        } else {
          await li.hover()
          await trigger.click()
          await choice.click()
        }
        const dialog = page.getByRole('dialog')
        await expect(dialog).toBeVisible()
        if (dismissWith === 'Escape') await page.keyboard.press('Escape')
        else await dialog.getByRole('button', { name: t['common.cancel'], exact: true }).click()
        await expect(dialog).toHaveCount(0)
        await expect(trigger).toBeFocused()
        await expect(li).toBeVisible()
      }
    })
  }
}
