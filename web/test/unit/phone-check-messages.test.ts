// The phone check's window messages (components/stepup/phone-check-frame.ts phoneCheckAction, sendTicket): only the frame's own
// window at the page's origin is heard, only about this check, and the ticket goes to that window at that origin only.
import { describe, expect, test } from 'bun:test'
import { PHONE_CHECK_MESSAGE } from '@mycel/shared/cloud-protocol/sms'
import { phoneCheckAction, sendTicket } from '../../src/components/stepup/phone-check-frame'

const ORIGIN = 'https://account.trina.app'
const NONCE = 'n'.repeat(43)
const frame = { name: 'the frame window' }
const other = { name: 'another window' }
const msg = (o: Record<string, unknown>) => ({ type: PHONE_CHECK_MESSAGE, v: 1, ...o })
const from = (data: unknown, source: unknown = frame, origin = ORIGIN) => phoneCheckAction({ source, origin, data }, frame, ORIGIN, NONCE)

describe('phone check messages', () => {
  test('from the frame at the page origin: ready, height, done, closed are heard', () => {
    expect(from(msg({ event: 'ready' }))).toEqual({ do: 'ticket' })
    expect(from(msg({ event: 'height', px: 50 }))).toEqual({ do: 'height', px: 160 })
    expect(from(msg({ event: 'height', px: 3000 }))).toEqual({ do: 'height', px: 900 })
    expect(from(msg({ event: 'done', nonce: NONCE }))).toEqual({ do: 'done' })
    expect(from(msg({ event: 'closed', nonce: NONCE, reason: 'cant_text' }))).toEqual({ do: 'closed', reason: 'cant_text' })
    expect(from(msg({ event: 'closed', nonce: null, reason: 'bad_ticket' }))).toEqual({ do: 'closed', reason: 'bad_ticket' })
  })

  test('done and ready from another window, or from the frame at another origin, are ignored', () => {
    for (const event of [msg({ event: 'ready' }), msg({ event: 'done', nonce: NONCE }), msg({ event: 'closed', nonce: NONCE, reason: 'cancel' })]) {
      expect(from(event, other)).toBeNull()
      expect(from(event, null)).toBeNull()
      expect(from(event, frame, 'https://evil.example')).toBeNull()
      expect(from(event, frame, 'https://account.trina.app.evil.example')).toBeNull()
      expect(from(event, frame, 'http://account.trina.app')).toBeNull()
      // no frame yet: nothing is heard
      expect(phoneCheckAction({ source: frame, origin: ORIGIN, data: event }, null, ORIGIN, NONCE)).toBeNull()
    }
  })

  test("another check's done or closed, and anything not a phone-check message, are ignored", () => {
    expect(from(msg({ event: 'done', nonce: 'm'.repeat(43) }))).toBeNull()
    expect(from(msg({ event: 'closed', nonce: 'm'.repeat(43), reason: 'cancel' }))).toBeNull()
    expect(from({ type: 'other', v: 1, event: 'done', nonce: NONCE })).toBeNull()
    expect(from(msg({ event: 'done', nonce: NONCE, extra: 1 }))).toBeNull()
    expect(from('done')).toBeNull()
    // the page never sends a ticket; one "from" it is not an action
    expect(from(msg({ event: 'ticket', ticket: 'a.b' }))).toBeNull()
  })

  test("the ticket is posted to the frame's window at the page's origin only, never '*'", () => {
    const posts: [unknown, string][] = []
    sendTicket({ postMessage: ((m: unknown, o: string) => { posts.push([m, o]) }) as Window['postMessage'] }, ORIGIN, 'p.s')
    expect(posts).toEqual([[{ type: PHONE_CHECK_MESSAGE, v: 1, event: 'ticket', ticket: 'p.s' }, ORIGIN]])
  })
})
