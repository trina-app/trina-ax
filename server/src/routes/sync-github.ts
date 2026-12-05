// Route module "sync-github" (docs/decisions/20261205-folder-sync-github.md). Implements: SYNC_GITHUB
// (shared/src/api/sync-github.ts). Logic: server/src/sync/github.ts. The desktop app calls these with the team page's
// session (CSRF header on the POST); every call finds the chat through chatFor and checks the project folder again.
import { API } from '@mycel/shared/api'
import { mapErrors } from '../team-files/errors'
import { syncOf } from '../sync/service'
import { SyncGitHubService } from '../sync/github'
import type { RouteModule } from './module'

export const syncGitHubRoutes: RouteModule = {
  name: 'sync-github',
  owner: 'C',
  register(kit, ctx) {
    const gh = new SyncGitHubService(syncOf(ctx))
    kit.handle(API.syncMode, ({ c, auth, query }) => mapErrors(c.get('locale'), () => gh.mode(auth.user.id, query.chatId)))
    kit.handle(API.syncGitHubRepos, ({ c, auth, query }) => mapErrors(c.get('locale'), () => gh.repos(auth.user.id, query.chatId)))
    kit.handle(API.setSyncGitHub, ({ c, auth, body }) => mapErrors(c.get('locale'), () => gh.setGitHub(auth.user.id, body.chatId, body.owner, body.repo, body.replaceTrina === true)))
    // an admin's reset of a project's GitHub choice (auth 'admin' in the contract)
    kit.handle(API.resetSyncGitHub, ({ c, auth, params }) => mapErrors(c.get('locale'), () => gh.resetGitHub(auth.user.id, params.projectId)))
  },
}
