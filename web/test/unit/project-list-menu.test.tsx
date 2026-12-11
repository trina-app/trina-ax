// The "···" on each project of the 프로젝트 list beside the page (components/panels/ProjectsPanel.tsx; the Projects page
// had cards with the same menu until the UX picks of 12-11, docs/decisions/20261212-ux-cuts-places.md: a computer's page
// now only says to pick one), rendered and clicked:
// - what it offers: 이름 바꾸기 and 삭제 only to people who may edit the project (Project.canEdit), 멤버 only to people who
//   may change its members (Project.membersEditable), 링크 복사 to everyone;
// - 멤버 opens the members dialog over the list (components/ProjectMembersDialog.tsx), and a save goes to the project;
// - 링크 복사 copies the project page's full address on this origin and says so;
// - 이름 바꾸기 is the chat rename's small prompt, and the card shows the new name;
// - 삭제 is the project page's own confirm: the sentence that says its shared chats go to their creators' trash (by the
//   trash's own name, no red line) only when it has any (by the server's count now, not the list's), then the delete,
//   and the card goes; the history forgets the
//   project on its private chats; a project that is not found any more (deleted by someone else, or no longer mine to
//   see) just leaves the list, and my chats keep it, as the server does.
// - members only (docs/DECISIONS.md "Project contents only for members"): the list asks with manage=1; the owner's or
//   an admin's card of a project they are not in has 이름 바꾸기, 멤버 and 삭제 (Project.canManage), no "not a member" tag;
//   its instructions do not come, so the card says "멤버만 내용을 볼 수 있어요." with a lock (nothing while it is in the
//   trash), not "지침이 없어요."; a team project nobody active is in says "남은 멤버 없음"; deleting a team project in
//   projects/ moves it to the trash (its own confirm, the card stays and says so), and deleting one in the trash is
//   for good.
import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { useEffect } from 'react'
import { MemoryRouter, Route, Routes, useLocation, useNavigate } from 'react-router-dom'
import type { Chat, Project } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { ProjectList } from '../../src/pages/Projects'
import { ProjectsList } from '../../src/components/panels/ProjectsPanel'
import { DialogHost } from '../../src/components/ui'
import { useChats } from '../../src/store/chats'
import { useProjects } from '../../src/store/projects'
import { useSession } from '../../src/store/session'
import { useUi } from '../../src/store/ui'
import { installDom, mount, removeDom, type FakeElement, type Mounted } from './dom-host'

const ko = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('ko', k, p)
const MINE = '01900000-0000-7000-8000-000000000011', SHARED = '01900000-0000-7000-8000-000000000012', READ_ONLY = '01900000-0000-7000-8000-000000000013'
const NEW = '01900000-0000-7000-8000-000000000014'
const ORIGIN = 'https://team.acme.example'
const project = (id: string, name: string, o: Partial<Project> = {}): Project =>
  ({ id, name, folderPath: `shared/${name.toLowerCase().replace(/ /g, '-')}`, instructions: '', createdBy: null, createdAt: '2026-11-03T00:00:00.000Z', canEdit: true, ...o })
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

