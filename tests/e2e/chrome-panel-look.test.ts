// End to end, the screen only: the side panel of the unpacked extension in a real Chromium, with the worker, the team's
// server and the desktop app faked inside the page (tests/lib/chrome-panel-fake.ts). It checks what the person sees:
// Trina AX's colours (no green), the empty chat's three starters about the page (sent with the page), the labelled
// "whose AI answers" picker (a line per AI, a greyed AI with the reason, the choice remembered), the steps folded once
// an answer ends and live while it runs, the answer's table and code, attach, and no sideways scroll at 360px.
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-panel-look.test.ts (needs Playwright's Chromium).
// PANEL_LOOK_SHOTS=<folder>: screenshots of each state.
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page } from '@playwright/test'
import { nativeReady, openFakePanel, pricingFixture } from '../lib/chrome-panel-fake'

setDefaultTimeout(60_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
const SHOTS = process.env.PANEL_LOOK_SHOTS ?? ''
let ctx: BrowserContext
let dir = ''
let extId = ''

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'theme.css'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-panel-look-'))
  ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`] })
  let [sw] = ctx.serviceWorkers()
  if (!sw) sw = await ctx.waitForEvent('serviceworker')
  extId = sw.url().split('/')[2]!
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

const shot = async (p: Page, name: string) => { if (SHOTS) await p.screenshot({ path: path.join(SHOTS, `${name}.png`) }) }
const noSideways = async (p: Page) => expect(await p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const sent = (p: Page) => p.evaluate(() => (window as unknown as { __sent: Record<string, unknown>[] }).__sent)
// plain spaces: t() keeps product names together with no-break spaces
const plain = (s: string) => s.replace(/\u00a0/g, ' ')

test('Trina AX colours in light and dark, no green', async () => {
  for (const [scheme, orange] of [['light', 'rgb(232, 82, 26)'], ['dark', 'rgb(255, 106, 51)']] as const) {
    const p = await openFakePanel(ctx, extId, pricingFixture('en'), { width: 360, height: 720 }, scheme)
    await p.locator('textarea').fill('hi')
    expect(await p.locator('.round.send').evaluate((e) => getComputedStyle(e).backgroundColor)).toBe(orange)
    // nothing on the screen is drawn green (the old #137333 / #34a853 palette)
    const greens = await p.evaluate(() => [...document.querySelectorAll('*')].flatMap((e) => {
      const s = getComputedStyle(e)
      return [s.color, s.backgroundColor, s.borderTopColor].filter((c) => { const m = c.match(/\d+/g)?.map(Number); return !!m && m[1]! > m[0]! + 40 && m[1]! > m[2]! + 40 })
    }))
    expect(greens).toEqual([])
    await p.close()
  }
})

test('an empty chat: three starters about the page; one sends with the page attached', async () => {
  const p = await openFakePanel(ctx, extId, pricingFixture('ko'), { width: 360, height: 720 })
  await expect(p.locator('.empty h1').innerText()).resolves.toBe('무엇을 도와드릴까요?')
  const starters = p.locator('[data-testid=panel-starter]')
  await starters.first().waitFor()
  expect(await starters.count()).toBe(3)
  // the page in front is on, inside the box
  expect(await p.locator('.box .chip.on').innerText()).toContain('요금제 – Acme')
  await noSideways(p)
  await shot(p, 'ko-empty')
  await starters.first().click()
  await p.waitForFunction(() => (window as unknown as { __sent: unknown[] }).__sent.length >= 2)
  const s = await sent(p)
  expect(s.some((x) => x.upload === 'page-acme.example.txt')).toBe(true)
  expect(s.some((x) => x.content === '이 페이지 요약해 줘')).toBe(true)
  // after the first message "this page" is off: a dashed "Ask about this page" to put it back
  await p.locator('.box .chip.off').waitFor()
  await p.close()
})

test('whose AI answers: a labelled control, a line per AI, a greyed AI with the reason, the choice remembered', async () => {
  // Codex answers on this Mac; Claude Code has no desktop app behind it
  const p = await openFakePanel(ctx, extId, pricingFixture('ko', { codex: nativeReady('codex') }), { width: 360, height: 720 })
  const pick = p.locator('[data-testid=panel-engine]')
  expect(plain(await pick.innerText())).toBe('답하는 AI: Trina AX')
  await pick.click()
  const menu = p.locator('#panel-menu')
  await menu.waitFor()
  const opt = (id: string) => menu.locator(`.opt[data-engine="${id}"]`)
  expect(await opt('trina').getAttribute('aria-pressed')).toBe('true')
  // the open menu has the focus on the AI that answers now
  expect(await p.evaluate(() => (document.activeElement as HTMLElement).dataset.engine)).toBe('trina')
  expect(plain(await opt('trina').innerText())).toContain('팀 AI · 팀 파일·연결 사용')
  await p.waitForFunction(() => document.querySelector('.opt[data-engine="claude-code"]')?.getAttribute('aria-disabled') === 'true')
  expect(plain(await opt('claude-code').innerText())).toContain('Trina AX Mac 데스크톱 앱이 필요해요')
  expect(plain(await opt('codex').innerText())).toContain('이 Mac의 내 Codex 로그인')
  await noSideways(p)
  await shot(p, 'ko-picker')
  // a greyed AI cannot be picked
  await opt('claude-code').click({ force: true }) // aria-disabled: Playwright itself would not click it
  expect(plain(await pick.innerText())).toBe('답하는 AI: Trina AX')
  expect(await menu.isVisible()).toBe(true) // the menu stays open on a greyed row
  // Escape closes it, the focus back on the picker; the keyboard opens it again
  await p.keyboard.press('Escape')
  expect(await menu.count()).toBe(0)
  expect(await p.evaluate(() => (document.activeElement as HTMLElement).dataset.testid)).toBe('panel-engine')
  await p.keyboard.press('Enter')
  await menu.waitFor()
  // a screenshot attached for Trina AX does not stay on screen for Codex, which takes words only
  await p.keyboard.press('Escape')
  await p.locator('[data-testid=panel-attach]').click()
  await p.locator('#panel-menu .opt', { hasText: '이 탭 스크린샷' }).click()
  await p.locator('.box .chip', { hasText: 'screenshot-' }).waitFor()
  await pick.click()
  await opt('codex').click()
  expect(await p.locator('.box .chip', { hasText: 'screenshot-' }).count()).toBe(0)
  await p.waitForFunction(() => document.querySelector('[data-testid=panel-engine]')?.textContent?.replace(/\u00a0/g, ' ') === '답하는 AI: Codex')
  // words only to Codex: no attach; no app of its own to open
  expect(await p.locator('[data-testid=panel-attach]').count()).toBe(0)
  expect(await p.locator('header a.icon').count()).toBe(0)
  await shot(p, 'ko-codex')
  await p.close()
  // the next panel starts with Codex
  const again = await openFakePanel(ctx, extId, pricingFixture('ko', { codex: nativeReady('codex') }), { width: 360, height: 720 })
  await again.waitForFunction(() => document.querySelector('[data-testid=panel-engine]')?.textContent?.replace(/\u00a0/g, ' ') === '답하는 AI: Codex')
  await again.locator('[data-testid=panel-engine]').click()
  await again.locator('.opt[data-engine="trina"]').click()
  await again.waitForFunction(() => document.querySelector('[data-testid=panel-engine]')?.textContent?.replace(/\u00a0/g, ' ') === '답하는 AI: Trina AX')
  await again.close()
})

test('an answer: steps folded into "N steps", the table and the code like the app, the person\'s words in a bubble', async () => {
  for (const width of [360, 480]) {
    const p = await openFakePanel(ctx, extId, pricingFixture('en'), { width, height: 760 })
    await p.locator('[data-testid=panel-chats]').click()
    await p.locator('.chat-row', { hasText: 'Acme plans compared' }).click()
    const toggle = p.locator('[data-testid=panel-steps-toggle]')
    await toggle.waitFor()
    expect(await toggle.innerText()).toBe('5 steps')
    expect(await p.locator('.msg.ai .step').count()).toBe(0)
    expect(await p.locator('.msg.user .bubble').innerText()).toContain('Compare the plans')
    expect(await p.locator('.md .table-wrap table tr').count()).toBe(4)
    expect(await p.locator('.md pre code').innerText()).toContain('$1,152')
    expect(await p.locator('.md a').getAttribute('target')).toBe('_blank')
    await noSideways(p)
    await shot(p, `en-answer-${width}`)
    await toggle.click()
    expect(await p.locator('.msg.ai .step').count()).toBe(5)
    await p.close()
  }
})

test('while the AI works: its last steps live, Stop in place of send; folded once it ends', async () => {
  const p = await openFakePanel(ctx, extId, pricingFixture('en'), { width: 360, height: 720 })
  await p.locator('textarea').fill('Find the cheapest plan')
  await p.locator('.round.send').click()
  await p.locator('.round.stop').waitFor()
  const chatId = await p.evaluate(() => (window as unknown as { __sent: { chatId?: string }[] }).__sent.find((x) => x.chatId)!.chatId!)
  expect(await p.locator('.msg').count()).toBe(2)
  const push = (type: string, data: unknown) => p.evaluate(([t, d]) => (window as unknown as { __push(t: string, d: unknown): void }).__push(t as string, d), [type, data] as const)
  const mid = await lastAssistantId(p)
  for (const [i, label] of ['Read the page text', 'Read the page', 'Scroll', 'Click "Plans"'].entries()) {
    await push('message.step', { chatId, messageId: mid, step: { id: `s${i}`, label, status: i < 3 ? 'ok' : 'running' } })
  }
  await p.locator('.msg.ai .step.running').waitFor()
  expect(await p.locator('.msg.ai .step').count()).toBe(4) // three steps and "1 earlier steps"
  await shot(p, 'en-working')
  await push('message.done', { chatId, message: { id: mid, chatId, role: 'assistant', content: 'Starter is free.', attachments: [], steps: [{ id: 's0', label: 'Read', status: 'ok' }, { id: 's3', label: 'Click', status: 'ok' }], status: 'done', createdAt: new Date().toISOString() } })
  await push('chat.updated', { chatId, chat: { id: chatId, title: 'Cheapest plan', updatedAt: new Date().toISOString(), runState: 'idle', projectId: null, deletedAt: null } })
  await p.locator('[data-testid=panel-steps-toggle]').waitFor()
  expect(await p.locator('[data-testid=panel-steps-toggle]').innerText()).toBe('2 steps')
  await p.locator('.round.send').waitFor()
  await p.close()
})

test('a card\'s typed answer survives the AI\'s stream; an empty Answer sends nothing (QA walk E2, 2026-12-18)', async () => {
  const p = await openFakePanel(ctx, extId, pricingFixture('ko'), { width: 360, height: 720 })
  await p.locator('textarea').fill('이름 바꿔줘')
  await p.locator('.round.send').click()
  await p.locator('.round.stop').waitFor()
  const chatId = await p.evaluate(() => (window as unknown as { __sent: { chatId?: string }[] }).__sent.find((x) => x.chatId)!.chatId!)
  const push = (type: string, data: unknown) => p.evaluate(([t, d]) => (window as unknown as { __push(t: string, d: unknown): void }).__push(t as string, d), [type, data] as const)
  const mid = await lastAssistantId(p)
  await push('turn.request', { chatId, turnId: 't-1', request: { kind: 'ask_user', requestId: 'rq-1', question: '어떤 이름으로?' } })
  const input = p.locator('.card-text input')
  await input.waitFor()
  // an empty Answer: nothing goes, the card stays
  await p.locator('.card-text button[type=submit]').click()
  expect((await sent(p)).filter((x) => 'answer' in x)).toEqual([])
  await input.waitFor()
  // the person types; the AI's steps and text stream in meanwhile (each event redraws the messages)
  await input.click()
  await p.keyboard.type('QA ')
  for (const [i, label] of ['생각하는 중', '페이지 읽기'].entries()) await push('message.step', { chatId, messageId: mid, step: { id: `s${i}`, label, status: 'running' } })
  await push('message.delta', { chatId, messageId: mid, offset: 0, text: '잠시만요' })
  await p.keyboard.type('Test')
  expect(await input.inputValue()).toBe('QA Test')
  expect(await p.evaluate(() => (document.activeElement as HTMLInputElement | null)?.dataset?.key)).toBe('card-rq-1')
  await p.locator('.card-text button[type=submit]').click()
  expect((await sent(p)).filter((x) => 'answer' in x)).toEqual([{ turnId: 't-1', answer: { requestId: 'rq-1', kind: 'ask_user', answer: 'QA Test' } }])
  await expect(p.locator('.card').count()).resolves.toBe(0)
  await p.close()
})

test('a card that asks several: each question with its options, one Answer sends them together (QA 2026-12-20)', async () => {
  const p = await openFakePanel(ctx, extId, pricingFixture('ko'), { width: 360, height: 720 })
  await p.locator('textarea').fill('이 폼 채우고 보내줘')
  await p.locator('.round.send').click()
  await p.locator('.round.stop').waitFor()
  const chatId = await p.evaluate(() => (window as unknown as { __sent: { chatId?: string }[] }).__sent.find((x) => x.chatId)!.chatId!)
  const push = (type: string, data: unknown) => p.evaluate(([t, d]) => (window as unknown as { __push(t: string, d: unknown): void }).__push(t as string, d), [type, data] as const)
  const questions = [
    { question: '크기는?', options: [{ label: '작게', value: 'small' }, { label: '크게', value: 'large' }] },
    { question: '이대로 보낼까요?', options: [{ label: '네, 보내 주세요', value: 'yes' }, { label: '아니요', value: 'no' }] },
  ]
  await push('turn.request', { chatId, turnId: 't-2', request: { kind: 'ask_user', requestId: 'rq-2', question: '1. 크기는?\n2. 이대로 보낼까요?', intro: '이름과 연락처를 넣었어요.', questions } })
  const form = p.locator('[data-testid=panel-ask-form]')
  await form.waitFor()
  await expect(form.locator('legend').allInnerTexts()).resolves.toEqual(['크기는?', '이대로 보낼까요?'])
  // nothing picked: Answer sends nothing
  await form.locator('button[type=submit]').click()
  expect((await sent(p)).filter((x) => 'answer' in x)).toEqual([])
  await form.locator('.card-field').nth(0).getByRole('button', { name: '작게' }).click()
  await form.locator('.card-field').nth(0).getByRole('button', { name: '크게' }).click()
  // a stream redraw keeps the picks
  await push('message.delta', { chatId, messageId: await lastAssistantId(p), offset: 0, text: '확인해 주세요' })
  await form.locator('.card-field').nth(1).getByRole('button', { name: '네, 보내 주세요' }).click()
  await expect(form.locator('.btn.on').allInnerTexts()).resolves.toEqual(['크게', '네, 보내 주세요'])
  await shot(p, 'ko-ask-form')
  await noSideways(p)
  await form.locator('button[type=submit]').click()
  expect((await sent(p)).filter((x) => 'answer' in x)).toEqual([{ turnId: 't-2', answer: { requestId: 'rq-2', kind: 'ask_user', answer: { form: ['large', 'yes'] } } }])
  await expect(p.locator('.card').count()).resolves.toBe(0)
  // the box names the team's AI as the web app does
  expect(plain(await p.locator('textarea').getAttribute('placeholder') ?? '')).toContain('트리나')
  await p.close()
})

test('attach: a screenshot of the tab or files, shown in the box with a way to take them out', async () => {
  const p = await openFakePanel(ctx, extId, pricingFixture('en'), { width: 360, height: 720 })
  await p.locator('[data-testid=panel-attach]').click()
  await p.locator('#panel-menu .opt', { hasText: 'Screenshot of this tab' }).click()
  await p.locator('.box .chip', { hasText: 'screenshot-acme.example.png' }).waitFor()
  await p.locator('[data-testid=panel-attach]').click()
  const chooser = p.waitForEvent('filechooser')
  await p.locator('#panel-menu .opt', { hasText: 'File from this computer' }).click()
  await (await chooser).setFiles({ name: 'brief.txt', mimeType: 'text/plain', buffer: Buffer.from('hello') })
  await p.locator('.box .chip', { hasText: 'brief.txt' }).waitFor()
  await noSideways(p)
  await shot(p, 'en-attach')
  await p.locator('.box .chip', { hasText: 'brief.txt' }).locator('button.x').click()
  expect(await p.locator('.box .chip', { hasText: 'brief.txt' }).count()).toBe(0)
  await p.locator('textarea').fill('What is on this screen?')
  await p.locator('.round.send').click()
  await p.waitForFunction(() => (window as unknown as { __sent: { content?: string }[] }).__sent.some((x) => x.content))
  const s = await sent(p)
  expect(s.filter((x) => x.upload).map((x) => x.upload)).toEqual(['page-acme.example.txt', 'screenshot-acme.example.png'])
  await p.close()
})

/** the id of the answer the panel shows last (the fake's streaming assistant message) */
async function lastAssistantId(p: Page): Promise<string> {
  return p.evaluate(() => (window as unknown as { __lastAssistant?: string }).__lastAssistant ?? '')
}
