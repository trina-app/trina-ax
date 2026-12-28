// Route module "rooms" — owner: component B. Team chat rooms ("대화방" v1, docs/DECISIONS.md "대화방 v1").
// Implements: ROOMS (shared/src/api/rooms.ts) and AI_ALLOWANCES (shared/src/api/ai-allowances.ts: what I allowed @트리나
// in advance, rooms/ai-grants.ts). Logic: server/src/rooms/*. Every handler takes the person from the session; the
// request never names an author or another member's read position.
import { dropAlways, dropPictureAlways, listAlways, listPictureAlways } from '../chat/always-allow'
import { dropCliAllowance, listCliAllowances } from '../devenv/team-cli/tool'
import { dropBrowserWarned, listBrowserWarned } from '../chat/browser-notice'
import { dropSendAllow, dropToolAllow, listSendAllows, listToolAllows } from '../integrations/connections/tool-allow'
import { dropSiteAllow, listSiteAllows } from '../tools/site-allow'
import { dropAlias, listAliases } from '../chat/person-aliases'
import { API } from '@mycel/shared/api'
import type { RouteModule } from './module'
import { fail } from '../http/errors'
import { assertStorageRoom } from '../system/storage'
import { streamFile } from '../team-files/download'
import { SAFE_OPS_TEXT } from '../safe-ops/strings'
import { HwpError } from '../files/hwp-engine'
import { componentC } from '../team-files/component'
import { httpError } from '../team-files/errors'
import { fileOpener, roomsOf } from '../rooms/service'
import { roomFilesOf } from '../rooms/files'
import { deleteGrant, listGrants } from '../rooms/ai-grants'
import { autoModeAvailable, autoModeOn, autoModeTeam, recentAutoApprovals, setAutoMode } from '../chat/auto-mode'
import { AUTO_MODE_CHANGED } from '../admin/settings'
import { keptMediaCache } from '../auth/media-key'
import { mapErrors } from '../team-files/errors'
import { savedFiles, savePlan, saveToTeam } from '../rooms/save-to-team'
import { routeMsg } from '../http/route-messages'
import { assertRoomUpload } from '../rooms/project-room'
import { roomFileMovesOf } from '../rooms/file-moves'
import { requestRoomFile, roomFileAccess } from '../rooms/file-ask'

