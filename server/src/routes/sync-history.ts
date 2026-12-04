// Route module "sync-history" (docs/decisions/20261203-folder-history.md). Implements: SYNC_HISTORY
// (shared/src/api/sync-history.ts). Logic: server/src/sync/history.ts (the list) and server/src/sync/restore.ts (restore,
// start the history again). The Files screen calls these with the person's session; every call checks the folder again.
import { API } from '@mycel/shared/api'
import { mapErrors } from '../team-files/errors'
import { syncOf } from '../sync/service'
import { SyncHistoryService } from '../sync/history'
import { SyncRestoreService } from '../sync/restore'
import type { RouteModule } from './module'

export const syncHistoryRoutes: RouteModule = {
  name: 'sync-history',
  owner: 'C',
  register(kit, ctx) {
    const sync = syncOf(ctx)
    const history = new SyncHistoryService(sync)
    const restore = new SyncRestoreService(sync, history)
    kit.handle(API.syncFolders, ({ auth }) => ({ folders: history.folders(auth.user.id) }))
    kit.handle(API.syncHistory, ({ c, auth, params, query }) => mapErrors(c.get('locale'), () => history.list(auth.user.id, params.id, query)))
    kit.handle(API.syncPoint, ({ c, auth, params }) => mapErrors(c.get('locale'), () => history.point(auth.user.id, params.id, params.commit)))
    // TeamFiles' own refusals (a managed folder, no room on the plan) become their HTTP answers
    kit.handle(API.syncRestore, ({ c, auth, params, body }) => mapErrors(c.get('locale'), () => restore.restore(auth.user.id, params.id, body.commit)))
    kit.handle(API.syncRestart, ({ c, auth, params }) => mapErrors(c.get('locale'), () => restore.restart(auth.user.id, params.id)))
  },
}
