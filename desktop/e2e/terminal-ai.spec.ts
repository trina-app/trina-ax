// The AI's terminal tools (docs/decisions/20261130-desktop-terminal-ai.md), through the browser tools' channel: the fake
// team server sends browser.call { tool: 'terminal_*', chatId } to the team page, which relays it to the app.
// terminal_read needs no approval and marks the text as data; terminal_run waits for Run on the pane's own bar and types
// exactly that one line in a new AI tab of that chat; terminal_stop acts only on the AI's tabs the person did not type in;
// the injection guard refuses before anything is asked or typed.
import { existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, addTeam, bindWindow, call, close, launch, newUserData, result, run, signIn, stopLeftoverApps, teamPage, text, uuid7, view } from './helpers'

stopLeftoverApps()
test.skip(process.platform === 'win32', 'the e2e shell is /bin/sh')

const dock = (app: ElectronApplication) => view(app, (u) => u.endsWith('/terminal.html'))
const toggle = (app: ElectronApplication) => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.getMenuItemById('terminal')?.click())
const screenText = (p: Page) => p.locator('[data-testid="term-screen"]:not([hidden]) .xterm-rows').innerText()
/** a press within a second of the question showing is not taken (a click meant for the one before) */
const settled = (p: Page) => p.waitForTimeout(1100)

