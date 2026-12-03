// The tree rules of the folder sync (plan "Tree rules, one check for every tree"), and the small git plumbing that
// builds trees and commits without a working tree.
//
// validTree is the one check before any tree is committed or written out (a computer's send, a team-side commit; later
// a merge result, a restore point, a purge rewrite): `git ls-tree -rz` of the tree, and every entry must be a file of
// mode 100644 or 100755 (never 120000 links, 160000 submodules), its path must pass the exclusion table and the
// bad-path rules (shared/src/manifest/exclude.ts judgePath), lie outside every limited subfolder, and no two paths may
// fold to one name (foldCollisions). A tree that fails is not used.
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { foldCollisions, judgePath } from '@mycel/shared/manifest/exclude'
import { EMPTY_TREE, runGit, type GitOut, type GitRun } from './git'

export type Mode = '100644' | '100755'
export interface TreeEntry { path: string; mode: Mode; oid: string }

/** The git id of a blob with these bytes (SHA-1 repos): no git call needed. */
export function blobOid(bytes: Uint8Array): string {
  return crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex')
}

export const isUnderAny = (p: string, folders: readonly string[]) => folders.some((f) => p === f || p.startsWith(f + '/'))

export type TreeVerdict = { ok: true; entries: TreeEntry[] } | { ok: false; reason: string; path: string }

/** Read the entries of `ls-tree -rz` (mode SP type SP oid TAB path NUL). Folders are not listed (-r). */
export function parseLsTree(out: Buffer): { mode: string; type: string; oid: string; path: string }[] {
  const items: { mode: string; type: string; oid: string; path: string }[] = []
  for (const rec of out.toString('utf8').split('\0')) {
    if (!rec) continue
    const tab = rec.indexOf('\t')
    const [mode, type, oid] = rec.slice(0, tab).split(' ')
    items.push({ mode: mode!, type: type!, oid: oid!, path: rec.slice(tab + 1) })
  }
  return items
}

/** The rules for a list of entries (see the header); `limited`: limited subfolders, relative to the synced folder. */
export function checkEntries(items: readonly { mode: string; type?: string; path: string }[], limited: readonly string[]): { ok: true } | { ok: false; reason: string; path: string } {
  for (const e of items) {
    if (e.mode === '120000') return { ok: false, reason: 'link', path: e.path }
    if (e.mode === '160000' || e.type === 'commit') return { ok: false, reason: 'submodule', path: e.path }
    if (e.mode !== '100644' && e.mode !== '100755') return { ok: false, reason: `mode ${e.mode}`, path: e.path }
    if (e.type !== undefined && e.type !== 'blob') return { ok: false, reason: `type ${e.type}`, path: e.path }
    const v = judgePath(e.path)
    if (v.kind === 'exclude') return { ok: false, reason: `excluded (${v.rule})`, path: e.path }
    if (v.kind === 'refuse') return { ok: false, reason: v.reason, path: e.path }
    if (isUnderAny(e.path, limited)) return { ok: false, reason: 'limited folder', path: e.path }
  }
  const folds = foldCollisions(items.map((e) => e.path))
  if (folds.length) return { ok: false, reason: 'names that fold to one', path: folds[0]!.join(' | ') }
  return { ok: true }
}

/** Runs git calls on one repo (the repo path, the empty HOME and a folder for index files are fixed). */
export class GitRepo {
  constructor(readonly dir: string, readonly home: string, readonly tmp: string) {}

  run(args: string[], o: Omit<GitRun, 'repo' | 'home' | 'args'> = {}): Promise<GitOut> {
    return runGit({ repo: this.dir, home: this.home, args, ...o })
  }

  /** Make the bare repo (branch main) when it is not there. Its sample hooks are removed (hooksPath is /dev/null). */
  async init(): Promise<void> {
    if (fs.existsSync(path.join(this.dir, 'HEAD'))) return
    fs.mkdirSync(path.dirname(this.dir), { recursive: true, mode: 0o700 })
    await this.run(['init', '--bare', '--quiet', '--initial-branch=main', this.dir])
    fs.rmSync(path.join(this.dir, 'hooks'), { recursive: true, force: true })
  }