let list: Project[] = []
/** the server says the caller may bring a trashed project back (Project.canRestore) */
let restorable = false
/** the server's own view of a project now, where it differs from the list (null: gone) */
let now: Record<string, Project | null> = {}
const calls: { key: string; url: string; body: unknown }[] = []
const copied: string[] = []
const realFetch = globalThis.fetch
const realNavigator = globalThis.navigator
const localeBefore = useLocaleStore.getState().locale
// the list beside the page reads the signed-in person (an admin: the team projects they only manage are listed too)
const me = {
  user: { id: 'alex', username: 'alex', name: 'Alex', email: null, role: 'admin', locale: 'ko', localeChoice: null, mustChangePassword: false, prefs: {} },
  groups: [], team: { name: 'Acme', defaultLocale: 'ko', chatTrashRetentionDays: 7 }, session: { id: '01900000-0000-7000-8000-00000000000a', client: 'web', expiresAt: '2026-12-04T00:00:00.000Z' },
  server: { version: '0', dev: false, deployment: 'hosted' },
}
const sessionBefore = useSession.getState().status
beforeAll(() => {
  installDom()
  useSession.setState({ status: { kind: 'signed-in', me } } as never)
  useLocaleStore.setState({ locale: 'ko' })
  const g = globalThis as Record<string, unknown>
  g.location = { origin: ORIGIN }
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: { ...realNavigator, clipboard: { writeText: async (s: string) => void copied.push(s) } } })
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const key = `${init?.method ?? 'GET'} ${String(input).split('?')[0]}`
    calls.push({ key, url: String(input), body: init?.body ? JSON.parse(String(init.body)) : undefined })
    if (key === 'GET /api/projects') return json(200, { items: list })
    // a new project from the form (?new=1): the server's answer
    if (key === 'POST /api/projects') return json(201, project(NEW, 'Acme beta', { folderPath: 'projects/acme-beta' }))
    // the members dialog (project-members.test.tsx has the rest)
    if (key === 'GET /api/people') return json(200, { people: [{ id: 'mia', name: 'Mia' }, { id: 'sora', name: 'Sora' }] })
    if (key.endsWith('/access')) return json(200, { editable: true, rulesHash: 'h1', people: 3, otherRules: [], participants: [{ subjectType: 'user', subjectId: 'mia', name: 'Mia', creator: true }, { subjectType: 'user', subjectId: 'sora', name: 'Sora' }] })
    if (key === 'POST /api/projects/access-preview') return json(200, { people: 2, added: 0, removed: 1, removedNames: ['Sora'], files: 0, othersFiles: 0, sharedChats: 0, skills: 0 })
    if (key.endsWith('/participants')) {
      // the project as the server says it after the save (the dialog reads it again)
      const pid = key.split('/').at(-2)!
      list = list.map((x) => (x.id === pid ? { ...x, audience: 2 } : x))
      return json(200, { editable: true, rulesHash: 'h2', people: 2, otherRules: [], participants: [{ subjectType: 'user', subjectId: 'mia', name: 'Mia', creator: true }] })
    }
    const id = key.split('/').at(-1)!
    const p = id in now ? now[id] : list.find((x) => x.id === id)
    if (!p && key.startsWith('GET /api/projects/')) return json(404, { error: { code: 'not_found', message: 'not found' } })
    if (key.startsWith('GET /api/projects/')) return json(200, p)
    if (key.startsWith('PATCH /api/projects/') && p) return json(200, { ...p, ...(JSON.parse(String(init!.body)) as object) })
    // a team project in projects/ goes to the trash first (it stays, inTrash); a second DELETE (or any other): for good
    if (key.startsWith('DELETE /api/projects/') && p) {
      now[id] = /^projects\/[^/]+$/.test(p.folderPath) && !p.inTrash ? { ...p, inTrash: true, audience: 0, membersEditable: false, ...(restorable ? { canRestore: true as const } : {}) } : null
      return new Response(null, { status: 204 })
    }
    if (key.startsWith('POST /api/projects/') && key.endsWith('/restore')) {
      const pid = key.split('/').at(-2)!
      const back = { ...(now[pid] ?? list.find((x) => x.id === pid)!), inTrash: false }
      delete (back as Partial<Project>).canRestore
      now[pid] = back
      return json(200, back)
    }
    return json(500, { error: { code: 'internal', message: `no route ${key}` } })
  }) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  Object.defineProperty(globalThis, 'navigator', { configurable: true, writable: true, value: realNavigator })
  delete (globalThis as Record<string, unknown>).location
  removeDom()
  useLocaleStore.setState({ locale: localeBefore })
  useSession.setState({ status: sessionBefore })
})
beforeEach(() => {
  list = [project(MINE, 'Acme launch'), project(SHARED, 'Acme sales', { sharedChats: 2 }), project(READ_ONLY, 'Acme finance', { canEdit: false })]
  now = {}
  restorable = false
  calls.length = 0
  copied.length = 0
  // the list is kept between visits (store/projects.ts managed): each test starts from a first visit
  useProjects.getState().reset()
})

