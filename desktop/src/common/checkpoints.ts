// Local Claude Code checkpoints (docs/decisions/20261208-local-claude-checkpoints.md): the linked folder's working tree
// written to hidden git commits, refs/mycel/checkpoints/<chatId>/<n>, before and after each turn; the diff between two of
// them; and Undo, which puts the folder back to one of them. No Electron import (tests drive it on a temp repository).
//
// The recipe follows T3 Code's (MIT; its idea, not its code): every write goes through a temporary index file
// (GIT_INDEX_FILE), so the person's index, HEAD, branch and stash never change. Only paths inside the linked folder count;
// nested repositories and worktrees inside it are left out (theirs to keep); ignored files are neither captured nor
// removed. Each operation has a deadline and is skipped with a reason past it.
import { spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CHANGES_LIST_MAX, CHECKPOINT_KEEP, type DevChangeFile, type DevChangesSkip, type DevDiffFile, type DevDiffResult, type DevTurnChanges, type DevUndoResult } from '@mycel/shared/api/dev-checkpoints'

export const CHECKPOINT_REF_ROOT = 'refs/mycel/checkpoints'
/** one capture's (or undo's) time in all */
export const CHECKPOINT_TIMEOUT_MS = 10_000
/** a folder with more untracked (not ignored) files than this is not captured: too big to copy into git each turn */
export const CHECKPOINT_MAX_UNTRACKED = 20_000
/** the full diff the page gets: per file and in all */
export const DIFF_FILE_MAX = 256 * 1024
export const DIFF_TOTAL_MAX = 4 * 1024 * 1024

const SAFE_CHAT = /^[A-Za-z0-9_-]{1,100}$/
const IDENTITY = { GIT_AUTHOR_NAME: 'Local Claude Code checkpoint', GIT_AUTHOR_EMAIL: 'checkpoint@localhost', GIT_COMMITTER_NAME: 'Local Claude Code checkpoint', GIT_COMMITTER_EMAIL: 'checkpoint@localhost' }

export class GitTimeout extends Error { constructor() { super('git took too long') } }
export class GitFailed extends Error { constructor(public code: number | null, public stderr: string) { super(`git failed (${code}): ${stderr.slice(0, 200)}`) } }

export interface CheckpointOptions {
  /** the git program (default `git` on PATH) */
  git?: string
  /** the environment git runs in (the person's PATH); every GIT_* name is dropped from it */
  env?: NodeJS.ProcessEnv
  timeoutMs?: number
  maxUntracked?: number
  keep?: number
}

interface Repo {
  /** the folder (real path) */
  cwd: string
  top: string
  /** this repository's git dir (a linked worktree's own) */
  gitDir: string
  /** the person's index file */
  index: string
  head: string | null
}

export type CaptureResult = { n: number; commit: string } | { skip: DevChangesSkip }

/** git's environment: the person's, with no GIT_* (a parent git's GIT_DIR or GIT_INDEX_FILE would redirect us) */
export function gitEnv(base: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {}
  for (const [k, v] of Object.entries(base)) if (!/^GIT_/i.test(k)) env[k] = v
  env.LC_ALL = 'C'
  env.GIT_TERMINAL_PROMPT = '0'
  // status and diff must not refresh (rewrite) the person's index
  env.GIT_OPTIONAL_LOCKS = '0'
  return env
}

export const chatRefPrefix = (chatId: string) => `${CHECKPOINT_REF_ROOT}/${chatId}/`

export class Checkpoints {
  private env: NodeJS.ProcessEnv
  constructor(private o: CheckpointOptions = {}) { this.env = gitEnv(o.env ?? process.env) }

  private timeout() { return this.o.timeoutMs ?? CHECKPOINT_TIMEOUT_MS }

