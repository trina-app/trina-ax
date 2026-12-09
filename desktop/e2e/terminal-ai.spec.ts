// The AI's terminal tools (docs/decisions/20261130-desktop-terminal-ai.md) with no terminal pane
// (docs/decisions/20261206-terminal-pane-removed.md), through the browser tools' channel: the fake team server sends
// browser.call { tool: 'terminal_*', chatId } to the team page, which relays it to the app. The runs happen in headless
// shells; the person answers on the app's own run card (terminal.html over the bottom of the team page): the folder
// question first in a chat with no folder, then the run's question in the app's own words. terminal_read needs no
// approval and marks the text as data; the injection guard refuses before anything is asked or typed; the folder panel
// lists the programs still running, each with Stop; the page's bridge (terminalChat) gives the chip and a run's output.
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, addTeam, bindWindow, call, close, launch, newUserData, result, run, signIn, stopLeftoverApps, teamPage, text, uuid7, view } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const SHELL = { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' }
const TEAM = 'a1b2c3d4e5f60719'
const PROJECT = '0193c0de-0000-7000-8000-00000000d3e0'
/** the run card and the folder panel (the app's own view over the team page) */
const card = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
/** the folder panel's own view, floating at the top right of the chat (docs/decisions/20261209-folder-panel-floating.md) */
const panelView = (app: ElectronApplication) => view(app, (u) => u.endsWith('/folder-panel.html'))
/** a press within a second of the card being placed is not taken (a click meant for the one before) */
const settled = (p: Page) => p.waitForTimeout(1100)
async function press(term: Page, testid: string) {
  await settled(term)
  await term.getByTestId(testid).click()
}
const goChat = (page: Page, id: string) => page.evaluate((path) => history.pushState(null, '', path), `/c/${id}`)
type Outcome = { outcome: string; tab?: string; tabBy?: string; rule?: string; by?: string; added?: { pattern: string }[]; removed?: { pattern: string }[]; sync?: unknown }
const outcome = (r: { result: unknown }) => (r.result as { terminal?: Outcome }).terminal
/** the system's folder picker answers with this folder */
const stubPicker = (app: ElectronApplication, dir: string) => app.evaluate(({ dialog }, d) => { dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [d] })) as any }, dir)
const tempFolder = (name: string) => realpathSync(mkdtempSync(join(tmpdir(), `teamax-${name}-`)))
const cardShown = (app: ElectronApplication) =>
  app.evaluate(({ BaseWindow }) => BaseWindow.getAllWindows().some((w) => w.contentView.children.some((v) => (v as Electron.WebContentsView).webContents?.getURL().endsWith('/terminal.html'))))
const alive = (pid: number) => { try { process.kill(pid, 0); return true } catch { return false } }
const cleanup = (...dirs: string[]) => { for (const d of dirs) if (d.startsWith(realpathSync(tmpdir()))) rmSync(d, { recursive: true, force: true }) }

/** A user data folder that opens the team at start (team id TEAM), with folders already linked (`<team>/<project>` or
 * `<team>/chat-<chat id>` for a chat with no project). */
function savedApp(projects: Record<string, string> = {}): string {
  const userData = newUserData()
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects, rules: {} }))
  return userData
}
const chatLink = (chat: string) => `${TEAM}/chat-${chat}`
const openTeam = async (app: ElectronApplication) => signIn(await bindWindow(await teamPage(app, ACME), ACME))

