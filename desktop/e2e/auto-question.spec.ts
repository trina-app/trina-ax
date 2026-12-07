// The one-time Auto question (PR #1200; plan docs/AGENTS/plan/20261207-0937-auto-question-placement.md): shown at most
// once per app start, exactly before the first run card, where the run card shows (above the composer of a chat on
// screen). Never on the empty page, on opening, switching or scrolling a chat, on the page's composer box, nor when the
// page asks for it (a team server before 0.43.1 asked each time its pill mounted). Its two modes are rows to press, the
// card's words cannot be selected. With MYCEL_E2E_SHOTS=1 it also takes review pictures (ko, en; dark, light; 1440, 900)
// into MYCEL_E2E_SHOTS_DIR (default .work/shots).
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, bindWindow, call, close, launch, newUserData, result, signIn, stopLeftoverApps, teamPage, uuid7, view, windowShot } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const TEAM = 'a1b2c3d4e5f60719'
const SHOTS = process.env.MYCEL_E2E_SHOTS === '1'
const OUT = process.env.MYCEL_E2E_SHOTS_DIR || join(import.meta.dirname, '.work', 'shots')
const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const goChat = (page: Page, id: string | null) => page.evaluate((path) => history.pushState(null, '', path), id ? `/c/${id}` : '/')
const cardBounds = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow }) => {
    for (const w of BaseWindow.getAllWindows()) for (const v of w.contentView.children as Electron.WebContentsView[]) if (v.webContents?.getURL().endsWith('/terminal.html') && v.getVisible() && w.contentView.children.includes(v)) return v.getBounds()
    return null
  })
const auto = (body: { team: 'allowed' | 'default' | null; set?: boolean }) =>
  fetch(`${ACME}/test/auto`.replace('acme.localhost', '127.0.0.1'), { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const puts = async (): Promise<{ on: boolean }[]> => (await (await fetch(`${ACME}/test/auto-puts`.replace('acme.localhost', '127.0.0.1'))).json()).puts

/** an app that opens the team at start, the chats' folders already linked (no folder question first) */
function savedApp(chats: string[], dir: string, locale: 'ko' | 'en' = 'ko'): string {
  const userData = newUserData(locale)
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects: Object.fromEntries(chats.map((c) => [`${TEAM}/chat-${c}`, dir])), rules: {} }))
  return userData
}
/** the page's composer box near the bottom of a w × h window, as the real chat page sends it */
async function composer(app: ElectronApplication, page: Page, w: number, h: number) {
  await app.evaluate(({ BaseWindow }, [ww, hh]) => { BaseWindow.getAllWindows().find((x) => x.contentView.children.length > 0)!.setSize(ww, hh) }, [w, h] as [number, number])
  const cw = Math.min(720, w - 64)
  const box = { x: Math.round((w - cw) / 2), y: h - 150, width: cw, height: 96 }
  await page.evaluate((b) => (window as any).mycelDesktop.terminalChat.composerBox(b), box)
  return box
}
/** the card's view is not on the window (`empty`: and it has no question at all) */
async function noCard(app: ElectronApplication, term: Page, ms = 1500, empty = true) {
  await term.waitForTimeout(ms)
  if (empty) await expect(term.getByTestId('term-ask')).toHaveCount(0)
  expect(await cardBounds(app)).toBeNull()
}
const tempFolder = () => realpathSync(mkdtempSync(join(tmpdir(), 'teamax-autoq-')))

