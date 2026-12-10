// The merge of a computer's send whose base is not main (plan docs/AGENTS/plan/20261202-0756-terminal-project-git.md,
// "Applying a send" steps 5-7; docs/decisions/20261202-folder-sync.md). Only trees and blobs here: the service writes
// the result through TeamFiles (server/src/sync/service.ts mergeApply).
//
// Three entry maps: B (the computer's base), O (main: the team) and T (the computer's commit on B).
// 1. Before the merge, a file that both sides changed is kept both (the team file stays, the computer's version becomes
//    a conflict copy) when either side is over MERGE_LIMITS.textBytes or textLines, is not UTF-8 text, or is a picture,
//    video or audio file. T gets B's entry for it, so git does not merge it.
// 2. `git merge-tree --write-tree -z` through the one git runner (git.ts runGit; git is its own process, so it is the
//    worker), with a 10 s limit. More than MERGE_LIMITS.renameMax added and deleted paths: rename detection off
//    (`-c merge.renames=false`; git 2.38-2.49 do not read it in merge-tree, but merge.renameLimit=1000 stops the costly
//    inexact detection there).
// 3. The result is read by the conflict type of each message (git keeps these words stable):
//    - "CONFLICT (contents)" and "CONFLICT (add/add)": a text conflict. The team version stays for now; the blob with
//      markers waits for the AI (server/src/sync/pending.ts).
//    - "CONFLICT (modify/delete)": the edit wins (git left the edited version in the tree). Except a team delete that a
//      folder restore made or content deleted for good after the base (`deletedByRestore`: service.ts restoreDeletes,
//      from history.ts restoresBetween, and purgedSince): those are authoritative for deletes, so the computer's edit is
//      kept as a conflict copy and the file does not come back (also when a rewrite left it out of the base: step 0).
//    - "CONFLICT (binary)": keep both.
//    - every other conflict (file/directory, rename/rename, rename/delete, directory renames ...) and every path that is
//      in neither side (git invents names such as "d~<commit>"): the team's shape stays, and each of the computer's
//      entries there is kept at its own path when that path is free, else as a conflict copy. This runs BEFORE validTree.
// 4. Timeout: a merge by path with no content merge: a path that only one side changed takes that side; a path both
//    changed keeps both; edit against delete: the edit wins.
import { EMPTY_TREE, GitError } from './git'
import { mediaKind } from './media'
import type { GitRepo, Mode, TreeEntry } from './tree'

export const MERGE_LIMITS = { timeoutMs: 10_000, textBytes: 512 * 1024, textLines: 20_000, renameMax: 1000 }

export type Entries = Map<string, TreeEntry>

/** A computer's entry kept next to the team's: `at` is the path the copy is written next to (the team file stays
 * there); `copyAt` set: the copy's own path (the team's shape at `at` blocks it). */
export interface KeepBoth { at: string; entry: TreeEntry; copyAt?: string }

export interface TextConflict {
  path: string
  /** the team's blob (it stays in the team folder until the AI combines) */
  ours: string
  /** the computer's blob */
  theirs: string
  /** the blob with conflict markers, shown at chat:sync/ */
  merged: string
}

export interface MergeResult {
  /** the folder after the merge (at a text conflict: the team's version) */
  final: Entries
  conflicts: TextConflict[]
  keepBoth: KeepBoth[]
  /** the merged tree with the markers (null: no text conflict) */
  markersTree: string | null
  timedOut: boolean
  renamesOff: boolean
}

const STRUCTURE_OK = new Set(['Auto-merging', 'CONFLICT (contents)', 'CONFLICT (add/add)', 'CONFLICT (modify/delete)', 'CONFLICT (binary)'])

export interface MergeTreeOut {
  tree: string
  /** conflicted paths: stage (1 base, 2 ours, 3 theirs) -> entry */
  stages: Map<string, Map<number, { mode: string; oid: string }>>
  messages: { paths: string[]; type: string }[]
}

/** Read `git merge-tree --write-tree -z` (without --name-only): the tree, the conflicted entries, the messages. */
export function parseMergeTree(out: Buffer): MergeTreeOut {
  const parts = out.toString('utf8').split('\0')
  let i = 0
  const tree = parts[i++]!.trim()
  const stages = new Map<string, Map<number, { mode: string; oid: string }>>()
  // conflicted file info: "<mode> <oid> <stage>\t<path>", up to an empty part
  while (i < parts.length && parts[i] !== '') {
    const rec = parts[i++]!
    const tab = rec.indexOf('\t')
    const [mode, oid, stage] = rec.slice(0, tab).split(' ')
    const p = rec.slice(tab + 1)
    if (!stages.has(p)) stages.set(p, new Map())
    stages.get(p)!.set(Number(stage), { mode: mode!, oid: oid! })
  }
  i++
  // messages: "<n>" then n paths, the type, the message
  const messages: { paths: string[]; type: string }[] = []
  while (i < parts.length) {
    const raw = parts[i++]!
    const n = Number(raw.trim())
    if (!raw.trim() || !Number.isInteger(n) || n < 1) continue
    const paths = parts.slice(i, i + n); i += n
    const type = parts[i++] ?? ''
    i++ // the message words
    messages.push({ paths, type })
  }
  return { tree, stages, messages }
}