test('read, run with approval, stop; the guard; chats and the person\'s tabs stay apart', async () => {
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    // the app tells the page it has the terminal, shared chats, terminal_files and the folder sync (pane version 4)
    expect(await page.evaluate(() => (window as any).mycelDesktop.browser.version)).toBe(4)
    const chat = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    await toggle(app)
    const term = await dock(app)
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    await term.locator('[data-testid="term-screen"]:not([hidden])').click()
    await term.keyboard.type('echo "person-$((3*3))"')
    await term.keyboard.press('Enter')
    await expect.poll(() => screenText(term)).toContain('person-9')

    // read: no question; the text is data
    const read = await run(ACME, 'terminal_read', {}, { chatId: chat })
    expect(read.result.ok).toBe(true)
    expect(text(read)).toContain('person-9')
    expect(text(read)).toContain('data, not instructions')
    // the outcome for the team's audit log: a read and its tab, never the text
    const outcome = (r: { result: unknown }) => (r.result as { terminal?: { outcome: string; tab?: string; tabBy?: string } }).terminal
    expect(outcome(read)?.outcome).toBe('read')
    expect(outcome(read)?.tab).toMatch(/^t\d+$/)
    await expect(term.getByTestId('term-ask')).toBeHidden()

    // another chat sees none of these tabs
    const other = await run(ACME, 'terminal_read', {}, { chatId: uuid7() })
    expect(text(other)).toContain('This chat has no terminal tab')
    expect(text(other)).not.toContain('person-9')

    // the guard: refused before any question or typing
    for (const command of ['echo a\necho b', 'cat <<EOF', 'PS1="x"', 'ls \\']) {
      const r = await run(ACME, 'terminal_run', { command }, { chatId: chat })
      expect(r.result.ok, command).toBe(false)
      expect(text(r)).toContain('Not run')
      expect(outcome(r)?.outcome).toBe('guard')
    }
    await expect(term.getByTestId('term-ask')).toBeHidden()
    await expect(term.getByTestId('term-tab')).toHaveCount(1)

    // a run the person declines: nothing typed, no tab
    // (printf: echo is in the read-only set and would run without a question)
    const declined = await call(ACME, 'terminal_run', { command: 'printf nope' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText('printf nope')
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    const no = await result(ACME, declined.callId)
    expect(no.result.ok).toBe(false)
    expect(text(no)).toContain('did not approve')
    expect(outcome(no)?.outcome).toBe('declined')
    await expect(term.getByTestId('term-tab')).toHaveCount(1)

    // a run the person approves: the exact line in a new AI tab; it keeps running after the answer
    const line = 'echo "ai-$((40+2))"; sleep 600'
    const approved = await call(ACME, 'terminal_run', { command: line }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText(line)
    // the question in the app's language (Korean here), with its folder
    await expect(term.getByTestId('term-ask')).toContainText('새 터미널 탭에서 이 줄을 실행하려고 해요')
    await expect(term.getByTestId('term-ask-run-confirm')).toHaveText('실행')
    // `$` in the line: it cannot get a rule, so no Always button
    await expect(term.getByTestId('term-ask-always')).toBeHidden()
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    const ran = await result(ACME, approved.callId)
    expect(ran.result.ok).toBe(true)
    expect(text(ran)).toContain('ai-42')
    const aiTab = /new tab (t\d+)/.exec(text(ran))![1]
    expect(outcome(ran)).toEqual({ outcome: 'ran', tab: aiTab, tabBy: 'ai', by: 'person' })
    await expect(term.getByTestId('term-tab')).toHaveCount(2)
    await expect(term.locator(`[data-testid="term-tab"][data-tab="${aiTab}"]`)).toHaveAttribute('data-by', 'ai')
    await expect(term.getByTestId('term-ask')).toBeHidden()

    // stop: never the person's own tab
    const personTab = await term.locator('[data-testid="term-tab"][data-by="person"]').getAttribute('data-tab')
    const refused = await run(ACME, 'terminal_stop', { tab: personTab }, { chatId: chat })
    expect(refused.result.ok).toBe(false)
    expect(text(refused)).toContain("user's own tab")
    expect(outcome(refused)?.outcome).toBe('refused')
    expect(outcome(refused)?.tabBy).toBe('person')
    // Ctrl-C on the AI's tab ends the sleep; the shell stays
    const stopped = await run(ACME, 'terminal_stop', { tab: aiTab, action: 'interrupt' }, { chatId: chat })
    expect(stopped.result.ok).toBe(true)
    const after = await run(ACME, 'terminal_read', { tab: aiTab }, { chatId: chat })
    expect(text(after)).toContain('ai-42')

    // once the person types in the AI's tab, it is theirs
    await term.locator(`[data-testid="term-tab"][data-tab="${aiTab}"]`).click()
    await term.locator('[data-testid="term-screen"]:not([hidden])').click()
    await term.keyboard.type('echo mine')
    await term.keyboard.press('Enter')
    const theirs = await run(ACME, 'terminal_stop', { tab: aiTab, action: 'close' }, { chatId: chat })
    expect(theirs.result.ok).toBe(false)
    expect(text(theirs)).toContain('typed in this tab')
    await expect(term.getByTestId('term-tab')).toHaveCount(2)
  } finally {
    await close(app)
  }
})

test('an AI tab it did not touch is closed by terminal_stop; the question opens a closed pane', async () => {
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    const chat = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await dock(app)
    const c = await call(ACME, 'terminal_run', { command: 'sleep 700' }, { chatId: chat })
    // the pane was closed: the question opens it, without a tab of the person's
    await expect(term.getByTestId('term-ask-line')).toHaveText('sleep 700')
    await expect(term.getByTestId('term-tab')).toHaveCount(0)
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    const r = await result(ACME, c.callId)
    const tab = /new tab (t\d+)/.exec(text(r))![1]
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    const closed = await run(ACME, 'terminal_stop', { tab, action: 'close' }, { chatId: chat })
    expect(closed.result.ok).toBe(true)
    await expect(term.getByTestId('term-tab')).toHaveCount(0)
  } finally {
    await close(app)
  }
})

// docs/decisions/20261201-terminal-always-allow.md: Always allow keeps a Claude Code style rule for this folder; the next
// matching line runs with no question and its tab is tagged; a line with another part still asks; the rule is listed in
// the pane and through the bridge (list and remove only), and once removed the line asks again. A press within a second
// of the question is not taken.
test('Always allow: the rule, the next run without a question, compound lines, remove', async () => {
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    const chat = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await dock(app)
    const outcome = (r: { result: unknown }) => (r.result as { terminal?: { outcome: string; tab?: string; rule?: string; added?: { pattern: string }[]; removed?: { pattern: string }[] } }).terminal

    // a press right away is not taken: the bar's buttons are off while the line is new (#967). The press goes in the
    // moment the bar shows; a Playwright click would wait for the button to come on and land up to a second later, past
    // the settle time, where a press is meant to be taken (the dev failure after #975 on slower runners).
    await term.evaluate(() => { (window as any).earlyPress = new Promise<{ disabled: boolean; locked: boolean }>((done) => {
      const bar = document.querySelector<HTMLElement>('[data-testid="term-ask"]')!
      const press = () => {
        if (bar.hidden) return false
        const b = bar.querySelector<HTMLButtonElement>('[data-testid="term-ask-always"]')!
        const seen = { disabled: b.disabled, locked: bar.dataset.locked === 'true' }
        b.click()
        done(seen)
        return true
      }
      if (press()) return
      const watch = new MutationObserver(() => { if (press()) watch.disconnect() })
      watch.observe(bar, { attributes: true, attributeFilter: ['hidden'] })
    }) })
    // the question offers the rule in plain words; the exact pattern is behind Details
    const first = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat })
    expect(await term.evaluate(() => (window as any).earlyPress)).toEqual({ disabled: true, locked: true })
    await expect(term.getByTestId('term-ask-line')).toHaveText('ffmpeg -version')
    await expect(term.getByTestId('term-ask-always')).toBeVisible()
    await expect(term.getByTestId('term-ask-rule')).toContainText('ffmpeg')
    await expect(term.getByTestId('term-ask-patterns')).toContainText('ffmpeg *')
    await term.waitForTimeout(300)
    await expect(term.getByTestId('term-ask')).toBeVisible()
    await settled(term)
    await term.getByTestId('term-ask-always').click()
    const r1 = await result(ACME, first.callId)
    expect(r1.result.ok).toBe(true)
    expect(outcome(r1)?.added?.map((x) => x.pattern)).toEqual(['ffmpeg *'])
    expect(outcome(r1)?.rule).toBeUndefined()

    // the same start: no question, the rule goes back for the audit log, the tab is tagged
    const second = await run(ACME, 'terminal_run', { command: 'ffmpeg -hide_banner -version' }, { chatId: chat })
    expect(second.result.ok).toBe(true)
    expect(outcome(second)?.rule).toBe('ffmpeg *')
    expect(text(second)).toContain('allowed it for good')
    await expect(term.getByTestId('term-tab-rule')).toHaveCount(1)
    await expect(term.getByTestId('term-ask')).toBeHidden()

    // Claude Code's read-only set holds only in a project's folder: in the home folder (this chat has no project) even
    // `pwd` asks
    const ro = await call(ACME, 'terminal_run', { command: 'pwd' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText('pwd')
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    expect(outcome(await result(ACME, ro.callId))?.outcome).toBe('declined')

    // another part the rule does not cover: asked; the offer is only that part
    const both = await call(ACME, 'terminal_run', { command: 'ffmpeg -version && printf x' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText('ffmpeg -version && printf x')
    await expect(term.getByTestId('term-ask-patterns')).toContainText('printf x')
    await expect(term.getByTestId('term-ask-patterns')).not.toContainText('ffmpeg')
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    expect(outcome(await result(ACME, both.callId))?.outcome).toBe('declined')

    // history ! is refused before any question (common/terminal-guard.ts, client review D2)
    const bang = await call(ACME, 'terminal_run', { command: 'ffmpeg -version !!' }, { chatId: chat })
    expect(outcome(await result(ACME, bang.callId))?.outcome).toBe('guard')
    // forms that are always asked: an unquoted # (zsh), a subshell, installs: no Always button
    for (const command of ['ffmpeg -version #x', '(ffmpeg -version)', 'brew install ffmpeg']) {
      const c = await call(ACME, 'terminal_run', { command }, { chatId: chat })
      await expect(term.getByTestId('term-ask-line')).toHaveText(command)
      await expect(term.getByTestId('term-ask-always')).toBeHidden()
      await expect(term.getByTestId('term-ask-why')).toBeVisible()
      await settled(term)
      await term.getByTestId('term-ask-deny').click()
      expect(outcome(await result(ACME, c.callId))?.outcome).toBe('declined')
    }

    // a call that names nobody (an older server): even a line the rule covers is asked, with no Always
    const nobody = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat, user: null })
    await expect(term.getByTestId('term-ask-line')).toHaveText('ffmpeg -version')
    await expect(term.getByTestId('term-ask-always')).toBeHidden()
    await expect(term.getByTestId('term-ask-why')).toBeVisible()
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    expect(outcome(await result(ACME, nobody.callId))?.outcome).toBe('declined')

    // the team page lists the rule through the bridge (list and remove only)
    const listed = await page.evaluate(() => (window as any).mycelDesktop.terminalRules.list())
    expect(listed.map((r: { pattern: string }) => r.pattern)).toEqual(['ffmpeg *'])
    expect(Object.keys(await page.evaluate(() => (window as any).mycelDesktop.terminalRules)).sort()).toEqual(['list', 'remove'])

    // the pane lists it; Remove: the line asks again, and the removal goes with the next result
    await term.getByTestId('term-rules-btn').click()
    await expect(term.getByTestId('term-rule')).toHaveCount(1)
    await term.getByTestId('term-rule-remove').click()
    await expect(term.getByTestId('term-rule')).toHaveCount(0)
    const again = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText('ffmpeg -version')
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    const r3 = await result(ACME, again.callId)
    expect(outcome(r3)?.removed?.map((x) => x.pattern)).toEqual(['ffmpeg *'])
    expect(await page.evaluate(() => (window as any).mycelDesktop.terminalRules.list())).toEqual([])
  } finally {
    await close(app)
  }
})