test('the one-time question: never on the empty page, on opening, switching or scrolling a chat, nor when the page asks; once, just before the first run card, above the composer', async () => {
  test.setTimeout(180_000)
  await auto({ team: 'allowed' })
  const dir = tempFolder()
  const [a, b] = [uuid7(), uuid7()]
  const app = await launch(savedApp([a, b], dir), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    const term = await card(app)
    // the empty page: no composer, and the page (an older team server's pill) asks for the one-time question
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.composerBox(null))
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalChat.autoMode({ first: true }))).toBeNull()
    await noCard(app, term)
    // opening a chat, its composer box, scrolling, the pill's mount again, switching to another chat and back
    await goChat(page, a)
    await composer(app, page, 1440, 900)
    await page.mouse.wheel(0, 600)
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalChat.autoMode({ first: true }))).toBeNull()
    await noCard(app, term)
    await goChat(page, b)
    await composer(app, page, 1440, 900)
    await goChat(page, a)
    const box = await composer(app, page, 1440, 900)
    // the window was shown again (focus, restore)
    await app.evaluate(({ BaseWindow }) => { const w = BaseWindow.getAllWindows().find((x) => x.contentView.children.length > 0)!; w.blur(); w.focus() })
    await noCard(app, term)
    expect(await puts()).toEqual([])

    // the first command that needs a run card: the question first, in the run card's place above the composer
    const first = await call(ACME, 'terminal_run', { command: 'printf one', description: 'Print one' }, { chatId: a })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'auto-mode')
    await expect(term.getByTestId('term-ask-title')).toHaveText('자동 모드로 바꿀까요?')
    const at = (await cardBounds(app))!
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + 8)
    expect(at.y + at.height).toBeGreaterThan(box.y - 40)
    // the two modes are rows to press; the mode now has the check; the words cannot be selected
    await expect(term.getByTestId('auto-ask')).toHaveAttribute('aria-current', 'true')
    await expect(term.getByTestId('auto-auto')).not.toHaveAttribute('aria-current', 'true')
    await expect(term.locator('.rc-mode-check svg, svg.rc-mode-check')).toHaveCount(1)
    expect(await term.evaluate(() => getComputedStyle(document.querySelector('.rc-title')!).userSelect)).toBe('none')
    await term.waitForTimeout(1100)
    if (SHOTS) {
      mkdirSync(OUT, { recursive: true })
      await windowShot(app, join(OUT, 'flow-question-ko-light-1440.png'))
    }
    // the person keeps 매번 묻기 (a press on the row); the run card comes in the same place; the choice is saved
    await term.getByTestId('auto-ask').click()
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
    await expect(term.getByTestId('term-ask-title')).toHaveText('Print one')
    expect(await term.evaluate(() => String(getSelection()))).toBe('')
    await expect.poll(puts).toEqual([{ on: false }])
    await term.waitForTimeout(1100)
    await term.getByTestId('term-ask-deny').click()
    await result(ACME, first.callId)

    // a second command and a command in another chat: the run card only
    for (const chat of [a, b]) {
      if (chat === b) { await goChat(page, b); await composer(app, page, 1440, 900) }
      const next = await call(ACME, 'terminal_run', { command: `printf ${chat === a ? 'two' : 'three'}` }, { chatId: chat })
      await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
      await term.waitForTimeout(1100)
      await term.getByTestId('term-ask-deny').click()
      await result(ACME, next.callId)
    }
    expect(await puts()).toEqual([{ on: false }])
  } finally {
    await close(app)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a command while no chat is on screen: the question and its run card wait hidden, then come with a chat, the question first', async () => {
  test.setTimeout(120_000)
  await auto({ team: 'allowed' })
  const dir = tempFolder()
  const a = uuid7()
  const app = await launch(savedApp([a], dir), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    const term = await card(app)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.composerBox(null))
    const asked = await call(ACME, 'terminal_run', { command: 'printf hidden' }, { chatId: a })
    // longer than the question's own short wait would be in a test build: it has not started while hidden
    await noCard(app, term, 2500, false)
    await goChat(page, a)
    const box = await composer(app, page, 1440, 900)
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'auto-mode')
    const at = (await cardBounds(app))!
    expect(at.y + at.height).toBeLessThanOrEqual(box.y + 8)
    // away from the chat again: hidden; back: shown again
    await goChat(page, null)
    await noCard(app, term, 800, false)
    await goChat(page, a)
    await composer(app, page, 1440, 900)
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'auto-mode')
    await term.waitForTimeout(1100)
    await term.getByTestId('auto-auto').click()
    // 자동: this run still asks, the next go in 자동
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
    await expect(term.getByTestId('term-ask-auto-switched')).toBeVisible()
    await expect.poll(puts).toEqual([{ on: true }])
    await term.waitForTimeout(1100)
    await term.getByTestId('term-ask-deny').click()
    await result(ACME, asked.callId)
  } finally {
    await close(app)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('review pictures: the question in ko and en, dark and light, 1440 and 900', async () => {
  test.skip(!SHOTS, 'review pictures: MYCEL_E2E_SHOTS=1 only')
  test.setTimeout(300_000)
  mkdirSync(OUT, { recursive: true })
  for (const locale of ['ko', 'en'] as const) {
    await auto({ team: 'allowed' })
    const dir = tempFolder()
    const a = uuid7()
    const app = await launch(savedApp([a], dir, locale), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
    try {
      const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
      const term = await card(app)
      await goChat(page, a)
      await composer(app, page, 1440, 900)
      const asked = await call(ACME, 'terminal_run', { command: 'printf shot' }, { chatId: a })
      await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'auto-mode')
      for (const [w, h] of [[1440, 900], [900, 760]] as const) {
        await composer(app, page, w, h)
        for (const theme of ['dark', 'light'] as const) {
          await app.evaluate(({ nativeTheme }, t) => { nativeTheme.themeSource = t }, theme)
          for (const p of app.windows()) if (p.url().startsWith('mycel-ui:')) await p.emulateMedia({ colorScheme: theme })
          await page.evaluate((d) => {
            document.documentElement.style.background = d ? '#0e0c0b' : ''
            document.documentElement.style.color = d ? '#f6f2ea' : ''
          }, theme === 'dark')
          await page.waitForTimeout(1200)
          await windowShot(app, join(OUT, `auto-question-${locale}-${theme}-${w}.png`))
        }
      }
      // keyboard focus: the ring shows on the row the keys reach
      await term.waitForTimeout(1100)
      await term.keyboard.press('Tab')
      await page.waitForTimeout(300)
      await windowShot(app, join(OUT, `auto-question-${locale}-keyboard-900.png`))
      await term.getByTestId('auto-ask').click()
      await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
      await page.waitForTimeout(1200)
      await windowShot(app, join(OUT, `run-card-after-${locale}-900.png`))
      await term.waitForTimeout(1100)
      await term.getByTestId('term-ask-deny').click()
      await result(ACME, asked.callId)
    } finally {
      await close(app)
      rmSync(dir, { recursive: true, force: true })
    }
  }
})