test('read, folder question, run with approval; the guard; decline; Running list + Stop; chip and output through the bridge', async () => {
  const folder = tempFolder('pick')
  const userData = newUserData()
  const app = await launch(userData, SHELL)
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    // the app tells the page it has the terminal, shared chats, terminal_files, the folder sync, Auto mode, Local Claude Code and its question card (pane version 8), and
    // the chat bridge (version 1)
    expect(await page.evaluate(() => (window as any).mycelDesktop.browser.version)).toBe(8)
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalChat.version)).toBe(1)
    const chat = uuid7()
    await goChat(page, chat)
    const term = await card(app)
    const side = await panelView(app)
    // nothing waits: no card on the page
    await expect(term.getByTestId('term-ask')).toHaveCount(0)
    expect(await cardShown(app)).toBe(false)
    // the chip: no folder yet, but this chat can link one
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip())).toEqual({ name: null, dot: false, running: 0, canLink: true, auto: false })
    await page.evaluate(() => { (window as any).chips = []; (window as any).mycelDesktop.terminalChat.onChip((c: unknown) => (window as any).chips.push(c)) })

    // read: no question, no folder needed
    const read = await run(ACME, 'terminal_read', {}, { chatId: chat })
    expect(read.result.ok).toBe(true)
    expect(text(read)).toContain('This chat has no run yet.')
    expect(outcome(read)?.outcome).toBe('read')

    // the guard: refused before any question (the folder question too) or typing
    for (const command of ['echo a\necho b', 'cat <<EOF', 'PS1="x"', 'ls \\']) {
      const r = await run(ACME, 'terminal_run', { command }, { chatId: chat })
      expect(r.result.ok, command).toBe(false)
      expect(text(r)).toContain('Not run')
      expect(outcome(r)?.outcome).toBe('guard')
    }
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // the first run of a chat with no folder: which folder first (the system picker here); then the run's own question
    // (printf: echo is in the read-only set and would run with no question in a linked folder)
    await stubPicker(app, folder)
    const declined = await call(ACME, 'terminal_run', { command: 'printf nope' }, { chatId: chat })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'folder')
    await expect(term.getByTestId('term-ask-title')).toHaveText('어느 폴더에서 할까요?')
    await expect(term.getByTestId('term-ask-deny')).toHaveText('취소')
    expect(await cardShown(app)).toBe(true)
    // the first focus is Cancel, never a folder (review M2: an Enter meant for something else picks nothing)
    await expect(term.getByTestId('term-ask-deny')).toBeFocused()
    // while a question shows, the page cannot open the folder panel over it (review M2)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 10, y: 10, width: 80, height: 24 }))
    await term.waitForTimeout(300)
    await expect(side.getByTestId('term-panel')).toHaveCount(0)
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'folder')
    await press(term, 'term-folder-pick')
    // the chat's folder is kept (this chat links a folder of its own)
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
    expect(Object.values(JSON.parse(readFileSync(join(userData, 'terminal.json'), 'utf8')).projects)).toEqual([folder])
    await expect(term.getByTestId('term-ask-full')).toHaveText('printf nope')
    // the app's own words, the folder by name; Don't run first
    await expect(term.getByTestId('term-ask-title')).toHaveText('파일을 살펴봐요')
    await expect(term.getByTestId('term-ask-where')).toHaveText(`${basename(folder)} 폴더에서`)
    await expect(term.getByTestId('term-ask').locator('.rc-actions button').first()).toHaveAttribute('data-testid', 'term-ask-deny')
    await press(term, 'term-ask-deny')
    const no = await result(ACME, declined.callId)
    expect(no.result.ok).toBe(false)
    expect(text(no)).toContain('did not approve')
    expect(outcome(no)?.outcome).toBe('declined')
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // a run the person approves: no folder question now; the AI's description is the headline, as in Claude Code and
    // Codex, and the line is under Details (plan 20261207-0239); `$` in the line: it cannot get a rule, so no Always
    // button
    const line = 'echo "ai-$((40+2))"; sleep 600'
    const approved = await call(ACME, 'terminal_run', { command: line, description: 'Print the answer and wait' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-title')).toHaveText('Print the answer and wait')
    await expect(term.getByTestId('term-ask-line')).toHaveCount(0)
    await expect(term.getByTestId('term-ask-run-confirm')).toHaveText('실행')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
    await expect(term.getByTestId('term-ask-full')).toHaveText(line)
    await press(term, 'term-ask-run-confirm')
    const ran = await result(ACME, approved.callId)
    expect(ran.result.ok).toBe(true)
    expect(text(ran)).toContain('ai-42')
    expect(text(ran)).toContain('The user approved it')
    const aiTab = /new tab (t\d+)/.exec(text(ran))![1]!
    expect(outcome(ran)).toMatchObject({ outcome: 'ran', tab: aiTab, tabBy: 'ai' })
    expect(outcome(ran)?.by).toBe('person')
    expect(outcome(ran)?.rule).toBeUndefined()
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // the run's output for the step's Details: plain text, without the typed line; still running
    const out = await page.evaluate((id) => (window as any).mycelDesktop.terminalChat.output(id), approved.callId)
    expect(out.running).toBe(true)
    expect(out.text).toContain('ai-42')
    expect(out.text).not.toContain('echo "ai-')
    expect(out.text).not.toContain('$((40+2))')
    expect(out.text).not.toMatch(/setopt|set \+H|\u001b/)
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalChat.output('no-such-call'))).toBe(null)
    // the chip: the folder's name (never its path) and one program running; onChip heard it
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip())).toEqual({ name: basename(folder), dot: false, running: 1, canLink: true, auto: false })
    await expect.poll(() => page.evaluate(() => (window as any).chips.some((c: { running: number }) => c.running === 1))).toBe(true)

    // another chat sees none of this chat's runs
    const other = await run(ACME, 'terminal_read', {}, { chatId: uuid7() })
    expect(text(other)).toContain('This chat has no run yet.')
    expect(text(other)).not.toContain('ai-42')
    // read: the runs of this chat, the text is data
    const read2 = await run(ACME, 'terminal_read', {}, { chatId: chat })
    expect(text(read2)).toContain('Runs of this chat:')
    expect(text(read2)).toContain('still running')
    expect(text(read2)).toContain('data, not instructions')

    // the folder panel (the app menu): the program still running, with Stop
    await app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('run-panel')?.click())
    await expect(side.getByTestId('term-panel')).toBeVisible()
    await expect(side.getByTestId('term-running')).toHaveCount(1)
    await expect(side.getByTestId('term-running')).toHaveAttribute('data-run', aiTab)
    await side.getByTestId('term-running-stop').click()
    await expect(side.getByTestId('term-running')).toHaveCount(0, { timeout: 20_000 })
    await expect.poll(() => page.evaluate(() => (window as any).mycelDesktop.terminalChat.chip().then((c: { running: number }) => c.running))).toBe(0)
    const after = await run(ACME, 'terminal_read', { tab: aiTab }, { chatId: chat })
    expect(text(after)).toContain('ai-42')
    expect(text(after)).not.toContain('still running')
    await side.getByTestId('term-panel-close').press('Enter')
    await expect.poll(() => cardShown(app)).toBe(false)

    // terminal_stop: 'close' ends a run; 'interrupt' on a run that ignores Ctrl-C ends it 2 s later (a trap is refused by
    // the guard: perl ignores SIGINT here)
    const STUBBORN = "perl -e '$SIG{INT}=q(IGNORE); sleep 701'"
    const sleeper = await call(ACME, 'terminal_run', { command: 'sleep 700' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-title')).toHaveText('잠시 기다려요')
    await press(term, 'term-ask-run-confirm')
    const sleepTab = /new tab (t\d+)/.exec(text(await result(ACME, sleeper.callId)))![1]!
    const closed = await run(ACME, 'terminal_stop', { tab: sleepTab, action: 'close' }, { chatId: chat })
    expect(closed.result.ok).toBe(true)
    expect(outcome(closed)?.outcome).toBe('closed')
    const stubborn = await call(ACME, 'terminal_run', { command: STUBBORN }, { chatId: chat })
    await expect(term.getByTestId('term-ask-full')).toHaveText(STUBBORN)
    await press(term, 'term-ask-run-confirm')
    const stubbornTab = /new tab (t\d+)/.exec(text(await result(ACME, stubborn.callId)))![1]!
    const stopped = await run(ACME, 'terminal_stop', { tab: stubbornTab, action: 'interrupt' }, { chatId: chat })
    expect(stopped.result.ok).toBe(true)
    expect(outcome(stopped)?.outcome).toBe('closed')
    expect(text(stopped)).toContain('did not stop on Ctrl-C')
  } finally {
    await close(app)
    cleanup(folder)
  }
})

