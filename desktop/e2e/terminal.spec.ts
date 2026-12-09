// What is left of the terminal on screen after the pane went (docs/decisions/20261206-terminal-pane-removed.md): no
// View › Terminal item and no Ctrl+`; the app menu's "Folder and running programs…" opens the folder panel over the
// team page (never over a page that is not a team); a project chat's runs start in the folder linked to its project,
// also from a terminal.json an older version wrote with the pane's keys; the panel's Change opens one picker at a time.
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, addTeam, bindWindow, call, close, launch, newUserData, result, run, signIn, stopLeftoverApps, teamPage, text, uuid7, view } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const SHELL = { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' }
const TEAM = 'a1b2c3d4e5f60718'
const PROJECT = '0193c0de-0000-7000-8000-00000000d3e0'

const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
/** the folder panel's own view, floating at the top right of the chat (docs/decisions/20261209-folder-panel-floating.md) */
const panelView = (app: ElectronApplication) => view(app, (u) => u.endsWith('/folder-panel.html'))
const menuItem = (app: ElectronApplication, id: string) => app.evaluate(({ Menu }, x) => { const i = Menu.getApplicationMenu()?.getMenuItemById(x); return i ? { label: i.label } : null }, id)
const clickItem = (app: ElectronApplication, id: string) => app.evaluate(({ Menu }, x) => { Menu.getApplicationMenu()?.getMenuItemById(x)?.click() }, id)
/** the run card's view is in the window (drawn over the team page) */
const cardShown = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().some((w) => w.contentView.children.some((v) => (v as Electron.WebContentsView).webContents?.getURL().endsWith('/terminal.html'))))
/** the folder panel's view is in the window */
const sideShown = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().some((w) => w.contentView.children.some((v) => (v as Electron.WebContentsView).webContents?.getURL().endsWith('/folder-panel.html'))))
const goChat = (page: Page, id: string) => page.evaluate((path) => history.pushState(null, '', path), `/c/${id}`)

/** a user data folder that opens the team at start (as after a restart), with the terminal's saved settings */
function savedApp(terminal: Record<string, unknown>): string {
  const userData = newUserData()
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  writeFileSync(join(userData, 'terminal.json'), JSON.stringify(terminal))
  return userData
}