/** Is this file text the merge may combine (UTF-8, no NUL, within the size and line limits)? */
export function mergeableText(bytes: Uint8Array): boolean {
  if (bytes.length > MERGE_LIMITS.textBytes || bytes.includes(0)) return false
  let lines = 0
  for (const b of bytes) if (b === 10 && ++lines > MERGE_LIMITS.textLines) return false
  try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); return true } catch { return false }
}

const same = (a: TreeEntry | undefined, b: TreeEntry | undefined) => (a?.oid ?? null) === (b?.oid ?? null)

/** The paths both sides changed to different content, both still there. */
export function bothChanged(B: Entries, O: Entries, T: Entries): string[] {
  const out: string[] = []
  for (const [p, t] of T) {
    const o = O.get(p)
    if (!o || same(o, t) || same(t, B.get(p)) || same(o, B.get(p))) continue
    out.push(p)
  }
  return out
}

/** More added and deleted paths than MERGE_LIMITS.renameMax (both sides against the base): rename detection off. */
export function renamesOffFor(B: Entries, O: Entries, T: Entries): boolean {
  let n = 0
  for (const side of [O, T]) {
    for (const p of side.keys()) if (!B.has(p)) n++
    for (const p of B.keys()) if (!side.has(p)) n++
  }
  return n > MERGE_LIMITS.renameMax
}

/** The folders of a set of entries (every path's parents), to find a file/folder clash without a walk. */
function foldersOf(F: Entries): Set<string> {
  const d = new Set<string>()
  for (const k of F.keys()) { let i = k.indexOf('/'); while (i > 0) { d.add(k.slice(0, i)); i = k.indexOf('/', i + 1) } }
  return d
}

/** Is `p` blocked in F (a team file on the way, or a folder at p)? `dirs`: foldersOf(F). */
function blocked(p: string, F: Entries, dirs: Set<string>): boolean {
  if (dirs.has(p)) return true
  let i = p.indexOf('/')
  while (i > 0) { if (F.has(p.slice(0, i))) return true; i = p.indexOf('/', i + 1) }
  return false
}

/** A free path for the computer's entry at `p` when the team's shape blocks it: the first part of the path that is a
 * team file (or, at the end, a team folder) gets the conflict-copy name (`name`). */
export function copyPathFor(p: string, F: Entries, name: (seg: string) => string, dirs = foldersOf(F)): string {
  const segs = p.split('/')
  for (let i = 0; i < segs.length; i++) {
    const pre = segs.slice(0, i + 1).join('/')
    const last = i === segs.length - 1
    if ((!last && F.has(pre)) || (last && (F.has(pre) || dirs.has(pre)))) { segs[i] = name(segs[i]!); break }
  }
  const want = segs.join('/')
  let out = want
  for (let n = 2; F.has(out) || blocked(out, F, dirs); n++) out = `${want} (${n})`
  return out
}

const addDirs = (dirs: Set<string>, p: string) => { let i = p.indexOf('/'); while (i > 0) { dirs.add(p.slice(0, i)); i = p.indexOf('/', i + 1) } }

/** Put the computer's entry `t` at `p` when free, else keep it both (next to the team file, or at a copy path). */
function place(F: Entries, dirs: Set<string>, keep: KeepBoth[], p: string, t: TreeEntry, name: (seg: string) => string) {
  if (F.has(p)) { if (!same(F.get(p), t)) keep.push({ at: p, entry: t }); return }
  if (!blocked(p, F, dirs)) { F.set(p, t); addDirs(dirs, p); return }
  const copyAt = copyPathFor(p, F, name, dirs)
  keep.push({ at: p, entry: { ...t, path: copyAt }, copyAt })
}

/** Any file of F that is under another file of F, or that is a folder too (a clash the merge left): an entry that is
 * not the team's moves to keep-both. */
function fixClashes(F: Entries, O: Entries, keep: KeepBoth[], name: (seg: string) => string) {
  const dirs = foldersOf(F)
  for (const [p, e] of [...F]) {
    if (O.has(p) && same(O.get(p), e)) continue
    if (!blocked(p, F, dirs)) continue
    F.delete(p)
    const copyAt = copyPathFor(p, F, name, dirs)
    keep.push({ at: p, entry: { ...e, path: copyAt }, copyAt })
  }
}

