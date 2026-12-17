// Team chat rooms ("대화방" v1, docs/DECISIONS.md "대화방 v1"): what the routes call. Every method takes the signed-in
// person's id from the session and checks their member row first; anyone else, admins included, gets 404.
//
// Events (shared/src/api/ws.ts room.*) go to the room's members only, through the hub's publishEach: a person who is
// not in the room never gets one, and a message only to those who may see it (canSee).
//
// Group chats (kind 'group', docs/DECISIONS.md "그룹 대화와 방 이름"): made by a person with people they pick; any member
// invites or leaves, the manager (store.ts managerOf) and owners or admins in it take someone out; the last one out
// archives it. Rooms.sync never changes who is in one, except that a disabled or deleted account leaves. Not audited,
// like DMs. Renames, invites and leaves are event lines (store.ts): a seq in the room, no unread, notice or AI.
//
// Threads and reactions (docs/DECISIONS.md "스레드와 반응"): send() with threadRootId writes a reply in the thread of a
// message of the timeline; it takes a seq but stays out of the timeline (unless sent to the room too), moves my place in
// the thread, not in the room, and makes me follow the thread (the root's author, the people @mentioned in the root and
// those mentioned in the reply follow it too; "@everyone" makes nobody follow, docs/decisions/20261123-thread-follow-root-mention.md). New replies notify the followers (room notices, as DM messages and mentions do) and mark the root for them;
// nobody else is notified and no badge goes up for them. Reactions (react: any one emoji, docs/DECISIONS.md "Any emoji as
// a reaction") take from the sending budget and notify nobody; a message carries at most ROOM_REACTION_EMOJI_MAX
// different emoji. Nobody is told who read what: room.read goes to the reader's own windows only.
//
// Hiding (docs/DECISIONS.md "대화 숨기기"): a member hides a DM, a team room or the everyone room from their own lists
// (setHidden; room_members.hidden_at). Nobody else is told and nothing is audited. It comes back by itself when something
// for them arrives, decided here when the message is stored (notify → unhideFor), so every device agrees; a hidden room
// that stays hidden makes no notice. Opening it again (the app, openDm) shows it again.
//
// Pinning (docs/DECISIONS.md "Pinned conversations"): a member pins a room to the top of their own 대화 list (pin;
// room_pins, migration 278). Nobody else is told: Room.pinnedAt is each member's own. The pin goes when they leave or
// are taken out (forgetMember), when they hide the room (a hidden room is never pinned: pinning one is refused), with
// the room and with the person.
//
// send() is the one place a person's message is written. "@트리나" in a room asks nothing (docs/DECISIONS.md "Room
// @트리나 code removed"): the AI answers beside the room, in the ✦ side chat. The room AI's earlier answers stay in
// room_messages (author_kind 'ai', asked_by = who asked); an unposted private preview (visibility 'private') is filtered
// everywhere (canSee / SEE_SQL) and makes no notice (notify()).
import type { Database } from 'bun:sqlite'
import { DEFAULT_LOCALE, inQuietHours, roomAlert, roomLevel, ROOM_GROUP_MAX, ROOM_REACTION_EMOJI_MAX, type Locale, type RoomAlertSettings, type RoomNotifyLevel, type Room, type RoomMember, type RoomMessage, type RoomMessagesPage, type RoomReaction, type RoomReactionEmoji, type RoomReadState, type RoomFileSearchPage, type MyRoomFilesPage, type RecentRoomFiles, type RoomFilesPage, type RoomSearchPage, type RoomThreadPage, type RoomThreadReadState, type ServerEventInput, type MessageLinkAudience } from '@mycel/shared/api'
import { keptAfterEdit, shareLinks, snapshotOf, snapshotOut, prepareLinkPreviews, readStored, seesLinked, snapshotAllowed, snapshotsAtSend, wipeSnapshotsOf, writeStored } from './link-previews'
import { decodeCursor, encodeCursor } from '../chat/store'
import type { AppContext } from '../context'
import { newId, nowIso } from '../db'
import { fail } from '../http/errors'
import { audit } from '../admin/audit'
import { dropGrantsOf } from './ai-grants'
import { notificationsOf, type RoomNoticeEvent } from '../notifications/service'
import { getPreferences, getPreferencesOf } from '../notifications/preferences'
import { cancelPushUser } from '../notifications/push-events'
import { teamTimeZone } from '../admin/settings'
import { welcomeTeamGroupId } from '../onboarding/welcome'
import { alertSettings, ownLevel, setOwnLevel } from './alerts'
import {
  bumpThread, canSee, newReplyIn, groupName, isHiddenFor, mayManageApps, LIST_SQL, seenSeq, seesFrom, hideable, isOwnerOrAdmin, managerOf, mayRename, roomAuditRef, memberRow, members, membersOut, messageRow, messagesOut, MSG_COLS, reactionsOf, roomOut, roomRow, rulesOnce, seeArgs, setRoomPathCheck, setRoomSharedFrom, sharedAnswerOf,
  dmPeerGone, lastSeqFor, MENTIONS_SQL, refsOf, PIN_COUNTS_SQL, pinOf, threadable, threadSummary, threadsUnread, TIMELINE_SQL, unreadCount,
  type EventData, type MemberRow, type MessageRow, type RoomRow, type SeeMessage,
} from './store'
import { commentsLinkOf, sharedFromFor } from '../chat/answer-room-threads'
import { chatVisibleTo } from '../chat/threads'
import { roomClosed, roomFilesOf } from './files'
import { roomFileRefsOf } from './file-refs'
import { historyRoom, openHistories } from './history'
import { countedUnreadIn } from './inbox'
import { searchRoomFiles, searchRoomMessages, type SearchInput, listMyRoomFiles, listRoomFiles, recentRoomFiles } from './search'
import { tr } from '../chat/i18n'
import { sideChatsAfterRoomDrop } from '../chat/side-share'
import { unshareRoomSideChatsWithFolders } from '../sync/chat-folder-at'
import { MESSAGE_LINK_CHECK_MAX, MESSAGE_LINK_PREVIEWS_MAX, parseMessageLinks, roomMentionAllIn } from '@mycel/shared/api'
import { loadPrincipal, RuleSet, type Principal } from '../policy/access'
import { dropLinksInTx, linkedRoomSeats, linkedRoomsOf, linkedSightFlips } from './project-link'
import { activePeople, isHeld, isProjectRoom, followNames, linkedRows, NOT_HELD_SQL, openInTx, plan, refuseInProjectRoom, settleLinkedInTx, type ProjectRoomScope } from './project-room'
import { claimGuestRoom, guestsAmong, isGuest, sharesPlace } from '../auth/guests'
import { afterGuestsLeft, dmPairOk } from './guest-reach'
import { authorize, visiblePath } from '../policy/authorize'
import { hasRoomStoredFiles, roomHasTeamPlace } from './team-place'
import { assertTeamChatOn, GENERAL_ROOM_SQL, refuseTeamChat, roomOff, teamChatOff } from '../admin/team-chat'

const services = new WeakMap<AppContext, Rooms>()
/** Sending: a burst of SEND_BURST messages, then SEND_PER_SECOND a second (per person, all rooms together). More than
 * people type; a script that floods a room gets 429 with the seconds to wait. */
export const SEND_BURST = 20
export const SEND_PER_SECOND = 1
/** New group chats one person may make in an hour, on top of the sending budget each one takes: a chat lands in up to
 * 99 people's lists, so a script cannot fill them. */
export const GROUPS_PER_HOUR = 10
const HOUR_MS = 3_600_000
/** How long one sync works on members still waiting for a room's history (the rest on the next one) */
const HISTORY_BUDGET_MS = 250
/** The most rooms one person pins (docs/DECISIONS.md "Pinned conversations"), as many as chats (chat/pins.ts). */
export const ROOM_PINS_MAX = 50

export interface SendInput { body: string; replyToId?: string | null; threadRootId?: string | null; alsoInRoom?: boolean; mentions: string[]; mentionsAll?: boolean; fileIds: string[]; clientMessageId: string }
/** Rooms.send's `answer` (never from a request body): the message carries an answer of the sender's own AI chat
 * ("대화방에 보내기", chat/answer-share.ts) that starts at `at` in the body; `cut`: it was cut to fit; `people`: the
 * members who could not open a linked file or see some material it used; `confirmed`: the person said yes to a
 * "confirm" first (default: people > 0); its files (fileIds) are linked files attached as copies. For the audit (the
 * number of files, never their names). `scope`: what it used, as checked (chat/answer-share.ts AnswerScopeKept JSON),
 * kept with it for those who join the room later (rooms/history.ts). The caller took the sending budget's token for the
 * request already (before its check): send takes none more. */
/** `via`: 'ai' when the AI's post_to_room sent it after the person's yes on its card (chat/post-to-room.ts); absent: the
 * button under an answer. `plain`: post_to_room's own_words, the person's own message with no AI-answer quote (no
 * answer_at; checked and audited as a share). `openedDm`: the post made the 1:1 chat (audited as a flag, nobody named). */
export interface SharedAnswerMark {
  at: number; cut: boolean; people: number; confirmed?: boolean; scope: string; via?: 'ai'; plain?: boolean; openedDm?: boolean
  /** "대화방에 보내기" from a finished answer (chat/answer-share.ts shareAnswerToRoom): the chat and the answer it came from,
   * written with the message in its own transaction (migration 490's columns), so nobody ever sees the card, or replies
   * to it, before its link is there (security review of #1368: a card whose thread is its answer's comments,
   * chat/answer-room-threads.ts). A timeline message only. */
  from?: { chatId: string; messageId: string }
}
/** Nobody: what everyone who sees a message without being in it or following anything sees (one copy for most members). */
const NOBODY: MemberRow = { room_id: '', user_id: '', joined_at: '', last_read_seq: 0, visible_from_seq: 0, history_from_seq: 0, muted: 0, notify_level: null, hidden_at: null }

/** what send() takes from the request besides its body: the person's language for its refusals */
export interface SendOptions {
  locale?: Locale
  /** the web app's "Show message" (SendRoomMessageBody.showMessages, the send route only: never an AI, app or connector send) */
  showMessages?: string[]
  /** a person's own send (the send route): a link to a message someone here cannot see goes with its snapshot, or as a
   * link only when the person said so (`linkOnly`) */
  linkGate?: boolean
  /** SendRoomMessageBody.linkOnly: the person answered the question; links not shown go as links */
  linkOnly?: boolean
}
/** "Who here cannot see that message?" (POST …/message-links/audience): a burst of LINK_AUDIENCE_BURST, then one a second
 * (per person; the composer asks once per changed set of links). */
export const LINK_AUDIENCE_BURST = 30

export class Rooms {
  private lastSync = 0
  private sendBudget = new Map<string, { tokens: number; at: number }>()
  private audienceBudget = new Map<string, { tokens: number; at: number }>()
  /** the sending budget's clock (tests fix it) */
  clock: () => number = () => Date.now()
  /** when each person made their group chats in the last hour (GROUPS_PER_HOUR) */
  private groupsMade = new Map<string, number[]>()
  constructor(readonly ctx: AppContext) {}
  private get db(): Database { return this.ctx.db }

  // ---------------- access ----------------
  /** The room and my member row, or 404 (not in it, archived, unknown: all the same). */
  mine(userId: string, roomId: string): { room: RoomRow; me: MemberRow } {
    const room = roomRow(this.db, roomId)
    let me = room && !room.archived_at ? memberRow(this.db, roomId, userId) : null
    if (!room || !me) return fail('not_found')
    // the team turned its chat off (admin/team-chat.ts): a general room or DM is refused for everyone, guests too, after
    // the membership check (someone outside it still learns nothing); a project's own room is never off
    if (roomOff(this.db, roomId)) return refuseTeamChat(this.db)
    // a project's room while the project is in the trash (held as it is), a DM whose two no longer share a guest's
    // place: refused like a room that is not there (rooms/files.ts roomClosed: the room's files go by the same rule)
    if (roomClosed(this.db, room)) return fail('not_found')
    // a team room or the everyone room whose history is not open to me yet (rooms/history.ts): now, before anything is
    // read; a failure leaves me seeing it from my join on
    if ((me.history_from_seq === null || me.history_recheck) && historyRoom(this.db, room)) {
      // (through openHistories: a walk that keeps failing waits before it is tried again)
      try { openHistories(this.ctx, { userId, roomId }) } catch (e) { this.ctx.log.warn('room history not opened', { err: e }) }
      me = memberRow(this.db, roomId, userId) ?? me
    }
    return { room, me }
  }

  // ---------------- events ----------------
  /** Send to the room's members; `build` gets each member's row (null = not to them). */
  fanout(roomId: string, build: (m: MemberRow) => ServerEventInput | null, ms = members(this.db, roomId)) {
    // the team's chat is off: a general room or DM tells nobody anything (a member line from the sync, an app's post)
    if (roomOff(this.db, roomId)) return
    const by = new Map(ms.map((m) => [m.user_id, m]))
    this.ctx.services.realtime.publishEach((uid) => {
      const m = by.get(uid)
      return m ? build(m) : null
    })
  }
  /** `notices`: a new message's notices by recipient (notify()): each one's room.message says theirs (the desktop app
   * tells what the Inbox and push tell, docs/DECISIONS.md "Session markers"). */
  messageEvent(type: 'room.message' | 'room.message.updated', row: MessageRow, notices?: ReadonlyMap<string, RoomNoticeEvent>) {
    // what the message links to: read once for everyone, decided for each member (rooms/link-previews.ts)
    const links = prepareLinkPreviews(this.db, [row])
    this.fanout(row.room_id, (m) => {
      if (!canSee(this.db, row, m)) return null
      const message = messagesOut(this.db, [row], m, links)[0]!
      const notice = type === 'room.message' ? notices?.get(m.user_id) : undefined
      return type === 'room.message' ? { type, data: { roomId: row.room_id, message, ...(notice ? { notice } : {}) } } : { type, data: { roomId: row.room_id, message } }
    })
  }
  /** room.thread: the root's summary to each member who sees the root. It differs from one person to the next only for
   * those who follow it (new replies) or have a private reply in it (an AI answer's preview): the others get one copy. */
  threadEvent(root: MessageRow) {
    const db = this.db
    const ms = members(db, root.room_id)
    const own = new Set([
      ...(db.query('SELECT user_id FROM room_thread_follows WHERE root_id = ?').all(root.id) as { user_id: string }[]).map((r) => r.user_id),
      ...(db.query("SELECT visible_to FROM room_messages WHERE thread_root_id = ? AND visibility = 'private'").all(root.id) as { visible_to: string }[]).map((r) => r.visible_to),
    ])
    const base = threadSummary(db, root.room_id, root.id, { ...NOBODY, room_id: root.room_id })
    this.fanout(root.room_id, (m) => {
      if (!canSee(this.db, root, m)) return null
      const thread = own.has(m.user_id) ? threadSummary(db, root.room_id, root.id, m) : base
      return { type: 'room.thread', data: { roomId: root.room_id, rootId: root.id, thread } }
    }, ms)
  }
  /** room.reactions: the message's reactions to each member who sees it (only `mine` differs between them). */
  reactionsEvent(m: MessageRow) {
    const base = reactionsOf(this.db, [m.id], NOBODY).get(m.id) ?? []
    const by = new Map<string, Set<string>>()
    for (const r of this.db.query('SELECT emoji, user_id FROM room_reactions WHERE message_id = ?').all(m.id) as { emoji: string; user_id: string }[]) (by.get(r.emoji) ?? by.set(r.emoji, new Set()).get(r.emoji)!).add(r.user_id)
    this.fanout(m.room_id, (x) => canSee(this.db, m, x) ? { type: 'room.reactions', data: { roomId: m.room_id, messageId: m.id, reactions: base.map((r): RoomReaction => ({ ...r, mine: !!by.get(r.emoji)?.has(x.user_id) })) } } : null)
  }
  /** room.updated to each member, with the room as they see it. */
  roomEvent(roomId: string, change: 'added' | 'updated' | 'members', only?: ReadonlySet<string>) {
    const room = roomRow(this.db, roomId)
    if (!room) return
    const rules = rulesOnce(this.db)
    this.fanout(roomId, (m) => (only && !only.has(m.user_id) ? null : { type: 'room.updated', data: { roomId, change, room: roomOut(this.db, room, m, undefined, rules) } }))
  }
  /** People whose own signals a bulk read holds back (hold): their rooms to send one room.updated each at the end. */
  private held = new Map<string, Set<string>>()
  /** Runs `fn` (synchronous) with my "notifications changed" signals held back and my own room.updated of a thread read
   * sent once per room at the end: a bulk read (Activity's "Mark all as read", notifications/service.ts readAll) that
   * reads many rows would otherwise make each open window read the Inbox again once per row. The caller sends the one
   * signal. room.read and room.thread still go out per room and thread (each carries its own state). */
  hold<T>(userId: string, fn: () => T): T {
    const rooms = new Set<string>()
    this.held.set(userId, rooms)
    try { return fn() } finally {
      this.held.delete(userId)
      for (const roomId of rooms) this.roomEvent(roomId, 'updated', new Set([userId]))
    }
  }
  private notifySignal(userId: string) {
    if (this.held.has(userId)) return
    this.ctx.services.realtime.publish(userId, { type: 'notice', data: { level: 'info', code: 'notifications.changed', message: '' } })
  }

