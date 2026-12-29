// Chats, messages, turn control, projects, ask_user answers. Owner: B (server/src/routes/chats.ts).
import { z } from 'zod'
import { UserId, Uuid7 } from '../ids'
import { Access, Effort, EngineId, IsoTime, PageQuery, QueryBool, RelPath, page } from './common'
import { endpoint, empty, stream } from './endpoint'
import { SealedSecret } from './credentials'
import { AudienceSplit, Chat, ChatNotifyLevel, ChatQueue, PeopleMessage, QUEUE_UPLOAD_MAX, QueuedProvenance, type Step, ChatFileVersion, ChatThreadReply, MESSAGE_ATTACHMENTS_MAX, MESSAGE_TEXT_MAX, Message, MessageSources, Project, QueueHeld, SubjectType, UserRef } from './entities'
import { ANSWER_NOTE_MAX, AnswerShareConfirm, AnswerSharePlace, ROOM_FILES_MAX, ROOM_MENTIONS_MAX, ROOM_MESSAGE_MAX, RoomMessage } from './rooms'
import { IntegrationStatus } from './integrations'
import { ProgramPlace, TurnRequest } from './ws'

/** GET /api/chats/:id/files/:fileId: thumb=1 an image's preview, download=1 as an attachment */
/** GET /api/chats/:id/audience: files=0 leaves out a private chat's files list and its key (only the Share dialog needs
 * them; absent: as before, for older apps) */
export const ChatAudienceQuery = z.object({ files: QueryBool.optional() }).strict()
export const ChatFileQuery = z.object({
  thumb: QueryBool.optional(), download: QueryBool.optional(),
  /** an earlier version by its number (ChatFileVersion.version); absent: the newest */
  version: z.coerce.number().int().positive().max(1_000_000).optional(),
})

// ---------------- a chat's file edited in place, with versions (docs/AGENTS/plan/20261121-1206-chat-file-edit-versions.md) ----
/** At most this many characters a save of a chat's text file carries (10 MB of text, as a team file's) */
export const CHAT_FILE_EDIT_MAX = 10 * 1024 * 1024
/** GET /api/chats/:id/files/:fileId/versions: the chain's versions (oldest first) and whether I may edit it now */
export const ChatFileVersions = z.object({
  items: z.array(ChatFileVersion),
  /** a text file (md, txt, csv, html, json) of a chat shared with people (not a project chat), not in the trash, safe
   * operations off, not on the download-only list: the panel offers the pencil and Restore */
  canEdit: z.boolean(),
  /** I may restore a version now (any file type and size: a version's own bytes as the new newest, QA TC-7040): the
   * same as canEdit without the text name and the CHAT_FILE_EDIT_MAX size. Absent from older servers: use canEdit */
  canRestore: z.boolean().optional(),
})
export type ChatFileVersions = z.infer<typeof ChatFileVersions>
/** PUT /api/chats/:id/files/:fileId/content: the whole new text, and the version the editor read */
export const SaveChatFileBody = z.object({
  content: z.string().max(CHAT_FILE_EDIT_MAX),
  /** the head's id when the editor opened (ChatFileVersion.id); someone saved since: the result is `beside` */
  baseVersion: Uuid7.optional(),
})
/** A save or a restore: the new newest version; `beside` when someone else saved after the version the editor read
 * (both are kept: theirs is the one before this in the list, `besideOf`, so the notice names them and opens it);
 * `pruned`: the version numbers this save removed to keep the chain's 20 (the oldest after the first). Absent: none,
 * older servers */
export const ChatFileSaved = z.object({ version: ChatFileVersion, beside: z.boolean(), besideOf: ChatFileVersion.optional(), pruned: z.array(z.number().int().positive()).optional() })
export type ChatFileSaved = z.infer<typeof ChatFileSaved>

// ---------------- an answer sent to a room ("대화방에 보내기") ----------------
export const ShareAnswerToRoomBody = z.object({
  roomId: Uuid7,
  /** one line before the answer ("한마디 덧붙이기"); newlines become spaces */
  note: z.string().max(ANSWER_NOTE_MAX).optional(),
  /** `confirm`, `confirmKey`, `preview`, `attach`: sent by apps from before 2026-12-10, when the button asked first.
   * Accepted and ignored: the press sends at once and attaches nothing (docs/decisions/20261210-answer-share-just-sends.md) */
  confirm: z.number().int().positive().optional(),
  confirmKey: z.string().min(1).max(200).optional(),
  preview: z.boolean().optional(),
  attach: z.array(RelPath).max(ROOM_FILES_MAX).optional(),
  /** a reply in this message's thread instead of a message of the room (a side chat's answer to a question about that
   * message: rooms.ts threadRefOf). It must be a message of the room I see that can have a thread and is not deleted;
   * anything else is 409 `reason: 'thread_root'`, checked before anything else of the request (the sending budget too) */
  threadRootId: Uuid7.optional(),
  /** client-made id: sending the same one again returns the first message */
  clientMessageId: z.string().min(8).max(64),
}).strict()
export const ShareAnswerToRoomResult = z.discriminatedUnion('status', [
  /** `videoAsPage`: a promo video went as its page, its MP4 was not ready (the apps say so) */
  z.object({ status: z.literal('sent'), message: RoomMessage, cut: z.boolean(), videoAsPage: z.literal(true).optional() }),
  /** never answered by the button since 2026-12-10 (it sends on the press); post_to_room's card is built from it */
  AnswerShareConfirm,
])
export type ShareAnswerToRoomResult = z.infer<typeof ShareAnswerToRoomResult>

// ---------------- threads on AI answers in shared chats (docs/decisions/20261116-chat-answer-threads.md) ----------------
/** a reply is at most as long as a room message */
export const CHAT_THREAD_REPLY_MAX = ROOM_MESSAGE_MAX
/** at most this many replies under one answer (409 thread_full) */
export const CHAT_THREAD_MAX = 500
export const ListChatThreadQuery = PageQuery
/** Why I can read a thread but not reply: safe operations are on (or the chat is confidential), the chat is in the
 * trash, or it is not shared any more (its creator still reads it). */
export const ChatThreadReadOnly = z.enum(['safe_ops', 'trash', 'not_shared'])
export type ChatThreadReadOnly = z.infer<typeof ChatThreadReadOnly>
/** A thread: its answer as I see it, a page of replies (without a cursor the newest `limit`, oldest first; nextCursor
 * fetches older ones), whether I may reply, which version of the answer it is (`version`: 1-based index and count of
 * the answer's versions) and whether that version is on the branch the chat shows now (`onShownBranch`). */
export const ChatThreadPage = z.object({
  root: Message,
  replies: z.array(ChatThreadReply),
  nextCursor: z.string().nullable(),
  canReply: z.boolean(),
  readOnlyReason: ChatThreadReadOnly.optional(),
  version: z.object({ index: z.number().int().positive(), count: z.number().int().positive() }),
  onShownBranch: z.boolean(),
  /** the thread holds CHAT_THREAD_MAX replies: no more */
  full: z.boolean(),
  /** who the reply box may mention ("@"): the people who see this thread now (the chat's audience and the answer not
   * hidden from them), never me. Only while I may reply. Older servers omit it (no mentions) */
  people: z.array(UserRef).optional(),
})
export type ChatThreadPage = z.infer<typeof ChatThreadPage>
export const SendChatThreadReplyBody = z.object({
  text: z.string().max(CHAT_THREAD_REPLY_MAX).refine((t) => t.trim().length > 0, { message: 'empty reply' }),
  /** client-made id: sending the same one again returns the first reply */
  clientId: z.string().min(8).max(64),
  /** the people picked with "@" (ids). The server keeps only those who see the thread now, never the sender */
  mentions: z.array(UserId).max(ROOM_MENTIONS_MAX).optional(),
}).strict()
/** the newest reply I have read (one of the thread's) */
export const MarkChatThreadReadBody = z.object({ upTo: Uuid7 }).strict()
// ---------------- a shared chat as a group chat with Trina (docs/decisions/20261210-shared-chat-group-chat.md) -------
/** a people message is at most as long as a room message */
export const PEOPLE_MESSAGE_MAX = ROOM_MESSAGE_MAX
/** The message a send quotes (답장): a message of the conversation (a question or an answer of Trina's) or a people
 * message, of this chat and one I see now (else 404). */
export const ReplyTo = z.object({ kind: z.enum(['message', 'people']), id: Uuid7 }).strict()
export type ReplyTo = z.infer<typeof ReplyTo>
const peopleText = z.string().max(PEOPLE_MESSAGE_MAX).refine((t) => t.trim().length > 0, { message: 'empty message' })
/** POST /api/chats/:id/people-messages: a message to the people of a shared chat (never to Trina). */
export const SendPeopleMessageBody = z.object({
  /** may be empty when the message carries files (a photo sent alone) */
  content: z.string().max(PEOPLE_MESSAGE_MAX).default(''),
  /** client-made id: sending the same one again returns the first message */
  clientId: z.string().min(8).max(64),
  /** the people picked with "@" (ids). The server keeps only those who see the chat now, never the sender */
  mentions: z.array(UserId).max(ROOM_MENTIONS_MAX).optional(),
  /** "@전체" (@everyone; docs/decisions/20261221-comment-mention-everyone.md): tell everyone who sees the chat, each as a
   * mention. The text must show it (roomMentionAllIn, else 400); a chat the whole team sees: owners and admins only (403) */
  mentionsAll: z.boolean().optional(),
  replyTo: ReplyTo.optional(),
  /** its photos and files: uploads of mine in this chat (POST /api/attachments, the same as a message to Trina here), or
   * team files I attached. Kept where the chat's messages to Trina keep theirs */
  attachmentIds: z.array(Uuid7).max(MESSAGE_ATTACHMENTS_MAX).default([]),
  /** the answer it comments on (an answer of this chat I see); null or absent: a comment on the chat itself
   * (docs/decisions/20261211-comments-under-answers.md) */
  answerId: Uuid7.nullable().optional(),
}).strict().refine((b) => b.content.trim().length > 0 || b.attachmentIds.length > 0, { message: 'empty message', path: ['content'] })
/** POST /api/chats/:id/comments/read: I have read the comments under this answer (null: the chat's own) up to now */
export const ReadCommentsBody = z.object({ answerId: Uuid7.nullable() }).strict()
/** PATCH /api/chats/:id/people-messages/:messageId: its author changes the text (and the mentions it keeps) */
export const EditPeopleMessageBody = z.object({ content: peopleText, mentions: z.array(UserId).max(ROOM_MENTIONS_MAX).optional() }).strict()
/** GET /api/chats/:id/people-messages: without a cursor the newest `limit`, oldest first; nextCursor fetches older ones */
export const ListPeopleMessagesQuery = PageQuery
export const PeopleMessagesPage = z.object({ items: z.array(PeopleMessage), nextCursor: z.string().nullable() })
export type PeopleMessagesPage = z.infer<typeof PeopleMessagesPage>
/** PUT /api/chats/:id/notify-level: my level for this shared chat; null goes back to the default (my room default,
 * else the chat's kind) */
export const SetChatNotifyLevelBody = z.object({ level: ChatNotifyLevel.nullable() }).strict()
/** GET /api/chats/:id/mention-people: who "@" may mention here (the people who see the chat now, never me) */
export const ChatMentionPeople = z.object({
  people: z.array(UserRef),
  /** "@전체" is mine to use here (a send's mentionsAll) and tells this many people (under `answerId`: without those the
   * answer is hidden from); absent: not offered (fewer than 2 to tell, or a chat the whole team sees and I am not an
   * owner or admin) */
  everyone: z.number().int().min(2).optional(),
})
/** GET /api/chats/:id/mention-people?answerId=: count "@전체" for the comments under this answer (one of the chat's I
 * see; any other: no `everyone`) */
export const ChatMentionPeopleQuery = z.object({ answerId: Uuid7.optional() })
export type ChatMentionPeople = z.infer<typeof ChatMentionPeople>
/** GET /api/chats/:id/viewers: who else has this shared chat open now (the work card; server chat/people-messages.ts
 * chatWatchers). Polled while the card is shown. */
export const ChatWatchers = z.object({ people: z.array(UserRef) })
export type ChatWatchers = z.infer<typeof ChatWatchers>

