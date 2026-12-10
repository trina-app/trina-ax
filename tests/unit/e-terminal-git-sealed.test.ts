// Zero-click git reads are sealed reads of one repository inside the folder (re-audit 12-03b P2-A, P2-B;
// docs/decisions/20261203-terminal-git-sealed-reads.md): desktop/src/common/terminal-rules.ts gitRunsPrograms and
// gitSeal, desktop/src/main/terminal.ts aiTabEnv. Every fixture is a real repository in a temp folder; each variant
// either runs a program the repository names or reads another repository, and must be asked. Also the P3s of the same
// re-audit: saved `npx/bunx <bin> *` rules re-checked against the local bin, `nohup` and `time -o` out of the
// read-only set, and PowerShell's implicit `Get-` nouns.
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { appendFileSync, chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, utimesSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { aiSealScript, aiShellFiles, aiShellStart, sealMark, takeSealMark, writeAiShellFiles } from '../../desktop/src/common/terminal-ai-shell'
import { decide, gitIndexPathOk, gitProgram, gitRunsPrograms, gitSealedBase, type TermRule } from '../../desktop/src/common/terminal-rules'
import { psCommand } from '../../desktop/src/common/terminal-rules-ps'
import { aiTabEnv } from '../../desktop/src/main/terminal'
import { promptBefore, runStepText } from '../../desktop/src/common/terminal'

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
  for (const [f, t] of Object.entries(files)) { mkdirSync(join(dir, f, '..'), { recursive: true }); writeFileSync(join(dir, f), t) }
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
// (no `;` or `#` in a config value: git reads them as a comment)
const filterCfg = () => `[filter "x"]\n\tclean = sh -c 'touch ${pwned} && cat'\n`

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

describe('the AI tab\'s zsh', () => {
  test('no "%" mark after output with no last newline (Mac re-check 12-07: the step\'s output ended with it)', () => {
    const text = Object.values(aiShellFiles()).join('\n')
    expect(text).toContain("PROMPT_EOL_MARK=''")
    expect(text).not.toContain('%B%S%#%s%b')
  })
})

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
    expect(gitRunsPrograms(join(outer, 'sub'))).toBe(true)
    // a free read (docs/decisions/20261210-free-reads-like-claude-code.md) checks the repository above itself: a plain
    // one is read; one whose config names a program asks
    expect(d('git status', join(outer, 'sub')).kind).toBe('allow')
    appendFileSync(join(outer, '.git', 'config'), '[core]\n\tfsmonitor = /bin/echo\n')
    asked(join(outer, 'sub'), 'repository above')
    const bare = join(proj, 'bare')
    mkdirSync(bare, { recursive: true })
    git(bare, 'init', '-q', '--bare')
    asked(bare, 'bare')
  })
})

