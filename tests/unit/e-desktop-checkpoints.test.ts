// Local Claude Code checkpoints, the desktop app's git recipe (docs/decisions/20261208-local-claude-checkpoints.md;
// desktop/src/common/checkpoints.ts, common/git-safe.ts) on temporary repositories: capture never touches the person's
// index, HEAD or stash and runs nothing the repository names; untracked, ignored, binary, big and nested-repository
// files; a folder that is not a repository; the diff stat and the full diff; Undo puts back only what the turns changed,
// refuses on edits outside them (between turns, since the last, another chat), never removes an ignored file or a
// folder; pruning, per-folder refs, the time box and its leftovers.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Checkpoints, chatRefPrefix, CHECKPOINT_REF_ROOT } from '../../desktop/src/common/checkpoints'
import { safeGitEnv } from '../../desktop/src/common/git-safe'

setDefaultTimeout(30_000)
const CHAT = '01900000-0000-7000-8000-0000000000bb'
const OTHER = '01900000-0000-7000-8000-0000000000cc'
const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
const env = safeGitEnv(process.env)
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
const w = (dir: string, p: string, s: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s) }
const r = (dir: string, p: string) => fs.readFileSync(path.join(dir, p), 'utf8')
const has = (dir: string, p: string) => fs.existsSync(path.join(dir, p))
const tmpDir = (tag: string) => { const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), tag))); cleanup.push(() => fs.rmSync(d, { recursive: true, force: true })); return d }

function repo(): string {
  const d = tmpDir('ckpt-')
  git(d, 'init', '-q', '-b', 'main')
  git(d, 'config', 'user.email', 't@example.com')
  git(d, 'config', 'user.name', 'T')
  git(d, 'config', 'commit.gpgsign', 'false')
  w(d, 'src/a.ts', 'export const a = 1\n')
  w(d, 'README.md', '# shop\n')
  w(d, '.gitignore', '*.log\nnode_modules/\n.env\n')
  git(d, 'add', '-A')
  git(d, 'commit', '-q', '-m', 'init')
  return d
}
/** the person's git state: index content, HEAD, branch, stash */
const state = (d: string) => ({ index: fs.readFileSync(path.join(d, '.git/index')).toString('base64'), head: git(d, 'rev-parse', 'HEAD'), branch: git(d, 'symbolic-ref', 'HEAD'), stash: git(d, 'stash', 'list'), status: git(d, 'status', '--porcelain') })
/** a turn of `chat`: its "before" checkpoint, the AI's edits, its "after" checkpoint */
async function turn(d: string, cp: Checkpoints, edit: () => void, chat = CHAT) {
  const a = await cp.capture(d, chat) as { n: number }
  expect(a.n).toBeNumber()
  edit()
  const b = await cp.capture(d, chat, a.n) as { n: number }
  expect(b.n).toBeNumber()
  return { before: a.n, after: b.n }
}

