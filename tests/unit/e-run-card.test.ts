// The run card's own words and place (docs/AGENTS/plan/20261206-0939-terminal-pane-run-ui.md "Plan review"): the app
// names what a line does and how risky it is (never the AI's words, B1), a whole-home walk is said and never auto (B7),
// the card is pinned near the column's bottom whatever box the page says (B2), a run's output for its step is plain
// text without our setup lines (B8), a run waiting for keyboard input is seen (B5), and folder suggestions look only at
// names in the usual places.
import { afterAll, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { homeWalk, longRunning, promptBefore, runOutputText, runStepText, runWords, TailText, waitingForInput } from '../../desktop/src/common/terminal'
import { runRisks } from '../../desktop/src/common/run-risk'

const runRisk = (c: string, o: { home: string; folderIsHome: boolean; outside?: boolean }) => runRisks(c, o)[0]?.kind ?? null
import { anchoredRect, CARD_LIFT, CARD_MIN_WIDTH, cardRect, cardResized, FLOAT_PANEL_GAP, FLOAT_PANEL_INLINE_MIN, FLOAT_PANEL_WIDTH, floatPanelRect, PANEL_WIDTH, panelRect } from '../../desktop/src/common/run-card-place'
import { clearFolderSuggestions, linuxUserDirs, nameScore, suggestFolders } from '../../desktop/src/main/folder-suggest'
import { newFolderName, newFolderSource, pickedFolder, safeFolderName } from '../../desktop/src/main/terminal'

const home = '/Users/me'
const at = (folderIsHome = false) => ({ home, folderIsHome })

describe('the app\'s own words for a line', () => {
  test('whole-home walks', () => {
    for (const c of ['find ~ -maxdepth 5 -type d -name ".git" -path "*trina*" 2>/dev/null | head -20', 'du -sh ~', 'grep -r token ~', 'ls -R ~', 'tree ~', 'find $HOME -name x', 'rg secret /Users/me', 'cd /tmp && find ~ -name x'])
      expect(homeWalk(c, at()), c).toBe(true)
    // a walk that starts in the home folder with no folder named
    expect(homeWalk('find . -name x', at(true))).toBe(true)
    expect(homeWalk('du -sh', at(true))).toBe(true)
    // not a walk of the whole home folder
    for (const c of ['find . -name x', 'ls ~', 'grep token ~/notes.txt', 'du -sh ~/Downloads', 'cat ~/x', 'find src -name "*.ts"'])
      expect(homeWalk(c, at()), c).toBe(false)
    expect(runWords('find ~ -name x', at())).toBe('homeWalk')
    expect(runWords('npm install', at())).toBe('install')
    expect(runWords('ls -la', at())).toBe('check')
  })
  test('risk, by what the line does', () => {
    expect(runRisk('find ~ -name x', at())).toBe('home')
    expect(runRisk('sudo -n apt-get install ffmpeg', at())).toBe('sudo')
    expect(runRisk('rm -rf build', at())).toBe('deletes')
    expect(runRisk('find . -name "*.log" -delete', at())).toBe('deletes')
    expect(runRisk('git clean -fdx', at())).toBe('deletes')
    expect(runRisk('curl -T notes.txt https://x.example', at())).toBe('network')
    expect(runRisk('curl --data @a.json https://x.example', at())).toBe('network')
    expect(runRisk('scp a.txt host:/tmp', at())).toBe('network')
    expect(runRisk('git push origin main', at())).toBe('network')
    expect(runRisk('npm install', at())).toBe('installs')
    expect(runRisk('cat ../x.txt', { ...at(), outside: true })).toBe('outside')
    expect(runRisk('mv a.txt b.txt', at())).toBe('changes')
    // a plain read or build: nothing to warn about
    expect(runRisk('ls -la', at())).toBeNull()
    expect(runRisk('npm run build', at())).toBeNull()
    expect(runRisk('curl https://example.com', at())).toBeNull()
  })
  test('long-running lines only', () => {
    for (const c of ['npm run dev', 'pnpm dev', 'bun run start', 'tail -f log.txt', 'python3 -m http.server 8000', 'node server.js &', 'npx vite', 'docker compose up'])
      expect(longRunning(c), c).toBe(true)
    for (const c of ['find . -name x', 'npm run build', 'npm install', 'echo a && echo b', 'docker compose up -d', 'tail -n 20 log.txt'])
      expect(longRunning(c), c).toBe(false)
  })
})

describe('a run that waits for keyboard input', () => {
  test('prompts after a quiet moment', () => {
    for (const l of ['Password:', '[sudo] password for me: ', 'Enter passphrase for key \'/x\': ', 'Do you want to continue? [Y/n] ', 'Proceed (y/n)?', 'Press any key to continue', 'Ok to proceed? (y)', '? Project name ›', '비밀번호:'])
      expect(waitingForInput(['building…', l], 3000), l).toBe(true)
    expect(waitingForInput(['Password:'], 500)).toBe(false)
    for (const l of ['Compiled successfully', 'Listening on http://localhost:3000', '42 files found', ''])
      expect(waitingForInput([l], 5000), l).toBe(false)
  })
})

describe('a run\'s output for its step (B8)', () => {
  test('plain text, escapes and control characters out, our lines dropped, the end kept', () => {
    const raw = '\u001b[1mbold\u001b[0m line\r\n\u001b]0;title\u0007second\u0007\r\nSEAL-123 marker\r\nlast'
    expect(runOutputText(raw, { max: 1000, drop: ['SEAL-123'] })).toBe('bold line\nsecond\nlast')
    expect(runOutputText('x'.repeat(50), { max: 10 })).toBe('x'.repeat(10))
  })
  // recorded from real shells (80 columns): zsh with its default prompt and mark, the AI tab's wrapped zsh and bash
  // (OSC 133;A), bash 3.2's own prompt, PowerShell's (Mac QA of #1200: a `%` line and the next prompt in the step)
  const SP = (cols = 80) => `\u001b[1m\u001b[7m%\u001b[27m\u001b[1m\u001b[0m${' '.repeat(cols - 1)}\r \r`
  const ZSH_PROMPT = '\r\u001b[0m\u001b[27m\u001b[24m\u001b[Jpotenlab@192 qa-m13 % \u001b[K\u001b[?2004h'
  test('the step\'s output ends at the run: zsh\'s own prompt and its "%" mark never show', () => {
    const before = `${SP()}${ZSH_PROMPT}`
    const p = promptBefore(before)
    expect(p).toBe('potenlab@192 qa-m13 %')
    const ls = 'l\bls -la\u001b[?2004l\r\r\ntotal 16\r\n-rw-r--r--  1 me  staff  4 a.txt\r\n-rw-r--r--  1 me  staff  4 b.txt\r\n'
    for (const idle of [true, false]) {
      const out = runStepText(ls + SP() + ZSH_PROMPT, { max: 16_000, cols: 80, prompt: p, idle })
      expect(out).toBe('lls -la\ntotal 16\n-rw-r--r--  1 me  staff  4 a.txt\n-rw-r--r--  1 me  staff  4 b.txt')
      expect(out).not.toMatch(/%|potenlab@192/)
    }
    // output with no last newline keeps its text; only the mark goes
    expect(runStepText(`printf hi\r\nhi${SP()}${ZSH_PROMPT}`, { max: 1000, cols: 80, prompt: p, idle: true })).toBe('printf hi\nhi')
    // the same with the mark off (PROMPT_EOL_MARK='', no line editor: `\r\r`), and a narrow tab
    expect(runStepText(`printf 100%\r\n100%${' '.repeat(40)}\r\r/tmp/x % `, { max: 1000, cols: 40, idle: false })).toBe('printf 100%\n100%')
    // still running: nothing after the output, nothing cut
    expect(runStepText('npm run dev\r\nready on :3000\r\n', { max: 1000, cols: 80, prompt: p, idle: false })).toBe('npm run dev\nready on :3000')
  })
  test('the AI tab\'s wrapped shells: cut at the prompt-start mark (OSC 133;A), wherever the run went', () => {
    expect(runStepText('cd /tmp; printf hi\r\nhi\u001b]133;A\u0007/tmp $ ', { max: 1000, cols: 80, prompt: '/Users/me/proj $', idle: false })).toBe('cd /tmp; printf hi\nhi')
    expect(runStepText(`ls\r\na.txt\r\n${' '.repeat(80)}\r\r\u001b]133;A\u0007/Users/me/proj % `, { max: 1000, cols: 80, idle: true })).toBe('ls\na.txt')
  })
  test('bash and PowerShell: the prompt shown before the line, glued or on its own line; a changed folder once idle', () => {
    expect(runStepText('echo a; printf hi\r\na\r\nhibash-3.2$ ', { max: 1000, cols: 80, prompt: 'bash-3.2$', idle: true })).toBe('echo a; printf hi\na\nhi')
    expect(runStepText('ls\r\na.txt\r\nme@host:~/proj$ ', { max: 1000, cols: 80, prompt: 'me@host:~/proj$', idle: false })).toBe('ls\na.txt')
    expect(runStepText('cd ..\r\nme@host:~$ ', { max: 1000, cols: 80, prompt: 'me@host:~/proj$', idle: true })).toBe('cd ..')
    const ps = 'Get-ChildItem\r\n\r\n    Directory: C:\\Users\\me\\proj\r\n\r\nMode  Name\r\n-a--- a.txt\r\n\r\nPS C:\\Users\\me\\proj> '
    expect(runStepText(ps, { max: 1000, cols: 120, prompt: 'PS C:\\Users\\me\\proj>', idle: false })).toBe('Get-ChildItem\n\n    Directory: C:\\Users\\me\\proj\n\nMode  Name\n-a--- a.txt')
    expect(runStepText('cd ..\r\nPS C:\\Users\\me> ', { max: 1000, cols: 120, prompt: 'PS C:\\Users\\me\\proj>', idle: true })).toBe('cd ..')
    // not idle and not the known prompt: a last line that only looks like one stays
    expect(runStepText('cat x\r\n<div>\r\n', { max: 1000, cols: 80, prompt: 'PS C:\\x>', idle: false })).toBe('cat x\n<div>')
    expect(runStepText('cat x\r\nusage: x <file>', { max: 1000, cols: 80, idle: false })).toBe('cat x\nusage: x <file>')
  })
  test('the tail keeps absolute marks across what it drops', () => {
    const t = new TailText(10)
    t.push('0123456789')
    const mark = t.end()
    t.push('abcdef')
    expect(t.since(mark)).toBe('abcdef')
    t.push('ghijklmnop')
    // what was dropped is gone, what is kept is still found from the mark
    expect(t.since(mark)).toBe('ghijklmnop')
  })
})

describe('the card\'s place (B2)', () => {
  const col = { x: 0, y: 40, width: 1200, height: 860 }
  test('just above the composer, its x and width only', () => {
    const r = cardRect(col, { x: 300, y: 700, width: 700, height: 120 }, 200)
    expect(r).toEqual({ x: 300, y: 40 + 700 - 200 - 8, width: 700, height: 200 })
  })
  test('a lying box: clamped into the column, a narrow band above the bottom, never off screen', () => {
    for (const box of [{ x: -5000, y: -9000, width: 99999, height: 5 }, { x: 5000, y: 99999, width: 10, height: 10 }, { x: 0, y: 0, width: 0, height: 0 }, { x: NaN, y: 1, width: 1, height: 1 }]) {
      const r = cardRect(col, box, 300)
      expect(r.x).toBeGreaterThanOrEqual(col.x)
      expect(r.x + r.width).toBeLessThanOrEqual(col.x + col.width)
      expect(r.width).toBeGreaterThanOrEqual(Math.min(CARD_MIN_WIDTH, col.width - 16))
      expect(r.y).toBeGreaterThanOrEqual(col.y)
      const bottom = r.y + r.height
      expect(col.y + col.height - bottom).toBeGreaterThanOrEqual(CARD_LIFT.min)
      expect(col.y + col.height - bottom).toBeLessThanOrEqual(CARD_LIFT.max + 8)
    }
  })
  test('no composer: centred at the bottom, at most 720 wide; a narrow window', () => {
    const r = cardRect(col, null, 180)
    expect(r.width).toBe(720)
    expect(r.x).toBe(240)
    const narrow = cardRect({ x: 0, y: 0, width: 390, height: 700 }, { x: 0, y: 600, width: 390, height: 80 }, 260)
    expect(narrow.x).toBeGreaterThanOrEqual(0)
    expect(narrow.x + narrow.width).toBeLessThanOrEqual(390)
  })
  test('the smallest window (900 wide, sidebar open): exactly the composer\'s left edge and width, never over the sidebar (Mac QA 12-06)', () => {
    const small = { x: 0, y: 40, width: 900, height: 820 }
    const box = { x: 328, y: 690, width: 555, height: 96 }
    const r = cardRect(small, box, 260)
    expect(r.x).toBe(328)
    expect(r.width).toBe(555)
  })
  test('the card\'s own height changes keep its left edge, width and bottom (review L1)', () => {
    const r = cardRect(col, { x: 300, y: 700, width: 700, height: 120 }, 200)
    const taller = cardResized(r, col, 320)
    expect(taller).toEqual({ x: r.x, y: r.y + r.height - 320, width: r.width, height: 320 })
    expect(cardResized(r, col, 5000).y).toBeGreaterThanOrEqual(col.y)
  })
  test('the panel under the chip, whole inside the column', () => {
    const p = panelRect(col, { x: 1100, y: 10, width: 120, height: 28 }, 300)
    expect(p.x + p.width).toBeLessThanOrEqual(col.x + col.width)
    expect(p.y).toBe(40 + 10 + 28 + 6)
    expect(panelRect(col, null, 300).y).toBe(40 + 56)
  })
  // docs/decisions/20261209-folder-panel-floating.md: a 280 px card floating at the top right, 12 px from the right edge
  // and under the chat's header (T3 Code's thread details card), as tall as its content, never over the composer
  test('the folder panel floats at the top right, as tall as its content', () => {
    const wide = { x: 0, y: 28, width: 1400, height: 900 }
    const chip = { x: 1200, y: 10, width: 160, height: 28 }
    const f = floatPanelRect(wide, chip, null, 300)
    expect(f.inline).toBe(true)
    expect(f.rect).toEqual({ x: 1400 - FLOAT_PANEL_GAP - FLOAT_PANEL_WIDTH, y: 28 + 10 + 28 + FLOAT_PANEL_GAP, width: FLOAT_PANEL_WIDTH, height: 300 })
    // taller content: capped (it scrolls); with no composer box known, the composer's usual band stays clear
    const tall = floatPanelRect(wide, chip, null, 5000).rect
    expect(tall.y + tall.height).toBe(28 + 900 - CARD_LIFT.none - FLOAT_PANEL_GAP)
    // its room (the tallest it can be: its page shows fewer rows when its whole content is taller) is that height
    expect(floatPanelRect(wide, chip, null, 300).room).toBe(tall.height)
    // no chip (the app menu): under a 56 px header
    expect(floatPanelRect(wide, null, null, 300).rect.y).toBe(28 + 56 + FLOAT_PANEL_GAP)
    // a chip that lies about its place is kept in the top band
    expect(floatPanelRect(wide, { x: 0, y: 5000, width: 10, height: 10 }, null, 300).rect.y).toBe(28 + 160 + FLOAT_PANEL_GAP)
    // not yet measured: a first guess, then the page's height
    expect(floatPanelRect(wide, chip, null, 0).rect.height).toBe(240)
    expect(floatPanelRect({ x: 0, y: 0, width: FLOAT_PANEL_INLINE_MIN - 1, height: 700 }, chip, null, 300).inline).toBe(false)
  })
  test('the floating panel stops above a composer under it; a composer elsewhere does not shorten it', () => {
    const col = { x: 0, y: 0, width: 900, height: 760 }
    const chip = { x: 700, y: 10, width: 160, height: 28 }
    // a composer across the column (a narrow window): the card's bottom stays above it
    const composer = { x: 20, y: 640, width: 860, height: 100 }
    const r = floatPanelRect(col, chip, composer, 5000).rect
    expect(r.y + r.height).toBeLessThanOrEqual(composer.y - FLOAT_PANEL_GAP)
    expect(r.x + r.width).toBe(900 - FLOAT_PANEL_GAP)
    // a composer in the middle of a wide column, clear of the card: the card may go down to the column's bottom
    const wide = { x: 0, y: 0, width: 1600, height: 900 }
    const mid = floatPanelRect(wide, chip, { x: 400, y: 780, width: 760, height: 100 }, 5000).rect
    expect(mid.y + mid.height).toBe(900 - FLOAT_PANEL_GAP)
    // a composer that says it is near the top only lifts the card's bottom within the band (never makes it tiny)
    const liar = floatPanelRect(col, chip, { x: 20, y: 0, width: 860, height: 100 }, 5000).rect
    expect(liar.height).toBeGreaterThanOrEqual(160)
  })
  // Local Claude Code QA 12-08: the mode sheet the Auto pill opened floated near the column's bottom, far from the pill
  // on Home (the box high on a tall window)
  test('the Auto pill\'s sheet: beside the pill, above it when it fits, its left edge in line', () => {
    const tall = { x: 0, y: 28, width: 1900, height: 1920 }
    const pill = { x: 640, y: 520, width: 64, height: 32 }
    const r = anchoredRect(tall, pill, 240)
    expect(r).toEqual({ x: 640, y: 28 + 520 - 6 - 240, width: PANEL_WIDTH, height: 240 })
  })
  test('the pill near the top: below it; no room either way: the larger side, capped; always inside the column', () => {
    const r = anchoredRect(col, { x: 300, y: 60, width: 64, height: 32 }, 240)
    expect(r.y).toBe(40 + 60 + 32 + 6)
    const short = { x: 0, y: 0, width: 1200, height: 300 }
    const s = anchoredRect(short, { x: 300, y: 200, width: 64, height: 32 }, 400)
    expect(s.y).toBeGreaterThanOrEqual(0)
    expect(s.y + s.height).toBeLessThanOrEqual(200)
    for (const box of [{ x: -5000, y: -9000, width: 99999, height: 5 }, { x: 5000, y: 99999, width: 10, height: 10 }, { x: NaN, y: 1, width: 1, height: 1 }]) {
      const a = anchoredRect(col, box, 300)
      expect(a.x).toBeGreaterThanOrEqual(col.x)
      expect(a.x + a.width).toBeLessThanOrEqual(col.x + col.width)
      expect(a.y).toBeGreaterThanOrEqual(col.y)
      expect(a.y + a.height).toBeLessThanOrEqual(col.y + col.height)
    }
  })
})

describe('folder suggestions', () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'folder-suggest-')))
  afterAll(() => rmSync(base, { recursive: true, force: true }))
  test('names in the usual places only, two levels deep, never through a link, hidden or node_modules', async () => {
    mkdirSync(join(base, 'Projects', 'Trina-ax'), { recursive: true })
    mkdirSync(join(base, 'code', 'clients', 'trina'), { recursive: true })
    mkdirSync(join(base, 'code', 'a', 'b', 'trina-deep'), { recursive: true })
    mkdirSync(join(base, 'code', 'node_modules', 'trina'), { recursive: true })
    mkdirSync(join(base, 'code', '.hidden', 'trina'), { recursive: true })
    mkdirSync(join(base, 'Elsewhere', 'trina'), { recursive: true })
    mkdirSync(join(base, 'outside-target', 'trina'), { recursive: true })
    symlinkSync(join(base, 'outside-target'), join(base, 'Projects', 'link'))
    writeFileSync(join(base, 'Projects', 'trina.txt'), '')
    clearFolderSuggestions()
    const found = await suggestFolders(['Trina AX'], base, { platform: 'darwin' })
    expect(found[0]).toBe(join(base, 'Projects', 'Trina-ax'))
    expect(found).toContain(join(base, 'code', 'clients', 'trina'))
    for (const no of ['trina-deep', 'node_modules', '.hidden', 'Elsewhere', 'outside-target']) expect(found.some((f) => f.includes(no)), no).toBe(false)
  })
  test('a place that leaves the home folder or is skipped (a cloud folder) is not looked at (review L7)', async () => {
    const home = join(base, 'h2')
    const away = join(base, 'away-disk')
    mkdirSync(join(away, 'trina-x'), { recursive: true })
    mkdirSync(join(home, 'dev', 'trina-dev'), { recursive: true })
    mkdirSync(join(home, 'work', 'trina-cloud'), { recursive: true })
    // ~/Projects is a link to another place: never looked at
    symlinkSync(away, join(home, 'Projects'))
    clearFolderSuggestions()
    const found = await suggestFolders(['trina'], home, { platform: 'darwin', skip: (p) => p.endsWith(`${'/'}work`) })
    expect(found).toEqual([join(home, 'dev', 'trina-dev')])
  })
  test('scores and names', () => {
    expect(nameScore('Trina-ax', ['Trina AX'])).toBe(2)
    expect(nameScore('trina-site', ['Trina AX'])).toBe(1)
    expect(nameScore('ax', ['Trina AX'])).toBe(0)
    expect(linuxUserDirs('/h', 'XDG_DESKTOP_DIR="$HOME/바탕화면"\nXDG_DOCUMENTS_DIR="$HOME/문서"\n')).toEqual(['바탕화면', '문서'])
    expect(linuxUserDirs('/h', 'XDG_DESKTOP_DIR="$HOME/../x"\n')).toEqual(['Desktop', 'Documents'])
    expect(safeFolderName(' a/b:c*?"<>| ')).toBe('a b c')
    expect(safeFolderName('..')).toBe('')
  })
})