// docs/decisions/20261201-terminal-always-allow.md: Always allow keeps a Claude Code style rule for this folder; the next
// matching line runs with no question; a line with another part still asks; the rule is listed through the bridge (list
// and remove only), and once removed the line asks again. A press within a second of the question is not taken.
test('Always allow: the rule, the next run without a question, compound lines, remove through the bridge', async () => {
  const folder = tempFolder('always')
  const chat = uuid7()
  const app = await launch(savedApp({ [chatLink(chat)]: folder }), SHELL)
  try {
    const page = await openTeam(app)
    await goChat(page, chat)
    const term = await card(app)
    const side = await panelView(app)

    // a press right away is not taken: the card's buttons are off while the question is new (#967). The press goes in
    // the moment the card shows; a Playwright click would wait for the button to come on.
    await term.evaluate(() => { (window as any).earlyPress = new Promise<{ disabled: boolean; locked: boolean }>((done) => {
      const press = () => {
        const bar = document.querySelector<HTMLElement>('[data-testid="term-ask"]')
        const b = bar?.querySelector<HTMLButtonElement>('[data-testid="term-ask-always"]')
        if (!bar || !b) return false
        const seen = { disabled: b.disabled, locked: bar.dataset.locked === 'true' }
        b.click()
        done(seen)
        return true
      }
      if (press()) return
      const watch = new MutationObserver(() => { if (press()) watch.disconnect() })
      watch.observe(document.body, { childList: true, subtree: true })
    }) })
    // the card offers the rule; its tooltip says what it covers; the exact pattern is behind Details
    const first = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat })
    expect(await term.evaluate(() => (window as any).earlyPress)).toEqual({ disabled: true, locked: true })
    await expect(term.getByTestId('term-ask-full')).toHaveText('ffmpeg -version')
    await expect(term.getByTestId('term-ask-title')).toHaveText('결과물을 만들어요')
    await expect(term.getByTestId('term-ask-always')).toBeVisible()
    await expect(term.getByTestId('term-ask-always')).toHaveAttribute('title', /ffmpeg/)
    // the rule is behind its own toggle, the folder by its name (never a temporary path)
    await expect(term.getByTestId('term-ask-rules')).not.toHaveAttribute('open', '')
    await expect(term.getByTestId('term-ask-patterns')).toContainText('ffmpeg *')
    await expect(term.getByTestId('term-ask-patterns')).toContainText(basename(folder))
    await expect(term.getByTestId('term-ask-patterns')).not.toContainText(folder)
    await term.waitForTimeout(300)
    await expect(term.getByTestId('term-ask')).toBeVisible()
    await press(term, 'term-ask-always')
    const r1 = await result(ACME, first.callId)
    expect(r1.result.ok).toBe(true)
    expect(outcome(r1)?.added?.map((x) => x.pattern)).toEqual(['ffmpeg *'])
    expect(outcome(r1)?.rule).toBeUndefined()

    // the same start: no question, the rule goes back for the audit log
    const second = await run(ACME, 'terminal_run', { command: 'ffmpeg -hide_banner -version' }, { chatId: chat })
    expect(second.result.ok).toBe(true)
    expect(outcome(second)?.rule).toBe('ffmpeg *')
    expect(text(second)).toContain('allowed it for good')
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // Claude Code's read-only set holds in the chat's linked folder: pwd runs with no question
    const ro = await run(ACME, 'terminal_run', { command: 'pwd' }, { chatId: chat })
    expect(outcome(ro)?.rule).toBe('read-only')
    expect(text(ro)).toContain(folder)

    // another part the rule does not cover: asked; the offer is only that part
    const both = await call(ACME, 'terminal_run', { command: 'ffmpeg -version && printf x' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-full')).toHaveText('ffmpeg -version && printf x')
    await expect(term.getByTestId('term-ask-patterns')).toContainText('printf x')
    await expect(term.getByTestId('term-ask-patterns')).not.toContainText('ffmpeg')
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, both.callId))?.outcome).toBe('declined')

    // history ! is refused before any question (common/terminal-guard.ts, client review D2)
    const bang = await call(ACME, 'terminal_run', { command: 'ffmpeg -version !!' }, { chatId: chat })
    expect(outcome(await result(ACME, bang.callId))?.outcome).toBe('guard')
    // forms that are always asked: an unquoted # (zsh), a subshell, installs: no Always button
    for (const command of ['ffmpeg -version #x', '(ffmpeg -version)', 'brew install ffmpeg']) {
      const c = await call(ACME, 'terminal_run', { command }, { chatId: chat })
      await expect(term.getByTestId('term-ask-full')).toHaveText(command)
      await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
      if (command.startsWith('brew')) await expect(term.getByTestId('term-ask-risk')).toHaveAttribute('data-risk', 'installs')
      await press(term, 'term-ask-deny')
      expect(outcome(await result(ACME, c.callId))?.outcome).toBe('declined')
    }

    // the team's Always switch off: even a line the rule covers is asked, with no Always, and the card says why
    const off = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat, alwaysOff: true })
    await expect(term.getByTestId('term-ask-full')).toHaveText('ffmpeg -version')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
    await expect(term.getByTestId('term-ask-why')).toHaveText('팀 설정에서 항상 허용이 꺼져 있어요.')
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, off.callId))?.outcome).toBe('declined')

    // a call that names nobody (an older server): even a line the rule covers is asked, with no Always
    const nobody = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat, user: null })
    await expect(term.getByTestId('term-ask-full')).toHaveText('ffmpeg -version')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, nobody.callId))?.outcome).toBe('declined')

    // the team page lists the rule through the bridge (list and remove only) and removes it there
    const listed = await page.evaluate(() => (window as any).mycelDesktop.terminalRules.list())
    expect(listed.map((r: { pattern: string }) => r.pattern)).toEqual(['ffmpeg *'])
    expect(Object.keys(await page.evaluate(() => (window as any).mycelDesktop.terminalRules)).sort()).toEqual(['list', 'remove'])
    expect(await page.evaluate((id) => (window as any).mycelDesktop.terminalRules.remove(id), listed[0].id)).toBe(true)
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalRules.list())).toEqual([])
    // the line asks again, and the removal goes with the next result
    const again = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-full')).toHaveText('ffmpeg -version')
    await expect(term.getByTestId('term-ask-always')).toBeVisible()
    await press(term, 'term-ask-deny')
    const r3 = await result(ACME, again.callId)
    expect(outcome(r3)?.removed?.map((x) => x.pattern)).toEqual(['ffmpeg *'])
  } finally {
    await close(app)
    cleanup(folder)
  }
})

