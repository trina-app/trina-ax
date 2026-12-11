// Search (⌘K), like Claude's: type tabs, and with no text what needs attention, recent chats and projects, and actions.
// Arrow keys move, ← → at the ends of the text change the type, Enter opens, ⌥/Alt+Enter opens a chat's menu, Esc
// closes the menu first and then the dialog. On a phone it fills the screen and has no key hints; its types are one
// picker that opens a sheet (more phone checks: phone-menus-tabs.spec.ts).
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { CSRF_HEADER, PRODUCT_NAMED_AFTER_AI } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { openNewChat, openSearch } from './nav'

const post = (page: Page, path: string, data: object) => page.request.post(path, { headers: { [CSRF_HEADER]: '1' }, data })

async function seed(page: Page) {
  const p = await post(page, '/api/projects', { name: 'Launch plan', scope: 'team', folderPath: 'marketing', instructions: '' })
  expect(p.status()).toBe(201)
  expect((await post(page, '/__test/skills', { files: [{ path: 'skills/weekly-report/SKILL.md', name: 'weekly-report', description: 'Turn the week into a short report' }] })).ok()).toBeTruthy()
  expect((await post(page, '/__test/schedule-review', {})).ok()).toBeTruthy()
  const i = await post(page, '/api/integrations', { kind: 'mcp', name: 'Sample Docs', url: 'https://mcp.example.com/mcp', auth: 'oauth', writePolicy: 'ask' })
  expect(i.ok()).toBeTruthy()
  await page.getByTestId('composer-input').fill('quarterly budget notes')
  await page.getByTestId('send').click()
  await expect(page.locator('[data-testid="assistant-message"][data-status="done"]')).toHaveCount(1)
  return ((await p.json()) as { id: string }).id
}

const palette = (page: Page) => page.getByTestId('search-palette')
const input = (page: Page) => palette(page).getByRole('combobox')
async function open(page: Page) {
  await page.keyboard.press('ControlOrMeta+k')
  await expect(palette(page)).toBeVisible()
  await expect(input(page)).toBeFocused()
}

test('with no text: needs attention, recents and actions; tabs and arrow keys', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await seed(page)
  await openNewChat(page)
  await open(page)
  const attention = palette(page).getByTestId('search-section-attention')
  await expect(attention.getByRole('option', { name: /아침 요약/ })).toBeVisible()
  await expect(attention.getByRole('option', { name: /Sample Docs/ })).toBeVisible()
  await expect(attention.getByTestId('search-attention-dot')).toHaveCount(2)
  const recents = palette(page).getByTestId('search-section-recents')
  await expect(recents.getByRole('option', { name: /quarterly budget notes/ })).toBeVisible()
  await expect(recents.getByRole('option', { name: /Launch plan/ })).toBeVisible()
  await expect(palette(page).getByTestId('search-section-actions').getByRole('option')).toHaveCount(6) // new chat, project, schedule, MCP, files, the inbox
  // the new chat (트리나에게 묻기) has the ✦ that asks the AI, as on the sidebar's row (rooms/AiFace.tsx AiMark)
  const ask = palette(page).getByTestId('search-section-actions').getByRole('option').first().locator('svg')
  expect(await ask.evaluate((e, named) => (named ? e.hasAttribute('data-trina-star') : e.classList.contains('lucide-sparkles')), PRODUCT_NAMED_AFTER_AI)).toBe(true)
  expect((await ask.boundingBox())!.width).toBe(PRODUCT_NAMED_AFTER_AI ? 18 : 16)
  // the first row is active; ↓ moves
  await expect(palette(page).getByRole('option').first()).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowDown')
  await expect(palette(page).getByRole('option').nth(1)).toHaveAttribute('aria-selected', 'true')
  // → with no text changes the type (대화방·사람 comes after 전체, then 기록), ← goes back
  await page.keyboard.press('ArrowRight')
  await expect(palette(page).getByTestId('search-tab-rooms')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('ArrowRight')
  await expect(palette(page).getByTestId('search-tab-chats')).toHaveAttribute('aria-selected', 'true')
  await expect(palette(page).getByTestId('search-section-chats').getByRole('option')).toHaveCount(1)
  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ArrowLeft')
  await expect(palette(page).getByTestId('search-tab-all')).toHaveAttribute('aria-selected', 'true')
  // a tab by click: only that type
  await palette(page).getByTestId('search-tab-skills').click()
  await expect(palette(page).getByRole('option', { name: /weekly-report/ })).toBeVisible()
  await expect(palette(page).getByTestId('search-section-recents')).toHaveCount(0)
  await expect(input(page)).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(palette(page)).toHaveCount(0)
})

