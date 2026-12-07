// The folder sync's received-code flag at the terminal (desktop/src/main/terminal.ts; review of #1028 H2, H3, M4). The
// flags are per folder by real path (main/sync/flags.ts), so these tests set them directly and run lines through a
// TerminalHost whose helper ends at once (no real shell). The chat's project is linked to a folder, where a rule of that
// folder holds; the home folder is reached only when the person picks it for one run on the folder question (never by
// itself), where a rule of the home folder holds.
//
// Covered: H3, a run reaches every flagged folder inside or above its start folder or a `cd` target, whichever chat set
// it (a run in the picked home folder reaches every folder under home; a `cd` that cannot be told reaches all); H2, only
// a click on a run a rule would have let through, started in the flagged folder, clears that folder's flag; M4, from the
// check until the line is typed, a receive into those folders holds its code.
import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { TerminalHost } from '../../desktop/src/main/terminal'
import { FlagStore } from '../../desktop/src/main/sync/flags'
import { cdTargets } from '../../desktop/src/common/terminal-rules'
import type { AppBrowserResult as BrowserResult } from '@mycel/shared/api/browser-app'

const HOME = realpathSync(homedir())
const dirs: string[] = []
const temp = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'sync-flag-')))
  dirs.push(d)
  return d
}
const hosts: TerminalHost[] = []
afterAll(() => {
  for (const h of hosts) h.closeAll()
  for (const d of dirs) if (d.startsWith(realpathSync(tmpdir()))) rmSync(d, { recursive: true, force: true })
})
function fakeHelper(): string {
  const f = join(temp(), 'helper.sh')
  writeFileSync(f, '#!/bin/sh\nexit 0\n')
  chmodSync(f, 0o755)
  return f
}
const PROJECT = { id: 'p1', name: 'Site' }
/** a host whose shown chat's project is linked to a folder (`work`), with the rule `make *` of that folder for person A,
 * and its flag store. `home`: the chat has no project; the folder question's picker gives the home folder, and the rule
 * is of the home folder. */
function setup(o: { home?: boolean } = {}) {
  const userData = temp()
  const work = temp()
  const t = new TerminalHost({ userData, helper: fakeHelper(), program: 'test', version: '0', send: () => {}, testShell: '/bin/sh', pickFolder: async () => HOME })
  hosts.push(t)
  ;(t as unknown as { saved: { rules: Record<string, unknown[]> } }).saved.rules = { 'team/A': [{ id: 'r1', pattern: 'make *', folder: o.home ? HOME : work, at: '2026-12-01T00:00:00Z' }] }
  if (o.home) t.setContext('team', 'chat1', null)
  else {
    t.setContext('team', 'chat1', PROJECT)
    t.setProjectFolder(work)
  }
  t.setPerson('team', 'A')
  return { t, work, flags: new FlagStore(join(userData, 'folder-sync', 'flags.json')) }
}
let seq = 0
const runCall = (command: string) => ({ callId: `c${++seq}`, chatId: 'chat1', tool: 'terminal_run', args: { command }, user: 'A' })
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms))
const runningIn = (t: TerminalHost, root: string) => (t as unknown as { runningIn(r: string): Promise<boolean> }).runningIn(root)
type Ask = NonNullable<ReturnType<TerminalHost['state']>['ask']>

/** the next question on the card, once the window placed it (markShown) */
async function nextAsk(t: TerminalHost, not?: string): Promise<Ask> {
  for (let i = 0; i < 80 && (!t.state().ask || t.state().ask!.id === not); i++) await sleep(25)
  const ask = t.state().ask!
  expect(ask).not.toBeNull()
  t.markShown(ask.id)
  return ask
}

/** start a run (a folder question first: the home folder through the picker), wait for its Run question, check it,
 * click Run after the settle time; the result */
async function clickRun(t: TerminalHost, command: string, check: (ask: Ask) => void | Promise<void>): Promise<BrowserResult> {
  const p = t.aiCall('team', 'A', runCall(command))
  let ask = await nextAsk(t)
  if (ask.kind === 'folder') {
    await sleep(1100)
    await t.pickForFolder(ask.id, ask.command, 'Choose a folder')
    ask = await nextAsk(t, ask.id)
  }
  expect(ask.kind).toBe('run')
  await check(ask)
  await sleep(1100)
  t.answer(ask.id, true, ask.command)
  return p
}

