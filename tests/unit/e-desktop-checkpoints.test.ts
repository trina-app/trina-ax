// Local Claude Code checkpoints, the desktop app's git recipe (docs/decisions/20261208-local-claude-checkpoints.md;
// desktop/src/common/checkpoints.ts) on temporary repositories: capture never touches the person's index, HEAD or
// stash; untracked, ignored, binary and nested-repository files; a folder that is not a repository; the diff stat and
// the full diff; Undo with created and deleted files; the restore-safety refusal; pruning; the time box.
import { afterEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Checkpoints, chatRefPrefix, gitEnv } from '../../desktop/src/common/checkpoints'

setDefaultTimeout(30_000)
const CHAT = '01900000-0000-7000-8000-0000000000bb'
const cleanup: (() => void)[] = []
afterEach(() => { for (const f of cleanup.splice(0)) f() })
const env = gitEnv(process.env)
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, env, encoding: 'utf8' }).trim()
const w = (dir: string, p: string, s: string | Buffer) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s) }
const r = (dir: string, p: string) => fs.readFileSync(path.join(dir, p), 'utf8')
const has = (dir: string, p: string) => fs.existsSync(path.join(dir, p))

function repo(): string {
  const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpt-')))
  cleanup.push(() => fs.rmSync(d, { recursive: true, force: true }))
  git(d, 'init', '-q', '-b', 'main')
  git(d, 'config', 'user.email', 't@example.com')
  git(d, 'config', 'user.name', 'T')
  git(d, 'config', 'commit.gpgsign', 'false')
  w(d, 'src/a.ts', 'export const a = 1\n')
  w(d, 'README.md', '# shop\n')
  w(d, '.gitignore', '*.log\nnode_modules/\n')
  git(d, 'add', '-A')
  git(d, 'commit', '-q', '-m', 'init')
  return d
}
/** the person's git state: index content, HEAD, branch, stash */
const state = (d: string) => ({ index: fs.readFileSync(path.join(d, '.git/index')).toString('base64'), head: git(d, 'rev-parse', 'HEAD'), branch: git(d, 'symbolic-ref', 'HEAD'), stash: git(d, 'stash', 'list'), status: git(d, 'status', '--porcelain') })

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
    expect(git(d, 'for-each-ref', '--format=%(refname)', chatRefPrefix(CHAT))).toBe(`refs/mycel/checkpoints/${CHAT}/0`)
    // its parent is HEAD; a second capture's parent is the first
    expect(git(d, 'rev-parse', `refs/mycel/checkpoints/${CHAT}/0^`)).toBe(was.head)
    const c2 = await cp.capture(d, CHAT)
    expect(c2).toMatchObject({ n: 1 })
    expect(git(d, 'rev-parse', `refs/mycel/checkpoints/${CHAT}/1^`)).toBe((c as { commit: string }).commit)
    // the worktree as it is: the unstaged edit and the staged file
    expect(git(d, 'show', `refs/mycel/checkpoints/${CHAT}/0:src/a.ts`)).toBe('export const a = 2')
    expect(git(d, 'show', `refs/mycel/checkpoints/${CHAT}/0:staged.txt`)).toBe('staged')
    // no temporary index left behind
    expect(fs.readdirSync(path.join(d, '.git')).filter((f) => f.startsWith('mycel-checkpoint-index'))).toEqual([])
    expect(state(d)).toEqual(was)
  })

  test('untracked files are captured, ignored files and nested repositories are not', async () => {
    const d = repo()
    w(d, 'new/b.ts', 'b\n')
    w(d, 'debug.log', 'log\n')
    w(d, 'node_modules/x/index.js', 'x\n')
    w(d, 'vendor/lib/x.txt', 'x\n')
    git(path.join(d, 'vendor/lib'), 'init', '-q')
    const c = await new Checkpoints().capture(d, CHAT)
    const files = git(d, 'ls-tree', '-r', '--name-only', (c as { commit: string }).commit).split('\n')
    expect(files).toContain('new/b.ts')
    expect(files).not.toContain('debug.log')
    expect(files.some((f) => f.startsWith('node_modules'))).toBe(false)
    expect(files.some((f) => f.startsWith('vendor'))).toBe(false)
    expect(git(d, 'ls-tree', '-r', (c as { commit: string }).commit).includes('160000')).toBe(false)
  })

  test('a folder that is not a git repository, a refused chat id', async () => {
    const d = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpt-plain-')))
    cleanup.push(() => fs.rmSync(d, { recursive: true, force: true }))
    w(d, 'a.txt', 'a')
    const cp = new Checkpoints({ env: { ...process.env, GIT_CEILING_DIRECTORIES: path.dirname(d) } })
    expect(await cp.capture(d, CHAT)).toEqual({ skip: 'not_git' })
    expect(await new Checkpoints().capture(repo(), '../x')).toEqual({ skip: 'failed' })
  })

  test('too many untracked files, and the time box', async () => {
    const d = repo()
    for (let i = 0; i < 30; i++) w(d, `gen/f${i}.txt`, String(i))
    expect(await new Checkpoints({ maxUntracked: 10 }).capture(d, CHAT)).toEqual({ skip: 'too_big' })
    // a git that never answers: skipped at the deadline, not waited for
    const bin = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'ckpt-bin-')))
    cleanup.push(() => fs.rmSync(bin, { recursive: true, force: true }))
    const slow = path.join(bin, 'git')
    fs.writeFileSync(slow, '#!/bin/sh\nsleep 30\n', { mode: 0o755 })
    const t0 = Date.now()
    expect(await new Checkpoints({ git: slow, timeoutMs: 300 }).capture(d, CHAT)).toEqual({ skip: 'timeout' })
    expect(Date.now() - t0).toBeLessThan(5000)
  })

  test('pruning keeps the last N per chat, and forget removes them', async () => {
    const d = repo()
    const cp = new Checkpoints({ keep: 3 })
    for (let i = 0; i < 5; i++) { w(d, 'n.txt', String(i)); await cp.capture(d, CHAT) }
    expect((await cp.list(d, CHAT)).map((x) => x.n)).toEqual([2, 3, 4])
    await cp.capture(d, 'other-chat')
    expect(await cp.forget(d, CHAT)).toBe(3)
    expect(await cp.list(d, CHAT)).toEqual([])
    expect((await cp.list(d, 'other-chat')).length).toBe(1)
    expect(await cp.forget(d)).toBe(1)
  })
})