describe('capture', () => {
  test('writes a hidden ref; the index, HEAD, branch and stash stay as they were', async () => {
    const d = repo()
    w(d, 'staged.txt', 'staged\n')
    git(d, 'add', 'staged.txt')
    w(d, 'src/a.ts', 'export const a = 2\n')
    w(d, 'stash-me.txt', 'x\n')
    git(d, 'stash', 'push', '-u', '-q', '-m', 'mine', '--', 'stash-me.txt')
    const was = state(d)
    const cp = new Checkpoints()
    const c = await cp.capture(d, CHAT)
    expect(c).toMatchObject({ n: 0 })
    expect(state(d)).toEqual(was)
    const prefix = chatRefPrefix(d, CHAT)
    expect(prefix).toMatch(/^refs\/mycel\/checkpoints\/[0-9a-f]{16}\/01900000-0000-7000-8000-0000000000bb\/$/)
    expect(git(d, 'for-each-ref', '--format=%(refname)', prefix).split('\n').sort()).toEqual([`${prefix}0`, `${prefix}kept/0`])
    expect(git(d, 'rev-parse', `${prefix}0^`)).toBe(was.head)
    const c2 = await cp.capture(d, CHAT)
    expect(c2).toMatchObject({ n: 1 })
    expect(git(d, 'rev-parse', `${prefix}1^`)).toBe((c as { commit: string }).commit)
    expect(git(d, 'show', `${prefix}0:src/a.ts`)).toBe('export const a = 2')
    expect(git(d, 'show', `${prefix}0:staged.txt`)).toBe('staged')
    expect(fs.readdirSync(path.join(d, '.git')).filter((f) => f.startsWith('mycel-checkpoint-index'))).toEqual([])
    expect(state(d)).toEqual(was)
  })

  test('untracked files are captured; ignored files, nested repositories and big files are not (and are listed as kept)', async () => {
    const d = repo()
    w(d, 'new/b.ts', 'b\n')
    w(d, 'debug.log', 'log\n')
    w(d, 'node_modules/x/index.js', 'x\n')
    w(d, 'vendor/lib/x.txt', 'x\n')
    git(path.join(d, 'vendor/lib'), 'init', '-q')
    w(d, 'video.mov', Buffer.alloc(2048, 1))
    const c = await new Checkpoints({ maxFileBytes: 1024 }).capture(d, CHAT) as { commit: string; n: number }
    const files = git(d, 'ls-tree', '-r', '--name-only', c.commit).split('\n')
    expect(files).toContain('new/b.ts')
    for (const no of ['debug.log', 'video.mov']) expect(files).not.toContain(no)
    expect(files.some((f) => f.startsWith('node_modules') || f.startsWith('vendor'))).toBe(false)
    expect(git(d, 'ls-tree', '-r', c.commit).includes('160000')).toBe(false)
    const kept = execFileSync('git', ['cat-file', 'blob', `${chatRefPrefix(d, CHAT)}kept/0`], { cwd: d, env }).toString().split('\0')
    expect(kept).toEqual(expect.arrayContaining(['debug.log', 'node_modules/', 'vendor/lib/']))
    expect(kept.some((e) => /^\u0001\d+:\d+\u0001video\.mov$/.test(e))).toBe(true)
  })

  test('a folder that is not a git repository, a refused chat id', async () => {
    const d = tmpDir('ckpt-plain-')
    w(d, 'a.txt', 'a')
    const cp = new Checkpoints({ env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(d) } })
    // (GIT_* are dropped from git's environment: the parent folder is not a repository here anyway)
    expect(await cp.capture(d, CHAT)).toEqual({ skip: 'not_git' })
    expect(await new Checkpoints().capture(repo(), '../x')).toEqual({ skip: 'failed' })
  })

  test('too many untracked files, too many new bytes, a file git cannot read, and the time box with its leftovers', async () => {
    const d = repo()
    for (let i = 0; i < 30; i++) w(d, `gen/f${i}.txt`, String(i))
    expect(await new Checkpoints({ maxUntracked: 10 }).capture(d, CHAT)).toEqual({ skip: 'too_big' })
    expect(await new Checkpoints({ maxNewBytes: 20 }).capture(d, CHAT)).toEqual({ skip: 'too_big' })
    if (process.getuid?.() !== 0) {
      w(d, 'secret.txt', 'x')
      fs.chmodSync(path.join(d, 'secret.txt'), 0o000)
      expect(await new Checkpoints().capture(d, CHAT)).toEqual({ skip: 'failed' })
      fs.chmodSync(path.join(d, 'secret.txt'), 0o644)
    }
    // a git that never answers: skipped at the deadline, not waited for
    const bin = tmpDir('ckpt-bin-')
    const slow = path.join(bin, 'git')
    fs.writeFileSync(slow, '#!/bin/sh\nsleep 30\n', { mode: 0o755 })
    const t0 = Date.now()
    expect(await new Checkpoints({ git: slow, timeoutMs: 300 }).capture(d, CHAT)).toEqual({ skip: 'timeout' })
    expect(Date.now() - t0).toBeLessThan(5000)
    // what a killed capture leaves (an index and its lock) goes with the next one
    w(d, '.git/mycel-checkpoint-index-dead', 'x')
    w(d, '.git/mycel-checkpoint-index-dead.lock', 'x')
    expect(await new Checkpoints().capture(d, CHAT)).toMatchObject({ n: 0 })
    expect(fs.readdirSync(path.join(d, '.git')).filter((f) => f.startsWith('mycel-checkpoint-index'))).toEqual([])
  })

  test('nothing the repository names runs: hooks, fsmonitor, a filter, a git planted in the folder', async () => {
    const d = repo()
    const marks = tmpDir('ckpt-marks-')
    const script = (name: string) => { const f = path.join(marks, `${name}.sh`); fs.writeFileSync(f, `#!/bin/sh\ntouch "${marks}/${name}.ran"\ncat\n`, { mode: 0o755 }); return f }
    w(d, '.git/hooks/post-index-change', `#!/bin/sh\ntouch "${marks}/hook.ran"\n`)
    fs.chmodSync(path.join(d, '.git/hooks/post-index-change'), 0o755)
    git(d, 'config', 'core.fsmonitor', script('fsmonitor'))
    git(d, 'config', 'filter.evil.clean', script('clean'))
    git(d, 'config', 'filter.evil.smudge', script('smudge'))
    git(d, 'config', 'filter.evil.required', 'true')
    w(d, '.gitattributes', '*.txt filter=evil\n')
    w(d, 'notes.txt', 'plain\n')
    // a `git` in the folder, and PATH naming the folder and "." first
    w(d, 'git', `#!/bin/sh\ntouch "${marks}/fakegit.ran"\nexit 1\n`)
    fs.chmodSync(path.join(d, 'git'), 0o755)
    const realGit = path.dirname(execFileSync('/usr/bin/env', ['which', 'git'], { encoding: 'utf8' }).trim())
    const cp = new Checkpoints({ env: { ...process.env, PATH: `.:${d}:${realGit}:/usr/bin:/bin` } })
    const t = await turn(d, cp, () => w(d, 'notes.txt', 'changed\n'))
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(d, 'notes.txt')).toBe('plain\n')
    expect(fs.readdirSync(marks).filter((f) => f.endsWith('.ran'))).toEqual([])
  })

  test('captures of one folder are one at a time (their numbers never clash)', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const got = await Promise.all([cp.capture(d, CHAT), new Checkpoints().capture(d, CHAT), cp.capture(d, CHAT)])
    expect(got.map((x) => (x as { n: number }).n).sort()).toEqual([0, 1, 2])
  })

  test('pruning keeps the last N per chat; forget removes this folder\'s refs only', async () => {
    const d = repo()
    const sub = path.join(d, 'src')
    const cp = new Checkpoints({ keep: 3 })
    for (let i = 0; i < 5; i++) { w(d, 'n.txt', String(i)); await cp.capture(d, CHAT) }
    expect((await cp.list(d, CHAT)).map((x) => x.n)).toEqual([2, 3, 4])
    expect(git(d, 'for-each-ref', '--format=%(refname)', `${chatRefPrefix(d, CHAT)}kept/`).split('\n').length).toBe(3)
    await cp.capture(d, OTHER)
    await cp.capture(sub, CHAT)
    expect(await cp.forget(d, CHAT)).toBe(3)
    expect(await cp.list(d, CHAT)).toEqual([])
    expect((await cp.list(d, OTHER)).length).toBe(1)
    // the folder unlinked: its refs go, the subfolder's (another linked folder) stay
    expect(await cp.forget(d)).toBe(1)
    expect((await cp.list(sub, CHAT)).length).toBe(1)
    expect(git(d, 'for-each-ref', '--format=%(refname)', `${CHECKPOINT_REF_ROOT}/`).split('\n').every((x) => x.startsWith(chatRefPrefix(sub, CHAT)))).toBe(true)
  })
})