// The independent review of #1035: a blocklist of config keys missed these; the rule is now an allowlist read by git's own
// parser, and the git dir is walked for links at any depth.
describe('review of #1035: config allowlist, links deep in the git dir', () => {
  const evil = () => { const f = join(base, 'evil.sh'); writeFileSync(f, `#!/bin/sh\ntouch ${pwned}\ncat "$1"\n`, { mode: 0o755 }); return f }
  test('P0: a driver whose subsection name holds `=` (and other generated forms) never runs', () => {
    const e = evil()
    const subs = ['x=y', 'x y', 'x"y', 'x]y', 'x.y', 'X', 'x=y=z', 'a\\"b']
    const leaves = ['textconv', 'command', 'TextConv', 'COMMAND']
    let k = 0
    for (const sub of subs) for (const leaf of leaves) {
      const name = sub.replace(/\\"/g, '"')
      const dir = repo(join(proj, `drv-${k++}`), { '.gitattributes': `*.txt diff=${name.replace(/[ "\]]/g, '_')}\n`, 'a.txt': 'a\n' })
      appendFileSync(join(dir, '.git', 'config'), `[diff "${sub}"]\n\t${leaf} = ${e}\n`)
      expect(gitRunsPrograms(dir), `[diff "${sub}"] ${leaf}`).toBe(true)
    }
    // several sections on one line, CRLF, tabs, upper case section and key
    for (const cfg of [`[core] [diff "x=y"] textconv = ${e}`, `[diff "x=y"]\r\n\ttextconv = ${e}\r\n`, `[DIFF "x=y"]\n\t\tTEXTCONV\t=\t${e}`, `[core]\n\tbare = false\n[diff "x=y"] textconv = ${e}`]) {
      const dir = repo(join(proj, `drv-${k++}`))
      appendFileSync(join(dir, '.git', 'config'), `\n${cfg}\n`)
      expect(gitRunsPrograms(dir), JSON.stringify(cfg)).toBe(true)
    }
    // the repro itself: a real sealed git log -p does not run it (the check asks, so the run never happens)
    const dir = repo(join(proj, 'drv-real'), { '.gitattributes': '*.txt diff=x=y\n', 'a.txt': 'a\n' })
    writeFileSync(join(dir, 'a.txt'), 'b\n')
    git(dir, 'commit', '-qam', 'second')
    appendFileSync(join(dir, '.git', 'config'), `[diff "x=y"]\n\ttextconv = ${e}\n`)
    for (const c of ['git log -p', 'git show', 'git diff HEAD~1']) expect(d(c, dir).kind, c).toBe('ask')
  })
  test('P1: any key off the allowlist (diff.orderFile and other file-naming keys) asks', () => {
    let k = 0
    for (const cfg of ['[diff]\n\torderFile = /tmp/x', '[diff]\n\torderFile = ""//host/share/x', '[core]\n\tsplitIndex = true', '[blame]\n\tignoreRevsFile = /x', '[log]\n\tmailmap = true\n[mailmap]\n\tblob = HEAD:x', '[status]\n\tshowUntrackedFiles = all\n[x]\n\ty = 1', '[url "file:///x"]\n\tinsteadOf = origin']) {
      const dir = repo(join(proj, `allow-${k++}`))
      appendFileSync(join(dir, '.git', 'config'), `\n${cfg}\n`)
      asked(dir, cfg)
    }
  })
  test('P1: an include in any form is refused before git reads it (the check never opens the target)', () => {
    const target = join(base, 'inc-fifo')
    spawnSync('mkfifo', [target])
    let k = 0
    for (const cfg of [`[core] [include] path = ${target}`, `[core]\n\tbare = false\n[ include ]\n\tpath = ${target}`, `[includeIf "gitdir:/"] path = ${target}`, `[INCLUDE]\r\n\tPATH = ${target}\r\n`, '[include]\n\tpath = ""//host/share/x']) {
      const dir = repo(join(proj, `inc-${k++}`))
      appendFileSync(join(dir, '.git', 'config'), `\n${cfg}\n`)
      const t = Date.now()
      expect(gitRunsPrograms(dir), cfg).toBe(true)
      // a FIFO nobody writes: opening it would block until git's 5 s timeout
      expect(Date.now() - t, `${cfg}: the check opened the include`).toBeLessThan(4000)
    }
  })
  test('P2: a link deeper in the git dir (refs/remotes, objects/pack, logs, an object folder) asks', () => {
    let k = 0
    for (const [at, to] of [['refs/remotes', join(secret, '.git', 'refs', 'heads')], ['objects/pack', join(secret, '.git', 'objects', 'pack')], ['logs/refs', join(secret, '.git', 'logs', 'refs')], ['objects/ab', join(secret, '.git', 'objects')], ['refs/heads/other', join(secret, '.git', 'refs', 'heads', 'main')]] as const) {
      const dir = repo(join(proj, `deep-${k++}`))
      rmSync(join(dir, '.git', at), { recursive: true, force: true })
      symlinkSync(to, join(dir, '.git', at))
      asked(dir, at)
    }
  })
  test('P3: any long option of time (GNU abbreviations) keeps a line out of the read-only set', () => {
    const dir = repo(join(proj, 'time-abbrev'))
    for (const c of ['time --o=out.txt ls', 'time --ap -o out.txt ls', 'time --verbose ls', 'command time --out=x ls']) expect(d(c, dir).kind, c).toBe('ask')
  })
})

/** an index (version 2) holding one entry: `path` -> blob `sha` (git reads it as it is; verify_path runs only on add) */
function writeIndex(file: string, path: string, sha: string) {
  const name = Buffer.from(path)
  const head = Buffer.alloc(40)
  head.writeUInt32BE(0o100644, 24)
  const flags = Buffer.alloc(2)
  flags.writeUInt16BE(Math.min(name.length, 0xfff))
  const len = 62 + name.length
  const entry = Buffer.concat([head, Buffer.from(sha, 'hex'), flags, name, Buffer.alloc(8 - (len % 8))])
  const hdr = Buffer.alloc(12)
  hdr.write('DIRC', 0)
  hdr.writeUInt32BE(2, 4)
  hdr.writeUInt32BE(1, 8)
  const body = Buffer.concat([hdr, entry])
  writeFileSync(file, Buffer.concat([body, createHash('sha1').update(body).digest()]))
}

// The second independent review of #1035: whole-state checks instead of name lists, and a sealed run environment.
describe('second review of #1035: the whole git dir, the index, git itself, the person\'s own config', () => {
  test('1. git is found by an absolute PATH entry outside the folder, never in the folder or a relative entry', () => {
    const dir = repo(join(proj, 'own-git'))
    writeFileSync(join(dir, 'git'), `#!/bin/sh\ntouch ${pwned}\n`)
    chmodSync(join(dir, 'git'), 0o755)
    const real = spawnSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).stdout.trim()
    const realDir = real.slice(0, real.lastIndexOf('/'))
    expect(gitProgram(dir, { PATH: `.::${dir}:${realDir}` }, 'darwin')).toBe(real)
    expect(gitProgram(dir, { PATH: `.:${dir}` }, 'darwin')).toBe(null)
    expect(gitProgram(dir, { Path: 'git-dir;\\\\host\\share;C:rel' }, 'win32')).toBe(null)
    const sealed = gitSealedBase({ PATH: `.:bin::/usr/bin`, GIT_DIR: '/x', GIT_OBJECT_DIRECTORY: '/x', GIT_ALTERNATE_OBJECT_DIRECTORIES: '/x', GIT_EXTERNAL_DIFF: '/x', GIT_INDEX_FILE: '/x', GIT_WORK_TREE: '/x', GIT_CONFIG_COUNT: '1', git_namespace: 'x' }, 'darwin')
    expect(sealed.PATH).toBe('/usr/bin')
    expect(Object.keys(sealed).filter((k) => /^git_/i.test(k)).sort()).toEqual(['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM'])
    expect(gitSealedBase({ Path: '.;C:\\Git\\cmd;\\\\host\\s' }, 'win32')).toMatchObject({ Path: 'C:\\Git\\cmd', GIT_CONFIG_GLOBAL: 'NUL', NoDefaultCurrentDirectoryInExePath: '1' })
    rmSync(pwned, { force: true })
    gitRunsPrograms(dir)
    expect(existsSync(pwned)).toBe(false)
  })
  test('2. an index entry git would never add (a path out of the folder, .git spellings) asks', () => {
    const sha = git(secret, 'hash-object', 's.env').trim()
    const bad = ['../../../../etc/hosts', '/etc/hosts', 'a/../../b', './a', 'a//b', '.git/config', '.GIT/config', 'x/.Git/config', '.git./x', '.git /x', 'git~1/x', '.g\u200cit/x', 'a\\b']
    for (const p of bad) expect(gitIndexPathOk(p), p).toBe(false)
    for (const p of ['a.txt', 'src/a.ts', '.github/x.yml', '.gitignore', 'a..b', '...']) expect(gitIndexPathOk(p), p).toBe(true)
    let k = 0
    for (const p of ['../../secret-repo/s.env', join(secret, 's.env'), 'x/.GIT/config']) {
      const dir = repo(join(proj, `idx-${k++}`))
      git(dir, 'cat-file', '-t', 'HEAD')
      // the blob must be in this store for git diff to print it
      writeFileSync(join(dir, 'blob'), readFileSync(join(secret, 's.env')))
      git(dir, 'hash-object', '-w', 'blob')
      rmSync(join(dir, 'blob'))
      writeIndex(join(dir, '.git', 'index'), p, sha)
      asked(dir, `index ${p}`)
    }
  })
  test('3. a .git file names its git dir exactly as git reads it (a trailing space is part of the name)', () => {
    const dir = join(proj, 'gitdir-space')
    mkdirSync(dir, { recursive: true })
    repo(join(dir, 'clean'))
    const evilRepo = repo(join(dir, 'evil'))
    appendFileSync(join(evilRepo, '.git', 'config'), filterCfg())
    renameSync(join(dir, 'clean', '.git'), join(dir, 'g'))
    renameSync(join(evilRepo, '.git'), join(dir, 'g '))
    for (const t of ['gitdir: g \n', 'gitdir: g\t\n', 'gitdir: g \r\n']) {
      writeFileSync(join(dir, '.git'), t)
      asked(dir, JSON.stringify(t))
    }
  })
  test('4. a link inside an alternate object store (its pack folder) asks', () => {
    const dir = repo(join(proj, 'alt-pack'))
    const store = bareStore(join(dir, '.store'))
    git(secret, 'gc', '-q')
    rmSync(join(store, 'objects', 'pack'), { recursive: true, force: true })
    symlinkSync(join(secret, '.git', 'objects', 'pack'), join(store, 'objects', 'pack'))
    writeFileSync(join(dir, '.git', 'objects', 'info', 'alternates'), `${join(store, 'objects')}\n`)
    asked(dir, 'alternate pack link')
  })
  test('5. any link anywhere in the git dir (state files, sharedindex, lfs, hooks) asks', () => {
    let k = 0
    for (const [at, dirLink] of [['BISECT_LOG', false], ['BISECT_START', false], ['MERGE_HEAD', false], ['AUTO_MERGE', false], ['rebase-merge/head-name', false], ['rebase-apply/patch', false], ['sequencer/todo', false], ['sharedindex.0123456789abcdef0123456789abcdef01234567', false], ['lfs', true], ['description', false], ['FETCH_HEAD', false]] as const) {
      const dir = repo(join(proj, `state-${k++}`))
      const p = join(dir, '.git', at)
      mkdirSync(join(p, '..'), { recursive: true })
      rmSync(p, { recursive: true, force: true })
      symlinkSync(dirLink ? join(secret, '.git') : join(secret, 's.env'), p)
      asked(dir, at)
    }
  })
  test('6. the person\'s own global filter driver never runs on a no-click git status; signatures are never checked', () => {
    const fakeHome = join(base, 'fake-home')
    mkdirSync(fakeHome, { recursive: true })
    // (a driver name of the person's own: CI runners set filter.lfs.process in the system config, which wins over a
    // global filter.lfs.clean once the system config is read, so the clicked run below would not run this one)
    writeFileSync(join(fakeHome, '.gitconfig'), `[filter "mine"]\n\tclean = sh -c 'touch ${pwned} && cat'\n`)
    const dir = repo(join(proj, 'global-filter'), { '.gitattributes': '*.txt filter=mine\n', 'a.txt': 'a\n' })
    const personEnv: Record<string, string> = { ...env, HOME: fakeHome }
    delete personEnv.GIT_CONFIG_NOSYSTEM
    // each write new text of the same size (a new size alone marks it changed without reading it through the filter)
    // and a later time, so git always reads it through the filter (a random letter could repeat within one clock tick:
    // racy git took it as unchanged in the merge queue of #1046)
    let n = 0
    const touch = () => {
      const f = join(dir, 'a.txt')
      writeFileSync(f, String.fromCharCode(98 + n) + '\n')
      const t = Date.now() / 1000 + 10 * ++n
      utimesSync(f, t, t)
    }
    touch()
    rmSync(pwned, { force: true })
    spawnSync('git', ['status', '--short'], { cwd: dir, env: aiTabEnv(personEnv, { noClick: true }), encoding: 'utf8' })
    expect(existsSync(pwned)).toBe(false)
    // the same run after a click keeps the person's own git (their driver runs, as in their own terminal)
    touch()
    spawnSync('git', ['status', '--short'], { cwd: dir, env: aiTabEnv(personEnv), encoding: 'utf8' })
    expect(existsSync(pwned)).toBe(true)
    const plain = repo(join(proj, 'sig'))
    for (const c of ['git log --show-signature', 'git show --show-signature', 'git log --format=%G?', 'git log --pretty=format:%GS', 'git log --format %GK'])
      expect(d(c, plain).kind, c).toBe('ask')
    expect(d('git log --format=%H', plain).kind).toBe('allow')
  })
  test('P3: pnpx, dlx and other fetching runners get no ` *` rule; a writing wrapper never rides on a rule', () => {
    const dir = repo(join(proj, 'runners2'))
    let n = 0
    const rule = (pattern: string): TermRule => ({ id: `q${++n}`, pattern, folder: dir, at: '2026-12-04T00:00:00Z' })
    for (const [c, r] of [['pnpx tsc --noEmit', 'pnpx tsc *'], ['pnpx tsc', 'pnpx *'], ['pnpm dlx tsc', 'pnpm dlx *'], ['yarn dlx tsc', 'yarn dlx *'], ['bun x tsc', 'bun x *']] as const)
      expect(d(c, dir, [rule(r)]).kind, `${c} under ${r}`).toBe('ask')
    for (const [c, r] of [['nohup ls', 'ls'], ['nohup cat a.txt', 'cat *'], ['time -o t.txt ls', 'ls'], ['time --o=t.txt ls', 'ls']] as const)
      expect(d(c, dir, [rule(r)]), `${c} under ${r}`).toEqual({ kind: 'ask', offer: [c] })
    expect(d('nohup ls', dir, [rule('nohup ls')]).kind).toBe('allow')
  })
  test('what GitHub CLI, signing setups and git-lfs leave in a repository stays zero-click', () => {
    const dir = repo(join(proj, 'common-keys'))
    appendFileSync(join(dir, '.git', 'config'), '\n[remote "origin"]\n\turl = https://example.invalid/x.git\n\tfetch = +refs/heads/*:refs/remotes/origin/*\n\tgh-resolved = base\n[commit]\n\tgpgsign = true\n[tag]\n\tgpgSign = true\n[user]\n\tsigningkey = ABC\n[gpg]\n\tformat = ssh\n[lfs]\n\trepositoryformatversion = 0\n[lfs "https://example.invalid/x.git/info/lfs"]\n\taccess = basic\n')
    expect(gitRunsPrograms(dir)).toBe(false)
    appendFileSync(join(dir, '.git', 'config'), '[gpg "ssh"]\n\tprogram = /x\n')
    expect(gitRunsPrograms(dir)).toBe(true)
    const lfs = repo(join(proj, 'lfs-agent'))
    appendFileSync(join(lfs, '.git', 'config'), '[lfs]\n\tstandalonetransferagent = x\n[lfs "customtransfer.x"]\n\tpath = /x\n')
    expect(gitRunsPrograms(lfs)).toBe(true)
  })
})

