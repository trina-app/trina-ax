// The "…" on each card of the Projects list (이름 바꾸기, 링크 복사, 삭제 with the project page's own confirm), and
// "프로젝트로 옮기기" in a chat row's "…" in the sidebar (the phone's drawer), which a shared project chat never offers.
// The cards' "…" at 1440 px (a phone's 프로젝트 tab has plain rows without one); the chat row's move at 1440 and 390
// px (a touch phone: a bottom sheet), with axe on each screen.
import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Locator, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'
import { chatList } from './nav'
import { DICTS, translate } from '../../src/i18n'

const t = DICTS.ko
const post = (page: Page, path: string, data: object) => page.request.post(path, { headers: { [CSRF_HEADER]: '1' }, data })
const patch = (page: Page, path: string, data: object) => page.request.patch(path, { headers: { [CSRF_HEADER]: '1' }, data })

async function audit(page: Page, where: string) {
  const r = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).exclude('iframe').analyze()
  const serious = r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')
  expect(serious.map((v) => `${where}: ${v.id} — ${v.nodes.map((n) => n.target.join(' ')).slice(0, 3).join(', ')}`)).toEqual([])
}

/** a team project; `share`: its chats shared with its people */
async function project(page: Page, name: string, folderPath: string, share = false) {
  const r = await post(page, '/api/projects', { name, scope: 'team', folderPath, instructions: `${name}: answer in short bullet points.` })
  expect(r.status()).toBe(201)
  const id = ((await r.json()) as { id: string }).id
  if (share) expect((await patch(page, `/api/projects/${id}`, { shareChats: true })).ok()).toBeTruthy()
  return id
}
async function chat(page: Page, title: string, projectId?: string) {
  const r = await post(page, '/api/chats', { title, ...(projectId ? { projectId } : {}) })
  expect(r.ok()).toBeTruthy()
  return (await r.json()) as { id: string; projectId: string | null; shared?: unknown }
}

/** every project on the list: a computer's cards, a phone's rows (QA TC-380: a phone list, the card's "…" kept on each
 * row) */
const items = (page: Page) => page.getByTestId(/^project-(card|row)$/)
const card = (page: Page, name: string) => items(page).filter({ has: page.getByRole('link', { name: new RegExp(`^${name}`) }) })
/** the card's (a phone's row's) "…" opened: on a computer it shows on hover and opens a menu at the button; on a touch
 * phone it always shows and opens a bottom sheet with the project's name on top */
async function openCard(page: Page, name: string, phone: boolean) {
  const more = card(page, name).getByTestId('project-card-menu')
  if (phone) {
    await expect(more).toHaveCSS('opacity', '1')
  } else {
    await page.mouse.move(0, 0)
    await expect(more).toHaveCSS('opacity', '0')
    await card(page, name).hover()
    await expect(more).toHaveCSS('opacity', '1')
  }
  await more.click()
  const menu = card(page, name).getByRole('menu')
  await expect(menu).toBeVisible()
  if (phone) await expect(card(page, name).getByTestId('menu-sheet-title')).toHaveText(name)
  return menu
}

