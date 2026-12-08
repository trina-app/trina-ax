// The folder panel's Git section (docs/decisions/20261208-folder-side-panel.md; desktop/src/main/git-summary.ts): the
// branch, ahead/behind and changed files of a linked folder's repository, never in the home folder, above it or in the
// apps' data, and nothing when git is too slow or the folder is no repository.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gitRefused, gitSummary, parseShortstat, parseStatus, GIT_FILES_MAX } from '../../desktop/src/main/git-summary'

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
})