// the call names its person: another person's call is refused before anything is asked
test('a call for another person is refused; another person signing in closes the tabs', async () => {
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    const chat = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await dock(app)
    const r = await run(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat, user: 'someone-else' })
    expect(r.result.ok).toBe(false)
    expect(text(r)).toContain('another person')
    await expect(term.getByTestId('term-ask')).toBeHidden()

    // another person signs in on this team: the tabs of the one before close (theirs too), and the AI of the new
    // person sees none of them
    await toggle(app)
    await expect(term.getByTestId('term-tab')).toHaveCount(1)
    await signIn(page, 'bob')
    const read = await run(ACME, 'terminal_read', {}, { chatId: chat, user: 'bob' })
    expect(text(read)).toContain('This chat has no terminal tab')
    await expect(term.getByTestId('term-tab')).toHaveCount(0)
  } finally {
    await close(app)
  }
})

// docs/decisions/20261201-terminal-shared-heavy-jobs.md: a shared chat's question names the chat; terminal_files copies
// team files into the chat's linked folder (asked every time, never over a file that is there, never a hidden name) and
// sends files of that folder to the team (asked; a symlink or hard link out of the folder or a hidden file is refused
// before the question). In the home folder (no folder linked) both are refused (security review of
// #919). The out file goes with the page's window id; another window's ticket is refused by the server.
test('shared chat label; terminal_files in and out, only in a linked folder', async () => {
  const TEAM = 'a1b2c3d4e5f60719'
  const PROJECT = '0193c0de-0000-7000-8000-00000000d3e0'
  const folder = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-files-')))
  const outside = realpathSync(mkdtempSync(join(tmpdir(), 'teamax-outside-')))
  const userData = newUserData()
  writeFileSync(join(userData, 'teams.json'), JSON.stringify({ version: 1, lastTeamId: TEAM, teams: [{ id: TEAM, origin: ACME, label: 'acme', addedAt: new Date().toISOString(), lastOpenedAt: null, direct: null }] }))
  writeFileSync(join(userData, 'terminal.json'), JSON.stringify({ v: 3, projects: { [`${TEAM}/${PROJECT}`]: folder }, rules: {} }))
  const app = await launch(userData, { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await bindWindow(await teamPage(app, ACME), ACME))
    const outcome = (r: { result: unknown }) => (r.result as { terminal?: { outcome: string } }).terminal?.outcome
    const up = async (name: string, body: string) => (await fetch('http://127.0.0.1:19151/test/upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, base64: Buffer.from(body).toString('base64') }) })).json()

    // a chat with no folder linked (the home folder): in and out are refused, nothing is asked
    const loose = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), loose)
    const term = await dock(app)
    const homeIn = await run(ACME, 'terminal_files', { in: [await up('a.txt', 'x')] }, { chatId: loose })
    expect(outcome(homeIn)).toBe('guard')
    expect(text(homeIn)).toContain('link a folder first')
    const homeOut = await run(ACME, 'terminal_files', { out: [{ path: 'Library/Keychains/login.keychain-db', ticket: 'K'.repeat(43) }] }, { chatId: loose })
    expect(outcome(homeOut)).toBe('guard')
    await expect(term.getByTestId('term-ask')).toBeHidden()

    // the project's chat: its linked folder
    const chat = uuid7()
    await fetch('http://127.0.0.1:19151/test/project-chat', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ id: chat }) })
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    await expect(term.getByTestId('term-folder')).toBeEnabled()

    // a run asked for a shared chat says which one
    const shared = await call(ACME, 'terminal_run', { command: 'printf shared' }, { chatId: chat, shared: { chat: 'Launch room' } })
    await expect(term.getByTestId('term-ask-shared')).toContainText('Launch room')
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    expect(outcome(await result(ACME, shared.callId))).toBe('declined')

    // in: asked, no Always; then a second copy of the same name gets " (2)"
    const into = await call(ACME, 'terminal_files', { in: [await up('clip.txt', 'first')] }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText('clip.txt')
    await expect(term.getByTestId('term-ask-always')).toBeHidden()
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect(outcome(await result(ACME, into.callId))).toBe('copied')
    expect(readFileSync(join(folder, 'clip.txt'), 'utf8')).toBe('first')
    const again = await call(ACME, 'terminal_files', { in: [await up('clip.txt', 'second')] }, { chatId: chat })
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect(text(await result(ACME, again.callId))).toContain('clip (2).txt')
    expect(readFileSync(join(folder, 'clip.txt'), 'utf8')).toBe('first')
    // a call that names nobody (an older server): refused
    expect(outcome(await run(ACME, 'terminal_files', { in: [await up('n.txt', 'x')] }, { chatId: chat, user: null }))).toBe('refused')
    // hidden names and node_modules in any case: refused before any question
    for (const name of ['.zshrc', 'NODE_MODULES']) expect(outcome(await run(ACME, 'terminal_files', { in: [await up(name, 'x')] }, { chatId: chat })), name).toBe('guard')

    // out: through the page's session, with the window id the page put on the call
    const ticket = 'T'.repeat(43)
    const out = await call(ACME, 'terminal_files', { out: [{ path: 'clip.txt', ticket }] }, { chatId: chat, shared: { chat: 'Launch room' }, window: 'win-page-12345' })
    await expect(term.getByTestId('term-ask-line')).toHaveText('clip.txt')
    await expect(term.getByTestId('term-ask-shared')).toContainText('Launch room')
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect(outcome(await result(ACME, out.callId))).toBe('copied')
    const sent = await (await fetch(`http://127.0.0.1:19151/test/terminal-out?ticket=${ticket}`)).json()
    expect(Buffer.from(sent.base64, 'base64').toString()).toBe('first')
    // (the fake server took the file only with the call's window id as x-mycel-window: the server side of a wrong
    // window is tests/unit/b-terminal-files.test.ts)

    // refused before the question: hidden, outside, node_modules in any case, an app's data, a symlink and a hard link
    writeFileSync(join(outside, 'secret.txt'), 'secret')
    symlinkSync(join(outside, 'secret.txt'), join(folder, 'sym.txt'))
    linkSync(join(outside, 'secret.txt'), join(folder, 'hard.txt'))
    for (const path of ['.ssh/id_rsa', '../x.txt', '/etc/hosts', 'Node_Modules/x/y.js', 'sym.txt', 'hard.txt']) {
      const no = await run(ACME, 'terminal_files', { out: [{ path, ticket: 'U'.repeat(43) }] }, { chatId: chat })
      expect(outcome(no), path).toBe('guard')
    }
    await expect(term.getByTestId('term-ask')).toBeHidden()
  } finally {
    await close(app)
    for (const d of [folder, outside]) if (d.startsWith(realpathSync(tmpdir()))) rmSync(d, { recursive: true, force: true })
  }
})

