// The desktop terminal's pure parts (desktop/src/common/terminal.ts, docs/decisions/20261130-desktop-terminal.md; the
// pane is gone since docs/decisions/20261206-terminal-pane-removed.md): the chat of a page address, the shell and its
// environment, the helper's frames, the kept output; and how the run card is wired (its own page, its own sender check,
// the app's own CSP). The card itself is checked in desktop/e2e, the helper in desktop/native/term (go test).
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { askAnswerable, chatOfUrl, echoedLine, fileListText, historyOffLine, TERM_ASK_LOCK_MS, TERM_ASK_MIN_SHOWN_MS, encodeFrame, FrameReader, resizeFrame, shellCommand, shellEnv, shortFolder, TailText } from '../../desktop/src/common/terminal'
import { STRINGS, t, type UiLocale } from '../../desktop/src/common/i18n'

const desktop = join(import.meta.dir, '../../desktop')

describe('chat of a team page address', () => {
  test('an AI chat', () => {
    expect(chatOfUrl('https://acme.trina.app/c/0193abcd-ef')).toBe('0193abcd-ef')
    expect(chatOfUrl('https://acme.trina.app/c/abc/files?x=1')).toBe('abc')
  })
  test('not a chat', () => {
    for (const u of ['https://acme.trina.app/rooms/abc', 'https://acme.trina.app/c/', 'https://acme.trina.app/cc/abc', 'not a url', 'https://acme.trina.app/c/a%2Fb']) expect(chatOfUrl(u)).toBeNull()
  })
})

describe('shell', () => {
  test('macOS and Linux: $SHELL as a login shell, else the account shell, else the system default', () => {
    expect(shellCommand('darwin', { SHELL: '/opt/homebrew/bin/fish' }, '/bin/zsh')).toEqual(['/opt/homebrew/bin/fish', '-l'])
    expect(shellCommand('darwin', {}, '/bin/bash')).toEqual(['/bin/bash', '-l'])
    expect(shellCommand('darwin', { SHELL: 'zsh' }, null)).toEqual(['/bin/zsh', '-l'])
    expect(shellCommand('linux', {}, undefined)).toEqual(['/bin/bash', '-l'])
  })
  test('Windows: Windows PowerShell', () => {
    expect(shellCommand('win32', { SystemRoot: 'D:\\Win' }, null)).toEqual(['D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-NoLogo'])
    // the AI's tabs start with no profile (a profile could put a function in front of a cmdlet the rules read); the
    // person's own tabs keep theirs, and macOS and Linux are unchanged
    expect(shellCommand('win32', { SystemRoot: 'D:\\Win' }, null, { ai: true })).toEqual(['D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', '-NoLogo', '-NoProfile'])
    expect(shellCommand('darwin', {}, '/bin/zsh', { ai: true })).toEqual(['/bin/zsh', '-l'])
  })
  test("the environment: without the app's own variables, with the terminal's", () => {
    const env = shellEnv(
      { PATH: '/usr/bin', HOME: '/h', MYCEL_DESKTOP_USER_DATA: '/x', ELECTRON_RUN_AS_NODE: '1', NODE_OPTIONS: '--inspect', CHROME_DESKTOP: 'x', TERM: 'dumb' },
      { platform: 'darwin', program: 'TrinaAX', version: '1.2.3' },
    )
    expect(env).toEqual({ PATH: '/usr/bin', HOME: '/h', TERM: 'xterm-256color', COLORTERM: 'truecolor', LANG: 'en_US.UTF-8', TERM_PROGRAM: 'TrinaAX', TERM_PROGRAM_VERSION: '1.2.3' })
    expect(shellEnv({ LANG: 'ko_KR.UTF-8' }, { platform: 'darwin', program: 'p', version: 'v' }).LANG).toBe('ko_KR.UTF-8')
    expect(shellEnv({ Path: 'C:\\x' }, { platform: 'win32', program: 'p', version: 'v' })).toEqual({ Path: 'C:\\x', TERM_PROGRAM: 'p', TERM_PROGRAM_VERSION: 'v' })
  })
})

describe('helper frames', () => {
  test('encode and read back across cut chunks', () => {
    const a = encodeFrame('d', new TextEncoder().encode('ls\r'))
    const b = resizeFrame(120, 40)
    const all = new Uint8Array([...a, ...b])
    const r = new FrameReader()
    const got = [...r.push(all.slice(0, 3)), ...r.push(all.slice(3, 9)), ...r.push(all.slice(9))]
    expect(got.map((f) => f.type)).toEqual(['d', 'r'])
    expect(new TextDecoder().decode(got[0].data)).toBe('ls\r')
    expect([...got[1].data]).toEqual([0, 120, 0, 40])
  })
  test('resize is kept within limits', () => {
    expect([...resizeFrame(0, 99999).slice(5)]).toEqual([0, 2, 3, 232])
    expect([...resizeFrame(Number.NaN, 24).slice(5)]).toEqual([0, 80, 0, 24])
  })
  test('an empty close frame', () => {
    expect([...encodeFrame('c')]).toEqual([99, 0, 0, 0, 0])
  })
})