// the call names its person: another person's call is refused before anything is asked; another person signing in
// ends the runs of the one before, and their output is not given to the new person's page
test('a call for another person is refused; another person signing in ends the runs', async () => {
  const folder = tempFolder('person')
  const chat = uuid7()
  const app = await launch(savedApp({ [chatLink(chat)]: folder }), SHELL)
  try {
    const page = await openTeam(app)
    await goChat(page, chat)
    const term = await card(app)
    const side = await panelView(app)
    const r = await run(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat, user: 'someone-else' })
    expect(r.result.ok).toBe(false)
    expect(text(r)).toContain('another person')
    expect(outcome(r)?.outcome).toBe('refused')
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // a run of the owner that keeps running
    const c = await call(ACME, 'terminal_run', { command: 'echo "pid=$$"; sleep 800' }, { chatId: chat })
    await press(term, 'term-ask-run-confirm')
    const ran = await result(ACME, c.callId)
    const pid = Number(/pid=(\d+)/.exec(text(ran))![1])
    expect(alive(pid)).toBe(true)
    expect(await page.evaluate((id) => (window as any).mycelDesktop.terminalChat.output(id), c.callId)).not.toBe(null)

    // bob signs in on this team: the owner's runs end, and bob's AI and page see none of them
    await signIn(page, 'bob')
    const read = await run(ACME, 'terminal_read', {}, { chatId: chat, user: 'bob' })
    expect(text(read)).toContain('This chat has no run yet.')
    await expect.poll(() => alive(pid), { timeout: 10_000 }).toBe(false)
    expect(await page.evaluate((id) => (window as any).mycelDesktop.terminalChat.output(id), c.callId)).toBe(null)
  } finally {
    await close(app)
    cleanup(folder)
  }
})