test('typing: results by type with the text marked, Enter opens, files go to the file search', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const projectId = await seed(page)
  await open(page)
  await input(page).fill('launch')
  const projects = palette(page).getByTestId('search-section-projects')
  await expect(projects.getByRole('option', { name: /Launch plan/ })).toBeVisible()
  await expect(projects.locator('mark')).toHaveText('Launch')
  // the caret inside the text moves as usual: ← does not change the type
  await page.keyboard.press('ArrowLeft')
  await expect(palette(page).getByTestId('search-tab-all')).toHaveAttribute('aria-selected', 'true')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`/projects/${projectId}$`))
  await expect(palette(page)).toHaveCount(0)

  await open(page)
  await input(page).fill('budget')
  await expect(palette(page).getByTestId('search-section-chats').getByRole('option', { name: /quarterly budget notes/ })).toBeVisible()
  // file names first (from the server), then the row that opens the file screen's content search
  const files = palette(page).getByTestId('search-section-files').getByRole('option')
  await files.last().click()
  await expect(page).toHaveURL(/\/files\?q=budget$/)

  await open(page)
  await input(page).fill('zzzz-nothing')
  await palette(page).getByTestId('search-tab-projects').click()
  await expect(palette(page).getByTestId('search-none')).toBeVisible()
})

test('actions run the existing flows, and a chat row has its menu (Alt+Enter, Esc closes it first)', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await seed(page)
  await open(page)
  await palette(page).getByTestId('search-section-actions').getByRole('option', { name: '새 프로젝트' }).click()
  await expect(page.getByTestId('project-name')).toBeVisible()
  await page.keyboard.press('Escape')

  await open(page)
  await input(page).fill('MCP')
  await palette(page).getByTestId('search-section-actions').getByRole('option').first().click()
  await expect(page).toHaveURL(/\/connectors$/)
  await expect(page.getByRole('dialog', { name: '주소로 서비스 추가' })).toBeVisible()
  await page.keyboard.press('Escape')
  await page.keyboard.press('Escape')

  await page.goto('/')
  // ⌘K before the app has mounted goes nowhere (a fresh load): wait for the page, as the History test does
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await open(page)
  // the 기록 type (after 대화방·사람)
  await page.keyboard.press('ArrowRight')
  await page.keyboard.press('ArrowRight')
  await expect(palette(page).getByTestId('search-tab-chats')).toHaveAttribute('aria-selected', 'true')
  await expect(palette(page).getByTestId('search-hints')).toContainText(/Alt|⌥/)
  await page.keyboard.press('Alt+Enter')
  const menu = palette(page).getByTestId('search-row-menu')
  await expect(menu.getByRole('menuitem')).toHaveText(['링크 복사', '이름 바꾸기', '삭제'])
  await expect(menu.getByRole('menuitem').first()).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(menu).toHaveCount(0)
  await expect(palette(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(palette(page)).toHaveCount(0)
})

test('History rows say when and in which project; opened in a project, its chats come first (QA TC-420, TC-421)', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const p = await post(page, '/api/projects', { name: 'Launch plan', scope: 'team', folderPath: 'marketing', instructions: '' })
  expect(p.status()).toBe(201)
  const projectId = ((await p.json()) as { id: string }).id
  const made = async (title: string, inProject = false) => ((await (await post(page, '/api/chats', { title, ...(inProject ? { projectId } : {}) })).json()) as { id: string }).id
  const inProject = [await made('프로젝트 기록 하나', true), await made('프로젝트 기록 둘', true)]
  for (const title of ['다른 기록 하나', '다른 기록 둘', '다른 기록 셋']) await made(title)
  const history = () => palette(page).getByTestId('search-section-chats').getByRole('option')
  const names = () => history().getByTestId('search-row-name')
  const openHistory = async () => {
    await open(page)
    await palette(page).getByTestId('search-tab-chats').click()
    await expect(history()).toHaveCount(5)
  }

  // Home: my list as it is (the latest first), each row with its time and its project grey on the right
  await page.goto('/')
  await expect(page.getByTestId('composer-input')).toBeVisible()
  await openHistory()
  await expect(names()).toHaveText(['다른 기록 셋', '다른 기록 둘', '다른 기록 하나', '프로젝트 기록 둘', '프로젝트 기록 하나'])
  const meta = history().nth(3).getByTestId('search-row-meta')
  await expect(meta).toHaveText(/^\S.* · Launch plan$/)
  await expect(history().first().getByTestId('search-row-meta')).not.toContainText('·')
  const [row, m] = [await history().nth(3).boundingBox(), await meta.boundingBox()]
  expect(m!.x).toBeGreaterThan(row!.x + row!.width / 2)
  await page.keyboard.press('Escape')

  // the project's page: its chats first, then the rest
  await page.goto(`/projects/${projectId}`)
  await expect(page.getByTestId('project-chats')).toBeVisible()
  await openHistory()
  await expect(names()).toHaveText(['프로젝트 기록 둘', '프로젝트 기록 하나', '다른 기록 셋', '다른 기록 둘', '다른 기록 하나'])
  await page.keyboard.press('Escape')

  // a chat in the project: the same; a chat in no project: as on Home
  await page.goto(`/c/${inProject[0]}`)
  await expect(page.getByTestId('chat-menu')).toBeVisible()
  await openHistory()
  await expect(names().first()).toHaveText('프로젝트 기록 둘')
  await expect(names().nth(1)).toHaveText('프로젝트 기록 하나')
  await page.keyboard.press('Escape')
  await page.goto('/files')
  await expect(page.getByTestId('file-row').first()).toBeVisible()
  await openHistory()
  await expect(names().first()).toHaveText('다른 기록 셋')

  // search results: the same grey line
  await input(page).fill('프로젝트')
  await expect(history().first().getByTestId('search-row-meta')).toHaveText(/ · Launch plan$/)
})