/** POST /api/chats/:id/messages/:messageId/undone: the steps of my own answer I took back with Undo (Step.undone). */
export const MarkStepsUndoneBody = z.object({ stepIds: z.array(z.string().max(100)).min(1).max(200) }).strict()
/** POST /api/chats/:id/messages/:messageId/team-offer: the person sent the skill a step offered to the team, or closed
 * the offer (Step.skill.teamOffer; docs/decisions/20261229-team-skill-offer.md). */
export const SetTeamOfferBody = z.object({ stepId: z.string().max(100), outcome: z.enum(['sent', 'dismissed']) }).strict()

// ---------------- an existing chat shared with its project's members ("프로젝트 멤버와 공유") ----------------
export const ShareChatBody = z.object({
  /** the last "confirm"'s `confirmKey`: the person saw who would see it and said yes. The project or its people changed
   * since: "confirm" again with a new key */
  confirmKey: z.string().min(1).max(200).optional(),
  /** answer "confirm" first (the title menu's item: the one question before an irreversible share); without it the
   * chat is shared at once (the press is the approval: docs/decisions/20261210-answer-share-just-sends.md) */
  ask: z.boolean().optional(),
}).strict()
/** A file the chat made in its creator's own folder, as the Share step lists it to the creator: its name, the folder in
 * the Files screen's words ("My files › 견적 › Sincere") and its size. Never sent to anyone else. */
/** `private`: made by an answer that used something a person being added cannot open (QA TC-7370) */
export const ChatMadeFile = z.object({ name: z.string(), place: z.string(), size: z.number().int().nonnegative(), private: z.literal(true).optional() })
export type ChatMadeFile = z.infer<typeof ChatMadeFile>
/** What the people who would start to see a chat would see that they could not before (docs/DECISIONS.md "Share in one
 * press", QA TC-3092): counts of answers and places, never who. `added`: how many people start to see it;
 * `memoryAnswers`: answers that may have used my personal memories; `fileAnswers`: answers that used files (or recorded
 * places) some of them can't open; `accountAnswers`: older answers that may have used my personal accounts (a personal
 * connection or the in-app browser was on then); `places`: other places the chat used that some of them can't open, by
 * name only where I may look (`otherPlaces`: others too); `roomsUnseen`: it read team chat rooms some of them may not be
 * in; `unchecked`: older answers nothing could be checked about (no warning); `earlierFiles`: at a first share, my files
 * from the computer they will see. */
export const ShareCheck = z.object({
  added: z.number().int().nonnegative(),
  memoryAnswers: z.number().int().nonnegative(),
  fileAnswers: z.number().int().nonnegative(),
  accountAnswers: z.number().int().nonnegative(),
  places: z.array(AnswerSharePlace),
  otherPlaces: z.boolean(),
  roomsUnseen: z.boolean(),
  unchecked: z.number().int().nonnegative(),
  earlierFiles: z.number().int().positive().optional(),
  /** files this chat made in my own folder that the people in it can't open (docs/decisions/
   * 20261121-share-chat-files.md): the Share step "Share the files from this chat too?". Only for me, its creator */
  madeFiles: z.array(ChatMadeFile).optional(),
  /** the positions, in the list of people and groups as sent, of the entries just added that bring in someone a warning
   * line is about: the lines name only these (QA TC-7042: a person already in the chat through a group was named).
   * Positions, never ids. Older servers omit it: all the entries being added */
  warnPicks: z.array(z.number().int().nonnegative()).optional(),
  /** the names of up to 5 files those answers read that someone being added can't open (I read them myself): the
   * files line names them (QA TC-7277) */
  fileNames: z.array(z.string()).optional(),
  /** answers that ran commands in the dev environment, which may have used files only I can open (a first share): a
   * warning line, since people added later see them too (QA TC-7262) */
  devAnswers: z.number().int().nonnegative().optional(),
  /** earlier answers that stay hidden from at least one person being added (their records: QA TC-7262) */
  hiddenAnswers: z.number().int().nonnegative().optional(),
  /** the chat has a synced folder (docs/decisions/20261205-folder-sync-solo.md): the people being added see it and its
   * earlier versions too (its history stays across the move to shared/): one grey line says so */
  syncedFolder: z.literal(true).optional(),
})
export type ShareCheck = z.infer<typeof ShareCheck>

export const ShareChatResult = z.discriminatedUnion('status', [
  /** shared now: the chat as I see it (with `shared`) */
  z.object({ status: z.literal('shared'), chat: Chat }),
  /** nothing changed yet (only with `ask`, or a key of another state). `audience`: the project's people (not me) who
   * would see it; `confirmKey`: send it back to share. `reason` 'changed': asked again after a key, something changed
   * meanwhile (the project or its people) */
  z.object({
    status: z.literal('confirm'),
    audience: z.number().int().nonnegative(),
    confirmKey: z.string(),
    reason: z.literal('changed').optional(),
  }),
])
export type ShareChatResult = z.infer<typeof ShareChatResult>

// ---------------- chats ----------------
export const ListChatsQuery = PageQuery.extend({
  /** title / message text search */
  q: z.string().max(200).optional(),
  projectId: Uuid7.optional(),
  /** list the chat trash (deleted within the team's chat retention) instead: my own chats and the shared chats I deleted,
   * each while I may restore it */
  trash: QueryBool.optional(),
  /** only my chats opened from this room's side panel (✦ Trina), newest first */
  sideRoomId: Uuid7.optional(),
  /** only my chats in this list folder of mine (docs/DECISIONS.md "List folders"), newest first; another person's
   * folder answers 404. Not with projectId or trash. */
  folderId: Uuid7.optional(),
  /** only the Trina list's "Other chats" (GET /api/chats/groups `other`, its next pages): my list's chats in no project
   * I can see and in none of my list folders, pinned ones left out. Not with q, projectId, folderId, sideRoomId or trash. */
  other: QueryBool.optional(),
  /** only the shared chats with messages I have not read (Chat.unreadCount: a chat shared with people, or a team
   * project's shared chat I may never have written in), newest first, one page: what marks the rail and the app icon
   * after a reload. Not with q, projectId, folderId, sideRoomId, trash or other. */
  unread: QueryBool.optional(),
  /** only these chats of my list (comma-separated ids, at most 50): the chats my list's continuations came from
   * (Chat.forkParents) that no page has brought yet, so each continuation sits under its own (docs/decisions/
   * 20261127-fork-in-history.md). The list's own rule: never a chat in the trash, one I hid from my list, one I can no
   * longer open, or a shared chat that is not in my list; an id that is none of mine is left out without a word. One
   * answer, no next page. Not with q, projectId, folderId, sideRoomId, trash, other, unread, cursor or limit (400). */
  ids: z.string().max(50 * 37).transform((v) => v.split(',').filter(Boolean)).pipe(z.array(Uuid7).min(1).max(50)).optional(),
})

// ---------------- the Trina list's groups (GET /api/chats/groups) ----------------
/** Project groups in the Trina list: the projects with my activity in the last CHAT_GROUPS_RECENT_DAYS days, at most
 * this many, the most recent first (the rest are behind "All projects"). */
export const CHAT_GROUPS_PROJECTS_MAX = 8
export const CHAT_GROUPS_RECENT_DAYS = 14
/** a project group with no activity of mine for this many days starts folded */
export const CHAT_GROUPS_FOLD_DAYS = 7
/** rows of each group that come with it (`top`), the most recently active first */
export const CHAT_GROUPS_TOP = 3
/** A chat of a group that shows a session marker now (docs/DECISIONS.md "Session markers"): what the marker is made of,
 * so a folded header or a group's "N more" shows the strongest mark of rows that are not in `top`. */
export const ChatMark = Chat.pick({ id: true, runState: true, waiting: true, askSeen: true, waitsFor: true, unseen: true, lastOutcome: true, unreadCount: true })
export type ChatMark = z.infer<typeof ChatMark>
const GroupHead = {
  /** every chat of the group I can open now (never one I cannot), pinned ones left out (they are under `pinned`) */
  count: z.number().int().nonnegative(),
  /** its first CHAT_GROUPS_TOP chats, the most recently active first */
  top: z.array(Chat),
  /** the chats of the group that show a marker now, `top`'s included */
  marked: z.array(ChatMark),
}
export const ChatGroups = z.object({
  /** my pinned chats (the most recently pinned first), as the first page of GET /api/chats has them */
  pinned: z.array(Chat),
  /** my chat list folders in their order (docs/DECISIONS.md "List folders"), each with what I can open in it now */
  folders: z.array(z.object({ id: Uuid7, name: z.string(), position: z.number().int().nonnegative(), ...GroupHead })),
  /** the projects I can see with my activity in the last 14 days, the most recent first, at most 8. A project I cannot
   * see now is never named: my chats in it are in `other`. */
  projects: z.array(z.object({ projectId: Uuid7, name: z.string(), lastActivityAt: IsoTime, folded: z.boolean(), ...GroupHead })),
  /** the projects I can see that are not in `projects` (behind "All projects") */
  projectsMore: z.number().int().nonnegative(),
  /** page 1 of my other chats: in no project I can see and in no folder of mine (the next pages: GET /api/chats?other=1) */
  other: page(Chat),
  /** every project I can see that holds chats I can open (mine, pinned ones too, and its shared chats; never another
   * person's private chat), the most recent first: how many and when the latest was active (the 프로젝트 panel's "2시간 전 · 대화 5"). A project with none is not here. Absent from older
   * servers. */
  projectActivity: z.array(z.object({ projectId: Uuid7, count: z.number().int().nonnegative(), lastActivityAt: IsoTime })).optional(),
})
export type ChatGroups = z.infer<typeof ChatGroups>
export const CreateChatBody = z.object({
  projectId: Uuid7.nullable().optional(),
  /** a side chat of this room (✦ Trina, docs/DECISIONS.md "Trina side chat"): I must be in the room; never with a
   * project (a side chat is mine alone) */
  sideRoomId: Uuid7.optional(),
  title: z.string().max(200).optional(),
  engine: EngineId.optional(),
  model: z.string().max(100).nullable().optional(),
  /** the depth (Effort); null = not chosen. Same rule as engine and model: only people who may pick */
  effort: Effort.nullable().optional(),
  /** "Only me" (docs/DECISIONS.md "Team project chats shared by default"): a chat in a team project starts shared with
   * its members unless this is true; then it is its creator's alone until they share it (POST /api/chats/:id/share).
   * Ignored outside team projects (every other chat is one person's anyway). */
  private: z.boolean().optional(),
})
export const UpdateChatBody = z.object({
  title: z.string().max(200).optional(),
  projectId: Uuid7.nullable().optional(),
  engine: EngineId.optional(),
  model: z.string().max(100).nullable().optional(),
  /** the depth (Effort); null = not chosen. Same rule as engine and model: only people who may pick */
  effort: Effort.nullable().optional(),
  /** "Move out on its own" / "목록에서 따로 두기": a chat I continued from another leaves the chat it sits under in my
   * history and is a row of its own (the "Continued from" line stays). Only null; nothing re-attaches. */
  forkParent: z.null().optional(),
})
/** What the composer may offer this person (GET /api/engines). */
export const ChatEngines = z.object({
  /** owner / admins always; others when Admin > AI engines allows them */
  canChoose: z.boolean(),
  /** the team default (new chats of people who may not pick, and of people without their own default) */
  defaultEngine: EngineId,
  defaultModel: z.string().nullable(),
  /** the team's default depth (null = 보통). Absent from older servers. */
  defaultEffort: Effort.nullable().optional(),
  /** engines this person may pick, with their models; empty when canChoose is false. `effort`: the engine takes a depth
   * (Claude Code with --effort, Codex; not the API engine). `billing`: how this person's connection of the engine is
   * paid, for the model hints: 'limit' = a subscription with usage limits, 'cost' = an API key paid per use. */
  engines: z.array(z.object({ id: EngineId, label: z.string(),
    models: z.array(z.object({ id: z.string(), label: z.string() })),
    effort: z.boolean().optional(),
    /** the levels the engine takes, lowest first (docs/decisions/20261208-engine-picker-t3-style.md). Absent from older
     * servers: Low, Medium, High when `effort` is set */
    efforts: z.array(Effort).max(5).optional(),
    billing: z.enum(['limit', 'cost']).optional() })),
})
export type ChatEngines = z.infer<typeof ChatEngines>
export const DeletedChat = z.object({ id: Uuid7, deletedAt: IsoTime, purgeAt: IsoTime })
/** The longest sentence of "what my group often asks" (docs/DECISIONS.md "Home: what my group often asks"). */
export const OFTEN_ASKED_TEXT_MAX = 80
/** At most this many on Home (3 at first, More shows the rest). */
export const OFTEN_ASKED_ITEMS_MAX = 10
const OftenAskedItems = z.array(z.string().min(1).max(OFTEN_ASKED_TEXT_MAX)).max(OFTEN_ASKED_ITEMS_MAX)
/**
 * GET /api/questions/often-asked: one list for the caller, generic sentences only (never who asked, how many or
 * when). `group`: the caller's one group with a list (its name); `groups`: several of their groups, taking turns;
 * `team`: the whole team's list (no group of theirs has one); `none`: nothing to show (too little data, or the team
 * turned it off).
 */
