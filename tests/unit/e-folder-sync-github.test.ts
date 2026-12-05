// Folder sync, GitHub mode on the computer (docs/decisions/20261205-folder-sync-github.md): the clone line, the line
// that pulls and then runs, the commit-only line, reading the folder's commit from .git files (loose refs, packed-refs,
// a worktree's gitdir file), and the received-code flag (desktop/src/main/sync/github.ts). Real git makes the
// repositories here; the code under test never runs git.
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cloneLine, commitOnly, pullsThenRuns } from '../../desktop/src/common/github-mode'
import { folderEmpty, GitHubFolders, looseCommitParents, readGitHead } from '../../desktop/src/main/sync/github'
import { STRINGS } from '../../desktop/src/common/i18n'

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'gh-mode-'))
afterAll(() => fs.rmSync(tmp, { recursive: true, force: true }))
let n = 0
const dir = () => { const d = path.join(tmp, `d${++n}`); fs.mkdirSync(d); return fs.realpathSync(d) }
const ENV = { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.com', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.com', GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', HOME: tmp }
function git(cwd: string, ...args: string[]): string {
  const r = spawnSync('git', ['-c', 'core.hooksPath=/dev/null', '-c', 'init.defaultBranch=main', '-c', 'gc.auto=0', ...args], { cwd, env: ENV, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`)
  return r.stdout.trim()
}
function commit(cwd: string, file: string, text: string): string {
  fs.writeFileSync(path.join(cwd, file), text)
  git(cwd, 'add', file)
  git(cwd, 'commit', '-q', '-m', `edit ${file}`)
  return git(cwd, 'rev-parse', 'HEAD')
}
const has = (p: string) => spawnSync('sh', ['-c', `command -v ${p}`]).status === 0

describe('the clone line', () => {
  test('GitHub names only, one quoted address, no token, the folder itself', () => {
    expect(cloneLine('acme', 'web.app')).toBe("git clone 'https://github.com/acme/web.app.git' .")
    for (const [o, r] of [['..', 'x'], ['a', '.'], ['a b', 'x'], ['a', "x'y"], ['a', 'x;id'], ['a', '$(id)'], ['a/b', 'c'], ['a', 'x`id`'], ['a', ''], ['a', 'x'.repeat(101)], ['tok@en', 'x']]) expect(cloneLine(o!, r!)).toBeNull()
  })

  test('each shell reads it as the same four words (bash, zsh, fish and PowerShell where installed)', () => {
    const line = cloneLine('Acme_1', 'my-repo.js')!
    const words = line.replace(/^git /, '')
    const want = ['clone', 'https://github.com/Acme_1/my-repo.js.git', '.']
    for (const sh of ['bash', 'zsh']) {
      if (!has(sh)) continue
      const r = spawnSync(sh, ['-c', `printf '%s\\n' ${words}`], { encoding: 'utf8' })
      expect(r.stdout.trim().split('\n')).toEqual(want)
    }
    if (has('fish')) expect(spawnSync('fish', ['-c', `printf '%s\\n' ${words}`], { encoding: 'utf8' }).stdout.trim().split('\n')).toEqual(want)
    if (has('pwsh')) expect(spawnSync('pwsh', ['-NoProfile', '-Command', `foreach ($a in @(${words.split(' ').map((w) => (w.startsWith("'") ? w : `'${w}'`)).join(',')})) { $a }`], { encoding: 'utf8' }).stdout.trim().split(/\r?\n/)).toEqual(want)
  })
})

describe('lines in a GitHub-mode folder', () => {
  test('a line that brings in commits and then runs something is never covered by a rule', () => {
    for (const l of ['git pull && npm run build', 'git pull origin main; bun test', 'git checkout feature && make', 'git merge x && node index.js', 'git stash pop && npm start', 'git reset --hard origin/main && ./run.sh', 'git pull | tee log && npm i']) expect(pullsThenRuns(l)).toBe(true)
    for (const l of ['git pull', 'git pull && git status', 'npm run build && git pull', 'git fetch && npm test', 'npm test', 'git log && npm test']) expect(pullsThenRuns(l)).toBe(false)
  })

  test('a commit-only line: plain git add and commit, nothing else', () => {
    for (const l of ['git commit -m wip', 'git add -A && git commit -m "x y"', 'git status && git add . && git commit -m a']) expect(commitOnly(l)).toBe(true)
    for (const l of ['git add .', 'git commit -m x && npm test', 'git pull && git commit -m x', 'X=1 git commit -m x', 'nohup git commit -m x', 'sh -c "git commit"', 'git commit -m x; git checkout main']) expect(commitOnly(l)).toBe(false)
  })

  test('the words: plain, in every language, and they name hooks such as husky', () => {
    for (const [lang, table] of Object.entries(STRINGS)) {
      const t = table as Record<string, string>
      expect(t['github.pulled'], lang).toContain('husky')
      for (const k of ['github.modeAsk', 'github.keepTeam', 'github.useGitHub', 'github.pickAsk', 'github.uses', 'github.cloneHint', 'github.whyLine']) expect(t[k], `${lang} ${k}`).toBeTruthy()
    }
  })
})

describe('the folder\'s commit, from its files', () => {
  test('no repository, an unborn one, loose refs, packed refs, a detached HEAD, a worktree', () => {
    const d = dir()
    expect(readGitHead(d)).toBe('none')
    expect(folderEmpty(d)).toBe(true)
    fs.writeFileSync(path.join(d, '.DS_Store'), '')
    expect(folderEmpty(d)).toBe(true)
    git(d, 'init', '-q')
    expect(folderEmpty(d)).toBe(false)
    expect(readGitHead(d)).toBe('unborn')
    const c1 = commit(d, 'a.txt', '1')
    expect(readGitHead(d)).toBe(c1)
    git(d, 'pack-refs', '--all')
    expect(fs.existsSync(path.join(d, '.git', 'refs', 'heads', 'main'))).toBe(false)
    expect(readGitHead(d)).toBe(c1)
    const c2 = commit(d, 'a.txt', '2')
    git(d, 'checkout', '-q', '--detach', c1)
    expect(readGitHead(d)).toBe(c1)
    git(d, 'checkout', '-q', 'main')
    expect(readGitHead(d)).toBe(c2)
    const wt = path.join(tmp, `wt${++n}`)
    git(d, 'worktree', 'add', '-q', '-b', 'side', wt)
    expect(readGitHead(fs.realpathSync(wt))).toBe(c2)
    // a HEAD that names a ref with `..`, or a link as .git: not read
    const e = dir()
    fs.mkdirSync(path.join(e, '.git'))
    fs.writeFileSync(path.join(e, '.git', 'HEAD'), 'ref: refs/../../../etc/passwd\n')
    expect(readGitHead(e)).toBe('unknown')
    const f = dir()
    fs.symlinkSync(path.join(d, '.git'), path.join(f, '.git'))
    expect(readGitHead(f)).toBe('unknown')
  })

  test('a loose commit\'s parents, checked against its own id', () => {
    const d = dir()
    git(d, 'init', '-q')
    const c1 = commit(d, 'a.txt', '1')
    const c2 = commit(d, 'a.txt', '2')
    expect(looseCommitParents(d, c1)).toEqual([])
    expect(looseCommitParents(d, c2)).toEqual([c1])
    // an object file put under another commit's name proves nothing
    const objects = path.join(d, '.git', 'objects')
    const fake = 'f'.repeat(40)
    fs.mkdirSync(path.join(objects, 'ff'), { recursive: true })
    fs.copyFileSync(path.join(objects, c2.slice(0, 2), c2.slice(2)), path.join(objects, 'ff', fake.slice(2)))
    expect(looseCommitParents(d, fake)).toBeNull()
    git(d, 'repack', '-adq')
    expect(looseCommitParents(d, c2)).toBeNull()
  })
})

describe('received code in a GitHub-mode folder (decision 12)', () => {
  const store = () => new GitHubFolders(path.join(tmp, `store${++n}`))
  const KEY = 'team/alice/project'

  test('an empty folder: no flag; the clone into it sets the flag; an answered run clears it', () => {
    const s = store()
    const d = dir()
    expect(s.observe(KEY, d, 'acme/web', true)).toMatchObject({ flag: false, head: 'none', mine: true })
    git(d, 'init', '-q')
    commit(d, 'package.json', '{}')
    expect(s.observe(KEY, d, 'acme/web', true).flag).toBe(true)
    // still set after a restart (on disk)
    expect(new GitHubFolders(s.dir).read(KEY, d)?.flag).toBe(true)
    s.answered(KEY, d)
    expect(s.observe(KEY, d, 'acme/web', true).flag).toBe(false)
  })

  test('the first look at a folder that holds commits sets it; any move of the commit sets it again (a pull, a checkout)', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    const c1 = commit(d, 'a.js', '1')
    expect(s.observe(KEY, d, 'acme/web', false).flag).toBe(true)
    s.answered(KEY, d)
    expect(s.observe(KEY, d, 'acme/web', false).flag).toBe(false)
    // a teammate's commit arrives (here: made, as a pull would leave it); the author is never trusted
    commit(d, 'a.js', '2')
    expect(s.observe(KEY, d, 'acme/web', false).flag).toBe(true)
    s.answered(KEY, d)
    git(d, 'checkout', '-q', '--detach', c1)
    expect(s.observe(KEY, d, 'acme/web', false).flag).toBe(true)
  })

  test('the AI\'s own commit-only run: its new commit on top is taken as the folder\'s own; anything else is not', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    const c1 = commit(d, 'a.js', '1')
    s.observe(KEY, d, 'acme/web', true)
    s.answered(KEY, d)
    s.ownRunStart(KEY, d)
    commit(d, 'a.js', 'mine')
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, 'acme/web', true).flag).toBe(false)
    // two commits during the run (a pull came in too): not a single commit on top, so the flag is set
    s.ownRunStart(KEY, d)
    commit(d, 'a.js', 'x')
    commit(d, 'a.js', 'y')
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, 'acme/web', true).flag).toBe(true)
    s.answered(KEY, d)
    // a commit that is not on top of the commit before the run (a reset, then a commit)
    s.ownRunStart(KEY, d)
    git(d, 'reset', '-q', '--hard', c1)
    commit(d, 'b.js', 'z')
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, 'acme/web', true).flag).toBe(true)
  })

  test('another repository for the project starts again: its commits are someone else\'s', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    commit(d, 'a.js', '1')
    s.observe(KEY, d, 'acme/web', true)
    s.answered(KEY, d)
    expect(s.observe(KEY, d, 'acme/web', true).flag).toBe(false)
    expect(s.observe(KEY, d, 'acme/other', true)).toMatchObject({ flag: true, repo: 'acme/other' })
  })
})