// docs/decisions/20261201-terminal-shared-heavy-jobs.md: a shared chat's question names the chat; terminal_files copies
// team files into the chat's linked folder (asked every time, never over a file that is there, never a hidden name) and
// sends files of that folder to the team (asked; a symlink or hard link out of the folder or a hidden file is refused
// before the question). The home folder is never linked: picked through the system picker it holds for one run only,
// and files are refused there (security review of #919). The out file goes with the page's window id.
test('shared chat label; terminal_files in and out only in a linked folder; the home folder for one run only', async () => {
  const folder = tempFolder('files')
  const outside = tempFolder('outside')
  const userData = savedApp({ [`${TEAM}/${PROJECT}`]: folder })
  const app = await launch(userData, SHELL)
  try {
    const page = await openTeam(app)
    const up = async (name: string, body: string) => (await fetch('http://127.0.0.1:19151/test/upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, base64: Buffer.from(body).toString('base64') }) })).json()
    const home = realpathSync(homedir())

    // a chat with no folder: the folder question; the home folder through the picker is for this run only
    const loose = uuid7()
    await goChat(page, loose)
    const term = await card(app)
    const side = await panelView(app)
    await stubPicker(app, home)
    const once = await call(ACME, 'terminal_run', { command: 'pwd' }, { chatId: loose })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'folder')
    await press(term, 'term-folder-pick')
    // pwd in the home folder: not a project folder, so the read-only set does not hold; asked
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
    await expect(term.getByTestId('term-ask-where')).toHaveText('홈 폴더에서')
    await press(term, 'term-ask-run-confirm')
    const onceR = await result(ACME, once.callId)
    expect(onceR.result.ok).toBe(true)
    expect(text(onceR)).toContain('(in ~)')
    // never kept: the next call asks for a folder again; files are refused in the home folder even when picked
    expect(JSON.parse(readFileSync(join(userData, 'terminal.json'), 'utf8')).projects).toEqual({ [`${TEAM}/${PROJECT}`]: folder })
    const homeIn = await call(ACME, 'terminal_files', { in: [await up('a.txt', 'x')] }, { chatId: loose })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'folder')
    await press(term, 'term-folder-pick')
    const homeInR = await result(ACME, homeIn.callId)
    expect(outcome(homeInR)?.outcome).toBe('guard')
    expect(text(homeInR)).toContain('never the home folder')
    // Cancel on the folder question: nothing runs
    const cancelled = await call(ACME, 'terminal_files', { out: [{ path: 'Library/Keychains/login.keychain-db', ticket: 'K'.repeat(43) }] }, { chatId: loose })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'folder')
    await press(term, 'term-ask-deny')
    const cancelledR = await result(ACME, cancelled.callId)
    expect(outcome(cancelledR)?.outcome).toBe('declined')
    expect(text(cancelledR)).toContain('did not choose a folder')
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // the project's chat: its linked folder
    const chat = uuid7()
    await fetch('http://127.0.0.1:19151/test/project-chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: chat }) })
    await goChat(page, chat)

    // a run asked for a shared chat says which one
    const shared = await call(ACME, 'terminal_run', { command: 'printf shared' }, { chatId: chat, shared: { chat: 'Launch room' } })
    await expect(term.getByTestId('term-ask-where')).toHaveText(`${basename(folder)} 폴더에서 · 공유 채팅 'Launch room'에서 요청`)
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, shared.callId))?.outcome).toBe('declined')

    // in: asked, no Always; then a second copy of the same name gets " (2)"
    const into = await call(ACME, 'terminal_files', { in: [await up('clip.txt', 'first')] }, { chatId: chat })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'in')
    await expect(term.getByTestId('term-ask-line')).toHaveText('clip.txt')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
    await expect(term.getByTestId('term-ask-run-confirm')).toHaveText('복사')
    await press(term, 'term-ask-run-confirm')
    expect(outcome(await result(ACME, into.callId))?.outcome).toBe('copied')
    expect(readFileSync(join(folder, 'clip.txt'), 'utf8')).toBe('first')
    const again = await call(ACME, 'terminal_files', { in: [await up('clip.txt', 'second')] }, { chatId: chat })
    await press(term, 'term-ask-run-confirm')
    expect(text(await result(ACME, again.callId))).toContain('clip (2).txt')
    expect(readFileSync(join(folder, 'clip.txt'), 'utf8')).toBe('first')
    // a call that names nobody (an older server): refused
    expect(outcome(await run(ACME, 'terminal_files', { in: [await up('n.txt', 'x')] }, { chatId: chat, user: null }))?.outcome).toBe('refused')
    // hidden names and node_modules in any case: refused before any question
    for (const name of ['.zshrc', 'NODE_MODULES']) expect(outcome(await run(ACME, 'terminal_files', { in: [await up(name, 'x')] }, { chatId: chat }))?.outcome, name).toBe('guard')

    // out: through the page's session, with the window id the page put on the call
    const ticket = 'T'.repeat(43)
    const out = await call(ACME, 'terminal_files', { out: [{ path: 'clip.txt', ticket }] }, { chatId: chat, shared: { chat: 'Launch room' }, window: 'win-page-12345' })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'out')
    await expect(term.getByTestId('term-ask-line')).toHaveText('clip.txt')
    await expect(term.getByTestId('term-ask-where')).toContainText('Launch room')
    await expect(term.getByTestId('term-ask-run-confirm')).toHaveText('보내기')
    await press(term, 'term-ask-run-confirm')
    expect(outcome(await result(ACME, out.callId))?.outcome).toBe('copied')
    const sent = await (await fetch(`http://127.0.0.1:19151/test/terminal-out?ticket=${ticket}`)).json()
    expect(Buffer.from(sent.base64, 'base64').toString()).toBe('first')

    // refused before the question: hidden, outside, node_modules in any case, an app's data, a symlink and a hard link
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(join(outside, 'secret.txt'), join(folder, 'sym.txt'))
    linkSync(join(outside, 'secret.txt'), join(folder, 'hard.txt'))
    for (const path of ['.ssh/id_rsa', '../x.txt', '/etc/hosts', 'Node_Modules/x/y.js', 'sym.txt', 'hard.txt']) {
      const no = await run(ACME, 'terminal_files', { out: [{ path, ticket: 'U'.repeat(43) }] }, { chatId: chat })
      expect(outcome(no)?.outcome, path).toBe('guard')
    }
    await expect(term.getByTestId('term-ask')).toHaveCount(0)
  } finally {
    await close(app)
    cleanup(folder, outside)
  }
})