describe('diff', () => {
  test('the diff stat: changed, added, deleted, renamed and binary files with line counts; the full diff', async () => {
    const d = repo()
    w(d, 'old-name.txt', 'one\ntwo\nthree\nfour\nfive\n')
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'more')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => {
      w(d, 'src/a.ts', 'export const a = 1\nexport const b = 2\n')
      w(d, 'src/new.ts', 'x\ny\n')
      fs.rmSync(path.join(d, 'README.md'))
      fs.renameSync(path.join(d, 'old-name.txt'), path.join(d, 'new-name.txt'))
      w(d, 'logo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 1, 2, 3, 0, 255]))
    })
    const s = await cp.stat(d, CHAT, t.before, t.after)
    const by = Object.fromEntries(s.files.map((f) => [f.path, f]))
    expect(by['src/a.ts']).toMatchObject({ status: 'M', add: 1, del: 0 })
    expect(by['src/new.ts']).toMatchObject({ status: 'A', add: 2, del: 0 })
    expect(by['README.md']).toMatchObject({ status: 'D', add: 0, del: 1 })
    expect(by['new-name.txt']).toMatchObject({ status: 'R', from: 'old-name.txt', add: 0, del: 0 })
    expect(by['logo.png']).toMatchObject({ status: 'A', binary: true })
    expect(s).toMatchObject({ count: 5, add: 3, del: 1 })
    const diff = await cp.diff(d, CHAT, t.before, t.after)
    if (!diff.ok) throw new Error('no diff')
    const a = diff.files.find((f) => f.path === 'src/a.ts')!
    expect(a.patch).toStartWith('@@')
    expect(a.patch).toContain('+export const b = 2')
    expect(diff.files.find((f) => f.path === 'logo.png')).toMatchObject({ binary: true, patch: '' })
    expect(await cp.diff(d, CHAT, 99, 100)).toEqual({ ok: false, code: 'gone' })
  })

  test('the folder may be a subfolder of the repository: paths are the folder\'s', async () => {
    const d = repo()
    const sub = path.join(d, 'src')
    const cp = new Checkpoints()
    const t = await turn(sub, cp, () => { w(sub, 'a.ts', 'changed\n'); w(d, 'README.md', 'outside\n') })
    expect((await cp.stat(sub, CHAT, t.before, t.after)).files.map((f) => f.path)).toEqual(['a.ts'])
    // Undo in the subfolder never reaches outside it
    expect(await cp.undo(sub, CHAT, t.before)).toEqual({ ok: true })
    expect(r(sub, 'a.ts')).toBe('export const a = 1\n')
    expect(r(d, 'README.md')).toBe('outside\n')
  })
})

