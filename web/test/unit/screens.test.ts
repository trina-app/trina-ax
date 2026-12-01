// The phone's screens and what a navigation does to a tab's stack (lib/screens.ts, lib/screenHistory.ts planFor; QA
// TC-244): parents, one screen whatever its passing query says, Files as a tree, back to a screen already in the stack
// instead of a second copy of it.
import { describe, expect, test } from 'bun:test'
import { chainOf, oldChatsActivity, parentOf, rootTab, sameScreen, screenOf } from '../../src/lib/screens'
import { isOverlay, knownTab, migrateStacks, planFor, stackToSave, withoutMe, type Item } from '../../src/lib/screenHistory'
import { useChats } from '../../src/store/chats'

const items = (...ps: string[]): Item[] => ps.map((p, i) => ({ k: `k${i}`, p }))
const f = (p: string) => `/files?path=${encodeURIComponent(p)}`
/** a plan without its new keys: how far back, what replaces, the addresses pushed */
const plan = (trail: Item[], to: string, kind: 'push' | 'replace' = 'push') => {
  const p = planFor(trail, { k: 'new', p: to }, kind)
  return { back: p.back, replace: p.replace?.p, push: p.push.map((x) => x.p) }
}

describe('the table', () => {
  test('parents: a tab\'s root has none; pages under a tab\'s list go to it', () => {
    expect(parentOf('/')).toBeNull()
    expect(parentOf('/rooms')).toBeNull()
    expect(parentOf('/files')).toBeNull()
    expect(parentOf('/settings')).toBeNull()
    // 프로젝트's list is its tab's root; a project is under it
    expect(parentOf('/projects')).toBeNull()
    expect(parentOf('/projects/p1')).toBe('/projects')
    expect(parentOf('/?project=p1')).toBe('/projects/p1')
    expect(parentOf('/c/x')).toBe('/')
    // the deleted AI chats stay 트리나's
    expect(parentOf('/trash')).toBe('/')
    expect(parentOf('/scheduled/s1')).toBe('/scheduled')
    expect(parentOf('/skills/share/s1')).toBe('/skills')
    expect(parentOf('/rooms/r1')).toBe('/rooms')
    expect(parentOf('/rooms/r1/t/m1')).toBe('/rooms/r1')
    expect(parentOf('/settings/memory')).toBe('/settings')
    expect(parentOf('/settings/account/delete')).toBe('/settings/profile')
    expect(parentOf('/settings/security/password')).toBe('/settings/security')
    expect(parentOf('/settings/security/devices')).toBe('/settings/security')
    expect(chainOf('/settings/security/devices')).toEqual(['/settings', '/settings/security', '/settings/security/devices'])
    // Settings › Connectors (2026-11-12): a connector's page and one of the person's connections are under it
    expect(parentOf('/settings/connectors')).toBe('/settings')
    expect(parentOf('/settings/connectors/google-drive')).toBe('/settings/connectors')
    expect(chainOf('/settings/connectors/mcp/i1')).toEqual(['/settings', '/settings/connectors', '/settings/connectors/mcp/i1'])
    // its old addresses are the same screens of 나 (App.tsx leads them there)
    expect(parentOf('/connectors/google-drive')).toBe('/settings/connectors')
    expect(parentOf('/connectors/mcp/i1')).toBe('/settings/connectors')
    expect(sameScreen('/connectors', '/settings/connectors')).toBe(true)
    expect(sameScreen('/connectors/gmail', '/settings/connectors/gmail')).toBe(true)
    expect(parentOf('/connectors/authorize?id=x')).toBeNull()
    // 활동 is its own tab's root (docs/decisions/20261201-phone-activity-tab.md)
    expect(parentOf('/activity')).toBeNull()
    expect(parentOf('/admin')).toBe('/settings')
    expect(parentOf('/admin/members')).toBe('/admin')
    expect(parentOf('/admin/settings/ai')).toBe('/admin/settings')
  })

  test('Files: a folder\'s parent is the folder above it, a file\'s its folder', () => {
    expect(parentOf(f('groups/leads/회사'))).toBe(f('groups/leads'))
    expect(parentOf(f('groups'))).toBe('/files')
    expect(parentOf(`/files/view?path=${encodeURIComponent('groups/leads/a.txt')}`)).toBe(f('groups/leads'))
    expect(chainOf(f('groups/leads'))).toEqual(['/files', f('groups'), f('groups/leads')])
    expect(chainOf(`/files/view?path=${encodeURIComponent('groups/a.txt')}`)).toEqual(['/files', f('groups'), `/files/view?path=${encodeURIComponent('groups/a.txt')}`])
    expect(chainOf('/admin/settings/ai')).toEqual(['/settings', '/admin', '/admin/settings', '/admin/settings/ai'])
  })

  test('one screen: a picked-out row is the folder still; the Trash is one screen; elsewhere the whole address counts', () => {
    expect(sameScreen('/files', '/files?view=trash')).toBe(false)
    expect(sameScreen('/files?view=trash', `${f('a')}&view=trash`)).toBe(true)
    expect(parentOf('/files?view=trash')).toBe('/files')
    expect(chainOf(`${f('a')}&view=trash`)).toEqual(['/files', `${f('a')}&view=trash`])
    expect(sameScreen(f('a'), `${f('a')}&select=x&access=1`)).toBe(true)
    expect(sameScreen(f('a'), f('b'))).toBe(false)
    expect(sameScreen('/admin/folders', '/admin/folders?view=people')).toBe(false)
    expect(sameScreen('/skills', '/skills?catalog=open')).toBe(true)
    expect(sameScreen('/settings/memory', '/settings/memory#x')).toBe(true)
    // a room or a thread with a message picked out is the room or the thread
    expect(sameScreen('/rooms/r1', '/rooms/r1?m=5')).toBe(true)
    expect(sameScreen('/rooms/r1/t/m1', '/rooms/r1/t/m1?m=6')).toBe(true)
    expect(sameScreen('/rooms', '/rooms?new=1')).toBe(false)
  })

  test('Activity is one place, the 활동 tab\'s root, whatever its search; an old 멘션·스레드 link is known (one Activity)', () => {
    expect(screenOf('/activity').tab).toBe('activity')
    expect(screenOf('/activity?tab=mentions').tab).toBe('activity')
    expect(screenOf('/activity?in=chats').tab).toBe('activity')
    for (const p of ['/activity', '/activity?tab=mentions', '/activity?n=n1']) expect(rootTab(p)).toBe('activity')
    expect(sameScreen('/activity', '/activity?n=n1')).toBe(true)
    // one notice by its id (a phone notification's tap) is under the list
    expect(screenOf('/activity/n1')).toMatchObject({ tab: 'activity', parent: '/activity' })
    expect(chainOf('/activity/n1')).toEqual(['/activity', '/activity/n1'])
    expect(oldChatsActivity('/activity?in=chats')).toBe(true)
    expect(oldChatsActivity('/activity?in=chats&tab=threads')).toBe(true)
    expect(oldChatsActivity('/activity?tab=threads')).toBe(false)
    expect(oldChatsActivity('/activity')).toBe(false)
    expect(oldChatsActivity('/rooms?in=chats')).toBe(false)
  })

  test('tabs: the stack an address starts, and the roots', () => {
    // 나 (Settings, Admin) is no tab's: it goes on the stack of the tab it was opened from
    expect(screenOf('/connectors').tab).toBeNull()
    expect(screenOf('/settings/connectors/gmail')).toMatchObject({ tab: null, parent: '/settings/connectors' })
    expect(screenOf('/admin').tab).toBeNull()
    expect(chainOf('/admin/members')).toEqual(['/settings', '/admin', '/admin/members'])
    expect(screenOf('/trash').tab).toBe('ai')
    // "Files you sent": a page of the conversations' tab, under its list
    expect(screenOf('/sent-files')).toMatchObject({ tab: 'chats', parent: '/rooms' })
    expect(screenOf('/activity').tab).toBe('activity')
    expect(screenOf('/welcome').tab).toBeNull()
    // 프로젝트: its list, a project, its new chat and files; 파일: the team folder, its Trash and a file
    for (const p of ['/projects', '/projects/p1', '/?project=p1', '/projects/p1/files']) expect(screenOf(p).tab).toBe('projects')
    for (const p of ['/files', f('a'), '/files?view=trash', `/files/view?path=${encodeURIComponent('a/b.txt')}`]) expect(screenOf(p).tab).toBe('files')
    expect(rootTab('/projects')).toBe('projects')
    expect(rootTab('/files')).toBe('files')
    expect(rootTab('/files?view=trash')).toBeNull()
    expect(rootTab('/?project=p1')).toBeNull()
    expect(rootTab('/activity')).toBe('activity')
    expect(rootTab('/settings')).toBeNull()
    expect(parentOf('/settings')).toBeNull()
    expect(rootTab('/settings/memory')).toBeNull()
  })
})

