// A shared chat as a group chat with Trina in it (docs/decisions/20261210-shared-chat-group-chat.md; lib/groupChat.ts,
// components/chat/GroupChat.tsx): the timeline, the box's switch kept per chat, where a send goes (the shared
// chat-send-route.ts), "Ask Trina" under my fresh people message, mentions, quotes, and how the messages draw.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { MemoryRouter } from 'react-router-dom'
import { sendRoute } from '@mycel/shared'
import { uuidv7, type PeopleMessage, type ReplyQuote } from '@mycel/shared/api'
import { askAiTarget, ASK_AI_MS, mentionIds, mentionsOutside, mergeTimeline, myLatestPeople, olderToLoad, quoteJumps, quoteLook, quoteOfMessage, quoteOfPeople, readSide, replyAsksAi, writeSide } from '../../src/lib/groupChat'
import { AssistantMessage, UserMessage } from '../../src/components/chat/Messages'
import { AddressSwitch, ChatNotifyMark, PeopleMessageView, QuoteBlock, chatDefaultLevel } from '../../src/components/chat/GroupChat'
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

describe('the switch and where a send goes', () => {
  test('kept per chat, starting on Trina', () => {
    const a = uuidv7(), b = uuidv7()
    expect(readSide(ME.id, a)).toBe('trina')
    writeSide(ME.id, a, 'people')
    expect(readSide(ME.id, a)).toBe('people')
    expect(readSide(ME.id, b)).toBe('trina')
    writeSide(ME.id, a, 'trina')
    expect(readSide(ME.id, a)).toBe('trina')
  })
  const names = ['트리나', 'Trina']
  test('a private chat: always Trina; a shared one: the switch', () => {
    expect(sendRoute({ shared: false, toggle: 'people', text: 'hi', aiNames: names }).to).toBe('trina')
    expect(sendRoute({ shared: true, toggle: 'people', text: 'hi', aiNames: names }).to).toBe('people')
    expect(sendRoute({ shared: true, toggle: 'trina', text: 'hi', aiNames: names }).to).toBe('trina')
  })
  test('"@트리나" at the start asks her and is taken off; a reply goes its own way', () => {
    expect(sendRoute({ shared: true, toggle: 'people', text: '@트리나 요약해 줘', aiNames: names })).toEqual({ to: 'trina', text: '요약해 줘' })
    expect(sendRoute({ shared: true, toggle: 'people', text: 'ok', replyTo: { ai: replyAsksAi({ kind: 'message', ai: true }) }, aiNames: names }).to).toBe('trina')
    expect(sendRoute({ shared: true, toggle: 'trina', text: 'ok', replyTo: { ai: replyAsksAi({ kind: 'people' }) }, aiNames: names }).to).toBe('people')
    expect(sendRoute({ shared: true, toggle: 'trina', text: 'ok', replyTo: { ai: replyAsksAi({ kind: 'message' }) }, aiNames: names }).to).toBe('people')
  })
})

