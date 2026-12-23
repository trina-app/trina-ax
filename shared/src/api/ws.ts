// WebSocket protocol (GET /api/ws, tab 4 "WebSocket 이벤트"). Owner: B (server/src/routes/ws.ts, server/src/realtime/*).
//
// One socket per signed-in window. Server events carry a per-user `seq` (1, 2, 3, ... within an `epoch`; the epoch
// is a random id chosen at every server start). The server keeps recent events per user in a memory ring buffer
// (including the text deltas of running answers). Resume rules:
//   connect /api/ws?windowId=W                    -> hello { epoch, seq: current }           (fresh window)
//   connect /api/ws?windowId=W&epoch=E&after=N    -> hello { resumed: true } + every event with seq > N, in order
//        E differs from the server's epoch         -> reset  (server restarted: reload chats/messages from REST)
//        N older than the buffer                   -> resync (reload from REST, then continue after hello.seq)
// Reconnect: wait 0..1 s random, then 1, 2, 4 ... s, at most ~10 s (relay connections drop every 30-60 min).
// Streaming answers are saved to the DB every 0.3 s, so after a REST reload the client appends deltas whose
// `offset` >= the content length it has (drops overlap by offset).
// Keep-alive: the server sends a WebSocket protocol ping every 20 s (browsers answer automatically); app-level
// ping/pong is optional for clients that want to notice a dead link sooner.
import { z } from 'zod'
import { UserId, Uuid7 } from '../ids'
import { ApiErrorBody, ErrorCode, RelPath } from './common'
import { AppBrowserCall, AppBrowserResult } from './browser-app'
import { LocalCall, LocalResult } from './local-apps'
import { ChromeComputerAnswer, ChromeComputerAsk } from './chrome-computer'
import { ArtifactSummary, ArtifactType, Attachment, Chat, ChatQueue, PeopleMessage, ChatThreadReply, ChatThreadSummary, Job, JobKind, Memory, Message, MessageStatus, QueueHeld, Step, UserRef } from './entities'
import { CredentialLogin } from './credentials'
import { IntegrationAuth, IntegrationScope, RemoteIntegrationKind } from './integrations'
import { GoogleAppId } from './google-apps'
import { SkillProblem } from './skills'
import { Room, RoomMessage, RoomReaction, RoomThreadSummary } from './rooms'
import { DeckBuild } from './intro-deck'
import { PresenceState, WindowActivity } from './people'
import { ShareCardAsk } from './share-card'
import { endpoint, empty } from './endpoint'

export const WS_PATH = '/api/ws'
/** one client frame over HTTPS (POST, x-mycel-window of the window whose socket is open) instead of the socket: a frame
 * of more than FRAME_POST_BYTES (frame-post.ts) goes this way, which a team reached through the relay would refuse on
 * the socket (docs/decisions/20261223-large-frames-over-http.md) */
export const WS_FRAMES_PATH = '/api/ws/frames'
export const WS_PING_INTERVAL_MS = 20_000
/** Server ring buffer per user: events kept at least this long / this many (whichever is larger). */
export const WS_REPLAY_MIN_EVENTS = 2000
export const WS_REPLAY_MIN_MS = 5 * 60_000
/** The server closes a socket whose unsent backlog exceeds this (slow client); it reconnects and resumes. */
export const WS_MAX_BUFFERED_BYTES = 4 * 1024 * 1024

export const WsClose = {
  /** not signed in / session ended (do not reconnect; go to the sign-in screen) */
  unauthorized: 4401,
  /** bad connect parameters (e.g. no windowId) */
  badRequest: 4400,
  /** Origin not allowed (cross-site WebSocket hijacking guard) */
  forbiddenOrigin: 4403,
  /** client too slow to read; reconnect and resume */
  tooSlow: 4408,
  /** same windowId connected again elsewhere; this socket is replaced */
  replaced: 4409,
  /** signed in, but this sign-in has a step left before team events (an owner's or admin's code, server/src/auth/mfa.ts):
   * do not reconnect; read /api/me, the app shows the step. Not 4401: a page from before this code (an open window
   * across an update) signed out as "session expired" at 4401 and looped at every sign-in; it reconnects quietly at
   * an unknown code instead (docs/AGENTS/plan/20261202-2355-mfa-pending-bounce.md) */
  signInStep: 4428,
  /** server restarting (reconnect) */
  serviceRestart: 1012,
} as const

export const WsConnectQuery = z.object({
  windowId: z.string().min(8).max(64).regex(/^[A-Za-z0-9_-]+$/),
  epoch: z.string().max(64).optional(),
  after: z.coerce.number().int().nonnegative().optional(),
  /** the desktop app's in-app browser version (BROWSER_BRIDGE_VERSION) when the page runs in it; absent: 0 */
  pane: z.coerce.number().int().min(0).max(1000).optional(),
  /** the desktop app's hello (DesktopBridge.device; docs/decisions/20261201-device-facts-phase0.md): its computer's plain
   * name ("MacBook Pro"), its system's version ("Windows 11") and the computer's random id. Display facts only, cleaned
   * by the server (shared/src/device.ts withHello); a page outside the desktop app sends none. */
  dn: z.string().max(80).optional(),
  dv: z.string().max(80).optional(),
  dc: z.string().max(64).optional(),
})
export type WsConnectQuery = z.infer<typeof WsConnectQuery>

