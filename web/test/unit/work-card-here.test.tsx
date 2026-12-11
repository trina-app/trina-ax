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
    expect(page.get('work-card-folder')).toBeTruthy()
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
