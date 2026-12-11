// The work card's 댓글 (components/chat/WorkCard.tsx WorkComments; lib/workCard.ts visibleComments, workComments): the
// list "이 채팅의 댓글" reads, so a comment under an answer withheld from me never shows; how many, the two newest (newest
// first) with the comment preview (names for @mentions, no "@트리나", "사진을 보냈어요" for a photo alone), unread ones
// in orange; "모두 보기 ›"; with none, no section; a chat only I see has no such section.
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7, type PeopleMessage } from '@mycel/shared/api'
import { WorkCardFloat, type WorkCardComments, type WorkCardData } from '../../src/components/chat/WorkCard'
import { withheldAnswers } from '../../src/components/chat/Comments'
import { useLocaleStore } from '../../src/i18n'
import { visibleComments, workComments } from '../../src/lib/workCard'
import { installDom, mount, removeDom } from './dom-host'

const ME = { id: 'olga', name: 'Olga' }
const BEN = { id: 'minjun', name: '민준' }
const realFetch = globalThis.fetch
const locale = useLocaleStore.getState().locale
beforeAll(() => {
  installDom()
  useLocaleStore.setState({ locale: 'ko' })
  globalThis.fetch = (async () => new Response('{"error":{"code":"not_found","message":"x"}}', { status: 404, headers: { 'content-type': 'application/json' } })) as unknown as typeof fetch
})
afterAll(() => {
  globalThis.fetch = realFetch
  useLocaleStore.setState({ locale })
  removeDom()
})

const SEEN = uuidv7()
const HIDDEN = uuidv7()
let n = 0
const c = (o: Partial<PeopleMessage>): PeopleMessage => ({ id: uuidv7(), chatId: 'c1', author: BEN, content: 'hi', mentions: [], createdAt: `2026-12-11T09:00:${String(n++).padStart(2, '0')}.000Z`, editedAt: null, canEdit: false, canDelete: false, answerId: SEEN, ...o })
const answers = [{ id: SEEN, withheld: undefined }, { id: HIDDEN, withheld: true as const }]

test('visibleComments: a comment under an answer withheld from me, and a deleted one, are left out', () => {
  const items = [c({ content: 'seen' }), c({ content: 'secret', answerId: HIDDEN }), c({ content: 'gone', deleted: true }), c({ content: 'on chat', answerId: null })]
  const vis = visibleComments(items, withheldAnswers(answers))
  expect(vis.map((p) => p.content)).toEqual(['seen', 'on chat'])
  // the card reads that list: the hidden one is never counted nor shown, even as the newest
  const w = workComments(visibleComments([...items, c({ content: 'newest secret', answerId: HIDDEN })], withheldAnswers(answers)), ME.id, () => 0)
  expect(w.count).toBe(2)
  expect(w.latest.map((p) => p.content)).toEqual(['on chat', 'seen'])
})

test('workComments: the two newest, newest first; an answer\'s unread are its newest by someone else', () => {
  const items = [c({ content: 'a' }), c({ content: 'b' }), c({ content: 'mine', author: ME }), c({ content: 'c' })]
  const w = workComments(items, ME.id, (id) => (id === SEEN ? 1 : 0))
  expect(w.count).toBe(4)
  expect(w.unread).toBe(1)
  expect(w.latest.map((p) => p.content)).toEqual(['c', 'mine'])
  expect([...w.unreadIds]).toEqual([items[3]!.id])
})

const FILE = { key: 'p:a/r.md', name: 'r.md', path: 'a/r.md', by: { kind: 'ai' as const }, at: '2026-12-11T09:00:00.000Z' }
const data = (comments: WorkCardComments | undefined, shared = true): WorkCardData => ({ chatId: 'c1', files: [FILE], folder: 'a', shared, meId: ME.id, comments })
const acts = { mentionedOf: (ids: readonly string[]) => ids.map((id) => ({ id, name: id === ME.id ? ME.name : '?' })), onOpen: () => {}, onAll: () => {} }
const html = async (d: WorkCardData) => { const p = await mount(<MemoryRouter><WorkCardFloat data={d} onFold={() => {}} /></MemoryRouter>); const out = p.html(); await p.unmount(); return out }

test('the section: count, the newest with the comment preview, unread in orange, 모두 보기; none: no section', async () => {
  const items = [c({ content: '고마워요' }), c({ content: '', attachments: [{ id: uuidv7(), name: 'a.png', mime: 'image/png', size: 1, source: 'chat', kind: 'image' } as never] }), c({ content: `@트리나 @${ME.name} 점심 어때요?`, mentions: [ME.id] })]
  const w = workComments(items, ME.id, () => 1)
  const h = await html(data({ ...w, ...acts }))
  expect(h).toContain('data-testid="work-card-comments"')
  expect(h).toContain('data-testid="work-card-comments-count">3<')
  // a plain count, no "새 댓글 N" pill (the unread lines are orange)
  expect(h).not.toContain('새 댓글')
  expect(h).not.toContain('work-card-comments-new')
  expect(h.match(/data-testid="work-card-comment"/g)?.length).toBe(2)
  expect(h).toContain('점심 어때요')
  expect(h).toContain('Olga')
  expect(h).not.toContain('@트리나')
  expect(h).toContain('사진을 보냈어요')
  expect(h).not.toContain('고마워요')
  expect(h.match(/data-unread=""/g)?.length).toBe(1)
  expect(h).toContain('text-accent-text')
  expect(h).toContain('모두 보기')
  // the section comes after the files (the card holds only these two)
  expect(h.indexOf('work-card-folder')).toBeLessThan(h.indexOf('work-card-comments'))

  // none: no section at all (no empty line)
  const none = await html(data({ ...workComments([], ME.id, () => 0), ...acts }))
  expect(none).not.toContain('work-card-comments')
  expect(none).not.toContain('아직 댓글이 없어요')
  // a chat only I see: no comments section
  expect(await html(data({ ...w, ...acts }, false))).not.toContain('work-card-comments')
  expect(await html(data(undefined))).not.toContain('work-card-comments')
})
