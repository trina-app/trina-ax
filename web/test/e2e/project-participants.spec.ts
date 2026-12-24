// Projects live only in projects/ (docs/DECISIONS.md "Projects live only in projects/", "Project members in one
// panel"): a member makes a team project with the people they choose and reads how many see it; the creator adds
// someone later from the 멤버 line of the project page and a confirm says what they will see first; taking someone out
// saves at once; deleting it takes it to the trash with its folder. Someone who cannot change the members reads who does;
// the list card's ⋯ 멤버 and /projects/:id?members=1 open the same dialog. The team setting can keep team projects to
// admins. Members only (docs/DECISIONS.md "Project contents only for members"): every count is its members, the owner
// and admins only when they are members; other settings of its folder have × in the dialog, those inside the caller
// may not read are counted; someone who manages it without being a member reads no numbers of what is in it.
import { expect, test, type Browser, type Page } from '@playwright/test'
import { CSRF_HEADER } from '@mycel/shared/api'
import { reset, signIn } from './helpers'

const H = { [CSRF_HEADER]: '1' }
const BOB = { username: 'bob', password: 'bob password 1' }

/** two more members (Sora, Jiwoo) and a group with Bob and Sora in it, made by the owner */
async function seed(page: Page) {
  for (const [id, name] of [['sora', '김소라'], ['jiwoo', '이지우']] as const)
    expect((await page.request.post('/api/admin/users', { headers: H, data: { id, username: id, name, role: 'member', groupIds: [], temporaryPassword: `${id}-Password-1` } })).ok()).toBeTruthy()
  const g = await page.request.post('/api/admin/groups', { headers: H, data: { name: '영업', memberIds: ['bob', 'sora'] } })
  const gid = ((await g.json()) as { id: string }).id
  for (const id of ['bob', 'sora']) expect((await page.request.patch(`/api/admin/users/${id}`, { headers: H, data: { groupIds: [gid] } })).ok()).toBeTruthy()
}
async function asBob(browser: Browser): Promise<Page> {
  const ctx = await browser.newContext({ locale: 'ko-KR', viewport: { width: 1360, height: 860 }, serviceWorkers: 'block' })
  const b = await ctx.newPage()
  await signIn(b, BOB)
  return b
}

/** "+ 새 프로젝트" in the projects list: the name only, made mine, its page opened */
async function makeMine(p: Page, name: string) {
  await p.goto('/projects')
  await p.getByTestId('projects-panel-new').click()
  await p.getByTestId('project-name').fill(name)
  await p.getByTestId('project-create').click()
  await expect(p.getByRole('heading', { level: 1, name })).toBeVisible()
}
/** 멤버 추가's 공유하기: the dialog itself says what sharing does and that it can't go back; no second confirm (QA TC-1069) */
async function shareConfirmed(p: Page) {
  // new chats are shared with them from now on; it cannot go back (docs/DECISIONS.md "Team project chats shared by default")
  await expect(p.getByTestId('project-share-note')).toContainText('지금부터 여기서 시작하는 채팅도 함께 봐요.')
  await expect(p.getByTestId('project-share-note')).toContainText('다시 나만 보는 프로젝트로 되돌릴 수 없어요.')
  // no folder sentence
  await expect(p.getByRole('dialog')).not.toContainText('프로젝트 폴더로 옮겨')
  await p.getByTestId('project-share-confirm').click()
  await expect(p.getByRole('dialog')).toHaveCount(0)
}