describe('"Ask Trina" under my fresh people message', () => {
  const now = Date.parse(at(30))
  test('mine, under a minute old, nobody wrote after it', () => {
    const p = people({ createdAt: at(10) })
    expect(askAiTarget([{ kind: 'people', p }], ME.id, now, new Set())?.id).toBe(p.id)
    // a minute later: gone
    expect(askAiTarget([{ kind: 'people', p }], ME.id, Date.parse(at(10)) + ASK_AI_MS + 1, new Set())).toBeNull()
    // asked already
    expect(askAiTarget([{ kind: 'people', p }], ME.id, now, new Set([p.id]))).toBeNull()
  })
  test('someone else writing after it ends it', () => {
    const p = people({ createdAt: at(10) })
    const other = people({ createdAt: at(12), author: BEN })
    expect(askAiTarget([{ kind: 'people', p }, { kind: 'people', p: other }], ME.id, now, new Set())).toBeNull()
    const q = msg({ role: 'user', author: BEN, createdAt: at(12) })
    expect(askAiTarget([{ kind: 'people', p }, { kind: 'message', m: q, i: 0 }], ME.id, now, new Set())).toBeNull()
  })
  test('not under someone else\'s message, nor a deleted one', () => {
    expect(askAiTarget([{ kind: 'people', p: people({ createdAt: at(10), author: BEN }) }], ME.id, now, new Set())).toBeNull()
    expect(askAiTarget([{ kind: 'people', p: people({ createdAt: at(10), deleted: true }) }], ME.id, now, new Set())).toBeNull()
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
    expect(replyAsksAi(quoteOfMessage(a))).toBe(true)
    expect(replyAsksAi(quoteOfMessage(msg({ role: 'user', author: BEN, content: 'q' })))).toBe(false)
  })
  test('"read by" goes on my newest people message', () => {
    const a = people({ createdAt: at(1) }), b = people({ createdAt: at(2) }), c = people({ createdAt: at(3), author: BEN })
    expect(myLatestPeople([a, b, c], ME.id)).toBe(b.id)
  })
})

const html = async (ui: React.ReactElement) => {
  const page = await mount(<MemoryRouter>{ui}</MemoryRouter>)
  const out = page.html()
  await page.unmount()
  return out
}

