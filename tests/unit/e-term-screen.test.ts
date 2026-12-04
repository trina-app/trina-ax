// What the AI reads from a terminal tab: the screen as the person sees it (desktop/src/main/term-screen.ts,
// docs/decisions/20261204-terminal-screen-model.md). Recorded byte streams from Windows ConPTY + PSReadLine, zsh and
// bash on macOS and bash on Linux (tests/fixtures/term-screen/) are fed chunk by chunk, as the app receives them; at
// each step the text must read as on the screen: no doubled line-editor redraws, no lines joined by cursor moves, a
// progress bar at its last state, a long line whole, a full-screen program as its screen, nothing from before a clear.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { echoedLine } from '../../desktop/src/common/terminal'
import { ALT_SCREEN_NOTE, TermScreen } from '../../desktop/src/main/term-screen'

const dir = join(import.meta.dir, '..', 'fixtures', 'term-screen')
interface Recording { cols: number; rows: number; shell: string; marks: { name: string; at: number }[]; chunks: string[] }
const load = (f: string) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Recording

/** the AI's text at every mark of a recording (the chunks decoded as the app does, a StringDecoder per tab) */
async function reads(r: Recording, n = 200): Promise<Record<string, string>> {
  const s = new TermScreen(r.cols, r.rows)
  const dec = new StringDecoder('utf8')
  const out: Record<string, string> = {}
  let at = 0
  for (const m of r.marks) {
    for (; at < m.at; at++) s.write(dec.write(Buffer.from(r.chunks[at]!, 'base64')))
    out[m.name] = await s.lines(n)
  }
  s.dispose()
  return out
}
const lines = (t: string) => t.split('\n')

