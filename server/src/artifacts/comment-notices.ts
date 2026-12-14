// The Activity row of a mention in a comment on an artifact (artifacts/comments.ts; migration 376;
// notifications/service.ts out). Read when the notice is read, as the person it is for: who mentioned them and the
// artifact's title and link only while the artifact still opens for them (openDoc with its shares, the viewer's rule)
// and the comment is still there. Otherwise `gone`: no title, no link. The comment's words are never in the row.
import { plainLabel, type InboxNotification } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { TurnFiles } from '../files/service'
import { openDoc } from './store'

export function artifactCommentNoticeOut(ctx: AppContext, row: { id: string; user_id: string; event_type: string; source_id: string; created_at: string; read_at: string | null }): InboxNotification {
  const base = { id: row.id, eventType: 'artifact.comment_mention' as const, sourceId: row.source_id, code: 'artifact.comment_mention' as const, createdAt: row.created_at, readAt: row.read_at, chatId: null, outcome: null }
  const gone: InboxNotification = { ...base, link: null, artifactComment: { by: null, title: null, artifactId: null, commentId: null, gone: true } }
  const cm = ctx.db.query('SELECT doc_id, author_id FROM artifact_comments WHERE id = ?').get(row.source_id) as { doc_id: string; author_id: string } | null
  if (!cm) return gone
  let title: string
  try {
    const o = openDoc(ctx, { user: ctx.files.principal(row.user_id), turnId: null, files: new TurnFiles() }, cm.doc_id, undefined, { grants: true })
    title = o.file.title
  } catch { return gone }
  const by = (ctx.db.query('SELECT name FROM users WHERE id = ? AND deleted_at IS NULL').get(cm.author_id) as { name: string } | null)?.name ?? null
  return { ...base, link: 'artifact', artifactComment: { by, title: plainLabel(title, 120), artifactId: cm.doc_id, commentId: row.source_id } }
}
