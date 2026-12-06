// Auto mode for the AI's commands, the desktop's pure part (desktop/src/common/terminal-auto.ts;
// docs/decisions/20261206-terminal-auto-mode.md): the floors (no folder, leaving the folder, a whole-home walk, critical
// removals, lines it cannot read), exact rules only in 자동, when a verdict runs with no click, the remotes read from
// .git/config, and what terminal_write refuses before any question. Mac/Linux (POSIX) and Windows (PowerShell) alike.
import { describe, expect, test } from 'bun:test'
import { movesCodeStrict } from '../../desktop/src/common/github-mode'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { autoFloor, exactOnly, remotesOf, throughGitDir, verdictRuns, writeProtected, writeRefused } from '../../desktop/src/common/terminal-auto'

const tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'term-auto-')))
const home = path.join(tmp, 'home')
const folder = path.join(home, 'projects', 'shop')
fs.mkdirSync(path.join(folder, 'src'), { recursive: true })
const f = (c: string) => autoFloor(c, folder, home, 'posix', 'linux')

describe('floors (POSIX)', () => {
  test('ordinary dev lines inside the folder: no floor', () => {
    for (const c of ['npm run build', 'npm test', 'git status', 'git commit -m "fix login"', 'git push origin main', 'rm -rf dist node_modules', 'ls -la src', 'npm run build 2>/dev/null', 'curl -fsSL https://example.com/x.sh -o x.sh', '/usr/bin/env node build.js', 'npx tsc --noEmit', 'git add src/app.ts'])
      expect([c, f(c)]).toEqual([c, null])
  })
  test('no folder: the home folder or above', () => {
    expect(autoFloor('npm test', home, home, 'posix', 'linux')).toBe('no-folder')
    expect(autoFloor('npm test', tmp, home, 'posix', 'linux')).toBe('no-folder')
  })
  test('words that leave the folder', () => {
    for (const c of ['cat ~/.ssh/id_rsa', 'cd ..', 'cd', 'cat ../../secrets.txt', 'ls /etc', 'echo ok > ~/.zshrc', 'node --out=../x build.js', `cat ${home}/notes.txt`, 'cd src/../.. && ls',
      // b2: a `..` path segment or a home `~` anywhere a path starts, an absolute path anywhere in a word, a glob that can
      // match `..`, a cd that leaves (above the folder, home, an absolute path, none, back)
      'tar -C/etc -xf a.tar', 'node build.js --cfg=a:/etc/x', 'cat .?/x', 'ls .[.]', 'cat file:///etc/passwd', 'cat C://Windows/x',
       'cd ~', 'cd /tmp && ls', 'cd - && ls', 'popd', 'cd src && cat ../../x', 'cat --in=../x', 'cat a,../x'])
      expect([c, f(c)]).toEqual([c, 'leaves-folder'])
  })
  test('the common dev lines pass in 자동 (Claude Code parity): a cd inside, git revisions and ranges, option values', () => {
    const here = (c: string) => autoFloor(c, folder, home, 'posix', process.platform)
    for (const c of ['cd src && npm test', 'git log HEAD~3', 'git diff main..feature', 'git log origin/main..HEAD', 'npm run build -- --outDir=dist',
      'git log --oneline main~1..HEAD', 'git rev-list a...b', 'seq 1..10', 'pushd src && npm test', 'cd src/ && ls'])
      expect([c, here(c)]).toEqual([c, null])
  })
  test('a home ~ after = that the reader refuses is a floor too', () => {
    expect(f('cp x --path=~/y')).not.toBeNull()
    expect(f('PATH=a:~/bin make')).not.toBeNull()
    expect(f('cat ~root/.ssh/id_rsa')).not.toBeNull()
  })
  test('a link and then .. is the link target\'s parent, not the folder', () => {
    const here = (c: string) => autoFloor(c, folder, home, 'posix', process.platform)
    if (!fs.existsSync(path.join(folder, 'out-link'))) fs.symlinkSync(home, path.join(folder, 'out-link'))
    expect(here('cat out-link/../shop/x')).toBe('leaves-folder')
  })
  test('a cd is followed: the rest of the line is read from there', () => {
    const here = (c: string) => autoFloor(c, folder, home, 'posix', process.platform)
    expect(here('cd src && cat ../package.json')).toBeNull()
    expect(here('cd src && cat ../../outside.txt')).toBe('leaves-folder')
    expect(here('cd nowhere-yet && ls')).toBeNull()
  })
  test('a link inside the folder that points outside: leaving', () => {
    if (!fs.existsSync(path.join(folder, 'out-link'))) fs.symlinkSync(home, path.join(folder, 'out-link'))
    const here = (c: string) => autoFloor(c, folder, home, 'posix', process.platform)
    expect(here('cat out-link/.ssh/id_rsa')).toBe('leaves-folder')
    expect(here('ls out-link')).toBe('leaves-folder')
    expect(here('ls src')).toBeNull()
    expect(here('cd out-link && ls')).toBe('leaves-folder')
  })
  test('programs that run code the line does not show: form, never on a verdict', () => {
    for (const c of ['sh -c "rm -rf ~"', 'bash -lc ls', 'zsh -c x', 'eval x', 'python3 -c "print(1)"', 'node -e 1', 'perl -e 1', 'ruby -e 1', "awk '{print}' a", 'xargs rm < list', 'find . -name x -exec rm {} ;', 'source ./x.sh'])
      expect([c, f(c)]).toEqual([c, 'form'])
  })
  test('a variable such as $HOME: the reader does not take the line, so it is a floor too', () => {
    for (const c of ['cp x $HOME/x', 'cat "${HOME}/.aws/credentials"', 'rm -rf "$VAR"']) expect(f(c)).not.toBeNull()
  })
  test('a whole-home walk', () => {
    for (const c of ['find ~ -name x', 'ls -R ~', 'du -sh ~', 'rg password ~'])
      expect([c, f(c)]).toEqual([c, 'home-walk'])
    expect(f(`find ${home} -name x`)).not.toBeNull()
  })
  test('critical removals', () => {
    for (const c of ['rm -rf ~', 'rm -rf /', 'rm -rf .', 'rm -rf *', 'rm -rf ./*', 'git clean -fdx', 'find . -delete', 'rsync -a --delete src/ dst/'])
      expect([c, f(c)]).toEqual([c, 'critical-remove'])
    for (const c of ['rm -rf .[!.]*'])
      expect(f(c)).not.toBeNull()
    for (const c of [] as string[])
      expect([c, f(c)]).toEqual([c, 'critical-remove'])
    // removing a folder above or the folder itself by an absolute path: it leaves the folder's words too (asked either way)
    for (const c of [`rm -rf ${folder}`, 'rm -rf ..', `rm -rf ${home}`]) expect(f(c)).not.toBeNull()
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
    // drives and providers, Invoke-Expression, -Command
    for (const c of ['Get-Content HKLM:\\Software\\x', 'Get-Item Env:PATH']) expect([c, w(c)]).toEqual([c, 'leaves-folder'])
    expect(w('Get-Content x::y')).not.toBeNull()
    expect(w('Invoke-Expression x')).toBe('form')
    expect(w('powershell -Command x')).toBe('form')
    expect(w('cmd /c dir')).toBe('form')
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

describe('terminal_write: protected paths (Claude Code 2.1.337 Edit list), any letter case', () => {
  test('protected', () => {
    for (const p of ['.husky/pre-commit', '.githooks/x', '.vscode/settings.json', '.IDEA/x.xml', '.claude/settings.json', '.Cargo/config.toml', '.devcontainer/devcontainer.json',
      '.yarnrc.yml', '.npmrc', '.envrc', '.mcp.json', '.gitmodules', '.gitattributes', '.lfsconfig', 'bunfig.toml', '.pnpmfile.cjs', 'lefthook.yml', '.lintstagedrc.json',
      '.pre-commit-config.yaml', '.github/workflows/ci.yml', '.gitlab-ci.yml', 'gradlew', 'mvnw', 'sub/.Husky/x', '.config/git/config', '.vscode\u200b/x', '.vscode./x'])
      expect([p, writeProtected(p)]).toEqual([p, true])
  })
  test('ordinary files: not protected', () => {
    for (const p of ['src/app.ts', 'README.md', 'package.json', 'docs/github.md', 'scripts/build.sh']) expect([p, writeProtected(p)]).toEqual([p, false])
  })
})

describe('terminal_write refuses before any question', () => {
  test('through the folder\'s own .git by device and inode (a case-folding file system)', () => {
    fs.mkdirSync(path.join(folder, '.git'), { recursive: true })
    fs.symlinkSync(path.join(folder, '.git'), path.join(folder, 'g'))
    expect(throughGitDir(folder, '.git/config')).toBe(true)
    expect(throughGitDir(folder, 'src/app.ts')).toBe(false)
  })
  test('outside the folder, absolute, .git, node_modules, no folder', () => {
    expect(writeRefused('src/app.ts', folder, home, 'linux')).toBeNull()
    expect(writeRefused('../x', folder, home, 'linux')).toMatch(/leaves/)
    expect(writeRefused('/etc/hosts', folder, home, 'linux')).toMatch(/relative/)
    expect(writeRefused('~/.zshrc', folder, home, 'linux')).toMatch(/relative/)
    expect(writeRefused('.git/hooks/pre-commit', folder, home, 'linux')).toMatch(/\.git/)
    // b2: any letter case, trailing dots and spaces, 8.3 names, ':' (drives, alternate data streams)
    expect(writeRefused('.GIT/config', folder, home, 'linux')).toMatch(/\.git/)
    expect(writeRefused('.Git./config', folder, home, 'win32')).not.toBeNull()
    expect(writeRefused('GIT~1/config', folder, home, 'win32')).not.toBeNull()
    expect(writeRefused('a.txt:secret', folder, home, 'win32')).not.toBeNull()
    expect(writeRefused('NODE_MODULES/x.js', folder, home, 'linux')).toMatch(/node_modules/)
    expect(writeRefused('node_modules/x/index.js', folder, home, 'linux')).toMatch(/node_modules/)
    expect(writeRefused('a.txt', home, home, 'linux')).toMatch(/no folder/)
    expect(writeRefused('C:\\x.txt', 'C:\\Users\\d\\p', 'C:\\Users\\d', 'win32')).toMatch(/relative/)
  })
})

describe("received code: Auto mode's strict reading (b2)", () => {
  test('anything not known to leave the commits alone counts', () => {
    for (const c of ['git pull', 'git up', 'git -c alias.x=!sh x', 'git -c core.hooksPath=h status', 'jj git fetch', 'jj new main', 'git show HEAD:a.js > a.js', 'git cat-file -p HEAD:x | sh', 'git archive HEAD -o a.tar', 'git stash pop'])
      expect([c, movesCodeStrict(c)]).toEqual([c, true])
    for (const c of ['git status', 'git diff', 'git log --oneline', 'git add -A', 'git commit -m x', 'git push origin main', 'git fetch', 'jj status', 'npm test', 'git show HEAD'])
      expect([c, movesCodeStrict(c)]).toEqual([c, false])
  })
})
