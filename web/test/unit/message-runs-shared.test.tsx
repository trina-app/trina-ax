// One implementation of message runs for rooms and shared group chats (components/rooms/MessageRun.tsx MessageRuns;
// docs/decisions/20261210-group-chat-rooms-look.md): a room's timeline (RoomMessages) and a group chat's timeline
// (lib/groupChat.ts groupRunItems, drawn by pages/Chat.tsx) go through the same component, so their runs, run heads,
// date lines and phone times read the same. A question to Trina joins its asker's run; her answer is a run of its own
// under her face and name; a who-sees line is an event line in its place.
import { expect, test } from 'bun:test'
import { renderToStaticMarkup } from 'react-dom/server'
import { MemoryRouter } from 'react-router-dom'
import { uuidv7, type PeopleMessage } from '@mycel/shared/api'
import { translate } from '../../src/i18n'
import { MessageRuns } from '../../src/components/rooms/MessageRun'
import { RoomMessages } from '../../src/components/rooms/RoomMessages'
import { groupRunItems, mergeTimeline, type TimelineItem } from '../../src/lib/groupChat'
import { CHAT, msg } from './fixtures'
import { at as roomAt, BEN, CY, ME, message } from './rooms-fixtures'

const count = (html: string, s: string) => html.split(s).length - 1
const at = (min: number, day = 10) => new Date(Date.UTC(2026, 11, day, 1, min)).toISOString()
const people = (o: Partial<PeopleMessage> & Pick<PeopleMessage, 'createdAt'>): PeopleMessage => ({ id: uuidv7(), chatId: CHAT, author: ME, content: 'hi', mentions: [], editedAt: null, canEdit: true, canDelete: true, ...o })

/** a group chat's timeline as the page draws it, each row a plain line naming what it is */
function groupHtml(timeline: TimelineItem<ReturnType<typeof msg>>[], events: { at: string; kind: string; actor: string; names: string[] }[] = []) {
  const items = groupRunItems(timeline, events, true)
  return renderToStaticMarkup(
    <MemoryRouter>
      <MessageRuns messages={items} line={(f) => (f.kind === 'event' ? <p data-testid="chat-event">{f.e.actor}</p> : null)} row={(x) => (x.kind === 'event' ? null : <p data-testid="row">{x.row.kind === 'people' ? x.row.p.content : x.row.m.content}</p>)} />
    </MemoryRouter>,
  )
}

test('a group chat: a person\'s people messages and their question to Trina are one run; her answer is a run under her face and name', () => {
  const p1 = people({ createdAt: at(1), content: 'poster ready?' })
  const q = msg({ role: 'user', content: '@Trina three titles', author: ME, createdAt: at(2) })
  const a = msg({ role: 'assistant', content: 'Here are three', parentId: q.id, createdAt: at(2), status: 'done' })
  const p2 = people({ createdAt: at(3), author: BEN, content: 'number 2' })
  const p3 = people({ createdAt: at(4), author: BEN, content: 'and 300 copies?' })
  const html = groupHtml(mergeTimeline([q, a], [p1, p2, p3], true))
  // me (p1 + the question), Trina, Ben (two messages)
  expect(count(html, 'data-testid="room-run"')).toBe(3)
  expect(count(html, 'data-testid="row"')).toBe(5)
  expect(count(html, 'data-testid="room-run-head"')).toBe(3)
  // her run: the AI's name, the same words a room uses for her
  expect(html).toContain(translate('en', 'rooms.aiName'))
  // one date line on top, as a room's first run of a day
  expect(count(html, 'data-testid="room-day"')).toBe(1)
})

test('a group chat: a new day starts with a date line; a who-sees line is an event line that cuts the run', () => {
  const p1 = people({ createdAt: at(1, 9), content: 'yesterday' })
  const p2 = people({ createdAt: at(1), content: 'today' })
  const p3 = people({ createdAt: at(3), content: 'after Cy joined' })
  const html = groupHtml(mergeTimeline([], [p1, p2, p3], true), [{ at: at(2), kind: 'added', actor: 'Ben', names: ['Cy'] }])
  expect(count(html, 'data-testid="room-day"')).toBe(2)
  expect(count(html, 'data-testid="chat-event"')).toBe(1)
  // the event line breaks my run in two
  expect(count(html, 'data-testid="room-run"')).toBe(3)
})

test('a quiet line under an answer (the answer to its cards) stays in Trina\'s run', () => {
  const q = msg({ role: 'user', content: 'Q', author: ME, createdAt: at(1) })
  const a = msg({ role: 'assistant', content: 'A', parentId: q.id, createdAt: at(1), status: 'done' })
  const c = msg({ role: 'user', content: 'picked', author: ME, createdAt: at(20), parentId: a.id, cardAnswer: { choices: ['Open'] } })
  const items = groupRunItems(mergeTimeline([q, a, c], [], true), [], true)
  expect(items.map((x) => x.authorKind)).toEqual(['user', 'ai', 'ai'])
  expect(count(groupHtml(mergeTimeline([q, a, c], [], true)), 'data-testid="room-run"')).toBe(2)
})

test('rooms and group chats draw the same run: the same run box, head and face classes from one component', () => {
  const R = uuidv7()
  const room = renderToStaticMarkup(<RoomMessages roomId={R} messages={[message({ roomId: R, seq: 1, author: BEN }), message({ roomId: R, seq: 2, author: CY, createdAt: roomAt(3) })]} pending={[]} meId={ME.id} members={[ME, BEN, CY]} onThread={() => {}} />)
  const chat = groupHtml(mergeTimeline([], [people({ createdAt: at(1), author: BEN }), people({ createdAt: at(30), author: CY })], true))
  const runBox = (html: string) => html.match(/<div class="([^"]*)" data-testid="room-run"/)?.[1]
  const head = (html: string) => html.match(/<div class="([^"]*)" data-testid="room-run-head"/)?.[1]
  expect(runBox(chat)).toBeTruthy()
  expect(runBox(chat)).toBe(runBox(room))
  expect(head(chat)).toBe(head(room))
  expect(count(chat, 'data-testid="room-run-name"')).toBe(count(room, 'data-testid="room-run-name"'))
})
