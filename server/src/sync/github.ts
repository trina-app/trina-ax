// Folder sync, GitHub mode (docs/decisions/20261205-folder-sync-github.md; plan
// docs/AGENTS/plan/20261205-1010-folder-sync-github.md). Routes: server/src/routes/sync-github.ts; API
// shared/src/api/sync-github.ts.
//
// A project's folder is kept in step either by Trina's sync (sync_roots, ./service.ts) or by a GitHub repository
// (sync_github, one row per project). The first editor who links decides; every later computer follows. The two never
// mix: link refuses a project with a sync_github row (github_mode) and setGitHub refuses a project with a sync_roots row
// (mode_set). Each check runs with no await before its insert, so two links at the same moment cannot both win.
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

interface GitHubRow { owner: string; repo: string; linked_by: string | null }

export class SyncGitHubService {
  constructor(private sync: SyncService) {}
  private get db() { return this.sync.ctx.db }

  private row(projectId: string): GitHubRow | null {
    return this.db.query('SELECT owner, repo, linked_by FROM sync_github WHERE project_id = ?').get(projectId) as GitHubRow | null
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

  /** How the chat's project folder is kept in step (see the header). */
  mode(userId: string, chatId: string): SyncMode {
    const { cp, canWrite } = this.place(userId, chatId, 'read')
    const gh = this.row(cp.projectId)
    if (gh) return { mode: 'github', repo: { owner: gh.owner, name: gh.repo }, mine: gh.linked_by === userId, canChoose: false }
    if (this.hasTrina(cp.projectId)) return { mode: 'trina', mine: false, canChoose: false }
    return { mode: 'none', mine: false, canChoose: canWrite }
  }

  /** The repositories the requester's own personal GitHub connection reaches. Editors of the project folder only. */
  async repos(userId: string, chatId: string): Promise<SyncGitHubRepos> {
    const { cp } = this.place(userId, chatId, 'write')
    this.sync.limit(`gh-repos:${userId}:${cp.projectId}`, SYNC_GITHUB_RATE.reposPerMinute)
    const r = await this.reach(userId)
    return r === 'not_connected' ? { state: 'not_connected' } : { state: 'ok', ...r }
  }

  private async reach(userId: string) {
    try { return await integrationsOf(this.sync.ctx).githubReposOf(userId) } catch { throw new HttpError('unavailable', 'GitHub did not answer') }
  }

  /** Set the project folder to use a GitHub repository (see the header). The same repository again: no change. */
  async setGitHub(userId: string, chatId: string, owner: string, repo: string): Promise<SyncMode> {
    if (!isGitHubName(owner) || !isGitHubName(repo)) throw new HttpError('validation', undefined, { fields: { owner: 'not a GitHub name' } })
    const { cp } = this.place(userId, chatId, 'write')
    this.sync.limit(`gh-set:${userId}:${cp.projectId}`, SYNC_GITHUB_RATE.setPerMinute)
    const had = this.row(cp.projectId)
    const same = (r: GitHubRow) => r.owner.toLowerCase() === owner.toLowerCase() && r.repo.toLowerCase() === repo.toLowerCase()
    if (had && same(had)) return this.mode(userId, chatId)
    if (had) refuse('conflict', 'other_repo')
    if (this.hasTrina(cp.projectId)) refuse('conflict', 'mode_set')
    // the repository must be one this person's own GitHub connection reaches (GitHub's spelling is kept)
    const r = await this.reach(userId)
    if (r === 'not_connected') refuse('conflict', 'not_connected')
    const hit = r === 'not_connected' ? undefined : r.repos.find((x) => x.owner.toLowerCase() === owner.toLowerCase() && x.name.toLowerCase() === repo.toLowerCase())
    if (!hit) refuse('validation', 'not_reachable')
    // checked again after the await, with no await before the insert (link checks sync_github the same way)
    const now = this.row(cp.projectId)
    if (now) { if (same(now)) return this.mode(userId, chatId); refuse('conflict', 'other_repo') }
    if (this.hasTrina(cp.projectId)) refuse('conflict', 'mode_set')
    this.db.query('INSERT INTO sync_github (project_id, owner, repo, linked_by, created_at) VALUES (?, ?, ?, ?, ?)').run(cp.projectId, hit!.owner, hit!.name, userId, new Date().toISOString())
    audit(this.db, { actor: userId, action: 'sync.github', target: cp.projectId, detail: { chatId, owner: hit!.owner, repo: hit!.name } })
    return this.mode(userId, chatId)
  }
}
