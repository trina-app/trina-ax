// "@전체" in a shared chat's comment box (docs/decisions/20261221-comment-mention-everyone.md; components/chat/
// ChatMentionMenu.tsx, Comments.tsx, rooms/MessageText.tsx): the rooms' row, offered only in a comment box the server
// allows with 2+ other people, first for a bare "@" and after the people once something is typed; picking writes the
// language's word, which makes the send's mentionsAll; a sent comment shows it as a mention (strong for everyone but
// its writer), in the panel and in its previews.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'bun:test'
import { act, useRef, useState } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { UserRef } from '@mycel/shared/api'
import { translate, useLocaleStore } from '../../src/i18n'
import { everyoneCount, useChatMentionMenu } from '../../src/components/chat/ChatMentionMenu'
import { CommentPreview, mentionsAllIn } from '../../src/components/chat/Comments'
import { MentionedText } from '../../src/components/rooms/MessageText'
import { MENTION_ALL_WORDS } from '../../src/components/rooms/useMentionMenu'
import { ALL_MENTION_ID, allMentionNames } from '../../src/lib/rooms'
import { FakeElement, FakeEvent, installDom, mount, removeDom, type Mounted } from './dom-host'
import { BEN, CY, ME } from './rooms-fixtures'

const ko = (k: Parameters<typeof translate>[1], p?: Parameters<typeof translate>[2]) => translate('ko', k, p)
const WAIT = 4000
const DOM_TEST_MS = 20_000

describe('when it is offered and what a send carries', () => {
  test('a comment box the server allows, with 2+ other people', () => {
    const people = [ME, BEN, CY]
    expect(everyoneCount({ people, meId: ME.id, comment: true, everyone: true })).toBe(2)
    // the server did not allow it (a chat the whole team sees, and I am a member)
    expect(everyoneCount({ people, meId: ME.id, comment: true })).toBe(0)
    // one other person: a single "@name" says it
    expect(everyoneCount({ people: [ME, BEN], meId: ME.id, comment: true, everyone: true })).toBe(0)
    // the chat's main box asks Trina: no "@전체" there
    expect(everyoneCount({ people, meId: ME.id, everyone: true })).toBe(0)
    expect(everyoneCount(undefined)).toBe(0)
  })
  test('mentionsAll goes with a send whose text has the word where a mention may start', () => {
    const g = { people: [ME, BEN, CY], meId: ME.id, comment: true, everyone: true }
    expect(mentionsAllIn('@전체 점심 어때요?', g)).toBe(true)
    expect(mentionsAllIn('ok @everyone', g)).toBe(true)
    expect(mentionsAllIn('mail@everyone.com', g)).toBe(false)
    expect(mentionsAllIn('전체 점심', g)).toBe(false)
    expect(mentionsAllIn('@전체 점심', { ...g, everyone: false })).toBe(false)
  })
})

describe('a sent comment shows it', () => {
  test('MentionedText: "@전체" in the mention colour, strong in someone else\'s comment', () => {
    const marks = [{ id: BEN.id, name: BEN.name }, ...allMentionNames({ mentionsAll: true }, MENTION_ALL_WORDS)]
    const others = renderToStaticMarkup(<MentionedText text="@전체 @Ben 3시" mentioned={marks} meId={ME.id} allStrong />)
    expect(others).toContain('data-mention="all"')
    expect(others).toMatch(/<span class="[^"]*bg-accent-soft[^"]*" data-mention="all"[^>]*>@전체<\/span>/)
    const mine = renderToStaticMarkup(<MentionedText text="@전체 3시" mentioned={marks} meId={ME.id} />)
    expect(mine).toMatch(/<span class="font-medium text-accent-text" data-mention="all"[^>]*>@전체<\/span>/)
    // without the mark (typed on an older build, or edited away) it is text
    expect(renderToStaticMarkup(<MentionedText text="@전체 3시" mentioned={[]} meId={ME.id} />)).not.toContain('data-mention')
  })
  test('CommentPreview: the same in the one-line previews', () => {
    const html = renderToStaticMarkup(<CommentPreview p={{ content: '@everyone lunch', attachments: [], mentionsAll: true, author: BEN }} mentioned={[]} meId={ME.id} />)
    expect(html).toContain('data-mention="all"')
    expect(renderToStaticMarkup(<CommentPreview p={{ content: '@everyone lunch', attachments: [] }} mentioned={[]} meId={ME.id} />)).not.toContain('data-mention')
  })
  test('the id it uses is the rooms\' one', () => expect(allMentionNames({ mentionsAll: true }, ['전체'])).toEqual([{ id: ALL_MENTION_ID, name: '전체' }]))
})

// ---------------- the "@" list in the box ----------------
const locale = useLocaleStore.getState().locale
beforeAll(() => { installDom() })
beforeEach(() => { useLocaleStore.setState({ locale: 'ko' }) })
afterEach(() => { useLocaleStore.setState({ locale }) })
afterAll(() => { removeDom() })

const setValue = Object.getOwnPropertyDescriptor(FakeElement.prototype, 'value')!.set!
type Box = FakeElement & { value: string; selectionStart: number; selectionEnd: number }
function Harness({ people, everyone }: { people: UserRef[]; everyone: number }) {
  const [text, setText] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const m = useChatMentionMenu({ text, setText, input, people, meId: ME.id, enabled: true, ai: false, everyone })
  return (
    <div>
      {m.list}
      <textarea ref={input} data-testid="box" value={text} onChange={(e) => setText(e.target.value)} onKeyUp={m.track} onKeyDown={(e) => { m.onKeyDown(e) }} />
      <span data-testid="text">{text}</span>
    </div>
  )
}
async function typeText(box: Box, s: string) {
  await act(async () => {
    const at = box.value.length
    setValue.call(box, box.value + s)
    box.setSelectionRange(at + s.length, at + s.length)
    box.dispatchEvent(new FakeEvent('input', { bubbles: true }))
    box.dispatchEvent(new FakeEvent('keyup', { bubbles: true }))
  })
}
const rows = (m: Mounted) => (m.find('mention-menu')?.querySelectorAll('[data-testid="mention-option"]') ?? []).map((b) => (b.hasAttribute('data-all') ? 'all:' : '') + b.textContent)

describe('the comment box\'s "@" list', () => {
  test('"@전체" first for a bare "@", with how many it tells; picked, it writes the word', async () => {
    const m = await mount(<Harness people={[ME, BEN, CY]} everyone={2} />)
    try {
      const box = m.get('box') as Box
      await typeText(box, '@')
      await m.until(() => m.find('mention-menu'), 'the @ list', WAIT)
      expect(rows(m)[0]).toBe(`all:전체${ko('rooms.mentionAllHint', { n: 2 })}`)
      expect(rows(m).length).toBe(3)
      await act(async () => { box.dispatchEvent(new FakeEvent('keydown', { bubbles: true, cancelable: true, key: 'Enter' })) })
      await m.until(() => m.get('text').textContent === '@전체 ', 'the word in the box', WAIT)
    } finally { await m.unmount() }
  }, DOM_TEST_MS)

  test('not offered: no row', async () => {
    const m = await mount(<Harness people={[ME, BEN, CY]} everyone={0} />)
    try {
      const box = m.get('box') as Box
      await typeText(box, '@')
      await m.until(() => m.find('mention-menu'), 'the @ list', WAIT)
      expect(rows(m).some((r) => r.startsWith('all:'))).toBe(false)
    } finally { await m.unmount() }
  }, DOM_TEST_MS)
})
