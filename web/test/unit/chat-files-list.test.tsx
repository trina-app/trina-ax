// "이 채팅의 파일 (N)" (components/chat/WorkCard.tsx WorkFilesSheet; plan docs/AGENTS/plan/20261212-0010-chat-files-drive-list.md):
// the whole list is the app's shared list row (components/list/List.tsx ListRow) with Drive's type icon
// (components/files/FileGrid.tsx FileTypeIcon) and Drive's search field (components/FileContentSearch.tsx FileSearchField),
// never a list of its own again (owner 12-12: "이 길다란 ui가 별론데?"): one line a file, no "트리나" under every name, a
// name search past FILES_SEARCH_FROM files, "폴더에서 보기" in the title row (owner 12-12: not at the bottom).
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { MemoryRouter } from 'react-router-dom'
import { FILES_SEARCH_FROM, WorkFilesSheet, type WorkCardData } from '../../src/components/chat/WorkCard'
import { useLocaleStore } from '../../src/i18n'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
})
afterAll(() => {
  useLocaleStore.setState({ locale })
  removeDom()
})

const file = (n: number, by: 'ai' | 'me' | 'bob' = 'ai') => ({
  key: `p:a/${n}.md`, name: `${n}.md`, path: `a/${n}.md`,
  by: by === 'ai' ? { kind: 'ai' as const } : { kind: 'person' as const, user: by === 'me' ? { id: 'olga', name: 'Olga' } : { id: 'bob', name: 'Bob' } },
  at: `2026-12-${String(10 + (n % 2)).padStart(2, '0')}T09:00:${String(n % 60).padStart(2, '0')}.000Z`,
})
const data = (files: WorkCardData['files']): WorkCardData => ({ chatId: 'c1', files, folder: 'a', shared: false, meId: 'olga' })
/** every element with this test id in the page (the dialog is in <body>, outside the mounted root) */
const all = (id: string) => (globalThis.document as unknown as { querySelectorAll: (s: string) => { textContent: string | null }[] }).querySelectorAll(`[data-testid="${id}"]`)
const text = () => all('work-files-sheet').map((e) => e.textContent ?? '').join('') + all('chat-files-open-folder').map((e) => e.textContent ?? '').join('')
const sheet = (d: WorkCardData) => mount(<MemoryRouter><WorkFilesSheet data={d} open onClose={() => {}} /></MemoryRouter>)

test('the sheet and the card are built from the shared pieces: ListRow, Drive\'s type icon and search field; no row markup of their own', () => {
  const src = readFileSync(join(import.meta.dir, '../../src/components/chat/WorkCard.tsx'), 'utf8')
  const part = (from: string, to: string) => src.slice(src.indexOf(from), src.indexOf(to, src.indexOf(from) + 1))
  // the one row: the shared ListRow with Drive's type icon
  const row = part('function WorkFileRow', '\n}\n')
  expect(row).toContain('<ListRow')
  expect(row).toContain('<FileTypeIcon')
  // the card's rows and the whole list's are that row, never a two-line row with "트리나" under the name
  const card = part('function WorkFiles(', '\n}\n')
  expect(card).toContain('<WorkFileRow')
  expect(card).not.toContain('work-card-file-by')
  expect(card).not.toContain('FileKindIcon')
  const body = src.slice(src.indexOf('export function WorkFilesSheet'))
  expect(body).toContain('<WorkFileRow')
  expect(body).toContain('<FileSearchField')
  expect(body).toContain('headerEnd=')
  expect(body).not.toContain('<WorkFiles')
  expect(body).not.toContain('<button')
  expect(body).not.toContain('footer=')
  // and Drive's own search is the same field
  expect(readFileSync(join(import.meta.dir, '../../src/pages/Files.tsx'), 'utf8')).toContain('<FileSearchField')
})

test('one line a file, newest first; who only for someone else; no search for a short list', async () => {
  const page = await sheet(data([file(1), file(2, 'me'), file(3, 'bob')]))
  try {
    const rows = all('chat-file-row')
    expect(rows.length).toBe(3)
    // 1 and 3 are on the 11th, 2 on the 10th: newest first
    expect(rows.map((r) => r.textContent)[2]).toContain('2.md')
    expect(text()).not.toContain('트리나')
    expect(text()).not.toContain('Olga')
    expect(all('work-file-by').map((e) => e.textContent)).toEqual(['Bob'])
    expect(all('chat-files-search').length).toBe(0)
    expect(all('chat-files-open-folder')[0]?.textContent).toContain('폴더에서 보기')
  } finally { await page.unmount() }
})

test(`a search field past ${FILES_SEARCH_FROM} files`, async () => {
  const page = await sheet(data(Array.from({ length: FILES_SEARCH_FROM + 1 }, (_, i) => file(i))))
  try {
    expect(all('chat-files-search').length).toBe(1)
    expect(all('chat-file-row').length).toBe(FILES_SEARCH_FROM + 1)
  } finally { await page.unmount() }
})