export const roomsRoutes: RouteModule = {
  name: 'rooms',
  owner: 'B',
  init(ctx) {
    const rooms = roomsOf(ctx)
    // existing groups get their team rooms and everyone gets the everyone room at the first start with rooms; after
    // that groups and accounts are followed at once (admin/folders.ts afterAccessChange) and on this tick
    // and every project's chat room, the 0.5.21 linked channels settled first (rooms/project-room.ts)
    try { rooms.sync({ projects: 'all' }) } catch (e) { ctx.log.error('room sync failed', { err: e }) }
    // after a restore the database and the team folder can be from different moments: rows and files are matched
    try { roomFilesOf(ctx).reconcile() } catch (e) { ctx.log.error('room file reconcile failed', { err: e }) }
    // a conversation made a project moves its files to the project's Chat attachments (rooms/file-moves.ts): what a stop
    // left in its staging folder is looked at first, then the moves go on (here, and on the tick below)
    const moves = roomFileMovesOf(ctx)
    try { moves.reconcile() } catch (e) { ctx.log.error('room file moves reconcile failed', { err: e }) }
    if (moves.auto) void moves.run().catch((e) => ctx.log.warn('room file moves failed', { err: e }))
    // once, a minute after start: the JPEG thumbnails of transparent pictures sent before become PNG ones (rooms/files.ts
    // refreshThumbs)
    if (process.env.NODE_ENV !== 'test') {
      const stop = new AbortController()
      const later = setTimeout(() => { void roomFilesOf(ctx).refreshThumbs(stop.signal).catch((e) => ctx.log.warn('room thumbnail refresh failed', { err: e })) }, 60_000)
      ;(later as { unref?: () => void }).unref?.()
      ctx.onClose(() => { clearTimeout(later); stop.abort() })
    }
    const tick = setInterval(() => {
      rooms.syncNow('all')
      try { roomFilesOf(ctx).sweep() } catch (e) { ctx.log.warn('room file sweep failed', { err: e }) }
      if (moves.auto) void moves.run().catch((e) => ctx.log.warn('room file moves failed', { err: e }))
    }, 60_000)
    ;(tick as { unref?: () => void }).unref?.()
    ctx.onClose(() => clearInterval(tick))
  },
  register(kit, ctx) {
    const rooms = roomsOf(ctx)
    const files = roomFilesOf(ctx)

    kit.handle(API.listRooms, ({ c, auth }) => { c.header('Cache-Control', 'no-store'); return { items: rooms.list(auth.user.id), alerts: rooms.alerts(auth.user.id) } })
    kit.handle(API.createRoom, ({ c, auth, body }) => (body.kind === 'dm' ? rooms.openDm(auth.user.id, body.userId) : rooms.createGroup(auth.user.id, body.userIds, body.name, c.get('locale'))))
    kit.handle(API.getRoom, ({ c, auth, params }) => { c.header('Cache-Control', 'no-store'); return rooms.get(auth.user.id, params.id) })
    kit.handle(API.updateRoom, ({ c, auth, params, body }) => rooms.update(auth.user.id, params.id, body, c.get('locale')))
    kit.handle(API.listRoomMessages, ({ c, auth, params, query }) => { c.header('Cache-Control', 'no-store'); return rooms.messages(auth.user.id, params.id, query) })
    // ⌘K: the messages I can see in my rooms (docs/DECISIONS.md "⌘K에서 대화방 메시지 찾기", rooms/search.ts)
    kit.handle(API.searchRoomMessages, ({ c, auth, query }) => { c.header('Cache-Control', 'no-store'); return rooms.search(auth.user.id, query) })
    // and the files sent with those messages, by name (the same rule: rooms/search.ts searchRoomFiles)
    kit.handle(API.searchRoomFiles, ({ c, auth, query }) => { c.header('Cache-Control', 'no-store'); return rooms.searchFiles(auth.user.id, query) })
    // "Files you sent": my own, largest first (docs/decisions/20261116-room-files-cleanup.md)
    kit.handle(API.listMyRoomFiles, ({ c, auth, query }) => { c.header('Cache-Control', 'no-store'); return rooms.listMyFiles(auth.user.id, query) })
    // ⌘K before anything is typed: the newest files of my rooms (rooms/search.ts recentRoomFiles), the same checks
    kit.handle(API.recentRoomFiles, ({ c, auth }) => { c.header('Cache-Control', 'no-store'); return rooms.recentFiles(auth.user.id) })
    // a room's Files list (rooms/search.ts listRoomFiles): a project's chat room lists only the files it keeps itself
    // (room storage: files that stayed when a conversation was made a project), and has none without them (404)
    kit.handle(API.listRoomFiles, ({ c, auth, params, query }) => { c.header('Cache-Control', 'no-store'); return rooms.listFiles(auth.user.id, params.id, query) })
    // the screen's language for a refusal ("@트리나" asks nothing: docs/DECISIONS.md "Room @트리나 code removed")
    kit.handle(API.sendRoomMessage, ({ c, auth, params, body }) => rooms.send(auth.user.id, params.id, body, { locale: c.get('locale'), linkGate: true, ...(body.linkOnly ? { linkOnly: true } : {}), ...(body.showMessages?.length ? { showMessages: body.showMessages } : {}) }))
    // message links (docs/DECISIONS.md "Message links and their previews", rooms/link-previews.ts): the composer's
    // "someone here can't see that message" question, and the sender's "Remove preview"
    kit.handle(API.roomMessageLinkAudience, ({ auth, params, body }) => rooms.linkAudience(auth.user.id, params.id, body))
    kit.handle(API.hideRoomLinkPreview, ({ auth, params, body }) => rooms.hidePreview(auth.user.id, params.id, params.messageId, body.linkedMessageId))
    // threads and reactions (docs/DECISIONS.md "스레드와 반응"): a reply is a send with threadRootId
    kit.handle(API.listRoomThread, ({ c, auth, params, query }) => { c.header('Cache-Control', 'no-store'); return rooms.thread(auth.user.id, params.id, params.messageId, query) })
    // "Ask to view" on a team-file link in a message I see that does not open for me (rooms/file-ask.ts, QA S-120)
    kit.handle(API.roomFileAccess, ({ c, auth, params, query }) => { c.header('Cache-Control', 'no-store'); return roomFileAccess(ctx, auth.user.id, params.id, params.messageId, query.path) })
    kit.handle(API.requestRoomFile, ({ c, auth, params, body }) => requestRoomFile(ctx, auth.user.id, params.id, params.messageId, body.path, c.get('locale')))
    kit.handle(API.markRoomThreadRead, ({ auth, params, body }) => rooms.markThreadRead(auth.user.id, params.id, params.messageId, body.seq))
    kit.handle(API.reactRoomMessage, ({ c, auth, params, body }) => rooms.react(auth.user.id, params.id, params.messageId, body.emoji, body.on, c.get('locale')))
    kit.handle(API.editRoomMessage, ({ c, auth, params, body }) => rooms.edit(auth.user.id, params.id, params.messageId, body, c.get('locale'), { linkGate: true }))
    kit.handle(API.deleteRoomMessage, ({ auth, params }) => rooms.remove(auth.user.id, params.id, params.messageId))
    kit.handle(API.markRoomRead, ({ auth, params, body }) => rooms.markRead(auth.user.id, params.id, body.seq))
    kit.handle(API.listRoomMembers, ({ c, auth, params }) => { c.header('Cache-Control', 'no-store'); return { items: rooms.members(auth.user.id, params.id) } })
    // group chats (docs/DECISIONS.md "그룹 대화와 방 이름"): any member invites or leaves; the manager, or an owner or
    // admin in it, takes someone out
    // a team project's own chat room (rooms/project-room.ts; docs/decisions/20261120-project-is-room.md): made the first
    // time it is opened, for someone who reads the project
    kit.handle(API.openProjectRoom, ({ c, auth, params, query }) => rooms.openProjectRoom(auth.user.id, params.id, c.get('locale'), query.listed === '1'))
    // the 0.5.21 project link's endpoints are retired (one release): 410 for everyone, before any check, naming nothing
    kit.handle(API.undoRoomSave, () => fail('gone'))
    kit.handle(API.linkRoomProject, () => fail('gone'))
    kit.handle(API.unlinkRoomProject, () => fail('gone'))
    kit.handle(API.createProjectChannel, () => fail('gone'))
    kit.handle(API.inviteRoomMembers, ({ c, auth, params, body }) => rooms.invite(auth.user.id, params.id, body.userIds, c.get('locale')))
    kit.handle(API.removeRoomMember, ({ c, auth, params }) => rooms.removeMember(auth.user.id, params.id, params.userId, c.get('locale')))
    kit.handle(API.leaveRoom, ({ c, auth, params }) => rooms.leave(auth.user.id, params.id, c.get('locale')))
    // hiding a DM, a team room or the everyone room from my own lists (docs/DECISIONS.md "대화 숨기기"): mine only
    kit.handle(API.setRoomHidden, ({ auth, params, body }) => rooms.setHidden(auth.user.id, params.id, body.hidden))
    // "상단에 고정" / "고정 해제" (docs/DECISIONS.md "Pinned conversations"): mine only; only my own windows hear it
    kit.handle(API.pinRoom, ({ c, auth, params }) => rooms.pin(auth.user.id, params.id, c.get('locale')))
    kit.handle(API.unpinRoom, ({ auth, params }) => rooms.unpin(auth.user.id, params.id))
    // "이 방에서는 항상 허용" (rooms/ai-grants.ts): my own only; another person's id answers like one that is not there
    // "Always allow" on a kind of card (chat/always-allow.ts) first, then the room folders
    kit.handle(API.listAiAllowances, ({ c, auth }) => { c.header('Cache-Control', 'no-store'); return { items: [...listAlways(ctx.db, auth.user.id), ...listPictureAlways(ctx.db, auth.user.id), ...listToolAllows(ctx.db, auth.user.id), ...listBrowserWarned(ctx.db, auth.user.id, c.get('locale')), ...listCliAllowances(ctx.db, auth.user.id), ...listSendAllows(ctx.db, auth.user.id), ...listSiteAllows(ctx.db, auth.user.id), ...listAliases(ctx.db, auth.user.id), ...listGrants(ctx.db, auth.user.id)].sort((x, y) => (x.createdAt < y.createdAt ? 1 : x.createdAt > y.createdAt ? -1 : 0)) } })
    // auto mode (chat/auto-mode.ts, docs/decisions/20261125-auto-mode.md): my own value, and the cards it approved for me
    const autoState = (userId: string) => ({ available: autoModeAvailable(ctx.db, userId), on: autoModeOn(ctx.db, userId), team: autoModeTeam(ctx.db), recent: recentAutoApprovals(ctx.db, userId) })
    kit.handle(API.getAutoMode, ({ c, auth }) => { c.header('Cache-Control', 'no-store'); return autoState(auth.user.id) })
    kit.handle(API.setAutoMode, ({ c, auth, body }) => {
      const before = autoModeOn(ctx.db, auth.user.id)
      if (body.on && !autoModeAvailable(ctx.db, auth.user.id)) fail('conflict', routeMsg('autoModeOff', c.get('locale')), { params: { reason: 'auto_mode_off' } })
      const on = setAutoMode(ctx.db, auth.user.id, body.on, body.via)
      // my other windows and devices: the pill follows (GET /api/me)
      if (on !== before) ctx.services.realtime.publish(auth.user.id, AUTO_MODE_CHANGED)
      return autoState(auth.user.id)
    })
    kit.handle(API.deleteAiAllowance, ({ auth, params }) => { if (!(params.id.startsWith('card:') ? dropAlways(ctx.db, auth.user.id, params.id) : params.id.startsWith('picture:') ? dropPictureAlways(ctx.db, auth.user.id, params.id) : params.id.startsWith('tool:') ? dropToolAllow(ctx.db, auth.user.id, params.id) : params.id.startsWith('bseen:') || params.id.startsWith('oseen:') ? dropBrowserWarned(ctx.db, auth.user.id, params.id) : params.id.startsWith('cli:') || params.id.startsWith('cliseen:') ? dropCliAllowance(ctx.db, auth.user.id, params.id): params.id.startsWith('send:') ? dropSendAllow(ctx.db, auth.user.id, params.id) : params.id.startsWith('site:') ? dropSiteAllow(ctx.db, auth.user.id, params.id) : params.id.startsWith('alias:') ? dropAlias(ctx.db, auth.user.id, params.id) : deleteGrant(ctx.db, auth.user.id, params.id))) fail('not_found') })

    // a small file in one request (larger ones: an upload session with target room, uploads/sessions.ts). The body was
    // streamed to a temp file and hashed on the way (http/multipart.ts); create() moves it into the room's folder (a
    // project's chat room or a department's team room: into its Chat attachments folder, rooms/files.ts createInTeamFolder)
    kit.handle(API.uploadRoomFile, async ({ c, auth, params, body }) => {
      // the same checks as a chat attachment: the whole part arrived, there is room on the disk
      if (body.fields.size !== undefined && body.fields.size !== body.file.size) fail('validation', undefined, { fields: { 'body.file': `expected ${body.fields.size} bytes, got ${body.file.size}` } })
      assertStorageRoom(body.file.size)
      rooms.get(auth.user.id, params.id)
      // a project's room: only someone who may add files to the project (403 shared_upload_read_only)
      assertRoomUpload(ctx, auth.user.id, params.id, c.get('locale'))
      return await files.create(auth.user.id, params.id, body.fields.name ?? (body.file.name || 'file'), body.file.path, body.file.sha256)
    })
    // "팀 파일" in a room's box (a phone's attach sheet): the copy "대화방에 보내기" makes of a linked file (rooms/files.ts
    // teamCopy over fromTeamFile: in the room, my read access now, a regular file of at most 50 MB, the storage check,
    // photo metadata cut out; anything else 404 like a missing file), kept as my unsent upload and sent by id like one.
    // The same unchanged file again: that copy again; my unsent copies are capped (409 team_copies_full). With it, how
    // many other members cannot open the team file now (the rooms' own link check, fileOpener; a disabled account counts):
    // the box tells me before I send, as the share step does. Audited when it is sent (rooms/service.ts send)
    kit.handle(API.attachRoomTeamFile, async ({ c, auth, params, body }) => {
      rooms.get(auth.user.id, params.id)
      const file = await files.teamCopy(auth.user.id, params.id, body.path, c.get('locale'))
      const others = ctx.db.query('SELECT user_id FROM room_members WHERE room_id = ? AND user_id <> ?').all(params.id, auth.user.id) as { user_id: string }[]
      const unable = others.filter((m) => !fileOpener(ctx, m.user_id)(body.path)).length
      return { file, unable }
    })
    // "Save to team folder" on a file of a room, a DM or a thread (rooms/save-to-team.ts, docs/decisions/
    // 20261117-room-file-save-btn.md): the files saved where I can open them, the sheet's plan, and the copy, each with
    // room_file's read checks and, for the copy, the AI's byte save (write access again, never an overwrite)
    kit.handle(API.roomSavedFiles, ({ c, auth, params }) => { c.header('Cache-Control', 'no-store'); return savedFiles(ctx, auth.user.id, params.id) })
    kit.handle(API.roomSavePlan, ({ c, auth, params, body }) => mapErrors(c.get('locale'), () => savePlan(ctx, auth.user.id, params.id, body.fileIds, body.folder, c.get('locale')), 'body.folder'))
    kit.handle(API.saveRoomFilesToTeam, ({ c, auth, params, body }) => mapErrors(c.get('locale'), () => saveToTeam(ctx, auth.user.id, params.id, body.fileIds, body.folder, { askWiden: body.askWiden, confirm: body.confirm, locale: c.get('locale') }), 'body.folder'))
    kit.handle(API.roomFile, async ({ c, auth, params, query }) => {
      // a picture kept in the team folder (a project room's, a group channel's): its thumbnail is made from the team file
      // after the same read checks (rooms/files.ts openThumb, rooms/team-thumbs.ts)
      // an inline read of a video plays its light copy when there is one (rooms/files.ts queuePlayCopy), after the same
      // checks; a download (download=1) is always the original
      const f = query.thumb ? await files.openThumb(auth.user.id, params.id, params.fileId) : files.open(auth.user.id, params.id, params.fileId, false, { play: !query.download })
      // a file on the safety check's download-only list (docs/SAFE-OPS-1A.md) goes only as a download (download=1): no
      // thumbnail and no inline read, which is what the preview panel reads, and never into a picture, a frame, a player
      // or a script of a page (Fetch Metadata's destination). Unlike a team file's download, a fetch (destination empty)
      // is not refused: the phone app saves a download through fetch (lib/mobile.ts downloadToApp)
      const dest = c.req.raw.headers.get('sec-fetch-dest')
      if (f.quarantined && (query.thumb || !query.download || (dest && dest !== 'document' && dest !== 'empty'))) fail('unavailable', SAFE_OPS_TEXT.quarantined[c.get('locale')], { params: { reason: 'quarantined' } })
      // a room file's id always means the same bytes: its thumbnail (only ever an <img> in the app) is kept by this
      // browser for this sign-in when the address carries the session's own media key (auth/media-key.ts); all checks
      // above ran first. Anything else (an inline read, a download) is never kept, nor a file on the download-only list,
      // nor a project room's file kept in the team folder (its bytes are the team file's now, and may change)
      const cache = query.thumb && !query.download && !f.quarantined && !f.teamFile ? keptMediaCache(ctx.db, auth.session, query.k) ?? undefined : undefined
      // a team file is streamed only while it is the very file the read check saw (seen)
      return streamFile({ abs: f.abs, seen: f.seen, name: f.name, req: c.req.raw, disposition: query.download ? 'attachment' : 'inline', via: c.get('info')?.via, cache })
    })
    // a Hangul file's pages from the HWP Preview plugin (files/hwp-preview.ts: the team file preview's renderer, limits,
    // isolation and cache). The inline read's checks run on every request, before the cache and the render and again
    // after it (rooms/files.ts hwpSource); the plugin off or not usable here answers as for a team file (disabled)
    kit.handle(API.roomFileHwpPreview, async ({ c, auth, params, query }) => {
      c.header('Cache-Control', 'private, no-store')
      c.header('X-Content-Type-Options', 'nosniff')
      const locale = c.get('locale')
      try {
        const r = await componentC(ctx).hwp.pageOf(auth.user.id, (admission) => files.hwpSource(auth.user.id, params.id, params.fileId, admission, locale), query.page, c.req.raw.signal, query.cacheId)
        return { ...r.meta, id: r.id, png: r.bytes.toString('base64') }
      } catch (e) {
        if (e instanceof HwpError) throw httpError('unavailable', 'noPreview', locale, undefined, { reason: e.reason })
        throw e
      }
    })
  },
}