test('the owner\'s case: every count is the members, the owner and admins only when chosen; the owner sees it without being in it', async ({ page, browser }) => {
  // the owner, another admin (Eve) and Dana, who makes the project with a group of three she is in
  await reset(page, { withAdmin: true })
  await signIn(page)
  await seed(page)
  const g = await page.request.post('/api/admin/groups', { headers: H, data: { name: '리드', memberIds: ['dana', 'bob', 'sora'] } })
  const lead = ((await g.json()) as { id: string }).id
  for (const id of ['dana', 'bob', 'sora']) expect((await page.request.patch(`/api/admin/users/${id}`, { headers: H, data: { groupIds: [lead] } })).ok()).toBeTruthy()
  const ctx = await browser.newContext({ locale: 'ko-KR', viewport: { width: 1440, height: 900 }, serviceWorkers: 'block' })
  const d = await ctx.newPage()
  await signIn(d, { username: 'dana', password: 'dana password 1' })
  // a new project is mine, by its name only (docs/DECISIONS.md "Making a project"); 멤버 추가 makes it the team's
  await makeMine(d, '견적서 제작')
  await d.getByTestId('project-share').click()
  await d.getByTestId('project-participants-search').fill('리드')
  await d.getByTestId(`participant-add-group-${lead}`).click()
  // Dana, who is in the group too, counts once: 3 members, and nothing about the owner and Eve
  await expect(d.getByTestId('project-access-summary')).toHaveText('3명')
  await shareConfirmed(d)
  await expect(d.getByRole('heading', { level: 1, name: '견적서 제작' })).toBeVisible()
  const id = d.url().split('/').pop()!
  // the title row: their faces and Share (docs/DECISIONS.md "Share in the project's title row")
  await expect(d.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(3)
  await d.getByTestId('project-share').click()
  // one count, me included, the same as the Add people dialog's; no second list of the same people (QA TC-1065)
  await expect(d.getByTestId('project-access-summary')).toHaveText('3명')
  await expect(d.getByTestId('project-people-count')).toHaveCount(0)
  await expect(d.getByTestId('project-access-summary-role')).toHaveCount(0)
  await ctx.close()

  // Bob, a member in the group (not its creator): the same 3
  const b = await asBob(browser)
  await b.goto(`/projects/${id}`)
  await expect(b.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(3)
  const seen = (await (await b.request.get(`/api/projects/${id}`)).json()) as Record<string, unknown>
  expect(seen.audience).toBe(3)
  expect(seen).not.toHaveProperty('audienceSplit')
  await b.context().close()

  // the owner: not in it. Without manage it is not hers to read; with it, its name and count, nothing of its contents
  expect((await page.request.get(`/api/projects/${id}`)).status()).toBe(404)
  const managed = (await (await page.request.get(`/api/projects/${id}?manage=1`)).json()) as Record<string, unknown>
  expect(managed).toMatchObject({ member: false, canManage: true, instructions: '', audience: 3, membersEditable: true })
})

test('a member makes a team project with a person, then adds one more: the confirm says what they will see', async ({ page, browser }) => {
  await reset(page)
  await signIn(page)
  await seed(page)
  const b = await asBob(browser)
  // a new project: its name only, mine first, no folder to choose; who sees it is said ("나만 봐요", members later)
  await b.goto('/projects')
  await b.getByTestId('projects-panel-new').click()
  const dialog = b.getByRole('dialog')
  await expect(dialog.getByTestId('project-who')).toHaveText('나만 봐요. 멤버는 나중에 추가할 수 있어요.')
  await expect(dialog.getByTestId('project-folder')).toHaveCount(0)
  await dialog.getByTestId('project-name').fill('주간 보고')
  await dialog.getByTestId('project-create').click()
  await expect(b.getByRole('heading', { level: 1, name: '주간 보고' })).toBeVisible()
  // 멤버 추가: I am always in it (no × to take me out)
  await b.getByTestId('project-share').click()
  await expect(b.getByTestId('participant-user-bob')).toContainText('나')
  await expect(b.getByTestId('participant-remove-user-bob')).toHaveCount(0)
  // the search lists everyone I can add, my own group (부서) too; typing narrows it
  await b.getByTestId('project-participants-search').click()
  await expect(b.getByTestId('project-participants-results').getByText('영업', { exact: true })).toBeVisible()
  await expect(b.getByTestId('participant-add-user-jiwoo')).toBeVisible()
  // a member reads no group's people: my group says it is mine; I am listed as already in (추가됨), not to add again
  await expect(b.locator('[data-testid^="participant-add-group-"]').filter({ hasText: '영업' })).toContainText('영업내 부서')
  await expect(b.getByTestId('participant-add-user-bob')).toBeDisabled()
  await expect(b.getByTestId('participant-add-user-bob')).toContainText('추가됨')
  await b.getByTestId('project-participants-search').fill('소라')
  await expect(b.getByTestId('participant-add-user-jiwoo')).toHaveCount(0)
  await b.getByTestId('participant-add-user-sora').click()
  await expect(b.getByTestId('participant-user-sora')).toBeVisible()
  await expect(b.getByTestId('project-access-summary')).toHaveText('2명')
  await shareConfirmed(b)
  await expect(b.getByRole('heading', { level: 1, name: '주간 보고' })).toBeVisible()
  const id = b.url().split('/').pop()!

  // the title row shows who is in it (Bob and Sora: the owner is no member); the edit dialog no longer holds the members
  await expect(b.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(2)
  await b.getByTestId('project-menu').click()
  await b.getByTestId('project-edit').click()
  await expect(b.getByRole('dialog').getByTestId('project-participants')).toHaveCount(0)
  await b.getByRole('dialog').getByRole('button', { name: '취소' }).click()

  // someone else put a file there; Bob adds Jiwoo with Share: what she will see, in place
  expect((await page.request.post('/__test/file', { data: { path: 'projects/주간 보고/notes.md', text: '# notes\n' } })).ok()).toBeTruthy()
  expect((await page.request.post('/__test/file', { data: { path: 'projects/주간 보고/skills/견적서/SKILL.md', text: '---\nname: 견적서\ndescription: 견적서 초안\n---\n' } })).ok()).toBeTruthy()
  await b.getByTestId('project-share').click()
  await expect(b.getByRole('dialog')).toContainText('멤버 · 주간 보고')
  await expect(b.getByTestId('participant-user-bob')).toHaveAttribute('data-state', 'fixed')
  await expect(b.getByTestId('participant-user-sora')).toHaveAttribute('data-state', 'member')
  await b.getByTestId('project-participants-search').fill('지우')
  await b.getByTestId('participant-add-user-jiwoo').click()
  await expect(b.getByTestId('participant-user-jiwoo')).toHaveAttribute('data-state', 'new')
  // one press (QA TC-3092): what Jiwoo will see is in place before Save, no confirm after it
  const inline = b.getByTestId('project-widen-inline')
  await expect(inline).toContainText('1명이 새로 이 프로젝트를 보게 돼요.')
  await expect(inline).toContainText('파일 1개 (다른 사람이 올린 1개 포함)')
  // the project's skills by name: the people added use them in its chats
  await expect(inline).toContainText('프로젝트 스킬 1개(견적서)도 1명이 더 쓰게 돼요')
  await b.getByTestId('project-members-save').click()
  await expect(b.getByRole('dialog')).toHaveCount(0)
  const access = await (await b.request.get(`/api/projects/${id}/access`)).json() as { participants: { subjectId: string }[] }
  expect(access.participants.map((x) => x.subjectId)).toEqual(['bob', 'sora', 'jiwoo'])
  await expect(b.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(3)

  // taking someone out: struck through until the save, then a confirm that names who loses access (QA TC-1067)
  await b.getByTestId('project-share').click()
  await b.getByTestId('participant-remove-user-sora').click()
  await expect(b.getByTestId('participant-user-sora')).toHaveAttribute('data-state', 'removed')
  await b.getByTestId('project-members-save').click()
  await expect(b.getByTestId('project-narrow-line')).toHaveText('1명이 더 이상 볼 수 없어요: 김소라')
  await b.getByTestId('dialog-confirm').click()
  await expect(b.getByRole('dialog')).toHaveCount(0)
  expect(((await (await b.request.get(`/api/projects/${id}/access`)).json()) as { participants: { subjectId: string }[] }).participants.map((x) => x.subjectId)).toEqual(['bob', 'jiwoo'])
  await expect(b.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(2)

  // deleting it moves it to the trash with its folder (no box to tick); its creator keeps it there, with Restore (QA TC-1062)
  await b.getByTestId('project-menu').click()
  await b.getByTestId('project-delete').click()
  await expect(b.getByRole('dialog')).toContainText("'주간 보고' 프로젝트를 휴지통으로 옮길까요?")
  // the team's trash days known (the mock's /api/me sends them as the server does, de3956d9d0): the sentence with them,
  // where it stays and for how long (78d10928ca)
  await expect(b.getByRole('dialog')).toContainText('멤버는 이 프로젝트의 파일과 공유 채팅을 열 수 없어요. 드라이브 › 휴지통에 30일 동안 남고, 그동안 관리자나 만든 사람이 되돌릴 수 있어요.')
  await expect(b.getByTestId('project-delete-trash-folder')).toHaveCount(0)
  await b.getByTestId('dialog-confirm').click()
  await expect(b.getByTestId('project-in-trash')).toBeVisible()
  await expect(b.getByTestId('project-restore')).toBeVisible()
  await expect(b.getByTestId('project-delete-for-good')).toHaveCount(0)
  expect((await page.request.get(`/api/files/tree?path=${encodeURIComponent('projects/주간 보고')}`)).status()).toBe(404)
  await b.context().close()
})

test('who cannot change the members reads who does; the list card\'s ⋯ 멤버 and ?members=1 open the dialog', async ({ page, browser }) => {
  await reset(page)
  await signIn(page)
  const r = await page.request.post('/api/projects', { headers: H, data: { name: '견적', scope: 'team', participants: [{ subjectType: 'user', subjectId: 'bob' }], instructions: '' } })
  const id = ((await r.json()) as { id: string }).id
  // Bob is in it but did not make it: no Share; the faces open the list, which says who changes the members, by name;
  // no ⋯ 멤버
  const b = await asBob(browser)
  await b.goto(`/projects/${id}`)
  await expect(b.getByTestId('project-people-header').getByTestId('project-header-face')).toHaveCount(2)
  await expect(b.getByTestId('project-share')).toHaveCount(0)
  await b.getByTestId('project-header-open').click()
  await expect(b.getByRole('dialog').getByTestId('project-members-locked')).toHaveText('멤버는 Olga님(만든 사람)이나 관리자가 바꿔요.')
  await b.getByRole('dialog').getByRole('button', { name: '닫기' }).first().click()
  await b.goto(`/projects/${id}?members=1`)
  await expect(b.getByTestId('project-share-row')).toBeVisible()
  await expect(b.getByRole('dialog')).toHaveCount(0)
  await expect(b).toHaveURL(new RegExp(`/projects/${id}$`))
  await b.goto('/projects')
  await b.locator('li').filter({ has: b.getByTestId('projects-panel-row') }).first().hover()
  await b.getByTestId('projects-panel-menu').first().click()
  await expect(b.getByTestId('projects-panel-members')).toHaveCount(0)
  await b.context().close()

  // the creator: ⋯ 멤버 on the list opens the members without leaving it
  await page.goto('/projects')
  await page.getByTestId('projects-panel-row').first().hover()
  await page.getByTestId('projects-panel-menu').first().click()
  await page.getByTestId('projects-panel-members').click()
  await expect(page.getByRole('dialog')).toContainText('멤버 · 견적')
  await expect(page.getByTestId('participant-user-bob')).toHaveAttribute('data-state', 'member')
  await page.getByRole('dialog').getByRole('button', { name: '취소' }).click()
  await expect(page).toHaveURL(/\/projects$/)
  // and /projects/:id?members=1 opens it on the page; closing it drops the parameter
  await page.goto(`/projects/${id}?members=1`)
  await expect(page.getByRole('dialog')).toContainText('멤버 · 견적')
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
})

test('a team that lets only admins make team projects: a member makes a personal one', async ({ page, browser }) => {
  await reset(page)
  await signIn(page)
  expect((await page.request.patch('/api/admin/settings', { headers: H, data: { projectCreators: 'admins' } })).ok()).toBeTruthy()
  const b = await asBob(browser)
  await b.goto('/projects?new=1')
  // the name-only dialog says it stays mine, without "members later"
  await expect(b.getByRole('dialog').getByTestId('project-who')).toHaveText('나만 봐요.')
  await expect(b.getByTestId('project-kind-team')).toHaveCount(0)
  await b.context().close()
  // the switch in Team settings
  await page.goto('/admin/settings')
  await expect(page.getByTestId('team-project-creators')).toHaveAttribute('data-on', 'false')
})

test('Files: a folder that is a project opens it; no other folder becomes one there', async ({ page }) => {
  await reset(page)
  await signIn(page)
  const r = await page.request.post('/api/projects', { headers: H, data: { name: 'Launch', participants: [], instructions: '' } })
  const id = ((await r.json()) as { id: string }).id
  await page.goto('/files?path=projects')
  await page.getByRole('row').filter({ hasText: 'Launch' }).getByTestId('file-menu').click()
  await page.getByTestId('open-project').click()
  await expect(page).toHaveURL(new RegExp(`/projects/${id}$`))
  await page.goto('/files')
  await page.getByRole('row').filter({ hasText: 'marketing' }).getByTestId('file-menu').click()
  await expect(page.getByRole('menu')).toBeVisible()
  await expect(page.getByTestId('make-project')).toHaveCount(0)
  await expect(page.getByTestId('open-project')).toHaveCount(0)
})

test('members only: another setting of the folder goes with ×, those inside the owner may not read are counted, and adding someone tells no numbers', async ({ page }) => {
  await reset(page)
  await signIn(page)
  await seed(page)
  // Bob's project: Jiwoo reads by another setting of its folder; a folder inside has two settings of its own
  const made = await page.request.post('/__test/project', { data: { name: '견적', by: 'bob', files: { 'plan.md': 'plan' } } })
  const { id } = (await made.json()) as { id: string }
  expect((await page.request.post('/__test/project-rules', { data: { folder: 'projects/견적', others: [{ path: 'projects/견적', subjectType: 'user', subjectId: 'jiwoo', access: 'read' }, { path: 'projects/견적/계약', subjectType: 'user', subjectId: 'sora', access: 'write' }], hidden: 1 } })).ok()).toBeTruthy()
  await page.goto(`/projects/${id}?members=1`)
  const d = page.getByTestId('project-members-dialog')
  await expect(d).toBeVisible()
  // the one on the folder itself: × ; inside: counted only (the owner is no member), never named
  await expect(page.getByTestId('project-other-rule-user-jiwoo')).toContainText('이지우')
  await expect(page.getByTestId('project-other-rules-hidden')).toHaveText('안쪽 폴더 2개는 볼 수 있는 사람이 따로 정해져 있어요')
  await expect(d).not.toContainText('계약')
  await expect(d).not.toContainText('여기서는 바꿀 수 없어요.')
  await expect(d).not.toContainText('폴더 권한에서 보기')
  await expect(page.getByTestId('project-access-summary')).toHaveText('2명')
  await page.getByTestId('project-other-rule-remove-user-jiwoo').click()
  await expect(page.getByTestId('project-other-rule-user-jiwoo')).toHaveAttribute('data-state', 'removed')
  await expect(page.getByTestId('project-access-summary')).toHaveText('1명')
  // Sora added: what she will see is not counted for someone who does not read it
  await page.getByTestId('project-participants-search').fill('소라')
  await page.getByTestId('participant-add-user-sora').click()
  await page.getByTestId('project-members-save').click()
  const confirm = page.getByTestId('project-widen-confirm')
  await expect(confirm).toContainText('이 사람들은 파일과 채팅을 보게 돼요.')
  await expect(confirm).not.toContainText('파일 1개')
  await page.getByTestId('dialog-confirm').click()
  await expect(d).toHaveCount(0)
  const access = (await (await page.request.get(`/api/projects/${id}/access`)).json()) as { participants: { subjectId: string }[]; otherRules: { subjectId: string }[] }
  expect(access.participants.map((x) => x.subjectId)).toEqual(['bob', 'sora'])
  expect(access.otherRules.map((x) => x.subjectId)).toEqual([])
})