  // ---------------- rooms ----------------
  list(userId: string): Room[] {
    // a new account (an invite, the team link) or a group change made outside the admin screens shows here first
    if (this.outOfStep(userId)) this.syncNow()
    else this.syncSoon()
    // my team rooms and everyone room whose history is not open to me yet (rooms/history.ts)
    this.openHistoriesOf(userId)
    return this.listed(userId)
  }

  /** The rooms I am in as list() returns them, read only: no sync, nothing opened (a phone push's badge,
   * notifications/push-badge.ts, reads them while it sends). */
  listed(userId: string): Room[] {
    const rows = this.db.query(`SELECT r.*, m.user_id, m.joined_at, m.last_read_seq, m.visible_from_seq, m.history_from_seq, m.threads_from_seq, m.muted, m.notify_level, m.hidden_at,
      EXISTS (SELECT 1 FROM room_hidden_answers h WHERE h.room_id = m.room_id AND h.user_id = m.user_id) has_hidden FROM rooms r JOIN room_members m ON m.room_id = r.id
      WHERE m.user_id = ? AND r.archived_at IS NULL AND ${NOT_HELD_SQL('r')}${teamChatOff(this.db) ? ` AND NOT ${GENERAL_ROOM_SQL('r')}` : ''}`).all(userId) as (RoomRow & MemberRow)[]
    const prefs = getPreferences(this.db, userId)
    // the folder rules once for the whole list (a team room's Files button, rooms/store.ts groupFolderFor)
    const rules = rulesOnce(this.db)
    const out = rows.filter((r) => dmPairOk(this.db, r.kind, r.dm_key)).map((r) => roomOut(this.db, r, { ...r, room_id: r.id }, prefs, rules))
    const rank = (k: Room['kind']) => (k === 'all' ? 0 : k === 'team' ? 1 : 2)
    return out.sort((a, b) => (b.activityAt.localeCompare(a.activityAt)) || rank(a.kind) - rank(b.kind) || a.id.localeCompare(b.id))
  }

  get(userId: string, roomId: string): Room {
    const { room, me } = this.mine(userId, roomId)
    return roomOut(this.db, room, me)
  }

