// A shared chat as a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md; lib/groupChat.ts,
// components/chat/GroupChat.tsx): the timeline, where a send goes (the shared chat-send-route.ts: "@Trina" in the text
// asks her; docs/decisions/20261210-group-chat-at-only.md), mentions, quotes, and how the messages draw.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { sendRoute } from '@mycel/shared'
import { uuidv7, type PeopleMessage, type ReplyQuote } from '@mycel/shared/api'
import { mentionIds, mentionsOutside, mergeTimeline, olderToLoad, quoteJumps, quoteLook, quoteOfMessage, quoteOfPeople, quotePlain } from '../../src/lib/groupChat'
import { AssistantMessage, UserMessage } from '../../src/components/chat/Messages'
import { ChatNotifyMark, PeopleMessageView, QuoteBlock, chatDefaultLevel } from '../../src/components/chat/GroupChat'
import { useLocaleStore } from '../../src/i18n'
import { CHAT, msg } from './fixtures'
import { installDom, mount, removeDom } from './dom-host'

const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom(); useLocaleStore.setState({ locale: 'ko' }) })
afterAll(() => { removeDom(); useLocaleStore.setState({ locale }) })

const ME = { id: 'seoyeon', name: '서연' }
const BEN = { id: 'minjun', name: '민준' }
const GUEST = { id: 'olga', name: 'Olga' }
const OUT = { id: 'hana', name: '하나' }
const at = (s: number) => new Date(Date.UTC(2026, 11, 10, 1, 0, s)).toISOString()
const people = (o: Partial<PeopleMessage> & Pick<PeopleMessage, 'createdAt'>): PeopleMessage => ({ id: uuidv7(), chatId: CHAT, author: ME, content: '안녕', mentions: [], editedAt: null, canEdit: true, canDelete: true, ...o })

describe('the timeline', () => {
  test('people messages go between the conversation by time; an answer stays where it started', () => {
    const q = msg({ role: 'user', content: 'Q', author: ME, createdAt: at(10) })
    const a = msg({ role: 'assistant', content: 'A', parentId: q.id, createdAt: at(11), status: 'streaming' })
    const p1 = people({ createdAt: at(5), content: 'before' })
    const p2 = people({ createdAt: at(20), content: 'while she works', author: BEN })
    const t = mergeTimeline([q, a], [p1, p2], true)
    expect(t.map((x) => (x.kind === 'message' ? x.m.content : x.p.content))).toEqual(['before', 'Q', 'A', 'while she works'])
  })
  test('while older conversation is still to load, older people messages wait for it', () => {
    const q = msg({ role: 'user', content: 'Q', createdAt: at(10) })
    const old = people({ createdAt: at(1), content: 'old' })
    expect(mergeTimeline([q], [old], false).map((x) => x.kind)).toEqual(['message'])
  })
  test('while older people messages are still to load, the conversation starts at the oldest one read (none on opening)', () => {
    const q1 = msg({ role: 'user', content: 'Q1', createdAt: at(1) })
    const q2 = msg({ role: 'user', content: 'Q2', createdAt: at(30) })
    const p = people({ createdAt: at(20), content: 'p' })
    // the people messages have older pages: Q1 (older than the oldest read) waits for them
    expect(mergeTimeline([q1, q2], [p], true, false).map((x) => (x.kind === 'message' ? x.m.content : x.p.content))).toEqual(['p', 'Q2'])
    // the index stays the conversation's own
    expect(mergeTimeline([q1, q2], [p], true, false).find((x) => x.kind === 'message')).toMatchObject({ i: 1 })
    // both with older pages: the later of the two starts it
    expect(mergeTimeline([q2], [p], false, false).map((x) => x.kind)).toEqual(['message'])
    expect(mergeTimeline([q1, q2], [p], true, true).length).toBe(3)
  })
  test('the way up reads one list at a time: the one the timeline starts at', () => {
    expect(olderToLoad(at(10), null, [people({ createdAt: at(12) })], null)).toBe(null)
    expect(olderToLoad(at(10), null, [people({ createdAt: at(12) })], 'c')).toBe('people')
    expect(olderToLoad(at(10), 'm', [people({ createdAt: at(12) })], null)).toBe('conversation')
    expect(olderToLoad(at(10), 'm', [people({ createdAt: at(12) })], 'c')).toBe('people')
    expect(olderToLoad(at(10), 'm', [people({ createdAt: at(8) })], 'c')).toBe('conversation')
  })
})

