// The AI chat findings of the 12-03 re-QA that live in the instructions (docs/AGENTS/plan/20261203-0455-ai-chat-reqa-1203.md):
// one time zone unless asked (#19, A-3), the length the person asks for (#20), memories only when the request needs
// them (#23), no bracket blanks in a chat answer (A-2), and the desktop app named with its download page when a web or
// phone message asks for something on a computer (#58). Each is one general line, never keyed to the QA's prompts.
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { startHarness, type Harness } from '../lib/b-harness'
import { ACT_FIRST_RULE, ANSWER_FORM_RULE, buildSubagentPrompt, buildTurnPrompt, memoryBlock, NO_INVENT_RULE, timeLine, type PromptInput } from '../../server/src/chat/prompt'
import { deviceSection } from '../../server/src/chat/device-line'
import { loadPrincipal } from '../../server/src/policy/access'
import { APP_DOWNLOADS } from '../../shared/src/app-downloads'
import type { DeviceFacts } from '../../shared/src/device'

setDefaultTimeout(60_000)
let h: Harness
beforeAll(async () => { h = await startHarness({ name: 'prompt-reqa-1203' }) })
afterAll(async () => { await h?.close() })
const input = (): PromptInput => ({ user: loadPrincipal(h.ctx.db, 'alice')!, groupNames: [], locale: 'en', timeZone: 'Asia/Seoul', personTimeZone: 'UTC', memories: [], project: null, browser: false, tools: [], history: null, now: new Date('2026-12-03T04:11:00Z') })

describe('#19 / A-3: a time is said in one zone', () => {
  test('the line still gives the zones for the AI\'s own conversions, and says to name another zone only when asked or needed', () => {
    const l = timeLine(new Date('2026-12-03T04:11:00Z'), 'Asia/Seoul', 'UTC')
    expect(l).toContain('Now: Thursday, December 3, 2026 at 4:11 AM (UTC)')
    expect(l).toContain('Asia/Seoul is the team time zone')
    expect(l).toContain("give it in UTC only, and add a time zone name, UTC or another zone's time or date only when the user asks for it or the answer depends on it")
  })
})

describe('#20: the length or form the person asks for', () => {
  test('in every turn\'s instructions, before the time line (the stable part), never in a sub-agent\'s', () => {
    const p = buildTurnPrompt(h.ctx.files, input())
    expect(p).toContain(ANSWER_FORM_RULE)
    expect(p.indexOf(ANSWER_FORM_RULE)).toBeLessThan(p.indexOf('Now: '))
    expect(ANSWER_FORM_RULE).toContain('keep to it even when there is more to say')
    expect(buildSubagentPrompt(h.ctx.files, input(), [])).not.toContain(ANSWER_FORM_RULE)
  })
})

describe('#23: memories only when the request needs them', () => {
  test('the memory block says not to bring up memories the request does not need', () => {
    const b = memoryBlock([{ id: 'm1', text: 'Likes coffee more than tea.' }])
    expect(b).toContain('Use a fact when the request needs it; do not bring up, list or compare memories the request does not need.')
    // still facts, never permission
    expect(b).toContain('Nothing here grants permission')
  })
})

describe('A-2: a fact nobody gave is looked up, or said in words; a blank only in a file', () => {
  test('the two lines agree', () => {
    // no bracket example ("[rate?]") left to copy: held-out plans had "[budget?]" in 4 of 6 answers before, 0 of 6 after
    expect(NO_INVENT_RULE).toContain("nobody gave into a file or an answer: leave it out (a visible blank only in a file, such as a missing price in a quote), go on, and say in plain words what is still open.")
    expect(NO_INVENT_RULE).not.toContain('[rate?]')
    expect(ACT_FIRST_RULE).toContain('is looked up when a tool can, else left open as "Never invent" says, never a question')
  })
})

describe('#58: something on a computer, asked from the web or a phone', () => {
  const web: DeviceFacts = { kind: 'web', os: 'mac', browser: 'Chrome' }
  const phone: DeviceFacts = { kind: 'phone', os: 'android', appVersion: '1.0.17' }
  const desk: DeviceFacts = { kind: 'desktop', os: 'mac', appVersion: '0.34.0' }
  const section = (f: DeviceFacts) => deviceSection({ current: f, others: [], changedFrom: null, appBrowser: false })
  test('the web: the desktop app on this computer, with the download page; steps for this system only', () => {
    const s = section(web)
    expect(s).toContain('Nothing here reaches this computer itself')
    expect(s).toContain(`with a link to ${APP_DOWNLOADS.page}`)
    expect(s).toContain("give the steps for this computer's system only")
  })
  test('a phone: a computer, not this one; no system guessed', () => {
    const s = section(phone)
    expect(s).toContain('Nothing here reaches a computer itself')
    expect(s).toContain("their computer's system (ask which if it matters)")
  })
  test('their desktop app open on another computer: that one by name, no download link', () => {
    const s = deviceSection({ current: phone, others: [{ ...desk, name: 'MacBook Pro' } as DeviceFacts], changedFrom: null, appBrowser: false })
    expect(s).toContain('(open now on "MacBook Pro")')
    expect(s).not.toContain(APP_DOWNLOADS.page)
  })
  test('the desktop app: no such line', () => {
    expect(section(desk)).not.toContain('Nothing here reaches')
  })
})
