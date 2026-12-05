// Folder sync repos in the team backups (plan "Backup (consistent under the lock)"; docs/decisions/20261205-folder-
// sync-purge.md). Each repo of <team>/.system/git/<id>.git is written as one `git bundle create --all` into the
// backup's git/ folder, so a repack, a prune or a history swap at the same time can never give a broken copy (the file
// walk leaves the live .system/git out then: system/backup.ts). The server takes each repo's lock for its bundle (the
// project's queue: rewrite.ts bundleSyncRepos); a backup from the command line (mycel-ctl) has no server lock and
// bundles as it finds them (a bundle is still one consistent read of the refs and what they reach).
// Restore: each <id>.bundle becomes .system/git/<id>.git again (an empty bare repo, `bundle unbundle`, the refs set).
// Only git.ts runs git; no other sync module is imported (the backup code and the command line use this file).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { PRODUCT } from '@mycel/shared'
import { runGit, syncGit } from './git'

/** A repo folder name of .system/git (`<id>.git`). */
export const REPO_NAME = /^([0-9a-zA-Z-]{8,64})\.git$/

/** An empty HOME for git calls outside the server (removed after `fn`). */
export async function withGitHome<T>(fn: (home: string) => Promise<T>): Promise<T> {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'mycel-git-home-'))
  try { return await fn(home) } finally { fs.rmSync(home, { recursive: true, force: true }) }
}

/** The ids of the repos in a team folder. */
export function repoIds(teamRoot: string): string[] {
  try { return fs.readdirSync(path.join(teamRoot, PRODUCT.systemDir, 'git')).flatMap((n) => { const m = REPO_NAME.exec(n); return m ? [m[1]!] : [] }).sort() } catch { return [] }
}

/** One repo as a bundle at `out` (written next to it, then renamed). false: the repo has no refs (nothing to keep). */
export async function bundleRepo(repoDir: string, out: string, home: string): Promise<boolean> {
  if (!fs.existsSync(path.join(repoDir, 'HEAD'))) return false
  const refs = (await runGit({ repo: repoDir, home, args: ['for-each-ref', '--format=%(refname)'] })).stdout.toString('utf8').trim()
  if (!refs) return false
  const tmp = `${out}.partial`
  fs.mkdirSync(path.dirname(out), { recursive: true, mode: 0o700 })
  try {
    await runGit({ repo: repoDir, home, args: ['bundle', 'create', '--quiet', tmp, '--all'], timeoutMs: 10 * 60_000 })
    fs.renameSync(tmp, out)
  } finally { fs.rmSync(tmp, { force: true }) }
  return true
}

/**
 * Every repo of the team folder as `<outDir>/<id>.bundle`, each through `lock` when given. null: no usable git (the
 * caller walks .system/git file by file instead, as before; with no git the sync is off and nothing writes the repos).
 * Returns the bundles written and their bytes.
 */
export async function bundleAll(teamRoot: string, outDir: string, lock?: (id: string, fn: () => Promise<void>) => Promise<void>): Promise<{ count: number; bytes: number } | null> {
  if (syncGit().state !== 'ok') return null
  const ids = repoIds(teamRoot)
  let count = 0, bytes = 0
  if (!ids.length) return { count, bytes }
  await withGitHome(async (home) => {
    for (const id of ids) {
      const out = path.join(outDir, `${id}.bundle`)
      const one = async () => { if (await bundleRepo(path.join(teamRoot, PRODUCT.systemDir, 'git', `${id}.git`), out, home)) { count++; bytes += fs.statSync(out).size } }
      if (lock) await lock(id, one)
      else await one()
    }
  })
  return { count, bytes }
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
 * The bundles of a backup's git/ folder into `<teamDest>/.system/git/<id>.git`. With no usable git here the bundles are
 * copied as they are into `<teamDest>/.system/git-bundles/` (to unbundle later; the sync is off without git anyway).
 */
export async function unbundleAll(bundleDir: string, teamDest: string): Promise<number> {
  let names: string[]
  try { names = fs.readdirSync(bundleDir).filter((n) => /^[0-9a-zA-Z-]{8,64}\.bundle$/.test(n)).sort() } catch { return 0 }
  if (!names.length) return 0
  if (syncGit().state !== 'ok') {
    const keep = path.join(teamDest, PRODUCT.systemDir, 'git-bundles')
    fs.mkdirSync(keep, { recursive: true, mode: 0o700 })
    for (const n of names) fs.copyFileSync(path.join(bundleDir, n), path.join(keep, n))
    return 0
  }
  await withGitHome(async (home) => {
    for (const n of names) await unbundleRepo(path.join(bundleDir, n), path.join(teamDest, PRODUCT.systemDir, 'git', n.replace(/\.bundle$/, '.git')), home)
  })
  return names.length
}
