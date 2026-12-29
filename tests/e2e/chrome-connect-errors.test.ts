// End to end, the unpacked extension in Chromium (Chrome QA run 2, 2026-11-30): the popup's "Other address" takes a team
// address typed without https:// (no "Please enter a URL" bubble from Chrome), and a Connect to an address that is not a
// team says so in the popup at once, with no pair tab and no 5-minute "Finish in the tab that opened". Chrome's own
// prompt for the address cannot be clicked here, so the pairing itself is started with the popup's own `pair` message
// (what the popup sends once Chrome said yes).
// Run: bun chrome-extension/build.ts && bun test ./tests/e2e/chrome-connect-errors.test.ts (Playwright's Chromium:
// `bunx playwright install chromium` in tests/).
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { chromium, type BrowserContext, type Page, type Worker } from '@playwright/test'
import { MESSAGES } from '../../chrome-extension/src/messages'

setDefaultTimeout(90_000)
const DIST = path.join(import.meta.dir, '..', '..', 'chrome-extension', 'dist')
let ctx: BrowserContext
let sw: Worker
let id = ''
let dir = ''
let site: ReturnType<typeof Bun.serve>

beforeAll(async () => {
  if (!fs.existsSync(path.join(DIST, 'manifest.json'))) throw new Error('build the extension first: bun chrome-extension/build.ts')
  // a website that is not a team, on a developer's localhost (an address the extension may connect to). It lets any
  // origin read it: without the host permission (Chrome's prompt is not clicked here) the check would otherwise read
  // "no answer" rather than "not a team".
  site = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('<!doctype html><title>Some site</title><h1>Hello</h1>', { headers: { 'content-type': 'text/html', 'access-control-allow-origin': '*' } }) })
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'chrome-connect-e2e-'))
  ctx = await chromium.launchPersistentContext(dir, { channel: 'chromium', headless: true, locale: 'en-US', args: [`--disable-extensions-except=${DIST}`, `--load-extension=${DIST}`] })
  sw = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent('serviceworker')
  id = sw.url().split('/')[2]!
})
afterAll(async () => {
  await ctx?.close().catch(() => {})
  site?.stop(true)
  if (dir) fs.rmSync(dir, { recursive: true, force: true })
})

const popup = async (): Promise<Page> => {
  const p = await ctx.newPage()
  await p.goto(`chrome-extension://${id}/popup.html`)
  await p.waitForSelector('form input')
  return p
}
const sessionValue = (key: string) => sw.evaluate(async (k) => (await (globalThis as unknown as { chrome: { storage: { session: { get(k: string): Promise<Record<string, unknown>> } } } }).chrome.storage.session.get(k))[k], key)
const pairTabs = () => ctx.pages().filter((p) => p.url().includes('/connect-chrome'))

test('a bare domain in "Other address": no native URL bubble, the Connect goes on for https://qa.trina.app', async () => {
  const p = await popup()
  const input = p.locator('form input')
  expect(await input.getAttribute('type')).toBe('text')
  await input.fill('qa.trina.app')
  expect(await input.evaluate((e) => (e as HTMLInputElement).checkValidity())).toBe(true)
  await p.locator('form button[type=submit]').click()
  // the popup told the worker what it wants before Chrome's prompt: the address with https:// added
  for (let i = 0; i < 50 && !(await sessionValue('want')); i++) await Bun.sleep(100)
  expect((await sessionValue('want')) as { origin: string }).toMatchObject({ origin: 'https://qa.trina.app' })
  expect(await p.locator('.error').allTextContents()).not.toContain(MESSAGES.en.badAddress)
  await p.close()
})

test('not an address at all: the plain sentence, no Chrome bubble', async () => {
  const p = await popup()
  await p.locator('form input').fill('not an address')
  await p.locator('form button[type=submit]').click()
  await p.waitForSelector('.error')
  expect(await p.locator('.error').first().textContent()).toBe(MESSAGES.en.badAddress)
  await p.close()
})

test('an address that does not exist: "Nothing answered", no pair tab, the Connect screen stays', async () => {
  const p = await popup()
  await p.evaluate(() => (globalThis as unknown as { chrome: { runtime: { sendMessage(m: unknown): Promise<unknown> } } }).chrome.runtime.sendMessage({ type: 'pair', origin: 'https://no-such-team.invalid', label: '' }))
  await p.waitForFunction((want) => [...document.querySelectorAll('.error')].some((e) => e.textContent === want), MESSAGES.en.pairUnreachable, { timeout: 15_000 })
  expect(await p.locator('h1').first().textContent()).not.toBe(MESSAGES.en.pairingTitle)
  expect(pairTabs()).toEqual([])
  await p.close()
})

test('a website that is not a team: "That address is not a team", no pair tab', async () => {
  const p = await popup()
  await p.evaluate((o) => (globalThis as unknown as { chrome: { runtime: { sendMessage(m: unknown): Promise<unknown> } } }).chrome.runtime.sendMessage({ type: 'pair', origin: o, label: '' }), `http://127.0.0.1:${site.port}`)
  await p.waitForFunction((want) => [...document.querySelectorAll('.error')].some((e) => e.textContent === want), MESSAGES.en.pairNotTeam, { timeout: 15_000 })
  expect(pairTabs()).toEqual([])
  await p.close()
})

test('"Connect to your team" with Claude Code connected stays over the redraws of every second; Cancel goes back', async () => {
  const p = await ctx.newPage()
  // the worker's own status, with this computer's connector on (none is installed here)
  await p.addInitScript(() => {
    const rt = (globalThis as unknown as { chrome: { runtime: { sendMessage(m: unknown): Promise<{ local?: object }> } } }).chrome.runtime
    const send = rt.sendMessage.bind(rt)
    rt.sendMessage = async (m) => {
      const s = await send(m)
      return s?.local ? { ...s, local: { ...s.local, state: 'ready', clients: [{ id: 'c1', name: 'Claude Code', since: Date.now() }] } } : s
    }
  })
  await p.goto(`chrome-extension://${id}/popup.html`)
  const title = (text: string) => p.locator('h1', { hasText: text }).waitFor({ timeout: 5000 })
  await title(MESSAGES.en.localReadyTitle)
  await p.locator('button.link').last().click()
  await title(MESSAGES.en.notLinkedTitle)
  await Bun.sleep(2500)
  expect(await p.locator('h1').first().textContent()).toBe(MESSAGES.en.notLinkedTitle)
  expect(await p.locator('#team-address').count()).toBe(1)
  await p.getByRole('button', { name: MESSAGES.en.cancel, exact: true }).click()
  await title(MESSAGES.en.localReadyTitle)
  await p.close()
})
