// Route module "dev-checkpoints" — owner: component B (docs/WORKPLAN.md). Local Claude Code checkpoints
// (docs/decisions/20261208-local-claude-checkpoints.md; contract: shared/src/api/dev-checkpoints.ts):
//   POST /api/dev-agent/turns/:turnId/changes                 the desktop app: what a turn changed (paths and counts)
//   POST /api/chats/:id/messages/:messageId/changes-undone    the page: the person undid this answer's turn in their folder
// The person's own only; anything else is the same 404.
import { API } from '@mycel/shared/api'
import type { RouteModule } from './module'
import { fail } from '../http/errors'
import { getChatRuntime } from '../chat/runtime'
import { markChangesUndone, takeChanges } from '../chat/dev-checkpoints'
import { audit } from '../admin/audit'
import { engineOn } from '../admin/engine-choice'
import { ownDevTurn } from './dev-agent'

export const devCheckpointsRoutes: RouteModule = {
  name: 'dev-checkpoints',
  owner: 'B',
  register(kit, ctx) {
    const rt = getChatRuntime(ctx)

    // the running turn of this person (a step on its answer), or one that ended just now (Stop: the app captures after
    // the CLI ended); 409 while that turn's answer is being written (the app sends again)
    kit.handle(API.devAgentChanges, ({ params, body, auth }) => {
      if (!engineOn(rt.ctx, 'local-claude')) fail('not_found')
      const r = takeChanges(rt, ownDevTurn(rt, params.turnId, auth.user.id), params.turnId, auth.user.id, body)
      if (r === 'not_found') fail('not_found')
      if (r === 'retry') fail('conflict', undefined, { params: { reason: 'turn_ending' } })
      return { ok: true as const }
    }, { jsonLimit: 512 * 1024 })

    kit.handle(API.devChangesUndone, ({ params, auth }) => {
      const chat = rt.store.chatRow(params.id)
      // the person's own private chat only (the engine runs nowhere else)
      if (!chat || chat.deleted_at || chat.user_id !== auth.user.id || chat.shared_at || chat.people_shared_at || chat.room_id || chat.side_room_id) fail('not_found')
      const m = rt.store.messageRow(params.messageId)
      if (!m || m.chat_id !== params.id || m.role !== 'assistant' || !m.turn_id || rt.store.turnUser(m.turn_id) !== auth.user.id) fail('not_found')
      const ids = markChangesUndone(rt, auth.user.id, params.id, params.messageId)
      if (!ids) fail('not_found')
      audit(ctx.db, { actor: auth.user.id, action: 'ai.devmode.undo', target: params.id, detail: { messageId: params.messageId, answers: ids!.length } })
      return { messageIds: ids! }
    })
  },
}