const shells: [string, string, RegExp][] = [
  ['windows-powershell.json', 'Get-ChildItem', /^PS C:\\Users\\usr\\AppData\\Local\\Temp\\TrinaQA-20261204-termscreen\\fx\\repo>(?: |$)/],
  ['mac-zsh.json', 'ls', /^➜ repo %(?: |$)/],
  ['mac-bash.json', 'ls', /^bash repo \$(?: |$)/],
  ['linux-bash.json', 'ls', /^bash repo #(?: |$)/],
]

describe('recorded shells read as the person sees them', () => {
  for (const [file, listing, prompt] of shells) {
    test(file, async () => {
      const r = load(file)
      const t = await reads(r)
      const cmd = (text: string, c: string) => lines(text).filter((l) => prompt.test(l) && l.replace(prompt, '').replace(/\s+\[\d+\]$/, '') === c)
      // each command once, as typed (PSReadLine redrew "git status" in pieces: "git statugit status" before)
      for (const c of [listing, 'git status']) expect(cmd(t[c]!, c), `${file}: ${c}`).toHaveLength(1)
      expect(t['git status']).not.toMatch(/git stat\w*git status/)
      // no line holds output and the next prompt together ("notes.txtPS C:\…>" before)
      for (const l of lines(t['git status']!)) if (!prompt.test(l)) expect(l, file).not.toMatch(/PS C:\\|➜ repo|bash repo/)
      expect(lines(t['git status']!)).toContain('On branch main')
      expect(lines(t['git status']!).some((l) => l.trim() === 'long.txt')).toBe(true)
      // a carriage-return progress bar: its last state only
      const pct = lines(t.progress!).filter((l) => /^\d+%$/.test(l))
      expect(pct).toEqual(['100%'])
      // a 150-character line is one line, as it was written (the screen wraps it at 80)
      expect(lines(t['long line']!)).toContain('x'.repeat(150))
      // colours out
      expect(lines(t['git log']!)).toContain('ce67a5a (HEAD -> main) second commit')
      expect(lines(t['git log']!)).toContain('d656ccd first commit')
      // a full-screen program: its screen, marked
      expect(lines(t.less!)[0]).toBe(ALT_SCREEN_NOTE)
      expect(lines(t.less!)).toContain('line 1')
      expect(t.less).not.toContain('git status')
      // after it ends: the normal screen and its scrollback, as the person sees them
      expect(t['less quit']).not.toContain(ALT_SCREEN_NOTE)
      expect(t['less quit']).toContain('git status')
      expect(lines(t['less quit']!).at(-1)).toMatch(prompt)
      // a cleared screen: only what came after
      expect(t['after clear']).not.toContain('git status')
      expect(lines(t['after clear']!)).toContain('after-clear')
      // the echo check finds the typed line on the screen
      expect(echoedLine(t['git status']!, 'git status')).toBe(true)
    })
  }
  test('Windows: the listing and the header lines stay apart', async () => {
    const t = await reads(load('windows-powershell.json'))
    const l = lines(t['Get-ChildItem']!)
    expect(l.some((x) => /^Mode\s+LastWriteTime\s+Length Name$/.test(x))).toBe(true)
    expect(l.some((x) => /^-a----.*\snotes\.txt$/.test(x))).toBe(true)
  })
  test('chunks split anywhere read the same (one byte at a time)', async () => {
    for (const [file] of shells) {
      const r = load(file)
      const whole = await reads(r)
      const bytes = Buffer.concat(r.chunks.map((c) => Buffer.from(c, 'base64')))
      const s = new TermScreen(r.cols, r.rows)
      const dec = new StringDecoder('utf8')
      for (const b of bytes) s.write(dec.write(Buffer.from([b])))
      expect(await s.lines(200), file).toBe(whole['after clear']!)
      s.dispose()
    }
  })
})

describe('the screen', () => {
  test('a write the parser refuses (over its queue) is dropped, never thrown; a read waiting at dispose ends', async () => {
    const s = new TermScreen(20, 5)
    const term = (s as unknown as { term: { write: (d: string, cb?: () => void) => void } }).term
    const write = term.write.bind(term)
    term.write = (d, cb) => { if (d === 'boom') throw new Error('write data discarded, use flow control'); write(d, cb) }
    expect(() => s.write('boom')).not.toThrow()
    s.write('ok\r\n')
    expect(await s.lines(5)).toBe('ok')
    term.write = () => { /* a callback xterm never calls */ }
    const read = s.lines(5)
    s.dispose()
    expect(await read).toBe('')
  })
  test('only the lines asked for, the end kept within a size, trailing empty rows left out', async () => {
    const s = new TermScreen(80, 24)
    for (let i = 1; i <= 100; i++) s.write(`line ${i}\r\n`)
    expect(await s.lines(3)).toBe('line 98\nline 99\nline 100')
    expect((await s.lines(200)).split('\n')).toHaveLength(100)
    expect(await s.lines(200, 9)).toBe('\nline 100')
    s.dispose()
  })
  test('a backspace, a carriage return and an erase to the end of the line', async () => {
    const s = new TermScreen(40, 5)
    s.write('abx\bc\r\nloading...\rdone      \r\nkeep this\r\x1b[Kgone\r\n')
    expect(await s.lines(10)).toBe('abc\ndone\ngone')
    s.dispose()
  })
  test('the scrollback is bounded', async () => {
    const s = new TermScreen(80, 24, 100)
    for (let i = 1; i <= 1000; i++) s.write(`row ${i}\r\n`)
    const l = (await s.lines(5000)).split('\n')
    expect(l.length).toBeLessThanOrEqual(124)
    expect(l.at(-1)).toBe('row 1000')
    s.dispose()
  })
  test('a resize rewraps a long line; the read joins it again', async () => {
    const s = new TermScreen(80, 24)
    s.write('y'.repeat(120) + '\r\n$ ')
    s.resize(40, 24)
    expect((await s.lines(10)).split('\n')).toEqual(['y'.repeat(120), '$'])
    s.dispose()
  })
  test('a full-screen program: only its screen while it runs, the lines before it afterwards', async () => {
    const s = new TermScreen(30, 6)
    s.write('$ vim notes\r\n\x1b[?1049h\x1b[H~ secret buffer\r\n~\r\n"notes" 1L')
    const during = (await s.lines(200)).split('\n')
    expect(during[0]).toBe(ALT_SCREEN_NOTE)
    expect(during).toContain('~ secret buffer')
    expect(during).not.toContain('$ vim notes')
    // at most `n` rows of it
    expect((await s.lines(1)).split('\n')).toEqual([ALT_SCREEN_NOTE, '"notes" 1L'])
    s.write('\x1b[?1049l$ ')
    expect(await s.lines(200)).toBe('$ vim notes\n$')
    s.dispose()
  })
  test('a closed screen reads as empty and takes no more output', async () => {
    const s = new TermScreen()
    s.write('x\r\n')
    s.dispose()
    s.write('y')
    s.resize(10, 10)
    expect(await s.lines(10)).toBe('')
  })
})