describe('kept output', () => {
  test('keeps the end, at most max characters', () => {
    const t = new TailText(10)
    t.push('abcdef')
    t.push('ghijkl')
    expect(t.text()).toBe('cdefghijkl')
    t.push('0123456789XYZ')
    expect(t.text()).toBe('3456789XYZ')
  })
  test('home folder as ~', () => {
    expect(shortFolder('/Users/a/dev', '/Users/a')).toBe('~/dev')
    expect(shortFolder('/Users/ab', '/Users/a')).toBe('/Users/ab')
    expect(shortFolder('C:\\Users\\a\\x', 'C:\\Users\\a')).toBe('~\\x')
  })
})

describe("the AI's run question (D1, D2)", () => {
  const head = { id: 'a2', command: 'rm -rf build', shownAt: 1000 }
  test('an answer is taken only for the question on the run card, with the line it showed, once shown for a moment', () => {
    expect(askAnswerable(head, 'a2', 'rm -rf build', 1000 + TERM_ASK_MIN_SHOWN_MS)).toBe(true)
    // a double-click: the second click lands right after the next line took the first one's place
    expect(askAnswerable(head, 'a2', 'rm -rf build', 1000 + 50)).toBe(false)
    // the click was for the line before (its id or its text)
    expect(askAnswerable(head, 'a1', 'ls', 2000)).toBe(false)
    expect(askAnswerable(head, 'a2', 'ls', 2000)).toBe(false)
    expect(askAnswerable(head, 'a2', undefined, 2000)).toBe(false)
    // not shown yet, or no question
    expect(askAnswerable({ id: 'a2', command: 'x' }, 'a2', 'x', 2000)).toBe(false)
    expect(askAnswerable(undefined, 'a2', 'x', 2000)).toBe(false)
    // the card's own lock is longer than main's, so a real click is never refused
    expect(TERM_ASK_LOCK_MS).toBeGreaterThan(TERM_ASK_MIN_SHOWN_MS)
  })
  test('the run card locks its buttons on a new question and sends the line it showed', () => {
    const ui = readFileSync(join(desktop, 'src/ui/terminal.ts'), 'utf8')
    expect(ui).toMatch(/const changed = askId !== q\.id \|\| askShown !== q\.command/)
    expect(ui).toContain('if (changed) lockAsk(card)')
    // the lock restarts the moment, and again whenever the main process placed or moved the card (term:moment)
    expect(ui).toMatch(/function lockAsk\(card: HTMLElement\) \{\n  clearTimeout\(lock\)\n  askChanged = Date\.now\(\)/)
    expect(ui).toContain('ui.term.onMoment((id) => {')
    expect(ui).toContain('ui.term.answer(askId, true, askShown)')
    expect(ui).toContain('ui.term.answer(askId, true, askShown, askOffer)')
    const main = readFileSync(join(desktop, 'src/main/main.ts'), 'utf8')
    expect(main).toContain('terminal.answer(id, yes === true, shown, always)')
  })
  test('history expansion goes off in the AI tab of zsh, bash and csh', () => {
    expect(historyOffLine('/bin/zsh')).toBe(' builtin setopt no_bang_hist')
    expect(historyOffLine('/usr/local/bin/bash')).toBe(' builtin set +H')
    expect(historyOffLine('/bin/tcsh')).toBe(' unset histchars')
    expect(historyOffLine('/usr/bin/fish')).toBeNull()
    expect(historyOffLine('/bin/sh')).toBeNull()
  })
  // Linux app QA of 0.40.0, LOW 2: "The team changed Chat attachments/clip.mov, hero.mov since your last run." read
  // as two files in one folder. Each path whole, in the language's quotes, listed as the language lists things
  test('the received-code line names each file whole and quoted, in every language', () => {
    const list = (locale: UiLocale, paths: string[]) => fileListText(paths, locale, (name) => t(locale, 'sync.fileName', { name }), (n) => t(locale, 'sync.pulledMore', { n: String(n) }))
    expect(list('en', ['Chat attachments/clip.mov', 'hero.mov'])).toBe('"Chat attachments/clip.mov" and "hero.mov"')
    expect(t('en', 'sync.pulled', { files: list('en', ['a.js', 'b/c.js', 'd.js']) })).toBe('The team changed "a.js", "b/c.js", and "d.js" since your last run.')
    expect(list('en', ['1', '2', '3', '4', '5', '6', '7'])).toBe('"1", "2", "3", "4", "5", and 2 more files')
    expect(list('en', ['1', '2', '3', '4', '5', '6'])).toEndWith('and 1 more file')
    for (const locale of Object.keys(STRINGS) as UiLocale[]) {
      const text = t(locale, 'sync.pulled', { files: list(locale, ['Chat attachments/clip.mov', 'hero.mov', '1', '2', '3', '4', '5']) })
      expect(text).toContain(t(locale, 'sync.fileName', { name: 'Chat attachments/clip.mov' }))
      expect(text).toContain(t(locale, 'sync.fileName', { name: 'hero.mov' }))
      expect(text).not.toContain('clip.mov, hero.mov')
      expect(text).toContain('2')
      expect(text).not.toMatch(/\{(name|n|files)\b/)
    }
  })
  test('"started" only when the shell showed the line back', () => {
    expect(echoedLine('\u001b[1m%\u001b[0m npm \u001b[32mrun\u001b[0m dev\r\n> dev\r\n', 'npm run dev')).toBe(true)
    expect(echoedLine('% ', 'npm run dev')).toBe(false)
    expect(echoedLine('% ' + 'x'.repeat(60) + '\r\n', 'x'.repeat(200))).toBe(true)
  })
})

describe('wiring', () => {
  const main = readFileSync(join(desktop, 'src/main/main.ts'), 'utf8')
  test('only the run card page reaches the runs: every ui:term-* handler checks fromTerm', () => {
    const parts = main.split(/(?=ipcMain\.(?:on|handle)\()/).filter((p) => p.startsWith("ipcMain.on('ui:term-") || p.startsWith("ipcMain.handle('ui:term-"))
    expect(parts.length).toBeGreaterThan(8)
    // the folder panel's own view (docs/decisions/20261208-folder-side-panel.md) reaches only the panel's buttons
    // (fromPanel: that view or the card's); every answer to a run, a folder question or the card's size: the card only
    const CARD_ONLY = ['ui:term-close', 'ui:term-answer', 'ui:term-escape', 'ui:term-folder-choice', 'ui:term-folder-pick', 'ui:term-folder-new', 'ui:term-auto-mode', 'ui:term-size', 'ui:term-open-chat', 'ui:term-pick-repo']
    for (const p of parts) {
      const head = p.split('\n').slice(0, 4).join('\n')
      const ch = /'(ui:term-[\w-]+)'/.exec(p)![1]!
      if (CARD_ONLY.includes(ch)) expect(head, ch).toMatch(/fromTerm\(e\)/)
      else expect(head, ch).toMatch(/fromTerm\(e\)|fromPanel\(e\)/)
      expect(head, ch).not.toMatch(CARD_ONLY.includes(ch) ? /fromPanel\(e\)/ : /^$/)
    }
    expect(main).toMatch(/const fromPanel = \(e[^)]*\) => fromTerm\(e\) \|\| Boolean\(win && e\.sender === win\.side\.webContents/)
    // the team page reaches the person's rules (list, remove; never an add), the chip, the composer's place, the folder
    // panel, a run's output and the linked folder's Claude Code sessions (read-only); never a run's input
    // (e-terminal-guard.test.ts: none of them answers)
    expect([...new Set(main.match(/bridge:term[\w-]*/g))].sort()).toEqual(['bridge:terminal-auto-mode', 'bridge:terminal-chip', 'bridge:terminal-claude-link', 'bridge:terminal-claude-open', 'bridge:terminal-claude-recent', 'bridge:terminal-claude-sessions', 'bridge:terminal-claude-summary', 'bridge:terminal-claude-summary-by-id', 'bridge:terminal-composer', 'bridge:terminal-output', 'bridge:terminal-panel', 'bridge:terminal-project-linked', 'bridge:terminal-remove-rule', 'bridge:terminal-rules'])
  })
  test("the card's page has the app's own CSP: no inline styles, scripts 'self'", () => {
    expect(main).not.toContain('TERM_CSP')
    expect(main).toMatch(/const UI_CSP = "default-src 'none'; script-src 'self'; style-src 'self';/)
  })
  test('the strings are in every language', () => {
    for (const s of Object.values(STRINGS) as Record<string, string>[]) for (const k of ['term.askRun', 'term.askDeny', 'term.askAlways', 'folder.ask', 'folder.pick', 'folder.new', 'run.details', 'run.otherChat']) expect(s[k]).toBeTruthy()
  })
})
