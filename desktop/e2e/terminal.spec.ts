// The terminal dock (docs/decisions/20261130-desktop-terminal.md): View › Terminal (Ctrl+`) opens it under the team
// page with a tab of the person's shell; typing runs in it; tabs belong to the AI chat the page shows; closing a tab and
// quitting the app end every process of it. The shell is /bin/sh here (MYCEL_DESKTOP_TEST_SHELL, unpackaged builds
// only), so the runner's own startup files do not change the output.
import { once } from 'node:events'
import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, addTeam, bindWindow, close, launch, newUserData, stopLeftoverApps, teamPage, view } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const SHELL = { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' }

const dock = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const toggle = (app: ElectronApplication) => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('terminal')?.click())
/** the text of the tab shown in the dock */
const screenText = (p: Page) => p.locator('[data-testid="term-screen"]:not([hidden]) .xterm-rows').innerText()
const alive = (pid: number) => {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}
async function typeLine(p: Page, line: string) {
  await p.locator('[data-testid="term-screen"]:not([hidden])').click()
  await p.keyboard.type(line)
  await p.keyboard.press('Enter')
}
/** a number the shell printed after `mark=` */
async function printed(p: Page, mark: string): Promise<number> {
  let n = 0
  await expect.poll(async () => {
    const m = new RegExp(`${mark}=(\\d+)`).exec(await screenText(p))
    n = m ? Number(m[1]) : 0
    return n
  }).toBeGreaterThan(0).catch(async (e) => {
    const all = await p.locator('[data-testid="term-screen"]').evaluateAll((els) => els.map((el) => `${el.getAttribute('data-tab')} hidden=${(el as HTMLElement).hidden}: ${el.querySelector('.xterm-rows')?.textContent}`))
    throw new Error(`${e.message}\n${all.join('\n')}`)
  })
  return n
}
const dockShown = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows()[0].contentView.children.some((v) => (v as Electron.WebContentsView).webContents.getURL().endsWith('/terminal.html')))
const goChat = (page: Page, id: string) => page.evaluate((path) => history.pushState(null, '', path), `/c/${id}`)

test('open, type, read, tabs per chat, close a tab, quit ends every process', async () => {
  const app = await launch(newUserData(), SHELL)
  const quitPids: number[] = []
  try {
    const page = await addTeam(app, 'acme.localhost:19151', ACME)
    await goChat(page, 'chat-a')
    await toggle(app)
    const term = await dock(app)
    await expect.poll(() => dockShown(app)).toBe(true)
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    // a chat without a project (#1092): it may link a folder of its own; until it does, new tabs open in the home folder
    await expect(term.getByTestId('term-folder')).toHaveText('~')
    await expect(term.getByTestId('term-folder')).toBeEnabled()
    // the pane's own words in the app's language (Korean here), never a bare key
    await expect(term.getByTestId('term-folder')).toHaveAttribute('aria-label', '이 채팅에 폴더 연결하기')
    await expect(term.getByTestId('term-new')).toHaveAttribute('aria-label', '새 터미널 탭')

    // type a line, read its output; the tab opens in the home folder
    await typeLine(term, `echo "sum=$((6*7))"; echo "dir=$(pwd)"`)
    await expect.poll(() => screenText(term)).toContain('sum=42')
    await expect.poll(() => screenText(term)).toContain(`dir=${homedir()}`)
    const firstShell = await (async () => {
      await typeLine(term, 'echo "pid1=$$"')
      return printed(term, 'pid1')
    })()

    // a new tab in the same chat
    await term.getByTestId('term-new').click()
    await expect(term.getByTestId('term-tab')).toHaveCount(2)
    await typeLine(term, 'echo "pid2=$$"; sleep 4242 & echo bg2=$!')
    const secondShell = await printed(term, 'pid2')
    const secondJob = await printed(term, 'bg2')
    expect(alive(secondShell) && alive(secondJob)).toBe(true)

    // another chat has its own tabs; the first chat's keep running
    await goChat(page, 'chat-b')
    await expect(term.getByTestId('term-tab')).toHaveCount(0)
    await term.getByTestId('term-new').click()
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    await typeLine(term, `echo "pid3=$$"; (trap '' HUP; exec sleep 4343) & echo bg3=$!`)
    quitPids.push(await printed(term, 'pid3'), await printed(term, 'bg3'))
    await goChat(page, 'chat-a')
    await expect(term.getByTestId('term-tab')).toHaveCount(2)
    expect(alive(firstShell) && alive(secondShell) && alive(secondJob)).toBe(true)

    // closing a tab ends its shell and the job it started
    await term.locator('[data-testid="term-tab"]').nth(1).getByTestId('term-close-tab').click()
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    await expect.poll(() => alive(secondShell) || alive(secondJob), { timeout: 10_000 }).toBe(false)
    expect(alive(firstShell)).toBe(true)
    quitPids.push(firstShell)

    // Ctrl+` in the dock closes it; the processes go on
    await term.locator('[data-testid="term-screen"]:not([hidden])').click()
    await term.keyboard.press('Control+Backquote')
    await expect.poll(() => dockShown(app)).toBe(false)
    expect(alive(firstShell)).toBe(true)
  } finally {
    const proc = app.process()
    const exited = once(proc, 'exit')
    await app.evaluate(({ app: a }) => a.quit()).catch(() => {})
    await Promise.race([exited, new Promise((r) => setTimeout(r, 10_000))])
    // what Playwright does on Linux, and a launcher may do: kill the app's whole process group at once. The helpers are
    // in sessions of their own and still end every tab's processes
    try {
      process.kill(-proc.pid!, 'SIGKILL')
    } catch {}
    await close(app)
  }
  // quitting ends every tab's processes, also one that ignores SIGHUP
  expect(quitPids.length).toBe(3)
  await expect.poll(() => quitPids.filter(alive), { timeout: 10_000 }).toEqual([])
})

