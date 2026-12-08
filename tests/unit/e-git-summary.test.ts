// The folder panel's Git section (docs/decisions/20261208-folder-side-panel.md; desktop/src/main/git-summary.ts): the
// branch, ahead/behind and changed files of a linked folder's repository, never in the home folder, above it or in the
// apps' data, and nothing when git is too slow or the folder is no repository.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { gitEnv, gitRefused, gitSummary, parseShortstat, parseStatus, resolveGit, runsProgram, GIT_FILES_MAX } from '../../desktop/src/main/git-summary'
import { existsSync } from 'node:fs'

const hasGit = (() => { try { execFileSync('git', ['--version']); return true } catch { return false } })()
const g = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' })

let base: string
let home: string
let repo: string
let plain: string
let appData: string
beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'git-summary-')))
  home = join(base, 'home')
  repo = join(home, 'work', 'shop')
  plain = join(home, 'notes')
  appData = join(home, 'Library')
  for (const d of [repo, plain, join(appData, 'app')]) mkdirSync(d, { recursive: true })
  if (!hasGit) return
  g(repo, 'init', '-q', '-b', 'main')
  writeFileSync(join(repo, 'a.txt'), 'a\n')
  writeFileSync(join(repo, 'gone.txt'), 'x\n')
  g(repo, 'add', '.')
  g(repo, 'commit', '-q', '-m', 'first')
  g(repo, 'checkout', '-q', '-b', 'feat/panel')
  writeFileSync(join(repo, 'a.txt'), 'changed\n')
  writeFileSync(join(repo, 'new file.txt'), 'n\n')
  writeFileSync(join(repo, 'staged.txt'), 's\n')
  g(repo, 'add', 'staged.txt')
  rmSync(join(repo, 'gone.txt'))
})
afterAll(() => rmSync(base, { recursive: true, force: true }))

const opts = () => ({ home, roots: [appData], platform: 'linux' as NodeJS.Platform })