describe('Getting started on a phone (QA TC-271)', () => {
  test('each step is a screen under the step a phone shows before it (no 도구 연결), the first under Home', () => {
    const w = (s: string) => `/welcome?step=${s}`
    expect(parentOf(w('profile'))).toBe('/')
    expect(parentOf(w('ai'))).toBe('/')
    expect(parentOf('/welcome')).toBe('/')
    expect(parentOf(w('skills'))).toBe(w('profile'))
    expect(parentOf(w('files'))).toBe(w('skills'))
    expect(parentOf(w('invite'))).toBe(w('files'))
    expect(parentOf(w('done'))).toBe(w('invite'))
    expect(screenOf(w('skills')).tab).toBeNull()
    // opened from outside (the app on a step's address): the steps before it go under it, Home at the bottom
    expect(chainOf(w('invite'))).toEqual(['/', w('profile'), w('skills'), w('files'), w('invite')])
    expect(sameScreen(w('skills'), w('files'))).toBe(false)
    // the next step: a push; a step already under this one (the end screen's 지금 하기 and back): back to it
    expect(plan(items('/', w('profile')), w('skills'))).toEqual({ back: 0, replace: undefined, push: [w('skills')] })
    expect(plan(items('/', w('profile'), w('skills'), w('files'), w('invite'), w('done'), w('skills')), w('done'))).toEqual({ back: 1, replace: undefined, push: [] })
    // leaving for Home from the steps: back to Home under them, no second Home
    expect(plan(items('/', w('profile'), w('skills')), '/')).toEqual({ back: 2, replace: undefined, push: [] })
  })
})