for (const vp of [{ name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }, { name: '390', phone: true, use: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' as const } }]) {
  // a phone's 프로젝트 tab is the plain list of rows (panels/ProjectsPanel.tsx ProjectsList; docs/DECISIONS.md "Projects:
  // a place of their own"): no card and no "…" there (rename, members and delete are on the project's page), so the
  // cards' menu is a computer's only
  if (!vp.phone) test.describe(`the Projects list menu at ${vp.name}`, () => {
    test.use(vp.use)

    test('rename from the list: the small prompt with the name in it, and the card shows the new name', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page, 'Launch', 'marketing')
      await page.goto('/projects')
      const menu = await openCard(page, 'Launch', vp.phone)
      await expect(menu.getByRole('menuitem')).toHaveText([t['rooms.menu.copyLink'], t['chat.rename'], t['common.delete']])
      await audit(page, 'card menu open')
      await menu.getByRole('menuitem', { name: t['chat.rename'] }).click()
      const dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading', { name: t['chat.rename'] })).toBeVisible()
      const field = dialog.getByLabel(t['projects.name'])
      await expect(field).toHaveValue('Launch')
      await expect(field).toBeFocused()
      await audit(page, 'rename dialog')
      await field.fill('Launch 2027')
      await dialog.getByTestId('dialog-confirm').click()
      await expect(dialog).toHaveCount(0)
      await expect(card(page, 'Launch 2027')).toBeVisible()
      expect(((await (await page.request.get(`/api/projects/${id}`)).json()) as { name: string }).name).toBe('Launch 2027')
      // the card still opens the project
      await card(page, 'Launch 2027').getByRole('link').click()
      await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
      await expect(page.getByRole('heading', { level: 1, name: 'Launch 2027' })).toBeVisible()
    })

    test('copy link: the project page\'s full address on this origin, with a toast', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page, 'Launch', 'marketing')
      await page.goto('/projects')
      const menu = await openCard(page, 'Launch', vp.phone)
      await menu.getByRole('menuitem', { name: t['rooms.menu.copyLink'] }).click()
      await expect(page.getByText(t['rooms.menu.linkCopied'])).toBeVisible()
      await expect(menu).toHaveCount(0)
      const origin = new URL(page.url()).origin
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(`${origin}/projects/${id}`)
    })

    test('delete from the list: the project page\'s confirm, with the shared chats sentence only when it has some', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const launch = await project(page, 'Launch', 'marketing', true)
      const shared = await chat(page, 'Launch plan (shared)', launch)
      expect(shared.shared).toBeTruthy()
      await project(page, 'Budget', 'finance')
      await page.goto('/projects')
      await expect(items(page)).toHaveCount(2)

      // no shared chats: the plain confirm; cancel keeps it
      let menu = await openCard(page, 'Budget', vp.phone)
      await menu.getByRole('menuitem', { name: t['common.delete'] }).click()
      let dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading')).toHaveText(translate('ko', 'projects.deleteTitle', { name: 'Budget' }))
      await expect(dialog).toContainText(t['projects.deleteBody'])
      await expect(dialog.getByTestId('project-delete-shared')).toHaveCount(0)
      await dialog.getByRole('button', { name: t['common.cancel'], exact: true }).click()
      await expect(dialog).toHaveCount(0)
      await expect(items(page)).toHaveCount(2)

      // shared chats: the sentence that says they go to their creators' trash, by the trash's name (no red line); delete
      menu = await openCard(page, 'Launch', vp.phone)
      await menu.getByRole('menuitem', { name: t['common.delete'] }).click()
      dialog = page.getByRole('dialog')
      await expect(dialog).toContainText(translate('ko', 'projects.deleteBodyShared', { days: 7, trash: t['sidebar.trash'] }))
      await expect(dialog.getByTestId('project-delete-shared')).toHaveCount(0)
      await audit(page, 'delete confirm with shared chats')
      await dialog.getByTestId('dialog-confirm').click()
      await expect(dialog).toHaveCount(0)
      await expect(items(page)).toHaveCount(1)
      await expect(card(page, 'Launch')).toHaveCount(0)
      expect((await page.request.get(`/api/projects/${launch}`)).status()).toBe(404)
      // the shared chat (mine) is in my trash now, mine alone and without project
      const trash = ((await (await page.request.get('/api/chats?trash=1')).json()) as { items: { id: string; projectId: string | null; shared?: unknown }[] }).items
      expect(trash.filter((c) => c.id === shared.id).map((c) => [c.projectId, c.shared])).toEqual([[null, undefined]])
      // the keyboard is on the card that is left, not lost on the page
      if (!vp.phone) await expect(card(page, 'Budget').getByRole('link')).toBeFocused()
    })

    if (!vp.phone)
      test('keyboard: the "…" comes after the card\'s link, Enter opens the menu, Esc closes it and gives the keyboard back', async ({ page }) => {
        await reset(page)
        await signIn(page)
        await project(page, 'Launch', 'marketing')
        await page.goto('/projects')
        await card(page, 'Launch').getByRole('link').focus()
        await page.keyboard.press('Tab')
        const more = card(page, 'Launch').getByTestId('project-card-menu')
        await expect(more).toBeFocused()
        await expect(more).toHaveAccessibleName(translate('ko', 'rooms.menu.rowLabel', { name: 'Launch' }))
        await expect(more).toHaveCSS('opacity', '1')
        await page.keyboard.press('Enter')
        await expect(card(page, 'Launch').getByRole('menuitem').first()).toBeFocused()
        await page.keyboard.press('Escape')
        await expect(card(page, 'Launch').getByRole('menu')).toHaveCount(0)
        await expect(more).toBeFocused()
      })

    test('the cards: one height whatever their instructions, who sees it in place of the folder, and plain words on top', async ({ page }) => {
      await reset(page)
      await signIn(page)
      // three team projects with Bob in each, so one row under 팀 프로젝트: long instructions (clamped to two lines), none
      // at all, one short line under a name long enough to wrap; and Solo, mine only, under 내 프로젝트 (a project only I
      // see goes there, docs/DECISIONS.md "Projects: a place of their own")
      const bob = [{ subjectType: 'user' as const, subjectId: 'bob' }]
      const make = async (name: string, instructions: string, scope: 'team' | 'personal' = 'team') =>
        expect((await post(page, '/api/projects', { name, scope, instructions, participants: scope === 'team' ? bob : [] })).status()).toBe(201)
      const budget = 'Budget for next year, with every team\'s numbers and the board\'s notes in one place'
      await make('Launch', 'Plan the spring launch together: the dates, who does what and the first draft of the press kit, all in one place. Answer in short bullet points.')
      await make('Hiring', '')
      await make(budget, 'Draft next year\'s budget.')
      await make('Solo', 'Notes for myself.', 'personal')
      await page.goto('/projects')
      // the page's one line of what projects are: on a computer (a phone has "+" in its top bar and no intro: QA TC-254)
      await expect(page.getByText(t['projects.desc'], { exact: true })).toHaveCount(vp.phone ? 0 : 1)
      const cards = items(page)
      await expect(cards).toHaveCount(4)
      await expect(page.getByTestId('projects-section-team').getByTestId(/^project-(card|row)$/)).toHaveCount(3)
      await expect(page.getByTestId('projects-section-mine').getByTestId(/^project-(card|row)$/)).toHaveCount(1)
      await expect(page.getByTestId('projects-section-mine')).toContainText('Solo')

      if (vp.phone) {
        // a phone's rows (QA TC-380): no instructions and no "지침이 없어요." on the list (the project's page has them)
        await expect(page.getByTestId('project-card-about')).toHaveCount(0)
        await expect(page.getByText(t['projects.noInstructions'])).toHaveCount(0)
        await expect(page.getByText('Draft next year\'s budget.')).toHaveCount(0)
      } else {
        // no instructions: the project page's own words, in the same two lines' room
        await expect(card(page, 'Hiring').getByTestId('project-card-about')).toHaveText(t['projects.noInstructions'])
        await expect(card(page, 'Budget').getByTestId('project-card-about')).toHaveText('Draft next year\'s budget.')
      }
      // who sees it, as the project page's 멤버 line counts (the owner reads its own people): no folder path
      await expect(card(page, 'Launch').getByTestId('project-card-who')).toHaveText(translate('ko', 'projects.whoMembers', { n: 2 }))
      await expect(card(page, 'Hiring').getByTestId('project-card-who')).toHaveText(translate('ko', 'projects.whoMembers', { n: 2 }))
      await expect(card(page, 'Solo').getByTestId('project-card-who')).toHaveText(t['chat.whoMe'])
      for (const c of await cards.all()) await expect(c).not.toContainText('projects/')

      const box = async (name: string) => (await card(page, name).getByRole('link').boundingBox())!
      const [launch, hiring, long] = [await box('Launch'), await box('Hiring'), await box('Budget')]
      const nameHeight = async (name: string) => (await card(page, name).getByText(name, { exact: true }).boundingBox())!.height
      if (vp.phone) {
        // one row per project, one under another, from the screen's edge, all as tall: the long name is cut to one line
        expect(new Set([launch, hiring, long].map((b) => Math.round(b.x))).size).toBe(1)
        expect(Math.round(launch.x)).toBe(0)
        expect(new Set([launch, hiring, long].map((b) => Math.round(b.width))).size).toBe(1)
        const rows = [launch, hiring, long].sort((a, b) => a.y - b.y)
        expect(rows.every((b, i) => i === 0 || b.y >= rows[i - 1].y + rows[i - 1].height)).toBe(true)
        // (the first row has no hairline above it: 1 px less)
        const heights = [launch, hiring, long].map((b) => b.height)
        expect(Math.max(...heights) - Math.min(...heights)).toBeLessThanOrEqual(1.5)
        expect(Math.round(launch.height)).toBeGreaterThanOrEqual(48)
        expect(Math.round(await nameHeight(budget))).toBe(Math.round(await nameHeight('Launch')))
      } else {
        // the long name takes more than one line
        expect(await nameHeight(budget)).toBeGreaterThan((await nameHeight('Launch')) * 1.5)
        // a card without instructions, or with one short line, is as tall as one with two lines
        expect(Math.round(hiring.height)).toBe(Math.round(launch.height))
        // three in one row, all as tall as the card with the long name
        expect(new Set([launch, hiring, long].map((b) => Math.round(b.y))).size).toBe(1)
        expect(new Set([launch, hiring, long].map((b) => Math.round(b.height))).size).toBe(1)
      }
      await audit(page, 'project cards')
    })
  })

  test.describe(`move a chat from its row in the sidebar at ${vp.name}`, () => {
    test.use(vp.use)

    /** the history's row of the chat with this title (the drawer on a phone), its "…" opened */
    async function rowMenu(page: Page, title: string): Promise<{ row: Locator; menu: Locator }> {
      const list = await chatList(page)
      const row = list.getByRole('listitem').filter({ hasText: title })
      await row.hover()
      await row.getByRole('button', { name: t['chat.menu'], exact: true }).click()
      const menu = row.getByRole('menu')
      await expect(menu).toBeVisible()
      return { row, menu }
    }

    test('"프로젝트로 옮기기" opens the move dialog; the chat moves, and its row then says "프로젝트 바꾸기"', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page, 'Launch', 'marketing')
      const c = await chat(page, 'Competitor notes')
      await page.goto('/')
      let { row, menu } = await rowMenu(page, 'Competitor notes')
      // (no 폴더로 옮기기: the 트리나 list's own folders left the screen, docs/DECISIONS.md "Projects: a place of their own";
      // 공유 opens the Share dialog for a chat outside projects, docs/DECISIONS.md "Chats shared with people and groups")
      await expect(menu.getByRole('menuitem')).toHaveText([t['chat.pin'], t['sidebarSections.moveTo'], t['rooms.menu.copyLink'], t['chat.rename'], t['chat.project.add'], t['chat.share.menu'], t['chat.fork'], t['common.delete']])
      await audit(page, 'chat row menu open')
      await menu.getByRole('menuitem', { name: t['chat.project.add'] }).click()
      // the dialog is named by the item that opened it (QA TC-1086)
      const dialog = page.getByRole('dialog', { name: t['chat.project.add'] })
      await expect(dialog).toBeVisible()
      await dialog.getByRole('radio', { name: /Launch/ }).check()
      await audit(page, 'move dialog')
      await dialog.getByTestId('chat-project-save').click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText(translate('ko', 'chat.project.moved', { name: 'Launch' }))).toBeVisible()
      await expect.poll(async () => ((await (await page.request.get(`/api/chats/${c.id}`)).json()) as { projectId: string | null }).projectId).toBe(id)
      // a computer: the keyboard back on the row's "…"
      if (!vp.phone) await expect(row.getByRole('button', { name: t['chat.menu'], exact: true })).toBeFocused()
      ;({ row, menu } = await rowMenu(page, 'Competitor notes'))
      await expect(menu.getByRole('menuitem', { name: t['chat.project.change'] })).toBeVisible()
      // the chat itself now names its project before its title (Esc closes the menu: on a phone it is a sheet over a scrim)
      await page.keyboard.press('Escape')
      await expect(menu).toHaveCount(0)
      await row.getByRole('link').click()
      await expect(page.getByTestId('chat-project')).toHaveText('Launch')
    })

    test('a shared project chat has no move in its row\'s "…" (it stays in its project)', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const id = await project(page, 'Launch', 'marketing', true)
      const shared = await chat(page, 'Launch plan (shared)', id)
      expect(shared.shared).toBeTruthy()
      await chat(page, 'Competitor notes')
      await page.goto('/')
      const { menu } = await rowMenu(page, 'Launch plan (shared)')
      // mine: the pin, the link, rename and delete, never the move (a project's chat stays in its project)
      await expect(menu.getByRole('menuitem')).toHaveText([t['chat.pin'], t['sidebarSections.moveTo'], t['rooms.menu.copyLink'], t['chat.rename'], t['chat.continuePrivately'], t['common.delete']])
      await expect(menu.getByTestId('chat-row-move')).toHaveCount(0)
      await audit(page, 'shared chat row menu open')
    })
  })
}

