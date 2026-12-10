// Folder sync, GitHub mode on the computer (docs/decisions/20261205-folder-sync-github.md): the clone line, the line
// that pulls and then runs, the commit-only line, reading the folder's commit from .git files (loose refs, packed-refs,
// a worktree's gitdir file, reftable, submodules, the reflog), and the received-code flag (desktop/src/main/sync/github.ts).
// Real git makes the repositories here; the code under test never runs git.
import { afterAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { cloneLine, commitOnly, movesCode, pullsThenRuns } from '../../desktop/src/common/github-mode'
import { folderEmpty, GitHubFolders, lastHeadLog, looseCommitParents, readGitHead, readModuleHeads } from '../../desktop/src/main/sync/github'
import { FlagStore } from '../../desktop/src/main/sync/flags'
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
    // a cold PowerShell start on a CI runner takes more than bun's 5 s default (queue runs of #1131, #1134, #1137)
  }, 30_000)
})

describe('lines in a GitHub-mode folder', () => {
  test('H1 and M6: a line that brings commits or their files in, anywhere in it, whatever options come first', () => {
    for (const l of [
      'git pull', 'git checkout main -- src/a.js', 'git restore --source=HEAD~3 src', 'git switch feature', 'git merge --squash x', 'git merge --no-commit x',
      'git cherry-pick -n abc', 'git stash pop', 'git stash apply', 'git apply p.diff', 'git am < p.mbox', 'git reset --hard x', 'git fetch && git merge FETCH_HEAD',
      'git submodule update --init', 'git lfs pull', 'git rebase main',
      // global options and their values before the subcommand (M6)
      'git -C . pull', 'git -c core.hooksPath=x checkout main', 'git --git-dir .git --work-tree . merge x', 'git --git-dir=.git pull', 'git --namespace n pull', 'git --exec-path=/x pull', 'git -C a -c b=c stash pop',
      // gh and hub (M6)
      'gh pr checkout 12', 'gh -R acme/web pr checkout 12', 'gh repo sync', 'gh repo clone acme/web .', 'hub pull', 'hub sync', 'hub pr checkout 3',
      // inside another command, or after other parts
      'npm test && git pull', 'sh -c "git pull"', 'bash -lc \'git checkout x -- y\'', 'xargs git checkout', '/usr/bin/git pull', 'echo $(git pull)',
    ]) expect(movesCode(l), l).toBe(true)
    for (const l of ['git status', 'git log --grep merge', 'git commit -m "fix merge"', 'git fetch', 'git stash', 'git -C x status', 'gh pr list', 'gh pr view 3', 'npm test', 'echo pull']) expect(movesCode(l), l).toBe(false)
  })

  test('a line that brings in commits and then runs something is never covered by a rule', () => {
    for (const l of ['git pull && npm run build', 'git pull origin main; bun test', 'git checkout feature && make', 'git merge x && node index.js', 'git stash pop && npm start', 'git reset --hard origin/main && ./run.sh', 'git pull | tee log && npm i', 'git -C . pull && npm i', 'gh pr checkout 3 && npm test', 'git -c a=b merge x && make']) expect(pullsThenRuns(l)).toBe(true)
    for (const l of ['git pull', 'git pull && git status', 'npm run build && git pull', 'git fetch && npm test', 'npm test', 'git log && npm test']) expect(pullsThenRuns(l)).toBe(false)
  })

  test('a commit-only line: plain git add and commit, nothing else', () => {
    for (const l of ['git commit -m wip', 'git add -A && git commit -m "x y"', 'git status && git add . && git commit -m a']) expect(commitOnly(l)).toBe(true)
    for (const l of ['git add .', 'git commit -m x && npm test', 'git pull && git commit -m x', 'X=1 git commit -m x', 'nohup git commit -m x', 'sh -c "git commit"', 'git commit -m x; git checkout main', 'git -C ../other commit -m x', 'git -c core.hooksPath=x commit -m x', 'hub commit -m x']) expect(commitOnly(l)).toBe(false)
  })

  test('the words: in every language, plain words (GitHub by name, never git, commit or hook: QA 2026-12-06), no mode question', () => {
    for (const [lang, table] of Object.entries(STRINGS)) {
      const t = table as Record<string, string>
      expect(t['github.pulled'], lang).toContain('GitHub')
      expect(t['github.pulled'], lang).not.toContain('husky')
      for (const k of ['github.replaceNote', 'github.usesOther', 'github.pulled', 'github.whyLine', 'github.whyPulled']) expect(`${lang} ${k} ${t[k]}`).not.toMatch(/\b(git|commits?|hooks?)\b|커밋|훅|コミット|フック|提交|钩子/i)
      for (const k of ['github.switchLink', 'github.replaceNote', 'github.readerWaits', 'github.askLinker', 'github.askEditor', 'github.pickAsk', 'github.uses', 'github.usesOther', 'github.cloneHint', 'github.whyLine', 'github.whyPulled']) expect(t[k], `${lang} ${k}`).toBeTruthy()
      expect(t['github.askLinker'], lang).toContain('{name}')
      // the mode question is gone: Trina's sync is the default
      for (const k of ['github.modeAsk', 'github.modeNote', 'github.keepTeam', 'github.useGitHub']) expect(t[k], `${lang} ${k}`).toBeUndefined()
    }
    expect(STRINGS.ko['github.switchLink']).toBe('개발자라면 GitHub 저장소로 바꿀 수 있어요')
    expect(STRINGS.en['github.switchLink']).toBe('Developers can use a GitHub repository instead')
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
  const info = (repo: string, mine: boolean) => ({ id: repo, repo, mine, linker: null })

  test('an empty folder: no flag; the clone into it sets the flag; an answered run clears it', () => {
    const s = store()
    const d = dir()
    expect(s.observe(KEY, d, info('acme/web', true))).toMatchObject({ flag: false, head: 'none', mine: true })
    git(d, 'init', '-q')
    commit(d, 'package.json', '{}')
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
    // still set after a restart (on disk)
    expect(new GitHubFolders(s.dir).read(KEY, d)?.flag).toBe(true)
    s.flags.clear(d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(false)
  })

  test('the first look at a folder that holds commits sets it; any move of the commit sets it again (a pull, a checkout)', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    const c1 = commit(d, 'a.js', '1')
    expect(s.observe(KEY, d, info('acme/web', false)).flag).toBe(true)
    s.flags.clear(d)
    expect(s.observe(KEY, d, info('acme/web', false)).flag).toBe(false)
    // a teammate's commit arrives (here: made, as a pull would leave it); the author is never trusted
    commit(d, 'a.js', '2')
    expect(s.observe(KEY, d, info('acme/web', false)).flag).toBe(true)
    s.flags.clear(d)
    git(d, 'checkout', '-q', '--detach', c1)
    expect(s.observe(KEY, d, info('acme/web', false)).flag).toBe(true)
  })

  test('the AI\'s own commit-only run: its new commit on top is taken as the folder\'s own; anything else is not', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    const c1 = commit(d, 'a.js', '1')
    s.observe(KEY, d, info('acme/web', true))
    s.flags.clear(d)
    s.ownRunStart(KEY, d)
    commit(d, 'a.js', 'mine')
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(false)
    // two commits during the run (a pull came in too): not a single commit on top, so the flag is set
    s.ownRunStart(KEY, d)
    commit(d, 'a.js', 'x')
    commit(d, 'a.js', 'y')
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
    s.flags.clear(d)
    // a commit that is not on top of the commit before the run (a reset, then a commit)
    s.ownRunStart(KEY, d)
    git(d, 'reset', '-q', '--hard', c1)
    commit(d, 'b.js', 'z')
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
  })

  test('another repository for the project starts again: its commits are someone else\'s', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    commit(d, 'a.js', '1')
    s.observe(KEY, d, info('acme/web', true))
    s.flags.clear(d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(false)
    expect(s.observe(KEY, d, info('acme/other', true))).toMatchObject({ flag: true, repo: 'acme/other' })
  })

  test('H1: a run that brings files in without moving HEAD sets the flag (flagNow), and it stays until answered', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    const c1 = commit(d, 'a.js', '1')
    commit(d, 'a.js', '2')
    s.observe(KEY, d, info('acme/web', true))
    s.flags.clear(d)
    // `git checkout <old> -- a.js` writes old code and leaves HEAD where it was
    git(d, 'checkout', c1, '--', 'a.js')
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(false)
    s.flagNow(KEY, d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
  })

  test('H1: a submodule moved by `submodule update` (.git/modules/*/HEAD) sets the flag although HEAD stays', () => {
    const lib = dir()
    git(lib, 'init', '-q')
    const l1 = commit(lib, 'lib.js', '1')
    const l2 = commit(lib, 'lib.js', '2')
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    commit(d, 'a.js', '1')
    git(d, '-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', lib, 'lib')
    git(d, 'commit', '-q', '-m', 'lib')
    expect(readModuleHeads(d)).toBe(`lib=${l2}`)
    s.observe(KEY, d, info('acme/web', true))
    s.flags.clear(d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(false)
    git(path.join(d, 'lib'), 'checkout', '-q', l1)
    expect(readModuleHeads(d)).toBe(`lib=${l1}`)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
  })

  test('M5: a reftable repository, or a HEAD of refs/heads/.invalid, is unknown and flagged at every look', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q', '--ref-format=reftable')
    commit(d, 'a.js', '1')
    expect(readGitHead(d)).toBe('unknown')
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
    s.flags.clear(d)
    // never compared with the last look: unknown again is received code again
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
    s.flags.clear(d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
    // the same, written by hand: the config line alone, or the placeholder HEAD alone
    const e = dir()
    git(e, 'init', '-q')
    commit(e, 'a.js', '1')
    fs.writeFileSync(path.join(e, '.git', 'HEAD'), 'ref: refs/heads/.invalid\n')
    expect(readGitHead(e)).toBe('unknown')
    const f = dir()
    git(f, 'init', '-q')
    commit(f, 'a.js', '1')
    fs.appendFileSync(path.join(f, '.git', 'config'), '[extensions]\n\trefStorage = reftable\n')
    expect(readGitHead(f)).toBe('unknown')
  })

  test('L11: the own-commit exception needs HEAD\'s last reflog entry to be a commit made during the run', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    const c1 = commit(d, 'a.js', '1')
    s.observe(KEY, d, info('acme/web', true))
    s.flags.clear(d)
    // a commit made before the run started (its reflog time is outside the run): not the run's own
    const early = commit(d, 'a.js', 'early')
    git(d, 'reset', '-q', '--soft', c1)
    expect(lastHeadLog(d)).toMatchObject({ from: early, to: c1 })
    s.ownRunStart(KEY, d)
    commit(d, 'a.js', 'mine')
    expect(lastHeadLog(d)?.message.startsWith('commit: ')).toBe(true)
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(false)
    // a new commit on top that HEAD reached by another way (update-ref -m, as a fetch-and-move could): not own
    const top = readGitHead(d) as string
    const tree = git(d, 'rev-parse', 'HEAD^{tree}')
    const forged = git(d, 'commit-tree', tree, '-p', top, '-m', 'from elsewhere')
    s.ownRunStart(KEY, d)
    git(d, 'update-ref', '-m', 'pull: fast-forward', 'refs/heads/main', forged)
    expect(looseCommitParents(d, forged)).toEqual([top])
    s.ownRunDone(KEY, d)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
    s.flags.clear(d)
    // the run window: a commit whose reflog time is far after the run's end is not taken
    s.ownRunStart(KEY, d)
    commit(d, 'a.js', 'late')
    s.ownRunDone(KEY, d, Date.now() - 60_000)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
  })

  test('the state is keyed by the folder\'s real path; forget drops it (an admin reset the project)', () => {
    const s = store()
    const d = dir()
    const link = path.join(tmp, `link${++n}`)
    fs.symlinkSync(d, link)
    s.observe(KEY, link, info('acme/web', true))
    expect(s.read(KEY, d)?.root).toBe(d)
    s.flagNow(KEY, link)
    expect(s.read(KEY, d)?.flag).toBe(true)
    s.forget(KEY, d)
    expect(s.read(KEY, link)).toBeNull()
  })

  test('the flag is the folder sync\'s own (flags.ts, by real path): a store shared with the sync sees it, and it never clears while the sync holds files', () => {
    const flags = new FlagStore(path.join(tmp, `flags${++n}.json`))
    const s = new GitHubFolders(path.join(tmp, `store${++n}`), flags)
    const d = dir()
    git(d, 'init', '-q')
    commit(d, 'a.js', '1')
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(true)
    expect(flags.get(d)?.files).toEqual(['*'])
    // the state file keeps no flag of its own
    expect(fs.readdirSync(s.dir).map((f) => fs.readFileSync(path.join(s.dir, f), 'utf8')).some((t) => t.includes('"flag"'))).toBe(false)
    flags.setHeld(d, 'team/alice/other', true)
    expect(flags.clear(d)).toBe(false)
    expect(s.read(KEY, d)?.flag).toBe(true)
    flags.setHeld(d, 'team/alice/other', false)
    expect(flags.clear(d)).toBe(true)
    expect(s.read(KEY, d)?.flag).toBe(false)
    expect(s.observe(KEY, d, info('acme/web', true)).flag).toBe(false)
  })

  test('L12: someone who did not set it keeps no name; another setting (setAt) starts again', () => {
    const s = store()
    const d = dir()
    git(d, 'init', '-q')
    commit(d, 'a.js', '1')
    expect(s.observe(KEY, d, { id: '2026-12-05T00:00:00.000Z', repo: null, mine: false, linker: 'Alice' })).toMatchObject({ repo: null, linker: 'Alice', flag: true })
    s.flags.clear(d)
    expect(s.observe(KEY, d, { id: '2026-12-05T00:00:00.000Z', repo: null, mine: false, linker: 'Alice' }).flag).toBe(false)
    expect(s.observe(KEY, d, { id: '2026-12-06T00:00:00.000Z', repo: null, mine: false, linker: 'Dave' }).flag).toBe(true)
  })
})