describe('a navigation on a phone', () => {
  test('down: a push', () => {
    expect(plan(items('/', '/projects'), '/projects/p1')).toEqual({ back: 0, replace: undefined, push: ['/projects/p1'] })
  })

  test('to a screen already in the stack: back to it, replaced only when its address differs', () => {
    // the chat's project link when the chat was opened from the project: no ping-pong
    expect(plan(items('/', '/projects', '/projects/p1', '/c/x'), '/projects/p1')).toEqual({ back: 1, replace: undefined, push: [] })
    // Admin's editor closing back to the folder with its panel to open again
    expect(plan(items('/files', f('a'), '/admin/folders?edit=a&from=files'), `${f('a')}&access=1`)).toEqual({ back: 1, replace: `${f('a')}&access=1`, push: [] })
    // a replace to a list under the page goes back to it (the list Admin puts under a page)
    expect(plan(items('/settings', '/admin', '/admin/members', '/connectors/x', '/admin/groups'), '/admin', 'replace')).toEqual({ back: 3, replace: undefined, push: [] })
  })

  test('the same screen: a replace (a row picked out)', () => {
    expect(plan(items('/files', f('a')), `${f('a')}&select=x`)).toEqual({ back: 0, replace: `${f('a')}&select=x`, push: [] })
  })

  test('the Trash is a place under the team folder: a push from there, Back returns; from a folder it goes back to the team folder first', () => {
    expect(plan(items('/files'), '/files?view=trash')).toEqual({ back: 0, replace: undefined, push: ['/files?view=trash'] })
    // out with its ‹ (the team folder): back, not a new entry
    expect(plan(items('/files', '/files?view=trash'), '/files')).toEqual({ back: 1, replace: undefined, push: [] })
    // from a folder deeper down (a link): back to the team folder, then the Trash
    expect(plan(items('/files', f('a'), f('a/b')), `${f('a/b')}&view=trash`)).toEqual({ back: 2, replace: undefined, push: [`${f('a/b')}&view=trash`] })
    // a folder opened from the Trash: down from the team folder
    expect(plan(items('/files', '/files?view=trash'), f('a/b'))).toEqual({ back: 1, replace: undefined, push: [f('a'), f('a/b')] })
  })

  test('Files is a tree: a folder deeper gets the folders between; another branch goes back to where they meet', () => {
    expect(plan(items('/files'), f('a/b/c'))).toEqual({ back: 0, replace: undefined, push: [f('a'), f('a/b'), f('a/b/c')] })
    expect(plan(items('/files', f('a'), f('a/b'), f('a/b/c')), f('a/x'))).toEqual({ back: 2, replace: undefined, push: [f('a/x')] })
    expect(plan(items('/files', f('a'), f('a/b')), f('z'))).toEqual({ back: 2, replace: undefined, push: [f('z')] })
    // a breadcrumb: back to the folder
    expect(plan(items('/files', f('a'), f('a/b'), f('a/b/c')), f('a'))).toEqual({ back: 2, replace: undefined, push: [] })
  })

  test('Files entered from a chat: the folders shown since are replaced by one above where it was entered', () => {
    expect(plan(items('/', '/c/x', f('a/b')), f('a'))).toEqual({ back: 0, replace: f('a'), push: [] })
    expect(plan(items('/', '/c/x', f('a/b')), f('a/b/c'))).toEqual({ back: 0, replace: undefined, push: [f('a/b/c')] })
    // a file from a chat is pushed on the chat's stack: Back goes to the chat
    expect(plan(items('/', '/c/x'), `/files/view?path=${encodeURIComponent('a/b.txt')}`).push).toHaveLength(1)
  })

  test('프로젝트 (QA TC-255): a project\'s chat stays on its stack (Back to the project); the team folder under the list, a tree under it', () => {
    // a chat opened from a project's page: a push on that stack; Back (its link to the project) returns to the project
    expect(plan(items('/projects', '/projects/p1'), '/c/x')).toEqual({ back: 0, replace: undefined, push: ['/c/x'] })
    expect(plan(items('/projects', '/projects/p1', '/c/x'), '/projects/p1')).toEqual({ back: 1, replace: undefined, push: [] })
    // 팀 폴더 from the list, a folder down there, up to the list again
    expect(plan(items('/projects'), '/files')).toEqual({ back: 0, replace: undefined, push: ['/files'] })
    expect(plan(items('/projects', '/files'), f('a/b'))).toEqual({ back: 0, replace: undefined, push: [f('a'), f('a/b')] })
    expect(plan(items('/projects', '/files', f('a'), f('a/b')), '/projects')).toEqual({ back: 3, replace: undefined, push: [] })
    // a breadcrumb back to the team folder never goes past it to the list
    expect(plan(items('/projects', '/files', f('a'), f('a/b')), '/files')).toEqual({ back: 2, replace: undefined, push: [] })
  })

  test('a chat opened from outside is 트리나\'s whatever the chat list has loaded (QA TC-255: one fixed tab)', () => {
    const before = useChats.getState().chats
    expect(chainOf('/c/x')).toEqual(['/', '/c/x'])
    // the chat list knows the chat's project now: still under Home, on 트리나
    useChats.setState({ chats: [{ ...(before[0] ?? {}), id: 'x', projectId: 'p1' } as never] })
    try {
      expect(chainOf('/c/x')).toEqual(['/', '/c/x'])
      expect(screenOf('/c/x').tab).toBe('ai')
    } finally {
      useChats.setState({ chats: before })
    }
  })

  test('an entry kept from an older set of tabs (the old 프로젝트 tab, its first screen the team folder) takes its first entry\'s tab now', () => {
    expect(knownTab({ tab: 'projects' as never, root: { k: 'a', p: '/files' }, trail: items('/files', f('a')) })).toBe('files')
    expect(knownTab({ tab: 'projects', trail: items('/projects', '/projects/p1') })).toBe('projects')
    expect(knownTab({ tab: 'projects' as never, trail: items('/', '/c/x') })).toBe('ai')
    expect(knownTab({ tab: 'chats', trail: items('/rooms') })).toBe('chats')
    expect(knownTab({ tab: null, trail: items('/welcome') })).toBeNull()
    // never a name from an object's prototype
    expect(knownTab({ tab: 'toString' as never, trail: items('/settings') })).toBeNull()
    // the 나 tab is gone (docs/decisions/20261201-phone-activity-tab.md): its entry that started on 활동 is 활동's
    expect(knownTab({ tab: 'me' as never, trail: items('/activity', '/rooms/r1') })).toBe('activity')
    expect(knownTab({ tab: 'me' as never, trail: items('/settings', '/settings/memory') })).toBeNull()
  })

  test('나 on top of a tab is left out when the tab is left (it comes back where it was before 나 opened)', () => {
    expect(withoutMe(items('/rooms', '/rooms/r1', '/settings', '/settings/memory'))).toEqual(items('/rooms', '/rooms/r1'))
    expect(withoutMe(items('/activity', '/settings', '/admin', '/admin/members'))).toEqual(items('/activity'))
    // 나 in the middle (a room opened from a Settings page) stays: only what is on top goes
    expect(withoutMe(items('/', '/settings', '/rooms/r1'))).toEqual(items('/', '/settings', '/rooms/r1'))
    expect(withoutMe(items('/'))).toEqual(items('/'))
  })

  test('stacks saved under the gone 나 tab: what began at 활동 goes to 활동, Settings pages are dropped', () => {
    expect(migrateStacks({ me: items('/settings', '/activity', '/rooms/r1'), chats: items('/rooms') })).toEqual({ activity: items('/settings', '/activity', '/rooms/r1').slice(1), chats: items('/rooms') })
    // 활동 twice in a row (its list, then a filter of it) is one screen: kept once, the latest
    expect(migrateStacks({ me: items('/settings', '/activity', '/activity?tab=mentions', '/rooms/r1') })).toEqual({ activity: items('/settings', '/activity', '/activity?tab=mentions', '/rooms/r1').slice(2) })
    expect(migrateStacks({ me: items('/settings', '/settings/memory') })).toEqual({})
    // 활동's own stack (saved after the update) wins over the old one
    expect(migrateStacks({ me: items('/activity'), activity: items('/activity', '/rooms/r2') })).toEqual({ activity: items('/activity', '/rooms/r2') })
    // a key that is no tab of this build is left out
    expect(migrateStacks({ toString: items('/') } as never)).toEqual({})
  })

  test('a tab tap saves the stack with its first entry, also when the stack is deeper than an entry keeps', () => {
    const deep = Array.from({ length: 30 }, (_, i) => ({ k: `k${i + 5}`, p: f(`d/${i + 5}`) }))
    // 35 deep, the trail keeps the last 30: the first entry comes back first, then the last 11
    const saved = stackToSave({ base: 0, root: { k: 'root', p: '/files' }, trail: deep }, 34)
    expect(saved).toHaveLength(12)
    expect(saved[0]!.p).toBe('/files')
    expect(saved.at(-1)!.p).toBe(f('d/34'))
    // a short stack is kept whole
    expect(stackToSave({ base: 0, root: { k: 'a', p: '/files' }, trail: items('/files', f('a')) }, 1).map((x) => x.p)).toEqual(['/files', f('a')])
  })

  test('overlay entries: backCloses\' mark, or the older ones with a "__" field', () => {
    expect(isOverlay({ usr: null, key: 'k', idx: 1, mycelOverlay: 7, mycelOverlayDepth: 1, mycelPage: 'p1' })).toBe(true)
    expect(isOverlay({ usr: null, key: 'k', idx: 1, mycelPage: 'p1' })).toBe(false)
    expect(isOverlay({ usr: null, key: 'k', idx: 1, __backCloses: 3 })).toBe(true)
    expect(isOverlay({ usr: null, key: 'k', idx: 1, __imageViewer: 1 })).toBe(true)
    expect(isOverlay({ usr: null, key: 'k', idx: 1, scr: {} })).toBe(false)
    expect(isOverlay(null)).toBe(false)
  })
})