export const OftenAsked = z.discriminatedUnion('scope', [
  z.object({ scope: z.literal('none'), items: z.array(z.string()).max(0) }).strict(),
  z.object({ scope: z.literal('team'), items: OftenAskedItems }).strict(),
  z.object({ scope: z.literal('groups'), items: OftenAskedItems }).strict(),
  z.object({ scope: z.literal('group'), group: z.string().min(1).max(200), items: OftenAskedItems }).strict(),
])
export type OftenAsked = z.infer<typeof OftenAsked>

// ---------------- messages ----------------
/**
 * GET /api/chats/:id/messages returns the active branch, oldest first. Without a cursor: the newest `limit`
 * messages; nextCursor fetches older ones (prepend). Streaming answers come back with the content saved so far.
 */
/** `through`: show the branch holding this answer, for this read only (the chat's active branch is not changed for anyone:
 * a widening list item opens /c/<chatId>?answer=<messageId>); an id not in the chat, or an answer hidden from the viewer,
 * is ignored (the active branch). Older pages of that view pass it too. */
export const ListMessagesQuery = PageQuery.extend({ through: Uuid7.optional() })
export const MessagesPage = page(Message)

/** The sender's device time zone (IANA, e.g. "Asia/Jakarta"): the screen shows times in it, so the AI gives its times
 * in it too (QA TC-4549, docs/decisions/20261117-ai-times-viewer-zone.md). A name the server does not know is ignored
 * (the team's time zone is used), not refused. */
export const TurnTimeZone = z.string().max(64).optional()

/** PUT /api/chats/:id/waiting: how many of my messages wait in this shared chat for the running answer to end (0: none
 * any more, or they are paused). Said again every 15 s while they wait; the server lets the one who waited longest send
 * first (docs/decisions/20261118-shared-chat-queued-sends.md). Never the text. */
export const PutChatWaitingBody = z.object({ count: z.number().int().min(0).max(50) })
export type PutChatWaitingBody = z.infer<typeof PutChatWaitingBody>

/** POST /api/chats/:id/queued: one of my messages waits for the running answer and goes when it ends (the server sends
 * it). `id` makes it idempotent: the same id again returns the queue as it is (two devices uploading one stored queue).
 * `upload`: from a browser's old stored queue, kept paused ("Send now"), never sent by itself. */
export const AddQueuedBody = z.object({
  id: z.string().regex(/^[0-9A-Za-z-]{8,40}$/),
  content: z.string().max(MESSAGE_TEXT_MAX),
  attachmentIds: z.array(Uuid7).max(MESSAGE_ATTACHMENTS_MAX).default([]),
  lead: z.string().max(MESSAGE_TEXT_MAX).optional(),
  provenance: QueuedProvenance.optional(),
  /** the end of the conversation its sender saw (a shared chat's message goes under the newest end of that branch) */
  after: Uuid7.optional(),
  timeZone: TurnTimeZone,
  upload: z.literal(true).optional(),
  /** an upload's own time of writing (kept for the order); otherwise the server's time */
  createdAt: IsoTime.optional(),
  /** as SendMessageBody: the message it quotes (checked now and again when it is sent) and the people it mentions */
  replyTo: ReplyTo.optional(),
  mentions: z.array(UserId).max(ROOM_MENTIONS_MAX).optional(),
}).refine((b) => b.content.trim().length > 0 || b.attachmentIds.length > 0, { message: 'empty message', path: ['content'] })
export type AddQueuedBody = z.infer<typeof AddQueuedBody>
export const EditQueuedBody = z.object({ content: z.string().max(MESSAGE_TEXT_MAX) })
/** POST /api/chats/:id/queued/send-now: a paused queue goes now (when nothing runs; else when the answer ends), with
 * `extra` (a message just typed) after it */
export const SendQueuedNowBody = z.object({ extra: z.lazy(() => AddQueuedBody).optional() })
/** PUT /api/chats/:id/queued/editing: I am editing one of them (nothing of mine is sent meanwhile; said again every 30 s,
 * forgotten after 90 s) or stopped editing (null) */
export const QueueEditingBody = z.object({ itemId: z.string().max(40).nullable() })
export { QUEUE_UPLOAD_MAX }

export const SendMessageBody = z.object({
  content: z.string().max(MESSAGE_TEXT_MAX),
  /** uploaded via POST /api/uploads or an upload session with target attachment */
  attachmentIds: z.array(Uuid7).max(MESSAGE_ATTACHMENTS_MAX).default([]),
  /** message to answer under; default: the chat's active leaf */
  parentId: Uuid7.nullable().optional(),
  /** without parentId: answer under the newest end of the branch through this message (a shared chat's waiting
   * message: the end its sender last saw; turns that came since are kept, another version someone switched to is not
   * where it lands) */
  after: Uuid7.optional(),
  /** only for people who may pick the engine (Me.user.canChooseEngine); anyone else naming another engine or model
   * than the chat's gets 403 */
  engine: EngineId.optional(),
  model: z.string().max(100).nullable().optional(),
  /** the depth (Effort); null = not chosen. Same rule as engine and model: only people who may pick */
  effort: Effort.nullable().optional(),
  /** client-generated id; resending the same clientMessageId after a reconnect returns the first result (idempotent) */
  clientMessageId: z.string().min(8).max(64),
  /** the people picked with "@" (docs/decisions/20261210-main-box-mentions.md): kept only for people who see the chat
   * now, never the sender; a mention never starts Trina by itself (this send does, as any send). A chat of one person
   * keeps none */
  mentions: z.array(UserId).max(ROOM_MENTIONS_MAX).optional(),
  /** the message this one quotes (답장; ReplyTo). The quote reaches Trina as data, never as the sender's words; a reply
   * to an older or someone else's answer is a new message on the active branch */
  replyTo: ReplyTo.optional(),
  timeZone: TurnTimeZone,
  /** 'search': typed in ⌘K and sent with "Ask Trina" (docs/decisions/20261130-past-chat-search.md): the AI reads short
   * words as "find where this is". An older server ignores it */
  origin: z.enum(['search']).optional(),
  /** what of `content` the app wrote (web lib/provenance.ts): `prefill` the text the app put in the box (a skill form's
   * message, a suggestion, a link's prompt) that the person may have changed: only what they changed or added counts as
   * their typing (server/src/chat/typed-text.ts typedAfterEdit, as an Edit); `notTyped` the app wrote all of it (a
   * suggestion chip, "Ask the AI to fix", a demo question). Neither: all of it is the person's typing. They can only make
   * less of the message count. An older server ignores them */
  prefill: z.string().max(MESSAGE_TEXT_MAX).optional(),
  notTyped: z.literal(true).optional(),
}).refine((b) => b.content.trim().length > 0 || b.attachmentIds.length > 0, { message: 'empty message', path: ['content'] })

/** Response of send / edit / regenerate: the turn is queued; text arrives over the WebSocket. */
export const TurnStarted = z.object({
  /** the new user message (send, edit); null for regenerate */
  userMessage: Message.nullable(),
  /** the new assistant message, status 'streaming', empty content */
  assistantMessage: Message,
  turnId: Uuid7,
  /** 0 = execution slot assigned; n >= 1 = advisory fair-queue rank (not an ETA). */
  queuePosition: z.number().int().nonnegative(),
  queueEpoch: z.string().optional(),
  queueRevision: z.number().int().nonnegative().optional(),
  queueHeld: QueueHeld.optional(),
})
export type TurnStarted = z.infer<typeof TurnStarted>

export const ChatQueueSnapshot = z.object({
  state: z.enum(['queued', 'running', 'idle']),
  turnId: Uuid7.nullable(), messageId: Uuid7.nullable(), position: z.number().int().nonnegative().nullable(),
  epoch: z.string(), revision: z.number().int().nonnegative(),
  held: QueueHeld.optional(),
})
export type ChatQueueSnapshot = z.infer<typeof ChatQueueSnapshot>

export const RegenerateBody = z.object({
  engine: EngineId.optional(),
  model: z.string().max(100).nullable().optional(),
  /** the depth (Effort); null = not chosen. Same rule as engine and model: only people who may pick */
  effort: Effort.nullable().optional(),
  timeZone: TurnTimeZone,
})
/** Edit a user message: adds a sibling user message (same parent) and answers it. Team-folder file changes of the
 * old branch are NOT undone (the UI says so). */
export const EditMessageBody = z.object({
  content: z.string().min(1).max(MESSAGE_TEXT_MAX),
  attachmentIds: z.array(Uuid7).max(MESSAGE_ATTACHMENTS_MAX).default([]),
  engine: EngineId.optional(),
  model: z.string().max(100).nullable().optional(),
  /** the depth (Effort); null = not chosen. Same rule as engine and model: only people who may pick */
  effort: Effort.nullable().optional(),
  clientMessageId: z.string().min(8).max(64),
  timeZone: TurnTimeZone,
})
/** Show another branch: messageId is any message; the chat's active leaf becomes the newest leaf under it. */
export const SelectBranchBody = z.object({ messageId: Uuid7 })
/** POST /api/chats/:id/fork: the end of the branch to copy (the one on screen); absent: the chat's current branch */
export const ForkChatBody = z.object({ leafId: Uuid7.optional() })
export const StopResponse = z.object({ stopped: z.boolean(), turnId: Uuid7.nullable() })

// ---------------- ask_user / browser site confirmation ----------------
/** the longest answer to a question (one text), and the longest of each when it takes several */
export const ASK_ANSWER_MAX = 10_000
export const ASK_ANSWER_ITEM_MAX = 1000
/** a card that asks several (TurnRequest questions; shared/src/ask-questions.ts AskFormValue): each question's answer
 * in order (an option value, the person's own words, several, or null) and the words typed in the message box. The
 * server writes the one text the AI reads from it; only `extra` and a question's typed words count as the person's. */
export const AskFormBody = z.object({
  form: z.array(z.union([z.string().max(ASK_ANSWER_MAX), z.array(z.string().max(ASK_ANSWER_ITEM_MAX)).max(20)]).nullable()).min(1).max(4),
  extra: z.string().max(ASK_ANSWER_MAX).optional(),
}).strict()
export const TurnAnswerBody = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('ask_user'),
    requestId: z.string().min(1).max(100),
    /** null = skipped */
    answer: z.union([z.string().max(ASK_ANSWER_MAX), z.array(z.string().max(ASK_ANSWER_ITEM_MAX)).max(20), AskFormBody]).nullable(),
    /** answered from the message box while it held text the app put there (web lib/provenance.ts, as SendMessageBody):
     * only what the person changed or added counts as their typing; `notTyped`: none of it. They only lower what counts */
    prefill: z.string().max(MESSAGE_TEXT_MAX).optional(),
    notTyped: z.literal(true).optional(),
  }),
  z.object({
    kind: z.literal('browser_site'),
    requestId: z.string().min(1).max(100),
    /** all: "Allow all sites in this profile" on a Chrome site card that offers it (BrowserSiteRequest.allSites);
     * all_profiles: "모든 프로필에 적용" under it, the same for every profile of the person, now and later
     * (docs/decisions/20261130-browser-all-profiles.md), only where the card says so (BrowserSiteRequest.allProfiles):
     * an older server refuses it (400); everything: "Always allow" on a card that says `everything`: every site and the
     * browsing history in all the person's profiles (docs/decisions/20261217-chrome-ext-one-prompt.md) */
    decision: z.enum(['once', 'always', 'all', 'all_profiles', 'everything', 'deny']),
  }),
  /** a dev_env_site card: only the person who owns the turn can answer it (POST /api/turns/:id/answer) */
  z.object({
    kind: z.literal('dev_env_site'),
    requestId: z.string().min(1).max(100),
    /** all: "Allow all sites" (the person's command internet: all sites), only where the card offers it (`full`) */
    decision: z.enum(['once', 'always', 'all', 'deny']),
  }),
])
export type TurnAnswerBody = z.infer<typeof TurnAnswerBody>