  /** One git command; rejects with GitTimeout past `deadline`, GitFailed on a non-zero exit (unless `ok` lists it). */
  git(args: string[], o: { cwd: string; deadline: number; env?: NodeJS.ProcessEnv; input?: string | Buffer; max?: number; ok?: number[] }): Promise<{ code: number; out: Buffer; err: string; cut: boolean }> {
    return new Promise((resolve, reject) => {
      const left = o.deadline - Date.now()
      if (left <= 0) return reject(new GitTimeout())
      const child = spawn(this.o.git ?? 'git', ['-c', 'core.quotepath=false', '-c', 'core.fsmonitor=false', ...args], { cwd: o.cwd, env: { ...this.env, ...o.env }, stdio: 'pipe', windowsHide: true, shell: false })
      const parts: Buffer[] = []
      let n = 0, cut = false, err = '', timedOut = false
      const max = o.max ?? 64 * 1024 * 1024
      // past the deadline: killed and given up at once (a child of git's may still hold its pipes open)
      const timer = setTimeout(() => {
        timedOut = true
        child.kill('SIGKILL')
        child.stdout.destroy(); child.stderr.destroy()
        reject(new GitTimeout())
      }, left)
      child.stdout.on('data', (d: Buffer) => {
        if (cut) return
        if (n + d.length > max) { parts.push(d.subarray(0, max - n)); n = max; cut = true; return }
        parts.push(d); n += d.length
      })
      child.stderr.on('data', (d: Buffer) => { if (err.length < 4000) err += d.toString('utf8') })
      child.on('error', (e) => { clearTimeout(timer); reject(new GitFailed(null, String(e))) })
      child.on('close', (code) => {
        clearTimeout(timer)
        if (timedOut) return
        const c = code ?? -1
        if (c !== 0 && !(o.ok ?? []).includes(c)) return reject(new GitFailed(c, err))
        resolve({ code: c, out: Buffer.concat(parts), err, cut })
      })
      child.stdin.on('error', () => {})
      child.stdin.end(o.input ?? '')
    })
  }

  private async text(args: string[], o: Parameters<Checkpoints['git']>[1]): Promise<string> {
    return (await this.git(args, o)).out.toString('utf8')
  }