test('the folder button opens one picker at a time; pressing it again while one is open opens no other', async () => {
  const app = await launch(newUserData(), SHELL)
  try {
    const page = await addTeam(app, 'acme.localhost:19151', ACME)
    await goChat(page, 'chat-pick')
    await toggle(app)
    const term = await dock(app)
    await expect(term.getByTestId('term-folder')).toBeEnabled()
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
    for (let i = 0; i < 3; i++) await term.getByTestId('term-folder').click()
    await expect.poll(picks).toBe(1)
    await term.waitForTimeout(500)
    expect(await picks()).toBe(1)
    // closed: the next press opens it again
    await closePick()
    await expect(term.getByTestId('term-folder')).toBeEnabled()
    await term.getByTestId('term-folder').click()
    await expect.poll(picks).toBe(2)
    await closePick()
  } finally {
    await close(app)
  }
})

test('the dock is off on a page that is not a team', async () => {
  const app = await launch(newUserData(), SHELL)
  try {
    await view(app, (u) => u.endsWith('/welcome.html'))
    await toggle(app)
    expect(await dockShown(app)).toBe(false)
  } finally {
    await close(app)
  }
})

/** a user data folder that opens the team at start (as after a restart), with the terminal's saved settings */
function savedApp(terminal: Record<string, unknown>): string {
  const userData = newUserData()
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 2, projects: {}, ...terminal }))
  return userData
}
const TEAM = 'a1b2c3d4e5f60718'
const PROJECT = '0193c0de-0000-7000-8000-00000000d3e0'
/** where the pane's view is: its window (0: the app's window) and its bounds */
const termView = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow }) => {
    const wins = BaseWindow.getAllWindows()
    for (const w of wins) for (const v of w.contentView.children as Electron.WebContentsView[]) {
      if (v.webContents?.getURL().endsWith('/terminal.html')) return { inMain: w.contentView.children.some((c) => (c as Electron.WebContentsView).webContents?.getURL().startsWith('http')), bounds: v.getBounds(), size: w.getContentSize(), windows: wins.length }
    }
    return null
  })

test('a project chat opens in the folder linked to its project; the pane reopens where it was', async () => {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-term-')))
  const userData = savedApp({ open: true, place: 'right', width: 500, projects: { [`${TEAM}/${PROJECT}`]: folder } })
  const app = await launch(userData, SHELL)
  try {
    const page = await bindWindow(await teamPage(app, ACME), ACME)
    await goChat(page, 'proj-1')
    const term = await dock(app)
    // open at start (it was open), on the right; no tab of this chat yet (tabs are not kept after a restart)
    await expect(term.getByTestId('term-empty')).toBeVisible()
    await expect(term.getByTestId('term-tab')).toHaveCount(0)
    await expect.poll(async () => (await termView(app))?.bounds.width).toBe(500)
    const v = (await termView(app))!
    expect(v.inMain).toBe(true)
    expect(v.bounds.height).toBe(v.size[1])
    expect(v.bounds.x + v.bounds.width).toBe(v.size[0])
    // the project's folder: a new tab opens there
    await expect(term.getByTestId('term-folder')).toBeEnabled()
    await term.getByTestId('term-new').click()
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    await typeLine(term, 'echo "dir=$(pwd)"')
    // a long path wraps on the narrow pane
    await expect.poll(async () => (await screenText(term)).replace(/\n/g, '')).toContain(`dir=${folder}`)
  } finally {
    await close(app)
  }
})

test('the pane in its own window; closing that window closes the pane and is remembered', async () => {
  const userData = savedApp({ open: true, place: 'window', bounds: { x: 80, y: 80, width: 700, height: 420 } })
  const app = await launch(userData, SHELL)
  try {
    await bindWindow(await teamPage(app, ACME), ACME)
    const term = await dock(app)
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    await expect.poll(async () => (await termView(app))?.windows).toBe(2)
    const v = (await termView(app))!
    expect(v.inMain).toBe(false)
    expect(v.bounds).toEqual({ x: 0, y: 0, width: v.size[0], height: v.size[1] })
    await typeLine(term, 'echo "win=$((2+3))"')
    await expect.poll(() => screenText(term)).toContain('win=5')
    // the person closes the terminal's window
    await app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().find((w) => !w.contentView.children.some((c) => (c as Electron.WebContentsView).webContents?.getURL().startsWith('http')))?.close())
    await expect.poll(() => termView(app)).toBe(null)
    await expect.poll(() => JSON.parse(readFileSync(join(userData, 'terminal.json'), 'utf8')).open).toBe(false)
    expect(JSON.parse(readFileSync(join(userData, 'terminal.json'), 'utf8')).place).toBe('window')
  } finally {
    await close(app)
  }
})