describe('"New folder" names (final QA 12-07 F2)', () => {
  test('the title cleaned and short, no ellipsis; nothing left: empty (the app then says "New work folder 1")', () => {
    expect(newFolderName('Use the terminal tool to run exactly…')).toBe('Use the terminal tool to run')
    expect(newFolderName('Use the terminal tool to run exactly this command and show the output')).toBe('Use the terminal tool to run')
    expect(newFolderName('Launch video')).toBe('Launch video')
    expect(newFolderName('터미널에서 s.txt 만들기...')).toBe('터미널에서 s.txt 만들기')
    expect(newFolderName('a'.repeat(50))).toBe('a'.repeat(30))
    expect(newFolderName('…')).toBe('')
    expect(newFolderName('')).toBe('')
    expect(newFolderName('Q3 plan: budget / review?')).toBe('Q3 plan budget review')
  })
})

describe('what "New folder" is named after (re-check of #1184, item 8)', () => {
  test("a project's name; a chat's title only when the person named it; else nothing (the plain numbered name)", () => {
    expect(newFolderSource({ id: 'p1', name: 'Launch' }, 'Use the terminal tool to run', false)).toBe('Launch')
    // a chat with no project: its title is the prompt's opening words until the person names it
    expect(newFolderSource({ id: 'chat-1', name: 'Use the terminal tool to run', chat: true }, null, false)).toBe('')
    expect(newFolderSource({ id: 'chat-1', name: 'Q3 budget', chat: true, named: true }, null, false)).toBe('Q3 budget')
    // nothing known of a project: the chat's title only when named
    expect(newFolderSource(null, 'Use the terminal tool to run', false)).toBe('')
    expect(newFolderSource(null, 'Q3 budget', true)).toBe('Q3 budget')
    expect(newFolderSource(undefined, null, true)).toBe('')
  })
})