describe('which runs a flag reaches (H3)', () => {
  test('cd targets: literal ones followed; a variable, `-` or a bare cd cannot be told', () => {
    expect(cdTargets('cd sub && make', '/w/a', '/h')).toEqual(['/w/a/sub'])
    expect(cdTargets('cd /x; cd ../y && ls', '/w/a', '/h')).toEqual(['/x', '/y'])
    expect(cdTargets('pushd ~/p', '/w/a', '/h')).toEqual(['/h/p'])
    expect(cdTargets('make build', '/w/a', '/h')).toEqual([])
    expect(cdTargets('cd $HOME/p && make', '/w/a', '/h')).toBeNull()
    expect(cdTargets('cd - && make', '/w/a', '/h')).toBeNull()
    expect(cdTargets('cd && make', '/w/a', '/h')).toBeNull()
  })

  test('a run in the home folder (picked for this run) reaches a folder synced from another project under home: asked, no Always, the line names it', async () => {
    const { t, flags } = setup({ home: true })
    flags.set(join(HOME, 'Trina-test-synced-elsewhere'), ['src/scene.js'])
    const r = await clickRun(t, 'make build', (ask) => {
      expect(ask.home).toBe(true)
      expect(ask.why).toBe('pulled')
      expect(ask.offer).toEqual([])
      expect(ask.pulled).toEqual(['src/scene.js'])
    })
    expect(r.terminal?.outcome).toBe('ran')
    expect(r.terminal?.rule).toBeUndefined()
    // run in a folder above the flagged one: the click does not clear it (H2)
    expect(flags.get(join(HOME, 'Trina-test-synced-elsewhere'))).not.toBeNull()
    // the home folder was for that run only: never linked, so the next run asks for a folder again
    expect(t.folder().path).toBeNull()
  })

  test('an unrelated flagged folder does not reach a run; a cd into it does, and so does a cd that cannot be told', async () => {
    const { t, flags } = setup()
    const elsewhere = temp()
    flags.set(elsewhere, ['run.sh'])
    // no question: the rule covers it and the flag is elsewhere
    const plain = await t.aiCall('team', 'A', runCall('make build'))
    expect(plain.terminal?.rule).toBe('make *')
    for (const line of [`cd ${elsewhere} && make build`, 'cd $SOMEWHERE && make build']) {
      const r = await clickRun(t, line, (ask) => expect(ask.pulled).toEqual(['run.sh']))
      expect(r.terminal?.outcome).toBe('ran')
    }
  })
})

describe('what clears a flag (H2)', () => {
  test('a click on a run that is asked anyway clears nothing; a click on a run a rule would allow, in the folder, clears it', async () => {
    const { t, work, flags } = setup()
    flags.set(work, ['*'])
    // not covered by any rule: asked for its own sake; the click says nothing about the team's code
    await clickRun(t, 'npm run build', (ask) => expect(ask.pulled).toEqual(['*']))
    expect(flags.get(work)).not.toBeNull()
    // covered by `make *`, asked only because of the flag, started in the flagged folder: cleared
    await clickRun(t, 'make build', (ask) => expect(ask.why).toBe('pulled'))
    expect(flags.get(work)).toBeNull()
    // and the next covered run goes with no question
    const again = await t.aiCall('team', 'A', runCall('make build'))
    expect(again.terminal?.rule).toBe('make *')
  })

  test('never while code is held for the folder', async () => {
    const { t, work, flags } = setup()
    flags.set(work, ['src/held.js'])
    flags.setHeld(work, 'team/A/p1', true)
    await clickRun(t, 'make build', (ask) => expect(ask.why).toBe('pulled'))
    expect(flags.get(work)).not.toBeNull()
  })
})

describe('the check and the typing (M4)', () => {
  test('from the check until the line is typed, a receive into the reached folders holds its code', async () => {
    const { t, work, flags } = setup()
    flags.set(work, ['*'])
    const under = join(work, 'sub')
    const elsewhere = temp()
    expect(await runningIn(t, under)).toBe(false)
    await clickRun(t, 'make build', async () => {
      // the question is on the run card: the run is between its check and its typing
      expect(await runningIn(t, under)).toBe(true)
      expect(await runningIn(t, work)).toBe(true)
      expect(await runningIn(t, elsewhere)).toBe(false)
    })
    expect(await runningIn(t, under)).toBe(false)
  })
})