  /** The commit a ref points to, or null. */
  async ref(name: string): Promise<string | null> {
    const r = await this.run(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{commit}`], { okCodes: [1] })
    const s = r.stdout.toString('utf8').trim()
    return r.code === 0 && /^[0-9a-f]{40}$/.test(s) ? s : null
  }

  /** Move a ref from `old` (null: it must not exist) to `next`, or fail (compare-and-swap). */
  async casRef(name: string, next: string, old: string | null): Promise<boolean> {
    const r = await this.run(['update-ref', '--no-deref', name, next, old ?? '0'.repeat(40)], { okCodes: [128, 1] })
    return r.code === 0
  }

  /** The tree of a commit. */
  async treeOf(commit: string): Promise<string> {
    return (await this.run(['rev-parse', '--verify', '--end-of-options', `${commit}^{tree}`])).stdout.toString('utf8').trim()
  }

  /** Is this a commit of the repo? */
  async hasCommit(id: string): Promise<boolean> {
    const r = await this.run(['cat-file', '-e', '--end-of-options', `${id}^{commit}`], { okCodes: [1, 128] })
    return r.code === 0
  }

  /** The entries of a tree (all files, -r). */
  async lsTree(tree: string): Promise<{ mode: string; type: string; oid: string; path: string }[]> {
    if (tree === EMPTY_TREE) return []
    return parseLsTree((await this.run(['ls-tree', '-rz', '--full-tree', '--end-of-options', tree])).stdout)
  }

  /** validTree (see the header). */
  async validTree(tree: string, limited: readonly string[]): Promise<TreeVerdict> {
    const items = await this.lsTree(tree)
    const v = checkEntries(items, limited)
    if (!v.ok) return v
    return { ok: true, entries: items.map((e) => ({ path: e.path, mode: e.mode as Mode, oid: e.oid })) }
  }

  /** The oids of `oids` that the repo does not hold. */
  async missing(oids: Iterable<string>): Promise<Set<string>> {
    const list = [...new Set(oids)]
    if (!list.length) return new Set()
    const out = (await this.run(['cat-file', '--batch-check'], { input: list.join('\n') + '\n' })).stdout.toString('utf8')
    const miss = new Set<string>()
    for (const line of out.split('\n')) { const m = /^([0-9a-f]{40}) missing$/.exec(line); if (m) miss.add(m[1]!) }
    return miss
  }

  /** Write blobs (one fast-import stream per batch of about 32 MB; `--no-filters` semantics: bytes as they are). */
  async writeBlobs(blobs: Iterable<Uint8Array>): Promise<void> {
    let parts: Uint8Array[] = []
    let size = 0
    const flush = async () => {
      if (!parts.length) return
      await this.run(['fast-import', '--quiet'], { input: Buffer.concat(parts) })
      parts = []; size = 0
    }
    for (const b of blobs) {
      parts.push(Buffer.from(`blob\ndata ${b.length}\n`), b, Buffer.from('\n'))
      size += b.length
      if (size >= 32 * 1024 * 1024) await flush()
    }
    await flush()
  }

  /** The bytes of a blob. */
  async blob(oid: string): Promise<Buffer> {
    return (await this.run(['cat-file', 'blob', oid])).stdout
  }

  /** A tree with exactly these entries (a temporary index file; nothing else is read). */
  async buildTree(entries: readonly TreeEntry[]): Promise<string> {
    if (!entries.length) return EMPTY_TREE
    fs.mkdirSync(this.tmp, { recursive: true, mode: 0o700 })
    const index = path.join(this.tmp, `index-${crypto.randomUUID()}`)
    try {
      const env = { GIT_INDEX_FILE: index }
      await this.run(['read-tree', '--empty'], { env })
      const input = Buffer.concat(entries.map((e) => Buffer.from(`${e.mode} ${e.oid}\t${e.path}\0`, 'utf8')))
      await this.run(['update-index', '-z', '--index-info'], { env, input })
      return (await this.run(['write-tree'], { env })).stdout.toString('utf8').trim()
    } finally { fs.rmSync(index, { force: true }); fs.rmSync(index + '.lock', { force: true }) }
  }

  /** A commit of `tree` with these parents, authored and committed by `who` (`<id> <id@users.invalid>`). */
  async commit(tree: string, parents: readonly string[], who: { name: string; email: string }, message: string, at = new Date()): Promise<string> {
    const date = `${Math.floor(at.getTime() / 1000)} +0000`
    const env = { GIT_AUTHOR_NAME: who.name, GIT_AUTHOR_EMAIL: who.email, GIT_AUTHOR_DATE: date, GIT_COMMITTER_NAME: who.name, GIT_COMMITTER_EMAIL: who.email, GIT_COMMITTER_DATE: date }
    const args = ['commit-tree', tree, ...parents.flatMap((p) => ['-p', p])]
    return (await this.run(args, { env, input: message.endsWith('\n') ? message : message + '\n' })).stdout.toString('utf8').trim()
  }

  /** Paths changed between two commits' trees (null `from`: every file of `to`). */
  async diff(from: string | null, to: string): Promise<{ changed: string[]; deleted: string[] }> {
    const out = (await this.run(['diff-tree', '-r', '-z', '--no-renames', '--name-status', '--no-commit-id', from ?? EMPTY_TREE, to])).stdout.toString('utf8').split('\0')
    const changed: string[] = [], deleted: string[] = []
    for (let i = 0; i + 1 < out.length; i += 2) {
      const st = out[i]!, p = out[i + 1]!
      if (!st) break
      if (st === 'D') deleted.push(p)
      else changed.push(p)
    }
    return { changed, deleted }
  }

  /** The size of the repo folder on disk (objects and refs). */
  bytes(): number {
    let total = 0
    const stack = [this.dir]
    while (stack.length) {
      const d = stack.pop()!
      let names: fs.Dirent[]
      try { names = fs.readdirSync(d, { withFileTypes: true }) } catch { continue }
      for (const e of names) {
        const abs = path.join(d, e.name)
        if (e.isDirectory()) stack.push(abs)
        else if (e.isFile()) { try { total += fs.lstatSync(abs).size } catch { /* gone */ } }
      }
    }
    return total
  }
}
