// The PowerShell reader of "Always allow" (desktop/src/common/terminal-rules-ps.ts) against Windows PowerShell 5.1's own
// parser (docs/decisions/20261203-terminal-rules-powershell.md). tests/fixtures/powershell-parser/corpus.json holds
// benign and hostile command lines; dump.ps1 parsed each with [System.Management.Automation.Language.Parser]::ParseInput
// on a real Windows PowerShell 5.1 and wrote parsed.json: its AST, the words a program really received for the lines
// PowerShell reads as one constant command, and what each command name resolves to. Here, with no Windows: the reader
// must never accept a line for a rule where PowerShell reads anything but one plain command with constant words, or
// another command, other words or other parameters than the reader read.
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PS_ALIASES, psCommand, psLine, psWords } from '../../desktop/src/common/terminal-rules-ps'

const dir = join(import.meta.dir, '..', 'fixtures', 'powershell-parser')
interface El { t: string; x: string; v?: string; q?: string; vt?: string; p?: string; arg?: string | null }
interface Line {
  line: string
  errors: string[]
  blocks: string[]
  statements: number
  traps: number
  statement?: string
  pipeline?: number
  element?: string
  name?: string | null
  invocation?: string
  redirections?: number
  elements?: El[]
  plain?: boolean
  argv?: string[]
}
const parsed = JSON.parse(readFileSync(join(dir, 'parsed.json'), 'utf8')) as { powershell: string; lines: Line[]; commands: Record<string, { type: string; name: string; resolved: string | null } | null> }
const corpus = JSON.parse(readFileSync(join(dir, 'corpus.json'), 'utf8')) as string[]
const names = JSON.parse(readFileSync(join(dir, 'names.json'), 'utf8')) as { aliases: string[]; moduleAliases: string[]; functions: string[]; version: string }