for (const scheme of ['light', 'dark'] as const) {
  test(`search passes the accessibility checks (${scheme})`, async ({ page }) => {
    await page.emulateMedia({ colorScheme: scheme })
    await reset(page)
    await signIn(page)
    await seed(page)
    await open(page)
    await expect(palette(page).getByTestId('search-section-attention')).toBeVisible()
    for (const text of ['', 'launch']) {
      await input(page).fill(text)
      await expect(palette(page).getByRole('option').first()).toBeVisible()
      const r = await new AxeBuilder({ page }).include('[data-testid="search-palette"]').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze()
      const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
      expect(serious.map((v) => `${scheme} "${text}": ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
    }
  })
}

test.describe('phone width', () => {
  test.use({ viewport: { width: 390, height: 780 }, hasTouch: true, isMobile: true })
  test('search fills the screen, the types are one picker with a sheet (no row that scrolls sideways) and there are no key hints', async ({ page }) => {
    await reset(page)
    await signIn(page)
    // the 트리나 tab's 🔍 (the drawer is gone)
    await openSearch(page)
    await expect(palette(page)).toBeVisible()
    const box = (await palette(page).boundingBox())!
    expect(box.width).toBeGreaterThanOrEqual(389)
    expect(box.height).toBeGreaterThanOrEqual(779)
    await expect(palette(page).getByTestId('search-hints')).toBeHidden()
    await expect(palette(page).getByRole('tablist')).toHaveCount(0)
    await palette(page).getByTestId('search-type').click()
    // (no MCP type since Phase 1b: docs/decisions/20261209-simple-member-ui.md)
    await expect(palette(page).getByTestId('search-type-mcp')).toHaveCount(0)
    await palette(page).getByTestId('search-type-skills').click()
    await expect(palette(page).getByTestId('search-type')).toHaveText('스킬')
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
  })
})

// QA 12-11 (the broad walk): a History row said "4분 전" beside a room message's "오후 2:24". One time style in the
// results: today's time of day, then 어제, a weekday, a date (lib/format.ts listTime), as the messages and the lists.
test('a History row says its time as the other results do, never "N분 전"', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await seed(page)
  await openNewChat(page)
  await open(page)
  await input(page).fill('quarterly')
  const row = palette(page).getByRole('option', { name: /quarterly budget notes/ }).first()
  await expect(row).toBeVisible()
  const meta = row.getByTestId('search-row-meta')
  await expect(meta).toHaveText(/^(오전|오후) \d{1,2}:\d{2}/)
  await expect(meta).not.toContainText(/(분|시간|일) 전/)
  await expect(meta).not.toContainText('분 전')
})