describe('where a send goes (docs/decisions/20261210-group-chat-at-only.md)', () => {
  const names = ['트리나', 'Trina']
  test('a private chat: always Trina, no "@" needed; a shared one: people unless "@트리나" is in the text', () => {
    expect(sendRoute({ shared: false, text: 'hi', aiNames: names }).to).toBe('trina')
    expect(sendRoute({ shared: true, text: 'hi', aiNames: names }).to).toBe('people')
    expect(sendRoute({ shared: true, text: '@트리나 요약해 줘', aiNames: names })).toEqual({ to: 'trina', text: '@트리나 요약해 줘' })
    expect(sendRoute({ shared: true, text: '이거 @트리나 봐 줄래요?', aiNames: names })).toEqual({ to: 'trina', text: '이거 @트리나 봐 줄래요?' })
    expect(sendRoute({ shared: true, text: '@민준 이거 봐요', aiNames: names }).to).toBe('people')
  })
})

describe('mentions', () => {
  const audience = [BEN, GUEST]
  test('only people who see the chat are mentioned; never me', () => {
    expect(mentionIds('@민준 @Olga @하나 @서연', audience, ME.id)).toEqual([BEN.id, GUEST.id])
  })
  test('@someone outside the chat: named for my hint; Trina is never "outside"', () => {
    expect(mentionsOutside('@하나 봐 주세요 @트리나 @민준', [ME, BEN, GUEST, OUT], audience, ME.id, ['트리나'])).toEqual(['하나'])
    expect(mentionsOutside('mail@하나.com', [OUT], audience, ME.id, [])).toEqual([])
  })
})

describe('quotes', () => {
  test('words, deleted, withheld; only a live original jumps', () => {
    expect(quoteLook({ text: ' a\n b ' })).toEqual({ state: 'text', text: 'a b' })
    // no Markdown marks in a quote (QA 12-10)
    expect(quoteLook({ text: '- **응답 확인**: pong\n- [링크](https://x.y) `code`' })).toEqual({ state: 'text', text: '응답 확인: pong 링크 code' })
    expect(quoteLook({ text: '', deleted: true }).state).toBe('deleted')
    expect(quoteLook({ text: '', withheld: true }).state).toBe('withheld')
    expect(quoteJumps({})).toBe(true)
    expect(quoteJumps({ deleted: true })).toBe(false)
    expect(quoteJumps({ static: true })).toBe(false)
  })
  test('a quote of a person, of a question, of an answer', () => {
    const p = people({ createdAt: at(1), content: 'x'.repeat(400) })
    expect(quoteOfPeople(p).text.length).toBeLessThanOrEqual(301)
    const a = msg({ role: 'assistant', content: '답' })
    expect(quoteOfMessage(a)).toMatchObject({ kind: 'message', ai: true, text: '답' })
  })
})

const html = async (ui: React.ReactElement) => {
  const page = await mount(<MemoryRouter>{ui}</MemoryRouter>)
  const out = page.html()
  await page.unmount()
  return out
}

