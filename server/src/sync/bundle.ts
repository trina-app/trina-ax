// Folder sync repos in the team backups (plan "Backup (consistent under the lock)"; docs/decisions/20261205-folder-
// sync-purge.md). Each repo of <team>/.system/git/<id>.git is written as one `git bundle create --all` into the
// backup's git/ folder, so a repack, a prune or a history swap at the same time can never give a broken copy (the file
// walk leaves the bundled repos out then: system/backup.ts). The server takes each repo's lock for its bundle (the
// project's queue: rewrite.ts bundleSyncRepos); a backup from the command line (mycel-ctl) has no server lock: it waits
// for a swap in flight and bundles as it finds them (a bundle is one consistent read of the refs and what they reach).
// - git/refs.json: each repo's refs fingerprint. An incremental backup bundles only the repos whose refs changed since
//   the backup it builds on; a restore takes each repo's newest bundle along the chain. A full backup bundles all.
// - A repo that cannot be bundled (broken, unreadable) is logged and left to the file walk; it never fails the backup.
// - An empty repo (no refs) has nothing to keep: logged, not bundled.
// Restore: each bundle becomes .system/git/<id>.git again (an empty bare repo, `bundle unbundle`, the refs set). The
// off-site copy carries git/ as one git.tar (system/cloud-admin.ts); a restore reads either.
// Only git.ts runs git; no other sync module is imported (the backup code and the command line use this file).
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import { runGit, syncGit } from './git'
import { copyOffLoop } from '../files/copy-off-loop'

/** A repo folder name of .system/git (`<id>.git`). */
export const REPO_NAME = /^([0-9a-zA-Z-]{8,64})\.git$/
export const REFS_FILE = 'refs.json'
/** How long a backup without the server's lock waits for a history swap in flight (tests shorten it). */
export const bundleLimits = { swapWaitMs: 10_000, pollMs: 250 }

interface Log { warn: (msg: string, o?: Record<string, unknown>) => void; info: (msg: string, o?: Record<string, unknown>) => void }
const quiet: Log = { warn: () => {}, info: () => {} }

/** An empty HOME for git calls outside the server (removed after `fn`). */
export async function withGitHome<T>(fn: (home: string) => Promise<T>): Promise<T> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-git-home-'))
  try { return await fn(home) } finally { fs.rmSync(home, { recursive: true, force: true }) }
}

/** The ids of the repos in a team folder. */
export function repoIds(teamRoot: string): string[] {
  try { return fs.readdirSync(path.join(teamRoot, PRODUCT.systemDir, 'git')).flatMap((n) => { const m = REPO_NAME.exec(n); return m ? [m[1]!] : [] }).sort() } catch { return [] }
}

const isRepo = (dir: string) => fs.existsSync(path.join(dir, 'HEAD'))

/** The refs of a repo as one fingerprint ('' : none). */
async function refsPrint(repoDir: string, home: string): Promise<string> {
  const refs = (await runGit({ repo: repoDir, home, args: ['for-each-ref', '--format=%(objectname) %(refname)'] })).stdout.toString('utf8').trim()
  return refs ? crypto.createHash('sha256').update(refs).digest('hex') : ''
}

/** One repo as a bundle at `out` (written next to it, then renamed). false: the repo has no refs (nothing to keep). */
export async function bundleRepo(repoDir: string, out: string, home: string): Promise<boolean> {
  if (!isRepo(repoDir) || !(await refsPrint(repoDir, home))) return false
  const tmp = `${out}.partial`
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
  try {
    await runGit({ repo: repoDir, home, args: ['bundle', 'create', '--quiet', tmp, '--all'], timeoutMs: 10 * 60_000 })
    fs.renameSync(tmp, out)
  } finally { fs.rmSync(tmp, { force: true }) }
  return true
}

