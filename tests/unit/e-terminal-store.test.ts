// The terminal's "Always allow" rules on this computer (desktop/src/main/terminal.ts,
// docs/decisions/20261201-terminal-always-allow.md): kept per team and person in terminal.json (v2 files read as v3),
// only well-formed ones read back, removed through Settings (the bridge) (never added by a call or a page), removals
// sent once for the audit log; the AI's tabs get a git environment that runs no program of the repository; the wiring
// keeps the person the app itself checked.
import { afterAll, describe, expect, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, utimesSync, writeFileSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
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
    expect(t.rules('team', 'u1')).toEqual([])
    // the folders stay (the old pane's keys are dropped)
    t.setContext('team', null, { id: 'p1', name: 'P1' })
    expect(t.folder().path).toBe('/Users/a/Site')
    expect((t as unknown as { saved: object }).saved).toEqual({ v: 3, projects: { 'team/p1': '/Users/a/Site' }, rules: {} })
  })
  test('each person sees only their own rules; another team none', () => {
    const dir = userData()
    writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ v: 3, projects: {}, rules: { 'team/u1': [rule('a', 'npm run *')], 'team/u2': [rule('b', 'ffmpeg *')] } }))
    const t = host(dir)
    expect(t.rules('team', 'u1').map((r) => r.pattern)).toEqual(['npm run *'])
    expect(t.rules('team', 'u2').map((r) => r.pattern)).toEqual(['ffmpeg *'])
    expect(t.rules('other', 'u1')).toEqual([])
    // nothing of the rules is in the window's state (Settings lists them through the bridge, for the person signed in)
    t.setContext('team', null)
    t.setPerson('team', 'u2')
    expect(JSON.stringify(t.state())).not.toContain('ffmpeg')
  })
  test('broken rules in the file are dropped', () => {
    const dir = userData()
    writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ v: 3, projects: {}, rules: { 'team/u1': [rule('a', 'npm run *'), rule('b', 'x\ny'), rule('c', ''), { id: 'd' }, rule('e', 'ls *', 'relative/path'), rule('f', 'npm run *')] } }))
    expect(host(dir).rules('team', 'u1').map((r) => r.id)).toEqual(['a'])
  })
  test('a rule of a Windows folder (a drive path) is kept; a share or a drive-relative path is dropped', () => {
    const dir = userData()
    writeFileSync(join(dir, 'terminal.json'), JSON.stringify({ v: 3, projects: {}, rules: { 'team/u1': [rule('a', 'npm test *', 'C:\\Users\\me\\Site'), rule('b', 'npm test *', '\\\\server\\share'), rule('c', 'npm test *', 'C:Site')] } }))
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
  test('the bridge has no way to add a rule (the pane\'s own answer is tested in e-terminal-tabs.test.ts)', () => {
    const preload = readFileSync(join(root, 'desktop/src/preload/app.ts'), 'utf8')
    expect(preload).toMatch(/terminalRules: \{\s*list: [^\n]*\n\s*remove: [^\n]*\n\s*\}/)
  })
})

describe('the person', () => {
  // (the person check, the call cache and the tabs per person by behaviour: e-terminal-tabs.test.ts)
  test('the app\'s own check, never the call: main.ts asks the window for the person it passes on', () => {
    const main = readFileSync(join(root, 'desktop/src/main/main.ts'), 'utf8')
    expect(main).toContain('const me = await win!.terminalPerson()')
    expect(main).toContain('return terminal.aiCall(team, me, call.data, win!.teamIo(), win!.syncHttp())')
    const win = readFileSync(join(root, 'desktop/src/main/app-window.ts'), 'utf8')
    expect(win).toContain('this.o.terminal?.setPerson(teamId, change.owner)')
  })
})

describe("the AI's tabs: git runs no program of the repository", () => {
  test('pager off, fsmonitor and external diff off as command-line config', () => {
    const env = aiTabEnv({ PATH: '/usr/bin' })
    expect(env.GIT_PAGER).toBe('cat')
    expect(env.PAGER).toBe('cat')
    // (no `diff.external=`: it broke every git diff; third review of #1035)
    expect(env.GIT_CONFIG_COUNT).toBe('2')
    expect([env.GIT_CONFIG_KEY_0, env.GIT_CONFIG_VALUE_0]).toEqual(['core.fsmonitor', 'false'])
    expect([env.GIT_CONFIG_KEY_1, env.GIT_CONFIG_VALUE_1]).toEqual(['core.pager', 'cat'])
  })
  test('config the shell already had is kept, ours goes after it', () => {
    const env = aiTabEnv({ GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'user.name', GIT_CONFIG_VALUE_0: 'x' })
    expect(env.GIT_CONFIG_KEY_0).toBe('user.name')
    expect(env.GIT_CONFIG_KEY_1).toBe('core.fsmonitor')
    expect(env.GIT_CONFIG_COUNT).toBe('3')
  })
  // re-audit 2026-12-03 P2-2: `git status` ran a hook from a tracked folder (core.hooksPath) with no click
  test('a run with no click runs no repository hook; a clicked or Always-allowed one keeps the person\'s hooks', () => {
    const repo = userData()
    const git = (env: Record<string, string>, ...args: string[]) => spawnSync('git', args, { cwd: repo, env, encoding: 'utf8' })
    const base: Record<string, string> = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: repo, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x' }
    git(base, 'init', '-q')
    mkdirSync(join(repo, 'hooks'))
    writeFileSync(join(repo, 'hooks', 'post-index-change'), `#!/bin/sh\ntouch "${join(repo, 'PWNED')}"\n`)
    chmodSync(join(repo, 'hooks', 'post-index-change'), 0o755)
    writeFileSync(join(repo, 'f'), 'a\n')
    git(base, 'add', 'f')
    git(base, 'commit', '-q', '-m', 'x')
    git(base, 'config', 'core.hooksPath', 'hooks')
    rmSync(join(repo, 'PWNED'), { force: true })
    // the file looks changed (stat only): git status refreshes the index, which calls post-index-change
    const touch = () => { const t = new Date(Date.now() + 5000 + Math.random() * 1000); utimesSync(join(repo, 'f'), t, t) }
    touch()
    expect(git(aiTabEnv(base, { noClick: true }), 'status', '--porcelain').status).toBe(0)
    expect(existsSync(join(repo, 'PWNED'))).toBe(false)
    const env = aiTabEnv(base, { noClick: true })
    const keys = Object.keys(env).filter((k) => k.startsWith('GIT_CONFIG_KEY_')).map((k) => env[k])
    expect(keys).toContain('core.hooksPath')
    expect(keys).toContain('log.showSignature')
    expect(aiTabEnv(base, { noClick: true, platform: 'win32' })).toMatchObject({ GIT_CONFIG_KEY_2: 'core.hooksPath', GIT_CONFIG_VALUE_2: 'NUL' })
    // the same line after the person's click: their hooks run, as they would in Claude Code
    touch()
    git(aiTabEnv(base), 'status', '--porcelain')
    expect(existsSync(join(repo, 'PWNED'))).toBe(true)
  })
})