  /** the repository the folder is in, or null (not one, a bare repository, the folder is inside .git) */
  private async repo(folder: string, deadline: number): Promise<Repo | null> {
    let lines: string[]
    try {
      lines = (await this.text(['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--absolute-git-dir', '--git-path', 'index'], { cwd: folder, deadline })).split('\n')
    } catch (e) { if (e instanceof GitTimeout) throw e; return null }
    if (lines[0] !== 'true' || !lines[1] || !lines[2] || !lines[3]) return null
    const head = (await this.git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: folder, deadline, ok: [1] })).out.toString('utf8').trim() || null
    const index = path.isAbsolute(lines[3]) ? lines[3] : path.join(folder, lines[3])
    return { cwd: folder, top: lines[1], gitDir: lines[2], index, head }
  }

  /** the chat's checkpoint numbers, oldest first */
  async list(folder: string, chatId: string, deadline = Date.now() + this.timeout()): Promise<{ n: number; commit: string }[]> {
    if (!SAFE_CHAT.test(chatId)) return []
    const out = await this.text(['for-each-ref', '--format=%(refname) %(objectname)', chatRefPrefix(chatId)], { cwd: folder, deadline })
    const got: { n: number; commit: string }[] = []
    for (const l of out.split('\n')) {
      const m = /^refs\/mycel\/checkpoints\/[A-Za-z0-9_-]+\/(\d{1,9}) ([0-9a-f]{40,64})$/.exec(l.trim())
      if (m) got.push({ n: Number(m[1]), commit: m[2]! })
    }
    return got.sort((a, b) => a.n - b.n)
  }

  /** Untracked files (not ignored) under the folder: nested repositories (an untracked directory with its own .git, git
   * lists it as `dir/`) and whether there are too many to copy. */
  private async untracked(r: Repo, deadline: number): Promise<{ nested: string[]; tooMany: boolean }> {
    const max = this.o.maxUntracked ?? CHECKPOINT_MAX_UNTRACKED
    const res = await this.git(['ls-files', '-o', '--exclude-standard', '-z', '--', '.'], { cwd: r.cwd, deadline, max: (max + 1) * 300 })
    const entries = res.out.toString('utf8').split('\0').filter(Boolean)
    const nested = entries.filter((e) => e.endsWith('/')).map((e) => e.slice(0, -1))
    return { nested, tooMany: res.cut || entries.length - nested.length > max }
  }

  /** The folder's files as a tree in a temporary index (a copy of the person's, for its stat cache; never theirs). The
   * caller removes `index`. */
  private async writeTree(r: Repo, deadline: number): Promise<{ tree: string; index: string } | { skip: DevChangesSkip }> {
    const u = await this.untracked(r, deadline)
    if (u.tooMany) return { skip: 'too_big' }
    const index = path.join(r.gitDir, `mycel-checkpoint-index-${randomBytes(6).toString('hex')}`)
    try { fs.copyFileSync(r.index, index) } catch { /* no index yet (a fresh repository): git starts an empty one */ }
    const env = { GIT_INDEX_FILE: index }
    try {
      const pathspec = ['.', ...u.nested.map((p) => `:(exclude,literal)${p}`)]
      await this.git(['add', '-A', '--ignore-errors', '--', ...pathspec], { cwd: r.cwd, deadline, env, ok: [1] })
      const tree = (await this.text(['write-tree'], { cwd: r.cwd, deadline, env })).trim()
      if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new GitFailed(0, 'no tree')
      return { tree, index }
    } catch (e) { rmQuiet(index); throw e }
  }

  /** Write the folder to the chat's next checkpoint (parent: the chat's last checkpoint, else HEAD). */
  async capture(folder: string, chatId: string): Promise<CaptureResult> {
    if (!SAFE_CHAT.test(chatId)) return { skip: 'failed' }
    const deadline = Date.now() + this.timeout()
    try {
      const r = await this.repo(folder, deadline)
      if (!r) return { skip: 'not_git' }
      const w = await this.writeTree(r, deadline)
      if ('skip' in w) return w
      try {
        const refs = await this.list(folder, chatId, deadline)
        const last = refs.at(-1)
        const parent = last?.commit ?? r.head
        const n = (last?.n ?? -1) + 1
        const commit = (await this.text(['commit-tree', '--no-gpg-sign', w.tree, ...(parent ? ['-p', parent] : []), '-m', `checkpoint ${chatId}/${n}`], { cwd: folder, deadline, env: IDENTITY })).trim()
        // (create only: an empty old value)
        await this.git(['update-ref', `${chatRefPrefix(chatId)}${n}`, commit, ''], { cwd: folder, deadline })
        await this.prune(folder, chatId, this.o.keep ?? CHECKPOINT_KEEP, deadline).catch(() => {})
        return { n, commit }
      } finally { rmQuiet(w.index) }
    } catch (e) {
      return { skip: e instanceof GitTimeout ? 'timeout' : 'failed' }
    }
  }

  /** Keep the chat's last `keep` checkpoints. */
  async prune(folder: string, chatId: string, keep: number, deadline = Date.now() + this.timeout()) {
    const refs = await this.list(folder, chatId, deadline)
    const old = refs.slice(0, Math.max(0, refs.length - keep))
    if (!old.length) return 0
    await this.git(['update-ref', '--stdin'], { cwd: folder, deadline, input: old.map((x) => `delete ${chatRefPrefix(chatId)}${x.n}\n`).join('') })
    return old.length
  }

  /** Delete every checkpoint in the folder (it was unlinked), or one chat's. */
  async forget(folder: string, chatId?: string): Promise<number> {
    const deadline = Date.now() + this.timeout()
    if (chatId !== undefined && !SAFE_CHAT.test(chatId)) return 0
    const r = await this.repo(folder, deadline).catch(() => null)
    if (!r) return 0
    const out = await this.text(['for-each-ref', '--format=%(refname)', chatId ? chatRefPrefix(chatId) : `${CHECKPOINT_REF_ROOT}/`], { cwd: folder, deadline })
    const refs = out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(`${CHECKPOINT_REF_ROOT}/`))
    if (!refs.length) return 0
    await this.git(['update-ref', '--stdin'], { cwd: folder, deadline, input: refs.map((x) => `delete ${x}\n`).join('') })
    return refs.length
  }

  private async commitOf(folder: string, chatId: string, n: number, deadline: number): Promise<string | null> {
    if (!SAFE_CHAT.test(chatId) || !Number.isInteger(n) || n < 0) return null
    const out = await this.git(['rev-parse', '--verify', '--quiet', `${chatRefPrefix(chatId)}${n}^{commit}`], { cwd: folder, deadline, ok: [1] })
    const c = out.out.toString('utf8').trim()
    return /^[0-9a-f]{40,64}$/.test(c) ? c : null
  }

  /** The raw changes between two trees or commits, folder-relative, without nested repositories (gitlinks). */
  private async raw(folder: string, from: string, to: string, deadline: number, renames: boolean): Promise<{ status: string; path: string; from?: string }[]> {
    const out = await this.text(['diff', '--raw', '-z', '--no-abbrev', renames ? '-M' : '--no-renames', '--relative', '--no-ext-diff', from, to, '--', '.'], { cwd: folder, deadline })
    const f = out.split('\0')
    const got: { status: string; path: string; from?: string }[] = []
    for (let i = 0; i < f.length - 1;) {
      const head = f[i]!
      if (!head.startsWith(':')) { i++; continue }
      const [srcMode, dstMode, , , st = ''] = head.slice(1).split(' ')
      const s = st[0] ?? 'M'
      if (s === 'R' || s === 'C') {
        const a = f[i + 1]!, b = f[i + 2]!
        i += 3
        if (srcMode === '160000' || dstMode === '160000') continue
        got.push(s === 'R' ? { status: 'R', path: b, from: a } : { status: 'A', path: b })
      } else {
        const p = f[i + 1]!
        i += 2
        if (srcMode === '160000' || dstMode === '160000') continue
        got.push({ status: s === 'A' || s === 'D' ? s : 'M', path: p })
      }
    }
    return got
  }

  /** What changed between two of the chat's checkpoints: files with M/A/D/R and line counts. */
  async stat(folder: string, chatId: string, before: number, after: number): Promise<DevTurnChanges> {
    const deadline = Date.now() + this.timeout()
    const a = await this.commitOf(folder, chatId, before, deadline)
    const b = await this.commitOf(folder, chatId, after, deadline)
    if (!a || !b) return { before, after, files: [], count: 0, add: 0, del: 0, skipped: 'failed' }
    const raw = await this.raw(folder, a, b, deadline, true)
    const num = await this.text(['diff', '--numstat', '-z', '-M', '--relative', '--no-ext-diff', '--no-textconv', a, b, '--', '.'], { cwd: folder, deadline })
    const counts = new Map<string, { add: number; del: number; binary: boolean }>()
    const f = num.split('\0')
    for (let i = 0; i < f.length - 1;) {
      const m = /^(-|\d+)\t(-|\d+)\t(.*)$/s.exec(f[i]!)
      if (!m) { i++; continue }
      let p = m[3]!
      // a rename: "add\tdel\t" then the old and the new path
      if (p === '') { p = f[i + 2]!; i += 3 } else i += 1
      counts.set(p, { add: m[1] === '-' ? 0 : Number(m[1]), del: m[2] === '-' ? 0 : Number(m[2]), binary: m[1] === '-' })
    }
    let add = 0, del = 0
    const files: DevChangeFile[] = raw.map((x) => {
      const c = counts.get(x.path) ?? { add: 0, del: 0, binary: false }
      add += c.add; del += c.del
      return { path: x.path.slice(0, 1024), ...(x.from ? { from: x.from.slice(0, 1024) } : {}), status: x.status as DevChangeFile['status'], add: c.add, del: c.del, ...(c.binary ? { binary: true as const } : {}) }
    })
    return { before, after, files: files.slice(0, CHANGES_LIST_MAX), count: files.length, add, del }
  }

  /** The full diff between two of the chat's checkpoints, per file, cut for very big files and in all. */
  async diff(folder: string, chatId: string, before: number, after: number): Promise<DevDiffResult> {
    const deadline = Date.now() + this.timeout() * 2
    try {
      const a = await this.commitOf(folder, chatId, before, deadline)
      const b = await this.commitOf(folder, chatId, after, deadline)
      if (!a || !b) return { ok: false, code: 'gone' }
      const st = await this.stat(folder, chatId, before, after)
      const res = await this.git(['diff', '--patch', '--no-color', '--no-ext-diff', '--no-textconv', '-M', '--relative', '--submodule=short', a, b, '--', '.'], { cwd: folder, deadline, max: DIFF_TOTAL_MAX })
      const text = res.out.toString('utf8')
      const chunks = text.split(/^(?=diff --git )/m).filter((c) => c.startsWith('diff --git '))
      const all = await this.raw(folder, a, b, deadline, true)
      const files: DevDiffFile[] = []
      for (let i = 0; i < all.length && i < chunks.length; i++) {
        const x = all[i]!
        const c = chunks[i]!
        const s = st.files.find((f) => f.path === x.path)
        const at = c.search(/^@@/m)
        const binary = !!s?.binary || (at < 0 && /^Binary files /m.test(c))
        let patch = at < 0 ? '' : c.slice(at)
        let truncated = false
        if (patch.length > DIFF_FILE_MAX) { patch = patch.slice(0, DIFF_FILE_MAX); patch = patch.slice(0, patch.lastIndexOf('\n') + 1); truncated = true }
        files.push({ path: x.path, ...(x.from ? { from: x.from } : {}), status: x.status as DevDiffFile['status'], add: s?.add ?? 0, del: s?.del ?? 0, ...(binary ? { binary: true } : {}), patch, ...(truncated ? { truncated: true } : {}) })
      }
      return { ok: true, files, truncated: res.cut || chunks.length < all.length }
    } catch { return { ok: false, code: 'failed' } }
  }

  /**
   * Undo: put the folder back to checkpoint `before` (that turn and every later one undone). Refused (`changed`, with
   * the files) when the folder differs from the chat's last checkpoint, i.e. something other than the turns changed it,
   * unless `force`. Files the checkpoint has are written back from it through a temporary index (`read-tree`,
   * `checkout-index`); files it lacks are removed; nested repositories, gitlinks and ignored files are never touched.
   * Then the restored folder is captured as the chat's newest checkpoint (the next check compares with it).
   */
  async undo(folder: string, chatId: string, before: number, force = false): Promise<DevUndoResult> {
    const deadline = Date.now() + this.timeout() * 3
    let tmp: string | null = null
    try {
      const r = await this.repo(folder, deadline)
      if (!r) return { ok: false, code: 'gone' }
      const target = await this.commitOf(folder, chatId, before, deadline)
      if (!target) return { ok: false, code: 'gone' }
      const last = (await this.list(folder, chatId, deadline)).at(-1)
      const now = await this.writeTree(r, deadline)
      if ('skip' in now) return { ok: false, code: 'failed' }
      tmp = now.index
      if (!force && last) {
        const changed = await this.raw(folder, last.commit, now.tree, deadline, false)
        if (changed.length) return { ok: false, code: 'changed', files: changed.map((c) => c.path).slice(0, 50) }
      }
      const todo = await this.raw(folder, now.tree, target, deadline, false)
      const real = fs.realpathSync(folder)
      // files the checkpoint lacks (the turns made them): removed, never through a symlinked folder
      for (const x of todo.filter((t) => t.status === 'D')) {
        const abs = path.resolve(real, x.path)
        if (!inside(real, abs) || !realParentInside(real, abs)) continue
        try { fs.rmSync(abs, { force: true }) } catch {}
        pruneEmptyDirs(real, path.dirname(abs))
      }
      // the rest written back from the checkpoint (a temporary index: the person's stays as it was)
      const back = todo.filter((t) => t.status !== 'D').map((t) => t.path)
      if (back.length) {
        const idx = path.join(r.gitDir, `mycel-checkpoint-index-${randomBytes(6).toString('hex')}`)
        try {
          await this.git(['read-tree', target], { cwd: folder, deadline, env: { GIT_INDEX_FILE: idx } })
          // (a path that is now a directory, or a file where the checkpoint has a directory: cleared first)
          for (const p of back) {
            const abs = path.resolve(real, p)
            if (!inside(real, abs) || !realParentInside(real, abs)) continue
            try { if (fs.lstatSync(abs).isDirectory()) fs.rmSync(abs, { recursive: true, force: true }) } catch {}
          }
          await this.git(['checkout-index', '-f', '-z', '--stdin'], { cwd: folder, deadline, env: { GIT_INDEX_FILE: idx }, input: back.map((p) => `${p}\0`).join('') })
        } finally { rmQuiet(idx) }
      }
      rmQuiet(tmp); tmp = null
      const cap = await this.capture(folder, chatId)
      return 'skip' in cap ? { ok: false, code: 'failed' } : { ok: true }
    } catch {
      return { ok: false, code: 'failed' }
    } finally { if (tmp) rmQuiet(tmp) }
  }
}

