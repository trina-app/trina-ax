// Folder sync, GitHub mode (docs/decisions/20261205-folder-sync-github.md; plan
// docs/AGENTS/plan/20261205-1010-folder-sync-github.md). Routes: server/src/routes/sync-github.ts; API
// shared/src/api/sync-github.ts.
//
// A project's folder is kept in step either by Trina's sync (sync_roots, ./service.ts; the default, nobody is asked) or
// by a GitHub repository (sync_github, one row per project). An editor sets GitHub; every computer follows. A sync_github
// row wins: link refuses the project (github_mode) and the Version history leaves it out. Switching a project that
// Trina's sync keeps already needs replaceTrina (the person saw "Trina's sync stops for everyone"), else mode_set; its
// sync_roots rows and history stay, dormant, so an admin's reset (resetGitHub) brings Trina's sync back as it was.
// Each check runs with no await before its insert, so two links at the same moment cannot both win.
//
// The repository's name goes only to the person who set it and to admins (mode): others are told whom to ask.
//
// Every call finds the chat through chatFor (the person must see it now) and checks the project folder again. The
// repository list and the check of a picked repository use ONLY the requester's own personal GitHub connection
// (Integrations.githubReposOf): never a team connection, never another person's. GitHub's token never leaves the server.
import { isGitHubName, type SyncGitHubRepos, type SyncMode } from '@mycel/shared/api'
import { audit } from '../admin/audit'
import { canWrite } from '../chat/projects'
import { HttpError } from '../http/errors'
import { integrationsOf } from '../integrations/connections/service'
import type { SyncService } from './service'

export const SYNC_GITHUB_RATE = { reposPerMinute: 10, setPerMinute: 10 }

type Reason = 'mode_set' | 'other_repo' | 'not_reachable' | 'not_connected' | 'read_only'
const refuse = (code: 'forbidden' | 'conflict' | 'validation', reason: Reason): never => { throw new HttpError(code, undefined, { params: { reason } }) }

interface GitHubRow { owner: string; repo: string; linked_by: string | null; created_at: string }

export class SyncGitHubService {
  constructor(private sync: SyncService) {}
  private get db() { return this.sync.ctx.db }

  private row(projectId: string): GitHubRow | null {
    return this.db.query('SELECT owner, repo, linked_by, created_at FROM sync_github WHERE project_id = ?').get(projectId) as GitHubRow | null
  }
  private hasTrina(projectId: string): boolean {
    return !!this.db.query('SELECT 1 FROM sync_roots WHERE project_id = ? LIMIT 1').get(projectId)
  }

  /** The chat's project as the person sees it, with read access to its folder checked; a guest is refused. */
  private place(userId: string, chatId: string, op: 'read' | 'write') {
    const user = this.sync.person(userId)
    const cp = this.sync.chatProject(userId, chatId)
    this.sync.access(user, cp.folder, 'read')
    const writes = canWrite(this.sync.ctx.files, user, cp.folder)
    if (op === 'write' && !writes) refuse('forbidden', 'read_only')
    return { user, cp, canWrite: writes }
  }

  /** How the chat's project folder is kept in step (see the header). The repository is named only for the person who
   * set it and for admins; everyone else gets the setter's name, to ask them. */
  async mode(userId: string, chatId: string): Promise<SyncMode> {
    const { user, cp, canWrite } = this.place(userId, chatId, 'read')
    const gh = this.row(cp.projectId)
    if (gh) {
      const mine = gh.linked_by === userId
      const named = mine || user.role === 'owner' || user.role === 'admin'
      const linker = gh.linked_by ? (this.db.query('SELECT name FROM users WHERE id = ? AND deleted_at IS NULL').get(gh.linked_by) as { name: string } | null)?.name ?? null : null
      const gone = !(await this.stillReachable(gh))
      return { mode: 'github', ...(named ? { repo: { owner: gh.owner, name: gh.repo } } : {}), linker, setAt: gh.created_at, mine, canChoose: false, ...(gone ? { gone: true as const } : {}) }
    }
    return { mode: this.hasTrina(cp.projectId) ? 'trina' : 'none', mine: false, canChoose: canWrite }
  }

  /** Is the project's repository still one its linker's own GitHub connection reaches? Cheap: the connection's list is
   * kept a minute (Integrations.githubReposOf). False when GitHub listed the linker's repositories without it (renamed,
   * moved, deleted, access taken away) or the linker's connection is gone; true when it cannot be told now (GitHub did
   * not answer, a list cut short, the linker's account is gone). */
  async stillReachable(gh: { owner: string; repo: string; linked_by: string | null }): Promise<boolean> {
    if (!gh.linked_by) return true
    try {
      const r = await integrationsOf(this.sync.ctx).githubReposOf(gh.linked_by)
      if (r === 'not_connected') return false
      if (r.repos.some((x) => x.owner.toLowerCase() === gh.owner.toLowerCase() && x.name.toLowerCase() === gh.repo.toLowerCase())) return true
      return r.more
    } catch { return true }
  }