// docs/DECISIONS.md "Project contents only for members": the owner's card of a team project she is not in has Rename,
// Members and Delete; deleting moves it to the trash (the card stays and says so), deleting again is for good; a team
// project nobody active is in says "남은 멤버 없음" (a trashed one says only "휴지통에 있음", QA TC-1012); its instructions do not come, so the card says "멤버만 내용을 볼 수
// 있어요." with a lock, never "지침이 없어요.". SHOTS_DIR set: the list as an admin who is not in it, as a picture.
// (a computer's cards only: a phone's 프로젝트 tab lists plain rows without a "…", see above)
for (const vp of [{ name: '1440', phone: false, use: { viewport: { width: 1440, height: 900 }, reducedMotion: 'reduce' as const } }]) {
  test.describe(`a project the owner is not in, on the list at ${vp.name}`, () => {
    test.use(vp.use)

    test('Rename, Members, Move to trash; then no card (Files › Trash has it, where it goes for good); no active members said on the card', async ({ page }) => {
      await reset(page)
      await signIn(page)
      const falcon = ((await (await post(page, '/__test/project', { name: 'Falcon', by: 'bob' })).json()) as { id: string }).id
      // Bob's account switched off: nobody active is in Kite any more
      await post(page, '/__test/project', { name: 'Kite', by: 'bob', participants: [] })
      await page.goto('/projects')
      await expect(items(page)).toHaveCount(2)
      expect((await patch(page, '/api/admin/users/bob', { status: 'disabled' })).ok()).toBeTruthy()
      await page.reload()
      await expect(card(page, 'Kite').getByTestId('project-card-who')).toHaveText(t['projects.noMembers'])
      await expect(card(page, 'Falcon')).not.toContainText('멤버가 아니')
      expect((await patch(page, '/api/admin/users/bob', { status: 'active' })).ok()).toBeTruthy()
      await page.reload()
      await expect(card(page, 'Falcon').getByTestId('project-card-state')).toHaveCount(0)
      let menu = await openCard(page, 'Falcon', vp.phone)
      await expect(menu.getByRole('menuitem')).toHaveText([t['rooms.menu.copyLink'], t['chat.rename'], t['projects.participants'], t['files.moveToTrash']])
      await audit(page, 'card menu of a project the owner is not in')
      // Members: the dialog over the list
      await menu.getByRole('menuitem', { name: t['projects.participants'] }).click()
      await expect(page.getByTestId('project-members-dialog')).toBeVisible()
      // one count (no second list of the same people for whoever changes them: QA TC-1065)
      await expect(page.getByTestId('project-access-summary')).toHaveText(translate('ko', 'projects.whoMembers', { n: 1 }))
      await expect(page.getByTestId('project-people-count')).toHaveCount(0)
      await page.getByRole('dialog').getByRole('button', { name: t['common.cancel'], exact: true }).click()
      // Move to trash: with its files and chats; she is not a member, so its card goes (QA TC-1061)
      menu = await openCard(page, 'Falcon', vp.phone)
      await menu.getByRole('menuitem', { name: t['files.moveToTrash'] }).click()
      let dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading')).toHaveText(translate('ko', 'projects.trashTitle', { name: 'Falcon' }))
      // (the team's trash days known: the sentence with them, as the server's /api/me sends them)
      await expect(dialog).toContainText(translate('ko', 'projects.trashBodyDays', { days: 30, files: t['files.title'], trash: t['files.trash'] }))
      await expect(dialog.getByTestId('project-delete-trash-folder')).toHaveCount(0)
      await audit(page, 'move to the trash confirm')
      await dialog.getByTestId('dialog-confirm').click()
      await expect(card(page, 'Falcon')).toHaveCount(0)
      await expect(items(page)).toHaveCount(1)
      // Files › Trash: one row, the project; for good from there
      await page.goto('/files?view=trash')
      const row = page.locator('[data-testid="trash-item"][data-kind="project"]').filter({ hasText: 'Falcon' })
      await expect(row.getByTestId('trash-where')).toHaveText(t['projects.title'])
      await row.getByTestId('trash-project-delete').click()
      dialog = page.getByRole('dialog')
      await expect(dialog.getByRole('heading')).toHaveText(translate('ko', 'projects.deleteForGoodTitle', { name: 'Falcon' }))
      await expect(dialog.getByTestId('dialog-confirm')).toHaveText(t['projects.deleteForGood'])
      await dialog.getByTestId('dialog-confirm').click()
      await expect(row).toHaveCount(0)
      expect((await page.request.get(`/api/projects/${falcon}?manage=1`)).status()).toBe(404)
    })

    test('an admin who is not in it: a lock and "멤버만 내용을 볼 수 있어요." in place of its instructions, as tall as the others', async ({ page }) => {
      await reset(page, { withAdmin: true })
      await signIn(page, { username: 'dana', password: 'dana password 1' })
      // Bob's project with instructions Dana does not get, and her own one without any
      await post(page, '/__test/project', { name: 'Falcon', by: 'bob', instructions: 'Falcon: answer in short bullet points.' })
      expect((await post(page, '/api/projects', { name: 'Launch', scope: 'team', instructions: '' })).status()).toBe(201)
      await page.goto('/projects')
      await expect(items(page)).toHaveCount(2)
      if (vp.phone) {
        // a phone's row (QA TC-380): a lock after the name, its words for screen readers; no instructions on any row
        await expect(card(page, 'Falcon').locator('svg.lucide-lock')).toBeVisible()
        await expect(card(page, 'Falcon')).toContainText(t['projects.cardMembersOnly'])
        await expect(card(page, 'Launch').locator('svg.lucide-lock')).toHaveCount(0)
        await expect(page.getByTestId('project-card-about')).toHaveCount(0)
        await expect(card(page, 'Falcon')).not.toContainText('short bullet points')
        await expect(page.getByText(t['projects.noInstructions'])).toHaveCount(0)
        const rowBox = async (name: string) => (await card(page, name).getByRole('link').boundingBox())!
        // as tall as each other (the first row has no hairline above it: 1 px less)
        expect(Math.abs((await rowBox('Falcon')).height - (await rowBox('Launch')).height)).toBeLessThanOrEqual(1.5)
        await audit(page, 'rows of a project the admin is not in')
        if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/projects-not-a-member-${vp.name}-light.png` })
        return
      }
      const about = (name: string) => card(page, name).getByTestId('project-card-about')
      await expect(about('Falcon')).toHaveText(t['projects.cardMembersOnly'])
      await expect(about('Falcon').locator('svg')).toHaveCount(1)
      await expect(card(page, 'Falcon')).not.toContainText(t['projects.noInstructions'])
      await expect(card(page, 'Falcon')).not.toContainText('short bullet points')
      // her own project without instructions still says so
      await expect(about('Launch')).toHaveText(t['projects.noInstructions'])
      const box = async (name: string) => (await card(page, name).getByRole('link').boundingBox())!
      expect(Math.round((await box('Falcon')).height)).toBe(Math.round((await box('Launch')).height))
      // the lock on the line's first line, not on a line of its own
      const lock = (await about('Falcon').locator('svg').boundingBox())!
      const line = (await about('Falcon').boundingBox())!
      expect(lock.y - line.y).toBeLessThan(line.height / 2)
      await audit(page, 'cards of a project the admin is not in')
      if (process.env.SHOTS_DIR) await page.screenshot({ path: `${process.env.SHOTS_DIR}/projects-not-a-member-${vp.name}-light.png` })
    })
  })
}
