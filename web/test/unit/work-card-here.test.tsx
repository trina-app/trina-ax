// Who has a shared chat open now (components/chat/WorkCard.tsx useChatHere; lib/workCard.ts withMe): the server names only
// the others (chat/people-messages.ts chatWatchers), so I am added from my session, last. The header's faces ring them; the
// work card no longer lists them (UX review 12-11), and shows a section only when it has something (workCardShows).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { WorkCardFloat, type WorkCardData } from '../../src/components/chat/WorkCard'
import { useLocaleStore } from '../../src/i18n'
import { withMe, workCardShows } from '../../src/lib/workCard'
import { installDom, mount, removeDom } from './dom-host'

const OLGA = { id: 'olga', name: 'Olga' }
const BOB = { id: 'bob', name: 'Bob' }
const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  // the card's own reads (none here: the list comes in `data.here`)
  globalThis.fetch = (async () => new Response('{"error":{"code":"not_found","message":"x"}}', { status: 404, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  useLocaleStore.setState({ locale })
  removeDom()
})

const data = (): WorkCardData => ({ chatId: 'c1', files: [], folder: null, shared: true, meId: OLGA.id })
const card = (d: WorkCardData) => mount(<MemoryRouter><WorkCardFloat data={d} onFold={() => {}} /></MemoryRouter>)

test('withMe: me last, once; an unknown list stays unknown', () => {
  expect(withMe([], OLGA)).toEqual([OLGA])
  expect(withMe([BOB], OLGA)).toEqual([BOB, OLGA])
  expect(withMe([OLGA, BOB], OLGA)).toEqual([BOB, OLGA])
  expect(withMe(null, OLGA)).toBeNull()
})

test('the card never lists who is here (UX review 12-11: the header\'s ringed faces say it); a section only with something in it', async () => {
  const file = { key: 'p:a/r.md', name: 'r.md', path: 'a/r.md', by: { kind: 'ai' as const }, at: '2026-12-11T09:00:00.000Z' }
  const page = await card({ ...data(), files: [file], folder: 'a' })
  try {
    expect(page.find('work-card-viewers')).toBeNull()
    expect(page.html()).not.toContain('Olga (나)')
    expect(page.get('work-card-files')).toBeTruthy()
    expect(page.find('work-card-no-files')).toBeNull()
    // no comments: no 댓글 section, no "아직 댓글이 없어요"
    expect(page.find('work-card-comments')).toBeNull()
  } finally { await page.unmount() }
})

test('workCardShows: only with files or comments', () => {
  expect(workCardShows(0, 0)).toBe(false)
  expect(workCardShows(1, 0)).toBe(true)
  expect(workCardShows(0, 2)).toBe(true)
})

// QA 12-11 (a chat only I see with one file read "폴더 · 아티팩트 / 폴더에서 보기"): the files section is the comments' pattern,
// "이 채팅의 파일" and how many, the newest rows, then one link: 모두 보기 when there are more, else 폴더에서 보기
test('the files section: "이 채팅의 파일 N", the newest rows, then 폴더에서 보기, or 모두 보기 when the chat has more', async () => {
  const f = (n: number) => ({ key: `p:a/${n}.md`, name: `${n}.md`, path: `a/${n}.md`, by: { kind: 'ai' as const }, at: '2026-12-11T09:00:00.000Z' })
  // one file, a chat only I see, in a folder: the heading, its number, the row, 폴더에서 보기; never the folder's name as heading
  const one = await card({ ...data(), shared: false, files: [f(1)], folder: 'Artifacts' })
  try {
    const head = one.get('work-card-files').querySelector('h3')!
    expect(head.textContent).toBe('이 채팅의 파일1')
    expect(one.get('work-card-files-count').textContent).toBe('1')
    expect(one.html()).not.toContain('폴더 ·')
    expect(one.get('work-card-open-folder').textContent).toContain('폴더에서 보기')
    expect(one.find('work-card-all-files')).toBeNull()
    // one line a file, as the whole list's (owner 12-12): no "트리나" under Trina's file
    expect(one.html()).not.toContain('트리나')
    expect(one.find('work-file-by')).toBeNull()
  } finally { await one.unmount() }
  // five files, three shown: the count says five and 모두 보기 opens the whole list
  let asked = 0
  const many = await card({ ...data(), files: [f(5), f(4), f(3)], fileCount: 5, onAllFiles: () => { asked++ }, folder: 'Artifacts' })
  try {
    expect(many.get('work-card-files-count').textContent).toBe('5')
    expect(many.html().match(/data-testid="work-card-file"/g)?.length).toBe(3)
    expect(many.find('work-card-open-folder')).toBeNull()
    const all = many.get('work-card-all-files')
    expect(all.textContent).toContain('모두 보기')
    await many.click(all)
    await many.settle(40)
    expect(asked).toBe(1)
  } finally { await many.unmount() }
  // no folder and no more: the heading and rows, no link
  const bare = await card({ ...data(), files: [f(1)], folder: null })
  try {
    expect(bare.find('work-card-open-folder')).toBeNull()
    expect(bare.find('work-card-all-files')).toBeNull()
    expect(bare.get('work-card-files-count').textContent).toBe('1')
  } finally { await bare.unmount() }
})

// owner 12-12: the card's rows are the whole list's one-line rows: who sent a file only when it is someone else
test('the card\'s file rows: one line, who only for someone else, never 트리나 or 나', async () => {
  const at = '2026-12-11T09:00:00.000Z'
  const files = [
    { key: 'p:a/1.md', name: '1.md', path: 'a/1.md', by: { kind: 'ai' as const }, at },
    { key: 'p:a/2.md', name: '2.md', path: 'a/2.md', by: { kind: 'person' as const, user: OLGA }, at },
    { key: 'p:a/3.md', name: '3.md', path: 'a/3.md', by: { kind: 'person' as const, user: BOB }, at },
  ]
  const page = await card({ ...data(), files, folder: 'a' })
  try {
    expect(page.html().match(/data-testid="work-card-file"/g)?.length).toBe(3)
    expect(page.html().match(/data-testid="work-file-by"/g)?.length).toBe(1)
    expect(page.get('work-file-by').textContent).toBe('Bob')
    expect(page.html()).not.toContain('트리나')
    expect(page.html()).not.toContain('내가 올림')
  } finally { await page.unmount() }
})
