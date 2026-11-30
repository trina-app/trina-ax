// The terminal dock (docs/decisions/20261130-desktop-terminal.md): View › Terminal (Ctrl+`) opens it under the team
// page with a tab of the person's shell; typing runs in it; tabs belong to the AI chat the page shows; closing a tab and
// quitting the app end every process of it. The shell is /bin/sh here (MYCEL_DESKTOP_TEST_SHELL, unpackaged builds
// only), so the runner's own startup files do not change the output.
import { once } from 'node:events'
import { homedir } from 'node:os'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, addTeam, close, launch, newUserData, stopLeftoverApps, view } from './helpers'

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
    await expect(term.getByTestId('term-folder')).toHaveText('~')

    // type a line, read its output; the tab opens in the home folder
    await typeLine(term, `echo "sum=$((6*7))"; echo "dir=$(pwd)"`)
    await expect.poll(() => screenText(term)).toContain('sum=42')
    expect(await screenText(term)).toContain(`dir=${homedir()}`)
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
    await close(app)
  }
  // quitting ends every tab's processes, also one that ignores SIGHUP
  expect(quitPids.length).toBe(3)
  await expect.poll(() => quitPids.filter(alive), { timeout: 10_000 }).toEqual([])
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