// review B7: a walk through the whole home folder is said in the app's own words and as a risk, and never gets Always;
// a question from a chat that is not the one shown says so (with a way to open it); a long line is cut in the middle on
// the card and whole under Details; more questions wait behind the first; Escape is Don't run
test('a whole-home walk; a question for another chat; a long line; queued questions; Escape is Don\'t run', async () => {
  const folder = tempFolder('walk')
  const shown = uuid7()
  const elsewhere = uuid7()
  const app = await launch(savedApp({ [chatLink(shown)]: folder, [chatLink(elsewhere)]: folder }), SHELL)
  try {
    const page = await openTeam(app)
    await goChat(page, shown)
    const term = await card(app)
    const side = await panelView(app)

    const walk = await call(ACME, 'terminal_run', { command: 'find ~ -name x' }, { chatId: shown })
    await expect(term.getByTestId('term-ask-title')).toHaveText('홈 폴더 전체를 살펴봐요')
    await expect(term.getByTestId('term-ask-risk')).toHaveAttribute('data-risk', 'home')
    await expect(term.getByTestId('term-ask-always')).toHaveCount(0)
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, walk.callId))?.outcome).toBe('declined')

    // another chat's question, and a second one waiting behind it
    const long = `printf ${'x'.repeat(120)}`
    const first = await call(ACME, 'terminal_run', { command: long }, { chatId: elsewhere })
    await expect(term.getByTestId('term-ask-where')).toContainText(`다른 채팅 '${elsewhere}'에서 요청`)
    await expect(term.getByTestId('term-ask-open-chat')).toBeVisible()
    // a long line is whole under Details: nothing is cut out of it
    await expect(term.getByTestId('term-ask-full')).toHaveText(long)
    const second = await call(ACME, 'terminal_run', { command: 'printf second' }, { chatId: shown })
    await expect(term.getByTestId('term-ask-queued')).toHaveText('질문 1개 더 있어요')

    // Escape: Don't run, once the question has been on the screen for a moment (the card grew for the queued line and
    // was placed again just now: that turns its buttons off for a second, but a key does not wait for it)
    await settled(term)
    await term.keyboard.press('Escape')
    const r1 = await result(ACME, first.callId)
    expect(outcome(r1)?.outcome).toBe('declined')
    await expect(term.getByTestId('term-ask-full')).toHaveText('printf second')
    await expect(term.getByTestId('term-ask-queued')).toHaveCount(0)
    await expect(term.getByTestId('term-ask-open-chat')).toHaveCount(0)
    await settled(term)
    await term.keyboard.press('Escape')
    expect(outcome(await result(ACME, second.callId))?.outcome).toBe('declined')
    await expect(term.getByTestId('term-ask')).toHaveCount(0)

    // two questions of the same size at the same place (review M3): the one that waited is marked shown when it comes
    // up, so its press counts a moment later
    const qa = await call(ACME, 'terminal_run', { command: 'printf qa' }, { chatId: shown })
    await expect(term.getByTestId('term-ask-full')).toHaveText('printf qa')
    const qb = await call(ACME, 'terminal_run', { command: 'printf qb' }, { chatId: shown })
    await expect(term.getByTestId('term-ask-queued')).toBeVisible()
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, qa.callId))?.outcome).toBe('declined')
    await expect(term.getByTestId('term-ask-full')).toHaveText('printf qb')
    await press(term, 'term-ask-run-confirm')
    expect(outcome(await result(ACME, qb.callId))?.outcome).toBe('ran')

    // Open the chat: the team page goes to the chat that asked
    // (the app gives the path to the page's router, as a notification's click: the fake page goes there itself)
    await page.evaluate(() => (window as any).mycelDesktop.onOpen((p: string) => history.pushState(null, '', p)))
    const third = await call(ACME, 'terminal_run', { command: 'printf third' }, { chatId: elsewhere })
    await expect(term.getByTestId('term-ask-open-chat')).toBeVisible()
    await term.getByTestId('term-ask-open-chat').click()
    await expect.poll(() => page.url()).toContain(`/c/${elsewhere}`)
    await expect(term.getByTestId('term-ask-open-chat')).toHaveCount(0)
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, third.callId))?.outcome).toBe('declined')
  } finally {
    await close(app)
    cleanup(folder)
  }
})

// docs/decisions/20261204-terminal-screen-model.md: the AI reads the run's screen as a person would see it. A zsh with a
// right prompt redraws its line; a cursor move rewrites a word; a progress bar rewrites its line; a long line wraps.
test('the AI reads a run as a person would see it (zsh, a redraw, a progress bar, a long line)', async () => {
  test.skip(!existsSync('/bin/zsh'), 'no zsh here')
  const zdot = tempFolder('zdot')
  writeFileSync(join(zdot, '.zshrc'), "PROMPT='%F{green}➜%f %# '\nRPROMPT='%F{yellow}[%?]%f'\nunsetopt BEEP\n")
  const folder = tempFolder('zsh')
  const chat = uuid7()
  const app = await launch(savedApp({ [chatLink(chat)]: folder }), { MYCEL_DESKTOP_TEST_SHELL: '/bin/zsh', ZDOTDIR: zdot })
  try {
    const page = await openTeam(app)
    await goChat(page, chat)
    const term = await card(app)
    const side = await panelView(app)
    const line = "printf 'abc\\033[2Dxy\\n'; for i in 1 2 3; do printf '\\r%d%%' $((i*33)); sleep 0.1; done; echo; printf 'z%.0s' $(seq 1 120); echo"
    const c = await call(ACME, 'terminal_run', { command: line }, { chatId: chat })
    await expect(term.getByTestId('term-ask-full')).toHaveText(line)
    await press(term, 'term-ask-run-confirm')
    const r = await result(ACME, c.callId)
    const tab = /new tab (t\d+)/.exec(text(r))![1]
    const read = await run(ACME, 'terminal_read', { tab }, { chatId: chat })
    const body = /<terminal-output[^>]*>\n([\s\S]*)\n<\/terminal-output>/.exec(text(read))![1]!.split('\n')
    // the typed line once, behind its prompt (not drawn twice by the line editor; the run's screen is 80 columns wide,
    // so the line wraps)
    expect(body.filter((l) => l.includes("printf 'abc")).length, JSON.stringify(text(read))).toBe(1)
    expect(body.join('').split("printf 'z%.0s' $(seq 1 120); echo").length).toBe(2)
    // a cursor move rewrote "bc" to "xy"; the progress bar shows its last state; the long line is whole
    expect(body).toContain('axy')
    expect(body.filter((l) => /^\d+%$/.test(l))).toEqual(['99%'])
    expect(body).toContain('z'.repeat(120))
    expect(text(r)).toContain('Started in new tab')
  } finally {
    await close(app)
    cleanup(folder, zdot)
  }
})