// ---------------- server -> client: control frames (no seq, never replayed) ----------------
export const HelloFrame = z.object({
  type: z.literal('hello'),
  epoch: z.string(),
  /** last seq assigned for this user; events after it will follow */
  seq: z.number().int().nonnegative(),
  resumed: z.boolean(),
  windowId: z.string(),
  serverVersion: z.string(),
  pingIntervalMs: z.number().int().positive(),
})
export const ResyncFrame = z.object({ type: z.literal('resync'), epoch: z.string(), seq: z.number().int().nonnegative(), reason: z.enum(['buffer_overflow']) })
export const ResetFrame = z.object({ type: z.literal('reset'), epoch: z.string(), seq: z.number().int().nonnegative(), reason: z.enum(['server_restarted', 'epoch_mismatch']) })
export const PongFrame = z.object({ type: z.literal('pong'), t: z.number() })
export const ErrorFrame = z.object({ type: z.literal('error'), code: ErrorCode, message: z.string() })
/**
 * Who on the team is online or away (docs/DECISIONS.md "접속 상태"). A state, not an event: no seq, never replayed.
 * `full`: the whole list, sent right after `hello` (and any replay) on every connection; anyone not in it is offline.
 * Else only people whose state changed (offline included). Each entry is a person's id and state, nothing else (no
 * device, window count or time). Everyone signed in to the team gets it, and only active accounts are in it.
 */
export const PresenceFrame = z.object({
  type: z.literal('presence'),
  full: z.boolean(),
  people: z.array(z.object({ id: UserId, state: PresenceState })),
})
export type PresenceFrame = z.infer<typeof PresenceFrame>
/** A page sends "typing" at most this often while keys are pressed in a room's box (docs/DECISIONS.md "입력 중 표시"). */
export const ROOM_TYPING_EVERY_MS = 3000
/** A person drops off the line this long after their last "typing" (no "stopped" needed: a closed laptop says nothing). */
export const ROOM_TYPING_EXPIRES_MS = 5000
/**
 * Someone else is writing in a room's box (threadRootId null) or a thread's box (docs/DECISIONS.md "입력 중 표시"). A
 * state, not an event: no seq, never replayed, nothing stored. Only to the other members who can read that place; only
 * the person's id (the page names them as it names them elsewhere). `typing: false`: they sent, emptied the box or left.
 */
export const RoomTypingFrame = z.object({
  type: z.literal('room.typing'),
  roomId: Uuid7,
  threadRootId: Uuid7.nullable(),
  userId: UserId,
  typing: z.boolean(),
})
export type RoomTypingFrame = z.infer<typeof RoomTypingFrame>
export const ControlFrame = z.discriminatedUnion('type', [HelloFrame, ResyncFrame, ResetFrame, PongFrame, ErrorFrame, PresenceFrame, RoomTypingFrame])
export type ControlFrame = z.infer<typeof ControlFrame>

// ---------------- server -> client: events (seq, replayable) ----------------
const ev = <T extends string, D extends z.ZodType>(type: T, data: D) =>
  z.object({ type: z.literal(type), seq: z.number().int().positive(), at: z.number().int(), data })

export const SkillWritePreview = z.object({
  kind: z.literal('skill_write'),
  path: RelPath,
  isNew: z.boolean(),
  /** the skill's name from its header; null = a team rule (a .md without a header) or not Markdown */
  skillName: z.string().nullable(),
  /** why this file does not load as a skill (the same codes as GET /api/skills/issues); absent: nothing to warn about */
  problem: SkillProblem.optional(),
  /** a skill of the same name at another level the person sees (docs/DECISIONS.md "Project skills": a project only adds
   * names): the line to show, in the person's language. `hidden`: this one would never run (a project skill under a
   * wider one's name), so the card offers another name instead of saving */
  sameName: z.object({ text: z.string().max(400), hidden: z.boolean() }).optional(),
  /** "@@ … @@" unified diff of the text (a new file: every line added), or a one-line summary for other files */
  diff: z.string(),
  added: z.number().int().nonnegative(),
  removed: z.number().int().nonnegative(),
  truncated: z.boolean(),
  /** a new skill's other files that this one card also saves (docs/decisions/20261117-new-skill-files-on-card.md): plain
   * text files the AI wrote into the new skill's folder before its SKILL.md, held until this card. Each with its size,
   * its first lines and its whole text: nothing is saved that the card does not show */
  files: z.array(z.object({ path: RelPath, size: z.number().int().nonnegative(), lines: z.string().max(1000), text: z.string().max(20_000), truncated: z.boolean() })).max(5).optional(),
})
export type SkillWritePreview = z.infer<typeof SkillWritePreview>

/** What a server check is about to let out, shown in full (docs/DECISIONS.md "Outbound web channels"): what a connected
 * service is sent, a scheduled task's instruction and the addresses it may open. `fields` (who receives it: to, channel,
 * repo, address …) come first; the whole `text` is shown, scrollable, with its size (one click away with `exact`);
 * `marks` are long random-looking parts of it (they can carry data in an address) to highlight. */
