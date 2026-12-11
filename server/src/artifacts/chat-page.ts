// "Drive에 저장" on an old chat-panel page (docs/design/artifacts.md §4.4, §11 PR 13; decision
// docs/decisions/20261209-artifacts-freeform.md): one version of a page made in a chat (the `artifacts` table) becomes a
// free-form Drive artifact (kind page) with that content as v1. On a person's press only, never on open and never in
// bulk: the chat's page stays where it is, and later changes to it in the chat do not follow.
//   - The version must be one the caller sees in the panel (tools/artifact.ts Artifacts.get: their own chat, or a shared
//     project chat they see, and never a version hidden from them).
//   - Only from the caller's own chat that is not shared (as the artifact_doc tool: never offered in a shared chat,
//     whose pages are several people's) and never by a guest: 403.
//   - The server's own pages (the promo video, the intro deck) keep their own tools: 409 server_page.
//   - Saved as the caller with createDoc: My files › Artifacts, or the project's folder for a project chat; source chat
//     = the chat (its creator only sees it, §6.4), confidential = the chat's (§6.3).
//   - The same chat page saved again (artifact_docs.source_artifact, migration 374) goes to the artifact already made
//     while the caller can still open and write it (review of #1327): the same content answers it as it is (created
//     false, its newest version); other content (a newer chat version) is saved as its next version. It never answers
//     an older snapshot. When that artifact cannot take it (moved where they cannot write, changed outside the app), a
//     new artifact is made instead. Presses for one page run one after the other (a per-page lock in this process),
//     so a double click never makes two artifacts.
import { DECK_ARTIFACT_KEY, PROMO_ARTIFACT_KEY } from '@mycel/shared/api'
import type { AppContext } from '../context'
import { TurnFiles, type ToolCtx } from '../files/service'
import { HttpError } from '../http/errors'
import { Denied, ToolError } from '../policy/errors'
import { componentC } from '../team-files/component'
import { audit } from '../admin/audit'
import type { PageContent, PageType } from './model'
import { PAGE_TEMPLATE } from './page'
import { createDoc, openDoc, saveVersion } from './store'
import { validateArtifact } from './validate'

/** saves a person may make in a minute (as copies: http.ts ARTIFACT_DOC_COPIES_PER_MINUTE) */
export const CHAT_PAGE_SAVES_PER_MINUTE = 20
const saves = new Map<string, number[]>()
/** Tests only. */
export const resetChatPageSaves = () => saves.clear()
/** Tests only: how much of the minute budget a person spent. */
export const chatPageSavesUsed = (userId: string) => (saves.get(userId) ?? []).length

/** one press at a time per chat page (source) and person: a double click waits for the first */
const running = new Map<string, Promise<unknown>>()

export async function saveChatPageToDrive(ctx: AppContext, userId: string, artifactId: string): Promise<{ id: string; created: boolean; updated: boolean; version: number }> {
  // the panel's own check: someone who cannot see this version gets the same 404 as for a missing one
  const art = componentC(ctx).artifacts.get(userId, artifactId)
  let c: ToolCtx
  try { c = { user: ctx.files.principal(userId), turnId: null, files: new TurnFiles() } } catch { throw new HttpError('not_found') }
  if (c.user.role === 'guest') throw new HttpError('forbidden', undefined, { params: { reason: 'guest' } })
  const own = ctx.db.query('SELECT id FROM chats WHERE id = ? AND user_id = ? AND shared_at IS NULL').get(art.chatId, userId)
  if (!own) throw new HttpError('forbidden', undefined, { params: { reason: 'shared_chat' } })
  if (art.key === DECK_ARTIFACT_KEY || art.key === PROMO_ARTIFACT_KEY) throw new HttpError('conflict', undefined, { params: { reason: 'server_page' } })
  const source = `${art.chatId}/${art.key}`
  const lockKey = `${userId}\u0000${source}`
  const before = running.get(lockKey) ?? Promise.resolve()
  const mine = before.catch(() => {}).then(() => saveLocked(ctx, c, userId, art, source))
  running.set(lockKey, mine)
  try { return await mine } finally { if (running.get(lockKey) === mine) running.delete(lockKey) }
}