describe('the folder the system picker gave (re-check of #1184, item 7)', () => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'picked-')))
  afterAll(() => rmSync(root, { recursive: true, force: true }))
  test('a trailing slash is dropped, a file gives its folder, a new name in a folder that is there is made', () => {
    const repo = join(root, 'repoB')
    mkdirSync(repo)
    writeFileSync(join(repo, 'notes.txt'), 'x')
    expect(pickedFolder(repo)).toBe(repo)
    expect(pickedFolder(repo + '/')).toBe(repo)
    expect(pickedFolder(repo + '//')).toBe(repo)
    expect(pickedFolder(join(repo, 'notes.txt'))).toBe(repo)
    // typed in GTK's location bar with Open: a new folder name (the dialog offers to make folders)
    expect(pickedFolder(join(root, 'newdir'))).toBe(join(root, 'newdir'))
    expect(existsSync(join(root, 'newdir'))).toBe(true)
    expect(pickedFolder(join(root, 'no', 'such', 'place'))).toBe(null)
    expect(existsSync(join(root, 'no'))).toBe(false)
    expect(pickedFolder('relative/path')).toBe(null)
    expect(pickedFolder('/')).toBe('/')
    expect(pickedFolder('')).toBe(null)
    expect(pickedFolder(undefined)).toBe(null)
  })
})