// Mac QA of #1200: a run step's output showed a `%` line and the next prompt (`potenlab@192 … %`) after `ls -la`. A zsh
// the app does not wrap (the test shell, as in that QA), with the person's own prompt and zsh's default mark.
test('a run step\'s output ends at the run: no next prompt, no "%" mark (zsh)', async () => {
  test.skip(!existsSync('/bin/zsh'), 'no zsh here')
  const zdot = tempFolder('zdot')
  writeFileSync(join(zdot, '.zshrc'), "PROMPT='me@host %1~ %# '\nPROMPT_EOL_MARK='%B%S%#%s%b'\n")
  const folder = tempFolder('zsh-out')
  writeFileSync(join(folder, 'a.txt'), 'one\n')
  writeFileSync(join(folder, 'b.txt'), 'two\n')
  const chat = uuid7()
  const app = await launch(savedApp({ [chatLink(chat)]: folder }), { MYCEL_DESKTOP_TEST_SHELL: '/bin/zsh', ZDOTDIR: zdot })
  try {
    const page = await openTeam(app)
    await goChat(page, chat)
    const term = await card(app)
    const side = await panelView(app)
    const line = 'ls -la; printf hi'
    const c = await call(ACME, 'terminal_run', { command: line }, { chatId: chat })
    await expect(term.getByTestId('term-ask-full')).toHaveText(line)
    await press(term, 'term-ask-run-confirm')
    expect((await result(ACME, c.callId)).result.ok).toBe(true)
    const output = () => page.evaluate((id) => (window as any).mycelDesktop.terminalChat.output(id), c.callId) as Promise<{ text: string; running: boolean } | null>
    await expect.poll(async () => (await output())?.running, { timeout: 15_000 }).toBe(false)
    const out = (await output())!
    expect(out.text).toContain('a.txt')
    expect(out.text).toContain('b.txt')
    // the run's own last output (no last newline) ends it: no mark, no prompt after it
    expect(out.text.endsWith('hi'), JSON.stringify(out.text)).toBe(true)
    expect(out.text).not.toContain('me@host')
    expect(out.text.split('\n').filter((l) => /^\s*[%#]\s*$/.test(l))).toEqual([])
  } finally {
    await close(app)
    cleanup(folder, zdot)
  }
})

// final QA 12-07: a chat kept forgetting its folder when the one picked was already another project's (Windows); the
// card stayed over Home after the person left the chat (Linux F4)
test('a folder linked to another project is said on the card and asked again; the card waits hidden off a chat', async () => {
  const taken = tempFolder('taken')
  const mine = tempFolder('mine')
  const userData = savedApp({ [`${TEAM}/${PROJECT}`]: taken })
  const app = await launch(userData, SHELL)
  try {
    const page = await openTeam(app)
    const chat = uuid7()
    await goChat(page, chat)
    const term = await card(app)
    const side = await panelView(app)
    // the other project's folder is never offered as a choice
    await stubPicker(app, taken)
    const first = await call(ACME, 'terminal_run', { command: 'printf one' }, { chatId: chat })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'folder')
    await expect(term.getByTestId('term-folder-choice')).toHaveCount(0)
    // picked anyway through the system picker: said, and asked again; nothing linked
    await press(term, 'term-folder-pick')
    await expect(term.getByTestId('term-folder-overlap')).toBeVisible()
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'folder')
    expect(JSON.parse(readFileSync(join(userData, 'terminal.json'), 'utf8')).projects).toEqual({ [`${TEAM}/${PROJECT}`]: taken })
    // off the chat (Home): the question waits hidden; back in the chat it shows again
    await page.evaluate(() => history.pushState(null, '', '/'))
    await expect.poll(() => cardShown(app)).toBe(false)
    await goChat(page, chat)
    await expect.poll(() => cardShown(app)).toBe(true)
    await expect(term.getByTestId('term-folder-overlap')).toBeVisible()
    // a folder of its own: linked for good, and the run's own question follows
    await stubPicker(app, mine)
    await press(term, 'term-folder-pick')
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
    expect(JSON.parse(readFileSync(join(userData, 'terminal.json'), 'utf8')).projects).toEqual({ [`${TEAM}/${PROJECT}`]: taken, [chatLink(chat)]: mine })
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, first.callId))?.outcome).toBe('declined')
    // the next run: no folder question
    const next = await call(ACME, 'terminal_run', { command: 'printf two' }, { chatId: chat })
    await expect(term.getByTestId('term-ask')).toHaveAttribute('data-kind', 'run')
    await press(term, 'term-ask-deny')
    expect(outcome(await result(ACME, next.callId))?.outcome).toBe('declined')
  } finally {
    await close(app)
    cleanup(taken, mine)
  }
})