describe('git summary', () => {
  test.skipIf(!hasGit)('the branch and the changed files with their kind', async () => {
    const s = await gitSummary(repo, opts())
    expect(s).not.toBeNull()
    expect(s!.branch).toBe('feat/panel')
    expect(s!.upstream).toBe(false)
    expect(s!.changed).toBe(4)
    const kinds = Object.fromEntries(s!.files.map((f) => [f.path, f.kind]))
    expect(kinds).toEqual({ 'a.txt': 'M', 'gone.txt': 'D', 'staged.txt': 'A', 'new file.txt': '??' })
    // the Changes row: a.txt 1 line changed, staged.txt 1 added, gone.txt 1 removed (untracked files do not count)
    expect({ insertions: s!.insertions, deletions: s!.deletions }).toEqual({ insertions: 2, deletions: 2 })
  })
  test.skipIf(!hasGit)('a folder inside the repository reads the same repository', async () => {
    mkdirSync(join(repo, 'src'), { recursive: true })
    const s = await gitSummary(join(repo, 'src'), opts())
    expect(s?.branch).toBe('feat/panel')
  })
  test('a folder with no .git above it: null, and no git is started', async () => {
    // a git that would fail the test if started
    const bomb = join(base, 'bomb.sh')
    writeFileSync(bomb, '#!/bin/sh\necho started >&2\nexit 3\n')
    chmodSync(bomb, 0o755)
    expect(await gitSummary(plain, { ...opts(), git: bomb })).toBeNull()
  })
  test('refused: the home folder, a folder above it, the apps\' data, a missing folder', async () => {
    mkdirSync(join(home, '.git'), { recursive: true })
    try {
      expect(await gitSummary(home, opts())).toBeNull()
      expect(await gitSummary(base, opts())).toBeNull()
      expect(await gitSummary(join(appData, 'app'), opts())).toBeNull()
      expect(await gitSummary(join(home, 'nope'), opts())).toBeNull()
    } finally {
      rmSync(join(home, '.git'), { recursive: true, force: true })
    }
    expect(gitRefused('/', home, [])).toBe(true)
    expect(gitRefused(home, home, [])).toBe(true)
    expect(gitRefused(join(appData, 'x'), home, [appData])).toBe(true)
    expect(gitRefused(repo, home, [appData])).toBe(false)
  })
  test.skipIf(process.platform === 'win32')('a git slower than the deadline: null, within about the deadline', async () => {
    const slow = join(base, 'slow.sh')
    writeFileSync(slow, '#!/bin/sh\nsleep 5\n')
    chmodSync(slow, 0o755)
    const t0 = Date.now()
    expect(await gitSummary(repo, { ...opts(), git: slow, timeoutMs: 300 })).toBeNull()
    expect(Date.now() - t0).toBeLessThan(2000)
  })
  test('parsing: ahead and behind, renames, conflicts, a detached head, at most a few files', () => {
    const lines = [
      '# branch.oid abc', '# branch.head main', '# branch.upstream origin/main', '# branch.ab +2 -3',
      '2 R. N... 100644 100644 100644 aaa bbb R100 new name.ts', 'old name.ts',
      'u UU N... 100644 100644 100644 100644 a b c both.ts',
      ...Array.from({ length: 12 }, (_, i) => `? u${i}.txt`),
      '! ignored.log',
    ]
    const s = parseStatus(lines.join('\0') + '\0')
    expect(s).toMatchObject({ branch: 'main', upstream: true, ahead: 2, behind: 3, changed: 14 })
    expect(s.files.length).toBe(GIT_FILES_MAX)
    expect(s.files[0]).toEqual({ path: 'new name.ts', kind: 'R' })
    expect(s.files[1]).toEqual({ path: 'both.ts', kind: 'U' })
    expect(parseStatus('# branch.oid abc\0# branch.head (detached)\0')).toMatchObject({ branch: null, detached: true })
    expect(parseShortstat(' 3 files changed, 10 insertions(+), 1 deletion(-)\n')).toEqual({ insertions: 10, deletions: 1 })
    expect(parseShortstat(' 1 file changed, 1 insertion(+)\n')).toEqual({ insertions: 1, deletions: 0 })
  })

  // review of #1269: the folder is not trusted
  test('git is found only in PATH\'s absolute entries outside the folder: a git planted there never runs', async () => {
    const realGit = execFileSync('/bin/sh', ['-c', 'command -v git']).toString().trim()
    const marker = join(base, 'planted-ran')
    const planted = (dir: string) => { writeFileSync(join(dir, 'git'), `#!/bin/sh\ntouch ${marker}\nexit 1\n`); chmodSync(join(dir, 'git'), 0o755) }
    planted(repo)
    mkdirSync(join(repo, 'bin'), { recursive: true })
    planted(join(repo, 'bin'))
    const sub = join(repo, 'src')
    mkdirSync(sub, { recursive: true })
    try {
      // relative entries ('.', '', 'bin') and entries inside the folder or its repository are skipped
      const env = { PATH: ['.', '', 'bin', repo, join(repo, 'bin'), dirname(realGit)].join(':') }
      expect(resolveGit(env, [sub, repo], 'linux')).toBe(join(realpathSync(dirname(realGit)), 'git'))
      expect(resolveGit({ PATH: ['.', repo, join(repo, 'bin')].join(':') }, [repo], 'linux')).toBeNull()
      if (hasGit) {
        const s = await gitSummary(sub, { ...opts(), env: { ...process.env, PATH: env.PATH } })
        expect(s?.branch).toBe('feat/panel')
      }
      expect(existsSync(marker)).toBe(false)
    } finally {
      rmSync(join(repo, 'git'), { force: true })
      rmSync(join(repo, 'bin'), { recursive: true, force: true })
    }
  })
  test('the app\'s GIT_* variables never reach git', async () => {
    const env = gitEnv({ PATH: '/bin', GIT_DIR: '/elsewhere/.git', GIT_WORK_TREE: '/elsewhere', GIT_INDEX_FILE: 'x', GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.fsmonitor', GIT_CONFIG_VALUE_0: 'x', git_dir: 'y' })
    expect(Object.keys(env).filter((k) => /^git_/i.test(k)).sort()).toEqual(['GIT_CONFIG_NOSYSTEM', 'GIT_NO_LAZY_FETCH', 'GIT_OPTIONAL_LOCKS', 'GIT_PAGER', 'GIT_TERMINAL_PROMPT'])
    expect(env.GIT_OPTIONAL_LOCKS).toBe('0')
    if (!hasGit) return
    // another repository named by GIT_DIR / GIT_WORK_TREE: the summary is still the folder's own
    const other = join(base, 'other')
    mkdirSync(other, { recursive: true })
    g(other, 'init', '-q', '-b', 'elsewhere')
    const s = await gitSummary(repo, { ...opts(), env: { ...process.env, GIT_DIR: join(other, '.git'), GIT_WORK_TREE: other } })
    expect(s?.branch).toBe('feat/panel')
  })
  test.skipIf(!hasGit)('nothing the repository\'s config names runs: fsmonitor, a diff program, a filter', async () => {
    const evil = join(base, 'evil')
    mkdirSync(evil, { recursive: true })
    g(evil, 'init', '-q', '-b', 'main')
    writeFileSync(join(evil, 'a.txt'), 'a\n')
    g(evil, 'add', '.')
    g(evil, 'commit', '-q', '-m', 'first')
    writeFileSync(join(evil, 'a.txt'), 'b\n')
    const marker = join(base, 'evil-ran')
    const script = join(base, 'evil.sh')
    writeFileSync(script, `#!/bin/sh\ntouch ${marker}\n`)
    chmodSync(script, 0o755)
    g(evil, 'config', 'core.fsmonitor', script)
    g(evil, 'config', 'diff.external', script)
    g(evil, 'config', 'core.pager', script)
    const s = await gitSummary(evil, opts())
    expect(s?.changed).toBe(1)
    expect(s?.insertions).toBe(1)
    expect(existsSync(marker)).toBe(false)
    // a filter program (or a diff command): the repository is not read at all
    writeFileSync(join(evil, '.gitattributes'), '*.txt filter=x diff=y\n')
    g(evil, 'config', 'filter.x.clean', script)
    expect(await gitSummary(evil, opts())).toBeNull()
    g(evil, 'config', '--unset', 'filter.x.clean')
    g(evil, 'config', 'diff.y.textconv', script)
    expect(await gitSummary(evil, opts())).toBeNull()
    expect(existsSync(marker)).toBe(false)
    expect(runsProgram('filter.lfs.process')).toBe(true)
    expect(runsProgram('include.path')).toBe(true)
    expect(runsProgram('includeIf.gitdir:x.path')).toBe(true)
    expect(runsProgram('core.editor')).toBe(false)
  })
})