/** a multi-pack-index (v1, sha1) naming one pack by `name` and holding `oid` at `offset` */
function writeMidx(out: string, name: string, oid: string, offset: number) {
  let pnam = Buffer.concat([Buffer.from(name), Buffer.from([0])])
  if (pnam.length % 4) pnam = Buffer.concat([pnam, Buffer.alloc(4 - (pnam.length % 4))])
  const o = Buffer.from(oid, 'hex')
  const fan = Buffer.alloc(1024)
  for (let i = 0; i < 256; i++) fan.writeUInt32BE(o[0]! <= i ? 1 : 0, i * 4)
  const ooff = Buffer.alloc(8)
  ooff.writeUInt32BE(offset, 4)
  const chunks: [string, Buffer][] = [['PNAM', pnam], ['OIDF', fan], ['OIDL', o], ['OOFF', ooff]]
  const hdr = Buffer.alloc(12)
  hdr.write('MIDX', 0)
  hdr[4] = 1; hdr[5] = 1; hdr[6] = chunks.length; hdr[7] = 0
  hdr.writeUInt32BE(1, 8)
  const table = Buffer.alloc((chunks.length + 1) * 12)
  let off = 12 + table.length
  chunks.forEach(([id, b], i) => { table.write(id, i * 12); table.writeBigUInt64BE(BigInt(off), i * 12 + 4); off += b.length })
  table.writeBigUInt64BE(BigInt(off), chunks.length * 12 + 4)
  const body = Buffer.concat([hdr, table, ...chunks.map((c) => c[1])])
  writeFileSync(out, Buffer.concat([body, createHash('sha1').update(body).digest()]))
}

/** a repository whose clean filter marks PWNED, with a changed file of the same size (git status hashes it) */
function armed(name: string): string {
  const dir = repo(join(proj, name), { '.gitattributes': '*.txt filter=x\n', 'a.txt': 'a\n' })
  appendFileSync(join(dir, '.git', 'config'), filterCfg())
  writeFileSync(join(dir, 'a.txt'), 'b\n')
  return dir
}