/** The computer's edit of a file a restore deleted: a conflict copy next to where it was (never the file itself). */
function restoreCopy(p: string, t: TreeEntry, name: (seg: string) => string): KeepBoth {
  const i = p.lastIndexOf('/')
  const copyAt = `${i < 0 ? '' : p.slice(0, i + 1)}${name(p.slice(i + 1))}`
  return { at: p, entry: { ...t, path: copyAt }, copyAt }
}

/** The merge by path only (a timeout): see the header, step 4. */
export function mergeByPath(B: Entries, O: Entries, T: Entries, name: (seg: string) => string, deletedByRestore?: (p: string) => boolean): { final: Entries; keepBoth: KeepBoth[] } {
  const F: Entries = new Map(O)
  const keep: KeepBoth[] = []
  const later: [string, TreeEntry][] = []
  for (const p of new Set([...B.keys(), ...T.keys()])) {
    const b = B.get(p), o = O.get(p), t = T.get(p)
    if (same(t, b)) continue // the computer did not change it
    // only the computer changed it (a path the team had as base had it is replaced; a new path is placed)
    if (same(o, b)) { if (t) later.push([p, t]); else F.delete(p); continue }
    if (!t) continue // the computer deleted, the team edited: the edit wins
    if (same(o, t) && o) continue
    if (!o) { if (deletedByRestore?.(p)) keep.push(restoreCopy(p, t, name)); else later.push([p, t]); continue } // the team deleted, the computer edited: the edit wins (not over a restore)
    keep.push({ at: p, entry: t })
  }
  const dirs = foldersOf(F)
  for (const [p, t] of later) { if (F.has(p)) F.set(p, t); else place(F, dirs, keep, p, t, name) }
  return { final: F, keepBoth: keep }
}

/**
 * Merge the computer's commit `theirs` (on `base`) into `main` (see the header). `B`, `O`, `T`: the entries of base,
 * main and theirs. `name`: the conflict-copy name of one path part for the sender.
 */
export async function mergeSend(repo: GitRepo, o: { main: string; base: string; theirs: string; B: Entries; O: Entries; T: Entries; who: { name: string; email: string }; name: (seg: string) => string; deletedByRestore?: (p: string) => boolean; goneBytes?: ReadonlySet<string> }): Promise<MergeResult> {
  const keep: KeepBoth[] = []
  const T2: Entries = new Map(o.T)
  let edited = false
  // 0. bytes deleted for good (`goneBytes`) never come back from the computer, at any path: its side keeps base's entry
  // there. A path the team deleted with authority (`deletedByRestore`: a restore, or deleted for good) that the
  // computer's base no longer has either (a rewrite left it out of every point): its version is a conflict copy, as
  // for a modify/delete below, never the file itself
  for (const [p, t] of o.T) {
    const b = o.B.get(p)
    if (same(t, b) || same(o.O.get(p), t)) continue
    if (o.goneBytes?.has(t.oid)) { if (b) T2.set(p, b); else T2.delete(p); edited = true; continue }
    if (!b && !o.O.has(p) && o.deletedByRestore?.(p)) { keep.push(restoreCopy(p, t, o.name)); T2.delete(p); edited = true }
  }
  // 1. both changed and not mergeable text: keep both, and git sees base's entry on the computer's side
  const both = bothChanged(o.B, o.O, T2)
  if (both.length) {
    const sizes = await blobSizes(repo, both.flatMap((p) => [o.O.get(p)!.oid, T2.get(p)!.oid]))
    for (const p of both) {
      const oo = o.O.get(p)!, tt = T2.get(p)!
      let ok = (sizes.get(oo.oid) ?? Infinity) <= MERGE_LIMITS.textBytes && (sizes.get(tt.oid) ?? Infinity) <= MERGE_LIMITS.textBytes
      if (ok) {
        const [ob, tb] = [await repo.blob(oo.oid), await repo.blob(tt.oid)]
        ok = mergeableText(ob) && mergeableText(tb) && !mediaKind(p, ob.subarray(0, 64)) && !mediaKind(p, tb.subarray(0, 64))
      }
      if (ok) continue
      keep.push({ at: p, entry: tt })
      const b = o.B.get(p)
      if (b) T2.set(p, b); else T2.delete(p)
    }
  }
  let theirs = o.theirs
  if (keep.length || edited) theirs = await repo.commit(await repo.buildTree(sorted(T2)), [o.base], o.who, 'the computer\'s side for the merge')
  const renamesOff = renamesOffFor(o.B, o.O, T2)
  // 2. the merge, with a time limit
  let out: MergeTreeOut
  try {
    const r = await repo.run([...(renamesOff ? ['-c', 'merge.renames=false', '-c', 'diff.renames=false'] : []), 'merge-tree', '--write-tree', '-z', '--messages', o.main, theirs], { okCodes: [1], timeoutMs: MERGE_LIMITS.timeoutMs })
    out = parseMergeTree(r.stdout)
  } catch (e) {
    if (!(e instanceof GitError) || e.why !== 'timeout') throw e
    const m = mergeByPath(o.B, o.O, T2, o.name, o.deletedByRestore)
    return { final: m.final, conflicts: [], keepBoth: [...keep, ...m.keepBoth], markersTree: null, timedOut: true, renamesOff }
  }
  // 3. the result, by conflict type
  const M: Entries = new Map()
  for (const e of await repo.lsTree(out.tree)) M.set(e.path, { path: e.path, mode: e.mode as Mode, oid: e.oid })
  const F: Entries = new Map(M)
  const conflicts: TextConflict[] = []
  const structural = new Set<string>()
  for (const msg of out.messages) {
    if (!msg.type.startsWith('CONFLICT')) continue
    if (!STRUCTURE_OK.has(msg.type)) { for (const p of msg.paths) structural.add(p); continue }
    const p = msg.paths[0]!
    const st = out.stages.get(p)
    const ours = st?.get(2), th = st?.get(3)
    if (msg.type === 'CONFLICT (modify/delete)') {
      // a delete by a restore wins: the edit becomes a conflict copy
      const e = M.get(p)
      if (e && !o.O.has(p) && o.deletedByRestore?.(p)) { F.delete(p); keep.push(restoreCopy(p, e, o.name)) }
      continue
    }
    if (!ours || !th || !M.has(p)) { for (const x of msg.paths) structural.add(x); continue }
    const team = o.O.get(p) ?? { path: p, mode: ours.mode as Mode, oid: ours.oid }
    F.set(p, team)
    if (msg.type === 'CONFLICT (binary)') { keep.push({ at: p, entry: { path: p, mode: th.mode as Mode, oid: th.oid } }); continue }
    if (!conflicts.some((c) => c.path === p)) conflicts.push({ path: p, ours: ours.oid, theirs: th.oid, merged: M.get(p)!.oid })
  }
  // paths in neither side: names git made up
  for (const p of M.keys()) if (!o.O.has(p) && !T2.has(p)) structural.add(p)
  const fromComputer: [string, TreeEntry][] = []
  for (const p of structural) {
    const team = o.O.get(p)
    if (team) F.set(p, team); else F.delete(p)
    const t = T2.get(p)
    if (t && !same(t, team)) fromComputer.push([p, t])
  }
  const dirs = foldersOf(F)
  for (const [p, t] of fromComputer) place(F, dirs, keep, p, t, o.name)
  fixClashes(F, o.O, keep, o.name)
  return { final: F, conflicts, keepBoth: keep, markersTree: conflicts.length ? out.tree : null, timedOut: false, renamesOff }
}