describe('drawing', () => {
  test('a people message of someone else: on the left, their name; mine: on the right with "읽음 N"', async () => {
    const theirs = await html(<PeopleMessageView p={people({ createdAt: at(1), author: BEN, canEdit: false, canDelete: false })} chatId={CHAT} mine={false} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(theirs).toContain('items-start')
    expect(theirs).toContain('data-testid="message-author"')
    expect(theirs).toContain('민준')
    expect(theirs).toContain('data-testid="people-reply"')
    expect(theirs).not.toContain('data-testid="to-ai-tag"')
    const mine = await html(<PeopleMessageView p={people({ createdAt: at(1), editedAt: at(2) })} chatId={CHAT} mine readBy={2} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(mine).toContain('items-end')
    expect(mine).toContain('읽음 2')
    expect(mine).toContain('(수정됨)')
    expect(mine).not.toContain('data-testid="message-author"')
  })
  test('a deleted people message: the stub, no actions', async () => {
    const h = await html(<PeopleMessageView p={people({ createdAt: at(1), deleted: true, content: '' })} chatId={CHAT} mine mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(h).toContain('data-testid="people-deleted"')
    expect(h).not.toContain('data-testid="people-actions"')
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
  test('a question to Trina carries the ✦ tag: mine on the right, someone else\'s on the left under their name', async () => {
    const mineQ = await html(<UserMessage m={msg({ role: 'user', content: 'Q', author: ME })} chatId={CHAT} busy={false} onEdit={() => {}} onSelectBranch={() => {}} group={{ mine: true }} onReply={() => {}} />)
    expect(mineQ).toContain('data-testid="to-ai-tag"')
    expect(mineQ).toContain('items-end')
    expect(mineQ).toContain('data-testid="message-reply"')
    const theirsQ = await html(<UserMessage m={msg({ role: 'user', content: 'Q', author: BEN })} chatId={CHAT} busy={false} onEdit={() => {}} onSelectBranch={() => {}} canEdit={false} group={{ mine: false }} onReply={() => {}} />)
    expect(theirsQ).toContain('items-start')
    expect(theirsQ).toContain('민준')
    expect(theirsQ).toContain('data-testid="to-ai-tag"')
  })
  test('an answer in a group chat: "for <asker>", 복사 · 답장 · ⋯; no "Reply in thread"', async () => {
    const h = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} onThread={() => {}} group={{ asker: BEN, onReply: () => {}, onNewChat: () => {} }} />)
    expect(h).toContain('data-testid="answer-head"')
    expect(h).toContain('민준에게')
    expect(h).toContain('data-testid="answer-reply"')
    expect(h).toContain('data-testid="answer-more"')
    expect(h).not.toContain('reply-in-thread')
    // a private chat's answer: none of these
    const plain = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} />)
    expect(plain).not.toContain('data-testid="answer-reply"')
    expect(plain).not.toContain('data-testid="answer-head"')
  })
  test('a chat I may only read, or a deleted one: no 답장 on an answer (Chat.tsx canReply gives none)', async () => {
    const h = await html(<AssistantMessage m={msg({ role: 'assistant', content: 'done', status: 'done' })} chatId={CHAT} isLast busy={false} switchedFrom={null} onRegenerate={() => {}} onSelectBranch={() => {}} onAskOwnFolder={() => {}} group={{ asker: BEN }} />)
    expect(h).toContain('data-testid="answer-head"')
    expect(h).not.toContain('data-testid="answer-reply"')
  })
  test('the switch: "트리나에게" or "사람들에게"; a reply to her answer says "· 답장"', async () => {
    expect(await html(<AddressSwitch side="trina" onSide={() => {}} />)).toContain('트리나에게')
    expect(await html(<AddressSwitch side="people" onSide={() => {}} />)).toContain('사람들에게')
    const r = await html(<AddressSwitch side="people" onSide={() => {}} reply="trina" />)
    expect(r).toContain('트리나에게')
    expect(r).toContain('답장')
  })
  test('Tab or a pick while replying: the switch shows where the reply goes now, its other choice unticked', async () => {
    const page = await mount(<MemoryRouter><AddressSwitch side="trina" onSide={() => {}} reply="people" /></MemoryRouter>)
    try {
      expect(page.html()).toContain('사람들에게')
      await page.click('address-switch')
      const body = page.container.ownerDocument!.body
      expect(body.querySelector('[data-testid="address-people"]')!.getAttribute('aria-checked')).toBe('true')
      expect(body.querySelector('[data-testid="address-trina"]')!.getAttribute('aria-checked')).toBe('false')
    } finally {
      await page.unmount()
    }
  })
})

// photos and files on a people message (docs/decisions/20261210-people-message-attachments.md)
describe('photos and files to people', () => {
  const photo = { id: uuidv7(), name: '현장.png', path: '', size: 70, mime: 'image/png', kind: 'image' as const, source: 'chat' as const }
  const memo = { id: uuidv7(), name: '견적 메모.txt', path: '', size: 26, mime: 'text/plain', kind: 'text' as const, source: 'chat' as const }
  test('a photo alone: no words to ask Trina with, so no Ask chip', () => {
    const p = people({ createdAt: at(10), content: '', attachments: [photo] })
    expect(askAiTarget([{ kind: 'people', p }], ME.id, Date.parse(at(30)), new Set())).toBeNull()
    // with words it is offered as before
    const w = people({ createdAt: at(10), content: '이거 봐요', attachments: [photo] })
    expect(askAiTarget([{ kind: 'people', p: w }], ME.id, Date.parse(at(30)), new Set())?.id).toBe(w.id)
  })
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
  test('drawn: the photo as a thumbnail and the file as a row above the words; a photo alone has no bubble and no Copy', async () => {
    const both = await html(<PeopleMessageView p={people({ createdAt: at(1), author: BEN, content: '견적 메모예요', attachments: [photo, memo], canEdit: false, canDelete: false })} chatId={CHAT} mine={false} mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(both).toContain('data-testid="people-attachments"')
    expect(both).toContain('data-testid="attachment-image"')
    expect(both).toContain('견적 메모.txt')
    expect(both.indexOf('people-attachments')).toBeLessThan(both.indexOf('people-text'))
    const alone = await html(<PeopleMessageView p={people({ createdAt: at(1), content: '', attachments: [photo] })} chatId={CHAT} mine mentioned={[]} meId={ME.id} onReply={() => {}} onJump={() => {}} />)
    expect(alone).toContain('data-testid="attachment-image"')
    expect(alone).not.toContain('data-testid="people-text"')
    expect(alone).not.toContain('data-testid="people-copy"')
    expect(alone).toContain('items-end')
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