test('no Terminal in the View menu and no Ctrl+`; the menu\'s folder panel opens over the team page', async () => {
  const app = await launch(newUserData(), SHELL)
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    await goChat(page, 'chat-a')
    const view = await app.evaluate(({ Menu }) => {
      const items = Menu.getApplicationMenu()?.items ?? []
      const v = items.find((i) => i.submenu?.items.some((x) => x.id === 'run-panel'))
      return v?.submenu?.items.map((x) => ({ id: x.id ?? null, label: x.label, accelerator: x.accelerator ?? null })) ?? []
    })
    expect(view.some((x) => x.id === 'run-panel' && x.label === '폴더와 실행 중인 프로그램…')).toBe(true)
    expect(await menuItem(app, 'terminal')).toBe(null)
    expect(view.some((x) => /터미널|terminal/i.test(x.label) || /`|Backquote/.test(x.accelerator ?? ''))).toBe(false)

    // Ctrl+` on the team page does nothing: no card, no panel
    await page.locator('body').click()
    await page.keyboard.press('Control+Backquote')
    await page.waitForTimeout(500)
    expect(await cardShown(app)).toBe(false)

    // the menu item opens the folder panel (every chat's running programs): nothing runs; Escape closes it
    await clickItem(app, 'run-panel')
    const side = await panelView(app)
    await expect(side.getByTestId('term-panel')).toBeVisible()
    await expect(side.getByTestId('term-panel')).toHaveAttribute('aria-label', '폴더와 실행 중인 프로그램')
    await expect(side.getByTestId('term-running-none')).toBeVisible()
    expect(await sideShown(app)).toBe(true)
    // a panel is not a question: the run card's view stays away
    expect(await cardShown(app)).toBe(false)
    await side.keyboard.press('Escape')
    await expect.poll(() => sideShown(app)).toBe(false)
  } finally {
    await close(app)
  }
})

test('a page that is not a team shows no card and no panel', async () => {
  const app = await launch(newUserData(), SHELL)
  try {
    await view(app, (u) => u.endsWith('/welcome.html'))
    await clickItem(app, 'run-panel')
    await new Promise((r) => setTimeout(r, 500))
    expect(await cardShown(app)).toBe(false)
    expect(await sideShown(app)).toBe(false)
  } finally {
    await close(app)
  }
})

test('an older terminal.json with the pane\'s keys keeps its project links; a project chat\'s runs start in its folder', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-term-')))
  // version 2 with the pane's settings of an older version (open, place, height, width, bounds)
  const userData = savedApp({ v: 2, open: true, place: 'right', height: 300, width: 500, bounds: { x: 80, y: 80, width: 700, height: 420 }, projects: { [`${TEAM}/${PROJECT}`]: folder } })
  const app = await launch(userData, SHELL)
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    // a chat of the project (a call's chat id is a UUID)
    const chat = uuid7()
    await fetch('http://127.0.0.1:19151/test/project-chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: chat }) })
    await goChat(page, chat)
    // no pane opens at start: nothing on the page
    await page.waitForTimeout(500)
    expect(await cardShown(app)).toBe(false)
    // the chip names the project's folder
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { name: string | null }) => c.name))).toBe(folder.split('/').pop())
    // pwd only reads in the project's folder: no question, and it ran there
    const r = await run(ACME, 'terminal_run', { command: 'pwd' }, { chatId: chat })
    expect(r.result.ok).toBe(true)
    expect(text(r)).toContain('only reads in this folder')
    expect(text(r)).toContain(`(in ${folder})`)
    expect(text(r)).toContain(folder)
    // the folder panel under the chip shows the folder
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 20, y: 12, width: 120, height: 28 }))
    const side = await panelView(app)
    await expect(side.getByTestId('term-folder')).toHaveAttribute('title', folder)
    await expect(side.getByTestId('term-folder-menu')).toBeVisible()
  } finally {
    await close(app)
    if (folder.startsWith(realpathSync(tmpdir()))) rmSync(folder, { recursive: true, force: true })
  }
})

test('the folder panel\'s Change opens one picker at a time; pressing it again while one is open opens no other', async () => {
  const app = await launch(savedApp({ v: 3, projects: {}, rules: {} }), SHELL)
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    await goChat(page, 'proj-pick')
    // the panel under the chip (the team page's bridge)
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { canLink: boolean }) => c.canLink))).toBe(true)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 20, y: 12, width: 120, height: 28 }))
    const term = await card(app)
    const side = await panelView(app)
    await expect(side.getByTestId('term-panel')).toBeVisible()
    // no folder linked yet: Link a folder on this computer, and one line on what linking does
    await expect(side.getByTestId('term-folder-change')).toHaveText('내 컴퓨터 폴더 연결')
    await expect(side.getByTestId('term-folder-what')).toContainText('프로젝트 멤버도 볼 수 있어요')
    // nothing runs in this chat: no Running section
    await expect(side.getByTestId('term-running-section')).toHaveCount(0)
    // the system's folder picker, held open until the test lets it go (it answers Cancel)
    await app.evaluate(({ dialog }) => {
      const g = globalThis as any
      g.__picks = 0
      dialog.showOpenDialog = (() => {
        g.__picks++
        return new Promise((resolve) => { g.__closePick = () => resolve({ canceled: true, filePaths: [] }) })
      }) as any
    })
    const picks = () => app.evaluate(() => (globalThis as any).__picks as number)
    const closePick = () => app.evaluate(() => (globalThis as any).__closePick())
    // Windows QA 2026-12-06 N9: each press stacked another picker
    for (let i = 0; i < 3; i++) await side.getByTestId('term-folder-change').click()
    await expect.poll(picks).toBe(1)
    await term.waitForTimeout(500)
    expect(await picks()).toBe(1)
    // closed: the next press opens it again
    await closePick()
    await term.waitForTimeout(200)
    await side.getByTestId('term-folder-change').click()
    await expect.poll(picks).toBe(2)
    await closePick()
  } finally {
    await close(app)
  }
})

