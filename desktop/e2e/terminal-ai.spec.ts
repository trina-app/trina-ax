// The AI's terminal tools (docs/decisions/20261130-desktop-terminal-ai.md), through the browser tools' channel: the fake
// team server sends browser.call { tool: 'terminal_*', chatId } to the team page, which relays it to the app.
// terminal_read needs no approval and marks the text as data; terminal_run waits for Run on the pane's own bar and types
// exactly that one line in a new AI tab of that chat; terminal_stop acts only on the AI's tabs the person did not type in;
// the injection guard refuses before anything is asked or typed.
import { rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { expect, test, type ElectronApplication, type Page } from '@playwright/test'
import { ACME, addTeam, call, close, launch, newUserData, result, run, signIn, stopLeftoverApps, text, uuid7, view } from './helpers'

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
    // the app tells the page it has the terminal, shared chats and terminal_files included (pane version 3)
    expect(await page.evaluate(() => (window as any).mycelDesktop.browser.version)).toBe(3)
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
    expect(outcome(ran)).toEqual({ outcome: 'ran', tab: aiTab, tabBy: 'ai' })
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

    // the question offers the rule in plain words; the exact pattern is behind Details
    const first = await call(ACME, 'terminal_run', { command: 'ffmpeg -version' }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText('ffmpeg -version')
    await expect(term.getByTestId('term-ask-always')).toBeVisible()
    await expect(term.getByTestId('term-ask-rule')).toContainText('ffmpeg')
    await expect(term.getByTestId('term-ask-patterns')).toContainText('ffmpeg *')
    // a press right away is not taken: the question stays
    await term.getByTestId('term-ask-always').click()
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

    // forms that are always asked: an unquoted # (zsh), history !, a subshell, installs: no Always button
    for (const command of ['ffmpeg -version #x', 'ffmpeg -version !!', '(ffmpeg -version)', 'brew install ffmpeg']) {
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
// team files into the folder (asked every time, never over a file that is there, never a hidden name) and sends files
// of the folder to the team (asked; a symlink out of the folder or a hidden file is refused before the question).
test('shared chat label; terminal_files in and out', async () => {
  const app = await launch(newUserData(), { MYCEL_DESKTOP_TEST_SHELL: '/bin/sh' })
  try {
    const page = await signIn(await addTeam(app, 'acme.localhost:19151', ACME))
    const chat = uuid7()
    await page.evaluate((id) => history.pushState(null, '', `/c/${id}`), chat)
    const term = await dock(app)
    const outcome = (r: { result: unknown }) => (r.result as { terminal?: { outcome: string } }).terminal?.outcome

    // a run asked for a shared chat says which one
    const shared = await call(ACME, 'terminal_run', { command: 'printf shared' }, { chatId: chat, shared: { chat: 'Launch room' } })
    await expect(term.getByTestId('term-ask-shared')).toContainText('Launch room')
    await settled(term)
    await term.getByTestId('term-ask-deny').click()
    expect(outcome(await result(ACME, shared.callId))).toBe('declined')

    // in: the folder is this chat's (home, no project here): a temp name so nothing of the person's is touched
    const name = `trina-e2e-${uuid7()}.txt`
    const up = async (body: string) => (await fetch('http://127.0.0.1:19151/test/upload', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, base64: Buffer.from(body).toString('base64') }) })).json()
    const t1 = await up('first')
    const into = await call(ACME, 'terminal_files', { in: [t1] }, { chatId: chat })
    await expect(term.getByTestId('term-ask-line')).toHaveText(name)
    await expect(term.getByTestId('term-ask-always')).toBeHidden()
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    const r1 = await result(ACME, into.callId)
    expect(outcome(r1)).toBe('copied')
    expect(text(r1)).toContain(name)
    // the same name again: never overwritten, it gets " (2)"
    const t2 = await up('second')
    const again = await call(ACME, 'terminal_files', { in: [t2] }, { chatId: chat })
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    const r2 = await result(ACME, again.callId)
    const second = name.replace('.txt', ' (2).txt')
    expect(text(r2)).toContain(second)
    // a hidden name is refused before any question
    const t3 = await up('x')
    const hidden = await run(ACME, 'terminal_files', { in: [{ ...t3, name: '.zshrc' }] }, { chatId: chat })
    expect(outcome(hidden)).toBe('guard')

    // out: the file goes to the team through the page's session (the CSRF header included)
    const ticket = 'T'.repeat(43)
    const out = await call(ACME, 'terminal_files', { out: [{ path: name, ticket }] }, { chatId: chat, shared: { chat: 'Launch room' } })
    await expect(term.getByTestId('term-ask-line')).toHaveText(name)
    await expect(term.getByTestId('term-ask-shared')).toContainText('Launch room')
    await expect(term.getByTestId('term-ask-always')).toBeHidden()
    await settled(term)
    await term.getByTestId('term-ask-run-confirm').click()
    expect(outcome(await result(ACME, out.callId))).toBe('copied')
    const sent = await (await fetch(`http://127.0.0.1:19151/test/terminal-out?ticket=${ticket}`)).json()
    expect(Buffer.from(sent.base64, 'base64').toString()).toBe('first')
    // a hidden file or a path out of the folder: refused before the question
    for (const path of ['.ssh/id_rsa', '../x.txt', '/etc/hosts', 'node_modules/x/y.js']) {
      const no = await run(ACME, 'terminal_files', { out: [{ path, ticket: 'U'.repeat(43) }] }, { chatId: chat })
      expect(outcome(no), path).toBe('guard')
    }
    // clean up the two files (absolute paths in the home folder, made by this test)
    for (const f of [name, second]) rmSync(join(homedir(), f), { force: true })
  } finally {
    await close(app)
  }
})