describe('drawing', () => {
  test('a people message is a room-style row (no bubble, no side, no name of its own: the run has it); the hover bar 답장 · ⋯; no read count', async () => {
    const theirs = await html(<PeopleMessageView p={people({ createdAt: at(1), author: BEN, canEdit: false, canDelete: false })} chatId={CHAT} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(theirs).toContain('data-run-row=""')
    expect(theirs).not.toContain('rounded-[1.125rem]')
    expect(theirs).not.toContain('items-start')
    expect(theirs).not.toContain('data-testid="message-author"')
    expect(theirs).toContain('data-testid="message-hover-bar"')
    expect(theirs).toContain('data-testid="people-reply"')
    expect(theirs).toContain('data-testid="people-more"')
    // no reactions on the bar (deferred)
    expect(theirs).not.toContain('hover-react')
    expect(theirs).not.toContain('data-testid="to-ai-tag"')
    const mine = await html(<PeopleMessageView p={people({ createdAt: at(1), editedAt: at(2) })} chatId={CHAT} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(mine).toContain('data-mine=""')
    expect(mine).not.toContain('items-end')
    expect(mine).not.toContain('bg-bubble')
    expect(mine).not.toContain('people-read-by')
    expect(mine).not.toContain('읽음')
    expect(mine).toContain('(수정됨)')
  })
  test('a deleted people message: the stub, no actions', async () => {
    const h = await html(<PeopleMessageView p={people({ createdAt: at(1), deleted: true, content: '' })} chatId={CHAT} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(h).toContain('data-testid="people-deleted"')
    expect(h).not.toContain('data-testid="message-hover-bar"')
  })
  test('a reply shows its quote; a deleted original reads "삭제된 메시지" and does not jump', async () => {
    const q: ReplyQuote = { kind: 'people', id: uuidv7(), author: BEN, text: '', deleted: true }
    const h = await html(<QuoteBlock q={q} onJump={() => {}} />)
    expect(h).toContain('삭제된 메시지')
    expect(h).not.toContain('<button')
    const live = await html(<QuoteBlock q={{ kind: 'message', id: uuidv7(), author: null, ai: true, text: '견적은 3번' }} onJump={() => {}} />)
    expect(live).toContain('<button')
    expect(live).toContain('견적은 3번')
  })
  test('a quote of an answer hidden from me (withheld, empty text): the withheld wording, no jump; a fork\'s copy does not jump', async () => {
    const h = await html(<QuoteBlock q={{ kind: 'message', id: uuidv7(), author: null, ai: true, text: '', withheld: true }} onJump={() => {}} />)
    expect(h).toContain('볼 수 없는 자료를 참고한 답이라 가려졌어요')
    expect(h).not.toContain('<button')
    const copy = await html(<QuoteBlock q={{ kind: 'message', id: uuidv7(), author: BEN, text: '그때 본 말', static: true }} onJump={() => {}} />)
    expect(copy).toContain('그때 본 말')
    expect(copy).not.toContain('<button')
  })
  test('a question to Trina: a row like a people message, no ✦ tag (the orange "@트리나" says it), its quote above the words', async () => {
    const q: ReplyQuote = { kind: 'people', id: uuidv7(), author: BEN, text: '견적 봤어요' }
    const mineQ = await html(<UserMessage m={msg({ role: 'user', content: '@트리나 정리해 줘', author: ME, replyTo: q })} chatId={CHAT} busy={false} onEdit={() => {}} onSelectBranch={() => {}} group={{ mine: true }} onReply={() => {}} onJump={() => {}} />)
    expect(mineQ).not.toContain('to-ai-tag')
    expect(mineQ).not.toContain('트리나에게')
    expect(mineQ).toContain('data-run-row=""')
    expect(mineQ).not.toContain('bg-bubble')
    expect(mineQ).toContain('data-testid="message-reply"')
    expect(mineQ).toContain('data-ai=""')
    expect(mineQ.indexOf('message-quote')).toBeLessThan(mineQ.indexOf('user-text'))
    const theirsQ = await html(<UserMessage m={msg({ role: 'user', content: 'Q', author: BEN })} chatId={CHAT} busy={false} onEdit={() => {}} onSelectBranch={() => {}} canEdit={false} group={{ mine: false }} onReply={() => {}} />)
    expect(theirsQ).not.toContain('items-start')
    expect(theirsQ).not.toContain('data-testid="message-author"')
    expect(theirsQ).not.toContain('to-ai-tag')
  })
  test('an answer in a shared chat: a row of Trina\'s run; 복사 · 다시 만들기 and 댓글 달기 under it, ⋯ on the hover bar (docs/decisions/20261211-comments-under-answers.md)', async () => {
    const h = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} onThread={() => {}} group={{ onComment: () => {}, onNewChat: () => {} }} />)
    expect(h).toContain('data-run-row=""')
    expect(h).not.toContain('answer-head')
    expect(h).not.toContain('answer-for')
    expect(h).not.toContain('민준에게')
    expect(h).toContain('data-testid="message-hover-bar"')
    expect(h).toContain('data-testid="comment-add"')
    expect(h).not.toContain('data-testid="answer-comment"')
    expect(h).toContain('data-testid="answer-more"')
    expect(h).toContain('data-testid="regenerate"')
    expect(h).not.toContain('reply-in-thread')
    // a private chat's answer: none of these
    const plain = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} />)
    expect(plain).not.toContain('data-testid="comment-add"')
    expect(plain).not.toContain('comment-line')
    expect(plain).not.toContain('data-run-row')
    // while it streams: no hover bar
    const live = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'so far', status: 'streaming' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} group={{ onComment: () => {} }} />)
    expect(live).not.toContain('message-hover-bar')
  })
  test('a phone (390 px): no hover bar (its ⋯ was 0x0, QA 12-11); a ⋯ in the row opens the long-press sheet instead', async () => {
    const g = globalThis as unknown as { matchMedia: unknown }
    const was = g.matchMedia
    g.matchMedia = (q: string) => ({ matches: q.includes('767.98'), addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} })
    try {
    const h = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} onThread={() => {}} group={{ onComment: () => {}, onNewChat: () => {} }} />)
    expect(h).not.toContain('data-testid="message-hover-bar"')
    expect(h).not.toContain('data-testid="answer-more"')
    expect(h).toContain('data-testid="answer-more-phone"')
    expect(h).toContain('aria-label="더 보기"')
    // a private chat's answer keeps its own row (no ⋯ of this kind)
    const plain = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} />)
    expect(plain).not.toContain('answer-more-phone')
    } finally { g.matchMedia = was }
  })
  test('a chat I may only read, or a deleted one: no 댓글 달기 on an answer (Chat.tsx canComment gives none)', async () => {
    const h = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} group={{}} />)
    expect(h).toContain('data-run-row=""')
    expect(h).not.toContain('data-testid="comment-add"')
  })
})