  /** The DM with `otherId` (made when there is none yet; not audited). Only an active person other than me. */
  openDm(userId: string, otherId: string): Room {
    // the team's chat is off (admin/team-chat.ts): no DM, new or old
    assertTeamChatOn(this.db)
    if (otherId === userId) fail('validation', undefined, { fields: { 'body.userId': 'yourself' } })
    const other = this.db.query("SELECT id FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(otherId)
    if (!other) fail('not_found')
    // a guest and the people of their places only, both ways (auth/guests.ts): anyone else reads as unknown
    if (!sharesPlace(this.db, userId, otherId)) fail('not_found')
    const key = [userId, otherId].sort().join('|')
    const find = () => this.db.query("SELECT id FROM rooms WHERE kind = 'dm' AND dm_key = ?").get(key) as { id: string } | null
    let found = find()
    if (!found) {
      const id = newId(), now = nowIso()
      try {
        this.db.transaction(() => {
          this.db.query("INSERT INTO rooms (id, kind, dm_key, created_by, created_at, activity_at) VALUES (?, 'dm', ?, ?, ?, ?)").run(id, key, userId, now, now)
          const add = this.db.query('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)')
          add.run(id, userId, now)
          add.run(id, otherId, now)
          // not audited: the audit log is the admins' to read, and they must not learn who talks to whom
        })()
      } catch (e) {
        // the other person opened the same DM at the same moment (UNIQUE dm_key): theirs is the one
        if (!find()) throw e
      }
      found = find()!
      this.roomEvent(found.id, 'added')
    } else if (!memberRow(this.db, found.id, userId)) {
      // a DM keeps its two people for good; a row missing here is an inconsistency, not a room to join
      fail('not_found')
    } else {
      // opening a DM I hid: it is in my lists again
      this.unhide(found.id, [userId])
    }
    return this.get(userId, found.id)
  }

  /** A group room of me and `userIds` (active people of this team; not audited). With a name it is a private channel
   * (at least one other person); without one a group DM (at least two others), named after its people in the app, and
   * a group DM of exactly these people that I am in already is opened instead of a second one
   * (docs/decisions/20261117-named-groups-private-channels.md). Everyone in it sees it from its first line. */
  createGroup(userId: string, userIds: readonly string[], name?: string | null, locale: Locale = 'en', inTx?: (roomId: string) => void): Room {
    // the team's chat is off (admin/team-chat.ts): no new group chat or private channel
    assertTeamChatOn(this.db, locale)
    // a guest makes no group chat: a member puts them into one (one group chat at most)
    if (isGuest(this.db, userId)) fail('forbidden')
    const others = [...new Set(userIds)].filter((id) => id !== userId)
    const named = !!name?.trim()
    if (others.length < (named ? 1 : 2)) fail('validation', undefined, { fields: { 'body.userIds': named ? 'at least one other person' : 'at least two other people' } })
    if (!named && others.length + 1 <= ROOM_GROUP_MAX) {
      const everyone = [userId, ...others]
      const same = this.db
        .query(
          `SELECT r.id FROM rooms r WHERE r.kind = 'group' AND r.archived_at IS NULL AND (r.name IS NULL OR TRIM(r.name) = '')
             AND (SELECT COUNT(*) FROM room_members m WHERE m.room_id = r.id) = ?
             AND (SELECT COUNT(*) FROM room_members m WHERE m.room_id = r.id AND m.user_id IN (${everyone.map(() => '?').join(', ')})) = ?
           ORDER BY r.activity_at DESC LIMIT 1`,
        )
        .get(everyone.length, ...everyone, everyone.length) as { id: string } | null
      if (same) {
        this.unhide(same.id, [userId])
        return this.get(userId, same.id)
      }
    }
    if (others.length + 1 > ROOM_GROUP_MAX) fail('validation', undefined, { fields: { 'body.userIds': `at most ${ROOM_GROUP_MAX} people` } })
    this.assertActive(others)
    // it lands in up to 99 people's lists: the same budget as sending, and at most GROUPS_PER_HOUR an hour
    const t = Date.now()
    const made = (this.groupsMade.get(userId) ?? []).filter((x) => x > t - HOUR_MS)
    if (made.length >= GROUPS_PER_HOUR) {
      const wait = Math.max(1, Math.ceil((made[0]! + HOUR_MS - t) / 1000))
      fail('rate_limited', tr(named ? 'roomChannelLimit' : 'roomGroupLimit', locale, { n: String(GROUPS_PER_HOUR), minutes: String(Math.ceil(wait / 60)) }), { retryAfter: wait })
    }
    this.takeSendToken(userId)
    made.push(t)
    this.groupsMade.set(userId, made)
    const id = newId(), now = nowIso()
    this.db.transaction(() => {
      // a guest already in another group chat is refused (409 guest_one_place); else this one becomes theirs, in this write
      for (const g of guestsAmong(this.db, others)) claimGuestRoom(this.db, g, id, locale)
      this.db.query("INSERT INTO rooms (id, kind, created_by, created_at, activity_at, name) VALUES (?, 'group', ?, ?, ?, ?)").run(id, userId, now, now, name?.trim() || null)
      const add = this.db.query('INSERT INTO room_members (room_id, user_id, joined_at) VALUES (?, ?, ?)')
      for (const u of [userId, ...others]) add.run(id, u, now)
      const line = this.eventLine(id, userId, { type: 'created', userIds: others }, now)
      // one quiet Activity line for each person put in, never a push (docs/decisions/20261202-activity-quiet-cleanup.md)
      const told = notificationsOf(this.ctx)
      for (const u of others) told.roomAdded(u, id, line, now)
      // not audited: the audit log is the admins' to read, and they must not learn who talks to whom
      // (a caller's own step in this same write: a throw rolls back the room, its members and a guest's claim)
      inTx?.(id)
    }).immediate()
    this.roomEvent(id, 'added')
    return this.get(userId, id)
  }

  /** What alerts me besides each room's level (GET /api/rooms `alerts`): thread replies, quiet hours, the time zone. */
  alerts(userId: string): RoomAlertSettings {
    return alertSettings(this.db, getPreferences(this.db, userId), userId)
  }

  /** My level for the room (notifyLevel; null: my default; the older apps' muted: true is 'off', false brings 'off' back
   * to my default) and the room's own name (mayRename: else 403). A name change is an event line. */
  update(userId: string, roomId: string, b: { muted?: boolean; notifyLevel?: RoomNotifyLevel | null; name?: string | null }, locale: Locale = DEFAULT_LOCALE): Room {
    const { room, me } = this.mine(userId, roomId)
    // a guest changes only their own level, never the room's name
    if (b.name !== undefined && isGuest(this.db, userId)) fail('forbidden')
    // a project's room is named after the project (rooms/project-room.ts followNames)
    if (b.name !== undefined) refuseInProjectRoom(this.db, room, locale)
    if (b.name !== undefined) this.rename(userId, room, b.name)
    const level = b.notifyLevel !== undefined ? b.notifyLevel : b.muted === true ? 'off' : b.muted === false ? (ownLevel(me) === 'off' ? null : ownLevel(me)) : undefined
    if (level !== undefined) {
      setOwnLevel(this.db, roomId, userId, level)
      this.roomEvent(roomId, 'updated', new Set([userId]))
      // a push of this room that waits or is on its way is checked again (rooms/alerts.ts noticeWanted)
      cancelPushUser(this.ctx, userId)
      // muted or not, a counted row of it moves between the Inbox's room part and the rest (notifications/service.ts
      // roomUnreadCount): the count is read again
      if ((level === 'off') !== !!me.muted && countedUnreadIn(this.db, userId, roomId)) this.notifySignal(userId)
    }
    return this.get(userId, roomId)
  }

  setMuted(userId: string, roomId: string, muted: boolean): Room {
    return this.update(userId, roomId, { muted })
  }

  /** Hide the room from my own lists, or show it again (docs/DECISIONS.md "대화 숨기기"). A DM, a team room or the
   * everyone room: a group chat is left instead (403 to hide one; showing one is nothing to do). The same again changes
   * nothing. Nobody else is told; my windows and devices get the room (room.updated). Not audited. */
  setHidden(userId: string, roomId: string, hidden: boolean): Room {
    const { room, me } = this.mine(userId, roomId)
    if (hidden && !hideable(room.kind)) fail('forbidden')
    // hiding it unpins it ("Pinned conversations"): shown again, it is in its place by activity. Hidden already: a pin an
    // older build kept goes too (it never shows)
    const unpin = () => this.db.query('DELETE FROM room_pins WHERE user_id = ? AND room_id = ?').run(userId, roomId)
    if (hidden && me.hidden_at) unpin()
    if (hidden && !me.hidden_at) {
      this.db.transaction(() => {
        this.db.query('UPDATE room_members SET hidden_at = ? WHERE room_id = ? AND user_id = ? AND hidden_at IS NULL').run(nowIso(), roomId, userId)
        unpin()
      })()
      this.roomEvent(roomId, 'updated', new Set([userId]))
      // a push of this room that waits or is on its way is checked again: a hidden room pushes nothing (alerts.ts)
      cancelPushUser(this.ctx, userId)
      // its rows leave the Inbox (rooms/inbox.ts): when one counted, the count is read again
      if (countedUnreadIn(this.db, userId, roomId)) this.notifySignal(userId)
    } else if (!hidden) this.unhide(roomId, [userId])
    return this.get(userId, roomId)
  }

  /** Pin the room to the top of my own 대화 list (docs/DECISIONS.md "Pinned conversations"; "상단에 고정"). A member's
   * own: nobody else is told, and it changes nothing about who sees the room. Pinned already: kept as it was (its place
   * does not move). A hidden room: 409 (hiding unpins, so a room is never both). At most ROOM_PINS_MAX (409). Only my
   * windows get the room (room.updated). */
  pin(userId: string, roomId: string, locale: Locale = DEFAULT_LOCALE): Room {
    const { me } = this.mine(userId, roomId)
    if (me.hidden_at) fail('conflict', tr('roomPinHidden', locale), { params: { reason: 'room_hidden' } })
    if (pinOf(this.db, roomId, me)) return this.get(userId, roomId)
    // the pins that show (pinOf) of rooms I am still in: a pin leaves with its member row (a deleted person's DM is the
    // exception), and one an older build left does not count
    const n = (this.db.query(`SELECT COUNT(*) n FROM room_pins p JOIN room_members m ON m.room_id = p.room_id AND m.user_id = p.user_id
      JOIN rooms r ON r.id = p.room_id AND r.archived_at IS NULL WHERE p.user_id = ? AND ${PIN_COUNTS_SQL}`).get(userId) as { n: number }).n
    if (n >= ROOM_PINS_MAX) fail('conflict', tr('roomPinsFull', locale, { n: String(ROOM_PINS_MAX) }), { params: { reason: 'room_pins_full' } })
    // one pin a millisecond after my last at most: two pins in the same instant still keep their order
    const last = (this.db.query('SELECT MAX(pinned_at) t FROM room_pins WHERE user_id = ?').get(userId) as { t: string | null }).t
    let at = new Date().toISOString()
    if (last && at <= last) at = new Date(Date.parse(last) + 1).toISOString()
    // (a pin an older build left, which does not show, is replaced)
    this.db.query('INSERT INTO room_pins (user_id, room_id, pinned_at) VALUES (?, ?, ?) ON CONFLICT (user_id, room_id) DO UPDATE SET pinned_at = excluded.pinned_at').run(userId, roomId, at)
    this.roomEvent(roomId, 'updated', new Set([userId]))
    return this.get(userId, roomId)
  }

  /** "고정 해제": not pinned, nothing changes (and nothing is sent). */
  unpin(userId: string, roomId: string): Room {
    this.mine(userId, roomId)
    if (this.db.query('DELETE FROM room_pins WHERE user_id = ? AND room_id = ?').run(userId, roomId).changes) this.roomEvent(roomId, 'updated', new Set([userId]))
    return this.get(userId, roomId)
  }

  /** These members' hidden mark goes (those who had one get the room in all their windows, unless `publish` is false:
   * the caller sends it). Returns who had one. */
  unhide(roomId: string, userIds: readonly string[], publish = true): Set<string> {
    const back = new Set<string>()
    if (!userIds.length) return back
    const ids = [...new Set(userIds)]
    for (const r of this.db.query(`UPDATE room_members SET hidden_at = NULL WHERE room_id = ? AND hidden_at IS NOT NULL AND user_id IN (${ids.map(() => '?').join(',')}) RETURNING user_id`).all(roomId, ...ids) as { user_id: string }[]) back.add(r.user_id)
    if (publish && back.size) this.roomEvent(roomId, 'updated', back)
    // its rows are in the Inbox again (rooms/inbox.ts): when one counts, the count is read again
    for (const u of back) if (countedUnreadIn(this.db, u, roomId)) this.notifySignal(u)
    return back
  }

  /** '' or null: back to the server's name; a team room given its group's own name follows the group again. Team rooms
   * and the everyone room: audited (room.rename), as their other changes are; a group chat not. A group room that has a
   * name is a private channel and keeps one: emptying it is refused (400 validation), so a channel never turns back
   * into a group DM; a group DM can still be given a name (docs/decisions/20261117-named-groups-private-channels.md). */
  private rename(userId: string, room: RoomRow, raw: string | null) {
    if (!mayRename(this.db, room, userId)) fail('forbidden')
    let name = raw?.trim() || null
    if (!name && room.kind === 'group' && room.name?.trim()) fail('validation', undefined, { fields: { 'body.name': 'a private channel needs a name' } })
    if (name && room.kind === 'team' && name === groupName(this.db, room)) name = null
    if ((room.name ?? null) === name) return
    // each rename is a line in the room: the same budget as sending
    this.takeSendToken(userId)
    const now = nowIso()
    const line = this.db.transaction(() => {
      this.db.query('UPDATE rooms SET name = ? WHERE id = ?').run(name, room.id)
      if (room.kind !== 'group') audit(this.db, { actor: userId, action: 'room.rename', target: room.id, detail: { kind: room.kind, name } })
      return this.eventLine(room.id, userId, { type: 'renamed', name }, now)
    })()
    this.roomEvent(room.id, 'updated')
    this.messageEvent('room.message', messageRow(this.db, room.id, line)!)
  }

  /**
   * Someone new joined the team (an invite: auth/accounts.ts acceptInvite; the team link: auth/team-links.ts; an
   * admin's "Add directly", at the first sign-in: onboarding/member-welcome.ts firstSignIn). One line in the everyone
   * room, written as them: "QA D joined the team", so the others can say hello. No notice and no push (an event line
   * is never unread: rooms/inbox.ts), and the room keeps its place in the lists. They are put in the room first, so
   * they see their own line. Never throws: the join itself has worked.
   */
  memberJoined(userId: string): void {
    // a guest is not in the everyone room: no line there about them
    if (isGuest(this.db, userId)) return
    try {
      this.syncFor(userId)
      const room = this.db.query("SELECT id FROM rooms WHERE kind = 'all' AND archived_at IS NULL").get() as { id: string } | null
      if (!room) return
      const line = this.db.transaction(() => this.eventLine(room.id, userId, { type: 'joined' }, nowIso()))()
      this.messageEvent('room.message', messageRow(this.db, room.id, line)!)
    } catch (e) { this.ctx.log.warn('the join line was not written', { err: e }) }
  }

  // ---------------- group chats: who is in one ----------------
  /** Add people to a group chat I am in (any member). Those already in it are skipped; the others see the room from
   * now on (visible_from_seq = the room's last seq, as in a team room) and the line that says they were invited. */
  invite(userId: string, roomId: string, userIds: readonly string[], locale: Locale = DEFAULT_LOCALE): Room {
    const { room } = this.mine(userId, roomId)
    // a team room follows its group and the everyone room the team; a DM keeps its two (the app makes a new group chat)
    if (room.kind !== 'group') fail('forbidden')
    // a project's room: its people are the project's (Manage people on the project)
    refuseInProjectRoom(this.db, room, locale)
    const ids = [...new Set(userIds)].filter((id) => id !== userId)
    if (!ids.length) fail('validation', undefined, { fields: { 'body.userIds': 'nobody to add' } })
    this.assertActive(ids)
    // a guest adds nobody: their group chat's people are in it already, and their project's people are not theirs to
    // bring in (docs/DECISIONS.md "Guests: one group chat and one project")
    if (isGuest(this.db, userId)) fail('forbidden')
    const inRoom = new Set(members(this.db, roomId).map((m) => m.user_id))
    const fresh = ids.filter((id) => !inRoom.has(id))
    if (!fresh.length) return this.get(userId, roomId)
    if (inRoom.size + fresh.length > ROOM_GROUP_MAX) fail('validation', undefined, { fields: { 'body.userIds': `at most ${ROOM_GROUP_MAX} people` } })
    this.takeSendToken(userId)
    const line = this.db.transaction(() => {
      // a guest is in one group chat at most (auth/guests.ts): one already in another is refused (409 guest_one_place),
      // else this one becomes theirs, checked in the same write as the insert
      for (const g of guestsAmong(this.db, fresh)) claimGuestRoom(this.db, g, roomId, locale)
      return this.addInTx(roomId, userId, fresh)
    }).immediate()
    this.announceAdded(roomId, fresh, line)
    // one quiet Activity line for each person added, never a push (docs/decisions/20261202-activity-quiet-cleanup.md)
    const told = notificationsOf(this.ctx)
    for (const u of fresh) told.roomAdded(u, roomId, line)
    return this.get(userId, roomId)
  }
  /** Put people into a group chat inside the caller's write (no events): their member rows and the "added" line by
   * `actorId`. The caller sends announceAdded after the commit. */
  addInTx(roomId: string, actorId: string, ids: readonly string[]): string {
    // a project's room: its people are put in by the sync alone (rooms/project-room.ts), never by an invite or a guest link
    refuseInProjectRoom(this.db, { id: roomId, kind: 'group' }, DEFAULT_LOCALE)
    const now = nowIso()
    const add = this.db.query('INSERT INTO room_members (room_id, user_id, joined_at, last_read_seq, visible_from_seq) SELECT id, ?, ?, last_seq, last_seq FROM rooms WHERE id = ?')
    for (const u of ids) add.run(u, now, roomId)
    return this.eventLine(roomId, actorId, { type: 'added', userIds: [...ids] }, now)
  }
  /** After addInTx's commit: the room for the new people, the new members for the others, the line for everyone. */
  announceAdded(roomId: string, ids: readonly string[], line: string): void {
    const added = new Set(ids)
    this.roomEvent(roomId, 'added', added)
    const r = roomRow(this.db, roomId)!
    const rules = rulesOnce(this.db)
    this.fanout(roomId, (m) => (added.has(m.user_id) ? null : { type: 'room.updated', data: { roomId, change: 'members', room: roomOut(this.db, r, m, undefined, rules) } }))
    this.messageEvent('room.message', messageRow(this.db, roomId, line)!)
  }

  /** Leave a group chat (team rooms and the everyone room follow the groups, a DM keeps its two: 403). */
  leave(userId: string, roomId: string, locale: Locale = DEFAULT_LOCALE): void {
    const { room } = this.mine(userId, roomId)
    if (room.kind !== 'group') fail('forbidden')
    // a project's room: leaving it is leaving the project (POST /api/projects/:id/leave)
    refuseInProjectRoom(this.db, room, locale)
    this.dropMembers(room.id, [{ userId, actor: userId, event: { type: 'left' } }])
  }

  /** Take `targetId` out of a group chat: its manager may, and so may an owner or admin who is in it; never oneself
   * (that is leaving). Anyone else in it: 403. */
  removeMember(userId: string, roomId: string, targetId: string, locale: Locale = DEFAULT_LOCALE): void {
    const { room } = this.mine(userId, roomId)
    if (room.kind !== 'group') fail('forbidden')
    refuseInProjectRoom(this.db, room, locale)
    if (targetId === userId) fail('validation', undefined, { fields: { 'params.userId': 'yourself: leave the room instead' } })
    if (managerOf(this.db, room) !== userId && !isOwnerOrAdmin(this.db, userId)) fail('forbidden')
    if (!memberRow(this.db, roomId, targetId)) fail('not_found')
    this.dropMembers(room.id, [{ userId: targetId, actor: userId, event: { type: 'removed', userId: targetId } }])
  }

  /** People out of a group chat at once: their member rows and notices go, each of their windows loses the room (and
   * their replay buffer, so nothing of it is replayed), the others get the line and the new members. The last one out
   * archives the room (rows kept; nobody can read them). */
  private dropMembers(roomId: string, out: { userId: string; actor: string | null; event: EventData }[], inTx = false): { lines: string[]; archived: boolean } {
    const now = nowIso()
    const run = () => {
      const lines: string[] = []
      for (const o of out) {
        this.forgetMember(roomId, o.userId)
        // the maker who leaves (or is taken out, or whose account goes) gives up the manager role for good: invited
        // back, they are a member like the others (store.ts managerOf)
        this.db.query("UPDATE rooms SET created_by = NULL WHERE id = ? AND kind = 'group' AND created_by = ?").run(roomId, o.userId)
      }
      const left = (this.db.query('SELECT COUNT(*) n FROM room_members WHERE room_id = ?').get(roomId) as { n: number }).n
      if (!left) {
        this.db.query('UPDATE rooms SET archived_at = ? WHERE id = ? AND archived_at IS NULL').run(now, roomId)
        // its project link goes with it (rooms/project-link.ts), audited by the project only
        dropLinksInTx(this.db, { roomId })
        return { lines, archived: true }
      }
      for (const o of out) lines.push(this.eventLine(roomId, o.actor, o.event, now))
      return { lines, archived: false }
    }
    const r = inTx ? run() : this.db.transaction(run)()
    if (!inTx) this.afterDrop(roomId, out.map((o) => o.userId), r, out[0]?.actor ?? null)
    return r
  }
  private afterDrop(roomId: string, gone: readonly string[], r: { lines: string[]; archived: boolean }, actorId: string | null = null) {
    for (const u of new Set(gone)) {
      this.ctx.services.realtime.forgetReplay(u)
      this.ctx.services.realtime.publish(u, { type: 'room.updated', data: { roomId, change: 'removed', room: null } })
    }
    // a guest out of every place of theirs is switched off (owner decisions 2026-11-14, 2026-11-15)
    afterGuestsLeft(this.ctx, gone, actorId)
    // the room's side chats shared with its people: the people out of it lose them now (chat/side-share.ts)
    try { sideChatsAfterRoomDrop(this.ctx, roomId, gone) } catch (e) { this.ctx.log.warn('side chats after a room leave failed', { err: e }) }
    if (r.archived) return
    const room = roomRow(this.db, roomId)
    const rules = rulesOnce(this.db)
    if (room) this.fanout(roomId, (m) => ({ type: 'room.updated', data: { roomId, change: 'members', room: roomOut(this.db, room, m, undefined, rules) } }))
    for (const id of r.lines) this.messageEvent('room.message', messageRow(this.db, roomId, id)!)
  }

  /** Someone is out of a room: their member row, notices, the threads they followed, their reactions, their pin and their
   * list folder's row of it (chat/nav-folders.ts) there go, and so do the folders they let the AI save new files in
   * there ("이 방에서는 항상 허용", rooms/ai-grants.ts). */
  private forgetMember(roomId: string, userId: string) {
    // their rows of the room leave the Inbox (rooms/inbox.ts): when one counted, the count is read again
    const counted = countedUnreadIn(this.db, userId, roomId)
    dropGrantsOf(this.db, { id: roomId }, userId)
    // (and the old answers hidden from them: joining again works them out again, rooms/history.ts)
    const filed = !!this.db.query('SELECT 1 FROM nav_folder_items WHERE room_id = ? AND user_id = ?').get(roomId, userId)
    for (const t of ['room_members', 'room_notices', 'room_thread_follows', 'room_reactions', 'room_hidden_answers', 'room_pins', 'nav_folder_items']) this.db.query(`DELETE FROM ${t} WHERE room_id = ? AND user_id = ?`).run(roomId, userId)
    // their folder lost a room: their windows read their folders again
    if (filed) this.ctx.services.realtime.publish(userId, { type: 'navFolders.changed', data: { kind: 'rooms' } })
    if (counted) this.notifySignal(userId)
  }

  /** Only active accounts of this team; one that is not (disabled, deleted, unknown) refuses the whole request without
   * saying which (the people list already shows who is active). */
  private assertActive(ids: readonly string[]) {
    if (!ids.length) return
    const n = (this.db.query(`SELECT COUNT(*) n FROM users WHERE status = 'active' AND deleted_at IS NULL AND id IN (${ids.map(() => '?').join(',')})`).get(...ids) as { n: number }).n
    if (n !== ids.length) fail('validation', undefined, { fields: { 'body.userIds': 'not an active person of this team' } })
  }

  /** An event line (store.ts): the room's next seq, written by `actorId` (who did it), inside the caller's transaction.
   * It does not move the room's activity: a rename does not bring a room to the top of the list. */
  private eventLine(roomId: string, actorId: string | null, e: EventData, now: string): string {
    const id = newId()
    const seq = (this.db.query('UPDATE rooms SET last_seq = last_seq + 1 WHERE id = ? RETURNING last_seq').get(roomId) as { last_seq: number }).last_seq
    this.db.query(`INSERT INTO room_messages (id, room_id, seq, author_kind, author_id, visibility, body, mentions, created_at, event)
      VALUES (?, ?, ?, 'user', ?, 'room', '', '[]', ?, ?)`).run(id, roomId, seq, actorId, now, JSON.stringify(e))
    return id
  }

  members(userId: string, roomId: string): RoomMember[] {
    this.mine(userId, roomId)
    return membersOut(this.db, roomId)
  }

  // ---------------- a project's own chat room (rooms/project-room.ts) ----------------
  /** POST /api/projects/:id/room: the project's room, made the first time (its people the project's readers, named after
   * it), for someone who reads the project (else 404 like a missing project). A 0.5.21 link of the project is settled
   * first. When made, every member gets it; when it was there, the caller is put in it if the sync had not yet. */
  openProjectRoom(userId: string, projectId: string, locale: Locale = DEFAULT_LOCALE, listed = false): Room {
    let r: ReturnType<typeof openInTx>
    try {
      r = this.db.transaction(() => openInTx(this.db, userId, projectId, locale, listed)).immediate()
    } catch (e) {
      // the same project's room made at the same moment by another process (the unique index): the write rolled back,
      // theirs is the one
      if (!/UNIQUE constraint failed/.test(String((e as Error)?.message ?? e))) throw e
      r = { roomId: '', created: false, settled: null }
    }
    const roomId = r.roomId || (this.db.query("SELECT room_id FROM room_project_links WHERE project_id = ? AND mode = 'room'").get(projectId) as { room_id: string } | null)?.room_id
    if (!roomId) return fail('not_found')
    if (r.settled) this.afterSettled([r.settled])
    if (r.created) this.roomEvent(roomId, 'added')
    else if (r.listedNow) this.roomEvent(roomId, 'updated')
    if (!r.created && !memberRow(this.db, roomId, userId)) this.sync({ projects: { ids: [projectId] } })
    return this.get(userId, roomId)
  }

  /** POST /api/rooms/:id/make-project (rooms/make-project.ts), inside its write: the disabled and deleted accounts still
   * in this group chat leave it first (the sync's gone-account step, for this room only), so the conversion compares
   * the people who are there. Returns what to tell afterwards (afterGoneDropped). */
  dropGoneInTx(roomId: string): { users: string[]; r: { lines: string[]; archived: boolean } } | null {
    const users = (this.db.query(`SELECT m.user_id FROM room_members m JOIN users u ON u.id = m.user_id WHERE m.room_id = ? AND (u.status <> 'active' OR u.deleted_at IS NOT NULL) ORDER BY m.joined_at, m.user_id`).all(roomId) as { user_id: string }[]).map((r) => r.user_id)
    if (!users.length) return null
    return { users, r: this.dropMembers(roomId, users.map((u) => ({ userId: u, actor: u, event: { type: 'left' as const } })), true) }
  }
  afterGoneDropped(roomId: string, x: ReturnType<Rooms['dropGoneInTx']>) {
    if (x) this.afterDrop(roomId, x.users, x.r)
  }

  /** After the 0.5.21 links were settled (rooms/project-room.ts settleLinkedInTx): each member gets the room as they see
   * it now (a project room, or a plain channel without its project), and a converted room its line. */
  private afterSettled(settled: readonly (ReturnType<typeof settleLinkedInTx>)[]) {
    for (const x of settled) {
      if (!x) continue
      try {
        this.roomEvent(x.roomId, 'updated')
        if (x.state === 'converted') this.messageEvent('room.message', messageRow(this.db, x.roomId, x.line)!)
      } catch (e) { this.ctx.log.warn('a settled project link was not told', { err: e }) }
    }
  }

  /** A project changed in a way its room shows (renamed, repointed, to the trash, back, deleted for good): its room takes
   * the project's name, a project back from the trash gets its people put right (they may have changed meanwhile), and
   * each member gets the room as they see it; while the project is in the trash its room is held, so they lose it from
   * their lists (removed) until it is back. Never throws. */
  projectsChanged(projectIds: readonly string[], rooms: readonly string[] = []) {
    try {
      followNames(this.db, projectIds)
      if (projectIds.length) this.sync({ projects: { ids: projectIds } })
      for (const roomId of new Set([...linkedRoomsOf(this.db, projectIds), ...rooms])) {
        if (isHeld(this.db, roomId)) {
          for (const m of members(this.db, roomId)) {
            this.ctx.services.realtime.forgetReplay(m.user_id)
            this.ctx.services.realtime.publish(m.user_id, { type: 'room.updated', data: { roomId, change: 'removed', room: null } })
          }
        } else this.roomEvent(roomId, 'updated')
      }
    } catch (e) { this.ctx.log.warn('project rooms not told', { err: e }) }
  }

  // ---------------- messages ----------------
  /** A page of the timeline: the newest, one older than a cursor ({s}), one newer than a cursor ({n}: newerCursor), or
   * the page around a message I can see (`around`: a link or a search result older than the newest page). */
  messages(userId: string, roomId: string, o: { cursor?: string; limit?: number; around?: string }): RoomMessagesPage {
    const { me } = this.mine(userId, roomId)
    const older = decodeCursor(o.cursor, ['s'])
    const newer = older ? null : decodeCursor(o.cursor, ['n'])
    if (o.cursor && !(older && /^\d+$/.test(older.s)) && !(newer && /^\d+$/.test(newer.n))) fail('validation', undefined, { fields: { 'query.cursor': 'invalid cursor' } })
    const limit = Math.min(200, Math.max(1, o.limit ?? 50))
    // the timeline: replies that stay in their thread are not in it (listThread)
    // an old answer hidden from me is in it as one line (LIST_SQL, messagesOut), never what is in its thread
    const timeline = (where: string, order: 'ASC' | 'DESC', ...args: number[]) => this.db.query(`SELECT ${MSG_COLS} FROM room_messages m WHERE m.room_id = ? AND ${LIST_SQL} AND ${TIMELINE_SQL} ${where} ORDER BY m.seq ${order} LIMIT ?`)
      .all(roomId, ...seeArgs(me), ...args) as MessageRow[]
    const olderCursor = (first: MessageRow | undefined, more: boolean) => (more && first ? encodeCursor({ s: String(first.seq) }) : null)
    const newerCursor = (last: MessageRow | undefined, more: boolean) => (more && last ? encodeCursor({ n: String(last.seq) }) : null)
    if (newer) {
      const rows = timeline('AND m.seq > ?', 'ASC', Number(newer.n), limit + 1)
      const page = rows.slice(0, limit)
      return { items: messagesOut(this.db, page, me), nextCursor: null, newerCursor: newerCursor(page.at(-1), rows.length > limit) }
    }
    // around a message: only one I can see (anything else is not looked for: the newest page, as for an id that is not
    // there); its place in the timeline, or its thread's first message's for a reply that stays in its thread
    const target = !older && o.around ? messageRow(this.db, roomId, o.around) : null
    if (target && canSee(this.db, target, me)) {
      const at = target.thread_root_id && !target.also_in_room ? target.thread_root_seq ?? target.seq : target.seq
      const after = Math.floor(limit / 2), upTo = limit - after
      const before = timeline('AND m.seq <= ?', 'DESC', at, upTo + 1)
      const later = timeline('AND m.seq > ?', 'ASC', at, after + 1)
      const head = before.slice(0, upTo).reverse(), tail = later.slice(0, after)
      // (newer ones after the page's last: with a page of one, the message itself)
      return { items: messagesOut(this.db, [...head, ...tail], me), nextCursor: olderCursor(head[0], before.length > upTo), newerCursor: newerCursor(tail.at(-1) ?? head.at(-1), later.length > after) }
    }
    const rows = older ? timeline('AND m.seq < ?', 'DESC', Number(older.s), limit + 1) : timeline('', 'DESC', limit + 1)
    const page = rows.slice(0, limit).reverse()
    return { items: messagesOut(this.db, page, me), nextCursor: olderCursor(page[0], rows.length > limit) }
  }

  // ---------------- search ----------------
  /** ⌘K: the messages I can see in my rooms that hold the text (rooms/search.ts). My team rooms and the everyone room are
   * put right first, and their histories opened, as before my AI chat reads them (syncFor). */
  search(userId: string, o: SearchInput): RoomSearchPage {
    this.syncFor(userId)
    return this.onlyOn(searchRoomMessages(this.db, userId, o))
  }
  /** ⌘K: the files sent in my rooms with a message I can see, by name (rooms/search.ts searchRoomFiles); my team rooms'
   * histories opened first, as for the messages. */
  searchFiles(userId: string, o: SearchInput): RoomFileSearchPage {
    this.syncFor(userId)
    return this.onlyOn(searchRoomFiles(this.db, userId, o))
  }

  /** "Files you sent": my own files in my rooms, largest first (rooms/search.ts listMyRoomFiles); my team rooms'
   * histories opened first, as for the search. */
  listMyFiles(userId: string, o: { cursor?: string; limit?: number }): MyRoomFilesPage {
    this.syncFor(userId)
    return this.onlyOn(listMyRoomFiles(this.db, userId, o))
  }

  /** A room's Files list (rooms/search.ts listRoomFiles): a room of mine (mine(): its history opened first, as on
   * read). A room whose files go to a team folder (rooms/team-place.ts: a project's chat room) lists only the files it
   * still keeps itself (room storage: a conversation's files that stayed when it was made a project), and has no list
   * while it keeps none (404, as for a room I am not in: its files are the project's, in Files). */
  listFiles(userId: string, roomId: string, o: { cursor?: string; limit?: number }): RoomFilesPage {
    const { room } = this.mine(userId, roomId)
    if (roomHasTeamPlace(this.db, room)) {
      if (!hasRoomStoredFiles(this.db, room)) return fail('not_found')
      return listRoomFiles(this.db, userId, roomId, o, { roomStoredOnly: true })
    }
    return listRoomFiles(this.db, userId, roomId, o)
  }
  /** ⌘K before anything is typed: the newest files of my rooms (rooms/search.ts recentRoomFiles), my team rooms'
   * histories opened first, as for the search. */
  recentFiles(userId: string): RecentRoomFiles {
    this.syncFor(userId)
    return this.onlyOn(recentRoomFiles(this.db, userId))
  }
  /** While the team's chat is off (admin/team-chat.ts): a page of hits without those of general rooms and DMs. */
  private onlyOn<P extends { items: { roomId: string }[]; rooms: { id: string }[] }>(page: P): P {
    if (!teamChatOff(this.db)) return page
    const off = new Set(page.rooms.map((r) => r.id).filter((id) => roomOff(this.db, id)))
    for (const i of page.items) if (!off.has(i.roomId) && roomOff(this.db, i.roomId)) off.add(i.roomId)
    if (!off.size) return page
    return { ...page, items: page.items.filter((i) => !off.has(i.roomId)), rooms: page.rooms.filter((r) => !off.has(r.id)) }
  }

  /** Team files a person copied in with a phone's attach sheet (rooms/files.ts teamCopy), now sent in message
   * `messageId`: one audit row each (room.team_file), by its team path, with the room as room audits name it (a DM's or
   * group chat's kind only) and how many other members could not open the team file at the send (never who, never the
   * contents). Never throws: the message is sent already. */
  private auditTeamCopies(userId: string, room: RoomRow, messageId: string, fileIds: readonly string[]) {
    try {
      const copies = this.db.query(`SELECT id, team_path FROM room_files WHERE message_id = ? AND team_path IS NOT NULL AND id IN (${fileIds.map(() => '?').join(',')})`).all(messageId, ...fileIds) as { id: string; team_path: string }[]
      if (!copies.length) return
      const others = (this.db.query('SELECT user_id FROM room_members WHERE room_id = ? AND user_id <> ?').all(room.id, userId) as { user_id: string }[]).map((m) => fileOpener(this.ctx, m.user_id))
      for (const f of copies) {
        audit(this.db, { actor: userId, action: 'room.team_file', target: f.team_path, detail: { ...roomAuditRef(room), message: messageId, file: f.id, unable: others.filter((opens) => !opens(f.team_path)).length } })
      }
    } catch (e) { this.ctx.log.warn('room team file audit failed', { err: e }) }
  }

  /** Send as `userId` (the author is always the signed-in person). Same clientMessageId again: the first message. A
   * With threadRootId it is a reply in that message's thread (see the top of this file).
   * `answer` (chat/answer-share.ts only, never a request's body): the message carries an answer of my own AI chat. It
   * mentions nobody (nor "@전체", whatever its text says: "@Name" in the answer is the AI's words), unless the AI's
   * post_to_room sent it (`via: 'ai'`): then the people it picked from the room's members on the server's records, kept
   * as for any send (docs/decisions/20261118-ai-post-real-mentions.md), and "@전체" by the same rule as a person's, read
   * in the person's own part of it. It never quotes a message (replyToId); it may be a reply in a thread (a side
   * chat's answer to a question about a message: threadRootId, never "also to the room"); its files are linked files
   * attached.
   * `carried` (connectors/remote-mcp/rooms.ts only): what an AI app's connection had read, kept for later members. */
  send(userId: string, roomId: string, b: SendInput, o: SendOptions = {}, answer?: SharedAnswerMark, carried?: string | null): RoomMessage {
    const { room, me } = this.mine(userId, roomId)
    const again = this.db.query(`SELECT ${MSG_COLS} FROM room_messages WHERE room_id = ? AND author_id = ? AND client_id = ?`).get(roomId, userId, b.clientMessageId) as MessageRow | null
    if (again) return messagesOut(this.db, [again], memberRow(this.db, roomId, userId)!)[0]!
    if (dmPeerGone(this.db, room)) fail('conflict', tr('roomPeerGone', o.locale ?? DEFAULT_LOCALE))
    // a DM with a guest goes on only while both are in one of that guest's places
    if (!dmPairOk(this.db, room.kind, room.dm_key)) fail('forbidden')
    // a reply goes in a thread or quotes (an older app), never both; "also to the room" is a thread reply's
    if (b.threadRootId && b.replyToId) fail('validation', undefined, { fields: { 'body.replyToId': 'not with threadRootId' } })
    if (b.alsoInRoom && !b.threadRootId) fail('validation', undefined, { fields: { 'body.alsoInRoom': 'only with threadRootId' } })
    // (the AI's post_to_room: its mentions are the person's, in their own part of the message, before the AI's quote)
    const aiPost = answer?.via === 'ai'
    const mayMention = !answer || aiPost
    if (b.mentionsAll && mayMention) this.mayMentionAll(room, userId, answer && !answer.plain ? b.body.slice(0, answer.at) : b.body, o.locale)
    if (!answer) this.takeSendToken(userId)
    if (b.replyToId) {
      const q = messageRow(this.db, roomId, b.replyToId)
      // an event line is not a message to answer
      if (!q || !canSee(this.db, q, me) || q.event) fail('validation', undefined, { fields: { 'body.replyToId': 'not in this room' } })
    }
    let root: MessageRow | null = null
    if (b.threadRootId) {
      root = this.threadRootOf(roomId, b.threadRootId, me)
      if (!root) fail('validation', undefined, { fields: { 'body.threadRootId': 'not a message of this room to answer in a thread' } })
      // an answer card whose thread is its answer's comments in the chat (chat/answer-room-threads.ts, option D step 2)
      // holds no replies of its own: a comment goes through the chat (its audience, its withheld answers, Trina's rule)
      if (commentsLinkOf(this.db, root!.id)) fail('conflict', tr('roomAnswerComments', o.locale ?? DEFAULT_LOCALE), { params: { reason: 'answer_comments' } })
    }
    if (answer && (b.replyToId || b.alsoInRoom || answer.at < 0 || answer.at > b.body.length)) fail('validation')
    // (a new message of the timeline is after everyone's join, so seen by all; a reply as its thread will be once it is
    // in it: store.ts newReplyIn; a mention of someone who will not see it is dropped)
    const mentions = mayMention ? this.validMentions(roomId, userId, b.mentions, root ? newReplyIn(this.db, root) : null, aiPost) : []
    const fileIds = [...new Set(b.fileIds)]
    if (fileIds.length) {
      const n = (this.db.query(`SELECT COUNT(*) n FROM room_files WHERE room_id = ? AND user_id = ? AND message_id IS NULL AND id IN (${fileIds.map(() => '?').join(',')})`).get(roomId, userId, ...fileIds) as { n: number }).n
      if (n !== fileIds.length) fail('validation', undefined, { fields: { 'body.fileIds': 'unknown file' } })
    }
    // team files copied in with a phone's attach sheet (rooms/files.ts teamCopy) were copied with my access then: the
    // send gives them to the whole room, so I must still be able to open each team file now. One I may not open any
    // more: nothing is sent, that copy is removed, and the refusal names it (params.files: the copies taken out, so the
    // app does not put them back in the box)
    if (fileIds.length && !answer) {
      const revoked = roomFilesOf(this.ctx).revokedTeamCopies(userId, roomId, fileIds)
      if (revoked.ids.length) fail('forbidden', tr('roomTeamFileNoAccess', o.locale ?? DEFAULT_LOCALE, { names: revoked.names.join(', ') }), { params: { reason: 'team_file_access', files: revoked.ids.join(',') } })
    }
    // "Show message" (the web app's send only): snapshots built now from the originals with my own access
    const snapshots = answer ? [] : snapshotsAtSend(this.db, b.body, o.showMessages, userId)
    // (a reply that also goes to the room is read by the whole room)
    if (o.linkGate && !o.linkOnly && !answer) this.gateLinks(userId, roomId, b.body, root && !b.alsoInRoom ? newReplyIn(this.db, root) : null, new Set(snapshots.map((x) => x.messageId)), o.locale ?? DEFAULT_LOCALE)
    const now = nowIso(), id = newId()
    // a reply that stays in its thread does not bring the room to the top of the list
    const inTimeline = !root || !!b.alsoInRoom
    let seq = 0
    this.db.transaction(() => {
      seq = (this.db.query(`UPDATE rooms SET last_seq = last_seq + 1${inTimeline ? ', activity_at = ?' : ''} WHERE id = ? RETURNING last_seq`).get(...(inTimeline ? [now, roomId] : [roomId])) as { last_seq: number }).last_seq
      // what it brought in from elsewhere (a shared answer's scope; what an AI app had read: `carried`), for those who
      // join the room later (rooms/history.ts)
      this.db.query(`INSERT INTO room_messages (id, room_id, seq, author_kind, author_id, visibility, body, reply_to_id, mentions, client_id, created_at, thread_root_id, thread_root_seq, also_in_room, mentions_all, answer_at, answer_cut, source_scope, link_previews)
        VALUES (?, ?, ?, 'user', ?, 'room', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(id, roomId, seq, userId, b.body, b.replyToId ?? null, JSON.stringify(mentions), b.clientMessageId, now, root?.id ?? null, root?.seq ?? null, root && b.alsoInRoom ? 1 : 0,
        b.mentionsAll && mayMention ? 1 : 0, answer && !answer.plain ? answer.at : null, answer?.cut && !answer.plain ? 1 : 0, answer ? answer.scope : carried ?? null, writeStored({ snapshots }))
      // a reply: the thread's newest seq on all its rows (who sees the thread goes by it: store.ts seenSeq), and on the
      // root read above, so following and notices of this send go by it too
      if (root && bumpThread(this.db, roomId, root, seq)) root.thread_last_seq = seq
      // where a shared answer came from, in the same step as the message (a reply in a thread starts none)
      if (answer?.from && !root) this.db.query('UPDATE room_messages SET shared_chat_id = ?, shared_message_id = ? WHERE id = ?').run(answer.from.chatId, answer.from.messageId, id)
      // an answer of my own AI chat: audited without its content or anyone's name; a DM's or group chat's id would let
      // admins see who talks to whom, so only its kind (store.ts roomAuditRef)
      if (answer) audit(this.db, { actor: userId, action: 'room.answer_share', target: id, detail: { ...roomAuditRef(room), people: answer.people, confirmed: answer.confirmed ?? answer.people > 0, cut: answer.cut, files: fileIds.length, ...(answer.via ? { via: answer.via } : {}), ...(answer.plain ? { ownWords: true } : {}), ...(answer.openedDm ? { openedDm: true } : {}), ...(mentions.length ? { mentions: mentions.length } : {}), ...(b.mentionsAll && aiPost ? { mentionsAll: true } : {}) } })
      if (fileIds.length) {
        this.db.query(`UPDATE room_files SET message_id = ? WHERE id IN (${fileIds.map(() => '?').join(',')})`).run(id, ...fileIds)
        // the order they were attached in (an upload's row is written when it finishes, so created_at is the finish
        // order): each file's place in fileIds, a repeated id at its first place (the Set above keeps the first) (migration 474)
        const place = this.db.query('UPDATE room_files SET position = ? WHERE id = ? AND message_id = ?')
        fileIds.forEach((fid, i) => place.run(i, fid, id))
      }
      // sending in the room means I have seen the room up to here (KakaoTalk): my read position moves to my message;
      // a reply moves my place in its thread instead (the room may be out of sight, on a phone it is)
      if (root) this.follow(root, userId, seq, mentions)
      else this.db.query('UPDATE room_members SET last_read_seq = ? WHERE room_id = ? AND user_id = ? AND last_read_seq < ?').run(seq, roomId, userId, seq)
    })()
    if (fileIds.length && !answer) this.auditTeamCopies(userId, room, id, fileIds)
    if (root) this.markThreadNoticesRead(userId, roomId, root.id, seq)
    else {
      this.readEvent(roomId, userId)
      this.markNoticesRead(userId, roomId, seq)
    }
    const row = messageRow(this.db, roomId, id)!
    this.messageEvent('room.message', row, this.notify(row))
    if (root) this.afterReply(root, row)
    return messagesOut(this.db, [row], memberRow(this.db, roomId, userId)!)[0]!
  }

  /** The message `rootId` of the room as the first message of a thread `me` may reply in: there, one I see, one that can
   * have a thread (store.ts threadable: in the timeline, not a reply, an event line or a private AI preview) and not
   * deleted. null whatever is wrong (the same answer for each: not there, another room's, not mine to see). Also the
   * check of a shared answer's thread before anything else (chat/answer-share.ts). */
  threadRootOf(roomId: string, rootId: string, me: MemberRow): MessageRow | null {
    const root = messageRow(this.db, roomId, rootId)
    return root && canSee(this.db, root, me) && threadable(root) && !root.deleted_at ? root : null
  }

  /** Inside the reply's transaction: its author follows the thread and has read it up to the reply; the root's author
   * (for an AI answer: the person who asked it) and the people @mentioned in the root follow it from its first reply on
   * (everything after the root is new to them; docs/decisions/20261123-thread-follow-root-mention.md, as in Slack: never
   * "@everyone" in the root); people mentioned in the reply who see it follow it from this reply on. Only people in the
   * room now who see the root. There is no unfollow, so adding them again on each reply (INSERT OR IGNORE) changes
   * nobody's choice. */
  follow(root: MessageRow, authorId: string | null, seq: number, mentioned: readonly string[] = []) {
    const db = this.db, now = nowIso()
    const ms = new Map(members(db, root.room_id).map((m) => [m.user_id, m]))
    const add = db.query('INSERT OR IGNORE INTO room_thread_follows (root_id, user_id, room_id, last_read_seq, created_at) VALUES (?, ?, ?, ?, ?)')
    const may = (u: string | null): u is string => !!u && !!ms.get(u) && canSee(this.db, root, ms.get(u)!)
    if (may(authorId)) {
      add.run(root.id, authorId, root.room_id, seq, now)
      db.query('UPDATE room_thread_follows SET last_read_seq = ? WHERE root_id = ? AND user_id = ? AND last_read_seq < ?').run(seq, root.id, authorId, seq)
    }
    const owner = root.author_kind === 'ai' ? root.asked_by : root.author_id
    if (may(owner)) add.run(root.id, owner, root.room_id, root.seq, now)
    for (const u of JSON.parse(root.mentions || '[]') as string[]) if (may(u)) add.run(root.id, u, root.room_id, root.seq, now)
    for (const u of mentioned) if (may(u)) add.run(root.id, u, root.room_id, seq - 1, now)
  }

  /** After a reply came or went: the root's summary to everyone who sees it, and to the followers their room as they see
   * it now (the threads with new replies count in its badge), the reply's author too: their other windows and devices
   * follow their place in the thread. `added`: the reply that came; a member who sees the thread only since it (they
   * joined after its other messages: store.ts seenSeq) gets its root as a message of the timeline, where it sits by its
   * seq (never unread: it is from before their join). */
  afterReply(root: MessageRow, added?: MessageRow) {
    // (only where a reply opens its thread: store.ts threadsOpenIn; elsewhere the root keeps no newest seq)
    if (added && root.thread_last_seq != null) {
      const before = (this.db.query('SELECT MAX(seq) n FROM room_messages WHERE room_id = ? AND thread_root_id = ? AND id <> ?').get(root.room_id, root.id, added.id) as { n: number | null }).n ?? root.seq
      const links = prepareLinkPreviews(this.db, [root])
      this.fanout(root.room_id, (m) => seesFrom(m) < Math.max(before, root.seq) || !canSee(this.db, root, m) ? null
        : { type: 'room.message', data: { roomId: root.room_id, message: messagesOut(this.db, [root], m, links)[0]! } })
    }
    this.threadEvent(root)
    const followers = new Set((this.db.query('SELECT user_id FROM room_thread_follows WHERE root_id = ?').all(root.id) as { user_id: string }[]).map((r) => r.user_id))
    if (followers.size) this.roomEvent(root.room_id, 'updated', followers)
  }

  /** A message that carries an answer of my own AI chat (sharedAnswer) is not edited: its answer part is the AI's
   * words (409; the app offers no edit there). It can be deleted. */
  edit(userId: string, roomId: string, messageId: string, b: { body: string; mentions: string[]; mentionsAll?: boolean }, locale: Locale = 'en', o: { linkGate?: boolean } = {}): RoomMessage {
    const { me } = this.mine(userId, roomId)
    const m = this.own(roomId, messageId, userId, me)
    if (sharedAnswerOf(m)) fail('conflict', tr('roomSharedAnswerEdit', locale), { params: { reason: 'shared_answer' } })
    // a link the edit adds to a message someone here cannot see: refused (an edit makes no snapshot; a new message can)
    if (o.linkGate) {
      const before = new Set(parseMessageLinks(m.body).map((l) => l.messageId))
      const added = new Set(parseMessageLinks(b.body).map((l) => l.messageId).filter((id) => !before.has(id)))
      if (added.size) {
        const root = m.thread_root_id && !m.also_in_room ? messageRow(this.db, roomId, m.thread_root_id) : null
        this.gateLinks(userId, roomId, b.body, root, new Set(), locale, { edit: true, only: added })
      }
    }
    const mentions = this.validMentions(roomId, userId, b.mentions, m)
    // "@전체" may be kept or taken out; it is added only by a send, which notifies (an edit notifies nobody)
    if (b.mentionsAll && !m.mentions_all) fail('validation', undefined, { fields: { 'body.mentionsAll': 'only a new message can mention everyone' } })
    if (b.mentionsAll && !roomMentionAllIn(b.body)) fail('validation', undefined, { fields: { 'body.mentionsAll': 'no @everyone mention in the text' } })
    // an edit notifies nobody (only a new message does), so a mention added later is quiet
    // a link the edit took out loses its removed mark and its snapshot (an edit never adds one: only a send asks)
    this.db.query('UPDATE room_messages SET body = ?, mentions = ?, mentions_all = ?, edited_at = ?, link_previews = ? WHERE id = ?').run(b.body, JSON.stringify(mentions), b.mentionsAll ? 1 : 0, nowIso(), keptAfterEdit(m.link_previews, b.body), m.id)
    const row = messageRow(this.db, roomId, messageId)!
    this.messageEvent('room.message.updated', row)
    return messagesOut(this.db, [row], me)[0]!
  }

  /** Delete my own message: its text, mentions and files go; the row stays as "deleted". Its notices go too. */
  remove(userId: string, roomId: string, messageId: string): void {
    const { me } = this.mine(userId, roomId)
    const m = this.removable(roomId, messageId, userId, me)
    const now = nowIso()
    let wiped: { id: string; room_id: string }[] = []
    const noticed = this.db.transaction(() => {
      this.db.query("UPDATE room_messages SET body = '', mentions = '[]', mentions_all = 0, deleted_at = ?, link_previews = NULL WHERE id = ?").run(now, m.id)
      // the snapshots other messages hold of it lose its words ("Show message" never outlives a delete)
      wiped = wipeSnapshotsOf(this.db, m.id)
      // an AI answer's "참고한 파일" go with it, and the reactions on it (a deleted message takes none)
      this.db.query('DELETE FROM room_message_sources WHERE message_id = ?').run(m.id)
      this.db.query('DELETE FROM room_reactions WHERE message_id = ?').run(m.id)
      // an app's message: its card goes too, but for the app's name and kind (its sender line); audited (rooms/apps)
      if (m.app_card && !m.author_id) {
        this.db.query("UPDATE room_messages SET app_card = json_object('title', '', 'details', json('[]'), 'app', json_extract(app_card, '$.app')) WHERE id = ?").run(m.id)
        const room = roomRow(this.db, roomId)!
        audit(this.db, { actor: userId, action: 'room_app.message_delete', target: m.id, detail: { ...roomAuditRef(room), ...(room.kind === 'team' || room.kind === 'all' ? { appId: m.app_id } : {}) } })
      }
      if (m.author_kind === 'ai' && m.asked_by !== userId) audit(this.db, { actor: userId, action: 'room.ai_delete', target: m.id, detail: roomAuditRef(roomRow(this.db, roomId)!) })
      return [...this.moveRuns(m), ...(this.db.query('DELETE FROM room_notices WHERE source_id = ? AND room_id = ? RETURNING user_id').all(m.id, roomId) as { user_id: string }[]).map((r) => r.user_id)]
    })()
    roomFilesOf(this.ctx).removeForMessage(m.id)
    for (const u of new Set(noticed)) this.notifySignal(u)
    this.messageEvent('room.message.updated', messageRow(this.db, roomId, messageId)!)
    // the messages showing it as a snapshot: their open windows lose its words now, not at the next read
    for (const w of wiped) { const row = messageRow(this.db, w.room_id, w.id); if (row) this.messageEvent('room.message.updated', row) }
    // a reply that goes: its thread has one fewer (the root's summary, the followers' badges)
    const root = m.thread_root_id ? messageRow(this.db, roomId, m.thread_root_id) : null
    if (root) this.afterReply(root)
  }

  /** A deleted message's notices that stand for a run (they held later messages back: rooms/inbox.ts) move to the next
   * message of the run their person may read, so the Inbox keeps the row for the rest; a notice with nothing after it
   * goes with the message (remove). Inside remove's transaction. Returns whose notices moved. */
  private moveRuns(m: MessageRow): string[] {
    const runs = this.db.query('SELECT id, user_id, event_type, last_seq FROM room_notices WHERE source_id = ? AND room_id = ? AND last_seq > ?').all(m.id, m.room_id, m.seq) as { id: string; user_id: string; event_type: string; last_seq: number }[]
    const moved: string[] = []
    for (const n of runs) {
      if (!memberRow(this.db, m.room_id, n.user_id)) continue
      // the next message of the run in the same place: by someone else, for the whole room, and for a mention notice one
      // that mentions them
      const next = this.db.query(`SELECT m.id FROM room_messages m WHERE m.room_id = ? AND m.thread_root_id IS ? AND m.seq > ? AND m.seq <= ?
        AND m.visibility = 'room' AND m.deleted_at IS NULL AND m.event IS NULL AND (m.author_id IS NULL OR m.author_id <> ?) AND (m.author_kind <> 'ai' OR m.asked_by IS NULL OR m.asked_by <> ?)
        AND NOT EXISTS (SELECT 1 FROM room_hidden_answers h WHERE h.room_id = m.room_id AND h.user_id = ? AND h.message_id IN (m.id, m.thread_root_id))
        AND (? = 'room.dm' OR ${MENTIONS_SQL}) ORDER BY m.seq LIMIT 1`).get(m.room_id, m.thread_root_id, m.seq, n.last_seq, n.user_id, n.user_id, n.user_id, n.event_type, n.user_id, n.user_id) as { id: string } | null
      if (next && this.db.query('UPDATE OR IGNORE room_notices SET source_id = ? WHERE id = ?').run(next.id, n.id).changes) moved.push(n.user_id)
    }
    return moved
  }

  // ---------------- threads ----------------
  /** The root of a thread `me` may open: a message of the timeline they see, for the whole room (deleted or not: its
   * replies stay readable). Anything else: 404, the same as a message that is not there. */
  private rootFor(roomId: string, rootId: string, me: MemberRow): MessageRow {
    const root = messageRow(this.db, roomId, rootId)
    if (!root || !canSee(this.db, root, me) || !threadable(root)) return fail('not_found')
    return root
  }

  /** A thread: its root and a page of the replies I can see (the newest `limit`, oldest first; the cursor for older). */
  thread(userId: string, roomId: string, rootId: string, o: { cursor?: string; limit?: number }): RoomThreadPage {
    const { me } = this.mine(userId, roomId)
    const root = this.rootFor(roomId, rootId, me)
    const cur = decodeCursor(o.cursor, ['s'])
    if (o.cursor && (!cur || !/^\d+$/.test(cur.s))) fail('validation', undefined, { fields: { 'query.cursor': 'invalid cursor' } })
    const limit = Math.min(200, Math.max(1, o.limit ?? 50))
    const rows = this.db.query(`SELECT ${MSG_COLS} FROM room_messages m WHERE m.room_id = ? AND m.thread_root_id = ? AND ${LIST_SQL} ${cur ? 'AND m.seq < ?' : ''} ORDER BY m.seq DESC LIMIT ?`)
      .all(...(cur ? [roomId, root.id, ...seeArgs(me), Number(cur.s), limit + 1] : [roomId, root.id, ...seeArgs(me), limit + 1])) as MessageRow[]
    const page = rows.slice(0, limit).reverse()
    return { root: messagesOut(this.db, [root], me)[0]!, items: messagesOut(this.db, page, me), nextCursor: rows.length > limit && page[0] ? encodeCursor({ s: String(page[0].seq) }) : null }
  }

  /** My place in a thread I follow moves forward to seq (never back); its notices up to there count as read. My own
   * windows get the root's summary and the room's badge; nobody else hears of it. */
  markThreadRead(userId: string, roomId: string, rootId: string, seq: number): RoomThreadReadState {
    const { room, me } = this.mine(userId, roomId)
    const root = this.rootFor(roomId, rootId, me)
    // never past the newest reply I can see: the room's counter (and the thread's other people's previews) are not mine
    // to learn
    const newest = (this.db.query("SELECT MAX(seq) s FROM room_messages WHERE room_id = ? AND thread_root_id = ? AND visibility = 'room'").get(roomId, root.id) as { s: number | null }).s
    const to = Math.min(seq, newest ?? root.seq)
    const moved = this.db.query('UPDATE room_thread_follows SET last_read_seq = ? WHERE root_id = ? AND user_id = ? AND last_read_seq < ?').run(to, root.id, userId, to).changes > 0
    this.markThreadNoticesRead(userId, roomId, root.id, to)
    if (moved) {
      this.ctx.services.realtime.publish(userId, { type: 'room.thread', data: { roomId, rootId: root.id, thread: threadSummary(this.db, roomId, root.id, me) } })
      const held = this.held.get(userId)
      if (held) held.add(roomId)
      else this.roomEvent(roomId, 'updated', new Set([userId]))
    }
    const f = this.db.query('SELECT last_read_seq FROM room_thread_follows WHERE root_id = ? AND user_id = ?').get(root.id, userId) as { last_read_seq: number } | null
    return { lastReadSeq: f?.last_read_seq ?? 0, room: roomOut(this.db, room, memberRow(this.db, roomId, userId)!) }
  }

  // ---------------- reactions ----------------
  /** Put my reaction (any one emoji, the route checked it) on a message I can see, or take it off (on: false). The same
   * again changes nothing and costs nothing; a change takes from the sending budget. A message carries at most
   * ROOM_REACTION_EMOJI_MAX different emoji: a new one past that is refused (409), mine on one that is there is not.
   * Event lines, deleted messages and private previews take none. Never a notice or an unread count. */
  react(userId: string, roomId: string, messageId: string, emoji: RoomReactionEmoji, on: boolean, locale: Locale = DEFAULT_LOCALE): { reactions: RoomReaction[] } {
    const { me } = this.mine(userId, roomId)
    const m = messageRow(this.db, roomId, messageId)
    if (!m || !canSee(this.db, m, me)) return fail('not_found')
    if (m.event || m.deleted_at || m.visibility !== 'room') fail('validation', undefined, { fields: { 'params.messageId': 'not a message to react to' } })
    const has = !!this.db.query('SELECT 1 FROM room_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').get(m.id, userId, emoji)
    if (on && !has && !this.db.query('SELECT 1 FROM room_reactions WHERE message_id = ? AND emoji = ?').get(m.id, emoji)) {
      // a new emoji on the message: only while it has fewer than the most (the rows of people still in the room; a
      // person who leaves takes theirs, forgetMember). Checked and written in one go: nothing else runs in between.
      const kinds = (this.db.query('SELECT COUNT(DISTINCT emoji) n FROM room_reactions WHERE message_id = ?').get(m.id) as { n: number }).n
      if (kinds >= ROOM_REACTION_EMOJI_MAX) fail('conflict', tr('roomReactionsFull', locale, { n: String(ROOM_REACTION_EMOJI_MAX) }), { params: { reason: 'reactions_full' } })
    }
    if (has !== on) {
      this.takeSendToken(userId)
      if (on) this.db.query('INSERT OR IGNORE INTO room_reactions (room_id, message_id, user_id, emoji, created_at) VALUES (?, ?, ?, ?, ?)').run(roomId, m.id, userId, emoji, nowIso())
      else this.db.query('DELETE FROM room_reactions WHERE message_id = ? AND user_id = ? AND emoji = ?').run(m.id, userId, emoji)
      this.reactionsEvent(m)
    }
    return { reactions: reactionsOf(this.db, [m.id], me).get(m.id) ?? [] }
  }

  // ---------------- message links (rooms/link-previews.ts) ----------------
  /** The composer's question before a send with message links into this room (or a thread of it): which links I can
   * see that someone who would read my message cannot. Only yes per link, never who or how many; a link I cannot see,
   * one that is not there and one everyone here sees are all left out alike. */
  linkAudience(userId: string, roomId: string, b: { links: { roomId: string; messageId: string; rootId?: string | null }[]; threadRootId?: string }): MessageLinkAudience {
    const { me } = this.mine(userId, roomId)
    this.takeAudienceToken(userId)
    let root: MessageRow | null = null
    if (b.threadRootId) {
      root = this.threadRootOf(roomId, b.threadRootId, me)
      if (!root) return { items: [] }
    }
    const items: MessageLinkAudience['items'] = []
    for (const { m, nth } of this.unseenLinks(userId, roomId, b.links.map((l) => ({ roomId: l.roomId, messageId: l.messageId, rootId: l.rootId ?? null })), root && newReplyIn(this.db, root))) {
      if (nth >= MESSAGE_LINK_PREVIEWS_MAX) { items.push({ messageId: m.id, someoneCannotSee: true, snapshotAllowed: false, why: 'many' }); continue }
      // what "Show message" would store, built as the send would (my own access now)
      const snap = snapshotAllowed(m) ? snapshotOf(this.db, { roomId: m.room_id, messageId: m.id, rootId: null }, userId) : undefined
      items.push({ messageId: m.id, someoneCannotSee: true, snapshotAllowed: !!snap, ...(snap ? { preview: snapshotOut(snap, refsOf(this.db, [snap.authorId, userId]), userId) } : { why: 'kind' as const }) })
    }
    return { items }
  }

  /** The linked messages (of `links`, in order, each once: `nth` its place among them) that I can see and someone who
   * would read my message cannot: the room's other members, or with `root` those who see that thread (for a new reply:
   * the thread as it will be with it, store.ts newReplyIn; for an edit: as it is). A link I cannot
   * see and one that is not there are left out alike. */
  private unseenLinks(userId: string, roomId: string, links: readonly { roomId: string; messageId: string; rootId?: string | null }[], root: MessageRow | null): { m: MessageRow; nth: number }[] {
    let readers = members(this.db, roomId).filter((m) => m.user_id !== userId)
    if (root) readers = readers.filter((m) => canSee(this.db, root, m))
    const out: { m: MessageRow; nth: number }[] = []
    const seen = new Set<string>()
    for (const link of links) {
      const id = link.messageId.toLowerCase()
      if (seen.has(id)) continue
      const nth = seen.size
      seen.add(id)
      const m = messageRow(this.db, link.roomId.toLowerCase(), id)
      const room = m ? roomRow(this.db, m.room_id) : null
      const mine = m ? memberRow(this.db, m.room_id, userId) : null
      // (a link naming the wrong thread shows nothing to anyone; a deleted original shows nothing but that it was deleted)
      if (!m || !room || m.deleted_at || !seesLinked(this.db, { roomId: link.roomId.toLowerCase(), rootId: link.rootId?.toLowerCase() ?? null }, m, room, mine ?? undefined)) continue
      // (the DM's pair check once for every reader: it is the same for each)
      const there = new Map(members(this.db, m.room_id).map((x) => [x.user_id, x]))
      const dmOk = new Map<string, boolean>()
      if (readers.every((r) => seesLinked(this.db, { roomId: m.room_id, rootId: null }, m, room, there.get(r.user_id), dmOk))) continue
      out.push({ m, nth })
    }
    return out
  }

  /** A person's own send or edit (`linkGate`, the send and edit routes; never an AI, app or connector send) without
   * an answer to the box's question: every linked message I can see that someone who reads this message cannot must go
   * with its snapshot (`shown`), else nothing is sent (409 link_not_shared: the app asks, "Show to everyone" or "Send
   * link only"; the owner, 2026-12-14). `only`: an edit checks only the links it adds (it cannot make a snapshot). */
  private gateLinks(userId: string, roomId: string, body: string, root: MessageRow | null, shown: ReadonlySet<string>, locale: Locale, o: { edit?: boolean; only?: ReadonlySet<string> } = {}) {
    if (!body.includes('/rooms/')) return
    const all = parseMessageLinks(body)
    const links = o.only ? all.filter((l) => o.only!.has(l.messageId)) : all
    if (!links.length) return
    const refuse = () => fail('conflict', tr(o.edit ? 'roomLinkEditNotShared' : 'roomLinkNotShared', locale), { params: { reason: 'link_not_shared' } })
    // (more than can be checked: the question is answered with links only; an edit counts the links it adds)
    if (links.length > MESSAGE_LINK_CHECK_MAX) refuse()
    for (const { m } of this.unseenLinks(userId, roomId, links, root)) if (!shown.has(m.id)) refuse()
  }


  /** "Remove preview" on my own message: that link's card goes for everyone (its snapshot's words are deleted). The
   * message is not edited (no "edited" mark). A message that is not mine, an AI answer, an app's card, a shared answer, or
   * a link it does not have: 404. */
  hidePreview(userId: string, roomId: string, messageId: string, linkedId: string): RoomMessage {
    const { me } = this.mine(userId, roomId)
    const m = messageRow(this.db, roomId, messageId)
    if (!m || !canSee(this.db, m, me) || m.author_kind !== 'user' || m.author_id !== userId || m.event || m.app_card || m.deleted_at || sharedAnswerOf(m)) return fail('not_found')
    const id = linkedId.toLowerCase()
    if (!shareLinks(m.body).some((l) => l.messageId === id)) return fail('not_found')
    const s = readStored(m.link_previews)
    const next = writeStored({ hidden: [...new Set([...(s.hidden ?? []), id])], snapshots: (s.snapshots ?? []).filter((x) => x.messageId !== id) })
    this.db.query('UPDATE room_messages SET link_previews = ? WHERE id = ?').run(next, m.id)
    const row = messageRow(this.db, roomId, messageId)!
    this.messageEvent('room.message.updated', row)
    return messagesOut(this.db, [row], me)[0]!
  }

  private takeAudienceToken(userId: string) {
    const now = this.clock()
    const b = this.audienceBudget.get(userId) ?? { tokens: LINK_AUDIENCE_BURST, at: now }
    b.tokens = Math.min(LINK_AUDIENCE_BURST, b.tokens + (now - b.at) / 1000)
    b.at = now
    this.audienceBudget.set(userId, b)
    if (b.tokens < 1) fail('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil(1 - b.tokens)) })
    b.tokens -= 1
  }

  /** One token per new message (a resend of the same clientMessageId above costs none) and per reaction change; a
   * shared answer's request takes its own before its check (chat/answer-share.ts). */
  takeSendToken(userId: string) {
    const now = this.clock()
    const b = this.sendBudget.get(userId) ?? { tokens: SEND_BURST, at: now }
    b.tokens = Math.min(SEND_BURST, b.tokens + ((now - b.at) / 1000) * SEND_PER_SECOND)
    b.at = now
    this.sendBudget.set(userId, b)
    if (b.tokens < 1) fail('rate_limited', undefined, { retryAfter: Math.max(1, Math.ceil((1 - b.tokens) / SEND_PER_SECOND)) })
    b.tokens -= 1
  }

  /** What `userId` may delete: their own message; an AI answer they asked for (a private preview of theirs too, which
   * is how they put one away), or any AI answer they can see when they are an owner or admin in the room. */
  private removable(roomId: string, messageId: string, userId: string, me: MemberRow): MessageRow {
    const m = messageRow(this.db, roomId, messageId)
    // a message an app posted (rooms/apps): whoever manages the room's apps (in a team room or the everyone room its
    // owners and admins; in a 1:1 or a group chat its members), audited
    if (m && m.app_card && !m.author_id && !m.event) {
      if (!canSee(this.db, m, me)) return fail('not_found')
      const room = roomRow(this.db, roomId)!
      if (!mayManageApps(this.db, room, userId)) return fail('forbidden')
      if (m.deleted_at) return fail('conflict')
      return m
    }
    // my own message (own() decides, also for one hidden from me)
    if (m && m.author_kind !== 'ai' && m.author_id === userId) return this.own(roomId, messageId, userId, me, true)
    if (!m || !canSee(this.db, m, me)) return fail('not_found')
    if (m.author_kind !== 'ai') return this.own(roomId, messageId, userId, me, true)
    const role = (this.db.query(`SELECT CASE WHEN guest = 1 THEN 'guest' ELSE role END AS role FROM users WHERE id = ?`).get(userId) as { role: string } | null)?.role
    if (m.asked_by !== userId && role !== 'owner' && role !== 'admin') return fail('forbidden')
    if (m.deleted_at) return fail('conflict')
    return m
  }

  /** My own message, and one I can see now: after leaving a group chat and being invited back the messages from before
   * are out of sight, my own too, so not mine to edit or delete either (joining a team room or the everyone room again
   * shows its history, mine included: rooms/history.ts). */
  private own(roomId: string, messageId: string, userId: string, me: MemberRow, forDelete = false): MessageRow {
    const m = messageRow(this.db, roomId, messageId)
    // my own message hidden from me since I joined again (one I shared from my AI chat, or an AI app sent for me, that
    // used something I cannot open now): not mine to read or edit, but mine to take away (its text is not shown)
    const mineHidden = forDelete && !!m && m.author_kind === 'user' && m.author_id === userId && !m.event && seenSeq(m) > seesFrom(me) && isHiddenFor(this.db, m, userId)
    if (!m || (!canSee(this.db, m, me) && !mineHidden)) return fail('not_found')
    // an event line is nobody's message: its author did something, they did not write it
    if (m.author_kind !== 'user' || m.author_id !== userId || m.event) return fail('forbidden')
    if (m.deleted_at) return fail('conflict')
    return m
  }

  /** "@전체" (docs/DECISIONS.md "@전체"): anyone in a group chat, a team room or a DM (there: the other person); in the
   * everyone room only an owner or admin (it reaches the whole team). The text must show it ("@전체" where a mention may
   * start): what notifies is what the message shows. */
  private mayMentionAll(room: RoomRow, userId: string, body: string, locale?: Locale) {
    if (room.kind === 'all' && !isOwnerOrAdmin(this.db, userId)) fail('forbidden', tr('roomMentionAll', locale ?? DEFAULT_LOCALE), { params: { reason: 'room_mention_all' } })
    if (!roomMentionAllIn(body)) fail('validation', undefined, { fields: { 'body.mentionsAll': 'no @everyone mention in the text' } })
  }

  /** The people picked as mentions, kept only when they are in the room (never myself) and see the message (`seen`: the
   * message as it is once sent or edited, by the room's one rule, canSee), in the order given. A mention of someone who
   * cannot see it is dropped, never stored: it would show as sent and reach nobody (no notice, no push; docs/decisions/
   * 20261217-late-joiner-thread-visibility.md). `active`: also only active accounts (the AI's post_to_room, whose card
   * may have waited while someone's account was turned off). */
  private validMentions(roomId: string, userId: string, ids: readonly string[], seen: SeeMessage | null, active = false): string[] {
    const inRoom = new Map(members(this.db, roomId).map((m) => [m.user_id, m]))
    const ok = (id: string) => !active || !!this.db.query("SELECT 1 FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL").get(id)
    const sees = (id: string) => !seen || canSee(this.db, seen, inRoom.get(id)!)
    return [...new Set(ids)].filter((id) => id !== userId && inRoom.has(id) && ok(id) && sees(id))
  }

  // ---------------- reading ----------------
  markRead(userId: string, roomId: string, seq: number): RoomReadState {
    const { room, me } = this.mine(userId, roomId)
    const from = Math.max(me.last_read_seq, me.visible_from_seq)
    // never past the newest position of the timeline I can see (Room.lastSeq): the room's own counter moves with replies
    // in threads I cannot see and other people's previews
    const to = Math.min(seq, lastSeqFor(this.db, room.id, me))
    if (to > from) {
      this.db.query('UPDATE room_members SET last_read_seq = ? WHERE room_id = ? AND user_id = ? AND last_read_seq < ?').run(to, roomId, userId, to)
      this.readEvent(roomId, userId)
      this.markNoticesRead(userId, roomId, to)
    }
    // the room opened: its "added you" line in Activity has said what it had to (rooms with nothing to read too)
    notificationsOf(this.ctx).roomAddedSeen(userId, roomId)
    const now = memberRow(this.db, roomId, userId)!
    return this.readState(roomId, now)
  }

  /** My read position moved: my own windows and devices get it with my badge for the room. Nobody else is told (no
   * read receipts: docs/DECISIONS.md "스레드와 반응"). */
  readEvent(roomId: string, userId: string) {
    const me = memberRow(this.db, roomId, userId)
    if (!me) return
    this.ctx.services.realtime.publish(userId, { type: 'room.read', data: { roomId, ...this.readState(roomId, me) } })
  }
  /** My position, my badge and whether something unread (a message or a followed reply) still mentions me. */
  private readState(roomId: string, me: MemberRow): RoomReadState {
    const unread = unreadCount(this.db, roomId, me)
    return { lastReadSeq: Math.max(me.last_read_seq, me.visible_from_seq), unreadCount: unread.n, mentioned: unread.mentioned || threadsUnread(this.db, roomId, me).mentioned }
  }

  /** My notices of this room's timeline up to `seq` count as read (the inbox and a pending push follow); a thread's
   * own replies are read in the thread (markThreadNoticesRead). */
  markNoticesRead(userId: string, roomId: string, seq: number) {
    // a notice whose run goes on past seq (it held a later message back: last_seq) stays unread: what came after is not
    // read yet, and no other notice stands for it (rooms/inbox.ts)
    // EXISTS by the message's primary key, per unread notice (a person has few): `source_id IN (SELECT ... WHERE room_id
    // AND seq <= ?)` made SQLite list every message of the room first, on every post and every open (TC-4772)
    const r = this.db.query(`UPDATE room_notices SET read_at = ? WHERE user_id = ? AND room_id = ? AND read_at IS NULL AND (last_seq IS NULL OR last_seq <= ?)
      AND EXISTS (SELECT 1 FROM room_messages m WHERE m.id = room_notices.source_id AND m.room_id = ? AND m.seq <= ? AND ${TIMELINE_SQL})`).run(nowIso(), userId, roomId, seq, roomId, seq)
    if (r.changes) this.notifySignal(userId)
  }
  /** My notices of the replies in this thread up to `seq` count as read. */
  markThreadNoticesRead(userId: string, roomId: string, rootId: string, seq: number) {
    const r = this.db.query(`UPDATE room_notices SET read_at = ? WHERE user_id = ? AND room_id = ? AND read_at IS NULL AND (last_seq IS NULL OR last_seq <= ?)
      AND EXISTS (SELECT 1 FROM room_messages m WHERE m.id = room_notices.source_id AND m.room_id = ? AND m.thread_root_id = ? AND m.seq <= ?)`).run(nowIso(), userId, roomId, seq, roomId, rootId, seq)
    if (r.changes) this.notifySignal(userId)
  }

  // ---------------- notices ----------------
  /** Who a new message alerts: each member's level for the room and the shared rule (shared room-alerts.ts roomAlert;
   * docs/DECISIONS.md "대화방 알림 설정"). By default a DM or group chat message notifies the others (code room.dm: a
   * message for me), an @mention each person mentioned (room.mention), a reply in a thread its followers (room.dm too:
   * the push is the same generic line); a room at 모든 메시지 notifies every message of its timeline, one at 끄기 (or a
   * default of 받지 않음) nothing. Only people who see it. Each such message is a notice (and a push) of its own; an app's
   * message, and one inside a person's quiet hours, only while nothing of that kind is unread in the room (and thread)
   * for the person (Notifications.roomNotice). Inside a person's quiet hours the notice is kept but marked quiet: never pushed.
   * Private messages (the AI's previews) and event lines notify nobody; an AI answer not the person who asked. The
   * notice is the message id only. Returns who got a notice that may ring, and which (Notifications.roomNotice): the
   * room.message to each of them says so (docs/DECISIONS.md "Session markers"). Never throws: it runs before the
   * room.message goes out, and a failure here must not hold the message back from anyone (it is logged, nobody is
   * marked). */
  notify(row: MessageRow): Map<string, RoomNoticeEvent> {
    // hidden rooms that come back with it, first: their windows get the room before the message
    try { this.unhideFor(row) } catch (e) { this.ctx.log.warn('hidden rooms not shown again', { err: e }) }
    try { return this.recordNotices(row) } catch (e) {
      this.ctx.log.warn('room notices not recorded', { err: e })
      return new Map()
    }
  }

  /** Who gets a hidden room back with this new message (docs/DECISIONS.md "대화 숨기기"): its author (they write in it),
   * the person who asked an AI answer (a private preview: RoomAi.ended), and each member who sees it and for whom it is something to read: a message of a
   * DM's timeline (a group chat's too, should one be hidden), a mention of them, a reply in a thread they follow. Nothing
   * else brings a team room or the everyone room back, at any level: a room still hidden makes no notice
   * (recordNotices). Never an event line, a deleted or a private message. */
  private unhideFor(row: MessageRow) {
    // an app's quiet line brings nothing back (rooms/apps: Quiet)
    if (row.visibility !== 'room' || row.deleted_at || row.event || row.app_quiet) return
    const room = roomRow(this.db, row.room_id)
    if (!room) return
    // only the members who hid it (an everyone room may have hundreds of members, few of them hiding it)
    const hidden = (this.db.query('SELECT * FROM room_members WHERE room_id = ? AND hidden_at IS NOT NULL').all(row.room_id) as MemberRow[]).filter((m) => canSee(this.db, row, m))
    if (!hidden.length) return
    const mentioned = new Set(JSON.parse(row.mentions) as string[])
    const followers = row.thread_root_id ? new Set((this.db.query('SELECT user_id FROM room_thread_follows WHERE root_id = ?').all(row.thread_root_id) as { user_id: string }[]).map((r) => r.user_id)) : null
    const direct = (room.kind === 'dm' || room.kind === 'group') && (!row.thread_root_id || !!row.also_in_room)
    const back = hidden.filter((m) => {
      const me = m.user_id
      if (me === row.author_id || (row.author_kind === 'ai' && me === row.asked_by)) return true
      return direct || mentioned.has(me) || !!followers?.has(me)
    })
    this.unhide(row.room_id, back.map((m) => m.user_id))
  }
  private recordNotices(row: MessageRow): Map<string, RoomNoticeEvent> {
    const out = new Map<string, RoomNoticeEvent>()
    // an app's quiet line tells nobody (rooms/apps: Quiet, the paused line)
    if (row.visibility !== 'room' || row.deleted_at || row.event || row.app_quiet) return out
    const room = roomRow(this.db, row.room_id)
    if (!room) return out
    const projectRoom = room.kind === 'group' && isProjectRoom(this.db, room.id)
    // a room I still hide (unhideFor did not bring it back) tells me nothing
    const ms = members(this.db, row.room_id).filter((m) => m.user_id !== row.author_id && !(row.author_kind === 'ai' && m.user_id === row.asked_by) && canSee(this.db, row, m) && !m.hidden_at)
    if (!ms.length) return out
    const mentioned = new Set(JSON.parse(row.mentions) as string[])
    const followers = row.thread_root_id ? new Set((this.db.query('SELECT user_id FROM room_thread_follows WHERE root_id = ?').all(row.thread_root_id) as { user_id: string }[]).map((r) => r.user_id)) : null
    const prefs = getPreferencesOf(this.db, ms.map((m) => m.user_id))
    const tz = teamTimeZone(this.db), at = Date.parse(row.created_at)
    const n = notificationsOf(this.ctx)
    for (const m of ms) {
      const p = prefs.get(m.user_id)!
      const level = roomLevel(room.kind, ownLevel(m), p.roomLevel, projectRoom)
      const alert = roomAlert({
        level, mentioned: mentioned.has(m.user_id) || !!row.mentions_all, reply: !!row.thread_root_id,
        alsoInRoom: !!row.also_in_room, following: !!followers?.has(m.user_id), threadReplies: p.roomThreadReplies,
      })
      // a reply in a thread I follow that does not mention me, with "Replies in threads I'm part of" turned off (on by
      // default, docs/decisions/20261123-thread-replies-default-on.md):
      // still a row in Activity's Threads, as a quiet notice (one per unread run, never pushed, rung or told) that never
      // counts: the person turned these off (docs/AGENTS/plan/20261126-0835-one-activity-followups.md)
      const silentReply = !alert && !!row.thread_root_id && !!followers?.has(m.user_id) && level !== 'off'
      if (!alert && !silentReply) continue
      const event: RoomNoticeEvent = alert === 'mention' ? 'room.mention' : 'room.dm'
      try { if (n.roomNotice(m.user_id, event, row.id, row.room_id, row.created_at, row.thread_root_id, silentReply || inQuietHours(p.quietHours, tz, at), row.seq, !!row.app_id, silentReply)) out.set(m.user_id, event) }
      catch (e) { this.ctx.log.warn('room notice not recorded', { err: e }) }
    }
    return out
  }

  // ---------------- team rooms and the everyone room ----------------
  /** At most every 2 s (list(), the minute tick). */
  syncSoon() {
    if (Date.now() - this.lastSync < 2000) return
    this.syncNow()
  }
  /** `projects`: which project rooms this pass puts right too (rooms/project-room.ts ProjectRoomScope; 'all' also settles
   * the 0.5.21 links); none: the team rooms, the everyone room and gone accounts only. */
  syncNow(projects?: ProjectRoomScope) {
    this.lastSync = Date.now()
    try { this.sync(projects ? { projects } : {}) } catch (e) { this.ctx.log.error('room sync failed', { err: e }) }
  }
  /** Before someone's rooms are read for their AI chat (chat/room-tools.ts): their team rooms and the everyone room put
   * right first when they are out of step (a group left a moment ago is applied before anything is read). */
  syncFor(userId: string) {
    if (this.outOfStep(userId)) this.syncNow()
    this.openHistoriesOf(userId)
  }
  /** This person's team rooms and everyone room whose history is not worked out yet (rooms/history.ts). Never throws. */
  private openHistoriesOf(userId: string) {
    try { openHistories(this.ctx, { userId }) } catch (e) { this.ctx.log.warn('room history not opened', { err: e }) }
  }
  /** Are this person's team rooms and everyone room not what their groups and account say? */
  private outOfStep(userId: string): boolean {
    // a guest is in neither the everyone room nor a team room (no groups)
    const active = !!this.db.query("SELECT 1 FROM users WHERE id = ? AND status = 'active' AND deleted_at IS NULL AND guest = 0").get(userId)
    const want = active ? `SELECT r.id FROM rooms r WHERE r.archived_at IS NULL AND (r.kind = 'all' OR (r.kind = 'team' AND r.group_id IN (SELECT group_id FROM group_members WHERE user_id = ?1)))` : 'SELECT NULL WHERE 0'
    const have = "SELECT m.room_id FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE m.user_id = ?1 AND r.kind IN ('team', 'all')"
    if (!this.db.query("SELECT 1 FROM rooms WHERE kind = 'all'").get()) return true
    return !!this.db.query(`SELECT 1 FROM (SELECT * FROM (${want}) EXCEPT SELECT * FROM (${have})) UNION ALL SELECT 1 FROM (SELECT * FROM (${have}) EXCEPT SELECT * FROM (${want})) LIMIT 1`).get(userId)
  }

  /**
   * Make the team rooms and the everyone room match the groups and the people: a room for every group (except the
   * welcome steps' team group, below) and one for everyone; members = the group's active people / every active person. Someone added joins at the room's last seq
   * (they see the messages from then on); someone removed (left the group, disabled, deleted) loses the room, its
   * notices and their replay buffer. A team room whose group was deleted is archived with no members. Audited.
   * Group chats: who is in one is never changed here, nor any room's own name, except that a disabled or deleted
   * account leaves (an event line, not audited; the last one out archives it).
   * A project's chat room (rooms/project-room.ts), with `projects`: its members = the project's readers for the rooms in
   * that scope (a gone account leaves it on every pass, without a line, and it is never archived for being empty). With
   * 'all' the 0.5.21 linked channels are settled first (after the gone accounts left them).
   */
  sync(o: { projects?: ProjectRoomScope } = {}): void {
    const db = this.db, now = nowIso()
    const added = new Map<string, string[]>(), removed = new Map<string, string[]>()
    // the project rooms' own (audited by their project, not as a team room)
    const pAdded = new Map<string, string[]>(), pRemoved = new Map<string, string[]>()
    const groupOut = new Map<string, { users: string[]; r: { lines: string[]; archived: boolean } }>()
    const settled: ReturnType<typeof settleLinkedInTx>[] = []
    const push = (m: Map<string, string[]>, k: string, v: string) => (m.get(k) ?? m.set(k, []).get(k)!).push(v)
    db.transaction(() => {
      const gone = db.query(`SELECT m.room_id, m.user_id, EXISTS (SELECT 1 FROM room_project_links l WHERE l.room_id = m.room_id AND l.mode = 'room') project_room FROM room_members m JOIN rooms r ON r.id = m.room_id JOIN users u ON u.id = m.user_id
        WHERE r.kind = 'group' AND r.archived_at IS NULL AND (u.status <> 'active' OR u.deleted_at IS NOT NULL) ORDER BY m.room_id, m.joined_at, m.user_id`).all() as { room_id: string; user_id: string; project_room: number }[]
      const byRoom = new Map<string, string[]>()
      for (const g of gone) {
        // a project's room: they are no reader of it any more; out like anyone the project lost (no line, never archived)
        if (g.project_room) { this.forgetMember(g.room_id, g.user_id); push(pRemoved, g.room_id, g.user_id); continue }
        push(byRoom, g.room_id, g.user_id)
      }
      for (const [roomId, users] of byRoom) {
        groupOut.set(roomId, { users, r: this.dropMembers(roomId, users.map((u) => ({ userId: u, actor: u, event: { type: 'left' as const } })), true) })
      }
      // a project's chat room follows the project's readers (rooms/project-room.ts): the 0.5.21 links settled at start,
      // then the rooms in scope put right, bounded to the changed folders' projects except at start
      if (o.projects) {
        const rules = RuleSet.load(db)
        const people = activePeople(db)
        if (o.projects === 'all') for (const roomId of linkedRows(db)) settled.push(settleLinkedInTx(db, roomId, rules, people))
        const add = db.query('INSERT INTO room_members (room_id, user_id, joined_at, last_read_seq, visible_from_seq) SELECT id, ?, ?, last_seq, last_seq FROM rooms WHERE id = ?')
        for (const x of plan(db, o.projects, rules, people)) {
          const fresh = [...x.want].filter((u) => !x.have.has(u)), out = [...x.have].filter((u) => !x.want.has(u))
          for (const u of fresh) { add.run(u, now, x.roomId); push(pAdded, x.roomId, u) }
          for (const u of out) { this.forgetMember(x.roomId, u); push(pRemoved, x.roomId, u) }
          if (fresh.length || out.length) audit(db, { actor: null, action: 'room.members', target: x.projectId, detail: { room: { kind: 'group' }, via: 'project', added: fresh, removed: out } })
        }
      }
      if (!db.query("SELECT 1 FROM rooms WHERE kind = 'all'").get()) {
        const id = newId()
        db.query("INSERT INTO rooms (id, kind, created_at, activity_at) VALUES (?, 'all', ?, ?)").run(id, now, now)
        audit(db, { actor: null, action: 'room.create', target: id, detail: { kind: 'all' } })
      }
      // the welcome steps' team group has no room of its own: the everyone room is the team's one room (docs/DECISIONS.md
      // "One room for the whole team"). A team that has one from before: archived while nobody wrote in it (a written one
      // is kept; messages are never removed, so this settles once)
      const teamGroup = welcomeTeamGroupId(this.ctx)
      if (teamGroup) {
        const r = db.query("SELECT id FROM rooms WHERE kind = 'team' AND group_id = ? AND archived_at IS NULL").get(teamGroup) as { id: string } | null
        if (r && !db.query('SELECT 1 FROM room_messages WHERE room_id = ? AND event IS NULL LIMIT 1').get(r.id)) {
          db.query('UPDATE rooms SET archived_at = ? WHERE id = ?').run(now, r.id)
          unshareRoomSideChatsWithFolders(db, r.id)
          audit(db, { actor: null, action: 'room.archive', target: r.id, detail: { kind: 'team', groupId: teamGroup, reason: 'team_group' } })
        }
      }
      for (const g of db.query("SELECT g.id FROM groups g WHERE NOT EXISTS (SELECT 1 FROM rooms r WHERE r.kind = 'team' AND r.group_id = g.id)").all() as { id: string }[]) {
        if (g.id === teamGroup) continue
        const id = newId()
        db.query("INSERT INTO rooms (id, kind, group_id, created_at, activity_at) VALUES (?, 'team', ?, ?, ?)").run(id, g.id, now, now)
        audit(db, { actor: null, action: 'room.create', target: id, detail: { kind: 'team', groupId: g.id } })
      }
      for (const r of db.query("SELECT id FROM rooms WHERE kind = 'team' AND group_id IS NULL AND archived_at IS NULL").all() as { id: string }[]) {
        db.query('UPDATE rooms SET archived_at = ? WHERE id = ?').run(now, r.id)
        // its side chats shared with its people: their creators' own again (chat/side-share.ts)
        unshareRoomSideChatsWithFolders(db, r.id)
        audit(db, { actor: null, action: 'room.archive', target: r.id, detail: { kind: 'team', reason: 'group_deleted' } })
      }
      // guests (users.guest = 1) are in neither: they reach only their places (auth/guests.ts)
      const want = `SELECT r.id room_id, u.id user_id FROM rooms r JOIN users u ON u.status = 'active' AND u.deleted_at IS NULL AND u.guest = 0 WHERE r.kind = 'all' AND r.archived_at IS NULL
        UNION SELECT r.id, g.user_id FROM rooms r JOIN group_members g ON g.group_id = r.group_id JOIN users u ON u.id = g.user_id AND u.status = 'active' AND u.deleted_at IS NULL AND u.guest = 0
          WHERE r.kind = 'team' AND r.archived_at IS NULL`
      const have = "SELECT m.room_id, m.user_id FROM room_members m JOIN rooms r ON r.id = m.room_id WHERE r.kind IN ('team', 'all')"
      // each side in its own sub-select: compound SELECTs bind left to right (A EXCEPT B UNION C is (A EXCEPT B) UNION C)
      const toAdd = db.query(`SELECT * FROM (${want}) EXCEPT SELECT * FROM (${have})`).all() as { room_id: string; user_id: string }[]
      const toRemove = db.query(`SELECT * FROM (${have}) EXCEPT SELECT * FROM (${want})`).all() as { room_id: string; user_id: string }[]
      const add = db.query('INSERT INTO room_members (room_id, user_id, joined_at, last_read_seq, visible_from_seq) SELECT id, ?, ?, last_seq, last_seq FROM rooms WHERE id = ?')
      for (const a of toAdd) { add.run(a.user_id, now, a.room_id); (added.get(a.room_id) ?? added.set(a.room_id, []).get(a.room_id)!).push(a.user_id) }
      for (const r of toRemove) {
        this.forgetMember(r.room_id, r.user_id)
        ;(removed.get(r.room_id) ?? removed.set(r.room_id, []).get(r.room_id)!).push(r.user_id)
      }
      for (const id of new Set([...added.keys(), ...removed.keys()])) {
        audit(db, { actor: null, action: 'room.members', target: id, detail: { via: 'groups', added: added.get(id) ?? [], removed: removed.get(id) ?? [] } })
      }
    })()
    // the project rooms' people are told like a team room's
    for (const [k, v] of pAdded) for (const u of v) push(added, k, u)
    for (const [k, v] of pRemoved) for (const u of v) push(removed, k, u)
    // a team room's or the everyone room's history opens to who joined it (rooms/history.ts), before they are told:
    // their first list already has it. Then anyone still waiting (an upgrade, a row an older build made), for a while
    let opened: { roomId: string; userId: string }[] = []
    try {
      const r = openHistories(this.ctx, { budgetMs: HISTORY_BUDGET_MS })
      opened = r.changed
      // more than one pass's time (an upgrade with many later members): the rest in short passes a second apart, so
      // the server answers in between
      if (r.left) this.drainHistories()
    } catch (e) { this.ctx.log.warn('room history not opened', { err: e }) }
    for (const [roomId, g] of groupOut) this.afterDrop(roomId, g.users, g.r)
    for (const [roomId, users] of removed) {
      for (const u of users) {
        // events about this room sit in their replay buffer: a window resuming from before now reloads instead
        this.ctx.services.realtime.forgetReplay(u)
        this.ctx.services.realtime.publish(u, { type: 'room.updated', data: { roomId, change: 'removed', room: null } })
      }
    }
    for (const roomId of new Set([...added.keys(), ...removed.keys()])) {
      const fresh = new Set(added.get(roomId) ?? [])
      if (fresh.size) this.roomEvent(roomId, 'added', fresh)
      const room = roomRow(db, roomId)
      const rules = rulesOnce(db)
      if (room) this.fanout(roomId, (m) => (fresh.has(m.user_id) ? null : { type: 'room.updated', data: { roomId, change: 'members', room: roomOut(db, room, m, undefined, rules) } }))
    }
    this.historiesOpened(opened, added)
    if (settled.length) this.afterSettled(settled)
  }

  /** A history that opened (or showed more) for someone already in the room: their windows read its messages again
   * ('members' is the change that makes an open room load its newest page and thread again). */
  private historiesOpened(opened: readonly { roomId: string; userId: string }[], added?: ReadonlyMap<string, string[]>) {
    for (const o of opened) if (!added?.get(o.roomId)?.includes(o.userId)) this.roomEvent(o.roomId, 'members', new Set([o.userId]))
  }

  private drainTimer: ReturnType<typeof setTimeout> | null = null
  private drainHooked = false
  /** Members still waiting for a room's history after a pass: the next short pass in a second (HISTORY_BUDGET_MS each),
   * until none is left. */
  private drainHistories() {
    if (this.drainTimer) return
    if (!this.drainHooked) { this.drainHooked = true; this.ctx.onClose(() => { if (this.drainTimer) clearTimeout(this.drainTimer); this.drainTimer = null }) }
    this.drainTimer = setTimeout(() => {
      this.drainTimer = null
      try {
        const r = openHistories(this.ctx, { budgetMs: HISTORY_BUDGET_MS })
        this.historiesOpened(r.changed)
        if (r.left) this.drainHistories()
      } catch (e) { this.ctx.log.warn('room history not opened', { err: e }) }
    }, 1000)
    ;(this.drainTimer as { unref?: () => void }).unref?.()
  }
}

export function roomsOf(ctx: AppContext): Rooms {
  let s = services.get(ctx)
  if (!s) {
    s = new Rooms(ctx)
    services.set(ctx, s)
    // an AI answer's file links: shown as links only to people who may open the file now (store.ts openableFor)
    setRoomPathCheck(ctx.db, (userId) => fileOpener(ctx, userId))
    setRoomSharedFrom(ctx.db, (viewer, ids) => sharedFromFor(ctx, ids, viewer, (chatId) => !!ctx.db.query('SELECT 1 FROM chats WHERE id = ?').get(chatId) && chatVisibleTo(ctx, viewer, chatId)))
    // a project room's files kept in the team folder, as each viewer may see them now (rooms/file-refs.ts)
    roomFileRefsOf(ctx)
  }
  return s
}

/** Whether `userId` may open a team file now, as a room message's links are checked for them (store.ts openableFor; the
 * share dialog's rows, chat/answer-share.ts): read access, a single-link regular file that is not quarantined. A
 * folder, a missing path and one they may not read are all false. Memoized per path for one check. */
export function fileOpener(ctx: AppContext, userId: string): (rel: string) => boolean {
  const who = loadPrincipal(ctx.db, userId)
  if (!who) return () => false
  const rules = ctx.files.rules()
  const seen = new Map<string, boolean>()
  return (rel) => {
    let ok = seen.get(rel)
    if (ok === undefined) {
      try { const a = authorize(ctx.files.fx, rules, who, rel, 'read'); ok = !a.st?.isDirectory() && !!visiblePath(ctx.files.fx, rules, who, a.rel) } catch { ok = false }
      seen.set(rel, ok)
    }
    return ok
  }
}

/** A group that gets no team room (admin/groups.ts createGroupAs `room: false`: the welcome steps' team group): its
 * room row written archived, inside the group's own transaction, so sync never makes one (one per group, the unique
 * index). Audited like an archive. */
export function noTeamRoom(db: Database, groupId: string) {
  const id = newId(), now = nowIso()
  db.query("INSERT INTO rooms (id, kind, group_id, created_at, activity_at, archived_at) VALUES (?, 'team', ?, ?, ?, ?)").run(id, groupId, now, now, now)
  audit(db, { actor: null, action: 'room.archive', target: id, detail: { kind: 'team', groupId, reason: 'team_group' } })
}

/** The team rooms these people sit in now, as `<roomId> <userId>` (groupFoldersChanged's "in the room before the
 * change": read before the rooms' sync). One query per 500 people. Never throws (an empty set: nobody is told). */
export function teamRoomSeats(ctx: AppContext, userIds: readonly string[]): Set<string> {
  const out = new Set<string>()
  try {
    for (let i = 0; i < userIds.length; i += 500) {
      const part = userIds.slice(i, i + 500)
      const rows = ctx.db.query(`SELECT m.room_id, m.user_id FROM room_members m JOIN rooms r ON r.id = m.room_id
        WHERE r.kind = 'team' AND r.archived_at IS NULL AND m.user_id IN (${part.map(() => '?').join(',')})`).all(...part) as { room_id: string; user_id: string }[]
      for (const r of rows) out.add(`${r.room_id} ${r.user_id}`)
    }
  } catch (e) { ctx.log.warn('team room seats not read', { err: e }) }
  // and the private channels linked to a project they sit in (groupFoldersChanged's second pass)
  for (const seat of linkedRoomSeats(ctx.db, userIds)) out.add(seat)
  return out
}

/**
 * After folder access changed (admin/folders.ts afterAccessChange, after syncRoomsNow): the team rooms whose header Files
 * button (Room.groupFolder, store.ts groupFolderFor) now shows or hides for someone send that member room.updated, each
 * built for them, so the button follows without a reload (QA TC-3848). Bounded twice: only rooms whose group folder is
 * at, under or above a folder whose access changed for someone (`changed`; a folder below it can make it listable,
 * canList), and in those only `seats` (teamRoomSeats, read before the sync) of the people whose access changed: never
 * the room's other members, so a change at the team root costs a check per changed person and room, not per member.
 * Someone not in the room before the change (they joined with it) is skipped: the sync's `added` carries the room as
 * they see it. Someone the sync took out, or no longer an active account, is skipped too. Never throws.
 */
export function groupFoldersChanged(ctx: AppContext, before: { principals: readonly Principal[]; rules: RuleSet }, after: { principals: readonly Principal[]; rules: RuleSet }, changed: readonly string[], seats: ReadonlySet<string>) {
  if (!changed.length || !seats.size) return
  try {
    const db = ctx.db
    const near = (f: string, p: string) => p === '' || f === p || f.startsWith(p + '/') || p.startsWith(f + '/')
    const byRoom = new Map<string, string[]>()
    for (const seat of seats) {
      const [roomId, userId] = seat.split(' ') as [string, string]
      ;(byRoom.get(roomId) ?? byRoom.set(roomId, []).get(roomId)!).push(userId)
    }
    const folderOfRoom = db.query("SELECT f.path FROM rooms r JOIN groups g ON g.id = r.group_id JOIN folders f ON f.id = g.folder_id WHERE r.id = ? AND r.kind = 'team' AND r.archived_at IS NULL")
    const stillIn = db.query('SELECT 1 FROM room_members WHERE room_id = ? AND user_id = ?')
    const was = new Map(before.principals.map((p) => [p.id, p])), now = new Map(after.principals.map((p) => [p.id, p]))
    for (const [roomId, users] of byRoom) {
      const f = (folderOfRoom.get(roomId) as { path: string } | null)?.path
      if (!f || !changed.some((p) => near(f, p))) continue
      const segs = f.split('/')
      const flipped = new Set<string>()
      for (const u of users) {
        const pb = was.get(u), pa = now.get(u)
        if (pb && pa && stillIn.get(roomId, u) && before.rules.canList(pb, segs) !== after.rules.canList(pa, segs)) flipped.add(u)
      }
      if (flipped.size) roomsOf(ctx).roomEvent(roomId, 'updated', flipped)
    }
    // the second pass: a private channel linked to a project (rooms/project-link.ts), for whoever's answer for the
    // project's folder changed, to open it (its Files button) or to save into it (Save to project), bounded the same way
    for (const [roomId, flipped] of linkedSightFlips(db, before, after, changed, seats)) roomsOf(ctx).roomEvent(roomId, 'updated', flipped)
  } catch (e) { ctx.log.warn('team room folder buttons not sent', { err: e }) }
}

/** After groups, roles or accounts changed (admin/folders.ts afterAccessChange): rooms follow at once, and the project
 * rooms whose project folder is at, under or above a folder whose access changed (`paths`). Never throws. */
export function syncRoomsNow(ctx: AppContext, paths: readonly string[] = []) {
  try { roomsOf(ctx).sync(paths.length ? { projects: { paths } } : {}) } catch (e) { ctx.log.error('room sync failed', { err: e }) }
}