export const ConfirmDetail = z.object({
  label: z.string(),
  text: z.string(),
  /** show the first this many characters of `text` and the rest on request ("전체 보기"); absent: all of it */
  collapsedAt: z.number().int().positive().optional(),
  /** `text` is only the start of a longer text of this many characters (a write of millions of characters to a connected
   * service): the whole text is read on request, GET /api/turns/:id/requests/:requestId/details/:index (server
   * chat/card-fold.ts), while the card is open. A client that does not know this shows the start. */
  fullChars: z.number().int().positive().optional(),
  /** `code`: a script exactly as it runs (a declared CLI's stdin), shown in a code block with its spacing; a client that
   * does not know it shows the value as before */
  fields: z.array(z.object({ name: z.string(), value: z.string(), code: z.literal(true).optional() })).optional(),
  marks: z.array(z.string()).optional(),
  /** `fields` show every value of `text` in full, each under a name in words (a connected service's call: "받는 사람",
   * "제목"), and `text` is its exact form (the call's JSON): the card shows the fields and puts the text one click away
   * ("보내는 내용 그대로 보기"), the marks highlighted in both. A client that does not know this shows the text as before. */
  exact: z.literal(true).optional(),
  /** the text is code or a file's content a non-developer need not read to decide (a dev-environment command, what a
   * file will hold): the card shows its label, the fields and its size, and the text behind "자세히". A client that does
   * not know this shows the text as before. */
  folded: z.literal(true).optional(),
  /** the question says what happens in plain words; this detail (its fields, code, ids and text) is for people who want
   * it, behind one "자세히" (docs/decisions/20261122-connector-always-allow.md). A client that does not know this shows
   * the detail as before. */
  hidden: z.literal(true).optional(),
  /** `text` is the JSON of a connected service's call, written by the server, and never code that runs: the card may show
   * it as plain lines with the JSON behind "자세히" (web lib/cardPayload.ts). Nothing else folds by its shape: a file's
   * content, a scheduled task's instruction or a message stay as sent. A client that does not know this shows the text. */
  callJson: z.literal(true).optional(),
  /** `text` is a list of names (files to delete, move or attach), not text that goes out: the card shows no size
   * (QA TC-091: "23 characters" counted the letters of a path) */
  noSize: z.boolean().optional(),
  /** `text` is a message as a room will show it (post_to_room's card, QA TC-4791): the card formats it with the chat's
   * Markdown renderer and shows no size. Set only when the text has no web address and no marks, so nothing a link would
   * hide is hidden. A client that does not know this shows the text as before. */
  markdown: z.literal(true).optional(),
  /** whole lines of `text` to show in red with a short note after them (the AI's members card: a name that is not in
   * the person's own messages, "내 메시지에 없는 이름이에요"). `text` holds them too, so a client that does not know this
   * still shows every line. */
  alerts: z.array(z.object({ text: z.string(), note: z.string() })).max(50).optional(),
  /** files this detail lists by name and size, each opened on request in the file viewer (a skill's files: the card
   * never carries their whole text, owner 2026-11-23 "무거운것도 문제야"). A client that does not know this shows the
   * text as before. `sha`: each file's hash, so a waiting card whose files changed reads differently (sameCard). */
  open: z.array(z.object({ path: z.string().max(1024), size: z.number().int().nonnegative(), sha: z.string().max(128).optional() })).max(500).optional(),
})
export type ConfirmDetail = z.infer<typeof ConfirmDetail>

/** The template picker's free-form option (AskUserRequest.templates): "템플릿 없이", the free-form artifact tool */
export const ASK_TEMPLATE_FREE = 'free'

