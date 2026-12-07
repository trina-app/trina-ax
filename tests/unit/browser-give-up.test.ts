// The AI gives up on a page that does not open (docs/decisions/20261207-app-browser-open-timeout.md): in one answer the
// second failed open of a page says to stop and tell the user, a third open of it is refused without reaching the
// desktop app, other pages still open, and browser steps failing in a row get a note too. Real runtime, fake engine.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { BrowserGiveUp, FAILS_IN_A_ROW_MAX, GIVE_UP_NOTE, GIVE_UP_REFUSAL, openHost } from '../../server/src/chat/browser-give-up'
import { BROWSER_GIVE_UP_RULE } from '../../server/src/chat/prompt'

setDefaultTimeout(30_000)
const fake = (...ds: unknown[]) => ds.map((d) => '@fake ' + JSON.stringify(d)).join('\n')
const cm = () => 'cm-' + crypto.randomUUID()
const DESK = 'win-desk-giveup1'
const STUCK = 'https://stuck.example.com/athn/login.do'
const TIMED_OUT = 'The page did not open: https://stuck.example.com/athn/login.do sent nothing to show within 30 seconds, so opening it was stopped.'

let h: Harness
let desk: TestSocket
beforeAll(async () => {
  h = await startHarness({ name: 'browser-give-up', askUserTimeoutMs: 5000 })
  desk = await h.ws('alice', { windowId: DESK, client: 'desktop' })
  await desk.next('hello')
})
afterAll(async () => { desk?.close(); await h.close() })

/** the desktop app: answers each browser.call; returns the calls it got */
function serve(answer: (call: { callId: string; tool: string; args: Record<string, unknown> }) => unknown) {
  const done = new Set<string>()
  const got: { tool: string; args: Record<string, unknown> }[] = []
  const timer = setInterval(() => {
    for (const f of desk.frames) {
      if (f.type !== 'browser.call' || done.has(f.data.call.callId)) continue
      done.add(f.data.call.callId)
      got.push({ tool: f.data.call.tool, args: f.data.call.args })
      desk.send({ type: 'browser.ack', callId: f.data.call.callId })
      desk.send({ type: 'browser.result', result: answer(f.data.call) })
    }
  }, 20)
  return { got, stop: () => clearInterval(timer) }
}

async function answer(content: string) {
  const chat = await h.api('alice').call(API.createChat, { body: {} })
  const r = await h.api('alice', { window: DESK, client: 'desktop' }).call(API.sendMessage, { params: { id: chat.id }, body: { content, clientMessageId: cm(), attachmentIds: [] } })
  const d = await desk.next('message.done', (f) => f.data.messageId === r.assistantMessage.id, 20_000)
  return d.data.message.content.split(' | ').map((x: string) => x.trim())
}

describe('a page that does not open', () => {
  test('second failure says stop; the third open is refused without reaching the app; another site still opens', async () => {
    const s = serve((c) => String(c.args.url).includes('stuck.example.com')
      ? { callId: c.callId, ok: false, content: [], error: TIMED_OUT }
      : { callId: c.callId, ok: true, content: [{ type: 'text', text: `opened ${c.args.url}` }] })
    try {
      const nav = (url: string) => ({ tool: 'navigate', args: { url }, sayResult: true })
      const parts = await answer(fake(nav(STUCK), { say: ' | ' }, nav('https://www.stuck.example.com/'), { say: ' | ' }, nav(STUCK), { say: ' | ' }, nav('https://example.org/')))
      expect(parts[0]).toContain(TIMED_OUT)
      expect(parts[0]).not.toContain('failed to open')
      // the second failure (www. is the same page's host)
      expect(parts[1]).toContain(GIVE_UP_NOTE('stuck.example.com', 2))
      // the third: refused here, never sent to the app
      expect(parts[2]).toContain(GIVE_UP_REFUSAL('stuck.example.com', 2))
      expect(parts[3]).toContain('opened https://example.org/')
      expect(s.got.filter((c) => String(c.args.url).includes('stuck.example.com'))).toHaveLength(2)
    } finally { s.stop() }
  })

  test('the rule is in the desktop turn\'s instructions', async () => {
    const s = serve((c) => ({ callId: c.callId, ok: true, content: [] }))
    try {
      const [system] = await answer(fake({ echo: 'system' }))
      expect(system).toContain(BROWSER_GIVE_UP_RULE)
    } finally { s.stop() }
  })
})

describe('BrowserGiveUp', () => {
  test('counts per host, only opens; a success in between resets the steps in a row, not the page', () => {
    const g = new BrowserGiveUp()
    expect(openHost('WWW.Ecredible.co.kr/athn/login.do')).toBe('ecredible.co.kr')
    expect(g.after('navigate', { url: 'https://a.example/' }, false)).toBeNull()
    expect(g.after('read_page', {}, true)).toBeNull()
    expect(g.after('navigate', { url: 'https://a.example/x' }, false)).toBe(GIVE_UP_NOTE('a.example', 2))
    expect(g.refusal('navigate', { url: 'https://a.example/y' })).toBe(GIVE_UP_REFUSAL('a.example', 2))
    // inside a batch too
    expect(g.refusal('browser_batch', { actions: [{ name: 'navigate', input: { url: 'https://a.example/' } }] })).toBe(GIVE_UP_REFUSAL('a.example', 2))
    expect(g.refusal('navigate', { url: 'https://b.example/' })).toBeNull()
    // a call the person stopped is not a failure of the page
    expect(g.after('navigate', { url: 'https://c.example/' }, false, true)).toBeNull()
    expect(g.after('navigate', { url: 'https://c.example/' }, false)).toBeNull()
  })

  test('steps failing in a row: told to stop at the limit', () => {
    const g = new BrowserGiveUp()
    const notes = Array.from({ length: FAILS_IN_A_ROW_MAX }, () => g.after('computer', { action: 'left_click' }, false))
    expect(notes.slice(0, -1).every((n) => n === null)).toBe(true)
    expect(notes.at(-1)).toContain(`${FAILS_IN_A_ROW_MAX} browser steps in a row have failed`)
  })
})
