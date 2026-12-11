// Route module "chats" — owner: component B (docs/WORKPLAN.md).
// Implements: CHATS (chats, messages, stop, regenerate, edit, branch, turn cards, projects)
// Contract: shared/src/api/chats.ts. The person's own chats, and the shared project chats they see (chat/shared.ts
// chatFor); "not yours" and "missing" are both not_found.
import { registerChatAccountCleanup } from '../chat/account-cleanup'
import { accessRequestsOf } from '../chat/access-requests'
import { markTeamShares } from '../chat/team-shares'
import { redactorFor } from '../integrations/connections/redact'
import { searchForms, searchWords } from '@mycel/shared'
import { ACCESS_TARGET_ID, API, CHAT_FILE_EDIT_MAX, DEFAULT_LOCALE, SendMessageBody, type AddQueuedBody as AddQueuedBodyT, type Attachment, type Chat, type Effort, type EngineId, type Locale, type Message, type UserRef } from '@mycel/shared/api'
import type { Context } from 'hono'
import type { z } from 'zod'
import type { RouteModule } from './module'
import type { AppContext } from '../context'
import type { AppEnv } from '../http/env'
import type { AuthInfo } from '../services'
import { fail, HttpError } from '../http/errors'
import { checkBudget, guestAiOff, pickEngine as pickEngineFor } from '../chat/send-gates'
import { newId } from '../db'
import { effortOf, getChatRuntime, installChatRuntime, type ChatRuntime } from '../chat/runtime'
import { CHAT_COLS, PROJECT_COLS, decodeCursor, encodeCursor, iso, type ChatRow, type MessageRow } from '../chat/store'
import { hideTitle } from '../chat/title'
import { isInternalChat, notInternalChat } from '../chat/internal-chats'
import fs from 'node:fs'
import { teamFs } from '../policy/pinned'
import path from 'node:path'
import { assertFolderFree, canRead, canSeeProject, canWrite, ensureProjectFolderEx, isTeamProject, lookupFolder, mayEditProject, mayManageProject, projectFolderName, projectPaths } from '../chat/projects'
import { projectsRestored } from '../chat/project-restore'
import { leaveProject, leaveState } from '../chat/project-leave'
import { accessEditable, assertMayCreateTeamProject, checkParticipants, isProjectsFolder, makeProjectFolder, membersView, newProjectRules, planAccess, previewAccess, projectAccess, projectWidening, projectPeople, saveParticipants, unmakeProjectFolder } from '../chat/project-access'
import { badSegment, volumeKey } from '../policy/names'
import { componentC } from '../team-files/component'
import { mapErrors } from '../team-files/errors'
import { afterAccessChange, captureState, dropProjectMarker, ensureFolderRow, rulesOf, validateRules, writeFolderAccess } from '../admin/folders'
import '../admin/guest-hooks'
import '../admin/devenv-hooks'
import { disablePlacelessGuests } from '../admin/guests'
import { atLeast, type Principal } from '../policy/access'
import { audit } from '../admin/audit'
import { tr } from '../chat/i18n'
import { cardAnswer, notOption } from '../chat/card-answer'
import { answersToSave, answerWords, labelsHidden, openQuestion, openQuestionsOf, pressParent, recordAnswer, turnOfQuestion } from '../chat/open-questions'
import { noLongerMember } from '../chat/project-joins'
import { chatEnginesFor, checkChatEngineChange, clampEffort, newChatEngine, type TurnEngine } from '../admin/engine-choice'
import { viewSources } from '../files/sources'
import { shareAnswerToRoom } from '../chat/answer-share'
import { answerRoomThreads } from '../chat/answer-room-threads'
import { deleteReply, listThread, markRead as markThreadRead, sendReply, threadSummaries } from '../chat/threads'
import { markStepsUndone } from '../chat/step-undone'
import { roomsOf } from '../rooms/service'
import { confirmMac } from '../chat/confirm-key'
import { WIDENING_PAGE } from '../chat/widening'
import { shareChat } from '../chat/share-chat'
import { forkChat } from '../chat/fork'
import { chatCounts, isConversationRow, levelOf, readChatNotices, setLevel, unreadOf } from '../chat/message-notices'
import { chatWatchers, checkReply, commentSummaries, deletePeople, editPeople, listPeople, mentionPeople, readComments, sendPeople, validMentions, type PeopleFiles } from '../chat/people-messages'
import { isGuest } from '../auth/guests'
import { chatAudienceView, chatWidening, checkWideningAdd, hideChat, leaveChat, peopleSharedChatsOf, previewChatAudience, putChatAudience, unhideOnOpen } from '../chat/people-share'
import { resolveSubjects } from '../chat/chat-audience'
import { historyWhere } from '../chat/history-list'
import { finishCard } from '../chat/connect-service'
import { refuseDraftAttachments } from '../onboarding/draft'
import { refuseSkillDraftAttachments } from '../onboarding/skill-draft'
import { refuseShareJudgeAttachments } from '../skills/share-judge'
import { isPeopleRow, peopleAudience } from '../chat/chat-audience'
import { notificationsOf } from '../notifications/service'
import { chatFilesOf } from '../chat/chat-files'
import { AttachCopyError, copyTeamAttachments, discardCopies } from '../chat/attach-copies'
import { editState, restoreTo, saveText, tellChatOnAiVersions } from '../chat/chat-file-edit'
import { streamFile } from '../team-files/download'
import { SAFE_OPS_TEXT } from '../safe-ops/strings'
import { Audiences, accountSeesProject, chatFor, memberWhileTrashed, chatPeople, chatView, isSharedRow, liveChat, messageFor, messageView, projectCanShare, projectShare, rulesInPlace, severalAuthors, sharesNewChats, type ChatAccess, type ChatPeople } from '../chat/shared'
import { AnswerSight } from '../chat/shared-answers'
import { chatFinder, chatWordPass } from '../chat/chat-search'
import { safeOpsEnabled } from '../safe-ops/runner'
import { deleteProjectForGood } from '../chat/project-delete'
import { dropLinksInTx } from '../rooms/project-link'
import { roomForViewer } from '../rooms/project-room'
import { makeProject, makeProjectInfo } from '../rooms/make-project'
import { dropChatPins, dropUnseenPins, pin, pinsOf, unpin } from '../chat/pins'
import { chatFoldersChanged, dropChatFolderItems, folderChatFilter } from '../chat/nav-folders'
import { chatGroups, otherChats } from '../chat/chat-groups'
import { adoptLeftoverFolders } from '../chat/members-only-once'
import { dismissUpdateNotice, joinUpdateNoticeProjects, updateNoticeProjects } from '../chat/old-projects'
import { askSkillsOn, recordSkillsOn, skillsUnder } from '../skills/switch-on'
import { canonicalTimeZone } from '../system/time-zone'
import { ownWindow, windowOf } from '../http/window-owner'
import { readdirPinned } from '../policy/pinned'
import { dropDeadSyncRootsLocked, sweepSyncOrphans } from '../sync/cleanup'
import { chatRootOf, writeChatFolderRules } from '../sync/chat-folder'
import { syncOf } from '../sync/service'
import { sentTyped, typedAfterEdit, typedRowOf } from '../chat/typed-text'
import { isManager } from '../policy/access'

/** The sender's device time zone for the turn (TurnSpec.timeZone, QA TC-4549), by its canonical IANA name: a name this
 * server does not know, or an offset, is dropped (the team's zone is used), never a refusal (an older browser's list
 * may differ from the server's). */
export const turnZone = (z: string | undefined) => canonicalTimeZone(z) ?? undefined

/** The chat for this request (chat/shared.ts chatFor): the caller's own, or a shared project chat they see, with the
 * access `mode` needs. */
function chatOf(rt: ChatRuntime, c: Context<AppEnv>, auth: AuthInfo, id: string, mode: 'view' | 'continue' | 'manage', o: { deleted?: boolean } = {}): ChatAccess {
  return chatFor(rt, auth.user.id, id, mode, { ...o, locale: c.get('locale') })
}
/** A chat as the API shows it to `viewer` (chat/shared.ts chatView): a stored connection secret of its person never
 * shows in the title (a title made before the key was saved, or a rename; QA B-W5-1). `hide` and `aud`: one each for a
 * whole list; `people`: a project's list, who wrote in its shared chats. */
function chatOut(rt: ChatRuntime, viewer: string, r: ChatRow, o: { hide?: (s: string) => string; aud?: Audiences; people?: Map<string, ChatPeople> } = {}): Chat {
  return chatView(rt, viewer, r, o)
}

function principal(ctx: AppContext, auth: AuthInfo) {
  try { return ctx.files.principal(auth.user.id) } catch { return fail('forbidden') }
}

type ProjectRowT = NonNullable<ReturnType<ChatRuntime['store']['projectRow']>>
const isAdmin = (p: Principal) => p.role === 'owner' || p.role === 'admin'
const isPersonalPath = (folder: string) => folder === 'users' || folder.startsWith('users/')
/**
 * Name and instructions (which go into every member's AI context for the project): the creator and admins only,
 * and only while they can write the folder (design tabs 4 / 5 "지침 수정은 만든 사람과 admin 이상"). A personal
 * project under users/<me>/ is only ever reachable by its owner.
 */
const mayEdit = (ctx: AppContext, p: Principal, r: ProjectRowT) => mayEditProject(ctx.files, p, r)
/** Manage without reading (docs/DECISIONS.md "Project contents only for members"): see it, its members, rename,
 * delete, restore. The owner and admins for every team project; its creator while they may edit it. */
const mayManage = (ctx: AppContext, p: Principal, r: ProjectRowT) => mayManageProject(ctx.files, p, r)

/** POST /api/projects/access-preview: at most this many per person per minute (QA TC-1408). The Members dialog asks
 * 400 ms after the last pick, so a person picking fast stays far below it. */
export const PREVIEW_PER_MINUTE = 60
const previewsOf = new WeakMap<AppContext, Map<string, number[]>>()
/** One dry run of `userId`, or 429 past PREVIEW_PER_MINUTE in the last minute (in memory, per server: a restart forgets
 * it). */
