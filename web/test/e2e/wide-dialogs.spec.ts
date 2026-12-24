// Wide, short list dialogs (plan docs/AGENTS/plan/20261212-1526-wide-dialogs.md; docs/decisions/20261212-wide-dialogs-1212.md).
// Owner 12-12: "여전히 세로로 엄청 길고 폭이 좁네". On a computer a long list or a catalog is never a tall narrow column:
// "이 채팅의 댓글" opens in the chat's right column (one-line rows, no bordered cards); the list and catalog dialogs are
// wide (Modal size="list" / "catalog") and no taller than they are wide. A phone keeps the bottom sheet.
// Real-looking data: long Korean names, 20+ items, an empty state. SHOTS_DIR=<folder> (SHOTS_TAG=before|after):
// screenshots at 1440 and 390, light and dark; the boxes' sizes go to <SHOTS_DIR>/<tag>-sizes.json.
import { appendFileSync } from 'node:fs'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER, uuidv7 } from '@mycel/shared/api'
import { openRail, reset, signIn } from './helpers'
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

/** the rail's 프로젝트 list (a computer) */
async function openRailProjects(page: Page) {
  await openRail(page, 'projects')
  await expect(page.getByTestId('projects-trash-row')).toBeVisible()
}

/** `n` more entries in a folder as the tree answers it (long Korean names): files, or folders */
async function moreFiles(page: Page, path: string, n: number, folders: boolean) {
  await page.route('**/api/files/tree?*', async (route) => {
    const url = new URL(route.request().url())
    if ((url.searchParams.get('path') ?? '') !== path) return route.fallback()
    const res = await route.fetch()
    const body = (await res.json()) as { entries: { type: string; name: string; path: string }[] }
    const like = body.entries.find((e) => e.type === (folders ? 'folder' : 'file'))
    if (like) {
      const extra = Array.from({ length: n }, (_, i) => {
        const name = folders ? `거래처별 견적서 보관함 ${i + 1}` : `2026년 4분기 거래처별 견적서 최종본 ${i + 1}.pdf`
        return { ...like, name, path: path ? `${path}/${name}` : name }
      })
      body.entries = folders ? [...body.entries.filter((e) => e.type === 'folder'), ...extra, ...body.entries.filter((e) => e.type !== 'folder')] : [...body.entries, ...extra]
    }
    await route.fulfill({ response: res, json: body })
  })
}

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
        // the list's own back: to the work card (the column closes); × as well
        await expect(page.getByTestId('all-comments-close')).toBeVisible()
        await page.getByTestId('all-comments-back').click()
        await expect(page.getByTestId('all-comments')).toHaveCount(0)
        // Esc, one step at a time: a thread opened from the list goes back to the list, then the list closes
        await openAllComments(page, false)
        await page.getByTestId('all-comments-group').first().click()
        await expect(page.getByTestId('comments-panel')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('comments-panel')).toHaveCount(0)
        await expect(page.getByTestId('all-comments')).toBeVisible()
        await page.keyboard.press('Escape')
        await expect(page.getByTestId('all-comments')).toHaveCount(0)
        // another chat while the column is open: it closes (it was this chat's)
        await openAllComments(page, false)
        const other = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
        await page.evaluate((to) => { history.pushState({}, '', to); dispatchEvent(new PopStateEvent('popstate')) }, `/c/${other.id}`)
        await expect(page).toHaveURL(new RegExp(`/c/${other.id}$`))
        await expect(page.getByTestId('all-comments')).toHaveCount(0)
        await expect(page.getByTestId('all-comments-column')).toHaveCount(0)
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

    // ---- the other list dialogs (owner 12-12: every user of the module) ----

    test('폴더 버전 기록 (FolderHistory): 24 points, who and when on one line, a wide short dialog', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      const syncId = uuidv7()
      await page.route('**/api/sync/folders', (route) => route.fulfill({ json: { folders: [{ syncId, folder: 'finance/2026', mode: 'trina', canRestore: true }] } }))
      const points = Array.from({ length: 24 }, (_, i) => ({ commit: (i + 1).toString(16).padStart(40, '0'), kind: i % 3 ? 'computer' : 'team', people: [{ id: `u${i}`, name: LONG[i % LONG.length] }], files: i + 1, at: new Date(Date.UTC(2026, 11, 12, 9, 60 - i)).toISOString() }))
      await page.route(`**/api/sync/${syncId}/history*`, (route) => route.fulfill({ json: { syncId, folder: 'finance/2026', mode: 'trina', canRestore: true, bytes: 1000, maxBytes: 100000, points, more: false } }))
      await page.goto('/files?path=finance')
      const row = page.getByTestId('file-row').filter({ hasText: '2026' }).first()
      if (!phone) await row.hover()
      await row.getByTestId('file-menu').click()
      await page.getByTestId('folder-history').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('folder-history-list') })
      await expect(dialog.getByTestId('folder-history-point')).toHaveCount(24)
      const r = await shot(page, `folder-history-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
      // a point still opens its files
      await dialog.getByTestId('folder-history-open').first().click()
      await expect(dialog.getByTestId('folder-history-open').first()).toHaveAttribute('aria-expanded', 'true')
    })

    test('스킬 버전 (SkillVersionsDialog): 22 versions, a wide short dialog', async ({ page }) => {
      await page.setViewportSize(vp.size)
      const SKILL = 'skills/quote/SKILL.md'
      expect((await page.request.post('/__test/skills', { headers: H, data: { files: [{ path: SKILL, name: 'quote', description: 'Writes a quote for a customer', title: '견적서 쓰기' }] } })).ok()).toBeTruthy()
      await signIn(page)
      await page.route('**/api/skills/versions?*', async (route) => {
        const res = await route.fetch()
        const body = (await res.json()) as { items: Record<string, unknown>[] }
        const one = body.items[0] ?? { noteSource: 'auto', at: new Date().toISOString() }
        body.items = Array.from({ length: 22 }, (_, i) => ({ ...one, id: uuidv7(), number: 22 - i, current: i === 0, note: `${TALK[i % TALK.length]}`, noteSource: 'person', actor: { id: 'olga', name: LONG[i % LONG.length] } }))
        await route.fulfill({ response: res, json: body })
      })
      await page.goto('/skills')
      const row = page.locator(`[data-testid="skill-row"][data-path="${SKILL}"]`)
      await row.getByTestId('skill-more').click()
      await page.getByTestId('skill-versions-open').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('skill-versions') })
      await expect(dialog.getByTestId('skill-version')).toHaveCount(22)
      const r = await shot(page, `skill-versions-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
    })

    test('프로젝트 멤버 (ProjectMembersDialog): 22 people, a wide short dialog; Save still there', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      const ids: string[] = []
      for (let i = 0; i < 22; i++) {
        const id = `m${i}x`
        expect((await page.request.post('/api/admin/users', { headers: H, data: { id, username: id, name: `${LONG[i % LONG.length]} ${i + 1}`, role: 'member', groupIds: [], temporaryPassword: `${id}-Password-1` } })).ok()).toBeTruthy()
        ids.push(id)
      }
      const gid = ((await (await page.request.post('/api/admin/groups', { headers: H, data: { name: '디자인팀 (서울 본사)', memberIds: ids.slice(0, 5) } })).json()) as { id: string }).id
      for (const id of ids.slice(0, 5)) expect((await page.request.patch(`/api/admin/users/${id}`, { headers: H, data: { groupIds: [gid] } })).ok()).toBeTruthy()
      const pr = await page.request.post('/api/projects', { headers: H, data: { name: '2026년 4분기 거래처 견적서 제작 프로젝트', participants: [{ subjectType: 'group', subjectId: gid }, ...ids.map((subjectId) => ({ subjectType: 'user', subjectId }))], instructions: '' } })
      expect(pr.ok()).toBeTruthy()
      await page.goto(`/projects/${((await pr.json()) as { id: string }).id}`)
      await page.getByTestId('project-people-header').getByTestId('project-header-open').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('project-members-dialog') })
      await expect(dialog).toBeVisible()
      await page.waitForTimeout(400)
      const r = await shot(page, `project-members-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
      await expect(dialog.getByTestId('project-members-save')).toBeVisible()
      // a group opened: its people under it, across both columns on a computer
      await dialog.getByTestId(`participant-group-toggle-${gid}`).click()
      const people = dialog.getByTestId(`participant-group-people-row-${gid}`)
      await expect(people).toBeVisible()
      const list = (await people.locator('xpath=..').boundingBox())!
      const pr2 = (await people.boundingBox())!
      if (!phone) expect(pr2.width).toBeGreaterThan(list.width * 0.9)
      await shot(page, `project-members-${vp.name}-group`, dialog)
    })

    test('프로젝트 휴지통 (ProjectsTrash): 22 projects, a wide short dialog', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      for (let i = 0; i < 22; i++) {
        const r0 = await page.request.post('/api/projects', { headers: H, data: { name: `${['2026년 4분기 거래처 견적서', '디자인 리뷰', 'Customer Success APAC 온보딩'][i % 3]} ${i + 1}`, scope: 'team', instructions: '', participants: [{ subjectType: 'user', subjectId: 'bob' }] } })
        expect((await page.request.delete(`/api/projects/${((await r0.json()) as { id: string }).id}`, { headers: H })).status()).toBe(204)
      }
      await page.goto('/')
      if (phone) await page.getByTestId('tab-projects').click()
      else await openRailProjects(page)
      await page.getByTestId('projects-trash-row').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('projects-trash-dialog') })
      await expect(dialog.getByTestId('projects-trash-item')).toHaveCount(22)
      const r = await shot(page, `projects-trash-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
    })

    test('팀 파일 첨부 (TeamFilePicker): 24 files; a tick and 첨부 still work', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      await moreFiles(page, 'marketing', 24, false)
      const c = (await (await page.request.post('/api/chats', { headers: H, data: {} })).json()) as { id: string }
      await page.goto(`/c/${c.id}`)
      await page.getByTestId('attach-button').click()
      await page.getByTestId('attach-team').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('picker-list') })
      await dialog.getByTestId('picker-folder').filter({ hasText: 'marketing' }).first().click()
      await expect(dialog.getByTestId('picker-file').filter({ hasText: '거래처별' }).first()).toBeVisible()
      const r = await shot(page, `team-file-picker-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
      await dialog.getByTestId('picker-file').filter({ hasText: 'notes.txt' }).first().locator('input').check()
      await expect(dialog.getByTestId('picker-attach')).toBeEnabled()
      await dialog.getByTestId('picker-attach').click()
      await expect(dialog).toHaveCount(0)
    })

    test('폴더 고르기 (FolderPicker, 옮기기): 24 folders; picking one and 옮기기 still work', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      await moreFiles(page, '', 24, true)
      await page.goto('/files?path=marketing')
      const row = page.getByTestId('file-row').filter({ hasText: 'notes.txt' }).first()
      if (!phone) await row.hover()
      await row.getByTestId('file-menu').click()
      await page.getByTestId('file-move').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('folder-pick') })
      await dialog.getByRole('button', { name: '팀 폴더' }).click().catch(() => {})
      await expect(dialog.getByText('거래처별 견적서 보관함 3', { exact: false }).first()).toBeVisible()
      const r = await shot(page, `folder-picker-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
      // a folder the owner may write: finance is read-only for the owner in the mock (f1cd13b2be), and the picker
      // rightly keeps 옮기기 off there (files.pickNeedsWrite)
      await dialog.getByRole('button', { name: 'docs', exact: true }).first().click()
      await expect(dialog.getByTestId('folder-pick')).toBeEnabled()
    })

    test('새 메시지 (PeoplePicker): 22 people in two columns; search, tick and the button still work', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      for (let i = 0; i < 22; i++) {
        const id = `p${i}x`
        expect((await page.request.post('/api/admin/users', { headers: H, data: { id, username: id, name: `${LONG[i % LONG.length]} ${i + 1}`, role: 'member', groupIds: [], temporaryPassword: `${id}-Password-1` } })).ok()).toBeTruthy()
      }
      await page.goto('/rooms?new=1')
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('people-search') })
      await expect(dialog.getByTestId('people-row').first()).toBeVisible()
      await expect.poll(() => dialog.getByTestId('people-row').count()).toBeGreaterThanOrEqual(22)
      const r = await shot(page, `people-picker-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      if (!phone) wideAndShort(r, 700)
      // the cursor starts in the search; typing narrows; a tick turns the button on
      await expect(dialog.getByTestId('people-search')).toBeFocused()
      await page.keyboard.type('이수민')
      await expect(dialog.getByTestId('people-row')).toHaveCount(4)
      await dialog.getByTestId('people-row').first().click()
      await expect(dialog.getByTestId('picker-go')).toBeEnabled()
    })

    if (!phone) test('템플릿 연결한 사람 (TemplatesView members): 24 people in two columns', async ({ page }) => {
      await page.setViewportSize(vp.size)
      await signIn(page)
      const made = await page.request.post('/api/admin/integration-templates', { headers: H, data: { kind: 'mcp', name: 'Docs', url: 'https://mcp.docs.example/mcp', auth: 'oauth' } })
      expect(made.ok()).toBeTruthy()
      const states = ['connected', 'connected', 'notYet']
      await page.route(/\/api\/admin\/integration-templates\/[^/]+\/members$/, async (route) => {
        const res = await route.fetch()
        const body = (await res.json()) as { items: { user: { id: string; name: string }; state: string; since?: string | null }[] }
        const base = body.items[0]
        const state = (i: number) => (base ? (i % 3 ? base.state : states[i % 3]!) : 'connected')
        body.items = Array.from({ length: 24 }, (_, i) => ({ ...(base ?? {}), user: { id: `t${i}`, name: `${LONG[i % LONG.length]} ${i + 1}` }, state: state(i), since: '2026-12-01T00:00:00.000Z' }))
        await route.fulfill({ response: res, json: body })
      })
      await page.goto('/admin/connectors')
      await page.getByTestId('template-admin-row').filter({ hasText: 'Docs' }).getByTestId('template-badge').click()
      const dialog = page.getByRole('dialog').filter({ has: page.getByTestId('template-members') })
      await expect(dialog.getByTestId('template-member')).toHaveCount(24)
      const r = await shot(page, `template-members-${vp.name}`, dialog)
      await noOverflow(dialog)
      if (process.env.SHOTS_TAG === 'before') return
      wideAndShort(r, 700)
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
      // more below: the grid's bottom fades (UX review 12-12), and not once scrolled to its end
      const scroller = dialog.locator('.edge-fade-y')
      await expect(scroller).toHaveAttribute('data-fade-end', '')
      await scroller.evaluate((el) => { el.scrollTop = el.scrollHeight })
      await expect(scroller).not.toHaveAttribute('data-fade-end', '')
    })
  })
}