/** POST /api/turns/:id/connect: finishing a connect_service card (ConnectServiceRequest). A key never goes through
 * /answer: answers reach the AI and its session file. The AI learns only the outcome (connected, skipped, the tools). */
const ConnectRequestId = z.string().min(1).max(100)
const ConnectProgramBody = z.object({
  items: z.array(z.number().int().min(0).max(19)).min(1).max(20),
  place: ProgramPlace,
  who: z.enum(['me', 'everyone']),
  values: z.array(z.object({ item: z.number().int().min(0).max(19), name: z.string().regex(/^[A-Za-z_][A-Za-z0-9_]{0,63}$/), sealed: SealedSecret })).max(40).optional(),
}).strict()
export const TurnConnectBody = z.discriminatedUnion('action', [
  /** add the connection. A key (bearer / header) comes sealed for 'integration.secret'; a sign-in service is added and
   * then signed in to (state 'sign_in'). A team connection: who may use it, the admin alone or everyone. Again after a
   * failed check: the same connection gets the new key, no second one is made. */
  /** saveAnyway: a key change whose new key could not be checked (`unchecked`), saved on the person's own click */
  /** program: a paste card's Connect (ConnectProgram): the ticked items by index, where they run, who uses them
   * ('everyone' only for an owner or admin, read again here) and the values the person typed, each sealed for
   * 'integration.secret' on its own (a value found in their message is the server's already; one typed here replaces it) */
  z.object({ action: z.literal('connect'), requestId: ConnectRequestId, sealed: SealedSecret.optional(), access: z.enum(['me', 'everyone']).optional(), saveAnyway: z.literal(true).optional(), program: ConnectProgramBody.optional() }),
  /** after signing in at the service, or after Google Drive: the server checks it is connected and tells the AI */
  z.object({ action: z.literal('done'), requestId: ConnectRequestId }),
  /** not now: the AI continues without it */
  /** switchToKey: the service offers no sign-in for apps, and the person pressed 키로 연결하기 (the AI raises a key card) */
  z.object({ action: z.literal('skip'), requestId: ConnectRequestId, switchToKey: z.literal(true).optional() }),
])
export type TurnConnectBody = z.infer<typeof TurnConnectBody>
export const TurnConnectResult = z.object({
  /** connected: done, the card closes. sign_in: added, now sign in (POST /api/integrations/:integrationId/authorize).
   * retry: added but its check failed (lastError says why, in words a person can act on); the card stays for another
   * key. unconfirmed: the key is saved, its quick check got no clear answer (an unexpected HTTP status, a timeout): the
   * card closes as saved, never as failed, and the AI confirms it with a real call (docs/decisions/
   * 20261129-connector-honest-status.md); older servers never send it. skipped: closed without a connection */
  state: z.enum(['connected', 'sign_in', 'retry', 'unconfirmed', 'skipped']),
  integrationId: z.string().optional(),
  status: IntegrationStatus.optional(),
  lastError: z.string().nullable().optional(),
  /** a key change: the new key got no clear answer and nothing was saved (the card offers saving it anyway) */
  unchecked: z.literal(true).optional(),
})
export type TurnConnectResult = z.infer<typeof TurnConnectResult>
/** Cards still waiting for an answer in this chat (after a reload / resync the client shows them again).
 * browser_site requests are listed only for the window that sent the turn (X-Mycel-Window). */
export const OpenTurnRequest = z.object({ turnId: Uuid7, chatId: Uuid7, messageId: Uuid7, request: TurnRequest })
export type OpenTurnRequest = z.infer<typeof OpenTurnRequest>

// ---------------- projects ----------------
/** Who works in a team project (each gets read and write; nobody else but the creator, the owner and admins). */
export const ProjectParticipant = z.object({ subjectType: z.enum(['group', 'user']), subjectId: z.string().min(1).max(64) })
export type ProjectParticipant = z.infer<typeof ProjectParticipant>
// ---------------- a chat outside projects shared with chosen people and groups (Share) ----------------
/** At most this many people and groups in one chat's audience (a group is one entry). */
export const CHAT_AUDIENCE_MAX = 100
/** One row of GET /api/chats/:id/audience. A group's `members` only for the chat's creator and admins (others learn
 * names only, never a group's size); `mine`: I am in that group. */
export const ChatAudienceRow = z.object({
  subjectType: z.enum(['user', 'group']), subjectId: z.string(), name: z.string(),
  /** a person's profile line, when set */
  title: z.string().optional(),
  /** a person's photo (/api/people/:id/avatar?v=<it>); absent without one */
  avatarVersion: z.number().int().positive().optional(),
  /** a group's size: the creator and admins only */
  members: z.number().int().nonnegative().optional(),
  /** I am in this group */
  mine: z.literal(true).optional(),
  /** a person whose account is disabled (they do not see the chat now; back in once enabled): the creator and admins
   * only, everyone else does not get the row */
  inactive: z.literal(true).optional(),
  /** a person: the groups listed here that they are in too (they keep the chat through them when taken out by name: QA
   * TC-2264). The creator and admins only, and only groups the viewer is in (admins: any) */
  inGroups: z.array(z.string()).optional(),
})
/** GET /api/chats/:id/audience: who the chat is shared with (docs/DECISIONS.md "Chats shared with people and groups").
 * `kind`: 'people' (shared with the subjects listed), 'project' (a shared project chat: its project's members see it,
 * nothing is listed), 'private' (its creator's alone). `canEdit`: I may change who sees it here (its creator, for a
 * chat outside projects). */
export const ChatAudience = z.object({
  kind: z.enum(['private', 'project', 'people']),
  canEdit: z.boolean(),
  /** who started the chat */
  by: z.object({ id: z.string(), name: z.string() }),
  subjects: z.array(ChatAudienceRow),
  /** how many people see it now, its creator included (with a group in it: for the creator and admins only) */
  count: z.number().int().nonnegative().optional(),
  /** a chat already shared with people, for its creator: the files it made in my own folder that are not in the chat
   * yet ("2 files from this chat are only in your files"), and the key a save with `withFiles` carries for exactly these */
  madeFiles: z.array(ChatMadeFile).optional(),
  madeFilesKey: z.string().optional(),
  /** for its creator, a chat outside projects: how many files "이 채팅의 파일" lists, which everyone it is shared with opens
   * through the chat (docs/decisions/20261213-chat-files-follow-membership.md): the Share dialog's one line. Absent: none.
   * (madeFiles and madeFilesKey are for an older app's copy step; this app no longer offers it) */
  chatFiles: z.number().int().positive().optional(),
  /** a chat shared with people: who changed its people, oldest first, at most the newest 50 (chat_audience_events,
   * docs/decisions/20261122-shared-chat-leave-and-lost-notices.md): "{actor} added {names}", "{actor} removed {names}",
   * "{actor} left", and "{actor} restored {file} to version {n}" (`names`: the file, `version`; chat_file_events, only of
   * a file I may open: docs/decisions/20261122-qa-ux-followups-1122.md). Names read now; people whose account is off only for
   * its creator and admins. A chat that went back to being only its creator's keeps its lines for them. `folder`: the
   * chat's synced folder moved when it was shared ("{actor}'s synced folder moved to {place}. Only the people in this
   * chat can open it.": `names` holds the folder's path as it is now, shown only to someone who can open it;
   * docs/decisions/20261205-folder-sync-solo.md; `mine`: I am the actor, "your synced folder"). `folderRestored`: someone
   * restored the chat's synced folder to an earlier point ("{actor} restored the folder to {time}": `names` holds that
   * point's time). Absent: none. */
  events: z.array(z.object({ at: IsoTime, kind: z.enum(['added', 'removed', 'left', 'restored', 'folder', 'folderRestored']), actor: z.string(), names: z.array(z.string()), version: z.number().int().positive().optional(), mine: z.literal(true).optional() })).optional(),
  /** a chat shared with people or a project's shared chat: everyone who sees it now but me (its creator, its people and
   * its groups' people; a project's: its people, as a thread's reply box lists them), sorted by name. The Files screen's
   * restore confirm names them; the message box offers no "@" (docs/decisions/20261122-ai-session-no-main-mention.md) */
  mentionable: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
  /** a room's side chat, to someone in its room: the room it can be shared with (its only people;
   * docs/decisions/20261202-side-chat-share-room.md), how many would see it then (its creator included, never a guest)
   * and whether it is shared with them now. Absent: not a side chat, or its room is gone for its creator. */
  room: z.object({ id: z.string(), name: z.string(), members: z.number().int().nonnegative(), shared: z.boolean(),
    /** guests in the room, who are not in `members` and never see the chat (QA 12-03 NEW-B-4: the dialog says they are
     * not counted). Absent: none, or an older server. */
    guests: z.number().int().positive().optional() }).optional(),
})
export type ChatAudience = z.infer<typeof ChatAudience>
export const PutChatAudienceBody = z.object({
  /** everyone it is shared with after the save (Drive's save model: the whole list); [] makes it mine alone again */
  subjects: z.array(ProjectParticipant).max(CHAT_AUDIENCE_MAX + 1),
  /** the last "confirm"'s key: I saw that state and said yes */
  confirmKey: z.string().min(1).max(200).optional(),
  /** "Share with files": copy the files the chat made in my own folder (the check's or the audience's madeFiles) into
   * the chat. The key must cover exactly those files and their bytes; anything changed answers "confirm" again */
  withFiles: z.boolean().optional(),
  /** a room's side chat only (with `subjects` []): true shares it with the people of its room, false or absent makes it
   * its creator's alone again. Anything else: 400 room_only_side_chat */
  room: z.boolean().optional(),
}).strict()
export const PutChatAudienceResult = z.discriminatedUnion('status', [
  /** saved: the chat as I see it and its audience now. `filesNotCopied`: at a first share, how many of my earlier
   * computer uploads in it could not be shared with it (too large, no storage room, changed since): still mine alone */
  z.object({
    status: z.literal('saved'), chat: Chat, audience: ChatAudience, filesNotCopied: z.number().int().positive().optional(),
    /** "Share with files": how many files were added to the chat as copies */
    filesAdded: z.number().int().positive().optional(),
    /** people taken out by name who still see it through a group listed (QA TC-2264): their name and those groups' names.
     * Only through groups I am in (admins any); someone kept only through other groups is not listed */
    keptThrough: z.array(z.object({ name: z.string(), groups: z.array(z.string()).min(1) })).optional(),
  }),
  /** nothing changed yet: the save brings in new people and did not carry the key of what they would see now (no key:
   * `reason` 'unchecked'; a key of another state: 'changed'). `check`: what they would see; `confirmKey`: send it back
   * to save */
  z.object({
    status: z.literal('confirm'),
    check: ShareCheck,
    confirmKey: z.string(),
    reason: z.enum(['changed', 'unchecked']).optional(),
  }),
])
export type PutChatAudienceResult = z.infer<typeof PutChatAudienceResult>
/** The Share dialog's check while picking (docs/DECISIONS.md "Share in one press"): the whole list as a save would send it. */
export const ChatAudiencePreviewBody = z.object({ subjects: z.array(ProjectParticipant).max(CHAT_AUDIENCE_MAX + 1), room: z.boolean().optional() }).strict()
/** What the people the list brings in would see (`check`), and `previewKey`: the save's `confirmKey` for exactly this */
export const ChatAudiencePreview = z.object({ check: ShareCheck, previewKey: z.string() })
export type ChatAudiencePreview = z.infer<typeof ChatAudiencePreview>