// photos and files on a people message (docs/decisions/20261210-people-message-attachments.md)
describe('the rooms\' look, after review (docs/decisions/20261210-group-chat-rooms-look.md)', () => {
  const SELECT = /select-text pointer-coarse:select-none/
  test('every message\'s words can be selected with a mouse: a people message, a question, an answer (the row turns it off)', async () => {
    const pm = await html(<PeopleMessageView p={people({ createdAt: at(1), content: '견적 봤어요' })} chatId={CHAT} mentioned={[]} meId={ME.id} onJump={() => {}} />)
    expect(pm.slice(pm.indexOf('data-testid="people-text"') - 200)).toMatch(SELECT)
    const q = await html(<UserMessage m={msg({ role: 'user', content: '@트리나 정리해 줘', author: ME })} chatId={CHAT} busy={false} onEdit={() => {}} onSelectBranch={() => {}} group={{ mine: true }} />)
    expect(q).toMatch(/class="[^"]*select-text pointer-coarse:select-none[^"]*" data-testid="user-text"/)
    const a = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} group={{ onComment: () => {} }} />)
    expect(a).toMatch(/class="min-w-0 text-reading select-text pointer-coarse:select-none"/)
  })
  test('a group chat\'s answer has no ⓘ in its row (its ⋯ menu names the model: group-chat.spec.ts)', async () => {
    const m = msg({ role: 'assistant', content: 'done', status: 'done', engine: 'claude-code', model: 'claude-sonnet-4-5' })
    const g = await html(<AssistantMessage m={m} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} group={{ onComment: () => {}, onNewChat: () => {} }} />)
    expect(g).not.toContain('data-testid="answer-model"')
    expect(g).toContain('data-testid="answer-more"')
  })
  test('a quote is one plain line: no code block, table or $math$, and a question without its "@트리나" call', () => {
    expect(quotePlain('Here it is:\n```python\nprint("hi")\n```\nDone.')).toBe('Here it is: Done.')
    // a code block the quote's cut left open
    expect(quotePlain('Look:\n```ts\nconst a = 1')).toBe('Look:')
    expect(quotePlain('Prices:\n| name | value |\n| --- | --- |\n| alpha | 1 |\nThat is all.')).toBe('Prices: That is all.')
    expect(quotePlain('Math: $x^2 + 1$ and a price of $5.')).toBe('Math: and a price of $5.')
    expect(quotePlain('$$\\int x$$ then words')).toBe('then words')
    expect(quotePlain('@트리나 시안 B 정리해 줘', true)).toBe('시안 B 정리해 줘')
    expect(quotePlain('이거 @Trina 봐 줘', true, ['트리나'])).toBe('이거 봐 줘')
    // a people message keeps an "@트리나" it wrote as text; nothing left: the plain text as it was
    expect(quotePlain('@트리나 부르면 돼요')).toBe('@트리나 부르면 돼요')
    expect(quotePlain('```\nonly code\n```')).toBe('only code')
    // through quoteLook: a question's quote drops the call, an answer's does not touch it
    expect(quoteLook({ text: '@트리나 정리해 줘' }, ['트리나'])).toEqual({ state: 'text', text: '정리해 줘' })
    expect(quoteLook({ text: '**요약**: 끝', ai: true })).toEqual({ state: 'text', text: '요약: 끝' })
  })
  test('the quote draws on one line with "…", no wider than a short sentence', async () => {
    const h = await html(<QuoteBlock q={{ kind: 'message', id: uuidv7(), author: null, ai: true, text: '아주 긴 답의 첫 줄 '.repeat(20) }} onJump={() => {}} />)
    expect(h).toMatch(/class="truncate text-sm text-muted" data-testid="quote-text"/)
    expect(h).toContain('max-w-[min(100%,28rem)]')
    expect(h).not.toContain('line-clamp-2')
  })
})