// docs/decisions/20261207-continue-claude-session.md: the page lists the Claude Code sessions of the chat's linked
// folder ($CLAUDE_CONFIG_DIR/projects/<slug>/<uuid>.jsonl) and gets one's summary; a chat with no folder gets none
test('the linked folder\'s Claude Code sessions and a summary through the bridge; Home and the folder panel', async () => {
  const folder = tempFolder('claude')
  const config = tempFolder('claude-config')
  const id = '0193c0de-1111-7000-8000-00000000c1a0'
  const dir = join(config, 'projects', folder.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(dir, { recursive: true })
  const at = new Date().toISOString()
  writeFileSync(join(dir, `${id}.jsonl`), [
    { type: 'user', cwd: folder, sessionId: id, gitBranch: 'main', entrypoint: 'cli', timestamp: at, message: { role: 'user', content: 'Fix the login page' } },
    { type: 'assistant', cwd: folder, sessionId: id, timestamp: at, message: { role: 'assistant', content: [{ type: 'text', text: 'The login page is fixed.' }] } },
  ].map((l) => JSON.stringify(l)).join('\n') + '\n')
  // a session of another folder, newer (the Home list), and a linked folder with none
  const other = tempFolder('claude-other')
  const otherId = '0193c0de-2222-7000-8000-00000000c1a1'
  const otherDir = join(config, 'projects', other.replace(/[^a-zA-Z0-9]/g, '-'))
  mkdirSync(otherDir, { recursive: true })
  writeFileSync(join(otherDir, `${otherId}.jsonl`), JSON.stringify({ type: 'user', cwd: other, sessionId: otherId, entrypoint: 'cli', timestamp: at, message: { role: 'user', content: 'Add a footer' } }) + '\n')
  const older = new Date(Date.now() - 60_000)
  utimesSync(join(dir, `${id}.jsonl`), older, older)
  const emptyFolder = tempFolder('claude-empty')
  const chat = uuid7()
  const empty = uuid7()
  const app = await launch(savedApp({ [chatLink(chat)]: folder, [chatLink(empty)]: emptyFolder }), { ...SHELL, CLAUDE_CONFIG_DIR: config })
  try {
    const page = await openTeam(app)
    const bridge = () => page.evaluate(() => (window as any).mycelDesktop.terminalChat.claudeSessions())
    await goChat(page, uuid7())
    await expect.poll(bridge).toEqual({ folder: null, sessions: [] })
    await goChat(page, chat)
    await expect.poll(() => bridge().then((r: { folder: string | null }) => r.folder)).toBe(folder)
    const list = (await bridge()) as { sessions: { id: string; firstPrompt: string | null }[] }
    expect(list.sessions.map((s) => [s.id, s.firstPrompt])).toEqual([[id, 'Fix the login page']])
    const sum = await page.evaluate((i) => (window as any).mycelDesktop.terminalChat.claudeSummary(i), id)
    expect(sum).toMatchObject({ id, goal: 'Fix the login page', branch: 'main' })
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalChat.claudeSummary('../x'))).toBe(null)

    // Home (docs/decisions/20261208-claude-session-home.md): recent sessions of any folder, a summary by id alone, and
    // a new chat linked to the session's own folder (the page names only the id)
    const tc = (fn: string, ...args: unknown[]) => page.evaluate(([f, a]) => (window as any).mycelDesktop.terminalChat[f as string](...(a as unknown[])), [fn, args] as const)
    const recent = (await tc('recentClaudeSessions')) as { id: string; folderName: string; folderPath: string; firstPrompt: string | null }[]
    expect(recent.map((s) => [s.id, s.folderName, s.firstPrompt])).toEqual([[otherId, basename(other), 'Add a footer'], [id, basename(folder), 'Fix the login page']])
    expect(await tc('claudeSummaryById', otherId)).toMatchObject({ id: otherId, goal: 'Add a footer' })
    expect(await tc('claudeSummaryById', '../x')).toBe(null)
    const fresh = uuid7()
    expect(await tc('linkClaudeSessionFolder', 'bad/chat', otherId)).toBe(false)
    expect(await tc('linkClaudeSessionFolder', fresh, '../x')).toBe(false)
    expect(await tc('linkClaudeSessionFolder', fresh, '0193c0de-9999-7000-8000-00000000c1a9')).toBe(false)
    expect(await tc('linkClaudeSessionFolder', fresh, otherId)).toBe(true)
    await goChat(page, fresh)
    await expect.poll(() => bridge().then((r: { folder: string | null }) => r.folder)).toBe(other)

    // the folder panel: the linked folder's sessions; a click asks the page to open that one's review and closes the panel
    await page.evaluate(() => { (window as any).opened = []; (window as any).mycelDesktop.terminalChat.onClaudeSessionOpen((i: string) => (window as any).opened.push(i)) })
    await goChat(page, chat)
    await expect.poll(() => bridge().then((r: { folder: string | null }) => r.folder)).toBe(folder)
    const term = await card(app)
    const side = await panelView(app)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 10, y: 10, width: 80, height: 24 }))
    await expect(side.getByTestId('term-claude-sessions')).toBeVisible()
    await expect(side.getByTestId('term-claude-session')).toHaveCount(1)
    await expect(side.getByTestId('term-claude-session')).toContainText('Fix the login page')
    await press(side, 'term-claude-session')
    await expect.poll(() => page.evaluate(() => (window as any).opened)).toEqual([id])
    await expect(side.getByTestId('term-panel')).toHaveCount(0)
    // a linked folder with none: no section (T3's card leaves an empty section out)
    await goChat(page, empty)
    await expect.poll(() => bridge().then((r: { folder: string | null }) => r.folder)).toBe(emptyFolder)
    await page.evaluate(() => (window as any).mycelDesktop.terminalChat.openFolder({ x: 10, y: 10, width: 80, height: 24 }))
    await expect(side.getByTestId('term-panel')).toBeVisible()
    await expect(side.getByTestId('term-claude-sessions')).toHaveCount(0)
    await expect(side.getByTestId('term-claude-session')).toHaveCount(0)
  } finally {
    await close(app)
    cleanup(folder, config, other, emptyFolder)
  }
})