export interface Bundled {
  /** bundles written now and their bytes */
  count: number; bytes: number
  /** each repo's refs fingerprint ('' : empty, nothing kept); a repo bundled or unchanged since `previous` */
  refs: Record<string, string>
  /** repos that could not be bundled: the caller walks their files */
  failed: string[]
}

/**
 * The repos of the team folder as `<outDir>/<id>.bundle` (and `<outDir>/refs.json`), each through `lock` when given.
 * `previous`: the refs fingerprints of the backup this one builds on (an unchanged repo is not bundled again). null: no
 * usable git (the caller walks .system/git file by file instead, as before; with no git the sync is off).
 */
export async function bundleAll(teamRoot: string, outDir: string, o: { lock?: (id: string, fn: () => Promise<void>) => Promise<void>; log?: Log; previous?: Record<string, string> } = {}): Promise<Bundled | null> {
  if (syncGit().state !== 'ok') return null
  const log = o.log ?? quiet
  const out: Bundled = { count: 0, bytes: 0, refs: {}, failed: [] }
  const ids = repoIds(teamRoot)
  // a swap cut part way leaves only <id>.git.old / .new: those repos count too (taken from .old below)
  try { for (const n of fs.readdirSync(path.join(teamRoot, PRODUCT.systemDir, 'git'))) { const m = /^([0-9a-zA-Z-]{8,64})\.git\.(old|new)$/.exec(n); if (m && !ids.includes(m[1]!)) ids.push(m[1]!) } } catch { /* none */ }
  // no repos: no git/ folder at all (a backup without folder sync looks as before)
  if (!ids.length) return out
  {
    await withGitHome(async (home) => {
      for (const id of ids) {
        const one = async () => {
          const live = path.join(teamRoot, PRODUCT.systemDir, 'git', `${id}.git`)
          // a history swap in flight (no server lock here): wait for it to finish, else take the repo from before it
          const end = Date.now() + bundleLimits.swapWaitMs
          while ((!isRepo(live) || fs.existsSync(`${live}.old`)) && (fs.existsSync(`${live}.new`) || fs.existsSync(`${live}.old`)) && Date.now() < end) await Bun.sleep(bundleLimits.pollMs)
          let dir = live
          if (!isRepo(live) || fs.existsSync(`${live}.old`)) {
            if (isRepo(`${live}.old`)) { dir = `${live}.old`; log.warn('backup: a folder history was being swapped; its earlier copy is bundled', { id }) }
            if (!isRepo(dir)) { out.failed.push(id); log.warn('backup: a folder history is not there to bundle; its files are walked', { id }); return }
          }
          try {
            const print = await refsPrint(dir, home)
            out.refs[id] = print
            if (!print) { log.info('backup: an empty folder history (no points) is not bundled', { id }); return }
            if (o.previous?.[id] === print) return
            const file = path.join(outDir, `${id}.bundle`)
            if (await bundleRepo(dir, file, home)) { out.count++; out.bytes += fs.statSync(file).size }
          } catch (e) {
            delete out.refs[id]
            out.failed.push(id)
            log.warn('backup: a folder history could not be bundled; its files are walked instead', { id, err: e })
          }
        }
        if (o.lock) await o.lock(id, one)
        else await one()
      }
    })
  }
  fs.mkdirSync(outDir, { recursive: true, mode: 0o700 })
  fs.writeFileSync(path.join(outDir, REFS_FILE), JSON.stringify(out.refs), { mode: 0o600 })
  out.bytes += fs.statSync(path.join(outDir, REFS_FILE)).size
  return out
}

/** The refs fingerprints a backup's git/ folder recorded (null: none). */
export function readRefs(gitDir: string): Record<string, string> | null {
  try { const v = JSON.parse(fs.readFileSync(path.join(gitDir, REFS_FILE), 'utf8')) as unknown; return v && typeof v === 'object' ? v as Record<string, string> : null } catch { return null }
}