/**
 * Two kinds (docs/DECISIONS.md "Projects live only in projects/"):
 * - scope 'team': a new folder projects/<name> (its name from slug, else folderPath's last name, else the project's name;
 *   a taken name gets "-2"), made by the server with each participant and the creator write and everyone else none.
 *   Members too, unless Admin › Team settings lets only admins (403, params.reason projects_admins_only). A member
 *   names only their own groups and active people.
 * - scope 'personal': users/<me>/projects/<name>, only the caller sees it.
 * A folderPath anywhere else (an existing team folder, shared/, groups/, the root, users/<me>/other) is 400 with
 * params.reason project_location.
 */
export const CreateProjectBody = z.object({
  name: z.string().trim().min(1).max(100),
  scope: z.enum(['team', 'personal']).default('team'),
  /** team: projects/<name>; personal: users/<me>/projects/<name> (default: from slug or the name) */
  folderPath: RelPath.optional(),
  /** folder name for the new folder (default: from the name, like group folders) */
  slug: z.string().trim().min(1).max(100).optional(),
  participants: z.array(ProjectParticipant).max(200).default([]),
  instructions: z.string().max(50_000).default(''),
})
/** Share a personal project with the team: a new team project folder projects/<name> with these participants (as
 * createProject makes one), the personal folder's files copied into it (at most 1,000 files / 500 MB), and the project
 * points at it; the personal folder stays. dryRun: {viewersAdded} only (the people who would see it, me left out; for
 * someone who is not the owner or an admin only the people and groups chosen, `adminsApart`, as in the new-project dry
 * run, so it never tells a member who the admins are). */
export const ShareProjectBody = z.object({
  participants: z.array(ProjectParticipant).max(200).default([]),
  dryRun: z.boolean().default(false),
  /** older clients: only 'projects' is accepted (anything else: 400 project_location) */
  toParent: RelPath.optional(),
  /** the personal folder's skills/ holds skills: copied into projects/<name>/skills they switch on in the project's
   * chats: 409 project_skills_on unless true (docs/DECISIONS.md "Project skills") */
  skillsOk: z.boolean().optional(),
})
export const ShareProjectResult = z.union([Project, z.object({ viewersAdded: z.number().int().nonnegative(), adminsApart: z.boolean().optional() })])
/** Creator or admin+ only. folderPath (repoint): admins only, only for a project whose folder is in the trash or missing,
 * only to an existing projects/<name> no other project uses (else 409 / 400 project_location). */
export const UpdateProjectBody = z.object({
  name: z.string().trim().min(1).max(100).optional(),
  folderPath: RelPath.optional(),
  instructions: z.string().max(50_000).optional(),
  /** Kept so older apps still parse (docs/DECISIONS.md "Team project chats shared by default"): a team project always
   * shares its new chats (each chat may still start "Only me"). true is accepted and changes nothing; false is 409
   * share_chats_always; on a personal project 409 project_personal. */
  shareChats: z.boolean().optional(),
  /** repointed at a projects/<name> folder that holds skills: they switch on in the project's chats: 409
   * project_skills_on unless true (docs/DECISIONS.md "Project skills") */
  skillsOk: z.boolean().optional(),
  /** the name and instructions as the edit form loaded them: when either is not what the project has now (someone
   * else saved in between), nothing is saved and the answer is 409 `project_changed` with `params.name` and
   * `params.instructions`, the project's values now (QA TC-1013). Absent (older clients): the save goes through. */
  base: z.object({ name: z.string().max(100).optional(), instructions: z.string().max(50_000).optional() }).optional(),
})
export const DeleteProjectQuery = z.object({
  /** ignored since "Project contents only for members": a team project in projects/<name> whose folder is in place
   * always goes to the trash with its folder (the project stays, `inTrash`, until Restore or a second DELETE) */
  trashFolder: QueryBool.optional(),
  /** 되돌리기 after "move to a new project": delete only the caller's own personal project that is still as it was made
   * (no chats, no instructions, no scheduled task, nothing in its folder), with its empty folder; otherwise 409
   * `project_not_empty` and nothing changes */
  ifEmpty: QueryBool.optional(),
})
/** GET /api/projects and GET /api/projects/:id: `manage=1` (the owner and admins) also answers the team projects the
 * caller manages without being a member (Project.member false, no contents). Without it: projects the caller reads. */
export const ProjectsQuery = z.object({ manage: QueryBool.optional() })
/** The owner's or an admin's card for team projects from before the update (docs/DECISIONS.md "Projects from before the
 * update: one card, Add me to these"): id and name only, never their contents. No items: no card. */
export const ProjectsUpdateNotice = z.object({ items: z.array(z.object({ id: z.string(), name: z.string() })) })
export type ProjectsUpdateNotice = z.infer<typeof ProjectsUpdateNotice>
/** "Add me to these": how many projects the caller is a member of now, and how many could not be saved. */
export const ProjectsUpdateJoined = z.object({ joined: z.number().int().nonnegative(), skipped: z.number().int().nonnegative() })
export type ProjectsUpdateJoined = z.infer<typeof ProjectsUpdateJoined>

/** A participant as the project's edit screen shows it. `creator`: the project's creator, always kept. `except` (a
 * group): the people in it who left the project (a "no access" rule of their own; docs/DECISIONS.md "Leaving a
 * project"), shown as "Marketing · except Kim". Absent: nobody. */
export const ProjectMember = ProjectParticipant.extend({ name: z.string(), creator: z.boolean().optional(), except: z.array(z.object({ id: z.string(), name: z.string() })).optional() })
export type ProjectMember = z.infer<typeof ProjectMember>
/** A rule of the project folder (or a folder inside it) that the project screen shows but does not change: read-only
 * people or groups, roles, an everyone rule other than "nobody else", rules inside it. Admin › Folder permissions does. */
export const ProjectOtherRule = z.object({ path: RelPath, subjectType: SubjectType, subjectId: z.string().nullable(), name: z.string().nullable(), access: Access })
export type ProjectOtherRule = z.infer<typeof ProjectOtherRule>
/** POST /api/projects/:id/leave: how many of the caller's private chats in it moved to their own chats. */
export const LeaveProjectResult = z.object({ movedChats: z.number().int().nonnegative() })
export type LeaveProjectResult = z.infer<typeof LeaveProjectResult>
/** Who sees a team project (GET /api/projects/:id/access; its creator and admins). */
export const ProjectAccess = z.object({
  /** participants can be changed here: a team project in projects/<name> whose folder is in place */
  editable: z.boolean(),
  participants: z.array(ProjectMember),
  otherRules: z.array(ProjectOtherRule),
  /** the folder's Folder.rulesHash now: PUT participants sends it back (409 rules_changed when someone changed them).
   * Empty for a member's answer about a project they may not change. */
  rulesHash: z.string(),
  /** how many active people see the project now: its members (for a project in projects/ the owner and admins only when
   * they are members; docs/DECISIONS.md "Project contents only for members") */
  people: z.number().int().nonnegative(),
  /** folders inside the project with rules of their own that the caller cannot read (their rules are not listed in
   * otherRules; only the folders are counted). Absent: 0 */
  otherRulesHidden: z.number().int().positive().optional(),
  /** people who left the project (docs/DECISIONS.md "Leaving a project") whom no group row shows as `except`: "Left:
   * Bob", with Add back (naming them as a participant) for whoever changes the members. Absent: nobody. */
  left: z.array(z.object({ id: z.string(), name: z.string() })).optional(),
})
export type ProjectAccess = z.infer<typeof ProjectAccess>
/** A person in a team project, for its page's faces and its members dialog. `avatarVersion`: their photo (absent without
 * one; the photo is at /api/people/:id/avatar?v=<it>). `creator`: the project's creator. */
/** `guest`: someone from outside the team (docs/DECISIONS.md "Guests"): their "Guest" tag and the header's "Includes 1 guest"
 * also for an owner or admin outside the guest's one place, whose people list (GET /api/people) does not have them. */
export const ProjectPerson = z.object({ id: z.string(), name: z.string(), avatarVersion: z.number().int().positive().optional(), creator: z.literal(true).optional(), guest: z.literal(true).optional() })
export type ProjectPerson = z.infer<typeof ProjectPerson>
/**
 * Who is in a team project in projects/<name> (GET /api/projects/:id/people; its members, and the owner, admins and its
 * creator who manage it): `people` every active person who sees it now, each once (also when two groups hold them), the
 * creator first, then by name. `groups`, only for whoever manages it (who already reads its participants in GET
 * …/access): each group it was shared with and the people of `people` in it. Nothing while its folder is in the trash.
 */
export const ProjectPeople = z.object({
  people: z.array(ProjectPerson),
  groups: z.array(z.object({ id: z.string(), name: z.string(), people: z.array(z.string()) })).optional(),
})
export type ProjectPeople = z.infer<typeof ProjectPeople>
/** A dry run: who would see a new project with these participants, or an existing one (projectId) after this change. */
export const ProjectAccessPreviewBody = z.object({ projectId: Uuid7.optional(), participants: z.array(ProjectParticipant).max(200), removeRules: z.array(z.object({ subjectType: SubjectType, subjectId: z.string().nullable() })).max(50).optional() })
export const ProjectAccessPreview = z.object({
  /** active people who would see it: the creator and the people and groups chosen (a new team project in projects/ is
   * members only: the owner and admins are counted only when chosen) */
  people: z.number().int().nonnegative(),
  /** an existing project the caller manages without reading it (the owner or an admin who is not a member): what the
   * added people would see is not counted (files, othersFiles, sharedChats, skills are 0, no skillNames); the screen
   * says that they will see its files and chats. Absent: false */
  contentsHidden: z.boolean().optional(),
  /** older servers: a new project's count left the owner and admins out for a member caller. Not sent any more (a new
   * team project is members only, so nobody is counted by role). Absent: false */
  adminsApart: z.boolean().optional(),
  /** `people` apart (AudienceSplit), for the owner and admins only: a new project's caller and the people and groups
   * chosen (`direct`) and the other admins and the owner; an existing one's people by its rules after the change */
  split: AudienceSplit.optional(),
  /** an existing project: people who would start or stop seeing it */
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  /** an existing project: the names of up to 3 of the `removed` people, by name (the confirm says "Kim, Lee and 2 more
   * lose access"; QA TC-1067). Only to whoever may change its members, who reads its people anyway. Absent: none */
  removedNames: z.array(z.string()).max(3).optional(),
  /** what the added people would see (0 when nobody is added): its files, those that other people than the caller put
   * there, its shared chats (each with its whole history) and its project skills (skills/<name>/SKILL.md in its folder) */
  files: z.number().int().nonnegative(),
  othersFiles: z.number().int().nonnegative(),
  sharedChats: z.number().int().nonnegative(),
  skills: z.number().int().nonnegative(),
  /** those project skills by name (their folder's name, at most 10, sorted): the confirm names them, since the people
   * who gain the project start using them in its chats */
  skillNames: z.array(z.string()).max(10).optional(),
  /** an existing project: the answers of its shared chats the people who gain it would start seeing although they used
   * places some of them can't open (the widening warning, docs/DECISIONS.md "People who see a shared chat later: nothing
   * new is hidden"; the list: POST /api/sharing/widening-answers). Only answers the caller sees. Absent: none */
  hiddenAnswers: z.number().int().nonnegative().optional(),
  /** an existing project: saving also writes the floor rule ("everyone: none"), which a folder older builds made does not
   * have, so anyone who saw it only through a rule above it stops seeing it; the screen asks first. Absent: false */
  addsFloor: z.boolean().optional(),
  /** an existing project: saving also puts its creator's rule back (someone took it away in Admin › Folder
   * permissions); the screen asks first. Absent: false */
  restoresCreator: z.boolean().optional(),
})
export type ProjectAccessPreview = z.infer<typeof ProjectAccessPreview>
/** A rule on the project's own folder that the members screen does not set (a read-only person or group, a role rule, an
 * everyone rule other than "everyone else: none"), taken out by whoever manages the members (docs/DECISIONS.md
 * "Project contents only for members"). Taking one out only narrows who sees it: the floor stays or comes back. */