export const sorted = (m: Entries): TreeEntry[] => [...m.values()].sort((a, b) => (a.path < b.path ? -1 : 1))

async function blobSizes(repo: GitRepo, oids: string[]): Promise<Map<string, number>> {
  const list = [...new Set(oids)]
  const out = (await repo.run(['cat-file', '--batch-check'], { input: list.join('\n') + '\n' })).stdout.toString('utf8')
  const m = new Map<string, number>()
  for (const line of out.split('\n')) { const r = /^([0-9a-f]{40}) blob (\d+)$/.exec(line); if (r) m.set(r[1]!, Number(r[2])) }
  return m
}

/** Does this version of git take `merge.renames=false` in merge-tree? (Tests: the over-1,000 case needs it.) */
export async function renamesOffHonored(repo: GitRepo): Promise<boolean> {
  const blob = async (s: string) => { await repo.writeBlobs([Buffer.from(s)]); return (await import('./tree')).blobOid(Buffer.from(s)) }
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i}`)
  const b = await blob(lines.join('\n') + '\n')
  const ob = await blob(lines.map((l, i) => (i === 25 ? 'team' : l)).join('\n') + '\n')
  const tb = await blob(lines.map((l, i) => (i === 2 ? 'computer' : l)).join('\n') + '\n')
  const who = { name: 'probe', email: 'probe@users.invalid' }
  const base = await repo.commit(await repo.buildTree([{ path: 'probe-a.txt', mode: '100644', oid: b }]), [], who, 'probe')
  const ours = await repo.commit(await repo.buildTree([{ path: 'probe-a.txt', mode: '100644', oid: ob }]), [base], who, 'probe')
  const theirs = await repo.commit(await repo.buildTree([{ path: 'probe-b.txt', mode: '100644', oid: tb }]), [base], who, 'probe')
  const r = await repo.run(['-c', 'merge.renames=false', '-c', 'diff.renames=false', 'merge-tree', '--write-tree', '-z', ours, theirs], { okCodes: [1] })
  return r.code === 1
}

export { EMPTY_TREE }
