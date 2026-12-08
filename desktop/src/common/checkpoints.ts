// Local Claude Code checkpoints (docs/decisions/20261208-local-claude-checkpoints.md): the linked folder's working tree
// written to hidden git commits before and after each turn, the diff between two of them, and Undo of turns. No Electron
// import (tests drive it on temporary repositories).
//
// The recipe follows T3 Code's (MIT; its idea, not its code): every write goes through a temporary index file
// (GIT_INDEX_FILE), so the person's index, HEAD, branch and stash never change. Only paths inside the linked folder count.
// git runs as common/git-safe.ts says (its absolute path, no GIT_* variables, nothing the repository names runs).
//
// Refs, per folder (its real path's hash) and chat: refs/mycel/checkpoints/<folder>/<chat>/
//   <n>          a checkpoint (a commit); an "after" one names its turn's "before" in its subject ("… turn <m>")
//   kept/<n>     a blob: the paths that were on disk but not captured at <n> (ignored, nested repositories, files over
//                the size cap); Undo never removes them
//   undone/<m>   the turn that started at checkpoint <m> was undone
//
// Undo touches only the paths the undone turns changed themselves (each turn's own before → after). It refuses, listing
// them, when one of those paths changed outside the turns: between two of them, or since the last one. "Undo anyway"
// overwrites those paths only. A file is removed only when one of the turns added it and it was not on disk before that
// turn; never a folder, never an ignored file.
import { spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { CHANGES_LIST_MAX, CHECKPOINT_KEEP, type DevChangeFile, type DevChangesSkip, type DevDiffFile, type DevDiffResult, type DevTurnChanges, type DevUndoResult } from '@mycel/shared/api/dev-checkpoints'
import { filterOverrides, macHasGit, resolveGit, safeGitConfig, safeGitEnv } from './git-safe'

export const CHECKPOINT_REF_ROOT = 'refs/mycel/checkpoints'
/** one capture's (or undo's) time in all */
export const CHECKPOINT_TIMEOUT_MS = 10_000
/** a folder with more untracked (not ignored) files than this is not captured */
export const CHECKPOINT_MAX_UNTRACKED = 20_000
/** an untracked file bigger than this is left out of the checkpoint (and kept by Undo) */
export const CHECKPOINT_MAX_FILE = 20 * 1024 * 1024
/** untracked files over this in all: the capture is skipped */
export const CHECKPOINT_MAX_NEW = 200 * 1024 * 1024
/** the full diff the page gets: per file and in all */
export const DIFF_FILE_MAX = 256 * 1024
export const DIFF_TOTAL_MAX = 4 * 1024 * 1024
/** the list of paths not captured, kept per checkpoint; longer: cut, and Undo then removes no file of that turn */
const KEPT_MAX = 2 * 1024 * 1024
const CUT = '\0#cut'
/** a kept entry of a file left out for its size: BIG size:mtime BIG path */
const BIG = '\u0001'
/** a kept entry of a submodule: SUB status-hash SUB path */
const SUB = '\u0002'

const SAFE_CHAT = /^[A-Za-z0-9_-]{1,100}$/
const IDENTITY = { GIT_AUTHOR_NAME: 'Local Claude Code checkpoint', GIT_AUTHOR_EMAIL: 'checkpoint@localhost', GIT_COMMITTER_NAME: 'Local Claude Code checkpoint', GIT_COMMITTER_EMAIL: 'checkpoint@localhost' }

export class GitTimeout extends Error { constructor() { super('git took too long') } }
export class GitFailed extends Error { constructor(public code: number | null, public stderr: string) { super(`git failed (${code}): ${stderr.slice(0, 200)}`) } }
class Skip extends Error { constructor(public why: DevChangesSkip) { super(why) } }

export interface CheckpointOptions {
  /** the git program (tests); default: resolved from PATH's absolute entries (common/git-safe.ts resolveGit) */
  git?: string
  /** the environment git is found in and runs in (the person's PATH); every GIT_* name is dropped */
  env?: NodeJS.ProcessEnv
  platform?: NodeJS.Platform
  timeoutMs?: number
  maxUntracked?: number
  maxFileBytes?: number
  maxNewBytes?: number
  keep?: number
}

interface Repo { cwd: string; gitDir: string; index: string; head: string | null; prefix: string }
export type CaptureResult = { n: number; commit: string } | { skip: DevChangesSkip }
interface Point { n: number; commit: string; turnOf: number | null }
interface Turn { before: Point; after: Point }
interface Raw { status: string; path: string; from?: string; srcMode: string; dstMode: string }

/** the folder's key in the refs: its real path's hash (a subfolder or a worktree of the same repository is another) */
export const folderKey = (folder: string) => createHash('sha256').update(realOr(folder)).digest('hex').slice(0, 16)
export const chatRefPrefix = (folder: string, chatId: string) => `${CHECKPOINT_REF_ROOT}/${folderKey(folder)}/${chatId}/`
function realOr(p: string) { try { return fs.realpathSync(p) } catch { return path.resolve(p) } }

/** The repository a folder is in, as a lock key: the nearest folder at or above it holding a `.git` (a folder, or a
 * worktree's file), by real path; the folder itself when none. Two linked folders, one inside the other, share it. */
export function repoKeyOf(folder: string): string {
  const start = realOr(folder)
  for (let at = start, i = 0; i < 128; i++) {
    if (exists(path.join(at, '.git'))) return at
    const up = path.dirname(at)
    if (up === at) break
    at = up
  }
  return start
}

/** One capture, diff or undo at a time per repository (ref numbers, the files of folders inside one another). */
const locks = new Map<string, Promise<unknown>>()
function serial<T>(folder: string, fn: () => Promise<T>): Promise<T> {
  const key = repoKeyOf(folder)
  const prev = locks.get(key) ?? Promise.resolve()
  const next = prev.catch(() => {}).then(fn)
  const tail = next.catch(() => {})
  locks.set(key, tail)
  void tail.then(() => { if (locks.get(key) === tail) locks.delete(key) })
  return next
}

export class Checkpoints {
  private env: NodeJS.ProcessEnv
  private platform: NodeJS.Platform
  private program: string | null = null
  /** the repository's filter drivers, emptied (common/git-safe.ts filterOverrides) */
  private filters: string[] = []
  constructor(private o: CheckpointOptions = {}) {
    this.env = safeGitEnv(o.env ?? process.env)
    this.platform = o.platform ?? process.platform
  }

  private timeout() { return this.o.timeoutMs ?? CHECKPOINT_TIMEOUT_MS }

  /** One git command; rejects with GitTimeout past `deadline`, GitFailed on a non-zero exit (unless `ok` lists it). */
  git(args: string[], o: { cwd: string; deadline: number; env?: NodeJS.ProcessEnv; input?: string | Buffer; max?: number; ok?: number[]; filters?: string[] }): Promise<{ code: number; out: Buffer; err: string; cut: boolean }> {
    return new Promise((resolve, reject) => {
      const left = o.deadline - Date.now()
      if (left <= 0) return reject(new GitTimeout())
      if (!this.program) return reject(new GitFailed(null, 'no git'))
      const child = spawn(this.program, [...safeGitConfig(this.platform), ...(o.filters ?? this.filters), ...args], { cwd: o.cwd, env: { ...this.env, GIT_LITERAL_PATHSPECS: '1', ...o.env }, stdio: 'pipe', windowsHide: true, shell: false })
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

  /** The repository the folder is in, with git found and the repository's filters emptied; null: not a repository (or
   * a bare one, or the folder is inside .git). Skip: no git that may run here, or a filter it cannot empty. */
  private async repo(folder: string, deadline: number): Promise<Repo | null> {
    if (!this.program) {
      const g = this.o.git ?? resolveGit(this.o.env ?? process.env, [folder], this.platform)
      if (!g) throw new Skip('failed')
      if (!this.o.git && this.platform === 'darwin' && g === '/usr/bin/git' && !(await macHasGit())) throw new Skip('failed')
      this.program = g
    }
    let lines: string[]
    try {
      lines = (await this.text(['rev-parse', '--is-inside-work-tree', '--show-toplevel', '--absolute-git-dir', '--git-path', 'index', '--show-prefix'], { cwd: folder, deadline })).split('\n')
    } catch (e) { if (e instanceof GitTimeout) throw e; return null }
    if (lines[0] !== 'true' || !lines[1] || !lines[2] || !lines[3]) return null
    // a git found inside the repository is not ours to run
    if (!this.o.git && insideOrSame(realOr(lines[1]), realOr(path.dirname(this.program)))) throw new Skip('failed')
    const names = await this.text(['config', '--list', '--name-only', '-z'], { cwd: folder, deadline })
    const f = filterOverrides(names)
    if (!f) throw new Skip('failed')
    this.filters = f
    const head = (await this.git(['rev-parse', '--verify', '--quiet', 'HEAD^{commit}'], { cwd: folder, deadline, ok: [1] })).out.toString('utf8').trim() || null
    const index = path.isAbsolute(lines[3]) ? lines[3] : path.join(folder, lines[3])
    return { cwd: folder, gitDir: lines[2], index, head, prefix: lines[4] ?? '' }
  }

  /** what a caller gets for a failure: a skip reason */
  private skipOf(e: unknown): DevChangesSkip { return e instanceof Skip ? e.why : e instanceof GitTimeout ? 'timeout' : 'failed' }

  /** the chat's checkpoints in this folder, oldest first */
  async list(folder: string, chatId: string, deadline = Date.now() + this.timeout()): Promise<Point[]> {
    if (!SAFE_CHAT.test(chatId)) return []
    const out = await this.text(['for-each-ref', '--format=%(refname) %(objectname) %(contents:subject)', chatRefPrefix(folder, chatId)], { cwd: folder, deadline })
    const got: Point[] = []
    for (const l of out.split('\n')) {
      const m = /^refs\/mycel\/checkpoints\/[0-9a-f]{16}\/[A-Za-z0-9_-]+\/(\d{1,9}) ([0-9a-f]{40,64}) checkpoint \S+(?: turn (\d{1,9}))?$/.exec(l.trim())
      if (m) got.push({ n: Number(m[1]), commit: m[2]!, turnOf: m[3] !== undefined ? Number(m[3]) : null })
    }
    return got.sort((a, b) => a.n - b.n)
  }

  /** remove what a killed capture left: our temporary index files and their locks (the folder's lock is held) */
  private clearLeftovers(r: Repo) {
    try { for (const f of fs.readdirSync(r.gitDir)) if (f.startsWith('mycel-checkpoint-index-')) fs.rmSync(path.join(r.gitDir, f), { force: true }) } catch {}
  }

  /**
   * The folder's files as a tree in a temporary index (never the person's), and
   * what is on disk but not in it (ignored entries, nested repositories, untracked files over the size cap). The caller
   * removes `index`.
   */
  private async writeTree(r: Repo, deadline: number): Promise<{ tree: string; index: string; kept: string }> {
    const maxN = this.o.maxUntracked ?? CHECKPOINT_MAX_UNTRACKED
    const res = await this.git(['ls-files', '-o', '--exclude-standard', '-z', '--', '.'], { cwd: r.cwd, deadline, max: (maxN + 1) * 300 })
    const entries = res.out.toString('utf8').split('\0').filter(Boolean)
    const nested = entries.filter((e) => e.endsWith('/'))
    const files = entries.filter((e) => !e.endsWith('/'))
    if (res.cut || files.length > maxN) throw new Skip('too_big')
    const big: string[] = []
    const bigSig: string[] = []
    let total = 0
    for (const f of files) {
      let st: fs.Stats
      try { st = fs.lstatSync(path.join(r.cwd, f)) } catch { continue }
      if (st.size > (this.o.maxFileBytes ?? CHECKPOINT_MAX_FILE)) { big.push(f); bigSig.push(`${BIG}${st.size}:${Math.floor(st.mtimeMs)}${BIG}${f}`) }
      else total += st.size
    }
    if (total > (this.o.maxNewBytes ?? CHECKPOINT_MAX_NEW)) throw new Skip('too_big')
    const ign = await this.git(['ls-files', '-o', '-i', '--exclude-standard', '--directory', '-z', '--', '.'], { cwd: r.cwd, deadline, max: KEPT_MAX })
    let kept = [...ign.out.toString('utf8').split('\0').filter(Boolean), ...nested, ...bigSig].join('\0')
    if (ign.cut || kept.length > KEPT_MAX) kept = kept.slice(0, KEPT_MAX) + CUT
    const index = path.join(r.gitDir, `mycel-checkpoint-index-${randomBytes(6).toString('hex')}`)
    // the temporary index starts from HEAD's tree without any stat data (never a copy of the person's index: its stat
    // cache would take a same-size edit in the same second as unchanged), so every file is read, and tracked files stay
    // tracked even when a .gitignore names them
    const env = { GIT_INDEX_FILE: index }
    try {
      if (r.head) await this.git(['read-tree', r.head], { cwd: r.cwd, deadline, env })
      const pathspec = ['.', ...[...nested.map((p) => p.slice(0, -1)), ...big].map((p) => `:(exclude,literal)${p}`)]
      // (exit 1: a file could not be read: no checkpoint rather than one that misses it; magic on for this call only,
      // each path in it is literal)
      const add = await this.git(['add', '-A', '--ignore-errors', '--', ...pathspec], { cwd: r.cwd, deadline, env: { ...env, GIT_LITERAL_PATHSPECS: '0' }, ok: [1] })
      if (add.code !== 0) throw new Skip('failed')
      // files the person's index tracks though an ignore rule names them (added with -f): captured, so their edits are
      // undone and Undo never takes them for new files
      const tracked = (await this.text(['ls-files', '-z', '-c', '-i', '--exclude-standard', '--', '.'], { cwd: r.cwd, deadline })).split('\0').filter((p) => p && exists(path.join(r.cwd, p)))
      if (tracked.length) {
        const f = await this.git(['add', '-f', '--ignore-errors', '--pathspec-from-file=-', '--pathspec-file-nul'], { cwd: r.cwd, deadline, env, input: tracked.map((p) => `${p}\0`).join(''), ok: [1] })
        if (f.code !== 0) throw new Skip('failed')
      }
      const tree = (await this.text(['write-tree'], { cwd: r.cwd, deadline, env })).trim()
      if (!/^[0-9a-f]{40,64}$/.test(tree)) throw new GitFailed(0, 'no tree')
      // submodules: what their own status says, so a turn that edited inside one is known (Undo does not reach there)
      const subs = await this.submoduleSigs(r, deadline, env)
      if (subs.length && !kept.endsWith(CUT)) kept = [kept, ...subs].filter(Boolean).join('\0')
      return { tree, index, kept }
    } catch (e) { rmQuiet(index); rmQuiet(`${index}.lock`); throw e }
  }

  /** For each submodule in the folder (at most 20): `SUB <hash of its status> SUB <path>`. Its own config's filters are
   * emptied for that call as the repository's are. A submodule git cannot read: its entry says so. */
  private async submoduleSigs(r: Repo, deadline: number, env: NodeJS.ProcessEnv): Promise<string[]> {
    const staged = (await this.text(['ls-files', '-s', '-z', '--', '.'], { cwd: r.cwd, deadline, env })).split('\0')
    const subs = staged.filter((l) => l.startsWith('160000 ')).map((l) => l.slice(l.indexOf('\t') + 1)).slice(0, 20)
    const out: string[] = []
    for (const sub of subs) {
      const dir = path.join(r.cwd, sub)
      let sig = 'none'
      if (exists(path.join(dir, '.git'))) {
        try {
          const f = filterOverrides(await this.text(['config', '--list', '--name-only', '-z'], { cwd: dir, deadline, filters: [] }))
          if (f) {
            const st = await this.git(['status', '--porcelain=v2', '-z', '--untracked-files=normal', '--ignore-submodules=all'], { cwd: dir, deadline, filters: f, max: 4 * 1024 * 1024 })
            sig = createHash('sha256').update(st.out).digest('hex').slice(0, 16)
          } else sig = 'unread'
        } catch (e) { if (e instanceof GitTimeout) throw e; sig = 'unread' }
      }
      out.push(`${SUB}${sig}${SUB}${sub}`)
    }
    return out
  }

  /** Write the folder to the chat's next checkpoint (parent: the chat's last checkpoint, else HEAD). `turnOf`: this
   * is the "after" checkpoint of the turn that started at that one. */
  async capture(folder: string, chatId: string, turnOf?: number): Promise<CaptureResult> {
    if (!SAFE_CHAT.test(chatId)) return { skip: 'failed' }
    return serial(folder, () => this.captureNow(folder, chatId, turnOf))
  }

  private async captureNow(folder: string, chatId: string, turnOf?: number): Promise<CaptureResult> {
    const deadline = Date.now() + this.timeout()
    let r: Repo | null = null
    try {
      r = await this.repo(folder, deadline)
      if (!r) return { skip: 'not_git' }
      this.clearLeftovers(r)
      const w = await this.writeTree(r, deadline)
      try {
        const prefix = chatRefPrefix(folder, chatId)
        const last = (await this.list(folder, chatId, deadline)).at(-1)
        const parent = last?.commit ?? r.head
        const n = (last?.n ?? -1) + 1
        const subject = `checkpoint ${chatId}/${n}${turnOf !== undefined ? ` turn ${turnOf}` : ''}`
        const commit = (await this.text(['commit-tree', '--no-gpg-sign', w.tree, ...(parent ? ['-p', parent] : []), '-m', subject], { cwd: folder, deadline, env: IDENTITY })).trim()
        const blob = (await this.text(['hash-object', '-w', '--stdin'], { cwd: folder, deadline, input: w.kept })).trim()
        // (create only: an empty old value)
        await this.git(['update-ref', '--stdin'], { cwd: folder, deadline, input: `create ${prefix}${n} ${commit}\ncreate ${prefix}kept/${n} ${blob}\n` })
        await this.prune(folder, chatId, this.o.keep ?? CHECKPOINT_KEEP, deadline).catch(() => {})
        return { n, commit }
      } finally { rmQuiet(w.index) }
    } catch (e) {
      if (r) this.clearLeftovers(r)
      return { skip: this.skipOf(e) }
    }
  }

  /** Keep the chat's last `keep` checkpoints (with their kept lists and undone marks). */
  async prune(folder: string, chatId: string, keep: number, deadline = Date.now() + this.timeout()) {
    const refs = await this.list(folder, chatId, deadline)
    const old = refs.slice(0, Math.max(0, refs.length - keep))
    if (!old.length) return 0
    const prefix = chatRefPrefix(folder, chatId)
    const lines = old.flatMap((x) => [`delete ${prefix}${x.n}`, `delete ${prefix}kept/${x.n}`, `delete ${prefix}undone/${x.n}`])
    // (a ref that is not there fails the whole transaction: only those that are)
    const have = new Set((await this.text(['for-each-ref', '--format=%(refname)', prefix], { cwd: folder, deadline })).split('\n'))
    await this.git(['update-ref', '--stdin'], { cwd: folder, deadline, input: lines.filter((l) => have.has(l.slice(7))).map((l) => `${l}\n`).join('') })
    return old.length
  }

  /** Delete this folder's checkpoints (it was unlinked), or one chat's; never another folder's. */
  async forget(folder: string, chatId?: string): Promise<number> {
    if (chatId !== undefined && !SAFE_CHAT.test(chatId)) return 0
    return serial(folder, async () => {
      const deadline = Date.now() + this.timeout()
      const r = await this.repo(folder, deadline).catch(() => null)
      if (!r) return 0
      const root = chatId ? chatRefPrefix(folder, chatId) : `${CHECKPOINT_REF_ROOT}/${folderKey(folder)}/`
      const out = await this.text(['for-each-ref', '--format=%(refname)', root], { cwd: folder, deadline })
      const refs = out.split('\n').map((l) => l.trim()).filter((l) => l.startsWith(root))
      if (!refs.length) return 0
      await this.git(['update-ref', '--stdin'], { cwd: folder, deadline, input: refs.map((x) => `delete ${x}\n`).join('') })
      return refs.filter((x) => /\/\d+$/.test(x) && !/\/(kept|undone)\/\d+$/.test(x)).length
    })
  }

  private async commitOf(folder: string, chatId: string, n: number, deadline: number): Promise<string | null> {
    if (!SAFE_CHAT.test(chatId) || !Number.isInteger(n) || n < 0) return null
    const out = await this.git(['rev-parse', '--verify', '--quiet', `${chatRefPrefix(folder, chatId)}${n}^{commit}`], { cwd: folder, deadline, ok: [1] })
    const c = out.out.toString('utf8').trim()
    return /^[0-9a-f]{40,64}$/.test(c) ? c : null
  }

  /** The raw changes between two trees or commits, folder-relative. Gitlinks (nested repositories) are left out. */
  private async raw(folder: string, from: string, to: string, deadline: number, renames: boolean, links?: Set<string>): Promise<Raw[]> {
    const out = await this.text(['diff', '--raw', '-z', '--no-abbrev', renames ? '-M' : '--no-renames', '--relative', '--no-ext-diff', '--no-textconv', from, to, '--', '.'], { cwd: folder, deadline })
    const f = out.split('\0')
    const got: Raw[] = []
    for (let i = 0; i < f.length - 1;) {
      const head = f[i]!
      if (!head.startsWith(':')) { i++; continue }
      const [srcMode = '', dstMode = '', , , st = ''] = head.slice(1).split(' ')
      const s = st[0] ?? 'M'
      if (s === 'R' || s === 'C') {
        const a = f[i + 1]!, b = f[i + 2]!
        i += 3
        if (srcMode === '160000' || dstMode === '160000') { links?.add(b); continue }
        got.push(s === 'R' ? { status: 'R', path: b, from: a, srcMode, dstMode } : { status: 'A', path: b, srcMode, dstMode })
      } else {
        const p = f[i + 1]!
        i += 2
        if (srcMode === '160000' || dstMode === '160000') { links?.add(p); continue }
        got.push({ status: s === 'A' || s === 'D' ? s : 'M', path: p, srcMode, dstMode })
      }
    }
    return got
  }

  /** What changed between two of the chat's checkpoints: files with M/A/D/R and line counts. */
  async stat(folder: string, chatId: string, before: number, after: number): Promise<DevTurnChanges> {
    const deadline = Date.now() + this.timeout()
    try {
      await this.repo(folder, deadline)
      return await this.statNow(folder, chatId, before, after, deadline)
    } catch (e) { return { before, after, files: [], count: 0, add: 0, del: 0, skipped: this.skipOf(e) } }
  }

  private async statNow(folder: string, chatId: string, before: number, after: number, deadline: number): Promise<DevTurnChanges> {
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
      if (!(await this.repo(folder, deadline))) return { ok: false, code: 'gone' }
      const a = await this.commitOf(folder, chatId, before, deadline)
      const b = await this.commitOf(folder, chatId, after, deadline)
      if (!a || !b) return { ok: false, code: 'gone' }
      const st = await this.statNow(folder, chatId, before, after, deadline)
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

  /** the paths that were on disk but not captured at checkpoint n, and the files left out for their size with their
   * size and time (null: the list was cut or is missing) */
  private async keptAt(folder: string, chatId: string, n: number, deadline: number): Promise<{ has(p: string): boolean; big: Map<string, string>; subs: Map<string, string> } | null> {
    const r = await this.git(['cat-file', 'blob', `${chatRefPrefix(folder, chatId)}kept/${n}`], { cwd: folder, deadline, ok: [128], max: KEPT_MAX + 64 })
    if (r.code !== 0) return null
    const s = r.out.toString('utf8')
    if (s.endsWith(CUT)) return null
    const files = new Set<string>(), dirs: string[] = [], big = new Map<string, string>(), subs = new Map<string, string>()
    for (const e of s.split('\0').filter(Boolean)) {
      if (e.startsWith(BIG)) { const end = e.indexOf(BIG, 1); const p = e.slice(end + 1); big.set(p, e.slice(1, end)); files.add(p) }
      else if (e.startsWith(SUB)) { const end = e.indexOf(SUB, 1); subs.set(e.slice(end + 1), e.slice(1, end)) }
      else if (e.endsWith('/')) dirs.push(e)
      else files.add(e)
    }
    return { has: (p) => files.has(p) || dirs.some((d) => p.startsWith(d)), big, subs }
  }

  /** the chat's turns (a "before" and its "after"), oldest first, and which were undone */
  private async turns(folder: string, chatId: string, deadline: number): Promise<{ turns: Turn[]; undone: Set<number> }> {
    const points = await this.list(folder, chatId, deadline)
    const byN = new Map(points.map((p) => [p.n, p]))
    const turns: Turn[] = []
    for (const p of points) if (p.turnOf !== null && byN.has(p.turnOf)) turns.push({ before: byN.get(p.turnOf)!, after: p })
    const out = await this.text(['for-each-ref', '--format=%(refname)', `${chatRefPrefix(folder, chatId)}undone/`], { cwd: folder, deadline })
    const undone = new Set(out.split('\n').map((l) => /\/undone\/(\d+)$/.exec(l.trim())?.[1]).filter((x): x is string => !!x).map(Number))
    return { turns, undone }
  }

  /**
   * Undo the turn that started at checkpoint `before` and every later turn of the chat that is not undone yet. Only the
   * paths those turns changed are put back as they were before the first of them; any of those paths that changed
   * outside the turns (between two of them, or since the last one) is a conflict: listed, and only `force` overwrites
   * them. A file is removed only when a turn added it and it was not on disk before that turn (and it is not ignored
   * once the rest is back). A folder in the way of a file: refused (`blocked`), never removed.
   */
  async undo(folder: string, chatId: string, before: number, force = false): Promise<DevUndoResult> {
    if (!SAFE_CHAT.test(chatId)) return { ok: false, code: 'gone' }
    return serial(folder, () => this.undoNow(folder, chatId, before, force))
  }

  private async undoNow(folder: string, chatId: string, before: number, force: boolean): Promise<DevUndoResult> {
    const deadline = Date.now() + this.timeout() * 3
    let tmp: string | null = null
    let r: Repo | null = null
    try {
      r = await this.repo(folder, deadline)
      if (!r) return { ok: false, code: 'gone' }
      this.clearLeftovers(r)
      const { turns, undone } = await this.turns(folder, chatId, deadline)
      const first = turns.findIndex((t) => t.before.n === before)
      if (first < 0 || undone.has(before)) return { ok: false, code: 'gone' }
      const todo = turns.slice(first).filter((t) => !undone.has(t.before.n))

      // ---- the plan: nothing on disk changes until it is whole ----
      // each turn's own changes (no renames: a rename is its old path removed and its new path added)
      const links = new Set<string>()
      const own = await Promise.all(todo.map((t) => this.raw(folder, t.before.commit, t.after.commit, deadline, false, links)))
      const touched = new Set(own.flat().map((x) => x.path))
      const kepts = await Promise.all(todo.map(async (t) => ({ before: await this.keptAt(folder, chatId, t.before.n, deadline), after: await this.keptAt(folder, chatId, t.after.n, deadline) })))
      const conflicts = new Set<string>()
      // between two of the turns: a touched path changed (the person, another chat, another program)
      for (let i = 0; i + 1 < todo.length; i++) for (const x of await this.raw(folder, todo[i]!.after.commit, todo[i + 1]!.before.commit, deadline, false)) if (touched.has(x.path)) conflicts.add(x.path)
      // since the last of them
      const now = await this.writeTree(r, deadline)
      tmp = now.index
      const last = todo.at(-1)!
      for (const x of await this.raw(folder, last.after.commit, now.tree, deadline, false)) if (touched.has(x.path)) conflicts.add(x.path)
      // what to do: the touched paths that differ now from before the first of the turns
      const target = todo[0]!.before.commit
      const back: string[] = [], removeAll: string[] = []
      for (const x of await this.raw(folder, now.tree, target, deadline, false)) {
        if (!touched.has(x.path)) continue
        if (x.status === 'D') removeAll.push(x.path)
        else back.push(x.path)
      }
      const real = fs.realpathSync(folder)
      // a file is removed only when a turn added it and it was not on disk before that turn (its kept list)
      const remove: string[] = []
      for (const p of removeAll) {
        const i = own.findIndex((o) => o.some((x) => x.path === p && x.status === 'A'))
        const kept = i >= 0 ? kepts[i]!.before : null
        if (i < 0 || !kept || kept.has(p)) continue
        remove.push(p)
      }
      // ... and is not ignored now (check-ignore takes pathspecs: "./" keeps a name like ":(glob)*" a plain path)
      if (remove.length) {
        const ci = await this.git(['check-ignore', '--no-index', '-z', '--stdin'], { cwd: folder, deadline, env: { GIT_LITERAL_PATHSPECS: '0' }, input: remove.map((p) => `./${p}\0`).join(''), ok: [1] })
        const ignored = new Set(ci.out.toString('utf8').split('\0').filter(Boolean).map((p) => p.replace(/^\.\//, '')))
        for (let i = remove.length - 1; i >= 0; i--) if (ignored.has(remove[i]!)) remove.splice(i, 1)
      }
      // a path written back that is on disk under exactly its name but was not captured now (ignored, too big): changed
      // outside the turns
      const nowHas = new Set((await this.text(['ls-tree', '-r', '-z', '--name-only', '--full-tree', now.tree], { cwd: folder, deadline })).split('\0').filter(Boolean).map((p) => (r!.prefix && p.startsWith(r!.prefix) ? p.slice(r!.prefix.length) : p)))
      for (const p of back) if (!nowHas.has(p) && existsExact(real, p)) conflicts.add(p)
      // a path already as it was before the turns (absent, or its old content: a retry after a partial Undo, or the
      // person put it back) is done, not a conflict: only what Undo will still change is listed
      const pending = new Set([...back, ...remove])
      for (const p of [...conflicts]) if (!pending.has(p)) conflicts.delete(p)
      // a case-insensitive disk: a path written back whose file is there under another case of its name. When git
      // took that file for this path (a tracked file renamed by case, maybe edited), it is the turn's: removed first,
      // then the path written back. Any other: in the way, named as it is on disk
      const caseRenames: string[] = []
      const blockedNames: string[] = []
      const removingFold = new Set(remove.map(fold))
      for (const p of back) {
        if (existsExact(real, p) || !exists(path.join(real, p)) || removingFold.has(fold(p))) continue
        const q = diskName(real, p)
        if (q && q !== p && nowHas.has(p) && !nowHas.has(q) && fs.lstatSync(path.join(real, q)).isFile()) caseRenames.push(q)
        else blockedNames.push(q ?? p)
      }
      if (conflicts.size && !force) {
        const files = [...conflicts].sort().slice(0, 50)
        const removing = new Set(remove)
        return { ok: false, code: 'changed', files, removes: files.filter((f) => removing.has(f)) }
      }
      // in the way, never removed: a folder where a file goes, a file where a folder must be, or another file whose name
      // differs only in case (a case-insensitive disk) that is not removed first
      const blocked = [...back.filter((p) => inTheWay(real, p)), ...blockedNames]
      if (blocked.length) return { ok: false, code: 'blocked', files: [...new Set(blocked)].slice(0, 50) }
      // files left out for their size that a turn changed: not undone, said so
      const tooLarge = new Set<string>()
      for (const k of kepts) {
        if (!k.before || !k.after) continue
        for (const [p, sig] of k.after.big) if (k.before.big.get(p) !== sig) tooLarge.add(p)
        for (const p of k.before.big.keys()) if (!k.after.big.has(p)) tooLarge.add(p)
      }
      // submodules a turn moved (their pointer) or edited inside: Undo does not reach into them, said so
      const submodules = new Set(links)
      for (const k of kepts) {
        if (!k.before || !k.after) continue
        for (const [p, sig] of k.after.subs) if (k.before.subs.get(p) !== sig) submodules.add(p)
      }

      // ---- apply: removals first (a case-only rename: the turn's name goes, then the original comes back) ----
      const done: string[] = []
      try {
        for (const p of [...remove, ...caseRenames]) {
          const abs = path.resolve(real, p)
          if (!inside(real, abs) || !realParentInside(real, abs) || !existsExact(real, p)) continue
          if (fs.lstatSync(abs).isDirectory()) continue
          fs.unlinkSync(abs)
          done.push(p)
          pruneEmptyDirs(real, path.dirname(abs))
        }
        if (back.length) {
          const idx = path.join(r.gitDir, `mycel-checkpoint-index-${randomBytes(6).toString('hex')}`)
          try {
            await this.git(['read-tree', target], { cwd: folder, deadline, env: { GIT_INDEX_FILE: idx } })
            await this.git(['checkout-index', '-f', '-z', '--stdin'], { cwd: folder, deadline, env: { GIT_INDEX_FILE: idx }, input: back.map((p) => `${p}\0`).join('') })
            done.push(...back)
          } finally { rmQuiet(idx); rmQuiet(`${idx}.lock`) }
        }
      } catch {
        // stopped halfway: what was changed is said (the turns are not marked undone)
        return { ok: false, code: 'partial', files: done.slice(0, 50) }
      }
      // those turns are undone (a later Undo of an earlier turn leaves them out)
      const prefix = chatRefPrefix(folder, chatId)
      await this.git(['update-ref', '--stdin'], { cwd: folder, deadline, input: todo.map((t) => `update ${prefix}undone/${t.before.n} ${t.after.commit}\n`).join('') })
      return { ok: true, ...(tooLarge.size ? { tooLarge: [...tooLarge].sort().slice(0, 50) } : {}), ...(submodules.size ? { submodules: [...submodules].sort().slice(0, 50) } : {}) }
    } catch {
      return { ok: false, code: 'failed' }
    } finally {
      if (tmp) { rmQuiet(tmp); rmQuiet(`${tmp}.lock`) }
      if (r) this.clearLeftovers(r)
    }
  }
}

function rmQuiet(f: string) { try { fs.rmSync(f, { force: true }) } catch {} }
function exists(p: string) { try { fs.lstatSync(p); return true } catch { return false } }
/** a name folded as a case-insensitive disk compares it */
const fold = (p: string) => p.normalize('NFC').toLowerCase()
/** the name `rel` has on disk, each part as the folder lists it (a case-insensitive match); null: not there */
function diskName(root: string, rel: string): string | null {
  let dir = root
  const out: string[] = []
  for (const part of rel.split('/')) {
    let names: string[]
    try { names = fs.readdirSync(dir) } catch { return null }
    const hit = names.find((n) => n.normalize('NFC') === part.normalize('NFC')) ?? names.find((n) => fold(n) === fold(part))
    if (!hit) return null
    out.push(hit)
    dir = path.join(dir, hit)
  }
  return out.join('/')
}

/** `rel` is on disk under exactly this name, every part of it (a case-insensitive disk finds "A.txt" for "a.txt") */
function existsExact(root: string, rel: string): boolean {
  let dir = root
  for (const part of rel.split('/')) {
    let names: string[]
    try { names = fs.readdirSync(dir) } catch { return false }
    if (!names.some((n) => n.normalize('NFC') === part.normalize('NFC'))) return false
    dir = path.join(dir, part)
  }
  return true
}
function insideOrSame(root: string, p: string) { return p === root || inside(root, p) }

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

/** writing `rel` back would need a folder removed (one is where the file goes) or a file replaced by a folder (one of
 * its parents is a file), or goes out through a symlinked folder */
function inTheWay(root: string, rel: string): boolean {
  const abs = path.resolve(root, rel)
  if (!inside(root, abs) || !realParentInside(root, abs)) return true
  try { if (fs.lstatSync(abs).isDirectory()) return true } catch {}
  for (let d = path.dirname(abs); inside(root, d); d = path.dirname(d)) {
    try { if (!fs.lstatSync(d).isDirectory()) return true } catch { /* not there: made */ }
  }
  return false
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
 * (`--resume <session> --resume-session-at <message> --fork-session`; a flag `claude --help` does not list, so the app
 * checks that this CLI takes it: `flagOk`). With no message to cut at, no session or a CLI without it: a fresh session
 * whose message starts with the server's note. Returns the run's args to use and the extra CLI flags.
 */
export function withRewind<A extends { resume: string | null; message: string; rewind?: { at: string | null; note: string } | undefined }>(a: A, flagOk: boolean): { a: A; extra: string[] } {
  const rw = a.rewind
  if (!rw) return { a, extra: [] }
  if (rw.at && a.resume && /^[A-Za-z0-9-]{1,100}$/.test(rw.at) && flagOk) return { a, extra: ['--resume-session-at', rw.at, '--fork-session'] }
  return { a: { ...a, resume: null, message: rw.note ? `${rw.note}\n\n${a.message}` : a.message }, extra: [] }
}

/** the CLI's answer to `-p --resume-session-at <x>` with no --resume: it knows the flag (it asks for --resume) */
export const rewindFlagKnown = (out: string) => /resume-session-at requires --resume/i.test(out)