export const ProjectRuleRef = z.object({ subjectType: SubjectType, subjectId: z.string().nullable() })
/** A person or group someone shares with (the Members dialog's participants; a chat's audience later). */
export const ChatAudienceSubject = ProjectParticipant
export type ChatAudienceSubject = z.infer<typeof ChatAudienceSubject>
/** The widening list (docs/DECISIONS.md "People who see a shared chat later: nothing new is hidden"): a team project and
 * the participants its Members dialog would save (`add`: the whole list, as for the dry run); `cursor` from the page
 * before; `limit` 1..50 (20). */
export const WideningAnswersBody = z.object({
  target: z.discriminatedUnion('kind', [z.object({ kind: z.literal('project'), projectId: Uuid7 }), z.object({ kind: z.literal('chat'), chatId: Uuid7 })]),
  add: z.array(ChatAudienceSubject).min(1).max(200),
  cursor: z.string().max(500).optional(),
  limit: z.number().int().min(1).max(50).optional(),
})
export type WideningAnswersBody = z.infer<typeof WideningAnswersBody>
/** One answer the new people would start seeing: its chat, when, who asked, its first line (plain text, at most 120
 * characters), the places it used that some of them miss (by name only where the caller may open it now; several
 * others: one `hidden`), and which of the picked people and groups miss them (names the caller chose, never anyone
 * else). */
export const WideningAnswer = z.object({
  chatId: Uuid7, chatTitle: z.string(), messageId: Uuid7, at: z.string(),
  askedBy: UserRef.extend({ avatarVersion: z.number().int().positive().optional() }).nullable(),
  preview: z.string(),
  places: z.array(z.union([z.object({ name: z.string() }), z.object({ hidden: z.literal(true) })])),
  missedBy: z.array(z.string()),
})
export type WideningAnswer = z.infer<typeof WideningAnswer>
/** `total`: how many there are (`totalCapped`: it stopped counting at 50,000); `nextCursor`: the next page, or null. */
export const WideningAnswers = z.object({ total: z.number().int().nonnegative(), totalCapped: z.boolean(), items: z.array(WideningAnswer), nextCursor: z.string().nullable() })
export type WideningAnswers = z.infer<typeof WideningAnswers>
export const PutProjectParticipantsBody = z.object({ participants: z.array(ProjectParticipant).max(200), expectedHash: z.string().min(1).max(64), removeRules: z.array(ProjectRuleRef).max(50).optional() })

