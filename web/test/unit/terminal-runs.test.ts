// The runs this window relayed to the desktop app, for a run step's output (lib/terminalRuns.ts;
// docs/decisions/20261206-terminal-pane-removed.md): only terminal_run, the latest with the exact line, in its chat.
import { beforeEach, describe, expect, test } from 'bun:test'
import { clearRuns, recordRun, runCallId } from '../../src/lib/terminalRuns'

describe('terminal runs', () => {
  beforeEach(() => clearRuns())
  test('only terminal_run calls, by their exact line, the latest first, in their chat', () => {
    recordRun({ callId: 'a', chatId: 'c1', tool: 'terminal_run', args: { command: 'npm run build' } })
    recordRun({ callId: 'b', chatId: 'c1', tool: 'terminal_read', args: {} })
    recordRun({ callId: 'c', chatId: 'c2', tool: 'terminal_run', args: { command: 'npm run build' } })
    expect(runCallId('npm run build')).toBe('c')
    expect(runCallId('npm run build', 'c1')).toBe('a')
    expect(runCallId(' npm run build ')).toBe('c')
    expect(runCallId('npm test')).toBeNull()
    // the same call again (a replay after a reconnect) is kept once
    recordRun({ callId: 'a', chatId: 'c1', tool: 'terminal_run', args: { command: 'npm run build' } })
    expect(runCallId('npm run build', 'c1')).toBe('a')
  })
  test('the line as the step shows it: white space in one, cut at 120 characters (final QA 12-07)', () => {
    const long = `echo ${'x'.repeat(200)}`
    recordRun({ callId: 'l', chatId: 'c', tool: 'terminal_run', args: { command: long } })
    recordRun({ callId: 'w', chatId: 'c', tool: 'terminal_run', args: { command: 'git  log\t--oneline' } })
    expect(runCallId(long.slice(0, 120))).toBe('l')
    expect(runCallId('git log --oneline')).toBe('w')
    expect(runCallId('')).toBeNull()
  })
  test('the last 100 only', () => {
    for (let i = 0; i < 120; i++) recordRun({ callId: `x${i}`, chatId: 'c', tool: 'terminal_run', args: { command: `echo ${i}` } })
    expect(runCallId('echo 5')).toBeNull()
    expect(runCallId('echo 119')).toBe('x119')
  })
})