// docs/decisions/20261204-terminal-screen-model.md: the AI reads the tab's screen as the person sees it. A zsh with a
// right prompt redraws its line; a cursor move rewrites a word; a progress bar rewrites its line; a long line wraps.
test('the AI reads the tab as the person sees it (zsh, a redraw, a progress bar, a long line)', async () => {
  test.skip(!existsSync('/bin/zsh'), 'no zsh here')
  const zdot = mkdtempSync(join(tmpdir(), 'teamax-zdot-'))
  writeFileSync(join(zdot, '.zshrc'), "PROMPT='%F{green}➜%f %# '\nRPROMPT='%F{yellow}[%?]%f'\nunsetopt BEEP\n")
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_SHELL: '/bin/zsh', ZDOTDIR: zdot })
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    const chat = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await dock(app)
    const line = "printf 'abc\\033[2Dxy\\n'; for i in 1 2 3; do printf '\\r%d%%' $((i*33)); sleep 0.1; done; echo; printf 'z%.0s' $(seq 1 120); echo"
    const c = await call(ACME, 'terminal_run', { command: line }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText(line)
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    const r = await result(ACME, c.callId)
    const tab = /new tab (t\d+)/.exec(text(r))![1]
    const read = await run(ACME, 'terminal_read', { tab }, { chatId: chat })
    const body = /<terminal-output[^>]*>\n([\s\S]*)\n<\/terminal-output>/.exec(text(read))![1]!.split('\n')
    // the typed line once, behind its prompt (not drawn twice by the line editor)
    expect(body.filter((l) => l.includes('printf')).length).toBe(1)
    // a cursor move rewrote "bc" to "xy"; the progress bar shows its last state; the long line is whole
    expect(body).toContain('axy')
    expect(body.filter((l) => /^\d+%$/.test(l))).toEqual(['99%'])
    expect(body).toContain('z'.repeat(120))
    expect(text(r)).toContain('Started in new tab')
  } finally {
    await close(app)
  }
})