type ChatPage = ReturnType<ReturnType<typeof componentC>['artifacts']['get']>

async function saveLocked(ctx: AppContext, c: ToolCtx, userId: string, art: ChatPage, source: string): Promise<{ id: string; created: boolean; updated: boolean; version: number }> {
  const content: PageContent = { type: art.type as PageType, source: art.content, ...(art.type === 'code' && art.language && /^[A-Za-z0-9+#._-]{1,40}$/.test(art.language) ? { language: art.language } : {}) }
  const checked = await validateArtifact(PAGE_TEMPLATE, content, { canRead: () => false })
  // a chat page may be up to 10 MiB, a Drive artifact 2 MiB (§3.3): too large to save as one
  if (!checked.ok) throw new HttpError('conflict', undefined, { params: { reason: checked.problems.some((p) => /bytes of JSON/.test(p.message)) ? 'too_large' : 'not_savable' } })
  // saved before (by this person): the same content answers it; newer content is its next version
  const prev = ctx.db.query("SELECT id FROM artifact_docs WHERE source_artifact = ? AND created_by = ? AND state = 'live' ORDER BY created_at DESC LIMIT 1").get(source, userId) as { id: string } | null
  let spent = false
  if (prev) {
    try {
      const o = openDoc(ctx, c, prev.id)
      const cur = o.file.content as PageContent
      if (!o.outside && cur.type === content.type && cur.source === content.source && (cur.language ?? null) === (content.language ?? null)) return { id: prev.id, created: false, updated: false, version: o.latest }
      if (rateLimited(userId)) throw new HttpError('rate_limited', undefined, { retryAfter: 60 })
      spent = true
      const v = saveVersion(ctx, c, prev.id, { base: o.latest, content: checked.content })
      audit(ctx.db, { actor: userId, action: 'artifact.save', target: `artifact:${prev.id}`, detail: { from: 'chat', version: art.version, saved: v.version } })
      return { id: prev.id, created: false, updated: true, version: v.version }
    } catch (e) {
      if (e instanceof HttpError) throw e
      /* moved where they cannot read or write it, or changed outside the app: a new artifact below */
    }
  }
  // one write is one unit of the budget: a fallback after a failed next version does not spend it again
  if (!spent && rateLimited(userId)) throw new HttpError('rate_limited', undefined, { retryAfter: 60 })
  let made
  try {
    made = await createDoc(ctx, c, { template: PAGE_TEMPLATE, title: art.title?.trim() || art.key, content: checked.content, chatId: art.chatId, sourceArtifact: source })
  } catch (e) {
    // where it would go is not theirs to write (a project folder they only read), or the write was refused
    if (e instanceof Denied) throw new HttpError('forbidden', undefined, { params: { reason: 'no_write' } })
    if (e instanceof ToolError) throw new HttpError('conflict', undefined, { params: { reason: /bytes/.test(e.message) ? 'too_large' : 'not_savable' } })
    throw e
  }
  audit(ctx.db, { actor: userId, action: 'artifact.save', target: `artifact:${made.doc.id}`, detail: { from: 'chat', version: art.version } })
  return { id: made.doc.id, created: true, updated: false, version: 1 }
}

/** a save that writes counts against the person's minute budget (answering the same content does not) */
function rateLimited(userId: string): boolean {
  const at = Date.now()
  const recent = (saves.get(userId) ?? []).filter((x) => at - x < 60_000)
  if (recent.length >= CHAT_PAGE_SAVES_PER_MINUTE) return true
  recent.push(at)
  saves.set(userId, recent)
  if (saves.size > 10_000) for (const [k, ts] of saves) if (!ts.some((x) => at - x < 60_000)) saves.delete(k)
  return false
}
