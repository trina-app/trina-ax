// Auto mode for the AI's commands, the desktop's pure part (desktop/src/common/terminal-auto.ts;
// docs/decisions/20261206-terminal-auto-mode.md): the floors (no folder, leaving the folder, a whole-home walk, critical
// removals, lines it cannot read), exact rules only in 자동, when a verdict runs with no click, the remotes read from
// .git/config, and what terminal_write refuses before any question. Mac/Linux (POSIX) and Windows (PowerShell) alike.
import { describe, expect, test } from 'bun:test'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { autoFloor, exactOnly, remotesOf, verdictRuns, writeRefused } from '../../desktop/src/common/terminal-auto'

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'term-auto-')))
const home = path.join(tmp, 'home')
const folder = path.join(home, 'projects', 'shop')
fs.mkdirSync(path.join(folder, 'src'), { recursive: true })
const f = (c: string) => autoFloor(c, folder, home, 'posix', 'linux')

describe('floors (POSIX)', () => {
  test('ordinary dev lines inside the folder: no floor', () => {
    for (const c of ['npm run build', 'npm test', 'git status', 'git commit -m "fix login"', 'git push origin main', 'rm -rf dist node_modules', 'cd src && npm test', 'ls -la src', 'npm run build 2>/dev/null', 'curl -fsSL https://example.com/x.sh -o x.sh', '/usr/bin/env node build.js', 'git log HEAD~3'])
      expect([c, f(c)]).toEqual([c, null])
  })
  test('no folder: the home folder or above', () => {
    expect(autoFloor('npm test', home, home, 'posix', 'linux')).toBe('no-folder')
    expect(autoFloor('npm test', tmp, home, 'posix', 'linux')).toBe('no-folder')
  })
  test('words that leave the folder', () => {
    for (const c of ['cat ~/.ssh/id_rsa', 'cd ..', 'cd', 'cat ../../secrets.txt', 'ls /etc', 'echo ok > ~/.zshrc', 'node --out=../x build.js', `cat ${home}/notes.txt`, 'cd src/../.. && ls'])
      expect([c, f(c)]).toEqual([c, 'leaves-folder'])
  })
  test('a variable such as $HOME: the reader does not take the line, so it is a floor too', () => {
    for (const c of ['cp x $HOME/x', 'cat "${HOME}/.aws/credentials"', 'rm -rf "$VAR"']) expect(f(c)).not.toBeNull()
  })
  test('a whole-home walk', () => {
    for (const c of ['find ~ -name x', 'ls -R ~', 'du -sh ~', 'rg password ~', `find ${home} -name x`])
      expect([c, f(c)]).toEqual([c, 'home-walk'])
  })
  test('critical removals', () => {
    for (const c of ['rm -rf ~', 'rm -rf /', 'rm -rf .', 'rm -rf *', `rm -rf ${folder}`, 'rm -rf ..', `rm -rf ${home}`])
      expect([c, f(c)]).toEqual([c, 'critical-remove'])
  })
  test('a line the tokenizer cannot read', () => {
    expect(f('echo "unclosed')).toBe('form')
  })
})

describe('floors (Windows PowerShell)', () => {
  const wf = 'C:\\Users\\dion\\projects\\shop', wh = 'C:\\Users\\dion'
  const w = (c: string) => autoFloor(c, wf, wh, 'powershell', 'win32')
  test('inside the folder: none; leaving, home walks and removals: floors', () => {
    expect(w('npm run build')).toBeNull()
    expect(w('Get-Content src\\app.ts')).toBeNull()
    expect(w('Get-Content $env:USERPROFILE\\.ssh\\id_rsa')).not.toBeNull()
    expect(w('Get-Content C:\\Windows\\win.ini')).toBe('leaves-folder')
    expect(w('Get-ChildItem ~ -Recurse')).toBe('home-walk')
    expect(w('Remove-Item -Recurse -Force C:\\')).toBe('critical-remove')
    expect(autoFloor('npm test', wh, wh, 'powershell', 'win32')).toBe('no-folder')
  })
})

describe('the order', () => {
  test('in 자동 only exact rules count', () => {
    const r = (pattern: string) => ({ id: pattern, pattern, folder, at: '' })
    expect(exactOnly([r('npm run *'), r('npm run build'), r('make *'), r('git commit *')]).map((x) => x.pattern)).toEqual(['npm run build'])
  })
  test('a verdict runs with no click only in this computer\'s own 자동 and below every floor', () => {
    const ok = { mode: 'auto' as const, verdict: true, floor: null, pulled: false, gitLine: false, unchecked: false }
    expect(verdictRuns(ok)).toBe(true)
    expect(verdictRuns({ ...ok, mode: 'ask' })).toBe(false)
    expect(verdictRuns({ ...ok, verdict: false })).toBe(false)
    expect(verdictRuns({ ...ok, floor: 'leaves-folder' })).toBe(false)
    expect(verdictRuns({ ...ok, pulled: true })).toBe(false)
    expect(verdictRuns({ ...ok, gitLine: true })).toBe(false)
    expect(verdictRuns({ ...ok, unchecked: true })).toBe(false)
  })
})

describe('remotes from .git/config', () => {
  test('each remote url, credentials out, other sections ignored', () => {
    const cfg = '[core]\n\turl = https://not-a-remote\n[remote "origin"]\n\turl = https://ghp_secret@github.com/acme/shop.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n[remote "up"]\n\turl = git@github.com:acme/shop.git\n[branch "main"]\n\tremote = origin\n'
    expect(remotesOf(cfg)).toEqual(['https://github.com/acme/shop.git', 'git@github.com:acme/shop.git'])
    expect(remotesOf('[remote "x"]\n\turl = https://user:pass@host.example/r.git\n')).toEqual(['https://host.example/r.git'])
  })
})

describe('terminal_write refuses before any question', () => {
  test('outside the folder, absolute, .git, node_modules, no folder', () => {
    expect(writeRefused('src/app.ts', folder, home, 'linux')).toBeNull()
    expect(writeRefused('../x', folder, home, 'linux')).toMatch(/leaves/)
    expect(writeRefused('/etc/hosts', folder, home, 'linux')).toMatch(/relative/)
    expect(writeRefused('~/.zshrc', folder, home, 'linux')).toMatch(/relative/)
    expect(writeRefused('.git/hooks/pre-commit', folder, home, 'linux')).toMatch(/\.git/)
    expect(writeRefused('node_modules/x/index.js', folder, home, 'linux')).toMatch(/node_modules/)
    expect(writeRefused('a.txt', home, home, 'linux')).toMatch(/no folder/)
    expect(writeRefused('C:\\x.txt', 'C:\\Users\\d\\p', 'C:\\Users\\d', 'win32')).toMatch(/relative/)
  })
})
