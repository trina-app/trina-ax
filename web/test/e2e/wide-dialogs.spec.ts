// Wide, short list dialogs (plan docs/AGENTS/plan/20261212-1526-wide-dialogs.md; docs/decisions/20261212-wide-dialogs-1212.md).
// Owner 12-12: "여전히 세로로 엄청 길고 폭이 좁네". On a computer a long list or a catalog is never a tall narrow column:
// "이 채팅의 댓글" opens in the chat's right column (one-line rows, no bordered cards); the list and catalog dialogs are
// wide (Modal size="list" / "catalog") and no taller than they are wide. A phone keeps the bottom sheet.
// Real-looking data: long Korean names, 20+ items, an empty state. SHOTS_DIR=<folder> (SHOTS_TAG=before|after):
// screenshots at 1440 and 390, light and dark; the boxes' sizes go to <SHOTS_DIR>/<tag>-sizes.json.
import { appendFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { ROOM_ID, routeRoom } from './rooms-mock'
import { routeRoomApps } from './room-apps-mock'

const H = { [CSRF_HEADER]: '1' }
const SIZES = [{ name: '1440', size: { width: 1440, height: 900 } }, { name: '390', size: { width: 390, height: 844 } }] as const

async function shot(page: Page, name: string, box: Locator) {
  await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => null))))
  const r = (await box.boundingBox())!
  if (!process.env.SHOTS_DIR) return r
  const tag = process.env.SHOTS_TAG ?? 'after'
  appendFileSync(`${process.env.SHOTS_DIR}/${tag}-sizes.jsonl`, JSON.stringify({ name, width: Math.round(r.width), height: Math.round(r.height) }) + '\n')
  for (const scheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    await page.waitForTimeout(200)
    await page.screenshot({ path: `${process.env.SHOTS_DIR}/${tag}-${name}-${scheme}.png` })
  }
  await page.emulateMedia({ colorScheme: 'light' })
  return r
}

/** no text cut or spilling sideways inside the box (Korean included) */
async function noOverflow(box: Locator) {
  const spill = await box.evaluate((root) => {
    const out: string[] = []
    const rb = root.getBoundingClientRect()
    // (text cut with an ellipsis inside a clipping box is meant: only what spills past every clip counts)
    const clipped = (el: Element) => { for (let n = el.parentElement; n && n !== root; n = n.parentElement) if (getComputedStyle(n).overflowX !== 'visible') return true; return false }
    for (const el of root.querySelectorAll<HTMLElement>('*')) {
      if (clipped(el)) continue
      const r = el.getBoundingClientRect()
      if (r.width && (r.right > rb.right + 1 || r.left < rb.left - 1)) out.push(`${el.tagName}.${el.className}`.slice(0, 80))
    }
    return out
  })
  expect(spill).toEqual([])
  expect(await box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
}

/** a computer's list box: wide, and never taller than it is wide */
function wideAndShort(r: { width: number; height: number }, minWidth: number) {
  expect(r.width).toBeGreaterThanOrEqual(minWidth)
  expect(r.height).toBeLessThanOrEqual(r.width)
}

const LONG = ['김하늘', '박지훈 (디자인팀 리드, 서울 본사)', 'Alexandra Konstantinopoulou', '이수민', '최영호 매니저', '정다은']
const TALK = ['견적서 도장은 법인 인감으로 찍어 주세요. 다음 주 월요일까지 보내야 해요', '좋아요 확인했어요', '@Olga 금요일까지 될까요?', '이 부분 표로 다시 정리해 주실 수 있나요? 거래처에서 보기 어렵다고 했어요', 'ㅋㅋ 고마워요', '회의는 3시에 해요']

/** a chat of Olga's with four answers, shared with Bob, and 24 comments (6 on the chat itself) */
async function chatWithComments(page: Page, n = 24) {
  const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
  for (const q of ['견적서에 어떤 도장을 찍어요?', '거래처 목록을 표로 정리해 줘', '이번 분기 매출 요약해 줘', '회의록 초안 써 줘']) {
    expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: q, clientMessageId: uuidv7() } })).status()).toBe(202)
    await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
  }
  const subjects = [{ subjectType: 'user', subjectId: 'bob' }]
  const p = (await (await page.request.post(`/api/chats/${chat.id}/audience/preview`, { headers: H, data: { subjects } })).json()) as { previewKey?: string }
  expect((await page.request.put(`/api/chats/${chat.id}/audience`, { headers: H, data: { subjects, ...(p.previewKey ? { confirmKey: p.previewKey } : {}) } })).ok()).toBeTruthy()
  const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
  const answers = msgs.items.filter((m) => m.role === 'assistant').map((m) => m.id)
  for (let i = 0; i < n; i++) {
    const answerId = i < 6 ? undefined : answers[i % answers.length]
    expect((await page.request.post('/__test/people-say', { data: { chatId: chat.id, as: 'bob', content: `${TALK[i % TALK.length]} (${i + 1})`, ...(answerId ? { answerId } : {}) } })).ok()).toBeTruthy()
  }
  return { chatId: chat.id, answers }
}

