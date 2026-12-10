// The work card's "지금 보고 있는 사람" (components/chat/WorkCard.tsx; lib/workCard.ts withMe): the server names only the
// others (chat/people-messages.ts chatWatchers), so I am added from my session, last. Only me: my face and name with
// "(나)" and the green mark, never "지금은 나만 보고 있어요"; with others: theirs, then mine. Not known: no section.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { WorkCardFloat, type WorkCardData } from '../../src/components/chat/WorkCard'
import { useLocaleStore } from '../../src/i18n'
import { withMe } from '../../src/lib/workCard'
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

const data = (here: WorkCardData['here']): WorkCardData => ({ chatId: 'c1', files: [], folder: null, shared: true, meId: OLGA.id, here })
const card = (d: WorkCardData) => mount(<MemoryRouter><WorkCardFloat data={d} onFold={() => {}} /></MemoryRouter>)

test('withMe: me last, once; an unknown list stays unknown', () => {
  expect(withMe([], OLGA)).toEqual([OLGA])
  expect(withMe([BOB], OLGA)).toEqual([BOB, OLGA])
  expect(withMe([OLGA, BOB], OLGA)).toEqual([BOB, OLGA])
  expect(withMe(null, OLGA)).toBeNull()
})

test('only me: my face, my name with (나) and the green mark, not the old sentence', async () => {
  const page = await card(data([OLGA]))
  try {
    const row = page.get('work-card-only-me')
    expect(row.textContent).toContain('Olga (나)')
    expect(row.textContent).not.toContain('나만')
    expect(row.innerHTML).toContain('bg-ok')
    expect(row.children).toHaveLength(1)
    expect(page.find('work-card-viewing')).toBeNull()
  } finally { await page.unmount() }
})

test('with others: theirs first, then me; unknown: no section', async () => {
  let page = await card(data([BOB, OLGA]))
  try {
    // one row each: theirs first, mine last, my "(나)" never cut by a longer name (QA 12-10)
    const rows = page.get('work-card-viewing').children
    expect(rows.map((r) => r.textContent)).toEqual([expect.stringContaining('Bob'), expect.stringContaining('Olga (나)')])
    expect(rows[1]!.hasAttribute('data-me')).toBe(true)
    expect(page.find('work-card-only-me')).toBeNull()
  } finally { await page.unmount() }
  // many: the first others, then me, then "+ N more"
  const many = ['a', 'b', 'c', 'd'].map((id) => ({ id, name: `QA Member ${id.toUpperCase()} with a long name` }))
  page = await card(data([...many, OLGA]))
  try {
    const rows = page.get('work-card-viewing').children
    expect(rows.some((r) => r.textContent?.includes('Olga (나)'))).toBe(true)
    expect(page.get('work-card-viewers-more').textContent).toBe('외 2명')
  } finally { await page.unmount() }
  page = await card(data(null))
  try {
    expect(page.find('work-card-viewers')).toBeNull()
    expect(page.get('work-card-folder')).toBeTruthy()
  } finally { await page.unmount() }
})