export const AskUserRequest = z.object({
  kind: z.literal('ask_user'),
  requestId: z.string(),
  question: z.string(),
  options: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
  multiple: z.boolean().optional(),
  allowText: z.boolean().optional(),
  /** the AI's card that asks several things at once (2-4, shared/src/ask-questions.ts): each question with its own
   * options, answered together with one send; `question` then names them all (askQuestionsText) and `intro` is the
   * AI's line above them. A client that does not know this shows `question` and takes a typed answer. */
  questions: z.array(z.object({
    question: z.string(),
    options: z.array(z.object({ label: z.string(), value: z.string() })).optional(),
    multiple: z.boolean().optional(),
    allowText: z.boolean().optional(),
  })).max(4).optional(),
  intro: z.string().optional(),
  /** the AI asks which artifact template to use (docs/decisions/20261209-artifacts-template-picker.md): every option's
   * value is a template id the server knows (or `free`, "템플릿 없이"), and the server adds each template's card here
   * so the app shows a picker (name, kind, a small preview, its layouts) in place of plain buttons. Presentation only:
   * the options stay what the answer binds to. A client that does not know this shows the options as before. */
  templates: z.array(z.object({
    id: z.string().max(60),
    kind: z.enum(['slides', 'document', 'dashboard']),
    name: z.string().max(120),
    /** the template's layout names (slides and dashboards; a document's blocks are the same for every template) */
    layouts: z.array(z.string().max(60)).max(40),
    /** a team template (`team:<uuid>`, saved from an artifact): the app shows these first, under "우리 팀" */
    team: z.boolean().optional(),
  })).max(12).optional(),
  /** with `templates`: the brand the chosen template will be drawn with (decision
   * docs/decisions/20261214-artifacts-project-brand.md): the chat's project's own kit, else the team's; absent when
   * neither is saved (the templates' own colours). Colours as #rrggbb, already contrast-checked (brand-tokens.ts). */
  templateBrand: z.object({
    source: z.enum(['project', 'team']),
    brand: z.string().regex(/^#[0-9a-f]{6}$/),
    brand2: z.string().regex(/^#[0-9a-f]{6}$/),
    paper: z.string().regex(/^#[0-9a-f]{6}$/),
    ink: z.string().regex(/^#[0-9a-f]{6}$/),
    font: z.string().max(200),
  }).optional(),
  /** when the card closes by itself (the AI then continues without an answer) */
  expiresAt: z.string().optional(),
  /** 'server': a safety check the server raised inside a tool call (an unseen web address, saving where more people
   * see it, remember after outside content), shown with its own header. The AI's ask_user never sets it, so a
   * question the AI writes cannot pass for one (design tab 7 "화면 보안"). */
  origin: z.literal('server').optional(),
  /** a server check that shows what is about to be saved (the AI saving under skills/: team skills and team rules
   * every teammate's AI follows): the file, new or changed, and the change as a unified diff (cut when long) */
  preview: SkillWritePreview.optional(),
  /** a server check: exactly what is about to go out, each block in full (ConfirmDetail) */
  details: z.array(ConfirmDetail).max(8).optional(),
  /** a server check whose three choices are buttons in this order, the first the main one and the last the "no" (a
   * room's change card: 이번만 허용, 이 방에서는 항상 허용, 허용 안 함); absent: two choices are buttons, more are radios */
  buttons: z.literal(true).optional(),
  /** with `buttons`: four choices shown as one row of buttons too (a connector card: 허용, 항상 허용, <connector> 전체 항상
   * 허용, 안 함; docs/decisions/20261123-one-always-allow.md); absent, four choices are radios (the folder access card). A
   * client that does not know this shows radios. */
  row: z.literal(true).optional(),
  /** a server check: one line under its buttons, what a choice covers */
  note: z.string().max(300).optional(),
  /** a connector's card (a write or an unsure call at a connection): which connection, so the card shows its logo from
   * the reader's own list (docs/decisions/20261129-connector-icons.md). Only its id: a client that does not know this,
   * or a reader who does not see the connection, shows the card as before. */
  connection: z.object({ id: z.string().min(1).max(100) }).optional(),
  /** a server check: a part of `question` (its first match) that shows `title` on hover: the wider-audience card's
   * file name with the whole place in words (docs/decisions/20261122-widening-card-wording.md). A client that does not
   * know this shows the question as before. */
  placeTip: z.object({ text: z.string().min(1).max(300), title: z.string().max(1000) }).optional(),
  /** a server check before files are shared or a share is stopped (api/share-card.ts): the files and people as rows.
   * The card shows these in place of `question` and `details`, and turns into the result (`Step.shared`) */
  share: ShareCardAsk.optional(),
  /** server cards of one kind that one answer raised (three skills to the team, two room posts): the app shows the
   * cards of one answer with the same `key` and the same options as ONE card, each item on a line and one set of
   * buttons; one press answers each of them (an unticked item gets the last option, the "no"). Presentation only: the
   * question and details stay what the press binds to (chat/open-questions.ts sameCard ignores this). `item` set: the
   * card leads in plain words (`one` / `many`, the items, `summary`) and its question and details are behind "자세히",
   * also when it is alone; without it the items keep their whole question and details. A client that does not know
   * this shows each card as before. */
  batch: z.object({
    key: z.string().min(1).max(200),
    /** the question for this card alone, and for n of them ("{n}": the count) */
    one: z.string().max(300).optional(),
    many: z.string().max(300).optional(),
    /** this item in plain words: its name, a line about it (a skill's description), a line it must not hide */
    item: z.string().max(200).optional(),
    about: z.string().max(300).optional(),
    warn: z.string().max(600).optional(),
    /** what it does, once for the whole card (the same line of several items shown once); `summaryMany` for n */
    summary: z.string().max(300).optional(),
    summaryMany: z.string().max(300).optional(),
  }).optional(),
})
/** browser wants to open an office-network (private) address: ask once / always / deny */
export const BrowserSiteRequest = z.object({ kind: z.literal('browser_site'), requestId: z.string(), url: z.string(), host: z.string(), reason: z.string().optional(),
  /** the team's "Always allow" switch is off (Admin › Team AI settings): the card offers no Always; older servers omit it */
  noAlways: z.literal(true).optional(),
  /** the card is about the person's own Chrome (docs/decisions/20261128-trina-in-chrome.md): a public site, or an
   * office-network address with `office`; absent: the in-app browser's office-network card */
  chrome: z.literal(true).optional(),
  /** the site "Always allow" keeps (shared/src/web-site.ts siteToKeep), named on its button; absent: no Always for good
   * here (an IP address, a public suffix, a random-looking name) */
  site: z.string().max(260).optional(),
  /** the name of the person's browser profile the site would open in (`chrome`) */
  profile: z.string().max(60).optional(),
  /** with `chrome`: an office-network address (not a public site) in that profile; Always keeps the office grant for
   * the host (`site` is the host). Older web apps ignore it and show the Chrome card (QA TC-9642) */
  office: z.literal(true).optional(),
  /** "Allow all sites in this profile" is offered (decision `all`; docs/decisions/20261129-chrome-profile-allow-all.md) */
  allSites: z.literal(true).optional(),
  /** ...and with it "모든 프로필에 적용" (decision `all_profiles`; docs/decisions/20261130-browser-all-profiles.md); an older
   * server leaves it out and does not take that answer */
  allProfiles: z.literal(true).optional(),
  /** One question for everything (docs/decisions/20261217-chrome-ext-one-prompt.md): a client that knows it shows only
   * Allow once / Always allow / Don't allow, and its Always allow (decision `everything`) lets the AI use every site and
   * the browsing history in all the person's profiles, now and later. `allSites`/`allProfiles` stay for older clients. */
  everything: z.literal(true).optional() })
/** Where a pasted program runs: on the person's computer (the desktop app, after its own confirm there) or on the team
 * server, in its own sandbox. */
export const ProgramPlace = z.enum(['computer', 'server'])
export type ProgramPlace = z.infer<typeof ProgramPlace>
/** One program of a paste card (or one install line, `install`): its name, the exact command line with each secret shown as •••• (localCommandLines),
 * and each secret as its own field. `filled`: the value was found in the person's own message in this chat and the
 * server holds it for this card (never sent here); the person may type another. `caution`: no item parsed from the
 * person's own recent messages is its exact twin (same command, arguments and setting names): the AI found or changed
 * it. `computerOnly`: it can only run on a computer (docker). */
export const ConnectProgramItem = z.object({
  name: z.string(),
  line: z.string(),
  fields: z.array(z.object({ name: z.string(), filled: z.boolean() })).max(40),
  caution: z.boolean(),
  computerOnly: z.literal(true).optional(),
  /** an install line (npm i -g, pip install, pipx install, uv tool install): `line` is the command that installs it into
   * the person's own dev environment on the team server, for them alone ("Just me"), wherever the card's programs run.
   * No fields. Older servers never send it. */
  install: z.literal(true).optional(),
})
export type ConnectProgramItem = z.infer<typeof ConnectProgramItem>
/** A paste card's programs, where they may run (the first is the default) and whether "Everyone" is offered (an owner or
 * admin, on a server that runs programs; the role is read again when Connect is pressed). */
export const ConnectProgram = z.object({
  items: z.array(ConnectProgramItem).min(1).max(20),
  places: z.array(ProgramPlace).min(1).max(2),
  everyone: z.boolean(),
  /** lines for the person about parts of the paste that are not on the card, in their language: an install line that
   * does not run here and its real cause (a confidential or shared chat, commands off for them or the team). Older
   * servers never send it. */
  notes: z.array(z.string().max(600)).max(4).optional(),
})
export type ConnectProgram = z.infer<typeof ConnectProgram>
/** The AI filled in a connection for the person to finish (connect_service, docs/INTEGRATIONS.md "Connecting from a chat").
 * The card shows where a key or sign-in goes (`service.host`). The person pastes the key into the card or signs in; the
 * key goes from the card to POST /api/turns/:id/connect sealed in the browser ('integration.secret'), never through
 * /answer, whose answers reach the AI. Nothing is connected until the person presses the card's button. */
export const ConnectServiceRequest = z.object({
  kind: z.literal('connect_service'),
  requestId: z.string(),
  /** google_app: Gmail, Google Calendar, Docs or Sheets (`googleApp`): their own on its page, and for an owner or admin
   * also for the team (`teamOffer`); older servers send only service and google_drive */
  target: z.enum(['service', 'google_drive', 'google_app', 'program']),
  /** the service as people call it ("Higgsfield"); "Google Drive" for google_drive, the app's name for google_app */
  name: z.string(),
  /** target google_app: which one */
  googleApp: GoogleAppId.optional(),
  /** google_drive or google_app, for an owner or admin: the card also offers Connect for the team, the same dialog as
   * Admin › Connected apps (a shared Drive, or the team's shared Google account); older servers omit it */
  teamOffer: z.boolean().optional(),
  /** personal: only this person uses it; team: an admin adds it for the team and picks who may use it */
  scope: IntegrationScope,
  /** target 'service': the connection the AI filled in. host = the address's host, the card's main line */
  service: z.object({ kind: RemoteIntegrationKind, url: z.string(), host: z.string(), auth: IntegrationAuth, authHeader: z.string().nullable() }).optional(),
  /** a connection template an admin shared with this person (scope personal): connecting it makes their own
   * connection from the template (its address, sign-in method and header fixed), only while the template is the
   * version shown here; older servers omit it */
  template: z.object({ id: z.string(), version: z.number().int().positive() }).optional(),
  /** the person already has this connection and it needs a sign-in or a new key: the card is for that one (its address
   * and sign-in), never a second connection; older servers omit it */
  reconnect: z.boolean().optional(),
  /** the AI named a service in the app's list (or something that looks like it) at an address that is not that service's
   * official one: the card is titled by the host and says this is not {name}'s official address, which is `url`;
   * older servers omit it */
  notOfficial: z.object({ name: z.string(), url: z.string() }).optional(),
  /** the AI's one line on what it is for */
  why: z.string().optional(),
  /** the server's line shown first: why it asks (this chat holds messages from the person's conversations, which the
   * room card would have said; docs/DECISIONS.md "내 AI 채팅에서 대화방 읽기"); older servers omit it */
  lead: z.string().optional(),
  /** an HTTP API's usage notes as the AI wrote them: saved with the connection exactly as here and given to the AI in
   * later chats (api_request's description), so the card shows them before the person connects */
  notes: z.string().optional(),
  /** a key card: the page on the service's own site where the person gets the key (the AI found it; the server kept it
   * only on the service's site, plain, no query); older servers omit it */
  keyPage: z.string().optional(),
  /** a key card without a keyPage: a help or docs page on the service's own site about getting the key (the card says
   * it is help, never the key page); older servers omit it */
  keyHelp: z.string().optional(),
  /** a reconnect card the person asked for to change a working key: the new key is checked before it replaces the old
   * one (a key that fails leaves the old one working); older servers omit it */
  replaceKey: z.literal(true).optional(),
  /** the service's address carries its key (shown here with the mark): the person pastes the full address into the
   * sealed field instead of a key; older servers omit it */
  addressKey: z.literal(true).optional(),
  /** target 'program': programs the person pasted (a command, a config or an install line) to add as connectors
   * (docs/decisions/20261206-paste-connect.md). Older servers never send it. */
  program: ConnectProgram.optional(),
  /** when the card closes by itself (the AI then continues without it) */
  expiresAt: z.string().optional(),
})
/** A dev-environment command needs a site that is not allowed (docs/DECISIONS.md "Dev environment: sites a person
 * allows"). Raised by the server only (the AI's ask_user cannot make one), for the person who owns the turn, in every
 * window of hers. once: this answer (a job or dev server keeps it); always: her own list of allowed sites; deny. */
export const DevEnvSiteRequest = z.object({
  kind: z.literal('dev_env_site'),
  requestId: z.string(),
  /** the host name, checked by the server (no address, no local name, not the team server); with `hosts`, the first */
  host: z.string(),
  /** every host this card asks for, checked by the server, at most DEV_ENV_CARD_HOSTS; "only these sites" grants exactly
   * these (docs/decisions/20261207-devenv-net-one-card.md). Older servers: absent (one host) */
  hosts: z.array(z.string()).max(8).optional(),
  /** how many more hosts the command was refused that this card does not list (only "all sites" covers them) */
  more: z.number().int().min(0).optional(),
  /** "Allow all sites" (the person's command internet: all sites): yes = offered; team_off = the team's policy is
   * off (the card says so); absent = not offered (this server cannot, or the team's Always switch is off) */
  full: z.enum(['yes', 'team_off']).optional(),
  /** the team's Always switch is off: the card offers "this answer only" and no Always (as the office card) */
  noAlways: z.literal(true).optional(),
  /** the command that needs it, secrets hidden */
  command: z.string().optional(),
  /** the person's own list of allowed sites is full (DEV_ENV_MAX_USER_SITES): the card offers no Always and says so,
   * with where to remove sites; older servers omit it */
  listFull: z.literal(true).optional(),
  expiresAt: z.string().optional(),
})
export const TurnRequest = z.discriminatedUnion('kind', [AskUserRequest, BrowserSiteRequest, ConnectServiceRequest, DevEnvSiteRequest])
export type TurnRequest = z.infer<typeof TurnRequest>

export const FileChange = z.object({
  path: RelPath,
  action: z.enum(['create', 'update', 'delete', 'move', 'restore', 'mkdir']),
  /** move: old path */
  from: RelPath.optional(),
  by: UserRef.nullable(),
  turnId: Uuid7.nullable(),
})
export type FileChange = z.infer<typeof FileChange>

export const ServerEvent = z.discriminatedUnion('type', [
  /** a message appeared that this window didn't create (another window/device of the same person) */
  ev('message.created', z.object({ chatId: Uuid7, message: Message })),
  /** answer text; offset = position in message.content where `text` starts. reset: the text from offset on is
   * discarded first (a refused attempt's partial answer before the retry), then `text` follows */
  ev('message.delta', z.object({ chatId: Uuid7, messageId: Uuid7, offset: z.number().int().nonnegative(), text: z.string(), reset: z.literal(true).optional() })),
  /** tool step started / updated / ended (same step.id) */
  ev('message.step', z.object({ chatId: Uuid7, messageId: Uuid7, step: Step })),
  /** finished: done / error / stopped; the full final message (content, steps, file summary, usage) */
  ev('message.done', z.object({ chatId: Uuid7, messageId: Uuid7, status: MessageStatus, message: Message })),
  /** an answer's attached files changed while it runs (the AI attached a file: server/src/chat/work-file-tool.ts), as
   * this person may see them; message.done carries them too. An older page ignores it */
  ev('message.attachments', z.object({ chatId: Uuid7, messageId: Uuid7, attachments: z.array(Attachment) })),
  /** the AI provider is busy (a short 429 or a 529) and the engine is trying again: busy true; false when the provider
   * answers again. The web app also clears it when text or a step of that answer arrives, or the answer ends. */
  ev('turn.busy', z.object({ chatId: Uuid7, messageId: Uuid7, turnId: Uuid7, busy: z.boolean() })),
  ev('queue.position', z.object({ chatId: Uuid7, messageId: Uuid7, turnId: Uuid7, position: z.number().int().nonnegative(), epoch: z.string().optional(), revision: z.number().int().nonnegative().optional(), held: QueueHeld.optional() })),
  /** artifact being written (status writing, content so far, throttled) or saved (status done, summary) */
  ev('artifact.updated', z.object({
    chatId: Uuid7, messageId: Uuid7.nullable(), key: z.string(), type: ArtifactType, title: z.string().nullable(),
    status: z.enum(['writing', 'done']), content: z.string().optional(), artifact: ArtifactSummary.nullable(),
  })),
  /** `notify`: a live change worth telling the person about (docs/DECISIONS.md "Session markers"): 'card', a card of the
   * AI opened (to the windows that show it); 'answer', an answer that ran about a minute or longer ended. Never for an
   * answer the person stopped, a server stop, a scheduled run or a turn asked from Slack. Absent: show it, tell nothing.
   * 'deleted' with no chat: a shared project chat this person no longer sees (they lost its project): drop it. */
  ev('chat.updated', z.object({ chatId: Uuid7, change: z.enum(['created', 'updated', 'deleted', 'restored', 'purged']), chat: Chat.nullable(), notify: z.enum(['card', 'answer']).optional(),
    /** a person's message in a chat shared with people gave me a notice that may ring (server/src/chat/message-notices.ts:
     * my settings, quiet hours and mute already decided): the desktop app tells it and the room sound rings, unless the
     * chat is on screen. */
    notice: z.object({ messageId: Uuid7 }).optional() })),
  /** my waiting messages in a chat changed (added, edited, removed, paused, sent): the queue as it is now. Only to me
   * (every window and device of mine), never to anyone else. An older page ignores it (an unknown event). */
  ev('chat.queue', z.object({ chatId: Uuid7, queue: ChatQueue })),
  /** the thread under an AI answer of a shared chat changed (docs/decisions/20261116-chat-answer-threads.md), to each
   * person who sees the chat and the answer now, as they see it: a reply came (`reply`), one was deleted (`replyId`), or
   * I read it on another device (`read`: only to me). `thread`: the summary under the answer for me (null: no replies
   * left). Replayed after a reconnect only while I still see the thread (realtime/hub.ts stillVisible). `notice`: this
   * reply gave me a notice (chat/threads.ts sendReply: 'mention' when it mentions me, else 'reply' in a thread I
   * follow), so the desktop app tells it as the Inbox and push do. Absent: no notice for me. */
  /** a people message of a shared chat changed (docs/decisions/20261210-shared-chat-group-chat.md), to each person who
   * sees the chat now, as they see it (its quote rendered for them): a new one (`created`), one edited or deleted (the
   * message as it is now, a stub for a deleted one). No read count (docs/decisions/20261210-group-chat-no-read-count.md).
   * Replayed after a reconnect only while I still see the chat (realtime/hub.ts stillVisible). `notice`: this message
   * gave me a notice that may ring ('mention' when it mentions me), so the desktop app tells it. */
  ev('chat.people', z.object({ chatId: Uuid7, change: z.enum(['created', 'edited', 'deleted']), message: PeopleMessage, notice: z.enum(['mention', 'message']).optional() })),
  ev('chat.thread', z.object({ chatId: Uuid7, rootId: Uuid7, change: z.enum(['reply', 'deleted', 'read']), reply: ChatThreadReply.optional(), replyId: Uuid7.optional(), thread: ChatThreadSummary.nullable(), notice: z.enum(['mention', 'reply']).optional() })),
  /** my list folders changed (made, renamed, reordered, deleted, a chat or room put in or taken out): read them again
   * (GET /api/nav-folders). Only to me, never to anyone else (docs/DECISIONS.md "List folders"). An older page ignores
   * it (an unknown event). */
  ev('navFolders.changed', z.object({ kind: z.enum(['chats', 'rooms']) })),
  /** the team's conversation categories changed (made, renamed, reordered, deleted): read them again
   * (GET /api/room-categories). To everyone; a channel moved between categories comes as its room.updated. */
  ev('roomCategories.changed', z.object({})),
  /** only paths this person can read (file screen refresh) */
  ev('files.changed', z.object({ changes: z.array(FileChange) })),
  /** someone's save met a newer version: theirs became `copyPath` next to `path` (sent to the saver and to whoever
   * changed it first, each only while they can read both; tab 2 "동시 수정", tab 4 PUT content) */
  ev('files.conflict', z.object({ path: RelPath, copyPath: RelPath, by: UserRef.nullable() })),
  ev('turn.request', z.object({ turnId: Uuid7, chatId: Uuid7, messageId: Uuid7, request: TurnRequest })),
  /** answered (maybe in another window), timed out, or the turn ended: close the card */
  ev('turn.request.closed', z.object({ turnId: Uuid7, requestId: z.string(), reason: z.enum(['answered', 'timeout', 'turn_ended']) })),
  ev('job.progress', z.object({ jobId: Uuid7, kind: JobKind, progress: z.number().min(0).max(1).nullable(), message: z.string().nullable() })),
  ev('job.done', z.object({ job: Job })),
  /** only to the window that sent the turn (windowId); the window must dedupe by callId */
  ev('browser.call', z.object({ windowId: z.string(), call: AppBrowserCall })),
  /** the turn stopped; abandon this call */
  ev('browser.cancel', z.object({ windowId: z.string(), callId: z.string() })),
  /** an app on the person's computer (local-apps.ts): one JSON-RPC message for the desktop app to pass to the program,
   * only to the window that sent the turn (or the Settings check); the window must dedupe by callId. An older page
   * ignores it (the call fails when the window stays silent). */
  ev('local.call', z.object({ windowId: z.string(), call: LocalCall })),
  /** the turn stopped; abandon this call */
  ev('local.cancel', z.object({ windowId: z.string(), callId: z.string() })),
  /** list or link this computer's browser profiles (docs/decisions/20261129-mcp-connect-browser-profile.md): only to one
   * desktop window of the person; answered by the chrome.computer.answer client frame on that window's socket. An older
   * page ignores it (the server then says the app did not answer). */
  ev('chrome.computer', z.object({ windowId: z.string(), ask: ChromeComputerAsk })),
  ev('memory.changed', z.object({ change: z.enum(['created', 'updated', 'deleted', 'cleared']), memory: Memory.nullable() })),
  /** an intro deck being built in a chat turn (docs/DECISIONS.md "D2", round 2): the outline, each finished slide, the
   * review and the end (only to the chat's owner) */
  ev('deck.progress', z.object({ chatId: Uuid7, build: DeckBuild })),
  /** budget warnings, scheduled update, engine trouble (shown as a banner/toast) */
  ev('notice', z.object({ level: z.enum(['info', 'warn', 'error']), code: z.string(), message: z.string(), error: ApiErrorBody.optional(),
    /** an app address to open from the banner (e.g. the version history of a changed team skill) */
    link: z.string().max(2000).regex(/^\/[^/]/).optional(),
    /** code 'access_changed' only: what changed, in words (`message` keeps the paths for older apps). `self`: the person
     * made the change themselves (a project they just made, a rule they saved): their lists read again, no toast.
     * `places`: each folder named (the same ones as `message`) by its name, a team project's folder by the project's
     * name; `change`: they can open it now, can't any more, or their access to it changed (read <-> write) */
    access: z.object({
      self: z.literal(true).optional(),
      places: z.array(z.object({ name: z.string().max(300), project: z.literal(true).optional(), change: z.enum(['gained', 'lost', 'changed']) })).max(50),
    }).optional() })),
  /** a ChatGPT sign-in this person started (Admin / Settings > AI connections): the device address and code, then the
   * result. Sent to the person who started it only, never to the other admins. */
  ev('credential.login', CredentialLogin),
  /** room events go to the room's members only (shared/src/api/rooms.ts). A new message (also to the sender's other
   * windows; dedupe by message id) */
  ev('room.message', z.object({ roomId: Uuid7, message: RoomMessage,
    /** this recipient got a notice of it (rooms/service.ts notify: an @mention, a DM or group chat message, a reply in a
     * thread they follow; not muted, their "room messages" notification setting on, the first of an unread run): what
     * the Inbox and push show, so the desktop app may tell it too. Absent: no notice for them (docs/DECISIONS.md
     * "Session markers"). */
    notice: z.enum(['room.mention', 'room.dm']).optional() })),
  /** a message was edited or deleted (deleted: body '' and deletedAt set, files gone) */
  ev('room.message.updated', z.object({ roomId: Uuid7, message: RoomMessage })),
  /** I read the room in another window or on another device: my position and my badge for it. Only to me (nobody is
   * told who has read what) */
  ev('room.read', z.object({ roomId: Uuid7, lastReadSeq: z.number().int().nonnegative(), unreadCount: z.number().int().nonnegative(), mentioned: z.boolean().optional() })),
  /** a thread's summary under its root changed (a reply came or went, I read it), as each member who sees the root sees
   * it (thread null: no replies left I can see) */
  ev('room.thread', z.object({ roomId: Uuid7, rootId: Uuid7, thread: RoomThreadSummary.nullable() })),
  /** the reactions on a message changed, as each member who sees the message sees them */
  ev('room.reactions', z.object({ roomId: Uuid7, messageId: Uuid7, reactions: z.array(RoomReaction) })),
  /** added: I am in a new room; members: someone joined or left (reload the members and messages' counts); updated: my
   * setting or the name changed; removed: I am no longer in it (room null: close it) */
  ev('room.updated', z.object({ roomId: Uuid7, change: z.enum(['added', 'updated', 'members', 'removed']), room: Room.nullable() })),
  /** the session ended (logout elsewhere, password changed, account disabled); the socket closes with 4401 */
  ev('session.ended', z.object({ reason: z.enum(['logout', 'password_changed', 'disabled', 'expired', 'revoked']) })),
])
export type ServerEvent = z.infer<typeof ServerEvent>
export type ServerEventType = ServerEvent['type']
export type ServerEventData<T extends ServerEventType> = Extract<ServerEvent, { type: T }>['data']
/** What server code publishes; the realtime hub adds seq and at. */
export type ServerEventInput = { [T in ServerEventType]: { type: T; data: ServerEventData<T> } }[ServerEventType]

/** Anything the server sends on the socket. */
export const ServerFrame = z.union([ControlFrame, ServerEvent])
export type ServerFrame = z.infer<typeof ServerFrame>

// ---------------- client -> server ----------------
/** the screens a window names in its `looking` frame (web lib/lookingAt.ts) */
export const LOOKING_SCREENS = ['home', 'chat', 'rooms', 'room', 'files', 'file', 'shared_files', 'shared_file', 'projects', 'project', 'activity', 'skills', 'scheduled', 'trash', 'admin', 'settings', 'other'] as const
export type LookingScreen = (typeof LOOKING_SCREENS)[number]
/** a window sends `looking` at most this often (the last state wins) */
export const LOOKING_EVERY_MS = 500
export const LOOKING_PATH_MAX = 1024
export const ClientFrame = z.discriminatedUnion('type', [
  z.object({ type: z.literal('ping'), t: z.number() }),
  /** the window received browser.call and started it (stops the server from re-sending after a reconnect) */
  z.object({ type: z.literal('browser.ack'), callId: z.string().min(1).max(100) }),
  z.object({ type: z.literal('browser.result'), result: AppBrowserResult }),
  /** the window received local.call and handed it to the desktop app (no re-send after a reconnect) */
  z.object({ type: z.literal('local.ack'), callId: z.string().min(1).max(100) }),
  z.object({ type: z.literal('local.result'), result: LocalResult }),
  /** this window's answer to chrome.computer (only counted from the window it was sent to) */
  z.object({ type: z.literal('chrome.computer.answer'), answer: ChromeComputerAnswer }),
  /** this window is in use or idle (docs/DECISIONS.md "접속 상태"): sent when it changes and after each `hello` (the
   * server takes a newly connected window as active until it says otherwise); never queued while disconnected */
  z.object({ type: z.literal('presence'), state: WindowActivity }),
  /** I am writing in this room's box (threadRootId null) or this thread's box, or stopped (sent, emptied, left). At most
   * every ROOM_TYPING_EVERY_MS while typing; never queued while disconnected. The server relays it as RoomTypingFrame. */
  z.object({ type: z.literal('room.typing'), roomId: Uuid7, threadRootId: Uuid7.nullable(), typing: z.boolean() }),
  /** what this window shows now, for the AI's looking_at tool (docs/decisions/20261116-ai-screen-and-shared-tools.md):
   * the screen's name and ids only, never a title or text. Sent when the route or the side panel changes (at most one
   * every LOOKING_EVERY_MS) and after each `hello`; never queued while disconnected. `screen` null: nothing to tell
   * (a confidential chat is open): the server forgets what this window told before. Kept in memory only. */
  z.object({
    type: z.literal('looking'), screen: z.enum(LOOKING_SCREENS).nullable(),
    chatId: Uuid7.optional(), projectId: z.string().min(1).max(64).optional(), roomId: Uuid7.optional(), threadRootId: Uuid7.optional(),
    /** a team file open in the viewer or the side panel: its team path */
    filePath: z.string().min(1).max(LOOKING_PATH_MAX).optional(),
    /** a file link's page (/f/<id>) */
    linkId: z.string().regex(/^[A-Za-z0-9_-]{22}$/).optional(),
    /** the window is not visible now (another tab in front, minimized): it is not "viewing" the chat for the work
     * card's who-is-here (server chat/people-messages.ts chatWatchers). Absent: visible (an older app). */
    hidden: z.literal(true).optional(),
  }),
])
export type ClientFrame = z.infer<typeof ClientFrame>

export type LookingFrame = Extract<ClientFrame, { type: 'looking' }>

export const REALTIME = {
  wsFrame: endpoint({ method: 'POST', path: WS_FRAMES_PATH, auth: 'user', owner: 'B', body: ClientFrame, response: empty, status: 204, summary: 'One realtime client frame sent over HTTPS instead of the window\'s WebSocket (x-mycel-window: the window, whose socket of this same sign-in is open), because it is larger than a team reached through the relay takes on the socket: handled as if it came on that socket. No such open socket: 404 (the frame waits for the reconnect).' }),
} as const