export function previewLimit(ctx: AppContext, userId: string, now = Date.now()): void {
  const previews = previewsOf.get(ctx) ?? new Map<string, number[]>()
  previewsOf.set(ctx, previews)
  const recent = (previews.get(userId) ?? []).filter((t) => now - t < 60_000)
  if (recent.length >= PREVIEW_PER_MINUTE) {
    previews.set(userId, recent)
    fail('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (now - recent[0]!)) / 1000)) })
  }
  recent.push(now)
  previews.set(userId, recent)
  if (previews.size > 10_000) for (const [k, ts] of previews) if (!ts.some((t) => now - t < 60_000)) previews.delete(k)
}

/** A project as "move to a new project" made it, for its undo (deleteProject ifEmpty): mine, personal (exactly
 * users/<me>/projects/<name>, so no other member), no instructions, no chat of anyone's in it (in the trash too), no
 * scheduled task or dev environment job on it, and nothing in its folder. */
function stillEmpty(ctx: AppContext, me: string, r: ProjectRowT): boolean {
  const segs = r.folder_path.split('/')
  if (segs.length !== 4 || segs[0] !== 'users' || segs[1] !== me || segs[2] !== 'projects' || !segs[3]) return false
  if (r.created_by !== me || r.instructions !== '' || r.trashed_with !== null) return false
  if (ctx.db.query('SELECT 1 FROM chats WHERE project_id = ? LIMIT 1').get(r.id)) return false
  if (ctx.db.query('SELECT 1 FROM schedules WHERE project_id = ? LIMIT 1').get(r.id)) return false
  // a job or dev server of its dev environment
  if (ctx.db.query('SELECT 1 FROM dev_env_jobs WHERE project_id = ? LIMIT 1').get(r.id) || ctx.db.query('SELECT 1 FROM dev_env_runs WHERE project_id = ? LIMIT 1').get(r.id)) return false
  try { return readdirPinned(path.join(ctx.files.fx.root, ...segs)).length === 0 } catch (e) { return (e as NodeJS.ErrnoException).code === 'ENOENT' }
}

/** a folder made for a request goes again when a later step of it fails: nothing half-made stays behind */
// through held folders (policy/pinned.ts): a folder on the way swapped for a link is refused, never followed
const removeMade = (root: string, top: string | null) => { if (top) try { teamFs.rmTree(root, top) } catch {} }

/** Tell everyone else who sees the project that its instructions changed (tab 3 지침 6): who can read its folder, and
 * while the folder is in the trash only admins and the owner (canSeeProject; its old path may be read by others now). */
function notifyInstructionsChanged(ctx: AppContext, r: ProjectRowT, by: AuthInfo['user']) {
  const people = ctx.db.query("SELECT id, locale FROM users WHERE status = 'active' AND deleted_at IS NULL AND id != ?").all(by.id) as { id: string; locale: Locale | null }[]
  for (const u of people) {
    let who: Principal
    try { who = ctx.files.principal(u.id) } catch { continue }
    if (!canSeeProject(ctx.files, who, r)) continue
    try {
      ctx.services.realtime.publish(u.id, { type: 'notice', data: { level: 'info', code: 'project_instructions_changed', message: tr('projectInstructionsChanged', u.locale ?? DEFAULT_LOCALE, { name: r.name, by: by.name }) } })
    } catch (e) { ctx.log.warn('project notice failed', { err: e }) }
  }
}

/** A chat shared with people: the sender's own files attached go in as copies (chat/attach-copies.ts); one that cannot
 * is refused in plain words (it would go as a reference the others cannot open). */
async function attachCopies(ctx: AppContext, chat: ChatRow, userId: string, atts: Attachment[], locale: Locale): Promise<Attachment[]> {
  try { return await copyTeamAttachments(ctx, chat, userId, atts) } catch (e) {
    if (e instanceof AttachCopyError) return fail('validation', tr(e.why === 'too_big' ? 'attachCopyTooBig' : 'attachCopyFailed', locale), { params: { reason: 'attach_copy_failed' } })
    throw e
  }
}

/** Attachments of the message (component C stores them; B only reads them back by id). */
function attachments(ctx: AppContext, auth: AuthInfo, chatId: string, ids: string[], locale: Locale): Attachment[] {
  if (!ids.length) return []
  // a company profile draft chat takes none (onboarding/draft.ts): no team file reaches its card-free web turn
  refuseDraftAttachments(ctx.db, chatId, ids, locale)
  refuseSkillDraftAttachments(ctx.db, chatId, ids, locale)
  refuseShareJudgeAttachments(ctx.db, chatId, ids)
  const store = ctx.services.attachments
  const r = store?.lookup ? store.lookup(auth.user.id, chatId, ids) : { found: store ? store.get(auth.user.id, chatId, ids) : [], unavailable: [] }
  if (r.found.length === new Set(ids).size) return r.found
  // the caller's own team files that they can no longer open: say so and name those ids (they attached them), so the
  // web can mark them and send without them; any other unknown id gets the general answer
  if (r.unavailable.length && r.found.length + new Set(r.unavailable).size === new Set(ids).size)
    fail('validation', tr('attachmentsTeamUnavailable', locale), { fields: { 'body.attachmentIds': 'team file unavailable' }, params: { reason: 'team_files_unavailable', ids: [...new Set(r.unavailable)].join(',') } })
  return fail('validation', tr('attachmentsUnavailable', locale), { fields: { 'body.attachmentIds': 'unknown attachment' } })
}

/** The active branch, newest `limit` messages (or the ones before `cursor`), oldest first, as `viewer` sees them. */
/** May this attachment go into a message of this shared chat: a team file, or in a chat shared with people a file kept
 * with it (chat/chat-files.ts: Attachments.lookup finds only the caller's own of this chat). */
const sharedAttachment = (a: ChatAccess, x: Attachment): boolean => x.source === 'team' || (x.source === 'chat' && a.kind === 'people')

/** A shared chat's attachments: a computer upload of the sender in this chat from before it was shared goes in as a
 * reference to its file in their own folder (AttachmentStore.asReference), so it is a team file of theirs like any other
 * there: as the own-folder rule of a project chat says (no card in the asker's own project, else the read card), a copy kept with a chat shared with people (attachCopies;
 * docs/decisions/20261126-shared-chat-everything.md). Anything else unchanged. */
async function sharedUploads(ctx: AppContext, a: ChatAccess, userId: string, picked: Attachment[]): Promise<Attachment[]> {
  const store = ctx.services.attachments
  if (!a.shared || !store?.asReference || picked.every((x) => sharedAttachment(a, x))) return picked
  return Promise.all(picked.map((x) => (sharedAttachment(a, x) ? x : store.asReference!(userId, a.row.id, x))))
}

/** the most messages a first page read `through` an older message holds (messagesPage) */
export const THROUGH_PAGE_MAX = 400

function messagesPage(rt: ChatRuntime, chat: ChatRow, cursor: string | undefined, limit: number, viewer: string, locale: Locale, through?: string): { items: Message[]; nextCursor: string | null } {
  // one view for the page (a shared chat: the answers hidden from the viewer are worked out once)
  const view = messageView(rt, chat, viewer, locale)
  // `through` (?answer=: a widening list item, a past chat the AI found, docs/decisions/20261130-past-chat-search.md): the
  // branch holding that message (an answer, or a person's message), for this read only; one not in the chat or an
  // answer hidden from the viewer: the active branch (the page then says the message is no longer here)
  let leaf = chat.active_leaf_id
  let target: string | null = null
  if (through) {
    const m = rt.store.messageRow(through)
    const mine = !!m?.turn_id && rt.store.turnUser(m.turn_id) === viewer
    if (m && m.chat_id === chat.id && m.role === 'assistant' && (mine || !view?.withheld?.(m.id))) { leaf = rt.store.newestLeafUnder(chat.id, m.id); target = m.id }
    // a person's message: its branch only when no answer on it is hidden from the viewer (else the active branch, as for
    // a hidden answer: a link never shows a branch the viewer could not open to)
    else if (m && m.chat_id === chat.id && m.role === 'user') {
      const under = rt.store.newestLeafUnder(chat.id, m.id)
      if (!rt.store.pathTo(under).some((x) => x.role === 'assistant' && view?.withheld?.(x.id) && rt.store.turnUser(x.turn_id ?? '') !== viewer)) { leaf = under; target = m.id }
    }
  }
  const pathRows = rt.store.pathTo(leaf)
  let end = pathRows.length
  if (cursor) {
    const c = decodeCursor(cursor, ['before'])
    if (!c) fail('validation', undefined, { fields: { 'query.cursor': 'bad cursor' } })
    const i = pathRows.findIndex((m) => m.id === c!.before)
    if (i < 0) return { items: [], nextCursor: null }
    end = i
  }
  let start = Math.max(0, end - limit)
  // the first page of a read `through` an older message reaches back to a few messages before it (at most
  // THROUGH_PAGE_MAX), so the page opens at it; still paged from the end, older ones with `before` as always
  if (!cursor && target) {
    const at = pathRows.findIndex((m) => m.id === target)
    if (at >= 0 && at < start) start = Math.max(at - 5, end - THROUGH_PAGE_MAX, 0)
  }
  const slice = pathRows.slice(start, end)
  const items = slice.map((m) => messageFor(rt, chat, m, viewer, locale, view))
  // threads under the finished answers I see (chat/threads.ts): their summaries, read once for the page
  const finished = items.filter((m) => m.role === 'assistant' && !m.withheld && (m.status === 'done' || m.status === 'stopped')).map((m) => m.id)
  const threads = threadSummaries(rt.db, finished, viewer)
  // the comments under the answers I see (a shared chat: docs/decisions/20261211-comments-under-answers.md)
  const comments = view ? commentSummaries(rt, chat.id, items.filter((m) => m.role === 'assistant' && !m.withheld).map((m) => m.id), viewer) : new Map()
  // answers sent to their project's room, whose comments are that room's thread (chat/answer-room-threads.ts): the room,
  // for a member of it now (the comment panel's chip); anyone else nothing
  const roomThreads = view ? answerRoomThreads(rt.ctx, chat.id, finished, viewer) : new Map()
  const out = threads.size || comments.size || roomThreads.size ? items.map((m) => { const th = threads.get(m.id); const cs = comments.get(m.id); const rth = roomThreads.get(m.id); return th || cs || rth ? { ...m, ...(th ? { thread: th } : {}), ...(cs ? { comments: cs } : {}), ...(rth ? { roomThread: rth } : {}) } : m }) : items
  return { items: out, nextCursor: start > 0 ? encodeCursor({ before: slice[0]!.id }) : null }
}

/** The turn's engine and model (chat/send-gates.ts, shared with the server's continue after a restart) */
function pickEngine(ctx: AppContext, rt: ChatRuntime, auth: AuthInfo, chat: ChatRow, body: { engine?: EngineId; model?: string | null; effort?: Effort | null }, locale: Locale): TurnEngine {
  return pickEngineFor(ctx, (e) => rt.defaultModelFor(e), auth.user, chat, body, locale)
}

function messageInChat(rt: ChatRuntime, chatId: string, id: string): MessageRow {
  const m = rt.store.messageRow(id)
  if (!m || m.chat_id !== chatId) fail('not_found')
  return m!
}

// guestAiOff and checkBudget: chat/send-gates.ts (the server's continue after a restart passes the same ones)

/** One turn at a time per chat. A shared chat busy with someone else's question: 409 shared_chat_busy, naming them
 * (the composer keeps the text; Chat.shared.answering shows the same line). */
function busyCheck(rt: ChatRuntime, a: ChatAccess, locale: Locale, me: string) {
  if (!rt.activeTurn(a.row.id)) return
  // the earlier answer ended, but the end of its engine is not confirmed yet (Chat.ending): say so, plainly
  if (rt.endingUnconfirmed(a.row.id)) fail('conflict', tr('earlierAnswerEnding', locale), { params: { reason: 'earlier_answer_ending' } })
  const runner = rt.activeTurnUser(a.row.id)
  if (a.shared && runner && runner !== me) fail('conflict', tr('sharedChatBusy', locale, { name: rt.store.userRef(runner)?.name ?? '' }), { params: { reason: 'shared_chat_busy' } })
  fail('conflict', tr('turnInProgress', locale))
}

/** A send in a shared chat goes after the messages of whoever has waited longer (chat/shared-waiting.ts): 409
 * shared_chat_next (naming nobody); that browser keeps its messages waiting and tries again. */
function nextCheck(rt: ChatRuntime, a: ChatAccess, locale: Locale, me: string, fromQueue = false) {
  if (!a.shared) return
  // someone else's messages wait on the server (chat/send-queue.ts; its own sends are already in that order), or a page
  // from before it says so (one release: docs/decisions/20261207-server-send-queue.md "Old pages, one release")
  if ((!fromQueue && rt.sendQueue.othersAhead(a.row.id, me)) || rt.sharedWaiting.ahead(a.row.id, me)) fail('conflict', tr('sharedChatNext', locale), { params: { reason: 'shared_chat_next' } })
}

/** PUT /api/chats/:id/waiting: at most this many a minute per person and chat (the browser says it every 15 s and on
 * each change) */
const WAITING_PER_MINUTE = 30
const waitingCallsOf = new WeakMap<AppContext, Map<string, number[]>>()
function waitingLimit(ctx: AppContext, key: string, now = Date.now()): void {
  minuteLimit(waitingCallsOf, WAITING_PER_MINUTE, ctx, key, now)
}
/** GET /api/chats/:id/viewers: at most this many a minute per person, whatever the chat (the work card asks every 15 s
 * and when its window comes back; a few windows stay far below it) */
export const WATCHERS_PER_MINUTE = 60
const watcherCallsOf = new WeakMap<AppContext, Map<string, number[]>>()
/** One call of `key` (in memory, per server), or 429 past `max` in the last minute. */
function minuteLimit(store: WeakMap<AppContext, Map<string, number[]>>, max: number, ctx: AppContext, key: string, now = Date.now()): void {
  const calls = store.get(ctx) ?? new Map<string, number[]>()
  store.set(ctx, calls)
  const recent = (calls.get(key) ?? []).filter((t) => now - t < 60_000)
  if (recent.length >= max) {
    calls.set(key, recent)
    fail('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((60_000 - (now - recent[0]!)) / 1000)) })
  }
  recent.push(now)
  calls.set(key, recent)
  if (calls.size > 10_000) for (const [k, ts] of calls) if (!ts.some((t) => now - t < 60_000)) calls.delete(k)
}

/** Switching versions (selectBranch) waits for the chat's answer, whoever asked: one plain 409 for everyone. */
function branchBusyCheck(rt: ChatRuntime, a: ChatAccess, locale: Locale) {
  if (rt.activeTurn(a.row.id)) fail('conflict', tr('branchWhileAnswering', locale), { params: { reason: 'branch_while_answering' } })
}

const isClientIdClash = (e: unknown) => /UNIQUE constraint failed: messages\.chat_id, messages\.client_message_id/.test(String((e as Error)?.message ?? e))

export const chatsRoutes: RouteModule = {
  name: 'chats',
  owner: 'B',
  async init(ctx) {
    // what a deleted account leaves of this component goes with it (auth/account-removal.ts)
    registerChatAccountCleanup(ctx)
    const rt = installChatRuntime(ctx)
    ctx.services.realtime = rt.hub
    await rt.recover()
  },
  register(kit, ctx) {
    const rt = getChatRuntime(ctx)
    const busy = (a: ChatAccess, locale: Locale, me: string) => busyCheck(rt, a, locale, me)
    const branchBusy = (a: ChatAccess, locale: Locale) => branchBusyCheck(rt, a, locale)
    /** who moved a team project to the trash and when, while its folder is still in the files trash (null: in place, or
     * its folder was deleted for good from there) */
    const trashOf = (r: ProjectRowT): { by: UserRef | null; at: string } | null => {
      const t = r.trashed_with ? ctx.db.query('SELECT deleted_by, deleted_at FROM trash_items WHERE id = ? AND restored_at IS NULL').get(r.trashed_with) as { deleted_by: string; deleted_at: string } | null : null
      return t ? { by: rt.store.userRef(t.deleted_by), at: iso(t.deleted_at) } : null
    }
    /** may restore it now (restoreProject below): a team project in the trash, its folder not deleted for good; the owner
     * and admins, or its creator while they are one of its members (QA TC-1062) */
    const mayRestoreProject = (p: Principal, r: ProjectRowT): boolean =>
      // its creator: the same rule as the restore itself (team-files/service.ts trashVisible: write by its own rules)
      isTeamProject(r) && trashOf(r) !== null && (isAdmin(p) || (r.created_by === p.id && componentC(ctx).files.mayRestoreTrash(p.id, r.trashed_with!)))
    /** a project as the API shows it to `p`, with its shared chats (chat/shared.ts projectShare, `viewer`'s upload right)
     * and who changes its members (chat/project-access.ts membersView) */
    const projectOut = (r: ProjectRowT, p: Principal, canEdit: boolean, viewer: string, creators?: Map<string, Principal | null>, aud: Audiences = new Audiences(ctx.db, ctx.files)) => {
      const canManage = mayManage(ctx, p, r)
      // deleteProject's project_folder_stays, said before the click: a member's older project on an admin's folder (QA TC-1016)
      const canDelete = canManage && !(isProjectsFolder(r.folder_path) && r.trashed_with === null && !isAdmin(p) && !accessEditable(r, ctx.files, p)
        && (() => { try { return fs.lstatSync(path.join(ctx.files.fx.root, ...r.folder_path.split('/'))).isDirectory() } catch { return false } })())
      // in the trash (docs/DECISIONS.md "A team project in the trash: its members keep its card"): who moved it there and
      // when (while its folder is still in the files trash), whether the caller is one of its members, and may restore it
      const trash = r.trashed_with !== null ? trashOf(r) : null
      const inTrash = trash ? { trashed: trash, ...(memberWhileTrashed(ctx.db, ctx.files, r, p.id) ? { wasMember: true as const } : {}), ...(mayRestoreProject(p, r) ? { canRestore: true as const } : {}) } : {}
      // a member of a team project in the trash who does not manage it: its name and that it is in the trash, nothing else
      // (no instructions, members, counts or chats; QA TC-1060)
      if (!canSeeProject(ctx.files, p, r) && !canManage) {
        return { ...rt.store.toProject(r, false), instructions: '', member: false as const, canManage: false, canDelete: false, ...inTrash }
      }
      // a team project the caller manages without reading it (the owner or an admin who is not a member, or one whose
      // folder is in the trash): its name, creator, member count and state, nothing of its contents. In the trash also
      // how many shared chats it has: deleting it for good sends them to their creators' trash (QA TC-1063)
      if (!canSeeProject(ctx.files, p, r)) {
        const shared = r.trashed_with !== null ? { sharedChats: (ctx.db.query('SELECT count(*) AS n FROM chats WHERE project_id = ? AND shared_at IS NOT NULL').get(r.id) as { n: number }).n } : {}
        const out = rt.store.toProject(r, false, { audience: aud.of(r).length, ...shared })
        return { ...out, instructions: '', member: false as const, canManage, canDelete, ...inTrash, ...membersView(ctx, r, p, canManage, creators, aud, { member: false }) }
      }
      // its own chat room (rooms/project-room.ts): for someone who reads it
      return { ...rt.store.toProject(r, canEdit, projectShare(ctx.db, ctx.files, r, aud, viewer)), canManage, canDelete, ...membersView(ctx, r, p, canManage, creators, aud), ...leaveState(ctx, r, p, aud), ...roomForViewer(ctx.db, r, viewer) }
    }
    /** the folder rules once per list of projects (one Audiences per list) */
    const listRules = new WeakMap<Audiences, ReturnType<typeof ctx.files.rules>>()
    const rulesOfList = (aud: Audiences) => { let r = listRules.get(aud); if (!r) { r = ctx.files.rules(); listRules.set(aud, r) } return r }
    /** A project the caller reads, or with `manage` one they manage: else 404 (the same answer as no project).
     * `trashed`: also a team project in the trash the caller is a member of (its card and page, its restore by its
     * creator); only where the answer is its name and state, never its contents. */
    const projectFor = (p: Principal, id: string, manage: boolean, o: { trashed?: boolean; locale?: Locale } = {}): ProjectRowT => {
      const r = rt.store.projectRow(id)
      if (!r || !(canSeeProject(ctx.files, p, r) || (manage && (mayManage(ctx, p, r) || (!!o.trashed && memberWhileTrashed(ctx.db, ctx.files, r, p.id)))))) {
        // GET of the project (`locale` given) by someone taken out of it (or who left): its name and that they are not
        // in it any more (QA TC-1067); its other routes keep the one 404
        const gone = r && o.locale ? noLongerMember(ctx.db, r.id, p.id) : null
        if (gone) return fail('not_found', tr('projectNoLongerMember', o.locale!, { name: gone.name }), { params: { reason: 'no_longer_member', project: gone.name } })
        return fail('not_found')
      }
      return r
    }

    // ---------------- chats ----------------
    // the Trina list's groups in one read (chat/chat-groups.ts); registered before GET /api/chats/:id
    kit.handle(API.listChatGroups, ({ auth }) => chatGroups(rt, auth.user.id))

    kit.handle(API.listChats, ({ query, auth }) => {
      const me = auth.user.id
      const limit = query.limit ?? 50
      // the Trina list's other chats, their next pages (chat/chat-groups.ts: the same set as the groups' `other`)
      if (query.other) {
        if (query.q || query.projectId || query.folderId || query.sideRoomId || query.trash || query.ids) fail('validation', undefined, { fields: { 'query.other': 'alone' } })
        return otherChats(rt, me, query.cursor, limit)
      }
      // the chats shared with people with messages I have not read (chat/message-notices.ts), for the app icon and the
      // desktop notice after a reload; a project's shared chat has no unread messages (docs/decisions/
      // 20261126-project-chat-mention-only.md: an older row there is not listed)
      if (query.unread) {
        if (query.q || query.projectId || query.folderId || query.sideRoomId || query.trash || query.cursor || query.other || query.ids) fail('validation', undefined, { fields: { 'query.unread': 'alone' } })
        // every such chat is read (one indexed read of my unread notices), then only the ones I see now are kept, then
        // the page: a chat I lost (its notices stay until read) never pushes one I see out of it
        const rows = ctx.db.query(`SELECT ${CHAT_COLS} FROM chats WHERE room_id IS NULL AND deleted_at IS NULL AND ${notInternalChat(ctx.db)}
          AND id IN (SELECT chat_id FROM chat_notices_all WHERE user_id = ? AND read_at IS NULL AND suppressed = 0) ORDER BY updated_at DESC, id DESC`).all(me) as ChatRow[]
        const aud = new Audiences(ctx.db, ctx.files)
        // only a chat whose row counts at my level (a number or a mention; 'off' is quiet): the room rules
        const counted = (r: ChatRow) => { const n = chatCounts(levelOf(ctx.db, me, r), unreadOf(ctx.db, me, r.id)); return !n.quiet && (n.number > 0 || n.mention) }
        const seen = rows.filter((r) => isConversationRow(r) && aud.seesChat(me, r) && counted(r)).slice(0, limit)
        const people = chatPeople(ctx.db, seen.map((r) => r.id), me)
        return { items: seen.map((r) => chatOut(rt, me, r, { aud, people })), nextCursor: null }
      }
      // the chats my list's continuations came from that no page has brought yet (docs/decisions/20261127-fork-in-history.md):
      // my history's own rule below (historyWhere and visible()), only these ids, one answer, pins not first
      const byIds = query.ids
      if (byIds && (query.q || query.projectId || query.folderId || query.sideRoomId || query.trash || query.cursor || query.limit !== undefined)) fail('validation', undefined, { fields: { 'query.ids': 'alone' } })
      // a room's AI session (rooms/ai.ts) and the server's own draft chats (the company profile, a team skill) are not
      // the person's conversations: never listed or found by a search (chat/internal-chats.ts)
      const where: string[] = ['room_id IS NULL', notInternalChat(ctx.db)]
      const args: (string | number)[] = []
      if (query.trash && query.folderId) fail('validation', undefined, { fields: { 'query.folderId': 'not with trash' } })
      if (query.trash) {
        // the trash holds my own chats (a deleted shared chat goes to its creator's) and the shared chats I deleted (an
        // editor of the project finds someone else's there too), each once and only while I may restore it (below)
        where.push('deleted_at IS NOT NULL', '(user_id = ? OR (deleted_by = ? AND shared_at IS NOT NULL AND project_id IS NOT NULL))'); args.push(me, me)
        if (query.projectId) { where.push('project_id = ?'); args.push(query.projectId) }
      } else if (query.folderId) {
        // one of my list folders (chat/nav-folders.ts): the chats of my history in it; another person's folder 404
        if (query.projectId) fail('validation', undefined, { fields: { 'query.folderId': 'not with projectId' } })
        const f = folderChatFilter(rt, me, query.folderId)
        where.push('deleted_at IS NULL', f.where); args.push(...f.args)
      } else if (query.projectId) {
        // a project's page: my chats there and every shared chat of it (each only while I see the project, below)
        where.push('deleted_at IS NULL', 'project_id = ?', '(user_id = ? OR shared_at IS NOT NULL)'); args.push(query.projectId, me)
      } else {
        // my chat list: my chats, the shared project chats I wrote in (docs/DECISIONS.md "Shared project chats": no
        // section of their own) and the chats shared with me by name or through a group ("Chats shared with people and
        // groups"), but those I hid from my list ("Hide from my list"; a search still finds them). The one rule of the
        // history (chat/history-list.ts), with visible() below as its per-row part
        const h = historyWhere(ctx.db, me, { hidden: !!query.q?.trim() })
        where.push(h.sql); args.push(...h.args)
        if (byIds) { where.push('id IN (SELECT value FROM json_each(?))'); args.push(JSON.stringify(byIds)) }
      }
      // a room's side panel (✦ Trina): my own chats opened from it (never a shared chat)
      if (query.sideRoomId) { where.push('side_room_id = ?', 'user_id = ?'); args.push(query.sideRoomId, me) }
      // a search: every word of the text, in any order, each in the title or in one of the chat's messages; "견적서 보내" finds "견적서를 보내드렸어요".
      // The chats that hold the words are found once per request, before the pages below: a pass per word (the longest
      // first) over the chats this list may hold, after the first word only over those that held the words before, each
      // chat's finished messages (status <> 'streaming': what messages_fts holds) read by the chat's index until the
      // first one with the word. A word in most messages (one letter: ⌘K asks from the first) stops at a chat's first
      // message; a rare word reads the messages of these chats once, never the rest of the team's (the review of #349
      // measured a pass over messages_fts at seconds for a common word). That only narrows the query below; whether an
      // answer counts for me is decided in found() (it may be hidden from me)
      const q = query.q?.trim()
      // each word any of its forms (searchForms: without a Korean particle or an English ending, a Korean verb's other
      // forms: "보고서를" finds "보고서가", "작성했어요" finds "작성했습니다"), as ⌘K's room messages
      const words = q ? searchWords(q).map((w) => searchForms(w)) : []
      // shared chats of projects I do not see now are never shown (visible() below): the pass leaves them out from the
      // start (a project's page: all of them; my list and my trash: those of the projects I do not see)
      const aud = new Audiences(ctx.db, ctx.files)
      if (words.length) {
        if (query.projectId) {
          const p = rt.store.projectRow(query.projectId)
          if (!p || !aud.sees(me, p)) where.push('shared_at IS NULL')
          // a guest: other people's shared chats are never theirs (Audiences.seesChat)
          else if (aud.isGuest(me)) { where.push('(shared_at IS NULL OR user_id = ?)'); args.push(me) }
        } else {
          const projects = (ctx.db.query(`SELECT DISTINCT project_id FROM chats WHERE ${where.join(' AND ')} AND shared_at IS NOT NULL AND project_id IS NOT NULL`).values(...args) as [string][]).map((r) => r[0])
          const seen = projects.filter((id) => { const p = rt.store.projectRow(id); return !!p && aud.sees(me, p) })
          where.push('(shared_at IS NULL OR project_id IN (SELECT value FROM json_each(?)))')
          args.push(JSON.stringify(seen))
          if (aud.isGuest(me)) { where.push('(shared_at IS NULL OR user_id = ?)'); args.push(me) }
        }
        const ids = chatWordPass(ctx.db, where, args, words)
        where.push('id IN (SELECT value FROM json_each(?))')
        args.push(JSON.stringify(ids ?? []))
      }
      const cur = decodeCursor(query.cursor, ['u', 'id'])
      if (query.cursor && !cur) fail('validation', undefined, { fields: { 'query.cursor': 'bad cursor' } })
      // my pinned chats first (chat/pins.ts): the first page of my list, and of a project's page, starts with the ones of
      // that list, the most recently pinned first; every page leaves them out of the rest. Not in a search or the trash
      // (a chat in the trash has no pin). My list's first page also drops my pins of chats I can no longer see.
      const pinsFirst = !q && !query.trash && !byIds
      const pinWhere = [...where], pinArgs = [...args]
      if (pinsFirst) { where.push('id NOT IN (SELECT chat_id FROM chat_pins WHERE user_id = ?)'); args.push(me) }
      if (pinsFirst && !cur && !query.projectId) dropUnseenPins(rt, me)
      // a shared chat only while I see its project now (its creator too): pages are read until one is full. A search
      // finds a shared chat by its title or a message I see: never by an answer hidden from me (chat/shared-answers.ts).
      // In the trash only what I may restore (chatFor 'manage'): its creator, or an editor of its project now
      const sight = new AnswerSight(ctx.db, ctx.files)
      // where each word is in a chat that reaches found() (a shared chat, or mine with several authors): a person's
      // message, or which answers. Read for a page round's chats at once (loadHits), only the finished messages that hold
      // a word, each word's LIKE once a row in the result
      const { load: loadHits, found } = chatFinder(ctx.db, sight, me, words)
      let who: Principal | null | undefined
      const mayRestore = (r: ChatRow, p: ProjectRowT) => {
        if (r.user_id === me) return true
        if (who === undefined) { try { who = ctx.files.principal(me) } catch { who = null } }
        return !!who && mayEdit(ctx, who, p)
      }
      const visible = (r: ChatRow) => {
        // a chat of mine that others wrote in while it was shared (a deleted project's, the rollback guard): found only
        // through what I see of it, as when it was shared
        if (!isSharedRow(r)) return !q || !severalAuthors(ctx.db, r.id) || found(r)
        // a chat shared with people and groups: while I am in it now; in the trash only its creator's
        if (isPeopleRow(r)) return aud.seesChat(me, r) && (!q || found(r)) && (!query.trash || r.user_id === me)
        const p = rt.store.projectRow(r.project_id!)
        return !!p && aud.seesChat(me, r) && (!q || found(r)) && (!query.trash || mayRestore(r, p))
      }
      const out: ChatRow[] = []
      let after = cur
      for (let round = 0; round < 50 && out.length <= limit; round++) {
        const w = [...where], a = [...args]
        if (after) { w.push('(updated_at < ? OR (updated_at = ? AND id < ?))'); a.push(after.u, after.u, after.id) }
        const rows = ctx.db.query(`SELECT ${CHAT_COLS} FROM chats WHERE ${w.join(' AND ')} ORDER BY updated_at DESC, id DESC LIMIT ?`).all(...a, limit + 1) as ChatRow[]
        // the shared chats of this round reach found(): their hits in one read
        if (q) loadHits(rows.filter(isSharedRow).map((r) => r.id))
        for (const r of rows) if (visible(r)) out.push(r)
        const last = rows[rows.length - 1]
        if (!last || rows.length < limit + 1) break
        after = { u: last.updated_at, id: last.id }
      }
      const more = out.length > limit
      const items = out.slice(0, limit)
      const lastItem = items[items.length - 1]
      let pinned: ChatRow[] = []
      if (pinsFirst && !cur) {
        const pins = pinsOf(ctx.db, me)
        if (pins.size) {
          const rows = ctx.db.query(`SELECT ${CHAT_COLS} FROM chats WHERE ${pinWhere.join(' AND ')} AND id IN (SELECT value FROM json_each(?))`).all(...pinArgs, JSON.stringify([...pins.keys()])) as ChatRow[]
          pinned = rows.filter(visible).sort((a, b) => pins.get(b.id)!.localeCompare(pins.get(a.id)!) || b.id.localeCompare(a.id))
        }
      }
      const hide = redactorFor(ctx, me).hide
      // every list but the trash: the other people who wrote in each shared chat listed here (all of them visible to me,
      // above), in one query for the page (docs/DECISIONS.md "Faces in every chat list")
      const page = [...pinned, ...items]
      const people = !query.trash ? chatPeople(ctx.db, page.filter(isSharedRow).map((r) => r.id), me) : undefined
      return { items: page.map((r) => chatOut(rt, me, r, { aud, ...(r.user_id === me ? { hide } : {}), ...(people ? { people } : {}) })), nextCursor: more && lastItem ? encodeCursor({ u: lastItem.updated_at, id: lastItem.id }) : null }
    })

    kit.handle(API.chatEngines, ({ c, auth }) => chatEnginesFor(ctx, auth.user, rt.engines.get().problems, c.get('locale')))

    kit.handle(API.createChat, ({ c, body, auth }) => {
      // a browser profile's side panel makes ordinary chats only (never a room's side chat)
      if (auth.session.panel && body.sideRoomId) fail('forbidden')
      // a used-up block limit: no new chat either, so a refused first question (Home) leaves no empty chat behind;
      // the composer keeps the text and shows the refusal (QA TC-215)
      checkBudget(ctx, auth.user.id, c.get('locale'))
      const { engine, model, effort } = newChatEngine(ctx, auth.user, body, c.get('locale'))
      // a chat made in a team project is a shared chat, from its first moment and for good (never a personal project,
      // never while safe operations are on: chat/shared.ts sharesNewChats), unless it starts "Only me" (`private`): then
      // it is its creator's alone until they share it (POST /api/chats/:id/share; docs/DECISIONS.md "Team project chats
      // shared by default")
      let shared = false
      // a side chat of a room (✦ Trina): mine alone, and only of a room I am in now (the same 404 as a room that is not
      // there)
      if (body.sideRoomId) {
        if (body.projectId) fail('validation', undefined, { fields: { 'body.projectId': 'side_chat_no_project' } })
        roomsOf(ctx).mine(auth.user.id, body.sideRoomId)
      }
      if (body.projectId) {
        const p = rt.store.projectRow(body.projectId)
        if (!p || !canSeeProject(ctx.files, principal(ctx, auth), p)) fail('not_found')
        // only admins see a project whose folder is in the trash, and no turn gets it: a chat there would get nothing
        if (p!.trashed_with !== null) fail('conflict', tr('projectInTrash', c.get('locale')), { fields: { 'body.projectId': 'project_in_trash' }, params: { reason: 'project_in_trash' } })
        shared = sharesNewChats(p!) && !body.private
      }
      const id = newId()
      const now = new Date().toISOString()
      // a title given here is the person's own (the AI does not rename it); none: the first message gives one
      // a stored connection secret or a secret-looking part is never kept in a title (QA B-W5-1, SEC-16, B-W47-3)
      const title = hideTitle(body.title?.trim() ?? '', redactorFor(ctx, auth.user.id).hide)
      ctx.db.query('INSERT INTO chats (id, user_id, project_id, title, title_source, engine, model, effort, created_at, updated_at, shared_at, side_room_id) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)')
        .run(id, auth.user.id, body.projectId ?? null, title, title ? 'user' : 'auto', engine, model ?? null, effort ?? null, now, now, shared ? now : null, body.sideRoomId ?? null)
      rt.publishChat(auth.user.id, id, 'created')
      return chatOut(rt, auth.user.id, rt.store.chatRow(id)!)
    })

    // "Continue in a chat only you see" on a shared chat (chat/fork.ts): a new chat of mine with the conversation as I see
    // it. The engine and model of the original when I may use them, else what a new chat of mine gets
    kit.handle(API.forkChat, ({ c, params, body, auth }) => {
      checkBudget(ctx, auth.user.id, c.get('locale'))
      const src = chatOf(rt, c, auth, params.id, 'view').row
      let em: { engine: string; model: string | null }
      try { em = newChatEngine(ctx, auth.user, { engine: src.engine as EngineId, model: src.model }, c.get('locale')) } catch { em = newChatEngine(ctx, auth.user, {}, c.get('locale')) }
      const row = forkChat(rt, auth.user.id, params.id, { ...(body.leafId ? { leafId: body.leafId } : {}), engine: em.engine, model: em.model ?? null, locale: c.get('locale'),
        // the title as I see it there (a stored connection secret of its creator never comes along)
        title: (r) => chatOut(rt, auth.user.id, r).title })
      rt.publishChat(auth.user.id, row.id, 'created')
      return chatOut(rt, auth.user.id, row)
    })

    kit.handle(API.getChat, ({ c, params, auth }) => chatOut(rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view', { deleted: true }).row))
    // the person has the chat on screen: its finished answers are seen; every window and device hears it (chat.updated).
    // A shared chat keeps one mark, its creator's (unseen markers per viewer are not in phase 1)
    kit.handle(API.markChatSeen, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view', { deleted: true })
      const chat = a.row
      // a chat shared with me that I hid from my list: opening it brings it back ("Hide from my list")
      if (a.kind === 'people' && !a.creator && unhideOnOpen(ctx, auth.user.id, chat.id)) {
        const back = chatOut(rt, auth.user.id, chat)
        rt.hub.publish(auth.user.id, { type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat: liveChat(auth.user.id, chat, back) } })
      }
      // a chat shared with people or a project's shared chat: my unread messages there are read (chat/message-notices.ts);
      // my windows hear it
      if (a.shared && readChatNotices(ctx, auth.user.id, chat.id)) rt.hub.publish(auth.user.id, { type: 'chat.updated', data: { chatId: chat.id, change: 'updated', chat: liveChat(auth.user.id, chat, chatOut(rt, auth.user.id, chat)) } })
      if (a.shared && !a.creator) return chatOut(rt, auth.user.id, chat)
      const was = rt.store.unseen(chat)
      // a card waiting here, now seen on screen: 트리나's mark stops counting it (Chat.askSeen, QA 12-04 #76)
      const askWas = rt.askSeen(chat, auth.user.id)
      rt.store.markSeen(chat.id)
      const after = rt.store.chatRow(chat.id)!
      // only a change is told (an answer the mark cannot reach, one dated after the server's clock, is no change: the
      // windows would ask again and again); a chat in the trash is not in any list (an 'updated' would put it back
      // there). Session markers: docs/DECISIONS.md.
      if (((was && !rt.store.unseen(after)) || (!askWas && rt.askSeen(after, auth.user.id))) && !chat.deleted_at) rt.publishChat(auth.user.id, chat.id, 'updated')
      return chatOut(rt, auth.user.id, after)
    })
    // a shared chat: the place in the queue and the turn are the runner's; the others learn only the state
    kit.handle(API.getChatQueue, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view', { deleted: true })
      const snap = rt.queueSnapshot(a.row.id)
      const runner = rt.activeTurnUser(a.row.id)
      if (!(a.shared && runner && runner !== auth.user.id)) return snap
      const { held: _held, ...rest } = snap
      return { ...rest, turnId: null, messageId: null, position: null }
    })

    kit.handle(API.updateChat, ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view')
      const chat = a.row
      if (a.shared) {
        // a shared chat's name and engine are its creator's; it stays in its project (its people see it there)
        if (!a.creator) fail('forbidden', tr('sharedChatCreatorOnly', c.get('locale')), { params: { reason: 'shared_chat_creator' } })
        // (a chat shared with people and groups never gets a project: its people would change to the project's)
        if (body.projectId !== undefined && body.projectId !== chat.project_id) fail('conflict', tr(a.kind === 'people' ? 'chatShareMovePeople' : 'sharedChatMove', c.get('locale')), { fields: { 'body.projectId': 'shared_chat_move' }, params: { reason: 'shared_chat_move' } })
      }
      checkChatEngineChange(ctx, auth.user, chat, body, c.get('locale'))
      // a room's side chat holds the room's words: it never goes into a project (where it could be shared with people
      // outside the room), as createChat refuses one there (QA TC-1010)
      if (body.projectId && chat.side_room_id) fail('validation', tr('sideChatNoProject', c.get('locale')), { fields: { 'body.projectId': 'side_chat_no_project' }, params: { reason: 'side_chat_no_project' } })
      if (body.projectId) {
        const p = rt.store.projectRow(body.projectId)
        if (!p || !canSeeProject(ctx.files, principal(ctx, auth), p)) fail('not_found')
        // only admins see a project whose folder is in the trash, and no turn gets it: a chat there would get nothing
        if (p!.trashed_with !== null) fail('conflict', tr('projectInTrash', c.get('locale')), { fields: { 'body.projectId': 'project_in_trash' }, params: { reason: 'project_in_trash' } })
      }
      const sets: string[] = []
      const args: (string | null)[] = []
      // a rename is the person's: the AI does not name this chat after it (chat/title.ts)
      if (body.title !== undefined) { sets.push('title = ?', "title_source = 'user'"); args.push(hideTitle(body.title.trim(), redactorFor(ctx, auth.user.id).hide)) }
      if (body.projectId !== undefined) { sets.push('project_id = ?'); args.push(body.projectId) }
      if (body.engine !== undefined) { sets.push('engine = ?'); args.push(body.engine) }
      if (body.model !== undefined) { sets.push('model = ?'); args.push(body.model) }
      else if (body.engine !== undefined && body.engine !== chat.engine) sets.push('model = NULL')
      // the level kept for the chat's engine after this change: the nearest it takes (none for the API engine:
      // docs/decisions/20261208-engine-picker-t3-style.md)
      const effortNext = body.effort !== undefined ? body.effort ?? null : body.engine !== undefined && body.engine !== chat.engine ? effortOf(chat.effort) : undefined
      if (effortNext !== undefined) { sets.push('effort = ?'); args.push(clampEffort((body.engine ?? chat.engine) as EngineId, effortNext)) }
      // "Detach to top level": a fork of mine leaves the chat it sits under in my history (chat/fork.ts; migration 463).
      // Only where it rows: not its last activity (the list keeps its place by date)
      const detach = body.forkParent === null && !!chat.fork_parent && chat.user_id === auth.user.id
      if (detach) {
        ctx.db.query('UPDATE chats SET fork_parent = NULL WHERE id = ?').run(chat.id)
        audit(ctx.db, { actor: auth.user.id, action: 'chat.fork_detach', target: chat.id, detail: { from: chat.fork_parent } })
      }
      // a chat with no project moved into one: from now on it syncs its project's folder, so its own synced folder stops
      // being its (sync/chat-folder.ts; SyncService.dropChatRoot: the folder and its files stay where they are)
      const intoProject = !!body.projectId && !chat.project_id && !!chatRootOf(ctx.db, chat.id)
      if (sets.length) {
        sets.push('updated_at = ?'); args.push(new Date().toISOString())
        // into a project or out of one, the chat stays in its history section (chat/nav-folders.ts: a section shows a
        // chat while it is in its person's history; owner decision 2026-11-22)
        ctx.db.query(`UPDATE chats SET ${sets.join(', ')} WHERE id = ?`).run(...args, chat.id)
      }
      if (intoProject) void syncOf(ctx).dropChatRoot(chat.id, auth.user.id).catch((e) => c.get('log').warn('the synced folder of a chat moved into a project was not let go', { err: String((e as Error)?.message ?? e) }))
      if (sets.length || detach) rt.publishChat(auth.user.id, chat.id, 'updated')
      return chatOut(rt, auth.user.id, rt.store.chatRow(chat.id)!)
    })

    // a shared chat: its creator or an editor of its project; someone else's deletion is audited (it leaves the
    // creator's list for their trash, and is in the deleter's trash too while they may restore it)
    kit.handle(API.deleteChat, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'manage')
      const chat = a.row
      // the others in a chat shared with people, read before it goes to the trash: each is told who moved it there
      // (QA TC-7653; a restore takes the unread notices back)
      const others = isPeopleRow(chat) ? peopleAudience(ctx.db, chat).filter((id) => id !== auth.user.id) : []
      rt.stopChat(chat.id)
      const now = new Date()
      let unfiled = new Set<string>()
      // who deleted it: a shared chat is in their trash too while they may restore it (listChats)
      ctx.db.transaction(() => {
        ctx.db.query('UPDATE chats SET deleted_at = ?, deleted_by = ? WHERE id = ?').run(now.toISOString(), auth.user.id, chat.id)
        // in the trash it is in nobody's list: everyone's pin of it goes (restored, it comes back unpinned), and so does
        // its list folder's row (chat/nav-folders.ts; restored, it comes back in no folder)
        dropChatPins(ctx.db, [chat.id])
        unfiled = dropChatFolderItems(ctx.db, [chat.id])
      })()
      chatFoldersChanged(ctx, unfiled)
      // (an answer still ending there sends nobody else its live text: chat/live-answer.ts)
      rt.forgetLiveViewers()
      if (a.shared && !a.creator) audit(ctx.db, { actor: auth.user.id, action: 'chat.delete', target: chat.id, detail: { shared: true, projectId: chat.project_id } })
      rt.publishChat(auth.user.id, chat.id, 'deleted')
      if (others.length) { try { const n = notificationsOf(ctx); for (const id of others) n.chatLost(id, chat.id, auth.user.id, 'deleted', now.toISOString()) } catch (e) { c.get('log').warn('chat deleted notices failed', { err: e }) } }
      return { id: chat.id, deletedAt: now.toISOString(), purgeAt: new Date(now.getTime() + rt.chatTrashDays() * 86400_000).toISOString() }
    })

    // a shared chat comes back only while its project is visible (chatFor), by its creator or an editor of the project
    kit.handle(API.restoreChat, ({ c, params, auth }) => {
      const chat = chatOf(rt, c, auth, params.id, 'manage', { deleted: true }).row
      if (chat.deleted_at) {
        ctx.db.transaction(() => {
          ctx.db.query('UPDATE chats SET deleted_at = NULL, deleted_by = NULL, updated_at = ? WHERE id = ?').run(new Date().toISOString(), chat.id)
          // its synced folder in shared/ is the chat's again: its rules become the chat's people once more, in this same
          // write (in the trash nothing managed them and an admin may have changed them: sync/chat-folder.ts)
          writeChatFolderRules(ctx.db, chat.id, auth.user.id)
        })()
        rt.publishChat(auth.user.id, chat.id, 'restored')
        // back: the "moved to the trash" notices nobody read yet would say something untrue now
        try { notificationsOf(ctx).chatLostTakenBack(chat.id) } catch (e) { c.get('log').warn('chat deleted notices not taken back', { err: e }) }
      }
      return chatOut(rt, auth.user.id, rt.store.chatRow(chat.id)!)
    })

    // "상단에 고정" / "고정 해제" (chat/pins.ts): any chat I may view, mine only; only my own windows hear it (a shared
    // chat's other people never learn of my pin). Not the server's own drafts: they are in no list (chat/internal-chats.ts)
    const notDraft = (a: ChatAccess) => { if (isInternalChat(ctx.db, a.row.id)) fail('not_found') }
    const pinned = (me: string, id: string) => {
      const row = rt.store.chatRow(id)!
      const chat = chatOut(rt, me, row)
      rt.hub.publish(me, { type: 'chat.updated', data: { chatId: id, change: 'updated', chat: liveChat(me, row, chat) } })
      return chat
    }
    kit.handle(API.pinChat, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view')
      notDraft(a)
      if (rt.store.pinnedAt(auth.user.id, a.row.id)) return chatOut(rt, auth.user.id, a.row)
      pin(rt, auth.user.id, a.row.id, c.get('locale'))
      return pinned(auth.user.id, a.row.id)
    })
    kit.handle(API.unpinChat, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view')
      notDraft(a)
      return unpin(ctx.db, auth.user.id, a.row.id) ? pinned(auth.user.id, a.row.id) : chatOut(rt, auth.user.id, a.row)
    })

    // ---------------- messages ----------------
    kit.handle(API.listMessages, ({ c, params, query, auth }) => {
      const chat = chatOf(rt, c, auth, params.id, 'view', { deleted: true }).row
      return messagesPage(rt, chat, query.cursor, query.limit ?? 50, auth.user.id, c.get('locale'), query.through)
    })

    // "참고한 파일" under an answer: each file checked again for this person now (files/sources.ts); a file they cannot
    // open is only counted. The chat is one the caller sees, as for every message route.
    kit.handle(API.messageSources, ({ c, params, auth }) => {
      const chat = chatOf(rt, c, auth, params.id, 'view', { deleted: true }).row
      const m = messageInChat(rt, chat.id, params.messageId)
      if (m.role !== 'assistant') return { files: [], unavailable: 0 }
      // a shared chat's answer hidden from me: nothing of it (chat/shared-answers.ts)
      if (messageView(rt, chat, auth.user.id, c.get('locale'))?.withheld?.(m.id) && (!m.turn_id || rt.store.turnUser(m.turn_id) !== auth.user.id)) return { files: [], unavailable: 0 }
      return viewSources(ctx.db, ctx.files.fx, () => ctx.files.rules(), auth.user.id, m.id)
    })

    // "Undone" on steps of my own answer the app took back (chat/step-undone.ts): the asker alone; anyone else, or a
    // question, gets the 404 of a missing message
    kit.handle(API.markStepsUndone, ({ c, params, body, auth }) => {
      const chat = chatOf(rt, c, auth, params.id, 'view').row
      const m = messageInChat(rt, chat.id, params.messageId)
      if (m.role !== 'assistant' || !m.turn_id || rt.store.turnUser(m.turn_id) !== auth.user.id) fail('not_found')
      markStepsUndone(rt, auth.user.id, m.id, body.stepIds)
    })

    // "대화방에 보내기": a finished answer of my own chat to a room I am in, as my message, with the linked files asked
    // for attached; "confirm" first when some member cannot open a linked file or see material it used
    // (chat/answer-share.ts). Not from a room's AI session or a deleted chat (404).
    // A shared chat (phase 1): only the person whose question the answer was, an answer of their own turn
    kit.handle(API.shareAnswerToRoom, ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view')
      const m = messageInChat(rt, a.row.id, params.messageId)
      // (also once it stopped being shared after others wrote in it: their answers are not mine to post)
      if ((a.shared || severalAuthors(ctx.db, a.row.id)) && (!m.turn_id || rt.store.turnUser(m.turn_id) !== auth.user.id)) fail('not_found')
      return shareAnswerToRoom(ctx, auth.user.id, a.row, m, body, c.get('locale'))
    })

    // threads on AI answers in shared chats (chat/threads.ts: the chat first, as for every chat route, then one gate,
    // threadAccess, for the answer and the rest; people only, the AI never reads them)
    kit.handle(API.listChatThread, ({ c, params, query, auth }) => {
      chatOf(rt, c, auth, params.id, 'view', { deleted: true })
      return listThread(rt, auth.user.id, params.id, params.messageId, query, c.get('locale'))
    })
    kit.handle(API.sendChatThreadReply, ({ c, params, body, auth }) => {
      chatOf(rt, c, auth, params.id, 'continue')
      return sendReply(ctx, rt, auth.user.id, params.id, params.messageId, body, c.get('locale'))
    })
    kit.handle(API.deleteChatThreadReply, ({ c, params, auth }) => {
      chatOf(rt, c, auth, params.id, 'view')
      deleteReply(ctx, rt, auth.user.id, params.id, params.replyId, c.get('locale'))
    })
    kit.handle(API.markChatThreadRead, ({ c, params, body, auth }) => {
      chatOf(rt, c, auth, params.id, 'view', { deleted: true })
      markThreadRead(ctx, rt, auth.user.id, params.id, params.messageId, body.upTo, c.get('locale'))
    })

    // "프로젝트 멤버와 공유": my private chat in a team project that shares its chats becomes a shared chat, after a check
    // of what it contains, every branch (chat/share-chat.ts); a shared chat answers 409 already_shared to whoever sees it
    kit.handle(API.shareChat, ({ c, params, body, auth }) => shareChat(ctx, rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view'), body, c.get('locale')))
    // Share for a chat outside projects (chat/people-share.ts): who sees it, its creator's save, a recipient's "Hide
    // from my list". Anyone who cannot see the chat gets the 404 of a missing chat first (chatFor)
    kit.handle(API.getChatAudience, ({ c, params, query, auth }) => chatAudienceView(ctx, rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view'), { files: query.files !== false }))
    // the Share dialog's check while picking (QA TC-3092): the dry-run limit (60 a minute), as the project dry run
    kit.handle(API.previewChatAudience, ({ c, params, body, auth }) => {
      previewLimit(ctx, auth.user.id)
      return previewChatAudience(ctx, rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view'), body, c.get('locale'))
    })
    // "Ask for access" on a chat's or project's link (chat/access-requests.ts; docs/decisions/
    // 20261116-chat-project-ask-access.md): what the page offers, the ask, and the answer in Activity
    const access = accessRequestsOf(ctx)
    const accessKind = (kind: string, id: string): 'chat' | 'project' => {
      if (kind !== 'chat' && kind !== 'project') fail('validation', undefined, { fields: { 'params.kind': 'chat or project' } })
      if (!ACCESS_TARGET_ID.test(id)) fail('not_found')
      return kind as 'chat' | 'project'
    }
    kit.handle(API.linkAccess, ({ c, params, auth }) => access.view(auth.user.id, accessKind(params.kind, params.id), params.id, c.get('locale')))
    kit.handle(API.requestLinkAccess, ({ c, params, body, auth }) => access.request(auth.user.id, accessKind(params.kind, params.id), params.id, body.message, c.get('locale')))
    kit.handle(API.answerAccessRequest, ({ c, params, body, auth }) => access.answer(auth.user.id, params.id, body.answer, body.confirmKey, c.get('locale')))
    // a file link of a chat shared with people that does not open for me (docs/decisions/20261121-share-chat-files.md):
    // what I can do (ask its creator to add it), and the ask. Anyone who cannot see the chat: its 404 first
    kit.handle(API.chatFileAccess, ({ c, params, query, auth }) => {
      chatOf(rt, c, auth, params.id, 'view')
      return access.fileView(auth.user.id, params.id, query.path)
    })
    kit.handle(API.requestChatFile, ({ c, params, body, auth }) => {
      chatOf(rt, c, auth, params.id, 'view')
      return access.fileRequest(auth.user.id, params.id, body.path, c.get('locale'))
    })
    kit.handle(API.putChatAudience, ({ c, params, body, auth }) => putChatAudience(ctx, rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view'), body, c.get('locale')))
    const hidden = (c: Context<AppEnv>, auth: AuthInfo, a: ChatAccess, hide: boolean): Chat => {
      hideChat(ctx, auth.user.id, a, hide, c.get('locale'))
      const out = chatOut(rt, auth.user.id, rt.store.chatRow(a.row.id)!)
      // my other windows: hidden, it leaves their lists (by its id alone); back, it returns
      rt.hub.publish(auth.user.id, { type: 'chat.updated', data: { chatId: a.row.id, change: hide ? 'deleted' : 'updated', chat: hide ? null : liveChat(auth.user.id, a.row, out) } })
      return out
    }
    // the delete-account dialog's count (admins): the chats this person shared with people that someone else sees
    kit.handle(API.userSharedChats, ({ params }) => ({ sharedChats: peopleSharedChatsOf(ctx, params.id) }))
    kit.handle(API.hideChat, ({ c, params, auth }) => hidden(c, auth, chatOf(rt, c, auth, params.id, 'view'), true))
    // "Leave this chat" (chat/people-share.ts leaveChat): someone it was shared with by name, never its creator
    kit.handle(API.leaveChat, ({ c, params, auth }) => {
      leaveChat(ctx, rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view'), c.get('locale'))
      return { ok: true as const }
    })
    // "Mute this chat" / "Unmute" (chat/message-notices.ts): a chat shared with people or a project's shared chat I see;
    // mine only. A chat of one person: 400
    const muted = (auth: AuthInfo, a: ChatAccess, level: 'all' | 'mentions' | 'off' | null): Chat => {
      if (!a.shared) fail('validation', undefined, { params: { reason: 'chat_mute_people_only' } })
      setLevel(ctx, auth.user.id, a.row.id, level)
      const out = chatOut(rt, auth.user.id, rt.store.chatRow(a.row.id)!)
      rt.hub.publish(auth.user.id, { type: 'chat.updated', data: { chatId: a.row.id, change: 'updated', chat: liveChat(auth.user.id, a.row, out) } })
      return out
    }
    kit.handle(API.muteChat, ({ c, params, auth }) => muted(auth, chatOf(rt, c, auth, params.id, 'view'), 'off'))
    kit.handle(API.unmuteChat, ({ c, params, auth }) => muted(auth, chatOf(rt, c, auth, params.id, 'view'), null))
    // my level for a shared chat (the room rules; chat/message-notices.ts): all, mentions, off; null: the default
    kit.handle(API.setChatNotifyLevel, ({ c, params, body, auth }) => muted(auth, chatOf(rt, c, auth, params.id, 'view'), body.level))

    // ---------------- people messages: a shared chat as a group chat (chat/people-messages.ts) ----------------
    // the chat first, as for every chat route (chatFor: the one 404 for anyone who does not see it), then the module's
    // own gate; never a turn
    kit.handle(API.listPeopleMessages, ({ c, params, query, auth }) => listPeople(rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view', { deleted: true }).row.id, query, c.get('locale')))
    // its photos and files: the same steps as a message to Trina in this chat (sendAs below), so they are kept where the
    // chat's Trina uploads go and opened by the same rule (docs/decisions/20261210-people-message-attachments.md)
    const peopleFiles = (auth: AuthInfo, locale: Locale): PeopleFiles => ({
      pick: async (a, ids) => {
        const picked = await sharedUploads(ctx, a, auth.user.id, attachments(ctx, auth, a.row.id, [...ids], locale))
        if (picked.some((x) => !sharedAttachment(a, x))) fail('conflict', tr('sharedChatUpload', locale), { params: { reason: 'shared_chat_upload' } })
        return picked
      },
      copy: (a, picked) => (a.kind === 'people' ? attachCopies(ctx, a.row, auth.user.id, picked, locale) : Promise.resolve(picked)),
      discard: (picked, atts) => discardCopies(ctx, auth.user.id, picked, atts),
    })
    kit.handle(API.sendPeopleMessage, ({ c, params, body, auth }) => sendPeople(ctx, rt, auth.user.id, chatOf(rt, c, auth, params.id, 'continue').row.id, body, c.get('locale'), { files: peopleFiles(auth, c.get('locale')) }))
    kit.handle(API.readComments, ({ c, params, body, auth }) => readComments(rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view').row.id, body.answerId, c.get('locale')))
    kit.handle(API.editPeopleMessage, ({ c, params, body, auth }) => editPeople(rt, auth.user.id, chatOf(rt, c, auth, params.id, 'continue').row.id, params.messageId, body, c.get('locale')))
    kit.handle(API.deletePeopleMessage, ({ c, params, auth }) => deletePeople(ctx, rt, auth.user.id, chatOf(rt, c, auth, params.id, 'view').row.id, params.messageId, c.get('locale')))
    kit.handle(API.chatMentionPeople, ({ c, params, auth }) => ({ people: mentionPeople(rt, chatOf(rt, c, auth, params.id, 'view').row, auth.user.id) }))
    // the work card's "who has it open now": a limit per person (counted before the gate: asking about chats one
    // cannot see is no free probe), the caller's gate (the 404 of a missing chat), then each person's own
    kit.handle(API.chatWatchers, ({ c, params, auth }) => {
      minuteLimit(watcherCallsOf, WATCHERS_PER_MINUTE, ctx, auth.user.id)
      const row = chatOf(rt, c, auth, params.id, 'view').row
      return { people: chatWatchers(rt, row, auth.user.id) }
    })
    // a file kept with a chat shared with people (chat/chat-files.ts): whoever sees the chat now (its creator in the trash
    // too), else the 404 of a missing chat; a file not sent yet only for its sender. Sent as a room file is (streamFile:
    // nosniff, a sandbox CSP, a page or script type inline as text/plain); one on the download-only list only as a
    // download, never a thumbnail, an inline read or a page's picture, frame, player or script (Fetch Metadata)
    kit.handle(API.chatFile, ({ c, params, query, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view', { deleted: true })
      // the chat's own files follow the people-shared rule, never another audience the chat got later (a chat made
      // private again and then shared with a project: its creator alone)
      if (!chatFilesOf(ctx).seesChat(auth.user.id, a.row.id)) fail('not_found')
      const f = chatFilesOf(ctx).open(auth.user.id, a.row.id, params.fileId, !!query.thumb, query.version === undefined ? {} : { version: query.version })
      const dest = c.req.raw.headers.get('sec-fetch-dest')
      if (f.quarantined && (query.thumb || !query.download || (dest && dest !== 'document' && dest !== 'empty'))) fail('unavailable', SAFE_OPS_TEXT.quarantined[c.get('locale')], { params: { reason: 'quarantined' } })
      return streamFile({ abs: f.abs, name: f.name, req: c.req.raw, disposition: query.download ? 'attachment' : 'inline', via: c.get('info')?.via })
    })
    // a chat's file edited in place, with versions (chat/chat-file-edit.ts over ChatFiles: the chain's root carriers,
    // seesChat; anyone who may not open it gets the 404 of a missing file). The chat's own files follow the people-shared
    // rule (seesChat), as the read above
    // a version the AI saved reaches the open windows as a person's save does
    tellChatOnAiVersions(rt)
    const keptChat = (auth: AuthInfo, a: ChatAccess) => {
      if (!chatFilesOf(ctx).seesChat(auth.user.id, a.row.id)) fail('not_found')
      return a.row
    }
    kit.handle(API.chatFileVersions, ({ c, params, auth }) => editState(rt, auth.user.id, keptChat(auth, chatOf(rt, c, auth, params.id, 'view')), params.fileId))
    kit.handle(API.saveChatFile, ({ c, params, body, auth }) => saveText(rt, auth.user.id, keptChat(auth, chatOf(rt, c, auth, params.id, 'view')), params.fileId, body.content, body.baseVersion), { jsonLimit: 4 * CHAT_FILE_EDIT_MAX + 64 * 1024 })
    kit.handle(API.restoreChatFileVersion, ({ c, params, auth }) => {
      const row = keptChat(auth, chatOf(rt, c, auth, params.id, 'view'))
      const n = /^[1-9]\d{0,6}$/.test(params.version) ? Number(params.version) : fail('not_found')
      return restoreTo(rt, auth.user.id, row, params.fileId, n)
    })
    kit.handle(API.unhideChat, ({ c, params, auth }) => hidden(c, auth, chatOf(rt, c, auth, params.id, 'view'), false))

    /** One message sent as `auth`: POST /api/chats/:id/messages, and the server's own send of the messages that waited
     * for an answer (chat/send-queue.ts, `fromQueue`), so both pass the same checks. */
    const sendAs = async (who: { auth: AuthInfo; locale: Locale; window: () => string | null; fromQueue?: boolean }, chatId: string, body: z.output<typeof SendMessageBody>) => {
      const { auth, locale } = who
      const a = chatFor(rt, auth.user.id, chatId, 'continue', { locale })
      const chat = a.row
      const again = rt.existingTurn(chat.id, body.clientMessageId, auth.user.id)
      if (again) return again
      // a guest asks Trina only while their AI is on (they still write to the people of a shared chat: people-messages.ts)
      guestAiOff(ctx, auth.user.id, locale)
      // the message it quotes (답장: a message of this chat the sender sees now, else 404) and the people it mentions (kept
      // only for people who see the chat now, never the sender; a mention never starts anything by itself)
      const reply = checkReply(rt, chat, auth.user.id, body.replyTo, locale)
      const mentions = validMentions(rt, chat, auth.user.id, body.mentions)
      // a new message while the asker's own answer waits on a card inside its call: typing is a no, like Claude Code
      // (ChatRuntime.askerTyped ends that wait; the app sends the message again once the answer ended). Only a message
      // the person types here: a press, a regenerate or an edit never counts as one
      try { busy(a, locale, auth.user.id) } catch (e) { if (!who.fromQueue) rt.askerTyped(a.row.id, auth.user.id); throw e }
      nextCheck(rt, a, locale, auth.user.id, who.fromQueue)
      // a waiting message of a shared chat (`after`: the end its sender last saw): under the newest end of that branch,
      // so turns that came since are kept and a version someone switched to meanwhile is not where it lands
      const after = body.parentId === undefined && body.after ? messageInChat(rt, chat.id, body.after) : null
      const parentId = after ? rt.store.newestLeafUnder(chat.id, after.id) : body.parentId === undefined ? chat.active_leaf_id : body.parentId
      if (parentId) {
        const p = messageInChat(rt, chat.id, parentId)
        if (p.role !== 'assistant') fail('validation', tr('badParent', locale), { fields: { 'body.parentId': 'must be an answer' } })
      }
      const picked = await sharedUploads(ctx, a, auth.user.id, attachments(ctx, auth, chat.id, body.attachmentIds, locale))
      // a shared chat takes team files only (D3), and a chat shared with people its own files too (chat/chat-files.ts):
      // a computer upload of this chat from before it was shared goes in as a team file of the sender (sharedUploads)
      if (a.shared && picked.some((x) => !sharedAttachment(a, x))) fail('conflict', tr('sharedChatUpload', locale), { params: { reason: 'shared_chat_upload' } })
      checkBudget(ctx, auth.user.id, locale)
      // a chat shared with people: a team file some people here cannot open goes in as a copy kept with the chat (QA
      // TC-7286, chat/attach-copies.ts); the checks again after the copy (nothing may have started meanwhile)
      const atts = a.kind === 'people' ? await attachCopies(ctx, chat, auth.user.id, picked, locale) : picked
      if (atts !== picked) {
        // the chat and my place in it again after the copy (removed, unshared or busy meanwhile: no send, no copies left)
        try {
          const now = chatFor(rt, auth.user.id, chatId, 'continue', { locale })
          if (now.kind !== 'people' || now.row.people_shared_at !== chat.people_shared_at) fail('conflict', tr('chatShareBusy', locale), { params: { reason: 'chat_busy' } })
          const again = rt.existingTurn(chat.id, body.clientMessageId, auth.user.id)
          if (again) { discardCopies(ctx, auth.user.id, picked, atts); return again }
          busy(now, locale, auth.user.id)
        } catch (e) { discardCopies(ctx, auth.user.id, picked, atts); throw e }
      }
      const { engine, model, effort, substitutedFrom } = pickEngine(ctx, rt, auth, chat, body, locale)
      try {
        const started = rt.createTurn({ chat, userId: auth.user.id, locale: rt.userLocale(auth.user.id), windowId: who.window(), clientKind: auth.session.client, sessionId: auth.session.id, panelLink: auth.session.panel ?? null, engine, model, effort, substitutedFrom, timeZone: turnZone(body.timeZone), ...(body.origin ? { origin: body.origin } : {}),
          user: { parentId, content: body.content, attachments: atts, clientMessageId: body.clientMessageId, reply: reply ? { kind: reply.reply_kind, id: reply.reply_id } : null, mentions },
          // the person's own message box: all of it typed; text the app wrote: nothing (`notTyped`), or only what the
          // person changed or added to what the app put in the box (`prefill`, chat/typed-text.ts typedAfterEdit)
          typed: sentTyped(body) })
        // sent: their place in line is gone (more of theirs waiting go to the back); the others hear how many still wait
        if (a.shared && rt.sharedWaiting.sent(chat.id, auth.user.id)) rt.publishChat(auth.user.id, chat.id, 'updated')
        return started
      } catch (e) {
        discardCopies(ctx, auth.user.id, picked, atts)
        if (isClientIdClash(e)) { const r = rt.existingTurn(chat.id, body.clientMessageId, auth.user.id); if (r) return r }
        throw e
      }
    }
    kit.handle(API.sendMessage, ({ c, params, body, auth }) => {
      // (sendAs finds the chat again the same way: this keeps the route's own check where every chat route has it)
      chatOf(rt, c, auth, params.id, 'continue')
      return sendAs({ auth, locale: c.get('locale'), window: () => windowOf(c, rt.hub, auth) }, params.id, body)
    })

    // ---------------- my messages waiting for the running answer (chat/send-queue.ts) ----------------
    // The server sends them as the person when the chat is free, through sendAs (the same checks as a send). Someone who
    // is no longer an active account sends nothing: the queue then goes (send-queue.ts refused).
    rt.sendQueue.setSender(async (q) => {
      const u = ctx.db.query("SELECT id, username, name, role, locale, must_change_password FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(q.userId) as { id: string; username: string; name: string; role: AuthInfo['user']['role']; locale: Locale | null; must_change_password: number } | null
      if (!u || u.must_change_password) throw new HttpError('forbidden')
      const auth: AuthInfo = { user: { id: u.id, username: u.username, name: u.name, role: u.role, locale: u.locale ?? DEFAULT_LOCALE, mustChangePassword: false },
        session: { id: q.sessionId ?? '', client: (q.clientKind ?? 'web') as AuthInfo['session']['client'] }, via: 'bearer' }
      // browser tools reach the window that queued them while that sign-in still owns it; else none
      const window = () => { if (!q.windowId || !q.sessionId) return null; try { return ownWindow(rt.hub, auth, q.windowId) } catch { return null } }
      const body = SendMessageBody.parse(q.body)
      // a quote that can no longer be quoted (deleted, or hidden from them since it waited) goes without its quote: the
      // message itself still goes (a 404 here would read as the chat lost to them)
      if (body.replyTo) {
        const row = rt.store.chatRow(q.chatId)
        try { if (row) checkReply(rt, row, u.id, body.replyTo, rt.userLocale(u.id)) } catch { delete body.replyTo }
      }
      return sendAs({ auth, locale: rt.userLocale(u.id), window, fromQueue: true }, q.chatId, body)
    })
    /** where a queue change came from: the app that sends them later (as a send from it would) */
    const queuedFrom = (c: Context<AppEnv>, auth: AuthInfo) => {
      let windowId: string | null = null
      try { windowId = windowOf(c, rt.hub, auth) } catch { /* a window of another sign-in: none */ }
      return { sessionId: auth.session.id, clientKind: auth.session.client, windowId }
    }
    /** a waiting message's files: resolved now for its author (as a send resolves them), never the client's copy; in a
     * shared chat a computer file goes in as a team file of theirs, or is refused as a send is */
    const queuedFiles = async (a: ChatAccess, auth: AuthInfo, ids: string[], locale: Locale) => {
      const picked = await sharedUploads(ctx, a, auth.user.id, attachments(ctx, auth, a.row.id, ids, locale))
      if (a.shared && picked.some((x) => !sharedAttachment(a, x))) fail('conflict', tr('sharedChatUpload', locale), { params: { reason: 'shared_chat_upload' } })
      return picked
    }
    const queuedInput = async (a: ChatAccess, auth: AuthInfo, b: AddQueuedBodyT, locale: Locale) => ({
      id: b.id, content: b.content, attachments: await queuedFiles(a, auth, b.attachmentIds, locale),
      ...(b.lead ? { lead: b.lead } : {}), ...(b.provenance ? { provenance: b.provenance } : {}), ...(b.after ? { after: messageInChat(rt, a.row.id, b.after).id } : {}),
      ...(turnZone(b.timeZone) ? { timeZone: turnZone(b.timeZone) } : {}), ...(b.upload ? { upload: true, ...(b.createdAt ? { createdAt: b.createdAt } : {}) } : {}),
      // its quote (a message of this chat I see now, else 404) and its mentions (people who see the chat), as a send
      // checks them; checked again when it is sent
      ...(b.replyTo && checkReply(rt, a.row, auth.user.id, b.replyTo, locale) ? { replyTo: b.replyTo } : {}),
      ...((m) => (m.length ? { mentions: m } : {}))(validMentions(rt, a.row, auth.user.id, b.mentions)),
    })
    kit.handle(API.listQueued, ({ c, params, auth }) => rt.sendQueue.view(chatOf(rt, c, auth, params.id, 'view').row.id, auth.user.id))
    kit.handle(API.addQueued, async ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'continue')
      const input = await queuedInput(a, auth, body, c.get('locale'))
      // typed while my own answer runs and waits on a card of its call: typing instead is a no, as a send is (askerTyped)
      if (!body.upload && rt.activeTurnUser(a.row.id) === auth.user.id) rt.askerTyped(a.row.id, auth.user.id)
      return rt.sendQueue.add(a.row.id, auth.user.id, input, queuedFrom(c, auth))
    })
    kit.handle(API.editQueued, ({ c, params, body, auth }) => rt.sendQueue.edit(chatOf(rt, c, auth, params.id, 'continue').row.id, auth.user.id, params.itemId, body.content, c.get('locale')))
    kit.handle(API.removeQueued, ({ c, params, auth }) => rt.sendQueue.remove(chatOf(rt, c, auth, params.id, 'view').row.id, auth.user.id, params.itemId, c.get('locale')))
    kit.handle(API.sendQueuedNow, async ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'continue')
      const extra = body.extra ? await queuedInput(a, auth, body.extra, c.get('locale')) : null
      return rt.sendQueue.sendNow(a.row.id, auth.user.id, extra, queuedFrom(c, auth))
    })
    kit.handle(API.queueEditing, ({ c, params, body, auth }) => { rt.sendQueue.editing(chatOf(rt, c, auth, params.id, 'view').row.id, auth.user.id, body.itemId) })
    // only the person whose answer runs (only they may stop it)
    kit.handle(API.queueStopSends, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view')
      if (rt.activeTurnUser(a.row.id) === auth.user.id) rt.sendQueue.stopSends(a.row.id, auth.user.id)
    })

    // how many of my messages wait in a shared chat (chat/shared-waiting.ts); the others hear how many wait in all
    kit.handle(API.putChatWaiting, ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'continue')
      if (!a.shared) return
      waitingLimit(ctx, `${auth.user.id}:${a.row.id}`)
      // just after their own send: not taken (a refresh that left before it); 409 waiting_after_send, said again later
      if (body.count > 0 && rt.sharedWaiting.tooSoon(a.row.id, auth.user.id)) fail('conflict', undefined, { params: { reason: 'waiting_after_send', retryAfter: 4 } })
      // the others hear it only when someone starts or stops waiting (Chat.shared.waiting counts people)
      if (rt.sharedWaiting.declare(a.row.id, auth.user.id, body.count)) rt.publishChat(a.row.user_id, a.row.id, 'updated')
    })

    // a shared chat: only the person whose turn it is stops it
    kit.handle(API.stop, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view')
      const runner = rt.activeTurnUser(a.row.id)
      if (a.shared && runner && runner !== auth.user.id) fail('forbidden', tr('sharedChatRunnerOnly', c.get('locale')), { params: { reason: 'shared_chat_runner' } })
      const turnId = rt.stopChat(a.row.id)
      return { stopped: !!turnId, turnId }
    })

    // a shared chat: an answer to one's own question only
    kit.handle(API.regenerate, ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'continue')
      const chat = a.row
      guestAiOff(ctx, auth.user.id, c.get('locale'))
      const target = messageInChat(rt, chat.id, params.messageId)
      if (target.role !== 'assistant' || !target.parent_id) fail('validation', tr('notAssistantMessage', c.get('locale')))
      const question = messageInChat(rt, chat.id, target.parent_id!)
      if (question.role !== 'user') fail('validation', tr('notAssistantMessage', c.get('locale')))
      if (a.shared && question.author_id !== auth.user.id) fail('forbidden', tr('sharedChatOwnMessages', c.get('locale')), { params: { reason: 'shared_chat_own_messages' } })
      busy(a, c.get('locale'), auth.user.id)
      checkBudget(ctx, auth.user.id, c.get('locale'))
      const { engine, model, effort, substitutedFrom } = pickEngine(ctx, rt, auth, chat, body, c.get('locale'))
      return rt.createTurn({ chat, userId: auth.user.id, locale: rt.userLocale(auth.user.id), windowId: windowOf(c, rt.hub, auth), clientKind: auth.session.client, sessionId: auth.session.id, panelLink: auth.session.panel ?? null, engine, model, effort, substitutedFrom, timeZone: turnZone(body.timeZone), answerTo: question })
    })

    // a shared chat: one's own messages only
    kit.handle(API.editMessage, async ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'continue')
      const chat = a.row
      const again = rt.existingTurn(chat.id, body.clientMessageId, auth.user.id)
      if (again) return again
      guestAiOff(ctx, auth.user.id, c.get('locale'))
      const target = messageInChat(rt, chat.id, params.messageId)
      if (target.role !== 'user') fail('validation', tr('notUserMessage', c.get('locale')))
      if (a.shared && target.author_id !== auth.user.id) fail('forbidden', tr('sharedChatOwnMessages', c.get('locale')), { params: { reason: 'shared_chat_own_messages' } })
      busy(a, c.get('locale'), auth.user.id)
      const picked = await sharedUploads(ctx, a, auth.user.id, attachments(ctx, auth, chat.id, body.attachmentIds, c.get('locale')))
      if (a.shared && picked.some((x) => !sharedAttachment(a, x))) fail('conflict', tr('sharedChatUpload', c.get('locale')), { params: { reason: 'shared_chat_upload' } })
      checkBudget(ctx, auth.user.id, c.get('locale'))
      // as a send (QA TC-7286)
      const atts = a.kind === 'people' ? await attachCopies(ctx, chat, auth.user.id, picked, c.get('locale')) : picked
      if (atts !== picked) {
        try {
          const now = chatOf(rt, c, auth, params.id, 'continue')
          if (now.kind !== 'people' || now.row.people_shared_at !== chat.people_shared_at) fail('conflict', tr('chatShareBusy', c.get('locale')), { params: { reason: 'chat_busy' } })
          const again = rt.existingTurn(chat.id, body.clientMessageId, auth.user.id)
          if (again) { discardCopies(ctx, auth.user.id, picked, atts); return again }
          busy(now, c.get('locale'), auth.user.id)
        } catch (e) { discardCopies(ctx, auth.user.id, picked, atts); throw e }
      }
      const { engine, model, effort, substitutedFrom } = pickEngine(ctx, rt, auth, chat, body, c.get('locale'))
      // an Edit of a message that was not all typed (an answer to the AI's cards: their questions and labels; a request
      // the server wrote): the edited text starts as those words, so only what the person wrote that is not taken from
      // them is typed (chat/typed-text.ts; re-audit 2026-12-03b P2-5). An Edit of an ordinary message is all typed
      // another person's message (a fork or an unshared chat keeps it): none of it is the editor's typing
      const row = typedRowOf(ctx.db, target.id)
      const before = row && target.author_id !== auth.user.id ? { content: row.content, cid: null, answered: null, auto: 1 } : row
      const typed = before ? typedAfterEdit(before, body.content) ?? (true as const) : ''
      try {
        return rt.createTurn({ chat, userId: auth.user.id, locale: rt.userLocale(auth.user.id), windowId: windowOf(c, rt.hub, auth), clientKind: auth.session.client, sessionId: auth.session.id, panelLink: auth.session.panel ?? null, engine, model, effort, substitutedFrom, timeZone: turnZone(body.timeZone),
          user: { parentId: target.parent_id, content: body.content, attachments: atts, clientMessageId: body.clientMessageId }, typed })
      } catch (e) {
        discardCopies(ctx, auth.user.id, picked, atts)
        if (isClientIdClash(e)) { const r = rt.existingTurn(chat.id, body.clientMessageId, auth.user.id); if (r) return r }
        throw e
      }
    })

    kit.handle(API.selectBranch, ({ c, params, body, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'continue')
      const chat = a.row
      messageInChat(rt, chat.id, body.messageId)
      // not while an answer runs or waits (anyone's, in a shared chat): the live answer would drop off the branch on
      // screen and the next message would continue from the other one
      branchBusy(a, c.get('locale'))
      const leaf = rt.store.newestLeafUnder(chat.id, body.messageId)
      ctx.db.query('UPDATE chats SET active_leaf_id = ? WHERE id = ?').run(leaf, chat.id)
      return messagesPage(rt, { ...chat, active_leaf_id: leaf }, undefined, 50, auth.user.id, c.get('locale'))
    })

    // ---------------- cards (ask_user, browser site, connect_service) ----------------
    // a shared chat: the cards are the runner's only (the others see "waiting for ○○'s yes", Chat.shared.answering)
    kit.handle(API.listTurnRequests, ({ c, params, auth }) => {
      const a = chatOf(rt, c, auth, params.id, 'view')
      const chat = a.row
      // the AI's questions that wait after their answer ended (chat/open-questions.ts): the caller's own only
      const later = openQuestionsOf(ctx.db, chat.id, auth.user.id, windowOf(c, rt.hub, auth))
      if (a.shared && rt.activeTurnUser(chat.id) !== auth.user.id) return { items: later }
      const turnId = rt.activeTurn(chat.id)
      const exec = turnId ? rt.execFor(turnId) : undefined
      return { items: [...(exec ? exec.cardsFor(windowOf(c, rt.hub, auth)) : []), ...later] }
    })

    /**
     * The answer of an AI question that waited after its answer ended (chat/open-questions.ts). With other questions of
     * that answer still open it is kept; with the last one the chat's next turn starts from the asking answer, its user
     * message the answers (Claude resumes its session there). The chat must still take a message from the caller now
     * (access, no other answer running, the budget): else the card stays open and the error says why.
     */
    const answerLater = (c: Context<AppEnv>, auth: AuthInfo, turnId: string, requestId: string, q: NonNullable<ReturnType<typeof openQuestion>>, raw: unknown, from: { prefill?: string; notTyped?: true } = {}) => {
      const locale = c.get('locale')
      const a = chatOf(rt, c, auth, q.chatId, 'continue')
      messageInChat(rt, a.row.id, q.messageId)
      // the answer that asked is still ending (its last words): the runtime starts the next turn once it has ended
      // (ChatRuntime.startAnsweredTurns); any other answer running in the chat holds the card open
      const asking = rt.activeTurn(a.row.id) === turnId
      if (!asking) { busy(a, locale, auth.user.id); nextCheck(rt, a, locale, auth.user.id) }
      checkBudget(ctx, auth.user.id, locale)
      // a safety card: its own buttons only, as before (its call runs again with this answer); an option named by its
      // button's words counts as that option (chat/card-answer.ts)
      const matched = cardAnswer(q.request, raw)
      if (!matched.ok) fail('validation', notOption(matched.options, locale))
      const value = matched.ok ? matched.value : null
      // where its words came from goes with the answer now, per question (chat/open-questions.ts recordAnswer)
      const r = recordAnswer(ctx.db, requestId, value, from)
      if (r.state === 'closed') fail('conflict', tr('requestClosed', locale))
      // (the other waiting cards an "Always allow" answered with it close too: chat/open-questions.ts alwaysAlso)
      if (r.state === 'waiting') { for (const id of [requestId, ...r.also]) rt.hub.publish(auth.user.id, { type: 'turn.request.closed', data: { turnId: turnOfQuestion(ctx.db, id) ?? turnId, requestId: id, reason: 'answered' } }); return }
      // the answer that asked is still ending: kept in the database, the card closes when the next turn starts
      // (ChatRuntime.startAnsweredTurns: at that answer's end, a quarantined slot's release, or after a restart)
      if (asking) return
      const ready = r as Extract<typeof r, { state: 'ready' }>
      try {
        const { engine, model, effort, substitutedFrom } = pickEngine(ctx, rt, auth, a.row, {}, locale)
        const hidden = labelsHidden(ctx.db, a.shared, q.messageId)
        // a browser site's call runs again in the window whose browser it was for
        rt.createTurn({ chat: a.row, userId: auth.user.id, sessionId: auth.session.id, locale: rt.userLocale(auth.user.id), // the waiting questions' window only when this sign-in owns it (another sign-in's window is never steered from
        // here: docs/decisions/20261201-window-session-binding.md), else the request's own window
        windowId: ready.window && rt.hub.ownsWindow(auth.user.id, ready.window, auth.session.id) ? ready.window : windowOf(c, rt.hub, auth), clientKind: auth.session.client, engine, model, effort, substitutedFrom,
          // from the chat's newest answer: a waiting call's card stays open while the chat goes on (the person wrote
          // instead of pressing), and a late press continues the conversation there, never as a branch from the asking
          // answer (docs/decisions/20261122-late-card-answer-resumes.md); with nothing after it, that is the asking answer
          user: { parentId: (chat) => pressParent(ctx.db, chat.active_leaf_id, q.messageId), content: answerWords(ready.answers, ready.requests, rt.userLocale(auth.user.id), hidden), attachments: [], clientMessageId: `answer-${requestId}` },
          answered: answersToSave(ready.answers, ready.requests, rt.userLocale(auth.user.id), hidden) })
      } catch (e) { ready.undo(); throw e }
    }

    /** the caller's own turn (another person's and a missing one are both not_found) */
    const ownTurn = (id: string, auth: AuthInfo) => {
      const t = ctx.db.query('SELECT user_id FROM turns WHERE id = ?').get(id) as { user_id: string } | null
      if (!t || t.user_id !== auth.user.id) fail('not_found')
      return rt.execFor(id)
    }

    kit.handle(API.answerTurn, ({ c, params, body, auth }) => {
      // a browser profile's side panel (chrome/panel.ts) answers only the cards it shows: ask_user and the browser site
      // card; every other card (a dev-environment site, a connection, anything newer) is answered in the app
      if (auth.session.panel && (body.kind !== 'ask_user' && body.kind !== 'browser_site')) fail('forbidden')
      const exec = ownTurn(params.id, auth)
      if (auth.session.panel && exec?.openRequest(body.requestId) && exec.openRequest(body.requestId)!.kind !== body.kind) fail('forbidden')
      // a connect_service card is finished only through /connect: what comes here reaches the AI
      if (exec?.openRequest(body.requestId)?.kind === 'connect_service') fail('conflict', tr('requestClosed', c.get('locale')))
      const value = body.kind === 'ask_user' ? body.answer : body.decision
      // the AI's question that waits after its answer ended: the answer starts the chat's next turn
      // (or a safety card that waits the same way, its call kept: chat/open-questions.ts)
      const later = !exec?.openRequest(body.requestId) ? openQuestion(ctx.db, params.id, body.requestId, auth.user.id) : null
      if (later && later.request.kind !== body.kind) fail('conflict', tr('requestClosed', c.get('locale')))
      // a card for one desktop window (a browser site) is answered from that window only, as when it waited in its call
      if (later?.window && windowOf(c, rt.hub, auth) !== later.window) fail('conflict', tr('requestClosed', c.get('locale')))
      // (an answer that starts the next turn: refused before it is stored while a guest's AI is off, as a send is)
      if (later) guestAiOff(ctx, auth.user.id, c.get('locale'))
      if (later) return answerLater(c, auth, params.id, body.requestId, later, value, body.kind === 'ask_user' ? { ...(body.prefill !== undefined ? { prefill: body.prefill } : {}), ...(body.notTyped ? { notTyped: true as const } : {}) } : {})
      const open = exec?.openRequest(body.requestId)
      const done = exec ? exec.answer(body.requestId, body.kind, value) : 'closed'
      if (done === 'closed') fail('conflict', tr('requestClosed', c.get('locale')))
      if (done === 'not_an_option') fail('validation', notOption(open?.kind === 'ask_user' ? (open.options ?? []).map((o) => o.label) : [], c.get('locale')))
    })

    // a card's long text (chat/card-fold.ts): the turn's own person, while the card is open
    kit.handle(API.turnRequestDetail, ({ params, auth }) => {
      const exec = ownTurn(params.id, auth)
      const i = /^\d{1,2}$/.test(params.index) ? Number(params.index) : -1
      const text = exec && i >= 0 ? exec.cardDetailText(params.requestId, i) : null
      // no such open card or folded detail: the same answer as another person's turn
      if (text === null) fail('not_found')
      return { text: text! }
    })

    // a connect_service card (chat/connect-service.ts): the key arrives sealed for 'integration.secret' and goes into the
    // connection's store only; the AI learns the outcome
    kit.handle(API.connectTurn, ({ c, params, body, auth }) => finishCard(ctx, ownTurn(params.id, auth), auth, body, c.get('locale')))

    // ---------------- projects ----------------
    kit.handle(API.listProjects, ({ query, auth }) => {
      const p = principal(ctx, auth)
      // without `manage`: the projects the caller reads (pickers, older apps); with it, also those they only manage, and
      // for the owner and admins a folder in projects/ that no project uses becomes one first (chat/members-only-once.ts)
      const manage = !!query.manage
      if (manage && isAdmin(p)) { try { adoptLeftoverFolders(ctx, p.id) } catch (e) { ctx.log.warn('leftover project folders not adopted', { err: e }) } }
      const rows = ctx.db.query(`SELECT ${PROJECT_COLS} FROM projects ORDER BY name COLLATE NOCASE, id`).all() as Parameters<typeof rt.store.toProject>[0][]
      const aud = new Audiences(ctx.db, ctx.files)
      const creators = new Map<string, Principal | null>()
      // with `manage`, also the team projects in the trash the caller is a member of: their cards stay, "In trash"
      return { items: rows.filter((r) => canSeeProject(ctx.files, p, r) || (manage && (mayManage(ctx, p, r) || memberWhileTrashed(ctx.db, ctx.files, r, p.id)))).map((r) => projectOut(r, p, mayEdit(ctx, p, r), auth.user.id, creators, aud)) }
    })

    // the owner's or an admin's card for team projects from before the update (chat/old-projects.ts; Admin › Home)
    kit.handle(API.getProjectsUpdateNotice, ({ auth }) => ({ items: updateNoticeProjects(ctx, principal(ctx, auth)).map((r) => ({ id: r.id, name: r.name })) }))
    kit.handle(API.joinProjectsUpdateNotice, ({ c, auth }) => joinUpdateNoticeProjects(ctx, { id: auth.user.id, name: auth.user.name }, c.get('locale')))
    kit.handle(API.dismissProjectsUpdateNotice, ({ auth }) => { dismissUpdateNotice(ctx, auth.user.id) })

    kit.handle(API.createProject, ({ c, body, auth }) => {
      const locale = c.get('locale')
      const p = principal(ctx, auth)
      const db = ctx.db
      const id = newId()
      const root = ctx.files.fx.root
      // one project per folder, checked in the transaction that writes the row (docs/DECISIONS.md "Projects: a folder
      // with instructions"). The creator wrote this first version of the instructions: the turns of anyone else count
      // them as outside content (chat/runtime.ts projectTaints).
      const seen = (f: string) => canRead(ctx.files, p, f)
      // folder_made: the server made this team project's folder (its creator's to change who sees it; migration 280)
      const insert = (folder: string, made = false) => {
        assertFolderFree(db, ctx.files.fx.caseInsensitive, folder, locale, { mayName: seen })
        db.query('INSERT INTO projects (id, name, folder_path, instructions, created_by, created_at, instructions_author, instructions_authored, folder_made) VALUES (?,?,?,?,?,?,?,?,?)')
          .run(id, body.name, folder, body.instructions, auth.user.id, new Date().toISOString(), auth.user.id, body.instructions, made ? 1 : 0)
      }
      let slug = body.slug?.normalize('NFC')
      if (slug !== undefined && (slug.includes('/') || badSegment(slug))) fail('validation', undefined, { fields: { 'body.slug': 'not a valid folder name' } })
      // where a project may live (docs/DECISIONS.md "Projects live only in projects/"): a folderPath names the new
      // folder's place and name, nothing else; an existing team folder, shared/, groups/ or the root never becomes one
      const typed = body.folderPath === undefined ? null : body.folderPath.normalize('NFC').split('/')
      const place = (ok: boolean) => { if (!ok) fail('validation', tr('projectLocation', locale), { fields: { 'body.folderPath': 'project_location' }, params: { reason: 'project_location' } }) }

      // personal: users/<me>/projects/<name>/, the caller's alone (no folders row under users/: rules are not read
      // there, and admins would see the folder's name in the folder list)
      if (body.scope === 'personal') {
        if (body.participants.length) fail('validation', tr('projectLocation', locale), { fields: { 'body.participants': 'a personal project has no participants' }, params: { reason: 'project_location' } })
        if (typed) place(typed.length === 4 && typed[0] === 'users' && typed[1] === p.id && typed[2]!.toLowerCase() === 'projects' && !badSegment(typed[3]!))
        const parent = ensureProjectFolderEx(ctx.files, p, `users/${p.id}/projects`, locale)
        const want = typed ? `${parent.path}/${typed[3]}` : `${parent.path}/${projectFolderName(path.join(root, ...parent.path.split('/')), parent.path, projectPaths(db), slug ?? body.name, id)}`
        const f = ensureProjectFolderEx(ctx.files, p, want, locale)
        const segs = f.path.split('/')
        if (segs.length !== 4 || segs[0] !== 'users' || segs[1] !== p.id || segs[2] !== 'projects') { removeMade(ctx.files.fx.root, parent.createdTop ?? f.createdTop); place(false) }
        try { db.transaction(() => { insert(f.path); audit(db, { actor: auth.user.id, action: 'project.create', target: id, detail: null }) })() } catch (e) { removeMade(ctx.files.fx.root, parent.createdTop ?? f.createdTop); throw e }
        return projectOut(rt.store.projectRow(id)!, p, true, auth.user.id)
      }

      // team: always a new folder projects/<name>, made by the server (members have no write on projects/), with its
      // rules: each participant and the creator write, everyone else none
      assertMayCreateTeamProject(db, p, locale)
      if (typed) { place(typed.length === 2 && typed[0] === 'projects' && !badSegment(typed[1]!)); slug ??= typed[1] }
      const participants = checkParticipants(db, p, body.participants, locale)
      const rules = newProjectRules(participants, p.id)
      validateRules(db, rules, locale, 'body.participants')
      const before = captureState(db)
      const made = makeProjectFolder(ctx, { id, name: slug ?? body.name, locale })
      try {
        db.transaction(() => {
          // the project row first: a guest among its people takes it as their project in the rules' write
          // (auth/guests.ts claimGuestProject finds the project by its folder)
          insert(made.path, true)
          const row = ensureFolderRow(db, made.path)
          writeFolderAccess(db, row.id, { rules, limited: true }, auth.user.id)
          audit(db, { actor: auth.user.id, action: 'project.create', target: id, detail: { name: body.name, folderPath: made.path, rules } })
        })()
      } catch (e) { unmakeProjectFolder(ctx, made); throw e }
      // a team project shares its new chats from the start (docs/DECISIONS.md "Team project chats shared by default"):
      // the column for a rollback build, audited
      markTeamShares(db, auth.user.id, 'created', [id])
      afterAccessChange(ctx, before, { actor: auth.user.id, target: made.path, created: [made.path] })
      return projectOut(rt.store.projectRow(id)!, p, true, auth.user.id)
    })

    // "Make it a project" on a conversation (rooms/make-project.ts; shared/src/api/rooms.ts): what the confirm shows, and
    // the conversion itself, answered with the new project and the room as the caller sees them. Anyone not in the room
    // (admins outside included): 404; guests: 403 (the guest gate, http/route.ts); not a group chat, archived or a project room already: 409 not_convertible
    kit.handle(API.makeProjectInfo, ({ c, params, query, auth }) => {
      c.header('Cache-Control', 'no-store')
      // asked again as the name is typed: the dry run's limit per person (QA TC-1408's rule), a burst beyond it 429
      previewLimit(ctx, auth.user.id)
      return makeProjectInfo(ctx, principal(ctx, auth), params.id, query.name, c.get('locale'))
    })
    kit.handle(API.makeProject, ({ c, params, body, auth }) => {
      const p = principal(ctx, auth)
      const { projectId } = makeProject(ctx, p, params.id, body, c.get('locale'))
      return { project: projectOut(rt.store.projectRow(projectId)!, p, true, auth.user.id), room: roomsOf(ctx).get(auth.user.id, params.id) }
    })

    // the dry run of who would see a project (chat/project-access.ts): a new one (whoever may make team projects), or a
    // change of an existing one's participants (its creator or an admin)
    kit.handle(API.previewProjectAccess, ({ c, body, auth }) => {
      const locale = c.get('locale')
      // a light limit per person (QA TC-1408): the dialog asks again on every pick, the widening count walks the
      // project's shared answers; a burst beyond it is 429 (the dialog keeps its last count)
      previewLimit(ctx, auth.user.id)
      const p = principal(ctx, auth)
      if (!body.projectId) {
        assertMayCreateTeamProject(ctx.db, p, locale)
        return previewAccess(ctx, p, body, null, locale)
      }
      const r = projectFor(p, body.projectId, true)
      if (!mayManage(ctx, p, r)) fail('forbidden', tr('projectPeopleCreatorOnly', locale))
      return previewAccess(ctx, p, body, r, locale)
    })

    // the widening list (chat/widening.ts): the answers of a project's shared chats the people the Members dialog would add
    // start seeing although they miss a place one used. Whoever may change its members; another viewer of it 403, anyone
    // else 404. The first page takes a room-send token (no free probe of who may read what, as the share check); next
    // pages carry a cursor signed over the target, the participants, the people who gain it and the position
    kit.handle(API.wideningAnswers, async ({ c, body, auth }) => {
      const locale = c.get('locale')
      const p = principal(ctx, auth)
      // one chat's (the Share dialog, chat/people-share.ts chatWidening): its creator only; anyone else who sees it 403,
      // everyone else the 404 of a missing chat. A cursor is signed over who asked, the chat, the picks, the people they
      // bring and the position, as for a project
      if (body.target.kind === 'chat') {
        const a = chatOf(rt, c, auth, body.target.chatId, 'view')
        if (!a.creator || a.kind === 'project') fail('forbidden', tr('wideningNotAllowed', locale), { params: { reason: 'widening_not_allowed' } })
        // the picks checked as a save checks them: no probe of who is active or of other people's groups
        checkWideningAdd(ctx, p, a.row, body.add, locale)
        const gained = resolveSubjects(ctx.db, body.add.map((x) => ({ type: x.subjectType, id: x.subjectId })))
        const cstate = (at: number) => ({ kind: 'widening', caller: auth.user.id, target: body.target, add: body.add.map((x) => `${x.subjectType}:${x.subjectId}`).sort(), gained, at })
        let before: number | null = null
        if (body.cursor) {
          const cur = decodeCursor(body.cursor, ['r', 'm'])
          const at = Number(cur?.r)
          if (!cur || !Number.isSafeInteger(at) || confirmMac(ctx, cstate(at)) !== cur.m) fail('conflict', tr('wideningChanged', locale), { params: { reason: 'changed' } })
          before = at
        }
        // every page from the room-send budget (429), as for a project
        roomsOf(ctx).takeSendToken(auth.user.id)
        const res = await chatWidening(ctx, p, a.row, body.add, { before, limit: body.limit ?? WIDENING_PAGE }, locale)
        return { total: res.total, totalCapped: res.totalCapped, items: res.items, nextCursor: res.nextRowid === null ? null : encodeCursor({ r: String(res.nextRowid), m: confirmMac(ctx, cstate(res.nextRowid)) }) }
      }
      const r = projectFor(p, body.target.projectId, true)
      if (!mayManage(ctx, p, r)) fail('forbidden', tr('wideningNotAllowed', locale), { params: { reason: 'widening_not_allowed' } })
      const plan = planAccess(ctx, p, r, body.add, locale)
      // the cursor is signed over who asked too: another person's cursor is "changed"
      const state = (at: number) => ({ kind: 'widening', caller: auth.user.id, target: body.target, add: body.add.map((x) => `${x.subjectType}:${x.subjectId}`).sort(), gained: plan.gained, at })
      let before: number | null = null
      if (body.cursor) {
        const cur = decodeCursor(body.cursor, ['r', 'm'])
        const at = Number(cur?.r)
        if (!cur || !Number.isSafeInteger(at) || confirmMac(ctx, state(at)) !== cur.m) fail('conflict', tr('wideningChanged', locale), { params: { reason: 'changed' } })
        before = at
      }
      // every page from the room-send budget (429): who may read what is no free probe
      roomsOf(ctx).takeSendToken(auth.user.id)
      const res = projectWidening(ctx, p, r, body.add, plan, { before, limit: body.limit ?? WIDENING_PAGE }, locale)
      return { total: res.total, totalCapped: res.totalCapped, items: res.items, nextCursor: res.nextRowid === null ? null : encodeCursor({ r: String(res.nextRowid), m: confirmMac(ctx, state(res.nextRowid)) }) }
    })

    // who sees a team project, for its edit screen (its creator and admins)
    kit.handle(API.getProjectAccess, ({ c, params, auth }) => {
      const p = principal(ctx, auth)
      const r = projectFor(p, params.id, true)
      if (!mayManage(ctx, p, r)) fail('forbidden', tr('projectCreatorOnly', c.get('locale')))
      if (isPersonalPath(r.folder_path)) fail('conflict', tr('sharedProjectPersonal', c.get('locale')), { params: { reason: 'project_personal' } })
      return projectAccess(ctx, r, p)
    })

    // who is in a team project, each person once with their photo (its page's faces, the members dialog): its members,
    // and whoever manages it (the owner, admins, its creator); the groups it was shared with only for the latter.
    // Anyone else: 404, as for no project (projectFor). Only a project in projects/: one made before elsewhere is seen
    // by the owner and admins by their role, and its list would tell a member who they are
    kit.handle(API.getProjectPeople, ({ c, params, auth }) => {
      const locale = c.get('locale')
      const p = principal(ctx, auth)
      const r = projectFor(p, params.id, true)
      if (isPersonalPath(r.folder_path)) fail('conflict', tr('sharedProjectPersonal', locale), { params: { reason: 'project_personal' } })
      if (!isProjectsFolder(r.folder_path)) fail('conflict', tr('projectPeopleLegacy', locale), { params: { reason: 'project_legacy' } })
      // the groups: as GET …/access gives its participants (the owner and admins; its creator only while the folder is
      // theirs to change: an older project on an admin's folder keeps the admin's rules from them)
      const groups = p.role === 'owner' || p.role === 'admin' || (mayManage(ctx, p, r) && accessEditable(r, ctx.files, p))
      return projectPeople(ctx, r, { manage: groups })
    })

    // change who sees it: the project folder's rules, saved as Admin › Folder permissions saves them
    kit.handle(API.putProjectParticipants, ({ c, params, body, auth }) => {
      const p = principal(ctx, auth)
      const r = projectFor(p, params.id, true)
      if (!mayManage(ctx, p, r)) fail('forbidden', tr('projectPeopleCreatorOnly', c.get('locale')))
      return saveParticipants(ctx, r, p, { id: auth.user.id, name: auth.user.name }, body, c.get('locale'))
    })

    // leave a team project (chat/project-leave.ts): a member, else 404 as for no project
    kit.handle(API.leaveProject, ({ c, params, auth }) => {
      const p = principal(ctx, auth)
      return leaveProject(ctx, projectFor(p, params.id, false), p, c.get('locale'))
    })

    kit.handle(API.getProject, ({ c, params, query, auth }) => {
      const p = principal(ctx, auth)
      const r = projectFor(p, params.id, !!query.manage, { trashed: true, locale: c.get('locale') })
      return projectOut(r, p, mayEdit(ctx, p, r), auth.user.id)
    })

    // a team project whose folder is in the trash comes back with it: the owner or an admin (they manage it without
    // reading it; docs/DECISIONS.md "Project contents only for members"), or its creator while they are one of its
    // members (docs/DECISIONS.md "A team project in the trash: its members keep its card", QA TC-1062). Its folder's
    // rules come back with the folder.
    kit.handle(API.restoreProject, ({ c, params, auth }) => {
      const locale = c.get('locale')
      const p = principal(ctx, auth)
      const r = projectFor(p, params.id, true, { trashed: true })
      if (!isTeamProject(r) || !(isManager(p) || (r.created_by === p.id && (r.trashed_with === null || mayRestoreProject(p, r))))) fail('forbidden', tr('projectCreatorOnly', locale))
      const t = r.trashed_with ? ctx.db.query('SELECT id FROM trash_items WHERE id = ? AND restored_at IS NULL').get(r.trashed_with) as { id: string } | null : null
      if (!t) fail('conflict', tr('projectRestoreGone', locale), { params: { reason: 'project_folder_purged' } })
      // its creator restores it as Files › Trash lets them (team-files/service.ts trashVisible: their own project's folder)
      // (audited as project.restore by the restore itself, as from Files › Trash)
      mapErrors(locale, () => componentC(ctx).files.restoreTrash(auth.user.id, t!.id, isManager(p) ? { manager: true } : {}), 'params.id')
      const after = rt.store.projectRow(r.id)!
      return projectOut(after, p, mayEdit(ctx, p, after), auth.user.id)
    })

    kit.handle(API.updateProject, ({ c, params, body, auth }) => {
      const locale = c.get('locale')
      const p = principal(ctx, auth)
      const r = projectFor(p, params.id, true)
      // docs/DECISIONS.md "Project contents only for members": a new name is management (the owner and admins, also
      // without reading it); its instructions and chat sharing are its contents (members who may edit it); its folder
      // (an admin, for a project whose folder is in the trash or gone) only by an admin who reads what it held, judged
      // by its folder's own rules as if it were back (a member of it): else an admin who is not one would get its
      // instructions and shared chats by pointing it at a folder they hold (security review M4)
      const onDisk = (rel: string) => { try { return fs.lstatSync(path.join(ctx.files.fx.root, ...rel.split('/'))).isDirectory() } catch { return false } }
      const nameOnly = body.instructions === undefined && body.shareChats === undefined && body.folderPath === undefined
      const repointAsked = body.folderPath !== undefined && (body.folderPath !== r.folder_path || r.trashed_with !== null)
      if (nameOnly) {
        if (!mayManage(ctx, p, r)) fail('forbidden', tr('projectCreatorOnly', locale))
      } else if (repointAsked) {
        if (!isManager(p)) fail('forbidden', tr('projectFolderAdminOnly', locale), isAdmin(p) ? { params: { reason: 'step_up_required' } } : undefined)
        if (!accountSeesProject(ctx.db, rulesInPlace(ctx.db, ctx.files, r), r, p.id)) fail('forbidden', tr('projectRepointMember', locale), { params: { reason: 'project_not_member' } })
      } else {
        // (in the trash: said as such; someone who manages it without being a member: that members change what is in it)
        if (r.trashed_with !== null) fail('conflict', tr('projectInTrashEdit', locale), { params: { reason: 'project_in_trash' } })
        if (!canSeeProject(ctx.files, p, r)) fail('forbidden', tr('projectMembersOnlyEdit', locale), { params: { reason: 'project_members_only' } })
        if (!canWrite(ctx.files, p, r.folder_path)) fail('forbidden', tr('projectFolderNoWrite', locale))
        if (!mayEdit(ctx, p, r)) fail('forbidden', tr('projectCreatorOnly', locale))
      }
      // sharing its chats (docs/DECISIONS.md "Shared project chats", "Team project chats shared by default"): a team
      // project always shares its new chats (each may start "Only me"), so the switch is gone; the field stays so older
      // apps parse. Off is refused; on is what it is already (the migration and every way a team project is made set
      // it), else the old rules: team projects only, not while safe operations are on or its folder is in the trash
      if (body.shareChats === false && projectCanShare(r!)) fail('conflict', tr('shareChatsAlways', locale), { fields: { 'body.shareChats': 'share_chats_always' }, params: { reason: 'share_chats_always' } })
      const shareTo = body.shareChats === undefined || (body.shareChats ? 1 : 0) === r!.share_chats ? null : body.shareChats
      if (shareTo !== null) {
        if (!projectCanShare(r!)) fail('conflict', tr('sharedProjectPersonal', locale), { fields: { 'body.shareChats': 'project_personal' }, params: { reason: 'project_personal' } })
        if (shareTo && safeOpsEnabled()) fail('conflict', tr('sharedProjectSafeOps', locale), { fields: { 'body.shareChats': 'safe_ops' }, params: { reason: 'safe_ops' } })
        if (shareTo && r!.trashed_with !== null) fail('conflict', tr('projectInTrash', locale), { fields: { 'body.shareChats': 'project_in_trash' }, params: { reason: 'project_in_trash' } })
      }
      let folder = r!.folder_path
      // a project whose folder is in the trash (or was purged from there), or is gone from disk, gets a folder again only
      // this way: an admin points it at an existing projects/<name> (also the one now at its old path). Nothing is made
      // for it: a folder made here would have no rules of its own and open the project to whoever reads the folder above
      // (review round 4). Any other project keeps its folder (docs/DECISIONS.md "Projects live only in projects/")
      const repoint = body.folderPath !== undefined && (body.folderPath !== r!.folder_path || r!.trashed_with !== null)
      if (repoint && body.folderPath !== undefined) {
        if (!isManager(p)) fail('forbidden', tr('projectFolderAdminOnly', locale), isAdmin(p) ? { params: { reason: 'step_up_required' } } : undefined)
        const detached = r!.trashed_with !== null || !onDisk(r!.folder_path)
        if (!detached) fail('conflict', tr('projectRepointPlace', locale), { fields: { 'body.folderPath': 'project_location' }, params: { reason: 'project_location' } })
        const look = lookupFolder(ctx.files, p, body.folderPath, locale)
        if (!isProjectsFolder(look.path)) fail('validation', tr('projectRepointPlace', locale), { fields: { 'body.folderPath': 'project_location' }, params: { reason: 'project_location' } })
        if (!look.exists) fail('conflict', tr('projectFolderMissing', locale), { fields: { 'body.folderPath': 'project_folder_missing' }, params: { reason: 'project_folder_missing' } })
        folder = look.path
      }
      // one project per folder, before anything about the folder is read (again in the transaction below)
      if (repoint) assertFolderFree(ctx.db, ctx.files.fx.caseInsensitive, folder, locale, { except: r!.id, mayName: (f) => canRead(ctx.files, p, f) })
      // pointed at a projects/<name> that holds skills: they switch on in this project's chats (asked first: skills/switch-on.ts)
      const skillsOn = repoint ? skillsUnder(ctx.files.fx.root, folder) : null
      askSkillsOn(skillsOn?.names ?? [], body.skillsOk, locale)
      // the form's base is not what the project has now: someone else saved in between. Nothing is saved; the latest
      // comes back so the form shows it beside the person's own text (QA TC-1013). No base: an older client, saved.
      // Its instructions only for someone who reads them (a manager who is not a member renames it: never a way to
      // learn or test them)
      const reads = canSeeProject(ctx.files, p, r!)
      if (body.base && ((body.base.name !== undefined && body.base.name !== r!.name) || (reads && body.base.instructions !== undefined && body.base.instructions !== r!.instructions)))
        fail('conflict', tr('projectChangedMeanwhile', locale), { params: { reason: 'project_changed', name: r!.name, ...(reads ? { instructions: r!.instructions } : {}) } })
      const next = { name: body.name ?? r!.name, instructions: body.instructions ?? r!.instructions }
      // who wrote the instructions: one person only while every saved version is theirs (and the text is still what
      // they saved: a build without these columns may have changed it); otherwise nobody (chat/runtime.ts projectTaints)
      const sole = r!.instructions_author === auth.user.id && r!.instructions_authored === r!.instructions
      const author = next.instructions === r!.instructions ? { by: r!.instructions_author, text: r!.instructions_authored } : sole ? { by: auth.user.id, text: next.instructions } : { by: null, text: null }
      // a project's folder in projects/ is always limited (docs/DECISIONS.md "Folder access adds up like Google Drive
      // (P2)", invariant 5): pointed at one that is not, it is limited in the same transaction (it only narrows)
      const limitsFolder = repoint && isProjectsFolder(folder) && !(ctx.db.query('SELECT 1 FROM folders WHERE path = ? AND limited = 1').get(folder))
      const accessBefore = limitsFolder ? captureState(ctx.db) : null
      const save = ctx.db.transaction(() => {
        if (limitsFolder) { const row = ensureFolderRow(ctx.db, folder); writeFolderAccess(ctx.db, row.id, { rules: rulesOf(ctx.db, row.id).filter((x) => x.access !== 'none'), limited: true }, auth.user.id) }
        // one project per folder (the folder was checked for write above; an admin can read every team folder)
        if (repoint) assertFolderFree(ctx.db, ctx.files.fx.caseInsensitive, folder, locale, { except: r!.id, mayName: (f) => canRead(ctx.files, p, f) })
        // pointed at an existing folder, the project's folder is no longer one the server made for it (its rules are
        // whatever that folder has: the admins' to change)
        ctx.db.query('UPDATE projects SET name = ?, folder_path = ?, instructions = ?, instructions_author = ?, instructions_authored = ?, trashed_with = ?, folder_made = ? WHERE id = ?')
          .run(next.name, folder, next.instructions, author.by, author.text, repoint ? null : r!.trashed_with, repoint ? 0 : r!.folder_made ?? 0, r!.id)
        if (shareTo !== null) {
          ctx.db.query('UPDATE projects SET share_chats = ? WHERE id = ?').run(shareTo ? 1 : 0, r!.id)
          audit(ctx.db, { actor: auth.user.id, action: 'project.share_chats', target: r!.id, detail: { on: shareTo } })
        }
        // the old folder stops being a project folder: its rule-less marker row goes (else it stays admin-only for good).
        // Not for a project whose folder is in the trash: its marker went there with the folder, and the old path may be
        // another folder's now, whose own rule-less row (an admin's "follow the folder above") must stay.
        if (folder !== r!.folder_path && r!.trashed_with === null) dropProjectMarker(ctx.db, r!.folder_path)
        // a personal project's content stays out of the audit log (admins read it; they cannot read users/<id>/)
        const personal = isPersonalPath(r!.folder_path) && isPersonalPath(folder)
        const changed = { name: next.name !== r!.name, instructions: next.instructions !== r!.instructions, folder: folder !== r!.folder_path }
        if (changed.name || changed.instructions || changed.folder) {
          audit(ctx.db, {
            actor: auth.user.id, action: 'project.update', target: r!.id,
            detail: personal ? { changed } : {
              changed,
              ...(changed.name ? { name: { before: r!.name, after: next.name } } : {}),
              ...(changed.instructions ? { instructions: { before: r!.instructions, after: next.instructions } } : {}),
              ...(changed.folder ? { folderPath: { before: r!.folder_path, after: folder } } : {}),
            },
          })
        }
      })
      save()
      if (accessBefore) afterAccessChange(ctx, accessBefore, { actor: auth.user.id, target: folder, via: 'project' })
      // pointed at a team folder (an admin, for a detached project, also a personal one's): it shares its new chats
      if (repoint) markTeamShares(ctx.db, auth.user.id, 'repointed', [r!.id])
      if (skillsOn?.names.length) recordSkillsOn(ctx.db, auth.user.id, folder, skillsOn.paths, { id: r!.id, name: next.name }, 'project_folder')
      const after = rt.store.projectRow(r!.id)!
      if (after.instructions !== r!.instructions) notifyInstructionsChanged(ctx, after, auth.user)
      // its linked channel shows its name and folder (rooms/project-link.ts): its members get the room again
      if (after.name !== r!.name || after.folder_path !== r!.folder_path || after.trashed_with !== r!.trashed_with) roomsOf(ctx).projectsChanged([r!.id])
      // a project in the trash that an admin pointed at a folder is back as a restore brings it back: its paused tasks
      // and shared chats (chat/project-restore.ts; QA TC-1014, TC-1015). Since when: its folder's trash item, or (purged
      // since) the project's own trash record
      if (repoint && r!.trashed_with !== null) {
        const since = (ctx.db.query('SELECT deleted_at AS at FROM trash_items WHERE id = ?').get(r!.trashed_with) as { at: string } | null)?.at
          ?? (ctx.db.query("SELECT at FROM audit_log WHERE action = 'project.trash' AND target = ? ORDER BY id DESC LIMIT 1").get(r!.id) as { at: string } | null)?.at
        projectsRestored(ctx, [r!.id], { by: auth.user.id, trashedAt: since ?? null })
      }
      return projectOut(after, p, mayEdit(ctx, p, after), auth.user.id)
    })

    // a personal project becomes a team project: a new projects/<name> with the participants chosen (as createProject
    // makes one), and the personal folder moved onto it in one step (docs/DECISIONS.md "Making a project"): the files
    // move, nothing goes to the trash, no second copy is left. A move that fails leaves the folder where it was
    kit.handle(API.shareProject, async ({ c, params, body, auth }) => {
      const locale = c.get('locale')
      const p = principal(ctx, auth)
      const r = rt.store.projectRow(params.id)
      if (!r || !canSeeProject(ctx.files, p, r)) fail('not_found')
      if (!mayEdit(ctx, p, r!)) fail('forbidden', tr('projectCreatorOnly', locale))
      const segs = r!.folder_path.split('/')
      // only a personal project is shared this way; a team project's audience is its participants
      if (segs[0] !== 'users' || segs[1] !== p.id || segs.length < 3) fail('validation', tr('projectShareNotPersonal', locale), { fields: { 'params.id': 'not a personal project' } })
      if (body.toParent !== undefined && body.toParent !== 'projects') fail('validation', tr('projectLocation', locale), { fields: { 'body.toParent': 'project_location' }, params: { reason: 'project_location' } })
      assertMayCreateTeamProject(ctx.db, p, locale)
      const participants = checkParticipants(ctx.db, p, body.participants, locale)
      // another project on a folder inside it would land below projects/<name>, where a project never lives: refused,
      // nothing changes (before the dry run too, so the confirm never opens for it)
      if (projectInside(ctx, r!)) fail('conflict', tr('projectShareHoldsProject', locale), { params: { reason: 'project_inside' } })
      // (a member: the people and groups chosen only, as the new-project dry run: never who the admins are)
      if (body.dryRun) { const dry = previewAccess(ctx, p, { participants }, null, locale); return { viewersAdded: Math.max(0, dry.people - 1), ...(dry.adminsApart ? { adminsApart: true } : {}) } }
      // its skills/ moves to projects/<name>/skills: those skills switch on in this project's chats (asked first:
      // skills/switch-on.ts)
      const skillsOn = skillsUnder(ctx.files.fx.root, r!.folder_path)
      askSkillsOn(skillsOn.names, body.skillsOk, locale)
      const rules = newProjectRules(participants, p.id)
      validateRules(ctx.db, rules, locale, 'body.participants')
      const before = captureState(ctx.db)
      // the empty folder with its rules first: the files land under them the moment they arrive
      const made = makeProjectFolder(ctx, { id: r!.id, name: r!.name, locale })
      // one project per folder: the new folder's name steps around the folders projects name; a project made on that
      // path in the moment since is refused (here with its name, and again inside the move's transaction)
      const free = () => assertFolderFree(ctx.db, ctx.files.fx.caseInsensitive, made.path, locale, { except: r!.id, mayName: (f) => canRead(ctx.files, p, f) })
      let out: { files: number; bytes: number }
      try {
        ctx.db.transaction(() => { writeFolderAccess(ctx.db, ensureFolderRow(ctx.db, made.path).id, { rules, limited: true }, auth.user.id) })()
        free()
        out = await mapErrors(locale, () => componentC(ctx).files.moveFolderOnto(p.id, r!.folder_path, made.path, () => {
          // (the move pointed the project at made.path already, as a folder move does)
          free()
          ctx.db.query('UPDATE projects SET folder_path = ?, folder_made = 1 WHERE id = ?').run(made.path, r!.id)
        }), 'params.id')
      } catch (e) {
        // the folder made above goes again only while it is empty (rmdir): never anything that is in it
        if (rt.store.projectRow(r!.id)?.folder_path !== made.path) unmakeProjectFolder(ctx, made, { onlyEmpty: true })
        throw e
      }
      // the move is done: what follows only records it, and its failure never turns a done share into an error
      try {
        audit(ctx.db, { actor: auth.user.id, action: 'project.share', target: r!.id, detail: { name: r!.name, folderPath: made.path, files: out.files, bytes: out.bytes, rules } })
        // a team project now: its new chats are shared with its members (docs/DECISIONS.md "Team project chats shared by
        // default"); the chats made so far stay mine until I share them one by one
        markTeamShares(ctx.db, auth.user.id, 'shared', [r!.id])
        afterAccessChange(ctx, before, { actor: auth.user.id, target: made.path, created: [made.path] })
        if (skillsOn.names.length) recordSkillsOn(ctx.db, auth.user.id, made.path, skillsOn.paths, { id: r!.id, name: r!.name }, 'project_share')
      } catch (e) { ctx.log.warn('project share: a step after the move failed', { projectId: r!.id, err: String((e as Error)?.message ?? e) }) }
      const after = rt.store.projectRow(r!.id)!
      return projectOut(after, p, mayEdit(ctx, p, after), auth.user.id)
    })

    kit.handle(API.deleteProject, async ({ c, params, query, auth }) => {
      const locale = c.get('locale')
      const p = principal(ctx, auth)
      const r = projectFor(p, params.id, true)
      // other people's chats lose the project context: whoever manages it (the creator while they may edit it, the owner
      // and admins also without reading it: docs/DECISIONS.md "Project contents only for members")
      if (!mayManage(ctx, p, r)) fail('forbidden', tr('projectCreatorOnly', locale))
      // 되돌리기 after "move to a new project" (docs/DECISIONS.md "Making a project"): only my own personal project that
      // is still as it was made, and its empty folder goes with it; anything else stays as it is (409 project_not_empty)
      if (query.ifEmpty) {
        if (!stillEmpty(ctx, p.id, r)) fail('conflict', tr('projectNotEmpty', locale), { params: { reason: 'project_not_empty' } })
        ctx.db.transaction(() => {
          // the folder goes in the same step, only while empty (rmdir: a file saved in the moment since makes it fail,
          // and then the project stays too; nothing is lost). Already gone from disk: nothing to remove
          const abs = path.join(ctx.files.fx.root, ...r.folder_path.split('/'))
          if (fs.existsSync(abs) && !componentC(ctx).files.removeEmptyFolder(p.id, r.folder_path)) fail('conflict', tr('projectNotEmpty', locale), { params: { reason: 'project_not_empty' } })
          // (a personal project never links a channel; any row goes with it all the same, explicitly)
          dropLinksInTx(ctx.db, { projectId: r.id })
          ctx.db.query('DELETE FROM projects WHERE id = ?').run(r.id)
          audit(ctx.db, { actor: auth.user.id, action: 'project.delete', target: r.id, detail: null })
        })()
        // its synced folders' rows went by cascade: their hidden repos and state caches go too
        sweepSyncOrphans(ctx)
        // and the other linked folders gone for good (folders rows removed elsewhere), under their projects' locks
        void dropDeadSyncRootsLocked(ctx)
        return
      }
      // a team project in projects/<name> whose folder is in place goes to the trash with its folder first (default,
      // the owner may change it): it stays, In trash, for the owner and admins to restore or delete for good, and no
      // folder of a deleted project is left for anyone to open (security review M3). `trashFolder` is not read any more.
      const onDisk = (rel: string) => { try { return fs.lstatSync(path.join(ctx.files.fx.root, ...rel.split('/'))).isDirectory() } catch { return false } }
      if (isProjectsFolder(r.folder_path) && r.trashed_with === null && onDisk(r.folder_path)) {
        // a member's older project on a folder an admin made (folder_made 0: its rules are the admins'): not theirs to
        // take to the trash, and deleting the project alone would leave that folder with no project to manage it
        if (!isManager(p) && !accessEditable(r, ctx.files, p)) fail('conflict', tr('projectTrashFolderNot', locale), { params: { reason: 'project_folder_stays' } })
        const shared = ctx.db.query('SELECT id FROM chats WHERE project_id = ? AND shared_at IS NOT NULL AND deleted_at IS NULL').all(r.id) as { id: string }[]
        const audience = new Audiences(ctx.db, ctx.files).of(r)
        for (const x of shared) rt.stopChat(x.id)
        // the owner or an admin (they may not read it) put it there as the system, in their name; its creator as themselves
        await mapErrors(locale, () => componentC(ctx).files.remove(auth.user.id, r.folder_path, null, { projectFolder: true, ...(isManager(p) ? { manager: true as const } : {}) }), 'params.id')
        audit(ctx.db, { actor: auth.user.id, action: 'project.trash', target: r.id, detail: { name: r.name, folderPath: r.folder_path } })
        // its shared chats leave everyone's lists until it comes back
        for (const x of shared) for (const uid of audience) rt.hub.publish(uid, { type: 'chat.updated', data: { chatId: x.id, change: 'deleted', chat: null } })
        // a guest whose one place this project was is switched off (admin/guests.ts)
        disablePlacelessGuests(ctx, auth.user.id)
        return
      }
      // for good: the same path as Files › Trash's Delete for good on a project's own folder (chat/project-delete.ts)
      deleteProjectForGood(ctx, rt, r, auth.user.id, locale)
      disablePlacelessGuests(ctx, auth.user.id)
    })
  },
}

/** Another live project on a folder inside this personal project's folder (an older project elsewhere in my folder may
 * sit on a folder that holds more): sharing it would carry that project below projects/<name>. */
function projectInside(ctx: AppContext, r: ProjectRowT): boolean {
  // letter case and Unicode form as the volume compares them
  const k = (p: string) => volumeKey(p, ctx.files.fx.caseInsensitive)
  const me = k(r.folder_path)
  const rows = ctx.db.query('SELECT folder_path FROM projects WHERE id != ? AND trashed_with IS NULL').all(r.id) as { folder_path: string }[]
  return rows.some((x) => { const p = k(x.folder_path); return p === me || p.startsWith(me + '/') })
}
