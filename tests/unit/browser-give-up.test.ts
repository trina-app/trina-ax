// The AI gives up on a page that does not open (docs/decisions/20261207-app-browser-open-timeout.md): in one answer the
// second failed open of a page says to stop and tell the user, a third open of it is refused without reaching the
// desktop app, other pages still open, and browser steps failing in a row get a note too. Real runtime, fake engine.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { API } from '@mycel/shared/api'
import { startHarness, type Harness, type TestSocket } from '../lib/b-harness'
import { BrowserGiveUp, FAILS_IN_A_ROW_MAX, GIVE_UP_NOTE, GIVE_UP_REFUSAL, isLoadFailure, openHost } from '../../server/src/chat/browser-give-up'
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

const TIMEOUT = { ok: false, error: 'The page did not open: https://a.example/ sent nothing to show within 30 seconds, so opening it was stopped.' }
const NET = { ok: false, error: 'Could not load https://a.example/x: ERR_CONNECTION_RESET' }

describe('BrowserGiveUp', () => {
  test('counts per host, only pages that did not load; a success in between resets the steps in a row, not the page', () => {
    const g = new BrowserGiveUp()
    expect(openHost('WWW.Ecredible.co.kr/athn/login.do')).toBe('ecredible.co.kr')
    expect(g.after('navigate', { url: 'https://a.example/' }, TIMEOUT)).toBeNull()
    expect(g.after('read_page', {}, { ok: true })).toBeNull()
    expect(g.after('navigate', { url: 'https://a.example/x' }, NET)).toBe(GIVE_UP_NOTE('a.example', 2))
    expect(g.refusal('navigate', { url: 'https://a.example/y' })).toBe(GIVE_UP_REFUSAL('a.example', 2))
    // inside a batch too
    expect(g.refusal('browser_batch', { actions: [{ name: 'navigate', input: { url: 'https://a.example/' } }] })).toBe(GIVE_UP_REFUSAL('a.example', 2))
    expect(g.refusal('navigate', { url: 'https://b.example/' })).toBeNull()
    // a call the person stopped is not a failure of the page
    expect(g.after('navigate', { url: 'https://c.example/' }, { ...TIMEOUT, stopped: true })).toBeNull()
    expect(g.after('navigate', { url: 'https://c.example/' }, TIMEOUT)).toBeNull()
    // the server's own wait for the browser ran out: a page that did not load as well
    expect(g.after('navigate', { url: 'https://c.example/' }, { ok: false, error: 'browser tool navigate timed out' })).toBe(GIVE_UP_NOTE('c.example', 2))
  })

  test('a declined card, a blocked address or a mistyped name never locks the site', () => {
    const g = new BrowserGiveUp()
    const no = [
      { ok: false, error: 'The user did not allow d.example. Do not try that site again; tell the user what you could not do.' },
      { ok: false, error: "Opening https://d.example/ was blocked: it led to an address the in-app browser may not open (the team's own address, this computer, or an office-network address the user did not allow)." },
      { ok: false, error: 'Could not load https://d.example/: ERR_NAME_NOT_RESOLVED' },
      { ok: false, error: 'Could not load https://d.example/: ERR_BLOCKED_BY_RESPONSE' },
    ]
    for (const r of no) g.after('navigate', { url: 'https://d.example/' }, r)
    expect(g.refusal('navigate', { url: 'https://d.example/' })).toBeNull()
    expect(isLoadFailure('Could not load https://d.example/: ERR_CONNECTION_TIMED_OUT')).toBe(true)
    expect(isLoadFailure('Could not load https://d.example/: ERR_NAME_NOT_RESOLVED')).toBe(false)
  })

  test('a navigate that failed inside browser_batch counts for its own address', () => {
    const g = new BrowserGiveUp()
    const batch = { actions: [{ name: 'computer', input: { action: 'screenshot' } }, { name: 'navigate', input: { url: 'https://e.example/login' } }] }
    const failed = { ok: false, text: '[1/2] computer:\nScreenshot\n[2/2] navigate failed:\nThe page did not open: https://e.example/login sent nothing to show within 30 seconds, so opening it was stopped.\nStopped at action 2; the remaining 0 were not run.' }
    expect(g.after('browser_batch', batch, failed)).toBeNull()
    expect(g.after('browser_batch', batch, failed)).toBe(GIVE_UP_NOTE('e.example', 2))
    // a batch that failed at another action does not count against the page
    const g2 = new BrowserGiveUp()
    const other = { ok: false, text: '[1/2] computer failed:\nThe page did not open: (quoted)\n' }
    g2.after('browser_batch', batch, other)
    g2.after('browser_batch', batch, other)
    expect(g2.refusal('navigate', { url: 'https://e.example/' })).toBeNull()
  })

  test('steps failing in a row: told to stop at the limit', () => {
    const g = new BrowserGiveUp()
    const notes = Array.from({ length: FAILS_IN_A_ROW_MAX }, () => g.after('computer', { action: 'left_click' }, { ok: false, error: 'No element ref_3' }))
    expect(notes.slice(0, -1).every((n) => n === null)).toBe(true)
    expect(notes.at(-1)).toContain(`${FAILS_IN_A_ROW_MAX} browser steps in a row have failed`)
  })
})