/** One bundle back as a bare repo at `repoDir` (replaced when there). */
export async function unbundleRepo(bundle: string, repoDir: string, home: string): Promise<void> {
  fs.rmSync(repoDir, { recursive: true, force: true })
  fs.mkdirSync(path.dirname(repoDir), { recursive: true, mode: 0o700 })
  await runGit({ repo: repoDir, home, args: ['init', '--bare', '--quiet', '--initial-branch=main', repoDir] })
  fs.rmSync(path.join(repoDir, 'hooks'), { recursive: true, force: true })
  const out = (await runGit({ repo: repoDir, home, args: ['bundle', 'unbundle', bundle], timeoutMs: 10 * 60_000 })).stdout.toString('utf8')
  for (const line of out.split('\n')) {
    const m = /^([0-9a-f]{40}) (refs\/[^\s]+)$/.exec(line.trim())
    if (m) await runGit({ repo: repoDir, home, args: ['update-ref', '--no-deref', m[2]!, m[1]!] })
  }
}

/**
 * The folder sync repos of a backup chain (oldest first) into `<teamDest>/.system/git/<id>.git`: the repos the last
 * backup's refs.json names, each from its newest bundle along the chain. Each backup folder holds them in git/ (local)
 * or git.tar (the off-site copy). With no usable git here the bundles are copied as they are into
 * `<teamDest>/.system/git-bundles/` (to unbundle later; the sync is off without git anyway). Returns the repos restored.
 */
export async function unbundleChain(dirs: readonly string[], teamDest: string, extractTar: (tarFile: string, dest: string) => Promise<void>): Promise<number> {
  if (!dirs.length) return 0
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-bundles-'))
  try {
    const gitDirs: (string | null)[] = []
    for (const [i, d] of dirs.entries()) {
      if (fs.existsSync(path.join(d, 'git'))) gitDirs.push(path.join(d, 'git'))
      else if (fs.existsSync(path.join(d, 'git.tar'))) { const x = path.join(scratch, String(i)); fs.mkdirSync(x); await extractTar(path.join(d, 'git.tar'), x); gitDirs.push(path.join(x, 'git')) }
      else gitDirs.push(null)
    }
    const last = gitDirs.at(-1)
    if (!last) return 0
    const refs = readRefs(last)
    const wanted = refs ? Object.entries(refs).filter(([, v]) => v).map(([id]) => id)
      : (() => { try { return fs.readdirSync(last).filter((n) => n.endsWith('.bundle')).map((n) => n.slice(0, -7)) } catch { return [] } })()
    const bundleOf = (id: string): string => {
      for (let i = gitDirs.length - 1; i >= 0; i--) { const g = gitDirs[i]; if (g && fs.existsSync(path.join(g, `${id}.bundle`))) return path.join(g, `${id}.bundle`) }
      throw new Error(`backup: the folder history ${id} has no bundle in the backup chain`)
    }
    const files = wanted.filter((id) => /^[0-9a-zA-Z-]{8,64}$/.test(id)).map((id) => ({ id, file: bundleOf(id) }))
    if (!files.length) return 0
    if (syncGit().state !== 'ok') {
      const keep = path.join(teamDest, PRODUCT.systemDir, 'git-bundles')
      fs.mkdirSync(keep, { recursive: true, mode: 0o700 })
      // a bundle is up to a whole history (1 GB): copied off the event loop (files/copy-off-loop.ts)
      for (const f of files) await copyOffLoop(f.file, path.join(keep, `${f.id}.bundle`))
      return 0
    }
    await withGitHome(async (home) => {
      for (const f of files) await unbundleRepo(f.file, path.join(teamDest, PRODUCT.systemDir, 'git', `${f.id}.git`), home)
    })
    return files.length
  } finally { fs.rmSync(scratch, { recursive: true, force: true }) }
}

/** The bundles of one backup's git/ folder (no chain) into `<teamDest>/.system/git/`. */
export async function unbundleAll(bundleDir: string, teamDest: string): Promise<number> {
  return unbundleChain([path.dirname(bundleDir)], teamDest, async () => {})
}
