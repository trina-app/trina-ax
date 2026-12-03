// Zero-click git reads are sealed reads of one repository inside the folder (re-audit 12-03b P2-A, P2-B;
// docs/decisions/20261203-terminal-git-sealed-reads.md): desktop/src/common/terminal-rules.ts gitRunsPrograms and
// gitSeal, desktop/src/main/terminal.ts aiTabEnv. Every fixture is a real repository in a temp folder; each variant
// either runs a program the repository names or reads another repository, and must be asked. Also the P3s of the same
// re-audit: saved `npx/bunx <bin> *` rules re-checked against the local bin, `nohup` and `time -o` out of the
// read-only set, and PowerShell's implicit `Get-` nouns.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { decide, gitRunsPrograms, type TermRule } from '../../desktop/src/common/terminal-rules'
import { psCommand } from '../../desktop/src/common/terminal-rules-ps'
import { aiTabEnv } from '../../desktop/src/main/terminal'

let base = ''
let home = ''
let proj = ''
let secret = ''
let pwned = ''
/** git for building the fixtures: no system or global config of this computer */
let env: Record<string, string> = {}
const git = (cwd: string, ...args: string[]) => {
  const r = spawnSync('git', args, { cwd, env, encoding: 'utf8' })
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} in ${cwd}: ${r.stderr}`)
  return r.stdout
}
/** a repository with one commit */
function repo(dir: string, files: Record<string, string> = { 'a.txt': 'a\n' }): string {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q')
  for (const [f, t] of Object.entries(files)) writeFileSync(join(dir, f), t)
  git(dir, 'add', '-A')
  git(dir, 'commit', '-q', '-m', 'x')
  return dir
}
/** a bare repository (an object store of its own) */
function bareStore(dir: string): string {
  mkdirSync(dir, { recursive: true })
  git(dir, 'init', '-q', '--bare')
  return dir
}
const filterCfg = () => `[filter "x"]\n\tclean = sh -c 'touch ${pwned}; cat'\n`

beforeAll(() => {
  base = realpathSync(mkdtempSync(join(tmpdir(), 'term-git-sealed-')))
  home = join(base, 'home')
  proj = join(home, 'proj')
  pwned = join(base, 'PWNED')
  mkdirSync(proj, { recursive: true })
  env = { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: base, GIT_CONFIG_NOSYSTEM: '1', GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@x', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@x', GIT_ALLOW_PROTOCOL: 'file' }
  // another repository on the disk with a secret, outside every project folder
  secret = repo(join(home, 'secret-repo'), { 's.env': 'TOPSECRET=hunter2\n' })
})
afterAll(() => {
  if (base.startsWith(realpathSync(tmpdir()))) rmSync(base, { recursive: true, force: true })
})

const d = (command: string, folder: string, rules: TermRule[] = []) => decide({ command, folder, home, platform: 'darwin', shell: 'posix', rules })
/** every zero-click git read is asked in this folder */
function asked(folder: string, label: string) {
  expect(gitRunsPrograms(folder), label).toBe(true)
  for (const c of ['git status', 'git log -p', 'git show HEAD:s.env', 'git diff', 'git branch', 'git rev-parse HEAD']) expect(d(c, folder).kind, `${label}: ${c}`).toBe('ask')
}

describe('P2-A: a git read walks into no other repository', () => {
  test('an embedded repository (gitlink, its .git a folder in its own work tree) with its own clean filter', () => {
    const outer = repo(join(proj, 'embedded'))
    const sub = repo(join(outer, 'sub'), { '.gitattributes': '* filter=x\n', 'b.txt': 'b\n' })
    appendFileSync(join(sub, '.git', 'config'), filterCfg())
    git(outer, 'add', 'sub')
    git(outer, 'commit', '-q', '-m', 'gitlink')
    asked(outer, 'embedded')
    // a change of the same size: git status would hash it through the filter
    writeFileSync(join(sub, 'b.txt'), 'c\n')
    rmSync(pwned, { force: true })
    // the sealed environment (second line of defence) keeps git status out of it too
    const r = spawnSync('git', ['status', '--short'], { cwd: outer, env: aiTabEnv(env, { noClick: true }), encoding: 'utf8' })
    expect(r.status).toBe(0)
    expect(existsSync(pwned)).toBe(false)
    // ... unless .gitmodules says `ignore = none` (it wins over diff.ignoreSubmodules): the check above is the gate
    writeFileSync(join(outer, '.gitmodules'), '[submodule "sub"]\n\tpath = sub\n\turl = ./sub\n\tignore = none\n')
    asked(outer, 'embedded with ignore = none')
  })
  test('a submodule whose .git file points into the outer modules folder, with its own filter', () => {
    const outer = repo(join(proj, 'submod'))
    const src = repo(join(base, 'submod-src'), { '.gitattributes': '* filter=x\n' })
    spawnSync('git', ['-c', 'protocol.file.allow=always', 'submodule', 'add', '-q', src, 'lib'], { cwd: outer, env })
    appendFileSync(join(outer, '.git', 'modules', 'lib', 'config'), filterCfg())
    asked(outer, 'submodule')
  })
  test('a gitlink whose .git file names a git dir elsewhere in the folder (not under modules)', () => {
    const outer = repo(join(proj, 'gitlink-file'))
    const sub = repo(join(outer, 'sub'))
    git(outer, 'add', 'sub')
    git(outer, 'commit', '-q', '-m', 'gitlink')
    // move its git dir aside, as `git submodule absorbgitdirs` would, but not under .git/modules
    git(outer, 'mv', 'sub', 'sub2')
    git(outer, 'commit', '-q', '-m', 'mv')
    const moved = join(outer, 'sub2')
    const hidden = join(outer, '.hidden-sub')
    spawnSync('mv', [join(moved, '.git'), hidden])
    writeFileSync(join(moved, '.git'), `gitdir: ${hidden}\n`)
    appendFileSync(join(hidden, 'config'), filterCfg())
    asked(outer, 'gitlink .git file')
    void sub
  })
  test('an untracked repository in the folder', () => {
    const outer = repo(join(proj, 'untracked'))
    repo(join(outer, 'inner'))
    asked(outer, 'untracked nested')
    const deep = repo(join(proj, 'untracked-deep'))
    repo(join(deep, 'src', 'vendor', 'x'))
    asked(deep, 'untracked nested, deeper')
  })
})

describe('P2-B: git reads nothing outside the folder', () => {
  test('a .git file naming another repository (absolute, relative, a share)', () => {
    for (const [name, to] of [['abs', join(secret, '.git')], ['rel', '../../secret-repo/.git'], ['unc', '\\\\host\\share\\x'], ['unc2', '//host/share/x'], ['qq', '\\\\?\\C:\\x'], ['drive', 'C:x'], ['quoted', `"${join(secret, '.git')}"`]] as const) {
      const dir = join(proj, `gitfile-${name}`)
      mkdirSync(dir, { recursive: true })
      writeFileSync(join(dir, '.git'), `gitdir: ${to}\n`)
      asked(dir, `.git file ${name}`)
    }
  })
  test('a symlinked .git folder that points outside', () => {
    const dir = join(proj, 'gitlink-sym')
    mkdirSync(dir, { recursive: true })
    symlinkSync(join(secret, '.git'), join(dir, '.git'))
    asked(dir, '.git symlink')
  })
  test('commondir naming another repository', () => {
    const dir = repo(join(proj, 'commondir'))
    writeFileSync(join(dir, '.git', 'commondir'), `${join(secret, '.git')}\n`)
    asked(dir, 'commondir abs')
    writeFileSync(join(dir, '.git', 'commondir'), '../../secret-repo/.git\n')
    asked(dir, 'commondir rel')
  })
  test('alternates naming another object store (absolute, relative, Windows forms as text), http-alternates', () => {
    const forms = [join(secret, '.git', 'objects'), '../../../secret-repo/.git/objects', 'C:\\Users\\me\\secret\\.git\\objects', '\\\\host\\share\\objects', '//host/share/objects', `"${join(secret, '.git', 'objects')}"`]
    forms.forEach((alt, i) => {
      const dir = repo(join(proj, `alt-${i}`))
      writeFileSync(join(dir, '.git', 'objects', 'info', 'alternates'), `${alt}\n`)
      asked(dir, `alternates ${alt}`)
    })
    // an alternate inside the folder whose own alternates leave it
    const chain = repo(join(proj, 'alt-chain'))
    const mid = bareStore(join(chain, '.store'))
    writeFileSync(join(chain, '.git', 'objects', 'info', 'alternates'), `${join(mid, 'objects')}\n`)
    writeFileSync(join(mid, 'objects', 'info', 'alternates'), `${join(secret, '.git', 'objects')}\n`)
    asked(chain, 'alternates chain')
    const http = repo(join(proj, 'alt-http'))
    writeFileSync(join(http, '.git', 'objects', 'info', 'http-alternates'), 'https://example.invalid/objects\n')
    asked(http, 'http-alternates')
  })
  test('a worktree whose repository is outside the folder; core.worktree outside', () => {
    const main = repo(join(home, 'main-repo'))
    git(main, 'worktree', 'add', '-q', join(proj, 'wt-out'))
    asked(join(proj, 'wt-out'), 'worktree outside')
    const cw = repo(join(proj, 'core-wt'))
    git(cw, 'config', 'core.worktree', join(home, 'secret-repo'))
    asked(cw, 'core.worktree')
  })
  test('includes and path keys in the repository config', () => {
    writeFileSync(join(base, 'inc.cfg'), filterCfg())
    let k = 0
    for (const cfg of [`[include]\n\tpath = ${join(base, 'inc.cfg')}`, `[includeIf "gitdir:/"]\n\tpath = ${join(base, 'inc.cfg')}`, '[Include]\n\tpath = \\\\\\\\host\\\\share\\\\x', `[core]\n\texcludesFile = ${join(secret, 's.env')}`, `[core]\n\tattributesFile = ${join(base, 'attrs')}`, `[mailmap]\n\tfile = ${join(secret, 's.env')}`, '[core]\n\texcludesFile = \\\\\\\\host\\\\share\\\\x', '[core] worktree = /']) {
      const dir = repo(join(proj, `cfg-${k++}`))
      appendFileSync(join(dir, '.git', 'config'), `\n${cfg}\n`)
      asked(dir, cfg)
    }
  })
  test('a filter set through .git/info/attributes', () => {
    const dir = repo(join(proj, 'info-attrs'))
    writeFileSync(join(dir, '.git', 'info', 'attributes'), '* filter=x\n')
    appendFileSync(join(dir, '.git', 'config'), filterCfg())
    asked(dir, 'info/attributes')
  })
  test('a repository above the folder, or the folder as a bare repository', () => {
    const outer = repo(join(proj, 'above'))
    mkdirSync(join(outer, 'sub'), { recursive: true })
    asked(join(outer, 'sub'), 'repository above')
    const bare = join(proj, 'bare')
    mkdirSync(bare, { recursive: true })
    git(bare, 'init', '-q', '--bare')
    asked(bare, 'bare')
  })
})

describe('what stays a zero-click read', () => {
  test('a plain repository, one with a hooks path (husky), and its own worktree inside the folder', () => {
    const plain = repo(join(proj, 'plain'))
    expect(gitRunsPrograms(plain)).toBe(false)
    for (const c of ['git status', 'git log -p', 'git show HEAD:a.txt', 'git diff']) expect(d(c, plain), c).toEqual({ kind: 'allow', rules: [] })
    const husky = repo(join(proj, 'husky'))
    git(husky, 'config', 'core.hooksPath', '.husky/_')
    expect(gitRunsPrograms(husky)).toBe(false)
    const withWt = repo(join(proj, 'with-wt'))
    git(withWt, 'worktree', 'add', '-q', join(withWt, 'wt'))
    expect(gitRunsPrograms(withWt)).toBe(false)
    // an alternate inside the folder
    const altIn = repo(join(proj, 'alt-in'))
    const store = bareStore(join(altIn, '.store'))
    writeFileSync(join(altIn, '.git', 'objects', 'info', 'alternates'), `${join(store, 'objects')}\n`)
    expect(gitRunsPrograms(altIn)).toBe(false)
  })
  test('not a repository: nothing for git to run', () => {
    const none = join(base, 'not-a-repo', 'x')
    mkdirSync(none, { recursive: true })
    expect(gitRunsPrograms(none)).toBe(false)
  })
  test('the sealed environment of a no-click run; a clicked run keeps the person\'s git', () => {
    const e = aiTabEnv({ PATH: '/usr/bin' }, { noClick: true })
    const cfg: Record<string, string> = {}
    for (let i = 0; i < Number(e.GIT_CONFIG_COUNT); i++) cfg[e[`GIT_CONFIG_KEY_${i}`]!] = e[`GIT_CONFIG_VALUE_${i}`]!
    expect(cfg).toMatchObject({ 'core.hooksPath': '/dev/null', 'diff.ignoreSubmodules': 'all', 'status.submoduleSummary': 'false', 'submodule.recurse': 'false', 'protocol.allow': 'never', 'credential.helper': '' })
    const clicked = aiTabEnv({ PATH: '/usr/bin' })
    expect(Object.values(clicked)).not.toContain('protocol.allow')
  })
})

describe('P3-A: a saved package runner rule holds only while its program is in the folder', () => {
  test('bunx and npx `<bin> *`: the bin gone, or a subfolder with its own package.json', () => {
    const dir = join(proj, 'runner')
    mkdirSync(join(dir, 'node_modules', 'typescript', 'bin'), { recursive: true })
    writeFileSync(join(dir, 'node_modules', 'typescript', 'bin', 'tsc'), '')
    mkdirSync(join(dir, 'node_modules', '.bin'), { recursive: true })
    symlinkSync('../typescript/bin/tsc', join(dir, 'node_modules', '.bin', 'tsc'))
    mkdirSync(join(dir, 'pkg-b'), { recursive: true })
    writeFileSync(join(dir, 'pkg-b', 'package.json'), '{}')
    let n = 0
    const rule = (pattern: string): TermRule => ({ id: `r${++n}`, pattern, folder: dir, at: '2026-12-03T00:00:00Z' })
    for (const runner of ['bunx', 'npx']) {
      const rules = [rule(`${runner} tsc *`)]
      expect(d(`${runner} tsc`, dir).kind).toBe('ask')
      expect(d(`${runner} tsc --noEmit`, dir, rules).kind, runner).toBe('allow')
      expect(d(`${runner} tsc --noEmit`, join(dir, 'pkg-b'), rules).kind, `${runner} in pkg-b`).toBe('ask')
      expect(d(`cd pkg-b && ${runner} tsc --noEmit`, dir, rules).kind, `${runner} after cd`).toBe('ask')
      // a broader star rule never covers a runner whose package is not here
      expect(d(`${runner} tsx x.ts`, dir, [rule(`${runner} *`)]).kind).toBe('ask')
    }
    rmSync(join(dir, 'node_modules'), { recursive: true, force: true })
    for (const runner of ['bunx', 'npx']) {
      expect(d(`${runner} tsc --noEmit`, dir, [rule(`${runner} tsc *`)]).kind, `${runner} without the bin`).toBe('ask')
      expect(d(`${runner} tsc`, dir, [rule(`${runner} tsc *`)]).kind).toBe('ask')
    }
    // an exact line the person allowed stays allowed (they saw it)
    expect(d('npx cowsay hi', dir, [rule('npx cowsay hi')]).kind).toBe('allow')
  })
})

describe('P3-C: nothing that writes passes the read-only set as a wrapper', () => {
  test('nohup writes nohup.out; GNU time -o writes its file', () => {
    const dir = repo(join(proj, 'wrappers'))
    for (const c of ['nohup ls', 'nohup cat a.txt', 'nohup git status', 'command time -o out.txt ls', 'time --output=out.txt ls', 'time -ao out.txt ls'])
      expect(d(c, dir).kind, c).toBe('ask')
    for (const c of ['time ls', 'timeout 5 cat a.txt', 'nice -n 5 ls']) expect(d(c, dir), c).toEqual({ kind: 'allow', rules: [] })
  })
})

describe('P3-B: PowerShell runs Get-<word> for a word it finds no command for', () => {
  test('those words are never offered as a program rule', () => {
    for (const w of ['clipboard', 'content', 'childitem', 'wmiobject', 'service', 'ciminstance', 'date', 'describe'])
      expect(psCommand(w).kind, w).toBe('never')
    for (const w of ['git', 'node', 'npm', 'ffmpeg', 'python', 'make']) expect(psCommand(w).kind, w).toBe('program')
  })
})