async function openAllComments(page: Page, phone: boolean) {
  await page.getByTestId(phone ? 'chat-more' : 'chat-menu').click()
  await page.getByTestId('chat-comments-all').click()
  const list = page.getByTestId('all-comments')
  await expect(list).toBeVisible()
  return list
}

/** the box the list is drawn in: the dialog on a phone (and before), the right column on a computer */
const frameOf = (page: Page, inner: Locator) => page.locator('[role="dialog"], [data-testid="all-comments-column"]').filter({ has: inner }).last()

test.beforeEach(async ({ page }) => {
  await reset(page)
})

for (const vp of SIZES) {
  const phone = vp.name === '390'
  test.describe(`wide list dialogs (${vp.name})`, () => {
    test('이 채팅의 댓글: 24 comments in 5 threads; one-line rows, no bordered cards; a thread opens its comments with a way back', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      const { chatId, answers } = await chatWithComments(page)
      await page.goto(`/c/${chatId}`)
      await expect(page.getByTestId('assistant-message').first()).toBeVisible()
      const list = await openAllComments(page, phone)
      await expect(list.getByTestId('all-comments-group')).toHaveCount(5)
      const frame = frameOf(page, list)
      const r = await shot(page, `all-comments-${vp.name}`, frame)
      await noOverflow(list)
      if (process.env.SHOTS_TAG === 'before') return
      // no bordered card per thread (the stack the owner showed)
      for (const g of await list.getByTestId('all-comments-group').all()) expect(await g.evaluate((el) => getComputedStyle(el).borderTopWidth)).toBe('0px')
      if (!phone) {
        // beside the chat, the whole height, the chat still in sight
        expect(r.height).toBeGreaterThan(vp.size.height * 0.8)
        await expect(page.getByTestId('chat-drop')).toBeVisible()
        await expect(page.getByRole('dialog')).toHaveCount(0)
      }
      // a thread: its answer in sight and its comments, with a way back to the list
      await list.locator(`[data-testid="all-comments-group"][data-answer-id="${answers[1]}"]`).click()
      await expect(page.getByTestId('comments-panel')).toHaveAttribute('data-answer-id', answers[1]!)
      if (!phone) {
        await shot(page, `all-comments-${vp.name}-thread`, page.getByTestId('comments-column'))
        await page.getByTestId('comments-panel-back').click()
        await expect(page.getByTestId('all-comments')).toBeVisible()
        // the list's own back: to the work card (the column closes)
        await page.getByTestId('all-comments-back').click()
        await expect(page.getByTestId('all-comments')).toHaveCount(0)
      }
    })

    test('이 채팅의 댓글: empty', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      const { chatId } = await chatWithComments(page, 0)
      await page.goto(`/c/${chatId}`)
      await expect(page.getByTestId('assistant-message').first()).toBeVisible()
      const list = await openAllComments(page, phone)
      await expect(page.getByTestId('all-comments-empty')).toBeVisible()
      await shot(page, `all-comments-${vp.name}-empty`, frameOf(page, list))
    })

    test('앱 추가 (AppsDialog): the catalog in 4 columns on a computer, 2 on a phone', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await reset(page, { teamLocale: 'ko', usersFollowTeam: true })
      await routeRoom(page, { kind: 'team', members: LONG.map((name, i) => ({ id: `u${i}`, name })), room: { name: '디자인 리뷰' } })
      await routeRoomApps(page, { apps: [] })
      await signIn(page)
      await page.goto(`/rooms/${ROOM_ID}`)
      await expect(page.getByTestId('room-menu').first()).toBeVisible()
      await page.getByTestId('room-menu').first().click()
      await page.getByTestId('room-menu-apps').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('apps-dialog') })
      await expect(dialog.locator('[data-catalog-picker] ul').first()).toBeVisible()
      const r = await shot(page, `apps-dialog-${vp.name}`, dialog)
      await noOverflow(dialog)
      const cols = await dialog.locator('[data-catalog-picker] ul').first().evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)
      if (process.env.SHOTS_TAG === 'before') return
      expect(cols).toBe(phone ? 2 : 4)
      if (!phone) wideAndShort(r, 840)
    })

    test('room members: 26 people as one-line rows in a wide, short dialog', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await reset(page, { teamLocale: 'ko', usersFollowTeam: true })
      const members = Array.from({ length: 25 }, (_, i) => ({ id: `m${i}`, name: `${LONG[i % LONG.length]} ${i + 1}` }))
      await routeRoom(page, { kind: 'team', members, room: { name: '전사 공지 및 운영 협의 채널' } })
      await signIn(page)
      await page.goto(`/rooms/${ROOM_ID}`)
      await expect(page.getByTestId('room-menu').first()).toBeVisible()
      await page.getByTestId('room-members-button').first().click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('room-info') })
      await expect(dialog).toBeVisible()
      const r = await shot(page, `room-members-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
    })

    test('이 채팅의 파일: 141 files, a wide content-height dialog', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      const chat = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
      expect((await page.request.post(`/api/chats/${chat.id}/messages`, { headers: H, data: { content: '이번 주 files 정리해 줘', clientMessageId: uuidv7() } })).status()).toBe(202)
      await expect.poll(async () => ((await (await page.request.get(`/api/chats/${chat.id}`)).json()) as { runState: string }).runState).toBe('idle')
      const msgs = (await (await page.request.get(`/api/chats/${chat.id}/messages`)).json()) as { items: { id: string; role: string }[] }
      const answerId = msgs.items.find((m) => m.role === 'assistant')!.id
      const extra = Array.from({ length: 140 }, (_, i) => `marketing/f${String(i).padStart(3, '0')}-${['2026년 4분기 거래처별 견적서 최종본.pdf', 'deck.html', '기획안.md', 'budget.xlsx'][i % 4]}`)
      await page.route(`**/api/chats/${chat.id}/messages*`, async (route) => {
        if (route.request().method() !== 'GET') return route.fallback()
        const res = await route.fetch()
        const body = (await res.json()) as { items: { id: string; files?: { saved: { path: string; action: string }[] } | null }[] }
        for (const m of body.items) if (m.id === answerId) m.files = { conflicts: [], rejected: [], ...(m.files ?? {}), saved: [...extra.map((path) => ({ path, action: 'create' })), ...(m.files?.saved ?? [])] } as never
        await route.fulfill({ response: res, json: body })
      })
      await page.goto(`/c/${chat.id}`)
      if (phone) await page.getByTestId('work-card-button').click()
      await page.getByTestId(phone ? 'work-card-sheet' : 'work-card').getByTestId('work-card-all-files').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('work-files-sheet') })
      const r = await shot(page, `chat-files-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
    })

    test('대화에 보내기 (ShareToRoom): 24 rooms in two columns, a wide short dialog', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      const base = { canRename: false, managerId: null, unreadCount: 0, threadsUnread: 0, nextThreadId: null, mentioned: false, lastReadSeq: 0, lastSeq: 0, lastMessage: null, muted: false }
      const ago = (min: number) => new Date(Date.now() - min * 60_000).toISOString()
      const names = ['마케팅팀', '영업 2팀 (수도권 거래처 관리)', '디자인 리뷰', 'Customer Success — APAC', '전사 공지', '회계·세무']
      const rooms = Array.from({ length: 24 }, (_, i) => ({ ...base, id: uuidv7(), kind: 'team', name: `${names[i % names.length]} ${i + 1}`, groupId: uuidv7(), memberCount: 3 + i, peers: [{ id: 'bob', name: 'Bob' }], createdAt: ago(600), activityAt: ago(5 + i) }))
      expect((await page.request.post('/__test/rooms', { data: { rooms } })).ok()).toBeTruthy()
      const r0 = await page.request.post('/api/chats', { headers: H, data: { title: 'Share' } })
      const id = ((await r0.json()) as { id: string }).id
      await page.goto(`/c/${id}`)
      await page.getByTestId('composer-input').fill('이번 분기 매출은 어디서 보면 돼?')
      await page.getByTestId('send').click()
      await expect(page.locator('[data-testid="assistant-message"][data-status="done"]')).toHaveCount(1, { timeout: 20_000 })
      if (phone) {
        const p = page.locator('[data-testid="assistant-message"] p').first()
        const b = (await p.boundingBox())!
        const at = { pointerType: 'touch', isPrimary: true, clientX: b.x + 12, clientY: b.y + 6, bubbles: true }
        await p.dispatchEvent('pointerdown', at)
        await page.waitForTimeout(650)
        await p.dispatchEvent('pointerup', at)
        await page.waitForTimeout(450)
        await page.getByTestId('answer-sheet-share').click()
      } else await page.getByTestId('share-to-room').first().click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('share-room-list') })
      await expect(dialog.getByTestId('share-room-option')).toHaveCount(24)
      const r = await shot(page, `share-to-room-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
    })

    if (!phone) test('Admin › Connectors › Add: the catalog in 4 columns', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      await page.goto('/admin/integrations')
      await page.getByTestId('integration-add').first().click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('integration-pick-grid') })
      await expect(dialog).toBeVisible()
      const r = await shot(page, `integration-add-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      expect(await dialog.getByTestId('integration-pick-grid').evaluate((el) => getComputedStyle(el).gridTemplateColumns.split(' ').length)).toBe(4)
      wideAndShort(r, 840)
    })
  })
}