function rmQuiet(f: string) { try { fs.rmSync(f, { force: true }) } catch {} }

/** `abs` is inside `root` (not root itself) */
export function inside(root: string, abs: string): boolean {
  const rel = path.relative(root, abs)
  return !!rel && !rel.startsWith('..') && !path.isAbsolute(rel)
}

/** the real path of `abs`'s folder is still inside `root` (no symlinked folder on the way out) */
function realParentInside(root: string, abs: string): boolean {
  let dir = path.dirname(abs)
  while (!fs.existsSync(dir) && inside(root, dir)) dir = path.dirname(dir)
  try { const real = fs.realpathSync(dir); return real === root || inside(root, real) } catch { return false }
}

/** remove folders left empty by a removal, up to (not including) root */
function pruneEmptyDirs(root: string, dir: string) {
  while (inside(root, dir)) {
    try { if (fs.readdirSync(dir).length) return; fs.rmdirSync(dir) } catch { return }
    dir = path.dirname(dir)
  }
}

/**
 * The person undid earlier turns (DevAgentRunArgs.rewind): the CLI's conversation is cut back to the last message kept
 * (`--resume <session> --resume-session-at <message> --fork-session`; a flag `claude --help` does not list, tested on
 * REWIND_MIN_CLI), so the next turn does not believe the undone changes are there. With no message to cut at, no session
 * or an older CLI: a fresh session whose message starts with the server's note. Returns the run's args to use and the
 * extra CLI flags.
 */
export function withRewind<A extends { resume: string | null; message: string; rewind?: { at: string | null; note: string } | undefined }>(a: A, cliVersion: string, versionAtLeast: (v: string, min: string) => boolean, minCli: string): { a: A; extra: string[] } {
  const rw = a.rewind
  if (!rw) return { a, extra: [] }
  if (rw.at && a.resume && /^[A-Za-z0-9-]{1,100}$/.test(rw.at) && versionAtLeast(cliVersion, minCli)) return { a, extra: ['--resume-session-at', rw.at, '--fork-session'] }
  return { a: { ...a, resume: null, message: rw.note ? `${rw.note}\n\n${a.message}` : a.message }, extra: [] }
}