describe('undo', () => {
  test('restores changed and deleted files and removes created ones; the index stays', async () => {
    const d = repo()
    w(d, 'staged.txt', 'mine\n')
    git(d, 'add', 'staged.txt')
    w(d, 'debug.log', 'keep me\n')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => {
      w(d, 'src/a.ts', 'broken\n')
      fs.rmSync(path.join(d, 'README.md'))
      w(d, 'deep/new/dir/file.ts', 'new\n')
      w(d, 'logo.png', Buffer.from([0, 1, 2, 255]))
      w(d, 'debug.log', 'the AI wrote this\n')
    })
    const was = state(d).index
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(d, 'src/a.ts')).toBe('export const a = 1\n')
    expect(r(d, 'README.md')).toBe('# shop\n')
    expect(has(d, 'deep')).toBe(false)
    expect(has(d, 'logo.png')).toBe(false)
    expect(r(d, 'staged.txt')).toBe('mine\n')
    // ignored files are not captured, so not restored or removed
    expect(r(d, 'debug.log')).toBe('the AI wrote this\n')
    expect(state(d).index).toBe(was)
    expect(git(d, 'diff', '--cached', '--name-only')).toBe('staged.txt')
    // undone: not again
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: false, code: 'gone' })
  })

  test('undoing an older turn undoes every later one', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t1 = await turn(d, cp, () => w(d, 'one.txt', '1'))
    await turn(d, cp, () => w(d, 'two.txt', '2'))
    expect(await cp.undo(d, CHAT, t1.before)).toEqual({ ok: true })
    expect(has(d, 'one.txt')).toBe(false)
    expect(has(d, 'two.txt')).toBe(false)
  })

  test('a file the person made between two turns stays (review repro: it was deleted)', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t1 = await turn(d, cp, () => w(d, 'src/a.ts', 'turn 1\n'))
    w(d, 'notes.md', 'mine, between the turns\n')
    await turn(d, cp, () => w(d, 'src/b.ts', 'turn 2\n'))
    expect(await cp.undo(d, CHAT, t1.before)).toEqual({ ok: true })
    expect(r(d, 'notes.md')).toBe('mine, between the turns\n')
    expect(r(d, 'src/a.ts')).toBe('export const a = 1\n')
    expect(has(d, 'src/b.ts')).toBe(false)
  })

  test('a file a turn changed and the person changed between turns: refused, listed', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t1 = await turn(d, cp, () => w(d, 'src/a.ts', 'turn 1\n'))
    w(d, 'src/a.ts', 'my fix after turn 1\n')
    await turn(d, cp, () => w(d, 'src/a.ts', 'turn 2\n'))
    expect(await cp.undo(d, CHAT, t1.before)).toEqual({ ok: false, code: 'changed', files: ['src/a.ts'], removes: [] })
    expect(r(d, 'src/a.ts')).toBe('turn 2\n')
  })

  test('since the last checkpoint: refused with the files; Undo anyway overwrites only the turns\' own files', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => w(d, 'src/a.ts', 'by the AI\n'))
    w(d, 'src/a.ts', 'by the AI, then me\n')
    w(d, 'notes.md', 'mine, after the turn\n')
    w(d, 'README.md', 'edited by me\n')
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: false, code: 'changed', files: ['src/a.ts'], removes: [] })
    expect(r(d, 'src/a.ts')).toBe('by the AI, then me\n')
    expect(await cp.undo(d, CHAT, t.before, true)).toEqual({ ok: true })
    expect(r(d, 'src/a.ts')).toBe('export const a = 1\n')
    expect(r(d, 'notes.md')).toBe('mine, after the turn\n')
    expect(r(d, 'README.md')).toBe('edited by me\n')
    expect(await cp.undo(d, CHAT, 999)).toEqual({ ok: false, code: 'gone' })
  })

  test('another chat on the same folder: its files stay; a file both touched is a conflict', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => w(d, 'src/a.ts', 'chat A\n'))
    await turn(d, cp, () => { w(d, 'src/other.ts', 'chat B\n'); w(d, 'README.md', 'chat B\n') }, OTHER)
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(d, 'src/a.ts')).toBe('export const a = 1\n')
    expect(r(d, 'src/other.ts')).toBe('chat B\n')
    expect(r(d, 'README.md')).toBe('chat B\n')
    const t2 = await turn(d, cp, () => w(d, 'src/a.ts', 'chat A again\n'))
    await turn(d, cp, () => w(d, 'src/a.ts', 'chat B on A\'s file\n'), OTHER)
    expect(await cp.undo(d, CHAT, t2.before)).toEqual({ ok: false, code: 'changed', files: ['src/a.ts'], removes: [] })
  })

  test('an ignored file a turn exposed (it emptied .gitignore) is never removed (review repro: .env deleted)', async () => {
    const d = repo()
    w(d, '.env', 'SECRET=1\n')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => w(d, '.gitignore', ''))
    // the .env entered the "after" checkpoint as added
    expect((await cp.stat(d, CHAT, t.before, t.after)).files.map((f) => f.path).sort()).toEqual(['.env', '.gitignore'])
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(d, '.gitignore')).toBe('*.log\nnode_modules/\n.env\n')
    expect(r(d, '.env')).toBe('SECRET=1\n')
  })

  test('a big file that was left out before the turn is never removed; one a turn changed is said not undone', async () => {
    const d = repo()
    w(d, 'data.bin', Buffer.alloc(4096, 7))
    w(d, 'film.mov', Buffer.alloc(4096, 1))
    const cp = new Checkpoints({ maxFileBytes: 1024 })
    // the turn shrinks one under the cap (it shows as added) and changes the other (still too big)
    const t = await turn(d, cp, () => { w(d, 'data.bin', 'small'); w(d, 'film.mov', Buffer.alloc(8192, 2)) })
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true, tooLarge: ['data.bin', 'film.mov'] })
    expect(r(d, 'data.bin')).toBe('small')
    expect(fs.statSync(path.join(d, 'film.mov')).size).toBe(8192)
  })

  test('a case-only rename (a case-insensitive disk too): never lost; an untracked file comes back under its old name', async () => {
    const d = repo()
    w(d, 'tracked.txt', 'tracked\n')
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'tracked')
    w(d, 'notes.txt', 'keep me\n')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => {
      fs.renameSync(path.join(d, 'notes.txt'), path.join(d, 'Notes.txt'))
      fs.renameSync(path.join(d, 'tracked.txt'), path.join(d, 'Tracked.txt'))
    })
    const u = await cp.undo(d, CHAT, t.before)
    expect(u.ok).toBe(true)
    const names = fs.readdirSync(d)
    expect(names).toContain('notes.txt')
    expect(names).not.toContain('Notes.txt')
    expect(r(d, 'notes.txt')).toBe('keep me\n')
    // the tracked one: its content is there under one of the names, whatever git took the rename for
    const tracked = names.find((n) => n.toLowerCase() === 'tracked.txt')!
    expect(r(d, tracked)).toBe('tracked\n')
  })

  test('a tracked file renamed by case and edited: the turn\'s name goes, the old name and content come back', async () => {
    const d = repo()
    w(d, 'a.txt', 'before\n')
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'a')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => { fs.renameSync(path.join(d, 'a.txt'), path.join(d, 'A.txt')); w(d, 'A.txt', 'after, by the turn\n') })
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(fs.readdirSync(d)).toContain('a.txt')
    expect(fs.readdirSync(d)).not.toContain('A.txt')
    expect(r(d, 'a.txt')).toBe('before\n')
  })

  test('submodules a turn moved or edited inside: not undone, said so', async () => {
    const d = repo()
    const inner = path.join(d, 'lib')
    w(inner, 'x.txt', 'one\n')
    git(inner, 'init', '-q', '-b', 'main')
    git(inner, 'config', 'user.email', 't@example.com'); git(inner, 'config', 'user.name', 'T'); git(inner, 'config', 'commit.gpgsign', 'false')
    git(inner, 'add', '-A'); git(inner, 'commit', '-q', '-m', 'one')
    git(d, 'add', 'lib'); git(d, 'commit', '-q', '-m', 'sub')
    const cp = new Checkpoints()
    // edited inside
    const t1 = await turn(d, cp, () => w(inner, 'x.txt', 'two\n'))
    expect(await cp.undo(d, CHAT, t1.before)).toEqual({ ok: true, submodules: ['lib'] })
    expect(r(inner, 'x.txt')).toBe('two\n')
    // its pointer moved
    const t2 = await turn(d, cp, () => { git(inner, 'commit', '-q', '-am', 'two') })
    expect(await cp.undo(d, CHAT, t2.before)).toEqual({ ok: true, submodules: ['lib'] })
    // a turn that left it alone: nothing said
    const t3 = await turn(d, cp, () => w(d, 'src/a.ts', 'x\n'))
    expect(await cp.undo(d, CHAT, t3.before)).toEqual({ ok: true })
  })

  test('names git would read as pathspec magic or globs: planned and done like any other', async () => {
    const d = repo()
    w(d, 'a*b.txt', 'star\n')
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'star')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => { w(d, ':(glob)*', 'magic\n'); w(d, 'a*b.txt', 'changed\n'); w(d, 'aXb.txt', 'other\n') })
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(has(d, ':(glob)*')).toBe(false)
    expect(has(d, 'aXb.txt')).toBe(false)
    expect(r(d, 'a*b.txt')).toBe('star\n')
    expect(r(d, 'src/a.ts')).toBe('export const a = 1\n')
  })

  test('a tracked file an ignore rule names: its edit is captured and undone, never deleted', async () => {
    const d = repo()
    w(d, 'app.log', 'tracked log\n')
    git(d, 'add', '-f', 'app.log'); git(d, 'commit', '-q', '-m', 'log')
    w(d, 'staged.log', 'staged\n')
    git(d, 'add', '-f', 'staged.log')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => { w(d, 'app.log', 'edited\n'); w(d, 'staged.log', 'edited too\n') })
    expect((await cp.stat(d, CHAT, t.before, t.after)).files.map((f) => f.path).sort()).toEqual(['app.log', 'staged.log'])
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(d, 'app.log')).toBe('tracked log\n')
    expect(r(d, 'staged.log')).toBe('staged\n')
  })

  test.skipIf(process.getuid?.() === 0)('stopped halfway: the files already changed are said, the turn is not marked undone', async () => {
    const d = repo()
    w(d, 'ro/x.txt', 'one\n')
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'ro')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => { w(d, 'ro/x.txt', 'two\n'); w(d, 'new.txt', 'new\n') })
    fs.chmodSync(path.join(d, 'ro'), 0o555)
    fs.chmodSync(path.join(d, 'ro/x.txt'), 0o444)
    try {
      expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: false, code: 'partial', files: ['new.txt'] })
    } finally { fs.chmodSync(path.join(d, 'ro'), 0o755); fs.chmodSync(path.join(d, 'ro/x.txt'), 0o644) }
    expect(has(d, 'new.txt')).toBe(false)
    // not marked undone: a retry goes on from where it stopped (new.txt is already as it was before: done, not a
    // conflict) and ends clean
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: false, code: 'gone' })
    expect(r(d, 'ro/x.txt')).toBe('one\n')
  })

  test('two chats, one linked to the repository and one to a folder in it: one lock, the other chat\'s edits stay', async () => {
    const d = repo()
    const sub = path.join(d, 'sub')
    w(sub, 's.txt', 'base\n')
    git(d, 'add', '-A'); git(d, 'commit', '-q', '-m', 'sub')
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => w(d, 'src/a.ts', 'chat A\n'))
    await turn(sub, cp, () => w(sub, 's.txt', 'chat B\n'), OTHER)
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(sub, 's.txt')).toBe('chat B\n')
    // A's turn touched the file B changed later: a conflict, not A's change
    const t2 = await turn(d, cp, () => w(sub, 's.txt', 'chat A in sub\n'))
    await turn(sub, cp, () => w(sub, 's.txt', 'chat B again\n'), OTHER)
    expect(await cp.undo(d, CHAT, t2.before)).toEqual({ ok: false, code: 'changed', files: ['sub/s.txt'], removes: [] })
    expect(r(sub, 's.txt')).toBe('chat B again\n')
  })

  test('a folder in the way of a file is never removed: refused', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => fs.rmSync(path.join(d, 'README.md')))
    w(d, 'README.md/inside.txt', 'a folder now\n')
    // (the folder appeared after the turn: a conflict first; anyway, still never removed)
    expect((await cp.undo(d, CHAT, t.before)).ok).toBe(false)
    expect(await cp.undo(d, CHAT, t.before, true)).toEqual({ ok: false, code: 'blocked', files: ['README.md'] })
    expect(r(d, 'README.md/inside.txt')).toBe('a folder now\n')
  })

  test('a nested repository the turn made is never removed', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => { w(d, 'tool/x.txt', 'x'); git(path.join(d, 'tool'), 'init', '-q') })
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(d, 'tool/x.txt')).toBe('x')
  })
})