// final QA 12-07: a chat with no project and no title yet (a new chat) linked its folder, but the panel showed neither
// Change nor Unlink until the chat was opened again (Mac); the folder the system picker gave must link at once (Linux F1)
test('a new chat with no title: the folder the picker gives links at once, and Change and Unlink show with it', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-untitled-')))
  const app = await launch(savedApp({ v: 3, projects: {}, rules: {} }), SHELL)
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    await goChat(page, 'untitled-chat-1')
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { canLink: boolean }) => c.canLink))).toBe(true)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 20, y: 12, width: 120, height: 28 }))
    const term = await card(app)
    const side = await panelView(app)
    await expect(side.getByTestId('term-folder-change')).toHaveText('내 컴퓨터 폴더 연결')
    await app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [d] })) as any }, folder)
    await term.waitForTimeout(1100)
    await side.getByTestId('term-folder-change').click()
    await expect(side.getByTestId('term-folder')).toHaveAttribute('title', folder)
    // Change and Unlink are under the folder's chevron (T3's split row)
    await side.getByTestId('term-folder-menu').click()
    await expect(side.getByTestId('term-folder-change')).toHaveText('바꾸기')
    await expect(side.getByTestId('term-folder-unlink')).toBeVisible()
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { name: string | null }) => c.name))).toBe(folder.split('/').pop())
  } finally {
    await close(app)
    rmSync(folder, { recursive: true, force: true })
  }
})