const page = () => mount(<MemoryRouter><ProjectsList /><DialogHost /></MemoryRouter>)
const cards = (m: Mounted) => [...m.container.querySelectorAll('[data-testid="projects-panel-row"]')] as unknown as FakeElement[]
const card = (m: Mounted, name: string) => {
  const c = cards(m).find((x) => x.textContent?.includes(name))
  if (!c) throw new Error(`no card ${name} in ${m.html()}`)
  // the row's link and its "···" are in one <li>
  return (c.closest('li') ?? c) as FakeElement
}
const within = (el: FakeElement, testId: string) => el.querySelector(`[data-testid="${testId}"]`) as FakeElement | null
/** the card's "…" opened: its items as [test id, words] */
async function open(m: Mounted, name: string) {
  await m.click(within(card(m, name), 'projects-panel-menu')!)
  return ([...card(m, name).querySelectorAll('[role="menuitem"]')] as unknown as FakeElement[]).map((e) => [e.getAttribute('data-testid'), e.textContent?.trim()])
}
const loaded = (m: Mounted) => m.until(() => cards(m).length === 3, 'the cards')

describe('the Projects list', () => {
  test('each card has a "…" that names its project; an editor gets rename, copy link and delete, anyone else copy link only', async () => {
    const m = await page()
    try {
      await loaded(m)
      const more = within(card(m, 'Acme launch'), 'projects-panel-menu')!
      expect(more.getAttribute('aria-label')).toBe(ko('rooms.menu.rowLabel', { name: 'Acme launch' }))
      expect(more.getAttribute('aria-haspopup')).toBe('menu')
      // the "…" is beside the card's link, not inside it: the link keeps the whole card
      expect(more.closest('a')).toBeNull()
      expect(card(m, 'Acme launch').querySelector('a')?.getAttribute('href')).toBe(`/projects/${MINE}`)
      expect(await open(m, 'Acme launch')).toEqual([
        ['projects-panel-copy-link', ko('rooms.menu.copyLink')],
        ['projects-panel-rename', ko('chat.rename')],
        ['projects-panel-delete', ko('common.delete')],
      ])
      await m.click(within(card(m, 'Acme launch'), 'projects-panel-menu')!)
      expect(await open(m, 'Acme finance')).toEqual([['projects-panel-copy-link', ko('rooms.menu.copyLink')]])
    } finally {
      await m.unmount()
    }
  })

  test('멤버 for whoever may change the members: the members dialog opens over the list and saves there', async () => {
    list = list.map((p) => (p.id === SHARED ? { ...p, folderPath: 'projects/acme-sales', membersEditable: true, audience: 3 } : p))
    const m = await page()
    try {
      await loaded(m)
      expect(await open(m, 'Acme sales')).toEqual([
        ['projects-panel-copy-link', ko('rooms.menu.copyLink')],
        ['projects-panel-rename', ko('chat.rename')],
        ['projects-panel-members', ko('projects.participants')],
        // a team project in projects/ has its chat room (the list's own item)
        ['projects-panel-room', ko('projects.room.openTip')],
        // a team project in projects/ goes to the trash: the item says so, as its confirm asks (QA TC-1064)
        ['projects-panel-delete', ko('files.moveToTrash')],
      ])
      await m.click(within(card(m, 'Acme sales'), 'projects-panel-members')!)
      await m.until(() => m.find('participant-user-sora'), 'the members dialog')
      expect(m.html()).toContain(ko('projects.membersTitle', { name: 'Acme sales' }))
      await m.click('participant-remove-user-sora')
      // Save waits for the dry run of these picks (QA TC-3092)
      await m.until(() => !m.get('project-members-save').hasAttribute('disabled'), 'Save on', 3000)
      await m.click('project-members-save')
      // taking someone out asks first, by name (QA TC-1067)
      await m.until(() => m.find('project-narrow-line'), 'who loses access')
      expect(m.get('project-narrow-line').textContent).toBe(ko('projects.loseAccess', { n: 1, names: 'Sora' }))
      await m.click('dialog-confirm')
      await m.until(() => !m.find('project-members-dialog'), 'the dialog closed')
      expect(calls.find((c) => c.key === `PUT /api/projects/${SHARED}/participants`)?.body).toEqual({ participants: [], expectedHash: 'h1' })
      expect(useProjects.getState().byId[SHARED]?.audience).toBe(2)
      // still on the list
      expect(cards(m).length).toBe(3)
    } finally {
      await m.unmount()
    }
  })

  test('copy link: the project page\'s full address on this origin, and a toast that says it was copied', async () => {
    const m = await page()
    try {
      await loaded(m)
      // also for someone who may not edit it
      await open(m, 'Acme finance')
      await m.click(within(card(m, 'Acme finance'), 'projects-panel-copy-link')!)
      await m.until(() => copied.length, 'the copy')
      expect(copied).toEqual([`${ORIGIN}/projects/${READ_ONLY}`])
      expect(useUi.getState().toasts.at(-1)?.text).toBe(ko('rooms.menu.linkCopied'))
      // the menu is closed
      expect(card(m, 'Acme finance').querySelector('[role="menu"]')).toBeNull()
      // useCopy's "copied" state ends after 1.5 s: let it end while the page is here, not in a later test file
      await m.settle(1600)
    } finally {
      await m.unmount()
    }
  })

  test('rename: the small prompt with the name in it; the card and the rest of the window show the new one', async () => {
    const m = await page()
    try {
      await loaded(m)
      await open(m, 'Acme launch')
      await m.click(within(card(m, 'Acme launch'), 'projects-panel-rename')!)
      const dialog = await m.until(() => m.container.ownerDocument!.body.querySelector('[role="dialog"]'), 'the prompt')
      expect(dialog.textContent).toContain(ko('chat.rename'))
      expect(dialog.textContent).toContain(ko('projects.name'))
      const field = dialog.querySelector('input') as unknown as FakeElement
      expect((field as unknown as { value: string }).value).toBe('Acme launch')
      await m.type(field, '  Acme launch 2027 ')
      await m.click('dialog-confirm')
      await m.until(() => cards(m).some((c) => c.textContent?.includes('Acme launch 2027')), 'the new name on the card')
      expect(calls.filter((c) => c.key.startsWith('PATCH')).map(({ key, body }) => ({ key, body }))).toEqual([{ key: `PATCH /api/projects/${MINE}`, body: { name: 'Acme launch 2027' } }])
      expect(useProjects.getState().byId[MINE]?.name).toBe('Acme launch 2027')
    } finally {
      await m.unmount()
    }
  })

  test('delete without shared chats: the project page\'s confirm, then the card goes', async () => {
    const chatsBefore = useChats.getState().chats
    const c = (title: string, projectId: string, shared?: boolean): Chat => ({ id: `c-${title}`, projectId, title, engine: 'claude-code', model: null, createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', deletedAt: null, runState: 'idle', ...(shared ? { shared: { by: { id: 'u-bob', name: 'Bob' }, audience: 3, answering: null, mine: true, canDelete: true } } : {}) })
    useChats.setState({ chats: [c('mine', MINE), c('shared', MINE, true), c('elsewhere', SHARED)] })
    const m = await page()
    try {
      await loaded(m)
      await open(m, 'Acme launch')
      await m.click(within(card(m, 'Acme launch'), 'projects-panel-delete')!)
      const dialog = await m.until(() => m.container.ownerDocument!.body.querySelector('[role="dialog"]'), 'the confirm')
      expect(dialog.textContent).toContain(ko('projects.deleteTitle', { name: 'Acme launch' }))
      expect(dialog.textContent).toContain(ko('projects.deleteBody'))
      expect(m.find('project-delete-shared')).toBeNull()
      await m.click('dialog-confirm')
      await m.until(() => cards(m).length === 2, 'the card to go')
      expect(calls.map((c) => c.key)).toContain(`DELETE /api/projects/${MINE}`)
      expect(cards(m).some((c) => c.textContent?.includes('Acme launch'))).toBe(false)
      // the history forgets the project on my chats there (the server took it off them); a shared chat goes by its own event
      expect(useChats.getState().chats.map((c) => [c.title, c.projectId])).toEqual([['mine', null], ['shared', MINE], ['elsewhere', SHARED]])
    } finally {
      await m.unmount()
      useChats.setState({ chats: chatsBefore })
    }
  })

  test('delete with shared chats: the sentence that says they go to their creators\' trash, by its name; cancel keeps the project', async () => {
    const m = await page()
    try {
      await loaded(m)
      await open(m, 'Acme sales')
      await m.click(within(card(m, 'Acme sales'), 'projects-panel-delete')!)
      const dialog = await m.until(() => m.container.ownerDocument!.body.querySelector('[role="dialog"]'), 'the confirm')
      // the trash by the Trina list's name for it (no copy of it in the sentence), the team's days (the default here)
      expect(dialog.textContent).toContain(ko('projects.deleteBodyShared', { days: 7, trash: ko('sidebar.trash') }))
      expect(dialog.textContent).toContain(`"${ko('sidebar.trash')}"`)
      // no red line that says they are deleted for good
      expect(m.find('project-delete-shared')).toBeNull()
      expect(dialog.querySelectorAll('span').some((e) => (e.getAttribute('class') ?? '').includes('text-danger'))).toBe(false)
      const cancel = ([...dialog.querySelectorAll('button')] as unknown as FakeElement[]).find((b) => b.textContent?.trim() === ko('common.cancel'))!
      await m.click(cancel)
      await m.settle()
      expect(calls.some((c) => c.key.startsWith('DELETE'))).toBe(false)
      expect(cards(m).length).toBe(3)
    } finally {
      await m.unmount()
    }
  })

  test('the shared chats sentence goes by the count the server gives now: one started since the list loaded is said', async () => {
    now = { [MINE]: project(MINE, 'Acme launch', { sharedChats: 1 }) }
    const m = await page()
    try {
      await loaded(m)
      await open(m, 'Acme launch')
      await m.click(within(card(m, 'Acme launch'), 'projects-panel-delete')!)
      const dialog = await m.until(() => m.container.ownerDocument!.body.querySelector('[role="dialog"]'), 'the confirm')
      expect(dialog.textContent).toContain(ko('projects.deleteBodyShared', { days: 7, trash: ko('sidebar.trash') }))
      expect(calls.map((c) => c.key)).toContain(`GET /api/projects/${MINE}`)
      // closed, so the next page does not start with it
      await m.click(([...dialog.querySelectorAll('button')] as unknown as FakeElement[]).find((b) => b.textContent?.trim() === ko('common.cancel'))!)
    } finally {
      await m.unmount()
    }
  })

  test('a project not found any more: no confirm, the card goes with a line that says so; my chats keep it', async () => {
    now = { [MINE]: null }
    const chatsBefore = useChats.getState().chats
    useChats.setState({ chats: [{ id: 'c-mine', projectId: MINE, title: 'mine', engine: 'claude-code', model: null, createdAt: '2026-11-03T00:00:00.000Z', updatedAt: '2026-11-03T00:00:00.000Z', deletedAt: null, runState: 'idle' }] })
    const m = await page()
    try {
      await loaded(m)
      await open(m, 'Acme launch')
      await m.click(within(card(m, 'Acme launch'), 'projects-panel-delete')!)
      await m.until(() => cards(m).length === 2, 'the card to go')
      expect(m.container.ownerDocument!.body.querySelector('[role="dialog"]')).toBeNull()
      expect(calls.some((c) => c.key.startsWith('DELETE'))).toBe(false)
      expect(useUi.getState().toasts.at(-1)?.text).toBe(ko('projects.missing'))
      // it may still be there for others (no read access any more): the server keeps it on my chats, so does the history
      expect(useChats.getState().chats[0]?.projectId).toBe(MINE)
      expect(useProjects.getState().byId[MINE]).toBeUndefined()
    } finally {
      await m.unmount()
      useChats.setState({ chats: chatsBefore })
    }
  })
})

describe('members only (docs/DECISIONS.md "Project contents only for members")', () => {
  const OUTSIDE = '01900000-0000-7000-8000-000000000014', ORPHAN = '01900000-0000-7000-8000-000000000015', TRASHED = '01900000-0000-7000-8000-000000000016'
  const outside = (o: Partial<Project> = {}) => project(OUTSIDE, 'Acme legal', { folderPath: 'projects/acme-legal', member: false, canEdit: false, canManage: true, membersEditable: true, audience: 2, ...o })
  // 다른 팀 프로젝트 starts folded: open it
  const loaded4 = async (m: Mounted) => {
    const fold = await m.until(() => m.container.querySelector('[data-testid="projects-other"]')?.querySelector('[data-testid="panel-section-fold"]'), 'the other section')
    if ((fold as unknown as FakeElement).getAttribute('aria-expanded') === 'false') await m.click(fold as unknown as FakeElement)
    return m.until(() => cards(m).length === 4, 'the cards')
  }

  test('the list asks with manage=1; a card of a project I am not in: rename, members, copy link, delete, and no tag', async () => {
    list = [...list, outside()]
    const m = await page()
    try {
      await loaded4(m)
      expect(calls.some((c) => c.key === 'GET /api/projects' && c.url.includes('manage=1'))).toBe(true)
      expect(await open(m, 'Acme legal')).toEqual([
        ['projects-panel-copy-link', ko('rooms.menu.copyLink')],
        ['projects-panel-rename', ko('chat.rename')],
        ['projects-panel-members', ko('projects.participants')],
        ['projects-panel-delete', ko('files.moveToTrash')],
      ])
      expect([ko('files.moveToTrash'), translate('en', 'files.moveToTrash')]).toEqual(['휴지통으로 옮기기', 'Move to trash'])
      // the rename is the small prompt and sends the name only
      await m.click(within(card(m, 'Acme legal'), 'projects-panel-rename')!)
      const dialog = await m.until(() => m.container.ownerDocument!.body.querySelector('[role="dialog"]'), 'the prompt')
      await m.type(dialog.querySelector('input') as unknown as FakeElement, 'Acme legal 2027')
      await m.click('dialog-confirm')
      await m.until(() => cards(m).some((c) => c.textContent?.includes('Acme legal 2027')), 'the new name')
      expect(calls.filter((c) => c.key.startsWith('PATCH /api/projects'))).toEqual([{ key: `PATCH /api/projects/${OUTSIDE}`, url: `/api/projects/${OUTSIDE}`, body: { name: 'Acme legal 2027' } }])
    } finally {
      await m.unmount()
    }
  })

  test('a project I am not in (다른 팀 프로젝트): its row says "멤버만" in place of when and how many chats', async () => {
    list = [...list, outside()]
    const m = await page()
    try {
      await loaded4(m)
      expect(within(card(m, 'Acme legal'), 'projects-panel-meta')!.textContent).toContain(ko('accessTree.membersOnly'))
      expect(ko('accessTree.membersOnly')).toBe('멤버만')
      expect(within(card(m, 'Acme launch'), 'projects-panel-meta')!.textContent).not.toContain(ko('accessTree.membersOnly'))
    } finally {
      await m.unmount()
    }
  })

  test('a team project nobody active is in: "남은 멤버 없음" in place of a count (QA TC-1012)', async () => {
    list = [...list, outside({ id: ORPHAN, name: 'Acme old', folderPath: 'projects/acme-old', audience: 0 })]
    const m = await page()
    try {
      await loaded4(m)
      expect(within(card(m, 'Acme old'), 'projects-panel-meta')!.textContent).toContain(ko('projects.noMembers'))
      expect(ko('projects.noMembers')).toBe('남은 멤버 없음')
    } finally {
      await m.unmount()
    }
  })

  test('delete a team project in projects/ I am not in: "휴지통으로 옮길까요?", then its card goes (Files › Trash has it, QA TC-1061)', async () => {
    list = [...list, outside()]
    const m = await page()
    try {
      await loaded4(m)
      await open(m, 'Acme legal')
      await m.click(within(card(m, 'Acme legal'), 'projects-panel-delete')!)
      const dialog = await m.until(() => m.container.ownerDocument!.body.querySelector('[role="dialog"]'), 'the confirm')
      expect(dialog.textContent).toContain(ko('projects.trashTitle', { name: 'Acme legal' }))
      expect(ko('projects.trashTitle', { name: 'Acme legal' })).toBe("'Acme legal' 프로젝트를 휴지통으로 옮길까요?")
      expect(dialog.textContent).toContain(ko('projects.trashBody'))
      // what happens, and who can bring it back (QA TC-1062: its creator too)
      expect(ko('projects.trashBody')).toBe('관리자나 만든 사람이 되돌릴 때까지 멤버도 파일과 공유 채팅을 열 수 없어요.')
      expect(translate('en', 'projects.trashBody')).toBe("Members can't open its files or shared chats until an admin or its creator restores it.")
      expect(m.get('dialog-confirm').textContent).toBe(ko('files.moveToTrash'))
      // no checkbox to choose the folder: it always goes with the project
      expect(m.find('project-delete-trash-folder')).toBeNull()
      await m.click('dialog-confirm')
      await m.until(() => cards(m).length === 3, 'the card to go')
      expect(calls.filter((c) => c.key === `DELETE /api/projects/${OUTSIDE}`).map((c) => c.url)).toEqual([`/api/projects/${OUTSIDE}`])
    } finally {
      await m.unmount()
    }
  })

  // docs/decisions/20261126-shared-menus.md: the trash says so with Undo when the server says I may bring it back
  for (const may of [true, false])
    test(`to the trash: "moved to the trash"${may ? ' with Undo, which brings it back' : ', no Undo for someone who may not restore it'}`, async () => {
      list = [...list, outside()]
      restorable = may
      useUi.setState({ toasts: [] })
      const m = await page()
      try {
        await loaded4(m)
        await open(m, 'Acme legal')
        await m.click(within(card(m, 'Acme legal'), 'projects-panel-delete')!)
        await m.until(() => m.find('dialog-confirm'), 'the confirm')
        await m.click('dialog-confirm')
        const said = await m.until(() => useUi.getState().toasts.find((x) => x.text === ko('projects.trashedToast', { name: 'Acme legal' })), 'the toast')
        expect(ko('projects.trashedToast', { name: 'Acme legal' })).toBe("'Acme legal' 프로젝트를 휴지통으로 옮겼어요.")
        if (!may) return void expect(said.action).toBeUndefined()
        expect(said.action?.label).toBe(ko('common.undo'))
        said.action!.run()
        await m.until(() => calls.some((c) => c.key === `POST /api/projects/${OUTSIDE}/restore`), 'the restore')
        await m.until(() => useProjects.getState().byId[OUTSIDE]?.inTrash === false, 'out of the trash')
      } finally {
        await m.unmount()
      }
    })

  test('the trash confirm says where it goes and for how many days the team keeps it (QA TC-4971)', async () => {
    list = [...list, outside()]
    const before = useSession.getState().status
    useSession.setState({ status: { kind: 'signed-in', me: { user: { id: 'u', role: 'member' }, team: { trashRetentionDays: 14 } } } } as never)
    const m = await page()
    try {
      await loaded4(m)
      await open(m, 'Acme legal')
      await m.click(within(card(m, 'Acme legal'), 'projects-panel-delete')!)
      const dialog = await m.until(() => m.container.ownerDocument!.body.querySelector('[role="dialog"]'), 'the confirm')
      const words = { days: 14, files: ko('files.title'), trash: ko('files.trash') }
      expect(dialog.textContent).toContain(ko('projects.trashBodyDays', words))
      expect(ko('projects.trashBodyDays', words)).toBe('멤버는 이 프로젝트의 파일과 공유 채팅을 열 수 없어요. 드라이브 › 휴지통에 14일 동안 남고, 그동안 관리자나 만든 사람이 되돌릴 수 있어요.')
      expect(translate('en', 'projects.trashBodyDays', { days: 14, files: 'Drive', trash: 'Trash' })).toBe("Members can't open its files or shared chats. It stays in Drive › Trash for 14 days, where an admin or its creator can restore it.")
      expect(translate('en', 'projects.trashBodyDays', { days: 1, files: 'Drive', trash: 'Trash' })).toContain('for 1 day,')
      expect(dialog.textContent).not.toContain('30')
    } finally {
      await m.unmount()
      useSession.setState({ status: before })
    }
  })

  // docs/decisions/20261121-projects-trash-out-of-list.md: the list beside the page has them under its Trash row
  test('a team project in the trash has no card: neither one I was a member of nor one I only manage', async () => {
    list = [...list, project(TRASHED, 'Acme gone', { folderPath: 'projects/acme-gone', member: false, canEdit: false, canManage: false, canDelete: false, inTrash: true, wasMember: true }),
      project(ORPHAN, 'Acme binned', { folderPath: 'projects/acme-binned', member: false, canEdit: false, canManage: true, inTrash: true, canRestore: true })]
    const m = await page()
    try {
      await m.until(() => cards(m).length === 3, 'the cards')
      expect(calls.some((c) => c.key === 'GET /api/projects' && c.url.includes('manage=1'))).toBe(true)
      for (const name of ['Acme gone', 'Acme binned']) expect(cards(m).some((c) => c.textContent?.includes(name))).toBe(false)
    } finally {
      await m.unmount()
    }
  })
})

// ?new=1 (Search's "New project", the 트리나 list's + and "새 프로젝트"): the form opens, also over the list already on
// screen, and a save opens the new project's page. QA (TC-008, 2026-11-13): from the 트리나 list the save landed back on
// the list without the new card, because closing the form dropped ?new=1 with a replace that undid the navigation
describe('a new project asked for in the address', () => {
  let at = ''
  const Where = () => {
    const l = useLocation()
    const go = useNavigate()
    useEffect(() => void (at = l.pathname + l.search), [l])
    return <button type="button" onClick={() => go('/projects?new=1')} data-testid="ask-new">new</button>
  }
  const routed = (start: string) =>
    mount(
      <MemoryRouter initialEntries={[start]}>
        <Where />
        <Routes>
          <Route path="/projects" element={<ProjectList />} />
          <Route path="/projects/:id" element={<p data-testid="project-page-stub">project</p>} />
        </Routes>
        <DialogHost />
      </MemoryRouter>,
    )

  test('opened with ?new=1: the address drops it at once, and a save opens the new project, not the list', async () => {
    const m = await routed('/projects?new=1')
    try {
      await m.until(() => m.find('project-name'), 'the form', 2000)
      await m.until(() => at === '/projects', 'the address without ?new=1', 2000)
      await m.type('project-name', 'Acme beta')
      // the name-only dialog (components/NewProjectDialog.tsx)
      await m.click('project-create')
      await m.until(() => m.find('project-page-stub'), 'the new project page', 2000)
      expect(at).toBe(`/projects/${NEW}`)
    } finally {
      await m.unmount()
    }
  })

  test('a computer\'s Projects page: one line that says to pick a project or make one, no cards (UX picks 12-11)', async () => {
    const m = await routed('/projects')
    try {
      await m.until(() => m.find('projects-pick'), 'the line', 2000)
      expect(m.get('projects-pick').textContent).toBe(ko('projects.pick'))
      expect(ko('projects.pick')).toBe('목록에서 프로젝트를 고르거나 새 프로젝트를 만드세요.')
      expect(cards(m).length).toBe(0)
      expect(m.container.querySelector('[data-testid="project-card"]')).toBeNull()
    } finally {
      await m.unmount()
    }
  })

  test('no projects: the empty state, not the line', async () => {
    list = []
    const m = await routed('/projects')
    try {
      await m.until(() => m.html().includes(ko('projects.empty')), 'the empty state', 2000)
      expect(m.find('projects-pick')).toBeNull()
    } finally {
      await m.unmount()
    }
  })

  test('the page already on screen: a link to ?new=1 opens the form there too', async () => {
    const m = await routed('/projects')
    try {
      await m.until(() => m.find('projects-pick'), 'the line', 2000)
      expect(m.find('project-name')).toBeNull()
      await m.click('ask-new')
      await m.until(() => m.find('project-name'), 'the form', 2000)
      await m.until(() => at === '/projects', 'the address without ?new=1', 2000)
    } finally {
      await m.unmount()
    }
  })
})