describe('the PowerShell reader against PowerShell 5.1\'s parser', () => {
  test('the fixture is from Windows PowerShell 5.1 and covers the whole corpus', () => {
    expect(parsed.powershell.startsWith('5.1.')).toBe(true)
    expect(parsed.lines.map((l) => l.line)).toEqual(corpus)
    expect(corpus.length).toBeGreaterThanOrEqual(200)
  })

  test('every line the reader accepts is one plain command with constant words, read the same way', () => {
    let accepted = 0
    for (const l of parsed.lines) {
      const words = psWords(l.line)
      if (!words) continue
      accepted++
      const at = `line ${JSON.stringify(l.line)}`
      // one statement, one pipeline element, a command with no invocation operator (& or .), no redirect, no script
      // block parts, no parse error
      expect(l.errors, at).toEqual([])
      expect(l.blocks, at).toEqual([])
      expect([l.statements, l.traps, l.statement, l.pipeline, l.element, l.invocation, l.redirections], at).toEqual([1, 0, 'PipelineAst', 1, 'CommandAst', 'Unknown', 0])
      expect(l.plain, at).toBe(true)
      const els = l.elements!
      expect(els.length, at).toBe(words.length)
      // the command: the same bare name
      expect([els[0]!.t, els[0]!.q, els[0]!.v, l.name], at).toEqual(['StringConstantExpressionAst', 'BareWord', words[0]!.value, words[0]!.value])
      for (let k = 1; k < els.length; k++) {
        const e = els[k]!
        const w = words[k]!
        expect(e.x, at).toBe(w.raw)
        if (e.t === 'CommandParameterAst') {
          // a parameter with no value bound to it (`-Name:value` is refused), the name the reader read
          expect([w.param, e.arg, '-' + e.p], at).toEqual([true, null, w.value])
        } else {
          expect(w.param, at).toBe(false)
          // a constant string with the value the reader read (a number PowerShell rewrote, 1kb or 007, never passes)
          expect(['StringConstantExpressionAst', 'ConstantExpressionAst'], at).toContain(e.t)
          expect(e.v, at).toBe(w.value)
        }
      }
      // what a program receives (the command replaced by an argument printer on the same PowerShell): the reader's words
      expect(l.argv, at).toEqual(words.slice(1).map((w) => w.value))
    }
    expect(accepted).toBeGreaterThan(100)
  })

  test('the reader refuses every line PowerShell reads as more than one plain constant command', () => {
    for (const l of parsed.lines) if (!l.plain) expect(psWords(l.line), JSON.stringify(l.line)).toBeNull()
  })

  test('a command name resolves where the reader says: a read-only cmdlet is that cmdlet, a program is no cmdlet, alias or function', () => {
    for (const l of parsed.lines) {
      const words = psWords(l.line)
      if (!words) continue
      const c = psCommand(words[0]!.value)
      // (PowerShell's table of names is case-insensitive: `LS` was looked up as `ls`)
      const key = Object.keys(parsed.commands).find((k) => k.toLowerCase() === words[0]!.value.toLowerCase())!
      const ps = parsed.commands[key]!
      const at = `${words[0]!.value} (${JSON.stringify(l.line)})`
      expect(key, at).toBeDefined()
      if (c.kind === 'program') expect(ps === null || ps.type === 'Application', at).toBe(true)
      if (c.kind === 'cmdlet') {
        const real = ps?.type === 'Alias' ? ps.resolved : ps?.name
        expect(ps && (ps.type === 'Cmdlet' || ps.type === 'Alias' || ps.type === 'Function') ? true : ps === null, at).toBe(true)
        if (real) expect(real.toLowerCase(), at).toBe(c.name.toLowerCase())
      }
    }
  })

  test("the alias table is 5.1's (-NoProfile), and module aliases and built-in functions are never programs", () => {
    expect(names.version.startsWith('5.1.')).toBe(true)
    const want: Record<string, string> = {}
    for (const a of names.aliases) {
      const eq = a.indexOf('=')
      want[a.slice(0, eq)] = a.slice(eq + 1)
    }
    expect(PS_ALIASES).toEqual(want)
    for (const a of names.moduleAliases) {
      const name = a.slice(0, a.indexOf('='))
      if (/^[a-z][a-z0-9_-]*$/.test(name)) expect(psCommand(name).kind, name).not.toBe('program')
    }
    for (const f of names.functions) if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(f)) expect(psCommand(f).kind, f).not.toBe('program')
  })

  // lines of several commands (docs/decisions/20261206-terminal-always-allow-windows.md)
  test('every line the split accepts is statements of pipes of plain commands, as many as PowerShell read', () => {
    let several = 0
    for (const l of parsed.lines) {
      const st = psLine(l.line)
      if (!st) continue
      const at = `line ${JSON.stringify(l.line)}`
      expect(l.errors, at).toEqual([])
      expect(l.blocks, at).toEqual([])
      expect(l.traps, at).toBe(0)
      // the statements, and the commands of the first one's pipe (the fixture holds the first statement's details)
      expect([l.statements, l.statement, l.pipeline, l.element, l.invocation, l.redirections], at).toEqual([st.length, 'PipelineAst', st[0]!.length, 'CommandAst', 'Unknown', 0])
      expect(l.name, at).toBe(st[0]![0]![0]!.value)
      if (st.length > 1 || st[0]!.length > 1) several++
      // a line of one command is read exactly as psWords reads it
      else expect(st[0]![0], at).toEqual(psWords(l.line)!)
    }
    expect(several).toBeGreaterThan(0)
  })

  test('the split refuses every line PowerShell 5.1 could not parse, and a quoted `;` or `|`', () => {
    for (const l of parsed.lines) if (l.errors.length) expect(psLine(l.line), JSON.stringify(l.line)).toBeNull()
    for (const l of parsed.lines) if (l.plain && /[;|]/.test(l.line)) expect(psLine(l.line), JSON.stringify(l.line)).toBeNull()
  })
})