// Mac QA 12-06: in Korean, with the first link's question and a running program both in the panel, the running row and
// its Stop were half hidden under the panel's lower edge. The panel is as tall as its content up to the window, then
// scrolls; every row keeps its own height. Every language (Korean, Japanese and Chinese wrap the most).
for (const locale of ['ko', 'en', 'id', 'ja', 'es', 'zh'] as const) {
  test(`the folder panel shows the link question and a running program whole, then scrolls in a short window (${locale})`, async () => {
    test.setTimeout(120_000)
    const fake = (path: string, body: unknown) => fetch(`http://127.0.0.1:19151${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }).then((r) => r.json())
    const folder = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-panel-spring-promotion-landing-page-draft-folder-')))
    writeFileSync(join(folder, 'index.html'), '<h1>x</h1>\n')
    const userData = newUserData(locale)
    writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
    writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects: { [`${TEAM}/${PROJECT}`]: folder }, rules: {} }))
    const app = await launch(userData, { ...SHELL, MYCEL_DESKTOP_TEST_SYNC_STABLE_MS: '0', MYCEL_DESKTOP_TEST_NO_TRASH: '1' })
    const size = (w: number, h: number) => app.evaluate(({ BaseWindow }, [ww, hh]) => { BaseWindow.getAllWindows().find((x) => x.contentView.children.length > 0)!.setSize(ww, hh) }, [w, h] as [number, number])
    try {
      const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
      await size(1280, 860)
      // (a composer clear of the floating panel's lane on the right: the panel may go down to the window's bottom)
      await page.evaluate(() => (window as any).mycelDesktop.terminalChat.composerBox({ x: 280, y: 700, width: 680, height: 96 }))
      await fake('/test/sync-on', {})
      const chat = uuid7()
      await fake('/test/project-chat', { id: chat })
      await goChat(page, chat)
      const term = await card(app)
      const side = await panelView(app)
      // a program left running (asked on the card, as wide as the composer), then the panel under the chip (narrower)
      const c = await call(ACME, 'terminal_run', { command: 'sleep 900' }, { chatId: chat })
      await expect(term.getByTestId('term-ask')).toBeVisible()
      await term.waitForTimeout(1100)
      await term.getByTestId('term-ask-run-confirm').click()
      await result(ACME, c.callId)
      // the view's last height is a small panel's (another chat's, nothing in it): the big panel is first drawn in it
      // (Mac re-check 12-07: measured squeezed there, it stayed short)
      await goChat(page, uuid7())
      await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 24, y: 10, width: 140, height: 30 }))
      await expect(side.getByTestId('term-panel')).toBeVisible()
      await term.waitForTimeout(300)
      await side.getByTestId('term-panel-close').press('Enter')
      await expect(side.getByTestId('term-panel')).toHaveCount(0)
      await goChat(page, chat)
      await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 24, y: 10, width: 140, height: 30 }))
      await expect(side.getByTestId('term-link-ask')).toBeVisible()
      await expect(side.getByTestId('term-folder-menu')).toBeVisible()
      await expect(side.getByTestId('term-running')).toHaveCount(1)
      /** the Stop button against the panel and the view; whether the panel scrolls; the running row at its own height */
      const fit = () => side.evaluate(() => {
        const panel = document.querySelector('[data-testid="term-panel"]') as HTMLElement
        const stop = document.querySelector('[data-testid="term-running-stop"]') as HTMLElement
        const row = document.querySelector('[data-testid="term-running"]') as HTMLElement
        const p = panel.getBoundingClientRect()
        const b = stop.getBoundingClientRect()
        return { inside: b.top >= p.top && b.bottom <= p.bottom + 0.5 && p.bottom <= window.innerHeight + 0.5, scrolls: panel.scrollHeight > panel.clientHeight + 1, rowWhole: row.scrollHeight <= row.clientHeight + 1 }
      })
      // room enough: the whole panel shows, nothing scrolls
      await expect.poll(fit).toEqual({ inside: true, scrolls: false, rowWhole: true })
      // the content grows after it was measured with no new state (a font that loads late, the view's width changing
      // under it): the view follows, the running row and Stop stay whole (Mac QA 12-06: they were cut off)
      await side.evaluate(() => { (document.querySelector('[data-testid="term-folder"]') as HTMLElement).style.paddingBottom = '80px' })
      await expect.poll(fit).toEqual({ inside: true, scrolls: false, rowWhole: true })
      // little room (the smallest window, the chip low on the page): the panel fills the room under the chip and scrolls;
      // the row keeps its height and Stop is reached
      await size(1280, 600)
      await side.getByTestId('term-panel-close').press('Enter')
      await expect(side.getByTestId('term-panel')).toHaveCount(0)
      await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 24, y: 330, width: 140, height: 30 }))
      // (the floating panel is capped by the window: more content than the smallest window holds)
      await expect(side.getByTestId('term-panel')).toBeVisible()
      await side.evaluate(() => { (document.querySelector('[data-testid="term-computer-section"]') as HTMLElement).style.paddingBottom = '400px' })
      await expect.poll(async () => (await fit()).scrolls).toBe(true)
      expect((await fit()).rowWhole).toBe(true)
      // the main process sends the same state again after the panel opened (CI 12-07: it was rebuilt then, and Stop was
      // detached under the press): the panel the person scrolls in stays the same one
      await side.evaluate(() => { (window as any).__stop = document.querySelector('[data-testid="term-running-stop"]') })
      await side.waitForTimeout(1500)
      expect(await side.evaluate(() => (window as any).__stop === document.querySelector('[data-testid="term-running-stop"]'))).toBe(true)
      await side.getByTestId('term-running-stop').scrollIntoViewIfNeeded()
      expect((await fit()).inside).toBe(true)
      await side.getByTestId('term-running-stop').click()
      await expect(side.getByTestId('term-running')).toHaveCount(0)
    } finally {
      await close(app)
      await fake('/test/sync-off', {})
      if (folder.startsWith(realpathSync(tmpdir()))) rmSync(folder, { recursive: true, force: true })
    }
  })
}