describe('photos and files to people', () => {
  const photo = { id: uuidv7(), name: '현장.png', path: '', size: 70, mime: 'image/png', kind: 'image' as const, source: 'chat' as const }
  const memo = { id: uuidv7(), name: '견적 메모.txt', path: '', size: 26, mime: 'text/plain', kind: 'text' as const, source: 'chat' as const }
  test('the quote of a photo or a file sent alone says what it was', async () => {
    expect(quoteOfPeople(people({ createdAt: at(1), content: '', attachments: [photo] })).files).toEqual({ n: 1, photos: true })
    expect(quoteOfPeople(people({ createdAt: at(1), content: '', attachments: [photo, memo] })).files).toEqual({ n: 2, photos: false })
    // words: the words, never the files
    expect(quoteOfPeople(people({ createdAt: at(1), content: '메모', attachments: [memo] })).files).toBeUndefined()
    const one = await html(<QuoteBlock q={{ kind: 'people', id: uuidv7(), author: BEN, text: '', files: { n: 1, photos: true } }} onJump={() => {}} />)
    expect(one).toContain('사진을 보냈어요')
    const three = await html(<QuoteBlock q={{ kind: 'people', id: uuidv7(), author: BEN, text: '', files: { n: 3, photos: false } }} onJump={() => {}} />)
    expect(three).toContain('파일 3개를 보냈어요')
  })
  test('drawn: the photo as a thumbnail and the file as a row under the words, as a room\'s message; a photo alone has no words and no Copy', async () => {
    const both = await html(<PeopleMessageView p={people({ createdAt: at(1), author: BEN, content: '견적 메모예요', attachments: [photo, memo], canEdit: false, canDelete: false })} chatId={CHAT} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(both).toContain('data-testid="people-attachments"')
    expect(both).toContain('data-testid="attachment-image"')
    expect(both).toContain('견적 메모.txt')
    expect(both.indexOf('people-text')).toBeLessThan(both.indexOf('people-attachments'))
    const alone = await html(<PeopleMessageView p={people({ createdAt: at(1), content: '', attachments: [photo] })} chatId={CHAT} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(alone).toContain('data-testid="attachment-image"')
    expect(alone).not.toContain('data-testid="people-text"')
    expect(alone).not.toContain('data-testid="people-copy"')
  })
})

describe('the notice level (QA of build 1b3997981a)', () => {
  const people = { shared: { kind: 'people' as const, by: BEN, audience: 2, answering: null, mine: true, canDelete: false }, projectId: null }
  const project = { shared: { kind: 'project' as const, by: BEN, audience: 2, answering: null, mine: true, canDelete: false }, projectId: 'p1' }
  test('the default: my room default, else the chat\'s kind (people: all; a project\'s: mentions); unknown without my settings', () => {
    expect(chatDefaultLevel(people, { roomLevel: 'direct' })).toBe('all')
    expect(chatDefaultLevel(project, { roomLevel: 'direct' })).toBe('mentions')
    expect(chatDefaultLevel(project, { roomLevel: 'all' })).toBe('all')
    expect(chatDefaultLevel(people, { roomLevel: 'none' })).toBe('off')
    expect(chatDefaultLevel(people, null)).toBe(null)
  })
  test('the title\'s mark: only my own off (mentions only has none)', async () => {
    expect(await html(<ChatNotifyMark chat={{ notifyLevel: 'off', notifyLevelSource: 'own', projectId: null }} />)).toContain('data-level="off"')
    expect(await html(<ChatNotifyMark chat={{ notifyLevel: 'mentions', notifyLevelSource: 'own', projectId: null }} />)).not.toContain('chat-notify-mark')
    // a project chat's default (mentions) and my own "all": nothing
    expect(await html(<ChatNotifyMark chat={{ notifyLevel: 'mentions', notifyLevelSource: 'kind_default', projectId: 'p1' }} />)).not.toContain('chat-notify-mark')
    expect(await html(<ChatNotifyMark chat={{ notifyLevel: 'all', notifyLevelSource: 'own', projectId: null }} />)).not.toContain('chat-notify-mark')
  })
})