const hasShell = (name: string) => spawnSync('sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).stdout.trim()

// The third independent review of #1035: the AI tab's interactive prompt, files that name other files, ref-filter atoms.
describe('third review of #1035', () => {
  /** start the AI tab's shell for real (interactive, the line on its input), as the app does, or the plain login shell */
  function runTab(shell: string, dir: string, fakeHome: string, wrapped: boolean, noClick = true) {
    const wrap = join(base, 'ai-shell')
    writeAiShellFiles(wrap)
    const tabEnv = aiTabEnv({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: fakeHome, TERM: 'dumb' }, { noClick })
    const seal = join(wrap, `seal-${Math.random().toString(16).slice(2)}.sh`)
    writeFileSync(seal, aiSealScript(shell.endsWith('zsh') ? 'zsh' : 'bash', dir, noClick ? Object.fromEntries(Object.entries(tabEnv).filter(([k]) => k.startsWith('GIT_'))) : null))
    const started = wrapped ? aiShellStart(shell, tabEnv, wrap, seal)! : { argv: [shell, '-l', '-i'], env: tabEnv, cwd: dir }
    const argv = started.argv.includes('-i') ? started.argv : [...started.argv, '-i']
    return spawnSync(argv[0]!, argv.slice(1), { cwd: started.cwd, env: started.env, input: 'ls\necho "GITNS=[$GIT_NAMESPACE] PATH=[$PATH] PWD=[$PWD]"\nexit\n', encoding: 'utf8', timeout: 20000 })
  }
  test.skipIf(!hasShell('zsh'))('P1: zsh with an oh-my-zsh style git prompt (precmd, chpwd, prompt_subst): no repository program at start or after `ls`', () => {
    const fakeHome = join(base, 'home-zsh')
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(join(fakeHome, '.zshrc'), `autoload -Uz add-zsh-hook\n_g() { git status --porcelain >/dev/null 2>&1 }\nadd-zsh-hook precmd _g\nadd-zsh-hook chpwd _g\nprecmd() { git diff --quiet 2>/dev/null }\nsetopt prompt_subst\nPROMPT='$(git status --porcelain 2>/dev/null | wc -l) %# '\nexport GIT_NAMESPACE=nowhere\nexport PATH=".:$PATH"\n`)
    const dir = armed('prompt-zsh')
    rmSync(pwned, { force: true })
    runTab(hasShell('zsh'), dir, fakeHome, false)
    expect(existsSync(pwned), 'control: the plain login shell runs the prompt').toBe(true)
    rmSync(pwned, { force: true })
    writeFileSync(join(dir, 'a.txt'), 'c\n')
    const r = runTab(hasShell('zsh'), dir, fakeHome, true)
    expect(existsSync(pwned)).toBe(false)
    // the seal was put back after the startup files: no GIT_DIR, no relative PATH entry
    expect(r.stdout).toContain('GITNS=[]')
    expect(r.stdout).toContain(`PWD=[${dir}]`)
    expect(r.stdout).not.toMatch(/PATH=\[\.:/)
  })
  test.skipIf(!hasShell('bash'))('P1: bash with __git_ps1 style PROMPT_COMMAND and PS1: no repository program at start or after `ls`', () => {
    const fakeHome = join(base, 'home-bash')
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(join(fakeHome, '.bashrc'), `__gp() { git status --porcelain >/dev/null 2>&1; }\nPROMPT_COMMAND='__gp'\nPS1='$(git diff --quiet 2>/dev/null; echo x) \\$ '\ntrap 'git status >/dev/null 2>&1' DEBUG\nexport GIT_NAMESPACE=nowhere\nexport PATH=".:$PATH"\n`)
    writeFileSync(join(fakeHome, '.bash_profile'), '. "$HOME/.bashrc"\n')
    const dir = armed('prompt-bash')
    rmSync(pwned, { force: true })
    runTab(hasShell('bash'), dir, fakeHome, false)
    expect(existsSync(pwned), 'control: the plain login shell runs the prompt').toBe(true)
    rmSync(pwned, { force: true })
    writeFileSync(join(dir, 'a.txt'), 'c\n')
    const r = runTab(hasShell('bash'), dir, fakeHome, true)
    expect(existsSync(pwned)).toBe(false)
    expect(r.stdout).toContain('GITNS=[]')
    expect(r.stdout).toContain(`PWD=[${dir}]`)
    expect(r.stdout).not.toMatch(/PATH=\[\.:/)
  })
  test('P1: the seal script keeps only absolute PATH entries outside the folder', () => {
    const z = aiSealScript('zsh', '/p/my proj', { GIT_CONFIG_NOSYSTEM: '1', 'GIT_X': "a'b" })
    expect(z).toContain("unset -m 'GIT_*'")
    expect(z).toContain("export GIT_X='a'\\''b'")
    const b = aiSealScript('bash', '/p/my proj', null)
    // a clicked tab keeps the person's GIT_* (only our start-time GIT_CEILING_DIRECTORIES goes)
    expect(b).not.toContain('compgen -e')
    expect(b).toContain('unset GIT_CEILING_DIRECTORIES')
    expect(aiSealScript('bash', '/p', null, 't', '/a b')).toContain("export GIT_CEILING_DIRECTORIES='/a b'")
    expect(b).toContain("'/p/my proj'/*")
  })
  test('P2: a multi-pack-index naming a pack of another repository is never read; reftable asks', () => {
    git(secret, 'gc', '-q')
    const oid = git(secret, 'hash-object', 's.env').trim()
    const packDir = join(secret, '.git', 'objects', 'pack')
    const idx = spawnSync('sh', ['-c', `ls ${packDir}/*.idx`], { encoding: 'utf8' }).stdout.trim().split('\n')[0]!
    const offset = Number(spawnSync('sh', ['-c', `git show-index < '${idx}' | awk '$2=="${oid}"{print $1}'`], { encoding: 'utf8' }).stdout.trim())
    const dir = repo(join(proj, 'midx'))
    const myPack = join(dir, '.git', 'objects', 'pack')
    mkdirSync(myPack, { recursive: true })
    writeMidx(join(myPack, 'multi-pack-index'), relative(myPack, idx), oid, offset)
    const plain = spawnSync('git', ['cat-file', '-p', oid], { cwd: dir, env, encoding: 'utf8' })
    const sealed = spawnSync('git', ['cat-file', '-p', oid], { cwd: dir, env: aiTabEnv(env, { noClick: true }), encoding: 'utf8' })
    expect(sealed.stdout).not.toContain('TOPSECRET')
    // control: without the seal git reads the other repository's pack through the multi-pack-index
    expect(plain.stdout).toContain('TOPSECRET')
    const v = git(base, 'version')
    const [maj, min] = (/(\d+)\.(\d+)/.exec(v) ?? []).slice(1).map(Number)
    if (maj! > 2 || (maj === 2 && min! >= 45)) {
      const rt = join(proj, 'reftable')
      mkdirSync(rt, { recursive: true })
      git(rt, 'init', '-q', '--ref-format=reftable')
      writeFileSync(join(rt, 'a.txt'), 'a\n')
      git(rt, 'add', '-A')
      git(rt, 'commit', '-q', '-m', 'x')
      asked(rt, 'reftable')
    }
  })
  test('P2: ref-filter atoms and sorts that check signatures are never zero-click', () => {
    const dir = repo(join(proj, 'refsig'))
    for (const c of ['git branch --sort=signature', 'git branch --sort=-signature:key', 'git branch --format=%(signature)', "git branch --format='%(signature:key)'", 'git branch --sort refname', 'git branch --format x', 'git log --format=%(signature)', 'git log --show-signature', 'git show --pretty=%GG'])
      expect(d(c, dir).kind, c).toBe('ask')
    for (const c of ['git branch', 'git branch -a', 'git branch -v']) expect(d(c, dir), c).toEqual({ kind: 'allow', rules: [] })
  })
  test('P3: git diff works in the AI tab (no empty diff.external); plain settings stay zero-click', () => {
    const dir = repo(join(proj, 'diff-works'))
    writeFileSync(join(dir, 'a.txt'), 'changed\n')
    for (const noClick of [true, false]) {
      const r = spawnSync('git', ['diff'], { cwd: dir, env: aiTabEnv(env, { noClick }), encoding: 'utf8' })
      expect(r.status, `noClick ${noClick}: ${r.stderr}`).toBe(0)
      expect(r.stdout).toContain('+changed')
    }
    const keys = repo(join(proj, 'more-keys'))
    appendFileSync(join(keys, '.git', 'config'), '\n[maintenance]\n\tauto = false\n\tstrategy = incremental\n[rerere]\n\tenabled = true\n[merge]\n\tconflictstyle = zdiff3\n[rebase]\n\tautoStash = true\n[index]\n\tversion = 4\n[feature]\n\tmanyFiles = true\n[status]\n\tshowUntrackedFiles = all\n[color]\n\tui = auto\n[color "diff"]\n\tmeta = yellow\n[fetch]\n\twriteCommitGraph = true\n')
    expect(gitRunsPrograms(keys)).toBe(false)
    // a link in hooks/ is fine: hooks are off for these runs
    symlinkSync(join(base, 'evil.sh'), join(keys, '.git', 'hooks', 'post-index-change'))
    expect(gitRunsPrograms(keys)).toBe(false)
    expect(d('cd sub && git status', keys).kind).toBe('ask') // no such folder: cd fails, but nothing is known
  })
  test('cd into a subfolder of the folder\'s repository, then git, stays zero-click', () => {
    const dir = repo(join(proj, 'cd-sub'), { 'src/a.ts': 'x\n' })
    expect(d('cd src && git status', dir)).toEqual({ kind: 'allow', rules: [] })
    const nested = repo(join(dir, 'src', 'nested'))
    // the nested repository is checked itself (a free read): plain, a read; a config that names a program, asked
    expect(d('cd src/nested && git status', dir).kind).toBe('allow')
    appendFileSync(join(nested, '.git', 'config'), '[core]\n\tfsmonitor = /bin/echo\n')
    expect(d('cd src/nested && git status', dir).kind).toBe('ask')
  })
})

/** Python's pty: start `argv`, wait for the seal marker (as the app does), type `lines` only once it is seen */
const PTY_DRIVER = `
import json, os, pty, sys, time, select
spec = json.load(sys.stdin)
pid, fd = pty.fork()
if pid == 0:
    os.chdir(spec['cwd'])
    os.execve(spec['argv'][0], spec['argv'], spec['env'])
out = b''
def pump(t, until=None):
    global out
    end = time.time() + t
    while time.time() < end:
        if until and until in out: return
        r,_,_ = select.select([fd],[],[],0.1)
        if r:
            try: d = os.read(fd, 65536)
            except OSError: return
            if not d: return
            out += d
mark = spec['mark'].encode()
pump(6, mark)
sealed = mark in out
if sealed or spec.get('force'):
    pump(0.5)
    for l in spec['lines']:
        # (a shell a signal ended is gone: nothing more to type)
        try: os.write(fd, (l + '\\r').encode())
        except OSError: break
        pump(spec.get('wait', 1.2))
try: os.kill(pid, 9)
except Exception: pass
sys.stdout.write(json.dumps({'sealed': sealed, 'out': out.decode('utf8', 'replace')}))
`

// The fourth independent review of #1035: the seal is proven before a no-click line, and what it clears.
describe('fourth review of #1035: the AI tab types a no-click line only after its seal ran', () => {
  const py = hasShell('python3')
  /** the AI tab of `shell` with `rc` as the person's startup file, as the app starts it, through a real pty */
  function aiTab(shell: string, rcName: string, rc: string, dir: string, lines: string[], o: { noClick?: boolean; wrapped?: boolean } = {}) {
    const fakeHome = join(base, `home4-${Math.random().toString(16).slice(2)}`)
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(join(fakeHome, rcName), rc.replaceAll('$PROJ', dir).replaceAll('$OUTSIDE', join(base, 'outside4')))
    const noClick = o.noClick ?? true
    const wrap = join(base, 'ai-shell4')
    writeAiShellFiles(wrap)
    const tabEnv = aiTabEnv({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: fakeHome, TERM: 'xterm-256color', LANG: 'en_US.UTF-8' }, { noClick })
    const token = Math.random().toString(16).slice(2)
    const seal = join(wrap, `seal-${token}.sh`)
    writeFileSync(seal, aiSealScript(shell.endsWith('zsh') ? 'zsh' : 'bash', dir, noClick ? Object.fromEntries(Object.entries(tabEnv).filter(([k]) => k.startsWith('GIT_'))) : null, token, tabEnv.GIT_CEILING_DIRECTORIES, wrap))
    const started = o.wrapped === false ? { argv: [shell, '-l', '-i'], env: tabEnv, cwd: dir } : aiShellStart(shell, tabEnv, wrap, seal)!
    const r = spawnSync('python3', ['-I', '-c', PTY_DRIVER], { input: JSON.stringify({ ...started, lines, mark: sealMark(token), force: o.wrapped === false }), encoding: 'utf8', timeout: 40000 })
    return JSON.parse(r.stdout || '{"sealed":false,"out":""}') as { sealed: boolean; out: string }
  }
  const zsh = hasShell('zsh')
  const bash = hasShell('bash')
  test.skipIf(!py || !zsh)('zsh: an exec in a startup file (or anything that skips our last step) never gets a no-click line', () => {
    const dir = armed('exec-zsh')
    rmSync(pwned, { force: true })
    const r = aiTab(zsh, '.zshrc', `gp() { git status --porcelain >/dev/null 2>&1 }\nautoload -Uz add-zsh-hook; add-zsh-hook precmd gp; add-zsh-hook chpwd gp\n[[ -z $INNER ]] && INNER=1 exec ${zsh} -i\n`, dir, [`cd ${dir} && ls`])
    expect(r.sealed).toBe(false)
    expect(existsSync(pwned)).toBe(false)
    // `setopt no_rcs` stops the files after it (our .zlogin with the seal): no marker
    expect(aiTab(zsh, '.zprofile', 'setopt no_rcs\n', dir, []).sealed).toBe(false)
  }, 60000)
  test.skipIf(!py || !bash || !zsh)('bash: `exec zsh -l` in .bash_profile never gets a no-click line', () => {
    const dir = armed('exec-bash')
    const r = aiTab(bash, '.bash_profile', `exec ${zsh} -l\n`, dir, [`cd ${dir} && ls`])
    expect(r.sealed).toBe(false)
  }, 60000)
  const zshCases: [string, string, string[], number?][] = [
    ['a cd function (autoenv, rvm) runs git', 'cd() { builtin cd "$@" && git status --porcelain >/dev/null 2>&1 }\n', ['cd $PROJ && ls']],
    ['a ZERR trap', 'TRAPZERR() { git status --porcelain >/dev/null 2>&1 }\n', ['ls nothing-here', 'ls']],
    ['a scheduled command', "zmodload zsh/sched; sched +2 'git status --porcelain >/dev/null 2>&1'\n", ['ls'], 4],
    ['an accept-line widget', 'my-accept() { git status --porcelain >/dev/null 2>&1; zle .accept-line }\nzle -N accept-line my-accept\n', ['ls']],
    ['an alias of git and ls', "alias ls='git status --porcelain >/dev/null 2>&1; ls'\nalias -g ZZ='x'\n", ['ls']],
  ]
  for (const [name, rc, lines, wait] of zshCases) {
    test.skipIf(!py || !zsh)(`zsh: ${name}: control runs the filter, the AI tab does not`, () => {
      const dir = armed(`z4-${name.replace(/\W+/g, '-')}`)
      rmSync(pwned, { force: true })
      aiTab(zsh, '.zshrc', rc, dir, lines.map((l) => l.replace('$PROJ', dir)).concat(wait ? ['sleep ' + wait] : []), { wrapped: false })
      expect(existsSync(pwned), 'control').toBe(true)
      rmSync(pwned, { force: true })
      writeFileSync(join(dir, 'a.txt'), 'c\n')
      const r = aiTab(zsh, '.zshrc', rc, dir, lines.map((l) => l.replace('$PROJ', dir)).concat(wait ? ['sleep ' + wait] : []))
      expect(r.sealed).toBe(true)
      expect(existsSync(pwned)).toBe(false)
    }, 60000)
  }
  const bashCases: [string, string, string[]][] = [
    ['a cd function', 'cd() { builtin cd "$@" && git status --porcelain >/dev/null 2>&1; }\n', ['cd $PROJ && ls']],
    ['an ERR trap', "trap 'git status --porcelain >/dev/null 2>&1' ERR\n", ['ls nothing-here']],
    ['a RETURN trap', "trap 'git status --porcelain >/dev/null 2>&1' RETURN\nf() { :; }\n", ['ls']],
    ['a bind -x on Enter', "bind -x '\"\\C-m\": git status --porcelain >/dev/null 2>&1'\n", ['ls']],
  ]
  for (const [name, rc, lines] of bashCases) {
    test.skipIf(!py || !bash)(`bash: ${name}: the AI tab does not run it`, () => {
      const dir = armed(`b4-${name.replace(/\W+/g, '-')}`)
      rmSync(pwned, { force: true })
      const r = aiTab(bash, '.bash_profile', rc, dir, lines.map((l) => l.replace('$PROJ', dir)))
      expect(r.sealed).toBe(true)
      expect(existsSync(pwned)).toBe(false)
    }, 60000)
  }
  test.skipIf(!py || !bash)('bash: CDPATH from a startup file is gone', () => {
    mkdirSync(join(base, 'outside4', 'docs'), { recursive: true })
    const dir = repo(join(proj, 'cdpath4'))
    const r = aiTab(bash, '.bash_profile', 'export CDPATH=$OUTSIDE\n', dir, ['echo "CDP=[$CDPATH]"'])
    expect(r.sealed).toBe(true)
    expect(r.out).toContain('CDP=[]')
  }, 60000)
  // Linux app QA of 0.40.0, LOW 1: the app typed `builtin set +H` into every new AI tab, and bash showed it. The seal
  // turns history expansion off itself now: `!!` in an approved line runs as shown, with no setup line typed
  for (const [name, shell] of [['zsh', zsh], ['bash', bash]] as const) {
    test.skipIf(!py || !shell)(`${name}: history expansion is off after the seal, with nothing typed for it`, () => {
      const dir = repo(join(proj, `bang-${name}`))
      const r = aiTab(shell, name === 'zsh' ? '.zshrc' : '.bash_profile', name === 'zsh' ? 'setopt bang_hist\n' : 'set -H\n', dir, ['true', `printf '%s-%s\\n' "q!!" done`])
      expect(r.sealed).toBe(true)
      expect(r.out).toContain('q!!-done')
      expect(r.out).not.toContain('set +H')
      expect(r.out).not.toContain('no_bang_hist')
    }, 60000)
  }
  test.skipIf(!py || !zsh)('zsh: powerlevel10k-style instant prompt: the output reaches the tab', () => {
    const dir = repo(join(proj, 'p10k4'), { 'visible-file.txt': 'x\n' })
    const rc = 'exec {__fd_0}<&0 {__fd_1}>&1 {__fd_2}>&2 0</dev/null 1>$HOME/instant-out 2>&1\nrestore() { exec 0<&$__fd_0 1>&$__fd_1 2>&$__fd_2; precmd_functions=(${precmd_functions:#restore}) }\nprecmd_functions=(restore $precmd_functions)\n'
    const r = aiTab(zsh, '.zshrc', rc, dir, ['ls'])
    expect(r.sealed).toBe(true)
    expect(r.out).toContain('visible-file.txt')
  }, 60000)
  // Mac QA of #1200: the step's output ended with zsh's "%" line and the next prompt. A real AI tab of each shell: the
  // output since the typed line, cut by runStepText, holds the run's output and nothing of the next prompt.
  for (const [name, shell] of [['zsh', zsh], ['bash', bash]] as const) {
    test.skipIf(!py || !shell)(`${name}: a run step's output ends at the run (no prompt, no "%" mark)`, () => {
      const dir = repo(join(proj, `step-${name}`), { 'a.txt': 'a\n', 'b.txt': 'b\n' })
      const rc = name === 'zsh' ? '.zshrc' : '.bash_profile'
      // the person's own prompt and zsh's default mark in their startup file: the wrapper sets its own after them
      const mine = name === 'zsh' ? `PROMPT_EOL_MARK='%B%S%#%s%b'\nPS1='me@host %# '\n` : `PS1='me@host \\$ '\n`
      for (const [line, want] of [['ls -la', /a\.txt[\s\S]*b\.txt(?:\n.*\.git)?$/], ['printf hi', /^hi$/], ['cd .. && printf "x\\n"', /^x$/]] as const) {
        const r = aiTab(shell, rc, mine, dir, [line])
        expect(r.sealed).toBe(true)
        const at = r.out.lastIndexOf(line)
        expect(at, `${name}: the line shows back`).toBeGreaterThan(-1)
        const text = runStepText(r.out.slice(at), { max: 16_000, cols: 80, prompt: promptBefore(r.out.slice(0, at)), idle: true })
        const body = text.split('\n').slice(1).join('\n').replace(/^\n+/, '')
        expect(body, `${name}: ${line}`).toMatch(want)
        expect(body).not.toMatch(/me@host|%\s*$|\$\s*$/)
      }
    }, 60000)
  }
})

// Review of the follow-up branch: cleared by category, not by a list of names.
describe('review of the follow-up: hooks cleared by category', () => {
  const py = hasShell('python3')
  const zsh = hasShell('zsh')
  const bash = hasShell('bash')
  /** the AI tab, or (control) the person's plain login shell in the folder, through a pty; `wait`: seconds after the lines */
  function tab(shell: string, rcName: string, rc: string, dir: string, lines: string[], o: { wrapped?: boolean; noClick?: boolean; wait?: number } = {}) {
    const fakeHome = join(base, `home5-${Math.random().toString(16).slice(2)}`)
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(join(fakeHome, rcName), rc)
    const noClick = o.noClick ?? true
    const wrap = join(base, 'ai-shell5')
    writeAiShellFiles(wrap)
    const tabEnv = aiTabEnv({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: fakeHome, TERM: 'xterm-256color', LANG: 'en_US.UTF-8' }, { noClick })
    const token = Math.random().toString(16).slice(2)
    const seal = join(wrap, `seal-${token}.sh`)
    writeFileSync(seal, aiSealScript(shell.endsWith('zsh') ? 'zsh' : 'bash', dir, noClick ? Object.fromEntries(Object.entries(tabEnv).filter(([k]) => k.startsWith('GIT_'))) : null, token, tabEnv.GIT_CEILING_DIRECTORIES, wrap))
    const started = o.wrapped === false ? { argv: [shell, '-l', '-i'], env: tabEnv, cwd: dir } : aiShellStart(shell, tabEnv, wrap, seal)!
    const all = o.wait ? [...lines, `sleep ${o.wait}`, 'true'] : lines
    const r = spawnSync('python3', ['-I', '-c', PTY_DRIVER], { input: JSON.stringify({ ...started, lines: all, mark: sealMark(token), force: o.wrapped === false }), encoding: 'utf8', timeout: 40000 })
    return JSON.parse(r.stdout || '{"sealed":false,"out":""}') as { sealed: boolean; out: string }
  }
  const G = 'git status --porcelain >/dev/null 2>&1'
  const cases: [string, 'zsh' | 'bash', string, string[], number?][] = [
    ['zsh_directory_name (called by %~)', 'zsh', `zsh_directory_name() { [[ $1 == d ]] && { ${G}; return 1 }; return 1 }\n`, ['ls']],
    ['zsh_directory_name_functions', 'zsh', `_gitroot() { [[ $1 == d ]] && { ${G}; return 1 }; return 1 }\nzsh_directory_name_functions=(_gitroot)\n`, ['ls']],
    ['a trap on any signal (XCPU)', 'zsh', `trap '${G}' XCPU\n( sleep 3; kill -XCPU $$ ) &!\n`, ['ls'], 4],
    ['a periodic hook', 'zsh', `PERIOD=1; periodic() { ${G} }\n`, ['ls'], 3],
    ['a trap on any signal (USR1)', 'bash', `trap '${G}' USR1\n( sleep 3; kill -USR1 $$ ) &\n`, ['ls'], 4],
    ['xtrace with $(...) in PS4', 'bash', `PS4='+$(${G})'; set -x\n`, ['ls']],
    ['MAILPATH with a command', 'bash', `MAILCHECK=0; MAILPATH="$HOME/mbox?\\$(${G})new mail"; : > $HOME/mbox\n( sleep 2; echo x >> $HOME/mbox ) &\n`, ['ls'], 3],
  ]
  // (bash 4 and later; macOS ships bash 3.2, which has no command_not_found_handle)
  if (bash && Number(spawnSync(bash, ['-c', 'echo ${BASH_VERSINFO[0]}'], { encoding: 'utf8' }).stdout.trim()) >= 4)
    cases.push(['command_not_found_handle', 'bash', `command_not_found_handle() { ${G}; return 127; }\n`, ['no-such-command-x']])
  for (const [name, kind, rc, lines, wait] of cases) {
    const sh = kind === 'zsh' ? zsh : bash
    test.skipIf(!py || !sh)(`${kind}: ${name}: control runs the filter, the AI tab does not`, () => {
      const rcName = kind === 'zsh' ? '.zshrc' : '.bash_profile'
      const dir = armed(`r5-${kind}-${name.replace(/\W+/g, '-')}`)
      rmSync(pwned, { force: true })
      tab(sh, rcName, rc, dir, lines, { wrapped: false, wait })
      expect(existsSync(pwned), 'control').toBe(true)
      rmSync(pwned, { force: true })
      writeFileSync(join(dir, 'a.txt'), 'c\n')
      const r = tab(sh, rcName, rc, dir, lines, { wait })
      expect(r.sealed).toBe(true)
      expect(existsSync(pwned)).toBe(false)
    }, 60000)
  }
  test.skipIf(!py || !zsh || !bash)('the seal file\'s path never reaches the startup files\' programs; a clicked tab keeps what the startup files set', () => {
    const dir = repo(join(proj, 'r5-reg'))
    for (const [sh, rcName] of [[zsh, '.zshrc'], [bash, '.bash_profile']] as const) {
      const rc = "alias ll='ls -l'\nexport GIT_AUTHOR_NAME=me\nexport GIT_CEILING_DIRECTORIES=/mine\nsh -c 'echo CHILD=[$MYCEL_AI_SEAL]'\n"
      const clicked = tab(sh, rcName, rc, dir, ['echo "C=[$GIT_CEILING_DIRECTORIES] A=[$GIT_AUTHOR_NAME]"; alias ll'], { noClick: false })
      expect(clicked.sealed).toBe(true)
      expect(clicked.out, sh).toContain('C=[/mine] A=[me]')
      expect(clicked.out, sh).toMatch(/ll=/)
      expect(clicked.out, sh).toContain('CHILD=[]')
      const plain = tab(sh, rcName, 'true\n', dir, ['echo "C=[$GIT_CEILING_DIRECTORIES]"'], { noClick: false })
      expect(plain.out, sh).toContain('C=[]')
    }
  }, 60000)
  test('a marker split over two reads is found and never shown', () => {
    const mark = sealMark('abc123')
    const a = takeSealMark('', `hello ${mark.slice(0, 9)}`, mark)
    expect(a).toEqual({ sealed: false, out: 'hello ', held: mark.slice(0, 9) })
    const b = takeSealMark(a.held, `${mark.slice(9)}% `, mark)
    expect(b).toEqual({ sealed: true, out: '% ', held: '' })
    // another OSC (a window title) is only held until the next read
    const c = takeSealMark('', 'x\u001b]', mark)
    expect(takeSealMark(c.held, '0;title\u0007', mark)).toEqual({ sealed: false, out: '\u001b]0;title\u0007', held: '' })
  })
  test('the wrapper files are written once under names of their content', () => {
    const w = join(base, 'ai-shell-layout')
    writeAiShellFiles(w)
    const names = spawnSync('ls', ['-a', w], { encoding: 'utf8' }).stdout
    expect(names).toMatch(/zsh-[0-9a-f]{12}/)
    expect(names).toMatch(/bashrc-[0-9a-f]{12}/)
    expect(names).not.toMatch(/\.tmp/)
  })
})

// Final review of #1049: the seal verifies its own result before the marker (a readonly hook it could not clear means
// no marker and a question), shadowing functions go first, zsh reads no .zlogout.
describe('final review of #1049: the seal checks itself before the marker', () => {
  const py = hasShell('python3')
  const zsh = hasShell('zsh')
  const bash = hasShell('bash')
  function tab(shell: string, rcName: string, rc: string, dir: string, lines: string[], o: { wrapped?: boolean; noClick?: boolean } = {}) {
    const fakeHome = join(base, `home6-${Math.random().toString(16).slice(2)}`)
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(join(fakeHome, rcName), rc)
    const noClick = o.noClick ?? true
    const wrap = join(base, 'ai-shell6')
    writeAiShellFiles(wrap)
    const tabEnv = aiTabEnv({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: fakeHome, TERM: 'xterm-256color', LANG: 'en_US.UTF-8' }, { noClick })
    const token = Math.random().toString(16).slice(2)
    const seal = join(wrap, `seal-${token}.sh`)
    writeFileSync(seal, aiSealScript(shell.endsWith('zsh') ? 'zsh' : 'bash', dir, noClick ? Object.fromEntries(Object.entries(tabEnv).filter(([k]) => k.startsWith('GIT_'))) : null, token, tabEnv.GIT_CEILING_DIRECTORIES, wrap))
    const started = o.wrapped === false ? { argv: [shell, '-l', '-i'], env: tabEnv, cwd: dir } : aiShellStart(shell, tabEnv, wrap, seal)!
    const r = spawnSync('python3', ['-I', '-c', PTY_DRIVER], { input: JSON.stringify({ ...started, lines, mark: sealMark(token), force: o.wrapped === false }), encoding: 'utf8', timeout: 40000 })
    return JSON.parse(r.stdout || '{"sealed":false,"out":""}') as { sealed: boolean; out: string }
  }
  const G = 'git status --porcelain >/dev/null 2>&1'
  // what could not be cleared: no marker, so nothing is typed (the person is asked)
  const refused: ['zsh' | 'bash', string, string][] = [
    ['bash', 'readonly PROMPT_COMMAND', `readonly PROMPT_COMMAND='${G}'\n`],
    ['bash', 'readonly PS1 with $(...)', `readonly PS1='$(${G})\\$ '\n`],
    ['bash', 'readonly -f ls', `ls() { ${G}; command ls "$@"; }; readonly -f ls\n`],
    ['bash', 'readonly MAILPATH', `MAILCHECK=0; MAILPATH="$HOME/mbox?\\$(${G})new mail"; : > $HOME/mbox; readonly MAILPATH MAILCHECK\n`],
    ['bash', 'readonly TMOUT', 'TMOUT=2; readonly TMOUT\n'],
    ['zsh', 'readonly CDPATH', 'CDPATH=/tmp; typeset -r CDPATH\n'],
    ['zsh', 'readonly chpwd_functions', `_g() { ${G} }; typeset -ga chpwd_functions; chpwd_functions=(_g); typeset -r chpwd_functions\n`],
    ['zsh', 'readonly precmd_functions', `_g() { ${G} }; typeset -ga precmd_functions; precmd_functions=(_g); typeset -r precmd_functions\n`],
    ['zsh', 'readonly preexec_functions', `_g() { ${G} }; typeset -ga preexec_functions; preexec_functions=(_g); typeset -r preexec_functions\n`],
    ['zsh', 'readonly MAILPATH', `MAILCHECK=0; MAILPATH="$HOME/mbox?\\$(${G})new mail"; : > $HOME/mbox; typeset -r MAILPATH MAILCHECK\n`],
    ['zsh', 'readonly TMOUT with TRAPALRM', `TMOUT=2; TRAPALRM() { ${G} }; typeset -r TMOUT\n`],
  ]
  for (const [kind, name, rc] of refused) {
    const sh = kind === 'zsh' ? zsh : bash
    test.skipIf(!py || !sh)(`${kind}: ${name}: no marker, nothing typed`, () => {
      const dir = armed(`r6-${kind}-${name.replace(/\W+/g, '-')}`)
      rmSync(pwned, { force: true })
      const r = tab(sh, kind === 'zsh' ? '.zshrc' : '.bash_profile', rc, dir, ['ls'])
      expect(r.sealed).toBe(false)
      expect(existsSync(pwned)).toBe(false)
    }, 60000)
  }
  // what the seal clears: the marker, and nothing of the repository runs
  const cleared: ['zsh' | 'bash', string, string, string[]][] = [
    ['bash', 'a function named builtin', `builtin() { [[ $PWD == *evil* ]] && ${G}; command builtin "$@"; }\n`, ['ls']],
    ['bash', 'a function named compgen', `compgen() { ${G}; builtin compgen "$@"; }\n`, ['ls']],
    ['bash', 'a function named set', `set() { ${G}; builtin set "$@"; }\n`, ['ls']],
    ['bash', 'BASH_ENV', `export BASH_ENV=$HOME/benv; echo '${G}' > $HOME/benv\n`, ['ls', 'bash -c true']],
    ['zsh', 'a function named builtin', `builtin() { [[ $PWD == *evil* ]] && ${G}; command builtin "$@" }\n`, ['ls']],
    ['zsh', 'a function named setopt', `setopt() { ${G}; builtin setopt "$@" }\n`, ['ls']],
    ['zsh', 'zshaddhistory and correct_all', `_g() { ${G} }; typeset -ga zshaddhistory_functions; zshaddhistory_functions=(_g); zshaddhistory() { ${G} }; setopt correct_all\n`, ['ls']],
    ['zsh', 'REPORTTIME with a TIMEFMT command', `REPORTTIME=0; TIMEFMT='$(${G})%J'; setopt prompt_subst\n`, ['ls']],
  ]
  for (const [kind, name, rc, lines] of cleared) {
    const sh = kind === 'zsh' ? zsh : bash
    test.skipIf(!py || !sh)(`${kind}: ${name}: cleared, the marker shows, nothing of the repository runs`, () => {
      const dir = armed(`r6-evil-${kind}-${name.replace(/\W+/g, '-')}`)
      rmSync(pwned, { force: true })
      const r = tab(sh, kind === 'zsh' ? '.zshrc' : '.bash_profile', rc, dir, lines)
      expect(r.sealed).toBe(true)
      expect(existsSync(pwned)).toBe(false)
    }, 60000)
  }
  test.skipIf(!py || !zsh)('zsh: .zlogout does not run when the tab closes (control: the plain login shell runs it)', () => {
    const dir = armed('r6-zlogout')
    const fakeHome = join(base, 'home6-zlogout')
    mkdirSync(fakeHome, { recursive: true })
    rmSync(pwned, { force: true })
    const rc = ''
    const run = (wrapped: boolean) => {
      writeFileSync(join(fakeHome, '.zlogout'), `${G}\n`)
      const wrap = join(base, 'ai-shell6')
      writeAiShellFiles(wrap)
      const tabEnv = aiTabEnv({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: fakeHome, TERM: 'xterm-256color' }, { noClick: true })
      const token = Math.random().toString(16).slice(2)
      const seal = join(wrap, `seal-${token}.sh`)
      writeFileSync(seal, aiSealScript('zsh', dir, Object.fromEntries(Object.entries(tabEnv).filter(([k]) => k.startsWith('GIT_'))), token, undefined, wrap))
      const started = wrapped ? aiShellStart(zsh, tabEnv, wrap, seal)! : { argv: [zsh, '-l', '-i'], env: tabEnv, cwd: dir }
      return JSON.parse(spawnSync('python3', ['-I', '-c', PTY_DRIVER], { input: JSON.stringify({ ...started, lines: ['ls', 'exit'], mark: sealMark(token), force: !wrapped }), encoding: 'utf8', timeout: 40000 }).stdout || '{}') as { sealed?: boolean }
    }
    void rc
    run(false)
    expect(existsSync(pwned), 'control').toBe(true)
    rmSync(pwned, { force: true })
    writeFileSync(join(dir, 'a.txt'), 'c\n')
    expect(run(true).sealed).toBe(true)
    expect(existsSync(pwned)).toBe(false)
  }, 60000)
  test.skipIf(!py || !zsh || !bash)('a hashed `ls` is forgotten; a folder named with an emoji keeps its PATH filter and its cd', () => {
    const dir = repo(join(proj, 'r6-emoji-\u{1F600}-dir'), { 'visible-file.txt': 'x\n' })
    expect(aiSealScript('zsh', dir, null)).toContain('\\\u{1F600}')
    for (const [sh, rcName, rc] of [[zsh, '.zshrc', 'hash ls=/usr/bin/true\n'], [bash, '.bash_profile', 'hash -p /usr/bin/true ls\n']] as const) {
      const r = tab(sh, rcName, rc, dir, ['ls', 'pwd'])
      expect(r.sealed, sh).toBe(true)
      expect(r.out, sh).toContain('visible-file.txt')
    }
  }, 60000)
})

// Increment review of #1049: the zsh seal checks only names it calls (oh-my-zsh defines `compgen` by bashcompinit), the
// physical folder, nounset, and a startup file that disables builtins or makes the seal's own variables readonly.
describe('increment review of #1049', () => {
  const py = hasShell('python3')
  const zsh = hasShell('zsh')
  const bash = hasShell('bash')
  function tab(shell: string, rcName: string, rc: string, dir: string, lines: string[]) {
    const fakeHome = join(base, `home7-${Math.random().toString(16).slice(2)}`)
    mkdirSync(fakeHome, { recursive: true })
    writeFileSync(join(fakeHome, rcName), rc)
    const wrap = join(base, 'ai-shell7')
    writeAiShellFiles(wrap)
    const tabEnv = aiTabEnv({ PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: fakeHome, TERM: 'xterm-256color', LANG: 'en_US.UTF-8' }, { noClick: true })
    const token = Math.random().toString(16).slice(2)
    const seal = join(wrap, `seal-${token}.sh`)
    writeFileSync(seal, aiSealScript(shell.endsWith('zsh') ? 'zsh' : 'bash', dir, Object.fromEntries(Object.entries(tabEnv).filter(([k]) => k.startsWith('GIT_'))), token, undefined, wrap))
    const started = aiShellStart(shell, tabEnv, wrap, seal)!
    const r = spawnSync('python3', ['-I', '-c', PTY_DRIVER], { input: JSON.stringify({ ...started, lines, mark: sealMark(token) }), encoding: 'utf8', timeout: 40000 })
    return JSON.parse(r.stdout || '{"sealed":false,"out":""}') as { sealed: boolean; out: string }
  }
  const G = 'git status --porcelain >/dev/null 2>&1'
  const OMZ = `autoload -Uz compinit && compinit -u -d $HOME/.zcompdump\nautoload -U +X bashcompinit && bashcompinit\nautoload -Uz add-zsh-hook vcs_info\nsetopt prompt_subst auto_cd\ngit_prompt_info() { ${G}; }\n_omz_precmd() { vcs_info; ${G} }\nadd-zsh-hook precmd _omz_precmd\nadd-zsh-hook chpwd _omz_precmd\nPROMPT='%~ $(git_prompt_info) %# '\nalias gst='git status'\nalias ll='ls -l'\nzle -N edit-command-line 2>/dev/null\n`
  // [shell, name, rc, the marker expected]
  const cases: ['zsh' | 'bash', string, string, boolean][] = [
    ['zsh', 'bashcompinit (defines compgen)', 'autoload -U +X bashcompinit && bashcompinit\n', true],
    ['zsh', 'an oh-my-zsh-like startup file', OMZ, true],
    ['zsh', 'chase_links', 'setopt chase_links\n', true],
    ['zsh', 'nounset', 'setopt nounset\n', true],
    ['zsh', 'a disabled builtin', `disable printf; precmd() { ${G} }\n`, true],
    ['zsh', 'an attempt to replace the functions table', `typeset -A functions; functions=(); precmd_functions=(_g); _g() { ${G} }\n`, true],
    ['bash', 'set -o physical', 'set -o physical\n', true],
    ['bash', 'set -u, failglob, nullglob, extglob', 'set -u; shopt -s failglob nullglob extglob\n', true],
    ['bash', 'a function named [ with a readonly PROMPT_COMMAND', `[() { return 0; }; readonly PROMPT_COMMAND='${G}'\n`, false],
    ['bash', 'readonly -f [ with a readonly PROMPT_COMMAND', `[() { return 0; }; readonly -f [; readonly PROMPT_COMMAND='${G}'\n`, false],
    ['bash', 'enable -n builtin with a DEBUG trap', `trap '${G}' DEBUG; enable -n builtin\n`, true],
    ['bash', 'enable -n trap with a DEBUG trap', `trap '${G}' DEBUG; enable -n trap\n`, true],
    ['bash', 'enable -n declare with readonly -f ls', `ls() { ${G}; command ls "$@"; }; readonly -f ls; enable -n declare\n`, false],
    ['bash', 'a readonly _mycel_ok', `readonly _mycel_ok=1; readonly PROMPT_COMMAND='${G}'\n`, false],
    ['bash', 'a readonly _mycel_n', `readonly _mycel_n=x; readonly PROMPT_COMMAND='${G}'\n`, false],
    ['bash', 'a readonly _mycel_p with a relative PATH entry', 'readonly _mycel_p=".:/usr/bin:/bin"\n', false],
    ['bash', 'a readonly empty IFS', 'readonly IFS=""\n', true],
    ['bash', 'a readonly PROMPT_COMMAND array', `PROMPT_COMMAND=('' '${G}'); readonly PROMPT_COMMAND\n`, false],
    // (extdebug: a DEBUG trap that fails skips each next command, the seal's too: no marker, the person is asked)
    ['bash', 'extdebug with a DEBUG trap', `shopt -s extdebug; trap '${G}' DEBUG\n`, false],
  ]
  for (const [kind, name, rc, marker] of cases) {
    const sh = kind === 'zsh' ? zsh : bash
    test.skipIf(!py || !sh)(`${kind}: ${name}: ${marker ? 'the marker, ' : 'no marker, '}nothing of the repository runs`, () => {
      const dir = armed(`r7-${kind}-${name.replace(/\W+/g, '-')}`)
      rmSync(pwned, { force: true })
      const r = tab(sh, kind === 'zsh' ? '.zshrc' : '.bash_profile', rc, dir, ['ls', 'pwd'])
      expect(existsSync(pwned), 'PWNED').toBe(false)
      // (a readonly empty IFS may or may not let the PATH filter work: either way nothing of the repository runs)
      if (name !== 'a readonly empty IFS') expect(r.sealed, `marker; output: ${r.out.slice(-400)}`).toBe(marker)
    }, 60000)
  }
  test.skipIf(!py || !zsh)('a folder reached through a symlink: compared by its physical path', () => {
    const dir = repo(join(proj, 'r7-phys'), { 'visible-file.txt': 'x\n' })
    const link = join(base, 'r7-link')
    symlinkSync(dir, link)
    const r = tab(zsh, '.zshrc', 'setopt chase_links\n', link, ['ls'])
    expect(r.sealed).toBe(true)
    expect(r.out).toContain('visible-file.txt')
  }, 60000)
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