  /** The GitHub-mode project folders the person can read (Files: one quiet line inside, no Version history). */
  folders(userId: string): { projectId: string; folder: string; repo: string | null; linker: string | null }[] {
    let user
    try { user = this.sync.person(userId) } catch { return [] }
    const rows = this.db.query('SELECT g.project_id, g.owner, g.repo, g.linked_by, p.folder_path FROM sync_github g JOIN projects p ON p.id = g.project_id WHERE p.trashed_with IS NULL').all() as { project_id: string; owner: string; repo: string; linked_by: string | null; folder_path: string }[]
    const out: { projectId: string; folder: string; repo: string | null; linker: string | null }[] = []
    for (const r of rows) {
      try { this.sync.access(user, r.folder_path, 'read') } catch { continue }
      const named = r.linked_by === userId || user.role === 'owner' || user.role === 'admin'
      const linker = r.linked_by ? (this.db.query('SELECT name FROM users WHERE id = ? AND deleted_at IS NULL').get(r.linked_by) as { name: string } | null)?.name ?? null : null
      out.push({ projectId: r.project_id, folder: r.folder_path, repo: named ? `${r.owner}/${r.repo}` : null, linker })
    }
    return out
  }

  /** An admin resets a project's GitHub choice: Trina's sync keeps the folder again (its dormant rows come back as they
   * were) or nobody chose yet. Audited with the repository it had. */
  resetGitHub(adminId: string, projectId: string): void {
    const gh = this.row(projectId)
    if (!gh) throw new HttpError('not_found')
    this.db.query('DELETE FROM sync_github WHERE project_id = ?').run(projectId)
    audit(this.db, { actor: adminId, action: 'sync.github.reset', target: projectId, detail: { owner: gh.owner, repo: gh.repo, linkedBy: gh.linked_by } })
  }

  /** The repositories the requester's own personal GitHub connection reaches. Editors of the project folder only. */
  async repos(userId: string, chatId: string): Promise<SyncGitHubRepos> {
    const { cp } = this.place(userId, chatId, 'write')
    this.sync.limit(`gh-repos:${userId}:${cp.projectId}`, SYNC_GITHUB_RATE.reposPerMinute)
    const r = await this.reach(userId)
    return r === 'not_connected' ? { state: 'not_connected' } : { state: 'ok', ...r }
  }

  private async reach(userId: string) {
    try { return await integrationsOf(this.sync.ctx).githubReposOf(userId) } catch { throw new HttpError('unavailable') } // GitHub did not answer: the code's own message, in the caller's language
  }

  /** Set the project folder to use a GitHub repository (see the header). The same repository again: no change. */
  async setGitHub(userId: string, chatId: string, owner: string, repo: string, replaceTrina = false): Promise<SyncMode> {
    if (!isGitHubName(owner) || !isGitHubName(repo)) throw new HttpError('validation', undefined, { fields: { owner: 'not a GitHub name' } })
    const { cp } = this.place(userId, chatId, 'write')
    this.sync.limit(`gh-set:${userId}:${cp.projectId}`, SYNC_GITHUB_RATE.setPerMinute)
    const had = this.row(cp.projectId)
    const same = (r: GitHubRow) => r.owner.toLowerCase() === owner.toLowerCase() && r.repo.toLowerCase() === repo.toLowerCase()
    if (had && same(had)) return this.mode(userId, chatId)
    if (had) refuse('conflict', 'other_repo')
    if (!replaceTrina && this.hasTrina(cp.projectId)) refuse('conflict', 'mode_set')
    // the repository must be one this person's own GitHub connection reaches (GitHub's spelling is kept)
    const r = await this.reach(userId)
    if (r === 'not_connected') refuse('conflict', 'not_connected')
    const hit = r === 'not_connected' ? undefined : r.repos.find((x) => x.owner.toLowerCase() === owner.toLowerCase() && x.name.toLowerCase() === repo.toLowerCase())
    if (!hit) refuse('validation', 'not_reachable')
    // checked again after the await, with no await before the insert (link checks sync_github the same way)
    const now = this.row(cp.projectId)
    if (now) { if (same(now)) return this.mode(userId, chatId); refuse('conflict', 'other_repo') }
    const trina = this.hasTrina(cp.projectId)
    if (trina && !replaceTrina) refuse('conflict', 'mode_set')
    this.db.query('INSERT INTO sync_github (project_id, owner, repo, linked_by, created_at) VALUES (?, ?, ?, ?, ?)').run(cp.projectId, hit!.owner, hit!.name, userId, new Date().toISOString())
    audit(this.db, { actor: userId, action: 'sync.github', target: cp.projectId, detail: { chatId, owner: hit!.owner, repo: hit!.name, ...(trina ? { replacedTrina: true } : {}) } })
    return this.mode(userId, chatId)
  }
}
