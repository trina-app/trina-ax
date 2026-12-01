// The terminal's "Always allow" rules on this computer (desktop/src/main/terminal.ts,
// docs/decisions/20261201-terminal-always-allow.md): kept per team and person in terminal.json (v2 files read as v3),
// only well-formed ones read back, removed through the pane or the bridge (never added by a call or a page), removals
// sent once for the audit log; the AI's tabs get a git environment that runs no program of the repository; the wiring
// keeps the person the app itself checked.
import { afterAll, describe, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { aiTabEnv, TerminalHost } from '../../desktop/src/main/terminal'

const root = join(import.meta.dir, '../..')
const dirs: string[] = []
const userData = () => {
  const d = realpathSync(mkdtempSync(join(tmpdir(), 'term-store-')))
  dirs.push(d)
  return d
}
afterAll(() => {
  for (const d of dirs) if (d.startsWith(realpathSync(tmpdir()))) rmSync(d, { recursive: true, force: true })
})
const host = (dir: string) => new TerminalHost({ userData: dir, helper: null, program: 'test', version: '0', send: () => {} })
const rule = (id: string, pattern: string, folder = '/Users/a/Site') => ({ id, pattern, folder, at: '2026-12-01T00:00:00Z' })

describe('rules on this computer, per team and person', () => {
  test('a version 2 file is read as version 3 with no rules; its folders stay', () => {
    const dir = userData()
    writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ v: 2, projects: { 'team/p1': '/Users/a/Site' }, open: true }))
    const t = host(dir)
    expect(t.rules('team', 'u1')).toEqual([])
    t.setPerson('team', 'u1')
    expect(t.state().rules).toEqual([])
  })
  test('each person sees only their own rules; another team none', () => {
    const dir = userData()
    writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ v: 3, projects: {}, rules: { 'team/u1': [rule('a', 'npm run *')], 'team/u2': [rule('b', 'ffmpeg *')] } }))
    const t = host(dir)
    expect(t.rules('team', 'u1').map((r) => r.pattern)).toEqual(['npm run *'])
    expect(t.rules('team', 'u2').map((r) => r.pattern)).toEqual(['ffmpeg *'])
    expect(t.rules('other', 'u1')).toEqual([])
    // the pane lists the signed-in person's of the team it shows
    t.setContext('team', null)
    t.setPerson('team', 'u2')
    expect(t.state().rules.map((r) => r.pattern)).toEqual(['ffmpeg *'])
    t.setPerson('team', null)
    expect(t.state().rules).toEqual([])
  })
  test('broken rules in the file are dropped', () => {
    const dir = userData()
    writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ v: 3, projects: {}, rules: { 'team/u1': [rule('a', 'npm run *'), rule('b', 'x\ny'), rule('c', ''), { id: 'd' }, rule('e', 'ls *', 'relative/path'), rule('f', 'npm run *')] } }))
    expect(host(dir).rules('team', 'u1').map((r) => r.id)).toEqual(['a'])
  })
  test('remove: only that person\'s rule, kept on disk', () => {
    const dir = userData()
    writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ v: 3, projects: {}, rules: { 'team/u1': [rule('a', 'npm run *'), rule('b', 'git commit *')], 'team/u2': [rule('c', 'ffmpeg *')] } }))
    const t = host(dir)
    expect(t.removeRule('team', 'u2', 'a')).toBe(false)
    expect(t.removeRule('team', 'u1', 'a')).toBe(true)
    expect(t.rules('team', 'u1').map((r) => r.id)).toEqual(['b'])
    const saved = JSON.parse(readFileSync(join(dir, 'terminal.json'), 'utf8'))
    expect(saved.v).toBe(3)
    expect(saved.rules['team/u1'].map((r: { id: string }) => r.id)).toEqual(['b'])
    expect(saved.rules['team/u2'].map((r: { id: string }) => r.id)).toEqual(['c'])
  })
  test('there is no way to add a rule but the pane\'s own answer', () => {
    const src = readFileSync(join(root, 'desktop/src/main/terminal.ts'), 'utf8')
    // addRules is private and called once: after the person pressed Always allow on the bar
    expect(src.match(/this\.addRules\(/g)?.length).toBe(1)
    expect(src).toContain('if (ask.always) added = this.addRules(team, me, offer, folder)')
    expect(src).toMatch(/private addRules\(/)
    // the press is taken only when the rules it carries are the ones offered, and not within a second of the question
    expect(src).toContain('always.some((x, i) => x !== a.offer[i])')
    expect(src).toContain('Date.now() - a.shownAt < ASK_SETTLE_MS')
    const preload = readFileSync(join(root, 'desktop/src/preload/app.ts'), 'utf8')
    expect(preload).toMatch(/terminalRules: \{\s*list: [^\n]*\n\s*remove: [^\n]*\n\s*\}/)
  })
})

describe('the person', () => {
  test('the app\'s own check, never the call: main.ts asks the window, the call\'s user must match', () => {
    const main = readFileSync(join(root, 'desktop/src/main/main.ts'), 'utf8')
    expect(main).toContain('const me = await win!.terminalPerson()')
    expect(main).toContain('return terminal.aiCall(team, me, call.data, win!.teamIo())')
    const src = readFileSync(join(root, 'desktop/src/main/terminal.ts'), 'utf8')
    expect(src).toContain("if (call.user !== undefined && call.user !== me) return result('Not done: this computer is signed in as another person.', false, 'refused')")
    // the done cache: per team and person
    expect(src).toContain('const once = `${team}/${me}/${call.callId}`')
    const win = readFileSync(join(root, 'desktop/src/main/app-window.ts'), 'utf8')
    expect(win).toContain('this.o.terminal?.setPerson(teamId, change.owner)')
  })
})

describe("the AI's tabs: git runs no program of the repository", () => {
  test('pager off, fsmonitor and external diff off as command-line config', () => {
    const env = aiTabEnv({ PATH: '/usr/bin' })
    expect(env.GIT_PAGER).toBe('cat')
    expect(env.PAGER).toBe('cat')
    expect(env.GIT_CONFIG_COUNT).toBe('3')
    expect([env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0]).toEqual(['core.fsmonitor', 'false'])
    expect([env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_VALUE_1]).toEqual(['core.pager', 'cat'])
    expect([env.GIT_CONFIG_KEY_2, env.GIT_CONFIG_VALUE_2]).toEqual(['diff.external', ''])
  })
  test('config the shell already had is kept, ours goes after it', () => {
    const env = aiTabEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'x' })
    expect(env.GIT_CONFIG_KEY_0).toBe('user.name')
    expect(env.GIT_CONFIG_KEY_1).toBe('core.fsmonitor')
    expect(env.GIT_CONFIG_COUNT).toBe('4')
  })
})
