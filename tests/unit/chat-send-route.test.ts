// Where a send from a chat's main box goes (shared/src/chat-send-route.ts; docs/decisions/20261210-shared-chat-group-chat.md
// "Rule, the box", docs/decisions/20261210-main-box-mentions.md): a private chat always asks Trina; in a shared chat the
// switch decides, "@<Trina>" at the start or a reply to one of her answers asks her whatever the switch says, a reply to a
// person never does, and an @person never decides anything.
import { expect, test } from 'bun:test'
import { sendRoute } from '@mycel/shared'

const NAMES = ['Trina', '트리나']
const r = (o: Partial<Parameters<typeof sendRoute>[0]>) => sendRoute({ shared: true, toggle: 'people', text: 'hello', aiNames: NAMES, ...o })

test('a private chat: always Trina, the text as typed', () => {
  expect(sendRoute({ shared: false, toggle: 'people', text: '@bob hi', aiNames: NAMES })).toEqual({ to: 'trina', text: '@bob hi' })
})

test('a shared chat: the switch, unless "@Trina" leads or the reply is to her answer', () => {
  expect(r({})).toEqual({ to: 'people', text: 'hello' })
  expect(r({ toggle: 'trina' })).toEqual({ to: 'trina', text: 'hello' })
  expect(r({ text: '@Trina what is new?' })).toEqual({ to: 'trina', text: 'what is new?' })
  expect(r({ text: '@trina, sum it up' })).toEqual({ to: 'trina', text: 'sum it up' })
  expect(r({ text: '@트리나 요약해 줘' }).to).toBe('trina')
  expect(r({ replyTo: { ai: true } })).toEqual({ to: 'trina', text: 'hello' })
  // a reply to a person never asks her, whatever the switch says
  expect(r({ toggle: 'trina', replyTo: { ai: false } })).toEqual({ to: 'people', text: 'hello' })
  // an @person (or "@Trina" not at the start) decides nothing
  expect(r({ text: '@bob look' })).toEqual({ to: 'people', text: '@bob look' })
  expect(r({ text: 'ask @Trina later' })).toEqual({ to: 'people', text: 'ask @Trina later' })
  expect(r({ toggle: 'trina', text: '@bob look' })).toEqual({ to: 'trina', text: '@bob look' })
})