export const CHATS = {
  oftenAsked: endpoint({ method: 'GET', path: '/api/questions/often-asked', auth: 'user', owner: 'B', response: OftenAsked, summary: 'Home’s "what my group often asks": generic sentences that 3 or more people of the caller’s group (else the team) asked in a similar way, rewritten once a day; never who asked, how many or when. Empty while the team setting is off or there is too little data.' }),
  listChats: endpoint({ method: 'GET', path: '/api/chats', auth: 'user', owner: 'B', query: ListChatsQuery, response: page(Chat), summary: 'Own chats and the shared project chats I wrote in, newest first (search with q, trash with trash=1: my own and the shared chats I deleted, while I may restore them). With projectId: my chats there and every shared chat of that project I can see. Every list but the trash gives each shared chat the other people who wrote in it (shared.people: the 3 most recent, never me; shared.peopleCount). Without q and trash, the first page starts with my pinned chats of that list (pinnedAt, the most recently pinned first) and the pages after it leave them out. With ids: only those chats of my list, one answer (the originals of continuations no page has brought yet; an id that is not one of my list is left out).' }),
  listChatGroups: endpoint({ method: 'GET', path: '/api/chats/groups', auth: 'user', owner: 'B', response: ChatGroups, summary: 'My Trina list in one read: my pinned chats, my chat folders, the projects I can see with my activity in the last 14 days (at most 8, the most recent first; projectsMore counts the rest I can see), each folder and project with how many of its chats I can open now, its first 3 and the ones that show a marker now, and page 1 of my other chats (next pages: GET /api/chats?other=1); each shared chat with the other people who wrote in it (shared.people, shared.peopleCount); projectActivity: for every project I can see, how many chats in it I can open (mine and its shared chats, never another person\'s private chat) and when the latest was active. Only what my own chat list holds and only projects I can see now; nobody else\'s folders.' }),
  createChat: endpoint({ method: 'POST', path: '/api/chats', auth: 'user', owner: 'B', status: 201, body: CreateChatBody, response: Chat, summary: 'New empty chat (optionally inside a project). In a team project it is a shared chat, seen and continued by the project\'s members, unless `private` is true ("Only me"); never in a personal project or while safe operations are on.' }),
  chatEngines: endpoint({ method: 'GET', path: '/api/engines', auth: 'user', owner: 'B', response: ChatEngines, summary: 'Whether the caller may pick the engine / model, the team default, and the engines + models they may pick.' }),
  getChat: endpoint({ method: 'GET', path: '/api/chats/:id', auth: 'user', owner: 'B', response: Chat, summary: 'One own chat, or a shared project chat I can see.' }),
  getChatQueue: endpoint({ method: 'GET', path: '/api/chats/:id/queue', auth: 'user', owner: 'B', response: ChatQueueSnapshot, summary: 'Own chat queue snapshot; advisory rank and epoch/revision for reconnect recovery.' }),
  updateChat: endpoint({ method: 'PATCH', path: '/api/chats/:id', auth: 'user', owner: 'B', body: UpdateChatBody, response: Chat, summary: 'Rename, move to a project, change engine/model, or give a chat I continued from another a row of its own in my history ("Move out on its own", forkParent: null; its place in the list only, not its last activity; audited chat.fork_detach). A shared chat: its creator only, and it never changes project (409 shared_chat_move).' }),
  deleteChat: endpoint({ method: 'DELETE', path: '/api/chats/:id', auth: 'user', owner: 'B', response: DeletedChat, summary: 'Move to chat trash (purged after the team\'s chat retention). Stops a running turn. A shared chat: its creator or an editor of its project (audited when someone else); it is in its creator\'s trash and in the deleter\'s.' }),
  restoreChat: endpoint({ method: 'POST', path: '/api/chats/:id/restore', auth: 'user', owner: 'B', response: Chat, summary: 'Bring a chat back from the trash.' }),
  pinChat: endpoint({ method: 'POST', path: '/api/chats/:id/pin', auth: 'user', owner: 'B', response: Chat, summary: 'Pin a chat I can see to the top of my chat list ("Pin to top"), for me only (a shared project chat too). Pinned already: unchanged. At most 50 pins (409 chat_pins_full). My other windows hear it (chat.updated).' }),
  unpinChat: endpoint({ method: 'DELETE', path: '/api/chats/:id/pin', auth: 'user', owner: 'B', response: Chat, summary: 'Unpin a chat ("Unpin"); not pinned: unchanged. My other windows hear it (chat.updated).' }),
  markChatSeen: endpoint({ method: 'POST', path: '/api/chats/:id/seen', auth: 'user', owner: 'B', response: Chat, summary: 'I have this own chat on screen: its finished answers are seen (Chat.unseen goes away in every window and device).' }),
  listMessages: endpoint({ method: 'GET', path: '/api/chats/:id/messages', auth: 'user', owner: 'B', query: ListMessagesQuery, response: MessagesPage, summary: 'Active branch of the conversation, paged backwards.' }),
  sendMessage: endpoint({ method: 'POST', path: '/api/chats/:id/messages', auth: 'user', owner: 'B', status: 202, body: SendMessageBody, response: TurnStarted, summary: 'Save the message, create the empty answer, queue the turn. Send the X-Mycel-Window header so browser tools reach this window.' }),
  putChatWaiting: endpoint({ method: 'PUT', path: '/api/chats/:id/waiting', auth: 'user', owner: 'B', body: PutChatWaitingBody, response: empty, status: 204, summary: 'A shared chat I may continue: how many of my messages wait there for the running answer to end (0: none). The server keeps it in memory for 45 s after the last call; a send there while someone else has waited longer is refused (409 shared_chat_next, naming nobody); a first place whose holder does not send within 12 s of holding someone back goes to the back of the line. The others see only how many other people wait (Chat.shared.waiting), told when someone starts or stops waiting. At most 30 a minute per person and chat (429). A chat of one person: nothing kept.' }),
  listQueued: endpoint({ method: 'GET', path: '/api/chats/:id/queued', auth: 'user', owner: 'B', response: ChatQueue, summary: 'My messages waiting in this chat for the running answer to end, oldest first (only mine: never another person\'s). The server sends them as one message when the answer ends; a stopped or failed answer of mine pauses them until send-now.' }),
  addQueued: endpoint({ method: 'POST', path: '/api/chats/:id/queued', auth: 'user', owner: 'B', status: 201, body: AddQueuedBody, response: ChatQueue, summary: 'Add one of my messages to wait for the running answer (sent by the server when it ends; at once when nothing runs and nobody waits ahead). Idempotent by id. upload: from a browser\'s old stored queue, kept paused. 409 queue_full past 10 waiting (50 for uploads). Typing while my own answer waits on a card ends that wait, as a send does.' }),
  editQueued: endpoint({ method: 'PATCH', path: '/api/chats/:id/queued/:itemId', auth: 'user', owner: 'B', body: EditQueuedBody, response: ChatQueue, summary: 'Change the text of one of my waiting messages.' }),
  removeQueued: endpoint({ method: 'DELETE', path: '/api/chats/:id/queued/:itemId', auth: 'user', owner: 'B', response: ChatQueue, summary: 'Take one of my waiting messages back (never sent).' }),
  sendQueuedNow: endpoint({ method: 'POST', path: '/api/chats/:id/queued/send-now', auth: 'user', owner: 'B', body: SendQueuedNowBody, response: ChatQueue, summary: 'My paused waiting messages go now (with extra after them): at once when nothing runs and nobody waits ahead, else when the running answer ends.' }),
  queueEditing: endpoint({ method: 'PUT', path: '/api/chats/:id/queued/editing', auth: 'user', owner: 'B', body: QueueEditingBody, response: empty, status: 204, summary: 'I am editing one of my waiting messages (none of mine is sent meanwhile; forgotten after 90 s) or stopped (null).' }),
  queueStopSends: endpoint({ method: 'POST', path: '/api/chats/:id/queued/stop-sends', auth: 'user', owner: 'B', response: empty, status: 204, summary: 'Before my Stop: when the answer I stop has ended, my waiting messages go at once instead of pausing (like Claude Code\'s Esc).' }),
  stop: endpoint({ method: 'POST', path: '/api/chats/:id/stop', auth: 'user', owner: 'B', response: StopResponse, summary: 'Stop the running or queued turn of this chat (a shared chat: only the person whose turn it is).' }),
  shareAnswerToRoom: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/share-to-room', auth: 'user', owner: 'B', body: ShareAnswerToRoomBody, response: ShareAnswerToRoomResult, summary: 'Post a finished answer of my own AI chat to a room I am in, as my message (my note, then the answer as a quote), or as a reply in a message\'s thread there (threadRootId: a room\'s side chat). The press is the person\'s yes: it posts at once, links stay links, and nothing it read holds it back (confirm, confirmKey, preview and attach from older apps are ignored). What the answer made beside the chat (a video, a page) goes with it as files. Rate-limited and notified like any message; audited. The AI\'s post_to_room tool (the person\'s own chat, after their yes on one server card that may offer copies of linked files) goes through the same path and is audited with via ai.' }),
  forkChat: endpoint({ method: 'POST', path: '/api/chats/:id/fork', auth: 'user', owner: 'B', status: 201, body: ForkChatBody, response: Chat, summary: 'Continue a chat in a new chat only I see, named "<title> (continued)": my own chat ("Continue in a new chat": everything on the branch, in its project while I see it) or a shared one ("Continue in a new chat only you see": in its project, a chat shared with people outside projects, as I see it now: other people\'s names kept, an answer hidden from me one line, a chat file by reference while I may still open it there). Its finished messages up to the end of the branch; the AI goes on from my own session of it (Claude Code) or from the copied history. The new chat sits under the chat in my history (Chat.forkParents). The original is not changed and nobody is told. Later edits there do not follow. Another person\'s chat that is not shared: 404. 409 with reason safe_ops, fork_not_here (a side chat or a scheduled run) or fork_nothing (no finished answer yet); 403 fork_guest (a guest outside their project or without AI). Audited (chat.fork).' }),
  shareChat: endpoint({ method: 'POST', path: '/api/chats/:id/share', auth: 'user', owner: 'B', body: ShareChatBody, response: ShareChatResult, summary: 'Share my private chat with its project\'s members (a team project that shares its chats). The press is the approval: no check of what the chat used holds it back. With ask it first answers "confirm" (how many people would see it) with a confirmKey; sent again with that key it shares. Never undone. 409 with reason project_not_sharing, project_personal, project_in_trash, safe_ops, already_shared, scheduled_run or chat_busy. Rate-limited like a room message; audited.' }),
  getChatAudience: endpoint({ method: 'GET', path: '/api/chats/:id/audience', auth: 'user', owner: 'B', query: ChatAudienceQuery, response: ChatAudience, summary: 'Who a chat I can see is shared with: for a chat outside projects shared with people and groups, the people and groups by name (a group\'s size and the count only for its creator and admins when a group is in it); a shared project chat or my private chat lists nobody. My private chat also lists the files it made in my own folder and their key (madeFiles, madeFilesKey: "Share the files too") unless files=0: the chat\'s lines and names leave them out (an older app that sends no files gets them). Anyone who cannot see the chat gets the 404 of a missing chat.' }),
  previewChatAudience: endpoint({ method: 'POST', path: '/api/chats/:id/audience/preview', auth: 'user', owner: 'B', body: ChatAudiencePreviewBody, response: ChatAudiencePreview, summary: 'Dry run of a save of who sees a chat outside projects (its creator only, the same refusals as a save): what the people the list brings in would see that they could not before (counts of answers and places I may look myself, never who), and the key a save must carry. Nothing is saved. At most 60 a minute per person (429); the same list and chat state answers from a 60-second cache.' }),
  putChatAudience: endpoint({ method: 'PUT', path: '/api/chats/:id/audience', auth: 'user', owner: 'B', body: PutChatAudienceBody, response: PutChatAudienceResult, summary: 'Its creator saves who sees a chat outside projects (the whole list, at most 100 people and groups; [] makes it theirs alone again). The press saves: adds need no key (an older app\'s confirmKey is ignored), also while an answer runs (it goes on, and the people added get the rest of it). Only "Share with files" answers "confirm" when the files list differs from the key it carries. Removed people\'s turns there stop first. A first share copies my earlier computer uploads into the chat (each at most 50 MB, metadata of photos cut out); filesNotCopied says how many could not be. 403 chat_share_creator_only to others who see it, the 404 of a missing chat to everyone else; 409 share_people_in_project, project_personal, safe_ops (adds), scheduled_run, side_chat (names or groups on a room\'s side chat), side_chat_room_gone, chat_busy (the chat changed during the save); 400 audience_full, unknown_subject (newly added only), needs_people, room_only_side_chat. A side chat is shared only with the people of its room: `room: true` with no subjects (its people are the room\'s active members who are not guests, read per request, while its creator is in the room). Rate-limited like a room message; audited (counts only); people added by name and through a group get an Inbox notice (at most one per chat and person a day).' }),
  userSharedChats: endpoint({ method: 'GET', path: '/api/admin/users/:id/shared-chats', auth: 'admin', owner: 'B', response: z.object({ sharedChats: z.number().int().nonnegative() }), summary: 'For the delete-account dialog: how many chats this person shared with people and groups someone else sees now. Deleting the account deletes them for good after the retention period (disabling it keeps them). A count, nothing else.' }),
  leaveChat: endpoint({ method: 'POST', path: '/api/chats/:id/leave', auth: 'user', owner: 'B', response: z.object({ ok: z.literal(true) }), summary: '"Leave this chat": someone a chat outside projects was shared with by name takes themselves out of it (docs/decisions/20261122-shared-chat-leave-and-lost-notices.md); their turns there stop and nothing of it stays theirs. Its creator gets 400 chat_leave_creator, a chat not shared with people 400 chat_leave_not_shared, someone who would still see it through a listed group 409 chat_leave_group; anyone who cannot see it the 404 of a missing chat.' }),
  hideChat: endpoint({ method: 'POST', path: '/api/chats/:id/hide', auth: 'user', owner: 'B', response: Chat, summary: '"Hide from my list": a chat someone shared with me leaves my chat lists, for me only (search still finds it); opening it (POST /api/chats/:id/seen) or DELETE brings it back. Its creator gets 400 chat_hide_creator.' }),
  muteChat: endpoint({ method: 'POST', path: '/api/chats/:id/mute', auth: 'user', owner: 'B', response: Chat, summary: '"Mute this chat": a chat shared with people, or a team project\'s shared chat, that I see stops telling me about new messages (no unread number, push or desktop notification); what was unread there is read. Mine only. 400 chat_mute_people_only for any other chat (a chat of one person); anyone who cannot see it gets the 404 of a missing chat.' }),
  unmuteChat: endpoint({ method: 'DELETE', path: '/api/chats/:id/mute', auth: 'user', owner: 'B', response: Chat, summary: 'Unmute a chat shared with people or a project\'s shared chat that I muted: its new messages tell me again.' }),
  unhideChat: endpoint({ method: 'DELETE', path: '/api/chats/:id/hide', auth: 'user', owner: 'B', response: Chat, summary: 'Bring a chat I hid from my list back.' }),
  chatFile: endpoint({ method: 'GET', path: '/api/chats/:id/files/:fileId', auth: 'user', owner: 'B', query: ChatFileQuery, response: stream(true), summary: 'A file from the computer kept with a chat shared with people and groups (Attachment source chat), for whoever sees the chat now (checked on every read: anyone else, a removed person included, gets the 404 of a missing chat); one not sent in a message yet only for its sender. thumb=1 for an image preview, download=1 as an attachment, version=n an earlier version (the newest without it; one pruned or not of this chain: 404). Inline, a page or script type is sent as text/plain with a sandbox CSP: never a page of the app. A file on the safety check\'s download-only list is sent only with download=1 (503 quarantined otherwise).' }),
  chatFileVersions: endpoint({ method: 'GET', path: '/api/chats/:id/files/:fileId/versions', auth: 'user', owner: 'B', response: ChatFileVersions, summary: 'The versions of a file kept with a chat shared with people (any id of its chain), oldest first: who saved each (or the AI for whom), when, its size; the newest marked head. canEdit: I may save a new version (a text file) now; canRestore: I may restore a version (any file) now. Anyone who may not open the file (the chat not theirs to see, an upload not sent yet, a file carried only by answers hidden from them) gets the 404 of a missing one: never a version, its name or how many.' }),
  saveChatFile: endpoint({ method: 'PUT', path: '/api/chats/:id/files/:fileId/content', auth: 'user', owner: 'B', body: SaveChatFileBody, response: ChatFileSaved, summary: 'Save a text file of a chat shared with people as its new version (md, txt, csv, html, json; at most 10 MB): whoever may open the file and sees the chat. Nothing is overwritten: the chain keeps its last 20 versions. baseVersion: the version the editor read; someone saved since: beside true (both kept) and besideOf, the version saved in between. 409 chat_file_read_only for a project chat, a chat in the trash or a file that is not text; 409 safe_ops while safe operations are on; the 404 of a missing file for anyone who may not open it. Each person in the chat sees the change on its file tiles. At most 30 saves and restores a minute per person (429 with retryAfter). Audited (chat.file_version).' }),
  restoreChatFileVersion: endpoint({ method: 'POST', path: '/api/chats/:id/files/:fileId/versions/:version/restore', auth: 'user', owner: 'B', response: ChatFileSaved, summary: 'Restore version :version of a file kept with a chat shared with people: a new newest version with its bytes; nothing is overwritten (at the 20-version cap the oldest after the first goes: pruned). The same rights, refusals and limit as a save. Audited (chat.file_restore).' }),
  listChatThread: endpoint({ method: 'GET', path: '/api/chats/:id/messages/:messageId/thread', auth: 'user', owner: 'B', query: ListChatThreadQuery, response: ChatThreadPage, summary: 'The thread under a finished AI answer of a shared chat I see: the answer as I see it and a page of the replies (newest page first, oldest first within it). People only: the AI never reads replies. A chat I do not see, a missing or hidden answer, a question or another chat\'s answer: the same 404. canReply false with readOnlyReason while safe operations are on, the chat is in the trash or no longer shared.' }),
  sendChatThreadReply: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/thread', auth: 'user', owner: 'B', status: 201, body: SendChatThreadReplyBody, response: ChatThreadReply, summary: 'Reply under a finished answer (done or stopped) of a shared chat I may continue, as myself. The same clientId again returns the first reply. Access is checked before the sending budget (429 with retryAfter, the rooms\' budget); at most 500 replies (409 thread_full). The answer\'s asker and everyone who replied get one Inbox notice per unread thread, and a push while "Replies in threads I\'m part of" is on.' }),
  deleteChatThreadReply: endpoint({ method: 'DELETE', path: '/api/chats/:id/thread-replies/:replyId', auth: 'user', owner: 'B', response: empty, status: 204, summary: 'Delete a reply for everyone (no undo): its author, or whoever may moderate the chat (a project chat: its creator or a project editor; a chat shared with people: its creator). A moderator\'s delete is audited with ids only. A reply of another chat: 404.' }),
  markChatThreadRead: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/thread/read', auth: 'user', owner: 'B', body: MarkChatThreadReadBody, response: empty, status: 204, summary: 'I read a thread I follow up to this reply: its notice counts as read; my other windows hear it. Never past the thread\'s own replies.' }),
  // a shared chat as a group chat with Trina (server/src/chat/people-messages.ts)
  listPeopleMessages: endpoint({ method: 'GET', path: '/api/chats/:id/people-messages', auth: 'user', owner: 'B', query: ListPeopleMessagesQuery, response: PeopleMessagesPage, summary: 'The people messages of a shared chat I see (people talking to each other; never a turn), newest page first, oldest first within it; the apps merge them with the conversation by time. Quotes are rendered for me now (an answer hidden from me reads as withheld, a deleted message as deleted). A chat I do not see: the 404 of a missing chat.' }),
  sendPeopleMessage: endpoint({ method: 'POST', path: '/api/chats/:id/people-messages', auth: 'user', owner: 'B', status: 201, body: SendPeopleMessageBody, response: PeopleMessage, summary: 'A message to the people of a shared chat I may continue, as myself: saved at once, even while Trina works (no turn, no busy check, no queue, no AI budget), and never a "no" to a card of mine. Not to Trina: she reads it only as other people\'s words in the next turn of whoever asks her. A comment (docs/decisions/20261211-comments-under-answers.md): answerId names the answer it is under (an answer of this chat I see, else 404), null or absent the chat itself. A chat of one person: 409 people_messages_shared_only. The same clientId again returns the first message. Mentions are kept only for people who see the chat now; a reply quotes a message of this chat I see (else 404). Photos and files (attachmentIds, text then optional) are my uploads or team files of this chat, kept where its messages to Trina keep theirs: whoever sees the chat opens them, nobody else.' }),
  readComments: endpoint({ method: 'POST', path: '/api/chats/:id/comments/read', auth: 'user', owner: 'B', body: ReadCommentsBody, response: z.object({ ok: z.literal(true) }), summary: 'I have read the comments under an answer of a shared chat I see (answerId null: the chat\'s own comments) up to now: its "N comments" line stops being orange for me (docs/decisions/20261211-comments-under-answers.md). Anyone who cannot see the chat: the 404 of a missing chat; an answer not of this chat: 404.' }),
  editPeopleMessage: endpoint({ method: 'PATCH', path: '/api/chats/:id/people-messages/:messageId', auth: 'user', owner: 'B', body: EditPeopleMessageBody, response: PeopleMessage, summary: 'Its author changes a people message, any time ("(edited)"); what Trina was given before is not changed. Anyone else: 403 people_message_not_yours. A deleted one: 409.' }),
  deletePeopleMessage: endpoint({ method: 'DELETE', path: '/api/chats/:id/people-messages/:messageId', auth: 'user', owner: 'B', response: PeopleMessage, summary: 'Delete a people message for everyone (a "deleted message" stub stays; its notices go): its author, or whoever moderates the chat (its creator; a project chat\'s project editors). A moderator\'s delete is audited with ids only.' }),
  chatMentionPeople: endpoint({ method: 'GET', path: '/api/chats/:id/mention-people', auth: 'user', owner: 'B', query: ChatMentionPeopleQuery, response: ChatMentionPeople, summary: 'Who "@" may mention in this shared chat: the people who see it now, never me. A chat of one person: none. everyone: how many "@everyone" would tell when I may use it (2+ people; a chat the whole team sees: owners and admins only); with answerId, without those that answer is hidden from.' }),
  chatWatchers: endpoint({ method: 'GET', path: '/api/chats/:id/viewers', auth: 'user', owner: 'B', response: ChatWatchers, summary: 'The work card\'s "who has it open now" of a shared chat I see: the people other than me whose app shows this chat now (the window report the apps send for the AI\'s looking_at, in memory only), each one in the chat\'s audience now and passing its gate. A chat of one person: none. A chat I do not see: the 404 of a missing chat.' }),
  setChatNotifyLevel: endpoint({ method: 'PUT', path: '/api/chats/:id/notify-level', auth: 'user', owner: 'B', body: SetChatNotifyLevelBody, response: Chat, summary: 'My notice level for a shared chat I see (as chat rooms have): all, mentions or off (quiet: no number in totals, no push); null: my room default, else the chat\'s kind (a chat shared with people: all; a project\'s chat: mentions). Mine only. A chat of one person: 400 chat_mute_people_only.' }),
  markStepsUndone: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/undone', auth: 'user', owner: 'B', body: MarkStepsUndoneBody, response: empty, status: 204, summary: 'After the app took back steps of my own answer with Undo (a memory, a skill, items put in the trash; through their own routes), record them as undone (Step.undone) so the step and the answer say "Undone" after a reload, and the answer\'s file line no longer says those files are in the trash. Only the answer\'s asker; a step with nothing to undo is skipped; the steps go to the chat\'s open windows.' }),
  setStepTeamOffer: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/team-offer', auth: 'user', owner: 'B', body: SetTeamOfferBody, response: empty, status: 204, summary: 'After I sent the skill a step of my own answer offered to the team ("Suggest to team", through the skill suggestion routes), or closed that offer, record it on the step (Step.skill.teamOffer) so the offer does not show again, also after a reload. Only the answer\'s asker; a step whose offer is not open is skipped; the step goes to the chat\'s open windows.' }),
  messageSources: endpoint({ method: 'GET', path: '/api/chats/:id/messages/:messageId/sources', auth: 'user', owner: 'B', response: MessageSources, summary: 'The files the AI read or saw passages of for this answer, each checked against the viewer\'s access now (no name or path for the others).' }),
  regenerate: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/regenerate', auth: 'user', owner: 'B', status: 202, body: RegenerateBody, response: TurnStarted, summary: 'New answer to the same user message (sibling of :messageId, an assistant message).' }),
  editMessage: endpoint({ method: 'POST', path: '/api/chats/:id/messages/:messageId/edit', auth: 'user', owner: 'B', status: 202, body: EditMessageBody, response: TurnStarted, summary: 'Edited copy of user message :messageId as a new branch, then answer it.' }),
  selectBranch: endpoint({ method: 'POST', path: '/api/chats/:id/branch', auth: 'user', owner: 'B', body: SelectBranchBody, response: MessagesPage, summary: 'Switch the visible branch ("< 2/3 >"); returns the newest page of the new path.' }),
  listTurnRequests: endpoint({ method: 'GET', path: '/api/chats/:id/requests', auth: 'user', owner: 'B', response: z.object({ items: z.array(OpenTurnRequest) }), summary: 'Open ask_user / browser site cards of the running turn of this chat.' }),
  // here, not in rooms.ts: ws.ts (TurnRequest) and this file import rooms.ts
  connectTurn: endpoint({ method: 'POST', path: '/api/turns/:id/connect', auth: 'user', owner: 'B', body: TurnConnectBody, response: TurnConnectResult, summary: 'Finish a connect_service card: add the connection with a sealed key, after a sign-in, or skip' }),
  turnRequestDetail: endpoint({ method: 'GET', path: '/api/turns/:id/requests/:requestId/details/:index', auth: 'user', owner: 'B', response: z.object({ text: z.string() }), summary: 'The whole text of a card detail that the card carries only the start of (ConfirmDetail.fullChars), of an own open card.' }),
  answerTurn: endpoint({ method: 'POST', path: '/api/turns/:id/answer', auth: 'user', owner: 'B', body: TurnAnswerBody, response: empty, status: 204, summary: 'Answer an ask_user card or a browser site confirmation of an own running turn.' }),

  listProjects: endpoint({ method: 'GET', path: '/api/projects', auth: 'user', owner: 'B', query: ProjectsQuery, response: z.object({ items: z.array(Project) }), summary: 'Projects whose folder the caller can read; manage=1 (the owner and admins): also the team projects they manage without being a member, without their contents; and for everyone the team projects in the trash they are a member of (name and state only).' }),
  // docs/DECISIONS.md "Projects from before the update: one card, Add me to these" (Admin › Home)
  getProjectsUpdateNotice: endpoint({ method: 'GET', path: '/api/projects/update-notice', auth: 'user', owner: 'B', response: ProjectsUpdateNotice, summary: 'For the owner or an admin: the team projects from before the update to members-only projects (0.4.0 to 0.5.0) that they read by their role then and do not read now, by name, for one card on Admin › Home. Empty for members, after the card was dismissed, and for people who were not the owner or an admin at the update.' }),
  joinProjectsUpdateNotice: endpoint({ method: 'POST', path: '/api/projects/update-notice/join', auth: 'user', owner: 'B', response: ProjectsUpdateJoined, summary: '"Add me to these": the caller becomes a member of every project on their card, each saved as Add me on the project saves it (audited per project with self, its members told), plus one audit row. Projects not on the card are never touched; one that cannot be saved is skipped and counted.' }),
  dismissProjectsUpdateNotice: endpoint({ method: 'POST', path: '/api/projects/update-notice/dismiss', auth: 'user', owner: 'B', response: empty, status: 204, summary: 'Hide the card for good, for the caller (every device).' }),
  createProject: endpoint({ method: 'POST', path: '/api/projects', auth: 'user', owner: 'B', status: 201, body: CreateProjectBody, response: Project, summary: 'New project: a new team project folder projects/<name> with participants (members too, unless the team lets only admins), or a personal one in users/<me>/projects/<name>. Nowhere else.' }),
  previewProjectAccess: endpoint({ method: 'POST', path: '/api/projects/access-preview', auth: 'user', owner: 'B', body: ProjectAccessPreviewBody, response: ProjectAccessPreview, summary: 'Dry run: how many people would see a new team project with these participants (for the owner and admins also apart: by its rules, by role only), or (projectId: its creator or an admin) who gains and loses an existing one, what the people who gain it would see, and whether saving also writes the floor rule or puts the creator\'s rule back (the screen asks first then). Nothing is saved. At most 60 a minute per person (429).' }),
  wideningAnswers: endpoint({ method: 'POST', path: '/api/sharing/widening-answers', auth: 'user', owner: 'B', body: WideningAnswersBody, response: WideningAnswers, summary: 'The widening list: the answers of a team project\'s shared chats (target project) or of one chat outside projects (target chat: its Share dialog\'s whole list in add; its creator only) that the people its Members dialog would add start seeing although they used places some of them can\'t open, newest first, 20 a page (the caller\'s own view: answers hidden from them left out, a place by name only when they may open it, "missed by" only the people and groups they picked). Whoever may change its members (403 widening_not_allowed to another viewer, 404 to anyone else). The first page takes a room-send token (429); a cursor of a list whose people or position changed answers 409 changed. Nothing is saved.' }),
  getProject: endpoint({ method: 'GET', path: '/api/projects/:id', auth: 'user', owner: 'B', query: ProjectsQuery, response: Project, summary: 'One project (manage=1: also one the owner or an admin manages without being a member, without its contents, or one in the trash the caller is a member of: name and state only).' }),
  restoreProject: endpoint({ method: 'POST', path: '/api/projects/:id/restore', auth: 'user', owner: 'B', response: Project, summary: 'Put a team project whose folder is in the trash back, with its folder (the owner or an admin, or its creator while a member; audited).' }),
  getProjectPeople: endpoint({ method: 'GET', path: '/api/projects/:id/people', auth: 'user', owner: 'B', response: ProjectPeople, summary: 'Who is in a team project in projects/<name>, each person once with their photo, groups expanded (the groups only for whoever manages it). Its members, and the owner and admins who manage it; anyone else 404. 409 project_personal for a personal project, project_legacy for one made before outside projects/.' }),
  getProjectAccess: endpoint({ method: 'GET', path: '/api/projects/:id/access', auth: 'user', owner: 'B', response: ProjectAccess, summary: 'Who sees a team project: its participants, the rules the project screen does not change, the rules hash (its creator or an admin).' }),
  putProjectParticipants: endpoint({ method: 'PUT', path: '/api/projects/:id/participants', auth: 'user', owner: 'B', body: PutProjectParticipantsBody, response: ProjectAccess, summary: 'Change who sees a team project in projects/<name> (its creator or an admin): the folder rules, as Admin › Folder permissions saves them (409 rules_changed when they changed since expectedHash; audited; people who lose it lose its shared chats).' }),
  updateProject: endpoint({ method: 'PATCH', path: '/api/projects/:id', auth: 'user', owner: 'B', body: UpdateProjectBody, response: Project, summary: 'Edit name / instructions (the creator or an admin, with write access to the folder; audited, readers notified). shareChats: false is 409 share_chats_always (a team project always shares its new chats). folderPath: admins only, for a project whose folder is in the trash or missing, to an existing projects/<name>.' }),
  shareProject: endpoint({ method: 'POST', path: '/api/projects/:id/share', auth: 'user', owner: 'B', body: ShareProjectBody, response: ShareProjectResult, summary: 'Make a personal project a team project: a new projects/<name> with participants, the files copied into it, the project pointed at it; then the personal folder goes to the caller\'s trash (the files moved; a refusal leaves it).' }),
  leaveProject: endpoint({ method: 'POST', path: '/api/projects/:id/leave', auth: 'user', owner: 'B', response: LeaveProjectResult, summary: 'Leave a team project in projects/<name> (a member who reads it): their own rule becomes a "no access" rule of their own, recorded as a leave, so a group that holds them keeps it for the others and they stay out until added back by name. Their private chats in it move to their own chats; audited. 409 project_last_member (nobody else reads it), project_personal, project_not_leavable (not in place or in the trash). Anyone else 404.' }),
  deleteProject: endpoint({ method: 'DELETE', path: '/api/projects/:id', auth: 'user', owner: 'B', query: DeleteProjectQuery, response: empty, status: 204, summary: 'Delete the project. A team project in projects/<name> whose folder is in place goes to the trash with its folder first (it stays, inTrash, until restored); a second DELETE, or any other project: for good (the creator or an admin; private chats stay, without project; its shared chats go to their creators\' trash and stop being shared, or are deleted for good when the creator would not see the project).' }),
} as const

/** Does this answer only report a failure: its last tool step failed (not one the time limit or Stop cut off)? Such an
 * answer is a note to the person who asked, never something to post to a room (QA TC-v2f-A3): the apps hide "send to a
 * room" under it, and the server refuses it unless the answer made a file (server/src/chat/answer-share.ts). */
export function answerEndsInFailure(steps: readonly Pick<Step, 'kind' | 'status' | 'paused' | 'stopped' | 'tool'>[]): boolean {
  const last = [...steps].reverse().find((s) => s.kind === 'tool')
  // (a failed look-up the answer went on without, a read, a search, a listing, is not the answer's point)
  return !!last && last.status === 'error' && !last.paused && !last.stopped && !LOOK_UP.test(last.tool ?? '')
}
const LOOK_UP = /(^|__)(read|grep|glob|list|search|find|room_read|rooms|web_fetch|webfetch|web_search|websearch|who_can_open|toolsearch)([_a-z]*)$/i