describe('diff and undo', () => {
  /** a turn: before, the AI's edits, after */
  async function turn(d: string, cp: Checkpoints, edit: () => void) {
    const a = await cp.capture(d, CHAT) as { n: number }
    edit()
    const b = await cp.capture(d, CHAT) as { n: number }
    return { before: a.n, after: b.n }
  }

  test('the diff stat: changed, added, deleted, renamed and binary files with line counts', async () => {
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
    const s = await cp.stat(sub, CHAT, t.before, t.after)
    expect(s.files.map((f) => f.path)).toEqual(['a.ts'])
  })

  test('undo restores changed and deleted files and removes created ones; the index stays', async () => {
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
    // the restored folder is the newest checkpoint: a second undo compares with it
    expect((await cp.list(d, CHAT)).at(-1)!.n).toBe(t.after + 1)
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

  test('restore safety: refused with the files when the folder changed since the last checkpoint; Undo anyway', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => w(d, 'src/a.ts', 'by the AI\n'))
    w(d, 'notes.md', 'mine, after the turn\n')
    w(d, 'README.md', 'edited by me\n')
    const r1 = await cp.undo(d, CHAT, t.before)
    expect(r1).toEqual({ ok: false, code: 'changed', files: ['README.md', 'notes.md'] })
    expect(r(d, 'src/a.ts')).toBe('by the AI\n')
    expect(await cp.undo(d, CHAT, t.before, true)).toEqual({ ok: true })
    expect(r(d, 'src/a.ts')).toBe('export const a = 1\n')
    expect(has(d, 'notes.md')).toBe(false)
    expect(await cp.undo(d, CHAT, 999)).toEqual({ ok: false, code: 'gone' })
  })

  test('a nested repository the turn made is never removed', async () => {
    const d = repo()
    const cp = new Checkpoints()
    const t = await turn(d, cp, () => { w(d, 'tool/x.txt', 'x'); git(path.join(d, 'tool'), 'init', '-q') })
    expect(await cp.undo(d, CHAT, t.before)).toEqual({ ok: true })
    expect(r(d, 'tool/x.txt')).toBe('x')
  })
})
